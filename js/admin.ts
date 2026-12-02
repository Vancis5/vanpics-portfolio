import { initAuth } from './admin/auth.js';
import { initUploader } from './admin/uploader.js';
import { initEditor, openEditModal } from './admin/editor.js';
import { initCatalog, loadArchives, getArchivesList } from './admin/catalog.js';
import { initUtilities } from './admin/utilities.js';

initAuth();

initEditor({
  getArchivesList,
  onArchiveUpdated: loadArchives
});

initUploader({
  onUploadSuccess: loadArchives
});

initCatalog({
  onOpenEdit: (type, id) => openEditModal(type, id, getArchivesList())
});

initUtilities({
  onDbSorted: loadArchives
});

// Sticky control panel: toggle .stuck class for bottom border when scrolled
const controlPanel = document.querySelector('.control-panel');
if (controlPanel) {
  const sentinel = document.createElement('div');
  sentinel.className = 'sticky-sentinel';
  if (controlPanel.parentElement) {
    controlPanel.parentElement.style.position = 'relative';
  }
  controlPanel.before(sentinel);

  const obs = new IntersectionObserver(([entry]) => {
    controlPanel.classList.toggle('stuck', !entry.isIntersecting);
  }, { threshold: 0 });
  obs.observe(sentinel);
}

// Collapse mobile FAB label on downward scroll
const addMediaBtn = document.getElementById('btn-open-upload-modal');
if (addMediaBtn) {
  let lastScrollY = window.scrollY;
  let accumulatedScroll = 0;

  window.addEventListener('scroll', () => {
    if (window.innerWidth <= 768) {
      const currentScrollY = window.scrollY;
      const diff = currentScrollY - lastScrollY;

      if ((diff > 0 && accumulatedScroll < 0) || (diff < 0 && accumulatedScroll > 0)) {
        accumulatedScroll = 0;
      }
      accumulatedScroll += diff;

      if (currentScrollY <= 50) {
        addMediaBtn.classList.remove('collapsed');
        accumulatedScroll = 0;
      } else if (accumulatedScroll > 30) {
        addMediaBtn.classList.add('collapsed');
        accumulatedScroll = 0;
      } else if (accumulatedScroll < -30) {
        addMediaBtn.classList.remove('collapsed');
        accumulatedScroll = 0;
      }

      lastScrollY = currentScrollY;
    }
  }, { passive: true });
}
