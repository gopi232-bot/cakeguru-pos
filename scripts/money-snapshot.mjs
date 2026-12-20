// Sprints 4 to 6 (splitting the big files): every money figure must be the same before and after a move.
// Runs every report, over fixed dates, on a COPY of a database, and writes all of them to one JSON file.
//   node scripts/money-snapshot.mjs tmp/big/3years.sqlite tmp/money/before.json
//   node scripts/money-snapshot.mjs tmp/big/3years.sqlite tmp/money/after.json --compare tmp/money/before.json
// The expiry report counts from today, not from the period: take both snapshots on the same day, or rerun just that one
// with MONEY_KINDS=expiry on the old and the new code.
// The database named is copied first (read only); the copy is deleted afterwards. Exits 1 when --compare differs.
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
// Fixed periods, so the result does not depend on today's date: one day, one month, one year.
// MONEY_PERIODS=year adds the whole of 2025 (slow on the 3-year database).
export const PERIODS = [
  { from: '2025-06-14', to: '2025-06-14' },
  { from: '2025-03-01', to: '2025-03-31' },
  ...(process.env.MONEY_PERIODS === 'year' ? [{ from: '2025-01-01', to: '2025-12-31' }] : []),
];

// Runs inside a child process with DB_PATH set to the copy.
async function child(out) {
  const { buildReport, REPORTS } = await import('../server/index.js');
  const { runContext } = await import('../server/platform/context.js');
  const all = {};
  // MONEY_KINDS=expiry,summary runs only those reports.
  const only = process.env.MONEY_KINDS ? process.env.MONEY_KINDS.split(',') : null;
  for (const kind of Object.keys(REPORTS).filter(k => !only || only.includes(k))) {
    for (const p of PERIODS) {
      const key = `${kind} ${p.from} ${p.to}`;
      const t0 = Date.now();
      try {
        const m = await runContext({ outletId: 1 }, () => buildReport(kind, { range: 'custom', ...p }));
        delete m.generated_at;
        all[key] = m;
      } catch (e) {
        all[key] = { error: e.message };
      }
      const ms = Date.now() - t0;
      if (ms > 5000)
        process.stdout.write(`  slow: ${key} took ${Math.round(ms / 1000)} s
`);
    }
  }
  writeFileSync(out, JSON.stringify(all));
  process.exit(0);
}

// The first differences between two snapshots, as plain lines.
export function compareSnapshots(a, b, max = 30) {
  const lines = [];
  const walk = (x, y, path) => {
    if (lines.length >= max) return;
    if (typeof x !== typeof y || Array.isArray(x) !== Array.isArray(y) || (x === null) !== (y === null)) {
      lines.push(`${path}: ${JSON.stringify(x)?.slice(0, 80)} → ${JSON.stringify(y)?.slice(0, 80)}`);
      return;
    }
    if (x && typeof x === 'object') {
      for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) walk(x[k], y[k], `${path}.${k}`);
    } else if (x !== y) lines.push(`${path}: ${JSON.stringify(x)} → ${JSON.stringify(y)}`);
  };
  walk(a, b, '');
  return lines;
}

if (process.env.MONEY_SNAPSHOT_CHILD) await child(process.env.MONEY_SNAPSHOT_CHILD);
else if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [src, out] = process.argv.slice(2);
  const cmp = process.argv.includes('--compare') ? process.argv[process.argv.indexOf('--compare') + 1] : null;
  if (!src || !out) {
    console.log('usage: node scripts/money-snapshot.mjs <database> <out.json> [--compare <before.json>]');
    process.exit(2);
  }
  const temp = mkdtempSync(join(tmpdir(), 'bw-money-'));
  try {
    const copy = join(temp, 'copy.sqlite');
    const s = new DatabaseSync(src, { readOnly: true });
    try {
      s.prepare('VACUUM INTO ?').run(copy);
    } finally {
      s.close();
    }
    mkdirSync(dirname(resolve(out)), { recursive: true });
    const started = Date.now();
    execFileSync(process.execPath, [fileURLToPath(import.meta.url)], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, LOG_QUIET: '1', SYNC_ROLE: '', DB_PATH: copy, MONEY_SNAPSHOT_CHILD: resolve(out) },
    });
    const snap = JSON.parse(readFileSync(out, 'utf8'));
    const errors = Object.entries(snap).filter(([, v]) => v.error).length;
    console.log(
      `${Object.keys(snap).length} reports written to ${out} in ${Math.round((Date.now() - started) / 1000)} s (${errors} refused, for example a report that needs an outlet).`,
    );
    if (cmp) {
      const d = compareSnapshots(JSON.parse(readFileSync(cmp, 'utf8')), snap);
      console.log(d.length ? `DIFFERENT from ${cmp}:\n  ${d.join('\n  ')}` : `Every figure is the same as ${cmp}.`);
      if (d.length) process.exitCode = 1;
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
