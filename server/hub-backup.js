// R127: a nightly copy of everything the BakeWise cloud holds on PostgreSQL: every bakery, its sites, records and head-office
// logins, and BakeWise's own billing details and invoices. (On SQLite the cloud's tables are already in the server's normal nightly backup.)
// Sign-in sessions are left out, so everyone signs in again after a restore. Passwords are only there as salted hashes.
// The same file restores into an EMPTY cloud on SQLite or PostgreSQL, so it also moves a whole cloud from one to the other.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { insertMany } from './hub-db.js';
import { log } from './log.js';

const FORMAT = 'bakewise-cloud-backup', VERSION = 1;
// In the order they must be put back.
const TABLES = ['hub_bakeries', 'hub_sites', 'hub_records', 'hub_users', 'hub_billing_settings', 'hub_bakery_billing', 'hub_invoices', 'hub_heartbeats'];
// Added after the first backups were made: a file without them still restores, with these tables empty.
const LATER = new Set(['hub_heartbeats']);
const WITH_IDS = ['hub_bakeries', 'hub_users', 'hub_invoices'];
const NAME = /^bakewise-cloud-(\d{4}-\d{2}-\d{2})_\d{6}\.json\.gz$/;
const sha = v => createHash('sha256').update(v).digest('hex');
export const cloudBackup = { last_error: null, failed_at: 0 };

export async function dumpCloud(q) {
  const tables = {};
  // One transaction, so a site reporting halfway through cannot leave the copy half old and half new.
  await q.tx(async t => {
    if (t.kind === 'pg') await t.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    for (const name of TABLES) {
      const rows = await t.all(`SELECT * FROM ${name}`), columns = Object.keys(rows[0] || {});
      // A record's data is kept as JSON text, so the file is the same from either store.
      const text = c => name === 'hub_records' && c === 'data';
      tables[name] = { columns, rows: rows.map(r => columns.map(c => (text(c) && r[c] != null && typeof r[c] !== 'string' ? JSON.stringify(r[c]) : r[c]))) };
    }
  });
  const file = { format: FORMAT, version: VERSION, made_at: new Date().toISOString(), checksum: sha(JSON.stringify(tables)), tables };
  return { bytes: gzipSync(Buffer.from(JSON.stringify(file))), counts: Object.fromEntries(TABLES.map(t => [t, tables[t].rows.length])) };
}

export function readCloud(bytes) {
  let f;
  try { f = JSON.parse(gunzipSync(bytes).toString('utf8')); } catch { throw new Error('This is not a BakeWise cloud backup, or the file is damaged'); }
  if (f?.format !== FORMAT) throw new Error('This is not a BakeWise cloud backup');
  if (f.version > VERSION) throw new Error('This backup was made by a newer BakeWise. Update this cloud first.');
  if (!TABLES.every(t => LATER.has(t) || Array.isArray(f.tables?.[t]?.rows)) || sha(JSON.stringify(f.tables)) !== f.checksum) throw new Error('The backup is damaged. Nothing was restored.');
  for (const t of LATER) if (!Array.isArray(f.tables[t]?.rows)) f.tables[t] = { columns: [], rows: [] };
  for (const t of TABLES) if (f.tables[t].columns.some(c => !/^[a-z0-9_]+$/.test(c))) throw new Error('The backup has an unknown layout');
  return f;
}

// Into an empty cloud only: it never replaces or mixes with what is there.
export async function restoreCloud(q, bytes) {
  const f = readCloud(bytes);
  await q.tx(async t => {
    for (const name of TABLES) if (await t.get(`SELECT 1 AS x FROM ${name} LIMIT 1`)) throw new Error(`This cloud is not empty (${name}). Restore into a new one.`);
    for (const name of TABLES) {
      const { columns, rows } = f.tables[name];
      if (!rows.length) continue;
      // Sites send everything again, in case they reported after this copy was made (R118).
      const resend = name === 'hub_sites' ? columns.indexOf('resend') : -1;
      await insertMany(t, name, columns, resend < 0 ? rows : rows.map(r => r.map((v, i) => (i === resend ? 1 : v))), '', 100);
    }
    for (const name of WITH_IDS) await t.fixIds(name);
  }, { lock: 'bakeries' });
  return Object.fromEntries(TABLES.map(t => [t, f.tables[t].rows.length]));
}

const p2 = n => String(n).padStart(2, '0');
const stamp = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
export const listCloudBackups = dir => (existsSync(dir) ? readdirSync(dir).filter(n => NAME.test(n)).sort().reverse()
  .map(name => ({ name, day: name.match(NAME)[1], created: statSync(join(dir, name)).mtime.toISOString() })) : []);

export async function backupCloud(q, dirs, keep = 14, now = new Date()) {
  try {
    const { bytes, counts } = await dumpCloud(q);
    readCloud(bytes);   // the file is checked before it counts as a backup
    const name = `bakewise-cloud-${stamp(now)}.json.gz`;
    for (const dir of dirs) {
      mkdirSync(dir, { recursive: true });
      const tmp = join(dir, `${name}.tmp`);
      writeFileSync(tmp, bytes, { mode: 0o640 });
      renameSync(tmp, join(dir, name));
      for (const old of listCloudBackups(dir).slice(Math.max(1, keep))) rmSync(join(dir, old.name), { force: true });
    }
    cloudBackup.last_error = null;
    return { name, size: bytes.length, counts };
  } catch (e) {
    cloudBackup.failed_at = Date.now();
    cloudBackup.last_error = `Cloud data, ${stamp(now)}: ${e.message}`;
    log.error('hub', `cloud backup failed: ${e.message}`);
    throw e;
  }
}

// Once a day after the backup time, or at once when the newest is over a day old. A failure is tried again after 15 minutes.
let busy = false;
export async function backupCloudIfDue(q, dirs, settings, now = new Date()) {
  const [hh, mm] = String(settings.backup_time || '23:30').split(':').map(Number);
  const newest = listCloudBackups(dirs[0])[0];
  const after = now.getHours() * 60 + now.getMinutes() >= hh * 60 + (mm || 0);
  const due = (after && newest?.day !== stamp(now).slice(0, 10)) || !newest || now - Date.parse(newest.created) > 26 * 3600_000;
  if (!due || busy || (cloudBackup.last_error && Date.now() - cloudBackup.failed_at < 15 * 60_000)) return false;
  busy = true;
  try { await backupCloud(q, dirs, Number(settings.backup_keep) || 14, now); return true; } catch { return false; } finally { busy = false; }
}
