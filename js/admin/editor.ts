import {
  unescapeHtml,
  plaintextToHtml,
  htmlToPlaintext,
  PLACEHOLDER_SRC,
  MAX_ORIGINAL_BYTES,
  isDngFile,
  extractEmbeddedJpegFromDng,
  createDngPlaceholderCanvas,
} from './utils.js';
import {
  updateArchiveItem,
  replacePhotoItem,
  deleteArchiveItem,
  restoreTrashItem,
  uploadOriginalMultipart,
  attachPhotoOriginal,
  downloadPhotoOriginal,
  cleanupPendingOriginal,
  ApiHttpError,
} from './api.js';
import { resizeImage } from './pipeline.js';
import { openDialog, closeDialog, isMobileModalView, confirmDiscardChanges, formatBytes } from './ui.js';
import { toast } from './toast.js';
import { getAdminToken, handleUnauthorized } from './auth.js';

let currentlyEditingItem: any = null;
let isDirty = false;
let isSaving = false;
let isAttachingOriginal = false;
let isClosing = false;
let closeResetTimer: ReturnType<typeof setTimeout> | null = null;
let originalSnapshot = '';
let selectedEditFile: File | null = null;
let activeEditObjectUrl: string | null = null;
let processedEditPhotoBlob: Blob | null = null;
let processedEditThumbBlob: Blob | null = null;
let processedEditRawBlob: Blob | null = null;
let processedEditLbBlob: Blob | null = null;
let computedEditAspectRatio: number | null = null;

function clearActiveEditObjectUrl() {
  if (activeEditObjectUrl) {
    URL.revokeObjectURL(activeEditObjectUrl);
    activeEditObjectUrl = null;
  }
}

function readEditSnapshot(): string {
  const title = (document.getElementById('edit-title') as HTMLInputElement | null)?.value ?? '';
  const date = (document.getElementById('edit-date') as HTMLInputElement | null)?.value ?? '';
  const location = (document.getElementById('edit-location') as HTMLInputElement | null)?.value ?? '';
  const desc = (document.getElementById('edit-desc') as HTMLTextAreaElement | null)?.value ?? '';
  const music = (document.getElementById('edit-music') as HTMLInputElement | null)?.value ?? '';
  const cat = (document.getElementById('edit-cat-figures') as HTMLInputElement | null)?.checked ? 'figures' : '';
  const hero = (document.getElementById('edit-hero-slide') as HTMLInputElement | null)?.checked ? '1' : '0';
  const hidden = (document.getElementById('edit-is-hidden') as HTMLInputElement | null)?.checked ? '1' : '0';
  return JSON.stringify([title, date, location, desc, music, cat, hero, hidden]);
}

function syncOriginalPanel(item: any) {
  const statusEl = document.getElementById('edit-original-status');
  const dlBtn = document.getElementById('edit-original-download-btn') as HTMLButtonElement | null;
  const attachBtn = document.getElementById('edit-original-attach-btn') as HTMLButtonElement | null;
  const errEl = document.getElementById('edit-original-error');
  if (errEl) errEl.textContent = '';

  const hasOrig = Boolean(item?.has_original);
  if (statusEl) {
    if (hasOrig) {
      const sizeStr = item.original_size ? ` (${formatBytes(Number(item.original_size))})` : '';
      statusEl.textContent = `original: ${item.original_filename || 'attached'}${sizeStr}`;
    } else {
      statusEl.textContent = 'no original attached';
    }
  }
  if (dlBtn) dlBtn.hidden = !hasOrig;
  if (attachBtn) attachBtn.textContent = hasOrig ? 'replace original' : 'attach original';
}

function syncEditDirty() {
  const changed = Boolean(processedEditPhotoBlob) || readEditSnapshot() !== originalSnapshot;
  setDirty(changed);
}

function setEditCatPill() {
  const seg = document.querySelector('#edit-dialog .cat-segmented');
  const fi = document.getElementById('edit-cat-figures') as HTMLInputElement | null;
  seg?.classList.toggle('is-second', Boolean(fi?.checked));
}

