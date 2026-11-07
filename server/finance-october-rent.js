import { activeCommitmentPlan } from '../public/finance-commitments-model.js';
import { monthlyRecord } from '../public/finance-monthly-model.js';

const month = '2026-10';
const batchId = 'owner-october-rent-2026';
const confirmed = [
  {
    item: 'AA Tower rent', outlet: 'Vengikkal', description: 'October AA Towers rent · cake shop and hotel',
    payments: [
      { date: '2026-10-07', amount: 113022, mode: 'Bank', voucher: '4193' },
      { date: '2026-10-14', amount: 204310, mode: 'Bank', voucher: '4364' },
    ],
  },
  {
    item: 'Gandhi Nagar new shop rent', outlet: 'Gandhi Nagar', description: 'October Gandhi Nagar new shop rent',
    payments: [{ date: '2026-10-16', amount: 50000, mode: 'Bank', voucher: '4361' }],
  },
  {
    item: 'Production / GN old shop / staff rent', outlet: 'Central kitchen',
    description: 'October Gandhi Nagar production unit and staff quarters rent',
    payments: [
      { date: '2026-10-17', amount: 50000, mode: 'Cash', voucher: '4373' },
      { date: '2026-10-18', amount: 15000, mode: 'Cash', voucher: '4384' },
      { date: '2026-10-18', amount: 22000, mode: 'Cash', ownerConfirmed: true },
    ],
  },
];

export function applyConfirmedOctoberRent(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const state = JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
    const prior = state.budgetMaintenance?.find(row => row.id === batchId);
    if (prior) {
      if (prior.dateUnconfirmed === 22000) {
        const matches = state.expenses.filter(row => row.sourceBatch === batchId
          && row.dateUnconfirmed && row.amount === 22000 && row.date === '2026-10-31' && row.mode === 'Cash');
        if (matches.length !== 1) throw new Error('Could not uniquely identify the provisional IDBI rent payment.');
        const entry = matches[0];
        entry.date = '2026-10-18';
        delete entry.dateUnconfirmed;
        entry.description = entry.description.replace('31 Oct accounting date, payment date unconfirmed', 'payment date confirmed by Owner');
        delete prior.dateUnconfirmed;
        prior.idbiCashDate = entry.date;
        state.activity.unshift({ date: '2026-11-06', by: 'Owner', action: 'Confirmed IDBI-funded rent payment date', detail: 'INR 22000 paid on 18 October' });
        db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
        db.prepare('INSERT INTO finance_audit(at,department,action,detail) VALUES(?,?,?,?)')
          .run(new Date().toISOString(), 'owner', 'Confirmed October rent payment date', entry.id);
        db.exec('COMMIT');
        return { ...prior, status: 'Date corrected' };
      }
      db.exec('COMMIT');
      return { ...prior, status: 'Already applied' };
    }
    const plan = activeCommitmentPlan(state, month);
    const lines = confirmed.map(group => {
      const matches = plan?.lines.filter(line => line.costCategory === 'Rent' && line.name === group.item);
      if (matches?.length !== 1) throw new Error('The approved rent line is missing: ' + group.item);
      return matches[0].id;
    });
    const existing = [...(state.expenseDues || []), ...state.expenses];
    if (existing.some(row => row.category === 'Rent' && row.date.startsWith(month))) {
      db.exec('ROLLBACK');
      return { status: 'Held for review', reason: 'October already contains rent entries' };
    }

    const finance = { role: 'finance', name: 'Finance · Owner confirmation' };
    for (const [index, group] of confirmed.entries()) {
      const amount = group.payments.reduce((total, payment) => total + payment.amount, 0);
      monthlyRecord(state, finance, 'expenseBill', {
        date: '2026-10-01', dueDate: '2026-10-31', category: 'Rent', outlet: group.outlet,
        budgetLine: lines[index], description: group.description, amount, paidNow: 0,
      }, '2026-11-06');
      const bill = state.expenseDues.at(-1);
      bill.sourceBatch = batchId;
      for (const payment of group.payments) {
        monthlyRecord(state, finance, 'expensePayment', { ...payment, id: bill.id }, '2026-11-06');
        const entry = state.expenses.at(-1);
        entry.sourceVoucher = payment.voucher;
        entry.sourceBatch = batchId;
        // The cost location does not establish which drawer paid the voucher.
        if (payment.mode === 'Cash') entry.drawerUnassigned = true;
        if (payment.voucher) entry.description += ' · Day Book Payment ' + payment.voucher;
        if (payment.ownerConfirmed) {
          entry.description += ' · IDBI-funded cash · payment date confirmed by Owner';
        }
      }
    }
    const receipt = { id: batchId, status: 'Applied', month, aaTowers: 317332, gandhiNagar: 137000, total: 454332, idbiCashDate: '2026-10-18' };
    (state.budgetMaintenance ??= []).push(receipt);
    db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
    db.prepare('INSERT INTO finance_audit(at,department,action,detail) VALUES(?,?,?,?)')
      .run(new Date().toISOString(), 'owner', 'Posted confirmed October rent', JSON.stringify(receipt));
    db.exec('COMMIT');
    return receipt;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
