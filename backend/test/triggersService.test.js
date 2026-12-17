const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { triggersConfig } = require('../dist/config/triggersConfig');
const {
  computeEffectiveTarget,
  createTrigger,
  deleteTrigger,
  getAllTriggers,
  getTriggersConfigInfo,
  setLocalTriggersFileForTests,
  updateTrigger,
  updateTriggersDefaultRearmInterval,
} = require('../dist/services/githubTriggersService');
const {
  getExchangeScheduleCacheStats,
  getExchangeScheduleStatus,
  isSymbolExchangeOpen,
  resetExchangeScheduleCacheForTests,
  resolveSymbolExchange,
} = require('../dist/services/exchangeScheduleService');
const {
  checkAllTriggers,
  clearTriggerNotificationsForTests,
  evaluateTriggerRule,
  getRecentTriggerNotifications,
  processDueAutoRearms,
  stopTriggersScheduler,
} = require('../dist/services/triggerCheckService');

function makeTempTriggersPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snotih-triggers-test-'));
  return path.join(dir, 'triggers.json');
}

test('computeEffectiveTarget calculates absolute and percentage thresholds', () => {
  assert.equal(computeEffectiveTarget('absolute', 'below', 180.5), 180.5);
  assert.equal(computeEffectiveTarget('percentage', 'below', 5, 200), 190);
  assert.equal(computeEffectiveTarget('percentage', 'above', 10, 200), 220);
  assert.equal(computeEffectiveTarget('percentage', 'below', 5, null), null);
});

test('evaluateTriggerRule handles price & RSI in absolute and percentage modes', () => {
  const priceBelow = {
    metric: 'price',
    valueMode: 'absolute',
    condition: 'below',
    targetValue: 180,
    effectiveTarget: 180,
  };
  assert.equal(evaluateTriggerRule(priceBelow, 179.5).triggered, true);
  assert.equal(evaluateTriggerRule(priceBelow, 181).triggered, false);

  const rsiAbove = {
    metric: 'rsi',
    valueMode: 'absolute',
    condition: 'above',
    targetValue: 70,
    effectiveTarget: 70,
  };
  assert.equal(evaluateTriggerRule(rsiAbove, 72.1).triggered, true);
  assert.equal(evaluateTriggerRule(rsiAbove, 65).triggered, false);

  const pctDrop = {
    metric: 'price',
    valueMode: 'percentage',
    condition: 'below',
    targetValue: 10,
    referenceValue: 100,
    effectiveTarget: 90,
  };
  assert.equal(evaluateTriggerRule(pctDrop, 89.9).triggered, true);
  assert.equal(evaluateTriggerRule(pctDrop, 92).triggered, false);
});

