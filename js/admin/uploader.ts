import {
  MAX_ORIGINAL_BYTES,
  MAX_VIDEO_BYTES,
  PLACEHOLDER_SRC,
  plaintextToHtml,
  isDngFile,
  extractEmbeddedJpegFromDng,
  createDngPlaceholderCanvas,
} from './utils.js';
import { uploadArchiveItem, uploadOriginalMultipart, cleanupPendingOriginal, ApiHttpError } from './api.js';
import { resizeImage } from './pipeline.js';
import { stripVideoMetadata } from './video-metadata.js';
import { openDialog, closeDialog, isMobileModalView, formatBytes, confirmDiscardChanges } from './ui.js';
import { toast } from './toast.js';
import { getAdminToken, handleUnauthorized } from './auth.js';

let currentMode: 'photo' | 'video' = 'photo';
let isUploading = false;
let selectedFile: File | null = null;
let selectedVideoFile: File | null = null;
let selectedPosterFile: File | null = null;
let activeVideoObjectUrl: string | null = null;
let activePhotoObjectUrl: string | null = null;
let activePreviewOverrideUrl: string | null = null;
let computedAspectRatio = 1.0;
let isDngNeedsPreview = false;

let processedPhotoBlob: Blob | null = null;
let processedThumbBlob: Blob | null = null;
let processedRawBlob: Blob | null = null;
let processedLbBlob: Blob | null = null;
let processedVideoBlob: Blob | null = null;
let processedPosterBlob: Blob | null = null;

function clearActiveVideoObjectUrl() {
  if (activeVideoObjectUrl) {
    URL.revokeObjectURL(activeVideoObjectUrl);
    activeVideoObjectUrl = null;
  }
}

function clearActivePhotoObjectUrl() {
  if (activePhotoObjectUrl) {
    URL.revokeObjectURL(activePhotoObjectUrl);
    activePhotoObjectUrl = null;
  }
}

function clearActivePreviewOverrideUrl() {
  if (activePreviewOverrideUrl) {
    URL.revokeObjectURL(activePreviewOverrideUrl);
    activePreviewOverrideUrl = null;
  }
}

function setInlineError(id: string, msg: string, zoneId?: string) {
  const el = document.getElementById(id);
  if (el) el.textContent = msg;
  if (zoneId) {
    document.getElementById(zoneId)?.classList.toggle('is-error', Boolean(msg));
  }
}

function setUploadingUI(uploading: boolean, pct?: number) {
  isUploading = uploading;
  const form = document.getElementById('cms-form') as HTMLFormElement | null;
  const submitBtn = document.getElementById('submit-btn') as HTMLButtonElement | null;
  const submitText = document.getElementById('submit-btn-text');
  const spinner = submitBtn?.querySelector('.btn-spinner') as HTMLElement | null;
  const progressBar = document.getElementById('upload-progress-bar');
  const progressFill = document.getElementById('upload-progress-fill');
  const closeX = document.getElementById('btn-x-upload-modal') as HTMLButtonElement | null;

  if (form) {
    form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement>('input, textarea, button').forEach((el) => {
      if (el === submitBtn) return;
      el.disabled = uploading;
    });
  }
  if (closeX) closeX.disabled = uploading;

  if (uploading) {
    if (submitBtn) submitBtn.disabled = true;
    if (spinner) spinner.hidden = false;
    if (submitText) submitText.textContent = typeof pct === 'number' && pct > 0 ? `uploading ${pct}%` : 'uploading';
    if (progressBar) progressBar.hidden = false;
    if (progressFill) progressFill.style.width = `${typeof pct === 'number' ? pct : 0}%`;
  } else {
    if (spinner) spinner.hidden = true;
    if (progressBar) progressBar.hidden = true;
    if (progressFill) progressFill.style.width = '0%';
    if (submitText) submitText.textContent = 'upload';
    checkFormState();
  }
}

