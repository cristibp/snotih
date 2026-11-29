const assert = require('node:assert/strict');
const { test, beforeEach, afterEach } = require('node:test');
const axios = require('axios');
const {
  scoreFcfYield,
  scoreRoic,
  scoreBalanceSheetSafety,
  scoreLongTermTrend,
  scoreEntryMomentum,
  computeTtmFromFacts,
  extractSplitAdjustedShareCount,
  buildCompositeScoreResult,
  getCompositeScore,
  resetCompositeScoreCache,
} = require('../dist/services/compositeScoreService');

const originalGet = axios.get;
const originalNow = Date.now;

beforeEach(() => {
  resetCompositeScoreCache();
});

afterEach(() => {
  axios.get = originalGet;
  Date.now = originalNow;
});

function makeDailyCloses(count, startPrice, endPrice, lastOscillation = 0) {
  const closes = [];
  for (let i = 0; i < count; i++) {
    const t = count > 1 ? i / (count - 1) : 1;
    let p = startPrice + (endPrice - startPrice) * t;
    if (i === count - 1 && lastOscillation !== 0) {
      p += lastOscillation;
    }
    closes.push(Number(p.toFixed(2)));
  }
  return closes;
}

test('sub-score linear scales and RSI pullback curve match boundaries and clamp cleanly', () => {
  assert.equal(scoreFcfYield(-2), 0);
  assert.equal(scoreFcfYield(0), 0);
  assert.equal(scoreFcfYield(4), 50);
  assert.equal(scoreFcfYield(8), 100);
  assert.equal(scoreFcfYield(15), 100);

  assert.equal(scoreRoic(0), 0);
  assert.equal(scoreRoic(5), 0);
  assert.equal(scoreRoic(15), 50);
  assert.equal(scoreRoic(25), 100);
  assert.equal(scoreRoic(40), 100);

  assert.equal(scoreBalanceSheetSafety(-1.5), 100);
  assert.equal(scoreBalanceSheetSafety(0), 100);
  assert.equal(scoreBalanceSheetSafety(2.5), 50);
  assert.equal(scoreBalanceSheetSafety(5.0), 0);
  assert.equal(scoreBalanceSheetSafety(8.0), 0);

  assert.equal(scoreLongTermTrend(-25), 0);
  assert.equal(scoreLongTermTrend(-15), 0);
  assert.equal(scoreLongTermTrend(-2.5), 50);
  assert.equal(scoreLongTermTrend(0), 60);
  assert.equal(scoreLongTermTrend(10), 100);
  assert.equal(scoreLongTermTrend(22), 100);

  assert.equal(scoreEntryMomentum(18), 40);
  assert.equal(scoreEntryMomentum(25), 40);
  assert.equal(scoreEntryMomentum(30), 70);
  assert.equal(scoreEntryMomentum(35), 100);
  assert.equal(scoreEntryMomentum(41), 100);
  assert.equal(scoreEntryMomentum(45), 100);
  assert.equal(scoreEntryMomentum(57.5), 60);
  assert.equal(scoreEntryMomentum(70), 20);
  assert.equal(scoreEntryMomentum(85), 20);
});

test('computeTtmFromFacts computes Latest Annual + Current YTD - Prior YTD and deduplicates restatements', () => {
  const items = [
    // FY 2024 annual
    { start: '2024-01-01', end: '2024-12-31', val: 1000, form: '10-K', filed: '2025-02-10' },
    // Restated FY 2024 annual in newer filing
    { start: '2024-01-01', end: '2024-12-31', val: 1050, form: '10-K/A', filed: '2025-03-01' },
    // Prior year Q2 YTD (6 months)
    { start: '2024-01-01', end: '2024-06-30', val: 450, form: '10-Q', filed: '2024-08-01' },
    // Standalone Q2 2025 (should NOT be mistaken for YTD)
    { start: '2025-04-01', end: '2025-06-30', val: 310, form: '10-Q', filed: '2025-08-01' },
    // Current year Q2 YTD (6 months)
    { start: '2025-01-01', end: '2025-06-30', val: 600, form: '10-Q', filed: '2025-08-01' },
  ];

  const ttm = computeTtmFromFacts(items);
  assert.ok(ttm);
  // 1050 + 600 - 450 = 1200
  assert.equal(ttm.value, 1200);
  assert.equal(ttm.asOfEnd, '2025-06-30');
  assert.equal(ttm.method, 'ytd_adjusted');
});

test('extractSplitAdjustedShareCount applies only post-filing stock splits', () => {
  const facts = {
    facts: {
      'us-gaap': {
        WeightedAverageNumberOfDilutedSharesOutstanding: {
          units: {
            shares: [
              { start: '2024-01-01', end: '2024-03-31', val: 100000000, form: '10-Q', filed: '2024-05-01' },
            ],
          },
        },
      },
    },
  };

  const splits = [
    // Split BEFORE filing date -> already reflected in filing, should NOT multiply
    { dateMs: Date.parse('2023-06-01T00:00:00Z'), dateStr: '2023-06-01', numerator: 4, denominator: 1, ratio: 4 },
    // Split AFTER filing date -> 10-for-1 split must multiply shares by 10
    { dateMs: Date.parse('2024-06-10T00:00:00Z'), dateStr: '2024-06-10', numerator: 10, denominator: 1, ratio: 10 },
  ];

  const res = extractSplitAdjustedShareCount(facts, splits);
  assert.ok(res);
  assert.equal(res.rawShares, 100000000);
  assert.equal(res.multiplier, 10);
  assert.equal(res.adjustedShares, 1000000000);
});