test('CRUD and checkAllTriggers persist triggers, default sendToDiscord=true, and emit notifications', async () => {
  const tempFile = makeTempTriggersPath();
  setLocalTriggersFileForTests(tempFile);
  clearTriggerNotificationsForTests();

  const created = await createTrigger({
    symbol: 'AAPL',
    name: 'Apple Inc.',
    currency: 'USD',
    metric: 'price',
    valueMode: 'percentage',
    condition: 'below',
    targetValue: 5,
    referenceValue: 200,
  });

  assert.equal(created.symbol, 'AAPL');
  assert.equal(created.sendToDiscord, true);
  assert.equal(created.enabled, true);
  assert.equal(created.effectiveTarget, 190);

  const all = await getAllTriggers(true);
  assert.ok(all.some((t) => t.id === created.id));

  const sentDiscordCalls = [];
  // Monday 2026-12-14 15:00 UTC = 10:00 EST (US market open)
  const usOpenMs = Date.UTC(2026, 11, 14, 15, 0, 0);
  const summary = await checkAllTriggers({
    nowMs: usOpenMs,
    quoteFetcher: async () => ({
      AAPL: {
        symbol: 'AAPL',
        name: 'Apple Inc.',
        price: 188,
        currency: 'USD',
        change: -12,
        changePercent: -6,
        rsi14: 34,
        lastUpdated: new Date().toISOString(),
        cached: false,
      },
    }),
    discordSender: async (webhookUrl, notifications) => {
      sentDiscordCalls.push({ webhookUrl, notifications });
      return { success: true };
    },
  });

  assert.equal(sentDiscordCalls.length, 1);
  assert.equal(sentDiscordCalls[0].webhookUrl, triggersConfig.discordWebhookUrl);
  assert.equal(
    triggersConfig.discordWebhookUrl,
    'https://discord.com/api/webhooks/1580529019126816768/WfwEOlxEhP58AdOy1JXNc2pxj1AaXZIFUQawv0BwaKnVYk1lZstuUIF4L7XFqVQpbKYp'
  );
  assert.equal(triggersConfig.checkIntervalMs, 10 * 60 * 1000);
  assert.equal(summary.discordNotifiedCount, 1);

  assert.ok(summary.totalTriggered >= 1);
  const aaplNotif = summary.notifications.find((n) => n.triggerId === created.id);
  assert.ok(aaplNotif);
  assert.equal(aaplNotif.actualValue, 188);

  const recent = getRecentTriggerNotifications();
  assert.ok(recent.some((n) => n.triggerId === created.id));

  // Re-arm and toggle Discord off
  const rearmed = await updateTrigger(created.id, {
    enabled: true,
    resetTriggered: true,
    sendToDiscord: false,
  });
  assert.equal(rearmed.enabled, true);
  assert.equal(rearmed.triggeredAt, null);
  assert.equal(rearmed.sendToDiscord, false);

  await deleteTrigger(created.id);
  const afterDelete = await getAllTriggers(true);
  assert.equal(afterDelete.some((t) => t.id === created.id), false);
});

test('auto-rearm defaults to 5 minutes (300s), supports 30s, and rearms due triggers automatically', async () => {
  const tempFile = makeTempTriggersPath();
  setLocalTriggersFileForTests(tempFile);
  clearTriggerNotificationsForTests();

  assert.equal(triggersConfig.defaultRearmIntervalSeconds, 300);
  assert.deepEqual([...triggersConfig.rearmIntervalPresetsSeconds], [30, 300, 900, 1800, 3600, 10800]);

  const defaultAutoTrigger = await createTrigger({
    symbol: 'MSFT',
    metric: 'price',
    valueMode: 'absolute',
    condition: 'below',
    targetValue: 400,
    autoRearm: true,
  });
  assert.equal(defaultAutoTrigger.autoRearm, true);
  assert.equal(defaultAutoTrigger.rearmIntervalSeconds, 300);
  assert.equal(defaultAutoTrigger.rearmAt, null);

  const fastAutoTrigger = await createTrigger({
    symbol: 'NVDA',
    metric: 'price',
    valueMode: 'absolute',
    condition: 'above',
    targetValue: 100,
    autoRearm: true,
    rearmIntervalSeconds: 30,
  });
  assert.equal(fastAutoTrigger.autoRearm, true);
  assert.equal(fastAutoTrigger.rearmIntervalSeconds, 30);

  const manualTrigger = await createTrigger({
    symbol: 'TSLA',
    metric: 'price',
    valueMode: 'absolute',
    condition: 'below',
    targetValue: 250,
    autoRearm: false,
  });
  assert.equal(manualTrigger.autoRearm, false);

  // Monday 2026-12-14 15:00 UTC = 10:00 EST (US market open)
  const t0 = Date.UTC(2026, 11, 14, 15, 0, 0);
  const summary = await checkAllTriggers({
    nowMs: t0,
    quoteFetcher: async () => ({
      MSFT: { symbol: 'MSFT', price: 390, currency: 'USD', change: -5, changePercent: -1, rsi14: 45 },
      NVDA: { symbol: 'NVDA', price: 110, currency: 'USD', change: 5, changePercent: 4, rsi14: 60 },
      TSLA: { symbol: 'TSLA', price: 240, currency: 'USD', change: -10, changePercent: -4, rsi14: 35 },
    }),
    discordSender: async () => ({ success: true }),
  });

  const msftNotif = summary.notifications.find((n) => n.triggerId === defaultAutoTrigger.id);
  const nvdaNotif = summary.notifications.find((n) => n.triggerId === fastAutoTrigger.id);
  const tslaNotif = summary.notifications.find((n) => n.triggerId === manualTrigger.id);

  assert.equal(msftNotif.autoRearm, true);
  assert.equal(msftNotif.rearmIntervalSeconds, 300);
  assert.equal(msftNotif.rearmAt, new Date(t0 + 300_000).toISOString());

  assert.equal(nvdaNotif.autoRearm, true);
  assert.equal(nvdaNotif.rearmIntervalSeconds, 30);
  assert.equal(nvdaNotif.rearmAt, new Date(t0 + 30_000).toISOString());

  assert.equal(tslaNotif.autoRearm, false);
  assert.equal(tslaNotif.rearmAt, null);

  // At t0 + 29s: nothing rearms yet
  const at29s = await processDueAutoRearms({ nowMs: t0 + 29_000 });
  assert.equal(at29s.length, 0);

  // At t0 + 30s: NVDA (30s) rearms, MSFT (300s) and TSLA (manual) stay disabled
  const at30s = await processDueAutoRearms({ nowMs: t0 + 30_000 });
  assert.equal(at30s.length, 1);
  assert.equal(at30s[0].id, fastAutoTrigger.id);
  assert.equal(at30s[0].enabled, true);
  assert.equal(at30s[0].triggeredAt, null);
  assert.equal(at30s[0].rearmAt, null);

  // At t0 + 300s (5 min): MSFT rearms, TSLA stays disabled
  const at300s = await processDueAutoRearms({ nowMs: t0 + 300_000 });
  assert.equal(at300s.length, 1);
  assert.equal(at300s[0].id, defaultAutoTrigger.id);
  assert.equal(at300s[0].enabled, true);

  const allAfter = await getAllTriggers(true);
  const tslaAfter = allAfter.find((t) => t.id === manualTrigger.id);
  assert.equal(tslaAfter.enabled, false);

  // Persisting updated default rearm interval in triggers.json
  const updatedCfg = await updateTriggersDefaultRearmInterval(120);
  assert.equal(updatedCfg.defaultRearmIntervalSeconds, 120);
  const readCfg = await getTriggersConfigInfo(true);
  assert.equal(readCfg.defaultRearmIntervalSeconds, 120);

  stopTriggersScheduler();
});

