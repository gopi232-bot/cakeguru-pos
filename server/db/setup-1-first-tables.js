// Setup code from before numbered migrations, part 1 of 4: the first tables, wholesale, the business day. FROZEN (R142): never change it; every table change is a new file in
// server/migrations/. The parts run in order, from server/db.js, each time the app starts.
import { addColumn, db } from './open.js';

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL,
  category        TEXT NOT NULL DEFAULT 'Other',
  price           REAL NOT NULL DEFAULT 0,
  wholesale_price REAL,
  track_stock     INTEGER NOT NULL DEFAULT 1,
  stock           REAL NOT NULL DEFAULT 0,
  low_stock       REAL NOT NULL DEFAULT 5,
  active          INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS customers (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT NOT NULL,
  phone          TEXT,
  email          TEXT,
  birthday       TEXT,
  address        TEXT,
  notes          TEXT,
  type           TEXT NOT NULL DEFAULT 'retail',  -- retail | wholesale
  discount_pct   REAL NOT NULL DEFAULT 0,
  loyalty_member INTEGER NOT NULL DEFAULT 0,
  loyalty_points INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- type:   sale (walk-in, fulfilled at the till) | order (future retail) | wholesale
-- status: open -> ready -> fulfilled, or cancelled
CREATE TABLE IF NOT EXISTS orders (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  type             TEXT NOT NULL DEFAULT 'sale',
  status           TEXT NOT NULL DEFAULT 'fulfilled',
  customer_id      INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  fulfillment      TEXT NOT NULL DEFAULT 'pickup',  -- pickup | delivery
  pickup_date      TEXT,
  pickup_window    TEXT,
  delivery_address TEXT,
  delivery_charge  REAL NOT NULL DEFAULT 0,
  storage_spot     TEXT,
  subtotal         REAL NOT NULL DEFAULT 0,
  discount         REAL NOT NULL DEFAULT 0,
  points_used      INTEGER NOT NULL DEFAULT 0,
  points_earned    INTEGER NOT NULL DEFAULT 0,
  tax              REAL NOT NULL DEFAULT 0,
  total            REAL NOT NULL DEFAULT 0,
  paid             REAL NOT NULL DEFAULT 0,
  notes            TEXT,
  taken_by         TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  ready_at         TEXT,
  fulfilled_at     TEXT
);

CREATE TABLE IF NOT EXISTS order_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  name       TEXT NOT NULL,
  qty        REAL NOT NULL,
  unit_price REAL NOT NULL,
  line_total REAL NOT NULL,
  details    TEXT                          -- JSON spec for custom items (cakes); drives deco tickets
);

CREATE TABLE IF NOT EXISTS payments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  amount     REAL NOT NULL,
  method     TEXT NOT NULL,                -- cash | card | upi | other
  taken_by   TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Custom cakes: a template (e.g. "Round cakes") holds sizes; a cake is one or more tiers,
