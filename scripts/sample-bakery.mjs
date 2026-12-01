// A made-up sample bakery: menu, customers, staff with made-up sign-ins, cakes, bundles and wholesale accounts.
// Only the demo (npm run demo:reset) and the automated tests load it. A real installation starts blank (R122).
// It refuses the live database and any database that already has staff or products. Never use these sign-ins anywhere real.
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, hashPin, pinKey, tx } from '../server/db.js';
import { dbPath } from '../server/paths.js';

const liveFile = resolve(join(fileURLToPath(new URL('..', import.meta.url)), 'data', 'cakeguru.db'));

function seedMenuAndCustomers() {
  const product = db.prepare(
    'INSERT INTO products (name, category, price, wholesale_price, stock, low_stock) VALUES (?, ?, ?, ?, ?, ?)'
  );
  [
    ['Butter Croissant', 'Pastries', 60, 40, 40, 10],
    ['Chocolate Croissant', 'Pastries', 80, 55, 30, 10],
    ['Cinnamon Roll', 'Pastries', 90, 60, 24, 8],
    ['Blueberry Muffin', 'Pastries', 70, 45, 30, 8],
    ['Sourdough Loaf', 'Breads', 220, 160, 15, 4],
    ['Multigrain Bread', 'Breads', 150, 105, 15, 4],
    ['Garlic Baguette', 'Breads', 120, 85, 20, 5],
    ['Chocolate Truffle Slice', 'Cake Slices', 140, 95, 16, 4],
    ['Red Velvet Slice', 'Cake Slices', 150, 100, 16, 4],
    ['Black Forest Slice', 'Cake Slices', 130, 90, 16, 4],
    ['Choco Chip Cookie', 'Cookies', 40, 25, 60, 15],
    ['Oatmeal Raisin Cookie', 'Cookies', 40, 25, 50, 15],
    ['Fudge Brownie', 'Cookies', 80, 55, 30, 8],
    ['Cappuccino', 'Beverages', 120, null, 0, 0],
    ['Cold Coffee', 'Beverages', 140, null, 0, 0],
  ].forEach(p => product.run(...p));
  // Beverages are made to order, not stocked.
  db.exec("UPDATE products SET track_stock = 0 WHERE category = 'Beverages'");

  const cust = db.prepare(
    'INSERT INTO customers (name, phone, email, birthday, address, notes, type, discount_pct, loyalty_member, loyalty_points) VALUES (?,?,?,?,?,?,?,?,?,?)'
  );
  cust.run('Priya Sharma', '9876543210', 'priya@example.com', '1992-11-02', '12 MG Road', 'Prefers eggless', 'retail', 0, 1, 120);
  cust.run('Rahul Verma', '9812345678', '', '1988-03-15', '', '', 'retail', 0, 0, 0);
  cust.run('Bean There Café', '9900011122', 'orders@beanthere.example', null, '4 Park Street', 'Deliver before 7am', 'wholesale', 0, 0, 0);
  cust.run('Green Leaf Hotel', '9900033344', 'kitchen@greenleaf.example', null, '88 Lake View', 'Invoice monthly', 'wholesale', 5, 0, 0);

  const so = db.prepare('INSERT INTO standing_orders (customer_id, weekday, product_id, qty) VALUES (?, ?, ?, ?)');
  for (const wd of [1, 2, 3, 4, 5]) {
    so.run(3, wd, 1, 20);
    so.run(3, wd, 4, 12);
    so.run(4, wd, 5, 6);
  }
  so.run(4, 6, 7, 10);
}

function seedCakes() {
  const tpl = db.prepare('INSERT INTO cake_templates (name, allow_tiers, sort) VALUES (?, ?, ?)');
  const size = db.prepare('INSERT INTO cake_sizes (template_id, name, price, servings, layers, extra_layer_price, sort) VALUES (?,?,?,?,?,?,?)');
  const sel = db.prepare('INSERT INTO cake_selections (list, name, price, sort) VALUES (?, ?, ?, ?)');
  tx(() => {
    const round = Number(tpl.run('Round cakes', 1, 1).lastInsertRowid);
    const sheet = Number(tpl.run('Sheet cakes', 0, 2).lastInsertRowid);
    const sizeIds = {};
    [
      [round, '6 inch round', 550, 8, 3, 120], [round, '8 inch round', 900, 15, 3, 180],
      [round, '10 inch round', 1400, 25, 3, 250], [round, '12 inch round', 2000, 40, 3, 350],
      [sheet, 'Quarter sheet', 1200, 24, 2, 300], [sheet, 'Half sheet', 2200, 48, 2, 500],
    ].forEach((s, i) => { sizeIds[s[1]] = Number(size.run(...s, i).lastInsertRowid); });

    const selIds = {};
    const lists = {
      flavor: [['Vanilla', 0], ['Chocolate', 50], ['Red Velvet', 150], ['Butterscotch', 50], ['Pineapple', 0], ['Funfetti', 50]],
      filling: [['Buttercream', 0], ['Chocolate Ganache', 120], ['Fresh Fruit', 150], ['Cream Cheese', 120], ['Salted Caramel', 100]],
      frosting: [['Whipped Cream', 0], ['Buttercream', 100], ['Chocolate Ganache', 150], ['Fondant', 500]],
      decoration: [['Buttercream roses', 250], ['Fresh flowers', 300], ['Photo print', 400], ['Sprinkles', 80], ['Custom topper', 350], ['Gold leaf', 300]],
    };
    for (const [list, items] of Object.entries(lists)) {
      items.forEach(([name, price], i) => { selIds[`${list}:${name}`] = Number(sel.run(list, name, price, i).lastInsertRowid); });
    }
    // Demo of a per-size rule: no red velvet in the smallest round.
    db.prepare('INSERT INTO cake_size_exclusions (size_id, selection_id) VALUES (?, ?)').run(sizeIds['6 inch round'], selIds['flavor:Red Velvet']);
  });
}

