// Wholesale: the business rules. See README.md.
import { db, getSettings, tx } from '../../db.js';
import { activeOutlet } from '../outlets/service.js';
import { addDaysStr, fmtShort, isDate } from '../../lib/dates.js';
import { need } from '../../lib/http.js';
import { round2 } from '../../lib/money.js';

export const wholesaleOutlet = () => activeOutlet(getSettings().wholesale_outlet_id) || 1;
export const termsDays = c => c?.payment_terms_days ?? (Number(getSettings().wholesale_terms_days) || 0);
// What an account pays: the lowest price on any of its menus; a menu item without a price,
// or anything off-menu, is retail minus the account's discount.
export function wholesalePricing(customerId) {
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
  need(c, 'Unknown account');
  const rows = db
    .prepare(
      `SELECT mi.product_id, mi.price FROM menu_items mi
    JOIN customer_menus cm ON cm.menu_id = mi.menu_id WHERE cm.customer_id = ?`,
    )
    .all(customerId);
  const menu = new Map();
  for (const r of rows) {
    const cur = menu.get(r.product_id);
    if (!cur) menu.set(r.product_id, { price: r.price });
    else if (r.price != null && (cur.price == null || r.price < cur.price)) cur.price = r.price;
  }
  const disc = (Number(c.discount_pct) || 0) / 100;
  const priceOf = p => {
    const m = menu.get(p.id);
    return round2(m && m.price != null ? m.price : p.price * (1 - disc));
  };
  return { customer: c, inMenu: id => menu.has(id), priceOf };
}
export function qtyRule(p, qty) {
  const min = p.wholesale_min_qty || 1,
    inc = p.wholesale_increment || 1;
  if (qty < min) return `${p.name}: at least ${min}`;
  if ((qty - min) % inc) return `${p.name}: ${min}, then in steps of ${inc} (${min}, ${min + inc}, ${min + 2 * inc}…)`;
  return null;
}
// Owed on everything not cancelled (delivered or not) — what the credit limit is checked against.
export const accountOwed = customerId =>
  round2(
    db
      .prepare(
        `SELECT COALESCE(SUM(total - paid), 0) AS n FROM orders
  WHERE customer_id = ? AND type = 'wholesale' AND status NOT IN ('cancelled','quote')`,
      )
      .get(customerId).n,
  );
