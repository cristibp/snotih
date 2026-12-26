import axios from 'axios';
import { watchlistConfig } from '../config/watchlistConfig';
import { recordSourceError, recordSourceSuccess } from './systemHealthService';

// ─── Types ─────────────────────────────────────────────────────────────

export interface MarketEvent {
  type: 'dividend' | 'earnings';
  date: string; // YYYY-MM-DD
  /** Dividend amount per share (only for type === 'dividend') */
  amount?: number;
  /** Currency of the dividend (e.g. 'USD', 'EUR') */
  currency?: string;
  /** Label to display on the chart (e.g. "Div $0.25", "Earnings") */
  label: string;
}

export interface MarketEventsResponse {
  symbol: string;
  events: MarketEvent[];
  cachedAt?: string;
}

// ─── Cache ─────────────────────────────────────────────────────────────

interface EventsCacheEntry {
  data: MarketEventsResponse;
  expiresAt: number;
}

const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const RETRY_TTL_MS = 5 * 60 * 1000;      // 5 min on error
const cache = new Map<string, EventsCacheEntry>();
const pending = new Map<string, Promise<MarketEventsResponse>>();

export function resetEventsCache(): void {
  cache.clear();
}

// ─── Public API ────────────────────────────────────────────────────────

/**
 * Fetch ex-dividend and earnings dates for a symbol from Yahoo Finance.
 * Returns events within the past year and upcoming ones.
 * Results are cached for 6 hours.
 */
export async function getMarketEvents(symbol: string): Promise<MarketEventsResponse> {
  const cleanSym = symbol.trim().toUpperCase();

  // Indices and forex pairs don't have dividends or earnings
  if (!cleanSym || cleanSym.startsWith('^') || cleanSym.includes('=')) {
    return { symbol: cleanSym, events: [] };
  }

  const cached = cache.get(cleanSym);
  if (cached && Date.now() < cached.expiresAt) return cached.data;

  const inFlight = pending.get(cleanSym);
  if (inFlight) return inFlight;

  const request = fetchMarketEvents(cleanSym);
  pending.set(cleanSym, request);
  try {
    return await request;
  } finally {
    pending.delete(cleanSym);
  }
}

// ─── Internal ──────────────────────────────────────────────────────────

async function fetchMarketEvents(symbol: string): Promise<MarketEventsResponse> {
  const events: MarketEvent[] = [];
  const now = Date.now();

  try {
    // Fetch dividend and earnings data from Yahoo Finance calendar endpoints
    const [dividendEvents, earningsEvents] = await Promise.all([
      fetchDividendEvents(symbol),
      fetchEarningsEvents(symbol),
    ]);

    events.push(...dividendEvents, ...earningsEvents);

    const data: MarketEventsResponse = {
      symbol,
      events,
      cachedAt: new Date().toISOString(),
    };

    cache.set(symbol, { data, expiresAt: now + CACHE_TTL_MS });
    recordSourceSuccess('yahoo', {
      cacheAt: now,
      latencyMs: Date.now() - now,
    });
    return data;
  } catch (err: any) {
    recordSourceError('yahoo', err, { degraded: true });
    console.warn(`[marketEventsService] Error fetching events for ${symbol}:`, err?.message || err);

    // Return empty on error but cache briefly to avoid hammering
    const data: MarketEventsResponse = { symbol, events: [] };
    cache.set(symbol, { data, expiresAt: now + RETRY_TTL_MS });
    return data;
  }
}

/**
 * Fetch ex-dividend dates from Yahoo Finance v8 chart API (events.dividends).
 */
