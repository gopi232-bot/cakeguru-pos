// One test per rule in docs/business-rules.md, against a synthetic SQLite file and the real API.
// A test marked `todo` names a gap in part 3 of that document: it shows up in the report but does not fail the build.
// When the gap is built, remove the `todo` so the rule stays protected.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import {
  BINA,
  FARAH,
  KAVYA,
  MANI,
  NISHA,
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
  collectEstimate,
  db,
  flavour,
  inDays,
  paidBill,
  product,
  sale,
  stockOf,
} from './helpers/rules.mjs';

// What an earlier rule sets up when all the rules run as one file.
before(() => {
  addKitchenSections();
  addCentralKitchen();
});

// ----- R78: variations, add-ons and the menu upload -----
const MENU_HEAD = [
  'Serial number *',
  'Item name *',
  'Category *',
  'Food type *',
  'Has variation? *',
  'Base price (₹)',
  ...[1, 2, 3, 4].flatMap(i => [`Variation ${i}`, `Variation ${i} price (₹)`]),
  'Has add-ons? *',
  ...[1, 2, 3, 4, 5].flatMap(i => [`Add-on ${i}`, `Add-on ${i} price (₹)`]),
  'Sold by',
  'GST %',
];
// One menu row: serial, name, food type, base price, [[variation, price]], [[add-on, price]], sold by, GST %.
const menuRow = (code, name, food, base, vars = [], adds = [], sold = '', gst = '') => {
  const v = Array(8).fill(''),
    a = Array(10).fill('');
  vars.flat().forEach((x, i) => {
    v[i] = x;
  });
  adds.flat().forEach((x, i) => {
    a[i] = x;
  });
  return [code, name, 'Upload test', food, vars.length ? 'Yes' : 'No', base, ...v, adds.length ? 'Yes' : 'No', ...a, sold, gst];
};
// The smallest workbook the reader accepts: one stored sheet, with no styles or shared strings.
function tinyXlsx(rows) {
  const col = i => (i < 26 ? String.fromCharCode(65 + i) : `A${String.fromCharCode(39 + i)}`);
  const xml = `<worksheet><sheetData>${rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => (v === '' ? '' : `<c r="${col(ci)}${ri + 1}" t="inlineStr"><is><t>${String(v)}</t></is></c>`)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  const name = Buffer.from('xl/worksheets/sheet1.xml'),
    data = Buffer.from(xml);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12);
  end.writeUInt32LE(30 + name.length + data.length, 16);
  return Buffer.concat([local, name, data, central, name, end]).toString('base64');
}
const menuFile = (...rows) => ({ file: tinyXlsx([MENU_HEAD, ...rows]) });
const productNamed = async name => (await (await as(OWNER)).ok('GET', '/api/products?all=1')).find(p => p.name === name);

test('R78 the till prices a variation and its add-ons itself', async () => {
  const owner = await as(OWNER),
    ravi = await as(RAVI);
  const pizza = await owner.ok('POST', '/api/products', {
    name: 'R78 Pizza',
    category: 'R78',
    food_type: 'Veg',
    track_stock: true,
    stock: 9,
    variations: [
      { name: 'Small', price: 199 },
      { name: 'Large', price: 349 },
    ],
    addons: [
      { name: 'Extra cheese', price: 50 },
      { name: 'Olives', price: 30 },
    ],
  });
  assert.equal(pizza.kind, 'sized');
  assert.equal(pizza.price, 199, 'the lowest variation is the "from" price');
  assert.equal(pizza.track_stock, 0, 'made to order');
  assert.equal(stockOf(pizza.id), 0);
  assert.equal(pizza.food_type, 'Veg');

  const line = details => sale({ to_cashier: true, items: [{ product_id: pizza.id, name: 'Anything', qty: 2, unit_price: 1, details }] });
  assert.equal(
    (await ravi.call('POST', '/api/orders', sale({ to_cashier: true, items: [{ product_id: pizza.id, name: pizza.name, qty: 1, unit_price: 1 }] }))).status,
    400,
    'no variation chosen',
  );
  assert.equal((await ravi.call('POST', '/api/orders', line({ kind: 'choice' }))).status, 400);
  assert.equal((await ravi.call('POST', '/api/orders', line({ kind: 'choice', variation: 'Medium' }))).status, 400, 'not on the menu');
  assert.equal(
    (await ravi.call('POST', '/api/orders', line({ kind: 'choice', variation: 'Small', addons: ['Gold leaf'] }))).status,
    400,
    'add-on not on the menu',
  );

  const bill = await collectEstimate(
    await ravi.ok('POST', '/api/orders', line({ kind: 'choice', variation: 'Large', addons: [{ name: 'Extra cheese', price: 0 }] })),
  );
  const billed = bill.items.find(i => i.product_id === pizza.id);
  assert.equal(billed.name, 'R78 Pizza (Large)');
  assert.equal(billed.unit_price, 399, 'the price from the browser is ignored');
  assert.equal(billed.line_total, 798);
  assert.deepEqual(
    billed.details.addons.map(a => a.name),
    ['Extra cheese'],
  );
});

test('R78 an item with add-ons but no variations still sells at its base price, and limits hold', async () => {
  const owner = await as(OWNER),
    ravi = await as(RAVI);
  const sandwich = await owner.ok('POST', '/api/products', { name: 'R78 Sandwich', category: 'R78', price: 90, addons: [{ name: 'Cheese', price: 30 }] });
  assert.equal(sandwich.kind, 'standard');
  const withCheese = await paidBill({
    items: [{ product_id: sandwich.id, name: sandwich.name, qty: 1, unit_price: 90, details: { kind: 'choice', addons: ['Cheese'] } }],
  });
  assert.equal(withCheese.items[0].unit_price, 120);
  const plain = await paidBill({ items: [{ product_id: sandwich.id, name: sandwich.name, qty: 1, unit_price: 90 }] });
  assert.equal(plain.items[0].unit_price, 90);
  const five = [1, 2, 3, 4, 5].map(i => ({ name: `S${i}`, price: i }));
  assert.equal((await owner.call('POST', '/api/products', { name: 'R78 Five', variations: five })).status, 400);
  assert.equal((await owner.call('POST', '/api/products', { name: 'R78 Six', price: 1, addons: [...five, { name: 'S6', price: 6 }] })).status, 400);
  assert.equal((await owner.call('POST', '/api/products', { name: 'R78 Loose', price: 1, by_weight: true, addons: [{ name: 'X', price: 1 }] })).status, 400);
  assert.equal(
    (
      await owner.call('POST', '/api/products', {
        name: 'R78 Twice',
        variations: [
          { name: 'Big', price: 1 },
          { name: 'big', price: 2 },
        ],
      })
    ).status,
    400,
  );
  assert.equal((await owner.call('POST', '/api/products', { name: 'R78 Food', price: 1, food_type: 'Egg' })).status, 400);
  assert.equal((await ravi.call('POST', '/api/products', { name: 'R78 Cashier', price: 1 })).status, 403);
});

test('R78 a table keeps the price the kitchen was sent, even if the menu changes before the bill', async () => {
  const owner = await as(OWNER),
    ravi = await as(RAVI);
  const shake = await owner.ok('POST', '/api/products', {
    name: 'R78 Shake',
    category: 'R78',
    variations: [
      { name: 'Small', price: 120 },
      { name: 'Large', price: 170 },
    ],
  });
  const tab = await ravi.ok('POST', '/api/tabs', { label: 'R78' });
  assert.equal(
    (await ravi.call('POST', `/api/tabs/${tab.id}/items`, { items: [{ product_id: shake.id, name: shake.name, qty: 1, unit_price: 1 }] })).status,
    400,
  );
  await ravi.ok('POST', `/api/tabs/${tab.id}/items`, {
    items: [{ product_id: shake.id, name: shake.name, qty: 1, unit_price: 1, details: { kind: 'choice', variation: 'Large' } }],
  });
  await owner.ok('PUT', `/api/products/${shake.id}`, { ...shake, variations: [{ name: 'Small', price: 130 }] });
  const bill = await ravi.ok('POST', `/api/tabs/${tab.id}/bill`, { to_cashier: true });
  const line = bill.items.find(i => i.product_id === shake.id);
  assert.equal(line.name, 'R78 Shake (Large)');
  assert.equal(line.unit_price, 170);
});

test('R78 items with variations stay off the online shop and out of bundles, for now', async () => {
  const owner = await as(OWNER);
  const pizza = await productNamed('R78 Pizza'),
    sandwich = await productNamed('R78 Sandwich');
  const shop = await (await fetch(`${base}/api/shop/catalog`)).json();
  assert.ok(!shop.products.some(p => p.id === pizza.id));
  assert.ok(
    shop.products.some(p => p.id === sandwich.id),
    'add-ons alone do not hide an item',
  );
  assert.equal(
    (
      await owner.call('POST', '/api/bundles', {
        name: 'R78 Bundle',
        category: 'R78',
        price_mode: 'sum',
        groups: [{ name: 'Pick', min_qty: 1, max_qty: 1, items: [pizza.id] }],
      })
    ).status,
    400,
  );
  const bundle = await owner.ok('POST', '/api/bundles', {
    name: 'R78 Bundle',
    category: 'R78',
    price_mode: 'sum',
    groups: [{ name: 'Pick', min_qty: 1, max_qty: 1, items: [sandwich.id] }],
  });
  assert.ok(bundle.id);
  assert.equal(
    (await owner.call('PUT', `/api/products/${sandwich.id}`, { ...sandwich, variations: [{ name: 'Big', price: 150 }] })).status,
    400,
    'an item in a bundle',
  );
  const stocked = await owner.ok('POST', '/api/products', { name: 'R78 Stocked', price: 10, track_stock: true, stock: 3 });
  assert.equal(
    (await owner.call('PUT', `/api/products/${stocked.id}`, { ...stocked, variations: [{ name: 'Big', price: 150 }] })).status,
    400,
    'an item with stock in hand',
  );
});

test('R78 the menu format downloads, reads back and adds its examples', async () => {
  const owner = await as(OWNER),
    ravi = await as(RAVI);
  const res = await fetch(`${base}/api/products/format.xlsx`, { headers: { cookie: owner.cookie } });
  assert.equal(res.status, 200);
  const file = Buffer.from(await res.arrayBuffer()).toString('base64');
  assert.equal((await ravi.call('POST', '/api/products/upload/preview', { file })).status, 403, 'a cashier cannot upload');
  const p = await owner.ok('POST', '/api/products/upload/preview', { file });
  assert.deepEqual(p.errors, []);
  assert.deepEqual(
    p.added.map(x => x.name),
    ['Margherita pizza', 'Chicken pizza', 'Chocolate milkshake', 'Eggless truffle slice', 'Chicken puff', 'Veg sandwich'],
  );
  assert.equal(await productNamed('Margherita pizza'), undefined, 'a preview saves nothing');
});

test('R78 an upload is all or nothing, updates by serial number and never touches stock', async () => {
  const owner = await as(OWNER);
  const wrong = await owner.ok(
    'POST',
    '/api/products/upload/preview',
    menuFile(
      menuRow(77001, 'R78 Good', 'Veg', 50),
      menuRow(77002, 'R78 No price', 'Veg', ''),
      menuRow(77003, 'R78 Both', 'Veg', 100, [['Small', 10]]),
      menuRow(77004, 'R78 Half', 'Veg', '', [['Small', '']]),
      menuRow(77005, 'R78 Egg', 'Egg', 50),
      menuRow(77001, 'R78 Repeat', 'Veg', 50),
      menuRow(77006, 'R78 Good', 'Veg', 50),
      menuRow(77007, 'R78 Weighed', 'Veg', 50, [], [['Cheese', 5]], 'Weight'),
      menuRow(77008, 'R78 Tax', 'Veg', 50, [], [], 'Piece', 7),
      menuRow(77009, 'R78 Pizza', 'Veg', 50),
    ),
  );
  assert.deepEqual(
    wrong.errors.map(e => e.row),
    [3, 4, 5, 6, 7, 8, 9, 10, 11],
  );
  assert.match(wrong.errors.find(e => e.row === 11).message, /already an item called R78 Pizza/);
  assert.equal(
    (await owner.call('POST', '/api/products/upload/confirm', menuFile(menuRow(77001, 'R78 Good', 'Veg', 50), menuRow(77002, 'R78 No price', 'Veg', ''))))
      .status,
    400,
  );
  assert.equal(await productNamed('R78 Good'), undefined, 'one bad row stops the whole file');

  const saved = await owner.ok(
    'POST',
    '/api/products/upload/confirm',
    menuFile(
      menuRow(
        77101,
        'R78 Upload pizza',
        'Non-veg',
        '',
        [
          ['Small', 249],
          ['Large', 399],
        ],
        [['Extra chicken', 80]],
        '',
        5,
      ),
      menuRow(77102, 'R78 Upload puff', 'Eggless', 60),
      menuRow(77103, 'R78 Upload loose', 'Veg', 800, [], [], 'Weight'),
    ),
  );
  assert.equal(saved.added.length, 3);
  const pizza = await productNamed('R78 Upload pizza'),
    puff = await productNamed('R78 Upload puff'),
    loose = await productNamed('R78 Upload loose');
  assert.equal(pizza.code, 77101);
  assert.equal(pizza.kind, 'sized');
  assert.equal(pizza.gst_rate, 5);
  assert.deepEqual(pizza.variations, [
    { name: 'Small', price: 249 },
    { name: 'Large', price: 399 },
  ]);
  assert.deepEqual(pizza.addons, [{ name: 'Extra chicken', price: 80 }]);
  assert.equal(puff.food_type, 'Eggless');
  assert.equal(puff.track_stock, 0);
  assert.equal(loose.by_weight, 1);
  const joined = await owner.ok('POST', '/api/products/upload/confirm', {
    file: tinyXlsx([MENU_HEAD, menuRow(77104, 'R78 Upload tart', 'Veg', 40).map((v, i) => (i === 2 ? 'UPLOAD TEST' : v))]),
  });
  assert.equal(joined.added.length, 1);
  assert.equal((await productNamed('R78 Upload tart')).category, 'Upload test', 'the same category in other capitals joins it');

  db.prepare('UPDATE products SET track_stock = 1, stock = 7 WHERE id = ?').run(puff.id);
  const again = await owner.ok(
    'POST',
    '/api/products/upload/confirm',
    menuFile(menuRow(77102, 'R78 Upload puff renamed', 'Veg', 65), menuRow(77101, 'R78 Upload pizza', 'Non-veg', 300)),
  );
  assert.equal(again.added.length, 0);
  assert.equal(again.changed.length, 2);
  const renamed = await productNamed('R78 Upload puff renamed');
  assert.equal(renamed.id, puff.id);
  assert.equal(renamed.price, 65);
  assert.equal(stockOf(puff.id), 7, 'an upload never changes stock');
  const plain = await productNamed('R78 Upload pizza');
  assert.equal(plain.kind, 'standard', 'No variations turns it back into a plain item');
  assert.deepEqual(plain.variations, []);
  assert.equal(plain.gst_rate, 5, 'a blank GST keeps what the item has');
  assert.equal(
    (await owner.ok('POST', '/api/products/upload/preview', menuFile(menuRow(77102, 'R78 Upload puff renamed', 'Veg', '', [['Small', 10]])))).errors.length,
    1,
    'stock in hand',
  );
});

test('R78 the current menu downloads and goes back in with nothing changed', async () => {
  const owner = await as(OWNER);
  const res = await fetch(`${base}/api/products/menu.xlsx`, { headers: { cookie: owner.cookie } });
  assert.equal(res.status, 200);
  const r = await owner.ok('POST', '/api/products/upload/preview', { file: Buffer.from(await res.arrayBuffer()).toString('base64') });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.added, []);
  assert.deepEqual(r.changed, []);
  assert.ok(r.unchanged > 5);
});

test('R76 anyone who can see a report can download it', async () => {
  const parvati = await as(PARVATI);
  const res = await fetch(`${base}/api/report.xlsx?kind=inv_stock`, { headers: { cookie: parvati.cookie } });
  assert.equal(res.status, 200);
  assert.equal(
    (await fetch(`${base}/api/report.xlsx?kind=stock`, { headers: { cookie: parvati.cookie } })).status,
    403,
    'a report they cannot see stays closed',
  );
});

test('R79 the live kitchen accepts and finishes KOTs, and does nothing else', async () => {
  const ice = db.prepare('SELECT id FROM products WHERE code = 9001').get().id;
  const est = await (
    await as(RAVI)
  ).ok('POST', '/api/orders', sale({ to_cashier: true, items: [{ product_id: ice, name: 'Test scoop', qty: 1, unit_price: 80 }] }));
  const bill = await collectEstimate(est);
  const mani = await as(MANI),
    ravi = await as(RAVI),
    nisha = await as(NISHA);
  const kot = (await mani.ok('GET', '/api/kots')).find(k => k.order_id === bill.id);
  assert.ok(kot, 'the live kitchen sees the KOT');
  assert.ok(
    (await ravi.ok('GET', '/api/kots')).some(k => k.id === kot.id),
    'the biller can still see it',
  );
  for (const who of [ravi, nisha])
    for (const step of ['accept', 'done']) assert.equal((await who.call('POST', `/api/kots/${kot.id}/${step}`)).status, 403, step);
  assert.ok((await mani.call('POST', `/api/kots/${kot.id}/done`)).status >= 400, 'accept comes first');
  const accepted = await mani.ok('POST', `/api/kots/${kot.id}/accept`);
  assert.equal(accepted.accepted_by, 'Mani');
  assert.equal(accepted.done_at, null);
  const finished = await mani.ok('POST', `/api/kots/${kot.id}/done`);
  assert.equal(finished.done_by, 'Mani');
  assert.ok((await mani.ok('POST', `/api/kots/${kot.id}/done`)).done_at, 'tapping again does not undo it');
  for (const path of [
    '/api/products',
    '/api/orders',
    '/api/customers',
    '/api/tabs',
    '/api/dashboard',
    '/api/kitchen/cakes',
    '/api/drawer',
    '/api/report?kind=sales',
    '/api/report?kind=kot_cancels',
    '/api/report?kind=ck_orders',
    '/api/report?kind=cash_day',
  ]) {
    const res = await mani.call('GET', path);
    assert.ok(res.status === 403 || res.status === 404, `${path} gave ${res.status}`);
  }
  assert.equal((await mani.call('POST', '/api/orders', sale({ items: [{ product_id: ice, name: 'Test scoop', qty: 1, unit_price: 80 }] }))).status, 403);
  for (const kind of ['kot_time', 'kot_slips']) {
    const model = await mani.ok('GET', `/api/report?kind=${kind}&range=today&outlet=999`);
    assert.equal(
      String(model.params.outlet),
      String(db.prepare('SELECT home_outlet FROM users WHERE name = ?').get('Mani').home_outlet || 1),
      'its own shop, whatever is asked',
    );
    assert.doesNotMatch(JSON.stringify(model.tables), /price|amount|money/i);
  }
  assert.ok(
    (await (await as(OWNER)).ok('GET', '/api/report?kind=kot_time&range=today')).tables.at(-1).rows.some(r => r.accepted_by === 'Mani' && r.done_by === 'Mani'),
  );
  assert.equal((await (await as(SUNIL)).call('GET', '/api/report?kind=kot_time&range=today')).status, 403, 'the supervisor still does not have this report');
});

test('R81 the Pax button has its own setting, and the time clock button goes with its setting', async () => {
  const owner = await as(OWNER);
  await owner.ok('PUT', '/api/settings', { feature_bill_extras: '1', feature_timeclock: '0' });
  assert.equal((await owner.ok('GET', '/api/settings')).feature_bill_extras, '1');
  assert.equal((await (await fetch(`${base}/api/auth/info`)).json()).time_clock, false);
  await owner.ok('PUT', '/api/settings', { feature_bill_extras: '0', feature_timeclock: '1' });
  assert.equal((await (await fetch(`${base}/api/auth/info`)).json()).time_clock, true);
});

test('R82 the owner sets things up and verifies, but records nothing', async () => {
  const owner = await as(OWNER);
  const line = { product_id: product.id, name: product.name, qty: 1, unit_price: product.price };
  for (const [path, body] of [
    ['/api/orders', { type: 'wholesale', items: [line] }],
    ['/api/orders', sale()],
    ['/api/cake-orders', {}],
    ['/api/tabs', { table: 'T1' }],
    ['/api/expenses', { amount: 1, category: 'x' }],
    ['/api/drawer/open', { float: 1 }],
    ['/api/stock/bulk', { kind: 'baked', items: [] }],
    ['/api/kots/1/accept', {}],
    ['/api/customers', { name: 'Nope', phone: '9000000000' }],
    ['/api/day/start', { opening_float: 1 }],
    ['/api/gift-cards', {}],
    ['/api/indents', {}],
  ]) {
    const res = await owner.call('POST', path, body);
    assert.equal(res.status, 403, path);
    assert.equal(res.data.code, 'NO_ENTRY', path);
  }
  await owner.ok('PUT', '/api/settings', { feature_bundles: '1' });
  await owner.ok('GET', '/api/orders');
  await owner.ok('GET', '/api/report?kind=kot_time&range=today');
  // Their PIN still approves at someone else's till.
  const before = await (await as(RAVI)).call('POST', '/api/manager-check', { pin: OWNER });
  assert.notEqual(before.status, 403);
});

test('R83 a biller who is also the cashier takes the order and collects it', async () => {
  const bina = await as(BINA);
  const est = await bina.ok('POST', '/api/orders', sale({ to_cashier: true }));
  const bill = await bina.ok('POST', `/api/estimates/${est.id}/convert`, { payments: [{ method: 'cash', amount: est.total }] });
  assert.equal(bill.taken_by === 'Bina' || bill.accepted_by === 'Bina', true);
  assert.ok(bill.paid >= est.total - 0.009);
  assert.equal(
    (
      await (
        await as(RAVI)
      ).call('POST', `/api/estimates/${(await (await as(RAVI)).ok('POST', '/api/orders', sale({ to_cashier: true }))).id}/convert`, {
        payments: [{ method: 'cash', amount: 1 }],
      })
    ).status,
    403,
    'a biller alone still does not collect',
  );
});

test('R84 a biller sees only what they brought in, today and this month', async () => {
  const ravi = await as(RAVI),
    kavya = await as(KAVYA),
    farah = await as(FARAH);
  const mine = () => ravi.ok('GET', '/api/my-business');
  const start = await mine(),
    kavyaStart = await kavya.ok('GET', '/api/my-business');
  const est = await ravi.ok('POST', '/api/orders', sale({ to_cashier: true }));
  assert.deepEqual(await mine(), start, 'an estimate is not business yet');
  const bill = await collectEstimate(est);
  const after = await mine();
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} vs ${b}`);
  near(after.day.total, start.day.total + bill.total);
  near(after.month.total, start.month.total + bill.total);
  assert.equal(after.day.bills, start.day.bills + 1);
  assert.equal(after.month.bills, start.month.bills + 1);
  assert.deepEqual(await kavya.ok('GET', '/api/my-business'), kavyaStart, 'the cashier who collected gets no credit');
  const line = db.prepare('SELECT id FROM order_items WHERE order_id = ?').get(bill.id).id;
  await farah.ok('POST', `/api/orders/${bill.id}/return`, { reason: 'Stale', items: [{ item_id: line, qty: 1 }], refund_method: 'cash' });
  const back = await mine();
  near(back.month.total, start.month.total);
  assert.equal(back.month.bills, after.month.bills, 'a return is not another bill');
});

