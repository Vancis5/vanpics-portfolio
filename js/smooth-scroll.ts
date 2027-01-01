import Lenis from 'lenis';
import { APP_CONFIG } from './app/config.js';
import { state } from './app/state.js';
import type { CustomLenis } from './types.js';

function setupEdgeHaptics() {
  const EDGE_THRESHOLD = 18; // Tight anti-wiggle deadzone: absorbs edge jiggle, arms immediately once moving
  let lastEdgeHapticTime = 0;

  function triggerEdgeHaptic() {
    const now = performance.now();
    if (now - lastEdgeHapticTime < 500) return;
    lastEdgeHapticTime = now;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        // 28ms crisp mechanical bumper tap when slamming into top/bottom boundaries
        navigator.vibrate(28);
      } catch (_) {}
    }
  }

  let topArmed = false;
  let bottomArmed = false;
  let gestureStartedNearTop = true;
  let gestureStartedNearBottom = false;
  let cachedMaxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

  function refreshMaxScroll() {
    cachedMaxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  }

  function checkEdge(scrollPos: number) {
    if (document.body.classList.contains('lightbox-open')) return;
    const maxScroll = cachedMaxScroll;
    if (maxScroll < EDGE_THRESHOLD * 2) return;

    if (scrollPos <= 0) {
      if (topArmed && !gestureStartedNearTop) {
        topArmed = false;
        triggerEdgeHaptic();
      }
    } else if (scrollPos >= maxScroll - 2) {
      if (bottomArmed && !gestureStartedNearBottom) {
        bottomArmed = false;
        triggerEdgeHaptic();
      }
    } else {
      if (scrollPos >= EDGE_THRESHOLD) {
        topArmed = true;
        gestureStartedNearTop = false;
      } else {
        topArmed = false;
      }

      if (scrollPos <= maxScroll - EDGE_THRESHOLD) {
        bottomArmed = true;
        gestureStartedNearBottom = false;
      } else {
        bottomArmed = false;
      }
    }
  }

  window.addEventListener('touchstart', () => {
    refreshMaxScroll();
    const scrollPos = window.scrollY || document.documentElement.scrollTop || 0;
    gestureStartedNearTop = scrollPos < EDGE_THRESHOLD;
    gestureStartedNearBottom = scrollPos > cachedMaxScroll - EDGE_THRESHOLD;
  }, { passive: true });

  window.addEventListener('resize', refreshMaxScroll, { passive: true });
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(refreshMaxScroll).observe(document.body);
  }

  window.addEventListener('scroll', () => {
    const scrollPos = window.scrollY || document.documentElement.scrollTop || 0;
    checkEdge(scrollPos);
  }, { passive: true });
}

