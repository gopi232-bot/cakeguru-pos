import { supplierBalance } from '../../../public/finance-prototype-model.js';
import { monthEnd, validDate } from '../../../public/finance-workspace-model.js';
import { expenseOutstanding, indiaToday } from '../../../public/finance-monthly-model.js';
import { OPENING_SECTIONS, openingComplete, salaryAccounts, salaryEmployeeKey } from '../../../public/finance-balance-adjustments.js';

function savedSections(opening) {
  if (!opening) return {};
  return opening.sections ?? Object.fromEntries(OPENING_SECTIONS.map(section => [section, { at: opening.at, reason: opening.reason }]));
}

export function monthOpeningPreview(state, month, today = indiaToday()) {
  const date = `${month}-01`;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '') || date <= state.startDate || date > today) {
    throw new Error('Choose a month after the application start month that has already begun.');
  }
  const previousMonth = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
  const closingDate = monthEnd(previousMonth);
  const existing = (state.monthOpenings || []).find(row => row.month === month && row.active !== false);
  const rows = state.vendors.map(vendor => ({
    kind: 'vendor',
    key: vendor.id,
    name: vendor.name,
    existing: supplierBalance(state, vendor, closingDate),
    outlet: vendor.outlet,
    dueDate: date,
    detail: 'Supplier balance. A negative amount is an advance.',
  }));
  for (const account of salaryAccounts(state, closingDate)) {
    const salaries = state.payroll
      .filter(row => row.date <= closingDate && salaryEmployeeKey(state, row) === account.key)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const savedRows =
      existing?.rows.filter(
        row => row.kind === 'salary' && (salaries.some(s => s.id === row.key) || (account.employeeId && row.employeeId === account.employeeId)),
      ) || [];
    if (salaries.length && salaries.every(s => s.openingSettlement) && !account.balance && !savedRows.some(r => r.amount || r.delta)) continue;
    rows.push({
      kind: 'salary',
      key: salaries[0]?.id || `opening-salary-${month}-${account.key}`,
      employeeId: account.employeeId,
      name: account.name,
      existing: account.balance,
      ...(savedRows.length ? { amount: savedRows.reduce((n, r) => n + r.amount, 0) } : {}),
      detail: 'Running employee balance. Negative = salary advance.',
    });
  }
  for (const row of rows) {
    const saved = existing?.rows.find(item => item.kind === row.kind && item.key === row.key);
    row.amount = row.amount ?? saved?.amount ?? row.existing;
    row.dueDate = saved?.dueDate || row.dueDate;
  }
  const cash = state.cashBalances.find(row => row.month === previousMonth && row.asOf === closingDate);
  return {
    month,
    date,
    closingDate,
    rows,
    openingCash: existing?.openingCash ?? cash?.actualCash ?? null,
    openingBank: existing?.openingBank ?? cash?.actualBank ?? null,
    closingCash: cash?.actualCash ?? null,
    closingBank: cash?.actualBank ?? null,
    sections: savedSections(existing),
    confirmed: openingComplete(existing),
  };
}

function money(value, negative = false) {
  if (
    value === '' ||
    value === null ||
    !['number', 'string'].includes(typeof value) ||
    !Number.isFinite(Number(value)) ||
    Math.abs(Number(value)) > 100000000 ||
    (!negative && Number(value) < 0)
  ) {
    throw new Error('Enter a valid opening amount in every row.');
  }
  return Math.round(Number(value) * 100) / 100;
}