test('exchangeScheduleService resolves regional schedules and enforces market hours with DST', () => {
  // Winter Monday 2026-12-14:
  // 09:30 UTC -> 10:30 CET (EU open), 09:30 GMT (UK open), 04:30 EST (US closed)
  const euMorningUtc = Date.UTC(2026, 11, 14, 9, 30, 0);
  assert.equal(isSymbolExchangeOpen('VWCE.DE', euMorningUtc), true);
  assert.equal(isSymbolExchangeOpen('EMIM.AS', euMorningUtc), true);
  assert.equal(isSymbolExchangeOpen('MEUD.PA', euMorningUtc), true);
  assert.equal(isSymbolExchangeOpen('G.MI', euMorningUtc), true);
  assert.equal(isSymbolExchangeOpen('CSNDXM.XD', euMorningUtc), true);
  assert.equal(isSymbolExchangeOpen('LSEG.L', euMorningUtc), true);
  assert.equal(isSymbolExchangeOpen('^GDAXI', euMorningUtc), true);
  assert.equal(isSymbolExchangeOpen('AAPL', euMorningUtc), false);
  assert.equal(isSymbolExchangeOpen('BRK-B', euMorningUtc), false);
  assert.equal(isSymbolExchangeOpen('BTC-USD', euMorningUtc), true);
  assert.equal(isSymbolExchangeOpen('EURUSD=X', euMorningUtc), true);
  assert.equal(isSymbolExchangeOpen('ES=F', euMorningUtc), true);

  // 15:00 UTC -> 16:00 CET (EU open), 10:00 EST (US open) - overlap
  const overlapUtc = Date.UTC(2026, 11, 14, 15, 0, 0);
  assert.equal(isSymbolExchangeOpen('VWCE.DE', overlapUtc), true);
  assert.equal(isSymbolExchangeOpen('AAPL', overlapUtc), true);

  // 18:00 UTC -> 19:00 CET (Xetra closed, Stuttgart open until 22:00 CET), 13:00 EST (US open)
  const usAfternoonUtc = Date.UTC(2026, 11, 14, 18, 0, 0);
  assert.equal(isSymbolExchangeOpen('VWCE.DE', usAfternoonUtc), false);
  assert.equal(isSymbolExchangeOpen('EMIM.AS', usAfternoonUtc), false);
  assert.equal(isSymbolExchangeOpen('LSEG.L', usAfternoonUtc), false);
  assert.equal(isSymbolExchangeOpen('IQQH.SG', usAfternoonUtc), true); // Stuttgart 08:00-22:00 CET
  assert.equal(isSymbolExchangeOpen('AAPL', usAfternoonUtc), true);

  // 21:30 UTC -> 22:30 CET (Stuttgart closed), 16:30 EST (US closed)
  const afterCloseUtc = Date.UTC(2026, 11, 14, 21, 30, 0);
  assert.equal(isSymbolExchangeOpen('IQQH.SG', afterCloseUtc), false);
  assert.equal(isSymbolExchangeOpen('AAPL', afterCloseUtc), false);
  assert.equal(isSymbolExchangeOpen('BTC-USD', afterCloseUtc), true);

  // Asian sessions & lunch breaks:
  // Tokyo 11:00 JST (02:00 UTC) open; 12:00 JST (03:00 UTC) lunch break; 13:00 JST (04:00 UTC) open
  assert.equal(isSymbolExchangeOpen('1321.T', Date.UTC(2026, 11, 14, 2, 0, 0)), true);
  assert.equal(isSymbolExchangeOpen('1321.T', Date.UTC(2026, 11, 14, 3, 0, 0)), false);
  assert.equal(isSymbolExchangeOpen('1321.T', Date.UTC(2026, 11, 14, 4, 0, 0)), true);

  // Hong Kong 12:30 HKT (04:30 UTC) lunch break; 14:00 HKT (06:00 UTC) open
  assert.equal(isSymbolExchangeOpen('1801.HK', Date.UTC(2026, 11, 14, 4, 30, 0)), false);
  assert.equal(isSymbolExchangeOpen('1801.HK', Date.UTC(2026, 11, 14, 6, 0, 0)), true);

  // Weekend Saturday: stocks/forex/futures closed, crypto open
  const satUtc = Date.UTC(2026, 11, 12, 15, 0, 0);
  assert.equal(isSymbolExchangeOpen('AAPL', satUtc), false);
  assert.equal(isSymbolExchangeOpen('VWCE.DE', satUtc), false);
  assert.equal(isSymbolExchangeOpen('EURUSD=X', satUtc), false);
  assert.equal(isSymbolExchangeOpen('ES=F', satUtc), false);
  assert.equal(isSymbolExchangeOpen('BTC-USD', satUtc), true);

  // Summer DST: Mon 2026-07-13 13:30 UTC = 09:30 EDT (US open) & 15:30 CEST (EU open)
  assert.equal(isSymbolExchangeOpen('AAPL', Date.UTC(2026, 6, 13, 13, 30, 0)), true);
  assert.equal(isSymbolExchangeOpen('AAPL', Date.UTC(2026, 6, 13, 13, 29, 0)), false);
  assert.equal(isSymbolExchangeOpen('VWCE.DE', Date.UTC(2026, 6, 13, 7, 0, 0)), true); // 09:00 CEST
  assert.equal(isSymbolExchangeOpen('VWCE.DE', Date.UTC(2026, 6, 13, 15, 30, 0)), false); // 17:30 CEST

  // BRK-B must resolve to US, not Crypto
  assert.equal(resolveSymbolExchange('BRK-B').code, 'US');
  assert.equal(resolveSymbolExchange('BTC-USD').code, 'CRYPTO');
});

