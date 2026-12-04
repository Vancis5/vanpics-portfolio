import {
  MAX_IMAGE_BYTES,
  unescapeHtml,
  plaintextToHtml,
  htmlToPlaintext
} from './utils.js';
import { updateArchiveItem, replacePhotoItem, deleteArchiveItem } from './api.js';
import { runPhotoPipeline, isImageFile } from './pipeline.js';
import { getDocEl, showToast, openModal, closeModal, setupDialog } from './ui.js';
import { getAdminToken, handleUnauthorized } from './auth.js';

let currentlyEditingItem: any = null;
let editSessionId = 0;
let activeReplaceObjectUrl: string | null = null;
let isProcessingReplacement = false;

let processedEditPhotoBlob: Blob | null = null;
let processedEditThumbBlob: Blob | null = null;
let processedEditRawBlob: Blob | null = null;
let processedEditLbBlob: Blob | null = null;
let computedEditAspectRatio: number | null = null;

function revokeReplaceUrl() {
  if (activeReplaceObjectUrl) {
    URL.revokeObjectURL(activeReplaceObjectUrl);
    activeReplaceObjectUrl = null;
  }
}

export function clearEditPreview() {
  editSessionId++;
  isProcessingReplacement = false;
  revokeReplaceUrl();

  processedEditPhotoBlob = null;
  processedEditThumbBlob = null;
  processedEditRawBlob = null;
  processedEditLbBlob = null;
  computedEditAspectRatio = null;

  const editSubmitBtn = document.getElementById('edit-submit-btn') as HTMLButtonElement | null;
  if (editSubmitBtn) editSubmitBtn.disabled = false;

  const imgPreview = document.getElementById('edit-media-preview-img') as HTMLImageElement | null;
  if (imgPreview) {
    imgPreview.removeAttribute('src');
    imgPreview.classList.remove('loaded');
    imgPreview.style.display = 'none';
    const container = imgPreview.closest('.edit-preview-container') as HTMLElement | null;
    if (container) {
      container.style.backgroundColor = '';
    }
  }
  const placeholder = document.getElementById('edit-media-preview-placeholder');
  if (placeholder) {
    placeholder.style.display = 'none';
  }
}

export function resetEditModalState() {
  currentlyEditingItem = null;
  const editForm = document.getElementById('edit-cms-form') as HTMLFormElement | null;
  editForm?.reset();
  clearEditPreview();
}

export function updateEditNavArrows() {
  const cards = Array.from(document.querySelectorAll('#items-container .asset-card')) as HTMLElement[];
  const prevBtn = document.getElementById('btn-edit-prev') as HTMLButtonElement | null;
  const nextBtn = document.getElementById('btn-edit-next') as HTMLButtonElement | null;
  if (!currentlyEditingItem || cards.length <= 1) {
    if (prevBtn) prevBtn.style.display = 'none';
    if (nextBtn) nextBtn.style.display = 'none';
    return;
  }

  const currentIndex = cards.findIndex(
    (card) => card.dataset.id == currentlyEditingItem.id && card.dataset.type === currentlyEditingItem.type
  );

  if (prevBtn) {
    prevBtn.style.display = 'flex';
    prevBtn.disabled = currentIndex <= 0;
  }

  if (nextBtn) {
    nextBtn.style.display = 'flex';
    nextBtn.disabled = currentIndex >= cards.length - 1 || currentIndex === -1;
  }
}

