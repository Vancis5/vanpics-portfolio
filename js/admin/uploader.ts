import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, plaintextToHtml } from './utils.js';
import { uploadArchiveItem } from './api.js';
import { resizeImage } from './pipeline.js';
import { openDialog, closeDialog, setSwitchState } from './ui.js';
import { toast } from './toast.js';
import { getAdminToken, handleUnauthorized } from './auth.js';

let currentMode: 'photo' | 'video' = 'photo';
let selectedFile: File | null = null;
let selectedVideoFile: File | null = null;
let selectedPosterFile: File | null = null;
let activeVideoObjectUrl: string | null = null;
let computedAspectRatio = 1.0;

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

function setInlineError(id: string, msg: string) {
  const el = document.getElementById(id);
  if (el) el.textContent = msg;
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
  selectedFile = null;
  selectedVideoFile = null;
  selectedPosterFile = null;
  processedPhotoBlob = null;
  processedThumbBlob = null;
  processedRawBlob = null;
  processedLbBlob = null;
  processedVideoBlob = null;
  processedPosterBlob = null;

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

  setInlineError('upload-photo-error', '');
  setInlineError('upload-video-error', '');
  setInlineError('upload-poster-error', '');

  checkFormState();
}

async function processImagePipeline(imgSrc: string) {
  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('image decode failed'));
      img.src = imgSrc;
    });
  } catch {
    setInlineError('upload-photo-error', 'failed to decode image file');
    return;
  }

  computedAspectRatio = parseFloat((img.width / img.height).toFixed(4));
  processedPhotoBlob = await resizeImage(img, 2500, 0.75);
  processedRawBlob = await resizeImage(img, 4000, 0.95);
  processedLbBlob = await resizeImage(img, 1600, 0.8);
  processedThumbBlob = await resizeImage(img, 600, 0.75);

  if (!processedPhotoBlob || !processedThumbBlob || !processedRawBlob || !processedLbBlob) {
    setInlineError('upload-photo-error', 'image compression failed');
    processedPhotoBlob = null;
    processedThumbBlob = null;
    checkFormState();
    return;
  }

  setInlineError('upload-photo-error', '');
  checkFormState();
}

