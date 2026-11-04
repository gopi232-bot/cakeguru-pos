import { DatabaseSync } from 'node:sqlite';
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { dbPath, uploadsDir } from './paths.js';

export { uploadsDir };
export const db = new DatabaseSync(dbPath);
// busy_timeout lets the command-line scripts work while the app is running.
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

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

// Columns added after the first release: add them to databases created earlier.
function addColumn(table, column, def) {
  const has = db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column);
  if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
}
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

export function hashPin(pin) {
  const salt = randomBytes(8).toString('hex');
  return `${salt}:${scryptSync(String(pin), salt, 32).toString('hex')}`;
}
export const sha256 = v => createHash('sha256').update(String(v)).digest('hex');
// One-time code that turns a browser into a trusted staff device (shown in Staff → Devices or by `npm run device-code`).
export function createDeviceCode(createdBy, minutes = 30) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // 32 symbols: no 0/O or 1/I mix-ups, and bytes map evenly
  const raw = [...randomBytes(12)].map(b => A[b % A.length]).join('');
  db.prepare("DELETE FROM device_codes WHERE expires < datetime('now','localtime')").run();
  db.prepare("INSERT INTO device_codes (code_hash, created_by, expires) VALUES (?, ?, datetime('now','localtime', ?))").run(sha256(raw), createdBy, `+${minutes} minutes`);
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
}

