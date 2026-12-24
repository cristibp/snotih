import React, { useMemo, useState } from 'react';
import {
  LayoutChangeEvent,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
} from 'react-native';
import { ScrollView, TouchableOpacity, View } from '../compat/layout';
import { FavoriteList, MarketQuote } from '../api/types';
import { formatPrice } from '../services/priceFormat';
import { getMarketFlag } from '../services/marketFlag';
import {
  ALL_LISTS_ID,
  BloombergSortMode,
  getBloombergSortDisplay,
  getEffectivePinnedSymbols,
  PINNED_LIST_ID,
  sortBloombergFavorites,
} from '../services/bloombergSort';
import { getRsi14Summary } from '../services/bloombergRsi';
import { useTheme } from '../theme/ThemeContext';
import ClockBatteryBadges from './ClockBatteryBadges';
import FavoriteListPicker from './FavoriteListPicker';

interface FavoritesCompactGridProps {
  favorites: string[];
  quotes: Record<string, MarketQuote>;
  onSelectSymbol: (symbol: string) => void;
  listId?: string;
  onOpenAddModal?: (initialQuery?: string) => void;
  allLists?: FavoriteList[];
  activeListId?: string;
  defaultListId?: string;
  allPinnedCount?: number;
  listsSaving?: boolean;
  onSwitchList?: (listId: string) => void;
  onCreateList?: (name: string, symbols?: string[], icon?: string, color?: string) => Promise<void>;
  onDeleteList?: (listId: string) => Promise<void>;
  onUpdateList?: (listId: string, patch: Partial<Pick<FavoriteList, 'name' | 'icon' | 'color'>>) => Promise<void>;
  onSetDefaultList?: (listId: string) => Promise<void>;
  isSidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  isKiosk?: boolean;
  onToggleKiosk?: (enable?: boolean) => void;
  countdown?: number;
  isRefreshing?: boolean;
  onManualRefresh?: () => void;
  sortMode: BloombergSortMode;
  onCycleSortMode: () => void;
  pinnedByList?: Record<string, string[]>;
  onPricePress?: (symbol: string, quote?: MarketQuote, price?: number) => void;
}

function formatCompactPrice(value: number | undefined | null, symbol: string): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return '—';
  }
  return formatPrice(value, symbol);
}

