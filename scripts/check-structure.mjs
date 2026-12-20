// Sprints 4 to 6: keeps the split code split. Run by `npm run structure` and in CI. Exits 1 on any problem.
//   1. No file in server/features/ or server/lib/ is over 800 lines.
//   2. The big files not split yet may shrink but never grow (CEILING below). Sprint 6 takes them under 800 and empties the list.
//   3. A feature never imports another feature's data layer (data.js, or a queries/ folder). It calls that feature's service instead.
//   4. server/lib/ is shared by everything, so it never imports from a feature.
//   5. No SQL in a route file: routes read the request and check rights, the service and data files do the rest.
//   6. Every feature folder has a README.md.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const MAX_LINES = 800;
// Line counts now (server/index.js after Sprint 5). Lower a number when a file shrinks; never raise one.
export const CEILING = {
  'public/app.js': 7429,
  'server/index.js': 3487,
  'server/db.js': 1376,
  'tests/rules.test.js': 1765,
};
let base = root;
const rel = f => relative(base, f).split(sep).join('/');
const walk = d =>
  existsSync(d)
    ? readdirSync(d, { withFileTypes: true }).flatMap(e =>
        e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(join(d, e.name))) : /\.(m?js|cjs)$/.test(e.name) ? [join(d, e.name)] : [],
      )
    : [];
const lineCount = t => t.split('\n').length - (t.endsWith('\n') ? 1 : 0);
const featureOf = f => rel(f).match(/^server\/features\/([^/]+)\//)?.[1];

// dir: the folder to check (the repository by default; tests pass a made-up one).
export function checkStructure(dir = root) {
  base = dir;
  const problems = [];
  const all = ['server', 'scripts', 'public', 'tests'].flatMap(d => walk(join(base, d)));
  for (const f of all) {
    const r = rel(f);
    const text = readFileSync(f, 'utf8');
    const n = lineCount(text);
    if (CEILING[r] != null) {
      if (n > CEILING[r]) problems.push(`${r} has grown to ${n} lines (it may not pass ${CEILING[r]} until it is split). Put new code in a feature folder.`);
    } else if (n > MAX_LINES) problems.push(`${r} is ${n} lines; the most is ${MAX_LINES}. Split it by topic.`);
    if (!r.startsWith('server/')) continue;
    const mine = featureOf(f);
    for (const m of text.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\)/gm)) {
      const target = rel(resolve(dirname(f), m[1] || m[2]));
      const theirs = target.match(/^server\/features\/([^/]+)\/(.*)$/);
      if (r.startsWith('server/lib/') && theirs) problems.push(`${r} imports ${target}: server/lib/ may not depend on a feature.`);
      if (theirs && mine && theirs[1] !== mine && /^(data\.js|queries\/)/.test(theirs[2])) {
        problems.push(`${r} imports ${target}, the data layer of the ${theirs[1]} feature. Call a function from its service instead.`);
      }
    }
    if (mine && /(^|\/)routes\.js$/.test(r) && /\bdb\s*\.|\.prepare\s*\(/.test(text)) problems.push(`${r} has SQL in it; move it to the feature's data.js.`);
  }
  const fdir = join(base, 'server', 'features');
  for (const d of existsSync(fdir) ? readdirSync(fdir, { withFileTypes: true }) : []) {
    if (d.isDirectory() && !existsSync(join(fdir, d.name, 'README.md'))) problems.push(`server/features/${d.name}/ has no README.md.`);
  }
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const p = checkStructure();
  if (p.length) {
    console.log(`Structure check failed:\n  ${p.join('\n  ')}`);
    process.exit(1);
  }
  console.log("Structure check passed: no file over the limit, no feature reads another feature's data.");
}
