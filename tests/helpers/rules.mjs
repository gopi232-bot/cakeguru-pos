// Shared by the rule tests (tests/rules-*.test.js): the made-up bakery on a temporary database, signed-in people and the
// steps most tests start with. Each test file gets its own database and its own copy of all this.
import { createServer } from 'node:net';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const folder = mkdtempSync(join(tmpdir(), 'cg-rules-'));
process.env.DB_PATH = join(folder, 'rules.sqlite');
export const { app } = await import('../../server/index.js');
export const { db } = await import('../../server/db.js');
(await import('../../scripts/sample-bakery.mjs')).loadSampleBakery();

export const OWNER = '1234',
  MEERA = '2222',
  RAVI = '1111',
  KAVYA = '5555',
  NISHA = '6666',
  SUNIL = '8101',
  FARAH = '8102',
  PREM = '8103',
  PARVATI = '8104',
  MANI = '8105',
  BINA = '8106';
export const round = v => Math.round(v * 100) / 100;
// A date n days ahead, moved on past any seeded closure such as Diwali, so bookings don't fail on the calendar.
export const inDays = n => {
  for (let i = n; ; i++) {
    const d = new Date(Date.now() + i * 86400000),
      iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (i < 1 || !db.prepare('SELECT 1 FROM closures WHERE ? BETWEEN start_date AND end_date').get(iso)) return iso;
  }
};
export const when = inDays(3);

export let server, base, flavour, plainFlavour, fondant, topper, atOrder, product, raviId;
export const sessions = new Map();

