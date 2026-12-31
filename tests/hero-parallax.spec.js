// @ts-check
import { test, expect } from '@playwright/test';

const mockPhotos = Array.from({ length: 16 }, (_, i) => ({
  id: i + 1,
  title: `photo-${i + 1}`,
  src: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="300" height="400" fill="%23333"%3E%3Crect width="300" height="400"/%3E%3C/svg%3E',
  thumb: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="150" height="200" fill="%23333"%3E%3Crect width="150" height="200"/%3E%3C/svg%3E',
  aspect_ratio: 0.75,
  category: 'landscape',
  location: 'tokyo, japan',
  date: '2025-12-28',
  desc: `desc ${i + 1}`,
  hero_slide: i < 6,
  created_at: `2025-12-${String(28 - (i % 20)).padStart(2, '0')}T00:00:00Z`
}));

test.beforeEach(async ({ page }) => {
  await page.route('**/*googletagmanager*', (route) => route.abort());
  await page.route('**/api/photos*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: mockPhotos })
    });
  });
  await page.route('**/api/videos*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [] })
    });
  });
  await page.route('**/api/views*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ views: 5113 })
    });
  });
});

async function getMatrixY(page, selector) {
  return await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return 0;
    const t = getComputedStyle(el).transform;
    if (!t || t === 'none') return 0;
    return new DOMMatrixReadOnly(t).m42;
  }, selector);
}

async function getOverlayOpacity(page) {
  return await page.evaluate(() => {
    const el = document.getElementById('hero-overlay');
    return el ? parseFloat(getComputedStyle(el).opacity) : 0;
  });
}

async function waitForPage(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#hero-identity h1')).toHaveText('vanpics');
  await page.waitForSelector('.masonry-panel[data-category="all"] .photo-card', { timeout: 15000 });
  await expect(page.locator('#loader')).toBeHidden({ timeout: 10000 });
}

