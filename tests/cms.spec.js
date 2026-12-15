import { test, expect } from '@playwright/test';

const MOCK_PHOTOS = [
  {
    id: 1,
    title: 'do not block',
    location: 'loyonsawang, abuyog',
    date: 'aug 23, 2026',
    category: '',
    desc: '<p>red door hallway</p>',
    src: '/icons/aperture-red.svg',
    thumb: '/icons/aperture-red.svg',
    aspectRatio: 0.729,
    hero_slide: 0,
    created_at: '2026-08-23T10:00:00Z'
  }
];

test.describe('Vanpics Darkroom CMS Tests', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/admin/verify*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true })
      });
    });

    await page.route('**/api/photos*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(MOCK_PHOTOS)
      });
    });

    await page.route('**/api/videos*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([])
      });
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      localStorage.setItem('vanpics_admin_token', 'test-token');
    });
    await page.goto('/admin.html', { waitUntil: 'domcontentloaded' });
  });

  test('Loads homescreen branding, grid/list views, and archive cards', async ({ page }) => {
    await expect(page.locator('.brand-wordmark')).toContainText('vanpics');
    await expect(page.locator('.brand-wordmark')).toContainText('darkroom');
    await expect(page.locator('.asset-card')).toHaveCount(1);
    await expect(page.locator('.card-title')).toHaveText('do not block');

    await page.locator('#view-list-btn').click();
    await expect(page.locator('.list-row')).toHaveCount(1);
    await expect(page.locator('#view-list-btn')).toHaveAttribute('aria-pressed', 'true');

    await page.locator('#view-grid-btn').click();
    await expect(page.locator('.asset-card')).toHaveCount(1);
  });

  test('Add media dialog opens with locked upload button until file selected', async ({ page }) => {
    await page.locator('#btn-open-upload-modal').click();
    const dialog = page.locator('#upload-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.locator('#upload-dialog-title')).toHaveText('catalog new media');
    await expect(page.locator('#submit-btn')).toBeDisabled();
    await expect(page.locator('#title')).toBeVisible();
    await expect(page.locator('#date')).toBeVisible();
    await expect(page.locator('#location')).toBeVisible();
    await expect(page.locator('#desc')).toBeVisible();

    await page.locator('#btn-close-upload-modal').click();
    await expect(dialog).not.toBeVisible();
  });

  test('Edit modal tracks dirty state, saves with toast, and deletes via confirm dialog', async ({ page }) => {
    await page.route('**/api/admin/photo/1', async (route) => {
      if (route.request().method() === 'PUT') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true })
        });
      } else if (route.request().method() === 'DELETE') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true })
        });
      } else {
        await route.continue();
      }
    });

    await page.locator('.asset-card').first().click();
    await expect(page.locator('#edit-dialog')).toBeVisible();
    await expect(page.locator('#edit-submit-btn')).toBeDisabled();

    await page.locator('#edit-title').fill('updated title');
    await expect(page.locator('#edit-submit-btn')).toBeEnabled();
    await expect(page.locator('#edit-dirty-hint')).toHaveText('unsaved changes');

    await page.locator('#edit-submit-btn').click();
    await expect(page.locator('#edit-dialog')).not.toBeVisible();
    await expect(page.locator('.toast-card--success')).toContainText('changes saved');

    await page.locator('.asset-card').first().click();
    await page.locator('#edit-delete-btn').click();
    await expect(page.locator('#confirm-dialog')).toBeVisible();
    await page.locator('#btn-confirm-delete').click();

    await expect(page.locator('.toast-card--info')).toContainText('deleted');
    await expect(page.locator('.toast-card--info')).toHaveAttribute('role', 'status');
  });

  test('Utilities dialog runs purge cache and raises toast', async ({ page }) => {
    await page.route('**/api/admin/purge-cache', async (route) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'cloudflare did not respond' })
      });
    });

    await page.locator('#btn-open-utilities-modal').click();
    await expect(page.locator('#utilities-dialog')).toBeVisible();

    await page.locator('#btn-purge-cdn-cache').click();
    const errToast = page.locator('.toast-card--error');
    await expect(errToast).toBeVisible();
    await expect(errToast).toHaveAttribute('role', 'alert');
    await expect(errToast).toContainText('could not purge cache');
    await expect(errToast.locator('.toast-action-btn')).toHaveText('retry');
  });

  test('Redirects to login.html if no admin token is stored', async ({ page }) => {
    await page.context().clearCookies();
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });

    await page.goto('/admin.html');
    await expect(page).toHaveURL(/\/login\.html/);
  });
});
