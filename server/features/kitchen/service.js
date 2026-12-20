// Kitchen tickets and tables: the business rules. See README.md.
import { db, tx } from '../../db.js';
import { today } from '../../lib/dates.js';
import { HttpError, need } from '../../lib/http.js';
import { fmtQtyS } from '../../lib/money.js';
import { col, ncol } from '../../lib/report-filters.js';
import { cleanText } from '../../lib/text.js';
import { requestContext } from '../../platform/context.js';
import { connect as netConnect } from 'node:net';

export const kotToWork = req => {
  const k = db.prepare('SELECT * FROM kots WHERE id = ? AND outlet_id = ?').get(req.params.id, requestContext().outletId);
  need(k, 'KOT not found');
  need(!k.voided_at, 'This KOT was cancelled');
  return k;
};
export const getKots = req => {
  const date = businessDateOf(requestContext().outletId);
  // Today's cancel slips show too, so a kitchen working from the screen hears about them. A voided ticket leaves the board.
  return db
    .prepare(
      `SELECT * FROM kots WHERE outlet_id = ? AND voided_at IS NULL AND ((kind = 'new' AND (business_date = ? OR done_at IS NULL)) OR (kind = 'cancel' AND business_date = ?)) ${req.query.counter ? 'AND counter_id = ?' : ''}
    ORDER BY done_at IS NOT NULL, id DESC LIMIT 200`,
    )
    .all(...[requestContext().outletId, date, date, ...(req.query.counter ? [Number(req.query.counter)] : [])])
    .map(kotRow);
};
export const postKotsByIdAccept = req => {
  const k = kotToWork(req);
  need(k.kind === 'new', 'A cancel KOT only needs to be seen');
  db.prepare("UPDATE kots SET accepted_at = datetime('now','localtime'), accepted_by = ? WHERE id = ? AND accepted_at IS NULL").run(req.user.name, k.id);
  return kotRow(db.prepare('SELECT * FROM kots WHERE id = ?').get(k.id));
};
export const postKotsByIdDone = req => {
  const k = kotToWork(req);
  need(k.kind === 'cancel' || k.accepted_at, 'Accept this KOT first');
  // Finished stays finished: nobody can take it back (R79).
  db.prepare("UPDATE kots SET done_at = datetime('now','localtime'), done_by = ? WHERE id = ? AND done_at IS NULL").run(req.user.name, k.id);
  return kotRow(db.prepare('SELECT * FROM kots WHERE id = ?').get(k.id));
};
export const counterRow = c => ({ ...c, categories: JSON.parse(c.categories || '[]') });
// Category (lower case) → its active counter.
export function counterMap() {
  const map = new Map();
  for (const c of db.prepare('SELECT * FROM kitchen_counters WHERE active = 1 ORDER BY sort, id').all().map(counterRow)) {
    for (const cat of c.categories) if (!map.has(cat.trim().toLowerCase())) map.set(cat.trim().toLowerCase(), c);
  }
  return map;
}
export const kotRow = k => ({ ...k, items: JSON.parse(k.items) });
export const CANCEL_SLIP_COLS = () => [
  col('at', 'When', 'datetime'),
  ncol('kot', 'Cancel KOT no.', 'int'),
  col('counter', 'Counter'),
  col('table', 'Table'),
  col('name', 'Item'),
  col('qty', 'Qty', 'num'),
  col('by', 'By'),
];
export const businessDateOf = outlet => db.prepare('SELECT date FROM business_days WHERE outlet_id = ? ORDER BY id DESC LIMIT 1').get(outlet)?.date || today();
// One KOT per counter for the kitchen items among `lines`; other items are left out. KOT numbers start at 1
// each business day per outlet. kind 'cancel' tells the counter to stop making those items.
export function makeKots({ outlet, lines, orderId = null, tabId = null, round = null, label = null, takenBy = null, kind = 'new' }) {
  const map = counterMap();
  if (!map.size) return [];
  const catOf = db.prepare('SELECT category FROM products WHERE id = ?');
  const groups = new Map();
  for (const l of lines) {
    const c =
      l.product_id &&
      map.get(
        String(catOf.get(l.product_id)?.category || '')
          .trim()
          .toLowerCase(),
      );
    if (!c) continue;
    if (!groups.has(c.id)) groups.set(c.id, { c, items: [] });
    const d = typeof l.details === 'string' ? JSON.parse(l.details) : l.details;
    groups.get(c.id).items.push({ name: l.name, qty: l.qty, note: l.note || null, details: d || null });
  }
  if (!groups.size) return [];
  const date = businessDateOf(outlet);
  const next = db.prepare('SELECT COALESCE(MAX(kot_no), 0) + 1 AS n FROM kots WHERE outlet_id = ? AND business_date = ?');
  const ins =
    db.prepare(`INSERT INTO kots (outlet_id, business_date, kot_no, counter_id, counter_name, kind, order_id, tab_id, round, table_label, items, taken_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  return tx(() =>
    [...groups.values()]
      .sort((a, b) => a.c.sort - b.c.sort || a.c.id - b.c.id)
      .map(({ c, items }) => {
        const id = Number(
          ins.run(outlet, date, next.get(outlet, date).n, c.id, c.name, kind, orderId, tabId, round, label, JSON.stringify(items), takenBy || null)
            .lastInsertRowid,
        );
        if (c.printer && !requestContext().previewing) setImmediate(() => printKot(id, c.printer));
        return kotRow(db.prepare('SELECT * FROM kots WHERE id = ?').get(id));
      }),
  );
}
// R37: a kitchen section's own network printer, spoken to directly (raw ESC/POS, the usual port 9100).
export function sendToPrinter(address, text) {
  const [host, port] = address.split(':');
  return new Promise((resolve, reject) => {
    const sock = netConnect({ host, port: Number(port) || 9100 });
    sock.setTimeout(4000, () => sock.destroy(new Error('The printer did not answer')));
    sock.on('error', reject);
    sock.on('connect', () => sock.end(Buffer.from(text, 'latin1'), resolve));
  });
}
export const plain = v => String(v ?? '').replace(/[^\x20-\x7e\n]/g, '?');
export function kotText(k) {
  const bill = k.order_id && db.prepare('SELECT invoice_no FROM orders WHERE id = ?').get(k.order_id)?.invoice_no;
  const lines = k.items.map(i => `${fmtQtyS(Number(i.qty))} x ${plain(i.name)}${i.note ? `\n   > ${plain(i.note)}` : ''}`).join('\n');
  return `\x1b@\x1d!\x11${k.kind === 'cancel' ? 'CANCEL ' : ''}KOT ${k.kot_no}\n\x1d!\x00${plain(k.counter_name)}\n${k.table_label ? `Table ${plain(k.table_label)}` : 'Counter sale'}${bill ? `\nBill ${plain(bill)}` : ''}\n${k.created_at}\n--------------------\n${lines}\n--------------------\n${k.kind === 'cancel' ? 'CANCELLED: do not make these\n' : ''}\n\n\n\x1dV\x42\x00`;
}
export async function printKot(id, printer) {
  const row = db.prepare('SELECT * FROM kots WHERE id = ?').get(id);
  if (!row) return;
  try {
    await sendToPrinter(printer, kotText(kotRow(row)));
    db.prepare('UPDATE kots SET print_error = NULL WHERE id = ?').run(id);
  } catch (e) {
    db.prepare('UPDATE kots SET print_error = ? WHERE id = ?').run(String(e.message).slice(0, 120), id);
  }
}
export function counterBody(b, id = null) {
  const name = cleanText(b.name, 60);
  need(name, 'Name the counter');
  // A printer on this shop's own network, so the till never connects anywhere else.
  const printer = String(b.printer || '').trim() || null;
  need(
    !printer || /^(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|127\.\d+\.\d+\.\d+)(:\d{2,5})?$/.test(printer),
    "Enter the printer's address on this shop's network, e.g. 192.168.1.50 or 192.168.1.50:9100",
  );
  const categories = [...new Set((Array.isArray(b.categories) ? b.categories : []).map(c => cleanText(c, 60)).filter(Boolean))];
  const active = b.active === false || b.active === 0 ? 0 : 1;
  if (active) {
    const taken = new Map();
    for (const c of db
      .prepare('SELECT * FROM kitchen_counters WHERE active = 1 AND id != ?')
      .all(id ?? 0)
      .map(counterRow))
      for (const cat of c.categories) taken.set(cat.toLowerCase(), c.name);
    const clash = categories.find(c => taken.has(c.toLowerCase()));
    need(!clash, `${clash} is already made at ${taken.get(clash?.toLowerCase())}`);
  }
  return { name, categories: JSON.stringify(categories), active, printer };
}
export const getHeldCarts = () =>
  db
    .prepare('SELECT id, label, items, total, held_by, held_at FROM held_carts WHERE outlet_id = ? AND deleted_at IS NULL ORDER BY id')
    .all(requestContext().outletId);
export const postHeldCarts = req => {
  const { label, cart, total } = req.body || {},
    raw = JSON.stringify(cart ?? null);
  need(cart && Array.isArray(cart.lines) && cart.lines.length, 'Nothing to hold');
  need(raw.length <= 50000, 'This bill is too large to hold');
  const name =
    String(label || '')
      .trim()
      .slice(0, 60) || 'Walk-in';
  // A returned estimate held again keeps its one place in the list.
  const fromEstimate =
    (Number(cart.replaces_estimate) &&
      db
        .prepare('SELECT from_estimate_id FROM held_carts WHERE from_estimate_id = ? AND outlet_id = ? AND deleted_at IS NULL')
        .get(Number(cart.replaces_estimate), requestContext().outletId)?.from_estimate_id) ||
    null;
  return tx(() => {
    if (fromEstimate) db.prepare('DELETE FROM held_carts WHERE from_estimate_id = ?').run(fromEstimate);
    const id = Number(
      db
        .prepare('INSERT INTO held_carts (outlet_id, label, cart, items, total, held_by, from_estimate_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(requestContext().outletId, name, raw, cart.lines.length, Number(total) || 0, req.user.name, fromEstimate).lastInsertRowid,
    );
    return { id, label: name };
  });
};
export const postHeldCartsByIdResume = req => {
  const row = db.prepare('SELECT * FROM held_carts WHERE id = ? AND outlet_id = ? AND deleted_at IS NULL').get(req.params.id, requestContext().outletId);
  if (!row) throw new HttpError(404, 'This bill was already resumed or deleted');
  // R36: a returned estimate stays listed until it goes out again or is deleted, so clearing the cart can't lose it.
  if (!row.from_estimate_id) db.prepare('DELETE FROM held_carts WHERE id = ?').run(row.id);
  return { id: row.id, label: row.label, cart: JSON.parse(row.cart) };
};
export const deleteHeldCartsById = req => {
  const reason = cleanText(req.body?.reason, 200);
  need(reason, 'Say why this held bill is deleted');
  const row = db
    .prepare('SELECT from_estimate_id FROM held_carts WHERE id = ? AND outlet_id = ? AND deleted_at IS NULL')
    .get(req.params.id, requestContext().outletId);
  return tx(() => {
    if (row?.from_estimate_id)
      db.prepare("UPDATE estimates SET status = 'voided', decided_by = ?, reason = ?, decided_at = datetime('now','localtime') WHERE id = ?").run(
        req.user.name,
        reason,
        row.from_estimate_id,
      );
    db.prepare(
      "UPDATE held_carts SET deleted_at = datetime('now','localtime'), deleted_by = ?, delete_reason = ? WHERE id = ? AND outlet_id = ? AND deleted_at IS NULL",
    ).run(req.user.name, reason, req.params.id, requestContext().outletId);
    return { ok: true };
  });
};
export const getKitchenCounters = () => db.prepare('SELECT * FROM kitchen_counters ORDER BY sort, id').all().map(counterRow);
export const postKitchenCounters = req => {
  const c = counterBody(req.body || {});
  const id = Number(
    db
      .prepare(
        'INSERT INTO kitchen_counters (name, categories, active, printer, sort) VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM kitchen_counters))',
      )
      .run(c.name, c.categories, c.active, c.printer).lastInsertRowid,
  );
  return counterRow(db.prepare('SELECT * FROM kitchen_counters WHERE id = ?').get(id));
};
export const putKitchenCountersById = req => {
  const id = Number(req.params.id);
  need(db.prepare('SELECT 1 FROM kitchen_counters WHERE id = ?').get(id), 'Counter not found');
  const c = counterBody(req.body || {}, id);
  db.prepare('UPDATE kitchen_counters SET name = ?, categories = ?, active = ?, printer = ? WHERE id = ?').run(c.name, c.categories, c.active, c.printer, id);
  return counterRow(db.prepare('SELECT * FROM kitchen_counters WHERE id = ?').get(id));
};
export const postKitchenCountersByIdTestPrint = async req => {
  const c = db.prepare('SELECT * FROM kitchen_counters WHERE id = ?').get(Number(req.params.id));
  need(c?.printer, 'Save a printer address for this counter first');
  try {
    await sendToPrinter(c.printer, `\x1b@${plain(c.name)}\nTest print from the till\n\n\n\x1dV\x42\x00`);
  } catch (e) {
    need(false, `Could not reach the printer: ${e.message}`);
  }
  return { ok: true };
};
export const deleteKitchenCountersById = req => {
  db.prepare('DELETE FROM kitchen_counters WHERE id = ?').run(req.params.id);
  return { ok: true };
};
export { cancelSlips } from './data.js';
