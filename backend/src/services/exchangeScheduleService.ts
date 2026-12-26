import { ExchangeRegion, ExchangeScheduleInfo } from '../types';

export interface TradingWindow {
  startMinutes: number;
  endMinutes: number;
}

export type ScheduleMode = 'sessions' | 'forex_24_5' | 'futures_globex' | 'always_open';

export interface ExchangeDefinition {
  code: string;
  name: string;
  region: ExchangeRegion;
  timezone: string;
  mode: ScheduleMode;
  sessions: TradingWindow[];
  scheduleLabel: string;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const dtfCache = new Map<string, Intl.DateTimeFormat>();
const scheduleStatusCache = new Map<string, ExchangeScheduleInfo>();
const exchangeTradingPeriodCache = new Map<string, { start: number; end: number }>();

const MAX_STATUS_CACHE_ENTRIES = 500;
const MAX_PERIOD_CACHE_ENTRIES = 200;

export function resetExchangeScheduleCacheForTests(): void {
  scheduleStatusCache.clear();
  exchangeTradingPeriodCache.clear();
}

export function getExchangeScheduleCacheStats(): {
  statusCacheSize: number;
  tradingPeriodCacheSize: number;
} {
  return {
    statusCacheSize: scheduleStatusCache.size,
    tradingPeriodCacheSize: exchangeTradingPeriodCache.size,
  };
}

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = dtfCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    dtfCache.set(timeZone, fmt);
  }
  return fmt;
}

interface LocalDateTimeParts {
  year: number;
  month: number;
  day: number;
  weekday: number; // 0=Sun .. 6=Sat
  hour: number;
  minute: number;
  minutesOfDay: number;
  timeStr: string;
}

function getLocalDateTimeParts(nowMs: number, timeZone: string): LocalDateTimeParts {
  const parts = getFormatter(timeZone).formatToParts(new Date(nowMs));
  const lookup: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      lookup[p.type] = p.value;
    }
  }
  const year = Number(lookup.year);
  const month = Number(lookup.month);
  const day = Number(lookup.day);
  const hour = Number(lookup.hour) % 24;
  const minute = Number(lookup.minute);
  const weekday = WEEKDAY_MAP[lookup.weekday] ?? new Date(nowMs).getUTCDay();
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');

  return {
    year,
    month,
    day,
    weekday,
    hour,
    minute,
    minutesOfDay: hour * 60 + minute,
    timeStr: `${hh}:${mm}`,
  };
}

/**
 * Converts a wall-clock date+minutes in `sourceTimeZone` to a UTC epoch timestamp (ms).
 */
function zonedTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  minutesOfDay: number,
  sourceTimeZone: string
): number {
  const hour = Math.floor(minutesOfDay / 60);
  const minute = minutesOfDay % 60;
  const targetNaiveUtc = Date.UTC(year, month - 1, day, hour, minute, 0);

  let utcGuess = targetNaiveUtc;
  for (let i = 0; i < 2; i++) {
    const actual = getLocalDateTimeParts(utcGuess, sourceTimeZone);
    const actualNaiveUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      0
    );
    const diff = actualNaiveUtc - targetNaiveUtc;
    if (diff === 0) break;
    utcGuess -= diff;
  }

  return utcGuess;
}

/**
 * Converts a wall-clock date+minutes in `sourceTimeZone` to a `HH:MM` string in `Europe/Bucharest`.
 */
function formatWindowTimeInBucharest(
  year: number,
  month: number,
  day: number,
  minutesOfDay: number,
  sourceTimeZone: string
): string {
  const utcGuess = zonedTimeToUtcMs(year, month, day, minutesOfDay, sourceTimeZone);
  return getLocalDateTimeParts(utcGuess, 'Europe/Bucharest').timeStr;
}

/**
 * Formats a positive millisecond duration into a concise Romanian countdown label
 * (e.g. "2 zile 5 ore", "5 ore 20 min", "45 min").
 */
export function formatNextOpenCountdownRo(msRemaining: number): string {
  const totalMinutes = Math.max(1, Math.ceil(msRemaining / 60_000));
  const days = Math.floor(totalMinutes / (24 * 60));
  const remainingAfterDays = totalMinutes % (24 * 60);
  const hours = Math.floor(remainingAfterDays / 60);
  const minutes = remainingAfterDays % 60;

  if (days >= 1) {
    const dayWord = days === 1 ? 'zi' : 'zile';
    if (hours > 0) {
      const hourWord = hours === 1 ? 'oră' : 'ore';
      return `${days} ${dayWord} ${hours} ${hourWord}`;
    }
    return `${days} ${dayWord}`;
  }

  if (hours >= 1) {
    const hourWord = hours === 1 ? 'oră' : 'ore';
    if (minutes > 0) {
      return `${hours} ${hourWord} ${minutes} min`;
    }
    return `${hours} ${hourWord}`;
  }

  return `${minutes} min`;
}

