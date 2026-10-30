// Read-only discovery. Does not import server/db.js (which runs migrations/seeds).
// Output contains schema metadata and aggregates, never customer/staff records or secrets.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const database = resolve(option('--database') || join(root, 'data/cakeguru.db'));
const output = resolve(option('--output') || join(root, 'docs/sprint-0/technical-inventory.json'));
if (output.toLowerCase() === database.toLowerCase() || !output.toLowerCase().endsWith('.json')) throw new Error('Output must be a separate JSON file');
if (!existsSync(database)) throw new Error('Database does not exist; discovery will not create one');
const quote = v => `"${v.replaceAll('"', '""')}"`;
const db = new DatabaseSync(database, { readOnly: true });
const report = { capturedAt: new Date().toISOString(), database: database.replaceAll('\\', '/'),
  scope: 'Consistent read-only SQL snapshot; filesystem sizes are observed separately. Aggregates are not certified accounting balances.',
  runtime: process.version, git: existsSync(join(root,'.git')) ? 'Workspace .git entry present' : 'No workspace .git entry found; parent repository not checked by this tool', limitations: [
    'Configuration presence does not demonstrate working integrations or production enablement.',
    'No customer, staff, credentials, tokens or raw settings values are exported.',
    'Historical timestamps use legacy local-time semantics; conversion requires timezone validation.',
  ] };
try {
  db.exec('PRAGMA query_only = ON; BEGIN;');
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  report.tables = tables.map(({ name }) => ({ name,
    rows: db.prepare(`SELECT COUNT(*) AS n FROM ${quote(name)}`).get().n,
    columns: db.prepare(`PRAGMA table_info(${quote(name)})`).all().map(c => ({ name: c.name, type: c.type, required: !!c.notnull, primaryKey: c.pk })),
    indexes: db.prepare(`PRAGMA index_list(${quote(name)})`).all().map(i => ({ name: i.name, unique: !!i.unique })),
    foreignKeys: db.prepare(`PRAGMA foreign_key_list(${quote(name)})`).all().map(f => ({ from: f.from, toTable: f.table, to: f.to, onDelete: f.on_delete })),
  }));
  const has = (table, columns = []) => report.tables.some(t => t.name === table && columns.every(c => t.columns.some(k => k.name === c)));
  report.checks = {
    quickCheck: db.prepare('PRAGMA quick_check').all().map(x => Object.values(x)[0]),
    foreignKeyViolationCount: db.prepare('PRAGMA foreign_key_check').all().length,
  };
  report.baselines = {};
  const queries = {
    ordersByOutletTypeStatus: ['orders', ['outlet_id','type','status','total','paid'], `SELECT outlet_id, type, status, COUNT(*) AS records, ROUND(SUM(total),2) AS total, ROUND(SUM(paid),2) AS recorded_paid FROM orders GROUP BY outlet_id,type,status ORDER BY outlet_id,type,status`],
    paymentsByOutletMethod: ['payments', ['order_id','amount','method'], `SELECT o.outlet_id,p.method,COUNT(*) AS records,ROUND(SUM(p.amount),2) AS signed_amount FROM payments p JOIN orders o ON o.id=p.order_id GROUP BY o.outlet_id,p.method ORDER BY o.outlet_id,p.method`],
    stockByOutletProduct: ['outlet_stock', ['outlet_id','product_id','stock'], `SELECT outlet_id,product_id,stock FROM outlet_stock ORDER BY outlet_id,product_id`],
    negativeStock: ['outlet_stock', ['stock'], `SELECT COUNT(*) AS rows FROM outlet_stock WHERE stock < 0`],
    ordersDateRange: ['orders', ['created_at'], `SELECT MIN(created_at) AS earliest,MAX(created_at) AS latest,COUNT(*) AS records FROM orders`],
    orderPaymentDifferences: ['payments', ['order_id','amount'], `SELECT COUNT(*) AS orders_with_difference FROM orders o LEFT JOIN (SELECT order_id,SUM(amount) AS amount FROM payments GROUP BY order_id) p ON p.order_id=o.id WHERE ABS(o.paid-COALESCE(p.amount,0))>0.011`],
  };
  for (const [name,[table,cols,sql]] of Object.entries(queries)) {
    if (!has(table,cols)) { report.baselines[name] = { skipped: 'Required legacy columns unavailable' }; continue; }
    report.baselines[name] = db.prepare(sql).all();
  }
  report.outlets = has('outlets',['id','code','kind','active','supplied_by'])
    ? db.prepare('SELECT id,code,kind,active,supplied_by FROM outlets ORDER BY id').all() : [];
  const keys = has('settings') ? new Set(db.prepare('SELECT key FROM settings').all().map(x => x.key)) : new Set();
  report.integrationConfigurationKeys = ['razorpay_key_id','razorpay_key_secret','razorpay_webhook_secret','whatsapp_token','whatsapp_phone_id','smtp_host','smtp_pass','public_url']
    .map(key => ({ key, present: keys.has(key), valueInspected: false }));
  db.exec('COMMIT;');
} finally { db.close(); }
const apiSource = readFileSync(join(root,'server/index.js'),'utf8');
report.routes = [...apiSource.matchAll(/app\.(get|post|put|patch|delete)\(\s*(['"])(.*?)\2/g)]
  .map(m => ({ method: m[1].toUpperCase(), path: m[3], line: apiSource.slice(0,m.index).split('\n').length }));
report.sourceFingerprints = ['server/index.js','server/db.js','server/backup.js','public/app.js','public/shop.js','public/portal.js','package.json','package-lock.json']
  .map(path => { const bytes = readFileSync(join(root,path)); return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }; });
report.files = {};
for (const kind of ['uploads','backups']) {
  const folder = join(dirname(database),kind);
  const entries = existsSync(folder) ? readdirSync(folder).map(name => statSync(join(folder,name))).filter(s => s.isFile()) : [];
  report.files[kind] = { fileCount: entries.length, totalBytes: entries.reduce((n,s)=>n+s.size,0) };
}
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({ output, tables: report.tables.length, routes: report.routes.length,
  checks: report.checks, baselineKeys: Object.keys(report.baselines) },null,2));
