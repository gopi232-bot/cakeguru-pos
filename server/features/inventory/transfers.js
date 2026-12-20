// Stores and purchasing: the business rules. See README.md.
import { db, tx } from '../../db.js';
import { activeOutlet, outletById } from '../outlets/service.js';
import { isDate } from '../../lib/dates.js';
import { need } from '../../lib/http.js';
import { r3, round2 } from '../../lib/money.js';
import { cleanText } from '../../lib/text.js';
import { requestContext } from '../../platform/context.js';
import { matRow } from './data.js';
import { moveMaterial } from './service.js';

// Transfers between outlets: sent at the average price, received (counted) at the other end; any shortfall is the variance.
export const transferView = id => {
  const t = db
    .prepare(
      `SELECT t.*, a.name AS from_name, b.name AS to_name FROM material_transfers t LEFT JOIN outlets a ON a.id = t.from_outlet LEFT JOIN outlets b ON b.id = t.to_outlet WHERE t.id = ?`,
    )
    .get(id);
  need(t, 'Transfer not found');
  t.items = db.prepare('SELECT ti.*, m.name, m.unit FROM transfer_items ti JOIN materials m ON m.id = ti.material_id WHERE ti.transfer_id = ?').all(id);
  return t;
};
export const getInvTransfers = () =>
  db
    .prepare('SELECT id FROM material_transfers ORDER BY id DESC LIMIT 200')
    .all()
    .map(r => transferView(r.id));
export const materialIndentView = id => {
  const i = db.prepare('SELECT mi.*, o.name AS outlet FROM material_indents mi LEFT JOIN outlets o ON o.id = mi.outlet_id WHERE mi.id = ?').get(id);
  need(i, 'Indent not found');
  i.items = db
    .prepare('SELECT ii.*, m.name, m.unit FROM material_indent_items ii JOIN materials m ON m.id = ii.material_id WHERE ii.indent_id = ? ORDER BY m.name')
    .all(id);
  return i;
};
export const getInvIndents = () =>
  db
    .prepare('SELECT id FROM material_indents ORDER BY id DESC LIMIT 200')
    .all()
    .map(r => materialIndentView(r.id));
