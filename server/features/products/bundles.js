// Products: the business rules. See README.md.
import { db, tx } from '../../db.js';
import { need } from '../../lib/http.js';
import { round2 } from '../../lib/money.js';
import { loadBundle, productById, setCode, setDepartments, setSeasons } from './service.js';

export function saveBundle(productId, b) {
  need(['fixed', 'sum', 'sum_plus'].includes(b.price_mode), 'Pick a price mode');
  const groups = Array.isArray(b.groups) ? b.groups : [];
  need(groups.length, 'Add at least one group of choices');
  for (const [i, g] of groups.entries()) {
    const label = `Group ${i + 1}`;
    need(String(g.name || '').trim(), `${label}: name is required`);
    const min = Number(g.min_qty),
      max = Number(g.max_qty);
    need(Number.isInteger(min) && Number.isInteger(max) && min >= 0 && max >= 1 && min <= max, `${label}: choose between a valid min and max`);
    need(Array.isArray(g.items) && g.items.length, `${label}: add at least one item`);
    if (g.max_distinct) need(Number(g.max_distinct) >= 1, `${label}: max different must be 1 or more`);
    if (g.min_each) need(Number(g.min_each) >= 1 && Number(g.min_each) <= max, `${label}: min of each can't exceed the max`);
  }
  db.prepare(
    `INSERT INTO bundles (product_id, price_mode, upcharge) VALUES (?, ?, ?)
    ON CONFLICT(product_id) DO UPDATE SET price_mode = excluded.price_mode, upcharge = excluded.upcharge`,
  ).run(productId, b.price_mode, b.price_mode === 'sum_plus' ? Math.max(0, round2(b.upcharge)) : 0);
  db.prepare('DELETE FROM bundle_groups WHERE bundle_id = ?').run(productId);
  const insG = db.prepare('INSERT INTO bundle_groups (bundle_id, name, min_qty, max_qty, max_distinct, min_each, sort) VALUES (?,?,?,?,?,?,?)');
  const insI = db.prepare('INSERT OR IGNORE INTO bundle_group_items (group_id, product_id) VALUES (?, ?)');
  const isStandard = db.prepare("SELECT 1 FROM products WHERE id = ? AND kind = 'standard'");
  groups.forEach((g, i) => {
    const gid = Number(
      insG.run(
        productId,
        g.name.trim(),
        Number(g.min_qty),
        Number(g.max_qty),
        g.max_distinct ? Number(g.max_distinct) : null,
        g.min_each ? Number(g.min_each) : null,
        i,
      ).lastInsertRowid,
    );
    for (const pid of g.items.map(Number)) {
      need(isStandard.get(pid), 'Bundles can only contain regular products');
      insI.run(gid, pid);
    }
  });
}
export const postBundles = req => {
  const b = req.body;
  need(String(b.name || '').trim(), 'Name is required');
  const id = tx(() => {
    const r = db
      .prepare(
        `INSERT INTO products (name, category, price, track_stock, stock, low_stock, active, kind)
      VALUES (?, ?, ?, 0, 0, 0, ?, 'bundle')`,
      )
      .run(b.name.trim(), String(b.category || 'Bundles').trim() || 'Bundles', b.price_mode === 'fixed' ? round2(b.price) : 0, b.active === false ? 0 : 1);
    const pid = Number(r.lastInsertRowid);
    saveBundle(pid, b);
    setDepartments(pid, b.departments);
    setSeasons(pid, b.seasons);
    setCode(pid, b.code);
    db.prepare('UPDATE products SET lead_days = ? WHERE id = ?').run(Math.max(0, Math.round(Number(b.lead_days) || 0)), pid);
    return pid;
  });
  return productById(id);
};
export const putBundlesById = req => {
  const b = req.body;
  need(String(b.name || '').trim(), 'Name is required');
  need(db.prepare("SELECT 1 FROM products WHERE id = ? AND kind = 'bundle'").get(req.params.id), 'Not a bundle');
  tx(() => {
    db.prepare('UPDATE products SET name = ?, category = ?, price = ?, active = ? WHERE id = ?').run(
      b.name.trim(),
      String(b.category || 'Bundles').trim() || 'Bundles',
      b.price_mode === 'fixed' ? round2(b.price) : 0,
      b.active === false ? 0 : 1,
      req.params.id,
    );
    saveBundle(Number(req.params.id), b);
    setSeasons(Number(req.params.id), b.seasons);
    db.prepare('UPDATE products SET lead_days = ? WHERE id = ?').run(Math.max(0, Math.round(Number(b.lead_days) || 0)), req.params.id);
  });
  return productById(req.params.id);
};
// Validates a customer's choices against the bundle rules and prices them.
// details.groups: [{ group_id, items: [{ product_id, qty }] }]  →  { price, details (normalised with names) }
export function priceBundle(productId, details) {
  const product = db.prepare("SELECT * FROM products WHERE id = ? AND kind = 'bundle'").get(productId);
  need(product, 'Unknown bundle');
  const def = loadBundle(productId);
  const chosen = new Map((details?.groups || []).map(g => [Number(g.group_id), g.items || []]));
  let sum = 0;
  const groups = def.groups.map(g => {
    const picks = (chosen.get(g.id) || []).map(it => ({ product_id: Number(it.product_id), qty: Math.round(Number(it.qty)) })).filter(it => it.qty > 0);
    const total = picks.reduce((s, it) => s + it.qty, 0);
    need(
      total >= g.min_qty && total <= g.max_qty,
      g.min_qty === g.max_qty ? `${g.name}: choose exactly ${g.max_qty}` : `${g.name}: choose between ${g.min_qty} and ${g.max_qty}`,
    );
    if (g.max_distinct) need(picks.length <= g.max_distinct, `${g.name}: at most ${g.max_distinct} different`);
    const items = picks.map(it => {
      const opt = g.items.find(o => o.product_id === it.product_id);
      need(opt, `${g.name}: that item isn't part of this bundle`);
      if (g.min_each) need(it.qty >= g.min_each, `${g.name}: at least ${g.min_each} of each`);
      sum += it.qty * opt.price;
      return { product_id: opt.product_id, name: opt.name, qty: it.qty };
    });
    return { group_id: g.id, name: g.name, items };
  });
  const price = def.price_mode === 'fixed' ? product.price : def.price_mode === 'sum_plus' ? sum + def.upcharge : sum;
  return {
    price: round2(price),
    details: { kind: 'bundle', version: 1, bundle_id: product.id, price_mode: def.price_mode, groups, notes: details?.notes || '' },
  };
}
export const postBundlePrice = req => priceBundle(req.body.product_id, req.body.details);
