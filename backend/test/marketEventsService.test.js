const assert = require('node:assert/strict');
const { test, beforeEach, afterEach } = require('node:test');
const axios = require('axios');
const { getMarketEvents, resetEventsCache } = require('../dist/services/marketEventsService');

const originalGet = axios.get;

beforeEach(() => {
  resetEventsCache();
});

afterEach(() => {
  axios.get = originalGet;
});

test('getMarketEvents skips indices and forex pairs without network calls', async () => {
  let called = false;
  axios.get = async () => {
    called = true;
    return { data: {} };
  };

  assert.deepEqual(await getMarketEvents('^GSPC'), { symbol: '^GSPC', events: [] });
  assert.deepEqual(await getMarketEvents('EURUSD=X'), { symbol: 'EURUSD=X', events: [] });
  assert.equal(called, false);
});

test('getMarketEvents parses dividend and earnings events and caches the result', async () => {
  let callCount = 0;
  axios.get = async (_url, config) => {
    callCount += 1;
    const eventType = config?.params?.events;
    if (eventType === 'div') {
      return {
        data: {
          chart: {
            result: [
              {
                meta: { currency: 'USD' },
                events: {
                  dividends: {
                    '1730989800': { amount: 0.25, date: 1730989800 },
                  },
                },
              },
            ],
          },
        },
      };
    }
    if (eventType === 'earnings') {
      return {
        data: {
          chart: {
            result: [
              {
                events: {
                  earnings: {
                    '1730404800': { date: 1730404800, epsActual: 1.64 },
                  },
                },
              },
            ],
          },
        },
      };
    }
    return { data: {} };
  };

  const first = await getMarketEvents(' aapl ');
  assert.equal(first.symbol, 'AAPL');
  assert.equal(first.events.length, 2);

  const divEvent = first.events.find((e) => e.type === 'dividend');
  assert.ok(divEvent);
  assert.equal(divEvent.date, '2024-11-07');
  assert.equal(divEvent.amount, 0.25);
  assert.equal(divEvent.currency, 'USD');
  assert.equal(divEvent.label, 'Div $0.25');

  const earnEvent = first.events.find((e) => e.type === 'earnings');
  assert.ok(earnEvent);
  assert.equal(earnEvent.date, '2024-10-31');
  assert.equal(earnEvent.label, 'Earnings EPS $1.64');

  const countAfterFirst = callCount;
  const second = await getMarketEvents('AAPL');
  assert.equal(second.events.length, 2);
  assert.equal(callCount, countAfterFirst);
});
