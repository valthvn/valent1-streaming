const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLoader, memoryStorage, deferred } = require('./load.cjs');

test('Les comptes utilisent des clés locales distinctes', () => {
  const { accountKeys } = createLoader({ '@react-native-async-storage/async-storage': {} })('src/storage/accountData.ts');
  assert.notEqual(accountKeys('a').favorites, accountKeys('b').favorites);
  assert.notEqual(accountKeys().history, accountKeys('a').history);
});

test('Le stockage corrompu et les progressions non finies sont ignorés', async () => {
  const store = memoryStorage({ bad: '{invalid' });
  const { parseHistory, parseFavorites, readStored } = createLoader({ '@react-native-async-storage/async-storage': store })('src/storage/accountData.ts');
  assert.deepEqual(parseFavorites(['1', 2, '', '1']), ['1']);
  assert.deepEqual(await readStored('bad', parseFavorites), []);
  assert.deepEqual(parseHistory([null]), {});
  assert.deepEqual(parseHistory({ x: { currentTime: NaN, duration: 100, lastWatched: 1 } }), {});
  assert.deepEqual(parseHistory({ x: { currentTime: 120, duration: 100, lastWatched: 1 } }).x,
    { mediaId: 'x', currentTime: 100, duration: 100, lastWatched: 1, completed: true });
});

test('Une écriture lente ne peut pas écraser la suivante', async () => {
  const store = memoryStorage();
  const first = deferred();
  const saved = store.setItem;
  let count = 0;
  store.setItem = async (key, value) => { if (++count === 1) await first.promise; await saved(key, value); };
  const { writeStored } = createLoader({ '@react-native-async-storage/async-storage': store })('src/storage/accountData.ts');
  const a = writeStored('key', ['old']);
  const b = writeStored('key', ['new']);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(count, 1);
  first.resolve();
  await Promise.all([a, b]);
  assert.deepEqual(JSON.parse(store.data.get('key')), ['new']);
});

test('Les écritures continuent après une panne du stockage', async () => {
  const store = memoryStorage();
  let calls = 0;
  store.setItem = async (key, value) => { if (++calls === 1) throw Error('disk'); store.data.set(key, value); };
  const { writeStored } = createLoader({ '@react-native-async-storage/async-storage': store })('src/storage/accountData.ts');
  await assert.rejects(writeStored('key', 1));
  await writeStored('key', 2);
  assert.equal(store.data.get('key'), '2');
});

test('Toutes les saisons conservent les URLs réelles et sont triées', () => {
  const { getEpisodes } = createLoader()('src/data/episodes.ts');
  const episodes = getEpisodes({ id: '42', title: 'Some Show', episodeUrls: [
    { url: 'https://example.com/S5/E2/master.m3u8' }, { url: 'https://example.com/S1/E1/master.m3u8' },
  ] });
  assert.equal(episodes.length, 2);
  assert.equal(episodes[0].season, 1);
  assert.equal(episodes[0].id, '42-s1-e1');
  assert.equal(episodes[1].streamUrl, 'https://example.com/S5/E2/master.m3u8');
});

test('La sauvegarde garde la position finale et ignore les ticks immobiles', () => {
  const { createProgressReporter } = createLoader()('src/playback/progress.ts');
  let clock = 0;
  const writes = [];
  const report = createProgressReporter((...p) => writes.push(p), () => clock);
  for (clock = 0; clock < 60000; clock += 500) report(clock / 1000, 120);
  assert.equal(writes.length, 12);
  report(59.5, 120, true);
  assert.equal(writes.at(-1)[0], 59.5);
  const count = writes.length;
  report(59.5, 120, true);
  report(NaN, 120, true);
  report(60, Infinity, true);
  assert.equal(writes.length, count);
});

test('La durée hors-ligne invalide utilise les métadonnées', () => {
  const { playbackDuration } = createLoader()('src/playback/progress.ts');
  assert.equal(playbackDuration(89478, 1320, true), 1320);
  assert.equal(playbackDuration(NaN, undefined, true), 0);
  assert.equal(playbackDuration(120, 130, true), 120);
});

test('Les sources ajoutées par l’utilisateur sont validées et converties en catalogue', () => {
  const loaders = [];
  const { parseCustomSources, customSourceToMediaItem } = createLoader({
    'react-native': { DeviceEventEmitter: { addListener: () => ({ remove() {} }), emit() {} } },
  })('src/storage/customSources.ts');
  const parsed = parseCustomSources([
    { id: 'a', title: 'Ma vidéo', url: 'https://cdn.example.com/master.m3u8' },
    { id: 'b', title: 'Doublon', url: 'https://cdn.example.com/master.m3u8' },
    { title: 'Sans titre', url: 'https://cdn.example.com/film.mp4' },
    { title: 'Interdite', url: 'javascript:alert(1)' },
    'garbage',
  ]);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].title, 'Ma vidéo');
  assert.equal(parsed[1].title, 'Sans titre');
  assert.ok(parsed[1].id.startsWith('custom-'));
  const item = customSourceToMediaItem(parsed[0]);
  assert.equal(item.streamUrl, 'https://cdn.example.com/master.m3u8');
  assert.equal(item.quality, '720p HD');
  assert.equal(customSourceToMediaItem(parsed[1]).quality, '1080p FHD');
});