export function openEditModal(type: string, id: string | number, itemsList: any[]) {
  const item = itemsList.find((i) => i.id == id && i.type === type);
  if (!item) return;

  clearEditPreview();
  currentlyEditingItem = item;
  const sessionAtOpen = editSessionId;

  const editFileStatus = document.getElementById('edit-photo-file-status');
  if (editFileStatus) editFileStatus.innerText = 'replace';

  const editPipeline = document.getElementById('edit-pipeline-status');
  if (editPipeline) {
    editPipeline.style.display = 'none';
    editPipeline.innerHTML = '';
  }

  const editFileInput = document.getElementById('edit-photo-file-input') as HTMLInputElement | null;
  if (editFileInput) editFileInput.value = '';

  const editTitle = document.getElementById('edit-title') as HTMLInputElement | null;
  const editDate = document.getElementById('edit-date') as HTMLInputElement | null;
  const editLocation = document.getElementById('edit-location') as HTMLInputElement | null;
  const editDesc = document.getElementById('edit-desc') as HTMLTextAreaElement | null;
  const editAspectRatio = document.getElementById('edit-aspect-ratio') as HTMLInputElement | null;
  const editCategory = document.getElementById('edit-category') as HTMLSelectElement | null;
  const editHeroSlide = document.getElementById('edit-hero-slide') as HTMLInputElement | null;
  const editMusic = document.getElementById('edit-music') as HTMLInputElement | null;

  if (editTitle) editTitle.value = unescapeHtml(item.title || '');
  if (editDate) editDate.value = unescapeHtml(item.date || '');
  if (editLocation) editLocation.value = unescapeHtml(item.location || '');
  if (editDesc) editDesc.value = htmlToPlaintext(item.desc || '');
  if (editAspectRatio) editAspectRatio.value = String(item.aspect_ratio || 1.0);

  const editPhotoOnly = document.querySelectorAll('.edit-photo-only');
  const editVideoOnly = document.querySelectorAll('.edit-video-only');

  const isPhoto = type === 'photo';
  editPhotoOnly.forEach((el) => { (el as HTMLElement).hidden = !isPhoto; });
  editVideoOnly.forEach((el) => { (el as HTMLElement).hidden = isPhoto; });

  if (isPhoto) {
    if (editCategory) editCategory.value = item.category || '';
    if (editHeroSlide) {
      editHeroSlide.checked = item.hero_slide === 1 || item.hero_slide === 'true' || item.hero_slide === true;
    }
  } else if (editMusic) {
    editMusic.value = unescapeHtml(item.music || '');
  }

  const imgPreview = document.getElementById('edit-media-preview-img') as HTMLImageElement | null;
  const placeholderPreview = document.getElementById('edit-media-preview-placeholder');
  const mediaSrc = isPhoto ? (item.thumb || item.src) : item.poster;

  if (imgPreview) {
    imgPreview.dataset.session = String(sessionAtOpen);
    if (mediaSrc) {
      imgPreview.src = mediaSrc;
      imgPreview.style.display = '';
    } else {
      imgPreview.style.display = 'none';
    }
  }
  if (placeholderPreview) {
    placeholderPreview.style.display = mediaSrc ? 'none' : '';
    if (!mediaSrc) placeholderPreview.textContent = isPhoto ? 'photo preview' : 'video asset';
  }

  const editModal = document.getElementById('edit-modal-overlay') as HTMLDialogElement | null;
  if (editModal) {
    openModal(editModal);
    updateEditNavArrows();
  }
}

