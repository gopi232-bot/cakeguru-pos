// R142 done check: a new empty database and copies of existing ones must end at the same schema version with the
// same tables and columns once the app has started on them.
//   node scripts/schema-check.mjs tmp/big/3years.sqlite tmp/schema/shop-copy.sqlite
// Each database named is COPIED first (VACUUM INTO, read only) into a temporary folder; the files named are never
// opened for writing. Never name the live database while it could be written to by this script: it is only read.
// Prints the result and exits 1 when any copy differs from the new database.
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));

// Starts the app (without listening) on one database file in a child process and returns its schema.
export function schemaAfterStart(file, env = {}) {
  const code = `await import(${JSON.stringify(new URL('../server/index.js', import.meta.url).href)});
    const { db } = await import(${JSON.stringify(new URL('../server/db.js', import.meta.url).href)});
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
      .map(t => [t.name, db.prepare('SELECT name, type FROM pragma_table_info(?) ORDER BY name').all(t.name).map(c => c.name + ' ' + c.type)]);
    const v = db.prepare('SELECT MAX(version) AS v FROM schema_version').get().v;
    const cloud = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'cloud_schema_version'").get() ? db.prepare('SELECT MAX(version) AS v FROM cloud_schema_version').get().v : null;
    process.stdout.write(JSON.stringify({ version: v, cloud, tables: Object.fromEntries(tables) }));
    process.exit(0);`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: root, encoding: 'utf8', maxBuffer: 64 << 20,
    env: { ...process.env, LOG_QUIET: '1', SYNC_ROLE: '', ...env, DB_PATH: file },
  });
  return JSON.parse(out);
}

// What differs between two schemas, in plain lines. Empty when they match.
export function diffSchemas(a, b, labelA = 'new', labelB = 'copy') {
  const lines = [];
  if (a.version !== b.version) lines.push(`schema version: ${labelA} ${a.version}, ${labelB} ${b.version}`);
  if (a.cloud !== b.cloud) lines.push(`cloud schema version: ${labelA} ${a.cloud}, ${labelB} ${b.cloud}`);
  for (const t of new Set([...Object.keys(a.tables), ...Object.keys(b.tables)])) {
    if (!a.tables[t]) { lines.push(`table ${t}: only in ${labelB}`); continue; }
    if (!b.tables[t]) { lines.push(`table ${t}: only in ${labelA}`); continue; }
    const ca = new Set(a.tables[t]), cb = new Set(b.tables[t]);
    for (const c of ca) if (!cb.has(c)) lines.push(`${t}.${c}: only in ${labelA}`);
    for (const c of cb) if (!ca.has(c)) lines.push(`${t}.${c}: only in ${labelB}`);
  }
  return lines;
}

// A read-only copy of a database, in its own temporary folder.
export function copyOf(file, folder) {
  const to = join(folder, 'copy.sqlite');
  const src = new DatabaseSync(file, { readOnly: true });
  try { src.prepare('VACUUM INTO ?').run(to); } finally { src.close(); }
  return to;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const files = process.argv.slice(2);
  const temp = mkdtempSync(join(tmpdir(), 'bw-schema-'));
  let bad = 0;
  try {
    const fresh = schemaAfterStart(join(temp, 'new.sqlite'));
    console.log(`New empty database: schema version ${fresh.version}, ${Object.keys(fresh.tables).length} tables.`);
    for (const f of files) {
      if (!existsSync(f)) { console.log(`${f}: not found`); bad++; continue; }
      const folder = mkdtempSync(join(temp, 'c-'));
      const s = schemaAfterStart(copyOf(f, folder));
      const d = diffSchemas(fresh, s, 'new', f);
      console.log(d.length ? `${f}: DIFFERENT\n  ${d.join('\n  ')}` : `${f}: same version (${s.version}) and the same ${Object.keys(s.tables).length} tables`);
      if (d.length) bad++;
    }
  } finally { rmSync(temp, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
}
