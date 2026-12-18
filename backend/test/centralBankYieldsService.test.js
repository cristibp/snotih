const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  parseCsvLine,
  parseBisPolicyRatesCsv,
  buildCentralBankYieldsResponse,
} = require('../dist/services/centralBankYieldsService');

test('parseCsvLine handles quoted fields with embedded commas', () => {
  const line = 'D,US,368,,"Quote with, comma",4,Fed,"Another, quote",2026-12-15,4.125,A,F,';
  const cols = parseCsvLine(line);
  assert.equal(cols[1], 'US');
  assert.equal(cols[4], 'Quote with, comma');
  assert.equal(cols[7], 'Another, quote');
  assert.equal(cols[8], '2026-12-15');
  assert.equal(cols[9], '4.125');
});

test('parseBisPolicyRatesCsv parses multiple central banks and filters invalid rows', () => {
  const csv = [
    'FREQ,REF_AREA,SUPP_INFO_BREAKS,TIME_PERIOD,OBS_VALUE',
    'D,US,"Some, note",2026-03-18,4.625',
    'D,XM,"ECB, note",2026-03-18,2.25',
    'D,GB,"BoE",2026-03-18,4.5',
    'D,XX,"Unknown",2026-03-18,1.0',
    'D,US,"Missing val",2026-03-19,NaN',
  ].join('\n');

  const parsed = parseBisPolicyRatesCsv(csv);
  assert.equal(parsed.size, 3);
  assert.equal(parsed.get('US').get('2026-03-18'), 4.625);
  assert.equal(parsed.get('XM').get('2026-03-18'), 2.25);
  assert.equal(parsed.get('GB').get('2026-03-18'), 4.5);
  assert.equal(parsed.has('XX'), false);
  assert.equal(parsed.get('US').has('2026-03-19'), false);
});

test('buildCentralBankYieldsResponse forward-fills holidays, filters 9 months, and computes 9m bps change', () => {
  const byBank = new Map([
    [
      'US',
      new Map([
        ['2026-01-10', 4.625],
        ['2026-03-20', 4.625],
        ['2026-09-18', 4.375],
        ['2026-12-15', 4.125],
      ]),
    ],
    [
      'XM',
      new Map([
        ['2026-01-10', 2.0],
        ['2026-03-20', 2.0],
        ['2026-09-18', 2.5],
        // XM lipseste pe 2026-12-15 -> trebuie forward-filled la 2.5
      ]),
    ],
  ]);

  const refDate = new Date('2026-12-18T12:00:00Z');
  const res = buildCentralBankYieldsResponse(byBank, 9, refDate);

  assert.equal(res.months, 9);
  // 2026-01-10 este in afara ferestrei de 9 luni (cutoff 2026-03-18)
  assert.equal(res.history[0].date, '2026-03-20');
  assert.equal(res.history.length, 3);

  const lastPoint = res.history[res.history.length - 1];
  assert.equal(lastPoint.date, '2026-12-15');
  assert.equal(lastPoint.rates.US, 4.125);
  assert.equal(lastPoint.rates.XM, 2.5);

  const fed = res.banks.find((b) => b.code === 'US');
  const bce = res.banks.find((b) => b.code === 'XM');
  assert.equal(fed.shortName, 'Fed');
  assert.equal(fed.currentRate, 4.125);
  assert.equal(fed.change9mBps, -50);

  assert.equal(bce.shortName, 'BCE');
  assert.equal(bce.currentRate, 2.5);
  assert.equal(bce.change9mBps, 50);
});
