import { APP_CONFIG } from './config.js';
import { domRefs } from './dom.js';
import { state } from './state.js';
import { motionProjects } from './media-data.js';
import { openLightbox } from './lightbox.js';
import { setFilmstripVisibilityHandlers } from './core.js';
import { setupImagePlaceholderFallback, fadeInWhenReady } from './utils.js';

// FILMSTRIP
let filmstripWrap = domRefs.filmstripWrap;
let filmstripEl = domRefs.filmstrip;
let filmstripTrack: HTMLElement | null = null;
let filmstripBuilt = false;
let FILMSTRIP_CONFIG = APP_CONFIG.filmstrip;

window.addEventListener('category-change', function () {
  filmstripBuilt = false;
  invalidateFilmstripMetrics();
  if (typeof filmstripEl !== 'undefined' && filmstripEl) {
    resetFilmstripTransformScroll();
    getFilmstripTrack().innerHTML = '';
  }
  // Also reset mobile slides if they exist
  let imgWrap = domRefs.lightboxImgWrap;
  if (imgWrap) {
    let slides = imgWrap.querySelectorAll('.snap-slide');
    for (let i = 0; i < slides.length; i++) slides[i].remove();
  }

  // Rebuild filmstrip & slides immediately if lightbox is open to prevent visual cutoff/loss of UI assets
  if (domRefs.lightbox && domRefs.lightbox.classList.contains('open')) {
    window.dispatchEvent(new Event('lightbox-open'));
    showFilmstrip();
  }
});
let liftZone = domRefs.filmstripLiftZone;

if (typeof window.requestIdleCallback === 'function') {
  window.requestIdleCallback(function () {
    if (!filmstripBuilt && !state.currentLightboxIsMotion && state.activePhotos && state.activePhotos.length > 0) {
      buildFilmstrip();
    }
  });
}

export function buildFilmstrip() {
  if (filmstripBuilt) return;
  filmstripBuilt = true;
  invalidateFilmstripMetrics();

  let currentSet = state.currentLightboxIsMotion ? motionProjects : state.activePhotos;

  // Photos: 52px thumb + gap, Motion: 78px thumb
  let THUMB_W = state.currentLightboxIsMotion ? 78 : (window.innerWidth >= 640 ? 62 : 52);
  let pad = (window.innerWidth / 2) - (THUMB_W / 2);
  let track = getFilmstripTrack();
  resetFilmstripTransformScroll();
  track.style.paddingLeft = pad + 'px';
  track.style.paddingRight = pad + 'px';
  track.innerHTML = '';

  currentSet.forEach(function (p: any, i: number) {
    let thumb = document.createElement('div');
    thumb.className = 'filmstrip-thumb';
    if (state.currentLightboxIsMotion) thumb.classList.add('mode-motion');
    thumb.dataset.idx = String(i);
    thumb.tabIndex = 0;
    thumb.setAttribute('role', 'button');
    thumb.setAttribute('aria-label', p.title ? `Go to ${p.title}` : 'Go to thumbnail');
    let img = document.createElement('img');
    let thumbPath = state.currentLightboxIsMotion
      ? (p.thumb || '')
      : (p.thumb || (p.src ? p.src.replace('photos/', 'photos/thumbs/') : ''));
    img.src = thumbPath;
    img.alt = p.title || '';
    const isNearby = Math.abs(i - state.cur) <= 8;
    img.loading = isNearby ? 'eager' : 'lazy';
    img.decoding = 'async';
    img.fetchPriority = isNearby ? 'high' : 'auto';
    setupImagePlaceholderFallback(img);
    fadeInWhenReady(img);
    thumb.appendChild(img);
    thumb.addEventListener('click', (function (idx) {
      return function () {
        if (domRefs.lightbox && domRefs.lightbox.classList.contains('open') && idx === state.cur) {
          return;
        }
        let d = idx === state.cur ? 0 : (idx > state.cur ? 1 : -1);
        openLightbox(idx, d, state.currentLightboxIsMotion);
      };
    })(i));
    thumb.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        thumb.click();
      }
    });
    track.appendChild(thumb);
  });

  initFilmstripDrag();
}

