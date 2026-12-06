// R142, R143: numbered migrations. Temporary databases and folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.LOG_QUIET = '1';
const { checksum, listMigrations, migrateCloud, migrateShop, MIGRATIONS_DIR } = await import('../server/migrate.js');
const { sqliteHubDb } = await import('../server/hub-db.js');
const { diffSchemas, schemaAfterStart } = await import('../scripts/schema-check.mjs');

const temp = () => mkdtempSync(join(tmpdir(), 'bw-mig-'));
// A copy of the real migrations folder, to add made-up migrations to.
const migrationsCopy = () => { const d = temp(); cpSync(MIGRATIONS_DIR, d, { recursive: true }); return d; };
const shopDb = () => { const db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE orders (id INTEGER PRIMARY KEY, total REAL)'); return db; };

test('R143: no migration that ran anywhere has been edited, and every file is in checksums.json', () => {
  const lock = JSON.parse(readFileSync(join(MIGRATIONS_DIR, 'checksums.json'), 'utf8'));
  const all = [...listMigrations('shop'), ...listMigrations('cloud'), ...listMigrations('cloud', { pg: true })];
  for (const m of all) {
    assert.ok(m.file in lock, `${m.file} is new: run npm run migrations:lock`);
    assert.equal(m.sum, lock[m.file], `${m.file} was edited after it was locked. An old migration is never edited; add a new one.`);
  }
  for (const f of Object.keys(lock)) assert.ok(all.some(m => m.file === f), `${f} is in checksums.json but the file is gone. A migration is never deleted.`);
  // The cloud has a SQLite and a PostgreSQL file for every number.
  assert.deepEqual(listMigrations('cloud').map(m => m.version), listMigrations('cloud', { pg: true }).map(m => m.version));
  assert.equal(checksum('a\r\nb'), checksum('a\nb'), 'line endings do not change a checksum');
});

test('R142: migrations run once, in order, with a backup first when there are bills', () => {
  const dir = migrationsCopy(), db = shopDb();
  try {
    const backups = [];
    // A database before migrations: the baseline is recorded, nothing changes, no backup is needed.
    let r = migrateShop(db, { dir, backup: why => backups.push(why) });
    assert.equal(r.version, 1);
    assert.deepEqual(r.ran, ['shop/0001-baseline.sql']);
    assert.equal(backups.length, 0);
    // A new migration on a database with a bill: backed up first, then run, once.
    db.prepare('INSERT INTO orders (total) VALUES (100)').run();
    writeFileSync(join(dir, 'shop', '0002-orders-note.sql'), 'ALTER TABLE orders ADD COLUMN note TEXT;\n');
    r = migrateShop(db, { dir, backup: why => backups.push(why) });
    assert.deepEqual(r.ran, ['shop/0002-orders-note.sql']);
    assert.equal(r.version, 2);
    assert.deepEqual(backups, ['before migration shop/0002-orders-note.sql']);
    assert.ok(db.prepare('SELECT note FROM orders').get());
    r = migrateShop(db, { dir, backup: why => backups.push(why) });
    assert.deepEqual(r.ran, [], 'a migration runs once');
    assert.equal(backups.length, 1);
    assert.deepEqual(db.prepare('SELECT version, name FROM schema_version ORDER BY version').all().map(x => ({ ...x })),
      [{ version: 1, name: 'baseline' }, { version: 2, name: 'orders-note' }]);
    // An edited old migration is reported, and not run again.
    writeFileSync(join(dir, 'shop', '0002-orders-note.sql'), 'ALTER TABLE orders ADD COLUMN note2 TEXT;\n');
    r = migrateShop(db, { dir });
    assert.deepEqual(r.changed, ['shop/0002-orders-note.sql']);
    assert.deepEqual(r.ran, []);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('R142: a migration that fails changes nothing and stops the start', () => {
  const dir = migrationsCopy(), db = shopDb();
  try {
    migrateShop(db, { dir });
    writeFileSync(join(dir, 'shop', '0002-half.sql'), 'ALTER TABLE orders ADD COLUMN half TEXT;\nALTER TABLE no_such_table ADD COLUMN x TEXT;\n');
    assert.throws(() => migrateShop(db, { dir }), /migration shop\/0002-half\.sql failed/);
    assert.ok(!db.prepare('SELECT name FROM pragma_table_info(?)').all('orders').some(c => c.name === 'half'), 'the first half was undone');
    assert.equal(db.prepare('SELECT MAX(version) AS v FROM schema_version').get().v, 1);
    // A gap in the numbers is refused.
    rmSync(join(dir, 'shop', '0002-half.sql'));
    writeFileSync(join(dir, 'shop', '0003-gap.sql'), 'SELECT 1;\n');
    assert.throws(() => migrateShop(db, { dir }), /expected number 0002/);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('R142: the cloud runs its own migrations, and needs both kinds of file for each number', async () => {
  const dir = migrationsCopy(), raw = new DatabaseSync(':memory:');
  try {
    raw.exec('CREATE TABLE hub_records (id INTEGER PRIMARY KEY)');
    const q = sqliteHubDb(raw);
    let r = await migrateCloud(q, { dir });
    assert.equal(r.version, 1);
    writeFileSync(join(dir, 'cloud', '0002-x.sql'), 'ALTER TABLE hub_records ADD COLUMN x TEXT;\n');
    await assert.rejects(migrateCloud(q, { dir }), /both a \.sql \(SQLite\) and a \.pg\.sql/);
    writeFileSync(join(dir, 'cloud', '0002-x.pg.sql'), 'ALTER TABLE hub_records ADD COLUMN x TEXT;\n');
    raw.exec('INSERT INTO hub_records (id) VALUES (1)');
    const backups = [];
    r = await migrateCloud(q, { dir, backup: async why => backups.push(why) });
    assert.deepEqual(r.ran, ['cloud/0002-x.sql']);
    assert.deepEqual(backups, ['before migration cloud/0002-x.sql']);
    assert.equal(raw.prepare('SELECT MAX(version) AS v FROM cloud_schema_version').get().v, 2);
  } finally { raw.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('R142 done check: a new database and an older one end at the same version with the same tables', () => {
  const folder = temp();
  try {
    // An "older" database: a shop's tables from before migrations, with no schema_version yet.
    const fresh = schemaAfterStart(join(folder, 'new.sqlite'));
    const old = join(folder, 'old.sqlite');
    schemaAfterStart(old);
    const o = new DatabaseSync(old);
    o.exec('DROP TABLE schema_version');
    o.close();
    const again = schemaAfterStart(old);
    assert.equal(fresh.version, 1);
    assert.deepEqual(diffSchemas(fresh, again), []);
    // The cloud's own version table, on a cloud copy.
    const cloud = schemaAfterStart(join(folder, 'cloud.sqlite'), { SYNC_ROLE: 'hub' });
    assert.equal(cloud.cloud, 1);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
