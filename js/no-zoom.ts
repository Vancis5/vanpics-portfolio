function preventPinchZoom(e: Event) {
  if (e.cancelable) e.preventDefault();
}

function preventMultiTouch(e: TouchEvent) {
  if (e.touches && e.touches.length > 1 && e.cancelable) {
    e.preventDefault();
  }
}

document.addEventListener('gesturestart', preventPinchZoom, { passive: false, capture: true });
document.addEventListener('gesturechange', preventPinchZoom, { passive: false, capture: true });
document.addEventListener('gestureend', preventPinchZoom, { passive: false, capture: true });
document.addEventListener('touchstart', preventMultiTouch, { passive: false, capture: true });
document.addEventListener('touchmove', preventMultiTouch, { passive: false, capture: true });
