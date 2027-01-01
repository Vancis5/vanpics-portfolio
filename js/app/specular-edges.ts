import { domRefs } from './dom.js';
import { state } from './state.js';
import { getHeroTransformState } from './hero-carousel.js';

const MEDIA_QUERY = '(any-hover: hover) and (any-pointer: fine)';
const ACTIVE_CLASS = 'specular-active';
const ROOT_CLASS = 'specular-edges';
const RADIUS = 200;
const RADIUS_SQ = RADIUS * RADIUS;

interface Hit {
  el: HTMLElement;
  x: string;
  y: string;
}

interface HeroItemBox {
  el: HTMLElement;
  left: number;
  top: number;
  width: number;
  height: number;
}

interface HeroRowCache {
  baseLeft: number;
  top: number;
  height: number;
  items: HeroItemBox[];
}

interface HeroCache {
  docLeft: number;
  docTop: number;
  width: number;
  height: number;
  rows: HeroRowCache[];
}

interface MasonryCardBox {
  el: HTMLElement;
  docLeft: number;
  docTop: number;
  width: number;
  height: number;
}

interface MasonryCache {
  panel: HTMLElement;
  docLeft: number;
  docTop: number;
  width: number;
  height: number;
  cards: MasonryCardBox[];
}

const mq = window.matchMedia(MEDIA_QUERY);
const activeTiles = new Map<HTMLElement, { x: string; y: string }>();

let enabled = false;
let hasPointer = false;
let pointerX = 0;
let pointerY = 0;
let rafId: number | null = null;

let heroCache: HeroCache | null = null;
let heroCacheDirty = true;
let masonryCache: MasonryCache | null = null;
let masonryCacheDirty = true;
let masonryResizeObserver: ResizeObserver | null = null;

function isLightboxOpen(): boolean {
  return document.body.classList.contains('lightbox-open');
}

function isNearBox(cx: number, cy: number, left: number, top: number, right: number, bottom: number): boolean {
  return (
    cx + RADIUS >= left &&
    cx - RADIUS <= right &&
    cy + RADIUS >= top &&
    cy - RADIUS <= bottom
  );
}

function clearTile(el: HTMLElement) {
  el.classList.remove(ACTIVE_CLASS);
  el.style.removeProperty('--rim-x');
  el.style.removeProperty('--rim-y');
}

function clearAll(resetPointer = true) {
  if (resetPointer) hasPointer = false;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  activeTiles.forEach((_coords, el) => clearTile(el));
  activeTiles.clear();
}

function invalidateHeroCache() {
  heroCacheDirty = true;
}

function invalidateMasonryCache() {
  masonryCacheDirty = true;
}

function rebuildHeroCache(): HeroCache | null {
  const hero = domRefs.hero;
  if (!hero) return null;
  const { parallaxY, rowX } = getHeroTransformState();
  const scrollX = window.scrollX || document.documentElement.scrollLeft || 0;
  const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
  const heroRect = hero.getBoundingClientRect();
  if (heroRect.width === 0 || heroRect.height === 0) return null;

  const docLeft = heroRect.left + scrollX;
  const docTop = heroRect.top + scrollY - parallaxY;
  const rows: HeroRowCache[] = [];

  domRefs.heroRows.forEach((row, ri) => {
    if (!row) return;
    const rowRect = row.getBoundingClientRect();
    const tx = rowX[ri] || 0;
    const baseLeft = (rowRect.left + scrollX - tx) - docLeft;
    const rowTop = (rowRect.top + scrollY - parallaxY) - docTop;
    const items: HeroItemBox[] = [];
    for (let i = 0; i < row.children.length; i++) {
      const el = row.children[i] as HTMLElement;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (w === 0 || h === 0) continue;
      items.push({ el, left: el.offsetLeft, top: el.offsetTop, width: w, height: h });
    }
    rows.push({ baseLeft, top: rowTop, height: rowRect.height, items });
  });

  if (rows.every((r) => r.items.length === 0)) return null;

  heroCache = { docLeft, docTop, width: heroRect.width, height: heroRect.height, rows };
  heroCacheDirty = false;
  return heroCache;
}