test('R85 the bake list is what the shops indented, with no custom cakes', async () => {
  const meera = await as(SUNIL),
    prem = await as(PREM),
    ravi = await as(RAVI);
  const home = (await meera.ok('GET', '/api/auth/me')).outlet.id;
  const kitchen = db.prepare("SELECT id FROM outlets WHERE code = 'TK'").get().id;
  db.prepare('UPDATE outlets SET supplied_by = ? WHERE id = ?').run(kitchen, home);
  const slot = Number(
    db.prepare("INSERT INTO dispatch_slots (kitchen_id, name, cutoff_time, cutoff_days) VALUES (?, 'R85 run', '23:59', 0)").run(kitchen).lastInsertRowid,
  );
  const date = inDays(25);
  await book({ date }); // a custom cake due that day
  const preOrder = await ravi.ok(
    'POST',
    '/api/orders',
    sale({
      type: 'order',
      pickup_date: date,
      customer_id: Number(db.prepare("INSERT INTO customers (name, phone) VALUES ('R85 Guest', '9000000085')").run().lastInsertRowid),
    }),
  ); // a shop's pre-order that day
  db.prepare("UPDATE orders SET status = 'open' WHERE id = ?").run(preOrder.id); // an order waiting for its advance is not on any list
  const list = async () => {
    await prem.ok('POST', '/api/auth/outlet', { outlet_id: kitchen });
    const d = await prem.ok('GET', `/api/production?date=${date}`);
    await prem.ok('POST', '/api/auth/outlet', { outlet_id: home });
    return d;
  };
  const before = await list();
  assert.equal(before.cakes, undefined, 'no custom cakes');
  assert.ok(!before.items.some(i => i.product_id === product.id && i.retail), 'a shop pre-order is not added on top');
  const shopName = db.prepare('SELECT name FROM outlets WHERE id = ?').get(home).name;
  assert.ok(before.no_indent.includes(shopName), 'names the shop that has not sent one');

  const draft = await meera.ok('POST', '/api/indents', { date, slot_id: slot, submit: false, items: [{ product_id: product.id, qty: 7 }] });
  assert.ok(!(await list()).items.some(i => i.product_id === product.id && i.indents), 'a draft does not count');
  await meera.ok('PUT', `/api/indents/${draft.id}`, { date, slot_id: slot, submit: true, items: [{ product_id: product.id, qty: 7 }] });
  const after = await list(),
    row = after.items.find(i => i.product_id === product.id);
  assert.deepEqual([row.indents, row.by_shop[home]], [7, 7]);
  assert.equal(row.total, row.retail + row.wholesale + row.standing + row.indents);
  assert.ok(after.shops.some(o => o.id === home));
  assert.ok(!after.no_indent.includes(shopName));

  db.prepare('UPDATE outlets SET supplied_by = NULL WHERE id = ?').run(home);
  const alone = await prem.ok('GET', `/api/production?date=${date}`);
  assert.ok(
    alone.items.some(i => i.product_id === product.id && i.retail >= 1),
    'with no kitchen, its own pre-orders stay',
  );
  assert.equal(alone.supplies_shops, false);
  db.prepare('UPDATE outlets SET supplied_by = ? WHERE id = ?').run(kitchen, home);
});

test('R86 the bake list counts the sponges for custom cakes, with no customer details', async () => {
  const prem = await as(PREM);
  const date = inDays(26);
  const count = async () => await prem.ok('GET', `/api/layer-report?date=${date}`);
  const start = await count();
  const placed = await book({ date });
  db.prepare("UPDATE orders SET status = 'open' WHERE id = ? AND status = 'quote'").run(placed.id); // as once the advance is paid
  const after = await count();
  const name = db.prepare('SELECT name FROM cake_flavours WHERE id = ?').get(flavour).name;
  const row = after.sponges.find(r => r.flavour === name && r.size === '2 kg');
  const before = start.sponges.find(r => r.flavour === name && r.size === '2 kg')?.count || 0;
  assert.ok(row, JSON.stringify(after.sponges));
  assert.deepEqual([row.count - before, row.kg], [1, 2]);
  assert.equal(after.cakes, start.cakes + 1);
  const text = JSON.stringify(after);
  for (const secret of ['Asha', '9000000002', 'Happy Birthday']) assert.ok(!text.includes(secret), secret);
});
