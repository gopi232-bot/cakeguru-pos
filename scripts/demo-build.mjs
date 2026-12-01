// npm run demo:reset — builds (or rebuilds) "Sunrise Bakes", a made-up bakery for showing BakeWise POS to prospects.
// It only ever writes data/demo/; Cake Guru's shop data is never opened.
// Every run starts from scratch, so dates follow today and each prospect sees the same tidy bakery.
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';

const folder = fileURLToPath(new URL('../data/demo/', import.meta.url));
const dbFile = folder + 'bakewise-demo.sqlite';
const DEMO = { dbFile, port: 3300, password: 'Sunrise-Demo-2026' };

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

// The sample menu, staff PINs, customers and wholesale accounts. A real installation starts blank (R122).
const { db, setPassword, pinKey } = await import('../server/db.js');
const { loadSampleBakery } = await import('./sample-bakery.mjs');
loadSampleBakery();
const { cakePng } = await import('./demo-cake-art.mjs');

// Repeatable "random" numbers, so every rebuild tells the same story.
let seed = 20261101;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = list => list[Math.floor(rand() * list.length)];
const between = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
const pad = n => String(n).padStart(2, '0');
const day = offset => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const set = (key, value) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);

set('bakery_name', 'Sunrise Bakes');
set('legal_name', 'Sunrise Bakes (demo)');
set('address', '12 Demo Street, MG Road, Bengaluru');
set('phone', '90000 00000');
set('receipt_footer', 'Demo bill: not a real sale. Thank you for visiting Sunrise Bakes!');
db.prepare("UPDATE outlets SET name = 'MG Road shop', code = 'MG' WHERE id = 1").run();
const kitchenId = Number(db.prepare("INSERT INTO outlets (name, code, kind, sort) VALUES ('Sunrise Kitchen', 'SK', 'kitchen', 2)").run().lastInsertRowid);
const jnId = Number(db.prepare("INSERT INTO outlets (name, code, kind, sort) VALUES ('Jayanagar shop', 'JN', 'shop', 1)").run().lastInsertRowid);
db.prepare('UPDATE outlets SET supplied_by = ? WHERE kind = ?').run(kitchenId, 'shop');
const shops = [1, jnId];

// Live kitchen: made-to-order ice cream and pizza. Each has its own counter, so one bill prints one KOT per counter.
const liveItems = [[501, 'Vanilla scoop', 'Ice cream', 80], [502, 'Belgian chocolate scoop', 'Ice cream', 110], [503, 'Mango sundae', 'Ice cream', 160], [504, 'Brownie with ice cream', 'Ice cream', 180],
  [601, 'Margherita pizza', 'Pizza', 199], [602, 'Paneer tikka pizza', 'Pizza', 299], [603, 'Veg supreme pizza', 'Pizza', 329], [604, 'Cheese garlic bread', 'Pizza', 149]];
for (const [code, name, category, price] of liveItems)
  db.prepare("INSERT INTO products (code, name, category, price, track_stock, stock, online_enabled, gst_rate, hsn) VALUES (?, ?, ?, ?, 0, 0, 0, 5, ?)").run(code, name, category, price, category === 'Pizza' ? '1905' : '2105');
// One pizza shows the sizes and add-ons pop-up on the till (R78).
const margherita = db.prepare('SELECT id FROM products WHERE code = 601').get().id;
db.prepare("UPDATE products SET kind = 'sized', food_type = 'Veg' WHERE id = ?").run(margherita);
[['Small', 199], ['Medium', 249], ['Large', 349]].forEach(([name, price], i) => db.prepare('INSERT INTO product_variations (product_id, name, price, sort) VALUES (?, ?, ?, ?)').run(margherita, name, price, i));
[['Extra cheese', 50], ['Olives', 30]].forEach(([name, price], i) => db.prepare('INSERT INTO product_addons (product_id, name, price, sort) VALUES (?, ?, ?, ?)').run(margherita, name, price, i));
db.prepare("INSERT INTO kitchen_counters (name, categories, sort) VALUES ('Ice cream counter', ?, 1), ('Pizza oven', ?, 2)").run(JSON.stringify(['Ice cream']), JSON.stringify(['Pizza']));
set('kot_auto_print', '1');
set('feature_timeclock', '0');   // R81

