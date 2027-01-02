import { APP_CONFIG } from './config.js';
import { domRefs } from './dom.js';
import { state } from './state.js';
import { openLightbox } from './lightbox.js';
import { rebuildGallery } from './gallery.js';
import { startLoopsIfReady } from './core.js';
import { getPhotoAspectRatio, setupImagePlaceholderFallback } from './utils.js';

// CAROUSEL
let ROW_CONFIG = [{ dir: -1 }, { dir: 1 }, { dir: -1 }];
const ROW_SPEED_MULTIPLIERS = [1, 0.8, 0.65];
const REDUCED_MOTION_OFFSETS = [0, -0.37, -0.68];

function prefersReducedMotion(): boolean {
  return Boolean(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

// Custom horizontal focus points (object-position) for carousel images.
// Maps photo filename to an object-position value (e.g. '30% center', 'left center', etc.).
const CAROUSEL_FOCUS_POINTS: Record<string, string> = {
  'fog-motorcycle.webp': '30% center',
  // Add other cropped photos here as needed
};

let CAROUSEL_CONFIG = APP_CONFIG.carousel;

function computeCruiseSpeed(): number {
  if (prefersReducedMotion()) {
    return 0;
  }
  return state.isMobile
    ? CAROUSEL_CONFIG.cruiseSpeed.mobile
    : (window.innerWidth < CAROUSEL_CONFIG.desktopBreakpoint
      ? CAROUSEL_CONFIG.cruiseSpeed.tablet
      : CAROUSEL_CONFIG.cruiseSpeed.desktop);
}

// cruise speed scaled by device — mobile narrower so same px/frame looks faster
let CRUISE_SPEED = computeCruiseSpeed();
let EASE_FRAMES = CAROUSEL_CONFIG.easeFrames;
let START_SPEED_MULT = CAROUSEL_CONFIG.startSpeedMultiplier;
let cachedFriction = state.isMobile
  ? (CAROUSEL_CONFIG.friction?.mobile ?? 0.985)
  : (CAROUSEL_CONFIG.friction?.desktop ?? 0.93);
let carouselReadyCallback = function () { };

export function setCarouselReadyCallback(callback: (() => void) | null) {
  carouselReadyCallback = typeof callback === 'function' ? callback : function () { };
}

function easeOutCubic(t: number) { return 1 - Math.pow(1 - t, 3); }
function getCurrentSpeed(frame: number) {
  const HOLD_FRAMES = 24; // Hold peak boost as loader curtain lifts so it's visibly seen
  if (frame < HOLD_FRAMES) return CRUISE_SPEED * START_SPEED_MULT;
  let effectiveFrame = frame - HOLD_FRAMES;
  if (effectiveFrame >= EASE_FRAMES) return CRUISE_SPEED;
  let t = effectiveFrame / EASE_FRAMES;
  return CRUISE_SPEED * START_SPEED_MULT + (CRUISE_SPEED - CRUISE_SPEED * START_SPEED_MULT) * easeOutCubic(t);
}

function waitForDecodedImage(img: HTMLImageElement, timeoutMs: number) {
  return new Promise<void>(resolve => {
    let settled = false;
    const done = function () {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(done, timeoutMs || 1800);

    function finish() {
      if (img.decode) img.decode().then(done).catch(done);
      else done();
    }

    img.addEventListener('load', finish, { once: true });
    img.addEventListener('error', done, { once: true });
    if (img.complete) finish();
  });
}

let rowState = ROW_CONFIG.map(function (c) {
  return {
    dir: c.dir,
    offset: 0,
    setWidth: 0,
    velocity: 0,
    hasMomentum: false
  };
});
let easeFrame = 0;

// Live transform state exposed to specular-edges.ts so it tracks hero tiles without getBoundingClientRect().
const heroRowTransforms = [0, 0, 0];
let heroParallaxY = 0;

export function getHeroTransformState(): { rowX: readonly number[]; parallaxY: number } {
  return { rowX: heroRowTransforms, parallaxY: heroParallaxY };
}

// Drag states
let isDragging = false;
let isPendingDrag = false;
let dragRowIndex = -1;
let dragStartX = 0;
let dragStartY = 0;
let dragStartOffset = 0;
let dragWrapAdjust = 0; // cumulative setWidth corrections during a drag
let globalHasDragged = false;
let dragHistory: { x: number; time: number }[] = [];
let isHeroPaused = false;

export function buildCarousel(isRebuild = false): Promise<void> {
  return new Promise<void>((resolve) => {
    let rows = domRefs.heroRows;

    CRUISE_SPEED = computeCruiseSpeed();

    // Clear existing images before building/rebuilding to avoid duplicates
    rows.forEach(function (r) { r.innerHTML = ''; });

    let activeRows = rows;
    let activeRowCount = activeRows.length;

    if (state.carouselPhotos.length === 0) {
      carouselReadyCallback();
      startLoopsIfReady();
      resolve();
      return;
    }

  // rows stay visible; eager images handle their own fade-in
  activeRows.forEach(function (r) { r.style.opacity = '1'; });

  let groups: any[][] = [];
  for (let g = 0; g < activeRowCount; g++) groups.push([]);
  state.carouselPhotos.forEach(function (p: any, i: number) { groups[i % activeRowCount].push(p); });

  let eagerImgs: HTMLImageElement[] = [];
  let criticalImgs: HTMLImageElement[] = [];

  const viewportW = window.innerWidth;
  const narrowViewport = state.isMobile || viewportW < 640;

  activeRows.forEach(function (row, ri) {
    let group = groups[ri].length > 0 ? groups[ri] : state.carouselPhotos;
    let copies = Math.max(2, Math.ceil((viewportW * 1.5) / 220 / group.length));

    for (let c = 0; c < copies * 2; c++) {
      group.forEach(function (p: any, pi: number) {
        let wrapper = document.createElement('div');
        wrapper.className = 'carousel-item';
        if (c === 0) {
          wrapper.setAttribute('role', 'button');
          wrapper.setAttribute('tabindex', '0');
          wrapper.setAttribute('aria-label', p.title ? `View ${p.title}` : 'View photo');
        } else {
          // Loop clones are visual only: keep them out of the tab order and the a11y tree.
          wrapper.setAttribute('aria-hidden', 'true');
        }
        let ratio = getPhotoAspectRatio(p);
        if (narrowViewport) {
          ratio = Math.min(ratio, 0.75);
        }
        wrapper.style.setProperty('--carousel-photo-ratio', String(ratio));

        let img = document.createElement('img');
        let thumbPath = p.thumb || p.src.replace('photos/', 'photos/thumbs/');
        img.src = thumbPath; img.alt = p.title; img.draggable = false;
        img.decoding = 'async';
        img.loading = 'eager';

        const filename = p.src.split('/').pop() || '';
        if (CAROUSEL_FOCUS_POINTS[filename]) {
          img.style.objectPosition = CAROUSEL_FOCUS_POINTS[filename];
        }

        function reveal() {
          wrapper.classList.add('photo-loaded');
        }

        setupImagePlaceholderFallback(img, reveal);

        if (isRebuild && img.complete) {
          wrapper.classList.add('no-transition');
          wrapper.classList.add('photo-loaded');
          setTimeout(function () {
            wrapper.classList.remove('no-transition');
          }, 50);
        } else {
          img.addEventListener('error', reveal, { once: true });
          img.addEventListener('load', reveal);

          if (c === 0) {
            eagerImgs.push(img);
            if (pi === 0) {
              criticalImgs.push(img);
            }
          }

          if (img.complete) {
            reveal();
          }
        }

        wrapper.addEventListener('click', function (e) {
          if (globalHasDragged) return;
          if (e.detail > 0 && isInHeroNoClickZone(e.clientX)) return;
          let targetCat = (p.category === 'figures') ? 'figures' : 'all';
          if (state.currentCategory === targetCat) {
            let idx = state.activePhotos.findIndex((item: any) => (item.id && item.id === p.id) || item.src === p.src);
            if (idx >= 0) openLightbox(idx);
          } else {
            rebuildGallery(targetCat, {
              onReady: function () {
                let idx = state.activePhotos.findIndex((item: any) => (item.id && item.id === p.id) || item.src === p.src);
                if (idx >= 0) openLightbox(idx);
              }
            });
          }
        });

        wrapper.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            wrapper.click();
          }
        });

        wrapper.appendChild(img);
        row.appendChild(wrapper);
      });
    }
  });

  let total = eagerImgs.length;

  function finishCarouselReady() {
    // defer to next paint — Firefox offsetWidth is 0 if read before layout pass
    requestAnimationFrame(function () {
      activeRows.forEach(function (row, ri) {
        let items = Array.from(row.querySelectorAll('.carousel-item')) as HTMLElement[];
        let groupLen = groups[ri].length > 0 ? groups[ri].length : state.carouselPhotos.length;
        let w = 0;
        let measureCount = Math.min(groupLen, items.length);
        for (let i = 0; i < measureCount; i++) {
          w += (items[i].offsetWidth || 220) + 8;
        }
        let oldSetWidth = rowState[ri].setWidth;
        let newSetWidth = w > 0 ? w : measureCount * 228;
        rowState[ri].setWidth = newSetWidth;

        if (isRebuild && oldSetWidth > 0 && newSetWidth > 0) {
          let pct = rowState[ri].offset / oldSetWidth;
          rowState[ri].offset = pct * newSetWidth;
        } else if (!isRebuild) {
          rowState[ri].offset = prefersReducedMotion()
            ? (REDUCED_MOTION_OFFSETS[ri] ?? 0) * newSetWidth
            : (ROW_CONFIG[ri].dir === 1 ? -newSetWidth : 0);
        }
      });
      rowState.forEach(function (st, idx) {
        if (idx >= activeRowCount) {
          st.offset = 0;
          st.setWidth = 0;
        }
      });
      activeRows.forEach(function (r) { r.style.opacity = '1'; }); // already visible, belt-and-suspenders
      window.dispatchEvent(new Event('hero-carousel-layout'));
      carouselReadyCallback();
      startLoopsIfReady();
      resolve();
    });
  }

  if (total === 0) {
    activeRows.forEach(function (r) { r.style.opacity = '1'; });
    carouselReadyCallback();
    startLoopsIfReady();
    resolve();
    return;
  }

  const imgsToWaitFor = eagerImgs.length > 0 ? eagerImgs : criticalImgs;

  Promise.all(imgsToWaitFor.map(function (img) {
    return waitForDecodedImage(img, 2500);
  })).then(finishCarouselReady);
  });
}