function getNextOpenUtcMs(
  def: ExchangeDefinition,
  nowMs: number,
  local: LocalDateTimeParts,
  skipToday: boolean
): number | null {
  if (def.mode === 'always_open') {
    return null;
  }

  if (def.mode === 'forex_24_5') {
    for (let dayOffset = 0; dayOffset <= 8; dayOffset++) {
      const cal = new Date(Date.UTC(local.year, local.month - 1, local.day + dayOffset));
      if (cal.getUTCDay() !== 0) continue; // Sunday
      const candidate = zonedTimeToUtcMs(
        cal.getUTCFullYear(),
        cal.getUTCMonth() + 1,
        cal.getUTCDate(),
        17 * 60,
        def.timezone
      );
      if (candidate > nowMs) return candidate;
    }
    return null;
  }

  if (def.mode === 'futures_globex') {
    // Check daily maintenance reopen (Mon–Thu 18:00 ET) or Sunday 18:00 ET reopen.
    for (let dayOffset = 0; dayOffset <= 8; dayOffset++) {
      const cal = new Date(Date.UTC(local.year, local.month - 1, local.day + dayOffset));
      const weekday = cal.getUTCDay();
      if (weekday === 5 || weekday === 6) continue; // Fri/Sat have no 18:00 open
      const candidate = zonedTimeToUtcMs(
        cal.getUTCFullYear(),
        cal.getUTCMonth() + 1,
        cal.getUTCDate(),
        18 * 60,
        def.timezone
      );
      if (candidate > nowMs) return candidate;
    }
    return null;
  }

  // Standard weekday sessions
  const startOffset = skipToday ? 1 : 0;
  for (let dayOffset = startOffset; dayOffset <= 8; dayOffset++) {
    const cal = new Date(Date.UTC(local.year, local.month - 1, local.day + dayOffset));
    const weekday = cal.getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    for (const s of def.sessions) {
      const candidate = zonedTimeToUtcMs(
        cal.getUTCFullYear(),
        cal.getUTCMonth() + 1,
        cal.getUTCDate(),
        s.startMinutes,
        def.timezone
      );
      if (candidate > nowMs) return candidate;
    }
  }
  return null;
}

