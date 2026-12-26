import axios from 'axios';
import {
  CompositeFactorKey,
  CompositeScoreFactor,
  CompositeScoreGate,
  CompositeScoreResponse,
} from '../types';
import { watchlistConfig } from '../config/watchlistConfig';
import { calculateRSI } from './rsiService';
import { recordSourceCache, recordSourceError, recordSourceSuccess } from './systemHealthService';

const YAHOO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
};

const SEC_HEADERS = {
  'User-Agent': process.env.SEC_USER_AGENT || 'SnotihWatchlist/1.0 (contact@snotih.app)',
  Accept: 'application/json',
};

const BASE_WEIGHTS: Record<CompositeFactorKey, number> = {
  fcfYield: 0.25,
  roic: 0.20,
  balanceSheetSafety: 0.15,
  longTermTrend: 0.25,
  entryMomentum: 0.15,
};

const FACTOR_NAMES: Record<CompositeFactorKey, string> = {
  fcfYield: 'FCF Yield',
  roic: 'ROIC',
  balanceSheetSafety: 'Balance Sheet Safety',
  longTermTrend: 'Long-Term Trend',
  entryMomentum: 'Entry Momentum',
};

const SCORE_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const SEC_FACTS_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const SEC_TICKERS_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const FX_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

const ALLOWED_FILING_FORMS = new Set([
  '10-K',
  '10-K/A',
  '10-Q',
  '10-Q/A',
  '20-F',
  '20-F/A',
  '40-F',
  '40-F/A',
]);

const MS_PER_DAY = 86400000;

export interface SecFactItem {
  start?: string;
  end: string;
  val: number;
  form?: string;
  fy?: number;
  fp?: string;
  filed?: string;
  frame?: string;
}

export interface SecCompanyFacts {
  cik?: number | string;
  entityName?: string;
  facts?: Record<string, Record<string, { label?: string; units?: Record<string, SecFactItem[]> }>>;
}

export interface SecSubmissions {
  cik?: string;
  name?: string;
  sic?: string;
  sicDescription?: string;
  tickers?: string[];
}

export interface SplitEvent {
  dateMs: number;
  dateStr: string;
  numerator: number;
  denominator: number;
  ratio: number;
}

export interface YahooMarketSnapshot {
  symbol: string;
  companyName: string;
  currency: string;
  instrumentType?: string;
  price: number | null;
  closes: number[];
  splits: SplitEvent[];
}

interface TickerCikEntry {
  cik: string;
  title: string;
}

let tickerMapCache: { map: Map<string, TickerCikEntry>; expiresAt: number } | null = null;
let tickerMapPending: Promise<Map<string, TickerCikEntry>> | null = null;

const scoreCache = new Map<string, { data: CompositeScoreResponse; expiresAt: number }>();
const scorePending = new Map<string, Promise<CompositeScoreResponse>>();
const secFactsCache = new Map<string, { facts: SecCompanyFacts; submissions: SecSubmissions | null; expiresAt: number }>();
const fxRateCache = new Map<string, { rate: number | null; expiresAt: number }>();

/** Resets all in-memory caches used by compositeScoreService (for tests). */
export function resetCompositeScoreCache(): void {
  scoreCache.clear();
  scorePending.clear();
  secFactsCache.clear();
  fxRateCache.clear();
  tickerMapCache = null;
  tickerMapPending = null;
}

/** Clamps a numeric score into [0, 100]. */
export function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

/**
 * Maps a raw metric linearly where `zeroAt` -> 0 and `hundredAt` -> 100, clamped to [0, 100].
 * Works for both ascending (`zeroAt < hundredAt`) and descending (`zeroAt > hundredAt`) scales.
 */
export function scaleLinear(value: number, zeroAt: number, hundredAt: number): number {
  if (!Number.isFinite(value) || hundredAt === zeroAt) return 0;
  return clampScore(((value - zeroAt) / (hundredAt - zeroAt)) * 100);
}

/** FCF Yield (pct, e.g. 5.4 for 5.4%): 0% -> 0, 8%+ -> 100. */
export function scoreFcfYield(fcfYieldPct: number): number {
  return scaleLinear(fcfYieldPct, 0, 8);
}

/** ROIC (pct, e.g. 18.2 for 18.2%): 5% -> 0, 25%+ -> 100. */
export function scoreRoic(roicPct: number): number {
  return scaleLinear(roicPct, 5, 25);
}

/** Balance Sheet Safety (Net Debt / TTM FCF multiple): 5.0x+ -> 0, 0x or net cash -> 100. */
export function scoreBalanceSheetSafety(netDebtToFcf: number): number {
  return scaleLinear(netDebtToFcf, 5, 0);
}

/** Long-Term Trend (% distance vs 200-Day SMA): -15% -> 0, +10% -> 100. */
export function scoreLongTermTrend(pctVsSma200: number): number {
  return scaleLinear(pctVsSma200, -15, 10);
}

/**
 * Entry Momentum (14-Day RSI pullback curve):
 * - RSI <= 25 -> 40 pts
 * - 25 < RSI < 35 -> linear ramp 40 -> 100
 * - 35 <= RSI <= 45 -> peak 100 pts
 * - 45 < RSI < 70 -> linear taper 100 -> 20
 * - RSI >= 70 -> 20 pts
 */
export function scoreEntryMomentum(rsi14: number): number {
  if (!Number.isFinite(rsi14)) return 0;
  if (rsi14 <= 25) return 40;
  if (rsi14 < 35) return clampScore(40 + ((rsi14 - 25) / 10) * 60);
  if (rsi14 <= 45) return 100;
  if (rsi14 < 70) return clampScore(100 - ((rsi14 - 45) / 25) * 80);
  return 20;
}

function parseIsoDayMs(dateStr: string): number {
  return Date.parse(`${dateStr}T00:00:00Z`);
}

function daysBetween(startStr: string, endStr: string): number {
  return Math.round((parseIsoDayMs(endStr) - parseIsoDayMs(startStr)) / MS_PER_DAY);
}

