import { fetchCompositeScore } from '../api/client';
import { CompositeScoreResponse } from '../api/types';

export interface CompositeScoreCacheEntry {
  data: CompositeScoreResponse;
  cachedAt: number;
}

const sessionScoreCache = new Map<string, CompositeScoreCacheEntry>();
const pendingRequests = new Map<string, Promise<CompositeScoreCacheEntry>>();

export function getCachedCompositeScore(symbol: string): CompositeScoreCacheEntry | null {
  const cleanSym = symbol.trim().toUpperCase();
  if (!cleanSym) return null;
  return sessionScoreCache.get(cleanSym) || null;
}

export function clearCompositeScoreSessionCache(): void {
  sessionScoreCache.clear();
  pendingRequests.clear();
}

/**
 * Returns the cached Composite Score for the current session when available,
 * or fetches a fresh calculation from the backend when missing or `forceRefresh=true`.
 */
export async function loadCompositeScore(
  symbol: string,
  forceRefresh: boolean = false
): Promise<CompositeScoreCacheEntry> {
  const cleanSym = symbol.trim().toUpperCase();
  if (!cleanSym) {
    throw new Error('Symbol is required');
  }

  if (!forceRefresh) {
    const cached = sessionScoreCache.get(cleanSym);
    if (cached) {
      return cached;
    }
    const inFlight = pendingRequests.get(cleanSym);
    if (inFlight) {
      return inFlight;
    }
  }

  const request = (async (): Promise<CompositeScoreCacheEntry> => {
    const data = await fetchCompositeScore(cleanSym, forceRefresh);
    const entry: CompositeScoreCacheEntry = {
      data,
      cachedAt: Date.now(),
    };
    sessionScoreCache.set(cleanSym, entry);
    return entry;
  })();

  pendingRequests.set(cleanSym, request);
  try {
    return await request;
  } finally {
    pendingRequests.delete(cleanSym);
  }
}
