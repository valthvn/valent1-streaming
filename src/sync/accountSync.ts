import AsyncStorage from '@react-native-async-storage/async-storage';
import { pbSync } from '../api/pocketbase';
import type { WatchProgress } from '../types/media';
import { accountKeys, parseFavorites, parseHistory, readStored, writeStored, writeAccountStored, readAccountRemovals } from '../storage/accountData';

const favRows = new Map<string, string>();
const watchRows = new Map<string, string>();
const unhydratedFavorites = new Map<string, string[]>();
const unhydratedHistory = new Map<string, Record<string, WatchProgress>>();
const pushes = new Map<string, Promise<void>>();
let migration = Promise.resolve();

export function resetSyncCache(): void {
  favRows.clear();
  watchRows.clear();
  unhydratedFavorites.clear();
  unhydratedHistory.clear();
}

function mergeHistory(server: Record<string, WatchProgress>, local: Record<string, WatchProgress>) {
  const merged = { ...server };
  for (const [id, p] of Object.entries(local)) {
    if (!merged[id] || p.lastWatched >= merged[id].lastWatched) {
      Object.defineProperty(merged, id, { value: p, enumerable: true, configurable: true, writable: true });
    }
  }
  return merged;
}

// Migre une seule fois les données invité / anciennes clés globales vers le compte.
// Les comptes suivants ont leur propre stockage, même si le réseau est indisponible.
export function migrateGuestData(userId: string): Promise<void> {
  const run = migration.catch(() => {}).then(async () => {
    const guest = accountKeys();
    const keys = accountKeys(userId);
    const [guestFav, guestWatch, fav, watch] = await Promise.all([
      readStored(guest.favorites, parseFavorites), readStored(guest.history, parseHistory),
      readStored(keys.favorites, parseFavorites), readStored(keys.history, parseHistory),
    ]);
    if (!guestFav.length && !Object.keys(guestWatch).length) return;
    await Promise.all([
      writeAccountStored(keys.favorites, parseFavorites([...fav, ...guestFav])),
      writeAccountStored(keys.history, mergeHistory(watch, guestWatch)),
    ]);
    await AsyncStorage.multiRemove([guest.favorites, guest.history, `${guest.favorites}:removed`, `${guest.history}:removed`]);
  });
  migration = run;
  return run;
}

/** Fusion au login. Une lecture serveur échouée ne déclenche aucune écriture serveur. */
export async function pullAndMerge(userId: string, token: string, signal?: AbortSignal): Promise<void> {
  const keys = accountKeys(userId);
  const [localFav, localWatch, serverFav, serverWatch] = await Promise.all([
    readStored(keys.favorites, parseFavorites), readStored(keys.history, parseHistory),
    pbSync.getFavorites(userId, token), pbSync.getWatch(userId, token),
  ]);
  if (signal?.aborted) return;
  if (serverFav) favRows.set(userId, serverFav.id);
  if (serverWatch) watchRows.set(userId, serverWatch.id);
  const favorites = parseFavorites([...parseFavorites(serverFav?.mediaIds), ...localFav]);
  const history = mergeHistory(parseHistory(serverWatch?.items), localWatch);
  const [removedFavorites, removedHistory] = await Promise.all([
    readAccountRemovals(keys.favorites), readAccountRemovals(keys.history),
  ]);
  const mergedFavorites = favorites.filter(id => !removedFavorites.has(id));
  for (const id of removedHistory) delete history[id];
  if (signal?.aborted) return;
  await Promise.all([writeStored(keys.favorites, mergedFavorites), writeStored(keys.history, history)]);
  if (signal?.aborted) return;
  unhydratedFavorites.delete(userId);
  unhydratedHistory.delete(userId);
  await Promise.all([pushFavorites(userId, token, mergedFavorites), pushWatch(userId, token, history)]);
}

// Une seule écriture serveur par collection et compte à la fois : évite les POST
// concurrents et les PATCH qui arrivent dans le désordre.
function enqueue(key: string, save: () => Promise<void>): Promise<void> {
  const previous = pushes.get(key) ?? Promise.resolve();
  const run = previous.catch(() => {}).then(save).catch(() => {
    // Retenté au retour du réseau ou au prochain changement local.
  });
  pushes.set(key, run);
  void run.then(() => { if (pushes.get(key) === run) pushes.delete(key); });
  return run;
}

export function pushFavorites(userId: string, token: string, ids: string[]): Promise<void> {
  return enqueue(`favorites:${userId}`, async () => {
    let rowId = favRows.get(userId);
    if (!rowId) {
      const existing = await pbSync.getFavorites(userId, token);
      rowId = existing?.id;
      // Si la fusion au login a échoué, préserver le compte distant au premier push.
      if (existing) unhydratedFavorites.set(userId, parseFavorites(existing.mediaIds));
    }
    const removed = await readAccountRemovals(accountKeys(userId).favorites);
    const payload = parseFavorites([...(unhydratedFavorites.get(userId) ?? []), ...ids])
      .filter(id => !removed.has(id));
    const row = await pbSync.saveFavorites(userId, token, payload, rowId);
    favRows.set(userId, row.id);
  });
}

export function pushWatch(userId: string, token: string, items: Record<string, WatchProgress>): Promise<void> {
  return enqueue(`watch:${userId}`, async () => {
    let rowId = watchRows.get(userId);
    if (!rowId) {
      const existing = await pbSync.getWatch(userId, token);
      rowId = existing?.id;
      if (existing) unhydratedHistory.set(userId, parseHistory(existing.items));
    }
    const payload = mergeHistory(unhydratedHistory.get(userId) ?? {}, items);
    const removed = await readAccountRemovals(accountKeys(userId).history);
    for (const id of removed) delete payload[id];
    const row = await pbSync.saveWatch(userId, token, payload, rowId);
    watchRows.set(userId, row.id);
  });
}
