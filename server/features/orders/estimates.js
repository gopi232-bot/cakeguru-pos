// Orders: estimates (R3, R36): a quote that holds stock until it is paid, converted, returned or voided. See README.md.
import { requestContext } from '../../platform/context.js';
import { db, tx } from '../../db.js';
import { cleanPayments, createOrder, loadOrder } from './service.js';
import { need } from '../../lib/http.js';
import { componentLines } from '../products/taxes.js';
import { businessDateOf } from '../kitchen/service.js';
import { cleanText } from '../../lib/text.js';

export const ROLLED_BACK = Symbol('rolled back');
// The bill as it would read, with every check and approval run on it, and nothing kept.
export function previewOrder(body) {
  const ctx = requestContext();
  let order, approver;
  ctx.previewing = true;
  try {
    tx(() => {
      order = loadOrder(createOrder(body));
      approver = requestContext().approver || null;
      throw ROLLED_BACK;
    });
  } catch (e) {
    if (e !== ROLLED_BACK) throw e;
  } finally {
    ctx.previewing = false;
  }
  return { order, approver };
}
export const estimateView = e => ({
  ...JSON.parse(e.preview),
  id: e.id,
  is_estimate: true,
  estimate_no: e.estimate_no,
  status: e.status,
  kind: e.kind,
  taken_by: e.taken_by,
  created_at: e.created_at,
  approved_by: e.approved_by,
});
export function closeEstimate(id, status, { orderId = null, by = null, reason = null } = {}) {
  db.prepare("UPDATE estimates SET status = ?, order_id = ?, decided_by = ?, reason = ?, decided_at = datetime('now','localtime') WHERE id = ?").run(
    status,
    orderId,
    by,
    reason,
    id,
  );
  db.prepare('DELETE FROM held_carts WHERE from_estimate_id = ? AND deleted_at IS NULL').run(id);
}
export function saveEstimate(body, returned) {
  const { override_pin, replaces_estimate, payments, ...kept } = body;
  need(!cleanPayments(payments).length, 'The cashier takes the payment');
  const { order: o, approver } = previewOrder({ ...kept, override_pin });
  // Settled now, so the cashier sees exactly this: the offer that applied, and who approved what.
  const frozen = { ...kept, discount_code: o.bill_kind === 'comp' ? null : o.discount_code, no_auto_offer: true };
  const preview = JSON.stringify({ ...o, id: null, invoice_no: null, kots: [], whatsapp: undefined, payments: [] });
  const stock = JSON.stringify(componentLines(o.items).map(c => ({ product_id: c.product_id, qty: c.qty })));
  const values = [o.bill_kind, JSON.stringify(frozen), preview, stock, o.total, o.discount_auto ? 1 : 0, approver];
  const id = tx(() => {
    if (returned) {
      db.prepare(
        "UPDATE estimates SET status = 'open', kind = ?, body = ?, preview = ?, stock = ?, total = ?, auto_offer = ?, approved_by = ?, reason = NULL, decided_by = NULL, decided_at = NULL WHERE id = ?",
      ).run(...values, returned);
      db.prepare('DELETE FROM held_carts WHERE from_estimate_id = ? AND deleted_at IS NULL').run(returned);
      return returned;
    }
    const outlet = o.outlet_id,
      date = businessDateOf(outlet);
    const no = db.prepare('SELECT COALESCE(MAX(estimate_no), 0) + 1 AS n FROM estimates WHERE outlet_id = ? AND business_date = ?').get(outlet, date).n;
    return Number(
      db
        .prepare(
          'INSERT INTO estimates (outlet_id, business_date, estimate_no, kind, body, preview, stock, total, auto_offer, approved_by, taken_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        )
        .run(outlet, date, no, ...values, body.taken_by || null).lastInsertRowid,
    );
  });
  return estimateView(db.prepare('SELECT * FROM estimates WHERE id = ?').get(id));
}
export function openEstimate(id) {
  const e = db.prepare('SELECT * FROM estimates WHERE id = ?').get(Number(id));
  need(e && e.status === 'open', 'This estimate is no longer waiting at the cashier');
  need(e.outlet_id === requestContext().outletId, "This estimate is waiting at another shop's cashier");
  return e;
}
export const postEstimatesByIdConvert = req => {
  const e = openEstimate(req.params.id);
  const by = req.body?.taken_by || req.user.name;
  const payments = ['comp', 'due'].includes(e.kind) ? [] : req.body?.payments; // R3, R39: the cashier only accepts these
  return loadOrder(
    tx(() => {
      const id = createOrder({ ...JSON.parse(e.body), to_cashier: false, payments, collected_by: by }, { internal: true, frozen: e });
      closeEstimate(e.id, 'converted', { orderId: id, by });
      return id;
    }),
  );
};
export const postEstimatesByIdReturn = req => {
  const e = openEstimate(req.params.id);
  const reason = cleanText(req.body?.reason, 200);
  need(reason, 'Say what the customer wants changed');
  const b = JSON.parse(e.body),
    v = JSON.parse(e.preview);
  const customer = b.customer_id ? db.prepare('SELECT * FROM customers WHERE id = ?').get(b.customer_id) : null;
  const cart = { mode: 'sale', lines: b.items, customer, replaces_estimate: e.id };
  const held = tx(() => {
    db.prepare("UPDATE estimates SET status = 'returned', reason = ?, decided_by = ?, decided_at = datetime('now','localtime') WHERE id = ?").run(
      reason,
      req.user.name,
      e.id,
    );
    return Number(
      db
        .prepare('INSERT INTO held_carts (outlet_id, label, cart, items, total, held_by, from_estimate_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(
          e.outlet_id,
          `Back from cashier · Est ${e.estimate_no}: ${reason}`.slice(0, 60),
          JSON.stringify(cart),
          b.items.length,
          v.total,
          e.taken_by || req.user.name,
          e.id,
        ).lastInsertRowid,
    );
  });
  return { ok: true, held_id: held };
};
export const postEstimatesByIdVoid = req => {
  const e = openEstimate(req.params.id);
  const reason = cleanText(req.body?.reason, 200);
  need(reason, 'Say why it is voided');
  closeEstimate(e.id, 'voided', { by: req.user.name, reason });
  return { ok: true };
};
