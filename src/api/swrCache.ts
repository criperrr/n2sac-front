/**
 * Lightweight bounded LRU + TTL in-memory SWR cache for JSON API responses.
 * Eliminates loading spinners and layout jumps on repeat tab/sheet opens while
 * keeping memory strictly capped on low-end devices.
 */
export interface SwrMemoryCache<V> {
  get(key: string): V | undefined;
  set(key: string, value: V): void;
  invalidate(key?: string): void;
  invalidatePrefix(prefix: string): void;
}

export function createSwrMemoryCache<V>(
  maxEntries: number,
  ttlMs: number
): SwrMemoryCache<V> {
  const store = new Map<string, { value: V; expiresAt: number }>();

  return {
    get(key: string): V | undefined {
      const hit = store.get(key);
      if (!hit) return undefined;
      if (Date.now() > hit.expiresAt) {
        store.delete(key);
        return undefined;
      }
      // Refresh LRU recency
      store.delete(key);
      store.set(key, hit);
      return hit.value;
    },
    set(key: string, value: V): void {
      if (store.has(key)) store.delete(key);
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
      while (store.size > maxEntries) {
        const oldest = store.keys().next().value;
        if (oldest === undefined) break;
        store.delete(oldest);
      }
    },
    invalidate(key?: string): void {
      if (key === undefined) {
        store.clear();
      } else {
        store.delete(key);
      }
    },
    invalidatePrefix(prefix: string): void {
      for (const k of store.keys()) {
        if (k.startsWith(prefix)) store.delete(k);
      }
    },
  };
}
