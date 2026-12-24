import { ExchangeRegion, MarketQuote } from '../api/types';

export interface MarketFlagInfo {
  flag: string;
  label: string;
}

const REGION_FLAGS: Record<ExchangeRegion, MarketFlagInfo> = {
  US: { flag: '🇺🇸', label: 'SUA' },
  EU: { flag: '🇪🇺', label: 'UE' },
  UK: { flag: '🇬🇧', label: 'UK' },
  ASIA: { flag: '🌏', label: 'Asia' },
  CA: { flag: '🇨🇦', label: 'Canada' },
  AU: { flag: '🇦🇺', label: 'Australia' },
  GLOBAL: { flag: '🌍', label: 'Global' },
};

const SUFFIX_FLAGS: Record<string, MarketFlagInfo> = {
  // EU stock markets -> EU flag
  '.DE': { flag: '🇪🇺', label: 'UE' },
  '.F': { flag: '🇪🇺', label: 'UE' },
  '.MU': { flag: '🇪🇺', label: 'UE' },
  '.SG': { flag: '🇪🇺', label: 'UE' },
  '.PA': { flag: '🇪🇺', label: 'UE' },
  '.AS': { flag: '🇪🇺', label: 'UE' },
  '.BR': { flag: '🇪🇺', label: 'UE' },
  '.MI': { flag: '🇪🇺', label: 'UE' },
  '.MC': { flag: '🇪🇺', label: 'UE' },
  '.LS': { flag: '🇪🇺', label: 'UE' },
  '.HE': { flag: '🇪🇺', label: 'UE' },
  '.ST': { flag: '🇪🇺', label: 'UE' },
  '.CO': { flag: '🇪🇺', label: 'UE' },
  '.OL': { flag: '🇳🇴', label: 'Norvegia' },
  '.VI': { flag: '🇪🇺', label: 'UE' },
  '.AT': { flag: '🇪🇺', label: 'UE' },
  '.IR': { flag: '🇪🇺', label: 'UE' },
  '.WA': { flag: '🇪🇺', label: 'UE' },
  '.PR': { flag: '🇪🇺', label: 'UE' },
  '.BU': { flag: '🇪🇺', label: 'UE' },
  '.RO': { flag: '🇪🇺', label: 'UE' },
  '.BVB': { flag: '🇪🇺', label: 'UE' },
  // UK
  '.L': { flag: '🇬🇧', label: 'UK' },
  '.LN': { flag: '🇬🇧', label: 'UK' },
  '.IL': { flag: '🇬🇧', label: 'UK' },
  // Switzerland
  '.SW': { flag: '🇨🇭', label: 'Elveția' },
  '.VX': { flag: '🇨🇭', label: 'Elveția' },
  // North America
  '.TO': { flag: '🇨🇦', label: 'Canada' },
  '.V': { flag: '🇨🇦', label: 'Canada' },
  '.NE': { flag: '🇨🇦', label: 'Canada' },
  '.CN': { flag: '🇨🇦', label: 'Canada' },
  '.MX': { flag: '🇲🇽', label: 'Mexic' },
  // Asia-Pacific
  '.AX': { flag: '🇦🇺', label: 'Australia' },
  '.NZ': { flag: '🇳🇿', label: 'Noua Zeelandă' },
  '.T': { flag: '🇯🇵', label: 'Japonia' },
  '.HK': { flag: '🇭🇰', label: 'Hong Kong' },
  '.SS': { flag: '🇨🇳', label: 'China' },
  '.SZ': { flag: '🇨🇳', label: 'China' },
  '.KS': { flag: '🇰🇷', label: 'Coreea de Sud' },
  '.KQ': { flag: '🇰🇷', label: 'Coreea de Sud' },
  '.SI': { flag: '🇸🇬', label: 'Singapore' },
  '.NS': { flag: '🇮🇳', label: 'India' },
  '.BO': { flag: '🇮🇳', label: 'India' },
  '.TW': { flag: '🇹🇼', label: 'Taiwan' },
  '.TWO': { flag: '🇹🇼', label: 'Taiwan' },
  // LatAm
  '.SA': { flag: '🇧🇷', label: 'Brazilia' },
  // Middle East / Africa
  '.TA': { flag: '🇮🇱', label: 'Israel' },
  '.JO': { flag: '🇿🇦', label: 'Africa de Sud' },
};

