import { noPoFigures } from '../../inventory/home.js';
import { supplierBalance } from '../../inventory/suppliers.js';
import { db } from '../../../db.js';
import { PAY_LABEL, autoTotals, col, groupBy, ncol, outletSql, sum } from '../../../lib/report-filters.js';
import { addDaysStr, today } from '../../../lib/dates.js';
import { r3, round2 } from '../../../lib/money.js';
import { purchaseReport } from './common.js';

export const purchasesReports = {
  inv_no_po(p, range) {
    const ROUTE = {
      po: 'With a PO',
      urgent: 'Approved supplier, urgent',
      daily: 'Daily supplier',
      local: 'Local market',
      unlisted: 'Not an approved supplier',
      direct: 'Approved supplier, PO rule off',
    };
    const bills = db
      .prepare(
        `SELECT p.*, s.name AS supplier FROM purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE p.kind = 'purchase' AND p.void = 0 AND p.bill_date BETWEEN ? AND ? ${outletSql(p, 'p.outlet_id')} ORDER BY p.bill_date, p.id`,
      )
      .all(range.from, range.to);
    const noPo = bills.filter(b => !b.po_id),
      total = sum(bills, 'total'),
      value = sum(noPo, 'total');
    const label = b => ROUTE[b.route] || 'Before this rule';
    const days = Math.round((new Date(range.to) - new Date(range.from)) / 86400000) + 1;
    const before = noPoFigures(addDaysStr(range.from, -days), addDaysStr(range.from, -1), p.outlet && p.outlet !== 'all' ? p.outlet : null);
    const share = total ? round2((value / total) * 100) : 0;
    const group = (rows, key, head) =>
      [...groupBy(rows, key)].map(([k, rs]) => ({ [head]: k, bills: rs.length, value: sum(rs, 'total') })).sort((a, b) => b.value - a.value);
    const money3 = head => [
      col(head, head === 'route' ? 'Route' : head === 'supplier' ? 'Supplier' : 'Saved by'),
      col('bills', 'Bills', 'int'),
      col('value', 'Value', 'money'),
    ];
    const ids = noPo.map(b => b.id);
    const lines = ids.length
      ? db
          .prepare(
            `SELECT pi.material_id, pi.qty, pi.amount, m.name, m.unit, m.supplier1_id, m.supplier2_id, p.supplier_id, s.name AS supplier, p.bill_date, p.bill_no, p.id AS bill FROM purchase_items pi
      JOIN materials m ON m.id = pi.material_id JOIN purchases p ON p.id = pi.purchase_id JOIN suppliers s ON s.id = p.supplier_id WHERE p.id IN (${ids.join(',')})`,
          )
          .all()
      : [];
    const byItem = [...groupBy(lines, l => l.material_id)]
      .map(([, ls]) => ({ name: ls[0].name, unit: ls[0].unit, qty: r3(ls.reduce((a, l) => a + l.qty, 0)), value: sum(ls, 'amount') }))
      .sort((a, b) => b.value - a.value);
    const offList = db
      .prepare(
        `SELECT p.bill_date AS day, COALESCE(p.bill_no, '#' || p.id) AS bill, s.name AS supplier, m.name, pi.amount AS value, p.created_by AS by_name FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id
      JOIN materials m ON m.id = pi.material_id JOIN suppliers s ON s.id = p.supplier_id WHERE p.kind = 'purchase' AND p.void = 0 AND p.bill_date BETWEEN ? AND ? ${outletSql(p, 'p.outlet_id')}
      AND (m.supplier1_id IS NOT NULL OR m.supplier2_id IS NOT NULL) AND p.supplier_id IS NOT m.supplier1_id AND p.supplier_id IS NOT m.supplier2_id ORDER BY p.bill_date`,
      )
      .all(range.from, range.to);
    const late = db
      .prepare(
        `SELECT po.id, date(po.created_at) AS day, s.name AS supplier, po.raised_by, po.approved_by, CAST(ROUND((julianday(MIN(p.created_at)) - julianday(po.created_at)) * 1440) AS INTEGER) AS minutes
      FROM purchase_orders po JOIN purchases p ON p.po_id = po.id JOIN suppliers s ON s.id = po.supplier_id WHERE p.void = 0 AND date(po.created_at) BETWEEN ? AND ? ${outletSql(p, 'po.outlet_id')} GROUP BY po.id HAVING minutes <= 30 ORDER BY po.id`,
      )
      .all(range.from, range.to)
      .map(r => ({ ...r, no: `PO-${r.id}` }));
    return {
      kpis: [
        { label: 'Bills without a PO', value: noPo.length, fmt: 'int' },
        { label: 'Value without a PO', value, fmt: 'money' },
        { label: 'Share of all purchases', value: share, fmt: 'pct' },
        { label: 'Same days before: share', value: before.share, fmt: 'pct' },
        { label: 'Same days before: value', value: before.no_po_value, fmt: 'money' },
        { label: 'POs raised shortly before receipt', value: late.length, fmt: 'int' },
      ],
      tables: [
        {
          title: 'By route',
          columns: money3('route'),
          rows: group(
            noPo.map(b => ({ ...b, route_name: label(b) })),
            b => b.route_name,
            'route',
          ),
        },
        { title: 'By supplier', columns: money3('supplier'), rows: group(noPo, b => b.supplier, 'supplier') },
        {
          title: 'By item',
          columns: [col('name', 'Item'), col('unit', 'Unit'), ncol('qty', 'Quantity', 'num'), col('value', 'Value before GST', 'money')],
          rows: byItem,
        },
        { title: 'By person', columns: money3('created_by'), rows: group(noPo, b => b.created_by || '', 'created_by') },
        {
          title: 'Bought away from approved suppliers',
          columns: [
            col('day', 'Date', 'date'),
            col('bill', 'Bill'),
            col('supplier', 'Supplier'),
            col('name', 'Item'),
            col('value', 'Value before GST', 'money'),
            col('by_name', 'Saved by'),
          ],
          rows: offList,
        },
        {
          title: 'POs raised shortly before receipt',
          columns: [
            col('no', 'PO'),
            col('day', 'Date', 'date'),
            col('supplier', 'Supplier'),
            col('raised_by', 'Raised by'),
            col('approved_by', 'Approved by'),
            ncol('minutes', 'Minutes before receipt', 'int'),
          ],
          rows: late,
        },
      ],
      notes: [
        'Bills saved before the PO rule show as "Before this rule".',
        'A PO counts as raised shortly before receipt when its goods were first received within 30 minutes.',
      ],
    };
  },
  inv_purchases(p, range) {
    return purchaseReport(p, range, 'purchase');
  },
  inv_returns(p, range) {
    return purchaseReport(p, range, 'return');
  },
  inv_supplier_pay(p, range) {
    const rows = db
      .prepare(
        `SELECT sp.*, s.name AS supplier, pu.bill_no FROM supplier_payments sp JOIN suppliers s ON s.id = sp.supplier_id LEFT JOIN purchases pu ON pu.id = sp.purchase_id
      WHERE sp.paid_on BETWEEN ? AND ? ${outletSql(p, 'sp.outlet_id')} ORDER BY sp.paid_on, sp.id`,
      )
      .all(range.from, range.to)
      .map(r => ({
        day: r.paid_on,
        supplier: r.supplier,
        bill: r.bill_no || (r.purchase_id ? `#${r.purchase_id}` : 'On account'),
        method: PAY_LABEL[r.method] || r.method,
        ref: r.ref || '',
        amount: r.amount,
        by: r.created_by || '',
      }));
    const cols = [
      col('day', 'Date', 'date'),
      col('supplier', 'Supplier'),
      col('bill', 'Bill'),
      col('method', 'Paid by'),
      col('ref', 'Reference'),
      col('amount', 'Amount', 'money'),
      col('by', 'By'),
    ];
    const per = [...groupBy(rows, r => r.supplier)].map(([supplier, rs]) => ({ supplier, payments: rs.length, amount: sum(rs, 'amount') }));
    return {
      kpis: [{ label: 'Paid to suppliers', value: sum(rows, 'amount'), fmt: 'money' }],
      tables: [
        {
          title: 'By supplier',
          columns: [col('supplier', 'Supplier'), col('payments', 'Payments', 'int'), col('amount', 'Amount', 'money')],
          rows: per,
          totals: { supplier: 'Total', payments: rows.length, amount: sum(rows, 'amount') },
        },
        { title: 'Supplier payments', columns: cols, rows, totals: autoTotals(cols, rows) },
      ],
    };
  },
  inv_dues() {
    const sup = db
      .prepare('SELECT * FROM suppliers ORDER BY name')
      .all()
      .map(s => {
        const bills = db.prepare("SELECT COALESCE(SUM(total), 0) AS v FROM purchases WHERE supplier_id = ? AND kind = 'purchase' AND void = 0").get(s.id).v;
        const rets = db.prepare("SELECT COALESCE(SUM(total), 0) AS v FROM purchases WHERE supplier_id = ? AND kind = 'return' AND void = 0").get(s.id).v;
        const paid = db.prepare('SELECT COALESCE(SUM(amount), 0) AS v FROM supplier_payments WHERE supplier_id = ?').get(s.id).v;
        return {
          supplier: s.name,
          opening: s.opening_balance,
          bills: round2(bills),
          returns: round2(rets),
          paid: round2(paid),
          balance: supplierBalance(s.id),
        };
      })
      .filter(r => r.opening || r.bills || r.paid);
    const scols = [
      col('supplier', 'Supplier'),
      col('opening', 'Opening', 'money'),
      col('bills', 'Bills', 'money'),
      col('returns', 'Returns', 'money'),
      col('paid', 'Paid', 'money'),
      col('balance', 'To pay', 'money'),
    ];
    const t = today();
    const bills = db
      .prepare(
        `SELECT p.*, s.name AS supplier FROM purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE p.kind = 'purchase' AND p.void = 0 AND p.total - p.paid > 0.009 ORDER BY p.bill_date`,
      )
      .all()
      .map(b => ({
        supplier: b.supplier,
        bill: b.bill_no || `#${b.id}`,
        day: b.bill_date,
        due: b.due_date || '',
        total: b.total,
        paid: b.paid,
        balance: round2(b.total - b.paid),
        overdue: b.due_date && b.due_date < t ? Math.round((Date.parse(t) - Date.parse(b.due_date)) / 864e5) : 0,
      }));
    const bcols = [
      col('supplier', 'Supplier'),
      col('bill', 'Bill'),
      col('day', 'Bill date', 'date'),
      col('due', 'Due', 'date'),
      col('total', 'Total', 'money'),
      col('paid', 'Paid', 'money'),
      col('balance', 'Balance', 'money'),
      ncol('overdue', 'Days overdue', 'int'),
    ];
    return {
      kpis: [
        { label: 'Owed to suppliers', value: sum(sup, 'balance'), fmt: 'money' },
        { label: 'Unpaid bills', value: bills.length, fmt: 'int' },
      ],
      tables: [
        { title: 'Supplier balances', columns: scols, rows: sup, totals: autoTotals(scols, sup) },
        { title: 'Unpaid purchase bills', columns: bcols, rows: bills, totals: autoTotals(bcols, bills) },
      ],
      notes: ['Balances are as of now; the period does not apply.'],
    };
  },
};
