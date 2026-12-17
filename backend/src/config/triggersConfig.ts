const parsedIntervalMs = parseInt(process.env.TRIGGERS_CHECK_INTERVAL_MS || '', 10);
const parsedDefaultRearmSeconds = parseInt(process.env.TRIGGERS_DEFAULT_REARM_SECONDS || '', 10);

export const triggersConfig = {
  /** Interval for automatic Price & RSI trigger evaluation (default: 10 minutes). */
  checkIntervalMs:
    Number.isFinite(parsedIntervalMs) && parsedIntervalMs > 0
      ? parsedIntervalMs
      : 10 * 60 * 1000,

  /** Default auto-rearm delay in seconds after a trigger fires (default: 300s = 5 minutes). */
  defaultRearmIntervalSeconds:
    Number.isFinite(parsedDefaultRearmSeconds) && parsedDefaultRearmSeconds > 0
      ? parsedDefaultRearmSeconds
      : 300,

  /** Preset auto-rearm intervals in seconds shown in the UI (30s, 5m, 15m, 30m, 1h, 3h). */
  rearmIntervalPresetsSeconds: [30, 300, 900, 1800, 3600, 10800] as const,

  /** Dedicated Discord webhook URL for Price & RSI trigger alerts. */
  discordWebhookUrl:
    process.env.TRIGGERS_DISCORD_WEBHOOK_URL ||
    process.env.DISCORD_TRIGGERS_WEBHOOK_URL ||
    'https://discord.com/api/webhooks/1580529019126816768/WfwEOlxEhP58AdOy1JXNc2pxj1AaXZIFUQawv0BwaKnVYk1lZstuUIF4L7XFqVQpbKYp',
};
