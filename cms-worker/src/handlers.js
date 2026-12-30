import { corsHeaders, errorResponse, jsonResponse, applyCors, applyPublicMediaCors, publicMediaCorsHeaders, hasValidAdminToken } from './http.js';
import {
  contentDispositionAttachment,
  extensionForContentType,
  inferContentType,
  isOriginalKey,
  makeMediaKey,
  makeOriginalKey,
  mediaKey,
  publicPhoto,
  publicVideo,
  sanitizeOriginalFilename,
} from './media.js';
import {
  isFileLike,
  parsePagination,
  validatePhotoFields,
  validateVideoFields,
  cleanText,
  parseAspectRatio,
  ALLOWED_CATEGORIES,
} from './validation.js';
import {
  clearApiCache,
  clearMediaCache,
  getMediaObject,
  headMediaObject,
  putMediaObject,
  deleteMediaObjects,
  createOriginalMultipartUpload,
  uploadOriginalPart,
  completeOriginalMultipartUpload,
  abortOriginalMultipartUpload,
  fetchPhotos,
  fetchVideos,
  fetchTrashedPhotos,
  fetchTrashedVideos,
  findPhotoById,
  findVideoById,
  isOriginalKeyReferenced,
  softDeletePhotoRecord,
  softDeleteVideoRecord,
  restorePhotoRecord,
  restoreVideoRecord,
  permanentlyDeletePhotoRecord,
  permanentlyDeleteVideoRecord,
  insertPhotoRecord,
  insertVideoRecord,
  updatePhotoRecord,
  updateVideoRecord,
  updatePhotoMediaKeys,
  attachPhotoOriginalRecord,
  getAllPhotosForSorting,
  batchUpdatePhotosSortOrder,
  getAllVideosForSorting,
  batchUpdateVideosSortOrder,
} from './media-repository.js';

const MAX_IMAGE_SIZE = 30 * 1024 * 1024;
const MAX_VIDEO_SIZE = 60 * 1024 * 1024;
const MAX_ORIGINAL_SIZE = 500 * 1024 * 1024;
const ORIGINAL_CHUNK_SIZE = 8 * 1024 * 1024;
const MAX_ORIGINAL_PART_SIZE = 16 * 1024 * 1024;

// Reject keys that could traverse R2 bucket structure
function isValidMediaKey(key) {
  if (!key || typeof key !== 'string') return false;
  if (key.includes('\\')) return false;
  if (key.includes('..') || key.includes('./') || key.includes('/.')) return false;
  if (key.includes('//')) return false;
  if (key.startsWith('/') || key.endsWith('/') || key.startsWith('.') || key.endsWith('.')) return false;
  return /^[a-zA-Z0-9\-_./]+$/.test(key);
}

function parseOptionalHidden(value) {
  if (value === undefined) return null;
  return value === true || value === 1 || value === 'true' ? 1 : 0;
}

async function cleanupUnreferencedOriginal(env, key) {
  if (!key || !isValidMediaKey(key) || !isOriginalKey(key)) return;
  try {
    const referenced = await isOriginalKeyReferenced(env, key);
    if (!referenced) {
      await deleteMediaObjects(env, [key]);
    }
  } catch (err) {
    console.error('Failed to clean up unreferenced original:', err);
  }
}

