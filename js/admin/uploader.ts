import {
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  plaintextToHtml
} from './utils.js';
import { uploadArchiveItem } from './api.js';
import { resizeImage, runPhotoPipeline, isImageFile, isVideoFile } from './pipeline.js';
import { getDocEl, showToast, openModal, closeModal, setupDialog } from './ui.js';
import { getAdminToken, handleUnauthorized } from './auth.js';

let currentMode: 'photo' | 'video' = 'photo';

let selectedFile: File | null = null;
let selectedVideoFile: File | null = null;
let selectedPosterFile: File | null = null;

let activePhotoObjectUrl: string | null = null;
let activeVideoObjectUrl: string | null = null;
let activePosterObjectUrl: string | null = null;

let photoRunId = 0;
let videoRunId = 0;
let posterRunId = 0;

let computedAspectRatio = 1.0;

let processedPhotoBlob: Blob | null = null;
let processedThumbBlob: Blob | null = null;
let processedRawBlob: Blob | null = null;
let processedLbBlob: Blob | null = null;
let processedVideoBlob: Blob | null = null;
let processedPosterBlob: Blob | null = null;

function revokeUrl(ref: string | null): null {
  if (ref) URL.revokeObjectURL(ref);
  return null;
}

function setStepState(step: string, state: 'active' | 'success' | 'failed') {
  const el = document.getElementById(`step-${step}`);
  if (el) {
    el.className = `pipeline-step ${state}`;
  }
}

