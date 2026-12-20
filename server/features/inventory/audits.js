// Stores and purchasing: the business rules. See README.md.
import { db, getSettings, tx } from '../../db.js';
import { currentDay } from '../day-close/service.js';
import { can } from '../staff/rights.js';
import { addDaysStr, today } from '../../lib/dates.js';
import { need } from '../../lib/http.js';
import { r3, round2 } from '../../lib/money.js';
import { cleanText } from '../../lib/text.js';
import { requestContext } from '../../platform/context.js';
import { moveMaterial } from './service.js';

// R66: the month-end audit. System quantities stay out of what counters can read until the counts lock.
export const lastDayOfMonth = month => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
};
export function auditView(id) {
  const a = db.prepare('SELECT a.*, o.name AS outlet FROM stock_audits a LEFT JOIN outlets o ON o.id = a.outlet_id WHERE a.id = ?').get(id);
  need(a, 'Audit not found');
  a.items = db
    .prepare(
      `SELECT ai.*, m.name, m.unit, m.category, m.purchase_unit, m.units_per_purchase FROM stock_audit_items ai JOIN materials m ON m.id = ai.material_id
    WHERE ai.audit_id = ? ORDER BY m.category, m.name`,
    )
    .all(id);
  if (a.status === 'counting') for (const i of a.items) delete i.system_qty;
  a.reason_above = Number(getSettings().audit_reason_above) || 0;
  a.gain_value = round2(a.items.reduce((s, i) => s + Math.max(0, i.diff_value || 0), 0));
  a.loss_value = round2(a.items.reduce((s, i) => s + Math.min(0, i.diff_value || 0), 0));
  return a;
}
export const auditMonthsOpen = outlet => {
  const t = today(),
    thisMonth = t.slice(0, 7),
    prev = addDaysStr(`${thisMonth}-01`, -1).slice(0, 7);
  const taken = new Set(
    db
      .prepare('SELECT month FROM stock_audits WHERE outlet_id = ?')
      .all(outlet)
      .map(r => r.month),
  );
  return [prev, ...(t === lastDayOfMonth(thisMonth) ? [thisMonth] : [])].filter(m => !taken.has(m));
};
export const getInvAudits = req => {
  const outlet = requestContext().outletId,
    everywhere = can(req.user, 'po_approve'); // the owner approves audits from every location
  return {
    months_open: auditMonthsOpen(outlet),
    audits: db
      .prepare(
        `SELECT a.id, a.month, a.status, o.name AS outlet, a.started_by, a.started_at, a.approved_by, a.approved_at, a.owner_note,
      COUNT(ai.material_id) AS items, COALESCE(SUM(MAX(ai.diff_value, 0)), 0) AS gain_value, COALESCE(SUM(MIN(ai.diff_value, 0)), 0) AS loss_value
    FROM stock_audits a LEFT JOIN outlets o ON o.id = a.outlet_id LEFT JOIN stock_audit_items ai ON ai.audit_id = a.id WHERE a.outlet_id = ? OR ? GROUP BY a.id ORDER BY a.month DESC, a.id DESC LIMIT 36`,
      )
      .all(outlet, everywhere ? 1 : 0),
  };
};
export const getInvAuditsById = req => auditView(req.params.id);
export const postInvAudits = req => {
  const outlet = requestContext().outletId,
    month = String(req.body?.month || '');
  need(/^\d{4}-\d{2}$/.test(month), 'Choose the month');
  need(!db.prepare('SELECT 1 FROM stock_audits WHERE outlet_id = ? AND month = ?').get(outlet, month), 'That month already has an audit');
  need(today() >= lastDayOfMonth(month), 'The month-end audit opens on the last day of the month');
  if (today() === lastDayOfMonth(month)) {
    const d = currentDay(outlet);
    need(!d || d.date !== today() || d.status === 'closed', 'Finish End of Day first, then start the month-end audit');
  }
  const id = tx(() => {
    const aid = Number(db.prepare('INSERT INTO stock_audits (outlet_id, month, started_by) VALUES (?,?,?)').run(outlet, month, req.user.name).lastInsertRowid);
    db.prepare(
      `INSERT INTO stock_audit_items (audit_id, material_id, system_qty)
      SELECT ?, m.id, COALESCE((SELECT qty FROM material_stock WHERE material_id = m.id AND outlet_id = ?), 0) FROM materials m WHERE m.active = 1`,
    ).run(aid, outlet);
    return aid;
  });
  return auditView(id);
};
export const putInvAuditsByIdCounts = req => {
  const a = auditView(req.params.id);
  need(a.status === 'counting', 'The counts are locked');
  const up = db.prepare('UPDATE stock_audit_items SET counted_qty = ? WHERE audit_id = ? AND material_id = ?');
  tx(() => {
    for (const i of Array.isArray(req.body?.items) ? req.body.items : []) {
      const q = i.counted_qty === '' || i.counted_qty == null ? null : r3(i.counted_qty);
      need(q == null || q >= 0, "A count can't be negative");
      up.run(q, a.id, Number(i.material_id));
    }
  });
  return auditView(a.id);
};
export const postInvAuditsByIdSubmit = req => {
  const a = auditView(req.params.id);
  need(a.status === 'counting', 'The counts are already locked');
  const missing = a.items.filter(i => i.counted_qty == null);
  need(!missing.length, `${missing.length} item${missing.length === 1 ? ' is' : 's are'} not counted yet, starting with ${missing[0]?.name}`);
  tx(() => {
    db.prepare(
      `UPDATE stock_audit_items SET diff_qty = ROUND(counted_qty - system_qty, 3),
      rate = (SELECT cost FROM materials WHERE id = material_id), diff_value = ROUND((counted_qty - system_qty) * (SELECT cost FROM materials WHERE id = material_id), 2) WHERE audit_id = ?`,
    ).run(a.id);
    db.prepare("UPDATE stock_audits SET status = 'reasons', submitted_by = ?, submitted_at = datetime('now','localtime') WHERE id = ?").run(
      req.user.name,
      a.id,
    );
  });
  return auditView(a.id);
};
export const postInvAuditsByIdSend = req => {
  const a = auditView(req.params.id);
  need(a.status === 'reasons', 'This audit is not waiting for reasons');
  const given = new Map((Array.isArray(req.body?.items) ? req.body.items : []).map(i => [Number(i.material_id), cleanText(i.reason, 200)]));
  const missing = a.items.filter(i => Math.abs(i.diff_value) > a.reason_above && !given.get(i.material_id));
  need(!missing.length, `Give a reason for the difference on ${missing[0]?.name}`);
  tx(() => {
    const up = db.prepare('UPDATE stock_audit_items SET reason = ? WHERE audit_id = ? AND material_id = ?');
    for (const [mid, reason] of given) up.run(reason || null, a.id, mid);
    db.prepare("UPDATE stock_audits SET status = 'waiting' WHERE id = ?").run(a.id);
  });
  return auditView(a.id);
};
export const postInvAuditsByIdApprove = req => {
  const a = auditView(req.params.id);
  need(a.status === 'waiting', 'This audit is not waiting for approval');
  const by = requestContext().approver || req.user.name;
  tx(() => {
    for (const i of a.items) {
      moveMaterial(i.material_id, a.outlet_id, i.diff_qty, 'count', {
        by,
        refType: 'audit',
        refId: a.id,
        note: `Month-end audit ${a.month}: system ${i.system_qty} ${i.unit}, counted ${i.counted_qty}${i.reason ? ` · ${i.reason}` : ''}`,
      });
    }
    db.prepare("UPDATE stock_audits SET status = 'approved', approved_by = ?, approved_at = datetime('now','localtime') WHERE id = ?").run(by, a.id);
  });
  return auditView(a.id);
};
export const postInvAuditsByIdSendBack = req => {
  const a = auditView(req.params.id);
  need(['reasons', 'waiting'].includes(a.status), 'This audit can no longer be sent back');
  const reason = cleanText(req.body?.reason, 200);
  need(reason, 'Say why it goes back for a recount');
  tx(() => {
    db.prepare('UPDATE stock_audit_items SET diff_qty = NULL, rate = NULL, diff_value = NULL WHERE audit_id = ?').run(a.id); // the recount is blind again
    db.prepare("UPDATE stock_audits SET status = 'counting', owner_note = ? WHERE id = ?").run(
      `Sent back by ${requestContext().approver || req.user.name}: ${reason}`,
      a.id,
    );
  });
  return auditView(a.id);
};
export const postInvAuditsByIdReopen = req => {
  const a = auditView(req.params.id);
  need(a.status === 'approved', 'Only a closed month can be reopened');
  const reason = cleanText(req.body?.reason, 200);
  need(reason, 'Say why the month is reopened');
  db.prepare("UPDATE stock_audits SET status = 'reopened', owner_note = ? WHERE id = ?").run(
    `Reopened by ${requestContext().approver || req.user.name}: ${reason}`,
    a.id,
  );
  return auditView(a.id);
};
export const postInvAuditsByIdRelock = req => {
  const a = auditView(req.params.id);
  need(a.status === 'reopened', 'This month is not reopened');
  db.prepare("UPDATE stock_audits SET status = 'approved', owner_note = TRIM(COALESCE(owner_note || ' · ', '') || ?) WHERE id = ?").run(
    `Closed again by ${requestContext().approver || req.user.name}`,
    a.id,
  );
  return auditView(a.id);
};
