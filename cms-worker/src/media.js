export function mediaUrl(request, keyOrUrl) {
  if (!keyOrUrl) return '';

  try {
    const parsed = new URL(keyOrUrl);
    if (parsed.pathname.startsWith('/media/')) {
      return `${new URL(request.url).origin}${parsed.pathname}`;
    }
    return keyOrUrl;
  } catch {
    return `${new URL(request.url).origin}/media/${encodeURI(keyOrUrl)}`;
  }
}

export function mediaKey(keyOrUrl) {
  if (!keyOrUrl) return null;

  try {
    const parsed = new URL(keyOrUrl);
    if (parsed.pathname.startsWith('/media/')) {
      return decodeURIComponent(parsed.pathname.slice('/media/'.length));
    }
    return null;
  } catch {
    return keyOrUrl;
  }
}

export function isOriginalKey(key) {
  return typeof key === 'string' && key.toLowerCase().startsWith('originals/');
}

export function sanitizeOriginalFilename(name) {
  const cleaned = String(name || '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[/\\:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'original';
  }
  return cleaned.slice(0, 200);
}

export function makeOriginalKey(filename) {
  const safe = sanitizeOriginalFilename(filename);
  const dot = safe.lastIndexOf('.');
  let ext = 'bin';
  if (dot > 0 && dot < safe.length - 1) {
    const rawExt = safe.slice(dot + 1).toLowerCase();
    if (/^[a-z0-9]{1,10}$/.test(rawExt)) {
      ext = rawExt;
    }
  }
  return `originals/${crypto.randomUUID()}.${ext}`;
}

export function contentDispositionAttachment(filename) {
  const safe = sanitizeOriginalFilename(filename);
  const asciiFallback = safe.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_') || 'original';
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export function publicPhoto(request, row, isAdmin = false) {
  const out = {
    id: row.id,
    title: row.title,
    src: mediaUrl(request, row.src),
    thumb: mediaUrl(request, row.thumb),
    raw_src: row.raw_src ? mediaUrl(request, row.raw_src) : null,
    lb_src: row.lb_src ? mediaUrl(request, row.lb_src) : null,
    aspect_ratio: row.aspect_ratio,
    category: row.category,
    location: row.location,
    date: row.date,
    desc: row.desc,
    hero_slide: row.hero_slide,
    created_at: row.created_at,
  };

  if (isAdmin) {
    out.is_hidden = row.is_hidden ? 1 : 0;
    out.has_original = Boolean(row.original_key);
    out.original_filename = row.original_filename || null;
    out.original_mime = row.original_mime || null;
    out.original_size = row.original_size ?? null;
    if (row.deleted_at) {
      out.deleted_at = row.deleted_at;
    }
  }

  return out;
}

export function publicVideo(request, row, isAdmin = false) {
  const out = {
    id: row.id,
    title: row.title,
    src: mediaUrl(request, row.src),
    poster: mediaUrl(request, row.poster),
    aspect_ratio: row.aspect_ratio,
    location: row.location,
    date: row.date,
    desc: row.desc,
    music: row.music,
    created_at: row.created_at,
  };

  if (isAdmin) {
    out.is_hidden = row.is_hidden ? 1 : 0;
    if (row.deleted_at) {
      out.deleted_at = row.deleted_at;
    }
  }

  return out;
}

export function inferContentType(fileKey) {
  const lower = String(fileKey || '').toLowerCase();
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.dng')) return 'image/x-adobe-dng';
  if (lower.endsWith('.tif') || lower.endsWith('.tiff')) return 'image/tiff';
  if (lower.endsWith('.heic')) return 'image/heic';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  return 'application/octet-stream';
}

export function extensionForContentType(contentType, fallback) {
  const cleanType = (contentType || '').split(';')[0].toLowerCase();
  switch (cleanType) {
    case 'image/webp': return 'webp';
    case 'video/mp4': return 'mp4';
    case 'video/webm': return 'webm';
    case 'video/quicktime': return 'mov';
    default: return fallback;
  }
}

export function makeMediaKey(folder, extension) {
  return `${folder}/${crypto.randomUUID()}.${extension}`;
}
