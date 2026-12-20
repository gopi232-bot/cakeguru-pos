// Runs this SAME app on a persistent copy. Does not start scheduled sending or touch the live till.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { emptyWorkspace } from '../public/finance-workspace-model.js';
import { initializeWorkspace } from '../server/features/finance/service.js';

const folder = resolve('tmp/finance-app');
mkdirSync(folder,{recursive:true});
const trial = resolve(folder,'workspace.sqlite');
if (!existsSync(trial)) {
  const source = new DatabaseSync(resolve('data/demo/bakewise-demo.sqlite'),{readOnly:true});
  source.exec(`VACUUM INTO '${trial.replaceAll("'","''")}'`); source.close();
}
const db = new DatabaseSync(trial);
const state = emptyWorkspace();
const importFile = resolve(folder,'masters.json');
if (existsSync(importFile)) Object.assign(state,JSON.parse(readFileSync(importFile,'utf8')));
initializeWorkspace(db,state);
db.close();
process.env.DB_PATH = trial;
process.env.FINANCE_WORKSPACE_ENABLED = '1';
process.env.PORT = process.env.FINANCE_PORT || '3302';
process.env.HOST = '127.0.0.1';
const { app } = await import('../server/index.js');
const { db: trialDb } = await import('../server/db.js');
const { backupIfDue } = await import('../server/backup.js');
// Trial snapshots stay beside the trial database, never in an inherited off-site destination.
process.env.BACKUP_DIR = '';
const backUp = () => backupIfDue(trialDb,{backup_keep:30,backup_time:'23:30'});
backUp();
setInterval(backUp,60000);
app.listen(Number(process.env.PORT),'127.0.0.1',() => console.log(`Finance workspace: http://localhost:${process.env.PORT}/finance`));
