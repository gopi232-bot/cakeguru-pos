// One bakery out of, or back into, the shared BakeWise cloud (R118).
// Export: one compressed file with everything the cloud holds for one bakery: the bakery, its sites, its head-office
// logins (passwords only as their salted hashes) and every record its sites sent. Nothing of any other bakery.
// Restore: puts one bakery back exactly as in the file, in one transaction, without touching any other bakery.
// Used to undo a mistake in one bakery, to give a bakery its own copy, or to move a bakery to another cloud database:
// the file is the same from SQLite and from PostgreSQL (R121), so a bakery can move from one to the other.
// After a restore the cloud may be behind a site; the site is told to send everything again (R118), so nothing is lost.
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { SYNC_PROTOCOL, SYNC_TABLES } from './sync-site.js';
import { insertMany, sqliteHubDb } from './hub-db.js';

export const EXPORT_FORMAT = 'bakewise-bakery-export', EXPORT_VERSION = 1;
const fail = (status, message) => Object.assign(new Error(message), { status });
const sha = v => createHash('sha256').update(v).digest('hex');
const SITE_COLS = ['site_no', 'name', 'token_hash', 'last_seq', 'last_batch_at', 'pending', 'app_version', 'clock_skew_s', 'active', 'created_by', 'created_at'];
const USER_COLS = ['id', 'name', 'login', 'role', 'password_hash', 'setup_hash', 'setup_expires', 'active', 'last_login', 'created_by', 'created_at'];
const REC_COLS = ['site_no', 'tbl', 'pk', 'data', 'deleted', 'seq', 'changed_at', 'received_at'];
const asQ = dbOrQ => (dbOrQ?.kind ? dbOrQ : sqliteHubDb(dbOrQ));
const hasUsers = async q => q.kind === 'pg' || !!(await q.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'hub_users'"));
// The checksum covers the content, so a damaged or edited file is refused before anything changes.
const checksum = c => sha(JSON.stringify([c.bakery, c.sites, c.users, c.records]));

export async function exportBakery(dbOrQ, bakeryId, { appVersion = '', by = null } = {}) {
  const q = asQ(dbOrQ);
  const b = await q.get('SELECT id, name, active, created_by, created_at, modules, outlet_limit FROM hub_bakeries WHERE id = ?', Number(bakeryId));
  if (!b) throw fail(404, 'No such bakery in the BakeWise cloud');
  const content = {
    bakery: b,
    sites: await q.all(`SELECT ${SITE_COLS.join(', ')} FROM hub_sites WHERE bakery_id = ? ORDER BY site_no`, b.id),
    users: (await hasUsers(q)) ? await q.all(`SELECT ${USER_COLS.join(', ')} FROM hub_users WHERE bakery_id = ? ORDER BY id`, b.id) : [],
    // Rows as arrays keep the file small; REC_COLS names the columns. The record itself is kept as JSON text.
    records: (await q.all(`SELECT ${REC_COLS.join(', ')} FROM hub_records WHERE bakery_id = ? ORDER BY site_no, tbl, pk`, b.id))
      .map(r => REC_COLS.map(c => (c === 'data' && r.data != null && typeof r.data !== 'string' ? JSON.stringify(r.data) : r[c]))),
  };
  const file = { format: EXPORT_FORMAT, version: EXPORT_VERSION, protocol: SYNC_PROTOCOL, exported_at: new Date().toISOString(), exported_by: by, app_version: appVersion,
    record_columns: REC_COLS, counts: { sites: content.sites.length, users: content.users.length, records: content.records.length }, ...content, checksum: checksum(content) };
  const stamp = file.exported_at.slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  const safe = b.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'bakery';
  return { name: `bakewise-${b.id}-${safe}-${stamp}.json.gz`, bytes: gzipSync(Buffer.from(JSON.stringify(file))), counts: file.counts, bakery: b };
}

// Reads and checks a file without changing anything: what it holds and what a restore would do.
export async function readExport(dbOrQ, bytes) {
  const q = asQ(dbOrQ);
  let file;
  try { file = JSON.parse(gunzipSync(Buffer.from(bytes)).toString('utf8')); } catch { throw fail(400, 'This is not a BakeWise bakery export, or the file is damaged'); }
  if (file?.format !== EXPORT_FORMAT) throw fail(400, 'This is not a BakeWise bakery export');
  if (file.version > EXPORT_VERSION) throw fail(400, 'This export was made by a newer BakeWise. Update this cloud first.');
  if (JSON.stringify(file.record_columns) !== JSON.stringify(REC_COLS)) throw fail(400, 'This export has an unknown layout');
  if (!file.bakery || !Array.isArray(file.sites) || !Array.isArray(file.users) || !Array.isArray(file.records) || checksum(file) !== file.checksum) {
    throw fail(400, 'The file is damaged or was changed after it was exported. Nothing was restored.');
  }
  const id = Number(file.bakery.id), sites = new Set(file.sites.map(s => s.site_no)), tables = new Set(SYNC_TABLES);
  if (!Number.isInteger(id) || id < 1 || !String(file.bakery.name || '').trim()) throw fail(400, 'The file has no bakery');
  for (const r of file.records) if (!sites.has(r[0]) || !tables.has(r[1]) || typeof r[2] !== 'string') throw fail(400, 'The file holds a record the cloud does not accept. Nothing was restored.');
  const here = await q.get('SELECT id, name FROM hub_bakeries WHERE id = ?', id);
  if (here && here.name.trim().toLowerCase() !== file.bakery.name.trim().toLowerCase()) {
    throw fail(409, `Bakery number ${id} in this cloud is ${here.name}, not ${file.bakery.name}. Nothing was restored.`);
  }
  if (!here && await q.get('SELECT 1 AS x FROM hub_bakeries WHERE lower(name) = lower(?)', file.bakery.name)) throw fail(409, `This cloud already has a bakery called ${file.bakery.name} under another number`);
  for (const s of file.sites) {
    if (await q.get('SELECT 1 AS x FROM hub_sites WHERE token_hash = ? AND bakery_id != ?', s.token_hash, id)) throw fail(409, `Site ${s.site_no}'s key is already used by another bakery in this cloud. Nothing was restored.`);
  }
  if (await hasUsers(q)) {
    for (const u of file.users) {
      if (await q.get('SELECT 1 AS x FROM hub_users WHERE login = ? AND bakery_id != ?', u.login, id)) throw fail(409, `${u.login} already signs in to another bakery in this cloud. Nothing was restored.`);
    }
  }
  return { file, replaces: !!here, summary: { bakery_id: id, bakery: file.bakery.name, exported_at: file.exported_at, ...file.counts, replaces: !!here } };
}

// Puts the bakery back as in the file. Replacing a bakery that is here needs its name typed as confirmation.
export async function restoreBakery(dbOrQ, bytes, { confirm } = {}) {
  const q = asQ(dbOrQ);
  const { file, replaces, summary } = await readExport(q, bytes);
  const id = summary.bakery_id;
  if (replaces && String(confirm || '').trim().toLowerCase() !== file.bakery.name.trim().toLowerCase()) {
    throw fail(400, `Type the bakery's name, ${file.bakery.name}, to replace what the cloud holds for it now`);
  }
  const users = await hasUsers(q);
  await q.tx(async t => {
    if (replaces) {
      if (users) {
        await t.run('DELETE FROM hub_sessions WHERE user_id IN (SELECT id FROM hub_users WHERE bakery_id = ?)', id);
        await t.run('DELETE FROM hub_users WHERE bakery_id = ?', id);
      }
      await t.run('DELETE FROM hub_records WHERE bakery_id = ?', id);
      await t.run('DELETE FROM hub_sites WHERE bakery_id = ?', id);
      await t.run('UPDATE hub_bakeries SET name = ?, active = ? WHERE id = ?', file.bakery.name, file.bakery.active ? 1 : 0, id);
    } else {
      // R126: a bakery new to this cloud brings its plan. One already here keeps the plan BakeWise has set now, not the file's older one.
      await t.run('INSERT INTO hub_bakeries (id, name, active, created_by, created_at, modules, outlet_limit) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, file.bakery.name, file.bakery.active ? 1 : 0, file.bakery.created_by ?? null, file.bakery.created_at || new Date().toISOString().slice(0, 19).replace('T', ' '), file.bakery.modules ?? null, file.bakery.outlet_limit ?? null);
      await t.fixIds('hub_bakeries');
    }
    // Each site is asked to send everything again the next time it reports, in case it sent work after this export.
    await insertMany(t, 'hub_sites', ['bakery_id', ...SITE_COLS, 'resend'], file.sites.map(s => [id, ...SITE_COLS.map(c => s[c] ?? null), 1]));
    await insertMany(t, 'hub_records', ['bakery_id', ...REC_COLS], file.records.map(r => [id, ...r]));
    if (users) {
      const cols = USER_COLS.filter(c => c !== 'id');
      for (const u of file.users) {
        const vals = cols.map(c => u[c] ?? null);
        if (await t.get('SELECT 1 AS x FROM hub_users WHERE id = ?', u.id)) await t.run(`INSERT INTO hub_users (bakery_id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`, id, ...vals);
        else await t.run(`INSERT INTO hub_users (id, bakery_id, ${cols.join(', ')}) VALUES (?, ?, ${cols.map(() => '?').join(', ')})`, u.id, id, ...vals);
      }
      await t.fixIds('hub_users');
    }
  }, { lock: 'bakeries' });
  return summary;
}
