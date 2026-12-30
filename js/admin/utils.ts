export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || (import.meta.env.DEV ? '' : 'https://vanpics-cms-api.lorzanofrancisevan.workers.dev');

// Client-side file size limits (match worker limits)
export const MAX_IMAGE_BYTES = 30 * 1024 * 1024;  // 30 MB
export const MAX_VIDEO_BYTES = 60 * 1024 * 1024; // 60 MB (prevents 128MB worker RAM exhaustion on multipart buffering)
export const MAX_ORIGINAL_BYTES = 500 * 1024 * 1024; // 500 MB (multipart upload to R2)

// Local placeholder data URI (no external requests)
export const PLACEHOLDER_SRC = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" fill="%23222"><rect width="100" height="100"/><text x="50" y="55" text-anchor="middle" fill="%23555" font-size="11" font-family="monospace">no img</text></svg>');

export function escapeHtml(str: string | null | undefined): string {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}

export function unescapeHtml(str: string | null | undefined): string {
  if (!str) return '';
  let text = str;
  if (typeof document !== 'undefined') {
    let prev = '';
    while (text !== prev && /&[a-zA-Z0-9#]+;/.test(text)) {
      prev = text;
      const doc = new DOMParser().parseFromString(text, 'text/html');
      text = doc.documentElement.textContent || text;
    }
    return text;
  }
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#039;/g, "'")
    .replace(/&#96;/g, '`');
}

export function plaintextToHtml(text: string | null | undefined): string {
  if (!text) return '';
  
  // 1. Escape angle brackets only; cms-worker's sanitizeDesc handles entity escaping
  let escaped = text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  
  const links: string[] = [];
  // 2. Convert Markdown links [Text](URL) to placeholder tokens
  let html = escaped.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_match: string, label: string, url: string) => {
    links.push(`<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    return `___LINK_PLACEHOLDER_${links.length - 1}___`;
  });
  
  // 3. Convert remaining raw URLs to placeholder tokens
  html = html.replace(/(https?:\/\/(?:(?!&lt;|&gt;)[^\s<])+)/g, (match: string) => {
    links.push(`<a href="${match}" target="_blank" rel="noopener noreferrer">${match}</a>`);
    return `___LINK_PLACEHOLDER_${links.length - 1}___`;
  });

  // 4. Restore all link tokens in order
  for (let i = 0; i < links.length; i++) {
    html = html.replace(`___LINK_PLACEHOLDER_${i}___`, links[i]);
  }

  // 5. Convert single newlines to <br>
  html = html.replace(/\r?\n/g, ' <br> ');
  
  return html.trim();
}

export function htmlToPlaintext(html: string | null | undefined): string {
  if (!html) return '';
  
  let text = html;
  
  // 1. Convert <a href="URL" ...>Text</a> to [Text](URL)
  text = text.replace(/&lt;a\s+(?:[^&gt;]*?\s+)?href=(['"])(.*?)\1[^&gt;]*?&gt;(.*?)&lt;\/a&gt;/gi, (_match: string, _quote: string, url: string, label: string) => {
    if (label.trim() === url.trim()) {
      return url;
    }
    return `[${label}](${url})`;
  });
  text = text.replace(/<a\s+(?:[^>]*?\s+)?href=(['"])(.*?)\1[^>]*?>(.*?)<\/a>/gi, (_match: string, _quote: string, url: string, label: string) => {
    if (label.trim() === url.trim()) {
      return url;
    }
    return `[${label}](${url})`;
  });
  
  // 2. Convert <br> or <br/> to \n
  text = text.replace(/<br\s*\/?>/gi, '\n');
  
  // Remove any remaining HTML tags (safety cleanup)
  text = text.replace(/<[^>]*>/g, '');
  
  // Clean up spacing around newlines
  text = text.replace(/ \n /g, '\n').replace(/ \n/g, '\n').replace(/\n /g, '\n');
  
  return unescapeHtml(text).trim();
}

export function getYearFromDate(dateStr: string | null | undefined): string {
  if (!dateStr) return 'undated';
  const match = dateStr.match(/\b(19|20)\d{2}\b/);
  return match ? match[0] : 'undated';
}

export function isUntitled(item: any): boolean {
  const title = (item.title || '').toLowerCase().trim();
  return !title || title === 'untitled';
}

export function parseDate(item: any): Date {
  if (!item) return new Date(0);
  
  const tryParse = (str: string | null | undefined) => {
    if (!str) return NaN;
    let cleaned = String(str).trim()
      .replace(/-/g, '/')
      .replace(/\s+/g, ' ');
    let d = new Date(cleaned);
    if (!isNaN(d.getTime())) return d.getTime();
    
    d = new Date(str);
    if (!isNaN(d.getTime())) return d.getTime();
    
    return NaN;
  };

  // Try item.date FIRST (actual date the photo was taken)
  if (item.date) {
    const val = tryParse(item.date);
    if (!isNaN(val)) return new Date(val);
    
    // Manual fallback for custom formats like "dec 29, 2025"
    const dateStr = String(item.date).trim().toLowerCase();
    const months: Record<string, number> = {
      jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
      jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
      january: 0, february: 1, march: 2, april: 3, june: 5,
      july: 6, august: 7, september: 8, october: 9, november: 10, december: 11
    };
    const matchMonthDayYear = dateStr.match(/([a-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
    if (matchMonthDayYear) {
      const mStr = matchMonthDayYear[1];
      const day = parseInt(matchMonthDayYear[2], 10);
      const year = parseInt(matchMonthDayYear[3], 10);
      const month = months[mStr] !== undefined ? months[mStr] : 0;
      return new Date(year, month, day);
    }
    
    const matchYear = dateStr.match(/\b\d{4}\b/);
    if (matchYear) {
      const year = parseInt(matchYear[0], 10);
      return new Date(year, 0, 1);
    }
  }

  // Fallback to created_at (database upload time)
  if (item.created_at) {
    const val = tryParse(item.created_at);
    if (!isNaN(val)) return new Date(val);
  }
  
  return new Date(0);
}

export function isDngFile(file: File): boolean {
  const name = (file.name || '').toLowerCase();
  const type = (file.type || '').toLowerCase();
  return name.endsWith('.dng') || type === 'image/x-adobe-dng' || type === 'image/dng';
}

export function inferOriginalMime(file: File): string {
  const rawType = (file.type || '').split(';')[0].trim();
  if (rawType) return rawType;
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.dng')) return 'image/x-adobe-dng';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.webp')) return 'image/webp';
  if (name.endsWith('.tif') || name.endsWith('.tiff')) return 'image/tiff';
  if (name.endsWith('.heic')) return 'image/heic';
  if (name.endsWith('.cr2') || name.endsWith('.cr3')) return 'image/x-canon-cr2';
  if (name.endsWith('.nef')) return 'image/x-nikon-nef';
  if (name.endsWith('.arw')) return 'image/x-sony-arw';
  return 'application/octet-stream';
}

export type ConcurrencyResult<T, R> =
  | { item: T; ok: true; value: R }
  | { item: T; ok: false; error: unknown };

export async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<ConcurrencyResult<T, R>[]> {
  if (items.length === 0) return [];
  const results = new Array<ConcurrencyResult<T, R>>(items.length);
  let nextIdx = 0;

  const worker = async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) return;
      const item = items.at(idx)!;
      try {
        const value = await fn(item);
        results.splice(idx, 1, { item, ok: true, value });
      } catch (error) {
        results.splice(idx, 1, { item, ok: false, error });
      }
    }
  };

  const count = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({ length: count }, () => worker()));
  return results;
}

// Scans a DNG binary for the largest embedded JPEG preview (SOI FF D8 FF ... EOI FF D9).
// Returns null if none is found or if the file exceeds 150 MB.
export async function extractEmbeddedJpegFromDng(file: File): Promise<Blob | null> {
  if (file.size > 150 * 1024 * 1024) return null;
  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const len = bytes.length;
    let bestStart = -1;
    let bestEnd = -1;
    let bestLen = 10 * 1024; // ignore tiny thumbnails < 10 KB

    let i = 0;
    while (i < len - 3) {
      if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
        const start = i;
        let j = i + 3;
        // Walk forward until next EOI marker
        while (j < len - 1) {
          if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) {
            const end = j + 2;
            const segLen = end - start;
            if (segLen > bestLen) {
              bestLen = segLen;
              bestStart = start;
              bestEnd = end;
            }
            i = end;
            break;
          }
          j++;
        }
        if (j >= len - 1) break;
        continue;
      }
      i++;
    }

    if (bestStart === -1 || bestEnd <= bestStart) return null;
    return new Blob([bytes.subarray(bestStart, bestEnd)], { type: 'image/jpeg' });
  } catch {
    return null;
  }
}

export function createDngPlaceholderCanvas(filename: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 900;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#0d0c0c';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = '#232323';
  ctx.lineWidth = 4;
  ctx.strokeRect(48, 48, canvas.width - 96, canvas.height - 96);

  ctx.fillStyle = '#e0b04e';
  ctx.font = '500 56px "DM Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('dng', canvas.width / 2, canvas.height / 2 - 28);

  const label = filename.length > 42 ? `${filename.slice(0, 39)}...` : filename;
  ctx.fillStyle = '#8f8b83';
  ctx.font = '400 26px "DM Mono", monospace';
  ctx.fillText(label || 'raw original', canvas.width / 2, canvas.height / 2 + 40);

  return canvas;
}
