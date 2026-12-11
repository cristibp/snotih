import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { View } from '../compat/layout';
import { useClockAndBattery } from '../hooks/useClockAndBattery';
import { useTheme } from '../theme/ThemeContext';

interface ClockBatteryBadgesProps {
  showClock?: boolean;
  showBattery?: boolean;
  isKiosk?: boolean;
  compact?: boolean;
}

export default function ClockBatteryBadges({
  showClock = true,
  showBattery = false,
  isKiosk = false,
  compact = false,
}: ClockBatteryBadgesProps) {
  const { colors, isBlack } = useTheme();
  const shouldReadBattery = Boolean(isKiosk && showBattery);
  const { timeStr, battery } = useClockAndBattery(shouldReadBattery);

  if (!showClock && !(shouldReadBattery && battery !== null)) {
    return null;
  }

  const badgeBg = isBlack ? '#1E293B' : '#F1F5F9';
  const batteryColor =
    battery && !battery.charging && battery.level <= 20
      ? '#EF4444'
      : battery?.charging
        ? '#10B981'
        : colors.textMuted;

  return (
    <View style={styles.row}>
      {showClock && (
        <View
          testID="clock-badge"
          style={[
            styles.badge,
            compact && styles.badgeCompact,
            { backgroundColor: badgeBg, borderColor: colors.cardBorder },
          ]}
          accessibilityLabel={`Ora curentă ${timeStr}`}
        >
          <Text style={[styles.badgeText, compact && styles.badgeTextCompact, { color: colors.text }]}>
            🕒 {timeStr}
          </Text>
        </View>
      )}

      {shouldReadBattery && battery !== null && (
        <View
          testID="kiosk-battery-badge"
          style={[
            styles.badge,
            compact && styles.badgeCompact,
            { backgroundColor: badgeBg, borderColor: colors.cardBorder },
          ]}
          accessibilityLabel={`Baterie ${battery.level}%${battery.charging ? ', în încărcare' : ''}`}
        >
          <Text style={[styles.badgeText, compact && styles.badgeTextCompact, { color: batteryColor }]}>
            {battery.charging ? '⚡' : '🔋'} {battery.level}%
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  badge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeCompact: {
    paddingHorizontal: 6,
    paddingVertical: 4,
    height: 32,
    borderRadius: 8,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  badgeTextCompact: {
    fontSize: 11,
  },
});
