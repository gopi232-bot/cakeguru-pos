// Payments and refunds: the business rules. See README.md.
import { db, getSettings, tx } from '../../db.js';
import { can } from '../staff/rights.js';
import { today } from '../../lib/dates.js';
import { HttpError, need } from '../../lib/http.js';
import { round2, toRupee, fmtQtyS } from '../../lib/money.js';
import { resolveRange } from '../../lib/report-filters.js';
import { cleanText, escHtml } from '../../lib/text.js';
import { log } from '../../log.js';
import { requestContext } from '../../platform/context.js';
import { audit, confirmIfDeposited, refundStoredValue, settleIfPaid } from '../billing/service.js';
import { TIP_METHODS, branchCode, cleanPayments, enforceRules, loadOrder } from '../orders/service.js';
import { financeSettled } from './data.js';
import { notify, waQueued } from '../whatsapp/service.js';
import { componentLines, lineTaxes } from '../products/taxes.js';
import { moveStock } from '../stock/service.js';
import { outside } from '../../app-parts.js';
import { rateLimit } from '../staff/sign-in.js';
import { wholesalePricing, wholesaleViolations } from '../wholesale/service.js';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';

export const DUE_MSG = 'Due bills are settled by finance on the dashboard. The cashier only accepts them.'; // R39

