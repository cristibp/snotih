import axios from 'axios';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import {
  CentralBankCode,
  CentralBankHistoryPoint,
  CentralBankInfo,
  CentralBankYieldsResponse,
} from '../types';
import { recordSourceCache, recordSourceError, recordSourceSuccess } from './systemHealthService';

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const SNAPSHOT_FILE = path.join(DATA_DIR, 'central-bank-yields-cache.json');
const CACHE_TTL_MS = Number(process.env.MACRO_CACHE_TTL_MS) || 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = Number(process.env.BIS_REQUEST_TIMEOUT_MS) || 15000;
const BIS_BULK_CBPOL_URL = 'https://data.bis.org/static/bulk/WS_CBPOL_csv_col.zip';
const BIS_BULK_CPI_URL = 'https://data.bis.org/static/bulk/WS_LONG_CPI_csv_col.zip';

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

export const FRED_POLICY_RATE_SERIES: Partial<Record<CentralBankCode, string>> = {
  US: 'DFEDTARU',
  XM: 'ECBDFR',
  GB: 'IRSTCI01GBM156N',
  JP: 'IRSTCI01JPM156N',
  CH: 'IRSTCI01CHM156N',
  CA: 'IRSTCI01CAM156N',
  AU: 'IRSTCI01AUM156N',
};

export const FRED_CPI_INDEX_SERIES: Partial<Record<CentralBankCode, string>> = {
  US: 'CPIAUCSL',
  XM: 'CP0000EZ19M086NEST',
  CH: 'CP0000CHM086NEST',
  RO: 'CP0000ROM086NEST',
};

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
 * Extrage continutul primului fisier dintr-o arhiva ZIP standard (fara dependente externe),
 * citind Central Directory pentru a suporta si arhive cu data descriptor.
 */
export function extractFirstZipEntry(zipBuffer: Buffer): Buffer {
  // Cauta End of Central Directory (0x06054b50) din coada bufferului
  const minEocdSize = 22;
  const maxComment = Math.min(zipBuffer.length - minEocdSize, 65535);
  let eocdOffset = -1;
  for (let i = zipBuffer.length - minEocdSize; i >= zipBuffer.length - minEocdSize - maxComment; i--) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Arhivă ZIP invalidă: lipsește End of Central Directory.');
  }

  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
  if (cdOffset + 46 > zipBuffer.length || zipBuffer.readUInt32LE(cdOffset) !== 0x02014b50) {
    throw new Error('Arhivă ZIP invalidă: Central Directory corupt.');
  }

  const compressionMethod = zipBuffer.readUInt16LE(cdOffset + 10);
  const compressedSize = zipBuffer.readUInt32LE(cdOffset + 20);
  const localHeaderOffset = zipBuffer.readUInt32LE(cdOffset + 42);

  if (localHeaderOffset + 30 > zipBuffer.length || zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
    throw new Error('Arhivă ZIP invalidă: Local File Header corupt.');
  }

  const fileNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
  const extraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
  const dataStart = localHeaderOffset + 30 + fileNameLen + extraLen;
  const compressedData = zipBuffer.subarray(dataStart, dataStart + compressedSize);

  if (compressionMethod === 0) {
    return compressedData;
  }
  if (compressionMethod === 8) {
    return zlib.inflateRawSync(compressedData);
  }
  throw new Error(`Metodă de compresie ZIP nesuportată: ${compressionMethod}`);
}

/**
 * Parseaza fisierul BIS bulk columnar WS_CBPOL_csv_col.csv (rand = serie, coloane = date YYYY-MM-DD).
 */
