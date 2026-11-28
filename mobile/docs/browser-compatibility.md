# Browser compatibility and testing

The web build targets iOS 12 Safari and Android 4.4's older browser engines.
Android 4.4's stock browser and Chrome 81 must be tested separately. These are
compatibility targets, not a claim that all devices have been verified.

## Repeatable local checks

From `mobile/`, install dependencies and the test browsers once:

```sh
npm ci
npx playwright install chromium webkit
```

Then run:

```sh
npm run verify:web
```

This runs TypeScript checking, storage/spacing/fullscreen tests, a production
Expo export, an ES5 syntax check of **every exported script** (including inline
HTML scripts, polyfills, dependencies and Metro's loader), and browser tests in
Chromium and WebKit. A syntax failure makes the build fail.

The browser tests mock the backend; they never sign in to Google or change real
watchlists. They cover the login screen, OAuth token consumption and removal
from the URL, theme/tab persistence, watchlist data and SVG rendering, resizing,
logout, unavailable storage, missing APIs, wrapped grid and horizontal tab
spacing, dropdowns, kiosk mode, startup failures, and the React error boundary.
The legacy scenarios remove APIs before any app script executes and
disable native flex gaps to exercise the fallback paths.

These are current browser engines. Removing APIs, changing a user agent, or
using an iPad viewport **does not reproduce iOS 12 or Android 4.4**. The ES5 check
also cannot prove CSS, TLS, browser bugs, memory usage, or OAuth provider support.

Individual commands:

```sh
npm run test:compat
npm run build:web
npm run check:web
npm run test:web -- --project=webkit
npx playwright show-trace test-results/<failed-test>/trace.zip
```

## Test on the devices

Build and serve the production output, rather than Metro's development overlay:

```sh
npm run build:web
npm run preview:web
```

On the same Wi-Fi network, open `http://<computer-LAN-IP>:4173/` on the device.
The preview server listens on all interfaces and is for local testing. Open
`/compatibility.html` to compare capabilities before and after the polyfills.
This page does not print account credentials or the session token.

For the complete Google sign-in flow, use an HTTPS preview/deployment whose URL
matches the test backend's `FRONTEND_URL` and allowed origins. The existing
backend redirects OAuth to that configured URL, so clicking sign-in from a LAN
preview can return you to the deployed site instead. Do not interpret that as a
successful local-build login test. Check the address after the redirect.

Record the exact OS, browser version, URL and build date for each run:

| Target | Initial status | Checks |
| --- | --- | --- |
| iPad mini 2, iOS 12.x Safari | Device validation required | Full checklist below |
| Android 4.4 stock browser/WebView | Device validation required | Full checklist; identify manufacturer browser |
| Android 4.4 Chrome 81 | Device validation required | Full checklist, separately from stock browser |
| Current Chromium and WebKit | Automated tests available | Modern and missing-API scenarios |

For each device:

1. Clear the site's cache, open a fresh tab, and verify login appears without a
   blank page. Check both a cold load and a reload with cached assets.
2. Sign in with an authorized test account; confirm the token disappears from
   the URL, navigate away/back, and reload to check session persistence.
3. Check rates, history, prediction data, watchlist detail/grid/comparison,
   alerts, market signals and recession screens. Confirm charts have visible
   paths, valid labels and sensible dimensions, including after rotation.
4. Open and close dropdowns and modals; search, scroll, change chart timeframe,
   and add/remove a symbol in a disposable test favorites list. Check persistence.
5. Switch theme, active tab and device profile, then reload. Check both portrait
   and landscape, wrapped buttons/chips, and spacing between cards.
6. Enter/exit kiosk mode. Browsers without fullscreen should still use the app's
   kiosk layout and provide an exit control.
7. Turn connectivity off/on and test blocked/private storage. In-memory storage
   keeps the current tab usable; preferences and login cannot survive a reload
   when persistent storage is unavailable.
8. Leave a chart open through several polling cycles. Check touch responsiveness,
   excessive reflows, memory pressure or browser tab reloads, then sign out and
   verify the session cannot be reused by reloading.

On iPad, enable Safari's Web Inspector and inspect the connected device from
Safari on a Mac. On Android Chrome, use USB debugging and desktop Chrome's
`chrome://inspect/#devices`. Some stock browsers do not expose remote debugging;
use the compatibility page and record the first visible failure. Diagnose HTTPS
certificate/TLS failures separately: JavaScript polyfills cannot fix a browser
that cannot download the page or reach the sign-in provider.

## How the implementation works

- `babel.config.js` applies Babel 7 preset-env only to web transforms. Native
  keeps Expo's preset. `scripts/web-targets.js` defines the browser targets.
- Metro configuration generates `public/compat-polyfills.js` from core-js,
  regenerator-runtime, whatwg-fetch and ResizeObserver. The HTML loads this
  standalone ES5 script synchronously **before Metro**, which itself needs Map.
  The generated file is ignored by Git and copied into `dist` by Expo export.
- `storage.web.ts` preserves the existing localStorage keys and falls back to
  tab-local memory on access/quota failures. Native resolves `storage.ts`.
- `compat/layout.web.tsx` measures actual flex-gap support. On browsers without
  it, shared View/TouchableOpacity/ScrollView wrappers add child margins. Wrapped
  layouts compensate their outer edges. Modern browsers use their native gaps.
  Child components in a gap container must forward `style` to their root, as
  `PollingDropdown` does. New gap containers must import these wrappers.
- Native push registration is omitted from the web bundle. Fullscreen supports
  both older void-returning methods and modern Promise-returning methods.
- The static HTML handles startup failures before React exists. The error
  boundary handles render errors after startup. Neither collects telemetry.

Deploy the entire `dist` directory, including both compatibility files. Use
`npm run build:web` as the hosting build command so syntax verification runs.
Rerun `verify:web` after dependency upgrades. Full stock-browser support should
only be marked verified after the device checklist passes; an unsupported
platform API or provider may require a reduced interface or a different browser.

References: [Babel preset-env](https://babeljs.io/docs/babel-preset-env) and
[React Native Web browser support](https://necolas.github.io/react-native-web/docs/browser-compatibility/).
