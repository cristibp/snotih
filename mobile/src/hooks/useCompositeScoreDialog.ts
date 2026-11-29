import { useCallback, useRef, useState } from 'react';
import { CompositeScoreResponse } from '../api/types';
import { getCachedCompositeScore, loadCompositeScore } from '../services/compositeScoreCache';

export interface CompositeScoreDialogState {
  visible: boolean;
  symbol: string | null;
  data: CompositeScoreResponse | null;
  isLoading: boolean;
  loadingSymbol: string | null;
  error: string | null;
  openCompositeScore: (symbol: string) => void;
  refreshCompositeScore: () => void;
  closeCompositeScore: () => void;
}

export function useCompositeScoreDialog(): CompositeScoreDialogState {
  const [visible, setVisible] = useState<boolean>(false);
  const [symbol, setSymbol] = useState<string | null>(null);
  const [data, setData] = useState<CompositeScoreResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadingSymbol, setLoadingSymbol] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeRequestIdRef = useRef<number>(0);

  const fetchForSymbol = useCallback(async (targetSym: string, forceRefresh: boolean) => {
    const cleanSym = targetSym.trim().toUpperCase();
    const reqId = ++activeRequestIdRef.current;

    if (!forceRefresh) {
      const cached = getCachedCompositeScore(cleanSym);
      if (cached) {
        setSymbol(cleanSym);
        setData({ ...cached.data, cached: true });
        setError(null);
        setIsLoading(false);
        setLoadingSymbol(null);
        setVisible(true);
        return;
      }
    }

    setSymbol(cleanSym);
    if (!forceRefresh) {
      setData(null);
    }
    setError(null);
    setIsLoading(true);
    setLoadingSymbol(cleanSym);
    setVisible(true);

    try {
      const entry = await loadCompositeScore(cleanSym, forceRefresh);
      if (activeRequestIdRef.current !== reqId) return;
      setData(entry.data);
      setError(null);
    } catch (err: any) {
      if (activeRequestIdRef.current !== reqId) return;
      setError(err?.message || `Failed to calculate composite score for ${cleanSym}`);
    } finally {
      if (activeRequestIdRef.current === reqId) {
        setIsLoading(false);
        setLoadingSymbol(null);
      }
    }
  }, []);

  const openCompositeScore = useCallback(
    (targetSym: string) => {
      if (!targetSym) return;
      fetchForSymbol(targetSym, false);
    },
    [fetchForSymbol]
  );

  const refreshCompositeScore = useCallback(() => {
    if (!symbol) return;
    fetchForSymbol(symbol, true);
  }, [fetchForSymbol, symbol]);

  const closeCompositeScore = useCallback(() => {
    activeRequestIdRef.current += 1;
    setVisible(false);
    setIsLoading(false);
    setLoadingSymbol(null);
  }, []);

  return {
    visible,
    symbol,
    data,
    isLoading,
    loadingSymbol,
    error,
    openCompositeScore,
    refreshCompositeScore,
    closeCompositeScore,
  };
}
