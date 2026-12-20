// Setup code from before numbered migrations, part 4 of 4: bill details, the stores module, the 2 November 2026 workflow. FROZEN (R142): never change it; every table change is a new file in
// server/migrations/. The parts run in order, from server/db.js, each time the app starts.
import { addColumn, db } from './open.js';

// Short codes for quick billing (type 101 on the till). Products without one get the next free number from 100,
// in category and name order.
addColumn('products', 'code', 'INTEGER');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_products_code ON products(code)');
{
  const todo = db.prepare('SELECT id FROM products WHERE code IS NULL ORDER BY category, name, id').all();
  if (todo.length) {
    let next = Math.max(99, db.prepare('SELECT MAX(code) AS m FROM products').get().m || 0) + 1;
    const set = db.prepare('UPDATE products SET code = ? WHERE id = ?');
    db.exec('BEGIN');
    for (const r of todo) set.run(next++, r.id);
    db.exec('COMMIT');
  }
}

// ----- Recording for the Petpooja-level reports -----
// Bills: persons served, who served them (commission, waiter reports), the billing counter (device), when the bill was
// settled and printed, tips, amounts waived off, sales returns, online platforms and e-invoice details.
for (const [c, def] of [['pax', 'INTEGER'], ['served_by', 'TEXT'], ['counter', 'TEXT'], ['settled_at', 'TEXT'], ['settled_by', 'TEXT'],
  ['first_printed_at', 'TEXT'], ['last_printed_at', 'TEXT'], ['tip', 'REAL NOT NULL DEFAULT 0'], ['tip_method', 'TEXT'], ['waived', 'REAL NOT NULL DEFAULT 0'],
  ['return_of', 'INTEGER'], ['fulfilled_by', 'TEXT'], ['platform', 'TEXT'], ['platform_order_no', 'TEXT'], ['platform_commission', 'REAL NOT NULL DEFAULT 0'],
  ['platform_discount', 'REAL NOT NULL DEFAULT 0'], ['discount_auto', 'INTEGER NOT NULL DEFAULT 0'],
  ['irn', 'TEXT'], ['irn_ack_no', 'TEXT'], ['irn_ack_date', 'TEXT'], ['irn_qr', 'TEXT']]) addColumn('orders', c, def);
