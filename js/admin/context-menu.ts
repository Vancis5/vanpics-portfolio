export type ContextMenuIcon =
  | 'edit'
  | 'star'
  | 'star-off'
  | 'eye'
  | 'eye-off'
  | 'link'
  | 'download'
  | 'check-square'
  | 'trash';

const MENU_ICON_PATHS = new Map<ContextMenuIcon, string>([
  ['edit', '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>'],
  ['star', '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>'],
  ['star-off', '<path d="M8.34 8.34 2 9.27l5 4.87L5.82 21 12 17.77 18.18 21l-.59-3.43"/><path d="M18.42 12.76 22 9.27l-6.91-1L12 2l-1.44 2.91"/><path d="m2 2 20 20"/>'],
  ['eye', '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>'],
  ['eye-off', '<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c6.5 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3.5 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><path d="m2 2 20 20"/>'],
  ['link', '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'],
  ['download', '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>'],
  ['check-square', '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m8 12.5 2.5 2.5 5.5-6"/>'],
  ['trash', '<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>'],
]);

function renderIconHtml(icon?: ContextMenuIcon): string {
  if (!icon) return '';
  const body = MENU_ICON_PATHS.get(icon);
  if (!body) return '';
  return `<span class="cms-menu-icon" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg></span>`;
}

export type ContextMenuItem =
  | { type: 'divider' }
  | {
      type?: 'action';
      label: string;
      icon?: ContextMenuIcon;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    };

export interface OpenContextMenuOptions {
  x: number;
  y: number;
  items: ContextMenuItem[];
  returnFocusEl?: HTMLElement | null;
}

let activeReturnFocus: HTMLElement | null = null;
let listenersBound = false;
let menuOpen = false;

function getMenuEl(): HTMLElement | null {
  return document.getElementById('cms-context-menu');
}

function supportsPopover(el: HTMLElement): boolean {
  return typeof (el as HTMLElement & { showPopover?: () => void }).showPopover === 'function';
}

export function isContextMenuOpen(): boolean {
  return menuOpen;
}

export function closeContextMenu(restoreFocus = false) {
  const menu = getMenuEl();
  if (!menu || !menuOpen) return;

  menuOpen = false;
  menu.classList.remove('is-open');
  document.body.classList.remove('has-context-menu');
  if (supportsPopover(menu)) {
    try {
      (menu as HTMLElement & { hidePopover: () => void }).hidePopover();
    } catch {}
  }
  menu.hidden = true;

  const target = activeReturnFocus;
  activeReturnFocus = null;
  if (restoreFocus && target && target.isConnected) {
    target.focus();
  }
}

function clampMenuPosition(menu: HTMLElement, x: number, y: number) {
  const margin = 8;
  const rect = menu.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let left = x;
  let top = y;

  if (left + rect.width > vw - margin) {
    left = Math.max(margin, vw - rect.width - margin);
  }
  if (top + rect.height > vh - margin) {
    top = Math.max(margin, vh - rect.height - margin);
  }
  if (left < margin) left = margin;
  if (top < margin) top = margin;

  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}

function getFocusableItems(menu: HTMLElement): HTMLButtonElement[] {
  return Array.from(menu.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)'));
}

function bindGlobalListeners(menu: HTMLElement) {
  if (listenersBound) return;
  listenersBound = true;

  menu.addEventListener('contextmenu', (e: MouseEvent) => {
    e.preventDefault();
  });

  menu.addEventListener('keydown', (e: KeyboardEvent) => {
    const items = getFocusableItems(menu);
    if (items.length === 0) return;

    const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = items[(currentIdx + 1) % items.length];
      next?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = items[(currentIdx - 1 + items.length) % items.length];
      prev?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeContextMenu(true);
    } else if (e.key === 'Tab') {
      closeContextMenu(false);
    }
  });

  document.addEventListener('pointerdown', (e: PointerEvent) => {
    if (!menuOpen) return;
    const target = e.target as Node | null;
    if (target && menu.contains(target)) return;
    closeContextMenu(false);
  }, true);

  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape' && menuOpen) {
      e.preventDefault();
      e.stopPropagation();
      closeContextMenu(true);
    }
  });

  window.addEventListener('scroll', () => {
    if (menuOpen) closeContextMenu(false);
  }, true);

  window.addEventListener('resize', () => {
    if (menuOpen) closeContextMenu(false);
  });
}

export function openContextMenu(opts: OpenContextMenuOptions) {
  const menu = getMenuEl();
  if (!menu) return;

  bindGlobalListeners(menu);

  if (menuOpen) {
    closeContextMenu(false);
  }

  activeReturnFocus = opts.returnFocusEl ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);

  menu.innerHTML = '';
  for (const entry of opts.items) {
    if (entry.type === 'divider') {
      const sep = document.createElement('div');
      sep.className = 'cms-menu-divider';
      sep.setAttribute('role', 'separator');
      menu.appendChild(sep);
      continue;
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = entry.danger ? 'cms-menu-item cms-menu-item--danger' : 'cms-menu-item';
    btn.setAttribute('role', 'menuitem');
    btn.innerHTML = `${renderIconHtml(entry.icon)}<span class="cms-menu-label"></span>`;
    const labelEl = btn.querySelector('.cms-menu-label');
    if (labelEl) labelEl.textContent = entry.label;
    if (entry.disabled) {
      btn.disabled = true;
    } else {
      const handler = entry.onSelect;
      btn.addEventListener('click', () => {
        closeContextMenu(false);
        handler();
      });
    }
    menu.appendChild(btn);
  }

  menu.style.left = '0px';
  menu.style.top = '0px';
  menu.classList.remove('is-open');
  menu.hidden = false;
  menuOpen = true;
  document.body.classList.add('has-context-menu');

  if (supportsPopover(menu)) {
    try {
      (menu as HTMLElement & { showPopover: () => void }).showPopover();
    } catch {}
  }

  clampMenuPosition(menu, opts.x, opts.y);

  void menu.offsetWidth;
  menu.classList.add('is-open');

  const first = getFocusableItems(menu)[0];
  first?.focus();
}
