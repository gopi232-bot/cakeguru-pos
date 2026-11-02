// One test per rule in docs/business-rules.md, against a synthetic SQLite file and the real API.
// A test marked `todo` names a gap in part 3 of that document: it shows up in the report but does not fail the build.
// When the gap is built, remove the `todo` so the rule stays protected.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = mkdtempSync(join(tmpdir(), 'cg-rules-'));
process.env.DB_PATH = join(folder, 'rules.sqlite');
const { app } = await import('../server/index.js');
const { db } = await import('../server/db.js');

const OWNER = '1234', MEERA = '2222', RAVI = '1111', KAVYA = '5555', NISHA = '6666', SUNIL = '8101', FARAH = '8102', PREM = '8103', PARVATI = '8104';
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
  const owner = await as(OWNER);
  for (const [name, roles, pin] of [['Sunil', ['supervisor'], SUNIL], ['Farah', ['finance'], FARAH], ['Prem', ['production_manager'], PREM], ['Parvati', ['purchase_manager'], PARVATI]]) {
    await owner.ok('POST', '/api/staff', { name, roles, pin, active: 1 });
  }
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
test('R1 each action is recorded under the role used', async () => {
  const tara = await as('7777');   // biller and cashier
  const bill = await tara.ok('POST', '/api/orders', sale({ taken_by: 'Tara', to_cashier: true }));
  await tara.ok('POST', `/api/orders/${bill.id}/payments`, { payments: [{ method: 'cash', amount: bill.total }] });
  assert.equal(db.prepare('SELECT role FROM orders WHERE id = ?').get(bill.id).role, 'biller');
  assert.equal(db.prepare('SELECT role FROM payments WHERE order_id = ?').get(bill.id).role, 'cashier');
});
test('Part 1: supervisor, finance, production and purchase manager are roles', async () => {
  for (const roles of [['supervisor'], ['finance'], ['production_manager'], ['purchase_manager']]) {
    const r = await (await as(OWNER)).ok('POST', '/api/staff', { name: `Role ${roles[0]}`, roles, pin: String(8200 + roles[0].length), active: 1 });
    assert.deepEqual(db.prepare('SELECT roles FROM users WHERE id = ?').get(r.id).roles, roles[0]);
  }
});
test('Part 1: the shop floor uses the POS only, the back office the dashboard', async () => {
  const dash = async pin => {
    const u = db.prepare('SELECT id FROM users WHERE pin_key = ?').get((await import('../server/db.js')).pinKey(pin));
    return (await (await as(OWNER)).ok('GET', '/api/staff')).find(x => x.id === u.id).can_dashboard;
  };
  for (const pin of [RAVI, KAVYA, NISHA, SUNIL]) assert.equal(await dash(pin), false, pin);
  for (const pin of [OWNER, FARAH, PREM, PARVATI]) assert.equal(await dash(pin), true, pin);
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
test('R5 deleting a held bill needs a reason and is recorded', async () => {
  const ravi = await as(RAVI);
  const cart = { mode: 'sale', lines: [{ key: 1, product_id: product.id, name: product.name, qty: 1, unit_price: product.price }] };
  const held = await ravi.ok('POST', '/api/held-carts', { label: 'No reason', cart, total: product.price });
  assert.equal((await ravi.call('DELETE', `/api/held-carts/${held.id}`)).status, 400);
  await ravi.ok('DELETE', `/api/held-carts/${held.id}`, { reason: 'Customer left' });
  assert.ok(!(await ravi.ok('GET', '/api/held-carts')).some(x => x.id === held.id));
  assert.equal((await ravi.call('POST', `/api/held-carts/${held.id}/resume`)).status, 404);
  const row = db.prepare('SELECT deleted_by, delete_reason FROM held_carts WHERE id = ?').get(held.id);
  assert.deepEqual([row.deleted_by, row.delete_reason], ['Ravi', 'Customer left']);
});
test('R6 day close is blocked while held bills are open', async () => {
  const ravi = await as(RAVI);
  const cart = { mode: 'sale', lines: [{ key: 1, product_id: product.id, name: product.name, qty: 1, unit_price: product.price }] };
  const held = await ravi.ok('POST', '/api/held-carts', { label: 'Still here', cart, total: product.price });
  const close = await (await as(SUNIL)).call('POST', '/api/day/eod/prepare', {});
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
test('R8 the supervisor approves discount codes', async () => {
  const coded = sale({ to_cashier: true, discount_code: 'RULE10', no_auto_offer: true });
  const approved = await (await as(RAVI)).ok('POST', '/api/orders', coded, SUNIL);
  assert.equal(approved.override_by, 'Sunil');
  await collect(approved.id, approved.total);
});
test('Part 1: the supervisor never bills or takes money, not even with a PIN', async () => {
  const sunil = await as(SUNIL);
  assert.equal((await sunil.call('POST', '/api/orders', sale({ to_cashier: true }))).status, 403);
  const bill = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  assert.equal((await sunil.call('POST', `/api/orders/${bill.id}/payments`, { payments: [{ method: 'cash', amount: bill.total }] })).status, 403);
  assert.equal((await (await as(RAVI)).call('POST', `/api/orders/${bill.id}/payments`, { payments: [{ method: 'cash', amount: bill.total }] }, SUNIL)).status, 403);
  await collect(bill.id, bill.total);
});

// ---------- Cake orders ----------
test('R10 a cake order needs a real name', async () => {
  const ravi = await as(RAVI);
  assert.equal((await ravi.call('POST', '/api/cake-orders', cake({ guest_name: '' }))).status, 400);
  assert.equal((await ravi.call('POST', '/api/cake-orders', cake({ guest_name: 'Walk-in' }))).status, 400);
});
test('R10 a cake order needs a 10-digit mobile number', async () => {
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
test('R16 the supervisor confirms a cake without the advance', async () => {
  const o = await book();
  const done = await (await as(SUNIL)).ok('PATCH', `/api/orders/${o.id}`, { status: 'open', override_pin: SUNIL });
  assert.equal(done.status, 'open');
  assert.equal(done.override_by, 'Sunil');
});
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
  const waits = await (await as(RAVI)).ok('POST', `/api/cake-orders/${id}/settle`, { weights: [0.5] });
  assert.ok(waits.refund_due > 0 && waits.paid === 1000);
  assert.ok((await (await as(KAVYA)).ok('GET', '/api/today')).refunds_due.some(r => r.id === id));
  const after = await (await as(KAVYA)).ok('POST', `/api/orders/${id}/refund-out`, { method: 'cash' });
  assert.ok(after.paid < 1000 && after.paid <= after.total + 0.001);
  assert.equal(after.refund_due, 0);
  assert.equal((await (await as(KAVYA)).call('POST', `/api/orders/${id}/refund-out`, { method: 'cash' })).status, 400);
  assert.ok(db.prepare("SELECT 1 FROM payments WHERE order_id = ? AND amount < 0 AND note LIKE 'Refund%'").get(id));
});
test('R24 the cashier returns the difference, not the biller', async () => {
  const id = await confirmed();
  const ravi = await as(RAVI);
  assert.equal((await ravi.call('POST', `/api/cake-orders/${id}/settle`, { weights: [0.5], refund_method: 'cash' })).status, 403);
  await ravi.ok('POST', `/api/cake-orders/${id}/settle`, { weights: [0.5] });
  assert.equal((await ravi.call('POST', `/api/orders/${id}/refund-out`, { method: 'cash' })).status, 403);
  await (await as(KAVYA)).ok('POST', `/api/orders/${id}/refund-out`, { method: 'cash' });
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
  await (await as(RAVI)).ok('POST', `/api/cake-orders/${id}/settle`, { weights: [0.5] });
  assert.equal((await zReport()).cash.expected, start.cash.expected);   // nothing has left the drawer yet
  const back = await (await as(KAVYA)).ok('POST', `/api/orders/${id}/refund-out`, { method: 'cash' });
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
test('R33 the finance manager does refunds, with a reason', async () => {
  const bill = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  await collect(bill.id, bill.total);
  const line = db.prepare('SELECT id FROM order_items WHERE order_id = ?').get(bill.id).id;
  const farah = await as(FARAH);
  assert.equal((await farah.call('POST', `/api/orders/${bill.id}/return`, { items: [{ item_id: line, qty: 1 }], refund_method: 'cash' })).status, 400);
  const back = await farah.ok('POST', `/api/orders/${bill.id}/return`, { reason: 'Stale', items: [{ item_id: line, qty: 1 }], refund_method: 'cash' });
  assert.ok(back.id !== bill.id);
});
test('R34 a cake cancelled before the kitchen starts refunds the whole advance', async () => {
  const id = await confirmed();
  const sunil = await as(SUNIL);
  assert.equal((await sunil.call('PATCH', `/api/orders/${id}`, { status: 'cancelled' })).status, 400);
  const paid = db.prepare('SELECT paid FROM orders WHERE id = ?').get(id).paid;
  const gone = await sunil.ok('PATCH', `/api/orders/${id}`, { status: 'cancelled', cancel_reason: 'Party called off', refund_amount: 1 });
  assert.equal(gone.status, 'cancelled');
  assert.equal(gone.refund_due, paid);
  assert.equal(gone.paid, paid);
  assert.equal((await (await as(RAVI)).call('PATCH', `/api/orders/${(await confirmed())}`, { status: 'cancelled', cancel_reason: 'No' })).status, 403);
});
test('R34 after the kitchen starts, the supervisor decides the refund with a reason', async () => {
  const id = await confirmed();
  db.prepare("UPDATE orders SET stage = 'inprocess' WHERE id = ?").run(id);
  const sunil = await as(SUNIL);
  assert.equal((await sunil.call('PATCH', `/api/orders/${id}`, { status: 'cancelled', cancel_reason: 'Late' })).status, 400);
  assert.equal((await sunil.call('PATCH', `/api/orders/${id}`, { status: 'cancelled', cancel_reason: 'Late', refund_amount: 99999 })).status, 400);
  const gone = await sunil.ok('PATCH', `/api/orders/${id}`, { status: 'cancelled', cancel_reason: 'Sponge already baked', refund_amount: 200 });
  assert.equal(gone.refund_due, 200);
  assert.ok(db.prepare("SELECT 1 FROM order_audit WHERE order_id = ? AND action = 'refund_decided' AND reason = 'Sponge already baked' AND by = 'Sunil'").get(id));
});
test('R34 the cashier pays out a cancellation refund', async () => {
  const id = await confirmed();
  const paid = db.prepare('SELECT paid FROM orders WHERE id = ?').get(id).paid;
  await (await as(SUNIL)).ok('PATCH', `/api/orders/${id}`, { status: 'cancelled', cancel_reason: 'Party called off' });
  const start = await zReport();
  assert.equal((await (await as(SUNIL)).call('POST', `/api/orders/${id}/refund-out`, { method: 'cash' })).status, 403);
  const done = await (await as(KAVYA)).ok('POST', `/api/orders/${id}/refund-out`, { method: 'cash' });
  assert.deepEqual([done.paid, done.refund_due], [0, 0]);
  assert.equal(round(start.cash.expected - (await zReport()).cash.expected), paid);
  const row = db.prepare("SELECT taken_by, role, note FROM payments WHERE order_id = ? AND amount < 0").get(id);
  assert.deepEqual([row.taken_by, row.role, row.note], ['Kavya', 'cashier', 'Refund: cake order cancelled']);
});
test('R35 the cashier can void an unpaid bill at the cashier with a reason, but not a paid one', async () => {
  const kavya = await as(KAVYA);
  const start = stockOf(product.id);
  const bill = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  assert.equal((await kavya.call('PATCH', `/api/orders/${bill.id}`, { status: 'cancelled' })).status, 400);
  assert.equal((await kavya.ok('PATCH', `/api/orders/${bill.id}`, { status: 'cancelled', cancel_reason: 'Customer does not want it' })).status, 'cancelled');
  assert.equal(stockOf(product.id), start);
  const paid = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  await collect(paid.id, paid.total);
  assert.equal((await kavya.call('PATCH', `/api/orders/${paid.id}`, { status: 'cancelled', cancel_reason: 'Too late' })).status, 403);
  assert.equal((await (await as(RAVI)).call('PATCH', `/api/orders/${(await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }))).id}`, { status: 'cancelled', cancel_reason: 'No' })).status, 403);
});
test('R36 the cashier returns an unpaid bill to the biller, who finds it in held bills to change', async () => {
  const kavya = await as(KAVYA), ravi = await as(RAVI);
  const start = stockOf(product.id);
  const bill = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true }));
  assert.equal(stockOf(product.id), start - 1);
  assert.equal((await ravi.call('POST', `/api/orders/${bill.id}/back-to-biller`, { reason: 'x' })).status, 403);
  assert.equal((await kavya.call('POST', `/api/orders/${bill.id}/back-to-biller`, {})).status, 400);
  const back = await kavya.ok('POST', `/api/orders/${bill.id}/back-to-biller`, { reason: 'Wants a different cake' });
  const gone = db.prepare('SELECT status, cancel_reason, invoice_no FROM orders WHERE id = ?').get(bill.id);
  assert.equal(gone.status, 'cancelled');
  assert.match(gone.cancel_reason, /Wants a different cake/);
  assert.equal(gone.invoice_no, bill.invoice_no);    // its number stays on record
  assert.equal(stockOf(product.id), start);
  assert.ok(!(await kavya.ok('GET', '/api/today')).awaiting.some(a => a.id === bill.id));
  const held = (await ravi.ok('GET', '/api/held-carts')).find(x => x.id === back.held_id);
  assert.match(held.label, /Back from cashier/);
  assert.equal(held.held_by, 'Ravi');
  const blocked = await (await as(SUNIL)).call('POST', '/api/day/eod/prepare', {});
  assert.match(blocked.data.error, /held/i);         // R6 sees it too
  const { cart } = await ravi.ok('POST', `/api/held-carts/${back.held_id}/resume`);
  assert.equal(cart.replaces_order, bill.id);
  assert.deepEqual(cart.lines.map(l => [l.product_id, l.qty, l.unit_price]), [[product.id, 1, product.price]]);
  const again = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true, items: cart.lines, replaces_order: bill.id }));
  assert.notEqual(again.invoice_no, bill.invoice_no);
  assert.equal((await ravi.ok('GET', '/api/held-carts')).filter(x => x.id === back.held_id).length, 0);
  await collect(again.id, again.total);
});
test('R36 a bill with money taken does not go back to the biller', async () => {
  const kavya = await as(KAVYA), ravi = await as(RAVI);
  const paid = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true }));
  await collect(paid.id, 1);
  assert.equal((await kavya.call('POST', `/api/orders/${paid.id}/back-to-biller`, { reason: 'x' })).status, 400);
  await collect(paid.id, round(paid.total - 1));
});
// R37: the kitchen hears only the difference.
const scoops = qty => { const ice = db.prepare("SELECT id, name, price FROM products WHERE name = 'Test scoop'").get(); return [{ product_id: ice.id, name: ice.name, qty, unit_price: ice.price }]; };
const kotsOf = id => db.prepare('SELECT kind, items, voided_at FROM kots WHERE order_id = ? ORDER BY id').all(id).map(k => ({ kind: k.kind, qty: JSON.parse(k.items)[0].qty, voided: !!k.voided_at }));
const returned = async qty => {
  const bill = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true, items: scoops(qty) }));
  const back = await (await as(KAVYA)).ok('POST', `/api/orders/${bill.id}/back-to-biller`, { reason: 'Customer changed it' });
  return { bill, held: back.held_id };
};
test('R37 a bill the kitchen has can go back; sent unchanged, the kitchen gets nothing new', async () => {
  const ravi = await as(RAVI);
  const { bill, held } = await returned(2);
  assert.deepEqual(kotsOf(bill.id), [{ kind: 'new', qty: 2, voided: false }]);   // the kitchen carries on
  const again = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true, items: scoops(2), replaces_order: bill.id }));
  assert.deepEqual(again.fresh_kots, []);
  assert.deepEqual(kotsOf(again.id), [{ kind: 'new', qty: 2, voided: false }]);   // its ticket followed the new bill
  assert.equal(db.prepare('SELECT replaces_order_id FROM orders WHERE id = ?').get(again.id).replaces_order_id, bill.id);
  assert.ok(!(await ravi.ok('GET', '/api/held-carts')).some(x => x.id === held));
  assert.match((await ravi.call('POST', '/api/orders', sale({ to_cashier: true, items: scoops(2), replaces_order: bill.id }))).data.error, /already sent/);
  await collect(again.id, again.total);
});
test('R37 an added item gets a KOT for the extra only', async () => {
  const { bill } = await returned(1);
  const again = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true, items: scoops(3), replaces_order: bill.id }));
  assert.equal(again.fresh_kots.length, 1);
  assert.deepEqual(kotsOf(again.id), [{ kind: 'new', qty: 1, voided: false }, { kind: 'new', qty: 2, voided: false }]);
  await collect(again.id, again.total);
});
test('R37 taking off an item the kitchen has needs a supervisor, and the kitchen gets a cancel KOT', async () => {
  const ravi = await as(RAVI);
  const { bill } = await returned(3);
  assert.equal((await ravi.call('POST', '/api/orders', sale({ to_cashier: true, items: scoops(1), replaces_order: bill.id }))).status, 403);
  const again = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true, items: scoops(1), replaces_order: bill.id }), SUNIL);
  assert.deepEqual(kotsOf(again.id), [{ kind: 'new', qty: 3, voided: false }, { kind: 'cancel', qty: 2, voided: false }]);
  assert.equal(again.fresh_kots.length, 1);
  assert.ok((await ravi.ok('GET', '/api/kots')).some(k => k.kind === 'cancel' && k.order_id === again.id));   // on the kitchen's screen
  assert.ok(db.prepare("SELECT 1 FROM order_audit WHERE order_id = ? AND action = 'item_void' AND by = 'Sunil'").get(again.id));
  await collect(again.id, again.total);
});
test('R37 clearing the cart does not lose a returned bill; deleting it tells the kitchen', async () => {
  const ravi = await as(RAVI);
  const { bill, held } = await returned(1);
  await ravi.ok('POST', `/api/held-carts/${held}/resume`);
  assert.ok((await ravi.ok('GET', '/api/held-carts')).some(x => x.id === held));   // still listed after resume
  assert.equal((await ravi.call('DELETE', `/api/held-carts/${held}`, { reason: 'Customer left' })).status, 403);
  const gone = await ravi.ok('DELETE', `/api/held-carts/${held}`, { reason: 'Customer left' }, SUNIL);
  assert.equal(gone.kots.length, 1);
  assert.deepEqual(kotsOf(bill.id), [{ kind: 'new', qty: 1, voided: true }, { kind: 'cancel', qty: 1, voided: false }]);
});
test('R37 voiding a bill the kitchen has needs a supervisor; its ticket leaves the board and a cancel KOT goes out', async () => {
  const kavya = await as(KAVYA);
  const bill = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true, items: scoops(1) }));
  const body = { status: 'cancelled', cancel_reason: 'Customer does not want it' };
  assert.equal((await kavya.call('PATCH', `/api/orders/${bill.id}`, body)).status, 403);
  await kavya.ok('PATCH', `/api/orders/${bill.id}`, body, SUNIL);
  assert.deepEqual(kotsOf(bill.id), [{ kind: 'new', qty: 1, voided: true }, { kind: 'cancel', qty: 1, voided: false }]);
  const board = (await kavya.ok('GET', '/api/kots')).filter(k => k.order_id === bill.id);
  assert.deepEqual(board.map(k => k.kind), ['cancel']);
});
test('R36 the cashier changes the payment mode and sees the day\'s payments; the biller does neither', async () => {
  const kavya = await as(KAVYA), ravi = await as(RAVI);
  const bill = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true }));
  await collect(bill.id, bill.total);
  const pay = db.prepare('SELECT id FROM payments WHERE order_id = ?').get(bill.id).id;
  assert.equal((await ravi.call('POST', `/api/payments/${pay}/method`, { method: 'upi', reason: 'x' })).status, 403);
  assert.equal((await kavya.call('POST', `/api/payments/${pay}/method`, { method: 'upi' })).status, 400);
  await kavya.ok('POST', `/api/payments/${pay}/method`, { method: 'upi', reason: 'Paid by UPI, keyed as cash' });
  assert.equal(db.prepare('SELECT method FROM payments WHERE id = ?').get(pay).method, 'upi');
  assert.ok((await kavya.ok('GET', '/api/today')).payments_today.some(p => p.id === pay));
  assert.deepEqual((await ravi.ok('GET', '/api/today')).payments_today, []);
  await kavya.ok('POST', `/api/orders/${bill.id}/printed`, {});   // the receipt, and a reprint of it
  await kavya.ok('POST', `/api/orders/${bill.id}/printed`, {});
});
test('R35 End of Day is blocked while a bill at the cashier is unpaid, and the supervisor can cancel it with a reason', async () => {
  const bill = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  const sunil = await as(SUNIL);
  db.prepare("UPDATE orders SET cashier_pending = 0 WHERE id != ?").run(bill.id);
  const close = await sunil.call('POST', '/api/day/eod/prepare', {});
  assert.match(close.data.error, /unpaid|cashier/i);
  assert.equal((await sunil.call('PATCH', `/api/orders/${bill.id}`, { status: 'cancelled' })).status, 400);
  assert.equal((await sunil.ok('PATCH', `/api/orders/${bill.id}`, { status: 'cancelled', cancel_reason: 'Customer walked away' })).status, 'cancelled');
  assert.doesNotMatch((await sunil.call('POST', '/api/day/eod/prepare', {})).data.error, /unpaid/i);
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
test('R50 only the purchase manager raises purchase orders', async () => {
  const body = { supplier_id: supplier, items: [{ material_id: material, qty: 1, rate: 40 }] };
  for (const pin of [OWNER, PREM, FARAH, SUNIL, RAVI]) assert.equal((await (await as(pin)).call('POST', '/api/inv/pos', body)).status, 403, pin);
  assert.equal((await (await as(PARVATI)).ok('POST', '/api/inv/pos', body)).raised_by, 'Parvati');
});
test('R51 a purchase order cannot be received before approval, or approved by the one who raised it', async () => {
  const parvati = await as(PARVATI);
  const po = await parvati.ok('POST', '/api/inv/pos', { supplier_id: supplier, items: [{ material_id: material, qty: 5, rate: 40 }] });
  assert.equal((await parvati.call('POST', '/api/inv/purchases', { supplier_id: supplier, po_id: po.id, items: [{ material_id: material, qty: 5, rate: 40 }] })).status, 400);
  assert.equal((await parvati.call('POST', `/api/inv/pos/${po.id}/approve`)).status, 403);
  assert.equal((await (await as(OWNER)).ok('POST', `/api/inv/pos/${po.id}/approve`)).status, 'approved');
});
test('R51 only the owner approves or rejects purchase orders', async () => {
  const po = await (await as(PARVATI)).ok('POST', '/api/inv/pos', { supplier_id: supplier, items: [{ material_id: material, qty: 1, rate: 40 }] });
  for (const pin of [MEERA, FARAH, PREM]) assert.equal((await (await as(pin)).call('POST', `/api/inv/pos/${po.id}/approve`)).status, 403, pin);
  assert.equal((await (await as(MEERA)).call('POST', `/api/inv/pos/${po.id}/reject`, { reason: 'No' })).status, 403);
  assert.equal((await (await as(OWNER)).call('POST', `/api/inv/pos/${po.id}/reject`)).status, 400);
  const rejected = await (await as(OWNER)).ok('POST', `/api/inv/pos/${po.id}/reject`, { reason: 'Too dear' });
  assert.equal(rejected.status, 'cancelled');
  assert.match(rejected.notes, /Too dear/);
});
test('R52 receiving the goods updates raw-material stock', async () => {
  const meera = await as(PARVATI);
  const po = await meera.ok('POST', '/api/inv/pos', { supplier_id: supplier, items: [{ material_id: material, qty: 7, rate: 40 }] });
  await (await as(OWNER)).ok('POST', `/api/inv/pos/${po.id}/approve`);
  const qty = () => db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM material_stock WHERE material_id = ?').get(material).q;
  const start = qty();
  await meera.ok('POST', '/api/inv/purchases', { supplier_id: supplier, po_id: po.id, bill_no: 'R52', items: [{ material_id: material, qty: 7, rate: 40 }] });
  assert.equal(qty(), start + 7);
});
let rawIndent;
test('R53 the production manager raises an indent for raw materials', async () => {
  const body = { notes: 'Monday bake', items: [{ material_id: material, qty: 4 }] };
  for (const pin of [PARVATI, OWNER, RAVI]) assert.equal((await (await as(pin)).call('POST', '/api/inv/indents', body)).status, 403, pin);
  rawIndent = await (await as(PREM)).ok('POST', '/api/inv/indents', body);
  assert.deepEqual([rawIndent.status, rawIndent.raised_by], ['open', 'Prem']);
  assert.ok((await (await as(OWNER)).ok('GET', '/api/inv/indents')).some(i => i.id === rawIndent.id));
});
test('R54 raw materials move to production against that indent', async () => {
  const qty = () => db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM material_stock WHERE material_id = ?').get(material).q;
  const start = qty(), parvati = await as(PARVATI);
  const body = n => ({ indent_id: rawIndent.id, items: [{ material_id: material, qty: n }] });
  assert.equal((await (await as(PREM)).call('POST', '/api/inv/transfers', body(1))).status, 403);
  assert.equal((await parvati.call('POST', '/api/inv/transfers', body(5))).status, 400);
  await parvati.ok('POST', '/api/inv/transfers', body(1));
  const part = (await parvati.ok('GET', '/api/inv/indents')).find(i => i.id === rawIndent.id);
  assert.deepEqual([part.status, part.items[0].qty_sent], ['partial', 1]);
  assert.equal((await (await as(PREM)).call('POST', `/api/inv/indents/${rawIndent.id}/cancel`)).status, 400);
  const issued = await parvati.ok('POST', '/api/inv/transfers', body(3));
  assert.equal(issued.indent_id, rawIndent.id);
  assert.equal((await parvati.ok('GET', '/api/inv/indents')).find(i => i.id === rawIndent.id).status, 'filled');
  assert.equal(qty(), start);   // stores and production share this outlet, so the stock stays and the issue is recorded
  assert.equal((await parvati.call('POST', '/api/inv/transfers', body(1))).status, 400);
});
test('R54 a raw-material transfer leaves one outlet and arrives at the other', async () => {
  const meera = await as(PARVATI);
  const to = Number(db.prepare("INSERT INTO outlets (name, code, kind) VALUES ('Test kitchen', 'TK', 'kitchen')").run().lastInsertRowid);
  const at = outlet => db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM material_stock WHERE material_id = ? AND outlet_id = ?').get(material, outlet).q;
  const from = (await meera.ok('GET', '/api/auth/me')).outlet.id, start = at(from);
  const t = await meera.ok('POST', '/api/inv/transfers', { to_outlet: to, items: [{ material_id: material, qty: 2 }] });
  assert.equal(at(from), start - 2);
  await meera.ok('POST', `/api/inv/transfers/${t.id}/receive`, { items: [{ material_id: material, qty_received: 2 }] });
  assert.equal(at(to), 2);
});
test('R55 only the production manager updates finished goods', async () => {
  const baked = { kind: 'baked', items: [{ product_id: product.id, qty: 5 }] };
  for (const pin of [OWNER, RAVI, KAVYA, SUNIL, PARVATI]) assert.equal((await (await as(pin)).call('POST', '/api/stock/bulk', baked)).status, 403, pin);
  const start = stockOf(product.id);
  await (await as(PREM)).ok('POST', '/api/stock/bulk', baked);
  assert.equal(stockOf(product.id), start + 5);
});
test('R57 the admin can view production but not change it', async () => {
  const owner = await as(OWNER);
  for (const path of ['/api/inv/materials', '/api/inv/pos', '/api/inv/indents', '/api/inv/transfers', '/api/inv/recipes', '/api/inv/suppliers', '/api/production']) await owner.ok('GET', path);
  const tries = [['/api/inv/transfers', { to_outlet: 1, items: [{ material_id: material, qty: 1 }] }], ['/api/inv/materials', { name: 'Nope', unit: 'kg' }],
    ['/api/inv/stock', { material_id: material, kind: 'waste', qty: 1, note: 'x' }], ['/api/inv/indents', { items: [{ material_id: material, qty: 1 }] }],
    ['/api/inv/suppliers', { name: 'Nope' }], ['/api/inv/production', { material_id: material, qty: 1 }], ['/api/stock/bulk', { kind: 'baked', items: [{ product_id: product.id, qty: 1 }] }],
    ['/api/kitchen/send', { to_outlet: 1, items: [{ product_id: product.id, qty: 1 }] }]];
  for (const [path, body] of tries) assert.equal((await owner.call('POST', path, body)).status, 403, path);
});
test('Part 1: production screens are in the dashboard, not the POS', async () => {
  const nav = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const entry = view => nav.match(new RegExp(`\\{ view: '${view}',[^\\n]*`))[0];
  for (const view of ['production', 'finished', 'inventory']) assert.match(entry(view), /app: 'dash'/, view);
  assert.equal((await (await as(RAVI)).call('GET', '/api/production')).status, 403);
  assert.equal((await (await as(PREM)).call('GET', '/api/orders')).status, 403);    // and the production manager doesn't read the shop's bills
});
test('R58 the supervisor counts finished goods on receipt, and a shortfall stays on record', async () => {
  const meera = await as(SUNIL), prem = await as(PREM);
  const home = (await meera.ok('GET', '/api/auth/me')).outlet.id;
  const kitchen = db.prepare("SELECT id FROM outlets WHERE code = 'TK'").get().id;
  db.prepare('UPDATE outlets SET supplied_by = ? WHERE id = ?').run(kitchen, home);
  const slot = Number(db.prepare("INSERT INTO dispatch_slots (kitchen_id, name, cutoff_time, cutoff_days) VALUES (?, 'Morning', '23:59', 0)").run(kitchen).lastInsertRowid);
  const indent = await meera.ok('POST', '/api/indents', { date: inDays(1), slot_id: slot, submit: true, items: [{ product_id: product.id, qty: 10 }] });
  await prem.ok('POST', '/api/auth/outlet', { outlet_id: kitchen });
  await prem.ok('POST', `/api/indents/${indent.id}/dispatch`, { items: [{ product_id: product.id, qty: 10 }] });
  await prem.ok('POST', '/api/auth/outlet', { outlet_id: home });
  const start = stockOf(product.id);
  const got = await meera.ok('POST', `/api/indents/${indent.id}/receive`, { items: [{ product_id: product.id, qty: 8 }] });
  assert.equal(got.status, 'received');
  const row = db.prepare('SELECT qty_dispatched, qty_received FROM indent_items WHERE indent_id = ?').get(indent.id);
  assert.deepEqual([row.qty_dispatched, row.qty_received], [10, 8]);
  assert.equal(stockOf(product.id), start + 8);
});
test('R58 the production manager can send finished goods unasked', async () => {
  const prem = await as(PREM), sunil = await as(SUNIL);
  const home = (await sunil.ok('GET', '/api/auth/me')).outlet.id;
  const kitchen = db.prepare("SELECT id FROM outlets WHERE code = 'TK'").get().id;
  const body = { to_outlet: home, items: [{ product_id: product.id, qty: 3 }] };
  assert.equal((await prem.call('POST', '/api/kitchen/send', body)).status, 400);   // not standing at a kitchen
  assert.equal((await sunil.call('POST', '/api/kitchen/send', body)).status, 403);
  await prem.ok('POST', '/api/auth/outlet', { outlet_id: kitchen });
  const sent = await prem.ok('POST', '/api/kitchen/send', body);
  await prem.ok('POST', '/api/auth/outlet', { outlet_id: home });
  assert.equal(sent.status, 'dispatched');
  const start = stockOf(product.id);
  assert.ok((await sunil.ok('GET', '/api/indents')).some(i => i.id === sent.id));
  await sunil.ok('POST', `/api/indents/${sent.id}/receive`, { items: [{ product_id: product.id, qty: 3 }] });
  assert.equal(stockOf(product.id), start + 3);
});
test('R60 tables, bundles and the time clock switch on and off per bakery', async () => {
  const owner = await as(OWNER), ravi = await as(RAVI);
  const tries = () => Promise.all([ravi.call('POST', '/api/tabs', { table: 'T1' }), owner.call('POST', '/api/bundles', {}), ravi.call('POST', '/api/time/me', { action: 'in' })]);
  await owner.ok('PUT', '/api/settings', { feature_tables: '0', feature_bundles: '0', feature_timeclock: '0' });
  for (const r of await tries()) assert.equal(r.status, 409);
  assert.equal((await ravi.ok('GET', '/api/settings')).feature_tables, '0');
  await owner.ok('PUT', '/api/settings', { feature_tables: '1', feature_bundles: '1', feature_timeclock: '1' });
  for (const r of await tries()) assert.notEqual(r.status, 409);
});

// ---------- Day-end: last, because it closes the day ----------
test('R40 the day cannot close without a physical count of every stock-tracked item', async () => {
  const kavya = await as(SUNIL);
  db.prepare('UPDATE orders SET cashier_pending = 0').run();   // unpaid bills are R35's concern
  await (await as(KAVYA)).ok('POST', '/api/drawer/close', { counts: {}, coins: 0, note: 'Rule test' });
  const sheet = await kavya.ok('GET', '/api/day/eod');
  assert.ok(sheet.products.length > 0);
  const recon = { upi: sheet.payments.byMethod.upi || 0, card: sheet.payments.byMethod.card || 0 };
  const uncounted = await kavya.call('POST', '/api/day/eod/prepare', { recon, leftovers: [] });
  assert.equal(uncounted.status, 400);
  assert.match(uncounted.data.error, /Count what's left/);
  const oneMissing = sheet.products.slice(1).map(p => ({ product_id: p.id, counted: p.stock }));
  assert.match((await kavya.call('POST', '/api/day/eod/prepare', { recon, leftovers: oneMissing })).data.error, /Count what's left/);
});
test('R40 the supervisor does the day-end count', async () => {
  for (const pin of [KAVYA, RAVI]) assert.equal((await (await as(pin)).call('POST', '/api/day/eod/prepare', {})).status, 403, pin);
});
test('R41 the count sets stock to what was counted, and records the difference', async () => {
  const kavya = await as(SUNIL);
  const sheet = await kavya.ok('GET', '/api/day/eod');
  const recon = { upi: sheet.payments.byMethod.upi || 0, card: sheet.payments.byMethod.card || 0 };
  const target = sheet.products.find(p => p.stock >= 3);
  const leftovers = sheet.products.map(p => ({ product_id: p.id, counted: p.id === target.id ? p.stock - 2 : p.stock }));
  await kavya.ok('POST', '/api/day/eod/prepare', { recon, leftovers });
  assert.equal((await (await as(SUNIL)).call('POST', '/api/day/eod/approve', { pin: SUNIL })).status, 400);   // part 1: finance approves the close
  const approved = await (await as(FARAH)).ok('POST', '/api/day/eod/approve', { pin: FARAH });
  assert.ok(approved.ok);
  assert.equal(stockOf(target.id), target.stock - 2);
  assert.ok(db.prepare("SELECT 1 FROM stock_movements WHERE product_id = ? AND kind = 'count' AND qty = -2").get(target.id));
});