export async function serveMedia(request, env, params, ctx) {
  const fileKey = decodeURIComponent(params.key);

  if (!isValidMediaKey(fileKey)) {
    return new Response('Invalid media key', {
      status: 400,
      headers: corsHeaders(request, env),
    });
  }

  // Never serve untouched originals via the public /media route.
  if (isOriginalKey(fileKey)) {
    return new Response('Forbidden', {
      status: 403,
      headers: publicMediaCorsHeaders(),
    });
  }

  const rangeHeader = request.headers.get('Range');
  const isHead = request.method === 'HEAD';

  // 1. Try Cloudflare CDN edge cache first (only for non-range requests)
  let cacheKey;
  let cache;
  if (!rangeHeader) {
    const cacheUrl = new URL(request.url);
    cacheKey = new Request(cacheUrl.toString(), { method: 'GET' });
    cache = caches.default;

    let cachedResponse = await cache.match(cacheKey);
    if (cachedResponse) {
      const corsRes = applyPublicMediaCors(cachedResponse);
      return isHead ? new Response(null, { status: corsRes.status, headers: corsRes.headers }) : corsRes;
    }
  }

  // 2. Parse Range header into R2-compatible range options
  let rangeOptions;
  let isRangeRequest = false;
  if (rangeHeader) {
    const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
    if (match) {
      isRangeRequest = true;
      const startStr = match[1];
      const endStr = match[2];
      if (startStr === '' && endStr !== '') {
        rangeOptions = { suffix: parseInt(endStr, 10) };
      } else {
        const offset = startStr ? parseInt(startStr, 10) : 0;
        if (endStr) {
          rangeOptions = { offset, length: parseInt(endStr, 10) - offset + 1 };
        } else {
          rangeOptions = { offset };
        }
      }
    }
  }

  // 3. Single GET from R2 via repository
  const object = isHead
    ? await headMediaObject(env, fileKey)
    : await getMediaObject(env, fileKey, rangeOptions);

  if (!object) {
    return new Response('Media asset not found', {
      status: 404,
      headers: publicMediaCorsHeaders(),
    });
  }

  const totalSize = object.size;
  const headers = new Headers(publicMediaCorsHeaders());
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Accept-Ranges', 'bytes');
  headers.delete('Vary');

  if (!headers.has('Content-Type') || headers.get('Content-Type') === 'application/octet-stream') {
    headers.set('Content-Type', inferContentType(fileKey));
  }

  const contentType = headers.get('Content-Type') || '';
  const isSafeType = contentType.startsWith('image/') || contentType.startsWith('video/') || contentType.startsWith('audio/');
  if (!isSafeType) {
    headers.set('Content-Disposition', 'attachment');
  }

  let status = 200;
  if (isRangeRequest && object.range) {
    status = 206;
    const offset = object.range.offset ?? 0;
    const length = object.range.length ?? totalSize;
    headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${totalSize}`);
    headers.set('Content-Length', length.toString());
  } else {
    headers.set('Content-Length', totalSize.toString());
  }

  const response = new Response(isHead ? null : object.body, { status, headers });

  // 4. Cache full responses at the edge in background
  if (!isHead && !rangeHeader && request.method === 'GET' && totalSize > 0 && cache) {
    const putPromise = cache.put(cacheKey, response.clone());
    if (ctx && ctx.waitUntil) {
      ctx.waitUntil(putPromise);
    }
  }

  return response;
}

export async function listPhotos(request, env, params, ctx) {
  const url = new URL(request.url);
  const { limit, offset } = parsePagination(url.searchParams);
  const isAdmin = await hasValidAdminToken(request, env);
  const cache = caches.default;
  const canonicalUrl = `${url.origin}${url.pathname}?limit=${limit}&offset=${offset}`;
  const cacheReq = new Request(canonicalUrl, { method: 'GET' });

  if (!isAdmin) {
    const cached = await cache.match(cacheReq);
    if (cached) return applyCors(cached, request, env);
  }

  const { rows, total } = await fetchPhotos(env, limit, offset, isAdmin);
  const items = rows.map((row) => publicPhoto(request, row, isAdmin));

  const body = JSON.stringify({
    items,
    pagination: {
      limit,
      offset,
      total,
      nextOffset: items.length === limit ? offset + limit : null,
    },
  });

  const response = new Response(body, {
    headers: {
      ...corsHeaders(request, env),
      'Content-Type': 'application/json',
      'Cache-Control': isAdmin ? 'private, no-store' : 'public, s-maxage=60, max-age=0, must-revalidate',
    },
  });

  if (!isAdmin && ctx && ctx.waitUntil) {
    ctx.waitUntil(cache.put(cacheReq, response.clone()));
  }

  return response;
}

export async function listVideos(request, env, params, ctx) {
  const url = new URL(request.url);
  const { limit, offset } = parsePagination(url.searchParams);
  const isAdmin = await hasValidAdminToken(request, env);
  const cache = caches.default;
  const canonicalUrl = `${url.origin}${url.pathname}?limit=${limit}&offset=${offset}`;
  const cacheReq = new Request(canonicalUrl, { method: 'GET' });

  if (!isAdmin) {
    const cached = await cache.match(cacheReq);
    if (cached) return applyCors(cached, request, env);
  }

  const { rows, total } = await fetchVideos(env, limit, offset, isAdmin);
  const items = rows.map((row) => publicVideo(request, row, isAdmin));

  const body = JSON.stringify({
    items,
    pagination: {
      limit,
      offset,
      total,
      nextOffset: items.length === limit ? offset + limit : null,
    },
  });

  const response = new Response(body, {
    headers: {
      ...corsHeaders(request, env),
      'Content-Type': 'application/json',
      'Cache-Control': isAdmin ? 'private, no-store' : 'public, s-maxage=60, max-age=0, must-revalidate',
    },
  });

  if (!isAdmin && ctx && ctx.waitUntil) {
    ctx.waitUntil(cache.put(cacheReq, response.clone()));
  }

  return response;
}

export async function deletePhoto(request, env, params) {
  const photoId = Number.parseInt(params.id, 10);
  if (!Number.isInteger(photoId) || photoId < 1) {
    return errorResponse(request, env, 'invalid photo id', 400);
  }

  const result = await softDeletePhotoRecord(env, photoId);
  if (!result.meta || result.meta.changes === 0) {
    return errorResponse(request, env, 'photo not found', 404);
  }

  await clearApiCache(request);
  return jsonResponse(request, env, { success: true, trashed: true });
}

export async function deleteVideo(request, env, params) {
  const videoId = Number.parseInt(params.id, 10);
  if (!Number.isInteger(videoId) || videoId < 1) {
    return errorResponse(request, env, 'invalid video id', 400);
  }

  const result = await softDeleteVideoRecord(env, videoId);
  if (!result.meta || result.meta.changes === 0) {
    return errorResponse(request, env, 'video not found', 404);
  }

  await clearApiCache(request);
  return jsonResponse(request, env, { success: true, trashed: true });
}

export async function listTrash(request, env) {
  const [photoRows, videoRows] = await Promise.all([
    fetchTrashedPhotos(env),
    fetchTrashedVideos(env),
  ]);

  const photos = photoRows.map((row) => publicPhoto(request, row, true));
  const videos = videoRows.map((row) => publicVideo(request, row, true));

  return jsonResponse(
    request,
    env,
    { photos, videos },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}

export async function restorePhoto(request, env, params) {
  const photoId = Number.parseInt(params.id, 10);
  if (!Number.isInteger(photoId) || photoId < 1) {
    return errorResponse(request, env, 'invalid photo id', 400);
  }

  const result = await restorePhotoRecord(env, photoId);
  if (!result.meta || result.meta.changes === 0) {
    return errorResponse(request, env, 'trashed photo not found', 404);
  }

  await clearApiCache(request);
  return jsonResponse(request, env, { success: true });
}

export async function restoreVideo(request, env, params) {
  const videoId = Number.parseInt(params.id, 10);
  if (!Number.isInteger(videoId) || videoId < 1) {
    return errorResponse(request, env, 'invalid video id', 400);
  }

  const result = await restoreVideoRecord(env, videoId);
  if (!result.meta || result.meta.changes === 0) {
    return errorResponse(request, env, 'trashed video not found', 404);
  }

  await clearApiCache(request);
  return jsonResponse(request, env, { success: true });
}

export async function permanentDeletePhoto(request, env, params) {
  const photoId = Number.parseInt(params.id, 10);
  if (!Number.isInteger(photoId) || photoId < 1) {
    return errorResponse(request, env, 'invalid photo id', 400);
  }

  const photo = await findPhotoById(env, photoId);
  if (!photo || !photo.deleted_at) {
    return errorResponse(request, env, 'trashed photo not found', 404);
  }

  const result = await permanentlyDeletePhotoRecord(env, photoId);
  if (!result.meta || result.meta.changes === 0) {
    return errorResponse(request, env, 'trashed photo not found', 404);
  }

  const r2Keys = [
    mediaKey(photo.src),
    mediaKey(photo.thumb),
    mediaKey(photo.raw_src),
    mediaKey(photo.lb_src),
    photo.original_key,
  ];
  await deleteMediaObjects(env, r2Keys);
  await clearMediaCache(request, r2Keys);
  await clearApiCache(request);
  return jsonResponse(request, env, { success: true });
}

export async function permanentDeleteVideo(request, env, params) {
  const videoId = Number.parseInt(params.id, 10);
  if (!Number.isInteger(videoId) || videoId < 1) {
    return errorResponse(request, env, 'invalid video id', 400);
  }

  const video = await findVideoById(env, videoId);
  if (!video || !video.deleted_at) {
    return errorResponse(request, env, 'trashed video not found', 404);
  }

  const result = await permanentlyDeleteVideoRecord(env, videoId);
  if (!result.meta || result.meta.changes === 0) {
    return errorResponse(request, env, 'trashed video not found', 404);
  }

  const r2Keys = [mediaKey(video.src), mediaKey(video.poster)];
  await deleteMediaObjects(env, r2Keys);
  await clearMediaCache(request, r2Keys);
  await clearApiCache(request);
  return jsonResponse(request, env, { success: true });
}

// ── Original File Multipart Upload & Download ──

export async function startOriginalUpload(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse(request, env, 'invalid json body', 400);
  }

  const filename = sanitizeOriginalFilename(body?.filename);
  const mimeType = String(body?.mimeType || '').split(';')[0].trim().slice(0, 120) || inferContentType(filename);
  const size = Number(body?.size);

  if (!Number.isFinite(size) || size < 1 || size > MAX_ORIGINAL_SIZE) {
    return errorResponse(request, env, `original file must be between 1 byte and ${MAX_ORIGINAL_SIZE / 1024 / 1024}MB`, 400);
  }

  const key = makeOriginalKey(filename);
  const upload = await createOriginalMultipartUpload(env, key, {
    contentType: mimeType,
    originalFilename: filename,
  });

  return jsonResponse(request, env, {
    key,
    uploadId: upload.uploadId,
    chunkSize: ORIGINAL_CHUNK_SIZE,
  });
}

export async function uploadOriginalPartHandler(request, env) {
  const url = new URL(request.url);
  const key = url.searchParams.get('key') || '';
  const uploadId = url.searchParams.get('uploadId') || '';
  const partNumber = Number.parseInt(url.searchParams.get('partNumber') || '', 10);

  if (!isValidMediaKey(key) || !isOriginalKey(key)) {
    return errorResponse(request, env, 'invalid original key', 400);
  }
  if (!uploadId) {
    return errorResponse(request, env, 'missing uploadId', 400);
  }
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
    return errorResponse(request, env, 'invalid partNumber', 400);
  }

  const declaredLen = Number(request.headers.get('Content-Length') || '0');
  if (declaredLen > MAX_ORIGINAL_PART_SIZE) {
    return errorResponse(request, env, 'chunk exceeds max part size', 413);
  }

  const buffer = await request.arrayBuffer();
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_ORIGINAL_PART_SIZE) {
    return errorResponse(request, env, 'invalid chunk size', 400);
  }

  const part = await uploadOriginalPart(env, key, uploadId, partNumber, buffer);
  return jsonResponse(request, env, { partNumber: part.partNumber, etag: part.etag });
}

export async function completeOriginalUpload(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse(request, env, 'invalid json body', 400);
  }

  const key = String(body?.key || '');
  const uploadId = String(body?.uploadId || '');
  const parts = Array.isArray(body?.parts) ? body.parts : [];

  if (!isValidMediaKey(key) || !isOriginalKey(key)) {
    return errorResponse(request, env, 'invalid original key', 400);
  }
  if (!uploadId || parts.length === 0) {
    return errorResponse(request, env, 'missing uploadId or parts', 400);
  }

  const cleanParts = parts
    .map((p) => ({ partNumber: Number(p?.partNumber), etag: String(p?.etag || '') }))
    .filter((p) => Number.isInteger(p.partNumber) && p.partNumber >= 1 && p.etag)
    .sort((a, b) => a.partNumber - b.partNumber);

  if (cleanParts.length !== parts.length) {
    return errorResponse(request, env, 'invalid parts payload', 400);
  }

  const object = await completeOriginalMultipartUpload(env, key, uploadId, cleanParts);
  return jsonResponse(request, env, { success: true, key, size: object?.size ?? null });
}

export async function abortOriginalUpload(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse(request, env, 'invalid json body', 400);
  }

  const key = String(body?.key || '');
  const uploadId = String(body?.uploadId || '');

  if (!isValidMediaKey(key) || !isOriginalKey(key) || !uploadId) {
    return errorResponse(request, env, 'invalid abort payload', 400);
  }

  try {
    await abortOriginalMultipartUpload(env, key, uploadId);
  } catch (err) {
    console.error('Failed to abort multipart upload:', err);
  }
  return jsonResponse(request, env, { success: true });
}

export async function cleanupPendingOriginalHandler(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse(request, env, 'invalid json body', 400);
  }

  const key = String(body?.key || '');
  if (!isValidMediaKey(key) || !isOriginalKey(key)) {
    return errorResponse(request, env, 'invalid original key', 400);
  }

  await cleanupUnreferencedOriginal(env, key);
  return jsonResponse(request, env, { success: true });
}

export async function attachPhotoOriginal(request, env, params) {
  const photoId = Number.parseInt(params.id, 10);
  if (!Number.isInteger(photoId) || photoId < 1) {
    return errorResponse(request, env, 'invalid photo id', 400);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse(request, env, 'invalid json body', 400);
  }

  const originalKey = String(body?.originalKey || '');
  if (!isValidMediaKey(originalKey) || !isOriginalKey(originalKey)) {
    return errorResponse(request, env, 'invalid originalKey', 400);
  }

  const originalFilename = sanitizeOriginalFilename(body?.originalFilename);
  const originalMime = String(body?.originalMime || '').split(';')[0].trim().slice(0, 120) || inferContentType(originalFilename);

  const photo = await findPhotoById(env, photoId);
  if (!photo || photo.deleted_at) {
    await cleanupUnreferencedOriginal(env, originalKey);
    return errorResponse(request, env, 'photo not found', 404);
  }

  const head = await headMediaObject(env, originalKey);
  if (!head) {
    return errorResponse(request, env, 'uploaded original file not found in storage', 400);
  }

  const originalSize = head.size;

  try {
    const result = await attachPhotoOriginalRecord(env, photoId, {
      originalKey,
      originalFilename,
      originalMime,
      originalSize,
    });
    if (!result.meta || result.meta.changes === 0) {
      await cleanupUnreferencedOriginal(env, originalKey);
      return errorResponse(request, env, 'photo not found', 404);
    }
  } catch (err) {
    await cleanupUnreferencedOriginal(env, originalKey);
    throw err;
  }

  if (photo.original_key && photo.original_key !== originalKey) {
    await deleteMediaObjects(env, [photo.original_key]);
  }
  await clearApiCache(request);

  return jsonResponse(request, env, {
    success: true,
    has_original: true,
    original_filename: originalFilename,
    original_mime: originalMime,
    original_size: originalSize,
  });
}

export async function downloadPhotoOriginal(request, env, params) {
  const photoId = Number.parseInt(params.id, 10);
  if (!Number.isInteger(photoId) || photoId < 1) {
    return errorResponse(request, env, 'invalid photo id', 400);
  }

  const photo = await findPhotoById(env, photoId);
  if (!photo || !photo.original_key) {
    return errorResponse(request, env, 'original file not found', 404);
  }

  const object = await getMediaObject(env, photo.original_key);
  if (!object) {
    return errorResponse(request, env, 'original file missing in storage', 404);
  }

  const filename = photo.original_filename || photo.original_key.split('/').pop() || 'original';
  const headers = new Headers(corsHeaders(request, env));
  const contentType = photo.original_mime || object.httpMetadata?.contentType || inferContentType(filename);
  headers.set('Content-Type', contentType);
  headers.set('Content-Length', String(object.size));
  headers.set('Content-Disposition', contentDispositionAttachment(filename));
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Content-Type-Options', 'nosniff');

  return new Response(object.body, { status: 200, headers });
}

export async function uploadPhoto(request, env) {
  const formData = await request.formData();
  const photoFile = formData.get('photo');
  const thumbFile = formData.get('thumb');
  const rawFile = formData.get('raw');
  const lbFile = formData.get('lb');
  const originalKeyRaw = formData.get('originalKey');
  const originalKey = typeof originalKeyRaw === 'string' && originalKeyRaw.trim() ? originalKeyRaw.trim() : null;
  const originalFilename = originalKey ? sanitizeOriginalFilename(formData.get('originalFilename')) : null;
  const originalMime = originalKey
    ? (String(formData.get('originalMime') || '').split(';')[0].trim().slice(0, 120) || inferContentType(originalFilename))
    : null;
  let originalSize = null;

  const { data, errors } = validatePhotoFields(formData);

  if (!isFileLike(photoFile, 'image/') || !isFileLike(thumbFile, 'image/')) {
    errors.push('missing processed image assets');
  }

  if (lbFile && !isFileLike(lbFile, 'image/')) errors.push('lb field must be a valid image file');
  if (photoFile?.size > MAX_IMAGE_SIZE) errors.push(`photo exceeds ${MAX_IMAGE_SIZE / 1024 / 1024}MB limit`);
  if (thumbFile?.size > MAX_IMAGE_SIZE) errors.push(`thumbnail exceeds ${MAX_IMAGE_SIZE / 1024 / 1024}MB limit`);
  if (rawFile?.size > MAX_IMAGE_SIZE) errors.push(`raw photo exceeds ${MAX_IMAGE_SIZE / 1024 / 1024}MB limit`);
  if (lbFile?.size > MAX_IMAGE_SIZE) errors.push(`lightbox photo exceeds ${MAX_IMAGE_SIZE / 1024 / 1024}MB limit`);

  if (originalKey) {
    if (!isValidMediaKey(originalKey) || !isOriginalKey(originalKey)) {
      errors.push('invalid originalKey');
    } else {
      const head = await headMediaObject(env, originalKey);
      if (!head) {
        errors.push('uploaded original file not found in storage');
      } else {
        originalSize = head.size;
      }
    }
  }

  if (errors.length > 0) {
    if (originalKey) await cleanupUnreferencedOriginal(env, originalKey);
    return jsonResponse(request, env, { error: 'validation failed', details: errors }, { status: 400 });
  }

  const photoKey = makeMediaKey('photos', 'webp');
  const thumbKey = makeMediaKey('thumbs', 'webp');
  let rawKey = null;
  let lbKey = null;
  const createdKeys = [];
  let result;

  try {
    const puts = [
      putMediaObject(env, photoKey, await photoFile.arrayBuffer(), { contentType: 'image/webp' }),
      putMediaObject(env, thumbKey, await thumbFile.arrayBuffer(), { contentType: 'image/webp' }),
    ];
    createdKeys.push(photoKey, thumbKey);

    if (rawFile && rawFile.size > 0) {
      const rawExt = extensionForContentType(rawFile.type, 'jpg');
      rawKey = makeMediaKey('photos-raw', rawExt);
      createdKeys.push(rawKey);
      puts.push(
        putMediaObject(env, rawKey, await rawFile.arrayBuffer(), {
          contentType: rawFile.type || 'image/jpeg',
        })
      );
    }

    if (lbFile && lbFile.size > 0) {
      lbKey = makeMediaKey('photos-lb', 'webp');
      createdKeys.push(lbKey);
      puts.push(putMediaObject(env, lbKey, await lbFile.arrayBuffer(), { contentType: 'image/webp' }));
    }

    await Promise.all(puts);

    result = await insertPhotoRecord(env, {
      title: data.title,
      photoKey,
      thumbKey,
      rawKey,
      lbKey,
      aspectRatio: data.aspectRatio,
      category: data.category,
      location: data.location,
      date: data.date,
      desc: data.desc,
      heroSlide: data.heroSlide,
      isHidden: formData.get('isHidden') === 'true' ? 1 : 0,
      originalKey,
      originalFilename,
      originalMime,
      originalSize,
    });
  } catch (err) {
    await deleteMediaObjects(env, createdKeys);
    if (originalKey) await cleanupUnreferencedOriginal(env, originalKey);
    throw err;
  }

  await clearApiCache(request);

  return jsonResponse(request, env, {
    success: true,
    photo: publicPhoto(
      request,
      {
        id: result.meta.last_row_id,
        title: data.title,
        src: photoKey,
        thumb: thumbKey,
        raw_src: rawKey,
        lb_src: lbKey,
        aspect_ratio: data.aspectRatio,
        category: data.category,
        location: data.location,
        date: data.date,
        desc: data.desc,
        hero_slide: data.heroSlide,
        is_hidden: formData.get('isHidden') === 'true' ? 1 : 0,
        original_key: originalKey,
        original_filename: originalFilename,
        original_mime: originalMime,
        original_size: originalSize,
      },
      true
    ),
  });
}

export async function uploadVideo(request, env) {
  const formData = await request.formData();
  const videoFile = formData.get('video');
  const posterFile = formData.get('poster');
  const { data, errors } = validateVideoFields(formData);

  if (!isFileLike(videoFile, 'video/')) {
    errors.push('missing video asset');
  }

  if (!isFileLike(posterFile, 'image/')) {
    errors.push('missing poster image asset');
  }

  if (videoFile?.size > MAX_VIDEO_SIZE) errors.push(`video exceeds ${MAX_VIDEO_SIZE / 1024 / 1024}MB limit`);
  if (posterFile?.size > MAX_IMAGE_SIZE) errors.push(`poster exceeds ${MAX_IMAGE_SIZE / 1024 / 1024}MB limit`);

  if (errors.length > 0) {
    return jsonResponse(request, env, { error: 'validation failed', details: errors }, { status: 400 });
  }

  const videoExt = extensionForContentType(videoFile.type, 'mp4');
  const videoKey = makeMediaKey('videos', videoExt);
  const posterKey = makeMediaKey('posters', 'webp');
  let result;

  try {
    await Promise.all([
      putMediaObject(env, videoKey, videoFile, { contentType: videoFile.type || 'video/mp4' }),
      putMediaObject(env, posterKey, await posterFile.arrayBuffer(), { contentType: 'image/webp' }),
    ]);

    result = await insertVideoRecord(env, {
      title: data.title,
      videoKey,
      posterKey,
      aspectRatio: data.aspectRatio,
      location: data.location,
      date: data.date,
      desc: data.desc,
      music: data.music,
      isHidden: formData.get('isHidden') === 'true' ? 1 : 0,
    });
  } catch (err) {
    await deleteMediaObjects(env, [videoKey, posterKey]);
    throw err;
  }

  await clearApiCache(request);

  return jsonResponse(request, env, {
    success: true,
    video: publicVideo(
      request,
      {
        id: result.meta.last_row_id,
        title: data.title,
        src: videoKey,
        poster: posterKey,
        aspect_ratio: data.aspectRatio,
        location: data.location,
        date: data.date,
        desc: data.desc,
        music: data.music,
        is_hidden: formData.get('isHidden') === 'true' ? 1 : 0,
      },
      true
    ),
  });
}

export async function updatePhoto(request, env, params) {
  const photoId = Number.parseInt(params.id, 10);
  if (!Number.isInteger(photoId) || photoId < 1) {
    return errorResponse(request, env, 'invalid photo id', 400);
  }

  const json = await request.json();
  const errors = [];

  const title = cleanText(json.title, 'title', errors, { required: false });
  const category = cleanText(json.category, 'category', errors);
  const location = cleanText(json.location, 'location', errors);
  const date = cleanText(json.date, 'date', errors);
  const desc = cleanText(json.desc, 'desc', errors);
  const aspectRatio = parseAspectRatio(json.aspectRatio, errors);
  const heroSlide = json.heroSlide === true || json.heroSlide === 1 || json.heroSlide === 'true' ? 1 : 0;
  const isHidden = parseOptionalHidden(json.isHidden);

  if (!ALLOWED_CATEGORIES.has(category)) {
    errors.push('category is not supported');
  }

  if (errors.length > 0) {
    return jsonResponse(request, env, { error: 'validation failed', details: errors }, { status: 400 });
  }

  const result = await updatePhotoRecord(env, photoId, {
    title,
    category,
    location,
    date,
    desc,
    aspectRatio,
    heroSlide,
    isHidden,
  });

  if (result.meta.changes === 0) {
    return errorResponse(request, env, 'photo not found', 404);
  }

  await clearApiCache(request);
  return jsonResponse(request, env, { success: true });
}

export async function updateVideo(request, env, params) {
  const videoId = Number.parseInt(params.id, 10);
  if (!Number.isInteger(videoId) || videoId < 1) {
    return errorResponse(request, env, 'invalid video id', 400);
  }

  const json = await request.json();
  const errors = [];

  const title = cleanText(json.title, 'title', errors, { required: false });
  const location = cleanText(json.location, 'location', errors);
  const date = cleanText(json.date, 'date', errors);
  const desc = cleanText(json.desc, 'desc', errors);
  const aspectRatio = parseAspectRatio(json.aspectRatio, errors);
  const music = cleanText(json.music, 'music', errors, { max: 200 });
  const isHidden = parseOptionalHidden(json.isHidden);

  if (errors.length > 0) {
    return jsonResponse(request, env, { error: 'validation failed', details: errors }, { status: 400 });
  }

  const result = await updateVideoRecord(env, videoId, {
    title,
    location,
    date,
    desc,
    aspectRatio,
    music,
    isHidden,
  });

  if (result.meta.changes === 0) {
    return errorResponse(request, env, 'video not found', 404);
  }

  await clearApiCache(request);
  return jsonResponse(request, env, { success: true });
}

export async function purgeCache(request, env) {
  const purgedCount = await clearApiCache(request);
  return jsonResponse(request, env, { success: true, purgedCount });
}

export async function sortDatabase(request, env) {
  function parsePhotoDate(dateStr) {
    if (!dateStr) return null;
    const cleanStr = dateStr.trim().toLowerCase();
    const months = new Map([
      ['jan', 0], ['feb', 1], ['mar', 2], ['apr', 3], ['may', 4], ['jun', 5],
      ['jul', 6], ['aug', 7], ['sep', 8], ['oct', 9], ['nov', 10], ['dec', 11],
      ['january', 0], ['february', 1], ['march', 2], ['april', 3], ['june', 5],
      ['july', 6], ['august', 7], ['september', 8], ['october', 9], ['november', 10], ['december', 11],
    ]);
    const matchMDY = cleanStr.match(/([a-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
    if (matchMDY && months.has(matchMDY[1])) {
      return new Date(Date.UTC(parseInt(matchMDY[3], 10), months.get(matchMDY[1]), parseInt(matchMDY[2], 10)));
    }
    const d = new Date(cleanStr);
    if (!isNaN(d.getTime())) return d;
    if (/^\d{4}$/.test(cleanStr)) {
      return new Date(`${cleanStr}-01-01`);
    }
    return null;
  }

  const photos = await getAllPhotosForSorting(env);
  photos.sort((a, b) => {
    const dateA = parsePhotoDate(a.date);
    const dateB = parsePhotoDate(b.date);
    if (dateA && dateB) return dateB - dateA;
    if (dateA) return -1;
    if (dateB) return 1;
    return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
  });

  await batchUpdatePhotosSortOrder(
    env,
    photos.map((photo, index) => ({ id: photo.id, sortOrder: index + 1 }))
  );

  const videos = await getAllVideosForSorting(env);
  videos.sort((a, b) => {
    const dateA = parsePhotoDate(a.date);
    const dateB = parsePhotoDate(b.date);
    if (dateA && dateB) return dateB - dateA;
    if (dateA) return -1;
    if (dateB) return 1;
    return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
  });

  await batchUpdateVideosSortOrder(
    env,
    videos.map((video, index) => ({ id: video.id, sortOrder: index + 1 }))
  );

  await clearApiCache(request);

  return jsonResponse(request, env, {
    success: true,
    sortedPhotos: photos.length,
    sortedVideos: videos.length,
  });
}

export async function replacePhotoFile(request, env, params) {
  const photoId = Number.parseInt(params.id, 10);
  if (!Number.isInteger(photoId) || photoId < 1) {
    return errorResponse(request, env, 'invalid photo id', 400);
  }

  const formData = await request.formData();
  const photoFile = formData.get('photo');
  const thumbFile = formData.get('thumb');
  const rawFile = formData.get('raw');
  const lbFile = formData.get('lb');
  const originalKeyRaw = formData.get('originalKey');
  const newOriginalKey = typeof originalKeyRaw === 'string' && originalKeyRaw.trim() ? originalKeyRaw.trim() : null;
  const newOriginalFilename = newOriginalKey ? sanitizeOriginalFilename(formData.get('originalFilename')) : null;
  const newOriginalMime = newOriginalKey
    ? (String(formData.get('originalMime') || '').split(';')[0].trim().slice(0, 120) || inferContentType(newOriginalFilename))
    : null;
  let newOriginalSize = null;

  const errors = [];
  const aspectRatio = parseAspectRatio(formData.get('aspectRatio'), errors);
  if (!photoFile || !thumbFile) {
    errors.push('missing processed image assets');
  } else {
    if (!isFileLike(photoFile, 'image/')) {
      errors.push('photo field must be a valid image file');
    }
    if (!isFileLike(thumbFile, 'image/')) {
      errors.push('thumb field must be a valid image file');
    }
  }

  if (rawFile && !isFileLike(rawFile, 'image/')) {
    errors.push('raw field must be a valid image file');
  }

  if (lbFile && !isFileLike(lbFile, 'image/')) {
    errors.push('lb field must be a valid image file');
  }

  if (photoFile?.size > MAX_IMAGE_SIZE) errors.push(`photo exceeds ${MAX_IMAGE_SIZE / 1024 / 1024}MB limit`);
  if (thumbFile?.size > MAX_IMAGE_SIZE) errors.push(`thumbnail exceeds ${MAX_IMAGE_SIZE / 1024 / 1024}MB limit`);
  if (rawFile?.size > MAX_IMAGE_SIZE) errors.push(`raw photo exceeds ${MAX_IMAGE_SIZE / 1024 / 1024}MB limit`);
  if (lbFile?.size > MAX_IMAGE_SIZE) errors.push(`lightbox photo exceeds ${MAX_IMAGE_SIZE / 1024 / 1024}MB limit`);

  if (newOriginalKey) {
    if (!isValidMediaKey(newOriginalKey) || !isOriginalKey(newOriginalKey)) {
      errors.push('invalid originalKey');
    } else {
      const head = await headMediaObject(env, newOriginalKey);
      if (!head) {
        errors.push('uploaded original file not found in storage');
      } else {
        newOriginalSize = head.size;
      }
    }
  }

  if (errors.length > 0) {
    if (newOriginalKey) await cleanupUnreferencedOriginal(env, newOriginalKey);
    return jsonResponse(request, env, { error: 'validation failed', details: errors }, { status: 400 });
  }

  const photo = await findPhotoById(env, photoId);
  if (!photo || photo.deleted_at) {
    if (newOriginalKey) await cleanupUnreferencedOriginal(env, newOriginalKey);
    return errorResponse(request, env, 'photo record not found', 404);
  }

  const newPhotoKey = makeMediaKey('photos', 'webp');
  const newThumbKey = makeMediaKey('thumbs', 'webp');
  let newRawKey = null;
  let newLbKey = null;
  const createdKeys = [newPhotoKey, newThumbKey];

  try {
    const puts = [
      putMediaObject(env, newPhotoKey, await photoFile.arrayBuffer(), { contentType: 'image/webp' }),
      putMediaObject(env, newThumbKey, await thumbFile.arrayBuffer(), { contentType: 'image/webp' }),
    ];

    if (rawFile && rawFile.size > 0) {
      const rawExt = extensionForContentType(rawFile.type, 'jpg');
      newRawKey = makeMediaKey('photos-raw', rawExt);
      createdKeys.push(newRawKey);
      puts.push(
        putMediaObject(env, newRawKey, await rawFile.arrayBuffer(), {
          contentType: rawFile.type || 'image/jpeg',
        })
      );
    }

    if (lbFile && lbFile.size > 0) {
      newLbKey = makeMediaKey('photos-lb', 'webp');
      createdKeys.push(newLbKey);
      puts.push(putMediaObject(env, newLbKey, await lbFile.arrayBuffer(), { contentType: 'image/webp' }));
    }

    await Promise.all(puts);

    await updatePhotoMediaKeys(env, photoId, {
      aspectRatio,
      photoKey: newPhotoKey,
      thumbKey: newThumbKey,
      rawKey: newRawKey,
      lbKey: newLbKey,
      originalKey: newOriginalKey,
      originalFilename: newOriginalFilename,
      originalMime: newOriginalMime,
      originalSize: newOriginalSize,
    });
  } catch (err) {
    await deleteMediaObjects(env, createdKeys);
    if (newOriginalKey) await cleanupUnreferencedOriginal(env, newOriginalKey);
    throw err;
  }

  const oldKeys = [
    mediaKey(photo.src),
    mediaKey(photo.thumb),
    mediaKey(photo.raw_src),
    mediaKey(photo.lb_src),
  ];
  if (newOriginalKey && photo.original_key && photo.original_key !== newOriginalKey) {
    oldKeys.push(photo.original_key);
  }
  await deleteMediaObjects(env, oldKeys);
  await clearApiCache(request);

  return jsonResponse(request, env, { success: true });
}

export async function handleViewCount(request, env) {
  if (!env.COUNTER_DO) {
    return errorResponse(request, env, 'durable object binding missing', 500);
  }
  const id = env.COUNTER_DO.idFromName('global-counter');
  const stub = env.COUNTER_DO.get(id);

  const doRes = await stub.fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.body,
  });

  const data = await doRes.json();
  return jsonResponse(request, env, data);
}