function hasUnsavedUpload(): boolean {
  const title = (document.getElementById('title') as HTMLInputElement | null)?.value.trim() || '';
  const date = (document.getElementById('date') as HTMLInputElement | null)?.value.trim() || '';
  const location = (document.getElementById('location') as HTMLInputElement | null)?.value.trim() || '';
  const desc = (document.getElementById('desc') as HTMLTextAreaElement | null)?.value.trim() || '';
  const music = (document.getElementById('music') as HTMLInputElement | null)?.value.trim() || '';
  return Boolean(selectedFile || selectedVideoFile || selectedPosterFile || title || date || location || desc || music);
}

function updateReadyHint() {
  const hint = document.getElementById('upload-status-hint');
  if (!hint) return;
  if (currentMode === 'photo') {
    hint.textContent = selectedFile ? '1 file ready' : 'no file selected';
  } else {
    const count = (selectedVideoFile ? 1 : 0) + (selectedPosterFile ? 1 : 0);
    hint.textContent = count === 0 ? 'no files selected' : `${count} file${count > 1 ? 's' : ''} ready`;
  }
}

function checkFormState() {
  const submitBtn = document.getElementById('submit-btn') as HTMLButtonElement | null;
  if (!submitBtn) return;
  if (currentMode === 'photo') {
    submitBtn.disabled = !(selectedFile && processedPhotoBlob && processedThumbBlob);
  } else {
    submitBtn.disabled = !(selectedVideoFile && selectedPosterFile && processedVideoBlob && processedPosterBlob);
  }
  updateReadyHint();
}

export function resetFileSelection() {
  clearActiveVideoObjectUrl();
  clearActivePhotoObjectUrl();
  clearActivePreviewOverrideUrl();
  selectedFile = null;
  selectedVideoFile = null;
  selectedPosterFile = null;
  isDngNeedsPreview = false;
  processedPhotoBlob = null;
  processedThumbBlob = null;
  processedRawBlob = null;
  processedLbBlob = null;
  processedVideoBlob = null;
  processedPosterBlob = null;

  const dngBar = document.getElementById('dng-preview-bar');
  if (dngBar) dngBar.hidden = true;
  const dngHint = document.getElementById('dng-preview-hint');
  if (dngHint) dngHint.textContent = 'no browser preview — placeholder will be used';
  const dngInput = document.getElementById('file-input-dng-preview') as HTMLInputElement | null;
  if (dngInput) dngInput.value = '';

  const toggleStage = (emptyId: string, previewId: string, zoneId: string, hasFile: boolean) => {
    const emptyEl = document.getElementById(emptyId);
    const previewEl = document.getElementById(previewId);
    const zoneEl = document.getElementById(zoneId);
    if (emptyEl) emptyEl.hidden = hasFile;
    if (previewEl) previewEl.hidden = !hasFile;
    zoneEl?.classList.toggle('has-file', hasFile);
  };

  toggleStage('drop-empty-photo', 'preview-container-photo', 'drop-zone-photo', false);
  toggleStage('drop-empty-video', 'preview-container-video', 'drop-zone-video', false);
  toggleStage('drop-empty-poster', 'preview-container-poster', 'drop-zone-poster', false);

  (['image-preview-photo', 'video-preview', 'image-preview-poster'] as const).forEach((id) => {
    const el = document.getElementById(id) as HTMLImageElement | HTMLVideoElement | null;
    if (el) el.src = '';
  });

  (['file-input-photo', 'file-input-video', 'file-input-poster'] as const).forEach((id) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (el) el.value = '';
  });

  setInlineError('upload-photo-error', '', 'drop-zone-photo');
  setInlineError('upload-video-error', '', 'drop-zone-video');
  setInlineError('upload-poster-error', '', 'drop-zone-poster');
  setInlineError('upload-submit-error', '');
  (['upload-photo-filesize', 'upload-video-filesize'] as const).forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.textContent = '';
  });

  checkFormState();
}