function seedDepartments() {
  const ins = db.prepare('INSERT INTO departments (name, sort) VALUES (?, ?)');
  const ids = {};
  tx(() => {
    ['Bread', 'Pastry', 'Cookies', 'Cakes & Decorating', 'Front counter'].forEach((n, i) => { ids[n] = Number(ins.run(n, i).lastInsertRowid); });
    // Best guess from category names; staff can change it per product.
    const byCategory = { Breads: ['Bread'], Pastries: ['Pastry'], Cupcakes: ['Pastry', 'Cakes & Decorating'], Cookies: ['Cookies'],
      'Cake Slices': ['Cakes & Decorating'], Beverages: ['Front counter'] };
    const link = db.prepare('INSERT OR IGNORE INTO product_departments (product_id, department_id) VALUES (?, ?)');
    for (const p of db.prepare("SELECT id, category FROM products WHERE kind = 'standard'").all()) {
      for (const d of byCategory[p.category] || []) link.run(p.id, ids[d]);
    }
    db.prepare('UPDATE cake_templates SET department_id = ? WHERE department_id IS NULL').run(ids['Cakes & Decorating']);
  });
}

function seedBundles() {
  const product = db.prepare('INSERT INTO products (name, category, price, wholesale_price, stock, low_stock, track_stock, kind) VALUES (?,?,?,?,?,?,?,?)');
  const deptId = name => db.prepare('SELECT id FROM departments WHERE name = ?').get(name)?.id;
  const link = db.prepare('INSERT OR IGNORE INTO product_departments (product_id, department_id) VALUES (?, ?)');
  const pid = name => db.prepare('SELECT id FROM products WHERE name = ?').get(name).id;
  tx(() => {
    const cupcakes = [['Vanilla Cupcake', 60], ['Chocolate Cupcake', 70], ['Red Velvet Cupcake', 80], ['Funfetti Cupcake', 70]];
    for (const [name, price] of cupcakes) {
      const id = Number(product.run(name, 'Cupcakes', price, Math.round(price * 0.7), 24, 6, 1, 'standard').lastInsertRowid);
      link.run(id, deptId('Pastry')); link.run(id, deptId('Cakes & Decorating'));
    }
    const cookies = Number(product.run('Butter Cookies 250 g', 'Cookies', 180, 130, 20, 5, 1, 'standard').lastInsertRowid);
    link.run(cookies, deptId('Cookies'));

    const bundle = (name, category, price, mode, upcharge, groups) => {
      const id = Number(product.run(name, category, price, null, 0, 0, 0, 'bundle').lastInsertRowid);
      db.prepare('INSERT INTO bundles (product_id, price_mode, upcharge) VALUES (?, ?, ?)').run(id, mode, upcharge);
      groups.forEach(([gname, min, max, distinct, each, items], i) => {
        const gid = Number(db.prepare('INSERT INTO bundle_groups (bundle_id, name, min_qty, max_qty, max_distinct, min_each, sort) VALUES (?,?,?,?,?,?,?)')
          .run(id, gname, min, max, distinct, each, i).lastInsertRowid);
        for (const it of items) db.prepare('INSERT INTO bundle_group_items (group_id, product_id) VALUES (?, ?)').run(gid, pid(it));
      });
    };
    bundle('Cupcake 6-pack', 'Cupcakes', 0, 'sum', 0, [
      ['Choose 6 cupcakes', 6, 6, 2, 3, cupcakes.map(c => c[0])],
    ]);
    bundle('Festive Cookie Tray', 'Bundles', 0, 'sum_plus', 150, [
      ['Butter cookies', 1, 1, null, null, ['Butter Cookies 250 g']],
      ['Pick 4 treats', 4, 4, 4, 1, ['Fudge Brownie', 'Choco Chip Cookie', 'Oatmeal Raisin Cookie', 'Blueberry Muffin']],
    ]);
    bundle('Breakfast Hamper', 'Bundles', 999, 'fixed', 0, [
      ['Pastries (pick 4)', 4, 4, null, null, ['Butter Croissant', 'Chocolate Croissant', 'Cinnamon Roll', 'Blueberry Muffin']],
      ['Loaf', 1, 1, null, null, ['Sourdough Loaf', 'Multigrain Bread']],
    ]);
  });
}