// Lines: the menu price of a non-chargeable item and why it was given free, commission earned, quantity returned.
for (const [c, def] of [['menu_price', 'REAL'], ['nc_reason', 'TEXT'], ['commission', 'REAL NOT NULL DEFAULT 0'], ['returned_qty', 'REAL NOT NULL DEFAULT 0']]) addColumn('order_items', c, def);
addColumn('tab_items', 'menu_price', 'REAL');
addColumn('tab_items', 'nc_reason', 'TEXT');
addColumn('tabs', 'pax', 'INTEGER');
addColumn('tabs', 'served_by', 'TEXT');
// Items: group (above category), brand, tags (comma list) and the commission per unit sold (% of price, or a fixed amount).
for (const [c, def] of [['item_group', 'TEXT'], ['brand', 'TEXT'], ['tags', 'TEXT'], ['commission_pct', 'REAL'], ['commission_amt', 'REAL']]) addColumn('products', c, def);
// R78: Veg, Non-veg or Eggless, the sizes an item comes in (a product with sizes has kind = 'sized') and the add-ons it offers.
addColumn('products', 'food_type', 'TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS product_variations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  price      REAL NOT NULL,
  sort       INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS product_addons (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  price      REAL NOT NULL,
  sort       INTEGER NOT NULL DEFAULT 0
);`);
addColumn('customers', 'locality', 'TEXT');
addColumn('customers', 'wallet_balance', 'REAL NOT NULL DEFAULT 0');
// KOT process time: when the counter marked it done.
addColumn('kots', 'done_at', 'TEXT');
addColumn('kots', 'done_by', 'TEXT');
addColumn('kots', 'accepted_at', 'TEXT');   // R79
addColumn('kots', 'accepted_by', 'TEXT');
// Discount offers that apply by themselves (with a minimum bill), and buy-X-get-Y on one product.
for (const [c, def] of [['auto', 'INTEGER NOT NULL DEFAULT 0'], ['min_bill', 'REAL'], ['product_id', 'INTEGER'], ['buy_qty', 'INTEGER'], ['get_qty', 'INTEGER']]) addColumn('discount_codes', c, def);
db.exec(`
-- Every change to a bill after it was printed or sent to the kitchen: reprints, cancellations, payments changed, items taken off.
CREATE TABLE IF NOT EXISTS order_audit (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id  INTEGER REFERENCES orders(id) ON DELETE CASCADE,
  tab_id    INTEGER REFERENCES tabs(id) ON DELETE SET NULL,
  kot_id    INTEGER,
  at        TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  by        TEXT,
  action    TEXT NOT NULL,        -- print | reprint | cancel | payment_method | payment_added | item_void | table_void | waive | return
  item      TEXT,
  old_value TEXT,
  new_value TEXT,
  reason    TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_order ON order_audit(order_id);
CREATE TABLE IF NOT EXISTS expenses (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  outlet_id     INTEGER NOT NULL DEFAULT 1,
  business_date TEXT,
  category      TEXT NOT NULL,
  amount        REAL NOT NULL,
  method        TEXT NOT NULL DEFAULT 'cash',
  paid_to       TEXT,
  note          TEXT,
  created_by    TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  drawer_movement_id INTEGER,
  void          INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS feedback (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id    INTEGER REFERENCES orders(id) ON DELETE CASCADE,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  rating      INTEGER NOT NULL,          -- 1 to 5
  comment     TEXT,
  created_by  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
-- Wallet: money a customer keeps with the bakery, spent as a payment method.
CREATE TABLE IF NOT EXISTS wallet_txns (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,             -- topup | spend | refund | adjust
  amount      REAL NOT NULL,             -- signed: + into the wallet, − out of it
  method      TEXT,                      -- how a top-up was paid
  order_id    INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  outlet_id   INTEGER,
  note        TEXT,
  created_by  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS gift_cards (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  code       TEXT NOT NULL UNIQUE,
  initial    REAL NOT NULL,
  balance    REAL NOT NULL,
  name       TEXT,
  phone      TEXT,
  expires_on TEXT,
  active     INTEGER NOT NULL DEFAULT 1,
  outlet_id  INTEGER,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS gift_txns (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id    INTEGER NOT NULL REFERENCES gift_cards(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,              -- issue | redeem | refund
  amount     REAL NOT NULL,              -- signed like the wallet
  method     TEXT,
  order_id   INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  outlet_id  INTEGER,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- ----- Inventory: raw materials, recipes, suppliers, purchases, purchase orders and transfers -----
CREATE TABLE IF NOT EXISTS materials (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL,
  unit      TEXT NOT NULL DEFAULT 'kg',
  category  TEXT NOT NULL DEFAULT 'General',
  kind      TEXT NOT NULL DEFAULT 'raw',  -- raw | semi (made here from other materials)
  min_level REAL NOT NULL DEFAULT 0,
  cost      REAL NOT NULL DEFAULT 0,      -- weighted average purchase price per unit
  gst_rate  REAL,
  hsn       TEXT,
  active    INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS material_stock (
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  outlet_id   INTEGER NOT NULL,
  qty         REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (material_id, outlet_id)
);
CREATE TABLE IF NOT EXISTS material_moves (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  material_id   INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  outlet_id     INTEGER NOT NULL,
  kind          TEXT NOT NULL,            -- opening | purchase | purchase_return | consume | produce | transfer_in | transfer_out | waste | count | adjust
  qty           REAL NOT NULL,            -- signed
  rate          REAL NOT NULL DEFAULT 0,  -- value per unit at the time
  ref_type      TEXT,                     -- purchase | transfer | order | production | count
  ref_id        INTEGER,
  order_id      INTEGER,
  note          TEXT,
  created_by    TEXT,
  business_date TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_mmoves ON material_moves(material_id, outlet_id, created_at);
-- A recipe makes one unit of a product (one kg when sold by weight), or yield_qty units of a semi-finished material.
CREATE TABLE IF NOT EXISTS recipes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id  INTEGER UNIQUE REFERENCES products(id) ON DELETE CASCADE,
  material_id INTEGER UNIQUE REFERENCES materials(id) ON DELETE CASCADE,
  yield_qty   REAL NOT NULL DEFAULT 1,
  notes       TEXT
);
CREATE TABLE IF NOT EXISTS recipe_items (
  recipe_id   INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  qty         REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS suppliers (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  name    TEXT NOT NULL,
  phone   TEXT,
  email   TEXT,
  gstin   TEXT,
  address TEXT,
  opening_balance REAL NOT NULL DEFAULT 0,
  active  INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS purchases (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL DEFAULT 'purchase',   -- purchase | return
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  outlet_id   INTEGER NOT NULL DEFAULT 1,
  bill_no     TEXT,
  bill_date   TEXT NOT NULL,
  po_id       INTEGER,
  return_of   INTEGER,
  subtotal    REAL NOT NULL DEFAULT 0,
  tax         REAL NOT NULL DEFAULT 0,
  total       REAL NOT NULL DEFAULT 0,
  paid        REAL NOT NULL DEFAULT 0,
  due_date    TEXT,
  notes       TEXT,
  created_by  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  void        INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS purchase_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  qty         REAL NOT NULL,
  rate        REAL NOT NULL,
  tax_rate    REAL NOT NULL DEFAULT 0,
  tax         REAL NOT NULL DEFAULT 0,
  amount      REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS supplier_payments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  purchase_id INTEGER REFERENCES purchases(id) ON DELETE SET NULL,
  amount      REAL NOT NULL,
  method      TEXT NOT NULL DEFAULT 'bank',
  ref         TEXT,
  paid_on     TEXT NOT NULL,
  outlet_id   INTEGER,
  created_by  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS purchase_orders (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id   INTEGER NOT NULL REFERENCES suppliers(id),
  outlet_id     INTEGER NOT NULL DEFAULT 1,
  status        TEXT NOT NULL DEFAULT 'raised',   -- raised | approved | partial | received | cancelled
  expected_on   TEXT,
  notes         TEXT,
  raised_by     TEXT,
  approved_by   TEXT,
  approved_at   TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS po_items (
  po_id        INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  material_id  INTEGER NOT NULL REFERENCES materials(id),
  qty          REAL NOT NULL,
  rate         REAL NOT NULL DEFAULT 0,
  received_qty REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS material_transfers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  from_outlet INTEGER NOT NULL,
  to_outlet   INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'sent',  -- sent | received | cancelled
  value       REAL NOT NULL DEFAULT 0,
  notes       TEXT,
  sent_by     TEXT,
  sent_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  received_by TEXT,
  received_at TEXT
);
CREATE TABLE IF NOT EXISTS transfer_items (
  transfer_id  INTEGER NOT NULL REFERENCES material_transfers(id) ON DELETE CASCADE,
  material_id  INTEGER NOT NULL REFERENCES materials(id),
  qty_sent     REAL NOT NULL,
  qty_received REAL,
  rate         REAL NOT NULL DEFAULT 0
);
`);
for (const t of ['expenses', 'material_moves']) {
  db.exec(`CREATE TRIGGER IF NOT EXISTS ${t}_business_day AFTER INSERT ON ${t} WHEN NEW.business_date IS NULL
    BEGIN UPDATE ${t} SET business_date = (SELECT date FROM business_days ORDER BY id DESC LIMIT 1) WHERE id = NEW.id; END`);
}
db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('expense_categories', ?)").run('Raw materials\nGas & fuel\nSalaries & wages\nRent\nElectricity\nRepairs\nTransport\nCleaning\nPackaging\nMarketing\nWithdrawal (owner)\nOther');
db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('platforms', ?)").run('');   // each bakery adds its own, with their commission

// ---------- New workflow (docs/business-rules.md, 2 Nov 2026) ----------
addColumn('payments', 'role', 'TEXT');                 // R1: the role the person used
addColumn('orders', 'role', 'TEXT');
addColumn('orders', 'refund_due', 'REAL NOT NULL DEFAULT 0');   // R24, R34: owed back to the guest; the cashier pays it out
addColumn('held_carts', 'deleted_at', 'TEXT');         // R5: a deleted held bill stays on record
addColumn('held_carts', 'deleted_by', 'TEXT');
addColumn('held_carts', 'delete_reason', 'TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS material_indents (  -- R53: what the production manager needs from stores
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  outlet_id  INTEGER NOT NULL REFERENCES outlets(id),
  status     TEXT NOT NULL DEFAULT 'open',              -- open | partial | filled | cancelled
  needed_on  TEXT,
  notes      TEXT,
  raised_by  TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS material_indent_items (
  indent_id   INTEGER NOT NULL REFERENCES material_indents(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  qty         REAL NOT NULL,
  qty_sent    REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (indent_id, material_id)
)`);
addColumn('material_transfers', 'indent_id', 'INTEGER REFERENCES material_indents(id)');
// R61 to R67: the stores and purchasing module.
addColumn('materials', 'brand', 'TEXT');
addColumn('materials', 'item', 'TEXT');
addColumn('materials', 'purchase_unit', 'TEXT');
addColumn('materials', 'units_per_purchase', 'REAL NOT NULL DEFAULT 1');
addColumn('materials', 'danger_level', 'REAL NOT NULL DEFAULT 0');
addColumn('materials', 'supplier1_id', 'INTEGER');
addColumn('materials', 'supplier2_id', 'INTEGER');
addColumn('suppliers', 'is_local', 'INTEGER NOT NULL DEFAULT 0');
addColumn('suppliers', 'is_daily', 'INTEGER NOT NULL DEFAULT 0');
addColumn('suppliers', 'confirmed', 'INTEGER NOT NULL DEFAULT 1');   // existing suppliers count as confirmed; new ones start at 0
addColumn('purchase_orders', 'cartage', 'REAL NOT NULL DEFAULT 0');
addColumn('purchase_orders', 'approval_reason', 'TEXT');
addColumn('po_items', 'tax_rate', 'REAL NOT NULL DEFAULT 0');
addColumn('po_items', 'entered_qty', 'REAL');
addColumn('po_items', 'entered_unit', 'TEXT');
addColumn('po_items', 'entered_rate', 'REAL');
addColumn('purchases', 'cartage', 'REAL NOT NULL DEFAULT 0');
addColumn('purchases', 'route', 'TEXT');           // po | urgent | daily | local | unlisted | direct; empty on bills from before R63
addColumn('purchases', 'urgent_reason', 'TEXT');
addColumn('purchases', 'review_status', 'TEXT');   // pending | reviewed
addColumn('purchases', 'review_reason', 'TEXT');
addColumn('purchases', 'reviewed_by', 'TEXT');
addColumn('purchases', 'reviewed_at', 'TEXT');
addColumn('purchases', 'review_note', 'TEXT');
addColumn('purchases', 'off_list', 'INTEGER NOT NULL DEFAULT 0');
addColumn('purchases', 'extra_value', 'REAL NOT NULL DEFAULT 0');
addColumn('purchase_items', 'prev_rate', 'REAL');
addColumn('purchase_items', 'entered_qty', 'REAL');
addColumn('purchase_items', 'entered_unit', 'TEXT');
addColumn('purchase_items', 'entered_rate', 'REAL');
db.exec(`CREATE TABLE IF NOT EXISTS stock_audits (   -- R66: the month-end count of one location
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  outlet_id    INTEGER NOT NULL REFERENCES outlets(id),
  month        TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'counting',       -- counting | reasons | waiting | approved | reopened
  started_by   TEXT,
  started_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  submitted_by TEXT,
  submitted_at TEXT,
  approved_by  TEXT,
  approved_at  TEXT,
  owner_note   TEXT,
  UNIQUE (outlet_id, month)
);
CREATE TABLE IF NOT EXISTS stock_audit_items (
  audit_id    INTEGER NOT NULL REFERENCES stock_audits(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  system_qty  REAL NOT NULL,
  counted_qty REAL,
  diff_qty    REAL,
  rate        REAL,
  diff_value  REAL,
  reason      TEXT,
  PRIMARY KEY (audit_id, material_id)
)`);
for (const [k, v] of [['po_approval_limit', '500'], ['po_required', '1'], ['audit_reason_above', '200'], ['po_terms', '']]) db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(k, v);
if (!db.prepare('SELECT 1 FROM suppliers WHERE is_local = 1').get()) db.prepare("INSERT INTO suppliers (name, is_local, confirmed) VALUES ('Local market', 1, 1)").run();
// R3: a walk-in bill starts as an estimate. It is not a sale: the invoice, KOTs and stock come when the cashier collects or accepts it.
db.exec(`CREATE TABLE IF NOT EXISTS estimates (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  outlet_id     INTEGER NOT NULL DEFAULT 1,
  business_date TEXT NOT NULL,
  estimate_no   INTEGER NOT NULL,                -- from 1 each business day per outlet, kept if it is returned and sent again
  status        TEXT NOT NULL DEFAULT 'open',    -- open | returned | converted | voided
  kind          TEXT NOT NULL DEFAULT 'normal',  -- normal | due | comp
  body          TEXT NOT NULL,                   -- what the biller sent, frozen, without any PIN
  preview       TEXT NOT NULL,                   -- the bill as it will read
  stock         TEXT NOT NULL DEFAULT '[]',      -- JSON [{product_id, qty}] reserved while open
  total         REAL NOT NULL DEFAULT 0,
  auto_offer    INTEGER NOT NULL DEFAULT 0,
  taken_by      TEXT,
  approved_by   TEXT,
  order_id      INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  decided_by    TEXT,
  decided_at    TEXT,
  reason        TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE (outlet_id, business_date, estimate_no)
)`);
addColumn('held_carts', 'from_estimate_id', 'INTEGER');
addColumn('orders', 'estimate_id', 'INTEGER');
addColumn('orders', 'accepted_by', 'TEXT');
// R37: a KOT stopped by a void; a kitchen section's own network printer, and whether it last failed.
addColumn('kots', 'voided_at', 'TEXT');
addColumn('kots', 'print_error', 'TEXT');
addColumn('kitchen_counters', 'printer', 'TEXT');
for (const f of ['tables', 'bundles', 'timeclock']) db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(`feature_${f}`, '1');   // R60
