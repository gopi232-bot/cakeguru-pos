// Stores and purchasing: the business rules. See README.md.
import { db, tx } from '../../db.js';
import { isDate, today } from '../../lib/dates.js';
import { need } from '../../lib/http.js';
import { r4, round2 } from '../../lib/money.js';
import { cleanText } from '../../lib/text.js';
import { requestContext } from '../../platform/context.js';
import { matRow } from './data.js';
import { enteredUnits } from './purchases.js';
import { onApprovedList, poLimit } from './suppliers.js';

// Purchase orders: raised, approved by someone with the right, then received (in one or more deliveries).
export const poView = id => {
  const po = db
    .prepare(
      'SELECT po.*, s.name AS supplier, o.name AS outlet FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id LEFT JOIN outlets o ON o.id = po.outlet_id WHERE po.id = ?',
    )
    .get(id);
  need(po, 'Purchase order not found');
  po.items = db
    .prepare(
      'SELECT pi.*, m.name, m.unit, m.purchase_unit, m.units_per_purchase FROM po_items pi JOIN materials m ON m.id = pi.material_id WHERE pi.po_id = ? ORDER BY m.name',
    )
    .all(id);
  po.subtotal = round2(po.items.reduce((a, i) => a + i.qty * i.rate, 0));
  po.tax = round2(po.items.reduce((a, i) => a + (i.qty * i.rate * (i.tax_rate || 0)) / 100, 0));
  po.value = round2(po.subtotal + po.tax + (po.cartage || 0));
  return po;
};
export const getInvPos = req =>
  db
    .prepare(`SELECT id FROM purchase_orders ${req.query.open === '1' ? "WHERE status IN ('raised','approved','partial')" : ''} ORDER BY id DESC LIMIT 200`)
    .all()
    .map(r => poView(r.id));
export const getInvPosById = req => poView(req.params.id);
export const postInvPos = req => {
  const b = req.body || {};
  const sup = db.prepare('SELECT * FROM suppliers WHERE id = ? AND active = 1').get(b.supplier_id);
  need(sup, 'Choose the supplier');
  const items = (Array.isArray(b.items) ? b.items : [])
    .map(i => {
      const m = matRow(i.material_id);
      if (!m) return { m };
      const f = i.uom === 'purchase' && m.purchase_unit ? m.units_per_purchase || 1 : 1,
        typed = Math.max(0, r4(i.rate || 0));
      return {
        m,
        ...enteredUnits(m, { ...i, rate: typed || m.cost * f }),
        tax_rate: i.tax_rate === '' || i.tax_rate == null ? (m.gst_rate ?? 0) : Math.max(0, Number(i.tax_rate) || 0),
      };
    })
    .filter(i => !i.m || i.qty > 0);
  need(items.length, 'Add at least one material');
  need(
    items.every(i => i.m),
    'Unknown material',
  );
  const cartage = Math.max(0, round2(b.cartage || 0));
  const own = round2(items.reduce((a, i) => a + i.qty * i.rate * (1 + i.tax_rate / 100), 0) + cartage);
  const earlier = db
    .prepare("SELECT id FROM purchase_orders WHERE supplier_id = ? AND outlet_id = ? AND date(created_at) = ? AND status != 'cancelled'")
    .all(sup.id, requestContext().outletId, today())
    .reduce((a, r) => a + poView(r.id).value, 0);
  // R62: why this order needs the owner. The limit looks at the supplier's whole day, so splitting an order changes nothing.
  const reasons = [];
  if (!sup.confirmed) reasons.push('New supplier');
  const off = items.filter(i => !onApprovedList(i.m, sup.id));
  if (off.length) reasons.push(`Not an approved supplier for ${off.map(i => i.m.name).join(', ')}`);
  if (round2(earlier + own) > poLimit())
    reasons.push(`Above the ${poLimit()} limit${earlier > 0.009 ? ` (${round2(earlier + own)} for this supplier today)` : ''}`);
  const id = tx(() => {
    const pid = Number(
      db
        .prepare(
          `INSERT INTO purchase_orders (supplier_id, outlet_id, status, expected_on, notes, raised_by, cartage, approval_reason, approved_by, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,${reasons.length ? 'NULL' : "datetime('now','localtime')"})`,
        )
        .run(
          sup.id,
          requestContext().outletId,
          reasons.length ? 'raised' : 'approved',
          isDate(b.expected_on) ? b.expected_on : null,
          cleanText(b.notes, 300) || null,
          req.user.name,
          cartage,
          reasons.join(' · ') || null,
          reasons.length ? null : 'Within limit',
        ).lastInsertRowid,
    );
    const ins = db.prepare('INSERT INTO po_items (po_id, material_id, qty, rate, tax_rate, entered_qty, entered_unit, entered_rate) VALUES (?,?,?,?,?,?,?,?)');
    for (const i of items) ins.run(pid, i.m.id, i.qty, i.rate, i.tax_rate, i.entered_qty, i.entered_unit, i.entered_rate);
    return pid;
  });
  return poView(id);
};
export const postInvPosByIdApprove = req => {
  const po = poView(req.params.id);
  need(po.status === 'raised', `This purchase order is ${po.status}`);
  db.prepare("UPDATE purchase_orders SET status = 'approved', approved_by = ?, approved_at = datetime('now','localtime') WHERE id = ?").run(
    requestContext().approver || req.user.name,
    po.id,
  );
  return poView(po.id);
};
export const postInvPosByIdReject = req => {
  const po = poView(req.params.id);
  need(po.status === 'raised', `This purchase order is ${po.status}`);
  const reason = cleanText(req.body?.reason, 200);
  need(reason, 'Say why it is rejected');
  db.prepare("UPDATE purchase_orders SET status = 'cancelled', notes = TRIM(COALESCE(notes || ' · ', '') || ?) WHERE id = ?").run(
    `Rejected by ${requestContext().approver || req.user.name}: ${reason}`,
    po.id,
  );
  return poView(po.id);
};
export const postInvPosByIdCancel = req => {
  const po = poView(req.params.id);
  need(['raised', 'approved', 'partial'].includes(po.status), `This purchase order is ${po.status}`);
  db.prepare("UPDATE purchase_orders SET status = 'cancelled', notes = TRIM(COALESCE(notes || ' · ', '') || ?) WHERE id = ?").run(
    `Cancelled by ${req.user.name}`,
    po.id,
  );
  return poView(po.id);
};
export const postInvPosByIdClose = req => {
  const po = poView(req.params.id);
  need(['approved', 'partial'].includes(po.status), `This purchase order is ${po.status}`);
  db.prepare("UPDATE purchase_orders SET status = 'closed', notes = TRIM(COALESCE(notes || ' · ', '') || ?) WHERE id = ?").run(
    `Closed by ${req.user.name}`,
    po.id,
  );
  return poView(po.id);
};
