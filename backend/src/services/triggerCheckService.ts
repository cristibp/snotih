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
  getTriggersConfigInfo,
  normalizeRearmIntervalSeconds,
  saveAllTriggers,
} from './githubTriggersService';
import { getExchangeScheduleStatus } from './exchangeScheduleService';
import { getQuotesForSymbols } from './marketQuoteService';
import { formatDiscordWebhookRequest } from './rsiService';
import {
  recordSchedulerError,
  recordSchedulerNextRun,
  recordSchedulerStart,
  recordSchedulerSuccess,
} from './systemHealthService';
import { normalizeDiscordWebhookUrl, splitDiscordContent } from './webhookService';

const MAX_NOTIFICATIONS = 100;

let schedulerTimer: NodeJS.Timeout | null = null;
let rearmTimer: NodeJS.Timeout | null = null;
let isCheckRunning = false;
const recentNotifications: TriggerNotification[] = [];

function computeRearmAtIso(triggeredAtIso: string, intervalSeconds: number): string | null {
  const ms = Date.parse(triggeredAtIso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + intervalSeconds * 1000).toISOString();
}

function getDueRearmMs(rule: TriggerRule, defaultRearmSeconds: number): number | null {
  if (rule.enabled || !rule.autoRearm || !rule.triggeredAt) {
    return null;
  }
  if (rule.rearmAt) {
    const parsed = Date.parse(rule.rearmAt);
    if (Number.isFinite(parsed)) return parsed;
  }
  const triggeredMs = Date.parse(rule.triggeredAt);
  if (!Number.isFinite(triggeredMs)) return null;
  const intervalSec = normalizeRearmIntervalSeconds(rule.rearmIntervalSeconds, defaultRearmSeconds);
  return triggeredMs + intervalSec * 1000;
}

export function applyDueAutoRearms(
  triggers: TriggerRule[],
  defaultRearmSeconds: number = triggersConfig.defaultRearmIntervalSeconds,
  nowMs: number = Date.now()
): { triggers: TriggerRule[]; rearmedTriggers: TriggerRule[] } {
  const rearmedTriggers: TriggerRule[] = [];
  const nowIso = new Date(nowMs).toISOString();

  const nextTriggers = triggers.map((rule) => {
    const dueMs = getDueRearmMs(rule, defaultRearmSeconds);
    if (dueMs !== null && nowMs >= dueMs) {
      const rearmed: TriggerRule = {
        ...rule,
        enabled: true,
        triggeredAt: null,
        lastTriggeredValue: null,
        rearmAt: null,
        updatedAt: nowIso,
      };
      rearmedTriggers.push(rearmed);
      return rearmed;
    }
    return rule;
  });

  return { triggers: nextTriggers, rearmedTriggers };
}

export async function scheduleNextAutoRearm(triggersInput?: TriggerRule[]): Promise<void> {
  if (rearmTimer) {
    clearTimeout(rearmTimer);
    rearmTimer = null;
  }

  try {
    const triggers = triggersInput ?? (await getAllTriggers(false));
    const configInfo = await getTriggersConfigInfo(false);
    let earliestDueMs: number | null = null;

    for (const rule of triggers) {
      const dueMs = getDueRearmMs(rule, configInfo.defaultRearmIntervalSeconds);
      if (dueMs !== null && (earliestDueMs === null || dueMs < earliestDueMs)) {
        earliestDueMs = dueMs;
      }
    }

    if (earliestDueMs === null) {
      return;
    }

    const delayMs = Math.max(250, earliestDueMs - Date.now());
    rearmTimer = setTimeout(async () => {
      rearmTimer = null;
      try {
        await processDueAutoRearms();
      } catch (err: any) {
        console.error('[AutoRearm] Eroare la re-armarea automată:', err?.message || err);
      }
    }, delayMs);
    rearmTimer.unref?.();
  } catch (err: any) {
    console.warn('[AutoRearm] Nu s-a putut programa următoarea re-armare:', err?.message || err);
  }
}

