// The BakeWise cloud: one whole-cloud copy now, or a copy put into an EMPTY cloud (R127).
//   node scripts/cloud-backup.mjs                    makes a copy in the backups folder
//   node scripts/cloud-backup.mjs restore <file>     puts a copy into this cloud, only when it holds nothing
// Operators' own sign-ins are not in it: they are in the server's normal backup (npm run backup / npm run restore).
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

if (process.env.SYNC_ROLE !== 'hub') { console.error('This is for the BakeWise cloud server only.'); process.exit(1); }
const { hubDb } = await import('../server/index.js');
const { backupCloud, restoreCloud } = await import('../server/hub-backup.js');
const { backupsDir } = await import('../server/paths.js');
const { runContext } = await import('../server/platform/context.js');
const [what, arg] = process.argv.slice(2);
let code = 0;
await runContext({}, async () => {
  try {
    if (what === 'restore') {
      const file = arg && [resolve(arg), join(backupsDir, arg)].find(f => existsSync(f));
      if (!file) throw new Error('Name the backup file to restore');
      console.log('Restored:', await restoreCloud(hubDb, readFileSync(file)));
      console.log('Each site sends its records again by itself the next time it reports.');
    } else if (!what) {
      const r = await backupCloud(hubDb, [backupsDir, process.env.BACKUP_DIR].filter(Boolean));
      console.log(`Saved ${r.name} (${(r.size / 1048576).toFixed(2)} MB)`, r.counts);
    } else throw new Error('Use: node scripts/cloud-backup.mjs [restore <file>]');
  } catch (e) { console.error(e.message); code = 1; }
});
process.exit(code);