function isValidIsoDate(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val);
}

function isAllowedForm(form?: string): boolean {
  if (!form) return true;
  return ALLOWED_FILING_FORMS.has(form.toUpperCase());
}

function pickPreferredFact(existing: SecFactItem | undefined, candidate: SecFactItem): SecFactItem {
  if (!existing) return candidate;
  const existingFiled = existing.filed || '';
  const candFiled = candidate.filed || '';
  if (candFiled !== existingFiled) {
    return candFiled > existingFiled ? candidate : existing;
  }
  const candIsAmended = (candidate.form || '').endsWith('/A');
  const existingIsAmended = (existing.form || '').endsWith('/A');
  if (candIsAmended !== existingIsAmended) {
    return candIsAmended ? candidate : existing;
  }
  return candidate;
}

/**
 * Computes TTM (Trailing Twelve Months) from SEC EDGAR duration facts using:
 * `Latest Annual + Current YTD - Prior Year Same-Period YTD`.
 * Falls back to `Latest Annual` when no newer YTD filing exists.
 */
export function computeTtmFromFacts(
  items: SecFactItem[]
): { value: number; asOfEnd: string; filed?: string; method: 'annual' | 'ytd_adjusted' } | null {
  if (!Array.isArray(items) || items.length === 0) return null;

  // Deduplicate by (start, end) keeping the most recently filed fact.
  const deduped = new Map<string, SecFactItem>();
  for (const item of items) {
    if (
      !item ||
      typeof item.val !== 'number' ||
      !Number.isFinite(item.val) ||
      !isValidIsoDate(item.start) ||
      !isValidIsoDate(item.end) ||
      !isAllowedForm(item.form)
    ) {
      continue;
    }
    const key = `${item.start}_${item.end}`;
    deduped.set(key, pickPreferredFact(deduped.get(key), item));
  }

  const facts = Array.from(deduped.values()).map((f) => ({
    ...f,
    days: daysBetween(f.start!, f.end),
  }));

  // Annual periods: roughly 1 fiscal year (~330 to 385 days)
  const annuals = facts
    .filter((f) => f.days >= 330 && f.days <= 385)
    .sort((a, b) => b.end.localeCompare(a.end) || (b.filed || '').localeCompare(a.filed || ''));

  if (annuals.length === 0) {
    return null;
  }

  const latestAnnual = annuals[0];
  const latestAnnualEndMs = parseIsoDayMs(latestAnnual.end);

  // Look for YTD periods after the latest annual period end that start near the new fiscal year start.
  const newerYtdCandidates = facts
    .filter((f) => {
      if (f.end <= latestAnnual.end) return false;
      if (f.days < 60 || f.days >= 325) return false;
      const startGapDays = Math.round((parseIsoDayMs(f.start!) - latestAnnualEndMs) / MS_PER_DAY);
      return startGapDays >= -7 && startGapDays <= 14;
    })
    .sort((a, b) => b.end.localeCompare(a.end) || b.days - a.days);

  if (newerYtdCandidates.length === 0) {
    return {
      value: latestAnnual.val,
      asOfEnd: latestAnnual.end,
      filed: latestAnnual.filed,
      method: 'annual',
    };
  }

  const currentYtd = newerYtdCandidates[0];
  const currentYtdEndMs = parseIsoDayMs(currentYtd.end);

  // Find prior-year same-period YTD (~365 days earlier, similar duration).
  const priorYtdCandidates = facts
    .filter((f) => {
      if (f.end >= currentYtd.end) return false;
      const endDiffDays = Math.round((currentYtdEndMs - parseIsoDayMs(f.end)) / MS_PER_DAY);
      if (endDiffDays < 335 || endDiffDays > 395) return false;
      return Math.abs(f.days - currentYtd.days) <= 20;
    })
    .sort((a, b) => {
      const aEndDiff = Math.abs(Math.round((currentYtdEndMs - parseIsoDayMs(a.end)) / MS_PER_DAY) - 365);
      const bEndDiff = Math.abs(Math.round((currentYtdEndMs - parseIsoDayMs(b.end)) / MS_PER_DAY) - 365);
      const aDurDiff = Math.abs(a.days - currentYtd.days);
      const bDurDiff = Math.abs(b.days - currentYtd.days);
      return aDurDiff + aEndDiff - (bDurDiff + bEndDiff);
    });

  if (priorYtdCandidates.length === 0) {
    return {
      value: latestAnnual.val,
      asOfEnd: latestAnnual.end,
      filed: latestAnnual.filed,
      method: 'annual',
    };
  }

  const priorYtd = priorYtdCandidates[0];
  const ttmValue = latestAnnual.val + currentYtd.val - priorYtd.val;
  return {
    value: ttmValue,
    asOfEnd: currentYtd.end,
    filed: currentYtd.filed,
    method: 'ytd_adjusted',
  };
}

/**
 * Extracts the latest instant (or balance-sheet) value from a list of SEC facts.
 */
export function getLatestInstantFact(
  items: SecFactItem[]
): { value: number; end: string; filed?: string } | null {
  if (!Array.isArray(items) || items.length === 0) return null;

  const deduped = new Map<string, SecFactItem>();
  for (const item of items) {
    if (
      !item ||
      typeof item.val !== 'number' ||
      !Number.isFinite(item.val) ||
      !isValidIsoDate(item.end) ||
      !isAllowedForm(item.form)
    ) {
      continue;
    }
    deduped.set(item.end, pickPreferredFact(deduped.get(item.end), item));
  }

  const sorted = Array.from(deduped.values()).sort(
    (a, b) => b.end.localeCompare(a.end) || (b.filed || '').localeCompare(a.filed || '')
  );

  if (sorted.length === 0) return null;
  return {
    value: sorted[0].val,
    end: sorted[0].end,
    filed: sorted[0].filed,
  };
}

/**
 * Extracts the latest diluted (or basic) share count fact and applies post-filing stock split adjustments.
 */