async function processVideoPipeline(videoFile: File, objectUrl: string) {
  const videoEl = document.createElement('video');
  videoEl.preload = 'metadata';
  try {
    await new Promise<void>((resolve, reject) => {
      videoEl.onloadedmetadata = () => resolve();
      videoEl.onerror = () => reject(new Error('video metadata failed'));
      videoEl.src = objectUrl;
    });
    if (videoEl.videoWidth && videoEl.videoHeight) {
      computedAspectRatio = parseFloat((videoEl.videoWidth / videoEl.videoHeight).toFixed(4));
    }
    processedVideoBlob = videoFile;
    setInlineError('upload-video-error', '');
  } catch {
    processedVideoBlob = null;
    setInlineError('upload-video-error', 'unsupported or unreadable video file');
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
  const form = document.getElementById('cms-form') as HTMLFormElement | null;
  const tabPhotoBtn = document.getElementById('tab-photo');
  const tabVideoBtn = document.getElementById('tab-video');
  const dropZonePhoto = document.getElementById('drop-zone-photo');
  const dropZoneVideoGrid = document.getElementById('drop-zone-video-grid');

  const catSwitch = document.getElementById('upload-cat-switch');
  const catInput = document.getElementById('category') as HTMLInputElement | null;
  const catPhLbl = document.getElementById('upload-cat-ph-lbl');
  const catFiLbl = document.getElementById('upload-cat-fi-lbl');

  const heroSwitch = document.getElementById('upload-hero-switch');
  const heroInput = document.getElementById('hero-slide') as HTMLInputElement | null;

  function syncSwitches(category: string, heroChecked: boolean) {
    const isFi = category === 'figures';
    if (catInput) catInput.value = isFi ? 'figures' : '';
    setSwitchState(catSwitch, isFi);
    catPhLbl?.classList.toggle('active', !isFi);
    catFiLbl?.classList.toggle('active', isFi);

    if (heroInput) heroInput.checked = heroChecked;
    setSwitchState(heroSwitch, heroChecked);
  }

  catSwitch?.addEventListener('click', () => {
    const nextFi = catInput?.value !== 'figures';
    syncSwitches(nextFi ? 'figures' : '', !!heroInput?.checked);
  });

  heroSwitch?.addEventListener('click', () => {
    syncSwitches(catInput?.value || '', !heroInput?.checked);
  });

  function switchMode(mode: 'photo' | 'video') {
    currentMode = mode;
    const isPhoto = mode === 'photo';
    tabPhotoBtn?.classList.toggle('active', isPhoto);
    tabPhotoBtn?.setAttribute('aria-pressed', isPhoto ? 'true' : 'false');
    tabVideoBtn?.classList.toggle('active', !isPhoto);
    tabVideoBtn?.setAttribute('aria-pressed', !isPhoto ? 'true' : 'false');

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

  function handleFile(file: File, kind: 'photo' | 'video' | 'poster') {
    if (kind === 'video') {
      if (!file.type.startsWith('video/')) {
        setInlineError('upload-video-error', 'file must be mp4, webm, or mov');
        return;
      }
      if (file.size > MAX_VIDEO_BYTES) {
        setInlineError('upload-video-error', `video exceeds ${MAX_VIDEO_BYTES / 1024 / 1024}mb limit`);
        return;
      }
      selectedVideoFile = file;
      clearActiveVideoObjectUrl();
      const url = URL.createObjectURL(file);
      activeVideoObjectUrl = url;

      const videoPreview = document.getElementById('video-preview') as HTMLVideoElement | null;
      const nameEl = document.getElementById('upload-video-filename');
      if (videoPreview) videoPreview.src = url;
      if (nameEl) nameEl.textContent = file.name;

      const emptyEl = document.getElementById('drop-empty-video');
      const prevEl = document.getElementById('preview-container-video');
      if (emptyEl) emptyEl.hidden = true;
      if (prevEl) prevEl.hidden = false;
      document.getElementById('drop-zone-video')?.classList.add('has-file');

      processVideoPipeline(file, url);
      return;
    }

    const isPhoto = kind === 'photo';
    const errId = isPhoto ? 'upload-photo-error' : 'upload-poster-error';
    if (!file.type.startsWith('image/')) {
      setInlineError(errId, 'file must be jpeg, png, or webp');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setInlineError(errId, `image exceeds ${MAX_IMAGE_BYTES / 1024 / 1024}mb limit`);
      return;
    }

    const reader = new FileReader();
    reader.onload = (ev) => {
      const src = ev.target?.result as string;
      if (!src) return;
      if (isPhoto) {
        selectedFile = file;
        const imgEl = document.getElementById('image-preview-photo') as HTMLImageElement | null;
        const nameEl = document.getElementById('upload-photo-filename');
        if (imgEl) imgEl.src = src;
        if (nameEl) nameEl.textContent = file.name;
        const emptyEl = document.getElementById('drop-empty-photo');
        const prevEl = document.getElementById('preview-container-photo');
        if (emptyEl) emptyEl.hidden = true;
        if (prevEl) prevEl.hidden = false;
        dropZonePhoto?.classList.add('has-file');
        processImagePipeline(src);
      } else {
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
        processPosterPipeline(src);
      }
    };
    reader.readAsDataURL(file);
  }

  function setupDropZone(zoneId: string, inputId: string, replaceBtnId: string, kind: 'photo' | 'video' | 'poster') {
    const zone = document.getElementById(zoneId);
    const input = document.getElementById(inputId) as HTMLInputElement | null;
    const replaceBtn = document.getElementById(replaceBtnId);

    zone?.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      input?.click();
    });

    replaceBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      input?.click();
    });

    zone?.addEventListener('dragover', (e: DragEvent) => {
      e.preventDefault();
      zone.classList.add('dragover');
    });

    zone?.addEventListener('dragleave', () => {
      zone.classList.remove('dragover');
    });

    zone?.addEventListener('drop', (e: DragEvent) => {
      e.preventDefault();
      zone.classList.remove('dragover');
      const file = e.dataTransfer?.files?.[0];
      if (file) handleFile(file, kind);
    });

    input?.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) handleFile(file, kind);
    });
  }

  setupDropZone('drop-zone-photo', 'file-input-photo', 'remove-btn-photo', 'photo');
  setupDropZone('drop-zone-video', 'file-input-video', 'remove-btn-video', 'video');
  setupDropZone('drop-zone-poster', 'file-input-poster', 'remove-btn-poster', 'poster');

  tabPhotoBtn?.addEventListener('click', () => switchMode('photo'));
  tabVideoBtn?.addEventListener('click', () => switchMode('video'));

  openBtn?.addEventListener('click', () => {
    form?.reset();
    resetFileSelection();
    syncSwitches('', false);
    switchMode('photo');
    openDialog('upload-dialog');
  });

  closeBtn?.addEventListener('click', () => {
    closeDialog('upload-dialog');
    form?.reset();
    resetFileSelection();
  });

  form?.addEventListener('submit', async (e: Event) => {
    e.preventDefault();

    if (currentMode === 'photo' && (!processedPhotoBlob || !processedThumbBlob)) return;
    if (currentMode === 'video' && (!processedVideoBlob || !processedPosterBlob)) return;

    const mode = currentMode;
    const titleVal = ((document.getElementById('title') as HTMLInputElement | null)?.value || '').trim();
    const displayTitle = titleVal || 'untitled';
    const dateVal = (document.getElementById('date') as HTMLInputElement | null)?.value || '';
    const locVal = (document.getElementById('location') as HTMLInputElement | null)?.value || '';
    const descVal = (document.getElementById('desc') as HTMLTextAreaElement | null)?.value || '';
    const catVal = catInput?.value || '';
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
    closeDialog('upload-dialog');
    form.reset();
    resetFileSelection();
    syncSwitches('', false);

    const runUpload = async () => {
      const token = getAdminToken();
      toast({
        key: toastKey,
        type: 'progress',
        title: 'uploading',
        name: displayTitle,
        pct: 0
      });

      try {
        const res = await uploadArchiveItem(mode, formData, token, (pct) => {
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
      } catch {
        toast({
          key: toastKey,
          type: 'error',
          title: 'upload failed',
          message: 'the connection dropped before it finished',
          action: { label: 'retry', onClick: runUpload }
        });
      }
    };

    runUpload();
  });
}
