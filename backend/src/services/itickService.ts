import axios from 'axios';
import { MarketQuote } from '../types';
import {
  recordSourceCache,
  recordSourceError,
  recordSourceSuccess,
  recordSourceUnconfigured,
} from './systemHealthService';

const DEFAULT_ITICK_BASE_URL = 'https://api.itick.org';
const DEFAULT_CACHE_TTL_MS = 45_000;
const DEFAULT_TIMEOUT_MS = 6_000;

export type ItickAssetType = 'indices' | 'future' | 'forex' | 'stock';

export interface ItickInstrumentSpec {
  assetType: ItickAssetType;
  region: string;
  code: string;
  currency?: string;
}

export interface ItickQuoteResponse {
  quote: MarketQuote | null;
  configured: boolean;
  error?: string;
}

interface CacheEntry {
  quote: MarketQuote;
  cachedAt: number;
}

const itickCache = new Map<string, CacheEntry>();

export function resetItickCache(): void {
  itickCache.clear();
}

export function getItickApiToken(): string {
  return (process.env.ITICK_API_TOKEN || '').trim();
}

export function isItickConfigured(): boolean {
  return getItickApiToken().length > 0;
}

function getItickBaseUrl(): string {
  const raw = (process.env.ITICK_BASE_URL || DEFAULT_ITICK_BASE_URL).trim();
  return raw.replace(/\/+$/, '');
}

function getCacheKey(spec: ItickInstrumentSpec): string {
  return `${spec.assetType}:${spec.region.toUpperCase()}:${spec.code.toUpperCase()}`;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function normalizeTimestampMs(rawTs: unknown): number {
  const num = toFiniteNumber(rawTs);
  if (!num || num <= 0) return Date.now();
  // iTick timestamps can be seconds or milliseconds depending on feed
  return num < 1e12 ? Math.round(num * 1000) : Math.round(num);
}

/**
 * Parseaza raspunsul REST iTick (`/indices/quote`, `/future/quote`, etc.) in MarketQuote.
 * Schema iTick: { code: 0, msg: null, data: { s, ld, o, p, h, l, t, v, ch, chp } }
 */
export function parseItickQuotePayload(
  payload: any,
  displaySymbol: string,
  currency: string = 'EUR'
): MarketQuote | null {
  if (!payload || typeof payload !== 'object') return null;
  if (typeof payload.code === 'number' && payload.code !== 0) return null;

  const d = payload.data;
  if (!d || typeof d !== 'object') return null;

  const price = toFiniteNumber(d.ld);
  if (price === null || price <= 0) return null;

  const prevClose = toFiniteNumber(d.p) ?? toFiniteNumber(d.o) ?? price;
  const rawChange = toFiniteNumber(d.ch);
  const rawChangePercent = toFiniteNumber(d.chp);

  const change = rawChange !== null ? rawChange : price - prevClose;
  const changePercent =
    rawChangePercent !== null
      ? rawChangePercent
      : prevClose > 0
      ? ((price - prevClose) / prevClose) * 100
      : 0;

  return {
    symbol: displaySymbol,
    price,
    previousClose: prevClose,
    change: Number(change.toFixed(4)),
    changePercent: Number(changePercent.toFixed(4)),
    high: toFiniteNumber(d.h) ?? price,
    low: toFiniteNumber(d.l) ?? price,
    open: toFiniteNumber(d.o) ?? prevClose,
    currency,
    timestamp: normalizeTimestampMs(d.t),
    source: 'itick',
  };
}

/**
 * Preia o cotatie in timp real de la iTick folosind token-ul din `ITICK_API_TOKEN`.
 * Daca token-ul lipseste, nu face cerere HTTP si returneaza `{ quote: null, configured: false }`.
 */
export async function fetchItickQuote(
  spec: ItickInstrumentSpec,
  displaySymbol?: string
): Promise<ItickQuoteResponse> {
  const token = getItickApiToken();
  if (!token) {
    recordSourceUnconfigured('itick', 'ITICK_API_TOKEN neconfigurat (fallback Yahoo)');
    return {
      quote: null,
      configured: false,
      error: 'ITICK_API_TOKEN nu este configurat în variabilele de mediu.',
    };
  }

  const key = getCacheKey(spec);
  const ttlMs = parseInt(process.env.ITICK_CACHE_TTL_MS || String(DEFAULT_CACHE_TTL_MS), 10);
  const cached = itickCache.get(key);
  if (cached && Date.now() - cached.cachedAt < ttlMs) {
    recordSourceCache('itick', cached.cachedAt, ttlMs);
    return { quote: cached.quote, configured: true };
  }

  const baseUrl = getItickBaseUrl();
  const url = `${baseUrl}/${spec.assetType}/quote`;
  const symbolLabel = displaySymbol || `${spec.region}:${spec.code}`;
  const startedAt = Date.now();

  try {
    const res = await axios.get(url, {
      params: {
        region: spec.region,
        code: spec.code,
      },
      headers: {
        accept: 'application/json',
        token,
      },
      timeout: DEFAULT_TIMEOUT_MS,
    });

    const quote = parseItickQuotePayload(res.data, symbolLabel, spec.currency || 'EUR');
    if (!quote) {
      const apiMsg =
        typeof res.data?.msg === 'string' && res.data.msg.trim()
          ? res.data.msg
          : 'Răspuns invalid sau cotație lipsă de la iTick.';
      recordSourceError('itick', apiMsg, { degraded: true });
      return { quote: null, configured: true, error: apiMsg };
    }

    const nowMs = Date.now();
    itickCache.set(key, { quote, cachedAt: nowMs });
    recordSourceSuccess('itick', {
      cacheAt: nowMs,
      cacheTtlMs: ttlMs,
      latencyMs: nowMs - startedAt,
    });
    return { quote, configured: true };
  } catch (err: any) {
    const status = err?.response?.status;
    const msg = err?.response?.data?.msg || err?.message || 'Eroare necunoscută iTick';
    const fullErr = status ? `iTick HTTP ${status}: ${msg}` : String(msg);
    recordSourceError('itick', fullErr, { degraded: true });
    return {
      quote: null,
      configured: true,
      error: fullErr,
    };
  }
}