export function extractSplitAdjustedShareCount(
  facts: SecCompanyFacts,
  splits: SplitEvent[]
): { rawShares: number; adjustedShares: number; multiplier: number; filed?: string; end: string } | null {
  const shareCandidates: Array<{ namespace: string; tag: string; preferShortestPeriod: boolean }> = [
    { namespace: 'us-gaap', tag: 'WeightedAverageNumberOfDilutedSharesOutstanding', preferShortestPeriod: true },
    { namespace: 'ifrs-full', tag: 'AdjustedWeightedAverageShares', preferShortestPeriod: true },
    { namespace: 'ifrs-full', tag: 'WeightedAverageShares', preferShortestPeriod: true },
    { namespace: 'us-gaap', tag: 'WeightedAverageNumberOfSharesOutstandingBasic', preferShortestPeriod: true },
    { namespace: 'dei', tag: 'EntityCommonStockSharesOutstanding', preferShortestPeriod: false },
    { namespace: 'us-gaap', tag: 'CommonStockSharesOutstanding', preferShortestPeriod: false },
  ];

  let best: { val: number; end: string; filed?: string; priority: number } | null = null;

  shareCandidates.forEach((cand, idx) => {
    const tagNode = facts.facts?.[cand.namespace]?.[cand.tag];
    const items = tagNode?.units?.shares;
    if (!Array.isArray(items) || items.length === 0) return;

    const valid = items.filter(
      (i) =>
        i &&
        typeof i.val === 'number' &&
        Number.isFinite(i.val) &&
        i.val > 0 &&
        isValidIsoDate(i.end) &&
        isAllowedForm(i.form)
    );
    if (valid.length === 0) return;

    // Sort by most recent end date, then most recent filed date, then shortest duration (standalone quarter).
    valid.sort((a, b) => {
      const endCmp = b.end.localeCompare(a.end);
      if (endCmp !== 0) return endCmp;
      const filedCmp = (b.filed || '').localeCompare(a.filed || '');
      if (filedCmp !== 0) return filedCmp;
      if (cand.preferShortestPeriod && a.start && b.start) {
        return daysBetween(a.start, a.end) - daysBetween(b.start, b.end);
      }
      return 0;
    });

    const top = valid[0];
    if (!best || top.end > best.end || (top.end === best.end && idx < best.priority)) {
      best = { val: top.val, end: top.end, filed: top.filed, priority: idx };
    }
  });

  if (!best) return null;

  const chosen = best as { val: number; end: string; filed?: string };
  const referenceDateStr = chosen.filed && isValidIsoDate(chosen.filed) ? chosen.filed : chosen.end;
  let multiplier = 1;
  for (const split of splits) {
    if (split.dateStr > referenceDateStr && Number.isFinite(split.ratio) && split.ratio > 0) {
      multiplier *= split.ratio;
    }
  }

  return {
    rawShares: chosen.val,
    adjustedShares: chosen.val * multiplier,
    multiplier,
    filed: chosen.filed,
    end: chosen.end,
  };
}

function getFactUnitsForTags(
  facts: SecCompanyFacts,
  namespaces: string[],
  tags: string[],
  preferredCurrency?: string
): Array<{ tag: string; currency: string; items: SecFactItem[] }> {
  const results: Array<{ tag: string; currency: string; items: SecFactItem[] }> = [];
  for (const tag of tags) {
    for (const ns of namespaces) {
      const units = facts.facts?.[ns]?.[tag]?.units;
      if (!units) continue;
      const unitKeys = Object.keys(units).filter((u) => u !== 'shares' && u !== 'pure');
      if (unitKeys.length === 0) continue;

      const chosenUnit =
        (preferredCurrency && units[preferredCurrency] ? preferredCurrency : undefined) ||
        (units.USD ? 'USD' : unitKeys[0]);
      const items = units[chosenUnit];
      if (Array.isArray(items) && items.length > 0) {
        results.push({ tag, currency: chosenUnit, items });
        break;
      }
    }
  }
  return results;
}

function resolveBestTtmTag(
  facts: SecCompanyFacts,
  namespaces: string[],
  tags: string[],
  preferredCurrency?: string
): { value: number; asOfEnd: string; filed?: string; currency: string } | null {
  const candidates = getFactUnitsForTags(facts, namespaces, tags, preferredCurrency);
  let best: { value: number; asOfEnd: string; filed?: string; currency: string; priority: number } | null = null;

  candidates.forEach((cand, idx) => {
    const ttm = computeTtmFromFacts(cand.items);
    if (!ttm) return;
    if (!best || ttm.asOfEnd > best.asOfEnd || (ttm.asOfEnd === best.asOfEnd && idx < best.priority)) {
      best = { ...ttm, currency: cand.currency, priority: idx };
    }
  });

  if (!best) return null;
  const { value, asOfEnd, filed, currency } = best;
  return { value, asOfEnd, filed, currency };
}

function resolveBestInstantTag(
  facts: SecCompanyFacts,
  namespaces: string[],
  tags: string[],
  preferredCurrency?: string
): { value: number; end: string; currency: string } | null {
  const candidates = getFactUnitsForTags(facts, namespaces, tags, preferredCurrency);
  let best: { value: number; end: string; currency: string; priority: number } | null = null;

  candidates.forEach((cand, idx) => {
    const instant = getLatestInstantFact(cand.items);
    if (!instant) return;
    if (!best || instant.end > best.end || (instant.end === best.end && idx < best.priority)) {
      best = { ...instant, currency: cand.currency, priority: idx };
    }
  });

  if (!best) return null;
  const { value, end, currency } = best;
  return { value, end, currency };
}

/**
 * Checks whether an entity belongs to Financials or REITs based on SEC SIC code / description.
 * SIC 6000–6799 covers Finance, Insurance, and Real Estate (including Banks & REITs).
 */
