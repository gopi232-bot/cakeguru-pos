import { validDate } from '../public/finance-workspace-model.js';

const month = '2026-10';
const source = 'Sale Reconc_Oct.xlsx';
const outlets = ['Gandhi Nagar', 'Thendral Nagar'];

export function applyOctoberSalesReconciliation(db, batch) {
  const rows = batch?.rows;
  const validAmounts = amounts => Array.isArray(amounts) && amounts.length === 5
    && amounts.every(value => value === null || Number.isSafeInteger(value))
    && Number.isSafeInteger(amounts[4]);
  if (batch?.source !== source || batch.month !== month || !/^[a-f0-9]{64}$/.test(batch.sourceHash)
    || !Array.isArray(rows) || rows.length !== 54
    || rows.some(row => !validDate(row.date) || !row.date.startsWith(month)
      || ['14', '15', '30', '31'].includes(row.date.slice(-2)) || !outlets.includes(row.outlet)
      || !validAmounts(row.pos) || !validAmounts(row.actual)
      || ![row.oldAdvance, row.newAdvance].every(value => value === null || Number.isSafeInteger(value)))
    || new Set(rows.map(row => `${row.date}/${row.outlet}`)).size !== 54) {
    throw new Error('October outlet sales reconciliation validation failed.');
  }
  const pos = rows.reduce((sum, row) => sum + row.pos[4], 0);
  const actual = rows.reduce((sum, row) => sum + row.actual[4], 0);
  if (pos !== 470746000 || actual !== 461384200) throw new Error('October outlet sales control totals differ.');

  db.exec('BEGIN IMMEDIATE');
  try {
    const state = JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
    state.salesReconciliations ??= [];
    const prior = state.salesReconciliations.find(entry => entry.month === month);
    if (prior && prior.sourceHash !== batch.sourceHash) throw new Error('A different October outlet reconciliation is already recorded.');
    if (!prior) {
      state.salesReconciliations.push({ source, month, sourceHash: batch.sourceHash, rows });
      state.activity.unshift({ date: '2026-10-31', by: 'Finance', action: 'Imported outlet sales reconciliation', detail: 'October 2026 · 27 days · 2 outlets' });
      db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
      db.prepare('INSERT INTO finance_audit(at,department,action,detail) VALUES(?,?,?,?)')
        .run(new Date().toISOString(), 'owner', 'Imported October outlet sales reconciliation', batch.sourceHash);
    }
    db.exec('COMMIT');
    return { status: prior ? 'Already applied' : 'Applied', rows: rows.length, pos: pos / 100, actual: actual / 100 };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
