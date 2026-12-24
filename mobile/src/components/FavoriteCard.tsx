import React, { useMemo } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
} from 'react-native';
import { TouchableOpacity, View } from '../compat/layout';
import Svg, { Path } from 'react-native-svg';
import { CandlePoint, MarketQuote } from '../api/types';
import { getPriceDecimals } from '../services/priceFormat';
import { getMarketFlag } from '../services/marketFlag';
import { useTheme } from '../theme/ThemeContext';
import CompositeScoreButton from './CompositeScoreButton';

interface FavoriteCardProps {
  symbol: string;
  quote?: MarketQuote;
  isSelected: boolean;
  onSelect: (symbol: string) => void;
  candles?: CandlePoint[];
  onCalculateScore?: (symbol: string) => void;
  isCalculatingScore?: boolean;
  isPinned?: boolean;
  onTogglePin?: (symbol: string) => void;
  onRemoveSymbol?: (symbol: string) => void;
  onPricePress?: (symbol: string, quote?: MarketQuote, price?: number) => void;
}

export default function FavoriteCard({
  symbol,
  quote,
  isSelected,
  onSelect,
  candles,
  onCalculateScore,
  isCalculatingScore = false,
  isPinned = false,
  onTogglePin,
  onRemoveSymbol,
  onPricePress,
}: FavoriteCardProps) {
  const { colors, isBlack } = useTheme();

  const price = quote?.price ?? 0;
  const change = quote?.change ?? 0;
  const changePercent = quote?.changePercent ?? 0;
  const isPositive = change >= 0;
  const currencySymbol = quote?.currency === 'EUR' ? '€' : quote?.currency === 'USD' ? '$' : '';

  const sourceBadge =
    quote?.source === 'finnhub' ? 'F' : quote?.source === 'yahoo' ? 'Y' : 'C';

  const sourceBadgeColor =
    quote?.source === 'finnhub' ? '#3B82F6' : quote?.source === 'yahoo' ? '#8B5CF6' : '#6B7280';

  const changeColor = isPositive ? '#10B981' : '#EF4444';
  const changeBg = isPositive ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)';

  const formattedTime = quote?.timestamp
    ? new Date(quote.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '';

  const dayLow = quote?.low ?? 0;
  const dayHigh = quote?.high ?? 0;
  const hasRange = dayHigh > dayLow && dayLow > 0;
  const rangePercent = hasRange
    ? Math.min(100, Math.max(0, ((price - dayLow) / (dayHigh - dayLow)) * 100))
    : 50;

  const sparklinePath = useMemo(() => {
    if (!candles || candles.length < 2) return '';
    const values = candles.map((c) => c.close);
    let min = Math.min(...values);
    let max = Math.max(...values);
    if (min === max) {
      min *= 0.99;
      max *= 1.01;
    }
    const width = 110;
    const height = 12;
    const pts = candles.map((c, i) => {
      const x = (i / (candles.length - 1)) * width;
      const y = height - ((c.close - min) / (max - min)) * height;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return `M ${pts.join(' L ')}`;
  }, [candles]);

  return (
    <TouchableOpacity
      testID={`favorite-card-${symbol}`}
      style={[
        styles.card,
        {
          backgroundColor: isSelected
            ? isBlack
              ? '#1E293B'
              : '#E2E8F0'
            : colors.card,
          borderColor: isSelected ? '#3B82F6' : colors.cardBorder,
        },
      ]}
      onPress={() => onSelect(symbol)}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={`Selecteaza ${symbol}`}
    >
      <View style={styles.topRow}>
        <View style={styles.symbolContainer}>
          <Text
            style={[styles.symbolText, { color: colors.text }]}
            numberOfLines={1}
          >
            {getMarketFlag(symbol, quote).flag} {symbol}
          </Text>
          <View style={[styles.sourceBadge, { backgroundColor: sourceBadgeColor }]}>
            <Text style={styles.sourceBadgeText}>{sourceBadge}</Text>
          </View>
          {formattedTime ? (
            <Text style={[styles.timeText, { color: colors.textMuted }]}>{formattedTime}</Text>
          ) : null}
        </View>

        <View style={styles.priceActionsRow}>
          {onPricePress && price > 0 ? (
            <TouchableOpacity
              testID={`favorite-card-price-${symbol}`}
              style={[
                styles.priceShortcutBtn,
                {
                  backgroundColor: isBlack
                    ? 'rgba(59, 130, 246, 0.14)'
                    : 'rgba(59, 130, 246, 0.08)',
                },
              ]}
              onPress={(e) => {
                e?.stopPropagation?.();
                onPricePress(symbol, quote, price);
              }}
              activeOpacity={0.7}
              hitSlop={{ top: 5, bottom: 5, left: 3, right: 3 }}
              accessibilityRole="button"
              accessibilityLabel={`Setează trigger de preț pentru ${symbol}`}
              {...(Platform.OS === 'web'
                ? ({ title: `Setează trigger de preț pentru ${symbol}` } as any)
                : {})}
            >
              <Text
                style={[styles.priceText, { color: colors.text }]}
                numberOfLines={1}
              >
                {`${currencySymbol}${price.toFixed(getPriceDecimals(symbol))}`}
              </Text>
            </TouchableOpacity>
          ) : (
            <Text
              style={[styles.priceText, { color: colors.text }]}
              numberOfLines={1}
            >
              {price > 0 ? `${currencySymbol}${price.toFixed(getPriceDecimals(symbol))}` : '...'}
            </Text>
          )}
          {onCalculateScore ? (
            <CompositeScoreButton
              symbol={symbol}
              isLoading={isCalculatingScore}
              onPress={onCalculateScore}
              size="compact"
            />
          ) : null}
          {onTogglePin ? (
            <TouchableOpacity
              testID={`favorite-card-pin-${symbol}`}
              style={[
                styles.compactActionBtn,
                {
                  backgroundColor: isPinned
                    ? 'rgba(59, 130, 246, 0.22)'
                    : isBlack
                      ? 'rgba(51, 65, 85, 0.65)'
                      : 'rgba(226, 232, 240, 0.85)',
                  borderColor: isPinned ? '#3B82F6' : colors.cardBorder,
                },
              ]}
              onPress={(e) => {
                e?.stopPropagation?.();
                onTogglePin(symbol);
              }}
              activeOpacity={0.7}
              hitSlop={{ top: 5, bottom: 5, left: 2, right: 2 }}
              accessibilityRole="button"
              accessibilityLabel={isPinned ? `Anulează fixarea ${symbol}` : `Fixează ${symbol} la început`}
              {...(Platform.OS === 'web'
                ? ({ title: isPinned ? `Anulează fixarea ${symbol}` : `Fixează ${symbol}` } as any)
                : {})}
            >
              <Text style={[styles.pinActionText, { opacity: isPinned ? 1 : 0.55 }]}>📌</Text>
            </TouchableOpacity>
          ) : null}
          {onRemoveSymbol ? (
            <TouchableOpacity
              testID={`favorite-card-remove-${symbol}`}
              style={[
                styles.compactActionBtn,
                {
                  backgroundColor: isBlack
                    ? 'rgba(239, 68, 68, 0.2)'
                    : 'rgba(239, 68, 68, 0.12)',
                  borderColor: isBlack
                    ? 'rgba(239, 68, 68, 0.35)'
                    : 'rgba(239, 68, 68, 0.25)',
                },
              ]}
              onPress={(e) => {
                e?.stopPropagation?.();
                onRemoveSymbol(symbol);
              }}
              activeOpacity={0.7}
              hitSlop={{ top: 5, bottom: 5, left: 2, right: 2 }}
              accessibilityRole="button"
              accessibilityLabel={`Elimină ${symbol} din watchlist`}
              {...(Platform.OS === 'web'
                ? ({ title: `Elimină ${symbol}` } as any)
                : {})}
            >
              <Text style={styles.removeActionText}>✕</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* Mini graphical price-range bar or sparkline for favorite */}
      {sparklinePath ? (
        <View style={styles.miniSparklineContainer}>
          <Svg width={110} height={12}>
            <Path
              d={sparklinePath}
              fill="none"
              stroke={changeColor}
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
          <Text style={[styles.rangeBoundText, { color: colors.textMuted }]}>
            {dayLow > 0 && dayHigh > 0 ? `${dayLow.toFixed(0)}-${dayHigh.toFixed(0)}` : ''}
          </Text>
        </View>
      ) : hasRange ? (
        <View style={styles.miniRangeContainer}>
          <Text style={[styles.rangeBoundText, { color: colors.textMuted }]}>
            {dayLow.toFixed(1)}
          </Text>
          <View style={[styles.miniRangeTrack, { backgroundColor: isBlack ? '#334155' : '#E2E8F0' }]}>
            <View
              style={[
                styles.miniRangeFill,
                {
                  width: `${rangePercent}%`,
                  backgroundColor: isPositive ? '#10B981' : '#EF4444',
                },
              ]}
            />
            <View
              style={[
                styles.miniRangeThumb,
                {
                  left: `${rangePercent}%`,
                  backgroundColor: isPositive ? '#10B981' : '#EF4444',
                },
              ]}
            />
          </View>
          <Text style={[styles.rangeBoundText, { color: colors.textMuted }]}>
            {dayHigh.toFixed(1)}
          </Text>
        </View>
      ) : null}

      <View style={styles.bottomRow}>
        <Text style={[styles.nameText, { color: colors.textMuted }]} numberOfLines={1}>
          {quote?.name || (symbol.includes('.') ? 'ETF / European' : 'US Stock')}
        </Text>

        <View style={[styles.changePill, { backgroundColor: changeBg }]}>
          <Text style={[styles.changeText, { color: changeColor }]}>
            {isPositive ? '+' : ''}
            {changePercent.toFixed(2)}%
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    height: 70,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1.5,
    marginBottom: 5,
    justifyContent: 'space-between',
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  symbolContainer: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginRight: 4,
  },
  symbolText: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  timeText: {
    fontSize: 9,
    marginLeft: 2,
  },
  sourceBadge: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 3,
  },
  sourceBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  priceActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flexShrink: 0,
  },
  compactActionBtn: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinActionText: {
    fontSize: 9,
    lineHeight: 12,
    textAlign: 'center',
  },
  removeActionText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#EF4444',
    lineHeight: 12,
    textAlign: 'center',
  },
  priceShortcutBtn: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
  },
  priceText: {
    fontSize: 13,
    fontWeight: '700',
  },
  miniSparklineContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginVertical: 1,
  },
  miniRangeContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginVertical: 1,
  },
  rangeBoundText: {
    fontSize: 8,
    fontWeight: '600',
  },
  miniRangeTrack: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    position: 'relative',
    overflow: 'visible',
    justifyContent: 'center',
  },
  miniRangeFill: {
    height: 3,
    borderRadius: 2,
  },
  miniRangeThumb: {
    position: 'absolute',
    width: 6,
    height: 6,
    borderRadius: 3,
    marginLeft: -3,
    borderWidth: 1,
    borderColor: '#FFFFFF',
  },
  bottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  nameText: {
    fontSize: 10,
    maxWidth: '60%',
  },
  changePill: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
    minWidth: 48,
    alignItems: 'center',
  },
  changeText: {
    fontSize: 10,
    fontWeight: '700',
  },
});
