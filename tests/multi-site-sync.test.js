// Stage 1 of docs/multi-site-sync-plan.md ("Sales up"), against temporary databases only (never the live or demo data).
// The pass test: one day of test sales with the line to the cloud copy cut again and again,
// after which every rupee, bill number and stock figure matches between the site and the cloud copy.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { connect, createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import express from 'express';

const folder = mkdtempSync(join(tmpdir(), 'cg-sync-'));
process.env.DB_PATH = join(folder, 'site.sqlite');
delete process.env.SYNC_ROLE;
const { app, siteSync } = await import('../server/index.js');
const { db } = await import('../server/db.js');
(await import('../scripts/sample-bakery.mjs')).loadSampleBakery();
const { createSqliteHubStore, registerHubRoutes } = await import('../server/sync-hub.js');
const { SYNC_TABLES, SITE_ID_SPAN, PRIVATE_COLUMNS } = await import('../server/sync-site.js');

const OWNER = '1234', RAVI = '1111', KAVYA = '5555', SUNIL = '8101', FARAH = '8102', PREM = '8103';
const round = v => Math.round(v * 100) / 100;
const SITE_NO = 2;

let site, siteBase, hubServer, hubDb, store, hub, hubPort, proxy, proxyUrl, siteKey, bakeryA, bakeryB;
const sessions = new Map();
async function as(pin) {
  if (sessions.has(pin)) return sessions.get(pin);
  const r = await fetch(`${siteBase}/api/auth/pin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin }) });
  assert.ok(r.ok, `PIN ${pin} should sign in`);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(siteBase + path, { method, headers: { 'content-type': 'application/json', cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json(), headers: res.headers };
  };
  const person = { call, ok: async (method, path, body, headers) => { const x = await call(method, path, body, headers); assert.ok(x.status < 400, `${method} ${path}: ${x.status} ${JSON.stringify(x.data)}`); return x.data; } };
  sessions.set(pin, person);
  return person;
}

// The line between the site and the cloud copy, which the test cuts in different ways.
// up: works · down: no connection · drop-request: the batch never arrives · drop-response: the batch is stored but the answer is lost.
let line = 'up';
const live = new Set();
function setLine(mode) { line = mode; for (const s of live) s.destroy(); live.clear(); }
function startProxy() {
  proxy = createServer(client => {
    const mode = line;
    client.on('error', () => {});
    if (mode === 'down') return client.destroy();
    const up = connect(hubPort, '127.0.0.1');
    up.on('error', () => {});
    live.add(client); live.add(up);
    const end = () => { client.destroy(); up.destroy(); live.delete(client); live.delete(up); };
    client.on('close', end); up.on('close', end);
    if (mode === 'drop-request') { client.once('data', end); return; }
    client.pipe(up);
    if (mode === 'drop-response') { up.once('data', end); return; }
    up.pipe(client);
  });
  return new Promise(r => proxy.listen(0, '127.0.0.1', () => { proxyUrl = `http://127.0.0.1:${proxy.address().port}`; r(); }));
}
function startHub(file) {
  const hdb = new DatabaseSync(file);
  const store = createSqliteHubStore(hdb);
  const a = express();
  a.use(express.json({ limit: '12mb' }));
  registerHubRoutes(a, store);
  const server = a.listen(0, '127.0.0.1');
  return new Promise(r => server.once('listening', () => r({ db: hdb, store, server, port: server.address().port })));
}

let product, flavour, raviId;
const when = (() => { for (let i = 5; ; i++) { const d = new Date(Date.now() + i * 86400000), iso = d.toISOString().slice(0, 10);
  if (!db.prepare('SELECT 1 FROM closures WHERE ? BETWEEN start_date AND end_date').get(iso)) return iso; } })();
const sale = (items, extra = {}) => ({ type: 'sale', to_cashier: true, items, ...extra });
const line1 = (qty = 1) => [{ product_id: product.id, name: product.name, qty, unit_price: product.price }];
async function paidBill(methods = ['cash'], qty = 1) {
  const e = await (await as(RAVI)).ok('POST', '/api/orders', sale(line1(qty)));
  const share = round(e.total / methods.length);
  const payments = methods.map((method, i) => ({ method, amount: i === methods.length - 1 ? round(e.total - share * (methods.length - 1)) : share }));
  return (await as(KAVYA)).ok('POST', `/api/estimates/${e.id}/convert`, { payments });
}
const bookCake = async () => (await as(RAVI)).ok('POST', '/api/cake-orders', { guest_name: 'Sync test', guest_phone: '9000000077', date: when, time: '17:00', order_taken_by: raviId,
  flavours: [{ flavour_id: flavour, qty: 1, uom: 'kg' }], cake_type: 'Regular', message: 'Hello', advance: 400 });

before(async () => {
  site = app.listen(0, '127.0.0.1');
  await new Promise(r => site.once('listening', r));
  siteBase = `http://127.0.0.1:${site.address().port}`;
  const h = await startHub(join(folder, 'hub.sqlite'));
  hubDb = h.db; store = h.store; hubServer = h.server; hubPort = h.port;
  // R116: one BakeWise cloud database holds every bakery. This site belongs to bakery A; bakery B shares the database.
  bakeryA = (await store.createBakery({ name: 'Sunrise Test Bakery', by: 'test' }));
  bakeryB = (await store.createBakery({ name: 'Other Test Bakery', by: 'test' }));
  hub = (await store.forBakery(bakeryA.id));
  await startProxy();
  product = db.prepare("SELECT id, name, price FROM products WHERE active = 1 AND price > 0 AND kind = 'standard' AND track_stock = 1 LIMIT 1").get();
  flavour = Number(db.prepare("INSERT INTO cake_flavours (name, price) VALUES ('Sync sponge', 800)").run().lastInsertRowid);
  raviId = db.prepare("SELECT id FROM users WHERE name = 'Ravi'").get().id;
  const owner = await as(OWNER);
  for (const [name, roles, pin] of [['Sunil', ['supervisor'], SUNIL], ['Farah', ['finance'], FARAH], ['Prem', ['production_manager'], PREM]]) await owner.ok('POST', '/api/staff', { name, roles, pin, active: 1 });
  await (await as(KAVYA)).ok('POST', '/api/day/start', { opening_float: 500 });
});
after(() => { siteSync.stop(); site.close(); hubServer.close(); proxy.close(); setLine('down'); hubDb.close(); db.close(); rmSync(folder, { recursive: true, force: true }); });

// ---------- What the cloud copy must match ----------
const pkCols = t => db.prepare(`PRAGMA table_info("${t}")`).all().filter(c => c.pk).sort((a, b) => a.pk - b.pk).map(c => c.name);
function siteTable(t) {
  const pk = pkCols(t);
  return new Map(db.prepare(`SELECT * FROM "${t}"`).all().map(r => {
    const row = { ...r };
    for (const c of PRIVATE_COLUMNS[t] || []) delete row[c];
    return [JSON.stringify(pk.map(c => r[c])), row];
  }));
}
async function hubTable(t) {
  return new Map((await hub.records(t, SITE_NO)).map(({ site_no, pk, ...row }) => [pk, row]));
}
const figures = rows => {
  const out = {};
  for (const [k, v] of Object.entries(rows)) out[k] = v;
  return out;
};
function siteFigures() {
  return figures({
    money: db.prepare("SELECT ROUND(COALESCE(SUM(amount), 0), 2) AS v FROM payments WHERE method != 'credit'").get().v,
    refunds: db.prepare('SELECT ROUND(COALESCE(SUM(amount), 0), 2) AS v FROM payments WHERE amount < 0').get().v,
    bills: db.prepare("SELECT invoice_no FROM orders WHERE invoice_no IS NOT NULL ORDER BY invoice_month, invoice_seq").all().map(r => r.invoice_no),
    stock: Object.fromEntries(db.prepare('SELECT outlet_id, product_id, stock FROM outlet_stock ORDER BY 1, 2').all().map(r => [`${r.outlet_id}/${r.product_id}`, r.stock])),
    moves: db.prepare('SELECT ROUND(COALESCE(SUM(qty), 0), 4) AS v FROM stock_movements').get().v,
  });
}
async function hubFigures() {
  const pays = (await hub.records('payments', SITE_NO)), orders = (await hub.records('orders', SITE_NO));
  return figures({
    money: round(pays.filter(p => p.method !== 'credit').reduce((a, p) => a + p.amount, 0)),
    refunds: round(pays.filter(p => p.amount < 0).reduce((a, p) => a + p.amount, 0)),
    bills: orders.filter(o => o.invoice_no != null).sort((a, b) => (a.invoice_month || '').localeCompare(b.invoice_month || '') || a.invoice_seq - b.invoice_seq).map(o => o.invoice_no),
    stock: Object.fromEntries((await hub.records('outlet_stock', SITE_NO)).sort((a, b) => a.outlet_id - b.outlet_id || a.product_id - b.product_id).map(r => [`${r.outlet_id}/${r.product_id}`, r.stock])),
    moves: Math.round((await hub.records('stock_movements', SITE_NO)).reduce((a, m) => a + m.qty, 0) * 10000) / 10000,
  });
}
async function assertMatches() {
  for (const t of SYNC_TABLES) {
    const s = siteTable(t), c = await hubTable(t);
    assert.equal(c.size, s.size, `${t}: ${s.size} records at the site, ${c.size} in the cloud copy`);
    for (const [k, row] of s) assert.deepEqual(c.get(k), row, `${t} ${k} differs`);
  }
  assert.deepEqual(await hubFigures(), siteFigures());
}
async function drain() {
  setLine('up');
  for (let i = 0; i < 20 && siteSync.status().pending; i++) await siteSync.sendNow();
  assert.equal(siteSync.status().pending, 0, 'the outbox empties once the line is back');
}

// ---------- Tests ----------
test('a till that is not a site records nothing for the sync and has no cloud endpoints', async () => {
  await paidBill(['cash']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sync_log').get().n, 0);
  assert.equal(siteSync.status().enrolled, false);
  assert.deepEqual(await siteSync.sendNow(), { sent: 0, ok: true }, 'the background job does nothing until the till is linked');
  const r = await fetch(`${siteBase}/sync/v1/push`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 404, 'a site server is not a cloud copy');
});

test('enrolment needs a key the cloud copy knows, and the line up', async () => {
  siteKey = (await store.createSite({ bakery_id: bakeryA.id, site_no: SITE_NO, name: 'Test outlet', by: 'test' })).token;
  assert.ok(!hubDb.prepare('SELECT 1 FROM hub_sites WHERE token_hash = ?').get(siteKey), 'only a hash of the key is kept');
  await assert.rejects(siteSync.enrol({ hub_url: proxyUrl, site_no: SITE_NO, token: 'x'.repeat(40) }), /not recognised/);
  setLine('down');
  await assert.rejects(siteSync.enrol({ hub_url: proxyUrl, site_no: SITE_NO, token: siteKey }), /could not be reached/);
  setLine('up');
  const owner = await as(OWNER);
  assert.equal((await (await as(RAVI)).call('POST', '/api/sync/enrol', { hub_url: proxyUrl, site_no: SITE_NO, token: siteKey })).status, 403, 'only the owner links a site');
  const st = await owner.ok('POST', '/api/sync/enrol', { hub_url: proxyUrl, site_no: SITE_NO, token: siteKey });
  assert.equal(st.role, 'site');
  assert.equal(st.site_no, SITE_NO);
  assert.equal(JSON.stringify(st).includes(siteKey), false, 'the key is never shown back');
  assert.ok(st.pending > 0, 'what was already on this computer waits to go up');
});

test('R115 Stage 0: after enrolment, new records are numbered in the site\'s own range', async () => {
  const bill = await paidBill(['upi']);
  assert.ok(bill.id >= (SITE_NO - 1) * SITE_ID_SPAN && bill.id < SITE_NO * SITE_ID_SPAN, `order ${bill.id}`);
  const pay = db.prepare('SELECT id FROM payments WHERE order_id = ?').get(bill.id);
  assert.ok(pay.id >= SITE_ID_SPAN);
  assert.ok(bill.invoice_no, 'bill numbers are unchanged: they stay per outlet');
});

test('R114 a repeated part payment is saved once', async () => {
  const cakeOrder = await bookCake();
  const kavya = await as(KAVYA), key = 'part-pay-0001';
  const body = { payments: [{ method: 'cash', amount: 100 }], expect_paid: 0 };
  const first = await kavya.call('POST', `/api/orders/${cakeOrder.id}/payments`, body, { 'idempotency-key': key });
  assert.equal(first.status, 200);
  const again = await kavya.call('POST', `/api/orders/${cakeOrder.id}/payments`, body, { 'idempotency-key': key });
  assert.equal(again.status, 200);
  assert.equal(again.headers.get('idempotent-replay'), 'true', 'the resend gets the first answer back');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM payments WHERE order_id = ?').get(cakeOrder.id).n, 1);
  // A second tap with a new key but the old view of the bill is refused, not paid twice.
  const stale = await kavya.call('POST', `/api/orders/${cakeOrder.id}/payments`, body, { 'idempotency-key': 'part-pay-0002' });
  assert.equal(stale.status, 409);
  assert.match(stale.data.error, /already paid/);
  assert.equal(db.prepare('SELECT paid FROM orders WHERE id = ?').get(cakeOrder.id).paid, 100);
  // The rest of the advance, as the till would send it.
  await kavya.ok('POST', `/api/orders/${cakeOrder.id}/payments`, { payments: [{ method: 'upi', amount: 300 }], expect_paid: 100 }, { 'idempotency-key': 'part-pay-0003' });
  assert.equal(db.prepare('SELECT paid FROM orders WHERE id = ?').get(cakeOrder.id).paid, 400);
});

test('R115 Stage 1 pass test: a day of sales with the line cut again and again, then site and cloud copy match', async () => {
  const modes = ['down', 'up', 'drop-request', 'drop-response', 'up', 'down', 'drop-response', 'drop-request', 'up'];
  let failedSends = 0, okSends = 0, step = 0;
  const kavya = await as(KAVYA), sunil = await as(SUNIL), prem = await as(PREM);
  const actions = [
    () => paidBill(['cash']), () => paidBill(['upi'], 2), () => paidBill(['card', 'cash'], 3),
    async () => { const c = await bookCake(); await kavya.ok('POST', `/api/orders/${c.id}/payments`, { payments: [{ method: 'cash', amount: 150 }], expect_paid: 0 }); await kavya.ok('POST', `/api/orders/${c.id}/payments`, { payments: [{ method: 'upi', amount: 250 }], expect_paid: 150 }); },
    async () => { const e = await (await as(RAVI)).ok('POST', '/api/orders', sale(line1(1))); await kavya.ok('POST', `/api/estimates/${e.id}/void`, { reason: 'Customer left' }); },
    () => prem.ok('POST', '/api/stock/bulk', { kind: 'baked', items: [{ product_id: product.id, qty: 12 }] }),
    async () => { const b = await paidBill(['cash']); await sunil.ok('PATCH', `/api/orders/${b.id}`, { status: 'cancelled', cancel_reason: 'Wrong item', kitchen_made: false }); },
    async () => { const c = await bookCake(); await kavya.ok('POST', `/api/orders/${c.id}/payments`, { payments: [{ method: 'cash', amount: 400 }] }); await sunil.ok('PATCH', `/api/orders/${c.id}`, { status: 'cancelled', cancel_reason: 'Party called off' }); await kavya.ok('POST', `/api/orders/${c.id}/refund-out`, { method: 'cash' }); },
    () => kavya.ok('POST', '/api/expenses', { amount: 120, category: 'Milk', method: 'cash', paid_to: 'Dairy' }),
    () => paidBill(['upi', 'card']),
  ];
  for (let round_ = 0; round_ < 4; round_++) {
    for (const act of actions) {
      setLine(modes[step++ % modes.length]);
      await act();                      // billing works whatever the line is doing
      const r = await siteSync.sendNow();
      if (r.ok) okSends++; else failedSends++;
    }
  }
  // End of Day at the site, still with a bad line.
  setLine('drop-response');
  await kavya.ok('POST', '/api/drawer/close', { counts: {}, coins: 0, note: 'Sync test' });
  const sheet = await sunil.ok('GET', '/api/day/eod');
  const recon = { upi: sheet.payments.byMethod.upi || 0, card: sheet.payments.byMethod.card || 0 };
  await sunil.ok('POST', '/api/day/eod/prepare', { recon, leftovers: sheet.products.map(p => ({ product_id: p.id, counted: p.id === product.id ? Math.max(0, p.stock - 1) : p.stock, waste: p.id === product.id && p.stock > 1 ? 1 : 0, waste_reason: 'Stale' })) });
  await siteSync.sendNow();
  setLine('down');
  await (await as(FARAH)).ok('POST', '/api/day/eod/approve', { pin: FARAH });
  assert.ok(failedSends >= 10, `the line was cut on ${failedSends} sends`);
  assert.ok(okSends >= 5);
  assert.ok(siteSync.status().pending > 0, 'work waits while the line is down');
  await drain();
  await assertMatches();
  assert.ok(siteFigures().refunds < 0, 'refunds were part of the day');
  assert.ok(db.prepare("SELECT COUNT(*) AS n FROM orders WHERE status = 'cancelled'").get().n >= 8, 'cancellations were part of the day');
  const d = db.prepare("SELECT date FROM business_days WHERE status = 'closed' ORDER BY id DESC LIMIT 1").get().date;
  const fig = (await hub.figures(d)).find(r => r.site_no === SITE_NO && r.outlet_id === 1);
  const taken = db.prepare("SELECT ROUND(SUM(CASE WHEN p.amount > 0 THEN p.amount ELSE 0 END), 2) AS v FROM payments p WHERE p.method != 'credit' AND p.business_date = ?").get(d).v;
  assert.equal(fig.taken, taken, 'head office sees the day\'s money as the site has it');
  assert.equal(fig.outlet, db.prepare('SELECT name FROM outlets WHERE id = 1').get().name);
  assert.ok((await hub.sites()).find(s => s.site_no === SITE_NO).last_batch_at, 'last updated is recorded per site');
});

test('a batch sent twice, or out of order, changes nothing', async () => {
  await paidBill(['cash']);
  const entries = db.prepare('SELECT seq, tbl, pk, op, data, at FROM sync_log ORDER BY seq').all().map(r => ({ ...r, data: r.data && JSON.parse(r.data) }));
  const s = siteSync.status();
  const push = (body, token = siteKey, port = hubPort) => fetch(`http://127.0.0.1:${port}/sync/v1/push`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const ahead = await push({ protocol: 1, site_no: SITE_NO, after: s.acked_seq + 5, entries: entries.slice(5) });
  assert.equal(ahead.status, 409, 'a later batch cannot jump a gap');
  assert.equal((await ahead.json()).code, 'GAP');
  const count = () => hubDb.prepare('SELECT COUNT(*) AS n, MAX(seq) AS m FROM hub_records').get();
  const before = count();
  const one = await (await push({ protocol: 1, site_no: SITE_NO, after: s.acked_seq, entries })).json();
  const mid = count();
  const two = await (await push({ protocol: 1, site_no: SITE_NO, after: s.acked_seq, entries })).json();
  assert.equal(two.acked, one.acked);
  assert.equal(two.stored, 0, 'the resend stores nothing');
  assert.deepEqual(count(), mid);
  assert.ok(mid.m > before.m);
  await drain();
  await assertMatches();
  assert.equal((await push({ protocol: 1, site_no: 3, after: 0, entries })).status, 403, 'a key works for its own site only');
});

test('R116 one shared cloud: a bakery can never read or write another bakery\'s records', async () => {
  await drain();
  // Bakery B has a site with the same number as this site of bakery A.
  const keyB = (await store.createSite({ bakery_id: bakeryB.id, site_no: SITE_NO, name: 'Other outlet', by: 'test' })).token;
  const push = (token, body) => fetch(`http://127.0.0.1:${hubPort}/sync/v1/push`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const aOrders = (await hub.records('orders', SITE_NO)), target = aOrders[0];
  const { site_no: _s, pk: _p, ...data } = target;
  // B's key sends a record with the same key as one of A's orders, and even claims to be bakery A.
  const r = await push(keyB, { protocol: 1, site_no: SITE_NO, bakery_id: bakeryA.id, after: 0, entries: [{ seq: 1, tbl: 'orders', pk: target.pk, op: 'upsert', data: { ...data, total: 1 }, at: null }] });
  assert.equal(r.status, 200);
  const b = (await store.forBakery(bakeryB.id));
  assert.equal((await b.records('orders')).length, 1, 'it landed in bakery B only');
  assert.equal((await b.records('orders'))[0].total, 1);
  assert.equal((await hub.records('orders', SITE_NO)).find(o => o.pk === target.pk).total, target.total, "bakery A's record is untouched");
  assert.equal((await hub.records('orders', SITE_NO)).length, aOrders.length);
  assert.ok((await b.figures(target.business_date)).every(f => f.taken === 0), "bakery A's money never shows in bakery B's figures");
  assert.deepEqual((await b.sites()).map(x => x.name), ['Other outlet']);
  // The database itself refuses a record filed under a site that is not in that bakery.
  assert.throws(() => hubDb.prepare("INSERT INTO hub_records (bakery_id, site_no, tbl, pk, data, seq, received_at) VALUES (?, 77, 'orders', '[1]', '{}', 1, 'now')").run(bakeryB.id), /FOREIGN KEY/);
  // The operator's list of bakeries carries names and counts, no records.
  assert.deepEqual(Object.keys((await store.bakeries())[0]).sort(), ['active', 'created_at', 'id', 'last_batch_at', 'name', 'sites']);
  await assert.rejects(() => store.forBakery(999), /No such bakery/);
  await assertMatches();
});

test('a one-bakery cloud copy made before R116 moves into bakery 1 unchanged', async () => {
  const old = new DatabaseSync(join(folder, 'old-hub.sqlite'));
  const key = 'old-site-key-for-the-move-test-0001';
  old.exec(`CREATE TABLE hub_sites (site_no INTEGER PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, last_seq INTEGER NOT NULL DEFAULT 0, last_batch_at TEXT,
      pending INTEGER NOT NULL DEFAULT 0, app_version TEXT, clock_skew_s INTEGER, active INTEGER NOT NULL DEFAULT 1, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
    CREATE TABLE hub_records (site_no INTEGER NOT NULL, tbl TEXT NOT NULL, pk TEXT NOT NULL, data TEXT, deleted INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL, changed_at TEXT, received_at TEXT NOT NULL, PRIMARY KEY (site_no, tbl, pk));`);
  old.prepare("INSERT INTO hub_sites (site_no, name, token_hash, last_seq) VALUES (3, 'Old outlet', ?, 9)").run(createHash('sha256').update(key).digest('hex'));
  old.prepare(`INSERT INTO hub_records (site_no, tbl, pk, data, seq, received_at) VALUES (3, 'orders', '[5]', '{"id":5,"total":250.5}', 9, '2026-11-30 10:00:00')`).run();
  const moved = createSqliteHubStore(old);
  const one = (await moved.forBakery(1));
  assert.equal((await one.sites())[0].name, 'Old outlet');
  assert.equal((await one.sites())[0].last_seq, 9);
  assert.deepEqual((await one.records('orders', 3)), [{ site_no: 3, pk: '[5]', id: 5, total: 250.5 }]);
  assert.equal((await moved.siteByToken(key)).bakery_id, 1, 'the old site key still works');
  old.close();
});

test('the background job gets a new sale to the cloud copy within a minute', async () => {
  await drain();
  siteSync.start();
  const started = Date.now();
  const bill = await paidBill(['cash']);
  let got = null;
  while (Date.now() - started < 60000 && !(got = (await hub.records('orders', SITE_NO)).find(o => o.id === bill.id && o.invoice_no))) await new Promise(r => setTimeout(r, 250));
  siteSync.stop();
  assert.ok(got, 'the sale reached the cloud copy');
  assert.ok(Date.now() - started < 60000);
  assert.equal(got.total, bill.total);
});

test('a site restored from an older backup loses nothing it sells afterwards', async () => {
  await drain();
  // As if the computer were restored from a backup taken 40 outbox entries ago.
  db.prepare('UPDATE sync_site SET acked_seq = acked_seq - 40').run();
  db.prepare("UPDATE sqlite_sequence SET seq = seq - 40 WHERE name = 'sync_log'").run();
  const bill = await paidBill(['cash'], 2);
  siteSync.start(); siteSync.stop();   // the app starting again
  await drain();
  assert.ok((await hub.records('orders', SITE_NO)).find(o => o.id === bill.id && o.invoice_no === bill.invoice_no), 'the new sale reached the cloud copy');
  await assertMatches();
});

test('R118 a bakery restored in the cloud from an older export gets everything back from its site, and other bakeries are untouched', async () => {
  await drain();
  const { exportBakery, restoreBakery } = await import('../server/hub-export.js');
  const bRecords = () => hubDb.prepare('SELECT * FROM hub_records WHERE bakery_id = ? ORDER BY site_no, tbl, pk').all(bakeryB.id);
  const bBefore = bRecords();
  assert.ok(bBefore.length > 0, 'bakery B has records of its own');
  const file = (await exportBakery(hubDb, bakeryA.id, { by: 'test' }));
  const inside = JSON.parse(gunzipSync(file.bytes).toString());
  assert.equal(JSON.stringify(inside).includes('Other outlet'), false, "bakery B's site is not in bakery A's export");
  assert.ok(inside.sites.every(s => s.site_no === SITE_NO) && inside.bakery.id === bakeryA.id);
  // Work goes on at the site after the export, then the cloud is put back to the export.
  const bill = await paidBill(['cash', 'upi']);
  await drain();
  (await restoreBakery(hubDb, file.bytes, { confirm: 'sunrise test bakery' }));
  assert.equal((await hub.records('orders', SITE_NO)).find(o => o.id === bill.id), undefined, 'the cloud is behind the site now');
  // The site is asked to send everything again and does, by itself.
  await siteSync.sendNow();
  await drain();
  assert.ok((await hub.records('orders', SITE_NO)).find(o => o.id === bill.id && o.invoice_no === bill.invoice_no), 'the sale made after the export is back');
  await assertMatches();
  assert.deepEqual(bRecords(), bBefore, "bakery B's records did not change");
  assert.equal(hubDb.prepare('SELECT resend FROM hub_sites WHERE bakery_id = ? AND site_no = ?').get(bakeryA.id, SITE_NO).resend, 0);
});

test('R118 a gap the cloud did not ask for (another computer on this site number) still stops the site', async () => {
  await drain();
  hubDb.prepare('UPDATE hub_sites SET last_seq = last_seq - 5 WHERE bakery_id = ? AND site_no = ?').run(bakeryA.id, SITE_NO);
  await paidBill(['cash']);
  const r = await siteSync.sendNow();
  assert.equal(r.ok, false);
  assert.match(siteSync.status().last_error, /only up to entry/);
  hubDb.prepare('UPDATE hub_sites SET last_seq = last_seq + 5 WHERE bakery_id = ? AND site_no = ?').run(bakeryA.id, SITE_NO);
  await drain();
  await assertMatches();
});

test('R119 WhatsApp messages are counted per outlet per month, at the site and in the cloud, without the customer number or message words', async () => {
  await drain();
  const bill = await paidBill(['cash']);
  const add = db.prepare(`INSERT INTO whatsapp_messages (order_id, event, ref, to_number, template, params, status, sent_at)
    VALUES (?, ?, ?, '919000000001', 'cg_order_ready', '["Asha","#1"]', ?, datetime('now','localtime'))`);
  db.exec('BEGIN');
  for (let i = 0; i < 1003; i++) add.run(bill.id, i % 2 ? 'ready' : 'confirmed', `t${i}`, 'sent');
  add.run(bill.id, 'reminder', 'f1', 'failed');
  add.run(bill.id, 'reminder', 'f2', 'queued');
  db.exec('COMMIT');
  const day = db.prepare("SELECT date('now','localtime') AS d").get().d;
  const rep = await (await as(OWNER)).ok('GET', `/api/report?kind=whatsapp&range=custom&from=${day}&to=${day}`);
  const row = rep.tables[0].rows.find(r => r.month === day.slice(0, 7));
  assert.equal(row.sent, 1003, 'only messages WhatsApp accepted count');
  assert.deepEqual([row.included, row.extra, row.left, row.confirmed, row.ready], [1000, 3, 0, 502, 501]);
  assert.equal(rep.kpis.find(k => k.label === 'Failed (not charged)').value, 1);
  await drain();
  const wa = (await hub.whatsapp(day.slice(0, 7)));
  assert.deepEqual(wa.map(r => [r.site_no, r.sent, r.included, r.extra]), [[SITE_NO, 1003, 1000, 3]]);
  assert.ok(wa[0].outlet, 'the outlet is named');
  const sent = (await hub.records('whatsapp_messages', SITE_NO));
  assert.equal(sent.length, 1005);
  assert.ok(sent.every(m => !('to_number' in m) && !('params' in m)), "the customer's number and the message's words stay at the site");
  assert.equal(JSON.stringify(sent).includes('919000000001'), false);
  assert.deepEqual(await (await store.forBakery(bakeryB.id)).whatsapp(day.slice(0, 7)), [], "another bakery's count is its own");
  await assertMatches();
});

test('the owner sees site status on the site, and figures on a cloud copy', async () => {
  const st = await (await as(OWNER)).ok('GET', '/api/sync/status');
  assert.equal(st.role, 'site');
  assert.equal(typeof st.pending, 'number');
  assert.equal(st.token, undefined);
  assert.equal((await (await as(KAVYA)).call('GET', '/api/sync/status')).status, 403, 'the counter does not see it');
  const sites = (await hub.sites());
  assert.equal(sites.length, 1);
  assert.equal(sites[0].name, 'Test outlet');
  assert.ok(!('token_hash' in sites[0]));
});
