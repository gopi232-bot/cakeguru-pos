// Orders: the business rules. See README.md.
import { db, getSettings, tx } from '../../db.js';
import { activeOutlet, outletById } from '../outlets/service.js';
import { can } from '../staff/rights.js';
import { findUserByPin } from '../staff/sign-in.js';
import { addDaysStr, fmtShort, isDate, today, weekdayOf } from '../../lib/dates.js';
import { HttpError, need } from '../../lib/http.js';
import { round2, toRupee } from '../../lib/money.js';
import { cleanText, phoneDigits } from '../../lib/text.js';
import { requestContext } from '../../platform/context.js';
import {
  bestAutoOffer,
  checkStoredValue,
  collects,
  commissionOf,
  drawerIn,
  mobileOf,
  offerValue,
  platformOf,
  sentToKitchen,
  settleIfPaid,
  spendStoredValue,
} from '../billing/service.js';
import { priceCake } from '../cakes/service.js';
import { componentLines, lineTaxes } from '../products/taxes.js';
import { kotRow, makeKots } from '../kitchen/service.js';
import { wholesaleOutlet, wholesalePricing, wholesaleViolations } from '../wholesale/service.js';
import { priceBundle } from '../products/bundles.js';
import { priceChoice } from '../products/service.js';
import { DUE_MSG } from '../payments/service.js';
import { moveStock } from '../stock/service.js';
import { consumeRecipes } from '../inventory/service.js';
import { notify } from '../whatsapp/service.js';
import { closeEstimate, estimateView, saveEstimate } from './estimates.js';

