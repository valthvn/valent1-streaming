import AsyncStorage from '@react-native-async-storage/async-storage';
import type { WatchProgress } from '../types/media';

export const accountKeys = (userId?: string) => ({
  favorites: `@streamflow_favorites${userId ? `:${userId}` : ''}`,
  history: `@streamflow_watch_progress${userId ? `:${userId}` : ''}`,
});

export function parseFavorites(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))]
    : [];
}

export function parseHistory(value: unknown): Record<string, WatchProgress> {
  const history: Record<string, WatchProgress> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return history;
  for (const [id, entry] of Object.entries(value)) {
    if (!id || !entry || typeof entry !== 'object') continue;
    const p = entry as Partial<WatchProgress>;
    if (typeof p.currentTime !== 'number' || !Number.isFinite(p.currentTime) || p.currentTime < 0 ||
        typeof p.duration !== 'number' || !Number.isFinite(p.duration) || p.duration <= 0 ||
        typeof p.lastWatched !== 'number' || !Number.isFinite(p.lastWatched)) continue;
    const currentTime = Math.min(p.currentTime, p.duration);
    Object.defineProperty(history, id, {
      value: { mediaId: id, currentTime, duration: p.duration, lastWatched: p.lastWatched,
        completed: currentTime / p.duration >= 0.95 },
      enumerable: true, configurable: true, writable: true,
    });
  }
  return history;
}

// Les écritures d'une même clé restent ordonnées, même si le stockage est lent.
const writes = new Map<string, Promise<void>>();
function enqueueWrite(key: string, save: () => Promise<void>): Promise<void> {
  const previous = writes.get(key) ?? Promise.resolve();
  const write = previous.catch(() => {}).then(save);
  writes.set(key, write);
  const cleanup = () => { if (writes.get(key) === write) writes.delete(key); };
  void write.then(cleanup, cleanup);
  return write;
}

export function writeStored(key: string, value: unknown): Promise<void> {
  const serialized = JSON.stringify(value);
  return enqueueWrite(key, () => AsyncStorage.setItem(key, serialized));
}

const removalsKey = (key: string) => `${key}:removed`;
const accountIds = (value: unknown): string[] => Array.isArray(value)
  ? parseFavorites(value) : Object.keys(parseHistory(value));

/** Écriture d'une action locale : conserve les suppressions pendant une panne réseau.
 * Une fusion distante utilise writeStored et ne crée jamais de suppressions implicites.
 */
export function writeAccountStored(key: string, value: string[] | Record<string, WatchProgress>): Promise<void> {
  const serialized = JSON.stringify(value);
  const current = new Set(accountIds(value));
  return enqueueWrite(key, async () => {
    const [raw, removedRaw] = await Promise.all([
      AsyncStorage.getItem(key), AsyncStorage.getItem(removalsKey(key)),
    ]);
    const previous = accountIds(parseJson(raw));
    const removed = new Set(parseFavorites(parseJson(removedRaw)));
    for (const id of previous) if (!current.has(id)) removed.add(id);
    // Un réajout explicite ou une nouvelle lecture réactive l'entrée.
    for (const id of current) removed.delete(id);
    await AsyncStorage.multiSet([[key, serialized], [removalsKey(key), JSON.stringify([...removed])]]);
  });
}

function parseJson(raw: string | null): unknown {
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}

export async function readAccountRemovals(key: string): Promise<Set<string>> {
  const pending = writes.get(key);
  if (pending) await pending.catch(() => {});
  return new Set(parseFavorites(parseJson(await AsyncStorage.getItem(removalsKey(key)))));
}

export async function readStored<T>(key: string, parse: (value: unknown) => T): Promise<T> {
  const pending = writes.get(key);
  if (pending) await pending.catch(() => {});
  const raw = await AsyncStorage.getItem(key);
  try { return parse(raw ? JSON.parse(raw) : null); }
  catch { return parse(null); }
}