let fsTarget = 0;
let fsSyncTarget: number | null = null;
let fsSyncRaf: number | null = null;
let fsVisualScroll = 0;
let fsTransformActive = false;
let fsCommitTimer: any = null;
let fsDirectSyncTime = 0;
let fsDirectSyncValue = 0;
let fsDirectVelocity = 0;
let fsSettleTarget: number | null = null;
let fsAnimTarget: number | null = null;

// scroll-driven strip: position = swipe progress, runs on the compositor
let fsTl: Animation | null = null;
const FS_TL_SUPPORTED = typeof (window as any).ScrollTimeline === 'function'
  && typeof Element.prototype.animate === 'function';

function fsTimelinePos(): number {
  const wrap = domRefs.lightboxImgWrap as HTMLElement | null;
  const max = wrap ? wrap.scrollWidth - wrap.clientWidth : 0;
  if (wrap && max >= 1 && wrap.style.overflowX !== 'visible') {
    return clampFilmstripScroll((wrap.scrollLeft / max) * getFilmstripMaxScroll());
  }
  const target = getFilmstripTargetForPhotoProgress(state.cur);
  return target !== null ? clampFilmstripScroll(target) : 0;
}

export function engageFsTimeline() {
  if (fsTl || !FS_TL_SUPPORTED || !state.isMobile || state.currentLightboxIsMotion) return;
  const wrap = domRefs.lightboxImgWrap as HTMLElement | null;
  if (!wrap || wrap.style.overflowX === 'visible' || state.lbZoomLevel > 1) return;
  const range = getFilmstripMaxScroll();
  if (range < 1) return;
  cancelAllFsRaf();
  fsSyncTarget = null;
  fsSettleTarget = null;
  clearScheduledFilmstripCommit();
  fsTransformActive = false;
  filmstripEl.scrollLeft = 0;
  const track = getFilmstripTrack();
  track.style.transform = '';
  fsTl = track.animate(
    [{ transform: 'translate3d(0,0,0)' }, { transform: `translate3d(${-range}px,0,0)` }],
    {
      fill: 'both',
      easing: 'linear',
      timeline: new (window as any).ScrollTimeline({ source: wrap, axis: 'inline' })
    } as any
  );
}

// bake=true hands the current position back to the JS/native path without a jump
export function disengageFsTimeline(bake = true) {
  if (!fsTl) return;
  const pos = fsTimelinePos();
  fsTl.cancel();
  fsTl = null;
  if (bake) setFilmstripScroll(pos);
}

function cancelAllFsRaf() {
  if (state.fsRaf) {
    cancelAnimationFrame(state.fsRaf);
    state.fsRaf = null;
  }
  if (fsSyncRaf) {
    cancelAnimationFrame(fsSyncRaf);
    fsSyncRaf = null;
  }
  fsAnimTarget = null;
}

function getFilmstripTrack() {
  if (filmstripTrack && filmstripTrack.parentNode === filmstripEl) return filmstripTrack;
  filmstripTrack = filmstripEl.querySelector('#filmstrip-track');
  if (!filmstripTrack) {
    filmstripTrack = document.createElement('div');
    filmstripTrack.id = 'filmstrip-track';
    while (filmstripEl.firstChild) filmstripTrack.appendChild(filmstripEl.firstChild);
    filmstripEl.appendChild(filmstripTrack);
  }
  return filmstripTrack;
}

let lastFsHapticTime = 0;
let wasFsAtStart = false;
let wasFsAtEnd = false;

function triggerFilmstripHaptic() {
  const now = performance.now();
  if (now - lastFsHapticTime < 350) return;
  lastFsHapticTime = now;
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      // 25ms crisp bumper tap on boundary collision
      navigator.vibrate(25);
    } catch (_) {}
  }
}

function checkFilmstripEdge(pos: number) {
  // ONLY vibrate if the user is directly swiping / dragging the filmstrip
  if (!state.isTouchingFilmstrip || !filmstripEl || !domRefs.lightbox?.classList.contains('open')) return;
  let max = getFilmstripMaxScroll();
  if (max < 20) return;

  if (pos <= 0) {
    if (!wasFsAtStart) {
      wasFsAtStart = true;
      triggerFilmstripHaptic();
    }
  } else {
    wasFsAtStart = false;
  }

  if (pos >= max - 1) {
    if (!wasFsAtEnd) {
      wasFsAtEnd = true;
      triggerFilmstripHaptic();
    }
  } else {
    wasFsAtEnd = false;
  }
}

