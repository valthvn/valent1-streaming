const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { create, act } = require('react-test-renderer');
const { createLoader, deferred } = require('./load.cjs');
global.IS_REACT_ACT_ENVIRONMENT = true;

async function fixture(permission = async () => ({ granted: true })) {
  const listeners = new Map();
  let starts = 0, aborts = 0, value, root;
  const results = [];
  const module = {
    addListener(event, fn) { listeners.set(event, fn); return { remove: () => listeners.delete(event) }; },
    requestPermissionsAsync: permission, start() { starts++; }, abort() { aborts++; }, stop() {},
  };
  const { useVoiceSearch } = createLoader({ 'react-native': { Platform: { OS: 'ios' } },
    'expo-speech-recognition': { ExpoSpeechRecognitionModule: module } })('src/hooks/useVoiceSearch.ts');
  function Probe() { value = useVoiceSearch(text => results.push(text)); return null; }
  await act(async () => { root = create(React.createElement(Probe)); });
  return { get value() { return value; }, get starts() { return starts; }, get aborts() { return aborts; }, results,
    emit: (event, payload) => listeners.get(event)?.(payload), unmount: () => act(async () => root.unmount()) };
}

test('Quitter la recherche pendant la permission ne démarre pas un micro invisible', async () => {
  const gate = deferred();
  const f = await fixture(() => gate.promise);
  const pending = f.value.startListening();
  await f.unmount();
  gate.resolve({ granted: true });
  await pending;
  assert.equal(f.starts, 0);
});

test('Annuler la dictée bloque les résultats tardifs et le démontage arrête le micro', async () => {
  const f = await fixture();
  await act(async () => f.value.startListening());
  await act(async () => {
    f.emit('result', { results: [{ transcript: 'film' }], isFinal: false });
    f.value.cancel();
    f.emit('result', { results: [{ transcript: 'late' }], isFinal: true });
  });
  assert.deepEqual(f.results, ['film']);
  await act(async () => f.value.startListening());
  await f.unmount();
  assert.equal(f.aborts, 2);
});
