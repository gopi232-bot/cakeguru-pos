// Outlets, outlet menus, dispatch slots and indents: SQL only.
import { db, tx } from '../../db.js';

export const transaction = tx;

// ----- Outlets -----
export const outletById = id => db.prepare('SELECT * FROM outlets WHERE id = ?').get(Number(id));
export const listOutlets = () => db.prepare('SELECT * FROM outlets ORDER BY active DESC, sort, id').all();
export const countActiveOutlets = (exceptId = 0) => db.prepare('SELECT COUNT(*) AS n FROM outlets WHERE active = 1 AND id != ?').get(exceptId).n;
// values: [name, code, kind, address, phone, supplied_by, online_pickup, active]
export const insertOutlet = values =>
  Number(
    db
      .prepare(
        'INSERT INTO outlets (name, code, kind, address, phone, supplied_by, online_pickup, active, sort) VALUES (?,?,?,?,?,?,?,?, (SELECT COALESCE(MAX(sort),0)+1 FROM outlets))',
      )
      .run(...values).lastInsertRowid,
  );
export const updateOutlet = (id, values) =>
  db
    .prepare('UPDATE outlets SET name = ?, code = ?, kind = ?, address = ?, phone = ?, supplied_by = ?, online_pickup = ?, active = ? WHERE id = ?')
    .run(...values, id);
export const setSessionOutlet = (token, outletId) => db.prepare('UPDATE sessions SET outlet_id = ? WHERE token = ?').run(outletId, token);
export const setDeviceOutlet = (deviceId, outletId) => db.prepare('UPDATE devices SET outlet_id = ? WHERE id = ?').run(outletId, deviceId);

// ----- Products, as the outlet menus need them -----
export const productKind = id => db.prepare('SELECT kind FROM products WHERE id = ?').get(id)?.kind;
export const productExists = id => !!db.prepare('SELECT 1 FROM products WHERE id = ?').get(id);
export const isStandardProduct = id => !!db.prepare("SELECT 1 FROM products WHERE id = ? AND kind = 'standard'").get(id);
export const pricedProducts = category =>
  db
    .prepare(`SELECT id, price FROM products WHERE active = 1 AND kind IN ('standard','bundle') ${category ? 'AND category = ?' : ''}`)
    .all(...(category ? [category] : []));

// ----- Outlet menus -----
export const menuRow = (outletId, productId) => db.prepare('SELECT * FROM outlet_products WHERE outlet_id = ? AND product_id = ?').get(outletId, productId);
export const deleteMenuRow = (outletId, productId) => db.prepare('DELETE FROM outlet_products WHERE outlet_id = ? AND product_id = ?').run(outletId, productId);
export const upsertMenuRow = (outletId, productId, active, price, par) =>
  db
    .prepare(
      `INSERT INTO outlet_products (outlet_id, product_id, active, price, par) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(outlet_id, product_id) DO UPDATE SET active = excluded.active, price = excluded.price, par = excluded.par`,
    )
    .run(outletId, productId, active, price, par);
export function copyMenu(from, to) {
  db.prepare('DELETE FROM outlet_products WHERE outlet_id = ?').run(to);
  db.prepare(
    'INSERT INTO outlet_products (outlet_id, product_id, active, price, par) SELECT ?, product_id, active, price, par FROM outlet_products WHERE outlet_id = ?',
  ).run(to, from);
}

// ----- Dispatch slots -----
// `kitchen` is the request's ?kitchen= as sent.
export const listSlots = kitchen =>
  db
    .prepare(
      `SELECT s.*, o.name AS kitchen FROM dispatch_slots s JOIN outlets o ON o.id = s.kitchen_id
  ${kitchen ? 'WHERE s.kitchen_id = ?' : ''} ORDER BY s.kitchen_id, s.sort, s.dispatch_time`,
    )
    .all(...(kitchen ? [Number(kitchen)] : []));
export const slotById = id => db.prepare('SELECT * FROM dispatch_slots WHERE id = ?').get(id);
export const activeSlotOfKitchen = (id, kitchenId) =>
  db.prepare('SELECT * FROM dispatch_slots WHERE id = ? AND kitchen_id = ? AND active = 1').get(id, kitchenId);
export const activeSlotsOfKitchen = kitchenId =>
  db.prepare('SELECT * FROM dispatch_slots WHERE kitchen_id = ? AND active = 1 ORDER BY sort, dispatch_time').all(kitchenId);
// values: [kitchen_id, name, dispatch_time, cutoff_time, cutoff_days, active]
export const insertSlot = values =>
  Number(
    db.prepare('INSERT INTO dispatch_slots (kitchen_id, name, dispatch_time, cutoff_time, cutoff_days, active) VALUES (?,?,?,?,?,?)').run(...values)
      .lastInsertRowid,
  );
export const updateSlot = (id, values) =>
  db
    .prepare('UPDATE dispatch_slots SET kitchen_id = ?, name = ?, dispatch_time = ?, cutoff_time = ?, cutoff_days = ?, active = ? WHERE id = ?')
    .run(...values, id);