export function detectFinancialOrReit(sic?: string, sicDescription?: string): {
  isFinancialOrReit: boolean;
  isBankOrInsurer: boolean;
} {
  const sicNum = sic ? parseInt(sic, 10) : NaN;
  const desc = (sicDescription || '').toUpperCase();

  const sicInFinancialRange = Number.isFinite(sicNum) && sicNum >= 6000 && sicNum <= 6799;
  const descMatches =
    desc.includes('REAL ESTATE') ||
    desc.includes('REIT') ||
    desc.includes('BANKS') ||
    desc.includes('BANKING') ||
    desc.includes('INSURANCE') ||
    desc.includes('SAVINGS INSTITUTION') ||
    desc.includes('SECURITY BROKERS') ||
    desc.includes('INVESTMENT ADVICE') ||
    desc.includes('CREDIT INSTITUTION');

  const isFinancialOrReit = sicInFinancialRange || descMatches;
  const isBankOrInsurer =
    (Number.isFinite(sicNum) && sicNum >= 6000 && sicNum <= 6499) ||
    desc.includes('BANKS') ||
    desc.includes('INSURANCE') ||
    desc.includes('SAVINGS INSTITUTION') ||
    desc.includes('SECURITY BROKERS');

  return { isFinancialOrReit, isBankOrInsurer };
}

function isLikelyNonUsExchangeTicker(symbol: string): boolean {
  if (symbol.startsWith('^') || symbol.includes('=')) return true;
  // Standard US share classes like BRK.B or BF.B have a single-letter suffix;
  // foreign exchange suffixes are typically .DE, .AS, .L, .PA, .MI, .HK, .TO, .SW, .SG, .XD, etc.
  const dotIdx = symbol.lastIndexOf('.');
  if (dotIdx === -1) return false;
  const suffix = symbol.slice(dotIdx + 1);
  if (suffix.length === 1 && ['A', 'B', 'C'].includes(suffix)) return false;
  return true;
}

async function getTickerCikMap(forceRefresh = false): Promise<Map<string, TickerCikEntry>> {
  const now = Date.now();
  if (!forceRefresh && tickerMapCache && now < tickerMapCache.expiresAt) {
    return tickerMapCache.map;
  }
  if (!forceRefresh && tickerMapPending) {
    return tickerMapPending;
  }

  tickerMapPending = (async () => {
    try {
      const res = await axios.get('https://www.sec.gov/files/company_tickers.json', {
        timeout: watchlistConfig.httpTimeoutMs + 4000,
        headers: SEC_HEADERS,
      });
      const map = new Map<string, TickerCikEntry>();
      const raw = res.data || {};
      for (const entry of Object.values(raw) as any[]) {
        if (!entry || !entry.ticker || entry.cik_str === undefined) continue;
        const ticker = String(entry.ticker).trim().toUpperCase();
        const cik = String(entry.cik_str).padStart(10, '0');
        const title = String(entry.title || ticker);
        map.set(ticker, { cik, title });
      }
      tickerMapCache = { map, expiresAt: Date.now() + SEC_TICKERS_CACHE_TTL_MS };
      return map;
    } finally {
      tickerMapPending = null;
    }
  })();

  return tickerMapPending;
}

async function fetchSecDataForTicker(
  symbol: string,
  forceRefresh = false
): Promise<{ cik: string; title: string; facts: SecCompanyFacts; submissions: SecSubmissions | null } | null> {
  if (isLikelyNonUsExchangeTicker(symbol)) {
    return null;
  }

  const map = await getTickerCikMap(forceRefresh);
  const candidates = [symbol, symbol.replace(/\./g, '-')];
  let match: TickerCikEntry | undefined;
  for (const cand of candidates) {
    match = map.get(cand);
    if (match) break;
  }
  if (!match) {
    return null;
  }

  const now = Date.now();
  const cached = secFactsCache.get(match.cik);
  if (!forceRefresh && cached && now < cached.expiresAt) {
    recordSourceCache('sec_edgar', cached.expiresAt - SEC_FACTS_CACHE_TTL_MS, SEC_FACTS_CACHE_TTL_MS);
    return { cik: match.cik, title: match.title, facts: cached.facts, submissions: cached.submissions };
  }

  let factsRes;
  let submissionsRes;
  try {
    [factsRes, submissionsRes] = await Promise.all([
      axios.get<SecCompanyFacts>(`https://data.sec.gov/api/xbrl/companyfacts/CIK${match.cik}.json`, {
        timeout: watchlistConfig.httpTimeoutMs + 6000,
        headers: SEC_HEADERS,
      }),
      axios
        .get<SecSubmissions>(`https://data.sec.gov/submissions/CIK${match.cik}.json`, {
          timeout: watchlistConfig.httpTimeoutMs + 4000,
          headers: SEC_HEADERS,
        })
        .catch(() => null),
    ]);
    recordSourceSuccess('sec_edgar', {
      cacheAt: Date.now(),
      cacheTtlMs: SEC_FACTS_CACHE_TTL_MS,
      latencyMs: Date.now() - now,
    });
  } catch (secErr) {
    recordSourceError('sec_edgar', secErr, { degraded: true });
    throw secErr;
  }

  const facts = factsRes.data;
  const submissions = submissionsRes?.data || null;

  secFactsCache.set(match.cik, {
    facts,
    submissions,
    expiresAt: Date.now() + SEC_FACTS_CACHE_TTL_MS,
  });

  return { cik: match.cik, title: match.title, facts, submissions };
}

