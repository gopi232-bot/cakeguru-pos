// R122: a new installation starts blank, with no sign-in until its first owner is set up on the server computer.
// R123: a new finance workspace has no budgets or suppliers, and its start month is the owner's choice.
// R124: no bakery's one-time data corrections ship in the product. Temporary database only.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomInt } from 'node:crypto';
import { request as httpRequest } from 'node:http';

const folder = mkdtempSync(join(tmpdir(), 'cg-clean-'));
process.env.DB_PATH = join(folder, 'new.sqlite');
process.env.FINANCE_WORKSPACE_ENABLED = '1';
const { app } = await import('../server/index.js');
const { db, getSettings } = await import('../server/db.js');
const { emptyWorkspace, setStartMonth, thisMonthStart } = await import('../public/finance-workspace-model.js');

let server, base, port;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  port = server.address().port;
  base = `http://127.0.0.1:${port}`;
});
after(() => { server.close(); db.close(); rmSync(folder, { recursive: true, force: true }); });

const post = async (path, body, headers = {}) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0] };
};
const get = async path => (await fetch(base + path)).json();
// fetch won't send a made-up Host header, so a visitor from another address is imitated with a plain request.
const postWithHost = (path, body, host) => new Promise((resolve, reject) => {
  const r = httpRequest({ host: '127.0.0.1', port, path, method: 'POST', headers: { 'content-type': 'application/json', host } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
  r.on('error', reject);
  r.end(JSON.stringify(body));
});

const pin = String(randomInt(2000000, 9999999));
const password = `pw-${randomInt(10000000, 99999999)}`;
const owner = { bakery_name: 'Hill Road Bakery', name: 'Asha', login: 'asha@example.test', password, pin };

test('R122 a new installation has no sample data and nobody who can sign in', async () => {
  for (const table of ['users', 'products', 'customers', 'standing_orders', 'discount_codes', 'closures', 'seasons', 'departments', 'cake_templates', 'cake_selections', 'cake_flavours', 'orders', 'kitchen_counters']) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
  }
  const s = getSettings();
  for (const key of ['bakery_name', 'platforms', 'delivery_charges', 'storage_spots']) assert.equal(s[key], '', key);
  assert.equal(s.manager_pin_hash, undefined);
  const info = await get('/api/auth/info');
  assert.equal(info.needs_setup, true);
  assert.equal(info.default_admin_pin, false);
  for (const guess of ['1234', '0000', '1111', '2222']) assert.equal((await post('/api/auth/pin', { pin: guess })).status, 401, 'no PIN works');
});

test('R122 only the server computer can create the first owner, with a PIN that is not easy to guess', async () => {
  assert.equal(await postWithHost('/api/auth/first-owner', owner, 'bakery.example.test'), 403);
  assert.equal((await post('/api/auth/first-owner', owner, { 'x-forwarded-for': '203.0.113.9' })).status, 403);
  assert.equal((await post('/api/auth/first-owner', owner, { origin: 'https://elsewhere.example.test' })).status, 403);
  for (const bad of [{ pin: '1234' }, { pin: '0000' }, { pin: '654321' }, { pin: '12' }, { password: 'short' }, { bakery_name: '' }, { name: '' }, { login: 'nobody' }, { gstin: '29ABC' }, { fssai: '123' }, { tax_rate: '7' }]) {
    assert.equal((await post('/api/auth/first-owner', { ...owner, ...bad })).status, 400, JSON.stringify(Object.keys(bad)));
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0, 'a refused set-up saves nothing');
  assert.equal(getSettings().bakery_name, '');
});

test('R122 the first owner signs in with their own PIN and password, and set-up cannot run twice', async () => {
  // With the optional part left blank nothing else changes. Undone, so the full form can be tried on the same database.
  assert.equal((await post('/api/auth/first-owner', { ...owner, address: '', gstin: '', fssai: '', tax_rate: '' })).status, 200);
  for (const [k, v] of Object.entries({ address: '', gstin: '', state_code: '', tax_rate: '5' })) assert.equal(getSettings()[k], v, k);
  db.exec('DELETE FROM staff_audit; DELETE FROM users');
  const details = { address: '4 Hill Road', gstin: '27abcde1234f1z5', fssai: '12345678901234', tax_rate: '0', prices_include_tax: true };
  assert.equal((await post('/api/auth/first-owner', { ...owner, ...details })).status, 200);
  for (const [k, v] of Object.entries({ bakery_name: 'Hill Road Bakery', address: '4 Hill Road', phone: '', gstin: '27ABCDE1234F1Z5', state_code: '27', fssai: '12345678901234', tax_rate: '0', prices_include_tax: '1' })) assert.equal(getSettings()[k], v, k);
  assert.equal(db.prepare('SELECT roles FROM users').get().roles, 'admin');
  assert.equal((await post('/api/auth/pin', { pin })).status, 200);
  assert.equal((await post('/api/auth/dash/login', { login: owner.login, password })).status, 200);
  assert.equal((await post('/api/auth/first-owner', { ...owner, name: 'Second' })).status, 409);
  assert.equal((await get('/api/auth/info')).needs_setup, false);
});

test('R123 a new finance workspace has zero budgets, no suppliers and starts this month unless the owner chooses', () => {
  const state = emptyWorkspace();
  assert.equal(state.startDate, thisMonthStart());
  assert.ok(Object.values(state.budgets).every(amount => amount === 0));
  assert.equal(state.vendors.length, 0);
  setStartMonth(state, '2025-04', '2026-12-01');
  assert.equal(state.startDate, '2025-04-01');
  assert.throws(() => setStartMonth(state, '2027-01', '2026-12-01'), /earlier/);
  state.purchases.push({ date: '2025-04-02' });
  assert.throws(() => setStartMonth(state, '2025-05', '2026-12-01'), /cannot be moved/);
});

test('R123 the finance set-up saves the chosen start month and refuses a future one', async () => {
  const financePin = String(randomInt(100000000, 999999999));
  const info = await get('/api/finance-workspace/info');
  assert.equal(info.setupRequired, true);
  assert.equal(info.startMonth, thisMonthStart().slice(0, 7));
  assert.equal((await post('/api/finance-workspace/setup', { pin: financePin, startMonth: '2999-01' })).status, 400);
  assert.equal((await get('/api/finance-workspace/info')).setupRequired, true);
  assert.equal((await post('/api/finance-workspace/setup', { pin: financePin, startMonth: '2025-04' })).status, 200);
  assert.equal((await get('/api/finance-workspace/info')).startMonth, '2025-04');
  const signedIn = await post('/api/finance-workspace/login', { department: 'owner', pin: financePin });
  assert.equal(signedIn.data.state.startDate, '2025-04-01');
  assert.deepEqual(signedIn.data.state.vendors, []);
});

test('R124 the product holds no one-time data corrections for any bakery', () => {
  const root = new URL('../', import.meta.url);
  const server = readdirSync(new URL('server/', root));
  assert.deepEqual(server.filter(f => /finance-(day-book|october|september|sales-reconciliation|purchase-import|budget-import)/.test(f)), []);
  assert.doesNotMatch(readFileSync(new URL('scripts/finance-hosted.mjs', root), 'utf8'), /OCTOBER|SEPTEMBER|_IMPORT|DAY_BOOK|RECONCILIATION|REMOVAL|BUDGET_BASIS/);
});

test("R125 customer apps and finance screens carry the bakery's own name, never another's", async () => {
  const names = async () => Promise.all(['shop', 'portal'].map(async app => (await get(`/manifest-${app}.webmanifest`)).name));
  assert.deepEqual(await names(), ['Hill Road Bakery — Order cakes online', 'Hill Road Bakery — Wholesale portal']);
  assert.equal((await get('/api/finance-workspace/info')).bakeryName, 'Hill Road Bakery');
  db.prepare("UPDATE settings SET value = '' WHERE key = 'bakery_name'").run();
  assert.deepEqual(await names(), ['Order cakes online', 'Wholesale portal']);
  const files = readdirSync(new URL('../public/', import.meta.url)).filter(f => /\.(js|html|css|webmanifest)$/.test(f));
  assert.deepEqual(files.filter(f => /cake ?guru/i.test(readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8'))), []);
});