function formatMinutesHHMM(minutesOfDay: number): string {
  const h = Math.floor(minutesOfDay / 60);
  const m = minutesOfDay % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// ─── Exchange Catalog ───

const EXCHANGES: Record<string, ExchangeDefinition> = {
  US: {
    code: 'US',
    name: 'NYSE / NASDAQ (US)',
    region: 'US',
    timezone: 'America/New_York',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60 + 30, endMinutes: 16 * 60 }],
    scheduleLabel: '09:30–16:00 ET (Lun–Vin)',
  },
  CBOE_VIX: {
    code: 'CBOE_VIX',
    name: 'Cboe VIX (US)',
    region: 'US',
    timezone: 'America/Chicago',
    mode: 'sessions',
    sessions: [{ startMinutes: 2 * 60, endMinutes: 15 * 60 + 15 }],
    scheduleLabel: '02:00–15:15 CT (Lun–Vin)',
  },
  XETRA: {
    code: 'XETRA',
    name: 'Xetra (EU)',
    region: 'EU',
    timezone: 'Europe/Berlin',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 17 * 60 + 30 }],
    scheduleLabel: '09:00–17:30 CET (Lun–Vin)',
  },
  STUTTGART: {
    code: 'STU',
    name: 'Stuttgart (EU)',
    region: 'EU',
    timezone: 'Europe/Berlin',
    mode: 'sessions',
    sessions: [{ startMinutes: 8 * 60, endMinutes: 22 * 60 }],
    scheduleLabel: '08:00–22:00 CET (Lun–Vin)',
  },
  FRANKFURT: {
    code: 'FRA',
    name: 'Frankfurt (EU)',
    region: 'EU',
    timezone: 'Europe/Berlin',
    mode: 'sessions',
    sessions: [{ startMinutes: 8 * 60, endMinutes: 22 * 60 }],
    scheduleLabel: '08:00–22:00 CET (Lun–Vin)',
  },
  GERMAN_REGIONAL: {
    code: 'DE_REG',
    name: 'Bursă Germania (EU)',
    region: 'EU',
    timezone: 'Europe/Berlin',
    mode: 'sessions',
    sessions: [{ startMinutes: 8 * 60, endMinutes: 20 * 60 }],
    scheduleLabel: '08:00–20:00 CET (Lun–Vin)',
  },
  EURONEXT_AMS: {
    code: 'AMS',
    name: 'Euronext Amsterdam (EU)',
    region: 'EU',
    timezone: 'Europe/Amsterdam',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 17 * 60 + 30 }],
    scheduleLabel: '09:00–17:30 CET (Lun–Vin)',
  },
  CBOE_EU: {
    code: 'DXE',
    name: 'Cboe Europe (EU)',
    region: 'EU',
    timezone: 'Europe/Amsterdam',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 17 * 60 + 30 }],
    scheduleLabel: '09:00–17:30 CET (Lun–Vin)',
  },
  EURONEXT_PAR: {
    code: 'PAR',
    name: 'Euronext Paris (EU)',
    region: 'EU',
    timezone: 'Europe/Paris',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 17 * 60 + 30 }],
    scheduleLabel: '09:00–17:30 CET (Lun–Vin)',
  },
  EURONEXT_BRU: {
    code: 'BRU',
    name: 'Euronext Brussels (EU)',
    region: 'EU',
    timezone: 'Europe/Brussels',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 17 * 60 + 30 }],
    scheduleLabel: '09:00–17:30 CET (Lun–Vin)',
  },
  EURONEXT_LIS: {
    code: 'LIS',
    name: 'Euronext Lisbon (EU)',
    region: 'EU',
    timezone: 'Europe/Lisbon',
    mode: 'sessions',
    sessions: [{ startMinutes: 8 * 60, endMinutes: 16 * 60 + 30 }],
    scheduleLabel: '08:00–16:30 WET (Lun–Vin)',
  },
  MILAN: {
    code: 'MIL',
    name: 'Borsa Italiana (EU)',
    region: 'EU',
    timezone: 'Europe/Rome',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 17 * 60 + 30 }],
    scheduleLabel: '09:00–17:30 CET (Lun–Vin)',
  },
  MADRID: {
    code: 'BME',
    name: 'Bolsa de Madrid (EU)',
    region: 'EU',
    timezone: 'Europe/Madrid',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 17 * 60 + 30 }],
    scheduleLabel: '09:00–17:30 CET (Lun–Vin)',
  },
  VIENNA: {
    code: 'VIE',
    name: 'Vienna (EU)',
    region: 'EU',
    timezone: 'Europe/Vienna',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 17 * 60 + 30 }],
    scheduleLabel: '09:00–17:30 CET (Lun–Vin)',
  },
  SIX_SWISS: {
    code: 'SIX',
    name: 'SIX Swiss (EU)',
    region: 'EU',
    timezone: 'Europe/Zurich',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 17 * 60 + 30 }],
    scheduleLabel: '09:00–17:30 CET (Lun–Vin)',
  },
  LSE: {
    code: 'LSE',
    name: 'London Stock Exchange (UK)',
    region: 'UK',
    timezone: 'Europe/London',
    mode: 'sessions',
    sessions: [{ startMinutes: 8 * 60, endMinutes: 16 * 60 + 30 }],
    scheduleLabel: '08:00–16:30 GMT/BST (Lun–Vin)',
  },
  DUBLIN: {
    code: 'ISE',
    name: 'Euronext Dublin (EU)',
    region: 'EU',
    timezone: 'Europe/Dublin',
    mode: 'sessions',
    sessions: [{ startMinutes: 8 * 60, endMinutes: 16 * 60 + 30 }],
    scheduleLabel: '08:00–16:30 IST (Lun–Vin)',
  },
  STOCKHOLM: {
    code: 'STO',
    name: 'Nasdaq Stockholm (EU)',
    region: 'EU',
    timezone: 'Europe/Stockholm',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 17 * 60 + 30 }],
    scheduleLabel: '09:00–17:30 CET (Lun–Vin)',
  },
  COPENHAGEN: {
    code: 'CPH',
    name: 'Nasdaq Copenhagen (EU)',
    region: 'EU',
    timezone: 'Europe/Copenhagen',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 17 * 60 }],
    scheduleLabel: '09:00–17:00 CET (Lun–Vin)',
  },
  HELSINKI: {
    code: 'HEL',
    name: 'Nasdaq Helsinki (EU)',
    region: 'EU',
    timezone: 'Europe/Helsinki',
    mode: 'sessions',
    sessions: [{ startMinutes: 10 * 60, endMinutes: 18 * 60 + 30 }],
    scheduleLabel: '10:00–18:30 EET (Lun–Vin)',
  },
  OSLO: {
    code: 'OSL',
    name: 'Oslo Børs (EU)',
    region: 'EU',
    timezone: 'Europe/Oslo',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 16 * 60 + 25 }],
    scheduleLabel: '09:00–16:25 CET (Lun–Vin)',
  },
  WARSAW: {
    code: 'WSE',
    name: 'Warsaw GPW (EU)',
    region: 'EU',
    timezone: 'Europe/Warsaw',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 17 * 60 }],
    scheduleLabel: '09:00–17:00 CET (Lun–Vin)',
  },
  PRAGUE: {
    code: 'PSE',
    name: 'Prague (EU)',
    region: 'EU',
    timezone: 'Europe/Prague',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 16 * 60 + 20 }],
    scheduleLabel: '09:00–16:20 CET (Lun–Vin)',
  },
  ATHENS: {
    code: 'ATH',
    name: 'Athens Exchange (EU)',
    region: 'EU',
    timezone: 'Europe/Athens',
    mode: 'sessions',
    sessions: [{ startMinutes: 10 * 60 + 30, endMinutes: 17 * 60 + 20 }],
    scheduleLabel: '10:30–17:20 EET (Lun–Vin)',
  },
  BUCHAREST: {
    code: 'BVB',
    name: 'BVB București (EU)',
    region: 'EU',
    timezone: 'Europe/Bucharest',
    mode: 'sessions',
    sessions: [{ startMinutes: 10 * 60, endMinutes: 17 * 60 + 55 }],
    scheduleLabel: '10:00–17:55 EET (Lun–Vin)',
  },
  TSX: {
    code: 'TSX',
    name: 'Toronto TSX (CA)',
    region: 'CA',
    timezone: 'America/Toronto',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60 + 30, endMinutes: 16 * 60 }],
    scheduleLabel: '09:30–16:00 ET (Lun–Vin)',
  },
  TOKYO: {
    code: 'TSE',
    name: 'Tokyo TSE (JP)',
    region: 'ASIA',
    timezone: 'Asia/Tokyo',
    mode: 'sessions',
    sessions: [
      { startMinutes: 9 * 60, endMinutes: 11 * 60 + 30 },
      { startMinutes: 12 * 60 + 30, endMinutes: 15 * 60 + 30 },
    ],
    scheduleLabel: '09:00–11:30, 12:30–15:30 JST (Lun–Vin)',
  },
  HKEX: {
    code: 'HKEX',
    name: 'Hong Kong HKEX',
    region: 'ASIA',
    timezone: 'Asia/Hong_Kong',
    mode: 'sessions',
    sessions: [
      { startMinutes: 9 * 60 + 30, endMinutes: 12 * 60 },
      { startMinutes: 13 * 60, endMinutes: 16 * 60 },
    ],
    scheduleLabel: '09:30–12:00, 13:00–16:00 HKT (Lun–Vin)',
  },
  SHANGHAI: {
    code: 'SSE',
    name: 'Shanghai / Shenzhen',
    region: 'ASIA',
    timezone: 'Asia/Shanghai',
    mode: 'sessions',
    sessions: [
      { startMinutes: 9 * 60 + 30, endMinutes: 11 * 60 + 30 },
      { startMinutes: 13 * 60, endMinutes: 15 * 60 },
    ],
    scheduleLabel: '09:30–11:30, 13:00–15:00 CST (Lun–Vin)',
  },
  SEOUL: {
    code: 'KRX',
    name: 'Korea Exchange (KR)',
    region: 'ASIA',
    timezone: 'Asia/Seoul',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 15 * 60 + 30 }],
    scheduleLabel: '09:00–15:30 KST (Lun–Vin)',
  },
  TAIWAN: {
    code: 'TWSE',
    name: 'Taiwan TWSE',
    region: 'ASIA',
    timezone: 'Asia/Taipei',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60, endMinutes: 13 * 60 + 30 }],
    scheduleLabel: '09:00–13:30 CST (Lun–Vin)',
  },
  SINGAPORE: {
    code: 'SGX',
    name: 'Singapore SGX',
    region: 'ASIA',
    timezone: 'Asia/Singapore',
    mode: 'sessions',
    sessions: [
      { startMinutes: 9 * 60, endMinutes: 12 * 60 },
      { startMinutes: 13 * 60, endMinutes: 17 * 60 },
    ],
    scheduleLabel: '09:00–12:00, 13:00–17:00 SGT (Lun–Vin)',
  },
  ASX: {
    code: 'ASX',
    name: 'Australia ASX',
    region: 'AU',
    timezone: 'Australia/Sydney',
    mode: 'sessions',
    sessions: [{ startMinutes: 10 * 60, endMinutes: 16 * 60 }],
    scheduleLabel: '10:00–16:00 AEST/AEDT (Lun–Vin)',
  },
  INDIA: {
    code: 'NSE',
    name: 'India NSE / BSE',
    region: 'ASIA',
    timezone: 'Asia/Kolkata',
    mode: 'sessions',
    sessions: [{ startMinutes: 9 * 60 + 15, endMinutes: 15 * 60 + 30 }],
    scheduleLabel: '09:15–15:30 IST (Lun–Vin)',
  },
  BRAZIL: {
    code: 'B3',
    name: 'Brazil B3',
    region: 'US',
    timezone: 'America/Sao_Paulo',
    mode: 'sessions',
    sessions: [{ startMinutes: 10 * 60, endMinutes: 17 * 60 }],
    scheduleLabel: '10:00–17:00 BRT (Lun–Vin)',
  },
  MEXICO: {
    code: 'BMV',
    name: 'Mexico BMV',
    region: 'US',
    timezone: 'America/Mexico_City',
    mode: 'sessions',
    sessions: [{ startMinutes: 8 * 60 + 30, endMinutes: 15 * 60 }],
    scheduleLabel: '08:30–15:00 CST (Lun–Vin)',
  },
  FUTURES: {
    code: 'FUTURES',
    name: 'Futures (Globex)',
    region: 'GLOBAL',
    timezone: 'America/New_York',
    mode: 'futures_globex',
    sessions: [],
    scheduleLabel: 'Dum 18:00 – Vin 17:00 ET (pauză 17:00–18:00)',
  },
  FOREX: {
    code: 'FOREX',
    name: 'Forex (24/5)',
    region: 'GLOBAL',
    timezone: 'America/New_York',
    mode: 'forex_24_5',
    sessions: [],
    scheduleLabel: '24/5 (Dum 17:00 – Vin 17:00 ET)',
  },
  CRYPTO: {
    code: 'CRYPTO',
    name: 'Crypto (24/7)',
    region: 'GLOBAL',
    timezone: 'UTC',
    mode: 'always_open',
    sessions: [],
    scheduleLabel: '24/7 Non-stop',
  },
};

