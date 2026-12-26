import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text } from 'react-native';
import { TouchableOpacity, View } from '../compat/layout';
import { fetchMacroCalendar } from '../api/client';
import { CalendarEventItem, CalendarEventType, MacroCalendarResponse } from '../api/types';
import { useTheme } from '../theme/ThemeContext';

type CalendarFilter = 'all' | 'central_bank' | 'macro' | 'dividend' | 'earnings';

interface MacroCalendarPanelProps {
  symbols?: string[];
  daysAhead?: number;
  isActive?: boolean;
  defaultExpanded?: boolean;
}

const FILTERS: Array<{ id: CalendarFilter; label: string }> = [
  { id: 'all', label: 'Toate' },
  { id: 'central_bank', label: 'Bănci' },
  { id: 'macro', label: 'CPI/NFP' },
  { id: 'dividend', label: 'Dividende' },
  { id: 'earnings', label: 'Earnings' },
];

function formatDaysShort(days: number): string {
  if (days <= 0) return 'azi';
  if (days === 1) return '1z';
  return `${days}z`;
}

function formatDaysLong(days: number): string {
  if (days <= 0) return 'Azi';
  if (days === 1) return 'Mâine';
  return `În ${days} zile`;
}

function getUrgencyColor(days: number): string {
  if (days <= 2) return '#EF4444';
  if (days <= 7) return '#F59E0B';
  return '#3B82F6';
}

function getEventIcon(type: CalendarEventType): string {
  switch (type) {
    case 'dividend':
      return '💰';
    case 'earnings':
      return '📊';
    case 'central_bank':
      return '🏦';
    case 'cpi':
      return '📈';
    case 'nfp':
      return '💼';
    default:
      return '📅';
  }
}

