import { API_BASE_URL } from './utils.js';
import { getDocEl, showToast, openModal, closeModal, setupDialog } from './ui.js';
import { getAdminToken, handleUnauthorized } from './auth.js';

export function initUtilities(options: { onDbSorted: () => void }) {
  const utilitiesModal = getDocEl<HTMLDialogElement>('utilities-modal-overlay');
  const openUtilitiesModalBtn = document.getElementById('btn-open-utilities-modal');
  const closeUtilitiesModalBtn = document.getElementById('btn-close-utilities-modal');
  const runDbSortBtn = document.getElementById('btn-run-db-sort') as HTMLButtonElement | null;
  const runDbSortText = document.getElementById('btn-run-db-sort-text');
  const purgeCdnCacheBtn = document.getElementById('btn-purge-cdn-cache') as HTMLButtonElement | null;
  const purgeCdnCacheText = document.getElementById('btn-purge-cdn-cache-text');
  const utilityTerminal = document.getElementById('utility-terminal');

  setupDialog(utilitiesModal, () => {
    if (utilityTerminal) {
      utilityTerminal.style.display = 'none';
      utilityTerminal.innerText = '';
      utilityTerminal.classList.remove('has-error', 'has-success');
    }
  });

  if (openUtilitiesModalBtn) {
    openUtilitiesModalBtn.addEventListener('click', () => {
      if (utilityTerminal) {
        utilityTerminal.style.display = 'none';
        utilityTerminal.innerText = '';
        utilityTerminal.classList.remove('has-error', 'has-success');
      }
      openModal(utilitiesModal);
    });
  }

  if (closeUtilitiesModalBtn) {
    closeUtilitiesModalBtn.addEventListener('click', () => {
      void closeModal(utilitiesModal);
    });
  }

  if (runDbSortBtn && runDbSortText) {
    runDbSortBtn.addEventListener('click', async () => {
      const token = getAdminToken();
      if (!token) {
        showToast('please verify your admin token first', 'error');
        return;
      }

      runDbSortBtn.disabled = true;
      runDbSortText.innerText = 'sorting collections...';

      if (utilityTerminal) {
        utilityTerminal.style.display = 'block';
        utilityTerminal.classList.remove('has-error', 'has-success');
        utilityTerminal.innerText = '> connecting to worker...\n';
      }

      try {
        if (utilityTerminal) utilityTerminal.innerText += '> POST /api/admin/sort-db\n';
        const res = await fetch(`${API_BASE_URL}/api/admin/sort-db`, {
          method: 'POST',
          headers: { 'X-Admin-Token': token }
        });

        if (handleUnauthorized(res)) return;

        const data = await res.json();
        if (res.ok && data.success) {
          showToast('database sorted successfully', 'success');
          if (utilityTerminal) {
            utilityTerminal.classList.add('has-success');
            utilityTerminal.innerText += `> sorted ${data.sortedPhotos} photos, ${data.sortedVideos} videos\n> api cache flushed\n`;
          }
          options.onDbSorted();
        } else {
          showToast(data.error || 'sorting failed', 'error');
          if (utilityTerminal) {
            utilityTerminal.classList.add('has-error');
            utilityTerminal.innerText += `> error: ${data.error || 'failed to execute database sort'}\n`;
          }
        }
      } catch {
        showToast('server connection failed', 'error');
        if (utilityTerminal) {
          utilityTerminal.classList.add('has-error');
          utilityTerminal.innerText += '> error: connection to backend failed\n';
        }
      } finally {
        runDbSortBtn.disabled = false;
        runDbSortText.innerText = 'run database sorter';
      }
    });
  }

  if (purgeCdnCacheBtn && purgeCdnCacheText) {
    purgeCdnCacheBtn.addEventListener('click', async () => {
      const token = getAdminToken();
      if (!token) {
        showToast('please verify your admin token first', 'error');
        return;
      }

      purgeCdnCacheBtn.disabled = true;
      purgeCdnCacheText.innerText = 'purging cache...';

      if (utilityTerminal) {
        utilityTerminal.style.display = 'block';
        utilityTerminal.classList.remove('has-error', 'has-success');
        utilityTerminal.innerText = '> invalidating edge cache keys...\n';
      }

      try {
        if (utilityTerminal) utilityTerminal.innerText += '> POST /api/admin/purge-cache\n';
        const res = await fetch(`${API_BASE_URL}/api/admin/purge-cache`, {
          method: 'POST',
          headers: { 'X-Admin-Token': token }
        });

        if (handleUnauthorized(res)) return;

        const data = await res.json();
        if (res.ok && data.success) {
          showToast('edge cdn cache purged successfully', 'success');
          if (utilityTerminal) {
            utilityTerminal.classList.add('has-success');
            utilityTerminal.innerText += `> invalidated ${data.purgedCount} edge cache objects\n> global nodes revalidate within 60s\n`;
          }
        } else {
          showToast(data.error || 'purge failed', 'error');
          if (utilityTerminal) {
            utilityTerminal.classList.add('has-error');
            utilityTerminal.innerText += `> error: ${data.error || 'failed to purge cache'}\n`;
          }
        }
      } catch {
        showToast('server connection failed', 'error');
        if (utilityTerminal) {
          utilityTerminal.classList.add('has-error');
          utilityTerminal.innerText += '> error: connection to cdn gateway failed\n';
        }
      } finally {
        purgeCdnCacheBtn.disabled = false;
        purgeCdnCacheText.innerText = 'purge edge cache';
      }
    });
  }
}
