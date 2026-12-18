import axios from 'axios';
import fs from 'fs';
import path from 'path';
import {
  CentralBankCode,
  CentralBankHistoryPoint,
  CentralBankInfo,
  CentralBankYieldsResponse,
} from '../types';

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const SNAPSHOT_FILE = path.join(DATA_DIR, 'central-bank-yields-cache.json');
const CACHE_TTL_MS = Number(process.env.MACRO_CACHE_TTL_MS) || 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = Number(process.env.BIS_REQUEST_TIMEOUT_MS) || 12000;

interface CentralBankDefinition {
  code: CentralBankCode;
  shortName: string;
  name: string;
  currency: string;
  color: string;
}

export const CENTRAL_BANK_DEFINITIONS: CentralBankDefinition[] = [
  { code: 'US', shortName: 'Fed', name: 'Federal Reserve', currency: 'USD', color: '#3B82F6' },
  { code: 'XM', shortName: 'BCE', name: 'Banca Centrală Europeană', currency: 'EUR', color: '#10B981' },
  { code: 'GB', shortName: 'BoE', name: 'Bank of England', currency: 'GBP', color: '#A855F7' },
  { code: 'JP', shortName: 'BoJ', name: 'Bank of Japan', currency: 'JPY', color: '#F59E0B' },
  { code: 'CH', shortName: 'SNB', name: 'Swiss National Bank', currency: 'CHF', color: '#06B6D4' },
  { code: 'CA', shortName: 'BoC', name: 'Bank of Canada', currency: 'CAD', color: '#EC4899' },
  { code: 'AU', shortName: 'RBA', name: 'Reserve Bank of Australia', currency: 'AUD', color: '#F97316' },
  { code: 'RO', shortName: 'BNR', name: 'Banca Națională a României', currency: 'RON', color: '#EF4444' },
];

let inMemoryCache: {
  data: CentralBankYieldsResponse;
  timestamp: number;
} | null = null;

let fetchPromise: Promise<CentralBankYieldsResponse> | null = null;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function saveDiskSnapshot(data: CentralBankYieldsResponse): void {
  try {
    ensureDataDir();
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.warn('[centralBankYieldsService] Nu s-a putut salva snapshot-ul local pe disc:', err);
  }
}

function loadDiskSnapshot(): CentralBankYieldsResponse | null {
  try {
    if (fs.existsSync(SNAPSHOT_FILE)) {
      const raw = fs.readFileSync(SNAPSHOT_FILE, 'utf-8');
      return JSON.parse(raw) as CentralBankYieldsResponse;
    }
  } catch (err) {
    console.warn('[centralBankYieldsService] Nu s-a putut citi snapshot-ul local pe disc:', err);
  }
  return null;
}

/**
 * Parseaza o linie CSV respectand ghilimelele (RFC 4180).
 */
export function parseCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur);
  return cols;
}

/**
 * Parseaza raspunsul CSV de la BIS (WS_CBPOL) intr-o harta pe cod de banca centrala si data.
 */
export function parseBisPolicyRatesCsv(
  csvContent: string
): Map<CentralBankCode, Map<string, number>> {
  const byBank = new Map<CentralBankCode, Map<string, number>>();
  const validCodes = new Set<string>(CENTRAL_BANK_DEFINITIONS.map((b) => b.code));

  const lines = csvContent.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return byBank;
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const areaIdx = headers.indexOf('REF_AREA');
  const periodIdx = headers.indexOf('TIME_PERIOD');
  const valueIdx = headers.indexOf('OBS_VALUE');

  if (areaIdx === -1 || periodIdx === -1 || valueIdx === -1) {
    throw new Error('Format CSV BIS invalid: lipsesc coloanele REF_AREA / TIME_PERIOD / OBS_VALUE.');
  }

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length <= Math.max(areaIdx, periodIdx, valueIdx)) continue;

    const area = cols[areaIdx].trim();
    const date = cols[periodIdx].trim();
    const valStr = cols[valueIdx].trim();

    if (!validCodes.has(area) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const val = Number(valStr);
    if (!Number.isFinite(val)) continue;

    const code = area as CentralBankCode;
    let dateMap = byBank.get(code);
    if (!dateMap) {
      dateMap = new Map<string, number>();
      byBank.set(code, dateMap);
    }
    dateMap.set(date, val);
  }

  return byBank;
}

/**
 * Construieste seria aliniata pentru ultimele N luni (cu forward-fill pe sarbatorile nationale).
 */
