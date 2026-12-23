const assert = require('node:assert/strict');
const { test } = require('node:test');
const zlib = require('node:zlib');
const {
  parseCsvLine,
  parseBisPolicyRatesCsv,
  parseBisPolicyRatesColCsv,
  parseBisInflationCsv,
  parseBisInflationColCsv,
  extractFirstZipEntry,
  parseFredCsv,
  computeYoYInflationFromIndex,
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

test('parseBisInflationCsv parses monthly YoY CPI observations and ignores invalid rows', () => {
  const csv = [
    'FREQ,REF_AREA,UNIT_MEASURE,TIME_PERIOD,OBS_VALUE',
    'M,US,771,2026-10,2.6',
    'M,US,771,2026-11,2.7',
    'M,XM,771,2026-11,2.2',
    'M,XX,771,2026-11,5.0',
    'M,RO,771,2026-11,NaN',
  ].join('\n');

  const parsed = parseBisInflationCsv(csv);
  assert.equal(parsed.size, 2);
  assert.equal(parsed.get('US').get('2026-10'), 2.6);
  assert.equal(parsed.get('US').get('2026-11'), 2.7);
  assert.equal(parsed.get('XM').get('2026-11'), 2.2);
  assert.equal(parsed.has('XX'), false);
  assert.equal(parsed.has('RO'), false);
});

test('buildCentralBankYieldsResponse forward-fills holidays, filters 12 months, computes 12m bps change and inflation averages', () => {
  const byBank = new Map([
    [
      'US',
      new Map([
        ['2025-10-10', 4.875],
        ['2026-01-10', 4.625],
        ['2026-09-18', 4.375],
        ['2026-12-15', 4.125],
      ]),
    ],
    [
      'XM',
      new Map([
        ['2025-10-10', 2.25],
        ['2026-01-10', 2.0],
        ['2026-09-18', 2.5],
        // XM lipseste pe 2026-12-15 -> trebuie forward-filled la 2.5
      ]),
    ],
  ]);

  const inflationByBank = new Map([
    [
      'US',
      new Map([
        ['2025-10', 10.0], // mai veche de ultimele 12 observatii -> exclusa
        ['2025-11', 2.0],
        ['2025-12', 2.0],
        ['2026-01', 2.0],
        ['2026-02', 2.0],
        ['2026-03', 3.0],
        ['2026-04', 3.0],
        ['2026-05', 3.0],
        ['2026-06', 3.0],
        ['2026-07', 2.5],
        ['2026-08', 2.5],
        ['2026-09', 2.5],
        ['2026-10', 2.5],
      ]),
    ],
    [
      'XM',
      new Map([
        ['2026-09', 2.0],
        ['2026-10', 2.4],
      ]),
    ],
  ]);

  const refDate = new Date('2026-12-18T12:00:00Z');
  const res = buildCentralBankYieldsResponse(byBank, 12, refDate, inflationByBank);

  assert.equal(res.months, 12);
  // 2025-10-10 este in afara ferestrei de 12 luni (cutoff 2025-12-18)
  assert.equal(res.history[0].date, '2026-01-10');
  assert.equal(res.history.length, 3);

  const lastPoint = res.history[res.history.length - 1];
  assert.equal(lastPoint.date, '2026-12-15');
  assert.equal(lastPoint.rates.US, 4.125);
  assert.equal(lastPoint.rates.XM, 2.5);

  const fed = res.banks.find((b) => b.code === 'US');
  const bce = res.banks.find((b) => b.code === 'XM');
  assert.equal(fed.shortName, 'Fed');
  assert.equal(fed.currentRate, 4.125);
  assert.equal(fed.change12mBps, -50);
  assert.equal(fed.inflationAvg12m, 2.5);
  assert.equal(fed.inflationLastPeriod, '2026-10');

  assert.equal(bce.shortName, 'BCE');
  assert.equal(bce.currentRate, 2.5);
  assert.equal(bce.change12mBps, 50);
  assert.equal(bce.inflationAvg12m, 2.2);
  assert.equal(bce.inflationLastPeriod, '2026-10');

  // Media generala (2.5 + 2.2) / 2 = 2.35
  assert.equal(res.avgInflation12m, 2.35);
  assert.equal(res.inflationLastPeriod, '2026-10');
  assert.equal(res.source, 'BIS');
});

test('parseFredCsv parses observation_date,VALUE and skips missing points', () => {
  const csv = [
    'observation_date,DFEDTARU',
    '2026-12-20,4.25',
    '2026-12-21,.',
    '2026-12-22,4.25',
    '2026-12-23,NaN',
  ].join('\n');

  const parsed = parseFredCsv(csv);
  assert.equal(parsed.size, 2);
  assert.equal(parsed.get('2026-12-20'), 4.25);
  assert.equal(parsed.get('2026-12-22'), 4.25);
});

test('computeYoYInflationFromIndex computes monthly YoY percentage change', () => {
  const indexMap = new Map([
    ['2025-10-01', 100],
    ['2025-11-01', 100],
    ['2026-10-01', 102.5],
    ['2026-11-01', 103.0],
  ]);

  const yoy = computeYoYInflationFromIndex(indexMap);
  assert.equal(yoy.size, 2);
  assert.equal(yoy.get('2026-10'), 2.5);
  assert.equal(yoy.get('2026-11'), 3.0);
});

test('extractFirstZipEntry inflates a deflated single-entry ZIP buffer', () => {
  const payload = Buffer.from('FREQ,REF_AREA\nD,US\n', 'utf-8');
  const deflated = zlib.deflateRawSync(payload);
  const name = Buffer.from('test.csv', 'utf-8');

  const lfh = Buffer.alloc(30 + name.length);
  lfh.writeUInt32LE(0x04034b50, 0);
  lfh.writeUInt16LE(8, 8);
  lfh.writeUInt32LE(deflated.length, 18);
  lfh.writeUInt32LE(payload.length, 22);
  lfh.writeUInt16LE(name.length, 26);
  name.copy(lfh, 30);

  const cd = Buffer.alloc(46 + name.length);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(deflated.length, 20);
  cd.writeUInt32LE(payload.length, 24);
  cd.writeUInt16LE(name.length, 28);
  cd.writeUInt32LE(0, 42);
  name.copy(cd, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(lfh.length + deflated.length, 16);

  const zipBuf = Buffer.concat([lfh, deflated, cd, eocd]);
  const extracted = extractFirstZipEntry(zipBuf);
  assert.equal(extracted.toString('utf-8'), payload.toString('utf-8'));
});

test('parseBisPolicyRatesColCsv and parseBisInflationColCsv parse columnar BIS CSV files', () => {
  const cbCsv = [
    'FREQ,Frequency,REF_AREA,Reference area,TITLE,2025-01-01,2026-12-20,2026-12-21',
    'D,Daily,US,United States,"Title, with comma",4.5,4.125,4.125',
    'D,Daily,RO,Romania,"BNR policy rate",6.5,6.5,6.5',
    'M,Monthly,US,United States,"Monthly ignored",4.5,4.125,4.125',
    'D,Daily,XX,Unknown,"Ignored",1.0,1.0,1.0',
  ].join('\n');

  const cbParsed = parseBisPolicyRatesColCsv(cbCsv, '2026-01-01');
  assert.equal(cbParsed.size, 2);
  assert.equal(cbParsed.get('US').has('2025-01-01'), false);
  assert.equal(cbParsed.get('US').get('2026-12-21'), 4.125);
  assert.equal(cbParsed.get('RO').get('2026-12-21'), 6.5);

  const cpiCsv = [
    'FREQ,REF_AREA,UNIT_MEASURE,2025-01,2026-10,2026-11',
    'M,US,771,2.8,NaN,3.677',
    'M,RO,771,5.0,6.942,6.741',
    'M,RO,628,180,209,210',
    'A,US,771,2.6,,',
  ].join('\n');

  const cpiParsed = parseBisInflationColCsv(cpiCsv, '2026-01');
  assert.equal(cpiParsed.size, 2);
  assert.equal(cpiParsed.get('US').has('2025-01'), false);
  assert.equal(cpiParsed.get('US').has('2026-10'), false);
  assert.equal(cpiParsed.get('US').get('2026-11'), 3.677);
  assert.equal(cpiParsed.get('RO').get('2026-10'), 6.942);
  assert.equal(cpiParsed.get('RO').get('2026-11'), 6.741);
});
