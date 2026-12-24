// @ts-check
import { test, expect } from '@playwright/test';
import { CounterDO } from '../cms-worker/src/counter.js';

function createMockState() {
  const store = new Map();
  let alarm = null;
  return {
    store,
    storage: {
      async get(key) {
        return store.get(key);
      },
      async put(entries) {
        for (const [k, v] of Object.entries(entries)) store.set(k, v);
      },
      async list({ prefix = '' } = {}) {
        const out = new Map();
        for (const [k, v] of store.entries()) {
          if (k.startsWith(prefix)) out.set(k, v);
        }
        return out;
      },
      async delete(keys) {
        for (const k of keys) store.delete(k);
      },
      async getAlarm() {
        return alarm;
      },
      async setAlarm(ts) {
        alarm = ts;
      },
    },
  };
}

function postView(counter, body, ip = '203.0.113.10') {
  return counter.fetch(
    new Request('https://example.com/api/views', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': ip,
      },
      body: JSON.stringify(body),
    })
  );
}

test('CounterDO dedupes by vid and falls back to IP', async () => {
  const counter = new CounterDO(createMockState(), {});

  const r1 = await (await postView(counter, { vid: 'visitor-a', path: '/' })).json();
  expect(r1.total).toBe(1);

  // Same vid counts once
  const r2 = await (await postView(counter, { vid: 'visitor-a', path: '/' })).json();
  expect(r2.total).toBe(1);

  // Different vid from same IP counts twice
  const r3 = await (await postView(counter, { vid: 'visitor-b', path: '/' })).json();
  expect(r3.total).toBe(2);

  // No vid falls back to IP dedupe
  const r4 = await (await postView(counter, { path: '/' }, '198.51.100.5')).json();
  expect(r4.total).toBe(3);

  const r5 = await (await postView(counter, { path: '/' }, '198.51.100.5')).json();
  expect(r5.total).toBe(3);
});

test('CounterDO caps distinct vids per IP at 20 per day', async () => {
  const counter = new CounterDO(createMockState(), {});

  let last;
  for (let i = 1; i <= 21; i++) {
    last = await (await postView(counter, { vid: `vid-${i}`, path: '/' }, '203.0.113.50')).json();
    expect(last.success).toBe(true);
  }
  expect(last.total).toBe(20);

  // Same vids from a different IP are unaffected by the first IP's cap
  const otherIp = await (await postView(counter, { vid: 'vid-other-ip', path: '/' }, '203.0.113.51')).json();
  expect(otherIp.total).toBe(21);
});

test('CounterDO alarm deletes yesterday keys and preserves today keys', async () => {
  const state = createMockState();
  const counter = new CounterDO(state, {});
  const RealDate = Date;

  try {
    // Day 1: 2026-12-16
    let fakeNow = Date.parse('2026-12-16T23:55:00Z');
    // @ts-ignore
    globalThis.Date = class extends RealDate {
      constructor(...args) {
        super(args.length ? args[0] : fakeNow);
      }
      static now() {
        return fakeNow;
      }
    };

    const d1 = await (await postView(counter, { vid: 'vid-yesterday', path: '/' }, '192.0.2.1')).json();
    expect(d1.total).toBe(1);

    // Day 2: 2026-12-17
    fakeNow = Date.parse('2026-12-17T00:05:00Z');
    const d2 = await (await postView(counter, { vid: 'vid-today', path: '/' }, '192.0.2.1')).json();
    expect(d2.total).toBe(2);

    // Run alarm after midnight UTC
    await counter.alarm();

    const keys = [...state.store.keys()];
    expect(keys.some((k) => k.startsWith('seen:2026-12-16:'))).toBe(false);
    expect(keys.some((k) => k.startsWith('ipcap:2026-12-16:'))).toBe(false);
    expect(keys.some((k) => k.startsWith('seen:2026-12-17:'))).toBe(true);
    expect(keys.some((k) => k.startsWith('ipcap:2026-12-17:'))).toBe(true);

    // Vid seen today still counts once
    const d2Repeat = await (await postView(counter, { vid: 'vid-today', path: '/' }, '192.0.2.1')).json();
    expect(d2Repeat.total).toBe(2);
  } finally {
    globalThis.Date = RealDate;
  }
});
