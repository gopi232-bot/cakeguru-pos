import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initializeWorkspace, workspaceFor } from '../server/finance-workspace.js';
import { applyOctoberSalesReconciliation } from '../server/finance-sales-reconciliation.js';
import { freeCash, locationLabel, salesReconciliationRows, missingOutletSalesDays } from '../public/finance-workspace-model.js';
import { ownerSnapshot } from '../public/finance-monthly-model.js';

test('R100 imports 54 outlet rows once, separate from operational sales and available only to Owner and Finance', () => {
  const db = new DatabaseSync(':memory:');
  try {
    initializeWorkspace(db);
    const read = () => JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
    const before = read();
    const rows = Array.from({ length: 29 }, (_, index) => index + 1)
      .filter(day => ![14, 15].includes(day))
      .flatMap(day => ['Gandhi Nagar', 'Thendral Nagar'].map(outlet => ({
        date: `2026-10-${String(day).padStart(2, '0')}`, outlet,
        pos: [null, null, null, null, 0], actual: [null, null, null, null, 0],
        oldAdvance: null, newAdvance: null,
      })));
    rows[0].pos[4] = 470746000;
    rows[0].actual[4] = 461384200;
    rows[0].newAdvance = -350000;
    const batch = { source: 'Sale Reconc_Oct.xlsx', sourceHash: 'a'.repeat(64), month: '2026-10', rows };
    assert.throws(() => applyOctoberSalesReconciliation(db, { ...batch, rows: [...rows.slice(1), rows.at(-1)] }), /validation/);
    assert.equal(applyOctoberSalesReconciliation(db, batch).status, 'Applied');
    assert.equal(applyOctoberSalesReconciliation(db, batch).status, 'Already applied');
    assert.throws(() => applyOctoberSalesReconciliation(db, { ...batch, sourceHash: 'b'.repeat(64) }), /different/);
    const after = read();
    assert.deepEqual(after.salesReconciliations, [batch]);
    const sourceOutlets = [...new Set(after.salesReconciliations[0].rows.map(row => row.outlet))];
    assert.deepEqual(sourceOutlets.map(locationLabel), ['Gandhi Nagar', 'Vengikkal']);
    const imported = after.salesReconciliations[0].rows;
    assert.equal(salesReconciliationRows(imported, 'all').length, 54);
    assert.equal(salesReconciliationRows(imported, 'Gandhi Nagar').length, 27);
    assert.equal(salesReconciliationRows(imported, 'Vengikkal').length, 27);
    assert.equal(salesReconciliationRows(imported, 'Central kitchen').length, 0);
    const missing = missingOutletSalesDays(after, '2026-10', '2026-10-31');
    assert.deepEqual(missing, ['14', '15', '30', '31'].flatMap(day => ['Vengikkal', 'Gandhi Nagar']
      .map(outlet => ({ date: `2026-10-${day}`, outlet }))));
    assert.equal(missingOutletSalesDays(after, '2026-10', '2026-10-29', ['Vengikkal']).length, 2);
    assert.equal(ownerSnapshot(after, '2026-10', '2026-11-06').missingDays, 8);
    after.sales.push({ date: '2026-10-14', outlet: 'Vengikkal', sales: 0 });
    assert.equal(missingOutletSalesDays(after, '2026-10', '2026-10-31').length, 7);
    after.sales.pop();
    assert.deepEqual(after.sales, before.sales);
    assert.deepEqual(freeCash(after, '2026-10'), freeCash(before, '2026-10'));
    for (const role of ['owner', 'finance']) assert.deepEqual(workspaceFor(after, { role }).salesReconciliations, [batch]);
    for (const role of ['cashier', 'purchase']) assert.equal(workspaceFor(after, { role }).salesReconciliations, undefined);
  } finally {
    db.close();
  }
});
