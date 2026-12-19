import { CandlePoint, FavoriteList, MarketQuote } from '../api/types';
import { get52WeekSummary, getPeriodRangeSummary } from './bloomberg52Week';
import { computePeriodChange } from './periodChange';

export type BloombergSortMode = 'neutral' | 'gainers' | 'losers' | 'near52Low' | 'rsi';

export const ALL_LISTS_ID = '__all__';
export const PINNED_LIST_ID = '__pinned__';

export interface BloombergSortPeriodContext {
  periodLabel?: string;
  candlesBySymbol?: Record<string, CandlePoint[]>;
}

export interface BloombergSortDisplayMeta {
  label: string;
  shortLabel: string;
  accessibilityLabel: string;
  sidebarAccessibilityLabel: string;
  accentColor?: string;
  tintBg?: string;
}

export const NEXT_BLOOMBERG_SORT_MODE: Record<BloombergSortMode, BloombergSortMode> = {
  neutral: 'gainers',
  gainers: 'losers',
  losers: 'near52Low',
  near52Low: 'rsi',
  rsi: 'neutral',
};

export function isValidBloombergSortMode(value: unknown): value is BloombergSortMode {
  return (
    value === 'neutral' ||
    value === 'gainers' ||
    value === 'losers' ||
    value === 'near52Low' ||
    value === 'rsi'
  );
}

const SORT_MODE_DISPLAY: Record<BloombergSortMode, BloombergSortDisplayMeta> = {
  neutral: {
    label: '⇅ Implicit',
    shortLabel: '⇅',
    accessibilityLabel: 'Sortare implicită (fixate primele). Apasă pentru Top Gainers.',
    sidebarAccessibilityLabel: 'Ordine listă: implicită (fixate primele). Apasă pentru Top Gainers.',
  },
  gainers: {
    label: '▲ Gainers',
    shortLabel: '▲%',
    accessibilityLabel: 'Sortare Top Gainers. Apasă pentru Top Losers.',
    sidebarAccessibilityLabel: 'Ordine listă: Top Gainers. Apasă pentru Top Losers.',
    accentColor: '#10B981',
    tintBg: 'rgba(16, 185, 129, 0.18)',
  },
  losers: {
    label: '▼ Losers',
    shortLabel: '▼%',
    accessibilityLabel: 'Sortare Top Losers. Apasă pentru sortare % față de minim 52W.',
    sidebarAccessibilityLabel: 'Ordine listă: Top Losers. Apasă pentru sortare % față de minim 52W.',
    accentColor: '#EF4444',
    tintBg: 'rgba(239, 68, 68, 0.18)',
  },
  near52Low: {
    label: '▽ % vs L',
    shortLabel: '▽L',
    accessibilityLabel: 'Sortare % față de minim 52W. Apasă pentru sortare RSI.',
    sidebarAccessibilityLabel: 'Ordine listă: % față de minim 52W. Apasă pentru sortare RSI.',
    accentColor: '#F59E0B',
    tintBg: 'rgba(245, 158, 11, 0.18)',
  },
  rsi: {
    label: '◔ RSI',
    shortLabel: 'RSI',
    accessibilityLabel: 'Sortare RSI (cel mai mic primul). Apasă pentru sortare implicită.',
    sidebarAccessibilityLabel: 'Ordine listă: RSI (cel mai mic primul). Apasă pentru sortare implicită.',
    accentColor: '#A855F7',
    tintBg: 'rgba(168, 85, 247, 0.18)',
  },
};

/**
 * Returns display labels, colors, and accessibility descriptions for a sort mode.
 */
export function getBloombergSortDisplay(
  sortMode: BloombergSortMode,
  periodLabel?: string
): BloombergSortDisplayMeta {
  const base = SORT_MODE_DISPLAY[sortMode];
  if (sortMode !== 'near52Low') {
    return base;
  }
  const periodTag = periodLabel || '52W';
  return {
    ...base,
    label: `▽ % vs ${periodTag} L`,
    shortLabel: periodLabel ? `▽${periodTag}L` : base.shortLabel,
    accessibilityLabel: `Sortare % față de minim ${periodTag}. Apasă pentru sortare RSI.`,
    sidebarAccessibilityLabel: `Ordine listă: % față de minim ${periodTag}. Apasă pentru sortare RSI.`,
  };
}

/**
 * Collects unique symbols across all watchlists in list order.
 */
export function getCombinedListSymbols(allLists: FavoriteList[]): string[] {
  const seen = new Set<string>();
  const combined: string[] = [];
  for (const list of allLists) {
    for (const sym of list.symbols || []) {
      if (!seen.has(sym)) {
        seen.add(sym);
        combined.push(sym);
      }
    }
  }
  return combined;
}

/**
 * Collects unique pinned symbols across all watchlists (only symbols present in at least one list).
 */