export function initSmoothScroll(options: any = {}) {
  setupEdgeHaptics();

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const updateCustomScrollbar = options.updateCustomScrollbar || function () {};
  const updateHeroOverlay = options.updateHeroOverlay || function () {};

  function updateScrollDrivenUi(scroll?: number) {
    const scrollPos = (typeof scroll === 'number') ? scroll : (window.scrollY || 0);
    state.heroScrollY = scrollPos;
    updateHeroOverlay(scrollPos);
    updateCustomScrollbar();
  }

  if (window.matchMedia('(hover: none)').matches) {
    window.addEventListener('scroll', function () {
      updateScrollDrivenUi();
    }, { passive: true });
    updateScrollDrivenUi();
    return;
  }

  const smoothScrollConfig = APP_CONFIG.smoothScroll;
  const lenis = new Lenis({
    lerp: smoothScrollConfig.lerp,
    smoothWheel: true,
    wheelMultiplier: smoothScrollConfig.wheelMultiplier,
    infinite: false,
    autoResize: false
  });
  (window as any).lenis = lenis;

  // Keep Lenis scroll limit in sync when lazy images change document height
  let lenisResizeTimer: any;
  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      clearTimeout(lenisResizeTimer);
      lenisResizeTimer = setTimeout(function () {
        lenis.resize();
      }, smoothScrollConfig.resizeDebounce);
    }).observe(document.body);
  }

  function syncLenisToReality() {
    const mainLenis = (window as any).lenis;
    if (!mainLenis || window._scrollbarDragging) return;
    const pos = document.documentElement.scrollTop || 0;
    const delta = Math.abs(mainLenis.animatedScroll - pos);
    if (delta > smoothScrollConfig.desyncThreshold) {
      mainLenis.animatedScroll = pos;
      mainLenis.targetScroll = pos;
      mainLenis.velocity = 0;
      mainLenis.isScrolling = false;
      if (mainLenis.animate) mainLenis.animate.stop();
    }
  }

  window.addEventListener('scroll', syncLenisToReality, { passive: true });
  window.addEventListener('wheel', syncLenisToReality, { capture: true, passive: true });
  window.addEventListener('pageshow', function () {
    requestAnimationFrame(syncLenisToReality);
  });

  const filmstripEl = document.getElementById('filmstrip');
  const filmstripWrap = document.getElementById('filmstrip-wrap');
  if (filmstripEl) {
    window.fsLenis = new Lenis({
      wrapper: filmstripEl,
      content: filmstripEl,
      eventsTarget: filmstripWrap || filmstripEl,
      orientation: 'horizontal',
      gestureOrientation: 'both',
      smoothWheel: true,
      lerp: smoothScrollConfig.lerp,
      autoResize: false
    }) as unknown as CustomLenis;

    let fsResizeTimer: any;
    new ResizeObserver(function () {
      clearTimeout(fsResizeTimer);
      fsResizeTimer = setTimeout(function () {
        if (window.fsLenis) window.fsLenis.resize();
      }, smoothScrollConfig.resizeDebounce);
    }).observe(filmstripEl);
  }

  window.addEventListener('scroll', function () {
    updateScrollDrivenUi();
  }, { passive: true });

  let rafId: number | null = null;
  let lastActivityTime = 0;
  const IDLE_GRACE_MS = 220;

  function isLenisActive(instance: any): boolean {
    if (!instance) return false;
    return Boolean(instance.isScrolling || Math.abs(instance.velocity || 0) > 0.001);
  }

  function startLenisRaf() {
    lastActivityTime = performance.now();
    if (rafId !== null || document.hidden) return;
    const mainLenis = (window as any).lenis;
    if (mainLenis) mainLenis.time = lastActivityTime;
    if (window.fsLenis) window.fsLenis.time = lastActivityTime;
    rafId = requestAnimationFrame(lenisRaf);
  }

  function lenisRaf(time: number) {
    if (document.hidden) {
      rafId = null;
      return;
    }

    const mainLenis = (window as any).lenis;
    if (mainLenis) {
      if (window._scrollbarDragging || !mainLenis.time || (time - mainLenis.time) > 100) {
        mainLenis.time = time;
      }
      mainLenis.raf(time);
    }
    // Only tick fsLenis when filmstrip is visible and not on mobile (mobile uses native/compositor scroll, wheel smoothing does nothing)
    const fsWrap = document.getElementById('filmstrip-wrap');
    const fsVisible = Boolean(window.fsLenis && !state.isMobile && fsWrap && fsWrap.classList.contains('visible'));
    if (fsVisible && window.fsLenis) {
      if (!window.fsLenis.time || (time - window.fsLenis.time) > 100) {
        window.fsLenis.time = time;
      }
      window.fsLenis.raf(time);
    }

    const active = isLenisActive(mainLenis) || (fsVisible && isLenisActive(window.fsLenis));
    if (active) {
      lastActivityTime = time;
    }
    if (active || (time - lastActivityTime) < IDLE_GRACE_MS) {
      rafId = requestAnimationFrame(lenisRaf);
    } else {
      rafId = null;
    }
  }

  // Wrap scrollTo so programmatic smooth scrolls wake the rAF loop
  const origMainScrollTo = lenis.scrollTo.bind(lenis);
  (lenis as any).scrollTo = function (...args: any[]) {
    startLenisRaf();
    return (origMainScrollTo as any)(...args);
  };
  if (window.fsLenis && typeof (window.fsLenis as any).scrollTo === 'function') {
    const origFsScrollTo = (window.fsLenis as any).scrollTo.bind(window.fsLenis);
    (window.fsLenis as any).scrollTo = function (...args: any[]) {
      startLenisRaf();
      return origFsScrollTo(...args);
    };
  }

  window.addEventListener('wheel', startLenisRaf, { passive: true, capture: true });
  window.addEventListener('touchstart', startLenisRaf, { passive: true });
  window.addEventListener('scroll', startLenisRaf, { passive: true });
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'PageDown' || e.key === 'PageUp' || e.key === 'Home' || e.key === 'End') {
      startLenisRaf();
    }
  }, { passive: true });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && (isLenisActive((window as any).lenis) || isLenisActive(window.fsLenis))) {
      startLenisRaf();
    }
  });

  lenis.on('scroll', function (event: any) {
    updateScrollDrivenUi(event.scroll);
  });

  window.addEventListener('lightbox-open', function () {
    const mainLenis = (window as any).lenis;
    if (mainLenis) mainLenis.stop();
  });

  const lenisStyle = document.createElement('style');
  lenisStyle.textContent = 'html.lenis,html.lenis body{height:auto}html.lenis,html.lenis-scrolling{overflow-x:clip!important;overflow-y:auto!important}html.lenis-stopped{overflow:auto!important}';
  document.head.appendChild(lenisStyle);
}