export function parseBisPolicyRatesColCsv(
  csvContent: string,
  minDate?: string
): Map<CentralBankCode, Map<string, number>> {
  const byBank = new Map<CentralBankCode, Map<string, number>>();
  const validCodes = new Set<string>(CENTRAL_BANK_DEFINITIONS.map((b) => b.code));

  const lines = csvContent.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return byBank;
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const freqIdx = headers.indexOf('FREQ');
  const areaIdx = headers.indexOf('REF_AREA');
  if (freqIdx === -1 || areaIdx === -1) {
    throw new Error('Format CSV BIS bulk CBPOL invalid: lipsesc coloanele FREQ / REF_AREA.');
  }

  const dateCols: Array<{ idx: number; date: string }> = [];
  for (let c = 0; c < headers.length; c++) {
    const h = headers[c];
    if (/^\d{4}-\d{2}-\d{2}$/.test(h) && (!minDate || h >= minDate)) {
      dateCols.push({ idx: c, date: h });
    }
  }

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.startsWith('D,')) continue;
    const cols = parseCsvLine(line);
    const freq = cols[freqIdx]?.trim();
    const area = cols[areaIdx]?.trim();
    if (freq !== 'D' || !validCodes.has(area)) continue;

    const code = area as CentralBankCode;
    const dateMap = new Map<string, number>();
    for (const { idx, date } of dateCols) {
      if (idx >= cols.length) continue;
      const valStr = cols[idx].trim();
      if (!valStr) continue;
      const val = Number(valStr);
      if (Number.isFinite(val)) {
        dateMap.set(date, val);
      }
    }
    if (dateMap.size > 0) {
      byBank.set(code, dateMap);
    }
  }

  return byBank;
}

/**
 * Parseaza fisierul BIS bulk columnar WS_LONG_CPI_csv_col.csv pentru inflatia lunara YoY (%)
 * (FREQ = M, UNIT_MEASURE = 771, coloane = luni YYYY-MM).
 */
export function parseBisInflationColCsv(
  csvContent: string,
  minPeriod?: string
): Map<CentralBankCode, Map<string, number>> {
  const byBank = new Map<CentralBankCode, Map<string, number>>();
  const validCodes = new Set<string>(CENTRAL_BANK_DEFINITIONS.map((b) => b.code));

  const lines = csvContent.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return byBank;
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const freqIdx = headers.indexOf('FREQ');
  const areaIdx = headers.indexOf('REF_AREA');
  const unitIdx = headers.indexOf('UNIT_MEASURE');
  if (freqIdx === -1 || areaIdx === -1 || unitIdx === -1) {
    throw new Error('Format CSV BIS bulk CPI invalid: lipsesc coloanele FREQ / REF_AREA / UNIT_MEASURE.');
  }

  const periodCols: Array<{ idx: number; period: string }> = [];
  for (let c = 0; c < headers.length; c++) {
    const h = headers[c];
    if (/^\d{4}-\d{2}$/.test(h) && (!minPeriod || h >= minPeriod)) {
      periodCols.push({ idx: c, period: h });
    }
  }

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.startsWith('M,')) continue;
    const cols = parseCsvLine(line);
    const freq = cols[freqIdx]?.trim();
    const area = cols[areaIdx]?.trim();
    const unit = cols[unitIdx]?.trim();
    if (freq !== 'M' || unit !== '771' || !validCodes.has(area)) continue;

    const code = area as CentralBankCode;
    const periodMap = new Map<string, number>();
    for (const { idx, period } of periodCols) {
      if (idx >= cols.length) continue;
      const valStr = cols[idx].trim();
      if (!valStr) continue;
      const val = Number(valStr);
      if (Number.isFinite(val)) {
        periodMap.set(period, val);
      }
    }
    if (periodMap.size > 0) {
      byBank.set(code, periodMap);
    }
  }

  return byBank;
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
 * Parseaza raspunsul CSV de la BIS (WS_LONG_CPI) pentru inflatia anuala (%) lunara
 * intr-o harta pe cod de tara/banca centrala si luna (YYYY-MM).
 */
export function parseBisInflationCsv(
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
    throw new Error('Format CSV BIS CPI invalid: lipsesc coloanele REF_AREA / TIME_PERIOD / OBS_VALUE.');
  }

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length <= Math.max(areaIdx, periodIdx, valueIdx)) continue;

    const area = cols[areaIdx].trim();
    const rawPeriod = cols[periodIdx].trim();
    const valStr = cols[valueIdx].trim();

    if (!validCodes.has(area) || !/^\d{4}-\d{2}(-\d{2})?$/.test(rawPeriod)) continue;
    const val = Number(valStr);
    if (!Number.isFinite(val)) continue;

    const period = rawPeriod.slice(0, 7);
    const code = area as CentralBankCode;
    let periodMap = byBank.get(code);
    if (!periodMap) {
      periodMap = new Map<string, number>();
      byBank.set(code, periodMap);
    }
    periodMap.set(period, val);
  }

  return byBank;
}

