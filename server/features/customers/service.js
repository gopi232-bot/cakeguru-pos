// Customers: the business rules. See README.md.
import { db, tx } from '../../db.js';
import { HttpError, need } from '../../lib/http.js';
import { cleanText } from '../../lib/text.js';
import { accountOwed, creditAvailable, termsDays } from '../wholesale/service.js';

export const customerValues = b => [
  String(b.name || '').trim(),
  b.phone || null,
  b.email || null,
  b.birthday || null,
  b.address || null,
  b.notes || null,
  b.type === 'wholesale' ? 'wholesale' : 'retail',
  Number(b.discount_pct) || 0,
  b.loyalty_member ? 1 : 0,
  b.whatsapp_opt_in ? 1 : 0,
  cleanText(b.locality, 60) || null,
];
export const numOrNull = v => (v === '' || v == null ? null : Number(v));
// Wholesale account fields; only the ones sent are changed, so the retail customer form can't wipe them.
export const ACCOUNT_FIELDS = {
  credit_limit: v => {
    const n = numOrNull(v);
    need(n == null || n >= 0, 'Credit limit cannot be negative');
    return n;
  },
  payment_terms_days: v => {
    const n = numOrNull(v);
    need(n == null || (Number.isInteger(n) && n >= 0 && n <= 180), 'Terms must be 0–180 days');
    return n;
  },
  tax_exempt: v => (v ? 1 : 0),
  tax_exempt_no: v => String(v || '').trim() || null,
  suspended: v => (v ? 1 : 0),
  billing_email: v => String(v || '').trim() || null,
  gstin: v => {
    const g = String(v || '')
      .trim()
      .toUpperCase();
    need(!g || /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g), "That GSTIN doesn't look right (15 characters, e.g. 29ABCDE1234F1Z5)");
    return g || null;
  },
};
export function saveAccountFields(id, b) {
  for (const [k, fn] of Object.entries(ACCOUNT_FIELDS)) if (k in b) db.prepare(`UPDATE customers SET ${k} = ? WHERE id = ?`).run(fn(b[k]), id);
}
export const getCustomers = req => {
  const q = `%${req.query.q || ''}%`;
  const type = req.query.type;
  return db
    .prepare(
      `
    SELECT c.*,
      (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id AND o.status != 'cancelled') AS order_count,
      (SELECT COALESCE(SUM(total),0) FROM orders o WHERE o.customer_id = c.id AND o.status NOT IN ('cancelled','quote')) AS lifetime,
      (SELECT COALESCE(SUM(total - paid),0) FROM orders o WHERE o.customer_id = c.id AND o.status NOT IN ('cancelled','quote')) AS balance
    FROM customers c
    WHERE (c.name LIKE ? OR COALESCE(c.phone,'') LIKE ? OR COALESCE(c.email,'') LIKE ?)
      ${type ? 'AND c.type = ?' : ''}
    ORDER BY c.name`,
    )
    .all(...[q, q, q, ...(type ? [type] : [])]);
};
export const getCustomersBirthdays = () => {
  // Birthdays in the next 14 days, wrapping around year end.
  const rows = db.prepare("SELECT * FROM customers WHERE birthday IS NOT NULL AND birthday != ''").all();
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return rows
    .map(c => {
      const [, m, d] = c.birthday.split('-').map(Number);
      let next = new Date(now.getFullYear(), m - 1, d);
      if (next < now) next = new Date(now.getFullYear() + 1, m - 1, d);
      return { ...c, days_until: Math.round((next - now) / 86400000) };
    })
    .filter(c => c.days_until <= 14)
    .sort((a, b) => a.days_until - b.days_until);
};
export const getCustomersById = req => {
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
  if (!c) throw new HttpError(404, 'Customer not found');
  c.orders = db
    .prepare(
      `SELECT o.*, (SELECT GROUP_CONCAT(CASE WHEN qty = CAST(qty AS INTEGER) THEN CAST(qty AS INTEGER) ELSE qty END || '× ' || name, ', ') FROM order_items WHERE order_id = o.id) AS summary
    FROM orders o WHERE customer_id = ? ORDER BY id DESC LIMIT 100`,
    )
    .all(c.id);
  c.standing = db
    .prepare(
      `SELECT s.*, p.name AS product_name FROM standing_orders s JOIN products p ON p.id = s.product_id
    WHERE s.customer_id = ? ORDER BY s.weekday, p.name`,
    )
    .all(c.id);
  c.addresses = db.prepare('SELECT * FROM customer_addresses WHERE customer_id = ? ORDER BY id').all(c.id);
  c.menu_ids = db
    .prepare('SELECT menu_id FROM customer_menus WHERE customer_id = ?')
    .all(c.id)
    .map(r => r.menu_id);
  c.credits = db.prepare('SELECT * FROM credits WHERE customer_id = ? ORDER BY id DESC').all(c.id);
  c.credit_available = creditAvailable(c.id);
  c.owed = accountOwed(c.id);
  c.terms_days = termsDays(c);
  return c;
};
export const postCustomers = req => {
  const v = customerValues(req.body);
  need(v[0], 'Name is required');
  if (v[1]) {
    const dupe = db.prepare('SELECT name FROM customers WHERE phone = ?').get(v[1]);
    need(!dupe || req.body.allow_duplicate_phone, `Phone already belongs to ${dupe?.name}`);
  }
  const id = tx(() => {
    const r = db
      .prepare(
        'INSERT INTO customers (name, phone, email, birthday, address, notes, type, discount_pct, loyalty_member, whatsapp_opt_in, locality) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      )
      .run(...v);
    const cid = Number(r.lastInsertRowid);
    saveAccountFields(cid, req.body);
    // A new wholesale account starts with its address as the main delivery address.
    if (v[6] === 'wholesale' && v[4]) db.prepare("INSERT INTO customer_addresses (customer_id, label, address) VALUES (?, 'Main', ?)").run(cid, v[4]);
    return cid;
  });
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
};
export const putCustomersById = req => {
  const v = customerValues(req.body);
  need(v[0], 'Name is required');
  tx(() => {
    db.prepare(
      'UPDATE customers SET name=?, phone=?, email=?, birthday=?, address=?, notes=?, type=?, discount_pct=?, loyalty_member=?, whatsapp_opt_in=?, locality=? WHERE id = ?',
    ).run(...v, req.params.id);
    saveAccountFields(Number(req.params.id), req.body);
  });
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
};
export const postCustomersByIdLoyalty = req => {
  db.prepare('UPDATE customers SET loyalty_member = 1 WHERE id = ?').run(req.params.id);
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
};
export const deleteCustomersById = req => {
  db.prepare('DELETE FROM customers WHERE id = ?').run(req.params.id);
  return { ok: true };
};
