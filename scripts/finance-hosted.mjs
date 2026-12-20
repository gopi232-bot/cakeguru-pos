// Production entry point for this app's finance module. Requires a persistent mounted DB_PATH.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { emptyWorkspace, configureWorkspace } from '../public/finance-workspace-model.js';
import { initializeWorkspace } from '../server/features/finance/service.js';
import { backupNow } from '../server/backup.js';

if (!process.env.DB_PATH || !isAbsolute(process.env.DB_PATH)) throw new Error('Set DB_PATH to a database on the persistent volume.');
mkdirSync(dirname(process.env.DB_PATH),{recursive:true});
const bootstrap=process.env.FINANCE_BOOTSTRAP_B64?JSON.parse(Buffer.from(process.env.FINANCE_BOOTSTRAP_B64,'base64').toString('utf8')):null;
const db=new DatabaseSync(process.env.DB_PATH);
// Preserve the existing hosted records before monthly-plan initialization changes them.
if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='finance_workspace'").get())backupNow(db,{backup_keep:30},'manual');
initializeWorkspace(db,configureWorkspace(bootstrap?.state||emptyWorkspace()));
// Insert protected accounts only on first install. A redeploy never replaces a changed PIN.
for (const account of bootstrap?.departments||[]) {
  if (!/^[a-z]+$/.test(account.id)||!/^\w{32}$/.test(account.salt)||!/^\w{64}$/.test(account.digest)) throw new Error('Invalid protected department account.');
  db.prepare('INSERT OR IGNORE INTO finance_departments(id,salt,digest) VALUES(?,?,?)').run(account.id,account.salt,account.digest);
}
if (!db.prepare("SELECT 1 FROM finance_departments WHERE id='owner'").get()) throw new Error('Configure the owner PIN locally before deploying the protected account.');
db.close();
delete process.env.FINANCE_BOOTSTRAP_B64;
process.env.FINANCE_WORKSPACE_ENABLED='1';
process.env.FINANCE_ROOT='1';
process.env.TRUST_PROXY=process.env.TRUST_PROXY||'1';
const {app}=await import('../server/index.js');
const {db:liveDb,getSettings}=await import('../server/db.js');
const {backupIfDue}=await import('../server/backup.js');
const backup=()=>backupIfDue(liveDb,getSettings());
backup();setInterval(backup,60000);
// No SMS, WhatsApp, email, billing automation or multi-site sync jobs are started here.
app.listen(Number(process.env.PORT)||8080,'0.0.0.0',()=>console.log('BakeWise finance workspace is ready'));