let lastTime = 0;

export function tick(timestamp: number) {
  try {
    if (!state.heroVisible || !state.pageVisible) {
      state.heroRafId = null;
      lastTime = 0;
      return;
    }

    if (!timestamp) timestamp = performance.now();
    if (!lastTime) lastTime = timestamp;

    let dt = timestamp - lastTime;
    lastTime = timestamp;

    if (dt > 100) dt = 16.67;
    let frameScale = dt / 16.67;
    let rows = domRefs.heroRows;

    const isLifting = Boolean(domRefs.loader && domRefs.loader.classList.contains('lifting')) ||
                      Boolean(domRefs.loader && domRefs.loader.style.display === 'none') ||
                      !domRefs.loader;
    let targetSpeed = (isLifting && !isHeroPaused) ? getCurrentSpeed(easeFrame) : 0;
    if (isLifting && !isHeroPaused && easeFrame < EASE_FRAMES + 10) easeFrame += frameScale;

    const reducedMotion = prefersReducedMotion();
    let px = reducedMotion
      ? [0, 0, 0]
      : [state.heroScrollY * 0.18, -state.heroScrollY * 0.12, state.heroScrollY * 0.22];

    let decayFactor = Math.pow(cachedFriction, frameScale);

    rowState.forEach(function (rowSt, ri) {
      if (ri >= rows.length) return;
      if (isDragging && dragRowIndex === ri) {
        const dragX = rowSt.offset + px[ri];
        heroRowTransforms[ri] = dragX;
        rows[ri].style.transform = 'translate3d(' + dragX + 'px, 0, 0)';
        return;
      }

      let targetVel = targetSpeed * rowSt.dir * (ROW_SPEED_MULTIPLIERS[ri] ?? 1);

      if (rowSt.hasMomentum) {
        rowSt.velocity = targetVel + (rowSt.velocity - targetVel) * decayFactor;
        if (Math.abs(rowSt.velocity - targetVel) < 0.05) {
          rowSt.velocity = targetVel;
          rowSt.hasMomentum = false;
        }
      } else {
        rowSt.velocity = targetVel;
      }

      rowSt.offset += rowSt.velocity * frameScale;

      if (rowSt.setWidth > 0) {
        while (rowSt.offset < -rowSt.setWidth) rowSt.offset += rowSt.setWidth;
        while (rowSt.offset > 0) rowSt.offset -= rowSt.setWidth;
      }
      const finalX = Math.round((rowSt.offset + px[ri]) * 100) / 100;
      heroRowTransforms[ri] = finalX;
      rows[ri].style.transform = 'translate3d(' + finalX + 'px, 0, 0)';
    });

    if (state.heroScrollY !== lastHeroScroll) {
      updateHeroOverlay(state.heroScrollY);
    }
  } catch (error) {
    console.error('Error in hero carousel tick loop:', error);
    state.heroRafId = null;
    return;
  }

  state.heroRafId = requestAnimationFrame(tick);
}

