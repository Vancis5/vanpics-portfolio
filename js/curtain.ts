const CURTAIN_KEY = 'vanpics_auth_curtain';
const STYLE_ID = 'auth-curtain-style';
const OVERLAY_ID = 'auth-curtain-overlay';

export type CurtainLabel = 'logging in' | 'logging out';

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    #${OVERLAY_ID} {
      position: fixed;
      inset: 0;
      z-index: 99999;
      background: #111111;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 14px;
      opacity: 0;
      visibility: visible;
      transition: opacity 0.28s ease;
      pointer-events: all;
    }
    #${OVERLAY_ID}.is-visible { opacity: 1; }
    #${OVERLAY_ID}.is-immediate { transition: none; opacity: 1; }
    #${OVERLAY_ID} .curtain-spinner {
      position: relative;
      width: 24px;
      height: 24px;
    }
    #${OVERLAY_ID} .curtain-spinner span {
      position: absolute;
      left: 50%;
      top: 50%;
      width: 2px;
      height: 6px;
      margin-left: -1px;
      margin-top: -12px;
      border-radius: 999px;
      transform-origin: center 12px;
      background: #ffffff;
      opacity: 0.15;
    }
    #${OVERLAY_ID} .curtain-spinner span:nth-child(1) { transform: rotate(0deg);   animation: curtain-spinner-fade 0.8s 0.000s linear infinite; }
    #${OVERLAY_ID} .curtain-spinner span:nth-child(2) { transform: rotate(45deg);  animation: curtain-spinner-fade 0.8s 0.100s linear infinite; }
    #${OVERLAY_ID} .curtain-spinner span:nth-child(3) { transform: rotate(90deg);  animation: curtain-spinner-fade 0.8s 0.200s linear infinite; }
    #${OVERLAY_ID} .curtain-spinner span:nth-child(4) { transform: rotate(135deg); animation: curtain-spinner-fade 0.8s 0.300s linear infinite; }
    #${OVERLAY_ID} .curtain-spinner span:nth-child(5) { transform: rotate(180deg); animation: curtain-spinner-fade 0.8s 0.400s linear infinite; }
    #${OVERLAY_ID} .curtain-spinner span:nth-child(6) { transform: rotate(225deg); animation: curtain-spinner-fade 0.8s 0.500s linear infinite; }
    #${OVERLAY_ID} .curtain-spinner span:nth-child(7) { transform: rotate(270deg); animation: curtain-spinner-fade 0.8s 0.600s linear infinite; }
    #${OVERLAY_ID} .curtain-spinner span:nth-child(8) { transform: rotate(315deg); animation: curtain-spinner-fade 0.8s 0.700s linear infinite; }
    @keyframes curtain-spinner-fade {
      0%   { opacity: 1; }
      100% { opacity: 0.12; }
    }
    #${OVERLAY_ID} .curtain-label {
      font-family: var(--font-mono);
      font-size: 12px;
      letter-spacing: 0.04em;
      color: #888888;
    }
  `;
  document.head.appendChild(style);
}

export function showAuthCurtain(label: CurtainLabel, immediate = false): HTMLElement {
  ensureStyles();
  let overlay = document.getElementById(OVERLAY_ID);
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.setAttribute('role', 'status');
    overlay.setAttribute('aria-live', 'polite');
    overlay.innerHTML = `
      <div class="curtain-spinner" aria-hidden="true">${'<span></span>'.repeat(8)}</div>
      <div class="curtain-label"></div>
    `;
    document.body.appendChild(overlay);
  }
  const lbl = overlay.querySelector('.curtain-label');
  if (lbl) lbl.textContent = label;

  if (immediate) {
    overlay.classList.add('is-immediate', 'is-visible');
  } else {
    overlay.classList.remove('is-immediate');
    void overlay.offsetWidth;
    overlay.classList.add('is-visible');
  }
  return overlay;
}

export function transitionWithCurtain(label: CurtainLabel, targetUrl: string) {
  sessionStorage.setItem(CURTAIN_KEY, label);
  showAuthCurtain(label, false);
  setTimeout(() => {
    window.location.replace(targetUrl);
  }, 280);
}

export function consumeAuthCurtain(): (() => void) | null {
  const label = sessionStorage.getItem(CURTAIN_KEY) as CurtainLabel | null;
  if (!label) return null;
  sessionStorage.removeItem(CURTAIN_KEY);

  const overlay = showAuthCurtain(label, true);
  document.documentElement.classList.remove('has-auth-curtain');
  return () => {
    requestAnimationFrame(() => {
      overlay.classList.remove('is-immediate', 'is-visible');
      overlay.addEventListener('transitionend', () => overlay.remove(), { once: true });
      setTimeout(() => overlay.remove(), 350);
    });
  };
}