export const postInvIndents = req => {
  const b = req.body || {};
  const items = (Array.isArray(b.items) ? b.items : []).map(i => ({ m: matRow(i.material_id), qty: r3(i.qty) })).filter(i => i.qty > 0);
  need(items.length && items.every(i => i.m), 'Add the materials production needs');
  const id = tx(() => {
    const iid = Number(
      db
        .prepare('INSERT INTO material_indents (outlet_id, needed_on, notes, raised_by) VALUES (?,?,?,?)')
        .run(requestContext().outletId, isDate(b.needed_on) ? b.needed_on : null, cleanText(b.notes, 300) || null, req.user.name).lastInsertRowid,
    );
    const ins = db.prepare('INSERT INTO material_indent_items (indent_id, material_id, qty) VALUES (?,?,?)');
    for (const i of items) ins.run(iid, i.m.id, i.qty);
    return iid;
  });
  return materialIndentView(id);
};
export const postInvIndentsByIdCancel = req => {
  const i = materialIndentView(req.params.id);
  need(i.status === 'open', i.status === 'partial' ? 'Part of this indent has been sent; it can no longer be cancelled' : `This indent is ${i.status}`);
  db.prepare("UPDATE material_indents SET status = 'cancelled' WHERE id = ?").run(i.id);
  return materialIndentView(i.id);
};
// R54: the purchase manager sends against the indent. When stores and production share one outlet the stock stays
// where it is and the issue is recorded; between outlets it travels like any transfer.
export function issueAgainstIndent(indentId, items, by) {
  const ind = materialIndentView(indentId);
  need(['open', 'partial'].includes(ind.status), `This indent is ${ind.status}`);
  const here = requestContext().outletId;
  for (const i of items) {
    const line = ind.items.find(x => x.material_id === i.m.id);
    need(line, `${i.m.name} isn't on this indent`);
    need(i.qty <= round2(line.qty - line.qty_sent) + 0.001, `${i.m.name}: only ${round2(line.qty - line.qty_sent)} ${i.m.unit} is left to send`);
    const have = db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM material_stock WHERE material_id = ? AND outlet_id = ?').get(i.m.id, here).q;
    need(i.qty <= have + 0.001, `${i.m.name}: only ${have} ${i.m.unit} in stock`);
  }
  const up = db.prepare('UPDATE material_indent_items SET qty_sent = qty_sent + ? WHERE indent_id = ? AND material_id = ?');
  for (const i of items) up.run(i.qty, ind.id, i.m.id);
  const left = db.prepare('SELECT COUNT(*) AS n FROM material_indent_items WHERE indent_id = ? AND qty_sent < qty - 0.0005').get(ind.id).n;
  db.prepare('UPDATE material_indents SET status = ? WHERE id = ?').run(left ? 'partial' : 'filled', ind.id);
  if (ind.outlet_id !== here) return { to: ind.outlet_id, ind };
  const tid = Number(
    db
      .prepare(
        "INSERT INTO material_transfers (from_outlet, to_outlet, notes, sent_by, status, received_by, received_at, indent_id) VALUES (?,?,?,?, 'received', ?, datetime('now','localtime'), ?)",
      )
      .run(here, here, `Issued to production against indent #${ind.id}`, by, by, ind.id).lastInsertRowid,
  );
  let value = 0;
  for (const i of items) {
    db.prepare('INSERT INTO transfer_items (transfer_id, material_id, qty_sent, qty_received, rate) VALUES (?,?,?,?,?)').run(
      tid,
      i.m.id,
      i.qty,
      i.qty,
      i.m.cost,
    );
    value += i.qty * i.m.cost;
  }
  db.prepare('UPDATE material_transfers SET value = ? WHERE id = ?').run(round2(value), tid);
  return { issued: tid, ind };
}
export const postInvTransfers = req => {
  const b = req.body || {};
  const items = (Array.isArray(b.items) ? b.items : []).map(i => ({ m: matRow(i.material_id), qty: r3(i.qty) })).filter(i => i.qty > 0);
  need(items.length && items.every(i => i.m), 'Add what goes');
  const against = b.indent_id ? tx(() => issueAgainstIndent(b.indent_id, items, req.user.name)) : null;
  if (against?.issued) return transferView(against.issued);
  const to = against ? against.to : activeOutlet(b.to_outlet);
  need(to && to !== requestContext().outletId, 'Choose the outlet it goes to');
  const id = tx(() => {
    const tid = Number(
      db
        .prepare('INSERT INTO material_transfers (from_outlet, to_outlet, notes, sent_by, indent_id) VALUES (?,?,?,?,?)')
        .run(
          requestContext().outletId,
          to,
          cleanText(b.notes, 300) || (against ? `Against indent #${against.ind.id}` : null),
          req.user.name,
          against?.ind.id ?? null,
        ).lastInsertRowid,
    );
    let value = 0;
    for (const i of items) {
      db.prepare('INSERT INTO transfer_items (transfer_id, material_id, qty_sent, rate) VALUES (?,?,?,?)').run(tid, i.m.id, i.qty, i.m.cost);
      moveMaterial(i.m.id, requestContext().outletId, -i.qty, 'transfer_out', {
        refType: 'transfer',
        refId: tid,
        by: req.user.name,
        note: `To ${outletById(to)?.name}`,
      });
      value += i.qty * i.m.cost;
    }
    db.prepare('UPDATE material_transfers SET value = ? WHERE id = ?').run(round2(value), tid);
    return tid;
  });
  return transferView(id);
};
export const postInvTransfersByIdReceive = req => {
  const t = transferView(req.params.id);
  need(t.status === 'sent', `This transfer is ${t.status}`);
  const got = new Map((Array.isArray(req.body?.items) ? req.body.items : []).map(i => [Number(i.material_id), r3(i.qty_received)]));
  tx(() => {
    for (const i of t.items) {
      const q = got.has(i.material_id) ? Math.max(0, got.get(i.material_id)) : i.qty_sent;
      db.prepare('UPDATE transfer_items SET qty_received = ? WHERE transfer_id = ? AND material_id = ?').run(q, t.id, i.material_id);
      moveMaterial(i.material_id, t.to_outlet, q, 'transfer_in', {
        rate: i.rate,
        refType: 'transfer',
        refId: t.id,
        by: req.user.name,
        note: `From ${t.from_name}`,
      });
    }
    db.prepare("UPDATE material_transfers SET status = 'received', received_by = ?, received_at = datetime('now','localtime') WHERE id = ?").run(
      req.user.name,
      t.id,
    );
  });
  return transferView(t.id);
};
export const postInvTransfersByIdCancel = req => {
  const t = transferView(req.params.id);
  need(t.status === 'sent', `This transfer is ${t.status}`);
  tx(() => {
    for (const i of t.items)
      moveMaterial(i.material_id, t.from_outlet, i.qty_sent, 'transfer_in', {
        rate: i.rate,
        refType: 'transfer',
        refId: t.id,
        by: req.user.name,
        note: 'Transfer cancelled',
      });
    db.prepare("UPDATE material_transfers SET status = 'cancelled', received_by = ?, received_at = datetime('now','localtime') WHERE id = ?").run(
      req.user.name,
      t.id,
    );
  });
  return transferView(t.id);
};
