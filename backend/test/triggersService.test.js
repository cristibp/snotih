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
  const summary = await checkAllTriggers({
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
  assert.deepEqual([...triggersConfig.rearmIntervalPresetsSeconds], [30, 300]);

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

  const t0 = Date.UTC(2026, 11, 12, 10, 0, 0);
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
