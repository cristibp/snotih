import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text } from 'react-native';
import { TouchableOpacity, View } from '../compat/layout';
import { TriggerNotification } from '../api/types';

export const POPUP_DURATION_MS = 20_000;

export interface ActivePopupNotification {
  notification: TriggerNotification;
  expiresAt: number;
}

interface TriggerNotificationPopupProps {
  items: ActivePopupNotification[];
  onDismiss: (id: string) => void;
  onPressNotification?: () => void;
}

export default function TriggerNotificationPopup({
  items,
  onDismiss,
  onPressNotification,
}: TriggerNotificationPopupProps) {
  const [now, setNow] = useState<number>(() => Date.now());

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

  return (
    <View
      testID="trigger-notification-popup-container"
      style={styles.container}
      pointerEvents="box-none"
    >
      {items.slice(0, 3).map(({ notification, expiresAt }) => {
        const remainingSec = Math.max(0, Math.ceil((expiresAt - now) / 1000));
        const icon = notification.metric === 'rsi' ? '📉' : '💰';
        return (
          <View
            key={notification.id}
            testID={`trigger-popup-${notification.id}`}
            style={styles.card}
          >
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
              {notification.discordNotified && (
                <Text style={styles.discordSubtext}>✓ Trimis și pe Discord</Text>
              )}
            </TouchableOpacity>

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
    top: 14,
    right: 14,
    left: 14,
    alignItems: 'flex-end',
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
  cardBody: {
    flex: 1,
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
  discordSubtext: {
    color: '#34D399',
    fontSize: 11,
    fontWeight: '600',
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