export function initEditor(options: {
  getArchivesList: () => any[];
  onArchiveUpdated: () => void;
}) {
  const editModal = getDocEl<HTMLDialogElement>('edit-modal-overlay');
  const closeEditModalBtn = document.getElementById('btn-close-edit-modal');
  const editCancelBtn = document.getElementById('edit-cancel-btn');
  const editForm = document.getElementById('edit-cms-form') as HTMLFormElement | null;

  const confirmModal = getDocEl<HTMLDialogElement>('confirm-modal-overlay');
  const cancelDeleteBtn = document.getElementById('btn-cancel-delete');
  const confirmDeleteBtn = document.getElementById('btn-confirm-delete');
  const editDeleteBtn = document.getElementById('edit-delete-btn');
  const confirmDeleteText = document.getElementById('confirm-delete-text');

  setupDialog(editModal, resetEditModalState);
  setupDialog(confirmModal);

  const editFileInput = document.getElementById('edit-photo-file-input') as HTMLInputElement | null;
  const editFileStatus = document.getElementById('edit-photo-file-status');
  const editPreviewContainer = document.querySelector('#edit-modal-overlay .edit-preview-container') as HTMLElement | null;
  let editPreviewImg = document.getElementById('edit-media-preview-img') as HTMLImageElement | null;
  if (!editPreviewImg && editPreviewContainer) {
    editPreviewImg = document.createElement('img');
    editPreviewImg.id = 'edit-media-preview-img';
    editPreviewImg.className = 'edit-preview-media';
    editPreviewImg.alt = 'Asset media preview';
    editPreviewImg.style.display = 'none';
    editPreviewContainer.prepend(editPreviewImg);
  }

  const prevEditBtn = document.getElementById('btn-edit-prev');
  const nextEditBtn = document.getElementById('btn-edit-next');

  if (editPreviewImg) {
    editPreviewImg.crossOrigin = 'anonymous';
    editPreviewImg.addEventListener('load', () => {
      if (!editPreviewImg.getAttribute('src')) return;
      if (Number(editPreviewImg.dataset.session) !== editSessionId) return;
      editPreviewImg.classList.add('loaded');

      const container = editPreviewImg.closest('.edit-preview-container') as HTMLElement | null;
      if (container) {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 1;
          canvas.height = 1;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(editPreviewImg, 0, 0, 1, 1);
            const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
            container.style.backgroundColor = `rgba(${r}, ${g}, ${b}, 0.22)`;
          }
        } catch {
          container.style.backgroundColor = '';
        }
      }
    });
  }

  const handleCloseEdit = () => {
    void closeModal(editModal);
  };

  if (closeEditModalBtn) closeEditModalBtn.addEventListener('click', handleCloseEdit);
  if (editCancelBtn) editCancelBtn.addEventListener('click', handleCloseEdit);

  if (editFileInput) {
    editFileInput.addEventListener('change', async (e: Event) => {
      const target = e.target as HTMLInputElement;
      const file = target.files?.[0];
      if (!file) return;

      if (!isImageFile(file)) {
        showToast('file is not an image', 'error');
        target.value = '';
        return;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        showToast(`image exceeds ${MAX_IMAGE_BYTES / 1024 / 1024}mb limit`, 'error');
        target.value = '';
        return;
      }

      const runSession = ++editSessionId;
      isProcessingReplacement = true;
      processedEditPhotoBlob = null;
      processedEditThumbBlob = null;
      processedEditRawBlob = null;
      processedEditLbBlob = null;
      computedEditAspectRatio = null;

      const editSubmitBtn = document.getElementById('edit-submit-btn') as HTMLButtonElement | null;
      if (editSubmitBtn) editSubmitBtn.disabled = true;

      if (editFileStatus) {
        editFileStatus.innerText = `selected (${(file.size / 1024 / 1024).toFixed(1)}mb)`;
      }

      revokeReplaceUrl();
      activeReplaceObjectUrl = URL.createObjectURL(file);

      const placeholderPreview = document.getElementById('edit-media-preview-placeholder');
      if (placeholderPreview) placeholderPreview.style.display = 'none';

      if (editPreviewImg) {
        editPreviewImg.dataset.session = String(runSession);
        editPreviewImg.style.display = '';
        editPreviewImg.src = activeReplaceObjectUrl;
      }

      const pipeline = document.getElementById('edit-pipeline-status');
      const result = await runPhotoPipeline(
        activeReplaceObjectUrl,
        'edit-',
        pipeline,
        () => runSession !== editSessionId
      );

      if (runSession !== editSessionId) return;
      isProcessingReplacement = false;
      if (editSubmitBtn) editSubmitBtn.disabled = false;

      if (!result) {
        if (editFileStatus) editFileStatus.innerText = 'replace';
        target.value = '';
        return;
      }

      computedEditAspectRatio = result.aspectRatio;
      processedEditPhotoBlob = result.photoBlob;
      processedEditThumbBlob = result.thumbBlob;
      processedEditRawBlob = result.rawBlob;
      processedEditLbBlob = result.lbBlob;

      const aspectRatioInput = document.getElementById('edit-aspect-ratio') as HTMLInputElement | null;
      if (aspectRatioInput) {
        aspectRatioInput.value = String(result.aspectRatio);
      }

      showToast('replacement photo processed', 'success');
    });
  }

  async function deleteItem(type: string, id: string | number) {
    const token = getAdminToken();
    try {
      const res = await deleteArchiveItem(type, id, token);
      if (handleUnauthorized(res)) return;

      const data = await res.json();
      if (data.success) {
        showToast(`${type} deleted successfully`, 'success');
        options.onArchiveUpdated();
      } else {
        showToast(data.error || 'delete failed', 'error');
      }
    } catch {
      showToast('database connection failed', 'error');
    }
  }

  if (editDeleteBtn && confirmDeleteText) {
    editDeleteBtn.addEventListener('click', () => {
      if (!currentlyEditingItem) return;
      confirmDeleteText.innerText = `are you sure you want to permanently delete the ${currentlyEditingItem.type} "${currentlyEditingItem.title || 'untitled'}"? this action cannot be undone.`;
      openModal(confirmModal);
    });
  }

  if (cancelDeleteBtn) {
    cancelDeleteBtn.addEventListener('click', () => {
      void closeModal(confirmModal);
    });
  }

  if (confirmDeleteBtn) {
    confirmDeleteBtn.addEventListener('click', async () => {
      if (!currentlyEditingItem) return;
      const { id, type } = currentlyEditingItem;
      void closeModal(confirmModal);
      await deleteItem(type, id);
      void closeModal(editModal);
    });
  }

  if (editForm) {
    editForm.addEventListener('submit', async (e: Event) => {
      e.preventDefault();
      if (!currentlyEditingItem) return;
      if (isProcessingReplacement) {
        showToast('still compressing replacement photo...', 'error');
        return;
      }

      const editSubmitBtn = document.getElementById('edit-submit-btn') as HTMLButtonElement | null;
      const submitText = editSubmitBtn ? editSubmitBtn.querySelector('span') : null;
      if (!editSubmitBtn || !submitText) return;

      editSubmitBtn.disabled = true;
      submitText.innerText = 'saving changes...';

      const { id, type } = currentlyEditingItem;
      const token = getAdminToken();

      const titleInput = document.getElementById('edit-title') as HTMLInputElement | null;
      const dateInput = document.getElementById('edit-date') as HTMLInputElement | null;
      const locInput = document.getElementById('edit-location') as HTMLInputElement | null;
      const descInput = document.getElementById('edit-desc') as HTMLTextAreaElement | null;
      const arInput = document.getElementById('edit-aspect-ratio') as HTMLInputElement | null;
      const catInput = document.getElementById('edit-category') as HTMLSelectElement | null;
      const heroInput = document.getElementById('edit-hero-slide') as HTMLInputElement | null;
      const musicInput = document.getElementById('edit-music') as HTMLInputElement | null;

      const payload: any = {
        title: titleInput?.value || '',
        date: dateInput?.value || '',
        location: locInput?.value || '',
        desc: plaintextToHtml(descInput?.value || ''),
        aspectRatio: parseFloat(arInput?.value || '1.0'),
      };

      if (type === 'photo') {
        payload.category = catInput?.value || '';
        payload.heroSlide = Boolean(heroInput?.checked);
      } else {
        payload.music = musicInput?.value || '';
      }

      try {
        const editPhotoBlob = processedEditPhotoBlob;
        const editThumbBlob = processedEditThumbBlob;
        const editRawBlob = processedEditRawBlob;
        const editLbBlob = processedEditLbBlob;
        const editAspectRatio = computedEditAspectRatio;

        if (type === 'photo' && editPhotoBlob && editThumbBlob && editRawBlob) {
          submitText.innerText = 'replacing R2 asset file...';
          const fileFormData = new FormData();
          fileFormData.append('photo', editPhotoBlob, 'photo.webp');
          fileFormData.append('thumb', editThumbBlob, 'thumb.webp');
          fileFormData.append('aspectRatio', String(editAspectRatio));
          fileFormData.append('raw', editRawBlob, 'raw.webp');
          if (editLbBlob) fileFormData.append('lb', editLbBlob, 'lb.webp');

          const fileRes = await replacePhotoItem(id, fileFormData, token);
          if (handleUnauthorized(fileRes)) return;

          const fileData = await fileRes.json();
          if (!fileRes.ok || !fileData.success) {
            showToast(fileData.error || 'file replacement failed', 'error');
            return;
          }
        }

        submitText.innerText = 'saving changes...';
        const res = await updateArchiveItem(type, id, payload, token);

        if (handleUnauthorized(res)) return;

        const data = await res.json();
        if (res.ok && data.success) {
          showToast('asset updated successfully', 'success');
          void closeModal(editModal);
          options.onArchiveUpdated();
        } else {
          showToast(data.error || 'update failed', 'error');
        }
      } catch {
        showToast('server connection failed', 'error');
      } finally {
        editSubmitBtn.disabled = isProcessingReplacement;
        submitText.innerText = 'save changes';
      }
    });
  }

  const navigateAdjacentCard = (delta: -1 | 1) => {
    const cards = Array.from(document.querySelectorAll('#items-container .asset-card')) as HTMLElement[];
    if (!currentlyEditingItem) return;
    const currentIndex = cards.findIndex(
      (card) => card.dataset.id == currentlyEditingItem.id && card.dataset.type === currentlyEditingItem.type
    );
    const nextIndex = currentIndex + delta;
    if (currentIndex !== -1 && nextIndex >= 0 && nextIndex < cards.length) {
      const targetCard = cards.at(nextIndex);
      if (targetCard) {
        const { type, id } = targetCard.dataset;
        if (type && id) {
          openEditModal(type, id, options.getArchivesList());
        }
      }
    }
  };

  if (prevEditBtn) prevEditBtn.addEventListener('click', () => navigateAdjacentCard(-1));
  if (nextEditBtn) nextEditBtn.addEventListener('click', () => navigateAdjacentCard(1));

  window.addEventListener('keydown', (e) => {
    const isOpen = editModal.classList.contains('open') || (editModal as HTMLDialogElement).open;
    if (!isOpen) return;
    const target = e.target as HTMLElement;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
      return;
    }

    if (e.key === 'ArrowLeft') {
      const prevBtn = document.getElementById('btn-edit-prev') as HTMLButtonElement | null;
      if (prevBtn && !prevBtn.disabled) prevBtn.click();
    } else if (e.key === 'ArrowRight') {
      const nextBtn = document.getElementById('btn-edit-next') as HTMLButtonElement | null;
      if (nextBtn && !nextBtn.disabled) nextBtn.click();
    }
  });
}
