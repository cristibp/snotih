const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');
const ts = require('typescript');

const path = require('path');

function load(file, globals = {}) {
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  const localRequire = (specifier) => {
    if (specifier.startsWith('.')) {
      const resolved = path.resolve(path.dirname(file), specifier);
      const tsFile = fs.existsSync(`${resolved}.ts`) ? `${resolved}.ts` : resolved;
      return load(tsFile, globals);
    }
    return require(specifier);
  };
  vm.runInNewContext(code, { exports, require: localRequire, console, ...globals }, { filename: file });
  return exports;
}
const { createWebStorage } = load('src/services/storage.web.ts');
const { gapSpacing } = load('src/compat/gapSpacing.ts');
const { get52WeekSummary, getPeriodRangeSummary } = load('src/services/bloomberg52Week.ts');
const { getRsi14Summary } = load('src/services/bloombergRsi.ts');
const {
  computeChartMeasurement,
  formatMeasureDuration,
} = load('src/services/chartMeasure.ts');
const { computePeriodChange } = load('src/services/periodChange.ts');
const {
  ALL_LISTS_ID,
  PINNED_LIST_ID,
  getBloombergSortDisplay,
  getCombinedListSymbols,
  getCombinedPinnedSymbols,
  getEffectivePinnedSymbols,
  isValidBloombergSortMode,
  NEXT_BLOOMBERG_SORT_MODE,
  sortBloombergFavorites,
  toggleEffectivePin,
} = load('src/services/bloombergSort.ts');

test('web compilation preserves Set and Map iteration', () => {
  const babel = require('@babel/core');
  const { code } = babel.transformSync('globalThis.result = [[...new Set([1, 2, 2])], [...new Map([["a", 3]]).values()]];', {
    filename: 'compatibility-check.js', caller: { name: 'metro', bundler: 'metro', platform: 'web', isDev: false },
  });
  const context = vm.createContext({ require });
  vm.runInContext(code, context);
  assert.equal(JSON.stringify(context.result), '[[1,2],[3]]');
});

