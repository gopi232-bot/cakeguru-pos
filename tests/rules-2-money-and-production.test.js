// One test per rule in docs/business-rules.md, against a synthetic SQLite file and the real API.
// A test marked `todo` names a gap in part 3 of that document: it shows up in the report but does not fail the build.
// When the gap is built, remove the `todo` so the rule stays protected.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import {
  FARAH,
  KAVYA,
  MEERA,
  OWNER,
  PARVATI,
  PREM,
  RAVI,
  SUNIL,
  addCentralKitchen,
  addKitchenSections,
  as,
  base,
  book,
  collect,
  collectEstimate,
  confirmed,
  db,
  financeOnDash,
  inDays,
  paidBill,
  preparedCake,
  product,
  round,
  sale,
  stockOf,
  zReport,
} from './helpers/rules.mjs';
import { clientCode } from './helpers/client.mjs';

// What an earlier rule sets up when all the rules run as one file.
before(() => {
  addKitchenSections();
});

// ---------- Money and reports ----------
test('R30 an advance is not a sale until the invoice at handover', async () => {
  const start = await zReport();
  const o = await book();
  await collect(o.id, o.advance_due);
  const now = await zReport();
  assert.equal(now.cash.sales, start.cash.sales);
  assert.ok(!db.prepare('SELECT invoice_no FROM orders WHERE id = ?').get(o.id).invoice_no);
});
test('R31 X and Z reports show advances apart from sales', async () => {
  const start = await zReport();
  const o = await book();
  await collect(o.id, o.advance_due);
  const bill = await paidBill();
  const now = await zReport();
  assert.equal(round(now.advances.received - start.advances.received), o.advance_due);
  assert.equal(round(now.cash.sales - start.cash.sales), bill.total);
});
test('R32 expected cash includes cash advances', async () => {
  const start = await zReport();
  const o = await book();
  await collect(o.id, o.advance_due, 'cash');
  assert.equal(round((await zReport()).cash.expected - start.cash.expected), o.advance_due);
});
test('R32 expected cash excludes advance refunds paid out', async () => {
  const id = await preparedCake();
  const start = await zReport();
  await (await as(RAVI)).ok('POST', `/api/cake-orders/${id}/settle`, { weights: [0.5] });
  assert.equal((await zReport()).cash.expected, start.cash.expected); // nothing has left the drawer yet
  const back = await (await as(KAVYA)).ok('POST', `/api/orders/${id}/refund-out`, { method: 'cash' });
  assert.equal(round(start.cash.expected - (await zReport()).cash.expected), round(1000 - back.paid));
});
test('R33 billers and cashiers cannot refund an issued bill', async () => {
  const bill = await paidBill();
  const line = db.prepare('SELECT id FROM order_items WHERE order_id = ?').get(bill.id).id;
  const body = { reason: 'Stale', items: [{ item_id: line, qty: 1 }], refund_method: 'cash' };
  assert.equal((await (await as(RAVI)).call('POST', `/api/orders/${bill.id}/return`, body)).status, 403);
  assert.equal((await (await as(KAVYA)).call('POST', `/api/orders/${bill.id}/return`, body)).status, 403);
});
test('R33 the finance manager does refunds, with a reason', async () => {
  const bill = await paidBill();
  const line = db.prepare('SELECT id FROM order_items WHERE order_id = ?').get(bill.id).id;
  const farah = await as(FARAH);
  assert.equal((await farah.call('POST', `/api/orders/${bill.id}/return`, { items: [{ item_id: line, qty: 1 }], refund_method: 'cash' })).status, 400);
  const back = await farah.ok('POST', `/api/orders/${bill.id}/return`, { reason: 'Stale', items: [{ item_id: line, qty: 1 }], refund_method: 'cash' });
  assert.ok(back.id !== bill.id);
});
test('R34 a cake cancelled before the kitchen starts refunds the whole advance', async () => {
  const id = await confirmed();
  const sunil = await as(SUNIL);
  assert.equal((await sunil.call('PATCH', `/api/orders/${id}`, { status: 'cancelled' })).status, 400);
  const paid = db.prepare('SELECT paid FROM orders WHERE id = ?').get(id).paid;
  const gone = await sunil.ok('PATCH', `/api/orders/${id}`, { status: 'cancelled', cancel_reason: 'Party called off', refund_amount: 1 });
  assert.equal(gone.status, 'cancelled');
  assert.equal(gone.refund_due, paid);
  assert.equal(gone.paid, paid);
  assert.equal((await (await as(RAVI)).call('PATCH', `/api/orders/${await confirmed()}`, { status: 'cancelled', cancel_reason: 'No' })).status, 403);
});
test('R34 after the kitchen starts, the supervisor decides the refund with a reason', async () => {
  const id = await confirmed();
  db.prepare("UPDATE orders SET stage = 'inprocess' WHERE id = ?").run(id);
  const sunil = await as(SUNIL);
  assert.equal((await sunil.call('PATCH', `/api/orders/${id}`, { status: 'cancelled', cancel_reason: 'Late' })).status, 400);
  assert.equal((await sunil.call('PATCH', `/api/orders/${id}`, { status: 'cancelled', cancel_reason: 'Late', refund_amount: 99999 })).status, 400);
  const gone = await sunil.ok('PATCH', `/api/orders/${id}`, { status: 'cancelled', cancel_reason: 'Sponge already baked', refund_amount: 200 });
  assert.equal(gone.refund_due, 200);
  assert.ok(
    db.prepare("SELECT 1 FROM order_audit WHERE order_id = ? AND action = 'refund_decided' AND reason = 'Sponge already baked' AND by = 'Sunil'").get(id),
  );
});
test('R34 the cashier pays out a cancellation refund', async () => {
  const id = await confirmed();
  const paid = db.prepare('SELECT paid FROM orders WHERE id = ?').get(id).paid;
  await (await as(SUNIL)).ok('PATCH', `/api/orders/${id}`, { status: 'cancelled', cancel_reason: 'Party called off' });
  const start = await zReport();
  assert.equal((await (await as(SUNIL)).call('POST', `/api/orders/${id}/refund-out`, { method: 'cash' })).status, 403);
  const done = await (await as(KAVYA)).ok('POST', `/api/orders/${id}/refund-out`, { method: 'cash' });
  assert.deepEqual([done.paid, done.refund_due], [0, 0]);
  assert.equal(round(start.cash.expected - (await zReport()).cash.expected), paid);
  const row = db.prepare('SELECT taken_by, role, note FROM payments WHERE order_id = ? AND amount < 0').get(id);
  assert.deepEqual([row.taken_by, row.role, row.note], ['Kavya', 'cashier', 'Refund: cake order cancelled']);
});
test('R35 the cashier voids an estimate with a reason and no PIN; a biller cannot', async () => {
  const kavya = await as(KAVYA),
    ravi = await as(RAVI);
  const start = (await ravi.ok('GET', '/api/products')).find(p => p.id === product.id).stock;
  const e = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true }));
  assert.equal((await ravi.call('POST', `/api/estimates/${e.id}/void`, { reason: 'x' })).status, 403);
  assert.equal((await kavya.call('POST', `/api/estimates/${e.id}/void`, {})).status, 400);
  await kavya.ok('POST', `/api/estimates/${e.id}/void`, { reason: 'Customer does not want it' });
  assert.equal((await ravi.ok('GET', '/api/products')).find(p => p.id === product.id).stock, start); // the reservation is gone
  const row = db.prepare('SELECT status, reason, decided_by FROM estimates WHERE id = ?').get(e.id);
  assert.deepEqual({ ...row }, { status: 'voided', reason: 'Customer does not want it', decided_by: 'Kavya' });
  assert.ok((await (await as(FARAH)).ok('GET', '/api/report?kind=estimates')).tables[0].rows.some(r => r.reason === 'Customer does not want it'));
});
test('R36 the cashier returns an estimate; the biller changes it and it goes back under the same number', async () => {
  const kavya = await as(KAVYA),
    ravi = await as(RAVI);
  const e = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true }));
  assert.equal((await ravi.call('POST', `/api/estimates/${e.id}/return`, { reason: 'x' })).status, 403);
  assert.equal((await kavya.call('POST', `/api/estimates/${e.id}/return`, {})).status, 400);
  const back = await kavya.ok('POST', `/api/estimates/${e.id}/return`, { reason: 'Wants two' });
  assert.ok(!(await kavya.ok('GET', '/api/today')).estimates.some(x => x.id === e.id));
  const held = (await ravi.ok('GET', '/api/held-carts')).find(x => x.id === back.held_id);
  assert.match(held.label, /Back from cashier.*Wants two/);
  assert.equal(held.held_by, 'Ravi');
  assert.match((await (await as(SUNIL)).call('POST', '/api/day/eod/prepare', {})).data.error, /held/i); // R6 sees it too
  const { cart } = await ravi.ok('POST', `/api/held-carts/${back.held_id}/resume`);
  assert.equal(cart.replaces_estimate, e.id);
  assert.ok(
    (await ravi.ok('GET', '/api/held-carts')).some(x => x.id === back.held_id),
    'stays listed, so clearing the cart cannot lose it',
  );
  const again = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true, items: [{ ...cart.lines[0], qty: 2 }], replaces_estimate: e.id }));
  assert.equal(again.estimate_no, e.estimate_no);
  assert.equal(again.id, e.id);
  assert.ok(again.total > e.total);
  assert.ok(!(await ravi.ok('GET', '/api/held-carts')).some(x => x.id === back.held_id));
  assert.match((await ravi.call('POST', '/api/orders', sale({ to_cashier: true, replaces_estimate: e.id }))).data.error, /already sent/);
  const bill = await collectEstimate(again);
  assert.equal(bill.items[0].qty, 2);
});
test('R36 deleting a returned estimate voids it, with its reason', async () => {
  const ravi = await as(RAVI);
  const e = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true }));
  const back = await (await as(KAVYA)).ok('POST', `/api/estimates/${e.id}/return`, { reason: 'Changing it' });
  await ravi.ok('DELETE', `/api/held-carts/${back.held_id}`, { reason: 'Customer left' });
  const row = db.prepare('SELECT status, reason FROM estimates WHERE id = ?').get(e.id);
  assert.deepEqual({ ...row }, { status: 'voided', reason: 'Customer left' });
});
// R37: the kitchen hears about a bill only once it is paid.
const scoops = qty => {
  const ice = db.prepare("SELECT id, name, price FROM products WHERE name = 'Test scoop'").get();
  return [{ product_id: ice.id, name: ice.name, qty, unit_price: ice.price }];
};
const kotsOf = id =>
  db
    .prepare('SELECT kind, items, voided_at FROM kots WHERE order_id = ? ORDER BY id')
    .all(id)
    .map(k => ({ kind: k.kind, qty: JSON.parse(k.items)[0].qty, voided: !!k.voided_at }));
