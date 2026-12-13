const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { create, act } = require('react-test-renderer');
const { createLoader, deferred } = require('./load.cjs');
global.IS_REACT_ACT_ENVIRONMENT = true;

async function fixture(status = 'readyToPlay', resolver = async () => null, orientationOverrides = {}, playerOverrides = {}) {
  const players = [];
  class Value {
    setValue() {} stopAnimation() {} interpolate() { return 0; }
  }
  const animation = () => ({ start() {}, stop() {} });
  function useVideoPlayer(source, setup) {
    return React.useMemo(() => {
      const listeners = new Map();
      const p = {
        source, status, currentTime: 0, duration: 120, playing: false,
        availableAudioTracks: [], availableSubtitleTracks: [], audioTrack: null, subtitleTrack: null, plays: 0,
        ...playerOverrides,
        play() { this.playing = true; this.plays++; }, pause() { this.playing = false; },
        emit(event, payload) { Object.assign(this, payload); for (const fn of listeners.get(event) ?? []) fn(payload); },
        addListener(event, fn) {
          if (!listeners.has(event)) listeners.set(event, new Set());
          listeners.get(event).add(fn);
          return { remove: () => listeners.get(event).delete(fn) };
        },
      };
      players.push(p); setup(p); return p;
    }, [JSON.stringify(source)]);
  }
  function useEvent(player, event, initial) {
    const [value, setValue] = React.useState(initial);
    React.useEffect(() => {
      setValue(initial);
      const sub = player.addListener(event, setValue);
      return () => sub.remove();
    }, [player, event]);
    return value;
  }
  const native = Object.fromEntries(['Text', 'View', 'TouchableOpacity', 'TouchableWithoutFeedback', 'StatusBar', 'ScrollView', 'ActivityIndicator'].map(name => [name, name]));
  const load = createLoader({
    'react-native': { ...native, Platform: { OS: 'ios' }, StyleSheet: { create: x => x, absoluteFill: {} },
      useWindowDimensions: () => ({ width: 400, height: 800 }),
      AppState: { addEventListener: () => ({ remove() {} }) },
      Animated: { Value, View: 'View', timing: animation, spring: animation, sequence: animation, parallel: animation, loop: animation },
    },
    'expo-video': { useVideoPlayer, VideoView: 'VideoView' }, 'expo': { useEvent },
    '@expo/vector-icons/Ionicons': 'Ionicons', '@react-native-community/slider': 'Slider',
    'expo-screen-orientation': { OrientationLock: { DEFAULT: 'default', PORTRAIT_UP: 'portrait', LANDSCAPE: 'landscape' },
      Orientation: { PORTRAIT_UP: 1, LANDSCAPE_LEFT: 3, LANDSCAPE_RIGHT: 4 }, lockAsync: async () => {}, unlockAsync: async () => {},
      getOrientationAsync: async () => 1, addOrientationChangeListener: () => ({ remove() {} }), ...orientationOverrides },
    'expo-haptics': { ImpactFeedbackStyle: {}, impactAsync: async () => {} },
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '../api/hls': { resolveVariantUrl: resolver, resolvePlayableStreamUrl: async url => url },
  });
  const { VideoPlayerView } = load('src/components/VideoPlayerView.tsx');
  let root;
  await act(async () => { root = create(React.createElement(VideoPlayerView, {
    streamUrl: 'https://example.com/master.m3u8', title: 'Test', initialTime: 20, onClose() {},
  })); });
  return { players, root, updateSource: url => act(async () => root.update(React.createElement(VideoPlayerView, {
    streamUrl: url, title: 'Test', initialTime: 20, onClose() {},
  }))), unmount: () => act(async () => root.unmount()) };
}

async function audioRows(f) {
  const button = f.root.root.findAllByType('TouchableOpacity').find(button =>
    button.findAllByType('Ionicons').some(icon => icon.props.name === 'chatbubble-ellipses-outline'));
  await act(async () => button.props.onPress());
  return () => f.root.root.findAll(node => node.type?.name === 'OptionRow');
}

test('Le menu conserve deux pistes françaises et coche seulement la piste iOS active', async () => {
  const stereo = { language: 'fr', label: 'Français stéréo', name: 'Stéréo' };
  const surround = { language: 'fr', label: 'Français 5.1', name: '5.1' };
  const full = { language: 'fr', label: 'Français complet', name: 'Complet' };
  const sdh = { language: 'fr', label: 'Français SDH', name: 'SDH' };
  const f = await fixture('readyToPlay', async () => null, {}, {
    availableAudioTracks: [stereo, surround], audioTrack: surround,
    availableSubtitleTracks: [full, sdh], subtitleTrack: sdh,
  });
  try {
    const rows = await audioRows(f);
    const audio = rows().filter(row => row.props.title === 'Français (VF)');
    assert.equal(audio.length, 2);
    assert.deepEqual(audio.map(row => row.props.selected), [false, true]);
    const subs = rows().filter(row => row.props.title === 'Français (Complet)');
    assert.equal(subs.length, 2);
    assert.deepEqual(subs.map(row => row.props.selected), [false, true]);
    await act(async () => rows().find(row => row.props.title === 'Désactivés').props.onPress());
    assert.equal(f.players[0].subtitleTrack, null);
    await act(async () => f.players[0].emit('subtitleTrackChange', { subtitleTrack: null }));
    assert.equal(rows().find(row => row.props.title === 'Désactivés').props.selected, true);
    assert.equal(rows().filter(row => row.props.title === 'Français (Complet)').some(row => row.props.selected), false);
  } finally { await f.unmount(); }
});

