// The app run as the BakeWise cloud (SYNC_ROLE=hub, R116), on a temporary database only.
// Its Sites screen adds bakeries and sites, and every figure it shows belongs to one named bakery.
// By default the cloud's data is in a temporary SQLite file. With HUB_DATABASE_URL set (npm run test:cloud, which reads
// .env.cloud), the same tests run on PostgreSQL, in a throwaway schema that is dropped afterwards (R121).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = mkdtempSync(join(tmpdir(), 'cg-hub-'));
process.env.DB_PATH = join(folder, 'hub.sqlite');
process.env.SYNC_ROLE = 'hub';
const PG = !!process.env.HUB_DATABASE_URL;
if (PG) process.env.HUB_DATABASE_SCHEMA = `bakewise_test_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const { app, hubStore, hubDb } = await import('../server/index.js');
const { db } = await import('../server/db.js');
(await import('../scripts/sample-bakery.mjs')).loadSampleBakery();

const OWNER = '1234', KAVYA = '5555';
let server, base;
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
const push = (token, body) => fetch(`${base}/sync/v1/push`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
const order = (id, total) => ({ id, outlet_id: 1, total, status: 'fulfilled', invoice_no: `INV-${id}`, invoice_month: '2026-11', invoice_seq: id, business_date: '2026-11-30' });
const payment = (id, orderId, amount) => ({ id, order_id: orderId, amount, method: 'cash', business_date: '2026-11-30' });

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close(); db.close(); rmSync(folder, { recursive: true, force: true });
  if (PG) { await hubDb.exec(`DROP SCHEMA ${hubDb.schema} CASCADE`); await hubDb.end(); }
});

test('R116 the BakeWise cloud adds bakeries and their sites, and shows each bakery only its own figures', async () => {
  const owner = await as(OWNER);
  assert.ok(hubStore);
  const empty = await owner.ok('GET', '/api/sync/status');
  assert.equal(empty.role, 'hub');
  assert.deepEqual(empty.bakeries, []);
  const a = await owner.ok('POST', '/api/hub/bakeries', { name: 'Bakery A' });
  const b = await owner.ok('POST', '/api/hub/bakeries', { name: 'Bakery B' });
  assert.equal((await owner.call('POST', '/api/hub/bakeries', { name: 'bakery a' })).status, 409, 'no two bakeries with one name');
  const siteA = await owner.ok('POST', '/api/hub/sites', { bakery_id: a.id, site_no: 1, name: 'A main' });
  const siteB = await owner.ok('POST', '/api/hub/sites', { bakery_id: b.id, site_no: 1, name: 'B main' });
  assert.equal((await owner.call('POST', '/api/hub/sites', { bakery_id: a.id, site_no: 1, name: 'Again' })).status, 409);
  assert.equal((await owner.call('POST', '/api/hub/sites', { bakery_id: 999, site_no: 1, name: 'Nowhere' })).status, 404);
  // Both sites use record numbers 1 and 2: in one shared database they stay apart.
  assert.equal((await push(siteA.token, { protocol: 1, site_no: 1, after: 0, entries: [
    { seq: 1, tbl: 'orders', pk: '[1]', op: 'upsert', data: order(1, 500) }, { seq: 2, tbl: 'payments', pk: '[1]', op: 'upsert', data: payment(1, 1, 500) }] })).status, 200);
  assert.equal((await push(siteB.token, { protocol: 1, site_no: 1, after: 0, entries: [
    { seq: 1, tbl: 'orders', pk: '[1]', op: 'upsert', data: order(1, 90) }, { seq: 2, tbl: 'payments', pk: '[1]', op: 'upsert', data: payment(1, 1, 90) }] })).status, 200);
  const seeA = await owner.ok('GET', `/api/sync/status?bakery=${a.id}&date=2026-11-30`);
  const seeB = await owner.ok('GET', `/api/sync/status?bakery=${b.id}&date=2026-11-30`);
  assert.equal(seeA.bakery.name, 'Bakery A');
  assert.deepEqual(seeA.figures.map(f => [f.bills, f.sales, f.taken]), [[1, 500, 500]]);
  assert.deepEqual(seeB.figures.map(f => [f.bills, f.sales, f.taken]), [[1, 90, 90]]);
  assert.deepEqual(seeA.sites.map(x => x.name), ['A main']);
  assert.equal(JSON.stringify(seeA).includes('B main'), false);
  assert.equal(JSON.stringify([seeA, seeB]).includes(siteA.token), false, 'a site key is shown once, when it is made');
  // The counter and anyone without the owner's rights cannot see or change the cloud.
  const kavya = await as(KAVYA);
  assert.equal((await kavya.call('GET', '/api/sync/status')).status, 403);
  assert.equal((await kavya.call('POST', '/api/hub/bakeries', { name: 'Sneaky' })).status, 403);
  assert.equal((await owner.call('POST', '/api/sync/enrol', { hub_url: 'http://x', site_no: 1, token: 'y'.repeat(30) })).status, 400, 'the cloud is never a site');
});

// ---------- R117 head-office sign-in per bakery ----------
// A browser with its own cookie jar for /api/cloud. Passwords are made up at run time; none is written down.
function browser() {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(`${base}/api/cloud${path}`, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) { const c = set.split(';')[0]; cookie = c.endsWith('=') ? '' : c; }
    return { status: res.status, data: await res.json(), set };
  };
  return { call, ok: async (m, p, b) => { const x = await call(m, p, b); assert.ok(x.status < 400, `${m} ${p}: ${x.status} ${JSON.stringify(x.data)}`); return x.data; } };
}
const { randomBytes } = await import('node:crypto');
const newPassword = () => randomBytes(9).toString('base64url');

test('R117 head office signs in to its own bakery only, with a setup code it turns into its own password', async () => {
  const op = await as(OWNER);
  const st = await op.ok('GET', '/api/sync/status');
  const [a, b] = ['Bakery A', 'Bakery B'].map(n => st.bakeries.find(x => x.name === n));
  // The operator adds each bakery's owner; the code is shown once and never kept in the clear.
  const ownerA = await op.ok('POST', `/api/hub/bakeries/${a.id}/logins`, { name: 'Asha', login: '98450 12345' });
  const ownerB = await op.ok('POST', `/api/hub/bakeries/${b.id}/logins`, { name: 'Bala', login: 'bala@example.com' });
  assert.match(ownerA.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(ownerA.user.login, '9845012345');
  assert.equal(ownerA.user.role, 'owner');
  assert.equal((await op.call('POST', `/api/hub/bakeries/${b.id}/logins`, { name: 'Again', login: '+91 9845012345' })).status, 409, 'one login, one bakery');
  const listed = (await op.ok('GET', `/api/sync/status?bakery=${a.id}`)).logins;
  assert.deepEqual(listed.map(u => u.name), ['Asha']);
  assert.equal(JSON.stringify(listed).includes(ownerA.code), false);
  assert.equal((await hubDb.get('SELECT COUNT(*) AS n FROM hub_users WHERE setup_hash LIKE ? OR password_hash LIKE ?', `%${ownerA.code}%`, `%${ownerA.code}%`)).n, 0);
  // A till's staff cannot add cloud logins.
  assert.equal((await (await as(KAVYA)).call('POST', `/api/hub/bakeries/${a.id}/logins`, { name: 'X', login: 'x@example.com' })).status, 403);

  // Nothing is open without signing in.
  const asha = browser();
  assert.equal((await asha.call('GET', '/overview')).status, 401);
  assert.equal((await asha.call('POST', '/setup', { login: '9845012345', code: ownerB.code, password: newPassword() })).status, 400, "another login's code does not work");
  assert.equal((await asha.call('POST', '/setup', { login: '9845012345', code: ownerA.code, password: 'short' })).status, 400);
  const pwA = newPassword();
  const me = await asha.ok('POST', '/setup', { login: '9845012345', code: ownerA.code.toLowerCase(), password: pwA });
  assert.equal(me.bakery, 'Bakery A');
  assert.equal((await browser().call('POST', '/setup', { login: '9845012345', code: ownerA.code, password: newPassword() })).status, 400, 'a setup code works once');

  // Asha sees bakery A's figures, whatever bakery the request names.
  const ov = await asha.ok('GET', `/overview?date=2026-11-30&bakery=${b.id}&bakery_id=${b.id}`);
  assert.equal(ov.bakery, 'Bakery A');
  assert.deepEqual(ov.totals, { bills: 1, sales: 500, taken: 500, refunded: 0 });
  assert.deepEqual(ov.sites.map(s => s.name), ['A main']);
  assert.equal(JSON.stringify(ov).includes('B main'), false);
  assert.equal('token_hash' in ov.sites[0], false);

  // Bakery B's owner sees only B.
  const bala = browser();
  const pwB = newPassword();
  await bala.ok('POST', '/setup', { login: 'Bala@Example.com', code: ownerB.code, password: pwB });
  assert.deepEqual((await bala.ok('GET', '/overview?date=2026-11-30')).totals, { bills: 1, sales: 90, taken: 90, refunded: 0 });
  // A cloud sign-in is not a till sign-in, and a till session is not a cloud sign-in.
  assert.equal((await fetch(`${base}/api/orders`, { headers: { cookie: `bw_cloud=x` } })).status, 401);

  // The owner adds head office; head office sees figures but cannot manage logins.
  const hoCode = (await asha.ok('POST', '/logins', { name: 'Ravi', login: 'ravi@example.com', role: 'viewer' }));
  assert.equal(hoCode.user.bakery_id, a.id, 'the owner adds logins to their own bakery only');
  const ravi = browser();
  await ravi.ok('POST', '/setup', { login: 'ravi@example.com', code: hoCode.code, password: newPassword() });
  assert.equal((await ravi.ok('GET', '/overview?date=2026-11-30')).bakery, 'Bakery A');
  assert.equal((await ravi.call('GET', '/logins')).status, 403);
  assert.equal((await ravi.call('POST', '/logins', { name: 'Sneaky', login: 'sneak@example.com' })).status, 403);
  // Asha cannot touch bakery B's logins by number.
  const balaId = (await bala.ok('GET', '/me')).id;
  assert.equal((await asha.call('POST', `/logins/${balaId}/active`, { active: false })).status, 404);
  assert.equal((await asha.call('POST', `/logins/${balaId}/reset`)).status, 404);
  assert.equal((await asha.call('POST', `/logins/${me.id}/active`, { active: false })).status, 400, 'an owner cannot switch themselves off');

  // Switching Ravi off signs him out at once; a new code stops the old password.
  await asha.ok('POST', `/logins/${hoCode.user.id}/active`, { active: false });
  assert.equal((await ravi.call('GET', '/overview')).status, 401);
  await asha.ok('POST', `/logins/${hoCode.user.id}/active`, { active: true });
  const reset = await op.ok('POST', `/api/hub/bakeries/${a.id}/logins/${me.id}/reset`);
  assert.equal((await asha.call('GET', '/me')).status, 401, 'a reset signs the person out everywhere');
  assert.equal((await browser().call('POST', '/login', { login: '9845012345', password: pwA })).status, 401, 'the old password stopped working');
  const pwA2 = newPassword();
  await asha.ok('POST', '/setup', { login: '9845012345', code: reset.code, password: pwA2 });

  // Normal sign-in, password change and sign-out.
  const again = browser();
  const signed = await again.call('POST', '/login', { login: '+91 98450 12345', password: pwA2 });
  assert.equal(signed.status, 200);
  assert.match(signed.set, /HttpOnly/);
  assert.match(signed.set, /SameSite=Strict/);
  const pwA3 = newPassword();
  assert.equal((await again.call('POST', '/password', { current: 'wrong-one', password: pwA3 })).status, 400);
  await again.ok('POST', '/password', { current: pwA2, password: pwA3 });
  await again.ok('POST', '/logout');
  assert.equal((await again.call('GET', '/me')).status, 401);
  await again.ok('POST', '/login', { login: '9845012345', password: pwA3 });
  assert.equal((await hubDb.get('SELECT COUNT(*) AS n FROM hub_users WHERE password_hash LIKE ?', `%${pwA3}%`)).n, 0, 'passwords are kept only as a salted hash');

  // Five wrong passwords lock the login for 15 minutes, even with the right password after.
  const guess = browser();
  for (let i = 0; i < 5; i++) assert.equal((await guess.call('POST', '/login', { login: 'bala@example.com', password: newPassword() })).status, 401);
  assert.equal((await guess.call('POST', '/login', { login: 'bala@example.com', password: pwB })).status, 429);
  assert.equal((await guess.call('POST', '/login', { login: 'nobody@example.com', password: newPassword() })).status, 401, 'an unknown login gets the same answer as a wrong password');
});

test('R126 the operator sets a bakery\'s plan, and its owner sees only their own', async () => {
  const op = await as(OWNER);
  const a = await op.ok('POST', '/api/hub/bakeries', { name: 'Plan A', modules: [], outlet_limit: 2 });
  const b = await op.ok('POST', '/api/hub/bakeries', { name: 'Plan B', modules: ['cakes'] });
  assert.equal((await op.call('POST', '/api/hub/bakeries', { name: 'Plan C', modules: ['production'] })).status, 400);
  assert.equal((await (await as(KAVYA)).call('POST', `/api/hub/bakeries/${a.id}/plan`, { modules: ['finance'] })).status, 403, 'only the operator');
  const { code } = await op.ok('POST', `/api/hub/bakeries/${a.id}/logins`, { name: 'Ona', login: 'ona@example.com' });
  const me = browser();
  await me.ok('POST', '/setup', { login: 'ona@example.com', code, password: newPassword() });
  let p = await me.ok('GET', '/plan');
  assert.deepEqual([p.code, p.package, p.outlet_limit, p.modules.filter(m => m.has).length], [`BW-${1000 + a.id}`, 'POS & dashboard', 2, 0]);
  await op.ok('POST', `/api/hub/bakeries/${a.id}/plan`, { modules: ['cakes', 'online_shop'], outlet_limit: '' });
  p = await me.ok('GET', `/plan?bakery=${b.id}`);
  assert.deepEqual([p.code, p.package, p.outlet_limit], [`BW-${1000 + a.id}`, 'POS, cakes & online shop', null]);
  assert.ok((await me.call('POST', '/plan', { modules: ['finance'] })).status >= 400, 'the owner cannot change it');
  assert.equal((await browser().call('GET', '/plan')).status, 401);
});

test('R117 the head-office page is served only on the BakeWise cloud', async () => {
  const r = await fetch(`${base}/cloud`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /BakeWise head office/);
});

// ---------- R118 one bakery out of, and back into, the shared cloud ----------
test('R118 the operator exports one bakery and restores it without touching any other', async () => {
  const { gunzipSync, gzipSync } = await import('node:zlib');
  const { readdirSync, existsSync, readFileSync } = await import('node:fs');
  const { DatabaseSync } = await import('node:sqlite');
  const { createSqliteHubStore } = await import('../server/sync-hub.js');
  const { createHubAccounts } = await import('../server/hub-accounts.js');
  const { exportBakery, restoreBakery } = await import('../server/hub-export.js');
  const op = await as(OWNER);
  const st = await op.ok('GET', '/api/sync/status');
  const [a, b] = ['Bakery A', 'Bakery B'].map(n => st.bakeries.find(x => x.name === n));
  const cookie = (await fetch(`${base}/api/auth/pin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: OWNER }) })).headers.get('set-cookie').split(';')[0];
  const raw = (method, path, body, headers = {}) => fetch(base + path, { method, headers: { cookie, ...(body ? { 'content-type': 'application/octet-stream' } : {}), ...headers }, body });

  // Export: one bakery's file, nothing of the other.
  const res = await raw('GET', `/api/hub/bakeries/${a.id}/export`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /bakewise-\d+-bakery-a-.*\.json\.gz/);
  const fileA = Buffer.from(await res.arrayBuffer());
  const inside = JSON.parse(gunzipSync(fileA).toString());
  assert.equal(inside.bakery.name, 'Bakery A');
  assert.deepEqual(inside.sites.map(s => s.name), ['A main']);
  assert.ok(inside.users.length >= 2 && inside.users.every(u => !('bakery_id' in u)));
  assert.equal(JSON.stringify(inside).includes('B main') || JSON.stringify(inside).includes('bala@example.com'), false);
  assert.equal((await (await as(KAVYA)).call('GET', `/api/hub/bakeries/${a.id}/export`)).status, 403);

  // A mistake in bakery A: a wrong record arrives. Bakery B carries on.
  const figuresOf = async id => (await op.ok('GET', `/api/sync/status?bakery=${id}&date=2026-11-30`)).figures.map(f => [f.bills, f.sales, f.taken]);
  const bBefore = await figuresOf(b.id);
  await hubDb.run(`UPDATE hub_records SET data = ${PG ? "jsonb_set(data, '{total}', '99999')" : "json_set(data, '$.total', 99999)"} WHERE bakery_id = ? AND tbl = 'orders'`, a.id);
  assert.deepEqual(await figuresOf(a.id), [[1, 99999, 500]]);

  // Damaged, edited or foreign files are refused before anything changes.
  assert.equal((await raw('POST', '/api/hub/restore/check', Buffer.from('not a file'))).status, 400);
  const edited = { ...inside, records: inside.records.map(r => r[1] === 'orders' ? [...r.slice(0, 3), r[3].replace('500', '5')] : r) };
  assert.equal((await raw('POST', '/api/hub/restore/check', gzipSync(JSON.stringify(edited)))).status, 400, 'an edited file fails its checksum');
  const check = await (await raw('POST', '/api/hub/restore/check', fileA)).json();
  assert.deepEqual([check.bakery, check.replaces, check.sites], ['Bakery A', true, 1]);
  assert.equal((await raw('POST', '/api/hub/restore', fileA)).status, 400, 'replacing needs the bakery name typed');
  assert.equal((await raw('POST', '/api/hub/restore', fileA, { 'x-confirm-bakery': 'Bakery B' })).status, 400);
  assert.equal((await (await as(KAVYA)).call('POST', '/api/hub/restore', {})).status, 403);
  assert.deepEqual(await figuresOf(a.id), [[1, 99999, 500]], 'nothing changed yet');

  // Restore: bakery A is back as exported, its old state saved first, bakery B untouched, logins still work.
  const done = await (await raw('POST', '/api/hub/restore', fileA, { 'x-confirm-bakery': encodeURIComponent(' bakery a ') })).json();
  assert.equal(done.bakery, 'Bakery A');
  assert.deepEqual(await figuresOf(a.id), [[1, 500, 500]]);
  assert.deepEqual(await figuresOf(b.id), bBefore);
  const { backupsDir } = await import('../server/paths.js');
  assert.ok(existsSync(join(backupsDir, done.saved_before)) && readdirSync(backupsDir).some(f => f.endsWith('-before-restore.json.gz')));
  const before = JSON.parse(gunzipSync(readFileSync(join(backupsDir, done.saved_before))).toString());
  assert.equal(JSON.parse(before.records.find(r => r[1] === 'orders')[3]).total, 99999, 'the saved copy holds the state just before the restore');
  assert.equal((await hubDb.get('SELECT resend FROM hub_sites WHERE bakery_id = ?', a.id)).resend, 1, 'its sites will be asked to send everything again');
  assert.equal((await hubDb.get('SELECT resend FROM hub_sites WHERE bakery_id = ?', b.id)).resend, 0);

  // Moving a bakery: the same file restores into an empty cloud database, with the same number, sites and logins.
  const other = new DatabaseSync(join(folder, 'other-cloud.sqlite'));
  const otherStore = createSqliteHubStore(other);
  createHubAccounts(other);
  const moved = (await restoreBakery(other, fileA));
  assert.equal(moved.replaces, false);
  assert.deepEqual((await (await otherStore.forBakery(a.id)).figures('2026-11-30')).map(f => [f.bills, f.sales, f.taken]), [[1, 500, 500]]);
  assert.equal((await otherStore.bakeries()).length, 1);
  assert.equal(other.prepare('SELECT COUNT(*) AS n FROM hub_users WHERE bakery_id = ?').get(a.id).n, inside.users.length);
  // A cloud whose bakery of that number is someone else refuses it.
  const third = new DatabaseSync(join(folder, 'third-cloud.sqlite'));
  await createSqliteHubStore(third).createBakery({ name: 'Someone else', by: 'test' });
  createHubAccounts(third);
  await assert.rejects(() => restoreBakery(third, fileA), /is Someone else, not Bakery A/);
  assert.equal((await exportBakery(other, a.id)).counts.records, inside.counts.records);
  other.close(); third.close();
});

