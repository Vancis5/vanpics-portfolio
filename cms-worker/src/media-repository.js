export async function clearMediaCache(request, keys) {
  const filtered = Array.isArray(keys) ? [...new Set(keys.filter(Boolean))] : [keys].filter(Boolean);
  if (filtered.length === 0) return;
  try {
    const cache = caches.default;
    const origin = new URL(request.url).origin;
    await Promise.all(
      filtered.map((key) => cache.delete(new Request(`${origin}/media/${encodeURI(key)}`, { method: 'GET' })))
    );
  } catch (err) {
    console.error('Failed to clear media cache:', err);
  }
}

export async function clearApiCache(request) {
  let purgedCount = 0;
  try {
    const cache = caches.default;
    const origin = new URL(request.url).origin;
    const limits = [50, 100, 500];
    const offsets = [0, 50, 100, 200, 300, 400];
    const urls = [`${origin}/api/photos`, `${origin}/api/videos`];
    for (const limit of limits) {
      for (const offset of offsets) {
        urls.push(`${origin}/api/photos?limit=${limit}&offset=${offset}`);
        urls.push(`${origin}/api/videos?limit=${limit}&offset=${offset}`);
      }
    }
    for (const url of urls) {
      const deleted = await cache.delete(new Request(url, { method: 'GET' }));
      if (deleted) purgedCount++;
    }
  } catch (err) {
    console.error('Failed to clear cache:', err);
  }
  return purgedCount;
}

// ── R2 Storage Operations ──

export async function getMediaObject(env, key, rangeOptions) {
  return env.MEDIA_BUCKET.get(key, rangeOptions ? { range: rangeOptions } : undefined);
}

export async function headMediaObject(env, key) {
  return env.MEDIA_BUCKET.head(key);
}

export async function putMediaObject(env, key, data, { contentType, cacheControl = 'public, max-age=31536000, immutable' }) {
  return env.MEDIA_BUCKET.put(key, data, {
    httpMetadata: { contentType, cacheControl },
  });
}

export async function deleteMediaObjects(env, keys) {
  const filtered = Array.isArray(keys) ? [...new Set(keys.filter(Boolean))] : [keys].filter(Boolean);
  if (filtered.length === 0) return;
  try {
    await env.MEDIA_BUCKET.delete(filtered);
  } catch (err) {
    console.error('Failed to delete R2 objects:', err);
  }
}

export async function createOriginalMultipartUpload(env, key, { contentType, originalFilename }) {
  return env.MEDIA_BUCKET.createMultipartUpload(key, {
    httpMetadata: {
      contentType: contentType || 'application/octet-stream',
      cacheControl: 'private, no-store',
    },
    customMetadata: {
      originalFilename: originalFilename || 'original',
    },
  });
}

export async function uploadOriginalPart(env, key, uploadId, partNumber, bodyBuffer) {
  const upload = env.MEDIA_BUCKET.resumeMultipartUpload(key, uploadId);
  return upload.uploadPart(partNumber, bodyBuffer);
}

export async function completeOriginalMultipartUpload(env, key, uploadId, parts) {
  const upload = env.MEDIA_BUCKET.resumeMultipartUpload(key, uploadId);
  return upload.complete(parts);
}

export async function abortOriginalMultipartUpload(env, key, uploadId) {
  const upload = env.MEDIA_BUCKET.resumeMultipartUpload(key, uploadId);
  return upload.abort();
}

// ── D1 SQL Operations ──

export async function fetchPhotos(env, limit, offset, includeHidden = false) {
  const where = includeHidden ? 'WHERE deleted_at IS NULL' : 'WHERE deleted_at IS NULL AND is_hidden = 0';
  const [listResult, countResult] = await env.DB.batch([
    env.DB.prepare(
      `SELECT id, title, src, thumb, raw_src, lb_src, aspect_ratio, category, location, date, \`desc\`, hero_slide,
              is_hidden, original_key, original_filename, original_mime, original_size, created_at
       FROM photos
       ${where}
       ORDER BY sort_order ASC, created_at DESC, id DESC
       LIMIT ? OFFSET ?`
    ).bind(limit, offset),
    env.DB.prepare(`SELECT COUNT(*) AS total FROM photos ${where}`)
  ]);

  return {
    rows: listResult.results || [],
    total: countResult.results?.[0]?.total || 0,
  };
}

