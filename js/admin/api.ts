import { API_BASE_URL, inferOriginalMime } from './utils.js';

export interface UploadedOriginalMeta {
  originalKey: string;
  originalFilename: string;
  originalMime: string;
  originalSize: number;
}

export class ApiHttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function fetchArchives(token?: string) {
  const headers: HeadersInit | undefined = token ? { 'X-Admin-Token': token } : undefined;
  const [photosRes, videosRes] = await Promise.all([
    fetch(`${API_BASE_URL}/api/photos?limit=500&_t=${Date.now()}`, { headers }),
    fetch(`${API_BASE_URL}/api/videos?limit=500&_t=${Date.now()}`, { headers })
  ]);

  if (!photosRes.ok || !videosRes.ok) throw new Error('API server down');

  const photos = await photosRes.json();
  const videos = await videosRes.json();

  return {
    photos: Array.isArray(photos) ? photos : photos.items || [],
    videos: Array.isArray(videos) ? videos : videos.items || []
  };
}

export async function deleteArchiveItem(type: 'photo' | 'video' | string, id: string | number, token: string) {
  const endpoint = type === 'video'
    ? `${API_BASE_URL}/api/admin/video/${id}`
    : `${API_BASE_URL}/api/admin/photo/${id}`;

  return fetch(endpoint, {
    method: 'DELETE',
    headers: { 'X-Admin-Token': token }
  });
}

export async function updateArchiveItem(type: 'photo' | 'video' | string, id: string | number, payload: any, token: string) {
  const endpoint = type === 'photo'
    ? `${API_BASE_URL}/api/admin/photo/${id}`
    : `${API_BASE_URL}/api/admin/video/${id}`;

  return fetch(endpoint, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Token': token
    },
    body: JSON.stringify(payload)
  });
}

export async function fetchTrash(token: string) {
  const res = await fetch(`${API_BASE_URL}/api/admin/trash?_t=${Date.now()}`, {
    method: 'GET',
    headers: { 'X-Admin-Token': token }
  });
  return res;
}

export async function restoreTrashItem(type: 'photo' | 'video' | string, id: string | number, token: string) {
  const endpoint = type === 'video'
    ? `${API_BASE_URL}/api/admin/video/${id}/restore`
    : `${API_BASE_URL}/api/admin/photo/${id}/restore`;

  return fetch(endpoint, {
    method: 'POST',
    headers: { 'X-Admin-Token': token }
  });
}

export async function deleteTrashItemPermanently(type: 'photo' | 'video' | string, id: string | number, token: string) {
  const endpoint = type === 'video'
    ? `${API_BASE_URL}/api/admin/video/${id}/permanent`
    : `${API_BASE_URL}/api/admin/photo/${id}/permanent`;

  return fetch(endpoint, {
    method: 'DELETE',
    headers: { 'X-Admin-Token': token }
  });
}

export function uploadWithProgress(
  endpoint: string,
  formData: FormData,
  token: string,
  onProgress?: (pct: number) => void
): Promise<{ ok: boolean; status: number; data: any }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint);
    xhr.setRequestHeader('X-Admin-Token', token);

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    });

    xhr.addEventListener('load', () => {
      let data: any = null;
      try {
        data = JSON.parse(xhr.responseText || 'null');
      } catch {}
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300,
        status: xhr.status,
        data
      });
    });

    xhr.addEventListener('error', () => reject(new Error('network error')));
    xhr.addEventListener('abort', () => reject(new Error('upload aborted')));
    xhr.send(formData);
  });
}

function putChunkWithProgress(
  url: string,
  chunk: Blob,
  token: string,
  onLoaded?: (loaded: number) => void
): Promise<{ ok: boolean; status: number; data: any }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('X-Admin-Token', token);

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable && onLoaded) {
        onLoaded(e.loaded);
      }
    });

    xhr.addEventListener('load', () => {
      let data: any = null;
      try {
        data = JSON.parse(xhr.responseText || 'null');
      } catch {}
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300,
        status: xhr.status,
        data
      });
    });

    xhr.addEventListener('error', () => reject(new Error('network error')));
    xhr.addEventListener('abort', () => reject(new Error('upload aborted')));
    xhr.send(chunk);
  });
}