export function getCombinedPinnedSymbols(
  pinnedByList: Record<string, string[]>,
  allLists: FavoriteList[]
): string[] {
  const allSymbolsSet = new Set(getCombinedListSymbols(allLists));
  if (allSymbolsSet.size === 0) return [];
  return getEffectivePinnedSymbols(ALL_LISTS_ID, pinnedByList, allLists).filter((sym) =>
    allSymbolsSet.has(sym)
  );
}

/**
 * Resolves pinned symbols for an individual list or, when ALL_LISTS_ID / PINNED_LIST_ID is active,
 * aggregates pinned symbols from every individual watchlist.
 */
export function getEffectivePinnedSymbols(
  listKey: string,
  pinnedByList: Record<string, string[]>,
  allLists?: FavoriteList[]
): string[] {
  if (listKey !== ALL_LISTS_ID && listKey !== PINNED_LIST_ID) {
    return pinnedByList[listKey] || [];
  }
  const seen = new Set<string>();
  const combined: string[] = [];
  const listIds = allLists ? allLists.map((l) => l.id) : Object.keys(pinnedByList);
  for (const id of listIds) {
    if (id === ALL_LISTS_ID) continue;
    for (const sym of pinnedByList[id] || []) {
      if (!seen.has(sym)) {
        seen.add(sym);
        combined.push(sym);
      }
    }
  }
  for (const sym of pinnedByList[ALL_LISTS_ID] || []) {
    if (!seen.has(sym)) {
      seen.add(sym);
      combined.push(sym);
    }
  }
  return combined;
}

/**
 * Toggles a symbol's pinned state for an individual list or across all lists when ALL_LISTS_ID / PINNED_LIST_ID is active.
 */
export function toggleEffectivePin(
  prev: Record<string, string[]>,
  listKey: string,
  symbol: string,
  allLists?: FavoriteList[]
): Record<string, string[]> {
  if (listKey !== ALL_LISTS_ID && listKey !== PINNED_LIST_ID) {
    const current = prev[listKey] || [];
    const nextForList = current.includes(symbol)
      ? current.filter((s) => s !== symbol)
      : [...current, symbol];
    return { ...prev, [listKey]: nextForList };
  }

  const effectivePinned = getEffectivePinnedSymbols(ALL_LISTS_ID, prev, allLists);
  const isCurrentlyPinned = effectivePinned.includes(symbol);
  const next: Record<string, string[]> = { ...prev };

  if (isCurrentlyPinned) {
    for (const key of Object.keys(next)) {
      if (next[key]?.includes(symbol)) {
        next[key] = next[key].filter((s) => s !== symbol);
      }
    }
    return next;
  }

  const matchingListIds = (allLists || [])
    .filter((list) => (list.symbols || []).includes(symbol))
    .map((list) => list.id);

  if (matchingListIds.length > 0) {
    for (const id of matchingListIds) {
      const current = next[id] || [];
      if (!current.includes(symbol)) {
        next[id] = [...current, symbol];
      }
    }
  } else {
    const current = next[ALL_LISTS_ID] || [];
    if (!current.includes(symbol)) {
      next[ALL_LISTS_ID] = [...current, symbol];
    }
  }
  return next;
}

function getQuoteChangePercent(
  quote?: MarketQuote,
  periodLabel?: string,
  candles?: CandlePoint[]
): number | null {
  if (!quote || quote.error) {
    return null;
  }
  if (periodLabel && periodLabel !== '1D' && candles && candles.length >= 2) {
    const result = computePeriodChange({ periodLabel, candles, quote });
    if (Number.isFinite(result.changePercent)) {
      return result.changePercent;
    }
  }
  if (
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

function getQuoteRsi14(quote?: MarketQuote): number | null {
  if (
    !quote ||
    quote.error ||
    typeof quote.rsi14 !== 'number' ||
    !Number.isFinite(quote.rsi14) ||
    quote.rsi14 < 0 ||
    quote.rsi14 > 100
  ) {
    return null;
  }
  return quote.rsi14;
}

/**
 * Orders Bloomberg grid symbols according to the active sort mode:
 * - neutral: pinned symbols first (preserving pinned order), then remaining favorites.
 * - gainers: descending changePercent across all symbols, ignoring pinned status.
 * - losers: ascending changePercent across all symbols, ignoring pinned status.
 * - near52Low: ascending % vs lowest price in the active period (default 52W) across all symbols.
 * - rsi: ascending 14-day RSI (lowest / most oversold first) across all symbols.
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
    if (sortMode === 'rsi') {
      return getQuoteRsi14(quotes[symbol]);
    }
    return getQuoteChangePercent(
      quotes[symbol],
      periodContext?.periodLabel,
      periodContext?.candlesBySymbol?.[symbol]
    );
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
