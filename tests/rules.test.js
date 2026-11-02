// One test per rule in docs/business-rules.md, against a synthetic SQLite file and the real API.
// A test marked `todo` names a gap in part 3 of that document: it shows up in the report but does not fail the build.
// When the gap is built, remove the `todo` so the rule stays protected.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = mkdtempSync(join(tmpdir(), 'cg-rules-'));
process.env.DB_PATH = join(folder, 'rules.sqlite');
const { app } = await import('../server/index.js');
const { db } = await import('../server/db.js');

const OWNER = '1234', MEERA = '2222', RAVI = '1111', KAVYA = '5555', NISHA = '6666';
const round = v => Math.round(v * 100) / 100;
const inDays = n => { const d = new Date(Date.now() + n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const when = inDays(3);

let server, base, flavour, plainFlavour, fondant, topper, atOrder, product, raviId;
const sessions = new Map();

// One signed-in person; each call returns { status, data } and never throws on a refusal.
async function as(pin) {
  if (sessions.has(pin)) return sessions.get(pin);
  const r = await fetch(`${base}/api/auth/pin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin }) });
  assert.ok(r.ok, `PIN ${pin} should sign in`);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, body, approverPin) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie, ...(approverPin ? { 'x-manager-pin': approverPin } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  const person = {
    call,
    ok: async (method, path, body, approverPin) => { const r2 = await call(method, path, body, approverPin); assert.ok(r2.status < 400, `${method} ${path}: ${r2.status} ${JSON.stringify(r2.data)}`); return r2.data; },
  };
  sessions.set(pin, person);
  return person;
}
const sale = (extra = {}) => ({ type: 'sale', items: [{ product_id: product.id, name: product.name, qty: 1, unit_price: product.price }], taken_by: 'Ravi', ...extra });
const cake = (extra = {}) => ({ guest_name: 'Asha Rao', guest_phone: '9000000002', date: when, time: '17:00', order_taken_by: raviId, flavours: [{ flavour_id: flavour, qty: 2, uom: 'kg' }],
  cake_type: 'Regular', message: 'Happy Birthday Asha', advance: 1000, ...extra });
const book = async (extra = {}) => (await as(RAVI)).ok('POST', '/api/cake-orders', cake(extra));
const collect = async (id, amount, method = 'cash') => (await as(KAVYA)).ok('POST', `/api/orders/${id}/payments`, { payments: [{ method, amount }] });
const confirmed = async (extra = {}) => { const o = await book(extra); await collect(o.id, o.advance_due); return o.id; };
const kitchenList = async () => (await as(NISHA)).ok('GET', '/api/cake-kitchen');
const waiting = async () => (await (await as(KAVYA)).ok('GET', '/api/today')).awaiting;
const drawerId = () => db.prepare('SELECT id FROM drawer_sessions ORDER BY id DESC LIMIT 1').get().id;
const zReport = async () => (await as(MEERA)).ok('GET', `/api/drawer/sessions/${drawerId()}`);
const stockOf = id => db.prepare('SELECT stock FROM products WHERE id = ?').get(id).stock;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await (await as(KAVYA)).ok('POST', '/api/day/start', { opening_float: 500 });
  flavour = Number(db.prepare("INSERT INTO cake_flavours (name, price, eggless_price) VALUES ('Test truffle', 1000, 1200)").run().lastInsertRowid);
  plainFlavour = Number(db.prepare("INSERT INTO cake_flavours (name, price) VALUES ('Test sponge', 800)").run().lastInsertRowid);
  fondant = Number(db.prepare("INSERT INTO cake_addons (name, charge, price, unit, gst_rate) VALUES ('Test fondant', 'per_unit', 400, 'kg', 5)").run().lastInsertRowid);
  topper = Number(db.prepare("INSERT INTO cake_addons (name, charge, price, unit, gst_rate) VALUES ('Test topper', 'fixed', 150, 'pcs', 5)").run().lastInsertRowid);
  atOrder = Number(db.prepare("INSERT INTO cake_addons (name, charge, price, unit, gst_rate) VALUES ('Test design', 'dynamic', 0, 'Nos', 5)").run().lastInsertRowid);
  product = db.prepare("SELECT id, name, price FROM products WHERE active = 1 AND price > 0 AND kind = 'standard' AND track_stock = 1 LIMIT 1").get();
  raviId = db.prepare("SELECT id FROM users WHERE name = 'Ravi'").get().id;
});
after(() => { server.close(); db.close(); rmSync(folder, { recursive: true, force: true }); });

// ---------- Who does what ----------
test('R1 one person can hold two roles and do both jobs', async () => {
  await (await as(OWNER)).ok('POST', '/api/staff', { name: 'Tara', roles: ['biller', 'cashier'], pin: '7777', active: 1 });
  const tara = await as('7777');
  const bill = await tara.ok('POST', '/api/orders', sale({ taken_by: 'Tara', to_cashier: true }));
  await tara.ok('POST', `/api/orders/${bill.id}/payments`, { payments: [{ method: 'cash', amount: bill.total }] });
  const paid = db.prepare('SELECT taken_by FROM payments WHERE order_id = ?').get(bill.id);
  assert.equal(paid.taken_by, 'Tara');
});
test('R1 each action is recorded under the role used', { todo: 'T18: payments and bills record the name, not the role' }, () => {
  assert.ok(db.prepare('PRAGMA table_info(payments)').all().some(c => c.name === 'role'));
});
test('Part 1: supervisor, finance, production and purchase manager are roles', { todo: 'T9' }, async () => {
  for (const roles of [['supervisor'], ['finance'], ['production_manager'], ['purchase_manager']]) {
    const r = await (await as(OWNER)).ok('POST', '/api/staff', { name: `Role ${roles[0]}`, roles, pin: String(8000 + roles[0].length), active: 1 });
    assert.deepEqual(db.prepare('SELECT roles FROM users WHERE id = ?').get(r.id).roles, roles[0]);
  }
});

// ---------- Billing ----------
test('R2 the biller cannot take money on a bill, an advance or a handover', async () => {
  const ravi = await as(RAVI);
  assert.equal((await ravi.call('POST', '/api/orders', sale({ payments: [{ method: 'cash', amount: product.price }] }))).status, 403);
  const order = await book();
  assert.equal((await ravi.call('POST', `/api/orders/${order.id}/payments`, { payments: [{ method: 'cash', amount: 500 }] })).status, 403);
  const id = await confirmed();
  assert.equal((await ravi.call('POST', `/api/orders/${id}/fulfill`, { payments: [{ method: 'cash', amount: 100 }] })).status, 403);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM payments WHERE order_id = ? AND taken_by = ?').get(order.id, 'Ravi').n, 0);
});
test('R3 a walk-in bill is issued when sent, and stays due until the cashier collects it all', async () => {
  const bill = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  assert.ok(bill.invoice_no, 'invoice number given when the biller finishes');
  assert.equal(bill.paid, 0);
  assert.ok((await waiting()).some(a => a.id === bill.id));
  await collect(bill.id, bill.total);
  assert.ok(!(await waiting()).some(a => a.id === bill.id));
});
test('R4 a held bill has no invoice, no payment and no stock change, and resumes on another till', async () => {
  const before = { stock: stockOf(product.id), orders: db.prepare('SELECT COUNT(*) AS n FROM orders').get().n, pays: db.prepare('SELECT COUNT(*) AS n FROM payments').get().n };
  const cart = { mode: 'sale', lines: [{ key: 1, product_id: product.id, name: product.name, qty: 2, unit_price: product.price }], customer: null };
  const held = await (await as(RAVI)).ok('POST', '/api/held-carts', { label: 'Blue shirt', cart, total: 2 * product.price });
  assert.equal(stockOf(product.id), before.stock);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders').get().n, before.orders);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM payments').get().n, before.pays);
  const other = await as(MEERA);
  assert.deepEqual((await other.ok('POST', `/api/held-carts/${held.id}/resume`)).cart, cart);
  assert.equal((await other.call('POST', `/api/held-carts/${held.id}/resume`)).status, 404);
});
test('R5 deleting a held bill needs a reason and is recorded', { todo: 'T5' }, async () => {
  const ravi = await as(RAVI);
  const cart = { mode: 'sale', lines: [{ key: 1, product_id: product.id, name: product.name, qty: 1, unit_price: product.price }] };
  const held = await ravi.ok('POST', '/api/held-carts', { label: 'No reason', cart, total: product.price });
  const refused = await ravi.call('DELETE', `/api/held-carts/${held.id}`);
  await ravi.call('POST', `/api/held-carts/${held.id}/resume`);
  assert.equal(refused.status, 400);
});
test('R6 day close is blocked while held bills are open', { todo: 'T5' }, async () => {
  const ravi = await as(RAVI);
  const cart = { mode: 'sale', lines: [{ key: 1, product_id: product.id, name: product.name, qty: 1, unit_price: product.price }] };
  const held = await ravi.ok('POST', '/api/held-carts', { label: 'Still here', cart, total: product.price });
  const close = await (await as(KAVYA)).call('POST', '/api/day/eod/prepare', {});
  await ravi.call('POST', `/api/held-carts/${held.id}/resume`);
  assert.match(close.data.error, /held/i);
});
test('R7 one KOT per kitchen section, each with only its own items', async () => {
  db.prepare("INSERT INTO kitchen_counters (name, categories, sort) VALUES ('Ice cream counter', ?, 1), ('Pizza oven', ?, 2)").run(JSON.stringify(['Test ice']), JSON.stringify(['Test pizza']));
  const add = db.prepare("INSERT INTO products (code, name, category, price, track_stock, stock, online_enabled, gst_rate) VALUES (?, ?, ?, ?, 0, 0, 0, 5)");
  const ice = Number(add.run(9001, 'Test scoop', 'Test ice', 80).lastInsertRowid), pizza = Number(add.run(9002, 'Test pizza slice', 'Test pizza', 250).lastInsertRowid);
  const bill = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true, items: [{ product_id: ice, name: 'Test scoop', qty: 1, unit_price: 80 }, { product_id: pizza, name: 'Test pizza slice', qty: 1, unit_price: 250 },
    { product_id: product.id, name: product.name, qty: 1, unit_price: product.price }] }));
  const kots = (await (await as(RAVI)).ok('GET', '/api/kots')).filter(k => k.order_id === bill.id);
  assert.deepEqual(kots.map(k => [k.counter_name, k.items.map(i => i.name)]).sort(), [['Ice cream counter', ['Test scoop']], ['Pizza oven', ['Test pizza slice']]]);
  await collect(bill.id, bill.total);
});
test('R8 only a manager approves a discount code, and nobody types a discount', async () => {
  db.prepare("INSERT INTO discount_codes (code, name, pct, kind, active) VALUES ('RULE10', 'Rule test', 10, 'pct', 1)").run();
  const coded = sale({ to_cashier: true, discount_code: 'RULE10', no_auto_offer: true });
  const ravi = await as(RAVI);
  assert.equal((await ravi.call('POST', '/api/orders', coded)).status, 403);
  assert.equal((await ravi.call('POST', '/api/orders', coded, RAVI)).status, 403);
  assert.equal((await (await as(KAVYA)).call('POST', '/api/orders', coded)).status, 403);
  const approved = await ravi.ok('POST', '/api/orders', coded, MEERA);
  assert.equal(approved.override_by, 'Meera');
  assert.match(approved.override_note, /RULE10 approved/);
  assert.equal((await ravi.call('POST', '/api/orders', sale({ to_cashier: true, discount: 10 }))).status, 400);
  await collect(approved.id, approved.total);
});
test('R8 the supervisor approves discount codes', { todo: 'T9' });

// ---------- Cake orders ----------
test('R10 a cake order needs a real name', { todo: 'T19' }, async () => {
  const ravi = await as(RAVI);
  assert.equal((await ravi.call('POST', '/api/cake-orders', cake({ guest_name: '' }))).status, 400);
  assert.equal((await ravi.call('POST', '/api/cake-orders', cake({ guest_name: 'Walk-in' }))).status, 400);
});
test('R10 a cake order needs a 10-digit mobile number', { todo: 'T19' }, async () => {
  const ravi = await as(RAVI);
  assert.equal((await ravi.call('POST', '/api/cake-orders', cake({ guest_phone: '12345' }))).status, 400);
  assert.equal((await ravi.call('POST', '/api/cake-orders', cake({ guest_phone: '' }))).status, 400);
});
test('R11 every cake order has its own number', async () => {
  const [a, b] = [await book(), await book()];
  assert.notEqual(a.id, b.id);
});
test('R12 saving a cake order records no money', async () => {
  const o = await book();
  assert.equal(o.status, 'quote');
  assert.equal(o.paid, 0);
  assert.equal(o.advance_due, 1000);
});
test('R13 the order is confirmed only once the advance asked for is paid', async () => {
  const o = await book();
  assert.equal((await collect(o.id, 600)).status, 'quote');   // over 25% but short of what was asked
  assert.equal((await collect(o.id, 400)).status, 'open');
});
test('R14 the kitchen never sees an unpaid cake', async () => {
  const o = await book();
  assert.ok(!(await kitchenList()).some(c => c.id === o.id));
  await collect(o.id, o.advance_due);
  assert.ok((await kitchenList()).some(c => c.id === o.id));
});
test('R14 a cake booked with no advance does not reach the kitchen', async () => {
  const o = await book({ advance: 0 });
  assert.equal(o.status, 'quote');
  assert.ok(!(await kitchenList()).some(c => c.id === o.id));
});
test('R15 the minimum advance is 25% even if the biller asks for less', async () => {
  const o = await book({ advance: 100 });
  const quarter = round(o.total * 0.25);
  assert.equal((await collect(o.id, round(quarter - 1))).status, 'quote');
  assert.equal((await collect(o.id, 1)).status, 'open');
});
test("R16 a manager's PIN confirms a cake without the advance, and it is recorded", async () => {
  const o = await book();
  const ravi = await as(RAVI);
  assert.ok((await ravi.call('PATCH', `/api/orders/${o.id}`, { status: 'open', taken_by: 'Ravi' })).status >= 400);
  const done = await ravi.ok('PATCH', `/api/orders/${o.id}`, { status: 'open', override_pin: MEERA, taken_by: 'Ravi' });
  assert.equal(done.status, 'open');
  assert.match(done.override_note, /deposit below/i);
});
test('R16 the supervisor confirms a cake without the advance', { todo: 'T9' });
test('R17 flavour per kg, plus fixed, per-kg and priced-at-order add-ons', async () => {
  const o = await book({ addons: [{ addon_id: fondant }, { addon_id: topper }, { addon_id: atOrder, price: 300 }] });
  const by = name => o.items.find(i => i.name === name);
  assert.equal(o.items.find(i => i.details?.kind === 'cake').unit_price, 2000);
  assert.equal(by('Test fondant').line_total, 800);
  assert.equal(by('Test topper').line_total, 150);
  assert.equal(by('Test design').line_total, 300);
  assert.equal((await (await as(RAVI)).call('POST', '/api/cake-orders', cake({ addons: [{ addon_id: atOrder }] }))).status, 400);
});
test('R17a each flavour has its own eggless rate, and one with none is refused', async () => {
  const o = await book({ flavours: [{ flavour_id: flavour, qty: 1, uom: 'kg', eggless: true }] });
  assert.equal(o.items.find(i => i.details?.kind === 'cake').unit_price, 1200);
  const refused = await (await as(RAVI)).call('POST', '/api/cake-orders', cake({ flavours: [{ flavour_id: plainFlavour, qty: 1, uom: 'kg', eggless: true }] }));
  assert.equal(refused.status, 400);
});
test('R17b one cake can have several flavours, each with its own weight', async () => {
  const o = await book({ flavours: [{ flavour_id: flavour, qty: 1, uom: 'kg' }, { flavour_id: plainFlavour, qty: 0.5, uom: 'kg' }] });
  const line = o.items.find(i => i.details?.kind === 'cake');
  assert.equal(line.unit_price, 1400);
  assert.equal(line.details.weight, 1.5);
});
test('R18 the kitchen deadline is 1 hour before delivery, and a typed one is ignored', async () => {
  const deadline = id => db.prepare('SELECT kitchen_by FROM orders WHERE id = ?').get(id).kitchen_by;
  assert.equal(deadline((await book({ kitchen_date: when, kitchen_time: '09:00' })).id), `${when} 16:00`);
  assert.equal(deadline((await book({ time: '00:30' })).id), `${inDays(2)} 23:30`);
});
test('R19 delivery needs an address; the kitchen never sees phones, the address or prices', async () => {
  assert.equal((await (await as(RAVI)).call('POST', '/api/cake-orders', cake({ fulfillment: 'delivery' }))).status, 400);
  const id = await confirmed({ fulfillment: 'delivery', delivery_address: '12 Hidden Street', guest_phone: '9000000077', recipient_name: 'Ravi Kumar', recipient_phone: '9000000088', guest_note: 'private note' });
  const raw = JSON.stringify((await kitchenList()).find(c => c.id === id));
  for (const secret of ['9000000077', '9000000088', 'Hidden Street', 'private note']) assert.ok(!raw.includes(secret), `kitchen card shows ${secret}`);
  assert.doesNotMatch(raw, /"(price|amount|total|paid|unit_price|line_total)"/);
});

// ---------- Cake pickup ----------
test('R20 settling changes only the weight and add-ons', async () => {
  const id = await confirmed();
  const before = db.prepare('SELECT customer_id, pickup_date, pickup_window, paid FROM orders WHERE id = ?').get(id);
  const after = await (await as(RAVI)).ok('POST', `/api/cake-orders/${id}/settle`, { weights: [2.3] });
  const line = after.items.find(i => i.details?.kind === 'cake');
  assert.equal(line.details.weight, 2.3);
  assert.equal(line.details.booked_weight, 2);
  assert.equal(line.details.message, 'Happy Birthday Asha');
  assert.deepEqual(db.prepare('SELECT customer_id, pickup_date, pickup_window, paid FROM orders WHERE id = ?').get(id), before);
});
test('R21 the booked rate stays after a price change; a new add-on uses today\'s price', async () => {
  const id = await confirmed();
  db.prepare('UPDATE cake_flavours SET price = 1500 WHERE id = ?').run(flavour);
  db.prepare('UPDATE cake_addons SET price = 200 WHERE id = ?').run(topper);
  const after = await (await as(RAVI)).ok('POST', `/api/cake-orders/${id}/settle`, { weights: [2], addons: [{ addon_id: topper, qty: 1 }] });
  db.prepare('UPDATE cake_flavours SET price = 1000 WHERE id = ?').run(flavour);
  db.prepare('UPDATE cake_addons SET price = 150 WHERE id = ?').run(topper);
  assert.equal(after.items.find(i => i.details?.kind === 'cake').unit_price, 2000);
  assert.equal(after.items.find(i => i.name === 'Test topper').unit_price, 200);
});
test('R22 per-kg add-ons follow the final weight', async () => {
  const id = await confirmed({ addons: [{ addon_id: fondant }] });
  const after = await (await as(RAVI)).ok('POST', `/api/cake-orders/${id}/settle`, { weights: [2.5] });
  assert.equal(after.items.find(i => i.name === 'Test fondant').qty, 2.5);
});
test('R23 the final invoice comes at pickup, and the cashier collects the balance', async () => {
  const id = await confirmed();
  const ravi = await as(RAVI);
  assert.ok(!db.prepare('SELECT invoice_no FROM orders WHERE id = ?').get(id).invoice_no);
  await ravi.ok('POST', `/api/orders/${id}/to-cashier`);
  const row = (await waiting()).find(a => a.id === id);
  assert.ok(row);
  await collect(id, round(row.total - row.paid), 'upi');
  assert.equal((await ravi.ok('POST', `/api/orders/${id}/fulfill`, {})).status, 'fulfilled');
  assert.ok(db.prepare('SELECT invoice_no FROM orders WHERE id = ?').get(id).invoice_no);
});
test('R24 an advance above the final bill goes back, recorded', async () => {
  const id = await confirmed();
  const ravi = await as(RAVI);
  assert.equal((await ravi.call('POST', `/api/cake-orders/${id}/settle`, { weights: [0.5] })).status, 400);
  const after = await ravi.ok('POST', `/api/cake-orders/${id}/settle`, { weights: [0.5], refund_method: 'cash' });
  assert.ok(after.paid < 1000 && after.paid <= after.total + 0.001);
  assert.ok(db.prepare("SELECT 1 FROM payments WHERE order_id = ? AND amount < 0 AND note LIKE 'Refund%'").get(id));
});
test('R24 the cashier returns the difference, not the biller', { todo: 'T15' }, async () => {
  const id = await confirmed();
  assert.equal((await (await as(RAVI)).call('POST', `/api/cake-orders/${id}/settle`, { weights: [0.5], refund_method: 'cash' })).status, 403);
});

// ---------- Money and reports ----------
test('R30 an advance is not a sale until the invoice at handover', async () => {
  const start = await zReport();
  const o = await book();
  await collect(o.id, o.advance_due);
  const now = await zReport();
  assert.equal(now.cash.sales, start.cash.sales);
  assert.ok(!db.prepare('SELECT invoice_no FROM orders WHERE id = ?').get(o.id).invoice_no);
});
test('R31 X and Z reports show advances apart from sales', async () => {
  const start = await zReport();
  const o = await book();
  await collect(o.id, o.advance_due);
  const bill = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  await collect(bill.id, bill.total);
  const now = await zReport();
  assert.equal(round(now.advances.received - start.advances.received), o.advance_due);
  assert.equal(round(now.cash.sales - start.cash.sales), bill.total);
});
test('R32 expected cash includes cash advances', async () => {
  const start = await zReport();
  const o = await book();
  await collect(o.id, o.advance_due, 'cash');
  assert.equal(round((await zReport()).cash.expected - start.cash.expected), o.advance_due);
});
test('R32 expected cash excludes advance refunds paid out', async () => {
  const id = await confirmed();
  const start = await zReport();
  const back = await (await as(RAVI)).ok('POST', `/api/cake-orders/${id}/settle`, { weights: [0.5], refund_method: 'cash' });
  assert.equal(round(start.cash.expected - (await zReport()).cash.expected), round(1000 - back.paid));
});
test('R33 billers and cashiers cannot refund an issued bill', async () => {
  const bill = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  await collect(bill.id, bill.total);
  const line = db.prepare('SELECT id FROM order_items WHERE order_id = ?').get(bill.id).id;
  const body = { reason: 'Stale', items: [{ item_id: line, qty: 1 }], refund_method: 'cash' };
  assert.equal((await (await as(RAVI)).call('POST', `/api/orders/${bill.id}/return`, body)).status, 403);
  assert.equal((await (await as(KAVYA)).call('POST', `/api/orders/${bill.id}/return`, body)).status, 403);
});
test('R33 the finance manager does refunds', { todo: 'T9' });
test('R34 a cake cancelled before the kitchen starts refunds the whole advance', { todo: 'T15' });
test('R34 after the kitchen starts, the supervisor decides the refund with a reason', { todo: 'T15' });
test('R34 the cashier pays out a cancellation refund', { todo: 'T15' });
test('R35 End of Day is blocked while a bill at the cashier is unpaid', { todo: 'T16' }, async () => {
  const bill = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  const close = await (await as(KAVYA)).call('POST', '/api/day/eod/prepare', {});
  await collect(bill.id, bill.total);
  assert.match(close.data.error, /unpaid|cashier/i);
});

// ---------- Stock ----------
test('R42 made-to-order items take no stock', async () => {
  const id = Number(db.prepare("INSERT INTO products (code, name, category, price, track_stock, stock, online_enabled, gst_rate) VALUES (9003, 'Test sundae', 'Test ice', 160, 0, 0, 0, 5)").run().lastInsertRowid);
  const bill = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true, items: [{ product_id: id, name: 'Test sundae', qty: 2, unit_price: 160 }] }));
  assert.equal(stockOf(id), 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stock_movements WHERE product_id = ?').get(id).n, 0);
  await collect(bill.id, bill.total);
});

// ---------- Production module ----------
let material, supplier;
test('R50 a purchase order for raw materials can be raised', async () => {
  material = Number(db.prepare("INSERT INTO materials (name, unit, cost) VALUES ('Test flour', 'kg', 40)").run().lastInsertRowid);
  supplier = Number(db.prepare("INSERT INTO suppliers (name) VALUES ('Test Mills')").run().lastInsertRowid);
  const po = await (await as(MEERA)).ok('POST', '/api/inv/pos', { supplier_id: supplier, items: [{ material_id: material, qty: 10, rate: 40 }] });
  assert.equal(po.status, 'raised');
});
test('R50 only the purchase manager raises purchase orders', { todo: 'T9' });
test('R51 a purchase order cannot be received before approval, or approved by the one who raised it', async () => {
  const meera = await as(MEERA);
  const po = await meera.ok('POST', '/api/inv/pos', { supplier_id: supplier, items: [{ material_id: material, qty: 5, rate: 40 }] });
  assert.equal((await meera.call('POST', '/api/inv/purchases', { supplier_id: supplier, po_id: po.id, items: [{ material_id: material, qty: 5, rate: 40 }] })).status, 400);
  assert.equal((await meera.call('POST', `/api/inv/pos/${po.id}/approve`)).status, 400);
  assert.equal((await (await as(OWNER)).ok('POST', `/api/inv/pos/${po.id}/approve`)).status, 'approved');
});
test('R51 only the owner approves purchase orders', { todo: 'T11' }, async () => {
  const po = await (await as(OWNER)).ok('POST', '/api/inv/pos', { supplier_id: supplier, items: [{ material_id: material, qty: 1, rate: 40 }] });
  assert.equal((await (await as(MEERA)).call('POST', `/api/inv/pos/${po.id}/approve`)).status, 403);
});
test('R52 receiving the goods updates raw-material stock', async () => {
  const meera = await as(MEERA);
  const po = await meera.ok('POST', '/api/inv/pos', { supplier_id: supplier, items: [{ material_id: material, qty: 7, rate: 40 }] });
  await (await as(OWNER)).ok('POST', `/api/inv/pos/${po.id}/approve`);
  const qty = () => db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM material_stock WHERE material_id = ?').get(material).q;
  const start = qty();
  await meera.ok('POST', '/api/inv/purchases', { supplier_id: supplier, po_id: po.id, bill_no: 'R52', items: [{ material_id: material, qty: 7, rate: 40 }] });
  assert.equal(qty(), start + 7);
});
test('R53 the production manager raises an indent for raw materials', { todo: 'T12' });
test('R54 raw materials move to production against that indent', { todo: 'T12' });
test('R54 a raw-material transfer leaves one outlet and arrives at the other', async () => {
  const meera = await as(MEERA);
  const to = Number(db.prepare("INSERT INTO outlets (name, code, kind) VALUES ('Test kitchen', 'TK', 'kitchen')").run().lastInsertRowid);
  const at = outlet => db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM material_stock WHERE material_id = ? AND outlet_id = ?').get(material, outlet).q;
  const from = (await meera.ok('GET', '/api/auth/me')).outlet.id, start = at(from);
  const t = await meera.ok('POST', '/api/inv/transfers', { to_outlet: to, items: [{ material_id: material, qty: 2 }] });
  assert.equal(at(from), start - 2);
  await meera.ok('POST', `/api/inv/transfers/${t.id}/receive`, { items: [{ material_id: material, qty_received: 2 }] });
  assert.equal(at(to), 2);
});
test('R55 only the production manager updates finished goods', { todo: 'T9' });
test('R57 the admin can view production but not change it', { todo: 'T14' }, async () => {
  assert.equal((await (await as(OWNER)).call('POST', '/api/inv/transfers', { to_outlet: 1, items: [{ material_id: material, qty: 1 }] })).status, 403);
});
test('Part 1: production screens are in the dashboard, not the POS', { todo: 'T10' });
test('R58 the supervisor counts finished goods on receipt, and a shortfall stays on record', async () => {
  const meera = await as(MEERA);
  const home = (await meera.ok('GET', '/api/auth/me')).outlet.id;
  const kitchen = db.prepare("SELECT id FROM outlets WHERE code = 'TK'").get().id;
  db.prepare('UPDATE outlets SET supplied_by = ? WHERE id = ?').run(kitchen, home);
  const slot = Number(db.prepare("INSERT INTO dispatch_slots (kitchen_id, name, cutoff_time, cutoff_days) VALUES (?, 'Morning', '23:59', 0)").run(kitchen).lastInsertRowid);
  const indent = await meera.ok('POST', '/api/indents', { date: inDays(1), slot_id: slot, submit: true, items: [{ product_id: product.id, qty: 10 }] });
  await meera.ok('POST', '/api/auth/outlet', { outlet_id: kitchen });
  await meera.ok('POST', `/api/indents/${indent.id}/dispatch`, { items: [{ product_id: product.id, qty: 10 }] });
  await meera.ok('POST', '/api/auth/outlet', { outlet_id: home });
  const start = stockOf(product.id);
  const got = await meera.ok('POST', `/api/indents/${indent.id}/receive`, { items: [{ product_id: product.id, qty: 8 }] });
  assert.equal(got.status, 'received');
  const row = db.prepare('SELECT qty_dispatched, qty_received FROM indent_items WHERE indent_id = ?').get(indent.id);
  assert.deepEqual([row.qty_dispatched, row.qty_received], [10, 8]);
  assert.equal(stockOf(product.id), start + 8);
});
test('R58 the production manager can send finished goods unasked', { todo: 'T12' });
test('R60 tables, bundles and the time clock switch on and off per bakery', { todo: 'T17' });

// ---------- Day-end: last, because it closes the day ----------
test('R40 the day cannot close without a physical count of every stock-tracked item', async () => {
  const kavya = await as(KAVYA);
  db.prepare('UPDATE orders SET cashier_pending = 0').run();   // unpaid bills are R35's concern
  await kavya.ok('POST', '/api/drawer/close', { counts: {}, coins: 0, note: 'Rule test' });
  const sheet = await kavya.ok('GET', '/api/day/eod');
  assert.ok(sheet.products.length > 0);
  const recon = { upi: sheet.payments.byMethod.upi || 0, card: sheet.payments.byMethod.card || 0 };
  const uncounted = await kavya.call('POST', '/api/day/eod/prepare', { recon, leftovers: [] });
  assert.equal(uncounted.status, 400);
  assert.match(uncounted.data.error, /Count what's left/);
  const oneMissing = sheet.products.slice(1).map(p => ({ product_id: p.id, counted: p.stock }));
  assert.match((await kavya.call('POST', '/api/day/eod/prepare', { recon, leftovers: oneMissing })).data.error, /Count what's left/);
});
test('R40 the supervisor does the day-end count', { todo: 'T9' });
test('R41 the count sets stock to what was counted, and records the difference', async () => {
  const kavya = await as(KAVYA);
  const sheet = await kavya.ok('GET', '/api/day/eod');
  const recon = { upi: sheet.payments.byMethod.upi || 0, card: sheet.payments.byMethod.card || 0 };
  const target = sheet.products.find(p => p.stock >= 3);
  const leftovers = sheet.products.map(p => ({ product_id: p.id, counted: p.id === target.id ? p.stock - 2 : p.stock }));
  await kavya.ok('POST', '/api/day/eod/prepare', { recon, leftovers });
  const approved = await (await as(MEERA)).ok('POST', '/api/day/eod/approve', { pin: MEERA });
  assert.ok(approved.ok);
  assert.equal(stockOf(target.id), target.stock - 2);
  assert.ok(db.prepare("SELECT 1 FROM stock_movements WHERE product_id = ? AND kind = 'count' AND qty = -2").get(target.id));
});
