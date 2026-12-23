import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  Text,
  TextInput,
} from 'react-native';
import { ScrollView, TouchableOpacity, View } from '../compat/layout';
import AsyncStorage, { readStoredValue } from '../services/storage';
import {
  ALL_LISTS_ID,
  PINNED_LIST_ID,
  BloombergSortMode,
  BloombergSortPeriodContext,
  getBloombergSortDisplay,
  getCombinedPinnedSymbols,
  getEffectivePinnedSymbols,
  isValidBloombergSortMode,
  NEXT_BLOOMBERG_SORT_MODE,
  sortBloombergFavorites,
  toggleEffectivePin,
} from '../services/bloombergSort';
import FavoriteCard from '../components/FavoriteCard';
import FavoriteListPicker from '../components/FavoriteListPicker';
import FavoritesBloombergGrid from '../components/FavoritesBloombergGrid';
import FavoritesCompactGrid from '../components/FavoritesCompactGrid';
import FavoritesComparisonChart from '../components/FavoritesComparisonChart';
import FavoritesSetupModal from '../components/FavoritesSetupModal';
import CompositeScoreModal from '../components/CompositeScoreModal';
import ConfirmRemoveSymbolModal from '../components/ConfirmRemoveSymbolModal';
import QuickPriceTriggerModal from '../components/QuickPriceTriggerModal';
import PollingDropdown from '../components/PollingDropdown';
import WatchlistChart from '../components/WatchlistChart';
import { MarketQuote, TriggerRule } from '../api/types';
import { useCompositeScoreDialog } from '../hooks/useCompositeScoreDialog';
import { useFavoriteLists } from '../hooks/useFavoriteLists';
import { useWatchlistPolling } from '../hooks/useWatchlistPolling';
import { useTheme } from '../theme/ThemeContext';
import { useDevice } from '../context/DeviceContext';
import { exitWebFullscreen, requestWebFullscreen } from '../services/fullscreen';

interface WatchlistScreenProps {
  isActive?: boolean;
  isKioskMode?: boolean;
  onToggleKiosk?: (enabled?: boolean) => void;
  onOpenTriggersTab?: (symbol?: string, price?: number) => void;
}

type ViewMode = 'detail' | 'grid' | 'compact' | 'compare';
type MobileSubMode = 'chart' | 'cards';

const PINNED_STORAGE_KEY = '@watchlist_bloomberg_pinned';
const TIMEFRAME_STORAGE_KEY = '@watchlist_bloomberg_timeframe';
const SORT_MODE_STORAGE_KEY = '@watchlist_bloomberg_sort_mode';
const LOOP_INTERVAL_STORAGE_KEY = '@watchlist_loop_interval_seconds';
const VALID_TIMEFRAMES = new Set(['1D', '5D', '1M', '1Y', '3Y', '5Y', '10Y']);
const LOOP_INTERVAL_OPTIONS = [10, 15, 30, 60] as const;

function readInitialLoopInterval(): number {
  const raw = readStoredValue(LOOP_INTERVAL_STORAGE_KEY);
  const parsed = raw ? Number(raw) : NaN;
  return (LOOP_INTERVAL_OPTIONS as readonly number[]).includes(parsed) ? parsed : 15;
}

function readInitialTimeframe(): string {
  const raw = readStoredValue(TIMEFRAME_STORAGE_KEY);
  return raw && VALID_TIMEFRAMES.has(raw) ? raw : '1D';
}

function readInitialSortMode(): BloombergSortMode {
  const raw = readStoredValue(SORT_MODE_STORAGE_KEY);
  return isValidBloombergSortMode(raw) ? raw : 'neutral';
}

function readInitialPinnedMap(): Record<string, string[]> {
  try {
    const raw = readStoredValue(PINNED_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, string[]>;
      }
    }
  } catch {
    // Ignore storage read error
  }
  return {};
}

