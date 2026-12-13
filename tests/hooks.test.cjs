const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { create, act } = require('react-test-renderer');
const { createLoader, memoryStorage } = require('./load.cjs');
global.IS_REACT_ACT_ENVIRONMENT = true;
process.env.EXPO_PUBLIC_API_URL = 'https://api.example.com';

async function mountHook(useHook, Provider) {
  let value, root;
  function Probe() { value = useHook(); return null; }
  await act(async () => { root = create(Provider ? React.createElement(Provider, null, React.createElement(Probe)) : React.createElement(Probe)); });
  return { get value() { return value; }, unmount: () => act(async () => root.unmount()) };
}

test('Une panne réseau conserve la session locale', async () => {
  const store = memoryStorage({ '@streamflow_pb_token': 'saved', '@streamflow_pb_user': JSON.stringify({ id: 'accountA', name: 'A' }) });
  const load = createLoader({ '@react-native-async-storage/async-storage': store,
    'expo-secure-store': { getItemAsync: async key => { assert.match(key, /^[\w.-]+$/); return null; }, setItemAsync: async key => { assert.match(key, /^[\w.-]+$/); }, deleteItemAsync: async key => { assert.match(key, /^[\w.-]+$/); } },
    '../api/pocketbase': { pbAuth: { refresh: async () => { throw TypeError('Network request failed'); } } } });
  const { useAuth, AuthProvider } = load('src/hooks/useAuth.tsx');
  const hook = await mountHook(useAuth, AuthProvider);
  assert.equal(hook.value.user.id, 'accountA');
  assert.equal(hook.value.token, 'saved');
  assert.equal(store.data.has('@streamflow_pb_token'), false, 'legacy plaintext token is migrated out of AsyncStorage');
  await hook.unmount();
});

test('Une session explicitement invalide est effacée', async () => {
  const store = memoryStorage({ '@streamflow_pb_token': 'expired', '@streamflow_pb_user': '{"id":"accountA"}' });
  let AuthError;
  const load = createLoader({ '@react-native-async-storage/async-storage': store,
    'expo-secure-store': { getItemAsync: async key => { assert.match(key, /^[\w.-]+$/); return null; }, setItemAsync: async key => { assert.match(key, /^[\w.-]+$/); }, deleteItemAsync: async key => { assert.match(key, /^[\w.-]+$/); } },
    '../api/pocketbase': { pbAuth: { refresh: async () => { throw new AuthError(401, '/auth-refresh'); } } } });
  AuthError = load('src/api/http.ts').HttpError;
  const { useAuth, AuthProvider } = load('src/hooks/useAuth.tsx');
  const hook = await mountHook(useAuth, AuthProvider);
  assert.equal(hook.value.user, null);
  assert.equal(store.data.has('@streamflow_pb_token'), false);
  await hook.unmount();
});

test('Une session SecureStore supprime une ancienne copie en clair et la déconnexion efface les deux stockages', async () => {
  const store = memoryStorage({ '@streamflow_pb_token': 'stale-plaintext', '@streamflow_pb_user': '{"id":"accountA"}' });
  let secure = 'secure-token';
  const load = createLoader({ '@react-native-async-storage/async-storage': store,
    'expo-secure-store': { getItemAsync: async key => { assert.equal(key, 'streamflow_pb_token'); return secure; }, setItemAsync: async (key, value) => { assert.equal(key, 'streamflow_pb_token'); secure = value; }, deleteItemAsync: async key => { assert.equal(key, 'streamflow_pb_token'); secure = null; } },
    '../api/pocketbase': { pbAuth: { refresh: async value => { assert.equal(value, 'secure-token'); return { token: 'refreshed', record: { id: 'accountA' } }; } } } });
  const { useAuth, AuthProvider } = load('src/hooks/useAuth.tsx');
  const hook = await mountHook(useAuth, AuthProvider);
  assert.equal(hook.value.backendEnabled, true);
  assert.equal(secure, 'refreshed');
  assert.equal(store.data.has('@streamflow_pb_token'), false);
  await act(async () => hook.value.logout());
  assert.equal(secure, null);
  assert.equal(hook.value.user, null);
  await hook.unmount();
});

