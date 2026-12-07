const assert = require('node:assert/strict');
const { test } = require('node:test');
const axios = require('axios');
const { parseWatchlistCsv, loadWatchlistSymbols } = require('../dist/services/watchlistCsvLoader');
const {
  getQuoteForSymbol,
  getQuotesForSymbols,
  resetQuoteCache,
  searchMarketSymbols,
  resetSearchCache,
} = require('../dist/services/marketQuoteService');
const {
  fetchWatchlistCandles,
  resetHistoryCache,
} = require('../dist/services/marketHistoryService');
const { watchlistConfig } = require('../dist/config/watchlistConfig');
const { resetFundamentalsCache } = require('../dist/services/marketFundamentalsService');

test('parseWatchlistCsv correctly extracts symbols from Yahoo Finance CSV export and plain tickers', () => {
  const sampleCsv = `Symbol,Current Price,Date,Time,Change,Open,High,Low,Volume
# Comment line
EMIM.AS,40.95,2026/11/20,17:36 CET,-2.084999,41.825,41.99,41.025,102630
^VVIX,138.03,2026/11/20,16:15 EST,19.659996,128.39,146.55,118.94,0
aapl,228.50,2026/11/20,16:00 EST,2.50,226.00,229.00,225.50,50000000

// Another comment
LNK=F,8.5,2026/11/20,16:58 EST,0.18,8.955,8.97,8.295,18
DLR
DLR
`;
  const result = parseWatchlistCsv(sampleCsv);
  assert.equal(result.length, 5); // EMIM.AS, ^VVIX, AAPL, LNK=F, DLR (deduplicated)
  assert.equal(result[0].symbol, 'EMIM.AS');
  assert.equal(result[0].category, 'ETF');
  assert.equal(result[1].symbol, '^VVIX');
  assert.equal(result[1].category, 'Index');
  assert.equal(result[2].symbol, 'AAPL');
  assert.equal(result[2].category, 'Stock');
  assert.equal(result[3].symbol, 'LNK=F');
  assert.equal(result[3].category, 'Future');
  assert.equal(result[4].symbol, 'DLR');
});

test('loadWatchlistSymbols loads real watchlist.csv from disk', () => {
  const symbols = loadWatchlistSymbols();
  assert.ok(symbols.length > 50, `Expected > 50 symbols, got ${symbols.length}`);
  const symbolsSet = new Set(symbols.map((s) => s.symbol));
  assert.ok(symbolsSet.has('EMIM.AS'), 'Must contain EMIM.AS');
  assert.ok(symbolsSet.has('VWCE.DE'), 'Must contain VWCE.DE');
  assert.ok(symbolsSet.has('DLR'), 'Must contain plain symbol DLR');
});

test('marketQuoteService caches results in memory', async () => {
  resetQuoteCache();

  // Test caching logic by requesting a real quote or fallback
  const quote1 = await getQuoteForSymbol('AAPL');
  assert.ok(quote1);
  assert.equal(quote1.symbol, 'AAPL');

  // Second call must return from cache
  const quote2 = await getQuoteForSymbol('AAPL');
  assert.equal(quote2.source, 'cached');
  assert.equal(quote2.symbol, 'AAPL');
  assert.equal(quote2.price, quote1.price);
});

