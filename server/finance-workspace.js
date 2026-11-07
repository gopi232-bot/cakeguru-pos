import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { PEOPLE, OUTLETS, addRecord, reviewRecord } from '../public/finance-prototype-model.js';
import { applyMaster, emptyWorkspace, configureWorkspace } from '../public/finance-workspace-model.js';
import { previewSalaryUpload, commitSalaryUpload, salaryTemplate } from './finance-salary-upload.js';
import { initializeMonthly, monthlyRecord, ownerSnapshot } from '../public/finance-monthly-model.js';
import { monthOpeningPreview, applyMonthOpening } from './finance-month-opening.js';
import { assertOpenTransactionDate } from '../public/finance-balance-adjustments.js';
import { backupNow } from './backup.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const cookieName = 'bw_finance_session';
const TTL = 8 * 60 * 60 * 1000;
function pinHash(pin, salt) { return scryptSync(pin, salt, 32).toString('hex'); }
function validPin(pin) { return typeof pin === 'string' && /^\d{6,12}$/.test(pin); }
function error(status, message) { return Object.assign(new Error(message), { status }); }
export function initializeWorkspace(db, initial = emptyWorkspace()) {
  db.exec(`CREATE TABLE IF NOT EXISTS finance_workspace (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS finance_departments (id TEXT PRIMARY KEY, salt TEXT NOT NULL, digest TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS finance_sessions (token_hash TEXT PRIMARY KEY, department TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS finance_attempts (identity TEXT PRIMARY KEY, failures INTEGER NOT NULL, blocked_until INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS finance_audit (id INTEGER PRIMARY KEY, at TEXT NOT NULL, department TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL);`);
  db.prepare('INSERT OR IGNORE INTO finance_workspace VALUES(1,0,?)').run(JSON.stringify(initializeMonthly(configureWorkspace(initial))));
  const old=db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body;
  const configured=JSON.stringify(initializeMonthly(configureWorkspace(JSON.parse(old))));
  if (old!==configured) db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(configured);
}
export function workspaceFor(state, person) {
  const result = structuredClone(state);
  if (person.role !== 'owner') {
    result.monthOpenings = (result.monthOpenings || []).filter(row => row.active !== false).map(opening => ({
      id:opening.id, month:opening.month, date:opening.date, active:true,
      rows:opening.rows.filter(row => person.role === 'finance' || person.role === 'purchase' && row.kind === 'vendor')
        .map(({ kind, key, delta, dueDate, outlet }) => ({ kind, key, delta, dueDate, outlet })),
    }));
  }
  if (!['owner', 'finance'].includes(person.role)) {
    delete result.dayBooks;
    delete result.salesReconciliations;
  }
  if(!['owner','finance'].includes(person.role))result.monthReports=[];
  if(!['owner','finance'].includes(person.role)){result.commitmentPlans=[];result.commitmentRetirements=[];result.budgetMaintenance=[];}
  if(person.role==='purchase') {
    result.expenseSubcategories=[];
    result.expenseDues=[];
    result.budgetBaseline={shop:{},vendors:result.budgetBaseline?.vendors||{}};
    result.budgetRequests=(result.budgetRequests||[]).filter(r=>r.scope==='vendors');
  } else if(person.role==='cashier') {
    result.expenseSubcategories=(result.expenseSubcategories||[]).filter(c=>c.outlet===person.outlet&&c.parent==='Other expenses');
    result.expenseDues=(result.expenseDues||[]).filter(r=>r.outlet===person.outlet&&r.category==='Other expenses');
    result.budgetBaseline={shop:{},vendors:{}};result.budgetRequests=[];
  }
  if (person.role === 'purchase') {
    for (const key of ['sales', 'expenses', 'payroll', 'salaryPayments', 'employees', 'cashBalances', 'receipts', 'salaryImports']) result[key] = [];
    result.budgets = {};
  } else if (person.role === 'cashier') {
    result.purchaseImports=[];result.importParties=[];
    for (const key of ['vendors', 'purchases', 'payments', 'payroll', 'salaryPayments', 'employees', 'cashBalances', 'receipts', 'salaryImports']) result[key] = [];
    result.sales = result.sales.filter(r => r.outlet === person.outlet);
    result.expenses = result.expenses.filter(r => r.outlet === person.outlet && r.mode === 'Cash');
    result.budgets = {};
  }
  if (!['owner', 'finance'].includes(person.role)) result.activity = result.activity.filter(r => r.by === person.name);
  return result;
}
export function registerFinanceWorkspace(app, db) {
  const base = '/api/finance-workspace';
  let ready = false;
  const ensure = () => { if (!ready) { initializeWorkspace(db); ready = true; } };
  const audit = (department, action, detail = '') => db.prepare('INSERT INTO finance_audit(at,department,action,detail) VALUES(?,?,?,?)').run(new Date().toISOString(), department, action, detail);
  const stateRow = () => db.prepare('SELECT * FROM finance_workspace WHERE id=1').get();
  const cookies=req=>Object.fromEntries(String(req.headers.cookie||'').split(';').map(s=>s.trim().split(/=(.*)/s)).filter(p=>p[0]));
  const session = req => {
    const department=req.get('x-finance-department'),jar=cookies(req);
    if(department&&!Object.hasOwn(PEOPLE,department))return null;
    // A tab chooses a department, but must still supply its valid HttpOnly session.
    // Legacy sessions migrate only when they belong to that same department.
    for(const name of department?[`${cookieName}_${department}`,cookieName]:[cookieName]){
      const token=jar[name],row=token&&db.prepare('SELECT department FROM finance_sessions WHERE token_hash=? AND expires>?').get(hash(token),Date.now());
      if(row&&PEOPLE[row.department]&&(!department||row.department===department))return {id:row.department,...PEOPLE[row.department]};
    }
    return null;
  };
  const cookie=(req,name,token,maxAge)=>`${name}=${token}; HttpOnly; SameSite=Strict; Path=${base}; Max-Age=${maxAge}${req.secure?'; Secure':''}`;
  const setCookie = (req, res, token, maxAge, department) => res.setHeader('Set-Cookie',cookie(req,req.get('x-finance-department')?`${cookieName}_${department}`:cookieName,token,maxAge));
  const reply = (res, person) => { const row = stateRow(); res.json({ person, revision: row.revision, state: workspaceFor(JSON.parse(row.body), person) }); };
  app.use(base, (req, res, next) => {
    if (process.env.FINANCE_WORKSPACE_ENABLED !== '1') return res.status(503).json({ error: 'Finance workspace has not been enabled on this server.' });
    res.set('Cache-Control', 'no-store');
    // Reject cross-site writes, including attempts to use a browser on the server to claim initial setup.
    if (req.method !== 'GET') {
      const origin = req.get('origin');
      if (req.get('sec-fetch-site') === 'cross-site' || (origin && origin !== `${req.protocol}://${req.get('host')}`)) return res.status(403).json({ error: 'Open this workspace directly to continue.' });
      if (!req.is('application/json')) return res.status(415).json({ error: 'JSON request required.' });
    }
    try { ensure(); next(); } catch { res.status(500).json({ error: 'Unable to open the finance workspace.' }); }
  });
  function route(method, path, handler, publicRoute = false) {
    app[method](`${base}${path}`, (req, res) => {
      try {
        const person = session(req);
        if (!publicRoute && !person) throw error(401, 'Please sign in with your department PIN.');
        handler(req, res, person);
      } catch (e) { res.status(e.status || 400).json({ error: e.status === 500 ? 'Unable to save the record.' : e.message }); }
    });
  }
  route('get', '/info', (req, res) => res.json({ setupRequired: !db.prepare("SELECT 1 FROM finance_departments WHERE id='owner'").get(), departments: Object.entries(PEOPLE).map(([id, p]) => ({ id, label: p.label, enabled: !!db.prepare('SELECT 1 FROM finance_departments WHERE id=?').get(id) })) }), true);
  route('post', '/setup', (req, res) => {
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && !req.headers['x-forwarded-for'] && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.get('host') || '');
    if (!local) throw error(403, 'The first owner PIN must be set on the server computer using localhost.');
    if (db.prepare("SELECT 1 FROM finance_departments WHERE id='owner'").get()) throw error(409, 'Owner sign-in has already been set up.');
    if (!validPin(req.body.pin)) throw error(400, 'Choose a PIN of 6 to 12 digits.');
    const salt = randomBytes(16).toString('hex');
    db.prepare('INSERT INTO finance_departments VALUES(?,?,?)').run('owner', salt, pinHash(req.body.pin, salt));
    audit('owner', 'Owner sign-in configured'); res.json({ ok: true });
  }, true);
  route('post', '/login', (req, res) => {
    const id = String(req.body.department || ''), key = hash(`${req.ip}:${id}`), networkKey = hash(`${req.ip}:all`), now = Date.now();
    for (const k of [key, networkKey]) if ((db.prepare('SELECT blocked_until FROM finance_attempts WHERE identity=?').get(k)?.blocked_until || 0) > now) throw error(429, 'Too many attempts. Try again in 15 minutes.');
    const account = db.prepare('SELECT * FROM finance_departments WHERE id=?').get(id);
    const valid = validPin(req.body.pin) && account && timingSafeEqual(Buffer.from(pinHash(req.body.pin, account.salt), 'hex'), Buffer.from(account.digest, 'hex'));
    if (!valid) {
      for (const k of [key, networkKey]) {
        const old = db.prepare('SELECT * FROM finance_attempts WHERE identity=?').get(k);
        const failures = old && old.blocked_until > 0 && old.blocked_until <= now ? 1 : (old?.failures || 0) + 1;
        db.prepare('INSERT OR REPLACE INTO finance_attempts VALUES(?,?,?)').run(k, failures, failures >= (k === key ? 5 : 20) ? now + 15 * 60 * 1000 : 0);
      }
      throw error(401, 'Department or PIN is incorrect.');
    }
    db.prepare('DELETE FROM finance_attempts WHERE identity=?').run(key);
    db.prepare('DELETE FROM finance_sessions WHERE expires<=?').run(now);
    const token = randomBytes(32).toString('hex');
    db.prepare('INSERT INTO finance_sessions VALUES(?,?,?)').run(hash(token), id, now + TTL);
    setCookie(req, res, token, TTL / 1000,id); audit(id, 'Signed in'); reply(res, { id, ...PEOPLE[id] });
  }, true);
  route('get', '/state', (req, res, person) => reply(res, person));
  route('get','/month-report',(req,res,person)=>{
    if(!['owner','finance'].includes(person.role))throw error(403,'Owner and finance only.');
    const state=JSON.parse(stateRow().body);
    if(req.query.id){const saved=(state.monthReports||[]).find(r=>r.id===req.query.id);if(!saved)throw error(404,'Snapshot not found.');return res.json(saved);}
    res.json({month:req.query.month,report:ownerSnapshot(state,String(req.query.month||''))});
  });
  route('post', '/logout', (req, res,person) => {
    const jar=cookies(req),clear=[];
    for(const name of [cookieName,...(person?[`${cookieName}_${person.id}`]:[])]){
      const token=jar[name],row=token&&db.prepare('SELECT department FROM finance_sessions WHERE token_hash=?').get(hash(token));
      if(row&&person&&row.department===person.id){db.prepare('DELETE FROM finance_sessions WHERE token_hash=?').run(hash(token));clear.push(cookie(req,name,'',0));}
    }
    if(clear.length)res.setHeader('Set-Cookie',clear);res.json({ ok: true });
  }, true);
  route('get', '/departments', (req, res, person) => {
    if (person.role !== 'owner') throw error(403, 'Owner only.');
    res.json(Object.entries(PEOPLE).map(([id, p]) => ({ id, label: p.label, enabled: !!db.prepare('SELECT 1 FROM finance_departments WHERE id=?').get(id) })));
  });
  route('post', '/departments', (req, res, person) => {
    if (person.role !== 'owner') throw error(403, 'Owner only.');
    const id = req.body.department;
    if (!PEOPLE[id] || !validPin(req.body.pin)) throw error(400, 'Choose a department and a PIN of 6 to 12 digits.');
    const salt = randomBytes(16).toString('hex');
    db.prepare('INSERT OR REPLACE INTO finance_departments VALUES(?,?,?)').run(id, salt, pinHash(req.body.pin, salt));
    db.prepare('DELETE FROM finance_sessions WHERE department=?').run(id);
    audit(person.id, 'Department PIN changed', id); res.json({ ok: true, signedOut: id === person.id });
  });
  route('get', '/month-opening', (req,res,person)=>{
    if (person.role !== 'owner') throw error(403,'Only the Owner can manage month opening balances.');
    const saved = stateRow();
    res.json({ revision:saved.revision, preview:monthOpeningPreview(JSON.parse(saved.body), String(req.query.month || '')) });
  });
  route('post', '/month-opening', (req,res,person)=>{
    if (person.role !== 'owner') throw error(403,'Only the Owner can manage month opening balances.');
    if (JSON.stringify(req.body).length > 200000) throw error(400,'Opening balances are too large.');
    if (req.body.revision !== stateRow().revision) throw error(409,'Records changed. Reload the opening balances before confirming.');
    if (db.prepare('PRAGMA database_list').all().some(row => row.name === 'main' && row.file)) {
      backupNow(db,{backup_keep:30},'manual');
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const saved = stateRow();
      if (req.body.revision !== saved.revision) throw error(409,'Records changed. Reload the opening balances before confirming.');
      const state = JSON.parse(saved.body);
      const opening = applyMonthOpening(state,person,req.body);
      db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
      audit(person.id,'Confirmed month opening balances',JSON.stringify({id:opening.id,month:opening.month,reason:opening.reason}));
      db.exec('COMMIT');
    } catch(e) { db.exec('ROLLBACK'); throw e; }
    reply(res,person);
  });
  route('get','/salary-template.xlsx',(req,res,person)=>{
    if (!['finance','owner'].includes(person.role)) throw error(403,'Finance and owner only.');
    const state=JSON.parse(stateRow().body), month=String(req.query.month||'');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || `${month}-01`<state.startDate) throw error(400,'Choose a month on or after the application start date.');
    res.set({'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':`attachment; filename="Salary_dues_${month}.xlsx"`}).send(salaryTemplate(state,month));
  });
  route('post','/salary-upload',(req,res,person)=>{
    if (person.role!=='finance') throw error(403,'Only finance can upload salary dues.');
    assertOpenTransactionDate(JSON.parse(stateRow().body),`${req.body.month}-01`);
    if (!req.body.confirm) {
      const saved=stateRow(), preview=previewSalaryUpload(JSON.parse(saved.body),person,req.body);
      return res.json({...preview,revision:saved.revision});
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const saved=stateRow();
      if (req.body.revision!==saved.revision) throw error(409,'The records changed after preview. Recheck the file before confirming.');
      const state=JSON.parse(saved.body), imported=commitSalaryUpload(state,person,req.body);
      db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
      audit(person.id,'Salary Excel upload',`${imported.month} · ${imported.filename} · ${imported.count} employee rows`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK');throw e; }
    reply(res,person);
  });
  route('post', '/records', (req, res, person) => {
    const { kind, input, revision } = req.body;
    const rights = { budgetRemoveRequest:['finance','purchase'], confirmCreditTerms:['purchase'], vendor:['purchase'], employee:['finance'], cashBalance:['finance'], receipt:['finance'], confirmOpenings:['finance'], reviewPurchase:['owner'], reviewSale:['owner'], sale:['cashier'], purchase:['purchase'], payment:['finance','purchase'], expense:['finance','cashier'], salary:['finance'], salaryPayment:['finance'], budgetRequest:['finance','purchase'],budgetDecision:['owner'],expenseBill:['finance','cashier'],expensePayment:['finance'],finalReport:['owner'],expenseSubcategory:['finance'] };
    if (!rights[kind]?.includes(person.role)) throw error(403, 'This task belongs to another department.');
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw error(400, 'Record fields are required.');
    if (JSON.stringify(input).length > 12000) throw error(400, 'Record is too large.');
    db.exec('BEGIN IMMEDIATE');
    try {
      const saved = stateRow();
      if (revision !== saved.revision) throw error(409, 'Another team member saved a change. Refresh and submit again.');
      const state = JSON.parse(saved.body);
      if (['sale','purchase','payment','expense','salary','salaryPayment','expenseBill','expensePayment','receipt','cashBalance'].includes(kind)) {
        assertOpenTransactionDate(state, input.date || `${input.month}-01`);
      }
      // Accept only expected scalar fields. Neither roles, authors nor review state come from the client.
      const allowed = ['date','outlet','sales','cash','upi','card','platforms','due','complimentary','advance','refund','opening','banked','counted','vendor','invoice','category','description','amount','dueDate','mode','reference','name','department','employee','employeeId','designation','code','basic','gross','net','budget','creditLimit','creditDays','openingDate','openingDueDate','openingConfirmed','id','month','openingCash','openingBank','actualCash','actualBank','asOf','reserve','contact','phone','scope','key','decision','paidNow','parent','subcategory','budgetLine','reason'];
      const clean = Object.fromEntries(Object.entries(input).filter(([k,v]) => allowed.includes(k) && ['string','number','boolean'].includes(typeof v)));
      if(kind==='expense')monthlyRecord(state,person,'expenseBill',{...clean,paidNow:clean.amount,dueDate:clean.date,mode:person.role==='cashier'?'Cash':clean.mode});
      else if(['budgetRemoveRequest','budgetRequest','budgetDecision','expenseBill','expensePayment','finalReport','expenseSubcategory'].includes(kind))monthlyRecord(state,person,kind,clean);
      else if (kind === 'reviewPurchase' || kind === 'reviewSale') reviewRecord(state, person, kind === 'reviewPurchase' ? 'purchase' : 'sale', clean.id);
      else if(kind==='vendor') {clean.budget=state.vendors.find(v=>v.id===clean.id)?.budget||0;applyMaster(state,person,kind,clean);}
      else if (['vendor', 'employee', 'cashBalance', 'receipt', 'confirmOpenings', 'confirmCreditTerms'].includes(kind)) applyMaster(state, person, kind, clean);
      else if (['sale','purchase','payment','expense','salary','salaryPayment','budget'].includes(kind)) addRecord(state, person, kind, clean);
      else throw error(400, 'Unknown record type.');
      db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
      audit(person.id, kind, String(clean.id || clean.invoice || clean.reference || clean.name || clean.month || '').slice(0,200));
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    reply(res, person);
  });
}
