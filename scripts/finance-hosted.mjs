// Production entry point for this app's finance module. Requires a persistent mounted DB_PATH.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { emptyWorkspace, configureWorkspace } from '../public/finance-workspace-model.js';
import { initializeWorkspace } from '../server/finance-workspace.js';
import { backupNow } from '../server/backup.js';
import { applyOwnerBudgetImport, applyOwnerBudgetItemRemoval, applyOwnerVendorPurchaseBudget } from '../server/finance-budget-import.js';
import { applyCreditSummaryImport, applyOwnerImportApproval } from '../server/finance-purchase-import.js';
import { applyConfirmedOctoberLoan, applyOctoberDayBook } from '../server/finance-day-book.js';
import { applyConfirmedOctoberRent } from '../server/finance-october-rent.js';
import { applyConfirmedOctoberElectricity } from '../server/finance-october-electricity.js';
import { applyOctoberSalesReconciliation } from '../server/finance-sales-reconciliation.js';
import { gunzipSync } from 'node:zlib';
import { applySeptemberSalarySettlements, linkOctoberSalaryDues } from '../server/finance-september-salary-settlements.js';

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
if(process.env.FINANCE_BUDGET_IMPORT_B64){
  const receipt=applyOwnerBudgetImport(db,JSON.parse(Buffer.from(process.env.FINANCE_BUDGET_IMPORT_B64,'base64').toString('utf8')));
  console.log(JSON.stringify({action:'owner_budget_import',...receipt}));
  delete process.env.FINANCE_BUDGET_IMPORT_B64;
}
if(process.env.FINANCE_PURCHASE_IMPORT_COUNT){
  const encoded=Array.from({length:Number(process.env.FINANCE_PURCHASE_IMPORT_COUNT)},(_,i)=>process.env['FINANCE_PURCHASE_IMPORT_'+String(i).padStart(3,'0')]||'').join('');
  const receipt=applyCreditSummaryImport(db,JSON.parse(Buffer.from(encoded,'base64').toString('utf8')));
  console.log(JSON.stringify({action:'owner_purchase_import',...receipt}));
  for(const key of Object.keys(process.env).filter(k=>k.startsWith('FINANCE_PURCHASE_IMPORT_')))delete process.env[key];
}
if(process.env.FINANCE_OWNER_IMPORT_APPROVAL_B64){
  const receipt=applyOwnerImportApproval(db,JSON.parse(Buffer.from(process.env.FINANCE_OWNER_IMPORT_APPROVAL_B64,'base64').toString('utf8')));
  console.log(JSON.stringify({action:'owner_purchase_approval',...receipt}));
  delete process.env.FINANCE_OWNER_IMPORT_APPROVAL_B64;
}
if(process.env.FINANCE_BUDGET_REMOVAL_B64){
  const receipt=applyOwnerBudgetItemRemoval(db,JSON.parse(Buffer.from(process.env.FINANCE_BUDGET_REMOVAL_B64,'base64').toString('utf8')));
  console.log(JSON.stringify({action:'owner_budget_item_removal',...receipt}));
  delete process.env.FINANCE_BUDGET_REMOVAL_B64;
}
if(process.env.FINANCE_PURCHASE_BUDGET_BASIS_B64){
  const receipt=applyOwnerVendorPurchaseBudget(db,JSON.parse(Buffer.from(process.env.FINANCE_PURCHASE_BUDGET_BASIS_B64,'base64').toString('utf8')));
  console.log(JSON.stringify({action:'owner_vendor_purchase_budget',...receipt}));
  delete process.env.FINANCE_PURCHASE_BUDGET_BASIS_B64;
}
if (process.env.FINANCE_DAY_BOOK_B64) {
  const batch = JSON.parse(Buffer.from(process.env.FINANCE_DAY_BOOK_B64, 'base64').toString('utf8'));
  console.log(JSON.stringify({ action: 'october_day_book', ...applyOctoberDayBook(db, batch) }));
  delete process.env.FINANCE_DAY_BOOK_B64;
}
if (process.env.FINANCE_OCTOBER_RENT_CONFIRMED === '1') {
  console.log(JSON.stringify({ action: 'october_rent_confirmed', ...applyConfirmedOctoberRent(db) }));
  delete process.env.FINANCE_OCTOBER_RENT_CONFIRMED;
}
if (process.env.FINANCE_OCTOBER_ELECTRICITY_CONFIRMED === '1') {
  console.log(JSON.stringify({ action: 'october_electricity_confirmed', ...applyConfirmedOctoberElectricity(db) }));
  delete process.env.FINANCE_OCTOBER_ELECTRICITY_CONFIRMED;
}
if (process.env.FINANCE_OCTOBER_LOAN_CONFIRMED === '1') {
  console.log(JSON.stringify({ action: 'october_loan_confirmed', ...applyConfirmedOctoberLoan(db) }));
  delete process.env.FINANCE_OCTOBER_LOAN_CONFIRMED;
}
if (process.env.FINANCE_SALES_RECONCILIATION_GZIP_B64) {
  const batch = JSON.parse(gunzipSync(Buffer.from(process.env.FINANCE_SALES_RECONCILIATION_GZIP_B64, 'base64')).toString('utf8'));
  console.log(JSON.stringify({ action: 'october_sales_reconciliation', ...applyOctoberSalesReconciliation(db, batch) }));
  delete process.env.FINANCE_SALES_RECONCILIATION_GZIP_B64;
}
if (process.env.FINANCE_SEPTEMBER_SALARY_SETTLEMENTS_B64) {
  const rows = JSON.parse(Buffer.from(process.env.FINANCE_SEPTEMBER_SALARY_SETTLEMENTS_B64, 'base64').toString('utf8'));
  console.log(JSON.stringify({ action: 'september_salary_settlements', ...applySeptemberSalarySettlements(db, rows) }));
  delete process.env.FINANCE_SEPTEMBER_SALARY_SETTLEMENTS_B64;
}
if (process.env.FINANCE_OCTOBER_LINK_SALARY_DUES) {
  const dues = JSON.parse(process.env.FINANCE_OCTOBER_LINK_SALARY_DUES);
  console.log(JSON.stringify({ action: 'october_link_salary_dues', ...linkOctoberSalaryDues(db, dues) }));
  delete process.env.FINANCE_OCTOBER_LINK_SALARY_DUES;
}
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
app.listen(Number(process.env.PORT)||8080,'0.0.0.0',()=>console.log('Cake Guru finance workspace is ready'));
