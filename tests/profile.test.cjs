const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { create, act } = require('react-test-renderer');
const { createLoader } = require('./load.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;
// A backend is configured here so the sign-in entry point is rendered.
process.env.EXPO_PUBLIC_API_URL = 'https://api.example.com';

async function fixture() {
  class Value { setValue() {} }
  const animation = () => ({ start(fn) { fn?.(); } });
  const rec = { key: 'download', status: 'done', createdAt: 1 };
  let played = null;
  const load = createLoader({
    'react-native': { View: 'View', Text: 'Text', TouchableOpacity: 'TouchableOpacity', ScrollView: 'ScrollView',
      Dimensions: { get: () => ({ width: 400 }) }, Platform: { OS: 'ios' }, StyleSheet: { create: x => x },
      Animated: { Value, View: 'View', spring: animation, timing: animation, parallel: animation } },
    '@expo/vector-icons/Ionicons': 'Ionicons',
    'expo-haptics': { selectionAsync: async () => {} },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    './common': { ScreenBackground: 'Background', MediaPosterCard: 'Poster', AvatarPlaceholder: 'Avatar' },
    './DownloadCard': { DownloadCard: 'Download', formatBytes: n => String(n) },
    '../downloads/DownloadsContext': { useDownloads: () => ({
      downloads: [rec], totalBytes: 10, pauseDownload() {}, resumeDownload() {}, removeDownload() {},
    }) },
    './AuthView': { AuthView: 'Auth' },
    '../hooks/useCustomSources': { useCustomSources: () => ({ sources: [], addSource: async () => true, removeSource: async () => {} }) },
    '../storage/customSources': { customSourceToMediaItem: source => ({ id: source.id, title: source.title }) },
  });
  const { ProfileScreen } = load('src/components/ProfileScreen.tsx');
  const props = { isGuest: true, favoriteItems: [{ id: 'favorite' }], continueWatchingItems: [],
    onSelectItem() {}, onPlayItem() {}, onPlayDownload: r => { played = r; } };
  let root;
  await act(async () => { root = create(React.createElement(ProfileScreen, props)); });
  const button = text => root.root.findAllByType('TouchableOpacity').find(b =>
    b.findAllByType('Text').some(t => t.children.join('').includes(text)));
  return { root, props, rec, button, get played() { return played; },
    update: patch => act(async () => root.update(React.createElement(ProfileScreen, { ...props, ...patch }))),
    unmount: () => act(async () => root.unmount()) };
}

test('Un invité peut voir ses favoris et lire ses téléchargements sans ouvrir la connexion', async () => {
  const f = await fixture();
  try {
    assert.equal(f.root.root.findAllByType('Auth').length, 0);
    assert.equal(f.root.root.findByType('Poster').props.item.id, 'favorite');
    assert.ok(f.root.root.findAllByType('Text').some(t => t.children.join('') === 'Invité'));
    await act(async () => f.button('Téléchargés').props.onPress());
    await act(async () => f.root.root.findByType('Download').props.onPlay());
    assert.equal(f.played, f.rec);
    assert.equal(f.root.root.findAllByType('Auth').length, 0);
    assert.equal(f.button('Se déconnecter'), undefined);
  } finally { await f.unmount(); }
});

test('La connexion est facultative et peut être quittée pour continuer en invité', async () => {
  const f = await fixture();
  try {
    await act(async () => f.button('Se connecter').props.onPress());
    assert.equal(f.root.root.findAllByType('Auth').length, 1);
    await act(async () => f.button('Continuer en invité').props.onPress());
    assert.equal(f.root.root.findAllByType('Auth').length, 0);
    assert.equal(f.root.root.findByType('Poster').props.item.id, 'favorite');
  } finally { await f.unmount(); }
});

test('Après connexion, le profil du compte remplace le formulaire et propose la déconnexion', async () => {
  const f = await fixture();
  try {
    await act(async () => f.button('Se connecter').props.onPress());
    await f.update({ isGuest: false, accountName: 'Valentin', accountEmail: 'test@example.com', onLogout() {} });
    assert.equal(f.root.root.findAllByType('Auth').length, 0);
    assert.ok(f.button('Se déconnecter'));
    assert.equal(f.button('Se connecter pour synchroniser'), undefined);
    assert.ok(f.root.root.findAllByType('Text').some(t => t.children.join('') === 'Valentin'));
  } finally { await f.unmount(); }
});