function renderIdlePipeline(pipelineStatus: HTMLElement | null) {
  if (pipelineStatus) {
    pipelineStatus.innerHTML = '<div class="pipeline-idle-msg">awaiting file upload...</div>';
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
}

export function resetFileSelection() {
  photoRunId++;
  videoRunId++;
  posterRunId++;

  activePhotoObjectUrl = revokeUrl(activePhotoObjectUrl);
  activeVideoObjectUrl = revokeUrl(activeVideoObjectUrl);
  activePosterObjectUrl = revokeUrl(activePosterObjectUrl);

  selectedFile = null;
  selectedVideoFile = null;
  selectedPosterFile = null;

  processedPhotoBlob = null;
  processedThumbBlob = null;
  processedRawBlob = null;
  processedLbBlob = null;
  processedVideoBlob = null;
  processedPosterBlob = null;

  const imgPreviewPhoto = document.getElementById('image-preview-photo') as HTMLImageElement | null;
  const videoPreview = document.getElementById('video-preview') as HTMLVideoElement | null;
  const imgPreviewPoster = document.getElementById('image-preview-poster') as HTMLImageElement | null;

  const previewContainerPhoto = document.getElementById('preview-container-photo');
  const previewContainerVideo = document.getElementById('preview-container-video');
  const previewContainerPoster = document.getElementById('preview-container-poster');

  const pipelineStatus = document.getElementById('pipeline-status');

  const fileInputPhoto = document.getElementById('file-input-photo') as HTMLInputElement | null;
  const fileInputVideo = document.getElementById('file-input-video') as HTMLInputElement | null;
  const fileInputPoster = document.getElementById('file-input-poster') as HTMLInputElement | null;

  if (imgPreviewPhoto) imgPreviewPhoto.removeAttribute('src');
  if (videoPreview) {
    videoPreview.pause();
    videoPreview.removeAttribute('src');
    videoPreview.load();
  }
  if (imgPreviewPoster) imgPreviewPoster.removeAttribute('src');

  if (previewContainerPhoto) previewContainerPhoto.style.display = 'none';
  if (previewContainerVideo) previewContainerVideo.style.display = 'none';
  if (previewContainerPoster) previewContainerPoster.style.display = 'none';

  renderIdlePipeline(pipelineStatus);

  if (fileInputPhoto) fileInputPhoto.value = '';
  if (fileInputVideo) fileInputVideo.value = '';
  if (fileInputPoster) fileInputPoster.value = '';

  checkFormState();
}

function resetSpecificFile(
  type: string,
  input: HTMLInputElement | null,
  previewContainer: HTMLElement | null,
  previewEl: HTMLElement | HTMLImageElement | HTMLVideoElement | null
) {
  if (input) input.value = '';
  if (previewContainer) previewContainer.style.display = 'none';
  if (type === 'video') {
    videoRunId++;
    activeVideoObjectUrl = revokeUrl(activeVideoObjectUrl);
    if (previewEl instanceof HTMLVideoElement) {
      previewEl.pause();
      previewEl.removeAttribute('src');
      previewEl.load();
    }
    selectedVideoFile = null;
    processedVideoBlob = null;
  } else if (type === 'poster') {
    posterRunId++;
    activePosterObjectUrl = revokeUrl(activePosterObjectUrl);
    if (previewEl) previewEl.removeAttribute('src');
    selectedPosterFile = null;
    processedPosterBlob = null;
  } else {
    photoRunId++;
    activePhotoObjectUrl = revokeUrl(activePhotoObjectUrl);
    if (previewEl) previewEl.removeAttribute('src');
    selectedFile = null;
    processedPhotoBlob = null;
    processedThumbBlob = null;
    processedRawBlob = null;
    processedLbBlob = null;
  }
  checkFormState();
  if (!selectedFile && !selectedVideoFile && !selectedPosterFile) {
    renderIdlePipeline(document.getElementById('pipeline-status'));
  }
}

async function processVideoPipeline(videoFile: File, objectUrl: string) {
  const runId = ++videoRunId;
  const pipelineStatus = document.getElementById('pipeline-status');
  if (!pipelineStatus) return;

  const existingPosterStep = document.getElementById('step-poster-compress')?.outerHTML || '';
  pipelineStatus.innerHTML = `
    <div class="pipeline-step" id="step-dimensions">checking dimensions &amp; aspect ratio</div>
    <div class="pipeline-step" id="step-video-check">verifying video format</div>
    ${existingPosterStep}
  `;

  setStepState('dimensions', 'active');

  const videoEl = document.createElement('video');
  videoEl.preload = 'metadata';
  videoEl.muted = true;
  videoEl.playsInline = true;

  const loaded = await new Promise<boolean>((resolve) => {
    const cleanup = () => {
      videoEl.removeEventListener('loadedmetadata', onLoad);
      videoEl.removeEventListener('error', onError);
    };
    const onLoad = () => { cleanup(); resolve(true); };
    const onError = () => { cleanup(); resolve(false); };
    videoEl.addEventListener('loadedmetadata', onLoad, { once: true });
    videoEl.addEventListener('error', onError, { once: true });
    videoEl.src = objectUrl;
  });

  if (runId !== videoRunId) return;

  if (!loaded || videoEl.videoWidth <= 0 || videoEl.videoHeight <= 0) {
    processedVideoBlob = null;
    setStepState('dimensions', 'failed');
    checkFormState();
    showToast('failed to decode video metadata', 'error');
    return;
  }

  computedAspectRatio = parseFloat((videoEl.videoWidth / videoEl.videoHeight).toFixed(4));
  const stepDimensions = document.getElementById('step-dimensions');
  if (stepDimensions) {
    stepDimensions.innerText = `aspect ratio: ${computedAspectRatio} (${videoEl.videoWidth}x${videoEl.videoHeight})`;
  }
  setStepState('dimensions', 'success');

  setStepState('video-check', 'active');
  processedVideoBlob = videoFile;
  setStepState('video-check', 'success');

  checkFormState();
  if (processedPosterBlob) {
    showToast('video ready for upload', 'success');
  }
}

async function processPosterPipeline(imgSrc: string) {
  const runId = ++posterRunId;
  const pipelineStatus = document.getElementById('pipeline-status');
  if (!pipelineStatus) return;

  if (pipelineStatus.querySelector('.pipeline-idle-msg')) {
    pipelineStatus.innerHTML = '';
  }

  if (!document.getElementById('step-poster-compress')) {
    const posterStep = document.createElement('div');
    posterStep.className = 'pipeline-step';
    posterStep.id = 'step-poster-compress';
    posterStep.innerText = 'compressing poster image (1200px, webp)';
    pipelineStatus.appendChild(posterStep);
  }

  setStepState('poster-compress', 'active');
  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('poster decode failed'));
      img.src = imgSrc;
    });
  } catch {
    if (runId === posterRunId) {
      processedPosterBlob = null;
      setStepState('poster-compress', 'failed');
      checkFormState();
      showToast('failed to decode poster image', 'error');
    }
    return;
  }

  if (runId !== posterRunId) return;

  const blob = await resizeImage(img, 1200, 0.75);
  if (runId !== posterRunId) return;

  if (!blob) {
    processedPosterBlob = null;
    setStepState('poster-compress', 'failed');
    checkFormState();
    showToast('poster compression failed', 'error');
    return;
  }

  processedPosterBlob = blob;
  setStepState('poster-compress', 'success');

  checkFormState();
  if (processedVideoBlob) {
    showToast('video assets processed successfully', 'success');
  }
}

