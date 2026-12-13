const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLoader, memoryStorage } = require('./load.cjs');

function fixture(initial = {}, sync = {}) {
  const store = memoryStorage(initial);
  const load = createLoader({ '@react-native-async-storage/async-storage': store, '../api/pocketbase': { pbSync: sync } });
  return { store, sync: load('src/sync/accountSync.ts'), data: load('src/storage/accountData.ts') };
}

test('Les anciennes clés sont migrées une seule fois sans mélanger deux comptes', async () => {
  const f = fixture({ '@streamflow_favorites': '["guest"]' });
  await Promise.all([f.sync.migrateGuestData('a'), f.sync.migrateGuestData('b')]);
  assert.deepEqual(await f.data.readStored(f.data.accountKeys('a').favorites, f.data.parseFavorites), ['guest']);
  assert.deepEqual(await f.data.readStored(f.data.accountKeys('b').favorites, f.data.parseFavorites), []);
  assert.equal(f.store.data.has('@streamflow_favorites'), false);
});

test('Un pull échoué ne crée aucune ligne ni ne modifie le stockage', async () => {
  let saves = 0;
  const f = fixture({ '@streamflow_favorites:a': '["local"]' }, {
    getFavorites: async () => { throw Error('offline'); }, getWatch: async () => null,
    saveFavorites: async () => { saves++; }, saveWatch: async () => { saves++; },
  });
  await assert.rejects(f.sync.pullAndMerge('a', 'token'));
  assert.equal(saves, 0);
  assert.equal(f.store.data.get('@streamflow_favorites:a'), '["local"]');
});

test('Les push concurrents créent une seule ligne et gardent le dernier état', async () => {
  const calls = [];
  const f = fixture({}, {
    getFavorites: async () => null,
    saveFavorites: async (user, token, ids, row) => { calls.push({ ids, row }); return { id: 'row-a' }; },
  });
  await Promise.all([f.sync.pushFavorites('a', 'token', ['old']), f.sync.pushFavorites('a', 'token', ['new'])]);
  assert.deepEqual(calls, [{ ids: ['old'], row: undefined }, { ids: ['new'], row: 'row-a' }]);
});

test('Le cache de ligne est propre à chaque compte', async () => {
  const calls = [];
  const f = fixture({}, {
    getFavorites: async user => ({ id: `row-${user}` }),
    saveFavorites: async (user, token, ids, row) => { calls.push([user, row]); return { id: row }; },
  });
  await Promise.all([f.sync.pushFavorites('a', 'a', []), f.sync.pushFavorites('b', 'b', [])]);
  assert.deepEqual(calls, [['a', 'row-a'], ['b', 'row-b']]);
});

test('La fusion restaure mediaId des anciennes lignes et conserve la position récente', async () => {
  const f = fixture({ '@streamflow_watch_progress:a': JSON.stringify({ film: { currentTime: 20, duration: 100, lastWatched: 2 } }) }, {
    getFavorites: async () => ({ id: 'fav-a', mediaIds: ['remote'] }),
    getWatch: async () => ({ id: 'watch-a', items: { film: { currentTime: 10, duration: 100, lastWatched: 1 } } }),
    saveFavorites: async () => ({ id: 'fav-a' }), saveWatch: async () => ({ id: 'watch-a' }),
  });
  await f.sync.pullAndMerge('a', 'token');
  const history = JSON.parse(f.store.data.get('@streamflow_watch_progress:a'));
  assert.equal(history.film.currentTime, 20);
  assert.equal(history.film.mediaId, 'film');
});

test('Un pull annulé ne réécrit pas les données après un changement de compte', async () => {
  const controller = new AbortController();
  controller.abort();
  const f = fixture({}, { getFavorites: async () => null, getWatch: async () => null });
  await f.sync.pullAndMerge('a', 'token', controller.signal);
  assert.equal(f.store.data.size, 0);
});

test('Les push après un login hors-ligne préservent les données distantes non hydratées', async () => {
  const favorites = [], histories = [];
  const remote = { remote: { currentTime: 30, duration: 100, lastWatched: 3, mediaId: 'remote' } };
  const f = fixture({}, {
    getFavorites: async () => ({ id: 'fav-a', mediaIds: ['remote'] }),
    getWatch: async () => ({ id: 'watch-a', items: remote }),
    saveFavorites: async (user, token, ids) => { favorites.push(ids); return { id: 'fav-a' }; },
    saveWatch: async (user, token, items) => { histories.push(items); return { id: 'watch-a' }; },
  });
  await Promise.all([
    f.sync.pushFavorites('a', 'token', ['first']), f.sync.pushFavorites('a', 'token', ['second']),
    f.sync.pushWatch('a', 'token', {}), f.sync.pushWatch('a', 'token', {}),
  ]);
  assert.deepEqual(favorites, [['remote', 'first'], ['remote', 'second']]);
  assert.equal(histories[0].remote.currentTime, 30);
  assert.equal(histories[1].remote.currentTime, 30);
});