const EXCHANGE_FLAGS: Record<string, MarketFlagInfo> = {
  // US
  NYSE: { flag: '🇺🇸', label: 'SUA' },
  NASDAQ: { flag: '🇺🇸', label: 'SUA' },
  NMS: { flag: '🇺🇸', label: 'SUA' },
  NYQ: { flag: '🇺🇸', label: 'SUA' },
  NGM: { flag: '🇺🇸', label: 'SUA' },
  NCM: { flag: '🇺🇸', label: 'SUA' },
  ASE: { flag: '🇺🇸', label: 'SUA' },
  PCX: { flag: '🇺🇸', label: 'SUA' },
  BTS: { flag: '🇺🇸', label: 'SUA' },
  // EU
  XETRA: { flag: '🇪🇺', label: 'UE' },
  GER: { flag: '🇪🇺', label: 'UE' },
  FRA: { flag: '🇪🇺', label: 'UE' },
  PAR: { flag: '🇪🇺', label: 'UE' },
  AMS: { flag: '🇪🇺', label: 'UE' },
  BRU: { flag: '🇪🇺', label: 'UE' },
  MIL: { flag: '🇪🇺', label: 'UE' },
  MCE: { flag: '🇪🇺', label: 'UE' },
  MAD: { flag: '🇪🇺', label: 'UE' },
  LIS: { flag: '🇪🇺', label: 'UE' },
  HEL: { flag: '🇪🇺', label: 'UE' },
  STO: { flag: '🇪🇺', label: 'UE' },
  CPH: { flag: '🇪🇺', label: 'UE' },
  VIE: { flag: '🇪🇺', label: 'UE' },
  WSE: { flag: '🇪🇺', label: 'UE' },
  BVB: { flag: '🇪🇺', label: 'UE' },
  BSE: { flag: '🇪🇺', label: 'UE' },
  // UK
  LSE: { flag: '🇬🇧', label: 'UK' },
  LON: { flag: '🇬🇧', label: 'UK' },
  // Switzerland
  SIX: { flag: '🇨🇭', label: 'Elveția' },
  SWX: { flag: '🇨🇭', label: 'Elveția' },
  EBS: { flag: '🇨🇭', label: 'Elveția' },
  // Norway
  OSL: { flag: '🇳🇴', label: 'Norvegia' },
  // Canada
  TSX: { flag: '🇨🇦', label: 'Canada' },
  TOR: { flag: '🇨🇦', label: 'Canada' },
  TSXV: { flag: '🇨🇦', label: 'Canada' },
  // Australia
  ASX: { flag: '🇦🇺', label: 'Australia' },
  // Asia
  TYO: { flag: '🇯🇵', label: 'Japonia' },
  JPX: { flag: '🇯🇵', label: 'Japonia' },
  HKG: { flag: '🇭🇰', label: 'Hong Kong' },
  HKEX: { flag: '🇭🇰', label: 'Hong Kong' },
  SHA: { flag: '🇨🇳', label: 'China' },
  SHG: { flag: '🇨🇳', label: 'China' },
  SHE: { flag: '🇨🇳', label: 'China' },
  KSC: { flag: '🇰🇷', label: 'Coreea de Sud' },
  KRX: { flag: '🇰🇷', label: 'Coreea de Sud' },
  SES: { flag: '🇸🇬', label: 'Singapore' },
  NSE: { flag: '🇮🇳', label: 'India' },
  TAI: { flag: '🇹🇼', label: 'Taiwan' },
};

const CURRENCY_FLAGS: Record<string, MarketFlagInfo> = {
  USD: { flag: '🇺🇸', label: 'SUA' },
  EUR: { flag: '🇪🇺', label: 'UE' },
  RON: { flag: '🇪🇺', label: 'UE' },
  PLN: { flag: '🇪🇺', label: 'UE' },
  SEK: { flag: '🇪🇺', label: 'UE' },
  DKK: { flag: '🇪🇺', label: 'UE' },
  CZK: { flag: '🇪🇺', label: 'UE' },
  HUF: { flag: '🇪🇺', label: 'UE' },
  GBP: { flag: '🇬🇧', label: 'UK' },
  GBp: { flag: '🇬🇧', label: 'UK' },
  CHF: { flag: '🇨🇭', label: 'Elveția' },
  NOK: { flag: '🇳🇴', label: 'Norvegia' },
  CAD: { flag: '🇨🇦', label: 'Canada' },
  AUD: { flag: '🇦🇺', label: 'Australia' },
  NZD: { flag: '🇳🇿', label: 'Noua Zeelandă' },
  JPY: { flag: '🇯🇵', label: 'Japonia' },
  HKD: { flag: '🇭🇰', label: 'Hong Kong' },
  CNY: { flag: '🇨🇳', label: 'China' },
  KRW: { flag: '🇰🇷', label: 'Coreea de Sud' },
  SGD: { flag: '🇸🇬', label: 'Singapore' },
  INR: { flag: '🇮🇳', label: 'India' },
  TWD: { flag: '🇹🇼', label: 'Taiwan' },
  BRL: { flag: '🇧🇷', label: 'Brazilia' },
  MXN: { flag: '🇲🇽', label: 'Mexic' },
};

export function getMarketFlag(symbol: string, quote?: MarketQuote): MarketFlagInfo {
  const upperSymbol = (symbol || '').trim().toUpperCase();

  // 1. Check symbol suffix (most specific, e.g. .DE -> EU, .SW -> CH, .T -> JP)
  const dotIdx = upperSymbol.lastIndexOf('.');
  if (dotIdx > 0) {
    const suffix = upperSymbol.slice(dotIdx);
    const bySuffix = SUFFIX_FLAGS[suffix];
    if (bySuffix) return bySuffix;
  }

  // 2. Check exchange code from marketStatus or quote.exchange
  const rawExchange = (quote?.marketStatus?.exchangeCode || quote?.exchange || '').trim().toUpperCase();
  if (rawExchange) {
    const byExchange = EXCHANGE_FLAGS[rawExchange];
    if (byExchange) return byExchange;
  }

  // 3. Check region from marketStatus
  const region = quote?.marketStatus?.region;
  if (region && REGION_FLAGS[region] && region !== 'GLOBAL') {
    return REGION_FLAGS[region];
  }

  // 4. Fallback to quote currency
  const currency = quote?.currency?.trim();
  if (currency) {
    const byCurrency = CURRENCY_FLAGS[currency] || CURRENCY_FLAGS[currency.toUpperCase()];
    if (byCurrency) return byCurrency;
  }

  // 5. Default for plain US tickers
  if (dotIdx === -1 && upperSymbol.length > 0 && !upperSymbol.startsWith('^')) {
    return REGION_FLAGS.US;
  }

  return REGION_FLAGS.GLOBAL;
}
