// R126: a bakery's modules. The plan is set on the cloud, kept by each shop computer and enforced by its server.
// Temporary databases only. Nothing here opens the live or demo data.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';

const folder = mkdtempSync(join(tmpdir(), 'cg-mod-'));
process.env.DB_PATH = join(folder, 'site.sqlite');
process.env.FINANCE_WORKSPACE_ENABLED = '1';
delete process.env.SYNC_ROLE;
const { app, siteSync, modules } = await import('../server/index.js');
const { db } = await import('../server/db.js');
(await import('../scripts/sample-bakery.mjs')).loadSampleBakery();
const { createSqliteHubStore, registerHubRoutes } = await import('../server/sync-hub.js');
const { exportBakery, restoreBakery } = await import('../server/hub-export.js');
const { checkModules, cleanPlan, MODULE_KEYS, PACKAGES, packageOf } = await import('../server/modules.js');

const OWNER = '1234', SUNIL = '8101';   // made-up staff on a temporary database: the sample owner, and a supervisor added below
let server, base, hubServer, hubUrl, hubDb, store, bakery, site;
const sessions = new Map();
async function as(pin) {
  if (sessions.has(pin)) return sessions.get(pin);
  const r = await fetch(`${base}/api/auth/pin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin }) });
  assert.ok(r.ok, `PIN ${pin} should sign in`);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  const person = { call, ok: async (m, p, b) => { const x = await call(m, p, b); assert.ok(x.status < 400, `${m} ${p}: ${x.status} ${JSON.stringify(x.data)}`); return x.data; } };
  sessions.set(pin, person);
  return person;
}
const give = async (mods, outlet_limit) => { await store.setPlan(bakery.id, { modules: mods, outlet_limit, by: 'test' }); const r = await siteSync.sendNow(); assert.ok(r.ok, r.error); };
const offFor = (x, key) => { assert.equal(x.status, 409, JSON.stringify(x.data)); assert.equal(x.data.code, 'MODULE_OFF'); assert.equal(x.data.module, key); };

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  hubDb = new DatabaseSync(join(folder, 'hub.sqlite'));
  store = createSqliteHubStore(hubDb);
  const a = express();
  a.use(express.json({ limit: '12mb' }));
  registerHubRoutes(a, store);
  hubServer = a.listen(0, '127.0.0.1');
  await new Promise(r => hubServer.once('listening', r));
  hubUrl = `http://127.0.0.1:${hubServer.address().port}`;
});
after(() => { siteSync.stop(); server.close(); hubServer.close(); db.close(); hubDb.close(); rmSync(folder, { recursive: true, force: true }); });

test('R126 the module list: known ones only, and none without the one it needs', () => {
  assert.throws(() => checkModules(['bitcoin']), /Unknown module/);
  assert.throws(() => checkModules(['constructor']), /Unknown module/);
  assert.throws(() => checkModules(['production']), /needs Stores/);
  assert.throws(() => checkModules('cakes'), /Choose/);
  for (const p of Object.values(PACKAGES)) assert.deepEqual(checkModules(p.modules), MODULE_KEYS.filter(k => p.modules.includes(k)));
  assert.equal(packageOf(['cakes']), 'cakes');
  assert.equal(packageOf(['finance']), 'custom');
  assert.equal(cleanPlan({ modules: 'x' }), null, 'a plan that makes no sense is ignored');
  assert.deepEqual(cleanPlan({ modules: ['cakes', 'from-the-future'] }).modules, ['cakes']);
});

test('R126 a computer that is not linked to the cloud has every module', async () => {
  assert.equal(modules.plan(), null);
  assert.ok(MODULE_KEYS.every(modules.on));
  const s = await (await as(OWNER)).ok('GET', '/api/settings');
  assert.equal(s.modules.linked, false);
  assert.ok(s.modules.list.every(m => m.on && m.subscribed));
  await (await as(OWNER)).ok('POST', '/api/staff', { name: 'Sup', roles: ['supervisor'], pin: SUNIL });
  await (await as(OWNER)).ok('POST', '/api/staff', { name: 'Buyer', roles: ['purchase_manager'], pin: '739155' });
});

