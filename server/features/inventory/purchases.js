// Stores and purchasing: the business rules. See README.md.
import { db, tx } from '../../db.js';
import { drawerMove } from '../billing/service.js';
import { can } from '../staff/rights.js';
import { addDaysStr, isDate, today } from '../../lib/dates.js';
import { need } from '../../lib/http.js';
import { r3, r4, round2 } from '../../lib/money.js';
import { cleanText } from '../../lib/text.js';
import { requestContext } from '../../platform/context.js';
import { matRow } from './data.js';
import { poView } from './purchase-orders.js';
import { averageIn, lastRate, moveMaterial } from './service.js';
import { isApprovedSupplier, onApprovedList, poLimit, poRequired, supplierBalance } from './suppliers.js';

// Purchases (goods received with the supplier's bill) and purchase returns. Receiving against a purchase order fills it.
export const purchaseView = id => {
  const p = db
    .prepare(
      `SELECT p.*, s.name AS supplier, o.name AS outlet FROM purchases p JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN outlets o ON o.id = p.outlet_id WHERE p.id = ?`,
    )
    .get(id);
  need(p, 'Purchase not found');
  p.items = db
    .prepare(
      'SELECT pi.*, m.name, m.unit, m.purchase_unit, m.units_per_purchase FROM purchase_items pi JOIN materials m ON m.id = pi.material_id WHERE pi.purchase_id = ? ORDER BY pi.id',
    )
    .all(id);
  p.payments = db.prepare('SELECT * FROM supplier_payments WHERE purchase_id = ? ORDER BY id').all(id);
  p.returned = db.prepare('SELECT COALESCE(SUM(total), 0) AS v FROM purchases WHERE return_of = ? AND void = 0').get(id).v;
  return p;
};
export const getInvPurchases = req => {
  const from = isDate(req.query.from) ? req.query.from : addDaysStr(today(), -30),
    to = isDate(req.query.to) ? req.query.to : today();
  return db
    .prepare(
      `SELECT p.*, s.name AS supplier FROM purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE p.bill_date BETWEEN ? AND ? AND p.void = 0
    ORDER BY p.bill_date DESC, p.id DESC`,
    )
    .all(from, to);
};
export const getInvPurchasesById = req => purchaseView(req.params.id);
// R61: a line can be typed in the purchase unit (5 boxes at 900) or the stock unit. Stock and reports always hold the stock unit.
export function enteredUnits(m, i) {
  const pack = i.uom === 'purchase' && m.purchase_unit,
    f = pack ? m.units_per_purchase || 1 : 1;
  const entered_qty = r3(i.qty),
    entered_rate = r4(i.rate);
  return {
    qty: r3(entered_qty * f),
    rate: r4(entered_rate / f),
    amount: round2(entered_qty * entered_rate),
    entered_qty,
    entered_rate,
    entered_unit: pack ? m.purchase_unit : m.unit,
  };
}
export const monthLocked = (outlet, date) =>
  !!db.prepare("SELECT 1 FROM stock_audits WHERE outlet_id = ? AND status = 'approved' AND month >= ?").get(outlet, String(date).slice(0, 7));
