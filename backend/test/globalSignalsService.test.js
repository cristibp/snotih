const assert = require('node:assert/strict');
const test = require('node:test');
const axios = require('axios');

const {
  parseItickQuotePayload,
  fetchItickQuote,
  isItickConfigured,
  resetItickCache,
} = require('../dist/services/itickService');

const {
  evaluateSignalImpact,
  evaluateGlobalSignals,
  formatGlobalSignalsDiscordSection,
  getGlobalMarketSessions,
} = require('../dist/services/globalSignalsService');

const {
  formatNextOpenCountdownRo,
  getExchangeScheduleStatus,
  resetExchangeScheduleCacheForTests,
} = require('../dist/services/exchangeScheduleService');

test('parseItickQuotePayload parses standard iTick indices quote', () => {
  const payload = {
    code: 0,
    msg: null,
    data: {
      s: 'EUSTX50',
      ld: 5120.5,
      o: 5100.0,
      p: 5090.0,
      h: 5130.0,
      l: 5088.0,
      t: 1735000000,
      ch: 30.5,
      chp: 0.5992,
    },
  };

  const quote = parseItickQuotePayload(payload, 'EU:EUSTX50', 'EUR');
  assert.ok(quote);
  assert.equal(quote.symbol, 'EU:EUSTX50');
  assert.equal(quote.price, 5120.5);
  assert.equal(quote.previousClose, 5090.0);
  assert.equal(quote.change, 30.5);
  assert.equal(quote.changePercent, 0.5992);
  assert.equal(quote.source, 'itick');
  assert.equal(quote.currency, 'EUR');
  assert.equal(quote.timestamp, 1735000000 * 1000);
});

test('parseItickQuotePayload computes change when ch/chp are omitted', () => {
  const payload = {
    code: 0,
    data: {
      ld: 20200,
      p: 20000,
    },
  };
  const quote = parseItickQuotePayload(payload, 'DE:GER30', 'EUR');
  assert.ok(quote);
  assert.equal(quote.change, 200);
  assert.equal(quote.changePercent, 1);
});

test('parseItickQuotePayload rejects non-zero code or missing price', () => {
  assert.equal(parseItickQuotePayload({ code: 401, msg: 'unauthorized' }, 'DE:GER30'), null);
  assert.equal(parseItickQuotePayload({ code: 0, data: { ld: 0 } }, 'DE:GER30'), null);
});

test('fetchItickQuote skips HTTP call when ITICK_API_TOKEN is missing', async () => {
  resetItickCache();
  const prevToken = process.env.ITICK_API_TOKEN;
  delete process.env.ITICK_API_TOKEN;

  const originalGet = axios.get;
  let called = false;
  axios.get = async () => {
    called = true;
    throw new Error('Should not be called without token');
  };

  try {
    assert.equal(isItickConfigured(), false);
    const res = await fetchItickQuote({ assetType: 'indices', region: 'EU', code: 'EUSTX50' });
    assert.equal(called, false);
    assert.equal(res.configured, false);
    assert.equal(res.quote, null);
    assert.match(res.error, /ITICK_API_TOKEN/);
  } finally {
    axios.get = originalGet;
    if (prevToken === undefined) delete process.env.ITICK_API_TOKEN;
    else process.env.ITICK_API_TOKEN = prevToken;
  }
});

test('fetchItickQuote sends token header and caches response', async () => {
  resetItickCache();
  const prevToken = process.env.ITICK_API_TOKEN;
  process.env.ITICK_API_TOKEN = 'test-token-123';

  const originalGet = axios.get;
  let calls = 0;
  let seenHeaders = null;
  let seenParams = null;

  axios.get = async (url, config) => {
    calls += 1;
    seenHeaders = config?.headers;
    seenParams = config?.params;
    assert.match(url, /\/indices\/quote$/);
    return {
      data: {
        code: 0,
        data: {
          ld: 5200,
          p: 5150,
          ch: 50,
          chp: 0.97,
          t: Date.now(),
        },
      },
    };
  };

  try {
    const first = await fetchItickQuote({ assetType: 'indices', region: 'EU', code: 'EUSTX50' });
    const second = await fetchItickQuote({ assetType: 'indices', region: 'EU', code: 'EUSTX50' });

    assert.equal(calls, 1);
    assert.equal(seenHeaders.token, 'test-token-123');
    assert.deepEqual(seenParams, { region: 'EU', code: 'EUSTX50' });
    assert.equal(first.configured, true);
    assert.equal(first.quote.source, 'itick');
    assert.equal(second.quote.price, 5200);
  } finally {
    axios.get = originalGet;
    resetItickCache();
    if (prevToken === undefined) delete process.env.ITICK_API_TOKEN;
    else process.env.ITICK_API_TOKEN = prevToken;
  }
});

test('evaluateSignalImpact respects invertedLogic flag', () => {
  const normal = evaluateSignalImpact(1.0, {
    id: 'eu',
    name: 'Euro Stoxx 50',
    symbol: 'EU:EUSTX50',
    category: 'EU_PROXIES',
    tradingHoursRO: '',
    description: '',
    relevanceNote: '',
    invertedLogic: false,
  });
  assert.equal(normal.impact, 'POSITIVE');
  assert.ok(normal.impactScore > 0);

  const inverted = evaluateSignalImpact(1.0, {
    id: 'inv',
    name: 'Test Inverted',
    symbol: '^VIX',
    category: 'EU_PROXIES',
    tradingHoursRO: '',
    description: '',
    relevanceNote: '',
    invertedLogic: true,
  });
  assert.equal(inverted.impact, 'NEGATIVE');
  assert.ok(inverted.impactScore < 0);
});

