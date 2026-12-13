const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLoader } = require('./load.cjs');

function fixture(fetch, globals = {}, fileSystem = {}) {
  const writes = [];
  class File {
    constructor(dir, name) { this.name = name; }
    get exists() { return false; }
    write() { writes.push(this.name); }
  }
  const load = createLoader({ 'expo-file-system': { File, Directory: class {}, FileMode: {}, ...fileSystem }, 'mux.js': {} }, { fetch, ...globals });
  return { writes, api: load('src/api/hlsOffline.ts'), dir: { create() {} } };
}

test('Les flux live, chiffrés et fMP4 non pris en charge échouent avant téléchargement', async () => {
  for (const extra of ['', '#EXT-X-ENDLIST\n#EXT-X-KEY:METHOD=AES-128,URI="key"', '#EXT-X-ENDLIST\n#EXT-X-MAP:URI="init.mp4"']) {
    let calls = 0;
    const f = fixture(async () => { calls++; return { ok: true, text: async () => `#EXTM3U\n#EXTINF:6,\nseg.ts\n${extra}` }; });
    await assert.rejects(f.api.downloadHlsOffline('https://example.com/master.m3u8', 'hd', f.dir));
    assert.equal(calls, 1);
    assert.equal(f.writes.length, 0);
  }
});

test('La finalisation garde les fragments mais refuse de remplir le disque avec une seconde copie', async () => {
  const f = fixture(async url => url.endsWith('master.m3u8')
    ? { ok: true, text: async () => '#EXTM3U\n#EXTINF:6,\nseg.ts\n#EXT-X-ENDLIST' }
    : { ok: true, arrayBuffer: async () => Uint8Array.from([0x47, ...new Array(187).fill(0)]).buffer }, {},
    { Paths: { availableDiskSpace: 0 } });
  await assert.rejects(f.api.downloadHlsOffline('https://example.com/master.m3u8', 'hd', f.dir), /Espace disque insuffisant pour finaliser/);
  assert.deepEqual(f.writes, ['tmp_seg_00000.ts']);
});

test('Une erreur de segment arrête et attend tous les autres workers', async () => {
  let pending = 0;
  const f = fixture(async (url, init) => {
    if (url.endsWith('master.m3u8')) return { ok: true, text: async () =>
      '#EXTM3U\n#EXTINF:6,\n0.ts\n#EXTINF:6,\n1.ts\n#EXTINF:6,\n2.ts\n#EXTINF:6,\n3.ts\n#EXT-X-ENDLIST' };
    if (url.endsWith('0.ts')) return { ok: true, arrayBuffer: async () => new Uint8Array([0]).buffer };
    pending++;
    return new Promise((resolve, reject) => init.signal.addEventListener('abort', () => {
      pending--; reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true }));
  });
  await assert.rejects(f.api.downloadHlsOffline('https://example.com/master.m3u8', 'hd', f.dir), /Segment 1\/4 invalide/);
  assert.equal(pending, 0);
  assert.deepEqual(f.writes, []);
});

test('Le timeout hors-ligne couvre les corps de playlist bloqués et les retente', async () => {
  let calls = 0;
  const f = fixture(async (url, init) => {
    calls++;
    return { ok: true, text: () => new Promise((resolve, reject) => init.signal.addEventListener('abort', () =>
      reject(new DOMException('Aborted', 'AbortError')), { once: true })) };
  }, { setTimeout: (fn, delay) => setTimeout(fn, Math.min(delay, 5)) });
  await assert.rejects(f.api.downloadHlsOffline('https://example.com/master.m3u8', 'hd', f.dir), { name: 'TimeoutError' });
  assert.equal(calls, 4);
});