test('forceRefresh bypasses memory cache for quotes and history', async () => {
  resetQuoteCache();
  resetHistoryCache();
  resetFundamentalsCache();

  const originalAxiosGet = axios.get;
  let quoteCallCount = 0;
  let historyCallCount = 0;
  let fundamentalsCallCount = 0;

  axios.get = async (url) => {
    if (url.includes('/fundamentals-timeseries/')) {
      fundamentalsCallCount += 1;
      return {
        data: {
          timeseries: {
            result: [{ trailingPeRatio: [{ asOfDate: '2025-01-01', reportedValue: { raw: 25.5 } }] }],
            error: null,
          },
        },
      };
    }
    if (url === 'https://fc.yahoo.com') {
      return { headers: { 'set-cookie': ['A3=testcookie; Path=/'] } };
    }
    if (url.includes('/v1/test/getcrumb')) {
      return { data: 'crumb123' };
    }
    if (url.includes('/v10/finance/quoteSummary/')) {
      return {
        data: {
          quoteSummary: {
            result: [{ summaryDetail: { forwardPE: { raw: 21.4 } } }],
            error: null,
          },
        },
      };
    }
    if (url.includes('range=3mo&interval=1d')) {
      return {
        data: {
          chart: {
            result: [{ indicators: { quote: [{ close: [100, 101, 102] }] } }],
          },
        },
      };
    }
    if (url.includes('range=1d&interval=1d') || url.includes('interval=1d&range=1d')) {
      quoteCallCount += 1;
      const price = quoteCallCount === 1 ? 150 : 152.5;
      return {
        data: {
          chart: {
            result: [
              {
                meta: {
                  regularMarketPrice: price,
                  chartPreviousClose: 148,
                  regularMarketDayHigh: 153,
                  regularMarketDayLow: 149,
                  regularMarketDayOpen: 149.5,
                  regularMarketTime: 1700000000,
                  currency: 'USD',
                  shortName: 'Test Corp',
                },
              },
            ],
          },
        },
      };
    }

    historyCallCount += 1;
    const closePrice = historyCallCount === 1 ? 150 : 152.5;
    return {
      data: {
        chart: {
          result: [
            {
              meta: { currency: 'USD', chartPreviousClose: 148 },
              timestamp: [1700000000, 1700000300],
              indicators: {
                quote: [
                  {
                    open: [149, 150],
                    high: [151, closePrice],
                    low: [148.5, 149.5],
                    close: [150, closePrice],
                    volume: [1000, 1200],
                  },
                ],
              },
            },
          ],
        },
      },
    };
  };

  try {
    const q1 = await getQuoteForSymbol('TEST');
    assert.equal(q1.price, 150);
    assert.equal(q1.source, 'yahoo');
    assert.equal(q1.peRatio, 25.5);
    assert.equal(q1.peRatioAsOf, '2025-01-01');
    assert.equal(q1.forwardPeRatio, 21.4);

    const qCached = await getQuoteForSymbol('TEST');
    assert.equal(qCached.source, 'cached');
    assert.equal(qCached.price, 150);
    assert.equal(qCached.peRatio, 25.5);
    assert.equal(qCached.forwardPeRatio, 21.4);
    assert.equal(quoteCallCount, 1);

    const qForced = await getQuoteForSymbol('TEST', true);
    assert.equal(qForced.source, 'yahoo');
    assert.equal(qForced.price, 152.5);
    assert.equal(quoteCallCount, 2);
    assert.equal(qForced.peRatio, 25.5);
    assert.equal(qForced.forwardPeRatio, 21.4);
    assert.equal(fundamentalsCallCount, 1);

    const h1 = await fetchWatchlistCandles('TEST', '1d', '5m');
    assert.equal(h1.candles[1].close, 150);
    assert.equal(historyCallCount, 1);

    const hCached = await fetchWatchlistCandles('TEST', '1d', '5m');
    assert.equal(hCached.candles[1].close, 150);
    assert.equal(historyCallCount, 1);

    const hForced = await fetchWatchlistCandles('TEST', '1d', '5m', true);
    assert.equal(hForced.candles[1].close, 152.5);
    assert.equal(historyCallCount, 2);
  } finally {
    axios.get = originalAxiosGet;
    resetQuoteCache();
    resetHistoryCache();
    resetFundamentalsCache();
  }
});

test('marketQuoteService fallback to Yahoo works for European tickers (e.g. VWCE.DE)', async () => {
  resetQuoteCache();
  const quote = await getQuoteForSymbol('VWCE.DE');
  assert.ok(quote);
  assert.equal(quote.symbol, 'VWCE.DE');
  assert.ok(quote.price > 0, `Expected price > 0, got ${quote.price}`);
  assert.ok(quote.source === 'yahoo' || quote.source === 'finnhub' || quote.source === 'cached');
});

test('searchMarketSymbols returns deduplicated normalized metadata and caches results', async () => {
  resetSearchCache();
  const originalAxiosGet = axios.get;
  let searchCalls = 0;

  axios.get = async (url) => {
    searchCalls += 1;
    assert.ok(url.includes('/v1/finance/search?q=NVDA'));
    return {
      data: {
        quotes: [
          { symbol: 'nvda', shortname: 'NVIDIA Corp', exchDisp: 'NASDAQ', quoteType: 'EQUITY' },
          { symbol: 'NVDA', shortname: 'Duplicate NVDA', exchDisp: 'NASDAQ', quoteType: 'EQUITY' },
          { symbol: 'NVDL', shortname: 'GraniteShares 2x Long NVDA', exchDisp: 'NASDAQ', quoteType: 'ETF' },
        ],
      },
    };
  };

  try {
    const res1 = await searchMarketSymbols('NVDA');
    assert.equal(res1.length, 2);
    assert.equal(res1[0].symbol, 'NVDA');
    assert.equal(res1[0].name, 'NVIDIA Corp');
    assert.equal(res1[0].category, 'Stock');
    assert.equal(res1[1].symbol, 'NVDL');
    assert.equal(res1[1].category, 'ETF');
    assert.equal(searchCalls, 1);

    const res2 = await searchMarketSymbols('nvda');
    assert.equal(res2.length, 2);
    assert.equal(searchCalls, 1);
  } finally {
    axios.get = originalAxiosGet;
    resetSearchCache();
  }
});

