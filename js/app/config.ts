export const APP_CONFIG = {
  carousel: {
    cruiseSpeed: {
      mobile: 0.28,
      tablet: 0.36,
      desktop: 0.45
    },
    desktopBreakpoint: 1024,
    easeFrames: 120,
    startSpeedMultiplier: 3.5,
    friction: {
      mobile: 0.96,
      desktop: 0.93
    }
  },
  filmstrip: {
    activeHideDelay: 2800,
    hoverRetryDelay: 1000,
    mouseLeaveDelay: 300,
    touchHideDelay: 2000,
    liftZoneLeaveDelay: 600,
    dragHideDelay: 1500,
    scrollDuration: 400,
    syncMaxDeltaMs: 33,
    syncDefaultDeltaMs: 16,
    syncSpring: 14
  },
  loader: {
    liftDuration: 750,
    hardFallbackDelay: 10000,
    carouselReadyDelay: 120,
    syncTimeout: 2000,
    coldSyncTimeout: 8000
  },
  routing: {
    galleryRecheckDelay: 300,
    itemRecheckDelay: 100,
    popstateResetDelay: 500
  },
  masonry: {
    resizeDebounce: 200
  },
  scrollbar: {
    mobileFadeDelay: 3000
  },
  smoothScroll: {
    lerp: 0.12,
    wheelMultiplier: 1,
    resizeDebounce: 150,
    desyncThreshold: 5
  }
};