const HERO_NOCLICK_RATIO = 0.35;
let cachedHeroNoClickRight = -1;

function invalidateHeroNoClickCache() {
  cachedHeroNoClickRight = -1;
}

export function isInHeroNoClickZone(clientX: number): boolean {
  const hero = domRefs.hero || document.getElementById('hero');
  if (!hero || window.innerWidth < 640) return false;
  if (cachedHeroNoClickRight < 0) {
    const rect = hero.getBoundingClientRect();
    cachedHeroNoClickRight = rect.left + rect.width * HERO_NOCLICK_RATIO;
  }
  return clientX < cachedHeroNoClickRight;
}

const heroSection = document.getElementById('hero');
if (heroSection) {
  heroSection.addEventListener('pointermove', function (e) {
    if (e.pointerType !== 'mouse') return;
    heroSection.classList.toggle('hero-in-noclick', isInHeroNoClickZone(e.clientX));
  }, { passive: true });
  heroSection.addEventListener('pointerleave', function () {
    heroSection.classList.remove('hero-in-noclick');
  }, { passive: true });
}

let lastHeroScroll = -1;
let heroParallaxClamped = false;
let heroParallaxRafId: number | null = null;

// Cache hero height (100svh) so reads stay off scroll frames and ignore mobile bar collapse.
let heroViewportH = 0;
const HERO_PARALLAX_MAX_RATIO = 0.5;
const HERO_OVERLAY_FADE_RATIO = 0.75;
const supportsScrollTimeline =
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('(animation-timeline: scroll()) and (animation-range: entry)');