async function fetchYahooMarketSnapshot(symbol: string): Promise<YahooMarketSnapshot> {
  const cleanSym = symbol.trim().toUpperCase();
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(cleanSym)}?range=2y&interval=1d&events=splits`;
  const res = await axios.get(url, {
    timeout: watchlistConfig.httpTimeoutMs + 4000,
    headers: YAHOO_HEADERS,
  });

  const result = res.data?.chart?.result?.[0];
  if (!result) {
    throw new Error(`No market history available for ${cleanSym}`);
  }

  const meta = result.meta || {};
  const rawCloses = (result.indicators?.quote?.[0]?.close as (number | null)[] | undefined) || [];
  const closes = rawCloses.filter((c): c is number => typeof c === 'number' && Number.isFinite(c) && c > 0);

  const regularPrice =
    typeof meta.regularMarketPrice === 'number' && Number.isFinite(meta.regularMarketPrice) && meta.regularMarketPrice > 0
      ? meta.regularMarketPrice
      : closes.length > 0
        ? closes[closes.length - 1]
        : null;

  const rawSplits = result.events?.splits || {};
  const splits: SplitEvent[] = Object.values(rawSplits)
    .map((s: any) => {
      const dateSec = typeof s?.date === 'number' ? s.date : NaN;
      const numerator = typeof s?.numerator === 'number' ? s.numerator : NaN;
      const denominator = typeof s?.denominator === 'number' ? s.denominator : NaN;
      if (!Number.isFinite(dateSec) || !Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
        return null;
      }
      const dateMs = dateSec * 1000;
      const dateStr = new Date(dateMs).toISOString().slice(0, 10);
      return {
        dateMs,
        dateStr,
        numerator,
        denominator,
        ratio: numerator / denominator,
      };
    })
    .filter((s): s is SplitEvent => s !== null)
    .sort((a, b) => a.dateMs - b.dateMs);

  return {
    symbol: cleanSym,
    companyName: meta.longName || meta.shortName || cleanSym,
    currency: meta.currency || (cleanSym.includes('.') ? 'EUR' : 'USD'),
    instrumentType: meta.instrumentType,
    price: regularPrice,
    closes,
    splits,
  };
}

async function getFxRateToTarget(fromCurrency: string, toCurrency: string): Promise<number | null> {
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();
  if (from === to) return 1;

  const pair = `${from}${to}=X`;
  const now = Date.now();
  const cached = fxRateCache.get(pair);
  if (cached && now < cached.expiresAt) {
    return cached.rate;
  }

  try {
    const res = await axios.get(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(pair)}?range=5d&interval=1d`,
      { timeout: watchlistConfig.httpTimeoutMs, headers: YAHOO_HEADERS }
    );
    const metaPrice = res.data?.chart?.result?.[0]?.meta?.regularMarketPrice;
    const rate = typeof metaPrice === 'number' && Number.isFinite(metaPrice) && metaPrice > 0 ? metaPrice : null;
    fxRateCache.set(pair, { rate, expiresAt: Date.now() + FX_CACHE_TTL_MS });
    return rate;
  } catch {
    fxRateCache.set(pair, { rate: null, expiresAt: Date.now() + 5 * 60 * 1000 });
    return null;
  }
}

/**
 * Pure calculation core taking pre-fetched Yahoo snapshot + optional SEC EDGAR data.
 * Exported for deterministic unit testing.
 */
