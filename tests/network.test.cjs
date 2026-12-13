const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLoader, deferred } = require('./load.cjs');

test('Les requêtes identiques partagent un seul appel réseau', async () => {
  const { createRequestCache } = createLoader()('src/api/requestCache.ts');
  const cache = createRequestCache();
  const gate = deferred();
  let calls = 0;
  const load = () => { calls++; return gate.promise; };
  const a = cache('same', load), b = cache('same', load);
  gate.resolve({ id: 1 });
  assert.deepEqual(await Promise.all([a, b]), [{ id: 1 }, { id: 1 }]);
  await cache('same', load);
  assert.equal(calls, 1);
});

test('Le cache expire, est borné et ne conserve pas les erreurs', async () => {
  const { createRequestCache } = createLoader()('src/api/requestCache.ts');
  let now = 0, calls = 0;
  const cache = createRequestCache(100, 2, () => now);
  const load = async () => ++calls;
  await cache('a', load); await cache('b', load); await cache('c', load);
  await cache('a', load);
  assert.equal(calls, 4);
  now = 101;
  await cache('a', load);
  assert.equal(calls, 5);
  await assert.rejects(cache('error', async () => { throw Error('offline'); }));
  assert.equal(await cache('error', async () => 42), 42);
});

test('Le timeout HTTP couvre un corps bloqué après réception des en-têtes', async () => {
  const { fetchJson } = createLoader({}, { fetch: async (_, init) => ({
    ok: true, status: 200,
    json: () => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))),
  }) })('src/api/http.ts');
  await assert.rejects(fetchJson('https://example.com/api', {}, 10), { name: 'AbortError' });
});

test('Les erreurs HTTP ont un statut explicite sans exposer le corps', async () => {
  const { fetchJson, HttpError } = createLoader({}, { fetch: async () => ({ ok: false, status: 401 }) })('src/api/http.ts');
  await assert.rejects(fetchJson('https://example.com/api'), e => e instanceof HttpError && e.status === 401);
});

test('Une playlist en erreur est retentée, puis le cache peut être contourné', async () => {
  let calls = 0;
  const { resolvePlayableStreamUrl } = createLoader({}, { fetch: async () => {
    calls++;
    return calls === 1 ? { ok: false } : { ok: true, text: async () => '#EXTM3U\n#EXT-X-ENDLIST' };
  } })('src/api/hls.ts');
  const url = 'https://example.com/master.m3u8';
  await resolvePlayableStreamUrl(url); await resolvePlayableStreamUrl(url); await resolvePlayableStreamUrl(url);
  assert.equal(calls, 2);
  await resolvePlayableStreamUrl(url, 100, true);
  assert.equal(calls, 3);
});

test('Le choix HLS utilise le débit et résout les URLs relatives', () => {
  const { pickVariantUrl } = createLoader()('src/api/hls.ts');
  assert.equal(pickVariantUrl('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=200\nhi.m3u8',
    'https://example.com/master.m3u8'), 'https://example.com/hi.m3u8');
});

test('Une master HLS valide conserve les pistes audio et sous-titres externes', async () => {
  const manifest = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",URI="en.m3u8"\n' +
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="French",URI="fr.m3u8"\n' +
    '#EXT-X-STREAM-INF:BANDWIDTH=200,AUDIO="audio",SUBTITLES="subs"\nvideo.m3u8';
  const { hasIncompatibleMediaTags, resolvePlayableStreamUrl } = createLoader({}, {
    fetch: async () => ({ ok: true, text: async () => manifest }),
  })('src/api/hls.ts');
  assert.equal(hasIncompatibleMediaTags(manifest), false);
  assert.equal(await resolvePlayableStreamUrl('https://example.com/master.m3u8'), 'https://example.com/master.m3u8');
  assert.equal(hasIncompatibleMediaTags('#EXT-X-MEDIA:NAME="French",URI="fr.vtt?token=123",TYPE=SUBTITLES'), true);
});

test('Sans proxy configuré, les sources sont lues directement', async () => {
  delete process.env.EXPO_PUBLIC_HLS_PROXY_URL;
  const requests = [];
  const { normalizedStreamUrl, resolvePlayableStreamUrl } = createLoader({
    './access': { apiHeaders: () => ({}) },
  }, {
    fetch: async url => { requests.push(url); return { ok: true, text: async () =>
      '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",URI="en.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=200,AUDIO="audio"\nvideo.m3u8' }; },
  })('src/api/hls.ts');
  const source = 'https://cdn.example.com/tv/show/S01/E01/master.m3u8';
  assert.equal(normalizedStreamUrl(source), source);
  assert.equal(await resolvePlayableStreamUrl(source), source);
  assert.deepEqual(requests, [source]);
});

test('Avec un proxy HLS configuré, les sources passent par le proxy sans requête client préalable', async () => {
  process.env.EXPO_PUBLIC_HLS_PROXY_URL = 'https://proxy.example.com/hls';
  try {
    const requests = [];
    const { normalizedStreamUrl, resolvePlayableStreamUrl, resolveVariantUrl } = createLoader({
      './access': { apiHeaders: () => ({}) },
    }, {
      fetch: async url => { requests.push(url); return { ok: true, text: async () =>
        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=200\nvideo.m3u8' }; },
    })('src/api/hls.ts');
    const source = 'https://cdn.example.com/tv/show/S01/E01/master.m3u8';
    const normalized = await resolvePlayableStreamUrl(source);
    assert.ok(normalized.startsWith('https://proxy.example.com/hls/manifest.m3u8?'));
    assert.equal(new URL(normalized).searchParams.get('url'), source);
    assert.equal(requests.length, 0, 'Pas de requête client avant le chargement natif');
    assert.equal(normalizedStreamUrl(source), normalized);
    assert.equal(normalizedStreamUrl(normalized), normalized, 'Une URL déjà proxifiée reste inchangée');
    assert.equal(await resolveVariantUrl(normalized), 'https://proxy.example.com/hls/video.m3u8');
    assert.deepEqual(requests, [normalized]);
  } finally {
    delete process.env.EXPO_PUBLIC_HLS_PROXY_URL;
  }
});
