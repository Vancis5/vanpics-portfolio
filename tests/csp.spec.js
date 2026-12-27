// @ts-check
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

const HEADERS_FILE = path.resolve('public/_headers');
const DIST_DIR = path.resolve('dist');

function readCspHeader() {
  const raw = fs.readFileSync(HEADERS_FILE, 'utf8');
  const match = raw.match(/^\s*Content-Security-Policy:\s*(.+)$/m);
  if (!match) throw new Error('CSP header not found in public/_headers');
  return match[1].trim();
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
};

function startDistServer(csp) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const fullPath = path.resolve(DIST_DIR, relPath);
      if (!fullPath.startsWith(DIST_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fullPath);
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Content-Security-Policy': csp,
      });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('all three pages load with zero CSP violations under production _headers', async ({ page }) => {
  const csp = readCspHeader();
  expect(csp).toContain("script-src 'self'");
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);

  const { server, url } = await startDistServer(csp);
  try {
    const violations = [];
    const consoleCspErrors = [];

    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__cspViolations.push({
          directive: e.violatedDirective,
          blockedURI: e.blockedURI,
          sourceFile: e.sourceFile,
          lineNumber: e.lineNumber,
        });
      });
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error' && /content security policy|csp|refused to/i.test(msg.text())) {
        consoleCspErrors.push(msg.text());
      }
    });

    // Mock API & analytics script so test runs offline and deterministically
    let gtagRequested = false;
    await page.route('https://www.googletagmanager.com/**', async (route) => {
      gtagRequested = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: 'window.__gtagStubLoaded = true;',
      });
    });
    await page.route('**/api/admin/verify*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, token: 'mock-jwt' }),
      });
    });
    await page.route('**/api/photos*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], pagination: { limit: 500, offset: 0, total: 0, nextOffset: null } }),
      });
    });
    await page.route('**/api/videos*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], pagination: { limit: 500, offset: 0, total: 0, nextOffset: null } }),
      });
    });
    await page.route('**/api/views*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ total: 1 }),
      });
    });

    // 1. index.html (+ trigger gtag lazy loader via interaction)
    await page.goto(`${url}/`, { waitUntil: 'load' });
    await page.keyboard.press('Shift');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => typeof window.gtag)).toBe('function');
    expect(gtagRequested).toBe(true);
    expect(await page.evaluate(() => window.__gtagStubLoaded)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.classList.contains('fonts-ready'))).toBe(true);
    violations.push(...(await page.evaluate(() => window.__cspViolations.map((v) => ({ page: 'index', ...v })))));

    // 2. login.html
    await page.goto(`${url}/login.html`, { waitUntil: 'load' });
    violations.push(...(await page.evaluate(() => window.__cspViolations.map((v) => ({ page: 'login', ...v })))));

    // 3. admin.html (with token so guard lets page load)
    await page.evaluate(() => {
      localStorage.setItem('vanpics_admin_token', 'mock-jwt');
    });
    await page.goto(`${url}/admin.html`, { waitUntil: 'load' });
    await expect(page).toHaveURL(/\/admin\.html/);
    violations.push(...(await page.evaluate(() => window.__cspViolations.map((v) => ({ page: 'admin', ...v })))));

    expect(violations).toEqual([]);
    expect(consoleCspErrors).toEqual([]);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
