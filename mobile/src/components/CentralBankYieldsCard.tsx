import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  LayoutChangeEvent,
  StyleSheet,
  Text,
} from 'react-native';
import Svg, {
  Circle,
  G,
  Line,
  Path,
  Rect,
  Text as SvgText,
} from 'react-native-svg';
import { TouchableOpacity, View } from '../compat/layout';
import { CentralBankCode, CentralBankYieldsResponse } from '../api/types';
import { useTheme } from '../theme/ThemeContext';

interface CentralBankYieldsCardProps {
  data: CentralBankYieldsResponse | null;
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
}

const MONTHS_RO = [
  'Ian',
  'Feb',
  'Mar',
  'Apr',
  'Mai',
  'Iun',
  'Iul',
  'Aug',
  'Sep',
  'Oct',
  'Noi',
  'Dec',
];

function formatShortDate(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const year = parts[0].slice(2);
  const monthIdx = Math.max(0, Math.min(11, parseInt(parts[1], 10) - 1));
  return `${MONTHS_RO[monthIdx]} '${year}`;
}

function formatFullDate(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const monthIdx = Math.max(0, Math.min(11, parseInt(parts[1], 10) - 1));
  return `${parseInt(parts[2], 10)} ${MONTHS_RO[monthIdx]} ${parts[0]}`;
}

function formatRate(val: number): string {
  // Afisam 2 zecimale (sau 3 daca e x.125 / x.375 / x.625 / x.875)
  const rounded2 = Math.round(val * 100) / 100;
  if (Math.abs(val - rounded2) > 0.001) {
    return `${val.toFixed(3)}%`;
  }
  return `${val.toFixed(2)}%`;
}

function formatMonthYear(periodStr: string): string {
  const parts = periodStr.split('-');
  if (parts.length < 2) return periodStr;
  const monthIdx = Math.max(0, Math.min(11, parseInt(parts[1], 10) - 1));
  return `${MONTHS_RO[monthIdx]} ${parts[0]}`;
}

function formatBpsDelta(bps: number): string {
  if (bps === 0) return '0 bps';
  return `${bps > 0 ? '+' : ''}${bps} bps`;
}

