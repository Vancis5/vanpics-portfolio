// @ts-check
import { test, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { assertAdmin } from '../cms-worker/src/http.js';

function createSqliteD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS rate_limits (ip TEXT PRIMARY KEY, attempts INTEGER DEFAULT 0, last_attempt INTEGER);
    CREATE TABLE IF NOT EXISTS auth_logs (id TEXT PRIMARY KEY, ip_address TEXT, action TEXT NOT NULL, details TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
  `);
  const wrapStmt = (sql) => {
    const stmt = sqlite.prepare(sql);
    let args = [];
    const api = {
      bind(...params) {
        args = params;
        return api;
      },
      async first() {
        await Promise.resolve();
        return stmt.get(...args) ?? null;
      },
      async run() {
        await Promise.resolve();
        const info = stmt.run(...args);
        return { meta: { changes: Number(info.changes) } };
      },
      async all() {
        await Promise.resolve();
        return { results: stmt.all(...args) };
      },
    };
    return api;
  };
  return {
    sqlite,
    prepare: wrapStmt,
    async batch(stmts) {
      const results = [];
      for (const s of stmts) results.push(await s.run());
      return results;
    },
  };
}

function makeReq(token, ip = '203.0.113.42') {
  return new Request('https://example.com/api/admin/verify', {
    method: 'GET',
    headers: {
      'X-Admin-Token': token,
      'CF-Connecting-IP': ip,
    },
  });
}

test('assertAdmin enforces 5-attempt limit across parallel wrong passwords', async () => {
  const db = createSqliteD1();
  const env = {
    ADMIN_SECRET: 'super-secret-password',
    JWT_SECRET: 'super-secret-jwt-key',
    DB: db,
  };

  const results = await Promise.all(
    Array.from({ length: 12 }, (_, i) => assertAdmin(makeReq(`wrong-${i}`), env))
  );

  const statuses = results.map((r) => r.status);
  expect(statuses.filter((s) => s === 401)).toHaveLength(5);
  expect(statuses.filter((s) => s === 429)).toHaveLength(7);

  // Even the right password is locked out after 5 reserved attempts
  const locked = await assertAdmin(makeReq('super-secret-password'), env);
  expect(locked.ok).toBe(false);
  expect(locked.status).toBe(429);
});

test('assertAdmin resets rate limit on success and does not count valid JWTs', async () => {
  const db = createSqliteD1();
  const env = {
    ADMIN_SECRET: 'super-secret-password',
    JWT_SECRET: 'super-secret-jwt-key',
    DB: db,
  };

  // 4 wrong attempts
  for (let i = 0; i < 4; i++) {
    const r = await assertAdmin(makeReq('wrong', '198.51.100.7'), env);
    expect(r.status).toBe(401);
  }

  // 5th attempt is correct -> succeeds and resets counter
  const ok = await assertAdmin(makeReq('super-secret-password', '198.51.100.7'), env);
  expect(ok.ok).toBe(true);
  expect(ok.token).toBeTruthy();

  // Valid JWT calls don't consume rate limit slots
  for (let i = 0; i < 10; i++) {
    const r = await assertAdmin(makeReq(ok.token, '198.51.100.7'), env);
    expect(r.ok).toBe(true);
  }

  // Row should still be empty after JWT calls
  const row = db.sqlite.prepare('SELECT attempts FROM rate_limits WHERE ip = ?').get('198.51.100.7');
  expect(row).toBeUndefined();
});

test('assertAdmin fails closed when rate limit query errors', async () => {
  const brokenDb = {
    prepare() {
      return {
        bind() {
          return this;
        },
        async first() {
          throw new Error('D1 boom');
        },
        async run() {
          return { meta: { changes: 0 } };
        },
      };
    },
    async batch() {
      return [];
    },
  };

  const env = {
    ADMIN_SECRET: 'super-secret-password',
    JWT_SECRET: 'super-secret-jwt-key',
    DB: brokenDb,
  };

  const res = await assertAdmin(makeReq('super-secret-password', '192.0.2.99'), env);
  expect(res.ok).toBe(false);
  expect(res.status).toBe(503);
});

test('assertAdmin returns 503 when JWT_SECRET is missing', async () => {
  const db = createSqliteD1();
  const res = await assertAdmin(makeReq('super-secret-password', '192.0.2.100'), {
    ADMIN_SECRET: 'super-secret-password',
    DB: db,
  });
  expect(res.ok).toBe(false);
  expect(res.status).toBe(503);
});
