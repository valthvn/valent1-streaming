const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLoader } = require('./load.cjs');
const { sameTrack, uniqueTracks, trackLanguage } = createLoader()('src/playback/tracks.ts');

test('Les pistes de même langue gardent leurs identités Android et iOS', () => {
  const tracks = [
    { id: '1', language: 'fr', label: 'Français', name: 'Stéréo' },
    { id: '2', language: 'fr', label: 'Français', name: '5.1' },
  ];
  assert.equal(uniqueTracks(tracks).length, 2);
  assert.equal(sameTrack(tracks[0], tracks[1]), false);
  const ios = tracks.map(({ id, ...track }) => track);
  assert.equal(uniqueTracks(ios).length, 2);
  assert.equal(sameTrack(ios[0], ios[1]), false);
  assert.equal(uniqueTracks([ios[0], { ...ios[0] }]).length, 1);
  assert.equal(sameTrack(null, ios[0]), false);
});

test('Les locales françaises et codes ISO à trois lettres sont reconnus', () => {
  for (const language of ['fr', 'fr-CA', 'fr_FR', 'fra', 'fre']) {
    assert.equal(trackLanguage({ language }), 'fr');
  }
  assert.equal(trackLanguage({ language: 'en-US' }), 'en');
});
