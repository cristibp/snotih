import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text } from 'react-native';
import { TouchableOpacity, View } from '../compat/layout';
import { fetchSystemHealth } from '../api/client';
import {
  DataSourceHealth,
  DataSourceStatus,
  SchedulerHealth,
  SchedulerStatus,
  SystemHealthResponse,
} from '../api/types';
import { useTheme } from '../theme/ThemeContext';

function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}z ${hours % 24}h`;
}

function formatTimeRo(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  try {
    return new Intl.DateTimeFormat('ro-RO', {
      timeZone: 'Europe/Bucharest',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return iso.slice(5, 16).replace('T', ' ');
  }
}

function formatRelative(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const diffSec = Math.round((ms - nowMs) / 1000);
  const abs = Math.abs(diffSec);
  const dur = formatDuration(abs);
  return diffSec >= 0 ? `în ${dur}` : `acum ${dur}`;
}

function getSourceStatusColor(status: DataSourceStatus): string {
  switch (status) {
    case 'ok':
      return '#10B981';
    case 'degraded':
      return '#F59E0B';
    case 'error':
      return '#EF4444';
    case 'unconfigured':
      return '#94A3B8';
    case 'unknown':
    default:
      return '#64748B';
  }
}

function getSourceStatusLabel(status: DataSourceStatus): string {
  switch (status) {
    case 'ok':
      return 'OK';
    case 'degraded':
      return 'DEGRADAT';
    case 'error':
      return 'EROARE';
    case 'unconfigured':
      return 'NECONFIG';
    case 'unknown':
    default:
      return 'ASTEPT';
  }
}

function getSchedulerStatusColor(status: SchedulerStatus): string {
  switch (status) {
    case 'ok':
      return '#10B981';
    case 'running':
      return '#3B82F6';
    case 'error':
      return '#EF4444';
    case 'idle':
    default:
      return '#64748B';
  }
}

export default function SystemHealthPanel() {
  const { colors, isBlack } = useTheme();
  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const loadHealth = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchSystemHealth();
      setHealth(data);
      setNowMs(Date.now());
    } catch (err: any) {
      setError(err?.message || 'Nu s-a putut încărca starea surselor.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadHealth();
    const refreshId = setInterval(loadHealth, 30000);
    return () => clearInterval(refreshId);
  }, [loadHealth]);

  const cardBg = colors.nav;
  const subBg = colors.segmentBackground;
  const borderColor = colors.navBorder;
  const subTextColor = colors.subText ?? colors.textMuted ?? '#94A3B8';

  const renderScheduler = (sch: SchedulerHealth) => {
    const color = getSchedulerStatusColor(sch.status);
    return (
      <View
        key={sch.id}
        style={[styles.rowCard, { backgroundColor: subBg, borderColor }]}
      >
        <View style={styles.rowTop}>
          <View style={styles.rowTitleWrap}>
            <View style={[styles.statusDot, { backgroundColor: color }]} />
            <Text style={[styles.rowTitle, { color: colors.text }]} numberOfLines={1}>
              {sch.name}
            </Text>
          </View>
          <View style={[styles.pill, { backgroundColor: `${color}22` }]}>
            <Text style={[styles.pillText, { color }]}>{sch.scheduleLabel}</Text>
          </View>
        </View>

        <View style={styles.metaGrid}>
          <Text style={[styles.metaItem, { color: subTextColor }]}>
            Ultima rulare: {sch.lastRunAt ? `${formatTimeRo(sch.lastRunAt)} (${formatRelative(sch.lastRunAt, nowMs)})` : 'niciodată'}
          </Text>
          <Text style={[styles.metaItem, { color: subTextColor }]}>
            Următoarea: {sch.nextRunAt ? `${formatTimeRo(sch.nextRunAt)} (${formatRelative(sch.nextRunAt, nowMs)})` : '—'}
          </Text>
        </View>

        {sch.lastResult ? (
          <Text style={[styles.detailText, { color: colors.text }]} numberOfLines={2}>
            {sch.lastResult}
            {sch.lastDurationMs !== null ? ` • ${sch.lastDurationMs} ms` : ''}
          </Text>
        ) : null}

        {sch.lastError ? (
          <Text style={styles.errorDetail} numberOfLines={2}>
            ⚠️ {sch.lastError}
          </Text>
        ) : null}
      </View>
    );
  };

  const renderSource = (src: DataSourceHealth) => {
    const color = getSourceStatusColor(src.status);
    const cacheText =
      src.cacheAgeSeconds !== null
        ? `Cache: ${formatDuration(src.cacheAgeSeconds)}${src.cacheTtlSeconds ? ` / ${formatDuration(src.cacheTtlSeconds)}` : ''}`
        : 'Cache: —';

    return (
      <View
        key={src.id}
        style={[styles.rowCard, { backgroundColor: subBg, borderColor }]}
      >
        <View style={styles.rowTop}>
          <View style={styles.rowTitleWrap}>
            <View style={[styles.statusDot, { backgroundColor: color }]} />
            <Text style={[styles.rowTitle, { color: colors.text }]} numberOfLines={1}>
              {src.name}
            </Text>
          </View>
          <View style={[styles.pill, { backgroundColor: `${color}22` }]}>
            <Text style={[styles.pillText, { color }]}>
              {getSourceStatusLabel(src.status)}
            </Text>
          </View>
        </View>

        <View style={styles.metaGrid}>
          <Text style={[styles.metaItem, { color: subTextColor }]}>{cacheText}</Text>
          <Text style={[styles.metaItem, { color: subTextColor }]}>
            OK: {src.hitCount} • Err: {src.errorCount}
            {src.lastLatencyMs !== null ? ` • ${src.lastLatencyMs}ms` : ''}
          </Text>
        </View>

        {src.lastSuccessAt ? (
          <Text style={[styles.metaItem, { color: subTextColor }]}>
            Ultimul succes: {formatTimeRo(src.lastSuccessAt)} ({formatRelative(src.lastSuccessAt, nowMs)})
          </Text>
        ) : null}

        {src.lastError ? (
          <Text style={styles.errorDetail} numberOfLines={2}>
            ⚠️ {src.lastError}
          </Text>
        ) : null}
      </View>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: cardBg, borderColor }]}>
      <View style={styles.header}>
        <View style={styles.headerTextWrap}>
          <Text style={[styles.title, { color: colors.text }]}>
            🩺 Sănătate Surse Date & Scheduler-e
          </Text>
          <Text style={[styles.subtitle, { color: subTextColor }]}>
            {health
              ? `Uptime: ${formatDuration(health.uptimeSeconds)} • Server: ${formatTimeRo(health.serverTime)}`
              : 'Monitorizare runtime API-uri & cron'}
          </Text>
        </View>
        <TouchableOpacity
          style={[styles.refreshBtn, { backgroundColor: isBlack ? '#1E293B' : '#E2E8F0' }]}
          onPress={loadHealth}
          disabled={loading}
          activeOpacity={0.7}
        >
          {loading ? (
            <ActivityIndicator size="small" color="#3B82F6" />
          ) : (
            <Text style={[styles.refreshBtnText, { color: colors.text }]}>↻</Text>
          )}
        </TouchableOpacity>
      </View>

      {error ? <Text style={styles.errorBanner}>⚠️ {error}</Text> : null}

      {health ? (
        <View style={styles.sections}>
          <Text style={[styles.sectionLabel, { color: subTextColor }]}>
            SCHEDULER-E AUTOMATE
          </Text>
          <View style={styles.list}>
            {health.schedulers.map(renderScheduler)}
          </View>

          <Text style={[styles.sectionLabel, { color: subTextColor, marginTop: 10 }]}>
            SURSE DE DATE ({health.sources.length})
          </Text>
          <View style={styles.list}>
            {health.sources.map(renderSource)}
          </View>
        </View>
      ) : loading ? (
        <ActivityIndicator style={{ marginVertical: 12 }} color="#3B82F6" />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginHorizontal: 12,
    marginTop: 10,
    marginBottom: 6,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
    gap: 8,
  },
  headerTextWrap: {
    flex: 1,
  },
  title: {
    fontSize: 13,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 10,
    marginTop: 2,
  },
  refreshBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
  errorBanner: {
    fontSize: 11,
    color: '#EF4444',
    marginBottom: 8,
  },
  sections: {
    gap: 4,
  },
  sectionLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4,
    marginBottom: 4,
  },
  list: {
    gap: 6,
  },
  rowCard: {
    padding: 9,
    borderRadius: 8,
    borderWidth: 1,
    gap: 3,
  },
  rowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
  },
  rowTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 6,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  rowTitle: {
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
  },
  pill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  pillText: {
    fontSize: 9,
    fontWeight: '800',
  },
  metaGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  metaItem: {
    fontSize: 10,
  },
  detailText: {
    fontSize: 10,
    fontWeight: '600',
  },
  errorDetail: {
    fontSize: 10,
    color: '#EF4444',
  },
});