test('Yahoo quote extracts fiftyTwoWeekHigh and fiftyTwoWeekLow without extra requests', async () => {
  resetQuoteCache();
  resetFundamentalsCache();
  const originalAxiosGet = axios.get;
  const originalApiKey = watchlistConfig.finnhubApiKey;
  watchlistConfig.finnhubApiKey = '';
  let chartCalls = 0;

  axios.get = async (url) => {
    if (url.includes('/fundamentals-timeseries/') || url.includes('fc.yahoo.com') || url.includes('/getcrumb') || url.includes('/quoteSummary/')) {
      return { data: { timeseries: { result: [], error: null } } };
    }
    if (url.includes('range=3mo&interval=1d')) {
      return { data: { chart: { result: [{ indicators: { quote: [{ close: [] }] } }] } } };
    }
    chartCalls += 1;
    return {
      data: {
        chart: {
          result: [
            {
              meta: {
                regularMarketPrice: 220,
                chartPreviousClose: 215,
                regularMarketDayHigh: 222,
                regularMarketDayLow: 218,
                regularMarketDayOpen: 219,
                fiftyTwoWeekHigh: 250.5,
                fiftyTwoWeekLow: 160.25,
                currency: 'USD',
              },
            },
          ],
        },
      },
    };
  };

  try {
    const quote = await getQuoteForSymbol('AAPL');
    assert.equal(quote.source, 'yahoo');
    assert.equal(quote.fiftyTwoWeekHigh, 250.5);
    assert.equal(quote.fiftyTwoWeekLow, 160.25);
    assert.equal(chartCalls, 1);
  } finally {
    axios.get = originalAxiosGet;
    watchlistConfig.finnhubApiKey = originalApiKey;
    resetQuoteCache();
    resetFundamentalsCache();
  }
});

test('Finnhub quote populates and caches 52-week range from Yahoo chart metadata and survives outages', async () => {
  resetQuoteCache();
  resetFundamentalsCache();
  const originalAxiosGet = axios.get;
  const originalApiKey = watchlistConfig.finnhubApiKey;
  watchlistConfig.finnhubApiKey = 'test-finnhub-key';
  let chartCalls = 0;

  axios.get = async (url) => {
    if (url.includes('finnhub.io/api/v1/quote')) {
      return { data: { c: 210, d: 2, dp: 0.96, h: 212, l: 207, o: 208, pc: 208, t: 1700000000 } };
    }
    if (url.includes('/fundamentals-timeseries/') || url.includes('fc.yahoo.com') || url.includes('/getcrumb') || url.includes('/quoteSummary/')) {
      return { data: { timeseries: { result: [], error: null } } };
    }
    if (url.includes('range=3mo&interval=1d')) {
      return { data: { chart: { result: [{ indicators: { quote: [{ close: [] }] } }] } } };
    }
    chartCalls += 1;
    if (url.includes('FAIL52W')) {
      throw new Error('Yahoo unavailable');
    }
    return {
      data: {
        chart: {
          result: [
            {
              meta: {
                fiftyTwoWeekHigh: 240,
                fiftyTwoWeekLow: 150,
              },
            },
          ],
        },
      },
    };
  };

  try {
    const q1 = await getQuoteForSymbol('MSFT');
    assert.equal(q1.source, 'finnhub');
    assert.equal(q1.fiftyTwoWeekHigh, 240);
    assert.equal(q1.fiftyTwoWeekLow, 150);
    assert.equal(chartCalls, 1);

    // Force quote refresh reuses cached 52-week range instead of hitting Yahoo again
    const q2 = await getQuoteForSymbol('MSFT', true);
    assert.equal(q2.fiftyTwoWeekHigh, 240);
    assert.equal(q2.fiftyTwoWeekLow, 150);
    assert.equal(chartCalls, 1);

    // Yahoo outage degrades 52-week fields to null without failing the live Finnhub quote
    const qOutage = await getQuoteForSymbol('FAIL52W');
    assert.equal(qOutage.price, 210);
    assert.equal(qOutage.error, undefined);
    assert.equal(qOutage.fiftyTwoWeekHigh, null);
    assert.equal(qOutage.fiftyTwoWeekLow, null);
  } finally {
    axios.get = originalAxiosGet;
    watchlistConfig.finnhubApiKey = originalApiKey;
    resetQuoteCache();
    resetFundamentalsCache();
  }
});

