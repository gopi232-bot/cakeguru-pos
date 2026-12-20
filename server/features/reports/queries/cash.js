import { dueBillRows } from '../../payments/service.js';
import { cleanText } from '../../../lib/text.js';
import { autoTotals, col, ncol, sum } from '../../../lib/report-filters.js';
import { db } from '../../../db.js';
import { round2 } from '../../../lib/money.js';
import { builders } from './index.js';

export const cashReports = {
  cash_dues(p, range) {
    const rows = dueBillRows({ from: range.from, to: range.to, state: p.state, q: cleanText(p.q, 80), outlet: p.outlet });
    const cols = [
      col('bill', 'Bill no.'),
      col('day', 'Bill date', 'date'),
      col('customer', 'Customer'),
      col('phone', 'Mobile'),
      col('biller', 'Billed by'),
      col('accepted_by', 'Accepted by'),
      col('total', 'Total', 'money'),
      col('paid', 'Paid', 'money'),
      col('balance', 'Still owed', 'money'),
      ncol('age', 'Days old', 'int'),
    ];
    return {
      kpis: [
        { label: 'Still owed', value: sum(rows, 'balance'), fmt: 'money' },
        { label: 'Due bills', value: rows.length, fmt: 'int' },
        { label: 'Paid so far', value: sum(rows, 'paid'), fmt: 'money' },
      ],
      tables: [{ title: 'Due bills', columns: cols, rows, totals: autoTotals(cols, rows) }],
      notes: ['Filtered by the bill date. Finance settles due bills on the dashboard.'],
    };
  },
  cash_payments(p, range) {
    const where = ['date(p.created_at) BETWEEN ? AND ?', 'o.outlet_id = ?', "p.method != 'credit'", 'p.finance_settled = 0'],
      args = [range.from, range.to, Number(p.outlet)];
    if (p.method) {
      where.push('p.method = ?');
      args.push(p.method);
    }
    const rows = db
      .prepare(
        `SELECT p.created_at AS at, p.order_id, COALESCE(o.invoice_no, '#' || o.id) AS bill, COALESCE(c.name, o.bill_name, 'Walk-in') AS customer, upper(p.method) AS method, p.amount, p.taken_by,
        CASE WHEN p.amount < 0 THEN 'Refund' ELSE COALESCE(p.note, '') END AS note
      FROM payments p JOIN orders o ON o.id = p.order_id LEFT JOIN customers c ON c.id = o.customer_id WHERE ${where.join(' AND ')} ORDER BY p.id DESC`,
      )
      .all(...args);
    const byMode = [
      ...rows
        .reduce((m, r) => {
          const x = m.get(r.method) || { method: r.method, count: 0, amount: 0 };
          x.count++;
          x.amount = round2(x.amount + r.amount);
          return m.set(r.method, x);
        }, new Map())
        .values(),
    ];
    const c1 = [col('method', 'Mode'), col('count', 'Payments', 'int'), col('amount', 'Net amount', 'money')];
    const c2 = [
      col('at', 'When', 'datetime'),
      col('bill', 'Bill no.'),
      col('customer', 'Customer'),
      col('method', 'Mode'),
      col('amount', 'Amount', 'money'),
      col('taken_by', 'Taken by'),
      col('note', 'Note'),
    ];
    return {
      kpis: [
        { label: 'Net collected', value: sum(rows, 'amount'), fmt: 'money' },
        { label: 'Payments', value: rows.length, fmt: 'int' },
      ],
      tables: [
        { title: 'By mode', columns: c1, rows: byMode, totals: autoTotals(c1, byMode) },
        { title: 'All payments', columns: c2, rows, totals: autoTotals(c2, rows) },
      ],
    };
  },
  cash_day(p, range) {
    const days = new Map();
    for (const r of db
      .prepare(
        `SELECT date(p.created_at) AS day, p.method, p.amount FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE date(p.created_at) BETWEEN ? AND ? AND o.outlet_id = ? AND p.method != 'credit' AND p.finance_settled = 0`,
      )
      .all(range.from, range.to, Number(p.outlet))) {
      const x = days.get(r.day) || { day: r.day, cash: 0, upi: 0, card: 0, other: 0, refunds: 0, net: 0 };
      if (r.amount < 0) x.refunds = round2(x.refunds - r.amount);
      else {
        const k = ['cash', 'upi', 'card'].includes(r.method) ? r.method : 'other';
        x[k] = round2(x[k] + r.amount);
      }
      x.net = round2(x.net + r.amount);
      days.set(r.day, x);
    }
    const rows = [...days.values()].sort((a, b) => b.day.localeCompare(a.day));
    const cols = [
      col('day', 'Date', 'date'),
      col('cash', 'Cash', 'money'),
      col('upi', 'UPI', 'money'),
      col('card', 'Card', 'money'),
      col('other', 'Other', 'money'),
      col('refunds', 'Refunds', 'money'),
      col('net', 'Net collected', 'money'),
    ];
    return {
      kpis: [
        { label: 'Net collected', value: sum(rows, 'net'), fmt: 'money' },
        { label: 'Cash', value: sum(rows, 'cash'), fmt: 'money' },
        { label: 'Refunds', value: sum(rows, 'refunds'), fmt: 'money' },
      ],
      tables: [{ title: 'Day collection', columns: cols, rows, totals: autoTotals(cols, rows) }],
      notes: ['Money taken at this shop. Due bills settled by finance are not part of it.'],
    };
  },
  cash_drawers(p, range) {
    const model = builders.drawers(p, range);
    const moves = db
      .prepare(
        `SELECT m.created_at AS at, CASE WHEN m.kind = 'paid_in' THEN 'Paid in' ELSE 'Paid out' END AS kind, m.amount, m.reason, m.created_by FROM drawer_movements m JOIN drawer_sessions s ON s.id = m.session_id
      WHERE date(m.created_at) BETWEEN ? AND ? AND s.outlet_id = ? ORDER BY m.id DESC`,
      )
      .all(range.from, range.to, Number(p.outlet));
    model.tables.push({
      title: 'Paid in and paid out',
      columns: [col('at', 'When', 'datetime'), col('kind', 'Type'), ncol('amount', 'Amount', 'money'), col('reason', 'Reason'), col('created_by', 'By')],
      rows: moves,
    });
    return model;
  },
};