test('Une suppression locale reste supprimée après redémarrage et fusion avec un serveur ancien', async () => {
  const remote = { film: { currentTime: 30, duration: 100, lastWatched: 3, mediaId: 'film' } };
  const saved = { favorites: null, history: null };
  const f = fixture({ '@streamflow_favorites:a': '["film"]', '@streamflow_watch_progress:a': JSON.stringify(remote) }, {
    getFavorites: async () => ({ id: 'fav-a', mediaIds: ['film', 'new-remote'] }),
    getWatch: async () => ({ id: 'watch-a', items: remote }),
    saveFavorites: async (user, token, ids) => { saved.favorites = ids; return { id: 'fav-a' }; },
    saveWatch: async (user, token, items) => { saved.history = items; return { id: 'watch-a' }; },
  });
  await f.data.writeAccountStored(f.data.accountKeys('a').favorites, []);
  await f.data.writeAccountStored(f.data.accountKeys('a').history, {});
  f.sync.resetSyncCache();
  await f.sync.pullAndMerge('a', 'token');
  assert.deepEqual(saved.favorites, ['new-remote']);
  assert.deepEqual(saved.history, {});
  assert.deepEqual(JSON.parse(f.store.data.get('@streamflow_favorites:a')), ['new-remote']);
  assert.deepEqual(JSON.parse(f.store.data.get('@streamflow_watch_progress:a')), {});
});

test('La récupération réseau ne réintroduit pas une suppression depuis son cache distant', async () => {
  const remote = { film: { currentTime: 30, duration: 100, lastWatched: 3, mediaId: 'film' } };
  const favorites = [], histories = [];
  const f = fixture({ '@streamflow_favorites:a': '["film"]', '@streamflow_watch_progress:a': JSON.stringify(remote) }, {
    getFavorites: async () => ({ id: 'fav-a', mediaIds: ['film', 'unseen'] }),
    getWatch: async () => ({ id: 'watch-a', items: remote }),
    saveFavorites: async (user, token, ids) => { favorites.push(ids); return { id: 'fav-a' }; },
    saveWatch: async (user, token, items) => { histories.push(items); return { id: 'watch-a' }; },
  });
  await f.sync.pushFavorites('a', 'token', ['film']);
  await f.sync.pushWatch('a', 'token', remote);
  await f.data.writeAccountStored(f.data.accountKeys('a').favorites, []);
  await f.data.writeAccountStored(f.data.accountKeys('a').history, {});
  await f.sync.pushFavorites('a', 'token', []);
  await f.sync.pushWatch('a', 'token', {});
  assert.deepEqual(favorites[1], ['unseen']);
  assert.deepEqual(histories[1], {});
  await f.data.writeAccountStored(f.data.accountKeys('a').favorites, ['film']);
  await f.data.writeAccountStored(f.data.accountKeys('a').history, remote);
  await f.sync.pushFavorites('a', 'token', ['film']);
  await f.sync.pushWatch('a', 'token', remote);
  assert.deepEqual([...favorites[2]].sort(), ['film', 'unseen']);
  assert.equal(histories[2].film.currentTime, 30);
});

test('Les suppressions persistent réellement avec une nouvelle instance du stockage et de la synchronisation', async () => {
  const first = fixture({ '@streamflow_favorites:a': '["deleted"]' });
  await first.data.writeAccountStored(first.data.accountKeys('a').favorites, []);
  let saved;
  const restarted = fixture(Object.fromEntries(first.store.data), {
    getFavorites: async () => ({ id: 'fav-a', mediaIds: ['deleted', 'unseen'] }),
    getWatch: async () => null,
    saveFavorites: async (user, token, ids) => { saved = ids; return { id: 'fav-a' }; },
    saveWatch: async () => ({ id: 'watch-a' }),
  });
  await restarted.sync.pullAndMerge('a', 'token');
  assert.deepEqual(saved, ['unseen']);
});
