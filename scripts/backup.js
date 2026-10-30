// npm run backup — takes a backup now (safe while the app is running).
import { backupNow } from '../server/backup.js';
import { db, getSettings } from '../server/db.js';

try {
  const r = backupNow(db, getSettings(), 'manual');
  console.log(`Backup saved: ${r.name} (${(r.size / 1048576).toFixed(1)} MB)`);
  if (r.extra_error) console.log(`Warning: ${r.extra_error}`);
} catch (e) {
  console.error(`Backup failed: ${e.message}`);
  process.exitCode = 1;
}