function clampFilmstripScroll(value: number): number {
  let max = getFilmstripMaxScroll();
  return Math.max(0, Math.min(value, max));
}

function beginFilmstripTransformScroll() {
  if (!state.isMobile || fsTransformActive) return;
  fsVisualScroll = filmstripEl.scrollLeft;
  getFilmstripTrack().style.transform = 'translate3d(' + (-fsVisualScroll) + 'px, 0, 0)';
  filmstripEl.scrollLeft = 0;
  fsTransformActive = true;
}

function setFilmstripScroll(value: number) {
  value = clampFilmstripScroll(value);
  if (state.isMobile) {
    clearScheduledFilmstripCommit();
    beginFilmstripTransformScroll();
    fsVisualScroll = value;
    getFilmstripTrack().style.transform = 'translate3d(' + (-value) + 'px, 0, 0)';
  } else {
    filmstripEl.scrollLeft = value;
  }
}

function getFilmstripScroll() {
  if (fsTl) return fsTimelinePos();
  return fsTransformActive ? fsVisualScroll : filmstripEl.scrollLeft;
}

function rememberFilmstripDirectVelocity(value: number) {
  let now = performance.now();
  if (fsDirectSyncTime) {
    let dt = now - fsDirectSyncTime;
    if (dt > 0 && dt < 80) {
      let velocity = (value - fsDirectSyncValue) / dt;
      fsDirectVelocity = fsDirectVelocity * 0.45 + velocity * 0.55;
    }
  }
  fsDirectSyncTime = now;
  fsDirectSyncValue = value;
}

let filmstripMetrics: { thumbW: number, gap: number, paddingLeft: number, elWidth: number, maxScroll: number } | null = null;

function invalidateFilmstripMetrics() {
  filmstripMetrics = null;
  disengageFsTimeline();
}

let filmstripResizeTimer: any;
function debouncedInvalidateFilmstrip() {
  clearTimeout(filmstripResizeTimer);
  filmstripResizeTimer = setTimeout(invalidateFilmstripMetrics, 150);
}
window.addEventListener('resize', debouncedInvalidateFilmstrip, { passive: true });
window.addEventListener('orientationchange', debouncedInvalidateFilmstrip, { passive: true });
window.addEventListener('lightbox-open', invalidateFilmstripMetrics, { passive: true });

function getFilmstripMetrics() {
  if (filmstripMetrics) return filmstripMetrics;

  let thumbs = filmstripEl.querySelectorAll('.filmstrip-thumb') as NodeListOf<HTMLElement>;
  if (thumbs.length < 1) return null;

  let track = getFilmstripTrack();
  let thumbW = thumbs[0].offsetWidth || (state.currentLightboxIsMotion ? 78 : (window.innerWidth >= 640 ? 62 : 52));
  let gap = parseFloat(window.getComputedStyle(track).gap) || 5;
  let elWidth = filmstripEl.clientWidth || filmstripEl.offsetWidth || window.innerWidth || 300;
  let paddingLeft = (elWidth / 2) - (thumbW / 2);
  track.style.paddingLeft = paddingLeft + 'px';
  track.style.paddingRight = paddingLeft + 'px';
  let totalWidth = paddingLeft * 2 + thumbs.length * thumbW + Math.max(0, thumbs.length - 1) * gap;
  let maxScroll = Math.max(0, totalWidth - elWidth);

  filmstripMetrics = { thumbW, gap, paddingLeft, elWidth, maxScroll };
  return filmstripMetrics;
}

function getFilmstripMaxScroll(): number {
  let metrics = getFilmstripMetrics();
  return metrics ? metrics.maxScroll : Math.max(0, filmstripEl.scrollWidth - filmstripEl.clientWidth);
}

function getFilmstripTargetForPhotoProgress(progress: number): number | null {
  let metrics = getFilmstripMetrics();
  if (!metrics) return null;

  let targetCenter = metrics.paddingLeft + progress * (metrics.thumbW + metrics.gap) + metrics.thumbW / 2;
  return targetCenter - metrics.elWidth / 2;
}

