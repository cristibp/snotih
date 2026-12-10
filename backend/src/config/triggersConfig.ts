const parsedIntervalMs = parseInt(process.env.TRIGGERS_CHECK_INTERVAL_MS || '', 10);

export const triggersConfig = {
  /** Interval for automatic Price & RSI trigger evaluation (default: 10 minutes). */
  checkIntervalMs:
    Number.isFinite(parsedIntervalMs) && parsedIntervalMs > 0
      ? parsedIntervalMs
      : 10 * 60 * 1000,

  /** Dedicated Discord webhook URL for Price & RSI trigger alerts. */
  discordWebhookUrl:
    process.env.TRIGGERS_DISCORD_WEBHOOK_URL ||
    process.env.DISCORD_TRIGGERS_WEBHOOK_URL ||
    'https://discord.com/api/webhooks/1580529019126816768/WfwEOlxEhP58AdOy1JXNc2pxj1AaXZIFUQawv0BwaKnVYk1lZstuUIF4L7XFqVQpbKYp',
};