const until = async check => {
  for (let i = 0; i < 100; i++) {
    if (check()) return true;
    await new Promise(r => setTimeout(r, 20));
  }
  return false;
};
test('R37 no KOT on an estimate, however it ends; one on payment', async () => {
  const ravi = await as(RAVI),
    kavya = await as(KAVYA);
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM kots').get().n;
  const before = count();
  const e = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true, items: scoops(2) }));
  assert.equal(count(), before);
  await kavya.ok('POST', `/api/estimates/${e.id}/void`, { reason: 'Changed mind' });
  assert.equal(count(), before);
  const bill = await paidBill({ items: scoops(2) });
  assert.deepEqual(kotsOf(bill.id), [{ kind: 'new', qty: 2, voided: false }]);
});
test('R37 cancelling a paid bill the kitchen has needs a supervisor, and sends a cancel KOT', async () => {
  const bill = await paidBill({ items: scoops(1) });
  const body = { status: 'cancelled', cancel_reason: 'Wrong customer', kitchen_made: false };
  assert.equal((await (await as(KAVYA)).call('PATCH', `/api/orders/${bill.id}`, body)).status, 403);
  await (await as(SUNIL)).ok('PATCH', `/api/orders/${bill.id}`, body);
  assert.deepEqual(kotsOf(bill.id), [
    { kind: 'new', qty: 1, voided: true },
    { kind: 'cancel', qty: 1, voided: false },
  ]);
  assert.deepEqual(
    (await (await as(RAVI)).ok('GET', '/api/kots')).filter(k => k.order_id === bill.id).map(k => k.kind),
    ['cancel'],
  );
});
test('R37 a kitchen section can have its own printer, and a failure shows on the KOT', async t => {
  const owner = await as(OWNER);
  const c = db.prepare("SELECT id, name, categories FROM kitchen_counters WHERE name = 'Ice cream counter'").get();
  const update = printer => owner.call('PUT', `/api/kitchen-counters/${c.id}`, { name: c.name, categories: JSON.parse(c.categories), printer });
  assert.equal((await update('8.8.8.8')).status, 400); // only this shop's own network
  const got = [];
  const printer = createServer(sock => sock.on('data', d => got.push(d.toString('latin1'))));
  await new Promise(r => printer.listen(0, '127.0.0.1', r));
  t.after(() => printer.close());
  const { port } = printer.address();
  assert.equal((await update(`127.0.0.1:${port}`)).status, 200);
  const est = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true, items: scoops(1) }));
  await new Promise(r => setTimeout(r, 50));
  assert.equal(got.length, 0, 'an estimate prints nothing in the kitchen');
  await collectEstimate(est);
  assert.ok(await until(() => got.join('').includes('Test scoop')));
  assert.match(got.join(''), /KOT \d+/);
  await new Promise(r => printer.close(r));
  const bill = await paidBill({ items: scoops(1) }); // the printer is gone now
  assert.ok(await until(() => db.prepare('SELECT print_error FROM kots WHERE order_id = ?').get(bill.id)?.print_error));
  assert.ok((await (await as(RAVI)).ok('GET', '/api/kots')).find(k => k.order_id === bill.id).print_error);
  assert.equal((await update('')).status, 200);
});
test('R38 finance gives a biller the cashier role for the rush, and they collect in one step', async () => {
  const farah = await as(FARAH),
    ravi = await as(RAVI);
  const id = db.prepare("SELECT id FROM users WHERE name = 'Ravi'").get().id;
  assert.equal((await ravi.call('POST', `/api/rush-cashiers/${id}`, { on: true })).status, 403);
  const money = [{ method: 'cash', amount: round(product.price * 1.05) }];
  assert.equal((await ravi.call('POST', '/api/orders', sale({ payments: money }))).status, 403);
  assert.ok((await farah.ok('POST', `/api/rush-cashiers/${id}`, { on: true })).find(u => u.id === id).on);
  const bill = await ravi.ok('POST', '/api/orders', sale({ payments: money }));
  assert.ok(bill.invoice_no);
  assert.equal(bill.paid, bill.total);
  assert.ok(!(await farah.ok('POST', `/api/rush-cashiers/${id}`, { on: false })).find(u => u.id === id).on);
  assert.equal((await ravi.call('POST', '/api/orders', sale({ payments: money }))).status, 403);
  const kavya = db.prepare("SELECT id FROM users WHERE name = 'Kavya'").get().id;
  assert.equal((await farah.call('POST', `/api/rush-cashiers/${kavya}`, { on: false })).status, 400); // not a biller
});
// A due bill the cashier has accepted.
const dueBill = async (name = 'Test Due') =>
  (await as(KAVYA)).ok(
    'POST',
    `/api/estimates/${(await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true, due_bill: { name, phone: '9000000111' } }))).id}/convert`,
    {},
  );
