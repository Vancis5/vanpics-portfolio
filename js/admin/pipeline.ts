import { showToast } from './ui.js';

export interface PhotoPipelineResult {
  photoBlob: Blob;
  thumbBlob: Blob;
  rawBlob: Blob;
  lbBlob: Blob;
  aspectRatio: number;
  width: number;
  height: number;
}

export function isImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) return true;
  return (!file.type || file.type === 'application/octet-stream') && /\.(jpe?g|png|webp|gif|avif)$/i.test(file.name);
}

export function isVideoFile(file: File): boolean {
  if (file.type.startsWith('video/')) return true;
  return (!file.type || file.type === 'application/octet-stream') && /\.(mp4|webm|mov)$/i.test(file.name);
}

export function resizeImage(
  img: HTMLImageElement | HTMLCanvasElement,
  maxDimension: number,
  quality: number,
  applyBlur = false
): Promise<Blob | null> {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      resolve(null);
      return;
    }

    let width = img instanceof HTMLImageElement ? img.width : img.width;
    let height = img instanceof HTMLImageElement ? img.height : img.height;

    if (width > height) {
      if (width > maxDimension) {
        height = Math.round((height * maxDimension) / width);
        width = maxDimension;
      }
    } else if (height > maxDimension) {
      width = Math.round((width * maxDimension) / height);
      height = maxDimension;
    }

    canvas.width = width;
    canvas.height = height;

    if (applyBlur) {
      ctx.filter = 'blur(10px)';
      ctx.drawImage(img, -10, -10, width + 20, height + 20);
    } else {
      ctx.drawImage(img, 0, 0, width, height);
    }

    canvas.toBlob((blob) => {
      canvas.width = 0;
      canvas.height = 0;
      resolve(blob);
    }, 'image/webp', quality);
  });
}

function setStepState(id: string, state: 'active' | 'success' | 'failed') {
  const el = document.getElementById(id);
  if (el) {
    el.className = `pipeline-step ${state}`;
  }
}

export async function runPhotoPipeline(
  imgSrc: string,
  stepPrefix: string,
  pipelineEl: HTMLElement | null,
  isCancelled?: () => boolean
): Promise<PhotoPipelineResult | null> {
  if (!pipelineEl) return null;

  const dimId = `step-${stepPrefix}dimensions`;
  const compId = `step-${stepPrefix}compress`;
  const rawId = `step-${stepPrefix}raw`;
  const lbId = `step-${stepPrefix}lb`;
  const thumbId = `step-${stepPrefix}thumbnail`;

  pipelineEl.style.display = 'block';
  pipelineEl.innerHTML = `
    <div class="pipeline-step" id="${dimId}">checking dimensions &amp; aspect ratio</div>
    <div class="pipeline-step" id="${compId}">compressing standard photo (2500px, webp)</div>
    <div class="pipeline-step" id="${rawId}">compressing high-res raw photo (4000px, webp)</div>
    <div class="pipeline-step" id="${lbId}">compressing lightbox photo (1600px, webp)</div>
    <div class="pipeline-step" id="${thumbId}">compiling 600px thumbnail</div>
  `;

  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('image decode failed'));
      img.src = imgSrc;
    });
  } catch {
    if (!isCancelled?.()) {
      setStepState(dimId, 'failed');
      showToast('failed to decode image file', 'error');
    }
    return null;
  }

  if (isCancelled?.()) return null;

  if (img.width <= 0 || img.height <= 0) {
    setStepState(dimId, 'failed');
    showToast('invalid image dimensions', 'error');
    return null;
  }

  setStepState(dimId, 'active');
  const aspectRatio = parseFloat((img.width / img.height).toFixed(4));
  const dimensionsEl = document.getElementById(dimId);
  if (dimensionsEl) {
    dimensionsEl.innerText = `aspect ratio: ${aspectRatio} (${img.width}x${img.height})`;
  }
  setStepState(dimId, 'success');

  setStepState(compId, 'active');
  const photoBlob = await resizeImage(img, 2500, 0.75);
  if (isCancelled?.()) return null;
  if (!photoBlob) {
    setStepState(compId, 'failed');
    showToast('photo compression failed (memory limit)', 'error');
    return null;
  }
  setStepState(compId, 'success');

  setStepState(rawId, 'active');
  const rawBlob = await resizeImage(img, 4000, 0.95);
  if (isCancelled?.()) return null;
  if (!rawBlob) {
    setStepState(rawId, 'failed');
    showToast('raw compression failed (memory limit)', 'error');
    return null;
  }
  setStepState(rawId, 'success');

  // Lightbox tier is cut from original to avoid double lossy compression.
  setStepState(lbId, 'active');
  const lbBlob = await resizeImage(img, 1600, 0.8);
  if (isCancelled?.()) return null;
  if (!lbBlob) {
    setStepState(lbId, 'failed');
    showToast('lightbox compression failed (memory limit)', 'error');
    return null;
  }
  setStepState(lbId, 'success');

  setStepState(thumbId, 'active');
  const thumbBlob = await resizeImage(img, 600, 0.75);
  if (isCancelled?.()) return null;
  if (!thumbBlob) {
    setStepState(thumbId, 'failed');
    showToast('thumbnail compression failed', 'error');
    return null;
  }
  setStepState(thumbId, 'success');

  return {
    photoBlob,
    thumbBlob,
    rawBlob,
    lbBlob,
    aspectRatio,
    width: img.width,
    height: img.height,
  };
}
