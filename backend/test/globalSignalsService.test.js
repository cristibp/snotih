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
} = require('../dist/services/globalSignalsService');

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
