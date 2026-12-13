const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { create, act } = require('react-test-renderer');
const { createLoader, memoryStorage, deferred } = require('./load.cjs');
global.IS_REACT_ACT_ENVIRONMENT = true;
const media = id => ({ id, title: id, type: 'movie', streamUrl: 'https://media.example/master.m3u8',
  posterUrl: '', backdropUrl: '', synopsis: '', genres: [], year: 2026, matchScore: 80,
  quality: '1080p FHD', duration: '1h30', ageRating: 'Tous' });
const manifest = version => ({ schemaVersion: 1, version: version.repeat(64), count: 1, updatedAt: '2026-10-07T00:00:00Z' });

async function fixture({ cache, fetchJson, storage = memoryStorage(), observe }) {
  process.env.EXPO_PUBLIC_CATALOG_URL = 'https://catalog.example.com';
  const files = new Map(cache ? [['catalog-cache-v1.json', JSON.stringify(cache)]] : []);
  class File {
    constructor(dir, name) { this.name = name; }
    get exists() { return files.has(this.name); }
    async text() { return files.get(this.name); }
    write(value) { files.set(this.name, value); }
    async move(to) { files.set(to.name, files.get(this.name)); files.delete(this.name); }
  }
  let appListener, networkListener, current, observed;
  const load = createLoader({
    'expo-file-system': { File, Paths: { document: 'document' } },
    'react-native': { AppState: { currentState: 'active', addEventListener: (type, fn) => { appListener = fn; return { remove() {} }; } },
      DeviceEventEmitter: { addListener: () => ({ remove() {} }), emit() {} } },
    'expo-network': { addNetworkStateListener: fn => { networkListener = fn; return { remove() {} }; } },
    './catalog': { CATALOG: [media('bundled')], CATALOG_BY_ID: new Map([['bundled', media('bundled')]]) },
    '../api/http': { fetchJson },
    '@react-native-async-storage/async-storage': storage,
  });
  const { CatalogProvider } = load('src/data/CatalogProvider.tsx');
  const { useCatalog } = load('src/data/catalogContext.tsx');
  const observeHook = observe?.(load);
  function Probe() { current = useCatalog(); observed = observeHook?.(); return null; }
  let root;
  await act(async () => { root = create(React.createElement(CatalogProvider, null, React.createElement(Probe))); });
  return { files, get current() { return current; }, get observed() { return observed; },
    reconnect: () => act(async () => networkListener({ isConnected: true })),
    foreground: () => act(async () => appListener('active')),
    unmount: () => act(async () => root.unmount()) };
}

test('Un catalogue invalide, dupliqué ou incomplet est rejeté', () => {
  const { validateCatalog, validateManifest } = createLoader()('src/data/remoteCatalog.ts');
  assert.throws(() => validateCatalog([]));
  assert.throws(() => validateCatalog([media('a'), media('a')]));
  assert.throws(() => validateCatalog([media('a')], 2));
  assert.throws(() => validateCatalog([{ ...media('a'), streamUrl: 'javascript:alert(1)' }]));
  assert.throws(() => validateManifest({ ...manifest('a'), schemaVersion: 2 }));
  assert.equal(validateCatalog([media('a')])[0].id, 'a');
});

test('Sans réseau, le dernier catalogue valide est disponible depuis un fichier local', async () => {
  const f = await fixture({ cache: { manifest: manifest('a'), items: [media('cached')] }, fetchJson: async () => { throw Error('offline'); } });
  try { assert.equal(f.current.catalog[0].id, 'cached'); assert.ok(f.current.byId.has('cached')); }
  finally { await f.unmount(); }
});

test('Une nouvelle version remplace le catalogue et son index puis est sauvegardée', async () => {
  const calls = [];
  const f = await fixture({ fetchJson: async url => {
    calls.push(url); return url.endsWith('manifest.json') ? manifest('b') : [media('new')];
  } });
  try {
    assert.equal(f.current.catalog[0].id, 'new');
    assert.equal(f.current.byId.has('bundled'), false);
    assert.ok(f.current.byId.has('new'));
    assert.equal(JSON.parse(f.files.get('catalog-cache-v1.json')).manifest.version, 'b'.repeat(64));
    await f.foreground();
    assert.equal(calls.length, 2, 'Pas de nouveau téléchargement dans les quinze minutes');
  } finally { await f.unmount(); }
});

test('Une version inchangée ne retélécharge pas les milliers de titres', async () => {
  let calls = 0;
  const f = await fixture({ cache: { manifest: manifest('a'), items: [media('cached')] }, fetchJson: async () => { calls++; return manifest('a'); } });
  try { assert.equal(calls, 1); assert.equal(f.current.catalog[0].id, 'cached'); }
  finally { await f.unmount(); }
});

test('Une mauvaise publication conserve le cache puis une reconnexion peut retenter', async () => {
  let healthy = false;
  const f = await fixture({ cache: { manifest: manifest('a'), items: [media('cached')] }, fetchJson: async url =>
    url.endsWith('manifest.json') ? manifest('b') : healthy ? [media('new')] : [] });
  try {
    assert.equal(f.current.catalog[0].id, 'cached');
    assert.equal(JSON.parse(f.files.get('catalog-cache-v1.json')).manifest.version, 'a'.repeat(64));
    healthy = true;
    await f.reconnect();
    assert.equal(f.current.catalog[0].id, 'new');
  } finally { await f.unmount(); }
});

test('Les favoris et l’historique retrouvent un nouveau titre dès que le catalogue change', async () => {
  const gate = deferred();
  const storage = memoryStorage({ '@streamflow_favorites': '["new"]', '@streamflow_watch_progress':
    JSON.stringify({ new: { currentTime: 15, duration: 100, lastWatched: 1 } }) });
  const f = await fixture({ cache: { manifest: manifest('a'), items: [media('cached')] }, storage,
    fetchJson: async url => url.endsWith('manifest.json') ? manifest('b') : gate.promise,
    observe: load => {
      const { useFavorites } = load('src/hooks/useFavorites.ts');
      const { useWatchHistory } = load('src/hooks/useWatchHistory.ts');
      return () => ({ favorites: useFavorites(), history: useWatchHistory() });
    } });
  try {
    assert.equal(f.observed.favorites.favoriteItems.length, 0);
    assert.equal(f.observed.history.continueWatchingItems.length, 0);
    await act(async () => gate.resolve([media('new')]));
    assert.equal(f.observed.favorites.favoriteItems[0].id, 'new');
    assert.equal(f.observed.history.continueWatchingItems[0].media.id, 'new');
    assert.equal(f.observed.history.getProgress('new').currentTime, 15);
  } finally { await f.unmount(); }
});
