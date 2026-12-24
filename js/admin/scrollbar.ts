export function initAdminScrollbar(): void {
  const track = document.getElementById('custom-scrollbar');
  const thumb = document.getElementById('custom-scrollbar-thumb');
  const scrollContainer = document.getElementById('admin-scroll');
  const itemsContainer = document.getElementById('items-container');
  if (!track || !thumb) return;

  const mobileMq = window.matchMedia('(max-width: 640px)');
  let isDragging = false;
  let startY = 0;
  let startScroll = 0;

  function getActiveScroller(): HTMLElement | null {
    if (!mobileMq.matches || !scrollContainer) return null;
    const cs = getComputedStyle(scrollContainer);
    if (cs.display === 'contents' || cs.overflowY === 'visible') return null;
    return scrollContainer;
  }

  function getMetrics() {
    const scroller = getActiveScroller();
    if (scroller) {
      return {
        viewH: scroller.clientHeight,
        contentH: scroller.scrollHeight,
        scrollT: scroller.scrollTop,
      };
    }
    return {
      viewH: window.innerHeight,
      contentH: document.documentElement.scrollHeight,
      scrollT: window.scrollY || document.documentElement.scrollTop,
    };
  }

  function scrollToPos(top: number) {
    const scroller = getActiveScroller();
    if (scroller) {
      scroller.scrollTo({ top, behavior: 'auto' });
    } else {
      window.scrollTo({ top, behavior: 'auto' });
    }
  }

  function updateThumb() {
    const { viewH, contentH, scrollT } = getMetrics();

    if (contentH <= viewH + 1) {
      track!.style.display = 'none';
      return;
    }

    track!.style.display = 'block';
    const thumbH = Math.max(36, (viewH / contentH) * viewH);
    const maxScroll = contentH - viewH;
    const thumbY = maxScroll > 0 ? (scrollT / maxScroll) * (viewH - thumbH) : 0;

    thumb!.style.height = `${thumbH}px`;
    thumb!.style.transform = `translate3d(0, ${thumbY}px, 0)`;
  }

  window.addEventListener('scroll', updateThumb, { passive: true });
  window.addEventListener('resize', updateThumb, { passive: true });
  scrollContainer?.addEventListener('scroll', updateThumb, { passive: true });
  mobileMq.addEventListener('change', updateThumb);

  const ro = new ResizeObserver(updateThumb);
  ro.observe(document.documentElement);
  if (scrollContainer) ro.observe(scrollContainer);
  if (itemsContainer) ro.observe(itemsContainer);

  track.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    isDragging = true;
    startY = e.clientY;
    startScroll = getMetrics().scrollT;
    track.classList.add('dragging');
    track.setPointerCapture(e.pointerId);

    if (e.target !== thumb) {
      const { viewH, contentH } = getMetrics();
      const thumbH = thumb.offsetHeight;
      const ratio = Math.max(0, Math.min(1, (e.clientY - thumbH / 2) / (viewH - thumbH)));
      const targetScroll = ratio * (contentH - viewH);
      scrollToPos(targetScroll);
      startScroll = targetScroll;
      startY = e.clientY;
    }
    e.preventDefault();
  });

  track.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    const { viewH, contentH } = getMetrics();
    const thumbH = thumb.offsetHeight;
    const maxThumbY = viewH - thumbH;
    if (maxThumbY <= 0) return;

    const deltaY = e.clientY - startY;
    const scrollDelta = (deltaY / maxThumbY) * (contentH - viewH);
    scrollToPos(startScroll + scrollDelta);
  });

  const endDrag = () => {
    if (!isDragging) return;
    isDragging = false;
    track.classList.remove('dragging');
  };

  track.addEventListener('pointerup', endDrag);
  track.addEventListener('pointercancel', endDrag);

  updateThumb();
}