// Custom cake form: flavours priced per kg (eggless costs more), add-ons and a design album to pick from.
const flavours = [['Vanilla', 650], ['Pineapple', 700], ['Butterscotch', 750], ['Black Forest', 750], ['White Forest', 800], ['Chocolate Truffle', 900],
  ['Red Velvet', 1000], ['Fresh Fruit', 950], ['Mango Delight', 900], ['Rasmalai', 1100], ['Belgian Chocolate', 1200], ['Blueberry Cheesecake', 1400]];
const addFlavour = db.prepare('INSERT INTO cake_flavours (name, price, eggless_price, sort) VALUES (?, ?, ?, ?)');
flavours.forEach(([name, price], i) => addFlavour.run(name, price, price + 150, i));
const addons = [['Photo print on cake', 'fixed', 250, 'pcs'], ['Edible photo (full sheet)', 'fixed', 450, 'Full Sheet'], ['Fondant topper', 'fixed', 350, 'pcs'],
  ['Fondant covering', 'per_unit', 400, 'kg'], ['Golden fondant finish', 'per_unit', 900, 'kg'], ['Fresh flowers', 'fixed', 300, 'pcs'], ['Chocolate drip and Ferrero', 'fixed', 400, 'pcs'],
  ['Number candle', 'fixed', 40, 'pcs'], ['Sparkle candles (set of 6)', 'fixed', 90, 'pcs'], ['Cake topper (Happy Birthday)', 'fixed', 120, 'pcs'], ['Toy figurine', 'fixed', 250, 'pcs'],
  ['Extra tier stand', 'fixed', 300, 'Nos'], ['Custom design (priced on order)', 'dynamic', 0, 'Nos']];
const addAddon = db.prepare('INSERT INTO cake_addons (name, charge, price, unit, gst_rate, sort) VALUES (?, ?, ?, ?, 5, ?)');
addons.forEach(([name, charge, price, unit], i) => addAddon.run(name, charge, price, unit, i));
const album = [['Birthday', 'Classic candles', { accent: '#e85d75', topper: 'candles' }], ['Birthday', 'Chocolate drip', { sponge: '#7b4a2e', icing: '#5a3220', accent: '#f2c14e', topper: 'candles' }],
  ['Birthday', 'Star topper', { bg: '#eef4ff', accent: '#3d6fd8', topper: 'star' }], ['Kids', 'Rainbow two-tier', { bg: '#fff7e0', icing: '#ffd6e7', accent: '#7c4dff', tiers: 2, topper: 'star' }],
  ['Kids', 'Pink princess', { bg: '#fff0f5', sponge: '#ffc2d6', icing: '#ffe3ee', accent: '#d63384', tiers: 2, topper: 'flowers' }], ['Kids', 'Photo cake', { bg: '#eefaf3', accent: '#2f9e6b', topper: 'photo', dots: false }],
  ['Anniversary', 'Red velvet heart', { sponge: '#a4161a', icing: '#fff5f5', accent: '#c9184a', topper: 'heart' }], ['Anniversary', 'Floral white', { bg: '#f6f6f0', accent: '#e07a9a', topper: 'flowers' }],
  ['Wedding', 'Three-tier classic', { bg: '#f8f5ee', icing: '#fffdf8', accent: '#c9a227', tiers: 3, topper: 'rings', dots: true }], ['Wedding', 'Rose cascade', { bg: '#fbf2f0', icing: '#ffffff', accent: '#b5485d', tiers: 3, topper: 'flowers' }],
  ['Festive', 'Mango celebration', { bg: '#fff8e1', sponge: '#ffcf56', icing: '#fff3c4', accent: '#f08c00', topper: 'flowers' }], ['Festive', 'Black forest', { sponge: '#4a2c1d', icing: '#ffffff', accent: '#b0002a', topper: 'candles' }]];