// One signed-in person; each call returns { status, data } and never throws on a refusal.
export async function as(pin) {
  if (sessions.has(pin)) return sessions.get(pin);
  const r = await fetch(`${base}/api/auth/pin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin }) });
  assert.ok(r.ok, `PIN ${pin} should sign in`);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, body, approverPin) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', cookie, ...(approverPin ? { 'x-manager-pin': approverPin } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };
  const person = {
    call,
    cookie,
    ok: async (method, path, body, approverPin) => {
      const r2 = await call(method, path, body, approverPin);
      assert.ok(r2.status < 400, `${method} ${path}: ${r2.status} ${JSON.stringify(r2.data)}`);
      return r2.data;
    },
  };
  sessions.set(pin, person);
  return person;
}
export const sale = (extra = {}) => ({
  type: 'sale',
  items: [{ product_id: product.id, name: product.name, qty: 1, unit_price: product.price }],
  taken_by: 'Ravi',
  ...extra,
});
export const cake = (extra = {}) => ({
  guest_name: 'Asha Rao',
  guest_phone: '9000000002',
  date: when,
  time: '17:00',
  order_taken_by: raviId,
  flavours: [{ flavour_id: flavour, qty: 2, uom: 'kg' }],
  cake_type: 'Regular',
  message: 'Happy Birthday Asha',
  advance: 1000,
  ...extra,
});
export const book = async (extra = {}) => (await as(RAVI)).ok('POST', '/api/cake-orders', cake(extra));
// A biller's estimate, collected in full by the cashier: the bill it became.
export const collectEstimate = async (e, method = 'cash') =>
  (await as(KAVYA)).ok('POST', `/api/estimates/${e.id}/convert`, { payments: [{ method, amount: e.total }] });
export const paidBill = async (extra = {}) => collectEstimate(await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true, ...extra })));
export const collect = async (id, amount, method = 'cash') => (await as(KAVYA)).ok('POST', `/api/orders/${id}/payments`, { payments: [{ method, amount }] });
export const confirmed = async (extra = {}) => {
  const o = await book(extra);
  await collect(o.id, o.advance_due);
  return o.id;
};
export const kitchenList = async () => (await as(NISHA)).ok('GET', '/api/cake-kitchen');
export const waiting = async () => (await (await as(KAVYA)).ok('GET', '/api/today')).awaiting;
export const drawerId = () => db.prepare('SELECT id FROM drawer_sessions ORDER BY id DESC LIMIT 1').get().id;
export const zReport = async () => (await as(MEERA)).ok('GET', `/api/drawer/sessions/${drawerId()}`);
export const stockOf = id => db.prepare('SELECT stock FROM products WHERE id = ?').get(id).stock;

// Two kitchen sections, each with one item (first used by R7).
export function addKitchenSections() {
  db.prepare("INSERT INTO kitchen_counters (name, categories, sort) VALUES ('Ice cream counter', ?, 1), ('Pizza oven', ?, 2)").run(
    JSON.stringify(['Test ice']),
    JSON.stringify(['Test pizza']),
  );
  const add = db.prepare('INSERT INTO products (code, name, category, price, track_stock, stock, online_enabled, gst_rate) VALUES (?, ?, ?, ?, 0, 0, 0, 5)');
  const ice = Number(add.run(9001, 'Test scoop', 'Test ice', 80).lastInsertRowid),
    pizza = Number(add.run(9002, 'Test pizza slice', 'Test pizza', 250).lastInsertRowid);
  return { ice, pizza };
}

// A central kitchen, TK (first used by the transfer rules). Returns its id.
export function addCentralKitchen() {
  return Number(db.prepare("INSERT INTO outlets (name, code, kind) VALUES ('Test kitchen', 'TK', 'kitchen')").run().lastInsertRowid);
}

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await (await as(KAVYA)).ok('POST', '/api/day/start', { opening_float: 500 });
  flavour = Number(db.prepare("INSERT INTO cake_flavours (name, price, eggless_price) VALUES ('Test truffle', 1000, 1200)").run().lastInsertRowid);
  plainFlavour = Number(db.prepare("INSERT INTO cake_flavours (name, price) VALUES ('Test sponge', 800)").run().lastInsertRowid);
  fondant = Number(
    db.prepare("INSERT INTO cake_addons (name, charge, price, unit, gst_rate) VALUES ('Test fondant', 'per_unit', 400, 'kg', 5)").run().lastInsertRowid,
  );
  topper = Number(
    db.prepare("INSERT INTO cake_addons (name, charge, price, unit, gst_rate) VALUES ('Test topper', 'fixed', 150, 'pcs', 5)").run().lastInsertRowid,
  );
  atOrder = Number(
    db.prepare("INSERT INTO cake_addons (name, charge, price, unit, gst_rate) VALUES ('Test design', 'dynamic', 0, 'Nos', 5)").run().lastInsertRowid,
  );
  product = db.prepare("SELECT id, name, price FROM products WHERE active = 1 AND price > 0 AND kind = 'standard' AND track_stock = 1 LIMIT 1").get();
  raviId = db.prepare("SELECT id FROM users WHERE name = 'Ravi'").get().id;
  const owner = await as(OWNER);
  for (const [name, roles, pin] of [
    ['Sunil', ['supervisor'], SUNIL],
    ['Farah', ['finance'], FARAH],
    ['Prem', ['production_manager'], PREM],
    ['Parvati', ['purchase_manager'], PARVATI],
    ['Mani', ['live_kitchen'], MANI],
    ['Bina', ['biller', 'cashier'], BINA],
  ]) {
    await owner.ok('POST', '/api/staff', { name, roles, pin, active: 1 });
  }
});
after(() => {
  server.close();
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

export const nishaId = () => db.prepare("SELECT id FROM users WHERE name LIKE 'Nisha%'").get().id;
export const cakePhoto = '/uploads/00000000-0000-4000-8000-000000000025.jpg';
// A confirmed cake the kitchen has finished: what sales settles (R27).
export const preparedCake = async (extra = {}) => {
  const id = await confirmed(extra);
  const nisha = await as(NISHA);
  await nisha.ok('POST', `/api/cake-kitchen/${id}/assign`, { chef_id: nishaId() });
  await nisha.ok('POST', `/api/cake-kitchen/${id}/prepared`, { photo: cakePhoto });
  return id;
};
// Finance signed in on the dashboard: the only place a due bill is settled.
export async function financeOnDash() {
  const farah = db.prepare("SELECT id FROM users WHERE name = 'Farah'").get().id;
  await (
    await as(OWNER)
  ).ok('PUT', `/api/staff/${farah}`, { name: 'Farah', roles: ['finance'], active: 1, login: 'farah@rules.test', password: 'rules-test-pass' });
  const r = await fetch(`${base}/api/auth/dash/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-cg-app': 'dash' },
    body: JSON.stringify({ login: 'farah@rules.test', password: 'rules-test-pass' }),
  });
  assert.ok(r.ok, 'Farah should sign in to the dashboard');
  const cookie = r.headers.get('set-cookie').split(';')[0];
  return async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-cg-app': 'dash', cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };
}