async function fetchDividendEvents(symbol: string): Promise<MarketEvent[]> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`;
    const res = await axios.get(url, {
      params: {
        range: '1y',
        interval: '1d',
        events: 'div',
      },
      timeout: watchlistConfig.httpTimeoutMs,
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
    });

    const result = res.data?.chart?.result?.[0];
    if (!result) return [];

    const currency = result.meta?.currency || 'USD';
    const divEvents = result.events?.dividends;
    if (!divEvents || typeof divEvents !== 'object') return [];

    const events: MarketEvent[] = [];
    for (const key of Object.keys(divEvents)) {
      const entry = divEvents[key];
      if (!entry || typeof entry.date !== 'number' || typeof entry.amount !== 'number') continue;

      const dateStr = new Date(entry.date * 1000).toISOString().slice(0, 10);
      const currSymbol = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
      events.push({
        type: 'dividend',
        date: dateStr,
        amount: entry.amount,
        currency,
        label: `Div ${currSymbol}${entry.amount.toFixed(2)}`,
      });
    }

    return events;
  } catch {
    return [];
  }
}

/**
 * Fetch earnings dates from Yahoo Finance v8 chart API (events.earnings).
 * Falls back to quoteSummary/calendarEvents if chart events are empty.
 */
async function fetchEarningsEvents(symbol: string): Promise<MarketEvent[]> {
  try {
    // Try chart API first (has historical earnings dates)
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`;
    const res = await axios.get(url, {
      params: {
        range: '1y',
        interval: '1d',
        events: 'earnings',
      },
      timeout: watchlistConfig.httpTimeoutMs,
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
    });

    const result = res.data?.chart?.result?.[0];
    const earnEvents = result?.events?.earnings;

    const events: MarketEvent[] = [];

    if (earnEvents && typeof earnEvents === 'object') {
      for (const key of Object.keys(earnEvents)) {
        const entry = earnEvents[key];
        if (!entry || typeof entry.date !== 'number') continue;

        const dateStr = new Date(entry.date * 1000).toISOString().slice(0, 10);
        const epsLabel = typeof entry.epsActual === 'number'
          ? ` EPS $${entry.epsActual.toFixed(2)}`
          : '';
        events.push({
          type: 'earnings',
          date: dateStr,
          label: `Earnings${epsLabel}`,
        });
      }
    }

    // If no historical earnings from chart, try calendarEvents for upcoming
    if (events.length === 0) {
      try {
        const calUrl = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}`;
        const calRes = await axios.get(calUrl, {
          params: { modules: 'calendarEvents' },
          timeout: watchlistConfig.httpTimeoutMs,
          headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
        });

        const calEvents = calRes.data?.quoteSummary?.result?.[0]?.calendarEvents;
        const earningsDate = calEvents?.earnings?.earningsDate;
        if (Array.isArray(earningsDate)) {
          for (const ed of earningsDate) {
            const raw = ed?.raw ?? ed?.fmt;
            if (!raw) continue;
            const dateStr = typeof raw === 'number'
              ? new Date(raw * 1000).toISOString().slice(0, 10)
              : String(raw).slice(0, 10);
            if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
              events.push({
                type: 'earnings',
                date: dateStr,
                label: 'Earnings',
              });
            }
          }
        }

        // Also grab exDividendDate from calendarEvents if we missed it
        const exDivDate = calEvents?.exDividendDate;
        if (exDivDate) {
          const raw = exDivDate.raw ?? exDivDate.fmt;
          if (raw) {
            const dateStr = typeof raw === 'number'
              ? new Date(raw * 1000).toISOString().slice(0, 10)
              : String(raw).slice(0, 10);
            if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
              const divAmount = calEvents?.dividendRate?.raw;
              const currency = result?.meta?.currency || 'USD';
              const currSymbol = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
              events.push({
                type: 'dividend',
                date: dateStr,
                amount: typeof divAmount === 'number' ? divAmount : undefined,
                currency,
                label: typeof divAmount === 'number'
                  ? `Div ${currSymbol}${divAmount.toFixed(2)}`
                  : 'Ex-Div',
              });
            }
          }
        }
      } catch {
        // Calendar fallback failed, return what we have
      }
    }

    return events;
  } catch {
    return [];
  }
}
