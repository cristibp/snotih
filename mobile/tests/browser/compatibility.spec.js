const { test, expect } = require('@playwright/test');

async function mockApi(page, { authenticated = false, brokenHistory = false } = {}) {
  const requests = [];
  const symbols = ['AAPL', 'MSFT', 'NVDA', 'SPY'];
  const date = new Date().toISOString().slice(0, 10);
  const rates = { date, eurRonBnr: 5.1, eurUsdYahoo: 1.15, ronEur: 1 / 5.1 };
  const candles = Array.from({ length: 12 }, (_, i) => ({
    timestamp: Math.floor(Date.now() / 1000) - (12 - i) * 300,
    open: 200 + i, close: 201 + i, high: 202 + i, low: 199 + i, volume: 1000 + i,
  }));
  await page.route('https://snoti.onrender.com/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    requests.push({ path: url.pathname, authorization: request.headers().authorization });
    let status = 200;
    let body = {};
    const headers = {
      'access-control-allow-origin': 'http://127.0.0.1:4173',
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (url.pathname === '/api/auth/me') {
      status = authenticated ? 200 : 401;
      body = authenticated ? { email: 'compatibility@example.test', role: 'user' } : {};
    } else if (url.pathname === '/api/auth/login' && request.method() === 'POST') {
      const payload = request.postDataJSON() || {};
      if (payload.username === 'cristibp' && payload.password === 'secret123') {
        authenticated = true;
        body = { token: 'user-pass-token', user: { email: 'cristibp', role: 'admin' } };
      } else {
        status = 401;
        body = { error: 'Invalid username or password.' };
      }
    } else if (url.pathname === '/api/auth/logout') authenticated = false;
    else if (url.pathname === '/api/rates') body = rates;
    else if (url.pathname === '/api/history') body = brokenHistory ? {} : [rates, rates];
    else if (url.pathname === '/api/stats') body = [];
    else if (url.pathname === '/api/favorites/lists') body = {
      version: 1, defaultListId: 'test-list', lists: [{
        id: 'test-list', name: 'Compatibility', symbols,
        createdAt: date, updatedAt: date, color: '#3B82F6', icon: '📊',
      }, {
        id: 'reserve-list', name: 'Reserve', symbols: ['AAPL'],
        createdAt: date, updatedAt: date, color: '#3B82F6', icon: '📊',
      }],
    };
    else if (url.pathname === '/api/watchlist/symbols') body = { symbols: [{ symbol: 'AAPL', name: 'Apple' }, { symbol: 'MSFT', name: 'Microsoft' }] };
    else if (url.pathname === '/api/watchlist/quotes') body = {
      timestamp: new Date().toISOString(), total: symbols.length,
      quotes: Object.fromEntries(symbols.map(symbol => [symbol, {
        symbol, name: symbol, price: 212, change: 2, changePercent: 1,
        high: 213, low: 199, open: 200, previousClose: 210,
        fiftyTwoWeekHigh: 250, fiftyTwoWeekLow: 150,
        rsi14: { AAPL: 52.4, MSFT: 38.2, NVDA: 32.5, SPY: 27.8 }[symbol] ?? null,
        currency: 'USD',
        timestamp: Math.floor(Date.now() / 1000), source: 'yahoo',
      }])),
    };
    else if (url.pathname.startsWith('/api/watchlist/history/')) body = {
      symbol: url.pathname.split('/').pop(), currency: 'USD', range: url.searchParams.get('range'),
      interval: url.searchParams.get('interval'), candles, previousClose: 210,
    };
    else if (url.pathname.startsWith('/api/watchlist/composite-score/')) {
      const sym = url.pathname.split('/').pop();
      const refreshed = url.searchParams.get('refresh') === 'true';
      body = {
        symbol: sym,
        companyName: sym === 'MSFT' ? 'Microsoft Corporation' : `${sym} Corp`,
        price: refreshed ? 215.5 : 212.0,
        currency: 'USD',
        lastUpdated: new Date().toISOString(),
        cached: false,
        compositeScore: refreshed ? 78 : 76,
        scoreTier: 'high',
        gate: {
          passed: true,
          status: 'PASSED',
          reasons: [],
          ttmFcf: 74000000000,
          interestCoverage: 28.5,
        },
        factors: [
          {
            key: 'fcfYield',
            name: 'FCF Yield',
            baseWeight: 0.25,
            effectiveWeight: 0.25,
            rawValue: 5.4,
            rawDisplay: '5.4%',
            subScore: 67.5,
            weightedPoints: 16.9,
            available: true,
          },
          {
            key: 'roic',
            name: 'ROIC',
            baseWeight: 0.20,
            effectiveWeight: 0.20,
            rawValue: 18.2,
            rawDisplay: '18.2%',
            subScore: 66.0,
            weightedPoints: 13.2,
            available: true,
          },
          {
            key: 'balanceSheetSafety',
            name: 'Balance Sheet Safety',
            baseWeight: 0.15,
            effectiveWeight: 0.15,
            rawValue: 1.2,
            rawDisplay: '1.2x',
            subScore: 76.0,
            weightedPoints: 11.4,
            available: true,
          },
          {
            key: 'longTermTrend',
            name: 'Long-Term Trend',
            baseWeight: 0.25,
            effectiveWeight: 0.25,
            rawValue: 6.5,
            rawDisplay: '+6.5% vs 200 SMA',
            subScore: 86.0,
            weightedPoints: 21.5,
            available: true,
          },
          {
            key: 'entryMomentum',
            name: 'Entry Momentum',
            baseWeight: 0.15,
            effectiveWeight: 0.15,
            rawValue: 41.0,
            rawDisplay: 'RSI 41.0',
            subScore: 100.0,
            weightedPoints: 15.0,
            available: true,
          },
        ],
        isFinancialOrReit: false,
        hasSecFilings: true,
        notices: [],
      };
    }
    // Optional data panels must also survive an unavailable API.
    else status = 503;
    return route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return requests;
}

async function simulateLegacyCapabilities(page, { blockedStorage = false } = {}) {
  await page.addInitScript(({ blockedStorage }) => {
    // Exercise fallbacks, not an emulation of an old JS/CSS engine.
    for (const name of ['Promise', 'Map', 'Set', 'WeakMap', 'WeakSet', 'fetch', 'URL', 'URLSearchParams', 'ResizeObserver', 'Proxy']) {
      Object.defineProperty(window, name, { value: undefined, configurable: true, writable: true });
    }
    Object.assign = undefined;
    Object.values = undefined;
    Object.entries = undefined;
    // Playwright's own page observer uses Array.from before scripts load. Its
    // absence is tested separately in the isolated polyfill test instead.
    if (blockedStorage) Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage blocked'); } });

    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight');
    Object.defineProperty(Element.prototype, 'scrollHeight', {
      configurable: true,
      get() {
        if (this.style?.rowGap === '1px' && this.style.visibility === 'hidden') return 2;
        return descriptor.get.call(this);
      },
    });
    document.addEventListener('DOMContentLoaded', () => {
      const css = document.createElement('style');
      css.textContent = '* { gap: 0 !important; row-gap: 0 !important; column-gap: 0 !important; }';
      document.head.appendChild(css);
      for (const name of ['requestFullscreen', 'webkitRequestFullscreen', 'mozRequestFullScreen', 'msRequestFullscreen']) {
        document.documentElement[name] = undefined;
      }
    });
  }, { blockedStorage });
}

for (const legacy of [false, true]) {
  test(`login renders with correct spacing (${legacy ? 'missing APIs' : 'modern browser'})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await mockApi(page);
    if (legacy) await simulateLegacyCapabilities(page);
    await page.goto('/');
    const label = page.getByText('Sign in with Google', { exact: true });
    await expect(label).toBeVisible();
    await expect(page.locator('#startup-status')).toBeHidden();
    const spacing = await label.evaluate(element => {
      const before = element.previousElementSibling.getBoundingClientRect();
      return element.getBoundingClientRect().left - before.right;
    });
    expect(spacing).toBeCloseTo(10, 0);
    expect(errors).toEqual([]);
  });
}

test('legacy startup restores APIs and supports auth, charts, resize, theme and logout', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = await mockApi(page, { authenticated: true });
  await simulateLegacyCapabilities(page);
  await page.goto('/#session_token=compat-test-token');
  await expect(page.getByLabel('Sign out')).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  expect(requests.some(request => request.path === '/api/auth/me' && request.authorization === 'Bearer compat-test-token')).toBeTruthy();
  expect(await page.evaluate(() => [typeof Promise.allSettled, typeof fetch, typeof URLSearchParams, typeof ResizeObserver])).toEqual(['function', 'function', 'function', 'function']);
  await page.getByLabel('Comută pe tema neagră').click();
  await expect(page.getByLabel('Comută pe tema luminoasă')).toBeVisible();
  await page.getByText('📊 Watchlist', { exact: true }).click();
  await expect(page.getByText('AAPL', { exact: true }).first()).toBeVisible();
  await expect.poll(() => page.locator('svg:visible').count()).toBeGreaterThan(0);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect.poll(() => page.locator('svg:visible').first().evaluate(element => element.getBoundingClientRect().width)).toBeGreaterThan(100);
  await page.reload();
  await expect(page.getByLabel('Comută pe tema luminoasă')).toBeVisible();
  await expect(page.getByText('AAPL', { exact: true }).first()).toBeVisible();
  await page.getByLabel('Sign out').click();
  await expect(page.getByText('Sign in with Google', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('@snotih_session_token'))).toBeNull();
  expect(errors).toEqual([]);
});

test('blocked storage still allows OAuth token use and in-session preferences', async ({ page }) => {
  const requests = await mockApi(page, { authenticated: true });
  await simulateLegacyCapabilities(page, { blockedStorage: true });
  await page.goto('/#session_token=memory-only-token');
  await expect(page.getByLabel('Sign out')).toBeVisible();
  expect(requests.some(request => request.authorization === 'Bearer memory-only-token')).toBeTruthy();
  await page.getByLabel('Comută pe tema neagră').click();
  await expect(page.getByLabel('Comută pe tema luminoasă')).toBeVisible();
  await page.getByLabel('Sign out').click();
  await expect(page.getByText('Sign in with Google', { exact: true })).toBeVisible();
});

test('legacy charts resize, tiles wrap with spacing, dropdowns and kiosk work', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockApi(page, { authenticated: true });
  await simulateLegacyCapabilities(page);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/');
  await page.getByText('📊 Watchlist', { exact: true }).click();
  await page.getByText('Comparativ', { exact: true }).click();
  const comparisonSvg = page.getByTestId('favorites-comparison').locator('svg').first();
  await expect.poll(() => comparisonSvg.evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(400);
  const initialWidth = await comparisonSvg.evaluate(el => el.getBoundingClientRect().width);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(() => comparisonSvg.evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(initialWidth + 100);

  await page.getByText('Bloomberg', { exact: true }).click();
  const first = page.getByTestId('bloomberg-tile-AAPL');
  const second = page.getByTestId('bloomberg-tile-MSFT');
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await expect(page.getByTestId('bloomberg-52w-AAPL')).toContainText('52W: 150.0 - 250.0');
  await expect(page.getByTestId('bloomberg-52w-AAPL')).toContainText('+41.3% vs L');
  await expect(page.getByTestId('bloomberg-rsi-AAPL')).toContainText('RSI 52.4');
  await expect(page.getByTestId('bloomberg-rsi-MSFT')).toContainText('RSI 38.2');
  await expect(page.getByTestId('bloomberg-rsi-NVDA')).toContainText('RSI 32.5');
  await expect(page.getByTestId('bloomberg-rsi-SPY')).toContainText('RSI 27.8');
  await expect(page.getByTestId('bloomberg-rsi-MSFT').locator('div,span').last()).toHaveCSS('color', 'rgb(161, 98, 7)');
  await expect(page.getByTestId('bloomberg-rsi-NVDA').locator('div,span').last()).toHaveCSS('color', 'rgb(234, 88, 12)');
  await expect(page.getByTestId('bloomberg-rsi-SPY').locator('div,span').last()).toHaveCSS('color', 'rgb(220, 38, 38)');
  await expect.poll(async () => {
    const a = await first.boundingBox();
    const b = await second.boundingBox();
    return Math.round(b.x - a.x - a.width);
  }).toBe(8);
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect.poll(async () => {
    const a = await first.boundingBox();
    const nextRow = await page.getByTestId('bloomberg-tile-NVDA').boundingBox();
    return Math.round(nextRow.y - a.y - a.height);
  }).toBe(12); // 8px gap plus the card's existing 4px bottom margin.

  await page.getByRole('combobox', { name: /Interval actualizare/ }).click();
  await page.getByText('300s (5m)', { exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Interval actualizare: 300s (5m)' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('@watchlist_polling_cadence'))).toBe('300');

  await page.getByRole('button', { name: /Sortare implicită/ }).click();
  await expect(page.getByRole('button', { name: /Sortare Top Gainers/ })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('@watchlist_bloomberg_sort_mode'))).toBe('gainers');

  await page.getByRole('button', { name: /Sortare Top Gainers/ }).click();
  await expect(page.getByRole('button', { name: /Sortare Top Losers/ })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('@watchlist_bloomberg_sort_mode'))).toBe('losers');

  await page.getByRole('button', { name: /Sortare Top Losers/ }).click();
  await expect(page.getByRole('button', { name: /Sortare % față de minim 1D/ })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('@watchlist_bloomberg_sort_mode'))).toBe('near52Low');
  await expect(page.getByTestId('bloomberg-52w-AAPL')).toContainText('1D:');

  await page.getByRole('button', { name: /Sortare % față de minim 1D/ }).click();
  await expect(page.getByRole('button', { name: /Sortare RSI/ })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('@watchlist_bloomberg_sort_mode'))).toBe('rsi');

  // Verify RSI sort also applies to the Watchlist left sidebar (SPY 27.8 < NVDA 32.5 < MSFT 38.2 < AAPL 52.4)
  await expect.poll(async () => {
    const syms = ['SPY', 'NVDA', 'MSFT', 'AAPL'];
    const ys = await Promise.all(
      syms.map(async (s) => (await page.getByTestId(`favorite-card-${s}`).boundingBox()).y)
    );
    return ys[0] < ys[1] && ys[1] < ys[2] && ys[2] < ys[3];
  }).toBe(true);

  await page.getByRole('button', { name: /Sortare RSI/ }).click();
  await expect(page.getByRole('button', { name: /Sortare implicită/ })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('@watchlist_bloomberg_sort_mode'))).toBe('neutral');

  await page.getByLabel('Ecran complet / Kiosk', { exact: true }).click();
  await expect(page.getByLabel('Ieșire din mod Kiosk')).toBeVisible();
  await page.getByLabel('Ieșire din mod Kiosk').click();
  await expect(page.getByLabel('Sign out')).toBeVisible();
  await page.getByLabel('Deschide configurarea simbolurilor favorite').click();
  const tab = page.getByTestId('favorite-list-tab-test-list');
  const nextTab = page.getByTestId('favorite-list-tab-reserve-list');
  await expect(tab).toBeVisible();
  await expect.poll(async () => {
    const a = await tab.boundingBox();
    const b = await nextTab.boundingBox();
    return Math.round(b.x - a.x - a.width);
  }).toBe(6);
  expect(errors).toEqual([]);
});

test('bundle load failures show recovery controls without React', async ({ page }) => {
  await page.route('**/_expo/**/*.js', route => route.abort());
  await page.goto('/');
  await expect(page.getByText(/The app could not start/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  await page.getByRole('link', { name: 'Browser compatibility details' }).click();
  await expect(page.locator('#after')).toContainText('ResizeObserver: true');
});

test('React rendering failures show the error boundary', async ({ page }) => {
  await mockApi(page, { authenticated: true, brokenHistory: true });
  await page.goto('/');
  await expect(page.getByText('The app could not display this screen.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  await expect(page.locator('#startup-status')).toBeHidden();
});

test('Google is default login mode and user/pass mode authenticates against backend', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockApi(page);
  await simulateLegacyCapabilities(page);
  await page.goto('/');

  // Google remains the default login method
  await expect(page.getByText('Sign in with Google', { exact: true })).toBeVisible();
  await expect(page.getByTestId('login-username-input')).toBeHidden();

  // Switch to User / Parolă mode
  await page.getByTestId('auth-mode-credentials').click();
  await expect(page.getByTestId('login-username-input')).toBeVisible();
  await expect(page.getByTestId('login-password-input')).toBeVisible();

  // Invalid credentials show error message
  await page.getByTestId('login-username-input').fill('cristibp');
  await page.getByTestId('login-password-input').fill('wrong');
  await page.getByTestId('login-submit-btn').click();
  await expect(page.getByText('Invalid username or password.')).toBeVisible();

  // Valid credentials authenticate and store token
  await page.getByTestId('login-password-input').fill('secret123');
  await page.getByTestId('login-submit-btn').click();
  await expect(page.getByLabel('Sign out')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('@snotih_session_token'))).toBe('user-pass-token');
  expect(errors).toEqual([]);
});

test('composite score action opens breakdown modal without triggering row selection and caches per session', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = await mockApi(page, { authenticated: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  await page.getByText('📊 Watchlist', { exact: true }).click();
  await expect(page.getByText('AAPL', { exact: true }).first()).toBeVisible();

  // Click Composite Score button on MSFT card in sidebar (should NOT switch chart away from AAPL)
  const msftBtn = page.getByTestId('composite-score-btn-MSFT').first();
  await expect(msftBtn).toBeVisible();
  await msftBtn.click();

  const modal = page.getByTestId('composite-score-modal');
  await expect(modal).toBeVisible();
  expect(requests.some(r => r.path === '/api/watchlist/history/MSFT')).toBe(false);
  await expect(page.getByTestId('composite-score-badge')).toContainText('76');
  await expect(page.getByTestId('composite-score-gate')).toContainText('Gate Passed');
  await expect(page.getByTestId('composite-factor-fcfYield')).toContainText('FCF Yield (25%)');
  await expect(page.getByTestId('composite-factor-fcfYield')).toContainText('5.4%');
  await expect(page.getByTestId('composite-factor-fcfYield')).toContainText('+16.9 pts');
  await expect(page.getByTestId('composite-factor-entryMomentum')).toContainText('RSI 41.0');

  const scoreReqsBeforeClose = requests.filter(r => r.path === '/api/watchlist/composite-score/MSFT');
  expect(scoreReqsBeforeClose.length).toBe(1);

  await page.getByTestId('composite-score-close-btn').click();
  await expect(modal).toBeHidden();

  // Reopen MSFT: should serve from session cache instantly with no new network request
  await msftBtn.click();
  await expect(modal).toBeVisible();
  expect(requests.filter(r => r.path === '/api/watchlist/composite-score/MSFT').length).toBe(1);

  // Recalculate / Refresh bypasses cache and displays updated figures
  await page.getByTestId('composite-score-refresh-btn').click();
  await expect(page.getByTestId('composite-score-badge')).toContainText('78');
  expect(requests.filter(r => r.path === '/api/watchlist/composite-score/MSFT').length).toBe(2);

  await page.getByTestId('composite-score-close-btn').click();
  await expect(modal).toBeHidden();

  // Also verify trigger button in Bloomberg Grid tiles
  await page.getByText('Bloomberg', { exact: true }).click();
  const nvdaGridBtn = page.getByTestId('bloomberg-tile-NVDA').getByTestId('composite-score-btn-NVDA');
  await expect(nvdaGridBtn).toBeVisible();
  await nvdaGridBtn.click();
  await expect(modal).toBeVisible();
  await expect(modal).toContainText('NVDA');
  await page.getByTestId('composite-score-close-btn').click();
  await expect(modal).toBeHidden();
  expect(errors).toEqual([]);
});

test('WatchlistChart interactive Measure Tool (Ruler) displays delta Y, %, and delta X on drag', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockApi(page, { authenticated: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.getByText('📊 Watchlist', { exact: true }).click();

  const canvas = page.getByTestId('watchlist-chart-canvas');
  await expect(canvas).toBeVisible();
  const svg = canvas.locator('svg').first();
  await expect(svg).toBeVisible();

  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();

  const startX = box.x + box.width * 0.25;
  const endX = box.x + box.width * 0.75;
  const midY = box.y + box.height * 0.5;

  await page.mouse.move(startX, midY);
  await page.mouse.down();
  await page.mouse.move(endX, midY, { steps: 6 });
  await page.mouse.up();

  const overlay = page.getByTestId('chart-measure-overlay');
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText('%');
  await expect(overlay).toContainText('bars');

  // Clicking the ruler clear button dismisses the measurement
  await page.getByTestId('watchlist-ruler-toggle').click();
  await expect(overlay).toBeHidden();
  expect(errors).toEqual([]);
});

test('mobile portrait uses compact floating bottom pill, collapsible handle, and unified header menu', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockApi(page, { authenticated: true });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');

  const dock = page.getByTestId('mobile-bottom-pill-dock');
  await expect(dock).toBeVisible();

  const dockBox = await dock.boundingBox();
  expect(dockBox).not.toBeNull();
  expect(dockBox.height).toBeLessThanOrEqual(46);

  const activePillTab = page.getByTestId('bottom-tab-rates');
  const inactivePillTab = page.getByTestId('bottom-tab-watchlist');
  await expect(activePillTab).toContainText('Curs');
  await expect(inactivePillTab).not.toContainText('Watch');

  // Switch to Watchlist via bottom pill and check narrow mobile toolbar fits cleanly
  await inactivePillTab.click();
  await expect(inactivePillTab).toContainText('Watch');
  await expect(page.getByText('AAPL', { exact: true }).first()).toBeVisible();
  const kioskBtn = page.getByRole('button', { name: 'Ecran complet Kiosk' });
  const kioskBox = await kioskBtn.boundingBox();
  expect(kioskBox).not.toBeNull();
  expect(kioskBox.x + kioskBox.width).toBeLessThanOrEqual(375);

  // Collapse and expand bottom pill
  await page.getByTestId('mobile-bottom-pill-collapse').click();
  await expect(dock).toBeHidden();
  const expandHandle = page.getByTestId('mobile-bottom-pill-expand');
  await expect(expandHandle).toBeVisible();
  await expandHandle.click();
  await expect(dock).toBeVisible();

  // Unified header menu hosts device profile and sign out
  await page.getByTestId('mobile-menu-btn').click();
  await expect(page.getByTestId('mobile-menu-device-profile')).toBeVisible();
  await page.getByTestId('mobile-menu-logout').click();
  await expect(page.getByText('Sign in with Google', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('All-watchlists option combines symbols from all lists and respects pinned symbols from each list', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockApi(page, { authenticated: true });
  await page.addInitScript(() => {
    localStorage.setItem('@watchlist_bloomberg_pinned', JSON.stringify({
      'test-list': ['NVDA'],
      'reserve-list': ['AAPL'],
    }));
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.getByText('📊 Watchlist', { exact: true }).click();

  await page.getByTestId('favorite-list-picker-btn').click();
  const allOption = page.getByTestId('favorite-list-option-all');
  await expect(allOption).toBeVisible();
  await allOption.click();

  await expect(page.getByTestId('favorite-list-picker-btn')).toContainText('Toate');
  await expect(page.getByTestId('favorite-list-picker-btn')).toContainText('(4)');

  // In neutral mode, pinned symbols from both lists (NVDA from test-list, AAPL from reserve-list) appear before MSFT and SPY
  await expect.poll(async () => {
    const syms = ['NVDA', 'AAPL', 'MSFT', 'SPY'];
    const ys = await Promise.all(
      syms.map(async (s) => (await page.getByTestId(`favorite-card-${s}`).boundingBox()).y)
    );
    return ys[0] < ys[1] && ys[1] < ys[2] && ys[2] < ys[3];
  }).toBe(true);

  expect(errors).toEqual([]);
});

test('Pinned-watchlists option shows only pinned symbols from all watchlists', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockApi(page, { authenticated: true });
  await page.addInitScript(() => {
    localStorage.setItem('@watchlist_bloomberg_pinned', JSON.stringify({
      'test-list': ['NVDA'],
      'reserve-list': ['AAPL'],
    }));
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.getByText('📊 Watchlist', { exact: true }).click();

  await page.getByTestId('favorite-list-picker-btn').click();
  const pinnedOption = page.getByTestId('favorite-list-option-pinned');
  await expect(pinnedOption).toBeVisible();
  await expect(pinnedOption).toContainText('2 simboluri');
  await pinnedOption.click();

  await expect(page.getByTestId('favorite-list-picker-btn')).toContainText('Fixate');
  await expect(page.getByTestId('favorite-list-picker-btn')).toContainText('(2)');

  await expect(page.getByTestId('favorite-card-NVDA')).toBeVisible();
  await expect(page.getByTestId('favorite-card-AAPL')).toBeVisible();
  await expect(page.getByTestId('favorite-card-MSFT')).toHaveCount(0);
  await expect(page.getByTestId('favorite-card-SPY')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('Pinned symbols load from lists.json and persist via PUT /api/favorites/lists/:listId', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockApi(page, { authenticated: true });

  const putPayloads = [];
  const baseDate = '2026-04-06T00:00:00.000Z';
  let serverLists = [{
    id: 'test-list',
    name: 'Compatibility',
    symbols: ['AAPL', 'MSFT', 'NVDA', 'SPY'],
    pinned: ['NVDA'],
    createdAt: baseDate,
    updatedAt: baseDate,
    color: '#3B82F6',
    icon: '📊',
  }];

  await page.route('**/api/favorites/lists**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'PUT' && url.pathname === '/api/favorites/lists/test-list') {
      const payload = req.postDataJSON();
      putPayloads.push(payload);
      serverLists = serverLists.map((l) => (l.id === 'test-list' ? { ...l, ...payload } : l));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(serverLists[0]),
      });
    }
    if (req.method() === 'GET' && url.pathname === '/api/favorites/lists') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ version: 1, defaultListId: 'test-list', lists: serverLists }),
      });
    }
    return route.fallback();
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.getByText('📊 Watchlist', { exact: true }).click();
  await page.getByRole('button', { name: 'Comuta afisare multi-grafic favorite stil Bloomberg' }).click();

  await expect(page.getByTestId('bloomberg-tile-NVDA').getByRole('button', { name: 'Anulează fixarea NVDA' })).toBeVisible();
  await page.getByTestId('bloomberg-tile-MSFT').getByRole('button', { name: 'Fixează MSFT la început' }).click();

  await expect.poll(() => putPayloads.length).toBe(1);
  expect(putPayloads[0]).toEqual({ pinned: ['NVDA', 'MSFT'] });
  await expect(page.getByTestId('bloomberg-tile-MSFT').getByRole('button', { name: 'Anulează fixarea MSFT' })).toBeVisible();

  expect(errors).toEqual([]);
});

test('mobile 390px watchlist toolbar has no overlap, kiosk works cleanly, menu navigates, and metrics have contrast', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockApi(page, { authenticated: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  await page.getByTestId('bottom-tab-watchlist').click();
  await expect(page.getByText('AAPL', { exact: true }).first()).toBeVisible();

  // Toolbar tabs and kiosk button must not overlap on 390px phone
  const detaliiBox = await page.getByRole('button', { name: 'Detalii' }).boundingBox();
  const blmgBox = await page.getByRole('button', { name: 'Bloomberg' }).boundingBox();
  const compBox = await page.getByRole('button', { name: 'Comparativ' }).boundingBox();
  const kioskBox = await page.getByRole('button', { name: 'Ecran complet Kiosk' }).boundingBox();
  expect(detaliiBox && blmgBox && compBox && kioskBox).toBeTruthy();
  expect(detaliiBox.x + detaliiBox.width).toBeLessThanOrEqual(blmgBox.x + 1);
  expect(blmgBox.x + blmgBox.width).toBeLessThanOrEqual(compBox.x + 1);
  expect(compBox.x + compBox.width).toBeLessThanOrEqual(kioskBox.x + 1);

  // Comparativ tab must be clickable
  await page.getByRole('button', { name: 'Comparativ' }).click();
  await page.getByRole('button', { name: 'Detalii' }).click();

  // Bottom stock metrics (Minim Zi, Maxim Zi, Deschidere) must be visible and readable
  const minimZi = page.getByText('Minim Zi', { exact: true });
  await minimZi.scrollIntoViewIfNeeded();
  await expect(minimZi).toBeVisible();
  const minimColor = await minimZi.evaluate(el => getComputedStyle(el).color);
  expect(minimColor).not.toBe('rgb(255, 255, 255)');

  // Kiosk mode hides mobile toolbars and shows a single exit button
  await page.getByRole('button', { name: 'Ecran complet Kiosk' }).click();
  const exitButtons = page.getByRole('button', { name: 'Ieșire din mod Kiosk' });
  await expect(exitButtons).toHaveCount(1);
  await expect(page.getByTestId('mobile-menu-btn')).toBeHidden();
  await exitButtons.click();
  await expect(page.getByTestId('mobile-menu-btn')).toBeVisible();

  // Menu button navigates from Watchlist to Alerte and Curs
  await page.getByTestId('mobile-menu-btn').click();
  await page.getByText('Alerte', { exact: true }).last().click();
  await expect(page.getByText('Monitorizare Alerte')).toBeVisible();

  await page.getByTestId('mobile-menu-btn').click();
  await page.getByText('Curs', { exact: true }).last().click();
  await expect(page.getByTestId('bottom-tab-rates')).toContainText('Curs');

  expect(errors).toEqual([]);
});

test('Detalii view shows pin button near 1D and toggles/persists symbol pin state', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockApi(page, { authenticated: true });

  const putPayloads = [];
  const baseDate = '2026-04-06T00:00:00.000Z';
  let serverLists = [{
    id: 'test-list',
    name: 'Compatibility',
    symbols: ['AAPL', 'MSFT', 'NVDA', 'SPY'],
    pinned: ['NVDA'],
    createdAt: baseDate,
    updatedAt: baseDate,
    color: '#3B82F6',
    icon: '📊',
  }];

  await page.route('**/api/favorites/lists**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'PUT' && url.pathname === '/api/favorites/lists/test-list') {
      const payload = req.postDataJSON();
      putPayloads.push(payload);
      serverLists = serverLists.map((l) => (l.id === 'test-list' ? { ...l, ...payload } : l));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(serverLists[0]),
      });
    }
    if (req.method() === 'GET' && url.pathname === '/api/favorites/lists') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ version: 1, defaultListId: 'test-list', lists: serverLists }),
      });
    }
    return route.fallback();
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.getByText('📊 Watchlist', { exact: true }).click();
  // Default desktop view is Bloomberg; switch to Detalii
  await page.getByText('Detalii', { exact: true }).click();

  // First sorted symbol is NVDA (already pinned); click AAPL in the sidebar to test pinning an unpinned symbol
  await page.getByText('AAPL', { exact: true }).first().click();

  const pinBtn = page.getByTestId('watchlist-detail-pin-toggle');
  await expect(pinBtn).toBeVisible();
  await expect(pinBtn).toHaveAttribute('aria-label', 'Fixează AAPL la început');

  // Pin button should appear immediately to the left of the 1D timeframe button
  const tf1dBox = await page.getByText('1D', { exact: true }).boundingBox();
  const pinBox = await pinBtn.boundingBox();
  expect(tf1dBox && pinBox).toBeTruthy();
  expect(pinBox.x + pinBox.width).toBeLessThanOrEqual(tf1dBox.x + 2);
  expect(Math.abs(pinBox.y - tf1dBox.y)).toBeLessThan(20);

  await pinBtn.click();
  await expect.poll(() => putPayloads.length).toBe(1);
  expect(putPayloads[0]).toEqual({ pinned: ['NVDA', 'AAPL'] });
  await expect(pinBtn).toHaveAttribute('aria-label', 'Anulează fixarea AAPL');

  // Clicking again unpins AAPL
  await pinBtn.click();
  await expect.poll(() => putPayloads.length).toBe(2);
  expect(putPayloads[1]).toEqual({ pinned: ['NVDA'] });
  await expect(pinBtn).toHaveAttribute('aria-label', 'Fixează AAPL la început');

  expect(errors).toEqual([]);
});

test('Left watchlist sidebar cards show pin and confirmed remove buttons next to composite score', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockApi(page, { authenticated: true });

  const putPayloads = [];
  const deletePayloads = [];
  const baseDate = '2026-04-06T00:00:00.000Z';
  let serverLists = [{
    id: 'test-list',
    name: 'Compatibility',
    symbols: ['AAPL', 'MSFT', 'NVDA', 'SPY'],
    pinned: ['NVDA'],
    createdAt: baseDate,
    updatedAt: baseDate,
    color: '#3B82F6',
    icon: '📊',
  }];

  await page.route('**/api/favorites/lists**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'PUT' && url.pathname === '/api/favorites/lists/test-list') {
      const payload = req.postDataJSON();
      putPayloads.push(payload);
      serverLists = serverLists.map((l) => (l.id === 'test-list' ? { ...l, ...payload } : l));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(serverLists[0]),
      });
    }
    if (req.method() === 'DELETE' && url.pathname === '/api/favorites/lists/test-list/symbols') {
      const payload = req.postDataJSON();
      deletePayloads.push(payload);
      const toRemove = new Set(payload.symbols || []);
      serverLists = serverLists.map((l) =>
        l.id === 'test-list'
          ? { ...l, symbols: l.symbols.filter((s) => !toRemove.has(s)) }
          : l
      );
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(serverLists[0]),
      });
    }
    if (req.method() === 'GET' && url.pathname === '/api/favorites/lists') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ version: 1, defaultListId: 'test-list', lists: serverLists }),
      });
    }
    return route.fallback();
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.getByText('📊 Watchlist', { exact: true }).click();

  const scoreBtn = page.getByTestId('composite-score-btn-AAPL');
  const pinBtn = page.getByTestId('favorite-card-pin-AAPL');
  const removeBtn = page.getByTestId('favorite-card-remove-AAPL');

  await expect(scoreBtn).toBeVisible();
  await expect(pinBtn).toBeVisible();
  await expect(removeBtn).toBeVisible();

  // Pin and remove buttons should appear horizontally aligned right next to the composite score button
  const [scoreBox, pinBox, removeBox] = await Promise.all([
    scoreBtn.boundingBox(),
    pinBtn.boundingBox(),
    removeBtn.boundingBox(),
  ]);
  expect(scoreBox && pinBox && removeBox).toBeTruthy();
  expect(pinBox.x).toBeGreaterThanOrEqual(scoreBox.x + scoreBox.width - 1);
  expect(removeBox.x).toBeGreaterThanOrEqual(pinBox.x + pinBox.width - 1);
  expect(Math.abs(pinBox.y - scoreBox.y)).toBeLessThan(6);
  expect(Math.abs(removeBox.y - scoreBox.y)).toBeLessThan(6);

  // Pin AAPL from the left watchlist card
  await pinBtn.click();
  await expect.poll(() => putPayloads.length).toBe(1);
  expect(putPayloads[0]).toEqual({ pinned: ['NVDA', 'AAPL'] });
  await expect(pinBtn).toHaveAttribute('aria-label', 'Anulează fixarea AAPL');

  // Remove MSFT: clicking remove opens confirmation modal; cancel keeps MSFT
  await page.getByTestId('favorite-card-remove-MSFT').click();
  const confirmModal = page.getByTestId('confirm-remove-symbol-modal');
  await expect(confirmModal).toBeVisible();
  await expect(confirmModal).toContainText('MSFT');
  await page.getByTestId('confirm-remove-cancel-btn').click();
  await expect(confirmModal).toHaveCount(0);
  expect(deletePayloads.length).toBe(0);
  await expect(page.getByTestId('favorite-card-MSFT')).toBeVisible();

  // Confirm removal removes MSFT from the list
  await page.getByTestId('favorite-card-remove-MSFT').click();
  await expect(confirmModal).toBeVisible();
  await page.getByTestId('confirm-remove-delete-btn').click();
  await expect.poll(() => deletePayloads.length).toBe(1);
  expect(deletePayloads[0]).toEqual({ symbols: ['MSFT'] });
  await expect(page.getByTestId('favorite-card-MSFT')).toHaveCount(0);

  expect(errors).toEqual([]);
});