function setSavingUI(saving: boolean) {
  isSaving = saving;
  const form = document.getElementById('edit-cms-form') as HTMLFormElement | null;
  const submitBtn = document.getElementById('edit-submit-btn') as HTMLButtonElement | null;
  const submitText = document.getElementById('edit-submit-btn-text');
  const spinner = submitBtn?.querySelector('.btn-spinner') as HTMLElement | null;
  const closeX = document.getElementById('btn-x-edit-modal') as HTMLButtonElement | null;

  if (form) {
    form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement>('input, textarea, button').forEach((el) => {
      if (el === submitBtn) return;
      el.disabled = saving;
    });
  }
  if (closeX) closeX.disabled = saving;
  if (saving) {
    if (submitBtn) submitBtn.disabled = true;
    if (spinner) spinner.hidden = false;
    if (submitText) submitText.textContent = 'saving';
  } else {
    if (spinner) spinner.hidden = true;
    if (submitText) submitText.textContent = 'save changes';
    updateEditNavArrows();
  }
}

function setDirty(dirty: boolean) {
  isDirty = dirty;
  const submitBtn = document.getElementById('edit-submit-btn') as HTMLButtonElement | null;
  const dirtyHint = document.getElementById('edit-dirty-hint');
  if (submitBtn) submitBtn.disabled = !dirty;
  if (dirtyHint) dirtyHint.textContent = dirty ? 'unsaved changes' : 'no changes yet';
}

function cancelPendingPreviewReset() {
  if (closeResetTimer !== null) {
    clearTimeout(closeResetTimer);
    closeResetTimer = null;
  }
}

export function clearEditPreview() {
  cancelPendingPreviewReset();
  const imgPreview = document.getElementById('edit-media-preview-img') as HTMLImageElement | null;
  const videoPreview = document.getElementById('edit-media-preview-video') as HTMLVideoElement | null;
  const skeleton = document.getElementById('edit-preview-skeleton');
  const previewErr = document.getElementById('edit-preview-error');
  if (skeleton) skeleton.hidden = true;
  if (previewErr) previewErr.hidden = true;
  if (imgPreview) {
    imgPreview.onload = null;
    imgPreview.onerror = null;
    imgPreview.removeAttribute('src');
    imgPreview.hidden = false;
  }
  if (videoPreview) {
    videoPreview.pause();
    videoPreview.removeAttribute('src');
    videoPreview.load();
    videoPreview.hidden = true;
  }
}

function scheduleEditPreviewReset() {
  isClosing = true;
  cancelPendingPreviewReset();
  const imgPreview = document.getElementById('edit-media-preview-img') as HTMLImageElement | null;
  if (imgPreview) {
    imgPreview.onload = null;
    imgPreview.onerror = null;
  }
  const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const delay = reduced ? 0 : 240;
  closeResetTimer = setTimeout(() => {
    closeResetTimer = null;
    const dialog = document.getElementById('edit-dialog') as HTMLDialogElement | null;
    if (dialog?.open) return;
    clearEditPreview();
  }, delay);
}

