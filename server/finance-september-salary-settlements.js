import { addRecord } from '../public/finance-prototype-model.js';
import { validDate } from '../public/finance-workspace-model.js';

const salaryDate = '2026-09-01';
const batchId = 'october-2026-september-salary-settlements';
const by = 'Finance · Day book reconciliation';

export function applySeptemberSalarySettlements(db, rows) {
  if (!Array.isArray(rows) || rows.length !== 22 || new Set(rows.map(row => row.voucher)).size !== 22
    || rows.some(row => !/^\d+$/.test(row.voucher) || !/^\d+$/.test(row.code) || !row.name?.trim()
      || !validDate(row.date) || !row.date.startsWith('2026-10-') || !['Bank', 'Cash'].includes(row.mode)
      || !Number.isSafeInteger(row.amount) || row.amount <= 0)
    || rows.filter(row => row.date <= '2026-10-04').reduce((sum, row) => sum + row.amount, 0) !== 260443
    || rows.reduce((sum, row) => sum + row.amount, 0) !== 367249) {
    throw new Error('September salary settlement control totals differ.');
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const state = JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
    const prior = state.salaryImports?.find(row => row.id === batchId);
    if (prior) {
      db.exec('COMMIT');
      return { status: 'Already applied', count: prior.count, total: prior.total };
    }
    const salaries = new Map(state.payroll.map(row => [row.id, row]));
    for (const row of rows) {
      const employee = state.employees.find(item => item.code === row.code);
      if (state.salaryPayments.some(payment => payment.sourceVoucher === row.voucher
        || (payment.date === row.date && payment.amount === row.amount && payment.mode === row.mode
          && (salaries.get(payment.employee)?.employeeId === employee?.id || salaries.get(payment.employee)?.employeeCode === row.code)))) {
        throw new Error(`Possible duplicate salary payment for voucher ${row.voucher}.`);
      }
    }
    const totals = new Map();
    for (const row of rows) totals.set(row.code, (totals.get(row.code) || 0) + row.amount);
    const opening = new Map();
    for (const row of rows) {
      if (opening.has(row.code)) continue;
      const employee = state.employees.find(item => item.code === row.code);
      const existing = state.payroll.find(item => item.date === salaryDate && (item.employeeCode === row.code
        || employee && item.employeeId === employee.id));
      if (existing) {
        opening.set(row.code, existing);
        continue;
      }
      // Record only the portion of the opening liability supported by these settlements.
      const salary = { id: `${batchId}-${row.code}`, employeeId: employee?.id, employeeCode: row.code,
        name: employee?.name || row.name, department: employee?.department || row.department,
        date: salaryDate, due: totals.get(row.code), openingSettlement: true, by };
      state.payroll.push(salary);
      opening.set(row.code, salary);
    }
    for (const row of rows) {
      const payment = addRecord(state, { role: 'finance', name: by }, 'salaryPayment', {
        employee: opening.get(row.code).id, date: row.date, amount: row.amount, mode: row.mode,
      });
      Object.assign(payment, { sourceVoucher: row.voucher, sourceBatch: batchId });
    }
    const receipt = { id: batchId, kind: 'Opening salary settlements', count: rows.length, total: 367249 };
    (state.salaryImports ??= []).unshift(receipt);
    db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
    db.prepare('INSERT INTO finance_audit(at,department,action,detail) VALUES(?,?,?,?)')
      .run(new Date().toISOString(), 'owner', 'Imported October payments settling September payroll', JSON.stringify(receipt));
    db.exec('COMMIT');
    return { status: 'Applied', count: receipt.count, total: receipt.total };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function linkOctoberSalaryDues(db, expectedDues) {
  const id = `${batchId}-linked`;
  db.exec('BEGIN IMMEDIATE');
  try {
    const state = JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
    const prior = state.salaryImports?.find(row => row.id === id);
    if (prior) {
      db.exec('COMMIT');
      return { ...prior, status: 'Already applied' };
    }
    const batch = state.salaryPayments.filter(payment => payment.sourceBatch === batchId);
    if (batch.length !== 22) throw new Error('The 22 imported salary payments must be present before linking.');
    const receipt = { id, kind: 'Linked October payroll payments', count: 0, total: 0, pending: batch.length, pendingTotal: 367249 };
    for (const opening of state.payroll.filter(row => row.openingSettlement && row.id.startsWith(`${batchId}-`))) {
      const employee = state.employees.find(row => row.code === opening.employeeCode);
      const due = employee && state.payroll.find(row => row.date === '2026-10-01' && row.employeeId === employee.id);
      if (!due || due.due !== expectedDues[opening.employeeCode]) continue;

      const existing = state.salaryPayments.filter(payment => payment.employee === due.id);
      const remaining = Math.round(due.due * 100) - existing.reduce((sum, payment) => sum + Math.round(payment.amount * 100), 0);
      const candidates = batch.filter(payment => payment.employee === opening.id && !existing.some(entry =>
        entry.date === payment.date && entry.mode === payment.mode && entry.amount === payment.amount));
      const amount = payments => payments.reduce((sum, payment) => sum + Math.round(payment.amount * 100), 0);
      const exact = candidates.filter(payment => amount([payment]) === remaining);
      const selected = amount(candidates) <= remaining ? candidates : exact.length === 1 ? exact : [];
      for (const payment of selected) payment.employee = due.id;
      receipt.count += selected.length;
      receipt.total += amount(selected) / 100;
      opening.due -= amount(selected) / 100;
    }
    state.payroll = state.payroll.filter(row => !(row.openingSettlement && row.id.startsWith(`${batchId}-`) && row.due === 0));
    receipt.pending -= receipt.count;
    receipt.pendingTotal -= receipt.total;
    state.salaryImports.unshift(receipt);
    db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
    db.prepare('INSERT INTO finance_audit(at,department,action,detail) VALUES(?,?,?,?)')
      .run(new Date().toISOString(), 'owner', 'Linked October salary payments to October payroll dues', JSON.stringify(receipt));
    db.exec('COMMIT');
    return { ...receipt, status: 'Applied' };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