// Deterministic key for a PIN (keyed with a per-install secret), used to look staff up by PIN.
export function pinKey(pin) {
  const secret = db.prepare("SELECT value FROM settings WHERE key = 'pin_secret'").get()?.value;
  if (!secret) throw new Error('PIN secret missing');
  return createHmac('sha256', secret).update(String(pin)).digest('hex');
}
export function checkPin(pin, stored) {
  if (!pin || !stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const got = scryptSync(String(pin), salt, 32);
  return timingSafeEqual(got, Buffer.from(hash, 'hex'));
}

const isEmpty = db.prepare('SELECT COUNT(*) AS n FROM settings').get().n === 0;
if (isEmpty) seed();
// Seeded separately so databases created before these features existed get them too.
if (db.prepare('SELECT COUNT(*) AS n FROM cake_templates').get().n === 0) seedCakes();
if (db.prepare('SELECT COUNT(*) AS n FROM departments').get().n === 0) seedDepartments();
// Demo bundles only go into a brand-new database, never into a bakery's real menu.
if (isEmpty) seedBundles();
if (isEmpty) seedRulesDemo();
// Demo shelf lives on a brand-new database: pastries 1 day, slices and bread 2, cookies a week.
if (isEmpty) {
  const life = db.prepare('UPDATE products SET shelf_life_days = ? WHERE category = ? AND track_stock = 1');
  for (const [cat, days] of [['Pastries', 1], ['Cake Slices', 2], ['Breads', 2], ['Cookies', 7]]) life.run(days, cat);
  const d = n => { const x = new Date(); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  for (const p of db.prepare('SELECT id, stock, shelf_life_days FROM products WHERE shelf_life_days IS NOT NULL AND stock > 0').all()) {
    db.prepare('INSERT INTO stock_batches (product_id, qty_left, made_on, expires_on, source) VALUES (?, ?, ?, ?, ?)').run(p.id, p.stock, d(0), d(p.shelf_life_days), 'count');
  }
}

// Settings added after the first release, filled in for existing databases too.
{
  const add = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries({
    deposit_required_pct: '25',   // below this an order stays a quote
    closed_weekdays: '',          // e.g. "1" = closed Mondays, "0,1" = Sun & Mon
    next_day_cutoff: '18:00',     // after this, tomorrow's orders need a manager
    upi_id: '',
    upi_name: '',
    public_url: '',
    wholesale_lead_days: '3',       // standing orders become real orders this many days ahead
    wholesale_lock_time: '13:00',   // wholesale orders lock at this time the day before delivery
    wholesale_terms_days: '15',     // default invoice terms
    wholesale_auto_generate: '1',
    auto_lock_minutes: '10',
    gst_split: 'cgst_sgst',         // cgst_sgst (within the state) | igst
    smtp_host: '', smtp_port: '587', smtp_secure: '0', smtp_user: '', smtp_pass: '', smtp_from: '',
    online_enabled: '1',            // online shop takes orders
    online_payment: 'deposit',      // deposit | full | none (pay at pickup)
    online_delivery: '1',           // offer delivery zones online
    online_message: '',             // banner on the shop
    require_trusted_device: '1',    // staff sign-in only on set-up devices…
    trust_local_network: '1',       // …or from the shop's own network
    backup_time: '23:30',
    backup_keep: '14',
    backup_dir: '',                 // extra copy, e.g. a OneDrive / Google Drive folder
    day_rollover_time: '05:00',
    state_code: '',                 // two-digit GST state code of the bakery, e.g. 29 for Karnataka
    default_hsn: '1905',            // bread, cakes, pastries and biscuits
    razorpay_key_id: '',            // rzp_live_… or rzp_test_…; empty = no online payment
    razorpay_key_secret: '',
    razorpay_webhook_secret: '',
    whatsapp_token: '',             // WhatsApp Cloud API access token (Meta); empty = WhatsApp off
    whatsapp_phone_id: '',          // the sending number's Phone number ID
    whatsapp_lang: 'en',            // language code of the approved templates
    wa_events: 'confirmed,payment_link,paid,ready,reminder',
    wa_reminder_time: '18:00',      // pickup / delivery reminders go out at this time the day before
    wa_reminder_last: '',
    android_staff_package: '',      // Play Store package names, e.g. in.yourbakery.staff
    android_shop_package: '',
    android_cert_sha256: '',        // signing-key fingerprints from Play Console, one per line     // late sales stop and the next day must be started after this time
    eod_maker_checker: '1',         // a different manager must approve the End of Day
    waste_reasons: 'Unsold at close\nExpired / stale\nDamaged\nQuality issue\nSample / tasting',
  })) add.run(k, v);
  add.run('pin_secret', randomBytes(32).toString('hex'));
  // Default PIN 1234 until the owner changes it in Settings.
  add.run('manager_pin_hash', hashPin('1234'));
}

// One-time move to menus and delivery addresses: keeps the old per-product wholesale prices
// and the account's single address, so existing accounts are priced exactly as before.
if (db.prepare('SELECT COUNT(*) AS n FROM wholesale_menus').get().n === 0) {
  tx(() => {
    const menu = Number(db.prepare("INSERT INTO wholesale_menus (name, sort) VALUES ('General wholesale', 0)").run().lastInsertRowid);
    const item = db.prepare('INSERT INTO menu_items (menu_id, product_id, price) VALUES (?, ?, ?)');
    for (const p of db.prepare("SELECT id, wholesale_price FROM products WHERE wholesale_price IS NOT NULL AND kind = 'standard'").all()) item.run(menu, p.id, p.wholesale_price);
    const assign = db.prepare('INSERT OR IGNORE INTO customer_menus (customer_id, menu_id) VALUES (?, ?)');
    for (const c of db.prepare("SELECT id FROM customers WHERE type = 'wholesale'").all()) assign.run(c.id, menu);
    const addr = db.prepare("INSERT INTO customer_addresses (customer_id, label, address) VALUES (?, 'Main', ?)");
    for (const c of db.prepare(`SELECT id, address FROM customers c WHERE type = 'wholesale' AND COALESCE(address,'') != ''
        AND NOT EXISTS (SELECT 1 FROM customer_addresses a WHERE a.customer_id = c.id)`).all()) addr.run(c.id, c.address);
  });
  if (isEmpty) seedWholesaleDemo();
}
// First staff accounts. The old shared manager PIN becomes the Owner's PIN, so it keeps working.
if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0) {
  tx(() => {
    const legacy = db.prepare("SELECT value FROM settings WHERE key = 'manager_pin_hash'").get()?.value || hashPin('1234');
    db.prepare("INSERT INTO users (name, roles, legacy_pin_hash) VALUES ('Owner', 'admin,wholesale', ?)").run(legacy);
    if (isEmpty) {
      const add = db.prepare('INSERT INTO users (name, roles, pin_key) VALUES (?, ?, ?)');
      add.run('Meera', 'manager,biller', pinKey('2222'));
      add.run('Ravi', 'biller', pinKey('1111'));
      add.run('Kavya', 'cashier', pinKey('5555'));
      add.run('Sam', 'biller,wholesale', pinKey('3333'));
      add.run('Arjun (dishes)', '', pinKey('4444'));
      add.run('Nisha (decorator)', 'kitchen', pinKey('6666'));
    }
  });
}

