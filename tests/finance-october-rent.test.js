import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initializeWorkspace } from '../server/finance-workspace.js';
import { applyConfirmedOctoberRent } from '../server/finance-october-rent.js';
import { commitmentActuals } from '../public/finance-commitments-model.js';
import { expenseOutstanding } from '../public/finance-monthly-model.js';
import { cashPosition } from '../public/finance-prototype-model.js';

test('R97 owner-confirmed October rent is allocated, paid once and kept out of unconfirmed drawer counts', () => {
  const db = new DatabaseSync(':memory:');
  try {
    initializeWorkspace(db);
    const read = () => JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
    const state = read();
    state.commitmentPlans = [{ month: '2026-10', sequence: 1, lines: [
      'AA Tower rent', 'Gandhi Nagar new shop rent', 'Production / GN old shop / staff rent',
    ].map((name, id) => ({ id: String(id), name, amount: 200000, main: 'Premises & utilities', costCategory: 'Rent' })) }];
    state.purchases.push({ date: '2026-10-03', amount: 2206582 });
    db.prepare('UPDATE finance_workspace SET body=? WHERE id=1').run(JSON.stringify(state));
    assert.equal(applyConfirmedOctoberRent(db).total, 454332);
    assert.equal(applyConfirmedOctoberRent(db).status, 'Already applied');
    const after = read();
    assert.deepEqual(after.purchases, state.purchases);
    assert.deepEqual(commitmentActuals(after, '2026-10').lines.map(row => row.actual), [317332, 50000, 87000]);
    assert.deepEqual(expenseOutstanding(after, '2026-10-31').map(row => row.remaining), [0, 0, 0]);
    assert.equal(after.expenses.reduce((sum, row) => sum + row.amount, 0), 454332);
    const cash = after.expenses.find(row => row.amount === 22000);
    assert.equal(cash.date, '2026-10-18');
    assert.equal(cashPosition(after, { date: '2026-10-17', outlet: 'Central kitchen', opening: 0,
      cash: 0, advance: 0, refund: 0, banked: 0, counted: 0 }).petty, 0);
    // An earlier deployment may already have posted this same payment with a provisional date.
    cash.date = '2026-10-31';
    cash.dateUnconfirmed = true;
    cash.description = cash.description.replace('payment date confirmed by Owner', '31 Oct accounting date, payment date unconfirmed');
    const receipt = after.budgetMaintenance.find(row => row.id === 'owner-october-rent-2026');
    receipt.dateUnconfirmed = 22000;
    delete receipt.idbiCashDate;
    db.prepare('UPDATE finance_workspace SET body=? WHERE id=1').run(JSON.stringify(after));
    assert.equal(applyConfirmedOctoberRent(db).status, 'Date corrected');
    const corrected = read();
    assert.equal(corrected.expenses.length, after.expenses.length);
    assert.equal(corrected.expenses.find(row => row.id === cash.id).date, '2026-10-18');
    assert.equal(applyConfirmedOctoberRent(db).status, 'Already applied');
  } finally {
    db.close();
  }
});