test('Les favoris restent corrects après plusieurs clics dans le même rendu', async () => {
  const store = memoryStorage({ '@streamflow_favorites:a': '["1"]' });
  const { useFavorites } = createLoader({ '@react-native-async-storage/async-storage': store,
    '../data/catalogContext': { useCatalog: () => ({ catalog: [{ id: '1' }, { id: '2' }] }) } })('src/hooks/useFavorites.ts');
  const hook = await mountHook(() => useFavorites('a'));
  await act(async () => { hook.value.toggleFavorite('2'); hook.value.toggleFavorite('1'); });
  assert.deepEqual(hook.value.favoriteIds, ['2']);
  assert.deepEqual(hook.value.favoriteItems, [{ id: '2' }]);
  assert.deepEqual(JSON.parse(store.data.get('@streamflow_favorites:a')), ['2']);
  await hook.unmount();
});

test('Les favoris invités sont sauvegardés et retrouvés sans compte après remontage', async () => {
  const store = memoryStorage();
  const { useFavorites } = createLoader({ '@react-native-async-storage/async-storage': store,
    '../data/catalogContext': { useCatalog: () => ({ catalog: [{ id: 'film' }] }) } })('src/hooks/useFavorites.ts');
  const first = await mountHook(() => useFavorites());
  await act(async () => first.value.toggleFavorite('film'));
  await first.unmount();
  const restored = await mountHook(() => useFavorites());
  assert.deepEqual(restored.value.favoriteItems, [{ id: 'film' }]);
  assert.deepEqual(JSON.parse(store.data.get('@streamflow_favorites')), ['film']);
  await restored.unmount();
});

test('Les épisodes apparaissent dans continuer à regarder et peuvent être supprimés', async () => {
  const store = memoryStorage({ '@streamflow_watch_progress:a': JSON.stringify({
    'series_ep_series-s1-e1': { currentTime: 10, duration: 100, lastWatched: 1 },
    'series_ep_series-s1-e2': { currentTime: 20, duration: 100, lastWatched: 2 },
  }) });
  const media = { id: 'series' };
  const { useWatchHistory } = createLoader({ '@react-native-async-storage/async-storage': store,
    '../data/catalogContext': { useCatalog: () => ({ byId: new Map([['series', media]]) }) } })('src/hooks/useWatchHistory.ts');
  const hook = await mountHook(() => useWatchHistory('a'));
  assert.equal(hook.value.continueWatchingItems.length, 1);
  assert.equal(hook.value.continueWatchingItems[0].progress.currentTime, 20);
  await act(async () => hook.value.clearItem('series'));
  assert.deepEqual(hook.value.history, {});
  assert.deepEqual(JSON.parse(store.data.get('@streamflow_watch_progress:a')), {});
  await hook.unmount();
});

test('Un état réseau inconnu ne force pas le mode hors-ligne', async () => {
  let listener;
  const { useIsOffline } = createLoader({ 'expo-network': {
    getNetworkStateAsync: async () => ({}), addNetworkStateListener: fn => { listener = fn; return { remove() {} }; },
  } })('src/hooks/useIsOffline.ts');
  const hook = await mountHook(useIsOffline);
  assert.equal(hook.value, false);
  await act(async () => listener({ isConnected: false }));
  assert.equal(hook.value, true);
  await hook.unmount();
});

test('Une lecture locale échouée ne remplace pas les favoris ou l’historique par un état vide', async () => {
  const initial = {
    '@streamflow_favorites:a': '["film"]',
    '@streamflow_watch_progress:a': JSON.stringify({ film: { currentTime: 20, duration: 100, lastWatched: 1 } }),
  };
  const store = memoryStorage(initial);
  const read = store.getItem;
  const failed = new Set();
  store.getItem = async key => {
    if (Object.hasOwn(initial, key) && !failed.has(key)) { failed.add(key); throw Error('Temporary storage failure'); }
    return read(key);
  };
  const load = createLoader({ '@react-native-async-storage/async-storage': store,
    '../data/catalogContext': { useCatalog: () => ({ catalog: [{ id: 'film' }], byId: new Map() }) } },
    { console: { ...console, warn() {} } });
  const { useFavorites } = load('src/hooks/useFavorites.ts');
  const { useWatchHistory } = load('src/hooks/useWatchHistory.ts');
  const favorites = await mountHook(() => useFavorites('a'));
  const history = await mountHook(() => useWatchHistory('a'));
  await act(async () => {
    favorites.value.toggleFavorite('other');
    history.value.clearItem('film');
    history.value.updateProgress('other', 10, 100);
  });
  assert.equal(favorites.value.loading, true);
  assert.equal(history.value.loading, true);
  for (const [key, value] of Object.entries(initial)) assert.equal(store.data.get(key), value);
  await favorites.unmount();
  await history.unmount();
});