async function buildDerivativesFromSource(source: HTMLImageElement | HTMLCanvasElement, errId = 'upload-photo-error'): Promise<boolean> {
  const w = source instanceof HTMLImageElement ? source.width : source.width;
  const h = source instanceof HTMLImageElement ? source.height : source.height;
  if (w > 0 && h > 0) {
    computedAspectRatio = parseFloat((w / h).toFixed(4));
  }
  processedPhotoBlob = await resizeImage(source, 2500, 0.75);
  processedRawBlob = await resizeImage(source, 4000, 0.95);
  processedLbBlob = await resizeImage(source, 1600, 0.8);
  processedThumbBlob = await resizeImage(source, 600, 0.75);

  if (!processedPhotoBlob || !processedThumbBlob || !processedRawBlob || !processedLbBlob) {
    setInlineError(errId, 'image compression failed');
    processedPhotoBlob = null;
    processedThumbBlob = null;
    checkFormState();
    return false;
  }

  setInlineError(errId, '');
  checkFormState();
  return true;
}

async function decodeImageUrl(imgSrc: string): Promise<HTMLImageElement> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('image decode failed'));
    img.src = imgSrc;
  });
  return img;
}

async function processPhotoFilePipeline(file: File, imgSrc: string) {
  const imgEl = document.getElementById('image-preview-photo') as HTMLImageElement | null;
  const dngBar = document.getElementById('dng-preview-bar');
  const dngHint = document.getElementById('dng-preview-hint');

  try {
    const img = await decodeImageUrl(imgSrc);
    if (selectedFile !== file) return;
    isDngNeedsPreview = false;
    if (dngBar) dngBar.hidden = true;
    await buildDerivativesFromSource(img);
    return;
  } catch {
    if (selectedFile !== file) return;
  }

  if (isDngFile(file)) {
    // Try extracting an embedded JPEG preview from the DNG container.
    const embedded = await extractEmbeddedJpegFromDng(file);
    if (selectedFile !== file) return;
    if (embedded) {
      clearActivePreviewOverrideUrl();
      const embUrl = URL.createObjectURL(embedded);
      activePreviewOverrideUrl = embUrl;
      try {
        const img = await decodeImageUrl(embUrl);
        if (selectedFile !== file) return;
        if (imgEl) imgEl.src = embUrl;
        isDngNeedsPreview = false;
        if (dngBar) dngBar.hidden = false;
        if (dngHint) dngHint.textContent = 'using embedded dng preview — original file kept untouched';
        await buildDerivativesFromSource(img);
        return;
      } catch {
        clearActivePreviewOverrideUrl();
      }
    }

    // No browser-decodable preview — use clean darkroom placeholder while letting user attach one.
    const placeholder = createDngPlaceholderCanvas(file.name);
    if (imgEl) imgEl.src = placeholder.toDataURL('image/webp', 0.85) || PLACEHOLDER_SRC;
    isDngNeedsPreview = true;
    if (dngBar) dngBar.hidden = false;
    if (dngHint) dngHint.textContent = 'no browser preview — placeholder will be used';
    await buildDerivativesFromSource(placeholder);
    return;
  }

  setInlineError('upload-photo-error', 'failed to decode image file');
  processedPhotoBlob = null;
  processedThumbBlob = null;
  checkFormState();
}

async function processImagePipeline(imgSrc: string) {
  try {
    const img = await decodeImageUrl(imgSrc);
    await buildDerivativesFromSource(img);
  } catch {
    setInlineError('upload-photo-error', 'failed to decode image file');
  }
}

async function processVideoPipeline(videoFile: File, objectUrl: string) {
  processedVideoBlob = null;
  checkFormState();

  const videoEl = document.createElement('video');
  videoEl.preload = 'metadata';
  try {
    await new Promise<void>((resolve, reject) => {
      videoEl.onloadedmetadata = () => resolve();
      videoEl.onerror = () => reject(new Error('video metadata failed'));
      videoEl.src = objectUrl;
    });
    if (selectedVideoFile !== videoFile) return;
    if (videoEl.videoWidth && videoEl.videoHeight) {
      computedAspectRatio = parseFloat((videoEl.videoWidth / videoEl.videoHeight).toFixed(4));
    }
  } catch {
    if (selectedVideoFile !== videoFile) return;
    processedVideoBlob = null;
    setInlineError('upload-video-error', 'unsupported or unreadable video file', 'drop-zone-video');
    checkFormState();
    return;
  }

  try {
    const cleaned = await stripVideoMetadata(videoFile);
    if (selectedVideoFile !== videoFile) return;
    processedVideoBlob = cleaned;
    setInlineError('upload-video-error', '', 'drop-zone-video');
  } catch {
    if (selectedVideoFile !== videoFile) return;
    processedVideoBlob = null;
    setInlineError('upload-video-error', 'failed to strip video metadata. upload blocked.', 'drop-zone-video');
  }
  checkFormState();
}