function getHeroHeight(): number {
  if (!heroViewportH) {
    heroViewportH = (domRefs.hero && domRefs.hero.offsetHeight) || window.innerHeight;
  }
  return heroViewportH;
}

function resetHeroParallax() {
  heroParallaxY = 0;
  if (domRefs.hero) domRefs.hero.style.transform = '';
  if (domRefs.heroOverlay) domRefs.heroOverlay.style.opacity = '';
  const heroIdentity = document.getElementById('hero-identity');
  if (heroIdentity) {
    heroIdentity.style.opacity = '';
    heroIdentity.style.filter = '';
  }
  const scrollHint = document.getElementById('scroll-hint');
  if (scrollHint) scrollHint.style.filter = '';
  lastHeroScroll = -1;
  heroParallaxClamped = false;
}

export function updateHeroOverlay(scrollPos?: number) {
  const currentScroll = typeof scrollPos === 'number'
    ? scrollPos
    : (window.scrollY || document.documentElement.scrollTop || 0);
  const heroH = getHeroHeight();
  if (!heroH) return;

  const isOffscreen = currentScroll >= heroH;
  const isLightboxOpen = Boolean(domRefs.lightbox && domRefs.lightbox.classList.contains('open'));
  const shouldHeroRun = !isOffscreen && !isLightboxOpen;
  if (state.heroVisible !== shouldHeroRun) {
    state.heroVisible = shouldHeroRun;
    if (shouldHeroRun && state.pageVisible) {
      startLoopsIfReady();
    }
  }

  if (prefersReducedMotion()) {
    resetHeroParallax();
    return;
  }

  if (isOffscreen && heroParallaxClamped) return;
  if (currentScroll === lastHeroScroll) return;

  lastHeroScroll = currentScroll;
  heroParallaxClamped = isOffscreen;

  const progress = Math.min(1, Math.max(0, currentScroll / heroH));
  const parallaxY = heroH * HERO_PARALLAX_MAX_RATIO * progress * progress;
  heroParallaxY = progress === 0 ? 0 : Number(parallaxY.toFixed(2));

  if (domRefs.hero) {
    domRefs.hero.style.transform = progress === 0 ? '' : `translate3d(0, ${parallaxY.toFixed(2)}px, 0)`;
  }

  if (supportsScrollTimeline) return;

  if (domRefs.heroOverlay) {
    const fadeProgress = Math.min(1, Math.max(0, currentScroll / (heroH * HERO_OVERLAY_FADE_RATIO)));
    domRefs.heroOverlay.style.opacity = fadeProgress.toFixed(3);
  }

  const textFadeRange = heroH * 0.55;
  const textProgress = Math.min(1, Math.max(0, currentScroll / textFadeRange));
  const blurValue = `blur(${(textProgress * 8).toFixed(2)}px)`;

  const heroIdentity = document.getElementById('hero-identity');
  if (heroIdentity) {
    heroIdentity.style.opacity = (1 - textProgress).toFixed(3);
    heroIdentity.style.filter = blurValue;
  }

  const scrollHint = document.getElementById('scroll-hint');
  if (scrollHint) {
    scrollHint.style.filter = window.matchMedia('(hover: hover) and (pointer: fine)').matches ? blurValue : '';
  }
}

