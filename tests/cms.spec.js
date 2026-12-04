import { test, expect } from '@playwright/test';

const MOCK_PHOTOS = [
  {
    id: 1,
    title: 'collateral',
    src: '/photos/tch-crash.webp',
    thumb: '/photos/thumbs/tch-crash.webp',
    aspect_ratio: 1.3348,
    category: '',
    location: 'balamban, cebu',
    date: 'apr 11, 2026',
    desc: 'taken by <a href="https://example.com" target="_blank" rel="noopener noreferrer">JohnB</a>',
    hero_slide: 0,
    created_at: '2026-04-11T00:00:00.000Z',
  },
];

const MOCK_VIDEOS = [
  {
    id: 1,
    title: 'after hours',
    src: '/photos/thumbs/after-hours.webp',
    poster: '/photos/thumbs/after-hours.webp',
    aspect_ratio: 1.777,
    location: 'maasin city',
    date: 'aug 11, 2025',
    desc: 'night drive',
    music: 'Cigarettes After Sex - Sunsetz',
    created_at: '2025-08-11T00:00:00.000Z',
  },
];

test.describe('Vanpics Portfolio CMS Admin Portal Tests', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/admin/verify*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, token: 'test-jwt' }),
      });
    });

    await page.route('**/api/photos*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: MOCK_PHOTOS }),
      });
    });

    await page.route('**/api/videos*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: MOCK_VIDEOS }),
      });
    });

    await page.goto('/login.html', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      localStorage.setItem('vanpics_admin_token', 'test-token');
    });

    await page.goto('/admin.html', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toBeVisible();
  });

  test('Page loads successfully with branding and catalog cards', async ({ page }) => {
    await expect(page.locator('header h1')).toHaveText('vanpics');
    await expect(page.locator('header p')).toHaveText('darkroom');
    await expect(page.locator('.asset-card')).toHaveCount(2);
  });

  test('Upload modal opens as native dialog, locks submit without files, and resets on Esc', async ({ page }) => {
    const dialog = page.locator('#upload-modal-overlay');
    const submitBtn = page.locator('#submit-btn');

    await expect(dialog).not.toBeVisible();
    await page.click('#btn-open-upload-modal');
    await expect(dialog).toBeVisible();
    await expect(page.locator('#upload-modal-title')).toContainText('catalog new media');
    await expect(submitBtn).toBeDisabled();

    await expect(page.locator('#title')).toBeVisible();
    await expect(page.locator('#date')).toBeVisible();
    await expect(page.locator('#location')).toBeVisible();
    await expect(page.locator('#category')).toBeVisible();
    await expect(page.locator('#desc')).toBeVisible();
    await expect(page.locator('#hero-slide')).toBeAttached();

    await page.fill('#title', 'unsaved draft');
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(page.locator('#title')).toHaveValue('');
  });

  test('Asset cards support keyboard activation and open edit dialog', async ({ page }) => {
    const firstCard = page.locator('.asset-card').first();
    const editDialog = page.locator('#edit-modal-overlay');

    await firstCard.focus();
    await expect(firstCard).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(editDialog).toBeVisible();
    await expect(page.locator('#edit-title')).toHaveValue('collateral');
    await expect(page.locator('#edit-desc')).toHaveValue('taken by [JohnB](https://example.com)');

    await page.keyboard.press('Escape');
    await expect(editDialog).not.toBeVisible();
  });

  test('Redirects to login.html if no admin token is stored', async ({ page }) => {
    await page.context().clearCookies();
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });

    await page.goto('/admin.html');
    await expect(page).toHaveURL(/\/login\.html/);
  });

  test('Redirects to login.html and clears storage when stored token fails verification', async ({ page }) => {
    await page.route('**/api/admin/verify*', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'unauthorized: session expired' }),
      });
    });

    await page.goto('/admin.html');
    await expect(page).toHaveURL(/\/login\.html/);

    const stored = await page.evaluate(() => localStorage.getItem('vanpics_admin_token'));
    expect(stored).toBeNull();
  });
});
