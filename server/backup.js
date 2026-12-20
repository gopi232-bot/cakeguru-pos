import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { backupsDir, dbPath, uploadsDir } from './paths.js';
import { log } from './log.js';

// A backup is one SQLite file: a consistent snapshot of the database (VACUUM INTO works while the
// app is running) with the photo uploads stored inside it, so one file is all you need to keep.
const NAME = /^cakeguru-\d{4}-\d{2}-\d{2}_\d{6}-(auto|manual|eod|migration)\.db$/;
const FILES_TABLE = '_backup_files';
export const status = { last: null, last_error: null, extra_error: null };
// R134: set by the app, so each new backup also goes to the BakeWise cloud. Called with (file, name, kind).
export const hooks = { afterBackup: null };

const stamp = d => {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

export function listBackups(dir = backupsDir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(f => NAME.test(f)).sort().reverse().map(name => {
    const st = statSync(join(dir, name));
    return { name, size: st.size, created: st.mtime.toISOString(), kind: name.match(NAME)[1] };
  });
}

export const backupFile = name => (NAME.test(name) && existsSync(join(backupsDir, name)) ? join(backupsDir, name) : null);

function prune(dir, keep) {
  for (const b of listBackups(dir).slice(Math.max(1, keep))) rmSync(join(dir, b.name), { force: true });
}

export function backupNow(db, settings, kind = 'manual') {
  const name = `cakeguru-${stamp(new Date())}-${kind}.db`;
  const final = join(backupsDir, name), tmp = `${final}.tmp`;
  try {
    rmSync(tmp, { force: true });
    db.prepare('VACUUM INTO ?').run(tmp);
    const snap = new DatabaseSync(tmp);
    try {
      snap.exec(`CREATE TABLE ${FILES_TABLE} (name TEXT PRIMARY KEY, data BLOB NOT NULL)`);
      const add = snap.prepare(`INSERT INTO ${FILES_TABLE} (name, data) VALUES (?, ?)`);
      for (const f of readdirSync(uploadsDir)) {
        const p = join(uploadsDir, f);
        if (statSync(p).isFile()) add.run(f, readFileSync(p));
      }
      const ok = snap.prepare('PRAGMA integrity_check').get();
      if (Object.values(ok)[0] !== 'ok') throw new Error('integrity check failed on the snapshot');
    } finally { snap.close(); }
    renameSync(tmp, final);
    const keep = Number(settings.backup_keep) || 14;
    prune(backupsDir, keep);
    status.last = { name, at: new Date().toISOString() };
    status.last_error = null;

    // A second copy somewhere else (another drive, or a OneDrive / Google Drive / Dropbox folder that syncs offsite).
    const extra = process.env.BACKUP_DIR || settings.backup_dir;
    status.extra_error = null;
    if (extra) {
      try {
        mkdirSync(extra, { recursive: true });
        copyFileSync(final, join(extra, name));
        prune(extra, keep);
      } catch (e) { status.extra_error = `Copy to ${extra} failed: ${e.message}`; log.error('backup', status.extra_error); }
    }
    try { hooks.afterBackup?.(final, name, kind); } catch (e) { log.error('backup', `off-site copy: ${e.message}`); }
    return { name, size: statSync(final).size, extra_error: status.extra_error };
  } catch (e) {
    rmSync(tmp, { force: true });
    status.last_error = `${new Date().toISOString()}: ${e.message}`;
    log.error('backup', `failed: ${e.message}`);
    throw e;
  }
}

// Nightly: once a day after backup_time, and straight away if the newest backup is over a day old
// (the PC was off at backup time).
export function backupIfDue(db, settings) {
  const now = new Date();
  const today = stamp(now).slice(0, 10);
  const all = listBackups();
  const autoToday = all.some(b => b.kind === 'auto' && b.name.slice(9, 19) === today);
  const [hh, mm] = String(settings.backup_time || '23:30').split(':').map(Number);
  const afterTime = now.getHours() * 60 + now.getMinutes() >= hh * 60 + (mm || 0);
  const newest = all[0] ? Date.parse(all[0].created) : 0;
  if ((afterTime && !autoToday) || now - newest > 26 * 3600_000) {
    try { backupNow(db, settings, 'auto'); drillIfDue(db); } catch { /* recorded in status */ }
  }
}

// R135: a restore drill proves the newest backup can be put back. It opens a copy of the backup on its own, never the
// live database: the file must pass SQLite's integrity check, hold the bills, and hold the photos. Each drill is logged.
// It runs by itself once a month after the nightly backup, and the owner can run one from the Backups screen.
const DRILL_DAYS = 30;
function drillTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS restore_drills (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    at      TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    by_name TEXT,
    backup  TEXT,
    ok      INTEGER NOT NULL,
    detail  TEXT,
    seconds REAL
  )`);
}
export function drills(db, limit = 12) { drillTable(db); return db.prepare('SELECT * FROM restore_drills ORDER BY id DESC LIMIT ?').all(limit); }
export function lastDrill(db, okOnly = false) { drillTable(db); return db.prepare(`SELECT * FROM restore_drills ${okOnly ? 'WHERE ok = 1' : ''} ORDER BY id DESC LIMIT 1`).get() || null; }

export function restoreDrill(db, { by = 'Automatic monthly drill', dir = backupsDir } = {}) {
  drillTable(db);
  const started = Date.now(), newest = listBackups(dir)[0];
  const tmp = join(dir, `drill-${process.pid}.tmp`);
  let ok = 0, detail;
  try {
    if (!newest) throw new Error('There is no backup to try');
    copyFileSync(join(dir, newest.name), tmp);
    const copy = new DatabaseSync(tmp);
    try {
      const check = Object.values(copy.prepare('PRAGMA integrity_check').get())[0];
      if (check !== 'ok') throw new Error(`the backup failed its integrity check (${check})`);
      if (!copy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'orders'").get()) throw new Error('the backup has no bills table');
      const bills = copy.prepare('SELECT COUNT(*) AS n FROM orders').get().n, live = db.prepare('SELECT COUNT(*) AS n FROM orders').get().n;
      if (bills > live) throw new Error(`the backup has more bills (${bills}) than the shop (${live})`);
      const photos = copy.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '${FILES_TABLE}'`).get() ? copy.prepare(`SELECT COUNT(*) AS n FROM ${FILES_TABLE}`).get().n : 0;
      ok = 1;
      detail = `${newest.name}: opened and checked; ${bills} bills (the shop has ${live} now), ${photos} photos`;
    } finally { copy.close(); }
  } catch (e) {
    detail = `${newest?.name || 'No backup'}: ${e.message}`;
    log.error('backup', `restore drill failed: ${detail}`);
  } finally { rmSync(tmp, { force: true }); }
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const id = Number(db.prepare('INSERT INTO restore_drills (by_name, backup, ok, detail, seconds) VALUES (?, ?, ?, ?, ?)').run(by, newest?.name || null, ok, detail, seconds).lastInsertRowid);
  return db.prepare('SELECT * FROM restore_drills WHERE id = ?').get(id);
}
// Once a month: when the last drill that worked is more than 30 days old.
export function drillIfDue(db, now = Date.now()) {
  const last = lastDrill(db, true);
  if (last && now - Date.parse(String(last.at).replace(' ', 'T')) < DRILL_DAYS * 86_400_000) return null;
  return restoreDrill(db);
}