export const DUE_MODES = ['cash', 'upi', 'card', 'bank', 'cheque', 'other'];
export const dueFilters = ({ q, outlet }, where, args) => {
  if (outlet) {
    where.push('o.outlet_id = ?');
    args.push(Number(outlet));
  }
  if (q) {
    where.push(
      "(COALESCE(o.bill_name, '') LIKE ? OR COALESCE(c.name, '') LIKE ? OR COALESCE(o.bill_phone, '') LIKE ? OR COALESCE(c.phone, '') LIKE ? OR COALESCE(o.invoice_no, '') LIKE ?)",
    );
    args.push(...Array(5).fill(`%${q}%`));
  }
};
export function dueBillRows({ from, to, state, q, outlet }) {
  const where = ["o.bill_kind = 'due'", "o.status != 'cancelled'"],
    args = [];
  if (from) {
    where.push('date(o.created_at) BETWEEN ? AND ?');
    args.push(from, to);
  }
  if (state === 'pending') where.push('o.total - o.paid > 0.009');
  if (state === 'settled') where.push('o.total - o.paid <= 0.009');
  dueFilters({ q, outlet }, where, args);
  return db
    .prepare(
      `SELECT o.id AS order_id, COALESCE(o.invoice_no, '#' || o.id) AS bill, date(o.created_at) AS day, COALESCE(o.bill_name, c.name, '') AS customer, COALESCE(o.bill_phone, c.phone, '') AS phone,
      o.taken_by AS biller, o.accepted_by, o.total, o.paid, ROUND(o.total - o.paid, 2) AS balance, o.settled_at, o.settled_by, ou.name AS outlet,
      CAST(julianday(date('now','localtime')) - julianday(date(o.created_at)) AS INTEGER) AS age
    FROM orders o LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN outlets ou ON ou.id = o.outlet_id WHERE ${where.join(' AND ')} ORDER BY o.id DESC`,
    )
    .all(...args);
}
export const getDueBills = req => {
  const { range: named, from, q: text, outlet, state = 'pending' } = req.query;
  const range = named || from ? resolveRange(req.query) : null,
    q = cleanText(text, 80);
  const where = ["o.bill_kind = 'due'", 'p.amount > 0', "p.method != 'credit'"],
    args = [];
  if (range) {
    where.push('date(p.created_at) BETWEEN ? AND ?');
    args.push(range.from, range.to);
  }
  dueFilters({ q, outlet }, where, args);
  const received = db
    .prepare(
      `SELECT p.id, p.order_id, p.created_at AS at, COALESCE(o.invoice_no, '#' || o.id) AS bill, COALESCE(o.bill_name, c.name, '') AS customer, p.method, p.amount, p.taken_by, ou.name AS outlet
    FROM payments p JOIN orders o ON o.id = p.order_id LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN outlets ou ON ou.id = o.outlet_id
    WHERE ${where.join(' AND ')} ORDER BY p.id DESC`,
    )
    .all(...args);
  return { period: range, bills: dueBillRows({ from: range?.from, to: range?.to, state, q, outlet }), received };
};
export const postDueBillsByIdSettle = req => {
  need(req.get('x-cg-app') === 'dash', DUE_MSG);
  const o = loadOrder(req.params.id);
  need(o.bill_kind === 'due', 'This is not a due bill');
  need(o.status !== 'cancelled', 'Order is cancelled');
  const payments = cleanPayments(req.body.payments);
  need(payments.length, 'Amount must be positive');
  need(
    payments.every(p => DUE_MODES.includes(p.method)),
    'Choose cash, UPI, card, bank, cheque or other',
  );
  const sum = round2(payments.reduce((s, p) => s + p.amount, 0));
  need(sum <= round2(o.total - o.paid) + 0.001, 'Payment exceeds balance due');
  tx(() => {
    const pay = db.prepare('INSERT INTO payments (order_id, amount, method, taken_by) VALUES (?,?,?,?)');
    let last = 0;
    for (const p of payments) {
      last = Number(pay.run(o.id, p.amount, p.method, req.user.name).lastInsertRowid);
      financeSettled(last);
    }
    db.prepare('UPDATE orders SET paid = paid + ? WHERE id = ?').run(sum, o.id);
    settleIfPaid(o.id, req.user.name);
    audit(o.id, 'payment_added', {
      item: payments.map(p => `${p.method.toUpperCase()} ₹${p.amount}`).join(' + '),
      old: o.paid,
      now: round2(o.paid + sum),
      by: req.user.name,
    });
    notify(o.id, 'paid', { ref: `pay${last}`, amount: sum });
  });
  return loadOrder(o.id);
};
export const postOrdersByIdReturn = req => {
  const o = loadOrder(req.params.id);
  need(o.type === 'sale' && o.status === 'fulfilled' && o.bill_kind !== 'return', 'Only completed walk-in bills can take a return');
  need(o.bill_kind !== 'comp', 'A complimentary bill has nothing to refund');
  const reason = cleanText(req.body.reason, 200);
  need(reason, 'Say why the items came back');
  const want = (Array.isArray(req.body.items) ? req.body.items : [])
    .map(x => ({ item: o.items.find(i => i.id === Number(x.item_id)), qty: Number(x.qty) }))
    .filter(x => x.qty > 0);
  need(want.length, 'Choose what comes back');
  for (const w of want) {
    need(w.item, 'That item is not on this bill');
    need(
      w.qty <= round2(w.item.qty - (w.item.returned_qty || 0)) + 0.0001,
      `Only ${round2(w.item.qty - (w.item.returned_qty || 0))} × ${w.item.name} can still come back`,
    );
  }
  // Each line comes back at what was charged for it: its price, less its share of the bill discount, plus its tax.
  const lines = want.map(({ item, qty }) => {
    const f = qty / item.qty,
      share = o.subtotal ? (o.discount * item.line_total) / o.subtotal : 0;
    return { item, qty, line_total: round2(item.line_total * f), discount: round2(share * f), tax: round2((item.tax_amount || 0) * f) };
  });
  const subtotal = round2(lines.reduce((a, l) => a + l.line_total, 0)),
    discount = round2(lines.reduce((a, l) => a + l.discount, 0));
  const tax = round2(lines.reduce((a, l) => a + l.tax, 0));
  const exactBack = round2(subtotal - discount + (o.tax_inclusive ? 0 : tax));
  const left = round2(o.total + db.prepare("SELECT COALESCE(SUM(total), 0) AS n FROM orders WHERE return_of = ? AND status != 'cancelled'").get(o.id).n);
  const total = Math.min(toRupee(exactBack).total, left);
  const method = String(req.body.refund_method || 'cash');
  need([...TIP_METHODS, 'bank', 'wallet', 'gift', 'none'].includes(method), 'Choose how the money goes back');
  const restock = req.body.restock !== false;
  const id = tx(() => {
    const r = db
      .prepare(
        `INSERT INTO orders (type, status, customer_id, fulfillment, pickup_date, subtotal, discount, tax, total, paid, notes, taken_by, outlet_id,
        bill_kind, bill_name, bill_phone, tax_inclusive, fulfilled_at, return_of, counter, cancel_reason)
      VALUES ('sale', 'fulfilled', ?, 'pickup', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'return', ?, ?, ?, datetime('now','localtime'), ?, ?, ?)`,
      )
      .run(
        o.customer_id,
        today(),
        -subtotal,
        -discount,
        -tax,
        -total,
        method === 'none' ? 0 : -total,
        `Return against ${o.invoice_no || `#${o.id}`}`,
        req.user.name,
        o.outlet_id,
        o.bill_name,
        o.bill_phone,
        o.tax_inclusive,
        o.id,
        requestContext().counter,
        reason,
      );
    const rid = Number(r.lastInsertRowid);
    db.prepare('UPDATE orders SET round_off = ? WHERE id = ?').run(round2(exactBack - total), rid);
    const ins = db.prepare(
      'INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total, details, tax_rate, tax_amount, hsn) VALUES (?,?,?,?,?,?,?,?,?,?)',
    );
    for (const l of lines) {
      ins.run(
        rid,
        l.item.product_id,
        l.item.name,
        -l.qty,
        l.item.unit_price,
        -l.line_total,
        l.item.details ? JSON.stringify(l.item.details) : null,
        l.item.tax_rate,
        -l.tax,
        l.item.hsn,
      );
      db.prepare('UPDATE order_items SET returned_qty = returned_qty + ? WHERE id = ?').run(l.qty, l.item.id);
    }
    issueCreditNote(rid);
    if (method !== 'none') {
      db.prepare("INSERT INTO payments (order_id, amount, method, taken_by, note) VALUES (?, ?, ?, ?, 'Refund')").run(rid, -total, method, req.user.name);
      refundStoredValue({ ...o, id: rid }, method, total, req.user.name);
    }
    for (const c of componentLines(lines.map(l => ({ ...l.item, qty: l.qty })))) {
      moveStock(c.product_id, restock ? c.qty : 0, 'refund', { orderId: rid, by: req.user.name, outlet: o.outlet_id });
    }
    settleIfPaid(rid, req.user.name);
    audit(o.id, 'return', {
      item: lines.map(l => `${fmtQtyS(l.qty)} × ${l.item.name}`).join(', '),
      old: o.total,
      now: round2(o.total - total),
      reason,
      by: requestContext().approver || req.user.name,
    });
    return rid;
  });
  return loadOrder(id);
};
// Credit notes have their own series: CN/<outlet>/<month>/0001.
export function issueCreditNote(id) {
  const o = db.prepare('SELECT id, outlet_id FROM orders WHERE id = ?').get(id);
  const d = today(),
    month = `CN-${d.slice(0, 7)}`;
  const seq = db.prepare('SELECT COALESCE(MAX(invoice_seq), 0) + 1 AS n FROM orders WHERE outlet_id = ? AND invoice_month = ?').get(o.outlet_id, month).n;
  db.prepare('UPDATE orders SET invoice_no = ?, invoice_month = ?, invoice_seq = ? WHERE id = ?').run(
    `CN/${branchCode(o.outlet_id)}/${d.slice(2, 4)}${d.slice(5, 7)}/${String(seq).padStart(4, '0')}`,
    month,
    seq,
    id,
  );
}
export const postOrdersByIdWaive = req => {
  const o = loadOrder(req.params.id);
  need(o.status !== 'cancelled' && o.status !== 'quote', `This bill is ${o.status}`);
  const bal = round2(o.total - o.paid);
  const amount = req.body.amount == null ? bal : round2(req.body.amount);
  need(amount > 0 && amount <= bal + 0.001, `Only ₹${bal} is left on this bill`);
  const reason = cleanText(req.body.reason, 200);
  need(reason, 'Say why it is waived off');
  tx(() => {
    db.prepare('UPDATE orders SET total = ROUND(total - ?, 2), waived = ROUND(waived + ?, 2) WHERE id = ?').run(amount, amount, o.id);
    audit(o.id, 'waive', { old: o.total, now: round2(o.total - amount), reason, by: requestContext().approver || req.user.name });
    settleIfPaid(o.id, req.user.name);
  });
  return loadOrder(o.id);
};
export const postPaymentsByIdMethod = req => {
  const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(req.params.id);
  need(p, 'Payment not found');
  need(!p.finance_settled || can(req.user, 'finance'), DUE_MSG);
  const method = String(req.body.method || '');
  need(['cash', 'card', 'upi', 'bank', 'cheque', 'other'].includes(method), 'Choose cash, card, UPI, bank, cheque or other');
  need(!['wallet', 'gift', 'credit', 'online'].includes(p.method), "Wallet, gift card, account and platform payments can't be changed");
  need(method !== p.method, 'That is already the method');
  const reason = cleanText(req.body.reason, 200);
  need(reason, 'Say why the payment method changes');
  tx(() => {
    db.prepare('UPDATE payments SET method = ? WHERE id = ?').run(method, p.id);
    audit(p.order_id, 'payment_method', { item: `₹${Math.abs(p.amount)}`, old: p.method, now: method, reason, by: requestContext().approver || req.user.name });
  });
  return loadOrder(p.order_id);
};
export const getOrdersByIdAudit = req => db.prepare('SELECT * FROM order_audit WHERE order_id = ? ORDER BY id').all(req.params.id);
export const postOrdersByIdFeedback = req => {
  const o = loadOrder(req.params.id);
  const rating = Math.round(Number(req.body.rating));
  need(rating >= 1 && rating <= 5, 'Choose 1 to 5 stars');
  db.prepare('INSERT INTO feedback (order_id, customer_id, rating, comment, created_by) VALUES (?, ?, ?, ?, ?)').run(
    o.id,
    o.customer_id,
    rating,
    cleanText(req.body.comment, 500) || null,
    req.user.name,
  );
  return { ok: true };
};
// A shareable link per request. The page shows a UPI QR / app button for the exact amount.
// Without a payment gateway nothing confirms automatically: staff press "Mark paid" when the money lands.
export const baseUrl = req => (getSettings().public_url || '').replace(/\/+$/, '') || `${req.protocol}://${req.get('host')}`;
export function upiLink(pr) {
  const s = getSettings();
  // A VPA looks like name@bank; keep the @ literal, some UPI apps reject it encoded.
  if (!/^[\w.-]+@[\w.-]+$/.test(s.upi_id || '')) return null;
  const q = new URLSearchParams({ pn: s.upi_name || s.bakery_name || 'Bakery', am: pr.amount.toFixed(2), cu: 'INR', tn: `Order ${pr.order_id}` });
  return `upi://pay?pa=${s.upi_id}&${q}`;
}
export const requestView = (req, pr) => ({ ...pr, url: `${baseUrl(req)}/pay/${pr.token}`, upi: upiLink(pr) });
export const postOrdersByIdPaymentRequests = req => {
  const o = loadOrder(req.params.id);
  need(o.bill_kind !== 'due', DUE_MSG);
  need(['quote', 'open', 'ready'].includes(o.status), `Order is ${o.status}`);
  const balance = round2(o.total - o.paid);
  const amount = round2(req.body.amount ?? balance);
  need(amount > 0 && amount <= balance + 0.001, `Amount must be between 1 and ${balance}`);
  const token = randomBytes(12).toString('base64url');
  const r = db
    .prepare('INSERT INTO payment_requests (order_id, token, amount, created_by) VALUES (?, ?, ?, ?)')
    .run(o.id, token, amount, req.body.taken_by || null);
  const pr = requestView(req, db.prepare('SELECT * FROM payment_requests WHERE id = ?').get(r.lastInsertRowid));
  if (req.body.whatsapp !== false) notify(o.id, 'payment_link', { ref: `pr${pr.id}`, amount, url: pr.url });
  return { ...pr, whatsapp: waQueued(o.id, 'payment_link', `pr${pr.id}`) };
};
export const getPaymentRequestsById = req => {
  const pr = db.prepare('SELECT * FROM payment_requests WHERE id = ?').get(req.params.id);
  if (!pr) throw new HttpError(404, 'Not found');
  return requestView(req, pr);
};
// Records the money for a payment request: by staff ("Mark paid") or by the gateway. Safe to call twice.
export function markRequestPaid(prId, { method = 'upi', by = null, note = null, gatewayPaymentId = null } = {}) {
  return tx(() => {
    const pr = db.prepare('SELECT * FROM payment_requests WHERE id = ?').get(prId);
    need(pr, 'Payment request not found');
    if (pr.status === 'paid') return loadOrder(pr.order_id);
    need(pr.status === 'pending', 'This request is no longer pending');
    const o = loadOrder(pr.order_id);
    need(o.status !== 'cancelled', 'Order is cancelled');
    const amount = Math.min(pr.amount, round2(o.total - o.paid));
    need(amount > 0, 'Nothing left to pay on this order');
    const payId = db
      .prepare('INSERT INTO payments (order_id, amount, method, taken_by, note) VALUES (?, ?, ?, ?, ?)')
      .run(o.id, amount, method, by, note).lastInsertRowid;
    if (o.bill_kind === 'due') financeSettled(payId); // a link sent before R39, paid online
    db.prepare('UPDATE orders SET paid = paid + ? WHERE id = ?').run(amount, o.id);
    notify(o.id, 'paid', { ref: `pr${pr.id}`, amount });
    db.prepare(
      "UPDATE payment_requests SET status = 'paid', paid_at = datetime('now','localtime'), gateway_payment_id = COALESCE(?, gateway_payment_id) WHERE id = ?",
    ).run(gatewayPaymentId, pr.id);
    confirmIfDeposited(o.id);
    return loadOrder(o.id);
  });
}
export const postPaymentRequestsByIdPaid = req => {
  need(!db.prepare("SELECT 1 FROM payment_requests r JOIN orders o ON o.id = r.order_id WHERE r.id = ? AND o.bill_kind = 'due'").get(req.params.id), DUE_MSG);
  return markRequestPaid(Number(req.params.id), { method: String(req.body.method || 'upi'), by: req.body.taken_by || null });
};
export const postPaymentRequestsByIdCancel = req => {
  db.prepare("UPDATE payment_requests SET status = 'cancelled' WHERE id = ? AND status = 'pending'").run(req.params.id);
  return { ok: true };
};
export const getPayByTokenQrSvg = async (req, res) => {
  const pr = db.prepare('SELECT * FROM payment_requests WHERE token = ?').get(req.params.token);
  const link = pr && upiLink(pr);
  if (!link) return res.status(404).end();
  res.type('image/svg+xml').send(await QRCode.toString(link, { type: 'svg', margin: 1, width: 240 }));
};
// Each payment request gets a Razorpay payment link when the customer chooses to pay online. Razorpay
// confirms the payment by redirecting back (signed) and by webhook (signed); either marks it paid.
export const RZP_API = process.env.RAZORPAY_API_BASE || 'https://api.razorpay.com';
export const rzpOn = () => {
  const s = getSettings();
  return !!(s.razorpay_key_id && s.razorpay_key_secret);
};
export async function rzp(method, path, body) {
  const s = getSettings();
  let res, data;
  try {
    // R136: no answer or a server error counts against Razorpay; a refusal of this request (4xx) does not.
    ({ res, data } = await outside.call('razorpay', async signal => {
      const r = await fetch(RZP_API + path, {
        method,
        signal,
        body: body ? JSON.stringify(body) : undefined,
        headers: {
          authorization: `Basic ${Buffer.from(`${s.razorpay_key_id}:${s.razorpay_key_secret}`).toString('base64')}`,
          'content-type': 'application/json',
        },
      });
      const d = await r.json().catch(() => ({}));
      if (r.status >= 500) throw new Error(`error ${r.status}`);
      return { res: r, data: d };
    }));
  } catch (e) {
    throw new HttpError(e.resting ? 503 : 502, `Razorpay: ${e.message}`);
  }
  if (!res.ok) throw new HttpError(502, `Razorpay: ${data.error?.description || `error ${res.status}`}`);
  return data;
}
export const hmacHex = (key, text) => createHmac('sha256', key).update(text).digest('hex');
export const sameHex = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
// Asks Razorpay whether a pending request's link has been paid (covers a missed redirect and webhook).
export async function rzpReconcile(pr) {
  if (!pr?.gateway_link_id || pr.status !== 'pending' || !rzpOn()) return;
  try {
    const link = await rzp('GET', `/v1/payment_links/${encodeURIComponent(pr.gateway_link_id)}`);
    if (link.status === 'paid') {
      const pid = link.payments?.[0]?.payment_id || null;
      markRequestPaid(pr.id, { method: 'online', note: `Razorpay ${pid || link.id}`, gatewayPaymentId: pid });
    }
  } catch (e) {
    log.error('razorpay', `status check for request ${pr.id} failed: ${e.message}`);
  }
}
export const getPayByTokenGo = async (req, res) => {
  const pr = db.prepare('SELECT * FROM payment_requests WHERE token = ?').get(req.params.token);
  const back = msg => res.redirect(303, `/pay/${encodeURIComponent(req.params.token)}${msg ? `?msg=${msg}` : ''}`);
  try {
    if (!pr || pr.status !== 'pending' || !rzpOn()) return back();
    rateLimit(req, 'pay-go', 20, 600_000);
    if (pr.gateway_url) return res.redirect(303, pr.gateway_url);
    const o = loadOrder(pr.order_id);
    if (o.status === 'cancelled') return back();
    const amount = Math.min(pr.amount, round2(o.total - o.paid));
    if (amount <= 0) return back();
    const s = getSettings();
    const phone = String(o.customer_phone || '')
      .replace(/\D/g, '')
      .slice(-10);
    const customer = {
      ...(o.customer_name ? { name: o.customer_name } : {}),
      ...(phone.length === 10 ? { contact: `+91${phone}` } : {}),
      ...(o.customer_email ? { email: o.customer_email } : {}),
    };
    const link = await rzp('POST', '/v1/payment_links', {
      amount: Math.round(amount * 100),
      currency: 'INR',
      accept_partial: false,
      reference_id: `PR${pr.id}-${Date.now().toString(36)}`.slice(0, 40),
      description: `Order #${o.id} · ${s.bakery_name || 'Bakery'}`.slice(0, 200),
      ...(Object.keys(customer).length ? { customer } : {}),
      notify: { sms: false, email: false },
      reminder_enable: false,
      callback_url: `${baseUrl(req)}/pay/${pr.token}/done`,
      callback_method: 'get',
      notes: { payment_request_id: String(pr.id), order_id: String(o.id) },
    });
    db.prepare('UPDATE payment_requests SET gateway_link_id = ?, gateway_url = ? WHERE id = ?').run(link.id, link.short_url, pr.id);
    res.redirect(303, link.short_url);
  } catch (e) {
    log.error('razorpay', `could not start payment: ${e.message}`);
    back('gateway');
  }
};
export const getPayByTokenDone = (req, res) => {
  const pr = db.prepare('SELECT * FROM payment_requests WHERE token = ?').get(req.params.token);
  const q = req.query;
  try {
    if (pr && rzpOn() && q.razorpay_payment_link_id === pr.gateway_link_id && q.razorpay_payment_link_status === 'paid') {
      const expected = hmacHex(
        getSettings().razorpay_key_secret,
        `${q.razorpay_payment_link_id}|${q.razorpay_payment_link_reference_id}|${q.razorpay_payment_link_status}|${q.razorpay_payment_id}`,
      );
      if (sameHex(String(q.razorpay_signature || ''), expected)) {
        markRequestPaid(pr.id, { method: 'online', note: `Razorpay ${q.razorpay_payment_id}`, gatewayPaymentId: String(q.razorpay_payment_id) });
      } else log.warn('razorpay', `bad callback signature for request ${pr.id}`);
    }
  } catch (e) {
    log.error('razorpay', `callback: ${e.message}`);
  }
  res.redirect(303, `/pay/${encodeURIComponent(req.params.token)}`);
};
export const postRazorpayWebhook = (req, res) => {
  const secret = getSettings().razorpay_webhook_secret;
  if (!secret || !req.rawBody || !sameHex(String(req.get('x-razorpay-signature') || ''), hmacHex(secret, req.rawBody)))
    return res.status(400).json({ ok: false });
  try {
    if (req.body.event === 'payment_link.paid') {
      const linkId = req.body.payload?.payment_link?.entity?.id;
      const pid = req.body.payload?.payment?.entity?.id || null;
      const pr = linkId && db.prepare('SELECT * FROM payment_requests WHERE gateway_link_id = ?').get(linkId);
      if (pr) markRequestPaid(pr.id, { method: 'online', note: `Razorpay ${pid || linkId}`, gatewayPaymentId: pid });
    }
  } catch (e) {
    log.error('razorpay', `webhook: ${e.message}`);
  }
  res.json({ ok: true });
};
export const postSettingsRazorpayTest = async () => {
  need(rzpOn(), 'Enter the Key ID and Key secret first, and save');
  await rzp('GET', '/v1/payment_links?count=1');
  return { ok: true, mode: getSettings().razorpay_key_id.startsWith('rzp_live_') ? 'live' : 'test' };
};
export const getPayByToken = async (req, res) => {
  const pr0 = db.prepare('SELECT * FROM payment_requests WHERE token = ?').get(req.params.token);
  await rzpReconcile(pr0);
  const pr = db.prepare('SELECT * FROM payment_requests WHERE token = ?').get(req.params.token);
  const s = getSettings();
  const page = body =>
    res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pay ${escHtml(s.bakery_name)}</title><style>
:root{--brand:#005954;--ink:#1d2b29;--muted:#66766f;--bg:#f6f3ea;--line:#e3ded0}
@media (prefers-color-scheme:dark){:root{--ink:#f2eee3;--muted:#9cafa9;--bg:#0c1c1a;--line:#26403c}}
body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--ink)}
main{max-width:420px;margin:0 auto;padding:24px 16px}h1{font-size:1.3rem;margin:0}.muted{color:var(--muted)}
.card{background:#fff;color:#1d2b29;border-radius:16px;padding:20px;margin-top:16px;box-shadow:0 2px 12px rgba(0,0,0,.08)}
.amt{font-size:2.2rem;font-weight:800;color:var(--brand)}ul{padding-left:18px;margin:8px 0}
.btn{display:block;text-align:center;background:var(--brand);color:#fff;text-decoration:none;padding:14px;border-radius:12px;font-weight:700;margin-top:14px}
.qr{display:block;margin:12px auto;width:220px;height:220px}.ok{color:#2e7d32;font-weight:700;font-size:1.2rem}
</style></head><body><main><h1>🎂 ${escHtml(s.bakery_name)}</h1>${s.phone ? `<div class="muted">☎ ${escHtml(s.phone)}</div>` : ''}${body}</main></body></html>`);
  if (!pr) return page('<div class="card">This payment link isn’t valid. Please contact the bakery.</div>');
  const o = loadOrder(pr.order_id);
  if (pr.status === 'paid') return page(`<div class="card"><div class="ok">✓ Paid — thank you!</div><div class="muted">Order #${o.id}</div></div>`);
  if (pr.status === 'cancelled' || o.status === 'cancelled')
    return page('<div class="card">This payment request was cancelled. Please contact the bakery.</div>');
  const link = upiLink(pr);
  const online = rzpOn();
  const when = o.pickup_date ? new Date(`${o.pickup_date}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }) : '';
  page(`<div class="card">
    <div class="muted">Payment for order #${o.id}${o.customer_name ? ` · ${escHtml(o.customer_name)}` : ''}</div>
    <div class="amt">₹${pr.amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</div>
    ${when ? `<div>${o.fulfillment === 'delivery' ? 'Delivery' : 'Pickup'} on ${escHtml(when)}${o.pickup_window ? `, ${escHtml(o.pickup_window)}` : ''}</div>` : ''}
    <ul>${o.items.map(i => `<li>${i.qty} × ${escHtml(i.name)}</li>`).join('')}</ul>
    <div class="muted">Order total ₹${o.total.toLocaleString('en-IN')} · paid so far ₹${o.paid.toLocaleString('en-IN')}</div>
    ${req.query.msg === 'gateway' ? '<p class="muted">Online payment is not available right now. Please pay by UPI below or contact the bakery.</p>' : ''}
    ${
      online
        ? `<a class="btn" href="/pay/${escHtml(pr.token)}/go">Pay online · UPI, card, netbanking</a>
      <p class="muted" style="text-align:center;margin:6px 0 0">Secure payment by Razorpay. Your order is confirmed as soon as it's paid.</p>`
        : ''
    }
    ${
      link
        ? `${online ? '<p class="muted" style="text-align:center;margin-top:18px">Or pay to our UPI ID — the bakery confirms it by hand:</p>' : ''}<a class="btn" ${online ? 'style="background:#fff;color:var(--brand);border:2px solid var(--brand)"' : ''} href="${escHtml(link)}">Pay with a UPI app</a>
      <img class="qr" src="/pay/${escHtml(pr.token)}/qr.svg" alt="UPI QR code for ₹${pr.amount}">
      <div class="muted" style="text-align:center">Or scan with any UPI app · UPI ID ${escHtml(s.upi_id)}</div>`
        : '<p>Please pay at the counter or contact the bakery for payment details.</p>'
    }
    ${online ? '' : '<p class="muted">The bakery will confirm your order once the payment arrives.</p>'}</div>`);
};
export const putOrdersByIdItems = req => {
  const o = loadOrder(req.params.id);
  need(o.type === 'wholesale', 'Only wholesale orders can be edited line by line');
  need(['open', 'ready'].includes(o.status), `Order is ${o.status}`);
  const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(o.customer_id);
  const ws = wholesalePricing(o.customer_id);
  const prod = db.prepare('SELECT * FROM products WHERE id = ?');
  const lines = (Array.isArray(req.body.items) ? req.body.items : [])
    .filter(i => Number(i.qty) > 0)
    .map(i => {
      const p = prod.get(i.product_id);
      need(p && p.kind === 'standard', 'Unknown product');
      const unit = ws.priceOf(p);
      return { product_id: p.id, name: p.name, qty: Number(i.qty), unit_price: unit, line_total: round2(Number(i.qty) * unit) };
    });
  need(lines.length, 'An order needs at least one item — cancel it instead');
  const subtotal = round2(lines.reduce((s, l) => s + l.line_total, 0));
  const taxed = lineTaxes(lines, 0, !!cust.tax_exempt, !!o.tax_inclusive);
  const tax = taxed.tax;
  const { total, round_off: roundOff } = toRupee(round2(subtotal + (o.tax_inclusive ? 0 : tax) + o.delivery_charge));
  need(total >= o.paid - 0.001, `Already paid ₹${o.paid}; the new total can't be lower`);
  const note = enforceRules(wholesaleViolations(cust, lines, o.pickup_date, round2(total - o.total)), req.body.override_pin);
  tx(() => {
    db.prepare('DELETE FROM order_items WHERE order_id = ?').run(o.id);
    const ins = db.prepare(
      'INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total, tax_rate, tax_amount, hsn) VALUES (?,?,?,?,?,?,?,?,?)',
    );
    for (const l of taxed.lines) ins.run(o.id, l.product_id, l.name, l.qty, l.unit_price, l.line_total, l.tax_rate, l.tax_amount, l.hsn);
    db.prepare('UPDATE orders SET subtotal = ?, discount = 0, tax = ?, total = ?, round_off = ? WHERE id = ?').run(subtotal, tax, total, roundOff, o.id);
    if (note)
      db.prepare("UPDATE orders SET override_by = ?, override_note = TRIM(COALESCE(override_note || '; ', '') || ?, '; ') WHERE id = ?").run(
        requestContext().approver || req.body.taken_by,
        note,
        o.id,
      );
  });
  return loadOrder(o.id);
};
export const getOrdersBulk = req => {
  const ids = String(req.query.ids || '')
    .split(',')
    .map(Number)
    .filter(Boolean)
    .slice(0, 200);
  return ids.map(loadOrder);
};
