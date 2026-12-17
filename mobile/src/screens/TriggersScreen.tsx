import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
} from 'react-native';
import { ScrollView, TouchableOpacity, View } from '../compat/layout';
import {
  checkTriggersNow,
  createTriggerRule,
  deleteTriggerRule,
  fetchTriggersWithConfig,
  fetchWatchlistQuotes,
  searchWatchlistSymbols,
  updateTriggerRule,
} from '../api/client';
import { formatRearmIntervalLabel } from '../components/TriggerNotificationPopup';
import {
  MarketQuote,
  TriggerCondition,
  TriggerMetric,
  TriggerNotification,
  TriggerRule,
  TriggerValueMode,
  WatchlistSymbolMeta,
} from '../api/types';
import { useTheme } from '../theme/ThemeContext';

type TriggerFilter = 'all' | 'active' | 'triggered' | 'paused';

export interface TriggerPrefill {
  symbol: string;
  price?: number;
  key: number;
}

interface TriggersScreenProps {
  isActive?: boolean;
  onNotificationsFired?: (notifications: TriggerNotification[]) => void;
  prefill?: TriggerPrefill | null;
}

export default function TriggersScreen({
  isActive = true,
  onNotificationsFired,
  prefill,
}: TriggersScreenProps) {
  const { colors, isBlack } = useTheme();

  const [triggers, setTriggers] = useState<TriggerRule[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [isChecking, setIsChecking] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [filter, setFilter] = useState<TriggerFilter>('all');

  // Symbol lookup state
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<WatchlistSymbolMeta[]>([]);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [selectedSymbol, setSelectedSymbol] = useState<string>('');
  const [selectedName, setSelectedName] = useState<string>('');
  const [selectedExchange, setSelectedExchange] = useState<string>('');
  const [selectedQuote, setSelectedQuote] = useState<MarketQuote | null>(null);
  const [isLoadingQuote, setIsLoadingQuote] = useState<boolean>(false);

  // Trigger form state
  const [metric, setMetric] = useState<TriggerMetric>('price');
  const [valueMode, setValueMode] = useState<TriggerValueMode>('absolute');
  const [condition, setCondition] = useState<TriggerCondition>('below');
  const [targetInput, setTargetInput] = useState<string>('');
  const [sendToDiscord, setSendToDiscord] = useState<boolean>(true); // enabled by default
  const [autoRearm, setAutoRearm] = useState<boolean>(false);
  const [defaultRearmSeconds, setDefaultRearmSeconds] = useState<number>(300);
  const [rearmPresetsSeconds, setRearmPresetsSeconds] = useState<number[]>([30, 300, 900, 1800, 3600, 10800]);
  const [rearmDropdownRule, setRearmDropdownRule] = useState<TriggerRule | null>(null);
  const [rearmIntervalSeconds, setRearmIntervalSeconds] = useState<number>(300);
  const [noteInput, setNoteInput] = useState<string>('');

  // Edit trigger modal state
  const [editingRule, setEditingRule] = useState<TriggerRule | null>(null);
  const [editMetric, setEditMetric] = useState<TriggerMetric>('price');
  const [editValueMode, setEditValueMode] = useState<TriggerValueMode>('absolute');
  const [editCondition, setEditCondition] = useState<TriggerCondition>('below');
  const [editTargetInput, setEditTargetInput] = useState<string>('');
  const [editNoteInput, setEditNoteInput] = useState<string>('');
  const [editSendToDiscord, setEditSendToDiscord] = useState<boolean>(true);
  const [editAutoRearm, setEditAutoRearm] = useState<boolean>(false);
  const [editRearmIntervalSeconds, setEditRearmIntervalSeconds] = useState<number>(300);
  const [editResetTriggered, setEditResetTriggered] = useState<boolean>(false);
  const [editQuote, setEditQuote] = useState<MarketQuote | null>(null);
  const [isLoadingEditQuote, setIsLoadingEditQuote] = useState<boolean>(false);
  const [isUpdating, setIsUpdating] = useState<boolean>(false);
  const [editError, setEditError] = useState<string | null>(null);

  const searchTimerRef = useRef<NodeJS.Timeout | null>(null);

  const loadTriggers = useCallback(async (forceRefresh = false) => {
    try {
      const { triggers: list, config } = await fetchTriggersWithConfig(forceRefresh);
      setTriggers(list);
      if (config?.defaultRearmIntervalSeconds > 0) {
        setDefaultRearmSeconds(config.defaultRearmIntervalSeconds);
        setRearmIntervalSeconds((prev) =>
          prev === 300 ? config.defaultRearmIntervalSeconds : prev
        );
      }
      if (Array.isArray(config?.rearmIntervalPresetsSeconds) && config.rearmIntervalPresetsSeconds.length > 0) {
        const merged = Array.from(
          new Set([
            ...config.rearmIntervalPresetsSeconds,
            config.defaultRearmIntervalSeconds || 300,
          ])
        ).sort((a, b) => a - b);
        setRearmPresetsSeconds(merged);
      }
    } catch (err: any) {
      setStatusMessage({
        type: 'err',
        text: err?.message || 'Nu s-au putut încărca triggerele.',
      });
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadTriggers(false);
  }, [loadTriggers]);

  useEffect(() => {
    if (isActive) {
      loadTriggers(false);
    }
  }, [isActive, loadTriggers]);

  const handleSelectSymbol = useCallback(async (symbol: string, name?: string, exchange?: string) => {
    const clean = symbol.trim().toUpperCase();
    if (!clean) return;
    setSelectedSymbol(clean);
    setSelectedName(name || clean);
    setSelectedExchange(exchange || '');
    setSearchQuery('');
    setSearchResults([]);
    setIsLoadingQuote(true);
    setStatusMessage(null);
    try {
      const res = await fetchWatchlistQuotes([clean], false);
      const q = res.quotes?.[clean] || null;
      setSelectedQuote(q);
      if (q?.name && !name) {
        setSelectedName(q.name);
      }
      if (q?.exchange && !exchange) {
        setSelectedExchange(q.exchange);
      }
    } catch {
      setSelectedQuote(null);
    } finally {
      setIsLoadingQuote(false);
    }
  }, []);

  useEffect(() => {
    if (!prefill || !prefill.symbol) return;
    setMetric('price');
    setValueMode('absolute');
    if (typeof prefill.price === 'number' && prefill.price > 0) {
      setTargetInput(prefill.price.toFixed(2));
    }
    handleSelectSymbol(prefill.symbol);
  }, [prefill?.key, handleSelectSymbol]);

  // Debounced symbol lookup
  useEffect(() => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    const trimmed = searchQuery.trim();
    if (trimmed.length < 1) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    searchTimerRef.current = setTimeout(async () => {
      try {
        const results = await searchWatchlistSymbols(trimmed);
        setSearchResults(results.slice(0, 8));
      } catch {
        setSearchResults([]);
      } finally {
        setIsSearching(false);
      }
    }, 300);

    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, [searchQuery]);

  const getMetricReference = (quote: MarketQuote | null, m: TriggerMetric): number | null => {
    if (!quote || quote.price <= 0) return null;
    if (m === 'rsi') {
      return typeof quote.rsi14 === 'number' ? quote.rsi14 : null;
    }
    return typeof quote.price === 'number' ? quote.price : null;
  };

  const computeEffectiveTargetPreview = (
    rawTarget: string,
    mode: TriggerValueMode,
    cond: TriggerCondition,
    refValue: number | null
  ): number | null => {
    const num = Number(rawTarget.replace(',', '.'));
    if (!Number.isFinite(num) || num <= 0) return null;
    if (mode === 'absolute') return num;
    if (refValue === null || refValue <= 0) return null;
    const factor = cond === 'above' ? 1 + num / 100 : 1 - num / 100;
    return refValue * factor;
  };

  const currentMetricReference = useMemo(
    () => getMetricReference(selectedQuote, metric),
    [selectedQuote, metric]
  );

  const previewEffectiveTarget = useMemo(
    () => computeEffectiveTargetPreview(targetInput, valueMode, condition, currentMetricReference),
    [targetInput, valueMode, condition, currentMetricReference]
  );

  const editCurrentMetricReference = useMemo(() => {
    const liveRef = getMetricReference(editQuote, editMetric);
    if (liveRef !== null) return liveRef;
    if (
      editingRule &&
      editingRule.metric === editMetric &&
      typeof editingRule.referenceValue === 'number' &&
      editingRule.referenceValue > 0
    ) {
      return editingRule.referenceValue;
    }
    return null;
  }, [editQuote, editMetric, editingRule]);

  const editPreviewEffectiveTarget = useMemo(
    () =>
      computeEffectiveTargetPreview(
        editTargetInput,
        editValueMode,
        editCondition,
        editCurrentMetricReference
      ),
    [editTargetInput, editValueMode, editCondition, editCurrentMetricReference]
  );

  const handleCreateTrigger = async () => {
    if (!selectedSymbol) {
      setStatusMessage({ type: 'err', text: 'Selectează mai întâi un simbol.' });
      return;
    }
    const numericTarget = Number(targetInput.replace(',', '.'));
    if (!Number.isFinite(numericTarget) || numericTarget <= 0) {
      setStatusMessage({ type: 'err', text: 'Introdu o valoare țintă validă (> 0).' });
      return;
    }
    if (valueMode === 'percentage' && (currentMetricReference === null || currentMetricReference <= 0)) {
      setStatusMessage({
        type: 'err',
        text: `Nu există o valoare curentă ${metric === 'rsi' ? 'RSI' : 'de preț'} pentru calculul procentual.`,
      });
      return;
    }

    setIsSaving(true);
    setStatusMessage(null);
    try {
      const created = await createTriggerRule({
        symbol: selectedSymbol,
        name: selectedName || selectedQuote?.name,
        currency: selectedQuote?.currency,
        exchange: selectedExchange || selectedQuote?.exchange,
        metric,
        valueMode,
        condition,
        targetValue: numericTarget,
        referenceValue: valueMode === 'percentage' ? currentMetricReference : null,
        sendToDiscord,
        enabled: true,
        autoRearm,
        rearmIntervalSeconds,
        note: noteInput.trim() || undefined,
      });
      setTriggers((prev) => [created, ...prev]);
      setTargetInput('');
      setNoteInput('');
      setStatusMessage({
        type: 'ok',
        text: `Trigger salvat pe GitHub pentru ${created.symbol} (${created.sendToDiscord ? 'Discord ON' : 'Discord OFF'}).`,
      });
    } catch (err: any) {
      setStatusMessage({
        type: 'err',
        text: err?.message || 'Eroare la salvarea triggerului.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleCheckNow = async () => {
    setIsChecking(true);
    setStatusMessage(null);
    try {
      const summary = await checkTriggersNow();
      setTriggers(summary.triggers);
      if (summary.notifications.length > 0 && onNotificationsFired) {
        onNotificationsFired(summary.notifications);
      }
      const skippedText =
        summary.skippedClosedCount && summary.skippedClosedCount > 0
          ? ` • Sărite (bursă închisă): ${summary.skippedClosedCount}`
          : '';
      setStatusMessage({
        type: 'ok',
        text: `Verificate ${summary.totalChecked} triggere active${skippedText} • Declanșate: ${summary.totalTriggered}${
          summary.discordNotifiedCount > 0 ? ` • Discord: ${summary.discordNotifiedCount}` : ''
        }.`,
      });
    } catch (err: any) {
      setStatusMessage({
        type: 'err',
        text: err?.message || 'Eroare la verificarea triggerelor.',
      });
    } finally {
      setIsChecking(false);
    }
  };

  const handleToggleEnabled = async (rule: TriggerRule) => {
    try {
      const isRearm = Boolean(rule.triggeredAt) && !rule.enabled;
      const updated = await updateTriggerRule(rule.id, {
        enabled: !rule.enabled,
        resetTriggered: isRearm,
      });
      setTriggers((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err: any) {
      setStatusMessage({ type: 'err', text: err?.message || 'Eroare la actualizare.' });
    }
  };

  const handleToggleDiscord = async (rule: TriggerRule) => {
    try {
      const updated = await updateTriggerRule(rule.id, {
        sendToDiscord: !rule.sendToDiscord,
      });
      setTriggers((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err: any) {
      setStatusMessage({ type: 'err', text: err?.message || 'Eroare la actualizare Discord.' });
    }
  };

  const handleSelectAutoRearm = async (rule: TriggerRule, intervalSeconds: number | null) => {
    setRearmDropdownRule(null);
    try {
      const updated = await updateTriggerRule(rule.id, {
        autoRearm: intervalSeconds !== null,
        rearmIntervalSeconds: intervalSeconds ?? rule.rearmIntervalSeconds ?? defaultRearmSeconds,
      });
      setTriggers((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err: any) {
      setStatusMessage({ type: 'err', text: err?.message || 'Eroare la actualizare auto-rearm.' });
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteTriggerRule(id);
      setTriggers((prev) => prev.filter((t) => t.id !== id));
    } catch (err: any) {
      setStatusMessage({ type: 'err', text: err?.message || 'Eroare la ștergere.' });
    }
  };

  const handleStartEdit = useCallback(async (rule: TriggerRule) => {
    setEditingRule(rule);
    setEditMetric(rule.metric);
    setEditValueMode(rule.valueMode);
    setEditCondition(rule.condition);
    setEditTargetInput(String(rule.targetValue));
    setEditNoteInput(rule.note || '');
    setEditSendToDiscord(Boolean(rule.sendToDiscord));
    setEditAutoRearm(Boolean(rule.autoRearm));
    setEditRearmIntervalSeconds(rule.rearmIntervalSeconds ?? defaultRearmSeconds);
    setEditResetTriggered(Boolean(rule.triggeredAt) && !rule.enabled);
    setEditQuote(null);
    setEditError(null);
    setIsLoadingEditQuote(true);
    try {
      const res = await fetchWatchlistQuotes([rule.symbol], false);
      setEditQuote(res.quotes?.[rule.symbol] || null);
    } catch {
      setEditQuote(null);
    } finally {
      setIsLoadingEditQuote(false);
    }
  }, []);

  const handleCloseEdit = () => {
    if (isUpdating) return;
    setEditingRule(null);
    setEditError(null);
  };

  const handleSaveEdit = async () => {
    if (!editingRule) return;
    const numericTarget = Number(editTargetInput.replace(',', '.'));
    if (!Number.isFinite(numericTarget) || numericTarget <= 0) {
      setEditError('Introdu o valoare țintă validă (> 0).');
      return;
    }
    if (
      editValueMode === 'percentage' &&
      (editCurrentMetricReference === null || editCurrentMetricReference <= 0)
    ) {
      setEditError(
        `Nu există o valoare curentă ${editMetric === 'rsi' ? 'RSI' : 'de preț'} pentru calculul procentual.`
      );
      return;
    }

    setIsUpdating(true);
    setEditError(null);
    try {
      const updated = await updateTriggerRule(editingRule.id, {
        metric: editMetric,
        valueMode: editValueMode,
        condition: editCondition,
        targetValue: numericTarget,
        referenceValue: editValueMode === 'percentage' ? editCurrentMetricReference : null,
        sendToDiscord: editSendToDiscord,
        autoRearm: editAutoRearm,
        rearmIntervalSeconds: editRearmIntervalSeconds,
        note: editNoteInput.trim(),
        ...(editResetTriggered ? { enabled: true, resetTriggered: true } : {}),
      });
      setTriggers((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setEditingRule(null);
      setStatusMessage({
        type: 'ok',
        text: `Trigger actualizat pentru ${updated.symbol}.`,
      });
    } catch (err: any) {
      setEditError(err?.message || 'Eroare la actualizarea triggerului.');
    } finally {
      setIsUpdating(false);
    }
  };

  const counts = useMemo(() => {
    let active = 0;
    let triggered = 0;
    let paused = 0;
    for (const t of triggers) {
      if (t.enabled) active++;
      else if (t.triggeredAt) triggered++;
      else paused++;
    }
    return { all: triggers.length, active, triggered, paused };
  }, [triggers]);

  const filteredTriggers = useMemo(() => {
    if (filter === 'active') return triggers.filter((t) => t.enabled);
    if (filter === 'triggered') return triggers.filter((t) => !t.enabled && Boolean(t.triggeredAt));
    if (filter === 'paused') return triggers.filter((t) => !t.enabled && !t.triggeredAt);
    return triggers;
  }, [triggers, filter]);

  const formatTargetDescription = (rule: TriggerRule): string => {
    const metricLabel = rule.metric === 'rsi' ? 'RSI 14' : 'Preț';
    const dirLabel = rule.condition === 'above' ? '≥' : '≤';
    const unit = rule.metric === 'price' && rule.currency ? ` ${rule.currency}` : '';
    const decimals = rule.metric === 'rsi' ? 1 : 2;

    if (rule.valueMode === 'percentage') {
      const sign = rule.condition === 'above' ? '+' : '-';
      const eff =
        typeof rule.effectiveTarget === 'number'
          ? `${rule.effectiveTarget.toFixed(decimals)}${unit}`
          : 'N/A';
      const ref =
        typeof rule.referenceValue === 'number'
          ? `${rule.referenceValue.toFixed(decimals)}${unit}`
          : 'N/A';
      return `${metricLabel} ${sign}${rule.targetValue}% (din ${ref} → ${dirLabel} ${eff})`;
    }

    return `${metricLabel} ${dirLabel} ${rule.targetValue.toFixed(decimals)}${unit}`;
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            loadTriggers(true);
          }}
          tintColor="#3B82F6"
        />
      }
    >
      {/* Header */}
      <View style={styles.headerRow}>
        <View style={styles.headerTextCol}>
          <Text style={[styles.title, { color: colors.text }]}>🎯 Triggere Preț & RSI</Text>
          <Text style={[styles.subtitle, { color: colors.textMuted }]}>
            Persistență GitHub • Program pe bursă • Verificare la 10 min • Discord & Popup 20s
          </Text>
        </View>
        <TouchableOpacity
          testID="triggers-check-now-btn"
          style={[styles.checkNowBtn, isChecking && styles.btnDisabled]}
          onPress={handleCheckNow}
          disabled={isChecking}
          activeOpacity={0.8}
        >
          {isChecking ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.checkNowText}>⚡ Verifică acum</Text>
          )}
        </TouchableOpacity>
      </View>

      {statusMessage && (
        <View
          style={[
            styles.statusBanner,
            {
              backgroundColor:
                statusMessage.type === 'ok'
                  ? isBlack
                    ? 'rgba(16, 185, 129, 0.16)'
                    : '#ECFDF5'
                  : isBlack
                  ? 'rgba(239, 68, 68, 0.16)'
                  : '#FEF2F2',
              borderColor: statusMessage.type === 'ok' ? '#10B981' : '#EF4444',
            },
          ]}
        >
          <Text
            style={{
              color: statusMessage.type === 'ok' ? '#10B981' : '#EF4444',
              fontSize: 12,
              fontWeight: '600',
            }}
          >
            {statusMessage.text}
          </Text>
        </View>
      )}

      {/* Symbol Lookup & Add Trigger Card */}
      <View
        style={[
          styles.card,
          { backgroundColor: colors.card, borderColor: colors.cardBorder },
        ]}
      >
        <Text style={[styles.cardTitle, { color: colors.text }]}>➕ Adaugă Trigger Nou</Text>

        {/* Lookup Input */}
        <View style={styles.searchRow}>
          <TextInput
            testID="trigger-symbol-search-input"
            style={[
              styles.input,
              styles.searchInput,
              {
                color: colors.text,
                backgroundColor: isBlack ? '#0F172A' : '#F8FAFC',
                borderColor: colors.cardBorder,
              },
            ]}
            placeholder="Caută simbol (ex: AAPL, WEBN.DE, BTC-USD)..."
            placeholderTextColor={colors.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoCapitalize="characters"
            autoCorrect={false}
          />
          {searchQuery.trim().length > 0 && (
            <TouchableOpacity
              style={styles.selectDirectBtn}
              onPress={() => handleSelectSymbol(searchQuery)}
              activeOpacity={0.8}
            >
              <Text style={styles.selectDirectText}>Selectează</Text>
            </TouchableOpacity>
          )}
        </View>

        {isSearching && (
          <View style={styles.searchingRow}>
            <ActivityIndicator size="small" color="#3B82F6" />
            <Text style={{ color: colors.textMuted, fontSize: 12 }}>Căutare simboluri...</Text>
          </View>
        )}

        {searchResults.length > 0 && (
          <View
            style={[
              styles.searchDropdown,
              {
                backgroundColor: isBlack ? '#0F172A' : '#FFFFFF',
                borderColor: colors.cardBorder,
              },
            ]}
          >
            {searchResults.map((item) => (
              <TouchableOpacity
                key={item.symbol}
                style={[styles.searchResultRow, { borderBottomColor: colors.cardBorder }]}
                onPress={() => handleSelectSymbol(item.symbol, item.name, item.exchange)}
                activeOpacity={0.7}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.searchSym, { color: colors.text }]}>{item.symbol}</Text>
                  <Text style={[styles.searchName, { color: colors.textMuted }]} numberOfLines={1}>
                    {item.name}
                  </Text>
                </View>
                <Text style={[styles.searchMeta, { color: colors.textMuted }]}>
                  {item.exchange || item.category || ''}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* Selected Symbol Banner */}
        {selectedSymbol ? (
          <View
            style={[
              styles.selectedBanner,
              {
                backgroundColor: isBlack ? '#0F172A' : '#EFF6FF',
                borderColor: '#3B82F6',
              },
            ]}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.selectedSymTitle, { color: colors.text }]}>
                {selectedSymbol} {selectedName && selectedName !== selectedSymbol ? `• ${selectedName}` : ''}
              </Text>
              {isLoadingQuote ? (
                <Text style={{ color: colors.textMuted, fontSize: 12 }}>Se încarcă cotația...</Text>
              ) : selectedQuote && selectedQuote.price > 0 ? (
                <View style={{ gap: 2 }}>
                  <Text style={{ color: '#3B82F6', fontSize: 12, fontWeight: '700' }}>
                    Preț: {selectedQuote.price.toFixed(2)} {selectedQuote.currency} • RSI 14:{' '}
                    {typeof selectedQuote.rsi14 === 'number' ? selectedQuote.rsi14.toFixed(1) : 'N/A'}
                  </Text>
                  {selectedQuote.marketStatus && (
                    <Text
                      style={{
                        color: selectedQuote.marketStatus.isOpen ? '#10B981' : '#F59E0B',
                        fontSize: 11,
                        fontWeight: '600',
                      }}
                    >
                      {selectedQuote.marketStatus.isOpen ? '🟢 Piață deschisă' : '🔴 Piață închisă'} •{' '}
                      {selectedQuote.marketStatus.exchangeName} ({selectedQuote.marketStatus.roTimeWindowLabel})
                    </Text>
                  )}
                </View>
              ) : (
                <Text style={{ color: colors.textMuted, fontSize: 12 }}>
                  Cotația live nu este disponibilă momentan.
                </Text>
              )}
            </View>
            <TouchableOpacity
              onPress={() => {
                setSelectedSymbol('');
                setSelectedName('');
                setSelectedExchange('');
                setSelectedQuote(null);
              }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={{ color: colors.textMuted, fontWeight: '800' }}>✕</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {/* Metric + Mode + Condition Selectors */}
        <View style={styles.segmentsGrid}>
          <View style={styles.segmentCol}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Tip metrică</Text>
            <View style={[styles.pillGroup, { backgroundColor: isBlack ? '#0F172A' : '#F1F5F9' }]}>
              {(['price', 'rsi'] as TriggerMetric[]).map((m) => (
                <TouchableOpacity
                  key={m}
                  style={[
                    styles.pillBtn,
                    metric === m && { backgroundColor: '#3B82F6' },
                  ]}
                  onPress={() => setMetric(m)}
                >
                  <Text
                    style={[
                      styles.pillText,
                      { color: metric === m ? '#FFFFFF' : colors.textMuted },
                    ]}
                  >
                    {m === 'price' ? '💰 Preț' : '📉 RSI 14'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View style={styles.segmentCol}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Mod valoare</Text>
            <View style={[styles.pillGroup, { backgroundColor: isBlack ? '#0F172A' : '#F1F5F9' }]}>
              {(['absolute', 'percentage'] as TriggerValueMode[]).map((vm) => (
                <TouchableOpacity
                  key={vm}
                  style={[
                    styles.pillBtn,
                    valueMode === vm && { backgroundColor: '#3B82F6' },
                  ]}
                  onPress={() => setValueMode(vm)}
                >
                  <Text
                    style={[
                      styles.pillText,
                      { color: valueMode === vm ? '#FFFFFF' : colors.textMuted },
                    ]}
                  >
                    {vm === 'absolute' ? 'Absolut' : 'Procent %'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View style={styles.segmentCol}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Condiție</Text>
            <View style={[styles.pillGroup, { backgroundColor: isBlack ? '#0F172A' : '#F1F5F9' }]}>
              {(['below', 'above'] as TriggerCondition[]).map((c) => (
                <TouchableOpacity
                  key={c}
                  style={[
                    styles.pillBtn,
                    condition === c && { backgroundColor: c === 'below' ? '#EF4444' : '#10B981' },
                  ]}
                  onPress={() => setCondition(c)}
                >
                  <Text
                    style={[
                      styles.pillText,
                      { color: condition === c ? '#FFFFFF' : colors.textMuted },
                    ]}
                  >
                    {c === 'below'
                      ? valueMode === 'percentage'
                        ? '↘ Scădere (-%)'
                        : '≤ Sub'
                      : valueMode === 'percentage'
                      ? '↗ Creștere (+%)'
                      : '≥ Peste'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        </View>

        {/* Target Input & Note */}
        <View style={styles.formInputsRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
              {valueMode === 'percentage'
                ? 'Procent țintă (%)'
                : metric === 'rsi'
                ? 'Prag RSI (0 - 100)'
                : `Preț țintă${selectedQuote?.currency ? ` (${selectedQuote.currency})` : ''}`}
            </Text>
            <TextInput
              testID="trigger-target-input"
              style={[
                styles.input,
                {
                  color: colors.text,
                  backgroundColor: isBlack ? '#0F172A' : '#F8FAFC',
                  borderColor: colors.cardBorder,
                },
              ]}
              placeholder={valueMode === 'percentage' ? 'ex: 5' : metric === 'rsi' ? 'ex: 35' : 'ex: 180.50'}
              placeholderTextColor={colors.textMuted}
              value={targetInput}
              onChangeText={setTargetInput}
              keyboardType="decimal-pad"
            />
          </View>

          <View style={{ flex: 1 }}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Notă (opțional)</Text>
            <TextInput
              style={[
                styles.input,
                {
                  color: colors.text,
                  backgroundColor: isBlack ? '#0F172A' : '#F8FAFC',
                  borderColor: colors.cardBorder,
                },
              ]}
              placeholder="ex: Zona de suport"
              placeholderTextColor={colors.textMuted}
              value={noteInput}
              onChangeText={setNoteInput}
            />
          </View>
        </View>

        {valueMode === 'percentage' && (
          <Text style={[styles.previewText, { color: '#3B82F6' }]}>
            {currentMetricReference !== null
              ? `Referință curentă: ${currentMetricReference.toFixed(metric === 'rsi' ? 1 : 2)}${
                  previewEffectiveTarget !== null
                    ? ` → Prag calculat: ${condition === 'above' ? '≥' : '≤'} ${previewEffectiveTarget.toFixed(
                        metric === 'rsi' ? 1 : 2
                      )}`
                    : ''
                }`
              : 'Selectează un simbol cu cotație activă pentru a calcula pragul procentual.'}
          </Text>
        )}

        {/* Auto-rearm Option + Interval Selector */}
        <View style={styles.rearmConfigRow}>
          <TouchableOpacity
            testID="trigger-auto-rearm-toggle"
            style={[
              styles.discordToggleBtn,
              {
                backgroundColor: autoRearm
                  ? isBlack
                    ? 'rgba(16, 185, 129, 0.2)'
                    : '#ECFDF5'
                  : isBlack
                  ? '#0F172A'
                  : '#F1F5F9',
                borderColor: autoRearm ? '#10B981' : colors.cardBorder,
              },
            ]}
            onPress={() => setAutoRearm((prev) => !prev)}
            activeOpacity={0.8}
          >
            <Text
              style={{
                color: autoRearm ? '#10B981' : colors.textMuted,
                fontSize: 12,
                fontWeight: '700',
              }}
            >
              {autoRearm ? '☑ Auto-rearm ON' : '☐ Auto-rearm OFF'}
            </Text>
          </TouchableOpacity>

          {autoRearm && (
            <View style={styles.rearmIntervalGroup}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Interval:</Text>
              {rearmPresetsSeconds.map((sec) => {
                const active = rearmIntervalSeconds === sec;
                return (
                  <TouchableOpacity
                    key={sec}
                    testID={`trigger-rearm-interval-${sec}`}
                    style={[
                      styles.rearmPresetChip,
                      {
                        backgroundColor: active
                          ? '#10B981'
                          : isBlack
                          ? '#0F172A'
                          : '#F1F5F9',
                        borderColor: active ? '#10B981' : colors.cardBorder,
                      },
                    ]}
                    onPress={() => setRearmIntervalSeconds(sec)}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={{
                        color: active ? '#FFFFFF' : colors.textMuted,
                        fontSize: 11,
                        fontWeight: '700',
                      }}
                    >
                      {formatRearmIntervalLabel(sec)}
                      {sec === defaultRearmSeconds ? ' (implicit)' : ''}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>

        {/* Discord Option (Enabled by default) + Save */}
        <View style={styles.formFooterRow}>
          <TouchableOpacity
            testID="trigger-discord-toggle"
            style={[
              styles.discordToggleBtn,
              {
                backgroundColor: sendToDiscord
                  ? isBlack
                    ? 'rgba(88, 101, 242, 0.22)'
                    : '#EEF2FF'
                  : isBlack
                  ? '#0F172A'
                  : '#F1F5F9',
                borderColor: sendToDiscord ? '#5865F2' : colors.cardBorder,
              },
            ]}
            onPress={() => setSendToDiscord((prev) => !prev)}
            activeOpacity={0.8}
          >
            <Text
              style={{
                color: sendToDiscord ? '#5865F2' : colors.textMuted,
                fontSize: 12,
                fontWeight: '700',
              }}
            >
              {sendToDiscord ? '☑ Trimite și pe Discord' : '☐ Fără notificare Discord'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="trigger-save-btn"
            style={[styles.saveTriggerBtn, isSaving && styles.btnDisabled]}
            onPress={handleCreateTrigger}
            disabled={isSaving}
            activeOpacity={0.8}
          >
            {isSaving ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.saveTriggerText}>💾 Salvează Trigger</Text>
            )}
          </TouchableOpacity>
        </View>
      </View>

      {/* Trigger List */}
      <View
        style={[
          styles.card,
          { backgroundColor: colors.card, borderColor: colors.cardBorder },
        ]}
      >
        <View style={styles.listHeaderRow}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            📋 Triggere Setate ({triggers.length})
          </Text>
        </View>

        <View style={styles.filterRow}>
          {([
            { id: 'all', label: `Toate (${counts.all})` },
            { id: 'active', label: `Active (${counts.active})` },
            { id: 'triggered', label: `Declanșate (${counts.triggered})` },
            { id: 'paused', label: `Oprite (${counts.paused})` },
          ] as { id: TriggerFilter; label: string }[]).map((tab) => {
            const active = filter === tab.id;
            return (
              <TouchableOpacity
                key={tab.id}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active
                      ? '#3B82F6'
                      : isBlack
                      ? '#0F172A'
                      : '#F1F5F9',
                  },
                ]}
                onPress={() => setFilter(tab.id)}
              >
                <Text
                  style={{
                    color: active ? '#FFFFFF' : colors.textMuted,
                    fontSize: 11,
                    fontWeight: '700',
                  }}
                >
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {isLoading ? (
          <ActivityIndicator size="large" color="#3B82F6" style={{ marginVertical: 20 }} />
        ) : filteredTriggers.length === 0 ? (
          <Text style={[styles.emptyText, { color: colors.textMuted }]}>
            Nu există triggere în această categorie.
          </Text>
        ) : (
          <View style={styles.triggerList}>
            {filteredTriggers.map((rule) => {
              const statusColor = rule.enabled
                ? '#10B981'
                : rule.triggeredAt
                ? '#F59E0B'
                : colors.textMuted;
              const statusLabel = rule.enabled
                ? 'ACTIV'
                : rule.triggeredAt
                ? 'DECLANȘAT'
                : 'OPRIT';

              return (
                <View
                  key={rule.id}
                  testID={`trigger-item-${rule.symbol}`}
                  style={[
                    styles.triggerItem,
                    {
                      backgroundColor: isBlack ? '#0F172A' : '#F8FAFC',
                      borderColor: rule.triggeredAt ? '#F59E0B' : colors.cardBorder,
                    },
                  ]}
                >
                  <View style={styles.triggerTopRow}>
                    <View style={styles.triggerTitleLeft}>
                      <Text style={[styles.triggerSym, { color: colors.text }]}>{rule.symbol}</Text>
                      <View style={styles.metricBadge}>
                        <Text style={styles.metricBadgeText}>
                          {rule.metric === 'rsi' ? 'RSI' : 'PREȚ'}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.statusPill,
                          { borderColor: statusColor },
                        ]}
                      >
                        <Text style={[styles.statusPillText, { color: statusColor }]}>
                          {statusLabel}
                        </Text>
                      </View>
                      {rule.autoRearm && (
                        <View
                          style={[
                            styles.statusPill,
                            { borderColor: '#3B82F6', backgroundColor: 'rgba(59, 130, 246, 0.1)' },
                          ]}
                        >
                          <Text style={[styles.statusPillText, { color: '#3B82F6' }]}>
                            🔄 {formatRearmIntervalLabel(rule.rearmIntervalSeconds ?? defaultRearmSeconds)}
                          </Text>
                        </View>
                      )}
                      {rule.marketStatus && (
                        <View
                          testID={`trigger-market-pill-${rule.symbol}`}
                          style={[
                            styles.statusPill,
                            {
                              borderColor: rule.marketStatus.isOpen ? '#10B981' : '#94A3B8',
                              backgroundColor: rule.marketStatus.isOpen
                                ? 'rgba(16, 185, 129, 0.1)'
                                : 'rgba(148, 163, 184, 0.1)',
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.statusPillText,
                              { color: rule.marketStatus.isOpen ? '#10B981' : colors.textMuted },
                            ]}
                          >
                            {rule.marketStatus.isOpen
                              ? `🟢 ${rule.marketStatus.exchangeName}`
                              : `🔴 Bursă închisă • ${rule.marketStatus.exchangeCode}`}
                          </Text>
                        </View>
                      )}
                    </View>

                    <TouchableOpacity
                      onPress={() => handleDelete(rule.id)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityLabel={`Șterge trigger ${rule.symbol}`}
                    >
                      <Text style={styles.deleteIcon}>🗑</Text>
                    </TouchableOpacity>
                  </View>

                  <Text style={[styles.triggerDesc, { color: colors.text }]}>
                    {formatTargetDescription(rule)}
                  </Text>

                  {rule.note ? (
                    <Text style={[styles.triggerNote, { color: colors.textMuted }]}>
                      📝 {rule.note}
                    </Text>
                  ) : null}

                  <View style={styles.triggerMetaRow}>
                    {rule.marketStatus && (
                      <Text style={[styles.triggerMetaText, { color: colors.textMuted }]}>
                        🕒 {rule.marketStatus.exchangeName}: {rule.marketStatus.roTimeWindowLabel}
                        {!rule.marketStatus.isOpen ? ` (${rule.marketStatus.reason})` : ''}
                      </Text>
                    )}
                    {typeof rule.lastValue === 'number' && (
                      <Text style={[styles.triggerMetaText, { color: colors.textMuted }]}>
                        Ultima valoare: {rule.lastValue.toFixed(rule.metric === 'rsi' ? 1 : 2)}
                      </Text>
                    )}
                    {rule.triggeredAt && (
                      <Text style={[styles.triggerMetaText, { color: '#F59E0B' }]}>
                        Declanșat: {new Date(rule.triggeredAt).toLocaleString('ro-RO')}
                      </Text>
                    )}
                    {!rule.enabled && rule.autoRearm && rule.rearmAt && (
                      <Text style={[styles.triggerMetaText, { color: '#3B82F6' }]}>
                        ⏳ Auto-rearm: {new Date(rule.rearmAt).toLocaleTimeString('ro-RO')}
                      </Text>
                    )}
                  </View>

                  <View style={styles.triggerActionsRow}>
                    <TouchableOpacity
                      testID={`trigger-edit-btn-${rule.symbol}`}
                      style={[
                        styles.actionChip,
                        {
                          borderColor: '#3B82F6',
                          backgroundColor: 'rgba(59, 130, 246, 0.1)',
                        },
                      ]}
                      onPress={() => handleStartEdit(rule)}
                    >
                      <Text style={{ color: '#3B82F6', fontSize: 11, fontWeight: '700' }}>
                        ✏️ Editează
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.actionChip,
                        {
                          borderColor: rule.sendToDiscord ? '#5865F2' : colors.cardBorder,
                          backgroundColor: rule.sendToDiscord
                            ? 'rgba(88, 101, 242, 0.14)'
                            : 'transparent',
                        },
                      ]}
                      onPress={() => handleToggleDiscord(rule)}
                    >
                      <Text
                        style={{
                          color: rule.sendToDiscord ? '#5865F2' : colors.textMuted,
                          fontSize: 11,
                          fontWeight: '700',
                        }}
                      >
                        {rule.sendToDiscord ? '🔔 Discord ON' : '🔕 Discord OFF'}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      testID={`trigger-rearm-dropdown-${rule.id}`}
                      style={[
                        styles.actionChip,
                        {
                          borderColor: rule.autoRearm ? '#3B82F6' : colors.cardBorder,
                          backgroundColor: rule.autoRearm
                            ? 'rgba(59, 130, 246, 0.14)'
                            : 'transparent',
                        },
                      ]}
                      onPress={() => setRearmDropdownRule(rule)}
                    >
                      <Text
                        style={{
                          color: rule.autoRearm ? '#3B82F6' : colors.textMuted,
                          fontSize: 11,
                          fontWeight: '700',
                        }}
                      >
                        {rule.autoRearm
                          ? `🔄 Auto ${formatRearmIntervalLabel(rule.rearmIntervalSeconds ?? defaultRearmSeconds)} ▾`
                          : '🔄 Auto OFF ▾'}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.actionChip,
                        {
                          borderColor: rule.enabled ? '#EF4444' : '#10B981',
                        },
                      ]}
                      onPress={() => handleToggleEnabled(rule)}
                    >
                      <Text
                        style={{
                          color: rule.enabled ? '#EF4444' : '#10B981',
                          fontSize: 11,
                          fontWeight: '700',
                        }}
                      >
                        {rule.enabled
                          ? '⏸ Oprește'
                          : rule.triggeredAt
                          ? '🔄 Re-armează'
                          : '▶ Activează'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </View>

      {/* Edit Trigger Modal */}
      <Modal
        visible={Boolean(editingRule)}
        transparent
        animationType="fade"
        onRequestClose={handleCloseEdit}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.modalCard,
              {
                backgroundColor: isBlack ? '#0F172A' : '#FFFFFF',
                borderColor: colors.cardBorder,
              },
            ]}
          >
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { color: colors.text }]}>
                  ✏️ Editează Trigger • {editingRule?.symbol}
                </Text>
                {isLoadingEditQuote ? (
                  <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                    Se încarcă cotația curentă...
                  </Text>
                ) : editQuote && editQuote.price > 0 ? (
                  <Text style={{ color: '#3B82F6', fontSize: 11, fontWeight: '700' }}>
                    Preț: {editQuote.price.toFixed(2)} {editQuote.currency} • RSI 14:{' '}
                    {typeof editQuote.rsi14 === 'number' ? editQuote.rsi14.toFixed(1) : 'N/A'}
                  </Text>
                ) : null}
              </View>
              <TouchableOpacity
                onPress={handleCloseEdit}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={{ color: colors.textMuted, fontWeight: '800', fontSize: 16 }}>✕</Text>
              </TouchableOpacity>
            </View>

            {editError && (
              <View
                style={[
                  styles.statusBanner,
                  {
                    backgroundColor: isBlack ? 'rgba(239, 68, 68, 0.16)' : '#FEF2F2',
                    borderColor: '#EF4444',
                  },
                ]}
              >
                <Text style={{ color: '#EF4444', fontSize: 12, fontWeight: '600' }}>
                  {editError}
                </Text>
              </View>
            )}

            <View style={styles.segmentsGrid}>
              <View style={styles.segmentCol}>
                <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Tip metrică</Text>
                <View style={[styles.pillGroup, { backgroundColor: isBlack ? '#1E293B' : '#F1F5F9' }]}>
                  {(['price', 'rsi'] as TriggerMetric[]).map((m) => (
                    <TouchableOpacity
                      key={m}
                      style={[styles.pillBtn, editMetric === m && { backgroundColor: '#3B82F6' }]}
                      onPress={() => setEditMetric(m)}
                    >
                      <Text
                        style={[
                          styles.pillText,
                          { color: editMetric === m ? '#FFFFFF' : colors.textMuted },
                        ]}
                      >
                        {m === 'price' ? '💰 Preț' : '📉 RSI 14'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              <View style={styles.segmentCol}>
                <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Mod valoare</Text>
                <View style={[styles.pillGroup, { backgroundColor: isBlack ? '#1E293B' : '#F1F5F9' }]}>
                  {(['absolute', 'percentage'] as TriggerValueMode[]).map((vm) => (
                    <TouchableOpacity
                      key={vm}
                      style={[
                        styles.pillBtn,
                        editValueMode === vm && { backgroundColor: '#3B82F6' },
                      ]}
                      onPress={() => setEditValueMode(vm)}
                    >
                      <Text
                        style={[
                          styles.pillText,
                          { color: editValueMode === vm ? '#FFFFFF' : colors.textMuted },
                        ]}
                      >
                        {vm === 'absolute' ? 'Absolut' : 'Procent %'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              <View style={styles.segmentCol}>
                <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Condiție</Text>
                <View style={[styles.pillGroup, { backgroundColor: isBlack ? '#1E293B' : '#F1F5F9' }]}>
                  {(['below', 'above'] as TriggerCondition[]).map((c) => (
                    <TouchableOpacity
                      key={c}
                      style={[
                        styles.pillBtn,
                        editCondition === c && {
                          backgroundColor: c === 'below' ? '#EF4444' : '#10B981',
                        },
                      ]}
                      onPress={() => setEditCondition(c)}
                    >
                      <Text
                        style={[
                          styles.pillText,
                          { color: editCondition === c ? '#FFFFFF' : colors.textMuted },
                        ]}
                      >
                        {c === 'below'
                          ? editValueMode === 'percentage'
                            ? '↘ Scădere (-%)'
                            : '≤ Sub'
                          : editValueMode === 'percentage'
                          ? '↗ Creștere (+%)'
                          : '≥ Peste'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>

            <View style={styles.formInputsRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
                  {editValueMode === 'percentage'
                    ? 'Procent țintă (%)'
                    : editMetric === 'rsi'
                    ? 'Prag RSI (0 - 100)'
                    : `Preț țintă${editQuote?.currency || editingRule?.currency ? ` (${editQuote?.currency || editingRule?.currency})` : ''}`}
                </Text>
                <TextInput
                  testID="trigger-edit-target-input"
                  style={[
                    styles.input,
                    {
                      color: colors.text,
                      backgroundColor: isBlack ? '#1E293B' : '#F8FAFC',
                      borderColor: colors.cardBorder,
                    },
                  ]}
                  value={editTargetInput}
                  onChangeText={setEditTargetInput}
                  keyboardType="decimal-pad"
                />
              </View>

              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Notă (opțional)</Text>
                <TextInput
                  testID="trigger-edit-note-input"
                  style={[
                    styles.input,
                    {
                      color: colors.text,
                      backgroundColor: isBlack ? '#1E293B' : '#F8FAFC',
                      borderColor: colors.cardBorder,
                    },
                  ]}
                  placeholder="ex: Zona de suport"
                  placeholderTextColor={colors.textMuted}
                  value={editNoteInput}
                  onChangeText={setEditNoteInput}
                />
              </View>
            </View>

            {editValueMode === 'percentage' && (
              <Text style={[styles.previewText, { color: '#3B82F6' }]}>
                {editCurrentMetricReference !== null
                  ? `Referință: ${editCurrentMetricReference.toFixed(editMetric === 'rsi' ? 1 : 2)}${
                      editPreviewEffectiveTarget !== null
                        ? ` → Prag calculat: ${editCondition === 'above' ? '≥' : '≤'} ${editPreviewEffectiveTarget.toFixed(
                            editMetric === 'rsi' ? 1 : 2
                          )}`
                        : ''
                    }`
                  : 'Nu există o valoare de referință pentru calculul procentual.'}
              </Text>
            )}

            <View style={styles.editOptionsRow}>
              <TouchableOpacity
                style={[
                  styles.discordToggleBtn,
                  {
                    backgroundColor: editSendToDiscord
                      ? isBlack
                        ? 'rgba(88, 101, 242, 0.22)'
                        : '#EEF2FF'
                      : isBlack
                      ? '#1E293B'
                      : '#F1F5F9',
                    borderColor: editSendToDiscord ? '#5865F2' : colors.cardBorder,
                  },
                ]}
                onPress={() => setEditSendToDiscord((prev) => !prev)}
                activeOpacity={0.8}
              >
                <Text
                  style={{
                    color: editSendToDiscord ? '#5865F2' : colors.textMuted,
                    fontSize: 12,
                    fontWeight: '700',
                  }}
                >
                  {editSendToDiscord ? '☑ Discord ON' : '☐ Discord OFF'}
                </Text>
              </TouchableOpacity>

              {Boolean(editingRule?.triggeredAt) && (
                <TouchableOpacity
                  style={[
                    styles.discordToggleBtn,
                    {
                      backgroundColor: editResetTriggered
                        ? isBlack
                          ? 'rgba(16, 185, 129, 0.18)'
                          : '#ECFDF5'
                        : isBlack
                        ? '#1E293B'
                        : '#F1F5F9',
                      borderColor: editResetTriggered ? '#10B981' : colors.cardBorder,
                    },
                  ]}
                  onPress={() => setEditResetTriggered((prev) => !prev)}
                  activeOpacity={0.8}
                >
                  <Text
                    style={{
                      color: editResetTriggered ? '#10B981' : colors.textMuted,
                      fontSize: 12,
                      fontWeight: '700',
                    }}
                  >
                    {editResetTriggered ? '☑ Re-armează acum' : '☐ Păstrează declanșat'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            <View style={styles.rearmConfigRow}>
              <TouchableOpacity
                style={[
                  styles.discordToggleBtn,
                  {
                    backgroundColor: editAutoRearm
                      ? isBlack
                        ? 'rgba(16, 185, 129, 0.18)'
                        : '#ECFDF5'
                      : isBlack
                      ? '#1E293B'
                      : '#F1F5F9',
                    borderColor: editAutoRearm ? '#10B981' : colors.cardBorder,
                  },
                ]}
                onPress={() => setEditAutoRearm((prev) => !prev)}
                activeOpacity={0.8}
              >
                <Text
                  style={{
                    color: editAutoRearm ? '#10B981' : colors.textMuted,
                    fontSize: 12,
                    fontWeight: '700',
                  }}
                >
                  {editAutoRearm ? '☑ Auto-rearm ON' : '☐ Auto-rearm OFF'}
                </Text>
              </TouchableOpacity>

              {editAutoRearm && (
                <View style={styles.rearmIntervalGroup}>
                  <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Interval:</Text>
                  {rearmPresetsSeconds.map((sec) => {
                    const active = editRearmIntervalSeconds === sec;
                    return (
                      <TouchableOpacity
                        key={sec}
                        style={[
                          styles.rearmPresetChip,
                          {
                            backgroundColor: active
                              ? '#10B981'
                              : isBlack
                              ? '#1E293B'
                              : '#F1F5F9',
                            borderColor: active ? '#10B981' : colors.cardBorder,
                          },
                        ]}
                        onPress={() => setEditRearmIntervalSeconds(sec)}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={{
                            color: active ? '#FFFFFF' : colors.textMuted,
                            fontSize: 11,
                            fontWeight: '700',
                          }}
                        >
                          {formatRearmIntervalLabel(sec)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>

            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={[
                  styles.cancelEditBtn,
                  { borderColor: colors.cardBorder },
                ]}
                onPress={handleCloseEdit}
                disabled={isUpdating}
              >
                <Text style={{ color: colors.textMuted, fontSize: 13, fontWeight: '700' }}>
                  Anulează
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                testID="trigger-edit-save-btn"
                style={[styles.saveTriggerBtn, isUpdating && styles.btnDisabled]}
                onPress={handleSaveEdit}
                disabled={isUpdating}
                activeOpacity={0.8}
              >
                {isUpdating ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.saveTriggerText}>💾 Salvează</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={rearmDropdownRule !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setRearmDropdownRule(null)}
      >
        <TouchableOpacity
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.55)',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 24,
          }}
          activeOpacity={1}
          onPress={() => setRearmDropdownRule(null)}
        >
          <View
            style={{
              width: '100%',
              maxWidth: 320,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: colors.cardBorder,
              backgroundColor: colors.card,
              padding: 14,
              gap: 8,
            }}
            onStartShouldSetResponder={() => true}
          >
            <Text style={{ color: colors.text, fontSize: 15, fontWeight: '700', marginBottom: 4 }}>
              🔄 Auto-rearm ({rearmDropdownRule?.symbol})
            </Text>
            {[null, ...rearmPresetsSeconds].map((sec) => {
              const isSelected =
                sec === null
                  ? !rearmDropdownRule?.autoRearm
                  : Boolean(
                      rearmDropdownRule?.autoRearm &&
                        (rearmDropdownRule?.rearmIntervalSeconds ?? defaultRearmSeconds) === sec
                    );
              return (
                <TouchableOpacity
                  key={sec === null ? 'off' : String(sec)}
                  testID={`trigger-rearm-option-${sec === null ? 'off' : sec}`}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    paddingVertical: 10,
                    paddingHorizontal: 12,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: isSelected ? '#3B82F6' : colors.cardBorder,
                    backgroundColor: isSelected
                      ? 'rgba(59, 130, 246, 0.14)'
                      : 'transparent',
                  }}
                  onPress={() => {
                    if (rearmDropdownRule) {
                      handleSelectAutoRearm(rearmDropdownRule, sec);
                    }
                  }}
                  activeOpacity={0.8}
                >
                  <Text
                    style={{
                      color: isSelected ? '#3B82F6' : colors.text,
                      fontSize: 13,
                      fontWeight: isSelected ? '700' : '500',
                    }}
                  >
                    {sec === null ? 'OFF (Manual)' : formatRearmIntervalLabel(sec)}
                  </Text>
                  {isSelected && (
                    <Text style={{ color: '#3B82F6', fontSize: 13, fontWeight: '700' }}>✓</Text>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
        </TouchableOpacity>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 14, gap: 14, paddingBottom: 90 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  headerTextCol: { flex: 1, minWidth: 200 },
  title: { fontSize: 20, fontWeight: '800' },
  subtitle: { fontSize: 12, marginTop: 2 },
  checkNowBtn: {
    backgroundColor: '#3B82F6',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  checkNowText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  btnDisabled: { opacity: 0.6 },
  statusBanner: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  card: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 12,
  },
  cardTitle: { fontSize: 16, fontWeight: '800' },
  searchRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  searchInput: { flex: 1 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  selectDirectBtn: {
    backgroundColor: '#3B82F6',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
  },
  selectDirectText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  searchingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  searchDropdown: {
    borderWidth: 1,
    borderRadius: 10,
    overflow: 'hidden',
  },
  searchResultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
    gap: 8,
  },
  searchSym: { fontSize: 13, fontWeight: '800' },
  searchName: { fontSize: 11 },
  searchMeta: { fontSize: 11, fontWeight: '600' },
  selectedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 8,
  },
  selectedSymTitle: { fontSize: 14, fontWeight: '800' },
  segmentsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  segmentCol: { flex: 1, minWidth: 150, gap: 4 },
  fieldLabel: { fontSize: 11, fontWeight: '700' },
  pillGroup: {
    flexDirection: 'row',
    borderRadius: 10,
    padding: 3,
    gap: 4,
  },
  pillBtn: {
    flex: 1,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: 8,
    alignItems: 'center',
  },
  pillText: { fontSize: 12, fontWeight: '700' },
  formInputsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  previewText: { fontSize: 12, fontWeight: '700' },
  formFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
  },
  discordToggleBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  saveTriggerBtn: {
    backgroundColor: '#10B981',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  saveTriggerText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  listHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  filterChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  emptyText: { fontSize: 13, textAlign: 'center', paddingVertical: 18 },
  triggerList: { gap: 10 },
  triggerItem: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  triggerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  triggerTitleLeft: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  triggerSym: { fontSize: 15, fontWeight: '800' },
  metricBadge: {
    backgroundColor: 'rgba(59, 130, 246, 0.16)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  metricBadgeText: { color: '#3B82F6', fontSize: 10, fontWeight: '800' },
  statusPill: {
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 1,
    borderRadius: 6,
  },
  statusPillText: { fontSize: 10, fontWeight: '800' },
  deleteIcon: { fontSize: 16 },
  triggerDesc: { fontSize: 13, fontWeight: '700' },
  triggerNote: { fontSize: 12 },
  triggerMetaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  triggerMetaText: { fontSize: 11, fontWeight: '600' },
  triggerActionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  actionChip: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 520,
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    gap: 12,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  editOptionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  rearmConfigRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  rearmIntervalGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  rearmPresetChip: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 10,
    marginTop: 4,
  },
  cancelEditBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
});
