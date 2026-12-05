// Builds a large, made-up test database: about 3 years of bills across 3 outlets, for speed tests,
// migration tries and before-and-after money checks (sprint plan Sprints 3, 7 and 8).
//
// It writes ONLY to the file named by DB_PATH, and that file must not exist yet. It refuses the live
// database, the demo, an installed shop's database and anything inside a "data" folder. Use tmp/.
//
//   PowerShell:  $env:DB_PATH='tmp/big/3years.sqlite'; npm run testdata:3y
//   bash:        DB_PATH=tmp/big/3years.sqlite npm run testdata:3y
//
// Options: --orders=300000 --years=3 --outlets=3 --seed=1 --end=YYYY-MM-DD (default: yesterday).
// Everything in it is made up: the sample bakery's menu and staff, invented customers and phone numbers.
// It sends nothing anywhere. Never copy this file onto a shop computer.
import { existsSync } from 'node:fs';
import { basename, resolve, sep } from 'node:path';

const t0 = Date.now();
const arg = (name, fallback) => {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const fail = msg => { console.error(`Refused: ${msg}`); process.exit(2); };

// ---------- Safety: decide the target before anything opens a database ----------
if (!process.env.DB_PATH) fail('set DB_PATH to a new file under tmp/, for example tmp/big/3years.sqlite.');
const target = resolve(process.env.DB_PATH);
const parts = target.toLowerCase().split(sep);
if (parts.includes('data')) fail(`${target} is inside a "data" folder. Live and demo databases live there. Use tmp/.`);
if (['cakeguru.db', 'bakewise.db', 'bakewise-demo.sqlite'].includes(basename(target).toLowerCase())) fail(`${basename(target)} is the name of a real database.`);
for (const f of [target, `${target}-wal`, `${target}-shm`]) if (existsSync(f)) fail(`${f} already exists. This script only writes a new file.`);

const ORDERS = Math.max(100, Number(arg('orders', 300000)) | 0);
const YEARS = Math.min(10, Math.max(1, Number(arg('years', 3))));
const OUTLETS = Math.min(9, Math.max(1, Number(arg('outlets', 3)) | 0));
let seed = Number(arg('seed', 1)) >>> 0;
const endArg = arg('end', null);
if (endArg && !/^\d{4}-\d{2}-\d{2}$/.test(endArg)) fail('--end must look like 2026-12-04.');

// Opening the database creates every table, exactly as a new installation would.
const { db } = await import('../server/db.js');
const { loadSampleBakery } = await import('./sample-bakery.mjs');
loadSampleBakery();
db.exec('PRAGMA synchronous = OFF');

// ---------- Helpers ----------
const rand = () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
const pick = a => a[Math.floor(rand() * a.length)];
const r2 = n => Math.round(n * 100) / 100;
const DAY = 86_400_000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const at = (date, minutes) => `${date} ${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}`;
const toRupee = exact => { const total = Math.round(exact); return { total, round_off: r2(total - exact) }; };

const endMs = endArg ? Date.parse(`${endArg}T00:00:00Z`) : Date.parse(`${iso(Date.now())}T00:00:00Z`) - DAY;
if (!Number.isFinite(endMs)) fail('--end is not a real date.');
const back = new Date(endMs);
back.setUTCFullYear(back.getUTCFullYear() - YEARS);
const startMs = back.getTime() + DAY;
const dates = [];
for (let ms = startMs; ms <= endMs; ms += DAY) dates.push(iso(ms));
const lastDate = dates[dates.length - 1];

// ---------- The bakery: name, outlets, customers ----------
const TAX = 5, HSN = '1905';
db.prepare("INSERT INTO settings (key, value) VALUES ('bakery_name', 'Made-up Test Bakery') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
db.prepare("UPDATE outlets SET name = 'Test shop 1', code = 'T1' WHERE id = 1").run();
const outlets = [{ id: 1, code: 'T1' }];
for (let n = 2; n <= OUTLETS; n++) {
  const id = Number(db.prepare("INSERT INTO outlets (name, code, kind, sort) VALUES (?, ?, 'shop', ?)").run(`Test shop ${n}`, `T${n}`, n).lastInsertRowid);
  outlets.push({ id, code: `T${n}` });
}

const FIRST = ['Aarav', 'Diya', 'Ishaan', 'Kavya', 'Rohan', 'Ananya', 'Vikram', 'Meera', 'Arjun', 'Sneha', 'Karthik', 'Lakshmi', 'Farhan', 'Priya', 'Suresh', 'Divya', 'Rahul', 'Nisha', 'Manoj', 'Pooja'];
const LAST = ['Iyer', 'Reddy', 'Sharma', 'Khan', 'Nair', 'Patel', 'Das', 'Menon', 'Gupta', 'Rao', 'Singh', 'Joseph', 'Pillai', 'Shetty', 'Bose'];
const custIns = db.prepare("INSERT INTO customers (name, phone, type, created_at) VALUES (?, ?, 'retail', ?)");
const customers = [];
const CUSTOMERS = Math.max(50, Math.round(ORDERS / 15));
db.exec('BEGIN');
for (let i = 0; i < CUSTOMERS; i++) {
  // Made-up numbers in a block starting 70000, so nothing looks like a real customer's phone.
  const phone = `70000${String(i).padStart(5, '0')}`;
  customers.push({ id: Number(custIns.run(`${pick(FIRST)} ${pick(LAST)}`, phone, `${dates[0]} 09:00:00`).lastInsertRowid), phone });
}
db.exec('COMMIT');

const products = db.prepare('SELECT id, name, price, wholesale_price, track_stock FROM products WHERE active = 1 AND price > 0 AND kind = ? ORDER BY id').all('standard');
const stocked = products.filter(p => p.track_stock);
const wholesaleItems = products.filter(p => p.wholesale_price);
const wholesaleCustomers = db.prepare("SELECT id, address FROM customers WHERE type = 'wholesale' ORDER BY id").all();
const flavours = [['Vanilla', 700], ['Chocolate', 800], ['Red Velvet', 950], ['Butterscotch', 800], ['Pineapple', 700], ['Black Forest', 850], ['Blueberry Cheesecake', 1400]];
const billers = ['Ravi', 'Meera'], cashier = 'Kavya', supervisor = 'Meera', chef = 'Nisha (decorator)';

// ---------- Statements ----------
const ins = {
  day: db.prepare(`INSERT INTO business_days (outlet_id, date, status, opened_by, opened_at, opening_float, prepared_by, prepared_at, eod, closed_by, closed_at)
    VALUES (?, ?, 'closed', ?, ?, 2000, ?, ?, ?, ?, ?)`),
  drawer: db.prepare('INSERT INTO drawer_sessions (opened_at, opened_by, opening_float, business_date, late, outlet_id) VALUES (?, ?, 2000, ?, 0, ?)'),
  closeDrawer: db.prepare('UPDATE drawer_sessions SET closed_at = ?, closed_by = ?, expected_cash = ?, counted_cash = ?, notes = ? WHERE id = ?'),
  order: db.prepare(`INSERT INTO orders (type, status, customer_id, fulfillment, pickup_date, pickup_window, delivery_address, subtotal, tax, total, paid, taken_by,
      created_at, ready_at, fulfilled_at, channel, business_date, late, outlet_id, bill_kind, stage, kitchen_by, order_taken_by, chef_id, chef, chef_at,
      cake_settled_at, cake_settled_by, round_off, bill_prints, invoice_no, invoice_month, invoice_seq, counter, settled_at, settled_by, role, accepted_by, fulfilled_by, notes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?, ?,?,?, 'staff', ?, 0, ?, 'normal', ?,?,?,?,?,?, ?,?,?,?,?,?,?,?,?,?,?,?,?,?)`),
  item: db.prepare('INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total, details, tax_rate, tax_amount, hsn) VALUES (?,?,?,?,?,?,?,?,?,?)'),
  pay: db.prepare('INSERT INTO payments (order_id, amount, method, taken_by, created_at, drawer_session_id, business_date, late, role) VALUES (?,?,?,?,?,?,?,0,?)'),
  move: db.prepare('INSERT INTO stock_movements (product_id, kind, qty, reason, order_id, created_by, business_date, late, created_at, outlet_id) VALUES (?,?,?,?,?,?,?,0,?,?)'),
};

// Invoice numbers as the till makes them: 26-27/T1/11/0001, a running number per outlet per month.
const seqs = new Map();
function invoice(outlet, date) {
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)), fy = m >= 4 ? y : y - 1;
  const month = date.slice(0, 7), key = `${outlet.id}|${month}`;
  const seq = (seqs.get(key) || 0) + 1;
  seqs.set(key, seq);
  const yy = n => String(n % 100).padStart(2, '0');
  return { no: `${yy(fy)}-${yy(fy + 1)}/${outlet.code}/${String(m).padStart(2, '0')}/${String(seq).padStart(4, '0')}`, month, seq };
}