function seedRulesDemo() {
  tx(() => {
    db.prepare("UPDATE cake_templates SET lead_days = 2 WHERE name = 'Round cakes'").run();
    db.prepare("UPDATE cake_templates SET lead_days = 1 WHERE name = 'Sheet cakes'").run();
    db.prepare("UPDATE products SET lead_days = 1 WHERE name IN ('Sourdough Loaf', 'Butter Cookies 250 g')").run();
    db.prepare("INSERT INTO closures (name, start_date, end_date) VALUES ('Diwali – closed', '2026-11-08', '2026-11-08')").run();
    const season = (name, start, end) => Number(db.prepare('INSERT INTO seasons (name, start_date, end_date) VALUES (?, ?, ?)').run(name, start, end).lastInsertRowid);
    const diwali = season('Diwali 2026', '2026-10-25', '2026-11-12');
    const xmas = season('Christmas 2026', '2026-12-01', '2026-12-31');
    const product = db.prepare("INSERT INTO products (name, category, price, wholesale_price, stock, low_stock, track_stock, lead_days) VALUES (?, 'Festive', ?, ?, 0, 0, 0, ?)");
    const link = db.prepare('INSERT INTO product_seasons (product_id, season_id) VALUES (?, ?)');
    const dept = db.prepare('INSERT OR IGNORE INTO product_departments (product_id, department_id) SELECT ?, id FROM departments WHERE name = ?');
    const mithai = Number(product.run('Diwali Dry-fruit Box', 650, 520, 2).lastInsertRowid);
    link.run(mithai, diwali); dept.run(mithai, 'Cookies');
    const plum = Number(product.run('Christmas Plum Cake', 550, 440, 3).lastInsertRowid);
    link.run(plum, xmas); dept.run(plum, 'Cakes & Decorating');
  });
}

function seedWholesaleDemo() {
  tx(() => {
    const pid = name => db.prepare('SELECT id FROM products WHERE name = ?').get(name)?.id;
    const cid = name => db.prepare('SELECT id FROM customers WHERE name = ?').get(name)?.id;
    const setMin = db.prepare('UPDATE products SET wholesale_min_qty = ?, wholesale_increment = ? WHERE id = ?');
    setMin.run(10, 5, pid('Butter Croissant'));
    setMin.run(6, 6, pid('Blueberry Muffin'));
    setMin.run(2, 1, pid('Sourdough Loaf'));
    const rolls = Number(db.prepare(`INSERT INTO products (name, category, price, track_stock, stock, low_stock, wholesale_only, wholesale_min_qty, wholesale_increment)
      VALUES ('Dinner Rolls (dozen)', 'Breads', 240, 0, 0, 0, 1, 2, 1)`).run().lastInsertRowid);
    db.prepare("INSERT OR IGNORE INTO product_departments (product_id, department_id) SELECT ?, id FROM departments WHERE name = 'Bread'").run(rolls);
    const general = db.prepare("SELECT id FROM wholesale_menus WHERE name = 'General wholesale'").get().id;
    db.prepare('INSERT INTO menu_items (menu_id, product_id, price) VALUES (?, ?, 180)').run(general, rolls);
    const cafe = Number(db.prepare("INSERT INTO wholesale_menus (name, sort) VALUES ('Café partners', 1)").run().lastInsertRowid);
    const item = db.prepare('INSERT INTO menu_items (menu_id, product_id, price) VALUES (?, ?, ?)');
    item.run(cafe, pid('Butter Croissant'), 36);
    item.run(cafe, pid('Chocolate Croissant'), 50);
    item.run(cafe, pid('Cinnamon Roll'), null);   // no price: retail minus the account's discount
    db.prepare('INSERT INTO customer_menus (customer_id, menu_id) VALUES (?, ?)').run(cid('Bean There Café'), cafe);
    db.prepare("UPDATE customers SET credit_limit = 10000, payment_terms_days = 7, discount_pct = 10, billing_email = 'accounts@beanthere.example' WHERE name = 'Bean There Café'").run();
    db.prepare("UPDATE customers SET credit_limit = 25000, payment_terms_days = 30 WHERE name = 'Green Leaf Hotel'").run();
    db.prepare("INSERT INTO customer_addresses (customer_id, label, address, delivery_charge) VALUES (?, 'Banquet hall', '90 Lake View, rear gate', 100)").run(cid('Green Leaf Hotel'));
  });
}

