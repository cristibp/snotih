import axios from 'axios';
import { MarketQuote, WatchlistSymbolMeta } from '../types';
import { watchlistConfig } from '../config/watchlistConfig';
import { getExchangeScheduleStatus, recordExchangeTradingPeriod } from './exchangeScheduleService';
import { getForwardPriceEarnings, getPriceEarnings } from './marketFundamentalsService';
import { calculateRSI } from './rsiService';

const HTTP_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
};

interface CacheEntry {
  quote: MarketQuote;
  cachedAt: number;
}

interface Range52Week {
  fiftyTwoWeekHigh: number | null;
  fiftyTwoWeekLow: number | null;
}

interface Range52WeekCacheEntry {
  data: Range52Week;
  expiresAt: number;
}

interface Rsi14CacheEntry {
  value: number | null;
  expiresAt: number;
}

const RANGE_52W_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const RANGE_52W_RETRY_TTL_MS = 5 * 60 * 1000;
const RSI_14_CACHE_TTL_MS = 15 * 60 * 1000;
const RSI_14_RETRY_TTL_MS = 5 * 60 * 1000;

// In-memory cache pentru cotatii
const quoteMemoryCache = new Map<string, CacheEntry>();
const range52WeekCache = new Map<string, Range52WeekCacheEntry>();
const range52WeekPending = new Map<string, Promise<Range52Week>>();
const rsi14Cache = new Map<string, Rsi14CacheEntry>();
const rsi14Pending = new Map<string, Promise<number | null>>();

