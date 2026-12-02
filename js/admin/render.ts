import { escapeHtml, PLACEHOLDER_SRC, isUntitled, parseDate, getYearFromDate } from './utils.js';

export function renderSingleCardHtml(p: any) {
  const isVideo = p.type === 'video';
  const isDraft = isUntitled(p);
  const typeLabel = isDraft ? 'draft' : (isVideo ? 'video' : (p.category || 'photo'));
  const typeClass = isDraft ? 'badge-draft' : (isVideo ? 'badge-video' : (p.category === 'figures' ? 'badge-figures' : 'badge-photo'));
  const thumbSrc = isVideo ? p.poster : (p.thumb || p.src);
  const safeTitle = escapeHtml(p.title || 'untitled');
  const safeLocation = escapeHtml(p.location || 'unknown location');
  const safeDate = escapeHtml(p.date || 'undated');

  return `
    <div class="asset-card" role="button" tabindex="0" aria-label="Edit ${safeTitle} (${escapeHtml(typeLabel)})" data-id="${escapeHtml(String(p.id))}" data-type="${escapeHtml(String(p.type))}">
      <div class="card-preview-wrapper">
        <img class="card-preview-media" src="${escapeHtml(thumbSrc || PLACEHOLDER_SRC)}" alt="${safeTitle}" loading="lazy" decoding="async">
        ${isVideo ? `
          <div class="video-play-indicator" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
          </div>
        ` : ''}
      </div>
      <div class="card-info">
        <div class="card-header-row">
          <div class="card-title" title="${safeTitle}">${safeTitle}</div>
          <span class="badge ${typeClass}">${escapeHtml(typeLabel)}</span>
        </div>
        
        <div class="card-meta-row">
          <div class="card-meta-item">
            <svg class="card-meta-icon" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/></svg>
            <span class="meta-text" title="${safeLocation}">${safeLocation}</span>
          </div>
          <div class="card-meta-item">
            <svg class="card-meta-icon" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="4" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
            <span class="meta-text" title="${safeDate}">${safeDate}</span>
          </div>
        </div>
      </div>
    </div>
  `;
}

export function renderArchivesList(
  itemsContainer: HTMLElement | null,
  list: any[],
  activeFilter: string,
  searchQuery: string,
  sortVal: string,
  groupVal: string
) {
  if (!itemsContainer) return;

  if (!itemsContainer.dataset.errorBound) {
    itemsContainer.dataset.errorBound = 'true';
    itemsContainer.addEventListener('error', (e: Event) => {
      const target = e.target as HTMLImageElement;
      if (target && target.tagName === 'IMG' && target.classList.contains('card-preview-media')) {
        target.src = PLACEHOLDER_SRC;
      }
    }, true);
  }

  if (list.length === 0) {
    itemsContainer.innerHTML = `<p class="empty-archives-msg">no media archived yet</p>`;
    return;
  }

  const filtered = list.filter((item: any) => {
    if (activeFilter === 'photo' && item.type !== 'photo') return false;
    if (activeFilter === 'video' && item.type !== 'video') return false;
    if (activeFilter === 'figures' && (item.type !== 'photo' || item.category !== 'figures')) return false;
    if (activeFilter === 'draft' && !isUntitled(item)) return false;

    if (searchQuery) {
      const title = (item.title || '').toLowerCase();
      const location = (item.location || '').toLowerCase();
      const desc = (item.desc || '').toLowerCase();
      const query = searchQuery.toLowerCase();

      if (!title.includes(query) && !location.includes(query) && !desc.includes(query)) return false;
    }

    return true;
  });

  filtered.sort((a: any, b: any) => {
    const draftA = isUntitled(a);
    const draftB = isUntitled(b);
    if (draftA && !draftB) return 1;
    if (!draftA && draftB) return -1;

    if (sortVal === 'date-desc') return parseDate(b).getTime() - parseDate(a).getTime();
    if (sortVal === 'date-asc') return parseDate(a).getTime() - parseDate(b).getTime();
    if (sortVal === 'last-modified') return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
    if (sortVal === 'name-asc') return (a.title || '').localeCompare(b.title || '');
    if (sortVal === 'name-desc') return (b.title || '').localeCompare(a.title || '');
    return 0;
  });

  if (filtered.length === 0) {
    itemsContainer.innerHTML = `<p class="empty-archives-msg">no matching archives found</p>`;
    return;
  }

  if (groupVal === 'none') {
    itemsContainer.innerHTML = filtered.map((p: any) => renderSingleCardHtml(p)).join('');
    return;
  }

  const groups = new Map<string, any[]>();
  filtered.forEach((item: any) => {
    let groupKey = '';
    if (groupVal === 'year') {
      groupKey = getYearFromDate(item.date);
    } else if (groupVal === 'type') {
      if (isUntitled(item)) {
        groupKey = 'drafts';
      } else {
        groupKey = item.type === 'video' ? 'videos' : (item.category || 'photographs');
      }
    } else if (groupVal === 'carousel') {
      const isHero = item.hero_slide === 1 || item.hero_slide === 'true' || item.hero_slide === true ||
                     item.heroSlide === 1 || item.heroSlide === 'true' || item.heroSlide === true;
      groupKey = isHero ? 'in carousel' : 'not in carousel';
    }
    const bucket = groups.get(groupKey);
    if (bucket) bucket.push(item);
    else groups.set(groupKey, [item]);
  });

  const groupKeys = Array.from(groups.keys()).sort((a, b) => {
    if (groupVal === 'year') {
      if (a === 'undated') return 1;
      if (b === 'undated') return -1;
      return b.localeCompare(a);
    }
    if (a === 'drafts') return 1;
    if (b === 'drafts') return -1;
    return a.localeCompare(b);
  });

  itemsContainer.innerHTML = groupKeys.map((groupKey) => {
    const groupItems = groups.get(groupKey) || [];
    const renderedCards = groupItems.map((p: any) => renderSingleCardHtml(p)).join('');
    return `
      <div class="group-section">
        <div class="group-header">
          <h3 class="group-title">${escapeHtml(groupKey)}</h3>
          <div class="group-divider"></div>
          <span class="group-count">${groupItems.length} item${groupItems.length > 1 ? 's' : ''}</span>
        </div>
        <div class="asset-grid">
          ${renderedCards}
        </div>
      </div>
    `;
  }).join('');
}
