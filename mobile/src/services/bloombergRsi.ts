export type BloombergRsiTier = 'red' | 'orange' | 'yellow' | 'neutral';

export interface BloombergRsiSummary {
  value: number | null;
  label: string;
  tier: BloombergRsiTier;
  textColor: string | null;
  backgroundColor: string;
  accessibilityLabel: string;
}

/**
 * Formats 14-day RSI and assigns alert colors for Bloomberg grid tiles:
 * < 30 -> red, < 35 -> orange, < 40 -> yellow, >= 40 or unavailable -> neutral.
 */
export function getRsi14Summary(
  rsi14?: number | null,
  isBlack: boolean = true
): BloombergRsiSummary {
  const valid =
    typeof rsi14 === 'number' && Number.isFinite(rsi14) && rsi14 >= 0 && rsi14 <= 100
      ? rsi14
      : null;

  if (valid === null) {
    return {
      value: null,
      label: 'RSI —',
      tier: 'neutral',
      textColor: null,
      backgroundColor: isBlack ? 'rgba(148, 163, 184, 0.14)' : 'rgba(100, 116, 139, 0.10)',
      accessibilityLabel: 'RSI 14 zile: indisponibil',
    };
  }

  const label = `RSI ${valid.toFixed(1)}`;

  if (valid < 30) {
    return {
      value: valid,
      label,
      tier: 'red',
      textColor: isBlack ? '#F87171' : '#DC2626',
      backgroundColor: 'rgba(239, 68, 68, 0.18)',
      accessibilityLabel: `RSI 14 zile: ${valid.toFixed(1)}, supravândut critic sub 30`,
    };
  }

  if (valid < 35) {
    return {
      value: valid,
      label,
      tier: 'orange',
      textColor: isBlack ? '#FB923C' : '#EA580C',
      backgroundColor: 'rgba(249, 115, 22, 0.18)',
      accessibilityLabel: `RSI 14 zile: ${valid.toFixed(1)}, supravândut sub 35`,
    };
  }

  if (valid < 40) {
    return {
      value: valid,
      label,
      tier: 'yellow',
      textColor: isBlack ? '#FACC15' : '#A16207',
      backgroundColor: isBlack ? 'rgba(250, 204, 21, 0.18)' : 'rgba(250, 204, 21, 0.28)',
      accessibilityLabel: `RSI 14 zile: ${valid.toFixed(1)}, sub 40`,
    };
  }

  return {
    value: valid,
    label,
    tier: 'neutral',
    textColor: null,
    backgroundColor: isBlack ? 'rgba(148, 163, 184, 0.14)' : 'rgba(100, 116, 139, 0.10)',
    accessibilityLabel: `RSI 14 zile: ${valid.toFixed(1)}`,
  };
}