export function buildCompositeScoreResult(params: {
  symbol: string;
  market: YahooMarketSnapshot | null;
  secData: {
    cik?: string;
    title?: string;
    facts: SecCompanyFacts;
    submissions: SecSubmissions | null;
  } | null;
  fxRateToQuoteCurrency?: number | null;
  cached?: boolean;
}): CompositeScoreResponse {
  const { symbol, market, secData, fxRateToQuoteCurrency, cached = false } = params;
  const cleanSym = symbol.trim().toUpperCase();
  const nowIso = new Date().toISOString();
  const notices: string[] = [];

  const price = market?.price ?? null;
  const currency = market?.currency || 'USD';
  const companyName = secData?.submissions?.name || market?.companyName || secData?.title || cleanSym;
  const instrumentType = (market?.instrumentType || '').toUpperCase();
  const isEtfOrIndex = instrumentType === 'ETF' || instrumentType === 'MUTUALFUND' || instrumentType === 'INDEX';

  // ── 1. Technicals (Long-Term Trend & Entry Momentum) ──
  const closes = market?.closes || [];
  let sma200: number | null = null;
  let pctVsSma200: number | null = null;
  let trendScore: number | null = null;

  if (closes.length >= 200 && price !== null && price > 0) {
    const last200 = closes.slice(-200);
    sma200 = last200.reduce((sum, val) => sum + val, 0) / 200;
    if (sma200 > 0) {
      pctVsSma200 = ((price - sma200) / sma200) * 100;
      trendScore = scoreLongTermTrend(pctVsSma200);
    }
  } else if (!market) {
    notices.push('Market price history is currently unavailable.');
  } else {
    notices.push(`Insufficient trading history (${closes.length}/200 daily closes) for 200-Day SMA.`);
  }

  let rsi14: number | null = null;
  let momentumScore: number | null = null;
  if (closes.length >= 15) {
    rsi14 = calculateRSI(closes, 14);
    momentumScore = scoreEntryMomentum(rsi14);
  } else if (market) {
    notices.push('Insufficient daily closes for 14-Day RSI.');
  }

  // ── 2. Fundamentals from SEC EDGAR ──
  const sic = secData?.submissions?.sic;
  const sicDescription = secData?.submissions?.sicDescription;
  const { isFinancialOrReit, isBankOrInsurer } = detectFinancialOrReit(sic, sicDescription);

  const hasSecFilings = Boolean(secData?.facts?.facts);
  if (!hasSecFilings) {
    if (isEtfOrIndex) {
      notices.push('ETFs and indices do not file SEC EDGAR financial statements; score reflects technical factors only.');
    } else if (isLikelyNonUsExchangeTicker(cleanSym)) {
      notices.push('Non-US exchange ticker without SEC EDGAR filings; fundamental metrics are shown as N/A.');
    } else {
      notices.push('No SEC EDGAR companyfacts filings found for this ticker; fundamental metrics are shown as N/A.');
    }
  } else if (isFinancialOrReit) {
    notices.push(
      `Financial / REIT entity${sicDescription ? ` (${sicDescription})` : ''}: ROIC and Net Debt / FCF do not apply and are excluded from weighting.`
    );
  }

  let ttmOcf: number | null = null;
  let ttmCapEx: number | null = null;
  let ttmFcf: number | null = null;
  let dilutedSharesRaw: number | null = null;
  let dilutedSharesSplitAdjusted: number | null = null;
  let splitMultiplierApplied = 1;
  let marketCap: number | null = null;
  let ttmOperatingIncome: number | null = null;
  let effectiveTaxRate: number | null = null;
  let nopat: number | null = null;
  let investedCapital: number | null = null;
  let totalDebt: number | null = null;
  let cashAndSti: number | null = null;
  let netDebt: number | null = null;
  let ttmInterestExpense: number | null = null;
  let asOfPeriodEnd: string | undefined;

  let fcfYieldPct: number | null = null;
  let fcfYieldScore: number | null = null;
  let fcfYieldNote: string | undefined;

  let roicPct: number | null = null;
  let roicScore: number | null = null;
  let roicNote: string | undefined;

  let netDebtToFcf: number | null = null;
  let safetyScore: number | null = null;
  let safetyNote: string | undefined;

  let interestCoverage: number | null = null;

  if (hasSecFilings && secData) {
    const facts = secData.facts;
    const namespaces = ['us-gaap', 'ifrs-full'];

    const ocfRes = resolveBestTtmTag(facts, namespaces, [
      'NetCashProvidedByUsedInOperatingActivities',
      'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations',
      'CashFlowsFromUsedInOperatingActivities',
    ]);
    const capexRes = resolveBestTtmTag(facts, namespaces, [
      'PaymentsToAcquirePropertyPlantAndEquipment',
      'PaymentsToAcquireProductiveAssets',
      'PaymentsToAcquireOtherPropertyPlantAndEquipment',
      'PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities',
    ]);

    const secCurrency = ocfRes?.currency || capexRes?.currency || 'USD';
    asOfPeriodEnd = ocfRes?.asOfEnd || capexRes?.asOfEnd;

    if (ocfRes) {
      ttmOcf = ocfRes.value;
      ttmCapEx = capexRes ? Math.abs(capexRes.value) : 0;
      if (!capexRes) {
        notices.push('CapEx XBRL tag not found; TTM FCF defaults CapEx to 0.');
      }
      ttmFcf = ttmOcf - ttmCapEx;
    } else {
      const directFcf = resolveBestTtmTag(facts, namespaces, ['FreeCashFlow']);
      if (directFcf) {
        ttmFcf = directFcf.value;
        asOfPeriodEnd = directFcf.asOfEnd;
      } else {
        fcfYieldNote = 'Missing Operating Cash Flow XBRL tag';
      }
    }

    const shareInfo = extractSplitAdjustedShareCount(facts, market?.splits || []);
    if (shareInfo) {
      dilutedSharesRaw = shareInfo.rawShares;
      dilutedSharesSplitAdjusted = shareInfo.adjustedShares;
      splitMultiplierApplied = shareInfo.multiplier;
      if (price !== null && price > 0) {
        marketCap = price * dilutedSharesSplitAdjusted;
      }
    } else {
      fcfYieldNote = fcfYieldNote || 'Missing diluted share count XBRL tag';
    }

    // FCF Yield (ensure currency alignment between SEC FCF and Market Cap)
    if (ttmFcf !== null && marketCap !== null && marketCap > 0) {
      const fx = secCurrency === currency ? 1 : fxRateToQuoteCurrency ?? null;
      if (fx !== null && fx > 0) {
        const fcfInQuoteCurrency = ttmFcf * fx;
        fcfYieldPct = (fcfInQuoteCurrency / marketCap) * 100;
        fcfYieldScore = scoreFcfYield(fcfYieldPct);
      } else {
        fcfYieldNote = `Currency mismatch (${secCurrency} vs ${currency})`;
        notices.push(`Could not align ${secCurrency} SEC filings with ${currency} quote price for FCF Yield.`);
      }
    }

    // Operating Income & Interest Expense (used for ROIC and Gate)
    const opIncRes = resolveBestTtmTag(
      facts,
      namespaces,
      [
        'OperatingIncomeLoss',
        'IncomeLossFromContinuingOperationsBeforeInterestAndTaxes',
        'ProfitLossFromOperatingActivities',
      ],
      secCurrency
    );
    const interestRes = resolveBestTtmTag(
      facts,
      namespaces,
      ['InterestExpense', 'InterestExpenseDebt', 'InterestAndDebtExpense', 'FinanceCosts'],
      secCurrency
    );
    const taxRes = resolveBestTtmTag(
      facts,
      namespaces,
      ['IncomeTaxExpenseBenefit', 'IncomeTaxExpenseContinuingOperations'],
      secCurrency
    );
    const pretaxRes = resolveBestTtmTag(
      facts,
      namespaces,
      [
        'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest',
        'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments',
        'ProfitLossBeforeTax',
      ],
      secCurrency
    );

    if (opIncRes) {
      ttmOperatingIncome = opIncRes.value;
    }
    if (interestRes) {
      ttmInterestExpense = Math.abs(interestRes.value);
    }

    if (ttmOperatingIncome !== null && ttmInterestExpense !== null && ttmInterestExpense > 0) {
      interestCoverage = ttmOperatingIncome / ttmInterestExpense;
    }

    if (!isFinancialOrReit) {
      // Balance sheet items for ROIC & Net Debt
      const debtCurrent = resolveBestInstantTag(facts, namespaces, ['DebtCurrent', 'ShortTermBorrowings'], secCurrency);
      const ltDebtCurrent = debtCurrent
        ? null
        : resolveBestInstantTag(facts, namespaces, ['LongTermDebtCurrent'], secCurrency);
      const ltDebtNoncurrent = resolveBestInstantTag(
        facts,
        namespaces,
        ['LongTermDebtNoncurrent', 'LongTermDebtAndCapitalLeaseObligations', 'LongTermDebt', 'NoncurrentBorrowings'],
        secCurrency
      );

      const stDebtVal = (debtCurrent?.value || 0) + (ltDebtCurrent?.value || 0);
      const ltDebtVal = ltDebtNoncurrent?.value || 0;
      const hasAnyDebtTag = Boolean(debtCurrent || ltDebtCurrent || ltDebtNoncurrent);
      totalDebt = hasAnyDebtTag ? stDebtVal + ltDebtVal : 0;

      const cashCombined = resolveBestInstantTag(
        facts,
        namespaces,
        ['CashCashEquivalentsAndShortTermInvestments'],
        secCurrency
      );
      if (cashCombined) {
        cashAndSti = cashCombined.value;
      } else {
        const cashOnly = resolveBestInstantTag(
          facts,
          namespaces,
          ['CashAndCashEquivalentsAtCarryingValue', 'CashAndCashEquivalents'],
          secCurrency
        );
        const stiOnly = resolveBestInstantTag(
          facts,
          namespaces,
          ['ShortTermInvestments', 'MarketableSecuritiesCurrent', 'AvailableForSaleSecuritiesCurrent'],
          secCurrency
        );
        if (cashOnly || stiOnly) {
          cashAndSti = (cashOnly?.value || 0) + (stiOnly?.value || 0);
        }
      }

      if (cashAndSti !== null) {
        netDebt = totalDebt - cashAndSti;
      }

      const equityRes = resolveBestInstantTag(
        facts,
        namespaces,
        [
          'StockholdersEquity',
          'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest',
          'Equity',
        ],
        secCurrency
      );

      // ROIC = NOPAT / Invested Capital
      if (ttmOperatingIncome !== null && equityRes && cashAndSti !== null) {
        let taxRate = 0.21;
        if (taxRes && pretaxRes && pretaxRes.value > 0) {
          taxRate = Math.max(0, Math.min(0.5, taxRes.value / pretaxRes.value));
        }
        effectiveTaxRate = taxRate;
        nopat = ttmOperatingIncome * (1 - taxRate);
        investedCapital = totalDebt + equityRes.value - cashAndSti;

        if (investedCapital > 0) {
          roicPct = (nopat / investedCapital) * 100;
          roicScore = scoreRoic(roicPct);
        } else {
          roicNote = 'Invested Capital <= 0';
          notices.push('Invested Capital is zero or negative; ROIC is marked N/A.');
        }
      } else {
        roicNote = 'Missing EBIT, Equity, or Cash XBRL tags';
      }

      // Balance Sheet Safety = Net Debt / TTM FCF
      if (netDebt !== null && ttmFcf !== null) {
        if (ttmFcf > 0) {
          netDebtToFcf = netDebt / ttmFcf;
          safetyScore = scoreBalanceSheetSafety(netDebtToFcf);
        } else if (netDebt <= 0) {
          netDebtToFcf = 0;
          safetyScore = 100;
          safetyNote = 'Net Cash (TTM FCF <= 0)';
        } else {
          netDebtToFcf = null;
          safetyScore = 0;
          safetyNote = 'Net Debt with non-positive TTM FCF';
        }
      } else {
        safetyNote = 'Missing Balance Sheet or FCF XBRL tags';
      }
    } else {
      roicNote = 'N/A for Financial / REIT';
      safetyNote = 'N/A for Financial / REIT';
    }
  }

  // ── 3. Disqualification Gate ──
  const gateReasons: string[] = [];
  if (!hasSecFilings) {
    // No SEC fundamentals -> gate cannot evaluate SEC cash flow / interest coverage
  } else {
    if (ttmFcf !== null && ttmFcf <= 0) {
      gateReasons.push('TTM FCF ≤ 0');
    }
    if (!isBankOrInsurer && interestCoverage !== null && interestCoverage <= 3) {
      gateReasons.push(`Interest Coverage ${interestCoverage.toFixed(1)}x ≤ 3.0x`);
    }
  }

  const gate: CompositeScoreGate = !hasSecFilings
    ? {
        passed: true,
        status: 'NOT_APPLICABLE',
        reasons: ['SEC EDGAR fundamentals unavailable'],
        ttmFcf,
        interestCoverage,
      }
    : {
        passed: gateReasons.length === 0,
        status: gateReasons.length === 0 ? 'PASSED' : 'FAILED',
        reasons: gateReasons,
        ttmFcf,
        interestCoverage,
      };

  // ── 4. Assemble Factors & Re-normalize Weights Across Available Metrics ──
  const rawFactors: Array<{
    key: CompositeFactorKey;
    rawValue: number | null;
    rawDisplay: string;
    subScore: number | null;
    note?: string;
  }> = [
    {
      key: 'fcfYield',
      rawValue: fcfYieldPct !== null ? Number(fcfYieldPct.toFixed(2)) : null,
      rawDisplay: fcfYieldPct !== null ? `${fcfYieldPct.toFixed(1)}%` : 'N/A',
      subScore: fcfYieldScore !== null ? Number(fcfYieldScore.toFixed(1)) : null,
      note: fcfYieldNote,
    },
    {
      key: 'roic',
      rawValue: roicPct !== null ? Number(roicPct.toFixed(2)) : null,
      rawDisplay: roicPct !== null ? `${roicPct.toFixed(1)}%` : 'N/A',
      subScore: roicScore !== null ? Number(roicScore.toFixed(1)) : null,
      note: roicNote,
    },
    {
      key: 'balanceSheetSafety',
      rawValue: netDebtToFcf !== null ? Number(netDebtToFcf.toFixed(2)) : null,
      rawDisplay:
        netDebtToFcf !== null
          ? netDebtToFcf <= 0
            ? `${netDebtToFcf.toFixed(1)}x (Net Cash)`
            : `${netDebtToFcf.toFixed(1)}x`
          : safetyScore === 0 && safetyNote
            ? 'Neg FCF'
            : 'N/A',
      subScore: safetyScore !== null ? Number(safetyScore.toFixed(1)) : null,
      note: safetyNote,
    },
    {
      key: 'longTermTrend',
      rawValue: pctVsSma200 !== null ? Number(pctVsSma200.toFixed(2)) : null,
      rawDisplay:
        pctVsSma200 !== null
          ? `${pctVsSma200 >= 0 ? '+' : ''}${pctVsSma200.toFixed(1)}% vs 200 SMA`
          : 'N/A',
      subScore: trendScore !== null ? Number(trendScore.toFixed(1)) : null,
    },
    {
      key: 'entryMomentum',
      rawValue: rsi14 !== null ? Number(rsi14.toFixed(2)) : null,
      rawDisplay: rsi14 !== null ? `RSI ${rsi14.toFixed(1)}` : 'N/A',
      subScore: momentumScore !== null ? Number(momentumScore.toFixed(1)) : null,
    },
  ];

  const availableBaseWeightSum = rawFactors.reduce(
    (sum, f) => (f.subScore !== null ? sum + BASE_WEIGHTS[f.key] : sum),
    0
  );

  let weightedTotal = 0;
  const factors: CompositeScoreFactor[] = rawFactors.map((f) => {
    const baseWeight = BASE_WEIGHTS[f.key];
    const available = f.subScore !== null && availableBaseWeightSum > 0;
    const effectiveWeight = available ? baseWeight / availableBaseWeightSum : 0;
    const weightedPoints = available && f.subScore !== null ? f.subScore * effectiveWeight : null;
    if (weightedPoints !== null) {
      weightedTotal += weightedPoints;
    }

    return {
      key: f.key,
      name: FACTOR_NAMES[f.key],
      baseWeight,
      effectiveWeight: Number(effectiveWeight.toFixed(4)),
      rawValue: f.rawValue,
      rawDisplay: f.rawDisplay,
      subScore: f.subScore,
      weightedPoints: weightedPoints !== null ? Number(weightedPoints.toFixed(1)) : null,
      available,
      ...(f.note ? { note: f.note } : {}),
    };
  });

  const compositeScore = availableBaseWeightSum > 0 ? Math.round(clampScore(weightedTotal)) : null;
  const scoreTier: CompositeScoreResponse['scoreTier'] =
    compositeScore === null
      ? 'unavailable'
      : compositeScore >= 70
        ? 'high'
        : compositeScore >= 40
          ? 'medium'
          : 'low';

  return {
    symbol: cleanSym,
    companyName,
    price,
    currency,
    lastUpdated: nowIso,
    cached,
    compositeScore,
    scoreTier,
    gate,
    factors,
    isFinancialOrReit,
    hasSecFilings,
    ...(secData?.cik ? { cik: secData.cik } : {}),
    ...(sic ? { sic } : {}),
    ...(sicDescription ? { sicDescription } : {}),
    notices,
    fundamentalsSummary: {
      ttmOperatingCashFlow: ttmOcf,
      ttmCapEx,
      ttmFcf,
      dilutedSharesRaw,
      dilutedSharesSplitAdjusted,
      splitMultiplierApplied,
      marketCap,
      ttmOperatingIncome,
      effectiveTaxRate,
      nopat,
      investedCapital,
      totalDebt,
      cashAndShortTermInvestments: cashAndSti,
      netDebt,
      ttmInterestExpense,
      sma200,
      rsi14,
      ...(asOfPeriodEnd ? { asOfPeriodEnd } : {}),
    },
  };
}

