const fs = require('node:fs');
const { createLoader } = require('../tests/load.cjs');
const { validateCatalog, validateManifest } = createLoader()('src/data/remoteCatalog.ts');
async function main() {
  const input = process.argv[2];
  let text, manifest;
  if (input?.startsWith('https://')) {
    const metadata = await fetch(new URL('./manifest.json', input), { signal: AbortSignal.timeout(30000) });
    if (!metadata.ok) throw Error(`Manifest HTTP ${metadata.status}`);
    manifest = validateManifest(await metadata.json());
    const url = new URL(input);
    url.searchParams.set('v', manifest.version);
    const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw Error(`Catalogue HTTP ${response.status}`);
    text = await response.text();
    if (require('node:crypto').createHash('sha256').update(text).digest('hex') !== manifest.version) {
      throw Error('Catalogue hash differs from manifest');
    }
  } else text = fs.readFileSync(input, 'utf8');
  const items = validateCatalog(JSON.parse(text), manifest?.count);
  console.log(JSON.stringify({ valid: true, count: items.length, series: items.filter(i => i.type === 'series').length }));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
