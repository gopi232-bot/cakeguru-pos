// Sprint 1 "Safe at the shop": the cloud watches every shop computer (R131), sends alerts by Telegram (R132),
// keeps each shop's backups (R134), and each shop proves its backups restore (R135). Temporary databases only.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import express from 'express';

const folder = mkdtempSync(join(tmpdir(), 'cg-watch-'));
process.env.DB_PATH = join(folder, 'site.sqlite');
process.env.LOG_QUIET = '1';
delete process.env.SYNC_ROLE;
const { app, siteSync } = await import('../server/index.js');
const { db } = await import('../server/db.js');
(await import('../scripts/sample-bakery.mjs')).loadSampleBakery();
const { createSqliteHubStore, registerHubRoutes } = await import('../server/sync-hub.js');
const { createHubHealth, telegramSender, problemsOf, LIMITS } = await import('../server/hub-health.js');
const { backupNow, restoreDrill, drillIfDue } = await import('../server/backup.js');
const { backupsDir } = await import('../server/paths.js');
const { log } = await import('../server/log.js');
const { createHubGuard } = await import('../server/hub-guard.js');

const KAVYA = '5555', OWNER = '1234';
let siteServer, siteBase, hub, telegram, health, store, said = [], beats = [];

async function signedIn(pin) {
  const r = await fetch(`${siteBase}/api/auth/pin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  return async (method, path, body) => {
    const res = await fetch(siteBase + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
}
const listen = a => new Promise(r => { const s = a.listen(0, '127.0.0.1', () => r(s)); });
const heartbeat = () => hub.db.prepare('SELECT * FROM hub_heartbeats').get();
// A real report, with the disk and error figures of this test computer set to ordinary values, so the test does not depend on them.
async function beatWell() {
  assert.equal((await siteSync.beat()).ok, true);
  hub.db.prepare('UPDATE hub_heartbeats SET disk_used_pct = 50, errors_hour = 0').run();
}

before(async () => {
  siteServer = await listen(app);
  siteBase = `http://127.0.0.1:${siteServer.address().port}`;
  // A stand-in for Telegram, which records what the cloud sends.
  const tg = express();
  tg.use(express.json());
  tg.post('/bot:token/sendMessage', (req, res) => { said.push({ token: req.params.token, ...req.body }); res.json({ ok: true }); });
  telegram = await listen(tg);
  // The cloud: its own database, the site routes, and a watch that writes to the stand-in.
  const hdb = new DatabaseSync(join(folder, 'hub.sqlite'));
  store = createSqliteHubStore(hdb);
  health = createHubHealth(store.db, { dir: join(folder, 'site-backups'), keep: 2,
    send: telegramSender({ TELEGRAM_BOT_TOKEN: 'test-bot', TELEGRAM_CHAT_ID: '42', TELEGRAM_API: `http://127.0.0.1:${telegram.address().port}` }) });
  const a = express();
  a.use('/sync/v1/heartbeat', express.json(), (req, res, next) => { beats.push(req.body); next(); });
  a.use(express.json({ limit: '12mb' }));
  registerHubRoutes(a, store, health);
  const server = await listen(a);
  hub = { db: hdb, server, url: `http://127.0.0.1:${server.address().port}` };
  const b = await store.createBakery({ name: 'Watch test bakery', by: 'test' });
  const s = await store.createSite({ bakery_id: b.id, site_no: 3, name: 'Main shop', by: 'test' });
  await siteSync.enrol({ hub_url: hub.url, site_no: 3, token: s.token, by: 'test' });
  siteSync.stop();
  await (await signedIn(KAVYA))('POST', '/api/day/start', { opening_float: 500 });
});
after(() => { siteSync.stop(); siteServer.close(); hub.server.close(); telegram.close(); hub.db.close(); db.close(); rmSync(folder, { recursive: true, force: true }); });

