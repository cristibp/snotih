import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
} from 'react-native';
import { TouchableOpacity, View } from './src/compat/layout';
import AsyncStorage, { readStoredValue } from './src/services/storage';
import HomeScreen from './src/screens/HomeScreen';
import WatchlistScreen from './src/screens/WatchlistScreen';
import TradingScreen from './src/screens/TradingScreen';
import TriggersScreen, { TriggerPrefill } from './src/screens/TriggersScreen';
import RecessionScreen from './src/screens/RecessionScreen';
import GlobalSignalsScreen from './src/screens/GlobalSignalsScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import LoginScreen from './src/screens/LoginScreen';
import { ThemeProvider, useTheme } from './src/theme/ThemeContext';
import { DeviceProvider, useDevice } from './src/context/DeviceContext';
import { useAuth } from './src/hooks/useAuth';
import AppErrorBoundary from './src/components/AppErrorBoundary';
import TriggerNotificationPopup, {
  ActivePopupNotification,
  POPUP_DURATION_MS,
  PopupRearmAction,
} from './src/components/TriggerNotificationPopup';
import { fetchTriggerNotifications, updateTriggerRule } from './src/api/client';
import { TriggerNotification } from './src/api/types';
import {
  addFullscreenChangeListener,
  exitWebFullscreen,
  requestWebFullscreen,
} from './src/services/fullscreen';

export type TabType = 'rates' | 'watchlist' | 'trading' | 'triggers' | 'recession' | 'signals' | 'settings';
export const TAB_STORAGE_KEY = '@snotih_app_active_tab';
export const BOTTOM_NAV_COLLAPSED_KEY = '@snotih_bottom_nav_collapsed';

const TABS: { id: TabType; icon: string; label: string; shortLabel: string }[] = [
  { id: 'rates', icon: '💶', label: 'Curs', shortLabel: 'Curs' },
  { id: 'watchlist', icon: '📊', label: 'Watchlist', shortLabel: 'Watch' },
  { id: 'trading', icon: '🚨', label: 'Alerte', shortLabel: 'Alerte' },
  { id: 'triggers', icon: '🎯', label: 'Triggere', shortLabel: 'Trigg' },
  { id: 'signals', icon: '🌐', label: 'Piețe', shortLabel: 'Piețe' },
  { id: 'recession', icon: '📉', label: 'Recesiune', shortLabel: 'Risc' },
];

function getInitialTab(): TabType {
  const stored = readStoredValue(TAB_STORAGE_KEY);
  if (
    stored === 'rates' || stored === 'watchlist' || stored === 'trading' ||
    stored === 'triggers' || stored === 'recession' || stored === 'signals'
  ) {
    return stored;
  }
  return 'rates';
}

function getInitialBottomCollapsed(): boolean {
  return readStoredValue(BOTTOM_NAV_COLLAPSED_KEY) === 'true';
}