export async function fetchVideos(env, limit, offset, includeHidden = false) {
  const where = includeHidden ? 'WHERE deleted_at IS NULL' : 'WHERE deleted_at IS NULL AND is_hidden = 0';
  const [listResult, countResult] = await env.DB.batch([
    env.DB.prepare(
      `SELECT id, title, src, poster, aspect_ratio, location, date, \`desc\`, music, is_hidden, created_at
       FROM videos
       ${where}
       ORDER BY sort_order ASC, created_at DESC, id DESC
       LIMIT ? OFFSET ?`
    ).bind(limit, offset),
    env.DB.prepare(`SELECT COUNT(*) AS total FROM videos ${where}`)
  ]);

  return {
    rows: listResult.results || [],
    total: countResult.results?.[0]?.total || 0,
  };
}

export async function findPhotoById(env, photoId) {
  return env.DB.prepare(
    `SELECT id, src, thumb, raw_src, lb_src, original_key, original_filename, original_mime, original_size, is_hidden, deleted_at
     FROM photos WHERE id = ?`
  ).bind(photoId).first();
}

export async function findVideoById(env, videoId) {
  return env.DB.prepare(
    `SELECT id, src, poster, is_hidden, deleted_at FROM videos WHERE id = ?`
  ).bind(videoId).first();
}

export async function isOriginalKeyReferenced(env, originalKey) {
  const row = await env.DB.prepare('SELECT 1 AS found FROM photos WHERE original_key = ? LIMIT 1')
    .bind(originalKey)
    .first();
  return Boolean(row);
}

export async function softDeletePhotoRecord(env, photoId) {
  return env.DB.prepare("UPDATE photos SET deleted_at = datetime('now') WHERE id = ? AND deleted_at IS NULL")
    .bind(photoId)
    .run();
}

export async function softDeleteVideoRecord(env, videoId) {
  return env.DB.prepare("UPDATE videos SET deleted_at = datetime('now') WHERE id = ? AND deleted_at IS NULL")
    .bind(videoId)
    .run();
}

export async function restorePhotoRecord(env, photoId) {
  return env.DB.prepare('UPDATE photos SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL')
    .bind(photoId)
    .run();
}

export async function restoreVideoRecord(env, videoId) {
  return env.DB.prepare('UPDATE videos SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL')
    .bind(videoId)
    .run();
}

export async function fetchTrashedPhotos(env) {
  const { results } = await env.DB.prepare(
    `SELECT id, title, src, thumb, raw_src, lb_src, aspect_ratio, category, location, date, \`desc\`, hero_slide,
            is_hidden, original_key, original_filename, original_mime, original_size, deleted_at, created_at
     FROM photos
     WHERE deleted_at IS NOT NULL
     ORDER BY deleted_at DESC, id DESC`
  ).all();
  return results || [];
}

export async function fetchTrashedVideos(env) {
  const { results } = await env.DB.prepare(
    `SELECT id, title, src, poster, aspect_ratio, location, date, \`desc\`, music, is_hidden, deleted_at, created_at
     FROM videos
     WHERE deleted_at IS NOT NULL
     ORDER BY deleted_at DESC, id DESC`
  ).all();
  return results || [];
}

export async function permanentlyDeletePhotoRecord(env, photoId) {
  return env.DB.prepare('DELETE FROM photos WHERE id = ? AND deleted_at IS NOT NULL')
    .bind(photoId)
    .run();
}

export async function permanentlyDeleteVideoRecord(env, videoId) {
  return env.DB.prepare('DELETE FROM videos WHERE id = ? AND deleted_at IS NOT NULL')
    .bind(videoId)
    .run();
}

