import { autoTotals, basisDate, col, groupBy, multiOutlet, ncol, orderScope, otypeOf, outletSql, sum } from '../../../lib/report-filters.js';
import { db, getSettings } from '../../../db.js';
import { round2, r3 } from '../../../lib/money.js';
import { deps } from '../deps.js';

// Taxable lines for GST reports: older invoices without per-line rates use the invoice's effective rate.
export function gstLines(p, range) {
  const { where, args } = orderScope(p, range);
  return db
    .prepare(
      `SELECT o.id AS order_id, ${basisDate(p)} AS day, o.total AS invoice_value, c.name AS customer, c.gstin,
      i.qty, i.line_total, COALESCE(i.hsn, (SELECT hsn FROM products WHERE id = i.product_id)) AS hsn,
      COALESCE(i.tax_rate, CASE WHEN o.subtotal - o.discount > 0 THEN ROUND(o.tax * 100.0 / (o.subtotal - o.discount), 2) ELSE 0 END) AS rate,
      i.tax_amount, o.subtotal, o.discount, o.tax AS order_tax, o.tax_inclusive
    FROM orders o JOIN order_items i ON i.order_id = o.id LEFT JOIN customers c ON c.id = o.customer_id WHERE ${where}`,
    )
    .all(...args)
    .map(l => {
      const share = l.subtotal ? (l.discount * l.line_total) / l.subtotal : 0;
      const taxable = round2(l.line_total - share - (l.tax_inclusive ? l.tax_amount || 0 : 0));
      return { ...l, hsn: l.hsn || getSettings().default_hsn || null, taxable, tax: l.tax_amount ?? round2((taxable * l.rate) / 100) };
    });
}
// Bills on the chosen basis, with the money worked out the same way everywhere.
export function orderRows(p, range) {
  const { where, args } = orderScope(p, range);
  return db
    .prepare(
      `SELECT o.*, ${basisDate(p)} AS day, strftime('%H:%M', o.created_at) AS time, c.name AS cust_name, c.phone AS cust_phone,
      (o.subtotal - o.discount - CASE WHEN o.tax_inclusive = 1 THEN o.tax ELSE 0 END) AS net
    FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE ${where} ORDER BY day, o.created_at, o.id`,
    )
    .all(...args)
    .map(o => ({
      ...o,
      net: round2(o.net),
      my_amount: round2(o.net + o.discount),
      otype: otypeOf(o),
      bill: o.invoice_no || `#${o.id}`,
      customer: o.cust_name || o.bill_name || '',
      phone: o.cust_phone || o.bill_phone || '',
      balance: round2(o.total - o.paid),
    }));
}
// Money received per bill and method: Map(order id → { cash: 120, upi: 80 }).
export function payMap(ids) {
  const m = new Map();
  if (!ids.length) return m;
  for (const r of db
    .prepare(`SELECT order_id, method, SUM(amount) AS amount FROM payments WHERE order_id IN (${ids.join(',')}) GROUP BY order_id, method`)
    .all()) {
    const x = m.get(r.order_id) || {};
    x[r.method] = round2(r.amount);
    m.set(r.order_id, x);
  }
  return m;
}
// Each bill line with its share of the bill discount, taxable value, tax and category.
export function saleLines(p, range) {
  const { where, args } = orderScope(p, range);
  const hsnDefault = getSettings().default_hsn || '';
  return db
    .prepare(
      `SELECT o.id AS order_id, COALESCE(o.invoice_no, '#' || o.id) AS bill, ${basisDate(p)} AS day, o.created_at, strftime('%H', o.created_at) AS hour,
      o.taken_by, o.type, o.fulfillment, o.tab_id, o.platform, o.table_label, o.bill_kind, o.status, o.outlet_id, o.tax_inclusive, o.subtotal, o.discount,
      COALESCE(c.name, o.bill_name, '') AS customer, COALESCE(c.phone, o.bill_phone, '') AS phone,
      i.product_id, i.name, i.qty, i.unit_price, i.line_total, i.details, i.tax_amount, pr.code,
      COALESCE(i.tax_rate, CASE WHEN o.subtotal - o.discount > 0 THEN ROUND(o.tax * 100.0 / (o.subtotal - o.discount), 2) ELSE 0 END) AS rate,
      COALESCE(i.hsn, pr.hsn) AS hsn,
      COALESCE(pr.category, CASE WHEN i.details LIKE '%"kind":"cake"%' THEN 'Custom cakes' WHEN i.details LIKE '%"kind":"cake_addon"%' THEN 'Cake add-ons' ELSE 'Other' END) AS category
    FROM orders o JOIN order_items i ON i.order_id = o.id LEFT JOIN products pr ON pr.id = i.product_id LEFT JOIN customers c ON c.id = o.customer_id
    WHERE ${where} ORDER BY day, o.created_at, o.id, i.id`,
    )
    .all(...args)
    .map(l => {
      const share = l.subtotal ? round2((l.discount * l.line_total) / l.subtotal) : 0;
      const taxable = round2(l.line_total - share - (l.tax_inclusive ? l.tax_amount || 0 : 0));
      const tax = l.tax_amount != null ? round2(l.tax_amount) : round2((taxable * l.rate) / 100);
      return { ...l, otype: otypeOf(l), share, taxable, tax, value: round2(taxable + share), total: round2(taxable + tax), hsn: l.hsn || hsnDefault };
    });
}
// Purchase bills (or purchase returns) with tax, by supplier and by material.
export function purchaseReport(p, range, kind) {
  const ps = db
    .prepare(
      `SELECT p.*, s.name AS supplier, s.gstin, o.name AS outlet FROM purchases p JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN outlets o ON o.id = p.outlet_id
    WHERE p.kind = ? AND p.void = 0 AND p.bill_date BETWEEN ? AND ? ${outletSql(p, 'p.outlet_id')} ORDER BY p.bill_date, p.id`,
    )
    .all(kind, range.from, range.to);
  const ret = kind === 'return';
  const rows = ps.map(x => ({
    day: x.bill_date,
    bill: x.bill_no || `#${x.id}`,
    against: ret && x.return_of ? db.prepare('SELECT bill_no FROM purchases WHERE id = ?').get(x.return_of)?.bill_no || `#${x.return_of}` : '',
    supplier: x.supplier,
    gstin: x.gstin || '',
    outlet: x.outlet,
    subtotal: x.subtotal,
    tax: x.tax,
    cartage: x.cartage,
    total: x.total,
    paid: x.paid,
    balance: round2(x.total - x.paid),
    due: x.due_date || '',
    notes: x.notes || '',
  }));
  const cols = [
    col('day', 'Bill date', 'date'),
    col('bill', ret ? 'Return no.' : 'Bill no.'),
    ...(ret ? [col('against', 'Against bill')] : []),
    col('supplier', 'Supplier'),
    col('gstin', 'GSTIN'),
    ...(multiOutlet() ? [col('outlet', 'Outlet')] : []),
    col('subtotal', 'Before tax', 'money'),
    col('tax', 'Tax', 'money'),
    ...(ret ? [] : [col('cartage', 'Cartage', 'money')]),
    col('total', 'Total', 'money'),
    ...(ret ? [col('notes', 'Reason')] : [col('paid', 'Paid', 'money'), col('balance', 'Balance', 'money'), col('due', 'Due', 'date')]),
  ];
  const ids = ps.map(x => x.id);
  const items = ids.length
    ? db
        .prepare(
          `SELECT pi.*, m.name, m.unit, m.category FROM purchase_items pi JOIN materials m ON m.id = pi.material_id WHERE pi.purchase_id IN (${ids.join(',')})`,
        )
        .all()
    : [];
  const byMat = [...groupBy(items, i => i.material_id)]
    .map(([, is]) => {
      const qty = r3(is.reduce((a, i) => a + i.qty, 0)),
        amount = sum(is, 'amount');
      return {
        name: is[0].name,
        category: is[0].category,
        unit: is[0].unit,
        qty,
        amount,
        tax: sum(is, 'tax'),
        avg: qty ? round2(amount / qty) : 0,
        min: Math.min(...is.map(i => i.rate)),
        max: Math.max(...is.map(i => i.rate)),
      };
    })
    .sort((a, b) => b.amount - a.amount);
  const mcols = [
    col('name', 'Material'),
    col('category', 'Category'),
    col('unit', 'Unit'),
    ncol('qty', 'Qty', 'num'),
    ncol('avg', 'Average rate', 'money'),
    ncol('min', 'Lowest rate', 'money'),
    ncol('max', 'Highest rate', 'money'),
    col('amount', 'Before tax', 'money'),
    col('tax', 'Tax', 'money'),
  ];
  const bySup = [...groupBy(rows, r => r.supplier)]
    .map(([supplier, rs]) => ({ supplier, bills: rs.length, subtotal: sum(rs, 'subtotal'), tax: sum(rs, 'tax'), total: sum(rs, 'total') }))
    .sort((a, b) => b.total - a.total);
  const scols = [
    col('supplier', 'Supplier'),
    col('bills', ret ? 'Returns' : 'Bills', 'int'),
    col('subtotal', 'Before tax', 'money'),
    col('tax', 'Tax', 'money'),
    col('total', 'Total', 'money'),
  ];
  const rates = new Map();
  for (const i of items) {
    const r = rates.get(i.tax_rate) || { rate: i.tax_rate, taxable: 0, tax: 0 };
    r.taxable = round2(r.taxable + i.amount);
    r.tax = round2(r.tax + i.tax);
    rates.set(i.tax_rate, r);
  }
  const tr = [...rates.values()].sort((a, b) => a.rate - b.rate).map(r => ({ ...r, label: `${r.rate}%` }));
  return {
    kpis: [
      { label: ret ? 'Returned to suppliers' : 'Purchases', value: sum(rows, 'total'), fmt: 'money' },
      { label: 'Input tax', value: sum(rows, 'tax'), fmt: 'money' },
      { label: ret ? 'Returns' : 'Bills', value: rows.length, fmt: 'int' },
    ],
    tables: [
      { title: ret ? 'Purchase returns' : 'Purchase bills', columns: cols, rows, totals: autoTotals(cols, rows) },
      { title: 'By supplier', columns: scols, rows: bySup, totals: autoTotals(scols, bySup) },
      { title: 'By material', columns: mcols, rows: byMat, totals: autoTotals(mcols, byMat) },
      {
        title: 'Tax by rate',
        columns: [col('label', 'GST rate'), col('taxable', 'Taxable', 'money'), col('tax', 'Tax', 'money')],
        rows: tr,
        totals: { label: 'Total', taxable: sum(tr, 'taxable'), tax: sum(tr, 'tax') },
      },
    ],
  };
}