mkdirSync(folder + 'uploads', { recursive: true });
const addDesign = db.prepare('INSERT INTO cake_album (category, name, photo) VALUES (?, ?, ?)');
album.forEach(([category, name, look], i) => { const file = `demo-cake-${i + 1}.png`; writeFileSync(folder + 'uploads/' + file, cakePng(look)); addDesign.run(category, name, '/uploads/' + file); });

const extraCustomers = [['Ananya Rao', '9000010001'], ['Karthik Iyer', '9000010002'], ['Fatima Khan', '9000010003'], ['Rohan Mehta', '9000010004'],
  ['Divya Nair', '9000010005'], ['Arvind Kumar', '9000010006'], ['Sneha Pillai', '9000010007'], ['Joseph Thomas', '9000010008']];
for (const [name, phone] of extraCustomers) db.prepare('INSERT INTO customers (name, phone) VALUES (?, ?)').run(name, phone);
const customers = db.prepare("SELECT id, name, phone FROM customers WHERE name NOT LIKE '%Café%' AND name NOT LIKE '%Hotel%'").all();
const menu = db.prepare("SELECT id, name, category, price FROM products WHERE active = 1 AND price > 0 AND category NOT IN ('Bundles', 'Festive')").all();
const cakes = [['Chocolate truffle cake 1 kg', 950], ['Red velvet cake 1 kg', 1100], ['Black forest cake 1 kg', 850], ['Pineapple cake 500 g', 450], ['Photo cake 1.5 kg', 1650]];
const staffByShop = { 1: ['Ravi', 'Meera'], [jnId]: ['Sam', 'Meera'] };

