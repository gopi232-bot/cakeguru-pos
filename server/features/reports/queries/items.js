import {
  PERIOD_NAME,
  addTax,
  addTo,
  autoTotals,
  col,
  groupBy,
  hourLabel,
  isInterState,
  ncol,
  orderScope,
  periodCol,
  periodOf,
  sum,
  taxColumns,
} from '../../../lib/report-filters.js';
import { db } from '../../../db.js';
import { round2 } from '../../../lib/money.js';
import { orderRows, saleLines } from './common.js';

export const itemsReports = {
  items(p, range) {
    const { where, args } = orderScope(p, range);
    const lines = db
      .prepare(
        `SELECT oi.product_id, oi.name, oi.qty, CASE WHEN o.bill_kind = 'comp' THEN 0 ELSE oi.line_total END AS line_total, oi.details, COALESCE(pr.category, CASE WHEN oi.details LIKE '%"kind":"cake"%' THEN 'Custom cakes' ELSE 'Other' END) AS category
      FROM order_items oi JOIN orders o ON o.id = oi.order_id LEFT JOIN products pr ON pr.id = oi.product_id WHERE ${where}`,
      )
      .all(...args);
    const deptOf = new Map(
      db
        .prepare('SELECT product_id, department_id FROM product_departments')
        .all()
        .reduce((m, r) => m.set(r.product_id, [...(m.get(r.product_id) || []), r.department_id]), new Map()),
    );
    const cat = new Map(
      db
        .prepare('SELECT id, category FROM products')
        .all()
        .map(r => [r.id, r.category]),
    );
    const agg = new Map();
    const add = (key, name, category, qty, revenue, pid) => {
      if (p.category && category !== p.category) return;
      if (p.department && !(deptOf.get(pid) || []).includes(Number(p.department))) return;
      const x = agg.get(key) || { name, category, qty: 0, revenue: 0 };
      x.qty = round2(x.qty + qty);
      x.revenue = round2(x.revenue + revenue);
      agg.set(key, x);
    };
    for (const l of lines) {
      const d = l.details ? JSON.parse(l.details) : null;
      // "What was made" counts what's inside bundles; revenue stays on the bundle line.
      if (p.expand === '1' && d?.kind === 'bundle') {
        for (const g of d.groups) for (const c of g.items) add(c.product_id, c.name, cat.get(c.product_id) || 'Other', c.qty * l.qty, 0, c.product_id);
      } else add(l.product_id || `x:${l.name}`, l.name, l.category, l.qty, l.line_total, l.product_id);
    }
    const rows = [...agg.values()].sort((a, b) => b.revenue - a.revenue || b.qty - a.qty);
    const total = sum(rows, 'revenue');
    rows.forEach(r => {
      r.share = total ? round2((r.revenue / total) * 100) : 0;
    });
    const byCat = [
      ...rows
        .reduce((m, r) => {
          const x = m.get(r.category) || { category: r.category, qty: 0, revenue: 0 };
          x.qty = round2(x.qty + r.qty);
          x.revenue = round2(x.revenue + r.revenue);
          return m.set(r.category, x);
        }, new Map())
        .values(),
    ].sort((a, b) => b.revenue - a.revenue);
    return {
      kpis: [
        { label: 'Items', value: sum(rows, 'qty'), fmt: 'num' },
        { label: 'Revenue', value: total, fmt: 'money' },
        { label: 'Products', value: rows.length, fmt: 'int' },
      ],
      tables: [
        {
          title: 'By category',
          columns: [col('category', 'Category'), col('qty', 'Qty', 'num'), col('revenue', 'Revenue', 'money')],
          rows: byCat,
          totals: { category: 'Total', qty: sum(byCat, 'qty'), revenue: total },
        },
        {
          title: 'By product',
          columns: [
            col('name', 'Product'),
            col('category', 'Category'),
            col('qty', 'Qty', 'num'),
            col('revenue', 'Revenue', 'money'),
            col('share', '% of revenue', 'pct'),
          ],
          rows,
        },
      ],
      notes: p.expand === '1' ? ['Bundles are counted as the items inside them; their revenue is not split across items.'] : [],
    };
  },
  item_status(p, range) {
    const lines = saleLines({ ...p, status: 'all' }, range);
    const rows = [...groupBy(lines, l => l.product_id || `x:${l.name}`)]
      .map(([, ls]) => {
        const r = { category: ls[0].category, code: ls[0].code ?? '', name: ls[0].name };
        for (const l of ls) {
          const k = l.status === 'cancelled' ? 'cx' : l.bill_kind === 'comp' ? 'comp' : 'ok';
          addTo(r, `${k}_qty`, l.qty);
          addTo(r, `${k}_amt`, k === 'comp' ? l.line_total : l.total);
        }
        r.qty = round2((r.ok_qty || 0) + (r.comp_qty || 0) + (r.cx_qty || 0));
        r.amt = round2((r.ok_amt || 0) + (r.comp_amt || 0) + (r.cx_amt || 0));
        return r;
      })
      .sort((a, b) => a.category.localeCompare(b.category) || (b.ok_amt || 0) - (a.ok_amt || 0));
    const cols = [
      col('category', 'Category'),
      col('code', 'Code'),
      col('name', 'Item'),
      col('ok_qty', 'Sold qty', 'num'),
      col('ok_amt', 'Sold amount', 'money'),
      col('comp_qty', 'Complimentary qty', 'num'),
      col('comp_amt', 'Complimentary value', 'money'),
      col('cx_qty', 'Cancelled qty', 'num'),
      col('cx_amt', 'Cancelled amount', 'money'),
      col('qty', 'Total qty', 'num'),
      col('amt', 'Total amount', 'money'),
    ];
    return {
      kpis: [
        { label: 'Sold', value: sum(rows, 'ok_amt'), fmt: 'money' },
        { label: 'Complimentary', value: sum(rows, 'comp_amt'), fmt: 'money' },
        { label: 'Cancelled', value: sum(rows, 'cx_amt'), fmt: 'money' },
      ],
      tables: [{ title: 'Items by result', columns: cols, rows, totals: autoTotals(cols, rows) }],
    };
  },
  item_day(p, range) {
    const per = p.period || 'day';
    const lines = saleLines(p, range).filter(l => !p.category || l.category === p.category);
    const rows = [...groupBy(lines, l => `${l.product_id || l.name}|${periodOf(l.day, per)}`)]
      .map(([, ls]) => ({
        name: ls[0].name,
        category: ls[0].category,
        code: ls[0].code ?? '',
        period: periodOf(ls[0].day, per),
        qty: sum(ls, 'qty'),
        total: sum(ls, 'total'),
      }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.period.localeCompare(b.period));
    const cols = [
      col('name', 'Item'),
      col('code', 'Code'),
      col('category', 'Category'),
      periodCol('period', per),
      col('qty', 'Qty', 'num'),
      col('total', 'Total', 'money'),
    ];
    return {
      kpis: [
        { label: 'Qty', value: sum(rows, 'qty'), fmt: 'num' },
        { label: 'Total', value: sum(rows, 'total'), fmt: 'money' },
      ],
      tables: [{ title: `Items by ${(PERIOD_NAME[per] || 'day').toLowerCase()}`, columns: cols, rows, totals: autoTotals(cols, rows) }],
    };
  },
  item_hourly(p, range) {
    const lines = saleLines(p, range).filter(l => !p.category || l.category === p.category);
    const ords = orderRows(p, range).filter(o => o.bill_kind !== 'comp');
    const hours = [...groupBy(ords, o => o.created_at.slice(11, 13))]
      .map(([h, os]) => ({ hour: hourLabel(h), h, bills: os.length, total: sum(os, 'total'), avg: round2(sum(os, 'total') / os.length) }))
      .sort((a, b) => a.h.localeCompare(b.h));
    const rows = [...groupBy(lines, l => `${l.hour}|${l.product_id || l.name}`)]
      .map(([, ls]) => ({
        hour: hourLabel(ls[0].hour),
        h: ls[0].hour,
        name: ls[0].name,
        price: ls[0].unit_price,
        qty: sum(ls, 'qty'),
        value: sum(ls, 'value'),
        discount: sum(ls, 'share'),
        tax: sum(ls, 'tax'),
        total: sum(ls, 'total'),
        net: round2(sum(ls, 'value') - sum(ls, 'share')),
      }))
      .sort((a, b) => a.h.localeCompare(b.h) || b.total - a.total);
    const cols = [
      col('hour', 'Hour'),
      col('name', 'Item'),
      ncol('price', 'Price', 'money'),
      col('qty', 'Qty', 'num'),
      col('value', 'Net amount', 'money'),
      col('discount', 'Discount', 'money'),
      col('tax', 'Tax', 'money'),
      col('total', 'Total sales', 'money'),
      col('net', 'Net sales (net − discount)', 'money'),
    ];
    const hcols = [col('hour', 'Hour'), col('bills', 'Bills', 'int'), col('total', 'Total', 'money'), ncol('avg', 'Average bill', 'money')];
    return {
      chart: { title: 'Sales by hour', points: hours.map(h => ({ label: h.hour, value: h.total })) },
      kpis: [
        { label: 'Busiest hour', value: [...hours].sort((a, b) => b.total - a.total)[0]?.hour || '—', fmt: 'text' },
        { label: 'Total', value: sum(hours, 'total'), fmt: 'money' },
      ],
      tables: [
        { title: 'Bills by hour', columns: hcols, rows: hours, totals: autoTotals(hcols, hours) },
        { title: 'Items by hour', columns: cols, rows, totals: autoTotals(cols, rows) },
      ],
    };
  },
  item_bills(p, range) {
    const lines = saleLines(p, range).filter(l => !p.category || l.category === p.category);
    const rows = lines.map(l => ({
      id: l.order_id,
      day: l.day,
      time: l.created_at.slice(11, 16),
      bill: l.bill,
      name: l.name,
      code: l.code ?? '',
      category: l.category,
      hsn: l.hsn,
      price: l.unit_price,
      qty: l.qty,
      value: l.value,
      discount: l.share,
      tax: l.tax,
      total: l.total,
      otype: l.otype,
      table: l.table_label || '',
      biller: l.taken_by || '',
      customer: l.customer,
      phone: l.phone,
      status: l.bill_kind === 'comp' ? 'Complimentary' : l.status === 'cancelled' ? 'Cancelled' : 'Sold',
    }));
    const cols = [
      col('day', 'Date', 'date'),
      col('time', 'Time'),
      col('bill', 'Bill no.'),
      col('name', 'Item'),
      col('code', 'Code'),
      col('category', 'Category'),
      col('hsn', 'HSN'),
      ncol('price', 'Price', 'money'),
      col('qty', 'Qty', 'num'),
      col('value', 'Sub total', 'money'),
      col('discount', 'Discount', 'money'),
      col('tax', 'Tax', 'money'),
      col('total', 'Final total', 'money'),
      col('otype', 'Order type'),
      col('table', 'Table'),
      col('biller', 'Biller'),
      col('customer', 'Customer'),
      col('phone', 'Phone'),
      col('status', 'Status'),
    ];
    return {
      kpis: [
        { label: 'Lines', value: rows.length, fmt: 'int' },
        { label: 'Total', value: sum(rows, 'total'), fmt: 'money' },
      ],
      tables: [{ title: 'Items with bill numbers', columns: cols, rows: rows.map(r => ({ ...r, order_id: r.id })), totals: autoTotals(cols, rows) }],
    };
  },
  biller_items(p, range) {
    const lines = saleLines(p, range).filter(l => l.bill_kind !== 'comp');
    const rows = [...groupBy(lines, l => `${l.taken_by || '—'}|${l.product_id || l.name}`)]
      .map(([, ls]) => ({
        biller: ls[0].taken_by || '—',
        category: ls[0].category,
        code: ls[0].code ?? '',
        name: ls[0].name,
        qty: sum(ls, 'qty'),
        total: sum(ls, 'total'),
      }))
      .sort((a, b) => a.biller.localeCompare(b.biller) || b.total - a.total);
    const cols = [
      col('biller', 'Biller'),
      col('category', 'Category'),
      col('code', 'Code'),
      col('name', 'Item'),
      col('qty', 'Qty', 'num'),
      col('total', 'Total', 'money'),
    ];
    return {
      kpis: [
        { label: 'Billers', value: new Set(rows.map(r => r.biller)).size, fmt: 'int' },
        { label: 'Total', value: sum(rows, 'total'), fmt: 'money' },
      ],
      tables: [{ title: 'Biller wise items', columns: cols, rows, totals: autoTotals(cols, rows) }],
    };
  },
  category(p, range) {
    const lines = saleLines(p, range).filter(l => l.bill_kind !== 'comp');
    const inter = isInterState();
    const rows = [...groupBy(lines, l => l.category)]
      .map(([category, ls]) => {
        const r = { category, bills: new Set(ls.map(l => l.order_id)).size, qty: sum(ls, 'qty'), value: sum(ls, 'value'), discount: sum(ls, 'share') };
        for (const l of ls) addTax(r, l.rate, l.tax, l.taxable, inter);
        r.net = round2(r.value - r.discount);
        r.total = sum(ls, 'total');
        return r;
      })
      .sort((a, b) => b.total - a.total);
    const all = sum(rows, 'total');
    rows.forEach(r => {
      r.share = all ? round2((r.total / all) * 100) : 0;
    });
    const cols = [
      col('category', 'Category'),
      col('bills', 'Bills', 'int'),
      col('qty', 'Items', 'num'),
      col('value', 'Net amount', 'money'),
      col('discount', 'Discount', 'money'),
      col('net', 'Net sales', 'money'),
      col('taxable', 'Taxable', 'money'),
      col('exempt', 'Non-taxable', 'money'),
      ...taxColumns(
        lines.map(l => l.rate),
        inter,
      ),
      col('tax', 'Total tax', 'money'),
      col('total', 'Total sales', 'money'),
      col('share', '% of sales', 'pct'),
    ];
    const t = autoTotals(cols, rows);
    t.bills = new Set(lines.map(l => l.order_id)).size;
    return {
      kpis: [
        { label: 'Categories', value: rows.length, fmt: 'int' },
        { label: 'Total', value: all, fmt: 'money' },
      ],
      tables: [{ title: 'Category wise', columns: cols, rows, totals: t }],
    };
  },
  cakes(p, range) {
    const lines = saleLines(p, range).filter(l => l.details && /"kind":"cake(_addon)?"/.test(l.details));
    const flav = [],
      cakes = [],
      addons = [];
    for (const l of lines) {
      const d = JSON.parse(l.details);
      if (d.kind === 'cake') {
        cakes.push({ weight: Number(d.weight) || 0, type: d.cake_type || '', amount: l.total });
        for (const f of d.flavours || [])
          flav.push({ flavour: f.name, type: d.cake_type || '', weight: Number(f.qty) || 0, amount: round2(Number(f.amount) || 0) });
      } else addons.push({ name: l.name, qty: l.qty, amount: l.total });
    }
    const v = [...groupBy(flav, f => `${f.flavour}|${f.type}`)]
      .map(([, fs]) => ({
        flavour: fs[0].flavour,
        type: fs[0].type,
        cakes: fs.length,
        weight: round2(fs.reduce((s, f) => s + f.weight, 0)),
        amount: sum(fs, 'amount'),
      }))
      .sort((a, b) => b.amount - a.amount);
    const w = [...groupBy(cakes, c => `${c.weight}|${c.type}`)]
      .map(([, cs]) => ({ weight: cs[0].weight, type: cs[0].type, cakes: cs.length, amount: sum(cs, 'amount') }))
      .sort((a, b) => a.weight - b.weight || a.type.localeCompare(b.type));
    const a = [...groupBy(addons, x => x.name)]
      .map(([name, xs]) => ({ name, qty: sum(xs, 'qty'), amount: sum(xs, 'amount') }))
      .sort((x, y) => y.amount - x.amount);
    const c1 = [
      col('flavour', 'Flavour'),
      col('type', 'Cake type'),
      col('cakes', 'Cakes', 'int'),
      col('weight', 'Total weight (kg)', 'num'),
      col('amount', 'Amount (before discount)', 'money'),
    ];
    const c2 = [ncol('weight', 'Cake weight (kg)', 'num'), col('type', 'Cake type'), col('cakes', 'Cakes', 'int'), col('amount', 'Amount', 'money')];
    const c3 = [col('name', 'Add-on'), col('qty', 'Qty', 'num'), col('amount', 'Amount', 'money')];
    return {
      kpis: [
        { label: 'Cakes', value: cakes.length, fmt: 'int' },
        { label: 'Cake sales', value: sum(lines, 'total'), fmt: 'money' },
      ],
      tables: [
        { title: 'Flavours (variations)', columns: c1, rows: v, totals: autoTotals(c1, v) },
        { title: 'By weight', columns: c2, rows: w, totals: autoTotals(c2, w) },
        { title: 'Add-ons', columns: c3, rows: a, totals: autoTotals(c3, a) },
      ],
    };
  },
  groups(p, range) {
    const by = ['brand', 'tag'].includes(p.by) ? p.by : 'group';
    const label = { group: 'Group', brand: 'Brand', tag: 'Tag' }[by];
    const meta = new Map(
      db
        .prepare('SELECT id, item_group, brand, tags FROM products')
        .all()
        .map(x => [x.id, x]),
    );
    const keys = l => {
      const m = meta.get(l.product_id) || {};
      if (by === 'tag') {
        const t = String(m.tags || '')
          .split(',')
          .map(x => x.trim())
          .filter(Boolean);
        return t.length ? t : ['No tag'];
      }
      return [(by === 'brand' ? m.brand : m.item_group) || `No ${label.toLowerCase()}`];
    };
    const lines = saleLines(p, range).filter(l => l.bill_kind !== 'comp');
    const inter = isInterState(),
      out = new Map();
    for (const l of lines)
      for (const k of keys(l)) {
        const r = out.get(k) || { name: k, bills: new Set(), qty: 0 };
        r.bills.add(l.order_id);
        addTo(r, 'qty', l.qty);
        addTo(r, 'value', l.value);
        addTo(r, 'discount', l.share);
        addTo(r, 'total', l.total);
        addTax(r, l.rate, l.tax, l.taxable, inter);
        out.set(k, r);
      }
    const total = sum(lines, 'total');
    const rows = [...out.values()]
      .map(r => ({ ...r, bills: r.bills.size, net: round2(r.value - r.discount), share_pct: total ? round2((r.total / total) * 100) : 0 }))
      .sort((a, b) => b.total - a.total);
    const cols = [
      col('name', label),
      col('bills', 'Bills', 'int'),
      col('qty', 'Qty', 'num'),
      col('value', 'My amount', 'money'),
      col('discount', 'Discount', 'money'),
      col('net', 'Net sales', 'money'),
      col('exempt', 'Non-taxable', 'money'),
      ...taxColumns(
        lines.map(l => l.rate),
        inter,
      ),
      col('tax', 'Tax', 'money'),
      col('total', 'Total', 'money'),
      ncol('share_pct', '% of sales', 'pct'),
    ];
    const items = [...groupBy(lines, l => `${keys(l)[0]}|${l.name}`)]
      .map(([k, ls]) => ({
        name: k.split('|')[0],
        item: ls[0].name,
        qty: sum(ls, 'qty'),
        net: round2(sum(ls, 'value') - sum(ls, 'share')),
        total: sum(ls, 'total'),
      }))
      .sort((a, b) => a.name.localeCompare(b.name) || b.total - a.total);
    const icols = [col('name', label), col('item', 'Item'), col('qty', 'Qty', 'num'), col('net', 'Net sales', 'money'), col('total', 'Total', 'money')];
    return {
      kpis: [
        { label: `${label}s`, value: rows.length, fmt: 'int' },
        { label: 'Total', value: total, fmt: 'money' },
      ],
      tables: [
        { title: `${label} wise`, columns: cols, rows, totals: { ...autoTotals(cols, rows), share_pct: null } },
        { title: `Items by ${label.toLowerCase()}`, columns: icols, rows: items, totals: autoTotals(icols, items) },
      ],
      notes: by === 'tag' ? ['An item with several tags counts under each tag, so the tag totals can add up to more than the sales.'] : [],
    };
  },
};