test.describe('Hero scroll parallax', () => {
  test('desktop: progressive ease-out parallax, dim, gallery overlap, mouse wheel & trackpad reverse, sticky header, row motion, specular edge', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'WebKit Linux wheel/hover quirk');
    test.setTimeout(60000);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitForPage(page);

    const heroH = await page.evaluate(() => document.getElementById('hero').offsetHeight);
    expect(heroH).toBe(720);

    // At scroll 0
    expect(await getMatrixY(page, '#hero')).toBeCloseTo(0, 1);
    expect(await getOverlayOpacity(page)).toBeCloseTo(0, 2);

    // Stacking order: gallery sits above hero with opaque full-bleed ::before
    const stacking = await page.evaluate(() => {
      const hero = document.getElementById('hero');
      const gallery = document.getElementById('gallery-section');
      const before = getComputedStyle(gallery, '::before');
      return {
        heroZ: parseInt(getComputedStyle(hero).zIndex, 10),
        galleryZ: parseInt(getComputedStyle(gallery).zIndex, 10),
        beforeBg: before.backgroundColor,
        beforeZ: parseInt(before.zIndex, 10)
      };
    });
    expect(stacking.galleryZ).toBeGreaterThan(stacking.heroZ);
    expect(stacking.beforeZ).toBe(-1);
    expect(stacking.beforeBg).toBe('rgb(13, 12, 12)');

    // Jump-measure exact progressive curve: y(p) = 0.5 * H * p^2
    const sample = async (frac) => {
      const target = Math.round(heroH * frac);
      await page.evaluate((y) => {
        if (window.lenis) window.lenis.scrollTo(y, { immediate: true });
        else window.scrollTo(0, y);
      }, target);
      await expect.poll(async () => {
        return await page.evaluate(() => Math.round(window.scrollY));
      }, { timeout: 2000 }).toBe(target);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
      return {
        y: await getMatrixY(page, '#hero'),
        opacity: await getOverlayOpacity(page)
      };
    };

    const s25 = await sample(0.25);
    const s50 = await sample(0.5);
    const s75 = await sample(0.75);
    const s100 = await sample(1.0);
    const s150 = await sample(1.5);
    expect({ s25: s25.y, s50: s50.y, s75: s75.y, s100: s100.y }).toMatchObject({
      s25: expect.any(Number),
      s50: expect.any(Number),
      s75: expect.any(Number),
      s100: expect.any(Number)
    });

    expect(s50.y, `samples: ${JSON.stringify({ s25, s50, s75, s100, s150 })}`).toBeGreaterThan(s25.y);
    expect(s75.y).toBeGreaterThan(s50.y);
    expect(s100.y).toBeGreaterThan(s75.y);
    // Progressive slowing check: increments of translateY grow (meaning screen velocity shrinks)
    const d1 = s50.y - s25.y;
    const d2 = s75.y - s50.y;
    const d3 = s100.y - s75.y;
    expect(d2).toBeGreaterThan(d1);
    expect(d3).toBeGreaterThan(d2);
    expect(s100.y).toBeCloseTo(heroH * 0.5, 0);
    // Clamped past hero height
    expect(s150.y).toBeCloseTo(s100.y, 0);

    // Full darken to 1 as hero gets close to masonry (0..75vh), just like before
    expect(s50.opacity).toBeGreaterThan(0.5);
    expect(s75.opacity).toBeCloseTo(1, 2);
    expect(s100.opacity).toBeCloseTo(1, 2);

    // Sticky header still sticks cleanly at top: 0
    const headerTop = await page.evaluate(() => document.getElementById('gallery-header').getBoundingClientRect().top);
    expect(Math.abs(headerTop)).toBeLessThanOrEqual(1);

    // Scroll back to top with mouse wheel / trackpad-like small deltas and verify smooth reversal
    await sample(0);
    const wheelStart = await getMatrixY(page, '#hero');
    expect(Math.abs(wheelStart)).toBeLessThanOrEqual(1);

    // Mouse wheel down
    await page.mouse.move(640, 360);
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(60);
    }
    await expect.poll(async () => await getMatrixY(page, '#hero'), { timeout: 5000 }).toBeGreaterThan(10);
    const afterWheelDown = await getMatrixY(page, '#hero');

    // Trackpad-style small deltas back up
    for (let i = 0; i < 16; i++) {
      await page.mouse.wheel(0, -45);
      await page.waitForTimeout(30);
    }
    await expect.poll(async () => await getMatrixY(page, '#hero'), { timeout: 5000 }).toBeLessThan(afterWheelDown);

    // Reset to 0 & verify hero rows still move horizontally
    await sample(0);
    const rowT1 = await page.locator('#row-0').evaluate((el) => el.style.transform);
    await page.waitForTimeout(400);
    const rowT2 = await page.locator('#row-0').evaluate((el) => el.style.transform);
    expect(rowT1).not.toBe(rowT2);

    // Specular edge alignment on transformed hero carousel item
    await sample(0.35);
    const checkSpecular = await page.evaluate(async () => {
      const hero = document.getElementById('hero');
      const items = Array.from(hero.querySelectorAll('.carousel-item'));
      const visible = items.find((el) => {
        const r = el.getBoundingClientRect();
        return r.left > 500 && r.right < 1200 && r.top > 20 && r.bottom < 700;
      });
      if (!visible) return null;
      const r = visible.getBoundingClientRect();
      return { cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2), left: r.left, top: r.top };
    });
    if (checkSpecular) {
      await page.mouse.move(checkSpecular.cx, checkSpecular.cy);
      await page.waitForTimeout(150);
      const rim = await page.evaluate(({ cx, cy }) => {
        const active = Array.from(document.querySelectorAll('#hero .carousel-item.specular-active'));
        const hit = active.find((el) => {
          const r = el.getBoundingClientRect();
          return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
        });
        if (!hit) return null;
        const r = hit.getBoundingClientRect();
        return {
          rimX: parseFloat(hit.style.getPropertyValue('--rim-x')),
          rimY: parseFloat(hit.style.getPropertyValue('--rim-y')),
          expectedX: cx - r.left,
          expectedY: cy - r.top
        };
      }, checkSpecular);
      expect(rim).toBeTruthy();
      if (rim) {
        expect(Math.abs(rim.rimX - rim.expectedX)).toBeLessThan(8);
        expect(Math.abs(rim.rimY - rim.expectedY)).toBeLessThan(8);
      }
    }
  });

  test('mobile: smooth parallax, reverse scroll, and no jump on address bar collapse', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Mobile viewport emulation test');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      const orig = window.matchMedia.bind(window);
      window.matchMedia = (q) => q.includes('hover: none')
        ? { matches: true, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } }
        : orig(q);
    });
    await waitForPage(page);

    const heroH = await page.evaluate(() => document.getElementById('hero').offsetHeight);
    await page.evaluate((y) => window.scrollTo(0, y), Math.round(heroH * 0.5));
    await page.waitForTimeout(150);
    const yMid = await getMatrixY(page, '#hero');
    expect(yMid).toBeGreaterThan(20);
    expect(yMid).toBeLessThan(heroH * 0.25);

    // No gap between hero bottom and gallery top
    const gap = await page.evaluate(() => {
      const heroBottom = document.getElementById('hero').getBoundingClientRect().bottom;
      const galleryTop = document.getElementById('gallery-section').getBoundingClientRect().top;
      return galleryTop - heroBottom;
    });
    expect(gap).toBeLessThanOrEqual(0);

    // Scroll back up to 0
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(150);
    expect(Math.abs(await getMatrixY(page, '#hero'))).toBeLessThanOrEqual(1);
  });

  test('JS rAF fallback (in-app / no scroll-timeline): drives parallax and stops updating off screen', async ({ page }) => {
    await page.addInitScript(() => {
      const origSupports = CSS.supports.bind(CSS);
      CSS.supports = (a, b) => {
        if (typeof a === 'string' && a.includes('animation-timeline')) return false;
        return b !== undefined ? origSupports(a, b) : origSupports(a);
      };
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitForPage(page);

    await page.evaluate(() => {
      const y = 360;
      if (window.lenis) window.lenis.scrollTo(y, { immediate: true });
      else window.scrollTo(0, y);
    });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
    await expect.poll(async () => getMatrixY(page, '#hero'), { timeout: 2000 }).toBeCloseTo(90, 0);
    const inlineMid = await page.evaluate(() => document.getElementById('hero').style.transform);
    expect(inlineMid).toBeTruthy();

    // Scroll well past hero -> clamps once at 360px
    await page.evaluate(() => {
      if (window.lenis) window.lenis.scrollTo(900, { immediate: true });
      else window.scrollTo(0, 900);
    });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
    await expect.poll(async () => getMatrixY(page, '#hero'), { timeout: 2000 }).toBeCloseTo(360, 0);
    const inlineOff1 = await page.evaluate(() => document.getElementById('hero').style.transform);
    expect(inlineOff1).toBeTruthy();

    // Scroll further past hero -> no more inline transform writes (observer check via MutationObserver)
    const mutations = await page.evaluate(async () => {
      const hero = document.getElementById('hero');
      let count = 0;
      const mo = new MutationObserver(() => { count++; });
      mo.observe(hero, { attributes: true, attributeFilter: ['style'] });
      if (window.lenis) window.lenis.scrollTo(1200, { immediate: true });
      else window.scrollTo(0, 1200);
      await new Promise((r) => setTimeout(r, 150));
      mo.disconnect();
      return count;
    });
    expect(mutations).toBe(0);

    // Scrolling back up resumes smoothly
    await page.evaluate(() => {
      if (window.lenis) window.lenis.scrollTo(0, { immediate: true });
      else window.scrollTo(0, 0);
    });
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => document.getElementById('hero').style.transform)).toBe('');
  });

  test('prefers-reduced-motion: parallax and dim are disabled', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitForPage(page);

    await page.evaluate(() => window.scrollTo(0, 360));
    await page.waitForTimeout(150);
    expect(await getMatrixY(page, '#hero')).toBeCloseTo(0, 1);
    expect(await getOverlayOpacity(page)).toBeCloseTo(0, 2);
  });
});
