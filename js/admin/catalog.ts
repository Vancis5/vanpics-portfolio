import {
  fetchArchives,
  updateArchiveItem,
  deleteArchiveItem,
  restoreTrashItem,
  downloadPhotoOriginal,
  downloadPublicMedia,
} from './api.js';
import { getAdminToken, handleUnauthorized } from './auth.js';
import { renderArchivesList, makeItemKey, ViewMode } from './render.js';
import { toast } from './toast.js';
import { runWithConcurrency } from './utils.js';
import { openContextMenu, ContextMenuItem } from './context-menu.js';
import {
  initSelectionBar,
  getSelectedKeys,
  getSelectedItems,
  isItemSelected,
  isSelectMode,
  toggleSelection,
  selectSingle,
  selectRangeTo,
  clearSelection,
  setSelectedKeys,
  pruneSelection,
  syncSelectionUI,
} from './selection.js';

let activeFilter = localStorage.getItem('vanpics_cms_filter_type') || 'all';
let searchQuery = localStorage.getItem('vanpics_cms_search') || '';
let viewMode: ViewMode = (localStorage.getItem('vanpics_cms_view') as ViewMode) || 'grid';
let globalArchivesList: any[] = [];
let suppressNextClick = false;

export function getArchivesList(): any[] {
  return globalArchivesList;
}

function getOrderedVisibleKeys(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('#items-container .asset-card, #items-container .list-row'))
    .filter((el) => el.dataset.type && el.dataset.id)
    .map((el) => makeItemKey(el.dataset.type!, el.dataset.id!));
}

function findItem(type: string, id: string | number): any | undefined {
  return globalArchivesList.find((x) => String(x.id) === String(id) && x.type === type);
}

function isHeroSlide(item: any): boolean {
  return Boolean(
    item.hero_slide === 1 || item.hero_slide === true || item.hero_slide === 'true' ||
    item.heroSlide === 1 || item.heroSlide === true || item.heroSlide === 'true'
  );
}

function buildUpdatePayload(item: any, overrides: Record<string, unknown> = {}) {
  if (item.type === 'photo') {
    return {
      title: item.title || 'untitled',
      date: item.date || '',
      location: item.location || '',
      category: item.category || '',
      aspectRatio: item.aspectRatio ?? item.aspect_ratio ?? 1,
      desc: item.desc || '',
      heroSlide: isHeroSlide(item),
      isHidden: Boolean(item.is_hidden),
      ...overrides,
    };
  }
  return {
    title: item.title || 'untitled',
    date: item.date || '',
    location: item.location || '',
    aspectRatio: item.aspectRatio ?? item.aspect_ratio ?? 1,
    music: item.music || '',
    desc: item.desc || '',
    isHidden: Boolean(item.is_hidden),
    ...overrides,
  };
}

function updateClearButtonVisibility() {
  const btn = document.getElementById('btn-clear-filters');
  const sortEl = document.getElementById('filter-sort') as HTMLSelectElement | null;
  const groupEl = document.getElementById('filter-group') as HTMLSelectElement | null;

  const isDefault =
    searchQuery === '' &&
    activeFilter === 'all' &&
    (!sortEl || sortEl.value === 'date-desc') &&
    (!groupEl || groupEl.value === 'none');

  btn?.classList.toggle('visible', !isDefault);
}

function updateViewToggleUI() {
  const toggle = document.querySelector('.view-toggle');
  const gridBtn = document.getElementById('view-grid-btn');
  const listBtn = document.getElementById('view-list-btn');
  const isGrid = viewMode === 'grid';

  toggle?.classList.toggle('is-list', !isGrid);
  gridBtn?.classList.toggle('active', isGrid);
  gridBtn?.setAttribute('aria-pressed', isGrid ? 'true' : 'false');
  listBtn?.classList.toggle('active', !isGrid);
  listBtn?.setAttribute('aria-pressed', !isGrid ? 'true' : 'false');
}

export function renderArchives() {
  const itemsContainer = document.getElementById('items-container');
  const sortEl = document.getElementById('filter-sort') as HTMLSelectElement | null;
  const groupEl = document.getElementById('filter-group') as HTMLSelectElement | null;
  const sortVal = sortEl?.value || 'date-desc';
  const groupVal = groupEl?.value || 'none';

  renderArchivesList(
    itemsContainer,
    globalArchivesList,
    activeFilter,
    searchQuery,
    sortVal,
    groupVal,
    viewMode,
    getSelectedKeys()
  );
  updateClearButtonVisibility();
  updateViewToggleUI();
  syncSelectionUI(globalArchivesList);
}

