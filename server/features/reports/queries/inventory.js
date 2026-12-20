import { recipeOf } from '../../inventory/service.js';
import { transferView } from '../../inventory/transfers.js';
import { poView } from '../../inventory/purchase-orders.js';
import { supplierBalance } from '../../inventory/suppliers.js';
import { autoTotals, col, groupBy, multiOutlet, ncol, outletList, outletSql, sum } from '../../../lib/report-filters.js';
import { db, getSettings } from '../../../db.js';
import { r3, r4, round2, fmtQtyS } from '../../../lib/money.js';
import { saleLines } from './common.js';
import { fmtShort } from '../../../lib/dates.js';

export const inventoryReports = {
  inv_stock(p) {
    const outs = outletList(p);
    const where = outs.length ? `AND ms.outlet_id IN (${outs.join(',')})` : '';
    const rows = db
      .prepare(
        `SELECT m.*, COALESCE((SELECT SUM(ms.qty) FROM material_stock ms WHERE ms.material_id = m.id ${where}), 0) AS qty FROM materials m
      WHERE m.active = 1 ${p.category ? 'AND m.category = ?' : ''} ORDER BY m.category, m.name`,
      )
      .all(...(p.category ? [p.category] : []))
      .map(m => ({
        name: m.name,
        category: m.category,
        kind: m.kind === 'semi' ? 'Semi-finished' : 'Raw',
        unit: m.unit,
        qty: r3(m.qty),
        min: m.min_level,
        cost: m.cost,
        value: round2(m.qty * m.cost),
        status: m.qty <= 0 ? 'Out of stock' : m.qty < m.min_level ? 'Below minimum' : 'OK',
      }));
    const list = p.low === '1' ? rows.filter(r => r.status !== 'OK') : rows;
    const cols = [
      col('name', 'Material'),
      col('category', 'Category'),
      col('kind', 'Type'),
      col('unit', 'Unit'),
      ncol('qty', 'In stock', 'num'),
      ncol('min', 'Minimum', 'num'),
      ncol('cost', 'Average price', 'money'),
      col('value', 'Stock value', 'money'),
      col('status', 'Status'),
    ];
    return {
      kpis: [
        { label: 'Stock value', value: sum(rows, 'value'), fmt: 'money' },
        { label: 'Below minimum', value: rows.filter(r => r.status !== 'OK').length, fmt: 'int' },
        { label: 'Materials', value: rows.length, fmt: 'int' },
      ],
      tables: [{ title: p.low === '1' ? 'Low stock' : 'Current stock', columns: cols, rows: list, totals: autoTotals(cols, list) }],
    };
  },
  inv_flow(p, range) {
    const outs = outletSql(p, 'outlet_id');
    const open = new Map(
      db
        .prepare(`SELECT material_id, SUM(qty) AS q FROM material_moves WHERE date(created_at) < ? ${outs} GROUP BY material_id`)
        .all(range.from)
        .map(r => [r.material_id, r.q]),
    );
    const mv = db
      .prepare(
        `SELECT material_id, kind, SUM(qty) AS q, SUM(qty * rate) AS v FROM material_moves WHERE date(created_at) BETWEEN ? AND ? ${outs} GROUP BY material_id, kind`,
      )
      .all(range.from, range.to);
    const K = {
      opening: 'adjust',
      count: 'adjust',
      adjust: 'adjust',
      purchase: 'purchase',
      purchase_return: 'returned',
      transfer_in: 'tin',
      transfer_out: 'tout',
      produce: 'made',
      consume: 'used',
      waste: 'waste',
    };
    const rows = db
      .prepare(`SELECT * FROM materials ${p.category ? 'WHERE category = ?' : ''} ORDER BY category, name`)
      .all(...(p.category ? [p.category] : []))
      .map(m => {
        const r = {
          name: m.name,
          unit: m.unit,
          opening: r3(open.get(m.id) || 0),
          purchase: 0,
          returned: 0,
          tin: 0,
          tout: 0,
          made: 0,
          used: 0,
          waste: 0,
          adjust: 0,
          purchase_value: 0,
        };
        for (const x of mv.filter(y => y.material_id === m.id)) {
          const k = K[x.kind] || 'adjust';
          r[k] = r3(r[k] + x.q);
          if (k === 'purchase') r.purchase_value = round2(r.purchase_value + x.v);
        }
        for (const k of ['returned', 'tout', 'used', 'waste']) r[k] = r3(-r[k]);
        r.closing = r3(r.opening + r.purchase - r.returned + r.tin - r.tout + r.made - r.used - r.waste + r.adjust);
        r.avg_purchase = r.purchase ? round2(r.purchase_value / r.purchase) : null;
        r.cost = m.cost;
        r.used_value = round2(r.used * m.cost);
        r.closing_value = round2(r.closing * m.cost);
        return r;
      })
      .filter(r => r.opening || r.closing || r.purchase || r.used || r.waste || r.tin || r.tout || r.made || r.adjust);
    const cols = [
      col('name', 'Material'),
      col('unit', 'Unit'),
      col('opening', 'Opening', 'num'),
      col('purchase', 'Purchased', 'num'),
      col('returned', 'Returned', 'num'),
      col('tin', 'Transfer in', 'num'),
      col('tout', 'Transfer out', 'num'),
      col('made', 'Made', 'num'),
      col('used', 'Used', 'num'),
      col('waste', 'Wasted', 'num'),
      col('adjust', 'Counts & adjustments', 'num'),
      col('closing', 'Closing', 'num'),
      ncol('avg_purchase', 'Average purchase price', 'money'),
      col('purchase_value', 'Purchase value', 'money'),
      col('used_value', 'Used value', 'money'),
      col('closing_value', 'Closing value', 'money'),
    ];
    return {
      kpis: [
        { label: 'Purchased', value: sum(rows, 'purchase_value'), fmt: 'money' },
        { label: 'Used', value: sum(rows, 'used_value'), fmt: 'money' },
        { label: 'Closing value', value: sum(rows, 'closing_value'), fmt: 'money' },
      ],
      tables: [
        {
          title: 'Opening – closing',
          columns: cols,
          rows,
          totals: {
            name: 'Total',
            purchase_value: sum(rows, 'purchase_value'),
            used_value: sum(rows, 'used_value'),
            closing_value: sum(rows, 'closing_value'),
          },
        },
      ],
      notes: ["Quantities are in each material's unit, so only the values add up. Used = consumed by sales and production."],
    };
  },
  inv_consumption(p, range) {
    const mv = db
      .prepare(
        `SELECT mm.*, m.name AS material, m.unit FROM material_moves mm JOIN materials m ON m.id = mm.material_id
      WHERE mm.kind = 'consume' AND date(mm.created_at) BETWEEN ? AND ? ${outletSql(p, 'mm.outlet_id')}`,
      )
      .all(range.from, range.to);
    const byMat = [...groupBy(mv, x => x.material_id)]
      .map(([, xs]) => ({
        name: xs[0].material,
        unit: xs[0].unit,
        qty: r3(-xs.reduce((a, x) => a + x.qty, 0)),
        value: round2(-xs.reduce((a, x) => a + x.qty * x.rate, 0)),
      }))
      .sort((a, b) => b.value - a.value);
    const byItem = [...groupBy(mv, x => String(x.note || '').replace(/^Bill cancelled: /, ''))]
      .map(([item, xs]) => ({ item, value: round2(-xs.reduce((a, x) => a + x.qty * x.rate, 0)), materials: new Set(xs.map(x => x.material_id)).size }))
      .sort((a, b) => b.value - a.value);
    return {
      kpis: [{ label: 'Materials used', value: sum(byMat, 'value'), fmt: 'money' }],
      tables: [
        {
          title: 'By material',
          columns: [col('name', 'Material'), col('unit', 'Unit'), ncol('qty', 'Used', 'num'), col('value', 'Value', 'money')],
          rows: byMat,
          totals: { name: 'Total', value: sum(byMat, 'value') },
        },
        {
          title: 'By item made or sold',
          columns: [col('item', 'Item'), col('materials', 'Materials', 'int'), col('value', 'Material cost', 'money')],
          rows: byItem,
          totals: { item: 'Total', value: sum(byItem, 'value') },
        },
      ],
    };
  },
  inv_order_use(p, range) {
    const rows = db
      .prepare(
        `SELECT mm.order_id, COALESCE(o.invoice_no, '#' || o.id) AS bill, date(mm.created_at) AS day, mm.note AS item, m.name AS material, m.unit, -mm.qty AS qty, -mm.qty * mm.rate AS value
      FROM material_moves mm JOIN materials m ON m.id = mm.material_id JOIN orders o ON o.id = mm.order_id
      WHERE mm.kind = 'consume' AND mm.order_id IS NOT NULL AND date(mm.created_at) BETWEEN ? AND ? ${outletSql(p, 'mm.outlet_id')} ORDER BY mm.order_id, mm.id`,
      )
      .all(range.from, range.to)
      .map(r => ({ ...r, qty: r3(r.qty), value: round2(r.value) }));
    const cols = [
      col('bill', 'Bill'),
      col('day', 'Date', 'date'),
      col('item', 'Item'),
      col('material', 'Material'),
      col('unit', 'Unit'),
      ncol('qty', 'Qty', 'num'),
      col('value', 'Value', 'money'),
    ];
    return {
      kpis: [
        { label: 'Bills', value: new Set(rows.map(r => r.order_id)).size, fmt: 'int' },
        { label: 'Material cost', value: sum(rows, 'value'), fmt: 'money' },
      ],
      tables: [{ title: 'Bill wise consumption', columns: cols, rows, totals: autoTotals(cols, rows) }],
    };
  },
  inv_costing(p, range) {
    const incl = getSettings().prices_include_tax === '1',
      def = Number(getSettings().tax_rate) || 0;
    const recipes = db
      .prepare(
        'SELECT r.id, r.product_id, r.material_id, r.yield_qty, p.name AS product, p.price, p.gst_rate, p.category, m.name AS material, m.unit FROM recipes r LEFT JOIN products p ON p.id = r.product_id LEFT JOIN materials m ON m.id = r.material_id',
      )
      .all()
      .map(r => ({ ...r, cost: recipeOf(`id = ${r.id}`).cost }));
    const prows = recipes
      .filter(r => r.product_id)
      .map(r => {
        const rate = r.gst_rate ?? def,
          net = round2(incl ? (r.price * 100) / (100 + rate) : r.price);
        return {
          product_id: r.product_id,
          name: r.product,
          category: r.category,
          price: net,
          cost: round2(r.cost),
          margin: round2(net - r.cost),
          margin_pct: net ? round2(((net - r.cost) / net) * 100) : 0,
          food_pct: net ? round2((r.cost / net) * 100) : 0,
        };
      })
      .sort((a, b) => a.margin_pct - b.margin_pct);
    const pcols = [
      col('name', 'Item'),
      col('category', 'Category'),
      ncol('price', 'Price (without GST)', 'money'),
      ncol('cost', 'Recipe cost', 'money'),
      ncol('margin', 'Margin', 'money'),
      ncol('margin_pct', 'Margin %', 'pct'),
      ncol('food_pct', 'Food cost %', 'pct'),
    ];
    const srows = recipes
      .filter(r => r.material_id)
      .map(r => ({ name: r.material, unit: r.unit, yield: r.yield_qty, batch: round2(r.cost * r.yield_qty), unit_cost: r4(r.cost) }));
    const scols = [
      col('name', 'Semi-finished'),
      col('unit', 'Unit'),
      ncol('yield', 'Batch makes', 'num'),
      ncol('batch', 'Batch cost', 'money'),
      ncol('unit_cost', 'Cost per unit', 'money'),
    ];
    const costOf = new Map(prows.map(r => [r.product_id, r.cost]));
    const sold = [
      ...groupBy(
        saleLines(p, range).filter(l => costOf.has(l.product_id) && l.bill_kind !== 'comp'),
        l => l.product_id,
      ),
    ]
      .map(([pid, ls]) => {
        const qty = sum(ls, 'qty'),
          net = round2(sum(ls, 'value') - sum(ls, 'share')),
          cost = round2(qty * costOf.get(pid));
        return { name: ls[0].name, qty, net, cost, food_pct: net ? round2((cost / net) * 100) : 0 };
      })
      .sort((a, b) => b.net - a.net);
    const sold_cols = [
      col('name', 'Item'),
      col('qty', 'Sold', 'num'),
      col('net', 'Net sales', 'money'),
      col('cost', 'Material cost', 'money'),
      ncol('food_pct', 'Food cost %', 'pct'),
    ];
    const tn = sum(sold, 'net'),
      tc = sum(sold, 'cost');
    return {
      kpis: [
        { label: 'Food cost % (sold)', value: tn ? round2((tc / tn) * 100) : 0, fmt: 'pct' },
        { label: 'Items with recipes', value: prows.length, fmt: 'int' },
      ],
      tables: [
        { title: 'Recipe costing', columns: pcols, rows: prows },
        {
          title: 'Food cost of items sold',
          columns: sold_cols,
          rows: sold,
          totals: { name: 'Total', qty: sum(sold, 'qty'), net: tn, cost: tc, food_pct: tn ? round2((tc / tn) * 100) : 0 },
        },
        { title: 'Semi-finished costing', columns: scols, rows: srows },
      ],
      notes: ["Costs use each material's current average purchase price."],
    };
  },
  inv_transfers(p, range) {
    const outs = outletList(p);
    const ts = db
      .prepare(
        `SELECT id FROM material_transfers WHERE date(sent_at) BETWEEN ? AND ? ${outs.length ? `AND (from_outlet IN (${outs.join(',')}) OR to_outlet IN (${outs.join(',')}))` : ''} ORDER BY id`,
      )
      .all(range.from, range.to)
      .map(r => transferView(r.id));
    const rows = ts.map(t => {
      const rec = t.items.reduce((a, i) => a + (i.qty_received ?? (t.status === 'received' ? i.qty_sent : 0)) * i.rate, 0);
      return {
        day: t.sent_at.slice(0, 10),
        no: `#${t.id}`,
        from: t.from_name,
        to: t.to_name,
        status: { sent: 'On the way', received: 'Received', cancelled: 'Cancelled' }[t.status],
        items: t.items.map(i => `${fmtQtyS(i.qty_sent)} ${i.unit} ${i.name}`).join(', '),
        sent_value: t.value,
        received_value: t.status === 'received' ? round2(rec) : null,
        short: t.status === 'received' ? round2(t.value - rec) : null,
        sent_by: t.sent_by || '',
        received_by: t.received_by || '',
      };
    });
    const cols = [
      col('no', 'Transfer'),
      col('day', 'Date', 'date'),
      col('from', 'From'),
      col('to', 'To'),
      col('status', 'Status'),
      col('items', 'Items'),
      col('sent_value', 'Value sent', 'money'),
      col('received_value', 'Value received', 'money'),
      col('short', 'Short', 'money'),
      col('sent_by', 'Sent by'),
      col('received_by', 'Received by'),
    ];
    const pairs = [
      ...groupBy(
        rows.filter(r => r.status !== 'Cancelled'),
        r => `${r.from} → ${r.to}`,
      ),
    ].map(([pair, rs]) => ({ pair, transfers: rs.length, value: sum(rs, 'sent_value') }));
    return {
      kpis: [
        { label: 'Transfers', value: rows.length, fmt: 'int' },
        {
          label: 'Value sent',
          value: sum(
            rows.filter(r => r.status !== 'Cancelled'),
            'sent_value',
          ),
          fmt: 'money',
        },
      ],
      tables: [
        {
          title: 'Between outlets (transfer payment)',
          columns: [col('pair', 'From → to'), col('transfers', 'Transfers', 'int'), col('value', 'Value', 'money')],
          rows: pairs,
          totals: { pair: 'Total', value: sum(pairs, 'value') },
        },
        { title: 'Material transfers', columns: cols, rows, totals: autoTotals(cols, rows) },
      ],
    };
  },
  inv_variance(p, range) {
    const rows = db
      .prepare(
        `SELECT mm.*, m.name, m.unit, o.name AS outlet FROM material_moves mm JOIN materials m ON m.id = mm.material_id LEFT JOIN outlets o ON o.id = mm.outlet_id
      WHERE mm.kind = 'count' AND date(mm.created_at) BETWEEN ? AND ? ${outletSql(p, 'mm.outlet_id')} ORDER BY mm.id`,
      )
      .all(range.from, range.to)
      .map(r => ({
        day: r.created_at.slice(0, 10),
        outlet: r.outlet,
        name: r.name,
        unit: r.unit,
        diff: r3(r.qty),
        value: round2(r.qty * r.rate),
        note: r.note || '',
        by: r.created_by || '',
      }));
    const cols = [
      col('day', 'Date', 'date'),
      ...(multiOutlet() ? [col('outlet', 'Outlet')] : []),
      col('name', 'Material'),
      col('unit', 'Unit'),
      ncol('diff', 'Difference', 'num'),
      col('value', 'Value', 'money'),
      col('note', 'Count'),
      col('by', 'Counted by'),
    ];
    const tr = db
      .prepare(
        `SELECT ti.*, m.name, m.unit, t.sent_at, a.name AS from_name, b.name AS to_name FROM transfer_items ti JOIN material_transfers t ON t.id = ti.transfer_id JOIN materials m ON m.id = ti.material_id
      LEFT JOIN outlets a ON a.id = t.from_outlet LEFT JOIN outlets b ON b.id = t.to_outlet WHERE t.status = 'received' AND ti.qty_received < ti.qty_sent - 0.0005 AND date(t.sent_at) BETWEEN ? AND ?`,
      )
      .all(range.from, range.to)
      .map(r => ({
        day: r.sent_at.slice(0, 10),
        route: `${r.from_name} → ${r.to_name}`,
        name: r.name,
        sent: r.qty_sent,
        received: r.qty_received,
        short: r3(r.qty_sent - r.qty_received),
        value: round2((r.qty_sent - r.qty_received) * r.rate),
      }));
    const tcols = [
      col('day', 'Date', 'date'),
      col('route', 'Transfer'),
      col('name', 'Material'),
      ncol('sent', 'Sent', 'num'),
      ncol('received', 'Received', 'num'),
      ncol('short', 'Short', 'num'),
      col('value', 'Value', 'money'),
    ];
    return {
      kpis: [
        { label: 'Count variance', value: sum(rows, 'value'), fmt: 'money' },
        { label: 'Transfer shortfall', value: sum(tr, 'value'), fmt: 'money' },
      ],
      tables: [
        { title: 'Stock count variance', columns: cols, rows, totals: autoTotals(cols, rows) },
        { title: 'Transfer variance', columns: tcols, rows: tr, totals: autoTotals(tcols, tr) },
      ],
      notes: ['A negative difference is stock missing at the count (more used or lost than recorded).'],
    };
  },
  inv_po(p, range) {
    const pos = db
      .prepare(`SELECT id FROM purchase_orders WHERE date(created_at) BETWEEN ? AND ? ${outletSql(p, 'outlet_id')} ORDER BY id`)
      .all(range.from, range.to)
      .map(r => poView(r.id));
    const S = {
      raised: 'Waiting for approval',
      approved: 'Approved',
      partial: 'Part received',
      received: 'Received',
      closed: 'Closed',
      cancelled: 'Cancelled',
    };
    const rows = pos.map(po => ({
      no: `PO-${po.id}`,
      day: po.created_at.slice(0, 10),
      supplier: po.supplier,
      status: S[po.status],
      raised_by: po.raised_by || '',
      approved_by: po.approved_by || '',
      expected: po.expected_on || '',
      value: po.value,
      received_value: round2(po.items.reduce((a, i) => a + i.received_qty * i.rate, 0)),
    }));
    const cols = [
      col('no', 'PO'),
      col('day', 'Date', 'date'),
      col('supplier', 'Supplier'),
      col('status', 'Status'),
      col('raised_by', 'Raised by'),
      col('approved_by', 'Approved by'),
      col('expected', 'Expected', 'date'),
      col('value', 'Ordered value', 'money'),
      col('received_value', 'Received value', 'money'),
    ];
    const items = pos
      .filter(po => po.status !== 'cancelled')
      .flatMap(po =>
        po.items.map(i => ({
          no: `PO-${po.id}`,
          supplier: po.supplier,
          name: i.name,
          unit: i.unit,
          ordered: i.qty,
          received: i.received_qty,
          variance: r3(i.received_qty - i.qty),
          rate: i.rate,
        })),
      );
    const icols = [
      col('no', 'PO'),
      col('supplier', 'Supplier'),
      col('name', 'Material'),
      col('unit', 'Unit'),
      ncol('ordered', 'Ordered', 'num'),
      ncol('received', 'Received', 'num'),
      ncol('variance', 'Variance', 'num'),
      ncol('rate', 'Rate', 'money'),
    ];
    return {
      kpis: [
        { label: 'Purchase orders', value: rows.length, fmt: 'int' },
        { label: 'Waiting for approval', value: pos.filter(x => x.status === 'raised').length, fmt: 'int' },
        { label: 'Ordered value', value: sum(rows, 'value'), fmt: 'money' },
      ],
      tables: [
        { title: 'Purchase orders', columns: cols, rows, totals: autoTotals(cols, rows) },
        { title: 'Ordered vs received', columns: icols, rows: items },
      ],
    };
  },
  inv_manual(p, range) {
    const KIND = { opening: 'Opening stock', count: 'Stock count', adjust: 'Adjustment', waste: 'Wastage', produce: 'Made here' };
    const rows = db
      .prepare(
        `SELECT mm.*, m.name, m.unit, o.name AS outlet FROM material_moves mm JOIN materials m ON m.id = mm.material_id LEFT JOIN outlets o ON o.id = mm.outlet_id
      WHERE mm.kind IN ('opening','count','adjust','waste','produce') AND date(mm.created_at) BETWEEN ? AND ? ${outletSql(p, 'mm.outlet_id')} ORDER BY mm.id`,
      )
      .all(range.from, range.to)
      .map(r => ({
        at: r.created_at,
        outlet: r.outlet,
        kind: KIND[r.kind],
        name: r.name,
        unit: r.unit,
        qty: r3(r.qty),
        value: round2(r.qty * r.rate),
        note: r.note || '',
        by: r.created_by || '',
      }));
    const cols = [
      col('at', 'When', 'datetime'),
      ...(multiOutlet() ? [col('outlet', 'Outlet')] : []),
      col('kind', 'Entry'),
      col('name', 'Material'),
      col('unit', 'Unit'),
      ncol('qty', 'Qty', 'num'),
      col('value', 'Value', 'money'),
      col('note', 'Note'),
      col('by', 'By'),
    ];
    return {
      kpis: [{ label: 'Entries', value: rows.length, fmt: 'int' }],
      tables: [{ title: 'Manual stock entries', columns: cols, rows, totals: autoTotals(cols, rows) }],
    };
  },
  inv_wastage(p, range) {
    const rows = db
      .prepare(
        `SELECT mm.*, m.name, m.unit FROM material_moves mm JOIN materials m ON m.id = mm.material_id WHERE mm.kind = 'waste' AND date(mm.created_at) BETWEEN ? AND ? ${outletSql(p, 'mm.outlet_id')} ORDER BY mm.id`,
      )
      .all(range.from, range.to)
      .map(r => ({
        at: r.created_at,
        name: r.name,
        unit: r.unit,
        qty: r3(-r.qty),
        value: round2(-r.qty * r.rate),
        reason: r.note || '',
        by: r.created_by || '',
      }));
    const per = [...groupBy(rows, r => r.name)]
      .map(([name, rs]) => ({ name, unit: rs[0].unit, qty: r3(rs.reduce((a, r) => a + r.qty, 0)), value: sum(rs, 'value') }))
      .sort((a, b) => b.value - a.value);
    const cols = [
      col('at', 'When', 'datetime'),
      col('name', 'Material'),
      col('unit', 'Unit'),
      ncol('qty', 'Qty', 'num'),
      col('value', 'Value', 'money'),
      col('reason', 'Reason'),
      col('by', 'By'),
    ];
    return {
      kpis: [{ label: 'Wasted', value: sum(rows, 'value'), fmt: 'money' }],
      tables: [
        {
          title: 'By material',
          columns: [col('name', 'Material'), col('unit', 'Unit'), ncol('qty', 'Qty', 'num'), col('value', 'Value', 'money')],
          rows: per,
          totals: { name: 'Total', value: sum(per, 'value') },
        },
        { title: 'Material wastage', columns: cols, rows, totals: autoTotals(cols, rows) },
      ],
    };
  },
  inv_asof(p, range) {
    const at = `${range.to} ${/^\d{2}:\d{2}$/.test(p.time_to || '') ? p.time_to : '23:59'}:59`;
    const rows = db
      .prepare(
        `SELECT m.*, COALESCE((SELECT SUM(qty) FROM material_moves WHERE material_id = m.id AND created_at <= ? ${outletSql(p, 'outlet_id')}), 0) AS q,
      (SELECT rate FROM material_moves WHERE material_id = m.id AND created_at <= ? ORDER BY id DESC LIMIT 1) AS rate_then FROM materials m ORDER BY m.category, m.name`,
      )
      .all(at, at)
      .filter(m => Math.abs(m.q) > 0.0005)
      .map(m => ({
        name: m.name,
        category: m.category,
        unit: m.unit,
        qty: r3(m.q),
        rate: m.rate_then ?? m.cost,
        value: round2(m.q * (m.rate_then ?? m.cost)),
      }));
    const cols = [
      col('name', 'Material'),
      col('category', 'Category'),
      col('unit', 'Unit'),
      ncol('qty', 'In stock', 'num'),
      ncol('rate', 'Price', 'money'),
      col('value', 'Value', 'money'),
    ];
    return {
      kpis: [{ label: `Stock value at ${fmtShort(range.to)}`, value: sum(rows, 'value'), fmt: 'money' }],
      tables: [{ title: `Stock at ${fmtShort(range.to)} ${at.slice(11, 16)}`, columns: cols, rows, totals: autoTotals(cols, rows) }],
      notes: ['Choose the day with the period (its last day is used) and a time with "To time".'],
    };
  },
  ledger(p) {
    const sup = db
      .prepare('SELECT * FROM suppliers ORDER BY name')
      .all()
      .map(s => ({ name: s.name, phone: s.phone || '', side: 'To pay', amount: supplierBalance(s.id) }))
      .filter(r => Math.abs(r.amount) > 0.009);
    const cust = db
      .prepare(
        `SELECT COALESCE(c.name, o.bill_name, 'Walk-in') AS name, COALESCE(c.phone, o.bill_phone, '') AS phone, SUM(o.total - o.paid) AS amount, COUNT(*) AS bills
      FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.status NOT IN ('cancelled','quote') AND o.total - o.paid > 0.009 ${outletSql(p, 'o.outlet_id')}
      GROUP BY COALESCE(c.id, o.bill_phone) ORDER BY amount DESC`,
      )
      .all()
      .map(r => ({ name: r.name, phone: r.phone, side: 'To collect', bills: r.bills, amount: round2(r.amount) }));
    const scols = [col('name', 'Supplier'), col('phone', 'Phone'), col('amount', 'To pay', 'money')];
    const ccols = [col('name', 'Customer'), col('phone', 'Phone'), col('bills', 'Bills', 'int'), col('amount', 'To collect', 'money')];
    return {
      kpis: [
        { label: 'To pay suppliers', value: sum(sup, 'amount'), fmt: 'money' },
        { label: 'To collect from customers', value: sum(cust, 'amount'), fmt: 'money' },
      ],
      tables: [
        { title: 'Suppliers', columns: scols, rows: sup, totals: autoTotals(scols, sup) },
        { title: 'Customers', columns: ccols, rows: cust, totals: autoTotals(ccols, cust) },
      ],
      notes: ['As of now; the period does not apply. Wholesale accounts also have statements under Wholesale.'],
    };
  },
};
