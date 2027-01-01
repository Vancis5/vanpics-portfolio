import { domRefs } from './dom.js';
import { state } from './state.js';

let filmstripVisibilityHandlers: any = {};
let startLoopsCallback: (() => void) | null = null;

export function setFilmstripVisibilityHandlers(handlers: any) {
  filmstripVisibilityHandlers = handlers || {};
}

export function setStartLoopsCallback(callback: (() => void) | null) {
  startLoopsCallback = callback;
}


// ── MOTION: swap this to change which video plays ──

export function showFilmstripIfReady() {
  if (typeof filmstripVisibilityHandlers.show === 'function') filmstripVisibilityHandlers.show();
  window.dispatchEvent(new CustomEvent('filmstrip-show'));
}

export function hideFilmstripIfReady(force?: boolean) {
  if (typeof filmstripVisibilityHandlers.hide === 'function') filmstripVisibilityHandlers.hide(force);
  window.dispatchEvent(new CustomEvent('filmstrip-hide', { detail: { force } }));
}

export function clearFilmstripHideTimerIfReady() {
  if (typeof state.filmstripHideTimer !== 'undefined' && state.filmstripHideTimer) {
    window.clearTimeout(state.filmstripHideTimer);
  }
}

export function setFilmstripLiftZoneDisplay(display: string) {
  const liftZone = domRefs.filmstripLiftZone;
  if (liftZone) liftZone.style.display = display;
}

export function startLoopsIfReady() {
  if (typeof startLoopsCallback === 'function') startLoopsCallback();
  window.dispatchEvent(new CustomEvent('app-start-loops'));
}

// GLOW BALL
const glowBall = domRefs.glowBall;
let glowX = window.innerWidth / 2, glowY = window.innerHeight / 2;
let glowTargetX = glowX, glowTargetY = glowY;
let mouseInHero = false;

// Declared at outer scope so bootstrap.js can always find it via typeof check,
// even under strict mode or future ES module migration.
export let animateGlow: (() => void) | null = null;

if (glowBall && domRefs.hero) {
  const hero = domRefs.hero;
  // ⚡ Bolt: Cache hero offset to avoid synchronous layout reads on mousemove
  let heroOffsetX = 0;
  let heroOffsetY = 0;

  function wakeGlow() {
    if (!state.glowRafId && typeof animateGlow === 'function' && state.heroVisible && state.pageVisible) {
      state.glowRafId = requestAnimationFrame(animateGlow);
    }
  }

  hero.addEventListener('mouseenter', function () {
    mouseInHero = true;
    const rect = hero.getBoundingClientRect();
    heroOffsetX = rect.left + window.scrollX;
    heroOffsetY = rect.top + window.scrollY;
    startLoopsIfReady();
    wakeGlow();
  });
  hero.addEventListener('mouseleave', function () {
    mouseInHero = false;
    wakeGlow();
  });
  hero.addEventListener('mousemove', function (e) {
    // ⚡ Bolt: Use e.pageX/Y and cached offsets to avoid layout thrashing
    glowTargetX = e.pageX - heroOffsetX;
    glowTargetY = e.pageY - heroOffsetY;
    wakeGlow();
  });
  window.addEventListener('scroll', function () {
    if (mouseInHero && state.heroVisible) wakeGlow();
  }, { passive: true });
  animateGlow = function () {
    try {
      const scrollFade = Math.max(0, 1 - (window.scrollY / 350));
      const targetOp = (mouseInHero && state.heroVisible && state.pageVisible) ? scrollFade : 0;

      if (glowBall.style.opacity !== String(targetOp)) {
        glowBall.style.opacity = String(targetOp);
      }

      // Stop loop if faded out
      if (targetOp === 0 && (!glowBall.style.opacity || parseFloat(glowBall.style.opacity) < 0.01)) {
        state.glowRafId = null;
        return;
      }

      const dx = glowTargetX - glowX;
      const dy = glowTargetY - glowY;
      if (Math.abs(dx) < 0.1 && Math.abs(dy) < 0.1) {
        glowX = glowTargetX;
        glowY = glowTargetY;
        glowBall.style.transform = `translate(-50%, -50%) translate3d(${glowX}px, ${glowY}px, 0)`;
        state.glowRafId = null;
        return;
      }

      glowX += dx * 0.08;
      glowY += dy * 0.08;
      glowBall.style.transform = `translate(-50%, -50%) translate3d(${glowX}px, ${glowY}px, 0)`;
    } catch (error) {
      console.error('Error in glow animation loop:', error);
      state.glowRafId = null;
      return;
    }
    state.glowRafId = requestAnimationFrame(animateGlow as FrameRequestCallback);
  };
}

// FOOTER GLOW BALL
const footerGlow = domRefs.footerGlowBall;
const siteFooter = domRefs.siteFooter;
let footerGlowX = 0, footerGlowY = 0;
let footerGlowTargetX = 0, footerGlowTargetY = 0;
let mouseInFooter = false;
let footerGlowRafId: number | null = null;

function animateFooterGlow() {
  if (!mouseInFooter) {
    footerGlowRafId = null;
    return;
  }
  const dx = footerGlowTargetX - footerGlowX;
  const dy = footerGlowTargetY - footerGlowY;
  if (Math.abs(dx) < 0.1 && Math.abs(dy) < 0.1) {
    footerGlowX = footerGlowTargetX;
    footerGlowY = footerGlowTargetY;
    if (footerGlow) {
      footerGlow.style.translate = `${footerGlowX}px ${footerGlowY}px`;
    }
    footerGlowRafId = null;
    return;
  }
  footerGlowX += dx * 0.08;
  footerGlowY += dy * 0.08;
  if (footerGlow) {
    footerGlow.style.translate = `${footerGlowX}px ${footerGlowY}px`;
  }
  footerGlowRafId = requestAnimationFrame(animateFooterGlow);
}

if (footerGlow && siteFooter) {
  // ⚡ Bolt: Cache footer offset to avoid synchronous layout reads on mousemove
  let footerOffsetX = 0;
  let footerOffsetY = 0;

  siteFooter.addEventListener('mouseenter', function () {
    mouseInFooter = true;
    const rect = siteFooter.getBoundingClientRect();
    footerOffsetX = rect.left + window.scrollX;
    footerOffsetY = rect.top + window.scrollY;

    if (!footerGlowRafId) {
      footerGlowRafId = requestAnimationFrame(animateFooterGlow);
    }
  });
  siteFooter.addEventListener('mouseleave', function () {
    mouseInFooter = false;
  });
  siteFooter.addEventListener('mousemove', function (e) {
    // ⚡ Bolt: Use e.pageX/Y and cached offsets to avoid layout thrashing
    footerGlowTargetX = e.pageX - footerOffsetX;
    footerGlowTargetY = e.pageY - footerOffsetY;
    if (!footerGlowRafId && mouseInFooter) {
      footerGlowRafId = requestAnimationFrame(animateFooterGlow);
    }
  });
}