export function syncFilmstripToPhotoProgress(progress: number) {
  if (state.isTouchingFilmstrip || fsTl) return;
  cancelAllFsRaf();
  fsSyncTarget = null;
  fsSettleTarget = null;
  if (window.fsLenis) window.fsLenis.stop();

  let target = getFilmstripTargetForPhotoProgress(progress);
  if (target !== null) {
    target = clampFilmstripScroll(target);
    rememberFilmstripDirectVelocity(target);
    setFilmstripScroll(target);
    engageFsTimeline(); // lazy re-engage after a manual strip scroll
  }
}

export function settleFilmstripToPhotoProgress(progress: number) {
  if (state.isTouchingFilmstrip || fsTl) return;
  let target = getFilmstripTargetForPhotoProgress(progress);
  if (target !== null) startFilmstripSettle(target);
}

export function finishFilmstripPhotoSync(progress?: number | null) {
  if (fsTl) return;
  if (typeof progress === 'number') {
    settleFilmstripToPhotoProgress(progress);
  } else {
    if (window.fsLenis) window.fsLenis.start();
  }
}

function commitFilmstripTransformScroll() {
  if (!fsTransformActive) return;
  clearScheduledFilmstripCommit();
  let value = clampFilmstripScroll(fsVisualScroll);
  getFilmstripTrack().style.transform = '';
  filmstripEl.scrollLeft = value;
  fsTransformActive = false;
  fsVisualScroll = value;
}

function clearScheduledFilmstripCommit() {
  if (!fsCommitTimer) return;
  clearTimeout(fsCommitTimer);
  fsCommitTimer = null;
}

function scheduleFilmstripNativeCommit(delay?: number) {
  if (!state.isMobile || !fsTransformActive) {
    commitFilmstripTransformScroll();
    return;
  }
  clearScheduledFilmstripCommit();
  fsCommitTimer = setTimeout(function () {
    fsCommitTimer = null;
    requestAnimationFrame(function () {
      if (!state.fsRaf && !fsSyncRaf) commitFilmstripTransformScroll();
    });
  }, delay);
}

function resetFilmstripTransformScroll() {
  if (!filmstripEl) return;
  clearScheduledFilmstripCommit();
  if (fsTl) { fsTl.cancel(); fsTl = null; }
  fsVisualScroll = 0;
  fsTransformActive = false;
  fsDirectSyncTime = 0;
  fsDirectSyncValue = 0;
  fsDirectVelocity = 0;
  fsSettleTarget = null;
  fsAnimTarget = null;
  getFilmstripTrack().style.transform = '';
  filmstripEl.scrollLeft = 0;
}

function startFilmstripSettle(target: number) {
  target = clampFilmstripScroll(target);
  let start = getFilmstripScroll();
  let distance = target - start;
  if (Math.abs(distance) < 0.5) {
    setFilmstripScroll(target);
    if (window.fsLenis) window.fsLenis.start();
    fsSettleTarget = null;
    fsAnimTarget = null;
    return;
  }

  if ((state.fsRaf || fsSyncRaf) && fsAnimTarget !== null && Math.abs(fsAnimTarget - target) < 0.5) return;
  cancelAllFsRaf();
  if (window.fsLenis) window.fsLenis.stop();

  fsSettleTarget = target;
  fsAnimTarget = target;
  let startTime = performance.now();
  let duration = Math.max(300, Math.min(500, 250 + Math.abs(distance) * 0.4));

  function settleStep(time: number) {
    let elapsed = Math.max(0, time - startTime);
    let t = Math.min(1, elapsed / duration);
    let ease = 1 - Math.pow(1 - t, 3);
    let next = start + distance * ease;

    if (distance > 0) next = Math.min(target, Math.max(start, next));
    else next = Math.max(target, Math.min(start, next));

    setFilmstripScroll(next);
    if (t < 1) {
      fsSyncRaf = requestAnimationFrame(settleStep);
      return;
    }

    setFilmstripScroll(target);
    if (window.fsLenis) window.fsLenis.start();
    fsSyncRaf = null;
    fsSettleTarget = null;
    fsAnimTarget = null;
    fsDirectVelocity = 0;
  }

  fsSyncRaf = requestAnimationFrame(settleStep);
}

