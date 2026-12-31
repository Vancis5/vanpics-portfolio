import { APP_CONFIG } from './config.js';
import { domRefs } from './dom.js';
import { state, updateActivePhotos } from './state.js';
import { getCategorySlug, getInternalCategory, motionProjects, updateMediaLibrary } from './media-data.js';
import { slugify, pruneRatioCache, safeStorage } from './utils.js';
import { closeLightbox, initBlurRenderer, openLightbox, startUnifiedMotionPlayer, toggleLightboxDesc } from './lightbox.js';
import { buildMasonry, initFilters, rebuildGallery, getMasonryColumnCount } from './gallery.js';
import { buildCarousel, recalculateCarouselLayout, setCarouselReadyCallback, tick, triggerExposurePulse } from './hero-carousel.js';
import { animateGlow, setStartLoopsCallback } from './core.js';
import { updateStickyHeaderSurface } from './sticky-header.js';
import { initLightboxMouseNav } from './lightbox-nav.js';
import { perfMark, perfMeasure } from './perf.js';
import type { Photo, Video } from '../types.js';

const MEDIA_CACHE_KEY = 'vanpics_media_cache_v1';

// buildCarousel internally waits for images, then calls onReady
// we hook into that by wrapping the final reveal
const LOADER_CONFIG = APP_CONFIG.loader;
const ROUTING_CONFIG = APP_CONFIG.routing;
const MASONRY_CONFIG = APP_CONFIG.masonry;

function liftLoader() {
  const loader = domRefs.loader;
  if (loader) {
    loader.classList.remove('visible');
    loader.classList.add('lifting');
  }
  triggerExposurePulse();
  document.body.classList.add('hero-revealed');
  setTimeout(function () { if (loader) loader.style.display = 'none'; }, LOADER_CONFIG.liftDuration);
  setTimeout(function () {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(initBlurRenderer);
    } else {
      initBlurRenderer();
    }
  }, LOADER_CONFIG.liftDuration + 1500);
}

// Lift loader via direct callback — no MutationObserver (flaky in Firefox)
let _loaderLifted = false;
let _allowCurtainLift = false;
async function safeLift() {
  if (_loaderLifted) return;
  const fontsPromise = (window as any).__fontsReady || (document.fonts ? document.fonts.ready : Promise.resolve());
  try {
    await fontsPromise;
  } catch (_) {}
  if (!_loaderLifted) {
    _loaderLifted = true;
    liftLoader();
  }
}

// Hard fallback: lift after hardFallbackDelay no matter what so site never hangs
setTimeout(safeLift, LOADER_CONFIG.hardFallbackDelay);

async function onReadyToLift() {
  if (!_allowCurtainLift) return;
  const fontsPromise = (window as any).__fontsReady || (document.fonts ? document.fonts.ready : Promise.resolve());
  try {
    // Fonts load first before anything pops up
    await fontsPromise;
  } catch (_) {}

  setTimeout(safeLift, LOADER_CONFIG.carouselReadyDelay);
}

setCarouselReadyCallback(onReadyToLift);

function scrollToGallery() {
  const lenis = (window as any).lenis;
  if (lenis) {
    lenis.scrollTo('#gallery-section');
  } else {
    domRefs.gallerySection.scrollIntoView({ behavior: 'smooth' });
  }
}

function bindStaticUiHandlers() {
  if (domRefs.scrollHint) domRefs.scrollHint.addEventListener('click', scrollToGallery);
  if (domRefs.lightboxClose) domRefs.lightboxClose.addEventListener('click', closeLightbox);
  initLightboxMouseNav();

  document.addEventListener('click', function (e) {
    const target = e.target as HTMLElement;
    if (!target) return;
    const descButton = target.closest('#lightbox-desc-toggle');
    if (descButton) {
      toggleLightboxDesc();
      return;
    }

    const startButton = target.closest('.motion-start-button[data-player-id]') as HTMLElement;
    if (!startButton) return;
    const playerId = startButton.dataset.playerId;
    if (playerId) startUnifiedMotionPlayer(playerId);
  });
}

