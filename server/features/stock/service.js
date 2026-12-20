// Stock: the business rules. See README.md.
import { db, tx } from '../../db.js';
import { currentDay } from '../day-close/service.js';
import { addDaysStr, isDate, today } from '../../lib/dates.js';
import { need } from '../../lib/http.js';
import { round2 } from '../../lib/money.js';
import { requestContext } from '../../platform/context.js';
import { consumeRecipes } from '../inventory/service.js';

// Every change to finished-goods stock is a movement, so there is always a history of who, why and when.
export const STOCK_KINDS = {
  baked: 'Baked',
  received: 'Received',
  sale: 'Sold',
  refund: 'Back from cancelled sale',
  waste: 'Waste',
  staff: 'Staff use',
  complimentary: 'Complimentary',
  count: 'Count correction',
  adjust: 'Adjustment',
  transfer_in: 'Received from kitchen',
  transfer_out: 'Sent to outlet',
};
// Dated batches for products with a shelf life: stock in makes a batch, stock out uses the oldest first.
export function batchMove(productId, qty, kind, expires, outlet = requestContext().outletId) {
  const p = db.prepare('SELECT shelf_life_days FROM products WHERE id = ?').get(productId);
  if (p?.shelf_life_days == null) return;
  if (qty > 0) {
    const made = (typeof currentDay === 'function' && currentDay(outlet)?.status === 'open' ? currentDay(outlet).date : null) || today();
    let exp = isDate(expires) ? expires : addDaysStr(made, p.shelf_life_days);
    // Items coming back from a cancelled sale join the freshest batch rather than looking new.
    if (kind === 'refund')
      exp = db.prepare('SELECT MAX(expires_on) AS e FROM stock_batches WHERE product_id = ? AND outlet_id = ?').get(productId, outlet).e || exp;
    db.prepare('INSERT INTO stock_batches (product_id, qty_left, made_on, expires_on, source, outlet_id) VALUES (?, ?, ?, ?, ?, ?)').run(
      productId,
      qty,
      made,
      exp,
      kind,
      outlet,
    );
    return;
  }
  let need_ = -qty;
  for (const b of db
    .prepare('SELECT * FROM stock_batches WHERE product_id = ? AND outlet_id = ? AND qty_left > 0 ORDER BY expires_on, id')
    .all(productId, outlet)) {
    if (need_ <= 0) break;
    const take = Math.min(b.qty_left, need_);
    db.prepare('UPDATE stock_batches SET qty_left = ? WHERE id = ?').run(round2(b.qty_left - take), b.id);
    need_ = round2(need_ - take);
  }
}
export const outletStock = (productId, outlet = requestContext().outletId) =>
  db.prepare('SELECT stock FROM outlet_stock WHERE outlet_id = ? AND product_id = ?').get(outlet, productId)?.stock || 0;
