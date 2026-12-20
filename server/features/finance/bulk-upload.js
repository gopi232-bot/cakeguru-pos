import XLSX from 'xlsx';
import { createHash } from 'node:crypto';
import { addRecord } from '../../../public/finance-prototype-model.js';
import { monthlyRecord } from '../../../public/finance-monthly-model.js';
import { assertOpenTransactionDate } from '../../../public/finance-balance-adjustments.js';
import { activeCommitmentPlan } from '../../../public/finance-commitments-model.js';

export const BULK_TYPES = { purchase: ['purchase'], payment: ['finance', 'purchase'], salaryPayment: ['finance'], expenseBill: ['finance'] };
export const BULK_HEADERS = [
  'Source',
  'Date',
  'Vendor',
  'Employee code',
  'Amount',
  'Mode',
  'Reference',
  'Invoice',
  'Category',
  'Budget item',
  'Description',
  'Location',
  'Paid now',
  'Due date',
];
const text = v => String(v ?? '').trim();
const normal = v => text(v).toLowerCase().replace(/\s+/g, ' ');
const round = v => Math.round(v * 100) / 100;
const fail = message => {
  throw new Error(message);
};
function amount(value, label, zero = false) {
  const raw = text(value).replace(/[,₹]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(raw) || !Number.isFinite(Number(raw)) || Number(raw) > 100000000 || (!zero && Number(raw) <= 0))
    fail(`Enter a valid ${label}${zero ? ' (zero allowed)' : ''}.`);
  return Number(raw);
}
function date(value) {
  const raw = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !Number.isFinite(Date.parse(raw)) || new Date(raw + 'T12:00:00Z').toISOString().slice(0, 10) !== raw)
    fail('Use a valid date as YYYY-MM-DD.');
  return raw;
}
export function applyBulkRecord(state, person, kind, input) {
  if (!BULK_TYPES[kind]?.includes(person.role)) fail('This entry type belongs to another department.');
  assertOpenTransactionDate(state, input.date, ['purchase', 'payment'].includes(kind) ? 'vendor' : kind === 'salaryPayment' ? 'salary' : undefined);
  return kind === 'expenseBill' ? monthlyRecord(state, person, kind, input) : addRecord(state, person, kind, input);
}
function read(input) {
  if (!BULK_TYPES[input.kind]) fail('Choose an entry type.');
  if (!/\.(xlsx|csv)$/i.test(input.filename || '') || text(input.filename).length > 180) fail('Choose an .xlsx or CSV file.');
  if (typeof input.file !== 'string' || input.file.length > 2800000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.file)) fail('Choose a file up to 2 MB.');
  const bytes = Buffer.from(input.file, 'base64');
  if (!bytes.length || bytes.length > 2 * 1024 * 1024) fail('Choose a file up to 2 MB.');
  const book = XLSX.read(bytes, { type: 'buffer', raw: true, cellDates: false, sheetRows: 502, bookVBA: false });
  const sheet = book.Sheets[book.SheetNames[0]];
  if (!sheet?.['!ref']) fail('The first sheet is empty.');
  const range = XLSX.utils.decode_range(sheet['!fullref'] || sheet['!ref']);
  if (range.e.r > 500 || range.e.c > 20) fail('Use at most 500 data rows and 21 columns.');
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '', blankrows: true }),
    headers = rows.shift().map(normal);
  const required = [
    'Source',
    'Date',
    'Amount',
    ...(['purchase', 'payment'].includes(input.kind)
      ? ['Vendor', 'Location']
      : input.kind === 'salaryPayment'
        ? ['Employee code']
        : ['Budget item', 'Description']),
  ];
  for (const name of required) if (headers.filter(h => h === normal(name)).length !== 1) fail(`The first row needs one ${name} column. Download the format.`);
  return {
    hash: createHash('sha256').update(bytes).digest('hex'),
    rows: rows.flatMap((row, i) =>
      row.some(v => text(v)) ? [{ row: i + 2, values: Object.fromEntries(BULK_HEADERS.map(h => [h, row[headers.indexOf(normal(h))] ?? ''])) }] : [],
    ),
  };
}
function entry(state, kind, v) {
  const input = { date: date(v.Date), amount: amount(v.Amount, 'amount') };
  if (['purchase', 'payment'].includes(kind)) {
    const matches = state.vendors.filter(r => normal(r.name) === normal(v.Vendor));
    if (matches.length !== 1) fail('Vendor must match exactly one existing vendor. No vendor will be created.');
    input.vendor = matches[0].id;
    input.outlet = normal(v.Location) === 'central stores' ? 'Central kitchen' : text(v.Location);
  }
  if (kind === 'purchase') Object.assign(input, { invoice: text(v.Invoice), category: text(v.Category), description: text(v.Description), mode: text(v.Mode) });
  if (['payment', 'salaryPayment'].includes(kind)) Object.assign(input, { mode: text(v.Mode), reference: text(v.Reference) });
  if (kind === 'payment' && !input.reference) fail('A payment reference is required.');
  if (kind === 'salaryPayment') {
    const matches = state.employees.filter(e => normal(e.code) === normal(v['Employee code']));
    if (matches.length !== 1) fail('Employee code must match one existing employee.');
    Object.assign(input, { employeeId: matches[0].id, description: text(v.Description) });
    if (!input.reference) fail('A source voucher reference is required.');
  }
  if (kind === 'expenseBill') {
    const plans = activeCommitmentPlan(state, input.date.slice(0, 7));
    const matches = (plans?.lines || []).filter(r => normal(r.name) === normal(v['Budget item']));
    if (matches.length !== 1) fail('Budget item must match exactly one existing active expense item.');
    Object.assign(input, {
      budgetLine: matches[0].id,
      category: text(v.Category),
      description: text(v.Description),
      paidNow: amount(v['Paid now'], 'paid-now amount', true),
      mode: text(v.Mode),
      dueDate: date(v['Due date']),
    });
  }
  return input;
}
function duplicate(state, kind, input, source) {
  if ((state.bulkUploads || []).some(batch => batch.rows.some(r => r.kind === kind && normal(r.source) === normal(source))))
    return 'This source reference was already imported.';
  const rows =
    kind === 'purchase' ? state.purchases : kind === 'payment' ? state.payments : kind === 'salaryPayment' ? state.salaryPayments : state.expenseDues || [];
  if (kind === 'purchase' && input.invoice && rows.some(r => r.vendor === input.vendor && normal(r.invoice) === normal(input.invoice)))
    return 'This vendor invoice is already recorded.';
  if (
    ['payment', 'salaryPayment'].includes(kind) &&
    input.reference &&
    rows.some(
      r =>
        (kind === 'payment'
          ? r.vendor === input.vendor
          : r.employeeId === input.employeeId || state.payroll.find(p => p.id === r.employee)?.employeeId === input.employeeId) &&
        normal(r.reference) === normal(input.reference),
    )
  )
    return 'This payment reference is already recorded.';
  const same = rows.filter(
    r =>
      r.date === input.date &&
      (kind === 'purchase' || kind === 'payment'
        ? r.vendor === input.vendor
        : kind === 'salaryPayment'
          ? r.employeeId === input.employeeId || state.payroll.find(p => p.id === r.employee)?.employeeId === input.employeeId
          : r.budgetLine === input.budgetLine),
  );
  if (same.some(r => round(Number(r.amount)) === input.amount)) return 'Possible duplicate: account, date and amount already recorded. Review manually.';
  if (kind === 'purchase' && same.length) return 'Existing purchases for this vendor/date need manual reconciliation.';
  return '';
}
export function previewBulkUpload(state, person, input) {
  if (!BULK_TYPES[input.kind]?.includes(person.role)) fail('This entry type belongs to another department.');
  const parsed = read(input);
  if (!parsed.rows.length) fail('The file has no data rows.');
  const trial = structuredClone(state),
    seen = new Set(),
    rows = [];
  for (const row of parsed.rows) {
    const source = text(row.values.Source),
      result = {
        row: row.row,
        source,
        date: text(row.values.Date),
        account: text(row.values.Vendor || row.values['Employee code'] || row.values['Budget item']),
        amount: 0,
        status: 'Blocked',
        reason: '',
      };
    try {
      if (!source || source.length > 200) fail('Enter a stable Source reference of up to 200 characters.');
      if (seen.has(normal(source))) fail('Repeated Source reference in this file.');
      seen.add(normal(source));
      const clean = entry(trial, input.kind, row.values);
      result.amount = clean.amount;
      const reason = duplicate(trial, input.kind, clean, source);
      if (reason) {
        result.status = 'Review / skip';
        result.reason = reason;
      } else {
        applyBulkRecord(trial, person, input.kind, clean);
        result.status = 'Ready';
        result.input = clean;
      }
    } catch (e) {
      result.reason = e.message;
    }
    rows.push(result);
  }
  return {
    hash: parsed.hash,
    filename: input.filename,
    kind: input.kind,
    rows,
    ready: rows.filter(r => r.status === 'Ready').length,
    skipped: rows.filter(r => r.status !== 'Ready').length,
    total: round(rows.filter(r => r.status === 'Ready').reduce((s, r) => s + r.amount, 0)),
  };
}
export function commitBulkUpload(state, person, input) {
  const preview = previewBulkUpload(state, person, input);
  if (!preview.ready) fail('No ready rows to import. Nothing was saved.');
  // Work on a copy; even a later-row failure cannot partially mutate the caller.
  const next = structuredClone(state),
    saved = [];
  for (const row of preview.rows.filter(r => r.status === 'Ready')) {
    applyBulkRecord(next, person, input.kind, row.input);
    saved.push({ row: row.row, source: row.source, kind: input.kind, date: row.date, account: row.account, amount: row.amount });
  }
  const receipt = {
    id: globalThis.crypto.randomUUID(),
    at: new Date().toISOString(),
    by: person.name,
    department: person.id,
    hash: preview.hash,
    filename: preview.filename,
    rows: saved,
    skipped: preview.rows.filter(r => r.status !== 'Ready').map(({ input, ...r }) => r),
  };
  (next.bulkUploads ||= []).unshift(receipt);
  next.activity.unshift({
    date: saved[0].date,
    by: person.name,
    action: 'Bulk upload',
    detail: `${input.filename} · ${saved.length} added · ${preview.skipped} skipped`,
  });
  Object.assign(state, next);
  return receipt;
}