export function purchaseLines(items) {
  const out = (Array.isArray(items) ? items : []).map(i => {
    const m = matRow(i.material_id);
    need(m, 'Unknown material');
    const u = enteredUnits(m, i),
      taxRate = Math.max(0, Number(i.tax_rate) || 0);
    need(u.qty > 0, `Enter the quantity of ${m.name}`);
    need(u.rate >= 0, `Enter the price of ${m.name}`);
    const tax = round2((u.amount * taxRate) / 100);
    return { m, material_id: m.id, ...u, tax_rate: taxRate, tax };
  });
  need(out.length, 'Add at least one material');
  return out;
}
export function supplierPay(b, supplierId, purchaseId, by) {
  const amount = round2(b.amount);
  if (!(amount > 0)) return;
  const method = ['cash', 'petty', 'bank', 'upi', 'card', 'cheque', 'other'].includes(b.method) ? b.method : 'bank';
  db.prepare('INSERT INTO supplier_payments (supplier_id, purchase_id, amount, method, ref, paid_on, outlet_id, created_by) VALUES (?,?,?,?,?,?,?,?)').run(
    supplierId,
    purchaseId,
    amount,
    method,
    cleanText(b.ref, 60) || null,
    isDate(b.paid_on) ? b.paid_on : today(),
    requestContext().outletId,
    by,
  );
  if (purchaseId) db.prepare('UPDATE purchases SET paid = ROUND(paid + ?, 2) WHERE id = ?').run(amount, purchaseId);
  const sname = db.prepare('SELECT name FROM suppliers WHERE id = ?').get(supplierId)?.name;
  if (method === 'cash') drawerMove(requestContext().outletId, 'paid_out', amount, `Paid supplier ${sname}`, by);
}
export const postInvPurchases = req => {
  const b = req.body || {};
  const sup = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(b.supplier_id);
  need(sup, 'Choose the supplier');
  const lines = purchaseLines(b.items);
  const billDate = isDate(b.bill_date) ? b.bill_date : today();
  need(billDate <= today(), "The bill date can't be in the future");
  const po = b.po_id ? db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(b.po_id) : null;
  if (b.po_id) {
    need(po && po.supplier_id === sup.id, 'That purchase order is for another supplier');
    need(
      ['approved', 'partial'].includes(po.status),
      po?.status === 'raised' ? 'The purchase order needs approval first' : `The purchase order is ${po?.status}`,
    );
  }
  need(!monthLocked(requestContext().outletId, billDate), `${billDate.slice(0, 7)} is closed by the month-end audit. Ask the owner to reopen it`); // R66
  const cartage = Math.max(0, round2(b.cartage || 0));
  const subtotal = round2(lines.reduce((a, l) => a + l.amount, 0)),
    tax = round2(lines.reduce((a, l) => a + l.tax, 0));
  const total = round2(subtotal + tax + cartage);
  need(!(round2(b.paid?.amount) > total + 0.001), 'Paid is more than the bill');
  // R63, R64: which road this purchase came by, and whether the owner should look at it.
  const urgentReason = cleanText(b.urgent_reason, 200);
  const route = po ? 'po' : sup.is_local ? 'local' : sup.is_daily ? 'daily' : !isApprovedSupplier(sup) ? 'unlisted' : poRequired() ? 'urgent' : 'direct';
  need(
    route !== 'urgent' || urgentReason,
    `${sup.name} is an approved supplier, so this needs a purchase order. If the goods are at the door, save it as Urgent, no PO, and say why`,
  );
  need(route !== 'urgent' || !(round2(b.paid?.amount) > 0), "An urgent bill can't be paid until the owner has reviewed it");
  if (round2(b.paid?.amount) > 0 && !can(req.user, 'finance'))
    need(['cash', 'petty'].includes(b.paid.method), 'A local market bill paid on the spot is paid from counter cash or petty cash');
  let extra = 0;
  if (po) {
    const onPo = poView(po.id).items;
    for (const l of lines) {
      const line = onPo.find(x => x.material_id === l.material_id);
      extra += Math.max(0, l.qty - (line ? Math.max(0, line.qty - line.received_qty) : 0)) * l.rate;
    }
  }
  const extraValue = round2(extra),
    offList = lines.filter(l => !onApprovedList(l.m, sup.id)).length;
  const reviewReason =
    route === 'urgent'
      ? `Urgent, no PO: ${urgentReason}`
      : extraValue > 0.009
        ? 'Items or quantities not on the PO'
        : ['local', 'unlisted', 'direct'].includes(route) && total > poLimit()
          ? `No PO, above the ${poLimit()} limit`
          : null;
  const landed = subtotal > 0 ? 1 + cartage / subtotal : 1;
  const id = tx(() => {
    const pid = Number(
      db
        .prepare(
          `INSERT INTO purchases (kind, supplier_id, outlet_id, bill_no, bill_date, po_id, subtotal, tax, cartage, total, due_date, notes, created_by, route, urgent_reason, review_status, review_reason, off_list, extra_value)
      VALUES ('purchase', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          sup.id,
          requestContext().outletId,
          cleanText(b.bill_no, 40) || null,
          billDate,
          po?.id || null,
          subtotal,
          tax,
          cartage,
          total,
          isDate(b.due_date) ? b.due_date : null,
          cleanText(b.notes, 300) || null,
          req.user.name,
          route,
          route === 'urgent' ? urgentReason : null,
          reviewReason ? 'pending' : null,
          reviewReason,
          offList,
          extraValue,
        ).lastInsertRowid,
    );
    const ins = db.prepare(
      'INSERT INTO purchase_items (purchase_id, material_id, qty, rate, tax_rate, tax, amount, prev_rate, entered_qty, entered_unit, entered_rate) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    );
    for (const l of lines) {
      ins.run(pid, l.material_id, l.qty, l.rate, l.tax_rate, l.tax, l.amount, lastRate(l.material_id), l.entered_qty, l.entered_unit, l.entered_rate);
      averageIn(l.material_id, l.qty, l.rate * landed);
      moveMaterial(l.material_id, requestContext().outletId, l.qty, 'purchase', {
        rate: l.rate,
        refType: 'purchase',
        refId: pid,
        by: req.user.name,
        note: sup.name,
      });
      if (po) db.prepare('UPDATE po_items SET received_qty = ROUND(received_qty + ?, 3) WHERE po_id = ? AND material_id = ?').run(l.qty, po.id, l.material_id);
    }
    if (po) {
      const left = db.prepare('SELECT COUNT(*) AS n FROM po_items WHERE po_id = ? AND received_qty < qty - 0.0005').get(po.id).n;
      db.prepare('UPDATE purchase_orders SET status = ? WHERE id = ?').run(left ? 'partial' : 'received', po.id);
    }
    if (b.paid) supplierPay(b.paid, sup.id, pid, req.user.name);
    return pid;
  });
  return purchaseView(id);
};
export const postInvPurchasesByIdReview = req => {
  const p = purchaseView(req.params.id);
  need(p.review_status === 'pending', 'This bill is not waiting for review');
  db.prepare("UPDATE purchases SET review_status = 'reviewed', reviewed_by = ?, reviewed_at = datetime('now','localtime'), review_note = ? WHERE id = ?").run(
    requestContext().approver || req.user.name,
    cleanText(req.body?.note, 200) || null,
    p.id,
  );
  return purchaseView(p.id);
};
export const postInvPurchasesByIdReturn = req => {
  const p = purchaseView(req.params.id);
  need(p.kind === 'purchase', 'Only a purchase can be returned');
  const want = (Array.isArray(req.body?.items) ? req.body.items : [])
    .map(x => ({ item: p.items.find(i => i.material_id === Number(x.material_id)), qty: r3(x.qty) }))
    .filter(x => x.qty > 0);
  need(want.length, 'Choose what goes back');
  const back = db
    .prepare(
      `SELECT pi.material_id, SUM(pi.qty) AS q FROM purchase_items pi JOIN purchases r ON r.id = pi.purchase_id WHERE r.return_of = ? AND r.void = 0 GROUP BY pi.material_id`,
    )
    .all(p.id);
  for (const w of want) {
    need(w.item, 'That material is not on this bill');
    const already = back.find(x => x.material_id === w.item.material_id)?.q || 0;
    need(w.qty <= r3(w.item.qty - already) + 0.0005, `Only ${r3(w.item.qty - already)} ${w.item.unit} of ${w.item.name} can still go back`);
  }
  const reason = cleanText(req.body.notes, 300);
  need(reason, 'Say why the goods go back');
  const lines = want.map(w => {
    const amount = round2(w.qty * w.item.rate);
    return { ...w, amount, tax: round2((amount * w.item.tax_rate) / 100) };
  });
  const subtotal = round2(lines.reduce((a, l) => a + l.amount, 0)),
    tax = round2(lines.reduce((a, l) => a + l.tax, 0));
  const id = tx(() => {
    const rid = Number(
      db
        .prepare(
          `INSERT INTO purchases (kind, supplier_id, outlet_id, bill_no, bill_date, return_of, subtotal, tax, total, notes, created_by)
      VALUES ('return', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(p.supplier_id, p.outlet_id, cleanText(req.body.bill_no, 40) || null, today(), p.id, subtotal, tax, round2(subtotal + tax), reason, req.user.name)
        .lastInsertRowid,
    );
    const ins = db.prepare('INSERT INTO purchase_items (purchase_id, material_id, qty, rate, tax_rate, tax, amount) VALUES (?,?,?,?,?,?,?)');
    for (const l of lines) {
      ins.run(rid, l.item.material_id, l.qty, l.item.rate, l.item.tax_rate, l.tax, l.amount);
      moveMaterial(l.item.material_id, p.outlet_id, -l.qty, 'purchase_return', {
        rate: l.item.rate,
        refType: 'purchase',
        refId: rid,
        by: req.user.name,
        note: reason,
      });
    }
    return rid;
  });
  return purchaseView(id);
};
export const postInvSupplierPayments = req => {
  const b = req.body || {};
  const sup = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(b.supplier_id);
  need(sup, 'Choose the supplier');
  need(round2(b.amount) > 0, 'Enter the amount');
  if (b.purchase_id) {
    const p = db.prepare('SELECT * FROM purchases WHERE id = ? AND supplier_id = ?').get(b.purchase_id, sup.id);
    need(p && p.kind === 'purchase', 'That bill is not from this supplier');
    need(round2(b.amount) <= round2(p.total - p.paid) + 0.001, `Only ₹${round2(p.total - p.paid)} is left on that bill`);
    need(!(p.route === 'urgent' && p.review_status === 'pending'), 'This urgent bill is waiting for the owner to review it'); // R64
  } else {
    const held = db
      .prepare(
        "SELECT COALESCE(SUM(total - paid), 0) AS v FROM purchases WHERE supplier_id = ? AND void = 0 AND route = 'urgent' AND review_status = 'pending'",
      )
      .get(sup.id).v;
    need(
      !held || round2(b.amount) <= round2(supplierBalance(sup.id) - held) + 0.001,
      `₹${round2(held)} of this supplier's balance is waiting for the owner's review`,
    );
  }
  tx(() => supplierPay(b, sup.id, Number(b.purchase_id) || null, req.user.name));
  return { balance: supplierBalance(sup.id) };
};
