type StorageBackend = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function createWebStorage(getBackend: () => StorageBackend = () => window.localStorage) {
  // Keep this tab usable when private browsing, quota limits or policy block
  // storage. Null entries are tombstones so failed logout writes cannot revive
  // a stale token if persistent storage becomes readable again.
  const pending: Record<string, string | null> = Object.create(null);
  const cached: Record<string, string | null> = Object.create(null);
  const owns = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);

  function readItemSync(key: string): string | null {
    if (owns(pending, key)) return pending[key];
    try {
      const value = getBackend().getItem(key);
      cached[key] = value;
      return value;
    } catch {
      return owns(cached, key) ? cached[key] : null;
    }
  }

  return {
    readItemSync,
    async getItem(key: string): Promise<string | null> {
      return readItemSync(key);
    },
    async setItem(key: string, value: string): Promise<void> {
      cached[key] = value;
      pending[key] = value;
      try {
        getBackend().setItem(key, value);
        delete pending[key];
      } catch { /* Continue with tab-local storage. */ }
    },
    async removeItem(key: string): Promise<void> {
      cached[key] = null;
      pending[key] = null;
      try {
        getBackend().removeItem(key);
        delete pending[key];
      } catch { /* Keep the tombstone for this tab. */ }
    },
  };
}

const storage = createWebStorage();
export const readStoredValue = storage.readItemSync;
export default storage;
