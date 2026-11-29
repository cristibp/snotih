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
const { get52WeekSummary } = load('src/services/bloomberg52Week.ts');
const { getRsi14Summary } = load('src/services/bloombergRsi.ts');
const {
  isValidBloombergSortMode,
  NEXT_BLOOMBERG_SORT_MODE,
  sortBloombergFavorites,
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
    return { getItem: () => 'stale-token', setItem() {}, removeItem() {} };
  });
  await storage.setItem('token', 'new-token');
  assert.equal(await storage.getItem('token'), 'new-token');
  await storage.removeItem('token');
  blocked = false;
  assert.equal(await storage.getItem('token'), null);
});

test('quota errors fall back to the last write in this tab', async () => {
  const storage = createWebStorage(() => ({
    getItem: () => 'old', setItem() { throw new Error('QuotaExceededError'); }, removeItem() {},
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

test('Bloomberg sort mode validation and cycling cover neutral, gainers, losers, and near52Low', () => {
  for (const mode of ['neutral', 'gainers', 'losers', 'near52Low']) {
    assert.equal(isValidBloombergSortMode(mode), true);
  }
  for (const invalid of ['', 'invalid', 'NEUTRAL', null, undefined, 123]) {
    assert.equal(isValidBloombergSortMode(invalid), false);
  }
  assert.equal(NEXT_BLOOMBERG_SORT_MODE.neutral, 'gainers');
  assert.equal(NEXT_BLOOMBERG_SORT_MODE.gainers, 'losers');
  assert.equal(NEXT_BLOOMBERG_SORT_MODE.losers, 'near52Low');
  assert.equal(NEXT_BLOOMBERG_SORT_MODE.near52Low, 'neutral');

  const quotes = {
    AAPL: { price: 141.3, fiftyTwoWeekLow: 100, changePercent: 2.0 }, // +41.3% vs L
    MSFT: { price: 105.0, fiftyTwoWeekLow: 100, changePercent: -1.0 }, // +5.0% vs L
    NVDA: { price: 99.0, fiftyTwoWeekLow: 100, changePercent: 5.0 }, // -1.0% vs L
    BROKEN: { price: 100, fiftyTwoWeekLow: 90, error: 'Failed' },
    NOLOW: { price: 50 },
  };
  assert.deepEqual(
    Array.from(
      sortBloombergFavorites(['AAPL', 'BROKEN', 'MSFT', 'NOLOW', 'NVDA'], ['AAPL'], quotes, 'near52Low')
    ),
    ['NVDA', 'MSFT', 'AAPL', 'BROKEN', 'NOLOW']
  );
});
