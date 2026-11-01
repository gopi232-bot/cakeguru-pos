// npm run demo:reset — builds (or rebuilds) "Sunrise Bakes", a made-up bakery for showing BakeWise POS to prospects.
// It only ever writes data/demo/ and its own PostgreSQL schema; Cake Guru's shop data is never opened.
// Every run starts from scratch, so dates follow today and each prospect sees the same tidy bakery.
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const folder = fileURLToPath(new URL('../data/demo/', import.meta.url));
const dbFile = folder + 'bakewise-demo.sqlite';
const schema = process.env.DEMO_SCHEMA || 'bakewise_demo';
if (!/^[a-z_][a-z0-9_]*$/.test(schema) || schema === 'cg_next') throw new Error(`Refusing schema "${schema}": the demo needs its own schema`);
const DEMO = { dbFile, schema, tillPort: 3300, dashPort: 3310, password: 'Sunrise-Demo-2026' };

mkdirSync(folder, { recursive: true });
try {
  for (const f of [dbFile, dbFile + '-wal', dbFile + '-shm']) rmSync(f, { force: true });
  rmSync(folder + 'uploads', { recursive: true, force: true });
  rmSync(folder + 'backups', { recursive: true, force: true });
} catch (e) {
  if (!['EBUSY', 'EPERM'].includes(e.code)) throw e;
  console.error('The demo is still running and has its database open. Stop it first (Ctrl+C in its window), or use "Reset demo.cmd", which stops it for you.');
  process.exit(1);
}
process.env.DB_PATH = dbFile;
process.env.CG_SCHEMA = schema;

// A brand-new database seeds the sample menu, staff PINs, customers and wholesale accounts.
const { db: legacy } = await import('../server/db.js');
const { createDatabase } = await import('../server/next/database.js');
const { createService } = await import('../server/next/service.js');
const { passwordHash } = await import('../server/next/security.js');
const { setOutletMenu } = await import('../server/next/catalogue.js');
const { saveKitchenSection } = await import('../server/next/counter.js');
const { saveCakeItem, saveCakeDesign, saveMedia } = await import('../server/next/cakes.js');
const purchasing = await import('../server/next/purchasing.js');
const { cakePng } = await import('./demo-cake-art.mjs');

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

// Live kitchen: made-to-order ice cream and pizza. Each has its own counter, so one bill prints one KOT per counter.
const LIVE = ['Ice cream', 'Pizza'];
const liveItems = [[501, 'Vanilla scoop', 'Ice cream', 80], [502, 'Belgian chocolate scoop', 'Ice cream', 110], [503, 'Mango sundae', 'Ice cream', 160], [504, 'Brownie with ice cream', 'Ice cream', 180],
  [601, 'Margherita pizza', 'Pizza', 249], [602, 'Paneer tikka pizza', 'Pizza', 299], [603, 'Veg supreme pizza', 'Pizza', 329], [604, 'Cheese garlic bread', 'Pizza', 149]];
for (const [code, name, category, price] of liveItems)
  legacy.prepare("INSERT INTO products (code, name, category, price, track_stock, stock, online_enabled, gst_rate, hsn) VALUES (?, ?, ?, ?, 0, 0, 0, 5, ?)").run(code, name, category, price, category === 'Pizza' ? '1905' : '2105');
legacy.prepare("INSERT INTO kitchen_counters (name, categories, sort) VALUES ('Ice cream counter', ?, 1), ('Pizza oven', ?, 2)").run(JSON.stringify(['Ice cream']), JSON.stringify(['Pizza']));
set('kot_auto_print', '1');

// Custom cake form: flavours priced per kg (eggless costs more), add-ons and a design album to pick from.
const flavours = [['Vanilla', 650], ['Pineapple', 700], ['Butterscotch', 750], ['Black Forest', 750], ['White Forest', 800], ['Chocolate Truffle', 900],
  ['Red Velvet', 1000], ['Fresh Fruit', 950], ['Mango Delight', 900], ['Rasmalai', 1100], ['Belgian Chocolate', 1200], ['Blueberry Cheesecake', 1400]];