function parsePositiveMetric(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Reseteaza cache-ul din memorie (util pentru teste)
 */
export function resetQuoteCache(): void {
  quoteMemoryCache.clear();
  range52WeekCache.clear();
  rsi14Cache.clear();
}

export function reset52WeekRangeCache(): void {
  range52WeekCache.clear();
}

export function resetRsi14Cache(): void {
  rsi14Cache.clear();
}

/**
 * Fetch cotatie prin Finnhub (sursa primara).
 */
export async function fetchFinnhubQuote(symbol: string): Promise<MarketQuote | null> {
  const apiKey = watchlistConfig.finnhubApiKey;
  if (!apiKey) {
    return null; // Finnhub API Key nu este configurat
  }

  const cleanSym = symbol.trim().toUpperCase();

  // Finnhub gratuit nu suporta indici cu ^ (ex: ^VVIX) sau contracte futures (=F)
  if (cleanSym.startsWith('^') || cleanSym.includes('=')) {
    return null;
  }

  try {
    const url = `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(cleanSym)}&token=${encodeURIComponent(apiKey)}`;
    const res = await axios.get(url, {
      timeout: watchlistConfig.httpTimeoutMs,
      headers: HTTP_HEADERS,
    });

    const data = res.data;
    // Daca Finnhub returneaza c == 0 sau date vide (frecvent pentru ETF-uri europene pe cont free)
    if (!data || typeof data.c !== 'number' || data.c <= 0) {
      return null;
    }

    const price = data.c;
    const change = data.d ?? 0;
    const changePercent = data.dp ?? 0;
    const high = data.h ?? price;
    const low = data.l ?? price;
    const open = data.o ?? price;
    const previousClose = data.pc ?? price - change;
    const timestamp = data.t ? data.t * 1000 : Date.now();

    return {
      symbol: cleanSym,
      price,
      change,
      changePercent,
      high,
      low,
      open,
      previousClose,
      currency: cleanSym.includes('.DE') || cleanSym.includes('.AS') || cleanSym.includes('.PA') ? 'EUR' : 'USD',
      timestamp,
      source: 'finnhub',
    };
  } catch (err: any) {
    // In caz de 429 (rate limit), 403 sau timeout -> lasam fallback-ul pe Yahoo
    return null;
  }
}

/**
 * Fetch cotatie prin Yahoo Finance Chart API (sursa fallback).
 */
export async function fetchYahooQuote(symbol: string): Promise<MarketQuote | null> {
  const cleanSym = symbol.trim().toUpperCase();

  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(cleanSym)}?interval=1d&range=1d`;
    const res = await axios.get(url, {
      timeout: watchlistConfig.httpTimeoutMs + 2000,
      headers: HTTP_HEADERS,
    });

    const result = res.data?.chart?.result?.[0];
    if (!result) return null;

    const meta = result.meta || {};
    const price = meta.regularMarketPrice;
    if (typeof price !== 'number' || isNaN(price) || price <= 0) {
      return null;
    }

    const previousClose = meta.chartPreviousClose ?? meta.previousClose ?? price;
    const change = price - previousClose;
    const changePercent = previousClose !== 0 ? (change / previousClose) * 100 : 0;
    const high = meta.regularMarketDayHigh ?? price;
    const low = meta.regularMarketDayLow ?? price;
    const open = meta.regularMarketDayOpen ?? price;
    const timestamp = meta.regularMarketTime ? meta.regularMarketTime * 1000 : Date.now();
    const currency = meta.currency || (cleanSym.includes('.') ? 'EUR' : 'USD');
    const name = meta.shortName || meta.longName || cleanSym;
    const fiftyTwoWeekHigh = parsePositiveMetric(meta.fiftyTwoWeekHigh);
    const fiftyTwoWeekLow = parsePositiveMetric(meta.fiftyTwoWeekLow);
    const exchange =
      (typeof meta.fullExchangeName === 'string' && meta.fullExchangeName.trim()) ||
      (typeof meta.exchangeName === 'string' && meta.exchangeName.trim()) ||
      undefined;
    const exchangeTimezoneName =
      typeof meta.exchangeTimezoneName === 'string' && meta.exchangeTimezoneName.trim()
        ? meta.exchangeTimezoneName.trim()
        : undefined;
    const regularMeta = meta.currentTradingPeriod?.regular;
    const regularMarketPeriod =
      regularMeta &&
      typeof regularMeta.start === 'number' &&
      Number.isFinite(regularMeta.start) &&
      typeof regularMeta.end === 'number' &&
      Number.isFinite(regularMeta.end) &&
      regularMeta.end > regularMeta.start
        ? { start: regularMeta.start, end: regularMeta.end }
        : undefined;

    if (regularMarketPeriod) {
      recordExchangeTradingPeriod(cleanSym, regularMarketPeriod, {
        exchangeHint: exchange,
        timezoneHint: exchangeTimezoneName,
      });
    }

    if (fiftyTwoWeekHigh !== null || fiftyTwoWeekLow !== null) {
      range52WeekCache.set(cleanSym, {
        data: { fiftyTwoWeekHigh, fiftyTwoWeekLow },
        expiresAt: Date.now() + RANGE_52W_CACHE_TTL_MS,
      });
    }

    return {
      symbol: cleanSym,
      name,
      exchange,
      exchangeTimezoneName,
      regularMarketPeriod,
      price,
      change: Number(change.toFixed(4)),
      changePercent: Number(changePercent.toFixed(2)),
      high,
      low,
      open,
      previousClose,
      fiftyTwoWeekHigh,
      fiftyTwoWeekLow,
      currency,
      timestamp,
      source: 'yahoo',
    };
  } catch (err) {
    return null;
  }
}

/**
 * Fetches and caches 52-week high & low from Yahoo Finance chart metadata when
 * the primary quote provider (e.g. Finnhub /quote) does not include them.
 */
export async function get52WeekRange(symbol: string): Promise<Range52Week> {
  const cleanSym = symbol.trim().toUpperCase();
  if (!cleanSym) {
    return { fiftyTwoWeekHigh: null, fiftyTwoWeekLow: null };
  }

  const now = Date.now();
  const cached = range52WeekCache.get(cleanSym);
  if (cached && now < cached.expiresAt) {
    return cached.data;
  }

  const inFlight = range52WeekPending.get(cleanSym);
  if (inFlight) {
    return inFlight;
  }

  const request = (async (): Promise<Range52Week> => {
    try {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(cleanSym)}?interval=1d&range=1d`;
      const res = await axios.get(url, {
        timeout: watchlistConfig.httpTimeoutMs + 2000,
        headers: HTTP_HEADERS,
      });
      const meta = res.data?.chart?.result?.[0]?.meta;
      if (!meta) {
        throw new Error('Missing chart metadata');
      }
      const data: Range52Week = {
        fiftyTwoWeekHigh: parsePositiveMetric(meta.fiftyTwoWeekHigh),
        fiftyTwoWeekLow: parsePositiveMetric(meta.fiftyTwoWeekLow),
      };
      range52WeekCache.set(cleanSym, {
        data,
        expiresAt: Date.now() + RANGE_52W_CACHE_TTL_MS,
      });
      return data;
    } catch {
      const data = cached?.data ?? { fiftyTwoWeekHigh: null, fiftyTwoWeekLow: null };
      range52WeekCache.set(cleanSym, {
        data,
        expiresAt: Date.now() + RANGE_52W_RETRY_TTL_MS,
      });
      return data;
    } finally {
      range52WeekPending.delete(cleanSym);
    }
  })();

  range52WeekPending.set(cleanSym, request);
  return request;
}