/**
 * Calculeaza media inflatiei din ultimele 12 luni disponibile pentru o serie lunara.
 */
function computeInflation12mStats(
  periodMap?: Map<string, number>
): { avg: number; lastPeriod: string } | null {
  if (!periodMap || periodMap.size === 0) return null;
  const sortedPeriods = Array.from(periodMap.keys()).sort();
  const recentPeriods = sortedPeriods.slice(-12);
  let sum = 0;
  let count = 0;
  for (const p of recentPeriods) {
    const v = periodMap.get(p);
    if (v !== undefined && Number.isFinite(v)) {
      sum += v;
      count++;
    }
  }
  if (count === 0) return null;
  return {
    avg: Math.round((sum / count) * 100) / 100,
    lastPeriod: recentPeriods[recentPeriods.length - 1],
  };
}

/**
 * Parseaza un CSV standard FRED (observation_date,VALUE).
 */
export function parseFredCsv(csvContent: string): Map<string, number> {
  const series = new Map<string, number>();
  const lines = csvContent.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return series;
  }

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length < 2) continue;
    const date = cols[0].trim();
    const valStr = cols[1].trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !valStr || valStr === '.') continue;
    const val = Number(valStr);
    if (!Number.isFinite(val)) continue;
    series.set(date, val);
  }

  return series;
}

/**
 * Transforma o serie lunara de indice CPI intr-o serie de inflatie anuala YoY (%).
 */
export function computeYoYInflationFromIndex(indexMap: Map<string, number>): Map<string, number> {
  const byMonth = new Map<string, number>();
  for (const [date, val] of indexMap.entries()) {
    if (Number.isFinite(val) && val > 0) {
      byMonth.set(date.slice(0, 7), val);
    }
  }

  const yoy = new Map<string, number>();
  const sortedMonths = Array.from(byMonth.keys()).sort();
  for (const month of sortedMonths) {
    const year = parseInt(month.slice(0, 4), 10);
    const prevYearMonth = `${year - 1}${month.slice(4, 7)}`;
    const curVal = byMonth.get(month);
    const prevVal = byMonth.get(prevYearMonth);
    if (curVal !== undefined && prevVal !== undefined && prevVal > 0) {
      yoy.set(month, Math.round(((curVal / prevVal) - 1) * 10000) / 100);
    }
  }

  return yoy;
}

/**
 * Construieste seria aliniata pentru ultimele N luni (cu forward-fill pe sarbatorile nationale).
 */
export function buildCentralBankYieldsResponse(
  byBank: Map<CentralBankCode, Map<string, number>>,
  months: number = 12,
  referenceDate: Date = new Date(),
  inflationByBank?: Map<CentralBankCode, Map<string, number>>,
  source: 'BIS' | 'FRED' = 'BIS'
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
  const history = windowHistory.length > 0 ? windowHistory : fullHistory.slice(-260);

  const firstPoint = history[0];
  const banks: CentralBankInfo[] = [];
  let inflationSum = 0;
  let inflationCount = 0;
  let latestInflationPeriod: string | undefined;

  for (const def of CENTRAL_BANK_DEFINITIONS) {
    const dateMap = byBank.get(def.code);
    if (!dateMap || dateMap.size === 0) continue;

    const bankDates = Array.from(dateMap.keys()).sort();
    const lastDate = bankDates[bankDates.length - 1];
    const currentRate = dateMap.get(lastDate)!;
    const startRate = firstPoint?.rates[def.code] ?? currentRate;
    const change12mBps = Math.round((currentRate - startRate) * 100);

    const inflationStats = computeInflation12mStats(inflationByBank?.get(def.code));
    if (inflationStats) {
      inflationSum += inflationStats.avg;
      inflationCount++;
      if (!latestInflationPeriod || inflationStats.lastPeriod > latestInflationPeriod) {
        latestInflationPeriod = inflationStats.lastPeriod;
      }
    }

    banks.push({
      code: def.code,
      shortName: def.shortName,
      name: def.name,
      currency: def.currency,
      color: def.color,
      currentRate,
      lastDate,
      change12mBps,
      ...(inflationStats
        ? {
            inflationAvg12m: inflationStats.avg,
            inflationLastPeriod: inflationStats.lastPeriod,
          }
        : {}),
    });
  }

  const avgInflation12m =
    inflationCount > 0 ? Math.round((inflationSum / inflationCount) * 100) / 100 : undefined;

  return {
    banks,
    history,
    months,
    source,
    ...(avgInflation12m !== undefined ? { avgInflation12m } : {}),
    ...(latestInflationPeriod ? { inflationLastPeriod: latestInflationPeriod } : {}),
    lastUpdated: new Date().toISOString(),
    cached: false,
  };
}

