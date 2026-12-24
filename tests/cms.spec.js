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

  test('Category segmented control and carousel checkbox work in add and edit modals', async ({ page }) => {
    const photos = [...MOCK_PHOTOS];
    let nextId = 2;

    await page.unroute('**/api/photos*');
    await page.route('**/api/photos*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(photos)
      });
    });

    await page.route('**/api/admin/upload*', async (route) => {
      const body = route.request().postDataBuffer()?.toString('latin1') || '';
      const catMatch = body.match(/name="category"\r?\n\r?\n([^\r\n]*)/);
      const heroMatch = body.match(/name="heroSlide"\r?\n\r?\n([^\r\n]*)/);
      const titleMatch = body.match(/name="title"\r?\n\r?\n([^\r\n]*)/);
      const created = {
        id: nextId++,
        title: titleMatch?.[1] || 'untitled',
        location: '',
        date: '',
        category: catMatch?.[1] || '',
        desc: '',
        src: '/icons/aperture-red.svg',
        thumb: '/icons/aperture-red.svg',
        aspectRatio: 1,
        hero_slide: heroMatch?.[1] === 'true' ? 1 : 0,
        created_at: new Date().toISOString()
      };
      photos.push(created);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, id: created.id })
      });
    });

    await page.route('**/api/admin/photo/*', async (route) => {
      if (route.request().method() === 'PUT') {
        const id = Number(route.request().url().split('/').pop());
        const payload = route.request().postDataJSON();
        const target = photos.find((p) => p.id === id);
        if (target) {
          target.category = payload.category;
          target.hero_slide = payload.heroSlide ? 1 : 0;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true })
        });
      } else {
        await route.continue();
      }
    });

    // Add photo modal: defaults, keyboard navigation, row click, video tab hides both
    await page.locator('#btn-open-upload-modal').click();
    await expect(page.locator('#upload-cat-photographs')).toBeChecked();
    await expect(page.locator('#hero-slide')).not.toBeChecked();

    await page.locator('#upload-cat-photographs').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#upload-cat-figures')).toBeChecked();

    await page.locator('#upload-dialog label.checkbox-row').click({ position: { x: 24, y: 20 } });
    await expect(page.locator('#hero-slide')).toBeChecked();

    await page.locator('#tab-video').click();
    await expect(page.locator('#upload-dialog .cat-segmented')).toBeHidden();
    await expect(page.locator('#hero-slide')).toBeHidden();
    await page.locator('#tab-photo').click();

    await page.locator('#title').fill('new figure');
    // Tiny valid 1x1 PNG
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    await page.locator('#file-input-photo').setInputFiles({
      name: 'test.png',
      mimeType: 'image/png',
      buffer: Buffer.from(pngBase64, 'base64')
    });
    await expect(page.locator('#submit-btn')).toBeEnabled();
    await page.locator('#submit-btn').click();
    await expect(page.locator('.toast-card--success')).toContainText('uploaded');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.asset-card', { hasText: 'new figure' }).click();
    await expect(page.locator('#edit-dialog')).toBeVisible();
    await expect(page.locator('#edit-cat-figures')).toBeChecked();
    await expect(page.locator('#edit-hero-slide')).toBeChecked();
    await expect(page.locator('#edit-submit-btn')).toBeDisabled();

    // Edit existing asset: change category and carousel checkbox
    await page.locator('#edit-dialog .cat-seg', { hasText: 'photographs' }).click();
    await expect(page.locator('#edit-cat-photographs')).toBeChecked();
    await expect(page.locator('#edit-submit-btn')).toBeEnabled();

    await page.locator('#edit-dialog label.checkbox-row').click({ position: { x: 24, y: 20 } });
    await expect(page.locator('#edit-hero-slide')).not.toBeChecked();

    await page.locator('#edit-submit-btn').click();
    await expect(page.locator('.toast-card--success')).toContainText('changes saved');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.asset-card', { hasText: 'new figure' }).click();
    await expect(page.locator('#edit-cat-photographs')).toBeChecked();
    await expect(page.locator('#edit-hero-slide')).not.toBeChecked();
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
