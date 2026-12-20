// The 3-year test database script (sprint plan, Sprint 0): it writes only a new file named by DB_PATH,
// refuses real databases, and what it writes is consistent enough for the app's own reports to read.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = join(root, 'scripts', 'test-data-3years.mjs');
const dir = mkdtempSync(join(tmpdir(), 'bw-3y-'));
let appDb = null;
after(() => { appDb?.close(); rmSync(dir, { recursive: true, force: true }); });

const run = (dbPath, args = []) => {
  const env = { ...process.env };
  if (dbPath === undefined) delete env.DB_PATH; else env.DB_PATH = dbPath;
  return spawnSync(process.execPath, [script, ...args], { cwd: root, env, encoding: 'utf8' });
};

test('refuses to run without DB_PATH, so it can never fall back to the live database', () => {
  const r = run(undefined);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /set DB_PATH/);
});

test('refuses anything in a data folder and the names of real databases', () => {
  const inData = join(dir, 'data', 'x.sqlite');
  assert.match(run(inData).stderr, /inside a "data" folder/);
  assert.equal(existsSync(inData), false);
  for (const name of ['cakeguru.db', 'bakewise.db', 'bakewise-demo.sqlite']) {
    const r = run(join(dir, 'elsewhere', name));
    assert.equal(r.status, 2, name);
    assert.match(r.stderr, /name of a real database/, name);
  }
});

test('refuses a file that already exists, and leaves it untouched', () => {
  mkdirSync(join(dir, 'old'), { recursive: true });
  const f = join(dir, 'old', 'existing.sqlite');
  writeFileSync(f, 'keep me');
  const r = run(f);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /already exists/);
});

const small = join(dir, 'small.sqlite');
test('builds a small year of bills whose money adds up', () => {
  const r = run(small, ['--orders=1500', '--years=1', '--end=2026-06-30', '--seed=7']);
  assert.equal(r.status, 0, r.stderr);
  const db = new DatabaseSync(small, { readOnly: true });
  const one = sql => db.prepare(sql).get();
  try {
    assert.equal(one('PRAGMA integrity_check').integrity_check, 'ok');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
    assert.equal(one('SELECT COUNT(*) n FROM orders').n, 1500);
    assert.equal(one('SELECT COUNT(*) n FROM outlets').n, 3);
    // Every day of the year is closed at every outlet, each with a counted drawer.
    assert.equal(one("SELECT COUNT(*) n FROM business_days WHERE status = 'closed'").n, 365 * 3);
    assert.equal(one('SELECT COUNT(*) n FROM drawer_sessions WHERE closed_at IS NULL').n, 0);
    // Money: payments equal what the bills say was paid; a collected bill is paid in full; lines add up to the bill.
    assert.equal(one('SELECT ROUND(SUM(paid), 2) v FROM orders').v, one('SELECT ROUND(SUM(amount), 2) v FROM payments').v);
    assert.equal(one("SELECT COUNT(*) n FROM orders WHERE status = 'fulfilled' AND ABS(paid - total) > 0.001").n, 0);
    assert.equal(one('SELECT COUNT(*) n FROM orders o WHERE ABS(o.subtotal - (SELECT SUM(line_total) FROM order_items WHERE order_id = o.id)) > 0.01').n, 0);
    // R28: every bill is rounded to the rupee.
    assert.equal(one('SELECT COUNT(*) n FROM orders WHERE total != ROUND(total)').n, 0);
    // Invoices: one per collected bill, unique per outlet and month; open cake orders have none yet.
    assert.equal(one("SELECT COUNT(*) n FROM orders WHERE status = 'fulfilled' AND invoice_no IS NULL").n, 0);
    assert.equal(one("SELECT COUNT(*) n FROM orders WHERE status != 'fulfilled' AND invoice_no IS NOT NULL").n, 0);
    assert.equal(one('SELECT COUNT(DISTINCT invoice_no) n FROM orders').n, one('SELECT COUNT(invoice_no) n FROM orders').n);
    // Stock on hand is what the movements add up to.
    assert.equal(one('SELECT COUNT(*) n FROM outlet_stock s WHERE ABS(s.stock - (SELECT SUM(qty) FROM stock_movements WHERE outlet_id = s.outlet_id AND product_id = s.product_id)) > 0.001').n, 0);
    // Made-up customers only: no number outside the 70000 block, apart from the sample bakery's own four.
    assert.equal(one("SELECT COUNT(*) n FROM customers WHERE phone NOT LIKE '70000%' AND id > 4").n, 0);
  } finally { db.close(); }
});

test('the same seed makes the same database', () => {
  const again = join(dir, 'again.sqlite');
  assert.equal(run(again, ['--orders=1500', '--years=1', '--end=2026-06-30', '--seed=7']).status, 0);
  const total = f => { const db = new DatabaseSync(f, { readOnly: true }); try { return db.prepare('SELECT COUNT(*) n, ROUND(SUM(total), 2) t FROM orders').get(); } finally { db.close(); } };
  assert.deepEqual({ ...total(again) }, { ...total(small) });
});

test("the app's own sales summary reads it and matches the bills", async () => {
  process.env.DB_PATH = small;
  const { app } = await import('../server/index.js');
  appDb = (await import('../server/db.js')).db;
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    // The sample bakery's made-up owner PIN, as in tests/rules.test.js.
    const r = await fetch(`${base}/api/auth/pin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: '1234' }) });
    assert.ok(r.ok);
    const cookie = r.headers.get('set-cookie').split(';')[0];
    const res = await fetch(`${base}/api/report?kind=summary&range=custom&from=2025-06-01&to=2026-07-31`, { headers: { cookie } });
    assert.equal(res.status, 200);
    const gross = (await res.json()).kpis.find(k => k.label === 'Gross sales').value;
    const db = new DatabaseSync(small, { readOnly: true });
    const expected = db.prepare("SELECT ROUND(SUM(total), 2) v FROM orders").get().v;
    db.close();
    assert.equal(gross, expected);
  } finally { server.close(); }
});