export async function loadArchives() {
  const itemsContainer = document.getElementById('items-container');
  try {
    const data = await fetchArchives(getAdminToken());

    globalArchivesList = [
      ...data.photos.map((p: any) => ({ ...p, type: 'photo' })),
      ...data.videos.map((v: any) => ({ ...v, type: 'video' }))
    ];

    globalArchivesList.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
    pruneSelection(globalArchivesList);
    renderArchives();
  } catch {
    if (itemsContainer) {
      itemsContainer.innerHTML = `<p class="catalog-status-msg">failed to connect to archive database.</p>`;
    }
  }
}

function handleClearFilters() {
  const searchInput = document.getElementById('dashboard-search') as HTMLInputElement | null;
  const mobileSearchInput = document.getElementById('mobile-dashboard-search') as HTMLInputElement | null;
  const filterTypeEl = document.getElementById('filter-type') as HTMLSelectElement | null;
  const filterSortEl = document.getElementById('filter-sort') as HTMLSelectElement | null;
  const filterGroupEl = document.getElementById('filter-group') as HTMLSelectElement | null;

  searchQuery = '';
  if (searchInput) searchInput.value = '';
  if (mobileSearchInput) mobileSearchInput.value = '';
  localStorage.setItem('vanpics_cms_search', '');

  activeFilter = 'all';
  if (filterTypeEl) filterTypeEl.value = 'all';
  document.querySelectorAll<HTMLElement>('#mobile-type-chips .mobile-chip').forEach((chip) => {
    const on = chip.dataset.filter === 'all';
    chip.classList.toggle('active', on);
    chip.setAttribute('aria-pressed', String(on));
  });
  localStorage.setItem('vanpics_cms_filter_type', 'all');

  if (filterSortEl) filterSortEl.value = 'date-desc';
  localStorage.setItem('vanpics_cms_filter_sort', 'date-desc');

  if (filterGroupEl) filterGroupEl.value = 'none';
  localStorage.setItem('vanpics_cms_filter_group', 'none');

  renderArchives();
}

async function saveInlineField(type: string, id: string, field: 'title' | 'location', value: string) {
  const item = findItem(type, id);
  if (!item) return;

  const token = getAdminToken();
  if (!token) return;

  const overrides = field === 'title' ? { title: value || 'untitled' } : { location: value };
  const payload = buildUpdatePayload(item, overrides);
  const retry = () => saveInlineField(type, id, field, value);

  try {
    const res = await updateArchiveItem(type, id, payload, token);
    if (handleUnauthorized(res)) return;
    if (res.ok) {
      if (field === 'title') {
        item.title = payload.title;
      } else {
        item.location = payload.location;
      }
      toast({
        key: `save-${type}-${id}`,
        type: 'success',
        title: 'changes saved',
        message: payload.title
      });
    } else {
      toast({
        key: `save-${type}-${id}`,
        type: 'error',
        title: "couldn't save",
        message: payload.title,
        action: { label: 'retry', onClick: retry }
      });
    }
  } catch {
    toast({
      key: `save-${type}-${id}`,
      type: 'error',
      title: "couldn't save",
      message: 'connection failed',
      action: { label: 'retry', onClick: retry }
    });
  }
}

function guessDownloadFilename(item: any, url: string): string {
  const base = String(item.title || `${item.type}-${item.id}`)
    .toLowerCase()
    .replace(/[^a-z0-9\-_]+/g, '-')
    .replace(/^-+|-+$/g, '') || `${item.type}-${item.id}`;
  try {
    const pathname = new URL(url, window.location.origin).pathname;
    const dot = pathname.lastIndexOf('.');
    const ext = dot !== -1 ? pathname.slice(dot) : '';
    if (ext && /^[.a-z0-9]{2,8}$/i.test(ext)) return `${base}${ext.toLowerCase()}`;
  } catch {}
  return item.type === 'video' ? `${base}.mp4` : `${base}.webp`;
}

async function copyMediaLink(item: any) {
  const absoluteUrl = new URL(item.src || '', window.location.origin).href;
  try {
    await navigator.clipboard.writeText(absoluteUrl);
    toast({
      key: 'copy-link',
      type: 'success',
      title: 'media link copied',
      message: item.title || 'untitled'
    });
  } catch {
    toast({
      key: 'copy-link',
      type: 'error',
      title: "couldn't copy link",
      message: absoluteUrl
    });
  }
}

