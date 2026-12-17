export type HapticKind = 'tap' | 'button' | 'tab' | 'confirm' | 'error';

const HAPTIC_PREF_KEY = 'nepal_legal_haptic_enabled_v1';
const INTERACTIVE_SELECTOR = [
  'button',
  'a[href]',
  'select',
  'summary',
  '[role="button"]',
  '[role="tab"]',
  '[role="menuitem"]',
  'input[type="button"]',
  'input[type="submit"]',
  'input[type="reset"]',
  'input[type="checkbox"]',
  'input[type="radio"]',
  'label[for]',
  'tr.cursor-pointer',
  '[data-clickable="true"]',
].join(',');

let installed = false;
let lastVibrateAt = 0;
let activePressedEl: HTMLElement | null = null;
let pressClearTimer: number | null = null;
let prefersReducedMotionCached: boolean | null = null;

function isReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  if (prefersReducedMotionCached !== null) return prefersReducedMotionCached;
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  prefersReducedMotionCached = mq.matches;
  mq.addEventListener?.('change', e => {
    prefersReducedMotionCached = e.matches;
  });
  return prefersReducedMotionCached;
}

export function isHapticEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const val = window.localStorage.getItem(HAPTIC_PREF_KEY);
    return val !== '0';
  } catch {
    return true;
  }
}

export function setHapticEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HAPTIC_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

/**
 * Triggers short crisp device vibration on supported mobile browsers (e.g. Android Chrome).
 * Debounced to prevent overlapping buzzes from pointerdown + click on the same tap.
 */
export function triggerTapHaptic(kind: HapticKind = 'button', minIntervalMs = 38): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  if (!isHapticEnabled()) return;

  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (now - lastVibrateAt < minIntervalMs) return;
  lastVibrateAt = now;

  try {
    if (kind === 'error') {
      navigator.vibrate([18, 28, 16]);
    } else if (kind === 'confirm') {
      navigator.vibrate([12, 20, 14]);
    } else if (kind === 'tab') {
      navigator.vibrate(14);
    } else if (kind === 'tap') {
      navigator.vibrate(8);
    } else {
      navigator.vibrate(12);
    }
  } catch {
    // Ignore browsers blocking vibration without user gesture
  }
}

function isElementDisabled(el: HTMLElement): boolean {
  if ((el as HTMLButtonElement).disabled) return true;
  if (el.getAttribute('aria-disabled') === 'true') return true;
  if (el.classList.contains('pointer-events-none')) return true;
  return false;
}

function findInteractiveTarget(target: EventTarget | null): HTMLElement | null {
  if (!target || !(target instanceof Element)) return null;
  const match = target.closest(INTERACTIVE_SELECTOR);
  if (!match || !(match instanceof HTMLElement)) return null;
  if (isElementDisabled(match)) return null;
  return match;
}

function clearPressedState() {
  if (pressClearTimer !== null) {
    window.clearTimeout(pressClearTimer);
    pressClearTimer = null;
  }
  if (activePressedEl) {
    activePressedEl.removeAttribute('data-tap-pressed');
    activePressedEl = null;
  }
}

function spawnTapPulseAt(x: number, y: number, el: HTMLElement) {
  if (typeof document === 'undefined' || isReducedMotion()) return;
  if (!Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) return;
  // Skip table rows & full-width wrapper divs to avoid visual noise during table scrolling
  if (el.tagName === 'TR') return;

  const pulse = document.createElement('span');
  pulse.className = 'tap-click-ring';
  pulse.style.left = `${x}px`;
  pulse.style.top = `${y}px`;
  document.body.appendChild(pulse);
  window.setTimeout(() => {
    pulse.remove();
  }, 240);
}

/**
 * Installs a single lightweight document-level capture delegate so EVERY button, tab, link,
 * filter chip, and clickable control gets instant 0ms press physics + haptic vibration.
 */
export function installGlobalTactileFeedback(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const el = findInteractiveTarget(e.target);
    if (!el) return;

    clearPressedState();
    activePressedEl = el;
    el.setAttribute('data-tap-pressed', 'true');

    // Subtle pre-touch tactile feedback when finger makes contact
    triggerTapHaptic('tap', 60);

    // Safety fallback clear in case browser cancels/misses pointerup (e.g. iframe boundary)
    pressClearTimer = window.setTimeout(clearPressedState, 320);
  };

  const onClick = (e: MouseEvent) => {
    const el = findInteractiveTarget(e.target);
    if (!el) return;

    const isTabOrPrimary =
      el.getAttribute('role') === 'tab' ||
      el.tagName === 'BUTTON' ||
      el.getAttribute('type') === 'submit';

    // Confirmed click haptic (distinct crisp click snap)
    triggerTapHaptic(isTabOrPrimary ? 'button' : 'tap', 35);

    const cx = e.clientX || 0;
    const cy = e.clientY || 0;
    if (cx > 0 || cy > 0) {
      spawnTapPulseAt(cx, cy, el);
    } else {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        spawnTapPulseAt(rect.left + rect.width / 2, rect.top + rect.height / 2, el);
      }
    }

    // Brief hold so ultra-fast taps still visually animate down-and-up
    window.setTimeout(() => {
      if (activePressedEl === el) {
        clearPressedState();
      } else {
        el.removeAttribute('data-tap-pressed');
      }
    }, 85);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = findInteractiveTarget(e.target);
    if (!el) return;
    if (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'text') return;
    if (el.tagName === 'TEXTAREA') return;

    el.setAttribute('data-tap-pressed', 'true');
    triggerTapHaptic('button', 40);
    window.setTimeout(() => {
      el.removeAttribute('data-tap-pressed');
    }, 100);
  };

  document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
  document.addEventListener('pointerup', () => window.setTimeout(clearPressedState, 65), {
    capture: true,
    passive: true,
  });
  document.addEventListener('pointercancel', clearPressedState, { capture: true, passive: true });
  document.addEventListener('click', onClick, { capture: true, passive: true });
  document.addEventListener('keydown', onKeyDown, { capture: true, passive: true });
}
