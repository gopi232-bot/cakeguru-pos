// Opens the database, and the few helpers every part of the app uses on it. The path comes from DB_PATH (server/paths.js).
import { DatabaseSync } from 'node:sqlite';
import { dbPath } from '../paths.js';

export const db = new DatabaseSync(dbPath);
// busy_timeout lets the command-line scripts work while the app is running.
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

// Columns added after the first release: add them to databases created earlier.
export function addColumn(table, column, def) {
  const has = db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .some(c => c.name === column);
  if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
}

export const getSettings = () =>
  Object.fromEntries(
    db
      .prepare('SELECT key, value FROM settings')
      .all()
      .map(r => [r.key, r.value]),
  );

// Re-entrant: a tx() inside another becomes a savepoint, so helpers can be all-or-nothing on
// their own and still roll back with whatever called them.
// (The depth lives on the function because seeding calls tx() before this line runs.)
export function tx(fn) {
  const depth = tx.depth || 0;
  const sp = depth ? `sp${depth}` : null;
  db.exec(sp ? `SAVEPOINT ${sp}` : 'BEGIN');
  tx.depth = depth + 1;
  try {
    const result = fn();
    tx.depth = depth;
    db.exec(sp ? `RELEASE ${sp}` : 'COMMIT');
    return result;
  } catch (err) {
    tx.depth = depth;
    db.exec(sp ? `ROLLBACK TO ${sp}; RELEASE ${sp}` : 'ROLLBACK');
    throw err;
  }
}