function MainApp() {
  const [activeTab, setActiveTabState] = useState<TabType>(getInitialTab);
  const [isKioskMode, setIsKioskMode] = useState<boolean>(false);
  const [navModalOpen, setNavModalOpen] = useState<boolean>(false);
  const [isBottomNavCollapsed, setIsBottomNavCollapsed] = useState<boolean>(getInitialBottomCollapsed);
  const [triggerPrefill, setTriggerPrefill] = useState<TriggerPrefill | null>(null);
  const [activePopups, setActivePopups] = useState<ActivePopupNotification[]>([]);
  const seenNotificationIdsRef = React.useRef<Set<string>>(new Set());
  const notificationSinceRef = React.useRef<string>(new Date(Date.now() - 60_000).toISOString());
  const { isBlack, colors, toggleTheme } = useTheme();
  const { user, loading: authLoading, logout, loginWithCredentials } = useAuth();
  const {
    isPhone,
    isLandscape,
    isAllview,
    isMobilePortrait,
    isCompactHeight,
    profileIcon,
    profileShortLabel,
    profileLabel,
    cycleDeviceProfile,
  } = useDevice();

  // Ascultare evenimente browser fullscreen si tasta Escape pe Web
  useEffect(() => {
    const unsubscribeFs = addFullscreenChangeListener((isFullscreen) => {
      if (!isFullscreen && isKioskMode) {
        setIsKioskMode(false);
      }
    });

    const handleKeyDown = (e: any) => {
      if (e?.key === 'Escape' && isKioskMode) {
        setIsKioskMode(false);
        exitWebFullscreen();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', handleKeyDown);
    }

    return () => {
      unsubscribeFs();
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', handleKeyDown);
      }
    };
  }, [isKioskMode]);

  const handleToggleKiosk = (enable?: boolean) => {
    const nextState = enable !== undefined ? enable : !isKioskMode;
    setIsKioskMode(nextState);
    if (nextState) {
      requestWebFullscreen();
    } else {
      exitWebFullscreen();
    }
  };

  // Load persisted tab and bottom-pill preference on mount (for native mobile via AsyncStorage)
  useEffect(() => {
    let isMounted = true;
    (async () => {
      try {
        const [storedTab, storedCollapsed] = await Promise.all([
          AsyncStorage.getItem(TAB_STORAGE_KEY),
          AsyncStorage.getItem(BOTTOM_NAV_COLLAPSED_KEY),
        ]);
        if (
          isMounted &&
          (storedTab === 'rates' ||
            storedTab === 'watchlist' ||
            storedTab === 'trading' ||
            storedTab === 'triggers' ||
            storedTab === 'recession' ||
            storedTab === 'signals' ||
            storedTab === 'settings')
        ) {
          setActiveTabState(storedTab);
        }
        if (isMounted && storedCollapsed !== null) {
          setIsBottomNavCollapsed(storedCollapsed === 'true');
        }
      } catch (err) {
        console.warn('Failed to load navigation preferences from storage:', err);
      }
    })();
    return () => {
      isMounted = false;
    };
  }, []);

  const enqueueTriggerNotifications = React.useCallback((notifications: TriggerNotification[]) => {
    if (!notifications || notifications.length === 0) return;
    const now = Date.now();
    const fresh = notifications.filter((n) => !seenNotificationIdsRef.current.has(n.id));
    if (fresh.length === 0) return;
    fresh.forEach((n) => seenNotificationIdsRef.current.add(n.id));
    setActivePopups((prev) => [
      ...fresh.map((notification) => ({
        notification,
        expiresAt: now + POPUP_DURATION_MS,
      })),
      ...prev,
    ]);
  }, []);

  const dismissPopup = React.useCallback((id: string) => {
    setActivePopups((prev) => prev.filter((item) => item.notification.id !== id));
  }, []);

  const handlePopupRearmTrigger = React.useCallback(
    async (triggerId: string, action: PopupRearmAction) => {
      if (action.mode === 'now') {
        await updateTriggerRule(triggerId, {
          enabled: true,
          resetTriggered: true,
        });
      } else {
        await updateTriggerRule(triggerId, {
          autoRearm: true,
          rearmIntervalSeconds: action.intervalSeconds,
        });
      }
      const minExpire = Date.now() + 4_000;
      setActivePopups((prev) =>
        prev.map((item) =>
          item.notification.triggerId === triggerId
            ? {
                ...item,
                expiresAt: Math.max(item.expiresAt, minExpire),
                notification:
                  action.mode === 'auto'
                    ? {
                        ...item.notification,
                        autoRearm: true,
                        rearmIntervalSeconds: action.intervalSeconds,
                      }
                    : item.notification,
              }
            : item
        )
      );
    },
    []
  );

  // Poll backend for newly fired trigger notifications while client is on the app
  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    const pollNotifications = async () => {
      try {
        const list = await fetchTriggerNotifications(notificationSinceRef.current);
        if (!cancelled && list.length > 0) {
          enqueueTriggerNotifications(list);
          notificationSinceRef.current = list[0].triggeredAt;
        }
      } catch {
        // Silent background poll failure
      }
    };

    pollNotifications();
    const interval = setInterval(pollNotifications, 30_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [user, enqueueTriggerNotifications]);

  const handleTabPress = (tab: TabType) => {
    setActiveTabState(tab);
    AsyncStorage.setItem(TAB_STORAGE_KEY, tab).catch((err) => {
      console.warn('Failed to save active tab to AsyncStorage:', err);
    });
  };

  const handleToggleBottomCollapsed = (collapsed?: boolean) => {
    const next = collapsed !== undefined ? collapsed : !isBottomNavCollapsed;
    setIsBottomNavCollapsed(next);
    AsyncStorage.setItem(BOTTOM_NAV_COLLAPSED_KEY, String(next)).catch((err) => {
      console.warn('Failed to save bottom nav state to AsyncStorage:', err);
    });
  };

  const activeTabMeta = TABS.find((t) => t.id === activeTab);
  const activeTabIcon = activeTabMeta?.icon ?? (activeTab === 'settings' ? '⚙️' : '💶');
  const activeTabLabel = activeTabMeta?.label ?? (activeTab === 'settings' ? 'Admin' : '');
  const isCompactLandscapePhone = isPhone && isLandscape && !isMobilePortrait;

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
      {/* ── Auth loading splash ── */}
      {authLoading && (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size="large" />
        </View>
      )}

      {/* ── Not signed in → show Login screen ── */}
      {!authLoading && !user && <LoginScreen onLoginWithCredentials={loginWithCredentials} />}

      {/* ── Signed in → show full app ── */}
      {!authLoading && user && (
        <>
          <StatusBar
            barStyle={colors.statusBar}
            backgroundColor={colors.nav}
            hidden={isKioskMode}
          />

          {/* ── TOP HEADER / NAVBAR ── */}
          {!isKioskMode && (
            isMobilePortrait ? (
              // Mobile Portrait Header (Compact & Decluttered)
              <View style={[styles.mobileHeader, { backgroundColor: colors.nav, borderBottomColor: colors.navBorder }]}>
                <View style={styles.mobileHeaderLeft}>
                  <Text style={[styles.mobileAppBrand, { color: colors.text }]}>SNOTI</Text>
                  <TouchableOpacity
                    testID="mobile-section-badge"
                    style={[styles.mobileActiveBadge, { backgroundColor: colors.segmentActive }]}
                    onPress={() => setNavModalOpen(true)}
                    activeOpacity={0.7}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    accessibilityRole="button"
                    accessibilityLabel="Deschide meniul de secțiuni"
                  >
                    <Text style={[styles.mobileActiveBadgeText, { color: colors.text }]} numberOfLines={1}>
                      {activeTabIcon} {activeTabLabel} ▾
                    </Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.mobileHeaderRight}>
                  {/* Theme Toggle Button */}
                  <TouchableOpacity
                    style={[
                      styles.mobileHeaderIconBtn,
                      { backgroundColor: colors.toggleBtnBg, borderColor: colors.toggleBtnBorder },
                    ]}
                    onPress={toggleTheme}
                    activeOpacity={0.7}
                    accessibilityLabel={isBlack ? 'Comută pe tema luminoasă' : 'Comută pe tema neagră'}
                  >
                    <Text style={styles.mobileHeaderIconText}>{isBlack ? '☀️' : '🌙'}</Text>
                  </TouchableOpacity>

                  {/* Unified Menu Button (Sections, Profile, Admin, Logout) */}
                  <TouchableOpacity
                    testID="mobile-menu-btn"
                    style={[
                      styles.mobileHeaderIconBtn,
                      { borderColor: colors.toggleBtnBorder, backgroundColor: colors.toggleBtnBg },
                    ]}
                    onPress={() => setNavModalOpen(true)}
                    activeOpacity={0.7}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    accessibilityRole="button"
                    accessibilityLabel="Meniu aplicație și cont"
                  >
                    <Text style={[styles.mobileHeaderMenuIcon, { color: colors.text }]}>☰</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              // Tablet / Allview / Desktop / Landscape Header
              <View
                style={[
                  styles.navBar,
                  isCompactLandscapePhone && styles.navBarCompact,
                  { backgroundColor: colors.nav, borderBottomColor: colors.navBorder },
                ]}
              >
                <View style={styles.navContentRow}>
                  <View style={[styles.segmentedControl, { backgroundColor: colors.segmentBackground }]}>
                    {TABS.map((tab) => {
                      const isActive = activeTab === tab.id;
                      return (
                        <TouchableOpacity
                          key={tab.id}
                          style={[
                            styles.segmentButton,
                            isActive && [styles.segmentButtonActive, { backgroundColor: colors.segmentActive }],
                          ]}
                          onPress={() => handleTabPress(tab.id)}
                          activeOpacity={0.8}
                        >
                          <Text
                            style={[
                              styles.segmentText,
                              { color: colors.segmentText },
                              isActive && [styles.segmentTextActive, { color: colors.segmentTextActive }],
                            ]}
                            numberOfLines={1}
                          >
                            {tab.icon} {tab.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  {/* Device profile badge */}
                  <TouchableOpacity
                    style={[
                      styles.deviceBadge,
                      { backgroundColor: colors.toggleBtnBg, borderColor: colors.toggleBtnBorder },
                      isAllview && styles.deviceBadgeAllview,
                    ]}
                    onPress={cycleDeviceProfile}
                    activeOpacity={0.7}
                    accessibilityLabel={`Profil dispozitiv: ${profileLabel}. Apasă pentru comutare profil.`}
                  >
                    <Text style={[styles.deviceBadgeText, { color: colors.text }]}>
                      {profileIcon} {profileShortLabel}
                    </Text>
                  </TouchableOpacity>

                  {/* Theme Toggle Button */}
                  <TouchableOpacity
                    style={[
                      styles.themeToggle,
                      {
                        backgroundColor: colors.toggleBtnBg,
                        borderColor: colors.toggleBtnBorder,
                      },
                    ]}
                    onPress={toggleTheme}
                    activeOpacity={0.7}
                    accessibilityLabel={isBlack ? 'Comută pe tema luminoasă' : 'Comută pe tema neagră'}
                  >
                    <Text style={styles.themeToggleIcon}>{isBlack ? '☀️' : '🌙'}</Text>
                  </TouchableOpacity>

                  {/* Admin-only Settings button */}
                  {user.role === 'admin' && (
                    <TouchableOpacity
                      style={[
                        styles.themeToggle,
                        activeTab === 'settings' && { backgroundColor: colors.segmentActive },
                        { borderColor: colors.toggleBtnBorder, backgroundColor: colors.toggleBtnBg },
                      ]}
                      onPress={() => handleTabPress('settings')}
                      activeOpacity={0.7}
                      accessibilityLabel="Admin Settings"
                    >
                      <Text style={styles.themeToggleIcon}>⚙️</Text>
                    </TouchableOpacity>
                  )}

                  {/* Logout button */}
                  <TouchableOpacity
                    style={[
                      styles.themeToggle,
                      { borderColor: colors.toggleBtnBorder, backgroundColor: colors.toggleBtnBg },
                    ]}
                    onPress={logout}
                    activeOpacity={0.7}
                    accessibilityLabel="Sign out"
                  >
                    <Text style={styles.themeToggleIcon}>🚪</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )
          )}

          {/* ── MAIN CONTENT AREA ── */}
          <View style={[styles.contentContainer, { backgroundColor: colors.background }]}>
            <View style={[styles.tabContentPane, { display: activeTab === 'rates' ? 'flex' : 'none' }]}>
              <HomeScreen />
            </View>
            <View style={[styles.tabContentPane, { display: activeTab === 'watchlist' ? 'flex' : 'none' }]}>
              <WatchlistScreen
                isActive={activeTab === 'watchlist'}
                isKioskMode={isKioskMode}
                onToggleKiosk={handleToggleKiosk}
                onOpenTriggersTab={(symbol, price) => {
                  if (symbol) {
                    setTriggerPrefill({ symbol, price, key: Date.now() });
                  }
                  handleTabPress('triggers');
                }}
              />
            </View>
            <View style={[styles.tabContentPane, { display: activeTab === 'trading' ? 'flex' : 'none' }]}>
              <TradingScreen
                isActive={activeTab === 'trading'}
                onNotificationsFired={enqueueTriggerNotifications}
                onOpenTriggersTab={() => handleTabPress('triggers')}
              />
            </View>
            <View style={[styles.tabContentPane, { display: activeTab === 'triggers' ? 'flex' : 'none' }]}>
              <TriggersScreen
                isActive={activeTab === 'triggers'}
                onNotificationsFired={enqueueTriggerNotifications}
                prefill={triggerPrefill}
              />
            </View>
            <View style={[styles.tabContentPane, { display: activeTab === 'signals' ? 'flex' : 'none' }]}>
              <GlobalSignalsScreen isActive={activeTab === 'signals'} />
            </View>
            <View style={[styles.tabContentPane, { display: activeTab === 'recession' ? 'flex' : 'none' }]}>
              <RecessionScreen />
            </View>
            {/* Admin-only: Settings / Session Management */}
            {user.role === 'admin' && activeTab === 'settings' && (
              <View style={styles.tabContentPane}>
                <SettingsScreen currentUserEmail={user.email} />
              </View>
            )}
          </View>

          {/* ── MOBILE COMPACT FLOATING PILL NAVIGATION ── */}
          {!isKioskMode && isMobilePortrait && !isBottomNavCollapsed && (
            <View
              testID="mobile-bottom-pill-dock"
              style={[
                styles.bottomPillDock,
                isCompactHeight && styles.bottomPillDockCompact,
              ]}
            >
              <View
                style={[
                  styles.bottomPill,
                  {
                    backgroundColor: colors.nav,
                    borderColor: colors.navBorder,
                  },
                ]}
              >
                {TABS.map((tab) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <TouchableOpacity
                      key={tab.id}
                      testID={`bottom-tab-${tab.id}`}
                      style={[
                        styles.bottomPillItem,
                        isActive && [styles.bottomPillItemActive, { backgroundColor: colors.segmentActive }],
                      ]}
                      onPress={() => handleTabPress(tab.id)}
                      activeOpacity={0.75}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: isActive }}
                      accessibilityLabel={tab.label}
                    >
                      <Text style={[styles.bottomPillIcon, isActive && styles.bottomPillIconActive]}>
                        {tab.icon}
                      </Text>
                      {isActive && (
                        <Text
                          style={[styles.bottomPillActiveText, { color: colors.text }]}
                          numberOfLines={1}
                        >
                          {tab.shortLabel}
                        </Text>
                      )}
                    </TouchableOpacity>
                  );
                })}

                <View style={[styles.bottomPillDivider, { backgroundColor: colors.navBorder }]} />

                <TouchableOpacity
                  testID="mobile-bottom-pill-collapse"
                  style={styles.bottomPillCollapseBtn}
                  onPress={() => handleToggleBottomCollapsed(true)}
                  activeOpacity={0.7}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  accessibilityRole="button"
                  accessibilityLabel="Restrânge meniul de jos"
                >
                  <Text style={[styles.bottomPillChevron, { color: colors.textMuted }]}>⌄</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* ── COLLAPSED BOTTOM PILL HANDLE (0px vertical layout cost) ── */}
          {!isKioskMode && isMobilePortrait && isBottomNavCollapsed && (
            <TouchableOpacity
              testID="mobile-bottom-pill-expand"
              style={[
                styles.bottomPillCollapsedHandle,
                {
                  backgroundColor: colors.nav,
                  borderColor: colors.navBorder,
                },
              ]}
              onPress={() => handleToggleBottomCollapsed(false)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Extinde meniul de jos"
            >
              <Text style={styles.bottomPillCollapsedIcon}>{activeTabIcon}</Text>
              <Text style={[styles.bottomPillCollapsedChevron, { color: colors.textMuted }]}>⌃</Text>
            </TouchableOpacity>
          )}

          {/* ── IN-APP 20s DISAPPEARING TRIGGER NOTIFICATION POPUP ── */}
          <TriggerNotificationPopup
            items={activePopups}
            onDismiss={dismissPopup}
            onPressNotification={() => handleTabPress('triggers')}
            onRearmTrigger={handlePopupRearmTrigger}
          />

          {/* ── FLOATING EXIT KIOSK BUTTON (Always visible in Kiosk Mode) ── */}
          {isKioskMode && (
            <TouchableOpacity
              testID="floating-exit-kiosk-btn"
              style={styles.floatingExitKiosk}
              onPress={() => handleToggleKiosk(false)}
              activeOpacity={0.8}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Ieșire din mod Kiosk"
            >
              <Text style={styles.floatingExitKioskText}>✕ Ieșire Kiosk</Text>
            </TouchableOpacity>
          )}

          {/* ── MOBILE QUICK SECTION NAVIGATION MODAL ── */}
          <Modal
            visible={navModalOpen}
            transparent
            animationType="fade"
            onRequestClose={() => setNavModalOpen(false)}
          >
            <View style={styles.navModalOverlay}>
              <TouchableOpacity
                style={StyleSheet.absoluteFill}
                activeOpacity={1}
                onPress={() => setNavModalOpen(false)}
                accessibilityLabel="Închide meniul"
              />
              <View
                style={[
                  styles.navModalContent,
                  {
                    backgroundColor: isBlack ? '#0F172A' : '#FFFFFF',
                    borderColor: colors.cardBorder,
                  },
                ]}
              >
                <View style={[styles.navModalHeader, { borderBottomColor: colors.cardBorder }]}>
                  <Text style={[styles.navModalTitle, { color: colors.text }]}>Secțiuni Aplicație</Text>
                  <TouchableOpacity
                    style={styles.navModalCloseBtn}
                    onPress={() => setNavModalOpen(false)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Text style={[styles.navModalCloseText, { color: colors.textMuted }]}>✕</Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.navModalItems}>
                  {TABS.map((tab) => {
                    const isActive = activeTab === tab.id;
                    return (
                      <TouchableOpacity
                        key={tab.id}
                        style={[
                          styles.navModalItem,
                          isActive && [
                            styles.navModalItemActive,
                            { backgroundColor: isBlack ? '#1E293B' : '#EFF6FF' },
                          ],
                          { borderColor: isActive ? '#3B82F6' : colors.cardBorder },
                        ]}
                        onPress={() => {
                          handleTabPress(tab.id);
                          setNavModalOpen(false);
                        }}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.navModalItemIcon}>{tab.icon}</Text>
                        <View style={styles.navModalItemTextCol}>
                          <Text
                            style={[
                              styles.navModalItemLabel,
                              { color: isActive ? '#3B82F6' : colors.text },
                            ]}
                          >
                            {tab.label}
                          </Text>
                        </View>
                        {isActive && <Text style={styles.navModalCheck}>✓</Text>}
                      </TouchableOpacity>
                    );
                  })}

                  {user.role === 'admin' && (
                    <TouchableOpacity
                      style={[
                        styles.navModalItem,
                        activeTab === 'settings' && [
                          styles.navModalItemActive,
                          { backgroundColor: isBlack ? '#1E293B' : '#EFF6FF' },
                        ],
                        { borderColor: activeTab === 'settings' ? '#3B82F6' : colors.cardBorder },
                      ]}
                      onPress={() => {
                        handleTabPress('settings');
                        setNavModalOpen(false);
                      }}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.navModalItemIcon}>⚙️</Text>
                      <View style={styles.navModalItemTextCol}>
                        <Text
                          style={[
                            styles.navModalItemLabel,
                            { color: activeTab === 'settings' ? '#3B82F6' : colors.text },
                          ]}
                        >
                          Panou Admin & Sesiuni
                        </Text>
                      </View>
                      {activeTab === 'settings' && <Text style={styles.navModalCheck}>✓</Text>}
                    </TouchableOpacity>
                  )}

                  {/* Secondary Device, Layout & Account Controls */}
                  <View style={[styles.navModalDivider, { backgroundColor: colors.cardBorder }]} />

                  <TouchableOpacity
                    testID="mobile-menu-device-profile"
                    style={[styles.navModalUtilityRow, { borderColor: colors.cardBorder }]}
                    onPress={cycleDeviceProfile}
                    activeOpacity={0.7}
                    accessibilityLabel={`Profil: ${profileLabel}. Apasă pentru a schimba.`}
                  >
                    <Text style={styles.navModalUtilityIcon}>{profileIcon}</Text>
                    <Text style={[styles.navModalUtilityLabel, { color: colors.text }]}>
                      Profil: {profileLabel}
                    </Text>
                    <Text style={[styles.navModalUtilityAction, { color: '#3B82F6' }]}>Schimbă</Text>
                  </TouchableOpacity>

                  {isMobilePortrait && (
                    <TouchableOpacity
                      testID="mobile-menu-toggle-bottom-pill"
                      style={[styles.navModalUtilityRow, { borderColor: colors.cardBorder }]}
                      onPress={() => handleToggleBottomCollapsed(!isBottomNavCollapsed)}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.navModalUtilityIcon}>{isBottomNavCollapsed ? '⌃' : '⌄'}</Text>
                      <Text style={[styles.navModalUtilityLabel, { color: colors.text }]}>
                        {isBottomNavCollapsed ? 'Afișează bara rapidă jos' : 'Ascunde bara rapidă jos'}
                      </Text>
                    </TouchableOpacity>
                  )}

                  <View style={styles.navModalAccountRow}>
                    <Text style={[styles.navModalUserEmail, { color: colors.textMuted }]} numberOfLines={1}>
                      {user.email}
                    </Text>
                    <TouchableOpacity
                      testID="mobile-menu-logout"
                      style={styles.navModalLogoutBtn}
                      onPress={() => {
                        setNavModalOpen(false);
                        logout();
                      }}
                      activeOpacity={0.75}
                      accessibilityRole="button"
                      accessibilityLabel="Sign out"
                    >
                      <Text style={styles.navModalLogoutText}>🚪 Deconectare</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            </View>
          </Modal>
        </>
      )}
    </SafeAreaView>
  );
}