// ---------- Business days and drawers, made first so a cake collected days later finds its drawer ----------
const sessions = new Map(); // `${outletId}|${date}` -> { id, cash }
db.exec('BEGIN');
for (const date of dates) for (const o of outlets) {
  const eod = JSON.stringify({ recon: { upi: { system: 0, actual: 0, difference: 0 }, card: { system: 0, actual: 0, difference: 0 }, note: null }, leftovers: [], note: 'Made-up test data', clocked_in: [] });
  ins.day.run(o.id, date, cashier, `${date} 08:00:00`, supervisor, `${date} 21:30:00`, eod, 'Owner', `${date} 22:00:00`);
  const id = Number(ins.drawer.run(`${date} 08:00:00`, cashier, date, o.id).lastInsertRowid);
  sessions.set(`${o.id}|${date}`, { id, cash: 0 });
}
db.exec('COMMIT');

// ---------- How many bills each day: busier at weekends, Diwali season and Christmas ----------
const weight = date => {
  const wd = new Date(`${date}T00:00:00Z`).getUTCDay(), md = date.slice(5);
  let w = wd === 0 || wd === 6 ? 1.35 : 1;
  if (md >= '10-15' && md <= '11-15') w *= 1.5;
  if (md >= '12-20' && md <= '12-31') w *= 1.6;
  if (md === '02-14') w *= 1.8;
  return w * (0.85 + rand() * 0.3);
};
const weights = dates.flatMap(date => outlets.map(o => ({ date, o, w: weight(date) * (o.id === 1 ? 1.2 : 1) })));
const totalW = weights.reduce((t, x) => t + x.w, 0);

