export function getDocEl<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Required element with id "${id}" was not found in the DOM.`);
  }
  return el as T;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export function showToast(text: string, type: 'success' | 'error' | string = 'success') {
  const toast = document.getElementById('toast') as (HTMLElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
  if (!toast) return;
  if (toastTimer) clearTimeout(toastTimer);
  toast.innerText = text;
  toast.className = `toast show toast-${type}`;
  try {
    toast.hidePopover?.();
    toast.showPopover?.();
  } catch {}
  toastTimer = setTimeout(() => {
    toast.classList.remove('show');
    try { toast.hidePopover?.(); } catch {}
    toastTimer = null;
  }, 4000);
}

let supportsDisplayTransition: boolean | undefined;

function canTransitionDisplay(): boolean {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit(): boolean {
  return Boolean(window.CSS?.supports?.('overlay', 'auto')) && canTransitionDisplay();
}

export function openModal(dialog: HTMLDialogElement) {
  dialog.removeAttribute('data-closing');
  if (!dialog.open) {
    dialog.showModal();
  }
  // Keep any active toast above the newly promoted modal in the top layer
  const toast = document.getElementById('toast') as (HTMLElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
  if (toast && toast.classList.contains('show')) {
    try {
      toast.hidePopover?.();
      toast.showPopover?.();
    } catch {}
  }
}

export async function closeModal(dialog: HTMLDialogElement) {
  if (!dialog.open) return;
  if (!supportsTopLayerExit()) {
    dialog.setAttribute('data-closing', '');
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 400)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }
  if (dialog.open) {
    dialog.close();
  }
}

export function setupDialog(dialog: HTMLDialogElement, onCleanup?: () => void) {
  dialog.addEventListener('close', () => {
    dialog.returnValue = '';
    dialog.removeAttribute('data-closing');
    onCleanup?.();
  });

  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    void closeModal(dialog);
  });

  // Fallback light-dismiss where <dialog closedby="any"> is unsupported
  if (!('closedBy' in HTMLDialogElement.prototype) && dialog.getAttribute('closedby') === 'any') {
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    });
    dialog.addEventListener('pointerup', (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        void closeModal(dialog);
      }
      pressedOutside = false;
    });
  }
}