test('R39 only finance settles a due bill, on the dashboard; the cashier only accepts it', async () => {
  const kavya = await as(KAVYA),
    ravi = await as(RAVI),
    farahPos = await as(FARAH);
  const estimate = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true, due_bill: { name: 'No Money', phone: '9000000112' } }));
  const noMoney = await kavya.ok('POST', `/api/estimates/${estimate.id}/convert`, { payments: [{ method: 'cash', amount: estimate.total }] });
  assert.equal(noMoney.paid, 0, 'accepting takes no money, even if sent');
  const o = await dueBill();
  const pay = { payments: [{ method: 'cash', amount: 1 }] };
  assert.equal((await kavya.call('POST', `/api/orders/${o.id}/payments`, pay)).status, 400);
  assert.equal((await kavya.call('POST', `/api/orders/${o.id}/payment-requests`, { amount: 1 })).status, 400);
  assert.equal((await kavya.call('POST', `/api/due-bills/${o.id}/settle`, pay)).status, 403);
  assert.equal((await kavya.call('GET', '/api/due-bills')).status, 403);
  assert.equal((await farahPos.call('POST', `/api/due-bills/${o.id}/settle`, pay)).status, 400, 'finance at a till is refused too');
  assert.equal('dues' in (await kavya.ok('GET', '/api/today')), false);

  const finance = await financeOnDash();
  assert.equal((await finance('POST', `/api/due-bills/${o.id}/settle`, { payments: [{ method: 'gift', ref: 'GC1', amount: 1 }] })).status, 400);
  assert.equal((await finance('POST', `/api/due-bills/${o.id}/settle`, { payments: [{ method: 'cash', amount: o.total + 1 }] })).status, 400);
  const before = (await zReport()).cash.expected;
  const part = (await finance('POST', `/api/due-bills/${o.id}/settle`, pay)).data;
  assert.equal(part.paid, 1);
  assert.ok((await finance('POST', `/api/orders/${o.id}/printed`, {})).status < 400, 'finance prints the receipt');
  assert.ok(!part.settled_at, 'part paid stays open');
  const row = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(o.id);
  assert.equal(row.finance_settled, 1);
  assert.equal(row.drawer_session_id, null);
  assert.equal(row.taken_by, 'Farah');
  assert.equal(row.role, 'finance');
  assert.equal((await zReport()).cash.expected, before, "finance's cash stays out of the cashier's drawer");
  assert.ok(!(await kavya.ok('GET', '/api/today')).payments_today.some(p => p.order_id === o.id));
  assert.equal((await kavya.call('POST', `/api/payments/${row.id}/method`, { method: 'upi', reason: 'x' })).status, 400);

  const today = inDays(0);
  const list = async q => (await finance('GET', `/api/due-bills?${new URLSearchParams(q)}`)).data;
  assert.ok((await list({ range: 'today' })).bills.some(b => b.order_id === o.id));
  assert.ok(!(await list({ from: inDays(-5), to: inDays(-4) })).bills.some(b => b.order_id === o.id), 'searched by day');
  assert.ok((await list({ from: today, to: today, q: o.invoice_no })).bills.some(b => b.order_id === o.id));
  assert.ok((await list({ range: 'today' })).received.some(p => p.order_id === o.id && p.amount === 1));
  const done = (await finance('POST', `/api/due-bills/${o.id}/settle`, { payments: [{ method: 'upi', amount: round(o.total - 1) }] })).data;
  assert.equal(done.settled_by, 'Farah');
  assert.ok(!(await list({ range: 'today' })).bills.some(b => b.order_id === o.id));
  assert.ok((await list({ range: 'today', state: 'settled' })).bills.some(b => b.order_id === o.id));
  assert.equal((await finance('POST', `/api/due-bills/${o.id}/settle`, pay)).status, 400);
  const report = (await finance('GET', `/api/report?kind=due_received&range=today`)).data;
  assert.ok(
    report.tables[0].rows.some(r => r.order_id === o.id),
    'a due bill settled the same day is counted',
  );
});
test("R39 the cashier reads their own shop's reports; a biller does not", async () => {
  const kavya = await as(KAVYA),
    ravi = await as(RAVI);
  const o = await dueBill('Report Due');
  const paid = await paidBill();
  const dues = await kavya.ok('GET', `/api/report?kind=cash_dues&range=today&state=pending&q=${encodeURIComponent('Report Due')}`);
  assert.ok(dues.tables[0].rows.some(r => r.order_id === o.id));
  assert.equal(
    (await kavya.ok('GET', `/api/report?kind=cash_dues&from=${inDays(-5)}&to=${inDays(-4)}&q=${encodeURIComponent('Report Due')}`)).tables[0].rows.length,
    0,
  );
  const pays = await kavya.ok('GET', '/api/report?kind=cash_payments&range=today&method=cash');
  assert.ok(pays.tables[1].rows.some(r => r.order_id === paid.id));
  const day = await kavya.ok('GET', '/api/report?kind=cash_day&range=today');
  assert.ok(day.tables[0].rows[0].net > 0);
  const drawers = await kavya.ok('GET', '/api/report?kind=cash_drawers&range=today');
  assert.ok(drawers.tables[0].rows.length && drawers.tables[0].columns.some(c => c.key === 'expected'));
  assert.equal((await ravi.call('GET', '/api/report?kind=cash_day&range=today')).status, 403);
  assert.equal((await kavya.call('GET', '/api/report?kind=summary&range=today')).status, 403, 'not the back-office reports');
  const file = await fetch(`${base}/api/report.xlsx?kind=cash_day&range=today`, { headers: { cookie: kavya.cookie } });
  assert.equal(file.status, 200, 'R76: what they can see, they can take away');
});
test('R31 the Z report shows total sales, and the difference from the money taken adds up', async () => {
  const start = await zReport();
  const bill = await paidBill();
  const due = await dueBill('Z Due');
  const advance = await book();
  await collect(advance.id, advance.advance_due);
  const z = await zReport();
  assert.equal(round(z.sales.total - start.sales.total), round(bill.total + due.total), 'a due bill is a sale; an advance is not');
  assert.equal(z.sales.walkin.n - start.sales.walkin.n, 2);
  assert.equal(z.sales.taken, round(z.by_method.reduce((a, m) => a + m.net, 0)));
  assert.equal(z.sales.difference, round(z.sales.taken - z.sales.total));
  assert.equal(round(z.sales.why.reduce((a, x) => a + x.amount, 0)), z.sales.difference, 'every rupee of the difference is explained');
  assert.ok(z.sales.why.some(x => x.label.startsWith('Due bills') && x.amount <= -due.total));
  assert.ok(z.sales.why.some(x => x.label === 'Advances received' && x.amount >= advance.advance_due));
  const finance = await financeOnDash();
  await finance('POST', `/api/due-bills/${due.id}/settle`, { payments: [{ method: 'cash', amount: due.total }] });
  assert.deepEqual((await zReport()).sales, z.sales, "finance settling later doesn't change the drawer's report");
});
test("R36 the cashier changes the payment mode and sees the day's payments; the biller does neither", async () => {
  const kavya = await as(KAVYA),
    ravi = await as(RAVI);
  const bill = await paidBill();
  const pay = db.prepare('SELECT id FROM payments WHERE order_id = ?').get(bill.id).id;
  assert.equal((await ravi.call('POST', `/api/payments/${pay}/method`, { method: 'upi', reason: 'x' })).status, 403);
  assert.equal((await kavya.call('POST', `/api/payments/${pay}/method`, { method: 'upi' })).status, 400);
  await kavya.ok('POST', `/api/payments/${pay}/method`, { method: 'upi', reason: 'Paid by UPI, keyed as cash' });
  assert.equal(db.prepare('SELECT method FROM payments WHERE id = ?').get(pay).method, 'upi');
  assert.ok((await kavya.ok('GET', '/api/today')).payments_today.some(p => p.id === pay));
  assert.deepEqual((await ravi.ok('GET', '/api/today')).payments_today, []);
  await kavya.ok('POST', `/api/orders/${bill.id}/printed`, {}); // the receipt, and a reprint of it
  await kavya.ok('POST', `/api/orders/${bill.id}/printed`, {});
});
test('R35 End of Day is blocked while an estimate waits at the cashier', async () => {
  const e = await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }));
  const sunil = await as(SUNIL);
  assert.match((await sunil.call('POST', '/api/day/eod/prepare', {})).data.error, /estimate.*cashier/i);
  await (await as(KAVYA)).ok('POST', `/api/estimates/${e.id}/void`, { reason: 'Customer walked away' });
  assert.doesNotMatch((await sunil.call('POST', '/api/day/eod/prepare', {})).data.error || '', /estimate/i);
});