// ---------- Bills ----------
const counts = { sale: 0, cake: 0, cake_open: 0, wholesale: 0, items: 0, payments: 0, moves: 0 };
let carry = 0;
const pay = (orderId, amount, method, date, outletId, minutes, by = cashier) => {
  if (amount <= 0) return;
  const s = sessions.get(`${outletId}|${date}`);
  ins.pay.run(orderId, amount, method, by, at(date, minutes), s.id, date, 'cashier');
  if (method === 'cash') s.cash = r2(s.cash + amount);
  counts.payments++;
};
const method = () => { const x = rand(); return x < 0.45 ? 'cash' : x < 0.9 ? 'upi' : 'card'; };

function walkIn(date, o, sold) {
  const lines = [];
  for (let n = int(1, 4); n > 0; n--) {
    const p = pick(products), qty = int(1, 3);
    lines.push({ p, qty, line: r2(p.price * qty) });
  }
  const subtotal = r2(lines.reduce((t, l) => t + l.line, 0)), tax = r2(subtotal * TAX / 100);
  const { total, round_off } = toRupee(subtotal + tax);
  const minutes = int(8 * 60, 21 * 60), when = at(date, minutes), inv = invoice(o, date);
  const cust = rand() < 0.15 ? pick(customers).id : null;
  const id = Number(ins.order.run('sale', 'fulfilled', cust, 'pickup', date, null, null, subtotal, tax, total, total, pick(billers),
    when, null, when, date, o.id, null, null, null, null, null, null, null, null, round_off, 1, inv.no, inv.month, inv.seq,
    'Till', when, cashier, 'cashier', cashier, null, null).lastInsertRowid);
  for (const l of lines) {
    ins.item.run(id, l.p.id, l.p.name, l.qty, l.p.price, l.line, null, TAX, r2(l.line * TAX / 100), HSN);
    counts.items++;
    if (l.p.track_stock) {
      ins.move.run(l.p.id, 'sale', -l.qty, null, id, cashier, date, when, o.id);
      sold.set(l.p.id, (sold.get(l.p.id) || 0) + l.qty);
      counts.moves++;
    }
  }
  if (rand() < 0.08) { const part = Math.min(total - 1, int(1, Math.max(1, Math.floor(total / 2)))); pay(id, part, 'cash', date, o.id, minutes); pay(id, total - part, 'upi', date, o.id, minutes); }
  else pay(id, total, method(), date, o.id, minutes);
  counts.sale++;
}

