import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initializeWorkspace } from '../server/finance-workspace.js';
import { applySeptemberSalarySettlements, linkOctoberSalaryDues } from '../server/finance-september-salary-settlements.js';
import { freeCash } from '../public/finance-workspace-model.js';
import { monthlyActual, ownerSnapshot } from '../public/finance-monthly-model.js';

test('R101 October salary settlements link to September without changing October dues or creating a second payment', () => {
  const db = new DatabaseSync(':memory:');
  try {
    initializeWorkspace(db);
    const read = () => JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
    const write = state => db.prepare('UPDATE finance_workspace SET body=? WHERE id=1').run(JSON.stringify(state));
    const before = read();
    before.employees.push({ id: 'e1', code: '1', name: 'Test employee', department: 'Production' });
    before.payroll.push({ id: 'october', employeeId: 'e1', date: '2026-10-01', due: 20000 });
    write(before);
    const rows = Array.from({ length: 22 }, (_, i) => ({
      voucher: String(i + 1), code: i < 2 ? '1' : '2', name: 'Test employee',
      date: i < 16 ? '2026-10-01' : '2026-10-19', amount: i === 0 ? 260428 : i === 16 ? 106801 : 1, mode: 'Bank',
    }));
    write({ ...before, salaryPayments: [{ employee: 'october', ...rows[0] }] });
    assert.throws(() => applySeptemberSalarySettlements(db, rows), /duplicate/);
    assert.equal(read().payroll.length, 1);
    write(before);
    assert.equal(applySeptemberSalarySettlements(db, rows).status, 'Applied');
    assert.equal(applySeptemberSalarySettlements(db, rows).status, 'Already applied');
    const after = read();
    assert.equal(after.salaryPayments.length, 22);
    assert.ok(after.salaryPayments.every(payment => payment.employee !== 'october' && payment.sourceVoucher));
    assert.equal(after.employees.length, 1);
    assert.equal(monthlyActual(after, '2026-10').Salaries, 20000);
    assert.equal(freeCash(after, '2026-10').outflow, 367249);
    assert.equal(ownerSnapshot(after, '2026-10', '2026-11-06').salaryOutstanding, 20000);
    after.payroll.find(row => row.id === 'october').due = 260428;
    write(after);
    const linked = linkOctoberSalaryDues(db, { '1': 260428, '2': 106806 });
    assert.equal(linked.count, 1);
    assert.equal(linked.total, 260428);
    assert.equal(linked.pending, 21);
    assert.equal(linkOctoberSalaryDues(db, {}).status, 'Already applied');
    const updated = read();
    assert.equal(updated.salaryPayments.length, 22);
    assert.equal(updated.salaryPayments[0].employee, 'october');
    assert.equal(freeCash(updated, '2026-10').outflow, 367249);
    assert.equal(ownerSnapshot(updated, '2026-10', '2026-11-06').salaryOutstanding, 0);
  } finally {
    db.close();
  }
});