test('checkAllTriggers gates triggering by symbol exchange schedule and skips closed markets', async () => {
  const tempFile = makeTempTriggersPath();
  fs.writeFileSync(tempFile, JSON.stringify({ version: 1, triggers: [] }), 'utf8');
  setLocalTriggersFileForTests(tempFile);
  clearTriggerNotificationsForTests();

  const euTrigger = await createTrigger({
    symbol: 'VWCE.DE',
    currency: 'EUR',
    metric: 'price',
    valueMode: 'absolute',
    condition: 'below',
    targetValue: 130,
  });
  const usTrigger = await createTrigger({
    symbol: 'AAPL',
    currency: 'USD',
    metric: 'price',
    valueMode: 'absolute',
    condition: 'below',
    targetValue: 200,
  });
  const cryptoTrigger = await createTrigger({
    symbol: 'BTC-USD',
    currency: 'USD',
    metric: 'price',
    valueMode: 'absolute',
    condition: 'above',
    targetValue: 90000,
  });

  // 1. EU Morning (Mon 2026-12-14 09:30 UTC): EU & Crypto open, US closed
  const fetchedMorning = [];
  const morningSummary = await checkAllTriggers({
    nowMs: Date.UTC(2026, 11, 14, 9, 30, 0),
    quoteFetcher: async (symbols) => {
      fetchedMorning.push(...symbols);
      return {
        'VWCE.DE': { symbol: 'VWCE.DE', price: 125, currency: 'EUR', change: -1, changePercent: -0.8 },
        'BTC-USD': { symbol: 'BTC-USD', price: 95000, currency: 'USD', change: 1000, changePercent: 1.1 },
        AAPL: { symbol: 'AAPL', price: 180, currency: 'USD', change: -5, changePercent: -2.5 },
      };
    },
    discordSender: async () => ({ success: true }),
  });

  assert.equal(fetchedMorning.includes('VWCE.DE'), true);
  assert.equal(fetchedMorning.includes('BTC-USD'), true);
  assert.equal(fetchedMorning.includes('AAPL'), false, 'Closed US symbol must not be fetched');
  assert.equal(morningSummary.totalChecked, 2);
  assert.equal(morningSummary.skippedClosedCount, 1);
  assert.equal(morningSummary.totalTriggered, 2);
  assert.ok(morningSummary.notifications.some((n) => n.triggerId === euTrigger.id));
  assert.ok(morningSummary.notifications.some((n) => n.triggerId === cryptoTrigger.id));
  assert.equal(morningSummary.notifications.some((n) => n.triggerId === usTrigger.id), false);

  // Confirm US trigger stayed enabled and untouched, and marketStatus was NOT persisted to disk
  const diskData = JSON.parse(fs.readFileSync(tempFile, 'utf8'));
  const diskUs = diskData.triggers.find((t) => t.id === usTrigger.id);
  assert.equal(diskUs.enabled, true);
  assert.equal(diskUs.triggeredAt, null);
  assert.equal(diskUs.marketStatus, undefined);

  // 2. US Afternoon (Mon 2026-12-14 18:00 UTC): Re-arm EU trigger, now US is open and EU is closed
  await updateTrigger(euTrigger.id, { enabled: true, resetTriggered: true });
  const fetchedEvening = [];
  const eveningSummary = await checkAllTriggers({
    nowMs: Date.UTC(2026, 11, 14, 18, 0, 0),
    quoteFetcher: async (symbols) => {
      fetchedEvening.push(...symbols);
      return {
        'VWCE.DE': { symbol: 'VWCE.DE', price: 120, currency: 'EUR', change: -2, changePercent: -1.5 },
        AAPL: { symbol: 'AAPL', price: 180, currency: 'USD', change: -5, changePercent: -2.5 },
      };
    },
    discordSender: async () => ({ success: true }),
  });

  assert.deepEqual(fetchedEvening, ['AAPL']);
  assert.equal(eveningSummary.totalChecked, 1);
  assert.equal(eveningSummary.skippedClosedCount, 1);
  assert.equal(eveningSummary.totalTriggered, 1);
  assert.equal(eveningSummary.notifications[0].triggerId, usTrigger.id);

  // 3. Holiday override via Yahoo regularMarketPeriod: US weekday, but regular session is for another day
  await updateTrigger(usTrigger.id, { enabled: true, resetTriggered: true });
  const holidayMs = Date.UTC(2026, 11, 14, 15, 0, 0);
  const holidaySummary = await checkAllTriggers({
    nowMs: holidayMs,
    quoteFetcher: async () => ({
      AAPL: {
        symbol: 'AAPL',
        price: 170,
        currency: 'USD',
        exchange: 'NasdaqGS',
        exchangeTimezoneName: 'America/New_York',
        regularMarketPeriod: {
          // Next trading day instead of today -> market closed today (holiday)
          start: Math.floor(Date.UTC(2026, 11, 15, 14, 30, 0) / 1000),
          end: Math.floor(Date.UTC(2026, 11, 15, 21, 0, 0) / 1000),
        },
      },
    }),
    discordSender: async () => ({ success: true }),
  });

  assert.equal(holidaySummary.totalTriggered, 0);
  assert.equal(holidaySummary.totalChecked, 0);
  assert.ok(holidaySummary.skippedClosedCount >= 1);

  // 4. Subsequent check on the same holiday uses cached exchange trading period without calling quoteFetcher for AAPL
  const secondHolidayFetched = [];
  const secondHolidaySummary = await checkAllTriggers({
    nowMs: holidayMs + 10 * 60 * 1000,
    quoteFetcher: async (symbols) => {
      secondHolidayFetched.push(...symbols);
      return {};
    },
    discordSender: async () => ({ success: true }),
  });
  assert.equal(secondHolidayFetched.includes('AAPL'), false, 'Holiday status for US must be cached per exchange day');
  assert.ok(secondHolidaySummary.skippedClosedCount >= 1);

  stopTriggersScheduler();
});