const SUFFIX_TO_EXCHANGE: Record<string, ExchangeDefinition> = {
  '.DE': EXCHANGES.XETRA,
  '.XD': EXCHANGES.CBOE_EU,
  '.SG': EXCHANGES.STUTTGART,
  '.F': EXCHANGES.FRANKFURT,
  '.MU': EXCHANGES.STUTTGART,
  '.DU': EXCHANGES.GERMAN_REGIONAL,
  '.HM': EXCHANGES.GERMAN_REGIONAL,
  '.HA': EXCHANGES.GERMAN_REGIONAL,
  '.BE': EXCHANGES.GERMAN_REGIONAL,
  '.AS': EXCHANGES.EURONEXT_AMS,
  '.PA': EXCHANGES.EURONEXT_PAR,
  '.BR': EXCHANGES.EURONEXT_BRU,
  '.LS': EXCHANGES.EURONEXT_LIS,
  '.MI': EXCHANGES.MILAN,
  '.MC': EXCHANGES.MADRID,
  '.VI': EXCHANGES.VIENNA,
  '.SW': EXCHANGES.SIX_SWISS,
  '.L': EXCHANGES.LSE,
  '.IL': EXCHANGES.LSE,
  '.IR': EXCHANGES.DUBLIN,
  '.ST': EXCHANGES.STOCKHOLM,
  '.CO': EXCHANGES.COPENHAGEN,
  '.HE': EXCHANGES.HELSINKI,
  '.OL': EXCHANGES.OSLO,
  '.WA': EXCHANGES.WARSAW,
  '.PR': EXCHANGES.PRAGUE,
  '.AT': EXCHANGES.ATHENS,
  '.RO': EXCHANGES.BUCHAREST,
  '.TO': EXCHANGES.TSX,
  '.V': EXCHANGES.TSX,
  '.NE': EXCHANGES.TSX,
  '.CN': EXCHANGES.TSX,
  '.T': EXCHANGES.TOKYO,
  '.HK': EXCHANGES.HKEX,
  '.SS': EXCHANGES.SHANGHAI,
  '.SZ': EXCHANGES.SHANGHAI,
  '.KS': EXCHANGES.SEOUL,
  '.KQ': EXCHANGES.SEOUL,
  '.TW': EXCHANGES.TAIWAN,
  '.TWO': EXCHANGES.TAIWAN,
  '.SI': EXCHANGES.SINGAPORE,
  '.AX': EXCHANGES.ASX,
  '.NS': EXCHANGES.INDIA,
  '.BO': EXCHANGES.INDIA,
  '.SA': EXCHANGES.BRAZIL,
  '.MX': EXCHANGES.MEXICO,
  '.US': EXCHANGES.US,
  '.NYB': EXCHANGES.FUTURES,
};

