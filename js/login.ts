import { API_BASE_URL } from './admin/utils.js';

function clearSavedTokens() {
  try { localStorage.removeItem('vanpics_admin_token'); } catch {}
  try { sessionStorage.removeItem('vanpics_admin_token'); } catch {}
}

function isLocallyExpiredJwt(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const payload = JSON.parse(atob(b64));
    return Boolean(payload && typeof payload.exp === 'number' && payload.exp <= Math.floor(Date.now() / 1000));
  } catch {
    return false;
  }
}

function initLoginForm() {
  const loginForm = document.getElementById('login-form') as HTMLFormElement | null;
  const loginSecretInput = document.getElementById('login-secret-token') as HTMLInputElement | null;
  const loginRememberCheckbox = document.getElementById('login-remember-token') as HTMLInputElement | null;
  const loginErrorMsg = document.getElementById('login-error-msg') as HTMLElement | null;
  const loginBtnSubmit = document.getElementById('btn-login-submit') as HTMLButtonElement | null;
  const loginBtnText = document.getElementById('login-btn-text') as HTMLElement | null;
  const loginBtnSpinner = document.getElementById('login-btn-spinner') as HTMLElement | null;
  const loginTogglePasswordBtn = document.getElementById('login-toggle-password-btn');
  const loginEyeShow = document.getElementById('login-eye-show');
  const loginEyeHide = document.getElementById('login-eye-hide');
  const toast = document.getElementById('toast');

  const loginInputWrapper = loginSecretInput ? (loginSecretInput.closest('.login-input-wrapper') as HTMLElement | null) : null;
  let lockoutTimer: ReturnType<typeof setInterval> | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  function startLockoutCountdown(seconds: number) {
    if (!loginBtnSubmit || !loginErrorMsg || !loginSecretInput) return;
    if (lockoutTimer) clearInterval(lockoutTimer);
    let remaining = Math.max(1, Math.round(seconds));
    loginBtnSubmit.disabled = true;
    loginInputWrapper?.classList.add('has-error');
    loginSecretInput.setAttribute('aria-invalid', 'true');

    const updateText = () => {
      loginErrorMsg.innerText = `security lockout active: retry in ${remaining}s`;
    };
    updateText();

    lockoutTimer = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        if (lockoutTimer) clearInterval(lockoutTimer);
        lockoutTimer = null;
        loginBtnSubmit.disabled = false;
        loginErrorMsg.innerText = '';
        loginInputWrapper?.classList.remove('has-error');
        loginSecretInput.setAttribute('aria-invalid', 'false');
      } else {
        updateText();
      }
    }, 1000);
  }

  if (loginSecretInput && loginErrorMsg) {
    loginSecretInput.addEventListener('input', () => {
      if (!lockoutTimer) {
        loginErrorMsg.innerText = '';
        loginInputWrapper?.classList.remove('has-error');
        loginSecretInput.setAttribute('aria-invalid', 'false');
      }
    });
  }

  function showToast(text: string, type = 'success') {
    const popToast = toast as (HTMLElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!popToast) return;
    if (toastTimer) clearTimeout(toastTimer);
    popToast.innerText = text;
    popToast.className = `toast show toast-${type}`;
    try {
      popToast.hidePopover?.();
      popToast.showPopover?.();
    } catch {}
    toastTimer = setTimeout(() => {
      popToast.classList.remove('show');
      try { popToast.hidePopover?.(); } catch {}
      toastTimer = null;
    }, 4000);
  }

  if (loginTogglePasswordBtn && loginSecretInput && loginEyeShow && loginEyeHide) {
    loginTogglePasswordBtn.addEventListener('click', () => {
      const unmask = loginSecretInput.type === 'password';
      loginSecretInput.type = unmask ? 'text' : 'password';
      loginEyeShow.style.display = unmask ? 'none' : 'block';
      loginEyeHide.style.display = unmask ? 'block' : 'none';
      loginTogglePasswordBtn.setAttribute('aria-label', unmask ? 'Hide password' : 'Show password');
      loginTogglePasswordBtn.setAttribute('aria-pressed', String(unmask));
      loginTogglePasswordBtn.title = unmask ? 'Hide password' : 'Show password';
      loginSecretInput.focus();
    });
  }

  if (loginForm && loginSecretInput && loginRememberCheckbox && loginErrorMsg && loginBtnSubmit) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (lockoutTimer) return;

      const token = loginSecretInput.value.trim();
      if (!token) return;

      loginBtnSubmit.disabled = true;
      loginBtnSubmit.setAttribute('aria-busy', 'true');
      if (loginBtnText) loginBtnText.style.display = 'none';
      if (loginBtnSpinner) loginBtnSpinner.style.display = 'inline-block';
      loginErrorMsg.innerText = '';
      loginInputWrapper?.classList.remove('has-error');
      loginSecretInput.setAttribute('aria-invalid', 'false');

      const isRemember = loginRememberCheckbox.checked;

      try {
        const res = await fetch(`${API_BASE_URL}/api/admin/verify?remember=${isRemember}`, {
          method: 'GET',
          headers: {
            'X-Admin-Token': token,
            'X-Remember': isRemember ? 'true' : 'false'
          }
        });

        if (res.ok) {
          const data = await res.json();
          const tokenToStore = data.token || token;

          if (isRemember) {
            localStorage.setItem('vanpics_admin_token', tokenToStore);
            sessionStorage.removeItem('vanpics_admin_token');
          } else {
            localStorage.removeItem('vanpics_admin_token');
            sessionStorage.setItem('vanpics_admin_token', tokenToStore);
          }

          showToast('authentication successful', 'success');
          setTimeout(() => {
            window.location.replace('admin.html');
          }, 500);
        } else {
          const errJson = await res.json().catch(() => null);
          loginInputWrapper?.classList.add('has-error');
          loginSecretInput.setAttribute('aria-invalid', 'true');

          if (res.status === 429) {
            const errorStr = (errJson && errJson.error) || '';
            const match = errorStr.match(/(\d+)\s*(?:seconds|second|s)\b/i);
            const remainingSec = match ? parseInt(match[1], 10) : 900;
            startLockoutCountdown(remainingSec);
          } else {
            loginErrorMsg.innerText = (errJson && errJson.error) || 'invalid archive token';
          }

          clearSavedTokens();
        }
      } catch {
        loginInputWrapper?.classList.add('has-error');
        loginSecretInput.setAttribute('aria-invalid', 'true');
        loginErrorMsg.innerText = 'server connection failed';
      } finally {
        loginBtnSubmit.removeAttribute('aria-busy');
        if (loginBtnText) loginBtnText.style.display = 'inline';
        if (loginBtnSpinner) loginBtnSpinner.style.display = 'none';
        if (!lockoutTimer) {
          loginBtnSubmit.disabled = false;
        }
      }
    });
  }
}

