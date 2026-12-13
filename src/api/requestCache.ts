/** Cache borné pour les métadonnées publiques ; jamais utilisé pour les comptes. */
export function createRequestCache(ttlMs = 5 * 60 * 1000, maxEntries = 64, now = Date.now) {
  const cache = new Map<string, { value: unknown; expires: number }>();
  const pending = new Map<string, Promise<unknown>>();
  return function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const entry = cache.get(key);
    if (entry && entry.expires > now()) return Promise.resolve(entry.value as T);
    cache.delete(key);
    const inFlight = pending.get(key);
    if (inFlight) return inFlight as Promise<T>;
    const request = Promise.resolve().then(load).then(value => {
      if (cache.size >= maxEntries) cache.delete(cache.keys().next().value!);
      cache.set(key, { value, expires: now() + ttlMs });
      return value;
    }).finally(() => { pending.delete(key); });
    pending.set(key, request);
    return request;
  };
}