test('buildCompositeScoreResult triggers Gate Failed when TTM FCF <= 0 or Interest Coverage <= 3x while retaining numbers', () => {
  const closes = makeDailyCloses(220, 100, 100);
  const market = {
    symbol: 'TEST',
    companyName: 'Test Corp',
    currency: 'USD',
    price: 100,
    closes,
    splits: [],
  };

  const secData = {
    cik: '0000123456',
    submissions: { sic: '3571', sicDescription: 'ELECTRONIC COMPUTERS', name: 'Test Corp' },
    facts: {
      facts: {
        'us-gaap': {
          NetCashProvidedByUsedInOperatingActivities: {
            units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 50000000, form: '10-K', filed: '2026-02-01' }] },
          },
          PaymentsToAcquirePropertyPlantAndEquipment: {
            units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 70000000, form: '10-K', filed: '2026-02-01' }] },
          },
          WeightedAverageNumberOfDilutedSharesOutstanding: {
            units: { shares: [{ start: '2025-01-01', end: '2025-12-31', val: 10000000, form: '10-K', filed: '2026-02-01' }] },
          },
          OperatingIncomeLoss: {
            units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 25000000, form: '10-K', filed: '2026-02-01' }] },
          },
          InterestExpense: {
            units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 10000000, form: '10-K', filed: '2026-02-01' }] },
          },
          StockholdersEquity: {
            units: { USD: [{ end: '2025-12-31', val: 200000000, form: '10-K', filed: '2026-02-01' }] },
          },
          LongTermDebtNoncurrent: {
            units: { USD: [{ end: '2025-12-31', val: 100000000, form: '10-K', filed: '2026-02-01' }] },
          },
          CashAndCashEquivalentsAtCarryingValue: {
            units: { USD: [{ end: '2025-12-31', val: 40000000, form: '10-K', filed: '2026-02-01' }] },
          },
        },
      },
    },
  };

  const result = buildCompositeScoreResult({ symbol: 'TEST', market, secData });
  assert.equal(result.gate.status, 'FAILED');
  assert.equal(result.gate.passed, false);
  assert.ok(result.gate.reasons.includes('TTM FCF ≤ 0'));
  assert.ok(result.gate.reasons.some((r) => r.includes('Interest Coverage 2.5x ≤ 3.0x')));
  assert.equal(typeof result.compositeScore, 'number');
  // Underlying factors are still computed and displayed
  const fcfFactor = result.factors.find((f) => f.key === 'fcfYield');
  assert.equal(fcfFactor.rawDisplay, '-2.0%');
  assert.equal(fcfFactor.subScore, 0);
});

test('Financial / REIT tickers mark ROIC and Balance Sheet Safety as N/A and re-normalize weights', () => {
  const closes = makeDailyCloses(220, 100, 110);
  const market = {
    symbol: 'PLD',
    companyName: 'Prologis Inc',
    currency: 'USD',
    price: 110,
    closes,
    splits: [],
  };
  const secData = {
    cik: '0001045609',
    submissions: { sic: '6798', sicDescription: 'REAL ESTATE INVESTMENT TRUSTS', name: 'Prologis, Inc.' },
    facts: {
      facts: {
        'us-gaap': {
          NetCashProvidedByUsedInOperatingActivities: {
            units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 500000000, form: '10-K', filed: '2026-02-01' }] },
          },
          PaymentsToAcquirePropertyPlantAndEquipment: {
            units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 100000000, form: '10-K', filed: '2026-02-01' }] },
          },
          WeightedAverageNumberOfDilutedSharesOutstanding: {
            units: { shares: [{ start: '2025-01-01', end: '2025-12-31', val: 90000000, form: '10-K', filed: '2026-02-01' }] },
          },
          OperatingIncomeLoss: {
            units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 400000000, form: '10-K', filed: '2026-02-01' }] },
          },
          InterestExpense: {
            units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 50000000, form: '10-K', filed: '2026-02-01' }] },
          },
        },
      },
    },
  };

  const result = buildCompositeScoreResult({ symbol: 'PLD', market, secData });
  assert.equal(result.isFinancialOrReit, true);

  const roic = result.factors.find((f) => f.key === 'roic');
  const safety = result.factors.find((f) => f.key === 'balanceSheetSafety');
  const fcf = result.factors.find((f) => f.key === 'fcfYield');
  const trend = result.factors.find((f) => f.key === 'longTermTrend');
  const momentum = result.factors.find((f) => f.key === 'entryMomentum');

  assert.equal(roic.available, false);
  assert.equal(roic.rawDisplay, 'N/A');
  assert.equal(safety.available, false);
  assert.equal(safety.rawDisplay, 'N/A');

  assert.equal(fcf.available, true);
  assert.equal(trend.available, true);
  assert.equal(momentum.available, true);

  // Remaining base weights = 0.25 + 0.25 + 0.15 = 0.65 -> effective weights sum to 1.0
  const weightSum = result.factors.reduce((sum, f) => sum + f.effectiveWeight, 0);
  assert.ok(Math.abs(weightSum - 1) < 0.002);
});