const INDEX_OVERRIDES: Record<string, ExchangeDefinition> = {
  '^VIX': EXCHANGES.CBOE_VIX,
  '^GSPC': EXCHANGES.US,
  '^IXIC': EXCHANGES.US,
  '^DJI': EXCHANGES.US,
  '^NDX': EXCHANGES.US,
  '^RUT': EXCHANGES.US,
  '^VVIX': EXCHANGES.US,
  '^VXN': EXCHANGES.US,
  '^TNX': EXCHANGES.US,
  '^GDAXI': EXCHANGES.XETRA,
  '^MDAXI': EXCHANGES.XETRA,
  '^TECDAX': EXCHANGES.XETRA,
  '^STOXX50E': EXCHANGES.XETRA,
  '^STOXX': EXCHANGES.XETRA,
  '^FCHI': EXCHANGES.EURONEXT_PAR,
  '^AEX': EXCHANGES.EURONEXT_AMS,
  '^FTSE': EXCHANGES.LSE,
  '^SSMI': EXCHANGES.SIX_SWISS,
  '^IBEX': EXCHANGES.MADRID,
  '^FTMIB': EXCHANGES.MILAN,
  '^N225': EXCHANGES.TOKYO,
  '^TOPX': EXCHANGES.TOKYO,
  '^HSI': EXCHANGES.HKEX,
  '^GSPTSE': EXCHANGES.TSX,
  '^AXJO': EXCHANGES.ASX,
};

