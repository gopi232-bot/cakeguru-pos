import { autoTotals, col, groupBy, ncol, sum } from '../../../lib/report-filters.js';
import { round2 } from '../../../lib/money.js';
import { deps } from '../deps.js';

export const kitchenReports = {
  ck_orders(p, range) {
    const rows = deps.kitchenReportRows(p, range);
    const cols = [
      col('bill', 'Order'),
      col('outlet', 'Outlet'),
      col('day', 'Delivery date', 'date'),
      col('time', 'Time'),
      col('guest', 'Guest'),
      col('cake', 'Cake'),
      col('type', 'Type'),
      col('kg', 'Kg', 'num'),
      col('state', 'Status'),
      col('chef', 'Chef'),
      col('due', 'Ready by', 'datetime'),
      col('ready', 'Prepared', 'datetime'),
      col('on_time', 'On time?'),
    ];
    return {
      kpis: [
        { label: 'Orders', value: rows.length, fmt: 'int' },
        { label: 'Total kg', value: sum(rows, 'kg'), fmt: 'num' },
        { label: 'Prepared', value: rows.filter(r => r.ready).length, fmt: 'int' },
        { label: 'Not prepared yet', value: rows.filter(r => !r.ready).length, fmt: 'int' },
      ],
      tables: [{ title: 'Cake orders', columns: cols, rows, totals: autoTotals(cols, rows) }],
    };
  },
  ck_flavours(p, range) {
    const cakes = new Map(),
      options = new Map();
    for (const r of deps.kitchenReportRows(p, range)) {
      for (const c of r.card.cakes)
        for (const f of c.details.flavours) {
          const key = `${f.name}|${c.details.cake_type}|${f.uom}`,
            x = cakes.get(key) || { flavour: f.name, type: c.details.cake_type, uom: f.uom, qty: 0, ids: new Set() };
          x.qty = round2(x.qty + f.qty * (c.qty || 1));
          x.ids.add(r.id);
          cakes.set(key, x);
        }
      for (const a of r.card.addons) {
        const key = `${a.name}|${a.unit || ''}`,
          x = options.get(key) || { option: a.name, unit: a.unit || '', qty: 0 };
        x.qty = round2(x.qty + a.qty);
        options.set(key, x);
      }
    }
    const rows = [...cakes.values()].map(({ ids, ...x }) => ({ ...x, orders: ids.size })).sort((a, b) => b.qty - a.qty);
    const c1 = [col('flavour', 'Flavour'), col('type', 'Cake type'), col('orders', 'Orders', 'int'), col('qty', 'Total', 'num'), col('uom', 'Unit')];
    const c2 = [col('option', 'Option'), col('qty', 'Total', 'num'), col('unit', 'Unit')];
    return {
      kpis: [
        { label: 'Flavours', value: new Set(rows.map(r => r.flavour)).size, fmt: 'int' },
        {
          label: 'Total',
          value: sum(
            rows.filter(r => r.uom === 'kg'),
            'qty',
          ),
          fmt: 'num',
        },
      ],
      tables: [
        { title: 'Flavours', columns: c1, rows },
        { title: 'Options', columns: c2, rows: [...options.values()] },
      ],
      notes: ['Total is in kg.'],
    };
  },
  ck_chefs(p, range) {
    const rows = deps.kitchenReportRows(p, range).filter(r => r.chef);
    const byChef = [...groupBy(rows, r => r.chef)]
      .map(([chef, rs]) => {
        const made = rs.filter(r => r.ready),
          timed = made.filter(r => r.minutes != null);
        return {
          chef,
          in_process: rs.length - made.length,
          prepared: made.length,
          kg: round2(sum(made, 'kg')),
          on_time: made.filter(r => r.on_time === 'On time').length,
          late: made.filter(r => r.on_time === 'Late').length,
          avg: timed.length ? Math.round(sum(timed, 'minutes') / timed.length) : null,
        };
      })
      .sort((a, b) => b.prepared - a.prepared);
    const cols = [
      col('chef', 'Chef'),
      col('in_process', 'In process', 'int'),
      col('prepared', 'Prepared', 'int'),
      col('kg', 'Kg prepared', 'num'),
      col('on_time', 'On time', 'int'),
      col('late', 'Late', 'int'),
      ncol('avg', 'Average minutes', 'int'),
    ];
    return {
      kpis: [
        { label: 'Prepared', value: sum(byChef, 'prepared'), fmt: 'int' },
        { label: 'On time', value: sum(byChef, 'on_time'), fmt: 'int' },
        { label: 'Late', value: sum(byChef, 'late'), fmt: 'int' },
      ],
      tables: [{ title: 'Chef wise', columns: cols, rows: byChef, totals: autoTotals(cols, byChef) }],
      notes: ['Average minutes run from Start preparing to Prepared.'],
    };
  },
  ck_delayed(p, range) {
    const rows = deps
      .kitchenReportRows(p, range)
      .filter(r => r.on_time === 'Late' || r.on_time === 'Overdue')
      .sort((a, b) => b.late - a.late);
    const cols = [
      col('bill', 'Order'),
      col('outlet', 'Outlet'),
      col('day', 'Delivery date', 'date'),
      col('time', 'Time'),
      col('cake', 'Cake'),
      col('chef', 'Chef'),
      col('due', 'Ready by', 'datetime'),
      col('ready', 'Prepared', 'datetime'),
      col('state', 'Status'),
      ncol('late', 'Minutes late', 'int'),
    ];
    return {
      kpis: [
        { label: 'Delayed cakes', value: rows.length, fmt: 'int' },
        { label: 'Still not prepared', value: rows.filter(r => !r.ready).length, fmt: 'int' },
      ],
      tables: [{ title: 'Delayed cakes', columns: cols, rows }],
      notes: ['Prepared after the kitchen deadline, or past it and still not prepared.'],
    };
  },
};
