// npm run restore -- <backup file>
// Stop the app first. Puts the database and photos back from a backup file; the database being
// replaced is kept next to it as cakeguru.db.before-restore-<time>.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { listBackups, restoreFrom } from '../server/backup.js';
import { backupsDir } from '../server/paths.js';

const arg = process.argv[2];
if (!arg) {
  console.log('Usage: npm run restore -- <backup file>\n\nBackups in ' + backupsDir + ':');
  for (const b of listBackups().slice(0, 20)) console.log(`  ${b.name}  ${(b.size / 1048576).toFixed(1)} MB`);
  process.exit(1);
}
const file = existsSync(arg) ? resolve(arg) : resolve(backupsDir, arg);
if (!existsSync(file)) { console.error(`Not found: ${arg}`); process.exit(1); }

const port = Number(process.env.PORT) || 3000;
const running = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false);
if (running) {
  console.error(`The app is still running on port ${port}. Stop it first, then run the restore again.`);
  process.exit(1);
}

try {
  const r = restoreFrom(file);
  console.log(`Restored from ${file} (${r.photos} photos).`);
  if (r.saved) console.log(`The previous database was kept as ${r.saved}`);
  console.log('Start the app again.');
} catch (e) {
  console.error(`Restore failed: ${e.message}`);
  process.exitCode = 1;
}