const addFlavour = legacy.prepare('INSERT INTO cake_flavours (name, price, eggless_price, sort) VALUES (?, ?, ?, ?)');
flavours.forEach(([name, price], i) => addFlavour.run(name, price, price + 150, i));
const addons = [['Photo print on cake', 'fixed', 250, 'pcs'], ['Edible photo (full sheet)', 'fixed', 450, 'Full Sheet'], ['Fondant topper', 'fixed', 350, 'pcs'],
  ['Fondant covering', 'per_unit', 400, 'kg'], ['Golden fondant finish', 'per_unit', 900, 'kg'], ['Fresh flowers', 'fixed', 300, 'pcs'], ['Chocolate drip and Ferrero', 'fixed', 400, 'pcs'],
  ['Number candle', 'fixed', 40, 'pcs'], ['Sparkle candles (set of 6)', 'fixed', 90, 'pcs'], ['Cake topper (Happy Birthday)', 'fixed', 120, 'pcs'], ['Toy figurine', 'fixed', 250, 'pcs'],
  ['Extra tier stand', 'fixed', 300, 'Nos'], ['Custom design (priced on order)', 'dynamic', 0, 'Nos']];
const addAddon = legacy.prepare('INSERT INTO cake_addons (name, charge, price, unit, gst_rate, sort) VALUES (?, ?, ?, ?, 5, ?)');
addons.forEach(([name, charge, price, unit], i) => addAddon.run(name, charge, price, unit, i));
const album = [['Birthday', 'Classic candles', { accent: '#e85d75', topper: 'candles' }], ['Birthday', 'Chocolate drip', { sponge: '#7b4a2e', icing: '#5a3220', accent: '#f2c14e', topper: 'candles' }],
  ['Birthday', 'Star topper', { bg: '#eef4ff', accent: '#3d6fd8', topper: 'star' }], ['Kids', 'Rainbow two-tier', { bg: '#fff7e0', icing: '#ffd6e7', accent: '#7c4dff', tiers: 2, topper: 'star' }],
  ['Kids', 'Pink princess', { bg: '#fff0f5', sponge: '#ffc2d6', icing: '#ffe3ee', accent: '#d63384', tiers: 2, topper: 'flowers' }], ['Kids', 'Photo cake', { bg: '#eefaf3', accent: '#2f9e6b', topper: 'photo', dots: false }],
  ['Anniversary', 'Red velvet heart', { sponge: '#a4161a', icing: '#fff5f5', accent: '#c9184a', topper: 'heart' }], ['Anniversary', 'Floral white', { bg: '#f6f6f0', accent: '#e07a9a', topper: 'flowers' }],
  ['Wedding', 'Three-tier classic', { bg: '#f8f5ee', icing: '#fffdf8', accent: '#c9a227', tiers: 3, topper: 'rings', dots: true }], ['Wedding', 'Rose cascade', { bg: '#fbf2f0', icing: '#ffffff', accent: '#b5485d', tiers: 3, topper: 'flowers' }],
  ['Festive', 'Mango celebration', { bg: '#fff8e1', sponge: '#ffcf56', icing: '#fff3c4', accent: '#f08c00', topper: 'flowers' }], ['Festive', 'Black forest', { sponge: '#4a2c1d', icing: '#ffffff', accent: '#b0002a', topper: 'candles' }]];
mkdirSync(folder + 'uploads', { recursive: true });
const addDesign = legacy.prepare('INSERT INTO cake_album (category, name, photo) VALUES (?, ?, ?)');
album.forEach(([category, name, look], i) => { const file = `demo-cake-${i + 1}.png`; writeFileSync(folder + 'uploads/' + file, cakePng(look)); addDesign.run(category, name, '/uploads/' + file); });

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

