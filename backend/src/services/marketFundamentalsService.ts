import axios from 'axios';
import { watchlistConfig } from '../config/watchlistConfig';

interface PriceEarnings {
  peRatio: number | null;
  peRatioAsOf?: string;
}

interface CacheEntry {
  data: PriceEarnings;
  expiresAt: number;
}

interface ForwardCacheEntry {
  data: number | null;
  expiresAt: number;
}

interface CrumbEntry {
  cookie: string;
  crumb: string;
  expiresAt: number;
}

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const RETRY_TTL_MS = 5 * 60 * 1000;
const CRUMB_TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, CacheEntry>();
const pending = new Map<string, Promise<PriceEarnings>>();
const forwardPeCache = new Map<string, ForwardCacheEntry>();
const forwardPePending = new Map<string, Promise<number | null>>();
let crumbCache: CrumbEntry | null = null;
let crumbPending: Promise<CrumbEntry | null> | null = null;

export function resetFundamentalsCache(): void {
  cache.clear();
  forwardPeCache.clear();
  crumbCache = null;
}

function isSkippableSymbol(cleanSym: string): boolean {
  return !cleanSym || cleanSym.startsWith('^') || cleanSym.includes('=');
}

/** Latest reported trailing P/E, cached independently of live prices. */
export async function getPriceEarnings(symbol: string): Promise<PriceEarnings> {
  const cleanSym = symbol.trim().toUpperCase();
  if (isSkippableSymbol(cleanSym)) {
    return { peRatio: null };
  }

  const cached = cache.get(cleanSym);
  if (cached && Date.now() < cached.expiresAt) return cached.data;

  const inFlight = pending.get(cleanSym);
  if (inFlight) return inFlight;

  const request = fetchPriceEarnings(cleanSym, cached?.data);
  pending.set(cleanSym, request);
  try {
    return await request;
  } finally {
    pending.delete(cleanSym);
  }
}

/** Forward P/E estimate from Yahoo quoteSummary, cached independently of live prices. */
export async function getForwardPriceEarnings(symbol: string): Promise<number | null> {
  const cleanSym = symbol.trim().toUpperCase();
  if (isSkippableSymbol(cleanSym)) {
    return null;
  }

  const cached = forwardPeCache.get(cleanSym);
  if (cached && Date.now() < cached.expiresAt) return cached.data;

  const inFlight = forwardPePending.get(cleanSym);
  if (inFlight) return inFlight;

  const request = fetchForwardPriceEarnings(cleanSym, cached?.data);
  forwardPePending.set(cleanSym, request);
  try {
    return await request;
  } finally {
    forwardPePending.delete(cleanSym);
  }
}

async function getYahooCrumb(): Promise<CrumbEntry | null> {
  if (crumbCache && Date.now() < crumbCache.expiresAt) {
    return crumbCache;
  }
  if (crumbPending) return crumbPending;

  crumbPending = (async () => {
    try {
      const cookieRes = await axios.get('https://fc.yahoo.com', {
        timeout: watchlistConfig.httpTimeoutMs,
        headers: { 'User-Agent': 'Mozilla/5.0' },
        validateStatus: () => true,
      });
      const rawSetCookie = cookieRes.headers?.['set-cookie'];
      const cookieList = Array.isArray(rawSetCookie)
        ? rawSetCookie
        : typeof rawSetCookie === 'string'
          ? [rawSetCookie]
          : [];
      const cookie = cookieList
        .map((c) => c.split(';')[0].trim())
        .filter(Boolean)
        .join('; ');
      if (!cookie) return null;

      const crumbRes = await axios.get('https://query1.finance.yahoo.com/v1/test/getcrumb', {
        timeout: watchlistConfig.httpTimeoutMs,
        headers: { 'User-Agent': 'Mozilla/5.0', Cookie: cookie },
      });
      const crumb = typeof crumbRes.data === 'string' ? crumbRes.data.trim() : '';
      if (!crumb) return null;

      crumbCache = { cookie, crumb, expiresAt: Date.now() + CRUMB_TTL_MS };
      return crumbCache;
    } catch {
      return null;
    } finally {
      crumbPending = null;
    }
  })();

  return crumbPending;
}

async function fetchForwardPriceEarnings(symbol: string, previous?: number | null): Promise<number | null> {
  try {
    const auth = await getYahooCrumb();
    if (!auth) {
      throw new Error('Yahoo crumb unavailable');
    }

    const response = await axios.get(
      `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}`,
      {
        params: {
          modules: 'summaryDetail,defaultKeyStatistics',
          crumb: auth.crumb,
        },
        timeout: watchlistConfig.httpTimeoutMs,
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Accept: 'application/json',
          Cookie: auth.cookie,
        },
      }
    );

    const summary = response.data?.quoteSummary;
    if (summary?.error || !Array.isArray(summary?.result)) {
      throw new Error('Invalid quoteSummary response');
    }

    const entry = summary.result[0];
    const raw = entry?.summaryDetail?.forwardPE?.raw ?? entry?.defaultKeyStatistics?.forwardPE?.raw;
    const data = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
    forwardPeCache.set(symbol, { data, expiresAt: Date.now() + CACHE_TTL_MS });
    return data;
  } catch (err: any) {
    if (err?.response?.status === 401) {
      crumbCache = null;
    }
    const data = previous ?? null;
    forwardPeCache.set(symbol, { data, expiresAt: Date.now() + RETRY_TTL_MS });
    return data;
  }
}

async function fetchPriceEarnings(symbol: string, previous?: PriceEarnings): Promise<PriceEarnings> {
  try {
    const now = Date.now();
    const response = await axios.get(
      `https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}`,
      {
        params: {
          type: 'trailingPeRatio',
          period1: Math.floor(now / 1000) - 366 * 86400,
          period2: Math.floor(now / 1000),
        },
        timeout: watchlistConfig.httpTimeoutMs,
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
      }
    );

    const series = response.data?.timeseries;
    if (series?.error || !Array.isArray(series?.result)) {
      throw new Error('Invalid fundamentals response');
    }

    const today = new Date(now).toISOString().slice(0, 10);
    const observations = series.result.flatMap((entry: { trailingPeRatio?: unknown }) =>
      Array.isArray(entry?.trailingPeRatio) ? entry.trailingPeRatio : []
    );
    // Select the latest date before checking the value: a loss-making company
    // must not inherit a positive P/E from an older reporting period.
    const latest = observations
      .filter((entry: any) =>
        typeof entry?.asOfDate === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(entry.asOfDate) &&
        entry.asOfDate <= today
      )
      .sort((a: any, b: any) => b.asOfDate.localeCompare(a.asOfDate))[0];
    const raw = latest?.reportedValue?.raw;
    const data: PriceEarnings = {
      peRatio: typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null,
      ...(latest ? { peRatioAsOf: latest.asOfDate } : {}),
    };
    cache.set(symbol, { data, expiresAt: Date.now() + CACHE_TTL_MS });
    return data;
  } catch {
    // Fundamentals outages must not turn a valid live quote into an error.
    const data = previous ?? { peRatio: null };
    cache.set(symbol, { data, expiresAt: Date.now() + RETRY_TTL_MS });
    return data;
  }
}