function seedStaff() {
  tx(() => {
    db.prepare("INSERT INTO users (name, roles, legacy_pin_hash) VALUES ('Owner', 'admin', ?)").run(hashPin('1234'));
    const add = db.prepare('INSERT INTO users (name, roles, pin_key) VALUES (?, ?, ?)');
    add.run('Meera', 'manager,biller', pinKey('2222'));
    add.run('Ravi', 'biller', pinKey('1111'));
    add.run('Kavya', 'cashier', pinKey('5555'));
    add.run('Sam', 'biller,wholesale', pinKey('3333'));
    add.run('Arjun (dishes)', '', pinKey('4444'));
    add.run('Nisha (decorator)', 'kitchen', pinKey('6666'));
  });
}

export function loadSampleBakery() {
  if (resolve(dbPath).toLowerCase() === liveFile.toLowerCase()) throw new Error('Sample data is never loaded into the live database.');
  const count = table => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  if (count('users') || count('products')) throw new Error('This database already has staff or products. Sample data only goes into a new one.');
  const set = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [k, v] of Object.entries({
    bakery_name: 'Sample Bakery',
    storage_spots: 'Counter shelf\nRack A\nRack B\nRack C\nCake fridge\nWalk-in',
    delivery_charges: 'Within 5 km|50\n5–10 km|100\n10–20 km|200',
    platforms: 'Swiggy|22\nZomato|22',
  })) set.run(k, v);
  seedMenuAndCustomers();
  seedCakes();
  seedDepartments();
  seedBundles();
  seedRulesDemo();
  // Shelf lives: pastries 1 day, slices and bread 2, cookies a week.
  const life = db.prepare('UPDATE products SET shelf_life_days = ? WHERE category = ? AND track_stock = 1');
  for (const [cat, days] of [['Pastries', 1], ['Cake Slices', 2], ['Breads', 2], ['Cookies', 7]]) life.run(days, cat);
  const d = n => { const x = new Date(); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  for (const p of db.prepare('SELECT id, stock, shelf_life_days FROM products WHERE shelf_life_days IS NOT NULL AND stock > 0').all()) {
    db.prepare('INSERT INTO stock_batches (product_id, qty_left, made_on, expires_on, source) VALUES (?, ?, ?, ?, ?)').run(p.id, p.stock, d(0), d(p.shelf_life_days), 'count');
  }
  // Wholesale prices, accounts' menus and delivery addresses.
  const general = db.prepare("SELECT id FROM wholesale_menus WHERE name = 'General wholesale'").get().id;
  const item = db.prepare('INSERT INTO menu_items (menu_id, product_id, price) VALUES (?, ?, ?)');
  for (const p of db.prepare("SELECT id, wholesale_price FROM products WHERE wholesale_price IS NOT NULL AND kind = 'standard'").all()) item.run(general, p.id, p.wholesale_price);
  for (const c of db.prepare("SELECT id, address FROM customers WHERE type = 'wholesale'").all()) {
    db.prepare('INSERT OR IGNORE INTO customer_menus (customer_id, menu_id) VALUES (?, ?)').run(c.id, general);
    if (c.address) db.prepare("INSERT INTO customer_addresses (customer_id, label, address) VALUES (?, 'Main', ?)").run(c.id, c.address);
  }
  seedWholesaleDemo();
  db.exec(`UPDATE standing_orders SET address_id = (SELECT id FROM customer_addresses a WHERE a.customer_id = standing_orders.customer_id ORDER BY id LIMIT 1)
    WHERE address_id IS NULL AND EXISTS (SELECT 1 FROM customer_addresses a WHERE a.customer_id = standing_orders.customer_id)`);
  seedStaff();
  db.prepare("INSERT OR IGNORE INTO discount_codes (code, name, pct, needs_mobile) VALUES ('STAFF', 'Staff discount', 10, 1)").run();
  // Short codes for quick billing, and the first shop's stock.
  let next = Math.max(99, db.prepare('SELECT MAX(code) AS m FROM products').get().m || 0) + 1;
  for (const r of db.prepare('SELECT id FROM products WHERE code IS NULL ORDER BY category, name, id').all()) db.prepare('UPDATE products SET code = ? WHERE id = ?').run(next++, r.id);
  db.exec('INSERT OR REPLACE INTO outlet_stock (outlet_id, product_id, stock) SELECT 1, id, stock FROM products');
}
