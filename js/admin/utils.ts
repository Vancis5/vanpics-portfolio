export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'https://vanpics-cms-api.lorzanofrancisevan.workers.dev';

// Client-side file size limits (match worker limits)
export const MAX_IMAGE_BYTES = 30 * 1024 * 1024; // 30 MB
export const MAX_VIDEO_BYTES = 60 * 1024 * 1024; // 60 MB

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

const NAMED_ENTITIES = new Map<string, string>([
  ['&amp;', '&'],
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&quot;', '"'],
  ['&#39;', "'"],
  ['&#039;', "'"],
  ['&#96;', '`'],
  ['&nbsp;', ' '],
]);

export function unescapeHtml(str: string | null | undefined): string {
  if (!str) return '';
  return str.replace(/&(?:amp|lt|gt|quot|nbsp|#0?39|#96|#(\d+)|#x([0-9a-fA-F]+));/g, (full, dec?: string, hex?: string) => {
    const named = NAMED_ENTITIES.get(full);
    if (named !== undefined) return named;
    const code = dec ? Number.parseInt(dec, 10) : (hex ? Number.parseInt(hex, 16) : NaN);
    if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
      return String.fromCodePoint(code);
    }
    return full;
  });
}

export function plaintextToHtml(text: string | null | undefined): string {
  if (!text) return '';

  // 1. Escape angle brackets; cms-worker's sanitizeDesc handles entity escaping
  const escaped = text.replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const links: string[] = [];
  // 2. Convert Markdown links [Text](URL) to placeholder tokens
  let html = escaped.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_match: string, label: string, url: string) => {
    links.push(`<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    return `___LINK_PLACEHOLDER_${links.length - 1}___`;
  });

  // 3. Convert remaining raw URLs without swallowing trailing sentence punctuation
  html = html.replace(/(https?:\/\/[^\s<&]+?)(?=[.,;:!?]*(?:\s|$|&lt;|&gt;))/g, (match: string) => {
    links.push(`<a href="${match}" target="_blank" rel="noopener noreferrer">${match}</a>`);
    return `___LINK_PLACEHOLDER_${links.length - 1}___`;
  });

  // 4. Restore link tokens
  html = html.replace(/___LINK_PLACEHOLDER_(\d+)___/g, (_m, idx: string) => links.at(Number(idx)) ?? _m);

  // 5. Convert newlines to <br>
  return html.replace(/\r?\n/g, ' <br> ').trim();
}

function anchorToMarkdown(attrs: string, label: string): string {
  const hrefMatch = attrs.match(/\bhref=(?:"([^"]*)"|'([^']*)')/i);
  const url = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? '') : '';
  if (!url) return label;
  return label.trim() === url.trim() ? url : `[${label}](${url})`;
}

export function htmlToPlaintext(html: string | null | undefined): string {
  if (!html) return '';

  let text = html;
  text = text.replace(/&lt;a\b([^&]*)&gt;([\s\S]*?)&lt;\/a&gt;/gi, (_m, attrs: string, label: string) => {
    return anchorToMarkdown(unescapeHtml(attrs), label);
  });
  text = text.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_m, attrs: string, label: string) => {
    return anchorToMarkdown(attrs, label);
  });

  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<[^>]*>/g, '');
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

const MONTHS = new Map<string, number>([
  ['jan', 0], ['feb', 1], ['mar', 2], ['apr', 3], ['may', 4], ['jun', 5],
  ['jul', 6], ['aug', 7], ['sep', 8], ['oct', 9], ['nov', 10], ['dec', 11],
  ['january', 0], ['february', 1], ['march', 2], ['april', 3], ['june', 5],
  ['july', 6], ['august', 7], ['september', 8], ['october', 9], ['november', 10], ['december', 11],
]);

export function parseDate(item: any): Date {
  if (!item) return new Date(0);

  const tryParse = (str: string | null | undefined) => {
    if (!str) return NaN;
    const cleaned = String(str).trim().replace(/-/g, '/').replace(/\s+/g, ' ');
    let d = new Date(cleaned);
    if (!isNaN(d.getTime())) return d.getTime();
    d = new Date(str);
    return isNaN(d.getTime()) ? NaN : d.getTime();
  };

  if (item.date) {
    const val = tryParse(item.date);
    if (!isNaN(val)) return new Date(val);

    const dateStr = String(item.date).trim().toLowerCase();
    const matchMonthDayYear = dateStr.match(/([a-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
    if (matchMonthDayYear) {
      const month = MONTHS.get(matchMonthDayYear[1]) ?? 0;
      const day = parseInt(matchMonthDayYear[2], 10);
      const year = parseInt(matchMonthDayYear[3], 10);
      return new Date(year, month, day);
    }

    const matchYear = dateStr.match(/\b\d{4}\b/);
    if (matchYear) {
      return new Date(parseInt(matchYear[0], 10), 0, 1);
    }
  }

  if (item.created_at) {
    const val = tryParse(item.created_at);
    if (!isNaN(val)) return new Date(val);
  }

  return new Date(0);
}
