import { unescapeHtml, plaintextToHtml, htmlToPlaintext, PLACEHOLDER_SRC } from './utils.js';
import { updateArchiveItem, replacePhotoItem, deleteArchiveItem } from './api.js';
import { resizeImage } from './pipeline.js';
import { openDialog, closeDialog, setSwitchState } from './ui.js';
import { toast } from './toast.js';
import { getAdminToken, handleUnauthorized } from './auth.js';

let currentlyEditingItem: any = null;
let isDirty = false;
let processedEditPhotoBlob: Blob | null = null;
let processedEditThumbBlob: Blob | null = null;
let processedEditRawBlob: Blob | null = null;
let processedEditLbBlob: Blob | null = null;
let computedEditAspectRatio: number | null = null;

function setDirty(dirty: boolean) {
  isDirty = dirty;
  const submitBtn = document.getElementById('edit-submit-btn') as HTMLButtonElement | null;
  const dirtyHint = document.getElementById('edit-dirty-hint');
  if (submitBtn) submitBtn.disabled = !dirty;
  if (dirtyHint) dirtyHint.textContent = dirty ? 'unsaved changes' : 'no changes yet';
}

export function clearEditPreview() {
  const imgPreview = document.getElementById('edit-media-preview-img') as HTMLImageElement | null;
  const videoPreview = document.getElementById('edit-media-preview-video') as HTMLVideoElement | null;
  if (imgPreview) {
    imgPreview.src = '';
    imgPreview.hidden = false;
  }
  if (videoPreview) {
    videoPreview.pause();
    videoPreview.src = '';
    videoPreview.hidden = true;
  }
}

async function processEditImagePipeline(imgSrc: string) {
  const errEl = document.getElementById('edit-replace-error');
  if (errEl) errEl.textContent = '';

  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('decode failed'));
      img.src = imgSrc;
    });
  } catch {
    if (errEl) errEl.textContent = 'failed to decode replacement image';
    return;
  }

  computedEditAspectRatio = parseFloat((img.width / img.height).toFixed(4));
  const arInput = document.getElementById('edit-aspect-ratio') as HTMLInputElement | null;
  const arHint = document.getElementById('edit-aspect-hint');
  if (arInput) arInput.value = String(computedEditAspectRatio);
  if (arHint) arHint.textContent = `aspect ratio ${computedEditAspectRatio}, set automatically`;

  processedEditPhotoBlob = await resizeImage(img, 2500, 0.75);
  processedEditRawBlob = await resizeImage(img, 4000, 0.95);
  processedEditLbBlob = await resizeImage(img, 1600, 0.8);
  processedEditThumbBlob = await resizeImage(img, 600, 0.75);

  if (!processedEditPhotoBlob || !processedEditThumbBlob || !processedEditRawBlob || !processedEditLbBlob) {
    if (errEl) errEl.textContent = 'image compression failed';
    processedEditPhotoBlob = null;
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
  if (prevBtn) prevBtn.hidden = idx <= 0;
  if (nextBtn) nextBtn.hidden = idx === -1 || idx >= cards.length - 1;
}