async function processEditImagePipeline(file: File, imgSrc: string) {
  const errEl = document.getElementById('edit-replace-error');
  const imgPreview = document.getElementById('edit-media-preview-img') as HTMLImageElement | null;
  if (errEl) errEl.textContent = '';

  let source: HTMLImageElement | HTMLCanvasElement | null = null;
  const decodeUrl = async (url: string) => {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('decode failed'));
      img.src = url;
    });
    return img;
  };

  try {
    source = await decodeUrl(imgSrc);
  } catch {
    if (isDngFile(file)) {
      const embedded = await extractEmbeddedJpegFromDng(file);
      if (embedded) {
        clearActiveEditObjectUrl();
        const embUrl = URL.createObjectURL(embedded);
        activeEditObjectUrl = embUrl;
        try {
          source = await decodeUrl(embUrl);
          if (imgPreview) imgPreview.src = embUrl;
        } catch {
          clearActiveEditObjectUrl();
        }
      }
      if (!source) {
        const placeholder = createDngPlaceholderCanvas(file.name);
        if (imgPreview) imgPreview.src = placeholder.toDataURL('image/webp', 0.85) || PLACEHOLDER_SRC;
        source = placeholder;
      }
    } else {
      if (errEl) errEl.textContent = 'failed to decode replacement image';
      return;
    }
  }

  computedEditAspectRatio = parseFloat((source.width / source.height).toFixed(4));
  const arInput = document.getElementById('edit-aspect-ratio') as HTMLInputElement | null;
  const arHint = document.getElementById('edit-aspect-hint');
  if (arInput) arInput.value = String(computedEditAspectRatio);
  if (arHint) arHint.textContent = `aspect ratio ${computedEditAspectRatio}, set automatically`;

  processedEditPhotoBlob = await resizeImage(source, 2500, 0.75);
  processedEditRawBlob = await resizeImage(source, 4000, 0.95);
  processedEditLbBlob = await resizeImage(source, 1600, 0.8);
  processedEditThumbBlob = await resizeImage(source, 600, 0.75);

  if (!processedEditPhotoBlob || !processedEditThumbBlob || !processedEditRawBlob || !processedEditLbBlob) {
    if (errEl) errEl.textContent = 'image compression failed';
    processedEditPhotoBlob = null;
    selectedEditFile = null;
    return;
  }

  setDirty(true);
}

function getVisibleItemElements(): HTMLElement[] {
  return Array.from(document.querySelectorAll('#items-container .asset-card, #items-container .list-row')) as HTMLElement[];
}

export function updateEditNavArrows() {
  const cards = getVisibleItemElements();
  const prevBtn = document.getElementById('btn-edit-prev') as HTMLButtonElement | null;
  const nextBtn = document.getElementById('btn-edit-next') as HTMLButtonElement | null;
  if (!currentlyEditingItem || cards.length <= 1) {
    if (prevBtn) prevBtn.hidden = true;
    if (nextBtn) nextBtn.hidden = true;
    return;
  }

  const idx = cards.findIndex((el) => el.dataset.id == currentlyEditingItem.id && el.dataset.type === currentlyEditingItem.type);
  const isFirst = idx <= 0;
  const isLast = idx === -1 || idx >= cards.length - 1;
  if (prevBtn) {
    prevBtn.hidden = isFirst;
    prevBtn.disabled = isFirst;
  }
  if (nextBtn) {
    nextBtn.hidden = isLast;
    nextBtn.disabled = isLast;
  }
}

