import { isContextMenuOpen } from './context-menu.js';
import { makeItemKey } from './render.js';

const selectedKeys = new Set<string>();
let lastAnchorKey: string | null = null;
let onChangeCallback: (() => void) | null = null;

export interface SelectionBarHandlers {
  getAllItems: () => any[];
  onCarouselAdd: () => void;
  onCarouselRemove: () => void;
  onDownload: () => void;
  onTrash: () => void;
  onOpenSingleMore: (anchorBtn: HTMLElement) => void;
  onSelectionChanged: () => void;
}

export function getSelectedKeys(): Set<string> {
  return selectedKeys;
}

export function isItemSelected(key: string): boolean {
  return selectedKeys.has(key);
}

export function isSelectMode(): boolean {
  return selectedKeys.size > 0;
}

export function getSelectedItems(allItems: any[]): any[] {
  return allItems.filter((item) => selectedKeys.has(makeItemKey(item.type, item.id)));
}

function notify() {
  onChangeCallback?.();
}

export function toggleSelection(key: string) {
  if (selectedKeys.has(key)) {
    selectedKeys.delete(key);
    if (lastAnchorKey === key) {
      lastAnchorKey = selectedKeys.size > 0 ? Array.from(selectedKeys).pop() || null : null;
    }
  } else {
    selectedKeys.add(key);
    lastAnchorKey = key;
  }
  notify();
}

export function selectSingle(key: string) {
  selectedKeys.clear();
  selectedKeys.add(key);
  lastAnchorKey = key;
  notify();
}

export function selectRangeTo(targetKey: string, orderedVisibleKeys: string[]) {
  if (!lastAnchorKey || !orderedVisibleKeys.includes(lastAnchorKey)) {
    selectedKeys.add(targetKey);
    lastAnchorKey = targetKey;
    notify();
    return;
  }

  const startIdx = orderedVisibleKeys.indexOf(lastAnchorKey);
  const endIdx = orderedVisibleKeys.indexOf(targetKey);
  if (endIdx === -1) {
    selectedKeys.add(targetKey);
    lastAnchorKey = targetKey;
    notify();
    return;
  }

  const from = Math.min(startIdx, endIdx);
  const to = Math.max(startIdx, endIdx);
  for (let i = from; i <= to; i++) {
    const k = orderedVisibleKeys.at(i);
    if (k) selectedKeys.add(k);
  }
  lastAnchorKey = targetKey;
  notify();
}

export function clearSelection() {
  if (selectedKeys.size === 0 && lastAnchorKey === null) return;
  selectedKeys.clear();
  lastAnchorKey = null;
  notify();
}

export function setSelectedKeys(keys: Iterable<string>) {
  selectedKeys.clear();
  for (const k of keys) selectedKeys.add(k);
  lastAnchorKey = selectedKeys.size > 0 ? Array.from(selectedKeys).pop() || null : null;
  notify();
}

export function pruneSelection(validItems: any[]) {
  const valid = new Set(validItems.map((item) => makeItemKey(item.type, item.id)));
  let changed = false;
  for (const key of Array.from(selectedKeys)) {
    if (!valid.has(key)) {
      selectedKeys.delete(key);
      changed = true;
    }
  }
  if (lastAnchorKey && !valid.has(lastAnchorKey)) {
    lastAnchorKey = selectedKeys.size > 0 ? Array.from(selectedKeys).pop() || null : null;
  }
  return changed;
}

export function syncSelectionUI(allItems: any[]) {
  const bar = document.getElementById('selection-bar');
  const countEl = document.getElementById('selection-count');
  const addCarouselBtn = document.getElementById('sel-btn-carousel-add') as HTMLButtonElement | null;
  const removeCarouselBtn = document.getElementById('sel-btn-carousel-remove') as HTMLButtonElement | null;
  const moreBtn = document.getElementById('sel-btn-more') as HTMLButtonElement | null;

  const count = selectedKeys.size;
  const active = count > 0;
  document.body.classList.toggle('has-selection', active);

  if (bar) bar.hidden = !active;
  if (countEl) countEl.textContent = `${count} selected`;

  if (active) {
    const selected = getSelectedItems(allItems);
    const hasPhoto = selected.some((item) => item.type === 'photo');
    if (addCarouselBtn) addCarouselBtn.hidden = !hasPhoto;
    if (removeCarouselBtn) removeCarouselBtn.hidden = !hasPhoto;
    if (moreBtn) moreBtn.hidden = count !== 1;
  }

  document.querySelectorAll<HTMLElement>('#items-container .asset-card, #items-container .list-row').forEach((el) => {
    const key = el.dataset.type && el.dataset.id ? makeItemKey(el.dataset.type, el.dataset.id) : '';
    const isSel = Boolean(key && selectedKeys.has(key));
    el.classList.toggle('is-selected', isSel);
    el.setAttribute('aria-selected', String(isSel));
    const checkBtn = el.querySelector('.card-select-btn');
    checkBtn?.setAttribute('aria-pressed', String(isSel));
  });
}

export function initSelectionBar(handlers: SelectionBarHandlers) {
  onChangeCallback = handlers.onSelectionChanged;

  document.getElementById('sel-btn-carousel-add')?.addEventListener('click', handlers.onCarouselAdd);
  document.getElementById('sel-btn-carousel-remove')?.addEventListener('click', handlers.onCarouselRemove);
  document.getElementById('sel-btn-download')?.addEventListener('click', handlers.onDownload);
  document.getElementById('sel-btn-trash')?.addEventListener('click', handlers.onTrash);
  document.getElementById('sel-btn-more')?.addEventListener('click', (e) => {
    const btn = e.currentTarget as HTMLElement | null;
    if (btn) handlers.onOpenSingleMore(btn);
  });
  document.getElementById('sel-btn-clear')?.addEventListener('click', () => clearSelection());

  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if (selectedKeys.size === 0) return;
    if (isContextMenuOpen()) return;
    if (document.querySelector('dialog[open]')) return;
    clearSelection();
  });

  syncSelectionUI(handlers.getAllItems());
}
