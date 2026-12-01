// Isolated, fictional prototype records. No connection to the bakery database or authentication.
import { balanceAdjustments, salaryRemaining, salaryAccounts, vendorOpeningConfirmed } from './finance-balance-adjustments.js';
import { normalizeCollection } from './finance-collection-format.js';
export const OUTLETS = ['Vengikkal', 'Gandhi Nagar', 'Central kitchen'];
export const PEOPLE = {
  owner: { name: 'Owner', role: 'owner', label: 'Owner', initials: 'OW', description: 'The complete picture, across every outlet.' },
  finance: { name: 'Finance team', role: 'finance', label: 'Finance', initials: 'FN', description: 'Expenses, supplier payments and payroll.' },
  purchase: { name: 'Purchase team', role: 'purchase', label: 'Purchase', initials: 'PR', description: 'Record supplier bills and supplier payments.' },
  vengikkal: { name: 'Vengikkal cashier', role: 'cashier', outlet: 'Vengikkal', label: 'Cashier · Vengikkal', initials: 'VK', description: 'Daily sales, collections and cash reconciliation.' },
  gandhi: { name: 'Gandhi Nagar cashier', role: 'cashier', outlet: 'Gandhi Nagar', label: 'Cashier · Gandhi Nagar', initials: 'GN', description: 'Daily sales, collections and cash reconciliation.' },
};
export const money = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: Number.isInteger(Number(n || 0)) ? 0 : 2, maximumFractionDigits: 2 }).format(n || 0);
const sum = (rows, key) => rows.reduce((n, r) => n + Number(r[key] || 0), 0);
const round = n => Math.round((n + Number.EPSILON) * 100) / 100;
export function seed() {
  const sales = [];
  for (let day = 1; day <= 11; day++) for (let outlet = 0; outlet < 2; outlet++) {
    const sale = 71000 + ((day * 719 + outlet * 7131) % 28000);
    const cash = Math.round(sale * (outlet ? .39 : .43));
    const upi = Math.round(sale * .45), card = Math.round(sale * .04), platforms = sale - cash - upi - card;
    sales.push({ id: `sale-${day}-${outlet}`, date: `2025-06-${String(day).padStart(2, '0')}`, outlet: OUTLETS[outlet], sales: sale, cash, upi, card, platforms, due: 0, complimentary: 0, advance: 1500, refund: 0, opening: 5000, banked: cash - 4000, counted: day === 11 && outlet === 0 ? 11250 : 10500, status: day === 11 ? 'Submitted' : 'Reviewed', by: `${OUTLETS[outlet]} cashier` });
  }
  return {
    version: 1, sales,
    vendors: [{ id: 'v1', name: 'Harvest Ingredients', opening: 145000, outlet: 'Central kitchen' }, { id: 'v2', name: 'Dairy Collective', opening: 65000, outlet: 'Central kitchen' }, { id: 'v3', name: 'Paper & Pack', opening: 32000, outlet: 'Vengikkal' }, { id: 'v4', name: 'Fresh Market', opening: 18000, outlet: 'Gandhi Nagar' }],
    purchases: [
      { id: 'p1', vendor: 'v1', invoice: 'HI-601', date: '2025-06-03', dueDate: '2025-06-10', outlet: 'Central kitchen', category: 'Ingredients', description: 'Flour, sugar and baking chocolate', amount: 186000, reviewed: true, by: 'Purchase team' },
      { id: 'p2', vendor: 'v2', invoice: 'DC-184', date: '2025-06-07', dueDate: '2025-06-14', outlet: 'Central kitchen', category: 'Ingredients', description: 'Cream, butter and milk', amount: 94000, reviewed: true, by: 'Purchase team' },
      { id: 'p3', vendor: 'v3', invoice: 'PP-219', date: '2025-06-09', dueDate: '2025-06-16', outlet: 'Vengikkal', category: 'Packaging', description: 'Cake boxes and boards', amount: 42000, reviewed: false, by: 'Purchase team' },
      { id: 'p4', vendor: 'v4', invoice: 'FM-082', date: '2025-06-10', dueDate: '2025-06-12', outlet: 'Gandhi Nagar', category: 'Ingredients', description: 'Fruit and fresh supplies', amount: 18000, reviewed: true, by: 'Purchase team' },
    ],
    payments: [{ id: 'pay1', vendor: 'v1', date: '2025-06-05', outlet: 'Central kitchen', amount: 120000, mode: 'Bank', reference: 'Sample transfer 01', by: 'Finance team' }, { id: 'pay2', vendor: 'v2', date: '2025-06-08', outlet: 'Central kitchen', amount: 70000, mode: 'Bank', reference: 'Sample transfer 02', by: 'Finance team' }],
    expenses: [{ id: 'e1', date: '2025-06-02', outlet: 'Vengikkal', category: 'Rent', description: 'June shop rent', amount: 85000, mode: 'Bank', by: 'Finance team' }, { id: 'e2', date: '2025-06-02', outlet: 'Gandhi Nagar', category: 'Rent', description: 'June shop rent', amount: 75000, mode: 'Bank', by: 'Finance team' }, { id: 'e3', date: '2025-06-06', outlet: 'Central kitchen', category: 'Electricity', description: 'Electricity bill', amount: 38000, mode: 'Bank', by: 'Finance team' }, { id: 'e4', date: '2025-06-09', outlet: 'Central kitchen', category: 'Interest', description: 'Monthly interest', amount: 12000, mode: 'Bank', by: 'Finance team' }, { id: 'e5', date: '2025-06-10', outlet: 'Central kitchen', category: 'Loan principal', description: 'Loan principal repayment', amount: 40000, mode: 'Bank', by: 'Finance team' }, { id: 'e6', date: '2025-06-08', outlet: 'Gandhi Nagar', category: 'Other expenses', description: 'Shop maintenance', amount: 8200, mode: 'Bank', by: 'Finance team' }],
    payroll: [{ id: 's1', name: 'Employee A', department: 'Production', outlet: 'Central kitchen', date: '2025-06-01', due: 32000 }, { id: 's2', name: 'Employee B', department: 'Icing', outlet: 'Central kitchen', date: '2025-06-01', due: 38000 }, { id: 's3', name: 'Employee C', department: 'Counter', outlet: 'Vengikkal', date: '2025-06-01', due: 21000 }, { id: 's4', name: 'Employee D', department: 'Counter', outlet: 'Gandhi Nagar', date: '2025-06-01', due: 21000 }],
    salaryPayments: [{ id: 'sp1', employee: 's1', date: '2025-06-07', amount: 18000, mode: 'Bank', by: 'Finance team' }, { id: 'sp2', employee: 's3', date: '2025-06-08', amount: 10000, mode: 'Bank', by: 'Finance team' }],
    budgets: { Ingredients: 650000, Packaging: 65000, Rent: 160000, Electricity: 90000, Salaries: 180000, Interest: 15000, 'Other expenses': 30000 },
    activity: [{ date: '2025-06-11', by: 'Vengikkal cashier', action: 'Submitted daily collection', detail: 'Vengikkal · cash difference needs review' }, { date: '2025-06-09', by: 'Purchase team', action: 'Recorded supplier bill', detail: 'PP-219 · owner review requested' }],
  };
}
export const navigation = role => role === 'owner' ? ['overview', 'sales', 'purchases', 'expenses', 'payroll', 'budgets', 'activity'] : role === 'finance' ? ['overview', 'sales', 'purchases', 'expenses', 'payroll', 'budgets', 'activity'] : role === 'purchase' ? ['purchases', 'activity'] : ['sales', 'expenses', 'activity'];
export function filtered(rows, filters = {}) {
  return rows.filter(r => (!filters.outlet || filters.outlet === 'all' || r.outlet === filters.outlet) && (!filters.from || r.date >= filters.from) && (!filters.to || r.date <= filters.to));
}
export function cashPosition(state, row) {
  const petty = sum(state.expenses.filter(e => e.date === row.date && e.outlet === row.outlet && e.mode === 'Cash' && !e.drawerUnassigned), 'amount');
  const expected = round(row.opening + row.cash + row.advance - row.refund - row.banked - petty);
  return { petty, expected, difference: row.collectionFormat==='simple-v1' && !row.drawerCounted ? null : round(row.counted - expected) };
}
export function supplierBalance(state, vendor, cutoff = '9999', outlet = 'all') {
  const matches = r => r.vendor === vendor.id && r.date <= cutoff && (outlet === 'all' || r.outlet === outlet);
  const opening = (outlet === 'all' || vendor.outlet === outlet) && (!vendor.openingDate || vendor.openingDate <= cutoff) ? vendor.opening : 0;
  const adjustments = balanceAdjustments(state, 'vendor', vendor.id, cutoff).filter(row => outlet === 'all' || row.outlet === outlet);
  return round(opening + sum(state.purchases.filter(matches), 'amount') - sum(state.payments.filter(matches), 'amount') + sum(adjustments, 'delta'));
}
export function summary(state, filters) {
  const sales = filtered(state.sales, filters), purchases = filtered(state.purchases, filters), expenses = filtered(state.expenses, filters);
  const payroll = filtered(state.payroll, filters), employeeIds = new Set(state.payroll.filter(p => filters.outlet === 'all' || p.outlet === filters.outlet).map(p => p.id));
  const salaries = state.salaryPayments.filter(p => (state.live || employeeIds.has(p.employee)) && (!filters.from || p.date >= filters.from) && (!filters.to || p.date <= filters.to));
  const categories = Object.fromEntries(Object.keys(state.budgets).map(c => [c, 0]));
  for (const p of purchases) categories[p.category] = (categories[p.category] || 0) + p.amount;
  for (const e of expenses) if (e.category !== 'Loan principal') categories[e.category] = (categories[e.category] || 0) + e.amount;
  categories.Salaries = sum(payroll, 'due');
  const spend = Object.values(categories).reduce((a, b) => a + b, 0);
  const outstanding = state.vendors.reduce((n, v) => n + supplierBalance(state, v, filters.to, filters.outlet), 0);
  const salaryOutstanding = state.live ? sum(salaryAccounts(state,filters.to),'pending') : state.payroll.filter(p => p.date <= filters.to && employeeIds.has(p.id)).reduce((n, p) => n + salaryRemaining(state,p,filters.to), 0);
  return { sales: sum(sales, 'sales'), spend, purchases: sum(purchases, 'amount'), cash: sum(sales, 'cash'), digital: sum(sales, 'upi') + sum(sales, 'card'), platforms: sum(sales, 'platforms'), advances: sum(sales, 'advance'), outstanding: round(outstanding), salaryOutstanding: round(salaryOutstanding), salaryPaid: sum(salaries, 'amount'), outflow: sum(filtered(state.payments, filters), 'amount') + sum(expenses, 'amount') + sum(salaries, 'amount'), categories };
}
function fail(message) { throw new Error(message); }
function positive(value, label, allowZero = false) {
  const n = Number(value);
  if (!Number.isFinite(n) || (allowZero ? n < 0 : n <= 0) || n > 100000000) fail(`Enter a valid ${label}.`);
  return round(n);
}
// These checks keep the demo internally consistent; this is NOT server authentication.
export function addRecord(state, person, kind, input) {
  const rights = { sale: ['cashier'], purchase: ['purchase'], payment: ['finance', 'purchase'], expense: ['finance', 'cashier'], salary: ['finance'], salaryPayment: ['finance'], budget: ['finance'] };
  if (!rights[kind]?.includes(person.role)) fail('This task belongs to another team.');
  const row = { ...input, id: `${kind}-${globalThis.crypto.randomUUID()}`, by: person.name };
  if (kind !== 'budget') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date || '') || Number.isNaN(Date.parse(row.date)) || new Date(`${row.date}T12:00:00Z`).toISOString().slice(0, 10) !== row.date) fail('Choose a valid date.');
    if (!state.live && (row.date < '2025-06-01' || row.date > '2025-06-30')) fail('This preview accepts June 2025 records.');
    if (state.live && state.startDate && row.date < state.startDate) fail(`Entries start on ${state.startDate}.`);
    if (state.live && kind !== 'salary' && row.date > new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())) fail('Actual transactions cannot be entered for a future date.');
  }
  if (person.role === 'cashier') row.outlet = person.outlet;
  if (['payment', 'expense', 'salaryPayment'].includes(kind) && !(kind === 'expense' && person.role === 'cashier') && !['Bank', 'UPI', 'Cash'].includes(row.mode)) fail('Choose a payment mode.');
  if ((['sale', 'purchase', 'payment', 'expense'].includes(kind) || kind === 'salary' && !state.live) && !OUTLETS.includes(row.outlet)) fail('Choose an outlet.');
  const vendor = ['purchase','payment'].includes(kind) ? state.vendors.find(v => v.id === row.vendor) : null;
  const paidOnPurchase = state.live && kind === 'purchase' && vendor?.payOnPurchase === true;
  if (state.live && ['purchase','payment'].includes(kind)) {
    if (!vendor || !vendorOpeningConfirmed(state, vendor, row.date)) fail('Confirm the supplier opening balance in the supplier master first.');
    if (row.date < vendor.openingDate) fail('Entry date cannot be earlier than the supplier opening balance date.');
    if (kind === 'purchase') {
      if (paidOnPurchase) row.dueDate = row.date;
      else {
        if (vendor.creditDays === null || vendor.creditDays === undefined || vendor.creditLimit === null || vendor.creditLimit === undefined) fail('Set this supplier’s credit period and acceptable credit limit first.');
        const due = new Date(`${row.date}T12:00:00Z`); due.setUTCDate(due.getUTCDate() + vendor.creditDays);
        row.dueDate = due.toISOString().slice(0,10);
      }
    }
  }
  if (kind === 'sale') {
    if(row.collectionFormat && row.collectionFormat!=='simple-v1')fail('Unknown collection format.');
    if(row.collectionFormat==='simple-v1')normalizeCollection(row);
    if (state.sales.some(s => s.date === row.date && s.outlet === row.outlet)) {
      if (!state.live) fail('A collection for this outlet and date already exists.');
      const conflict = new Error('A collection is already saved for this outlet and date. Close this form to review the saved entry.');
      conflict.status = 409;
      throw conflict;
    }
    for (const key of ['sales', 'cash', 'upi', 'card', 'platforms', 'due', 'complimentary', 'advance', 'refund', 'opening', 'banked', 'counted']) {
      if(row.collectionFormat==='simple-v1'&&['sales','cash','upi','card','due'].includes(key))continue;
      row[key] = positive(row[key] || 0, key, true);
    }
    row.status = 'Submitted'; state.sales.push(row);
  } else if (kind === 'purchase') {
    row.amount = positive(row.amount, 'bill amount');
    if (!state.vendors.some(v => v.id === row.vendor)) fail('Choose a supplier.');
    if (!row.description?.trim()) fail('Enter a purchase description.');
    row.invoice=String(row.invoice||'').trim();
    if(!state.live&&!row.invoice)fail('Enter a bill number and description.');
    if (!['Ingredients', 'Packaging'].includes(row.category)) fail('Choose a purchase category.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.dueDate || '') || row.dueDate < row.date || Number.isNaN(Date.parse(row.dueDate)) || new Date(`${row.dueDate}T12:00:00Z`).toISOString().slice(0, 10) !== row.dueDate) fail('Choose a valid due date on or after the bill date.');
    if (row.invoice && state.purchases.some(p => p.vendor === row.vendor && String(p.invoice||'').toLowerCase().trim() === row.invoice.toLowerCase().trim())) fail('That supplier bill is already recorded.');
    if (paidOnPurchase && !['Bank', 'UPI', 'Cash'].includes(row.mode)) fail('Choose the payment mode: this supplier is paid at once. Refresh the purchase form if the field is missing.');
    row.reviewed = false; state.purchases.push(row);
    if (paidOnPurchase) {
      state.payments.push({ id:`${row.id}-payment`, purchaseId:row.id, vendor:row.vendor, date:row.date,
        outlet:row.outlet, amount:row.amount, mode:row.mode, by:person.name,
        reference:`Automatic payment · ${row.id}`, automatic:true });
    }
  } else if (kind === 'payment') {
    if (!vendor) fail('Choose a supplier.');
    if (!row.reference?.trim()) fail('Enter the payment reference.');
    row.amount = positive(row.amount, 'payment amount');
    if (state.live && state.payments.some(p => p.vendor === row.vendor && String(p.reference || '').toLowerCase().trim() === row.reference.toLowerCase().trim())) fail('That supplier payment reference already exists.');
    const balance = supplierBalance(state, vendor, row.date, state.live ? 'all' : row.outlet);
    if ((!state.live || balance > 0) && state.purchases.some(p => p.vendor === row.vendor && !p.reviewed && p.date <= row.date &&
      (!state.live || round(sum(state.payments.filter(payment => payment.purchaseId === p.id && payment.date <= row.date), 'amount')) < p.amount))) {
      fail('The owner must review this supplier’s pending bills before payment.');
    }
    if (!state.live && row.amount > balance) fail('Payment exceeds the supplier balance for this outlet and date.');
    state.payments.push(row);
  } else if (kind === 'expense') {
    row.amount = positive(row.amount, 'expense amount');
    if (!['Rent', 'Electricity', 'Interest', 'Other expenses', 'Loan principal'].includes(row.category)) fail('Choose an expense category.');
    if (!row.description?.trim()) fail('Enter what this expense was for.');
    if (person.role === 'cashier') {
      row.mode = 'Cash';
      if (row.category !== 'Other expenses') fail('Cashiers record petty cash expenses only.');
      if (state.sales.some(s => s.date === row.date && s.outlet === row.outlet && s.status === 'Reviewed')) fail('This day has been reviewed. Ask finance to check it.');
    }
    state.expenses.push(row);
    // A new cash expense changes the submitted drawer reconciliation; it needs review again.
    if (row.mode === 'Cash') for (const s of state.sales) if (s.outlet === row.outlet && s.date === row.date) s.status = 'Submitted';
  } else if (kind === 'salary') {
    row.due = positive(row.due, 'salary due', !!state.live);
    if (state.live) {
      const employee = state.employees.find(e => e.id === row.employeeId);
      if (!employee) fail('Choose an employee from the master.');
      row.name = employee.name; row.department = employee.department; delete row.outlet;
      row.date = `${row.date.slice(0,7)}-01`;
      if (state.payroll.some(p => p.employeeId === row.employeeId && p.date === row.date)) fail('Salary is already recorded for this employee and month.');
    } else {
      if (!row.name?.trim() || !row.department?.trim()) fail('Enter the employee and department.');
      if (state.payroll.some(p => p.name.trim().toLowerCase() === row.name.trim().toLowerCase())) fail('That employee already has a June salary record.');
      row.date = '2025-06-01';
    }
    state.payroll.push(row);
  } else if (kind === 'salaryPayment') {
    const employee = state.payroll.find(p => p.id === row.employee);
    const master = state.live && state.employees.find(e=>e.id===row.employeeId);
    if(state.live && row.employeeId && !master)fail('Choose an employee from the master.');
    if(master){row.amount=positive(row.amount,'salary payment');row.name=master.name;delete row.employee;state.salaryPayments.push(row);}
    else {
    if (!employee) fail('Choose an employee.');
    if (state.live && row.date < employee.date) fail('Payment date cannot be before the salary month.');
    row.amount = positive(row.amount, 'salary payment');
    if (!state.live && row.amount > salaryRemaining(state, employee, row.date)) fail('Payment exceeds the remaining salary balance.');
    if(state.live)row.employeeId=employee.employeeId;
    state.salaryPayments.push(row);
    }
  } else {
    if (!(row.category in state.budgets)) fail('Choose a budget category.');
    state.budgets[row.category] = positive(row.amount, 'budget', true);
  }
  state.activity.unshift({ date: row.date || '2025-06-11', by: person.name, action: { sale: 'Submitted daily collection', purchase: 'Recorded supplier bill', payment: 'Paid supplier', expense: 'Recorded expense', salary: 'Recorded salary due', salaryPayment: 'Paid salary', budget: 'Updated monthly budget' }[kind], detail: row.invoice || row.description || row.name || row.category || row.outlet || 'June salary payment' });
  return row;
}
export function reviewRecord(state, person, kind, id) {
  if (person.role !== 'owner') fail('Only the owner reviews records in this preview.');
  const row = (kind === 'purchase' ? state.purchases : state.sales).find(r => r.id === id);
  if (!row) fail('Record not found.');
  if (kind === 'purchase') row.reviewed = true; else row.status = 'Reviewed';
  state.activity.unshift({ date: row.date, by: person.name, action: kind === 'purchase' ? 'Reviewed supplier bill' : 'Reviewed daily collection', detail: row.invoice || `${row.outlet} · ${row.date}` });
}
