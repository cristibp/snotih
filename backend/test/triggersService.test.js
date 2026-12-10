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
  setLocalTriggersFileForTests,
  updateTrigger,
} = require('../dist/services/githubTriggersService');
const {
  checkAllTriggers,
  clearTriggerNotificationsForTests,
  evaluateTriggerRule,
  getRecentTriggerNotifications,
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
