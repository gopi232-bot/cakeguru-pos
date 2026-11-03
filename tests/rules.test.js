// One test per rule in docs/business-rules.md, against a synthetic SQLite file and the real API.
// A test marked `todo` names a gap in part 3 of that document: it shows up in the report but does not fail the build.
// When the gap is built, remove the `todo` so the rule stays protected.
import { createServer } from 'node:net';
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
// A biller's estimate, collected in full by the cashier: the bill it became.
const collectEstimate = async (e, method = 'cash') => (await as(KAVYA)).ok('POST', `/api/estimates/${e.id}/convert`, { payments: [{ method, amount: e.total }] });
const paidBill = async (extra = {}) => collectEstimate(await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true, ...extra })));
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
  const bill = await tara.ok('POST', '/api/orders', sale({ taken_by: 'Tara', payments: [{ method: 'cash', amount: round(product.price * 1.05) }] }));
  assert.ok(bill.invoice_no);
  assert.equal(db.prepare('SELECT taken_by FROM payments WHERE order_id = ?').get(bill.id).taken_by, 'Tara');
});
test('R1 each action is recorded under the role used', async () => {
  const e = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  const bill = await collectEstimate(e);
  assert.equal(db.prepare('SELECT role FROM payments WHERE order_id = ?').get(bill.id).role, 'cashier');
  assert.equal(bill.taken_by, 'Ravi');
  assert.equal(db.prepare('SELECT taken_by FROM payments WHERE order_id = ?').get(bill.id).taken_by, 'Kavya');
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
test('R3 a biller makes an estimate: no invoice, no sale, no KOT, and its stock is reserved', async () => {
  const before = { stock: stockOf(product.id), orders: db.prepare('SELECT COUNT(*) AS n FROM orders').get().n };
  const e = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  assert.ok(e.is_estimate);
  assert.ok(e.estimate_no > 0);
  assert.equal(e.invoice_no, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders').get().n, before.orders);
  assert.equal(stockOf(product.id), before.stock);
  const forSale = (await (await as(RAVI)).ok('GET', '/api/products')).find(p => p.id === product.id).stock;
  assert.equal(forSale, before.stock - 1);    // reserved for this estimate
  assert.ok((await (await as(KAVYA)).ok('GET', '/api/today')).estimates.some(x => x.id === e.id));
  const bill = await collectEstimate(e);
  assert.ok(bill.invoice_no, 'the tax invoice comes with the payment');
  assert.equal(bill.paid, bill.total);
  assert.equal(stockOf(product.id), before.stock - 1);
  assert.equal(bill.accepted_by, 'Kavya');
  assert.ok(!(await (await as(KAVYA)).ok('GET', '/api/today')).estimates.some(x => x.id === e.id));
  assert.equal((await (await as(KAVYA)).call('POST', `/api/estimates/${e.id}/convert`, { payments: [{ method: 'cash', amount: e.total }] })).status, 400);
});
test('R3 an estimate is collected only in full, and only by the cashier', async () => {
  const e = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  assert.equal((await (await as(RAVI)).call('POST', `/api/estimates/${e.id}/convert`, { payments: [{ method: 'cash', amount: e.total }] })).status, 403);
  assert.equal((await (await as(KAVYA)).call('POST', `/api/estimates/${e.id}/convert`, { payments: [{ method: 'cash', amount: 1 }] })).status, 400);
  await collectEstimate(e);
});
test('R3 the price on an estimate is frozen, even if an offer ends before payment', async () => {
  db.prepare("INSERT INTO discount_codes (code, name, pct, kind, active, auto) VALUES ('AUTO5', 'Auto five', 5, 'pct', 1, 1)").run();
  const e = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  assert.equal(e.discount_code, 'AUTO5');
  db.prepare("UPDATE discount_codes SET active = 0 WHERE code = 'AUTO5'").run();
  const bill = await collectEstimate(e);
  assert.equal(bill.total, e.total);
  assert.equal(bill.discount_code, 'AUTO5');
});
test('R3 due and complimentary bills go to the cashier, who accepts them (maker-checker)', async () => {
  const ravi = await as(RAVI), kavya = await as(KAVYA);
  const before = db.prepare('SELECT COUNT(*) AS n FROM orders').get().n;
  const due = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true, due_bill: { name: 'Test Due', phone: '9000000111' } }));
  assert.equal(due.kind, 'due');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders').get().n, before);
  const dueBill = await kavya.ok('POST', `/api/estimates/${due.id}/convert`, {});
  assert.equal(dueBill.bill_kind, 'due');
  assert.ok(dueBill.invoice_no);
  assert.equal(dueBill.accepted_by, 'Kavya');
  const comp = { to_cashier: true, complimentary: { reason: 'Test gift' }, override_pin: SUNIL };
  assert.equal((await ravi.call('POST', '/api/orders', sale({ ...comp, override_pin: undefined }))).status, 409);   // the supervisor still approves it first
  const est = await ravi.ok('POST', '/api/orders', sale(comp));
  assert.equal(est.kind, 'comp');
  assert.ok(!db.prepare('SELECT body FROM estimates WHERE id = ?').get(est.id).body.includes('override_pin'), 'no PIN is kept');
  const compBill = await kavya.ok('POST', `/api/estimates/${est.id}/convert`, {});
  assert.equal(compBill.bill_kind, 'comp');
  assert.equal(compBill.total, 0);
  assert.equal(compBill.override_by, 'Sunil');
  assert.equal(compBill.accepted_by, 'Kavya');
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
  const est = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true, items: [{ product_id: ice, name: 'Test scoop', qty: 1, unit_price: 80 }, { product_id: pizza, name: 'Test pizza slice', qty: 1, unit_price: 250 },
    { product_id: product.id, name: product.name, qty: 1, unit_price: product.price }] }));
  assert.equal(est.is_estimate, true);
  const before = (await (await as(RAVI)).ok('GET', '/api/kots')).length;
  const bill = await collectEstimate(est);
  const all = await (await as(RAVI)).ok('GET', '/api/kots');
  assert.equal(all.length, before + 2);    // nothing until it is paid (R37)
  const kots = all.filter(k => k.order_id === bill.id);
  assert.deepEqual(kots.map(k => [k.counter_name, k.items.map(i => i.name)]).sort(), [['Ice cream counter', ['Test scoop']], ['Pizza oven', ['Test pizza slice']]]);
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
  const bill = await collectEstimate(approved);
  assert.equal(bill.override_by, 'Meera');
  assert.match(bill.override_note, /RULE10 approved/);
});
test('R8 the supervisor approves discount codes', async () => {
  const coded = sale({ to_cashier: true, discount_code: 'RULE10', no_auto_offer: true });
  const approved = await (await as(RAVI)).ok('POST', '/api/orders', coded, SUNIL);
  assert.equal(approved.override_by, 'Sunil');
  await collectEstimate(approved);
});
test('Part 1: the supervisor never bills or takes money, not even with a PIN', async () => {
  const sunil = await as(SUNIL);
  assert.equal((await sunil.call('POST', '/api/orders', sale({ to_cashier: true }))).status, 403);
  const e = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  const pay = { payments: [{ method: 'cash', amount: e.total }] };
  assert.equal((await sunil.call('POST', `/api/estimates/${e.id}/convert`, pay)).status, 403);
  assert.equal((await (await as(RAVI)).call('POST', `/api/estimates/${e.id}/convert`, pay, SUNIL)).status, 403);
  await collectEstimate(e);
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

// ---------- Cake kitchen ----------
const nishaId = () => db.prepare("SELECT id FROM users WHERE name LIKE 'Nisha%'").get().id;
const cakePhoto = '/uploads/00000000-0000-4000-8000-000000000025.jpg';
const board = async (q = '') => (await as(NISHA)).ok('GET', `/api/cake-kitchen/board${q}`);
const inTab = (b, tab, id) => b[tab].some(c => c.id === id);
// A confirmed cake the kitchen has finished: what sales settles (R27).
const preparedCake = async (extra = {}) => {
  const id = await confirmed(extra);
  const nisha = await as(NISHA);
  await nisha.ok('POST', `/api/cake-kitchen/${id}/assign`, { chef_id: nishaId() });
  await nisha.ok('POST', `/api/cake-kitchen/${id}/prepared`, { photo: cakePhoto });
  return id;
};
test('R25 the kitchen chooses the chef and starts the cake; only a kitchen person can be the chef', async () => {
  const id = await confirmed({ date: when });
  const nisha = await as(NISHA);
  assert.ok(inTab(await board(`?from=${when}&to=${when}`), 'pending', id));
  assert.equal((await nisha.call('POST', `/api/cake-kitchen/${id}/assign`, { chef_id: raviId })).status, 400);
  const started = await nisha.ok('POST', `/api/cake-kitchen/${id}/assign`, { chef_id: nishaId() });
  assert.match(started.chef, /^Nisha/);
  const b = await board(`?from=${when}&to=${when}`);
  assert.ok(inTab(b, 'inprocess', id) && !inTab(b, 'pending', id));
  assert.ok(b.chefs.some(c => c.id === nishaId()) && !b.chefs.some(c => c.id === raviId));
});
test('R25 a cake is not prepared without being started and without its photo', async () => {
  const id = await confirmed();
  const nisha = await as(NISHA);
  assert.equal((await nisha.call('POST', `/api/cake-kitchen/${id}/prepared`, { photo: cakePhoto })).status, 400, 'not started');
  await nisha.ok('POST', `/api/cake-kitchen/${id}/assign`, { chef_id: nishaId() });
  assert.equal((await nisha.call('POST', `/api/cake-kitchen/${id}/prepared`, {})).status, 400, 'no photo');
  assert.equal((await nisha.call('POST', `/api/cake-kitchen/${id}/prepared`, { photo: 'https://elsewhere.example/a.jpg' })).status, 400, 'not one of our uploads');
  await nisha.ok('POST', `/api/cake-kitchen/${id}/prepared`, { photo: cakePhoto });
  const o = await (await as(RAVI)).ok('GET', `/api/orders/${id}`);
  assert.equal(o.status, 'ready');
  assert.equal(o.prepared_photo, cakePhoto, 'sales sees the photo');
  assert.ok(inTab(await board(), 'prepared', id));
});
test('R25 a manager cannot skip the photo by marking a cake ready', async () => {
  const id = await confirmed();
  assert.equal((await (await as(OWNER)).call('PATCH', `/api/orders/${id}`, { status: 'ready' })).status, 400);
});
test('R25 the photo can go into the cake album with a category and minimum order', async () => {
  const id = await confirmed();
  const nisha = await as(NISHA);
  await nisha.ok('POST', `/api/cake-kitchen/${id}/assign`, { chef_id: nishaId() });
  assert.equal((await nisha.call('POST', `/api/cake-kitchen/${id}/prepared`, { photo: cakePhoto, album: true })).status, 400, 'album needs a category');
  await nisha.ok('POST', `/api/cake-kitchen/${id}/prepared`, { photo: cakePhoto, album: true, category: 'Birthday R25', min_qty: 2 });
  const row = db.prepare("SELECT * FROM cake_album WHERE category = 'Birthday R25'").get();
  assert.equal(row.photo, cakePhoto);
  assert.equal(row.min_qty, 2);
  assert.ok(row.name, 'named after the flavour');
  assert.ok((await board()).categories.includes('Birthday R25'));
});
test('R25 delayed and future cakes stay on the board, and the board shows no prices or phones', async () => {
  const future = await confirmed({ date: inDays(12), guest_phone: '9000000025' });
  const late = await confirmed();
  const booked = db.prepare('SELECT pickup_date, kitchen_by FROM orders WHERE id = ?').get(late);
  db.prepare("UPDATE orders SET pickup_date = date('now','localtime','-1 day'), kitchen_by = date('now','localtime','-1 day') || ' 09:00' WHERE id = ?").run(late);
  const b = await board();
  db.prepare('UPDATE orders SET pickup_date = ?, kitchen_by = ? WHERE id = ?').run(booked.pickup_date, booked.kitchen_by, late);
  assert.ok(inTab(b, 'future', future) && !inTab(b, 'pending', future));
  assert.ok(inTab(b, 'delayed', late));
  assert.ok(!inTab(await board(`?from=${inDays(13)}`), 'future', future), 'the dates narrow Future');
  const raw = JSON.stringify(b);
  assert.ok(!raw.includes('9000000025'));
  assert.doesNotMatch(raw, /"(price|amount|total|paid|unit_price|line_total)"/);
});
test('R25 the biller cannot use the kitchen board', async () => {
  assert.equal((await (await as(RAVI)).call('GET', '/api/cake-kitchen/board')).status, 403);
  assert.equal((await (await as(RAVI)).call('POST', '/api/cake-kitchen/photo', { data_url: '' })).status, 403);
});

test('R26 the icing team and the supervisor see the same kitchen reports, with no prices or phones', async () => {
  const id = await confirmed({ date: when, guest_phone: '9000000026' });
  const nisha = await as(NISHA), sunil = await as(SUNIL);
  await nisha.ok('POST', `/api/cake-kitchen/${id}/assign`, { chef_id: nishaId() });
  await nisha.ok('POST', `/api/cake-kitchen/${id}/prepared`, { photo: cakePhoto });
  for (const kind of ['ck_orders', 'ck_flavours', 'ck_chefs', 'ck_delayed']) {
    const url = `/api/report?kind=${kind}&range=custom&from=${when}&to=${when}`;
    const mine = await nisha.ok('GET', url), theirs = await sunil.ok('GET', url);
    assert.deepEqual(theirs.tables, mine.tables, kind);
    const raw = JSON.stringify(mine.tables) + JSON.stringify(mine.kpis);
    assert.ok(!raw.includes('9000000026'), `${kind} shows the phone`);
    assert.doesNotMatch(raw, /"(price|amount|total|paid|unit_price|line_total)"|"fmt":"money"/, kind);
  }
  const orders = await nisha.ok('GET', `/api/report?kind=ck_orders&range=custom&from=${when}&to=${when}`);
  const row = orders.tables[0].rows.find(r => r.id === id);
  assert.equal(row.state, 'Prepared');
  assert.match(row.chef, /^Nisha/);
  const chefs = await nisha.ok('GET', `/api/report?kind=ck_chefs&range=custom&from=${when}&to=${when}`);
  assert.ok(chefs.tables[0].rows.find(r => /^Nisha/.test(r.chef)).prepared >= 1);
});
test('R26 late means past the kitchen deadline', async () => {
  const id = await confirmed({ date: when });
  const nisha = await as(NISHA);
  await nisha.ok('POST', `/api/cake-kitchen/${id}/assign`, { chef_id: nishaId() });
  await nisha.ok('POST', `/api/cake-kitchen/${id}/prepared`, { photo: cakePhoto });
  const booked = db.prepare('SELECT kitchen_by FROM orders WHERE id = ?').get(id);
  db.prepare("UPDATE orders SET kitchen_by = date('now','localtime','-1 day') || ' 09:00' WHERE id = ?").run(id);
  const delayed = await nisha.ok('GET', `/api/report?kind=ck_delayed&range=custom&from=${when}&to=${when}`);
  db.prepare('UPDATE orders SET kitchen_by = ? WHERE id = ?').run(booked.kitchen_by, id);
  const row = delayed.tables[0].rows.find(r => r.id === id);
  assert.equal(row.on_time, 'Late');
  assert.ok(row.late > 0);
});
test('R26 a biller or cashier does not get the kitchen reports, and the icing team gets no others', async () => {
  for (const pin of [RAVI, KAVYA]) assert.equal((await (await as(pin)).call('GET', '/api/report?kind=ck_orders&range=today')).status, 403, pin);
  const nisha = await as(NISHA);
  for (const kind of ['summary', 'cash_payments', 'cash_dues']) assert.equal((await nisha.call('GET', `/api/report?kind=${kind}&range=today`)).status, 403, kind);
  assert.equal((await (await as(SUNIL)).call('GET', '/api/report?kind=summary&range=today')).status, 403);
});

// ---------- Cake pickup ----------
test('R20 settling changes only the weight and add-ons', async () => {
  const id = await preparedCake();
  const before = db.prepare('SELECT customer_id, pickup_date, pickup_window, paid FROM orders WHERE id = ?').get(id);
  const after = await (await as(RAVI)).ok('POST', `/api/cake-orders/${id}/settle`, { weights: [2.3] });
  const line = after.items.find(i => i.details?.kind === 'cake');
  assert.equal(line.details.weight, 2.3);
  assert.equal(line.details.booked_weight, 2);
  assert.equal(line.details.message, 'Happy Birthday Asha');
  assert.deepEqual(db.prepare('SELECT customer_id, pickup_date, pickup_window, paid FROM orders WHERE id = ?').get(id), before);
});
test('R21 the booked rate stays after a price change; a new add-on uses today\'s price', async () => {
  const id = await preparedCake();
  db.prepare('UPDATE cake_flavours SET price = 1500 WHERE id = ?').run(flavour);
  db.prepare('UPDATE cake_addons SET price = 200 WHERE id = ?').run(topper);
  const after = await (await as(RAVI)).ok('POST', `/api/cake-orders/${id}/settle`, { weights: [2], addons: [{ addon_id: topper, qty: 1 }] });
  db.prepare('UPDATE cake_flavours SET price = 1000 WHERE id = ?').run(flavour);
  db.prepare('UPDATE cake_addons SET price = 150 WHERE id = ?').run(topper);
  assert.equal(after.items.find(i => i.details?.kind === 'cake').unit_price, 2000);
  assert.equal(after.items.find(i => i.name === 'Test topper').unit_price, 200);
});
test('R22 per-kg add-ons follow the final weight', async () => {
  const id = await preparedCake({ addons: [{ addon_id: fondant }] });
  const after = await (await as(RAVI)).ok('POST', `/api/cake-orders/${id}/settle`, { weights: [2.5] });
  assert.equal(after.items.find(i => i.name === 'Test fondant').qty, 2.5);
});
test('R23 R27 settlement sends the final bill to the cashier; collecting it makes the invoice and hands over', async () => {
  const id = await preparedCake();
  const ravi = await as(RAVI);
  assert.ok((await ravi.ok('GET', '/api/today')).cakes_ready.some(c => c.id === id), 'waits for settlement');
  assert.ok(!(await waiting()).some(a => a.id === id), 'not at the cashier yet');
  const settled = await ravi.ok('POST', `/api/cake-orders/${id}/settle`, { weights: [2], addons: [{ addon_id: topper, qty: 1 }] });
  assert.ok(settled.cake_settled_at);
  assert.equal(settled.cake_settled_by, 'Ravi');
  assert.ok(!(await ravi.ok('GET', '/api/today')).cakes_ready.some(c => c.id === id));
  assert.ok(!db.prepare('SELECT invoice_no FROM orders WHERE id = ?').get(id).invoice_no);
  const row = (await waiting()).find(a => a.id === id);
  assert.ok(row);
  await collect(id, round(row.total - row.paid - 1), 'upi');
  assert.equal(db.prepare('SELECT status FROM orders WHERE id = ?').get(id).status, 'ready', 'part paid stays at the cashier');
  const paid = await collect(id, 1, 'cash');
  assert.equal(paid.status, 'fulfilled');
  assert.ok(paid.invoice_no);
  assert.ok(!(await waiting()).some(a => a.id === id));
});
test('R27 a cake is settled only after the kitchen prepares it, and leaves only after settlement', async () => {
  const id = await confirmed();
  const ravi = await as(RAVI);
  assert.equal((await ravi.call('POST', `/api/cake-orders/${id}/settle`, { weights: [2] })).status, 400, 'not prepared');
  const nisha = await as(NISHA);
  await nisha.ok('POST', `/api/cake-kitchen/${id}/assign`, { chef_id: nishaId() });
  await nisha.ok('POST', `/api/cake-kitchen/${id}/prepared`, { photo: cakePhoto });
  assert.equal((await ravi.call('POST', `/api/orders/${id}/to-cashier`)).status, 400, 'cashier before settlement');
  assert.equal((await ravi.call('POST', `/api/orders/${id}/fulfill`, { override_pin: OWNER })).status, 400, 'hand over before settlement');
  await ravi.ok('POST', `/api/cake-orders/${id}/settle`, { weights: [2] });
  assert.equal(db.prepare('SELECT cashier_pending FROM orders WHERE id = ?').get(id).cashier_pending, 1, 'the same weight still settles');
  assert.equal((await ravi.call('PATCH', `/api/orders/${id}`, { status: 'open' })).status, 400, 'cannot go back after settlement');
});
test('R27 a cake sent to the cashier before settlement stays off the cashier list until it is settled', async () => {
  const id = await preparedCake();
  db.prepare('UPDATE orders SET cashier_pending = 1 WHERE id = ?').run(id);
  assert.ok(!(await waiting()).some(a => a.id === id));
  assert.ok((await (await as(RAVI)).ok('GET', '/api/today')).cakes_ready.some(c => c.id === id));
  await (await as(RAVI)).ok('POST', `/api/cake-orders/${id}/settle`, { weights: [2] });
  assert.ok((await waiting()).some(a => a.id === id));
});
test('R27 the final bill can be seen before it is sent, and seeing it changes nothing', async () => {
  const id = await preparedCake();
  const before = JSON.stringify(db.prepare('SELECT total, paid, cake_settled_at, cashier_pending FROM orders WHERE id = ?').get(id));
  const p = await (await as(RAVI)).ok('POST', `/api/cake-orders/${id}/settle`, { weights: [2.5], preview: true });
  assert.ok(p.total > 0 && p.balance === round(p.total - p.paid));
  assert.equal(JSON.stringify(db.prepare('SELECT total, paid, cake_settled_at, cashier_pending FROM orders WHERE id = ?').get(id)), before);
  const real = await (await as(RAVI)).ok('POST', `/api/cake-orders/${id}/settle`, { weights: [2.5] });
  assert.equal(real.total, p.total, 'the bill is what was shown');
});
test('R27 an advance that covers the bill finishes at settlement; a bigger one when the cashier gives back', async () => {
  const exact = await preparedCake();
  const bill = (await (await as(RAVI)).ok('POST', `/api/cake-orders/${exact}/settle`, { weights: [2], preview: true })).balance;
  await collect(exact, bill);
  const done = await (await as(RAVI)).ok('POST', `/api/cake-orders/${exact}/settle`, { weights: [2] });
  assert.equal(done.status, 'fulfilled');
  assert.ok(done.invoice_no);
  const over = await preparedCake();
  const waits = await (await as(RAVI)).ok('POST', `/api/cake-orders/${over}/settle`, { weights: [0.5] });
  assert.equal(waits.status, 'ready');
  assert.ok(waits.refund_due > 0);
  assert.equal((await (await as(KAVYA)).ok('POST', `/api/orders/${over}/refund-out`, { method: 'cash' })).status, 'fulfilled');
});
test('R27 a settled delivery stays ready for the rider; an unsettled one is not on Dispatch', async () => {
  const id = await preparedCake({ fulfillment: 'delivery', delivery_address: '5 Rider Road', recipient_name: 'Asha Rao', recipient_phone: '9000000099' });
  const owner = await as(OWNER);
  assert.ok(!(await owner.ok('GET', '/api/dispatch')).some(d => d.id === id));
  const settled = await (await as(RAVI)).ok('POST', `/api/cake-orders/${id}/settle`, { weights: [2] });
  assert.ok((await owner.ok('GET', '/api/dispatch')).some(d => d.id === id));
  assert.equal((await collect(id, round(settled.total - settled.paid))).status, 'ready');
});
test('R24 an advance above the final bill goes back, recorded', async () => {
  const id = await preparedCake();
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
  const id = await preparedCake();
  const ravi = await as(RAVI);
  assert.equal((await ravi.call('POST', `/api/cake-orders/${id}/settle`, { weights: [0.5], refund_method: 'cash' })).status, 403);
  await ravi.ok('POST', `/api/cake-orders/${id}/settle`, { weights: [0.5] });
  assert.equal((await ravi.call('POST', `/api/orders/${id}/refund-out`, { method: 'cash' })).status, 403);
  await (await as(KAVYA)).ok('POST', `/api/orders/${id}/refund-out`, { method: 'cash' });
});

// ---------- Rounding ----------
const whole = n => assert.equal(n, Math.round(n), `${n} is not in whole rupees`);
test('R28 every bill is in whole rupees, with its round-off kept', async () => {
  db.prepare('UPDATE cake_flavours SET price = 1033 WHERE id = ?').run(flavour);
  const booked = await book({ flavours: [{ flavour_id: flavour, qty: 1.37, uom: 'kg' }], advance: 700.2 });
  db.prepare('UPDATE cake_flavours SET price = 1000 WHERE id = ?').run(flavour);
  whole(booked.total);
  assert.equal(booked.advance_due, 701, 'the advance rounds up');
  const exact = round(booked.subtotal - booked.discount + (booked.tax_inclusive ? 0 : booked.tax) + booked.delivery_charge);
  assert.notEqual(exact, booked.total, 'this bill needed rounding');
  assert.equal(round(booked.total - exact), booked.round_off);
});
test('R28 settlement and walk-in bills are rounded too', async () => {
  const id = await preparedCake();
  const ravi = await as(RAVI);
  const p = await ravi.ok('POST', `/api/cake-orders/${id}/settle`, { weights: [2.333], preview: true });
  whole(p.total);
  assert.ok(Math.abs(p.round_off) <= 0.5);
  const settled = await ravi.ok('POST', `/api/cake-orders/${id}/settle`, { weights: [2.333] });
  assert.equal(settled.total, p.total);
  assert.equal(settled.round_off, p.round_off);
  whole((await paidBill()).total);
});
test('R28 returns are in whole rupees and never more than is left on the bill', async () => {
  const bill = await paidBill({ items: [{ product_id: product.id, qty: 3 }] });
  const line = db.prepare('SELECT id FROM order_items WHERE order_id = ?').get(bill.id).id;
  const finance = await financeOnDash();
  let back = 0;
  for (let i = 0; i < 3; i++) {
    const r = (await finance('POST', `/api/orders/${bill.id}/return`, { reason: 'Stale', items: [{ item_id: line, qty: 1 }], refund_method: 'cash' })).data;
    const row = db.prepare('SELECT total FROM orders WHERE return_of = ? ORDER BY id DESC LIMIT 1').get(bill.id);
    whole(row.total);
    back -= row.total;
    assert.ok(r);
  }
  assert.ok(back <= bill.total);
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
  const bill = await paidBill();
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
  const id = await preparedCake();
  const start = await zReport();
  await (await as(RAVI)).ok('POST', `/api/cake-orders/${id}/settle`, { weights: [0.5] });
  assert.equal((await zReport()).cash.expected, start.cash.expected);   // nothing has left the drawer yet
  const back = await (await as(KAVYA)).ok('POST', `/api/orders/${id}/refund-out`, { method: 'cash' });
  assert.equal(round(start.cash.expected - (await zReport()).cash.expected), round(1000 - back.paid));
});
test('R33 billers and cashiers cannot refund an issued bill', async () => {
  const bill = await paidBill();
  const line = db.prepare('SELECT id FROM order_items WHERE order_id = ?').get(bill.id).id;
  const body = { reason: 'Stale', items: [{ item_id: line, qty: 1 }], refund_method: 'cash' };
  assert.equal((await (await as(RAVI)).call('POST', `/api/orders/${bill.id}/return`, body)).status, 403);
  assert.equal((await (await as(KAVYA)).call('POST', `/api/orders/${bill.id}/return`, body)).status, 403);
});
test('R33 the finance manager does refunds, with a reason', async () => {
  const bill = await paidBill();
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
test('R35 the cashier voids an estimate with a reason and no PIN; a biller cannot', async () => {
  const kavya = await as(KAVYA), ravi = await as(RAVI);
  const start = (await ravi.ok('GET', '/api/products')).find(p => p.id === product.id).stock;
  const e = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true }));
  assert.equal((await ravi.call('POST', `/api/estimates/${e.id}/void`, { reason: 'x' })).status, 403);
  assert.equal((await kavya.call('POST', `/api/estimates/${e.id}/void`, {})).status, 400);
  await kavya.ok('POST', `/api/estimates/${e.id}/void`, { reason: 'Customer does not want it' });
  assert.equal((await ravi.ok('GET', '/api/products')).find(p => p.id === product.id).stock, start);   // the reservation is gone
  const row = db.prepare('SELECT status, reason, decided_by FROM estimates WHERE id = ?').get(e.id);
  assert.deepEqual({ ...row }, { status: 'voided', reason: 'Customer does not want it', decided_by: 'Kavya' });
  assert.ok((await (await as(FARAH)).ok('GET', '/api/report?kind=estimates')).tables[0].rows.some(r => r.reason === 'Customer does not want it'));
});
test('R36 the cashier returns an estimate; the biller changes it and it goes back under the same number', async () => {
  const kavya = await as(KAVYA), ravi = await as(RAVI);
  const e = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true }));
  assert.equal((await ravi.call('POST', `/api/estimates/${e.id}/return`, { reason: 'x' })).status, 403);
  assert.equal((await kavya.call('POST', `/api/estimates/${e.id}/return`, {})).status, 400);
  const back = await kavya.ok('POST', `/api/estimates/${e.id}/return`, { reason: 'Wants two' });
  assert.ok(!(await kavya.ok('GET', '/api/today')).estimates.some(x => x.id === e.id));
  const held = (await ravi.ok('GET', '/api/held-carts')).find(x => x.id === back.held_id);
  assert.match(held.label, /Back from cashier.*Wants two/);
  assert.equal(held.held_by, 'Ravi');
  assert.match((await (await as(SUNIL)).call('POST', '/api/day/eod/prepare', {})).data.error, /held/i);   // R6 sees it too
  const { cart } = await ravi.ok('POST', `/api/held-carts/${back.held_id}/resume`);
  assert.equal(cart.replaces_estimate, e.id);
  assert.ok((await ravi.ok('GET', '/api/held-carts')).some(x => x.id === back.held_id), 'stays listed, so clearing the cart cannot lose it');
  const again = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true, items: [{ ...cart.lines[0], qty: 2 }], replaces_estimate: e.id }));
  assert.equal(again.estimate_no, e.estimate_no);
  assert.equal(again.id, e.id);
  assert.ok(again.total > e.total);
  assert.ok(!(await ravi.ok('GET', '/api/held-carts')).some(x => x.id === back.held_id));
  assert.match((await ravi.call('POST', '/api/orders', sale({ to_cashier: true, replaces_estimate: e.id }))).data.error, /already sent/);
  const bill = await collectEstimate(again);
  assert.equal(bill.items[0].qty, 2);
});
test('R36 deleting a returned estimate voids it, with its reason', async () => {
  const ravi = await as(RAVI);
  const e = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true }));
  const back = await (await as(KAVYA)).ok('POST', `/api/estimates/${e.id}/return`, { reason: 'Changing it' });
  await ravi.ok('DELETE', `/api/held-carts/${back.held_id}`, { reason: 'Customer left' });
  const row = db.prepare('SELECT status, reason FROM estimates WHERE id = ?').get(e.id);
  assert.deepEqual({ ...row }, { status: 'voided', reason: 'Customer left' });
});
// R37: the kitchen hears about a bill only once it is paid.
const scoops = qty => { const ice = db.prepare("SELECT id, name, price FROM products WHERE name = 'Test scoop'").get(); return [{ product_id: ice.id, name: ice.name, qty, unit_price: ice.price }]; };
const kotsOf = id => db.prepare('SELECT kind, items, voided_at FROM kots WHERE order_id = ? ORDER BY id').all(id).map(k => ({ kind: k.kind, qty: JSON.parse(k.items)[0].qty, voided: !!k.voided_at }));
const until = async check => { for (let i = 0; i < 100; i++) { if (check()) return true; await new Promise(r => setTimeout(r, 20)); } return false; };
test('R37 no KOT on an estimate, however it ends; one on payment', async () => {
  const ravi = await as(RAVI), kavya = await as(KAVYA);
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM kots').get().n;
  const before = count();
  const e = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true, items: scoops(2) }));
  assert.equal(count(), before);
  await kavya.ok('POST', `/api/estimates/${e.id}/void`, { reason: 'Changed mind' });
  assert.equal(count(), before);
  const bill = await paidBill({ items: scoops(2) });
  assert.deepEqual(kotsOf(bill.id), [{ kind: 'new', qty: 2, voided: false }]);
});
test('R37 cancelling a paid bill the kitchen has needs a supervisor, and sends a cancel KOT', async () => {
  const bill = await paidBill({ items: scoops(1) });
  const body = { status: 'cancelled', cancel_reason: 'Wrong customer', kitchen_made: false };
  assert.equal((await (await as(KAVYA)).call('PATCH', `/api/orders/${bill.id}`, body)).status, 403);
  await (await as(SUNIL)).ok('PATCH', `/api/orders/${bill.id}`, body);
  assert.deepEqual(kotsOf(bill.id), [{ kind: 'new', qty: 1, voided: true }, { kind: 'cancel', qty: 1, voided: false }]);
  assert.deepEqual((await (await as(RAVI)).ok('GET', '/api/kots')).filter(k => k.order_id === bill.id).map(k => k.kind), ['cancel']);
});
test('R37 a kitchen section can have its own printer, and a failure shows on the KOT', async t => {
  const owner = await as(OWNER);
  const c = db.prepare("SELECT id, name, categories FROM kitchen_counters WHERE name = 'Ice cream counter'").get();
  const update = printer => owner.call('PUT', `/api/kitchen-counters/${c.id}`, { name: c.name, categories: JSON.parse(c.categories), printer });
  assert.equal((await update('8.8.8.8')).status, 400);   // only this shop's own network
  const got = [];
  const printer = createServer(sock => sock.on('data', d => got.push(d.toString('latin1'))));
  await new Promise(r => printer.listen(0, '127.0.0.1', r));
  t.after(() => printer.close());
  const { port } = printer.address();
  assert.equal((await update(`127.0.0.1:${port}`)).status, 200);
  const est = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true, items: scoops(1) }));
  await new Promise(r => setTimeout(r, 50));
  assert.equal(got.length, 0, 'an estimate prints nothing in the kitchen');
  await collectEstimate(est);
  assert.ok(await until(() => got.join('').includes('Test scoop')));
  assert.match(got.join(''), /KOT \d+/);
  await new Promise(r => printer.close(r));
  const bill = await paidBill({ items: scoops(1) });    // the printer is gone now
  assert.ok(await until(() => db.prepare('SELECT print_error FROM kots WHERE order_id = ?').get(bill.id)?.print_error));
  assert.ok((await (await as(RAVI)).ok('GET', '/api/kots')).find(k => k.order_id === bill.id).print_error);
  assert.equal((await update('')).status, 200);
});
test('R38 finance gives a biller the cashier role for the rush, and they collect in one step', async () => {
  const farah = await as(FARAH), ravi = await as(RAVI);
  const id = db.prepare("SELECT id FROM users WHERE name = 'Ravi'").get().id;
  assert.equal((await ravi.call('POST', `/api/rush-cashiers/${id}`, { on: true })).status, 403);
  const money = [{ method: 'cash', amount: round(product.price * 1.05) }];
  assert.equal((await ravi.call('POST', '/api/orders', sale({ payments: money }))).status, 403);
  assert.ok((await farah.ok('POST', `/api/rush-cashiers/${id}`, { on: true })).find(u => u.id === id).on);
  const bill = await ravi.ok('POST', '/api/orders', sale({ payments: money }));
  assert.ok(bill.invoice_no);
  assert.equal(bill.paid, bill.total);
  assert.ok(!(await farah.ok('POST', `/api/rush-cashiers/${id}`, { on: false })).find(u => u.id === id).on);
  assert.equal((await ravi.call('POST', '/api/orders', sale({ payments: money }))).status, 403);
  const kavya = db.prepare("SELECT id FROM users WHERE name = 'Kavya'").get().id;
  assert.equal((await farah.call('POST', `/api/rush-cashiers/${kavya}`, { on: false })).status, 400);   // not a biller
});
// A due bill the cashier has accepted.
const dueBill = async (name = 'Test Due') => (await as(KAVYA)).ok('POST', `/api/estimates/${(await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true, due_bill: { name, phone: '9000000111' } }))).id}/convert`, {});
// Finance signed in on the dashboard: the only place a due bill is settled.
async function financeOnDash() {
  const farah = db.prepare("SELECT id FROM users WHERE name = 'Farah'").get().id;
  await (await as(OWNER)).ok('PUT', `/api/staff/${farah}`, { name: 'Farah', roles: ['finance'], active: 1, login: 'farah@rules.test', password: 'rules-test-pass' });
  const r = await fetch(`${base}/api/auth/dash/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-cg-app': 'dash' }, body: JSON.stringify({ login: 'farah@rules.test', password: 'rules-test-pass' }) });
  assert.ok(r.ok, 'Farah should sign in to the dashboard');
  const cookie = r.headers.get('set-cookie').split(';')[0];
  return async (method, path, body) => { const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-cg-app': 'dash', cookie }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: res.status, data: await res.json() }; };
}
test('R39 only finance settles a due bill, on the dashboard; the cashier only accepts it', async () => {
  const kavya = await as(KAVYA), ravi = await as(RAVI), farahPos = await as(FARAH);
  const estimate = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true, due_bill: { name: 'No Money', phone: '9000000112' } }));
  const noMoney = await kavya.ok('POST', `/api/estimates/${estimate.id}/convert`, { payments: [{ method: 'cash', amount: estimate.total }] });
  assert.equal(noMoney.paid, 0, 'accepting takes no money, even if sent');
  const o = await dueBill();
  const pay = { payments: [{ method: 'cash', amount: 1 }] };
  assert.equal((await kavya.call('POST', `/api/orders/${o.id}/payments`, pay)).status, 400);
  assert.equal((await kavya.call('POST', `/api/orders/${o.id}/payment-requests`, { amount: 1 })).status, 400);
  assert.equal((await kavya.call('POST', `/api/due-bills/${o.id}/settle`, pay)).status, 403);
  assert.equal((await kavya.call('GET', '/api/due-bills')).status, 403);
  assert.equal((await farahPos.call('POST', `/api/due-bills/${o.id}/settle`, pay)).status, 400, 'finance at a till is refused too');
  assert.equal('dues' in await kavya.ok('GET', '/api/today'), false);

  const finance = await financeOnDash();
  assert.equal((await finance('POST', `/api/due-bills/${o.id}/settle`, { payments: [{ method: 'gift', ref: 'GC1', amount: 1 }] })).status, 400);
  assert.equal((await finance('POST', `/api/due-bills/${o.id}/settle`, { payments: [{ method: 'cash', amount: o.total + 1 }] })).status, 400);
  const before = (await zReport()).cash.expected;
  const part = (await finance('POST', `/api/due-bills/${o.id}/settle`, pay)).data;
  assert.equal(part.paid, 1);
  assert.ok((await finance('POST', `/api/orders/${o.id}/printed`, {})).status < 400, 'finance prints the receipt');
  assert.ok(!part.settled_at, 'part paid stays open');
  const row = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(o.id);
  assert.equal(row.finance_settled, 1);
  assert.equal(row.drawer_session_id, null);
  assert.equal(row.taken_by, 'Farah');
  assert.equal(row.role, 'finance');
  assert.equal((await zReport()).cash.expected, before, "finance's cash stays out of the cashier's drawer");
  assert.ok(!(await kavya.ok('GET', '/api/today')).payments_today.some(p => p.order_id === o.id));
  assert.equal((await kavya.call('POST', `/api/payments/${row.id}/method`, { method: 'upi', reason: 'x' })).status, 400);

  const today = inDays(0);
  const list = async q => (await finance('GET', `/api/due-bills?${new URLSearchParams(q)}`)).data;
  assert.ok((await list({ range: 'today' })).bills.some(b => b.order_id === o.id));
  assert.ok(!(await list({ from: inDays(-5), to: inDays(-4) })).bills.some(b => b.order_id === o.id), 'searched by day');
  assert.ok((await list({ from: today, to: today, q: o.invoice_no })).bills.some(b => b.order_id === o.id));
  assert.ok((await list({ range: 'today' })).received.some(p => p.order_id === o.id && p.amount === 1));
  const done = (await finance('POST', `/api/due-bills/${o.id}/settle`, { payments: [{ method: 'upi', amount: round(o.total - 1) }] })).data;
  assert.equal(done.settled_by, 'Farah');
  assert.ok(!(await list({ range: 'today' })).bills.some(b => b.order_id === o.id));
  assert.ok((await list({ range: 'today', state: 'settled' })).bills.some(b => b.order_id === o.id));
  assert.equal((await finance('POST', `/api/due-bills/${o.id}/settle`, pay)).status, 400);
  const report = (await finance('GET', `/api/report?kind=due_received&range=today`)).data;
  assert.ok(report.tables[0].rows.some(r => r.order_id === o.id), 'a due bill settled the same day is counted');
});
test('R39 the cashier reads their own shop\'s reports; a biller does not', async () => {
  const kavya = await as(KAVYA), ravi = await as(RAVI);
  const o = await dueBill('Report Due');
  const paid = await paidBill();
  const dues = await kavya.ok('GET', `/api/report?kind=cash_dues&range=today&state=pending&q=${encodeURIComponent('Report Due')}`);
  assert.ok(dues.tables[0].rows.some(r => r.order_id === o.id));
  assert.equal((await kavya.ok('GET', `/api/report?kind=cash_dues&from=${inDays(-5)}&to=${inDays(-4)}&q=${encodeURIComponent('Report Due')}`)).tables[0].rows.length, 0);
  const pays = await kavya.ok('GET', '/api/report?kind=cash_payments&range=today&method=cash');
  assert.ok(pays.tables[1].rows.some(r => r.order_id === paid.id));
  const day = await kavya.ok('GET', '/api/report?kind=cash_day&range=today');
  assert.ok(day.tables[0].rows[0].net > 0);
  const drawers = await kavya.ok('GET', '/api/report?kind=cash_drawers&range=today');
  assert.ok(drawers.tables[0].rows.length && drawers.tables[0].columns.some(c => c.key === 'expected'));
  assert.equal((await ravi.call('GET', '/api/report?kind=cash_day&range=today')).status, 403);
  assert.equal((await kavya.call('GET', '/api/report?kind=summary&range=today')).status, 403, 'not the back-office reports');
  assert.equal((await kavya.call('GET', '/api/report.xlsx?kind=cash_day&range=today')).status === 200, false, 'no downloads');
});
test('R31 the Z report shows total sales, and the difference from the money taken adds up', async () => {
  const start = await zReport();
  const bill = await paidBill();
  const due = await dueBill('Z Due');
  const advance = await book();
  await collect(advance.id, advance.advance_due);
  const z = await zReport();
  assert.equal(round(z.sales.total - start.sales.total), round(bill.total + due.total), 'a due bill is a sale; an advance is not');
  assert.equal(z.sales.walkin.n - start.sales.walkin.n, 2);
  assert.equal(z.sales.taken, round(z.by_method.reduce((a, m) => a + m.net, 0)));
  assert.equal(z.sales.difference, round(z.sales.taken - z.sales.total));
  assert.equal(round(z.sales.why.reduce((a, x) => a + x.amount, 0)), z.sales.difference, 'every rupee of the difference is explained');
  assert.ok(z.sales.why.some(x => x.label.startsWith('Due bills') && x.amount <= -due.total));
  assert.ok(z.sales.why.some(x => x.label === 'Advances received' && x.amount >= advance.advance_due));
  const finance = await financeOnDash();
  await finance('POST', `/api/due-bills/${due.id}/settle`, { payments: [{ method: 'cash', amount: due.total }] });
  assert.deepEqual((await zReport()).sales, z.sales, "finance settling later doesn't change the drawer's report");
});
test('R36 the cashier changes the payment mode and sees the day\'s payments; the biller does neither', async () => {
  const kavya = await as(KAVYA), ravi = await as(RAVI);
  const bill = await paidBill();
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
test('R35 End of Day is blocked while an estimate waits at the cashier', async () => {
  const e = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  const sunil = await as(SUNIL);
  assert.match((await sunil.call('POST', '/api/day/eod/prepare', {})).data.error, /estimate.*cashier/i);
  await (await as(KAVYA)).ok('POST', `/api/estimates/${e.id}/void`, { reason: 'Customer walked away' });
  assert.doesNotMatch((await sunil.call('POST', '/api/day/eod/prepare', {})).data.error || '', /estimate/i);
});

// ---------- Stock ----------
test('R42 made-to-order items take no stock', async () => {
  const id = Number(db.prepare("INSERT INTO products (code, name, category, price, track_stock, stock, online_enabled, gst_rate) VALUES (9003, 'Test sundae', 'Test ice', 160, 0, 0, 0, 5)").run().lastInsertRowid);
  await paidBill({ items: [{ product_id: id, name: 'Test sundae', qty: 2, unit_price: 160 }] });
  assert.equal(stockOf(id), 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stock_movements WHERE product_id = ?').get(id).n, 0);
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
test('R43 a cancelled paid bill: what the kitchen made is wastage, what it did not make goes back', async () => {
  const milk = Number(db.prepare("INSERT INTO materials (name, unit, cost) VALUES ('Test milk', 'l', 50)").run().lastInsertRowid);
  const scoop = scoops(1)[0].product_id, sunil = await as(SUNIL);
  await (await as(PREM)).ok('PUT', '/api/inv/recipes', { product_id: scoop, items: [{ material_id: milk, qty: 0.5 }] });
  const stock = () => db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM material_stock WHERE material_id = ?').get(milk).q;
  const wasted = () => db.prepare("SELECT COALESCE(SUM(qty), 0) AS q FROM material_moves WHERE material_id = ? AND kind = 'waste'").get(milk).q;
  const cancel = (id, made) => sunil.call('PATCH', `/api/orders/${id}`, { status: 'cancelled', cancel_reason: 'Customer left', kitchen_made: made });

  const notMade = await paidBill({ items: scoops(2) });
  assert.equal(stock(), -1);
  assert.equal((await sunil.ok('GET', `/api/orders/${notMade.id}`)).kitchen_has, true);
  assert.equal((await cancel(notMade.id)).status, 400, 'the answer is compulsory');
  assert.equal(stock(), -1);
  assert.equal((await cancel(notMade.id, false)).status, 200);
  assert.equal(stock(), 0, 'not made: the ingredients go back');
  assert.equal(wasted(), 0);

  const made = await paidBill({ items: scoops(2) });
  assert.equal((await cancel(made.id, true)).status, 200);
  assert.equal(stock(), -1, 'made: the ingredients stay used');
  assert.equal(wasted(), -1);
  const report = await (await as(OWNER)).ok('GET', `/api/report?kind=inv_wastage&from=${inDays(0)}&to=${inDays(0)}`);
  assert.ok(report.tables[1].rows.some(r => r.name === 'Test milk' && r.qty === 1 && r.value === 50 && /bill cancelled/i.test(r.reason)));
  const said = db.prepare("SELECT order_id, item FROM order_audit WHERE action = 'kitchen_made' AND order_id IN (?, ?) ORDER BY id").all(notMade.id, made.id);
  assert.deepEqual(said.map(a => a.item.split(':')[0]), ['Not made', 'Already made']);

  const ravi = await as(RAVI);
  const tab = await ravi.ok('POST', '/api/tabs', { label: 'R43' });
  await ravi.ok('POST', `/api/tabs/${tab.id}/items`, { items: scoops(1) });
  const tabBill = await ravi.ok('POST', `/api/tabs/${tab.id}/bill`, { to_cashier: true });
  assert.equal(tabBill.kitchen_has, true, 'a table bill has reached the kitchen too');
  assert.equal((await cancel(tabBill.id)).status, 400);
  assert.equal((await cancel(tabBill.id, false)).status, 200);

  const shelf = await paidBill();   // no kitchen item: nothing to ask
  assert.equal((await sunil.ok('GET', `/api/orders/${shelf.id}`)).kitchen_has, false);
  assert.equal((await sunil.call('PATCH', `/api/orders/${shelf.id}`, { status: 'cancelled', cancel_reason: 'Wrong item' })).status, 200);

  db.prepare('DELETE FROM recipes WHERE product_id = ?').run(scoop);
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
