// Wholesale: the business rules. See README.md.
import { db, tx } from '../../db.js';
import { loadOrder } from '../orders/service.js';
import { isDate, today } from '../../lib/dates.js';
import { need } from '../../lib/http.js';
import { round2 } from '../../lib/money.js';
import { accountOwed, creditAvailable, termsDays } from './service.js';

export const invoiceState = o => (o.total - o.paid <= 0.009 ? 'paid' : o.due_date && o.due_date < today() ? 'overdue' : 'open');
export const getWholesaleInvoices = req => {
  const where = ["o.type = 'wholesale'", "o.status = 'fulfilled'"],
    args = [];
  if (req.query.customer_id) {
    where.push('o.customer_id = ?');
    args.push(req.query.customer_id);
  }
  const rows = db
    .prepare(
      `SELECT o.id, o.customer_id, o.pickup_date, date(o.fulfilled_at) AS delivered_on, o.due_date, o.total, o.paid, o.delivery_address, c.name AS customer_name
    FROM orders o JOIN customers c ON c.id = o.customer_id WHERE ${where.join(' AND ')} ORDER BY o.fulfilled_at DESC, o.id DESC LIMIT 1000`,
    )
    .all(...args)
    .map(o => ({ ...o, balance: round2(o.total - o.paid), state: invoiceState(o) }));
  const st = req.query.status;
  return st && st !== 'all' ? rows.filter(r => (st === 'unpaid' ? r.state !== 'paid' : r.state === st)) : rows;
};
export const getWholesaleAccounts = () =>
  db
    .prepare("SELECT * FROM customers WHERE type = 'wholesale' ORDER BY name")
    .all()
    .map(c => {
      const inv = db
        .prepare(`SELECT total, paid, due_date FROM orders WHERE customer_id = ? AND type = 'wholesale' AND status = 'fulfilled' AND total - paid > 0.009`)
        .all(c.id);
      const upcoming = db
        .prepare(
          `SELECT COUNT(*) AS n, COALESCE(SUM(total - paid),0) AS owed FROM orders WHERE customer_id = ? AND type = 'wholesale' AND status IN ('open','ready')`,
        )
        .get(c.id);
      return {
        ...c,
        terms_days: termsDays(c),
        invoiced_due: round2(inv.reduce((s, o) => s + o.total - o.paid, 0)),
        overdue: round2(inv.filter(o => o.due_date && o.due_date < today()).reduce((s, o) => s + o.total - o.paid, 0)),
        upcoming_orders: upcoming.n,
        upcoming_owed: round2(upcoming.owed),
        credit: creditAvailable(c.id),
        owed: accountOwed(c.id),
      };
    });
