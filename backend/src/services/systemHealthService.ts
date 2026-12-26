import {
  DataSourceHealth,
  DataSourceId,
  DataSourceStatus,
  SchedulerHealth,
  SchedulerId,
  SchedulerStatus,
  SystemHealthResponse,
} from '../types';
import { getBucharestDateTime } from './intradayService';

interface MutableSourceState {
  id: DataSourceId;
  name: string;
  description: string;
  status: DataSourceStatus;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  lastCacheAt: string | null;
  cacheTtlSeconds: number | null;
  lastLatencyMs: number | null;
  hitCount: number;
  errorCount: number;
}

interface MutableSchedulerState {
  id: SchedulerId;
  name: string;
  scheduleLabel: string;
  status: SchedulerStatus;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastDurationMs: number | null;
  lastResult: string | null;
  lastError: string | null;
  runCount: number;
  errorCount: number;
  runningStartedAt: number | null;
}

const SOURCE_DEFAULTS: Array<Pick<MutableSourceState, 'id' | 'name' | 'description' | 'cacheTtlSeconds'>> = [
  { id: 'yahoo', name: 'Yahoo Finance', description: 'Cotații, istoric OHLC, RSI, dividende & earnings', cacheTtlSeconds: 60 },
  { id: 'itick', name: 'iTick API', description: 'Proxy-uri indici EU (Euro Stoxx 50, DAX)', cacheTtlSeconds: 45 },
  { id: 'bnr', name: 'BNR XML', description: 'Curs oficial EUR/RON și arhivă zilnică', cacheTtlSeconds: 86400 },
  { id: 'fred', name: 'FRED CSV', description: 'Curba randamentelor (T10Y2Y, T10Y3M) & fallback macro', cacheTtlSeconds: 21600 },
  { id: 'bis', name: 'BIS Bulk ZIP', description: 'Dobânzi de politică monetară & CPI (8 bănci centrale)', cacheTtlSeconds: 21600 },
  { id: 'sec_edgar', name: 'SEC EDGAR', description: 'Date financiare XBRL pentru Composite Score', cacheTtlSeconds: 21600 },
  { id: 'github', name: 'GitHub Sync', description: 'Stocare watchlist-uri și triggere (favorites repo)', cacheTtlSeconds: 60 },
];

const SCHEDULER_DEFAULTS: Array<Pick<MutableSchedulerState, 'id' | 'name' | 'scheduleLabel'>> = [
  { id: 'triggers_check', name: 'Verificare Triggere Preț/RSI', scheduleLabel: 'La fiecare 10 min' },
  { id: 'global_signals_brief', name: 'Brief Matinal Piețe Globale', scheduleLabel: 'Zilnic 08:00 RO' },
  { id: 'bnr_daily_fetch', name: 'Actualizare Curs BNR', scheduleLabel: 'Zile lucrătoare 13:00 RO' },
];

const sourcesMap = new Map<DataSourceId, MutableSourceState>();
const schedulersMap = new Map<SchedulerId, MutableSchedulerState>();
const processStartedAt = Date.now();

function initMaps(): void {
  sourcesMap.clear();
  for (const def of SOURCE_DEFAULTS) {
    sourcesMap.set(def.id, {
      ...def,
      status: 'unknown',
      lastSuccessAt: null,
      lastErrorAt: null,
      lastError: null,
      lastCacheAt: null,
      lastLatencyMs: null,
      hitCount: 0,
      errorCount: 0,
    });
  }

  schedulersMap.clear();
  for (const def of SCHEDULER_DEFAULTS) {
    schedulersMap.set(def.id, {
      ...def,
      status: 'idle',
      lastRunAt: null,
      nextRunAt: null,
      lastDurationMs: null,
      lastResult: null,
      lastError: null,
      runCount: 0,
      errorCount: 0,
      runningStartedAt: null,
    });
  }
}

initMaps();

export function resetSystemHealth(): void {
  initMaps();
}

function getOrCreateSource(id: DataSourceId): MutableSourceState {
  const existing = sourcesMap.get(id);
  if (existing) return existing;
  const fallback: MutableSourceState = {
    id,
    name: id,
    description: '',
    status: 'unknown',
    lastSuccessAt: null,
    lastErrorAt: null,
    lastError: null,
    lastCacheAt: null,
    cacheTtlSeconds: null,
    lastLatencyMs: null,
    hitCount: 0,
    errorCount: 0,
  };
  sourcesMap.set(id, fallback);
  return fallback;
}

function getOrCreateScheduler(id: SchedulerId): MutableSchedulerState {
  const existing = schedulersMap.get(id);
  if (existing) return existing;
  const fallback: MutableSchedulerState = {
    id,
    name: id,
    scheduleLabel: '',
    status: 'idle',
    lastRunAt: null,
    nextRunAt: null,
    lastDurationMs: null,
    lastResult: null,
    lastError: null,
    runCount: 0,
    errorCount: 0,
    runningStartedAt: null,
  };
  schedulersMap.set(id, fallback);
  return fallback;
}

