// Online shop: the business rules. See README.md.
import { modules } from '../../app-parts.js';
import { db, getSettings, tx, uploadsDir } from '../../db.js';
import { IMAGE_TYPES, cakeConfig } from '../cakes/service.js';
import { closedReason, createOrder, loadOrder, orderRules } from '../orders/service.js';
import { baseUrl } from '../payments/service.js';
import { rateLimit } from '../staff/sign-in.js';
import { addDaysStr, isDate, today } from '../../lib/dates.js';
import { HttpError, need, tooBig } from '../../lib/http.js';
import { round2 } from '../../lib/money.js';
import { cleanText, phoneDigits } from '../../lib/text.js';
import { productRows } from '../products/service.js';
import { notify, waOn } from '../whatsapp/service.js';
import { shopOutlets } from './data.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const shopOn = () => getSettings().online_enabled === '1' && modules.on('online_shop');
export const deliveryZones = () =>
  String(getSettings().delivery_charges || '')
    .split('\n')
    .map(l => l.split('|'))
    .filter(([l]) => l?.trim())
    .map(([label, amt]) => ({ label: label.trim(), amount: Math.max(0, Number(amt) || 0) }));
export const windowsList = () =>
  String(getSettings().pickup_windows || '')
    .split('\n')
    .map(x => x.trim())
    .filter(Boolean);
