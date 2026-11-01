// npm run demo:reset — builds (or rebuilds) "Sunrise Bakes", a made-up bakery for showing BakeWise POS to prospects.
// It only ever writes data/demo/ and its own PostgreSQL schema; Cake Guru's shop data is never opened.
// Every run starts from scratch, so dates follow today and each prospect sees the same tidy bakery.
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const folder = fileURLToPath(new URL('../data/demo/', import.meta.url));
const dbFile = folder + 'bakewise-demo.sqlite';
const schema = process.env.DEMO_SCHEMA || 'bakewise_demo';
if (!/^[a-z_][a-z0-9_]*$/.test(schema) || schema === 'cg_next') throw new Error(`Refusing schema "${schema}": the demo needs its own schema`);
const DEMO = { dbFile, schema, tillPort: 3300, dashPort: 3310, password: 'Sunrise-Demo-2026' };

mkdirSync(folder, { recursive: true });
for (const f of [dbFile, dbFile + '-wal', dbFile + '-shm']) rmSync(f, { force: true });
rmSync(folder + 'uploads', { recursive: true, force: true });
rmSync(folder + 'backups', { recursive: true, force: true });
process.env.DB_PATH = dbFile;
process.env.CG_SCHEMA = schema;

// A brand-new database seeds the sample menu, staff PINs, customers and wholesale accounts.
const { db: legacy } = await import('../server/db.js');
const { createDatabase } = await import('../server/next/database.js');
const { createService } = await import('../server/next/service.js');
const { passwordHash } = await import('../server/next/security.js');
const { setOutletMenu } = await import('../server/next/catalogue.js');
const purchasing = await import('../server/next/purchasing.js');

// Repeatable "random" numbers, so every rebuild tells the same story.
let seed = 20261101;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = list => list[Math.floor(rand() * list.length)];
const between = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
const pad = n => String(n).padStart(2, '0');
const day = offset => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const set = (key, value) => legacy.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);

// ---------- Original till and dashboard data (SQLite) ----------
set('bakery_name', 'Sunrise Bakes');
set('legal_name', 'Sunrise Bakes (demo)');
set('address', '12 Demo Street, MG Road, Bengaluru');
set('phone', '90000 00000');
set('receipt_footer', 'Demo bill: not a real sale. Thank you for visiting Sunrise Bakes!');
legacy.prepare("UPDATE outlets SET name = 'MG Road shop', code = 'MG' WHERE id = 1").run();
const kitchenId = Number(legacy.prepare("INSERT INTO outlets (name, code, kind, sort) VALUES ('Sunrise Kitchen', 'SK', 'kitchen', 2)").run().lastInsertRowid);
const jnId = Number(legacy.prepare("INSERT INTO outlets (name, code, kind, sort) VALUES ('Jayanagar shop', 'JN', 'shop', 1)").run().lastInsertRowid);
legacy.prepare('UPDATE outlets SET supplied_by = ? WHERE kind = ?').run(kitchenId, 'shop');
const shops = [1, jnId];

const extraCustomers = [['Ananya Rao', '9000010001'], ['Karthik Iyer', '9000010002'], ['Fatima Khan', '9000010003'], ['Rohan Mehta', '9000010004'],
  ['Divya Nair', '9000010005'], ['Arvind Kumar', '9000010006'], ['Sneha Pillai', '9000010007'], ['Joseph Thomas', '9000010008']];
for (const [name, phone] of extraCustomers) legacy.prepare('INSERT INTO customers (name, phone) VALUES (?, ?)').run(name, phone);
const customers = legacy.prepare("SELECT id, name, phone FROM customers WHERE name NOT LIKE '%Café%' AND name NOT LIKE '%Hotel%'").all();
const menu = legacy.prepare("SELECT id, name, category, price FROM products WHERE active = 1 AND price > 0 AND category NOT IN ('Bundles', 'Festive')").all();
const cakes = [['Chocolate truffle cake 1 kg', 950], ['Red velvet cake 1 kg', 1100], ['Black forest cake 1 kg', 850], ['Pineapple cake 500 g', 450], ['Photo cake 1.5 kg', 1650]];
const staffByShop = { 1: ['Ravi', 'Meera'], [jnId]: ['Sam', 'Meera'] };

