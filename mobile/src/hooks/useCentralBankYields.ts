import { useCallback, useEffect, useState } from 'react';
import { fetchCentralBankYields, refreshCentralBankYields } from '../api/client';
import { CentralBankYieldsResponse } from '../api/types';

export function useCentralBankYields(months: number = 12) {
  const [data, setData] = useState<CentralBankYieldsResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(
    async (forceServerRefresh: boolean = false) => {
      setError(null);
      try {
        const result = forceServerRefresh
          ? await refreshCentralBankYields(months)
          : await fetchCentralBankYields(false, months);
        setData(result);
      } catch (err: any) {
        console.error('Eroare la preluarea ratelor băncilor centrale:', err);
        setError(err?.message || 'Eroare la conectarea cu serverul macro.');
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [months]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  const refresh = useCallback(async () => {
    setIsRefreshing(true);
    await loadData(true);
  }, [loadData]);

  return {
    data,
    isLoading,
    isRefreshing,
    error,
    refresh,
    reload: loadData,
  };
}