function formatErrorMessage(err: unknown): string {
  if (!err) return 'Eroare necunoscută';
  if (typeof err === 'string') return err.slice(0, 240);
  if (err instanceof Error) return (err.message || err.name).slice(0, 240);
  const maybeMsg = (err as any)?.message;
  if (typeof maybeMsg === 'string') return maybeMsg.slice(0, 240);
  return String(err).slice(0, 240);
}

export function recordSourceSuccess(
  id: DataSourceId,
  options?: {
    cacheAt?: string | number | null;
    cacheTtlMs?: number;
    latencyMs?: number;
  }
): void {
  const state = getOrCreateSource(id);
  const nowIso = new Date().toISOString();
  state.status = 'ok';
  state.lastSuccessAt = nowIso;
  state.hitCount += 1;

  if (options?.cacheAt !== undefined && options.cacheAt !== null) {
    state.lastCacheAt =
      typeof options.cacheAt === 'number'
        ? new Date(options.cacheAt).toISOString()
        : options.cacheAt;
  } else {
    state.lastCacheAt = nowIso;
  }

  if (typeof options?.cacheTtlMs === 'number' && options.cacheTtlMs > 0) {
    state.cacheTtlSeconds = Math.round(options.cacheTtlMs / 1000);
  }

  if (typeof options?.latencyMs === 'number' && Number.isFinite(options.latencyMs)) {
    state.lastLatencyMs = Math.max(0, Math.round(options.latencyMs));
  }
}

export function recordSourceCache(
  id: DataSourceId,
  cacheAt: string | number,
  cacheTtlMs?: number
): void {
  const state = getOrCreateSource(id);
  state.lastCacheAt =
    typeof cacheAt === 'number' ? new Date(cacheAt).toISOString() : cacheAt;
  if (typeof cacheTtlMs === 'number' && cacheTtlMs > 0) {
    state.cacheTtlSeconds = Math.round(cacheTtlMs / 1000);
  }
  if (state.status === 'unknown') {
    state.status = 'ok';
  }
}

export function recordSourceError(
  id: DataSourceId,
  err: unknown,
  options?: { degraded?: boolean }
): void {
  const state = getOrCreateSource(id);
  state.lastErrorAt = new Date().toISOString();
  state.lastError = formatErrorMessage(err);
  state.errorCount += 1;
  state.status = options?.degraded ? 'degraded' : 'error';
}

export function recordSourceUnconfigured(id: DataSourceId, reason?: string): void {
  const state = getOrCreateSource(id);
  if (state.status === 'unknown' || state.status === 'unconfigured') {
    state.status = 'unconfigured';
    if (reason) state.lastError = reason.slice(0, 240);
  }
}

export function recordSchedulerNextRun(id: SchedulerId, nextRunAt: string | null): void {
  const state = getOrCreateScheduler(id);
  state.nextRunAt = nextRunAt;
}

export function recordSchedulerStart(id: SchedulerId): void {
  const state = getOrCreateScheduler(id);
  state.status = 'running';
  state.runningStartedAt = Date.now();
}

export function recordSchedulerSuccess(
  id: SchedulerId,
  options?: { nextRunAt?: string | null; durationMs?: number; result?: string }
): void {
  const state = getOrCreateScheduler(id);
  const nowMs = Date.now();
  state.status = 'ok';
  state.lastRunAt = new Date(nowMs).toISOString();
  state.runCount += 1;
  state.lastError = null;
  if (options?.durationMs !== undefined) {
    state.lastDurationMs = Math.max(0, Math.round(options.durationMs));
  } else if (state.runningStartedAt !== null) {
    state.lastDurationMs = Math.max(0, nowMs - state.runningStartedAt);
  }
  state.runningStartedAt = null;
  if (options?.nextRunAt !== undefined) {
    state.nextRunAt = options.nextRunAt;
  }
  if (options?.result !== undefined) {
    state.lastResult = options.result.slice(0, 200);
  }
}

export function recordSchedulerError(
  id: SchedulerId,
  err: unknown,
  options?: { nextRunAt?: string | null; durationMs?: number }
): void {
  const state = getOrCreateScheduler(id);
  const nowMs = Date.now();
  state.status = 'error';
  state.lastRunAt = new Date(nowMs).toISOString();
  state.runCount += 1;
  state.errorCount += 1;
  state.lastError = formatErrorMessage(err);
  if (options?.durationMs !== undefined) {
    state.lastDurationMs = Math.max(0, Math.round(options.durationMs));
  } else if (state.runningStartedAt !== null) {
    state.lastDurationMs = Math.max(0, nowMs - state.runningStartedAt);
  }
  state.runningStartedAt = null;
  if (options?.nextRunAt !== undefined) {
    state.nextRunAt = options.nextRunAt;
  }
}