function cakeOrder(date, o) {
  const [flavour, perKg] = pick(flavours), weightKg = pick([0.5, 1, 1, 1, 1.5, 2, 2, 3]), eggless = rand() < 0.3;
  const price = perKg + (eggless ? 100 : 0), cakeLine = r2(price * weightKg);
  const addon = rand() < 0.4 ? pick([['Cake topper (Happy Birthday)', 120], ['Fresh flowers', 300], ['Photo print', 400]]) : null;
  const subtotal = r2(cakeLine + (addon ? addon[1] : 0)), tax = r2(subtotal * TAX / 100);
  const { total, round_off } = toRupee(subtotal + tax);
  const advance = Math.min(total, Math.ceil(total * pick([0.25, 0.3, 0.5, 0.5, 1])));
  const bookMin = int(9 * 60, 20 * 60), pickupDate = iso(Date.parse(`${date}T00:00:00Z`) + int(1, 4) * DAY);
  const pickupMin = int(10 * 60, 20 * 60), win = `${String(Math.floor(pickupMin / 60)).padStart(2, '0')}:00`;
  const kitchenBy = `${pickupDate} ${String(Math.floor(pickupMin / 60) - 1).padStart(2, '0')}:00`;
  const done = pickupDate <= lastDate, cust = pick(customers), biller = pick(billers);
  const inv = done ? invoice(o, pickupDate) : null, doneAt = done ? at(pickupDate, pickupMin) : null;
  const id = Number(ins.order.run('order', done ? 'fulfilled' : 'open', cust.id, 'pickup', pickupDate, win, null, subtotal, tax, total, done ? total : advance, biller,
    at(date, bookMin), done ? at(pickupDate, pickupMin - 30) : null, doneAt, date, o.id, done ? 'ready' : 'punched', kitchenBy, biller,
    done ? 7 : null, done ? chef : null, done ? at(pickupDate, pickupMin - 60) : null, done ? at(pickupDate, pickupMin - 10) : null, done ? biller : null,
    done ? round_off : 0, done ? 1 : 0, inv?.no ?? null, inv?.month ?? null, inv?.seq ?? null, null, doneAt, done ? cashier : null, 'cashier', null, done ? cashier : null, null).lastInsertRowid);
  const details = { kind: 'cake', version: 3, flavours: [{ name: flavour, eggless, qty: weightKg, uom: 'kg', price, amount: cakeLine }], weight: weightKg,
    cake_type: 'Regular', message: 'Happy Birthday', photos: [], album: [], voice_notes: [], guest_note: '', chef_note: '', booked_weight: weightKg };
  ins.item.run(id, null, `Custom cake · ${flavour}`, 1, cakeLine, cakeLine, JSON.stringify(details), TAX, r2(cakeLine * TAX / 100), HSN);
  counts.items++;
  if (addon) { ins.item.run(id, null, addon[0], 1, addon[1], addon[1], JSON.stringify({ kind: 'cake_addon', charge: 'fixed', unit: 'pcs', gst_rate: TAX }), TAX, r2(addon[1] * TAX / 100), HSN); counts.items++; }
  pay(id, advance, method(), date, o.id, bookMin);
  if (done) pay(id, total - advance, method(), pickupDate, o.id, pickupMin);
  counts[done ? 'cake' : 'cake_open']++;
}

