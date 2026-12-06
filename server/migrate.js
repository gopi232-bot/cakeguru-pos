// Sprint 3 (R142, R143): numbered migrations for the shop's database and for the cloud's.
//  - A migration is a file in server/migrations/shop/ or server/migrations/cloud/, named NNNN-what-it-does.sql, and it
//    runs once. The cloud has two files per number: NNNN-name.sql for SQLite and NNNN-name.pg.sql for PostgreSQL.
//  - 0001-baseline is the database as it was on 6 Dec 2026, built by server/db.js and the modules' own
//    CREATE TABLE IF NOT EXISTS lines. That code is frozen: every later change to the tables is a new migration.
//  - Which migrations ran is kept in schema_version (the shop) and cloud_schema_version (the cloud), with a checksum
//    of each file. An old migration is never edited: server/migrations/checksums.json holds every file's checksum,
//    the tests refuse a change, and the app writes an error to the log if a file that already ran has changed.
//  - Before a new migration runs on a database with bills in it, the app takes a backup (`backup` below).
//  - A column or an API field is never removed or renamed in one step (AGENTS.md): add the new one, move over,
//    remove the old one a release later.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { log } from './log.js';

export const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url));
const NAME = /^(\d{4})-([a-z0-9-]+)\.(pg\.)?sql$/;

// Line endings are ignored, so a checkout on Windows and one on Linux give the same checksum.
export const checksum = text => createHash('sha256').update(String(text).replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);

// The migrations in one folder, in order: [{ version, name, file, sql, sum }]. `pg` picks the PostgreSQL files.
export function listMigrations(kind, { pg = false, dir = MIGRATIONS_DIR } = {}) {
  const folder = join(dir, kind);
  const out = [];
  for (const f of readdirSync(folder).sort()) {
    const m = NAME.exec(f);
    if (!m || !!m[3] !== pg) continue;
    const sql = readFileSync(join(folder, f), 'utf8');
    out.push({ version: Number(m[1]), name: m[2], file: `${kind}/${f}`, sql, sum: checksum(sql) });
  }
  out.forEach((m, i) => { if (m.version !== i + 1) throw new Error(`migrations/${kind}: expected number ${String(i + 1).padStart(4, '0')}, found ${m.file}`); });
  return out;
}

const TABLE = { shop: 'schema_version', cloud: 'cloud_schema_version' };
const tableSql = t => `CREATE TABLE IF NOT EXISTS ${t} (
  version    INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  checksum   TEXT NOT NULL,
  applied_at TEXT NOT NULL
)`;
const nowText = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

// A file that already ran has changed since: written to the log, never run again.
function warnChanged(done, list) {
  const changed = list.filter(m => done.has(m.version) && done.get(m.version) !== m.sum);
  for (const m of changed) log.error('migrate', `${m.file} has changed since it ran. An old migration is never edited; add a new one.`);
  return changed.map(m => m.file);
}

// The shop's database (node:sqlite, synchronous). `backup(reason)` is called once before the first new migration
// when the database already holds bills. Returns { version, ran, changed }.
export function migrateShop(db, { backup, dir } = {}) {
  db.exec(tableSql(TABLE.shop));
  const list = listMigrations('shop', { dir });
  const done = new Map(db.prepare(`SELECT version, checksum FROM ${TABLE.shop}`).all().map(r => [r.version, r.checksum]));
  const changed = warnChanged(done, list);
  const todo = list.filter(m => !done.has(m.version));
  // The baseline changes nothing, so it needs no backup; anything after it does, if there is data to lose.
  const needsBackup = todo.some(m => m.version > 1) && !!db.prepare('SELECT 1 AS x FROM orders LIMIT 1').get();
  if (needsBackup && backup) backup(`before migration ${todo.find(m => m.version > 1).file}`);
  for (const m of todo) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(m.sql);
      db.prepare(`INSERT INTO ${TABLE.shop} (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)`).run(m.version, m.name, m.sum, nowText());
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw new Error(`migration ${m.file} failed: ${e.message}`);
    }
    if (m.version > 1) log.info('migrate', `ran ${m.file}`);
  }
  return { version: list.length ? list[list.length - 1].version : 0, ran: todo.map(m => m.file), changed };
}

// The cloud's database, through server/hub-db.js (SQLite or PostgreSQL, asynchronous). On PostgreSQL the
// NNNN-name.pg.sql files run, and both kinds must have the same numbers.
export async function migrateCloud(q, { backup, dir } = {}) {
  const pg = q.kind === 'pg';
  await q.exec(tableSql(TABLE.cloud));
  const list = listMigrations('cloud', { pg, dir });
  const other = listMigrations('cloud', { pg: !pg, dir });
  if (other.length !== list.length) throw new Error('migrations/cloud: every number needs both a .sql (SQLite) and a .pg.sql (PostgreSQL) file');
  const done = new Map((await q.all(`SELECT version, checksum FROM ${TABLE.cloud}`)).map(r => [Number(r.version), r.checksum]));
  const changed = warnChanged(done, list);
  const todo = list.filter(m => !done.has(m.version));
  if (todo.some(m => m.version > 1) && backup && await q.get('SELECT 1 AS x FROM hub_records LIMIT 1')) await backup(`before migration ${todo.find(m => m.version > 1).file}`);
  for (const m of todo) {
    try {
      await q.tx(async t => {
        // Two cloud servers starting together: the second waits for the lock, then finds it done.
        if (await t.get(`SELECT 1 AS x FROM ${TABLE.cloud} WHERE version = ?`, m.version)) return;
        await t.exec(m.sql);
        await t.run(`INSERT INTO ${TABLE.cloud} (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)`, m.version, m.name, m.sum, nowText());
      }, { lock: 'migrate' });
    } catch (e) { throw new Error(`migration ${m.file} failed: ${e.message}`); }
    if (m.version > 1) log.info('migrate', `ran ${m.file} on the cloud`);
  }
  return { version: list.length ? list[list.length - 1].version : 0, ran: todo.map(m => m.file), changed };
}
