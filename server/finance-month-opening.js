import { supplierBalance } from '../public/finance-prototype-model.js';
import { monthEnd, validDate } from '../public/finance-workspace-model.js';
import { expenseOutstanding, indiaToday } from '../public/finance-monthly-model.js';
import { salaryRemaining } from '../public/finance-balance-adjustments.js';

export function monthOpeningPreview(state, month, today = indiaToday()) {
  const date = `${month}-01`;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '') || date <= state.startDate || date > today) {
    throw new Error('Choose a month after the application start month that has already begun.');
  }
  const previousMonth = new Date(Date.UTC(Number(month.slice(0,4)), Number(month.slice(5,7))-2, 1)).toISOString().slice(0,7);
  const closingDate = monthEnd(previousMonth);
  const existing = (state.monthOpenings || []).find(row => row.month === month && row.active !== false);
  const rows = state.vendors.map(vendor => ({ kind:'vendor', key:vendor.id, name:vendor.name,
    existing:supplierBalance(state, vendor, closingDate), outlet:vendor.outlet,
    dueDate:date, detail:'Supplier balance. A negative amount is an advance.' }));
  const salaries = state.payroll.filter(row => row.date <= closingDate);
  for (const salary of salaries) rows.push({ kind:'salary', key:salary.id, name:salary.name || salary.employeeCode || 'Historical employee',
    existing:Math.max(0, salaryRemaining(state, salary, closingDate)), detail:`Salary month ${salary.date.slice(0,7)}` });
  for (const employee of state.employees.filter(employee => !salaries.some(row => row.employeeId === employee.id))) {
    rows.push({ kind:'salary', key:`opening-salary-${month}-${employee.id}`, employeeId:employee.id, name:employee.name,
      existing:0, detail:'Employee with no earlier salary due recorded' });
  }
  for (const expense of expenseOutstanding(state, closingDate)) rows.push({ kind:'expense', key:expense.id,
    name:expense.description, existing:Math.max(0, expense.remaining), detail:`${expense.category} · ${expense.date}` });
  for (const row of rows) {
    const saved = existing?.rows.find(item => item.kind === row.kind && item.key === row.key);
    row.amount = saved?.amount ?? row.existing;
    row.dueDate = saved?.dueDate || row.dueDate;
  }
  const cash = state.cashBalances.find(row => row.month === previousMonth && row.asOf === closingDate);
  return { month, date, closingDate, rows, openingCash:existing?.openingCash ?? cash?.actualCash ?? null,
    openingBank:existing?.openingBank ?? cash?.actualBank ?? null, closingCash:cash?.actualCash ?? null,
    closingBank:cash?.actualBank ?? null, reason:existing?.reason || '', confirmed:existing?.at || null };
}

function money(value, negative = false) {
  if (value === '' || value === null || !['number','string'].includes(typeof value)
    || !Number.isFinite(Number(value)) || Math.abs(Number(value)) > 100000000 || !negative && Number(value) < 0) {
    throw new Error('Enter a valid opening amount in every row.');
  }
  return Math.round(Number(value) * 100) / 100;
}

export function applyMonthOpening(state, person, input, today = indiaToday()) {
  if (person.role !== 'owner') throw new Error('Only the Owner can confirm opening balances.');
  if (input.confirm !== true) throw new Error('Confirm the opening balances before saving.');
  const preview = monthOpeningPreview(state, input.month, today);
  if ((state.monthOpenings || []).some(row => row.active !== false && row.month > input.month)) {
    throw new Error('A later month has already been opened. Adjust the latest opening month.');
  }
  if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 500) throw new Error('Enter a confirmation note or reason.');
  if (!Array.isArray(input.rows) || input.rows.length !== preview.rows.length) throw new Error('Refresh the opening balances before confirming.');
  const keyed = new Map(input.rows.map(row => [`${row.kind}/${row.key}`, row]));
  if (keyed.size !== preview.rows.length) throw new Error('Opening rows must not be repeated.');
  const rows = preview.rows.map(source => {
    const submitted = keyed.get(`${source.kind}/${source.key}`);
    if (!submitted) throw new Error('The opening rows have changed. Refresh before confirming.');
    const amount = money(submitted.amount, source.kind === 'vendor');
    const delta = Math.round((amount - source.existing) * 100) / 100;
    const dueDate = submitted.dueDate || source.dueDate;
    if (source.kind === 'vendor' && delta > 0 && (!validDate(dueDate) || dueDate < preview.date)) {
      throw new Error(`Choose a due date for the added balance for ${source.name}.`);
    }
    return { ...source, amount, delta, dueDate };
  });
  const next = structuredClone(state);
  for (const row of next.monthOpenings || []) if (row.month === input.month) row.active = false;
  const opening = { id:crypto.randomUUID(), month:input.month, date:preview.date, closingDate:preview.closingDate,
    rows, openingCash:money(input.openingCash), openingBank:money(input.openingBank),
    reason:input.reason.trim(), at:new Date().toISOString(), by:person.name, active:true };
  (next.monthOpenings ??= []).push(opening);
  for (const row of rows.filter(row => row.kind === 'salary' && row.employeeId && row.amount > 0)) {
    if (!next.payroll.some(salary => salary.id === row.key)) next.payroll.push({ id:row.key, employeeId:row.employeeId,
      name:row.name, due:0, date:preview.closingDate, openingBalance:true, by:person.name });
  }
  for (const row of rows.filter(row => row.kind === 'salary')) {
    const salary = next.payroll.find(item => item.id === row.key);
    if (salary && salaryRemaining(next, salary, today) < 0) throw new Error(`The opening for ${row.name} is below payments already made in this month.`);
  }
  if (expenseOutstanding(next, today).some(row => row.remaining < 0 && rows.some(item => item.kind === 'expense' && item.key === row.id))) {
    throw new Error('An expense opening is below payments already made in this month.');
  }
  const cash = next.cashBalances.find(row => row.month === input.month);
  if (cash) Object.assign(cash, { openingCash:opening.openingCash, openingBank:opening.openingBank });
  else next.cashBalances.push({ month:input.month, openingCash:opening.openingCash, openingBank:opening.openingBank,
    actualCash:null, actualBank:null, asOf:preview.date, by:person.name });
  next.activity.unshift({ date:preview.date, by:person.name, action:'Confirmed month opening balances', detail:`${input.month} · ${opening.reason}` });
  Object.assign(state, next);
  return opening;
}
