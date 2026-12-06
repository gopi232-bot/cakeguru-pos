// Outlets, outlet menus, dispatch slots and indents (server/features/outlets/), through the real API on a temporary
// database. Written before the outlets code moved out of server/index.js, and run against both, so the move changed nothing.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = mkdtempSync(join(tmpdir(), 'bw-outlets-'));
process.env.DB_PATH = join(folder, 'outlets.sqlite');
process.env.LOG_QUIET = '1';
const { app } = await import('../server/index.js');
const { db } = await import('../server/db.js');
(await import('../scripts/sample-bakery.mjs')).loadSampleBakery();

let server, base, owner, meera;
const signIn = async pin => {
  const r = await fetch(`${base}/api/auth/pin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin }) });
  assert.ok(r.ok, `PIN ${pin} signs in`);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  return async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
};
const okAs = who => async (...a) => {
  const r = await who(...a);
  assert.ok(r.status < 400, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};
const ok = (...a) => okAs(owner)(...a);
const okM = (...a) => okAs(meera)(...a);
const stockAt = (outlet, product) => db.prepare('SELECT stock FROM outlet_stock WHERE outlet_id = ? AND product_id = ?').get(outlet, product)?.stock ?? 0;
const isoIn = n => {
  const d = new Date(Date.now() + n * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await signIn('1234');
  meera = await signIn('2222');   // the owner sets things up; a manager does the shop work
});
after(() => {
  server.close();
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

test('outlets: add, change, refuse bad ones, and switch', async () => {
  const kitchen = await ok('POST', '/api/outlets', { name: 'Central kitchen', code: 'ck-1x', kind: 'kitchen' });
  assert.equal(kitchen.kind, 'kitchen');
  assert.equal(kitchen.code, 'CK-1X');
  const shop = await ok('POST', '/api/outlets', { name: 'Hill Road', kind: 'shop', supplied_by: kitchen.id, address: ' 1 Hill Rd ' });
  assert.equal(shop.kitchen, 'Central kitchen');
  assert.equal(shop.address, '1 Hill Rd');
  assert.equal((await owner('POST', '/api/outlets', { name: '' })).data.error, 'Give the outlet a name');
  assert.equal((await owner('POST', '/api/outlets', { name: 'X', supplied_by: shop.id })).data.error, 'An outlet can only be supplied by a central kitchen');
  assert.equal((await owner('PUT', `/api/outlets/${kitchen.id}`, { name: 'Central kitchen', kind: 'kitchen', supplied_by: kitchen.id })).data.error, "An outlet can't supply itself");
  assert.equal((await owner('PUT', '/api/outlets/999', { name: 'Nope' })).data.error, 'Unknown outlet');
  const changed = await ok('PUT', `/api/outlets/${shop.id}`, { name: 'Hill Road shop', kind: 'shop', supplied_by: kitchen.id, online_pickup: 0 });
  assert.equal(changed.name, 'Hill Road shop');
  assert.equal(changed.online_pickup, 0);
  const list = await ok('GET', '/api/outlets');
  assert.ok(list.outlets.some(o => o.id === shop.id && o.kitchen === 'Central kitchen'));
  assert.equal(list.current, 1);
  assert.equal(list.can_switch, true);
  const sw = await ok('POST', '/api/auth/outlet', { outlet_id: shop.id });
  assert.ok(sw.user);
  assert.equal((await ok('GET', '/api/outlets')).current, shop.id);
  assert.equal((await owner('POST', '/api/auth/outlet', { outlet_id: 999 })).data.error, 'Unknown outlet');
  await ok('POST', '/api/auth/outlet', { outlet_id: 1 });
});

test('outlet menus: save, copy and change prices', async () => {
  const [a, b] = db.prepare("SELECT id FROM outlets WHERE name IN ('Central kitchen', 'Hill Road shop') ORDER BY id").all().map(r => r.id);
  const p = db.prepare("SELECT id, price FROM products WHERE active = 1 AND kind = 'standard' AND wholesale_only = 0 ORDER BY id LIMIT 1").get();
  const saved = await ok('PUT', `/api/outlets/${b}/menu`, { items: [{ product_id: p.id, price: p.price + 5, par: 12 }] });
  assert.deepEqual(saved, { ok: true, count: 1 });
  const menu = await ok('GET', `/api/outlets/${b}/menu`);
  const row = menu.find(m => m.id === p.id);
  assert.equal(row.price, p.price + 5);
  assert.equal(row.par, 12);
  assert.equal((await owner('PUT', `/api/outlets/${b}/menu`, { items: [{ product_id: p.id, price: -1 }] })).data.error, 'Prices cannot be negative');
  // Back to the default: no row is kept.
  await ok('PUT', `/api/outlets/${b}/menu`, { items: [{ product_id: p.id, price: '', par: '' }] });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM outlet_products WHERE outlet_id = ?').get(b).n, 0);
  await ok('PUT', `/api/outlets/${b}/menu`, { items: [{ product_id: p.id, price: p.price + 5, par: 12 }] });
  assert.deepEqual(await ok('POST', `/api/outlets/${b}/copy-menu`, { to: [a, b, 999] }), { ok: true, copied_to: 1 });
  assert.equal(db.prepare('SELECT price FROM outlet_products WHERE outlet_id = ? AND product_id = ?').get(a, p.id).price, p.price + 5);
  assert.equal((await owner('POST', `/api/outlets/${b}/copy-menu`, { to: [] })).data.error, 'Choose the outlets to copy to');
  const changed = await ok('POST', '/api/outlets/prices', { outlet_ids: [b], mode: 'pct', value: 10, round: 5 });
  assert.ok(changed.updated > 0);
  const after = db.prepare('SELECT price FROM outlet_products WHERE outlet_id = ? AND product_id = ?').get(b, p.id).price;
  assert.equal(after, Math.round(((p.price + 5) * 1.1) / 5) * 5);
  assert.equal((await owner('POST', '/api/outlets/prices', { outlet_ids: [b], mode: 'pct', value: 600 })).data.error, 'The percentage looks wrong');
  assert.equal((await owner('POST', '/api/outlets/prices', { outlet_ids: [], value: 5 })).data.error, 'Choose at least one outlet');
  assert.equal((await owner('POST', '/api/outlets/prices', { outlet_ids: [b], value: 0 })).data.error, 'Enter the change');
});

test('dispatch slots, indents, dispatch and receive move stock', async () => {
  const [kitchen, shop] = db.prepare("SELECT id FROM outlets WHERE name IN ('Central kitchen', 'Hill Road shop') ORDER BY id").all().map(r => r.id);
  assert.equal((await owner('POST', '/api/dispatch-slots', { kitchen_id: shop, name: 'X', cutoff_time: '10:00' })).data.error, 'Choose a central kitchen');
  assert.equal((await owner('POST', '/api/dispatch-slots', { kitchen_id: kitchen, name: 'X' })).data.error, 'Set the cut-off time');
  const slot = await ok('POST', '/api/dispatch-slots', { kitchen_id: kitchen, name: 'Morning run', dispatch_time: '07:00', cutoff_time: '23:59', cutoff_days: 1 });
  const slot2 = await ok('PUT', `/api/dispatch-slots/${slot.id}`, { kitchen_id: kitchen, name: 'Morning run', dispatch_time: '07:30', cutoff_time: '23:59', cutoff_days: 9 });
  assert.equal(slot2.cutoff_days, 7, 'at most 7 days');
  assert.equal(slot2.dispatch_time, '07:30');
  await ok('PUT', `/api/dispatch-slots/${slot.id}`, { kitchen_id: kitchen, name: 'Morning run', dispatch_time: '07:30', cutoff_time: '23:59', cutoff_days: 1 });
  const slots = await ok('GET', `/api/dispatch-slots?kitchen=${kitchen}`);
  assert.deepEqual(slots.map(s => [s.name, s.kitchen]), [['Morning run', 'Central kitchen']]);
  assert.equal((await ok('GET', '/api/dispatch-slots')).length, 1);

  // The shop asks its kitchen for stock for the day after tomorrow, before the cut-off.
  await okM('POST', '/api/auth/outlet', { outlet_id: shop });
  const p = db.prepare("SELECT id FROM products WHERE active = 1 AND kind = 'standard' AND wholesale_only = 0 ORDER BY id LIMIT 1").get();
  const date = isoIn(3);
  const suggest = await okM('GET', `/api/indents/suggest?date=${date}`);
  const s = suggest.find(x => x.product_id === p.id);
  assert.equal(s.par, 12);
  assert.equal(s.suggested, Math.max(0, Math.ceil(12 - Math.max(0, s.stock))));
  assert.equal((await meera('POST', '/api/indents', { date, slot_id: slot.id, items: [] })).data.error, 'Add at least one item');
  const draft = await okM('POST', '/api/indents', { date, slot_id: slot.id, items: [{ product_id: p.id, qty: 4 }], note: ' extra ' });
  assert.equal(draft.status, 'draft');
  assert.equal(draft.note, 'extra');
  assert.equal(draft.slot, 'Morning run');
  assert.equal(draft.items[0].qty_requested, 4);
  const sent = await okM('PUT', `/api/indents/${draft.id}`, { items: [{ product_id: p.id, qty: 6 }], submit: true });
  assert.equal(sent.status, 'submitted');
  assert.equal(sent.submitted_by, 'Meera');
  assert.equal((await okM('GET', `/api/indents/suggest?date=${date}`)).find(x => x.product_id === p.id).asked, 6);
  assert.ok((await okM('GET', '/api/indents')).some(i => i.id === draft.id));

  // The kitchen sees it, sends 5, and the shop counts 5 in.
  await okM('POST', '/api/auth/outlet', { outlet_id: kitchen });
  const day = await okM('GET', `/api/kitchen/indents?date=${date}`);
  assert.equal(day.is_kitchen, true);
  assert.deepEqual(day.totals.map(t => [t.product_id, t.requested, t.dispatched]), [[p.id, 6, 0]]);
  const kBefore = stockAt(kitchen, p.id), sBefore = stockAt(shop, p.id);
  const out = await okM('POST', `/api/indents/${draft.id}/dispatch`, { items: [{ product_id: p.id, qty: 5 }] });
  assert.equal(out.status, 'dispatched');
  assert.equal(stockAt(kitchen, p.id), kBefore - 5);
  assert.equal((await meera('POST', `/api/indents/${draft.id}/dispatch`, {})).data.error, 'Already dispatched');
  // R58: goods sent without an indent.
  const extra = await okM('POST', '/api/kitchen/send', { to_outlet: shop, items: [{ product_id: p.id, qty: 2 }] });
  assert.equal(extra.status, 'dispatched');
  assert.equal(extra.note, 'Sent without an indent');
  assert.equal(stockAt(kitchen, p.id), kBefore - 7);
  await okM('POST', '/api/auth/outlet', { outlet_id: shop });
  const got = await okM('POST', `/api/indents/${draft.id}/receive`, {});
  assert.equal(got.status, 'received');
  assert.equal(got.items[0].qty_received, 5);
  assert.equal(stockAt(shop, p.id), sBefore + 5);
  assert.equal((await meera('POST', `/api/indents/${draft.id}/receive`, {})).data.error, 'Already received');
  assert.equal((await meera('POST', `/api/indents/${draft.id}/cancel`, {})).data.error, 'Only indents not yet dispatched can be cancelled');
  const other = await okM('POST', '/api/indents', { date, slot_id: slot.id, items: [{ product_id: p.id, qty: 1 }] });
  assert.deepEqual(await okM('POST', `/api/indents/${other.id}/cancel`, {}), { ok: true });

  // A device can be tied to an outlet.
  const dev = db.prepare("INSERT INTO devices (name, token_hash, created_by) VALUES ('Till 2', 'x', 'test')").run().lastInsertRowid;
  assert.deepEqual(await ok('POST', `/api/devices/${dev}/outlet`, { outlet_id: shop }), { ok: true });
  assert.equal(db.prepare('SELECT outlet_id FROM devices WHERE id = ?').get(dev).outlet_id, shop);
  await ok('POST', '/api/auth/outlet', { outlet_id: 1 });
});
