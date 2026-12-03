// R127: the BakeWise cloud set up for the internet. Temporary databases only.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const folder = mkdtempSync(join(tmpdir(), 'cg-pub-'));
process.env.DB_PATH = join(folder, 'cloud.sqlite');
Object.assign(process.env, { SYNC_ROLE: 'hub', HUB_PUBLIC: '1', HUB_ADMIN_HOST: 'admin.example.test' });
delete process.env.HUB_DATABASE_URL;
const { app, hubDb } = await import('../server/index.js');
const { db, setPassword } = await import('../server/db.js');
const { databaseProblem } = await import('../server/hub-guard.js');
const { backupCloud, backupCloudIfDue, cloudBackup, listCloudBackups, restoreCloud } = await import('../server/hub-backup.js');
const { sqliteHubDb } = await import('../server/hub-db.js');
const { createSqliteHubStore } = await import('../server/sync-hub.js');
const { createHubAccounts } = await import('../server/hub-accounts.js');
const { createHubBilling } = await import('../server/hub-billing.js');

let server, port, cookie = '';
const password = randomBytes(12).toString('base64url'), first = randomBytes(12).toString('base64url');
// http.request, because fetch does not let a test choose the Host.
const call = (method, path, body, { host = 'admin.example.test', headers = {} } = {}) => new Promise((ok, bad) => {
  const r = http.request({ port, host: '127.0.0.1', method, path, headers: { host, 'x-cg-app': 'dash', 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers } }, res => {
    let text = '';
    res.on('data', d => { text += d; }).on('end', () => {
      let data = null; try { data = JSON.parse(text); } catch { /* a page */ }
      ok({ status: res.statusCode, data, headers: res.headers });
    });
  });
  r.on('error', bad);
  r.end(body === undefined ? undefined : JSON.stringify(body));
});
const owners = { host: 'app.example.test' };
function code(secret, at = Date.now()) {
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret].map(c => B32.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const mac = createHmac('sha1', key).update(msg).digest(), o = mac[19] & 15;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}

before(async () => {
  db.prepare("INSERT INTO users (name, roles, login, must_change_password) VALUES ('Op', 'admin', 'op@example.com', 1)").run();
  setPassword(db.prepare('SELECT id FROM users').get().id, first);
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  port = server.address().port;
});
after(() => { server.close(); db.close(); rmSync(folder, { recursive: true, force: true }); });

test('R127 the till, shop, portal, payments, finance, PIN and devices do not exist on the public cloud', async () => {
  for (const host of ['admin.example.test', 'app.example.test']) {
    for (const [m, p] of [['GET', '/shop'], ['GET', '/portal'], ['GET', '/finance'], ['GET', '/index.html'], ['GET', '/shop.html'], ['GET', '/sw.js'], ['GET', '/pay/abc'], ['GET', '/uploads/x.jpg'],
      ['POST', '/razorpay/webhook'], ['POST', '/api/auth/pin'], ['POST', '/api/auth/clock'], ['POST', '/api/auth/enroll'], ['POST', '/api/auth/first-owner'], ['POST', '/API/Auth/PIN/'], ['POST', '/api/auth/%70in'], ['POST', '//api/auth/pin'],
      ['GET', '/api/shop/info'], ['POST', '/api/portal/login'], ['GET', '/api/orders'], ['POST', '/api/orders'], ['PUT', '/api/settings'], ['GET', '/api/customers'], ['POST', '/api/finance-workspace/login'],
      ['POST', '/api/sync/enrol'], ['POST', '/api/auth/account/2fa/disable'], ['GET', '/api/backups/x'], ['GET', '/icons/../index.html']]) {
      assert.equal((await call(m, p, m === 'GET' ? undefined : {}, { host })).status, 404, `${host} ${m} ${p}`);
    }
    assert.equal((await call('GET', '/healthz', undefined, { host })).status, 200);
    for (const p of ['/app.js', '/operator.js', '/app.css', '/cloud.js', '/brand/bakewise-mark.svg', '/icons/staff-192.png', '/brand/fonts/bricolage-grotesque.woff2']) assert.equal((await call('GET', p, undefined, { host })).status, 200, p);
  }
});