test('R126 the plan reaches the shop when it links, and on each report after that', async () => {
  bakery = await store.createBakery({ name: 'Two Shops', modules: [], outlet_limit: 2 });
  assert.equal(bakery.plan.code, `BW-${1000 + bakery.id}`);
  site = await store.createSite({ bakery_id: bakery.id, site_no: 1, name: 'Main' });
  await siteSync.enrol({ hub_url: hubUrl, site_no: 1, token: site.token, by: 'test' });
  assert.deepEqual(modules.plan(), { code: bakery.plan.code, modules: [], outlet_limit: 2 });
  await give(['cakes'], 2);
  assert.ok(modules.on('cakes') && !modules.on('wholesale'));
  await give([], 2);
  assert.ok(!modules.on('cakes'));
  await assert.rejects(store.setPlan(bakery.id, { modules: ['production'] }), /needs Stores/);
  await assert.rejects(store.setPlan(bakery.id, {}), /Choose/);
  await assert.rejects(store.setPlan(bakery.id, { modules: [], outlet_limit: 0 }), /whole number/);
  assert.deepEqual((await store.forBakery(bakery.id)).bakery.plan.modules, [], 'a refused plan changes nothing');
});

test('R126 the server refuses new work in a module the bakery does not have', async () => {
  await give([], null);
  const owner = await as(OWNER);
  offFor(await owner.call('POST', '/api/cake-orders', {}), 'cakes');
  offFor(await owner.call('POST', '/api/Cake-Orders/', {}), 'cakes');
  offFor(await owner.call('POST', '/api/orders', { type: 'order', items: [{ details: { kind: 'cake' } }] }), 'cakes');
  offFor(await owner.call('POST', '/api/cake-flavours', { name: 'x' }), 'cakes');
  offFor(await owner.call('POST', '/api/inv/materials', {}), 'stores');
  offFor(await owner.call('POST', '/api/inv/pos', {}), 'stores');
  offFor(await owner.call('PUT', '/api/inv/recipes', {}), 'production');
  offFor(await owner.call('POST', '/api/inv/indents', {}), 'production');
  offFor(await owner.call('POST', '/api/indents', {}), 'central_kitchen');
  offFor(await owner.call('POST', '/api/kitchen/send', {}), 'central_kitchen');
  offFor(await owner.call('POST', '/api/orders', { type: 'wholesale' }), 'wholesale');
  offFor(await owner.call('POST', '/api/customers', { type: 'wholesale', name: 'x' }), 'wholesale');
  offFor(await owner.call('POST', '/api/shop/order', {}), 'online_shop');
  offFor(await owner.call('POST', '/api/finance-workspace/records', {}), 'finance');
  assert.equal((await owner.ok('GET', '/api/shop/info')).open, false, 'the online shop shows as closed');
});

test('R126 billing never stops, old records stay readable and started work can be finished', async () => {
  await give([], null);
  const owner = await as(OWNER);
  for (const path of ['/api/products', '/api/orders', '/api/settings', '/api/cake-menu', '/api/wholesale/accounts', '/api/inv/suppliers', '/api/report?kind=inv_stock&range=today']) {
    const x = await owner.call('GET', path);
    assert.equal(x.status, 200, `${path}: ${x.status} ${JSON.stringify(x.data).slice(0, 200)}`);
  }
  for (const [m, p] of [['POST', '/api/orders'], ['POST', '/api/day/start'], ['POST', '/api/estimates/999/convert'], ['POST', '/api/cake-orders/999/settle'], ['POST', '/api/cake-kitchen/999/assign'],
    ['POST', '/api/inv/supplier-payments'], ['POST', '/api/inv/transfers/999/receive'], ['POST', '/api/indents/999/receive'], ['POST', '/api/wholesale/999/payments']]) {
    assert.notEqual((await owner.call(m, p, { type: 'sale' })).data.code, 'MODULE_OFF', `${m} ${p}`);
  }
});

test('R126 the plan holds without internet, and a settings change cannot widen it', async () => {
  await give(['cakes'], null);
  await new Promise(r => hubServer.close(r).closeAllConnections?.() ?? r());
  assert.equal((await siteSync.sendNow()).ok, false);
  assert.ok(modules.on('cakes') && !modules.on('wholesale'));
  const owner = await as(OWNER);
  await owner.ok('PUT', '/api/settings', { module_wholesale: '1', modules: { list: [] }, role_modules: {} });
  assert.ok(!modules.on('wholesale'));
  assert.ok((await owner.ok('GET', '/api/settings')).modules.list.length === MODULE_KEYS.length, 'the plan shown is not a setting');
  const a = express();
  a.use(express.json({ limit: '12mb' }));
  registerHubRoutes(a, store);
  hubServer = a.listen(Number(new URL(hubUrl).port), '127.0.0.1');
  await new Promise(r => hubServer.once('listening', r));
});