function rebuildMasonryCache(): MasonryCache | null {
  const masonry = domRefs.masonry;
  if (!masonry) return null;
  const activePanel = masonry.querySelector<HTMLElement>('.masonry-panel.is-active');
  if (!activePanel) return null;

  const scrollX = window.scrollX || document.documentElement.scrollLeft || 0;
  const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
  const mRect = masonry.getBoundingClientRect();
  if (mRect.width === 0 || mRect.height === 0) return null;

  const cards: MasonryCardBox[] = [];
  const cardEls = activePanel.querySelectorAll<HTMLElement>('.photo-card');
  for (let i = 0; i < cardEls.length; i++) {
    const el = cardEls[i];
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    cards.push({
      el,
      docLeft: r.left + scrollX,
      docTop: r.top + scrollY,
      width: r.width,
      height: r.height
    });
  }

  if (cards.length === 0) return null;

  masonryCache = {
    panel: activePanel,
    docLeft: mRect.left + scrollX,
    docTop: mRect.top + scrollY,
    width: mRect.width,
    height: mRect.height,
    cards
  };
  masonryCacheDirty = false;
  return masonryCache;
}

function testBox(
  el: HTMLElement,
  left: number,
  top: number,
  width: number,
  height: number,
  cx: number,
  cy: number,
  vw: number,
  vh: number,
  hits: Hit[]
) {
  const right = left + width;
  const bottom = top + height;
  if (right < 0 || left > vw || bottom < 0 || top > vh) return;

  const clampedX = Math.max(left, Math.min(cx, right));
  const clampedY = Math.max(top, Math.min(cy, bottom));
  const dx = cx - clampedX;
  const dy = cy - clampedY;
  const distSq = dx * dx + dy * dy;
  if (distSq > RADIUS_SQ) return;

  // Skip large tiles when the cursor is strictly inside and farther than RADIUS from every edge.
  if (distSq === 0) {
    const edgeDist = Math.min(cx - left, right - cx, cy - top, bottom - cy);
    if (edgeDist > RADIUS) return;
  }

  hits.push({
    el,
    x: `${(cx - left).toFixed(1)}px`,
    y: `${(cy - top).toFixed(1)}px`
  });
}

function update() {
  rafId = null;
  if (!enabled || !hasPointer || document.hidden || isLightboxOpen()) {
    clearAll(false);
    return;
  }

  const cx = pointerX;
  const cy = pointerY;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const scrollX = window.scrollX || document.documentElement.scrollLeft || 0;
  const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
  const hits: Hit[] = [];
  let keepLooping = false;

  // Hero pass: track tile positions from cached geometry + live carousel row transforms.
  if (domRefs.hero && state.heroVisible && state.pageVisible) {
    const cache = heroCacheDirty || !heroCache ? rebuildHeroCache() : heroCache;
    if (cache) {
      const { parallaxY, rowX } = getHeroTransformState();
      const heroLeft = cache.docLeft - scrollX;
      const heroTop = cache.docTop - scrollY + parallaxY;
      if (isNearBox(cx, cy, heroLeft, heroTop, heroLeft + cache.width, heroTop + cache.height)) {
        keepLooping = true;
        const maxLeft = cx + RADIUS;
        const minRight = cx - RADIUS;
        for (let ri = 0; ri < cache.rows.length; ri++) {
          const row = cache.rows[ri];
          const rowTop = heroTop + row.top;
          if (cy + RADIUS < rowTop || cy - RADIUS > rowTop + row.height) continue;
          const rowOriginX = heroLeft + row.baseLeft + (rowX[ri] || 0);
          const items = row.items;
          for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const itemLeft = rowOriginX + item.left;
            if (itemLeft > maxLeft) break; // sorted left-to-right
            if (itemLeft + item.width < minRight) continue;
            testBox(item.el, itemLeft, rowTop + item.top, item.width, item.height, cx, cy, vw, vh, hits);
          }
        }
      }
    }
  }

  // Masonry pass: only runs on pointermove/scroll (never loops when cursor rests on masonry).
  const masonry = domRefs.masonry;
  if (masonry) {
    const mCache =
      masonryCacheDirty || !masonryCache || !masonryCache.panel.classList.contains('is-active')
        ? rebuildMasonryCache()
        : masonryCache;
    if (mCache) {
      const mLeft = mCache.docLeft - scrollX;
      const mTop = mCache.docTop - scrollY;
      if (isNearBox(cx, cy, mLeft, mTop, mLeft + mCache.width, mTop + mCache.height)) {
        const cards = mCache.cards;
        for (let i = 0; i < cards.length; i++) {
          const c = cards[i];
          const top = c.docTop - scrollY;
          if (cy + RADIUS < top || cy - RADIUS > top + c.height) continue;
          const left = c.docLeft - scrollX;
          if (cx + RADIUS < left || cx - RADIUS > left + c.width) continue;
          testBox(c.el, left, top, c.width, c.height, cx, cy, vw, vh, hits);
        }
      }
    }
  }

  // Write pass: update active tiles and clear ones that moved out of range.
  const nextActive = new Map<HTMLElement, { x: string; y: string }>();
  for (const { el, x, y } of hits) {
    nextActive.set(el, { x, y });
    const prev = activeTiles.get(el);
    if (!prev) {
      el.classList.add(ACTIVE_CLASS);
      el.style.setProperty('--rim-x', x);
      el.style.setProperty('--rim-y', y);
    } else if (prev.x !== x || prev.y !== y) {
      el.style.setProperty('--rim-x', x);
      el.style.setProperty('--rim-y', y);
    }
  }

  activeTiles.forEach((_coords, el) => {
    if (!nextActive.has(el)) clearTile(el);
  });

  activeTiles.clear();
  nextActive.forEach((coords, el) => activeTiles.set(el, coords));

  if (keepLooping) {
    scheduleFrame();
  }
}