test('Metro bootstrap never imports Babel helpers before its module system exists', () => {
  const babel = require('@babel/core');
  const { code } = babel.transformFileSync(require.resolve('metro-runtime/src/polyfills/require.js'), {
    caller: { name: 'metro', bundler: 'metro', platform: 'web', isDev: false },
  });
  assert.equal(/\brequire\s*\(/.test(code), false, 'Bootstrap contains an unavailable require() call');
});

test('standalone polyfills install before Metro, including Array.from and the async runtime', async () => {
  const context = vm.createContext({ setTimeout, clearTimeout, console });
  vm.runInContext('Map = Set = WeakMap = WeakSet = Promise = undefined; Array.from = Object.assign = undefined;', context);
  vm.runInContext(fs.readFileSync('public/compat-polyfills.js', 'utf8'), context);
  assert.equal(vm.runInContext('JSON.stringify(Array.from(new Set([1, 2, 2])))', context), '[1,2]');
  assert.equal(vm.runInContext('typeof regeneratorRuntime.wrap', context), 'function');
  const result = await vm.runInContext('Promise.allSettled([Promise.resolve(1), Promise.reject("unavailable")])', context);
  assert.equal(result[0].status, 'fulfilled');
  assert.equal(result[1].status, 'rejected');
});

test('web storage preserves existing keys and synchronizes with persistent changes', async () => {
  const data = { '@snotih_session_token': 'existing' };
  const storage = createWebStorage(() => ({
    getItem: key => data[key] ?? null,
    setItem: (key, value) => { data[key] = value; },
    removeItem: key => { delete data[key]; },
  }));
  assert.equal(await storage.getItem('@snotih_session_token'), 'existing');
  await storage.setItem('theme', 'black');
  assert.equal(data.theme, 'black');
  data.theme = 'light';
  assert.equal(storage.readItemSync('theme'), 'light');
  await storage.removeItem('@snotih_session_token');
  assert.equal(await storage.getItem('@snotih_session_token'), null);
});

test('blocked storage remains usable and logout cannot resurrect a stale token', async () => {
  let blocked = true;
  const storage = createWebStorage(() => {
    if (blocked) throw new Error('SecurityError');
    return { getItem: () => 'stale-token', setItem() { }, removeItem() { } };
  });
  await storage.setItem('token', 'new-token');
  assert.equal(await storage.getItem('token'), 'new-token');
  await storage.removeItem('token');
  blocked = false;
  assert.equal(await storage.getItem('token'), null);
});

test('quota errors fall back to the last write in this tab', async () => {
  const storage = createWebStorage(() => ({
    getItem: () => 'old', setItem() { throw new Error('QuotaExceededError'); }, removeItem() { },
  }));
  await storage.setItem('favorites', '["AAPL"]');
  assert.equal(await storage.getItem('favorites'), '["AAPL"]');
});

test('nonwrapping gaps preserve margins, direction and zero axis overrides', () => {
  assert.equal(gapSpacing({ flexDirection: 'row', gap: 8 }, [{}, { marginLeft: 3 }]).children[1].marginLeft, 11);
  assert.equal(gapSpacing({ gap: 6 }, [{}, { marginVertical: 2 }]).children[1].marginTop, 8);
  assert.equal(gapSpacing({ flexDirection: 'row-reverse', gap: 8 }, [{}, {}]).children[1].marginRight, 8);
  assert.equal(gapSpacing({ flexDirection: 'row', gap: 8 }, [{}, {}], true).children[1].marginRight, 8);
  assert.equal(gapSpacing({ flexDirection: 'row', gap: 8, columnGap: 0 }, [{}, {}]).children[1].marginLeft, 0);
});

test('wrapping gaps compensate outer margins and keep existing child margins', () => {
  const result = gapSpacing({ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }, [{ marginHorizontal: 2 }, {}]);
  assert.equal(result.container.marginTop, 6);
  assert.equal(result.container.marginLeft, -4);
  assert.equal(result.children[0].marginLeft, 6);
  assert.equal(result.children[1].marginBottom, 4);
});

test('fullscreen handles void returns, rejected promises and synchronous throws', async () => {
  for (const method of [() => undefined, () => Promise.reject(new Error('denied')), () => { throw new Error('denied'); }]) {
    const document = { documentElement: { requestFullscreen: method }, fullscreenElement: {}, exitFullscreen: method };
    const fullscreen = load('src/services/fullscreen.ts', { document });
    await fullscreen.requestWebFullscreen();
    await fullscreen.exitWebFullscreen();
  }
  const fullscreen = load('src/services/fullscreen.ts', { document: { documentElement: {} } });
  await fullscreen.requestWebFullscreen();
});

test('52-week Bloomberg summary computes range and % vs lowest price', () => {
  const normal = get52WeekSummary({ price: 212, fiftyTwoWeekLow: 150, fiftyTwoWeekHigh: 250 });
  assert.equal(normal.rangeLabel, '52W: 150.0 - 250.0');
  assert.equal(normal.pctVsLowLabel, '+41.3% vs L');
  assert.equal(normal.isAtOrAboveLow, true);

  const lowPrice = get52WeekSummary({ price: 8.5, fiftyTwoWeekLow: 5, fiftyTwoWeekHigh: 9.75 });
  assert.equal(lowPrice.rangeLabel, '52W: 5.00 - 9.75');
  assert.equal(lowPrice.pctVsLowLabel, '+70.0% vs L');

  const belowLow = get52WeekSummary({ price: 98, fiftyTwoWeekLow: 100, fiftyTwoWeekHigh: 140 });
  assert.equal(belowLow.pctVsLowLabel, '-2.0% vs L');
  assert.equal(belowLow.isAtOrAboveLow, false);

  const atLow = get52WeekSummary({ price: 100, fiftyTwoWeekLow: 100, fiftyTwoWeekHigh: 140 });
  assert.equal(atLow.pctVsLowLabel, '0.0% vs L');
  assert.equal(atLow.isAtOrAboveLow, true);

  const missing = get52WeekSummary({ price: 212 });
  assert.equal(missing.rangeLabel, '52W: —');
  assert.equal(missing.pctVsLowLabel, null);
});

test('14-day RSI Bloomberg summary applies color tiers below 40/35/30', () => {
  const red = getRsi14Summary(29.94, true);
  assert.equal(red.label, 'RSI 29.9');
  assert.equal(red.tier, 'red');
  assert.equal(red.textColor, '#F87171');

  const orangeAt30 = getRsi14Summary(30, true);
  assert.equal(orangeAt30.label, 'RSI 30.0');
  assert.equal(orangeAt30.tier, 'orange');
  assert.equal(orangeAt30.textColor, '#FB923C');

  const yellowAt35 = getRsi14Summary(35, false);
  assert.equal(yellowAt35.label, 'RSI 35.0');
  assert.equal(yellowAt35.tier, 'yellow');
  assert.equal(yellowAt35.textColor, '#A16207');

  const neutralAt40 = getRsi14Summary(40, true);
  assert.equal(neutralAt40.label, 'RSI 40.0');
  assert.equal(neutralAt40.tier, 'neutral');
  assert.equal(neutralAt40.textColor, null);

  for (const bad of [null, undefined, NaN, -1, 101]) {
    const unavailable = getRsi14Summary(bad);
    assert.equal(unavailable.label, 'RSI —');
    assert.equal(unavailable.tier, 'neutral');
    assert.equal(unavailable.value, null);
  }
});

test('Bloomberg sort mode validation and cycling cover neutral, gainers, losers, near52Low, and rsi', () => {
  for (const mode of ['neutral', 'gainers', 'losers', 'near52Low', 'rsi']) {
    assert.equal(isValidBloombergSortMode(mode), true);
  }
  for (const invalid of ['', 'invalid', 'NEUTRAL', null, undefined, 123]) {
    assert.equal(isValidBloombergSortMode(invalid), false);
  }
  assert.equal(NEXT_BLOOMBERG_SORT_MODE.neutral, 'gainers');
  assert.equal(NEXT_BLOOMBERG_SORT_MODE.gainers, 'losers');
  assert.equal(NEXT_BLOOMBERG_SORT_MODE.losers, 'near52Low');
  assert.equal(NEXT_BLOOMBERG_SORT_MODE.near52Low, 'rsi');
  assert.equal(NEXT_BLOOMBERG_SORT_MODE.rsi, 'neutral');

  const quotes = {
    AAPL: { price: 141.3, fiftyTwoWeekLow: 100, changePercent: 2.0, rsi14: 52.4 }, // +41.3% vs L
    MSFT: { price: 105.0, fiftyTwoWeekLow: 100, changePercent: -1.0, rsi14: 38.2 }, // +5.0% vs L
    NVDA: { price: 99.0, fiftyTwoWeekLow: 100, changePercent: 5.0, rsi14: 27.8 }, // -1.0% vs L
    BROKEN: { price: 100, fiftyTwoWeekLow: 90, rsi14: 15.0, error: 'Failed' },
    NOLOW: { price: 50 },
  };
  assert.deepEqual(
    Array.from(
      sortBloombergFavorites(['AAPL', 'BROKEN', 'MSFT', 'NOLOW', 'NVDA'], ['AAPL'], quotes, 'near52Low')
    ),
    ['NVDA', 'MSFT', 'AAPL', 'BROKEN', 'NOLOW']
  );
  assert.deepEqual(
    Array.from(
      sortBloombergFavorites(['AAPL', 'BROKEN', 'MSFT', 'NOLOW', 'NVDA'], ['AAPL'], quotes, 'rsi')
    ),
    ['NVDA', 'MSFT', 'AAPL', 'BROKEN', 'NOLOW']
  );
});

test('All-watchlists helpers combine unique symbols and aggregate pinned symbols from each list', () => {
  const lists = [
    { id: 'list-1', name: 'Tech', symbols: ['AAPL', 'MSFT', 'NVDA'] },
    { id: 'list-2', name: 'ETF', symbols: ['SPY', 'AAPL', 'QQQ'] },
  ];
  assert.deepEqual(
    Array.from(getCombinedListSymbols(lists)),
    ['AAPL', 'MSFT', 'NVDA', 'SPY', 'QQQ']
  );

  const pinnedByList = {
    'list-1': ['NVDA'],
    'list-2': ['QQQ', 'NVDA'],
  };
  const effectivePinned = getEffectivePinnedSymbols(ALL_LISTS_ID, pinnedByList, lists);
  assert.deepEqual(Array.from(effectivePinned), ['NVDA', 'QQQ']);
  assert.deepEqual(
    Array.from(
      sortBloombergFavorites(
        getCombinedListSymbols(lists),
        effectivePinned,
        {},
        'neutral'
      )
    ),
    ['NVDA', 'QQQ', 'AAPL', 'MSFT', 'SPY']
  );

  // Pinning AAPL in All view pins it in matching lists; unpinning NVDA removes it from all lists
  const afterPinAapl = toggleEffectivePin(pinnedByList, ALL_LISTS_ID, 'AAPL', lists);
  assert.equal(afterPinAapl['list-1'].includes('AAPL'), true);
  assert.equal(afterPinAapl['list-2'].includes('AAPL'), true);

  const afterUnpinNvda = toggleEffectivePin(afterPinAapl, ALL_LISTS_ID, 'NVDA', lists);
  assert.equal(afterUnpinNvda['list-1'].includes('NVDA'), false);
  assert.equal(afterUnpinNvda['list-2'].includes('NVDA'), false);
});

test('Pinned-watchlists helpers collect unique pinned symbols present in lists and support unpinning', () => {
  const lists = [
    { id: 'list-1', name: 'Tech', symbols: ['AAPL', 'MSFT', 'NVDA'] },
    { id: 'list-2', name: 'ETF', symbols: ['SPY', 'QQQ'] },
  ];
  const pinnedByList = {
    'list-1': ['NVDA', 'REMOVED'],
    'list-2': ['QQQ'],
  };

  assert.deepEqual(Array.from(getCombinedPinnedSymbols(pinnedByList, lists)), ['NVDA', 'QQQ']);
  assert.deepEqual(Array.from(getEffectivePinnedSymbols(PINNED_LIST_ID, pinnedByList, lists)), [
    'NVDA',
    'REMOVED',
    'QQQ',
  ]);

  const afterUnpin = toggleEffectivePin(pinnedByList, PINNED_LIST_ID, 'NVDA', lists);
  assert.deepEqual(Array.from(getCombinedPinnedSymbols(afterUnpin, lists)), ['QQQ']);
});

test('Period-aware Bloomberg lowest summary and sorting respect 1D and 5Y timeframes', () => {
  const quote = { price: 110, fiftyTwoWeekLow: 50, fiftyTwoWeekHigh: 150, low: 105, high: 115 };
  const candles1D = [
    { timestamp: 1, open: 108, high: 112, low: 100, close: 105, volume: 10 },
    { timestamp: 2, open: 105, high: 114, low: 104, close: 110, volume: 10 },
  ];
  const candles5Y = [
    { timestamp: 1, open: 45, high: 60, low: 40, close: 50, volume: 10 },
    { timestamp: 2, open: 50, high: 160, low: 50, close: 110, volume: 10 },
  ];

  const sum1D = getPeriodRangeSummary(quote, 110, { periodLabel: '1D', candles: candles1D });
  assert.equal(sum1D.low52, 100);
  assert.equal(sum1D.rangeLabel, '1D: 100.0 - 114.0');
  assert.equal(sum1D.pctVsLowLabel, '+10.0% vs L');

  const sum5Y = getPeriodRangeSummary(quote, 110, { periodLabel: '5Y', candles: candles5Y });
  assert.equal(sum5Y.low52, 40);
  assert.equal(sum5Y.rangeLabel, '5Y: 40.0 - 160.0');
  assert.equal(sum5Y.pctVsLowLabel, '+175.0% vs L');

  const sum1Y = getPeriodRangeSummary(quote, 110, { periodLabel: '1Y', candles: candles5Y });
  assert.equal(sum1Y.low52, 50);
  assert.equal(sum1Y.rangeLabel, '52W: 50.0 - 150.0');

  const quotes = {
    AAPL: { price: 110, fiftyTwoWeekLow: 50 },
    MSFT: { price: 110, fiftyTwoWeekLow: 90 },
  };
  const candlesBySymbol1D = {
    AAPL: [{ timestamp: 1, open: 108, high: 110, low: 108, close: 110, volume: 10 }], // +1.85% vs 1D low
    MSFT: [{ timestamp: 1, open: 100, high: 112, low: 100, close: 110, volume: 10 }], // +10.0% vs 1D low
  };
  assert.deepEqual(
    Array.from(
      sortBloombergFavorites(['AAPL', 'MSFT'], [], quotes, 'near52Low', {
        periodLabel: '1D',
        candlesBySymbol: candlesBySymbol1D,
      })
    ),
    ['AAPL', 'MSFT']
  );

  for (const period of ['1D', '5D', '1M', '1Y', '5Y', '10Y']) {
    const meta = getBloombergSortDisplay('near52Low', period);
    assert.equal(meta.label, `▽ % vs ${period} L`);
    assert.equal(meta.shortLabel, `▽${period}L`);
  }
  assert.equal(getBloombergSortDisplay('near52Low').label, '▽ % vs 52W L');
  assert.equal(getBloombergSortDisplay('near52Low').shortLabel, '▽L');
});

test('Chart measure tool computes delta Y, percentage change, and time/interval span', () => {
  assert.equal(formatMeasureDuration(45 * 60_000), '45m');
  assert.equal(formatMeasureDuration(3 * 3_600_000 + 20 * 60_000), '3h 20m');
  assert.equal(formatMeasureDuration(2 * 86_400_000 + 4 * 3_600_000), '2d 4h');

  const candles = [
    { timestamp: 1_700_000_000_000, open: 100, high: 102, low: 99, close: 100, volume: 10 },
    { timestamp: 1_700_000_000_000 + 3_600_000, open: 100, high: 106, low: 100, close: 105, volume: 10 },
    { timestamp: 1_700_000_000_000 + 2 * 3_600_000 + 30 * 60_000, open: 105, high: 120, low: 105, close: 115, volume: 10 },
  ];

  const up = computeChartMeasurement(candles, 0, 2, '$');
  assert.equal(up.isPositive, true);
  assert.equal(up.deltaY, 15);
  assert.equal(up.percentChange, 15);
  assert.equal(up.barsCount, 2);
  assert.equal(up.deltaYLabel, '+$15.00');
  assert.equal(up.percentLabel, '+15.00%');
  assert.equal(up.deltaXLabel, '2h 30m · 2 bars');

  const down = computeChartMeasurement(candles, 2, 0, '$');
  assert.equal(down.isPositive, false);
  assert.equal(down.deltaY, -15);
  assert.equal(down.deltaYLabel, '-$15.00');
  assert.equal(down.barsCount, 2);
});

test('computePeriodChange correlates absolute and percentage change across timeframes and hover', () => {
  const quote = { price: 120, change: -2, changePercent: -1.64 };
  const candles = [
    { timestamp: 1, open: 100, high: 101, low: 99, close: 100, volume: 10 },
    { timestamp: 2, open: 105, high: 112, low: 104, close: 110, volume: 10 },
    { timestamp: 3, open: 110, high: 121, low: 109, close: 120, volume: 10 },
  ];

  // 1D without hover uses daily quote delta
  const res1D = computePeriodChange({ periodLabel: '1D', candles, quote });
  assert.equal(res1D.change, -2);
  assert.equal(res1D.changePercent, -1.64);
  assert.equal(res1D.isPeriodDerived, false);

  // Multi-day period (1M) computes start-of-period to end-of-period delta
  const res1M = computePeriodChange({ periodLabel: '1M', candles, quote });
  assert.equal(res1M.change, 20);
  assert.equal(res1M.changePercent, 20);
  assert.equal(res1M.isPeriodDerived, true);

  // Hovering a point computes delta from start of period to hovered price
  const resHover = computePeriodChange({ periodLabel: '1M', candles, quote, hoverPrice: 110 });
  assert.equal(resHover.change, 10);
  assert.equal(resHover.changePercent, 10);
  assert.equal(resHover.isPeriodDerived, true);

  // Period-aware gainers/losers sort correlates with multi-day period change
  const quotes = {
    AAPL: { price: 120, change: -2, changePercent: -1.64 },
    MSFT: { price: 90, change: 5, changePercent: 5.88 },
  };
  const candlesBySymbol = {
    AAPL: candles, // +20% over 1M
    MSFT: [
      { timestamp: 1, open: 100, high: 100, low: 99, close: 100, volume: 10 },
      { timestamp: 2, open: 95, high: 95, low: 89, close: 90, volume: 10 },
    ], // -10% over 1M
  };
  assert.deepEqual(
    Array.from(
      sortBloombergFavorites(['AAPL', 'MSFT'], [], quotes, 'gainers', {
        periodLabel: '1M',
        candlesBySymbol,
      })
    ),
    ['AAPL', 'MSFT']
  );
  assert.deepEqual(
    Array.from(
      sortBloombergFavorites(['AAPL', 'MSFT'], [], quotes, 'gainers', {
        periodLabel: '1D',
        candlesBySymbol,
      })
    ),
    ['MSFT', 'AAPL']
  );
});