test('R127 the operator and the owners have separate addresses', async () => {
  assert.equal((await call('GET', '/')).headers.location, '/dashboard');
  assert.equal((await call('GET', '/', undefined, owners)).headers.location, '/cloud');
  assert.equal((await call('GET', '/dashboard')).status, 200);
  assert.equal((await call('GET', '/cloud')).status, 404);
  assert.equal((await call('POST', '/sync/v1/hello', {})).status, 404);
  assert.equal((await call('GET', '/cloud', undefined, owners)).status, 200);
  for (const p of ['/dashboard', '/api/auth/info', '/api/sync/status', '/api/hub/billing/settings']) assert.equal((await call('GET', p, undefined, owners)).status, 404, p);
  assert.equal((await call('POST', '/api/auth/dash/login', {}, owners)).status, 404);
  assert.equal((await call('GET', '/api/cloud/me', undefined, owners)).status, 401);
  assert.equal((await call('POST', '/sync/v1/hello', {}, owners)).status, 401);
});

test('R127 an operator must have their own password and one-time codes before seeing any bakery', async () => {
  let r = await call('POST', '/api/auth/dash/login', { login: 'op@example.com', password: first });
  assert.equal(r.status, 200);
  cookie = r.headers['set-cookie'][0].split(';')[0];
  assert.equal(r.data.user.codes_needed, true);
  for (const p of ['/settings', '/products', '/cake-config', '/departments', '/outlets', '/day', '/auth/me']) assert.equal((await call('GET', `/api${p}`)).status, 200, p);
  assert.equal((await call('GET', '/api/sync/status')).data.code, 'OWN_PASSWORD');
  assert.equal((await call('POST', '/api/auth/account/password', { current: first, password })).status, 200);
  for (const [m, p] of [['GET', '/sync/status'], ['GET', '/Sync/Status/'], ['GET', '/staff'], ['POST', '/hub/bakeries'], ['GET', '/hub/billing/settings'], ['POST', '/hub/restore']]) {
    assert.equal((await call(m, `/api${p}`, m === 'GET' ? undefined : {})).data.code, 'CODES_NEEDED', p);
  }
  const { secret } = (await call('POST', '/api/auth/account/2fa/setup', {})).data;
  assert.equal((await call('POST', '/api/auth/account/2fa/enable', { code: code(secret, Date.now() - 30000) })).status, 200);
  const st = await call('GET', '/api/sync/status');
  assert.equal(st.status, 200);
  assert.deepEqual(Object.keys(st.data.backup), ['at', 'error']);
  assert.equal((await call('GET', '/api/settings')).data.cloud_server, true);
  assert.equal((await call('POST', '/api/hub/bakeries', { name: 'Bakery One', modules: ['cakes'] })).status, 200);
  cookie = '';
  assert.equal((await call('POST', '/api/auth/dash/login', { login: 'op@example.com', password })).data.code, 'OTP', 'the code is asked from now on');
  r = await call('POST', '/api/auth/dash/login', { login: 'op@example.com', password, code: code(secret) });
  assert.equal(r.status, 200);
  cookie = r.headers['set-cookie'][0].split(';')[0];
});

test('R127 a public cloud refuses a database it cannot identify', () => {
  const url = 'postgresql://u:p@db.example.test:5432/postgres', on = { HUB_PUBLIC: '1', HUB_DATABASE_URL: url };
  assert.match(databaseProblem(on), /HUB_DATABASE_CA/);
  assert.equal(databaseProblem({ ...on, HUB_DATABASE_CA: '/certs/x' }), null);
  assert.equal(databaseProblem({ HUB_DATABASE_URL: url }), null, 'a trial on this computer is unchanged');
  assert.equal(databaseProblem({ HUB_PUBLIC: '1' }), null);
  for (const extra of ['?sslmode=disable', '?sslrootcert=x', '?host=other.example.test']) assert.match(databaseProblem({ ...on, HUB_DATABASE_URL: url + extra, HUB_DATABASE_CA: '/certs/x' }), /must not change/);
});