/**
 * Fetches and caches 14-day Wilder's RSI computed from daily Yahoo Finance closes.
 */
export async function getDailyRsi14(symbol: string): Promise<number | null> {
  const cleanSym = symbol.trim().toUpperCase();
  if (!cleanSym) {
    return null;
  }

  const now = Date.now();
  const cached = rsi14Cache.get(cleanSym);
  if (cached && now < cached.expiresAt) {
    return cached.value;
  }

  const inFlight = rsi14Pending.get(cleanSym);
  if (inFlight) {
    return inFlight;
  }

  const request = (async (): Promise<number | null> => {
    try {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(cleanSym)}?range=3mo&interval=1d`;
      const res = await axios.get(url, {
        timeout: watchlistConfig.httpTimeoutMs + 2000,
        headers: HTTP_HEADERS,
      });

      const result = res.data?.chart?.result?.[0];
      const rawCloses = result?.indicators?.quote?.[0]?.close as (number | null)[] | undefined;
      if (!Array.isArray(rawCloses)) {
        throw new Error('Missing daily closes');
      }

      const validCloses = rawCloses.filter(
        (c): c is number => typeof c === 'number' && Number.isFinite(c) && c > 0
      );
      const value = validCloses.length >= 15 ? calculateRSI(validCloses, 14) : null;

      rsi14Cache.set(cleanSym, {
        value,
        expiresAt: Date.now() + RSI_14_CACHE_TTL_MS,
      });
      return value;
    } catch {
      const value = cached?.value ?? null;
      rsi14Cache.set(cleanSym, {
        value,
        expiresAt: Date.now() + RSI_14_RETRY_TTL_MS,
      });
      return value;
    } finally {
      rsi14Pending.delete(cleanSym);
    }
  })();

  rsi14Pending.set(cleanSym, request);
  return request;
}

/**
 * Obtine cotatia pentru un simbol cu caching si logica primar (Finnhub) -> fallback (Yahoo).
 */
export async function getQuoteForSymbol(symbol: string, forceRefresh: boolean = false): Promise<MarketQuote> {
  const cleanSym = symbol.trim().toUpperCase();
  const now = Date.now();

  // 1. Verificam cache-ul din memorie (daca nu s-a cerut refresh fortat)
  const cached = quoteMemoryCache.get(cleanSym);
  if (!forceRefresh && cached && now - cached.cachedAt < watchlistConfig.cacheTtlMs) {
    return {
      ...cached.quote,
      source: 'cached',
      cachedAt: cached.cachedAt,
      marketStatus: getExchangeScheduleStatus(cleanSym, now, {
        exchangeHint: cached.quote.exchange,
        timezoneHint: cached.quote.exchangeTimezoneName,
        regularMarketPeriod: cached.quote.regularMarketPeriod,
      }),
    };
  }

  // 2. Incercam Finnhub (sursa primara)
  let quote = await fetchFinnhubQuote(cleanSym);

  // 3. Daca Finnhub a esuat, incercam Yahoo Finance (fallback)
  if (!quote) {
    quote = await fetchYahooQuote(cleanSym);
  }

  // 4. Daca am obtinut o cotatie valida, o salvam in cache
  if (quote) {
    const needs52Week =
      quote.fiftyTwoWeekHigh === undefined && quote.fiftyTwoWeekLow === undefined;
    const [fundamentals, forwardPeRatio, range52Week, rsi14] = await Promise.all([
      getPriceEarnings(cleanSym),
      getForwardPriceEarnings(cleanSym),
      needs52Week ? get52WeekRange(cleanSym) : Promise.resolve(null),
      getDailyRsi14(cleanSym),
    ]);
    quote = {
      ...quote,
      ...fundamentals,
      forwardPeRatio,
      ...(range52Week ?? {}),
      rsi14,
      marketStatus: getExchangeScheduleStatus(cleanSym, now, {
        exchangeHint: quote.exchange,
        timezoneHint: quote.exchangeTimezoneName,
        regularMarketPeriod: quote.regularMarketPeriod,
      }),
    };
    quoteMemoryCache.set(cleanSym, {
      quote,
      cachedAt: now,
    });
    return quote;
  }

  // 5. Daca ambele au esuat, dar avem date vechi in cache, le returnam marcate ca stale
  if (cached) {
    return {
      ...cached.quote,
      source: 'cached',
      cachedAt: cached.cachedAt,
      stale: true,
      marketStatus: getExchangeScheduleStatus(cleanSym, now, {
        exchangeHint: cached.quote.exchange,
        timezoneHint: cached.quote.exchangeTimezoneName,
        regularMarketPeriod: cached.quote.regularMarketPeriod,
      }),
    };
  }

  // 6. Altfel returnam obiect de eroare
  return {
    symbol: cleanSym,
    price: 0,
    change: 0,
    changePercent: 0,
    high: 0,
    low: 0,
    open: 0,
    previousClose: 0,
    currency: 'USD',
    timestamp: now,
    source: 'yahoo',
    error: 'Cotatie indisponibila',
    marketStatus: getExchangeScheduleStatus(cleanSym, now),
  };
}

/**
 * Obtine cotatiile pentru o lista de simboluri in paralel.
 */
export async function getQuotesForSymbols(
  symbols: string[],
  forceRefresh: boolean = false
): Promise<Record<string, MarketQuote>> {
  const uniqueSymbols = Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)));
  const results: Record<string, MarketQuote> = {};

  const quotePromises = uniqueSymbols.map(async (sym) => {
    try {
      const q = await getQuoteForSymbol(sym, forceRefresh);
      results[sym] = q;
    } catch (e) {
      results[sym] = {
        symbol: sym,
        price: 0,
        change: 0,
        changePercent: 0,
        high: 0,
        low: 0,
        open: 0,
        previousClose: 0,
        currency: 'USD',
        timestamp: Date.now(),
        source: 'yahoo',
        error: 'Eroare la fetch cotatie',
      };
    }
  });

  await Promise.all(quotePromises);
  return results;
}

interface SearchCacheEntry {
  results: WatchlistSymbolMeta[];
  cachedAt: number;
}

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const searchMemoryCache = new Map<string, SearchCacheEntry>();

export function resetSearchCache(): void {
  searchMemoryCache.clear();
}

function mapQuoteCategory(quoteType?: string, typeDisp?: string): string {
  switch ((quoteType || '').toUpperCase()) {
    case 'EQUITY':
      return 'Stock';
    case 'ETF':
      return 'ETF';
    case 'INDEX':
      return 'Index';
    case 'FUTURE':
      return 'Future';
    case 'CRYPTOCURRENCY':
      return 'Crypto';
    case 'CURRENCY':
      return 'Forex';
    default:
      return typeDisp || 'Asset';
  }
}

/**
 * Cauta simboluri bursiere (actiuni, ETF-uri, indici) prin Yahoo Finance cu fallback Finnhub.
 */
export async function searchMarketSymbols(query: string): Promise<WatchlistSymbolMeta[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  const cacheKey = cleanQuery.toUpperCase();
  const cached = searchMemoryCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < SEARCH_CACHE_TTL_MS) {
    return cached.results;
  }

  const deduped = new Map<string, WatchlistSymbolMeta>();

  try {
    const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(cleanQuery)}&quotesCount=15&newsCount=0`;
    const res = await axios.get(url, {
      timeout: watchlistConfig.httpTimeoutMs,
      headers: HTTP_HEADERS,
    });

    const quotes = Array.isArray(res.data?.quotes) ? res.data.quotes : [];
    for (const item of quotes) {
      if (!item || typeof item.symbol !== 'string') continue;
      const sym = item.symbol.trim().toUpperCase();
      if (!sym || deduped.has(sym)) continue;
      deduped.set(sym, {
        symbol: sym,
        name: item.shortname || item.longname || sym,
        exchange: item.exchDisp || item.exchange || undefined,
        category: mapQuoteCategory(item.quoteType, item.typeDisp),
      });
    }
  } catch {
    // Fallback to Finnhub below if configured
  }

  if (deduped.size === 0 && watchlistConfig.finnhubApiKey) {
    try {
      const url = `https://finnhub.io/api/v1/search?q=${encodeURIComponent(cleanQuery)}&token=${encodeURIComponent(watchlistConfig.finnhubApiKey)}`;
      const res = await axios.get(url, {
        timeout: watchlistConfig.httpTimeoutMs,
        headers: HTTP_HEADERS,
      });
      const items = Array.isArray(res.data?.result) ? res.data.result : [];
      for (const item of items.slice(0, 15)) {
        if (!item || typeof item.symbol !== 'string') continue;
        const sym = item.symbol.trim().toUpperCase();
        if (!sym || deduped.has(sym)) continue;
        deduped.set(sym, {
          symbol: sym,
          name: item.description || sym,
          category: mapQuoteCategory(item.type),
        });
      }
    } catch {
      // Return empty results cleanly if offline/rate-limited
    }
  }

  const results = Array.from(deduped.values());
  if (results.length > 0) {
    searchMemoryCache.set(cacheKey, { results, cachedAt: Date.now() });
  }
  return results;
}
