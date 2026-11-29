import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
} from 'react-native';
import { ScrollView, TouchableOpacity, View } from '../compat/layout';
import {
  CompositeScoreFactor,
  CompositeScoreResponse,
  MarketQuote,
} from '../api/types';
import { useTheme } from '../theme/ThemeContext';

interface CompositeScoreModalProps {
  visible: boolean;
  symbol: string | null;
  quote?: MarketQuote;
  data: CompositeScoreResponse | null;
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
  onClose: () => void;
}

function getScorePalette(score: number | null, isBlack: boolean): {
  color: string;
  bg: string;
  border: string;
} {
  if (score === null || !Number.isFinite(score)) {
    return {
      color: isBlack ? '#94A3B8' : '#64748B',
      bg: isBlack ? 'rgba(148, 163, 184, 0.14)' : 'rgba(100, 116, 139, 0.12)',
      border: isBlack ? '#334155' : '#CBD5E1',
    };
  }
  if (score >= 70) {
    return {
      color: isBlack ? '#34D399' : '#059669',
      bg: 'rgba(16, 185, 129, 0.16)',
      border: '#10B981',
    };
  }
  if (score >= 40) {
    return {
      color: isBlack ? '#FBBF24' : '#D97706',
      bg: 'rgba(245, 158, 11, 0.16)',
      border: '#F59E0B',
    };
  }
  return {
    color: isBlack ? '#F87171' : '#DC2626',
    bg: 'rgba(239, 68, 68, 0.16)',
    border: '#EF4444',
  };
}

function formatWeightLabel(factor: CompositeScoreFactor): string {
  const basePct = Math.round(factor.baseWeight * 100);
  if (!factor.available) {
    return `${factor.name} (${basePct}% • N/A)`;
  }
  const effectivePct = Math.round(factor.effectiveWeight * 1000) / 10;
  if (Math.abs(effectivePct - basePct) < 0.2) {
    return `${factor.name} (${basePct}%)`;
  }
  return `${factor.name} (${effectivePct}% eff. • base ${basePct}%)`;
}

