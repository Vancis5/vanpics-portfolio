// Temporary diagnostic harness activated only by ?debug-bars (or ?debug-bars=<mode>).
// Toggles one Safari bar-tinting / scroll-triggered suspect at a time from a mid-screen control.

type DebugMode =
  | 'baseline'
  | 'no-scrollbar'
  | 'red-bg'
  | 'no-grain'
  | 'no-sticky'
  | 'no-scroll-anim'
  | 'no-header-blur'
  | 'no-hero-overlay'
  | 'revert-ce20528'
  | 'freeze';

const NO_SCROLL_ANIM_CSS = [
  '#hero,#hero-overlay,#hero-identity h1,#hero-identity p,#scroll-hint{',
  'animation:none!important;animation-timeline:auto!important;}',
].join('');

const MODES: Array<{ id: DebugMode; label: string; css: string; freeze?: boolean }> = [
  { id: 'baseline', label: 'Baseline (current)', css: '' },
  {
    id: 'no-scrollbar',
    label: 'Hide #custom-scrollbar',
    css: '#custom-scrollbar{display:none!important;visibility:hidden!important}',
  },
  {
    id: 'no-sticky',
    label: 'No sticky #gallery-header',
    css: '#gallery-header{position:relative!important;top:0!important;box-shadow:none!important}',
  },
  {
    id: 'no-header-blur',
    label: 'No header backdrop-blur',
    css: '#gallery-header::before{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}',
  },
  {
    id: 'no-scroll-anim',
    label: 'No scroll-timeline CSS',
    css: NO_SCROLL_ANIM_CSS,
  },
  {
    id: 'no-hero-overlay',
    label: 'Hide #hero-overlay',
    css: '#hero-overlay{display:none!important}',
  },
  {
    id: 'red-bg',
    label: 'html/body bg = #ff0000',
    css: 'html,body{background:#ff0000!important;background-color:#ff0000!important}',
  },
  {
    id: 'no-grain',
    label: 'Hide body::after grain',
    css: 'body::after{display:none!important}',
  },
  {
    id: 'revert-ce20528',
    label: 'Revert ce20528',
    css: [
      'body:not(.is-dragging-scrollbar) #drag-vignette{display:block!important}',
      '#drag-vignette{display:block!important}',
      '#custom-scrollbar{top:0!important;bottom:0!important;display:block!important}',
      '#custom-scrollbar:not(.moving){display:block!important;opacity:0!important}',
      '#gallery-header{background:#0d0c0c!important}',
      '.enable-header-blur #gallery-header{background:rgba(13,12,12,0.85)!important;-webkit-backdrop-filter:blur(20px)!important;backdrop-filter:blur(20px)!important}',
      '#gallery-header::before{display:none!important}',
    ].join(''),
  },
  {
    id: 'freeze',
    label: 'FREEZE (all scroll JS+CSS)',
    freeze: true,
    css: [
      NO_SCROLL_ANIM_CSS,
      '#custom-scrollbar{display:none!important;visibility:hidden!important}',
      '#gallery-header{position:relative!important;top:0!important;box-shadow:none!important}',
      '#gallery-header::before{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}',
      '#hero-overlay{display:none!important}',
      'body::after{display:none!important}',
    ].join(''),
  },
];

export function initDebugBars() {
  let isFrozen = false;

  const blockScroll = (e: Event) => {
    if (!isFrozen) return;
    e.stopImmediatePropagation();
  };

  window.addEventListener('scroll', blockScroll, { capture: true, passive: true });
  document.addEventListener('scroll', blockScroll, { capture: true, passive: true });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('scroll', blockScroll, { capture: true, passive: true });
  }

  const styleEl = document.createElement('style');
  styleEl.id = 'debug-bars-style';
  document.head.appendChild(styleEl);

  const panel = document.createElement('div');
  panel.id = 'debug-bars-panel';
  panel.setAttribute('aria-label', 'Safari bar debug toggles');
  // Vertically centered, narrow width so it stays far from top/bottom Safari bar scanners.
  panel.style.cssText = [
    'position:fixed',
    'top:50%',
    'left:10px',
    'transform:translateY(-50%)',
    'z-index:2147483647',
    'width:184px',
    'max-height:52vh',
    'overflow-y:auto',
    '-webkit-overflow-scrolling:touch',
    'padding:8px',
    'border-radius:10px',
    'background:rgba(20,20,22,0.92)',
    'border:1px solid rgba(255,255,255,0.22)',
    'color:#f5f5f5',
    'font:11px/1.25 ui-monospace,SFMono-Regular,Menlo,monospace',
    'display:flex',
    'flex-direction:column',
    'gap:5px',
    'box-shadow:0 6px 20px rgba(0,0,0,0.45)',
    'touch-action:manipulation',
  ].join(';');

  const status = document.createElement('div');
  status.style.cssText = 'padding:3px 2px 5px;border-bottom:1px solid rgba(255,255,255,0.14);color:#ffd166;font-weight:600;word-break:break-word;';
  panel.appendChild(status);

  const buttons = new Map<DebugMode, HTMLButtonElement>();

  function setMode(id: DebugMode) {
    const mode = MODES.find((m) => m.id === id) || MODES[0];
    isFrozen = Boolean(mode.freeze);
    styleEl.textContent = mode.css;
    status.textContent = `ACTIVE: ${mode.id}`;
    buttons.forEach((btn, key) => {
      const active = key === mode.id;
      btn.style.background = active ? '#ffd166' : 'rgba(255,255,255,0.08)';
      btn.style.color = active ? '#111' : '#f5f5f5';
      btn.style.borderColor = active ? '#ffd166' : 'rgba(255,255,255,0.16)';
    });
  }

  for (const mode of MODES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = mode.label;
    btn.style.cssText = [
      'width:100%',
      'text-align:left',
      'padding:6px 7px',
      'border-radius:6px',
      'border:1px solid rgba(255,255,255,0.16)',
      'font:11px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace',
      'cursor:pointer',
      '-webkit-tap-highlight-color:transparent',
    ].join(';');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setMode(mode.id);
    });
    buttons.set(mode.id, btn);
    panel.appendChild(btn);
  }

  document.body.appendChild(panel);

  const param = new URLSearchParams(window.location.search).get('debug-bars') as DebugMode | null;
  setMode(MODES.some((m) => m.id === param) ? (param as DebugMode) : 'baseline');
}