export const rangeValues = b => {
  const name = String(b.name || '').trim();
  need(name, 'Name is required');
  need(isDate(b.start_date) && isDate(b.end_date), 'Pick start and end dates');
  need(b.start_date <= b.end_date, 'End date is before the start date');
  return [name, b.start_date, b.end_date];
};
// Returns the reasons an order can't be taken as-is. Staff can still take it with a manager PIN.
export const WEEKDAY_NAMES = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
export function closedReason(date, s = getSettings()) {
  const closedDays = String(s.closed_weekdays || '')
    .split(',')
    .filter(x => x !== '')
    .map(Number);
  if (closedDays.includes(weekdayOf(date))) return `We're closed on ${WEEKDAY_NAMES[weekdayOf(date)]}`;
  const c = db.prepare('SELECT name FROM closures WHERE ? BETWEEN start_date AND end_date').get(date);
  return c ? `${fmtShort(date)} is closed: ${c.name}` : null;
}
export function orderRules({ type, pickup_date, items }) {
  const s = getSettings();
  const violations = [];
  const now = today();
  const date = type === 'sale' ? now : pickup_date;
  if (!isDate(date)) return { violations, earliest: null };

  // Lead time: the longest notice any item needs. Bundles need their own and their contents'.
  let lead = 0;
  const leadOf = [];
  const tplLead = new Map(
    db
      .prepare('SELECT id, name, lead_days FROM cake_templates')
      .all()
      .map(t => [t.id, t]),
  );
  const prodStmt = db.prepare('SELECT id, name, lead_days FROM products WHERE id = ?');
  const seasonStmt = db.prepare('SELECT s.* FROM seasons s JOIN product_seasons ps ON ps.season_id = s.id WHERE ps.product_id = ?');
  const checked = new Set();
  const consider = (pid, label) => {
    if (!pid || checked.has(pid)) return;
    checked.add(pid);
    const p = prodStmt.get(pid);
    if (!p) return;
    if (p.lead_days > lead) lead = p.lead_days;
    if (p.lead_days) leadOf.push([p.name, p.lead_days]);
    const seasons = seasonStmt.all(pid);
    if (seasons.length && !seasons.some(x => date >= x.start_date && date <= x.end_date)) {
      violations.push(`${label || p.name} is only available ${seasons.map(x => `${fmtShort(x.start_date)} – ${fmtShort(x.end_date)}`).join(' or ')}`);
    }
  };
  for (const it of items || []) {
    const d = it.details;
    if (d?.kind === 'cake') {
      const t = tplLead.get(Number(d.template_id));
      if (t?.lead_days) {
        leadOf.push([`${t.name}`, t.lead_days]);
        lead = Math.max(lead, t.lead_days);
      }
    }
    consider(Number(it.product_id) || null, it.name);
    for (const c of componentLines([it])) consider(c.product_id);
  }

  if (type !== 'sale') {
    const closed = closedReason(date, s);
    if (closed) violations.push(closed);
    if (lead > 0 && date < addDaysStr(now, lead)) {
      const worst = leadOf
        .filter(([, n]) => n === lead)
        .map(([nm]) => nm)
        .join(', ');
      violations.push(`${worst} need${leadOf.length === 1 ? 's' : ''} ${lead} day${lead > 1 ? 's' : ''}' notice`);
    }
    const cutoff = String(s.next_day_cutoff || '');
    const hhmm = new Date().toTimeString().slice(0, 5);
    if (type === 'order' && /^\d{2}:\d{2}$/.test(cutoff) && date === addDaysStr(now, 1) && hhmm >= cutoff)
      violations.push(`Orders for tomorrow close at ${cutoff}`);
  }

  // Earliest pickup that satisfies lead time, cutoff and closures (seasons are listed separately).
  let earliest = addDaysStr(now, lead);
  const cutoff = String(s.next_day_cutoff || '');
  if (/^\d{2}:\d{2}$/.test(cutoff) && new Date().toTimeString().slice(0, 5) >= cutoff && earliest <= addDaysStr(now, 1)) earliest = addDaysStr(now, 2);
  for (let i = 0; i < 60 && closedReason(earliest, s); i++) earliest = addDaysStr(earliest, 1);
  return { violations, earliest, lead };
}
export function managerOk(pin) {
  const u = findUserByPin(pin);
  if (!u || !can(u, 'approve')) return false;
  requestContext().approver = u.name;
  return true;
}
// Throws a 409 listing the problems unless a valid manager PIN came with the request.
export function enforceRules(violations, pin) {
  if (!violations.length) return null;
  if (pin) {
    need(managerOk(pin), 'Wrong manager PIN');
    return violations.join('; ');
  }
  throw new HttpError(409, violations[0], { code: 'RULES', violations });
}
export const postCheckOrder = req => orderRules(req.body || {});
// quote: not confirmed yet (deposit short); stays off production lists until confirmed.
export const STATUSES = ['quote', 'open', 'ready', 'fulfilled', 'cancelled'];
export function loadOrder(id) {
  const o = db
    .prepare(
      `SELECT o.*, c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email,
      c.loyalty_member, c.loyalty_points AS customer_points, c.tax_exempt_no, c.billing_email, c.address AS customer_address, c.gstin AS customer_gstin,
      c.wallet_balance AS customer_wallet
    FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.id = ?`,
    )
    .get(id);
  if (!o) throw new HttpError(404, 'Order not found');
  o.items = db
    .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id')
    .all(id)
    .map(i => ({ ...i, details: i.details ? JSON.parse(i.details) : null }));
  o.payments = db.prepare('SELECT * FROM payments WHERE order_id = ? ORDER BY id').all(id);
  o.payment_requests = db.prepare('SELECT * FROM payment_requests WHERE order_id = ? ORDER BY id DESC').all(id);
  o.kots = db.prepare('SELECT * FROM kots WHERE order_id = ? ORDER BY id').all(id).map(kotRow);
  o.kitchen_has = o.type === 'sale' && sentToKitchen(id, { tabs: true }).size > 0; // R43
  return o;
}
export const PAY_METHODS = ['cash', 'card', 'upi', 'bank', 'cheque', 'other', 'credit', 'wallet', 'gift', 'online'];
export const TIP_METHODS = ['cash', 'card', 'upi', 'other'];
export const cleanPayments = list =>
  (Array.isArray(list) ? list : [])
    .map(p => ({
      amount: round2(p.amount),
      method: String(p.method || 'cash'),
      ref:
        p.method === 'gift'
          ? String(p.ref || '')
              .trim()
              .toUpperCase()
          : null,
    }))
    .filter(p => p.amount > 0)
    .map(p => {
      need(PAY_METHODS.includes(p.method), `Unknown payment method ${p.method}`);
      return p;
    });
