// Wholesale: the business rules. See README.md.
import { modules } from '../../app-parts.js';
import { db, getSettings, tx } from '../../db.js';
import { WEEKDAY_NAMES, createOrder } from '../orders/service.js';
import { addDaysStr, isDate, today } from '../../lib/dates.js';
import { need } from '../../lib/http.js';
import { log } from '../../log.js';
import { pendingStanding } from './data.js';
import { qtyRule } from './service.js';

export const getStandingOrders = () =>
  db
    .prepare(
      `
  SELECT s.*, c.name AS customer_name, p.name AS product_name, a.label AS address_label
  FROM standing_orders s JOIN customers c ON c.id = s.customer_id JOIN products p ON p.id = s.product_id
  LEFT JOIN customer_addresses a ON a.id = s.address_id
  ORDER BY c.name, s.weekday, p.name`,
    )
    .all();
export const putWholesaleByCidStanding = req => {
  const cid = Number(req.params.cid);
  const addressId = Number(req.body.address_id) || null;
  const lines = (Array.isArray(req.body.lines) ? req.body.lines : [])
    .map(l => ({ product_id: Number(l.product_id), weekday: Number(l.weekday), qty: Number(l.qty) }))
    .filter(l => l.qty > 0);
  const prod = db.prepare('SELECT * FROM products WHERE id = ?');
  for (const l of lines) {
    need(l.weekday >= 0 && l.weekday <= 6, 'Invalid weekday');
    const p = prod.get(l.product_id);
    need(p, 'Unknown product');
    const bad = qtyRule(p, l.qty);
    need(!bad, `${WEEKDAY_NAMES[l.weekday].slice(0, 3)} · ${bad}`);
  }
  tx(() => {
    db.prepare('DELETE FROM standing_orders WHERE customer_id = ? AND COALESCE(address_id, 0) = ?').run(cid, addressId || 0);
    const ins = db.prepare('INSERT INTO standing_orders (customer_id, weekday, product_id, qty, address_id) VALUES (?,?,?,?,?)');
    for (const l of lines) ins.run(cid, l.weekday, l.product_id, l.qty, addressId);
  });
  return { ok: true };
};
export const deleteStandingOrdersById = req => {
  db.prepare('DELETE FROM standing_orders WHERE id = ?').run(req.params.id);
  return { ok: true };
};
export function generateStanding(date) {
  const groups = new Map();
  for (const l of pendingStanding(date)) {
    if (l.suspended) continue; // suspended accounts get nothing until reinstated
    const key = `${l.customer_id}|${l.address_id || 0}`;
    if (!groups.has(key)) groups.set(key, { customer_id: l.customer_id, address_id: l.address_id, items: [] });
    groups.get(key).items.push({ product_id: l.product_id, name: l.product_name, qty: l.qty });
  }
  const created = [];
  for (const g of groups.values()) {
    const addressId = g.address_id || db.prepare('SELECT id FROM customer_addresses WHERE customer_id = ? ORDER BY id LIMIT 1').get(g.customer_id)?.id || null;
    created.push(
      createOrder(
        { type: 'wholesale', customer_id: g.customer_id, address_id: addressId, pickup_date: date, items: g.items, notes: `Standing order for ${date}` },
        { internal: true },
      ),
    );
  }
  return created;
}
export const postWholesaleGenerate = req => {
  const date = req.body.date || today();
  need(isDate(date), 'Invalid date');
  const ids = generateStanding(date);
  return { created: ids.length, ids };
};
// Standing orders become real orders wholesale_lead_days ahead, so they reach production in time.
export function autoGenerate() {
  const s = getSettings();
  if (s.wholesale_auto_generate !== '1' || !modules.on('wholesale')) return;
  const lead = Math.max(0, Math.min(14, Number(s.wholesale_lead_days) || 0));
  for (let i = 0; i <= lead; i++) {
    try {
      generateStanding(addDaysStr(today(), i));
    } catch (err) {
      log.error('standing-orders', `generation failed: ${err.message}`);
    }
  }
}