export function openEditModal(type: 'photo' | 'video' | string, id: string | number, archivesList: any[]) {
  const item = archivesList.find((x) => x.id == id && x.type === type);
  if (!item) return;

  cancelPendingPreviewReset();
  clearActiveEditObjectUrl();
  isClosing = false;
  currentlyEditingItem = item;
  selectedEditFile = null;
  processedEditPhotoBlob = null;
  processedEditThumbBlob = null;
  processedEditRawBlob = null;
  processedEditLbBlob = null;
  computedEditAspectRatio = null;

  const isPhoto = type === 'photo';
  const errEl = document.getElementById('edit-replace-error');
  if (errEl) errEl.textContent = '';
  const submitErrEl = document.getElementById('edit-submit-error');
  if (submitErrEl) submitErrEl.textContent = '';
  const submitText = document.getElementById('edit-submit-btn-text');
  if (submitText) submitText.textContent = 'save changes';

  const imgPreview = document.getElementById('edit-media-preview-img') as HTMLImageElement | null;
  const videoPreview = document.getElementById('edit-media-preview-video') as HTMLVideoElement | null;
  const skeleton = document.getElementById('edit-preview-skeleton');
  const previewErr = document.getElementById('edit-preview-error');
  if (previewErr) previewErr.hidden = true;

  if (isPhoto) {
    if (videoPreview) {
      videoPreview.pause();
      videoPreview.hidden = true;
    }
    if (imgPreview) {
      const targetSrc = item.src || item.thumb || PLACEHOLDER_SRC;
      imgPreview.hidden = false;
      if (isMobileModalView()) {
        if (skeleton) skeleton.hidden = false;
        imgPreview.onload = () => {
          if (isClosing || !imgPreview.getAttribute('src')) return;
          if (skeleton) skeleton.hidden = true;
          if (previewErr) previewErr.hidden = true;
        };
        imgPreview.onerror = () => {
          if (isClosing || !imgPreview.getAttribute('src')) return;
          if (skeleton) skeleton.hidden = true;
          if (previewErr) previewErr.hidden = false;
        };
      } else {
        imgPreview.onload = null;
        imgPreview.onerror = null;
        if (skeleton) skeleton.hidden = true;
      }
      imgPreview.src = targetSrc;
      if (imgPreview.complete && imgPreview.naturalWidth > 0 && skeleton) {
        skeleton.hidden = true;
      }
    }
  } else {
    if (skeleton) skeleton.hidden = true;
    if (imgPreview) imgPreview.hidden = true;
    if (videoPreview) {
      videoPreview.hidden = false;
      videoPreview.src = item.src || '';
    }
  }

  (document.getElementById('edit-title') as HTMLInputElement).value = unescapeHtml(item.title || '');
  (document.getElementById('edit-date') as HTMLInputElement).value = unescapeHtml(item.date || '');
  (document.getElementById('edit-location') as HTMLInputElement).value = unescapeHtml(item.location || '');
  (document.getElementById('edit-desc') as HTMLTextAreaElement).value = htmlToPlaintext(item.desc || '');

  const ar = item.aspectRatio ?? item.aspect_ratio ?? '';
  (document.getElementById('edit-aspect-ratio') as HTMLInputElement).value = String(ar || '1.0');
  const arHint = document.getElementById('edit-aspect-hint');
  if (arHint) {
    arHint.textContent = ar ? `aspect ratio ${ar}, set automatically` : 'aspect ratio set automatically';
  }

  const catVal = item.category || '';
  const isFi = catVal === 'figures';
  const catPhRadio = document.getElementById('edit-cat-photographs') as HTMLInputElement | null;
  const catFiRadio = document.getElementById('edit-cat-figures') as HTMLInputElement | null;
  if (catPhRadio) catPhRadio.checked = !isFi;
  if (catFiRadio) catFiRadio.checked = isFi;
  setEditCatPill();

  const heroOn = Boolean(item.hero_slide || item.heroSlide);
  (document.getElementById('edit-hero-slide') as HTMLInputElement).checked = heroOn;

  const isHidden = Boolean(item.is_hidden);
  const hiddenInput = document.getElementById('edit-is-hidden') as HTMLInputElement | null;
  if (hiddenInput) hiddenInput.checked = isHidden;

  (document.getElementById('edit-music') as HTMLInputElement).value = unescapeHtml(item.music || '');

  if (isPhoto) {
    syncOriginalPanel(item);
  }

  document.querySelectorAll<HTMLElement>('.edit-photo-only').forEach((el) => {
    el.hidden = !isPhoto;
  });
  document.querySelectorAll<HTMLElement>('.edit-video-only').forEach((el) => {
    el.hidden = isPhoto;
  });

  originalSnapshot = readEditSnapshot();
  setDirty(false);
  updateEditNavArrows();
  openDialog('edit-dialog');
}