export function applyMonthOpening(state, person, input, today = indiaToday(), vendorKeys) {
  if (person.role !== 'owner') throw new Error('Only the Owner can confirm opening balances.');
  if (input.confirm !== true) throw new Error('Confirm the opening balances before saving.');
  if (input.section !== undefined && !OPENING_SECTIONS.includes(input.section)) throw new Error('Choose a valid opening section.');
  const selected = input.section === undefined ? OPENING_SECTIONS : [input.section];
  const preview = monthOpeningPreview(state, input.month, today);
  const at = new Date().toISOString();
  if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 500) throw new Error('Enter a confirmation note or reason.');
  const reason = input.reason.trim();
  const sections = { ...preview.sections };
  for (const section of selected) sections[section] = { at, reason };
  if (openingComplete({ sections }) && (state.cashierSubmissions || []).some(row => row.status === 'Pending' && row.date < preview.date)) {
    throw new Error('Finance must review pending cashier submissions before this month can open.');
  }
  if ((state.monthOpenings || []).some(row => row.active !== false && row.month > input.month)) {
    throw new Error('A later month has already been opened. Adjust the latest opening month.');
  }
  if ((state.monthOpenings || []).some(row => row.active !== false && row.month < input.month && !openingComplete(row))) {
    throw new Error('Finish the earlier month’s opening sections before opening a later month.');
  }
  const inScope = row => selected.includes(row.kind) && (!vendorKeys || (row.kind === 'vendor' && vendorKeys.has(row.key)));
  const sources = preview.rows.filter(inScope);
  if (!Array.isArray(input.rows) || input.rows.length !== sources.length) throw new Error('Refresh the opening balances before confirming.');
  const keyed = new Map(input.rows.map(row => [`${row.kind}/${row.key}`, row]));
  if (keyed.size !== sources.length) throw new Error('Opening rows must not be repeated.');
  const rows = sources.map(source => {
    const submitted = keyed.get(`${source.kind}/${source.key}`);
    if (!submitted) throw new Error('The opening rows have changed. Refresh before confirming.');
    let amount;
    try {
      amount = money(submitted.amount, ['vendor', 'salary'].includes(source.kind));
    } catch {
      throw new Error(`Enter a valid opening balance for ${source.name}.`);
    }
    const delta = Math.round((amount - source.existing) * 100) / 100;
    const dueDate = submitted.dueDate ?? source.dueDate;
    if (source.kind === 'vendor' && delta > 0 && (!validDate(dueDate) || dueDate < preview.date)) {
      throw new Error(`Choose a due date for the added balance for ${source.name}.`);
    }
    return { ...source, amount, delta, dueDate };
  });
  const previous = (state.monthOpenings || []).find(row => row.month === input.month && row.active !== false);
  rows.push(...(previous?.rows.filter(row => !inScope(row)) || []));
  const next = structuredClone(state);
  for (const row of next.monthOpenings || []) if (row.month === input.month) row.active = false;
  const opening = {
    id: crypto.randomUUID(),
    month: input.month,
    date: preview.date,
    closingDate: preview.closingDate,
    rows,
    sections,
    openingCash: selected.includes('cash') ? money(input.openingCash) : (previous?.openingCash ?? null),
    openingBank: selected.includes('cash') ? money(input.openingBank) : (previous?.openingBank ?? null),
    reason,
    at,
    by: person.name,
    active: true,
  };
  (next.monthOpenings ??= []).push(opening);
  for (const row of rows.filter(row => row.kind === 'salary' && row.employeeId && row.amount !== 0)) {
    if (!next.payroll.some(salary => salary.id === row.key))
      next.payroll.push({ id: row.key, employeeId: row.employeeId, name: row.name, due: 0, date: preview.closingDate, openingBalance: true, by: person.name });
  }
  if (expenseOutstanding(next, today).some(row => row.remaining < 0 && rows.some(item => item.kind === 'expense' && item.key === row.id))) {
    throw new Error('An expense opening is below payments already made in this month.');
  }
  if (selected.includes('cash')) {
    const cash = next.cashBalances.find(row => row.month === input.month);
    if (cash) Object.assign(cash, { openingCash: opening.openingCash, openingBank: opening.openingBank });
    else
      next.cashBalances.push({
        month: input.month,
        openingCash: opening.openingCash,
        openingBank: opening.openingBank,
        actualCash: null,
        actualBank: null,
        asOf: preview.date,
        by: person.name,
      });
  }
  next.activity.unshift({
    date: preview.date,
    by: person.name,
    action: 'Confirmed month opening balances',
    detail: `${input.month} · ${selected.join(', ')} · ${opening.reason}`,
  });
  Object.assign(state, next);
  return opening;
}
