// The till's X/Z report keeps cake-order advances out of sales. Synthetic SQLite file only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = mkdtempSync(join(tmpdir(), 'cg-till-'));
process.env.DB_PATH = join(folder, 'till.sqlite');
const { app } = await import('../server/index.js');
const { db } = await import('../server/db.js');
(await import('../scripts/sample-bakery.mjs')).loadSampleBakery();
const round = v => Math.round(v * 100) / 100;

test('Z report shows advances apart from sales and still counts their cash in the drawer', { timeout: 30000 }, async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    let cookie = '';
    const call = async (method, path, body) => {
      const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
      const data = await r.json(); assert.ok(r.ok, JSON.stringify(data)); return data;
    };
    db.prepare("UPDATE users SET roles = 'admin,wholesale' WHERE name = 'Owner'").run();   // R82: only the admin alone is kept from recording
    await call('POST', '/api/auth/pin', { pin: '1234' });
    await call('POST', '/api/day/start', { opening_float: 500 });
    const drawer = (await call('GET', '/api/drawer')).open;
    const order = (type, fulfilled) => Number(db.prepare(`INSERT INTO orders (type, status, total, paid, fulfilled_at) VALUES (?, ?, 1000, 0, ${fulfilled ? "datetime('now','localtime')" : 'NULL'})`).run(type, fulfilled ? 'fulfilled' : 'open').lastInsertRowid);
    const pay = (orderId, amount, method = 'cash', earlier = false) => db.prepare(`INSERT INTO payments (order_id, amount, method, drawer_session_id, created_at) VALUES (?, ?, ?, ?, datetime('now','localtime'${earlier ? ",'-1 minute'" : ''}))`).run(orderId, amount, method, drawer.id);
    pay(order('sale', true), 200);            // counter sale
    pay(order('order', false), 300);          // advance on a cake still to be picked up
    pay(order('order', false), 150, 'upi');   // advance paid by UPI
    pay(order('order', true), 400, 'cash', true); // advance on a cake handed over later in the shift
    const z = await call('GET', `/api/drawer/sessions/${drawer.id}`);
    assert.equal(z.cash.sales, 200);
    assert.equal(z.cash.advances, 700);
    assert.equal(z.cash.expected, 500 + 200 + 700);
    assert.equal(z.advances.received, 850);
    assert.equal(z.advances.adjusted, 400);
    // A held bill comes back once, then leaves the list so a second till cannot finish it too.
    const cart = { mode: 'sale', lines: [{ key: 1, product_id: 1, name: 'Synthetic bun', qty: 2, unit_price: 40 }], customer: null };
    const held = await call('POST', '/api/held-carts', { label: '  Blue shirt ', cart, total: 80 });
    assert.equal(held.label, 'Blue shirt');
    assert.deepEqual((await call('GET', '/api/held-carts')).map(x => [x.label, x.items, x.total]), [['Blue shirt', 1, 80]]);
    assert.deepEqual((await call('POST', `/api/held-carts/${held.id}/resume`)).cart, cart);
    assert.equal((await call('GET', '/api/held-carts')).length, 0);
    const again = await fetch(`${base}/api/held-carts/${held.id}/resume`, { method: 'POST', headers: { cookie } });
    assert.equal(again.status, 404);
    // Cake settlement: only the weight and new add-ons change; the booked rate, design and payments stay.
    const flav = Number(db.prepare("INSERT INTO cake_flavours (name, price, eggless_price) VALUES ('Synthetic truffle', 1000, 1200)").run().lastInsertRowid);
    const fondant = Number(db.prepare("INSERT INTO cake_addons (name, charge, price, unit, gst_rate) VALUES ('Synthetic fondant', 'per_unit', 400, 'kg', 5)").run().lastInsertRowid);
    const topper = Number(db.prepare("INSERT INTO cake_addons (name, charge, price, unit, gst_rate) VALUES ('Synthetic topper', 'fixed', 150, 'pcs', 5)").run().lastInsertRowid);
    db.prepare('UPDATE cake_flavours SET price = 1000 WHERE id = ?').run(flav);
    await call('POST', '/api/auth/pin', { pin: '1111' });   // Ravi, a biller: the owner doesn't bill
    const me = db.prepare("SELECT id FROM users WHERE name = 'Ravi'").get().id;
    const when = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    const booked = await call('POST', '/api/cake-orders', { guest_name: 'Synthetic guest', guest_phone: '9000000002', date: when, time: '17:00', order_taken_by: me,
      flavours: [{ flavour_id: flav, qty: 2, uom: 'kg' }], cake_type: 'Regular', message: 'Synthetic message', addons: [{ addon_id: fondant }], advance: 1000, pay_method: 'cash' });
    // Booking takes no money: the order waits for the cashier and is not in the kitchen yet.
    assert.equal(booked.status, 'quote');
    assert.equal(booked.paid, 0);
    // R18: the kitchen's deadline is 1 hour before delivery, and a typed one is ignored.
    assert.equal(db.prepare('SELECT kitchen_by FROM orders WHERE id = ?').get(booked.id).kitchen_by, `${when} 16:00`);
    const late = await call('POST', '/api/cake-orders', { guest_name: 'Synthetic guest', guest_phone: '9000000002', date: when, time: '00:30', order_taken_by: me,
      kitchen_date: when, kitchen_time: '00:30', flavours: [{ flavour_id: flav, qty: 1, uom: 'kg', eggless: true }, { flavour_id: flav, qty: 0.5, uom: 'kg' }], cake_type: 'Regular', advance: 500 });
    // R17a, R17b: two rows of one flavour, one eggless at its own rate: 1 kg × 1,200 + 0.5 kg × 1,000.
    const lateCake = late.items.find(i => i.details?.kind === 'cake');
    assert.equal(lateCake.unit_price, 1700);
    assert.deepEqual(lateCake.details.flavours.map(f => [f.name, f.price, f.eggless]), [['Synthetic truffle · Eggless', 1200, true], ['Synthetic truffle', 1000, false]]);
    assert.equal(lateCake.details.cake_type, 'Egg + eggless');
    const plain = Number(db.prepare("INSERT INTO cake_flavours (name, price) VALUES ('Synthetic sponge', 800)").run().lastInsertRowid);
    const noEggless = await fetch(`${base}/api/cake-orders`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ guest_name: 'Synthetic guest', guest_phone: '9000000002',
      date: when, time: '17:00', order_taken_by: me, flavours: [{ flavour_id: plain, qty: 1, uom: 'kg', eggless: true }], cake_type: 'Regular', advance: 500 }) });
    assert.equal(noEggless.status, 400);
    assert.match((await noEggless.json()).error, /isn't made eggless/);
    const dayBefore = new Date(Date.parse(when) - 86400000).toISOString().slice(0, 10);
    assert.equal(db.prepare('SELECT kitchen_by FROM orders WHERE id = ?').get(late.id).kitchen_by, `${dayBefore} 23:30`);
    assert.equal(booked.advance_due, 1000);
    const inKitchen = id => !!db.prepare("SELECT 1 FROM orders WHERE id = ? AND stage IN ('punched','inprocess') AND status = 'open'").get(id);   // the kitchen board's rule
    assert.ok(!inKitchen(booked.id));
    assert.ok((await call('GET', '/api/today')).awaiting.some(a => a.id === booked.id));
    // R2: the biller can't take the advance; the cashier (Kavya) does.
    const byBiller = await fetch(`${base}/api/orders/${booked.id}/payments`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ payments: [{ method: 'cash', amount: 600 }] }) });
    assert.equal(byBiller.status, 403);
    await call('POST', '/api/auth/pin', { pin: '5555' });
    const part = await call('POST', `/api/orders/${booked.id}/payments`, { payments: [{ method: 'upi', amount: 600 }] });
    assert.equal(part.status, 'quote');   // 600 is over 25% but short of the agreed 1000
    const paidUp = await call('POST', `/api/orders/${booked.id}/payments`, { payments: [{ method: 'cash', amount: 400 }] });
    assert.equal(paidUp.status, 'open');
    assert.ok(inKitchen(booked.id));
    assert.ok(!(await call('GET', '/api/today')).awaiting.some(a => a.id === booked.id));
    await call('POST', '/api/auth/pin', { pin: '1111' });   // back to the biller for the pickup
    db.prepare('UPDATE cake_flavours SET price = 1500 WHERE id = ?').run(flav);   // a later price change must not reprice the booked cake
    db.prepare("UPDATE orders SET status = 'ready', ready_at = datetime('now','localtime') WHERE id = ?").run(booked.id);   // the kitchen has prepared it (R27)
    const settled = await call('POST', `/api/cake-orders/${booked.id}/settle`, { weights: [2.3], addons: [{ addon_id: topper, qty: 1 }] });
    const cakeLine = settled.items.find(i => i.details?.kind === 'cake');
    assert.equal(cakeLine.unit_price, 2300);
    assert.equal(cakeLine.details.weight, 2.3);
    assert.equal(cakeLine.details.booked_weight, 2);
    assert.equal(cakeLine.details.message, 'Synthetic message');
    assert.equal(settled.items.find(i => i.name === 'Synthetic fondant').qty, 2.3);
    assert.equal(settled.items.find(i => i.name === 'Synthetic topper').qty, 1);
    assert.equal(settled.paid, 1000);
    assert.equal(settled.pickup_window, '17:00');
    // A lighter cake than the advance covers: the difference waits for the cashier to pay it back (R24).
    const tooLight = await call('POST', `/api/cake-orders/${booked.id}/settle`, { weights: [0.5] });
    assert.ok(tooLight.refund_due > 0 && tooLight.paid === 1000);
    await call('POST', '/api/auth/pin', { pin: '5555' });
    const light = await call('POST', `/api/orders/${booked.id}/refund-out`, { method: 'cash' });
    assert.ok(light.paid <= light.total + 0.001 && light.paid < 1000 && !light.refund_due);
    await call('POST', '/api/auth/pin', { pin: '1111' });

    // R2, R3: a walk-in bill. The biller can't charge it; "Send to cashier" makes an estimate, and only this shop's cashier collects it.
    const prod = db.prepare("SELECT id, name, price FROM products WHERE active = 1 AND price > 0 AND kind = 'standard' LIMIT 1").get();
    const sale = { type: 'sale', items: [{ product_id: prod.id, name: prod.name, qty: 2, unit_price: prod.price }], taken_by: 'Ravi' };
    const charged = await fetch(`${base}/api/orders`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ ...sale, payments: [{ method: 'cash', amount: 2 * prod.price }] }) });
    assert.equal(charged.status, 403);
    const unpaid = await fetch(`${base}/api/orders`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(sale) });
    assert.equal(unpaid.status, 400);   // a walk-in bill is either paid or sent to the cashier
    const sent = await call('POST', '/api/orders', { ...sale, to_cashier: true });
    assert.equal(sent.is_estimate, true);
    assert.equal(sent.invoice_no, null);   // the invoice comes with the payment
    assert.ok((await call('GET', '/api/today')).estimates.some(a => a.id === sent.id));
    const shop = db.prepare('SELECT outlet_id FROM estimates WHERE id = ?').get(sent.id).outlet_id;
    db.prepare('UPDATE estimates SET outlet_id = ? WHERE id = ?').run(shop + 1000, sent.id);   // as if made at another shop
    await call('POST', '/api/auth/pin', { pin: '5555' });
    assert.ok(!(await call('GET', '/api/today')).estimates.some(a => a.id === sent.id));
    const otherShop = await fetch(`${base}/api/estimates/${sent.id}/convert`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ payments: [{ method: 'cash', amount: sent.total }] }) });
    assert.equal(otherShop.status, 400);
    db.prepare('UPDATE estimates SET outlet_id = ? WHERE id = ?').run(shop, sent.id);
    const collected = await call('POST', `/api/estimates/${sent.id}/convert`, { payments: [{ method: 'cash', amount: sent.total }] });
    assert.equal(collected.paid, sent.total);
    assert.ok(collected.invoice_no);
    assert.ok(!(await call('GET', '/api/today')).estimates.some(a => a.id === sent.id));

    // R2, R13, R23: an order placed by the biller waits for its deposit at the cashier; at pickup the balance goes to the cashier too.
    await call('POST', '/api/auth/pin', { pin: '1111' });
    const guest = db.prepare('SELECT id FROM customers LIMIT 1').get().id;
    const placed = await call('POST', '/api/orders', { ...sale, type: 'order', customer_id: guest, pickup_date: when, to_cashier: true });
    assert.equal(placed.status, 'quote');
    assert.ok((await call('GET', '/api/today')).awaiting.some(a => a.id === placed.id));
    await call('POST', '/api/auth/pin', { pin: '5555' });
    const deposit = await call('POST', `/api/orders/${placed.id}/payments`, { payments: [{ method: 'cash', amount: Math.ceil(placed.total / 2) }] });
    assert.equal(deposit.status, 'open');
    assert.ok(!(await call('GET', '/api/today')).awaiting.some(a => a.id === placed.id));
    await call('POST', '/api/auth/pin', { pin: '1111' });
    const left = round(placed.total - deposit.paid);
    const pickupPay = await fetch(`${base}/api/orders/${placed.id}/fulfill`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ payments: [{ method: 'cash', amount: left }] }) });
    assert.equal(pickupPay.status, 403);
    await call('POST', `/api/orders/${placed.id}/to-cashier`);
    await call('POST', '/api/auth/pin', { pin: '5555' });
    const balanceRow = (await call('GET', '/api/today')).awaiting.find(a => a.id === placed.id);
    assert.equal(round(balanceRow.total - balanceRow.paid), left);
    await call('POST', `/api/orders/${placed.id}/payments`, { payments: [{ method: 'upi', amount: left }] });
    await call('POST', '/api/auth/pin', { pin: '1111' });
    assert.equal((await call('POST', `/api/orders/${placed.id}/fulfill`, {})).status, 'fulfilled');

    // R8: a biller can't apply a discount code; a manager's PIN approves it once, and the bill says so. Nobody types a discount.
    db.prepare("INSERT INTO discount_codes (code, name, pct, kind, active) VALUES ('SYN10', 'Synthetic 10% off', 10, 'pct', 1)").run();
    const coded = { ...sale, to_cashier: true, discount_code: 'SYN10', no_auto_offer: true };
    const post = (body, pin) => fetch(`${base}/api/orders`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, ...(pin ? { 'x-manager-pin': pin } : {}) }, body: JSON.stringify(body) });
    const alone = await post(coded);
    assert.equal(alone.status, 403);
    assert.equal((await alone.json()).right, 'disc.code');
    assert.equal((await post(coded, '1111')).status, 403);   // not even with their own PIN
    const approved = await post(coded, '2222');               // Meera, a manager
    assert.equal(approved.status, 200);
    const withCode = await approved.json();
    assert.equal(withCode.discount_code, 'SYN10');
    assert.ok(withCode.discount > 0);
    assert.equal(withCode.override_by, 'Meera');
    assert.match(withCode.override_note, /SYN10 approved/);
    assert.equal((await post({ ...sale, to_cashier: true, discount: 10 })).status, 400);
    await call('POST', '/api/auth/pin', { pin: '5555' });
    assert.equal((await post(coded)).status, 403);            // a cashier doesn't give discounts either
    await call('POST', '/api/auth/pin', { pin: '2222' });
    const byManager = await call('POST', '/api/orders', { ...sale, discount_code: 'SYN10', no_auto_offer: true, taken_by: 'Meera', payments: [{ method: 'cash', amount: withCode.total }] });
    assert.equal(byManager.discount_code, 'SYN10');
  } finally {
    server.close(); db.close(); rmSync(folder, { recursive: true, force: true });
  }
});
