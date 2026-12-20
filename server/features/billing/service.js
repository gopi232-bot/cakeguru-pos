// Billing: the business rules. See README.md.
import { db, getSettings, tx } from '../../db.js';
import { can, hasRight, rolesOf } from '../staff/rights.js';
import { findUserByPin, pinGuard, pinResult } from '../staff/sign-in.js';
import { auditStaff } from '../staff/staff.js';
import { addDaysStr, fmtShort, isDate, today } from '../../lib/dates.js';
import { HttpError, need } from '../../lib/http.js';
import { round2, fmtQtyS } from '../../lib/money.js';
import { isInterState } from '../../lib/report-filters.js';
import { cleanText, phoneDigits } from '../../lib/text.js';
import { requestContext } from '../../platform/context.js';
import { finishCake } from '../cakes/kitchen.js';
import {
  STATUSES,
  TIP_METHODS,
  awardPoints,
  cleanPayments,
  closedReason,
  enforceRules,
  issueInvoice,
  loadOrder,
  managerOk,
  orderRules,
} from '../orders/service.js';
import { billerRows } from './data.js';
import { notify } from '../whatsapp/service.js';
import { consumeRecipes } from '../inventory/service.js';
import { componentLines } from '../products/taxes.js';
import { moveStock } from '../stock/service.js';
import { businessDateOf, makeKots } from '../kitchen/service.js';
import { DUE_MSG } from '../payments/service.js';
import { termsDays } from '../wholesale/service.js';
import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';