function scheduleFrame() {
  if (!enabled || !hasPointer || rafId !== null || document.hidden || isLightboxOpen()) return;
  rafId = requestAnimationFrame(update);
}

function onPointerMove(e: PointerEvent) {
  if (e.pointerType !== 'mouse') return;
  if (e.clientX < 0 || e.clientX > window.innerWidth || e.clientY < 0 || e.clientY > window.innerHeight) {
    clearAll();
    return;
  }
  pointerX = e.clientX;
  pointerY = e.clientY;
  hasPointer = true;
  scheduleFrame();
}

function onPointerOut(e: PointerEvent) {
  if (e.pointerType !== 'mouse') return;
  if (!e.relatedTarget) clearAll();
}

function onPointerLeave(e: PointerEvent) {
  if (e.pointerType !== 'mouse') return;
  clearAll();
}

function onScroll() {
  if (hasPointer) scheduleFrame();
}

function onResize() {
  invalidateHeroCache();
  invalidateMasonryCache();
  if (hasPointer) scheduleFrame();
}

function onHeroLayout() {
  invalidateHeroCache();
  if (hasPointer) scheduleFrame();
}

function onCategoryChange() {
  invalidateMasonryCache();
  if (hasPointer) scheduleFrame();
}

function onBlur() {
  clearAll();
}

function onVisibilityChange() {
  if (document.hidden) clearAll(false);
  else if (hasPointer) scheduleFrame();
}

function onLightboxOpen() {
  clearAll(false);
}

function onResume() {
  if (hasPointer) scheduleFrame();
}

function enable() {
  if (enabled) return;
  enabled = true;
  invalidateHeroCache();
  invalidateMasonryCache();
  document.documentElement.classList.add(ROOT_CLASS);
  document.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('pointerout', onPointerOut, { passive: true });
  document.documentElement.addEventListener('pointerleave', onPointerLeave, { passive: true });
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize, { passive: true });
  window.addEventListener('blur', onBlur);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('lightbox-open', onLightboxOpen);
  window.addEventListener('lightbox-close', onResume);
  window.addEventListener('category-change', onCategoryChange);
  window.addEventListener('hero-carousel-layout', onHeroLayout);
  window.addEventListener('app-start-loops', onResume);
  if (domRefs.masonry && typeof ResizeObserver !== 'undefined') {
    masonryResizeObserver = new ResizeObserver(invalidateMasonryCache);
    masonryResizeObserver.observe(domRefs.masonry);
  }
}

function disable() {
  if (!enabled) return;
  enabled = false;
  clearAll();
  heroCache = null;
  masonryCache = null;
  if (masonryResizeObserver) {
    masonryResizeObserver.disconnect();
    masonryResizeObserver = null;
  }
  document.documentElement.classList.remove(ROOT_CLASS);
  document.removeEventListener('pointermove', onPointerMove);
  document.removeEventListener('pointerout', onPointerOut);
  document.documentElement.removeEventListener('pointerleave', onPointerLeave);
  window.removeEventListener('scroll', onScroll);
  window.removeEventListener('resize', onResize);
  window.removeEventListener('blur', onBlur);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  window.removeEventListener('lightbox-open', onLightboxOpen);
  window.removeEventListener('lightbox-close', onResume);
  window.removeEventListener('category-change', onCategoryChange);
  window.removeEventListener('hero-carousel-layout', onHeroLayout);
  window.removeEventListener('app-start-loops', onResume);
}

if (mq.matches) enable();
mq.addEventListener('change', (e) => {
  if (e.matches) enable();
  else disable();
});