// Cake orders waiting for today and tomorrow, taken yesterday with an advance, so Today and Production have work on them.
// They are taken while yesterday is still open; otherwise Start of Day asks to confirm them as late payments.
const upcoming = [[0, '11:00-12:00', 1], [0, '16:00-17:00', 1], [0, '18:00-19:00', jnId], [0, '19:00-20:00', 1], [1, '10:00-11:00', 1], [1, '17:00-18:00', jnId], [2, '12:00-13:00', 1]];
// Each is a custom cake as the cake form makes it: flavour by weight at the per-kg rate, a design from the album, an add-on, 5% GST.
// Today's first MG Road cake is already back from the kitchen, so Final weight & add-ons can be shown at pickup.
const cakeItem = legacy.prepare('INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total, details, tax_rate, tax_amount) VALUES (?, NULL, ?, ?, ?, ?, ?, 5, ?)');
let readyShown = false;
function takeUpcoming(shop) {
  const flavourRows = legacy.prepare('SELECT id, name, price, eggless_price FROM cake_flavours ORDER BY sort').all();
  const designs = legacy.prepare('SELECT id, category, name, photo FROM cake_album').all();
  const topperAddon = legacy.prepare("SELECT * FROM cake_addons WHERE name LIKE 'Cake topper%'").get();
  for (const [offset, window] of upcoming.filter(u => u[2] === shop)) {
    const c = pick(customers), base = pick(flavourRows), qty = pick([1, 1, 1.5, 2, 0.5]), design = pick(designs), first = c.name.split(' ')[0];
    const eggless = pick([false, false, true]), f = { ...base, name: eggless ? `${base.name} · Eggless` : base.name, price: eggless ? base.eggless_price : base.price };
    const amount = Math.round(qty * f.price), topper = topperAddon.price, subtotal = amount + topper, tax = Math.round(subtotal * 5) / 100, total = Math.round((subtotal + tax) * 100) / 100;
    const advance = Math.round(total * 0.5), ready = !readyShown && shop === 1 && offset === 0;
    if (ready) readyShown = true;
    const id = Number(order.run('order', ready ? 'ready' : 'open', c.id, day(offset), window.slice(0, 5), subtotal, total, advance, null, staffByShop[shop][0], `${day(-1)} 15:00:00`,
      ready ? `${day(0)} 09:30:00` : null, null, shop, ready ? 'inprocess' : 'punched').lastInsertRowid);
    legacy.prepare('UPDATE orders SET tax = ?, order_taken_by = ?, kitchen_by = ? WHERE id = ?').run(tax, staffByShop[shop][0], `${day(offset)} ${window.slice(0, 5)}`, id);
    if (ready) legacy.prepare("UPDATE orders SET chef = 'Arjun', chef_at = ? WHERE id = ?").run(`${day(0)} 07:00:00`, id);
    const details = { kind: 'cake', version: 3, flavours: [{ id: f.id, name: f.name, eggless, qty, uom: 'kg', price: f.price, amount }], weight: qty, cake_type: eggless ? 'Eggless' : 'Regular',
      message: `Happy Birthday ${first}`, photos: [], album: [design], voice_notes: [], guest_note: '', chef_note: '' };
    cakeItem.run(id, `Custom cake · ${f.name}`, 1, amount, amount, JSON.stringify(details), Math.round(amount * 5) / 100);
    cakeItem.run(id, topperAddon.name, 1, topper, topper, JSON.stringify({ kind: 'cake_addon', addon_id: topperAddon.id, charge: topperAddon.charge, unit: topperAddon.unit, gst_rate: 5 }), Math.round(topper * 5) / 100);
    pay.run(id, advance, 'upi', staffByShop[shop][0], `${day(-1)} 15:00:00`);
  }
}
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
    if (offset === -1) takeUpcoming(shop);
    legacy.prepare("UPDATE business_days SET status = 'closed', prepared_by = ?, prepared_at = ?, closed_by = ?, closed_at = ? WHERE id = ?")
      .run(biller, `${date} 21:30:00`, manager, `${date} 22:00:00`, dayId);
  }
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
    biller: await person('biller', 'Ravi (biller)'), biller2: await person('biller2', 'Sam (biller, Jayanagar)'), cashier: await person('cashier', 'Lakshmi (cashier)'), supervisor: await person('supervisor', 'Meera (shop supervisor)'),
    finance: await person('finance', 'Suresh (finance)'), kitchen: await person('kitchen', 'Chef Arun (production)'), icing: await person('icing', 'Nisha (cake decorator)'),
    purchase: await person('purchase', 'Vikram (purchase)'),
  };
  const { outlets } = await db.transaction(c => service.setup(c, owner, { name: 'Sunrise Bakes', outlets: [
    { code: 'SK', name: 'Sunrise Kitchen', kind: 'kitchen' }, { code: 'MG', name: 'MG Road shop', kind: 'shop' }, { code: 'JN', name: 'Jayanagar shop', kind: 'shop' }] }, rid()));
  const [SK, MG, JN] = outlets;
  for (const shop of [MG, JN]) await db.transaction(c => service.supplier(c, owner, shop.id, { kitchenId: SK.id }, rid()));
  const grants = [['biller', 'biller', MG], ['biller', 'biller', JN], ['biller2', 'biller', JN], ['cashier', 'cashier', MG], ['cashier', 'cashier', JN], ['supervisor', 'supervisor', MG], ['supervisor', 'supervisor', JN],
    ['finance', 'finance', MG], ['finance', 'finance', JN], ['finance', 'finance', SK], ['kitchen', 'production', SK], ['kitchen', 'production_manager', SK], ['icing', 'icing', SK], ['purchase', 'purchase_manager', SK]];
  for (const [who, role, outlet] of grants) await db.transaction(c => service.grant(c, owner, { userId: people[who].id, role, outletId: outlet.id, reason: 'Demo bakery role' }, rid()));

  // The menu: the same items as the till, with GST included in the price.
  const products = {};
  for (const p of menu) {
    const tracked = !['Beverages', ...LIVE].includes(p.category);
    products[p.name] = await db.transaction(c => service.product(c, owner, { name: p.name, rateCents: Math.round(p.price * 100), taxBps: 500, priceIncludesTax: true, unit: 'each',
      trackStock: tracked, category: p.category, hsn: p.category === 'Beverages' ? '2101' : p.category === 'Ice cream' ? '2105' : '1905' }, rid()));
  }
  // Custom cake price list (the same as the till's): flavours per kg each with an eggless rate, add-ons, and the design album.
  const cakeFlavours = {}, cakeAddons = {}, cakeDesigns = {};
  for (const [name, price] of flavours) cakeFlavours[name] = await db.transaction(c => saveCakeItem(c, owner, { role: 'flavour', name, rateCents: price * 100, egglessRateCents: (price + 150) * 100, taxBps: 500, priceIncludesTax: true }, rid()));
  for (const [name, charge, price] of addons) cakeAddons[name] = await db.transaction(c => saveCakeItem(c, owner, { role: 'addon', name, charge: { per_unit: 'per_kg', dynamic: 'at_order' }[charge] || 'fixed', rateCents: price * 100, taxBps: 500, priceIncludesTax: true }, rid()));
  for (const [category, name, look] of album) {
    const picture = await db.transaction(c => saveMedia(c, owner, 'design', null, cakePng(look)));
    cakeDesigns[name] = await db.transaction(c => saveCakeDesign(c, owner, { name, category, mediaId: picture.id }, rid()));
  }
  // Outlet menu examples: Jayanagar charges more for coffee and does not sell baguettes.
  await db.transaction(c => setOutletMenu(c, owner, { outletId: JN.id, productId: products['Cappuccino'].id, rateCents: 13000 }, rid()));
  await db.transaction(c => setOutletMenu(c, owner, { outletId: JN.id, productId: products['Garlic Baguette'].id, available: false }, rid()));

  // Live kitchen sections: a bill with ice cream or pizza prints a KOT for each section.
  await db.transaction(c => saveKitchenSection(c, owner, { name: 'Ice cream counter', categories: ['Ice cream'] }, rid()));
  await db.transaction(c => saveKitchenSection(c, owner, { name: 'Pizza oven', categories: ['Pizza'] }, rid()));

  // This morning's bake at the kitchen, sent to both shops. MG Road has received it; Jayanagar's is still on the way.
  for (const p of menu.filter(m => !['Beverages', ...LIVE].includes(m.category))) {
    const made = between(30, 60), keep = p.category === 'Cookies' ? 7 : 2;
    const batch = await db.transaction(c => service.production(c, people.kitchen, { outletId: SK.id, productId: products[p.name].id, qtyMilli: made * 1000, madeOn: day(0), expiresOn: day(keep) }, rid()));
    for (const shop of [MG, JN]) {
      const sent = Math.floor(made / 3);
      const transfer = await db.transaction(c => service.dispatch(c, people.kitchen, { outletId: SK.id, toOutlet: shop.id, productId: products[p.name].id, batchId: batch.id, qtyMilli: sent * 1000 }, rid()));
      if (shop === MG) await db.transaction(c => service.receive(c, people.supervisor, transfer.id, { qtyMilli: sent * 1000 }, rid()));
    }
  }

  // Today's counter sales at MG Road: billed, then paid at the cashier.
  const shelf = menu.filter(m => !['Beverages', ...LIVE].includes(m.category));
  for (let n = 0; n < 8; n++) {
    const lines = [...new Set(Array.from({ length: between(1, 3) }, () => pick(shelf).name))].map(name => ({ productId: products[name].id, qtyMilli: between(1, 2) * 1000 }));
    if (n % 3 === 0) lines.push({ productId: products[pick(['Cappuccino', 'Cold Coffee'])].id, qtyMilli: 1000 });
    const { order: o } = await db.transaction(c => service.quote(c, people.biller, { outletId: MG.id, kind: 'sale', lines, customerLabel: 'Walk-in' }, rid()));
    const invoice = await db.transaction(c => service.issue(c, people.biller, o.id, { version: o.version }, rid()));
    await db.transaction(c => service.collect(c, people.cashier, o.id, { methods: [{ method: pick(['cash', 'upi', 'upi', 'card']), amountCents: Number(invoice.total_cents) }] }, rid()));
  }
  // Custom cakes with the advance paid, so the decorator's queue has work for today and tomorrow.
  const cakeOrders = [['Ananya', 'Chocolate Truffle', false, 1500, 0, 'Happy Birthday Ananya', 'Round, two tiers', '17:00', 'Chocolate drip', ['Number candle']],
    ['Rohan', 'Red Velvet', true, 1000, 0, 'Congratulations Rohan', 'Heart shape', '19:00', 'Red velvet heart', ['Fondant covering']],
    ['Divya', 'Black Forest', false, 2000, 1, 'Happy Anniversary', 'Square, cherries on top', '11:00', 'Floral white', ['Fresh flowers']], ['Joseph', 'Pineapple', true, 1000, 1, 'Get well soon', 'Round', '16:00', 'Classic candles', []]];
  for (const [who, flavour, eggless, grams, offset, message, shape, time, design, extras] of cakeOrders) {
    const f = cakeFlavours[flavour], rate = eggless ? f.eggless_rate_cents : f.rate_cents;
    const total = Math.round(rate * grams / 1000) + extras.reduce((n, a) => n + Math.round(cakeAddons[a].rate_cents * (cakeAddons[a].addon_charge === 'per_kg' ? grams / 1000 : 1)), 0), advance = Math.ceil(total / 2);
    const lines = [{ productId: f.id, qtyMilli: grams, eggless }, ...extras.map(a => ({ productId: cakeAddons[a].id, qtyMilli: 1000 }))];
    const { order: o } = await db.transaction(c => service.quote(c, people.biller, { outletId: MG.id, kind: 'cake', lines, customerLabel: who, customerMobile: `98450000${10 + cakeOrders.findIndex(c => c[0] === who)}`,
      deliveryDate: day(offset), kitchenId: SK.id, agreedAdvanceCents: advance,
      details: { shape, cakeMessage: message, deliveryTime: time, designId: cakeDesigns[design].id, instructions: 'Less sugar in the cream' } }, rid()));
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

// The login card: a text file and a printable page with the same content.
const tills = [['Owner', 'Owner (admin)', '1234', 'Everything, including settings and reports'], ['Meera', 'Manager', '2222', 'Billing, day start/close, reports'],
  ['Ravi', 'Biller', '1111', 'Bills and cake orders, sends them to the cashier; KOTs'], ['Kavya', 'Cashier', '5555', 'Collects bills and cake advances (home screen), drawer, Start/End of Day'], ['Sam', 'Biller (wholesale)', '3333', 'Billing and wholesale orders'], ['Arjun', 'Time clock only', '4444', 'Clocks in and out; cannot bill'],
  ['Nisha', 'Cake decorator', '6666', 'Cake kitchen: the cakes ordered on the till, picks and marks them prepared']];
const logins = [['owner', 'Owner', 'Dashboard, menu and outlet prices, approvals, staff access'], ['biller', 'Biller · MG Road and Jayanagar', 'New sale, Hold bill, cake orders, cake pickup'],
  ['biller2', 'Biller · Jayanagar only', 'Same as biller, one shop only'], ['cashier', 'Cashier · both shops', 'Collects payments, advance receipts, X/Z reports, day close'],
  ['supervisor', 'Shop supervisor · both shops', 'Receives kitchen stock, wastage, day-end stock count'], ['finance', 'Finance', 'Refunds, approves day close, supplier payments'],
  ['kitchen', 'Production · Sunrise Kitchen', 'Production and dispatch to shops'], ['icing', 'Cake decorator · Sunrise Kitchen', 'Old workflow cake queue (till cakes are on the till: Nisha 6666)'],
  ['purchase', 'Purchase manager · Sunrise Kitchen', 'Raises purchase orders, receives goods']];
const live = liveItems.map(([code, name, category, price]) => [code, name, category, price]);
const card = `BakeWise POS demo: Sunrise Bakes (a made-up bakery)
Rebuilt ${new Date().toLocaleString('en-IN')}. Run "npm run demo:reset" or "Reset demo.cmd" before each demo.
These logins exist only in the demo copy. Never use them anywhere real.

COUNTER TILL (PIN pad)         http://localhost:${DEMO.tillPort}
${tills.map(([n, r, pin, what]) => `  ${(n + ' (' + r + ')').padEnd(28)} PIN ${pin}   ${what}`).join('\n')}

OWNER DASHBOARD AND WORKFLOWS  http://localhost:${DEMO.dashPort}/dashboard
  Password for every login below: ${DEMO.password}
${logins.map(([l, r, what]) => `  ${l.padEnd(11)} ${r.padEnd(36)} ${what}`).join('\n')}
  Billers, cashiers and supervisors: pick "MG Road shop" at the top; the demo's cake orders and sales are there.

LIVE KITCHEN (separate KOTs)   On the counter till: Ravi sends the bill, Kavya collects it
  Ice cream counter makes the Ice cream items; Pizza oven makes the Pizza items.
  Bill one ice cream, one pizza and a pastry together: the bill prints, then one KOT for each counter.
${live.map(([code, name, category, price]) => `  ${String(code).padEnd(5)} ${name.padEnd(26)} ${category.padEnd(10)} Rs ${price}`).join('\n')}

What is waiting in the demo:
  - 13 days of sales history at MG Road and Jayanagar
  - Till: today is not started yet, so the demo begins with Start of Day (Kavya or Meera)
  - Custom cake (Cake order on the counter till; Kavya collects the advance, then it goes to the Cake kitchen): ${flavours.length} flavours each with an eggless rate, ${addons.length} add-ons, ${album.length} album designs
  - Cake orders due today and tomorrow, with advances taken (find Ananya's by mobile 9845000010)
  - This morning's bake dispatched from the kitchen; Jayanagar has not received it yet
  - A purchase order from Coastal Dairy waiting for the owner's approval
`;
const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const rows = (list, cols) => list.map(r => `<tr>${cols.map(i => `<td>${esc(r[i])}</td>`).join('')}</tr>`).join('');
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Demo logins</title>
<style>body{font:15px/1.45 system-ui,sans-serif;margin:24px;color:#1d2a26;background:#fff}h1{margin:0 0 4px;font-size:22px}h2{margin:22px 0 6px;font-size:17px;color:#0b5a4a}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #dde3e0;padding:6px 8px;text-align:left;vertical-align:top}th{font-size:13px;color:#57655f}
.pw{font:600 18px ui-monospace,monospace;background:#fff6dc;padding:4px 10px;border-radius:6px}.note{color:#57655f;font-size:13px}code{font:600 15px ui-monospace,monospace}
@media print{body{margin:10mm}h2{break-after:avoid}}</style></head><body>
<h1>Sunrise Bakes · BakeWise POS demo logins</h1><p class="note">A made-up bakery. These logins exist only in the demo copy. Rebuilt ${esc(new Date().toLocaleString('en-IN'))}. Reset before each demo with "Reset demo.cmd".</p>
<h2>Counter till · PIN pad · <code>http://localhost:${DEMO.tillPort}</code></h2>
<table><tr><th>Who</th><th>Role</th><th>PIN</th><th>Can do</th></tr>${tills.map(([n, r, pin, what]) => `<tr><td>${esc(n)}</td><td>${esc(r)}</td><td><code>${pin}</code></td><td>${esc(what)}</td></tr>`).join('')}</table>
<h2>Owner dashboard and workflows · <code>http://localhost:${DEMO.dashPort}/dashboard</code></h2>
<p>Password for every login below: <span class="pw">${esc(DEMO.password)}</span></p>
<table><tr><th>Login</th><th>Role</th><th>Shows</th></tr>${logins.map(([l, r, what]) => `<tr><td><code>${esc(l)}</code></td><td>${esc(r)}</td><td>${esc(what)}</td></tr>`).join('')}</table>
<p class="note">Billers, cashiers and supervisors: choose "MG Road shop" at the top. The demo's cake orders and sales are there.</p>
<h2>Live kitchen · separate KOTs</h2>
<p>On the counter till, Ravi (1111) bills one ice cream, one pizza and a pastry together. The bill prints, then one KOT for the <b>Ice cream counter</b> and one for the <b>Pizza oven</b>, each with only its own items. Type the code to add an item. Ravi's bill goes to Kavya (5555), who collects it from <b>Today → Waiting at the cashier</b>.</p>
<table><tr><th>Code</th><th>Item</th><th>Section</th><th>Price</th></tr>${rows(live.map(([c, n, cat, p]) => [c, n, cat, '₹' + p]), [0, 1, 2, 3])}</table>
<h2>Ready to show</h2><ul><li>13 days of sales history at both shops; the till starts with Start of Day (Kavya or Meera).</li><li>Custom cake (Cake order on the counter till; Kavya collects the advance, then it goes to the Cake kitchen): ${flavours.length} flavours each with an eggless rate, ${addons.length} add-ons and ${album.length} designs in the album.</li><li>Cake orders due today and tomorrow with advances taken. Find Ananya's by mobile <code>9845000010</code>.</li>
<li>Morning bake dispatched from the kitchen; Jayanagar has not received it yet.</li><li>A Coastal Dairy purchase order waiting for the owner's approval.</li></ul></body></html>`;
writeFileSync(folder + 'DEMO-LOGINS.html', page);
writeFileSync(folder + 'DEMO-LOGINS.txt', card);
// A PDF of the same page, printed by Edge or Chrome in headless mode. An old PDF is removed first so it never shows stale logins.
const pdf = folder + 'DEMO-LOGINS.pdf';
rmSync(pdf, { force: true });
const browser = [process.env.DEMO_PDF_BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(b => b && existsSync(b));
if (browser) spawnSync(browser, ['--headless', '--disable-gpu', '--no-pdf-header-footer', `--print-to-pdf=${pdf}`, pathToFileURL(folder + 'DEMO-LOGINS.html').href], { stdio: 'ignore', timeout: 60000 });
console.log(`Sunrise Bakes demo is ready.\n  Database: ${dbFile}\n  Workflow schema: ${schema}\n  Logins: ${folder}DEMO-LOGINS.txt (printable: DEMO-LOGINS.html${existsSync(pdf) ? ', DEMO-LOGINS.pdf' : '; no PDF, Edge or Chrome not found'})`);
if (!existsSync(dbFile)) process.exitCode = 1;