// A mobile number: 10 digits starting 6-9, with any +91 / 0 prefix and spaces removed.
export function mobileOf(v) {
  const d = phoneDigits(v).replace(/^0(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}
export function discountCodeBody(b) {
  const code = String(b.code || '')
    .trim()
    .toUpperCase();
  need(/^[A-Z0-9_-]{2,20}$/.test(code), 'The code needs 2 to 20 letters or digits');
  const kind = ['flat', 'bogo'].includes(b.kind) ? b.kind : 'pct';
  const pct = kind === 'pct' ? round2(b.pct) : 0,
    amount = kind === 'flat' ? round2(b.amount) : null;
  if (kind === 'pct') need(pct > 0 && pct <= 100, 'The discount must be more than 0% and at most 100%');
  else if (kind === 'flat') need(amount > 0, 'Enter the amount off');
  let productId = null,
    buy = null,
    get = null;
  if (kind === 'bogo') {
    productId = Number(b.product_id) || null;
    need(productId && db.prepare('SELECT 1 FROM products WHERE id = ?').get(productId), 'Choose the item the offer is on');
    buy = Math.round(Number(b.buy_qty));
    get = Math.round(Number(b.get_qty));
    need(buy >= 1 && buy <= 20 && get >= 1 && get <= 20, 'Buy and get must be 1 to 20');
  }
  const minBill = Number(b.min_bill) > 0 ? round2(b.min_bill) : null;
  // Offers that apply by themselves can't ask for a staff mobile.
  const auto = b.auto && !b.needs_mobile ? 1 : 0;
  return [
    code,
    cleanText(b.name, 60) || code,
    pct,
    b.needs_mobile ? 1 : 0,
    b.active === false || b.active === 0 ? 0 : 1,
    kind,
    amount,
    auto,
    minBill,
    productId,
    buy,
    get,
  ];
}
export const getDiscountCodes = req =>
  db.prepare(`SELECT * FROM discount_codes ${req.query.all === '1' ? '' : 'WHERE active = 1'} ORDER BY active DESC, code`).all();
export const postDiscountCodes = req => {
  const v = discountCodeBody(req.body || {});
  need(!db.prepare('SELECT 1 FROM discount_codes WHERE code = ?').get(v[0]), `There is already a code ${v[0]}`);
  const r = db
    .prepare(
      'INSERT INTO discount_codes (code, name, pct, needs_mobile, active, kind, amount, auto, min_bill, product_id, buy_qty, get_qty) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    )
    .run(...v);
  return db.prepare('SELECT * FROM discount_codes WHERE id = ?').get(r.lastInsertRowid);
};
export const putDiscountCodesById = req => {
  const v = discountCodeBody(req.body || {});
  need(db.prepare('SELECT 1 FROM discount_codes WHERE id = ?').get(req.params.id), 'Unknown discount code');
  need(!db.prepare('SELECT 1 FROM discount_codes WHERE code = ? AND id != ?').get(v[0], req.params.id), `There is already a code ${v[0]}`);
  db.prepare(
    'UPDATE discount_codes SET code = ?, name = ?, pct = ?, needs_mobile = ?, active = ?, kind = ?, amount = ?, auto = ?, min_bill = ?, product_id = ?, buy_qty = ?, get_qty = ? WHERE id = ?',
  ).run(...v, req.params.id);
  return db.prepare('SELECT * FROM discount_codes WHERE id = ?').get(req.params.id);
};
export const getCalendar = req => {
  // Closed days in the next N days, so the date picker can warn up front.
  const days = Math.min(120, Number(req.query.days) || 60);
  const out = [];
  for (let i = 0; i < days; i++) {
    const d = addDaysStr(today(), i);
    const why = closedReason(d);
    if (why) out.push({ date: d, reason: why });
  }
  return out;
};
export const postManagerCheck = req => {
  pinGuard(req);
  const ok = managerOk(req.body.pin);
  pinResult(req, ok);
  if (ok) return { ok, name: requestContext().approver };
  const who = findUserByPin(req.body.pin);
  return { ok: false, error: who ? `${who.name} isn't a manager` : 'Wrong PIN' };
};
export const getRushCashiers = () => billerRows();
export const postRushCashiersById = req => {
  const id = Number(req.params.id);
  const u = db.prepare('SELECT id, roles, active, rights FROM users WHERE id = ?').get(id);
  need(u?.active && rolesOf(u).includes('biller'), 'Only an active biller can be given the cashier role here');
  const roles = rolesOf(u).filter(r => r !== 'cashier');
  if (req.body?.on) roles.push('cashier');
  tx(() => {
    db.prepare('UPDATE users SET roles = ? WHERE id = ?').run(roles.join(','), id);
    auditStaff(id, req.user.name, u, { roles: roles.join(','), active: u.active, rights: u.rights });
  });
  return billerRows();
};
export const postOrdersByIdPrinted = req => {
  const o = db.prepare('SELECT id, bill_prints FROM orders WHERE id = ?').get(req.params.id);
  need(o, 'Order not found');
  db.prepare(
    `UPDATE orders SET bill_prints = bill_prints + 1, first_printed_at = COALESCE(first_printed_at, datetime('now','localtime')),
    last_printed_at = datetime('now','localtime') WHERE id = ?`,
  ).run(o.id);
  audit(o.id, o.bill_prints ? 'reprint' : 'print', { now: o.bill_prints + 1, by: requestContext().approver || req.user.name });
  return { ok: true };
};
export const patchOrdersById = req => {
  const o = loadOrder(req.params.id);
  const { status, pickup_date, pickup_window, notes, storage_spot, override_pin } = req.body;
  const overrideNotes = [];
  if (status !== undefined) {
    need(STATUSES.includes(status), 'Invalid status');
    need(status !== 'fulfilled', 'Use Complete order to finish an order');
    need(o.status !== 'cancelled', 'Order is cancelled');
    need(status !== 'quote' || o.status === 'quote', "A confirmed order can't go back to a quote");
    need(!(o.status === 'quote' && status === 'ready'), 'Confirm the quote first');
    need(!(o.stage && status === 'ready' && o.status !== 'ready'), 'The kitchen marks a cake prepared, with its photo'); // R25
    need(!(o.cake_settled_at && status === 'open'), 'This cake is already settled'); // R27
    if (o.status === 'quote' && status === 'open') {
      const pct = Number(getSettings().deposit_required_pct) || 0;
      if (o.paid < round2((o.total * pct) / 100) - 0.001) {
        need(override_pin, `A ${pct}% deposit is needed to confirm. Take a payment or use the manager PIN.`);
        need(managerOk(override_pin), 'Wrong manager PIN');
        overrideNotes.push(`Confirmed with deposit below ${pct}%`);
      }
    }
    if (status === 'cancelled' && o.status !== 'cancelled' && o.stage && o.paid > 0.009) {
      // R34: before the kitchen starts the whole advance goes back; after, the supervisor decides how much. The cashier pays it out.
      const reason = cleanText(req.body.cancel_reason, 200);
      need(reason, 'Say why it is cancelled');
      const started = o.stage === 'inprocess' || o.status === 'ready';
      const amt = started ? round2(req.body.refund_amount) : round2(o.paid);
      if (started)
        need(
          req.body.refund_amount !== '' && req.body.refund_amount != null && amt >= 0 && amt <= round2(o.paid) + 0.001,
          `The kitchen has started: enter how much of the ₹${o.paid} goes back`,
        );
      db.prepare('UPDATE orders SET refund_due = ? WHERE id = ?').run(amt, o.id);
      audit(o.id, 'refund_decided', { old: o.paid, now: amt, reason, by: requestContext().approver || req.user?.name });
      cancelOrder(o, requestContext().approver || req.user?.name, reason);
      if (requestContext().approver) overrideNotes.push('Cancellation approved');
    } else if (status === 'cancelled' && o.status !== 'cancelled') {
      const kitchen = o.type === 'sale' ? [...sentToKitchen(o.id, { tabs: true }).values()] : []; // R43
      if (kitchen.length) need(typeof req.body.kitchen_made === 'boolean', 'Say whether the kitchen already made it');
      if (o.cashier_pending) need(cleanText(req.body.cancel_reason, 200), 'Say why it is cancelled'); // R35
      const refund = req.body.refund;
      if (refund && Number(refund.amount) > 0) {
        need(can(req.user, 'oversee'), 'Refunds on a paid bill are done by finance'); // R33
        const amt = round2(refund.amount);
        need(amt <= round2(o.paid) + 0.001, `Only ₹${o.paid} was paid`);
        need(['cash', 'card', 'upi', 'bank', 'other', 'wallet', 'gift'].includes(refund.method), 'Choose how the money goes back');
        db.prepare("INSERT INTO payments (order_id, amount, method, taken_by, note) VALUES (?, ?, ?, ?, 'Refund')").run(
          o.id,
          -amt,
          refund.method,
          req.body.taken_by || null,
        );
        refundStoredValue(o, refund.method, amt, req.body.taken_by);
        db.prepare('UPDATE orders SET paid = paid - ? WHERE id = ?').run(amt, o.id);
      }
      const cancelledBy = requestContext().approver || req.body.taken_by || req.user?.name;
      cancelOrder(o, cancelledBy, req.body.cancel_reason, req.body.kitchen_made === true ? kitchen : []);
      if (kitchen.length)
        audit(o.id, 'kitchen_made', {
          item: req.body.kitchen_made ? 'Already made: ingredients recorded as wastage' : 'Not made: ingredients back in stock',
          by: cancelledBy,
        });
      if (requestContext().approver) overrideNotes.push(`Cancellation approved`);
    }
  }
  if (pickup_date !== undefined) {
    need(isDate(pickup_date), 'Invalid date');
    need(pickup_date >= today(), "The pickup date can't be in the past");
    if (pickup_date !== o.pickup_date && o.type === 'order') {
      const note = enforceRules(orderRules({ type: o.type, pickup_date, items: o.items }).violations, override_pin);
      if (note) overrideNotes.push(note);
    }
  }
  if (overrideNotes.length) {
    db.prepare("UPDATE orders SET override_by = ?, override_note = TRIM(COALESCE(override_note || '; ', '') || ?, '; ') WHERE id = ?").run(
      requestContext().approver || req.body.taken_by,
      overrideNotes.join('; '),
      o.id,
    );
  }
  db.prepare(
    `UPDATE orders SET
      status = COALESCE(?, status),
      ready_at = CASE WHEN ? = 'ready' AND ready_at IS NULL THEN datetime('now','localtime') WHEN ? = 'open' THEN NULL ELSE ready_at END,
      pickup_date = COALESCE(?, pickup_date), pickup_window = COALESCE(?, pickup_window),
      notes = COALESCE(?, notes), storage_spot = COALESCE(?, storage_spot)
    WHERE id = ?`,
  ).run(status ?? null, status ?? null, status ?? null, pickup_date ?? null, pickup_window ?? null, notes ?? null, storage_spot ?? null, o.id);
  if (o.status === 'quote' && status === 'open') notify(o.id, 'confirmed');
  if (status === 'ready' && o.status !== 'ready') notify(o.id, 'ready');
  return loadOrder(o.id);
};
export function cancelOrder(o, by = null, reason = null, made = []) {
  tx(() => {
    need(o.bill_kind !== 'return', "A return can't be cancelled");
    need(
      !db.prepare("SELECT 1 FROM orders WHERE return_of = ? AND status != 'cancelled'").get(o.id),
      'Items on this bill were returned; it can no longer be cancelled',
    );
    db.prepare("UPDATE orders SET cancelled_at = datetime('now','localtime'), cancelled_by = ?, cancel_reason = ? WHERE id = ?").run(
      by || null,
      cleanText(reason, 200) || null,
      o.id,
    );
    if (o.bill_prints > 0 || o.kots?.length) audit(o.id, 'cancel', { old: o.total, now: 0, reason: cleanText(reason, 200) || null, by });
    if (o.type === 'sale' || o.status === 'fulfilled')
      consumeRecipes(o.items, { orderId: o.id, outlet: o.outlet_id || 1, by, sign: -1, note: 'Bill cancelled' });
    consumeRecipes(made, { orderId: o.id, outlet: o.outlet_id || 1, by, kind: 'waste', note: 'Made, then bill cancelled' }); // R43
    // Walk-in stock goes back on the shelf; loyalty points are reversed both ways.
    if (o.type === 'sale') for (const c of componentLines(o.items)) moveStock(c.product_id, c.qty, 'refund', { orderId: o.id, outlet: o.outlet_id || 1 });
    if (o.customer_id && (o.points_used || o.points_earned)) {
      db.prepare('UPDATE customers SET loyalty_points = MAX(0, loyalty_points + ? - ?) WHERE id = ?').run(o.points_used, o.points_earned, o.customer_id);
      db.prepare('UPDATE orders SET points_used = 0, points_earned = 0 WHERE id = ?').run(o.id);
    }
    cancelInKitchen(o, by, reason);
  });
}
// R37: what the kitchen has for a walk-in bill, per product: its KOTs less its cancel KOTs.
export function sentToKitchen(orderId, { tabs = false } = {}) {
  const idOf = new Map(
    db
      .prepare('SELECT name, product_id FROM order_items WHERE order_id = ?')
      .all(orderId)
      .map(i => [i.name, i.product_id]),
  );
  const sent = new Map();
  for (const k of db.prepare(`SELECT kind, items FROM kots WHERE order_id = ?${tabs ? '' : ' AND tab_id IS NULL'}`).all(orderId))
    for (const i of JSON.parse(k.items)) {
      const product_id = idOf.get(i.name);
      if (!product_id) continue;
      const had = sent.get(product_id) || { product_id, name: i.name, qty: 0 };
      sent.set(product_id, { ...had, qty: round2(had.qty + (k.kind === 'cancel' ? -i.qty : i.qty)) });
    }
  for (const [id, s] of sent) if (s.qty <= 0) sent.delete(id);
  return sent;
}
export function auditKitchenCancel(orderId, kots, reason, by) {
  for (const k of kots)
    for (const i of k.items)
      audit(orderId, 'item_void', { kotId: k.id, item: `${fmtQtyS(i.qty)} × ${i.name}`, old: i.qty, now: 0, reason: cleanText(reason, 120) || null, by });
}
// A bill is gone for good: today's kitchen stops work on it. Yesterday's food is long gone, so no slip for that.
export function cancelInKitchen(o, by, reason) {
  if (
    o.type !== 'sale' ||
    !db.prepare('SELECT 1 FROM kots WHERE order_id = ? AND tab_id IS NULL AND business_date = ?').get(o.id, businessDateOf(o.outlet_id || 1))
  )
    return [];
  const kots = makeKots({ outlet: o.outlet_id || 1, lines: [...sentToKitchen(o.id).values()], orderId: o.id, takenBy: by, kind: 'cancel' });
  db.prepare("UPDATE kots SET voided_at = datetime('now','localtime') WHERE order_id = ? AND kind = 'new' AND done_at IS NULL").run(o.id);
  auditKitchenCancel(o.id, kots, reason, requestContext().approver || by);
  return kots;
}
export const collects = req => hasRight(req.user, 'bill.collect');
export const postOrdersByIdRefundOut = req => {
  const o = loadOrder(req.params.id);
  need(o.refund_due > 0.009, 'No refund is waiting on this order');
  const method = req.body?.method;
  need(['cash', 'card', 'upi', 'bank', 'other'].includes(method), 'Choose how it goes back to the guest');
  tx(() => {
    db.prepare('INSERT INTO payments (order_id, amount, method, taken_by, note) VALUES (?, ?, ?, ?, ?)').run(
      o.id,
      -o.refund_due,
      method,
      req.user.name,
      o.status === 'cancelled' ? 'Refund: cake order cancelled' : 'Refund: advance above final bill',
    );
    db.prepare('UPDATE orders SET paid = paid - ?, refund_due = 0 WHERE id = ?').run(o.refund_due, o.id);
  });
  finishCake(o.id, req.user.name);
  return loadOrder(o.id);
};
export const postOrdersByIdPayments = req => {
  const o = loadOrder(req.params.id);
  need(o.status !== 'cancelled', 'Order is cancelled');
  need(o.bill_kind !== 'due', DUE_MSG);
  // A bill sent to the cashier is collected at its own shop (R2).
  need(!o.cashier_pending || o.outlet_id === requestContext().outletId, "This bill is waiting at another shop's cashier");
  const payments = cleanPayments(req.body.payments || [req.body]);
  need(payments.length, 'Amount must be positive');
  paidAsSeen(o, req.body);
  const sum = round2(payments.reduce((s, p) => s + p.amount, 0));
  need(sum <= round2(o.total - o.paid) + 0.001, 'Payment exceeds balance due');
  checkStoredValue(payments, o.customer_id);
  tx(() => {
    const pay = db.prepare('INSERT INTO payments (order_id, amount, method, taken_by) VALUES (?,?,?,?)');
    let last = 0;
    for (const p of payments) last = Number(pay.run(o.id, p.amount, p.method, req.body.taken_by || null).lastInsertRowid);
    spendStoredValue(payments, o.id, o.customer_id, req.body.taken_by, o.outlet_id);
    db.prepare('UPDATE orders SET paid = paid + ? WHERE id = ?').run(sum, o.id);
    settleIfPaid(o.id, req.body.taken_by);
    if (o.bill_prints > 0)
      audit(o.id, 'payment_added', {
        item: payments.map(p => `${p.method.toUpperCase()} ₹${p.amount}`).join(' + '),
        old: o.paid,
        now: round2(o.paid + sum),
        by: req.body.taken_by,
      });
    notify(o.id, 'paid', { ref: `pay${last}`, amount: sum });
    confirmIfDeposited(o.id);
  });
  finishCake(o.id, req.body.taken_by);
  return loadOrder(o.id);
};
// Stage 0: the till says how much it saw paid. If that changed, someone already took this money (another tap, till or retry).
export function paidAsSeen(o, body) {
  if (body?.expect_paid == null || body.expect_paid === '') return;
  if (Math.abs(round2(body.expect_paid) - round2(o.paid)) > 0.009) {
    throw new HttpError(409, `This bill changed: ₹${round2(o.paid)} is already paid on it. Check it again before taking more money.`, {
      code: 'CHANGED',
      paid: round2(o.paid),
    });
  }
}
// A quote becomes a real order as soon as its deposit reaches the threshold.
export function confirmIfDeposited(orderId) {
  const pct = Number(getSettings().deposit_required_pct) || 0;
  const r = db
    .prepare(`UPDATE orders SET status = 'open' WHERE id = ? AND status = 'quote' AND paid >= MAX(ROUND(total * ? / 100, 2), COALESCE(advance_due, 0)) - 0.001`)
    .run(orderId, pct);
  if (r.changes) {
    db.prepare('UPDATE orders SET cashier_pending = 0 WHERE id = ?').run(orderId);
    notify(orderId, 'confirmed');
  }
}
export const postOrdersByIdToCashier = req => {
  const o = loadOrder(req.params.id);
  need(['open', 'ready'].includes(o.status), `Order is already ${o.status}`);
  need(!o.stage || o.cake_settled_at, 'Do the settlement first: it sends the final bill to the cashier'); // R27
  need(o.total - o.paid > 0.009, 'Nothing is left to pay');
  db.prepare('UPDATE orders SET cashier_pending = 1 WHERE id = ?').run(o.id);
  return loadOrder(o.id);
};
export const postOrdersByIdFulfill = req => fulfilOrder(loadOrder(req.params.id), req.body);
export function fulfilOrder(o, body) {
  need(['open', 'ready'].includes(o.status), `Order is already ${o.status}`);
  paidAsSeen(o, body);
  need(!o.stage || o.cake_settled_at, 'Do the settlement first: enter the final weight and add-ons'); // R27
  const payments = cleanPayments(body.payments);
  need(o.bill_kind !== 'due' || !payments.length, DUE_MSG);
  const sum = round2(payments.reduce((s, p) => s + p.amount, 0));
  need(sum <= round2(o.total - o.paid) + 0.001, 'Payment exceeds balance due');
  const balanceAfter = round2(o.total - o.paid - sum);
  // Wholesale is invoiced, so it can leave with a balance; retail must be paid unless a manager forces it.
  if (balanceAfter > 0.009 && o.type !== 'wholesale') {
    need(body.override_pin, `Balance of ${balanceAfter} still due`);
    need(managerOk(body.override_pin), 'Wrong manager PIN');
  }
  checkStoredValue(payments, o.customer_id);
  tx(() => {
    const pay = db.prepare('INSERT INTO payments (order_id, amount, method, taken_by) VALUES (?,?,?,?)');
    for (const p of payments) pay.run(o.id, p.amount, p.method, body.taken_by || null);
    spendStoredValue(payments, o.id, o.customer_id, body.taken_by, o.outlet_id);
    const due = o.type === 'wholesale' ? addDaysStr(today(), termsDays(db.prepare('SELECT * FROM customers WHERE id = ?').get(o.customer_id))) : null;
    db.prepare(
      `UPDATE orders SET paid = paid + ?, status = 'fulfilled', fulfilled_at = datetime('now','localtime'), due_date = ?,
      ready_at = COALESCE(ready_at, datetime('now','localtime')) WHERE id = ?`,
    ).run(sum, due, o.id);
    db.prepare('UPDATE orders SET fulfilled_by = ? WHERE id = ?').run(body.taken_by || null, o.id);
    issueInvoice(o.id);
    awardPoints(o.id);
    settleIfPaid(o.id, body.taken_by);
    consumeRecipes(o.items, { orderId: o.id, outlet: o.outlet_id, by: body.taken_by });
  });
  return loadOrder(o.id);
}
// Every change to a bill once it was printed or sent to the kitchen is logged here (the after-print reports read it).
export function audit(orderId, action, { item = null, old = null, now = null, reason = null, by = null, tabId = null, kotId = null } = {}) {
  db.prepare('INSERT INTO order_audit (order_id, tab_id, kot_id, by, action, item, old_value, new_value, reason) VALUES (?,?,?,?,?,?,?,?,?)').run(
    orderId,
    tabId,
    kotId,
    by,
    action,
    item,
    old == null ? null : String(old),
    now == null ? null : String(now),
    reason,
  );
}
export const printedOnce = id => (db.prepare('SELECT bill_prints FROM orders WHERE id = ?').get(id)?.bill_prints || 0) > 0;
// A bill is settled when nothing is left to pay; the time and person feed the bill settlement report.
export function settleIfPaid(id, by) {
  db.prepare(
    `UPDATE orders SET settled_at = datetime('now','localtime'), settled_by = ? WHERE id = ? AND settled_at IS NULL
    AND status NOT IN ('quote','cancelled') AND total - paid <= 0.009`,
  ).run(by || null, id);
}
// Cash that comes in without a sale (a tip, a wallet top-up, a gift card) or goes out (an expense) moves the open drawer.
export function drawerMove(outlet, kind, amount, reason, by) {
  const s = db.prepare('SELECT id FROM drawer_sessions WHERE closed_at IS NULL AND outlet_id = ? ORDER BY id DESC LIMIT 1').get(outlet);
  if (!s || !(amount > 0)) return null;
  return Number(
    db
      .prepare('INSERT INTO drawer_movements (session_id, kind, amount, reason, created_by) VALUES (?, ?, ?, ?, ?)')
      .run(s.id, kind, round2(amount), reason, by || null).lastInsertRowid,
  );
}
export const drawerIn = (outlet, amount, reason, by) => drawerMove(outlet, 'paid_in', amount, reason, by);
// Discount offers: % off, flat off, or buy-X-get-Y free on one item (the cheapest of its lines is the free one).
export function offerValue(code, lines, subtotal) {
  if (!code) return 0;
  if (code.kind === 'bogo') {
    const ls = lines.filter(l => l.product_id === code.product_id && !l.nc_reason && l.unit_price > 0);
    const q = ls.reduce((a, l) => a + l.qty, 0),
      buy = code.buy_qty || 1,
      get = code.get_qty || 1;
    const free = Math.floor(q / (buy + get)) * get;
    return free > 0 ? round2(free * Math.min(...ls.map(l => l.unit_price))) : 0;
  }
  if (code.kind === 'flat') return Math.min(subtotal, round2(code.amount));
  return round2((subtotal * code.pct) / 100);
}
// The best automatic offer this bill qualifies for.
export function bestAutoOffer(lines, subtotal) {
  let best = null,
    bestValue = 0;
  for (const c of db.prepare('SELECT * FROM discount_codes WHERE active = 1 AND auto = 1 AND needs_mobile = 0').all()) {
    if (c.min_bill > 0 && subtotal < c.min_bill - 0.001) continue;
    const v = offerValue(c, lines, subtotal);
    if (v > bestValue) {
      best = c;
      bestValue = v;
    }
  }
  return best;
}
export const postOffersCheck = req => {
  const lines = (Array.isArray(req.body?.items) ? req.body.items : []).map(i => ({
    product_id: i.product_id || null,
    qty: Number(i.qty) || 0,
    unit_price: i.nc ? 0 : round2(i.unit_price),
    nc_reason: i.nc ? 'x' : null,
    line_total: i.nc ? 0 : round2((Number(i.qty) || 0) * round2(i.unit_price)),
  }));
  const subtotal = round2(lines.reduce((a, l) => a + l.line_total, 0));
  const code = req.body?.code
    ? db.prepare('SELECT * FROM discount_codes WHERE code = ? AND active = 1').get(String(req.body.code).toUpperCase())
    : bestAutoOffer(lines, subtotal);
  return code
    ? { code: code.code, name: code.name, kind: code.kind, auto: !req.body?.code, value: offerValue(code, lines, subtotal) }
    : { code: null, value: 0 };
};
// Commission for the person who served: a fixed amount per unit, or a % of the line after its share of the discount.
export function commissionOf(line, discountShare) {
  if (!line.product_id) return 0;
  const p = db.prepare('SELECT commission_pct, commission_amt FROM products WHERE id = ?').get(line.product_id);
  if (!p) return 0;
  if (p.commission_amt > 0) return round2(p.commission_amt * line.qty);
  if (p.commission_pct > 0) return round2(((line.line_total - discountShare) * p.commission_pct) / 100);
  return 0;
}
// Online platforms (Swiggy, Zomato…) from Settings: one per line, "Name|commission %".
export const platformList = () =>
  String(getSettings().platforms || '')
    .split(/\r?\n/)
    .map(l => l.split('|'))
    .filter(([n]) => n && n.trim())
    .map(([n, pct]) => ({ name: n.trim(), pct: Math.max(0, Number(pct) || 0) }));
export const platformOf = name => platformList().find(x => x.name.toLowerCase() === String(name).trim().toLowerCase()) || null;
// Wallet and gift card payments: checked before the bill is saved, spent with it.
export function giftCard(code) {
  const g = db.prepare('SELECT * FROM gift_cards WHERE code = ?').get(
    String(code || '')
      .trim()
      .toUpperCase(),
  );
  need(g, `No gift card ${code || ''}`.trim());
  need(g.active, `Gift card ${g.code} is blocked`);
  need(!g.expires_on || g.expires_on >= today(), `Gift card ${g.code} expired on ${fmtShort(g.expires_on)}`);
  return g;
}
export function checkStoredValue(payments, customerId) {
  const w = round2(payments.filter(p => p.method === 'wallet').reduce((a, p) => a + p.amount, 0));
  if (w) {
    need(customerId, 'Choose the customer whose wallet pays');
    const c = db.prepare('SELECT name, wallet_balance FROM customers WHERE id = ?').get(customerId);
    need(c && c.wallet_balance >= w - 0.001, `${c?.name || 'The customer'} has only ₹${round2(c?.wallet_balance || 0)} in the wallet`);
  }
  const cards = new Map();
  for (const p of payments.filter(x => x.method === 'gift')) cards.set(p.ref, round2((cards.get(p.ref) || 0) + p.amount));
  for (const [code, amt] of cards) {
    const g = giftCard(code);
    need(g.balance >= amt - 0.001, `Gift card ${g.code} has only ₹${g.balance} left`);
  }
}
export function spendStoredValue(payments, orderId, customerId, by, outlet) {
  for (const p of payments) {
    if (p.method === 'wallet') {
      db.prepare('UPDATE customers SET wallet_balance = ROUND(wallet_balance - ?, 2) WHERE id = ?').run(p.amount, customerId);
      db.prepare("INSERT INTO wallet_txns (customer_id, kind, amount, order_id, outlet_id, created_by) VALUES (?, 'spend', ?, ?, ?, ?)").run(
        customerId,
        -p.amount,
        orderId,
        outlet,
        by || null,
      );
    } else if (p.method === 'gift') {
      const g = giftCard(p.ref);
      db.prepare('UPDATE gift_cards SET balance = ROUND(balance - ?, 2) WHERE id = ?').run(p.amount, g.id);
      db.prepare("INSERT INTO gift_txns (card_id, kind, amount, order_id, outlet_id, created_by) VALUES (?, 'redeem', ?, ?, ?, ?)").run(
        g.id,
        -p.amount,
        orderId,
        outlet,
        by || null,
      );
    }
  }
}
// A refund back into the customer's wallet, or onto the gift card the bill was paid with.
export function refundStoredValue(o, method, amount, by) {
  if (method === 'wallet') {
    need(o.customer_id, 'Only a customer on the bill can be refunded to a wallet');
    db.prepare('UPDATE customers SET wallet_balance = ROUND(wallet_balance + ?, 2) WHERE id = ?').run(amount, o.customer_id);
    db.prepare("INSERT INTO wallet_txns (customer_id, kind, amount, order_id, outlet_id, created_by) VALUES (?, 'refund', ?, ?, ?, ?)").run(
      o.customer_id,
      amount,
      o.id,
      o.outlet_id,
      by || null,
    );
  } else if (method === 'gift') {
    const t = db.prepare("SELECT card_id FROM gift_txns WHERE order_id = ? AND kind = 'redeem' ORDER BY id DESC LIMIT 1").get(o.id);
    need(t, 'This bill was not paid with a gift card');
    db.prepare('UPDATE gift_cards SET balance = ROUND(balance + ?, 2) WHERE id = ?').run(amount, t.card_id);
    db.prepare("INSERT INTO gift_txns (card_id, kind, amount, order_id, outlet_id, created_by) VALUES (?, 'refund', ?, ?, ?, ?)").run(
      t.card_id,
      amount,
      o.id,
      o.outlet_id,
      by || null,
    );
  }
}
export const getCustomersByIdWallet = req => ({
  balance: db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get(req.params.id)?.wallet_balance ?? 0,
  txns: db.prepare('SELECT * FROM wallet_txns WHERE customer_id = ? ORDER BY id DESC LIMIT 100').all(req.params.id),
});
export const postCustomersByIdWallet = req => {
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
  need(c, 'Customer not found');
  const amount = round2(req.body.amount),
    method = TIP_METHODS.includes(req.body.method) ? req.body.method : 'cash';
  need(amount > 0 && amount <= 100000, 'Enter an amount from ₹1 to ₹1,00,000');
  tx(() => {
    db.prepare('UPDATE customers SET wallet_balance = ROUND(wallet_balance + ?, 2) WHERE id = ?').run(amount, c.id);
    db.prepare("INSERT INTO wallet_txns (customer_id, kind, amount, method, outlet_id, note, created_by) VALUES (?, 'topup', ?, ?, ?, ?, ?)").run(
      c.id,
      amount,
      method,
      requestContext().outletId,
      cleanText(req.body.note, 120) || null,
      req.user.name,
    );
    if (method === 'cash') drawerIn(requestContext().outletId, amount, `Wallet top-up: ${c.name}`, req.user.name);
  });
  return { balance: db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get(c.id).wallet_balance };
};
export const getGiftCards = req => {
  if (req.query.code) {
    const g = db.prepare('SELECT * FROM gift_cards WHERE code = ?').get(String(req.query.code).trim().toUpperCase());
    need(g, 'No such gift card');
    return { ...g, txns: db.prepare('SELECT * FROM gift_txns WHERE card_id = ? ORDER BY id DESC').all(g.id) };
  }
  return db.prepare('SELECT * FROM gift_cards ORDER BY id DESC LIMIT 300').all();
};
export const postGiftCards = req => {
  const amount = round2(req.body.amount),
    method = TIP_METHODS.includes(req.body.method) ? req.body.method : 'cash';
  need(amount > 0 && amount <= 100000, 'Enter an amount from ₹1 to ₹1,00,000');
  const expires = req.body.expires_on ? String(req.body.expires_on) : addDaysStr(today(), 365);
  need(isDate(expires) && expires >= today(), 'The expiry date must be today or later');
  const phone = req.body.phone ? mobileOf(req.body.phone) : null;
  need(!req.body.phone || phone, 'Enter a 10-digit mobile number, or leave it empty');
  let code = String(req.body.code || '')
    .trim()
    .toUpperCase();
  if (code) need(/^[A-Z0-9-]{4,20}$/.test(code), 'A gift card code has 4 to 20 letters or digits');
  else
    do code = `GC${randomBytes(4).toString('hex').toUpperCase()}`;
    while (db.prepare('SELECT 1 FROM gift_cards WHERE code = ?').get(code));
  need(!db.prepare('SELECT 1 FROM gift_cards WHERE code = ?').get(code), `Gift card ${code} already exists`);
  const id = tx(() => {
    const gid = Number(
      db
        .prepare('INSERT INTO gift_cards (code, initial, balance, name, phone, expires_on, outlet_id, created_by) VALUES (?,?,?,?,?,?,?,?)')
        .run(code, amount, amount, cleanText(req.body.name, 80) || null, phone, expires, requestContext().outletId, req.user.name).lastInsertRowid,
    );
    db.prepare("INSERT INTO gift_txns (card_id, kind, amount, method, outlet_id, created_by) VALUES (?, 'issue', ?, ?, ?, ?)").run(
      gid,
      amount,
      method,
      requestContext().outletId,
      req.user.name,
    );
    if (method === 'cash') drawerIn(requestContext().outletId, amount, `Gift card ${code} sold`, req.user.name);
    return gid;
  });
  return db.prepare('SELECT * FROM gift_cards WHERE id = ?').get(id);
};
export const putGiftCardsById = req => {
  need(can(req.user, 'approve'), 'Supervisors only');
  db.prepare('UPDATE gift_cards SET active = ? WHERE id = ?').run(req.body.active ? 1 : 0, req.params.id);
  return db.prepare('SELECT * FROM gift_cards WHERE id = ?').get(req.params.id);
};
// For bills to registered buyers: the JSON the e-invoice portal (IRP) takes, in the government's schema 1.1, and a place
// to record the IRN, acknowledgement and signed QR the portal gives back. Uploading needs the bakery's own IRP / GSP login.
export function einvoiceJson(o) {
  const s = getSettings();
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(o.customer_id) || {};
  need(c.gstin, `Bill ${o.invoice_no || o.id} has no buyer GSTIN, so it isn't a B2B invoice`);
  need(o.invoice_no, 'The bill has no invoice number yet');
  need(
    o.invoice_no.length <= 16,
    `Invoice number ${o.invoice_no} is longer than 16 characters, which the e-invoice portal does not accept. Shorten the outlet code (Outlets → Edit) so new invoice numbers fit.`,
  );
  const inter = isInterState() || (c.gstin && s.state_code && c.gstin.slice(0, 2) !== s.state_code);
  const ddmmyyyy = d => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
  const items = o.items.map((i, n) => {
    const share = o.subtotal ? (o.discount * i.line_total) / o.subtotal : 0;
    const assessable = round2(i.line_total - share - (o.tax_inclusive ? i.tax_amount || 0 : 0));
    const tax = round2(i.tax_amount || 0),
      half = round2(tax / 2);
    return {
      SlNo: String(n + 1),
      PrdDesc: i.name,
      IsServc: 'N',
      HsnCd: i.hsn || s.default_hsn || '1905',
      Qty: i.qty,
      Unit: 'NOS',
      UnitPrice: round2(i.unit_price),
      TotAmt: round2(i.line_total),
      Discount: round2(share),
      AssAmt: assessable,
      GstRt: i.tax_rate || 0,
      IgstAmt: inter ? tax : 0,
      CgstAmt: inter ? 0 : half,
      SgstAmt: inter ? 0 : round2(tax - half),
      TotItemVal: round2(assessable + tax),
    };
  });
  const sumOf = k => round2(items.reduce((a, x) => a + x[k], 0));
  return {
    Version: '1.1',
    TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: o.bill_kind === 'return' ? 'CRN' : 'INV', No: o.invoice_no, Dt: ddmmyyyy((o.fulfilled_at || o.created_at).slice(0, 10)) },
    SellerDtls: {
      Gstin: s.gstin || '',
      LglNm: s.legal_name || s.bakery_name || '',
      Addr1: (s.address || '').slice(0, 100),
      Loc: s.city || '',
      Pin: Number(s.pincode) || 0,
      Stcd: s.state_code || (s.gstin || '').slice(0, 2),
    },
    BuyerDtls: {
      Gstin: c.gstin,
      LglNm: c.name,
      Pos: c.gstin.slice(0, 2),
      Addr1: (c.address || o.delivery_address || '').slice(0, 100) || 'NA',
      Loc: c.locality || 'NA',
      Stcd: c.gstin.slice(0, 2),
    },
    ItemList: items,
    ValDtls: {
      AssVal: sumOf('AssAmt'),
      CgstVal: sumOf('CgstAmt'),
      SgstVal: sumOf('SgstAmt'),
      IgstVal: sumOf('IgstAmt'),
      OthChrg: round2(o.delivery_charge || 0),
      RndOffAmt: round2(o.round_off || 0),
      TotInvVal: round2(Math.abs(o.total)),
    },
  };
}
export const sendJson = (res, name, data) => {
  res.set('content-type', 'application/json');
  res.set('content-disposition', `attachment; filename="${name}"`);
  res.send(JSON.stringify(data, null, 2));
};
export const getOrdersByIdEinvoiceJson = (req, res) => {
  try {
    const o = loadOrder(req.params.id);
    sendJson(res, `einvoice-${String(o.invoice_no).replace(/\W+/g, '_')}.json`, [einvoiceJson(o)]);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
};
export const getEinvoiceJson = (req, res) => {
  try {
    const from = isDate(req.query.from) ? req.query.from : today(),
      to = isDate(req.query.to) ? req.query.to : from;
    const ids = db
      .prepare(
        `SELECT o.id FROM orders o JOIN customers c ON c.id = o.customer_id WHERE c.gstin IS NOT NULL AND c.gstin != '' AND o.invoice_no IS NOT NULL
      AND o.status = 'fulfilled' AND o.irn IS NULL AND date(COALESCE(o.fulfilled_at, o.created_at)) BETWEEN ? AND ?`,
      )
      .all(from, to)
      .map(r => r.id);
    sendJson(
      res,
      `einvoice-${from}-${to}.json`,
      ids.map(id => einvoiceJson(loadOrder(id))),
    );
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
};
export const putOrdersByIdIrn = req => {
  const o = loadOrder(req.params.id);
  const irn = String(req.body.irn || '').trim();
  need(/^[0-9a-f]{64}$/i.test(irn), 'An IRN is 64 letters and digits');
  db.prepare('UPDATE orders SET irn = ?, irn_ack_no = ?, irn_ack_date = ?, irn_qr = ? WHERE id = ?').run(
    irn.toLowerCase(),
    cleanText(req.body.ack_no, 30) || null,
    cleanText(req.body.ack_date, 30) || null,
    String(req.body.signed_qr || '')
      .trim()
      .slice(0, 4000) || null,
    o.id,
  );
  return loadOrder(o.id);
};
export const getOrdersByIdIrnQrSvg = async (req, res) => {
  const o = db.prepare('SELECT irn_qr FROM orders WHERE id = ?').get(req.params.id);
  if (!o?.irn_qr) return res.status(404).end();
  res.type('image/svg+xml').send(await QRCode.toString(o.irn_qr, { type: 'svg', margin: 1 }));
};