// Smooth lerp loop for mobile filmstrip tracking during swipe.
// Uses frame-rate-independent exponential decay so the filmstrip
// chases the target position without jitter or abrupt transitions.
export function startFsSync(target: number) {
  target = clampFilmstripScroll(target);
  if (window.fsLenis) window.fsLenis.stop();
  if (state.fsRaf) {
    cancelAnimationFrame(state.fsRaf);
    state.fsRaf = null;
  }
  fsSettleTarget = null;
  fsSyncTarget = target;
  fsAnimTarget = target;
  if (fsSyncRaf) return;
  let prevTime = performance.now();
  function syncLoop(time: number) {
    if (fsSyncTarget === null) {
      if (window.fsLenis) window.fsLenis.start();
      fsSyncRaf = null;
      fsAnimTarget = null;
      return;
    }
    let dt = Math.max(1, Math.min(time - prevTime, FILMSTRIP_CONFIG.syncMaxDeltaMs));
    prevTime = time;
    let current = getFilmstripScroll();
    let diff = fsSyncTarget - current;
    if (Math.abs(diff) < 0.5) {
      setFilmstripScroll(fsSyncTarget);
      if (window.fsLenis) window.fsLenis.start();
      fsSyncRaf = null;
      fsSyncTarget = null;
      fsAnimTarget = null;
      return;
    }
    let alpha = 1 - Math.exp(-FILMSTRIP_CONFIG.syncSpring * dt / 1000);
    setFilmstripScroll(current + diff * alpha);
    fsSyncRaf = requestAnimationFrame(syncLoop);
  }
  fsSyncRaf = requestAnimationFrame(syncLoop);
}

export function stopFsSync(options?: any) {
  cancelAllFsRaf();
  fsSyncTarget = null;
  fsSettleTarget = null;
  if (!options || options.commit !== false) commitFilmstripTransformScroll();
  state.isManuallyNavigating = false;
  if (window.fsLenis) window.fsLenis.start();
}

export function setActiveFilmstripThumb(idx: number) {
  if (!filmstripEl) return;
  let oldActive = filmstripEl.querySelector('.filmstrip-thumb.active') as HTMLElement | null;
  if (oldActive && oldActive.dataset.idx === String(idx)) return;
  if (oldActive) oldActive.classList.remove('active');
  let active = filmstripEl.querySelector('.filmstrip-thumb[data-idx="' + idx + '"]') as HTMLElement | null;
  if (active) active.classList.add('active');
}

export function updateFilmstrip() {
  setActiveFilmstripThumb(state.cur);
  if (fsTl) return;

  let active = filmstripEl.querySelector('.filmstrip-thumb[data-idx="' + state.cur + '"]') as HTMLElement | null;
  if (active) {
    let metricTarget = getFilmstripTargetForPhotoProgress(state.cur);
    if (metricTarget !== null) {
      fsTarget = clampFilmstripScroll(metricTarget);
    } else {
      let wrapW = filmstripEl.offsetWidth;
      let thumbL = active.offsetLeft;
      let thumbW = active.offsetWidth;
      fsTarget = clampFilmstripScroll(thumbL - wrapW / 2 + thumbW / 2);
    }
    if (!state.isMobile || state.isManuallyNavigating) {
      if ((state.fsRaf || fsSyncRaf) && fsAnimTarget !== null && Math.abs(fsAnimTarget - fsTarget) < 0.5) {
        return;
      }
      if (state.fsRaf || fsSyncRaf) {
        // If already animating, drop into lerp mode for smooth continuous chasing
        startFsSync(fsTarget);
      } else {
        // Cold start: play strict smooth ease-out
        stopFsSync({ commit: false });
        // Stop lenis immediately so it doesn't fight the RAF animation from frame 0
        if (window.fsLenis) window.fsLenis.stop();
        let startPos = getFilmstripScroll();
        if (Math.abs(fsTarget - startPos) < 0.5) {
          setFilmstripScroll(fsTarget);
          state.isManuallyNavigating = false;
          return;
        }
        fsAnimTarget = fsTarget;
        // Pre-seed startTime so frame 1 has a real elapsed value (no dead first frame)
        let startTime = performance.now();
        let duration = FILMSTRIP_CONFIG.scrollDuration;

        function step(time: number) {
          let elapsed = Math.max(0, time - startTime);
          if (elapsed >= duration) {
            setFilmstripScroll(fsTarget);
            if (window.fsLenis) window.fsLenis.start();
            state.fsRaf = null;
            fsAnimTarget = null;
            state.isManuallyNavigating = false;
            return;
          }
          // easeOutCubic — no ease-in, starts moving immediately
          let t = Math.min(1, elapsed / duration);
          let ease = 1 - Math.pow(1 - t, 3);
          setFilmstripScroll(startPos + (fsTarget - startPos) * ease);
          state.fsRaf = requestAnimationFrame(step);
        }
        state.fsRaf = requestAnimationFrame(step);
      }
    } else {
      if (!state.isTouchingFilmstrip) startFsSync(fsTarget);
    }
  }
}

