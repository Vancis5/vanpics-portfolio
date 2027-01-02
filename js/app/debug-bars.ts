// Temporary diagnostic harness activated only by ?debug-bars (or ?debug-bars=<mode>).
// Each mode changes only one thing to isolate Safari 27 bottom-bar tinting.

type DebugMode =
  | 'baseline'
  | 'hdr-no-sticky'
  | 'hdr-no-before-bg'
  | 'hdr-no-before-blur'
  | 'hdr-no-after'
  | 'hdr-no-shadow'
  | 'hdr-top-0'
  | 'hdr-no-stuck'
  | 'freeze';

const NO_SCROLL_ANIM_CSS = [
  '#hero,#hero-overlay,#hero-identity h1,#hero-identity p,#scroll-hint{',
  'animation:none!important;animation-timeline:auto!important;}',
].join('');

const MODES: Array<{ id: DebugMode; label: string; css: string; freeze?: boolean; stripStuck?: boolean }> = [
  { id: 'baseline', label: 'Baseline (current)', css: '' },
  {
    id: 'hdr-no-sticky',
    label: '1. position: relative',
    css: '#gallery-header{position:relative!important}',
  },
  {
    id: 'hdr-no-before-bg',
    label: '2. ::before bg: none',
    css: '#gallery-header::before{background:transparent!important}',
  },
  {
    id: 'hdr-no-before-blur',
    label: '3. ::before blur: none',
    css: '#gallery-header::before{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}',
  },
  {
    id: 'hdr-no-after',
    label: '4. ::after line: none',
    css: '#gallery-header::after{display:none!important}',
  },
  {
    id: 'hdr-no-shadow',
    label: '5. box-shadow: none',
    css: '#gallery-header{box-shadow:none!important}',
  },
  {
    id: 'hdr-top-0',
    label: '6. top: 0 (undo 6px)',
    css: '#gallery-header{top:0!important}',
  },
  {
    id: 'hdr-no-stuck',
    label: '7. strip .gallery-header-stuck',
    css: 'body.gallery-header-stuck #gallery-header{box-shadow:none!important}',
    stripStuck: true,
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
  let stripStuck = false;

  const blockScroll = (e: Event) => {
    if (!isFrozen) return;
    e.stopImmediatePropagation();
  };

  window.addEventListener('scroll', blockScroll, { capture: true, passive: true });
  document.addEventListener('scroll', blockScroll, { capture: true, passive: true });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('scroll', blockScroll, { capture: true, passive: true });
  }

  const stuckObserver = new MutationObserver(() => {
    if (stripStuck && document.body.classList.contains('gallery-header-stuck')) {
      document.body.classList.remove('gallery-header-stuck');
    }
  });
  stuckObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });

  const styleEl = document.createElement('style');
  styleEl.id = 'debug-bars-style';
  document.head.appendChild(styleEl);

  const panel = document.createElement('div');
  panel.id = 'debug-bars-panel';
  panel.setAttribute('aria-label', 'Safari bar debug toggles');
  panel.style.cssText = [
    'position:fixed',
    'top:50%',
    'left:10px',
    'transform:translateY(-50%)',
    'z-index:2147483647',
    'width:192px',
    'max-height:54vh',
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
    stripStuck = Boolean(mode.stripStuck);
    if (stripStuck) document.body.classList.remove('gallery-header-stuck');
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
