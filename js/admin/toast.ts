export type ToastType = 'success' | 'error' | 'info' | 'progress';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  key?: string;
  type: ToastType;
  title: string;
  message?: string;
  name?: string;
  pct?: number;
  action?: ToastAction;
}

interface ToastEntry {
  key: string;
  type: ToastType;
  el: HTMLElement;
  timer: ReturnType<typeof setTimeout> | null;
  remaining: number;
  startedAt: number;
  paused: boolean;
}

const ICONS: Record<ToastType, string> = {
  success: 'm5 12 5 5 9-10',
  error: 'M6 6l12 12M18 6 6 18',
  info: 'M12 8v.01M12 11v5',
  progress: 'M12 19V6m-5 5 5-5 5 5'
};

const MAX_TOASTS = 4;
const entries = new Map<string, ToastEntry>();
let autoSeq = 0;

function getContainer(): HTMLElement {
  let el = document.getElementById('toast-region');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast-region';
    el.className = 'toast-region';
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', 'notifications');
    document.body.appendChild(el);
  }
  return el;
}

function clearTimer(entry: ToastEntry) {
  if (entry.timer !== null) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
}

import { isMobileModalView } from './ui.js';

function getDuration(type: ToastType): number {
  if (type === 'success') return isMobileModalView() ? 3000 : 4000;
  if (type === 'info') return isMobileModalView() ? 3000 : 5000;
  return 0;
}

function scheduleTimer(entry: ToastEntry, duration: number) {
  clearTimer(entry);
  if (duration <= 0) {
    entry.remaining = 0;
    return;
  }
  entry.remaining = duration;
  if (entry.paused) return;
  entry.startedAt = Date.now();
  entry.timer = setTimeout(() => dismissToast(entry.key), duration);
}

function pauseEntry(entry: ToastEntry) {
  if (entry.paused || entry.remaining <= 0) return;
  entry.paused = true;
  if (entry.timer !== null) {
    const elapsed = Date.now() - entry.startedAt;
    entry.remaining = Math.max(0, entry.remaining - elapsed);
    clearTimer(entry);
  }
}

function resumeEntry(entry: ToastEntry) {
  if (!entry.paused) return;
  entry.paused = false;
  if (entry.remaining > 0) {
    entry.startedAt = Date.now();
    entry.timer = setTimeout(() => dismissToast(entry.key), entry.remaining);
  }
}

export function dismissToast(key: string) {
  const entry = entries.get(key);
  if (!entry) return;
  clearTimer(entry);
  entries.delete(key);
  const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) {
    entry.el.remove();
    return;
  }
  entry.el.classList.add('is-leaving');
  setTimeout(() => entry.el.remove(), 190);
}

function evictOverflow() {
  if (entries.size < MAX_TOASTS) return;
  const list = Array.from(entries.values());
  const victim = list.find((e) => e.type !== 'error') ?? list[0];
  if (victim) dismissToast(victim.key);
}

function renderToastContent(el: HTMLElement, opts: ToastOptions, key: string) {
  el.className = `toast-card toast-card--${opts.type}`;
  el.setAttribute('role', opts.type === 'error' ? 'alert' : 'status');
  el.innerHTML = '';

  const iconWrap = document.createElement('div');
  iconWrap.className = 'toast-icon';
  iconWrap.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[opts.type]}"></path></svg>`;

  const body = document.createElement('div');
  body.className = 'toast-body';

  const titleEl = document.createElement('span');
  titleEl.className = 'toast-title';
  const pct = typeof opts.pct === 'number' ? Math.max(0, Math.min(100, Math.round(opts.pct))) : 0;
  titleEl.textContent = opts.type === 'progress' ? `${opts.title}, ${pct}%` : opts.title;
  body.appendChild(titleEl);

  if (opts.name || opts.message) {
    const msgEl = document.createElement('span');
    msgEl.className = 'toast-msg';
    if (opts.name) {
      const b = document.createElement('b');
      b.textContent = opts.name;
      msgEl.appendChild(b);
    }
    if (opts.message) {
      msgEl.appendChild(document.createTextNode(opts.message));
    }
    body.appendChild(msgEl);
  }

  if (opts.type === 'progress') {
    const track = document.createElement('div');
    track.className = 'toast-progress-track';
    const fill = document.createElement('div');
    fill.className = 'toast-progress-fill';
    fill.style.width = `${pct}%`;
    track.appendChild(fill);
    body.appendChild(track);
  }

  const actions = document.createElement('div');
  actions.className = 'toast-actions';

  if (opts.action) {
    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'btn-ghost toast-action-btn';
    actionBtn.textContent = opts.action.label;
    const handler = opts.action.onClick;
    actionBtn.addEventListener('click', () => {
      dismissToast(key);
      handler();
    });
    actions.appendChild(actionBtn);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'toast-close-btn';
  closeBtn.setAttribute('aria-label', 'dismiss');
  closeBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"></path></svg>`;
  closeBtn.addEventListener('click', () => dismissToast(key));
  actions.appendChild(closeBtn);

  el.appendChild(iconWrap);
  el.appendChild(body);
  el.appendChild(actions);
}

export function toast(opts: ToastOptions): string {
  const key = opts.key || `toast-${++autoSeq}`;
  const container = getContainer();
  const existing = entries.get(key);

  if (existing) {
    existing.type = opts.type;
    renderToastContent(existing.el, opts, key);
    scheduleTimer(existing, getDuration(opts.type));
    return key;
  }

  evictOverflow();

  const el = document.createElement('div');
  renderToastContent(el, opts, key);

  const entry: ToastEntry = {
    key,
    type: opts.type,
    el,
    timer: null,
    remaining: 0,
    startedAt: 0,
    paused: false
  };

  el.addEventListener('mouseenter', () => pauseEntry(entry));
  el.addEventListener('mouseleave', () => resumeEntry(entry));
  el.addEventListener('focusin', () => pauseEntry(entry));
  el.addEventListener('focusout', (e) => {
    if (!el.contains(e.relatedTarget as Node | null)) {
      resumeEntry(entry);
    }
  });

  entries.set(key, entry);
  container.appendChild(el);
  scheduleTimer(entry, getDuration(opts.type));

  return key;
}

export function initConnectionToasts() {
  window.addEventListener('offline', () => {
    toast({
      key: 'offline',
      type: 'error',
      title: 'connection lost',
      message: 'waiting for network...'
    });
  });

  window.addEventListener('online', () => {
    if (entries.has('offline')) {
      toast({
        key: 'offline',
        type: 'success',
        title: 'back online'
      });
    }
  });
}