test('Un changement de source retire les pistes périmées, même sans événement pistes', async () => {
  const track = { id: 'old', language: 'en', label: 'English' };
  const f = await fixture('readyToPlay', async () => null, {}, {
    availableAudioTracks: [track], audioTrack: track,
  });
  try {
    const rows = await audioRows(f);
    assert.ok(rows().some(row => row.props.title === 'Anglais (VO)'));
    // useVideoPlayer creates another native player on a new URI.
    await f.updateSource('https://example.com/other.m3u8');
    const p = f.players.at(-1);
    await act(async () => p.emit('sourceChange', {}));
    assert.equal(rows().some(row => row.props.title === 'Anglais (VO)'), false);
    await act(async () => f.players[0].emit('audioTrackChange', { audioTrack: track }));
    assert.equal(rows().some(row => row.props.title === 'Anglais (VO)'), false);
  } finally { await f.unmount(); }
});

test('Un retour de buffering ne ramène pas la vidéo à sa position initiale', async () => {
  const f = await fixture();
  const p = f.players[0];
  assert.equal(p.currentTime, 20);
  p.currentTime = 40;
  await act(async () => p.emit('statusChange', { status: 'loading' }));
  await act(async () => p.emit('statusChange', { status: 'readyToPlay' }));
  assert.equal(p.currentTime, 40);
  assert.equal(p.plays, 1);
  await f.unmount();
});

test('Le statut prêt de la source précédente ne démarre pas une nouvelle source encore en chargement', async () => {
  const f = await fixture('loading');
  try {
    await act(async () => f.players[0].emit('statusChange', { status: 'readyToPlay' }));
    assert.equal(f.players[0].plays, 1);
    await f.updateSource('https://example.com/other.m3u8');
    const p = f.players.at(-1);
    assert.equal(p.plays, 0);
    await act(async () => p.emit('statusChange', { status: 'readyToPlay' }));
    assert.equal(p.plays, 1);
  } finally { await f.unmount(); }
});

test('Le hook relit une transition native survenue avant son abonnement passif', async () => {
  const listeners = new Set();
  const player = { status: 'loading', addListener(event, listener) {
    listeners.add(listener); return { remove: () => listeners.delete(listener) };
  } };
  const { usePlayerEvent } = createLoader()('src/playback/usePlayerEvent.ts');
  let value, root;
  function Child() { value = usePlayerEvent(player, 'statusChange', () => ({ status: player.status })); return null; }
  function Parent() {
    React.useLayoutEffect(() => {
      player.status = 'readyToPlay';
      for (const listener of listeners) listener({ status: player.status });
    }, []);
    return React.createElement(Child);
  }
  await act(async () => { root = create(React.createElement(Parent)); });
  assert.equal(value.status, 'readyToPlay');
  await act(async () => root.unmount());
});

test('Le repli asynchrone ne se désactive pas en modifiant fallbackTried', async () => {
  const gate = deferred();
  const f = await fixture('error', () => gate.promise);
  assert.equal(f.players.length, 1);
  await act(async () => gate.resolve('https://example.com/variant.m3u8'));
  assert.equal(f.players.length, 2);
  assert.equal(f.players[1].source.uri, 'https://example.com/variant.m3u8');
  await f.unmount();
});

test('Le plein écran manuel résiste à une orientation portrait arrivée en retard', async () => {
  let listener;
  const initial = deferred();
  const locks = [];
  const f = await fixture('readyToPlay', async () => null, {
    getOrientationAsync: () => initial.promise,
    lockAsync: async lock => { locks.push(lock); },
    addOrientationChangeListener: fn => { listener = fn; return { remove() {} }; },
  });
  const fullscreenButton = name => f.root.root.findAllByType('TouchableOpacity').find(button =>
    button.findAllByType('Ionicons').some(icon => icon.props.name === name));
  await act(async () => fullscreenButton('expand-outline').props.onPress());
  assert.ok(fullscreenButton('contract-outline'));
  await act(async () => {
    listener({ orientationInfo: { orientation: 1 } });
    initial.resolve(1);
  });
  assert.ok(fullscreenButton('contract-outline'), 'Un événement portrait tardif ne doit pas annuler le choix manuel');
  assert.equal(locks.at(-1), 'landscape');
  await act(async () => fullscreenButton('contract-outline').props.onPress());
  await act(async () => listener({ orientationInfo: { orientation: 3 } }));
  assert.ok(fullscreenButton('expand-outline'));
  assert.equal(locks.at(-1), 'portrait');
  await f.unmount();
});

test('Les verrous natifs restent ordonnés et une erreur ne bloque pas la commande suivante', async () => {
  const first = deferred();
  const calls = [];
  const load = createLoader({ 'expo-screen-orientation': { lockAsync: lock => {
    calls.push(lock);
    return lock === 'default' ? first.promise : Promise.resolve();
  } } });
  const { lockScreenOrientation } = load('src/playback/orientation.ts');
  const startup = lockScreenOrientation('default');
  const fullscreen = lockScreenOrientation('landscape');
  await Promise.resolve();
  assert.deepEqual(calls, ['default']);
  first.reject(new Error('orientation unavailable'));
  await assert.rejects(startup);
  await fullscreen;
  assert.deepEqual(calls, ['default', 'landscape']);
});
