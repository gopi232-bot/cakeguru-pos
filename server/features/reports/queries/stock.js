import { STOCK_KINDS } from '../../stock/service.js';
import { db } from '../../../db.js';
import { col, outletList, outletSql, sum } from '../../../lib/report-filters.js';
import { round2 } from '../../../lib/money.js';
import { addDaysStr, today } from '../../../lib/dates.js';

export const stockReports = {
  wastage(p, range) {
    const kinds = p.include_staff === '1' ? "('waste','staff')" : "('waste')";
    const rows = db
      .prepare(
        `SELECT p.name AS product, p.category, m.kind, COALESCE(m.reason, '') AS reason, ROUND(SUM(-m.qty), 2) AS qty,
        ROUND(SUM(-m.qty * p.price), 2) AS value, ROUND(SUM(-m.qty * COALESCE(p.cost, 0)), 2) AS cost
      FROM stock_movements m JOIN products p ON p.id = m.product_id
      WHERE m.kind IN ${kinds} AND COALESCE(m.business_date, date(m.created_at)) BETWEEN ? AND ? ${outletSql(p, 'm.outlet_id')}
      GROUP BY p.id, m.kind, m.reason ORDER BY value DESC`,
      )
      .all(range.from, range.to)
      .map(r => ({ ...r, kind: r.kind === 'staff' ? 'Staff use' : 'Waste' }));
    const byReason = [
      ...rows
        .reduce((mp, r) => {
          const k = r.kind === 'Staff use' ? 'Staff use' : r.reason || '—';
          const x = mp.get(k) || { reason: k, qty: 0, value: 0, cost: 0 };
          x.qty = round2(x.qty + r.qty);
          x.value = round2(x.value + r.value);
          x.cost = round2(x.cost + r.cost);
          return mp.set(k, x);
        }, new Map())
        .values(),
    ].sort((a, b) => b.value - a.value);
    const sales = db
      .prepare(
        `SELECT COALESCE(SUM(subtotal - discount), 0) AS s FROM orders
      WHERE status NOT IN ('cancelled','quote') AND COALESCE(business_date, date(created_at)) BETWEEN ? AND ?`,
      )
      .get(range.from, range.to).s;
    const value = sum(rows, 'value');
    return {
      kpis: [
        { label: 'Items wasted', value: sum(rows, 'qty'), fmt: 'num' },
        { label: 'Value at selling price', value, fmt: 'money' },
        { label: 'Value at cost', value: sum(rows, 'cost'), fmt: 'money' },
        { label: 'Waste as % of sales', value: sales ? round2((value / sales) * 100) : 0, fmt: 'pct' },
      ],
      tables: [
        {
          title: 'By reason',
          columns: [col('reason', 'Reason'), col('qty', 'Qty', 'num'), col('value', 'At price', 'money'), col('cost', 'At cost', 'money')],
          rows: byReason,
          totals: { reason: 'Total', qty: sum(byReason, 'qty'), value: sum(byReason, 'value'), cost: sum(byReason, 'cost') },
        },
        {
          title: 'By product',
          columns: [
            col('product', 'Product'),
            col('category', 'Category'),
            col('kind', 'Type'),
            col('reason', 'Reason'),
            col('qty', 'Qty', 'num'),
            col('value', 'At price', 'money'),
            col('cost', 'At cost', 'money'),
          ],
          rows,
          totals: { product: 'Total', qty: sum(rows, 'qty'), value, cost: sum(rows, 'cost') },
        },
      ],
      notes: ['Waste is recorded at End of Day or from Products → Stock. "At cost" needs a cost price on the product.'],
    };
  },
  expiry(p) {
    const t = today(),
      tm = addDaysStr(t, 1);
    const rows = db
      .prepare(
        `SELECT b.id, p.name AS product, p.category, b.made_on, b.expires_on, b.qty_left AS qty, ROUND(b.qty_left * p.price, 2) AS value
      FROM stock_batches b JOIN products p ON p.id = b.product_id WHERE b.qty_left > 0 AND p.track_stock = 1 ${outletSql(p, 'b.outlet_id')}
      ORDER BY b.expires_on, p.name`,
      )
      .all()
      .map(r => ({ ...r, status: r.expires_on < t ? 'Expired' : r.expires_on === t ? 'Expires today' : r.expires_on === tm ? 'Expires tomorrow' : 'Fresh' }));
    const part = s => rows.filter(r => r.status === s);
    return {
      kpis: [
        { label: 'Expired', value: sum(part('Expired'), 'qty'), fmt: 'num' },
        { label: 'Expires today', value: sum(part('Expires today'), 'qty'), fmt: 'num' },
        { label: 'Expires tomorrow', value: sum(part('Expires tomorrow'), 'qty'), fmt: 'num' },
        { label: 'Value of expired stock', value: sum(part('Expired'), 'value'), fmt: 'money' },
      ],
      tables: [
        {
          title: 'Batches on hand, oldest first',
          columns: [
            col('product', 'Product'),
            col('category', 'Category'),
            col('made_on', 'Made', 'date'),
            col('expires_on', 'Best before', 'date'),
            col('status', 'Status'),
            col('qty', 'Qty', 'num'),
            col('value', 'Value', 'money'),
          ],
          rows,
          totals: { product: 'Total', qty: sum(rows, 'qty'), value: sum(rows, 'value') },
        },
      ],
      notes: ['Only products with a shelf life are tracked. Sales and waste use the oldest batch first.', 'Expired stock is offered as waste at End of Day.'],
    };
  },
  stock(p, range) {
    const where = ['COALESCE(m.business_date, date(m.created_at)) BETWEEN ? AND ?'],
      args = [range.from, range.to];
    if (outletList(p).length) where.push(`m.outlet_id IN (${outletList(p).join(',')})`);
    if (p.kind && STOCK_KINDS[p.kind]) {
      where.push('m.kind = ?');
      args.push(p.kind);
    }
    const rows = db
      .prepare(
        `SELECT m.created_at AS at, COALESCE(m.business_date, '') AS day, p.name AS product, m.kind, m.qty, COALESCE(m.reason, '') AS reason,
        m.order_id, COALESCE(m.created_by, '') AS by, m.late FROM stock_movements m JOIN products p ON p.id = m.product_id
      WHERE ${where.join(' AND ')} ORDER BY m.id DESC LIMIT 2000`,
      )
      .all(...args)
      .map(r => ({ ...r, kind: STOCK_KINDS[r.kind] + (r.late ? ' (late)' : '') }));
    const totals = Object.entries(STOCK_KINDS)
      .map(([k, label]) => ({
        kind: label,
        qty: round2(db.prepare(`SELECT COALESCE(SUM(m.qty), 0) AS q FROM stock_movements m WHERE m.kind = ? AND ${where[0]}`).get(k, range.from, range.to).q),
      }))
      .filter(t => t.qty);
    return {
      kpis: totals.slice(0, 4).map(t => ({ label: t.kind, value: t.qty, fmt: 'num' })),
      tables: [
        { title: 'Totals by type', columns: [col('kind', 'Type'), col('qty', 'Qty (+ in / − out)', 'num')], rows: totals },
        {
          title: 'Movements',
          columns: [
            col('at', 'When', 'datetime'),
            col('product', 'Product'),
            col('kind', 'Type'),
            col('qty', 'Qty', 'num'),
            col('reason', 'Reason'),
            col('order_id', 'Order', 'int'),
            col('by', 'By'),
          ],
          rows,
        },
      ],
    };
  },
};
