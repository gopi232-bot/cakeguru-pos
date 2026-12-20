// A helper for splitting server/index.js (Sprints 4 to 6). For a range of lines it lists:
//   defines  - the top-level names declared in those lines
//   needs    - names it uses that are declared elsewhere in the file (they must move first, or be passed in)
//   imports  - names it uses that index.js imports from other files
//   usedBy   - names it defines that the rest of the file uses (index.js must import them back)
//   node scripts/split-map.mjs server/index.js 822 1108
import { readFileSync } from 'node:fs';
import * as espree from 'espree';
import * as eslintScope from 'eslint-scope';

export function splitMap(file, from, to) {
  const src = readFileSync(file, 'utf8');
  const ast = espree.parse(src, { ecmaVersion: 'latest', sourceType: 'module', loc: true, range: true });
  const scope = eslintScope.analyze(ast, { ecmaVersion: 2022, sourceType: 'module' });
  const mod = scope.globalScope.childScopes.find(s => s.type === 'module');
  const inRange = node => node.loc.start.line >= from && node.loc.end.line <= to;
  const defines = new Set(), elsewhere = new Set(), imported = new Set();
  for (const v of mod.variables) {
    const def = v.defs[0];
    if (!def) continue;
    if (def.type === 'ImportBinding') { imported.add(v.name); continue; }
    const top = ast.body.find(st => st.range[0] <= def.node.range[0] && def.node.range[1] <= st.range[1]);
    if (top && inRange(top)) defines.add(v.name); else elsewhere.add(v.name);
  }
  const needs = new Set(), imports = new Set(), usedBy = new Set();
  const walk = s => {
    for (const ref of s.references) {
      const v = ref.resolved;
      if (!v || v.scope !== mod) continue;
      const line = ref.identifier.loc.start.line, inside = line >= from && line <= to;
      if (inside && elsewhere.has(v.name)) needs.add(v.name);
      if (inside && imported.has(v.name)) imports.add(v.name);
      if (!inside && defines.has(v.name)) usedBy.add(v.name);
    }
    s.childScopes.forEach(walk);
  };
  walk(mod);
  // Statements that straddle the range boundary would be cut in half.
  const cut = ast.body.filter(st => (st.loc.start.line < from && st.loc.end.line >= from) || (st.loc.start.line <= to && st.loc.end.line > to)).map(st => `${st.loc.start.line}-${st.loc.end.line}`);
  const sort = s => [...s].sort();
  return { defines: sort(defines), needs: sort(needs), imports: sort(imports), usedBy: sort(usedBy), cut };
}

if (process.argv[1]?.endsWith('split-map.mjs')) {
  const [file, from, to] = process.argv.slice(2);
  const r = splitMap(file, Number(from), Number(to));
  for (const [k, v] of Object.entries(r)) console.log(`${k} (${v.length}): ${v.join(', ')}`);
}
