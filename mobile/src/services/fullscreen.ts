/**
 * Utilitare pentru gestionarea modului Kiosk / Full Screen pe Web și dispozitive tabletă (ex. Allview, Firefox/Chrome)
 *
 * Pe iOS Safari (inclusiv iPad Mini 2) Fullscreen API nu este disponibil.
 * Folosim un fallback CSS-based care:
 *  - Setează #root ca overlay fix pe tot ecranul
 *  - Ascunde bara de adresă Safari cu window.scrollTo
 *  - Folosește min-height: -webkit-fill-available pe iOS
 */

// ── iOS detection ──────────────────────────────────────────────────────
let _isIOSCached: boolean | null = null;

function isIOS(): boolean {
  if (_isIOSCached !== null) return _isIOSCached;
  if (typeof navigator === 'undefined') { _isIOSCached = false; return false; }
  const ua = navigator.userAgent || '';
  // iPad on iOS 13+ reports as Mac; check maxTouchPoints
  _isIOSCached =
    /iPad|iPhone|iPod/.test(ua) ||
    (ua.includes('Macintosh') && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1);
  return _isIOSCached;
}

/** True when running as Home-Screen PWA (no Safari chrome at all). */
function isIOSStandalone(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (navigator as any).standalone === true;
}

/** True when native Fullscreen API is available (not iOS Safari). */
function hasNativeFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.documentElement as any;
  return typeof el.requestFullscreen === 'function' ||
    typeof el.webkitRequestFullscreen === 'function' ||
    typeof el.mozRequestFullScreen === 'function' ||
    typeof el.msRequestFullscreen === 'function';
}

// ── iOS CSS fallback state ─────────────────────────────────────────────
let _iosKioskActive = false;
const _iosListeners: Array<(fs: boolean) => void> = [];
const IOS_KIOSK_CLASS = 'snotih-ios-kiosk';

/** Inject a <style> block once for the iOS kiosk overlay. */
let _iosStyleInjected = false;
function ensureIOSKioskStyles(): void {
  if (
    _iosStyleInjected ||
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function' ||
    !document.head
  ) {
    return;
  }
  _iosStyleInjected = true;
  const style = document.createElement('style');
  style.textContent = `
    /* iOS Kiosk fullscreen simulation */
    html.${IOS_KIOSK_CLASS},
    html.${IOS_KIOSK_CLASS} body {
      position: fixed !important;
      top: 0 !important;
      left: 0 !important;
      right: 0 !important;
      bottom: 0 !important;
      width: 100% !important;
      height: 100% !important;
      min-height: 100vh !important;
      min-height: -webkit-fill-available !important;
      overflow: hidden !important;
      margin: 0 !important;
      padding: 0 !important;
    }
    html.${IOS_KIOSK_CLASS} #root {
      position: fixed !important;
      top: 0 !important;
      left: 0 !important;
      width: 100% !important;
      height: 100% !important;
      min-height: 100vh !important;
      min-height: -webkit-fill-available !important;
      overflow: auto !important;
      -webkit-overflow-scrolling: touch !important;
      z-index: 99999 !important;
    }
    /* Hide the startup-status overlay in kiosk too */
    html.${IOS_KIOSK_CLASS} #startup-status {
      display: none !important;
    }
  `;
  document.head.appendChild(style);
}

function activateIOSKiosk(): void {
  if (_iosKioskActive || typeof document === 'undefined') return;
  ensureIOSKioskStyles();
  _iosKioskActive = true;
  document.documentElement?.classList?.add(IOS_KIOSK_CLASS);
  // Scroll to hide Safari address bar on iPad Mini 2 / older iOS
  if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo(0, 1);
    setTimeout(() => window.scrollTo(0, 0), 50);
  }
  _iosListeners.forEach((cb) => cb(true));
}

function deactivateIOSKiosk(): void {
  if (!_iosKioskActive || typeof document === 'undefined') return;
  _iosKioskActive = false;
  document.documentElement?.classList?.remove(IOS_KIOSK_CLASS);
  _iosListeners.forEach((cb) => cb(false));
}

// ── Public API (unchanged signatures) ──────────────────────────────────

export function isWebFullscreenActive(): boolean {
  if (_iosKioskActive) return true;
  if (typeof document === 'undefined') return false;
  const doc = document as any;
  return Boolean(
    doc.fullscreenElement ||
    doc.webkitFullscreenElement ||
    doc.mozFullScreenElement ||
    doc.msFullscreenElement
  );
}

function callFullscreenMethod(target: any, methods: string[]): Promise<void> {
  const method = methods.find((name) => typeof target[name] === 'function');
  if (!method) return Promise.resolve();
  try {
    // Older implementations return void; newer ones return a Promise.
    return Promise.resolve(target[method]()).then(() => {}, () => {});
  } catch {
    return Promise.resolve();
  }
}

export function requestWebFullscreen(): Promise<void> {
  if (typeof document === 'undefined') return Promise.resolve();
  // iOS: use CSS fallback (native API unavailable)
  if (isIOS() || !hasNativeFullscreen()) {
    activateIOSKiosk();
    return Promise.resolve();
  }
  return callFullscreenMethod(document.documentElement, [
    'requestFullscreen', 'webkitRequestFullscreen', 'mozRequestFullScreen', 'msRequestFullscreen',
  ]);
}

export function exitWebFullscreen(): Promise<void> {
  if (typeof document === 'undefined') return Promise.resolve();
  // iOS: deactivate CSS fallback
  if (_iosKioskActive) {
    deactivateIOSKiosk();
    return Promise.resolve();
  }
  if (isWebFullscreenActive()) {
    return callFullscreenMethod(document, [
      'exitFullscreen', 'webkitExitFullscreen', 'mozCancelFullScreen', 'msExitFullscreen',
    ]);
  }
  return Promise.resolve();
}

export function toggleWebFullscreen(enable?: boolean): void {
  const shouldEnable = enable !== undefined ? enable : !isWebFullscreenActive();
  if (shouldEnable) {
    requestWebFullscreen();
  } else {
    exitWebFullscreen();
  }
}

export function addFullscreenChangeListener(callback: (isFullscreen: boolean) => void): () => void {
  if (typeof document === 'undefined') return () => {};

  // Native fullscreen events
  const handler = () => {
    callback(isWebFullscreenActive());
  };
  document.addEventListener('fullscreenchange', handler);
  document.addEventListener('webkitfullscreenchange', handler);
  document.addEventListener('mozfullscreenchange', handler);
  document.addEventListener('MSFullscreenChange', handler);

  // iOS CSS-fallback listener
  _iosListeners.push(callback);

  return () => {
    document.removeEventListener('fullscreenchange', handler);
    document.removeEventListener('webkitfullscreenchange', handler);
    document.removeEventListener('mozfullscreenchange', handler);
    document.removeEventListener('MSFullscreenChange', handler);
    const idx = _iosListeners.indexOf(callback);
    if (idx !== -1) _iosListeners.splice(idx, 1);
  };
}

/** True when the device is iOS and running as a PWA (Add to Home Screen). */
export { isIOSStandalone, isIOS };