// ---------- R120 BakeWise invoices its bakeries ----------
test('R120 invoices: price list, GST by state, one number series, nothing billed twice, owner sees only their own', async () => {
  const { rupeesInWords } = await import('../server/hub-billing.js');
  assert.equal(rupeesInWords(11800), 'Eleven Thousand Eight Hundred Rupees Only');
  assert.equal(rupeesInWords(123456789.5), 'Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine Rupees and Fifty Paise Only');
  const op = await as(OWNER);
  const st = await op.ok('GET', '/api/sync/status');
  const [a, b] = ['Bakery A', 'Bakery B'].map(n => st.bakeries.find(x => x.name === n));
  // Bakery A's second site reports two outlets (a shop and the central kitchen) and 1,010 WhatsApp messages in October.
  const keyA = (await op.ok('POST', '/api/hub/sites', { bakery_id: a.id, site_no: 2, name: 'A kitchen' })).token;
  const entries = [{ seq: 1, tbl: 'outlets', pk: '[1]', op: 'upsert', data: { id: 1, name: 'A shop', active: 1 } }, { seq: 2, tbl: 'outlets', pk: '[2]', op: 'upsert', data: { id: 2, name: 'A kitchen', active: 1 } },
    { seq: 3, tbl: 'orders', pk: '[7]', op: 'upsert', data: order(7, 100) }];
  for (let i = 0; i < 1010; i++) entries.push({ seq: 4 + i, tbl: 'whatsapp_messages', pk: `[${i + 1}]`, op: 'upsert', data: { id: i + 1, order_id: 7, event: 'ready', status: 'sent', sent_at: '2026-10-15 10:00:00' } });
  assert.equal((await push(keyA, { protocol: 1, site_no: 2, after: 0, entries })).status, 200);

  // Nothing can be issued before BakeWise's and the bakery's details are in.
  const sub = { from: '2026-12-01', outlets: 2 };
  const pre = await op.ok('POST', `/api/hub/bakeries/${a.id}/invoices/preview`, { date: '2026-11-30', subscription: sub });
  assert.equal(pre.problems.length, 2);
  assert.equal((await op.call('POST', `/api/hub/bakeries/${a.id}/invoices`, { date: '2026-11-30', subscription: sub })).status, 400);
  assert.equal((await op.call('POST', '/api/hub/billing/settings', { seller_gstin: 'NOT-A-GSTIN' })).status, 400);
  await op.ok('POST', '/api/hub/billing/settings', { seller_name: 'Test Seller Pvt Ltd', seller_address: '1 Test Road, Bengaluru', seller_gstin: '29ABCDE1234F1Z5', upi_id: 'test@upi' });
  assert.equal((await op.call('POST', `/api/hub/bakeries/${a.id}/billing`, { legal_name: 'A Foods', address: 'Bengaluru', gstin: '27ABCDE1234F1Z5', state_code: '29' })).status, 400, 'GSTIN and state must agree');
  await op.ok('POST', `/api/hub/bakeries/${a.id}/billing`, { legal_name: 'A Foods', address: '2 Shop St, Bengaluru', state_code: '29' });
  await op.ok('POST', `/api/hub/bakeries/${b.id}/billing`, { legal_name: 'B Foods', address: '3 Pune Rd, Pune', gstin: '27AAAAA0000A1Z5' });
  const billing = await op.ok('GET', `/api/hub/bakeries/${a.id}/billing`);
  assert.deepEqual([billing.suggest.outlets, billing.suggest.setup_done, billing.suggest.setup_waive], [2, false, true], 'two outlets: the central kitchen counts as one');

  // Bakery A, same state: CGST + SGST. Subscription, free set-up, and 10 WhatsApp messages above 1,000 at cost.
  const kavya = await as(KAVYA);
  assert.equal((await kavya.call('POST', `/api/hub/bakeries/${a.id}/invoices`, { date: '2026-11-30', subscription: sub })).status, 403);
  const inv1 = await op.ok('POST', `/api/hub/bakeries/${a.id}/invoices`, { date: '2026-11-30', subscription: sub, setup: 'auto', whatsapp: { from: '2026-10', to: '2026-10' } });
  assert.equal(inv1.invoice_no, 'BW/2026-27/0001');
  assert.deepEqual(inv1.lines.map(l => [l.kind, l.qty, l.amount]), [['subscription', 2, 20000], ['setup', 1, 0], ['whatsapp', 10, 1.15]]);
  assert.deepEqual([inv1.taxable, inv1.cgst, inv1.sgst, inv1.igst, inv1.total], [20001.15, 1800.1, 1800.1, 0, 23601.35]);
  assert.equal(inv1.due_date, '2026-12-15');
  assert.ok(inv1.lines[0].description.includes('2026-12-01 to 2027-11-30'));
  // Nothing billed twice, and no back-dating.
  assert.equal((await op.call('POST', `/api/hub/bakeries/${a.id}/invoices`, { date: '2026-11-30', subscription: { from: '2027-06-01', outlets: 2 } })).status, 409);
  assert.equal((await op.call('POST', `/api/hub/bakeries/${a.id}/invoices`, { date: '2026-11-30', setup: 'charge' })).status, 409);
  assert.equal((await op.call('POST', `/api/hub/bakeries/${a.id}/invoices`, { date: '2026-11-30', whatsapp: { from: '2026-09', to: '2026-10' } })).status, 409);
  assert.equal((await op.call('POST', `/api/hub/bakeries/${a.id}/invoices`, { date: '2026-11-30', whatsapp: { from: '2026-11', to: '2026-11' } })).status, 400, 'only months that have ended');
  assert.equal((await op.call('POST', `/api/hub/bakeries/${b.id}/invoices`, { date: '2026-11-29', setup: 'charge' })).status, 400, 'not dated before the last invoice');

  // Bakery B, another state: IGST. With no free set-ups left, the set-up is charged.
  await op.ok('POST', '/api/hub/billing/settings', { free_setups: '0' });
  const inv2 = await op.ok('POST', `/api/hub/bakeries/${b.id}/invoices`, { date: '2026-12-01', setup: 'auto', subscription: { from: '2026-12-01', outlets: 1 } });
  assert.equal(inv2.invoice_no, 'BW/2026-27/0002');
  assert.deepEqual([inv2.taxable, inv2.cgst, inv2.igst, inv2.total], [40000, 0, 7200, 47200]);
  // Cancelled stays in the series; paid needs a reference and cannot be cancelled.
  assert.equal((await op.call('POST', `/api/hub/invoices/${inv2.id}/cancel`, {})).status, 400);
  await op.ok('POST', `/api/hub/invoices/${inv2.id}/cancel`, { reason: 'Wrong outlet count' });
  const inv3 = await op.ok('POST', `/api/hub/bakeries/${b.id}/invoices`, { date: '2026-12-01', setup: 'charge', subscription: { from: '2026-12-01', outlets: 2 } });
  assert.equal(inv3.invoice_no, 'BW/2026-27/0003', 'a cancelled number is never reused');
  assert.equal((await op.call('POST', `/api/hub/invoices/${inv1.id}/paid`, { date: '2026-12-05' })).status, 400);
  await op.ok('POST', `/api/hub/invoices/${inv1.id}/paid`, { date: '2026-12-05', ref: 'UTR123' });
  assert.equal((await op.call('POST', `/api/hub/invoices/${inv1.id}/cancel`, { reason: 'x' })).status, 409);
  // An issued invoice keeps the details it was made with.
  await op.ok('POST', '/api/hub/billing/settings', { seller_name: 'Renamed Seller', subscription_price: '12000' });
  const again = await op.ok('GET', `/api/hub/invoices/${inv1.id}`);
  assert.equal(again.seller.name, 'Test Seller Pvt Ltd');
  assert.equal(again.total, 23601.35);
  assert.match(again.html, /Tax invoice/);
  assert.match(again.html, /BW\/2026-27\/0001/);
  assert.match(again.html, /Twenty Three Thousand Six Hundred One Rupees and Thirty Five Paise Only/);
  assert.match(again.html, /PAID 2026-12-05/);

  // The bakery's owner sees their own invoices at /cloud; head office and other bakeries do not.
  const ownerCode = await op.ok('POST', `/api/hub/bakeries/${a.id}/logins`, { name: 'Billing owner', login: 'billing-owner@example.com' });
  const ownerA = browser();
  await ownerA.ok('POST', '/setup', { login: 'billing-owner@example.com', code: ownerCode.code, password: newPassword() });
  const mine = await ownerA.ok('GET', '/invoices');
  assert.deepEqual(mine.map(i => i.invoice_no), ['BW/2026-27/0001']);
  assert.match((await ownerA.ok('GET', `/invoices/${inv1.id}`)).html, /A Foods/);
  assert.equal((await ownerA.call('GET', `/invoices/${inv3.id}`)).status, 404, "another bakery's invoice is not there");
  const viewerCode = await ownerA.ok('POST', '/logins', { name: 'Billing viewer', login: 'billing-viewer@example.com', role: 'viewer' });
  const viewer = browser();
  await viewer.ok('POST', '/setup', { login: 'billing-viewer@example.com', code: viewerCode.code, password: newPassword() });
  assert.equal((await viewer.call('GET', '/invoices')).status, 403);
});