export async function processDueAutoRearms(options?: { nowMs?: number }): Promise<TriggerRule[]> {
  const nowMs = options?.nowMs ?? Date.now();
  const [triggers, configInfo] = await Promise.all([
    getAllTriggers(false),
    getTriggersConfigInfo(false),
  ]);

  const { triggers: nextTriggers, rearmedTriggers } = applyDueAutoRearms(
    triggers,
    configInfo.defaultRearmIntervalSeconds,
    nowMs
  );

  if (rearmedTriggers.length > 0) {
    const syms = rearmedTriggers.map((t) => t.symbol).join(', ');
    await saveAllTriggers(nextTriggers, `Auto-rearm triggers: ${syms}`);
    console.log(`[AutoRearm] Re-armate automat ${rearmedTriggers.length} triggere: ${syms}`);
  }

  await scheduleNextAutoRearm(nextTriggers);
  return rearmedTriggers;
}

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
  effectiveTarget: number,
  currentPrice?: number
): string {
  const metricLabel = rule.metric === 'rsi' ? 'RSI (14)' : 'Preț';
  const dirLabel = rule.condition === 'above' ? '≥' : '≤';
  const actualStr = formatTriggerValue(rule.metric, actualValue, rule.currency);
  const targetStr = formatTriggerValue(rule.metric, effectiveTarget, rule.currency);
  const modeSuffix =
    rule.valueMode === 'percentage'
      ? ` (${rule.condition === 'above' ? '+' : '-'}${rule.targetValue}%)`
      : '';
  const priceSuffix =
    rule.metric === 'rsi' && typeof currentPrice === 'number' && Number.isFinite(currentPrice) && currentPrice > 0
      ? ` (Preț: ${formatTriggerValue('price', currentPrice, rule.currency)})`
      : '';

  return `${rule.symbol}: ${metricLabel} ${actualStr} a atins pragul ${dirLabel} ${targetStr}${modeSuffix}${priceSuffix}`;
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

export function enrichTriggerWithMarketStatus(
  rule: TriggerRule,
  nowMs: number = Date.now()
): TriggerRule {
  return {
    ...rule,
    marketStatus: getExchangeScheduleStatus(rule.symbol, nowMs, {
      exchangeHint: rule.exchange,
    }),
  };
}

export function enrichTriggersWithMarketStatus(
  triggers: TriggerRule[],
  nowMs: number = Date.now()
): TriggerRule[] {
  return triggers.map((rule) => enrichTriggerWithMarketStatus(rule, nowMs));
}

export interface CheckTriggersOptions {
  forceRefresh?: boolean;
  nowMs?: number;
  ignoreMarketHours?: boolean;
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
      skippedClosedCount: 0,
      rearmedCount: 0,
      discordNotifiedCount: 0,
      notifications: [],
      triggers: enrichTriggersWithMarketStatus(existing),
    };
  }

  isCheckRunning = true;
  try {
    const nowMs = options.nowMs ?? Date.now();
    const now = new Date(nowMs).toISOString();
    const ignoreMarketHours = Boolean(options.ignoreMarketHours);
    const [rawTriggers, configInfo] = await Promise.all([
      getAllTriggers(Boolean(options.forceRefresh)),
      getTriggersConfigInfo(false),
    ]);

    const { triggers, rearmedTriggers } = applyDueAutoRearms(
      rawTriggers,
      configInfo.defaultRearmIntervalSeconds,
      nowMs
    );

    const openTriggerIds = new Set<string>();
    const preStatusById = new Map<string, ReturnType<typeof getExchangeScheduleStatus>>();
    let skippedClosedCount = 0;

    for (const t of triggers) {
      const status = getExchangeScheduleStatus(t.symbol, nowMs, { exchangeHint: t.exchange });
      preStatusById.set(t.id, status);
      if (!t.enabled) continue;
      if (ignoreMarketHours || status.isOpen) {
        openTriggerIds.add(t.id);
      } else {
        skippedClosedCount += 1;
      }
    }

    const availableTriggers = triggers.filter((t) => openTriggerIds.has(t.id));

    if (availableTriggers.length === 0) {
      if (rearmedTriggers.length > 0) {
        const syms = rearmedTriggers.map((t) => t.symbol).join(', ');
        await saveAllTriggers(triggers, `Auto-rearm triggers: ${syms}`);
      }
      await scheduleNextAutoRearm(triggers);
      return {
        timestamp: now,
        totalChecked: 0,
        totalTriggered: 0,
        skippedClosedCount,
        rearmedCount: rearmedTriggers.length,
        discordNotifiedCount: 0,
        notifications: [],
        triggers: enrichTriggersWithMarketStatus(triggers, nowMs),
      };
    }

    const uniqueSymbols = Array.from(new Set(availableTriggers.map((t) => t.symbol.toUpperCase())));
    const fetchQuotes = options.quoteFetcher || getQuotesForSymbols;
    const quotes = await fetchQuotes(uniqueSymbols, true);

    const newNotifications: TriggerNotification[] = [];
    const liveStatusById = new Map<string, ReturnType<typeof getExchangeScheduleStatus>>();
    let evaluatedCount = 0;
    let anyTriggered = false;

    const updatedTriggers: TriggerRule[] = triggers.map((rule) => {
      if (!rule.enabled || !openTriggerIds.has(rule.id)) {
        return rule;
      }

      const quote = quotes[rule.symbol.toUpperCase()];
      if (!quote || typeof quote.price !== 'number' || quote.price <= 0) {
        return {
          ...rule,
          lastCheckedAt: now,
        };
      }

      const liveStatus = getExchangeScheduleStatus(rule.symbol, nowMs, {
        exchangeHint: rule.exchange || quote.exchange,
        timezoneHint: quote.exchangeTimezoneName,
        regularMarketPeriod: quote.regularMarketPeriod,
      });
      liveStatusById.set(rule.id, liveStatus);

      if (!ignoreMarketHours && !liveStatus.isOpen) {
        skippedClosedCount += 1;
        return {
          ...rule,
          name: rule.name || quote.name,
          currency: rule.currency || quote.currency,
          exchange: rule.exchange || quote.exchange,
        };
      }

      evaluatedCount += 1;
      const actualValue = rule.metric === 'rsi' ? quote.rsi14 : quote.price;
      const { triggered, effectiveTarget } = evaluateTriggerRule(rule, actualValue);

      const nextRule: TriggerRule = {
        ...rule,
        name: rule.name || quote.name,
        currency: rule.currency || quote.currency,
        exchange: rule.exchange || quote.exchange,
        effectiveTarget,
        lastCheckedAt: now,
        lastValue: typeof actualValue === 'number' ? actualValue : rule.lastValue ?? null,
      };

      if (triggered && typeof actualValue === 'number' && effectiveTarget !== null) {
        anyTriggered = true;
        const intervalSec = normalizeRearmIntervalSeconds(
          rule.rearmIntervalSeconds,
          configInfo.defaultRearmIntervalSeconds
        );
        const rearmAt = rule.autoRearm ? computeRearmAtIso(now, intervalSec) : null;
        nextRule.triggeredAt = now;
        nextRule.lastTriggeredValue = actualValue;
        nextRule.enabled = false;
        nextRule.rearmIntervalSeconds = intervalSec;
        nextRule.rearmAt = rearmAt;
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
          currentPrice: quote.price,
          sendToDiscord: rule.sendToDiscord,
          discordNotified: false,
          autoRearm: Boolean(nextRule.autoRearm),
          rearmIntervalSeconds: intervalSec,
          rearmAt,
          message: buildTriggerMessage(nextRule, actualValue, effectiveTarget, quote.price),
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

    // Persist to GitHub only when at least one trigger fired or auto-rearmed (avoids noisy 10-min commits)
    if (anyTriggered || rearmedTriggers.length > 0) {
      const firedSymbols = newNotifications.map((n) => n.symbol).join(', ');
      const rearmedSymbols = rearmedTriggers.map((t) => t.symbol).join(', ');
      const commitParts: string[] = [];
      if (firedSymbols) commitParts.push(`Trigger fired: ${firedSymbols}`);
      if (rearmedSymbols) commitParts.push(`Auto-rearm: ${rearmedSymbols}`);
      await saveAllTriggers(updatedTriggers, commitParts.join(' | '));
    }

    await scheduleNextAutoRearm(updatedTriggers);

    const enrichedTriggers = updatedTriggers.map((rule) => ({
      ...rule,
      marketStatus:
        liveStatusById.get(rule.id) ||
        preStatusById.get(rule.id) ||
        getExchangeScheduleStatus(rule.symbol, nowMs, { exchangeHint: rule.exchange }),
    }));

    return {
      timestamp: now,
      totalChecked: evaluatedCount,
      totalTriggered: newNotifications.length,
      skippedClosedCount,
      rearmedCount: rearmedTriggers.length,
      discordNotifiedCount,
      notifications: newNotifications,
      triggers: enrichedTriggers,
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
  recordSchedulerNextRun('triggers_check', new Date(Date.now() + intervalMs).toISOString());
  console.log(`[TriggersScheduler] Pornit: verificare automată a triggerelor la fiecare ${intervalLabel}.`);

  schedulerTimer = setInterval(async () => {
    recordSchedulerStart('triggers_check');
    const startedAt = Date.now();
    try {
      const summary = await checkAllTriggers({ forceRefresh: false });
      const skipped = summary.skippedClosedCount ?? 0;
      recordSchedulerSuccess('triggers_check', {
        durationMs: Date.now() - startedAt,
        nextRunAt: new Date(Date.now() + intervalMs).toISOString(),
        result: `${summary.totalChecked} verificate, ${summary.totalTriggered} declanșate, ${skipped} închise`,
      });
      if (summary.totalChecked > 0 || skipped > 0) {
        console.log(
          `[TriggersScheduler] Verificate ${summary.totalChecked} triggere active (sărite piață închisă: ${skipped}), declanșate: ${summary.totalTriggered}, Discord: ${summary.discordNotifiedCount}.`
        );
      }
    } catch (err: any) {
      recordSchedulerError('triggers_check', err, {
        durationMs: Date.now() - startedAt,
        nextRunAt: new Date(Date.now() + intervalMs).toISOString(),
      });
      console.error('[TriggersScheduler] Eroare la verificarea periodică a triggerelor:', err?.message || err);
    }
  }, intervalMs);

  processDueAutoRearms().catch((err: any) => {
    console.warn('[AutoRearm] Eroare la verificarea inițială a re-armărilor:', err?.message || err);
  });
}

export function stopTriggersScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
  if (rearmTimer) {
    clearTimeout(rearmTimer);
    rearmTimer = null;
  }
}