async function toggleHidden(item: any) {
  const token = getAdminToken();
  if (!token) return;
  const nextHidden = !Boolean(item.is_hidden);
  const payload = buildUpdatePayload(item, { isHidden: nextHidden });

  try {
    const res = await updateArchiveItem(item.type, item.id, payload, token);
    if (handleUnauthorized(res)) return;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    item.is_hidden = nextHidden ? 1 : 0;
    renderArchives();
    toast({
      key: `hide-${item.type}-${item.id}`,
      type: 'success',
      title: nextHidden ? 'hidden from public' : 'published',
      message: item.title || 'untitled'
    });
  } catch {
    toast({
      key: `hide-${item.type}-${item.id}`,
      type: 'error',
      title: nextHidden ? "couldn't hide" : "couldn't publish",
      message: item.title || 'untitled'
    });
  }
}

async function setCarouselBulk(items: any[], heroSlide: boolean) {
  const token = getAdminToken();
  if (!token || items.length === 0) return;

  const photos = items.filter((item) => item.type === 'photo');
  const skippedVideos = items.length - photos.length;
  if (photos.length === 0) {
    toast({
      key: 'bulk-carousel',
      type: 'info',
      title: 'videos skipped',
      message: `carousel is photos only (${skippedVideos} skipped)`
    });
    return;
  }

  const results = await runWithConcurrency(photos, 4, async (item) => {
    const payload = buildUpdatePayload(item, { heroSlide });
    const res = await updateArchiveItem('photo', item.id, payload, token);
    if (handleUnauthorized(res)) throw new Error('unauthorized');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    item.hero_slide = heroSlide ? 1 : 0;
    item.heroSlide = heroSlide;
    return item;
  });

  const succeeded = results.filter((r) => r.ok).map((r) => r.item);
  const failed = results.filter((r) => !r.ok).map((r) => r.item);

  const skippedSuffix = skippedVideos > 0 ? ` (${skippedVideos} video${skippedVideos === 1 ? '' : 's'} skipped)` : '';

  if (failed.length > 0) {
    setSelectedKeys(failed.map((i) => makeItemKey(i.type, i.id)));
    toast({
      key: 'bulk-carousel',
      type: 'error',
      title: heroSlide ? `featured ${succeeded.length} of ${photos.length}` : `removed ${succeeded.length} of ${photos.length}`,
      message: `${failed.length} failed and stayed selected${skippedSuffix}`
    });
  } else {
    toast({
      key: 'bulk-carousel',
      type: 'success',
      title: heroSlide
        ? (succeeded.length === 1 ? 'added to carousel' : `added ${succeeded.length} to carousel`)
        : (succeeded.length === 1 ? 'removed from carousel' : `removed ${succeeded.length} from carousel`),
      message: skippedSuffix ? skippedSuffix.trim() : (succeeded.length === 1 ? (succeeded[0].title || 'untitled') : undefined)
    });
  }

  renderArchives();
}

async function downloadSingleItem(item: any) {
  const token = getAdminToken();
  if (item.type === 'photo' && item.has_original) {
    if (!token) return;
    toast({ key: `dl-${item.type}-${item.id}`, type: 'info', title: 'downloading original', message: item.original_filename || item.title || 'untitled' });
    try {
      const res = await downloadPhotoOriginal(item.id, item.original_filename || guessDownloadFilename(item, item.src), token);
      if (handleUnauthorized(res)) return;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      toast({ key: `dl-${item.type}-${item.id}`, type: 'success', title: 'download started', message: item.original_filename || item.title || 'untitled' });
    } catch {
      toast({ key: `dl-${item.type}-${item.id}`, type: 'error', title: "couldn't download original", message: item.title || 'untitled' });
    }
    return;
  }

  const targetUrl = item.type === 'photo' ? (item.raw_src || item.src) : item.src;
  const filename = guessDownloadFilename(item, targetUrl);
  try {
    await downloadPublicMedia(targetUrl, filename);
    toast({ key: `dl-${item.type}-${item.id}`, type: 'success', title: 'download started', message: item.title || 'untitled' });
  } catch {
    toast({ key: `dl-${item.type}-${item.id}`, type: 'error', title: "couldn't download", message: item.title || 'untitled' });
  }
}