function onDomReady(cb: () => void) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', cb, { once: true });
  } else {
    cb();
  }
}

// Verify saved session before redirecting so expired tokens don't bounce back from admin.html
let savedToken = localStorage.getItem('vanpics_admin_token') || sessionStorage.getItem('vanpics_admin_token') || '';
if (savedToken && isLocallyExpiredJwt(savedToken)) {
  clearSavedTokens();
  savedToken = '';
}

if (savedToken) {
  const isRemember = Boolean(localStorage.getItem('vanpics_admin_token'));
  document.documentElement.style.visibility = 'hidden';
  fetch(`${API_BASE_URL}/api/admin/verify?remember=${isRemember}`, {
    method: 'GET',
    headers: {
      'X-Admin-Token': savedToken,
      'X-Remember': isRemember ? 'true' : 'false'
    }
  })
    .then(async (res) => {
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && data.token) {
          if (isRemember) localStorage.setItem('vanpics_admin_token', data.token);
          else sessionStorage.setItem('vanpics_admin_token', data.token);
        }
        window.location.replace('admin.html');
        return;
      }
      clearSavedTokens();
      document.documentElement.style.visibility = '';
      onDomReady(initLoginForm);
    })
    .catch(() => {
      window.location.replace('admin.html');
    });
} else {
  onDomReady(initLoginForm);
}

// rAF-throttled background spotlight for fine pointers
if (window.matchMedia('(pointer: fine) and (prefers-reduced-motion: no-preference)').matches) {
  let pendingX = -999;
  let pendingY = -999;
  let rafScheduled = false;

  document.addEventListener('mousemove', (e) => {
    pendingX = e.clientX;
    pendingY = e.clientY;
    if (rafScheduled) return;
    rafScheduled = true;
    requestAnimationFrame(() => {
      document.documentElement.style.setProperty('--mouse-x', `${pendingX}px`);
      document.documentElement.style.setProperty('--mouse-y', `${pendingY}px`);
      rafScheduled = false;
    });
  }, { passive: true });
}