/**
 * Fetches SEC EDGAR + Yahoo Finance market history and computes the Composite Score for a ticker.
 * Uses in-memory caching (15m TTL) unless `forceRefresh=true`.
 */
export async function getCompositeScore(
  symbol: string,
  forceRefresh: boolean = false
): Promise<CompositeScoreResponse> {
  const cleanSym = symbol.trim().toUpperCase();
  if (!cleanSym) {
    throw new Error('Symbol is required');
  }

  const now = Date.now();
  const cachedEntry = scoreCache.get(cleanSym);
  if (!forceRefresh && cachedEntry && now < cachedEntry.expiresAt) {
    return {
      ...cachedEntry.data,
      cached: true,
    };
  }

  if (!forceRefresh) {
    const inFlight = scorePending.get(cleanSym);
    if (inFlight) return inFlight;
  }

  const request = (async (): Promise<CompositeScoreResponse> => {
    const [marketResult, secResult] = await Promise.allSettled([
      fetchYahooMarketSnapshot(cleanSym),
      fetchSecDataForTicker(cleanSym, forceRefresh),
    ]);

    const market = marketResult.status === 'fulfilled' ? marketResult.value : null;
    const secData = secResult.status === 'fulfilled' ? secResult.value : null;

    if (!market && !secData) {
      throw new Error(`Unable to fetch market or fundamental data for ${cleanSym}`);
    }

    let fxRateToQuoteCurrency: number | null = 1;
    if (secData && market) {
      // Detect reporting currency from Operating Cash Flow or Revenue unit
      const ocfUnits = secData.facts.facts?.['us-gaap']?.NetCashProvidedByUsedInOperatingActivities?.units ||
        secData.facts.facts?.['ifrs-full']?.CashFlowsFromUsedInOperatingActivities?.units;
      const unitKeys = ocfUnits ? Object.keys(ocfUnits).filter((u) => u !== 'shares' && u !== 'pure') : [];
      const secCurrency = unitKeys.includes('USD') ? 'USD' : unitKeys[0] || 'USD';
      if (secCurrency !== market.currency) {
        fxRateToQuoteCurrency = await getFxRateToTarget(secCurrency, market.currency);
      }
    }

    const result = buildCompositeScoreResult({
      symbol: cleanSym,
      market,
      secData,
      fxRateToQuoteCurrency,
      cached: false,
    });

    scoreCache.set(cleanSym, {
      data: result,
      expiresAt: Date.now() + SCORE_CACHE_TTL_MS,
    });

    return result;
  })();

  scorePending.set(cleanSym, request);
  try {
    return await request;
  } finally {
    scorePending.delete(cleanSym);
  }
}