-- each tier one size with a sponge flavour per layer and a filling between layers.
CREATE TABLE IF NOT EXISTS cake_templates (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  allow_tiers INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS cake_sizes (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  template_id       INTEGER NOT NULL REFERENCES cake_templates(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  price             REAL NOT NULL DEFAULT 0,
  servings          INTEGER,
  layers            INTEGER NOT NULL DEFAULT 2,   -- finished sponge layers
  extra_layer_price REAL,                         -- NULL = extra layers not offered
  sort              INTEGER NOT NULL DEFAULT 0
);

-- Global pick lists. price is an upcharge: flavour/filling once per tier that uses it,
-- frosting per tier, decoration per tier or per cake where it is applied.
CREATE TABLE IF NOT EXISTS cake_selections (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  list   TEXT NOT NULL,                           -- flavor | filling | frosting | decoration
  name   TEXT NOT NULL,
  price  REAL NOT NULL DEFAULT 0,
  sort   INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

-- Selections a size does not offer (e.g. no red velvet in a 6-inch).
CREATE TABLE IF NOT EXISTS cake_size_exclusions (
  size_id      INTEGER NOT NULL REFERENCES cake_sizes(id) ON DELETE CASCADE,
  selection_id INTEGER NOT NULL REFERENCES cake_selections(id) ON DELETE CASCADE,
  PRIMARY KEY (size_id, selection_id)
);

CREATE TABLE IF NOT EXISTS standing_orders (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  weekday     INTEGER NOT NULL,            -- 0 = Sunday … 6 = Saturday
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  qty         REAL NOT NULL
);

-- Who makes what. A product can belong to several (e.g. cupcakes: Pastry bakes, Decorating frosts).
CREATE TABLE IF NOT EXISTS departments (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS product_departments (
  product_id    INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, department_id)
);

-- Bundles are products (kind = 'bundle') made of choice groups, e.g. "pick 6 cupcakes, at most 2 flavours".
-- price_mode: fixed (the product price) | sum (of chosen items) | sum_plus (sum + upcharge for packaging/labour)
CREATE TABLE IF NOT EXISTS bundles (
  product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  price_mode TEXT NOT NULL DEFAULT 'sum',
  upcharge   REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS bundle_groups (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  bundle_id    INTEGER NOT NULL REFERENCES bundles(product_id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  min_qty      INTEGER NOT NULL DEFAULT 1,   -- items to choose in this group
  max_qty      INTEGER NOT NULL DEFAULT 1,
  max_distinct INTEGER,                      -- most different items (NULL = any)
  min_each     INTEGER,                      -- least of each chosen item (NULL = 1)
  sort         INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS bundle_group_items (
  group_id   INTEGER NOT NULL REFERENCES bundle_groups(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, product_id)
);

-- Date ranges a product can be ordered for (pickup date must fall inside one of its seasons).
CREATE TABLE IF NOT EXISTS seasons (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS product_seasons (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  season_id  INTEGER NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, season_id)
);

-- Days no orders can be picked up or delivered (holidays, "orders full").
CREATE TABLE IF NOT EXISTS closures (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date   TEXT NOT NULL
);

-- Payment links sent to customers. Confirmed by staff until a payment gateway is connected.
CREATE TABLE IF NOT EXISTS payment_requests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  token      TEXT NOT NULL UNIQUE,
  amount     REAL NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending',   -- pending | paid | cancelled
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  paid_at    TEXT
);

-- Wholesale price lists. A menu item with a price uses it; without one, retail minus the account's %.
CREATE TABLE IF NOT EXISTS wholesale_menus (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS menu_items (
  menu_id    INTEGER NOT NULL REFERENCES wholesale_menus(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  price      REAL,
  PRIMARY KEY (menu_id, product_id)
);
CREATE TABLE IF NOT EXISTS customer_menus (
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  menu_id     INTEGER NOT NULL REFERENCES wholesale_menus(id) ON DELETE CASCADE,
  PRIMARY KEY (customer_id, menu_id)
);

-- Wholesale accounts deliver to one or more addresses, each with its own delivery charge.
CREATE TABLE IF NOT EXISTS customer_addresses (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id     INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  label           TEXT NOT NULL,
  address         TEXT NOT NULL,
  delivery_charge REAL NOT NULL DEFAULT 0
);

-- Money owed back to an account: against one invoice (applied at once) or on account (remaining > 0).
CREATE TABLE IF NOT EXISTS credits (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  order_id    INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  amount      REAL NOT NULL,
  remaining   REAL NOT NULL DEFAULT 0,
  reason      TEXT NOT NULL,
  created_by  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Staff. roles: comma list of admin, manager, biller, wholesale, kitchen, live_kitchen, dispatcher (empty = time clock only).
-- rights: JSON of the rights an admin ticked or unticked for this person, on top of their roles.
-- pin_key is an HMAC of the PIN, so PINs are unique and sign-in is a single lookup.
CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL,
  roles           TEXT NOT NULL DEFAULT '',
  pin_key         TEXT UNIQUE,
  legacy_pin_hash TEXT,
  active          INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  last_login      TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  last_seen  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
-- One row per shift. Manager edits keep who changed it and why.
CREATE TABLE IF NOT EXISTS time_entries (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  clock_in      TEXT NOT NULL,
  clock_out     TEXT,
  break_minutes REAL NOT NULL DEFAULT 0,
  break_started TEXT,
  edited_by     TEXT,
  edit_reason   TEXT
);
CREATE INDEX IF NOT EXISTS idx_time_user ON time_entries(user_id, clock_in);

-- Cash drawer: one session from opening float to the counted close (the Z report).
CREATE TABLE IF NOT EXISTS drawer_sessions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  opened_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  opened_by     TEXT,
  opening_float REAL NOT NULL DEFAULT 0,
  closed_at     TEXT,
  closed_by     TEXT,
  expected_cash REAL,
  counted_cash  REAL,
  counts        TEXT,            -- JSON {denomination: count}
  notes         TEXT
);
CREATE TABLE IF NOT EXISTS drawer_movements (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES drawer_sessions(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,      -- paid_in | paid_out
  amount     REAL NOT NULL,
  reason     TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Saved report = report kind + parameters (relative date ranges stay relative), optionally on a schedule.
CREATE TABLE IF NOT EXISTS saved_reports (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL,
  params     TEXT NOT NULL,      -- JSON
  schedule   TEXT,               -- JSON {freq, time, weekday, monthday} or NULL
  email_to   TEXT,
  next_run   TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS report_runs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  saved_report_id INTEGER REFERENCES saved_reports(id) ON DELETE SET NULL,
  name            TEXT NOT NULL,
  ran_at          TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  model           TEXT NOT NULL, -- JSON report model, rendered on demand
  emailed_to      TEXT,
  email_error     TEXT
);

-- Wholesale portal: contacts of a wholesale account sign in with email + password (set via an invite link).
CREATE TABLE IF NOT EXISTS portal_users (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id    INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  email          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash  TEXT,
  can_order      INTEGER NOT NULL DEFAULT 1,
  can_pay        INTEGER NOT NULL DEFAULT 1,
  active         INTEGER NOT NULL DEFAULT 1,
  invite_token   TEXT UNIQUE,
  invite_expires TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  last_login     TEXT
);
CREATE TABLE IF NOT EXISTS portal_sessions (
  token          TEXT PRIMARY KEY,
  portal_user_id INTEGER NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
  created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  last_seen      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Devices allowed to show the staff sign-in once the app is on the internet. Only a hash of the cookie is kept.
CREATE TABLE IF NOT EXISTS devices (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  last_seen  TEXT,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS device_codes (
  code_hash  TEXT PRIMARY KEY,
  created_by TEXT,
  expires    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_pickup ON orders(pickup_date);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);
`);

addColumn('products', 'kind', "TEXT NOT NULL DEFAULT 'standard'");   // standard | bundle
addColumn('cake_templates', 'department_id', 'INTEGER REFERENCES departments(id) ON DELETE SET NULL');
addColumn('products', 'lead_days', 'INTEGER NOT NULL DEFAULT 0');        // days' notice for a future order
addColumn('cake_templates', 'lead_days', 'INTEGER NOT NULL DEFAULT 0');
addColumn('orders', 'override_by', 'TEXT');                              // who used the manager PIN
addColumn('orders', 'override_note', 'TEXT');                            // which rules were overridden
// Wholesale
addColumn('products', 'wholesale_only', 'INTEGER NOT NULL DEFAULT 0');    // hidden from POS and retail orders
addColumn('products', 'wholesale_min_qty', 'INTEGER NOT NULL DEFAULT 1');
addColumn('products', 'wholesale_increment', 'INTEGER NOT NULL DEFAULT 1');
addColumn('customers', 'credit_limit', 'REAL');                          // NULL = no limit
addColumn('customers', 'payment_terms_days', 'INTEGER');                 // NULL = shop default
addColumn('customers', 'tax_exempt', 'INTEGER NOT NULL DEFAULT 0');
addColumn('customers', 'tax_exempt_no', 'TEXT');
addColumn('customers', 'suspended', 'INTEGER NOT NULL DEFAULT 0');
addColumn('customers', 'billing_email', 'TEXT');
addColumn('standing_orders', 'address_id', 'INTEGER REFERENCES customer_addresses(id) ON DELETE CASCADE');
addColumn('orders', 'address_id', 'INTEGER REFERENCES customer_addresses(id) ON DELETE SET NULL');
addColumn('orders', 'due_date', 'TEXT');                                 // invoice due date, set on delivery
addColumn('payments', 'note', 'TEXT');
addColumn('payments', 'credit_id', 'INTEGER REFERENCES credits(id) ON DELETE SET NULL');
addColumn('payments', 'drawer_session_id', 'INTEGER REFERENCES drawer_sessions(id) ON DELETE SET NULL');
addColumn('payments', 'finance_settled', 'INTEGER NOT NULL DEFAULT 0');   // R39: a due bill settled by finance, outside the shop's drawer and day
addColumn('products', 'online_enabled', 'INTEGER NOT NULL DEFAULT 1');   // shown in the online shop
addColumn('orders', 'public_token', 'TEXT');                             // customer's order-tracking link
addColumn('orders', 'channel', "TEXT NOT NULL DEFAULT 'staff'");         // staff | shop | portal
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_token ON orders(public_token)');
// Every real payment taken while a drawer is open belongs to that drawer (credits are allocations, not money).
db.exec(`CREATE TRIGGER IF NOT EXISTS payments_to_drawer AFTER INSERT ON payments
  WHEN NEW.method != 'credit' AND NEW.drawer_session_id IS NULL
  BEGIN
    UPDATE payments SET drawer_session_id = (SELECT id FROM drawer_sessions WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1) WHERE id = NEW.id;
  END`);

// ---------- Business day (Start of Day / End of Day) and stock movements ----------
db.exec(`
CREATE TABLE IF NOT EXISTS business_days (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  date          TEXT NOT NULL UNIQUE,
  status        TEXT NOT NULL DEFAULT 'open',          -- open | closing (prepared, awaiting approval) | closed
  opened_by     TEXT,
  opened_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  opening_float REAL,
  prepared_by   TEXT,
  prepared_at   TEXT,
  eod           TEXT,                                  -- JSON: reconciliation, leftovers, notes from the preparer
  closed_by     TEXT,
  closed_at     TEXT,
  summary       TEXT                                   -- JSON snapshot of the day at close
);
CREATE TABLE IF NOT EXISTS day_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  day_id     INTEGER NOT NULL REFERENCES business_days(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,                            -- opened | prepared | rejected | closed | reopened | order_moved | order_noshow
  by_name    TEXT,
  note       TEXT,
  data       TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS stock_movements (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id    INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,                         -- baked | received | sale | refund | waste | staff | count | adjust
  qty           REAL NOT NULL,                         -- signed: + into stock, − out of stock
  reason        TEXT,
  order_id      INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  business_date TEXT,
  late          INTEGER NOT NULL DEFAULT 0,
  created_by    TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_stock_moves ON stock_movements(product_id, id);
`);
addColumn('products', 'cost', 'REAL');                                   // optional cost price, values waste at cost
// GST per item: rate (NULL = the shop's default rate) and HSN code for GSTR-1.
addColumn('products', 'gst_rate', 'REAL');
addColumn('products', 'hsn', 'TEXT');
addColumn('cake_templates', 'gst_rate', 'REAL');
addColumn('cake_templates', 'hsn', 'TEXT');
addColumn('order_items', 'tax_rate', 'REAL');
addColumn('order_items', 'tax_amount', 'REAL');
addColumn('order_items', 'hsn', 'TEXT');
addColumn('customers', 'gstin', 'TEXT');                                  // registered buyers go in GSTR-1 B2B
// WhatsApp updates: only to customers who agreed, every message logged and sent once.
addColumn('customers', 'whatsapp_opt_in', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`CREATE TABLE IF NOT EXISTS whatsapp_messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id    INTEGER REFERENCES orders(id) ON DELETE CASCADE,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  event       TEXT NOT NULL,                 -- confirmed | payment_link | paid | ready | reminder
  ref         TEXT NOT NULL DEFAULT '',      -- makes each message unique (payment id, date…)
  to_number   TEXT NOT NULL,
  template    TEXT NOT NULL,
  params      TEXT NOT NULL,                 -- JSON array of the template's {{1}}, {{2}}…
  status      TEXT NOT NULL DEFAULT 'queued',-- queued | sent | failed
  attempts    INTEGER NOT NULL DEFAULT 0,
  error       TEXT,
  wamid       TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  sent_at     TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_once ON whatsapp_messages(order_id, event, ref);`);
// Online payment (Razorpay payment links) attached to a payment request.
addColumn('payment_requests', 'gateway_link_id', 'TEXT');
addColumn('payment_requests', 'gateway_url', 'TEXT');
addColumn('payment_requests', 'gateway_payment_id', 'TEXT');
// Expiry: products with a shelf life keep their stock in dated batches, used oldest first.
addColumn('products', 'shelf_life_days', 'INTEGER');                     // NULL = expiry not tracked; 0 = same day
db.exec(`CREATE TABLE IF NOT EXISTS stock_batches (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  qty_left   REAL NOT NULL,
  made_on    TEXT NOT NULL,
  expires_on TEXT NOT NULL,
  source     TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_batches_live ON stock_batches(product_id, expires_on) WHERE qty_left > 0;`);
for (const t of ['orders', 'payments', 'drawer_sessions']) {
  addColumn(t, 'business_date', 'TEXT');
  addColumn(t, 'late', 'INTEGER NOT NULL DEFAULT 0');                   // taken after the day was closed
}
db.exec('CREATE INDEX IF NOT EXISTS idx_payments_bday ON payments(business_date)');
db.exec('CREATE INDEX IF NOT EXISTS idx_orders_bday ON orders(business_date)');
// Everything is stamped with the latest business day; once that day is prepared or closed, it counts as a late entry.
for (const t of ['orders', 'payments', 'drawer_sessions', 'stock_movements']) {
  db.exec(`CREATE TRIGGER IF NOT EXISTS ${t}_business_day AFTER INSERT ON ${t} WHEN NEW.business_date IS NULL
    BEGIN
      UPDATE ${t} SET business_date = (SELECT date FROM business_days ORDER BY id DESC LIMIT 1),
        late = COALESCE((SELECT status != 'open' FROM business_days ORDER BY id DESC LIMIT 1), 0) WHERE id = NEW.id;
    END`);
}