test('R126 the owner can switch off a module they have and bring it back, with its dependants', async () => {
  await give(['stores', 'production'], null);
  const owner = await as(OWNER);
  await owner.ok('PUT', '/api/settings', { module_stores: '0' });
  assert.ok(!modules.on('stores') && !modules.on('production'), 'production needs stores');
  const x = await owner.call('POST', '/api/inv/materials', {});
  offFor(x, 'stores');
  assert.match(x.data.error, /switched off/);
  assert.equal((await owner.ok('GET', '/api/settings')).modules.list.find(m => m.key === 'stores').old, false, 'what the owner hides stays hidden');
  await owner.ok('PUT', '/api/settings', { module_stores: '1' });
  assert.ok(modules.on('stores') && modules.on('production'));
});

test('R126 roles for modules the bakery does not have cannot be newly given', async () => {
  await give([], null);
  const owner = await as(OWNER);
  for (const role of ['purchase_manager', 'production_manager', 'wholesale', 'kitchen']) {
    const x = await owner.call('POST', '/api/staff', { name: `New ${role}`, roles: [role], pin: '739154' });
    assert.equal(x.status, 400, role);
    assert.match(x.data.error, /needs/);
  }
  const had = db.prepare("SELECT id, name FROM users WHERE roles = 'purchase_manager'").get();
  await owner.ok('PUT', `/api/staff/${had.id}`, { name: had.name, roles: ['purchase_manager'], active: true });
  const { id } = await owner.ok('POST', '/api/staff', { name: 'New biller', roles: ['biller'], pin: '739154' });
  assert.equal((await owner.call('PUT', `/api/staff/${id}`, { name: 'New biller', roles: ['biller', 'wholesale'], active: true })).status, 400);
});

test('R126 without production or a central kitchen, the shop records what it makes', async () => {
  const sup = await as(SUNIL);
  const p = db.prepare("SELECT id FROM products WHERE track_stock = 1 AND active = 1 AND kind = 'standard'").get();
  await give(['central_kitchen'], null);
  assert.equal((await sup.call('POST', '/api/stock/bulk', { kind: 'baked', items: [{ product_id: p.id, qty: 3 }] })).status, 403, 'with a central kitchen it stays the production manager\'s (R55)');
  await give([], null);
  await sup.ok('POST', '/api/stock/bulk', { kind: 'baked', items: [{ product_id: p.id, qty: 3 }] });
});

test('R126 the plan\'s number of outlets: no more are opened, none is closed', async () => {
  const owner = await as(OWNER), n = db.prepare('SELECT COUNT(*) AS n FROM outlets WHERE active = 1').get().n;
  await give([], n);
  const x = await owner.call('POST', '/api/outlets', { name: 'One too many' });
  assert.equal(x.status, 400);
  assert.match(x.data.error, /Your BakeWise plan has/);
  await give([], n + 1);
  const o = await owner.ok('POST', '/api/outlets', { name: 'One more' });
  await give([], 1);
  await owner.ok('PUT', `/api/outlets/${o.id}`, { name: 'One more renamed' });
  await owner.ok('PUT', `/api/outlets/${o.id}`, { name: 'One more renamed', active: false });
  assert.equal((await owner.call('PUT', `/api/outlets/${o.id}`, { name: 'One more renamed', active: true })).status, 400, 'reopening counts too');
});

test('R126 a restore keeps the plan set now; a bakery new to a cloud brings its plan', async () => {
  await store.setPlan(bakery.id, { modules: ['cakes'], outlet_limit: 2 });
  const { bytes } = await exportBakery(hubDb, bakery.id);
  await store.setPlan(bakery.id, { modules: ['wholesale'], outlet_limit: 5 });
  await restoreBakery(hubDb, bytes, { confirm: 'Two Shops' });
  assert.deepEqual((await store.forBakery(bakery.id)).bakery.plan, { code: bakery.plan.code, modules: ['wholesale'], outlet_limit: 5 });
  const other = new DatabaseSync(':memory:'), otherStore = createSqliteHubStore(other);
  await restoreBakery(other, bytes);
  assert.deepEqual((await otherStore.forBakery(bakery.id)).bakery.plan.modules, ['cakes']);
  other.close();
});

test('R126 a bakery added before plans keeps every module, and one bakery\'s plan never reaches another', async () => {
  const old = await store.createBakery({ name: 'Older bakery' });
  assert.equal(old.plan.modules, null);
  const s = await store.createSite({ bakery_id: old.id, site_no: 1, name: 'Old main' });
  const hello = await (await fetch(`${hubUrl}/sync/v1/hello`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.token}` }, body: JSON.stringify({ protocol: 1, site_no: 1 }) })).json();
  assert.deepEqual(hello.plan, { code: `BW-${1000 + old.id}`, modules: null, outlet_limit: null });
});