async function processImagePipeline(imgSrc: string) {
  const runId = ++photoRunId;
  const pipelineStatus = document.getElementById('pipeline-status');
  const result = await runPhotoPipeline(imgSrc, '', pipelineStatus, () => runId !== photoRunId);
  if (runId !== photoRunId) return;

  if (!result) {
    processedPhotoBlob = null;
    processedThumbBlob = null;
    processedRawBlob = null;
    processedLbBlob = null;
    checkFormState();
    return;
  }

  computedAspectRatio = result.aspectRatio;
  processedPhotoBlob = result.photoBlob;
  processedThumbBlob = result.thumbBlob;
  processedRawBlob = result.rawBlob;
  processedLbBlob = result.lbBlob;

  checkFormState();
  showToast('photo processed successfully', 'success');
}

function handleFileSelect(
  file: File,
  type: string,
  previewContainer: HTMLElement | null,
  previewEl: HTMLElement | HTMLImageElement | HTMLVideoElement | null
) {
  if (type === 'video') {
    if (!isVideoFile(file)) {
      showToast('file is not a supported video', 'error');
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      showToast(`video exceeds ${MAX_VIDEO_BYTES / 1024 / 1024}mb limit`, 'error');
      return;
    }
    selectedVideoFile = file;
    processedVideoBlob = null;
    checkFormState();
    activeVideoObjectUrl = revokeUrl(activeVideoObjectUrl);
    activeVideoObjectUrl = URL.createObjectURL(file);
    if (previewEl) (previewEl as HTMLVideoElement).src = activeVideoObjectUrl;
    if (previewContainer) previewContainer.style.display = 'block';
    processVideoPipeline(file, activeVideoObjectUrl);
  } else if (type === 'poster') {
    if (!isImageFile(file)) {
      showToast('file is not an image', 'error');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      showToast(`image exceeds ${MAX_IMAGE_BYTES / 1024 / 1024}mb limit`, 'error');
      return;
    }
    selectedPosterFile = file;
    processedPosterBlob = null;
    checkFormState();
    activePosterObjectUrl = revokeUrl(activePosterObjectUrl);
    activePosterObjectUrl = URL.createObjectURL(file);
    if (previewEl) (previewEl as HTMLImageElement).src = activePosterObjectUrl;
    if (previewContainer) previewContainer.style.display = 'block';
    processPosterPipeline(activePosterObjectUrl);
  } else {
    if (!isImageFile(file)) {
      showToast('file is not an image', 'error');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      showToast(`image exceeds ${MAX_IMAGE_BYTES / 1024 / 1024}mb limit`, 'error');
      return;
    }
    selectedFile = file;
    processedPhotoBlob = null;
    processedThumbBlob = null;
    processedRawBlob = null;
    processedLbBlob = null;
    checkFormState();
    activePhotoObjectUrl = revokeUrl(activePhotoObjectUrl);
    activePhotoObjectUrl = URL.createObjectURL(file);
    if (previewEl) (previewEl as HTMLImageElement).src = activePhotoObjectUrl;
    if (previewContainer) previewContainer.style.display = 'block';
    processImagePipeline(activePhotoObjectUrl);
  }
}

