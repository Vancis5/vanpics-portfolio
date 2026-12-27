import { fetchArchives, updateArchiveItem } from './api.js';
import { getAdminToken, handleUnauthorized } from './auth.js';
import { renderArchivesList, ViewMode } from './render.js';
import { toast } from './toast.js';

let activeFilter = localStorage.getItem('vanpics_cms_filter_type') || 'all';
let searchQuery = localStorage.getItem('vanpics_cms_search') || '';
let viewMode: ViewMode = (localStorage.getItem('vanpics_cms_view') as ViewMode) || 'grid';
let globalArchivesList: any[] = [];

export function getArchivesList(): any[] {
  return globalArchivesList;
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

  renderArchivesList(itemsContainer, globalArchivesList, activeFilter, searchQuery, sortVal, groupVal, viewMode);
  updateClearButtonVisibility();
  updateViewToggleUI();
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
  const item = globalArchivesList.find((x) => String(x.id) === String(id) && x.type === type);
  if (!item) return;

  const token = getAdminToken();
  if (!token) return;

  const payload = type === 'photo'
    ? {
        title: field === 'title' ? (value || 'untitled') : (item.title || 'untitled'),
        date: item.date || '',
        location: field === 'location' ? value : (item.location || ''),
        category: item.category || '',
        aspectRatio: item.aspectRatio ?? item.aspect_ratio ?? 1,
        desc: item.desc || '',
        heroSlide: Boolean(item.hero_slide || item.heroSlide)
      }
    : {
        title: field === 'title' ? (value || 'untitled') : (item.title || 'untitled'),
        date: item.date || '',
        location: field === 'location' ? value : (item.location || ''),
        music: item.music || '',
        desc: item.desc || ''
      };

  const retry = () => saveInlineField(type, id, field, value);

  try {
    const res = await updateArchiveItem(type, id, payload, token);
    if (handleUnauthorized(res)) return;
    if (res.ok) {
      item[field] = payload[field];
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
    itemsContainer.addEventListener('click', (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (!target || target.closest('input.list-inp')) return;

      const card = target.closest('.asset-card, .list-row') as HTMLElement | null;
      if (card?.dataset.id && card.dataset.type) {
        options.onOpenEdit(card.dataset.type, card.dataset.id);
      }
    });

    itemsContainer.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key !== 'Enter') return;
      const target = e.target as HTMLElement | null;
      if (!target || !target.classList.contains('asset-card')) return;
      if (target.dataset.id && target.dataset.type) {
        options.onOpenEdit(target.dataset.type, target.dataset.id);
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
}