// Brings an outlet's batches in line with its stock figure (expiry switched on, or a manual edit). No outlet = all outlets.
export function syncBatches(productId, outlet = null) {
  const p = db.prepare('SELECT shelf_life_days FROM products WHERE id = ?').get(productId);
  if (!p) return;
  if (p.shelf_life_days == null) {
    db.prepare('DELETE FROM stock_batches WHERE product_id = ?').run(productId);
    return;
  }
  const outlets = outlet
    ? [outlet]
    : db
        .prepare('SELECT outlet_id FROM outlet_stock WHERE product_id = ?')
        .all(productId)
        .map(r => r.outlet_id);
  for (const o of outlets) {
    const inBatches = db
      .prepare('SELECT COALESCE(SUM(qty_left), 0) AS q FROM stock_batches WHERE product_id = ? AND outlet_id = ? AND qty_left > 0')
      .get(productId, o).q;
    const diff = round2(Math.max(0, outletStock(productId, o)) - inBatches);
    if (diff) batchMove(productId, diff, 'count', null, o);
  }
}
// Stock is held per outlet; products.stock is the total across outlets.
export function moveStock(
  productId,
  qty,
  kind,
  { reason = null, orderId = null, by = null, date = null, late = null, expires = null, outlet = requestContext().outletId } = {},
) {
  qty = round2(qty);
  if (!qty) return;
  const p = db.prepare('SELECT track_stock FROM products WHERE id = ?').get(productId);
  if (!p?.track_stock) return;
  db.prepare(
    'INSERT INTO outlet_stock (outlet_id, product_id, stock) VALUES (?, ?, ?) ON CONFLICT(outlet_id, product_id) DO UPDATE SET stock = stock + excluded.stock',
  ).run(outlet, productId, qty);
  db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(qty, productId);
  batchMove(productId, qty, kind, expires, outlet);
  db.prepare(
    'INSERT INTO stock_movements (product_id, kind, qty, reason, order_id, created_by, business_date, late, outlet_id) VALUES (?,?,?,?,?,?,?,?,?)',
  ).run(productId, kind, qty, reason, orderId, by, date, late ?? 0, outlet);
  // Baking a stocked item uses up its recipe's materials.
  if (kind === 'baked') consumeRecipes([{ product_id: productId, qty }], { outlet, by, tracked: true });
  // Without an explicit day, the trigger stamps the outlet's current business day (and whether it is late).
}
// One stock change from a person. qty is positive; the kind decides the direction (count sets the total).
export function stockChange(productId, b, by) {
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  need(p, 'Unknown product');
  need(p.track_stock, `${p.name} isn't stock-tracked`);
  const kind = b.kind || 'adjust';
  need(['baked', 'received', 'waste', 'staff', 'count', 'adjust'].includes(kind), 'Unknown stock change');
  const n = Number(b.qty ?? b.delta);
  need(Number.isFinite(n), 'Enter a quantity');
  const reason = String(b.reason || '').trim() || null;
  if (kind === 'waste') need(reason, 'Choose a reason for the waste');
  if (kind === 'adjust') need(reason, 'Give a reason for the adjustment');
  let delta;
  if (kind === 'count') {
    need(n >= 0, "A count can't be negative");
    delta = n - outletStock(p.id);
  } else if (kind === 'adjust') delta = n;
  else {
    need(n > 0, 'Quantity must be positive');
    delta = ['waste', 'staff'].includes(kind) ? -n : n;
  }
  if (b.expires) need(isDate(b.expires) && b.expires >= today(), "The best-before date can't be in the past");
  moveStock(p.id, delta, kind, { reason, by, expires: b.expires || null });
}
export const postProductsByIdStock = req => {
  tx(() => stockChange(Number(req.params.id), req.body, req.user.name));
  return db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
};
export const postStockBulk = req => {
  const items = (Array.isArray(req.body.items) ? req.body.items : []).filter(i => Number(i.qty) || i.kind === 'count');
  need(items.length, 'Enter at least one quantity');
  tx(() => {
    for (const i of items) stockChange(Number(i.product_id), { kind: req.body.kind, reason: req.body.reason, ...i }, req.user.name);
  });
  return { ok: true, count: items.length };
};
export const getProductsByIdBatches = req =>
  db
    .prepare(
      `SELECT id, qty_left, made_on, expires_on, source FROM stock_batches
  WHERE product_id = ? AND outlet_id = ? AND qty_left > 0 ORDER BY expires_on, id`,
    )
    .all(req.params.id, requestContext().outletId);
export const getProductsByIdMovements = req =>
  db
    .prepare(
      `SELECT m.*, o.type AS order_type FROM stock_movements m
  LEFT JOIN orders o ON o.id = m.order_id WHERE m.product_id = ? AND m.outlet_id = ? ORDER BY m.id DESC LIMIT 100`,
    )
    .all(req.params.id, requestContext().outletId)
    .map(r => ({ ...r, kind_label: STOCK_KINDS[r.kind] || r.kind }));
export const deleteProductsById = req => {
  // Soft delete keeps order history intact.
  db.prepare('UPDATE products SET active = 0 WHERE id = ?').run(req.params.id);
  return { ok: true };
};