export default function MacroCalendarPanel({
  symbols,
  daysAhead = 45,
  isActive = true,
  defaultExpanded = false,
}: MacroCalendarPanelProps) {
  const { colors, isBlack } = useTheme();
  const [data, setData] = useState<MacroCalendarResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [filter, setFilter] = useState<CalendarFilter>('all');

  const symbolsKey = (symbols || []).join(',');

  const loadCalendar = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const resp = await fetchMacroCalendar(symbols, daysAhead);
      setData(resp);
    } catch (err: any) {
      setError(err?.message || 'Nu s-a putut încărca calendarul.');
    } finally {
      setIsLoading(false);
    }
  }, [symbolsKey, daysAhead]);

  useEffect(() => {
    if (!isActive) return;
    loadCalendar();
  }, [isActive, loadCalendar]);

  const filteredEvents = useMemo<CalendarEventItem[]>(() => {
    if (!data?.events) return [];
    return data.events.filter((ev) => {
      if (filter === 'all') return true;
      if (filter === 'macro') return ev.type === 'cpi' || ev.type === 'nfp';
      return ev.type === filter;
    });
  }, [data, filter]);

  const visibleEvents = expanded ? filteredEvents.slice(0, 16) : filteredEvents.slice(0, 4);

  const cardBg = colors.card ?? colors.nav;
  const borderColor = colors.navBorder;
  const subTextColor = colors.textMuted ?? colors.subText ?? '#94A3B8';

  return (
    <View style={[styles.container, { backgroundColor: cardBg, borderColor }]}>
      <View style={styles.headerRow}>
        <TouchableOpacity
          style={styles.headerTitleBtn}
          onPress={() => setExpanded((prev) => !prev)}
          activeOpacity={0.7}
        >
          <Text style={[styles.title, { color: colors.text }]}>
            📅 Calendar Macro & Evenimente
          </Text>
          <Text style={[styles.chevron, { color: subTextColor }]}>
            {expanded ? '▲' : '▼'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.refreshBtn, { backgroundColor: isBlack ? '#1E293B' : '#E2E8F0' }]}
          onPress={loadCalendar}
          disabled={isLoading}
          activeOpacity={0.7}
        >
          {isLoading ? (
            <ActivityIndicator size="small" color="#3B82F6" />
          ) : (
            <Text style={[styles.refreshText, { color: colors.text }]}>↻</Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Countdown pills: CPI, NFP, BNR, ECB, Fed */}
      {data?.countdowns && data.countdowns.length > 0 && (
        <View style={styles.countdownRow}>
          {data.countdowns.map((item) => {
            const badgeColor = getUrgencyColor(item.daysUntil);
            return (
              <View
                key={item.key}
                style={[
                  styles.countdownPill,
                  {
                    backgroundColor: isBlack ? '#0F172A' : '#F8FAFC',
                    borderColor: `${badgeColor}66`,
                  },
                ]}
              >
                <Text style={[styles.countdownLabel, { color: subTextColor }]}>
                  {item.label}
                </Text>
                <Text style={[styles.countdownValue, { color: badgeColor }]}>
                  {formatDaysShort(item.daysUntil)}
                </Text>
                <Text style={[styles.countdownDate, { color: subTextColor }]}>
                  {item.date.slice(5)}
                </Text>
              </View>
            );
          })}
        </View>
      )}

      {error ? (
        <Text style={styles.errorText}>⚠️ {error}</Text>
      ) : null}

      {/* Filter chips when expanded */}
      {expanded && (
        <View style={styles.filterRow}>
          {FILTERS.map((f) => {
            const active = filter === f.id;
            return (
              <TouchableOpacity
                key={f.id}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active
                      ? '#3B82F6'
                      : isBlack
                      ? '#1E293B'
                      : '#F1F5F9',
                    borderColor: active ? '#3B82F6' : borderColor,
                  },
                ]}
                onPress={() => setFilter(f.id)}
                activeOpacity={0.7}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    { color: active ? '#FFFFFF' : subTextColor },
                  ]}
                >
                  {f.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {/* Upcoming events list */}
      {isLoading && !data ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="small" color="#3B82F6" />
          <Text style={[styles.loadingText, { color: subTextColor }]}>Se încarcă evenimentele…</Text>
        </View>
      ) : visibleEvents.length === 0 ? (
        <Text style={[styles.emptyText, { color: subTextColor }]}>
          Niciun eveniment pentru filtrul selectat.
        </Text>
      ) : (
        <View style={styles.eventsList}>
          {visibleEvents.map((ev) => {
            const urgencyColor = getUrgencyColor(ev.daysUntil);
            return (
              <View
                key={ev.id}
                style={[
                  styles.eventRow,
                  { borderTopColor: borderColor },
                ]}
              >
                <Text style={styles.eventIcon}>{getEventIcon(ev.type)}</Text>
                <View style={styles.eventContent}>
                  <Text style={[styles.eventTitle, { color: colors.text }]} numberOfLines={1}>
                    {ev.title}
                  </Text>
                  <Text style={[styles.eventMeta, { color: subTextColor }]} numberOfLines={1}>
                    {ev.date}
                    {ev.timeRo ? ` • ${ev.timeRo}` : ''}
                    {ev.detail ? ` • ${ev.detail}` : ''}
                  </Text>
                </View>
                <View style={[styles.daysBadge, { backgroundColor: `${urgencyColor}22` }]}>
                  <Text style={[styles.daysBadgeText, { color: urgencyColor }]}>
                    {formatDaysLong(ev.daysUntil)}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      )}

      {!expanded && filteredEvents.length > 4 && (
        <TouchableOpacity
          style={styles.expandHintBtn}
          onPress={() => setExpanded(true)}
          activeOpacity={0.7}
        >
          <Text style={styles.expandHintText}>
            Vezi toate cele {filteredEvents.length} evenimente ▼
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    marginBottom: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  headerTitleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 6,
  },
  title: {
    fontSize: 13,
    fontWeight: '700',
  },
  chevron: {
    fontSize: 10,
    fontWeight: '700',
  },
  refreshBtn: {
    width: 28,
    height: 28,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshText: {
    fontSize: 14,
    fontWeight: '700',
  },
  countdownRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  countdownPill: {
    minWidth: 56,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  countdownLabel: {
    fontSize: 9,
    fontWeight: '700',
  },
  countdownValue: {
    fontSize: 13,
    fontWeight: '800',
  },
  countdownDate: {
    fontSize: 9,
  },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  filterChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 10,
    fontWeight: '700',
  },
  eventsList: {
    marginTop: 2,
  },
  eventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 7,
    borderTopWidth: 1,
    gap: 8,
  },
  eventIcon: {
    fontSize: 14,
  },
  eventContent: {
    flex: 1,
  },
  eventTitle: {
    fontSize: 12,
    fontWeight: '700',
  },
  eventMeta: {
    fontSize: 10,
    marginTop: 1,
  },
  daysBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  daysBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  loadingWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  loadingText: {
    fontSize: 11,
  },
  emptyText: {
    fontSize: 11,
    paddingVertical: 6,
  },
  errorText: {
    fontSize: 11,
    color: '#EF4444',
    marginBottom: 6,
  },
  expandHintBtn: {
    marginTop: 6,
    alignItems: 'center',
  },
  expandHintText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#3B82F6',
  },
});
