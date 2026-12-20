// Production: the business rules. See README.md.
import { db } from '../../db.js';
import { isDate, today } from '../../lib/dates.js';
import { round2 } from '../../lib/money.js';
import { requestContext } from '../../platform/context.js';
import { productById, productRows } from '../products/service.js';
import { componentLines } from '../products/taxes.js';
import { pendingStanding, wholesaleOutlet } from '../wholesale/service.js';

// What an outlet makes: its own orders plus those of the outlets it supplies (a central kitchen).
export function productionScope() {
  return [
    requestContext().outletId,
    ...db
      .prepare('SELECT id FROM outlets WHERE supplied_by = ? AND active = 1')
      .all(requestContext().outletId)
      .map(r => r.id),
  ];
}
export const getProduction = req => {
  const date = isDate(req.query.date) ? req.query.date : today();
  const scope = productionScope();
  const here = requestContext().outletId;
  // R85: a shop's own orders reach the kitchen through its supervisor's indent, so they are not counted again here.
  const lines = db
    .prepare(
      `
    SELECT oi.product_id, oi.name, oi.qty, oi.details, o.type
    FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE o.pickup_date = ? AND o.status NOT IN ('cancelled','quote')
      AND ((o.type = 'wholesale' AND o.outlet_id IN (${scope.join(',')})) OR (o.type = 'order' AND o.outlet_id = ?))`,
    )
    .all(date, here);
  const info = new Map(productRows().map(p => [p.id, p]));
  const lookup = id => info.get(id) || productById(id) || { category: 'Other', departments: [] };

  const map = new Map();
  const add = (pid, name, kind, qty) => {
    const sized = lookup(pid).kind === 'sized',
      key = sized ? `${pid}|${name}` : pid; // R78: each size on its own row
    if (!map.has(key)) {
      const p = lookup(pid);
      map.set(key, {
        product_id: pid,
        name: sized ? name : p.name || name,
        category: p.category,
        departments: p.departments,
        retail: 0,
        wholesale: 0,
        standing: 0,
        indents: 0,
        by_shop: {},
      });
    }
    map.get(key)[kind] += qty;
    return map.get(key);
  };
  // Bundles count as their components. Custom cakes are the icing team's (R85).
  for (const l of lines) {
    const kind = l.type === 'wholesale' ? 'wholesale' : 'retail';
    for (const c of componentLines([l])) add(c.product_id, c.name, kind, c.qty);
  }
  const standing = scope.includes(wholesaleOutlet()) ? pendingStanding(date) : [];
  for (const s of standing) add(s.product_id, s.product_name, 'standing', s.qty);
  // What each shop's supervisor has sent for the date. A draft is not sent yet.
  const indented = db
    .prepare(
      `SELECT i.outlet_id, ii.product_id, p.name, SUM(ii.qty_requested) AS qty FROM indent_items ii JOIN indents i ON i.id = ii.indent_id
    JOIN products p ON p.id = ii.product_id WHERE i.kitchen_id = ? AND i.date = ? AND i.status IN ('submitted','dispatched','received') GROUP BY i.outlet_id, ii.product_id`,
    )
    .all(here, date);
  for (const r of indented) {
    const row = add(r.product_id, r.name, 'indents', r.qty);
    row.by_shop[r.outlet_id] = (row.by_shop[r.outlet_id] || 0) + r.qty;
  }
  const supplied = db.prepare('SELECT id, name FROM outlets WHERE supplied_by = ? AND active = 1 ORDER BY name').all(here);
  const sent = new Set(indented.map(r => r.outlet_id));

  const items = [...map.values()]
    .map(i => ({ ...i, total: i.retail + i.wholesale + i.standing + i.indents }))
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

  const departments = db.prepare('SELECT * FROM departments ORDER BY sort, name').all();
  return {
    date,
    items,
    departments,
    standing_pending: standing.length,
    supplies_shops: supplied.length > 0,
    shops: supplied.filter(o => sent.has(o.id)),
    no_indent: supplied.filter(o => !sent.has(o.id)).map(o => o.name),
  };
};
export const getLayerReport = req => {
  const date = isDate(req.query.date) ? req.query.date : today();
  const rows = db
    .prepare(
      `SELECT oi.qty, oi.details FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE oi.details IS NOT NULL AND o.pickup_date = ? AND o.status NOT IN ('cancelled','quote') AND o.outlet_id IN (${productionScope().join(',')})`,
    )
    .all(date);
  const layers = new Map(),
    fillings = new Map(),
    frostings = new Map(),
    sponges = new Map();
  const bump = (map, key, base, n) => {
    if (!map.has(key)) map.set(key, { ...base, count: 0 });
    map.get(key).count += n;
  };
  let cakes = 0;
  for (const r of rows) {
    const d = JSON.parse(r.details);
    if (d.kind === 'cake' && Array.isArray(d.flavours) && !Array.isArray(d.tiers)) {
      cakes += r.qty;
      for (const f of d.flavours)
        if (f?.name && f.qty > 0) {
          const size = `${round2(f.qty)} ${f.uom || 'kg'}`;
          bump(sponges, `${f.name}|${size}`, { flavour: f.name, size, kg: f.uom === 'kg' || !f.uom ? round2(f.qty) : 0 }, r.qty);
        }
      continue;
    }
    if (d.version !== 2 || !Array.isArray(d.tiers)) continue;
    cakes += r.qty;
    for (const t of d.tiers) {
      for (const l of t.layers || []) bump(layers, `${l.name}|${t.size}`, { flavor: l.name, size: t.size }, r.qty);
      for (const f of t.fillings || []) bump(fillings, `${f.name}|${t.size}`, { filling: f.name, size: t.size }, r.qty);
      if (t.frosting) bump(frostings, `${t.frosting.name}|${t.size}`, { frosting: t.frosting.name, size: t.size }, r.qty);
    }
  }
  const sort = (a, b) => Object.values(a)[0].localeCompare(Object.values(b)[0]) || a.size.localeCompare(b.size, undefined, { numeric: true });
  return {
    date,
    cakes,
    sponges: [...sponges.values()].sort(sort),
    layers: [...layers.values()].sort(sort),
    fillings: [...fillings.values()].sort(sort),
    frostings: [...frostings.values()].sort(sort),
  };
};
