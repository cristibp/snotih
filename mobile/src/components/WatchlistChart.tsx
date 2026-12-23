import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  LayoutChangeEvent,
  Platform,
  StyleSheet,
  Text,
} from 'react-native';
import { ScrollView, TouchableOpacity, View } from '../compat/layout';
import Svg, {
  Circle,
  Defs,
  G,
  LinearGradient,
  Line,
  Path,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import { fetchWatchlistHistory } from '../api/client';
import { CandlePoint, MarketEvent, MarketQuote, WatchlistVolumeSummary } from '../api/types';
import { computeChartMeasurement } from '../services/chartMeasure';
import { computePeriodChange } from '../services/periodChange';
import { getPriceDecimals } from '../services/priceFormat';
import { useDevice } from '../context/DeviceContext';
import { useTheme } from '../theme/ThemeContext';
import ClockBatteryBadges from './ClockBatteryBadges';
import CompositeScoreButton from './CompositeScoreButton';
import WatchlistVolumeMetrics, { formatVolume } from './WatchlistVolumeMetrics';

interface WatchlistChartProps {
  symbol: string;
  quote?: MarketQuote;
  isPinned?: boolean;
  onTogglePin?: (symbol: string) => void;
  isKiosk?: boolean;
  onToggleKiosk?: (enable?: boolean) => void;
  isLoopMode?: boolean;
  isLoopPaused?: boolean;
  loopIntervalSec?: number;
  loopSecondsLeft?: number;
  onToggleLoop?: (enable?: boolean) => void;
  onToggleLoopPause?: () => void;
  onCycleLoopInterval?: () => void;
  favorites?: string[];
  onSelectSymbol?: (symbol: string) => void;
  countdown?: number;
  isRefreshing?: boolean;
  onManualRefresh?: () => void;
  onPricePress?: (symbol: string, quote?: MarketQuote, price?: number) => void;
  onCalculateScore?: (symbol: string) => void;
  calculatingScoreSymbol?: string | null;
}

const TIMEFRAMES = [
  { label: '1D', range: '1d', interval: '5m' },
  { label: '5D', range: '5d', interval: '15m' },
  { label: '1M', range: '1mo', interval: '1d' },
  { label: '1Y', range: '1y', interval: '1d' },
  { label: '3Y', range: '3y', interval: '1wk' },
  { label: '5Y', range: '5y', interval: '1wk' },
  { label: '10Y', range: '10y', interval: '1wk' },
];

export default function WatchlistChart({
  symbol,
  quote,
  isPinned = false,
  onTogglePin,
  isKiosk = false,
  onToggleKiosk,
  isLoopMode = false,
  isLoopPaused = false,
  loopIntervalSec = 15,
  loopSecondsLeft,
  onToggleLoop,
  onToggleLoopPause,
  onCycleLoopInterval,
  favorites,
  onSelectSymbol,
  countdown,
  isRefreshing,
  onManualRefresh,
  onPricePress,
  onCalculateScore,
  calculatingScoreSymbol,
}: WatchlistChartProps) {
  const { colors, isBlack } = useTheme();
  const { isMobile } = useDevice();
  const [selectedTf, setSelectedTf] = useState<string>('1D');
  const [candles, setCandles] = useState<CandlePoint[]>([]);
  const [volumeSummary, setVolumeSummary] = useState<WatchlistVolumeSummary | null>(null);
  const [marketEvents, setMarketEvents] = useState<MarketEvent[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [containerWidth, setContainerWidth] = useState<number>(500);
  const [containerHeight, setContainerHeight] = useState<number>(isKiosk ? 360 : 310);
  const [touchIndex, setTouchIndex] = useState<number | null>(null);
  const [isRulerMode, setIsRulerMode] = useState<boolean>(false);
  const [measureRange, setMeasureRange] = useState<{ startIndex: number; endIndex: number } | null>(null);
  const [isDraggingMeasure, setIsDraggingMeasure] = useState<boolean>(false);
  const chartWrapperRef = useRef<View>(null);
  const lastHistoryKeyRef = useRef<string | null>(null);
  const dragStartXRef = useRef<number | null>(null);
  const hasDraggedMeasureRef = useRef<boolean>(false);

  const activeTfConfig = TIMEFRAMES.find((t) => t.label === selectedTf) || TIMEFRAMES[0];

  // Refresh history and session volume when the symbol, timeframe or polled quote changes.
  useEffect(() => {
    let isMounted = true;
    const historyKey = `${symbol}_${activeTfConfig.range}_${activeTfConfig.interval}`;
    const isRefresh = lastHistoryKeyRef.current === historyKey;
    lastHistoryKeyRef.current = historyKey;
    if (!isRefresh) {
      setIsLoading(true);
      setCandles([]);
      setVolumeSummary(null);
      setMarketEvents([]);
      setTouchIndex(null);
      setMeasureRange(null);
      setIsDraggingMeasure(false);
    }

    fetchWatchlistHistory(
      symbol,
      activeTfConfig.range,
      activeTfConfig.interval,
      isRefresh,
      activeTfConfig.range === '1d' || activeTfConfig.range === '5d'
    )
      .then((data) => {
        if (isMounted) {
          setCandles(data.candles || []);
          setVolumeSummary(data.volumeSummary ?? null);
          setMarketEvents(data.events ?? []);
        }
      })
      .catch((err) => {
        console.warn(`Eroare la fetch candles pentru ${symbol}:`, err);
        if (isMounted) {
          setCandles([]);
          setVolumeSummary(null);
          setMarketEvents([]);
        }
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [symbol, activeTfConfig.range, activeTfConfig.interval, quote]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    if (w > 0 && Math.abs(w - containerWidth) > 5) {
      setContainerWidth(w);
    }
    if (h > 0 && Math.abs(h - containerHeight) > 5) {
      setContainerHeight(h);
    }
  };

  const isCompactWidth = containerWidth < 460;
  const baseChartHeight = isKiosk
    ? Math.max(250, Math.min(containerHeight - (favorites && favorites.length > 1 ? 140 : 110), 520))
    : containerHeight > 340
      ? Math.max(200, Math.min(containerHeight - (isCompactWidth ? 150 : 115), 450))
      : 210;
  const chartHeight = selectedTf === '1Y'
    ? Math.max(170, Math.min(baseChartHeight, containerHeight - (isCompactWidth ? 170 : 125)))
    : Math.max(130, baseChartHeight - (selectedTf === '1D' || selectedTf === '5D' ? 78 : 0));

  const currentFavIndex = favorites ? favorites.indexOf(symbol) : -1;
  const hasFavNavigation = Boolean(favorites && favorites.length > 1 && onSelectSymbol);

  const handlePrevSymbol = () => {
    if (!favorites || favorites.length <= 1 || !onSelectSymbol) return;
    const prevIdx = (currentFavIndex - 1 + favorites.length) % favorites.length;
    onSelectSymbol(favorites[prevIdx]);
  };

  const handleNextSymbol = () => {
    if (!favorites || favorites.length <= 1 || !onSelectSymbol) return;
    const nextIdx = (currentFavIndex + 1) % favorites.length;
    onSelectSymbol(favorites[nextIdx]);
  };

  // Formatare etichete de timp pentru axa X
  const formatTimeLabel = (timestamp: number, tf: string): string => {
    const d = new Date(timestamp);
    if (tf === '1D') {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    }
    if (tf === '5D') {
      return `${d.getDate()}/${d.getMonth() + 1} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}`;
    }
    if (tf === '1M') {
      const months = ['Ian', 'Feb', 'Mar', 'Apr', 'Mai', 'Iun', 'Iul', 'Aug', 'Sep', 'Oct', 'Noi', 'Dec'];
      return `${d.getDate()} ${months[d.getMonth()]}`;
    }
    const months = ['Ian', 'Feb', 'Mar', 'Apr', 'Mai', 'Iun', 'Iul', 'Aug', 'Sep', 'Oct', 'Noi', 'Dec'];
    return `${months[d.getMonth()]} '${String(d.getFullYear()).slice(2)}`;
  };

  const formatFullTime = (timestamp: number): string => {
    const d = new Date(timestamp);
    const months = ['Ian', 'Feb', 'Mar', 'Apr', 'Mai', 'Iun', 'Iul', 'Aug', 'Sep', 'Oct', 'Noi', 'Dec'];
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}, ${timeStr}`;
  };

  const hasIntradayCandles = useMemo(() => {
    if (candles.length < 2) return false;
    for (let i = 1; i < candles.length; i++) {
      const diff = Math.abs(candles[i].timestamp - candles[i - 1].timestamp);
      if (diff > 0 && diff < 20 * 60 * 60 * 1000) {
        return true;
      }
    }
    return false;
  }, [candles]);

  const formatTooltipTime = (timestamp: number, tf: string): string => {
    const d = new Date(timestamp);
    const months = ['Ian', 'Feb', 'Mar', 'Apr', 'Mai', 'Iun', 'Iul', 'Aug', 'Sep', 'Oct', 'Noi', 'Dec'];
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    if (tf === '1D') {
      return `${timeStr} • ${d.getDate()} ${months[d.getMonth()]}`;
    }
    if (tf === '5D') {
      return `${d.getDate()} ${months[d.getMonth()]}, ${timeStr}`;
    }
    if (hasIntradayCandles) {
      return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}, ${timeStr}`;
    }
    return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
  };

  // Calcule geometrice pentru SVG
  const paddingLeft = isCompactWidth ? 36 : 48;
  const paddingRight = isKiosk ? 36 : 14;
  const paddingTop = 14;
  const paddingBottom = 24;
  const svgWidth = Math.max(containerWidth - 24, 100);
  const plotWidth = Math.max(svgWidth - paddingLeft - paddingRight, 100);
  const showYearlyVolume = selectedTf === '1Y';
  const volumeSectionHeight = showYearlyVolume ? 80 : 0;
  const plotHeight = Math.max(chartHeight - paddingTop - paddingBottom - volumeSectionHeight, 50);
  const volumePlotTop = paddingTop + plotHeight + paddingBottom + 20;
  const volumePlotHeight = 54;
  const maxVolume = useMemo(() => Math.max(0, ...candles.map((candle) => (
    Number.isFinite(candle.volume) && candle.volume > 0 ? candle.volume : 0
  ))), [candles]);

  const { points, minVal, maxVal, isUpTrend, svgLinePath, svgAreaPath } = useMemo(() => {
    if (!candles || candles.length < 2) {
      return {
        points: [],
        minVal: 0,
        maxVal: 0,
        isUpTrend: true,
        svgLinePath: '',
        svgAreaPath: '',
      };
    }

    const values = candles.map((c) => c.close);
    let min = Math.min(...values);
    let max = Math.max(...values);

    if (min === max) {
      min = min * 0.99;
      max = max * 1.01;
    }

    const valRange = max - min;
    const firstVal = values[0];
    const lastVal = values[values.length - 1];
    const isUp = lastVal >= firstVal;

    const pts = candles.map((c, i) => {
      const x = paddingLeft + (i / (candles.length - 1)) * plotWidth;
      const y = paddingTop + plotHeight - ((c.close - min) / valRange) * plotHeight;
      return { x, y, candle: c };
    });

    let line = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 1; i < pts.length; i++) {
      line += ` L ${pts[i].x} ${pts[i].y}`;
    }

    const area = `${line} L ${pts[pts.length - 1].x} ${paddingTop + plotHeight} L ${pts[0].x} ${paddingTop + plotHeight} Z`;

    return {
      points: pts,
      minVal: min,
      maxVal: max,
      isUpTrend: isUp,
      svgLinePath: line,
      svgAreaPath: area,
    };
  }, [candles, plotWidth, plotHeight]);

  // Dimensiuni adaptive pentru punctele de pe grafic
  const { dotRadius, dotStrokeWidth, activeDotRadius } = useMemo(() => {
    const len = points.length;
    if (len <= 30) {
      return { dotRadius: 4, dotStrokeWidth: 1.8, activeDotRadius: 6.5 };
    }
    if (len <= 65) {
      return { dotRadius: 3, dotStrokeWidth: 1.5, activeDotRadius: 5.5 };
    }
    if (len <= 110) {
      return { dotRadius: 2.2, dotStrokeWidth: 1.2, activeDotRadius: 5 };
    }
    return { dotRadius: 1.6, dotStrokeWidth: 0.9, activeDotRadius: 4.5 };
  }, [points.length]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !measureRange) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMeasureRange(null);
        setIsDraggingMeasure(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [measureRange]);

  const getPointIndexFromEvent = (evt: any): { idx: number; locX: number } | null => {
    if (!points || points.length === 0) return null;

    let locX: number | undefined;
    const clientX = evt?.nativeEvent?.clientX ?? evt?.clientX;

    if (clientX !== undefined && chartWrapperRef.current) {
      // @ts-ignore
      const node = chartWrapperRef.current as any;
      const rect = typeof node.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : null;
      if (rect) {
        locX = clientX - rect.left;
      }
    }

    if (locX === undefined) {
      locX = evt?.nativeEvent?.locationX ?? evt?.nativeEvent?.offsetX;
    }

    if (locX === undefined || isNaN(locX)) return null;

    const clampedX = Math.max(paddingLeft, Math.min(paddingLeft + plotWidth, locX));
    const ratio = (clampedX - paddingLeft) / plotWidth;
    const rawIdx = Math.round(ratio * (points.length - 1));
    const idx = Math.max(0, Math.min(points.length - 1, rawIdx));
    return { idx, locX: clampedX };
  };

  // Touch / mouse handler pentru interactiune si scrubbing
  const handleTouch = (evt: any) => {
    if (isDraggingMeasure || measureRange) return;
    const res = getPointIndexFromEvent(evt);
    if (!res) return;
    setTouchIndex(res.idx);
  };

  const handleMeasureMouseDown = (evt: any) => {
    if (points.length < 2) return;
    const res = getPointIndexFromEvent(evt);
    if (!res) return;
    dragStartXRef.current = res.locX;
    hasDraggedMeasureRef.current = false;
    setIsDraggingMeasure(true);
    setMeasureRange({ startIndex: res.idx, endIndex: res.idx });
    setTouchIndex(null);
  };

  const handleMeasureMouseMove = (evt: any) => {
    if (isDraggingMeasure) {
      const res = getPointIndexFromEvent(evt);
      if (!res) return;
      if (dragStartXRef.current !== null && Math.abs(res.locX - dragStartXRef.current) > 3) {
        hasDraggedMeasureRef.current = true;
      }
      setMeasureRange((prev) => (prev ? { ...prev, endIndex: res.idx } : null));
      return;
    }
    handleTouch(evt);
  };

  const handleMeasureMouseUp = () => {
    if (!isDraggingMeasure) return;
    setIsDraggingMeasure(false);
    if (!hasDraggedMeasureRef.current) {
      setMeasureRange(null);
    }
  };

  const handleChartTouchStart = (evt: any) => {
    if (isRulerMode && points.length >= 2) {
      const res = getPointIndexFromEvent(evt);
      if (!res) return;
      dragStartXRef.current = res.locX;
      hasDraggedMeasureRef.current = false;
      setIsDraggingMeasure(true);
      setMeasureRange({ startIndex: res.idx, endIndex: res.idx });
      setTouchIndex(null);
      return;
    }
    handleTouch(evt);
  };

  const handleChartTouchMove = (evt: any) => {
    if (isRulerMode && isDraggingMeasure) {
      const res = getPointIndexFromEvent(evt);
      if (!res) return;
      hasDraggedMeasureRef.current = true;
      setMeasureRange((prev) => (prev ? { ...prev, endIndex: res.idx } : null));
      return;
    }
    handleTouch(evt);
  };

  const handleChartTouchEnd = () => {
    if (isRulerMode && isDraggingMeasure) {
      setIsDraggingMeasure(false);
      if (!hasDraggedMeasureRef.current) {
        setMeasureRange(null);
      }
    }
  };

  const activePoint = touchIndex !== null && points[touchIndex] ? points[touchIndex] : null;
  const volumeCandle = activePoint?.candle ?? candles[candles.length - 1];
  const selectedVolume = volumeCandle && Number.isFinite(volumeCandle.volume) && volumeCandle.volume >= 0
    ? volumeCandle.volume : null;

  // Calcul pret si variatii curente sau la atingere
  const displayPrice = activePoint
    ? activePoint.candle.close
    : quote?.price ?? (candles.length > 0 ? candles[candles.length - 1].close : 0);

  const { change: displayChange, changePercent: displayChangePercent } = computePeriodChange({
    periodLabel: selectedTf,
    candles,
    quote,
    hoverPrice: activePoint?.candle.close,
  });

  const isPositive = displayChange >= 0;
  const accentColor = (selectedTf !== '1D' || activePoint)
    ? (isPositive ? '#10B981' : '#EF4444')
    : (isUpTrend ? '#10B981' : '#EF4444');
  const currencySymbol = quote?.currency === 'EUR' ? '€' : quote?.currency === 'USD' ? '$' : '';

  const activeMeasurement = useMemo(() => {
    if (!measureRange || candles.length < 2) return null;
    if (measureRange.startIndex === measureRange.endIndex && !isDraggingMeasure) return null;
    return computeChartMeasurement(
      candles,
      measureRange.startIndex,
      measureRange.endIndex,
      currencySymbol
    );
  }, [measureRange, candles, currencySymbol, isDraggingMeasure]);

  // Etichete X-axis de timp
  const xTicks = useMemo(() => {
    if (points.length < 2) return [];
    const count = Math.min(5, points.length);
    const step = (points.length - 1) / (count - 1);
    return Array.from({ length: count }, (_, i) => {
      const idx = Math.min(points.length - 1, Math.round(i * step));
      return {
        idx,
        x: points[idx].x,
        label: formatTimeLabel(points[idx].candle.timestamp, selectedTf),
      };
    });
  }, [points, selectedTf]);

  // Niveluri Y-axis de pret
  const yTicks = useMemo(() => {
    if (minVal === maxVal || minVal === 0) return [];
    const range = maxVal - minVal;
    return [
      { val: maxVal, y: paddingTop },
      { val: minVal + range * 0.66, y: paddingTop + plotHeight * 0.34 },
      { val: minVal + range * 0.33, y: paddingTop + plotHeight * 0.67 },
      { val: minVal, y: paddingTop + plotHeight },
    ];
  }, [minVal, maxVal, paddingTop, plotHeight]);

  // Pozitie linia de referinta a inchiderii precedente
  const prevCloseY = useMemo(() => {
    const pc = quote?.previousClose;
    if (!pc || pc < minVal || pc > maxVal || minVal === maxVal) return null;
    return paddingTop + plotHeight - ((pc - minVal) / (maxVal - minVal)) * plotHeight;
  }, [quote?.previousClose, minVal, maxVal, paddingTop, plotHeight]);

  // Compute event line positions (dividends & earnings) for 1M and 1Y timeframes
  const eventLines = useMemo(() => {
    if (marketEvents.length === 0 || points.length < 2) return [];
    if (selectedTf !== '1M' && selectedTf !== '1Y') return [];

    const firstTs = points[0].candle.timestamp;
    const lastTs = points[points.length - 1].candle.timestamp;

    return marketEvents
      .map((event) => {
        // Convert event date (YYYY-MM-DD) to a timestamp at noon UTC
        const eventTs = new Date(event.date + 'T12:00:00Z').getTime();

        // Only include events that fall within the chart range
        if (eventTs < firstTs || eventTs > lastTs) return null;

        // Interpolate the X position
        const ratio = (eventTs - firstTs) / (lastTs - firstTs);
        const x = paddingLeft + ratio * plotWidth;

        // For dividend events, compute percentage relative to the stock price on that date
        let dividendPct: number | null = null;
        if (event.type === 'dividend' && typeof event.amount === 'number' && event.amount > 0) {
          let closestPt = points[0];
          let minDiff = Math.abs(points[0].candle.timestamp - eventTs);
          for (let j = 1; j < points.length; j++) {
            const diff = Math.abs(points[j].candle.timestamp - eventTs);
            if (diff < minDiff) {
              minDiff = diff;
              closestPt = points[j];
            }
          }
          const refPrice = closestPt.candle.close;
          if (refPrice > 0) {
            dividendPct = (event.amount / refPrice) * 100;
          }
        }

        return { ...event, x, dividendPct };
      })
      .filter(Boolean) as (MarketEvent & { x: number; dividendPct: number | null })[];
  }, [marketEvents, points, selectedTf, paddingLeft, plotWidth]);

  return (
    <View
      style={[
        styles.cardContainer,
        {
          backgroundColor: isBlack ? '#0F172A' : colors.card,
          borderColor: colors.cardBorder,
        },
      ]}
      onLayout={onLayout}
    >
      {/* Header bar: Symbol, Price, Time, Timeframes */}
      <View style={styles.headerRow}>
        <View style={styles.titleColumn}>
          <View style={styles.symbolBadgeRow}>
            <Text style={[styles.symbolTitle, { color: colors.text }]}>{symbol}</Text>
            {quote?.name && (
              <Text
                style={[styles.nameSubtitle, { color: colors.textMuted }]}
                numberOfLines={1}
              >
                {quote.name}
              </Text>
            )}
            {activePoint && !isMobile ? (
              <View style={[styles.activeTimeBadge, { backgroundColor: isBlack ? '#1E293B' : '#EFF6FF' }]}>
                <Text style={[styles.activeTimeText, { color: '#3B82F6' }]}>
                  🕒 {formatFullTime(activePoint.candle.timestamp)}
                </Text>
              </View>
            ) : !activePoint && quote?.timestamp ? (
              <Text style={[styles.nameSubtitle, { color: colors.textMuted }]}>
                • {new Date(quote.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </Text>
            ) : null}
          </View>

          <View style={styles.priceRow}>
            {onPricePress && displayPrice > 0 ? (
              <TouchableOpacity
                testID={`chart-header-price-${symbol}`}
                style={[
                  styles.priceShortcutBtn,
                  {
                    backgroundColor: isBlack
                      ? 'rgba(59, 130, 246, 0.14)'
                      : 'rgba(59, 130, 246, 0.08)',
                  },
                ]}
                onPress={() => onPricePress(symbol, quote, displayPrice)}
                activeOpacity={0.7}
                hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                accessibilityRole="button"
                accessibilityLabel={`Setează trigger de preț pentru ${symbol}`}
                {...(Platform.OS === 'web'
                  ? ({ title: `Setează trigger de preț pentru ${symbol}` } as any)
                  : {})}
              >
                <Text style={[styles.priceLarge, { color: colors.text }]}>
                  {`${currencySymbol}${displayPrice.toFixed(getPriceDecimals(symbol))}`}
                </Text>
              </TouchableOpacity>
            ) : (
              <Text style={[styles.priceLarge, { color: colors.text }]}>
                {displayPrice > 0 ? `${currencySymbol}${displayPrice.toFixed(getPriceDecimals(symbol))}` : '...'}
              </Text>
            )}
            <View
              style={[
                styles.changeBadge,
                {
                  backgroundColor: isPositive
                    ? 'rgba(16, 185, 129, 0.15)'
                    : 'rgba(239, 68, 68, 0.15)',
                },
              ]}
            >
              <Text
                style={[
                  styles.changeText,
                  { color: isPositive ? '#10B981' : '#EF4444' },
                ]}
              >
                {isPositive ? '+' : ''}
                {displayChange.toFixed(getPriceDecimals(symbol))} ({isPositive ? '+' : ''}
                {displayChangePercent.toFixed(2)}%)
              </Text>
            </View>

            {onCalculateScore && (
              <CompositeScoreButton
                symbol={symbol}
                onPress={onCalculateScore}
                isLoading={calculatingScoreSymbol === symbol}
              />
            )}

            {activePoint && (
              <Text style={[styles.activeDetailsText, { color: colors.textMuted }]}>
                O: {activePoint.candle.open.toFixed(getPriceDecimals(symbol))} | H: {activePoint.candle.high.toFixed(getPriceDecimals(symbol))} | L: {activePoint.candle.low.toFixed(getPriceDecimals(symbol))}
              </Text>
            )}
          </View>
        </View>

        {/* Timeframe selector tabs & Kiosk Button */}
        <View style={styles.headerRightArea}>
          {onTogglePin && (
            <TouchableOpacity
              testID="watchlist-detail-pin-toggle"
              style={[
                styles.kioskBtn,
                isPinned
                  ? {
                    backgroundColor: 'rgba(59, 130, 246, 0.22)',
                    borderColor: '#3B82F6',
                  }
                  : {
                    backgroundColor: isBlack ? '#1E293B' : '#E2E8F0',
                    borderColor: colors.cardBorder,
                  },
              ]}
              onPress={() => onTogglePin(symbol)}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={isPinned ? `Anulează fixarea ${symbol}` : `Fixează ${symbol} la început`}
            >
              <Text style={[styles.kioskBtnText, { opacity: isPinned ? 1 : 0.55 }]}>
                📌
              </Text>
            </TouchableOpacity>
          )}

          <View style={[styles.tfSelector, { backgroundColor: isBlack ? '#1E293B' : '#E2E8F0' }]}>
            {TIMEFRAMES.map((tf) => {
              const isSelected = selectedTf === tf.label;
              return (
                <TouchableOpacity
                  key={tf.label}
                  style={[
                    styles.tfButton,
                    isSelected && [
                      styles.tfButtonActive,
                      { backgroundColor: isBlack ? '#334155' : '#FFFFFF' },
                    ],
                  ]}
                  onPress={() => setSelectedTf(tf.label)}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[
                      styles.tfText,
                      {
                        color: isSelected ? '#3B82F6' : colors.textMuted,
                        fontWeight: isSelected ? '700' : '600',
                      },
                    ]}
                  >
                    {tf.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <TouchableOpacity
            testID="watchlist-ruler-toggle"
            style={[
              styles.kioskBtn,
              (isRulerMode || activeMeasurement)
                ? { backgroundColor: '#3B82F6', borderColor: '#3B82F6' }
                : { backgroundColor: isBlack ? '#1E293B' : '#E2E8F0', borderColor: colors.cardBorder },
            ]}
            onPress={() => {
              if (activeMeasurement && !isRulerMode) {
                setMeasureRange(null);
                setIsDraggingMeasure(false);
                return;
              }
              const next = !isRulerMode;
              setIsRulerMode(next);
              if (!next) {
                setMeasureRange(null);
                setIsDraggingMeasure(false);
              }
            }}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={
              activeMeasurement
                ? 'Șterge măsurarea riglei'
                : isRulerMode
                  ? 'Dezactivează rigla de măsurare'
                  : 'Activează rigla de măsurare'
            }
          >
            <Text
              style={[
                styles.kioskBtnText,
                { color: (isRulerMode || activeMeasurement) ? '#FFFFFF' : colors.text },
              ]}
            >
              {activeMeasurement ? '📏 ✕' : '📏'}
            </Text>
          </TouchableOpacity>

          {onToggleKiosk && !isKiosk && (
            <TouchableOpacity
              style={[
                styles.kioskBtn,
                { backgroundColor: isBlack ? '#1E293B' : '#E2E8F0', borderColor: colors.cardBorder },
              ]}
              onPress={() => onToggleKiosk(true)}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Ecran complet / Kiosk"
            >
              <Text style={[styles.kioskBtnText, { color: colors.text }]}>
                ⛶ Kiosk
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Kiosk / Loop Mode Bar with Favorite Quick Chips & Countdown */}
      {isKiosk && (
        <View style={styles.kioskBarWrapper}>
          <View style={[styles.kioskBar, { borderBottomColor: colors.cardBorder }]}>
            <View style={styles.kioskStatusRow}>
              <View
                style={[
                  styles.livePulseDot,
                  isLoopMode && isLoopPaused && { backgroundColor: '#F59E0B' },
                ]}
              />
              <Text
                style={[
                  styles.kioskLiveText,
                  isLoopMode && isLoopPaused && { color: '#F59E0B' },
                ]}
              >
                {isLoopMode ? (isLoopPaused ? 'LOOP PAUZĂ' : 'LOOP LIVE') : 'KIOSK LIVE'}
              </Text>

              {isLoopMode && favorites && favorites.length > 0 && currentFavIndex >= 0 && (
                <View style={[styles.kioskCountdownPill, { backgroundColor: isBlack ? '#1E293B' : '#F1F5F9' }]}>
                  <Text style={[styles.kioskCountdownText, { color: colors.text }]}>
                    {currentFavIndex + 1}/{favorites.length}
                  </Text>
                </View>
              )}

              {isLoopMode && hasFavNavigation && onToggleLoopPause && (
                <TouchableOpacity
                  testID="watchlist-loop-pause-btn"
                  style={[
                    styles.kioskCountdownPill,
                    {
                      backgroundColor: isLoopPaused
                        ? 'rgba(245, 158, 11, 0.2)'
                        : 'rgba(59, 130, 246, 0.18)',
                    },
                  ]}
                  onPress={onToggleLoopPause}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={isLoopPaused ? 'Reia rotația Loop' : 'Pune pe pauză rotația Loop'}
                >
                  <Text
                    style={[
                      styles.kioskCountdownText,
                      { color: isLoopPaused ? '#F59E0B' : '#3B82F6', fontWeight: '700' },
                    ]}
                  >
                    {isLoopPaused ? '▶ Reia' : '⏸ Pauză'}
                  </Text>
                </TouchableOpacity>
              )}

              {isLoopMode && hasFavNavigation && onCycleLoopInterval && (
                <TouchableOpacity
                  testID="watchlist-loop-interval-btn"
                  style={[styles.kioskCountdownPill, { backgroundColor: isBlack ? '#1E293B' : '#F1F5F9' }]}
                  onPress={onCycleLoopInterval}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={`Schimbă intervalul Loop (curent ${loopIntervalSec}s)`}
                >
                  <Text style={[styles.kioskCountdownText, { color: colors.textMuted, fontWeight: '700' }]}>
                    {isLoopPaused || loopSecondsLeft === undefined
                      ? `⏱ ${loopIntervalSec}s`
                      : `↻ ${loopSecondsLeft}/${loopIntervalSec}s`}
                  </Text>
                </TouchableOpacity>
              )}

              {!isLoopMode && hasFavNavigation && onToggleLoop && (
                <TouchableOpacity
                  testID="watchlist-kiosk-start-loop-btn"
                  style={[styles.kioskCountdownPill, { backgroundColor: 'rgba(59, 130, 246, 0.18)' }]}
                  onPress={() => onToggleLoop(true)}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel="Pornește rotația Loop prin companiile din watchlist"
                >
                  <Text style={[styles.kioskCountdownText, { color: '#3B82F6', fontWeight: '700' }]}>
                    ↻ Loop
                  </Text>
                </TouchableOpacity>
              )}

              {countdown !== undefined && (
                <TouchableOpacity
                  style={[styles.kioskCountdownPill, { backgroundColor: isBlack ? '#1E293B' : '#F1F5F9' }]}
                  onPress={onManualRefresh}
                  activeOpacity={0.7}
                  accessibilityLabel="Actualizare manuală"
                >
                  <Text style={[styles.kioskCountdownText, { color: isRefreshing ? '#3B82F6' : colors.textMuted }]}>
                    {isRefreshing ? '🔄 Se actualizează...' : `🔄 ${countdown}s`}
                  </Text>
                </TouchableOpacity>
              )}
              <ClockBatteryBadges
                showClock={containerWidth >= 340}
                showBattery={isKiosk && containerWidth >= 420}
                isKiosk={isKiosk}
              />
            </View>

            {hasFavNavigation && favorites && (
              <View style={styles.kioskNavRow}>
                <TouchableOpacity
                  style={[styles.kioskArrowBtn, { backgroundColor: isBlack ? '#1E293B' : '#E2E8F0' }]}
                  onPress={handlePrevSymbol}
                  activeOpacity={0.7}
                  accessibilityLabel="Simbolul anterior"
                >
                  <Text style={[styles.kioskArrowText, { color: colors.text }]}>‹</Text>
                </TouchableOpacity>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.kioskChipsContainer}
                >
                  {favorites.map((sym) => {
                    const isCurrent = sym === symbol;
                    return (
                      <TouchableOpacity
                        key={sym}
                        style={[
                          styles.kioskSymbolChip,
                          isCurrent
                            ? { backgroundColor: '#3B82F6', borderColor: '#3B82F6' }
                            : { backgroundColor: isBlack ? '#1E293B' : '#F1F5F9', borderColor: colors.cardBorder },
                        ]}
                        onPress={() => onSelectSymbol!(sym)}
                        activeOpacity={0.7}
                      >
                        <Text
                          style={[
                            styles.kioskSymbolChipText,
                            { color: isCurrent ? '#FFFFFF' : colors.textMuted },
                            isCurrent && { fontWeight: '800' },
                          ]}
                        >
                          {sym}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                <TouchableOpacity
                  style={[styles.kioskArrowBtn, { backgroundColor: isBlack ? '#1E293B' : '#E2E8F0' }]}
                  onPress={handleNextSymbol}
                  activeOpacity={0.7}
                  accessibilityLabel="Simbolul următor"
                >
                  <Text style={[styles.kioskArrowText, { color: colors.text }]}>›</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {isLoopMode && hasFavNavigation && loopIntervalSec > 0 && (
            <View
              style={[
                styles.loopProgressTrack,
                { backgroundColor: isBlack ? '#1E293B' : '#E2E8F0' },
              ]}
            >
              <View
                style={[
                  styles.loopProgressFill,
                  {
                    backgroundColor: isLoopPaused ? '#F59E0B' : '#3B82F6',
                    width: `${Math.max(
                      0,
                      Math.min(
                        100,
                        ((loopIntervalSec - (loopSecondsLeft ?? loopIntervalSec)) / loopIntervalSec) * 100
                      )
                    )}%`,
                  },
                ]}
              />
            </View>
          )}
        </View>
      )}

      {/* Chart Canvas Area */}
      <View
        testID="watchlist-chart-canvas"
        ref={chartWrapperRef}
        style={[
          styles.chartWrapper,
          { height: chartHeight },
          Platform.OS === 'web'
            ? ({
              userSelect: 'none',
              cursor: isRulerMode || isDraggingMeasure ? 'crosshair' : 'default',
            } as any)
            : null,
        ]}
        onTouchStart={handleChartTouchStart}
        onTouchMove={handleChartTouchMove}
        onTouchEnd={handleChartTouchEnd}
        // @ts-ignore
        onMouseDown={handleMeasureMouseDown}
        // @ts-ignore
        onMouseMove={handleMeasureMouseMove}
        // @ts-ignore
        onMouseUp={handleMeasureMouseUp}
        // @ts-ignore
        onMouseEnter={handleTouch}
        // @ts-ignore
        onMouseLeave={() => {
          setTouchIndex(null);
          if (isDraggingMeasure) {
            setIsDraggingMeasure(false);
            if (!hasDraggedMeasureRef.current) {
              setMeasureRange(null);
            }
          }
        }}
      >
        {isLoading ? (
          <View style={[styles.loadingContainer, { height: chartHeight }]}>
            <ActivityIndicator size="small" color="#3B82F6" />
            <Text style={[styles.loadingText, { color: colors.textMuted }]}>
              Se încarcă datele graficului...
            </Text>
          </View>
        ) : candles.length < 2 ? (
          <View style={[styles.emptyContainer, { height: chartHeight }]}>
            <Text style={[styles.emptyText, { color: colors.textMuted }]}>
              Nu sunt suficiente date istorice pentru {symbol}
            </Text>
          </View>
        ) : (
          <Svg width={svgWidth} height={chartHeight}>
            <Defs>
              <LinearGradient id="chartGradient" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0%" stopColor={accentColor} stopOpacity="0.35" />
                <Stop offset="100%" stopColor={accentColor} stopOpacity="0.0" />
              </LinearGradient>
            </Defs>

            {/* Gridlines orizontale Y-axis: Preturi */}
            {yTicks.map((tick, i) => (
              <G key={`ytick-${i}`} pointerEvents="none">
                <Line
                  x1={paddingLeft}
                  y1={tick.y}
                  x2={paddingLeft + plotWidth}
                  y2={tick.y}
                  stroke={isBlack ? '#1E293B' : '#E2E8F0'}
                  strokeWidth={1}
                  strokeDasharray="4,4"
                />
                <SvgText
                  x={paddingLeft - 6}
                  y={tick.y + 3}
                  fontSize="9"
                  fill={colors.textMuted}
                  textAnchor="end"
                  fontWeight="600"
                >
                  {tick.val.toFixed(getPriceDecimals(symbol))}
                </SvgText>
              </G>
            ))}

            {/* Linia de referinta inchidere precedenta */}
            {prevCloseY !== null && (
              <G key="prevCloseLine" pointerEvents="none">
                <Line
                  x1={paddingLeft}
                  y1={prevCloseY}
                  x2={paddingLeft + plotWidth}
                  y2={prevCloseY}
                  stroke="#94A3B8"
                  strokeWidth={1}
                  strokeDasharray="3,3"
                  opacity={0.7}
                />
                <SvgText
                  x={paddingLeft + plotWidth - 4}
                  y={prevCloseY - 3}
                  fontSize="8"
                  fill="#94A3B8"
                  textAnchor="end"
                  fontWeight="600"
                >
                  Ref: {quote?.previousClose?.toFixed(getPriceDecimals(symbol))}
                </SvgText>
              </G>
            )}

            {/* Vertical event lines (Dividends & Earnings) for 1M/1Y */}
            {eventLines.map((event, i) => {
              const isDividend = event.type === 'dividend';
              const lineColor = isDividend ? '#F59E0B' : '#8B5CF6'; // amber for dividends, purple for earnings
              const bgColor = isDividend ? '#78350F' : '#4C1D95';
              const shortDate = event.date.slice(5); // MM-DD
              const pctSuffix =
                isDividend && event.dividendPct !== null
                  ? ` (${event.dividendPct.toFixed(2)}%)`
                  : '';
              const labelText = `${shortDate} ${event.label}${pctSuffix}`;
              const badgeWidth = Math.max(58, labelText.length * 5.2 + 10);
              const badgeX = Math.max(
                paddingLeft,
                Math.min(event.x + 2, paddingLeft + plotWidth - badgeWidth)
              );
              // Offset overlapping labels vertically
              const labelY = paddingTop + 10 + (i % 3) * 16;

              return (
                <G key={`event-${event.type}-${event.date}-${i}`} pointerEvents="none">
                  {/* Vertical line */}
                  <Line
                    x1={event.x}
                    y1={paddingTop}
                    x2={event.x}
                    y2={paddingTop + plotHeight}
                    stroke={lineColor}
                    strokeWidth={1.5}
                    strokeDasharray="4,3"
                    opacity={0.75}
                  />
                  {/* Label badge background */}
                  <Rect
                    x={badgeX}
                    y={labelY - 9}
                    width={badgeWidth}
                    height={14}
                    rx={3}
                    fill={bgColor}
                    opacity={0.92}
                  />
                  {/* Label text */}
                  <SvgText
                    x={badgeX + 5}
                    y={labelY + 1}
                    fontSize="8"
                    fill="#FFFFFF"
                    fontWeight="700"
                  >
                    {labelText}
                  </SvgText>
                </G>
              );
            })}

            {/* Gridlines verticale X-axis: Timp / Ore */}
            {xTicks.map((tick, i) => (
              <G key={`xtick-${i}`} pointerEvents="none">
                <Line
                  x1={tick.x}
                  y1={paddingTop}
                  x2={tick.x}
                  y2={paddingTop + plotHeight}
                  stroke={isBlack ? '#1E293B' : '#E2E8F0'}
                  strokeWidth={1}
                  strokeDasharray="2,4"
                  opacity={0.6}
                />
                <SvgText
                  x={tick.x}
                  y={paddingTop + plotHeight + 14}
                  fontSize="9"
                  fill={colors.textMuted}
                  textAnchor="middle"
                  fontWeight="600"
                >
                  {tick.label}
                </SvgText>
              </G>
            ))}

            {/* Area fill sub curba */}
            <Path d={svgAreaPath} fill="url(#chartGradient)" pointerEvents="none" />

            {/* Linia principala de pret */}
            <Path
              d={svgLinePath}
              fill="none"
              stroke={accentColor}
              strokeWidth={2}
              pointerEvents="none"
            />

            {/* Puncte pe linia graficului pentru fiecare moment/lumanare */}
            {points.map((pt, i) => {
              const isHovered = touchIndex === i;
              return (
                <Circle
                  key={`dot-${i}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={isHovered ? activeDotRadius : dotRadius}
                  fill={isHovered ? accentColor : (isBlack ? '#0F172A' : '#FFFFFF')}
                  stroke={accentColor}
                  strokeWidth={isHovered ? 2.5 : dotStrokeWidth}
                  pointerEvents="none"
                />
              );
            })}

            {/* Daily volume bars share the price chart's dates and hover selection in 1Y. */}
            {showYearlyVolume && (
              <G pointerEvents="none">
                <SvgText
                  x={paddingLeft}
                  y={volumePlotTop - 8}
                  fontSize="9"
                  fontWeight="700"
                  fill={colors.textMuted}
                >
                  {isCompactWidth ? 'Volum zilnic' : 'Volum zilnic · 1Y'}
                </SvgText>
                <SvgText
                  x={paddingLeft + plotWidth}
                  y={volumePlotTop - 8}
                  fontSize="9"
                  fontWeight="700"
                  fill={colors.text}
                  textAnchor="end"
                >
                  {volumeCandle ? `${formatTooltipTime(volumeCandle.timestamp, '1Y')} · ${selectedVolume === null ? '—' : selectedVolume.toLocaleString('ro-RO')}` : '—'}
                </SvgText>
                <Line
                  x1={paddingLeft}
                  y1={volumePlotTop + volumePlotHeight}
                  x2={paddingLeft + plotWidth}
                  y2={volumePlotTop + volumePlotHeight}
                  stroke={colors.cardBorder}
                />
                <SvgText x={paddingLeft - 6} y={volumePlotTop + 7} fontSize="8" fill={colors.textMuted} textAnchor="end">
                  {formatVolume(maxVolume)}
                </SvgText>
                {maxVolume > 0 ? points.map((pt, index) => {
                  if (!Number.isFinite(pt.candle.volume) || pt.candle.volume <= 0) return null;
                  const barWidth = Math.max(0.5, Math.min(8, (plotWidth / (points.length - 1)) * 0.75));
                  const barHeight = Math.max(0.5, (pt.candle.volume / maxVolume) * volumePlotHeight);
                  return (
                    <Rect
                      key={`volume-${pt.candle.timestamp}`}
                      x={pt.x - barWidth / 2}
                      y={volumePlotTop + volumePlotHeight - barHeight}
                      width={barWidth}
                      height={barHeight}
                      fill={touchIndex === index ? (isBlack ? '#93C5FD' : '#1D4ED8') : '#3B82F6'}
                      opacity={touchIndex === index ? 1 : 0.65}
                    />
                  );
                }) : (
                  <SvgText
                    x={paddingLeft + plotWidth / 2}
                    y={volumePlotTop + volumePlotHeight / 2}
                    fontSize="10"
                    fill={colors.textMuted}
                    textAnchor="middle"
                  >
                    Fără volum raportat
                  </SvgText>
                )}
                {activePoint && (
                  <Line
                    x1={activePoint.x}
                    y1={volumePlotTop}
                    x2={activePoint.x}
                    y2={volumePlotTop + volumePlotHeight}
                    stroke="#3B82F6"
                    strokeDasharray="3,3"
                  />
                )}
              </G>
            )}

            {/* Zone interactive (hitboxes) la mouse over pe fiecare punct */}
            {points.map((pt, i) => {
              const colWidth = points.length > 1 ? Math.max(6, plotWidth / points.length) : plotWidth;
              return (
                <Rect
                  key={`hitbox-${i}`}
                  x={pt.x - colWidth / 2}
                  y={paddingTop}
                  width={colWidth}
                  height={showYearlyVolume ? volumePlotTop + volumePlotHeight - paddingTop : plotHeight}
                  fill="transparent"
                  // @ts-ignore
                  pointerEvents="all"
                  // @ts-ignore
                  onMouseEnter={() => {
                    if (!isDraggingMeasure && !measureRange) setTouchIndex(i);
                  }}
                  // @ts-ignore
                  onMouseMove={() => {
                    if (!isDraggingMeasure && !measureRange) setTouchIndex(i);
                  }}
                  onTouchStart={() => {
                    if (!isRulerMode && !isDraggingMeasure && !measureRange) setTouchIndex(i);
                  }}
                />
              );
            })}

            {/* Punct activ, crosshairs si tooltip la mouse over / scrubbing */}
            {activePoint && (() => {
              const priceText = `Preț: ${currencySymbol}${activePoint.candle.close.toFixed(getPriceDecimals(symbol))}`;
              const timeText = `🕒 ${formatTooltipTime(activePoint.candle.timestamp, selectedTf)}`;
              const tooltipWidth = Math.min(
                plotWidth - 4,
                Math.max(132, Math.max(priceText.length * 7.2, timeText.length * 6.2) + 20)
              );
              const tooltipHeight = 46;
              let tooltipX = activePoint.x - tooltipWidth / 2;
              if (tooltipX < paddingLeft + 2) {
                tooltipX = paddingLeft + 2;
              } else if (tooltipX + tooltipWidth > paddingLeft + plotWidth - 2) {
                tooltipX = paddingLeft + plotWidth - tooltipWidth - 2;
              }

              const isNearTop = activePoint.y - paddingTop < tooltipHeight + 14;
              const tooltipY = isNearTop
                ? activePoint.y + 12
                : activePoint.y - tooltipHeight - 12;

              const caretX = Math.max(tooltipX + 12, Math.min(tooltipX + tooltipWidth - 12, activePoint.x));
              const caretPath = isNearTop
                ? `M ${caretX - 6} ${tooltipY} L ${caretX} ${tooltipY - 6} L ${caretX + 6} ${tooltipY} Z`
                : `M ${caretX - 6} ${tooltipY + tooltipHeight} L ${caretX} ${tooltipY + tooltipHeight + 6} L ${caretX + 6} ${tooltipY + tooltipHeight} Z`;

              return (
                <G key="active-crosshair-tooltip" pointerEvents="none">
                  {/* Ghidaj vertical punct activ */}
                  <Line
                    x1={activePoint.x}
                    y1={paddingTop}
                    x2={activePoint.x}
                    y2={paddingTop + plotHeight}
                    stroke="#3B82F6"
                    strokeWidth={1.5}
                    strokeDasharray="3,3"
                  />
                  {/* Ghidaj orizontal punct activ */}
                  <Line
                    x1={paddingLeft}
                    y1={activePoint.y}
                    x2={paddingLeft + plotWidth}
                    y2={activePoint.y}
                    stroke="#3B82F6"
                    strokeWidth={1}
                    strokeDasharray="3,3"
                    opacity={0.45}
                  />

                  {/* Halo luminos in spatele punctului */}
                  <Circle
                    cx={activePoint.x}
                    cy={activePoint.y}
                    r={activeDotRadius + 6}
                    fill={accentColor}
                    opacity={0.25}
                  />

                  {/* Punct activ evidentiat */}
                  <Circle
                    cx={activePoint.x}
                    cy={activePoint.y}
                    r={activeDotRadius + 1}
                    fill={accentColor}
                    stroke="#FFFFFF"
                    strokeWidth={2}
                  />

                  {/* Triunghi indicator tooltip (caret) */}
                  <Path
                    d={caretPath}
                    fill={isBlack ? '#0F172A' : '#1E293B'}
                    stroke={accentColor}
                    strokeWidth={1}
                  />

                  {/* Card Tooltip pe grafic */}
                  <Rect
                    x={tooltipX}
                    y={tooltipY}
                    width={tooltipWidth}
                    height={tooltipHeight}
                    rx={6}
                    fill={isBlack ? '#0F172A' : '#1E293B'}
                    stroke={accentColor}
                    strokeWidth={1.5}
                    opacity={0.96}
                  />

                  {/* Text Pret in Tooltip */}
                  <SvgText
                    x={tooltipX + tooltipWidth / 2}
                    y={tooltipY + 18}
                    fill="#FFFFFF"
                    fontSize="12"
                    fontWeight="800"
                    textAnchor="middle"
                  >
                    {priceText}
                  </SvgText>

                  {/* Text Timp in Tooltip */}
                  <SvgText
                    x={tooltipX + tooltipWidth / 2}
                    y={tooltipY + 34}
                    fill="#94A3B8"
                    fontSize="10"
                    fontWeight="600"
                    textAnchor="middle"
                  >
                    {timeText}
                  </SvgText>
                </G>
              );
            })()}

            {/* TradingView-style Interactive Measure Tool (Ruler) Overlay */}
            {activeMeasurement && points[activeMeasurement.startIndex] && points[activeMeasurement.endIndex] && (() => {
              const startPt = points[activeMeasurement.startIndex];
              const endPt = points[activeMeasurement.endIndex];
              const measureColor = activeMeasurement.isPositive ? '#10B981' : '#EF4444';
              const boxLeft = Math.min(startPt.x, endPt.x);
              const boxRight = Math.max(startPt.x, endPt.x);
              const boxTop = Math.min(startPt.y, endPt.y);
              const boxBottom = Math.max(startPt.y, endPt.y);
              const boxW = Math.max(2, boxRight - boxLeft);
              const boxH = Math.max(2, boxBottom - boxTop);

              const cardW = 198;
              const cardH = 54;
              const midX = (boxLeft + boxRight) / 2;
              let cardX = midX - cardW / 2;
              if (cardX < paddingLeft + 4) {
                cardX = paddingLeft + 4;
              } else if (cardX + cardW > paddingLeft + plotWidth - 4) {
                cardX = Math.max(paddingLeft + 4, paddingLeft + plotWidth - cardW - 4);
              }

              let cardY = boxTop - cardH - 10;
              if (cardY < paddingTop + 4) {
                cardY = boxBottom + 10;
              }
              if (cardY + cardH > paddingTop + plotHeight - 4) {
                cardY = Math.max(paddingTop + 4, paddingTop + plotHeight - cardH - 4);
              }

              return (
                <G key="measure-ruler-overlay" testID="chart-measure-overlay" pointerEvents="none">
                  {/* Full-height subtle vertical range band */}
                  <Rect
                    x={boxLeft}
                    y={paddingTop}
                    width={boxW}
                    height={plotHeight}
                    fill={measureColor}
                    opacity={0.07}
                  />

                  {/* Price-to-price shaded selection rectangle */}
                  <Rect
                    x={boxLeft}
                    y={boxTop}
                    width={boxW}
                    height={boxH}
                    fill={measureColor}
                    fillOpacity={0.18}
                    stroke={measureColor}
                    strokeWidth={1.25}
                    strokeDasharray="4,3"
                  />

                  {/* Vertical boundary guides */}
                  <Line
                    x1={startPt.x}
                    y1={paddingTop}
                    x2={startPt.x}
                    y2={paddingTop + plotHeight}
                    stroke={measureColor}
                    strokeWidth={1}
                    strokeDasharray="3,3"
                    opacity={0.75}
                  />
                  <Line
                    x1={endPt.x}
                    y1={paddingTop}
                    x2={endPt.x}
                    y2={paddingTop + plotHeight}
                    stroke={measureColor}
                    strokeWidth={1}
                    strokeDasharray="3,3"
                    opacity={0.75}
                  />

                  {/* Horizontal boundary guides */}
                  <Line
                    x1={paddingLeft}
                    y1={startPt.y}
                    x2={paddingLeft + plotWidth}
                    y2={startPt.y}
                    stroke={measureColor}
                    strokeWidth={1}
                    strokeDasharray="3,3"
                    opacity={0.45}
                  />
                  <Line
                    x1={paddingLeft}
                    y1={endPt.y}
                    x2={paddingLeft + plotWidth}
                    y2={endPt.y}
                    stroke={measureColor}
                    strokeWidth={1}
                    strokeDasharray="3,3"
                    opacity={0.45}
                  />

                  {/* Diagonal connector line */}
                  <Line
                    x1={startPt.x}
                    y1={startPt.y}
                    x2={endPt.x}
                    y2={endPt.y}
                    stroke={measureColor}
                    strokeWidth={1.75}
                  />

                  {/* Start and end anchor markers */}
                  <Circle
                    cx={startPt.x}
                    cy={startPt.y}
                    r={5}
                    fill={measureColor}
                    stroke="#FFFFFF"
                    strokeWidth={2}
                  />
                  <Circle
                    cx={endPt.x}
                    cy={endPt.y}
                    r={5}
                    fill={measureColor}
                    stroke="#FFFFFF"
                    strokeWidth={2}
                  />

                  {/* Dynamic Measure Info Card */}
                  <Rect
                    x={cardX}
                    y={cardY}
                    width={cardW}
                    height={cardH}
                    rx={7}
                    fill={isBlack ? '#0F172A' : '#1E293B'}
                    stroke={measureColor}
                    strokeWidth={1.5}
                    opacity={0.96}
                  />
                  <SvgText
                    x={cardX + cardW / 2}
                    y={cardY + 17}
                    fill={measureColor}
                    fontSize="12"
                    fontWeight="800"
                    textAnchor="middle"
                  >
                    {activeMeasurement.deltaYLabel} ({activeMeasurement.percentLabel})
                  </SvgText>
                  <SvgText
                    x={cardX + cardW / 2}
                    y={cardY + 33}
                    fill="#E2E8F0"
                    fontSize="10"
                    fontWeight="700"
                    textAnchor="middle"
                  >
                    ⏱ {activeMeasurement.deltaXLabel}
                  </SvgText>
                  <SvgText
                    x={cardX + cardW / 2}
                    y={cardY + 47}
                    fill="#94A3B8"
                    fontSize="9"
                    fontWeight="600"
                    textAnchor="middle"
                  >
                    {currencySymbol}{activeMeasurement.startPrice.toFixed(getPriceDecimals(symbol))} → {currencySymbol}{activeMeasurement.endPrice.toFixed(getPriceDecimals(symbol))}
                  </SvgText>
                </G>
              );
            })()}
          </Svg>
        )}
      </View>

      {/* Footer price metrics */}
      <View>
        <View style={[styles.footerRow, { borderTopColor: colors.cardBorder }]}>
          <View
            style={[
              styles.metricItem,
              {
                backgroundColor: isBlack ? '#1E293B' : '#E2E8F0',
                borderColor: isBlack ? '#334155' : '#CBD5E1',
              },
            ]}
          >
            <Text style={[styles.metricLabel, { color: isBlack ? '#CBD5E1' : '#334155' }]}>Minim Zi</Text>
            <Text style={[styles.metricValue, { color: isBlack ? '#F8FAFC' : '#0F172A' }]}>
              {quote?.low ? quote.low.toFixed(getPriceDecimals(symbol)) : minVal.toFixed(getPriceDecimals(symbol))}
            </Text>
          </View>

          <View
            style={[
              styles.metricItem,
              {
                backgroundColor: isBlack ? '#1E293B' : '#E2E8F0',
                borderColor: isBlack ? '#334155' : '#CBD5E1',
              },
            ]}
          >
            <Text style={[styles.metricLabel, { color: isBlack ? '#CBD5E1' : '#334155' }]}>Maxim Zi</Text>
            <Text style={[styles.metricValue, { color: isBlack ? '#F8FAFC' : '#0F172A' }]}>
              {quote?.high ? quote.high.toFixed(getPriceDecimals(symbol)) : maxVal.toFixed(getPriceDecimals(symbol))}
            </Text>
          </View>

          <View
            style={[
              styles.metricItem,
              {
                backgroundColor: isBlack ? '#1E293B' : '#E2E8F0',
                borderColor: isBlack ? '#334155' : '#CBD5E1',
              },
            ]}
          >
            <Text style={[styles.metricLabel, { color: isBlack ? '#CBD5E1' : '#334155' }]}>Deschidere</Text>
            <Text style={[styles.metricValue, { color: isBlack ? '#F8FAFC' : '#0F172A' }]}>
              {quote?.open ? quote.open.toFixed(getPriceDecimals(symbol)) : '-'}
            </Text>
          </View>

          <View
            style={[
              styles.metricItem,
              {
                backgroundColor: isBlack ? '#1E293B' : '#E2E8F0',
                borderColor: isBlack ? '#334155' : '#CBD5E1',
              },
            ]}
          >
            <Text style={[styles.metricLabel, { color: isBlack ? '#CBD5E1' : '#334155' }]}>Închidere Prec.</Text>
            <Text style={[styles.metricValue, { color: isBlack ? '#F8FAFC' : '#0F172A' }]}>
              {quote?.previousClose ? quote.previousClose.toFixed(getPriceDecimals(symbol)) : '-'}
            </Text>
          </View>
        </View>
        <WatchlistVolumeMetrics timeframe={selectedTf} summary={volumeSummary} isLoading={isLoading} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  cardContainer: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    justifyContent: 'space-between',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 4,
    flexWrap: 'wrap',
    gap: 6,
  },
  titleColumn: {
    flex: 1,
  },
  symbolBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  symbolTitle: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  nameSubtitle: {
    fontSize: 11,
    maxWidth: 200,
  },
  activeTimeBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  activeTimeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
    flexWrap: 'wrap',
  },
  priceShortcutBtn: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
  },
  priceLarge: {
    fontSize: 18,
    fontWeight: '800',
  },
  changeBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  changeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  activeDetailsText: {
    fontSize: 10,
    marginLeft: 4,
  },
  headerRightArea: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  kioskBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kioskBtnText: {
    fontSize: 11,
    fontWeight: '700',
  },
  kioskBarWrapper: {
    marginBottom: 4,
  },
  kioskBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 5,
    borderBottomWidth: 1,
    gap: 8,
    flexWrap: 'wrap',
  },
  loopProgressTrack: {
    height: 3,
    width: '100%',
    borderRadius: 2,
    overflow: 'hidden',
    marginTop: 2,
  },
  loopProgressFill: {
    height: 3,
    borderRadius: 2,
  },
  kioskStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  livePulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  kioskLiveText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#10B981',
    letterSpacing: 0.5,
  },
  kioskCountdownPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  kioskCountdownText: {
    fontSize: 10,
    fontWeight: '600',
  },
  kioskNavRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flex: 1,
    justifyContent: 'flex-end',
  },
  kioskArrowBtn: {
    width: 24,
    height: 24,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kioskArrowText: {
    fontSize: 14,
    fontWeight: '700',
  },
  kioskChipsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  kioskSymbolChip: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 4,
    borderWidth: 1,
  },
  kioskSymbolChipText: {
    fontSize: 10,
  },
  tfSelector: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderRadius: 7,
    padding: 2,
    gap: 2,
  },
  tfButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 5,
    minWidth: 32,
    alignItems: 'center',
  },
  tfButtonActive: {
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 1,
  },
  tfText: {
    fontSize: 11,
  },
  chartWrapper: {
    height: 210,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingContainer: {
    height: 200,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  loadingText: {
    fontSize: 11,
  },
  emptyContainer: {
    height: 200,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 12,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    borderTopWidth: 1,
    paddingTop: 8,
    marginTop: 4,
    gap: 4,
  },
  metricItem: {
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
    minWidth: 54,
    paddingVertical: 5,
    paddingHorizontal: 3,
    borderRadius: 7,
    borderWidth: 1,
  },
  metricLabel: {
    fontSize: 9,
    fontWeight: '700',
    marginBottom: 2,
    textAlign: 'center',
  },
  metricValue: {
    fontSize: 11,
    fontWeight: '800',
    textAlign: 'center',
  },
});
