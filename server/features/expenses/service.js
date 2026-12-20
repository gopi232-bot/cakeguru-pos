// Expenses: the business rules. See README.md.
import { db, getSettings, tx } from '../../db.js';
import { drawerMove } from '../billing/service.js';
import { can } from '../staff/rights.js';
import { isDate, today } from '../../lib/dates.js';
import { need } from '../../lib/http.js';
import { round2 } from '../../lib/money.js';
import { cleanText } from '../../lib/text.js';
import { requestContext } from '../../platform/context.js';

export const expenseCategories = () =>
  String(getSettings().expense_categories || '')
    .split(/\r?\n/)
    .map(x => x.trim())
    .filter(Boolean);
export const getStaffNames = () =>
  db
    .prepare('SELECT name FROM users WHERE active = 1 ORDER BY name')
    .all()
    .map(u => u.name);
export const getExpenses = req => {
  const from = isDate(req.query.from) ? req.query.from : today(),
    to = isDate(req.query.to) ? req.query.to : from;
  return {
    categories: expenseCategories(),
    rows: db
      .prepare('SELECT * FROM expenses WHERE outlet_id = ? AND COALESCE(business_date, date(created_at)) BETWEEN ? AND ? ORDER BY id DESC')
      .all(requestContext().outletId, from, to),
  };
};
export const postExpenses = req => {
  const amount = round2(req.body.amount);
  need(amount > 0, 'Enter the amount');
  const category = cleanText(req.body.category, 60);
  need(category, 'Choose what it was for');
  const method = ['cash', 'card', 'upi', 'bank', 'cheque', 'other'].includes(req.body.method) ? req.body.method : 'cash';
  const note = cleanText(req.body.note, 200) || null,
    paidTo = cleanText(req.body.paid_to, 80) || null;
  const id = tx(() => {
    const mv =
      method === 'cash'
        ? drawerMove(requestContext().outletId, 'paid_out', amount, `Expense: ${category}${paidTo ? ` (${paidTo})` : ''}`, req.user.name)
        : null;
    return Number(
      db
        .prepare('INSERT INTO expenses (outlet_id, category, amount, method, paid_to, note, created_by, drawer_movement_id) VALUES (?,?,?,?,?,?,?,?)')
        .run(requestContext().outletId, category, amount, method, paidTo, note, req.user.name, mv).lastInsertRowid,
    );
  });
  return db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
};
export const deleteExpensesById = req => {
  const e = db.prepare('SELECT * FROM expenses WHERE id = ?').get(req.params.id);
  need(e && !e.void, 'Expense not found');
  need(can(req.user, 'approve'), 'Only a supervisor can remove an expense');
  tx(() => {
    db.prepare('UPDATE expenses SET void = 1 WHERE id = ?').run(e.id);
    if (e.drawer_movement_id) drawerMove(e.outlet_id, 'paid_in', e.amount, `Expense removed: ${e.category}`, req.user.name);
  });
  return { ok: true };
};
