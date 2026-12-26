import {
  CalendarCountdownItem,
  CalendarEventItem,
  MacroCalendarResponse,
} from '../types';
import { getMarketEvents } from './marketEventsService';

// ─── Static Published Central Bank Decision Dates (2026–2027) ───
// Decisions are announced on the final day of each scheduled meeting.

const FED_FOMC_DATES = [
  '2026-01-28', '2026-03-18', '2026-04-29', '2026-06-17',
  '2026-07-29', '2026-09-16', '2026-10-28', '2026-12-09',
  '2027-01-27', '2027-03-17', '2027-04-28', '2027-06-16',
  '2027-07-28', '2027-09-15', '2027-10-27', '2027-12-08',
];

const ECB_DECISION_DATES = [
  '2026-02-05', '2026-03-19', '2026-04-30', '2026-06-11',
  '2026-07-23', '2026-09-10', '2026-10-29', '2026-12-17',
  '2027-02-04', '2027-03-18', '2027-04-29', '2027-06-10',
  '2027-07-22', '2027-09-09', '2027-10-28', '2027-12-16',
];

const BNR_DECISION_DATES = [
  '2026-01-19', '2026-02-17', '2026-04-07', '2026-05-12',
  '2026-07-08', '2026-08-07', '2026-10-05', '2026-11-12',
  '2027-01-18', '2027-02-16', '2027-04-06', '2027-05-11',
  '2027-07-07', '2027-08-06', '2027-10-04', '2027-11-11',
];