// Standing orders from before delivery addresses existed go to the account's first address.
db.exec(`UPDATE standing_orders SET address_id = (SELECT id FROM customer_addresses a WHERE a.customer_id = standing_orders.customer_id ORDER BY id LIMIT 1)
  WHERE address_id IS NULL AND EXISTS (SELECT 1 FROM customer_addresses a WHERE a.customer_id = standing_orders.customer_id)`);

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

function seed() {
  const setting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries({
    bakery_name: 'Cake Guru',
    address: '',
    phone: '',
    gstin: '',
    currency: '₹',
    tax_rate: '5',
    receipt_footer: 'Thank you! Come back soon.',
    deposit_pct: '50',
    pickup_windows: '09:00-10:00\n10:00-11:00\n11:00-12:00\n12:00-13:00\n13:00-14:00\n14:00-15:00\n15:00-16:00\n16:00-17:00\n17:00-18:00\n18:00-19:00\n19:00-20:00',
    storage_spots: 'Counter shelf\nRack A\nRack B\nRack C\nCake fridge\nWalk-in',
    delivery_charges: 'Within 5 km|50\n5–10 km|100\n10–20 km|200',
    staff_names: 'Owner\nCounter 1\nCounter 2',
    loyalty_enabled: '1',
    loyalty_spend_per_point: '10',
    loyalty_reward_points: '100',
    loyalty_reward_value: '50',
  })) setting.run(k, v);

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

export const getSettings = () =>
  Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map(r => [r.key, r.value]));

// Re-entrant: a tx() inside another becomes a savepoint, so helpers can be all-or-nothing on
// their own and still roll back with whatever called them.
// (The depth lives on the function because seeding calls tx() before this line runs.)
export function tx(fn) {
  const depth = tx.depth || 0;
  const sp = depth ? `sp${depth}` : null;
  db.exec(sp ? `SAVEPOINT ${sp}` : 'BEGIN');
  tx.depth = depth + 1;
  try {
    const result = fn();
    tx.depth = depth;
    db.exec(sp ? `RELEASE ${sp}` : 'COMMIT');
    return result;
  } catch (err) {
    tx.depth = depth;
    db.exec(sp ? `ROLLBACK TO ${sp}; RELEASE ${sp}` : 'ROLLBACK');
    throw err;
  }
}

// ---------- Outlets: several shops and a central kitchen in one installation ----------
// Everything that existed before becomes outlet 1 ("Main shop"), so a single shop works as before.
db.exec(`
CREATE TABLE IF NOT EXISTS outlets (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  code          TEXT,
  kind          TEXT NOT NULL DEFAULT 'shop',          -- shop | kitchen
  address       TEXT,
  phone         TEXT,
  supplied_by   INTEGER REFERENCES outlets(id) ON DELETE SET NULL,   -- the kitchen that fills its indents
  online_pickup INTEGER NOT NULL DEFAULT 1,            -- offered as a pickup point in the online shop
  active        INTEGER NOT NULL DEFAULT 1,
  sort          INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS outlet_stock (
  outlet_id  INTEGER NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  stock      REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (outlet_id, product_id)
);
-- An outlet's menu: no row = sold at the product's normal price.
CREATE TABLE IF NOT EXISTS outlet_products (
  outlet_id  INTEGER NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  active     INTEGER NOT NULL DEFAULT 1,
  price      REAL,
  par        REAL,                                     -- stock to hold at the start of a day
  PRIMARY KEY (outlet_id, product_id)
);
CREATE TABLE IF NOT EXISTS dispatch_slots (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kitchen_id    INTEGER NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  dispatch_time TEXT,
  cutoff_time   TEXT NOT NULL DEFAULT '20:00',
  cutoff_days   INTEGER NOT NULL DEFAULT 1,              -- indents close this many days before delivery, at cutoff_time
  active        INTEGER NOT NULL DEFAULT 1,
  sort          INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS indents (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  outlet_id     INTEGER NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
  kitchen_id    INTEGER NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
  slot_id       INTEGER REFERENCES dispatch_slots(id) ON DELETE SET NULL,
  date          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'draft',         -- draft | submitted | dispatched | received | cancelled
  note          TEXT,
  late_ok_by    TEXT,                                  -- manager who allowed it after the cut-off
  created_by    TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  submitted_by  TEXT, submitted_at  TEXT,
  dispatched_by TEXT, dispatched_at TEXT,
  received_by   TEXT, received_at   TEXT
);
CREATE TABLE IF NOT EXISTS indent_items (
  indent_id      INTEGER NOT NULL REFERENCES indents(id) ON DELETE CASCADE,
  product_id     INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  qty_requested  REAL NOT NULL DEFAULT 0,
  qty_dispatched REAL,
  qty_received   REAL,
  PRIMARY KEY (indent_id, product_id)
);
`);
if (!db.prepare('SELECT 1 FROM outlets').get()) db.prepare("INSERT INTO outlets (id, name, code, kind) VALUES (1, 'Main shop', 'MAIN', 'shop')").run();
for (const t of ['orders', 'drawer_sessions', 'stock_movements', 'stock_batches', 'time_entries']) addColumn(t, 'outlet_id', 'INTEGER NOT NULL DEFAULT 1');
addColumn('sessions', 'outlet_id', 'INTEGER');
addColumn('devices', 'outlet_id', 'INTEGER');
addColumn('users', 'home_outlet', 'INTEGER');
db.exec('CREATE INDEX IF NOT EXISTS idx_orders_outlet ON orders(outlet_id, pickup_date)');
if (!db.prepare('SELECT 1 FROM outlet_stock').get()) db.exec('INSERT OR IGNORE INTO outlet_stock (outlet_id, product_id, stock) SELECT 1, id, stock FROM products');
db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('wholesale_outlet_id', '1')").run();