export const getShopInfo = () => {
  const s = getSettings();
  const closed = [];
  for (let i = 0; i < 90; i++) {
    const d = addDaysStr(today(), i);
    if (closedReason(d)) closed.push(d);
  }
  return {
    bakery_name: s.bakery_name,
    phone: s.phone,
    address: s.address,
    currency: s.currency,
    tax_rate: Number(s.tax_rate) || 0,
    tax_inclusive: s.prices_include_tax === '1',
    open: shopOn(),
    message: s.online_message,
    payment: s.online_payment,
    deposit_pct: Number(s.deposit_required_pct) || 0,
    delivery: s.online_delivery === '1' ? deliveryZones() : [],
    windows: windowsList(),
    closed,
    cutoff: s.next_day_cutoff,
    upi: !!s.upi_id,
    whatsapp: waOn(),
    outlets: shopOutlets().map(o => ({ id: o.id, name: o.name, address: o.address, phone: o.phone })),
  };
};
export const shopOutlet = id => {
  const list = shopOutlets();
  return list.find(o => o.id === Number(id)) || list[0] || { id: 1 };
};
export const getShopCatalog = req => {
  const seasons = db.prepare('SELECT s.start_date, s.end_date FROM seasons s JOIN product_seasons ps ON ps.season_id = s.id WHERE ps.product_id = ?');
  const products = productRows(
    "WHERE p.active = 1 AND p.kind <> 'sized' AND p.online_enabled = 1 AND p.wholesale_only = 0 AND COALESCE(op.active, 1) = 1",
    [],
    { outlet: shopOutlet(req.query.outlet).id, forSale: true },
  ).map(p => ({
    id: p.id,
    name: p.name,
    category: p.category,
    price: p.price,
    kind: p.kind,
    lead_days: p.lead_days,
    gst_rate: p.gst_rate,
    seasons: seasons.all(p.id),
    bundle: p.bundle
      ? {
          price_mode: p.bundle.price_mode,
          upcharge: p.bundle.upcharge,
          groups: p.bundle.groups.map(g => ({
            id: g.id,
            name: g.name,
            min_qty: g.min_qty,
            max_qty: g.max_qty,
            max_distinct: g.max_distinct,
            min_each: g.min_each,
            items: g.items.filter(i => i.active).map(i => ({ product_id: i.product_id, name: i.name, price: i.price })),
          })),
        }
      : undefined,
  }));
  return { products, cake: cakeConfig() };
};
export const postShopCheck = req => {
  rateLimit(req, 'shop-check', 120, 600_000);
  const items = (Array.isArray(req.body.items) ? req.body.items : []).slice(0, 30);
  return orderRules({ type: 'order', pickup_date: req.body.pickup_date, items });
};
export const postShopUpload = req => {
  rateLimit(req, 'shop-upload', 15, 3_600_000);
  need(shopOn(), 'Online ordering is closed right now');
  const m = /^data:(image\/(jpeg|png|webp));base64,(.+)$/.exec(String(req.body.data_url || ''));
  need(m, 'Upload a JPEG, PNG or WebP photo');
  const buf = Buffer.from(m[3], 'base64');
  tooBig(buf, 'shop_photo', 'A photo');
  const file = `${randomUUID()}.${IMAGE_TYPES[m[1]]}`;
  writeFileSync(join(uploadsDir, file), buf);
  return { url: `/uploads/${file}` };
};
export const postShopOrder = req => {
  rateLimit(req, 'shop-order', 6, 3_600_000);
  const s = getSettings();
  need(shopOn(), 'Online ordering is closed right now');
  const b = req.body || {};
  need(!b.website, 'Order not accepted'); // honeypot field real customers never see
  const pickupOutlet = shopOutlet(b.outlet_id);
  const name = cleanText(b.name, 60),
    phone = phoneDigits(b.phone),
    email = cleanText(b.email, 120);
  need(name.length >= 2, 'Please enter your name');
  need(/^\d{10}$/.test(phone), 'Please enter a 10-digit mobile number');
  need(!email || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email), 'That email address looks wrong');
  need(isDate(b.pickup_date), 'Choose a date');
  const windowsOk = windowsList();
  const pickupWindow = b.pickup_window && windowsOk.includes(b.pickup_window) ? b.pickup_window : null;
  need(!windowsOk.length || pickupWindow, 'Choose a time');
  let fulfillment = 'pickup',
    address = null,
    charge = 0;
  if (b.fulfillment === 'delivery') {
    need(s.online_delivery === '1', 'Delivery isn’t available online');
    const zone = deliveryZones().find(z => z.label === b.delivery_zone);
    need(zone, 'Choose a delivery area');
    address = cleanText(b.delivery_address, 200);
    need(address.length >= 8, 'Please enter the full delivery address');
    fulfillment = 'delivery';
    charge = zone.amount;
  }
  // Only what the shop shows can be bought; prices come from the server, never the browser.
  const raw = Array.isArray(b.items) ? b.items : [];
  need(raw.length && raw.length <= 30, 'Your basket is empty');
  const items = raw.map(it => {
    const qty = Math.round(Number(it.qty));
    need(qty >= 1 && qty <= 200, 'Check the quantities');
    if (it.details?.kind === 'cake') {
      const d = it.details;
      need(Array.isArray(d.tiers) && d.tiers.length >= 1 && d.tiers.length <= 5, 'Check the cake');
      return {
        product_id: null,
        name: cleanText(it.name, 80) || 'Custom cake',
        qty,
        unit_price: 0,
        details: {
          kind: 'cake',
          version: 2,
          template_id: Number(d.template_id),
          template: cleanText(d.template, 60),
          tiers: d.tiers,
          decorations: Array.isArray(d.decorations) ? d.decorations : [],
          inscription: cleanText(d.inscription, 80),
          inscription_color: cleanText(d.inscription_color, 30),
          notes: cleanText(d.notes, 400),
          photos: (Array.isArray(d.photos) ? d.photos : []).filter(u => /^\/uploads\/[\w-]+\.(jpg|png|webp)$/.test(u)).slice(0, 4),
          design_charge: 0,
          servings: Number(d.servings) || null,
        },
      };
    }
    const p = productRows(
      "WHERE p.id = ? AND p.active = 1 AND p.kind <> 'sized' AND p.online_enabled = 1 AND p.wholesale_only = 0 AND COALESCE(op.active, 1) = 1",
      [Number(it.product_id)],
      { outlet: pickupOutlet.id, forSale: true },
    )[0];
    need(p, 'Something in your basket is no longer available — please remove it');
    if (p.kind === 'bundle') {
      need(it.details?.kind === 'bundle', `Choose what goes in the ${p.name}`);
      return {
        product_id: p.id,
        name: p.name,
        qty,
        unit_price: 0,
        details: { kind: 'bundle', groups: it.details.groups, notes: cleanText(it.details.notes, 200) },
      };
    }
    return { product_id: p.id, name: p.name, qty, unit_price: p.price };
  });
  const rules = orderRules({ type: 'order', pickup_date: b.pickup_date, items });
  if (rules.violations.length) throw new HttpError(409, rules.violations[0], { code: 'RULES', violations: rules.violations, earliest: rules.earliest });

  return tx(() => {
    let cust = db
      .prepare("SELECT * FROM customers WHERE type = 'retail' AND replace(replace(replace(COALESCE(phone,''),' ',''),'-',''),'+91','') = ? ORDER BY id LIMIT 1")
      .get(phone);
    if (!cust) {
      const id = Number(
        db.prepare("INSERT INTO customers (name, phone, email, notes) VALUES (?, ?, ?, 'Signed up through the online shop')").run(name, phone, email || null)
          .lastInsertRowid,
      );
      cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    } else if (email && !cust.email) db.prepare('UPDATE customers SET email = ? WHERE id = ?').run(email, cust.id);
    if (b.whatsapp) db.prepare('UPDATE customers SET whatsapp_opt_in = 1 WHERE id = ?').run(cust.id);
    const mode = s.online_payment;
    const id = createOrder(
      {
        type: 'order',
        customer_id: cust.id,
        items,
        fulfillment,
        pickup_date: b.pickup_date,
        pickup_window: pickupWindow,
        outlet_id: pickupOutlet.id,
        delivery_address: address,
        delivery_charge: charge,
        as_quote: mode !== 'none',
        taken_by: 'Online shop',
        notes: [`🌐 Online order — ${name}, ${phone}`, cleanText(b.notes, 300)].filter(Boolean).join(' · '),
      },
      { internal: true, confirmUnpaid: mode === 'none' },
    );
    const token = randomBytes(12).toString('base64url');
    db.prepare("UPDATE orders SET public_token = ?, channel = 'shop' WHERE id = ?").run(token, id);
    const o = loadOrder(id);
    let pay = null;
    if (mode !== 'none') {
      const pct = Number(s.deposit_required_pct) || 0;
      const due = mode === 'full' || !pct ? o.total : Math.max(1, Math.ceil((o.total * pct) / 100));
      const prToken = randomBytes(12).toString('base64url');
      const prId = db
        .prepare("INSERT INTO payment_requests (order_id, token, amount, created_by) VALUES (?, ?, ?, 'Online shop')")
        .run(id, prToken, round2(Math.min(due, o.total))).lastInsertRowid;
      pay = { amount: round2(Math.min(due, o.total)), url: `/pay/${prToken}` };
      notify(id, 'payment_link', { ref: `pr${prId}`, amount: pay.amount, url: `${baseUrl(req)}${pay.url}` });
    }
    return { order: id, token, total: o.total, pay, status: o.status };
  });
};
export const SHOP_STATUS = {
  quote: 'Awaiting payment',
  open: 'Confirmed — being made',
  ready: 'Ready for you',
  fulfilled: 'Collected',
  cancelled: 'Cancelled',
};
export const getShopOrderByToken = req => {
  rateLimit(req, 'shop-track', 120, 600_000);
  const row = db.prepare('SELECT id FROM orders WHERE public_token = ?').get(String(req.params.token));
  if (!row) throw new HttpError(404, 'We couldn’t find that order');
  const o = loadOrder(row.id);
  const pr = o.payment_requests.find(p => p.status === 'pending');
  return {
    id: o.id,
    status: o.status,
    status_label: SHOP_STATUS[o.status],
    fulfillment: o.fulfillment,
    pickup_date: o.pickup_date,
    pickup_window: o.pickup_window,
    delivery_address: o.delivery_address,
    items: o.items.map(i => ({ name: i.name, qty: i.qty, line_total: i.line_total, inscription: i.details?.inscription || null })),
    subtotal: o.subtotal,
    discount: o.discount,
    tax: o.tax,
    tax_inclusive: !!o.tax_inclusive,
    delivery_charge: o.delivery_charge,
    total: o.total,
    paid: o.paid,
    balance: round2(o.total - o.paid),
    pay: pr ? { amount: pr.amount, url: `/pay/${pr.token}` } : null,
    created_at: o.created_at,
  };
};
