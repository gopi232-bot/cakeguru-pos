import XLSX from 'xlsx';
import { createHash } from 'node:crypto';

const normal = value =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
const codeOf = value => (typeof value === 'number' ? String(value) : String(value ?? '').trim());
const fail = message => {
  throw new Error(message);
};
const round = value => Math.round((value + Number.EPSILON) * 100) / 100;
const totalPaid = (state, id) => round(state.salaryPayments.filter(p => p.employee === id).reduce((sum, p) => sum + p.amount, 0));
function parseAmount(value) {
  if (typeof value === 'string') {
    value = value.trim().replace(/[₹,\s]/g, '');
    if (!/^\d+(?:\.\d+)?$/.test(value)) return null;
  }
  if (value === '' || value === null || value === undefined || !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 100000000) return null;
  return round(Number(value));
}
export function previewSalaryUpload(state, person, input) {
  if (person.role !== 'finance') fail('Only finance can upload salary dues.');
  const { month, filename, file } = input;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '') || (state.startDate && `${month}-01` < state.startDate))
    fail(`Choose a salary month on or after ${(state.startDate || '').slice(0, 7)}.`);
  if (typeof filename !== 'string' || filename.length > 180 || !/\.(xlsx|xls|csv)$/i.test(filename)) fail('Choose an Excel .xlsx, .xls or CSV file.');
  if (typeof file !== 'string' || file.length > 5600000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(file)) fail('Upload a file no larger than 4 MB.');
  const filenameMonth = filename.match(/(?:salary|register|payroll).*?(20\d{2})[-_](0[1-9]|1[0-2])/i);
  if (filenameMonth && `${filenameMonth[1]}-${filenameMonth[2]}` !== month)
    fail(`The filename indicates ${filenameMonth[1]}-${filenameMonth[2]}; select that salary month or upload the correct file.`);
  const bytes = Buffer.from(file, 'base64');
  if (!bytes.length || bytes.length > 4 * 1024 * 1024) fail('Upload a file no larger than 4 MB.');
  let book;
  try {
    book = XLSX.read(bytes, { type: 'buffer', cellFormula: true, cellDates: false, sheetRows: 2002, bookVBA: false, cellNF: false, cellStyles: false });
  } catch {
    fail('The file could not be read. Save it as an Excel workbook and try again.');
  }
  const sheet = book.Sheets[book.SheetNames[0]];
  if (!sheet?.['!ref']) fail('The first worksheet is empty.');
  const range = XLSX.utils.decode_range(sheet['!ref']);
  if (range.e.c > 40 || range.e.r > 2000 || (sheet['!fullref'] && XLSX.utils.decode_range(sheet['!fullref']).e.r > 2000))
    fail('Use at most 2,000 employee rows and 40 columns.');
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '', blankrows: true });
  const headers = (rows[0] || []).map(normal);
  const at = names => headers.findIndex(h => names.includes(h));
  const columns = {
    code: at(['empid', 'employeeid', 'employeecode', 'code']),
    name: at(['name', 'employeename']),
    due: at(['salarydue', 'netsalarydue', 'netpay', 'netpayable', 'salarypayable']),
    month: at(['month', 'salarymonth']),
  };
  if (columns.code < 0 || columns.due < 0) fail('The first row needs Employee code (or Emp ID) and Salary due (or Net Pay) columns.');
  const seen = new Set(),
    result = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i],
      rawCode = row[columns.code];
    if (!row.some(v => v !== '' && v !== null && v !== undefined)) continue;
    if (
      ['total', 'grandtotal'].includes(normal(rawCode)) ||
      (rawCode === '' && (columns.name < 0 || ['', 'total', 'grandtotal'].includes(normal(row[columns.name]))))
    )
      continue;
    const code = codeOf(rawCode),
      employee = state.employees.find(e => e.code.toLowerCase() === code.toLowerCase()),
      errors = [];
    if (!code) errors.push('Employee code is required');
    if (!employee) errors.push('Employee code is not in the employee master');
    if (seen.has(code.toLowerCase())) errors.push('Duplicate employee code in this file');
    seen.add(code.toLowerCase());
    const amountCell = sheet[XLSX.utils.encode_cell({ r: i, c: columns.due })];
    const due = parseAmount(row[columns.due]);
    if (due === null || amountCell?.t === 'e' || (amountCell?.f && amountCell.v == null))
      errors.push('Enter a non-negative calculated salary due; recalculate and save Excel formulas first');
    if (columns.name >= 0 && employee && normal(row[columns.name]) && normal(row[columns.name]) !== normal(employee.name))
      errors.push('Employee name does not match this code');
    if (columns.month >= 0 && row[columns.month] !== '' && String(row[columns.month]).trim() !== month)
      errors.push('Salary month does not match selected month (use YYYY-MM)');
    const existing = employee && state.payroll.find(p => p.employeeId === employee.id && p.date === `${month}-01`),
      paid = existing ? totalPaid(state, existing.id) : 0;
    result.push({
      row: i + 1,
      code,
      name: employee?.name || String(row[columns.name] || ''),
      employeeId: employee?.id || '',
      due,
      paid,
      previous: existing?.due ?? null,
      action: existing ? (existing.due === due ? 'Unchanged' : 'Update') : 'Add',
      errors,
    });
  }
  if (!result.length) fail('No employee salary rows were found.');
  return {
    month,
    filename,
    hash: createHash('sha256').update(bytes).digest('hex'),
    rows: result,
    errors: result.reduce((n, r) => n + r.errors.length, 0),
    total: round(result.reduce((n, r) => n + (r.due || 0), 0)),
    count: result.length,
  };
}
export function commitSalaryUpload(state, person, input) {
  const preview = previewSalaryUpload(state, person, input);
  if (preview.errors) fail('Fix all preview errors before confirming. Nothing was saved.');
  const changes = [];
  for (const row of preview.rows) {
    const employee = state.employees.find(e => e.id === row.employeeId);
    let salary = state.payroll.find(p => p.employeeId === employee.id && p.date === `${preview.month}-01`);
    if (row.action !== 'Unchanged') {
      changes.push({ code: row.code, previous: row.previous, due: row.due });
      if (salary) Object.assign(salary, { due: row.due, by: person.name });
      else {
        salary = {
          id: `salary-${globalThis.crypto.randomUUID()}`,
          employeeId: employee.id,
          name: employee.name,
          department: employee.department,
          date: `${preview.month}-01`,
          due: row.due,
          by: person.name,
        };
        state.payroll.push(salary);
      }
      salary.sourceFile = preview.filename;
      salary.sourceHash = preview.hash;
    }
  }
  if (changes.length) {
    const imported = {
      id: globalThis.crypto.randomUUID(),
      at: new Date().toISOString(),
      month: preview.month,
      filename: preview.filename,
      hash: preview.hash,
      by: person.name,
      count: preview.count,
      changes,
    };
    (state.salaryImports ??= []).unshift(imported);
    state.activity.unshift({
      date: `${preview.month}-01`,
      by: person.name,
      action: 'Uploaded calculated salary dues',
      detail: `${preview.filename} · ${changes.length} employee records added / updated; no payments recorded`,
    });
  }
  return preview;
}
export function salaryTemplate(state, month) {
  const rows = [
    ['Employee code', 'Name', 'Salary due', 'Month'],
    ...state.employees.map(e => [e.code, e.name, state.payroll.find(p => p.employeeId === e.id && p.date === `${month}-01`)?.due ?? 0, month]),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet['!cols'] = [{ wch: 18 }, { wch: 28 }, { wch: 18 }, { wch: 14 }];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Salary dues');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}
