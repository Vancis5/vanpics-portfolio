export function initAdminScrollbar(): void {
  const track = document.getElementById('custom-scrollbar');
  const thumb = document.getElementById('custom-scrollbar-thumb');
  if (!track || !thumb) return;

  let isDragging = false;
  let startY = 0;
  let startScroll = 0;

  function updateThumb() {
    const winH = window.innerHeight;
    const docH = document.documentElement.scrollHeight;
    const scrollT = window.scrollY || document.documentElement.scrollTop;

    if (docH <= winH + 1) {
      track!.style.display = 'none';
      return;
    }

    track!.style.display = 'block';
    const thumbH = Math.max(36, (winH / docH) * winH);
    const maxScroll = docH - winH;
    const thumbY = maxScroll > 0 ? (scrollT / maxScroll) * (winH - thumbH) : 0;

    thumb!.style.height = `${thumbH}px`;
    thumb!.style.transform = `translate3d(0, ${thumbY}px, 0)`;
  }

  window.addEventListener('scroll', updateThumb, { passive: true });
  window.addEventListener('resize', updateThumb, { passive: true });
  new ResizeObserver(updateThumb).observe(document.documentElement);

  track.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    isDragging = true;
    startY = e.clientY;
    startScroll = window.scrollY || document.documentElement.scrollTop;
    track.classList.add('dragging');
    track.setPointerCapture(e.pointerId);

    if (e.target !== thumb) {
      const winH = window.innerHeight;
      const docH = document.documentElement.scrollHeight;
      const thumbH = thumb.offsetHeight;
      const ratio = Math.max(0, Math.min(1, (e.clientY - thumbH / 2) / (winH - thumbH)));
      const targetScroll = ratio * (docH - winH);
      window.scrollTo({ top: targetScroll, behavior: 'auto' });
      startScroll = targetScroll;
      startY = e.clientY;
    }
    e.preventDefault();
  });

  track.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    const winH = window.innerHeight;
    const docH = document.documentElement.scrollHeight;
    const thumbH = thumb.offsetHeight;
    const maxThumbY = winH - thumbH;
    if (maxThumbY <= 0) return;

    const deltaY = e.clientY - startY;
    const scrollDelta = (deltaY / maxThumbY) * (docH - winH);
    window.scrollTo({ top: startScroll + scrollDelta, behavior: 'auto' });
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