function emptyCloud(name) {
  const raw = new DatabaseSync(join(folder, name)), q = sqliteHubDb(raw);
  createHubBilling(q, createSqliteHubStore(raw)); createHubAccounts(q);
  return { raw, q };
}
test('R127 a nightly cloud backup restores everything into an empty cloud, and nothing else', async () => {
  const { id } = await hubDb.get('SELECT id FROM hub_bakeries');
  const op = (p, b) => call('POST', `/api${p}`, b);
  const site = await op('/hub/sites', { bakery_id: id, site_no: 1, name: 'Main' });
  assert.equal(site.status, 200, JSON.stringify(site.data));
  assert.equal((await op(`/hub/bakeries/${id}/logins`, { name: 'Ona', login: 'ona@example.com' })).status, 200);
  await hubDb.run("INSERT INTO hub_records (bakery_id, site_no, tbl, pk, data, deleted, seq, received_at) VALUES (?, 1, 'orders', '[1]', ?, 0, 1, '2026-12-02 10:00:00')", id, JSON.stringify({ id: 1, total: 99.5 }));
  await hubDb.run("INSERT INTO hub_billing_settings (key, value) VALUES ('legal_name', 'Test Seller')");
  const dirs = [join(folder, 'a'), join(folder, 'b')];
  const made = await backupCloud(hubDb, dirs);
  assert.deepEqual([made.counts.hub_bakeries, made.counts.hub_sites, made.counts.hub_records, made.counts.hub_users], [1, 1, 1, 1]);
  assert.deepEqual(readdirSync(dirs[0]), readdirSync(dirs[1]), 'the second copy is the same');
  const bytes = readFileSync(join(dirs[1], made.name));

  const to = emptyCloud('empty.sqlite');
  await restoreCloud(to.q, bytes);
  for (const t of ['hub_bakeries', 'hub_users', 'hub_billing_settings', 'hub_records']) assert.deepEqual(await to.q.all(`SELECT * FROM ${t}`), await hubDb.all(`SELECT * FROM ${t}`), t);
  const s = await to.q.get('SELECT * FROM hub_sites');
  assert.equal(s.resend, 1, 'the site sends everything again');
  assert.equal((await to.q.all('SELECT * FROM hub_sessions')).length, 0);
  await assert.rejects(restoreCloud(to.q, bytes), /not empty/);
  to.raw.close();
  const damaged = Buffer.from(bytes); damaged[damaged.length - 20] ^= 1;
  const other = emptyCloud('other.sqlite');
  await assert.rejects(restoreCloud(other.q, damaged), /damaged/);
  assert.equal((await other.q.all('SELECT * FROM hub_bakeries')).length, 0);
  other.raw.close();
});

test('R127 restoring the server\'s own backup asks every site to send again', async () => {
  const { backupNow } = await import('../server/backup.js');
  const { backupsDir } = await import('../server/paths.js');
  const { name } = backupNow(db, {}, 'manual');
  // In a process of its own, so this test's open database is not replaced.
  const { execFileSync } = await import('node:child_process');
  const to = join(folder, 'back', 'cloud.sqlite');
  execFileSync(process.execPath, ['scripts/restore.js', join(backupsDir, name)], { env: { ...process.env, DB_PATH: to, PORT: '1' } });
  const back = new DatabaseSync(to);
  assert.equal(back.prepare('SELECT resend FROM hub_sites').get().resend, 1);
  assert.equal(back.prepare('SELECT name FROM hub_bakeries').get().name, 'Bakery One');
  back.close();
});

test('R127 the cloud backup runs once a day, keeps the newest and reports a failure', async () => {
  const dir = join(folder, 'nightly'), set = { backup_time: '23:30', backup_keep: '2' };
  assert.equal(await backupCloudIfDue(hubDb, [dir], set, new Date(2026, 11, 2, 9)), true, 'none yet');
  assert.equal(await backupCloudIfDue(hubDb, [dir], set, new Date(2026, 11, 2, 23, 40)), false, 'already done today');
  for (const day of [3, 4]) assert.equal(await backupCloudIfDue(hubDb, [dir], set, new Date(2026, 11, day, 23, 31)), true);
  assert.deepEqual(listCloudBackups(dir).map(b => b.day), ['2026-12-04', '2026-12-03']);
  const broken = { tx: async () => { throw new Error('no connection'); } };
  assert.equal(await backupCloudIfDue(broken, [dir], set, new Date(2026, 11, 5, 23, 31)), false);
  assert.match(cloudBackup.last_error, /no connection/);
  assert.match((await call('GET', '/api/sync/status')).data.backup.error, /no connection/);
  assert.equal(listCloudBackups(dir).length, 2, 'the earlier copies stay');
});
