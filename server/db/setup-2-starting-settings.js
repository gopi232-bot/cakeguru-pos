// Setup code from before numbered migrations, part 2 of 4: the starting settings, and moves from very old databases. FROZEN (R142): never change it; every table change is a new file in
// server/migrations/. The parts run in order, from server/db.js, each time the app starts.
import { randomBytes } from 'node:crypto';
import { db, tx } from './open.js';

const isEmpty = db.prepare('SELECT COUNT(*) AS n FROM settings').get().n === 0;
if (isEmpty) seed();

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
}
// A database from before staff accounts existed has a shared manager PIN: it becomes the Owner's PIN, so it keeps
// working. A new bakery has no staff and no PIN until its owner is set up on first run (R122).
if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0) {
  const legacy = db.prepare("SELECT value FROM settings WHERE key = 'manager_pin_hash'").get()?.value;
  if (legacy) db.prepare("INSERT INTO users (name, roles, legacy_pin_hash) VALUES ('Owner', 'admin', ?)").run(legacy);
}

// Standing orders from before delivery addresses existed go to the account's first address.
db.exec(`UPDATE standing_orders SET address_id = (SELECT id FROM customer_addresses a WHERE a.customer_id = standing_orders.customer_id ORDER BY id LIMIT 1)
  WHERE address_id IS NULL AND EXISTS (SELECT 1 FROM customer_addresses a WHERE a.customer_id = standing_orders.customer_id)`);

// A new bakery starts blank (R122): no name, menu, customers, staff or sign-ins. These are only neutral starting
// choices, which the owner changes in Settings. Sample data lives in scripts/sample-bakery.mjs (demo and tests).
function seed() {
  const setting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries({
    bakery_name: '',
    address: '',
    phone: '',
    gstin: '',
    currency: '₹',
    tax_rate: '5',
    receipt_footer: 'Thank you! Come back soon.',
    deposit_pct: '50',
    pickup_windows: '09:00-10:00\n10:00-11:00\n11:00-12:00\n12:00-13:00\n13:00-14:00\n14:00-15:00\n15:00-16:00\n16:00-17:00\n17:00-18:00\n18:00-19:00\n19:00-20:00',
    storage_spots: '',
    delivery_charges: '',
    loyalty_enabled: '1',
    loyalty_spend_per_point: '10',
    loyalty_reward_points: '100',
    loyalty_reward_value: '50',
  })) setting.run(k, v);
}
