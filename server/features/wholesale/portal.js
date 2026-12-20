// Wholesale: the business rules. See README.md.
import { checkPin, db, getSettings, hashPin, tx } from '../../db.js';
import { createOrder, loadOrder, orderRules } from '../orders/service.js';
import { baseUrl } from '../payments/service.js';
import { rateLimit } from '../staff/sign-in.js';
import { isDate, minutesBetween, nowLocal, today } from '../../lib/dates.js';
import { HttpError, need, readCookie, setCookie } from '../../lib/http.js';
import { round2, toRupee } from '../../lib/money.js';
import { cleanText } from '../../lib/text.js';
import { lineTaxes } from '../products/taxes.js';
import { invoiceState, statementData } from './invoices.js';
import { accountOwed, creditAvailable, lockInfo, termsDays, wholesalePricing, wholesaleViolations } from './service.js';
import { randomBytes } from 'node:crypto';

export const PORTAL_COOKIE = 'cg_portal';
export function portalUser(req) {
  const token = readCookie(req, PORTAL_COOKIE);
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT pu.*, s.last_seen FROM portal_sessions s JOIN portal_users pu ON pu.id = s.portal_user_id
    JOIN customers c ON c.id = pu.customer_id WHERE s.token = ? AND pu.active = 1`,
    )
    .get(token);
  if (!row) return null;
  if (minutesBetween(row.last_seen, nowLocal()) > 7 * 24 * 60) {
    db.prepare('DELETE FROM portal_sessions WHERE token = ?').run(token);
    return null;
  }
  db.prepare("UPDATE portal_sessions SET last_seen = datetime('now','localtime') WHERE token = ?").run(token);
  return row;
}
export const portalAuth = perm => req => {
  const u = portalUser(req);
  if (!u) throw new HttpError(401, 'Please sign in', { code: 'AUTH' });
  if (perm === 'order') need(u.can_order, 'Your login can’t place orders — ask your account owner');
  if (perm === 'pay') need(u.can_pay, 'Your login can’t see invoices — ask your account owner');
  return u;
};
export function portalSession(req, res, userId) {
  const token = randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO portal_sessions (token, portal_user_id) VALUES (?, ?)').run(token, userId);
  db.prepare("UPDATE portal_users SET last_login = datetime('now','localtime') WHERE id = ?").run(userId);
  setCookie(req, res, PORTAL_COOKIE, token, 7 * 24 * 3600);
}
export const portalMe = u => {
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(u.customer_id);
  return {
    user: { name: u.name, email: u.email, can_order: !!u.can_order, can_pay: !!u.can_pay },
    account: {
      name: c.name,
      suspended: !!c.suspended,
      terms_days: termsDays(c),
      credit_limit: c.credit_limit,
      owed: accountOwed(c.id),
      credit: creditAvailable(c.id),
      addresses: db.prepare('SELECT id, label, address, delivery_charge FROM customer_addresses WHERE customer_id = ? ORDER BY id').all(c.id),
    },
    shop: {
      name: getSettings().bakery_name,
      phone: getSettings().phone,
      lock_time: getSettings().wholesale_lock_time,
      tax_inclusive: getSettings().prices_include_tax === '1',
    },
  };
};
export const postPortalInviteInfo = req => {
  rateLimit(req, 'portal-invite', 30, 600_000);
  const u = db
    .prepare(
      "SELECT pu.*, c.name AS account FROM portal_users pu JOIN customers c ON c.id = pu.customer_id WHERE invite_token = ? AND active = 1 AND invite_expires > datetime('now','localtime')",
    )
    .get(String(req.body.token || ''));
  if (!u) throw new HttpError(404, 'This invite link has expired or was already used. Ask the bakery for a new one.');
  return { name: u.name, email: u.email, account: u.account };
};
export const postPortalAccept = (req, res) => {
  rateLimit(req, 'portal-invite', 30, 600_000);
  const u = db
    .prepare("SELECT * FROM portal_users WHERE invite_token = ? AND active = 1 AND invite_expires > datetime('now','localtime')")
    .get(String(req.body.token || ''));
  if (!u) throw new HttpError(404, 'This invite link has expired or was already used.');
  const pw = String(req.body.password || '');
  need(pw.length >= 8, 'Use at least 8 characters for your password');
  db.prepare('UPDATE portal_users SET password_hash = ?, invite_token = NULL, invite_expires = NULL WHERE id = ?').run(hashPin(pw), u.id);
  portalSession(req, res, u.id);
  return portalMe(u);
};
export const postPortalLogin = (req, res) => {
  rateLimit(req, 'portal-login', 10, 600_000);
  const u = db.prepare('SELECT * FROM portal_users WHERE email = ? AND active = 1').get(cleanText(req.body.email, 120));
  if (!u || !u.password_hash || !checkPin(String(req.body.password || ''), u.password_hash)) throw new HttpError(401, 'Wrong email or password');
  portalSession(req, res, u.id);
  return portalMe(u);
};
export const postPortalLogout = (req, res) => {
  const token = readCookie(req, PORTAL_COOKIE);
  if (token) db.prepare('DELETE FROM portal_sessions WHERE token = ?').run(token);
  setCookie(req, res, PORTAL_COOKIE, '', 0);
  return { ok: true };
};
export const getPortalMe = req => portalMe(portalAuth()(req));
export const getPortalCatalog = req => {
  const u = portalAuth('order')(req);
  const ws = wholesalePricing(u.customer_id);
  return db
    .prepare("SELECT * FROM products WHERE active = 1 AND kind = 'standard' ORDER BY category, name")
    .all()
    .filter(p => ws.inMenu(p.id)) // the portal only offers the account's menus
    .map(p => ({ id: p.id, name: p.name, category: p.category, price: ws.priceOf(p), min: p.wholesale_min_qty || 1, inc: p.wholesale_increment || 1 }));
};
export const portalOrderView = o => {
  const lock = lockInfo(o.pickup_date);
  return {
    id: o.id,
    status: o.status,
    pickup_date: o.pickup_date,
    delivery_address: o.delivery_address,
    total: o.total,
    paid: o.paid,
    notes: o.notes,
    items: o.items.map(i => ({ product_id: i.product_id, name: i.name, qty: i.qty, unit_price: i.unit_price, line_total: i.line_total })),
    editable: ['open', 'ready'].includes(o.status) && !lock.locked,
    locks_at: lock.lockAt ? lock.label : null,
    standing: /^Standing order/.test(o.notes || ''),
  };
};
export const getPortalOrders = req => {
  const u = portalAuth()(req);
  const ids = db
    .prepare(
      `SELECT id FROM orders WHERE customer_id = ? AND type = 'wholesale' AND (status IN ('open','ready') OR (status = 'fulfilled' AND fulfilled_at >= datetime('now','localtime','-30 days')))
    ORDER BY pickup_date DESC, id DESC LIMIT 60`,
    )
    .all(u.customer_id);
  return ids.map(r => portalOrderView(loadOrder(r.id)));
};
// Same rules as staff orders, but nobody can override them from the portal.
export function portalRules(u, items, date, extra = 0) {
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(u.customer_id);
  need(!c.suspended, 'Your account is on hold — please contact the bakery');
  const ws = wholesalePricing(c.id);
  const prod = db.prepare('SELECT * FROM products WHERE id = ?');
  const lines = items
    .map(i => {
      const p = prod.get(Number(i.product_id));
      need(p && p.active && p.kind === 'standard' && ws.inMenu(p.id), 'One of those items isn’t on your menu');
      return { product_id: p.id, qty: Math.round(Number(i.qty)), unit: ws.priceOf(p) };
    })
    .filter(l => l.qty > 0);
  need(lines.length, 'Add at least one item');
  const v = [...orderRules({ type: 'wholesale', pickup_date: date, items: lines }).violations, ...wholesaleViolations(c, lines, date, extra)];
  if (v.length) throw new HttpError(409, v[0], { code: 'RULES', violations: v });
  return lines;
}
export const postPortalOrders = req => {
  rateLimit(req, 'portal-order', 30, 3_600_000);
  const u = portalAuth('order')(req);
  need(isDate(req.body.pickup_date) && req.body.pickup_date > today(), 'Choose a delivery date from tomorrow on');
  const items = Array.isArray(req.body.items) ? req.body.items.slice(0, 60) : [];
  const ws = wholesalePricing(u.customer_id);
  const est = items.reduce((s, i) => {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(i.product_id));
    return s + (p ? ws.priceOf(p) * (Number(i.qty) || 0) : 0);
  }, 0);
  const lines = portalRules(u, items, req.body.pickup_date, est);
  const addressId = Number(req.body.address_id) || null;
  if (addressId)
    need(db.prepare('SELECT 1 FROM customer_addresses WHERE id = ? AND customer_id = ?').get(addressId, u.customer_id), 'Unknown delivery address');
  const id = createOrder(
    {
      type: 'wholesale',
      customer_id: u.customer_id,
      address_id: addressId,
      pickup_date: req.body.pickup_date,
      items: lines.map(l => ({ product_id: l.product_id, qty: l.qty, unit_price: 0 })),
      taken_by: `Portal: ${u.name}`,
      notes: [`Portal order by ${u.name}`, cleanText(req.body.notes, 300)].filter(Boolean).join(' · '),
    },
    { internal: true },
  );
  db.prepare("UPDATE orders SET channel = 'portal' WHERE id = ?").run(id);
  return portalOrderView(loadOrder(id));
};
export const putPortalOrdersByIdItems = req => {
  const u = portalAuth('order')(req);
  const o = loadOrder(Number(req.params.id));
  need(o.customer_id === u.customer_id && o.type === 'wholesale', 'Order not found');
  need(['open', 'ready'].includes(o.status), 'This order can’t be changed any more');
  const items = Array.isArray(req.body.items) ? req.body.items.slice(0, 60) : [];
  const ws = wholesalePricing(u.customer_id);
  const est = items.reduce((s, i) => {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(i.product_id));
    return s + (p ? ws.priceOf(p) * (Number(i.qty) || 0) : 0);
  }, 0);
  const lines = portalRules(u, items, o.pickup_date, Math.max(0, est - o.subtotal));
  const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(u.customer_id);
  const subtotal = round2(lines.reduce((s, l) => s + l.qty * l.unit, 0));
  const prod = db.prepare('SELECT name FROM products WHERE id = ?');
  const taxed = lineTaxes(
    lines.map(l => ({ product_id: l.product_id, name: prod.get(l.product_id).name, qty: l.qty, unit_price: l.unit, line_total: round2(l.qty * l.unit) })),
    0,
    !!cust.tax_exempt,
    !!o.tax_inclusive,
  );
  const tax = taxed.tax;
  const { total, round_off: roundOff } = toRupee(round2(subtotal + (o.tax_inclusive ? 0 : tax) + o.delivery_charge));
  need(total >= o.paid - 0.001, 'You’ve already paid more than the new total — contact the bakery');
  tx(() => {
    db.prepare('DELETE FROM order_items WHERE order_id = ?').run(o.id);
    const ins = db.prepare(
      'INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total, tax_rate, tax_amount, hsn) VALUES (?,?,?,?,?,?,?,?,?)',
    );
    for (const l of taxed.lines) ins.run(o.id, l.product_id, l.name, l.qty, l.unit_price, l.line_total, l.tax_rate, l.tax_amount, l.hsn);
    db.prepare('UPDATE orders SET subtotal = ?, discount = 0, tax = ?, total = ?, round_off = ? WHERE id = ?').run(subtotal, tax, total, roundOff, o.id);
  });
  return portalOrderView(loadOrder(o.id));
};
export const getPortalInvoices = req => {
  const u = portalAuth('pay')(req);
  return db
    .prepare(
      `SELECT id, pickup_date, date(fulfilled_at) AS delivered_on, due_date, total, paid FROM orders WHERE customer_id = ? AND type = 'wholesale' AND status = 'fulfilled'
    ORDER BY fulfilled_at DESC LIMIT 200`,
    )
    .all(u.customer_id)
    .map(o => ({ ...o, balance: round2(o.total - o.paid), state: invoiceState(o) }));
};
export const getPortalInvoicesById = req => {
  const u = portalAuth('pay')(req);
  const o = loadOrder(Number(req.params.id));
  need(o.customer_id === u.customer_id && o.type === 'wholesale', 'Invoice not found');
  return {
    ...portalOrderView(o),
    subtotal: o.subtotal,
    tax: o.tax,
    tax_inclusive: !!o.tax_inclusive,
    delivery_charge: o.delivery_charge,
    due_date: o.due_date,
    delivered_on: o.fulfilled_at?.slice(0, 10),
    payments: o.payments.map(p => ({
      amount: p.amount,
      method: p.method === 'credit' ? 'Credit' : p.method.toUpperCase(),
      note: p.note,
      date: p.created_at.slice(0, 10),
    })),
  };
};
export const postPortalInvoicesByIdPay = req => {
  const u = portalAuth('pay')(req);
  const o = loadOrder(Number(req.params.id));
  need(o.customer_id === u.customer_id && o.type === 'wholesale', 'Invoice not found');
  const bal = round2(o.total - o.paid);
  need(bal > 0.009, 'This invoice is already paid');
  let pr = o.payment_requests.find(p => p.status === 'pending' && Math.abs(p.amount - bal) < 0.01);
  if (!pr) {
    const token = randomBytes(12).toString('base64url');
    db.prepare('INSERT INTO payment_requests (order_id, token, amount, created_by) VALUES (?, ?, ?, ?)').run(o.id, token, bal, `Portal: ${u.name}`);
    pr = { token, amount: bal };
  }
  return { url: `/pay/${pr.token}`, amount: pr.amount };
};
export const getPortalStatement = req => {
  const u = portalAuth('pay')(req);
  const st = statementData(u.customer_id, req.query.from, req.query.to);
  return { ...st, customer: { name: st.customer.name } };
};
// Staff side: invite / manage portal contacts for a wholesale account.
export const inviteUrl = (req, token) => `${baseUrl(req)}/portal#/invite/${token}`;
export const getCustomersByIdPortalUsers = req =>
  db
    .prepare(
      `SELECT id, name, email, can_order, can_pay, active, last_login, created_at,
    password_hash IS NOT NULL AS joined, invite_expires FROM portal_users WHERE customer_id = ? ORDER BY active DESC, name`,
    )
    .all(req.params.id);
export const postCustomersByIdPortalUsers = req => {
  const name = cleanText(req.body.name, 60),
    email = cleanText(req.body.email, 120).toLowerCase();
  need(name, 'Name is required');
  need(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email), 'Enter their email address');
  need(db.prepare("SELECT 1 FROM customers WHERE id = ? AND type = 'wholesale'").get(req.params.id), 'Only wholesale accounts get portal access');
  need(!db.prepare('SELECT 1 FROM portal_users WHERE email = ?').get(email), 'That email already has a portal login');
  const token = randomBytes(18).toString('base64url');
  db.prepare(
    "INSERT INTO portal_users (customer_id, name, email, can_order, can_pay, invite_token, invite_expires) VALUES (?, ?, ?, ?, ?, ?, datetime('now','localtime','+7 days'))",
  ).run(req.params.id, name, email, req.body.can_order === false ? 0 : 1, req.body.can_pay === false ? 0 : 1, token);
  return { invite_url: inviteUrl(req, token) };
};
export const putPortalUsersById = req => {
  db.prepare('UPDATE portal_users SET can_order = ?, can_pay = ?, active = ? WHERE id = ?').run(
    req.body.can_order ? 1 : 0,
    req.body.can_pay ? 1 : 0,
    req.body.active === false ? 0 : 1,
    req.params.id,
  );
  if (req.body.active === false) db.prepare('DELETE FROM portal_sessions WHERE portal_user_id = ?').run(req.params.id);
  return { ok: true };
};
export const postPortalUsersByIdInvite = req => {
  // New link (also how a contact resets a forgotten password).
  const token = randomBytes(18).toString('base64url');
  db.prepare("UPDATE portal_users SET invite_token = ?, invite_expires = datetime('now','localtime','+7 days'), active = 1 WHERE id = ?").run(
    token,
    req.params.id,
  );
  return { invite_url: inviteUrl(req, token) };
};
