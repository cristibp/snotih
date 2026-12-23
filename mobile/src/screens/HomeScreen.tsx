import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useExchangeRates } from '../hooks/useExchangeRates';
import { useHistory } from '../hooks/useHistory';
import { useMarketPredictor } from '../hooks/useMarketPredictor';
import MonthlyStatsList from '../components/MonthlyStatsList';
import RateChart from '../components/RateChart';
import PredictorCard from '../components/PredictorCard';
import DropdownSelector, { DropdownOption } from '../components/DropdownSelector';
import { HistoryEntry } from '../api/types';
import buildInfo from '../constants/buildInfo.json';

import { useTheme } from '../theme/ThemeContext';

const INTERVAL_OPTIONS: DropdownOption[] = [
  { label: '1 Lună', value: '1m' },
  { label: '3 Luni', value: '3m' },
  { label: '6 Luni', value: '6m' },
  { label: '1 An', value: '1y' },
  { label: '5 Ani', value: '5y' },
  { label: '10 Ani', value: '10y' },
  { label: 'Tot istoricul', value: 'all' },
];

function filterHistory(data: HistoryEntry[], interval: string): HistoryEntry[] {
  if (interval === 'all') return data;

  const now = new Date();
  const cutoffDate = new Date();

  switch (interval) {
    case '1m':
      cutoffDate.setMonth(now.getMonth() - 1);
      break;
    case '3m':
      cutoffDate.setMonth(now.getMonth() - 3);
      break;
    case '6m':
      cutoffDate.setMonth(now.getMonth() - 6);
      break;
    case '1y':
      cutoffDate.setFullYear(now.getFullYear() - 1);
      break;
    case '5y':
      cutoffDate.setFullYear(now.getFullYear() - 5);
      break;
    case '10y':
      cutoffDate.setFullYear(now.getFullYear() - 10);
      break;
    default:
      return data;
  }

  const cutoffStr = cutoffDate.toISOString().slice(0, 10);
  return data.filter((entry) => entry.date >= cutoffStr);
}

function downsampleData(data: HistoryEntry[], maxPoints = 80): HistoryEntry[] {
  if (data.length <= maxPoints) return data;
  const step = Math.ceil(data.length / maxPoints);
  return data.filter((_, idx) => idx % step === 0);
}