test('getQuoteForSymbol computes and caches 14-day Wilder RSI and degrades cleanly when daily closes are missing', async () => {
  resetQuoteCache();
  resetFundamentalsCache();
  const originalAxiosGet = axios.get;
  const originalApiKey = watchlistConfig.finnhubApiKey;
  watchlistConfig.finnhubApiKey = '';
  let rsiCalls = 0;

  // 20 daily closes alternating slightly down overall to produce an oversold RSI < 40
  const dailyCloses = [
    120, 118, 119, 117, 115, 116, 114, 112, 113, 111,
    109, 110, 108, 106, 107, 105, 103, 104, 102, 100,
  ];

  axios.get = async (url) => {
    if (url.includes('/fundamentals-timeseries/') || url.includes('fc.yahoo.com') || url.includes('/getcrumb') || url.includes('/quoteSummary/')) {
      return { data: { timeseries: { result: [], error: null } } };
    }
    if (url.includes('range=3mo&interval=1d')) {
      rsiCalls += 1;
      if (url.includes('SHORT')) {
        return { data: { chart: { result: [{ indicators: { quote: [{ close: [100, 101, 102] }] } }] } } };
      }
      if (url.includes('FAILRSI')) {
        throw new Error('RSI fetch failed');
      }
      return { data: { chart: { result: [{ indicators: { quote: [{ close: dailyCloses }] } }] } } };
    }
    return {
      data: {
        chart: {
          result: [
            {
              meta: {
                regularMarketPrice: 100,
                chartPreviousClose: 102,
                currency: 'USD',
              },
            },
          ],
        },
      },
    };
  };

  try {
    const q1 = await getQuoteForSymbol('OVERSOLD');
    assert.equal(typeof q1.rsi14, 'number');
    assert.ok(q1.rsi14 > 0 && q1.rsi14 < 40, `Expected RSI < 40, got ${q1.rsi14}`);
    assert.equal(rsiCalls, 1);

    // Forced quote refresh reuses cached RSI-14
    const q2 = await getQuoteForSymbol('OVERSOLD', true);
    assert.equal(q2.rsi14, q1.rsi14);
    assert.equal(rsiCalls, 1);

    // Fewer than 15 closes -> null instead of synthetic 50
    const qShort = await getQuoteForSymbol('SHORT');
    assert.equal(qShort.price, 100);
    assert.equal(qShort.rsi14, null);

    // Yahoo outage -> null without failing quote
    const qFail = await getQuoteForSymbol('FAILRSI');
    assert.equal(qFail.price, 100);
    assert.equal(qFail.error, undefined);
    assert.equal(qFail.rsi14, null);
  } finally {
    axios.get = originalAxiosGet;
    watchlistConfig.finnhubApiKey = originalApiKey;
    resetQuoteCache();
    resetFundamentalsCache();
  }
});

test('fetchWatchlistCandles resolves 5y and 10y ranges to 1wk interval', async () => {
  resetHistoryCache();
  const originalAxiosGet = axios.get;
  const requestedUrls = [];

  axios.get = async (url) => {
    requestedUrls.push(url);
    return {
      data: {
        chart: {
          result: [
            {
              meta: { currency: 'USD', previousClose: 100 },
              timestamp: [1700000000, 1700604800],
              indicators: {
                quote: [
                  {
                    open: [100, 102],
                    high: [103, 105],
                    low: [99, 101],
                    close: [102, 104],
                    volume: [1000, 1200],
                  },
                ],
              },
            },
          ],
        },
      },
    };
  };

  try {
    const h5y = await fetchWatchlistCandles('AAPL', '5y', '1d');
    assert.equal(h5y.range, '5y');
    assert.equal(h5y.interval, '1wk');
    assert.equal(h5y.candles.length, 2);

    const h10y = await fetchWatchlistCandles('AAPL', '10y', '1d');
    assert.equal(h10y.range, '10y');
    assert.equal(h10y.interval, '1wk');
    assert.equal(h10y.candles.length, 2);

    assert.equal(requestedUrls.length, 2);
    assert.ok(requestedUrls[0].includes('range=5y&interval=1wk'));
    assert.ok(requestedUrls[1].includes('range=10y&interval=1wk'));
  } finally {
    axios.get = originalAxiosGet;
    resetHistoryCache();
  }
});