async function fetchZipCsv(url: string): Promise<string> {
  const resp = await axios.get<ArrayBuffer>(url, {
    timeout: REQUEST_TIMEOUT_MS,
    responseType: 'arraybuffer',
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; MacroCentralBankYields/1.0)',
      Accept: 'application/zip,application/octet-stream,*/*',
    },
  });
  const csvBuffer = extractFirstZipEntry(Buffer.from(resp.data));
  return csvBuffer.toString('utf-8');
}

async function fetchInflationFromBis(): Promise<Map<CentralBankCode, Map<string, number>>> {
  // Cerem cu ~16 luni in urma pentru a avea garantat ultimele 12 observatii lunare (decalaj publicare CPI)
  const startDate = new Date();
  startDate.setMonth(startDate.getMonth() - 16);
  const startPeriod = startDate.toISOString().slice(0, 7);

  if (process.env.BIS_CPI_URL) {
    const resp = await axios.get<string>(process.env.BIS_CPI_URL, {
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; MacroCentralBankYields/1.0)',
        Accept: 'text/csv,text/plain,*/*',
      },
    });
    return parseBisInflationCsv(resp.data);
  }

  const csvContent = await fetchZipCsv(BIS_BULK_CPI_URL);
  return parseBisInflationColCsv(csvContent, startPeriod);
}

async function fetchCentralBankYieldsFromBis(months: number = 12): Promise<CentralBankYieldsResponse> {
  // Cerem cu ~20 zile in plus fata de N luni pentru a avea valori de start curate la forward-fill
  const startDate = new Date();
  startDate.setMonth(startDate.getMonth() - months);
  startDate.setDate(startDate.getDate() - 20);
  const startPeriod = startDate.toISOString().slice(0, 10);

  const fetchRatesPromise = process.env.BIS_CBPOL_URL
    ? axios
        .get<string>(process.env.BIS_CBPOL_URL, {
          timeout: REQUEST_TIMEOUT_MS,
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; MacroCentralBankYields/1.0)',
            Accept: 'text/csv,text/plain,*/*',
          },
        })
        .then((resp) => parseBisPolicyRatesCsv(resp.data))
    : fetchZipCsv(BIS_BULK_CBPOL_URL).then((csvContent) =>
        parseBisPolicyRatesColCsv(csvContent, startPeriod)
      );

  const [byBank, inflationResult] = await Promise.all([
    fetchRatesPromise,
    fetchInflationFromBis().catch((err: any) => {
      console.warn('[centralBankYieldsService] Nu s-au putut prelua datele de inflație BIS:', err?.message || err);
      return null;
    }),
  ]);

  const result = buildCentralBankYieldsResponse(
    byBank,
    months,
    new Date(),
    inflationResult ?? undefined,
    'BIS'
  );
  if (!inflationResult) {
    result.warning = 'Datele de inflație (BIS CPI) sunt momentan indisponibile.';
  }
  saveDiskSnapshot(result);
  return result;
}