export function initEditor(options: {
  getArchivesList: () => any[];
  onArchiveUpdated: () => void | Promise<void>;
}) {
  const editDialog = document.getElementById('edit-dialog') as HTMLDialogElement | null;
  const editForm = document.getElementById('edit-cms-form') as HTMLFormElement | null;
  const editCancelBtn = document.getElementById('edit-cancel-btn');
  const editCloseXBtn = document.getElementById('btn-x-edit-modal');
  const editDeleteBtn = document.getElementById('edit-delete-btn');
  const replaceTrigger = document.getElementById('edit-replace-trigger');
  const editFileInput = document.getElementById('edit-photo-file-input') as HTMLInputElement | null;
  const origDownloadBtn = document.getElementById('edit-original-download-btn') as HTMLButtonElement | null;
  const origAttachBtn = document.getElementById('edit-original-attach-btn') as HTMLButtonElement | null;
  const origFileInput = document.getElementById('edit-original-file-input') as HTMLInputElement | null;
  const prevBtn = document.getElementById('btn-edit-prev');
  const nextBtn = document.getElementById('btn-edit-next');
  const retryPreviewBtn = document.getElementById('edit-preview-retry');

  const catPhRadio = document.getElementById('edit-cat-photographs') as HTMLInputElement | null;
  const catFiRadio = document.getElementById('edit-cat-figures') as HTMLInputElement | null;
  const heroInput = document.getElementById('edit-hero-slide') as HTMLInputElement | null;
  const hiddenInput = document.getElementById('edit-is-hidden') as HTMLInputElement | null;

  [catPhRadio, catFiRadio, heroInput, hiddenInput].forEach((el) => {
    el?.addEventListener('change', () => {
      setEditCatPill();
      syncEditDirty();
    });
  });

  ['edit-title', 'edit-date', 'edit-location', 'edit-desc', 'edit-music'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', () => syncEditDirty());
  });

  retryPreviewBtn?.addEventListener('click', () => {
    if (!currentlyEditingItem) return;
    const imgPreview = document.getElementById('edit-media-preview-img') as HTMLImageElement | null;
    const skeleton = document.getElementById('edit-preview-skeleton');
    const previewErr = document.getElementById('edit-preview-error');
    if (previewErr) previewErr.hidden = true;
    if (skeleton) skeleton.hidden = false;
    if (imgPreview) {
      const base = currentlyEditingItem.src || currentlyEditingItem.thumb || PLACEHOLDER_SRC;
      imgPreview.removeAttribute('src');
      imgPreview.src = base;
    }
  });

  replaceTrigger?.addEventListener('click', () => {
    if (!isSaving) editFileInput?.click();
  });

  editFileInput?.addEventListener('change', () => {
    const file = editFileInput.files?.[0];
    if (!file) return;
    if (file.size > MAX_ORIGINAL_BYTES) {
      const errEl = document.getElementById('edit-replace-error');
      if (errEl) errEl.textContent = `file exceeds ${MAX_ORIGINAL_BYTES / 1024 / 1024} mb limit`;
      return;
    }
    clearActiveEditObjectUrl();
    selectedEditFile = file;
    const objUrl = URL.createObjectURL(file);
    activeEditObjectUrl = objUrl;
    const imgPreview = document.getElementById('edit-media-preview-img') as HTMLImageElement | null;
    const previewErr = document.getElementById('edit-preview-error');
    if (previewErr) previewErr.hidden = true;
    if (imgPreview) imgPreview.src = objUrl;
    processEditImagePipeline(file, objUrl);
  });

  origDownloadBtn?.addEventListener('click', async () => {
    if (!currentlyEditingItem || currentlyEditingItem.type !== 'photo') return;
    const token = getAdminToken();
    if (!token) return;
    origDownloadBtn.disabled = true;
    try {
      const res = await downloadPhotoOriginal(
        currentlyEditingItem.id,
        currentlyEditingItem.original_filename || currentlyEditingItem.title || 'original',
        token
      );
      if (handleUnauthorized(res)) return;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      toast({ key: `orig-dl-${currentlyEditingItem.id}`, type: 'success', title: 'download started', message: currentlyEditingItem.original_filename || undefined });
    } catch {
      toast({ key: `orig-dl-${currentlyEditingItem.id}`, type: 'error', title: "couldn't download original" });
    } finally {
      origDownloadBtn.disabled = false;
    }
  });

  origAttachBtn?.addEventListener('click', () => {
    if (!isSaving && !isAttachingOriginal) origFileInput?.click();
  });

  origFileInput?.addEventListener('change', async () => {
    const file = origFileInput.files?.[0];
    origFileInput.value = '';
    if (!file || !currentlyEditingItem || currentlyEditingItem.type !== 'photo' || isAttachingOriginal) return;

    const errEl = document.getElementById('edit-original-error');
    if (errEl) errEl.textContent = '';

    if (file.size > MAX_ORIGINAL_BYTES) {
      if (errEl) errEl.textContent = `file exceeds ${MAX_ORIGINAL_BYTES / 1024 / 1024} mb limit`;
      return;
    }

    const token = getAdminToken();
    if (!token) return;

    const targetItem = currentlyEditingItem;
    const toastKey = `attach-orig-${targetItem.id}`;
    isAttachingOriginal = true;
    if (origAttachBtn) {
      origAttachBtn.disabled = true;
      origAttachBtn.textContent = 'uploading 0%';
    }

    try {
      const meta = await uploadOriginalMultipart(file, token, (pct) => {
        if (origAttachBtn) origAttachBtn.textContent = `uploading ${pct}%`;
        toast({ key: toastKey, type: 'progress', title: 'uploading original', name: file.name, pct });
      });

      const res = await attachPhotoOriginal(targetItem.id, meta, token);
      if (handleUnauthorized(res)) return;
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data?.error || 'failed to attach original');
      }

      targetItem.has_original = true;
      targetItem.original_filename = data.original_filename;
      targetItem.original_mime = data.original_mime;
      targetItem.original_size = data.original_size;

      if (currentlyEditingItem === targetItem) {
        syncOriginalPanel(targetItem);
      }

      toast({ key: toastKey, type: 'success', title: 'original attached', message: file.name });
      await options.onArchiveUpdated();
    } catch (err) {
      if (err instanceof ApiHttpError && handleUnauthorized({ status: err.status })) return;
      const msg = err instanceof Error ? err.message : 'failed to attach original';
      if (errEl) errEl.textContent = msg;
      toast({ key: toastKey, type: 'error', title: "couldn't attach original", message: msg });
    } finally {
      isAttachingOriginal = false;
      if (origAttachBtn) {
        origAttachBtn.disabled = false;
        syncOriginalPanel(currentlyEditingItem);
      }
    }
  });

  const requestCloseEdit = async () => {
    if (isSaving) return;
    if (isMobileModalView() && isDirty) {
      const discard = await confirmDiscardChanges();
      if (!discard) return;
    }
    isClosing = true;
    closeDialog('edit-dialog');
    currentlyEditingItem = null;
  };

  editCancelBtn?.addEventListener('click', requestCloseEdit);
  editCloseXBtn?.addEventListener('click', requestCloseEdit);

  editDialog?.addEventListener('cancel', (e) => {
    if (isSaving) {
      e.preventDefault();
      return;
    }
    if (isMobileModalView() && isDirty) {
      e.preventDefault();
      requestCloseEdit();
      return;
    }
    isClosing = true;
  });

  editDialog?.addEventListener('close', () => {
    scheduleEditPreviewReset();
  });

  editDeleteBtn?.addEventListener('click', async () => {
    if (!currentlyEditingItem || isSaving) return;
    const { id, type, title } = currentlyEditingItem;
    const displayTitle = title || 'untitled';
    const token = getAdminToken();
    if (!token) return;

    try {
      const res = await deleteArchiveItem(type, id, token);
      if (handleUnauthorized(res)) return;
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast({
          key: `trash-${type}-${id}`,
          type: 'error',
          title: "couldn't move to trash",
          message: data?.error || displayTitle
        });
        return;
      }

      isClosing = true;
      closeDialog('edit-dialog');
      currentlyEditingItem = null;
      await options.onArchiveUpdated();

      toast({
        key: `trash-${type}-${id}`,
        type: 'info',
        title: 'moved to trash',
        name: displayTitle,
        action: {
          label: 'undo',
          onClick: async () => {
            const restoreRes = await restoreTrashItem(type, id, getAdminToken());
            if (handleUnauthorized(restoreRes)) return;
            if (restoreRes.ok) {
              await options.onArchiveUpdated();
              toast({ key: `restore-${type}-${id}`, type: 'success', title: 'restored', message: displayTitle });
            }
          }
        }
      });
    } catch {
      toast({
        key: `trash-${type}-${id}`,
        type: 'error',
        title: "couldn't move to trash",
        message: 'connection failed'
      });
    }
  });

  editForm?.addEventListener('submit', async (e: Event) => {
    e.preventDefault();
    if (!currentlyEditingItem || !isDirty || isSaving) return;

    const item = currentlyEditingItem;
    const { id, type } = item;
    const editSubmitBtn = document.getElementById('edit-submit-btn') as HTMLButtonElement | null;
    const editSubmitErr = document.getElementById('edit-submit-error');
    const editSubmitText = document.getElementById('edit-submit-btn-text');

    const titleVal = (document.getElementById('edit-title') as HTMLInputElement).value.trim();
    const displayTitle = titleVal || 'untitled';
    const payload: any = {
      title: titleVal,
      date: (document.getElementById('edit-date') as HTMLInputElement).value,
      location: (document.getElementById('edit-location') as HTMLInputElement).value,
      desc: plaintextToHtml((document.getElementById('edit-desc') as HTMLTextAreaElement).value),
      aspectRatio: parseFloat((document.getElementById('edit-aspect-ratio') as HTMLInputElement).value || '1.0'),
      isHidden: !!hiddenInput?.checked
    };

    if (type === 'photo') {
      payload.category = catFiRadio?.checked ? 'figures' : '';
      payload.heroSlide = !!heroInput?.checked;
    } else {
      payload.music = (document.getElementById('edit-music') as HTMLInputElement).value;
    }

    const editOriginalFile = selectedEditFile;
    const editPhotoBlob = processedEditPhotoBlob;
    const editThumbBlob = processedEditThumbBlob;
    const editRawBlob = processedEditRawBlob;
    const editLbBlob = processedEditLbBlob;
    const editAspectRatio = computedEditAspectRatio;

    const executeSave = async () => {
      const token = getAdminToken();
      const mobile = isMobileModalView();
      if (editSubmitErr) editSubmitErr.textContent = '';

      if (mobile) {
        setSavingUI(true);
      } else if (editSubmitBtn) {
        editSubmitBtn.disabled = true;
      }

      try {
        if (type === 'photo' && editPhotoBlob && editThumbBlob && editRawBlob) {
          const replaceKey = `replace-${id}`;
          const fileFormData = new FormData();
          fileFormData.append('photo', editPhotoBlob, 'photo.webp');
          fileFormData.append('thumb', editThumbBlob, 'thumb.webp');
          fileFormData.append('aspectRatio', String(editAspectRatio));
          fileFormData.append('raw', editRawBlob, 'raw.webp');
          if (editLbBlob) fileFormData.append('lb', editLbBlob, 'lb.webp');

          let pendingOriginalKey: string | null = null;
          if (editOriginalFile) {
            const meta = await uploadOriginalMultipart(editOriginalFile, token, (pct) => {
              if (!mobile) {
                toast({ key: replaceKey, type: 'progress', title: 'replacing image', name: displayTitle, pct: Math.round(pct * 0.7) });
              }
            });
            pendingOriginalKey = meta.originalKey;
            fileFormData.append('originalKey', meta.originalKey);
            fileFormData.append('originalFilename', meta.originalFilename);
            fileFormData.append('originalMime', meta.originalMime);
            fileFormData.append('originalSize', String(meta.originalSize));
          }

          if (!mobile) {
            toast({ key: replaceKey, type: 'progress', title: 'replacing image', name: displayTitle, pct: editOriginalFile ? 70 : 0 });
          }

          const fileRes = await replacePhotoItem(id, fileFormData, token, (pct) => {
            if (!mobile) {
              const base = editOriginalFile ? 70 : 0;
              toast({ key: replaceKey, type: 'progress', title: 'replacing image', name: displayTitle, pct: base + Math.round((pct * (100 - base)) / 100) });
            }
          });

          if (handleUnauthorized(fileRes)) {
            if (pendingOriginalKey) await cleanupPendingOriginal(pendingOriginalKey, token);
            if (mobile) setSavingUI(false);
            return;
          }
          if (!fileRes.ok || !fileRes.data?.success) {
            if (pendingOriginalKey) await cleanupPendingOriginal(pendingOriginalKey, token);
            if (mobile) {
              setSavingUI(false);
              if (editSubmitErr) editSubmitErr.textContent = "couldn't save. your changes are still here.";
              if (editSubmitText) editSubmitText.textContent = 'try again';
              if (editSubmitBtn) editSubmitBtn.disabled = false;
            } else {
              toast({
                key: replaceKey,
                type: 'error',
                title: 'replace failed',
                message: fileRes.data?.error || displayTitle,
                action: { label: 'retry', onClick: executeSave }
              });
              if (editSubmitBtn) editSubmitBtn.disabled = false;
            }
            return;
          }

          if (!mobile) {
            toast({
              key: replaceKey,
              type: 'success',
              title: 'uploaded',
              name: displayTitle,
              message: ' image replaced'
            });
          }
        }

        const res = await updateArchiveItem(type, id, payload, token);
        if (handleUnauthorized(res)) {
          if (mobile) setSavingUI(false);
          return;
        }

        const data = await res.json();
        if (res.ok && data.success) {
          if (mobile) {
            processedEditPhotoBlob = null;
            processedEditThumbBlob = null;
            processedEditRawBlob = null;
            processedEditLbBlob = null;
            computedEditAspectRatio = null;
            originalSnapshot = readEditSnapshot();
            setSavingUI(false);
            setDirty(false);
            toast({
              key: `save-${type}-${id}`,
              type: 'success',
              title: 'changes saved'
            });
            await options.onArchiveUpdated();
          } else {
            isClosing = true;
            closeDialog('edit-dialog');
            currentlyEditingItem = null;
            await options.onArchiveUpdated();
            toast({
              key: `save-${type}-${id}`,
              type: 'success',
              title: 'changes saved',
              message: displayTitle
            });
          }
        } else {
          if (mobile) {
            setSavingUI(false);
            if (editSubmitErr) editSubmitErr.textContent = "couldn't save. your changes are still here.";
            if (editSubmitText) editSubmitText.textContent = 'try again';
            if (editSubmitBtn) editSubmitBtn.disabled = false;
          } else {
            toast({
              key: `save-${type}-${id}`,
              type: 'error',
              title: "couldn't save",
              message: data?.error || displayTitle,
              action: { label: 'retry', onClick: executeSave }
            });
            if (editSubmitBtn) editSubmitBtn.disabled = false;
          }
        }
      } catch {
        if (mobile) {
          setSavingUI(false);
          if (editSubmitErr) editSubmitErr.textContent = "couldn't save. your changes are still here.";
          if (editSubmitText) editSubmitText.textContent = 'try again';
          if (editSubmitBtn) editSubmitBtn.disabled = false;
        } else {
          toast({
            key: `save-${type}-${id}`,
            type: 'error',
            title: "couldn't save",
            message: 'connection failed',
            action: { label: 'retry', onClick: executeSave }
          });
          if (editSubmitBtn) editSubmitBtn.disabled = false;
        }
      }
    };

    executeSave();
  });

  async function stepEdit(delta: number) {
    if (!currentlyEditingItem || isSaving) return;
    if (isMobileModalView() && isDirty) {
      const discard = await confirmDiscardChanges();
      if (!discard) return;
    }
    const cards = getVisibleItemElements();
    const idx = cards.findIndex((el) => el.dataset.id == currentlyEditingItem.id && el.dataset.type === currentlyEditingItem.type);
    const target = cards[idx + delta];
    if (target?.dataset.type && target.dataset.id) {
      if (isMobileModalView()) {
        const frame = document.getElementById('edit-preview-frame');
        const fields = document.querySelector('#edit-dialog .dm-fields-col');
        frame?.classList.add('is-crossfading');
        fields?.classList.add('is-crossfading');
        setTimeout(() => {
          openEditModal(target.dataset.type!, target.dataset.id!, options.getArchivesList());
          requestAnimationFrame(() => {
            frame?.classList.remove('is-crossfading');
            fields?.classList.remove('is-crossfading');
          });
        }, 120);
      } else {
        openEditModal(target.dataset.type, target.dataset.id, options.getArchivesList());
      }
    }
  }

  prevBtn?.addEventListener('click', () => stepEdit(-1));
  nextBtn?.addEventListener('click', () => stepEdit(1));
}
