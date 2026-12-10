import axios from 'axios';
import { triggersConfig } from '../config/triggersConfig';
import {
  MarketQuote,
  TriggerCheckSummary,
  TriggerNotification,
  TriggerRule,
} from '../types';
import {
  computeEffectiveTarget,
  getAllTriggers,
  saveAllTriggers,
} from './githubTriggersService';
import { getQuotesForSymbols } from './marketQuoteService';
import { formatDiscordWebhookRequest } from './rsiService';
import { normalizeDiscordWebhookUrl, splitDiscordContent } from './webhookService';

const MAX_NOTIFICATIONS = 100;

let schedulerTimer: NodeJS.Timeout | null = null;
let isCheckRunning = false;
const recentNotifications: TriggerNotification[] = [];

export function evaluateTriggerRule(
  rule: TriggerRule,
  currentValue: number | null | undefined
): { triggered: boolean; effectiveTarget: number | null } {
  const effectiveTarget =
    rule.effectiveTarget ??
    computeEffectiveTarget(rule.valueMode, rule.condition, rule.targetValue, rule.referenceValue);

  if (
    effectiveTarget === null ||
    typeof currentValue !== 'number' ||
    !Number.isFinite(currentValue)
  ) {
    return { triggered: false, effectiveTarget };
  }

  const triggered =
    rule.condition === 'above'
      ? currentValue >= effectiveTarget
      : currentValue <= effectiveTarget;

  return { triggered, effectiveTarget };
}

function formatTriggerValue(metric: TriggerRule['metric'], value: number, currency?: string): string {
  if (metric === 'rsi') {
    return value.toFixed(1);
  }
  const suffix = currency ? ` ${currency}` : '';
  return `${value.toFixed(2)}${suffix}`;
}

function buildTriggerMessage(
  rule: TriggerRule,
  actualValue: number,
  effectiveTarget: number
): string {
  const metricLabel = rule.metric === 'rsi' ? 'RSI (14)' : 'Preț';
  const dirLabel = rule.condition === 'above' ? '≥' : '≤';
  const actualStr = formatTriggerValue(rule.metric, actualValue, rule.currency);
  const targetStr = formatTriggerValue(rule.metric, effectiveTarget, rule.currency);
  const modeSuffix =
    rule.valueMode === 'percentage'
      ? ` (${rule.condition === 'above' ? '+' : '-'}${rule.targetValue}%)`
      : '';

  return `${rule.symbol}: ${metricLabel} ${actualStr} a atins pragul ${dirLabel} ${targetStr}${modeSuffix}`;
}

export async function sendTriggerDiscordAlerts(
  rawWebhookUrl: string,
  notifications: TriggerNotification[]
): Promise<{ success: boolean; error?: string }> {
  if (!rawWebhookUrl || notifications.length === 0) {
    return { success: false, error: 'Webhook URL sau lista de alerte este goală.' };
  }

  const webhookUrl = normalizeDiscordWebhookUrl(rawWebhookUrl);
  const lines: string[] = [
    `🎯 **TRIGGERE DECLANȘATE (${notifications.length})**`,
    '',
  ];

  for (const n of notifications) {
    const icon = n.metric === 'rsi' ? '📉' : '💰';
    lines.push(`${icon} **${n.message}**`);
  }

  lines.push('');
  lines.push(`🕒 *Verificat la ${new Date().toLocaleString('ro-RO', { timeZone: 'Europe/Bucharest' })}*`);

  const fullContent = lines.join('\n');
  const chunks = splitDiscordContent(fullContent);
  const headers = formatDiscordWebhookRequest();

  try {
    for (const chunk of chunks) {
      await axios.post(
        webhookUrl,
        { content: chunk, flags: 4 },
        { headers, timeout: 10000 }
      );
    }
    return { success: true };
  } catch (err: any) {
    console.error('[TriggersDiscord] Eroare trimitere Discord:', err?.message || err);
    return { success: false, error: err?.message || String(err) };
  }
}

export function getRecentTriggerNotifications(sinceIso?: string): TriggerNotification[] {
  if (!sinceIso) {
    return [...recentNotifications];
  }
  const sinceMs = Date.parse(sinceIso);
  if (Number.isNaN(sinceMs)) {
    return [...recentNotifications];
  }
  return recentNotifications.filter((n) => Date.parse(n.triggeredAt) > sinceMs);
}

export function clearTriggerNotificationsForTests(): void {
  recentNotifications.length = 0;
}

export interface CheckTriggersOptions {
  forceRefresh?: boolean;
  webhookUrl?: string;
  quoteFetcher?: (symbols: string[], forceRefresh?: boolean) => Promise<Record<string, MarketQuote>>;
  discordSender?: (
    webhookUrl: string,
    notifications: TriggerNotification[]
  ) => Promise<{ success: boolean; error?: string }>;
}

