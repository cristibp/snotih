import { MarketQuote } from '../api/types';

export interface Week52Summary {
  low52: number | null;
  high52: number | null;
  pctVsLow: number | null;
  rangeLabel: string;
  pctVsLowLabel: string | null;
  isAtOrAboveLow: boolean;
  accessibilityLabel: string;
}

function toPositiveFinite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function format52WeekPrice(value: number): string {
  return value < 10 ? value.toFixed(2) : value.toFixed(1);
}

/**
 * Computes 52-week low/high labels and the percentage comparing the current
 * price to the 52-week lowest price for Bloomberg grid tiles.
 */
export function get52WeekSummary(quote?: MarketQuote, currentPrice?: number): Week52Summary {
  const low52 = toPositiveFinite(quote?.fiftyTwoWeekLow);
  const high52 = toPositiveFinite(quote?.fiftyTwoWeekHigh);
  const effectivePrice = toPositiveFinite(currentPrice) ?? toPositiveFinite(quote?.price);

  let rangeLabel = '52W: —';
  if (low52 !== null && high52 !== null) {
    rangeLabel = `52W: ${format52WeekPrice(low52)} - ${format52WeekPrice(high52)}`;
  } else if (low52 !== null) {
    rangeLabel = `52W L: ${format52WeekPrice(low52)}`;
  } else if (high52 !== null) {
    rangeLabel = `52W H: ${format52WeekPrice(high52)}`;
  }

  const pctVsLow =
    low52 !== null && effectivePrice !== null
      ? ((effectivePrice - low52) / low52) * 100
      : null;

  let pctVsLowLabel: string | null = null;
  if (pctVsLow !== null) {
    const rounded = Math.round(pctVsLow * 10) / 10;
    const normalized = rounded === 0 ? 0 : rounded;
    const sign = normalized > 0 ? '+' : '';
    pctVsLowLabel = `${sign}${normalized.toFixed(1)}% vs L`;
  }

  const isAtOrAboveLow = pctVsLow === null || pctVsLow >= 0;

  const lowA11y = low52 !== null ? format52WeekPrice(low52) : 'indisponibil';
  const highA11y = high52 !== null ? format52WeekPrice(high52) : 'indisponibil';
  const pctA11y = pctVsLowLabel ? `, ${pctVsLowLabel}` : '';
  const accessibilityLabel = `52 săptămâni minim ${lowA11y}, maxim ${highA11y}${pctA11y}`;

  return {
    low52,
    high52,
    pctVsLow,
    rangeLabel,
    pctVsLowLabel,
    isAtOrAboveLow,
    accessibilityLabel,
  };
}
