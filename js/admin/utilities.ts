import { API_BASE_URL } from './utils.js';
import { openDialog, closeDialog } from './ui.js';
import { toast } from './toast.js';
import { getAdminToken, handleUnauthorized } from './auth.js';

export function initUtilities(options: { onDbSorted: () => void }) {
  const openBtn = document.getElementById('btn-open-utilities-modal');
  const closeBtn = document.getElementById('btn-close-utilities-modal');
  const runDbSortBtn = document.getElementById('btn-run-db-sort') as HTMLButtonElement | null;
  const runDbSortText = document.getElementById('btn-run-db-sort-text');
  const sortStatusText = document.getElementById('sort-status-text');
  const purgeBtn = document.getElementById('btn-purge-cdn-cache') as HTMLButtonElement | null;
  const purgeText = document.getElementById('btn-purge-cdn-cache-text');
  const purgeStatusText = document.getElementById('purge-status-text');

  openBtn?.addEventListener('click', () => openDialog('utilities-dialog'));
  closeBtn?.addEventListener('click', () => closeDialog('utilities-dialog'));

  async function executeSort() {
    if (!runDbSortBtn || !runDbSortText) return;
    const token = getAdminToken();
    if (!token) return;

    runDbSortBtn.disabled = true;
    runDbSortText.innerText = 'sorting...';

    try {
      const res = await fetch(`${API_BASE_URL}/api/admin/sort-db`, {
        method: 'POST',
        headers: { 'X-Admin-Token': token }
      });

      if (handleUnauthorized(res)) return;

      const data = await res.json();
      if (res.ok && data.success) {
        if (sortStatusText) {
          sortStatusText.innerText = 'sorted, just now';
          sortStatusText.classList.add('done');
        }
        toast({
          key: 'sort-db',
          type: 'success',
          title: 'order aligned',
          message: `${data.sortedPhotos} photos, ${data.sortedVideos} videos`
        });
        options.onDbSorted();
      } else {
        toast({
          key: 'sort-db',
          type: 'error',
          title: 'could not align order',
          message: data?.error || 'worker returned an error',
          action: { label: 'retry', onClick: executeSort }
        });
      }
    } catch {
      toast({
        key: 'sort-db',
        type: 'error',
        title: 'could not align order',
        message: 'connection to worker failed',
        action: { label: 'retry', onClick: executeSort }
      });
    } finally {
      runDbSortBtn.disabled = false;
      runDbSortText.innerText = 'run sorter';
    }
  }

  async function executePurge() {
    if (!purgeBtn || !purgeText) return;
    const token = getAdminToken();
    if (!token) return;

    purgeBtn.disabled = true;
    purgeText.innerText = 'purging...';

    try {
      const res = await fetch(`${API_BASE_URL}/api/admin/purge-cache`, {
        method: 'POST',
        headers: { 'X-Admin-Token': token }
      });

      if (handleUnauthorized(res)) return;

      const data = await res.json();
      if (res.ok && data.success) {
        if (purgeStatusText) {
          purgeStatusText.innerText = 'cache purged, just now';
          purgeStatusText.classList.add('done');
        }
        toast({
          key: 'purge-cache',
          type: 'success',
          title: 'cache purged',
          message: 'edits should show on the main page now'
        });
      } else {
        toast({
          key: 'purge-cache',
          type: 'error',
          title: 'could not purge cache',
          message: data?.error || 'cloudflare did not respond',
          action: { label: 'retry', onClick: executePurge }
        });
      }
    } catch {
      toast({
        key: 'purge-cache',
        type: 'error',
        title: 'could not purge cache',
        message: 'cloudflare did not respond',
        action: { label: 'retry', onClick: executePurge }
      });
    } finally {
      purgeBtn.disabled = false;
      purgeText.innerText = 'purge cache';
    }
  }

  runDbSortBtn?.addEventListener('click', executeSort);
  purgeBtn?.addEventListener('click', executePurge);
}
