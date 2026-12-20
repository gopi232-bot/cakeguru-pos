// Stores and purchasing: the business rules. See README.md.
import { db, getSettings } from '../../db.js';
import { need } from '../../lib/http.js';
import { round2 } from '../../lib/money.js';
import { cleanText } from '../../lib/text.js';

// Suppliers and what is owed to them.
export function supplierBody(b) {
  const name = cleanText(b.name, 80);
  need(name, 'Name the supplier');
  const gstin = String(b.gstin || '')
    .trim()
    .toUpperCase();
  need(!gstin || /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin), "That GSTIN doesn't look right");
  return [
    name,
    cleanText(b.phone, 20) || null,
    cleanText(b.email, 80) || null,
    gstin || null,
    cleanText(b.address, 200) || null,
    round2(b.opening_balance || 0),
    b.active === false || b.active === 0 ? 0 : 1,
  ];
}
// R63: one supplier, one record. The same name or GST number can't come back as a second supplier.
export function supplierUnique(v, id = 0) {
  need(!db.prepare('SELECT 1 FROM suppliers WHERE lower(name) = lower(?) AND id != ?').get(v[0], id), `There is already a supplier called ${v[0]}`);
  if (v[3]) {
    const same = db.prepare('SELECT name FROM suppliers WHERE gstin = ? AND id != ?').get(v[3], id);
    need(!same, `That GST number already belongs to ${same?.name}`);
  }
}
export const isApprovedSupplier = s =>
  !!s.confirmed && !s.is_local && !!db.prepare('SELECT 1 FROM materials WHERE active = 1 AND (supplier1_id = ?1 OR supplier2_id = ?1)').get(s.id);
export const onApprovedList = (m, supplierId) => !(m.supplier1_id || m.supplier2_id) || m.supplier1_id === supplierId || m.supplier2_id === supplierId;
export const poRequired = () => getSettings().po_required !== '0';
export const poLimit = () => Math.max(0, Number(getSettings().po_approval_limit) || 0);
export const supplierNeedsPo = s => poRequired() && !s.is_daily && isApprovedSupplier(s);
export const supplierRow = s => ({
  ...s,
  balance: supplierBalance(s.id),
  approved: isApprovedSupplier(s),
  needs_po: supplierNeedsPo(s),
  items: db.prepare('SELECT COUNT(*) AS n FROM materials WHERE active = 1 AND (supplier1_id = ?1 OR supplier2_id = ?1)').get(s.id).n,
});
export const supplierBalance = id => {
  const s = db.prepare('SELECT opening_balance FROM suppliers WHERE id = ?').get(id);
  const bills = db
    .prepare("SELECT COALESCE(SUM(CASE WHEN kind = 'return' THEN -total ELSE total END), 0) AS v FROM purchases WHERE supplier_id = ? AND void = 0")
    .get(id).v;
  const paid = db.prepare('SELECT COALESCE(SUM(amount), 0) AS v FROM supplier_payments WHERE supplier_id = ?').get(id).v;
  return round2((s?.opening_balance || 0) + bills - paid);
};
export const getInvSuppliers = () => db.prepare('SELECT * FROM suppliers ORDER BY active DESC, name').all().map(supplierRow);
export const getInvSuppliersById = req => {
  const s = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
  need(s, 'Supplier not found');
  return {
    ...s,
    balance: supplierBalance(s.id),
    purchases: db.prepare('SELECT * FROM purchases WHERE supplier_id = ? AND void = 0 ORDER BY bill_date DESC, id DESC LIMIT 200').all(s.id),
    payments: db.prepare('SELECT * FROM supplier_payments WHERE supplier_id = ? ORDER BY paid_on DESC, id DESC LIMIT 200').all(s.id),
  };
};
export const postInvSuppliers = req => {
  const v = supplierBody(req.body || {});
  supplierUnique(v);
  const id = Number(
    db.prepare('INSERT INTO suppliers (name, phone, email, gstin, address, opening_balance, active, confirmed) VALUES (?,?,?,?,?,?,?,0)').run(...v)
      .lastInsertRowid,
  );
  return db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
};
export const postInvSuppliersConfirmAll = () => ({ confirmed: Number(db.prepare('UPDATE suppliers SET confirmed = 1 WHERE confirmed = 0').run().changes) });
export const postInvSuppliersByIdOwner = req => {
  const s = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
  need(s, 'Supplier not found');
  const b = req.body || {};
  if (b.confirmed != null) db.prepare('UPDATE suppliers SET confirmed = ? WHERE id = ?').run(b.confirmed ? 1 : 0, s.id);
  if (b.is_daily != null) {
    need(!s.is_local, 'Local market never needs a PO');
    db.prepare('UPDATE suppliers SET is_daily = ? WHERE id = ?').run(b.is_daily ? 1 : 0, s.id);
  }
  return supplierRow(db.prepare('SELECT * FROM suppliers WHERE id = ?').get(s.id));
};
export const putInvSuppliersById = req => {
  const v = supplierBody(req.body || {});
  need(db.prepare('SELECT 1 FROM suppliers WHERE id = ?').get(req.params.id), 'Supplier not found');
  supplierUnique(v, Number(req.params.id));
  db.prepare('UPDATE suppliers SET name = ?, phone = ?, email = ?, gstin = ?, address = ?, opening_balance = ?, active = ? WHERE id = ?').run(
    ...v,
    req.params.id,
  );
  return db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
};
