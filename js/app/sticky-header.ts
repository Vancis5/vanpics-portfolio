import { domRefs } from './dom.js';

// Initialize observer
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initStickyHeaderObserver);
} else {
  // Run next tick to make sure domRefs are fully initialized
  setTimeout(initStickyHeaderObserver, 0);
}

function syncHeaderDivider(header: HTMLElement, stuck: boolean) {
  if (!stuck) {
    document.body.classList.remove('gallery-header-divider');
    return;
  }
  const firstYear = document.querySelector<HTMLElement>('.masonry-panel.is-active .date-header');
  if (!firstYear) {
    document.body.classList.add('gallery-header-divider');
    return;
  }
  const afterBottom = parseFloat(window.getComputedStyle(firstYear, '::after').bottom) || 0;
  const lineY = firstYear.getBoundingClientRect().bottom - afterBottom;
  const headerBottom = header.getBoundingClientRect().bottom;
  document.body.classList.toggle('gallery-header-divider', lineY <= headerBottom + 1);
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
    observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      const stuck = entry.intersectionRatio < 1 && entry.boundingClientRect.top <= stickyTop;
      document.body.classList.toggle('gallery-header-stuck', stuck);
      syncHeaderDivider(header, stuck);
    }, {
      threshold: [1],
      rootMargin: `-${stickyTop + 1}px 0px 0px 0px`
    });
    observer.observe(header);
  };

  let rafId = 0;
  const handleScroll = () => {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      const stuck = document.body.classList.contains('gallery-header-stuck');
      syncHeaderDivider(header, stuck);
    });
  };

  const handleResize = () => {
    updateHeaderHeight();
    setupObserver();
    syncHeaderDivider(header, document.body.classList.contains('gallery-header-stuck'));
  };

  handleResize();
  window.addEventListener('scroll', handleScroll, { passive: true });
  window.addEventListener('resize', handleResize, { passive: true });
  window.addEventListener('orientationchange', handleResize, { passive: true });
}

export function updateStickyHeaderSurface() {
  const header = domRefs.galleryHeader;
  if (!header) return;
  document.documentElement.style.setProperty('--gallery-header-height', `${header.offsetHeight}px`);
  const stickyTop = parseFloat(window.getComputedStyle(header).top) || 0;
  const rect = header.getBoundingClientRect();
  const stuck = rect.top <= stickyTop && (window.pageYOffset || document.documentElement.scrollTop || 0) > 0;
  document.body.classList.toggle('gallery-header-stuck', stuck);
  syncHeaderDivider(header, stuck);
}