async function downloadBulk(items: any[]) {
  if (items.length === 0) return;
  if (items.length === 1) {
    await downloadSingleItem(items[0]);
    return;
  }

  let index = 0;

  const results = await runWithConcurrency(items, 2, async (item) => {
    const myDelay = (index++) * 180;
    if (myDelay > 0) await new Promise((r) => setTimeout(r, myDelay));

    const targetUrl = item.type === 'photo' ? (item.raw_src || item.src) : item.src;
    await downloadPublicMedia(targetUrl, guessDownloadFilename(item, targetUrl));
    return item;
  });

  const succeeded = results.filter((r) => r.ok);
  const failed = results.filter((r) => !r.ok).map((r) => r.item);

  if (failed.length > 0) {
    setSelectedKeys(failed.map((i) => makeItemKey(i.type, i.id)));
    toast({
      key: 'bulk-download',
      type: 'error',
      title: `downloaded ${succeeded.length} of ${items.length}`,
      message: `${failed.length} failed and stayed selected`
    });
  } else {
    toast({
      key: 'bulk-download',
      type: 'success',
      title: `downloading ${succeeded.length} items`
    });
  }
}

async function trashItems(items: any[], fromBulkBarOrMenu = false) {
  const token = getAdminToken();
  if (!token || items.length === 0) return;

  const results = await runWithConcurrency(items, 4, async (item) => {
    const res = await deleteArchiveItem(item.type, item.id, token);
    if (handleUnauthorized(res)) throw new Error('unauthorized');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return item;
  });

  const succeeded = results.filter((r) => r.ok).map((r) => r.item);
  const failed = results.filter((r) => !r.ok).map((r) => r.item);

  if (fromBulkBarOrMenu) {
    if (failed.length > 0) {
      setSelectedKeys(failed.map((i) => makeItemKey(i.type, i.id)));
    } else {
      clearSelection();
    }
  }

  await loadArchives();

  if (failed.length > 0) {
    toast({
      key: 'bulk-trash',
      type: 'error',
      title: `moved ${succeeded.length} of ${items.length} to trash`,
      message: `${failed.length} failed and stayed selected`
    });
    return;
  }

  const undoRestore = async () => {
    const restoreToken = getAdminToken();
    if (!restoreToken) return;
    await runWithConcurrency(succeeded, 4, async (item) => {
      const res = await restoreTrashItem(item.type, item.id, restoreToken);
      if (handleUnauthorized(res)) throw new Error('unauthorized');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return item;
    });
    await loadArchives();
    toast({
      key: 'undo-trash',
      type: 'success',
      title: succeeded.length === 1 ? 'restored' : `restored ${succeeded.length} items`
    });
  };

  toast({
    key: 'move-to-trash',
    type: 'info',
    title: succeeded.length === 1 ? 'moved to trash' : `moved ${succeeded.length} items to trash`,
    message: succeeded.length === 1 ? (succeeded[0].title || 'untitled') : undefined,
    action: { label: 'undo', onClick: undoRestore }
  });
}

function buildSingleMenuItems(
  item: any,
  onOpenEdit: (type: string, id: string | number) => void
): ContextMenuItem[] {
  const key = makeItemKey(item.type, item.id);
  const selected = isItemSelected(key);
  const menuItems: ContextMenuItem[] = [
    {
      label: 'edit',
      icon: 'edit',
      onSelect: () => onOpenEdit(item.type, item.id),
    },
  ];

  if (item.type === 'photo') {
    const inCarousel = isHeroSlide(item);
    menuItems.push({
      label: inCarousel ? 'remove from carousel' : 'feature in carousel',
      icon: inCarousel ? 'star-off' : 'star',
      onSelect: () => setCarouselBulk([item], !inCarousel),
    });
  }

  menuItems.push(
    {
      label: item.is_hidden ? 'publish' : 'hide',
      icon: item.is_hidden ? 'eye' : 'eye-off',
      onSelect: () => toggleHidden(item),
    },
    {
      label: 'copy media link',
      icon: 'link',
      onSelect: () => copyMediaLink(item),
    },
    {
      label: item.type === 'photo' && item.has_original ? 'download original' : 'download',
      icon: 'download',
      onSelect: () => downloadSingleItem(item),
    },
    {
      label: selected ? 'deselect' : 'select',
      icon: 'check-square',
      onSelect: () => toggleSelection(key),
    },
    { type: 'divider' },
    {
      label: 'move to trash',
      icon: 'trash',
      danger: true,
      onSelect: () => trashItems([item], false),
    }
  );

  return menuItems;
}