// ---------- R121 on PostgreSQL, the database itself keeps bakeries apart ----------
test('R128 the Company screen shows BakeWise its own business, and no bakery\'s sales', async () => {
  const op = await as(OWNER);
  assert.equal((await (await as(KAVYA)).call('GET', '/api/hub/company')).status, 403);
  const { companyView } = await import('../server/hub-company.js');
  const invoices = await hubDb.all("SELECT * FROM hub_invoices WHERE status != 'cancelled'");
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.005, `${a} is not ${b}`);
  const sum = (rows, k) => rows.reduce((t, r) => t + r[k], 0);
  const d = await companyView(hubDb, hubStore, '2026-12-10');
  const fy = invoices.filter(i => i.invoice_date >= '2026-04-01' && i.invoice_date <= '2026-12-10');
  near(d.totals.billed_fy, sum(fy, 'total'));
  near(d.totals.billed_fy_net, sum(fy, 'taxable'));
  near(d.totals.received_fy, sum(invoices.filter(i => i.status === 'paid'), 'total'));
  near(d.totals.owed, sum(invoices.filter(i => i.status === 'issued'), 'total'));
  assert.equal(d.totals.overdue, 0, 'due dates: 15 days');
  assert.equal(d.months.length, 12);
  assert.equal(d.months.at(-1).month, '2026-12');
  const a = d.bakeries.find(b => b.name === 'Bakery A'), b = d.bakeries.find(x => x.name === 'Bakery B');
  assert.deepEqual([a.state, a.paid_outlets, a.yearly, a.ends], ['Subscribed', 2, 20000, '2027-11-30']);
  assert.deepEqual([b.state, b.paid_outlets, b.yearly], ['Subscribed', 2, 20000], 'the cancelled invoice does not count');
  assert.equal(d.totals.yearly, 40000);
  // Later: the unpaid invoice is overdue, then the renewal is near, then over.
  const jan = await companyView(hubDb, hubStore, '2027-01-10');
  near(jan.totals.overdue, b.owed);
  assert.ok(jan.attention.some(x => x.bakery === b.id && x.level === 'bad' && /overdue/.test(x.what)));
  assert.ok((await companyView(hubDb, hubStore, '2027-10-15')).attention.some(x => x.bakery === a.id && /Subscription ends on 2027-11-30/.test(x.what)));
  const after = await companyView(hubDb, hubStore, '2027-12-01');
  assert.equal(after.bakeries.find(x => x.id === a.id).state, 'Subscription ended');
  assert.equal(after.totals.yearly, 0);
  // Bakeries' bills, customers and money are not in it.
  const text = JSON.stringify(await op.ok('GET', '/api/hub/company'));
  for (const word of ['"bills"', '"sales"', '"taken"', 'customer', 'INV-']) assert.ok(!text.includes(word), word);
});