export default function App() {
  useEffect(() => {
    if (typeof window !== 'undefined') {
      (window as Window & { __snotihReady?: () => void }).__snotihReady?.();
    }
  }, []);

  return (
    <AppErrorBoundary>
      <DeviceProvider>
        <ThemeProvider>
          <MainApp />
        </ThemeProvider>
      </DeviceProvider>
    </AppErrorBoundary>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  // Tablet / Desktop / Landscape Top Navbar
  navBar: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  navBarCompact: {
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  navContentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  segmentedControl: {
    flex: 1,
    flexDirection: 'row',
    borderRadius: 10,
    padding: 3,
  },
  segmentButton: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 2,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentButtonActive: {
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  segmentText: {
    fontSize: 12,
    fontWeight: '600',
  },
  segmentTextActive: {
    fontWeight: '700',
  },
  // Mobile Portrait Top Header (Compact & Decluttered)
  mobileHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderBottomWidth: 1,
    zIndex: 50,
  },
  mobileHeaderLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  mobileAppBrand: {
    fontSize: 15,
    fontWeight: '900',
    letterSpacing: 0.7,
  },
  mobileActiveBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
    flexShrink: 1,
  },
  mobileActiveBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  mobileHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginLeft: 8,
  },
  mobileHeaderIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mobileHeaderIconText: {
    fontSize: 14,
  },
  mobileHeaderMenuIcon: {
    fontSize: 15,
    fontWeight: '700',
  },
  deviceBadge: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deviceBadgeAllview: {
    borderColor: '#3B82F6',
  },
  deviceBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  themeToggle: {
    width: 34,
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeToggleIcon: {
    fontSize: 16,
  },
  contentContainer: {
    flex: 1,
    overflow: 'hidden',
  },
  tabContentPane: {
    flex: 1,
    overflow: 'hidden',
  },
  // Mobile Portrait Compact Floating Pill Navigation
  bottomPillDock: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 3,
    paddingBottom: 5,
    paddingHorizontal: 10,
    zIndex: 999,
  },
  bottomPillDockCompact: {
    paddingTop: 2,
    paddingBottom: 3,
  },
  bottomPill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 4,
    paddingVertical: 3,
    gap: 2,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 6,
  },
  bottomPillItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 15,
  },
  bottomPillItemActive: {
    paddingHorizontal: 10,
    gap: 4,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 1,
  },
  bottomPillIcon: {
    fontSize: 14,
  },
  bottomPillIconActive: {
    fontSize: 13,
  },
  bottomPillActiveText: {
    fontSize: 11,
    fontWeight: '800',
  },
  bottomPillDivider: {
    width: 1,
    height: 16,
    marginHorizontal: 2,
  },
  bottomPillCollapseBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomPillChevron: {
    fontSize: 13,
    fontWeight: '800',
    lineHeight: 15,
  },
  bottomPillCollapsedHandle: {
    position: 'absolute',
    bottom: 8,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 8,
    zIndex: 999,
  },
  bottomPillCollapsedIcon: {
    fontSize: 13,
  },
  bottomPillCollapsedChevron: {
    fontSize: 12,
    fontWeight: '800',
    lineHeight: 14,
  },
  // Floating Exit Kiosk Button
  floatingExitKiosk: {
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
  floatingExitKioskText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  // Quick Section Navigation Modal
  navModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  navModalContent: {
    width: '90%',
    maxWidth: 340,
    borderRadius: 14,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 14,
    elevation: 10,
    overflow: 'hidden',
  },
  navModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  navModalTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  navModalCloseBtn: {
    padding: 4,
  },
  navModalCloseText: {
    fontSize: 14,
    fontWeight: '700',
  },
  navModalItems: {
    padding: 10,
    gap: 6,
  },
  navModalItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    gap: 10,
  },
  navModalItemActive: {
    borderWidth: 1.5,
  },
  navModalItemIcon: {
    fontSize: 20,
  },
  navModalItemTextCol: {
    flex: 1,
  },
  navModalItemLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  navModalCheck: {
    fontSize: 14,
    fontWeight: '800',
    color: '#3B82F6',
  },
  navModalDivider: {
    height: 1,
    marginVertical: 4,
  },
  navModalUtilityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    gap: 10,
  },
  navModalUtilityIcon: {
    fontSize: 16,
  },
  navModalUtilityLabel: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
  },
  navModalUtilityAction: {
    fontSize: 11,
    fontWeight: '700',
  },
  navModalAccountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 4,
  },
  navModalUserEmail: {
    flex: 1,
    fontSize: 11,
    fontWeight: '600',
  },
  navModalLogoutBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  navModalLogoutText: {
    color: '#EF4444',
    fontSize: 12,
    fontWeight: '700',
  },
});
