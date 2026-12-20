import { fmtQtyS } from '../../../lib/money.js';
import { orderRows, payMap, saleLines } from './common.js';
import { db, getSettings } from '../../../db.js';
import {
  DEFAULT_TIME_SLOTS,
  PAY_LABEL,
  addTo,
  autoTotals,
  col,
  groupBy,
  multiOutlet,
  ncol,
  outletList,
  outletSql,
  periodCol,
  periodOf,
  sum,
} from '../../../lib/report-filters.js';

export const billsReports = {
  orders(p, range) {
    const ords = orderRows(p, range);
    const pm = payMap(ords.map(o => o.id));
    const kotsOf = new Map();
    if (ords.length) {
      for (const k of db
        .prepare(
          `SELECT k.kot_no, k.order_id, t.order_id AS tab_order FROM kots k LEFT JOIN tabs t ON t.id = k.tab_id
        WHERE k.kind = 'new' AND (k.order_id IN (${ords.map(o => o.id).join(',')}) OR t.order_id IN (${ords.map(o => o.id).join(',')}))`,
        )
        .all()) {
        const id = k.order_id || k.tab_order;
        kotsOf.set(id, [...(kotsOf.get(id) || []), k.kot_no]);
      }
    }
    const outletName = new Map(
      db
        .prepare('SELECT id, name FROM outlets')
        .all()
        .map(o => [o.id, o.name]),
    );
    const rows = ords.map(o => {
      const pay = pm.get(o.id) || {};
      return {
        id: o.id,
        bill: o.bill,
        day: o.day,
        time: o.time,
        outlet: outletName.get(o.outlet_id) || '',
        biller: o.taken_by || '',
        otype: o.otype,
        table: o.table_label || '',
        status:
          o.status === 'cancelled'
            ? 'Cancelled'
            : o.bill_kind === 'return'
              ? 'Sales return'
              : o.bill_kind === 'comp'
                ? 'Complimentary'
                : o.bill_kind === 'due'
                  ? 'Due'
                  : o.status === 'fulfilled'
                    ? 'Done'
                    : o.status === 'ready'
                      ? 'Ready'
                      : 'Open',
        customer: o.customer,
        phone: o.phone,
        address: o.delivery_address || '',
        kots: (kotsOf.get(o.id) || []).join(', '),
        pay_mode:
          Object.entries(pay)
            .filter(([, v]) => v > 0)
            .map(([k]) => PAY_LABEL[k] || k)
            .join(' + ') || (o.paid > 0 ? '' : 'Not paid'),
        my_amount: o.my_amount,
        discount: o.discount,
        code: o.discount_code || '',
        net: o.net,
        delivery: o.delivery_charge,
        tax: o.tax,
        round_off: o.round_off,
        total: o.total,
        paid: o.paid,
        balance: o.balance,
        prints: o.bill_prints,
        reason: o.cancel_reason || o.comp_reason || '',
        counter: o.counter || '',
        pax: o.pax || null,
        served_by: o.served_by || '',
        waived: o.waived,
        tip: o.tip,
        platform: o.platform ? `${o.platform} ${o.platform_order_no || ''}`.trim() : '',
      };
    });
    const cols = [
      col('bill', 'Bill no.'),
      col('day', 'Date', 'date'),
      col('time', 'Time'),
      ...(outletList(p).length !== 1 && multiOutlet() ? [col('outlet', 'Outlet')] : []),
      col('biller', 'Biller'),
      col('otype', 'Order type'),
      col('platform', 'Platform order'),
      col('counter', 'Counter'),
      col('table', 'Table'),
      ncol('pax', 'Pax', 'int'),
      col('served_by', 'Served by'),
      col('status', 'Status'),
      col('customer', 'Customer'),
      col('phone', 'Phone'),
      col('address', 'Address'),
      col('kots', 'KOT no.'),
      col('pay_mode', 'Payment mode'),
      col('my_amount', 'My amount', 'money'),
      col('discount', 'Discount', 'money'),
      col('code', 'Discount code'),
      col('net', 'Net sales', 'money'),
      col('delivery', 'Delivery charge', 'money'),
      col('tax', 'Tax', 'money'),
      col('round_off', 'Round off', 'money'),
      col('total', 'Total', 'money'),
      col('waived', 'Waived off', 'money'),
      col('tip', 'Tip', 'money'),
      col('paid', 'Paid', 'money'),
      col('balance', 'Balance', 'money'),
      ncol('prints', 'Prints', 'int'),
      col('reason', 'Cancel / comp reason'),
    ];
    return {
      kpis: [
        { label: 'Bills', value: rows.length, fmt: 'int' },
        { label: 'Total', value: sum(rows, 'total'), fmt: 'money' },
        { label: 'Still owed', value: sum(rows, 'balance'), fmt: 'money' },
      ],
      tables: [{ title: 'Orders master', columns: cols, rows, totals: autoTotals(cols, rows) }],
    };
  },
  paywise(p, range) {
    const ords = orderRows(p, range);
    const pm = payMap(ords.map(o => o.id)),
      methods = new Set();
    const rows = ords.map(o => {
      const r = {
        id: o.id,
        bill: o.bill,
        day: o.day,
        otype: o.otype,
        status:
          o.status === 'cancelled'
            ? 'Cancelled'
            : o.bill_kind === 'return'
              ? 'Sales return'
              : o.bill_kind === 'comp'
                ? 'Complimentary'
                : o.bill_kind === 'due'
                  ? 'Due'
                  : 'Paid',
        customer: o.customer,
        total: o.total,
        not_paid: o.balance > 0.009 ? o.balance : 0,
      };
      const pay = pm.get(o.id) || {};
      for (const [m, v] of Object.entries(pay)) {
        methods.add(m);
        r[`pay_${m}`] = v;
      }
      r.part = Object.values(pay).filter(v => v > 0).length > 1 ? 'Yes' : '';
      return r;
    });
    const cols = [
      col('bill', 'Bill no.'),
      col('day', 'Date', 'date'),
      col('otype', 'Order type'),
      col('status', 'Status'),
      col('customer', 'Customer'),
      col('total', 'Bill total', 'money'),
      ...[...methods].sort().map(m => col(`pay_${m}`, PAY_LABEL[m] || m, 'money')),
      col('not_paid', 'Not paid / due', 'money'),
      col('part', 'Part payment'),
    ];
    return {
      kpis: [
        { label: 'Bills', value: rows.length, fmt: 'int' },
        { label: 'Billed', value: sum(rows, 'total'), fmt: 'money' },
        { label: 'Not paid', value: sum(rows, 'not_paid'), fmt: 'money' },
      ],
      tables: [{ title: 'Payment wise bills', columns: cols, rows, totals: autoTotals(cols, rows) }],
    };
  },
  invoices(p, range) {
    const per = p.period || '';
    const all = orderRows({ ...p, status: 'all' }, range);
    const outletName = new Map(
      db
        .prepare('SELECT id, name FROM outlets')
        .all()
        .map(o => [o.id, o.name]),
    );
    const rows = [...groupBy(all, o => `${outletName.get(o.outlet_id) || '—'}|${per ? periodOf(o.day, per) : ''}`)].map(([k, os]) => {
      const [outlet, period] = k.split('|');
      const nos = os
        .map(o => o.invoice_no)
        .filter(Boolean)
        .sort();
      const live = os.filter(o => o.status !== 'cancelled'),
        sales = live.filter(o => o.bill_kind !== 'comp'),
        cx = os.filter(o => o.status === 'cancelled'),
        comp = live.filter(o => o.bill_kind === 'comp');
      return {
        outlet,
        period,
        first: nos[0] || '',
        last: nos.at(-1) || '',
        bills: os.length,
        sales_n: sales.length,
        sales: sum(sales, 'total'),
        cancel_n: cx.length,
        cancel: sum(cx, 'total'),
        comp_n: comp.length,
        comp: sum(comp, 'subtotal'),
      };
    });
    const cols = [
      col('outlet', 'Outlet'),
      ...(per ? [periodCol('period', per)] : []),
      col('first', 'Bill starting'),
      col('last', 'Bill ending'),
      col('bills', 'Total bills', 'int'),
      col('sales_n', 'Sales bills', 'int'),
      col('sales', 'Sales amount', 'money'),
      col('cancel_n', 'Cancelled bills', 'int'),
      col('cancel', 'Cancelled amount', 'money'),
      col('comp_n', 'Complimentary bills', 'int'),
      col('comp', 'Complimentary value', 'money'),
    ];
    return {
      kpis: [
        { label: 'Bills', value: sum(rows, 'bills'), fmt: 'int' },
        { label: 'Sales', value: sum(rows, 'sales'), fmt: 'money' },
      ],
      tables: [{ title: 'Invoice series', columns: cols, rows, totals: autoTotals(cols, rows) }],
      notes: ['Bill numbers are issued when a bill is completed; open orders show their order number until then.'],
    };
  },
  timing(p, range) {
    // Settings → Reports: one slot per line, e.g. "Breakfast 06:00-11:00".
    let slots = String(getSettings().time_slots || '')
      .split(/\r?\n/)
      .map(l => l.match(/^\s*(.+?)\s+(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})\s*$/))
      .filter(Boolean)
      .map(m => ({ name: m[1], from: m[2].padStart(5, '0'), to: m[3].padStart(5, '0') }));
    if (!slots.length) slots = DEFAULT_TIME_SLOTS;
    const ords = orderRows(p, range).filter(o => o.bill_kind !== 'comp');
    const slotOf = t => slots.find(s => (s.from <= s.to ? t >= s.from && t < s.to : t >= s.from || t < s.to))?.name || 'Other';
    const types = [...new Set(ords.map(o => o.otype))].sort();
    const rows = [...slots.map(s => s.name), 'Other']
      .map(name => {
        const os = ords.filter(o => slotOf(o.time) === name);
        const r = {
          slot: name,
          hours: slots.find(s => s.name === name) ? `${slots.find(s => s.name === name).from}–${slots.find(s => s.name === name).to}` : '',
          bills: os.length,
          discount: sum(os, 'discount'),
          tax: sum(os, 'tax'),
          total: sum(os, 'total'),
        };
        for (const t of types) {
          const x = os.filter(o => o.otype === t);
          r[`n_${t}`] = x.length;
          r[`a_${t}`] = sum(x, 'total');
        }
        return r;
      })
      .filter(r => r.bills || r.slot !== 'Other');
    const cols = [
      col('slot', 'Time slot'),
      col('hours', 'Hours'),
      col('bills', 'Bills', 'int'),
      ...types.flatMap(t => [col(`n_${t}`, `${t} bills`, 'int'), col(`a_${t}`, t, 'money')]),
      col('discount', 'Discount', 'money'),
      col('tax', 'Tax', 'money'),
      col('total', 'Total', 'money'),
    ];
    return {
      kpis: [
        { label: 'Total', value: sum(rows, 'total'), fmt: 'money' },
        { label: 'Bills', value: sum(rows, 'bills'), fmt: 'int' },
      ],
      tables: [{ title: 'By time slot', columns: cols, rows, totals: autoTotals(cols, rows) }],
      notes: ['Change the time slots in Settings → Reports.'],
    };
  },
  counters(p, range) {
    const all = orderRows({ ...p, status: 'all' }, range);
    const pm = payMap(all.filter(o => o.status !== 'cancelled').map(o => o.id)),
      methods = new Set();
    const rows = [...groupBy(all, o => o.counter || (o.channel === 'shop' ? 'Online shop' : o.channel === 'portal' ? 'Portal' : 'Not recorded'))]
      .map(([counter, os]) => {
        const live = os.filter(o => o.status !== 'cancelled'),
          ok = live.filter(o => !['comp', 'return'].includes(o.bill_kind));
        const r = {
          counter,
          bills: ok.length,
          sales: sum(ok, 'total'),
          comp: live.filter(o => o.bill_kind === 'comp').length,
          comp_value: sum(
            live.filter(o => o.bill_kind === 'comp'),
            'subtotal',
          ),
          returns: live.filter(o => o.bill_kind === 'return').length,
          return_value: -sum(
            live.filter(o => o.bill_kind === 'return'),
            'total',
          ),
          cancelled: os.filter(o => o.status === 'cancelled').length,
          cancelled_value: sum(
            os.filter(o => o.status === 'cancelled'),
            'total',
          ),
        };
        for (const o of live)
          for (const [m, v] of Object.entries(pm.get(o.id) || {})) {
            methods.add(m);
            addTo(r, `pay_${m}`, v);
          }
        return r;
      })
      .sort((a, b) => b.sales - a.sales);
    const cols = [
      col('counter', 'Billing counter'),
      col('bills', 'Bills', 'int'),
      col('sales', 'Sales', 'money'),
      col('comp', 'Complimentary', 'int'),
      col('comp_value', 'Comp. value', 'money'),
      col('returns', 'Returns', 'int'),
      col('return_value', 'Returned', 'money'),
      col('cancelled', 'Cancelled', 'int'),
      col('cancelled_value', 'Cancelled value', 'money'),
      ...[...methods].sort().map(m => col(`pay_${m}`, PAY_LABEL[m] || m, 'money')),
    ];
    return {
      kpis: [
        { label: 'Counters', value: rows.length, fmt: 'int' },
        { label: 'Sales', value: sum(rows, 'sales'), fmt: 'money' },
      ],
      tables: [{ title: 'Billing counter wise', columns: cols, rows, totals: autoTotals(cols, rows) }],
      notes: ['The counter is the till (set-up device) the bill was made on. Bills from before this was recorded show as "Not recorded".'],
    };
  },
  returns(p, range) {
    const rows = orderRows({ ...p, status: 'return' }, range).map(o => {
      const orig = o.return_of ? db.prepare('SELECT invoice_no, id FROM orders WHERE id = ?').get(o.return_of) : null;
      const items = db
        .prepare('SELECT name, qty FROM order_items WHERE order_id = ?')
        .all(o.id)
        .map(i => `${fmtQtyS(-i.qty)} × ${i.name}`)
        .join(', ');
      const refund = db.prepare('SELECT GROUP_CONCAT(DISTINCT method) AS m FROM payments WHERE order_id = ?').get(o.id).m;
      return {
        order_id: o.id,
        bill: o.bill,
        day: o.day,
        time: o.time,
        against: orig ? orig.invoice_no || `#${orig.id}` : '',
        customer: o.customer,
        items,
        amount: -o.total,
        tax: -o.tax,
        refund: refund
          ? refund
              .split(',')
              .map(m => PAY_LABEL[m] || m)
              .join(' + ')
          : 'No refund',
        reason: o.cancel_reason || '',
        by: o.taken_by || '',
      };
    });
    const cols = [
      col('bill', 'Credit note'),
      col('day', 'Date', 'date'),
      col('time', 'Time'),
      col('against', 'Against bill'),
      col('customer', 'Customer'),
      col('items', 'Items'),
      col('tax', 'Tax', 'money'),
      col('amount', 'Amount', 'money'),
      col('refund', 'Refunded by'),
      col('reason', 'Reason'),
      col('by', 'By'),
    ];
    const byItem = [...groupBy(saleLines({ ...p, status: 'return' }, range), l => l.name)]
      .map(([name, ls]) => ({ name, qty: -sum(ls, 'qty'), amount: -sum(ls, 'total') }))
      .sort((a, b) => b.amount - a.amount);
    const icols = [col('name', 'Item'), col('qty', 'Qty', 'num'), col('amount', 'Amount', 'money')];
    return {
      kpis: [
        { label: 'Returns', value: rows.length, fmt: 'int' },
        { label: 'Returned', value: sum(rows, 'amount'), fmt: 'money' },
      ],
      tables: [
        { title: 'Sales returns', columns: cols, rows, totals: autoTotals(cols, rows) },
        { title: 'Returned items', columns: icols, rows: byItem, totals: autoTotals(icols, byItem) },
      ],
    };
  },
  expenses(p, range) {
    const rows = db
      .prepare(
        `SELECT e.*, o.name AS outlet FROM expenses e LEFT JOIN outlets o ON o.id = e.outlet_id
      WHERE e.void = 0 AND COALESCE(e.business_date, date(e.created_at)) BETWEEN ? AND ? ${outletSql(p, 'e.outlet_id')} ORDER BY e.created_at`,
      )
      .all(range.from, range.to)
      .map(e => ({
        day: e.business_date || e.created_at.slice(0, 10),
        time: e.created_at.slice(11, 16),
        outlet: e.outlet,
        category: e.category,
        paid_to: e.paid_to || '',
        method: PAY_LABEL[e.method] || e.method,
        amount: e.amount,
        note: e.note || '',
        by: e.created_by || '',
      }));
    const cols = [
      col('day', 'Date', 'date'),
      col('time', 'Time'),
      ...(multiOutlet() ? [col('outlet', 'Outlet')] : []),
      col('category', 'Category'),
      col('paid_to', 'Paid to'),
      col('method', 'Paid by'),
      col('amount', 'Amount', 'money'),
      col('note', 'Note'),
      col('by', 'Recorded by'),
    ];
    const byCat = [...groupBy(rows, r => r.category)]
      .map(([category, rs]) => ({ category, count: rs.length, amount: sum(rs, 'amount') }))
      .sort((a, b) => b.amount - a.amount);
    const ccols = [col('category', 'Category'), col('count', 'Entries', 'int'), col('amount', 'Amount', 'money')];
    return {
      kpis: [
        { label: 'Expenses', value: sum(rows, 'amount'), fmt: 'money' },
        {
          label: 'Paid in cash',
          value: sum(
            rows.filter(r => r.method === 'Cash'),
            'amount',
          ),
          fmt: 'money',
        },
      ],
      tables: [
        { title: 'By category', columns: ccols, rows: byCat, totals: autoTotals(ccols, byCat) },
        { title: 'Expenses', columns: cols, rows, totals: autoTotals(cols, rows) },
      ],
    };
  },
};