export const creditAvailable = customerId => round2(db.prepare('SELECT COALESCE(SUM(remaining), 0) AS n FROM credits WHERE customer_id = ?').get(customerId).n);
// Wholesale orders lock at wholesale_lock_time the day before delivery.
export function lockInfo(date) {
  const time = /^\d{2}:\d{2}$/.test(getSettings().wholesale_lock_time || '') ? getSettings().wholesale_lock_time : null;
  if (!time || !isDate(date)) return { locked: false };
  const lockAt = new Date(`${addDaysStr(date, -1)}T${time}:00`);
  return { locked: new Date() >= lockAt, lockAt, label: `${fmtShort(addDaysStr(date, -1))} ${time}` };
}
// Checks shared by new wholesale orders and item edits.
export function wholesaleViolations(customer, lines, date, extraTotal) {
  const v = [];
  const prod = db.prepare('SELECT * FROM products WHERE id = ?');
  for (const l of lines) {
    if (!l.product_id) continue;
    const p = prod.get(l.product_id);
    const bad = p && qtyRule(p, l.qty);
    if (bad) v.push(bad);
  }
  const lock = lockInfo(date);
  if (lock.locked) v.push(`Orders for ${fmtShort(date)} locked at ${lock.label}`);
  if (customer.credit_limit != null && extraTotal > 0) {
    const owed = accountOwed(customer.id);
    if (owed + extraTotal > customer.credit_limit + 0.001)
      v.push(`Over the credit limit of ₹${customer.credit_limit} (owes ₹${owed}, this adds ₹${round2(extraTotal)})`);
  }
  return v;
}
export const getWholesaleMenus = () => {
  const menus = db.prepare('SELECT * FROM wholesale_menus ORDER BY sort, name').all();
  const items = db.prepare(`SELECT mi.product_id, mi.price, p.name, p.price AS retail, p.category, p.wholesale_only FROM menu_items mi
    JOIN products p ON p.id = mi.product_id WHERE mi.menu_id = ? ORDER BY p.category, p.name`);
  const custs = db.prepare('SELECT customer_id FROM customer_menus WHERE menu_id = ?');
  return menus.map(m => ({ ...m, items: items.all(m.id), customer_ids: custs.all(m.id).map(r => r.customer_id) }));
};
export const postWholesaleMenus = req => {
  const name = String(req.body.name || '').trim();
  need(name, 'Name is required');
  const r = db.prepare('INSERT INTO wholesale_menus (name, sort) VALUES (?, (SELECT COALESCE(MAX(sort),0)+1 FROM wholesale_menus))').run(name);
  return db.prepare('SELECT * FROM wholesale_menus WHERE id = ?').get(r.lastInsertRowid);
};
export const putWholesaleMenusById = req => {
  const id = Number(req.params.id);
  const name = String(req.body.name || '').trim();
  need(name, 'Name is required');
  tx(() => {
    db.prepare('UPDATE wholesale_menus SET name = ? WHERE id = ?').run(name, id);
    if (Array.isArray(req.body.items)) {
      db.prepare('DELETE FROM menu_items WHERE menu_id = ?').run(id);
      const ins = db.prepare('INSERT OR REPLACE INTO menu_items (menu_id, product_id, price) VALUES (?, ?, ?)');
      for (const it of req.body.items) {
        const price = it.price === '' || it.price == null ? null : round2(it.price);
        need(price == null || price >= 0, 'Prices cannot be negative');
        ins.run(id, Number(it.product_id), price);
      }
    }
    if (Array.isArray(req.body.customer_ids)) {
      db.prepare('DELETE FROM customer_menus WHERE menu_id = ?').run(id);
      const ins = db.prepare('INSERT OR IGNORE INTO customer_menus (customer_id, menu_id) VALUES (?, ?)');
      for (const c of req.body.customer_ids) ins.run(Number(c), id);
    }
  });
  return { ok: true };
};
export const deleteWholesaleMenusById = req => {
  db.prepare('DELETE FROM wholesale_menus WHERE id = ?').run(req.params.id);
  return { ok: true };
};
export const getWholesaleByCidCatalog = req => {
  const ws = wholesalePricing(req.params.cid);
  return db
    .prepare("SELECT * FROM products WHERE active = 1 AND kind = 'standard' ORDER BY category, name")
    .all()
    .map(p => ({
      id: p.id,
      name: p.name,
      category: p.category,
      retail: p.price,
      price: ws.priceOf(p),
      in_menu: ws.inMenu(p.id),
      wholesale_only: p.wholesale_only,
      min: p.wholesale_min_qty || 1,
      inc: p.wholesale_increment || 1,
    }))
    .filter(p => p.in_menu || !p.wholesale_only)
    .sort((a, b) => Number(b.in_menu) - Number(a.in_menu) || a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
};
export const postCustomersByIdAddresses = req => {
  const label = String(req.body.label || '').trim(),
    address = String(req.body.address || '').trim();
  need(label && address, 'Name and address are required');
  const r = db
    .prepare('INSERT INTO customer_addresses (customer_id, label, address, delivery_charge) VALUES (?, ?, ?, ?)')
    .run(req.params.id, label, address, Math.max(0, round2(req.body.delivery_charge)));
  return db.prepare('SELECT * FROM customer_addresses WHERE id = ?').get(r.lastInsertRowid);
};
export const putAddressesById = req => {
  const label = String(req.body.label || '').trim(),
    address = String(req.body.address || '').trim();
  need(label && address, 'Name and address are required');
  db.prepare('UPDATE customer_addresses SET label = ?, address = ?, delivery_charge = ? WHERE id = ?').run(
    label,
    address,
    Math.max(0, round2(req.body.delivery_charge)),
    req.params.id,
  );
  return db.prepare('SELECT * FROM customer_addresses WHERE id = ?').get(req.params.id);
};
export const deleteAddressesById = req => {
  db.prepare('DELETE FROM customer_addresses WHERE id = ?').run(req.params.id);
  return { ok: true };
};
export const putCustomersByIdMenus = req => {
  const ids = (Array.isArray(req.body.menu_ids) ? req.body.menu_ids : []).map(Number);
  tx(() => {
    db.prepare('DELETE FROM customer_menus WHERE customer_id = ?').run(req.params.id);
    const ins = db.prepare('INSERT OR IGNORE INTO customer_menus (customer_id, menu_id) VALUES (?, ?)');
    for (const m of ids) ins.run(req.params.id, m);
  });
  return { ok: true };
};
// Used by other features.
export { pendingStanding } from './data.js';
