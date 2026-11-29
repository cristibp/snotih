import React from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text } from 'react-native';
import { TouchableOpacity } from '../compat/layout';
import { useTheme } from '../theme/ThemeContext';

interface CompositeScoreButtonProps {
  symbol: string;
  isLoading?: boolean;
  onPress: (symbol: string) => void;
  size?: 'compact' | 'normal';
}

export default function CompositeScoreButton({
  symbol,
  isLoading = false,
  onPress,
  size = 'compact',
}: CompositeScoreButtonProps) {
  const { isBlack } = useTheme();
  const btnSize = size === 'compact' ? 18 : 22;
  const iconSize = size === 'compact' ? 10 : 12;
  const accentColor = isBlack ? '#93C5FD' : '#2563EB';

  const webTooltipProps = Platform.OS === 'web' ? ({ title: 'Calculate Composite Score' } as any) : {};

  return (
    <TouchableOpacity
      testID={`composite-score-btn-${symbol}`}
      style={[
        styles.button,
        {
          width: btnSize,
          height: btnSize,
          backgroundColor: isBlack ? 'rgba(59, 130, 246, 0.20)' : 'rgba(37, 99, 235, 0.12)',
          borderColor: isBlack ? 'rgba(96, 165, 250, 0.45)' : 'rgba(37, 99, 235, 0.30)',
        },
      ]}
      onPress={(e) => {
        e?.stopPropagation?.();
        onPress(symbol);
      }}
      disabled={isLoading}
      activeOpacity={0.7}
      hitSlop={{ top: 5, bottom: 5, left: 3, right: 3 }}
      accessibilityRole="button"
      accessibilityLabel={`Calculate Composite Score for ${symbol}`}
      {...webTooltipProps}
    >
      {isLoading ? (
        <ActivityIndicator size="small" color={accentColor} style={styles.spinner} />
      ) : (
        <Text style={[styles.iconText, { fontSize: iconSize, color: accentColor }]}>🧮</Text>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    borderRadius: 4,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconText: {
    lineHeight: 13,
    textAlign: 'center',
  },
  spinner: {
    transform: [{ scale: 0.55 }],
  },
});