// ----- Indents -----
export const indentById = id => db.prepare('SELECT * FROM indents WHERE id = ?').get(id);
export const indentOfOutlet = (id, outletId) => db.prepare('SELECT * FROM indents WHERE id = ? AND outlet_id = ?').get(id, outletId);
export const indentOfKitchen = (id, kitchenId) => db.prepare('SELECT * FROM indents WHERE id = ? AND kitchen_id = ?').get(id, kitchenId);
export const indentItemsNamed = id =>
  db
    .prepare(`SELECT ii.*, p.name, p.category FROM indent_items ii JOIN products p ON p.id = ii.product_id WHERE ii.indent_id = ? ORDER BY p.category, p.name`)
    .all(id);
export const indentItems = id => db.prepare('SELECT * FROM indent_items WHERE indent_id = ?').all(id);
// What an outlet already asked for on a date, by product, leaving out one indent.
export const askedByProduct = (outletId, date, exceptId) =>
  db
    .prepare(
      `SELECT ii.product_id, SUM(ii.qty_requested) AS q FROM indent_items ii JOIN indents i ON i.id = ii.indent_id
    WHERE i.outlet_id = ? AND i.date = ? AND i.status != 'cancelled' AND i.id != ? GROUP BY ii.product_id`,
    )
    .all(outletId, date, exceptId);
export function listIndents(outletId, from) {
  const where = ['i.outlet_id = ?'],
    args = [outletId];
  if (from) {
    where.push('i.date >= ?');
    args.push(from);
  }
  return db.prepare(`SELECT i.* FROM indents i WHERE ${where.join(' AND ')} ORDER BY i.date DESC, i.id DESC LIMIT 100`).all(...args);
}
export const kitchenIndents = (kitchenId, date) =>
  db
    .prepare(
      `SELECT i.* FROM indents i WHERE i.kitchen_id = ? AND i.date = ? AND i.status IN ('submitted','dispatched','received')
    ORDER BY i.slot_id, i.outlet_id`,
    )
    .all(kitchenId, date);
export function replaceIndentItems(id, items) {
  db.prepare('DELETE FROM indent_items WHERE indent_id = ?').run(id);
  const ins = db.prepare('INSERT INTO indent_items (indent_id, product_id, qty_requested) VALUES (?, ?, ?)');
  for (const it of items) ins.run(id, it.product_id, it.qty);
}
export const insertIndent = ({ outletId, kitchenId, slotId, date, submit, note, by, lateBy }) =>
  Number(
    db
      .prepare(
        `INSERT INTO indents (outlet_id, kitchen_id, slot_id, date, status, note, created_by, submitted_by, submitted_at, late_ok_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${submit ? "datetime('now','localtime')" : 'NULL'}, ?)`,
      )
      .run(outletId, kitchenId, slotId, date, submit ? 'submitted' : 'draft', note, by, submit ? by : null, lateBy).lastInsertRowid,
  );
export const updateIndentStatus = (id, { status, note, submittedBy, submittedAt, lateBy }) =>
  db
    .prepare(
      `UPDATE indents SET status = ?, note = COALESCE(?, note), submitted_by = COALESCE(submitted_by, ?), submitted_at = COALESCE(submitted_at, ?), late_ok_by = COALESCE(?, late_ok_by) WHERE id = ?`,
    )
    .run(status, note, submittedBy, submittedAt, lateBy, id);
export const cancelIndent = id => db.prepare("UPDATE indents SET status = 'cancelled' WHERE id = ?").run(id);
export const setDispatchedQty = (id, productId, qty) =>
  db.prepare('UPDATE indent_items SET qty_dispatched = ? WHERE indent_id = ? AND product_id = ?').run(qty, id, productId);
export const markDispatched = (id, by) =>
  db.prepare("UPDATE indents SET status = 'dispatched', dispatched_by = ?, dispatched_at = datetime('now','localtime') WHERE id = ?").run(by, id);
export const setReceivedQty = (id, productId, qty) =>
  db.prepare('UPDATE indent_items SET qty_received = ? WHERE indent_id = ? AND product_id = ?').run(qty, id, productId);
export const markReceived = (id, by) =>
  db.prepare("UPDATE indents SET status = 'received', received_by = ?, received_at = datetime('now','localtime') WHERE id = ?").run(by, id);
// R58: finished goods sent without an indent are recorded as one already dispatched.
export const insertSentIndent = ({ outletId, kitchenId, date, note, by }) =>
  Number(
    db
      .prepare(
        "INSERT INTO indents (outlet_id, kitchen_id, date, status, note, created_by, dispatched_by, dispatched_at) VALUES (?, ?, ?, 'dispatched', ?, ?, ?, datetime('now','localtime'))",
      )
      .run(outletId, kitchenId, date, note, by, by).lastInsertRowid,
  );
export const insertSentItem = (indentId, productId, qty) =>
  db.prepare('INSERT INTO indent_items (indent_id, product_id, qty_requested, qty_dispatched) VALUES (?, ?, 0, ?)').run(indentId, productId, qty);