let isUserInteracting = false;
domRefs.lightbox.addEventListener('touchstart', function () {
  isUserInteracting = true;
  clearTimeout(state.filmstripHideTimer);
}, { passive: true });
window.addEventListener('touchend', function () {
  isUserInteracting = false;
  state.isTouchingFilmstrip = false;
  if (filmstripWrap.classList.contains('visible')) {
    clearTimeout(state.filmstripHideTimer);
    state.filmstripHideTimer = setTimeout(hideFilmstrip, FILMSTRIP_CONFIG.activeHideDelay);
  }
}, { passive: true });

domRefs.lightbox.addEventListener('mousedown', function () {
  isUserInteracting = true;
  clearTimeout(state.filmstripHideTimer);
}, { passive: true });
window.addEventListener('mouseup', function () {
  isUserInteracting = false;
  state.isTouchingFilmstrip = false;
  if (filmstripWrap.classList.contains('visible')) {
    clearTimeout(state.filmstripHideTimer);
    state.filmstripHideTimer = setTimeout(hideFilmstrip, FILMSTRIP_CONFIG.activeHideDelay);
  }
}, { passive: true });

export function showFilmstrip() {
  const lb = domRefs.lightbox;
  const content = domRefs.lightboxContent;
  const isPhonePortraitExpanded = lb?.dataset.lbLayout === 'phone'
    && !window.matchMedia('(orientation: landscape) and (max-height: 500px)').matches
    && !!content?.classList.contains('desc-open');
  if (isPhonePortraitExpanded) {
    hideFilmstrip(true);
    return;
  }
  buildFilmstrip();
  updateFilmstrip();
  filmstripWrap.classList.add('visible');
  domRefs.lightbox.classList.add('filmstrip-visible');
  clearTimeout(state.filmstripHideTimer);
  if (!isUserInteracting) {
    state.filmstripHideTimer = setTimeout(hideFilmstrip, FILMSTRIP_CONFIG.activeHideDelay);
  }
}

export function hideFilmstrip(force = false) {
  // Don't hide if the cursor is still in the wrap or the lift zone, unless forced (e.g. on lightbox close)
  if (!force && (filmstripWrap.matches(':hover') || (liftZone && liftZone.matches(':hover')))) {
    state.filmstripHideTimer = setTimeout(hideFilmstrip, FILMSTRIP_CONFIG.hoverRetryDelay);
    return;
  }
  clearTimeout(state.filmstripHideTimer);
  state.filmstripHideTimer = null;
  filmstripWrap.style.transition = '';
  filmstripWrap.style.filter = '';
  filmstripWrap.style.opacity = '';
  filmstripWrap.classList.remove('visible');
  domRefs.lightbox.classList.remove('filmstrip-visible');
}

window.addEventListener('lightbox-open', function () {
  let pos = getFilmstripScroll();
  let max = getFilmstripMaxScroll();
  wasFsAtStart = pos <= 0;
  wasFsAtEnd = max > 0 && pos >= max - 1;
  requestAnimationFrame(engageFsTimeline);
});

window.addEventListener('lightbox-close', function () {
  disengageFsTimeline(false);
  hideFilmstrip(true);
  stopFsSync({ commit: false });
  wasFsAtStart = false;
  wasFsAtEnd = false;
});

filmstripEl.addEventListener('scroll', function () {
  checkFilmstripEdge(getFilmstripScroll());
}, { passive: true });

