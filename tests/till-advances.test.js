// The original till's X/Z report keeps cake-order advances out of sales. Synthetic SQLite file only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = mkdtempSync(join(tmpdir(), 'cg-till-'));
process.env.DB_PATH = join(folder, 'till.sqlite');
const { app } = await import('../server/index.js');
const { db } = await import('../server/db.js');

test('Z report shows advances apart from sales and still counts their cash in the drawer', { timeout: 30000 }, async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    let cookie = '';
    const call = async (method, path, body) => {
      const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
      const data = await r.json(); assert.ok(r.ok, JSON.stringify(data)); return data;
    };
    await call('POST', '/api/auth/pin', { pin: '1234' });
    await call('POST', '/api/day/start', { opening_float: 500 });
    const drawer = (await call('GET', '/api/drawer')).open;
    const order = (type, fulfilled) => Number(db.prepare(`INSERT INTO orders (type, status, total, paid, fulfilled_at) VALUES (?, ?, 1000, 0, ${fulfilled ? "datetime('now','localtime')" : 'NULL'})`).run(type, fulfilled ? 'fulfilled' : 'open').lastInsertRowid);
    const pay = (orderId, amount, method = 'cash', earlier = false) => db.prepare(`INSERT INTO payments (order_id, amount, method, drawer_session_id, created_at) VALUES (?, ?, ?, ?, datetime('now','localtime'${earlier ? ",'-1 minute'" : ''}))`).run(orderId, amount, method, drawer.id);
    pay(order('sale', true), 200);            // counter sale
    pay(order('order', false), 300);          // advance on a cake still to be picked up
    pay(order('order', false), 150, 'upi');   // advance paid by UPI
    pay(order('order', true), 400, 'cash', true); // advance on a cake handed over later in the shift
    const z = await call('GET', `/api/drawer/sessions/${drawer.id}`);
    assert.equal(z.cash.sales, 200);
    assert.equal(z.cash.advances, 700);
    assert.equal(z.cash.expected, 500 + 200 + 700);
    assert.equal(z.advances.received, 850);
    assert.equal(z.advances.adjusted, 400);
    // A held bill comes back once, then leaves the list so a second till cannot finish it too.
    const cart = { mode: 'sale', lines: [{ key: 1, product_id: 1, name: 'Synthetic bun', qty: 2, unit_price: 40 }], customer: null };
    const held = await call('POST', '/api/held-carts', { label: '  Blue shirt ', cart, total: 80 });
    assert.equal(held.label, 'Blue shirt');
    assert.deepEqual((await call('GET', '/api/held-carts')).map(x => [x.label, x.items, x.total]), [['Blue shirt', 1, 80]]);
    assert.deepEqual((await call('POST', `/api/held-carts/${held.id}/resume`)).cart, cart);
    assert.equal((await call('GET', '/api/held-carts')).length, 0);
    const again = await fetch(`${base}/api/held-carts/${held.id}/resume`, { method: 'POST', headers: { cookie } });
    assert.equal(again.status, 404);
  } finally {
    server.close(); db.close(); rmSync(folder, { recursive: true, force: true });
  }
});