export async function checkAllTriggers(
  options: CheckTriggersOptions = {}
): Promise<TriggerCheckSummary> {
  if (isCheckRunning) {
    const existing = await getAllTriggers(false);
    return {
      timestamp: new Date().toISOString(),
      totalChecked: 0,
      totalTriggered: 0,
      discordNotifiedCount: 0,
      notifications: [],
      triggers: existing,
    };
  }

  isCheckRunning = true;
  try {
    const triggers = await getAllTriggers(Boolean(options.forceRefresh));
    const enabledTriggers = triggers.filter((t) => t.enabled);
    const now = new Date().toISOString();

    if (enabledTriggers.length === 0) {
      return {
        timestamp: now,
        totalChecked: 0,
        totalTriggered: 0,
        discordNotifiedCount: 0,
        notifications: [],
        triggers,
      };
    }

    const uniqueSymbols = Array.from(new Set(enabledTriggers.map((t) => t.symbol.toUpperCase())));
    const fetchQuotes = options.quoteFetcher || getQuotesForSymbols;
    const quotes = await fetchQuotes(uniqueSymbols, true);

    const newNotifications: TriggerNotification[] = [];
    let anyTriggered = false;

    const updatedTriggers: TriggerRule[] = triggers.map((rule) => {
      if (!rule.enabled) {
        return rule;
      }

      const quote = quotes[rule.symbol.toUpperCase()];
      if (!quote || typeof quote.price !== 'number' || quote.price <= 0) {
        return {
          ...rule,
          lastCheckedAt: now,
        };
      }

      const actualValue = rule.metric === 'rsi' ? quote.rsi14 : quote.price;
      const { triggered, effectiveTarget } = evaluateTriggerRule(rule, actualValue);

      const nextRule: TriggerRule = {
        ...rule,
        name: rule.name || quote.name,
        currency: rule.currency || quote.currency,
        effectiveTarget,
        lastCheckedAt: now,
        lastValue: typeof actualValue === 'number' ? actualValue : rule.lastValue ?? null,
      };

      if (triggered && typeof actualValue === 'number' && effectiveTarget !== null) {
        anyTriggered = true;
        nextRule.triggeredAt = now;
        nextRule.lastTriggeredValue = actualValue;
        nextRule.enabled = false;
        nextRule.updatedAt = now;

        const notification: TriggerNotification = {
          id: `notif-${rule.id}-${Date.now().toString(36)}`,
          triggerId: rule.id,
          symbol: nextRule.symbol,
          name: nextRule.name,
          currency: nextRule.currency,
          metric: rule.metric,
          valueMode: rule.valueMode,
          condition: rule.condition,
          targetValue: rule.targetValue,
          effectiveTarget,
          actualValue,
          sendToDiscord: rule.sendToDiscord,
          discordNotified: false,
          message: buildTriggerMessage(nextRule, actualValue, effectiveTarget),
          triggeredAt: now,
        };
        newNotifications.push(notification);
      }

      return nextRule;
    });

    // Send Discord alerts for triggers that have sendToDiscord enabled
    const discordAlerts = newNotifications.filter((n) => n.sendToDiscord);
    let discordNotifiedCount = 0;

    if (discordAlerts.length > 0) {
      const webhookUrl = options.webhookUrl || triggersConfig.discordWebhookUrl;

      if (webhookUrl) {
        const sendDiscord = options.discordSender || sendTriggerDiscordAlerts;
        const res = await sendDiscord(webhookUrl, discordAlerts);
        if (res.success) {
          discordNotifiedCount = discordAlerts.length;
          discordAlerts.forEach((n) => {
            n.discordNotified = true;
          });
        }
      }
    }

    // Store notifications in ring buffer (newest first)
    for (let i = newNotifications.length - 1; i >= 0; i--) {
      recentNotifications.unshift(newNotifications[i]);
    }
    if (recentNotifications.length > MAX_NOTIFICATIONS) {
      recentNotifications.length = MAX_NOTIFICATIONS;
    }

    // Persist to GitHub only when at least one trigger fired (avoids noisy 10-min commits)
    if (anyTriggered) {
      const firedSymbols = newNotifications.map((n) => n.symbol).join(', ');
      await saveAllTriggers(updatedTriggers, `Trigger fired: ${firedSymbols}`);
    }

    return {
      timestamp: now,
      totalChecked: enabledTriggers.length,
      totalTriggered: newNotifications.length,
      discordNotifiedCount,
      notifications: newNotifications,
      triggers: updatedTriggers,
    };
  } finally {
    isCheckRunning = false;
  }
}

export function startTriggersScheduler(): void {
  if (schedulerTimer) {
    return;
  }

  const intervalMs = triggersConfig.checkIntervalMs;
  const intervalLabel =
    intervalMs % 60_000 === 0
      ? `${intervalMs / 60_000} minute`
      : `${Math.round(intervalMs / 1000)} secunde`;
  console.log(`[TriggersScheduler] Pornit: verificare automată a triggerelor la fiecare ${intervalLabel}.`);

  schedulerTimer = setInterval(async () => {
    try {
      const summary = await checkAllTriggers({ forceRefresh: false });
      if (summary.totalChecked > 0) {
        console.log(
          `[TriggersScheduler] Verificate ${summary.totalChecked} triggere, declanșate: ${summary.totalTriggered}, Discord: ${summary.discordNotifiedCount}.`
        );
      }
    } catch (err: any) {
      console.error('[TriggersScheduler] Eroare la verificarea periodică a triggerelor:', err?.message || err);
    }
  }, intervalMs);
}

export function stopTriggersScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