export async function insertPhotoRecord(env, photoData) {
  return env.DB.prepare(
    `INSERT INTO photos (title, src, thumb, raw_src, lb_src, aspect_ratio, category, location, date, \`desc\`, hero_slide,
                         is_hidden, original_key, original_filename, original_mime, original_size)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    photoData.title,
    photoData.photoKey,
    photoData.thumbKey,
    photoData.rawKey,
    photoData.lbKey ?? null,
    photoData.aspectRatio,
    photoData.category,
    photoData.location,
    photoData.date,
    photoData.desc,
    photoData.heroSlide,
    photoData.isHidden ? 1 : 0,
    photoData.originalKey ?? null,
    photoData.originalFilename ?? null,
    photoData.originalMime ?? null,
    photoData.originalSize ?? null
  ).run();
}

export async function insertVideoRecord(env, videoData) {
  return env.DB.prepare(
    `INSERT INTO videos (title, src, poster, aspect_ratio, location, date, \`desc\`, music, is_hidden)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    videoData.title,
    videoData.videoKey,
    videoData.posterKey,
    videoData.aspectRatio,
    videoData.location,
    videoData.date,
    videoData.desc,
    videoData.music,
    videoData.isHidden ? 1 : 0
  ).run();
}

export async function updatePhotoRecord(env, photoId, photoData) {
  return env.DB.prepare(
    `UPDATE photos
     SET title = ?, category = ?, location = ?, date = ?, \`desc\` = ?, aspect_ratio = ?, hero_slide = ?,
         is_hidden = COALESCE(?, is_hidden)
     WHERE id = ? AND deleted_at IS NULL`
  ).bind(
    photoData.title,
    photoData.category,
    photoData.location,
    photoData.date,
    photoData.desc,
    photoData.aspectRatio,
    photoData.heroSlide,
    photoData.isHidden,
    photoId
  ).run();
}

export async function updateVideoRecord(env, videoId, videoData) {
  return env.DB.prepare(
    `UPDATE videos
     SET title = ?, location = ?, date = ?, \`desc\` = ?, aspect_ratio = ?, music = ?,
         is_hidden = COALESCE(?, is_hidden)
     WHERE id = ? AND deleted_at IS NULL`
  ).bind(
    videoData.title,
    videoData.location,
    videoData.date,
    videoData.desc,
    videoData.aspectRatio,
    videoData.music,
    videoData.isHidden,
    videoId
  ).run();
}

// lbKey is always written (NULL when the edit carried no lightbox tier) so a stale lb_src
// can never keep pointing at the previous image. Original columns are only updated when a
// new originalKey is supplied; otherwise existing original metadata is preserved.
export async function updatePhotoMediaKeys(
  env,
  photoId,
  { aspectRatio, photoKey, thumbKey, rawKey, lbKey, originalKey, originalFilename, originalMime, originalSize }
) {
  if (originalKey) {
    return env.DB.prepare(
      `UPDATE photos
       SET aspect_ratio = ?, src = ?, thumb = ?, raw_src = ?, lb_src = ?,
           original_key = ?, original_filename = ?, original_mime = ?, original_size = ?
       WHERE id = ? AND deleted_at IS NULL`
    ).bind(
      aspectRatio,
      photoKey,
      thumbKey,
      rawKey ?? null,
      lbKey ?? null,
      originalKey,
      originalFilename ?? null,
      originalMime ?? null,
      originalSize ?? null,
      photoId
    ).run();
  }

  return env.DB.prepare(
    `UPDATE photos
     SET aspect_ratio = ?, src = ?, thumb = ?, raw_src = ?, lb_src = ?
     WHERE id = ? AND deleted_at IS NULL`
  ).bind(aspectRatio, photoKey, thumbKey, rawKey ?? null, lbKey ?? null, photoId).run();
}

export async function attachPhotoOriginalRecord(env, photoId, { originalKey, originalFilename, originalMime, originalSize }) {
  return env.DB.prepare(
    `UPDATE photos
     SET original_key = ?, original_filename = ?, original_mime = ?, original_size = ?
     WHERE id = ? AND deleted_at IS NULL`
  ).bind(originalKey, originalFilename, originalMime, originalSize, photoId).run();
}

export async function getAllPhotosForSorting(env) {
  const { results } = await env.DB.prepare('SELECT id, date, created_at FROM photos').all();
  return results;
}

export async function batchUpdatePhotosSortOrder(env, photoUpdates) {
  const statements = photoUpdates.map(({ id, sortOrder }) =>
    env.DB.prepare('UPDATE photos SET sort_order = ? WHERE id = ?').bind(sortOrder, id)
  );
  if (statements.length > 0) {
    await env.DB.batch(statements);
  }
}

export async function getAllVideosForSorting(env) {
  const { results } = await env.DB.prepare('SELECT id, date, created_at FROM videos').all();
  return results;
}

export async function batchUpdateVideosSortOrder(env, videoUpdates) {
  const statements = videoUpdates.map(({ id, sortOrder }) =>
    env.DB.prepare('UPDATE videos SET sort_order = ? WHERE id = ?').bind(sortOrder, id)
  );
  if (statements.length > 0) {
    await env.DB.batch(statements);
  }
}