function wholesale(date, o, sold) {
  const c = pick(wholesaleCustomers), lines = [];
  for (let n = int(2, 5); n > 0; n--) { const p = pick(wholesaleItems), qty = int(6, 30); lines.push({ p, qty, line: r2(p.wholesale_price * qty) }); }
  const subtotal = r2(lines.reduce((t, l) => t + l.line, 0)), tax = r2(subtotal * TAX / 100);
  const { total, round_off } = toRupee(subtotal + tax);
  const when = at(date, int(6 * 60, 8 * 60)), inv = invoice(o, date);
  const id = Number(ins.order.run('wholesale', 'fulfilled', c.id, 'delivery', date, null, c.address || 'On account', subtotal, tax, total, total, 'Sam',
    when, null, when, date, o.id, null, null, null, null, null, null, null, null, round_off, 1, inv.no, inv.month, inv.seq,
    null, when, 'Sam', 'wholesale', null, 'Sam', 'Made-up wholesale order').lastInsertRowid);
  for (const l of lines) {
    ins.item.run(id, l.p.id, l.p.name, l.qty, l.p.wholesale_price, l.line, null, TAX, r2(l.line * TAX / 100), HSN);
    counts.items++;
    if (l.p.track_stock) { ins.move.run(l.p.id, 'sale', -l.qty, null, id, 'Sam', date, when, o.id); sold.set(l.p.id, (sold.get(l.p.id) || 0) + l.qty); counts.moves++; }
  }
  pay(id, total, 'bank', date, o.id, 7 * 60, 'Sam');
  counts.wholesale++;
}

let lastReport = Date.now();
db.exec('BEGIN');
weights.forEach(({ date, o, w }, i) => {
  const exact = ORDERS * w / totalW + carry, n = i === weights.length - 1 ? Math.round(exact) : Math.floor(exact);
  carry = exact - n;
  const sold = new Map();
  for (let k = 0; k < n; k++) {
    const x = rand();
    if (o.id === 1 && x < 0.025) wholesale(date, o, sold);
    else if (x < 0.095) cakeOrder(date, o);
    else walkIn(date, o, sold);
  }
  // Stock: what was baked in the morning covers the day's sales plus a little left over or wasted.
  for (const p of stocked) {
    const s = sold.get(p.id) || 0, waste = rand() < 0.3 ? int(1, 3) : 0;
    ins.move.run(p.id, 'baked', s + waste, 'Made-up morning bake', null, supervisor, date, `${date} 07:00:00`, o.id);
    if (waste) { ins.move.run(p.id, 'waste', -waste, 'Expired', null, supervisor, date, `${date} 21:15:00`, o.id); counts.moves++; }
    counts.moves++;
  }
  // Close the drawer: what should be there, and now and then a small short or over.
  const s = sessions.get(`${o.id}|${date}`), expected = r2(2000 + s.cash), diff = rand() < 0.05 ? pick([-50, -20, 10, 30]) : 0;
  ins.closeDrawer.run(`${date} 21:45:00`, cashier, expected, expected + diff, diff ? 'Made-up count difference' : null, s.id);
  if ((i + 1) % 300 === 0) {
    db.exec('COMMIT'); db.exec('BEGIN');
    if (Date.now() - lastReport > 5000) { console.log(`  ${date}: ${counts.sale + counts.cake + counts.cake_open + counts.wholesale} bills so far`); lastReport = Date.now(); }
  }
});
db.exec('COMMIT');

// Stock on hand follows the movements, per outlet and in total, as moveStock keeps it.
db.exec(`DELETE FROM outlet_stock;
  INSERT INTO outlet_stock (outlet_id, product_id, stock) SELECT outlet_id, product_id, ROUND(SUM(qty), 2) FROM stock_movements GROUP BY outlet_id, product_id;
  UPDATE products SET stock = COALESCE((SELECT ROUND(SUM(stock), 2) FROM outlet_stock WHERE product_id = products.id), 0) WHERE track_stock = 1;`);
db.exec('PRAGMA wal_checkpoint(TRUNCATE)');

const bills = counts.sale + counts.cake + counts.cake_open + counts.wholesale;
const secs = (Date.now() - t0) / 1000;
console.log(`Made ${target}`);
console.log(`  ${dates[0]} to ${lastDate}, ${outlets.length} outlets, ${dates.length} days`);
console.log(`  ${bills} bills: ${counts.sale} walk-in, ${counts.cake} cake orders collected, ${counts.cake_open} cake orders still open, ${counts.wholesale} wholesale`);
console.log(`  ${CUSTOMERS} customers, ${counts.items} bill lines, ${counts.payments} payments, ${counts.moves} stock movements, ${dates.length * outlets.length} closed days`);
console.log(`  Built in ${secs.toFixed(1)} seconds${secs < 600 ? ' (under the 10-minute target)' : ' (OVER the 10-minute target)'}`);
