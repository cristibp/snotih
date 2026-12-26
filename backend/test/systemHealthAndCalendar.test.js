const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const {
  resetSystemHealth,
  recordSourceSuccess,
  recordSourceError,
  recordSchedulerStart,
  recordSchedulerSuccess,
  getNextBucharestRunIso,
  getSystemHealthSnapshot,
} = require('../dist/services/systemHealthService');

const {
  getMacroCalendar,
  formatCalendarDiscordSection,
} = require('../dist/services/macroCalendarService');

describe('systemHealthService', () => {
  beforeEach(() => {
    resetSystemHealth();
  });

  it('tracks data sources, cache age, and errors accurately', () => {
    const t0 = Date.parse('2026-12-26T10:00:00.000Z');
    recordSourceSuccess('yahoo', { cacheAt: t0, cacheTtlMs: 60000, latencyMs: 120 });
    recordSourceError('bis', new Error('BIS timeout'), { degraded: true });

    const snap = getSystemHealthSnapshot(t0 + 15000);
    const yahoo = snap.sources.find((s) => s.id === 'yahoo');
    const bis = snap.sources.find((s) => s.id === 'bis');

    assert.equal(yahoo.status, 'ok');
    assert.equal(yahoo.cacheAgeSeconds, 15);
    assert.equal(yahoo.cacheTtlSeconds, 60);
    assert.equal(yahoo.lastLatencyMs, 120);
    assert.equal(yahoo.hitCount, 1);

    assert.equal(bis.status, 'degraded');
    assert.equal(bis.lastError, 'BIS timeout');
    assert.equal(bis.errorCount, 1);
  });

  it('tracks scheduler runs and computes next Bucharest weekday run', () => {
    recordSchedulerStart('triggers_check');
    recordSchedulerSuccess('triggers_check', {
      durationMs: 450,
      result: '3 verificate, 1 declanșat',
      nextRunAt: '2026-12-26T10:10:00.000Z',
    });

    const snap = getSystemHealthSnapshot(Date.parse('2026-12-26T10:00:00.000Z'));
    const trig = snap.schedulers.find((s) => s.id === 'triggers_check');
    assert.equal(trig.status, 'ok');
    assert.equal(trig.lastDurationMs, 450);
    assert.equal(trig.lastResult, '3 verificate, 1 declanșat');

    // Saturday morning in UTC -> next weekday 13:00 RO must be Monday
    const nextBnr = getNextBucharestRunIso(13, 0, {
      weekdaysOnly: true,
      now: new Date('2026-12-26T09:00:00.000Z'),
    });
    assert.equal(nextBnr.slice(0, 10), '2026-12-28');
  });
});

describe('macroCalendarService', () => {
  it('returns countdowns for CPI, NFP, BNR, ECB, and Fed and formats Discord section', async () => {
    const fixedNow = new Date('2026-12-26T08:00:00.000Z');
    const calendar = await getMacroCalendar([], {
      daysAhead: 45,
      includeCorporate: false,
      now: fixedNow,
    });

    const keys = calendar.countdowns.map((c) => c.key);
    assert.deepEqual(keys, ['cpi', 'nfp', 'bnr', 'ecb', 'fed']);

    // Jan 2027 first Friday is 2027-01-01
    const nfp = calendar.countdowns.find((c) => c.key === 'nfp');
    assert.equal(nfp.date, '2027-01-01');
    assert.equal(nfp.daysUntil, 6);

    const cpi = calendar.countdowns.find((c) => c.key === 'cpi');
    assert.equal(cpi.date, '2027-01-13');

    const section = formatCalendarDiscordSection(calendar);
    assert.ok(section.includes('CPI:'));
    assert.ok(section.includes('NFP:'));
    assert.ok(section.includes('BNR:'));
    assert.ok(section.includes('ECB:'));
    assert.ok(section.includes('Fed:'));
  });
});