function formatTimestamp(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatCurrencyPrice(price: number | null | undefined, currency?: string): string {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return '—';
  const sym = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : currency === 'USD' ? '$' : '';
  return sym ? `${sym}${price.toFixed(2)}` : `${price.toFixed(2)} ${currency || ''}`.trim();
}

const INDICATOR_HELP: { key: string; title: string; weight: string; description: string; scale: string }[] = [
  {
    key: 'fcfYield',
    title: 'FCF Yield',
    weight: '25%',
    description:
      'Free Cash Flow Yield measures how much free cash flow a company generates relative to its market capitalisation. ' +
      'TTM (trailing twelve months) Free Cash Flow is computed from SEC EDGAR companyfacts using: Latest Annual + Current YTD − Prior Year Same‑Period YTD. ' +
      'Post‑filing stock split adjustments are applied to the diluted share count so the per‑share figure stays accurate.',
    scale: '0% → 0 pts, 8%+ → 100 pts (linear)',
  },
  {
    key: 'roic',
    title: 'ROIC (Return on Invested Capital)',
    weight: '20%',
    description:
      'ROIC measures how efficiently a company turns its invested capital (equity + debt − cash) into operating profit. ' +
      'A higher ROIC signals durable competitive advantages (wide moat). The raw value is sourced from SEC EDGAR fundamentals.',
    scale: '5% → 0 pts, 25%+ → 100 pts (linear)',
  },
  {
    key: 'balanceSheetSafety',
    title: 'Balance Sheet Safety',
    weight: '15%',
    description:
      'Net Debt / TTM FCF gauges how many years of free cash flow it would take to pay off all net debt. ' +
      'Companies with net cash (negative net debt) automatically score 100. ' +
      'This factor is not applicable to REITs and certain financials — when skipped, its weight is redistributed.',
    scale: '5x+ → 0 pts, 0x (net cash) → 100 pts (linear)',
  },
  {
    key: 'longTermTrend',
    title: 'Long‑Term Trend',
    weight: '25%',
    description:
      'Measures the percentage distance of the current closing price versus its 200‑day Simple Moving Average (SMA). ' +
      'A stock trading well above its 200‑SMA is in a healthy uptrend; one far below is in a sustained downtrend. ' +
      'This is a pure technical signal — no fundamental data required.',
    scale: '−15% vs SMA → 0 pts, +10% vs SMA → 100 pts (linear)',
  },
  {
    key: 'entryMomentum',
    title: 'Entry Momentum (RSI Pullback)',
    weight: '15%',
    description:
      'Uses the 14‑day Relative Strength Index (RSI) as a tactical entry timer. ' +
      'The score peaks in the 35–45 RSI sweet spot (a pullback within an uptrend) and tapers off at extremes: ' +
      'deeply oversold (RSI < 25) may indicate distress, while overbought (RSI > 70) suggests limited near‑term upside.',
    scale: 'RSI 35‑45 → 100 pts (peak), RSI > 70 → 20 pts, RSI < 25 → 40 pts (curved)',
  },
];

const GATE_HELP = {
  title: 'Disqualification Gate',
  description:
    'Before the composite score is calculated, two safety checks run:\n' +
    '• TTM Free Cash Flow must be positive (FCF > 0) — negative FCF means the company is burning cash.\n' +
    '• Interest Coverage must exceed 3× — the company must earn at least 3× its interest expense from operating income.\n\n' +
    'If either check fails the stock is flagged "Gate Failed". The underlying scores are still displayed, ' +
    'but the gate badge warns that the stock does not meet minimum financial quality thresholds.',
};

export default function CompositeScoreModal({
  visible,
  symbol,
  quote,
  data,
  isLoading,
  error,
  onRefresh,
  onClose,
}: CompositeScoreModalProps) {
  const { colors, isBlack } = useTheme();

  const displaySymbol = data?.symbol || symbol || '';
  const displayCompany = data?.companyName || quote?.name || displaySymbol;
  const displayPrice = data?.price ?? quote?.price ?? null;
  const displayCurrency = data?.currency || quote?.currency || 'USD';
  const scoreValue = data?.compositeScore ?? null;
  const scorePalette = getScorePalette(scoreValue, isBlack);

  const gateStatus = data?.gate?.status;
  const gatePassed = gateStatus === 'PASSED';
  const gateFailed = gateStatus === 'FAILED';

  const gateColors = gateFailed
    ? {
        bg: 'rgba(239, 68, 68, 0.16)',
        border: '#EF4444',
        text: isBlack ? '#F87171' : '#DC2626',
      }
    : gatePassed
      ? {
          bg: 'rgba(16, 185, 129, 0.16)',
          border: '#10B981',
          text: isBlack ? '#34D399' : '#059669',
        }
      : {
          bg: isBlack ? 'rgba(148, 163, 184, 0.14)' : 'rgba(100, 116, 139, 0.12)',
          border: isBlack ? '#475569' : '#CBD5E1',
          text: colors.textMuted,
        };

  const [showHelp, setShowHelp] = useState(false);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <TouchableOpacity
        style={styles.overlay}
        activeOpacity={1}
        onPress={onClose}
      >
        <TouchableOpacity
          testID="composite-score-modal"
          activeOpacity={1}
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.dialogCard,
            {
              backgroundColor: isBlack ? '#0F172A' : '#FFFFFF',
              borderColor: colors.cardBorder,
            },
          ]}
        >
          {/* Header */}
          <View style={[styles.header, { borderBottomColor: colors.cardBorder }]}>
            <View style={styles.headerLeft}>
              <View style={styles.titleRow}>
                <Text style={[styles.tickerText, { color: colors.text }]}>
                  {displaySymbol}
                </Text>
                <Text style={[styles.priceText, { color: '#3B82F6' }]}>
                  {formatCurrencyPrice(displayPrice, displayCurrency)}
                </Text>
              </View>
              <Text style={[styles.companyText, { color: colors.textMuted }]} numberOfLines={2}>
                {displayCompany}
              </Text>
              {data?.lastUpdated ? (
                <Text style={[styles.timestampText, { color: colors.textMuted }]}>
                  Updated: {formatTimestamp(data.lastUpdated)}
                  {data.cached ? ' (cached)' : ''}
                </Text>
              ) : null}
            </View>

            {/* Composite Score Badge + Gate Status */}
            <View style={styles.headerRight}>
              <View
                testID="composite-score-badge"
                style={[
                  styles.scoreBadge,
                  {
                    backgroundColor: scorePalette.bg,
                    borderColor: scorePalette.border,
                  },
                ]}
              >
                <Text style={[styles.scoreBadgeLabel, { color: colors.textMuted }]}>
                  SCORE
                </Text>
                <Text style={[styles.scoreBadgeValue, { color: scorePalette.color }]}>
                  {scoreValue !== null ? scoreValue : '—'}
                </Text>
              </View>

              {data ? (
                <View
                  testID="composite-score-gate"
                  style={[
                    styles.gateBadge,
                    {
                      backgroundColor: gateColors.bg,
                      borderColor: gateColors.border,
                    },
                  ]}
                >
                  <Text style={[styles.gateBadgeText, { color: gateColors.text }]}>
                    {gateFailed
                      ? '✕ Gate Failed'
                      : gatePassed
                        ? '✓ Gate Passed'
                        : 'Gate N/A'}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>

          {/* Body */}
          <ScrollView
            style={styles.bodyScroll}
            contentContainerStyle={styles.bodyContent}
            showsVerticalScrollIndicator={true}
          >
            {isLoading && !data ? (
              <View style={styles.loadingState}>
                <ActivityIndicator size="large" color="#3B82F6" />
                <Text style={[styles.loadingLabel, { color: colors.textMuted }]}>
                  Fetching SEC EDGAR & market metrics for {displaySymbol}...
                </Text>
              </View>
            ) : error && !data ? (
              <View
                style={[
                  styles.errorBox,
                  {
                    backgroundColor: 'rgba(239, 68, 68, 0.12)',
                    borderColor: '#EF4444',
                  },
                ]}
              >
                <Text style={styles.errorTitle}>Unable to calculate Composite Score</Text>
                <Text style={[styles.errorMessage, { color: colors.text }]}>{error}</Text>
              </View>
            ) : data ? (
              <View style={styles.breakdownContainer}>
                {error ? (
                  <View
                    style={[
                      styles.inlineErrorBanner,
                      {
                        backgroundColor: 'rgba(239, 68, 68, 0.12)',
                        borderColor: '#EF4444',
                      },
                    ]}
                  >
                    <Text style={styles.inlineErrorText}>Refresh error: {error}</Text>
                  </View>
                ) : null}

                {/* Gate Failed Alert Banner */}
                {gateFailed && data.gate.reasons.length > 0 ? (
                  <View
                    style={[
                      styles.gateBanner,
                      {
                        backgroundColor: 'rgba(239, 68, 68, 0.12)',
                        borderColor: '#EF4444',
                      },
                    ]}
                  >
                    <Text style={[styles.gateBannerTitle, { color: isBlack ? '#FCA5A5' : '#B91C1C' }]}>
                      Disqualification Gate Failed
                    </Text>
                    <Text style={[styles.gateBannerReason, { color: colors.text }]}>
                      {data.gate.reasons.join(' • ')}
                    </Text>
                  </View>
                ) : null}

                {/* 5-Factor Breakdown */}
                <View style={styles.factorsList}>
                  {data.factors.map((factor) => {
                    const barColor = getScorePalette(factor.subScore, isBlack).color;
                    const fillPct =
                      factor.subScore !== null
                        ? Math.max(0, Math.min(100, factor.subScore))
                        : 0;
                    const ptsText =
                      factor.available && factor.weightedPoints !== null
                        ? `+${factor.weightedPoints.toFixed(1)} pts`
                        : '—';

                    return (
                      <View
                        key={factor.key}
                        testID={`composite-factor-${factor.key}`}
                        style={[
                          styles.factorRow,
                          {
                            backgroundColor: isBlack ? '#1E293B' : '#F8FAFC',
                            borderColor: colors.cardBorder,
                          },
                        ]}
                      >
                        <View style={styles.factorTopRow}>
                          <Text
                            style={[
                              styles.factorName,
                              { color: factor.available ? colors.text : colors.textMuted },
                            ]}
                            numberOfLines={1}
                          >
                            {formatWeightLabel(factor)}
                          </Text>
                          <Text style={[styles.factorRaw, { color: colors.text }]}>
                            {factor.rawDisplay}
                          </Text>
                        </View>

                        <View style={styles.factorBarRow}>
                          <View
                            style={[
                              styles.progressTrack,
                              { backgroundColor: isBlack ? '#334155' : '#E2E8F0' },
                            ]}
                          >
                            <View
                              style={[
                                styles.progressFill,
                                {
                                  width: `${fillPct}%`,
                                  backgroundColor: factor.available ? barColor : 'transparent',
                                },
                              ]}
                            />
                          </View>

                          <Text style={[styles.subScoreText, { color: barColor }]}>
                            {factor.subScore !== null ? `${Math.round(factor.subScore)}/100` : 'N/A'}
                          </Text>
                          <Text style={[styles.ptsText, { color: colors.textMuted }]}>
                            {ptsText}
                          </Text>
                        </View>

                        {factor.note ? (
                          <Text style={[styles.factorNote, { color: colors.textMuted }]}>
                            {factor.note}
                          </Text>
                        ) : null}
                      </View>
                    );
                  })}
                </View>

                {/* Split Adjustment / Informative Notices */}
                {data.fundamentalsSummary &&
                data.fundamentalsSummary.splitMultiplierApplied !== 1 ? (
                  <View
                    style={[
                      styles.noticeBox,
                      {
                        backgroundColor: isBlack
                          ? 'rgba(59, 130, 246, 0.14)'
                          : 'rgba(59, 130, 246, 0.08)',
                        borderColor: '#3B82F6',
                      },
                    ]}
                  >
                    <Text style={[styles.noticeText, { color: colors.text }]}>
                      Post-filing split adjustment applied (×
                      {data.fundamentalsSummary.splitMultiplierApplied}) to diluted share count.
                    </Text>
                  </View>
                ) : null}

                {data.notices.length > 0 ? (
                  <View
                    style={[
                      styles.noticeBox,
                      {
                        backgroundColor: isBlack
                          ? 'rgba(148, 163, 184, 0.10)'
                          : 'rgba(100, 116, 139, 0.08)',
                        borderColor: colors.cardBorder,
                      },
                    ]}
                  >
                    {data.notices.map((notice, idx) => (
                      <Text
                        key={idx}
                        style={[styles.noticeText, { color: colors.textMuted }]}
                      >
                        • {notice}
                      </Text>
                    ))}
                  </View>
                ) : null}

                {/* Help / Indicator Guide Toggle */}
                <TouchableOpacity
                  testID="composite-score-help-toggle"
                  style={[
                    styles.helpToggle,
                    {
                      backgroundColor: isBlack ? '#1E293B' : '#F1F5F9',
                      borderColor: colors.cardBorder,
                    },
                  ]}
                  onPress={() => setShowHelp((prev) => !prev)}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel={showHelp ? 'Hide indicator guide' : 'Show indicator guide'}
                >
                  <Text style={[styles.helpToggleText, { color: '#3B82F6' }]}>
                    {showHelp ? '▾ Hide Indicator Guide' : '▸ What do these indicators mean?'}
                  </Text>
                </TouchableOpacity>

                {showHelp ? (
                  <View
                    testID="composite-score-help-panel"
                    style={[
                      styles.helpPanel,
                      {
                        backgroundColor: isBlack
                          ? 'rgba(30, 41, 59, 0.8)'
                          : 'rgba(248, 250, 252, 0.95)',
                        borderColor: colors.cardBorder,
                      },
                    ]}
                  >
                    <Text style={[styles.helpSectionTitle, { color: colors.text }]}>
                      📊 Indicator Guide
                    </Text>
                    <Text style={[styles.helpIntro, { color: colors.textMuted }]}>
                      The Composite Score (0–100) is a weighted sum of five normalised factors
                      drawn from SEC EDGAR fundamentals and market technicals. Each factor is
                      scaled to 0–100, multiplied by its weight, and summed.
                    </Text>

                    {INDICATOR_HELP.map((item) => (
                      <View
                        key={item.key}
                        style={[
                          styles.helpItem,
                          {
                            backgroundColor: isBlack
                              ? 'rgba(51, 65, 85, 0.5)'
                              : 'rgba(226, 232, 240, 0.5)',
                            borderColor: colors.cardBorder,
                          },
                        ]}
                      >
                        <View style={styles.helpItemHeader}>
                          <Text style={[styles.helpItemTitle, { color: colors.text }]}>
                            {item.title}
                          </Text>
                          <Text style={[styles.helpItemWeight, { color: '#3B82F6' }]}>
                            {item.weight}
                          </Text>
                        </View>
                        <Text style={[styles.helpItemDesc, { color: colors.textMuted }]}>
                          {item.description}
                        </Text>
                        <Text style={[styles.helpItemScale, { color: isBlack ? '#94A3B8' : '#64748B' }]}>
                          Scale: {item.scale}
                        </Text>
                      </View>
                    ))}

                    {/* Gate Explanation */}
                    <View
                      style={[
                        styles.helpItem,
                        {
                          backgroundColor: isBlack
                            ? 'rgba(127, 29, 29, 0.25)'
                            : 'rgba(254, 226, 226, 0.6)',
                          borderColor: isBlack ? '#7F1D1D' : '#FECACA',
                        },
                      ]}
                    >
                      <Text style={[styles.helpItemTitle, { color: isBlack ? '#FCA5A5' : '#B91C1C' }]}>
                        🚫 {GATE_HELP.title}
                      </Text>
                      <Text style={[styles.helpItemDesc, { color: colors.textMuted }]}>
                        {GATE_HELP.description}
                      </Text>
                    </View>

                    {/* Score Ranges */}
                    <View
                      style={[
                        styles.helpItem,
                        {
                          backgroundColor: isBlack
                            ? 'rgba(51, 65, 85, 0.5)'
                            : 'rgba(226, 232, 240, 0.5)',
                          borderColor: colors.cardBorder,
                        },
                      ]}
                    >
                      <Text style={[styles.helpItemTitle, { color: colors.text }]}>
                        🎯 Score Ranges
                      </Text>
                      <Text style={[styles.helpItemDesc, { color: colors.textMuted }]}>
                        {'• '}
                        <Text style={{ color: isBlack ? '#34D399' : '#059669', fontWeight: '700' }}>70–100 (Green)</Text>
                        {' — Strong buy candidate with good fundamentals and favourable technicals.\n'}
                        {'• '}
                        <Text style={{ color: isBlack ? '#FBBF24' : '#D97706', fontWeight: '700' }}>40–69 (Amber)</Text>
                        {' — Mixed signals; review individual factors before acting.\n'}
                        {'• '}
                        <Text style={{ color: isBlack ? '#F87171' : '#DC2626', fontWeight: '700' }}>0–39 (Red)</Text>
                        {' — Weak overall profile; significant headwinds in multiple areas.'}
                      </Text>
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}
          </ScrollView>

          {/* Footer */}
          <View style={[styles.footer, { borderTopColor: colors.cardBorder }]}>
            <TouchableOpacity
              testID="composite-score-refresh-btn"
              style={[
                styles.refreshBtn,
                {
                  backgroundColor: isBlack ? 'rgba(59, 130, 246, 0.18)' : '#EFF6FF',
                  borderColor: '#3B82F6',
                  opacity: isLoading ? 0.65 : 1,
                },
              ]}
              onPress={onRefresh}
              disabled={isLoading}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel="Recalculate and Refresh Composite Score"
            >
              {isLoading ? (
                <ActivityIndicator size="small" color="#3B82F6" />
              ) : (
                <Text style={styles.refreshBtnText}>↻ Recalculate / Refresh</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              testID="composite-score-close-btn"
              style={[
                styles.closeBtn,
                {
                  backgroundColor: isBlack ? '#1E293B' : '#F1F5F9',
                  borderColor: colors.cardBorder,
                },
              ]}
              onPress={onClose}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel="Close Composite Score dialog"
            >
              <Text style={[styles.closeBtnText, { color: colors.text }]}>Close</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 14,
  },
  dialogCard: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '90%',
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 14,
    elevation: 10,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    gap: 10,
  },
  headerLeft: {
    flex: 1,
    minWidth: 0,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  },
  tickerText: {
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  priceText: {
    fontSize: 15,
    fontWeight: '700',
  },
  companyText: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  timestampText: {
    fontSize: 10,
    marginTop: 4,
  },
  headerRight: {
    alignItems: 'flex-end',
    gap: 6,
    flexShrink: 0,
  },
  scoreBadge: {
    minWidth: 68,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1.5,
    alignItems: 'center',
  },
  scoreBadgeLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  scoreBadgeValue: {
    fontSize: 22,
    fontWeight: '900',
    lineHeight: 26,
  },
  gateBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  gateBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  bodyScroll: {
    flexGrow: 0,
  },
  bodyContent: {
    padding: 14,
  },
  loadingState: {
    paddingVertical: 32,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  loadingLabel: {
    fontSize: 12,
    textAlign: 'center',
  },
  errorBox: {
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    gap: 4,
  },
  errorTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#EF4444',
  },
  errorMessage: {
    fontSize: 12,
    lineHeight: 17,
  },
  inlineErrorBanner: {
    padding: 8,
    borderRadius: 6,
    borderWidth: 1,
  },
  inlineErrorText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#EF4444',
  },
  breakdownContainer: {
    gap: 10,
  },
  gateBanner: {
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    gap: 2,
  },
  gateBannerTitle: {
    fontSize: 12,
    fontWeight: '800',
  },
  gateBannerReason: {
    fontSize: 11,
    fontWeight: '600',
  },
  factorsList: {
    gap: 8,
  },
  factorRow: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    gap: 6,
  },
  factorTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  factorName: {
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
  },
  factorRaw: {
    fontSize: 12,
    fontWeight: '800',
  },
  factorBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  progressTrack: {
    flex: 1,
    height: 7,
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 4,
  },
  subScoreText: {
    fontSize: 11,
    fontWeight: '800',
    minWidth: 44,
    textAlign: 'right',
  },
  ptsText: {
    fontSize: 11,
    fontWeight: '700',
    minWidth: 56,
    textAlign: 'right',
  },
  factorNote: {
    fontSize: 10,
    fontStyle: 'italic',
  },
  noticeBox: {
    padding: 9,
    borderRadius: 8,
    borderWidth: 1,
    gap: 3,
  },
  noticeText: {
    fontSize: 10.5,
    lineHeight: 15,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: 1,
    gap: 10,
  },
  refreshBtn: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 36,
  },
  refreshBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#3B82F6',
  },
  closeBtn: {
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 36,
  },
  closeBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  helpToggle: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  helpToggleText: {
    fontSize: 12,
    fontWeight: '700',
  },
  helpPanel: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  helpSectionTitle: {
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  helpIntro: {
    fontSize: 11,
    lineHeight: 16,
  },
  helpItem: {
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    gap: 4,
  },
  helpItemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  helpItemTitle: {
    fontSize: 12,
    fontWeight: '800',
  },
  helpItemWeight: {
    fontSize: 11,
    fontWeight: '800',
  },
  helpItemDesc: {
    fontSize: 11,
    lineHeight: 16,
  },
  helpItemScale: {
    fontSize: 10,
    fontWeight: '600',
    fontStyle: 'italic',
    marginTop: 2,
  },
});
