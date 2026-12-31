import { domRefs } from './dom.js';
import { state } from './state.js';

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

const mq = window.matchMedia(MEDIA_QUERY);
const activeTiles = new Map<HTMLElement, { x: string; y: string }>();

let enabled = false;
let hasPointer = false;
let pointerX = 0;
let pointerY = 0;
let rafId: number | null = null;

function isLightboxOpen(): boolean {
  return document.body.classList.contains('lightbox-open');
}

function isNearRect(cx: number, cy: number, rect: DOMRect): boolean {
  return (
    cx + RADIUS >= rect.left &&
    cx - RADIUS <= rect.right &&
    cy + RADIUS >= rect.top &&
    cy - RADIUS <= rect.bottom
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

function measureTile(el: HTMLElement, cx: number, cy: number, vw: number, vh: number, hits: Hit[]) {
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  if (rect.right < 0 || rect.left > vw || rect.bottom < 0 || rect.top > vh) return;

  const clampedX = Math.max(rect.left, Math.min(cx, rect.right));
  const clampedY = Math.max(rect.top, Math.min(cy, rect.bottom));
  const dx = cx - clampedX;
  const dy = cy - clampedY;
  const distSq = dx * dx + dy * dy;
  if (distSq > RADIUS_SQ) return;

  // Skip large tiles when the cursor is strictly inside and farther than RADIUS from every edge.
  if (distSq === 0) {
    const edgeDist = Math.min(cx - rect.left, rect.right - cx, cy - rect.top, rect.bottom - cy);
    if (edgeDist > RADIUS) return;
  }

  hits.push({
    el,
    x: `${(cx - rect.left).toFixed(1)}px`,
    y: `${(cy - rect.top).toFixed(1)}px`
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
  const hits: Hit[] = [];
  let keepLooping = false;

  // Read pass: collect visible tiles within RADIUS of the cursor before any DOM writes.
  const hero = domRefs.hero;
  if (hero && state.heroVisible && state.pageVisible) {
    if (isNearRect(cx, cy, hero.getBoundingClientRect())) {
      keepLooping = true;
      for (const row of domRefs.heroRows) {
        if (!row || !isNearRect(cx, cy, row.getBoundingClientRect())) continue;
        for (const item of Array.from(row.children)) {
          measureTile(item as HTMLElement, cx, cy, vw, vh, hits);
        }
      }
    }
  }

  const masonry = domRefs.masonry;
  if (masonry && isNearRect(cx, cy, masonry.getBoundingClientRect())) {
    const activePanel = masonry.querySelector<HTMLElement>('.masonry-panel.is-active');
    if (activePanel) {
      for (const yearEl of Array.from(activePanel.querySelectorAll<HTMLElement>('.masonry-year'))) {
        if (!isNearRect(cx, cy, yearEl.getBoundingClientRect())) continue;
        const grid = yearEl.querySelector<HTMLElement>('.masonry-year-grid');
        if (!grid) continue;
        for (const child of Array.from(grid.children) as HTMLElement[]) {
          if (!isNearRect(cx, cy, child.getBoundingClientRect())) continue;
          if (child.classList.contains('photo-card')) {
            measureTile(child, cx, cy, vw, vh, hits);
          } else {
            for (const card of Array.from(child.children)) {
              measureTile(card as HTMLElement, cx, cy, vw, vh, hits);
            }
          }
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

function onViewportChange() {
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
  document.documentElement.classList.add(ROOT_CLASS);
  document.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('pointerout', onPointerOut, { passive: true });
  document.documentElement.addEventListener('pointerleave', onPointerLeave, { passive: true });
  window.addEventListener('scroll', onViewportChange, { passive: true });
  window.addEventListener('resize', onViewportChange, { passive: true });
  window.addEventListener('blur', onBlur);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('lightbox-open', onLightboxOpen);
  window.addEventListener('lightbox-close', onResume);
  window.addEventListener('category-change', onResume);
  window.addEventListener('app-start-loops', onResume);
}

function disable() {
  if (!enabled) return;
  enabled = false;
  clearAll();
  document.documentElement.classList.remove(ROOT_CLASS);
  document.removeEventListener('pointermove', onPointerMove);
  document.removeEventListener('pointerout', onPointerOut);
  document.documentElement.removeEventListener('pointerleave', onPointerLeave);
  window.removeEventListener('scroll', onViewportChange);
  window.removeEventListener('resize', onViewportChange);
  window.removeEventListener('blur', onBlur);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  window.removeEventListener('lightbox-open', onLightboxOpen);
  window.removeEventListener('lightbox-close', onResume);
  window.removeEventListener('category-change', onResume);
  window.removeEventListener('app-start-loops', onResume);
}

if (mq.matches) enable();
mq.addEventListener('change', (e) => {
  if (e.matches) enable();
  else disable();
});
