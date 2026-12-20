// Stores and purchasing: the business rules. See README.md.
import { db } from '../../db.js';
import { addDaysStr, today } from '../../lib/dates.js';
import { round2 } from '../../lib/money.js';
import { requestContext } from '../../platform/context.js';
import { auditMonthsOpen } from './audits.js';
import { materialView } from './data.js';
import { poView } from './purchase-orders.js';
import { poLimit, poRequired, supplierBalance } from './suppliers.js';

// The module's Home screen: what needs someone today.
export function noPoFigures(from, to, outlet) {
  const where = `p.kind = 'purchase' AND p.void = 0 AND p.bill_date BETWEEN ? AND ?${outlet ? ` AND p.outlet_id = ${Number(outlet)}` : ''}`;
  const all = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS v FROM purchases p WHERE ${where}`).get(from, to);
  const off = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS v FROM purchases p WHERE ${where} AND p.po_id IS NULL`).get(from, to);
  return { bills: all.n, value: round2(all.v), no_po_bills: off.n, no_po_value: round2(off.v), share: all.v ? round2((off.v / all.v) * 100) : 0 };
}
export const getInvHome = () => {
  const outlet = requestContext().outletId,
    t = today(),
    monthStart = `${t.slice(0, 7)}-01`;
  const mats = materialView(outlet).filter(m => m.active);
  const danger = mats.filter(m => m.danger_level > 0 && m.qty <= m.danger_level);
  const low = mats.filter(m => m.min_level > 0 && m.qty < m.min_level && !(m.danger_level > 0 && m.qty <= m.danger_level));
  const pending = db
    .prepare("SELECT id FROM purchase_orders WHERE status = 'raised' ORDER BY id DESC LIMIT 100")
    .all()
    .map(r => poView(r.id));
  const reviews = db
    .prepare(
      `SELECT p.id, p.bill_no, p.bill_date, p.total, p.route, p.review_reason, p.created_by, s.name AS supplier FROM purchases p JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.review_status = 'pending' AND p.void = 0 ORDER BY p.id DESC LIMIT 100`,
    )
    .all();
  const rises = db
    .prepare(
      `SELECT pi.material_id, m.name, m.unit, pi.rate, pi.prev_rate, p.bill_date, s.name AS supplier FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id JOIN materials m ON m.id = pi.material_id JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.kind = 'purchase' AND p.void = 0 AND p.bill_date >= ? AND pi.prev_rate > 0 AND pi.rate > pi.prev_rate + 0.0001 ORDER BY (pi.rate - pi.prev_rate) / pi.prev_rate DESC LIMIT 50`,
    )
    .all(monthStart)
    .map(r => ({ ...r, pct: round2(((r.rate - r.prev_rate) / r.prev_rate) * 100) }));
  const dues = db
    .prepare('SELECT id FROM suppliers')
    .all()
    .reduce((a, s) => a + Math.max(0, supplierBalance(s.id)), 0);
  const staleFrom = addDaysStr(t, -15);
  return {
    stock_value: round2(mats.reduce((a, m) => a + m.value, 0)),
    items: mats.length,
    details_missing: mats.filter(m => m.details_missing).length,
    danger: danger.map(m => ({ id: m.id, name: m.name, qty: m.qty, unit: m.unit, level: m.danger_level })),
    low: low.map(m => ({ id: m.id, name: m.name, qty: m.qty, unit: m.unit, level: m.min_level })),
    pos_waiting: pending,
    reviews,
    price_rises: rises,
    dues: round2(dues),
    new_suppliers: db.prepare('SELECT COUNT(*) AS n FROM suppliers WHERE confirmed = 0').get().n,
    pos_stale: db.prepare("SELECT COUNT(*) AS n FROM purchase_orders WHERE status IN ('approved','partial') AND date(created_at) < ?").get(staleFrom).n,
    no_po: noPoFigures(monthStart, t, outlet),
    audits_open: auditMonthsOpen(outlet),
    audit_waiting: db
      .prepare("SELECT a.id, a.month, o.name AS outlet FROM stock_audits a LEFT JOIN outlets o ON o.id = a.outlet_id WHERE a.status = 'waiting'")
      .all(),
    limit: poLimit(),
    po_required: poRequired(),
  };
};
