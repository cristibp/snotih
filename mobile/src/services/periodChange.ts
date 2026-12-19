import { CandlePoint, MarketQuote } from '../api/types';

export interface PeriodChangeResult {
  change: number;
  changePercent: number;
  startPrice: number | null;
  endPrice: number | null;
  isPeriodDerived: boolean;
}

export interface ComputePeriodChangeOptions {
  periodLabel: string;
  candles?: CandlePoint[];
  quote?: MarketQuote;
  /**
   * Explicit price at the hovered/selected chart point.
   * When provided, change is computed from the start of the period to this point.
   */
  hoverPrice?: number | null;
}

/**
 * Computes absolute and percentage evolution for a symbol over the active period.
 * - When hovering/scrubbing a point (`hoverPrice` > 0), compares `hoverPrice` to the first candle's close.
 * - For non-1D periods (`5D`, `1M`, `1Y`, `3Y`, `5Y`, `10Y`), compares the end price
 *   (`quote.price` if valid, otherwise last candle's close) to the first candle's close.
 * - For `1D` without hover, uses `quote.change` / `quote.changePercent` when available,
 *   falling back to first-to-last candle difference if quote deltas are missing.
 */
export function computePeriodChange({
  periodLabel,
  candles = [],
  quote,
  hoverPrice,
}: ComputePeriodChangeOptions): PeriodChangeResult {
  const firstClose =
    candles.length > 0 && Number.isFinite(candles[0].close) && candles[0].close > 0
      ? candles[0].close
      : null;
  const lastClose =
    candles.length > 0 &&
    Number.isFinite(candles[candles.length - 1].close) &&
    candles[candles.length - 1].close > 0
      ? candles[candles.length - 1].close
      : null;

  const hasValidQuotePrice =
    typeof quote?.price === 'number' && Number.isFinite(quote.price) && quote.price > 0;
  const endPrice = hasValidQuotePrice ? quote!.price : lastClose;

  if (
    typeof hoverPrice === 'number' &&
    Number.isFinite(hoverPrice) &&
    hoverPrice > 0 &&
    firstClose !== null
  ) {
    const change = hoverPrice - firstClose;
    const changePercent = (change / firstClose) * 100;
    return {
      change,
      changePercent,
      startPrice: firstClose,
      endPrice: hoverPrice,
      isPeriodDerived: true,
    };
  }

  const isMultiDayPeriod = periodLabel !== '1D';
  if (isMultiDayPeriod && candles.length >= 2 && firstClose !== null && endPrice !== null) {
    const change = endPrice - firstClose;
    const changePercent = (change / firstClose) * 100;
    return {
      change,
      changePercent,
      startPrice: firstClose,
      endPrice,
      isPeriodDerived: true,
    };
  }

  const hasQuoteChange =
    typeof quote?.change === 'number' && Number.isFinite(quote.change);
  const hasQuoteChangePct =
    typeof quote?.changePercent === 'number' && Number.isFinite(quote.changePercent);

  if (hasQuoteChange || hasQuoteChangePct) {
    const change = hasQuoteChange ? quote!.change : 0;
    const changePercent = hasQuoteChangePct ? quote!.changePercent : 0;
    return {
      change,
      changePercent,
      startPrice: firstClose,
      endPrice,
      isPeriodDerived: false,
    };
  }

  if (candles.length >= 2 && firstClose !== null && endPrice !== null) {
    const change = endPrice - firstClose;
    const changePercent = (change / firstClose) * 100;
    return {
      change,
      changePercent,
      startPrice: firstClose,
      endPrice,
      isPeriodDerived: true,
    };
  }

  return {
    change: 0,
    changePercent: 0,
    startPrice: firstClose,
    endPrice,
    isPeriodDerived: false,
  };
}