test('R129 the operator lists are searched on the server, and money is for the admin only', async () => {
  const op = await as(OWNER), k = await as(KAVYA);
  const all = await op.ok('GET', '/api/hub/list/bakeries');
  assert.equal(all.total, all.rows.length);
  assert.deepEqual((await op.ok('GET', '/api/hub/list/bakeries?q=bakery%20B')).rows.map(b => b.name), ['Bakery B']);
  const b = all.rows.find(x => x.name === 'Bakery B');
  assert.ok((await op.ok('GET', `/api/hub/list/bakeries?q=${b.code.toLowerCase()}`)).rows.some(x => x.id === b.id), 'found by its ID');
  assert.ok('owed' in b);
  const c = (await op.ok('GET', '/api/hub/counts')).counts;
  assert.equal(c.bakeries.all, all.total);
  assert.equal(Object.entries(c.bakeries).reduce((t, [s, n]) => t + (s === 'all' ? 0 : n), 0), all.total, 'every bakery has one status');
  for (const [s, n] of Object.entries(c.bakeries)) if (s !== 'all') assert.equal((await op.ok('GET', `/api/hub/list/bakeries?status=${s}`)).total, n);
  for (const name of ['shops', 'logins', 'invoices', 'subscriptions']) for (const [s, n] of Object.entries(c[name])) {
    assert.equal((await op.ok('GET', `/api/hub/list/${name}${s === 'all' ? '' : `?state=${s}`}`)).total, n, `${name} ${s}`);
  }
  assert.equal((await op.ok('GET', '/api/auth/info')).hub, true, 'the sign-in page shows the company, not the POS');
  assert.equal((await op.call('GET', '/api/hub/list/constructor')).status, 404);
  assert.equal((await op.call('GET', '/api/hub/bakeries/99999/summary')).status, 404);
  assert.equal((await op.call('GET', '/api/hub/bakeries/99999/day')).status, 404);
  const s = await op.ok('GET', `/api/hub/bakeries/${b.id}/summary`);
  assert.equal(s.code, b.code);
  // Nothing secret, and no bakery's bills or customers.
  const text = JSON.stringify([all, s, await op.ok('GET', '/api/hub/list/logins'), await op.ok('GET', '/api/hub/list/shops')]);
  for (const word of ['password_hash', 'setup_hash', 'token_hash', '"sales"', 'INV-', 'customer']) assert.ok(!text.includes(word), word);
  // Someone with a role below admin: refused, or without money.
  for (const name of ['invoices', 'subscriptions', 'attention']) assert.equal((await k.call('GET', `/api/hub/list/${name}`)).status, 403, name);
  const seen = await k.call('GET', '/api/hub/list/bakeries');
  if (seen.status === 200) assert.ok(!/"(owed|overdue|yearly|ends)"/.test(JSON.stringify(seen.data)));
});