// Typical US CPI release dates (BLS releases around the 10th–15th of each month)
const US_CPI_DATES = [
  '2026-01-14', '2026-02-11', '2026-03-11', '2026-04-10',
  '2026-05-13', '2026-06-10', '2026-07-14', '2026-08-12',
  '2026-09-11', '2026-10-14', '2026-11-12', '2026-12-10',
  '2027-01-13', '2027-02-10', '2027-03-10', '2027-04-13',
  '2027-05-12', '2027-06-11', '2027-07-14', '2027-08-11',
  '2027-09-14', '2027-10-13', '2027-11-10', '2027-12-10',
];

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function toUtcDateStr(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function daysBetweenDateStrings(fromDateStr: string, toDateStr: string): number {
  const fromMs = Date.parse(`${fromDateStr}T00:00:00Z`);
  const toMs = Date.parse(`${toDateStr}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 9999;
  return Math.round((toMs - fromMs) / MS_PER_DAY);
}

/**
 * Computes the first Friday of a given year/month (0-indexed month) — standard US NFP release day.
 */
function getFirstFridayOfMonth(year: number, monthIndex: number): string {
  const d = new Date(Date.UTC(year, monthIndex, 1));
  const dayOfWeek = d.getUTCDay(); // 0=Sun .. 5=Fri
  const delta = (5 - dayOfWeek + 7) % 7;
  d.setUTCDate(1 + delta);
  return toUtcDateStr(d);
}

function generateUpcomingNfpDates(todayStr: string, count: number = 14): string[] {
  const [y, m] = todayStr.split('-').map(Number);
  const dates: string[] = [];
  for (let offset = 0; offset < count + 2; offset++) {
    const totalMonths = y * 12 + (m - 1) + offset;
    const year = Math.floor(totalMonths / 12);
    const month = totalMonths % 12;
    const dateStr = getFirstFridayOfMonth(year, month);
    if (dateStr >= todayStr) {
      dates.push(dateStr);
      if (dates.length >= count) break;
    }
  }
  return dates;
}

function findNextDate(dates: string[], todayStr: string): string | null {
  for (const d of dates) {
    if (d >= todayStr) return d;
  }
  return null;
}

function buildCountdown(
  key: CalendarCountdownItem['key'],
  label: string,
  title: string,
  dates: string[],
  todayStr: string,
  timeRo?: string
): CalendarCountdownItem | null {
  const nextDate = findNextDate(dates, todayStr);
  if (!nextDate) return null;
  return {
    key,
    label,
    title,
    date: nextDate,
    daysUntil: daysBetweenDateStrings(todayStr, nextDate),
    timeRo,
  };
}

function buildStaticEvents(todayStr: string, maxDaysAhead: number): CalendarEventItem[] {
  const items: CalendarEventItem[] = [];
  const pushList = (
    dates: string[],
    type: CalendarEventItem['type'],
    title: string,
    opts?: { bank?: string; timeRo?: string; detail?: string }
  ) => {
    for (const date of dates) {
      const daysUntil = daysBetweenDateStrings(todayStr, date);
      if (daysUntil >= 0 && daysUntil <= maxDaysAhead) {
        items.push({
          id: `${type}:${opts?.bank || 'macro'}:${date}`,
          type,
          date,
          daysUntil,
          title,
          bank: opts?.bank,
          timeRo: opts?.timeRo,
          detail: opts?.detail,
        });
      }
    }
  };

  pushList(BNR_DECISION_DATES, 'central_bank', 'Decizie Dobândă BNR', {
    bank: 'BNR',
    timeRo: '15:00 RO',
    detail: 'Ședința de politică monetară',
  });
  pushList(ECB_DECISION_DATES, 'central_bank', 'Decizie Dobândă BCE', {
    bank: 'ECB',
    timeRo: '15:15 RO',
    detail: 'Consiliul Guvernatorilor ECB',
  });
  pushList(FED_FOMC_DATES, 'central_bank', 'Decizie Dobândă Fed (FOMC)', {
    bank: 'Fed',
    timeRo: '21:00 RO',
    detail: 'Federal Reserve FOMC',
  });
  pushList(US_CPI_DATES, 'cpi', 'US CPI (Inflație)', {
    timeRo: '15:30 RO',
    detail: 'Bureau of Labor Statistics',
  });
  pushList(generateUpcomingNfpDates(todayStr, 6), 'nfp', 'US NFP (Payrolls)', {
    timeRo: '15:30 RO',
    detail: 'Non-Farm Payrolls',
  });

  return items;
}

async function fetchUpcomingCorporateEvents(
  symbols: string[],
  todayStr: string,
  daysAhead: number
): Promise<CalendarEventItem[]> {
  const cleanSymbols = Array.from(
    new Set(
      symbols
        .map((s) => s.trim().toUpperCase())
        .filter((s) => s && !s.startsWith('^') && !s.includes('='))
    )
  ).slice(0, 20);

  if (cleanSymbols.length === 0) return [];

  const results: CalendarEventItem[] = [];
  const batchSize = 5;

  for (let i = 0; i < cleanSymbols.length; i += batchSize) {
    const batch = cleanSymbols.slice(i, i + batchSize);
    const settled = await Promise.allSettled(batch.map((sym) => getMarketEvents(sym)));

    for (let j = 0; j < settled.length; j++) {
      const outcome = settled[j];
      if (outcome.status !== 'fulfilled') continue;
      const resp = outcome.value;
      for (const ev of resp.events || []) {
        const daysUntil = daysBetweenDateStrings(todayStr, ev.date);
        if (daysUntil >= 0 && daysUntil <= daysAhead) {
          const isDiv = ev.type === 'dividend';
          results.push({
            id: `${ev.type}:${resp.symbol}:${ev.date}`,
            type: ev.type,
            date: ev.date,
            daysUntil,
            symbol: resp.symbol,
            title: isDiv
              ? `${resp.symbol} — Ex-Dividend`
              : `${resp.symbol} — Earnings`,
            detail: ev.label,
            amount: ev.amount,
            currency: ev.currency,
          });
        }
      }
    }
  }

  return results;
}

export async function getMacroCalendar(
  symbols: string[] = [],
  options?: { daysAhead?: number; includeCorporate?: boolean; now?: Date }
): Promise<MacroCalendarResponse> {
  const now = options?.now ?? new Date();
  const todayStr = toUtcDateStr(now);
  const daysAhead = Math.min(120, Math.max(7, options?.daysAhead ?? 45));
  const includeCorporate = options?.includeCorporate ?? true;
  const nfpDates = generateUpcomingNfpDates(todayStr, 6);

  const countdowns: CalendarCountdownItem[] = [
    buildCountdown('cpi', 'CPI', 'US CPI (Inflație)', US_CPI_DATES, todayStr, '15:30 RO'),
    buildCountdown('nfp', 'NFP', 'US NFP (Payrolls)', nfpDates, todayStr, '15:30 RO'),
    buildCountdown('bnr', 'BNR', 'Decizie Dobândă BNR', BNR_DECISION_DATES, todayStr, '15:00 RO'),
    buildCountdown('ecb', 'ECB', 'Decizie Dobândă BCE', ECB_DECISION_DATES, todayStr, '15:15 RO'),
    buildCountdown('fed', 'Fed', 'Decizie Dobândă Fed', FED_FOMC_DATES, todayStr, '21:00 RO'),
  ].filter((item): item is CalendarCountdownItem => item !== null);

  const staticEvents = buildStaticEvents(todayStr, Math.max(daysAhead, 60));
  const corporateEvents = includeCorporate
    ? await fetchUpcomingCorporateEvents(symbols, todayStr, daysAhead)
    : [];

  const events = [...staticEvents, ...corporateEvents].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.title.localeCompare(b.title);
  });

  return {
    generatedAt: now.toISOString(),
    today: todayStr,
    daysAhead,
    countdowns,
    events,
  };
}

function formatDaysRo(days: number): string {
  if (days <= 0) return 'azi';
  if (days === 1) return 'mâine';
  return `în ${days}z`;
}

export function formatCalendarDiscordSection(calendar: MacroCalendarResponse): string {
  const countdownParts = calendar.countdowns.map((c) => {
    const shortDate = c.date.slice(5); // MM-DD
    return `${c.label}: **${formatDaysRo(c.daysUntil)}** (${shortDate})`;
  });

  const upcomingCorporate = calendar.events
    .filter((e) => (e.type === 'dividend' || e.type === 'earnings') && e.daysUntil <= 14)
    .slice(0, 6);

  const lines: string[] = [];
  if (countdownParts.length > 0) {
    lines.push(countdownParts.join(' • '));
  }

  if (upcomingCorporate.length > 0) {
    const corpLines = upcomingCorporate.map((e) => {
      const icon = e.type === 'dividend' ? '💰' : '📊';
      const detail = e.detail ? ` (${e.detail})` : '';
      return `${icon} **${e.symbol}**${detail} — ${e.date.slice(5)} (${formatDaysRo(e.daysUntil)})`;
    });
    lines.push(...corpLines);
  } else {
    lines.push('Niciun ex-dividend sau earnings în următoarele 14 zile.');
  }

  return lines.join('\n').slice(0, 1000);
}