async function processPosterPipeline(imgSrc: string) {
  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('poster decode failed'));
      img.src = imgSrc;
    });
    processedPosterBlob = await resizeImage(img, 1200, 0.8);
    if (!processedPosterBlob) {
      setInlineError('upload-poster-error', 'poster compression failed');
    } else {
      setInlineError('upload-poster-error', '');
    }
  } catch {
    processedPosterBlob = null;
    setInlineError('upload-poster-error', 'failed to decode poster image');
  }
  checkFormState();
}

export function initUploader(options: {
  onUploadSuccess: () => void | Promise<void>;
  onViewUploaded?: (type: 'photo' | 'video', id: string | number) => void;
}) {
  const openBtn = document.getElementById('btn-open-upload-modal');
  const closeBtn = document.getElementById('btn-close-upload-modal');
  const closeXBtn = document.getElementById('btn-x-upload-modal');
  const uploadDialog = document.getElementById('upload-dialog') as HTMLDialogElement | null;
  const form = document.getElementById('cms-form') as HTMLFormElement | null;
  const tabPhotoBtn = document.getElementById('tab-photo');
  const tabVideoBtn = document.getElementById('tab-video');
  const modeSwitch = document.querySelector('#upload-dialog .mode-switch');
  const catSegmented = document.querySelector('#upload-dialog .cat-segmented');
  const dropZonePhoto = document.getElementById('drop-zone-photo');
  const dropZoneVideoGrid = document.getElementById('drop-zone-video-grid');

  const catPhRadio = document.getElementById('upload-cat-photographs') as HTMLInputElement | null;
  const catFiRadio = document.getElementById('upload-cat-figures') as HTMLInputElement | null;
  const heroInput = document.getElementById('hero-slide') as HTMLInputElement | null;

  function syncCatPill() {
    catSegmented?.classList.toggle('is-second', Boolean(catFiRadio?.checked));
  }

  function syncControls(category: string, heroChecked: boolean) {
    const isFi = category === 'figures';
    if (catPhRadio) catPhRadio.checked = !isFi;
    if (catFiRadio) catFiRadio.checked = isFi;
    if (heroInput) heroInput.checked = heroChecked;
    syncCatPill();
  }

  catPhRadio?.addEventListener('change', syncCatPill);
  catFiRadio?.addEventListener('change', syncCatPill);

  function switchMode(mode: 'photo' | 'video') {
    currentMode = mode;
    const isPhoto = mode === 'photo';
    tabPhotoBtn?.classList.toggle('active', isPhoto);
    tabPhotoBtn?.setAttribute('aria-pressed', isPhoto ? 'true' : 'false');
    tabVideoBtn?.classList.toggle('active', !isPhoto);
    tabVideoBtn?.setAttribute('aria-pressed', !isPhoto ? 'true' : 'false');
    modeSwitch?.classList.toggle('is-second', !isPhoto);

    const wrapPhoto = document.getElementById('drop-wrap-photo');
    if (wrapPhoto) wrapPhoto.hidden = !isPhoto;
    if (dropZonePhoto) dropZonePhoto.hidden = !isPhoto;
    if (dropZoneVideoGrid) dropZoneVideoGrid.hidden = isPhoto;

    document.querySelectorAll<HTMLElement>('.photo-only').forEach((el) => {
      el.hidden = !isPhoto;
    });
    document.querySelectorAll<HTMLElement>('.video-only').forEach((el) => {
      el.hidden = isPhoto;
    });

    checkFormState();
  }

  function clearSingleFile(kind: 'photo' | 'video' | 'poster') {
    if (kind === 'photo') {
      clearActivePhotoObjectUrl();
      clearActivePreviewOverrideUrl();
      selectedFile = null;
      isDngNeedsPreview = false;
      processedPhotoBlob = null;
      processedThumbBlob = null;
      processedRawBlob = null;
      processedLbBlob = null;
      const dngBar = document.getElementById('dng-preview-bar');
      if (dngBar) dngBar.hidden = true;
      const dngInput = document.getElementById('file-input-dng-preview') as HTMLInputElement | null;
      if (dngInput) dngInput.value = '';
      (document.getElementById('image-preview-photo') as HTMLImageElement | null)?.setAttribute('src', '');
      const inp = document.getElementById('file-input-photo') as HTMLInputElement | null;
      if (inp) inp.value = '';
      const sz = document.getElementById('upload-photo-filesize');
      if (sz) sz.textContent = '';
      document.getElementById('drop-empty-photo')!.hidden = false;
      document.getElementById('preview-container-photo')!.hidden = true;
      dropZonePhoto?.classList.remove('has-file');
      setInlineError('upload-photo-error', '', 'drop-zone-photo');
    } else if (kind === 'video') {
      clearActiveVideoObjectUrl();
      selectedVideoFile = null;
      processedVideoBlob = null;
      const vid = document.getElementById('video-preview') as HTMLVideoElement | null;
      if (vid) vid.src = '';
      const inp = document.getElementById('file-input-video') as HTMLInputElement | null;
      if (inp) inp.value = '';
      const sz = document.getElementById('upload-video-filesize');
      if (sz) sz.textContent = '';
      document.getElementById('drop-empty-video')!.hidden = false;
      document.getElementById('preview-container-video')!.hidden = true;
      document.getElementById('drop-zone-video')?.classList.remove('has-file');
      setInlineError('upload-video-error', '', 'drop-zone-video');
    } else {
      selectedPosterFile = null;
      processedPosterBlob = null;
      (document.getElementById('image-preview-poster') as HTMLImageElement | null)?.setAttribute('src', '');
      const inp = document.getElementById('file-input-poster') as HTMLInputElement | null;
      if (inp) inp.value = '';
      document.getElementById('drop-empty-poster')!.hidden = false;
      document.getElementById('preview-container-poster')!.hidden = true;
      document.getElementById('drop-zone-poster')?.classList.remove('has-file');
      setInlineError('upload-poster-error', '', 'drop-zone-poster');
    }
    checkFormState();
  }

  function handleFile(file: File, kind: 'photo' | 'video' | 'poster') {
    if (kind === 'video') {
      if (!file.type.startsWith('video/')) {
        setInlineError('upload-video-error', "that file type isn't supported. use mp4, webm or mov.", 'drop-zone-video');
        return;
      }
      if (file.size > MAX_VIDEO_BYTES) {
        setInlineError('upload-video-error', `that file is too large. the limit is ${MAX_VIDEO_BYTES / 1024 / 1024} mb.`, 'drop-zone-video');
        return;
      }
      selectedVideoFile = file;
      clearActiveVideoObjectUrl();
      const url = URL.createObjectURL(file);
      activeVideoObjectUrl = url;

      const videoPreview = document.getElementById('video-preview') as HTMLVideoElement | null;
      const nameEl = document.getElementById('upload-video-filename');
      const sizeEl = document.getElementById('upload-video-filesize');
      if (videoPreview) videoPreview.src = url;
      if (nameEl) nameEl.textContent = file.name;
      if (sizeEl) sizeEl.textContent = formatBytes(file.size);

      const emptyEl = document.getElementById('drop-empty-video');
      const prevEl = document.getElementById('preview-container-video');
      if (emptyEl) emptyEl.hidden = true;
      if (prevEl) prevEl.hidden = false;
      document.getElementById('drop-zone-video')?.classList.add('has-file');
      setInlineError('upload-video-error', '', 'drop-zone-video');

      processVideoPipeline(file, url);
      return;
    }

    const isPhoto = kind === 'photo';
    const errId = isPhoto ? 'upload-photo-error' : 'upload-poster-error';
    const zoneId = isPhoto ? 'drop-zone-photo' : 'drop-zone-poster';
    const dngAllowed = isPhoto && isDngFile(file);
    if (!file.type.startsWith('image/') && !dngAllowed) {
      setInlineError(
        errId,
        isPhoto ? "that file type isn't supported. use jpeg, png, webp or dng." : "that file type isn't supported. use jpeg, png or webp.",
        zoneId
      );
      return;
    }
    if (file.size > MAX_ORIGINAL_BYTES) {
      setInlineError(errId, `that file is too large. the limit is ${MAX_ORIGINAL_BYTES / 1024 / 1024} mb.`, zoneId);
      return;
    }

    if (isPhoto) {
      clearActivePhotoObjectUrl();
      clearActivePreviewOverrideUrl();
      selectedFile = file;
      const objUrl = URL.createObjectURL(file);
      activePhotoObjectUrl = objUrl;

      const imgEl = document.getElementById('image-preview-photo') as HTMLImageElement | null;
      const nameEl = document.getElementById('upload-photo-filename');
      const sizeEl = document.getElementById('upload-photo-filesize');
      if (imgEl) imgEl.src = objUrl;
      if (nameEl) nameEl.textContent = file.name;
      if (sizeEl) sizeEl.textContent = formatBytes(file.size);
      const emptyEl = document.getElementById('drop-empty-photo');
      const prevEl = document.getElementById('preview-container-photo');
      if (emptyEl) emptyEl.hidden = true;
      if (prevEl) prevEl.hidden = false;
      dropZonePhoto?.classList.add('has-file');
      setInlineError(errId, '', zoneId);
      processPhotoFilePipeline(file, objUrl);
    } else {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const src = ev.target?.result as string;
        if (!src) return;
        selectedPosterFile = file;
        const imgEl = document.getElementById('image-preview-poster') as HTMLImageElement | null;
        const nameEl = document.getElementById('upload-poster-filename');
        if (imgEl) imgEl.src = src;
        if (nameEl) nameEl.textContent = file.name;
        const emptyEl = document.getElementById('drop-empty-poster');
        const prevEl = document.getElementById('preview-container-poster');
        if (emptyEl) emptyEl.hidden = true;
        if (prevEl) prevEl.hidden = false;
        document.getElementById('drop-zone-poster')?.classList.add('has-file');
        setInlineError(errId, '', zoneId);
        processPosterPipeline(src);
      };
      reader.readAsDataURL(file);
    }
  }

  function setupDropZone(zoneId: string, inputId: string, replaceBtnId: string, clearBtnId: string, kind: 'photo' | 'video' | 'poster') {
    const zone = document.getElementById(zoneId);
    const input = document.getElementById(inputId) as HTMLInputElement | null;
    const replaceBtn = document.getElementById(replaceBtnId);
    const clearBtn = document.getElementById(clearBtnId);

    zone?.addEventListener('click', (e) => {
      if (isUploading || (e.target as HTMLElement).closest('button')) return;
      input?.click();
    });

    replaceBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!isUploading) input?.click();
    });

    clearBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!isUploading) clearSingleFile(kind);
    });

    zone?.addEventListener('dragover', (e: DragEvent) => {
      e.preventDefault();
      if (!isUploading) zone.classList.add('dragover');
    });

    zone?.addEventListener('dragleave', () => {
      zone.classList.remove('dragover');
    });

    zone?.addEventListener('drop', (e: DragEvent) => {
      e.preventDefault();
      zone.classList.remove('dragover');
      if (isUploading) return;
      const file = e.dataTransfer?.files?.[0];
      if (file) handleFile(file, kind);
    });

    input?.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) handleFile(file, kind);
    });
  }

  setupDropZone('drop-zone-photo', 'file-input-photo', 'remove-btn-photo', 'clear-btn-photo', 'photo');
  setupDropZone('drop-zone-video', 'file-input-video', 'remove-btn-video', 'clear-btn-video', 'video');
  setupDropZone('drop-zone-poster', 'file-input-poster', 'remove-btn-poster', 'clear-btn-poster', 'poster');

  const dngPreviewBtn = document.getElementById('btn-dng-preview');
  const dngPreviewInput = document.getElementById('file-input-dng-preview') as HTMLInputElement | null;
  dngPreviewBtn?.addEventListener('click', () => {
    if (!isUploading) dngPreviewInput?.click();
  });
  dngPreviewInput?.addEventListener('change', async () => {
    const previewFile = dngPreviewInput.files?.[0];
    if (!previewFile || !selectedFile) return;
    if (!previewFile.type.startsWith('image/')) {
      setInlineError('upload-photo-error', 'preview must be jpeg, png or webp');
      return;
    }
    clearActivePreviewOverrideUrl();
    const url = URL.createObjectURL(previewFile);
    activePreviewOverrideUrl = url;
    const imgEl = document.getElementById('image-preview-photo') as HTMLImageElement | null;
    if (imgEl) imgEl.src = url;
    const dngHint = document.getElementById('dng-preview-hint');
    if (dngHint) dngHint.textContent = `custom preview: ${previewFile.name}`;
    isDngNeedsPreview = false;
    await processImagePipeline(url);
  });

  tabPhotoBtn?.addEventListener('click', () => { if (!isUploading) switchMode('photo'); });
  tabVideoBtn?.addEventListener('click', () => { if (!isUploading) switchMode('video'); });

  const requestCloseUpload = async () => {
    if (isUploading) return;
    if (isMobileModalView() && hasUnsavedUpload()) {
      const discard = await confirmDiscardChanges();
      if (!discard) return;
    }
    closeDialog('upload-dialog');
    form?.reset();
    resetFileSelection();
    syncControls('', false);
  };

  openBtn?.addEventListener('click', () => {
    form?.reset();
    resetFileSelection();
    syncControls('', false);
    switchMode('photo');
    openDialog('upload-dialog');
  });

  closeBtn?.addEventListener('click', requestCloseUpload);
  closeXBtn?.addEventListener('click', requestCloseUpload);

  uploadDialog?.addEventListener('cancel', (e) => {
    if (isUploading) {
      e.preventDefault();
      return;
    }
    if (isMobileModalView() && hasUnsavedUpload()) {
      e.preventDefault();
      requestCloseUpload();
    }
  });

  form?.addEventListener('submit', async (e: Event) => {
    e.preventDefault();
    if (isUploading) return;

    if (currentMode === 'photo' && (!processedPhotoBlob || !processedThumbBlob)) return;
    if (currentMode === 'video' && (!processedVideoBlob || !processedPosterBlob)) return;

    const mode = currentMode;
    const originalFileSnapshot = mode === 'photo' ? selectedFile : null;
    const titleVal = ((document.getElementById('title') as HTMLInputElement | null)?.value || '').trim();
    const displayTitle = titleVal || 'untitled';
    const dateVal = (document.getElementById('date') as HTMLInputElement | null)?.value || '';
    const locVal = (document.getElementById('location') as HTMLInputElement | null)?.value || '';
    const descVal = (document.getElementById('desc') as HTMLTextAreaElement | null)?.value || '';
    const catVal = catFiRadio?.checked ? 'figures' : '';
    const heroChecked = !!heroInput?.checked;
    const musicVal = (document.getElementById('music') as HTMLInputElement | null)?.value || '';

    const formData = new FormData();
    formData.append('title', titleVal);
    formData.append('date', dateVal);
    formData.append('location', locVal);
    formData.append('desc', plaintextToHtml(descVal));
    formData.append('aspectRatio', String(computedAspectRatio));

    if (mode === 'photo') {
      if (processedPhotoBlob) formData.append('photo', processedPhotoBlob);
      if (processedThumbBlob) formData.append('thumb', processedThumbBlob);
      if (processedRawBlob) formData.append('raw', processedRawBlob, 'raw.webp');
      if (processedLbBlob) formData.append('lb', processedLbBlob, 'lb.webp');
      formData.append('category', catVal);
      formData.append('heroSlide', String(heroChecked));
    } else {
      if (processedVideoBlob) formData.append('video', processedVideoBlob);
      if (processedPosterBlob) formData.append('poster', processedPosterBlob);
      formData.append('music', musicVal);
    }

    const toastKey = `upload-${Date.now()}`;

    const performUpload = async (onProgress: (pct: number) => void) => {
      const token = getAdminToken();
      let pendingOriginalKey: string | null = null;

      try {
        if (mode === 'photo' && originalFileSnapshot) {
          const meta = await uploadOriginalMultipart(originalFileSnapshot, token, (pct) => {
            onProgress(Math.round(pct * 0.75));
          });
          pendingOriginalKey = meta.originalKey;
          formData.set('originalKey', meta.originalKey);
          formData.set('originalFilename', meta.originalFilename);
          formData.set('originalMime', meta.originalMime);
          formData.set('originalSize', String(meta.originalSize));
        }

        const res = await uploadArchiveItem(mode, formData, token, (pct) => {
          const base = originalFileSnapshot && mode === 'photo' ? 75 : 0;
          const span = 100 - base;
          onProgress(base + Math.round((pct * span) / 100));
        });

        if (!res.ok || !res.data?.success) {
          if (pendingOriginalKey) {
            await cleanupPendingOriginal(pendingOriginalKey, token);
          }
        }
        return res;
      } catch (err) {
        if (pendingOriginalKey) {
          await cleanupPendingOriginal(pendingOriginalKey, token);
        }
        throw err;
      }
    };

    if (isMobileModalView()) {
      setInlineError('upload-submit-error', '');
      setUploadingUI(true, 0);
      try {
        const res = await performUpload((pct) => setUploadingUI(true, pct));
        if (handleUnauthorized(res)) {
          setUploadingUI(false);
          return;
        }
        if (res.ok && res.data?.success) {
          setUploadingUI(false);
          closeDialog('upload-dialog');
          form.reset();
          resetFileSelection();
          syncControls('', false);
          await options.onUploadSuccess();
          toast({
            key: toastKey,
            type: 'success',
            title: 'uploaded'
          });
        } else {
          setUploadingUI(false);
          setInlineError('upload-submit-error', 'upload failed. check your connection and try again.');
          const submitText = document.getElementById('submit-btn-text');
          if (submitText) submitText.textContent = 'try again';
        }
      } catch (err) {
        setUploadingUI(false);
        if (err instanceof ApiHttpError && handleUnauthorized({ status: err.status })) return;
        setInlineError('upload-submit-error', 'upload failed. check your connection and try again.');
        const submitText = document.getElementById('submit-btn-text');
        if (submitText) submitText.textContent = 'try again';
      }
      return;
    }

    closeDialog('upload-dialog');
    form.reset();
    resetFileSelection();
    syncControls('', false);

    const runUpload = async () => {
      toast({
        key: toastKey,
        type: 'progress',
        title: 'uploading',
        name: displayTitle,
        pct: 0
      });

      try {
        const res = await performUpload((pct) => {
          toast({
            key: toastKey,
            type: 'progress',
            title: 'uploading',
            name: displayTitle,
            pct
          });
        });

        if (handleUnauthorized(res)) return;

        if (res.ok && res.data?.success) {
          await options.onUploadSuccess();
          const uploadedId = res.data.id ?? res.data.photo?.id ?? res.data.video?.id;
          toast({
            key: toastKey,
            type: 'success',
            title: 'uploaded',
            name: displayTitle,
            message: ' is in your archive',
            action: uploadedId !== undefined && options.onViewUploaded
              ? { label: 'view', onClick: () => options.onViewUploaded!(mode, uploadedId) }
              : undefined
          });
        } else {
          toast({
            key: toastKey,
            type: 'error',
            title: 'upload failed',
            message: res.data?.error || 'the connection dropped before it finished',
            action: { label: 'retry', onClick: runUpload }
          });
        }
      } catch (err) {
        if (err instanceof ApiHttpError && handleUnauthorized({ status: err.status })) return;
        toast({
          key: toastKey,
          type: 'error',
          title: 'upload failed',
          message: err instanceof Error ? err.message : 'the connection dropped before it finished',
          action: { label: 'retry', onClick: runUpload }
        });
      }
    };

    runUpload();
  });
}
