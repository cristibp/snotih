import { CandlePoint } from '../api/types';

export interface ChartMeasureResult {
  startIndex: number;
  endIndex: number;
  startPrice: number;
  endPrice: number;
  startTimestamp: number;
  endTimestamp: number;
  deltaY: number;
  percentChange: number;
  deltaMs: number;
  barsCount: number;
  isPositive: boolean;
  deltaYLabel: string;
  percentLabel: string;
  deltaXLabel: string;
}

function formatMeasurePrice(value: number): string {
  const abs = Math.abs(value);
  if (abs > 0 && abs < 1) {
    return value.toFixed(4);
  }
  return value.toFixed(2);
}

/**
 * Formats a millisecond duration into a compact, human-readable span label
 * (e.g. "45m", "3h 20m", "12d 4h", "4M 10d", "2Y 3M").
 */
export function formatMeasureDuration(deltaMs: number): string {
  const absMs = Math.max(0, Math.abs(deltaMs));
  const totalSeconds = Math.round(absMs / 1000);
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }

  const totalMinutes = Math.round(absMs / 60_000);
  if (totalMinutes < 60) {
    return `${totalMinutes}m`;
  }

  const totalHours = Math.floor(absMs / 3_600_000);
  const remMinutes = Math.round((absMs % 3_600_000) / 60_000);
  if (totalHours < 24) {
    return remMinutes > 0 && remMinutes < 60 ? `${totalHours}h ${remMinutes}m` : `${totalHours}h`;
  }

  const totalDays = Math.floor(absMs / 86_400_000);
  const remHours = Math.round((absMs % 86_400_000) / 3_600_000);
  if (totalDays < 30) {
    return remHours > 0 && remHours < 24 ? `${totalDays}d ${remHours}h` : `${totalDays}d`;
  }

  const totalMonths = Math.floor(totalDays / 30);
  const remDays = totalDays % 30;
  if (totalMonths < 12) {
    return remDays > 0 ? `${totalMonths}M ${remDays}d` : `${totalMonths}M`;
  }

  const years = Math.floor(totalDays / 365);
  const remMonths = Math.floor((totalDays % 365) / 30);
  return remMonths > 0 ? `${years}Y ${remMonths}M` : `${years}Y`;
}

/**
 * Computes TradingView-style ruler metrics between two candle indices.
 */
export function computeChartMeasurement(
  candles: CandlePoint[],
  startIndex: number,
  endIndex: number,
  currencySymbol = ''
): ChartMeasureResult | null {
  if (!candles || candles.length === 0) return null;
  const clampedStart = Math.max(0, Math.min(candles.length - 1, startIndex));
  const clampedEnd = Math.max(0, Math.min(candles.length - 1, endIndex));

  const startCandle = candles[clampedStart];
  const endCandle = candles[clampedEnd];
  if (!startCandle || !endCandle) return null;

  const startPrice = startCandle.close;
  const endPrice = endCandle.close;
  const deltaY = endPrice - startPrice;
  const percentChange = startPrice !== 0 ? (deltaY / startPrice) * 100 : 0;
  const deltaMs = endCandle.timestamp - startCandle.timestamp;
  const barsCount = Math.abs(clampedEnd - clampedStart);
  const isPositive = deltaY >= 0;
  const sign = isPositive ? '+' : '-';

  const absDeltaStr = formatMeasurePrice(Math.abs(deltaY));
  const deltaYLabel = `${sign}${currencySymbol}${absDeltaStr}`;
  const pctSign = percentChange >= 0 ? '+' : '';
  const percentLabel = `${pctSign}${percentChange.toFixed(2)}%`;
  const spanLabel = formatMeasureDuration(deltaMs);
  const deltaXLabel = `${spanLabel} · ${barsCount} ${barsCount === 1 ? 'bar' : 'bars'}`;

  return {
    startIndex: clampedStart,
    endIndex: clampedEnd,
    startPrice,
    endPrice,
    startTimestamp: startCandle.timestamp,
    endTimestamp: endCandle.timestamp,
    deltaY,
    percentChange,
    deltaMs,
    barsCount,
    isPositive,
    deltaYLabel,
    percentLabel,
    deltaXLabel,
  };
}
