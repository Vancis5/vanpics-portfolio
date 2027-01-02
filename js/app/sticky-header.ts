import { domRefs } from './dom.js';

// Initialize observer
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initStickyHeaderObserver);
} else {
  // Run next tick to make sure domRefs are fully initialized
  setTimeout(initStickyHeaderObserver, 0);
}

let cachedFirstYear: HTMLElement | null = null;
let cachedAfterBottom = 0;
let cachedHeaderBottom = 0;
let dividerCacheDirty = true;

function invalidateDividerCache() {
  dividerCacheDirty = true;
}

function syncHeaderDivider(header: HTMLElement, stuck: boolean) {
  if (!stuck) {
    document.body.classList.remove('gallery-header-divider');
    return;
  }
  if (dividerCacheDirty || !cachedFirstYear || !cachedFirstYear.isConnected) {
    cachedFirstYear = document.querySelector<HTMLElement>('.masonry-panel.is-active .date-header');
    cachedAfterBottom = cachedFirstYear
      ? (parseFloat(window.getComputedStyle(cachedFirstYear, '::after').bottom) || 0)
      : 0;
    cachedHeaderBottom = header.getBoundingClientRect().bottom;
    dividerCacheDirty = false;
  }
  if (!cachedFirstYear) {
    document.body.classList.add('gallery-header-divider');
    return;
  }
  const lineY = cachedFirstYear.getBoundingClientRect().bottom - cachedAfterBottom;
  document.body.classList.toggle('gallery-header-divider', lineY <= cachedHeaderBottom + 1);
}

function initStickyHeaderObserver() {
  const header = domRefs.galleryHeader;
  if (!header) return;

  const updateHeaderHeight = () => {
    document.documentElement.style.setProperty('--gallery-header-height', `${header.offsetHeight}px`);
  };
  let observer: IntersectionObserver | null = null;
  const setupObserver = () => {
    if (observer) observer.disconnect();
    const stickyTop = parseFloat(window.getComputedStyle(header).top) || 0;
    const isFixedPill = document.documentElement.classList.contains('ios-safari-mobile');
    const target = isFixedPill ? domRefs.gallerySection : header;
    if (!target) return;
    observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      const stuck = isFixedPill
        ? entry.boundingClientRect.top <= stickyTop
        : (entry.intersectionRatio < 1 && entry.boundingClientRect.top <= stickyTop);
      document.body.classList.toggle('gallery-header-stuck', stuck);
      if (stuck) invalidateDividerCache();
      syncHeaderDivider(header, stuck);
    }, {
      threshold: isFixedPill ? [0] : [1],
      rootMargin: `-${stickyTop + 1}px 0px 0px 0px`
    });
    observer.observe(target);
  };

  let rafId = 0;
  const handleScroll = () => {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      if (document.documentElement.classList.contains('ios-safari-mobile') && domRefs.gallerySection) {
        const stickyTop = parseFloat(window.getComputedStyle(header).top) || 0;
        const stuck = domRefs.gallerySection.getBoundingClientRect().top <= stickyTop;
        document.body.classList.toggle('gallery-header-stuck', stuck);
        syncHeaderDivider(header, stuck);
        return;
      }
      const stuck = document.body.classList.contains('gallery-header-stuck');
      syncHeaderDivider(header, stuck);
    });
  };

  const handleResize = () => {
    invalidateDividerCache();
    updateHeaderHeight();
    setupObserver();
    syncHeaderDivider(header, document.body.classList.contains('gallery-header-stuck'));
  };

  handleResize();
  window.addEventListener('scroll', handleScroll, { passive: true });
  window.addEventListener('resize', handleResize, { passive: true });
  window.addEventListener('orientationchange', handleResize, { passive: true });
  window.addEventListener('category-change', invalidateDividerCache, { passive: true });
}

export function updateStickyHeaderSurface() {
  const header = domRefs.galleryHeader;
  if (!header) return;
  invalidateDividerCache();
  document.documentElement.style.setProperty('--gallery-header-height', `${header.offsetHeight}px`);
  const stickyTop = parseFloat(window.getComputedStyle(header).top) || 0;
  const isFixedPill = document.documentElement.classList.contains('ios-safari-mobile');
  const measureEl = (isFixedPill && domRefs.gallerySection) ? domRefs.gallerySection : header;
  const rect = measureEl.getBoundingClientRect();
  const stuck = rect.top <= stickyTop && (window.pageYOffset || document.documentElement.scrollTop || 0) > 0;
  document.body.classList.toggle('gallery-header-stuck', stuck);
  syncHeaderDivider(header, stuck);
}