const scheduleParallaxUpdate = () => {
  if (heroParallaxRafId !== null) return;
  heroParallaxRafId = requestAnimationFrame(() => {
    heroParallaxRafId = null;
    updateHeroOverlay();
  });
};
window.addEventListener('scroll', scheduleParallaxUpdate, { passive: true });
updateHeroOverlay();

let heroResizeTimer: any;
window.addEventListener('resize', function () {
  heroViewportH = 0; // invalidate now, re-read lazily on the next overlay update
  invalidateHeroNoClickCache();
  lastHeroScroll = -1;
  heroParallaxClamped = false;
  clearTimeout(heroResizeTimer);
  heroResizeTimer = setTimeout(updateHeroOverlay, 150);
}, { passive: true });

// Window listeners for moving/releasing drag
window.addEventListener('mousemove', function (e) {
  if (!isDragging || dragRowIndex === -1) return;
  if (e.buttons === 0) {
    endDrag();
    return;
  }
  let dx = e.clientX - dragStartX;
  if (Math.abs(dx) > 5) {
    globalHasDragged = true;
  }

  let ri = dragRowIndex;
  let setWidth = rowState[ri].setWidth;
  let rawOffset = dragStartOffset + dragWrapAdjust + dx;
  if (setWidth > 0) {
    while (rawOffset < -setWidth) { rawOffset += setWidth; dragWrapAdjust += setWidth; }
    while (rawOffset > 0) { rawOffset -= setWidth; dragWrapAdjust -= setWidth; }
  }
  rowState[ri].offset = rawOffset;

  let now = performance.now();
  dragHistory.push({ x: e.clientX, time: now });
  dragHistory = dragHistory.filter(item => now - item.time <= 100);
});

