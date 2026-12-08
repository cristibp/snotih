import React from 'react';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
} from 'react-native';
import { TouchableOpacity, View } from '../compat/layout';
import { useTheme } from '../theme/ThemeContext';

interface ConfirmRemoveSymbolModalProps {
  symbol: string | null;
  symbolName?: string;
  isRemoving?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Confirmation dialog for removing a symbol from a watchlist.
 */
export default function ConfirmRemoveSymbolModal({
  symbol,
  symbolName,
  isRemoving = false,
  error = null,
  onCancel,
  onConfirm,
}: ConfirmRemoveSymbolModalProps) {
  const { colors, isBlack } = useTheme();

  return (
    <Modal
      visible={symbol !== null}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!isRemoving) onCancel();
      }}
    >
      <View style={styles.confirmOverlay}>
        <View
          testID="confirm-remove-symbol-modal"
          style={[
            styles.confirmCard,
            {
              backgroundColor: isBlack ? '#0F172A' : '#FFFFFF',
              borderColor: colors.cardBorder,
            },
          ]}
        >
          <Text style={[styles.confirmTitle, { color: colors.text }]}>
            Elimină simbolul din watchlist?
          </Text>
          <Text style={[styles.confirmBody, { color: colors.textMuted }]}>
            Ești sigur că vrei să elimini{' '}
            <Text style={{ fontWeight: '800', color: colors.text }}>
              {symbol}
            </Text>
            {symbol && symbolName ? ` (${symbolName})` : ''}
            {' '}din acest watchlist? Modificarea va fi salvată în GitHub.
          </Text>

          {error ? (
            <Text style={styles.confirmErrorText}>{error}</Text>
          ) : null}

          <View style={styles.confirmActions}>
            <TouchableOpacity
              testID="confirm-remove-cancel-btn"
              style={[styles.confirmCancelBtn, { borderColor: colors.cardBorder }]}
              onPress={onCancel}
              disabled={isRemoving}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Anulează eliminarea"
            >
              <Text style={[styles.confirmCancelText, { color: colors.textMuted }]}>
                Anulează
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="confirm-remove-delete-btn"
              style={[styles.confirmDeleteBtn, isRemoving && { opacity: 0.65 }]}
              onPress={onConfirm}
              disabled={isRemoving}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={`Confirmă eliminarea ${symbol || ''}`}
            >
              {isRemoving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.confirmDeleteText}>Elimină</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  confirmOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 12,
    borderWidth: 1,
    padding: 16,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 8,
  },
  confirmTitle: {
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 8,
  },
  confirmBody: {
    fontSize: 12,
    lineHeight: 18,
  },
  confirmErrorText: {
    color: '#EF4444',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 8,
  },
  confirmActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 16,
  },
  confirmCancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  confirmCancelText: {
    fontSize: 12,
    fontWeight: '600',
  },
  confirmDeleteBtn: {
    backgroundColor: '#EF4444',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    minWidth: 84,
    alignItems: 'center',
  },
  confirmDeleteText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
});