export const postWholesaleByCidCredits = req => {
  const cid = Number(req.params.cid);
  const amount = round2(req.body.amount);
  const reason = String(req.body.reason || '').trim();
  need(amount > 0, 'Amount must be positive');
  need(reason, 'Give a reason for the credit');
  return tx(() => {
    if (req.body.order_id) {
      // Against one invoice: reduces what that invoice still owes.
      const o = loadOrder(req.body.order_id);
      need(o.customer_id === cid && o.type === 'wholesale', 'That invoice belongs to another account');
      const bal = round2(o.total - o.paid);
      need(amount <= bal + 0.001, `Invoice #${o.id} only owes ₹${bal} — put the rest on account`);
      const cr = Number(
        db
          .prepare('INSERT INTO credits (customer_id, order_id, amount, remaining, reason, created_by) VALUES (?, ?, ?, 0, ?, ?)')
          .run(cid, o.id, amount, reason, req.body.taken_by || null).lastInsertRowid,
      );
      db.prepare("INSERT INTO payments (order_id, amount, method, taken_by, note, credit_id) VALUES (?, ?, 'credit', ?, ?, ?)").run(
        o.id,
        amount,
        req.body.taken_by || null,
        reason,
        cr,
      );
      db.prepare('UPDATE orders SET paid = paid + ? WHERE id = ?').run(amount, o.id);
    } else {
      db.prepare('INSERT INTO credits (customer_id, amount, remaining, reason, created_by) VALUES (?, ?, ?, ?, ?)').run(
        cid,
        amount,
        amount,
        reason,
        req.body.taken_by || null,
      );
    }
    return { ok: true, credit: creditAvailable(cid) };
  });
};
export const postWholesaleByCidPayments = req => {
  const cid = Number(req.params.cid);
  const amount = Math.max(0, round2(req.body.amount));
  const method = String(req.body.method || 'bank');
  const taker = req.body.taken_by || null;
  // Oldest delivered invoices first; undelivered orders are only paid when picked explicitly.
  const chosen = Array.isArray(req.body.order_ids) && req.body.order_ids.length ? req.body.order_ids.map(Number) : null;
  let open = db
    .prepare(
      `SELECT * FROM orders WHERE customer_id = ? AND type = 'wholesale' AND status NOT IN ('cancelled','quote') AND total - paid > 0.009
    ORDER BY COALESCE(due_date, pickup_date), id`,
    )
    .all(cid);
  if (chosen) {
    open = chosen.map(id => open.find(o => o.id === id)).filter(Boolean);
    need(open.length, 'None of those invoices has anything to pay');
  } else open = open.filter(o => o.status === 'fulfilled');
  need(amount > 0 || req.body.use_credit, 'Enter an amount');
  return tx(() => {
    const applied = [];
    const pay = db.prepare('INSERT INTO payments (order_id, amount, method, taken_by, note, credit_id) VALUES (?, ?, ?, ?, ?, ?)');
    const bump = db.prepare('UPDATE orders SET paid = paid + ? WHERE id = ?');
    const due = o => round2(o.total - o.paid);
    let creditUsed = 0;
    if (req.body.use_credit) {
      for (const cr of db.prepare('SELECT * FROM credits WHERE customer_id = ? AND remaining > 0.009 ORDER BY id').all(cid)) {
        let left = cr.remaining;
        for (const o of open) {
          if (left <= 0.009) break;
          const take = round2(Math.min(left, due(o)));
          if (take <= 0) continue;
          pay.run(o.id, take, 'credit', taker, `Account credit: ${cr.reason}`, cr.id);
          bump.run(take, o.id);
          o.paid = round2(o.paid + take);
          left = round2(left - take);
          creditUsed = round2(creditUsed + take);
          applied.push({ order_id: o.id, amount: take, from: 'credit' });
        }
        db.prepare('UPDATE credits SET remaining = ? WHERE id = ?').run(left, cr.id);
      }
    }
    let left = amount;
    for (const o of open) {
      if (left <= 0.009) break;
      const take = round2(Math.min(left, due(o)));
      if (take <= 0) continue;
      pay.run(o.id, take, method, taker, req.body.note || null, null);
      bump.run(take, o.id);
      o.paid = round2(o.paid + take);
      left = round2(left - take);
      applied.push({ order_id: o.id, amount: take, from: method });
    }
    if (left > 0.009) {
      db.prepare('INSERT INTO credits (customer_id, amount, remaining, reason, created_by) VALUES (?, ?, ?, ?, ?)').run(
        cid,
        left,
        left,
        `Overpayment (${method.toUpperCase()} ₹${amount})`,
        taker,
      );
    }
    return { applied, credit_used: creditUsed, leftover_credit: left > 0.009 ? left : 0, credit: creditAvailable(cid) };
  });
};
export const getWholesaleByCidStatement = req => statementData(Number(req.params.cid), req.query.from, req.query.to);
export function statementData(cid, qFrom, qTo) {
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(cid);
  need(c, 'Unknown account');
  const to = isDate(qTo) ? qTo : today();
  const from = isDate(qFrom) ? qFrom : `${to.slice(0, 8)}01`;
  const entries = [
    ...db
      .prepare(
        `SELECT date(fulfilled_at) AS date, 'invoice' AS kind, id AS ref, total AS amount FROM orders
      WHERE customer_id = ? AND type = 'wholesale' AND status = 'fulfilled'`,
      )
      .all(cid)
      .map(e => ({ ...e, description: `Invoice #${e.ref}` })),
    ...db
      .prepare(
        `SELECT date(p.created_at) AS date, 'payment' AS kind, p.order_id AS ref, -p.amount AS amount, p.method FROM payments p
      JOIN orders o ON o.id = p.order_id WHERE o.customer_id = ? AND o.type = 'wholesale' AND o.status != 'cancelled' AND p.method != 'credit'`,
      )
      .all(cid)
      .map(e => ({ ...e, description: `Payment (${e.method.toUpperCase()}) · #${e.ref}` })),
    ...db
      .prepare(`SELECT date(created_at) AS date, 'credit' AS kind, order_id AS ref, -amount AS amount, reason FROM credits WHERE customer_id = ?`)
      .all(cid)
      .map(e => ({ ...e, description: `Credit${e.ref ? ` on #${e.ref}` : ''}: ${e.reason}` })),
  ].sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'invoice' ? -1 : 1));
  const opening = round2(entries.filter(e => e.date < from).reduce((s, e) => s + e.amount, 0));
  let running = opening;
  const lines = entries.filter(e => e.date >= from && e.date <= to).map(e => ({ ...e, balance: (running = round2(running + e.amount)) }));
  const unpaid = db
    .prepare(
      `SELECT id, pickup_date, date(fulfilled_at) AS delivered_on, due_date, total, paid FROM orders WHERE customer_id = ? AND type = 'wholesale'
    AND status = 'fulfilled' AND total - paid > 0.009 ORDER BY fulfilled_at`,
    )
    .all(cid)
    .map(o => ({ ...o, balance: round2(o.total - o.paid), state: invoiceState(o) }));
  return { customer: c, from, to, opening, lines, closing: running, unpaid, credit: creditAvailable(cid), terms_days: termsDays(c) };
}
