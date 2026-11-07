import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initializeWorkspace } from '../server/finance-workspace.js';
import { applyConfirmedOctoberElectricity } from '../server/finance-october-electricity.js';
import { commitmentActuals } from '../public/finance-commitments-model.js';
import { expenseOutstanding } from '../public/finance-monthly-model.js';

test('R98 posts confirmed October electricity to the correct locations and preserves approved budgets', () => {
  const db = new DatabaseSync(':memory:');
  try {
    initializeWorkspace(db);
    const read = () => JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
    const state = read();
    state.commitmentPlans = [{ id: 'original', month: '2026-10', sequence: 1, lines: [
      { id: 'old-shop', name: 'GN Old Shop electricity', amount: 60000 },
      { id: 'production', name: 'Production electricity', amount: 20000 },
    ].map(line => ({ ...line, main: 'Premises & utilities', costCategory: 'Electricity' })) }];
    state.dayBooks = [{ month: '2026-10', observations: [
      ['4180', '2026-10-06', 11895500], ['4554', '2026-10-21', 3875700], ['4600', '2026-10-21', 66000],
    ].map(([voucher, date, amount]) => ({ kind: 'Payment', voucher, date, amount, ledger: 'Electricity Charges', mode: 'Bank' })) }];
    db.prepare('UPDATE finance_workspace SET body=? WHERE id=1').run(JSON.stringify(state));
    assert.equal(applyConfirmedOctoberElectricity(db).total, 158372);
    assert.equal(applyConfirmedOctoberElectricity(db).status, 'Already applied');
    const after = read();
    const comparison = commitmentActuals(after, '2026-10');
    assert.equal(comparison.plan.total, 80000);
    assert.deepEqual(after.commitmentPlans[0], state.commitmentPlans[0]);
    assert.deepEqual(comparison.lines.map(line => [line.amount, line.actual]), [[60000, 0], [20000, 39417], [0, 118955]]);
    assert.deepEqual(after.expenses.map(row => row.sourceVoucher), ['4180', '4554', '4600']);
    assert.deepEqual(expenseOutstanding(after, '2026-10-31').map(row => row.remaining), [0, 0, 0]);
  } finally {
    db.close();
  }
});