const order = db.prepare(`INSERT INTO orders (type, status, customer_id, fulfillment, pickup_date, pickup_window, subtotal, total, paid, notes, taken_by, created_at, ready_at, fulfilled_at, outlet_id, stage)
  VALUES (?, ?, ?, 'pickup', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const item = db.prepare('INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total) VALUES (?, ?, ?, ?, ?, ?)');
const pay = db.prepare('INSERT INTO payments (order_id, amount, method, taken_by, created_at) VALUES (?, ?, ?, ?, ?)');
const methods = ['cash', 'cash', 'upi', 'upi', 'upi', 'card'];

// Cake orders waiting for today and tomorrow, taken yesterday with an advance, so Today and Production have work on them.
// They are taken while yesterday is still open; otherwise Start of Day asks to confirm them as late payments.
const upcoming = [[0, '11:00-12:00', 1], [0, '16:00-17:00', 1], [0, '18:00-19:00', jnId], [0, '19:00-20:00', 1], [1, '10:00-11:00', 1], [1, '17:00-18:00', jnId], [2, '12:00-13:00', 1]];
// Each is a custom cake as the cake form makes it: flavour by weight at the per-kg rate, a design from the album, an add-on, 5% GST.
// Today's first MG Road cake is already back from the kitchen, so Final weight & add-ons can be shown at pickup.
const cakeItem = db.prepare('INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total, details, tax_rate, tax_amount) VALUES (?, NULL, ?, ?, ?, ?, ?, 5, ?)');
let readyShown = false;
function takeUpcoming(shop) {
  const flavourRows = db.prepare('SELECT id, name, price, eggless_price FROM cake_flavours ORDER BY sort').all();
  const designs = db.prepare('SELECT id, category, name, photo FROM cake_album').all();
  const topperAddon = db.prepare("SELECT * FROM cake_addons WHERE name LIKE 'Cake topper%'").get();
  for (const [offset, window] of upcoming.filter(u => u[2] === shop)) {
    const c = pick(customers), base = pick(flavourRows), qty = pick([1, 1, 1.5, 2, 0.5]), design = pick(designs), first = c.name.split(' ')[0];
    const eggless = pick([false, false, true]), f = { ...base, name: eggless ? `${base.name} · Eggless` : base.name, price: eggless ? base.eggless_price : base.price };
    const amount = Math.round(qty * f.price), topper = topperAddon.price, subtotal = amount + topper, tax = Math.round(subtotal * 5) / 100, total = Math.round((subtotal + tax) * 100) / 100;
    const advance = Math.round(total * 0.5), ready = !readyShown && shop === 1 && offset === 0;
    if (ready) readyShown = true;
    const id = Number(order.run('order', ready ? 'ready' : 'open', c.id, day(offset), window.slice(0, 5), subtotal, total, advance, null, staffByShop[shop][0], `${day(-1)} 15:00:00`,
      ready ? `${day(0)} 09:30:00` : null, null, shop, ready ? 'inprocess' : 'punched').lastInsertRowid);
    db.prepare('UPDATE orders SET tax = ?, order_taken_by = ?, kitchen_by = ? WHERE id = ?').run(tax, staffByShop[shop][0], `${day(offset)} ${window.slice(0, 5)}`, id);
    if (ready) db.prepare("UPDATE orders SET chef = 'Arjun', chef_at = ? WHERE id = ?").run(`${day(0)} 07:00:00`, id);
    const details = { kind: 'cake', version: 3, flavours: [{ id: f.id, name: f.name, eggless, qty, uom: 'kg', price: f.price, amount }], weight: qty, cake_type: eggless ? 'Eggless' : 'Regular',
      message: `Happy Birthday ${first}`, photos: [], album: [design], voice_notes: [], guest_note: '', chef_note: '' };
    cakeItem.run(id, `Custom cake · ${f.name}`, 1, amount, amount, JSON.stringify(details), Math.round(amount * 5) / 100);
    cakeItem.run(id, topperAddon.name, 1, topper, topper, JSON.stringify({ kind: 'cake_addon', addon_id: topperAddon.id, charge: topperAddon.charge, unit: topperAddon.unit, gst_rate: 5 }), Math.round(topper * 5) / 100);
    pay.run(id, advance, 'upi', staffByShop[shop][0], `${day(-1)} 15:00:00`);
  }
}
db.exec('BEGIN');
for (let offset = -13; offset <= -1; offset++) {
  const date = day(offset), weekend = [0, 6].includes(new Date(date + 'T12:00:00').getDay());
  for (const shop of shops) {
    const [biller, manager] = staffByShop[shop];
    // The triggers file each sale under the newest business day, so the day is opened before its sales.
    const dayId = Number(db.prepare("INSERT INTO business_days (outlet_id, date, status, opened_by, opened_at, opening_float) VALUES (?, ?, 'open', ?, ?, 2000)")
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
    db.prepare("UPDATE business_days SET status = 'closed', prepared_by = ?, prepared_at = ?, closed_by = ?, closed_at = ? WHERE id = ?")
      .run(biller, `${date} 21:30:00`, manager, `${date} 22:00:00`, dayId);
  }
}
// The seed only stocks the first shop; give the kitchen and Jayanagar the same shelf so nothing shows as running out.
db.prepare('INSERT OR REPLACE INTO outlet_stock (outlet_id, product_id, stock) SELECT ?, id, stock FROM products WHERE track_stock = 1').run(kitchenId);
db.prepare('INSERT OR REPLACE INTO outlet_stock (outlet_id, product_id, stock) SELECT ?, id, stock FROM products WHERE track_stock = 1').run(jnId);
db.exec('COMMIT');

// One login per role in docs/business-rules.md: Meera is the shop's supervisor; the back office works from the kitchen.
db.prepare("UPDATE users SET roles = 'supervisor' WHERE name = 'Meera'").run();
db.prepare("UPDATE users SET roles = 'admin' WHERE name = 'Owner'").run();
const addStaff = db.prepare('INSERT INTO users (name, roles, pin_key, home_outlet) VALUES (?, ?, ?, ?)');
addStaff.run('Farah', 'finance', pinKey('7001'), null);
addStaff.run('Prem', 'production_manager', pinKey('7002'), kitchenId);
addStaff.run('Parvati', 'purchase_manager', pinKey('7003'), kitchenId);

// Dashboard sign-in (password) for the back office; the shop floor uses the till's PIN pad.
const dashLogins = [['Owner', 'owner@sunrise.demo', 'Admin: approves purchase orders, views production, all reports'], ['Farah', 'finance@sunrise.demo', 'Finance manager: refunds, approves the day close, pays suppliers'],
  ['Prem', 'production@sunrise.demo', 'Production manager: material indents, baked stock, fills shop indents, sends stock'], ['Parvati', 'purchase@sunrise.demo', 'Purchase manager: raw-material stock, purchase orders, receives goods, sends materials to production']];
for (const [name, login] of dashLogins) {
  const u = db.prepare('SELECT id FROM users WHERE name = ?').get(name);
  setPassword(u.id, DEMO.password);
  db.prepare('UPDATE users SET login = ?, must_change_password = 0 WHERE id = ?').run(login, u.id);
}

// Ingredients at the kitchen and a purchase order from Coastal Dairy waiting for the owner's approval.
const material = db.prepare('INSERT INTO materials (name, unit, category, min_level, cost, gst_rate) VALUES (?, ?, ?, ?, ?, ?)');
const stockAt = db.prepare('INSERT INTO material_stock (material_id, outlet_id, qty) VALUES (?, ?, ?)');
const mat = {};
for (const [name, unit, min, cost, gst, qty] of [['Maida (refined flour)', 'kg', 25, 42, 0, 80], ['Sugar', 'kg', 15, 48, 5, 40], ['White butter', 'kg', 10, 520, 12, 6],
  ['Fresh cream', 'kg', 8, 280, 5, 4], ['Cocoa powder', 'kg', 2, 520, 18, 5], ['Eggs', 'each', 120, 7, 0, 300]]) {
  mat[name] = Number(material.run(name, unit, 'Bakery', min, cost, gst).lastInsertRowid);
  stockAt.run(mat[name], kitchenId, qty);
}
const supplier = db.prepare('INSERT INTO suppliers (name, phone) VALUES (?, ?)');
supplier.run('Annapurna Flour Mills (demo)', '9000020001');
const dairy = Number(supplier.run('Coastal Dairy (demo)', '9000020002').lastInsertRowid);
const po = Number(db.prepare("INSERT INTO purchase_orders (supplier_id, outlet_id, status, expected_on, notes, raised_by) VALUES (?, ?, 'raised', ?, ?, 'Parvati')")
  .run(dairy, kitchenId, day(1), 'Weekend cake orders need extra cream').lastInsertRowid);
const poItem = db.prepare('INSERT INTO po_items (po_id, material_id, qty, rate) VALUES (?, ?, ?, ?)');
poItem.run(po, mat['White butter'], 20, 520); poItem.run(po, mat['Fresh cream'], 15, 280); poItem.run(po, mat['Eggs'], 360, 7);

// Production asks purchasing for materials, and MG Road asks the kitchen for tomorrow's stock.
const rawIndent = Number(db.prepare("INSERT INTO material_indents (outlet_id, needed_on, notes, raised_by) VALUES (?, ?, 'Weekend bake', 'Prem')").run(kitchenId, day(1)).lastInsertRowid);
const rawLine = db.prepare('INSERT INTO material_indent_items (indent_id, material_id, qty) VALUES (?, ?, ?)');
rawLine.run(rawIndent, mat['Sugar'], 10); rawLine.run(rawIndent, mat['Fresh cream'], 3);
const slot = Number(db.prepare("INSERT INTO dispatch_slots (kitchen_id, name, cutoff_time, cutoff_days) VALUES (?, 'Morning run', '23:59', 0)").run(kitchenId).lastInsertRowid);
const shopIndent = Number(db.prepare("INSERT INTO indents (outlet_id, kitchen_id, slot_id, date, status, created_by, submitted_by, submitted_at) VALUES (1, ?, ?, ?, 'submitted', 'Meera', 'Meera', datetime('now','localtime'))").run(kitchenId, slot, day(1)).lastInsertRowid);
// The live kitchen's PIN is made up on each build and only ever appears on the login card (R79).
let liveKitchenPin;
do { liveKitchenPin = String(randomInt(1000, 10000)); } while (db.prepare('SELECT 1 FROM users WHERE pin_key = ?').get(pinKey(liveKitchenPin)));
addStaff.run('Mani', 'live_kitchen', pinKey(liveKitchenPin), db.prepare("SELECT id FROM outlets WHERE kind <> 'kitchen' ORDER BY id LIMIT 1").get().id);

for (const r of db.prepare('SELECT id FROM products WHERE track_stock = 1 AND active = 1 ORDER BY id LIMIT 3').all()) db.prepare('INSERT INTO indent_items (indent_id, product_id, qty_requested) VALUES (?, ?, 6)').run(shopIndent, r.id);
db.close();

// The login card: a text file and a printable page with the same content.
const tills = [['Meera', 'Supervisor', '2222', 'PIN approvals at the counter, asks for and counts stock, wastage, day-end count'],
  ['Ravi', 'Biller', '1111', 'Bills and cake orders, sends them to the cashier; sees KOTs'], ['Kavya', 'Cashier', '5555', 'Collects bills and cake advances (home screen), drawer, Start/End of Day'], ['Sam', 'Biller (wholesale)', '3333', 'Billing and wholesale orders'], ['Nisha', 'Icing team', '6666', 'Cake kitchen: starts cakes with a chef, takes the photo and marks them prepared'],
  ['Mani', 'Live kitchen', liveKitchenPin, 'KOTs only: accepts each KOT, marks it finished, sees KOT reports']];
const live = liveItems.map(([code, name, category, price]) => [code, name, category, price]);
const card = `BakeWise POS demo: Sunrise Bakes (a made-up bakery)
Rebuilt ${new Date().toLocaleString('en-IN')}. Run "npm run demo:reset" or "Reset demo.cmd" before each demo.
These logins exist only in the demo copy. Never use them anywhere real.

COUNTER TILL (PIN pad)         http://localhost:${DEMO.port}
${tills.map(([n, r, pin, what]) => `  ${(n + ' (' + r + ')').padEnd(28)} PIN ${pin}   ${what}`).join('\n')}

BACK OFFICE DASHBOARD (password)   http://localhost:${DEMO.port}/dashboard
${dashLogins.map(([n, l, what]) => `  ${n.padEnd(10)} ${l.padEnd(26)} ${what}`).join('\n')}
  Password: ${DEMO.password}

LIVE KITCHEN (separate KOTs)   On the counter till: Ravi sends the bill, Kavya collects it
  Ice cream counter makes the Ice cream items; Pizza oven makes the Pizza items.
  Bill one ice cream, one pizza and a pastry together: the bill prints, then one KOT for each counter.
${live.map(([code, name, category, price]) => `  ${String(code).padEnd(5)} ${name.padEnd(26)} ${category.padEnd(10)} Rs ${price}`).join('\n')}

What is waiting in the demo:
  - 13 days of sales history at MG Road and Jayanagar
  - Till: today is not started yet, so the demo begins with Start of Day (Kavya)
  - Custom cake (Cake order on the counter till; Kavya collects the advance, then it goes to the Cake kitchen): ${flavours.length} flavours each with an eggless rate, ${addons.length} add-ons, ${album.length} album designs
  - Cake orders due today and tomorrow, with advances taken (find Ananya's by mobile 9845000010)
  - A purchase order from Coastal Dairy waiting for the owner's approval (Owner: Production module, Stores & purchasing)
  - A material indent from Prem for Parvati to send, and MG Road's indent for Prem to dispatch (Production module, Finished goods)
`;
const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const rows = (list, cols) => list.map(r => `<tr>${cols.map(i => `<td>${esc(r[i])}</td>`).join('')}</tr>`).join('');
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Demo logins</title>
<style>body{font:15px/1.45 system-ui,sans-serif;margin:24px;color:#1d2a26;background:#fff}h1{margin:0 0 4px;font-size:22px}h2{margin:22px 0 6px;font-size:17px;color:#0b5a4a}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #dde3e0;padding:6px 8px;text-align:left;vertical-align:top}th{font-size:13px;color:#57655f}
.pw{font:600 18px ui-monospace,monospace;background:#fff6dc;padding:4px 10px;border-radius:6px}.note{color:#57655f;font-size:13px}code{font:600 15px ui-monospace,monospace}
@media print{body{margin:10mm}h2{break-after:avoid}}</style></head><body>
<h1>Sunrise Bakes · BakeWise POS demo logins</h1><p class="note">A made-up bakery. These logins exist only in the demo copy. Rebuilt ${esc(new Date().toLocaleString('en-IN'))}. Reset before each demo with "Reset demo.cmd".</p>
<h2>Counter till · PIN pad · <code>http://localhost:${DEMO.port}</code></h2>
<table><tr><th>Who</th><th>Role</th><th>PIN</th><th>Can do</th></tr>${tills.map(([n, r, pin, what]) => `<tr><td>${esc(n)}</td><td>${esc(r)}</td><td><code>${pin}</code></td><td>${esc(what)}</td></tr>`).join('')}</table>
<h2>Back office dashboard · password · <code>http://localhost:${DEMO.port}/dashboard</code></h2>
<p>Password: <span class="pw">${esc(DEMO.password)}</span></p>
<table><tr><th>Who</th><th>Sign in with</th><th>Can do</th></tr>${dashLogins.map(([n, l, what]) => `<tr><td>${esc(n)}</td><td><code>${esc(l)}</code></td><td>${esc(what)}</td></tr>`).join('')}</table>
<h2>Live kitchen · separate KOTs</h2>
<p>On the counter till, Ravi (1111) bills one ice cream, one pizza and a pastry together. The bill prints, then one KOT for the <b>Ice cream counter</b> and one for the <b>Pizza oven</b>, each with only its own items. Type the code to add an item. Ravi's bill goes to Kavya (5555), who collects it from <b>Today → Waiting at the cashier</b>.</p>
<table><tr><th>Code</th><th>Item</th><th>Section</th><th>Price</th></tr>${rows(live.map(([c, n, cat, p]) => [c, n, cat, '₹' + p]), [0, 1, 2, 3])}</table>
<h2>Ready to show</h2><ul><li>13 days of sales history at both shops; the till starts with Start of Day (Kavya).</li><li>Custom cake (Cake order on the counter till; Kavya collects the advance, then it goes to the Cake kitchen): ${flavours.length} flavours each with an eggless rate, ${addons.length} add-ons and ${album.length} designs in the album.</li><li>Cake orders due today and tomorrow with advances taken. Find Ananya's by mobile <code>9845000010</code>.</li>
<li>A Coastal Dairy purchase order waiting for the owner's approval.</li><li>A material indent from Prem for Parvati to send, and MG Road's indent for Prem to dispatch.</li></ul></body></html>`;
writeFileSync(folder + 'DEMO-LOGINS.html', page);
writeFileSync(folder + 'DEMO-LOGINS.txt', card);
// A PDF of the same page, printed by Edge or Chrome in headless mode. An old PDF is removed first so it never shows stale logins.
const pdf = folder + 'DEMO-LOGINS.pdf';
let pdfOpen = false;
try { rmSync(pdf, { force: true }); } catch (e) { if (!['EBUSY', 'EPERM'].includes(e.code)) throw e; pdfOpen = true; }
const browser = [process.env.DEMO_PDF_BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(b => b && existsSync(b));
if (pdfOpen) console.error('DEMO-LOGINS.pdf is open in another program, so it was not updated. Close it and run the reset again.');
else if (browser) spawnSync(browser, ['--headless', '--disable-gpu', '--no-pdf-header-footer', `--print-to-pdf=${pdf}`, pathToFileURL(folder + 'DEMO-LOGINS.html').href], { stdio: 'ignore', timeout: 60000 });
console.log(`Sunrise Bakes demo is ready.\n  Database: ${dbFile}\n  Logins: ${folder}DEMO-LOGINS.txt (printable: DEMO-LOGINS.html${pdfOpen ? '; the PDF was open, not updated' : existsSync(pdf) ? ', DEMO-LOGINS.pdf' : '; no PDF, Edge or Chrome not found'})`);
if (!existsSync(dbFile)) process.exitCode = 1;