async function fetchFredSeries(seriesId: string, startDate: string): Promise<Map<string, number>> {
  const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(seriesId)}&cosd=${startDate}`;
  const resp = await axios.get<string>(url, {
    timeout: REQUEST_TIMEOUT_MS,
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; MacroCentralBankYields/1.0)',
      Accept: 'text/csv,text/plain,*/*',
    },
  });
  return parseFredCsv(resp.data);
}

async function fetchCentralBankYieldsFromFred(months: number = 12): Promise<CentralBankYieldsResponse> {
  const rateStart = new Date();
  rateStart.setMonth(rateStart.getMonth() - months);
  rateStart.setDate(rateStart.getDate() - 45);
  const rateStartStr = rateStart.toISOString().slice(0, 10);

  // Pentru YoY CPI avem nevoie de ~28 luni in urma (12 pentru YoY + 12 medie + 4 decalaj publicare)
  const cpiStart = new Date();
  cpiStart.setMonth(cpiStart.getMonth() - 28);
  const cpiStartStr = cpiStart.toISOString().slice(0, 10);

  const rateEntries = Object.entries(FRED_POLICY_RATE_SERIES) as Array<[CentralBankCode, string]>;
  const cpiEntries = Object.entries(FRED_CPI_INDEX_SERIES) as Array<[CentralBankCode, string]>;

  const [rateResults, cpiResults] = await Promise.all([
    Promise.allSettled(rateEntries.map(([, seriesId]) => fetchFredSeries(seriesId, rateStartStr))),
    Promise.allSettled(cpiEntries.map(([, seriesId]) => fetchFredSeries(seriesId, cpiStartStr))),
  ]);

  const byBank = new Map<CentralBankCode, Map<string, number>>();
  rateEntries.forEach(([code], idx) => {
    const res = rateResults[idx];
    if (res.status === 'fulfilled' && res.value.size > 0) {
      byBank.set(code, res.value);
    }
  });

  if (byBank.size === 0) {
    throw new Error('Nu s-au putut prelua ratele nici din fallback-ul FRED.');
  }

  const inflationByBank = new Map<CentralBankCode, Map<string, number>>();
  cpiEntries.forEach(([code], idx) => {
    const res = cpiResults[idx];
    if (res.status === 'fulfilled' && res.value.size > 0) {
      const yoy = computeYoYInflationFromIndex(res.value);
      if (yoy.size > 0) {
        inflationByBank.set(code, yoy);
      }
    }
  });

  const result = buildCentralBankYieldsResponse(
    byBank,
    months,
    new Date(),
    inflationByBank.size > 0 ? inflationByBank : undefined,
    'FRED'
  );
  result.warning =
    'BIS (stats.bis.org) este indisponibil — date preluate din fallback FRED.';
  saveDiskSnapshot(result);
  return result;
}

export async function getCentralBankYields(
  forceRefresh: boolean = false,
  months: number = 12
): Promise<CentralBankYieldsResponse> {
  const now = Date.now();

  if (
    !forceRefresh &&
    inMemoryCache &&
    inMemoryCache.data.months === months &&
    now - inMemoryCache.timestamp < CACHE_TTL_MS
  ) {
    recordSourceCache('bis', inMemoryCache.timestamp, CACHE_TTL_MS);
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
    const startedAt = Date.now();
    try {
      const fresh = await fetchCentralBankYieldsFromBis(months);
      const finishedAt = Date.now();
      inMemoryCache = {
        data: fresh,
        timestamp: finishedAt,
      };
      recordSourceSuccess('bis', {
        cacheAt: finishedAt,
        cacheTtlMs: CACHE_TTL_MS,
        latencyMs: finishedAt - startedAt,
      });
      return fresh;
    } catch (bisErr: any) {
      recordSourceError('bis', bisErr, { degraded: true });
      console.error('[centralBankYieldsService] Eroare la preluarea ratelor BIS:', bisErr?.message || bisErr);

      try {
        console.warn('[centralBankYieldsService] Se trece pe fallback FRED...');
        const fredStart = Date.now();
        const fredData = await fetchCentralBankYieldsFromFred(months);
        recordSourceSuccess('fred', {
          cacheAt: Date.now(),
          cacheTtlMs: CACHE_TTL_MS,
          latencyMs: Date.now() - fredStart,
        });
        inMemoryCache = {
          data: fredData,
          timestamp: Date.now() - CACHE_TTL_MS + 15 * 60 * 1000, // reincearca BIS dupa 15 min
        };
        return fredData;
      } catch (fredErr: any) {
        recordSourceError('fred', fredErr, { degraded: Boolean(inMemoryCache) });
        console.error('[centralBankYieldsService] Eroare și la fallback FRED:', fredErr?.message || fredErr);

        if (inMemoryCache) {
          return {
            ...inMemoryCache.data,
            cached: true,
            warning: `Date din cache in-memory (BIS & FRED indisponibile: ${bisErr?.message || 'eroare rețea'})`,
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
            warning: `Date din snapshot local (BIS & FRED indisponibile: ${bisErr?.message || 'eroare rețea'})`,
          };
        }

        throw bisErr;
      }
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