// Used by scripts/restore.js while the app is stopped: puts the database and photos back.
export function restoreFrom(file) {
  const tmp = `${dbPath}.restoring`;
  rmSync(tmp, { force: true });
  copyFileSync(file, tmp);
  const db = new DatabaseSync(tmp);
  let photos = 0;
  try {
    const hasFiles = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(FILES_TABLE);
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'orders'").get()) throw new Error(`${basename(file)} is not a BakeWise backup`);
    if (hasFiles) {
      for (const f of db.prepare(`SELECT name, data FROM ${FILES_TABLE}`).all()) {
        if (basename(f.name) !== f.name) continue;
        writeFileSync(join(uploadsDir, f.name), f.data);
        photos++;
      }
      db.exec(`DROP TABLE ${FILES_TABLE}; VACUUM;`);
    }
    // R127: on a BakeWise cloud the sites may have reported since this copy, so each is asked to send everything again.
    if (db.prepare("SELECT 1 FROM pragma_table_info('hub_sites') WHERE name = 'resend'").get()) db.exec('UPDATE hub_sites SET resend = 1');
  } finally { db.close(); }
  // Keep the database being replaced, just in case.
  const saved = `${dbPath}.before-restore-${stamp(new Date())}`;
  if (existsSync(dbPath)) renameSync(dbPath, saved);
  for (const ext of ['-wal', '-shm']) if (existsSync(dbPath + ext)) renameSync(dbPath + ext, saved + ext);
  renameSync(tmp, dbPath);
  return { photos, saved: existsSync(saved) ? saved : null };
}
