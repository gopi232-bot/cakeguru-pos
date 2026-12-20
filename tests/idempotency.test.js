// Sprint 1 (R114): a money action sent twice — a double tap, or a resend after the line dropped — makes one record.
// Each test sends the same request twice with the same Idempotency-Key, as the till does, and counts the rows.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const folder = mkdtempSync(join(tmpdir(), 'cg-once-'));
process.env.DB_PATH = join(folder, 'once.sqlite');
process.env.LOG_QUIET = '1';
const { app } = await import('../server/index.js');
const { db } = await import('../server/db.js');
(await import('../scripts/sample-bakery.mjs')).loadSampleBakery();

// Made-up test PINs from the sample bakery, and two staff added below.
const OWNER = '1234', RAVI = '1111', KAVYA = '5555', NISHA = '6666', SUNIL = '8101', FARAH = '8102';
const cakePhoto = '/uploads/00000000-0000-4000-8000-000000000025.jpg';
let server, base, product, flavour, raviId;
const cookies = new Map();

async function cookieOf(pin) {
  if (!cookies.has(pin)) {
    const r = await fetch(`${base}/api/auth/pin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin }) });
    assert.ok(r.ok, 'test PIN should sign in');
    cookies.set(pin, r.headers.get('set-cookie').split(';')[0]);
  }
  return cookies.get(pin);
}
async function send(pin, path, body, key) {
  const res = await fetch(base + path, { method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', cookie: await cookieOf(pin), ...(key ? { 'idempotency-key': key } : {}) } });
  return { status: res.status, replay: res.headers.get('idempotent-replay'), data: await res.json() };
}
// The same request twice with one key: both answers succeed and match, and the second is a replay.
async function twice(pin, path, body) {
  const key = randomUUID();
  const first = await send(pin, path, body, key);
  assert.ok(first.status < 400, `${path}: ${first.status} ${JSON.stringify(first.data)}`);
  const second = await send(pin, path, body, key);
  assert.equal(second.status, first.status);
  assert.equal(second.replay, 'true', 'the second answer is the saved first answer');
  assert.deepEqual(second.data, first.data);
  return first.data;
}
const ok = async (pin, path, body) => { const r = await send(pin, path, body); assert.ok(r.status < 400, `${path}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const count = (sql, ...args) => db.prepare(sql).get(...args).n;
const inDays = n => { const d = new Date(Date.now() + n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const sale = () => ({ type: 'sale', items: [{ product_id: product.id, name: product.name, qty: 1, unit_price: product.price }], taken_by: 'Ravi', to_cashier: true });
const cake = () => ({ guest_name: 'Test Guest', guest_phone: '9000000002', date: inDays(3), time: '17:00', order_taken_by: raviId,
  flavours: [{ flavour_id: flavour, qty: 2, uom: 'kg' }], cake_type: 'Regular', message: 'Test', advance: 1000 });

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec('DELETE FROM closures');
  await ok(KAVYA, '/api/day/start', { opening_float: 500 });
  flavour = Number(db.prepare("INSERT INTO cake_flavours (name, price) VALUES ('Test sponge', 1000)").run().lastInsertRowid);
  product = db.prepare("SELECT id, name, price FROM products WHERE active = 1 AND price > 0 AND kind = 'standard' AND track_stock = 1 LIMIT 1").get();
  raviId = db.prepare("SELECT id FROM users WHERE name = 'Ravi'").get().id;
  for (const [name, roles, pin] of [['Sunil', ['supervisor'], SUNIL], ['Farah', ['finance'], FARAH]]) await ok(OWNER, '/api/staff', { name, roles, pin, active: 1 });
});
after(() => { server.close(); db.close(); rmSync(folder, { recursive: true, force: true }); });

test('a bill saved twice makes one estimate and one bill', async () => {
  const orders = count('SELECT COUNT(*) AS n FROM orders'), estimates = count('SELECT COUNT(*) AS n FROM estimates');
  const e = await twice(RAVI, '/api/orders', sale());
  assert.equal(count('SELECT COUNT(*) AS n FROM estimates'), estimates + 1);
  const bill = await twice(KAVYA, `/api/estimates/${e.id}/convert`, { payments: [{ method: 'cash', amount: e.total }] });
  assert.equal(count('SELECT COUNT(*) AS n FROM orders'), orders + 1);
  assert.equal(count('SELECT COUNT(*) AS n FROM payments WHERE order_id = ?', bill.id), 1);
});

test('a cake booking and its advance sent twice make one order and one payment', async () => {
  const orders = count('SELECT COUNT(*) AS n FROM orders');
  const o = await twice(RAVI, '/api/cake-orders', cake());
  assert.equal(count('SELECT COUNT(*) AS n FROM orders'), orders + 1);
  await twice(KAVYA, `/api/orders/${o.id}/payments`, { payments: [{ method: 'cash', amount: o.advance_due }] });
  assert.equal(count('SELECT COUNT(*) AS n FROM payments WHERE order_id = ?', o.id), 1);
});

test('a pickup settlement sent twice is settled once', async () => {
  const o = await ok(RAVI, '/api/cake-orders', cake());
  await ok(KAVYA, `/api/orders/${o.id}/payments`, { payments: [{ method: 'cash', amount: o.advance_due }] });
  const chef = db.prepare("SELECT id FROM users WHERE name LIKE 'Nisha%'").get().id;
  await ok(NISHA, `/api/cake-kitchen/${o.id}/assign`, { chef_id: chef });
  await ok(NISHA, `/api/cake-kitchen/${o.id}/prepared`, { photo: cakePhoto });
  await twice(RAVI, `/api/cake-orders/${o.id}/settle`, { weights: [2.3] });
  assert.equal(count("SELECT COUNT(*) AS n FROM order_audit WHERE order_id = ? AND action = 'settle'", o.id), 1);
  // The cashier collects the balance, which completes the pickup; a resend collects nothing more.
  const due = db.prepare('SELECT total - paid AS due FROM orders WHERE id = ?').get(o.id).due;
  assert.ok(due > 0, 'a heavier cake leaves a balance');
  const payments = count('SELECT COUNT(*) AS n FROM payments WHERE order_id = ?', o.id);
  await twice(KAVYA, `/api/orders/${o.id}/payments`, { payments: [{ method: 'cash', amount: due }] });
  assert.equal(count('SELECT COUNT(*) AS n FROM payments WHERE order_id = ?', o.id), payments + 1);
  assert.equal(db.prepare('SELECT status FROM orders WHERE id = ?').get(o.id).status, 'fulfilled');
});

test('a refund sent twice makes one return', async () => {
  const e = await ok(RAVI, '/api/orders', { ...sale(), items: [{ product_id: product.id, qty: 2 }] });
  const bill = await ok(KAVYA, `/api/estimates/${e.id}/convert`, { payments: [{ method: 'cash', amount: e.total }] });
  const line = db.prepare('SELECT id FROM order_items WHERE order_id = ?').get(bill.id).id;
  await twice(FARAH, `/api/orders/${bill.id}/return`, { reason: 'Stale', items: [{ item_id: line, qty: 1 }], refund_method: 'cash' });
  assert.equal(count('SELECT COUNT(*) AS n FROM orders WHERE return_of = ?', bill.id), 1);
});

test('a day close sent twice closes the drawer and the day once', async () => {
  await twice(KAVYA, '/api/drawer/close', { counts: {}, coins: 0, note: 'Twice test' });
  assert.equal(count("SELECT COUNT(*) AS n FROM drawer_sessions WHERE closed_at IS NOT NULL"), 1);
  const sheet = await (await fetch(`${base}/api/day/eod`, { headers: { cookie: await cookieOf(SUNIL) } })).json();
  const recon = { upi: sheet.payments.byMethod.upi || 0, card: sheet.payments.byMethod.card || 0 };
  const target = sheet.products.find(p => p.stock >= 3);
  const leftovers = sheet.products.map(p => ({ product_id: p.id, counted: p.id === target.id ? p.stock - 2 : p.stock }));
  const events = count('SELECT COUNT(*) AS n FROM day_events');
  await twice(SUNIL, '/api/day/eod/prepare', { recon, leftovers });
  await twice(FARAH, '/api/day/eod/approve', { pin: FARAH });
  assert.equal(count("SELECT COUNT(*) AS n FROM business_days WHERE status = 'closed'"), 1);
  assert.equal(count("SELECT COUNT(*) AS n FROM stock_movements WHERE product_id = ? AND kind = 'count'", target.id), 1, 'the count is applied once');
  assert.equal(count('SELECT COUNT(*) AS n FROM day_events') - events, 2, 'one prepare and one approve');
});