/**
 * Computes the next occurrence (ISO timestamp) of a Bucharest local hour:minute.
 * Uses Europe/Bucharest timezone via Intl/getBucharestDateTime.
 */
export function getNextBucharestRunIso(
  targetHour: number,
  targetMinute: number,
  options?: { weekdaysOnly?: boolean; now?: Date }
): string {
  const base = options?.now ? new Date(options.now.getTime()) : new Date();
  const weekdaysOnly = options?.weekdaysOnly ?? false;

  // Step forward minute-aligned by checking candidate days (today through +5 days)
  for (let dayOffset = 0; dayOffset <= 5; dayOffset++) {
    const refDate = new Date(base.getTime() + dayOffset * 24 * 60 * 60 * 1000);
    const dt = getBucharestDateTime(refDate);
    const [year, month, day] = dt.dateStr.split('-').map(Number);

    // Determine Bucharest UTC offset for that date by comparing formatted time to UTC
    const roughUtcMs = Date.UTC(year, month - 1, day, targetHour, targetMinute, 0);
    const roughDt = getBucharestDateTime(new Date(roughUtcMs));
    const diffHours = roughDt.hour - targetHour;
    const adjustedOffsetHours =
      diffHours < -12 ? diffHours + 24 : diffHours > 12 ? diffHours - 24 : diffHours;
    const candidateMs = roughUtcMs - adjustedOffsetHours * 60 * 60 * 1000;
    const candidateDate = new Date(candidateMs);

    if (candidateMs <= base.getTime()) {
      continue;
    }

    if (weekdaysOnly) {
      const candidateBucharest = getBucharestDateTime(candidateDate);
      const dayOfWeek = new Date(`${candidateBucharest.dateStr}T12:00:00Z`).getUTCDay();
      if (dayOfWeek === 0 || dayOfWeek === 6) {
        continue;
      }
    }

    return candidateDate.toISOString();
  }

  return new Date(base.getTime() + 24 * 60 * 60 * 1000).toISOString();
}

export function getSystemHealthSnapshot(nowMs: number = Date.now()): SystemHealthResponse {
  // Reflect runtime config status for optional external keys if never called
  if (!process.env.ITICK_API_TOKEN?.trim()) {
    recordSourceUnconfigured('itick', 'ITICK_API_TOKEN neconfigurat (fallback Yahoo)');
  }
  if (!(process.env.GITHUB_TRIGGERS_TOKEN || process.env.GITHUB_FAVORITES_TOKEN)?.trim()) {
    recordSourceUnconfigured('github', 'Token GitHub neconfigurat (fallback local JSON)');
  }

  // Ensure nextRunAt is populated for wall-clock schedulers
  const briefState = schedulersMap.get('global_signals_brief');
  if (briefState && !briefState.nextRunAt) {
    briefState.nextRunAt = getNextBucharestRunIso(8, 0, { weekdaysOnly: false, now: new Date(nowMs) });
  }
  const bnrState = schedulersMap.get('bnr_daily_fetch');
  if (bnrState && !bnrState.nextRunAt) {
    bnrState.nextRunAt = getNextBucharestRunIso(13, 0, { weekdaysOnly: true, now: new Date(nowMs) });
  }

  const sources: DataSourceHealth[] = Array.from(sourcesMap.values()).map((s) => {
    let cacheAgeSeconds: number | null = null;
    if (s.lastCacheAt) {
      const cachedMs = Date.parse(s.lastCacheAt);
      if (Number.isFinite(cachedMs)) {
        cacheAgeSeconds = Math.max(0, Math.round((nowMs - cachedMs) / 1000));
      }
    }

    return {
      id: s.id,
      name: s.name,
      description: s.description,
      status: s.status,
      lastSuccessAt: s.lastSuccessAt,
      lastErrorAt: s.lastErrorAt,
      lastError: s.lastError,
      lastCacheAt: s.lastCacheAt,
      cacheAgeSeconds,
      cacheTtlSeconds: s.cacheTtlSeconds,
      lastLatencyMs: s.lastLatencyMs,
      hitCount: s.hitCount,
      errorCount: s.errorCount,
    };
  });

  const schedulers: SchedulerHealth[] = Array.from(schedulersMap.values()).map((sch) => ({
    id: sch.id,
    name: sch.name,
    scheduleLabel: sch.scheduleLabel,
    status: sch.status,
    lastRunAt: sch.lastRunAt,
    nextRunAt: sch.nextRunAt,
    lastDurationMs: sch.lastDurationMs,
    lastResult: sch.lastResult,
    lastError: sch.lastError,
    runCount: sch.runCount,
    errorCount: sch.errorCount,
  }));

  return {
    serverTime: new Date(nowMs).toISOString(),
    uptimeSeconds: Math.max(0, Math.round((nowMs - processStartedAt) / 1000)),
    sources,
    schedulers,
  };
}
