import { test, expect } from '@playwright/test';

async function openFirstPhoto(page) {
  await page.goto('/');
  const firstCard = page.locator('.photo-card').first();
  await expect(firstCard).toBeVisible({ timeout: 15000 });
  await firstCard.scrollIntoViewIfNeeded();
  await firstCard.click();
  const lightbox = page.locator('#lightbox');
  await expect(lightbox).toHaveClass(/open/, { timeout: 10000 });
  await expect(page.locator('#lightbox-img')).toBeAttached();
  return lightbox;
}

async function dispatchTouchSwipe(page, selector, startX, startY, endX, endY, steps = 8) {
  await page.evaluate(
    async ({ selector, startX, startY, endX, endY, steps }) => {
      const target = document.querySelector(selector);
      if (!target) throw new Error(`Missing target: ${selector}`);
      const makeTouch = (x, y) =>
        new Touch({
          identifier: 1,
          target,
          clientX: x,
          clientY: y,
          pageX: x,
          pageY: y,
          radiusX: 4,
          radiusY: 4,
          rotationAngle: 0,
          force: 1,
        });

      const startTouch = makeTouch(startX, startY);
      target.dispatchEvent(
        new TouchEvent('touchstart', {
          bubbles: true,
          cancelable: true,
          touches: [startTouch],
          targetTouches: [startTouch],
          changedTouches: [startTouch],
        })
      );

      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const x = startX + (endX - startX) * t;
        const y = startY + (endY - startY) * t;
        const moveTouch = makeTouch(x, y);
        target.dispatchEvent(
          new TouchEvent('touchmove', {
            bubbles: true,
            cancelable: true,
            touches: [moveTouch],
            targetTouches: [moveTouch],
            changedTouches: [moveTouch],
          })
        );
        await new Promise((r) => setTimeout(r, 10));
      }

      const endTouch = makeTouch(endX, endY);
      target.dispatchEvent(
        new TouchEvent('touchend', {
          bubbles: true,
          cancelable: true,
          touches: [],
          targetTouches: [],
          changedTouches: [endTouch],
        })
      );
    },
    { selector, startX, startY, endX, endY, steps }
  );
}

async function waitForLightboxImage(page) {
  const img = page.locator('#lightbox-img');
  await expect(img).toBeVisible({ timeout: 10000 });
  await page.waitForTimeout(300);
  return img;
}

test.describe('Lightbox hybrid touch swipe & cursor', () => {
  test('mouse-only desktop: cursor shows, mouse drag does not swipe-navigate, click zooms', async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      hasTouch: false,
      isMobile: false,
    });
    const page = await context.newPage();
    try {
      const lb = await openFirstPhoto(page);
      await expect(lb).toHaveAttribute('data-lb-layout', 'desktop');
      const img = await waitForLightboxImage(page);

      const titleBefore = await page.locator('#lightbox-title').textContent();

      await page.mouse.move(20, 20);
      await page.mouse.move(30, 30);
      expect(await page.locator('#cursor').evaluate((el) => el.style.opacity)).toBe('1');

      // Click on image center toggles zoom
      await img.click();
      await expect(img).toHaveClass(/zoomed/);
      await img.click();
      await expect(img).not.toHaveClass(/zoomed/);

      // Mouse drag across lightbox image should NOT swipe-navigate
      await page.mouse.move(720, 450);
      await page.mouse.down();
      await page.mouse.move(420, 450, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(250);
      expect(await page.locator('#lightbox-title').textContent()).toBe(titleBefore);
    } finally {
      await context.close();
    }
  });

  test('hybrid touchscreen laptop: keeps desktop layout, touch swipes nav without zoom, cursor hides on touch and returns on mouse move', async ({ browser }) => {
    // Keep desktop CSS/JS primary pointer (hover: hover, pointer: fine) and send real TouchEvents
    // — matches a touchscreen laptop where mouse is primary and touch is secondary.
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      hasTouch: false,
      isMobile: false,
    });
    const page = await context.newPage();
    try {
      const lb = await openFirstPhoto(page);
      await expect(lb).toHaveAttribute('data-lb-layout', 'desktop');
      await waitForLightboxImage(page);

      const titleBefore = await page.locator('#lightbox-title').textContent();

      // Mouse move over corner backdrop brings up custom cursor
      await page.mouse.move(20, 20);
      await page.mouse.move(30, 30);
      await expect.poll(async () => page.locator('#cursor').evaluate((el) => el.style.opacity)).toBe('1');

      // Touch swipe left on desktop lightbox hides cursor & navigates next without zooming
      await dispatchTouchSwipe(page, '#lightbox-img', 850, 450, 500, 450);
      await expect.poll(async () => page.locator('#cursor').evaluate((el) => el.style.opacity)).toBe('0');
      await expect.poll(async () => page.locator('#lightbox-title').textContent()).not.toBe(titleBefore);
      await expect(page.locator('#lightbox-img')).not.toHaveClass(/zoomed/);

      // Touch swipe right navigates back
      await dispatchTouchSwipe(page, '#lightbox-img', 500, 450, 850, 450);
      await expect.poll(async () => page.locator('#lightbox-title').textContent()).toBe(titleBefore);

      // Synthetic mousemove without pointerType:'mouse' must NOT bring cursor back
      await page.evaluate(() => {
        document.dispatchEvent(new MouseEvent('mousemove', { clientX: 30, clientY: 30, bubbles: true }));
        document.dispatchEvent(new MouseEvent('mouseup', { clientX: 30, clientY: 30, bubbles: true }));
      });
      await expect.poll(async () => page.locator('#cursor').evaluate((el) => el.style.opacity)).toBe('0');

      // Real mouse movement brings cursor back
      await page.mouse.move(20, 20);
      await page.mouse.move(30, 30);
      await expect.poll(async () => page.locator('#cursor').evaluate((el) => el.style.opacity)).toBe('1');

      // Mouse click on image still toggles zoom after touch swipe
      await page.locator('#lightbox-img').click();
      await expect(page.locator('#lightbox-img')).toHaveClass(/zoomed/);
    } finally {
      await context.close();
    }
  });

  test('phone: keeps phone layout and custom cursor disabled', async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    try {
      await page.goto('/');
      const hasCustomCursor = await page.evaluate(() =>
        document.documentElement.classList.contains('custom-cursor-enabled')
      );
      expect(hasCustomCursor).toBe(false);

      const firstCard = page.locator('.photo-card').first();
      await expect(firstCard).toBeVisible({ timeout: 15000 });
      await firstCard.scrollIntoViewIfNeeded();
      await firstCard.tap();
      const lb = page.locator('#lightbox');
      await expect(lb).toHaveClass(/open/, { timeout: 10000 });
      await expect(lb).toHaveAttribute('data-lb-layout', 'phone');
    } finally {
      await context.close();
    }
  });
});
