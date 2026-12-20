// Cakes: the cake kitchen board, finishing a cake, and dispatch. See README.md.
import { loadOrder } from '../orders/service.js';
import { fulfilOrder } from '../billing/service.js';
import { db } from '../../db.js';
import { outletById } from '../outlets/service.js';
import { isDate, minutesBetween, nowLocal, today } from '../../lib/dates.js';
import { outletSql } from '../../lib/report-filters.js';
import { round2 } from '../../lib/money.js';
import { kitchenChefs, setChef } from './data.js';
import { saveImage, uploadUrl } from './service.js';
import { need } from '../../lib/http.js';
import { rolesOf } from '../staff/rights.js';
import { notify } from '../whatsapp/service.js';
import { cleanText } from '../../lib/text.js';

// R27: a settled pickup cake with nothing left to collect or give back is done: handed over, with its tax invoice.
// A delivery stays ready for the rider.
export function finishCake(id, by) {
  const o = loadOrder(id);
  if (o.stage && o.cake_settled_at && o.status === 'ready' && o.fulfillment !== 'delivery' && o.total - o.paid <= 0.009 && !(o.refund_due > 0.009))
    fulfilOrder(o, { taken_by: by });
}
// Kitchen board: what to make and by when, without prices, phone numbers or the guest's own instructions.
export function kitchenCard(o) {
  const items = db
    .prepare('SELECT name, qty, details FROM order_items WHERE order_id = ? ORDER BY id')
    .all(o.id)
    .map(i => ({ ...i, details: i.details ? JSON.parse(i.details) : null }));
  return {
    id: o.id,
    status: o.status,
    stage: o.stage,
    outlet: outletById(o.outlet_id)?.name,
    kitchen_by: o.kitchen_by,
    pickup_date: o.pickup_date,
    pickup_window: o.pickup_window,
    fulfillment: o.fulfillment,
    guest: o.customer_name,
    order_taken_by: o.order_taken_by,
    booked_at: o.created_at,
    ready_at: o.ready_at,
    chef: o.chef,
    chef_at: o.chef_at,
    prepared_photo: o.prepared_photo,
    cakes: items
      .filter(i => i.details?.kind === 'cake')
      .map(i => {
        const { guest_note, flavours, ...d } = i.details;
        return { qty: i.qty, details: { ...d, flavours: (flavours || []).map(f => ({ name: f.name, qty: f.qty, uom: f.uom })) } };
      }),
    addons: items.filter(i => i.details?.kind === 'cake_addon').map(i => ({ name: i.name, qty: i.qty, unit: i.details.unit })),
  };
}
export const getCakeKitchen = () =>
  db
    .prepare(
      `SELECT o.*, c.name AS customer_name FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
    WHERE o.stage IN ('punched','inprocess') AND (o.status = 'open' OR (o.status = 'ready' AND date(o.ready_at) = ?))
    ORDER BY o.status = 'ready', o.kitchen_by, o.id`,
    )
    .all(today())
    .map(kitchenCard);
