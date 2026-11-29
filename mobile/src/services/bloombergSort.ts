import { CandlePoint, MarketQuote } from '../api/types';
import { get52WeekSummary, getPeriodRangeSummary } from './bloomberg52Week';

export type BloombergSortMode = 'neutral' | 'gainers' | 'losers' | 'near52Low';

export interface BloombergSortPeriodContext {
  periodLabel?: string;
  candlesBySymbol?: Record<string, CandlePoint[]>;
}

export const NEXT_BLOOMBERG_SORT_MODE: Record<BloombergSortMode, BloombergSortMode> = {
  neutral: 'gainers',
  gainers: 'losers',
  losers: 'near52Low',
  near52Low: 'neutral',
};

export function isValidBloombergSortMode(value: unknown): value is BloombergSortMode {
  return (
    value === 'neutral' ||
    value === 'gainers' ||
    value === 'losers' ||
    value === 'near52Low'
  );
}

function getQuoteChangePercent(quote?: MarketQuote): number | null {
  if (
    !quote ||
    quote.error ||
    typeof quote.changePercent !== 'number' ||
    !Number.isFinite(quote.changePercent)
  ) {
    return null;
  }
  return quote.changePercent;
}

function getQuotePctVsLow(
  quote?: MarketQuote,
  periodLabel?: string,
  candles?: CandlePoint[]
): number | null {
  if (!quote || quote.error) {
    return null;
  }
  if (periodLabel) {
    return getPeriodRangeSummary(quote, undefined, { periodLabel, candles }).pctVsLow;
  }
  return get52WeekSummary(quote).pctVsLow;
}

/**
 * Orders Bloomberg grid symbols according to the active sort mode:
 * - neutral: pinned symbols first (preserving pinned order), then remaining favorites.
 * - gainers: descending changePercent across all symbols, ignoring pinned status.
 * - losers: ascending changePercent across all symbols, ignoring pinned status.
 * - near52Low: ascending % vs lowest price in the active period (default 52W) across all symbols.
 * Symbols without valid quote data are placed at the end in metric sort modes.
 */
export function sortBloombergFavorites(
  favorites: string[],
  pinnedSymbols: string[],
  quotes: Record<string, MarketQuote>,
  sortMode: BloombergSortMode,
  periodContext?: BloombergSortPeriodContext
): string[] {
  if (favorites.length === 0) return favorites;

  if (sortMode === 'neutral') {
    if (pinnedSymbols.length === 0) return favorites;
    const favSet = new Set(favorites);
    const pinnedFirst = pinnedSymbols.filter((sym) => favSet.has(sym));
    if (pinnedFirst.length === 0) return favorites;
    const pinnedFirstSet = new Set(pinnedFirst);
    const rest = favorites.filter((sym) => !pinnedFirstSet.has(sym));
    return [...pinnedFirst, ...rest];
  }

  const originalIndex = new Map<string, number>();
  favorites.forEach((sym, idx) => originalIndex.set(sym, idx));

  const getMetric = (symbol: string): number | null => {
    if (sortMode === 'near52Low') {
      return getQuotePctVsLow(
        quotes[symbol],
        periodContext?.periodLabel,
        periodContext?.candlesBySymbol?.[symbol]
      );
    }
    return getQuoteChangePercent(quotes[symbol]);
  };
  const direction = sortMode === 'gainers' ? -1 : 1;

  return [...favorites].sort((a, b) => {
    const aVal = getMetric(a);
    const bVal = getMetric(b);

    if (aVal === null && bVal === null) {
      return (originalIndex.get(a) ?? 0) - (originalIndex.get(b) ?? 0);
    }
    if (aVal === null) return 1;
    if (bVal === null) return -1;

    if (aVal !== bVal) {
      return (aVal - bVal) * direction;
    }

    return (originalIndex.get(a) ?? 0) - (originalIndex.get(b) ?? 0);
  });
}
