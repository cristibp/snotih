/**
 * Helpers for formatting asset prices with appropriate decimal precision.
 * FX / currency pairs (e.g. EURRON=X, EUR/RON, EURUSD=X) use 3 decimals.
 */

const FX_PAIR_SLASH_OR_DASH_RE = /^[A-Z]{3}[\/\-][A-Z]{3}$/;
const KNOWN_FX_COMPACT_RE = /^(EURRON|USDRON|GBPRON|CHFRON|RONEUR|EURUSD|GBPUSD|USDJPY|EURGBP|EURCHF|EURHUF|EURPLN)$/;

export function isCurrencyPairSymbol(symbol?: string | null): boolean {
  if (!symbol) return false;
  const upper = symbol.trim().toUpperCase();
  if (upper.endsWith('=X')) return true;
  if (FX_PAIR_SLASH_OR_DASH_RE.test(upper)) return true;
  if (KNOWN_FX_COMPACT_RE.test(upper)) return true;
  return false;
}

export function getPriceDecimals(symbol?: string | null): number {
  return isCurrencyPairSymbol(symbol) ? 3 : 2;
}

export function formatPrice(value: number, symbol?: string | null): string {
  return value.toFixed(getPriceDecimals(symbol));
}