test('R131 a shop reports counts and times to the cloud, never bills, names or phone numbers', async () => {
  log.error('test', 'one error for the count');
  const r = await siteSync.beat();
  assert.equal(r.ok, true, r.error);
  const sent = beats.at(-1);
  const allowed = ['protocol', 'site_no', 'app_version', 'pending', 'last_bill_ms', 'last_backup_ms', 'last_drill_ms', 'errors_hour', 'disk_used_pct', 'trading'];
  assert.deepEqual(Object.keys(sent).filter(k => !allowed.includes(k)), [], 'nothing else is sent');
  assert.ok(!/\d{10}/.test(JSON.stringify({ ...sent, last_bill_ms: 0, last_backup_ms: 0, last_drill_ms: 0 })), 'no phone numbers');
  const h = heartbeat();
  assert.equal(h.trading, 1, 'the day is open');
  assert.ok(h.errors_hour >= 1);
  assert.ok(h.disk_used_pct == null || (h.disk_used_pct > 0 && h.disk_used_pct < 100));
  assert.ok(siteSync.status().beat_at);
  // A key that is not a site's is refused.
  const wrong = await fetch(`${hub.url}/sync/v1/heartbeat`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer nope' }, body: '{}' });
  assert.equal(wrong.status, 401);
});

test('R134 each nightly backup goes to the cloud by itself, checked and kept per bakery and site', async () => {
  const made = backupNow(db, { backup_keep: 5 }, 'manual');
  const up = await siteSync.uploadBackup(join(backupsDir, made.name), made.name);
  assert.equal(up.ok, true, up.error);
  const s = hub.db.prepare('SELECT bakery_id, site_no FROM hub_sites').get();
  const kept = join(health.folder(s.bakery_id, s.site_no), `${made.name}.gz`);
  assert.ok(existsSync(kept));
  assert.deepEqual(gunzipSync(readFileSync(kept)), readFileSync(join(backupsDir, made.name)), 'the cloud copy is the same file');
  assert.equal(siteSync.status().offsite_name, made.name);
  // A copy damaged on the way is refused, and the shop records the problem.
  const bad = await fetch(`${hub.url}/sync/v1/backup`, { method: 'POST', body: Buffer.from('not it'), headers: { 'content-type': 'application/octet-stream',
    authorization: `Bearer ${db.prepare('SELECT token FROM sync_site').get().token}`, 'x-backup-name': made.name, 'x-backup-sha256': 'ab'.repeat(32) } });
  assert.equal(bad.status, 422);
  // Nightly backups go up without anyone pressing anything (manual ones stay on the computer).
  const before = health.offsiteList(s.bakery_id, s.site_no).length;
  const auto = backupNow(db, { backup_keep: 5 }, 'auto');
  for (let i = 0; i < 100 && !health.offsiteList(s.bakery_id, s.site_no).some(f => f.name === `${auto.name}.gz`); i++) await new Promise(r => setTimeout(r, 50));
  assert.ok(health.offsiteList(s.bakery_id, s.site_no).some(f => f.name === `${auto.name}.gz`), 'the nightly backup reached the cloud');
  assert.ok(health.offsiteList(s.bakery_id, s.site_no).length <= Math.max(2, before), 'only the last few are kept');
});

test('R132 a shop that stops reporting during its open day sends one alert within 5 minutes, and one when it is back', async () => {
  await beatWell();
  await health.check(Date.now());   // whatever earlier tests left is sent or cleared here
  said = [];
  await health.check(Date.now());
  assert.equal(said.length, 0, 'all well: nothing sent');
  assert.ok(LIMITS.silentMs < 5 * 60_000);
  const stopped = Date.now() + 5 * 60_000;            // five minutes after the till stopped
  await health.check(stopped);
  assert.equal(said.length, 1);
  assert.equal(said[0].chat_id, '42');
  assert.match(said[0].text, /Watch test bakery · site 3 \(Main shop\) has not reported for \d+ minutes while its day is open/);
  await health.check(stopped + 60_000);
  assert.equal(said.length, 1, 'sent once, not every minute');
  const list = await health.installations(stopped);
  assert.equal(list[0].problems[0].key, 'silent', 'worst first');
  await beatWell();                                   // the app is running again
  await health.check(Date.now());
  assert.equal(said.length, 2);
  assert.match(said[1].text, /back to normal \(silent\)/);
});

test('R132 too many errors, a full disk and an old backup are alerted; a closed day is not a silent till', async () => {
  const site = hub.db.prepare('SELECT * FROM hub_sites').get();
  const now = Date.now();
  await beatWell();
  await health.check(now);
  await health.beat(site, { errors_hour: 11, disk_used_pct: 91, last_backup_ms: now - 27 * 3600_000, trading: false });
  said = [];
  await health.check(now + 10 * 60_000);
  assert.equal(said.length, 1);
  assert.match(said[0].text, /logged 11 errors in the last hour/);
  assert.match(said[0].text, /disk is 91% full/);
  assert.match(said[0].text, /has no backup for 2\d hours/);
  assert.doesNotMatch(said[0].text, /has not reported/, 'after closing, a switched-off computer is not an alarm');
  assert.deepEqual(problemsOf({ received_ms: now, trading: 0, errors_hour: 10, disk_used_pct: 85, last_backup_ms: now }, { now, offsiteMs: now }), [], 'the limits themselves are fine');
  await siteSync.beat();
});

test('R132 a message that cannot be sent is tried again; without a bot nothing is sent', async () => {
  assert.equal(telegramSender({}), null);
  assert.equal(telegramSender({ TELEGRAM_BOT_TOKEN: 'x' }), null);
  const site = hub.db.prepare('SELECT * FROM hub_sites').get();
  let tries = 0;
  const flaky = createHubHealth(store.db, { dir: join(folder, 'site-backups'), send: async () => { tries++; if (tries === 1) throw new Error('offline'); } });
  await flaky.beat(site, { errors_hour: 50, last_backup_ms: Date.now(), trading: true });
  hub.db.prepare("UPDATE hub_heartbeats SET alerts = '[]'").run();
  await flaky.check();
  assert.equal(JSON.parse(hub.db.prepare('SELECT alerts FROM hub_heartbeats').get().alerts).length, 0, 'not marked as sent');
  await flaky.check();
  assert.equal(tries, 2);
  assert.deepEqual(JSON.parse(hub.db.prepare('SELECT alerts FROM hub_heartbeats').get().alerts), ['errors']);
  await siteSync.beat();
});

test('R131 the public cloud answers the heartbeat and backup routes', () => {
  const guard = createHubGuard({ SYNC_ROLE: 'hub', HUB_PUBLIC: '1' }).guard;
  for (const path of ['/sync/v1/heartbeat', '/sync/v1/backup']) {
    let passed = false;
    guard({ method: 'POST', path, hostname: 'cloud', headers: {} }, { status: () => ({ json: () => {} }), redirect: () => {} }, () => { passed = true; });
    assert.ok(passed, path);
  }
});

test('R135 a restore drill opens a copy of the newest backup, checks it and logs the result; the dashboard shows it', async () => {
  const drill = restoreDrill(db, { by: 'Test' });
  assert.equal(drill.ok, 1, drill.detail);
  assert.match(drill.detail, /bills/);
  assert.equal(drillIfDue(db), null, 'not due again for a month');
  const owner = await signedIn(OWNER);
  const shown = (await owner('GET', '/api/backups')).data;
  assert.equal(shown.drills[0].id, drill.id);
  assert.equal(shown.offsite.on, true);
  const button = await owner('POST', '/api/backups/drill');
  assert.equal(button.data.ok, 1);
  // A damaged newest backup fails the drill, and the failure is logged too.
  writeFileSync(join(backupsDir, 'cakeguru-2999-01-01_000000-manual.db'), 'not a database');
  const failed = restoreDrill(db, { by: 'Test' });
  assert.equal(failed.ok, 0);
  assert.match(failed.detail, /cakeguru-2999-01-01_000000-manual\.db/);
  rmSync(join(backupsDir, 'cakeguru-2999-01-01_000000-manual.db'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM restore_drills').get().n, 3);
});

test('R131 the whole-cloud backup holds the reports, and a backup made before them still restores', async () => {
  const { dumpCloud, readCloud, restoreCloud } = await import('../server/hub-backup.js');
  const { sqliteHubDb } = await import('../server/hub-db.js');
  const { createHash } = await import('node:crypto');
  const { gzipSync } = await import('node:zlib');
  const { createHubAccounts } = await import('../server/hub-accounts.js');
  const { createHubBilling } = await import('../server/hub-billing.js');
  const whole = (raw, q, s) => { createHubBilling(q, s); createHubAccounts(q); };   // the rest of a cloud's tables
  whole(hub.db, store.db, store);
  const { bytes, counts } = await dumpCloud(store.db);
  assert.equal(counts.hub_heartbeats, 1);
  const file = JSON.parse(gunzipSync(bytes).toString('utf8'));
  delete file.tables.hub_heartbeats;              // as a backup made before Sprint 1
  file.checksum = createHash('sha256').update(JSON.stringify(file.tables)).digest('hex');
  const old = gzipSync(Buffer.from(JSON.stringify(file)));
  assert.deepEqual(readCloud(old).tables.hub_heartbeats.rows, []);
  const empty = new DatabaseSync(':memory:'), eq = sqliteHubDb(empty);
  whole(empty, eq, createSqliteHubStore(empty));
  const restored = await restoreCloud(eq, old);
  assert.equal(restored.hub_heartbeats, 0);
  assert.equal(restored.hub_sites, 1);
  empty.close();
});