// ---------- Stock ----------
test('R42 made-to-order items take no stock', async () => {
  const id = Number(
    db
      .prepare(
        "INSERT INTO products (code, name, category, price, track_stock, stock, online_enabled, gst_rate) VALUES (9003, 'Test sundae', 'Test ice', 160, 0, 0, 0, 5)",
      )
      .run().lastInsertRowid,
  );
  await paidBill({ items: [{ product_id: id, name: 'Test sundae', qty: 2, unit_price: 160 }] });
  assert.equal(stockOf(id), 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stock_movements WHERE product_id = ?').get(id).n, 0);
});

// ---------- Production module ----------
let material, supplier;
test('R50 a purchase order for raw materials can be raised', async () => {
  material = Number(db.prepare("INSERT INTO materials (name, unit, cost) VALUES ('Test flour', 'kg', 40)").run().lastInsertRowid);
  supplier = Number(db.prepare("INSERT INTO suppliers (name) VALUES ('Test Mills')").run().lastInsertRowid);
  const po = await (await as(MEERA)).ok('POST', '/api/inv/pos', { supplier_id: supplier, items: [{ material_id: material, qty: 20, rate: 40 }] });
  assert.equal(po.status, 'raised');
});
test('R50 only the purchase manager raises purchase orders', async () => {
  const body = { supplier_id: supplier, items: [{ material_id: material, qty: 1, rate: 40 }] };
  for (const pin of [OWNER, PREM, FARAH, SUNIL, RAVI]) assert.equal((await (await as(pin)).call('POST', '/api/inv/pos', body)).status, 403, pin);
  assert.equal((await (await as(PARVATI)).ok('POST', '/api/inv/pos', body)).raised_by, 'Parvati');
});
test('R51 a purchase order cannot be received before approval, or approved by the one who raised it', async () => {
  const parvati = await as(PARVATI);
  const po = await parvati.ok('POST', '/api/inv/pos', { supplier_id: supplier, items: [{ material_id: material, qty: 5, rate: 40 }] });
  assert.equal(
    (await parvati.call('POST', '/api/inv/purchases', { supplier_id: supplier, po_id: po.id, items: [{ material_id: material, qty: 5, rate: 40 }] })).status,
    400,
  );
  assert.equal((await parvati.call('POST', `/api/inv/pos/${po.id}/approve`)).status, 403);
  assert.equal((await (await as(OWNER)).ok('POST', `/api/inv/pos/${po.id}/approve`)).status, 'approved');
});
test('R51 only the owner approves or rejects purchase orders', async () => {
  const po = await (await as(PARVATI)).ok('POST', '/api/inv/pos', { supplier_id: supplier, items: [{ material_id: material, qty: 1, rate: 40 }] });
  for (const pin of [MEERA, FARAH, PREM]) assert.equal((await (await as(pin)).call('POST', `/api/inv/pos/${po.id}/approve`)).status, 403, pin);
  assert.equal((await (await as(MEERA)).call('POST', `/api/inv/pos/${po.id}/reject`, { reason: 'No' })).status, 403);
  assert.equal((await (await as(OWNER)).call('POST', `/api/inv/pos/${po.id}/reject`)).status, 400);
  const rejected = await (await as(OWNER)).ok('POST', `/api/inv/pos/${po.id}/reject`, { reason: 'Too dear' });
  assert.equal(rejected.status, 'cancelled');
  assert.match(rejected.notes, /Too dear/);
});
test('R52 receiving the goods updates raw-material stock', async () => {
  const meera = await as(PARVATI);
  const po = await meera.ok('POST', '/api/inv/pos', { supplier_id: supplier, items: [{ material_id: material, qty: 7, rate: 40 }] });
  await (await as(OWNER)).ok('POST', `/api/inv/pos/${po.id}/approve`);
  const qty = () => db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM material_stock WHERE material_id = ?').get(material).q;
  const start = qty();
  await meera.ok('POST', '/api/inv/purchases', { supplier_id: supplier, po_id: po.id, bill_no: 'R52', items: [{ material_id: material, qty: 7, rate: 40 }] });
  assert.equal(qty(), start + 7);
});
let rawIndent;
test('R53 the production manager raises an indent for raw materials', async () => {
  const body = { notes: 'Monday bake', items: [{ material_id: material, qty: 4 }] };
  for (const pin of [PARVATI, OWNER, RAVI]) assert.equal((await (await as(pin)).call('POST', '/api/inv/indents', body)).status, 403, pin);
  rawIndent = await (await as(PREM)).ok('POST', '/api/inv/indents', body);
  assert.deepEqual([rawIndent.status, rawIndent.raised_by], ['open', 'Prem']);
  assert.ok((await (await as(OWNER)).ok('GET', '/api/inv/indents')).some(i => i.id === rawIndent.id));
});
test('R54 raw materials move to production against that indent', async () => {
  const qty = () => db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM material_stock WHERE material_id = ?').get(material).q;
  const start = qty(),
    parvati = await as(PARVATI);
  const body = n => ({ indent_id: rawIndent.id, items: [{ material_id: material, qty: n }] });
  assert.equal((await (await as(PREM)).call('POST', '/api/inv/transfers', body(1))).status, 403);
  assert.equal((await parvati.call('POST', '/api/inv/transfers', body(5))).status, 400);
  await parvati.ok('POST', '/api/inv/transfers', body(1));
  const part = (await parvati.ok('GET', '/api/inv/indents')).find(i => i.id === rawIndent.id);
  assert.deepEqual([part.status, part.items[0].qty_sent], ['partial', 1]);
  assert.equal((await (await as(PREM)).call('POST', `/api/inv/indents/${rawIndent.id}/cancel`)).status, 400);
  const issued = await parvati.ok('POST', '/api/inv/transfers', body(3));
  assert.equal(issued.indent_id, rawIndent.id);
  assert.equal((await parvati.ok('GET', '/api/inv/indents')).find(i => i.id === rawIndent.id).status, 'filled');
  assert.equal(qty(), start); // stores and production share this outlet, so the stock stays and the issue is recorded
  assert.equal((await parvati.call('POST', '/api/inv/transfers', body(1))).status, 400);
});
test('R54 a raw-material transfer leaves one outlet and arrives at the other', async () => {
  const meera = await as(PARVATI);
  const to = addCentralKitchen();
  const at = outlet => db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM material_stock WHERE material_id = ? AND outlet_id = ?').get(material, outlet).q;
  const from = (await meera.ok('GET', '/api/auth/me')).outlet.id,
    start = at(from);
  const t = await meera.ok('POST', '/api/inv/transfers', { to_outlet: to, items: [{ material_id: material, qty: 2 }] });
  assert.equal(at(from), start - 2);
  await meera.ok('POST', `/api/inv/transfers/${t.id}/receive`, { items: [{ material_id: material, qty_received: 2 }] });
  assert.equal(at(to), 2);
});
test('R55 only the production manager updates finished goods', async () => {
  const baked = { kind: 'baked', items: [{ product_id: product.id, qty: 5 }] };
  for (const pin of [OWNER, RAVI, KAVYA, SUNIL, PARVATI]) assert.equal((await (await as(pin)).call('POST', '/api/stock/bulk', baked)).status, 403, pin);
  const start = stockOf(product.id);
  await (await as(PREM)).ok('POST', '/api/stock/bulk', baked);
  assert.equal(stockOf(product.id), start + 5);
});
test('R57 the admin can view production but not change it', async () => {
  const owner = await as(OWNER);
  for (const path of [
    '/api/inv/materials',
    '/api/inv/pos',
    '/api/inv/indents',
    '/api/inv/transfers',
    '/api/inv/recipes',
    '/api/inv/suppliers',
    '/api/production',
  ])
    await owner.ok('GET', path);
  const tries = [
    ['/api/inv/transfers', { to_outlet: 1, items: [{ material_id: material, qty: 1 }] }],
    ['/api/inv/materials', { name: 'Nope', unit: 'kg' }],
    ['/api/inv/stock', { material_id: material, kind: 'waste', qty: 1, note: 'x' }],
    ['/api/inv/indents', { items: [{ material_id: material, qty: 1 }] }],
    ['/api/inv/suppliers', { name: 'Nope' }],
    ['/api/inv/production', { material_id: material, qty: 1 }],
    ['/api/stock/bulk', { kind: 'baked', items: [{ product_id: product.id, qty: 1 }] }],
    ['/api/kitchen/send', { to_outlet: 1, items: [{ product_id: product.id, qty: 1 }] }],
  ];
  for (const [path, body] of tries) assert.equal((await owner.call('POST', path, body)).status, 403, path);
});
test('Part 1: production screens are in the dashboard, not the POS', async () => {
  const nav = clientCode();
  const entry = view => nav.match(new RegExp(`\\{ view: '${view}',[^\\n]*`))[0];
  for (const view of ['production', 'finished', 'inventory']) assert.match(entry(view), /app: 'dash'/, view);
  assert.equal((await (await as(RAVI)).call('GET', '/api/production')).status, 403);
  assert.equal((await (await as(PREM)).call('GET', '/api/orders')).status, 403); // and the production manager doesn't read the shop's bills
});
test('R58 the supervisor counts finished goods on receipt, and a shortfall stays on record', async () => {
  const meera = await as(SUNIL),
    prem = await as(PREM);
  const home = (await meera.ok('GET', '/api/auth/me')).outlet.id;
  const kitchen = db.prepare("SELECT id FROM outlets WHERE code = 'TK'").get().id;
  db.prepare('UPDATE outlets SET supplied_by = ? WHERE id = ?').run(kitchen, home);
  const slot = Number(
    db.prepare("INSERT INTO dispatch_slots (kitchen_id, name, cutoff_time, cutoff_days) VALUES (?, 'Morning', '23:59', 0)").run(kitchen).lastInsertRowid,
  );
  const indent = await meera.ok('POST', '/api/indents', { date: inDays(1), slot_id: slot, submit: true, items: [{ product_id: product.id, qty: 10 }] });
  await prem.ok('POST', '/api/auth/outlet', { outlet_id: kitchen });
  await prem.ok('POST', `/api/indents/${indent.id}/dispatch`, { items: [{ product_id: product.id, qty: 10 }] });
  await prem.ok('POST', '/api/auth/outlet', { outlet_id: home });
  const start = stockOf(product.id);
  const got = await meera.ok('POST', `/api/indents/${indent.id}/receive`, { items: [{ product_id: product.id, qty: 8 }] });
  assert.equal(got.status, 'received');
  const row = db.prepare('SELECT qty_dispatched, qty_received FROM indent_items WHERE indent_id = ?').get(indent.id);
  assert.deepEqual([row.qty_dispatched, row.qty_received], [10, 8]);
  assert.equal(stockOf(product.id), start + 8);
});
test('R58 the production manager can send finished goods unasked', async () => {
  const prem = await as(PREM),
    sunil = await as(SUNIL);
  const home = (await sunil.ok('GET', '/api/auth/me')).outlet.id;
  const kitchen = db.prepare("SELECT id FROM outlets WHERE code = 'TK'").get().id;
  const body = { to_outlet: home, items: [{ product_id: product.id, qty: 3 }] };
  assert.equal((await prem.call('POST', '/api/kitchen/send', body)).status, 400); // not standing at a kitchen
  assert.equal((await sunil.call('POST', '/api/kitchen/send', body)).status, 403);
  await prem.ok('POST', '/api/auth/outlet', { outlet_id: kitchen });
  const sent = await prem.ok('POST', '/api/kitchen/send', body);
  await prem.ok('POST', '/api/auth/outlet', { outlet_id: home });
  assert.equal(sent.status, 'dispatched');
  const start = stockOf(product.id);
  assert.ok((await sunil.ok('GET', '/api/indents')).some(i => i.id === sent.id));
  await sunil.ok('POST', `/api/indents/${sent.id}/receive`, { items: [{ product_id: product.id, qty: 3 }] });
  assert.equal(stockOf(product.id), start + 3);
});
test('R60 tables, bundles and the time clock switch on and off per bakery', async () => {
  const owner = await as(OWNER),
    ravi = await as(RAVI);
  const tries = () =>
    Promise.all([ravi.call('POST', '/api/tabs', { table: 'T1' }), owner.call('POST', '/api/bundles', {}), ravi.call('POST', '/api/time/me', { action: 'in' })]);
  await owner.ok('PUT', '/api/settings', { feature_tables: '0', feature_bundles: '0', feature_timeclock: '0' });
  for (const r of await tries()) assert.equal(r.status, 409);
  assert.equal((await ravi.ok('GET', '/api/settings')).feature_tables, '0');
  await owner.ok('PUT', '/api/settings', { feature_tables: '1', feature_bundles: '1', feature_timeclock: '1' });
  for (const r of await tries()) assert.notEqual(r.status, 409);
});

// ---------- Day-end: last, because it closes the day ----------
test('R40 the day cannot close without a physical count of every stock-tracked item', async () => {
  const kavya = await as(SUNIL);
  db.prepare('UPDATE orders SET cashier_pending = 0').run(); // unpaid bills are R35's concern
  await (await as(KAVYA)).ok('POST', '/api/drawer/close', { counts: {}, coins: 0, note: 'Rule test' });
  const sheet = await kavya.ok('GET', '/api/day/eod');
  assert.ok(sheet.products.length > 0);
  const recon = { upi: sheet.payments.byMethod.upi || 0, card: sheet.payments.byMethod.card || 0 };
  const uncounted = await kavya.call('POST', '/api/day/eod/prepare', { recon, leftovers: [] });
  assert.equal(uncounted.status, 400);
  assert.match(uncounted.data.error, /Count what's left/);
  const oneMissing = sheet.products.slice(1).map(p => ({ product_id: p.id, counted: p.stock }));
  assert.match((await kavya.call('POST', '/api/day/eod/prepare', { recon, leftovers: oneMissing })).data.error, /Count what's left/);
});
test('R40 the supervisor does the day-end count', async () => {
  for (const pin of [KAVYA, RAVI]) assert.equal((await (await as(pin)).call('POST', '/api/day/eod/prepare', {})).status, 403, pin);
});
test('R43 a cancelled paid bill: what the kitchen made is wastage, what it did not make goes back', async () => {
  const milk = Number(db.prepare("INSERT INTO materials (name, unit, cost) VALUES ('Test milk', 'l', 50)").run().lastInsertRowid);
  const scoop = scoops(1)[0].product_id,
    sunil = await as(SUNIL);
  await (await as(PREM)).ok('PUT', '/api/inv/recipes', { product_id: scoop, items: [{ material_id: milk, qty: 0.5 }] });
  const stock = () => db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM material_stock WHERE material_id = ?').get(milk).q;
  const wasted = () => db.prepare("SELECT COALESCE(SUM(qty), 0) AS q FROM material_moves WHERE material_id = ? AND kind = 'waste'").get(milk).q;
  const cancel = (id, made) => sunil.call('PATCH', `/api/orders/${id}`, { status: 'cancelled', cancel_reason: 'Customer left', kitchen_made: made });

  const notMade = await paidBill({ items: scoops(2) });
  assert.equal(stock(), -1);
  assert.equal((await sunil.ok('GET', `/api/orders/${notMade.id}`)).kitchen_has, true);
  assert.equal((await cancel(notMade.id)).status, 400, 'the answer is compulsory');
  assert.equal(stock(), -1);
  assert.equal((await cancel(notMade.id, false)).status, 200);
  assert.equal(stock(), 0, 'not made: the ingredients go back');
  assert.equal(wasted(), 0);

  const made = await paidBill({ items: scoops(2) });
  assert.equal((await cancel(made.id, true)).status, 200);
  assert.equal(stock(), -1, 'made: the ingredients stay used');
  assert.equal(wasted(), -1);
  const report = await (await as(OWNER)).ok('GET', `/api/report?kind=inv_wastage&from=${inDays(0)}&to=${inDays(0)}`);
  assert.ok(report.tables[1].rows.some(r => r.name === 'Test milk' && r.qty === 1 && r.value === 50 && /bill cancelled/i.test(r.reason)));
  const said = db.prepare("SELECT order_id, item FROM order_audit WHERE action = 'kitchen_made' AND order_id IN (?, ?) ORDER BY id").all(notMade.id, made.id);
  assert.deepEqual(
    said.map(a => a.item.split(':')[0]),
    ['Not made', 'Already made'],
  );

  const ravi = await as(RAVI);
  const tab = await ravi.ok('POST', '/api/tabs', { label: 'R43' });
  await ravi.ok('POST', `/api/tabs/${tab.id}/items`, { items: scoops(1) });
  const tabBill = await ravi.ok('POST', `/api/tabs/${tab.id}/bill`, { to_cashier: true });
  assert.equal(tabBill.kitchen_has, true, 'a table bill has reached the kitchen too');
  assert.equal((await cancel(tabBill.id)).status, 400);
  assert.equal((await cancel(tabBill.id, false)).status, 200);

  const shelf = await paidBill(); // no kitchen item: nothing to ask
  assert.equal((await sunil.ok('GET', `/api/orders/${shelf.id}`)).kitchen_has, false);
  assert.equal((await sunil.call('PATCH', `/api/orders/${shelf.id}`, { status: 'cancelled', cancel_reason: 'Wrong item' })).status, 200);

  db.prepare('DELETE FROM recipes WHERE product_id = ?').run(scoop);
});
test('R41 the count sets stock to what was counted, and records the difference', async () => {
  const kavya = await as(SUNIL);
  const sheet = await kavya.ok('GET', '/api/day/eod');
  const recon = { upi: sheet.payments.byMethod.upi || 0, card: sheet.payments.byMethod.card || 0 };
  const target = sheet.products.find(p => p.stock >= 3);
  const leftovers = sheet.products.map(p => ({ product_id: p.id, counted: p.id === target.id ? p.stock - 2 : p.stock }));
  await kavya.ok('POST', '/api/day/eod/prepare', { recon, leftovers });
  assert.equal((await (await as(SUNIL)).call('POST', '/api/day/eod/approve', { pin: SUNIL })).status, 400); // part 1: finance approves the close
  const approved = await (await as(FARAH)).ok('POST', '/api/day/eod/approve', { pin: FARAH });
  assert.ok(approved.ok);
  assert.equal(stockOf(target.id), target.stock - 2);
  assert.ok(db.prepare("SELECT 1 FROM stock_movements WHERE product_id = ? AND kind = 'count' AND qty = -2").get(target.id));
});
