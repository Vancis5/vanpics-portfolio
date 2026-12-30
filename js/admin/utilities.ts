import { API_BASE_URL } from './utils.js';
import { openDialog, closeDialog, formatClockTime, isMobileModalView } from './ui.js';
import { toast } from './toast.js';
import { getAdminToken, handleUnauthorized } from './auth.js';

export function initUtilities(options: {
  onDbSorted: () => void;
  onOpenTrash?: () => void;
  onRefreshTrashCount?: () => void;
}) {
  const dialog = document.getElementById('utilities-dialog') as HTMLDialogElement | null;
  const dragZone = document.getElementById('utilities-drag-zone');
  const openBtn = document.getElementById('btn-open-utilities-modal');
  const closeBtn = document.getElementById('btn-close-utilities-modal');
  const openTrashBtn = document.getElementById('btn-open-trash');
  const runDbSortBtn = document.getElementById('btn-run-db-sort') as HTMLButtonElement | null;
  const runDbSortText = document.getElementById('btn-run-db-sort-text');
  const runDbSortSpinner = runDbSortBtn?.querySelector('.btn-spinner') as HTMLElement | null;
  const sortStatusText = document.getElementById('sort-status-text');
  const purgeBtn = document.getElementById('btn-purge-cdn-cache') as HTMLButtonElement | null;
  const purgeText = document.getElementById('btn-purge-cdn-cache-text');
  const purgeSpinner = purgeBtn?.querySelector('.btn-spinner') as HTMLElement | null;
  const purgeStatusText = document.getElementById('purge-status-text');

  openBtn?.addEventListener('click', () => {
    openDialog('utilities-dialog');
    options.onRefreshTrashCount?.();
  });
  closeBtn?.addEventListener('click', () => closeDialog('utilities-dialog'));
  openTrashBtn?.addEventListener('click', () => {
    closeDialog('utilities-dialog');
    options.onOpenTrash?.();
  });

  // Swipe-down gesture to dismiss bottom sheet on mobile (>80px)
  if (dialog && dragZone) {
    let startY = 0;
    let deltaY = 0;
    let dragging = false;

    dragZone.addEventListener('pointerdown', (e) => {
      if (!isMobileModalView()) return;
      dragging = true;
      startY = e.clientY;
      deltaY = 0;
      dialog.classList.add('is-dragging');
      dragZone.setPointerCapture(e.pointerId);
    });

    dragZone.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      deltaY = Math.max(0, e.clientY - startY);
      dialog.style.transform = `translateY(${deltaY}px)`;
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      dialog.classList.remove('is-dragging');
      if (deltaY > 80) {
        dialog.style.transform = '';
        closeDialog('utilities-dialog');
      } else {
        dialog.style.transition = 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)';
        dialog.style.transform = 'translateY(0)';
        setTimeout(() => {
          dialog.style.transition = '';
          dialog.style.transform = '';
        }, 210);
      }
    };

    dragZone.addEventListener('pointerup', endDrag);
    dragZone.addEventListener('pointercancel', endDrag);
  }

  function setStatus(el: HTMLElement | null, text: string, state: 'idle' | 'done' | 'error') {
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('done', state === 'done');
    el.classList.toggle('error', state === 'error');
  }

  async function executeSort() {
    if (!runDbSortBtn || !runDbSortText || runDbSortBtn.disabled) return;
    const token = getAdminToken();
    if (!token) return;

    runDbSortBtn.disabled = true;
    runDbSortText.innerText = isMobileModalView() ? 'sorting' : 'sorting...';
    if (runDbSortSpinner) runDbSortSpinner.hidden = !isMobileModalView();

    try {
      const res = await fetch(`${API_BASE_URL}/api/admin/sort-db`, {
        method: 'POST',
        headers: { 'X-Admin-Token': token }
      });

      if (handleUnauthorized(res)) return;

      const data = await res.json();
      if (res.ok && data.success) {
        setStatus(
          sortStatusText,
          isMobileModalView() ? `done at ${formatClockTime()}` : 'sorted, just now',
          'done'
        );
        toast({
          key: 'sort-db',
          type: 'success',
          title: 'order aligned',
          message: `${data.sortedPhotos} photos, ${data.sortedVideos} videos`
        });
        options.onDbSorted();
      } else {
        setStatus(sortStatusText, 'failed. try again.', 'error');
        toast({
          key: 'sort-db',
          type: 'error',
          title: 'could not align order',
          message: data?.error || 'worker returned an error',
          action: { label: 'retry', onClick: executeSort }
        });
      }
    } catch {
      setStatus(sortStatusText, 'failed. try again.', 'error');
      toast({
        key: 'sort-db',
        type: 'error',
        title: 'could not align order',
        message: 'connection to worker failed',
        action: { label: 'retry', onClick: executeSort }
      });
    } finally {
      runDbSortBtn.disabled = false;
      if (runDbSortSpinner) runDbSortSpinner.hidden = true;
      runDbSortText.innerText = 'run sorter';
    }
  }

  async function executePurge() {
    if (!purgeBtn || !purgeText || purgeBtn.disabled) return;
    const token = getAdminToken();
    if (!token) return;

    purgeBtn.disabled = true;
    purgeText.innerText = isMobileModalView() ? 'purging' : 'purging...';
    if (purgeSpinner) purgeSpinner.hidden = !isMobileModalView();

    try {
      const res = await fetch(`${API_BASE_URL}/api/admin/purge-cache`, {
        method: 'POST',
        headers: { 'X-Admin-Token': token }
      });

      if (handleUnauthorized(res)) return;

      const data = await res.json();
      if (res.ok && data.success) {
        setStatus(
          purgeStatusText,
          isMobileModalView() ? `done at ${formatClockTime()}` : 'cache purged, just now',
          'done'
        );
        toast({
          key: 'purge-cache',
          type: 'success',
          title: 'cache purged',
          message: 'edits should show on the main page now'
        });
      } else {
        setStatus(purgeStatusText, 'failed. try again.', 'error');
        toast({
          key: 'purge-cache',
          type: 'error',
          title: 'could not purge cache',
          message: data?.error || 'cloudflare did not respond',
          action: { label: 'retry', onClick: executePurge }
        });
      }
    } catch {
      setStatus(purgeStatusText, 'failed. try again.', 'error');
      toast({
        key: 'purge-cache',
        type: 'error',
        title: 'could not purge cache',
        message: 'cloudflare did not respond',
        action: { label: 'retry', onClick: executePurge }
      });
    } finally {
      purgeBtn.disabled = false;
      if (purgeSpinner) purgeSpinner.hidden = true;
      purgeText.innerText = 'purge cache';
    }
  }

  runDbSortBtn?.addEventListener('click', executeSort);
  purgeBtn?.addEventListener('click', executePurge);
}