function setupDropzone(
  zone: HTMLElement | null,
  input: HTMLInputElement | null,
  type: string,
  previewContainer: HTMLElement | null,
  previewEl: HTMLElement | HTMLImageElement | HTMLVideoElement | null,
  removeBtn: HTMLElement | null
) {
  if (!zone) return;
  if (input) {
    zone.addEventListener('click', () => input.click());
    zone.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.target !== zone) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        input.click();
      } else if (e.key === ' ') {
        e.preventDefault();
      }
    });
    zone.addEventListener('keyup', (e: KeyboardEvent) => {
      if (e.target !== zone) return;
      if (e.key === ' ') {
        e.preventDefault();
        input.click();
      }
    });
  }

  zone.addEventListener('dragover', (e: DragEvent) => {
    e.preventDefault();
    zone.classList.add('dragover');
  });

  zone.addEventListener('dragleave', () => {
    zone.classList.remove('dragover');
  });

  zone.addEventListener('drop', (e: DragEvent) => {
    e.preventDefault();
    zone.classList.remove('dragover');
    if (e.dataTransfer?.files?.[0]) {
      handleFileSelect(e.dataTransfer.files[0], type, previewContainer, previewEl);
    }
  });

  if (input) {
    input.addEventListener('change', (e: Event) => {
      const target = e.target as HTMLInputElement;
      if (target?.files?.[0]) {
        handleFileSelect(target.files[0], type, previewContainer, previewEl);
      }
    });
  }

  if (removeBtn) {
    removeBtn.addEventListener('click', (e: Event) => {
      e.stopPropagation();
      resetSpecificFile(type, input, previewContainer, previewEl);
    });
  }
}

export function switchMode(mode: 'photo' | 'video' | string) {
  if (currentMode === mode) return;
  currentMode = mode as 'photo' | 'video';

  const tabPhotoBtn = document.getElementById('tab-photo');
  const tabVideoBtn = document.getElementById('tab-video');
  const dropZonePhoto = document.getElementById('drop-zone-photo');
  const dropZoneVideoGrid = document.getElementById('drop-zone-video-grid');
  const photoOnlyElements = document.querySelectorAll('.photo-only');
  const videoOnlyElements = document.querySelectorAll('.video-only');

  const isPhoto = mode === 'photo';
  tabPhotoBtn?.classList.toggle('active', isPhoto);
  tabVideoBtn?.classList.toggle('active', !isPhoto);
  tabPhotoBtn?.setAttribute('aria-selected', String(isPhoto));
  tabVideoBtn?.setAttribute('aria-selected', String(!isPhoto));

  if (dropZonePhoto) dropZonePhoto.hidden = !isPhoto;
  if (dropZoneVideoGrid) dropZoneVideoGrid.hidden = isPhoto;

  photoOnlyElements.forEach((el) => { (el as HTMLElement).hidden = !isPhoto; });
  videoOnlyElements.forEach((el) => { (el as HTMLElement).hidden = isPhoto; });

  resetFileSelection();
}

