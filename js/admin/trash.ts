import { fetchTrash, restoreTrashItem, deleteTrashItemPermanently } from './api.js';
import { getAdminToken, handleUnauthorized } from './auth.js';
import { openDialog, closeDialog, confirmPermanentDelete } from './ui.js';
import { toast } from './toast.js';
import { escapeHtml, PLACEHOLDER_SRC, runWithConcurrency } from './utils.js';
import { makeItemKey } from './render.js';

let trashedItems: any[] = [];
const selectedTrashKeys = new Set<string>();
let onArchiveUpdatedCb: (() => void | Promise<void>) | null = null;
let isBusy = false;

function formatDeletedDate(dateStr?: string | null): string {
  if (!dateStr) return 'recently deleted';
  const normalized = dateStr.includes('T') ? dateStr : `${dateStr.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).toLowerCase();
}

function updateTrashStatusBadge(count: number) {
  const statusEl = document.getElementById('trash-status-text');
  if (statusEl) {
    statusEl.textContent = count === 0 ? 'trash is empty' : `${count} ${count === 1 ? 'item' : 'items'} in trash`;
  }
  const pillEl = document.getElementById('trash-count-pill');
  if (pillEl) {
    pillEl.textContent = `${count} ${count === 1 ? 'item' : 'items'}`;
  }
}

function syncTrashToolbar() {
  const toolbar = document.getElementById('trash-toolbar');
  const selectAllBtn = document.getElementById('btn-trash-select-all');
  const selectedCountEl = document.getElementById('trash-selected-count');
  const bulkActions = document.getElementById('trash-bulk-actions');
  const deleteBtn = document.getElementById('btn-trash-bulk-delete');

  if (toolbar) toolbar.hidden = trashedItems.length === 0;
  const selCount = selectedTrashKeys.size;
  const allSelected = trashedItems.length > 0 && selCount === trashedItems.length;

  if (selectAllBtn) selectAllBtn.textContent = allSelected ? 'clear' : 'select all';
  if (selectedCountEl) {
    selectedCountEl.hidden = selCount === 0;
    selectedCountEl.textContent = `${selCount} selected`;
  }
  if (bulkActions) bulkActions.hidden = selCount === 0;
  if (deleteBtn) deleteBtn.textContent = selCount === 1 ? 'delete forever' : `delete ${selCount} forever`;
}

function renderTrashList() {
  const listEl = document.getElementById('trash-items-list');
  if (!listEl) return;

  updateTrashStatusBadge(trashedItems.length);
  syncTrashToolbar();

  if (trashedItems.length === 0) {
    listEl.innerHTML = '<p class="catalog-status-msg">trash is empty</p>';
    return;
  }

  listEl.innerHTML = trashedItems.map((item) => {
    const key = makeItemKey(item.type, item.id);
    const checked = selectedTrashKeys.has(key);
    const title = escapeHtml(item.title || 'untitled');
    const thumbSrc = escapeHtml(
      item.type === 'video'
        ? (item.poster || PLACEHOLDER_SRC)
        : (item.thumb || item.src || PLACEHOLDER_SRC)
    );
    const deletedText = escapeHtml(formatDeletedDate(item.deleted_at));
    const isHero = item.type === 'photo' && (item.hero_slide === 1 || item.hero_slide === true || item.hero_slide === 'true');
    const isHidden = Boolean(item.is_hidden);
    const hasOriginal = item.type === 'photo' && Boolean(item.has_original);

    return `
      <div class="trash-row${checked ? ' is-selected' : ''}" data-key="${escapeHtml(key)}" data-id="${item.id}" data-type="${item.type}">
        <label class="trash-check-wrap">
          <input type="checkbox" class="dm-checkbox trash-item-check" ${checked ? 'checked' : ''} aria-label="select ${title}">
        </label>
        <img class="trash-thumb" src="${thumbSrc}" alt="${title}" loading="lazy">
        <div class="trash-meta">
          <div class="trash-title">${title}</div>
          <div class="trash-sub">
            <span class="trash-type-tag">${escapeHtml(item.type)}</span>
            ${isHidden ? '<span class="trash-state-pill">hidden</span>' : ''}
            ${isHero ? '<span class="trash-state-pill">carousel</span>' : ''}
            ${hasOriginal ? '<span class="trash-state-pill">original</span>' : ''}
            <span class="trash-deleted-at">trashed ${deletedText}</span>
          </div>
        </div>
        <div class="trash-row-actions">
          <button type="button" class="btn-ghost trash-row-btn" data-action="restore">restore</button>
          <button type="button" class="btn-danger-text trash-row-btn" data-action="delete-forever">delete forever</button>
        </div>
      </div>
    `;
  }).join('');
}

async function loadTrashData(render = true) {
  const token = getAdminToken();
  if (!token) return;
  const listEl = document.getElementById('trash-items-list');

  try {
    const res = await fetchTrash(token);
    if (handleUnauthorized(res)) return;
    if (!res.ok) throw new Error('failed to load trash');

    const data = await res.json();
    const photos = Array.isArray(data?.photos) ? data.photos.map((p: any) => ({ ...p, type: 'photo' })) : [];
    const videos = Array.isArray(data?.videos) ? data.videos.map((v: any) => ({ ...v, type: 'video' })) : [];
    trashedItems = [...photos, ...videos].sort((a, b) => {
      const ta = new Date(a.deleted_at ? `${a.deleted_at.replace(' ', 'T')}Z` : 0).getTime();
      const tb = new Date(b.deleted_at ? `${b.deleted_at.replace(' ', 'T')}Z` : 0).getTime();
      return tb - ta;
    });

    const validKeys = new Set(trashedItems.map((i) => makeItemKey(i.type, i.id)));
    for (const k of Array.from(selectedTrashKeys)) {
      if (!validKeys.has(k)) selectedTrashKeys.delete(k);
    }

    if (render) {
      renderTrashList();
    } else {
      updateTrashStatusBadge(trashedItems.length);
    }
  } catch {
    if (render && listEl) {
      listEl.innerHTML = '<p class="catalog-status-msg">failed to load trash.</p>';
    }
  }
}

async function restoreItems(items: any[]) {
  if (isBusy || items.length === 0) return;
  const token = getAdminToken();
  if (!token) return;
  isBusy = true;

  try {
    const results = await runWithConcurrency(items, 4, async (item) => {
      const res = await restoreTrashItem(item.type, item.id, token);
      if (handleUnauthorized(res)) throw new Error('unauthorized');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return item;
    });

    const succeeded = results.filter((r) => r.ok).map((r) => r.item);
    const failed = results.filter((r) => !r.ok).map((r) => r.item);

    for (const item of succeeded) {
      selectedTrashKeys.delete(makeItemKey(item.type, item.id));
    }
    for (const item of failed) {
      selectedTrashKeys.add(makeItemKey(item.type, item.id));
    }

    if (failed.length === 0) {
      toast({
        key: 'trash-restore',
        type: 'success',
        title: succeeded.length === 1 ? 'restored' : `restored ${succeeded.length} items`
      });
    } else {
      toast({
        key: 'trash-restore',
        type: 'error',
        title: `restored ${succeeded.length} of ${items.length}`,
        message: `${failed.length} failed and stayed selected`
      });
    }

    await loadTrashData(true);
    await onArchiveUpdatedCb?.();
  } finally {
    isBusy = false;
  }
}

async function permanentlyDeleteItems(items: any[]) {
  if (isBusy || items.length === 0) return;
  const confirmed = await confirmPermanentDelete({
    count: items.length,
    previewItem: items.length === 1 ? items[0] : undefined,
    placeholderSrc: PLACEHOLDER_SRC
  });
  if (!confirmed) return;

  const token = getAdminToken();
  if (!token) return;
  isBusy = true;

  try {
    const results = await runWithConcurrency(items, 4, async (item) => {
      const res = await deleteTrashItemPermanently(item.type, item.id, token);
      if (handleUnauthorized(res)) throw new Error('unauthorized');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return item;
    });

    const succeeded = results.filter((r) => r.ok).map((r) => r.item);
    const failed = results.filter((r) => !r.ok).map((r) => r.item);

    for (const item of succeeded) {
      selectedTrashKeys.delete(makeItemKey(item.type, item.id));
    }
    for (const item of failed) {
      selectedTrashKeys.add(makeItemKey(item.type, item.id));
    }

    if (failed.length === 0) {
      toast({
        key: 'trash-delete',
        type: 'info',
        title: succeeded.length === 1 ? 'deleted forever' : `deleted ${succeeded.length} items forever`
      });
    } else {
      toast({
        key: 'trash-delete',
        type: 'error',
        title: `deleted ${succeeded.length} of ${items.length}`,
        message: `${failed.length} failed and stayed selected`
      });
    }

    await loadTrashData(true);
  } finally {
    isBusy = false;
  }
}

export async function refreshTrashCount() {
  await loadTrashData(false);
}

export async function openTrashModal() {
  const listEl = document.getElementById('trash-items-list');
  if (listEl) listEl.innerHTML = '<p class="catalog-status-msg">loading trash...</p>';
  openDialog('trash-dialog');
  await loadTrashData(true);
}

export function initTrash(options: { onArchiveUpdated: () => void | Promise<void> }) {
  onArchiveUpdatedCb = options.onArchiveUpdated;

  const closeBtn = document.getElementById('btn-close-trash-modal');
  const closeXBtn = document.getElementById('btn-x-trash-modal');
  const selectAllBtn = document.getElementById('btn-trash-select-all');
  const bulkRestoreBtn = document.getElementById('btn-trash-bulk-restore');
  const bulkDeleteBtn = document.getElementById('btn-trash-bulk-delete');
  const listEl = document.getElementById('trash-items-list');

  closeBtn?.addEventListener('click', () => closeDialog('trash-dialog'));
  closeXBtn?.addEventListener('click', () => closeDialog('trash-dialog'));

  selectAllBtn?.addEventListener('click', () => {
    const allSelected = trashedItems.length > 0 && selectedTrashKeys.size === trashedItems.length;
    selectedTrashKeys.clear();
    if (!allSelected) {
      for (const item of trashedItems) {
        selectedTrashKeys.add(makeItemKey(item.type, item.id));
      }
    }
    renderTrashList();
  });

  bulkRestoreBtn?.addEventListener('click', () => {
    const items = trashedItems.filter((item) => selectedTrashKeys.has(makeItemKey(item.type, item.id)));
    restoreItems(items);
  });

  bulkDeleteBtn?.addEventListener('click', () => {
    const items = trashedItems.filter((item) => selectedTrashKeys.has(makeItemKey(item.type, item.id)));
    permanentlyDeleteItems(items);
  });

  listEl?.addEventListener('error', (e: Event) => {
    const target = e.target as HTMLImageElement | null;
    if (target && target.tagName === 'IMG' && target.classList.contains('trash-thumb')) {
      target.src = PLACEHOLDER_SRC;
    }
  }, true);

  listEl?.addEventListener('change', (e: Event) => {
    const checkbox = e.target as HTMLInputElement | null;
    if (!checkbox || !checkbox.classList.contains('trash-item-check')) return;
    const row = checkbox.closest<HTMLElement>('.trash-row');
    const key = row?.dataset.key;
    if (!key) return;
    if (checkbox.checked) {
      selectedTrashKeys.add(key);
    } else {
      selectedTrashKeys.delete(key);
    }
    row.classList.toggle('is-selected', checkbox.checked);
    syncTrashToolbar();
  });

  listEl?.addEventListener('click', (e: Event) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-action]');
    if (!btn) return;
    const row = btn.closest<HTMLElement>('.trash-row');
    if (!row?.dataset.id || !row.dataset.type) return;
    const item = trashedItems.find((i) => String(i.id) === row.dataset.id && i.type === row.dataset.type);
    if (!item) return;

    if (btn.dataset.action === 'restore') {
      restoreItems([item]);
    } else if (btn.dataset.action === 'delete-forever') {
      permanentlyDeleteItems([item]);
    }
  });
}
