import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initializeWorkspace, workspaceFor } from '../server/finance-workspace.js';
import { applyConfirmedOctoberLoan, applyOctoberDayBook } from '../server/finance-day-book.js';
import { freeCash } from '../public/finance-workspace-model.js';
import { dayBookActuals, ownerSnapshot } from '../public/finance-monthly-model.js';

test('R96 day book import is idempotent, reconciles sales, and keeps accounting evidence apart from operational postings', () => {
  const db = new DatabaseSync(':memory:');
  try {
    initializeWorkspace(db);
    const read = () => JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
    const before = read();
    const sales = Array.from({ length: 116 }, (_, index) => {
      const gross = index === 0 ? 529954900 - 115 : 1;
      const fees = index === 0 ? 784393 : 0;
      return { date: '2026-10-' + String(index % 31 + 1).padStart(2, '0'), voucher: String(index + 1),
        row: index + 9, channels: [0, 0, gross, 0, 0, 0], cash: 0, bank: gross - fees, fees };
    });
    const observations = Array.from({ length: 8 }, (_, index) => ({ date: '2026-10-05',
      voucher: String(index + 1), row: index + 300, kind: 'Payment', ledger: 'AA Tower Rent', mode: 'Bank', amount: 100 }));
    const batch = { source: 'Oct_Day Book.xls', sourceHash: 'a'.repeat(64), month: '2026-10', sales, observations };
    assert.throws(() => applyOctoberDayBook(db, { ...batch, sales: sales.map(row => ({ ...row, fees: 0 })) }), /validation/);
    assert.equal(applyOctoberDayBook(db, batch).status, 'Applied');
    assert.equal(applyOctoberDayBook(db, batch).status, 'Already applied');
    const after = read();
    for (const field of ['sales', 'purchases', 'payments', 'expenses', 'expenseDues', 'receipts', 'payroll', 'cashBalances']) {
      assert.deepEqual(after[field], before[field]);
    }
    const actuals = dayBookActuals(after, '2026-10');
    assert.equal(actuals.daily.length, 31);
    assert.equal(actuals.gross, 5299549);
    assert.equal(actuals.fees, 7843.93);
    const snapshot = ownerSnapshot(after, '2026-10', '2026-11-06');
    assert.equal(snapshot.dayBookGross, 5299549);
    assert.equal(snapshot.cash.collections, 0);
    assert.equal(snapshot.missingDays, 62);
    assert.equal(workspaceFor(after, { role: 'purchase', name: 'Purchase' }).dayBooks, undefined);
    assert.equal(dayBookActuals(after, '2026-11'), null);
  } finally {
    db.close();
  }
});

test('R99 posts the confirmed loan voucher once as a bakery-wide cash receipt, separate from sales', () => {
  const db = new DatabaseSync(':memory:');
  try {
    initializeWorkspace(db);
    const read = () => JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
    const save = state => db.prepare('UPDATE finance_workspace SET body=? WHERE id=1').run(JSON.stringify(state));
    const state = read();
    assert.throws(() => applyConfirmedOctoberLoan(db), /voucher differs/);
    state.dayBooks = [{ month: '2026-10', observations: [{ kind: 'Receipt', voucher: '364',
      ledger: 'Friend Loan', date: '2026-10-06', amount: 50000000, mode: 'Cash' }] }];
    save({ ...state, receipts: [{ reference: 'Cash loan', date: '2026-10-06', amount: 500000, mode: 'Cash' }] });
    assert.equal(applyConfirmedOctoberLoan(db).status, 'Held for review');
    save(state);
    assert.equal(applyConfirmedOctoberLoan(db).status, 'Applied');
    assert.equal(applyConfirmedOctoberLoan(db).status, 'Already applied');
    const after = read();
    assert.deepEqual(after.sales, state.sales);
    assert.equal(after.receipts.length, 1);
    assert.equal(after.receipts[0].description, 'Business loan from unknown XXX');
    assert.equal(after.receipts[0].outlet, 'Whole bakery');
    assert.equal(freeCash(after, '2026-10').receipts, 500000);
    assert.equal(freeCash(after, '2026-10', '2026-10-05').receipts, 0);
  } finally {
    db.close();
  }
});
