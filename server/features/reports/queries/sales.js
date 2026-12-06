import {
  PAY_LABEL,
  PERIOD_NAME,
  addTax,
  addTo,
  autoTotals,
  basisDate,
  col,
  groupBy,
  isInterState,
  ncol,
  orderScope,
  outletList,
  outletSql,
  periodCol,
  periodOf,
  sum,
  taxColumns,
  timeWindow,
} from '../../../lib/report-filters.js';
import { db } from '../../../db.js';
import { round2 } from '../../../lib/money.js';
import { orderRows, payMap, saleLines } from './common.js';

export const salesReports = {
  summary(p, range) {
    const { where, args } = orderScope(p, range);
    const k = db
      .prepare(
        `SELECT COUNT(*) AS orders, COALESCE(SUM((o.subtotal - o.discount - CASE WHEN o.tax_inclusive = 1 THEN o.tax ELSE 0 END)),0) AS net, COALESCE(SUM(tax),0) AS tax,
      COALESCE(SUM(delivery_charge),0) AS delivery, COALESCE(SUM(total),0) AS gross,
      COALESCE(SUM(CASE WHEN o.bill_kind = 'comp' THEN 0 ELSE discount END),0) AS discounts, COALESCE(SUM(CASE WHEN o.bill_kind = 'comp' THEN subtotal ELSE 0 END),0) AS comp
      FROM orders o WHERE ${where}`,
      )
      .get(...args);
    const refunds = db
      .prepare(`SELECT COALESCE(SUM(-amount),0) AS n FROM payments WHERE amount < 0 AND date(created_at) BETWEEN ? AND ?`)
      .get(range.from, range.to).n;
    const cancelled = db
      .prepare(`SELECT COUNT(*) AS n FROM orders WHERE status = 'cancelled' AND date(created_at) BETWEEN ? AND ?`)
      .get(range.from, range.to).n;
    const byType = db
      .prepare(
        `SELECT o.type, COUNT(*) AS orders, SUM((o.subtotal - o.discount - CASE WHEN o.tax_inclusive = 1 THEN o.tax ELSE 0 END)) AS net, SUM(total) AS gross FROM orders o WHERE ${where} GROUP BY o.type ORDER BY gross DESC`,
      )
      .all(...args)
      .map(r => ({ ...r, type: { sale: 'Walk-in', order: 'Orders', wholesale: 'Wholesale' }[r.type] }));
    const daily = db
      .prepare(`SELECT ${basisDate(p)} AS day, COUNT(*) AS orders, SUM(total) AS gross FROM orders o WHERE ${where} GROUP BY day ORDER BY day`)
      .all(...args);
    const top = db
      .prepare(
        `SELECT oi.name, SUM(oi.qty) AS qty, SUM(oi.line_total) AS revenue FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE ${where} GROUP BY oi.name ORDER BY revenue DESC LIMIT 10`,
      )
      .all(...args);
    const methods = db
      .prepare(
        `SELECT p.method, COUNT(*) AS count, SUM(p.amount) AS amount FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE date(p.created_at) BETWEEN ? AND ? AND p.method != 'credit' GROUP BY p.method ORDER BY amount DESC`,
      )
      .all(range.from, range.to)
      .map(r => ({ ...r, method: r.method.toUpperCase() }));
    const owed = db
      .prepare(
        `SELECT o.id, o.type, o.pickup_date, c.name AS customer, o.total - o.paid AS balance FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
      WHERE o.status NOT IN ('cancelled','quote') AND o.total - o.paid > 0.009 ORDER BY o.pickup_date LIMIT 50`,
      )
      .all();
    const low = db
      .prepare("SELECT name, stock, low_stock FROM products WHERE active = 1 AND track_stock = 1 AND kind = 'standard' AND stock <= low_stock ORDER BY stock")
      .all();
    return {
      kpis: [
        { label: 'Gross sales', value: k.gross, fmt: 'money' },
        { label: 'Net (before tax)', value: k.net, fmt: 'money' },
        { label: 'Tax', value: k.tax, fmt: 'money' },
        { label: 'Orders', value: k.orders, fmt: 'int' },
        { label: 'Average ticket', value: k.orders ? round2(k.gross / k.orders) : 0, fmt: 'money' },
        { label: 'Discounts', value: k.discounts, fmt: 'money' },
        { label: 'Complimentary (value)', value: k.comp, fmt: 'money' },
        { label: 'Refunds', value: refunds, fmt: 'money' },
        { label: 'Cancelled', value: cancelled, fmt: 'int' },
      ],
      chart: { title: 'Sales by day', points: daily.map(d => ({ label: d.day, value: d.gross })) },
      tables: [
        {
          title: 'By type',
          columns: [col('type', 'Type'), col('orders', 'Orders', 'int'), col('net', 'Net', 'money'), col('gross', 'Gross', 'money')],
          rows: byType,
          totals: { type: 'Total', orders: k.orders, net: k.net, gross: k.gross },
        },
        {
          title: 'Money received (by date paid)',
          columns: [col('method', 'Method'), col('count', 'Payments', 'int'), col('amount', 'Amount', 'money')],
          rows: methods,
          totals: { method: 'Total', count: sum(methods, 'count'), amount: sum(methods, 'amount') },
        },
        { title: 'Top products', columns: [col('name', 'Product'), col('qty', 'Qty', 'num'), col('revenue', 'Revenue', 'money')], rows: top },
        {
          title: 'Balances to collect (now)',
          columns: [col('id', '#', 'int'), col('customer', 'Customer'), col('pickup_date', 'Due', 'date'), col('balance', 'Balance', 'money')],
          rows: owed,
          totals: { customer: 'Total', balance: sum(owed, 'balance') },
        },
        { title: 'Low stock (now)', columns: [col('name', 'Product'), col('stock', 'In stock', 'num'), col('low_stock', 'Alert at', 'num')], rows: low },
      ],
    };
  },
  transactions(p, range) {
    const { where, args } = orderScope(p, range);
    const rows = db
      .prepare(
        `SELECT o.id, ${basisDate(p)} AS day, o.type, c.name AS customer, o.taken_by, o.status, (o.subtotal - o.discount - CASE WHEN o.tax_inclusive = 1 THEN o.tax ELSE 0 END) AS net, o.discount, o.tax,
      o.delivery_charge AS delivery, o.total, o.paid, o.total - o.paid AS balance FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
      WHERE ${where} ORDER BY day, o.id`,
      )
      .all(...args);
    const money = ['net', 'discount', 'tax', 'delivery', 'total', 'paid', 'balance'];
    const totals = Object.fromEntries(money.map(k2 => [k2, sum(rows, k2)]));
    if (p.group === 'day') {
      const days = new Map();
      for (const r of rows) {
        if (!days.has(r.day)) days.set(r.day, { day: r.day, orders: 0, ...Object.fromEntries(money.map(k2 => [k2, 0])) });
        const d = days.get(r.day);
        d.orders++;
        for (const k2 of money) d[k2] = round2(d[k2] + r[k2]);
      }
      return {
        kpis: [
          { label: 'Orders', value: rows.length, fmt: 'int' },
          { label: 'Total', value: totals.total, fmt: 'money' },
        ],
        tables: [
          {
            title: 'By day',
            columns: [col('day', 'Day', 'date'), col('orders', 'Orders', 'int'), ...money.map(k2 => col(k2, k2[0].toUpperCase() + k2.slice(1), 'money'))],
            rows: [...days.values()],
            totals: { day: 'Total', orders: rows.length, ...totals },
          },
        ],
      };
    }
    return {
      kpis: [
        { label: 'Orders', value: rows.length, fmt: 'int' },
        { label: 'Total', value: totals.total, fmt: 'money' },
        { label: 'Still owed', value: totals.balance, fmt: 'money' },
      ],
      tables: [
        {
          title: 'Orders',
          columns: [
            col('id', '#', 'int'),
            col('day', 'Date', 'date'),
            col('type', 'Type'),
            col('customer', 'Customer'),
            col('taken_by', 'Staff'),
            col('status', 'Status'),
            ...money.map(k2 => col(k2, k2[0].toUpperCase() + k2.slice(1), 'money')),
          ],
          rows,
          totals: { id: null, customer: 'Total', ...totals },
        },
      ],
    };
  },
  payments(p, range) {
    const where = ['date(p.created_at) BETWEEN ? AND ?', "p.method != 'credit'"],
      args = [range.from, range.to];
    if (outletList(p).length) where.push(`o.outlet_id IN (${outletList(p).join(',')})`);
    timeWindow(p, 'p.created_at', where, args);
    if (p.method) {
      where.push('p.method = ?');
      args.push(p.method);
    }
    if (p.staff) {
      where.push('p.taken_by = ?');
      args.push(p.staff);
    }
    const rows = db
      .prepare(
        `SELECT p.created_at AS at, p.order_id, c.name AS customer, upper(p.method) AS method, p.amount, p.taken_by,
      CASE WHEN p.amount < 0 THEN 'Refund' ELSE COALESCE(p.note, '') END AS note
      FROM payments p JOIN orders o ON o.id = p.order_id LEFT JOIN customers c ON c.id = o.customer_id WHERE ${where.join(' AND ')} ORDER BY p.created_at`,
      )
      .all(...args);
    const byMethod = [
      ...rows
        .reduce((m, r) => {
          const x = m.get(r.method) || { method: r.method, count: 0, received: 0, refunded: 0 };
          x.count++;
          if (r.amount < 0) x.refunded = round2(x.refunded - r.amount);
          else x.received = round2(x.received + r.amount);
          return m.set(r.method, x);
        }, new Map())
        .values(),
    ].map(x => ({ ...x, net: round2(x.received - x.refunded) }));
    const byStaff = [
      ...rows
        .reduce((m, r) => {
          const key = r.taken_by || '—';
          const x = m.get(key) || { staff: key, count: 0, amount: 0 };
          x.count++;
          x.amount = round2(x.amount + r.amount);
          return m.set(key, x);
        }, new Map())
        .values(),
    ];
    return {
      kpis: [
        { label: 'Received', value: sum(byMethod, 'received'), fmt: 'money' },
        { label: 'Refunded', value: sum(byMethod, 'refunded'), fmt: 'money' },
        { label: 'Net', value: sum(byMethod, 'net'), fmt: 'money' },
      ],
      tables: [
        {
          title: 'By method',
          columns: [
            col('method', 'Method'),
            col('count', 'Payments', 'int'),
            col('received', 'Received', 'money'),
            col('refunded', 'Refunded', 'money'),
            col('net', 'Net', 'money'),
          ],
          rows: byMethod,
          totals: { method: 'Total', count: rows.length, received: sum(byMethod, 'received'), refunded: sum(byMethod, 'refunded'), net: sum(byMethod, 'net') },
        },
        { title: 'By staff', columns: [col('staff', 'Taken by'), col('count', 'Payments', 'int'), col('amount', 'Net amount', 'money')], rows: byStaff },
        {
          title: 'All payments',
          columns: [
            col('at', 'When', 'datetime'),
            col('order_id', 'Order', 'int'),
            col('customer', 'Customer'),
            col('method', 'Method'),
            col('amount', 'Amount', 'money'),
            col('taken_by', 'Staff'),
            col('note', 'Note'),
          ],
          rows,
        },
      ],
    };
  },
  executive(p, range) {
    const all = orderRows({ ...p, status: 'all' }, range);
    const live = all.filter(o => o.status !== 'cancelled');
    const ok = live.filter(o => !['comp', 'return'].includes(o.bill_kind)),
      comp = live.filter(o => o.bill_kind === 'comp'),
      cancelled = all.filter(o => o.status === 'cancelled');
    const rets = live.filter(o => o.bill_kind === 'return');
    const inter = isInterState(),
      tx2 = {};
    const lines = saleLines(p, range).filter(l => !['comp', 'return'].includes(l.bill_kind));
    for (const l of lines) addTax(tx2, l.rate, l.tax, l.taxable, inter);
    const invoices = ok
      .map(o => o.invoice_no)
      .filter(Boolean)
      .sort();
    const success = [
      { what: 'Bills', value: ok.length, fmt: 'int' },
      { what: 'Bill numbers', value: invoices.length ? `${invoices[0]} – ${invoices.at(-1)}` : '—', fmt: 'text' },
      { what: 'Sub total (before discount, without tax)', value: sum(ok, 'my_amount') },
      { what: 'Discount', value: sum(ok, 'discount') },
      { what: 'Net sales', value: sum(ok, 'net') },
      { what: 'Delivery charges', value: sum(ok, 'delivery_charge') },
      ...taxColumns(
        lines.map(l => l.rate),
        inter,
      ).map(c => ({ what: c.label, value: tx2[c.key] || 0 })),
      { what: 'Total tax', value: tx2.tax || 0 },
      { what: 'Round off', value: sum(ok, 'round_off') },
      { what: 'Grand total', value: sum(ok, 'total') },
    ];
    const tabs = db
      .prepare(
        `SELECT AVG((julianday(closed_at) - julianday(opened_at)) * 1440) AS m FROM tabs WHERE status = 'billed' AND date(closed_at) BETWEEN ? AND ? ${outletSql(p, 'outlet_id')}`,
      )
      .get(range.from, range.to).m;
    const items = sum(lines, 'qty');
    const perf = [
      { what: 'Average per bill', value: ok.length ? round2(sum(ok, 'total') / ok.length) : 0 },
      { what: 'Average items per bill', value: ok.length ? round2(items / ok.length) : 0, fmt: 'num' },
      { what: 'Average discount per bill', value: ok.length ? round2(sum(ok, 'discount') / ok.length) : 0 },
      { what: 'Table turnaround (minutes)', value: tabs ? Math.round(tabs) : 0, fmt: 'num' },
      { what: 'Pax (persons served)', value: ok.reduce((a, o) => a + (o.pax || 0), 0), fmt: 'int' },
      {
        what: 'Sale per pax',
        value: (() => {
          const w = ok.filter(o => o.pax > 0),
            n = w.reduce((a, o) => a + o.pax, 0);
          return n ? round2(sum(w, 'total') / n) : 0;
        })(),
      },
      { what: 'Tips (not in sales)', value: sum(ok, 'tip') },
    ];
    const exp = db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) AS v, COUNT(*) AS c FROM expenses WHERE void = 0 AND COALESCE(business_date, date(created_at)) BETWEEN ? AND ? ${outletSql(p, 'outlet_id')}`,
      )
      .get(range.from, range.to);
    const byType = [...groupBy(ok, o => o.otype)].map(([type, rows]) => ({ type, bills: rows.length, net: sum(rows, 'net'), total: sum(rows, 'total') }));
    const pw = ['date(p.created_at) BETWEEN ? AND ?'],
      pa = [range.from, range.to];
    timeWindow(p, 'p.created_at', pw, pa);
    const pays = db
      .prepare(
        `SELECT p.method, SUM(CASE WHEN p.amount > 0 THEN p.amount ELSE 0 END) AS received, SUM(CASE WHEN p.amount < 0 THEN -p.amount ELSE 0 END) AS refunded, COUNT(*) AS count
      FROM payments p JOIN orders o ON o.id = p.order_id WHERE ${pw.join(' AND ')} ${outletSql(p, 'o.outlet_id')} GROUP BY p.method ORDER BY received DESC`,
      )
      .all(...pa)
      .map(r => ({
        method: PAY_LABEL[r.method] || r.method,
        count: r.count,
        received: round2(r.received),
        refunded: round2(r.refunded),
        net: round2(r.received - r.refunded),
      }));
    // Advance (future) orders taken in the period, and balances collected on older bills.
    const adv = live.filter(o => o.type !== 'sale');
    const dueIn = db
      .prepare(
        `SELECT COALESCE(SUM(p.amount), 0) AS n, COUNT(*) AS c FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE p.amount > 0 AND date(p.created_at) BETWEEN ? AND ? AND date(o.created_at) < date(p.created_at) ${outletSql(p, 'o.outlet_id')}`,
      )
      .get(range.from, range.to);
    const advance = [
      { what: 'Advance orders taken', value: adv.length, fmt: 'int' },
      { what: 'Value of advance orders', value: sum(adv, 'total') },
      { what: 'Advance received on them', value: sum(adv, 'paid') },
      { what: 'Balance still to collect on them', value: sum(adv, 'balance') },
      { what: 'Balances collected on older bills', value: round2(dueIn.n) },
      { what: 'Payments on older bills', value: dueIn.c, fmt: 'int' },
    ];
    const kv = rows => rows.map(r => ({ what: r.what, value: r.value, _fmt: r.fmt || 'money' }));
    return {
      kpis: [
        { label: 'Grand total', value: sum(ok, 'total'), fmt: 'money' },
        { label: 'Net sales', value: sum(ok, 'net'), fmt: 'money' },
        { label: 'Bills', value: ok.length, fmt: 'int' },
        { label: 'Average per bill', value: perf[0].value, fmt: 'money' },
        { label: 'Cancelled', value: cancelled.length, fmt: 'int' },
        { label: 'Complimentary', value: comp.length, fmt: 'int' },
      ],
      tables: [
        { title: 'Successful bills', kv: true, columns: [col('what', 'Item'), col('value', 'Value', 'money')], rows: kv(success) },
        {
          title: 'Cancelled, complimentary and refunds',
          columns: [col('what', 'Type'), col('count', 'Count', 'int'), col('amount', 'Amount', 'money')],
          rows: [
            { what: 'Cancelled bills', count: cancelled.length, amount: sum(cancelled, 'total') },
            { what: 'Complimentary bills (menu value)', count: comp.length, amount: sum(comp, 'subtotal') },
            { what: 'Refunds paid out', count: pays.reduce((s, r) => s + (r.refunded ? 1 : 0), 0), amount: sum(pays, 'refunded') },
            {
              what: 'Due bills (still owed)',
              count: live.filter(o => o.bill_kind === 'due').length,
              amount: sum(
                live.filter(o => o.bill_kind === 'due'),
                'balance',
              ),
            },
            { what: 'Sales returns (credit notes)', count: rets.length, amount: -sum(rets, 'total') },
            { what: 'Waived off', count: ok.filter(o => o.waived > 0).length, amount: sum(ok, 'waived') },
            { what: 'Expenses & withdrawals', count: exp.c, amount: round2(exp.v) },
          ],
        },
        { title: 'Performance', kv: true, columns: [col('what', 'Measure'), col('value', 'Value', 'money')], rows: kv(perf) },
        {
          title: 'By order type',
          columns: [col('type', 'Order type'), col('bills', 'Bills', 'int'), col('net', 'Net sales', 'money'), col('total', 'Total', 'money')],
          rows: byType,
        },
        {
          title: 'By payment mode',
          columns: [
            col('method', 'Payment mode'),
            col('count', 'Payments', 'int'),
            col('received', 'Received', 'money'),
            col('refunded', 'Refunded', 'money'),
            col('net', 'Net', 'money'),
          ],
          rows: pays,
        },
        { title: 'Advance orders', kv: true, columns: [col('what', 'Item'), col('value', 'Value', 'money')], rows: kv(advance) },
      ],
    };
  },
  collection(p, range) {
    const ords = orderRows(p, range).filter(o => o.bill_kind !== 'comp');
    const lines = saleLines(p, range).filter(l => l.bill_kind !== 'comp');
    const inter = isInterState(),
      s = { orders: ords.length, my_amount: sum(ords, 'my_amount'), discount: sum(ords, 'discount'), net: sum(ords, 'net') };
    for (const l of lines) addTax(s, l.rate, l.tax, l.taxable, inter);
    Object.assign(s, { delivery: sum(ords, 'delivery_charge'), round_off: sum(ords, 'round_off'), total: sum(ords, 'total') });
    const pm = payMap(ords.map(o => o.id)),
      byPay = {};
    for (const x of pm.values()) for (const [k, v] of Object.entries(x)) addTo(byPay, k, v);
    s.cash = byPay.cash || 0;
    s.other_pay = round2(
      Object.entries(byPay)
        .filter(([k]) => k !== 'cash')
        .reduce((a, [, v]) => a + v, 0),
    );
    s.per_bill = ords.length ? round2(s.total / ords.length) : 0;
    const tcols = taxColumns(
      lines.map(l => l.rate),
      inter,
    );
    const cats = [...groupBy(lines, l => l.category)]
      .map(([category, ls]) => {
        const r = { category, qty: sum(ls, 'qty'), value: sum(ls, 'value'), discount: sum(ls, 'share') };
        for (const l of ls) addTax(r, l.rate, l.tax, l.taxable, inter);
        r.net = round2(r.value - r.discount);
        r.total = round2(sum(ls, 'total'));
        return r;
      })
      .sort((a, b) => b.total - a.total);
    const catCols = [
      col('category', 'Category'),
      col('qty', 'Qty', 'num'),
      col('value', 'My amount', 'money'),
      col('discount', 'Discount', 'money'),
      col('net', 'Net sales', 'money'),
      col('taxable', 'Taxable', 'money'),
      col('exempt', 'Non-taxable', 'money'),
      ...tcols,
      col('tax', 'Total tax', 'money'),
      col('total', 'Total', 'money'),
    ];
    const pays = Object.entries(byPay)
      .map(([m, amount]) => ({ method: PAY_LABEL[m] || m, amount }))
      .sort((a, b) => b.amount - a.amount);
    return {
      kpis: [
        { label: 'Total', value: s.total, fmt: 'money' },
        { label: 'Net sales', value: s.net, fmt: 'money' },
        { label: 'Tax', value: s.tax || 0, fmt: 'money' },
        { label: 'Bills', value: s.orders, fmt: 'int' },
      ],
      tables: [
        {
          title: 'POS collection summary',
          columns: [
            col('orders', 'Bills', 'int'),
            col('my_amount', 'My amount (A)', 'money'),
            col('discount', 'Discount (B)', 'money'),
            col('net', 'Net sales (A − B)', 'money'),
            col('taxable', 'Taxable', 'money'),
            col('exempt', 'Non-taxable', 'money'),
            ...tcols,
            col('tax', 'Total tax', 'money'),
            col('delivery', 'Charges', 'money'),
            col('round_off', 'Round off', 'money'),
            col('total', 'Total', 'money'),
            col('cash', 'Cash', 'money'),
            col('other_pay', 'Other payments', 'money'),
            ncol('per_bill', 'Sale per bill', 'money'),
          ],
          rows: [s],
        },
        {
          title: 'Payment wise',
          columns: [col('method', 'Payment type'), col('amount', 'Total', 'money')],
          rows: pays,
          totals: { method: 'Total', amount: sum(pays, 'amount') },
        },
        { title: 'Category wise', columns: catCols, rows: cats, totals: autoTotals(catCols, cats) },
      ],
      notes: ['Complimentary bills are left out; see Discounts & dues. Payments are those made against these bills.'],
    };
  },
  daywise(p, range) {
    const per = p.period || 'day';
    const all = orderRows({ ...p, status: p.status === 'cancelled' ? 'cancelled' : 'all' }, range);
    const ords = all.filter(o => o.status !== 'cancelled' && o.bill_kind !== 'comp');
    const lines = saleLines(p, range).filter(l => l.bill_kind !== 'comp');
    const inter = isInterState(),
      pm = payMap(ords.map(o => o.id));
    const rows = new Map(),
      methods = new Set(),
      types = new Set();
    const row = d => {
      const k = periodOf(d, per);
      if (!rows.has(k)) rows.set(k, { period: k, bills: 0, first: '', last: '', comp: 0, cancelled: 0 });
      return rows.get(k);
    };
    for (const o of ords) {
      const r = row(o.day);
      r.bills++;
      for (const k of ['my_amount', 'discount', 'net', 'delivery_charge', 'round_off', 'total']) addTo(r, k, o[k]);
      const key = o.otype.toLowerCase().replace(/\W+/g, '_');
      types.add(`${key}|${o.otype}`);
      addTo(r, `ot_${key}_n`, 1);
      addTo(r, `ot_${key}`, o.total);
      for (const [m, v] of Object.entries(pm.get(o.id) || {})) {
        methods.add(m);
        addTo(r, `pay_${m}`, v);
      }
      if (o.invoice_no) {
        if (!r.first || o.invoice_no < r.first) r.first = o.invoice_no;
        if (o.invoice_no > r.last) r.last = o.invoice_no;
      }
    }
    for (const o of all) {
      if (o.status === 'cancelled') row(o.day).cancelled++;
      else if (o.bill_kind === 'comp') addTo(row(o.day), 'comp', o.subtotal);
    }
    for (const l of lines) addTax(row(l.day), l.rate, l.tax, l.taxable, inter);
    for (const o of ords) if (o.bill_kind === 'return') addTo(row(o.day), 'returns', -o.total);
    for (const e of db
      .prepare(
        `SELECT COALESCE(business_date, date(created_at)) AS d, SUM(amount) AS v FROM expenses WHERE void = 0 AND COALESCE(business_date, date(created_at)) BETWEEN ? AND ? ${outletSql(p, 'outlet_id')} GROUP BY d`,
      )
      .all(range.from, range.to))
      addTo(row(e.d), 'expenses', e.v);
    const list = [...rows.values()].sort((a, b) => a.period.localeCompare(b.period));
    list.forEach((r, i) => {
      const prev = list[i - 1];
      r.growth = prev && prev.total ? round2((((r.total || 0) - prev.total) / prev.total) * 100) : null;
      r.bill_nos = r.first ? `${r.first} – ${r.last}` : '';
    });
    const cols = [
      periodCol('period', per),
      col('bills', 'Bills', 'int'),
      col('bill_nos', 'Bill numbers'),
      col('my_amount', 'My amount', 'money'),
      col('discount', 'Discount', 'money'),
      col('net', 'Net sales', 'money'),
      col('delivery_charge', 'Delivery charge', 'money'),
      col('taxable', 'Taxable', 'money'),
      col('exempt', 'Non-taxable', 'money'),
      ...taxColumns(
        lines.map(l => l.rate),
        inter,
      ),
      col('tax', 'Total tax', 'money'),
      col('round_off', 'Round off', 'money'),
      col('total', 'Total', 'money'),
      ...[...types].sort().flatMap(t => {
        const [k, l] = t.split('|');
        return [col(`ot_${k}_n`, `${l} bills`, 'int'), col(`ot_${k}`, l, 'money')];
      }),
      ...[...methods].sort().map(m => col(`pay_${m}`, PAY_LABEL[m] || m, 'money')),
      col('comp', 'Complimentary (value)', 'money'),
      col('cancelled', 'Cancelled bills', 'int'),
      col('returns', 'Sales returns', 'money'),
      col('expenses', 'Expenses', 'money'),
      ncol('growth', `Growth vs previous ${(PERIOD_NAME[per] || 'day').toLowerCase()}`, 'pct'),
    ];
    return {
      kpis: [
        { label: 'Total', value: sum(list, 'total'), fmt: 'money' },
        { label: 'Bills', value: sum(list, 'bills'), fmt: 'int' },
        { label: `${PERIOD_NAME[per] || 'Day'}s`, value: list.length, fmt: 'int' },
      ],
      chart: { title: `Total by ${(PERIOD_NAME[per] || 'day').toLowerCase()}`, points: list.map(r => ({ label: r.period, value: r.total || 0 })) },
      tables: [{ title: `${PERIOD_NAME[per] || 'Day'} wise`, columns: cols, rows: list, totals: autoTotals(cols, list) }],
    };
  },
};