export function buildCentralBankYieldsResponse(
  byBank: Map<CentralBankCode, Map<string, number>>,
  months: number = 9,
  referenceDate: Date = new Date()
): CentralBankYieldsResponse {
  const cutoffDate = new Date(referenceDate.getTime());
  cutoffDate.setMonth(cutoffDate.getMonth() - months);
  const cutoffStr = cutoffDate.toISOString().slice(0, 10);

  const allDatesSet = new Set<string>();
  for (const dateMap of byBank.values()) {
    for (const date of dateMap.keys()) {
      allDatesSet.add(date);
    }
  }

  const sortedAllDates = Array.from(allDatesSet).sort();
  if (sortedAllDates.length === 0) {
    throw new Error('Nu s-au găsit observații valide în datele BIS.');
  }

  // Forward-fill pe toate datele disponibile, apoi filtram fereastra de N luni
  const lastKnown: Partial<Record<CentralBankCode, number>> = {};
  const firstKnown: Partial<Record<CentralBankCode, number>> = {};

  for (const def of CENTRAL_BANK_DEFINITIONS) {
    const dateMap = byBank.get(def.code);
    if (dateMap && dateMap.size > 0) {
      const firstDate = Array.from(dateMap.keys()).sort()[0];
      firstKnown[def.code] = dateMap.get(firstDate);
    }
  }

  const fullHistory: CentralBankHistoryPoint[] = [];
  for (const date of sortedAllDates) {
    const rates = {} as Record<CentralBankCode, number>;
    for (const def of CENTRAL_BANK_DEFINITIONS) {
      const val = byBank.get(def.code)?.get(date);
      if (val !== undefined) {
        lastKnown[def.code] = val;
      }
      const resolved = lastKnown[def.code] ?? firstKnown[def.code];
      if (resolved !== undefined) {
        rates[def.code] = resolved;
      }
    }
    fullHistory.push({ date, rates });
  }

  const windowHistory = fullHistory.filter((pt) => pt.date >= cutoffStr);
  const history = windowHistory.length > 0 ? windowHistory : fullHistory.slice(-195);

  const firstPoint = history[0];
  const banks: CentralBankInfo[] = [];

  for (const def of CENTRAL_BANK_DEFINITIONS) {
    const dateMap = byBank.get(def.code);
    if (!dateMap || dateMap.size === 0) continue;

    const bankDates = Array.from(dateMap.keys()).sort();
    const lastDate = bankDates[bankDates.length - 1];
    const currentRate = dateMap.get(lastDate)!;
    const startRate = firstPoint?.rates[def.code] ?? currentRate;
    const change9mBps = Math.round((currentRate - startRate) * 100);

    banks.push({
      code: def.code,
      shortName: def.shortName,
      name: def.name,
      currency: def.currency,
      color: def.color,
      currentRate,
      lastDate,
      change9mBps,
    });
  }

  return {
    banks,
    history,
    months,
    lastUpdated: new Date().toISOString(),
    cached: false,
  };
}

async function fetchCentralBankYieldsFromBis(months: number = 9): Promise<CentralBankYieldsResponse> {
  // Cerem cu ~20 zile in plus fata de N luni pentru a avea valori de start curate la forward-fill
  const startDate = new Date();
  startDate.setMonth(startDate.getMonth() - months);
  startDate.setDate(startDate.getDate() - 20);
  const startPeriod = startDate.toISOString().slice(0, 10);

  const codes = CENTRAL_BANK_DEFINITIONS.map((b) => b.code).join('+');
  const url =
    process.env.BIS_CBPOL_URL ||
    `https://stats.bis.org/api/v1/data/WS_CBPOL/D.${codes}?startPeriod=${startPeriod}&format=csv`;

  const resp = await axios.get<string>(url, {
    timeout: REQUEST_TIMEOUT_MS,
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; MacroCentralBankYields/1.0)',
      Accept: 'text/csv,text/plain,*/*',
    },
  });

  const byBank = parseBisPolicyRatesCsv(resp.data);
  const result = buildCentralBankYieldsResponse(byBank, months);
  saveDiskSnapshot(result);
  return result;
}

export async function getCentralBankYields(
  forceRefresh: boolean = false,
  months: number = 9
): Promise<CentralBankYieldsResponse> {
  const now = Date.now();

  if (
    !forceRefresh &&
    inMemoryCache &&
    inMemoryCache.data.months === months &&
    now - inMemoryCache.timestamp < CACHE_TTL_MS
  ) {
    return {
      ...inMemoryCache.data,
      cached: true,
    };
  }

  if (fetchPromise) {
    const data = await fetchPromise;
    return {
      ...data,
      cached: true,
    };
  }

  fetchPromise = (async () => {
    try {
      const fresh = await fetchCentralBankYieldsFromBis(months);
      inMemoryCache = {
        data: fresh,
        timestamp: Date.now(),
      };
      return fresh;
    } catch (err: any) {
      console.error('[centralBankYieldsService] Eroare la preluarea ratelor BIS:', err?.message || err);

      if (inMemoryCache) {
        return {
          ...inMemoryCache.data,
          cached: true,
          warning: `Date din cache in-memory (eroare refresh BIS: ${err?.message || 'timeout'})`,
        };
      }

      const diskData = loadDiskSnapshot();
      if (diskData) {
        inMemoryCache = {
          data: diskData,
          timestamp: Date.now() - CACHE_TTL_MS + 60000,
        };
        return {
          ...diskData,
          cached: true,
          warning: `Date din snapshot local (eroare rețea BIS: ${err?.message || 'timeout'})`,
        };
      }

      throw err;
    } finally {
      fetchPromise = null;
    }
  })();

  return fetchPromise;
}

export function resetCentralBankYieldsCache(): void {
  inMemoryCache = null;
  fetchPromise = null;
}
