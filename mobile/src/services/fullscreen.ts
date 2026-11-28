/**
 * Utilitare pentru gestionarea modului Kiosk / Full Screen pe Web și dispozitive tabletă (ex. Allview, Firefox/Chrome)
 */

export function isWebFullscreenActive(): boolean {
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
  return callFullscreenMethod(document.documentElement, [
    'requestFullscreen', 'webkitRequestFullscreen', 'mozRequestFullScreen', 'msRequestFullscreen',
  ]);
}

export function exitWebFullscreen(): Promise<void> {
  if (typeof document === 'undefined') return Promise.resolve();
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

  const handler = () => {
    callback(isWebFullscreenActive());
  };

  document.addEventListener('fullscreenchange', handler);
  document.addEventListener('webkitfullscreenchange', handler);
  document.addEventListener('mozfullscreenchange', handler);
  document.addEventListener('MSFullscreenChange', handler);

  return () => {
    document.removeEventListener('fullscreenchange', handler);
    document.removeEventListener('webkitfullscreenchange', handler);
    document.removeEventListener('mozfullscreenchange', handler);
    document.removeEventListener('MSFullscreenChange', handler);
  };
}