export default function WatchlistScreen({
  isActive = true,
  isKioskMode: externalKioskMode,
  onToggleKiosk: externalToggleKiosk,
  onOpenTriggersTab,
}: WatchlistScreenProps) {
  const { colors, isBlack } = useTheme();
  const { isMobilePortrait: isMobileView, isNarrowPhone, isCompactHeight, width } = useDevice();
  const isCompactMobileBar = isNarrowPhone || width < 440;
  const [setupModalVisible, setSetupModalVisible] = useState<boolean>(false);
  const [setupInitialQuery, setSetupInitialQuery] = useState<string>('');
  const [sidebarSearch, setSidebarSearch] = useState<string>('');
  const [viewMode, setViewMode] = useState<ViewMode>('detail');
  const [mobileSubMode, setMobileSubMode] = useState<MobileSubMode>('chart');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(false);
  const [internalKioskMode, setInternalKioskMode] = useState<boolean>(false);
  const [isLoopMode, setIsLoopMode] = useState<boolean>(false);
  const [isLoopPaused, setIsLoopPaused] = useState<boolean>(false);
  const [loopIntervalSec, setLoopIntervalSec] = useState<number>(readInitialLoopInterval);
  const [loopSecondsLeft, setLoopSecondsLeft] = useState<number>(readInitialLoopInterval);
  const [sortMode, setSortMode] = useState<BloombergSortMode>(readInitialSortMode);
  const [localPinnedByList, setLocalPinnedByList] = useState<Record<string, string[]>>(readInitialPinnedMap);
  const [priceTriggerTarget, setPriceTriggerTarget] = useState<{
    symbol: string;
    quote?: MarketQuote;
    price?: number;
  } | null>(null);
  const [triggerToast, setTriggerToast] = useState<string | null>(null);
  const triggerToastTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [confirmRemoveSymbol, setConfirmRemoveSymbol] = useState<string | null>(null);
  const [isRemovingSymbol, setIsRemovingSymbol] = useState<boolean>(false);
  const [removeSymbolError, setRemoveSymbolError] = useState<string | null>(null);
  const [bloombergPeriodContext, setBloombergPeriodContext] = useState<BloombergSortPeriodContext | null>(() => ({
    periodLabel: readInitialTimeframe(),
  }));
  const hasUserSelectedSortRef = useRef(false);
  const hasUserToggledPinRef = useRef(false);
  const hasUserSelectedLoopIntervalRef = useRef(false);
  const loopTickRef = useRef<number>(loopIntervalSec);
  const sortedFavoritesRef = useRef<string[]>([]);
  const selectedSymbolRef = useRef<string | null>(null);
  const scoreDialog = useCompositeScoreDialog();

  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(SORT_MODE_STORAGE_KEY)
      .then((raw) => {
        if (!mounted || hasUserSelectedSortRef.current || !raw) return;
        if (isValidBloombergSortMode(raw)) {
          setSortMode(raw);
        }
      })
      .catch(() => { });
    AsyncStorage.getItem(PINNED_STORAGE_KEY)
      .then((raw) => {
        if (!mounted || hasUserToggledPinRef.current || !raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          setLocalPinnedByList(parsed as Record<string, string[]>);
        }
      })
      .catch(() => { });
    AsyncStorage.getItem(TIMEFRAME_STORAGE_KEY)
      .then((raw) => {
        if (!mounted || !raw || !VALID_TIMEFRAMES.has(raw)) return;
        setBloombergPeriodContext((prev) =>
          prev?.candlesBySymbol ? prev : { periodLabel: raw }
        );
      })
      .catch(() => { });
    AsyncStorage.getItem(LOOP_INTERVAL_STORAGE_KEY)
      .then((raw) => {
        if (!mounted || hasUserSelectedLoopIntervalRef.current || !raw) return;
        const parsed = Number(raw);
        if ((LOOP_INTERVAL_OPTIONS as readonly number[]).includes(parsed)) {
          setLoopIntervalSec(parsed);
          loopTickRef.current = parsed;
          setLoopSecondsLeft(parsed);
        }
      })
      .catch(() => { });
    return () => {
      mounted = false;
    };
  }, []);

  const isKiosk = externalKioskMode !== undefined ? externalKioskMode : internalKioskMode;

  const handleToggleKiosk = (enable?: boolean) => {
    const next = enable !== undefined ? enable : !isKiosk;
    if (!next) {
      setIsLoopMode(false);
      setIsLoopPaused(false);
    }
    if (externalToggleKiosk) {
      externalToggleKiosk(next);
    } else {
      setInternalKioskMode(next);
      if (next) {
        requestWebFullscreen();
      } else {
        exitWebFullscreen();
      }
    }
  };

  useEffect(() => {
    if (!isKiosk && isLoopMode) {
      setIsLoopMode(false);
      setIsLoopPaused(false);
    }
  }, [isKiosk, isLoopMode]);

  // ─── Multi-Favorite Lists (GitHub-backed) ───
  const {
    allLists,
    activeList,
    activeListId,
    defaultListId,
    isAllListsActive,
    isPinnedListActive,
    allSymbolsUnion,
    createList,
    updateListMeta,
    deleteListById,
    setDefault,
    removeSymbols,
    setSymbols: setListSymbols,
    setPinnedForLists,
    switchList,
    isLoading: listsLoading,
    isSaving: listsSaving,
    error: listsError,
  } = useFavoriteLists();

  const pinnedByList = useMemo(() => {
    const merged: Record<string, string[]> = { ...localPinnedByList };
    for (const list of allLists) {
      if (Array.isArray(list.pinned)) {
        merged[list.id] = list.pinned;
      }
    }
    return merged;
  }, [localPinnedByList, allLists]);

  // ─── Watchlist Polling (using external favorites from GitHub lists) ───
  const allPinnedSymbols = useMemo(
    () => getCombinedPinnedSymbols(pinnedByList, allLists),
    [pinnedByList, allLists]
  );
  const activeSymbols = isAllListsActive
    ? allSymbolsUnion
    : isPinnedListActive
      ? allPinnedSymbols
      : (activeList?.symbols || []);
  const {
    pollingInterval,
    setPollingInterval,
    favorites,
    selectedSymbol,
    setSelectedSymbol,
    quotes,
    isLoading,
    isRefreshing,
    error,
    countdown,
    manualRefresh,
    refreshSymbol,
  } = useWatchlistPolling(isActive, activeSymbols);

  const openSetupModal = (initialQuery: string = '') => {
    setSetupInitialQuery(initialQuery);
    setSetupModalVisible(true);
  };

  // Wrapper to save favorites through the multi-list system
  const handleSaveFavorites = async (newFavs: string[]) => {
    await setListSymbols(newFavs);
  };

  const trimmedSidebarSearch = sidebarSearch.trim().toUpperCase();
  const effectiveListKey = isAllListsActive
    ? ALL_LISTS_ID
    : isPinnedListActive
      ? PINNED_LIST_ID
      : (activeList?.id || activeListId || 'default');

  const cycleSortMode = useCallback(() => {
    hasUserSelectedSortRef.current = true;
    setSortMode((prev) => {
      const next = NEXT_BLOOMBERG_SORT_MODE[prev];
      AsyncStorage.setItem(SORT_MODE_STORAGE_KEY, next).catch((err) => {
        console.warn('Failed to save sort mode to AsyncStorage:', err);
      });
      return next;
    });
  }, []);

  const handleTogglePin = useCallback(
    (symbol: string) => {
      hasUserToggledPinRef.current = true;
      const next = toggleEffectivePin(pinnedByList, effectiveListKey, symbol, allLists);
      setLocalPinnedByList(next);
      AsyncStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(next)).catch((err) => {
        console.warn('Failed to save pinned symbols to AsyncStorage:', err);
      });
      const updates: Record<string, string[]> = {};
      for (const list of allLists) {
        const prevArr = pinnedByList[list.id] || [];
        const nextArr = next[list.id] || [];
        if (prevArr.length !== nextArr.length || prevArr.some((s, i) => s !== nextArr[i])) {
          updates[list.id] = nextArr;
        }
      }
      if (Object.keys(updates).length > 0) {
        setPinnedForLists(updates);
      }
    },
    [pinnedByList, effectiveListKey, allLists, setPinnedForLists]
  );

  const handlePrunePinnedSymbol = useCallback(
    (symbol: string) => {
      let changed = false;
      const next: Record<string, string[]> = { ...pinnedByList };
      const updates: Record<string, string[]> = {};
      const keysToUpdate = (isAllListsActive || isPinnedListActive) ? Object.keys(next) : [effectiveListKey];
      for (const key of keysToUpdate) {
        if (next[key]?.includes(symbol)) {
          next[key] = next[key].filter((s) => s !== symbol);
          changed = true;
          if (allLists.some((l) => l.id === key)) {
            updates[key] = next[key];
          }
        }
      }
      if (!changed) return;
      setLocalPinnedByList(next);
      AsyncStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(next)).catch((err) => {
        console.warn('Failed to save pinned symbols to AsyncStorage:', err);
      });
      if (Object.keys(updates).length > 0) {
        setPinnedForLists(updates);
      }
    },
    [pinnedByList, effectiveListKey, isAllListsActive, isPinnedListActive, allLists, setPinnedForLists]
  );

  const handleRequestRemoveSymbol = useCallback((symbol: string) => {
    setRemoveSymbolError(null);
    setConfirmRemoveSymbol(symbol);
  }, []);

  const handleConfirmRemoveSymbol = useCallback(async () => {
    if (!confirmRemoveSymbol || isRemovingSymbol) return;
    const target = confirmRemoveSymbol;
    setIsRemovingSymbol(true);
    setRemoveSymbolError(null);
    try {
      await removeSymbols([target]);
      handlePrunePinnedSymbol(target);
      setConfirmRemoveSymbol(null);
    } catch (err: any) {
      setRemoveSymbolError(err?.message || 'Nu s-a putut elimina simbolul din GitHub.');
    } finally {
      setIsRemovingSymbol(false);
    }
  }, [confirmRemoveSymbol, isRemovingSymbol, removeSymbols, handlePrunePinnedSymbol]);

  const pinnedSymbols = useMemo(
    () => getEffectivePinnedSymbols(effectiveListKey, pinnedByList, allLists),
    [effectiveListKey, pinnedByList, allLists]
  );

  const sortedFavorites = useMemo(() => {
    const hasCandles =
      bloombergPeriodContext?.candlesBySymbol &&
      Object.keys(bloombergPeriodContext.candlesBySymbol).length > 0;
    const periodContext = hasCandles
      ? bloombergPeriodContext ?? undefined
      : bloombergPeriodContext?.periodLabel === '1D' || bloombergPeriodContext?.periodLabel === '1Y'
        ? { periodLabel: bloombergPeriodContext.periodLabel }
        : undefined;

    return sortBloombergFavorites(favorites, pinnedSymbols, quotes, sortMode, periodContext);
  }, [favorites, pinnedSymbols, quotes, sortMode, bloombergPeriodContext]);

  const sortDisplay = useMemo(
    () => getBloombergSortDisplay(sortMode, bloombergPeriodContext?.periodLabel),
    [sortMode, bloombergPeriodContext?.periodLabel]
  );

  useEffect(() => {
    sortedFavoritesRef.current = sortedFavorites;
  }, [sortedFavorites]);

  useEffect(() => {
    selectedSymbolRef.current = selectedSymbol;
  }, [selectedSymbol]);

  const resetLoopCountdown = useCallback((seconds: number) => {
    loopTickRef.current = seconds;
    setLoopSecondsLeft(seconds);
  }, []);

  const handleToggleLoop = useCallback((enable?: boolean) => {
    const next = enable !== undefined ? enable : !isLoopMode;
    if (next) {
      setViewMode('detail');
      setMobileSubMode('chart');
      setIsLoopPaused(false);
      setIsLoopMode(true);
      resetLoopCountdown(loopIntervalSec);
      const list = sortedFavoritesRef.current;
      if (list.length > 0 && (!selectedSymbolRef.current || !list.includes(selectedSymbolRef.current))) {
        setSelectedSymbol(list[0]);
      }
      if (!isKiosk) {
        handleToggleKiosk(true);
      }
    } else {
      setIsLoopMode(false);
      setIsLoopPaused(false);
    }
  }, [isLoopMode, isKiosk, loopIntervalSec, resetLoopCountdown, setSelectedSymbol]);

  const handleToggleLoopPause = useCallback(() => {
    setIsLoopPaused((prev) => !prev);
  }, []);

  const handleCycleLoopInterval = useCallback(() => {
    hasUserSelectedLoopIntervalRef.current = true;
    setLoopIntervalSec((prev) => {
      const idx = LOOP_INTERVAL_OPTIONS.indexOf(prev as (typeof LOOP_INTERVAL_OPTIONS)[number]);
      const next = LOOP_INTERVAL_OPTIONS[(idx + 1) % LOOP_INTERVAL_OPTIONS.length];
      loopTickRef.current = next;
      setLoopSecondsLeft(next);
      AsyncStorage.setItem(LOOP_INTERVAL_STORAGE_KEY, String(next)).catch((err) => {
        console.warn('Failed to save loop interval to AsyncStorage:', err);
      });
      return next;
    });
  }, []);

  const handleSelectSymbolWithLoopReset = useCallback((sym: string) => {
    setSelectedSymbol(sym);
    if (isLoopMode) {
      resetLoopCountdown(loopIntervalSec);
    }
  }, [isLoopMode, loopIntervalSec, resetLoopCountdown, setSelectedSymbol]);

  // Ensure a valid symbol from the active watchlist is selected in Loop mode
  useEffect(() => {
    if (!isLoopMode || sortedFavorites.length === 0) return;
    if (!selectedSymbol || !sortedFavorites.includes(selectedSymbol)) {
      setSelectedSymbol(sortedFavorites[0]);
      resetLoopCountdown(loopIntervalSec);
    }
  }, [isLoopMode, sortedFavorites, selectedSymbol, setSelectedSymbol, loopIntervalSec, resetLoopCountdown]);

  // Auto-cycle through companies of the active watchlist while in Loop mode
  useEffect(() => {
    if (!isActive || !isKiosk || !isLoopMode || isLoopPaused || sortedFavorites.length <= 1) {
      return;
    }
    const timer = setInterval(() => {
      if (loopTickRef.current <= 1) {
        const list = sortedFavoritesRef.current;
        if (list.length > 1) {
          const idx = list.indexOf(selectedSymbolRef.current || '');
          const nextIdx = idx >= 0 ? (idx + 1) % list.length : 0;
          setSelectedSymbol(list[nextIdx]);
        }
        loopTickRef.current = loopIntervalSec;
        setLoopSecondsLeft(loopIntervalSec);
      } else {
        loopTickRef.current -= 1;
        setLoopSecondsLeft(loopTickRef.current);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [isActive, isKiosk, isLoopMode, isLoopPaused, sortedFavorites.length, loopIntervalSec, setSelectedSymbol]);

  const isVirtualListActive = isAllListsActive || isPinnedListActive;
  const setupTargetListId = isVirtualListActive
    ? (defaultListId || allLists[0]?.id || '')
    : activeListId;
  const setupTargetFavorites = useMemo(() => {
    if (!isVirtualListActive) return favorites;
    return allLists.find((l) => l.id === setupTargetListId)?.symbols || [];
  }, [isVirtualListActive, favorites, allLists, setupTargetListId]);

  const filteredFavorites = useMemo(() => {
    if (!trimmedSidebarSearch) return sortedFavorites;
    return sortedFavorites.filter((sym) => {
      const name = quotes[sym]?.name || '';
      return (
        sym.toUpperCase().includes(trimmedSidebarSearch) ||
        name.toUpperCase().includes(trimmedSidebarSearch)
      );
    });
  }, [sortedFavorites, quotes, trimmedSidebarSearch]);

  const otherWatchlistMatches = useMemo(() => {
    if (!trimmedSidebarSearch || isAllListsActive) return [];
    const matches: { listId: string; listName: string; listIcon: string; listColor?: string; symbol: string }[] = [];
    allLists.forEach((list) => {
      if (list.id === activeListId) return;
      (list.symbols || []).forEach((sym) => {
        if (sym.toUpperCase().includes(trimmedSidebarSearch)) {
          matches.push({
            listId: list.id,
            listName: list.name,
            listIcon: list.icon || '⭐',
            listColor: list.color,
            symbol: sym,
          });
        }
      });
    });
    return matches.slice(0, 10);
  }, [allLists, activeListId, isAllListsActive, trimmedSidebarSearch]);

  const handleSelectFavoriteCard = (sym: string) => {
    setSelectedSymbol(sym);
    if (isMobileView && mobileSubMode === 'cards') {
      setMobileSubMode('chart');
    }
  };

  const handleOpenPriceTrigger = useCallback(
    (symbol: string, quote?: MarketQuote, price?: number) => {
      setPriceTriggerTarget({
        symbol,
        quote: quote || quotes[symbol],
        price: typeof price === 'number' && price > 0 ? price : (quote || quotes[symbol])?.price,
      });
    },
    [quotes]
  );

  const handleTriggerCreated = useCallback((rule: TriggerRule) => {
    const condLabel = rule.condition === 'above' ? '≥' : '≤';
    const targetLabel =
      rule.valueMode === 'percentage'
        ? `${rule.targetValue}%`
        : `${rule.targetValue.toFixed(2)}`;
    setTriggerToast(`🎯 Trigger salvat: ${rule.symbol} ${condLabel} ${targetLabel}`);
    if (triggerToastTimerRef.current) clearTimeout(triggerToastTimerRef.current);
    triggerToastTimerRef.current = setTimeout(() => {
      setTriggerToast(null);
    }, 4000);
  }, []);

  useEffect(() => {
    return () => {
      if (triggerToastTimerRef.current) clearTimeout(triggerToastTimerRef.current);
    };
  }, []);

  // ─── RENDER MOBILE PORTRAIT LAYOUT ───
  if (isMobileView) {
    return (
      <View style={[styles.containerMobile, { backgroundColor: colors.background }]}>
        {/* Top Control Bar for Mobile (hidden in Kiosk mode so chart/grid gets full screen) */}
        {!isKiosk && (
          <View style={[styles.mobileControlBar, isCompactHeight && styles.mobileControlBarCompact]}>
            <View style={styles.mobileViewTabs}>
              {
                (['detail', 'grid', 'compact', 'compare'] as ViewMode[]).map((mode) => {
                  const active = viewMode === mode;
                  const label = isCompactMobileBar
                    ? mode === 'detail' ? 'Detalii' : mode === 'grid' ? 'Grid' : mode === 'compact' ? 'Mini' : 'Comp.'
                    : mode === 'detail' ? 'Detalii' : mode === 'grid' ? 'Grid' : mode === 'compact' ? 'Compact' : 'Comparativ';
                  const fullLabel = mode === 'detail' ? 'Detalii' : mode === 'grid' ? 'Grid' : mode === 'compact' ? 'Compact' : 'Comparativ';
                  return (
                    <TouchableOpacity
                      key={mode}
                      style={[
                        styles.mobileViewTab,
                        isCompactMobileBar && styles.mobileViewTabNarrow,
                        active && [styles.viewModeTabActive, { backgroundColor: isBlack ? '#334155' : '#FFFFFF' }],
                      ]}
                      onPress={() => setViewMode(mode)}
                      activeOpacity={0.7}
                      accessibilityRole="button"
                      accessibilityLabel={fullLabel}
                    >
                      <Text
                        style={[
                          styles.mobileViewTabText,
                          isCompactMobileBar && styles.mobileViewTabTextNarrow,
                          {
                            color: active ? colors.text : colors.textMuted,
                            fontWeight: active ? '700' : '500',
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
            </View>

            <View style={[styles.mobileRightActions, isCompactMobileBar && styles.mobileRightActionsNarrow]}>
              <TouchableOpacity
                testID="watchlist-mobile-loop-btn"
                style={[
                  styles.kioskScreenBtn,
                  isCompactMobileBar && styles.kioskScreenBtnNarrow,
                  {
                    backgroundColor: isLoopMode
                      ? 'rgba(59, 130, 246, 0.22)'
                      : isBlack ? '#1E293B' : colors.card,
                    borderColor: isLoopMode ? '#3B82F6' : colors.cardBorder,
                  },
                ]}
                onPress={() => handleToggleLoop(true)}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="Mod Loop ecran complet prin companiile din watchlist"
              >
                <Text
                  style={[
                    styles.kioskScreenBtnText,
                    { color: isLoopMode ? '#3B82F6' : colors.text },
                  ]}
                >
                  {isCompactMobileBar ? '↻' : '↻ Loop'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.kioskScreenBtn,
                  isCompactMobileBar && styles.kioskScreenBtnNarrow,
                  {
                    backgroundColor: isBlack ? '#1E293B' : colors.card,
                    borderColor: colors.cardBorder,
                  },
                ]}
                onPress={() => handleToggleKiosk()}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="Ecran complet Kiosk"
              >
                <Text
                  style={[
                    styles.kioskScreenBtnText,
                    { color: colors.text },
                  ]}
                >
                  {isCompactMobileBar ? '⛶' : '⛶ Kiosk'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.setupIconBtn,
                  {
                    backgroundColor: isBlack ? '#1E293B' : colors.card,
                    borderColor: colors.cardBorder,
                  },
                ]}
                onPress={() => openSetupModal()}
                activeOpacity={0.7}
                accessibilityLabel="Configurare simboluri favorite"
              >
                <Text style={styles.setupIconText}>⚙️</Text>
              </TouchableOpacity>

              <PollingDropdown
                currentInterval={pollingInterval}
                countdown={countdown}
                isRefreshing={isRefreshing}
                onSelectInterval={setPollingInterval}
                onManualRefresh={manualRefresh}
                showClock={!isCompactMobileBar}
              />
            </View>
          </View>
        )}

        {/* In Detail Mode on Mobile: Horizontal Ticker / Chip Carousel & Submode Toggle */}
        {!isKiosk && viewMode === 'detail' && (
          <View style={styles.mobileTickerSection}>
            <View style={styles.mobileTickerHeader}>
              <View style={styles.mobileSubmodeToggle}>
                <TouchableOpacity
                  style={[
                    styles.submodeBtn,
                    mobileSubMode === 'chart' && [styles.submodeBtnActive, { backgroundColor: isBlack ? '#3B82F6' : '#2563EB' }],
                  ]}
                  onPress={() => setMobileSubMode('chart')}
                >
                  <Text
                    style={[
                      styles.submodeText,
                      { color: mobileSubMode === 'chart' ? '#FFFFFF' : colors.textMuted },
                    ]}
                  >
                    📈 Grafic
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.submodeBtn,
                    mobileSubMode === 'cards' && [styles.submodeBtnActive, { backgroundColor: isBlack ? '#3B82F6' : '#2563EB' }],
                  ]}
                  onPress={() => setMobileSubMode('cards')}
                >
                  <Text
                    style={[
                      styles.submodeText,
                      { color: mobileSubMode === 'cards' ? '#FFFFFF' : colors.textMuted },
                    ]}
                  >
                    📋 Listă ({favorites.length})
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Horizontal Ticker Chips when in chart submode */}
            {mobileSubMode === 'chart' && sortedFavorites.length > 0 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.mobileTickerScroll}
              >
                {sortedFavorites.map((sym) => {
                  const q = quotes[sym];
                  const isSelected = sym === selectedSymbol;
                  const price = q?.price;
                  const changePct = q?.changePercent;
                  const isPos = (changePct ?? 0) >= 0;

                  return (
                    <TouchableOpacity
                      key={sym}
                      style={[
                        styles.mobileTickerChip,
                        {
                          backgroundColor: isSelected
                            ? isBlack ? '#1E293B' : '#EFF6FF'
                            : isBlack ? '#0F172A' : colors.card,
                          borderColor: isSelected
                            ? '#3B82F6'
                            : colors.cardBorder,
                          borderWidth: isSelected ? 1.5 : 1,
                        },
                      ]}
                      onPress={() => setSelectedSymbol(sym)}
                      activeOpacity={0.7}
                    >
                      <View style={styles.chipTopRow}>
                        <Text
                          style={[
                            styles.chipSymbol,
                            { color: isSelected ? '#3B82F6' : colors.text },
                          ]}
                        >
                          {sym}
                        </Text>
                        {changePct !== undefined && (
                          <Text
                            style={[
                              styles.chipChange,
                              { color: isPos ? '#10B981' : '#EF4444' },
                            ]}
                          >
                            {isPos ? '+' : ''}{changePct.toFixed(1)}%
                          </Text>
                        )}
                      </View>
                      {price !== undefined && price > 0 ? (
                        <TouchableOpacity
                          testID={`mobile-chip-price-${sym}`}
                          style={[
                            styles.chipPriceBtn,
                            {
                              backgroundColor: isBlack
                                ? 'rgba(59, 130, 246, 0.14)'
                                : 'rgba(59, 130, 246, 0.08)',
                            },
                          ]}
                          onPress={(e) => {
                            e?.stopPropagation?.();
                            handleOpenPriceTrigger(sym, q, price);
                          }}
                          activeOpacity={0.7}
                          hitSlop={{ top: 4, bottom: 4, left: 3, right: 3 }}
                          accessibilityRole="button"
                          accessibilityLabel={`Setează trigger de preț pentru ${sym}`}
                        >
                          <Text style={[styles.chipPrice, { color: colors.text }]}>
                            {price.toFixed(2)}
                          </Text>
                        </TouchableOpacity>
                      ) : (
                        <Text style={[styles.chipPrice, { color: colors.text }]}>
                          ...
                        </Text>
                      )}
                    </TouchableOpacity>
                  );
                })}

                <TouchableOpacity
                  style={[
                    styles.mobileAddChip,
                    { borderColor: colors.cardBorder, backgroundColor: isBlack ? '#0F172A' : colors.card },
                  ]}
                  onPress={() => openSetupModal()}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.mobileAddChipText, { color: colors.textMuted }]}>+ Simbol</Text>
                </TouchableOpacity>
              </ScrollView>
            )}
          </View>
        )}

        {/* Mobile Main Body */}
        <View style={styles.mobileBody}>
          {viewMode === 'compare' ? (
            <FavoritesComparisonChart
              favorites={favorites}
              quotes={quotes}
              onSelectSymbol={(sym) => {
                setSelectedSymbol(sym);
                setViewMode('detail');
                setMobileSubMode('chart');
              }}
              isKiosk={isKiosk}
              onToggleKiosk={handleToggleKiosk}
            />
          ) : viewMode === 'compact' ? (
            <FavoritesCompactGrid
              favorites={favorites}
              quotes={quotes}
              listId={effectiveListKey}
              onOpenAddModal={(q) => openSetupModal(q || '')}
              allLists={allLists}
              activeListId={activeListId}
              defaultListId={defaultListId}
              allPinnedCount={allPinnedSymbols.length}
              listsSaving={listsSaving}
              onSwitchList={switchList}
              onCreateList={createList}
              onDeleteList={deleteListById}
              onUpdateList={updateListMeta}
              onSetDefaultList={setDefault}
              onSelectSymbol={(sym) => {
                setSelectedSymbol(sym);
                setViewMode('detail');
                setMobileSubMode('chart');
              }}
              isSidebarCollapsed={true}
              onToggleSidebar={() => {
                setViewMode('detail');
                setMobileSubMode('cards');
              }}
              isKiosk={isKiosk}
              onToggleKiosk={handleToggleKiosk}
              countdown={countdown}
              isRefreshing={isRefreshing}
              onManualRefresh={manualRefresh}
              sortMode={sortMode}
              onCycleSortMode={cycleSortMode}
              pinnedByList={pinnedByList}
              onPricePress={handleOpenPriceTrigger}
            />
          ) : viewMode === 'grid' ? (
            <FavoritesBloombergGrid
              favorites={favorites}
              quotes={quotes}
              listId={effectiveListKey}
              onRefreshSymbol={refreshSymbol}
              onRemoveSymbol={(sym) => removeSymbols([sym])}
              onOpenAddModal={(q) => openSetupModal(q || '')}
              allLists={allLists}
              activeListId={activeListId}
              defaultListId={defaultListId}
              allPinnedCount={allPinnedSymbols.length}
              listsSaving={listsSaving}
              onSwitchList={switchList}
              onCreateList={createList}
              onDeleteList={deleteListById}
              onUpdateList={updateListMeta}
              onSetDefaultList={setDefault}
              onSwitchListAndSelect={(listId, sym) => {
                switchList(listId);
                setSelectedSymbol(sym);
              }}
              onSelectSymbol={(sym) => {
                setSelectedSymbol(sym);
                setViewMode('detail');
                setMobileSubMode('chart');
              }}
              isSidebarCollapsed={true}
              onToggleSidebar={() => {
                setViewMode('detail');
                setMobileSubMode('cards');
              }}
              isKiosk={isKiosk}
              onToggleKiosk={handleToggleKiosk}
              countdown={countdown}
              isRefreshing={isRefreshing}
              onManualRefresh={manualRefresh}
              onCalculateScore={scoreDialog.openCompositeScore}
              calculatingScoreSymbol={scoreDialog.loadingSymbol}
              sortMode={sortMode}
              onCycleSortMode={cycleSortMode}
              pinnedByList={pinnedByList}
              onTogglePin={handleTogglePin}
              onPrunePinnedSymbol={handlePrunePinnedSymbol}
              onPeriodContextChange={setBloombergPeriodContext}
              onPricePress={handleOpenPriceTrigger}
            />
          ) : mobileSubMode === 'cards' ? (
            // Full width vertical card list on mobile
            <ScrollView
              style={styles.mobileCardsList}
              contentContainerStyle={styles.mobileCardsContent}
              showsVerticalScrollIndicator={true}
            >
              <View style={[styles.sidebarFilterRow, { marginBottom: 8 }]}>
                <View
                  style={[
                    styles.sidebarSearchBox,
                    {
                      flex: 1,
                      marginBottom: 0,
                      backgroundColor: isBlack ? '#0F172A' : '#F1F5F9',
                      borderColor: colors.cardBorder,
                    },
                  ]}
                >
                  <TextInput
                    style={[styles.sidebarSearchInput, { color: colors.text }]}
                    value={sidebarSearch}
                    onChangeText={setSidebarSearch}
                    placeholder="🔍 Caută în watchlist-uri..."
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="characters"
                  />
                  {sidebarSearch.length > 0 && (
                    <TouchableOpacity onPress={() => setSidebarSearch('')} style={styles.sidebarSearchClear}>
                      <Text style={{ fontSize: 11, color: colors.textMuted, fontWeight: '700' }}>✕</Text>
                    </TouchableOpacity>
                  )}
                </View>

                <TouchableOpacity
                  testID="watchlist-mobile-sort-btn"
                  style={[
                    styles.sidebarSortBtn,
                    {
                      backgroundColor: sortDisplay.tintBg ?? (isBlack ? '#0F172A' : '#F1F5F9'),
                      borderColor: sortDisplay.accentColor ?? colors.cardBorder,
                    },
                  ]}
                  onPress={cycleSortMode}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={sortDisplay.sidebarAccessibilityLabel}
                >
                  <Text
                    style={[
                      styles.sidebarSortBtnText,
                      { color: sortDisplay.accentColor ?? colors.text },
                    ]}
                    numberOfLines={1}
                  >
                    {sortDisplay.label}
                  </Text>
                </TouchableOpacity>
              </View>

              {listsLoading ? (
                <View style={styles.loadingContainer}>
                  <ActivityIndicator size="small" color={colors.textMuted} />
                  <Text style={[styles.loadingText, { color: colors.textMuted }]}>Se încarcă listele...</Text>
                </View>
              ) : filteredFavorites.length === 0 ? (
                <View style={styles.emptyChartState}>
                  <Text style={[styles.emptyChartText, { color: colors.textMuted }]}>
                    {trimmedSidebarSearch
                      ? `Niciun simbol găsit pentru „${sidebarSearch.trim()}” în lista activă.`
                      : 'Niciun simbol în această listă. Adaugă simboluri folosind butonul de mai jos.'}
                  </Text>
                </View>
              ) : (
                filteredFavorites.map((sym) => (
                  <FavoriteCard
                    key={sym}
                    symbol={sym}
                    quote={quotes[sym]}
                    isSelected={sym === selectedSymbol}
                    onSelect={handleSelectFavoriteCard}
                    onCalculateScore={scoreDialog.openCompositeScore}
                    isCalculatingScore={scoreDialog.loadingSymbol === sym}
                    isPinned={pinnedSymbols.includes(sym)}
                    onTogglePin={handleTogglePin}
                    onRemoveSymbol={handleRequestRemoveSymbol}
                    onPricePress={handleOpenPriceTrigger}
                  />
                ))
              )}

              {otherWatchlistMatches.length > 0 && (
                <View style={styles.otherMatchesBox}>
                  <Text style={[styles.otherMatchesTitle, { color: colors.textMuted }]}>
                    În alte watchlist-uri:
                  </Text>
                  {otherWatchlistMatches.map((m) => (
                    <TouchableOpacity
                      key={`${m.listId}-${m.symbol}`}
                      style={[
                        styles.otherMatchRow,
                        { backgroundColor: isBlack ? '#0F172A' : colors.card, borderColor: m.listColor || colors.cardBorder },
                      ]}
                      onPress={() => {
                        switchList(m.listId);
                        handleSelectFavoriteCard(m.symbol);
                      }}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.otherMatchSymbol, { color: '#3B82F6' }]}>{m.symbol}</Text>
                      <Text style={[styles.otherMatchListName, { color: colors.textMuted }]}>
                        {m.listIcon} {m.listName}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              <TouchableOpacity
                style={[styles.addFavBtn, { borderColor: colors.cardBorder, marginTop: 8 }]}
                onPress={() => openSetupModal(sidebarSearch.trim())}
                activeOpacity={0.7}
              >
                <Text style={[styles.addFavText, { color: colors.textMuted }]}>
                  {trimmedSidebarSearch
                    ? `+ Adaugă „${trimmedSidebarSearch}” ca acțiune nouă`
                    : '+ Adaugă simbol în listă'}
                </Text>
              </TouchableOpacity>
            </ScrollView>
          ) : selectedSymbol ? (
            // Full width scrollable Chart on mobile so metrics are never clipped
            <ScrollView
              style={styles.mobileChartScroll}
              contentContainerStyle={styles.mobileChartScrollContent}
              showsVerticalScrollIndicator={false}
            >
              <WatchlistChart
                symbol={selectedSymbol}
                quote={quotes[selectedSymbol]}
                isPinned={pinnedSymbols.includes(selectedSymbol)}
                onTogglePin={handleTogglePin}
                isKiosk={isKiosk}
                onToggleKiosk={handleToggleKiosk}
                isLoopMode={isLoopMode}
                isLoopPaused={isLoopPaused}
                loopIntervalSec={loopIntervalSec}
                loopSecondsLeft={loopSecondsLeft}
                onToggleLoop={handleToggleLoop}
                onToggleLoopPause={handleToggleLoopPause}
                onCycleLoopInterval={handleCycleLoopInterval}
                favorites={sortedFavorites}
                onSelectSymbol={handleSelectSymbolWithLoopReset}
                countdown={countdown}
                isRefreshing={isRefreshing}
                onManualRefresh={manualRefresh}
                onPricePress={handleOpenPriceTrigger}
                onCalculateScore={scoreDialog.openCompositeScore}
                calculatingScoreSymbol={scoreDialog.loadingSymbol}
              />
            </ScrollView>
          ) : (
            <View style={styles.emptyChartState}>
              <Text style={[styles.emptyChartText, { color: colors.textMuted }]}>
                Selectează un simbol din carusel pentru a vizualiza graficul live.
              </Text>
            </View>
          )}
        </View>

        {/* Floating exit kiosk button when standalone (App.tsx renders its own when externalToggleKiosk is provided) */}
        {isKiosk && !externalToggleKiosk && (
          <TouchableOpacity
            style={styles.floatingKioskExitBtn}
            onPress={() => handleToggleKiosk(false)}
            activeOpacity={0.8}
            accessibilityLabel="Ieșire din ecran complet Kiosk"
          >
            <Text style={styles.floatingKioskExitText}>✕ Ieșire Kiosk</Text>
          </TouchableOpacity>
        )}

        {/* Setup Modal */}
        <FavoritesSetupModal
          visible={setupModalVisible}
          currentFavorites={setupTargetFavorites}
          quotes={quotes}
          initialSearchQuery={setupInitialQuery}
          onSaveFavorites={handleSaveFavorites}
          onClose={() => setSetupModalVisible(false)}
          allLists={allLists}
          activeListId={setupTargetListId}
          onSwitchList={switchList}
        />

        <CompositeScoreModal
          visible={scoreDialog.visible}
          symbol={scoreDialog.symbol}
          quote={scoreDialog.symbol ? quotes[scoreDialog.symbol] : undefined}
          data={scoreDialog.data}
          isLoading={scoreDialog.isLoading}
          error={scoreDialog.error}
          onRefresh={scoreDialog.refreshCompositeScore}
          onClose={scoreDialog.closeCompositeScore}
        />

        <ConfirmRemoveSymbolModal
          symbol={confirmRemoveSymbol}
          symbolName={confirmRemoveSymbol ? quotes[confirmRemoveSymbol]?.name : undefined}
          isRemoving={isRemovingSymbol}
          error={removeSymbolError}
          onCancel={() => {
            if (!isRemovingSymbol) setConfirmRemoveSymbol(null);
          }}
          onConfirm={handleConfirmRemoveSymbol}
        />

        <QuickPriceTriggerModal
          visible={priceTriggerTarget !== null}
          symbol={priceTriggerTarget?.symbol || null}
          quote={priceTriggerTarget?.quote}
          initialPrice={priceTriggerTarget?.price}
          onClose={() => setPriceTriggerTarget(null)}
          onTriggerCreated={handleTriggerCreated}
          onOpenFullTriggers={
            onOpenTriggersTab
              ? (sym, p) => onOpenTriggersTab(sym, p)
              : undefined
          }
        />

        {triggerToast ? (
          <View style={styles.triggerToastBanner}>
            <Text style={styles.triggerToastText}>{triggerToast}</Text>
          </View>
        ) : null}
      </View>
    );
  }

  // ─── RENDER ALLVIEW / TABLET / DESKTOP LANDSCAPE LAYOUT ───
  return (
    <View style={[styles.container, isKiosk && styles.containerKiosk, { backgroundColor: colors.background }]}>
      {/* 2-Column Split Landscape Layout (800x420 & Tablets) */}
      <View style={styles.contentRow}>
        {/* Left Column: Favorites Sidebar (236px) */}
        {!isKiosk && !isSidebarCollapsed && (
          <View style={styles.leftColumn}>
            <View style={styles.sidebarHeader}>
              <FavoriteListPicker
                allLists={allLists}
                activeListId={activeListId}
                defaultListId={defaultListId}
                pinnedCount={allPinnedSymbols.length}
                isSaving={listsSaving}
                onSwitchList={switchList}
                onCreateList={createList}
                onDeleteList={deleteListById}
                onUpdateList={updateListMeta}
                onSetDefault={setDefault}
              />

              <View style={styles.sidebarActions}>
                <TouchableOpacity
                  style={[
                    styles.setupIconBtn,
                    viewMode === 'grid' && { backgroundColor: isBlack ? '#334155' : '#E2E8F0', borderColor: '#3B82F6' },
                    {
                      backgroundColor: isBlack ? '#1E293B' : colors.card,
                      borderColor: colors.cardBorder,
                    },
                  ]}
                  onPress={() => setViewMode(viewMode === 'grid' ? 'detail' : 'grid')}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel="Comuta afisare multi-grafic favorite stil Grid"
                >
                  <Text style={styles.setupIconText}>▦</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.setupIconBtn,
                    viewMode === 'compact' && { backgroundColor: isBlack ? '#334155' : '#E2E8F0', borderColor: '#3B82F6' },
                    {
                      backgroundColor: isBlack ? '#1E293B' : colors.card,
                      borderColor: colors.cardBorder,
                    },
                  ]}
                  onPress={() => setViewMode(viewMode === 'compact' ? 'detail' : 'compact')}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel="Comuta afisare compacta favorite"
                >
                  <Text style={styles.setupIconText}>≡</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.setupIconBtn,
                    viewMode === 'compare' && { backgroundColor: isBlack ? '#334155' : '#E2E8F0', borderColor: '#3B82F6' },
                    {
                      backgroundColor: isBlack ? '#1E293B' : colors.card,
                      borderColor: colors.cardBorder,
                    },
                  ]}
                  onPress={() => setViewMode(viewMode === 'compare' ? 'detail' : 'compare')}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel="Comuta grafic comparativ favorite"
                >
                  <Text style={styles.setupIconText}>📊</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.setupIconBtn,
                    {
                      backgroundColor: isBlack ? '#1E293B' : colors.card,
                      borderColor: colors.cardBorder,
                    },
                  ]}
                  onPress={() => openSetupModal()}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel="Deschide configurarea simbolurilor favorite"
                >
                  <Text style={styles.setupIconText}>⚙️</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Search & sort controls */}
            <View style={styles.sidebarFilterRow}>
              <View
                style={[
                  styles.sidebarSearchBox,
                  {
                    flex: 1,
                    marginBottom: 0,
                    backgroundColor: isBlack ? '#0F172A' : '#F1F5F9',
                    borderColor: colors.cardBorder,
                  },
                ]}
              >
                <TextInput
                  style={[styles.sidebarSearchInput, { color: colors.text }]}
                  value={sidebarSearch}
                  onChangeText={setSidebarSearch}
                  placeholder="🔍 Caută..."
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="characters"
                />
                {sidebarSearch.length > 0 && (
                  <TouchableOpacity onPress={() => setSidebarSearch('')} style={styles.sidebarSearchClear}>
                    <Text style={{ fontSize: 11, color: colors.textMuted, fontWeight: '700' }}>✕</Text>
                  </TouchableOpacity>
                )}
              </View>

              <TouchableOpacity
                testID="watchlist-sidebar-sort-btn"
                style={[
                  styles.sidebarSortBtn,
                  {
                    backgroundColor: sortDisplay.tintBg ?? (isBlack ? '#0F172A' : '#F1F5F9'),
                    borderColor: sortDisplay.accentColor ?? colors.cardBorder,
                  },
                ]}
                onPress={cycleSortMode}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={sortDisplay.sidebarAccessibilityLabel}
              >
                <Text
                  style={[
                    styles.sidebarSortBtnText,
                    { color: sortDisplay.accentColor ?? colors.text },
                  ]}
                  numberOfLines={1}
                >
                  {sortDisplay.shortLabel}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Loading state for lists */}
            {listsLoading ? (
              <View style={styles.loadingContainer}>
                <ActivityIndicator size="small" color={colors.textMuted} />
                <Text style={[styles.loadingText, { color: colors.textMuted }]}>Se încarcă listele...</Text>
              </View>
            ) : (
              <ScrollView
                style={styles.cardsScroll}
                contentContainerStyle={styles.cardsContainer}
                showsVerticalScrollIndicator={false}
              >
                {filteredFavorites.length === 0 ? (
                  <Text style={[styles.emptyFilterText, { color: colors.textMuted }]}>
                    {trimmedSidebarSearch
                      ? `Nimic găsit pentru „${sidebarSearch.trim()}” în lista activă.`
                      : 'Lista este goală.'}
                  </Text>
                ) : (
                  filteredFavorites.map((sym) => (
                    <FavoriteCard
                      key={sym}
                      symbol={sym}
                      quote={quotes[sym]}
                      isSelected={sym === selectedSymbol}
                      onSelect={setSelectedSymbol}
                      onCalculateScore={scoreDialog.openCompositeScore}
                      isCalculatingScore={scoreDialog.loadingSymbol === sym}
                      isPinned={pinnedSymbols.includes(sym)}
                      onTogglePin={handleTogglePin}
                      onRemoveSymbol={handleRequestRemoveSymbol}
                      onPricePress={handleOpenPriceTrigger}
                    />
                  ))
                )}

                {otherWatchlistMatches.length > 0 && (
                  <View style={styles.otherMatchesBox}>
                    <Text style={[styles.otherMatchesTitle, { color: colors.textMuted }]}>
                      În alte liste:
                    </Text>
                    {otherWatchlistMatches.map((m) => (
                      <TouchableOpacity
                        key={`${m.listId}-${m.symbol}`}
                        style={[
                          styles.otherMatchRow,
                          { backgroundColor: isBlack ? '#0F172A' : colors.card, borderColor: m.listColor || colors.cardBorder },
                        ]}
                        onPress={() => {
                          switchList(m.listId);
                          setSelectedSymbol(m.symbol);
                        }}
                        activeOpacity={0.7}
                      >
                        <Text style={[styles.otherMatchSymbol, { color: '#3B82F6' }]}>{m.symbol}</Text>
                        <Text style={[styles.otherMatchListName, { color: colors.textMuted }]} numberOfLines={1}>
                          {m.listIcon} {m.listName}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </ScrollView>
            )}

            {/* Add favorites button */}
            <TouchableOpacity
              style={[
                styles.addFavBtn,
                {
                  borderColor: colors.cardBorder,
                },
              ]}
              onPress={() => openSetupModal(sidebarSearch.trim())}
              activeOpacity={0.7}
            >
              <Text style={[styles.addFavText, { color: colors.textMuted }]}>
                {trimmedSidebarSearch
                  ? `+ Adaugă „${trimmedSidebarSearch}”`
                  : '+ Adaugă simbol'}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Right Column: Chart Area */}
        <View style={styles.rightColumn}>
          {/* Top Bar (hidden in Loop fullscreen mode so one company fills the screen) */}
          {!(isKiosk && isLoopMode) && (
            <View style={styles.topRightBar}>
              <View style={styles.viewModeTabs}>
                {!isSidebarCollapsed ? null : (
                  <TouchableOpacity
                    style={[
                      styles.restoreSidebarBtn,
                      {
                        backgroundColor: isBlack ? '#1E293B' : colors.card,
                        borderColor: colors.cardBorder,
                      },
                    ]}
                    onPress={() => setIsSidebarCollapsed(false)}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.restoreSidebarText, { color: colors.text }]}>☰</Text>
                  </TouchableOpacity>
                )}
                {(['detail', 'grid', 'compact', 'compare'] as ViewMode[]).map((mode) => (
                  <TouchableOpacity
                    key={mode}
                    style={[
                      styles.viewModeTab,
                      viewMode === mode && [
                        styles.viewModeTabActive,
                        { backgroundColor: isBlack ? '#334155' : '#FFFFFF' },
                      ],
                    ]}
                    onPress={() => setViewMode(mode)}
                  >
                    <Text
                      style={[
                        styles.viewModeTabText,
                        {
                          color: viewMode === mode ? colors.text : colors.textMuted,
                          fontWeight: viewMode === mode ? '700' : '500',
                        },
                      ]}
                    >
                      {mode === 'detail' ? 'Detalii' : mode === 'grid' ? 'Grid' : mode === 'compact' ? 'Compact' : 'Comparativ'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={styles.rightHeaderControls}>
                {error || listsError ? (
                  <Text style={[styles.statusHint, { color: '#EF4444' }]} numberOfLines={1}>
                    {error || listsError}
                  </Text>
                ) : null}

                <TouchableOpacity
                  testID="watchlist-loop-btn"
                  style={[
                    styles.kioskScreenBtn,
                    {
                      backgroundColor: isLoopMode
                        ? 'rgba(59, 130, 246, 0.22)'
                        : isBlack ? '#1E293B' : colors.card,
                      borderColor: isLoopMode ? '#3B82F6' : colors.cardBorder,
                    },
                  ]}
                  onPress={() => handleToggleLoop(true)}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel="Mod Loop ecran complet prin companiile din watchlist"
                >
                  <Text style={[styles.kioskScreenBtnText, { color: isLoopMode ? '#3B82F6' : colors.text }]}>
                    ↻ Loop
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.kioskScreenBtn,
                    {
                      backgroundColor: isBlack ? '#1E293B' : colors.card,
                      borderColor: colors.cardBorder,
                    },
                  ]}
                  onPress={() => handleToggleKiosk()}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.kioskScreenBtnText, { color: colors.text }]}>
                    {isKiosk ? '⬜ Ieșire' : '⬛ Kiosk'}
                  </Text>
                </TouchableOpacity>

                <PollingDropdown
                  currentInterval={pollingInterval}
                  countdown={countdown}
                  isRefreshing={isRefreshing}
                  onSelectInterval={setPollingInterval}
                  onManualRefresh={manualRefresh}
                  showClock={width >= 560}
                  showBattery={isKiosk && width >= 620}
                  isKiosk={isKiosk}
                />
              </View>
            </View>
          )}

          {/* Live Chart Container */}
          {viewMode === 'compare' ? (
            <FavoritesComparisonChart
              favorites={favorites}
              quotes={quotes}
              onSelectSymbol={(sym) => {
                setSelectedSymbol(sym);
                setViewMode('detail');
              }}
              isKiosk={isKiosk}
              onToggleKiosk={handleToggleKiosk}
            />
          ) : viewMode === 'compact' ? (
            <FavoritesCompactGrid
              favorites={favorites}
              quotes={quotes}
              listId={effectiveListKey}
              onOpenAddModal={(q) => openSetupModal(q || '')}
              allLists={allLists}
              activeListId={activeListId}
              defaultListId={defaultListId}
              allPinnedCount={allPinnedSymbols.length}
              listsSaving={listsSaving}
              onSwitchList={switchList}
              onCreateList={createList}
              onDeleteList={deleteListById}
              onUpdateList={updateListMeta}
              onSetDefaultList={setDefault}
              onSelectSymbol={(sym) => {
                setSelectedSymbol(sym);
                setViewMode('detail');
              }}
              isSidebarCollapsed={isSidebarCollapsed}
              onToggleSidebar={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
              isKiosk={isKiosk}
              onToggleKiosk={handleToggleKiosk}
              countdown={countdown}
              isRefreshing={isRefreshing}
              onManualRefresh={manualRefresh}
              sortMode={sortMode}
              onCycleSortMode={cycleSortMode}
              pinnedByList={pinnedByList}
              onPricePress={handleOpenPriceTrigger}
            />
          ) : viewMode === 'grid' ? (
            <FavoritesBloombergGrid
              favorites={favorites}
              quotes={quotes}
              listId={effectiveListKey}
              onRefreshSymbol={refreshSymbol}
              onRemoveSymbol={(sym) => removeSymbols([sym])}
              onOpenAddModal={(q) => openSetupModal(q || '')}
              allLists={allLists}
              activeListId={activeListId}
              defaultListId={defaultListId}
              allPinnedCount={allPinnedSymbols.length}
              listsSaving={listsSaving}
              onSwitchList={switchList}
              onCreateList={createList}
              onDeleteList={deleteListById}
              onUpdateList={updateListMeta}
              onSetDefaultList={setDefault}
              onSwitchListAndSelect={(listId, sym) => {
                switchList(listId);
                setSelectedSymbol(sym);
              }}
              onSelectSymbol={(sym) => {
                setSelectedSymbol(sym);
                setViewMode('detail');
              }}
              isSidebarCollapsed={isSidebarCollapsed}
              onToggleSidebar={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
              isKiosk={isKiosk}
              onToggleKiosk={handleToggleKiosk}
              countdown={countdown}
              isRefreshing={isRefreshing}
              onManualRefresh={manualRefresh}
              onCalculateScore={scoreDialog.openCompositeScore}
              calculatingScoreSymbol={scoreDialog.loadingSymbol}
              sortMode={sortMode}
              onCycleSortMode={cycleSortMode}
              pinnedByList={pinnedByList}
              onTogglePin={handleTogglePin}
              onPrunePinnedSymbol={handlePrunePinnedSymbol}
              onPeriodContextChange={setBloombergPeriodContext}
              onPricePress={handleOpenPriceTrigger}
            />
          ) : selectedSymbol ? (
            <WatchlistChart
              symbol={selectedSymbol}
              quote={quotes[selectedSymbol]}
              isPinned={pinnedSymbols.includes(selectedSymbol)}
              onTogglePin={handleTogglePin}
              isKiosk={isKiosk}
              onToggleKiosk={handleToggleKiosk}
              isLoopMode={isLoopMode}
              isLoopPaused={isLoopPaused}
              loopIntervalSec={loopIntervalSec}
              loopSecondsLeft={loopSecondsLeft}
              onToggleLoop={handleToggleLoop}
              onToggleLoopPause={handleToggleLoopPause}
              onCycleLoopInterval={handleCycleLoopInterval}
              favorites={sortedFavorites}
              onSelectSymbol={handleSelectSymbolWithLoopReset}
              countdown={countdown}
              isRefreshing={isRefreshing}
              onManualRefresh={manualRefresh}
              onPricePress={handleOpenPriceTrigger}
              onCalculateScore={scoreDialog.openCompositeScore}
              calculatingScoreSymbol={scoreDialog.loadingSymbol}
            />
          ) : (
            <View style={styles.emptyChartState}>
              <Text style={[styles.emptyChartText, { color: colors.textMuted }]}>
                Selectează un simbol din stânga pentru a vizualiza graficul live.
              </Text>
            </View>
          )}
        </View>
      </View>

      {/* Favorites Setup Modal */}
      <FavoritesSetupModal
        visible={setupModalVisible}
        currentFavorites={setupTargetFavorites}
        quotes={quotes}
        initialSearchQuery={setupInitialQuery}
        onSaveFavorites={handleSaveFavorites}
        onClose={() => setSetupModalVisible(false)}
        allLists={allLists}
        activeListId={setupTargetListId}
        onSwitchList={switchList}
      />

      <CompositeScoreModal
        visible={scoreDialog.visible}
        symbol={scoreDialog.symbol}
        quote={scoreDialog.symbol ? quotes[scoreDialog.symbol] : undefined}
        data={scoreDialog.data}
        isLoading={scoreDialog.isLoading}
        error={scoreDialog.error}
        onRefresh={scoreDialog.refreshCompositeScore}
        onClose={scoreDialog.closeCompositeScore}
      />

      <ConfirmRemoveSymbolModal
        symbol={confirmRemoveSymbol}
        symbolName={confirmRemoveSymbol ? quotes[confirmRemoveSymbol]?.name : undefined}
        isRemoving={isRemovingSymbol}
        error={removeSymbolError}
        onCancel={() => {
          if (!isRemovingSymbol) setConfirmRemoveSymbol(null);
        }}
        onConfirm={handleConfirmRemoveSymbol}
      />

      <QuickPriceTriggerModal
        visible={priceTriggerTarget !== null}
        symbol={priceTriggerTarget?.symbol || null}
        quote={priceTriggerTarget?.quote}
        initialPrice={priceTriggerTarget?.price}
        onClose={() => setPriceTriggerTarget(null)}
        onTriggerCreated={handleTriggerCreated}
        onOpenFullTriggers={
          onOpenTriggersTab
            ? (sym, p) => onOpenTriggersTab(sym, p)
            : undefined
        }
      />

      {triggerToast ? (
        <View style={styles.triggerToastBanner}>
          <Text style={styles.triggerToastText}>{triggerToast}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Allview / Tablet / Desktop Layout
  container: {
    flex: 1,
    padding: 8,
  },
  containerKiosk: {
    padding: 4,
    paddingRight: 28,
  },
  contentRow: {
    flex: 1,
    flexDirection: 'row',
    gap: 10,
  },
  leftColumn: {
    width: 236,
    justifyContent: 'space-between',
  },
  sidebarHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
    zIndex: 100,
  },
  sidebarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  setupIconBtn: {
    width: 28,
    height: 28,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  setupIconText: {
    fontSize: 13,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 20,
  },
  loadingText: {
    fontSize: 11,
  },
  cardsScroll: {
    flex: 1,
    marginVertical: 4,
  },
  cardsContainer: {
    paddingBottom: 4,
  },
  sidebarFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 4,
  },
  sidebarSortBtn: {
    height: 30,
    paddingHorizontal: 8,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sidebarSortBtnText: {
    fontSize: 10,
    fontWeight: '700',
  },
  sidebarSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 8,
    height: 30,
    marginBottom: 4,
  },
  sidebarSearchInput: {
    flex: 1,
    fontSize: 11,
    paddingVertical: 2,
  },
  sidebarSearchClear: {
    paddingLeft: 6,
  },
  emptyFilterText: {
    fontSize: 11,
    textAlign: 'center',
    paddingVertical: 14,
  },
  otherMatchesBox: {
    marginTop: 6,
    gap: 4,
  },
  otherMatchesTitle: {
    fontSize: 10,
    fontWeight: '700',
    marginBottom: 2,
  },
  otherMatchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
    gap: 6,
  },
  otherMatchSymbol: {
    fontSize: 11,
    fontWeight: '800',
  },
  otherMatchListName: {
    fontSize: 10,
    flexShrink: 1,
  },
  addFavBtn: {
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addFavText: {
    fontSize: 11,
    fontWeight: '700',
  },
  rightColumn: {
    flex: 1,
    justifyContent: 'space-between',
  },
  topRightBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  viewModeTabs: {
    flexDirection: 'row',
    borderRadius: 7,
    backgroundColor: 'rgba(150, 150, 150, 0.12)',
    padding: 2,
    gap: 3,
  },
  restoreSidebarBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 5,
    borderWidth: 1,
    marginRight: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  restoreSidebarText: {
    fontSize: 10,
    fontWeight: '700',
  },
  viewModeTab: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 5,
  },
  viewModeTabActive: {
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 1,
  },
  viewModeTabText: {
    fontSize: 11,
  },
  rightHeaderControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  kioskScreenBtn: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kioskScreenBtnText: {
    fontSize: 10,
    fontWeight: '700',
  },
  statusHint: {
    fontSize: 10,
    maxWidth: 160,
  },
  emptyChartState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  emptyChartText: {
    fontSize: 12,
    textAlign: 'center',
  },

  // ─── Mobile Portrait Specific Styles ───
  containerMobile: {
    flex: 1,
    paddingHorizontal: 6,
    paddingTop: 4,
    paddingBottom: 2,
  },
  mobileControlBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
    gap: 4,
  },
  mobileControlBarCompact: {
    marginBottom: 3,
  },
  mobileViewTabs: {
    flexDirection: 'row',
    borderRadius: 7,
    backgroundColor: 'rgba(150, 150, 150, 0.12)',
    padding: 2,
    gap: 2,
    flexShrink: 1,
  },
  mobileViewTab: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 5,
  },
  mobileViewTabNarrow: {
    paddingHorizontal: 5,
    paddingVertical: 3,
  },
  mobileViewTabText: {
    fontSize: 11,
  },
  mobileViewTabTextNarrow: {
    fontSize: 10,
  },
  mobileRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  mobileRightActionsNarrow: {
    gap: 4,
  },
  kioskScreenBtnNarrow: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  mobileTickerSection: {
    marginBottom: 4,
  },
  mobileTickerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
    gap: 6,
  },
  mobileListPickerWrap: {
    flex: 1,
    minWidth: 0,
  },
  mobileSubmodeToggle: {
    flexDirection: 'row',
    borderRadius: 6,
    backgroundColor: 'rgba(150, 150, 150, 0.12)',
    padding: 2,
    gap: 2,
  },
  submodeBtn: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 4,
  },
  submodeBtnActive: {
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 1,
  },
  submodeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  mobileTickerScroll: {
    flexDirection: 'row',
    gap: 5,
    paddingVertical: 1,
  },
  mobileTickerChip: {
    minWidth: 74,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 7,
    justifyContent: 'center',
  },
  chipTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 4,
    marginBottom: 2,
  },
  chipSymbol: {
    fontSize: 11,
    fontWeight: '800',
  },
  chipChange: {
    fontSize: 9,
    fontWeight: '700',
  },
  chipPrice: {
    fontSize: 12,
    fontWeight: '700',
  },
  mobileAddChip: {
    width: 68,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  mobileAddChipText: {
    fontSize: 10,
    fontWeight: '700',
  },
  mobileBody: {
    flex: 1,
  },
  mobileCardsList: {
    flex: 1,
  },
  mobileCardsContent: {
    paddingBottom: 16,
  },
  mobileChartScroll: {
    flex: 1,
  },
  mobileChartScrollContent: {
    flexGrow: 1,
    paddingBottom: 8,
  },
  floatingKioskExitBtn: {
    position: Platform.OS === 'web' ? ('fixed' as any) : 'absolute',
    bottom: 20,
    right: 16,
    backgroundColor: '#EF4444',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 10,
    zIndex: 100001,
  },
  floatingKioskExitText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  chipPriceBtn: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    alignSelf: 'flex-start',
  },
  triggerToastBanner: {
    position: Platform.OS === 'web' ? ('fixed' as any) : 'absolute',
    bottom: 24,
    left: 16,
    backgroundColor: '#10B981',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 10,
    zIndex: 100002,
  },
  triggerToastText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
});