// R26: one row per cake order delivered in the period. Late is measured against the kitchen deadline (R18).
export function kitchenReportRows(p, range) {
  const now = nowLocal();
  return db
    .prepare(
      `SELECT o.*, c.name AS customer_name FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
    WHERE o.stage IS NOT NULL AND o.status NOT IN ('quote', 'cancelled') AND o.pickup_date BETWEEN ? AND ? ${outletSql(p, 'o.outlet_id')} ORDER BY o.pickup_date, o.pickup_window, o.id`,
    )
    .all(range.from, range.to)
    .map(o => {
      const card = kitchenCard(o),
        flavours = card.cakes.flatMap(c => c.details.flavours.map(f => ({ ...f, qty: f.qty * (c.qty || 1) })));
      const late = o.kitchen_by ? Math.round((Date.parse((o.ready_at || now).replace(' ', 'T')) - Date.parse(o.kitchen_by.replace(' ', 'T'))) / 60000) : null;
      return {
        id: o.id,
        card,
        bill: `#${o.id}`,
        outlet: card.outlet || '',
        day: o.pickup_date,
        time: o.pickup_window || '',
        guest: card.guest || '',
        cake: flavours.map(f => `${f.qty} ${f.uom} ${f.name}`).join(', '),
        type: card.cakes
          .map(c => c.details.cake_type)
          .filter(Boolean)
          .join(', '),
        kg: round2(flavours.filter(f => f.uom === 'kg').reduce((a, f) => a + f.qty, 0)),
        state: o.status === 'fulfilled' ? 'Completed' : o.status === 'ready' ? 'Prepared' : o.stage === 'inprocess' ? 'In process' : 'Pending',
        chef: o.chef || '',
        due: o.kitchen_by || '',
        ready: o.ready_at || '',
        minutes: o.chef_at && o.ready_at ? Math.round(minutesBetween(o.chef_at, o.ready_at)) : null,
        late: late > 0 ? late : 0,
        on_time: late == null ? '' : late <= 0 ? (o.ready_at ? 'On time' : '') : o.ready_at ? 'Late' : 'Overdue',
      };
    })
    .filter(r => r.card.cakes.length); // orders from before the cake form have no cake details to report
}
export const getCakeKitchenBoard = req => {
  const { from, to, time_from, time_to, outlet } = req.query;
  const dated = isDate(from) || isDate(to),
    day = today();
  const now = db.prepare("SELECT strftime('%Y-%m-%d %H:%M', 'now', 'localtime') AS n").get().n;
  const range = ['o.pickup_date BETWEEN ? AND ?', isDate(from) ? from : '0000-00-00', isDate(to) ? to : '9999-12-31'];
  const cards = (where, ...args) => {
    const sql = ['o.stage IS NOT NULL', where],
      vals = [...args];
    if (/^\d\d:\d\d$/.test(String(time_from || ''))) {
      sql.push('o.pickup_window >= ?');
      vals.push(time_from);
    }
    if (/^\d\d:\d\d$/.test(String(time_to || ''))) {
      sql.push('o.pickup_window <= ?');
      vals.push(time_to);
    }
    if (Number(outlet)) {
      sql.push('o.outlet_id = ?');
      vals.push(Number(outlet));
    }
    return db
      .prepare(
        `SELECT o.*, c.name AS customer_name FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE ${sql.join(' AND ')} ORDER BY o.kitchen_by, o.id`,
      )
      .all(...vals)
      .map(kitchenCard);
  };
  const onDay = dated ? range : ['o.pickup_date = ?', day];
  return {
    now,
    today: day,
    pending: cards(`o.status = 'open' AND o.stage = 'punched' AND ${onDay[0]}`, ...onDay.slice(1)),
    inprocess: cards(`o.status = 'open' AND o.stage = 'inprocess' AND ${onDay[0]}`, ...onDay.slice(1)),
    prepared: cards(
      `o.status IN ('ready', 'fulfilled') AND o.ready_at IS NOT NULL AND ${dated ? range[0] : '(o.pickup_date = ? OR date(o.ready_at) = ?)'}`,
      ...(dated ? range.slice(1) : [day, day]),
    ),
    delayed: cards(`o.status = 'open' AND o.kitchen_by < ?${dated ? ` AND ${range[0]}` : ''}`, now, ...(dated ? range.slice(1) : [])),
    future: cards(`o.status = 'open' AND o.pickup_date > ?${dated ? ` AND ${range[0]}` : ''}`, day, ...(dated ? range.slice(1) : [])),
    chefs: kitchenChefs(),
    outlets: db.prepare('SELECT id, name FROM outlets WHERE active = 1 ORDER BY sort, id').all(),
    categories: db
      .prepare("SELECT DISTINCT category FROM cake_album WHERE category != '' ORDER BY category COLLATE NOCASE")
      .all()
      .map(r => r.category),
  };
};
export const postCakeKitchenPhoto = req => ({ url: saveImage(req.body.data_url) });
export const kitchenOrder = id => {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  need(o && o.stage && o.status === 'open', 'This cake is not waiting in the kitchen');
  return o;
};
export const postCakeKitchenByIdAssign = req => {
  const o = kitchenOrder(req.params.id);
  const chef = db.prepare('SELECT id, name, roles FROM users WHERE id = ? AND active = 1').get(Number(req.body?.chef_id));
  need(chef && rolesOf(chef).includes('kitchen'), 'Choose a kitchen staff member');
  setChef(o, chef);
  return kitchenCard(db.prepare('SELECT o.*, c.name AS customer_name FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.id = ?').get(o.id));
};
export const postCakeKitchenByIdPrepared = req => {
  const o = kitchenOrder(req.params.id),
    b = req.body || {};
  need(o.stage === 'inprocess', 'Start preparing this cake first');
  const photo = uploadUrl(b.photo, 'jpg|png|webp');
  need(photo, 'Add a photo of the finished cake');
  if (b.album) {
    const category = cleanText(b.category, 60);
    need(category, 'Choose a category for the album');
    const minQty = b.min_qty === '' || b.min_qty == null ? null : Number(b.min_qty);
    need(minQty === null || minQty > 0, 'Enter a valid minimum quantity');
    const name = kitchenCard(o)
      .cakes.flatMap(c => c.details.flavours.map(f => f.name))
      .join(' + ');
    db.prepare('INSERT INTO cake_album (category, name, photo, min_qty) VALUES (?, ?, ?, ?)').run(category, cleanText(name, 80), photo, minQty);
  }
  db.prepare("UPDATE orders SET status = 'ready', ready_at = datetime('now','localtime'), prepared_photo = ? WHERE id = ?").run(photo, o.id);
  notify(o.id, 'ready');
  return { ok: true };
};
export const getDispatch = () =>
  db
    .prepare(
      `SELECT o.id, o.outlet_id, o.pickup_date, o.pickup_window, o.delivery_address, o.delivery_note, o.recipient_name, o.recipient_phone,
    o.storage_spot, o.total - o.paid AS balance, c.name AS customer_name, c.phone AS customer_phone,
    (SELECT GROUP_CONCAT(CASE WHEN qty = CAST(qty AS INTEGER) THEN CAST(qty AS INTEGER) ELSE qty END || '× ' || name, ', ') FROM order_items WHERE order_id = o.id) AS summary
  FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
  WHERE o.status = 'ready' AND o.fulfillment = 'delivery' AND o.type = 'order' AND (o.stage IS NULL OR o.cake_settled_at IS NOT NULL) ORDER BY o.pickup_date, o.pickup_window, o.id`,
    )
    .all()
    .map(o => ({ ...o, balance: round2(o.balance), outlet: outletById(o.outlet_id)?.name }));
export const postDispatchByIdDelivered = req => {
  const o = loadOrder(req.params.id);
  need(o.status === 'ready' && o.fulfillment === 'delivery', 'This delivery is not ready');
  const { id } = fulfilOrder(o, { payments: req.body.payments, taken_by: req.body.taken_by });
  return { id, ok: true };
};
