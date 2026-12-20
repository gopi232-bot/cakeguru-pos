// R145: a feature that still takes things from server/index.js (its deps.js) gets every one of them. Sprint 5 once
// stopped passing one (the kitchen report rows) and only two report tests noticed; this checks them all at once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const folder = mkdtempSync(join(tmpdir(), 'bw-deps-'));
process.env.DB_PATH = join(folder, 'deps.sqlite');
process.env.LOG_QUIET = '1';
await import('../server/index.js');

const featuresDir = new URL('../server/features/', import.meta.url);
const filesIn = dir => readdirSync(dir).flatMap(n => (statSync(join(dir, n)).isDirectory() ? filesIn(join(dir, n)) : n.endsWith('.js') ? [join(dir, n)] : []));
// Every `deps.name` in a feature's code, also when Prettier puts `.name` on the next line (not the file name deps.js).
export const depsRead = text => new Set([...text.matchAll(/\bdeps\s*\.\s*(?!js\b)([A-Za-z_$][\w$]*)/g)].map(m => m[1]));

test('R145 every deps.<name> a feature reads is handed over by server/index.js', async () => {
  const features = readdirSync(featuresDir).filter(n => readdirSync(new URL(`${n}/`, featuresDir)).includes('deps.js'));
  assert.ok(features.length >= 8, `features with a deps.js: ${features.join(', ')}`);
  for (const f of features) {
    const { deps } = await import(new URL(`${f}/deps.js`, featuresDir));
    const read = new Set();
    for (const file of filesIn(fileURLToPath(new URL(`${f}/`, featuresDir)))) for (const n of depsRead(readFileSync(file, 'utf8'))) read.add(n);
    const missing = [...read].filter(n => deps[n] === undefined);
    assert.deepEqual(missing, [], `${f} reads these from deps.js but server/index.js does not pass them`);
  }
});

test('R145 the deps scan also finds a name Prettier moved to the next line', () => {
  assert.deepEqual([...depsRead('const a = deps\n      .kitchenReportRows(p);\nconst b = deps.moveStock; // see deps.js')], ['kitchenReportRows', 'moveStock']);
});
