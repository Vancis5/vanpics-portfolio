import { escapeHtml, PLACEHOLDER_SRC, isUntitled, parseDate, getYearFromDate } from './utils.js';

export type ViewMode = 'grid' | 'list';

function getItemMeta(p: any) {
  const isVideo = p.type === 'video';
  const isDraft = isUntitled(p);
  const typeLabel = isDraft ? 'draft' : (isVideo ? 'video' : (p.category === 'figures' ? 'figures' : 'photo'));
  const typeClass = isDraft ? 'badge-draft' : (isVideo ? 'badge-video' : (p.category === 'figures' ? 'badge-figures' : 'badge-photo'));
  const thumbSrc = isVideo ? p.poster : (p.thumb || p.src);
  return { isVideo, isDraft, typeLabel, typeClass, thumbSrc };
}

export function renderSingleCardHtml(p: any): string {
  const { isVideo, typeLabel, typeClass, thumbSrc } = getItemMeta(p);
  const title = escapeHtml(p.title || 'untitled');
  const loc = escapeHtml(p.location || 'unknown location');
  const date = escapeHtml(p.date || 'undated');

  return `
    <article class="asset-card" data-id="${p.id}" data-type="${p.type}" tabindex="0">
      <div class="card-preview-wrapper">
        <img class="card-preview-media" src="${escapeHtml(thumbSrc || PLACEHOLDER_SRC)}" alt="${title}" loading="lazy">
        ${isVideo ? `
          <div class="video-play-indicator" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
          </div>
        ` : ''}
      </div>
      <div class="card-info">
        <div class="card-header-row">
          <div class="card-title" title="${title}">${title}</div>
          <span class="badge ${typeClass}">${typeLabel}</span>
        </div>
        <span class="card-meta-line" title="${loc}">${loc}</span>
        <span class="card-meta-line" title="${date}">${date}</span>
      </div>
    </article>
  `;
}

export function renderSingleRowHtml(p: any): string {
  const { typeLabel, typeClass, thumbSrc } = getItemMeta(p);
  const title = escapeHtml(p.title || 'untitled');
  const loc = escapeHtml(p.location || '');
  const date = escapeHtml(p.date || 'undated');

  return `
    <div class="list-row" data-id="${p.id}" data-type="${p.type}">
      <img class="list-thumb" src="${escapeHtml(thumbSrc || PLACEHOLDER_SRC)}" alt="${title}" loading="lazy">
      <div class="list-title-cell">
        <input class="list-inp" type="text" aria-label="title" data-field="title" value="${title}">
      </div>
      <span class="badge list-badge-cell ${typeClass}">${typeLabel}</span>
      <div class="list-loc-cell">
        <input class="list-inp" type="text" aria-label="location" data-field="location" value="${loc}" placeholder="unknown location">
      </div>
      <span class="list-date-cell">${date}</span>
    </div>
  `;
}

function renderItemsCollection(items: any[], viewMode: ViewMode): string {
  if (viewMode === 'list') {
    return `
      <div class="list-table-scroll">
        <div class="list-table-inner">
          <div class="list-head">
            <span></span>
            <span class="list-head-pad">title</span>
            <span class="list-head-center">type</span>
            <span class="list-head-pad">location</span>
            <span>date</span>
          </div>
          ${items.map((p) => renderSingleRowHtml(p)).join('')}
        </div>
      </div>
    `;
  }
  return `<div class="asset-grid">${items.map((p) => renderSingleCardHtml(p)).join('')}</div>`;
}

export function renderArchivesList(
  itemsContainer: HTMLElement | null,
  list: any[],
  activeFilter: string,
  searchQuery: string,
  sortVal: string,
  groupVal: string,
  viewMode: ViewMode = 'grid'
) {
  if (!itemsContainer) return;

  if (!itemsContainer.dataset.errorBound) {
    itemsContainer.dataset.errorBound = 'true';
    itemsContainer.addEventListener('error', (e: Event) => {
      const target = e.target as HTMLImageElement;
      if (target && target.tagName === 'IMG' && (target.classList.contains('card-preview-media') || target.classList.contains('list-thumb'))) {
        target.src = PLACEHOLDER_SRC;
      }
    }, true);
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

  const countEl = document.getElementById('mobile-archive-count');
  if (countEl) {
    countEl.textContent = `${filtered.length} ${filtered.length === 1 ? 'item' : 'items'}`;
  }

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
    const emptyText = searchQuery
      ? 'no matching archives found'
      : `nothing under type: ${activeFilter} yet`;
    itemsContainer.innerHTML = `<p class="catalog-status-msg">${escapeHtml(emptyText)}</p>`;
    return;
  }

  if (groupVal === 'none') {
    itemsContainer.innerHTML = renderItemsCollection(filtered, viewMode);
    return;
  }

  const groups: Record<string, any[]> = {};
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
    if (!groups[groupKey]) groups[groupKey] = [];
    groups[groupKey].push(item);
  });

  const groupKeys = Object.keys(groups).sort((a, b) => {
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
    const groupItems = groups[groupKey];
    return `
      <section class="group-section">
        <div class="group-header">
          <h2 class="group-title">${escapeHtml(groupKey)}</h2>
          <span class="group-count">${groupItems.length}</span>
          <div class="group-divider"></div>
        </div>
        ${renderItemsCollection(groupItems, viewMode)}
      </section>
    `;
  }).join('');
}
