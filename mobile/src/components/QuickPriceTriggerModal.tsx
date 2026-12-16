import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TextInput,
} from 'react-native';
import { TouchableOpacity, View } from '../compat/layout';
import { createTriggerRule } from '../api/client';
import {
  MarketQuote,
  TriggerCondition,
  TriggerRule,
  TriggerValueMode,
} from '../api/types';
import { useTheme } from '../theme/ThemeContext';

interface QuickPriceTriggerModalProps {
  visible: boolean;
  symbol: string | null;
  quote?: MarketQuote;
  initialPrice?: number;
  onClose: () => void;
  onTriggerCreated?: (rule: TriggerRule) => void;
  onOpenFullTriggers?: (symbol: string, price?: number) => void;
}

const ABSOLUTE_PRESETS = [-10, -5, -2, 2, 5, 10];
const PERCENT_PRESETS = [2, 5, 10, 15];

export default function QuickPriceTriggerModal({
  visible,
  symbol,
  quote,
  initialPrice,
  onClose,
  onTriggerCreated,
  onOpenFullTriggers,
}: QuickPriceTriggerModalProps) {
  const { colors, isBlack } = useTheme();

  const refPrice = useMemo(() => {
    if (typeof initialPrice === 'number' && initialPrice > 0) return initialPrice;
    if (typeof quote?.price === 'number' && quote.price > 0) return quote.price;
    return null;
  }, [initialPrice, quote]);

  const currencySymbol =
    quote?.currency === 'EUR' ? '€' : quote?.currency === 'USD' ? '$' : '';

  const [valueMode, setValueMode] = useState<TriggerValueMode>('absolute');
  const [condition, setCondition] = useState<TriggerCondition>('below');
  const [targetInput, setTargetInput] = useState<string>('');
  const [sendToDiscord, setSendToDiscord] = useState<boolean>(true);
  const [autoRearm, setAutoRearm] = useState<boolean>(false);
  const [rearmIntervalSeconds, setRearmIntervalSeconds] = useState<number>(300);
  const [noteInput, setNoteInput] = useState<string>('');
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !symbol) return;
    setValueMode('absolute');
    setCondition('below');
    setTargetInput(refPrice !== null ? refPrice.toFixed(2) : '');
    setSendToDiscord(true);
    setAutoRearm(false);
    setRearmIntervalSeconds(300);
    setNoteInput('');
    setErrorText(null);
    setIsSaving(false);
  }, [visible, symbol, refPrice]);

  const effectiveTargetPreview = useMemo(() => {
    const num = Number(targetInput.replace(',', '.'));
    if (!Number.isFinite(num) || num <= 0) return null;
    if (valueMode === 'absolute') return num;
    if (refPrice === null || refPrice <= 0) return null;
    const factor = condition === 'above' ? 1 + num / 100 : 1 - num / 100;
    return refPrice * factor;
  }, [targetInput, valueMode, condition, refPrice]);

  const handleChangeMode = (nextMode: TriggerValueMode) => {
    if (nextMode === valueMode) return;
    setValueMode(nextMode);
    setErrorText(null);
    if (nextMode === 'percentage') {
      setTargetInput('5');
    } else if (refPrice !== null) {
      setTargetInput(refPrice.toFixed(2));
    } else {
      setTargetInput('');
    }
  };

  const handleAbsolutePreset = (pctDelta: number) => {
    if (refPrice === null || refPrice <= 0) return;
    const nextCondition: TriggerCondition = pctDelta < 0 ? 'below' : 'above';
    const nextPrice = refPrice * (1 + pctDelta / 100);
    setCondition(nextCondition);
    setTargetInput(nextPrice.toFixed(2));
    setErrorText(null);
  };

  const handleSave = async () => {
    if (!symbol) return;
    const numericTarget = Number(targetInput.replace(',', '.'));
    if (!Number.isFinite(numericTarget) || numericTarget <= 0) {
      setErrorText('Introdu o valoare țintă validă (> 0).');
      return;
    }
    if (valueMode === 'percentage' && (refPrice === null || refPrice <= 0)) {
      setErrorText('Nu există un preț curent pentru calculul procentual.');
      return;
    }

    setIsSaving(true);
    setErrorText(null);
    try {
      const created = await createTriggerRule({
        symbol,
        name: quote?.name || symbol,
        currency: quote?.currency,
        exchange: quote?.exchange,
        metric: 'price',
        valueMode,
        condition,
        targetValue: numericTarget,
        referenceValue: valueMode === 'percentage' ? refPrice : null,
        sendToDiscord,
        enabled: true,
        autoRearm,
        rearmIntervalSeconds,
        note: noteInput.trim() || undefined,
      });
      onTriggerCreated?.(created);
      onClose();
    } catch (err: any) {
      setErrorText(err?.message || 'Eroare la salvarea triggerului.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      visible={visible && Boolean(symbol)}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!isSaving) onClose();
      }}
    >
      <View style={styles.overlay}>
        <View
          testID="quick-price-trigger-modal"
          style={[
            styles.card,
            {
              backgroundColor: isBlack ? '#0F172A' : '#FFFFFF',
              borderColor: colors.cardBorder,
            },
          ]}
        >
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={styles.headerTitleCol}>
              <View style={styles.titleLine}>
                <Text style={[styles.titleText, { color: colors.text }]}>
                  🎯 Trigger Preț
                </Text>
                <View style={styles.symbolPill}>
                  <Text style={styles.symbolPillText}>{symbol}</Text>
                </View>
              </View>
              {quote?.name ? (
                <Text style={[styles.subtitleText, { color: colors.textMuted }]} numberOfLines={1}>
                  {quote.name}
                </Text>
              ) : null}
              {quote?.marketStatus ? (
                <Text
                  style={[
                    styles.subtitleText,
                    { color: quote.marketStatus.isOpen ? '#10B981' : '#F59E0B', fontWeight: '600' },
                  ]}
                  numberOfLines={1}
                >
                  {quote.marketStatus.isOpen ? '🟢' : '🔴'} {quote.marketStatus.exchangeName} •{' '}
                  {quote.marketStatus.roTimeWindowLabel}
                </Text>
              ) : null}
            </View>
            {refPrice !== null ? (
              <View
                style={[
                  styles.refPriceBadge,
                  {
                    backgroundColor: isBlack ? '#1E293B' : '#F1F5F9',
                    borderColor: colors.cardBorder,
                  },
                ]}
              >
                <Text style={[styles.refPriceLabel, { color: colors.textMuted }]}>Preț</Text>
                <Text style={[styles.refPriceValue, { color: colors.text }]}>
                  {currencySymbol}{refPrice.toFixed(2)}
                </Text>
              </View>
            ) : null}
          </View>

          {/* Value Mode & Condition */}
          <View style={styles.selectorsRow}>
            <View style={styles.selectorGroup}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Mod</Text>
              <View style={styles.pillRow}>
                {(['absolute', 'percentage'] as TriggerValueMode[]).map((mode) => {
                  const active = valueMode === mode;
                  return (
                    <TouchableOpacity
                      key={mode}
                      testID={`quick-trigger-mode-${mode}`}
                      style={[
                        styles.modeBtn,
                        {
                          backgroundColor: active
                            ? '#3B82F6'
                            : isBlack
                              ? '#1E293B'
                              : '#F1F5F9',
                          borderColor: active ? '#3B82F6' : colors.cardBorder,
                        },
                      ]}
                      onPress={() => handleChangeMode(mode)}
                      disabled={isSaving}
                      activeOpacity={0.75}
                    >
                      <Text
                        style={[
                          styles.modeBtnText,
                          { color: active ? '#FFFFFF' : colors.text },
                        ]}
                      >
                        {mode === 'absolute' ? 'Absolut' : 'Procent %'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View style={styles.selectorGroup}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Condiție</Text>
              <View style={styles.pillRow}>
                {(['below', 'above'] as TriggerCondition[]).map((cond) => {
                  const active = condition === cond;
                  return (
                    <TouchableOpacity
                      key={cond}
                      testID={`quick-trigger-cond-${cond}`}
                      style={[
                        styles.modeBtn,
                        {
                          backgroundColor: active
                            ? cond === 'below'
                              ? '#EF4444'
                              : '#10B981'
                            : isBlack
                              ? '#1E293B'
                              : '#F1F5F9',
                          borderColor: active
                            ? cond === 'below'
                              ? '#EF4444'
                              : '#10B981'
                            : colors.cardBorder,
                        },
                      ]}
                      onPress={() => setCondition(cond)}
                      disabled={isSaving}
                      activeOpacity={0.75}
                    >
                      <Text
                        style={[
                          styles.modeBtnText,
                          { color: active ? '#FFFFFF' : colors.text },
                        ]}
                      >
                        {cond === 'below' ? '≤ Sub' : '≥ Peste'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>

          {/* Target Input */}
          <Text style={[styles.fieldLabel, { color: colors.textMuted, marginTop: 10 }]}>
            {valueMode === 'absolute'
              ? `Preț țintă (${quote?.currency || 'USD'})`
              : 'Variație țintă (%)'}
          </Text>
          <TextInput
            testID="quick-trigger-target-input"
            style={[
              styles.input,
              {
                color: colors.text,
                backgroundColor: isBlack ? '#1E293B' : '#F8FAFC',
                borderColor: colors.cardBorder,
              },
            ]}
            value={targetInput}
            onChangeText={(txt) => {
              setTargetInput(txt);
              if (errorText) setErrorText(null);
            }}
            placeholder={valueMode === 'absolute' ? 'ex: 185.50' : 'ex: 5'}
            placeholderTextColor={colors.textMuted}
            keyboardType="decimal-pad"
            editable={!isSaving}
          />

          {/* Quick Presets */}
          {valueMode === 'absolute' && refPrice !== null ? (
            <View style={styles.presetsRow}>
              {ABSOLUTE_PRESETS.map((pct) => {
                const isNeg = pct < 0;
                return (
                  <TouchableOpacity
                    key={pct}
                    style={[
                      styles.presetChip,
                      {
                        backgroundColor: isNeg
                          ? 'rgba(239, 68, 68, 0.12)'
                          : 'rgba(16, 185, 129, 0.12)',
                        borderColor: isNeg
                          ? 'rgba(239, 68, 68, 0.3)'
                          : 'rgba(16, 185, 129, 0.3)',
                      },
                    ]}
                    onPress={() => handleAbsolutePreset(pct)}
                    disabled={isSaving}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        styles.presetChipText,
                        { color: isNeg ? '#EF4444' : '#10B981' },
                      ]}
                    >
                      {pct > 0 ? `+${pct}%` : `${pct}%`}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : valueMode === 'percentage' ? (
            <View style={styles.presetsRow}>
              {PERCENT_PRESETS.map((pct) => (
                <TouchableOpacity
                  key={pct}
                  style={[
                    styles.presetChip,
                    {
                      backgroundColor: isBlack ? '#1E293B' : '#F1F5F9',
                      borderColor: colors.cardBorder,
                    },
                  ]}
                  onPress={() => {
                    setTargetInput(String(pct));
                    setErrorText(null);
                  }}
                  disabled={isSaving}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.presetChipText, { color: colors.text }]}>
                    {pct}%
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}

          {/* Effective Target Preview for percentage */}
          {valueMode === 'percentage' && effectiveTargetPreview !== null ? (
            <Text style={[styles.previewText, { color: '#3B82F6' }]}>
              Țintă efectivă: {currencySymbol}{effectiveTargetPreview.toFixed(2)}
            </Text>
          ) : null}

          {/* Optional Note */}
          <TextInput
            testID="quick-trigger-note-input"
            style={[
              styles.noteInput,
              {
                color: colors.text,
                backgroundColor: isBlack ? '#1E293B' : '#F8FAFC',
                borderColor: colors.cardBorder,
              },
            ]}
            value={noteInput}
            onChangeText={setNoteInput}
            placeholder="Notă opțională (ex: Zonă de suport)"
            placeholderTextColor={colors.textMuted}
            editable={!isSaving}
          />

          {/* Discord Toggle */}
          <TouchableOpacity
            testID="quick-trigger-discord-toggle"
            style={[
              styles.discordRow,
              {
                backgroundColor: sendToDiscord
                  ? 'rgba(88, 101, 242, 0.12)'
                  : isBlack
                    ? '#1E293B'
                    : '#F1F5F9',
                borderColor: sendToDiscord ? '#5865F2' : colors.cardBorder,
              },
            ]}
            onPress={() => setSendToDiscord((prev) => !prev)}
            disabled={isSaving}
            activeOpacity={0.75}
          >
            <Text style={[styles.discordText, { color: colors.text }]}>
              {sendToDiscord ? '✅' : '⬜'} Trimite alertă și pe Discord
            </Text>
          </TouchableOpacity>

          {/* Auto-rearm Toggle + Interval */}
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <TouchableOpacity
              testID="quick-trigger-auto-rearm-toggle"
              style={[
                styles.discordRow,
                {
                  flex: 1,
                  backgroundColor: autoRearm
                    ? 'rgba(16, 185, 129, 0.12)'
                    : isBlack
                      ? '#1E293B'
                      : '#F1F5F9',
                  borderColor: autoRearm ? '#10B981' : colors.cardBorder,
                },
              ]}
              onPress={() => setAutoRearm((prev) => !prev)}
              disabled={isSaving}
              activeOpacity={0.75}
            >
              <Text style={[styles.discordText, { color: colors.text }]}>
                {autoRearm ? '✅' : '⬜'} Auto-rearm
              </Text>
            </TouchableOpacity>

            {autoRearm && (
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {[30, 300].map((sec) => {
                  const active = rearmIntervalSeconds === sec;
                  return (
                    <TouchableOpacity
                      key={sec}
                      style={[
                        styles.discordRow,
                        {
                          backgroundColor: active
                            ? '#10B981'
                            : isBlack
                              ? '#1E293B'
                              : '#F1F5F9',
                          borderColor: active ? '#10B981' : colors.cardBorder,
                          paddingHorizontal: 10,
                        },
                      ]}
                      onPress={() => setRearmIntervalSeconds(sec)}
                      disabled={isSaving}
                      activeOpacity={0.75}
                    >
                      <Text
                        style={[
                          styles.discordText,
                          { color: active ? '#FFFFFF' : colors.textMuted },
                        ]}
                      >
                        {sec < 60 ? `${sec}s` : `${sec / 60}m`}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>

          {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}

          {/* Actions */}
          <View style={styles.actionsRow}>
            {onOpenFullTriggers && symbol ? (
              <TouchableOpacity
                testID="quick-trigger-open-full-btn"
                style={[styles.fullLinkBtn, { borderColor: colors.cardBorder }]}
                onPress={() => {
                  const parsed = Number(targetInput.replace(',', '.'));
                  const targetPrice =
                    valueMode === 'absolute' && Number.isFinite(parsed) && parsed > 0
                      ? parsed
                      : refPrice ?? undefined;
                  onClose();
                  onOpenFullTriggers(symbol, targetPrice);
                }}
                disabled={isSaving}
                activeOpacity={0.7}
              >
                <Text style={[styles.fullLinkText, { color: '#3B82F6' }]}>
                  Triggere →
                </Text>
              </TouchableOpacity>
            ) : (
              <View />
            )}

            <View style={styles.rightActions}>
              <TouchableOpacity
                testID="quick-trigger-cancel-btn"
                style={[styles.cancelBtn, { borderColor: colors.cardBorder }]}
                onPress={onClose}
                disabled={isSaving}
                activeOpacity={0.7}
              >
                <Text style={[styles.cancelText, { color: colors.textMuted }]}>
                  Anulează
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                testID="quick-trigger-save-btn"
                style={[styles.saveBtn, isSaving && { opacity: 0.65 }]}
                onPress={handleSave}
                disabled={isSaving}
                activeOpacity={0.8}
              >
                {isSaving ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.saveText}>🎯 Salvează</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 8,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
    marginBottom: 12,
  },
  headerTitleCol: {
    flex: 1,
    minWidth: 0,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  titleText: {
    fontSize: 16,
    fontWeight: '800',
  },
  symbolPill: {
    backgroundColor: 'rgba(59, 130, 246, 0.18)',
    borderColor: '#3B82F6',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  symbolPillText: {
    color: '#3B82F6',
    fontSize: 12,
    fontWeight: '800',
  },
  subtitleText: {
    fontSize: 11,
    marginTop: 3,
  },
  refPriceBadge: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    alignItems: 'flex-end',
  },
  refPriceLabel: {
    fontSize: 9,
    fontWeight: '600',
  },
  refPriceValue: {
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  selectorsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  selectorGroup: {
    flex: 1,
  },
  fieldLabel: {
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 4,
  },
  pillRow: {
    flexDirection: 'row',
    gap: 6,
  },
  modeBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 6,
    alignItems: 'center',
  },
  modeBtnText: {
    fontSize: 11,
    fontWeight: '700',
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  presetsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  presetChip: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  presetChipText: {
    fontSize: 11,
    fontWeight: '700',
  },
  previewText: {
    fontSize: 12,
    fontWeight: '700',
    marginTop: 6,
  },
  noteInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 12,
    marginTop: 10,
  },
  discordRow: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 10,
  },
  discordText: {
    fontSize: 12,
    fontWeight: '600',
  },
  errorText: {
    color: '#EF4444',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 8,
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 14,
    gap: 8,
  },
  rightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  fullLinkBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  fullLinkText: {
    fontSize: 11,
    fontWeight: '700',
  },
  cancelBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  cancelText: {
    fontSize: 12,
    fontWeight: '600',
  },
  saveBtn: {
    backgroundColor: '#3B82F6',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    minWidth: 96,
    alignItems: 'center',
  },
  saveText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
});
