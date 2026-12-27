import { domRefs } from './dom.js';

// Initialize observer
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initStickyHeaderObserver);
} else {
  // Run next tick to make sure domRefs are fully initialized
  setTimeout(initStickyHeaderObserver, 0);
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
    }, {
      threshold: [1],
      rootMargin: `-${stickyTop + 1}px 0px 0px 0px`
    });
    observer.observe(header);
  };

  const handleResize = () => {
    updateHeaderHeight();
    setupObserver();
  };

  handleResize();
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
}