export async function cleanupPendingOriginal(key: string, token: string): Promise<void> {
  if (!key || !token) return;
  try {
    await fetch(`${API_BASE_URL}/api/admin/originals/cleanup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': token
      },
      body: JSON.stringify({ key })
    });
  } catch {
    // Best-effort cleanup
  }
}

export async function uploadOriginalMultipart(
  file: File,
  token: string,
  onProgress?: (pct: number) => void
): Promise<UploadedOriginalMeta> {
  const originalMime = inferOriginalMime(file);
  const startRes = await fetch(`${API_BASE_URL}/api/admin/originals/multipart/start`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Token': token
    },
    body: JSON.stringify({
      filename: file.name,
      mimeType: originalMime,
      size: file.size
    })
  });

  if (!startRes.ok) {
    let msg = 'failed to start original upload';
    try {
      const err = await startRes.json();
      if (err?.error) msg = err.error;
    } catch {}
    throw new ApiHttpError(msg, startRes.status);
  }

  const startData = await startRes.json();
  const key: string = startData.key;
  const uploadId: string = startData.uploadId;
  const chunkSize: number = startData.chunkSize || 8 * 1024 * 1024;
  const parts: Array<{ partNumber: number; etag: string }> = [];

  try {
    let offset = 0;
    let partNumber = 1;
    while (offset < file.size) {
      const end = Math.min(offset + chunkSize, file.size);
      const chunk = file.slice(offset, end);
      const qs = new URLSearchParams({ key, uploadId, partNumber: String(partNumber) });
      const baseOffset = offset;

      const partRes = await putChunkWithProgress(
        `${API_BASE_URL}/api/admin/originals/multipart/part?${qs.toString()}`,
        chunk,
        token,
        (loaded) => {
          if (onProgress && file.size > 0) {
            onProgress(Math.min(99, Math.round(((baseOffset + loaded) / file.size) * 100)));
          }
        }
      );

      if (!partRes.ok || !partRes.data?.etag) {
        throw new ApiHttpError(partRes.data?.error || 'failed to upload original chunk', partRes.status);
      }

      parts.push({ partNumber: partRes.data.partNumber ?? partNumber, etag: partRes.data.etag });
      offset = end;
      partNumber++;
    }

    const completeRes = await fetch(`${API_BASE_URL}/api/admin/originals/multipart/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': token
      },
      body: JSON.stringify({ key, uploadId, parts })
    });

    if (!completeRes.ok) {
      let msg = 'failed to finalize original upload';
      try {
        const err = await completeRes.json();
        if (err?.error) msg = err.error;
      } catch {}
      throw new ApiHttpError(msg, completeRes.status);
    }

    onProgress?.(100);
    return {
      originalKey: key,
      originalFilename: file.name,
      originalMime,
      originalSize: file.size
    };
  } catch (err) {
    try {
      await fetch(`${API_BASE_URL}/api/admin/originals/multipart/abort`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Token': token
        },
        body: JSON.stringify({ key, uploadId })
      });
    } catch {}
    await cleanupPendingOriginal(key, token);
    throw err;
  }
}

export async function attachPhotoOriginal(
  id: string | number,
  meta: UploadedOriginalMeta,
  token: string
) {
  return fetch(`${API_BASE_URL}/api/admin/photo/${id}/original`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Token': token
    },
    body: JSON.stringify(meta)
  });
}

function parseFilenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const utf8Match = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {}
  }
  const plainMatch = header.match(/filename="([^"]+)"/i) || header.match(/filename=([^;]+)/i);
  if (plainMatch?.[1]) {
    return plainMatch[1].trim();
  }
  return fallback;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadPhotoOriginal(
  id: string | number,
  fallbackFilename: string,
  token: string
): Promise<Response> {
  const res = await fetch(`${API_BASE_URL}/api/admin/photo/${id}/original`, {
    method: 'GET',
    headers: { 'X-Admin-Token': token }
  });
  if (!res.ok) return res;

  const blob = await res.blob();
  const filename = parseFilenameFromDisposition(res.headers.get('Content-Disposition'), fallbackFilename || `photo-${id}`);
  triggerBlobDownload(blob, filename);
  return res;
}

export async function downloadPublicMedia(url: string, filename: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new ApiHttpError(`download failed (${res.status})`, res.status);
  const blob = await res.blob();
  triggerBlobDownload(blob, filename || 'media');
}

export async function uploadArchiveItem(
  type: 'photo' | 'video' | string,
  formData: FormData,
  token: string,
  onProgress?: (pct: number) => void
) {
  const endpoint = type === 'photo'
    ? `${API_BASE_URL}/api/admin/upload-photo`
    : `${API_BASE_URL}/api/admin/upload-video`;

  return uploadWithProgress(endpoint, formData, token, onProgress);
}

export async function replacePhotoItem(
  id: string | number,
  formData: FormData,
  token: string,
  onProgress?: (pct: number) => void
) {
  const endpoint = `${API_BASE_URL}/api/admin/photo/${id}/replace`;
  return uploadWithProgress(endpoint, formData, token, onProgress);
}
