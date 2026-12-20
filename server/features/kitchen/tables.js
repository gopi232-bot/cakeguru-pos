// Kitchen tickets and tables: the business rules. See README.md.
import { db, tx } from '../../db.js';
import { audit } from '../billing/service.js';
import { createOrder, loadOrder, managerOk } from '../orders/service.js';
import { hasRight } from '../staff/rights.js';
import { HttpError, need } from '../../lib/http.js';
import { fmtQtyS, round2 } from '../../lib/money.js';
import { cleanText } from '../../lib/text.js';
import { requestContext } from '../../platform/context.js';
import { priceBundle } from '../products/bundles.js';
import { priceChoice } from '../products/service.js';
import { kotRow, makeKots } from './service.js';

// A table is a tab: rounds of items go to the kitchen as they are ordered (new KOTs for new items only),
// and the bill is made from everything still on it when the guests pay.
export function tabView(id) {
  const t = db.prepare('SELECT * FROM tabs WHERE id = ?').get(id);
  if (!t) throw new HttpError(404, 'Table not found');
  t.items = db
    .prepare('SELECT * FROM tab_items WHERE tab_id = ? ORDER BY id')
    .all(id)
    .map(i => ({ ...i, details: i.details ? JSON.parse(i.details) : null }));
  t.kots = db.prepare('SELECT * FROM kots WHERE tab_id = ? ORDER BY id').all(id).map(kotRow);
  t.subtotal = round2(t.items.filter(i => !i.void).reduce((s, i) => s + i.qty * i.unit_price, 0));
  return t;
}
export function openTab(id) {
  const t = tabView(id);
  need(t.status === 'open', t.status === 'billed' ? 'This table has already been billed' : 'This table was cancelled');
  need(t.outlet_id === requestContext().outletId, 'This table is at another outlet');
  return t;
}
// Lines for a table, checked like the till's: products must exist; bundles are re-priced; custom cakes have their own form.
export function tabLines(items) {
  const productStmt = db.prepare('SELECT * FROM products WHERE id = ?');
  need(Array.isArray(items) && items.length, 'Add items first');
  return items.map(it => {
    const qty = Number(it.qty);
    need(qty > 0, 'Quantity must be positive');
    let unit = round2(it.unit_price),
      details = it.details || null;
    need(!details || details.kind === 'bundle' || details.kind === 'choice', 'Take custom cakes on the cake order form');
    let lineName = cleanText(it.name || 'Item', 120);
    if (details?.kind === 'bundle') ({ price: unit, details } = priceBundle(it.product_id, details));
    else if (details?.kind === 'choice') ({ price: unit, details, name: lineName } = priceChoice(it.product_id, details));
    else if (it.product_id) {
      const p = productStmt.get(it.product_id);
      need(p, 'Unknown product');
      need(p.kind !== 'bundle', `Choose what goes in the ${it.name}`);
      need(p.kind !== 'sized', `Choose the variation of ${p.name}`);
      need(!p.wholesale_only, `${p.name} is sold wholesale only`);
    }
    need(unit >= 0, 'Price cannot be negative');
    let menuPrice = null,
      ncReason = null;
    if (it.nc) {
      ncReason = cleanText(typeof it.nc === 'string' ? it.nc : it.nc_reason, 120);
      need(ncReason, `Say why ${it.name || 'the item'} is free`);
      menuPrice = unit;
      unit = 0;
    }
    return {
      product_id: it.product_id || null,
      name: lineName,
      qty,
      unit_price: unit,
      details,
      note: cleanText(it.note, 120) || null,
      menu_price: menuPrice,
      nc_reason: ncReason,
    };
  });
}
// Persons at the table and who serves it (for the pax, waiter and commission reports).
export function tabPeople(b) {
  const pax = b.pax ? Math.max(1, Math.min(999, Math.round(Number(b.pax)) || 1)) : null;
  const servedBy = b.served_by ? cleanText(b.served_by, 80) : null;
  need(!servedBy || db.prepare('SELECT 1 FROM users WHERE name = ? AND active = 1').get(servedBy), `${servedBy} isn't on the staff list`);
  return { pax, servedBy };
}
export const getTabs = () =>
  db
    .prepare(
      `SELECT t.*,
    COALESCE((SELECT SUM(qty * unit_price) FROM tab_items WHERE tab_id = t.id AND void = 0), 0) AS subtotal,
    (SELECT COUNT(*) FROM tab_items WHERE tab_id = t.id AND void = 0) AS item_count
  FROM tabs t WHERE t.status = 'open' AND t.outlet_id = ? ORDER BY t.opened_at`,
    )
    .all(requestContext().outletId)
    .map(t => ({ ...t, subtotal: round2(t.subtotal) }));
