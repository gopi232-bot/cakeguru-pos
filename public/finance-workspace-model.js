import { OUTLETS, supplierBalance } from './finance-prototype-model.js';
import { balanceAdjustments, vendorOpeningConfirmed, assertOpenTransactionDate, openingSectionSaved } from './finance-balance-adjustments.js';
const round = n => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (rows, key) => round(rows.reduce((n, r) => n + Number(r[key] || 0), 0));
const fail = text => { throw new Error(text); };
// R123: each bakery chooses the month its finance records start, at first set-up. Until then it is the current month.
export const thisMonthStart = () => `${new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()).slice(0,7)}-01`;
const RECORD_LISTS = ['sales','vendors','purchases','payments','expenses','expenseDues','payroll','salaryPayments','employees','cashBalances','receipts'];
export function setStartMonth(state, month, today = thisMonthStart()) {
  if (!/^(19|20)\d\d-(0[1-9]|1[0-2])$/.test(month || '') || `${month}-01` > today) fail('Choose the month your finance records start: this month or an earlier one.');
  if (`${month}-01` !== state.startDate && RECORD_LISTS.some(key => state[key]?.length)) fail(`Records already start on ${state.startDate} and cannot be moved.`);
  state.startDate = `${month}-01`;
}
// Stable location key preserves all existing finance records; the display name is owner-configured.
const locationNames = new Map([['Central kitchen', 'Central stores'], ['Thendral Nagar', 'Vengikkal']]);
export const locationLabel = value => locationNames.get(value) ?? value;
export function salesReconciliationRows(rows, outlet) {
  return outlet === 'all' ? rows : rows.filter(row => locationLabel(row.outlet) === locationLabel(outlet));
}
export function missingOutletSalesDays(state, month, through, outlets = OUTLETS.slice(0, 2)) {
  const imported = state.salesReconciliations?.find(entry => entry.month === month)?.rows || [];
  const covered = new Set([...state.sales, ...imported].map(row => `${row.date}/${locationLabel(row.outlet)}`));
  const first = `${month}-01`;
  const start = state.startDate && state.startDate > first ? state.startDate : first;
  const end = monthEnd(month);
  const missing = [];
  for (const day = new Date(`${start}T12:00:00Z`); ; day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10);
    if (date > through || date > end) break;
    for (const outlet of outlets) {
      if (!covered.has(`${date}/${locationLabel(outlet)}`)) missing.push({ date, outlet });
    }
  }
  return missing;
}
// The main budget headings. Every amount starts at zero (R123): Finance proposes and the Owner approves each one.
// Vendor plans are kept separately.
export const SHOP_BUDGETS = { Electricity:0, Rent:0, Salaries:0, Purchases:0, 'Loan principal':0, Interest:0, 'Other expenses':0 };
export const validDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(`${d}T12:00:00Z`).toISOString().slice(0,10) === d;
export function monthEnd(month) { return new Date(Date.UTC(Number(month.slice(0,4)), Number(month.slice(5,7)), 0)).toISOString().slice(0,10); }
export function defaultWorkingDate(state, month, today) {
  const first = `${month}-01`;
  const start = state.startDate > first ? state.startDate : first;
  if (start > today) return today;
  let latest = start;
  const consider = date => {
    if (validDate(date) && date.startsWith(`${month}-`) && date <= today && date > latest) latest = date;
  };
  for (const key of ['sales', 'purchases', 'payments', 'expenses', 'expenseDues', 'payroll', 'salaryPayments', 'receipts']) {
    for (const row of state[key] || []) consider(row.date);
  }
  for (const row of state.cashierSubmissions || []) if (row.status === 'Pending') consider(row.date);
  for (const balance of state.cashBalances || []) {
    if (balance.month === month && balance.actualCash != null && balance.actualBank != null) consider(balance.asOf);
  }
  for (const book of state.dayBooks || []) {
    if (book.month !== month) continue;
    for (const row of [...book.sales, ...book.observations]) consider(row.date);
  }
  for (const batch of state.salesReconciliations || []) {
    if (batch.month === month) for (const row of batch.rows) consider(row.date);
  }
  return latest;
}
export function activeFrom(day) { return new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7))-6,1)).toISOString().slice(0,10); }
export function emptyWorkspace(startDate = thisMonthStart()) {
  return { version: 2, live: true, startDate, sales: [], vendors: [], purchases: [], payments: [], expenses: [], payroll: [], salaryPayments: [], employees: [], cashBalances: [], receipts: [], budgets:{...SHOP_BUDGETS}, activity: [], sources: [] };
}
export function configureWorkspace(state) {
  state.startDate ||= thisMonthStart();
  for (const v of state.vendors) {
    v.budget ??= 0; v.creditLimit ??= 0; v.creditDays ??= 0;
    if (!v.openingDate && !state.purchases.some(p=>p.vendor===v.id) && !state.payments.some(p=>p.vendor===v.id)) {
      v.opening ??= 0; v.openingDate=state.startDate; v.openingDueDate=state.startDate; v.openingConfirmed=true;
    }
  }
  return state;
}
function number(value, label, negative = false) {
  if (value === '' || value === null || value === undefined || !Number.isFinite(Number(value)) || (!negative && Number(value) < 0) || Math.abs(Number(value)) > 100000000) fail(`Enter a valid ${label}.`);
  return round(Number(value));
}
function text(value, label, max = 200) { if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(`Enter a valid ${label}.`); return value.trim(); }
export function applyMaster(state, person, kind, input) {
  const permissions = { vendor: ['purchase'], employee: ['finance'], cashBalance: ['finance'], receipt: ['finance'], confirmOpenings: ['finance'], confirmCreditTerms: ['purchase'] };
  if (!permissions[kind]?.includes(person.role)) fail('This task belongs to another team.');
  const row = { ...input, by: person.name };
  if (state.startDate && ((row.date && row.date < state.startDate) || (row.month && `${row.month}-01` < state.startDate))) fail(`Entries start on ${state.startDate}.`);
  if (kind === 'confirmCreditTerms') {
    const vendor=state.vendors.find(v=>v.id===row.vendor);
    if(!vendor)fail('Choose a supplier.');
    const days=number(row.creditDays,'credit period'),limit=number(row.creditLimit,'acceptable credit limit');
    if(!Number.isInteger(days)||days>365)fail('Credit period must be a whole number from 0 to 365 days.');
    vendor.creditDays=days;vendor.creditLimit=limit;vendor.creditTermsConfirmedAt=new Date().toISOString();
    for(const bill of state.purchases.filter(p=>p.vendor===vendor.id&&p.maturityPending)){
      const due=new Date(bill.date+'T12:00:00Z');due.setUTCDate(due.getUTCDate()+days);
      bill.dueDate=due.toISOString().slice(0,10);bill.maturityPending=false;
    }
    row.name=vendor.name;
  } else if (kind === 'vendor') {
    row.name = text(row.name, 'supplier name', 120);
    // R123: a supplier can be marked as paid at once. Left out, an existing supplier keeps its setting.
    if (row.payOnPurchase !== undefined) row.payOnPurchase = row.payOnPurchase === true || row.payOnPurchase === 'yes';
    if (state.vendors.some(v => v.id !== row.id && v.name.toLowerCase().trim() === row.name.toLowerCase())) fail('A supplier with this name already exists.');
    row.budget = number(row.budget, 'monthly supplier budget'); row.creditLimit = number(row.creditLimit, 'acceptable credit limit'); row.creditDays = number(row.creditDays, 'credit period');
    if (!Number.isInteger(row.creditDays) || row.creditDays > 365) fail('Credit period must be a whole number from 0 to 365 days.');
    const old = state.vendors.find(v => v.id === row.id);
    row.opening = number(row.opening, 'opening supplier balance', true);
    if (!validDate(row.openingDate) || !validDate(row.openingDueDate)) fail('Enter opening balance and maturity dates.');
    if (row.openingDueDate < row.openingDate) fail('Opening maturity date cannot be earlier than its balance date.');
    if (!OUTLETS.includes(row.outlet)) fail('Choose a location.');
    if (old && balanceAdjustments(state,'vendor',old.id).length &&
      (row.opening !== old.opening || row.openingDate !== old.openingDate || row.openingDueDate !== old.openingDueDate || row.outlet !== old.outlet)) {
      fail('The Owner has confirmed a month opening for this supplier. Ask the Owner to revise that opening balance.');
    }
    if (row.opening !== 0 && (!old || old.opening !== row.opening || old.openingDate !== row.openingDate)) {
      assertOpenTransactionDate(state,row.openingDate,'vendor');
    }
    if (old?.openingConfirmed && (row.opening !== old.opening || row.openingDate !== old.openingDate || row.openingDueDate !== old.openingDueDate || row.outlet !== old.outlet) && (state.purchases.some(p => p.vendor === old.id) || state.payments.some(p => p.vendor === old.id))) fail('Opening balance and location lock after transactions are recorded.');
    row.id = old?.id || `vendor-${globalThis.crypto.randomUUID()}`; row.openingConfirmed = true;
    if (old) Object.assign(old, row, {importNameReview:false}); else state.vendors.push(row);
  } else if (kind === 'employee') {
    row.name = text(row.name, 'employee name', 100); row.code = text(row.code, 'employee code', 50); row.department = text(row.department, 'department', 80); row.designation = text(row.designation, 'designation', 100);
    if (!OUTLETS.includes(row.outlet)) fail('Choose a location.');
    row.basic = number(row.basic, 'basic salary'); row.gross = number(row.gross, 'gross salary'); row.net = number(row.net, 'net salary');
    if (row.net > row.gross) fail('Net salary cannot exceed gross salary.');
    if (state.employees.some(e => e.id !== row.id && e.code.toLowerCase() === row.code.toLowerCase())) fail('That employee code already exists.');
    const old = state.employees.find(e => e.id === row.id); row.id = old?.id || `employee-${globalThis.crypto.randomUUID()}`;
    if (old) Object.assign(old, row); else state.employees.push(row);
  } else if (kind === 'cashBalance') {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month || '')) fail('Choose a month.');
    row.openingCash = number(row.openingCash, 'opening cash'); row.openingBank = number(row.openingBank, 'opening bank balance');
    row.actualCash = row.actualCash === '' || row.actualCash === undefined ? null : number(row.actualCash, 'closing cash');
    row.actualBank = row.actualBank === '' || row.actualBank === undefined ? null : number(row.actualBank, 'available bank balance');
    if ((row.actualCash === null) !== (row.actualBank === null)) fail('Enter both closing cash and available bank, or leave both blank.');
    if (!validDate(row.asOf) || !row.asOf.startsWith(row.month)) fail('Balance date must fall in the selected month.');
    const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    if (row.actualCash !== null && row.asOf > today) fail('Actual closing balances cannot be entered for a future date.');
    const old = state.cashBalances.find(c => c.month === row.month);
    if ((state.monthOpenings || []).some(opening => opening.active !== false && opening.month === row.month && openingSectionSaved(opening,'cash'))
      && old && (row.openingCash !== old.openingCash || row.openingBank !== old.openingBank)) {
      fail('The Owner has confirmed this month opening. Ask the Owner to revise its opening cash and bank.');
    }
    if (old) Object.assign(old,row); else state.cashBalances.push(row);
  } else if (kind === 'receipt') {
    if (!validDate(row.date)) fail('Choose a valid receipt date.');
    if (row.date > new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())) fail('Actual receipts cannot be entered for a future date.');
    if (!OUTLETS.includes(row.outlet) && row.outlet !== 'Whole bakery') fail('Choose a location.');
    row.amount = number(row.amount, 'receipt amount'); if (row.amount <= 0) fail('Enter a positive receipt amount.');
    row.description = text(row.description, 'receipt description'); row.reference = text(row.reference, 'receipt reference', 100);
    if (!['Bank','UPI','Cash'].includes(row.mode)) fail('Choose a receipt mode.');
    if (state.receipts.some(r => r.reference.toLowerCase() === row.reference.toLowerCase())) fail('This receipt reference is already recorded.');
    row.id = `receipt-${globalThis.crypto.randomUUID()}`; state.receipts.push(row);
  } else {
    if (!validDate(row.date)) fail('Choose a valid opening balance date.');
    for (const vendor of state.vendors.filter(v => !vendorOpeningConfirmed(state,v,row.date))) {
      vendor.opening = 0; vendor.openingDate = row.date; vendor.openingDueDate = row.date; vendor.openingConfirmed = true;
    }
  }
  state.activity.unshift({ date: row.date || row.asOf || new Date().toISOString().slice(0,10), by: person.name, action: { confirmCreditTerms: 'Confirmed imported supplier credit terms', vendor: 'Saved supplier master', employee: 'Saved employee master', cashBalance: 'Saved cash and bank balances', receipt: 'Recorded other receipt', confirmOpenings: 'Confirmed remaining supplier opening balances as zero' }[kind], detail: row.name || row.description || row.month || row.date });
  return row;
}
// Payments settle oldest matured obligations first. A negative opening is supplier advance credit.
// Never net one supplier's advance against another supplier's payment requirement.
export function vendorPosition(state, vendor, asOf) {
  const payments=state.payments.filter(p=>p.vendor===vendor.id&&p.date<=asOf);
  const bills = state.purchases.filter(p => p.vendor === vendor.id && p.date <= asOf).map(p => ({ ...p, remaining: round(Math.max(0,p.amount-sum(payments.filter(payment=>payment.purchaseId===p.id),'amount'))) }));
  if (vendor.opening > 0 && (!vendor.openingDate || vendor.openingDate <= asOf)) bills.push({ id: 'opening', date: vendor.openingDate || '0000', dueDate: vendor.openingDueDate || vendor.openingDate || '0000', amount: vendor.opening, remaining: vendor.opening });
  const adjustments = balanceAdjustments(state, 'vendor', vendor.id, asOf);
  for (const row of adjustments.filter(row => row.delta > 0)) bills.push({ ...row, amount: row.delta, remaining: row.delta });
  bills.sort((a,b) => String(a.dueDate||'9999').localeCompare(String(b.dueDate||'9999')) || a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  let credit = sum(payments.filter(p=>!p.purchaseId), 'amount') + ((!vendor.openingDate || vendor.openingDate <= asOf) ? Math.max(0, -vendor.opening) : 0)
    - sum(adjustments.filter(row => row.delta < 0), 'delta');
  for (const bill of bills) { const used = Math.min(credit, bill.remaining); bill.remaining = round(bill.remaining - used); credit = round(credit - used); }
  const outstanding = supplierBalance(state, vendor, asOf), matured = sum(bills.filter(b => b.dueDate && b.dueDate <= asOf), 'remaining');
  const pendingMaturity=bills.some(b=>!b.dueDate&&b.remaining>0);
  const excess = pendingMaturity || vendor.creditLimit === null || vendor.creditLimit === undefined ? null : round(Math.max(0, outstanding - vendor.creditLimit));
  const required = excess === null ? null : Math.max(matured, excess);
  return { outstanding, matured, excess, required, pendingMaturity, unmatured: round(Math.max(0,outstanding) - matured), bills };
}
export function freeCash(state, month, asOf = monthEnd(month)) {
  const balance = state.cashBalances.find(c => c.month === month), from = `${month}-01`;
  const through = balance?.actualCash !== null && balance?.actualCash !== undefined ? balance.asOf : asOf;
  const inMonth = rows => rows.filter(r => r.date >= from && r.date <= through);
  const sales = inMonth(state.sales), receipts = sum(inMonth(state.receipts), 'amount');
  const collections = round(sum(sales,'cash') + sum(sales,'upi') + sum(sales,'card') + sum(sales,'advance') - sum(sales,'refund') + receipts);
  const outflow = round(sum(inMonth(state.payments),'amount') + sum(inMonth(state.expenses),'amount') + sum(inMonth(state.salaryPayments),'amount'));
  const calculated = balance ? round(balance.openingCash + balance.openingBank + collections - outflow) : null;
  const actual = balance && balance.actualCash !== null && balance.actualBank !== null ? round(balance.actualCash + balance.actualBank) : null;
  const vendors = state.vendors.map(v => ({ id: v.id, name: v.name, creditLimit: v.creditLimit, creditDays: v.creditDays, confirmed: vendorOpeningConfirmed(state,v,through), ...vendorPosition(state,v,through) }));
  const missing = vendors.filter(v => !v.confirmed || (v.outstanding > 0 && v.required === null));
  const supplierNeed = round(vendors.reduce((n,v) => n + (v.required || 0),0));
  return { month, asOf: through, calculated, actual, collections, receipts, outflow, supplierNeed, free: actual !== null && !missing.length ? round(actual - supplierNeed) : null, missing: missing.length, vendors, variance: actual === null || calculated === null ? null : round(actual - calculated), monthEnd: through === monthEnd(month) };
}