const order = legacy.prepare(`INSERT INTO orders (type, status, customer_id, fulfillment, pickup_date, pickup_window, subtotal, total, paid, notes, taken_by, created_at, ready_at, fulfilled_at, outlet_id, stage)
  VALUES (?, ?, ?, 'pickup', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const item = legacy.prepare('INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total) VALUES (?, ?, ?, ?, ?, ?)');
const pay = legacy.prepare('INSERT INTO payments (order_id, amount, method, taken_by, created_at) VALUES (?, ?, ?, ?, ?)');
const methods = ['cash', 'cash', 'upi', 'upi', 'upi', 'card'];

legacy.exec('BEGIN');
for (let offset = -13; offset <= -1; offset++) {
  const date = day(offset), weekend = [0, 6].includes(new Date(date + 'T12:00:00').getDay());
  for (const shop of shops) {
    const [biller, manager] = staffByShop[shop];
    // The triggers file each sale under the newest business day, so the day is opened before its sales.
    const dayId = Number(legacy.prepare("INSERT INTO business_days (outlet_id, date, status, opened_by, opened_at, opening_float) VALUES (?, ?, 'open', ?, ?, 2000)")
      .run(shop, date, manager, `${date} 08:00:00`).lastInsertRowid);
    const sales = between(weekend ? 28 : 16, weekend ? 40 : 26) + (shop === 1 ? 4 : 0);
    for (let n = 0; n < sales; n++) {
      const at = `${date} ${pad(between(8, 20))}:${pad(between(0, 59))}:00`;
      const lines = Array.from({ length: between(1, 4) }, () => { const p = pick(menu); const qty = between(1, 3); return { p, qty, total: p.price * qty }; });
      const total = lines.reduce((s, l) => s + l.total, 0);
      const id = Number(order.run('sale', 'fulfilled', rand() < 0.3 ? pick(customers).id : null, date, null, total, total, total, null, biller, at, at, at, shop, null).lastInsertRowid);
      for (const l of lines) item.run(id, l.p.id, l.p.name, l.qty, l.p.price, l.total);
      pay.run(id, total, pick(methods), biller, at);
    }
    for (let n = 0; n < between(1, 3); n++) {
      const [name, price] = pick(cakes), c = pick(customers), at = `${date} ${pad(between(10, 18))}:00:00`;
      const id = Number(order.run('order', 'fulfilled', c.id, date, '17:00-18:00', price, price, price, 'Happy Birthday message on top', biller, at, at, at, shop, 'ready').lastInsertRowid);
      item.run(id, null, name, 1, price, price);
      pay.run(id, Math.round(price * 0.5), 'upi', biller, `${day(offset - 2)} 12:00:00`);
      pay.run(id, price - Math.round(price * 0.5), pick(methods), biller, at);
    }
    legacy.prepare("UPDATE business_days SET status = 'closed', prepared_by = ?, prepared_at = ?, closed_by = ?, closed_at = ? WHERE id = ?")
      .run(biller, `${date} 21:30:00`, manager, `${date} 22:00:00`, dayId);
  }
}
// Cake orders waiting for today and tomorrow, taken yesterday with an advance, so Today and Production have work on them.
const upcoming = [[0, '11:00-12:00', 1], [0, '16:00-17:00', 1], [0, '18:00-19:00', jnId], [0, '19:00-20:00', 1], [1, '10:00-11:00', 1], [1, '17:00-18:00', jnId], [2, '12:00-13:00', 1]];
for (const [offset, window, shop] of upcoming) {
  const [name, price] = pick(cakes), c = pick(customers), advance = Math.round(price * 0.5);
  const id = Number(order.run('order', 'open', c.id, day(offset), window, price, price, advance, 'Message: "Happy Birthday ' + c.name.split(' ')[0] + '"', staffByShop[shop][0], `${day(-1)} 15:00:00`, null, null, shop, 'waiting').lastInsertRowid);
  item.run(id, null, name, 1, price, price);
  pay.run(id, advance, 'upi', staffByShop[shop][0], `${day(-1)} 15:00:00`);
}
// The seed only stocks the first shop; give the kitchen and Jayanagar the same shelf so nothing shows as running out.
legacy.prepare('INSERT OR REPLACE INTO outlet_stock (outlet_id, product_id, stock) SELECT ?, id, stock FROM products WHERE track_stock = 1').run(kitchenId);
legacy.prepare('INSERT OR REPLACE INTO outlet_stock (outlet_id, product_id, stock) SELECT ?, id, stock FROM products WHERE track_stock = 1').run(jnId);
legacy.exec('COMMIT');

// ---------- Workflow screens (PostgreSQL, the demo's own schema) ----------
const db = createDatabase({ schema });
const service = createService(db);
const rid = () => randomUUID();
try {
  await db.pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await db.migrate();
  const hash = await passwordHash(DEMO.password);
  const person = async (login, name, admin = false) => (await db.pool.query('INSERT INTO staff (login, name, password_hash, is_admin) VALUES ($1, $2, $3, $4) RETURNING *', [login, name, hash, admin])).rows[0];
  const owner = await person('owner', 'Sunrise owner', true);
  const people = {
    biller: await person('biller', 'Ravi (biller)'), cashier: await person('cashier', 'Lakshmi (cashier)'), supervisor: await person('supervisor', 'Meera (shop supervisor)'),
    finance: await person('finance', 'Suresh (finance)'), kitchen: await person('kitchen', 'Chef Arun (production)'), icing: await person('icing', 'Nisha (cake decorator)'),
    purchase: await person('purchase', 'Vikram (purchase)'),
  };
  const { outlets } = await db.transaction(c => service.setup(c, owner, { name: 'Sunrise Bakes', outlets: [
    { code: 'SK', name: 'Sunrise Kitchen', kind: 'kitchen' }, { code: 'MG', name: 'MG Road shop', kind: 'shop' }, { code: 'JN', name: 'Jayanagar shop', kind: 'shop' }] }, rid()));
  const [SK, MG, JN] = outlets;
  for (const shop of [MG, JN]) await db.transaction(c => service.supplier(c, owner, shop.id, { kitchenId: SK.id }, rid()));
  const grants = [['biller', 'biller', MG], ['biller', 'biller', JN], ['cashier', 'cashier', MG], ['cashier', 'cashier', JN], ['supervisor', 'supervisor', MG], ['supervisor', 'supervisor', JN],
    ['finance', 'finance', MG], ['finance', 'finance', JN], ['finance', 'finance', SK], ['kitchen', 'production', SK], ['kitchen', 'production_manager', SK], ['icing', 'icing', SK], ['purchase', 'purchase_manager', SK]];
  for (const [who, role, outlet] of grants) await db.transaction(c => service.grant(c, owner, { userId: people[who].id, role, outletId: outlet.id, reason: 'Demo bakery role' }, rid()));

  // The menu: the same items as the till, with GST included in the price.
  const products = {};
  for (const p of menu) {
    const tracked = !['Beverages'].includes(p.category);
    products[p.name] = await db.transaction(c => service.product(c, owner, { name: p.name, rateCents: Math.round(p.price * 100), taxBps: 500, priceIncludesTax: true, unit: 'each',
      trackStock: tracked, category: p.category, hsn: p.category === 'Beverages' ? '2101' : '1905' }, rid()));
  }
  // Custom cakes are priced per kg; the final bill uses the weight on the scale.
  const cakeKg = [['Chocolate truffle cake (per kg)', 950], ['Red velvet cake (per kg)', 1100], ['Black forest cake (per kg)', 850], ['Pineapple cake (per kg)', 900]];
  for (const [name, price] of cakeKg) products[name] = await db.transaction(c => service.product(c, owner, { name, rateCents: price * 100, taxBps: 500, priceIncludesTax: true, unit: 'kg', trackStock: false, category: 'Celebration cakes', hsn: '1905' }, rid()));
  // Outlet menu examples: Jayanagar charges more for coffee and does not sell baguettes.
  await db.transaction(c => setOutletMenu(c, owner, { outletId: JN.id, productId: products['Cappuccino'].id, rateCents: 13000 }, rid()));
  await db.transaction(c => setOutletMenu(c, owner, { outletId: JN.id, productId: products['Garlic Baguette'].id, available: false }, rid()));

  // This morning's bake at the kitchen, sent to both shops. MG Road has received it; Jayanagar's is still on the way.
  for (const p of menu.filter(m => m.category !== 'Beverages')) {
    const made = between(30, 60), keep = p.category === 'Cookies' ? 7 : 2;
    const batch = await db.transaction(c => service.production(c, people.kitchen, { outletId: SK.id, productId: products[p.name].id, qtyMilli: made * 1000, madeOn: day(0), expiresOn: day(keep) }, rid()));
    for (const shop of [MG, JN]) {
      const sent = Math.floor(made / 3);
      const transfer = await db.transaction(c => service.dispatch(c, people.kitchen, { outletId: SK.id, toOutlet: shop.id, productId: products[p.name].id, batchId: batch.id, qtyMilli: sent * 1000 }, rid()));
      if (shop === MG) await db.transaction(c => service.receive(c, people.supervisor, transfer.id, { qtyMilli: sent * 1000 }, rid()));
    }
  }

  // Today's counter sales at MG Road: billed, then paid at the cashier.
  const shelf = menu.filter(m => m.category !== 'Beverages');
  for (let n = 0; n < 8; n++) {
    const lines = [...new Set(Array.from({ length: between(1, 3) }, () => pick(shelf).name))].map(name => ({ productId: products[name].id, qtyMilli: between(1, 2) * 1000 }));
    if (n % 3 === 0) lines.push({ productId: products[pick(['Cappuccino', 'Cold Coffee'])].id, qtyMilli: 1000 });
    const { order: o } = await db.transaction(c => service.quote(c, people.biller, { outletId: MG.id, kind: 'sale', lines, customerLabel: 'Walk-in' }, rid()));
    const invoice = await db.transaction(c => service.issue(c, people.biller, o.id, { version: o.version }, rid()));
    await db.transaction(c => service.collect(c, people.cashier, o.id, { methods: [{ method: pick(['cash', 'upi', 'upi', 'card']), amountCents: Number(invoice.total_cents) }] }, rid()));
  }
  // Custom cakes with the advance paid, so the decorator's queue has work for today and tomorrow.
  const cakeOrders = [['Ananya', 'Chocolate truffle cake (per kg)', 1500, 0, 'Happy Birthday Ananya', 'Round, two tiers', '5 pm'], ['Rohan', 'Red velvet cake (per kg)', 1000, 0, 'Congratulations Rohan', 'Heart shape', '7 pm'],
    ['Divya', 'Black forest cake (per kg)', 2000, 1, 'Happy Anniversary', 'Square, cherries on top', '11 am'], ['Joseph', 'Pineapple cake (per kg)', 1000, 1, 'Get well soon', 'Round', '4 pm']];
  for (const [who, cake, grams, offset, message, shape, time] of cakeOrders) {
    const total = Math.round(products[cake].rate_cents * grams / 1000), advance = Math.ceil(total / 2);
    const { order: o } = await db.transaction(c => service.quote(c, people.biller, { outletId: MG.id, kind: 'cake', lines: [{ productId: products[cake].id, qtyMilli: grams }], customerLabel: who, customerMobile: `98450000${10 + cakeOrders.findIndex(c => c[0] === who)}`,
      deliveryDate: day(offset), preparationDate: day(0), kitchenId: SK.id, agreedAdvanceCents: advance,
      details: { flavour: cake.replace(' (per kg)', ''), shape, cakeMessage: message, deliveryTime: time, instructions: 'Less sugar in the cream' } }, rid()));
    await db.transaction(c => service.collect(c, people.cashier, o.id, { methods: [{ method: 'upi', amountCents: advance }] }, rid()));
  }

  // Ingredients, suppliers and purchasing: one order received last week, one waiting for the owner's approval.
  const ingredient = async (name, unit) => db.transaction(c => service.product(c, owner, { name, rateCents: 0, taxBps: 0, unit, trackStock: true, isIngredient: true }, rid()));
  const flour = await ingredient('Maida (refined flour)', 'kg'), sugar = await ingredient('Sugar', 'kg'), butter = await ingredient('White butter', 'kg'),
    cream = await ingredient('Fresh cream', 'kg'), cocoa = await ingredient('Cocoa powder', 'kg'), eggs = await ingredient('Eggs', 'each');
  const mills = await db.transaction(c => purchasing.supplier(c, owner, { name: 'Annapurna Flour Mills (demo)', phone: '9000020001' }, rid()));
  const dairy = await db.transaction(c => purchasing.supplier(c, owner, { name: 'Coastal Dairy (demo)', phone: '9000020002' }, rid()));
  const po1 = await db.transaction(c => purchasing.createOrder(c, people.purchase, { outletId: SK.id, supplierId: mills.id, expectedOn: day(-6), note: 'Weekly dry stores',
    lines: [{ productId: flour.id, qtyMilli: 100000, rateCents: 4200, taxBps: 0 }, { productId: sugar.id, qtyMilli: 50000, rateCents: 4800, taxBps: 500 }, { productId: cocoa.id, qtyMilli: 5000, rateCents: 52000, taxBps: 1800 }] }, rid()));
  await db.transaction(c => purchasing.decideOrder(c, owner, po1.id, { action: 'approve' }, rid()));
  const lines1 = (await db.pool.query('SELECT id, qty_milli, rate_cents FROM purchase_order_lines WHERE po_id = $1 ORDER BY id', [po1.id])).rows;
  await db.transaction(c => purchasing.receiveGoods(c, people.purchase, po1.id, { supplierInvoice: 'AFM-2041', supplierInvoiceDate: day(-6),
    lines: lines1.map(l => ({ poLineId: l.id, qtyMilli: Number(l.qty_milli), rateCents: Number(l.rate_cents), expiresOn: day(90) })) }, rid()));
  await db.transaction(c => purchasing.createOrder(c, people.purchase, { outletId: SK.id, supplierId: dairy.id, expectedOn: day(1), note: 'Weekend cake orders need extra cream',
    lines: [{ productId: butter.id, qtyMilli: 20000, rateCents: 52000, taxBps: 1200 }, { productId: cream.id, qtyMilli: 15000, rateCents: 28000, taxBps: 500 }, { productId: eggs.id, qtyMilli: 360000, rateCents: 700, taxBps: 0 }] }, rid()));
} finally { await db.close(); }
legacy.close();

const card = `BakeWise POS demo: Sunrise Bakes (a made-up bakery)
Rebuilt ${new Date().toLocaleString('en-IN')}. Run "npm run demo:reset" or "Reset demo.cmd" before each demo.
These logins exist only in the demo copy. Never use them anywhere real.

Counter till (PIN pad)        http://localhost:${DEMO.tillPort}
  Owner (admin)               PIN 1234
  Meera (manager)             PIN 2222
  Ravi (biller)               PIN 1111
  Sam (biller, wholesale)     PIN 3333
  Arjun (time clock only)     PIN 4444

Owner dashboard and workflows  http://localhost:${DEMO.dashPort}/dashboard
  Password for every login below: ${DEMO.password}
  owner        HO owner: dashboard, menu, approvals, staff access
  biller       New sales and cake orders (MG Road, Jayanagar)
  cashier      Collects payments (MG Road, Jayanagar)
  supervisor   Receives kitchen stock at the shops
  finance      Refunds, day-end and supplier payments
  kitchen      Production and dispatch (Sunrise Kitchen)
  icing        Cake decorating queue (Sunrise Kitchen)
  purchase     Purchasing: raises orders, receives goods

What is waiting in the demo:
  - 13 days of sales history at MG Road and Jayanagar
  - Today: not started yet, so the demo begins with Start of Day
  - Cake orders due today and tomorrow, with advances taken
  - This morning's bake dispatched from the kitchen; Jayanagar has not received it yet
  - A purchase order from Coastal Dairy waiting for the owner's approval
`;
writeFileSync(folder + 'DEMO-LOGINS.txt', card);
console.log(`Sunrise Bakes demo is ready.\n  Database: ${dbFile}\n  Workflow schema: ${schema}\n  Logins: ${folder}DEMO-LOGINS.txt`);
if (!existsSync(dbFile)) process.exitCode = 1;
