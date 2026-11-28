// This file is bundled separately: it must run before Metro creates its Map.
import 'core-js/stable';
import 'regenerator-runtime/runtime';
import 'whatwg-fetch';
import ResizeObserver from 'resize-observer-polyfill';

if (typeof window !== 'undefined' && !window.ResizeObserver) {
  window.ResizeObserver = ResizeObserver;
}
