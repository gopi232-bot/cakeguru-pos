// R145: the split code stays split (scripts/check-structure.mjs, run in CI).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkStructure, MAX_LINES } from '../scripts/check-structure.mjs';

test('R145 the code as it is passes the structure check', () => {
  assert.deepEqual(checkStructure(), []);
});

test("R145 a long file, a feature reading another feature's data, SQL in a route and a missing README all fail", () => {
  const dir = mkdtempSync(join(tmpdir(), 'bw-structure-'));
  try {
    const put = (p, text) => {
      mkdirSync(join(dir, p, '..'), { recursive: true });
      writeFileSync(join(dir, p), text);
    };
    put('server/features/cakes/README.md', '# Cakes\n');
    put('server/features/cakes/data.js', 'export const rows = () => [];\n');
    put('server/features/cakes/service.js', "import { rows } from './data.js';\nexport const list = () => rows();\n");
    put('server/features/orders/README.md', '# Orders\n');
    put(
      'server/features/orders/service.js',
      "import { rows } from '../cakes/data.js';\nimport { list } from '../cakes/service.js';\nexport const x = () => [rows, list];\n",
    );
    put('server/features/orders/routes.js', "export const r = db => db.prepare('SELECT 1');\n");
    put('server/features/stock/service.js', 'export const y = 1;\n');
    put('server/lib/helper.js', "import { list } from '../features/cakes/service.js';\nexport const z = list;\n");
    put('server/features/cakes/long.js', 'export const n = 1;\n'.repeat(MAX_LINES + 1));
    put('server/features/cakes/deps.js', 'export const d = {};\n');
    put('server/features/cakes/late.js', "export const app = () => import('../../index.js');\n");
    const p = checkStructure(dir);
    assert.equal(p.length, 7, p.join('\n'));
    assert.ok(p.some(l => l.includes('orders/service.js imports server/features/cakes/data.js')));
    assert.ok(!p.some(l => l.includes('cakes/service.js imports')), "a feature may read its own data and another feature's service");
    assert.ok(p.some(l => l.includes('orders/routes.js has SQL')));
    assert.ok(p.some(l => l.includes('cakes/deps.js')));
    assert.ok(p.some(l => l.includes('cakes/late.js imports server/index.js')));
    assert.ok(p.some(l => l.includes('stock/ has no README')));
    assert.ok(p.some(l => l.includes('server/lib/helper.js imports')));
    assert.ok(p.some(l => l.includes(`long.js is ${MAX_LINES + 1} lines`)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