export function openEditModal(type: 'photo' | 'video' | string, id: string | number, archivesList: any[]) {
  const item = archivesList.find((x) => x.id == id && x.type === type);
  if (!item) return;

  currentlyEditingItem = item;
  processedEditPhotoBlob = null;
  processedEditThumbBlob = null;
  processedEditRawBlob = null;
  processedEditLbBlob = null;
  computedEditAspectRatio = null;

  const isPhoto = type === 'photo';
  const errEl = document.getElementById('edit-replace-error');
  if (errEl) errEl.textContent = '';

  const imgPreview = document.getElementById('edit-media-preview-img') as HTMLImageElement | null;
  const videoPreview = document.getElementById('edit-media-preview-video') as HTMLVideoElement | null;

  if (isPhoto) {
    if (videoPreview) {
      videoPreview.pause();
      videoPreview.hidden = true;
    }
    if (imgPreview) {
      imgPreview.hidden = false;
      imgPreview.src = item.src || item.thumb || PLACEHOLDER_SRC;
    }
  } else {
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
  (document.getElementById('edit-category') as HTMLInputElement).value = isFi ? 'figures' : '';
  setSwitchState(document.getElementById('edit-cat-switch'), isFi);
  document.getElementById('edit-cat-ph-lbl')?.classList.toggle('active', !isFi);
  document.getElementById('edit-cat-fi-lbl')?.classList.toggle('active', isFi);

  const heroOn = Boolean(item.hero_slide || item.heroSlide);
  (document.getElementById('edit-hero-slide') as HTMLInputElement).checked = heroOn;
  setSwitchState(document.getElementById('edit-hero-switch'), heroOn);

  (document.getElementById('edit-music') as HTMLInputElement).value = unescapeHtml(item.music || '');

  document.querySelectorAll<HTMLElement>('.edit-photo-only').forEach((el) => {
    el.hidden = !isPhoto;
  });
  document.querySelectorAll<HTMLElement>('.edit-video-only').forEach((el) => {
    el.hidden = isPhoto;
  });

  setDirty(false);
  updateEditNavArrows();
  openDialog('edit-dialog');
}

export function initEditor(options: {
  getArchivesList: () => any[];
  onArchiveUpdated: () => void | Promise<void>;
}) {
  const editForm = document.getElementById('edit-cms-form') as HTMLFormElement | null;
  const editCancelBtn = document.getElementById('edit-cancel-btn');
  const editDeleteBtn = document.getElementById('edit-delete-btn');
  const replaceTrigger = document.getElementById('edit-replace-trigger');
  const editFileInput = document.getElementById('edit-photo-file-input') as HTMLInputElement | null;
  const prevBtn = document.getElementById('btn-edit-prev');
  const nextBtn = document.getElementById('btn-edit-next');
  const cancelDeleteBtn = document.getElementById('btn-cancel-delete');
  const confirmDeleteBtn = document.getElementById('btn-confirm-delete') as HTMLButtonElement | null;

  const catSwitch = document.getElementById('edit-cat-switch');
  const catInput = document.getElementById('edit-category') as HTMLInputElement | null;
  const catPhLbl = document.getElementById('edit-cat-ph-lbl');
  const catFiLbl = document.getElementById('edit-cat-fi-lbl');
  const heroSwitch = document.getElementById('edit-hero-switch');
  const heroInput = document.getElementById('edit-hero-slide') as HTMLInputElement | null;

  catSwitch?.addEventListener('click', () => {
    const nextFi = catInput?.value !== 'figures';
    if (catInput) catInput.value = nextFi ? 'figures' : '';
    setSwitchState(catSwitch, nextFi);
    catPhLbl?.classList.toggle('active', !nextFi);
    catFiLbl?.classList.toggle('active', nextFi);
    setDirty(true);
  });

  heroSwitch?.addEventListener('click', () => {
    const nextHero = !heroInput?.checked;
    if (heroInput) heroInput.checked = nextHero;
    setSwitchState(heroSwitch, nextHero);
    setDirty(true);
  });

  ['edit-title', 'edit-date', 'edit-location', 'edit-desc', 'edit-music'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', () => setDirty(true));
  });

  replaceTrigger?.addEventListener('click', () => editFileInput?.click());

  editFileInput?.addEventListener('change', () => {
    const file = editFileInput.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const src = ev.target?.result as string;
      const imgPreview = document.getElementById('edit-media-preview-img') as HTMLImageElement | null;
      if (imgPreview && src) imgPreview.src = src;
      if (src) processEditImagePipeline(src);
    };
    reader.readAsDataURL(file);
  });

  editCancelBtn?.addEventListener('click', () => {
    closeDialog('edit-dialog');
    clearEditPreview();
    currentlyEditingItem = null;
  });

  document.getElementById('edit-dialog')?.addEventListener('close', () => {
    clearEditPreview();
  });

  editDeleteBtn?.addEventListener('click', () => {
    if (!currentlyEditingItem) return;
    const thumb = document.getElementById('confirm-thumb') as HTMLImageElement | null;
    const titleEl = document.getElementById('confirm-title-preview');
    const locEl = document.getElementById('confirm-loc-preview');
    const dateEl = document.getElementById('confirm-date-preview');

    const thumbSrc = currentlyEditingItem.type === 'video'
      ? currentlyEditingItem.poster
      : (currentlyEditingItem.thumb || currentlyEditingItem.src);

    if (thumb) thumb.src = thumbSrc || PLACEHOLDER_SRC;
    if (titleEl) titleEl.textContent = currentlyEditingItem.title || 'untitled';
    if (locEl) locEl.textContent = currentlyEditingItem.location || 'unknown location';
    if (dateEl) dateEl.textContent = currentlyEditingItem.date || 'undated';

    openDialog('confirm-dialog');
  });

  cancelDeleteBtn?.addEventListener('click', () => closeDialog('confirm-dialog'));

  confirmDeleteBtn?.addEventListener('click', async () => {
    if (!currentlyEditingItem) return;
    const { id, type, title } = currentlyEditingItem;
    const displayTitle = title || 'untitled';

    closeDialog('confirm-dialog');
    closeDialog('edit-dialog');
    clearEditPreview();
    currentlyEditingItem = null;

    const executeDelete = async () => {
      const token = getAdminToken();
      try {
        const res = await deleteArchiveItem(type, id, token);
        if (handleUnauthorized(res)) return;
        const data = await res.json();
        if (res.ok && data.success) {
          toast({
            key: `delete-${type}-${id}`,
            type: 'info',
            title: 'deleted',
            name: displayTitle,
            message: ' was removed'
          });
          options.onArchiveUpdated();
        } else {
          toast({
            key: `delete-${type}-${id}`,
            type: 'error',
            title: "couldn't delete",
            message: data?.error || displayTitle,
            action: { label: 'retry', onClick: executeDelete }
          });
        }
      } catch {
        toast({
          key: `delete-${type}-${id}`,
          type: 'error',
          title: "couldn't delete",
          message: 'connection failed',
          action: { label: 'retry', onClick: executeDelete }
        });
      }
    };

    executeDelete();
  });

  editForm?.addEventListener('submit', async (e: Event) => {
    e.preventDefault();
    if (!currentlyEditingItem || !isDirty) return;

    const item = currentlyEditingItem;
    const { id, type } = item;
    const editSubmitBtn = document.getElementById('edit-submit-btn') as HTMLButtonElement | null;

    const titleVal = (document.getElementById('edit-title') as HTMLInputElement).value.trim();
    const displayTitle = titleVal || 'untitled';
    const payload: any = {
      title: titleVal,
      date: (document.getElementById('edit-date') as HTMLInputElement).value,
      location: (document.getElementById('edit-location') as HTMLInputElement).value,
      desc: plaintextToHtml((document.getElementById('edit-desc') as HTMLTextAreaElement).value),
      aspectRatio: parseFloat((document.getElementById('edit-aspect-ratio') as HTMLInputElement).value || '1.0')
    };

    if (type === 'photo') {
      payload.category = catInput?.value || '';
      payload.heroSlide = !!heroInput?.checked;
    } else {
      payload.music = (document.getElementById('edit-music') as HTMLInputElement).value;
    }

    const editPhotoBlob = processedEditPhotoBlob;
    const editThumbBlob = processedEditThumbBlob;
    const editRawBlob = processedEditRawBlob;
    const editLbBlob = processedEditLbBlob;
    const editAspectRatio = computedEditAspectRatio;

    const executeSave = async () => {
      const token = getAdminToken();
      if (editSubmitBtn) editSubmitBtn.disabled = true;

      try {
        if (type === 'photo' && editPhotoBlob && editThumbBlob && editRawBlob) {
          const replaceKey = `replace-${id}`;
          const fileFormData = new FormData();
          fileFormData.append('photo', editPhotoBlob, 'photo.webp');
          fileFormData.append('thumb', editThumbBlob, 'thumb.webp');
          fileFormData.append('aspectRatio', String(editAspectRatio));
          fileFormData.append('raw', editRawBlob, 'raw.webp');
          if (editLbBlob) fileFormData.append('lb', editLbBlob, 'lb.webp');

          toast({ key: replaceKey, type: 'progress', title: 'replacing image', name: displayTitle, pct: 0 });

          const fileRes = await replacePhotoItem(id, fileFormData, token, (pct) => {
            toast({ key: replaceKey, type: 'progress', title: 'replacing image', name: displayTitle, pct });
          });

          if (handleUnauthorized(fileRes)) return;
          if (!fileRes.ok || !fileRes.data?.success) {
            toast({
              key: replaceKey,
              type: 'error',
              title: 'replace failed',
              message: fileRes.data?.error || displayTitle,
              action: { label: 'retry', onClick: executeSave }
            });
            if (editSubmitBtn) editSubmitBtn.disabled = false;
            return;
          }

          toast({
            key: replaceKey,
            type: 'success',
            title: 'uploaded',
            name: displayTitle,
            message: ' image replaced'
          });
        }

        const res = await updateArchiveItem(type, id, payload, token);
        if (handleUnauthorized(res)) return;

        const data = await res.json();
        if (res.ok && data.success) {
          closeDialog('edit-dialog');
          currentlyEditingItem = null;
          clearEditPreview();
          await options.onArchiveUpdated();
          toast({
            key: `save-${type}-${id}`,
            type: 'success',
            title: 'changes saved',
            message: displayTitle
          });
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
      } catch {
        toast({
          key: `save-${type}-${id}`,
          type: 'error',
          title: "couldn't save",
          message: 'connection failed',
          action: { label: 'retry', onClick: executeSave }
        });
        if (editSubmitBtn) editSubmitBtn.disabled = false;
      }
    };

    executeSave();
  });

  function stepEdit(delta: number) {
    if (!currentlyEditingItem) return;
    const cards = getVisibleItemElements();
    const idx = cards.findIndex((el) => el.dataset.id == currentlyEditingItem.id && el.dataset.type === currentlyEditingItem.type);
    const target = cards[idx + delta];
    if (target?.dataset.type && target.dataset.id) {
      openEditModal(target.dataset.type, target.dataset.id, options.getArchivesList());
    }
  }

  prevBtn?.addEventListener('click', () => stepEdit(-1));
  nextBtn?.addEventListener('click', () => stepEdit(1));
}