export const getTabsById = req => tabView(req.params.id);
export const postTabs = req => {
  const label = cleanText(req.body?.label, 20);
  need(label, 'Enter the table number');
  need(
    !db.prepare("SELECT 1 FROM tabs WHERE status = 'open' AND outlet_id = ? AND lower(label) = lower(?)").get(requestContext().outletId, label),
    `Table ${label} is already open`,
  );
  const { pax, servedBy } = tabPeople(req.body);
  const id = Number(
    db
      .prepare('INSERT INTO tabs (outlet_id, label, opened_by, pax, served_by) VALUES (?, ?, ?, ?, ?)')
      .run(requestContext().outletId, label, req.body.taken_by || null, pax, servedBy).lastInsertRowid,
  );
  return tabView(id);
};
export const putTabsById = req => {
  const t = openTab(req.params.id);
  const { pax, servedBy } = tabPeople(req.body || {});
  db.prepare('UPDATE tabs SET pax = ?, served_by = ? WHERE id = ?').run(pax, servedBy, t.id);
  return tabView(t.id);
};
export const postTabsByIdItems = req => {
  const t = openTab(req.params.id);
  const lines = tabLines(req.body?.items);
  return tx(() => {
    const round = (db.prepare('SELECT COALESCE(MAX(round), 0) AS r FROM tab_items WHERE tab_id = ?').get(t.id).r || 0) + 1;
    const ins = db.prepare(
      'INSERT INTO tab_items (tab_id, product_id, name, qty, unit_price, details, note, round, added_by, menu_price, nc_reason) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    );
    for (const l of lines)
      ins.run(
        t.id,
        l.product_id,
        l.name,
        l.qty,
        l.unit_price,
        l.details ? JSON.stringify(l.details) : null,
        l.note,
        round,
        req.body.taken_by || null,
        l.menu_price,
        l.nc_reason,
      );
    const kots = makeKots({ outlet: t.outlet_id, lines, tabId: t.id, round, label: t.label, takenBy: req.body.taken_by });
    return { tab: tabView(t.id), kots };
  });
};
export const postTabsByIdItemsByItemVoid = req => {
  const t = openTab(req.params.id);
  const it = t.items.find(i => i.id === Number(req.params.item) && !i.void);
  need(it, 'That item is not on this table');
  const reason = cleanText(req.body?.reason, 120);
  need(reason, 'Say why the item is cancelled');
  if (hasRight(req.user, 'bill.cancel_kot')) requestContext().approver = req.user.name;
  else need(managerOk(req.body.override_pin), 'Wrong manager PIN');
  return tx(() => {
    db.prepare('UPDATE tab_items SET void = 1, void_by = ?, void_reason = ? WHERE id = ?').run(requestContext().approver, reason, it.id);
    const kots = makeKots({ outlet: t.outlet_id, lines: [it], tabId: t.id, round: it.round, label: t.label, takenBy: req.body.taken_by, kind: 'cancel' });
    audit(null, 'item_void', {
      tabId: t.id,
      kotId: kots[0]?.id || null,
      item: `${fmtQtyS(it.qty)} × ${it.name}`,
      old: it.qty,
      now: 0,
      reason,
      by: requestContext().approver,
    });
    return { tab: tabView(t.id), kots };
  });
};
export const postTabsByIdVoid = req => {
  const t = openTab(req.params.id);
  const live = t.items.filter(i => !i.void);
  const reason = cleanText(req.body?.reason, 120);
  let by = req.body?.taken_by || null;
  if (live.length) {
    need(reason, 'Say why the table is cancelled');
    if (hasRight(req.user, 'bill.cancel_table')) requestContext().approver = req.user.name;
    else need(managerOk(req.body.override_pin), 'Wrong manager PIN');
    by = requestContext().approver;
  }
  return tx(() => {
    db.prepare('UPDATE tab_items SET void = 1, void_by = ?, void_reason = ? WHERE tab_id = ? AND void = 0').run(by, reason || null, t.id);
    db.prepare("UPDATE tabs SET status = 'void', closed_by = ?, closed_at = datetime('now','localtime'), void_reason = ? WHERE id = ?").run(
      by,
      reason || null,
      t.id,
    );
    const kots = live.length ? makeKots({ outlet: t.outlet_id, lines: live, tabId: t.id, label: t.label, takenBy: req.body.taken_by, kind: 'cancel' }) : [];
    if (live.length) audit(null, 'table_void', { tabId: t.id, item: `Table ${t.label}`, old: t.subtotal, now: 0, reason: reason || null, by });
    return { tab: tabView(t.id), kots };
  });
};
export const postTabsByIdBill = req => {
  const t = openTab(req.params.id);
  const items = t.items
    .filter(i => !i.void)
    .map(({ product_id, name, qty, unit_price, details, note, menu_price, nc_reason }) =>
      nc_reason ? { product_id, name, qty, unit_price: menu_price, details, note, nc: nc_reason } : { product_id, name, qty, unit_price, details, note },
    );
  need(items.length, 'Nothing on this table yet');
  return tx(() => {
    const id = createOrder({ ...req.body, type: 'sale', items, outlet_id: t.outlet_id }, { tab: t });
    db.prepare("UPDATE tabs SET status = 'billed', order_id = ?, closed_by = ?, closed_at = datetime('now','localtime') WHERE id = ?").run(
      id,
      req.body.taken_by || null,
      t.id,
    );
    db.prepare('UPDATE kots SET order_id = ? WHERE tab_id = ?').run(id, t.id);
    db.prepare('UPDATE order_audit SET order_id = ? WHERE tab_id = ? AND order_id IS NULL').run(id, t.id);
    return loadOrder(id);
  });
};
