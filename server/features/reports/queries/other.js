import { cancelSlips, CANCEL_SLIP_COLS } from '../../kitchen/service.js';
import { db } from '../../../db.js';
import { autoTotals, col, sum } from '../../../lib/report-filters.js';

export const otherReports = {
  delivery(p, range) {
    const where = ["o.fulfillment = 'delivery'", "o.status IN ('open','ready')", 'o.pickup_date BETWEEN ? AND ?'],
      args = [range.from, range.to];
    if (['order', 'wholesale'].includes(p.type)) {
      where.push('o.type = ?');
      args.push(p.type);
    }
    const rows = db
      .prepare(
        `SELECT o.id, o.pickup_date AS day, COALESCE(o.pickup_window, '') AS window, c.name AS customer, c.phone, o.delivery_address AS address,
        (SELECT GROUP_CONCAT(CASE WHEN qty = CAST(qty AS INTEGER) THEN CAST(qty AS INTEGER) ELSE qty END || '× ' || name, ', ') FROM order_items WHERE order_id = o.id) AS items,
        o.type, CASE WHEN o.type = 'wholesale' THEN 0 ELSE MAX(0, o.total - o.paid) END AS collect, o.notes, o.storage_spot AS spot
      FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE ${where.join(' AND ')}
      ORDER BY o.pickup_date, CASE WHEN o.pickup_window IS NULL OR o.pickup_window = '' THEN 1 ELSE 0 END, o.pickup_window, o.id`,
      )
      .all(...args)
      .map((r, i) => ({ stop: i + 1, ...r, collect: r.type === 'wholesale' ? 'On account' : r.collect, boxes: '', received: '' }));
    return {
      kpis: [
        { label: 'Stops', value: rows.length, fmt: 'int' },
        {
          label: 'Cash to collect',
          value: sum(
            rows.filter(r => typeof r.collect === 'number'),
            'collect',
          ),
          fmt: 'money',
        },
      ],
      tables: [
        {
          title: 'Route',
          driver: true,
          columns: [
            col('stop', 'Stop', 'int'),
            col('day', 'Date', 'date'),
            col('window', 'Window'),
            col('customer', 'Customer'),
            col('phone', 'Phone'),
            col('address', 'Address'),
            col('items', 'Items'),
            col('collect', 'Collect', 'money'),
            col('boxes', 'Boxes'),
            col('received', 'Received by (sign · time)'),
          ],
          rows,
        },
      ],
    };
  },
  kot_slips(p, range) {
    const rows = cancelSlips(p, range),
      columns = CANCEL_SLIP_COLS();
    return {
      kpis: [
        { label: 'Cancel KOT lines', value: rows.length, fmt: 'int' },
        { label: 'Qty cancelled', value: sum(rows, 'qty'), fmt: 'num' },
      ],
      tables: [{ title: 'Cancel KOTs printed', columns, rows, totals: autoTotals(columns, rows) }],
    };
  },
};
