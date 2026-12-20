// R143: adds the checksum of each NEW migration file to server/migrations/checksums.json.
//   npm run migrations:lock
// It never changes a checksum already there: an old migration is never edited. If a file that is already listed
// has changed, it says so and stops; put the file back and add a new migration instead.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { listMigrations, MIGRATIONS_DIR } from '../server/migrate.js';

const file = join(MIGRATIONS_DIR, 'checksums.json');
const lock = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const all = [...listMigrations('shop'), ...listMigrations('cloud'), ...listMigrations('cloud', { pg: true })];
let added = 0, bad = 0;
for (const m of all) {
  if (!(m.file in lock)) { lock[m.file] = m.sum; added++; console.log(`added ${m.file}`); }
  else if (lock[m.file] !== m.sum) { bad++; console.log(`CHANGED ${m.file}: an old migration is never edited. Put it back and add a new one.`); }
}
if (bad) process.exit(1);
writeFileSync(file, JSON.stringify(Object.fromEntries(Object.entries(lock).sort()), null, 2) + '\n');
console.log(added ? `${added} added` : 'nothing new');
