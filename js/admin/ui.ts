const MOBILE_MODAL_MQ = '(max-width: 767px)';
const dialogTriggers = new Map<string, HTMLElement | null>();

export function isMobileModalView(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(MOBILE_MODAL_MQ).matches;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} b`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} kb`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} mb`;
}

export function formatClockTime(date: Date = new Date()): string {
  let h = date.getHours();
  const m = String(date.getMinutes()).padStart(2, '0');
  const suffix = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return `${h}:${m} ${suffix}`;
}

export function getDocEl<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Required element with id "${id}" was not found in the DOM.`);
  }
  return el as T;
}

function syncScrollLock() {
  const anyOpen = document.querySelectorAll('dialog[open]').length > 0;
  document.documentElement.classList.toggle('modal-open', anyOpen);
  document.body.classList.toggle('modal-open', anyOpen);
}

export function openDialog(id: string) {
  const dialog = document.getElementById(id) as HTMLDialogElement | null;
  if (dialog && !dialog.open) {
    dialogTriggers.set(id, document.activeElement instanceof HTMLElement ? document.activeElement : null);
    dialog.showModal();
    syncScrollLock();
  }
}

export function closeDialog(id: string) {
  const dialog = document.getElementById(id) as HTMLDialogElement | null;
  if (dialog && dialog.open) {
    dialog.returnValue = '';
    dialog.close();
  }
}

export function confirmPermanentDelete(opts: {
  count: number;
  previewItem?: {
    type?: string;
    title?: string;
    location?: string;
    date?: string;
    thumb?: string;
    src?: string;
    poster?: string;
  };
  placeholderSrc?: string;
}): Promise<boolean> {
  const dialog = document.getElementById('confirm-dialog') as HTMLDialogElement | null;
  const titleEl = document.getElementById('confirm-dialog-title');
  const previewCard = document.getElementById('confirm-preview-card');
  const thumbEl = document.getElementById('confirm-thumb') as HTMLImageElement | null;
  const previewTitleEl = document.getElementById('confirm-title-preview');
  const previewLocEl = document.getElementById('confirm-loc-preview');
  const previewDateEl = document.getElementById('confirm-date-preview');
  const warningEl = document.getElementById('confirm-warning-text');
  const errEl = document.getElementById('confirm-delete-error');
  const cancelBtn = document.getElementById('btn-cancel-delete');
  const confirmBtn = document.getElementById('btn-confirm-delete') as HTMLButtonElement | null;
  const confirmText = document.getElementById('btn-confirm-delete-text');
  const confirmSpinner = confirmBtn?.querySelector('.btn-spinner') as HTMLElement | null;

  if (!dialog || !cancelBtn || !confirmBtn) return Promise.resolve(false);

  const label = opts.count === 1 ? '1 item' : `${opts.count} items`;
  if (titleEl) titleEl.textContent = `delete ${label} forever?`;
  if (warningEl) {
    warningEl.textContent = `this permanently deletes ${label} and all stored files, including originals. it can't be undone.`;
  }
  if (errEl) errEl.textContent = '';
  if (confirmText) confirmText.textContent = 'delete forever';
  if (confirmSpinner) confirmSpinner.hidden = true;
  confirmBtn.disabled = false;

  if (previewCard) {
    if (opts.count === 1 && opts.previewItem) {
      const p = opts.previewItem;
      const thumbSrc = p.type === 'video' ? p.poster : (p.thumb || p.src);
      if (thumbEl) thumbEl.src = thumbSrc || opts.placeholderSrc || '';
      if (previewTitleEl) previewTitleEl.textContent = p.title || 'untitled';
      if (previewLocEl) previewLocEl.textContent = p.location || 'unknown location';
      if (previewDateEl) previewDateEl.textContent = p.date || 'undated';
      previewCard.hidden = false;
    } else {
      previewCard.hidden = true;
    }
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (confirmed: boolean) => {
      if (settled) return;
      settled = true;
      cancelBtn.removeEventListener('click', onCancel);
      confirmBtn.removeEventListener('click', onConfirm);
      dialog.removeEventListener('close', onClose);
      if (dialog.open) dialog.close();
      resolve(confirmed);
    };
    const onCancel = () => finish(false);
    const onConfirm = () => finish(true);
    const onClose = () => finish(false);

    cancelBtn.addEventListener('click', onCancel);
    confirmBtn.addEventListener('click', onConfirm);
    dialog.addEventListener('close', onClose);
    openDialog('confirm-dialog');
    cancelBtn.focus();
  });
}

export function confirmDiscardChanges(): Promise<boolean> {
  const dialog = document.getElementById('discard-dialog') as HTMLDialogElement | null;
  const keepBtn = document.getElementById('btn-keep-editing');
  const discardBtn = document.getElementById('btn-discard-changes');
  if (!dialog || !keepBtn || !discardBtn) return Promise.resolve(true);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (discard: boolean) => {
      if (settled) return;
      settled = true;
      keepBtn.removeEventListener('click', onKeep);
      discardBtn.removeEventListener('click', onDiscard);
      dialog.removeEventListener('close', onClose);
      if (dialog.open) dialog.close();
      resolve(discard);
    };
    const onKeep = () => finish(false);
    const onDiscard = () => finish(true);
    const onClose = () => finish(false);

    keepBtn.addEventListener('click', onKeep);
    discardBtn.addEventListener('click', onDiscard);
    dialog.addEventListener('close', onClose);
    openDialog('discard-dialog');
    keepBtn.focus();
  });
}

export function installDialogLightDismissFallback() {
  document.querySelectorAll<HTMLDialogElement>('dialog').forEach((dialog) => {
    dialog.addEventListener('close', () => {
      syncScrollLock();
      const trigger = dialogTriggers.get(dialog.id);
      if (trigger && trigger.isConnected) {
        trigger.focus();
      }
      dialogTriggers.delete(dialog.id);
    });
  });

  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e: PointerEvent, dialog: HTMLDialogElement) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  document.querySelectorAll<HTMLDialogElement>('dialog[closedby="any"]').forEach((dialog) => {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) {
        dialog.close();
      }
    });
  });
}