// Business days become per outlet: rebuild the table once with UNIQUE (outlet_id, date).
const stampTriggers = ['orders_business_day', 'payments_business_day', 'drawer_sessions_business_day', 'stock_movements_business_day', 'payments_to_drawer'];
if (!/outlet_id/.test(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'business_days'").get().sql)) {
  for (const t of stampTriggers) db.exec(`DROP TRIGGER IF EXISTS ${t}`);
  db.exec(`PRAGMA foreign_keys = OFF;
    BEGIN;
    CREATE TABLE business_days_new (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      outlet_id     INTEGER NOT NULL DEFAULT 1 REFERENCES outlets(id),
      date          TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'open',
      opened_by     TEXT,
      opened_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      opening_float REAL,
      prepared_by   TEXT,
      prepared_at   TEXT,
      eod           TEXT,
      closed_by     TEXT,
      closed_at     TEXT,
      summary       TEXT,
      UNIQUE (outlet_id, date)
    );
    INSERT INTO business_days_new (id, outlet_id, date, status, opened_by, opened_at, opening_float, prepared_by, prepared_at, eod, closed_by, closed_at, summary)
      SELECT id, 1, date, status, opened_by, opened_at, opening_float, prepared_by, prepared_at, eod, closed_by, closed_at, summary FROM business_days;
    DROP TABLE business_days;
    ALTER TABLE business_days_new RENAME TO business_days;
    COMMIT;
    PRAGMA foreign_keys = ON;`);
}
// Stamps follow the outlet: an order's own outlet, a payment's order's outlet, a drawer's or movement's outlet.
for (const t of stampTriggers) db.exec(`DROP TRIGGER IF EXISTS ${t}`);
const dayOf = o => `(SELECT date FROM business_days WHERE outlet_id = ${o} ORDER BY id DESC LIMIT 1)`;
const lateOf = o => `COALESCE((SELECT status != 'open' FROM business_days WHERE outlet_id = ${o} ORDER BY id DESC LIMIT 1), 0)`;
for (const [t, o] of [['orders', 'NEW.outlet_id'], ['payments', '(SELECT outlet_id FROM orders WHERE id = NEW.order_id)'],
  ['drawer_sessions', 'NEW.outlet_id'], ['stock_movements', 'NEW.outlet_id']]) {
  db.exec(`CREATE TRIGGER ${t}_business_day AFTER INSERT ON ${t} WHEN NEW.business_date IS NULL
    BEGIN
      UPDATE ${t} SET business_date = ${dayOf(o)}, late = ${lateOf(o)} WHERE id = NEW.id;
    END`);
}
db.exec(`CREATE TRIGGER payments_to_drawer AFTER INSERT ON payments
  WHEN NEW.method != 'credit' AND NEW.drawer_session_id IS NULL
  BEGIN
    UPDATE payments SET drawer_session_id = (SELECT id FROM drawer_sessions WHERE closed_at IS NULL
      AND outlet_id = (SELECT outlet_id FROM orders WHERE id = NEW.order_id) ORDER BY id DESC LIMIT 1) WHERE id = NEW.id;
  END`);

// ---------- Dashboard sign-in ----------
// Owners, managers and wholesale staff sign in to the dashboard with an email or phone and a password
// (optionally a one-time code from an authenticator app). The POS keeps PIN sign-in on trusted devices.
addColumn('users', 'login', 'TEXT');
addColumn('users', 'password_hash', 'TEXT');
addColumn('users', 'totp_secret', 'TEXT');
addColumn('users', 'totp_on', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'totp_last', 'INTEGER');                              // last code step used (no replays)
addColumn('sessions', 'app', "TEXT NOT NULL DEFAULT 'pos'");            // pos | dash
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_login ON users(login) WHERE login IS NOT NULL');

// An email (lower-cased) or a 10-digit Indian mobile number; null if it is neither.
export function normLogin(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (s.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 120 ? s : null;
  const d = s.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  return /^\d{10}$/.test(d) ? d : null;
}
export function setPassword(userId, password) {
  password = String(password ?? '');
  if (password.length < 8) throw Object.assign(new Error('Password must be at least 8 characters'), { status: 400 });
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPin(password), userId);
}

// ---------- Prices that include GST ----------
// With prices_include_tax on, a price is what the customer pays and GST is worked out from inside it.
// Each order keeps the mode it was made in, so older orders and reports stay right.
addColumn('orders', 'tax_inclusive', 'INTEGER NOT NULL DEFAULT 0');
db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('prices_include_tax', '0')").run();

// ---------- Discount codes, due bills, complimentary bills ----------
// Only the owner creates discount codes; the till can apply nothing else. A code can ask for a staff mobile number.
db.exec(`CREATE TABLE IF NOT EXISTS discount_codes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  code         TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  pct          REAL NOT NULL,
  needs_mobile INTEGER NOT NULL DEFAULT 0,
  active       INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
)`);
if (!db.prepare("SELECT 1 FROM settings WHERE key = 'discount_codes_seeded'").get()) {
  db.prepare("INSERT OR IGNORE INTO discount_codes (code, name, pct, needs_mobile) VALUES ('STAFF', 'Staff discount', 10, 1)").run();
  db.prepare("INSERT INTO settings (key, value) VALUES ('discount_codes_seeded', '1')").run();
}
addColumn('orders', 'discount_code', 'TEXT');
addColumn('orders', 'discount_pct', 'REAL');
addColumn('orders', 'discount_ref', 'TEXT');                 // staff mobile for a staff discount
addColumn('orders', 'discount_ref_name', 'TEXT');            // the staff member with that mobile, when known
addColumn('orders', 'bill_kind', "TEXT NOT NULL DEFAULT 'normal'");   // normal | due | comp
addColumn('orders', 'bill_name', 'TEXT');
addColumn('orders', 'bill_phone', 'TEXT');
addColumn('orders', 'comp_reason', 'TEXT');
db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('comp_daily_limit', '0')").run();

// ---------- Cake order form ----------
// A custom cake is ordered on one form: flavour rows from a price list (name, weight and egg/eggless in the
// name, price per unit), add-ons charged fixed, per unit of cake or at a price typed in, and an album of designs.
db.exec(`CREATE TABLE IF NOT EXISTS cake_flavours (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  name   TEXT NOT NULL,
  price  REAL NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  sort   INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cake_addons (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  name     TEXT NOT NULL,
  charge   TEXT NOT NULL DEFAULT 'fixed',      -- fixed | per_unit (× cake quantity) | dynamic (price typed per order)
  price    REAL NOT NULL DEFAULT 0,
  unit     TEXT,
  gst_rate REAL NOT NULL DEFAULT 5,
  active   INTEGER NOT NULL DEFAULT 1,
  sort     INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cake_album (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  category   TEXT NOT NULL DEFAULT '',
  name       TEXT NOT NULL DEFAULT '',
  photo      TEXT NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
)`);
// Cake orders move punched → inprocess (allocated to the kitchen) → ready (prepared) → fulfilled (delivered).
addColumn('orders', 'stage', 'TEXT');
addColumn('cake_flavours', 'eggless_price', 'REAL');  // R17a: its own eggless rate; empty means it isn't made eggless
addColumn('orders', 'kitchen_by', 'TEXT');
addColumn('orders', 'cashier_pending', 'INTEGER NOT NULL DEFAULT 0');   // R2: sent by a biller, waiting for the cashier to collect           // 'YYYY-MM-DD HH:MM' the kitchen must finish by
addColumn('orders', 'order_taken_by', 'TEXT');       // the staff member who took the order (may differ from who keyed it)
addColumn('orders', 'recipient_name', 'TEXT');
addColumn('orders', 'recipient_phone', 'TEXT');
addColumn('orders', 'delivery_note', 'TEXT');
// The chef making a cake: they pick it up themselves, or a manager assigns it.
addColumn('orders', 'chef_id', 'INTEGER');
// The advance agreed when a cake order is booked; the cashier collects it, and only then does it go to the kitchen.
addColumn('orders', 'advance_due', 'REAL');
addColumn('orders', 'chef', 'TEXT');
addColumn('orders', 'chef_at', 'TEXT');
// R25: the photo of the finished cake, taken before it can be marked prepared; what the kitchen adds to the album can carry a minimum order.
addColumn('orders', 'prepared_photo', 'TEXT');
// R27: when and by whom a prepared cake's final weight and add-ons were settled.
addColumn('orders', 'cake_settled_at', 'TEXT');
addColumn('orders', 'cake_settled_by', 'TEXT');
addColumn('cake_album', 'min_qty', 'REAL');
// Bills: walk-in totals rounded to the rupee (the difference kept as round_off), and how often the bill was printed,
// so reprints say "Duplicate Copy". The bill header can carry the company's legal name and FSSAI licence.
// Sweets and savouries sold loose: the price is per kg and the till asks for the weight (0.100 kg).
addColumn('products', 'by_weight', 'INTEGER NOT NULL DEFAULT 0');
addColumn('orders', 'round_off', 'REAL NOT NULL DEFAULT 0');
addColumn('orders', 'bill_prints', 'INTEGER NOT NULL DEFAULT 0');
for (const [k, v] of [['round_off', '0'], ['legal_name', ''], ['fssai', '']]) db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(k, v);

// ---------- Live kitchen: counters, KOTs, invoice numbers and tables ----------
// Categories made to order belong to a kitchen counter (ice-cream counter, pizza counter…). Every bill with
// their items prints one KOT per counter, numbered from 1 each business day per outlet. Dine-in tables are
// tabs: each round sent to the kitchen prints KOTs for its new items only, and the bill is made at the end.
// Held bills: a cart parked at the till so the biller can serve someone else and finish it later, on any till of the outlet.
// Resuming takes the bill off the list, so two tills cannot both finish it.
db.exec(`CREATE TABLE IF NOT EXISTS held_carts (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  outlet_id INTEGER NOT NULL DEFAULT 1 REFERENCES outlets(id),
  label     TEXT NOT NULL,
  cart      TEXT NOT NULL,                   -- the till's cart as JSON
  items     INTEGER NOT NULL DEFAULT 0,
  total     REAL NOT NULL DEFAULT 0,
  held_by   TEXT,
  held_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
)`);

db.exec(`CREATE TABLE IF NOT EXISTS kitchen_counters (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  categories TEXT NOT NULL DEFAULT '[]',     -- JSON list of product categories this counter makes
  active     INTEGER NOT NULL DEFAULT 1,
  sort       INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS tabs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  outlet_id   INTEGER NOT NULL DEFAULT 1 REFERENCES outlets(id),
  label       TEXT NOT NULL,                 -- the table, e.g. T4
  status      TEXT NOT NULL DEFAULT 'open',  -- open | billed | void
  opened_by   TEXT,
  opened_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  order_id    INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  closed_by   TEXT,
  closed_at   TEXT,
  void_reason TEXT
);
CREATE TABLE IF NOT EXISTS tab_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tab_id      INTEGER NOT NULL REFERENCES tabs(id) ON DELETE CASCADE,
  product_id  INTEGER REFERENCES products(id) ON DELETE SET NULL,
  name        TEXT NOT NULL,
  qty         REAL NOT NULL,
  unit_price  REAL NOT NULL,
  details     TEXT,
  note        TEXT,
  round       INTEGER NOT NULL DEFAULT 1,
  added_by    TEXT,
  added_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  void        INTEGER NOT NULL DEFAULT 0,
  void_by     TEXT,
  void_reason TEXT
);
CREATE TABLE IF NOT EXISTS kots (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  outlet_id     INTEGER NOT NULL DEFAULT 1,
  business_date TEXT NOT NULL,
  kot_no        INTEGER NOT NULL,
  counter_id    INTEGER REFERENCES kitchen_counters(id) ON DELETE SET NULL,
  counter_name  TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'new',   -- new | cancel
  order_id      INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  tab_id        INTEGER REFERENCES tabs(id) ON DELETE SET NULL,
  round         INTEGER,
  table_label   TEXT,
  items         TEXT NOT NULL,                 -- JSON [{name, qty, note, details}]
  taken_by      TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE (outlet_id, business_date, kot_no)
);
CREATE INDEX IF NOT EXISTS idx_kots_order ON kots(order_id);
CREATE INDEX IF NOT EXISTS idx_kots_tab ON kots(tab_id);
CREATE INDEX IF NOT EXISTS idx_tab_items ON tab_items(tab_id)`);
// Invoice numbers: 26-27/GN/10/0001 = financial year / outlet short code / month / running number for that month and outlet.
addColumn('orders', 'invoice_no', 'TEXT');
addColumn('orders', 'invoice_month', 'TEXT');        // 'YYYY-MM' the number belongs to
addColumn('orders', 'invoice_seq', 'INTEGER');
addColumn('orders', 'tab_id', 'INTEGER');
addColumn('orders', 'table_label', 'TEXT');
// Who cancelled a bill, when and why (for the cancelled-bills report).
addColumn('orders', 'cancelled_at', 'TEXT');
addColumn('orders', 'cancelled_by', 'TEXT');
addColumn('orders', 'cancel_reason', 'TEXT');
// Roles and rights: admins don't record sales (an admin who must bill is given the Biller role on purpose).
// (This once also turned "cashier" into "biller"; Cashier is a role of its own again since R2.)
addColumn('users', 'rights', 'TEXT');
addColumn('users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');   // set when someone else chose the password
db.exec(`CREATE TABLE IF NOT EXISTS staff_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, at TEXT NOT NULL DEFAULT (datetime('now','localtime')), by TEXT, what TEXT NOT NULL)`);
if (db.prepare("SELECT value FROM settings WHERE key = 'roles_v2'").get()?.value !== '1') {
  db.exec('BEGIN');
  for (const u of db.prepare('SELECT id, roles FROM users').all()) {
    let roles = String(u.roles || '').split(',').filter(Boolean);
    if (roles.includes('admin')) roles = roles.filter(r => r !== 'biller');
    const next = [...new Set(roles)].join(',');
    if (next !== u.roles) {
      db.prepare('UPDATE users SET roles = ? WHERE id = ?').run(next, u.id);
      db.prepare('INSERT INTO staff_audit (user_id, by, what) VALUES (?, ?, ?)').run(u.id, 'System', `Roles changed for roles and rights: ${u.roles || 'none'} → ${next || 'none'}`);
    }
  }
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('roles_v2', '1')").run();
  db.exec('COMMIT');
}
// Discount codes give a % off or a flat amount off.
addColumn('discount_codes', 'kind', "TEXT NOT NULL DEFAULT 'pct'");
addColumn('discount_codes', 'amount', 'REAL');
addColumn('orders', 'discount_flat', 'REAL');
addColumn('order_items', 'note', 'TEXT');            // a kitchen note on the line, e.g. "less spicy"
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_invoice ON orders(outlet_id, invoice_month, invoice_seq)');
db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('kot_auto_print', '1')").run();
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
db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('platforms', ?)").run('Swiggy|22\nZomato|22');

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