test('non-US tickers without SEC filings fall back gracefully to technical factors', () => {
  const closes = makeDailyCloses(220, 80, 100);
  const market = {
    symbol: 'VWCE.DE',
    companyName: 'Vanguard FTSE All-World',
    currency: 'EUR',
    instrumentType: 'ETF',
    price: 100,
    closes,
    splits: [],
  };

  const result = buildCompositeScoreResult({ symbol: 'VWCE.DE', market, secData: null });
  assert.equal(result.hasSecFilings, false);
  assert.equal(result.gate.status, 'NOT_APPLICABLE');
  assert.equal(result.factors.find((f) => f.key === 'fcfYield').rawDisplay, 'N/A');
  assert.equal(result.factors.find((f) => f.key === 'roic').rawDisplay, 'N/A');
  assert.equal(result.factors.find((f) => f.key === 'balanceSheetSafety').rawDisplay, 'N/A');
  assert.equal(result.factors.find((f) => f.key === 'longTermTrend').available, true);
  assert.equal(result.factors.find((f) => f.key === 'entryMomentum').available, true);
  assert.ok(typeof result.compositeScore === 'number' && result.compositeScore >= 0 && result.compositeScore <= 100);
});

test('getCompositeScore caches results and bypasses cache when forceRefresh=true', async () => {
  const closes = makeDailyCloses(220, 100, 112);
  let yahooCalls = 0;
  let secFactCalls = 0;

  axios.get = async (url) => {
    if (url.includes('query1.finance.yahoo.com/v8/finance/chart/')) {
      yahooCalls += 1;
      return {
        data: {
          chart: {
            result: [{
              meta: { shortName: 'Apple Inc.', currency: 'USD', regularMarketPrice: 112 + (yahooCalls - 1) },
              indicators: { quote: [{ close: closes }] },
              events: { splits: {} },
            }],
          },
        },
      };
    }
    if (url.includes('company_tickers.json')) {
      return {
        data: { '0': { cik_str: 320193, ticker: 'AAPL', title: 'Apple Inc.' } },
      };
    }
    if (url.includes('companyfacts/CIK0000320193.json')) {
      secFactCalls += 1;
      return {
        data: {
          cik: 320193,
          entityName: 'Apple Inc.',
          facts: {
            'us-gaap': {
              NetCashProvidedByUsedInOperatingActivities: {
                units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 110000000000, form: '10-K', filed: '2026-02-01' }] },
              },
              PaymentsToAcquirePropertyPlantAndEquipment: {
                units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 10000000000, form: '10-K', filed: '2026-02-01' }] },
              },
              WeightedAverageNumberOfDilutedSharesOutstanding: {
                units: { shares: [{ start: '2025-01-01', end: '2025-12-31', val: 15000000000, form: '10-K', filed: '2026-02-01' }] },
              },
              OperatingIncomeLoss: {
                units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 120000000000, form: '10-K', filed: '2026-02-01' }] },
              },
              InterestExpense: {
                units: { USD: [{ start: '2025-01-01', end: '2025-12-31', val: 3000000000, form: '10-K', filed: '2026-02-01' }] },
              },
              StockholdersEquity: {
                units: { USD: [{ end: '2025-12-31', val: 60000000000, form: '10-K', filed: '2026-02-01' }] },
              },
              LongTermDebtNoncurrent: {
                units: { USD: [{ end: '2025-12-31', val: 90000000000, form: '10-K', filed: '2026-02-01' }] },
              },
              CashAndCashEquivalentsAtCarryingValue: {
                units: { USD: [{ end: '2025-12-31', val: 65000000000, form: '10-K', filed: '2026-02-01' }] },
              },
            },
          },
        },
      };
    }
    if (url.includes('submissions/CIK0000320193.json')) {
      return {
        data: { cik: '0000320193', name: 'Apple Inc.', sic: '3571', sicDescription: 'ELECTRONIC COMPUTERS' },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const first = await getCompositeScore('AAPL');
  assert.equal(first.cached, false);
  assert.equal(first.price, 112);
  assert.equal(first.gate.status, 'PASSED');
  assert.equal(yahooCalls, 1);
  assert.equal(secFactCalls, 1);

  const second = await getCompositeScore('aapl');
  assert.equal(second.cached, true);
  assert.equal(yahooCalls, 1);
  assert.equal(secFactCalls, 1);

  const refreshed = await getCompositeScore('AAPL', true);
  assert.equal(refreshed.cached, false);
  assert.equal(refreshed.price, 113);
  assert.equal(yahooCalls, 2);
  assert.equal(secFactCalls, 2);
});
