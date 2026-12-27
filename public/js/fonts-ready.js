(function() {
  function markFontsReady() {
    document.documentElement.classList.add('fonts-ready');
  }

  if ('fonts' in document) {
    window.__fontsReady = Promise.all([
      document.fonts.load('400 1em "Cormorant Garamond"'),
      document.fonts.load('italic 400 1em "Cormorant Garamond"'),
      document.fonts.load('300 1em "Cormorant Garamond"'),
      document.fonts.load('italic 300 1em "Cormorant Garamond"'),
      document.fonts.load('400 1em "DM Mono"'),
      document.fonts.load('300 1em "DM Mono"'),
      document.fonts.ready
    ]).then(function() {
      markFontsReady();
      return true;
    }).catch(function() {
      markFontsReady();
      return false;
    });
  } else {
    markFontsReady();
    window.__fontsReady = Promise.resolve(true);
  }
})();
