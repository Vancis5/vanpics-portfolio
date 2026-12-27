window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', 'G-9M9YVFSC07');

(function () {
  var loaded = false;
  var evts = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
  function load() {
    if (loaded) return;
    loaded = true;
    evts.forEach(function (t) { removeEventListener(t, load, true); });
    var s = document.createElement('script');
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.src = 'https://www.googletagmanager.com/gtag/js?id=G-9M9YVFSC07';
    document.head.appendChild(s);
  }
  function idle() {
    if ('requestIdleCallback' in window) requestIdleCallback(load, { timeout: 2000 });
    else load();
  }
  evts.forEach(function (t) { addEventListener(t, load, { capture: true, passive: true }); });
  if (document.readyState === 'complete') setTimeout(idle, 4000);
  else addEventListener('load', function () { setTimeout(idle, 4000); });
})();
