import { activeCommitmentPlan } from '../public/finance-commitments-model.js';
import { monthlyRecord } from '../public/finance-monthly-model.js';

const month = '2026-10';
const id = 'owner-october-electricity-2026';
const newShop = 'Gandhi Nagar new shop electricity';
const vouchers = [
  { voucher: '4180', date: '2026-10-06', amount: 118955, outlet: 'Gandhi Nagar', item: newShop },
  { voucher: '4554', date: '2026-10-21', amount: 38757, outlet: 'Central kitchen', item: 'Production electricity' },
  { voucher: '4600', date: '2026-10-21', amount: 660, outlet: 'Central kitchen', item: 'Production electricity' },
];

export function applyConfirmedOctoberElectricity(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const state = JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
    const prior = state.budgetMaintenance?.find(row => row.id === id);
    if (prior) {
      db.exec('COMMIT');
      return { ...prior, status: 'Already applied' };
    }
    const existing = [...(state.expenseDues || []), ...state.expenses];
    if (existing.some(row => row.category === 'Electricity' && row.date.startsWith(month)
      || vouchers.some(source => row.sourceVoucher === source.voucher))) {
      db.exec('ROLLBACK');
      return { status: 'Held for review', reason: 'October already contains electricity entries or matching vouchers' };
    }
    const dayBook = state.dayBooks?.find(book => book.month === month);
    for (const source of vouchers) {
      const match = dayBook?.observations.find(row => row.kind === 'Payment' && row.voucher === source.voucher);
      if (match?.ledger !== 'Electricity Charges' || match.date !== source.date
        || match.amount !== source.amount * 100 || match.mode !== 'Bank') {
        throw new Error('Day book electricity voucher differs: ' + source.voucher);
      }
    }
    let plan = activeCommitmentPlan(state, month);
    if (!plan) throw new Error('The approved October budget is missing.');
    const at = new Date().toISOString();
    if (!plan.lines.some(line => line.name === newShop && line.costCategory === 'Electricity')) {
      // Retain the original plan and add a line for the confirmed cost with zero approved budget.
      const source = state.commitmentPlans.find(row => row.id === plan.id);
      const revision = structuredClone(source);
      revision.id = id + '-plan';
      revision.month = month;
      revision.sequence = Math.max(...state.commitmentPlans.map(row => row.sequence || 0)) + 1;
      revision.lines.push({ id: id + '-new-shop', name: newShop, main: 'Premises & utilities',
        sub: 'Electricity', location: 'Gandhi Nagar new shop', amount: 0, frequency: 'Monthly',
        costCategory: 'Electricity' });
      state.commitmentPlans.push(revision);
      plan = activeCommitmentPlan(state, month);
    }
    const finance = { role: 'finance', name: 'Finance · Owner confirmation' };
    for (const source of vouchers) {
      const lines = plan.lines.filter(line => line.name === source.item && line.costCategory === 'Electricity');
      if (lines.length !== 1) throw new Error('Expected a unique electricity line for ' + source.item);
      monthlyRecord(state, finance, 'expenseBill', {
        date: '2026-10-01', dueDate: '2026-10-31', category: 'Electricity', outlet: source.outlet,
        budgetLine: lines[0].id, description: 'October ' + source.item + ' · Day Book Payment ' + source.voucher,
        amount: source.amount, paidNow: 0,
      }, '2026-11-06');
      const bill = state.expenseDues.at(-1);
      bill.sourceBatch = id;
      monthlyRecord(state, finance, 'expensePayment', {
        id: bill.id, date: source.date, amount: source.amount, mode: 'Bank',
      }, '2026-11-06');
      Object.assign(state.expenses.at(-1), { sourceVoucher: source.voucher, sourceBatch: id });
    }
    const receipt = { id, status: 'Applied', month, gandhiNagarNewShop: 118955, production: 39417, total: 158372 };
    (state.budgetMaintenance ??= []).push(receipt);
    db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
    db.prepare('INSERT INTO finance_audit(at,department,action,detail) VALUES(?,?,?,?)')
      .run(at, 'owner', 'Posted confirmed October electricity', JSON.stringify(receipt));
    db.exec('COMMIT');
    return receipt;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
