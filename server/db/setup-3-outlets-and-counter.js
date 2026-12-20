// Setup code from before numbered migrations, part 3 of 4: outlets, sign-in, cake orders, the live kitchen, invoice numbers. FROZEN (R142): never change it; every table change is a new file in
// server/migrations/. The parts run in order, from server/db.js, each time the app starts.
import { addColumn, db } from './open.js';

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
