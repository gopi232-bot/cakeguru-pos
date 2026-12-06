import { PAY_LABEL, autoTotals, basisDate, col, groupBy, ncol, orderScope, outletList, outletSql, sum, timeWindow } from '../../../lib/report-filters.js';
import { db } from '../../../db.js';
import { round2 } from '../../../lib/money.js';
import { entryHours } from '../../staff/staff.js';
import { orderRows, payMap } from './common.js';
import { minutesBetween } from '../../../lib/dates.js';
import { deps } from '../deps.js';

export const staffReports = {
  staff(p, range) {
    const { where, args } = orderScope(p, range);
    const sales = db
      .prepare(
        `SELECT COALESCE(o.taken_by, '—') AS staff, COUNT(*) AS orders, SUM(o.total) AS gross, AVG(o.total) AS avg,
        SUM(CASE WHEN o.bill_kind = 'comp' THEN 0 ELSE o.discount END) AS discount
      FROM orders o WHERE ${where} GROUP BY staff ORDER BY gross DESC`,
      )
      .all(...args);
    const per = (sql, a = []) =>
      new Map(
        db
          .prepare(sql)
          .all(range.from, range.to, ...a)
          .map(r => [r.staff, r.n]),
      );
    const cancelled = per(
      `SELECT COALESCE(o.taken_by, '—') AS staff, COUNT(*) AS n FROM orders o WHERE o.status = 'cancelled' AND date(o.created_at) BETWEEN ? AND ? ${outletSql(p, 'o.outlet_id')} GROUP BY staff`,
    );
    const kots = per(
      `SELECT COALESCE(taken_by, '—') AS staff, COUNT(*) AS n FROM kots WHERE kind = 'new' AND business_date BETWEEN ? AND ? ${outletSql(p, 'outlet_id')} GROUP BY staff`,
    );
    const voids = per(
      `SELECT COALESCE(ti.void_by, '—') AS staff, COUNT(*) AS n FROM tab_items ti JOIN tabs t ON t.id = ti.tab_id WHERE ti.void = 1 AND date(ti.added_at) BETWEEN ? AND ? ${outletSql(p, 't.outlet_id')} GROUP BY staff`,
    );
    // Money each person took in, by method (by the date it was paid).
    const pw = ['date(p.created_at) BETWEEN ? AND ?', "p.method != 'credit'"],
      pa = [range.from, range.to];
    if (outletList(p).length) pw.push(`o.outlet_id IN (${outletList(p).join(',')})`);
    timeWindow(p, 'p.created_at', pw, pa);
    const methods = new Set(),
      takenBy = new Map();
    for (const r of db
      .prepare(
        `SELECT COALESCE(p.taken_by, '—') AS staff, p.method, SUM(p.amount) AS amount FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE ${pw.join(' AND ')} GROUP BY staff, p.method`,
      )
      .all(...pa)) {
      methods.add(r.method);
      const x = takenBy.get(r.staff) || { staff: r.staff, total: 0 };
      x[`pay_${r.method}`] = round2(r.amount);
      x.total = round2(x.total + r.amount);
      takenBy.set(r.staff, x);
    }
    const payRows = [...takenBy.values()].sort((a, b) => b.total - a.total);
    const payCols = [col('staff', 'Staff'), ...[...methods].sort().map(m => col(`pay_${m}`, PAY_LABEL[m] || m, 'money')), col('total', 'Total taken', 'money')];
    const hours = new Map();
    for (const e of db
      .prepare(`SELECT t.*, u.name FROM time_entries t JOIN users u ON u.id = t.user_id WHERE date(t.clock_in) BETWEEN ? AND ?`)
      .all(range.from, range.to)) {
      hours.set(e.name, round2((hours.get(e.name) || 0) + entryHours(e)));
    }
    const names = [...new Set([...sales.map(s => s.staff), ...hours.keys(), ...cancelled.keys(), ...kots.keys()])];
    const rows = names
      .map(n => {
        const s = sales.find(x => x.staff === n) || { orders: 0, gross: 0, avg: 0, discount: 0 };
        const h = hours.get(n) || 0;
        return {
          staff: n,
          orders: s.orders,
          gross: round2(s.gross),
          avg: round2(s.avg),
          discount: round2(s.discount),
          kots: kots.get(n) || 0,
          cancelled: cancelled.get(n) || 0,
          voids: voids.get(n) || 0,
          hours: h,
          per_hour: h ? round2(s.gross / h) : null,
        };
      })
      .sort((a, b) => b.gross - a.gross);
    return {
      kpis: [
        { label: 'Sales', value: sum(rows, 'gross'), fmt: 'money' },
        { label: 'Hours worked', value: sum(rows, 'hours'), fmt: 'hours' },
      ],
      tables: [
        {
          title: 'By staff',
          columns: [
            col('staff', 'Staff'),
            col('orders', 'Orders', 'int'),
            col('gross', 'Sales', 'money'),
            ncol('avg', 'Avg ticket', 'money'),
            col('discount', 'Discount given', 'money'),
            col('kots', 'KOTs', 'int'),
            col('cancelled', 'Bills cancelled', 'int'),
            col('voids', 'Items taken off tables', 'int'),
            col('hours', 'Hours', 'hours'),
            ncol('per_hour', 'Sales / hour', 'money'),
          ],
          rows,
          totals: {
            staff: 'Total',
            orders: sum(rows, 'orders'),
            gross: sum(rows, 'gross'),
            discount: sum(rows, 'discount'),
            kots: sum(rows, 'kots'),
            cancelled: sum(rows, 'cancelled'),
            voids: sum(rows, 'voids'),
            hours: sum(rows, 'hours'),
          },
        },
        { title: 'Payments taken', columns: payCols, rows: payRows, totals: autoTotals(payCols, payRows) },
      ],
      notes: [
        'Sales are credited to whoever took the order; payments to whoever took the money; hours come from the time clock. "Items taken off tables" counts the manager who approved it.',
      ],
    };
  },
  kitchen_time(p, range) {
    const rows = db
      .prepare(
        `SELECT o.id, COALESCE(o.invoice_no, '#' || o.id) AS bill, o.pickup_date, o.kitchen_by, o.chef, o.chef_at, o.ready_at,
        (SELECT name FROM order_items WHERE order_id = o.id AND details LIKE '%"kind":"cake"%' LIMIT 1) AS cake
      FROM orders o WHERE o.ready_at IS NOT NULL AND date(o.ready_at) BETWEEN ? AND ? AND EXISTS (SELECT 1 FROM order_items WHERE order_id = o.id AND details LIKE '%"kind":"cake"%')
        ${outletSql(p, 'o.outlet_id')} ORDER BY o.ready_at`,
      )
      .all(range.from, range.to)
      .map(r => {
        const mins = (a, b) => (a && b ? Math.round((Date.parse(b.replace(' ', 'T')) - Date.parse(a.replace(' ', 'T'))) / 60000) : null);
        const late = r.kitchen_by ? mins(`${r.kitchen_by}:00`.slice(0, 19), r.ready_at) : null;
        return {
          id: r.id,
          bill: r.bill,
          cake: r.cake || '',
          chef: r.chef || '',
          picked: r.chef_at || '',
          ready: r.ready_at,
          due: r.kitchen_by || '',
          minutes: mins(r.chef_at, r.ready_at),
          late: late > 0 ? late : 0,
          on_time: late == null ? '' : late > 0 ? 'Late' : 'On time',
        };
      });
    const byChef = [...groupBy(rows, r => r.chef || '—')].map(([chef, rs]) => ({
      chef,
      cakes: rs.length,
      avg: rs.filter(r => r.minutes != null).length
        ? Math.round(rs.reduce((s, r) => s + (r.minutes || 0), 0) / rs.filter(r => r.minutes != null).length)
        : null,
      late: rs.filter(r => r.on_time === 'Late').length,
    }));
    const c1 = [
      col('bill', 'Order'),
      col('cake', 'Cake'),
      col('chef', 'Chef'),
      col('picked', 'Picked up', 'datetime'),
      col('ready', 'Ready', 'datetime'),
      ncol('minutes', 'Minutes taken', 'int'),
      col('due', 'Due by'),
      col('on_time', 'On time?'),
      ncol('late', 'Minutes late', 'int'),
    ];
    const c2 = [col('chef', 'Chef'), col('cakes', 'Cakes', 'int'), ncol('avg', 'Average minutes', 'int'), col('late', 'Late', 'int')];
    return {
      kpis: [
        { label: 'Cakes made', value: rows.length, fmt: 'int' },
        { label: 'Late', value: rows.filter(r => r.on_time === 'Late').length, fmt: 'int' },
      ],
      tables: [
        { title: 'By chef', columns: c2, rows: byChef, totals: autoTotals(c2, byChef) },
        { title: 'Cake preparation times', columns: c1, rows: rows.map(r => ({ ...r, order_id: r.id })) },
      ],
    };
  },
  pax(p, range) {
    const ords = orderRows(p, range).filter(o => !['comp', 'return'].includes(o.bill_kind));
    const withPax = ords.filter(o => o.pax > 0);
    const per = (key, label) =>
      [...groupBy(withPax, o => o[key] || '—')]
        .map(([who, os]) => {
          const pax = os.reduce((a, o) => a + o.pax, 0),
            sales = sum(os, 'total');
          return { who, bills: os.length, pax, sales, per_pax: pax ? round2(sales / pax) : 0, per_bill: round2(sales / os.length), label };
        })
        .sort((a, b) => b.sales - a.sales);
    const cols = who => [
      col('who', who),
      col('bills', 'Bills', 'int'),
      col('pax', 'Pax', 'int'),
      col('sales', 'Sales', 'money'),
      ncol('per_pax', 'Sale per pax', 'money'),
      ncol('per_bill', 'Average bill', 'money'),
    ];
    const bills = withPax.map(o => ({
      order_id: o.id,
      bill: o.bill,
      day: o.day,
      table: o.table_label || '',
      pax: o.pax,
      total: o.total,
      per_pax: round2(o.total / o.pax),
      biller: o.taken_by || '',
      served_by: o.served_by || '',
    }));
    const bcols = [
      col('bill', 'Bill'),
      col('day', 'Date', 'date'),
      col('table', 'Table'),
      col('pax', 'Pax', 'int'),
      col('total', 'Total', 'money'),
      ncol('per_pax', 'Per person', 'money'),
      col('biller', 'Biller'),
      col('served_by', 'Served by'),
    ];
    const pax = withPax.reduce((a, o) => a + o.pax, 0),
      sales = sum(withPax, 'total');
    const b1 = per('taken_by'),
      b2 = per('served_by');
    return {
      kpis: [
        { label: 'Pax', value: pax, fmt: 'int' },
        { label: 'Sale per pax', value: pax ? round2(sales / pax) : 0, fmt: 'money' },
        { label: 'Bills with pax', value: withPax.length, fmt: 'int' },
      ],
      tables: [
        { title: 'Biller wise', columns: cols('Biller'), rows: b1, totals: autoTotals(cols('Biller'), b1) },
        { title: 'Served by', columns: cols('Served by'), rows: b2, totals: autoTotals(cols('Served by'), b2) },
        { title: 'Customer spend per bill', columns: bcols, rows: bills, totals: autoTotals(bcols, bills) },
      ],
      notes: ['Only bills where the number of persons was entered count here (tables ask for it).'],
    };
  },
  waiters(p, range) {
    const ords = orderRows(p, range).filter(o => !['comp', 'return'].includes(o.bill_kind));
    const w = [
      ...groupBy(
        ords.filter(o => o.served_by),
        o => o.served_by,
      ),
    ]
      .map(([who, os]) => ({
        who,
        bills: os.length,
        tables: os.filter(o => o.tab_id).length,
        pax: os.reduce((a, o) => a + (o.pax || 0), 0),
        sales: sum(os, 'total'),
        tips: sum(os, 'tip'),
      }))
      .sort((a, b) => b.sales - a.sales);
    const wcols = [
      col('who', 'Waiter'),
      col('bills', 'Bills', 'int'),
      col('tables', 'Tables', 'int'),
      col('pax', 'Pax', 'int'),
      col('sales', 'Sales', 'money'),
      col('tips', 'Tips', 'money'),
    ];
    const kots = db
      .prepare(
        `SELECT k.taken_by, k.items, k.kind, k.order_id, t.order_id AS tab_order FROM kots k LEFT JOIN tabs t ON t.id = k.tab_id
      WHERE k.business_date BETWEEN ? AND ? ${outletSql(p, 'k.outlet_id')}`,
      )
      .all(range.from, range.to);
    const totalOf = new Map(ords.map(o => [o.id, o.total]));
    const c = [...groupBy(kots, k => k.taken_by || '—')]
      .map(([who, ks]) => {
        const news = ks.filter(k => k.kind === 'new'),
          bills = new Set(news.map(k => k.order_id || k.tab_order).filter(Boolean));
        return {
          who,
          kots: news.length,
          items: news.reduce((a, k) => a + JSON.parse(k.items).reduce((b, i) => b + Number(i.qty || 0), 0), 0),
          cancels: ks.length - news.length,
          bills: bills.size,
          sales: round2([...bills].reduce((a, id) => a + (totalOf.get(id) || 0), 0)),
        };
      })
      .sort((a, b) => b.kots - a.kots);
    const ccols = [
      col('who', 'Captain'),
      col('kots', 'KOTs', 'int'),
      col('items', 'Items', 'num'),
      col('cancels', 'Cancel KOTs', 'int'),
      col('bills', 'Bills', 'int'),
      col('sales', 'Sales on those bills', 'money'),
    ];
    const dels = ords.filter(o => o.fulfillment === 'delivery' && o.status === 'fulfilled');
    const dpm = payMap(dels.map(o => o.id));
    const d = [...groupBy(dels, o => o.fulfilled_by || '—')]
      .map(([who, os]) => ({
        who,
        deliveries: os.length,
        value: sum(os, 'total'),
        collected: round2(os.reduce((a, o) => a + Object.values(dpm.get(o.id) || {}).reduce((x, y) => x + y, 0), 0)),
      }))
      .sort((a, b) => b.deliveries - a.deliveries);
    const dcols = [
      col('who', 'Delivered by'),
      col('deliveries', 'Deliveries', 'int'),
      col('value', 'Value', 'money'),
      col('collected', 'Paid on these orders', 'money'),
    ];
    return {
      kpis: [
        { label: 'Waiters', value: w.length, fmt: 'int' },
        { label: 'KOTs', value: sum(c, 'kots'), fmt: 'int' },
        { label: 'Deliveries', value: dels.length, fmt: 'int' },
      ],
      tables: [
        { title: 'Waiter performance', columns: wcols, rows: w, totals: autoTotals(wcols, w) },
        { title: 'Captain performance', columns: ccols, rows: c, totals: autoTotals(ccols, c) },
        { title: 'Delivery staff', columns: dcols, rows: d, totals: autoTotals(dcols, d) },
      ],
    };
  },
  commission(p, range) {
    const { where, args } = orderScope(p, range);
    const lines = db
      .prepare(
        `SELECT o.id AS order_id, COALESCE(o.invoice_no, '#' || o.id) AS bill, ${basisDate(p)} AS day, o.served_by, i.name, i.qty, i.line_total, i.commission
      FROM order_items i JOIN orders o ON o.id = i.order_id WHERE ${where} AND o.served_by IS NOT NULL ORDER BY o.served_by, o.id`,
      )
      .all(...args);
    const per = [...groupBy(lines, l => l.served_by)]
      .map(([who, ls]) => ({
        who,
        bills: new Set(ls.map(l => l.order_id)).size,
        items: sum(ls, 'qty'),
        sales: sum(ls, 'line_total'),
        commission: sum(ls, 'commission'),
      }))
      .sort((a, b) => b.commission - a.commission);
    const pcols = [
      col('who', 'Assignee'),
      col('bills', 'Bills', 'int'),
      col('items', 'Items', 'num'),
      col('sales', 'Sales', 'money'),
      col('commission', 'Commission', 'money'),
    ];
    const items = [
      ...groupBy(
        lines.filter(l => l.commission),
        l => `${l.served_by}|${l.name}`,
      ),
    ].map(([k, ls]) => ({ who: k.split('|')[0], name: ls[0].name, qty: sum(ls, 'qty'), sales: sum(ls, 'line_total'), commission: sum(ls, 'commission') }));
    const icols = [
      col('who', 'Assignee'),
      col('name', 'Item'),
      col('qty', 'Qty', 'num'),
      col('sales', 'Sales', 'money'),
      col('commission', 'Commission', 'money'),
    ];
    return {
      kpis: [{ label: 'Commission', value: sum(per, 'commission'), fmt: 'money' }],
      tables: [
        { title: 'Commission by assignee', columns: pcols, rows: per, totals: autoTotals(pcols, per) },
        { title: 'Item wise', columns: icols, rows: items, totals: autoTotals(icols, items) },
      ],
      notes: ['Commission is set per item (Products → Edit) and earned by the person chosen as "Served by" on the bill.'],
    };
  },
  tips(p, range) {
    const ords = orderRows(p, range).filter(o => o.tip > 0);
    const rows = ords.map(o => ({
      order_id: o.id,
      bill: o.bill,
      day: o.day,
      time: o.time,
      served_by: o.served_by || '',
      biller: o.taken_by || '',
      method: PAY_LABEL[o.tip_method] || o.tip_method || '',
      total: o.total,
      tip: o.tip,
    }));
    const cols = [
      col('bill', 'Bill'),
      col('day', 'Date', 'date'),
      col('time', 'Time'),
      col('served_by', 'Served by'),
      col('biller', 'Biller'),
      col('method', 'Paid by'),
      col('total', 'Bill total', 'money'),
      col('tip', 'Tip', 'money'),
    ];
    const per = [...groupBy(rows, r => r.served_by || r.biller || '—')]
      .map(([who, rs]) => ({ who, bills: rs.length, tip: sum(rs, 'tip') }))
      .sort((a, b) => b.tip - a.tip);
    const byM = [...groupBy(rows, r => r.method)].map(([method, rs]) => ({ method, tip: sum(rs, 'tip') }));
    return {
      kpis: [
        { label: 'Tips', value: sum(rows, 'tip'), fmt: 'money' },
        { label: 'Bills with a tip', value: rows.length, fmt: 'int' },
      ],
      tables: [
        {
          title: 'By person',
          columns: [col('who', 'Served by'), col('bills', 'Bills', 'int'), col('tip', 'Tips', 'money')],
          rows: per,
          totals: { who: 'Total', bills: rows.length, tip: sum(rows, 'tip') },
        },
        { title: 'By payment', columns: [col('method', 'Paid by'), col('tip', 'Tips', 'money')], rows: byM },
        { title: 'Tips', columns: cols, rows, totals: autoTotals(cols, rows) },
      ],
      notes: ['Tips are not sales: they are not in the bill total or GST. Cash tips go into the drawer as paid in.'],
    };
  },
  kot_time(p, range) {
    const ks = db
      .prepare(`SELECT * FROM kots WHERE kind = 'new' AND business_date BETWEEN ? AND ? ${outletSql(p, 'outlet_id')} ORDER BY id`)
      .all(range.from, range.to)
      .map(k => ({
        kot: k.kot_no,
        day: k.business_date,
        counter: k.counter_name,
        table: k.table_label || '',
        items: JSON.parse(k.items)
          .map(i => `${deps.fmtQtyS(Number(i.qty))} × ${i.name}`)
          .join(', '),
        sent: k.created_at,
        accepted: k.accepted_at || '',
        done: k.done_at || '',
        minutes: k.done_at ? Math.round(minutesBetween(k.created_at, k.done_at)) : null,
        by: k.taken_by || '',
        accepted_by: k.accepted_by || '',
        done_by: k.done_by || '',
      }));
    const done = ks.filter(k => k.minutes != null);
    const per = [...groupBy(done, k => k.counter)].map(([counter, rs]) => ({
      counter,
      kots: rs.length,
      avg: round2(rs.reduce((a, r) => a + r.minutes, 0) / rs.length),
      max: Math.max(...rs.map(r => r.minutes)),
    }));
    const items = new Map();
    for (const k of db
      .prepare(
        `SELECT items, created_at, done_at FROM kots WHERE kind = 'new' AND done_at IS NOT NULL AND business_date BETWEEN ? AND ? ${outletSql(p, 'outlet_id')}`,
      )
      .all(range.from, range.to)) {
      const m = minutesBetween(k.created_at, k.done_at);
      for (const i of JSON.parse(k.items)) {
        const r = items.get(i.name) || { name: i.name, kots: 0, total: 0 };
        r.kots++;
        r.total += m;
        items.set(i.name, r);
      }
    }
    const irows = [...items.values()].map(r => ({ name: r.name, kots: r.kots, avg: round2(r.total / r.kots) })).sort((a, b) => b.avg - a.avg);
    const cols = [
      col('kot', 'KOT'),
      col('day', 'Date', 'date'),
      col('counter', 'Counter'),
      col('table', 'Table'),
      col('items', 'Items'),
      col('sent', 'Sent', 'datetime'),
      col('accepted', 'Accepted', 'datetime'),
      col('done', 'Finished', 'datetime'),
      ncol('minutes', 'Minutes', 'num'),
      col('by', 'Sent by'),
      col('accepted_by', 'Accepted by'),
      col('done_by', 'Finished by'),
    ];
    return {
      kpis: [
        { label: 'KOTs finished', value: done.length, fmt: 'int' },
        { label: 'Not finished', value: ks.length - done.length, fmt: 'int' },
        { label: 'Average minutes', value: done.length ? round2(done.reduce((a, r) => a + r.minutes, 0) / done.length) : 0, fmt: 'num' },
      ],
      tables: [
        {
          title: 'By counter',
          columns: [col('counter', 'Counter'), col('kots', 'KOTs', 'int'), ncol('avg', 'Average minutes', 'num'), ncol('max', 'Longest', 'num')],
          rows: per,
        },
        { title: 'Item wise process time', columns: [col('name', 'Item'), col('kots', 'KOTs', 'int'), ncol('avg', 'Average minutes', 'num')], rows: irows },
        { title: 'KOTs', columns: cols, rows: ks },
      ],
      notes: ['The live kitchen accepts and finishes each KOT on the KOTs screen of the POS. Minutes run from when the KOT was sent until it was finished.'],
    };
  },
};