test('R129 a list gives at most 500 rows, with the true total', async () => {
  const { createHubLists, LIMIT } = await import('../server/hub-lists.js');
  await hubDb.tx(async t => { for (let i = 0; i < LIMIT + 5; i++) await t.run('INSERT INTO hub_bakeries (name, created_at) VALUES (?, ?)', `Many ${i}`, '2026-12-01 10:00:00'); });
  const r = await createHubLists(hubDb, hubStore).list('bakeries', { q: 'many' }, { today: '2026-12-10', admin: true });
  assert.deepEqual([r.rows.length, r.total], [LIMIT, LIMIT + 5]);
  await hubDb.run("DELETE FROM hub_bakeries WHERE name LIKE 'Many %'");
});

test('R121 on PostgreSQL, the restricted role sees only the bakery it is working for', { skip: !PG && 'runs only with HUB_DATABASE_URL (npm run test:cloud)' }, async () => {
  assert.equal(hubStore.kind, 'pg');
  const op = await as(OWNER);
  const st = await op.ok('GET', '/api/sync/status');
  assert.equal(st.store, 'pg');
  const [a, b] = ['Bakery A', 'Bakery B'].map(n => st.bakeries.find(x => x.name === n));
  const all = (await hubDb.get('SELECT COUNT(DISTINCT bakery_id) AS n FROM hub_records')).n;
  assert.ok(all >= 2, 'the operator connection sees every bakery');
  // As bakery A, even a query with no bakery filter returns only bakery A's rows.
  const seen = await hubDb.asBakery(a.id, t => t.all('SELECT DISTINCT bakery_id FROM hub_records'));
  assert.deepEqual(seen.map(r => r.bakery_id), [a.id]);
  assert.deepEqual((await hubDb.asBakery(a.id, t => t.all('SELECT id FROM hub_bakeries'))).map(r => r.id), [a.id]);
  // Writing a record into bakery B while working for bakery A is refused by the database.
  await assert.rejects(() => hubDb.asBakery(a.id, t => t.run(`INSERT INTO hub_records (bakery_id, site_no, tbl, pk, data, seq, received_at) VALUES (?, 1, 'orders', '[999]', '{}', 1, 'now')`, b.id)),
    /row-level security/);
  // With no bakery named, the role sees nothing at all, and the tables without a policy are closed to it.
  const c = await hubDb.pool.connect();
  try {
    await c.query('BEGIN'); await c.query('SET LOCAL ROLE bakewise_app');
    assert.equal((await c.query('SELECT COUNT(*) AS n FROM hub_records')).rows[0].n, 0);
    await assert.rejects(() => c.query('SELECT * FROM hub_users'), /permission denied/);
  } finally { await c.query('ROLLBACK'); c.release(); }
});
