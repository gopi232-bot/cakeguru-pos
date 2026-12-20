// The finance workspace: its stored records, who sees what, cashier submissions and every request. See README.md.
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { PEOPLE, addRecord, reviewRecord } from '../../../public/finance-prototype-model.js';
import { applyMaster, emptyWorkspace, configureWorkspace, setStartMonth } from '../../../public/finance-workspace-model.js';
import { previewSalaryUpload, commitSalaryUpload, salaryTemplate } from './salary-upload.js';
import { initializeMonthly, monthlyRecord, ownerSnapshot } from '../../../public/finance-monthly-model.js';
import { monthOpeningPreview, applyMonthOpening } from './month-opening.js';
import { assertOpenTransactionDate } from '../../../public/finance-balance-adjustments.js';
import { COLLECTION_MODES } from '../../../public/finance-collection-format.js';
import { backupNow } from '../../backup.js';
import { previewBulkUpload, commitBulkUpload } from './bulk-upload.js';

const hash = value => createHash('sha256').update(value).digest('hex');
export const base = '/api/finance-workspace';
const cookieName = 'bw_finance_session';
const TTL = 8 * 60 * 60 * 1000;
function pinHash(pin, salt) {
  return scryptSync(pin, salt, 32).toString('hex');
}
function validPin(pin) {
  return typeof pin === 'string' && /^\d{6,12}$/.test(pin);
}
export function error(status, message) {
  return Object.assign(new Error(message), { status });
}
export function initializeWorkspace(db, initial = emptyWorkspace()) {
  db.exec(`CREATE TABLE IF NOT EXISTS finance_workspace (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS finance_departments (id TEXT PRIMARY KEY, salt TEXT NOT NULL, digest TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS finance_sessions (token_hash TEXT PRIMARY KEY, department TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS finance_attempts (identity TEXT PRIMARY KEY, failures INTEGER NOT NULL, blocked_until INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS finance_audit (id INTEGER PRIMARY KEY, at TEXT NOT NULL, department TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL);`);
  db.prepare('INSERT OR IGNORE INTO finance_workspace VALUES(1,0,?)').run(JSON.stringify(initializeMonthly(configureWorkspace(initial))));
  db.exec('BEGIN IMMEDIATE');
  try {
    const old = db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body;
    const state = initializeMonthly(configureWorkspace(JSON.parse(old)));
    const configured = JSON.stringify(state);
    if (old !== configured) db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(configured);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
export function workspaceFor(state, person) {
  const result = structuredClone(state);
  result.bulkUploads = (result.bulkUploads || []).filter(batch => person.role === 'owner' || batch.department === person.id);
  result.cashierSubmissions = (result.cashierSubmissions || [])
    .filter(row => ['owner', 'finance'].includes(person.role) || (person.role === 'cashier' && row.department === person.id))
    .map(({ input, ...entry }) => entry);
  if (person.role !== 'owner') {
    result.monthOpenings = (result.monthOpenings || [])
      .filter(row => row.active !== false)
      .map(opening => ({
        id: opening.id,
        month: opening.month,
        date: opening.date,
        active: true,
        sections: opening.sections && Object.fromEntries(Object.keys(opening.sections).map(section => [section, true])),
        rows: opening.rows
          .filter(row => person.role === 'finance' || (person.role === 'purchase' && row.kind === 'vendor'))
          .map(({ kind, key, delta, dueDate, outlet }) => ({ kind, key, delta, dueDate, outlet })),
      }));
  }
  if (!['owner', 'finance'].includes(person.role)) {
    delete result.dayBooks;
    delete result.salesReconciliations;
  }
  if (person.role !== 'owner') result.monthReports = [];
  if (!['owner', 'finance'].includes(person.role)) {
    result.commitmentPlans = [];
    result.commitmentRetirements = [];
    result.budgetMaintenance = [];
  }
  if (person.role === 'purchase') {
    result.expenseSubcategories = [];
    result.expenseDues = [];
    result.budgetBaseline = { shop: {}, vendors: result.budgetBaseline?.vendors || {} };
    result.budgetRequests = (result.budgetRequests || []).filter(r => r.scope === 'vendors');
  } else if (person.role === 'cashier') {
    result.expenseSubcategories = (result.expenseSubcategories || []).filter(c => c.outlet === person.outlet && c.parent === 'Other expenses');
    result.expenseDues = (result.expenseDues || []).filter(r => r.outlet === person.outlet && r.category === 'Other expenses');
    result.budgetBaseline = { shop: {}, vendors: {} };
    result.budgetRequests = [];
  }
  if (person.role === 'purchase') {
    for (const key of ['sales', 'expenses', 'payroll', 'salaryPayments', 'employees', 'cashBalances', 'receipts', 'salaryImports']) result[key] = [];
    result.budgets = {};
  } else if (person.role === 'cashier') {
    result.purchaseImports = [];
    result.importParties = [];
    for (const key of ['vendors', 'purchases', 'payments', 'payroll', 'salaryPayments', 'employees', 'cashBalances', 'receipts', 'salaryImports'])
      result[key] = [];
    result.sales = result.sales.filter(r => r.outlet === person.outlet);
    result.expenses = result.expenses.filter(r => r.outlet === person.outlet && r.mode === 'Cash');
    result.budgets = {};
  }
  if (person.role !== 'owner') result.activity = [];
  return result;
}

function postCashierEntry(state, cashier, kind, input) {
  if (kind === 'sale') return addRecord(state, cashier, kind, input);
  const bill = kind === 'expense' ? { ...input, paidNow: input.amount, dueDate: input.date, mode: 'Cash' } : input;
  monthlyRecord(state, cashier, 'expenseBill', bill);
  return state.expenses.at(-1);
}

function submitCashierEntry(state, cashier, kind, input) {
  const submissions = (state.cashierSubmissions ||= []);
  if (kind === 'sale' && submissions.some(row => row.kind === 'sale' && row.status === 'Pending' && row.outlet === cashier.outlet && row.date === input.date)) {
    throw error(409, 'A collection is already awaiting Finance review for this outlet and date.');
  }
  const trial = structuredClone(state);
  const record = postCashierEntry(trial, cashier, kind, input);
  const entry = {
    id: record.id,
    kind,
    date: record.date,
    outlet: record.outlet,
    department: cashier.id,
    input,
    record,
    status: 'Pending',
    submittedAt: new Date().toISOString(),
  };
  submissions.push(entry);
  state.activity.unshift({ date: entry.date, by: cashier.name, action: 'Submitted for Finance review', detail: entry.outlet });
  return entry.id;
}

function decideCashierEntry(state, finance, input) {
  const entries = state.cashierSubmissions || [];
  const entry = entries.find(row => row.id === input.id);
  if (!entry || entry.status !== 'Pending') throw error(409, 'This submission is no longer awaiting review.');
  if (!['Accepted', 'Rejected'].includes(input.decision)) throw error(400, 'Choose Accept or Reject.');
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (input.decision === 'Rejected' && (!reason || reason.length > 300)) throw error(400, 'Enter a rejection reason of up to 300 characters.');
  if (input.decision === 'Accepted') {
    assertOpenTransactionDate(state, entry.date);
    if (
      entry.kind === 'sale' &&
      entries.some(row => row.kind !== 'sale' && row.status === 'Pending' && row.outlet === entry.outlet && row.date === entry.date)
    ) {
      throw error(400, 'Review the petty cash submissions for this outlet and date first.');
    }
    const record = postCashierEntry(state, { ...PEOPLE[entry.department], id: entry.department }, entry.kind, entry.input);
    if (entry.kind === 'sale') record.status = 'Reviewed';
    entry.recordId = record.id;
  }
  Object.assign(entry, {
    status: input.decision,
    reason: input.decision === 'Rejected' ? reason : '',
    decidedBy: finance.name,
    decidedAt: new Date().toISOString(),
  });
  state.activity.unshift({
    date: entry.date,
    by: finance.name,
    action: `${entry.status} cashier submission`,
    detail: [entry.outlet, entry.kind === 'sale' ? 'Daily collection' : 'Petty cash', entry.reason].filter(Boolean).join(' · '),
  });
}
// R125: finance screens carry the bakery's own name from Settings. A finance-only trial database may have none.
function bakeryName(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='settings'").get()) return '';
  return String(db.prepare("SELECT value FROM settings WHERE key='bakery_name'").get()?.value || '').trim();
}
// Every request of the finance workspace, on the given database. routes.js wires them up.
export function financeHandlers(db) {
  let ready = false;
  const ensure = () => {
    if (!ready) {
      initializeWorkspace(db);
      ready = true;
    }
  };
  const audit = (department, action, detail = '') =>
    db.prepare('INSERT INTO finance_audit(at,department,action,detail) VALUES(?,?,?,?)').run(new Date().toISOString(), department, action, detail);
  const stateRow = () => db.prepare('SELECT * FROM finance_workspace WHERE id=1').get();
  const cookies = req =>
    Object.fromEntries(
      String(req.headers.cookie || '')
        .split(';')
        .map(s => s.trim().split(/=(.*)/s))
        .filter(p => p[0]),
    );
  const session = req => {
    const department = req.get('x-finance-department'),
      jar = cookies(req);
    if (department && !Object.hasOwn(PEOPLE, department)) return null;
    // A tab chooses a department, but must still supply its valid HttpOnly session.
    // Legacy sessions migrate only when they belong to that same department.
    for (const name of department ? [`${cookieName}_${department}`, cookieName] : [cookieName]) {
      const token = jar[name],
        row = token && db.prepare('SELECT department FROM finance_sessions WHERE token_hash=? AND expires>?').get(hash(token), Date.now());
      if (row && PEOPLE[row.department] && (!department || row.department === department)) return { id: row.department, ...PEOPLE[row.department] };
    }
    return null;
  };
  const cookie = (req, name, token, maxAge) => `${name}=${token}; HttpOnly; SameSite=Strict; Path=${base}; Max-Age=${maxAge}${req.secure ? '; Secure' : ''}`;
  const setCookie = (req, res, token, maxAge, department) =>
    res.setHeader('Set-Cookie', cookie(req, req.get('x-finance-department') ? `${cookieName}_${department}` : cookieName, token, maxAge));
  const reply = (res, person) => {
    const row = stateRow();
    res.json({ person, revision: row.revision, state: workspaceFor(JSON.parse(row.body), person) });
  };
  const getInfo = (req, res) =>
    res.json({
      setupRequired: !db.prepare("SELECT 1 FROM finance_departments WHERE id='owner'").get(),
      startMonth: JSON.parse(stateRow().body).startDate.slice(0, 7),
      bakeryName: bakeryName(db),
      departments: Object.entries(PEOPLE).map(([id, p]) => ({
        id,
        label: p.label,
        enabled: !!db.prepare('SELECT 1 FROM finance_departments WHERE id=?').get(id),
      })),
    });
  const postSetup = (req, res) => {
    const local =
      ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
      !req.headers['x-forwarded-for'] &&
      /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.get('host') || '');
    if (!local) throw error(403, 'The first owner PIN must be set on the server computer using localhost.');
    if (db.prepare("SELECT 1 FROM finance_departments WHERE id='owner'").get()) throw error(409, 'Owner sign-in has already been set up.');
    if (!validPin(req.body.pin)) throw error(400, 'Choose a PIN of 6 to 12 digits.');
    // R123: the owner chooses the month the records start. It can only move while there are no records.
    if (req.body.startMonth !== undefined) {
      const state = JSON.parse(stateRow().body),
        before = state.startDate;
      setStartMonth(state, req.body.startMonth);
      if (state.startDate !== before) db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
    }
    const salt = randomBytes(16).toString('hex');
    db.prepare('INSERT INTO finance_departments VALUES(?,?,?)').run('owner', salt, pinHash(req.body.pin, salt));
    audit('owner', 'Owner sign-in configured');
    res.json({ ok: true });
  };
  const postLogin = (req, res) => {
    const id = String(req.body.department || ''),
      key = hash(`${req.ip}:${id}`),
      networkKey = hash(`${req.ip}:all`),
      now = Date.now();
    for (const k of [key, networkKey])
      if ((db.prepare('SELECT blocked_until FROM finance_attempts WHERE identity=?').get(k)?.blocked_until || 0) > now)
        throw error(429, 'Too many attempts. Try again in 15 minutes.');
    const account = db.prepare('SELECT * FROM finance_departments WHERE id=?').get(id);
    const valid =
      validPin(req.body.pin) && account && timingSafeEqual(Buffer.from(pinHash(req.body.pin, account.salt), 'hex'), Buffer.from(account.digest, 'hex'));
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
    setCookie(req, res, token, TTL / 1000, id);
    audit(id, 'Signed in');
    reply(res, { id, ...PEOPLE[id] });
  };
  const getState = (req, res, person) => reply(res, person);
  const getMonthReport = (req, res, person) => {
    if (person.role !== 'owner') throw error(403, 'Only the Owner can view month-end snapshots.');
    const state = JSON.parse(stateRow().body);
    if (req.query.id) {
      const saved = (state.monthReports || []).find(r => r.id === req.query.id);
      if (!saved) throw error(404, 'Snapshot not found.');
      return res.json(saved);
    }
    res.json({ month: req.query.month, report: ownerSnapshot(state, String(req.query.month || '')) });
  };
  const postLogout = (req, res, person) => {
    const jar = cookies(req),
      clear = [];
    for (const name of [cookieName, ...(person ? [`${cookieName}_${person.id}`] : [])]) {
      const token = jar[name],
        row = token && db.prepare('SELECT department FROM finance_sessions WHERE token_hash=?').get(hash(token));
      if (row && person && row.department === person.id) {
        db.prepare('DELETE FROM finance_sessions WHERE token_hash=?').run(hash(token));
        clear.push(cookie(req, name, '', 0));
      }
    }
    if (clear.length) res.setHeader('Set-Cookie', clear);
    res.json({ ok: true });
  };
  const getDepartments = (req, res, person) => {
    if (person.role !== 'owner') throw error(403, 'Owner only.');
    res.json(Object.entries(PEOPLE).map(([id, p]) => ({ id, label: p.label, enabled: !!db.prepare('SELECT 1 FROM finance_departments WHERE id=?').get(id) })));
  };
  const postDepartments = (req, res, person) => {
    if (person.role !== 'owner') throw error(403, 'Owner only.');
    const id = req.body.department;
    if (!PEOPLE[id] || !validPin(req.body.pin)) throw error(400, 'Choose a department and a PIN of 6 to 12 digits.');
    const salt = randomBytes(16).toString('hex');
    db.prepare('INSERT OR REPLACE INTO finance_departments VALUES(?,?,?)').run(id, salt, pinHash(req.body.pin, salt));
    db.prepare('DELETE FROM finance_sessions WHERE department=?').run(id);
    audit(person.id, 'Department PIN changed', id);
    res.json({ ok: true, signedOut: id === person.id });
  };
  const getMonthOpening = (req, res, person) => {
    if (person.role !== 'owner') throw error(403, 'Only the Owner can manage month opening balances.');
    const saved = stateRow();
    res.json({ revision: saved.revision, preview: monthOpeningPreview(JSON.parse(saved.body), String(req.query.month || '')) });
  };
  const postMonthOpening = (req, res, person) => {
    if (person.role !== 'owner') throw error(403, 'Only the Owner can manage month opening balances.');
    if (JSON.stringify(req.body).length > 200000) throw error(400, 'Opening balances are too large.');
    if (req.body.revision !== stateRow().revision) throw error(409, 'Records changed. Reload the opening balances before confirming.');
    if (
      db
        .prepare('PRAGMA database_list')
        .all()
        .some(row => row.name === 'main' && row.file)
    ) {
      backupNow(db, { backup_keep: 30 }, 'manual');
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const saved = stateRow();
      if (req.body.revision !== saved.revision) throw error(409, 'Records changed. Reload the opening balances before confirming.');
      const state = JSON.parse(saved.body);
      const opening = applyMonthOpening(state, person, req.body);
      db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
      audit(
        person.id,
        'Confirmed month opening balances',
        JSON.stringify({ id: opening.id, month: opening.month, section: req.body.section || 'all', reason: opening.reason }),
      );
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    reply(res, person);
  };
  const getSalaryTemplate = (req, res, person) => {
    if (!['finance', 'owner'].includes(person.role)) throw error(403, 'Finance and owner only.');
    const state = JSON.parse(stateRow().body),
      month = String(req.query.month || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || `${month}-01` < state.startDate) throw error(400, 'Choose a month on or after the application start date.');
    res
      .set({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="Salary_dues_${month}.xlsx"`,
      })
      .send(salaryTemplate(state, month));
  };
  const postSalaryUpload = (req, res, person) => {
    if (person.role !== 'finance') throw error(403, 'Only finance can upload salary dues.');
    assertOpenTransactionDate(JSON.parse(stateRow().body), `${req.body.month}-01`, 'salary');
    if (!req.body.confirm) {
      const saved = stateRow(),
        preview = previewSalaryUpload(JSON.parse(saved.body), person, req.body);
      return res.json({ ...preview, revision: saved.revision });
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const saved = stateRow();
      if (req.body.revision !== saved.revision) throw error(409, 'The records changed after preview. Recheck the file before confirming.');
      const state = JSON.parse(saved.body),
        imported = commitSalaryUpload(state, person, req.body);
      db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
      audit(person.id, 'Salary Excel upload', `${imported.month} · ${imported.filename} · ${imported.count} employee rows`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    reply(res, person);
  };
  const postBulkUpload = (req, res, person) => {
    if (!['finance', 'purchase'].includes(person.role)) throw error(403, 'Finance and Purchase only.');
    const saved = stateRow();
    const preview = previewBulkUpload(JSON.parse(saved.body), person, req.body);
    if (!req.body.confirm) return res.json({ ...preview, rows: preview.rows.map(({ input, ...row }) => row), revision: saved.revision });
    if (req.body.revision !== saved.revision || req.body.previewHash !== preview.hash)
      throw error(409, 'Records or file changed. Preview again before importing.');
    if (!preview.rows.some(r => r.status === 'Ready')) throw error(400, 'No ready rows to import.');
    if (
      db
        .prepare('PRAGMA database_list')
        .all()
        .some(row => row.name === 'main' && row.file)
    )
      backupNow(db, { backup_keep: 30 }, 'manual');
    db.exec('BEGIN IMMEDIATE');
    try {
      const current = stateRow();
      if (current.revision !== saved.revision) throw error(409, 'Records changed. Preview again.');
      const state = JSON.parse(current.body),
        receipt = commitBulkUpload(state, person, req.body);
      db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
      audit(
        person.id,
        'Bulk upload',
        JSON.stringify({ id: receipt.id, filename: receipt.filename, hash: receipt.hash, added: receipt.rows.length, skipped: receipt.skipped.length }),
      );
      db.exec('COMMIT');
      const row = stateRow();
      res.json({ person, revision: row.revision, state: workspaceFor(JSON.parse(row.body), person), receipt });
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  const postRecords = (req, res, person) => {
    const { kind, input, revision } = req.body;
    const rights = {
      cashierDecision: ['finance'],
      budgetRemoveRequest: ['finance', 'purchase'],
      confirmCreditTerms: ['purchase'],
      vendor: ['purchase'],
      employee: ['finance'],
      cashBalance: ['finance'],
      receipt: ['finance'],
      confirmOpenings: ['finance'],
      reviewPurchase: ['owner'],
      reviewSale: ['owner'],
      sale: ['cashier'],
      purchase: ['purchase'],
      payment: ['finance', 'purchase'],
      expense: ['finance', 'cashier'],
      salary: ['finance'],
      salaryPayment: ['finance'],
      budgetRequest: ['finance', 'purchase'],
      budgetDecision: ['owner'],
      expenseBill: ['finance', 'cashier'],
      expensePayment: ['finance'],
      finalReport: ['owner'],
      expenseSubcategory: ['finance'],
      salaryBudgetLine: ['finance'],
    };
    if (!rights[kind]?.includes(person.role)) throw error(403, 'This task belongs to another department.');
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw error(400, 'Record fields are required.');
    if (JSON.stringify(input).length > 12000) throw error(400, 'Record is too large.');
    db.exec('BEGIN IMMEDIATE');
    try {
      const saved = stateRow();
      // A collection only creates a new outlet/day entry. Check that key against
      // current data under the write lock, regardless of unrelated workspace saves.
      if (kind !== 'sale' && revision !== saved.revision) throw error(409, 'Another team member saved a change. Refresh and submit again.');
      const state = JSON.parse(saved.body);
      if (['sale', 'purchase', 'payment', 'expense', 'salary', 'salaryPayment', 'expenseBill', 'expensePayment', 'receipt', 'cashBalance'].includes(kind)) {
        const section = ['purchase', 'payment'].includes(kind) ? 'vendor' : ['salary', 'salaryPayment'].includes(kind) ? 'salary' : undefined;
        assertOpenTransactionDate(state, input.date || `${input.month}-01`, section);
      }
      // Accept only expected scalar fields. Neither roles, authors nor review state come from the client.
      const allowed = [
        'date',
        'outlet',
        'sales',
        'cash',
        'upi',
        'card',
        'platforms',
        'due',
        'complimentary',
        'advance',
        'refund',
        'opening',
        'banked',
        'counted',
        'vendor',
        'invoice',
        'category',
        'description',
        'amount',
        'dueDate',
        'mode',
        'reference',
        'name',
        'department',
        'employee',
        'employeeId',
        'designation',
        'code',
        'basic',
        'gross',
        'net',
        'budget',
        'creditLimit',
        'creditDays',
        'openingDate',
        'openingDueDate',
        'openingConfirmed',
        'id',
        'month',
        'openingCash',
        'openingBank',
        'actualCash',
        'actualBank',
        'asOf',
        'reserve',
        'contact',
        'phone',
        'scope',
        'key',
        'decision',
        'paidNow',
        'parent',
        'subcategory',
        'budgetLine',
        'reason',
        'payOnPurchase',
      ];
      const clean = Object.fromEntries(Object.entries(input).filter(([k, v]) => allowed.includes(k) && ['string', 'number', 'boolean'].includes(typeof v)));
      if (kind === 'sale')
        for (const key of ['collectionFormat', ...COLLECTION_MODES.flatMap(([key]) => ['pos' + key, 'actual' + key])])
          if (['string', 'number'].includes(typeof input[key])) clean[key] = input[key];
      let auditDetail = clean.id || clean.invoice || clean.reference || clean.name || clean.month || '';
      if (kind === 'cashierDecision') {
        decideCashierEntry(state, person, clean);
        auditDetail = clean.id + ' · ' + clean.decision;
      } else if (person.role === 'cashier' && ['sale', 'expenseBill', 'expense'].includes(kind)) {
        auditDetail = submitCashierEntry(state, person, kind, clean);
      } else if (kind === 'expense')
        monthlyRecord(state, person, 'expenseBill', {
          ...clean,
          paidNow: clean.amount,
          dueDate: clean.date,
          mode: person.role === 'cashier' ? 'Cash' : clean.mode,
        });
      else if (
        [
          'budgetRemoveRequest',
          'budgetRequest',
          'budgetDecision',
          'expenseBill',
          'expensePayment',
          'finalReport',
          'expenseSubcategory',
          'salaryBudgetLine',
        ].includes(kind)
      )
        monthlyRecord(state, person, kind, clean);
      else if (kind === 'reviewPurchase' || kind === 'reviewSale') reviewRecord(state, person, kind === 'reviewPurchase' ? 'purchase' : 'sale', clean.id);
      else if (kind === 'vendor') {
        clean.budget = state.vendors.find(v => v.id === clean.id)?.budget || 0;
        applyMaster(state, person, kind, clean);
      } else if (['vendor', 'employee', 'cashBalance', 'receipt', 'confirmOpenings', 'confirmCreditTerms'].includes(kind))
        applyMaster(state, person, kind, clean);
      else if (['sale', 'purchase', 'payment', 'expense', 'salary', 'salaryPayment', 'budget'].includes(kind)) addRecord(state, person, kind, clean);
      else throw error(400, 'Unknown record type.');
      db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
      audit(person.id, kind, String(auditDetail).slice(0, 200));
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    reply(res, person);
  };
  return {
    ensure,
    session,
    getInfo,
    postSetup,
    postLogin,
    getState,
    getMonthReport,
    postLogout,
    getDepartments,
    postDepartments,
    getMonthOpening,
    postMonthOpening,
    getSalaryTemplate,
    postSalaryUpload,
    postBulkUpload,
    postRecords,
  };
}