export function loyaltyConfig() {
  const s = getSettings();
  return {
    enabled: s.loyalty_enabled === '1',
    spendPerPoint: Number(s.loyalty_spend_per_point) || 0,
    rewardPoints: Number(s.loyalty_reward_points) || 0,
    rewardValue: Number(s.loyalty_reward_value) || 0,
  };
}
// Awards points once, when an order is fulfilled (that's when revenue is earned).
export function awardPoints(orderId) {
  const o = db.prepare(`SELECT o.*, c.loyalty_member FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.id = ?`).get(orderId);
  const cfg = loyaltyConfig();
  if (!o || !o.customer_id || !o.loyalty_member || !cfg.enabled || !cfg.spendPerPoint || o.points_earned) return;
  const pts = Math.floor((o.subtotal - o.discount) / cfg.spendPerPoint);
  if (pts <= 0) return;
  db.prepare('UPDATE orders SET points_earned = ? WHERE id = ?').run(pts, o.id);
  db.prepare('UPDATE customers SET loyalty_points = loyalty_points + ? WHERE id = ?').run(pts, o.customer_id);
}
// `frozen` is an estimate being turned into its bill: its offer, approvals and total were settled when the biller made it.
export function createOrder(body, { internal = false, confirmUnpaid = false, cake = false, tab = null, frozen = null } = {}) {
  const type = ['sale', 'order', 'wholesale'].includes(body.type) ? body.type : 'sale';
  if (frozen?.approved_by) requestContext().approver = frozen.approved_by;
  const cust = body.customer_id ? db.prepare('SELECT * FROM customers WHERE id = ?').get(body.customer_id) : null;
  const ws = type === 'wholesale' ? wholesalePricing(body.customer_id) : null;
  if (ws) {
    need(cust.type === 'wholesale', `${cust.name} isn't a wholesale account`);
    need(!cust.suspended, `${cust.name}'s account is suspended`);
    if (body.address_id) {
      const a = db.prepare('SELECT * FROM customer_addresses WHERE id = ? AND customer_id = ?').get(body.address_id, cust.id);
      need(a, 'Unknown delivery address');
      body = { ...body, fulfillment: 'delivery', delivery_address: `${a.label}: ${a.address}`, delivery_charge: body.delivery_charge ?? a.delivery_charge };
    }
  }
  const items = Array.isArray(body.items) ? body.items : [];
  need(items.length > 0, 'Order has no items');
  if (type !== 'sale') {
    need(body.customer_id, 'Pick a customer for this order');
    need(isDate(body.pickup_date), 'Pick a pickup/delivery date');
  }
  const fulfillment = body.fulfillment === 'delivery' ? 'delivery' : 'pickup';
  if (fulfillment === 'delivery') need(String(body.delivery_address || '').trim(), 'Delivery address is required');

  const productStmt = db.prepare('SELECT * FROM products WHERE id = ?');
  const lines = items.map(it => {
    const qty = Number(it.qty);
    need(qty > 0, 'Quantity must be positive');
    let unit = round2(it.unit_price);
    let details = it.details || null;
    if (details?.kind === 'cake_addon' || (details?.kind === 'cake' && details.version === 3)) {
      // Lines from the cake order form are priced on the server from the flavour and add-on lists.
      need(cake, 'Take custom cakes on the cake order form');
    } else if (details?.kind === 'cake' && details.version === 2) {
      // Custom cakes are re-priced from the matrix, plus any design charge staff added.
      const design = Math.max(0, round2(details.design_charge));
      unit = round2(priceCake(details).price + design);
    } else if (details?.kind === 'bundle') {
      ({ price: unit, details } = priceBundle(it.product_id, details));
    } else if (details?.kind === 'choice') {
      need(!ws, 'Items with variations or add-ons are not sold wholesale yet');
      // A table's lines were priced when they went to the kitchen, and keep that price if the menu changes before the bill.
      if (!tab) {
        const c = priceChoice(it.product_id, details);
        unit = c.price;
        details = c.details;
        it = { ...it, name: c.name };
      }
    } else if (it.product_id) {
      const p = productStmt.get(it.product_id);
      need(p, 'Unknown product');
      need(p.kind !== 'bundle', `Choose what goes in the ${it.name}`);
      need(p.kind !== 'sized', `Choose the variation of ${p.name}`);
      need(ws || !p.wholesale_only, `${p.name} is sold wholesale only`);
      // Wholesale prices always come from the account's menus, never from the till.
      if (ws) {
        unit = ws.priceOf(p);
        it = { ...it, name: p.name };
      }
    }
    need(unit >= 0, 'Price cannot be negative');
    // A non-chargeable item goes out free; its menu price and the reason are kept for the NC report.
    let menuPrice = null,
      ncReason = null;
    if (it.nc) {
      ncReason = cleanText(typeof it.nc === 'string' ? it.nc : it.nc_reason, 120);
      need(ncReason, `Say why ${it.name || 'the item'} is free`);
      menuPrice = it.menu_price != null && !it.product_id ? round2(it.menu_price) : unit;
      unit = 0;
    }
    return {
      product_id: it.product_id || null,
      name: String(it.name || 'Item'),
      qty,
      unit_price: unit,
      line_total: round2(qty * unit),
      details: details ? JSON.stringify(details) : null,
      note: cleanText(it.note, 120) || null,
      menu_price: menuPrice,
      nc_reason: ncReason,
    };
  });
  const subtotal = round2(lines.reduce((s, l) => s + l.line_total, 0));

  // Loyalty redemption converts whole rewards into a discount.
  let pointsUsed = 0,
    loyaltyDiscount = 0;
  const rewards = Math.max(0, Math.floor(Number(body.redeem_rewards) || 0));
  if (rewards) {
    const cfg = loyaltyConfig();
    const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(body.customer_id);
    need(cfg.enabled && cust?.loyalty_member, 'Customer is not in the loyalty program');
    pointsUsed = rewards * cfg.rewardPoints;
    need(cust.loyalty_points >= pointsUsed, 'Not enough loyalty points');
    loyaltyDiscount = rewards * cfg.rewardValue;
  }
  // Discounts come only from the owner's discount codes. Due bills are walk-in sales paid later;
  // complimentary bills give the goods away (stock goes out, no revenue or GST) with a manager's approval.
  need(!(Number(body.discount) > 0), 'Discounts can only be given with a discount code the owner has set up');
  const kind = body.complimentary ? 'comp' : body.due_bill ? 'due' : 'normal';
  need(kind === 'normal' || type === 'sale', 'Due and complimentary bills are for walk-in sales');
  let code = null,
    codeRef = null,
    codeRefName = null;
  if (body.discount_code && kind !== 'comp') {
    need(!ws, "Discount codes don't apply to wholesale");
    code = db.prepare(`SELECT * FROM discount_codes WHERE code = ? ${frozen ? '' : 'AND active = 1'}`).get(String(body.discount_code).trim().toUpperCase());
    need(code, 'That discount code is not available');
    need(!(code.min_bill > 0) || subtotal >= code.min_bill - 0.001, `${code.name} needs a bill of at least ₹${code.min_bill}`);
    need(offerValue(code, lines, subtotal) > 0, `${code.name} doesn't apply to this bill`);
    if (code.needs_mobile) {
      codeRef = mobileOf(body.discount_ref);
      need(codeRef, `${code.name} needs the staff member's 10-digit mobile number`);
      codeRefName = db.prepare('SELECT name FROM users WHERE login = ?').get(codeRef)?.name || null;
    }
  }
  let billName = null,
    billPhone = null,
    compReason = null,
    compBy = null;
  if (kind === 'due') {
    billName = cleanText(body.due_bill.name, 80);
    billPhone = mobileOf(body.due_bill.phone);
    need(billName, "A due bill needs the customer's name");
    need(billPhone, 'A due bill needs a 10-digit mobile number');
  }
  if (kind === 'comp') {
    const c = body.complimentary;
    compReason = cleanText(c.reason, 200);
    need(compReason, 'Say why this bill is complimentary');
    need(!rewards, "Loyalty rewards can't be used on a complimentary bill");
    billName = cleanText(c.name, 80) || null;
    billPhone = c.phone ? mobileOf(c.phone) : null;
    need(!c.phone || billPhone, 'Enter a 10-digit mobile number, or leave it empty');
    if (frozen) compBy = frozen.approved_by;
    else if (!body.override_pin)
      throw new HttpError(409, "A complimentary bill needs a manager's approval", {
        code: 'RULES',
        violations: [`Complimentary bill worth ${subtotal}: ${compReason}`],
      });
    const u = frozen ? null : findUserByPin(body.override_pin);
    need(frozen || (u && can(u, 'approve')), 'Wrong supervisor PIN');
    const limit = frozen ? 0 : Number(getSettings().comp_daily_limit) || 0;
    if (limit) {
      const used = db
        .prepare(
          "SELECT COALESCE(SUM(subtotal), 0) AS v FROM orders WHERE bill_kind = 'comp' AND status != 'cancelled' AND outlet_id = ? AND date(created_at) = ?",
        )
        .get(activeOutlet(body.outlet_id) || requestContext().outletId, today()).v;
      if (round2(used + subtotal) > limit && !can(u, 'admin'))
        throw new HttpError(
          409,
          `Complimentary bills today would come to ₹${round2(used + subtotal)}, over the daily limit of ₹${limit}. The owner's PIN is needed`,
          { code: 'COMP_LIMIT' },
        );
    }
    if (!frozen) compBy = u.name;
  }
  // Offers that apply by themselves: the best one the bill qualifies for, when no code was chosen.
  let autoApplied = !!frozen?.auto_offer;
  if (!code && !body.no_auto_offer && kind !== 'comp' && !ws && type === 'sale') {
    code = bestAutoOffer(lines, subtotal);
    autoApplied = !!code;
  }
  // Wholesale discounts are already in the menu prices.
  const codeDiscount = offerValue(code, lines, subtotal);
  const discount = kind === 'comp' ? subtotal : ws ? 0 : Math.min(subtotal, round2(codeDiscount + loyaltyDiscount));
  const inclusive = getSettings().prices_include_tax === '1';
  const taxed = lineTaxes(lines, discount, !!cust?.tax_exempt, inclusive);
  const tax = taxed.tax;
  // Cake orders charge delivery & packing even when the guest takes the cake away.
  const deliveryCharge = fulfillment === 'delivery' || cake ? Math.max(0, round2(body.delivery_charge)) : 0;
  const exact = round2(subtotal - discount + (inclusive ? 0 : tax) + deliveryCharge);
  const { total, round_off: roundOff } = toRupee(exact);
  if (frozen) need(Math.abs(total - frozen.total) < 0.01, 'The price list changed after this estimate was made. Return it to the biller');
  const payments = cleanPayments(body.payments);
  need(kind !== 'due' || !payments.length, DUE_MSG);
  const paid = round2(payments.reduce((s, p) => s + p.amount, 0));
  need(paid <= total + 0.001, 'Payment exceeds order total');
  checkStoredValue(payments, body.customer_id);
  const platform = body.platform ? platformOf(body.platform) : null;
  need(!body.platform || platform, 'Unknown online platform');
  const platformNo = platform ? cleanText(body.platform_order_no, 40) : null;
  if (platform) need(platformNo, `Enter the ${platform.name} order number`);
  need(!payments.some(p => p.method === 'online') || platform || body.channel, 'Online payment is for platform orders');
  const tip =
    body.tip && round2(body.tip.amount) > 0
      ? { amount: round2(body.tip.amount), method: TIP_METHODS.includes(body.tip.method) ? body.tip.method : 'cash' }
      : null;
  const pax = body.pax ? Math.max(1, Math.min(999, Math.round(Number(body.pax)) || 1)) : null;
  const servedBy = body.served_by ? cleanText(body.served_by, 80) : null;
  need(!servedBy || db.prepare('SELECT 1 FROM users WHERE name = ? AND active = 1').get(servedBy), `${servedBy} isn't on the staff list`);
  // R2: a table's bill is issued now and waits at the cashier. A walk-in's never gets here unpaid: it is an estimate (R3).
  const toCashier = !!body.to_cashier && type !== 'wholesale' && kind !== 'comp';
  if (toCashier) need(!payments.length, 'The cashier takes the payment');
  if (type === 'sale' && kind !== 'due' && !toCashier) need(paid >= total - 0.001, 'Walk-in sale must be fully paid');
  if (kind === 'due') need(paid < total - 0.001, 'This bill is fully paid: charge it as a normal sale');
  if (type !== 'sale') need(body.pickup_date >= today(), "The pickup date can't be in the past");

  // Order rules (closures, lead time, cutoff, seasons), overridable with the manager PIN.
  const notes = [];
  // R8: a code applied on a manager's approval says whose, on the bill and in the reports.
  if (body.discount_code && code && !autoApplied && requestContext().approver) notes.push(`Discount code ${code.code} approved`);
  if (!internal) {
    const violations = orderRules({ type, pickup_date: body.pickup_date, items }).violations;
    if (ws) violations.push(...wholesaleViolations(cust, lines, body.pickup_date, total));
    const overridden = enforceRules(violations, body.override_pin);
    if (overridden) notes.push(overridden);
  }
  // Retail orders below the deposit threshold stay quotes until paid up (or a manager confirms).
  let status = type === 'sale' ? 'fulfilled' : 'open';
  const requiredPct = Number(getSettings().deposit_required_pct) || 0;
  if (type === 'order') {
    if (body.as_quote || toCashier) status = 'quote';
    else if (!confirmUnpaid && paid < round2((total * requiredPct) / 100) - 0.001) {
      if (body.override_pin) {
        need(managerOk(body.override_pin), 'Wrong manager PIN');
        notes.push(`Confirmed with deposit below ${requiredPct}%`);
      } else status = 'quote';
    }
  }
  if (compBy) {
    requestContext().approver = compBy;
    notes.push(`Complimentary: ${compReason}`);
  }
  const overrideNote = notes.join('; ') || null;
  // Wholesale is filled by the wholesale outlet; the online shop says which outlet; otherwise where the till is.
  const orderOutlet = activeOutlet(body.outlet_id) || (type === 'wholesale' ? wholesaleOutlet() : requestContext().outletId);

  return tx(() => {
    // A due bill is tied to a customer record (found by mobile, or created), so the balance can be followed up.
    let customerId = body.customer_id || null;
    if (kind === 'due' && !customerId) {
      customerId =
        db
          .prepare('SELECT id, phone FROM customers')
          .all()
          .find(c => phoneDigits(c.phone) === billPhone)?.id ||
        Number(db.prepare('INSERT INTO customers (name, phone) VALUES (?, ?)').run(billName, billPhone).lastInsertRowid);
    }
    const r = db
      .prepare(
        `INSERT INTO orders (type, status, customer_id, fulfillment, pickup_date, pickup_window, delivery_address,
        delivery_charge, subtotal, discount, points_used, tax, total, paid, notes, taken_by, override_by, override_note, address_id, outlet_id,
        discount_code, discount_pct, discount_flat, discount_ref, discount_ref_name, bill_kind, bill_name, bill_phone, comp_reason, tax_inclusive, fulfilled_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,${inclusive ? 1 : 0}, ${type === 'sale' ? "datetime('now','localtime')" : 'NULL'})`,
      )
      .run(
        type,
        status,
        customerId,
        fulfillment,
        type === 'sale' ? today() : body.pickup_date,
        body.pickup_window || null,
        fulfillment === 'delivery' ? body.delivery_address : null,
        deliveryCharge,
        subtotal,
        discount,
        pointsUsed,
        tax,
        total,
        paid,
        body.notes || null,
        body.taken_by || null,
        overrideNote ? requestContext().approver || body.taken_by : null,
        overrideNote,
        ws ? Number(body.address_id) || null : null,
        orderOutlet,
        code?.code || null,
        code?.kind === 'pct' ? code.pct : null,
        code?.kind === 'flat' ? round2(code.amount) : code?.kind === 'bogo' ? codeDiscount : null,
        codeRef,
        codeRefName,
        kind,
        billName,
        billPhone,
        compReason,
      );
    const id = Number(r.lastInsertRowid);
    const ins = db.prepare(
      'INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total, details, tax_rate, tax_amount, hsn, note) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    );
    for (const l of taxed.lines) {
      const li = Number(
        ins.run(id, l.product_id, l.name, l.qty, l.unit_price, l.line_total, l.details, l.tax_rate, l.tax_amount, l.hsn, l.note).lastInsertRowid,
      );
      const comm = servedBy ? commissionOf(l, subtotal ? (discount * l.line_total) / subtotal : 0) : 0;
      if (l.nc_reason || comm)
        db.prepare('UPDATE order_items SET menu_price = ?, nc_reason = ?, commission = ? WHERE id = ?').run(l.menu_price, l.nc_reason, comm, li);
    }
    if (roundOff) db.prepare('UPDATE orders SET round_off = ? WHERE id = ?').run(roundOff, id);
    if (toCashier) db.prepare('UPDATE orders SET cashier_pending = 1 WHERE id = ?').run(id);
    if (frozen) db.prepare('UPDATE orders SET estimate_id = ?, accepted_by = ? WHERE id = ?').run(frozen.id, body.collected_by || null, id);
    db.prepare(
      `UPDATE orders SET pax = ?, served_by = ?, counter = ?, tip = ?, tip_method = ?, platform = ?, platform_order_no = ?, platform_commission = ?,
        platform_discount = ?, discount_auto = ? WHERE id = ?`,
    ).run(
      pax ?? tab?.pax ?? null,
      servedBy ?? tab?.served_by ?? null,
      requestContext().counter,
      tip?.amount || 0,
      tip?.method || null,
      platform?.name || null,
      platformNo,
      platform ? round2((total * platform.pct) / 100) : 0,
      platform ? Math.max(0, round2(body.platform_discount)) : 0,
      autoApplied ? 1 : 0,
      id,
    );
    if (tip?.method === 'cash') drawerIn(orderOutlet, tip.amount, `Tip on bill #${id}`, body.taken_by);
    if (status === 'fulfilled') issueInvoice(id);
    // Kitchen items print a KOT per counter; a table's were printed round by round.
    if (tab) db.prepare('UPDATE orders SET tab_id = ?, table_label = ? WHERE id = ?').run(tab.id, tab.label, id);
    else if (type === 'sale') makeKots({ outlet: orderOutlet, lines, orderId: id, takenBy: body.taken_by });
    // Walk-in sales come off the shelf (bundles by their components); future orders are baked to order.
    if (type === 'sale')
      for (const c of componentLines(lines))
        moveStock(c.product_id, -c.qty, kind === 'comp' ? 'complimentary' : 'sale', { orderId: id, by: body.taken_by, outlet: orderOutlet });
    const pay = db.prepare('INSERT INTO payments (order_id, amount, method, taken_by) VALUES (?,?,?,?)');
    for (const p of payments) pay.run(id, p.amount, p.method, body.collected_by || body.taken_by || null);
    spendStoredValue(payments, id, body.customer_id, body.collected_by || body.taken_by, orderOutlet);
    if (pointsUsed) db.prepare('UPDATE customers SET loyalty_points = loyalty_points - ? WHERE id = ?').run(pointsUsed, body.customer_id);
    if (status === 'fulfilled') awardPoints(id);
    settleIfPaid(id, body.taken_by);
    if (type === 'sale') consumeRecipes(lines, { orderId: id, outlet: orderOutlet, by: body.taken_by });
    if (type === 'order' && status === 'open') notify(id, 'confirmed');
    return id;
  });
}
export const orderListSql = `SELECT o.*, c.name AS customer_name, c.phone AS customer_phone,
    (SELECT GROUP_CONCAT(CASE WHEN qty = CAST(qty AS INTEGER) THEN CAST(qty AS INTEGER) ELSE qty END || '× ' || name, ', ') FROM order_items WHERE order_id = o.id) AS summary,
    (SELECT COUNT(*) FROM order_items WHERE order_id = o.id AND details LIKE '%"kind":"cake"%') AS custom_count
  FROM orders o LEFT JOIN customers c ON c.id = o.customer_id`;
export const getOrders = req => {
  const where = [],
    args = [];
  const { status, type, from, to, date_field, q, open } = req.query;
  const field = date_field === 'pickup' ? 'o.pickup_date' : 'date(o.created_at)';
  if (status) {
    where.push('o.status = ?');
    args.push(status);
  }
  if (type) {
    where.push('o.type = ?');
    args.push(type);
  }
  if (from) {
    where.push(`${field} >= ?`);
    args.push(from);
  }
  if (to) {
    where.push(`${field} <= ?`);
    args.push(to);
  }
  if (open === '1') where.push("o.status IN ('open','ready')");
  if (req.query.due === '1') where.push("o.bill_kind = 'due' AND o.status != 'cancelled' AND o.total - o.paid > 0.009");
  if (q) {
    where.push("(c.name LIKE ? OR COALESCE(c.phone,'') LIKE ? OR CAST(o.id AS TEXT) = ? OR COALESCE(o.notes,'') LIKE ? OR COALESCE(o.invoice_no,'') LIKE ?)");
    args.push(`%${q}%`, `%${q}%`, q.replace(/\D/g, ''), `%${q}%`, `%${q}`);
  }
  return db
    .prepare(
      `${orderListSql} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY COALESCE(o.pickup_date, date(o.created_at)) DESC, o.pickup_window, o.id DESC LIMIT 500`,
    )
    .all(...args);
};
export const getMyBusiness = req => {
  const day = today(),
    month = `${day.slice(0, 7)}-01`;
  const r = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN date(o.created_at) = ? THEN o.total END), 0) AS day_total,
      COUNT(CASE WHEN date(o.created_at) = ? AND o.return_of IS NULL THEN 1 END) AS day_bills,
      COALESCE(SUM(o.total), 0) AS month_total, COUNT(CASE WHEN o.return_of IS NULL THEN 1 END) AS month_bills
    FROM orders o LEFT JOIN orders src ON src.id = o.return_of
    WHERE o.status NOT IN ('cancelled','quote') AND COALESCE(o.bill_kind, 'normal') != 'comp' AND date(o.created_at) BETWEEN ? AND ?
      AND COALESCE(src.order_taken_by, src.taken_by, o.order_taken_by, o.taken_by) = ?`,
    )
    .get(day, day, month, day, req.user.name);
  return { day: { total: round2(r.day_total), bills: r.day_bills }, month: { total: round2(r.month_total), bills: r.month_bills } };
};
export const getToday = req => {
  const date = isDate(req.query.date) ? req.query.date : today();
  const orders = db
    .prepare(
      `${orderListSql} WHERE o.pickup_date = ? AND o.type != 'sale' AND o.status NOT IN ('cancelled','quote') AND o.outlet_id = ?
    ORDER BY COALESCE(o.pickup_window, '99'), o.id`,
    )
    .all(date, requestContext().outletId);
  const sales = db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total FROM orders
    WHERE type = 'sale' AND status != 'cancelled' AND date(created_at) = ? AND outlet_id = ?`,
    )
    .get(date, requestContext().outletId);
  const taken = db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total FROM orders
    WHERE type != 'sale' AND status NOT IN ('cancelled','quote') AND date(created_at) = ? AND outlet_id = ?`,
    )
    .get(date, requestContext().outletId);
  // Cake orders booked here and waiting for the cashier to collect the advance before they go to the kitchen.
  // Also bills and orders a biller sent to the cashier (R2): only this shop's (R3), until paid (a sale) or confirmed (an order).
  const awaiting = db
    .prepare(
      `${orderListSql} WHERE o.outlet_id = ? AND o.status != 'cancelled' AND ((o.status = 'quote' AND o.stage IS NOT NULL)
      OR (o.cashier_pending = 1 AND o.total - o.paid > 0.009 AND (o.stage IS NULL OR o.cake_settled_at IS NOT NULL)))
    ORDER BY o.id DESC LIMIT 50`,
    )
    .all(requestContext().outletId);
  const estimates = db
    .prepare("SELECT * FROM estimates WHERE outlet_id = ? AND status = 'open' ORDER BY id DESC LIMIT 100")
    .all(requestContext().outletId)
    .map(estimateView);
  // R27: prepared by the kitchen, waiting for the biller's settlement.
  const cakes_ready = db
    .prepare(
      `${orderListSql} WHERE o.outlet_id = ? AND o.stage IS NOT NULL AND o.status = 'ready' AND o.cake_settled_at IS NULL ORDER BY o.pickup_date, o.pickup_window, o.id`,
    )
    .all(requestContext().outletId)
    .filter(o => o.custom_count);
  const refunds_due = collects(req)
    ? db.prepare(`${orderListSql} WHERE o.outlet_id = ? AND o.refund_due > 0.009 ORDER BY o.id DESC LIMIT 50`).all(requestContext().outletId)
    : [];
  // The cashier's own record of the day, so a wrong payment mode can be found and corrected (R36).
  const payments_today = collects(req)
    ? db
        .prepare(
          `SELECT p.id, p.order_id, p.amount, p.method, p.created_at, p.taken_by, p.note, o.invoice_no, o.type, COALESCE(c.name, o.bill_name) AS customer
    FROM payments p JOIN orders o ON o.id = p.order_id LEFT JOIN customers c ON c.id = o.customer_id
    WHERE o.outlet_id = ? AND date(p.created_at) = ? AND p.finance_settled = 0 ORDER BY p.id DESC LIMIT 100`,
        )
        .all(requestContext().outletId, date)
    : [];
  return { date, orders, sales, taken, awaiting, estimates, cakes_ready, refunds_due, payments_today };
};
export const getOrdersById = req => ({
  ...loadOrder(req.params.id),
  whatsapp: db.prepare('SELECT id, event, status, error, created_at, sent_at FROM whatsapp_messages WHERE order_id = ? ORDER BY id').all(req.params.id),
});
export const postOrders = req => {
  const body = req.body || {},
    returned = Number(body.replaces_estimate) || null;
  if (returned) {
    need((body.type || 'sale') === 'sale', 'A returned estimate goes out again as a walk-in bill');
    need(
      db
        .prepare("SELECT 1 FROM estimates e JOIN held_carts h ON h.from_estimate_id = e.id AND h.deleted_at IS NULL WHERE e.id = ? AND e.status = 'returned'")
        .get(returned),
      'This returned estimate was already sent again or deleted',
    );
  }
  // R3: from a biller who takes no money, a walk-in bill is an estimate for the cashier.
  if (body.to_cashier && (body.type || 'sale') === 'sale') return saveEstimate(body, returned);
  return loadOrder(
    tx(() => {
      const id = createOrder(body);
      if (returned) closeEstimate(returned, 'converted', { orderId: id, by: body.taken_by }); // R38: a biller who also collects sent it out directly
      return id;
    }),
  );
};
// What open estimates hold back from sale at this shop (R3).
export function withReserved(rows) {
  const held = new Map();
  for (const e of db.prepare("SELECT stock FROM estimates WHERE status = 'open' AND outlet_id = ?").all(requestContext().outletId))
    for (const c of JSON.parse(e.stock)) held.set(c.product_id, (held.get(c.product_id) || 0) + c.qty);
  return rows.map(p => (held.has(p.id) ? { ...p, stock: round2(p.stock - held.get(p.id)) } : p));
}
// 26-27/GN/10/0001: financial year (April–March) / outlet short code / month / running number, from 0001 each month per outlet.
// A bill gets its number when it is completed: a walk-in sale at once, an order when it is handed over or delivered.
export const branchCode = outletId =>
  String(outletById(outletId)?.code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '') || `O${outletId}`;
export function issueInvoice(id) {
  const o = db.prepare('SELECT id, outlet_id, invoice_no FROM orders WHERE id = ?').get(id);
  if (!o || o.invoice_no) return;
  const d = today(),
    y = Number(d.slice(0, 4)),
    m = Number(d.slice(5, 7));
  const fy = m >= 4 ? y : y - 1;
  const yy = n => String(n % 100).padStart(2, '0');
  const month = d.slice(0, 7);
  const seq = db.prepare('SELECT COALESCE(MAX(invoice_seq), 0) + 1 AS n FROM orders WHERE outlet_id = ? AND invoice_month = ?').get(o.outlet_id, month).n;
  const no = `${yy(fy)}-${yy(fy + 1)}/${branchCode(o.outlet_id)}/${String(m).padStart(2, '0')}/${String(seq).padStart(4, '0')}`;
  db.prepare('UPDATE orders SET invoice_no = ?, invoice_month = ?, invoice_seq = ? WHERE id = ?').run(no, month, seq, id);
}

// The requests for each of these lists (registered in a loop in routes.js).
export const datedListHandlers = table => ({
  list: () => db.prepare(`SELECT * FROM ${table} ORDER BY start_date`).all(),
  add: req => {
    const r = db.prepare(`INSERT INTO ${table} (name, start_date, end_date) VALUES (?, ?, ?)`).run(...rangeValues(req.body));
    return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(r.lastInsertRowid);
  },
  change: req => {
    db.prepare(`UPDATE ${table} SET name = ?, start_date = ?, end_date = ? WHERE id = ?`).run(...rangeValues(req.body), req.params.id);
    return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(req.params.id);
  },
  remove: req => {
    db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(req.params.id);
    return { ok: true };
  },
});

// What the rights check (staff) needs to know about a bill.
export const orderForRights = id => db.prepare('SELECT type, cashier_pending, paid, bill_prints FROM orders WHERE id = ?').get(id);