function onTouchMove(e: TouchEvent) {
  if ((!isDragging && !isPendingDrag) || dragRowIndex === -1 || !e.touches || e.touches.length === 0) return;
  let clientX = e.touches[0].clientX;
  let clientY = e.touches[0].clientY;

  let dx = clientX - dragStartX;
  let dy = clientY - dragStartY;

  if (isPendingDrag) {
    let absDx = Math.abs(dx);
    let absDy = Math.abs(dy);

    if (absDx < 6 && absDy < 6) return;

    if (absDy > absDx) {
      endDrag();
      return;
    } else {
      isPendingDrag = false;
      isDragging = true;
      let ri = dragRowIndex;
      rowState[ri].velocity = 0;
      rowState[ri].hasMomentum = false;
    }
  }

  if (isDragging) {
    if (e.cancelable) e.preventDefault();

    if (Math.abs(dx) > 5) {
      globalHasDragged = true;
    }

    let ri = dragRowIndex;
    let setWidth = rowState[ri].setWidth;
    let rawOffset = dragStartOffset + dragWrapAdjust + dx;
    if (setWidth > 0) {
      while (rawOffset < -setWidth) { rawOffset += setWidth; dragWrapAdjust += setWidth; }
      while (rawOffset > 0) { rawOffset -= setWidth; dragWrapAdjust -= setWidth; }
    }
    rowState[ri].offset = rawOffset;
    const reducedMotion = prefersReducedMotion();
    let px = reducedMotion
      ? [0, 0, 0]
      : [state.heroScrollY * 0.18, -state.heroScrollY * 0.12, state.heroScrollY * 0.22];
    let rows = domRefs.heroRows;
    if (ri < rows.length) {
      heroRowTransforms[ri] = rawOffset + px[ri];
      rows[ri].style.transform = 'translate3d(' + (rawOffset + px[ri]) + 'px, 0, 0)';
    }

    let now = performance.now();
    dragHistory.push({ x: clientX, time: now });
    dragHistory = dragHistory.filter(item => now - item.time <= 100);
  }
}

function endDrag() {
  window.removeEventListener('touchmove', onTouchMove);
  if (isDragging && dragRowIndex !== -1) {
    let ri = dragRowIndex;
    if (globalHasDragged) {
      let now = performance.now();
      let recentHistory = dragHistory.filter(item => now - item.time <= 100);
      let releaseVelocity = 0;
      if (recentHistory.length >= 2) {
        let first = recentHistory[0];
        let last = recentHistory[recentHistory.length - 1];
        let dt = last.time - first.time;
        let dx = last.x - first.x;
        if (dt > 10) {
          // Convert from pixels/ms to pixels/frame (at 16.67ms per frame)
          releaseVelocity = (dx / dt) * 16.67;
        }
      }
      rowState[ri].velocity = releaseVelocity;
      rowState[ri].hasMomentum = true;
    }
  }
  isDragging = false;
  isPendingDrag = false;
  dragRowIndex = -1;
  isHeroPaused = false;
  if (globalHasDragged && document.activeElement && domRefs.hero && domRefs.hero.contains(document.activeElement)) {
    (document.activeElement as HTMLElement).blur?.();
  }
}

window.addEventListener('mouseup', endDrag);
window.addEventListener('touchend', endDrag);
window.addEventListener('touchcancel', endDrag);
window.addEventListener('blur', endDrag);

export function recalculateCarouselLayout() {
  CRUISE_SPEED = computeCruiseSpeed();

  let rows = domRefs.heroRows;
  
  let activeRows = rows;
  let activeRowCount = activeRows.length;

  activeRows.forEach(function (row, ri) {
    let items = Array.from(row.querySelectorAll('.carousel-item')) as HTMLElement[];
    if (items.length === 0) return;

    let groupLen = Math.floor(state.carouselPhotos.length / activeRowCount);
    let measureCount = groupLen > 0 ? Math.min(groupLen, items.length) : Math.floor(items.length / 2);
    let w = 0;
    for (let i = 0; i < measureCount; i++) w += (items[i].offsetWidth || 220) + 8;

    let oldSetWidth = rowState[ri].setWidth;
    let newSetWidth = w > 0 ? w : measureCount * 228;

    rowState[ri].setWidth = newSetWidth;

    if (newSetWidth > 0 && oldSetWidth > 0) {
      let pct = rowState[ri].offset / oldSetWidth;
      rowState[ri].offset = pct * newSetWidth;
    } else {
      if (ROW_CONFIG[ri].dir === 1) rowState[ri].offset = -newSetWidth;
    }
  });

  rowState.forEach(function (st, idx) {
    if (idx >= activeRowCount) {
      st.offset = 0;
      st.setWidth = 0;
    }
  });
  window.dispatchEvent(new Event('hero-carousel-layout'));
}