export default function FavoritesCompactGrid({
  favorites,
  quotes,
  onSelectSymbol,
  listId,
  onOpenAddModal,
  allLists,
  activeListId,
  defaultListId,
  allPinnedCount = 0,
  listsSaving = false,
  onSwitchList,
  onCreateList,
  onDeleteList,
  onUpdateList,
  onSetDefaultList,
  isSidebarCollapsed = false,
  onToggleSidebar,
  isKiosk = false,
  onToggleKiosk,
  countdown,
  isRefreshing,
  onManualRefresh,
  sortMode,
  onCycleSortMode,
  pinnedByList = {},
  onPricePress,
}: FavoritesCompactGridProps) {
  const { colors, isBlack } = useTheme();
  const [gridWidth, setGridWidth] = useState<number>(540);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showSearch, setShowSearch] = useState<boolean>(false);

  const effectiveListKey = listId || 'default';

  const pinnedSymbols = useMemo(
    () => getEffectivePinnedSymbols(effectiveListKey, pinnedByList, allLists),
    [pinnedByList, effectiveListKey, allLists]
  );
  const pinnedSet = useMemo(() => new Set(pinnedSymbols), [pinnedSymbols]);

  const orderedFavorites = useMemo(
    () => sortBloombergFavorites(favorites, pinnedSymbols, quotes, sortMode),
    [favorites, pinnedSymbols, quotes, sortMode]
  );

  const trimmedSearch = searchQuery.trim().toUpperCase();

  const displayedFavorites = useMemo(() => {
    if (!trimmedSearch) return orderedFavorites;
    return orderedFavorites.filter((sym) => {
      const name = quotes[sym]?.name || '';
      return sym.toUpperCase().includes(trimmedSearch) || name.toUpperCase().includes(trimmedSearch);
    });
  }, [orderedFavorites, quotes, trimmedSearch]);

  const onLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && Math.abs(w - gridWidth) > 5) {
      setGridWidth(w);
    }
  };

  // Multi-column layout cuts vertical scrolling dramatically on tablets & desktop.
  const numColumns =
    gridWidth >= 1020 && displayedFavorites.length >= 6
      ? 3
      : gridWidth >= 600 && displayedFavorites.length >= 2
        ? 2
        : 1;

  // Split favorites into balanced vertical columns so reading flows top-to-bottom.
  const columns = useMemo(() => {
    const result: string[][] = Array.from({ length: numColumns }, () => []);
    const perCol = Math.ceil(displayedFavorites.length / numColumns);
    for (let c = 0; c < numColumns; c++) {
      result[c] = displayedFavorites.slice(c * perCol, (c + 1) * perCol);
    }
    return result.filter((col) => col.length > 0);
  }, [displayedFavorites, numColumns]);

  const sortMeta = getBloombergSortDisplay(sortMode, '1D');

  const borderColor = isBlack ? '#1E293B' : '#E2E8F0';
  const headerBg = isBlack ? '#0F172A' : '#F1F5F9';
  const rowAltBg = isBlack ? 'rgba(30, 41, 59, 0.45)' : 'rgba(241, 245, 249, 0.7)';

  const renderColumnHeader = (colIndex: number) => (
    <View
      key={`hdr-${colIndex}`}
      style={[
        styles.tableHeaderRow,
        {
          backgroundColor: headerBg,
          borderBottomColor: colors.cardBorder,
        },
      ]}
    >
      <Text style={[styles.colHeaderText, styles.colSymbol, { color: colors.textMuted }]} numberOfLines={1}>
        Simbol
      </Text>
      <Text style={[styles.colHeaderText, styles.colNum, { color: colors.textMuted }]} numberOfLines={1}>
        Min
      </Text>
      <Text style={[styles.colHeaderText, styles.colPrice, { color: colors.textMuted }]} numberOfLines={1}>
        Preț
      </Text>
      <Text style={[styles.colHeaderText, styles.colNum, { color: colors.textMuted }]} numberOfLines={1}>
        Max
      </Text>
      <Text style={[styles.colHeaderText, styles.colRsi, { color: colors.textMuted }]} numberOfLines={1}>
        RSI
      </Text>
    </View>
  );

  const renderRow = (symbol: string, rowIndex: number) => {
    const quote = quotes[symbol];
    const price = quote?.price;
    const low = quote?.low;
    const high = quote?.high;
    const hasPrice = typeof price === 'number' && Number.isFinite(price) && price > 0;
    const changePct = quote?.changePercent;
    const changeAbs = quote?.change;
    const hasChange =
      typeof changeAbs === 'number' &&
      Number.isFinite(changeAbs) &&
      typeof changePct === 'number' &&
      Number.isFinite(changePct);
    const changeColor = hasChange
      ? changePct > 0
        ? '#10B981'
        : changePct < 0
          ? '#EF4444'
          : colors.textMuted
      : colors.textMuted;
    const changeText = hasChange
      ? `${changeAbs >= 0 ? '+' : ''}${formatPrice(changeAbs, symbol)} (${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%)`
      : null;
    const priceColor =
      typeof changePct === 'number' && Number.isFinite(changePct)
        ? changePct > 0
          ? '#10B981'
          : changePct < 0
            ? '#EF4444'
            : colors.text
        : colors.text;
    const rsi = getRsi14Summary(quote?.rsi14, isBlack);
    const rsiValueText = rsi.value !== null ? rsi.value.toFixed(1) : '—';
    const isPinned = pinnedSet.has(symbol);

    return (
      <TouchableOpacity
        key={symbol}
        testID={`compact-row-${symbol}`}
        style={[
          styles.row,
          {
            backgroundColor: rowIndex % 2 === 1 ? rowAltBg : 'transparent',
            borderBottomColor: borderColor,
          },
        ]}
        onPress={() => onSelectSymbol(symbol)}
        activeOpacity={0.65}
        accessibilityRole="button"
        accessibilityLabel={`${symbol}, Min ${formatCompactPrice(low, symbol)}, Preț ${formatCompactPrice(price, symbol)}, Max ${formatCompactPrice(high, symbol)}, ${rsi.accessibilityLabel}`}
      >
        <View style={styles.colSymbolCell}>
          {isPinned ? <View style={styles.pinDot} /> : null}
          <Text style={[styles.symbolText, { color: colors.text }]} numberOfLines={1}>
            {getMarketFlag(symbol, quote).flag} {symbol}
          </Text>
          {changeText ? (
            <Text
              testID={`compact-change-${symbol}`}
              style={[styles.changeText, { color: changeColor }]}
              numberOfLines={1}
            >
              {changeText}
            </Text>
          ) : null}
        </View>

        <Text style={[styles.numText, styles.colNum, { color: colors.textMuted }]} numberOfLines={1}>
          {formatCompactPrice(low, symbol)}
        </Text>

        {hasPrice && onPricePress ? (
          <TouchableOpacity
            testID={`compact-price-${symbol}`}
            style={styles.colPriceBtn}
            onPress={(e) => {
              e?.stopPropagation?.();
              onPricePress(symbol, quote, price);
            }}
            activeOpacity={0.6}
            hitSlop={{ top: 2, bottom: 2, left: 2, right: 2 }}
            accessibilityRole="button"
            accessibilityLabel={`Setează trigger de preț pentru ${symbol}`}
          >
            <Text style={[styles.priceText, { color: priceColor }]} numberOfLines={1}>
              {formatCompactPrice(price, symbol)}
            </Text>
          </TouchableOpacity>
        ) : (
          <Text style={[styles.priceText, styles.colPrice, { color: priceColor }]} numberOfLines={1}>
            {formatCompactPrice(price, symbol)}
          </Text>
        )}

        <Text style={[styles.numText, styles.colNum, { color: colors.textMuted }]} numberOfLines={1}>
          {formatCompactPrice(high, symbol)}
        </Text>

        <View style={styles.colRsiCell}>
          <View
            testID={`compact-rsi-${symbol}`}
            style={[styles.rsiBadge, { backgroundColor: rsi.backgroundColor }]}
          >
            <Text
              style={[
                styles.rsiText,
                { color: rsi.textColor ?? colors.textMuted },
              ]}
              numberOfLines={1}
            >
              {rsiValueText}
            </Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: isBlack ? '#0F172A' : colors.background,
          borderColor: colors.cardBorder,
        },
      ]}
    >
      {/* Ultra-compact Header Toolbar */}
      <View style={styles.topBar}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
            {isKiosk ? '≡ KIOSK' : '≡ Compact'} ({displayedFavorites.length})
          </Text>
          {countdown !== undefined && (
            <TouchableOpacity
              style={[
                styles.miniBadge,
                { backgroundColor: isBlack ? '#1E293B' : '#F1F5F9' },
              ]}
              onPress={onManualRefresh}
              activeOpacity={0.7}
              accessibilityLabel="Actualizare manuală"
            >
              <Text
                style={[
                  styles.miniBadgeText,
                  { color: isRefreshing ? '#3B82F6' : colors.textMuted },
                ]}
              >
                {isRefreshing ? '🔄' : `🔄 ${countdown}s`}
              </Text>
            </TouchableOpacity>
          )}
          <ClockBatteryBadges
            showClock={isKiosk && gridWidth >= 340}
            showBattery={isKiosk && gridWidth >= 420}
            isKiosk={isKiosk}
          />
        </View>

        <View style={styles.actionsRow}>
          {allLists && onSwitchList && (isSidebarCollapsed || isKiosk) && (
            <FavoriteListPicker
              allLists={allLists}
              activeListId={activeListId || listId || ''}
              defaultListId={defaultListId || ''}
              pinnedCount={allPinnedCount}
              isSaving={listsSaving}
              onSwitchList={onSwitchList}
              onCreateList={onCreateList || (async () => {})}
              onDeleteList={onDeleteList || (async () => {})}
              onUpdateList={onUpdateList || (async () => {})}
              onSetDefault={onSetDefaultList || (async () => {})}
            />
          )}

          <TouchableOpacity
            testID="compact-sort-btn"
            style={[
              styles.toolBtn,
              {
                backgroundColor: sortMeta.tintBg ?? (isBlack ? '#1E293B' : '#E2E8F0'),
                borderColor: sortMeta.accentColor ?? colors.cardBorder,
              },
            ]}
            onPress={onCycleSortMode}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={sortMeta.accessibilityLabel}
          >
            <Text
              style={[
                styles.toolBtnText,
                { color: sortMeta.accentColor ?? colors.text },
              ]}
              numberOfLines={1}
            >
              {sortMeta.label}
            </Text>
          </TouchableOpacity>

          {!isKiosk && (
            <TouchableOpacity
              style={[
                styles.toolBtn,
                {
                  backgroundColor: showSearch
                    ? 'rgba(59, 130, 246, 0.2)'
                    : isBlack
                      ? '#1E293B'
                      : '#E2E8F0',
                  borderColor: showSearch ? '#3B82F6' : colors.cardBorder,
                },
              ]}
              onPress={() => {
                if (showSearch) {
                  setSearchQuery('');
                }
                setShowSearch((v) => !v);
              }}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Filtrează simboluri"
            >
              <Text style={[styles.toolBtnText, { color: colors.text }]}>🔍</Text>
            </TouchableOpacity>
          )}

          {onToggleKiosk && (
            <TouchableOpacity
              style={[
                styles.toolBtn,
                isKiosk
                  ? { backgroundColor: '#EF4444', borderColor: '#EF4444' }
                  : {
                      backgroundColor: isBlack ? '#1E293B' : '#E2E8F0',
                      borderColor: colors.cardBorder,
                    },
              ]}
              onPress={() => onToggleKiosk(!isKiosk)}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={isKiosk ? 'Ieșire din ecran complet' : 'Ecran complet / Kiosk'}
            >
              <Text style={[styles.toolBtnText, { color: isKiosk ? '#FFFFFF' : colors.text }]}>
                {isKiosk ? '✕' : '⛶'}
              </Text>
            </TouchableOpacity>
          )}

          {!isKiosk && onToggleSidebar && (
            <TouchableOpacity
              style={[
                styles.toolBtn,
                {
                  backgroundColor: isBlack ? '#1E293B' : '#E2E8F0',
                  borderColor: colors.cardBorder,
                },
              ]}
              onPress={onToggleSidebar}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={isSidebarCollapsed ? 'Afișează bara laterală' : 'Maximizare ecran'}
            >
              <Text style={[styles.toolBtnText, { color: colors.text }]}>
                {isSidebarCollapsed ? '⇤' : '⇥'}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Fast Watchlist Switcher Pills (collapsed sidebar or kiosk) */}
      {allLists && onSwitchList && (isSidebarCollapsed || isKiosk) && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={styles.quickListScroll}
          contentContainerStyle={styles.quickListContent}
        >
          {allPinnedCount > 0 && (
            <TouchableOpacity
              style={[
                styles.quickPill,
                {
                  backgroundColor:
                    (activeListId || listId) === PINNED_LIST_ID
                      ? '#3B82F6'
                      : isBlack
                        ? '#1E293B'
                        : '#E2E8F0',
                },
              ]}
              onPress={() => onSwitchList(PINNED_LIST_ID)}
              activeOpacity={0.75}
            >
              <Text
                style={[
                  styles.quickPillText,
                  {
                    color: (activeListId || listId) === PINNED_LIST_ID ? '#FFFFFF' : colors.text,
                  },
                ]}
              >
                📌 {allPinnedCount}
              </Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={[
              styles.quickPill,
              {
                backgroundColor:
                  (activeListId || listId) === ALL_LISTS_ID
                    ? '#3B82F6'
                    : isBlack
                      ? '#1E293B'
                      : '#E2E8F0',
              },
            ]}
            onPress={() => onSwitchList(ALL_LISTS_ID)}
            activeOpacity={0.75}
          >
            <Text
              style={[
                styles.quickPillText,
                {
                  color: (activeListId || listId) === ALL_LISTS_ID ? '#FFFFFF' : colors.text,
                },
              ]}
            >
              🌐 Toate
            </Text>
          </TouchableOpacity>

          {allLists.map((list) => {
            const active = (activeListId || listId) === list.id;
            return (
              <TouchableOpacity
                key={list.id}
                style={[
                  styles.quickPill,
                  {
                    backgroundColor: active
                      ? list.color || '#3B82F6'
                      : isBlack
                        ? '#1E293B'
                        : '#E2E8F0',
                  },
                ]}
                onPress={() => onSwitchList(list.id)}
                activeOpacity={0.75}
              >
                <Text
                  style={[
                    styles.quickPillText,
                    { color: active ? '#FFFFFF' : colors.text },
                  ]}
                  numberOfLines={1}
                >
                  {list.icon ? `${list.icon} ` : ''}
                  {list.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}

      {/* Optional compact search input */}
      {!isKiosk && showSearch && (
        <View
          style={[
            styles.searchRow,
            {
              backgroundColor: isBlack ? '#1E293B' : '#F1F5F9',
              borderColor: colors.cardBorder,
            },
          ]}
        >
          <TextInput
            testID="compact-search-input"
            style={[styles.searchInput, { color: colors.text }]}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Filtrează simbol..."
            placeholderTextColor={colors.textMuted}
            autoCapitalize="characters"
            autoFocus
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity
              onPress={() => setSearchQuery('')}
              hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            >
              <Text style={[styles.searchClear, { color: colors.textMuted }]}>✕</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Compact Table / Multi-Column List */}
      {favorites.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={[styles.emptyText, { color: colors.textMuted }]}>
            Nu există simboluri în acest watchlist.
          </Text>
          {onOpenAddModal && (
            <TouchableOpacity
              style={styles.emptyAddBtn}
              onPress={() => onOpenAddModal('')}
              activeOpacity={0.8}
            >
              <Text style={styles.emptyAddBtnText}>+ Adaugă simbol</Text>
            </TouchableOpacity>
          )}
        </View>
      ) : displayedFavorites.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={[styles.emptyText, { color: colors.textMuted }]}>
            Niciun simbol nu corespunde filtrului „{searchQuery.trim()}”.
          </Text>
        </View>
      ) : (
        <ScrollView
          style={styles.scrollView}
          onLayout={onLayout}
          contentContainerStyle={[
            styles.scrollContent,
            isKiosk && styles.scrollContentKiosk,
          ]}
          showsVerticalScrollIndicator={true}
          refreshControl={
            onManualRefresh ? (
              <RefreshControl
                refreshing={Boolean(isRefreshing)}
                onRefresh={onManualRefresh}
                tintColor="#3B82F6"
                colors={['#3B82F6']}
              />
            ) : undefined
          }
        >
          <View style={styles.columnsWrap}>
            {columns.map((colSymbols, colIdx) => (
              <View
                key={`col-${colIdx}`}
                style={[
                  styles.column,
                  {
                    borderColor: colors.cardBorder,
                  },
                ]}
              >
                {renderColumnHeader(colIdx)}
                {colSymbols.map((sym, rowIdx) => renderRow(sym, rowIdx))}
              </View>
            ))}
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    borderRadius: 8,
    borderWidth: 1,
    paddingTop: 4,
    paddingHorizontal: 4,
    paddingBottom: 2,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 2,
    paddingBottom: 4,
    flexWrap: 'wrap',
    gap: 4,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontSize: 12,
    fontWeight: '800',
  },
  miniBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  miniBadgeText: {
    fontSize: 10,
    fontWeight: '600',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  toolBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  toolBtnText: {
    fontSize: 10,
    fontWeight: '700',
  },
  quickListScroll: {
    flexGrow: 0,
    marginBottom: 4,
  },
  quickListContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 2,
  },
  quickPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10,
  },
  quickPillText: {
    fontSize: 10,
    fontWeight: '700',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    height: 26,
    marginBottom: 4,
  },
  searchInput: {
    flex: 1,
    fontSize: 11,
    paddingVertical: 1,
  },
  searchClear: {
    fontSize: 12,
    paddingLeft: 6,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 6,
  },
  scrollContentKiosk: {
    paddingRight: 20,
  },
  columnsWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  column: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderRadius: 6,
    overflow: 'hidden',
  },
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  colHeaderText: {
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 34,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  colSymbol: {
    flex: 1.85,
    minWidth: 0,
  },
  colSymbolCell: {
    flex: 1.85,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  pinDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#3B82F6',
  },
  symbolText: {
    fontSize: 13,
    fontWeight: '800',
    flexShrink: 0,
  },
  changeText: {
    fontSize: 10,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  colNum: {
    flex: 0.75,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  numText: {
    fontSize: 12,
    fontWeight: '500',
  },
  colPrice: {
    flex: 0.85,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  colPriceBtn: {
    flex: 0.85,
    alignItems: 'flex-end',
  },
  priceText: {
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  colRsi: {
    width: 48,
    textAlign: 'right',
  },
  colRsiCell: {
    width: 48,
    alignItems: 'flex-end',
    marginLeft: 6,
  },
  rsiBadge: {
    minWidth: 42,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    alignItems: 'center',
  },
  rsiText: {
    fontSize: 11,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 20,
    gap: 8,
  },
  emptyText: {
    fontSize: 12,
    textAlign: 'center',
  },
  emptyAddBtn: {
    backgroundColor: '#3B82F6',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  emptyAddBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
});