test('exchangeScheduleService caches status per exchange-minute and resets cleanly on next day', () => {
  resetExchangeScheduleCacheForTests();
  const tMon = Date.UTC(2026, 11, 14, 15, 0, 0);
  const s1 = getExchangeScheduleStatus('AAPL', tMon);
  const s2 = getExchangeScheduleStatus('MSFT', tMon + 20_000); // same exchange & minute bucket
  assert.equal(s1, s2, 'Same exchange & minute bucket should return cached status object');
  assert.equal(getExchangeScheduleCacheStats().statusCacheSize, 1);

  // Record a holiday regularMarketPeriod for US on Dec 14, verify MSFT sees it, and Dec 15 is unaffected
  const sHoliday = getExchangeScheduleStatus('AAPL', tMon, {
    regularMarketPeriod: {
      start: Math.floor(Date.UTC(2026, 11, 15, 14, 30, 0) / 1000),
      end: Math.floor(Date.UTC(2026, 11, 15, 21, 0, 0) / 1000),
    },
  });
  assert.equal(sHoliday.isOpen, false);
  assert.equal(getExchangeScheduleStatus('MSFT', tMon + 10 * 60_000).isOpen, false);
  assert.equal(getExchangeScheduleStatus('MSFT', Date.UTC(2026, 11, 15, 15, 0, 0)).isOpen, true);
  resetExchangeScheduleCacheForTests();
});

