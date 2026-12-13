const { performance } = require('node:perf_hooks');
const assert = require('node:assert/strict');
const { createLoader } = require('../tests/load.cjs');
const load = createLoader();
const { CATALOG, CATALOG_BY_ID } = load('src/data/catalog.ts');
const ids = CATALOG.filter((_, index) => index % 10 === 0).slice(0, 500).map(item => item.id);
const favoriteSet = new Set(ids);

function measure(fn) {
  for (let i = 0; i < 3; i++) fn();
  const samples = [];
  for (let sample = 0; sample < 7; sample++) {
    const start = performance.now();
    for (let repeat = 0; repeat < 5; repeat++) fn();
    samples.push((performance.now() - start) / 5);
  }
  samples.sort((a, b) => a - b);
  return { medianMs: +samples[3].toFixed(3), minMs: +samples[0].toFixed(3), maxMs: +samples[6].toFixed(3) };
}

const favoritesBefore = () => CATALOG.filter(item => ids.includes(item.id));
const favoritesAfter = () => CATALOG.filter(item => favoriteSet.has(item.id));
const historyBefore = () => ids.map(id => CATALOG.find(item => item.id === id));
const historyAfter = () => ids.map(id => CATALOG_BY_ID.get(id));
assert.deepEqual(favoritesBefore(), favoritesAfter());
assert.deepEqual(historyBefore(), historyAfter());

const { createProgressReporter } = load('src/playback/progress.ts');
let clock = 0, writes = 0;
const report = createProgressReporter(() => writes++, () => clock);
for (clock = 0; clock < 60000; clock += 500) report(clock / 1000, 120);
console.log(JSON.stringify({ catalogItems: CATALOG.length, selectedItems: ids.length,
  favorites: { before: measure(favoritesBefore), after: measure(favoritesAfter) },
  historyLookup: { before: measure(historyBefore), after: measure(historyAfter) },
  progressWritesPerMinute: { before: 120, after: writes },
}, null, 2));
