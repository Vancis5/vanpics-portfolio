import { API_BASE_URL } from './utils.js';
import { toast } from './toast.js';
import { consumeAuthCurtain, transitionWithCurtain } from '../curtain.js';

let currentAdminToken = localStorage.getItem('vanpics_admin_token') || sessionStorage.getItem('vanpics_admin_token') || '';

export function getAdminToken(): string {
  return currentAdminToken;
}

export function setAdminToken(token: string) {
  currentAdminToken = token;
}

export function handleUnauthorized(res: { status: number }): boolean {
  if (res.status === 401) {
    localStorage.removeItem('vanpics_admin_token');
    sessionStorage.removeItem('vanpics_admin_token');
    toast({
      key: 'session-expired',
      type: 'error',
      title: 'session expired',
      message: 'log in again to continue',
      action: {
        label: 'log in',
        onClick: () => window.location.replace('login.html')
      }
    });
    return true;
  }
  return false;
}

export async function verifyToken(token: string, onReady?: () => void) {
  if (!token) return;
  const isRemember = !!localStorage.getItem('vanpics_admin_token');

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
      if (data?.token) {
        currentAdminToken = data.token;
        if (isRemember) {
          localStorage.setItem('vanpics_admin_token', data.token);
        } else {
          sessionStorage.setItem('vanpics_admin_token', data.token);
        }
      }
      document.body.style.visibility = 'visible';
      onReady?.();
    } else {
      localStorage.removeItem('vanpics_admin_token');
      sessionStorage.removeItem('vanpics_admin_token');
      window.location.replace('login.html');
    }
  } catch {
    document.body.style.visibility = 'visible';
    onReady?.();
  }
}

export function initAuth() {
  const hideCurtain = consumeAuthCurtain();
  const logoutBtn = document.getElementById('btn-logout');

  logoutBtn?.addEventListener('click', () => {
    localStorage.removeItem('vanpics_admin_token');
    sessionStorage.removeItem('vanpics_admin_token');
    transitionWithCurtain('logging out', 'login.html');
  });

  const savedToken = localStorage.getItem('vanpics_admin_token') || sessionStorage.getItem('vanpics_admin_token') || '';
  if (savedToken) {
    verifyToken(savedToken, hideCurtain ?? undefined);
  } else {
    window.location.replace('login.html');
  }
}
