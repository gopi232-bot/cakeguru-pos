import { cancelSlips, CANCEL_SLIP_COLS } from '../../kitchen/service.js';
import { zReport } from '../../day-close/service.js';
import { orderRows } from './common.js';
import { db } from '../../../db.js';
import { autoTotals, basisDate, col, groupBy, ncol, orderScope, outletSql, periodCol, periodOf, sum } from '../../../lib/report-filters.js';
import { round2 } from '../../../lib/money.js';
import { minutesBetween } from '../../../lib/dates.js';

export const controlReports = {
  cancelled(p, range) {
    const ords = orderRows({ ...p, status: 'cancelled' }, range);
    const outletName = new Map(
      db
        .prepare('SELECT id, name FROM outlets')
        .all()
        .map(o => [o.id, o.name]),
    );
    const refunds = new Map(
      ords.length
        ? db
            .prepare(`SELECT order_id, SUM(-amount) AS r FROM payments WHERE amount < 0 AND order_id IN (${ords.map(o => o.id).join(',')}) GROUP BY order_id`)
            .all()
            .map(r => [r.order_id, round2(r.r)])
        : [],
    );
    const qty = new Map(
      ords.length
        ? db
            .prepare(`SELECT order_id, SUM(qty) AS q FROM order_items WHERE order_id IN (${ords.map(o => o.id).join(',')}) GROUP BY order_id`)
            .all()
            .map(r => [r.order_id, r.q])
        : [],
    );
    const per = p.period || 'day';
    const byDay = [...groupBy(ords, o => `${periodOf(o.day, per)}|${outletName.get(o.outlet_id) || '—'}`)].map(([k, os]) => {
      const [period, outlet] = k.split('|');
      return { period, outlet, bills: os.length, qty: round2(os.reduce((s, o) => s + (qty.get(o.id) || 0), 0)), amount: sum(os, 'total') };
    });
    const rows = ords.map(o => ({
      id: o.id,
      bill: o.bill,
      day: o.day,
      otype: o.otype,
      customer: o.customer,
      biller: o.taken_by || '',
      total: o.total,
      refunded: refunds.get(o.id) || 0,
      kept: round2(o.paid),
      at: o.cancelled_at || '',
      by: o.cancelled_by || '',
      reason: o.cancel_reason || '',
    }));
    const c1 = [periodCol('period', per), col('outlet', 'Outlet'), col('bills', 'Bills', 'int'), col('qty', 'Items', 'num'), col('amount', 'Amount', 'money')];
    const c2 = [
      col('bill', 'Order'),
      col('day', 'Ordered', 'date'),
      col('otype', 'Order type'),
      col('customer', 'Customer'),
      col('biller', 'Taken by'),
      col('total', 'Bill total', 'money'),
      col('refunded', 'Refunded', 'money'),
      col('kept', 'Kept (deposit)', 'money'),
      col('at', 'Cancelled at', 'datetime'),
      col('by', 'Cancelled by'),
      col('reason', 'Reason'),
    ];
    return {
      kpis: [
        { label: 'Cancelled bills', value: ords.length, fmt: 'int' },
        { label: 'Amount', value: sum(ords, 'total'), fmt: 'money' },
        { label: 'Refunded', value: sum(rows, 'refunded'), fmt: 'money' },
      ],
      tables: [
        { title: 'Cancellations by day', columns: c1, rows: byDay, totals: autoTotals(c1, byDay) },
        { title: 'Cancelled bills', columns: c2, rows: rows.map(r => ({ ...r, order_id: r.id })), totals: autoTotals(c2, rows) },
      ],
    };
  },
  estimates(p, range) {
    const rows = db
      .prepare(`SELECT * FROM estimates WHERE status != 'converted' AND business_date BETWEEN ? AND ? ${outletSql(p, 'outlet_id')} ORDER BY id DESC`)
      .all(range.from, range.to)
      .map(e => ({
        at: e.created_at,
        no: e.estimate_no,
        kind: e.kind,
        status: e.status,
        amount: e.total,
        by: e.taken_by || '',
        decided_by: e.decided_by || '',
        reason: e.reason || '',
      }));
    const c = [
      col('at', 'Made', 'datetime'),
      ncol('no', 'Estimate no.', 'int'),
      col('kind', 'Kind'),
      col('status', 'Status'),
      col('amount', 'Amount', 'money'),
      col('by', 'Biller'),
      col('decided_by', 'Decided by'),
      col('reason', 'Reason'),
    ];
    return {
      kpis: [
        { label: 'Estimates', value: rows.length, fmt: 'num' },
        { label: 'Value', value: sum(rows, 'amount'), fmt: 'money' },
      ],
      tables: [{ title: 'Estimates not billed', columns: c, rows, totals: autoTotals(c, rows) }],
    };
  },
  kot_cancels(p, range) {
    const rows = db
      .prepare(
        `SELECT ti.*, t.label AS table_label, t.outlet_id, t.opened_by, COALESCE(o.invoice_no, '') AS bill FROM tab_items ti JOIN tabs t ON t.id = ti.tab_id LEFT JOIN orders o ON o.id = t.order_id
      WHERE ti.void = 1 AND date(ti.added_at) BETWEEN ? AND ? ${outletSql(p, 't.outlet_id')} ORDER BY ti.added_at`,
      )
      .all(range.from, range.to)
      .map(r => ({
        at: r.added_at,
        table: r.table_label,
        bill: r.bill,
        name: r.name,
        qty: r.qty,
        price: r.unit_price,
        amount: round2(r.qty * r.unit_price),
        added_by: r.added_by || '',
        void_by: r.void_by || '',
        reason: r.void_reason || '',
      }));
    const kots = cancelSlips(p, range);
    const c1 = [
      col('at', 'Sent', 'datetime'),
      col('table', 'Table'),
      col('bill', 'Bill no.'),
      col('name', 'Item'),
      col('qty', 'Qty', 'num'),
      ncol('price', 'Price', 'money'),
      col('amount', 'Amount', 'money'),
      col('added_by', 'Ordered by'),
      col('void_by', 'Cancelled by'),
      col('reason', 'Reason'),
    ];
    const c2 = CANCEL_SLIP_COLS();
    return {
      kpis: [
        { label: 'Items cancelled', value: sum(rows, 'qty'), fmt: 'num' },
        { label: 'Value', value: sum(rows, 'amount'), fmt: 'money' },
      ],
      tables: [
        { title: 'Items cancelled after KOT', columns: c1, rows, totals: autoTotals(c1, rows) },
        { title: 'Cancel KOTs printed', columns: c2, rows: kots, totals: autoTotals(c2, kots) },
      ],
    };
  },
  reprints(p, range) {
    const rows = orderRows(p, range)
      .filter(o => o.bill_prints > 1)
      .map(o => ({
        id: o.id,
        bill: o.bill,
        day: o.day,
        time: o.time,
        biller: o.taken_by || '',
        total: o.total,
        prints: o.bill_prints,
        copies: o.bill_prints - 1,
      }));
    const cols = [
      col('bill', 'Bill no.'),
      col('day', 'Date', 'date'),
      col('time', 'Time'),
      col('biller', 'Biller'),
      ncol('total', 'Bill total', 'money'),
      col('prints', 'Times printed', 'int'),
      col('copies', 'Duplicate copies', 'int'),
    ];
    return {
      kpis: [
        { label: 'Bills reprinted', value: rows.length, fmt: 'int' },
        { label: 'Duplicate copies', value: sum(rows, 'copies'), fmt: 'int' },
      ],
      tables: [{ title: 'Reprinted bills', columns: cols, rows: rows.map(r => ({ ...r, order_id: r.id })), totals: autoTotals(cols, rows) }],
    };
  },
  drawers(p, range) {
    const rows = db
      .prepare(`SELECT id FROM drawer_sessions WHERE date(opened_at) BETWEEN ? AND ? ${outletSql(p, 'outlet_id')} ORDER BY id`)
      .all(range.from, range.to)
      .map(r => {
        const z = zReport(r.id);
        return {
          id: z.id,
          opened: z.opened_at,
          closed: z.closed_at || 'open',
          by: [z.opened_by, z.closed_by].filter(Boolean).join(' → '),
          sales: z.sales.total,
          float: z.cash.float,
          cash_sales: z.cash.sales,
          refunds: z.cash.refunds,
          paid_in: z.cash.paid_in,
          paid_out: z.cash.paid_out,
          expected: z.cash.expected,
          counted: z.counted,
          over_short: z.difference,
        };
      });
    return {
      kpis: [
        { label: 'Drawers', value: rows.length, fmt: 'int' },
        { label: 'Over / short', value: sum(rows, 'over_short'), fmt: 'money' },
      ],
      tables: [
        {
          title: 'Drawer sessions',
          columns: [
            col('id', '#', 'int'),
            col('opened', 'Opened', 'datetime'),
            col('closed', 'Closed', 'datetime'),
            col('by', 'By'),
            col('sales', 'Total sales', 'money'),
            col('float', 'Float', 'money'),
            col('cash_sales', 'Cash taken', 'money'),
            col('refunds', 'Cash refunds', 'money'),
            col('paid_in', 'Paid in', 'money'),
            col('paid_out', 'Paid out', 'money'),
            col('expected', 'Expected', 'money'),
            col('counted', 'Counted', 'money'),
            col('over_short', 'Over / short', 'money'),
          ],
          rows,
          totals: {
            id: null,
            by: 'Total',
            sales: sum(rows, 'sales'),
            cash_sales: sum(rows, 'cash_sales'),
            refunds: sum(rows, 'refunds'),
            paid_in: sum(rows, 'paid_in'),
            paid_out: sum(rows, 'paid_out'),
            over_short: sum(rows, 'over_short'),
          },
        },
      ],
    };
  },
  audit(p, range) {
    const ACTION = {
      print: 'First print',
      reprint: 'Reprint',
      cancel: 'Cancelled after print / KOT',
      payment_method: 'Payment method changed',
      payment_added: 'Payment added after print',
      item_void: 'Item taken off after KOT',
      table_void: 'Table cancelled after KOT',
      waive: 'Waived off',
      return: 'Sales return',
    };
    const want = p.action && ACTION[p.action] ? [p.action] : Object.keys(ACTION).filter(a => a !== 'print');
    const rows = db
      .prepare(
        `SELECT a.*, COALESCE(o.invoice_no, CASE WHEN o.id IS NULL THEN '' ELSE '#' || o.id END) AS bill, COALESCE(o.outlet_id, t.outlet_id) AS outlet_id, t.label AS table_label
      FROM order_audit a LEFT JOIN orders o ON o.id = a.order_id LEFT JOIN tabs t ON t.id = a.tab_id
      WHERE date(a.at) BETWEEN ? AND ? AND a.action IN (${want.map(() => '?').join(',')}) ${outletSql(p, 'COALESCE(o.outlet_id, t.outlet_id)')} ORDER BY a.id`,
      )
      .all(range.from, range.to, ...want)
      .map(a => ({
        order_id: a.order_id,
        at: a.at,
        bill: a.bill || '',
        table: a.table_label || '',
        action: ACTION[a.action] || a.action,
        item: a.item || '',
        old: a.old_value ?? '',
        now: a.new_value ?? '',
        by: a.by || '',
        reason: a.reason || '',
      }));
    const cols = [
      col('at', 'When', 'datetime'),
      col('bill', 'Bill'),
      col('table', 'Table'),
      col('action', 'Change'),
      col('item', 'Item / payment'),
      col('old', 'Old value'),
      col('now', 'New value'),
      col('by', 'By / approved by'),
      col('reason', 'Reason'),
    ];
    const byAction = [...groupBy(rows, r => r.action)].map(([action, rs]) => ({ action, count: rs.length }));
    const byPerson = [...groupBy(rows, r => r.by || '—')]
      .map(([by, rs]) => ({ by, count: rs.length, kinds: [...new Set(rs.map(r => r.action))].join(', ') }))
      .sort((a, b) => b.count - a.count);
    return {
      kpis: [
        { label: 'Changes', value: rows.length, fmt: 'int' },
        { label: 'Reprints', value: rows.filter(r => r.action === 'Reprint').length, fmt: 'int' },
      ],
      tables: [
        { title: 'By change', columns: [col('action', 'Change'), col('count', 'Count', 'int')], rows: byAction },
        { title: 'By person', columns: [col('by', 'Person'), col('count', 'Changes', 'int'), col('kinds', 'What')], rows: byPerson },
        { title: 'Every change', columns: cols, rows },
      ],
    };
  },
  settlement(p, range) {
    const rows = orderRows(p, range)
      .filter(o => o.bill_kind !== 'return')
      .map(o => ({
        order_id: o.id,
        bill: o.bill,
        day: o.day,
        created: o.created_at,
        printed: o.first_printed_at || '',
        settled: o.settled_at || '',
        minutes: o.settled_at ? Math.round(minutesBetween(o.first_printed_at || o.created_at, o.settled_at)) : null,
        counter: o.counter || '',
        biller: o.taken_by || '',
        settled_by: o.settled_by || '',
        prints: o.bill_prints,
        total: o.total,
        balance: o.balance,
        status: o.settled_at ? 'Settled' : 'Not settled',
      }));
    const cols = [
      col('bill', 'Bill'),
      col('day', 'Date', 'date'),
      col('created', 'Made', 'datetime'),
      col('printed', 'First print', 'datetime'),
      col('settled', 'Settled', 'datetime'),
      ncol('minutes', 'Minutes to settle', 'num'),
      col('counter', 'Counter'),
      col('biller', 'Biller'),
      col('settled_by', 'Settled by'),
      ncol('prints', 'Prints', 'int'),
      col('total', 'Total', 'money'),
      col('balance', 'Balance', 'money'),
      col('status', 'Status'),
    ];
    const done = rows.filter(r => r.minutes != null);
    return {
      kpis: [
        { label: 'Settled', value: done.length, fmt: 'int' },
        { label: 'Not settled', value: rows.length - done.length, fmt: 'int' },
        { label: 'Average minutes', value: done.length ? round2(done.reduce((a, r) => a + r.minutes, 0) / done.length) : 0, fmt: 'num' },
      ],
      tables: [{ title: 'Bill settlement', columns: cols, rows, totals: autoTotals(cols, rows) }],
    };
  },
  nc_items(p, range) {
    const { where, args } = orderScope(p, range);
    const rows = db
      .prepare(
        `SELECT o.id AS order_id, COALESCE(o.invoice_no, '#' || o.id) AS bill, ${basisDate(p)} AS day, o.taken_by, o.table_label, i.name, i.qty, i.menu_price, i.nc_reason
      FROM order_items i JOIN orders o ON o.id = i.order_id WHERE ${where} AND i.nc_reason IS NOT NULL ORDER BY o.id`,
      )
      .all(...args)
      .map(r => ({ ...r, value: round2(r.qty * (r.menu_price || 0)), biller: r.taken_by || '', table: r.table_label || '' }));
    const cols = [
      col('bill', 'Bill'),
      col('day', 'Date', 'date'),
      col('table', 'Table'),
      col('name', 'Item'),
      col('qty', 'Qty', 'num'),
      ncol('menu_price', 'Menu price', 'money'),
      col('value', 'Value given', 'money'),
      col('nc_reason', 'Reason'),
      col('biller', 'Biller'),
    ];
    const byItem = [...groupBy(rows, r => r.name)]
      .map(([name, rs]) => ({ name, qty: sum(rs, 'qty'), value: sum(rs, 'value') }))
      .sort((a, b) => b.value - a.value);
    return {
      kpis: [
        { label: 'Items given free', value: sum(rows, 'qty'), fmt: 'num' },
        { label: 'Menu value', value: sum(rows, 'value'), fmt: 'money' },
      ],
      tables: [
        {
          title: 'By item',
          columns: [col('name', 'Item'), col('qty', 'Qty', 'num'), col('value', 'Value', 'money')],
          rows: byItem,
          totals: { name: 'Total', qty: sum(byItem, 'qty'), value: sum(byItem, 'value') },
        },
        { title: 'Non-chargeable items', columns: cols, rows, totals: autoTotals(cols, rows) },
      ],
    };
  },
};
