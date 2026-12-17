import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text } from 'react-native';
import { TouchableOpacity, View } from '../compat/layout';
import { TriggerNotification } from '../api/types';

export const POPUP_DURATION_MS = 20_000;
const REARM_INTERVAL_OPTIONS = [30, 300] as const;

export function formatRearmIntervalLabel(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds >= 3600 && seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return `${mins}m ${rem}s`;
}

export type PopupRearmAction =
  | { mode: 'now' }
  | { mode: 'auto'; intervalSeconds: number };

export interface ActivePopupNotification {
  notification: TriggerNotification;
  expiresAt: number;
}

interface TriggerNotificationPopupProps {
  items: ActivePopupNotification[];
  onDismiss: (id: string) => void;
  onPressNotification?: () => void;
  onRearmTrigger?: (triggerId: string, action: PopupRearmAction) => Promise<void>;
}

export default function TriggerNotificationPopup({
  items,
  onDismiss,
  onPressNotification,
  onRearmTrigger,
}: TriggerNotificationPopupProps) {
  const [now, setNow] = useState<number>(() => Date.now());
  const [selectedIntervals, setSelectedIntervals] = useState<Record<string, number>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedbackById, setFeedbackById] = useState<
    Record<string, { ok: boolean; text: string }>
  >({});

  useEffect(() => {
    if (items.length === 0) return;
    setNow(Date.now());
    const interval = setInterval(() => {
      const current = Date.now();
      setNow(current);
      items.forEach((item) => {
        if (current >= item.expiresAt) {
          onDismiss(item.notification.id);
        }
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [items, onDismiss]);

  if (items.length === 0) {
    return null;
  }

  const handleRearmAction = async (
    notif: TriggerNotification,
    action: PopupRearmAction
  ) => {
    if (!onRearmTrigger || busyId) return;
    setBusyId(notif.id);
    try {
      await onRearmTrigger(notif.triggerId, action);
      setFeedbackById((prev) => ({
        ...prev,
        [notif.id]: {
          ok: true,
          text:
            action.mode === 'now'
              ? '✓ Re-armat acum!'
              : `✓ Auto-rearm activ (${formatRearmIntervalLabel(action.intervalSeconds)})`,
        },
      }));
    } catch (err: any) {
      setFeedbackById((prev) => ({
        ...prev,
        [notif.id]: {
          ok: false,
          text: err?.message || 'Eroare la re-armare',
        },
      }));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <View
      testID="trigger-notification-popup-container"
      style={styles.container}
      pointerEvents="box-none"
    >
      {items.slice(0, 3).map(({ notification, expiresAt }) => {
        const remainingSec = Math.max(0, Math.ceil((expiresAt - now) / 1000));
        const icon = notification.metric === 'rsi' ? '📉' : '💰';
        const defaultInterval =
          notification.rearmIntervalSeconds && notification.rearmIntervalSeconds > 0
            ? notification.rearmIntervalSeconds
            : 300;
        const selectedInterval = selectedIntervals[notification.id] ?? defaultInterval;
        const feedback = feedbackById[notification.id];
        const isBusy = busyId === notification.id;

        return (
          <View
            key={notification.id}
            testID={`trigger-popup-${notification.id}`}
            style={styles.card}
          >
            <View style={styles.cardContentCol}>
              <TouchableOpacity
                style={styles.cardBody}
                onPress={() => {
                  onDismiss(notification.id);
                  if (onPressNotification) onPressNotification();
                }}
                activeOpacity={0.85}
              >
                <View style={styles.headerRow}>
                  <Text style={styles.badgeText}>
                    {icon} ALERTĂ TRIGGER • {notification.symbol}
                  </Text>
                  <Text style={styles.timerText}>{remainingSec}s</Text>
                </View>
                <Text style={styles.messageText}>{notification.message}</Text>
                <View style={styles.metaRow}>
                  {notification.discordNotified && (
                    <Text style={styles.discordSubtext}>✓ Trimis și pe Discord</Text>
                  )}
                  {notification.autoRearm && (
                    <Text style={styles.autoRearmSubtext}>
                      🔄 Auto-rearm: {formatRearmIntervalLabel(defaultInterval)}
                    </Text>
                  )}
                </View>
              </TouchableOpacity>

              {onRearmTrigger && (
                <View style={styles.rearmBar}>
                  <View style={styles.intervalPillsRow}>
                    {REARM_INTERVAL_OPTIONS.map((sec) => {
                      const active = selectedInterval === sec;
                      return (
                        <TouchableOpacity
                          key={sec}
                          testID={`popup-rearm-interval-${sec}`}
                          style={[
                            styles.intervalPill,
                            active && styles.intervalPillActive,
                          ]}
                          onPress={() =>
                            setSelectedIntervals((prev) => ({
                              ...prev,
                              [notification.id]: sec,
                            }))
                          }
                          disabled={isBusy}
                          activeOpacity={0.8}
                        >
                          <Text
                            style={[
                              styles.intervalPillText,
                              active && styles.intervalPillTextActive,
                            ]}
                          >
                            {formatRearmIntervalLabel(sec)}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  <TouchableOpacity
                    testID={`popup-auto-rearm-btn-${notification.symbol}`}
                    style={[styles.autoRearmBtn, isBusy && styles.btnDisabled]}
                    onPress={() =>
                      handleRearmAction(notification, {
                        mode: 'auto',
                        intervalSeconds: selectedInterval,
                      })
                    }
                    disabled={isBusy}
                    activeOpacity={0.8}
                  >
                    {isBusy ? (
                      <ActivityIndicator size="small" color="#FBBF24" />
                    ) : (
                      <Text style={styles.autoRearmBtnText}>
                        ⏱ Auto ({formatRearmIntervalLabel(selectedInterval)})
                      </Text>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    testID={`popup-rearm-now-btn-${notification.symbol}`}
                    style={[styles.rearmNowBtn, isBusy && styles.btnDisabled]}
                    onPress={() => handleRearmAction(notification, { mode: 'now' })}
                    disabled={isBusy}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.rearmNowBtnText}>🔄 Re-armează</Text>
                  </TouchableOpacity>
                </View>
              )}

              {feedback && (
                <Text
                  style={[
                    styles.feedbackText,
                    { color: feedback.ok ? '#34D399' : '#F87171' },
                  ]}
                >
                  {feedback.text}
                </Text>
              )}
            </View>

            <TouchableOpacity
              style={styles.closeBtn}
              onPress={() => onDismiss(notification.id)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Închide notificarea"
            >
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: Platform.OS === 'web' ? ('fixed' as any) : 'absolute',
    top: 0,
    bottom: 0,
    right: 14,
    left: 14,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 100002,
    gap: 8,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    maxWidth: 420,
    width: '100%',
    backgroundColor: '#0F172A',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    borderRadius: 12,
    padding: 12,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 12,
    gap: 8,
  },
  cardContentCol: {
    flex: 1,
    gap: 6,
  },
  cardBody: {
    gap: 4,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  badgeText: {
    color: '#FBBF24',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  timerText: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '700',
    backgroundColor: 'rgba(148, 163, 184, 0.15)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  messageText: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  discordSubtext: {
    color: '#34D399',
    fontSize: 11,
    fontWeight: '600',
  },
  autoRearmSubtext: {
    color: '#60A5FA',
    fontSize: 11,
    fontWeight: '700',
  },
  rearmBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: 'rgba(148, 163, 184, 0.18)',
  },
  intervalPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(30, 41, 59, 0.9)',
    borderRadius: 7,
    padding: 2,
    gap: 2,
  },
  intervalPill: {
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 5,
  },
  intervalPillActive: {
    backgroundColor: '#3B82F6',
  },
  intervalPillText: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '700',
  },
  intervalPillTextActive: {
    color: '#FFFFFF',
  },
  autoRearmBtn: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: '#F59E0B',
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
  },
  autoRearmBtnText: {
    color: '#FBBF24',
    fontSize: 11,
    fontWeight: '700',
  },
  rearmNowBtn: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: '#10B981',
    backgroundColor: 'rgba(16, 185, 129, 0.18)',
  },
  rearmNowBtnText: {
    color: '#34D399',
    fontSize: 11,
    fontWeight: '700',
  },
  btnDisabled: {
    opacity: 0.6,
  },
  feedbackText: {
    fontSize: 11,
    fontWeight: '700',
  },
  closeBtn: {
    padding: 2,
  },
  closeText: {
    color: '#94A3B8',
    fontSize: 14,
    fontWeight: '800',
  },
});