export default function HomeScreen() {
  const { colors, isBlack } = useTheme();
  const { rates, isLoading, error, refresh } = useExchangeRates();
  const { history, monthlyStats, refresh: refreshHistory } = useHistory();
  const {
    prediction,
    intradayAverage,
    moneyMarket,
    isLoading: isPredictorLoading,
    refresh: refreshPredictor,
  } = useMarketPredictor(rates?.date);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedInterval, setSelectedInterval] = useState<string>('1m');

  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([refresh(), refreshHistory(), refreshPredictor()]);
    setRefreshing(false);
  }, [refresh, refreshHistory, refreshPredictor]);

  const filteredHistory = filterHistory(history, selectedInterval);
  const chartHistory = downsampleData(filteredHistory, 80);
  const chartHistoryWithConversion = chartHistory.map((entry) => ({
    ...entry,
    ronToUsd100: entry.eurRonBnr > 0 ? (100 * entry.eurUsdYahoo) / entry.eurRonBnr : 0,
  }));
  const activeEntry = activeIndex !== null && chartHistoryWithConversion[activeIndex]
    ? chartHistoryWithConversion[activeIndex]
    : chartHistoryWithConversion.length > 0 
      ? chartHistoryWithConversion[chartHistoryWithConversion.length - 1]
      : null;

  // Find index in the full history to get the true previous day
  const fullIndex = activeEntry 
    ? history.findIndex((h) => h.date === activeEntry.date) 
    : -1;

  const prevEntry = fullIndex > 0 ? history[fullIndex - 1] : null;

  // Compute averages and medians for the selected interval
  const computeMedian = (arr: number[]): number => {
    if (arr.length === 0) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };

  const eurRonVals = filteredHistory.map((h) => h.eurRonBnr).filter((v) => v > 0);
  const ronEurVals = filteredHistory.map((h) => (h.eurRonBnr > 0 ? 1 / h.eurRonBnr : 0)).filter((v) => v > 0);
  const eurUsdVals = filteredHistory.map((h) => h.eurUsdYahoo).filter((v) => v > 0);
  const ronToUsdVals = filteredHistory
    .map((h) => (h.eurRonBnr > 0 ? (100 * h.eurUsdYahoo) / h.eurRonBnr : 0))
    .filter((v) => v > 0);

  const avgEurRon = eurRonVals.length > 0 ? eurRonVals.reduce((sum, v) => sum + v, 0) / eurRonVals.length : 0;
  const medianEurRon = computeMedian(eurRonVals);

  const avgRonEur = ronEurVals.length > 0 ? ronEurVals.reduce((sum, v) => sum + v, 0) / ronEurVals.length : 0;
  const medianRonEur = computeMedian(ronEurVals);

  const avgEurUsd = eurUsdVals.length > 0 ? eurUsdVals.reduce((sum, v) => sum + v, 0) / eurUsdVals.length : 0;
  const medianEurUsd = computeMedian(eurUsdVals);

  const avgRonToUsd = ronToUsdVals.length > 0 ? ronToUsdVals.reduce((sum, v) => sum + v, 0) / ronToUsdVals.length : 0;
  const medianRonToUsd = computeMedian(ronToUsdVals);

  const dispEurRon = activeEntry ? activeEntry.eurRonBnr : (rates ? rates.eurRonBnr : 0);
  const viewingLatest =
    !activeEntry || !rates?.date || activeEntry.date === rates.date;
  const dispRonEur = viewingLatest && rates?.ronEur
    ? rates.ronEur
    : activeEntry?.ronEurTradingView && activeEntry.ronEurTradingView > 0
      ? activeEntry.ronEurTradingView
      : dispEurRon > 0
        ? 1 / dispEurRon
        : 0;
  const dispEurUsd = activeEntry ? activeEntry.eurUsdYahoo : (rates ? rates.eurUsdYahoo : 0);
  const dispRonToUsd = activeEntry 
    ? (activeEntry.eurRonBnr > 0 ? (100 * activeEntry.eurUsdYahoo) / activeEntry.eurRonBnr : 0)
    : (rates && rates.eurRonBnr > 0 ? (100 * rates.eurUsdYahoo) / rates.eurRonBnr : 0);

  const prevEurRon = prevEntry ? prevEntry.eurRonBnr : null;
  const prevRonEur =
    viewingLatest && rates?.ronEurPrevClose
      ? rates.ronEurPrevClose
      : prevEntry?.ronEurTradingView && prevEntry.ronEurTradingView > 0
        ? prevEntry.ronEurTradingView
        : prevEurRon && prevEurRon > 0
          ? 1 / prevEurRon
          : null;
  const prevEurUsd = prevEntry ? prevEntry.eurUsdYahoo : null;
  const prevRonToUsd = prevEntry && prevEntry.eurRonBnr > 0 
    ? (100 * prevEntry.eurUsdYahoo) / prevEntry.eurRonBnr 
    : null;

  const RateComparison = ({
    currentVal,
    prevVal,
    avgVal,
    medianVal,
  }: {
    currentVal: number;
    prevVal: number | null;
    avgVal: number;
    medianVal: number;
  }) => {
    let prevStr = 'Față de ieri: N/A';
    let prevColor = colors.textMuted;
    if (prevVal !== null && prevVal > 0) {
      const diff = ((currentVal - prevVal) / prevVal) * 100;
      const sign = diff >= 0 ? '+' : '';
      const word = diff >= 0 ? 'apreciat' : 'depreciat';
      prevStr = `Față de ieri: ${sign}${diff.toFixed(2)}% (${word})`;
      prevColor = diff >= 0 ? colors.success : colors.danger;
    }

    let avgStr = 'Medie: N/A';
    let avgColor = colors.textMuted;
    if (avgVal > 0) {
      const diff = ((currentVal - avgVal) / avgVal) * 100;
      const sign = diff >= 0 ? '+' : '';
      const word = diff >= 0 ? 'apreciat' : 'depreciat';
      avgStr = `Medie (${avgVal.toFixed(4)}): ${sign}${diff.toFixed(2)}% (${word})`;
      avgColor = diff >= 0 ? colors.success : colors.danger;
    }

    let medianStr = 'Mediană: N/A';
    let medianColor = colors.textMuted;
    if (medianVal > 0) {
      const diff = ((currentVal - medianVal) / medianVal) * 100;
      const sign = diff >= 0 ? '+' : '';
      const word = diff >= 0 ? 'apreciat' : 'depreciat';
      medianStr = `Mediană (${medianVal.toFixed(4)}): ${sign}${diff.toFixed(2)}% (${word})`;
      medianColor = diff >= 0 ? colors.success : colors.danger;
    }

    return (
      <View style={styles.comparisonContainer}>
        <View style={styles.comparisonItem}>
          <Text style={[styles.comparisonText, { color: prevColor }]}>{prevStr}</Text>
        </View>
        <View style={styles.comparisonItem}>
          <Text style={[styles.comparisonText, { color: avgColor }]}>{avgStr}</Text>
        </View>
        <View style={styles.comparisonItem}>
          <Text style={[styles.comparisonText, { color: medianColor }]}>{medianStr}</Text>
        </View>
      </View>
    );
  };

  return (
    <ScrollView
      contentContainerStyle={[styles.container, { backgroundColor: colors.background }]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
    >
      <Text style={[styles.title, { color: colors.text }]}>Curs Valutar</Text>

      {isLoading && !rates && <ActivityIndicator size="large" color={colors.primary} />}

      {error && <Text style={[styles.error, { color: colors.danger }]}>{error}</Text>}

      {(activeEntry || rates) && (
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.card,
              borderColor: colors.cardBorder,
              borderWidth: isBlack ? 1 : 0,
            },
          ]}
        >
          <Text style={[styles.date, { color: colors.textMuted }]}>
            Data: {activeEntry ? activeEntry.date : rates?.date} 
            {activeIndex !== null ? ' (Selectat din grafic)' : ' (Cel mai recent)'}
          </Text>

          <View style={[styles.rateBlock, { borderBottomColor: colors.divider }]}>
            <View style={[styles.row, { borderBottomColor: colors.divider }]}>
              <Text style={[styles.label, { color: colors.text }]}>EUR/RON (BNR)</Text>
              <Text style={[styles.value, { color: colors.primary }]}>{dispEurRon.toFixed(4)}</Text>
            </View>
            <RateComparison currentVal={dispEurRon} prevVal={prevEurRon} avgVal={avgEurRon} medianVal={medianEurRon} />
          </View>

          <View style={[styles.rateBlock, { borderBottomColor: colors.divider }]}>
            <View style={[styles.row, { borderBottomColor: colors.divider }]}>
              <Text style={[styles.label, { color: colors.text }]}>
                {viewingLatest ? 'RON/EUR (TradingView)' : 'RON/EUR'}
              </Text>
              <Text style={[styles.value, { color: colors.primary }]}>
                {dispRonEur.toFixed(4)} <Text style={{ fontSize: 13, color: colors.textMuted }}>(100 L = {(dispRonEur * 100).toFixed(2)} €)</Text>
              </Text>
            </View>
            <RateComparison currentVal={dispRonEur} prevVal={prevRonEur} avgVal={avgRonEur} medianVal={medianRonEur} />
          </View>

          <View style={[styles.rateBlock, { borderBottomColor: colors.divider }]}>
            <View style={[styles.row, { borderBottomColor: colors.divider }]}>
              <Text style={[styles.label, { color: colors.text }]}>EUR/USD</Text>
              <Text style={[styles.value, { color: colors.accentBlue }]}>{dispEurUsd.toFixed(4)}</Text>
            </View>
            <RateComparison currentVal={dispEurUsd} prevVal={prevEurUsd} avgVal={avgEurUsd} medianVal={medianEurUsd} />
          </View>

          <View style={[styles.rateBlock, { borderBottomColor: colors.divider }]}>
            <View style={[styles.row, { borderBottomColor: colors.divider }]}>
              <Text style={[styles.label, { color: colors.text }]}>100 RON în USD</Text>
              <Text style={[styles.value, { color: colors.accentPurple }]}>
                {dispRonToUsd.toFixed(2)} $
              </Text>
            </View>
            <RateComparison currentVal={dispRonToUsd} prevVal={prevRonToUsd} avgVal={avgRonToUsd} medianVal={medianRonToUsd} />
          </View>
        </View>
      )}

      {/* Predictor & Analiza Piata Interbancara */}
      <PredictorCard
        prediction={prediction}
        intradayAverage={intradayAverage}
        moneyMarket={moneyMarket}
        isLoading={isPredictorLoading}
      />

      <Text style={[styles.sectionTitle, { color: colors.text }]}>Evoluție Grafice</Text>
      <DropdownSelector
        options={INTERVAL_OPTIONS}
        selectedValue={selectedInterval}
        onValueChange={(value) => {
          setSelectedInterval(value);
          setActiveIndex(null);
        }}
      />

      <RateChart
        title="Evolutie EUR/RON (BNR)"
        history={chartHistoryWithConversion}
        dataKey="eurRonBnr"
        color={colors.primary}
        activeIndex={activeIndex}
        setActiveIndex={setActiveIndex}
      />

      <RateChart
        title="Evolutie EUR/USD"
        history={chartHistoryWithConversion}
        dataKey="eurUsdYahoo"
        color={colors.accentBlue}
        activeIndex={activeIndex}
        setActiveIndex={setActiveIndex}
      />

      <RateChart
        title="Evolutie Valoare 100 RON in USD"
        history={chartHistoryWithConversion}
        dataKey="ronToUsd100"
        color={colors.accentPurple}
        activeIndex={activeIndex}
        setActiveIndex={setActiveIndex}
      />

      <MonthlyStatsList stats={monthlyStats} />

      <View style={styles.footerContainer}>
        <Text style={[styles.lastModifiedText, { color: colors.textSubtle }]}>
          Ultima modificare cod: {buildInfo.lastModified}
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    alignItems: 'center',
    paddingTop: 60,
    paddingHorizontal: 20,
    backgroundColor: '#F5F7FA',
  },
  title: {
    fontSize: 28,
    fontWeight: '700',
    marginBottom: 24,
    color: '#1B1F23',
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1B1F23',
    marginTop: 24,
    alignSelf: 'flex-start',
  },
  card: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  date: {
    fontSize: 14,
    color: '#6B7280',
    marginBottom: 16,
    textAlign: 'center',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F0F0F0',
  },
  label: {
    fontSize: 16,
    color: '#374151',
    fontWeight: '500',
  },
  value: {
    fontSize: 18,
    color: '#2E7D32',
    fontWeight: '700',
  },
  error: {
    color: '#DC2626',
    marginBottom: 16,
    textAlign: 'center',
  },
  hint: {
    marginTop: 20,
    color: '#9CA3AF',
    fontSize: 12,
  },
  rateBlock: {
    marginBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F0F0F0',
    paddingBottom: 8,
  },
  comparisonContainer: {
    marginTop: 4,
  },
  comparisonRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 2,
    paddingHorizontal: 4,
  },
  comparisonItem: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    marginTop: 2,
    paddingHorizontal: 4,
  },
  comparisonText: {
    fontSize: 11,
    fontWeight: '600',
  },
  footerContainer: {
    width: '100%',
    alignItems: 'flex-end',
    marginTop: 24,
    marginBottom: 16,
  },
  lastModifiedText: {
    fontSize: 11,
    color: '#9CA3AF',
    fontStyle: 'italic',
  },
});