// Bind row drag events once on load
domRefs.heroRows.forEach(function (row, ri) {
  if (!row) return;
  row.addEventListener('mousedown', function (e) {
    if (e.button !== 0) return;
    isDragging = true;
    isPendingDrag = false;
    dragRowIndex = ri;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragStartOffset = rowState[ri].offset;
    dragWrapAdjust = 0;
    globalHasDragged = false;
    dragHistory = [{ x: e.clientX, time: performance.now() }];
    rowState[ri].velocity = 0;
    rowState[ri].hasMomentum = false;
  });

  row.addEventListener('dragstart', function (e) {
    e.preventDefault();
  });

  row.addEventListener('touchstart', function (e) {
    if (e.touches.length > 0) {
      isPendingDrag = true;
      isDragging = false;
      dragRowIndex = ri;
      dragStartX = e.touches[0].clientX;
      dragStartY = e.touches[0].clientY;
      dragStartOffset = rowState[ri].offset;
      dragWrapAdjust = 0;
      globalHasDragged = false;
      dragHistory = [{ x: e.touches[0].clientX, time: performance.now() }];
      window.addEventListener('touchmove', onTouchMove, { passive: false });
    }
  }, { passive: true });
});

export function resumeHeroCarousel() {
  isHeroPaused = false;
}

if (domRefs.hero) {
  domRefs.hero.addEventListener('focusin', (e: FocusEvent) => {
    if (state.isLightboxClosing) return;
    const target = e.target as HTMLElement | null;
    if (target && target.matches && target.matches(':focus-visible')) {
      isHeroPaused = true;
    }
  });
  domRefs.hero.addEventListener('focusout', (e: FocusEvent) => {
    if (!domRefs.hero.contains(e.relatedTarget as Node | null)) {
      isHeroPaused = false;
    }
  });
}
window.addEventListener('lightbox-close', () => {
  isHeroPaused = false;
});
window.addEventListener('lightbox-closed', () => {
  isHeroPaused = false;
});

if (typeof window !== 'undefined' && window.matchMedia) {
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const updateMotion = () => {
    CRUISE_SPEED = computeCruiseSpeed();
    if (prefersReducedMotion()) resetHeroParallax();
    else updateHeroOverlay();
  };
  if (motionQuery.addEventListener) {
    motionQuery.addEventListener('change', updateMotion);
  } else if ('addListener' in motionQuery) {
    (motionQuery as any).addListener(updateMotion);
  }
}

/* 
 * SAVED EXPOSURE PULSE IMPLEMENTATION (For future reuse):
 * 
 * export function triggerExposurePulse() {
 *   easeFrame = 0;
 *   const items: { img: HTMLElement; dist: number }[] = [];
 *   let minDist = Infinity;
 *   let maxDist = -Infinity;
 *   const viewWidth = window.innerWidth;
 * 
 *   domRefs.heroRows.forEach((row) => {
 *     if (!row) return;
 *     const children = row.querySelectorAll('.carousel-item');
 *     children.forEach((child) => {
 *       const el = child as HTMLElement;
 *       const img = el.querySelector('img');
 *       if (!img) return;
 *       const rect = el.getBoundingClientRect();
 *       if (rect.right < -150 || rect.left > viewWidth + 150) return;
 *       const dist = Math.max(0, rect.left) + rect.top * 1.1;
 *       if (dist < minDist) minDist = dist;
 *       if (dist > maxDist) maxDist = dist;
 *       items.push({ img: img as HTMLElement, dist });
 *     });
 *   });
 *   if (items.length === 0) return;
 *   const spread = maxDist - minDist || 1;
 *   const startOffset = 170;
 *   const maxDelay = 520;
 *   const animDuration = 1150;
 * 
 *   items.forEach(({ img }) => { img.classList.remove('exposure-pulse'); });
 *   if (items.length > 0) { void items[0].img.offsetWidth; }
 *   items.forEach(({ img, dist }) => {
 *     const norm = Math.max(0, (dist - minDist) / spread);
 *     const delay = startOffset + Math.round(norm * maxDelay);
 *     img.style.animationDelay = `${delay}ms`;
 *     img.classList.add('exposure-pulse');
 *     const cleanUp = () => {
 *       img.removeEventListener('animationend', cleanUp);
 *       img.classList.remove('exposure-pulse');
 *       img.style.animationDelay = '';
 *     };
 *     img.addEventListener('animationend', cleanUp, { once: true });
 *     setTimeout(cleanUp, delay + animDuration + 100);
 *   });
 * }
 */

export function triggerExposurePulse() {
  easeFrame = 0;
}