test('evaluateGlobalSignals exposes itickStatus and weights summing to 1.0', async () => {
  resetItickCache();
  const prevToken = process.env.ITICK_API_TOKEN;
  delete process.env.ITICK_API_TOKEN;

  const originalGet = axios.get;
  axios.get = async (url) => {
    if (String(url).includes('yahoo')) {
      return {
        data: {
          chart: {
            result: [
              {
                meta: {
                  regularMarketPrice: 101,
                  chartPreviousClose: 100,
                  regularMarketDayHigh: 102,
                  regularMarketDayLow: 99,
                  regularMarketTime: Math.floor(Date.now() / 1000),
                  currency: 'EUR',
                },
              },
            ],
          },
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const result = await evaluateGlobalSignals();
    assert.ok(result.euMarketSentiment);
    assert.ok(result.itickStatus);
    assert.equal(result.itickStatus.configured, false);
    assert.equal(result.itickStatus.envVarName, 'ITICK_API_TOKEN');
    assert.equal(result.itickStatus.totalCount, 2);

    const totalWeight = Object.values(result.categoryWeights).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(totalWeight - 1.0) < 1e-6);

    const discord = formatGlobalSignalsDiscordSection(result);
    assert.match(discord, /Proxy-uri Indici Europeni/);
  } finally {
    axios.get = originalGet;
    if (prevToken === undefined) delete process.env.ITICK_API_TOKEN;
    else process.env.ITICK_API_TOKEN = prevToken;
  }
});

test('formatNextOpenCountdownRo formats minutes, hours, and days in Romanian', () => {
  assert.equal(formatNextOpenCountdownRo(45 * 60_000), '45 min');
  assert.equal(formatNextOpenCountdownRo(60 * 60_000), '1 oră');
  assert.equal(formatNextOpenCountdownRo((2 * 60 + 15) * 60_000), '2 ore 15 min');
  assert.equal(formatNextOpenCountdownRo(24 * 60 * 60_000), '1 zi');
  assert.equal(formatNextOpenCountdownRo((26 * 60) * 60_000), '1 zi 2 ore');
  assert.equal(formatNextOpenCountdownRo((53 * 60) * 60_000), '2 zile 5 ore');
});

test('getExchangeScheduleStatus computes next open for weekend, daily pause, and open sessions', () => {
  resetExchangeScheduleCacheForTests();

  // Saturday 2026-12-26 08:40 UTC (10:40 RO) — US & EU & Tokyo & Forex & Globex all closed
  const satMs = Date.parse('2026-12-26T08:40:00Z');
  const usSat = getExchangeScheduleStatus('SPY', satMs, { exchangeHint: 'US' });
  assert.equal(usSat.isOpen, false);
  assert.ok(usSat.nextOpenAt);
  assert.equal(usSat.nextOpenAt, '2026-12-28T14:30:00.000Z'); // Mon 09:30 EST = 14:30 UTC
  assert.ok(usSat.nextOpenInMinutes > 24 * 60);
  assert.match(usSat.nextOpenLabel, /zile/);

  const fxSat = getExchangeScheduleStatus('JPY=X', satMs, { exchangeHint: 'CCY' });
  assert.equal(fxSat.isOpen, false);
  assert.equal(fxSat.nextOpenAt, '2026-12-27T22:00:00.000Z'); // Sun 17:00 EST = 22:00 UTC

  const globexSat = getExchangeScheduleStatus('ES=F', satMs);
  assert.equal(globexSat.isOpen, false);
  assert.equal(globexSat.nextOpenAt, '2026-12-27T23:00:00.000Z'); // Sun 18:00 EST = 23:00 UTC

  // Weekday Globex daily maintenance pause: Tue 2026-12-22 17:15 EST = 22:15 UTC
  const globexPause = getExchangeScheduleStatus('ES=F', Date.parse('2026-12-22T22:15:00Z'));
  assert.equal(globexPause.isOpen, false);
  assert.equal(globexPause.nextOpenAt, '2026-12-22T23:00:00.000Z');
  assert.equal(globexPause.nextOpenLabel, '45 min');

  // Tokyo lunch break: Tue 2026-12-22 12:00 JST = 03:00 UTC
  const tokyoLunch = getExchangeScheduleStatus('^N225', Date.parse('2026-12-22T03:00:00Z'));
  assert.equal(tokyoLunch.isOpen, false);
  assert.equal(tokyoLunch.nextOpenAt, '2026-12-22T03:30:00.000Z'); // 12:30 JST
  assert.equal(tokyoLunch.nextOpenLabel, '30 min');

  // Open session: US Tue 2026-12-22 15:00 UTC (10:00 EST)
  const usOpen = getExchangeScheduleStatus('SPY', Date.parse('2026-12-22T15:00:00Z'), { exchangeHint: 'US' });
  assert.equal(usOpen.isOpen, true);
  assert.equal(usOpen.nextOpenAt, null);
  assert.equal(usOpen.nextOpenLabel, null);
});

test('getGlobalMarketSessions returns all configured regions with schedule info', () => {
  const sessions = getGlobalMarketSessions(Date.parse('2026-12-26T08:40:00Z'));
  assert.equal(sessions.length, 7);
  for (const s of sessions) {
    assert.ok(s.id);
    assert.ok(s.label);
    assert.ok(s.regionFlag);
    assert.equal(typeof s.schedule.isOpen, 'boolean');
    if (!s.schedule.isOpen) {
      assert.ok(s.schedule.nextOpenAt);
      assert.ok(s.schedule.nextOpenLabel);
    }
  }
});