function initScrollHintDismiss() {
  if (!domRefs.scrollHint) return;

  function onScroll() {
    if (!domRefs.scrollHint) return;
    const heroHeight = domRefs.hero ? domRefs.hero.offsetHeight : window.innerHeight;
    if (window.scrollY >= heroHeight * 0.5) {
      domRefs.scrollHint.classList.add('faded-out');
      window.removeEventListener('scroll', onScroll);
    }
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

bindStaticUiHandlers();
initScrollHintDismiss();

updateStickyHeaderSurface();
window.addEventListener('resize', updateStickyHeaderSurface, { passive: true });
window.addEventListener('orientationchange', updateStickyHeaderSurface, { passive: true });

// Rebuild masonry on resize to handle column count changes (width-only check to avoid mobile address bar flicker)
let _masonryResizeTimer: any;
let _lastMasonryWidth = window.innerWidth;
let _lastColumnCount = getMasonryColumnCount();
window.addEventListener('resize', function () {
  if (window.innerWidth === _lastMasonryWidth) return;
  _lastMasonryWidth = window.innerWidth;

  clearTimeout(_masonryResizeTimer);
  _masonryResizeTimer = setTimeout(function () {
    const oldIsMobile = state.isMobile;
    state.isMobile = window.matchMedia('(hover: none)').matches;
    if (state.isMobile !== oldIsMobile) {
      buildCarousel(true);
    } else {
      recalculateCarouselLayout();
    }

    const newColumnCount = getMasonryColumnCount();
    if (newColumnCount !== _lastColumnCount) {
      _lastColumnCount = newColumnCount;
      buildMasonry();
    }
  }, MASONRY_CONFIG.resizeDebounce);
});

// Visibility & Animation Loop Management
export function startLoops() {
  if (state.heroVisible && state.pageVisible) {
    if (!state.heroRafId) state.heroRafId = requestAnimationFrame(tick);
    if (!state.glowRafId && typeof animateGlow === 'function') state.glowRafId = requestAnimationFrame(animateGlow);
  }
}

window.addEventListener('app-start-loops', startLoops);
setStartLoopsCallback(startLoops);

// Pause hero carousel when scrolled out of view to save GPU/CPU for masonry scrolling.
// Resume immediately when hero enters viewport.
if (domRefs.hero) {
  const heroObserver = new IntersectionObserver(function (entries) {
    const isIntersecting = entries[0].isIntersecting;
    if (domRefs.lightbox && domRefs.lightbox.classList.contains('open')) {
      state.heroVisible = false;
      return;
    }
    state.heroVisible = isIntersecting;
    if (isIntersecting) {
      startLoops();
    }
  }, { rootMargin: '150px 0px 150px 0px' });
  heroObserver.observe(domRefs.hero);
}

state.heroVisible = true;
startLoops();

window.addEventListener('lightbox-open', function () {
  state.heroVisible = false;
});

window.addEventListener('lightbox-close', function () {
  const heroRect = domRefs.hero ? domRefs.hero.getBoundingClientRect() : null;
  state.heroVisible = !heroRect || heroRect.bottom > -50;
  if (state.heroVisible) startLoops();
});

document.addEventListener('visibilitychange', function () {
  state.pageVisible = !document.hidden;
  startLoops();
});

// Pre-warm blur renderer on first card touch or hover so lightbox opens instantly with blur
const prewarmBlur = (e: Event) => {
  const target = e.target as HTMLElement;
  if (target && target.closest && target.closest('.photo-card, .carousel-item')) {
    initBlurRenderer();
  }
};
document.addEventListener('pointerenter', prewarmBlur, { capture: true, once: true });
document.addEventListener('touchstart', prewarmBlur, { capture: true, once: true, passive: true });

// JIT proactive layer promotion for hero carousel hover scale
if (domRefs.hero) {
  domRefs.hero.addEventListener('pointerenter', function (e) {
    const item = (e.target as HTMLElement).closest('.carousel-item');
    if (!item) return;
    const img = item.querySelector('img') as HTMLElement | null;
    if (img) img.style.willChange = 'transform';
  }, true);

  domRefs.hero.addEventListener('pointerleave', function (e) {
    const item = (e.target as HTMLElement).closest('.carousel-item') as HTMLElement | null;
    if (!item) return;
    const img = item.querySelector('img') as HTMLElement | null;
    if (!img) return;

    const timer = window.setTimeout(function () {
      if (!item.matches(':hover')) {
        img.style.willChange = 'auto';
      }
    }, 1600);
    item.dataset.unpromoteTimer = String(timer);
  }, true);

  domRefs.hero.addEventListener('transitionend', function (e) {
    const target = e.target as HTMLElement | null;
    if (target && target.tagName === 'IMG') {
      const item = target.closest('.carousel-item') as HTMLElement | null;
      if (item) {
        if (item.dataset.unpromoteTimer) {
          window.clearTimeout(Number(item.dataset.unpromoteTimer));
          delete item.dataset.unpromoteTimer;
        }
        if (!item.matches(':hover')) {
          target.style.willChange = 'auto';
        }
      }
    }
  });
}

// Deep Link Initial Load
let _isInitialDeepLink = true; // true only for the very first checkHash call (from renderUI)
let checkHashRetries = 0;
const MAX_CHECK_HASH_RETRIES = 20;

async function checkHash() {
  const fullHash = window.location.hash.substring(1);

  const lb = domRefs.lightbox;
  const isLbOpen = lb && lb.classList.contains('open');

  // If no item slug and lightbox is open, close it (User clicked back from item to category)
  if (fullHash.split('/').length < 2 && isLbOpen) {
    closeLightbox();
    return;
  }

  if (!fullHash) {
    _isInitialDeepLink = false;
    return;
  }

  const parts = fullHash.split('/');
  const catSlug = parts[0];
  const itemSlug = parts[1];

  const targetCat = getInternalCategory(catSlug);

  // 1. If we're not in the right category, switch it first
  if (state.currentCategory !== targetCat) {
    if (state.isLightboxClosing || state.isLightboxDismissing || (performance.now() - (state.lightboxClosedTime || 0) < 450)) {
      let currentSlug = getCategorySlug(state.currentCategory);
      history.replaceState(null, '', '#' + currentSlug);
      return;
    }
    rebuildGallery(targetCat);
    // Wait for rebuild, then re-check for the item
    setTimeout(checkHash, ROUTING_CONFIG.galleryRecheckDelay);
    return;
  }

  // 2. If we are in the right category, check for the specific item
  if (itemSlug && itemSlug.trim().length > 0) {
    const items = state.currentCategory === 'motion' ? motionProjects : state.activePhotos;
    if (items.length === 0 && state.currentCategory !== 'motion') {
      if (++checkHashRetries <= MAX_CHECK_HASH_RETRIES) {
        setTimeout(checkHash, ROUTING_CONFIG.itemRecheckDelay);
      }
      return;
    }
    checkHashRetries = 0;

    for (let i = 0; i < items.length; i++) {
      const itemTitleSlug = slugify(items[i].title);
      if (itemTitleSlug && itemTitleSlug === itemSlug) {
        // If already open to this item, do nothing
        if (isLbOpen && state.cur === i) return;

        // Deep link guard: if the user landed directly on this photo URL (e.g. from a
        // share link), there's no history entry beneath it — back would exit the site.
        // Fix: replace the current entry with a clean #cat URL, then push the photo
        // hash back on top so back always lands safely on the category view.
        if (_isInitialDeepLink && itemSlug) {
          history.replaceState(null, '', '#' + catSlug);
          history.pushState(null, '', '#' + catSlug + '/' + itemSlug);
        }
        _isInitialDeepLink = false;

        const fontsPromise = (window as any).__fontsReady || (document.fonts ? document.fonts.ready : Promise.resolve());
        try {
          await fontsPromise;
        } catch (_) {}

        state.isPopState = true;
        openLightbox(i, 0, state.currentCategory === 'motion');
        setTimeout(function () { state.isPopState = false; }, ROUTING_CONFIG.itemRecheckDelay);
        return;
      }
    }
  }

  _isInitialDeepLink = false;
}

window.addEventListener('popstate', function () {
  state.isPopState = true;
  checkHash();
  setTimeout(function () { state.isPopState = false; }, ROUTING_CONFIG.popstateResetDelay);
});

// ─── HELPERS ───
function processPhotos(raw: any[]) {
  return raw.map((p: any) => ({
    ...p,
    aspectRatio: typeof p.aspect_ratio === 'number' ? p.aspect_ratio : (p.aspect_ratio ? parseFloat(p.aspect_ratio) : p.aspectRatio),
    heroSlide: p.hero_slide === 1 || p.hero_slide === true || p.heroSlide === true,
    rawSrc: p.raw_src ?? p.rawSrc ?? null,
    lbSrc: p.lb_src ?? p.lbSrc ?? null
  }));
}

function processVideos(raw: any[]) {
  return raw.map((v: any) => ({
    ...v,
    thumb: v.poster || v.thumb || '',
    aspectRatio: typeof v.aspect_ratio === 'number' ? v.aspect_ratio : (v.aspect_ratio ? parseFloat(v.aspect_ratio) : v.aspectRatio)
  }));
}

function isUntitled(p: any) {
  const t = (p.title || '').toLowerCase().trim();
  return !t || t === 'untitled';
}

function applyCarouselPhotos(photos: Photo[]) {
  state.carouselPhotos = photos.filter((p: Photo) => p.heroSlide === true && !isUntitled(p));
  if (state.carouselPhotos.length === 0) state.carouselPhotos = photos.filter((p: Photo) => !isUntitled(p));
}

function getCarouselPhotos(photos: Photo[]): Photo[] {
  const heroOnly = photos.filter((p: Photo) => p.heroSlide === true && !isUntitled(p));
  return heroOnly.length > 0 ? heroOnly : photos.filter((p: Photo) => !isUntitled(p));
}

function areCarouselPhotosEqual(a: Photo[], b: Photo[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const pA = a[i];
    const pB = b[i];
    if (pA.id !== pB.id) return false;
    if ((pA.thumb || pA.src) !== (pB.thumb || pB.src)) return false;
    if (pA.aspectRatio !== pB.aspectRatio) return false;
    if (pA.title !== pB.title) return false;
    if (Boolean(pA.heroSlide) !== Boolean(pB.heroSlide)) return false;
  }
  return true;
}

function getStartupImageUrls(photos: Photo[]) {
  return Array.from(new Set(
    photos.filter((p: Photo) => p.heroSlide === true && !isUntitled(p)).slice(0, 6).map((p: Photo) => p.thumb || p.src).filter(Boolean)
  ));
}

function decodeImageUrl(url: string, timeoutMs?: number) {
  return new Promise<void>(resolve => {
    if (!url) {
      resolve();
      return;
    }

    const img = new Image();
    let settled = false;
    const done = function () {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(done, timeoutMs || 1600);

    function finish() {
      if (img.decode) img.decode().then(done).catch(done);
      else done();
    }

    img.onload = finish;
    img.onerror = done;
    img.src = url;

    if (img.complete) finish();
  });
}

async function warmStartupImages(photos: Photo[]) {
  await Promise.all(getStartupImageUrls(photos).map(url => decodeImageUrl(url, 1800)));
}

function updateFooterStats(photos: Photo[], videos: Video[]) {
  const photographs = photos.filter((p: Photo) => p.category !== 'figures' && !isUntitled(p));
  const figures = photos.filter((p: Photo) => p.category === 'figures' && !isUntitled(p));
  const motion = videos ? videos.filter((v: Video) => (!!v.thumb || !!v.src) && !isUntitled(v)) : [];

  let since = '—';
  const years = photos
    .map((p: Photo) => p.date ? new Date(p.date).getFullYear() : NaN)
    .filter((y: number) => !isNaN(y) && y > 1900);
  if (years.length > 0) since = String(Math.min(...years));

  function set(id: string, num: number) {
    const el = document.getElementById(id);
    if (!el) return;
    const numEl = el.querySelector('.stat-num');
    if (numEl) numEl.textContent = num > 0 ? String(num) : '—';
  }

  set('stat-photographs', photographs.length);
  set('stat-figures', figures.length);
  set('stat-motion', motion.length);

  const sinceEl = document.getElementById('stat-since');
  if (sinceEl) {
    const numEl = sinceEl.querySelector('.stat-num');
    if (numEl) numEl.textContent = since;
  }
}

function renderUI(photos: Photo[], videos: Video[]): Promise<void> {
  perfMark('renderUI-start');
  updateMediaLibrary(photos, videos);
  updateActivePhotos();
  applyCarouselPhotos(photos);

  perfMark('carousel-start');
  const carouselPromise = buildCarousel();
  perfMark('carousel-end');
  perfMeasure('renderUI: buildCarousel', 'carousel-start', 'carousel-end');

  perfMark('masonry-start');
  buildMasonry();
  perfMark('masonry-end');
  perfMeasure('renderUI: buildMasonry', 'masonry-start', 'masonry-end');

  initFilters();
  updateFooterStats(photos, videos);

  perfMark('renderUI-end');
  perfMeasure('renderUI: total', 'renderUI-start', 'renderUI-end');

  setTimeout(checkHash, ROUTING_CONFIG.galleryRecheckDelay);
  return carouselPromise;
}

// ─── CLOUDFLARE R2/D1 DATABASE LOADING ───
// Stale-while-revalidate: renders instantly from localStorage cache on repeat visits,
// always fetches fresh data in background to keep the cache warm.
(async function loadDynamicMedia() {
  const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || (import.meta.env.DEV ? '' : 'https://vanpics-cms-api.lorzanofrancisevan.workers.dev');

  function updateViewsStat(total: number) {
    const viewsEl = document.getElementById('stat-views');
    if (viewsEl) {
      const numEl = viewsEl.querySelector('.stat-num');
      if (numEl) numEl.textContent = total.toLocaleString();
    }
  }

  // Record atomic view count via Durable Object
  const handleViews = function (res: Response) {
    if (res.ok) {
      res.json().then(function (data: any) {
        if (data && typeof data.total === 'number') {
          updateViewsStat(data.total);
        }
      }).catch(function () {});
    }
  };

  function getVisitorId(): string | null {
    try {
      let vid = localStorage.getItem('vid');
      if (!vid) {
        vid = crypto.randomUUID();
        localStorage.setItem('vid', vid);
      }
      return vid;
    } catch {
      return null;
    }
  }

  if (!safeStorage.get('session', 'pv_tracked')) {
    fetch(`${API_BASE_URL}/api/views?path=${encodeURIComponent(window.location.pathname)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vid: getVisitorId(), path: location.pathname }),
    })
      .then(function (res) {
        safeStorage.set('session', 'pv_tracked', '1');
        handleViews(res);
      })
      .catch(function () {});
  } else {
    fetch(`${API_BASE_URL}/api/views?path=${encodeURIComponent(window.location.pathname)}`)
      .then(handleViews)
      .catch(function () {});
  }


  let renderedFromCache = false;
  let renderedPhotos: Photo[] = [];
  let renderedVideos: Video[] = [];
  let initialCarouselPromise: Promise<void> | null = null;

  // ── 1. Instant render from localStorage cache ──
  try {
    const raw = localStorage.getItem(MEDIA_CACHE_KEY);
    if (raw) {
      const { photos, videos } = JSON.parse(raw);
      if (Array.isArray(photos) && photos.length > 0) {
        renderedPhotos = processPhotos(photos);
        renderedVideos = processVideos(videos || []);
        warmStartupImages(renderedPhotos).catch(function() {});
        initialCarouselPromise = renderUI(renderedPhotos, renderedVideos);
        renderedFromCache = true;
      }
    }
  } catch (e) {
    // corrupt cache — fall through to fresh fetch
  }

  // ── 2. Fetch fresh data from R2 (always, to keep cache warm) ──
  let newPhotos: Photo[] = [];
  let newVideos: Video[] = [];

  const fetchFreshMedia = async () => {
    const [photosRes, videosRes] = await Promise.all([
      fetch(`${API_BASE_URL}/api/photos?limit=500`),
      fetch(`${API_BASE_URL}/api/videos?limit=500`)
    ]);

    if (!photosRes.ok || !videosRes.ok) throw new Error('API fetch failed');
    const photosData = await photosRes.json();
    const videosData = await videosRes.json();
    return {
      photos: processPhotos(Array.isArray(photosData) ? photosData : photosData.items || []),
      videos: processVideos(Array.isArray(videosData) ? videosData : videosData.items || [])
    };
  };

  const syncTimeoutMs = renderedFromCache
    ? (LOADER_CONFIG.syncTimeout ?? 2000)
    : (LOADER_CONFIG.coldSyncTimeout ?? 8000);
  const freshMediaPromise = fetchFreshMedia();
  let freshMedia: { photos: Photo[]; videos: Video[] } | null = null;
  let fetchFailed = false;

  const persistMedia = (photos: Photo[], videos: Video[]) => {
    try {
      localStorage.setItem(MEDIA_CACHE_KEY, JSON.stringify({ photos, videos }));
    } catch (e) { /* quota exceeded — not critical */ }
    const allSrcs = [
      ...photos.flatMap((p: Photo) => [p.src, p.thumb, p.lbSrc].filter((s): s is string => Boolean(s))),
      ...videos.flatMap((v: Video) => [v.src, v.thumb].filter((s): s is string => Boolean(s)))
    ];
    pruneRatioCache(allSrcs);
  };

  const applyColdMedia = async (photos: Photo[], videos: Video[]) => {
    if (photos.length > 0) {
      warmStartupImages(photos).catch(function () {});
    }
    const carouselPromise = renderUI(photos, videos);
    _allowCurtainLift = true;
    if (state.carouselPhotos.length === 0) {
      safeLift();
    } else {
      await carouselPromise;
      setTimeout(safeLift, LOADER_CONFIG.carouselReadyDelay);
    }
  };

  const showQuietLoading = () => {
    const masonry = domRefs.masonry;
    if (!masonry || document.getElementById('media-load-pending')) return;
    const el = document.createElement('div');
    el.id = 'media-load-pending';
    el.textContent = 'loading...';
    el.style.cssText = 'display:flex;align-items:center;justify-content:center;padding:6rem 1.5rem;font-family:var(--font-mono);font-size:0.75rem;letter-spacing:0.18em;color:rgba(var(--text-rgb),0.4);text-transform:lowercase;';
    masonry.appendChild(el);
  };

  const startColdAutoRetry = (inFlight?: Promise<{ photos: Photo[]; videos: Video[] }>) => {
    const RETRY_DELAYS = [1000, 3000, 8000, 15000];
    let attempt = 0;
    let timer: number | null = null;
    let coldInFlight = false;
    let coldDone = false;

    const cleanup = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      window.removeEventListener('online', onWake);
      document.removeEventListener('visibilitychange', onWake);
      document.getElementById('media-load-pending')?.remove();
    };

    const finish = (media: { photos: Photo[]; videos: Video[] }) => {
      if (coldDone) return;
      coldDone = true;
      cleanup();
      persistMedia(media.photos, media.videos);
      applyColdMedia(media.photos, media.videos);
    };

    const scheduleNext = () => {
      if (coldDone || timer !== null) return;
      const delay = RETRY_DELAYS[Math.min(attempt, RETRY_DELAYS.length - 1)];
      attempt++;
      timer = window.setTimeout(() => {
        timer = null;
        runAttempt();
      }, delay);
    };

    const runAttempt = (existingPromise?: Promise<{ photos: Photo[]; videos: Video[] }>) => {
      if (coldDone || coldInFlight) return;
      coldInFlight = true;
      const req = existingPromise || fetchFreshMedia();
      req
        .then((media) => {
          coldInFlight = false;
          finish(media);
        })
        .catch((err) => {
          coldInFlight = false;
          console.warn('Failed to fetch media from Cloudflare R2:', err);
          scheduleNext();
        });
    };

    const onWake = () => {
      if (coldDone || coldInFlight || document.hidden) return;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      runAttempt();
    };

    showQuietLoading();
    window.addEventListener('online', onWake);
    document.addEventListener('visibilitychange', onWake);

    if (inFlight) {
      runAttempt(inFlight);
    } else {
      scheduleNext();
    }
  };

  try {
    const timeoutPromise = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), syncTimeoutMs)
    );
    freshMedia = await Promise.race([freshMediaPromise, timeoutPromise]);
  } catch (err) {
    console.warn('Failed to fetch media from Cloudflare R2:', err);
    freshMedia = null;
    fetchFailed = true;
  }

  if (freshMedia) {
    newPhotos = freshMedia.photos;
    newVideos = freshMedia.videos;
    persistMedia(newPhotos, newVideos);
  }

  if (!renderedFromCache) {
    if (freshMedia) {
      await applyColdMedia(newPhotos, newVideos);
    } else if (fetchFailed) {
      _allowCurtainLift = true;
      safeLift();
      startColdAutoRetry();
    } else {
      // Timed out past coldSyncTimeout: lift loader so user isn't trapped,
      // keep the same request running and retry automatically if it fails.
      _allowCurtainLift = true;
      safeLift();
      startColdAutoRetry(freshMediaPromise);
    }
  } else if (newPhotos.length > 0) {
    // ── Already rendered from cache: compare fresh data against what we rendered ──
    const photoSig = (p: Photo) => `${p.id}-${p.title || ''}-${p.src || ''}-${p.thumb || ''}-${p.lbSrc || ''}-${p.rawSrc || ''}-${p.category || ''}-${p.heroSlide}-${p.aspectRatio || ''}-${p.date || ''}-${p.location || ''}-${p.desc || ''}`;
    const videoSig = (v: Video) => `${v.id}-${v.title || ''}-${v.src || ''}-${v.thumb || ''}-${v.aspectRatio || ''}-${v.date || ''}-${v.location || ''}-${v.music || ''}-${v.desc || ''}`;

    const photosSame = newPhotos.length === renderedPhotos.length &&
                       newPhotos.every((p: Photo, idx: number) => photoSig(p) === photoSig(renderedPhotos[idx]));
    const videosSame = newVideos.length === renderedVideos.length &&
                       newVideos.every((v: Video, idx: number) => videoSig(v) === videoSig(renderedVideos[idx]));
    const dataChanged = !(photosSame && videosSame);

    const activeCarousel = getCarouselPhotos(newPhotos);
    const carouselChanged = !areCarouselPhotosEqual(state.carouselPhotos, activeCarousel);

    // Update data store
    updateMediaLibrary(newPhotos, newVideos);
    updateActivePhotos();
    applyCarouselPhotos(newPhotos);
    updateFooterStats(newPhotos, newVideos);

    if (_loaderLifted) {
      // Curtain already lifted (e.g. hard fallback / network timeout).
      // Crucial: NEVER rebuild or shift the running hero carousel after curtain has lifted!
      if (dataChanged) {
        buildMasonry();
      }
    } else {
      // Curtain is still down: update carousel before curtain lifts so there is zero shift!
      if (carouselChanged) {
        await buildCarousel(true);
        buildMasonry();
      } else if (dataChanged) {
        buildMasonry();
        if (initialCarouselPromise) await initialCarouselPromise;
      } else {
        if (initialCarouselPromise) await initialCarouselPromise;
      }

      _allowCurtainLift = true;
      setTimeout(safeLift, LOADER_CONFIG.carouselReadyDelay);
    }
  } else {
    // ── Rendered from cache, but fresh fetch timed out or errored ──
    if (initialCarouselPromise) await initialCarouselPromise;
    _allowCurtainLift = true;
    setTimeout(safeLift, LOADER_CONFIG.carouselReadyDelay);

    if (!fetchFailed) {
      // Keep the same request running and update data & cache without shifting carousel
      freshMediaPromise.then(({ photos: latePhotos, videos: lateVideos }) => {
        persistMedia(latePhotos, lateVideos);
        updateMediaLibrary(latePhotos, lateVideos);
        updateActivePhotos();
        updateFooterStats(latePhotos, lateVideos);
        // NEVER touch or rebuild running carousel here!
      }).catch(() => {});
    }
  }
})();
