// Sprint 2 "Outside services can fail without hurting the till" (R136 to R141). Temporary databases only.
// The done check: with WhatsApp and Razorpay unreachable, a bill saves in under 300 ms, the till's light turns amber,
// and the waiting messages go out by themselves once the services are back.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';

// A port for the stand-in WhatsApp and Razorpay, which starts switched off.
const port = await new Promise(r => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const folder = mkdtempSync(join(tmpdir(), 'cg-outside-'));
process.env.DB_PATH = join(folder, 'outside.sqlite');
process.env.LOG_QUIET = '1';
process.env.WHATSAPP_API_BASE = `http://127.0.0.1:${port}`;
process.env.RAZORPAY_API_BASE = `http://127.0.0.1:${port}`;
delete process.env.SYNC_ROLE;
const { app, outside, UPLOAD_LIMITS } = await import('../server/index.js');
const { db } = await import('../server/db.js');
const { uploadsDir } = await import('../server/paths.js');
(await import('../scripts/sample-bakery.mjs')).loadSampleBakery();
const { createOutside, BREAK_AFTER, BREAK_MS, RETRY_MS } = await import('../server/outside.js');

const OWNER = '1234', RAVI = '1111', KAVYA = '5555';
let server, base, fake = null, sent = [];
const cookies = new Map();
async function call(pin, method, path, body) {
  if (!cookies.has(pin)) {
    const r = await fetch(`${base}/api/auth/pin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin }) });
    cookies.set(pin, r.headers.get('set-cookie').split(';')[0]);
  }
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie: cookies.get(pin) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
}
const ok = async (pin, method, path, body) => { const r = await call(pin, method, path, body); assert.ok(r.status < 400, `${path}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
function servicesUp() {
  const a = express();
  a.use(express.json());
  a.post('/:phone/messages', (req, res) => { sent.push(req.body); res.json({ messages: [{ id: `wamid.${sent.length}` }] }); });
  a.get('/v1/payment_links', (req, res) => res.json({ items: [] }));
  return new Promise(r => { fake = a.listen(port, '127.0.0.1', r); });
}
const inDays = n => { const d = new Date(Date.now() + n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

before(async () => {
  server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec('DELETE FROM closures');
  // Made-up test values: the stand-in accepts anything.
  for (const [k, v] of [['whatsapp_token', 'test-token'], ['whatsapp_phone_id', '100'], ['razorpay_key_id', 'rzp_test_x'], ['razorpay_key_secret', 'test-secret']]) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
  }
  await ok(KAVYA, 'POST', '/api/day/start', { opening_float: 500 });
});
after(() => { server.close(); fake?.close(); db.close(); rmSync(folder, { recursive: true, force: true }); });

test('R136 after 5 failures in a row a service rests for 10 minutes; a call never waits more than its limit', async () => {
  const t = { now: 1_000_000 };
  const o = createOutside(new DatabaseSync(':memory:'), { now: () => t.now });
  const broken = () => o.call('email', async () => { throw new Error('connection refused'); });
  for (let i = 0; i < BREAK_AFTER; i++) await assert.rejects(broken(), /connection refused/);
  let called = false;
  await assert.rejects(o.call('email', async () => { called = true; }), e => e.resting === true);
  assert.equal(called, false, 'not called while resting');
  t.now += BREAK_MS + 1;
  assert.equal(await o.call('email', async () => 'sent'), 'sent', 'called again after 10 minutes');
  assert.equal(o.state().services.find(s => s.service === 'email').fails, 0);
  const started = Date.now();
  await assert.rejects(o.call('cloud', signal => new Promise((res, rej) => signal.addEventListener('abort', () => rej(signal.reason))), { timeoutMs: 200 }), /no answer in 0 seconds/);
  assert.ok(Date.now() - started < 1000);
});

test('R137 a job is tried again after 1, 5 and 30 minutes, then shown as failed; a restart carries on', async () => {
  const t = { now: 5_000_000 }, file = new DatabaseSync(':memory:');
  let o = createOutside(file, { now: () => t.now }), tries = 0, up = false;
  const handler = async () => { tries++; if (!up) throw new Error('offline'); };
  o.handle('report-email', handler);
  o.add('report-email', 7, 'email');
  assert.equal(o.add('report-email', 7, 'email').id, 1, 'one job per thing to send');
  await o.runNow('report-email', 7);
  for (const wait of RETRY_MS) {
    assert.equal(await o.runDue(), 0, 'not before its time');
    t.now += wait;
    await o.runDue();
  }
  assert.equal(tries, 4);
  const failed = o.state().failed;
  assert.equal(failed.length, 1);
  assert.equal(failed[0].last_error, 'offline');
  assert.ok(o.retry(failed[0].id));
  file.prepare("UPDATE jobs SET status = 'running'").run();   // as if the app stopped halfway
  o = createOutside(file, { now: () => t.now });
  o.handle('report-email', handler);
  up = true;
  await o.runDue();
  assert.equal(file.prepare('SELECT status FROM jobs').get().status, 'done');
});

test('R136 R138 done check: with WhatsApp and Razorpay down a bill saves in under 300 ms and the light turns amber; the messages go out by themselves when they are back', async () => {
  assert.equal((await ok(KAVYA, 'GET', '/api/status/light')).light, 'green');
  const product = db.prepare("SELECT id, name, price FROM products WHERE active = 1 AND price > 0 AND kind = 'standard' LIMIT 1").get();
  const flavour = Number(db.prepare("INSERT INTO cake_flavours (name, price) VALUES ('Test sponge', 1000)").run().lastInsertRowid);
  const ravi = db.prepare("SELECT id FROM users WHERE name = 'Ravi'").get().id;
  const cake = await ok(RAVI, 'POST', '/api/cake-orders', { guest_name: 'Test Guest', guest_phone: '9000000031', date: inDays(3), time: '17:00', order_taken_by: ravi,
    flavours: [{ flavour_id: flavour, qty: 1, uom: 'kg' }], cake_type: 'Regular', message: 'Test', advance: 500 });
  db.prepare("UPDATE customers SET whatsapp_opt_in = 1 WHERE phone LIKE '%9000000031'").run();

  // The cashier takes the advance: a WhatsApp "paid" message is queued, and WhatsApp cannot be reached.
  let t0 = performance.now();
  await ok(KAVYA, 'POST', `/api/orders/${cake.id}/payments`, { payments: [{ method: 'cash', amount: cake.advance_due }] });
  const advanceMs = performance.now() - t0;
  // A shop bill, the same.
  const e = await ok(RAVI, 'POST', '/api/orders', { type: 'sale', to_cashier: true, items: [{ product_id: product.id, name: product.name, qty: 1, unit_price: product.price }], taken_by: 'Ravi' });
  t0 = performance.now();
  await ok(KAVYA, 'POST', `/api/estimates/${e.id}/convert`, { payments: [{ method: 'cash', amount: e.total }] });
  const billMs = performance.now() - t0;
  assert.ok(advanceMs < 300, `advance saved in ${Math.round(advanceMs)} ms`);
  assert.ok(billMs < 300, `bill saved in ${Math.round(billMs)} ms`);

  const msg = db.prepare("SELECT * FROM whatsapp_messages WHERE event = 'paid' ORDER BY id DESC LIMIT 1").get();
  assert.ok(msg, 'the message was queued');
  for (let i = 0; i < 50 && !db.prepare("SELECT attempts FROM jobs WHERE kind = 'whatsapp' AND ref = ?").get(String(msg.id))?.attempts; i++) await new Promise(r => setTimeout(r, 20));
  const light = await ok(KAVYA, 'GET', '/api/status/light');
  assert.equal(light.light, 'amber');
  assert.match(light.reasons.map(r => r.text).join(' '), /[0-9]+ messages? waiting to go out/);
  // Razorpay down: the owner's test says so at once, rather than hanging.
  t0 = performance.now();
  const rz = await call(OWNER, 'POST', '/api/settings/razorpay-test');
  assert.ok(rz.status >= 500 && rz.status < 600 && /Razorpay/.test(rz.data.error), JSON.stringify(rz));
  assert.ok(performance.now() - t0 < 11_000);

  // The services come back. The job runner (every 15 seconds) sends it when its retry time comes.
  await servicesUp();
  db.prepare("UPDATE jobs SET next_at = 0 WHERE status = 'waiting'").run();   // as if the minute has passed
  await outside.runDue();
  assert.equal(db.prepare('SELECT status FROM whatsapp_messages WHERE id = ?').get(msg.id).status, 'sent');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM whatsapp_messages WHERE status != 'sent'").get().n, 0, 'every waiting message went out');
  assert.equal(sent.at(-1).to, '919000000031');
  assert.equal((await ok(KAVYA, 'GET', '/api/status/light')).light, 'green');
  assert.equal((await call(OWNER, 'POST', '/api/settings/razorpay-test')).status, 200, 'Razorpay works again');
});

test('R137 the dashboard lists what could not be sent, and can try it again', async () => {
  const id = Number(db.prepare("INSERT INTO jobs (kind, ref, service, status, attempts, next_at, last_error) VALUES ('whatsapp', '999999', 'whatsapp', 'failed', 4, 0, 'offline')").run().lastInsertRowid);
  const st = await ok(OWNER, 'GET', '/api/outside');
  assert.ok(st.failed.some(j => j.id === id));
  assert.equal(st.services.length, 4);
  assert.equal((await ok(KAVYA, 'GET', '/api/status/light')).light, 'amber', 'a failed message keeps the light amber');
  assert.equal((await call(KAVYA, 'GET', '/api/outside')).status, 403, 'the till staff see the light, not the list');
  await ok(OWNER, 'POST', `/api/outside/jobs/${id}/retry`);
  assert.equal(db.prepare('SELECT status FROM jobs WHERE id = ?').get(id).status, 'done', 'no such message: nothing to send');
});

test('R140 each kind of upload has its own limit, and an Excel import leaves no file behind', async () => {
  const before = readdirSync(uploadsDir).length;
  const big = n => `data:image/jpeg;base64,${Buffer.alloc(n, 1).toString('base64')}`;
  const tooBig = await call(OWNER, 'POST', '/api/uploads', { data_url: big(UPLOAD_LIMITS.photo + 1) });
  assert.equal(tooBig.status, 400);
  assert.match(tooBig.data.error, /under 3 MB/);
  assert.equal((await call(OWNER, 'POST', '/api/uploads', { data_url: big(1000) })).status, 200);
  const sheet = await call(OWNER, 'POST', '/api/products/upload/preview', { file: Buffer.from('not a workbook').toString('base64') });
  assert.equal(sheet.status, 400);
  assert.equal(readdirSync(uploadsDir).length, before + 1, 'only the photo was kept');
  assert.deepEqual(Object.keys(UPLOAD_LIMITS).sort(), ['import', 'photo', 'shop_photo', 'voice']);
  // Routes that take no file accept at most 2 MB.
  const huge = await fetch(`${base}/api/held-carts`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookies.get(OWNER) }, body: JSON.stringify({ label: 'x'.repeat(3 * 1024 * 1024) }) });
  assert.equal(huge.status, 413);
});

test('R141 the "if the computer dies" sheet is filled in from this shop', async () => {
  const cookie = cookies.get(OWNER);
  const res = await fetch(`${base}/api/backups/sheet`, { headers: { cookie } });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /If the shop computer dies/);
  assert.match(html, /spare laptop/i);
  assert.match(html, /UPS/);
  assert.match(html, /Last backup on this computer/);
  assert.doesNotMatch(html, /Cake Guru/, 'nothing about one bakery is built in');
  const staff = await fetch(`${base}/api/backups/sheet`, { headers: { cookie: cookies.get(KAVYA) } });
  assert.equal(staff.status, 403);
});
