import './no-zoom.js';
import { API_BASE_URL } from './admin/utils.js';
import { consumeAuthCurtain, transitionWithCurtain } from './curtain.js';

const savedToken = localStorage.getItem('vanpics_admin_token') || sessionStorage.getItem('vanpics_admin_token') || '';
if (savedToken) {
  window.location.replace('admin.html');
} else {
  document.addEventListener('DOMContentLoaded', () => {
    const hideCurtain = consumeAuthCurtain();
    if (hideCurtain) hideCurtain();
    const loginForm = document.getElementById('login-form') as HTMLFormElement | null;
    const loginSecretInput = document.getElementById('login-secret-token') as HTMLInputElement | null;
    const loginRememberCheckbox = document.getElementById('login-remember-token') as HTMLInputElement | null;
    const loginErrorMsg = document.getElementById('login-error-msg') as HTMLElement | null;
    const loginBtnSubmit = document.getElementById('btn-login-submit') as HTMLButtonElement | null;
    const loginBtnArrow = document.getElementById('login-btn-arrow') as HTMLElement | null;
    const loginBtnSpinner = document.getElementById('login-btn-spinner') as HTMLElement | null;
    const loginInputWrapper = loginSecretInput?.closest('.login-input-wrapper') as HTMLElement | null;

    let lockoutTimer: ReturnType<typeof setInterval> | null = null;

    function triggerErrorState(message: string) {
      if (loginInputWrapper) {
        loginInputWrapper.classList.remove('shake');
        void loginInputWrapper.offsetWidth;
        loginInputWrapper.classList.add('has-error', 'shake');
      }
      loginSecretInput?.setAttribute('aria-invalid', 'true');
      if (loginErrorMsg) loginErrorMsg.innerText = message;
    }

    function clearErrorState() {
      loginInputWrapper?.classList.remove('has-error', 'shake');
      loginSecretInput?.setAttribute('aria-invalid', 'false');
      if (loginErrorMsg) loginErrorMsg.innerText = '';
    }

    function startLockoutCountdown(seconds: number) {
      if (lockoutTimer) clearInterval(lockoutTimer);
      let remaining = Math.max(1, Math.round(seconds));
      if (loginBtnSubmit) loginBtnSubmit.disabled = true;

      triggerErrorState(`security lockout active: retry in ${remaining}s`);

      lockoutTimer = setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          if (lockoutTimer) clearInterval(lockoutTimer);
          lockoutTimer = null;
          if (loginBtnSubmit) loginBtnSubmit.disabled = false;
          clearErrorState();
        } else if (loginErrorMsg) {
          loginErrorMsg.innerText = `security lockout active: retry in ${remaining}s`;
        }
      }, 1000);
    }

    loginSecretInput?.addEventListener('input', () => {
      if (!lockoutTimer) {
        clearErrorState();
      }
    });

    loginForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (lockoutTimer || !loginSecretInput || !loginBtnSubmit) return;

      const token = loginSecretInput.value.trim();
      if (!token) return;

      loginBtnSubmit.disabled = true;
      loginBtnSubmit.setAttribute('aria-busy', 'true');
      if (loginBtnArrow) loginBtnArrow.style.display = 'none';
      if (loginBtnSpinner) loginBtnSpinner.style.display = 'block';
      clearErrorState();

      const isRemember = Boolean(loginRememberCheckbox?.checked);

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

          transitionWithCurtain('logging in', 'admin.html');
        } else {
          const errJson = await res.json().catch(() => null);

          if (res.status === 429) {
            const errorStr = (errJson && errJson.error) || '';
            const match = errorStr.match(/(\d+)\s*(?:seconds|second|s)\b/i);
            const remainingSec = match ? parseInt(match[1], 10) : 900;
            startLockoutCountdown(remainingSec);
          } else {
            triggerErrorState((errJson && errJson.error) || 'wrong password');
            loginSecretInput.focus();
          }

          try { localStorage.removeItem('vanpics_admin_token'); } catch {}
          try { sessionStorage.removeItem('vanpics_admin_token'); } catch {}
        }
      } catch {
        triggerErrorState('server connection failed');
      } finally {
        loginBtnSubmit.removeAttribute('aria-busy');
        if (loginBtnArrow) loginBtnArrow.style.display = 'block';
        if (loginBtnSpinner) loginBtnSpinner.style.display = 'none';
        if (!lockoutTimer) {
          loginBtnSubmit.disabled = false;
        }
      }
    });
  });
}
