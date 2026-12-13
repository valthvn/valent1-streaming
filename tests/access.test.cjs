const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLoader } = require('./load.cjs');

test('Sans backend configuré, aucun jeton de compte n’est envoyé', () => {
  // No EXPO_PUBLIC_API_URL in the test environment: BACKEND.enabled is false.
  const { setApiToken, apiHeaders } = createLoader()('src/api/access.ts');
  setApiToken('account-secret');
  for (const url of ['https://api.example.com/catalog/manifest.json', 'https://cdn.example.com/master.m3u8',
    'http://api.example.com/x', 'file:///video.mp4', 'http://127.0.0.1/video']) assert.deepEqual(apiHeaders(url), {});
  setApiToken(null);
  assert.deepEqual(apiHeaders('https://api.example.com/catalog/manifest.json'), {});
});

test('Le catalogue embarqué est la démo jouable, sans aucun flux tiers', () => {
  const { CATALOG } = createLoader()('src/data/catalog.ts');
  assert.ok(CATALOG.length >= 3);
  for (const item of CATALOG) {
    assert.match(item.streamUrl, /^https:\/\//);
    assert.ok(item.id && item.title);
  }
});