const EXCHANGE_HINT_MAP: Record<string, ExchangeDefinition> = {
  NMS: EXCHANGES.US,
  NYQ: EXCHANGES.US,
  NGM: EXCHANGES.US,
  NCM: EXCHANGES.US,
  NIM: EXCHANGES.US,
  ASE: EXCHANGES.US,
  PCX: EXCHANGES.US,
  BTS: EXCHANGES.US,
  BATS: EXCHANGES.US,
  PNK: EXCHANGES.US,
  WCB: EXCHANGES.US,
  NASDAQ: EXCHANGES.US,
  NASDAQGS: EXCHANGES.US,
  NASDAQGM: EXCHANGES.US,
  NASDAQCM: EXCHANGES.US,
  NYSE: EXCHANGES.US,
  NYSEARCA: EXCHANGES.US,
  'NYSE / NASDAQ (US)': EXCHANGES.US,
  CXI: EXCHANGES.CBOE_VIX,
  'CBOE INDICES': EXCHANGES.CBOE_VIX,
  GER: EXCHANGES.XETRA,
  XETRA: EXCHANGES.XETRA,
  'XETRA (EU)': EXCHANGES.XETRA,
  STU: EXCHANGES.STUTTGART,
  STUTTGART: EXCHANGES.STUTTGART,
  FRA: EXCHANGES.FRANKFURT,
  FRANKFURT: EXCHANGES.FRANKFURT,
  AMS: EXCHANGES.EURONEXT_AMS,
  AMSTERDAM: EXCHANGES.EURONEXT_AMS,
  DXE: EXCHANGES.CBOE_EU,
  'CBOE EUROPE': EXCHANGES.CBOE_EU,
  PAR: EXCHANGES.EURONEXT_PAR,
  PARIS: EXCHANGES.EURONEXT_PAR,
  BRU: EXCHANGES.EURONEXT_BRU,
  BRUSSELS: EXCHANGES.EURONEXT_BRU,
  LIS: EXCHANGES.EURONEXT_LIS,
  LISBON: EXCHANGES.EURONEXT_LIS,
  MIL: EXCHANGES.MILAN,
  MILAN: EXCHANGES.MILAN,
  MCE: EXCHANGES.MADRID,
  BME: EXCHANGES.MADRID,
  MADRID: EXCHANGES.MADRID,
  VIE: EXCHANGES.VIENNA,
  VIENNA: EXCHANGES.VIENNA,
  EBS: EXCHANGES.SIX_SWISS,
  SWISS: EXCHANGES.SIX_SWISS,
  LSE: EXCHANGES.LSE,
  LONDON: EXCHANGES.LSE,
  ISE: EXCHANGES.DUBLIN,
  STO: EXCHANGES.STOCKHOLM,
  CPH: EXCHANGES.COPENHAGEN,
  HEL: EXCHANGES.HELSINKI,
  OSL: EXCHANGES.OSLO,
  WSE: EXCHANGES.WARSAW,
  TOR: EXCHANGES.TSX,
  TORONTO: EXCHANGES.TSX,
  TSX: EXCHANGES.TSX,
  JPX: EXCHANGES.TOKYO,
  TOKYO: EXCHANGES.TOKYO,
  OSA: EXCHANGES.TOKYO,
  HKG: EXCHANGES.HKEX,
  HKSE: EXCHANGES.HKEX,
  SHH: EXCHANGES.SHANGHAI,
  SHZ: EXCHANGES.SHANGHAI,
  KOE: EXCHANGES.SEOUL,
  KSC: EXCHANGES.SEOUL,
  TAI: EXCHANGES.TAIWAN,
  SES: EXCHANGES.SINGAPORE,
  ASX: EXCHANGES.ASX,
  NSI: EXCHANGES.INDIA,
  BSE: EXCHANGES.INDIA,
  SAO: EXCHANGES.BRAZIL,
  MEX: EXCHANGES.MEXICO,
  CME: EXCHANGES.FUTURES,
  NYB: EXCHANGES.FUTURES,
  CBT: EXCHANGES.FUTURES,
  NYM: EXCHANGES.FUTURES,
  CMX: EXCHANGES.FUTURES,
  'ICE FUTURES': EXCHANGES.FUTURES,
  CCY: EXCHANGES.FOREX,
  CCC: EXCHANGES.CRYPTO,
};

const CRYPTO_PAIR_RE = /^[A-Z0-9]{2,10}-(USD|EUR|GBP|USDT|USDC|BTC|ETH|BUSD|CHF|JPY|CAD|AUD|RON)$/;

function resolveFromTimezoneHint(timezoneHint?: string | null): ExchangeDefinition | null {
  if (!timezoneHint) return null;
  const tz = timezoneHint.trim();
  if (tz === 'America/New_York') return EXCHANGES.US;
  if (tz === 'America/Chicago') return EXCHANGES.CBOE_VIX;
  if (tz === 'America/Toronto') return EXCHANGES.TSX;
  if (tz === 'Europe/London') return EXCHANGES.LSE;
  if (tz === 'Europe/Berlin') return EXCHANGES.XETRA;
  if (tz === 'Europe/Amsterdam') return EXCHANGES.EURONEXT_AMS;
  if (tz === 'Europe/Paris') return EXCHANGES.EURONEXT_PAR;
  if (tz === 'Europe/Rome') return EXCHANGES.MILAN;
  if (tz === 'Europe/Madrid') return EXCHANGES.MADRID;
  if (tz === 'Europe/Zurich') return EXCHANGES.SIX_SWISS;
  if (tz === 'Asia/Tokyo') return EXCHANGES.TOKYO;
  if (tz === 'Asia/Hong_Kong') return EXCHANGES.HKEX;
  if (tz === 'Asia/Shanghai') return EXCHANGES.SHANGHAI;
  if (tz === 'Australia/Sydney') return EXCHANGES.ASX;
  return null;
}

export function resolveSymbolExchange(
  symbol: string,
  exchangeHint?: string | null,
  timezoneHint?: string | null
): ExchangeDefinition {
  const cleanSym = (symbol || '').trim().toUpperCase();

  // 1. Crypto pairs (e.g. BTC-USD, ETH-EUR)
  if (CRYPTO_PAIR_RE.test(cleanSym)) {
    return EXCHANGES.CRYPTO;
  }

  // 2. Forex pairs (e.g. EURUSD=X, RONEUR=X)
  if (cleanSym.endsWith('=X')) {
    return EXCHANGES.FOREX;
  }

  // 3. Futures contracts (e.g. ES=F, NQ=F, LNK=F)
  if (cleanSym.endsWith('=F')) {
    return EXCHANGES.FUTURES;
  }

  // 4. Known index overrides (e.g. ^GDAXI, ^VIX, ^NDX)
  if (INDEX_OVERRIDES[cleanSym]) {
    return INDEX_OVERRIDES[cleanSym];
  }

  // 5. Symbol exchange suffix (e.g. VWCE.DE, EMIM.AS, LSEG.L, 1801.HK)
  const dotIdx = cleanSym.lastIndexOf('.');
  if (dotIdx > 0) {
    const suffix = cleanSym.slice(dotIdx);
    if (SUFFIX_TO_EXCHANGE[suffix]) {
      return SUFFIX_TO_EXCHANGE[suffix];
    }
  }

  // 6. Explicit exchange hint (from Yahoo Finance / search metadata / persisted rule)
  if (exchangeHint) {
    const upperHint = exchangeHint.trim().toUpperCase();
    if (EXCHANGE_HINT_MAP[upperHint]) {
      return EXCHANGE_HINT_MAP[upperHint];
    }
  }

  // 7. Timezone hint fallback
  const byTz = resolveFromTimezoneHint(timezoneHint);
  if (byTz) {
    return byTz;
  }

  // 8. Default for plain tickers without suffix (US equities/ETFs)
  return EXCHANGES.US;
}

