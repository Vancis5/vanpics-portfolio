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
    is_hidden: 0,
    has_original: true,
    original_filename: 'DSC001.DNG',
    original_mime: 'image/x-adobe-dng',
    original_size: 24000000,
    created_at: '2026-08-23T10:00:00Z'
  }
];

function mockOriginalMultipart(page) {
  return Promise.all([
    page.route('**/api/admin/originals/multipart/start', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ key: 'originals/test-uuid.png', uploadId: 'up-1', chunkSize: 8 * 1024 * 1024 })
      });
    }),
    page.route('**/api/admin/originals/multipart/part*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ partNumber: 1, etag: 'etag-1' })
      });
    }),
    page.route('**/api/admin/originals/multipart/complete', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, key: 'originals/test-uuid.png' })
      });
    }),
    page.route('**/api/admin/originals/cleanup', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true })
      });
    })
  ]);
}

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

    await page.route('**/api/admin/trash*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ photos: [], videos: [] })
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

  test('Edit modal tracks dirty state, saves with toast, and moves to trash with undo', async ({ page }) => {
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
          body: JSON.stringify({ success: true, trashed: true })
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

    await expect(page.locator('.toast-card--info')).toContainText('moved to trash');
    await expect(page.locator('.toast-card--info .toast-action-btn')).toHaveText('undo');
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

    await mockOriginalMultipart(page);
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
        is_hidden: 0,
        has_original: true,
        original_filename: 'test.png',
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
          target.is_hidden = payload.isHidden ? 1 : 0;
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

    await page.locator('#edit-dialog .cat-seg', { hasText: 'photographs' }).click();
    await expect(page.locator('#edit-cat-photographs')).toBeChecked();
    await expect(page.locator('#edit-submit-btn')).toBeEnabled();

    await page.locator('#edit-dialog label[for="edit-hero-slide"]').click({ position: { x: 24, y: 20 } });
    await expect(page.locator('#edit-hero-slide')).not.toBeChecked();

    await page.locator('#edit-submit-btn').click();
    await expect(page.locator('.toast-card--success')).toContainText('changes saved');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.asset-card', { hasText: 'new figure' }).click();
    await expect(page.locator('#edit-cat-photographs')).toBeChecked();
    await expect(page.locator('#edit-hero-slide')).not.toBeChecked();
  });

  test('Context menu ordering, keyboard Shift+F10, Escape focus return, and hide/publish', async ({ page }) => {
    const item = { ...MOCK_PHOTOS[0] };
    await page.unroute('**/api/photos*');
    await page.route('**/api/photos*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([item])
      });
    });
    await page.route('**/api/admin/photo/1', async (route) => {
      if (route.request().method() === 'PUT') {
        const body = route.request().postDataJSON();
        item.is_hidden = body.isHidden ? 1 : 0;
        item.hero_slide = body.heroSlide ? 1 : 0;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true })
        });
      } else {
        await route.continue();
      }
    });

    await page.reload({ waitUntil: 'domcontentloaded' });
    const card = page.locator('.asset-card').first();
    await card.focus();
    await page.keyboard.press('Shift+F10');

    const menu = page.locator('#cms-context-menu');
    await expect(menu).toBeVisible();

    const labels = await menu.locator('[role="menuitem"]').allTextContents();
    expect(labels).toEqual([
      'edit',
      'feature in carousel',
      'hide',
      'copy media link',
      'download original',
      'select',
      'move to trash'
    ]);

    // Arrow navigation and Escape focus return
    await page.keyboard.press('ArrowDown');
    await expect(menu.locator('[role="menuitem"]').nth(1)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(card).toBeFocused();

    // Right-click hide -> badge appears and label flips to publish
    await card.click({ button: 'right' });
    await menu.locator('[role="menuitem"]', { hasText: 'hide' }).click();
    await expect(card.locator('.badge-hidden')).toHaveText('hidden');

    await card.click({ button: 'right' });
    await expect(menu.locator('[role="menuitem"]', { hasText: 'publish' })).toBeVisible();
  });

  test('Multi-select mode, Shift+click range, multi context menu, and partial failure retention', async ({ page }) => {
    const photos = [
      { ...MOCK_PHOTOS[0], id: 1, title: 'alpha', date: '2026-03-01' },
      { ...MOCK_PHOTOS[0], id: 2, title: 'beta', date: '2026-02-01', has_original: false },
      { ...MOCK_PHOTOS[0], id: 3, title: 'gamma', date: '2026-01-01' }
    ];
    await page.unroute('**/api/photos*');
    await page.route('**/api/photos*', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(photos) });
    });
    await page.route('**/api/admin/photo/*', async (route) => {
      if (route.request().method() === 'DELETE') {
        const id = Number(route.request().url().split('/').pop());
        if (id === 2) {
          await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'boom' }) });
          return;
        }
        const idx = photos.findIndex((p) => p.id === id);
        if (idx >= 0) photos.splice(idx, 1);
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, trashed: true }) });
        return;
      }
      await route.continue();
    });

    await page.reload({ waitUntil: 'domcontentloaded' });

    // Enter select mode via hover circle on first card
    const firstCard = page.locator('.asset-card').nth(0);
    await firstCard.hover();
    await firstCard.locator('.card-select-btn').click();
    await expect(page.locator('#selection-bar')).toBeVisible();
    await expect(page.locator('#selection-count')).toHaveText('1 selected');

    // Shift+click third card selects all 3
    await page.locator('.asset-card').nth(2).click({ modifiers: ['Shift'] });
    await expect(page.locator('#selection-count')).toHaveText('3 selected');

    // Right-click selected item shows multi menu
    await page.locator('.asset-card').nth(1).click({ button: 'right' });
    const menu = page.locator('#cms-context-menu');
    const multiLabels = await menu.locator('[role="menuitem"]').allTextContents();
    expect(multiLabels).toEqual([
      'add to carousel',
      'remove from carousel',
      'download',
      'move 3 items to trash'
    ]);

    // Move 3 items to trash where id=2 fails -> keeps id=2 selected
    await menu.locator('[role="menuitem"]', { hasText: 'move 3 items to trash' }).click();
    await expect(page.locator('.toast-card--error')).toContainText('moved 2 of 3 to trash');
    await expect(page.locator('.asset-card')).toHaveCount(1);
    await expect(page.locator('.asset-card').first()).toHaveClass(/is-selected/);
    await expect(page.locator('#selection-count')).toHaveText('1 selected');

    // Escape clears selection
    await page.keyboard.press('Escape');
    await expect(page.locator('#selection-bar')).toBeHidden();
  });

  test('Trash modal restores items and requires count confirmation to delete forever', async ({ page }) => {
    const trashedPhotos = [
      {
        ...MOCK_PHOTOS[0],
        id: 10,
        title: 'trashed one',
        is_hidden: 1,
        hero_slide: 1,
        deleted_at: '2026-12-30 12:00:00'
      },
      {
        ...MOCK_PHOTOS[0],
        id: 11,
        title: 'trashed two',
        is_hidden: 0,
        hero_slide: 0,
        deleted_at: '2026-12-29 12:00:00'
      }
    ];

    await page.unroute('**/api/admin/trash*');
    await page.route('**/api/admin/trash*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ photos: trashedPhotos, videos: [] })
      });
    });

    await page.route('**/api/admin/photo/*/restore', async (route) => {
      const id = Number(route.request().url().split('/').slice(-2, -1)[0]);
      const idx = trashedPhotos.findIndex((p) => p.id === id);
      if (idx >= 0) trashedPhotos.splice(idx, 1);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
    });

    await page.route('**/api/admin/photo/*/permanent', async (route) => {
      const id = Number(route.request().url().split('/').slice(-2, -1)[0]);
      const idx = trashedPhotos.findIndex((p) => p.id === id);
      if (idx >= 0) trashedPhotos.splice(idx, 1);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
    });

    await page.locator('#btn-open-utilities-modal').click();
    await page.locator('#btn-open-trash').click();
    await expect(page.locator('#trash-dialog')).toBeVisible();
    await expect(page.locator('.trash-row')).toHaveCount(2);
    await expect(page.locator('.trash-row').first()).toContainText('hidden');
    await expect(page.locator('.trash-row').first()).toContainText('carousel');

    // Restore first item
    await page.locator('.trash-row').first().locator('[data-action="restore"]').click();
    await expect(page.locator('.trash-row')).toHaveCount(1);

    // Permanent delete asks for confirmation with count
    await page.locator('.trash-row').first().locator('[data-action="delete-forever"]').click();
    await expect(page.locator('#confirm-dialog')).toBeVisible();
    await expect(page.locator('#confirm-dialog-title')).toHaveText('delete 1 item forever?');
    await page.locator('#btn-confirm-delete').click();
    await expect(page.locator('#trash-items-list')).toContainText('trash is empty');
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