test('RSI trigger notification includes current price quote', async () => {
  const tempFile = makeTempTriggersPath();
  setTriggersFilePathForTests(tempFile);
  clearTriggerNotificationsForTests();

  const created = await createTrigger({
    symbol: 'NVDA',
    name: 'NVIDIA Corp.',
    currency: 'USD',
    metric: 'rsi',
    valueMode: 'absolute',
    condition: 'below',
    targetValue: 35,
    sendToDiscord: false,
  });

  const usOpenMs = Date.UTC(2026, 11, 14, 15, 0, 0);
  const summary = await checkAllTriggers({
    nowMs: usOpenMs,
    quoteFetcher: async () => ({
      NVDA: {
        symbol: 'NVDA',
        name: 'NVIDIA Corp.',
        price: 124.5,
        currency: 'USD',
        change: -4.2,
        changePercent: -3.26,
        rsi14: 29.8,
        lastUpdated: new Date().toISOString(),
        cached: false,
      },
    }),
  });

  assert.equal(summary.totalTriggered, 1);
  const notif = summary.notifications.find((n) => n.triggerId === created.id);
  assert.ok(notif);
  assert.equal(notif.actualValue, 29.8);
  assert.equal(notif.currentPrice, 124.5);
  assert.match(notif.message, /RSI \(14\) 29\.8/);
  assert.match(notif.message, /Preț: 124\.50 USD/);

  await deleteTrigger(created.id);
});
