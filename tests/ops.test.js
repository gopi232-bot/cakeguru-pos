// Sprint 1 operations: structured logs (R130) and lockouts kept in the database (R133).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const folder = mkdtempSync(join(tmpdir(), 'cg-ops-'));
process.env.DB_PATH = join(folder, 'ops.sqlite');
process.env.LOG_QUIET = '1';
const { log, scrub, logDir, pruneLogs, errorsSince, useContext } = await import('../server/log.js');
const { createLockouts } = await import('../server/lockouts.js');
after(() => rmSync(folder, { recursive: true, force: true }));

const todayFile = () => { const d = new Date(); return join(logDir, `bakewise-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.log`); };
const lines = () => readFileSync(todayFile(), 'utf8').trim().split('\n').map(l => JSON.parse(l));

test('R130 logs go to a daily file beside the database, one JSON line each, with the request details', () => {
  assert.equal(logDir, join(folder, 'logs'));
  useContext(() => ({ requestId: 'req-1234abcd', user: 'Kavya', route: 'POST /api/orders' }));
  log.info('test', 'a bill was saved');
  useContext(() => ({}));
  const line = lines().at(-1);
  assert.equal(line.level, 'info');
  assert.equal(line.area, 'test');
  assert.equal(line.msg, 'a bill was saved');
  assert.deepEqual([line.req, line.user, line.route], ['req-1234abcd', 'Kavya', 'POST /api/orders']);
  assert.ok(!Number.isNaN(Date.parse(line.t)));
});

test('R130 PINs, passwords, keys and full phone numbers are never written', () => {
  log.warn('test', 'sign-in pin=4321 password: hunter22 for 9876543210 and +91 98450 12345', { pin: '4321', password: 'hunter22', apiKey: 'sk_live_x', phone: '9876543210', nested: { token: 'abc' } });
  const raw = readFileSync(todayFile(), 'utf8');
  for (const secret of ['4321', 'hunter22', 'sk_live_x', '9876543210', '98450', '"abc"']) assert.ok(!raw.includes(secret), secret);
  const line = lines().at(-1);
  assert.match(line.msg, /\*{6}3210/);
  assert.equal(line.data.pin, '[hidden]');
  assert.equal(line.data.nested.token, '[hidden]');
  assert.equal(line.data.phone, '******3210');
  assert.equal(scrub('order 123456 total 4500'), 'order 123456 total 4500', 'ordinary numbers are kept');
});

test('R130 errors are counted for the heartbeat, with the stack written down', () => {
  const before = errorsSince();
  log.error('test', new Error('disk on fire'));
  assert.equal(errorsSince(), before + 1);
  const line = lines().at(-1);
  assert.equal(line.level, 'error');
  assert.match(line.stack, /disk on fire/);
});

test('R130 log files older than 30 days are deleted', () => {
  mkdirSync(logDir, { recursive: true });
  writeFileSync(join(logDir, 'bakewise-2020-01-01.log'), '{}\n');
  writeFileSync(join(logDir, 'notes.txt'), 'not a log');
  assert.equal(pruneLogs(), 1);
  const left = readdirSync(logDir);
  assert.ok(!left.includes('bakewise-2020-01-01.log'));
  assert.ok(left.includes('notes.txt'), 'other files are left alone');
  assert.ok(left.includes(basename(todayFile())), `today's file stays: ${left}`);
});

test('R133 a lockout survives a restart of the app', () => {
  const file = join(folder, 'locks.sqlite');
  let db = new DatabaseSync(file);
  let locks = createLockouts(db);
  const rule = { max: 5, windowMs: 15 * 60_000, lockMs: 60_000 };
  for (let i = 0; i < 4; i++) assert.equal(locks.fail('pin-ip', '10.0.0.9', rule), false);
  assert.equal(locks.fail('pin-ip', '10.0.0.9', rule), true, 'the fifth wrong PIN locks');
  db.close();
  db = new DatabaseSync(file);            // as after a restart
  locks = createLockouts(db);
  assert.ok(locks.waitMs('pin-ip', '10.0.0.9') > 50_000, 'still locked');
  assert.equal(locks.waitMs('pin-ip', '10.0.0.8'), 0, 'another till is not');
  locks.clear('pin-ip', '10.0.0.9');
  assert.equal(locks.waitMs('pin-ip', '10.0.0.9'), 0);
  db.close();
});

test('R133 counts restart when the window passes, rate limits refuse past the limit, and the sweep tidies up', () => {
  const db = new DatabaseSync(':memory:');
  const locks = createLockouts(db);
  const t = 1_000_000_000;
  const rule = { max: 3, windowMs: 60_000, lockMs: 30_000 };
  locks.fail('dash-login', 'meera', rule, t);
  locks.fail('dash-login', 'meera', rule, t + 1);
  assert.equal(locks.fail('dash-login', 'meera', rule, t + 120_000), false, 'old failures fall out of the window');
  for (let i = 0; i < 2; i++) assert.equal(locks.hit('rate:otp', '1.2.3.4', { max: 2, windowMs: 1000 }, t), true);
  assert.equal(locks.hit('rate:otp', '1.2.3.4', { max: 2, windowMs: 1000 }, t), false);
  assert.equal(locks.hit('rate:otp', '1.2.3.4', { max: 2, windowMs: 1000 }, t + 2000), true, 'allowed again after the window');
  assert.equal(locks.sweep(t + 2 * 86_400_000), 2, 'entries untouched for a day are removed');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM lockouts').get().n, 0);
});

test('Sprint 1: the shop package starts BakeWise with Windows and starts it again within 30 seconds when it stops', () => {
  const start = readFileSync(new URL('../deploy/windows/package/start.cmd', import.meta.url), 'utf8');
  assert.match(start, /^:loop$/m);
  assert.match(start, /goto loop/);
  const wait = Number(/ping -n (\d+) 127\.0\.0\.1/.exec(start)[1]) - 1;
  assert.ok(wait > 0 && wait <= 30, `waits ${wait} s before starting again`);
  const install = readFileSync(new URL('../deploy/windows/package/install.ps1', import.meta.url), 'utf8');
  assert.match(install, /New-ScheduledTaskTrigger -AtStartup/);
  assert.match(install, /-RestartCount \d+/, 'if the loop itself stops, Windows starts the task again');
});
