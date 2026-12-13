const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { create, act } = require('react-test-renderer');
const { createLoader, memoryStorage, deferred } = require('./load.cjs');
global.IS_REACT_ACT_ENVIRONMENT = true;

async function fixture(network, download, cover = async () => null) {
  const events = [];
  let networkListener;
  const store = memoryStorage();
  class Directory {
    constructor(...parts) { this.uri = parts.join('/'); }
    delete() { events.push('delete'); }
  }
  const load = createLoader({
    '@react-native-async-storage/async-storage': store,
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    'expo-network': { getNetworkStateAsync: network,
      addNetworkStateListener: listener => { networkListener = listener; return { remove() {} }; } },
    'expo-file-system': { Directory, File: class {}, Paths: { document: 'file://test', availableDiskSpace: 20 * 1024 ** 3 } },
    '../api/hlsOffline': {
      downloadHlsOffline: (...args) => download(events, ...args), downloadCover: cover,
      probeLocalBundle: () => true, repairExistingMp4: () => false,
      OFFLINE_QUALITY_LABEL: { eco: 'eco', hd: 'hd', source: 'source' },
    },
  });
  const { DownloadsProvider, useDownloads } = load('src/downloads/DownloadsContext.tsx');
  let value, root;
  function Probe() { value = useDownloads(); return null; }
  await act(async () => { root = create(React.createElement(DownloadsProvider, null, React.createElement(Probe))); });
  return { events, store, networkChanged: state => networkListener(state),
    get value() { return value; }, unmount: () => act(async () => root.unmount()) };
}

function cancellable(events, url, quality, dir, { signal }) {
  events.push(`start:${url}`);
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => setTimeout(() => {
      events.push('settled'); reject(new DOMException('Aborted', 'AbortError'));
    }, 10), { once: true });
  });
}

const media = id => ({ id, title: id, streamUrl: `https://example.com/${id}/master.m3u8`, posterUrl: '' });

test('Un seul téléchargement est réservé pendant une vérification réseau lente', async () => {
  const gate = deferred();
  let networkCalls = 0;
  const f = await fixture(() => { networkCalls++; return gate.promise; }, cancellable);
  await act(async () => f.value.startDownload(media('a'), null, 'source'));
  await act(async () => f.value.startDownload(media('b'), null, 'hd'));
  assert.equal(networkCalls, 1);
  await act(async () => gate.resolve({ isConnected: true }));
  assert.equal(f.events.filter(e => e.startsWith('start:')).length, 1);
  await act(async () => f.value.pauseDownload('movie:b'));
  await act(async () => f.value.removeDownload('movie:a'));
  assert.ok(f.events.indexOf('settled') < f.events.indexOf('delete'));
  assert.equal(f.value.downloads.find(r => r.mediaId === 'b').status, 'paused');
  await f.unmount();
});

test('Une reprise attend la fin du téléchargement annulé avant de relancer', async () => {
  const f = await fixture(async () => ({ isConnected: true }), cancellable);
  await act(async () => f.value.startDownload(media('a'), null, 'hd'));
  await act(async () => {
    f.value.pauseDownload('movie:a');
    f.value.resumeDownload('movie:a');
    await new Promise(resolve => setTimeout(resolve, 20));
  });
  assert.deepEqual(f.events.slice(0, 3), ['start:https://example.com/a/master.m3u8', 'settled', 'start:https://example.com/a/master.m3u8']);
  await act(async () => f.value.removeDownload('movie:a'));
  await f.unmount();
});

test('Le choix de qualité reçoit la master originale, sans variante forcée 720p', async () => {
  const calls = [];
  const f = await fixture(async () => ({ isConnected: true }), async (events, url, quality) => {
    calls.push([url, quality]);
    return { localUri: 'file://video.mp4', bytesTotal: 1024, segments: 1, qualityLabel: 'source', duration: 120 };
  });
  const item = media('a');
  item.streamUrl = 'https://cdn.example.com/tv/title/S1/E1/master.m3u8';
  await act(async () => f.value.startDownload(item, null, 'source'));
  assert.deepEqual(calls, [[item.streamUrl, 'source']]);
  assert.equal(f.value.downloads[0].status, 'done');
  await f.unmount();
});

test('Passer hors ligne pendant la jaquette conserve la vidéo terminée et lisible', async () => {
  const cover = deferred();
  let downloads = 0;
  const f = await fixture(async () => ({ isConnected: true }), async () => {
    downloads++;
    return { localUri: 'file://video.mp4', bytesTotal: 1024, segments: 1, qualityLabel: 'source', duration: 120 };
  }, () => cover.promise);
  await act(async () => f.value.startDownload(media('a'), null, 'hd'));
  assert.equal(f.value.downloads[0].status, 'done');
  await act(async () => f.networkChanged({ isConnected: false }));
  assert.equal(f.value.downloads[0].status, 'done');
  assert.equal(f.value.getLocalUri('a'), 'file://video.mp4');
  await act(async () => {
    cover.resolve(null);
    f.networkChanged({ isConnected: true });
  });
  assert.equal(downloads, 1);
  await f.unmount();
});
