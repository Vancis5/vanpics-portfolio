import { API_BASE_URL } from './utils.js';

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

  const res = await fetch(endpoint, {
    method: 'DELETE',
    headers: {
      'X-Admin-Token': token
    }
  });
  
  return res;
}

export async function updateArchiveItem(type: 'photo' | 'video' | string, id: string | number, payload: any, token: string) {
  const endpoint = type === 'photo'
    ? `${API_BASE_URL}/api/admin/photo/${id}`
    : `${API_BASE_URL}/api/admin/video/${id}`;

  const res = await fetch(endpoint, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Token': token
    },
    body: JSON.stringify(payload)
  });

  return res;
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