export default function CentralBankYieldsCard({
  data,
  isLoading,
  error,
  onRetry,
}: CentralBankYieldsCardProps) {
  const { colors, isBlack } = useTheme();
  const [chartWidth, setChartWidth] = useState<number>(340);
  const [highlightedBank, setHighlightedBank] = useState<CentralBankCode | null>(null);
  const [touchIndex, setTouchIndex] = useState<number | null>(null);

  const chartHeight = 230;
  const paddingLeft = 38;
  const paddingRight = 14;
  const paddingTop = 14;
  const paddingBottom = 26;
  const plotWidth = Math.max(120, chartWidth - paddingLeft - paddingRight);
  const plotHeight = chartHeight - paddingTop - paddingBottom;

  const onLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && Math.abs(w - chartWidth) > 4) {
      setChartWidth(w);
    }
  };

  const chartModel = useMemo(() => {
    if (!data || !data.history || data.history.length < 2 || !data.banks.length) {
      return null;
    }

    const history = data.history;
    let minVal = Infinity;
    let maxVal = -Infinity;

    for (const pt of history) {
      for (const bank of data.banks) {
        const v = pt.rates[bank.code];
        if (typeof v === 'number' && Number.isFinite(v)) {
          if (v < minVal) minVal = v;
          if (v > maxVal) maxVal = v;
        }
      }
    }

    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
      return null;
    }

    const rawSpan = Math.max(0.5, maxVal - minVal);
    const yMin = Math.max(0, Math.floor((minVal - rawSpan * 0.08) * 2) / 2);
    const yMax = Math.ceil((maxVal + rawSpan * 0.08) * 2) / 2;
    const yRange = Math.max(0.5, yMax - yMin);

    const series = data.banks.map((bank) => {
      const points: Array<{ x: number; y: number; value: number; date: string }> = [];
      for (let i = 0; i < history.length; i++) {
        const v = history[i].rates[bank.code];
        if (typeof v !== 'number' || !Number.isFinite(v)) continue;
        const x = paddingLeft + (i / (history.length - 1)) * plotWidth;
        const y = paddingTop + plotHeight - ((v - yMin) / yRange) * plotHeight;
        points.push({ x, y, value: v, date: history[i].date });
      }
      return { bank, points };
    });

    const yTickCount = 5;
    const yTicks = Array.from({ length: yTickCount }, (_, i) => {
      const ratio = i / (yTickCount - 1);
      const val = yMin + ratio * yRange;
      const y = paddingTop + plotHeight - ratio * plotHeight;
      return { val, y };
    });

    const xTickCount = Math.min(5, history.length);
    const xTicks = Array.from({ length: xTickCount }, (_, i) => {
      const idx = Math.min(
        history.length - 1,
        Math.round((i / (xTickCount - 1)) * (history.length - 1))
      );
      const x = paddingLeft + (idx / (history.length - 1)) * plotWidth;
      return {
        x,
        label: formatShortDate(history[idx].date),
      };
    });

    return { series, yTicks, xTicks, history };
  }, [data, plotWidth, plotHeight]);

  const activeIndex =
    touchIndex !== null && chartModel
      ? Math.max(0, Math.min(chartModel.history.length - 1, touchIndex))
      : null;

  const activePoint = activeIndex !== null && chartModel ? chartModel.history[activeIndex] : null;

  const handleTouch = (evt: any) => {
    if (!chartModel || chartModel.history.length < 2) return;
    const locX = evt.nativeEvent.locationX;
    const clampedX = Math.max(paddingLeft, Math.min(paddingLeft + plotWidth, locX));
    const ratio = (clampedX - paddingLeft) / plotWidth;
    const idx = Math.round(ratio * (chartModel.history.length - 1));
    setTouchIndex(Math.max(0, Math.min(chartModel.history.length - 1, idx)));
  };

  const isFredFallback = data?.source === 'FRED';

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.cardBorder },
      ]}
    >
      <View style={styles.headerRow}>
        <View style={styles.headerTextCol}>
          <View style={styles.titleRow}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>
              🏦 Rate Bănci Centrale (Fed, BCE & Majore)
            </Text>
            {isFredFallback && (
              <View style={styles.fallbackBadge}>
                <Text style={styles.fallbackBadgeText}>FRED fallback</Text>
              </View>
            )}
          </View>
          <Text style={[styles.sectionSubtitle, { color: colors.textMuted }]}>
            {activePoint
              ? `📅 ${formatFullDate(activePoint.date)} — atinge legenda pentru izolare`
              : `Comparație istorică pe ultimele ${data?.months ?? 12} luni (${isFredFallback ? 'date FRED · fallback BIS' : 'date BIS'})`}
          </Text>
        </View>
        {activeIndex !== null && (
          <TouchableOpacity
            style={[
              styles.clearTouchBtn,
              { backgroundColor: colors.segmentBackground, borderColor: colors.border },
            ]}
            onPress={() => setTouchIndex(null)}
            activeOpacity={0.7}
          >
            <Text style={[styles.clearTouchText, { color: colors.textMuted }]}>Reset</Text>
          </TouchableOpacity>
        )}
      </View>

      {data?.warning ? (
        <Text style={[styles.warningLine, { color: colors.errorBoxText }]}>
          ⚠️ {data.warning}
        </Text>
      ) : null}

      {isLoading && !data ? (
        <View style={styles.stateBox}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[styles.stateText, { color: colors.textMuted }]}>
            Se încarcă ratele băncilor centrale...
          </Text>
        </View>
      ) : error && !data ? (
        <View style={styles.stateBox}>
          <Text style={[styles.stateText, { color: colors.danger }]}>{error}</Text>
          <TouchableOpacity
            style={[styles.retryPill, { backgroundColor: colors.primary }]}
            onPress={onRetry}
            activeOpacity={0.8}
          >
            <Text style={styles.retryPillText}>Reîncearcă</Text>
          </TouchableOpacity>
        </View>
      ) : data ? (
        <>
          {data.avgInflation12m !== undefined ? (
            <View
              style={[
                styles.inflationSummaryBar,
                {
                  backgroundColor: isBlack ? '#0F172A' : colors.segmentBackground,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={[styles.inflationSummaryLabel, { color: colors.textMuted }]}>
                🌡️ Medie inflație 12L ({data.banks.filter((b) => b.inflationAvg12m !== undefined).length} regiuni)
                {data.inflationLastPeriod ? ` · până la ${formatMonthYear(data.inflationLastPeriod)}` : ''}
              </Text>
              <Text style={[styles.inflationSummaryValue, { color: colors.text }]}>
                {formatRate(data.avgInflation12m)}
              </Text>
            </View>
          ) : null}

          {/* Grid cu ratele curente ale bancilor centrale */}
          <View style={styles.banksGrid}>
            {data.banks.map((bank) => {
              const isSelected = highlightedBank === bank.code;
              const isDimmed = highlightedBank !== null && !isSelected;
              const displayedRate =
                activePoint && activePoint.rates[bank.code] !== undefined
                  ? activePoint.rates[bank.code]
                  : bank.currentRate;
              const deltaColor =
                bank.change12mBps > 0
                  ? '#EA580C'
                  : bank.change12mBps < 0
                    ? '#10B981'
                    : colors.textSubtle;

              return (
                <TouchableOpacity
                  key={bank.code}
                  style={[
                    styles.bankChip,
                    {
                      backgroundColor: isBlack ? '#0F172A' : colors.segmentBackground,
                      borderColor: isSelected ? bank.color : colors.border,
                      opacity: isDimmed ? 0.45 : 1,
                    },
                  ]}
                  onPress={() =>
                    setHighlightedBank((prev) => (prev === bank.code ? null : bank.code))
                  }
                  activeOpacity={0.75}
                >
                  <View style={styles.bankChipTop}>
                    <View style={[styles.colorDot, { backgroundColor: bank.color }]} />
                    <Text style={[styles.bankShortName, { color: colors.text }]}>
                      {bank.shortName}
                    </Text>
                    <Text style={[styles.bankCurrency, { color: colors.textSubtle }]}>
                      {bank.currency}
                    </Text>
                  </View>
                  <Text style={[styles.bankRateVal, { color: colors.text }]}>
                    {formatRate(displayedRate)}
                  </Text>
                  <Text style={[styles.bankDeltaText, { color: deltaColor }]}>
                    12L: {formatBpsDelta(bank.change12mBps)}
                  </Text>
                  <Text style={[styles.bankInflationText, { color: colors.textMuted }]}>
                    Infl. 12L: {bank.inflationAvg12m !== undefined ? `${bank.inflationAvg12m.toFixed(2)}%` : '—'}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Grafic comparativ pe 12 luni */}
          <View
            style={styles.chartWrapper}
            onLayout={onLayout}
            onStartShouldSetResponder={() => true}
            onMoveShouldSetResponder={() => true}
            onResponderGrant={handleTouch}
            onResponderMove={handleTouch}
          >
            {chartModel ? (
              <Svg width={chartWidth} height={chartHeight}>
                {/* Linii orizontale de grila + etichete Y */}
                {chartModel.yTicks.map((tick, idx) => (
                  <G key={`y-tick-${idx}`}>
                    <Line
                      x1={paddingLeft}
                      y1={tick.y}
                      x2={paddingLeft + plotWidth}
                      y2={tick.y}
                      stroke={colors.divider}
                      strokeWidth={1}
                      strokeDasharray="3,3"
                    />
                    <SvgText
                      x={paddingLeft - 6}
                      y={tick.y + 3}
                      fontSize="9.5"
                      fill={colors.textSubtle}
                      textAnchor="end"
                      fontWeight="600"
                    >
                      {tick.val.toFixed(1)}%
                    </SvgText>
                  </G>
                ))}

                {/* Etichete X (luni) */}
                {chartModel.xTicks.map((tick, idx) => (
                  <SvgText
                    key={`x-tick-${idx}`}
                    x={tick.x}
                    y={paddingTop + plotHeight + 16}
                    fontSize="9.5"
                    fill={colors.textSubtle}
                    textAnchor={
                      idx === 0
                        ? 'start'
                        : idx === chartModel.xTicks.length - 1
                          ? 'end'
                          : 'middle'
                    }
                    fontWeight="600"
                  >
                    {tick.label}
                  </SvgText>
                ))}

                {/* Serii pentru fiecare banca centrala */}
                {chartModel.series.map(({ bank, points }) => {
                  if (points.length < 2) return null;
                  const isHighlighted = !highlightedBank || highlightedBank === bank.code;
                  const strokeWidth = highlightedBank === bank.code ? 3 : 2;
                  const strokeOpacity = isHighlighted ? 1 : 0.2;

                  let d = `M ${points[0].x} ${points[0].y}`;
                  for (let i = 1; i < points.length; i++) {
                    d += ` L ${points[i].x} ${points[i].y}`;
                  }

                  return (
                    <Path
                      key={`cb-line-${bank.code}`}
                      d={d}
                      fill="none"
                      stroke={bank.color}
                      strokeWidth={strokeWidth}
                      strokeOpacity={strokeOpacity}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  );
                })}

                {/* Crosshair la atingere */}
                {activeIndex !== null && (
                  <G key="cb-crosshair">
                    <Line
                      x1={
                        paddingLeft +
                        (activeIndex / (chartModel.history.length - 1)) * plotWidth
                      }
                      y1={paddingTop}
                      x2={
                        paddingLeft +
                        (activeIndex / (chartModel.history.length - 1)) * plotWidth
                      }
                      y2={paddingTop + plotHeight}
                      stroke={isBlack ? '#94A3B8' : '#475569'}
                      strokeWidth={1.5}
                      strokeDasharray="3,3"
                    />
                    {chartModel.series.map(({ bank, points }) => {
                      const pt = points[activeIndex];
                      if (!pt) return null;
                      const isDimmed =
                        highlightedBank !== null && highlightedBank !== bank.code;
                      if (isDimmed) return null;
                      return (
                        <Circle
                          key={`cb-dot-${bank.code}`}
                          cx={pt.x}
                          cy={pt.y}
                          r={3.5}
                          fill={bank.color}
                          stroke="#FFFFFF"
                          strokeWidth={1.2}
                        />
                      );
                    })}
                  </G>
                )}

                {/* Zona transparenta pentru touch */}
                <Rect
                  x={paddingLeft}
                  y={paddingTop}
                  width={plotWidth}
                  height={plotHeight}
                  fill="transparent"
                />
              </Svg>
            ) : null}
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    marginBottom: 16,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
    gap: 8,
  },
  headerTextCol: {
    flex: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 4,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  fallbackBadge: {
    backgroundColor: 'rgba(245, 158, 11, 0.18)',
    borderColor: '#F59E0B',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  fallbackBadgeText: {
    color: '#F59E0B',
    fontSize: 10,
    fontWeight: '700',
  },
  sectionSubtitle: {
    fontSize: 12,
    lineHeight: 16,
  },
  clearTouchBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  clearTouchText: {
    fontSize: 11,
    fontWeight: '600',
  },
  warningLine: {
    fontSize: 11,
    marginBottom: 10,
  },
  stateBox: {
    paddingVertical: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  stateText: {
    fontSize: 13,
    textAlign: 'center',
  },
  retryPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    marginTop: 4,
  },
  retryPillText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  inflationSummaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 10,
    gap: 8,
  },
  inflationSummaryLabel: {
    fontSize: 11,
    fontWeight: '600',
    flex: 1,
  },
  inflationSummaryValue: {
    fontSize: 13,
    fontWeight: '800',
  },
  banksGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  bankChip: {
    width: '23%',
    minWidth: 74,
    flexGrow: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 9,
  },
  bankChipTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 4,
  },
  colorDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  bankShortName: {
    fontSize: 12,
    fontWeight: '700',
  },
  bankCurrency: {
    fontSize: 10,
    fontWeight: '600',
    marginLeft: 'auto',
  },
  bankRateVal: {
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 2,
  },
  bankDeltaText: {
    fontSize: 10,
    fontWeight: '600',
  },
  bankInflationText: {
    fontSize: 9.5,
    fontWeight: '500',
    marginTop: 2,
  },
  chartWrapper: {
    width: '100%',
    height: 230,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
