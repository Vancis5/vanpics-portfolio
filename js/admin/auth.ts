import { API_BASE_URL } from './utils.js';
import { showToast } from './ui.js';

let currentAdminToken = localStorage.getItem('vanpics_admin_token') || sessionStorage.getItem('vanpics_admin_token') || '';

export function getAdminToken(): string {
  return currentAdminToken;
}

export function setAdminToken(token: string) {
  currentAdminToken = token;
}

export function handleUnauthorized(res: Response): boolean {
  if (res.status === 401) {
    showToast('session expired, please re-authenticate', 'error');
    localStorage.removeItem('vanpics_admin_token');
    sessionStorage.removeItem('vanpics_admin_token');
    setTimeout(() => {
      window.location.replace('login.html');
    }, 1200);
    return true;
  }
  return false;
}

export async function verifyToken(token: string) {
  if (!token) return;
  const isRemember = Boolean(localStorage.getItem('vanpics_admin_token'));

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
      if (data && data.token) {
        currentAdminToken = data.token;
        if (isRemember) {
          localStorage.setItem('vanpics_admin_token', data.token);
        } else {
          sessionStorage.setItem('vanpics_admin_token', data.token);
        }
      }
      document.body.style.visibility = 'visible';
    } else {
      localStorage.removeItem('vanpics_admin_token');
      sessionStorage.removeItem('vanpics_admin_token');
      window.location.replace('login.html');
    }
  } catch {
    // Offline fallback so cached shell remains inspectable on transient network drop
    document.body.style.visibility = 'visible';
  }
}

export function initAuth() {
  const logoutBtn = document.getElementById('btn-logout');

  if (logoutBtn) {
    logoutBtn.addEventListener('click', () => {
      localStorage.removeItem('vanpics_admin_token');
      sessionStorage.removeItem('vanpics_admin_token');
      window.location.replace('login.html');
    });
  }

  const savedToken = localStorage.getItem('vanpics_admin_token') || sessionStorage.getItem('vanpics_admin_token') || '';
  if (savedToken) {
    void verifyToken(savedToken);
  } else {
    window.location.replace('login.html');
  }
}