function buildRoTimeWindowLabel(def: ExchangeDefinition, local: LocalDateTimeParts): string {
  if (def.mode === 'always_open') {
    return '24/7';
  }
  if (def.mode === 'forex_24_5') {
    return '24/5 (Lun–Vin)';
  }
  if (def.mode === 'futures_globex') {
    const pauseStartRo = formatWindowTimeInBucharest(local.year, local.month, local.day, 17 * 60, def.timezone);
    const pauseEndRo = formatWindowTimeInBucharest(local.year, local.month, local.day, 18 * 60, def.timezone);
    return `Globex (pauză ${pauseStartRo}–${pauseEndRo} RO)`;
  }
  const parts = def.sessions.map((s) => {
    const startRo = formatWindowTimeInBucharest(local.year, local.month, local.day, s.startMinutes, def.timezone);
    const endRo = formatWindowTimeInBucharest(local.year, local.month, local.day, s.endMinutes, def.timezone);
    return `${startRo}–${endRo}`;
  });
  return `${parts.join(', ')} RO`;
}

export interface ExchangeScheduleCheckOptions {
  exchangeHint?: string | null;
  timezoneHint?: string | null;
  regularMarketPeriod?: { start: number; end: number } | null;
}

function formatLocalDateKey(local: LocalDateTimeParts): string {
  return `${local.year}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;
}

function isWithinStaticSession(def: ExchangeDefinition, local: LocalDateTimeParts): boolean {
  if (def.mode !== 'sessions') return false;
  if (local.weekday === 0 || local.weekday === 6) return false;
  return def.sessions.some(
    (s) => local.minutesOfDay >= s.startMinutes && local.minutesOfDay < s.endMinutes
  );
}

function invalidateStatusCacheForExchange(exchangeCode: string): void {
  const prefix = `${exchangeCode}|`;
  for (const key of scheduleStatusCache.keys()) {
    if (key.startsWith(prefix)) {
      scheduleStatusCache.delete(key);
    }
  }
}

/**
 * Caches a live Yahoo Finance `currentTradingPeriod.regular` window for an exchange's local trading day.
 * Only records when the static schedule is currently open so pre-market/overnight stale Yahoo periods
 * cannot poison a new trading day.
 */
export function recordExchangeTradingPeriod(
  symbol: string,
  period: { start: number; end: number } | null | undefined,
  options?: {
    exchangeHint?: string | null;
    timezoneHint?: string | null;
    nowMs?: number;
  }
): void {
  if (
    !period ||
    !Number.isFinite(period.start) ||
    !Number.isFinite(period.end) ||
    period.end <= period.start
  ) {
    return;
  }

  const nowMs = options?.nowMs ?? Date.now();
  const def = resolveSymbolExchange(symbol, options?.exchangeHint, options?.timezoneHint);
  if (def.mode !== 'sessions') {
    return;
  }

  const local = getLocalDateTimeParts(nowMs, def.timezone);
  if (!isWithinStaticSession(def, local)) {
    return;
  }

  const nowSec = nowMs / 1000;
  if (Math.abs(nowSec - period.start) >= 10 * 86400) {
    return;
  }

  const dayKey = `${def.code}|${formatLocalDateKey(local)}`;
  const existing = exchangeTradingPeriodCache.get(dayKey);
  if (existing && existing.start === period.start && existing.end === period.end) {
    return;
  }

  if (exchangeTradingPeriodCache.size >= MAX_PERIOD_CACHE_ENTRIES) {
    exchangeTradingPeriodCache.clear();
  }
  exchangeTradingPeriodCache.set(dayKey, { start: period.start, end: period.end });
  invalidateStatusCacheForExchange(def.code);
}

export function getExchangeScheduleStatus(
  symbol: string,
  nowMs: number = Date.now(),
  options?: ExchangeScheduleCheckOptions
): ExchangeScheduleInfo {
  const def = resolveSymbolExchange(symbol, options?.exchangeHint, options?.timezoneHint);
  const minuteBucket = Math.floor(nowMs / 60_000);
  const statusCacheKey = `${def.code}|${minuteBucket}`;

  if (options?.regularMarketPeriod) {
    recordExchangeTradingPeriod(symbol, options.regularMarketPeriod, {
      exchangeHint: options.exchangeHint,
      timezoneHint: options.timezoneHint,
      nowMs,
    });
  } else {
    const cached = scheduleStatusCache.get(statusCacheKey);
    if (cached) {
      return cached;
    }
  }

  const local = getLocalDateTimeParts(nowMs, def.timezone);
  const roTimeWindowLabel = buildRoTimeWindowLabel(def, local);

  let isOpen = false;
  let reason = '';
  let holidayClosedToday = false;

  if (def.mode === 'always_open') {
    isOpen = true;
    reason = 'Piață 24/7 deschisă';
  } else if (def.mode === 'forex_24_5') {
    const { weekday, minutesOfDay } = local;
    if (weekday === 6) {
      isOpen = false;
      reason = 'Weekend (Forex închis)';
    } else if (weekday === 0 && minutesOfDay < 17 * 60) {
      isOpen = false;
      reason = 'Piață închisă (Forex deschide duminică la 17:00 ET)';
    } else if (weekday === 5 && minutesOfDay >= 17 * 60) {
      isOpen = false;
      reason = 'Piață închisă (Forex închis vineri de la 17:00 ET)';
    } else {
      isOpen = true;
      reason = 'Piață Forex deschisă';
    }
  } else if (def.mode === 'futures_globex') {
    const { weekday, minutesOfDay } = local;
    if (weekday === 6) {
      isOpen = false;
      reason = 'Weekend (Futures închis)';
    } else if (weekday === 0 && minutesOfDay < 18 * 60) {
      isOpen = false;
      reason = 'Piață închisă (Globex deschide duminică la 18:00 ET)';
    } else if (weekday === 5 && minutesOfDay >= 17 * 60) {
      isOpen = false;
      reason = 'Piață închisă (Globex închis vineri de la 17:00 ET)';
    } else if (minutesOfDay >= 17 * 60 && minutesOfDay < 18 * 60) {
      isOpen = false;
      reason = 'Pauză zilnică de mentenanță (17:00–18:00 ET)';
    } else {
      isOpen = true;
      reason = 'Piață Futures deschisă';
    }
  } else {
    // Standard stock/index sessions (Mon-Fri)
    const { weekday, minutesOfDay } = local;
    if (weekday === 0 || weekday === 6) {
      isOpen = false;
      reason = `Weekend (${def.name} închisă)`;
    } else {
      const inSession = def.sessions.some(
        (s) => minutesOfDay >= s.startMinutes && minutesOfDay < s.endMinutes
      );
      if (inSession) {
        isOpen = true;
        reason = `Piață deschisă (${def.name})`;
      } else if (
        def.sessions.length > 1 &&
        minutesOfDay >= def.sessions[0].endMinutes &&
        minutesOfDay < def.sessions[1].startMinutes
      ) {
        isOpen = false;
        reason = `Pauză de prânz (${formatMinutesHHMM(def.sessions[0].endMinutes)}–${formatMinutesHHMM(
          def.sessions[1].startMinutes
        )})`;
      } else {
        isOpen = false;
        reason = `În afara programului (${def.scheduleLabel})`;
      }
    }

    // Refine with live or day-cached Yahoo Finance regularMarketPeriod (catches holidays / early closes)
    const dayKey = `${def.code}|${formatLocalDateKey(local)}`;
    const period = options?.regularMarketPeriod ?? exchangeTradingPeriodCache.get(dayKey);
    if (
      isOpen &&
      period &&
      Number.isFinite(period.start) &&
      Number.isFinite(period.end) &&
      period.end > period.start
    ) {
      const nowSec = nowMs / 1000;
      const withinTenDays = Math.abs(nowSec - period.start) < 10 * 86400;
      if (withinTenDays && (nowSec < period.start || nowSec >= period.end)) {
        isOpen = false;
        holidayClosedToday = true;
        reason = `Sărbătoare / piață închisă (${def.name})`;
      }
    }
  }

  let nextOpenAt: string | null = null;
  let nextOpenInMinutes: number | null = null;
  let nextOpenLabel: string | null = null;

  if (!isOpen && def.mode !== 'always_open') {
    const nextMs = getNextOpenUtcMs(def, nowMs, local, holidayClosedToday);
    if (nextMs !== null && nextMs > nowMs) {
      const msRemaining = nextMs - nowMs;
      nextOpenAt = new Date(nextMs).toISOString();
      nextOpenInMinutes = Math.max(1, Math.ceil(msRemaining / 60_000));
      nextOpenLabel = formatNextOpenCountdownRo(msRemaining);
    }
  }

  const result: ExchangeScheduleInfo = {
    exchangeCode: def.code,
    exchangeName: def.name,
    region: def.region,
    timezone: def.timezone,
    scheduleLabel: def.scheduleLabel,
    isOpen,
    reason,
    localTimeStr: local.timeStr,
    roTimeWindowLabel,
    nextOpenAt,
    nextOpenInMinutes,
    nextOpenLabel,
  };

  if (scheduleStatusCache.size >= MAX_STATUS_CACHE_ENTRIES) {
    scheduleStatusCache.clear();
  }
  scheduleStatusCache.set(statusCacheKey, result);

  return result;
}

export function isSymbolExchangeOpen(
  symbol: string,
  nowMs: number = Date.now(),
  options?: ExchangeScheduleCheckOptions
): boolean {
  return getExchangeScheduleStatus(symbol, nowMs, options).isOpen;
}
