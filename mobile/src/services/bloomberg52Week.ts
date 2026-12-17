import { CandlePoint, MarketQuote } from '../api/types';

export interface Week52Summary {
  low52: number | null;
  high52: number | null;
  pctVsLow: number | null;
  rangeLabel: string;
  pctVsLowLabel: string | null;
  isAtOrAboveLow: boolean;
  accessibilityLabel: string;
}

export interface PeriodRangeOptions {
  periodLabel?: string;
  candles?: CandlePoint[];
}

const PERIOD_A11Y_NAMES: Record<string, string> = {
  '1D': '1 zi',
  '5D': '5 zile',
  '1M': '1 lună',
  '1Y': '52 săptămâni',
  '3Y': '3 ani',
  '5Y': '5 ani',
  '10Y': '10 ani',
};

function toPositiveFinite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function format52WeekPrice(value: number): string {
  return value < 10 ? value.toFixed(2) : value.toFixed(1);
}

function getCandleLowHigh(candles?: CandlePoint[]): { low: number | null; high: number | null } {
  if (!candles || candles.length === 0) {
    return { low: null, high: null };
  }
  let minLow: number | null = null;
  let maxHigh: number | null = null;

  for (const candle of candles) {
    const lowCandidate = toPositiveFinite(candle.low) ?? toPositiveFinite(candle.close);
    const highCandidate = toPositiveFinite(candle.high) ?? toPositiveFinite(candle.close);
    if (lowCandidate !== null && (minLow === null || lowCandidate < minLow)) {
      minLow = lowCandidate;
    }
    if (highCandidate !== null && (maxHigh === null || highCandidate > maxHigh)) {
      maxHigh = highCandidate;
    }
  }

  return { low: minLow, high: maxHigh };
}

/**
 * Computes period-aware low/high labels and the percentage comparing the current
 * price to the lowest price in the selected period (1D, 5D, 1M, 1Y/52W, 5Y, 10Y).
 */
export function getPeriodRangeSummary(
  quote?: MarketQuote,
  currentPrice?: number,
  options?: PeriodRangeOptions
): Week52Summary {
  const periodLabel = options?.periodLabel;
  const candles = options?.candles;
  const is52Week = !periodLabel || periodLabel === '1Y';
  const displayPrefix = is52Week ? '52W' : periodLabel;
  const a11yPeriod = PERIOD_A11Y_NAMES[periodLabel || '1Y'] || periodLabel || '52 săptămâni';

  const candleBounds = getCandleLowHigh(candles);
  let lowVal: number | null = null;
  let highVal: number | null = null;

  if (is52Week) {
    lowVal = toPositiveFinite(quote?.fiftyTwoWeekLow) ?? candleBounds.low;
    highVal = toPositiveFinite(quote?.fiftyTwoWeekHigh) ?? candleBounds.high;
  } else {
    lowVal = candleBounds.low;
    highVal = candleBounds.high;
    if (periodLabel === '1D') {
      if (lowVal === null) lowVal = toPositiveFinite(quote?.low);
      if (highVal === null) highVal = toPositiveFinite(quote?.high);
    }
  }

  const lastCandleClose =
    candles && candles.length > 0 ? toPositiveFinite(candles[candles.length - 1].close) : null;
  const effectivePrice =
    toPositiveFinite(currentPrice) ?? toPositiveFinite(quote?.price) ?? lastCandleClose;

  let rangeLabel = `${displayPrefix}: —`;
  if (lowVal !== null && highVal !== null) {
    rangeLabel = `${displayPrefix}: ${format52WeekPrice(lowVal)} - ${format52WeekPrice(highVal)}`;
  } else if (lowVal !== null) {
    rangeLabel = `${displayPrefix} L: ${format52WeekPrice(lowVal)}`;
  } else if (highVal !== null) {
    rangeLabel = `${displayPrefix} H: ${format52WeekPrice(highVal)}`;
  }

  const pctVsLow =
    lowVal !== null && effectivePrice !== null
      ? ((effectivePrice - lowVal) / lowVal) * 100
      : null;

  let pctVsLowLabel: string | null = null;
  if (pctVsLow !== null) {
    const rounded = Math.round(pctVsLow * 10) / 10;
    const normalized = rounded === 0 ? 0 : rounded;
    const sign = normalized > 0 ? '+' : '';
    pctVsLowLabel = `${sign}${normalized.toFixed(1)}% vs L`;
  }

  const isAtOrAboveLow = pctVsLow === null || pctVsLow >= 0;

  const lowA11y = lowVal !== null ? format52WeekPrice(lowVal) : 'indisponibil';
  const highA11y = highVal !== null ? format52WeekPrice(highVal) : 'indisponibil';
  const pctA11y = pctVsLowLabel ? `, ${pctVsLowLabel}` : '';
  const accessibilityLabel = `${a11yPeriod} minim ${lowA11y}, maxim ${highA11y}${pctA11y}`;

  return {
    low52: lowVal,
    high52: highVal,
    pctVsLow,
    rangeLabel,
    pctVsLowLabel,
    isAtOrAboveLow,
    accessibilityLabel,
  };
}

/**
 * Computes 52-week low/high labels and the percentage comparing the current
 * price to the 52-week lowest price for Bloomberg grid tiles.
 */
export function get52WeekSummary(quote?: MarketQuote, currentPrice?: number): Week52Summary {
  return getPeriodRangeSummary(quote, currentPrice);
}