export function initUploader(options: { onUploadSuccess: () => void }) {
  const uploadModal = getDocEl<HTMLDialogElement>('upload-modal-overlay');
  const openUploadModalBtn = document.getElementById('btn-open-upload-modal');
  const closeUploadModalBtn = document.getElementById('btn-close-upload-modal');
  const form = document.getElementById('cms-form') as HTMLFormElement | null;
  const submitBtn = document.getElementById('submit-btn') as HTMLButtonElement | null;
  const submitBtnText = document.getElementById('submit-btn-text');

  setupDialog(uploadModal, () => {
    resetFileSelection();
    form?.reset();
  });

  const tabPhotoBtn = document.getElementById('tab-photo');
  const tabVideoBtn = document.getElementById('tab-video');

  function ensurePreviewImg(container: HTMLElement | null, id: string, alt: string): HTMLImageElement | null {
    if (!container) return null;
    let img = document.getElementById(id) as HTMLImageElement | null;
    if (!img) {
      img = document.createElement('img');
      img.id = id;
      img.className = 'preview-image preview-contain';
      img.alt = alt;
      container.prepend(img);
    }
    return img;
  }

  const dropZonePhoto = document.getElementById('drop-zone-photo');
  const fileInputPhoto = document.getElementById('file-input-photo') as HTMLInputElement | null;
  const previewContainerPhoto = document.getElementById('preview-container-photo');
  const removeBtnPhoto = document.getElementById('remove-btn-photo');
  const imgPreviewPhoto = ensurePreviewImg(previewContainerPhoto, 'image-preview-photo', 'Selected photo preview');

  const dropZoneVideo = document.getElementById('drop-zone-video');
  const fileInputVideo = document.getElementById('file-input-video') as HTMLInputElement | null;
  const previewContainerVideo = document.getElementById('preview-container-video');
  const videoPreview = document.getElementById('video-preview') as HTMLVideoElement | null;
  const removeBtnVideo = document.getElementById('remove-btn-video');

  const dropZonePoster = document.getElementById('drop-zone-poster');
  const fileInputPoster = document.getElementById('file-input-poster') as HTMLInputElement | null;
  const previewContainerPoster = document.getElementById('preview-container-poster');
  const removeBtnPoster = document.getElementById('remove-btn-poster');
  const imgPreviewPoster = ensurePreviewImg(previewContainerPoster, 'image-preview-poster', 'Selected poster preview');

  setupDropzone(dropZonePhoto, fileInputPhoto, 'photo', previewContainerPhoto, imgPreviewPhoto, removeBtnPhoto);
  setupDropzone(dropZoneVideo, fileInputVideo, 'video', previewContainerVideo, videoPreview, removeBtnVideo);
  setupDropzone(dropZonePoster, fileInputPoster, 'poster', previewContainerPoster, imgPreviewPoster, removeBtnPoster);

  if (tabPhotoBtn) tabPhotoBtn.addEventListener('click', () => switchMode('photo'));
  if (tabVideoBtn) tabVideoBtn.addEventListener('click', () => switchMode('video'));

  if (openUploadModalBtn) {
    openUploadModalBtn.addEventListener('click', () => {
      openModal(uploadModal);
    });
  }

  if (closeUploadModalBtn) {
    closeUploadModalBtn.addEventListener('click', () => {
      void closeModal(uploadModal);
    });
  }

  if (form && submitBtn && submitBtnText) {
    form.addEventListener('submit', async (e: Event) => {
      e.preventDefault();

      const photoBlob = processedPhotoBlob;
      const thumbBlob = processedThumbBlob;
      const rawBlob = processedRawBlob;
      const lbBlob = processedLbBlob;
      const videoBlob = processedVideoBlob;
      const posterBlob = processedPosterBlob;

      if (currentMode === 'photo') {
        if (!photoBlob || !thumbBlob) {
          showToast('processing file...', 'error');
          return;
        }
      } else if (!videoBlob || !posterBlob) {
        showToast('processing files...', 'error');
        return;
      }

      submitBtn.disabled = true;
      submitBtnText.innerText = 'cataloging...';

      const token = getAdminToken();
      const formData = new FormData();

      const titleEl = document.getElementById('title') as HTMLInputElement | null;
      const dateEl = document.getElementById('date') as HTMLInputElement | null;
      const locEl = document.getElementById('location') as HTMLInputElement | null;
      const descEl = document.getElementById('desc') as HTMLTextAreaElement | null;
      const catEl = document.getElementById('category') as HTMLSelectElement | null;
      const heroEl = document.getElementById('hero-slide') as HTMLInputElement | null;
      const musicEl = document.getElementById('music') as HTMLInputElement | null;

      formData.append('title', titleEl?.value || '');
      formData.append('date', dateEl?.value || '');
      formData.append('location', locEl?.value || '');
      formData.append('desc', plaintextToHtml(descEl?.value || ''));
      formData.append('aspectRatio', String(computedAspectRatio));

      if (currentMode === 'photo') {
        formData.append('photo', photoBlob);
        formData.append('thumb', thumbBlob);
        if (rawBlob) formData.append('raw', rawBlob, 'raw.webp');
        if (lbBlob) formData.append('lb', lbBlob, 'lb.webp');
        formData.append('category', catEl?.value || '');
        formData.append('heroSlide', String(Boolean(heroEl?.checked)));
      } else {
        formData.append('video', videoBlob!);
        formData.append('poster', posterBlob!);
        formData.append('music', musicEl?.value || '');
      }

      try {
        const res = await uploadArchiveItem(currentMode, formData, token);

        if (handleUnauthorized(res)) return;

        const data = await res.json();
        if (res.ok && data.success) {
          const titleVal = (titleEl?.value || '').trim();
          showToast(titleVal ? 'archived successfully' : 'saved as draft', 'success');
          void closeModal(uploadModal);
          options.onUploadSuccess();
        } else {
          showToast(data.error || 'upload failed', 'error');
        }
      } catch {
        showToast('server connection failed', 'error');
      } finally {
        submitBtnText.innerText = 'upload';
        checkFormState();
      }
    });
  }
}