// keep filmstrip visible while hovering it
filmstripWrap.addEventListener('mouseenter', function () { clearTimeout(state.filmstripHideTimer); });
filmstripWrap.addEventListener('mouseleave', function () {
  // grace period — prevents flicker and allows cursor to move back in
  state.filmstripHideTimer = setTimeout(hideFilmstrip, FILMSTRIP_CONFIG.mouseLeaveDelay);
});
let fsTouchStartX = 0;
filmstripWrap.addEventListener('touchstart', function (e) {
  if (e.touches && e.touches.length === 1) {
    fsTouchStartX = e.touches[0].clientX;
  }
  clearTimeout(state.filmstripHideTimer);
  state.isTouchingFilmstrip = true;
  disengageFsTimeline();
  stopFsSync();
}, { passive: true });

filmstripWrap.addEventListener('touchmove', function (e) {
  if (!e.touches || e.touches.length !== 1) return;
  let pos = getFilmstripScroll();
  let max = getFilmstripMaxScroll();
  if (max < 20) return;
  let dx = e.touches[0].clientX - fsTouchStartX;
  if (pos <= 0 && dx > 8) {
    if (!wasFsAtStart) {
      wasFsAtStart = true;
      triggerFilmstripHaptic();
    }
  } else if (pos >= max - 1 && dx < -8) {
    if (!wasFsAtEnd) {
      wasFsAtEnd = true;
      triggerFilmstripHaptic();
    }
  }
}, { passive: true });

filmstripWrap.addEventListener('touchend', function () {
  state.filmstripHideTimer = setTimeout(hideFilmstrip, FILMSTRIP_CONFIG.touchHideDelay);
  state.isTouchingFilmstrip = false;
}, { passive: true });

// invisible lift zone — hovering bottom of screen revives hidden filmstrip
if (liftZone) {
  liftZone.addEventListener('mouseenter', function () {
    clearTimeout(state.filmstripHideTimer);
    showFilmstrip();
  });
  liftZone.addEventListener('mouseleave', function () {
    // if mouse left lift zone without entering filmstrip, wait a bit
    state.filmstripHideTimer = setTimeout(hideFilmstrip, FILMSTRIP_CONFIG.liftZoneLeaveDelay);
  });
}

// Capture wheel events early to trigger UI logic (scroll handled by fsLenis)
filmstripWrap.addEventListener('wheel', function (_e) {
  stopFsSync();
  clearTimeout(state.filmstripHideTimer);
  state.filmstripHideTimer = setTimeout(hideFilmstrip, FILMSTRIP_CONFIG.touchHideDelay);
}, { passive: true, capture: true });

let filmstripDragInitialized = false;

// click-drag scroll
function initFilmstripDrag() {
  if (filmstripDragInitialized) return;
  filmstripDragInitialized = true;
  let isDragging = false;
  let dragStartX = 0;
  let scrollStart = 0;
  let dragMoved = false;

  filmstripEl.addEventListener('mousedown', function (e) {
    if (e.button !== 0) return;
    isDragging = true;
    dragMoved = false;
    state.isTouchingFilmstrip = true;
    disengageFsTimeline();
    stopFsSync();
    if (window.fsLenis) window.fsLenis.stop();
    dragStartX = e.clientX;
    scrollStart = filmstripEl.scrollLeft;
    filmstripEl.classList.add('dragging');
    clearTimeout(state.filmstripHideTimer);
  });

  document.addEventListener('mousemove', function (e) {
    if (!isDragging) return;
    let dx = e.clientX - dragStartX;
    if (Math.abs(dx) > 3) dragMoved = true;
    filmstripEl.scrollLeft = scrollStart - dx;
  });

  document.addEventListener('mouseup', function () {
    if (!isDragging) return;
    isDragging = false;
    filmstripEl.classList.remove('dragging');
    if (window.fsLenis) window.fsLenis.start();
    state.filmstripHideTimer = setTimeout(hideFilmstrip, FILMSTRIP_CONFIG.dragHideDelay);
  });

  // suppress click on thumbs if we just dragged
  filmstripEl.addEventListener('click', function (e) {
    if (dragMoved) { e.stopPropagation(); dragMoved = false; }
  }, true);
}

setFilmstripVisibilityHandlers({
  show: showFilmstrip,
  hide: hideFilmstrip
});