function buildMultiMenuItems(items: any[]): ContextMenuItem[] {
  const hasPhoto = items.some((i) => i.type === 'photo');
  const menuItems: ContextMenuItem[] = [];

  if (hasPhoto) {
    menuItems.push(
      {
        label: 'add to carousel',
        icon: 'star',
        onSelect: () => setCarouselBulk(items, true),
      },
      {
        label: 'remove from carousel',
        icon: 'star-off',
        onSelect: () => setCarouselBulk(items, false),
      }
    );
  }

  menuItems.push(
    {
      label: 'download',
      icon: 'download',
      onSelect: () => downloadBulk(items),
    },
    { type: 'divider' },
    {
      label: `move ${items.length} items to trash`,
      icon: 'trash',
      danger: true,
      onSelect: () => trashItems(items, true),
    }
  );

  return menuItems;
}

export function initCatalog(options: {
  onOpenEdit: (type: string, id: string | number) => void;
}) {
  const searchInput = document.getElementById('dashboard-search') as HTMLInputElement | null;
  const mobileSearchInput = document.getElementById('mobile-dashboard-search') as HTMLInputElement | null;
  const filterTypeDrop = document.getElementById('filter-type') as HTMLSelectElement | null;
  const filterSortDrop = document.getElementById('filter-sort') as HTMLSelectElement | null;
  const filterGroupDrop = document.getElementById('filter-group') as HTMLSelectElement | null;
  const btnClearFilters = document.getElementById('btn-clear-filters');
  const gridBtn = document.getElementById('view-grid-btn');
  const listBtn = document.getElementById('view-list-btn');
  const itemsContainer = document.getElementById('items-container');

  if (searchInput) searchInput.value = searchQuery;
  if (mobileSearchInput) mobileSearchInput.value = searchQuery;
  if (filterTypeDrop) filterTypeDrop.value = activeFilter;
  if (filterSortDrop) filterSortDrop.value = localStorage.getItem('vanpics_cms_filter_sort') || 'date-desc';
  if (filterGroupDrop) filterGroupDrop.value = localStorage.getItem('vanpics_cms_filter_group') || 'none';

  initSelectionBar({
    getAllItems: () => globalArchivesList,
    onCarouselAdd: () => setCarouselBulk(getSelectedItems(globalArchivesList), true),
    onCarouselRemove: () => setCarouselBulk(getSelectedItems(globalArchivesList), false),
    onDownload: () => downloadBulk(getSelectedItems(globalArchivesList)),
    onTrash: () => trashItems(getSelectedItems(globalArchivesList), true),
    onOpenSingleMore: (anchorBtn) => {
      const selected = getSelectedItems(globalArchivesList);
      if (selected.length !== 1) return;
      const rect = anchorBtn.getBoundingClientRect();
      openContextMenu({
        x: rect.left,
        y: rect.top - 8,
        items: buildSingleMenuItems(selected[0], options.onOpenEdit),
        returnFocusEl: anchorBtn,
      });
    },
    onSelectionChanged: () => syncSelectionUI(globalArchivesList),
  });

  document.querySelectorAll<HTMLElement>('.select-pill').forEach((pill) => {
    let wasOpen = false;
    pill.addEventListener('pointerdown', () => {
      const select = pill.querySelector('select');
      wasOpen = Boolean(select?.matches(':open'));
    });
    pill.addEventListener('click', (e) => {
      const select = pill.querySelector('select');
      if (!select || e.target === select) return;
      if (wasOpen) {
        wasOpen = false;
        return;
      }
      select.focus();
      select.showPicker?.();
    });
  });

  const syncSearch = (val: string) => {
    searchQuery = val.trim();
    if (searchInput && searchInput.value !== val) searchInput.value = val;
    if (mobileSearchInput && mobileSearchInput.value !== val) mobileSearchInput.value = val;
    localStorage.setItem('vanpics_cms_search', searchQuery);
    renderArchives();
  };

  searchInput?.addEventListener('input', (e: Event) => syncSearch((e.target as HTMLInputElement).value));
  mobileSearchInput?.addEventListener('input', (e: Event) => syncSearch((e.target as HTMLInputElement).value));

  const syncTypeChips = (val: string) => {
    document.querySelectorAll<HTMLElement>('#mobile-type-chips .mobile-chip').forEach((chip) => {
      const on = chip.dataset.filter === val;
      chip.classList.toggle('active', on);
      chip.setAttribute('aria-pressed', String(on));
    });
  };
  syncTypeChips(activeFilter);

  document.getElementById('mobile-type-chips')?.addEventListener('click', (e: Event) => {
    const chip = (e.target as HTMLElement | null)?.closest<HTMLElement>('.mobile-chip');
    const val = chip?.dataset.filter;
    if (!val) return;
    activeFilter = val;
    if (filterTypeDrop) filterTypeDrop.value = val;
    localStorage.setItem('vanpics_cms_filter_type', val);
    syncTypeChips(val);
    renderArchives();
  });

  filterTypeDrop?.addEventListener('change', (e: Event) => {
    activeFilter = (e.target as HTMLSelectElement).value;
    localStorage.setItem('vanpics_cms_filter_type', activeFilter);
    syncTypeChips(activeFilter);
    renderArchives();
  });

  const moreBtn = document.getElementById('btn-mobile-more');
  const moreMenu = document.getElementById('mobile-more-menu');
  const closeMore = () => {
    if (!moreMenu || !moreBtn) return;
    moreMenu.hidden = true;
    moreBtn.setAttribute('aria-expanded', 'false');
  };
  moreBtn?.addEventListener('click', (e: Event) => {
    e.stopPropagation();
    if (!moreMenu) return;
    const next = moreMenu.hidden;
    moreMenu.hidden = !next;
    moreBtn.setAttribute('aria-expanded', String(next));
  });
  document.addEventListener('click', (e: Event) => {
    if (moreMenu && !moreMenu.hidden && !moreMenu.contains(e.target as Node) && e.target !== moreBtn) {
      closeMore();
    }
  });
  document.getElementById('btn-mobile-utilities')?.addEventListener('click', () => {
    closeMore();
    document.getElementById('btn-open-utilities-modal')?.click();
  });
  document.getElementById('btn-mobile-logout')?.addEventListener('click', () => {
    closeMore();
    document.getElementById('btn-logout')?.click();
  });
  document.getElementById('btn-mobile-add-media')?.addEventListener('click', () => {
    document.getElementById('btn-open-upload-modal')?.click();
  });

  filterSortDrop?.addEventListener('change', (e: Event) => {
    localStorage.setItem('vanpics_cms_filter_sort', (e.target as HTMLSelectElement).value);
    renderArchives();
  });

  filterGroupDrop?.addEventListener('change', (e: Event) => {
    localStorage.setItem('vanpics_cms_filter_group', (e.target as HTMLSelectElement).value);
    renderArchives();
  });

  const switchView = (next: ViewMode) => {
    if (viewMode === next) return;
    viewMode = next;
    localStorage.setItem('vanpics_cms_view', next);
    renderArchives();
    if (itemsContainer) {
      itemsContainer.classList.remove('is-fading-in');
      void itemsContainer.offsetWidth;
      itemsContainer.classList.add('is-fading-in');
    }
  };

  gridBtn?.addEventListener('click', () => switchView('grid'));
  listBtn?.addEventListener('click', () => switchView('list'));
  btnClearFilters?.addEventListener('click', handleClearFilters);

  if (itemsContainer) {
    // Touch long-press enters select mode
    let longPressTimer: ReturnType<typeof setTimeout> | null = null;
    let pressStartX = 0;
    let pressStartY = 0;

    const cancelLongPress = () => {
      if (longPressTimer !== null) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };

    itemsContainer.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      const target = e.target as HTMLElement | null;
      if (!target || target.closest('input.list-inp')) return;
      const card = target.closest<HTMLElement>('.asset-card, .list-row');
      if (!card?.dataset.id || !card.dataset.type) return;

      pressStartX = e.clientX;
      pressStartY = e.clientY;
      const key = makeItemKey(card.dataset.type, card.dataset.id);

      cancelLongPress();
      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        suppressNextClick = true;
        if (!isItemSelected(key)) {
          selectSingle(key);
        }
        try {
          navigator.vibrate?.(12);
        } catch {}
      }, 450);
    });

    itemsContainer.addEventListener('pointermove', (e: PointerEvent) => {
      if (longPressTimer === null) return;
      if (Math.hypot(e.clientX - pressStartX, e.clientY - pressStartY) > 10) {
        cancelLongPress();
      }
    });

    itemsContainer.addEventListener('pointerup', cancelLongPress);
    itemsContainer.addEventListener('pointercancel', cancelLongPress);
    window.addEventListener('scroll', cancelLongPress, true);

    itemsContainer.addEventListener('click', (e: MouseEvent) => {
      if (suppressNextClick) {
        suppressNextClick = false;
        e.preventDefault();
        return;
      }

      const target = e.target as HTMLElement | null;
      if (!target) return;

      const selectBtn = target.closest<HTMLElement>('.card-select-btn');
      if (selectBtn) {
        e.preventDefault();
        e.stopPropagation();
        const card = selectBtn.closest<HTMLElement>('.asset-card, .list-row');
        if (!card?.dataset.id || !card.dataset.type) return;
        const key = makeItemKey(card.dataset.type, card.dataset.id);
        if (e.shiftKey && isSelectMode()) {
          selectRangeTo(key, getOrderedVisibleKeys());
        } else {
          toggleSelection(key);
        }
        return;
      }

      if (target.closest('input.list-inp')) return;

      const card = target.closest<HTMLElement>('.asset-card, .list-row');
      if (!card?.dataset.id || !card.dataset.type) return;
      const key = makeItemKey(card.dataset.type, card.dataset.id);

      if (e.shiftKey && isSelectMode()) {
        e.preventDefault();
        selectRangeTo(key, getOrderedVisibleKeys());
        return;
      }

      if (isSelectMode()) {
        e.preventDefault();
        toggleSelection(key);
        return;
      }

      options.onOpenEdit(card.dataset.type, card.dataset.id);
    });

    const openMenuForCard = (card: HTMLElement, x: number, y: number) => {
      if (!card.dataset.id || !card.dataset.type) return;
      const item = findItem(card.dataset.type, card.dataset.id);
      if (!item) return;

      const key = makeItemKey(item.type, item.id);
      const selected = isItemSelected(key);
      const selCount = getSelectedKeys().size;

      if (!selected && selCount > 0) {
        clearSelection();
      }

      if (selected && selCount >= 2) {
        openContextMenu({
          x,
          y,
          items: buildMultiMenuItems(getSelectedItems(globalArchivesList)),
          returnFocusEl: card,
        });
      } else {
        openContextMenu({
          x,
          y,
          items: buildSingleMenuItems(item, options.onOpenEdit),
          returnFocusEl: card,
        });
      }
    };

    itemsContainer.addEventListener('contextmenu', (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || target.closest('input.list-inp')) return;
      const card = target.closest<HTMLElement>('.asset-card, .list-row');
      if (!card?.dataset.id || !card.dataset.type) return;

      e.preventDefault();
      if (suppressNextClick) return;
      openMenuForCard(card, e.clientX, e.clientY);
    });

    itemsContainer.addEventListener('keydown', (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || target.closest('input.list-inp')) return;
      const card = target.closest<HTMLElement>('.asset-card, .list-row');
      if (!card?.dataset.id || !card.dataset.type) return;

      if ((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu') {
        e.preventDefault();
        const rect = card.getBoundingClientRect();
        openMenuForCard(card, rect.left + 16, rect.top + Math.min(rect.height, 80));
        return;
      }

      if (e.key === 'Enter' && target === card) {
        if (isSelectMode()) {
          toggleSelection(makeItemKey(card.dataset.type, card.dataset.id));
        } else {
          options.onOpenEdit(card.dataset.type, card.dataset.id);
        }
      }
    });

    itemsContainer.addEventListener('change', (e: Event) => {
      const input = e.target as HTMLInputElement | null;
      if (!input || !input.classList.contains('list-inp')) return;
      const row = input.closest('.list-row') as HTMLElement | null;
      const field = input.dataset.field as 'title' | 'location' | undefined;
      if (row?.dataset.id && row.dataset.type && field) {
        saveInlineField(row.dataset.type, row.dataset.id, field, input.value.trim());
      }
    });
  }

  updateViewToggleUI();
  loadArchives();

  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'a') return;
    if (e.altKey || e.shiftKey) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.matches('input, textarea') || target.isContentEditable)) return;
    if (document.querySelector('dialog[open]')) return;
    const visibleKeys = getOrderedVisibleKeys();
    if (visibleKeys.length === 0) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    setSelectedKeys(visibleKeys);
  });
}
