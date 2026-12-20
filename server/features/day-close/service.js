// Day close: the business rules. See README.md.
import { backupNow } from '../../backup.js';
import { db, getSettings, tx } from '../../db.js';
import { outletById } from '../outlets/service.js';
import { can, hasRight } from '../staff/rights.js';
import { findUserByPin, pinGuard, pinResult } from '../staff/sign-in.js';
import { clockAction } from '../staff/staff.js';
import { addDaysStr, fmtShort, isDate, nowLocal, today } from '../../lib/dates.js';
import { HttpError, need } from '../../lib/http.js';
import { round2 } from '../../lib/money.js';
import { col, sum } from '../../lib/report-filters.js';
import { requestContext } from '../../platform/context.js';
import { cancelOrder } from '../billing/service.js';
import { loadOrder, orderListSql } from '../orders/service.js';
import { clockedIn, currentDay, dayEvent, drawerBills, openDrawer } from './data.js';
import { moveStock, stockChange } from '../stock/service.js';

export const billsTotal = bills => round2(bills.reduce((a, b) => a + b.total, 0));
// R31: the sales in this drawer's time, the money taken, and what makes up any difference between them.
export function drawerSales(s, pays, isAdvance) {
  const bills = drawerBills(s),
    counted = new Set(bills.map(b => b.id));
  const sold = bills.filter(b => b.type === 'sale' && b.bill_kind !== 'return'),
    handed = bills.filter(b => b.type !== 'sale'),
    returned = bills.filter(b => b.bill_kind === 'return');
  const total = billsTotal(bills),
    taken = round2(pays.reduce((a, p) => a + p.amount, 0));
  const here = new Map(); // what this drawer took on each bill, advances apart
  let advances = 0,
    earlier = 0;
  for (const p of pays) {
    if (isAdvance(p)) advances += p.amount;
    else if (counted.has(p.order_id)) here.set(p.order_id, (here.get(p.order_id) || 0) + p.amount);
    else earlier += p.amount;
  }
  const used = new Map(
    db
      .prepare(
        `SELECT p.order_id, SUM(p.amount) AS n FROM payments p JOIN orders o ON o.id = p.order_id
    WHERE o.type = 'order' AND p.amount > 0 AND p.created_at < o.fulfilled_at AND o.id IN (${handed.map(b => b.id).join(',') || 0}) GROUP BY p.order_id`,
      )
      .all()
      .map(r => [r.order_id, r.n]),
  );
  const open = b => round2(b.total - (used.get(b.id) || 0) - (here.get(b.id) || 0));
  const dues = bills.filter(b => b.bill_kind === 'due' && Math.abs(open(b)) > 0.009),
    others = bills.filter(b => b.bill_kind !== 'due' && Math.abs(open(b)) > 0.009);
  const sumOpen = list => round2(list.reduce((a, b) => a + open(b), 0));
  const why = [
    { label: 'Advances received', amount: round2(advances) },
    { label: 'Advances used in completed orders', amount: -round2([...used.values()].reduce((a, n) => a + n, 0)) },
    { label: `Due bills, finance collects (${dues.length})`, amount: -sumOpen(dues) },
    { label: `Other bills not paid here (${others.length})`, amount: -sumOpen(others) },
    { label: 'Taken on earlier bills', amount: round2(earlier) },
  ].filter(x => Math.abs(x.amount) > 0.009);
  // A second drawer the same day: this drawer's sales are only part of the day's.
  const sameDay = db.prepare('SELECT * FROM drawer_sessions WHERE business_date = ? AND outlet_id = ? AND id != ?').all(s.business_date, s.outlet_id, s.id);
  return {
    walkin: { n: sold.length, total: billsTotal(sold) },
    orders: { n: handed.length, total: billsTotal(handed) },
    returns: { n: returned.length, total: billsTotal(returned) },
    total,
    tax: round2(bills.reduce((a, b) => a + b.tax, 0)),
    bills: bills.length,
    taken,
    difference: round2(taken - total),
    why,
    day_total: sameDay.length ? round2(total + sameDay.reduce((a, d) => a + billsTotal(drawerBills(d)), 0)) : null,
  };
}
export function zReport(id) {
  const s = db.prepare('SELECT * FROM drawer_sessions WHERE id = ?').get(id);
  if (!s) throw new HttpError(404, 'Drawer session not found');
  const pays = db.prepare(`SELECT p.*, o.type, o.fulfilled_at FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.drawer_session_id = ?`).all(id);
  // An advance is money taken on a pre-order before it is handed over: it is not a sale until the handover bill.
  const isAdvance = p => p.type === 'order' && p.amount > 0 && (!p.fulfilled_at || p.created_at < p.fulfilled_at);
  const moves = db.prepare('SELECT * FROM drawer_movements WHERE session_id = ? ORDER BY id').all(id);
  const byMethod = [
    ...pays
      .reduce((m, p) => {
        const x = m.get(p.method) || { method: p.method.toUpperCase(), count: 0, taken: 0, refunded: 0 };
        x.count++;
        if (p.amount < 0) x.refunded = round2(x.refunded - p.amount);
        else x.taken = round2(x.taken + p.amount);
        return m.set(p.method, x);
      }, new Map())
      .values(),
  ].map(x => ({ ...x, net: round2(x.taken - x.refunded) }));
  const cashPays = pays.filter(p => p.method === 'cash');
  const cash = {
    float: s.opening_float,
    sales: round2(cashPays.filter(p => p.amount > 0 && !isAdvance(p)).reduce((a, p) => a + p.amount, 0)),
    advances: round2(cashPays.filter(isAdvance).reduce((a, p) => a + p.amount, 0)),
    refunds: round2(-cashPays.filter(p => p.amount < 0).reduce((a, p) => a + p.amount, 0)),
    paid_in: round2(moves.filter(m => m.kind === 'paid_in').reduce((a, m) => a + m.amount, 0)),
    paid_out: round2(moves.filter(m => m.kind === 'paid_out').reduce((a, m) => a + m.amount, 0)),
  };
  cash.expected = round2(cash.float + cash.sales + cash.advances - cash.refunds + cash.paid_in - cash.paid_out);
  const advances = { received: round2(pays.filter(isAdvance).reduce((a, p) => a + p.amount, 0)) };
  advances.adjusted = round2(
    db
      .prepare(
        `SELECT COALESCE(SUM(p.amount),0) AS n FROM orders o JOIN payments p ON p.order_id = o.id
    WHERE o.type = 'order' AND o.outlet_id = ? AND o.fulfilled_at >= ? AND o.fulfilled_at <= COALESCE(?, datetime('now','localtime')) AND p.created_at < o.fulfilled_at AND p.amount > 0`,
      )
      .get(s.outlet_id, s.opened_at, s.closed_at).n,
  );
  const orderIds = [...new Set(pays.map(p => p.order_id))];
  const tax = orderIds.length
    ? db
        .prepare(
          `SELECT COALESCE(SUM(tax),0) AS tax, COALESCE(SUM(discount),0) AS discounts FROM orders WHERE id IN (${orderIds.map(() => '?').join(',')}) AND type = 'sale' AND status != 'cancelled'`,
        )
        .get(...orderIds)
    : { tax: 0, discounts: 0 };
  return {
    ...s,
    counts: s.counts ? JSON.parse(s.counts) : null,
    by_method: byMethod,
    cash,
    movements: moves,
    advances,
    sales: drawerSales(s, pays, isAdvance),
    transactions: orderIds.length,
    tax: tax.tax,
    discounts: tax.discounts,
    difference: s.counted_cash != null ? round2(s.counted_cash - (s.expected_cash ?? cash.expected)) : null,
    counted: s.counted_cash,
  };
}
// Without the right to see it, the cash the drawer should hold stays hidden until it is counted and closed.
export const blindZ = (req, z) => (hasRight(req.user, 'drawer.expected') ? z : { ...z, cash: { ...z.cash, expected: null } });
export const getDrawer = req => {
  const s = openDrawer();
  return { open: s ? blindZ(req, zReport(s.id)) : null };
};
export const postDrawerOpen = req => {
  need(!openDrawer(), 'A drawer is already open — close it first');
  const float = round2(req.body.float);
  need(float >= 0, 'Float cannot be negative');
  const id = Number(
    db.prepare('INSERT INTO drawer_sessions (opened_by, opening_float, outlet_id) VALUES (?, ?, ?)').run(req.user.name, float, requestContext().outletId)
      .lastInsertRowid,
  );
  return zReport(id);
};
export const postDrawerMove = req => {
  const s = openDrawer();
  need(s, 'Open the drawer first');
  need(['paid_in', 'paid_out'].includes(req.body.kind), 'Choose paid in or paid out');
  const amount = round2(req.body.amount);
  need(amount > 0, 'Amount must be positive');
  need(String(req.body.reason || '').trim(), 'Give a reason');
  db.prepare('INSERT INTO drawer_movements (session_id, kind, amount, reason, created_by) VALUES (?, ?, ?, ?, ?)').run(
    s.id,
    req.body.kind,
    amount,
    req.body.reason.trim(),
    req.user.name,
  );
  return blindZ(req, zReport(s.id));
};
export const postDrawerClose = req => {
  const s = openDrawer();
  need(s, 'No drawer is open');
  const counts = req.body.counts && typeof req.body.counts === 'object' ? req.body.counts : {};
  let counted = 0;
  for (const [denom, n] of Object.entries(counts)) {
    need(Number(n) >= 0 && Number.isInteger(Number(n)), 'Counts must be whole numbers');
    counted += Number(denom) * Number(n);
  }
  counted = round2(counted + Math.max(0, Number(req.body.coins) || 0));
  const z = zReport(s.id);
  db.prepare(
    `UPDATE drawer_sessions SET closed_at = datetime('now','localtime'), closed_by = ?, expected_cash = ?, counted_cash = ?, counts = ?, notes = ? WHERE id = ?`,
  ).run(req.user.name, z.cash.expected, counted, JSON.stringify({ ...counts, coins: Number(req.body.coins) || 0 }), req.body.notes || null, s.id);
  return zReport(s.id);
};
export const getDrawerSessionsById = req => zReport(Number(req.params.id));
export const hhmm = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
export function period(outlet = requestContext().outletId) {
  const d = currentDay(outlet);
  if (!d) return { mode: 'start', day: null };
  const t = today();
  const rolled = d.date < t && (d.date < addDaysStr(t, -1) || hhmm() >= (getSettings().day_rollover_time || '05:00'));
  if (d.status === 'open') return { mode: rolled ? 'unclosed' : 'open', day: d };
  if (rolled) return { mode: d.status === 'closed' ? 'start' : 'unclosed', day: d };
  return { mode: 'late', day: d }; // prepared or closed today: selling continues as late sales
}
export const realPayments = "p.method != 'credit'";
// A day's figures are always for one outlet (the current one).
export function paymentTotals(date, late, outlet = requestContext().outletId) {
  const rows = db
    .prepare(
      `SELECT p.method, COUNT(*) AS n, ROUND(SUM(CASE WHEN p.amount > 0 THEN p.amount ELSE 0 END), 2) AS taken,
      ROUND(SUM(CASE WHEN p.amount < 0 THEN -p.amount ELSE 0 END), 2) AS refunded, ROUND(SUM(p.amount), 2) AS net
    FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.business_date = ? AND p.late = ? AND o.outlet_id = ? AND p.finance_settled = 0 AND ${realPayments}
    GROUP BY p.method ORDER BY p.method`,
    )
    .all(date, late ? 1 : 0, outlet);
  return { rows, net: round2(rows.reduce((a, r) => a + r.net, 0)), byMethod: Object.fromEntries(rows.map(r => [r.method, r.net])) };
}
export function lateSummary(date, outlet = requestContext().outletId) {
  const pays = db
    .prepare(
      `SELECT p.*, o.type FROM payments p JOIN orders o ON o.id = p.order_id
    WHERE p.business_date = ? AND p.late = 1 AND o.outlet_id = ? AND p.finance_settled = 0 AND ${realPayments} ORDER BY p.id`,
    )
    .all(date, outlet);
  const t = paymentTotals(date, true, outlet);
  return {
    count: pays.length,
    orders: new Set(pays.map(p => p.order_id)).size,
    total: t.net,
    by_method: t.byMethod,
    cash: t.byMethod.cash || 0,
    payments: pays,
    sales: db
      .prepare(
        "SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM orders WHERE business_date = ? AND late = 1 AND type = 'sale' AND status != 'cancelled' AND outlet_id = ?",
      )
      .get(date, outlet),
  };
}
// The day's figures, excluding late sales (they are reported separately).
export function daySummary(date, outlet = requestContext().outletId) {
  const one = sql => db.prepare(sql).get(date, outlet);
  const sales = one(
    "SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total, COALESCE(SUM(tax), 0) AS tax, COALESCE(SUM(CASE WHEN bill_kind = 'comp' THEN 0 ELSE discount END), 0) AS discount FROM orders WHERE business_date = ? AND outlet_id = ? AND late = 0 AND type = 'sale' AND status != 'cancelled'",
  );
  const comp = one(
    "SELECT COUNT(*) AS n, COALESCE(SUM(subtotal), 0) AS value FROM orders WHERE business_date = ? AND outlet_id = ? AND late = 0 AND bill_kind = 'comp' AND status != 'cancelled'",
  );
  const due = one(
    "SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total, COALESCE(SUM(total - paid), 0) AS owed FROM orders WHERE business_date = ? AND outlet_id = ? AND late = 0 AND bill_kind = 'due' AND status != 'cancelled'",
  );
  const taken = one(
    "SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM orders WHERE business_date = ? AND outlet_id = ? AND late = 0 AND type IN ('order','wholesale') AND status NOT IN ('cancelled','quote')",
  );
  const quotes = one("SELECT COUNT(*) AS n FROM orders WHERE business_date = ? AND outlet_id = ? AND late = 0 AND status = 'quote'");
  const overrides = one('SELECT COUNT(*) AS n FROM orders WHERE business_date = ? AND outlet_id = ? AND late = 0 AND override_note IS NOT NULL');
  const drawers = db
    .prepare('SELECT id FROM drawer_sessions WHERE business_date = ? AND outlet_id = ? ORDER BY id')
    .all(date, outlet)
    .map(r => zReport(r.id));
  const waste = db
    .prepare(
      `SELECT m.kind, ROUND(SUM(-m.qty), 2) AS qty, ROUND(SUM(-m.qty * p.price), 2) AS value, ROUND(SUM(-m.qty * COALESCE(p.cost, 0)), 2) AS cost
    FROM stock_movements m JOIN products p ON p.id = m.product_id WHERE m.business_date = ? AND m.outlet_id = ? AND m.late = 0 AND m.kind IN ('waste','staff') GROUP BY m.kind`,
    )
    .all(date, outlet);
  const w = k => waste.find(x => x.kind === k) || { qty: 0, value: 0, cost: 0 };
  return {
    sales: { n: sales.n, total: round2(sales.total), tax: round2(sales.tax), discount: round2(sales.discount) },
    taken: { n: taken.n, total: round2(taken.total) },
    quotes: quotes.n,
    overrides: overrides.n,
    comp: { n: comp.n, value: round2(comp.value) },
    due: { n: due.n, total: round2(due.total), owed: round2(due.owed) },
    payments: paymentTotals(date, false, outlet),
    drawers: drawers.map(z => ({
      id: z.id,
      opened_by: z.opened_by,
      closed_by: z.closed_by,
      float: z.cash.float,
      expected: z.cash.expected,
      counted: z.counted,
      difference: z.difference,
    })),
    waste: w('waste'),
    staff_use: w('staff'),
  };
}
export const getDashboard = () => {
  const t = today();
  const outlets = db
    .prepare('SELECT * FROM outlets WHERE active = 1 ORDER BY id')
    .all()
    .map(o => {
      const per = period(o.id),
        d = per.day;
      const one = (sql, ...a) => db.prepare(sql).get(...a);
      const sales = one(
        "SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM orders WHERE outlet_id = ? AND type = 'sale' AND status != 'cancelled' AND date(created_at) = ?",
        o.id,
        t,
      );
      const taken = one(
        "SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM orders WHERE outlet_id = ? AND type != 'sale' AND status NOT IN ('cancelled','quote') AND date(created_at) = ?",
        o.id,
        t,
      );
      const pays = db
        .prepare(
          `SELECT p.method, ROUND(SUM(p.amount), 2) AS net FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE o.outlet_id = ? AND date(p.created_at) = ? AND ${realPayments} GROUP BY p.method`,
        )
        .all(o.id, t);
      const due = one(
        "SELECT COUNT(*) AS n, COALESCE(SUM(status = 'ready'), 0) AS ready FROM orders WHERE outlet_id = ? AND pickup_date = ? AND type != 'sale' AND status IN ('open','ready')",
        o.id,
        t,
      );
      const low = one(
        `SELECT COUNT(*) AS n FROM products p LEFT JOIN outlet_stock os ON os.product_id = p.id AND os.outlet_id = ?
      LEFT JOIN outlet_products op ON op.product_id = p.id AND op.outlet_id = ?
      WHERE p.active = 1 AND p.track_stock = 1 AND p.kind = 'standard' AND COALESCE(op.active, 1) = 1 AND COALESCE(os.stock, 0) <= p.low_stock`,
        o.id,
        o.id,
      ).n;
      const expiring = one('SELECT COALESCE(SUM(qty_left), 0) AS q FROM stock_batches WHERE outlet_id = ? AND qty_left > 0 AND expires_on <= ?', o.id, t).q;
      const indents =
        o.kind === 'kitchen'
          ? one("SELECT COUNT(*) AS n FROM indents WHERE kitchen_id = ? AND status = 'submitted' AND date <= ?", o.id, addDaysStr(t, 1)).n
          : one("SELECT COUNT(*) AS n FROM indents WHERE outlet_id = ? AND status = 'dispatched'", o.id).n;
      return {
        id: o.id,
        name: o.name,
        kind: o.kind,
        mode: per.mode,
        day: d && { date: d.date, status: d.status, prepared_by: d.prepared_by, closed_by: d.closed_by },
        drawer_open: !!openDrawer(o.id),
        sales: { n: sales.n, total: round2(sales.total) },
        taken: { n: taken.n, total: round2(taken.total) },
        payments: Object.fromEntries(pays.map(p => [p.method, p.net])),
        due: due.n,
        ready: due.ready,
        low_stock: low,
        expiring: round2(expiring),
        indents,
      };
    });
  const quotes = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM orders WHERE status = 'quote'").get();
  const overdue = db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(total - paid), 0) AS owed FROM orders
    WHERE type = 'wholesale' AND status = 'fulfilled' AND total - paid > 0.009 AND due_date IS NOT NULL AND due_date < ?`,
    )
    .get(t);
  const days = [];
  for (let i = 6; i >= 0; i--) days.push(addDaysStr(t, -i));
  const trend = days.map(date => ({
    date,
    total: round2(
      db
        .prepare(
          `SELECT COALESCE(SUM(total), 0) AS s FROM orders
    WHERE status NOT IN ('cancelled','quote') AND date(created_at) = ?`,
        )
        .get(date).s,
    ),
  }));
  return { today: t, outlets, quotes: { n: quotes.n, total: round2(quotes.total) }, overdue: { n: overdue.n, owed: round2(overdue.owed) }, trend };
};
export function trackedProducts() {
  const d = currentDay()?.date || today();
  return db
    .prepare(
      `SELECT p.id, p.name, p.category, COALESCE(os.stock, 0) AS stock, COALESCE(op.price, p.price) AS price, p.cost, p.shelf_life_days,
      (SELECT COALESCE(SUM(qty_left), 0) FROM stock_batches b WHERE b.product_id = p.id AND b.outlet_id = ? AND b.qty_left > 0 AND b.expires_on <= ?) AS expiring
    FROM products p LEFT JOIN outlet_stock os ON os.product_id = p.id AND os.outlet_id = ?
      LEFT JOIN outlet_products op ON op.product_id = p.id AND op.outlet_id = ?
    WHERE p.active = 1 AND p.track_stock = 1 AND p.kind = 'standard' AND COALESCE(op.active, 1) = 1 ORDER BY p.category, p.name`,
    )
    .all(requestContext().outletId, d, requestContext().outletId, requestContext().outletId);
}
export const getDay = () => {
  const per = period();
  const d = per.day;
  const s = getSettings();
  const can_start = !d || (d.status === 'closed' && d.date < today());
  return {
    mode: per.mode,
    today: today(),
    day: d && { ...d, eod: undefined, summary: undefined },
    can_start,
    late: d && d.status !== 'open' ? lateSummary(d.date) : null,
    rollover: s.day_rollover_time || '05:00',
    maker_checker: s.eod_maker_checker === '1',
  };
};
export const getDayStart = () => {
  const d = currentDay();
  return {
    last: d && { ...d, eod: undefined, summary: undefined },
    late: d && d.status === 'closed' ? lateSummary(d.date) : null,
    drawer_open: !!openDrawer(),
    products: trackedProducts(),
  };
};
export const postDayStart = req => {
  const last = currentDay();
  if (last && last.status !== 'closed')
    throw new HttpError(409, `${fmtShort(last.date)} hasn't been closed yet — finish its End of Day first`, { code: 'DAY', mode: 'unclosed' });
  need(!last || last.date < today(), 'Today has already been started');
  const late = last ? lateSummary(last.date) : null;
  if (late?.count) need(req.body.late_ack, `Confirm the ${late.count} late sale payment${late.count > 1 ? 's' : ''} from ${fmtShort(last.date)} first`);
  const float = round2(req.body.opening_float);
  need(float >= 0, 'Enter the opening float (0 if none)');
  const baked = (Array.isArray(req.body.baked) ? req.body.baked : []).filter(b => Number(b.qty) > 0);
  const by = req.user.name;
  tx(() => {
    const id = Number(
      db.prepare('INSERT INTO business_days (outlet_id, date, opened_by, opening_float) VALUES (?, ?, ?, ?)').run(requestContext().outletId, today(), by, float)
        .lastInsertRowid,
    );
    dayEvent(id, 'opened', by, req.body.note || null, {
      opening_float: float,
      late_ack: late?.count ? { date: last.date, ...late, payments: undefined } : null,
    });
    for (const b of baked) stockChange(Number(b.product_id), { kind: 'baked', qty: b.qty }, by);
    if (!openDrawer())
      db.prepare('INSERT INTO drawer_sessions (opened_by, opening_float, outlet_id) VALUES (?, ?, ?)').run(by, float, requestContext().outletId);
  });
  return { ok: true, day: currentDay() };
};
// ----- End of Day -----
export function eodSheet() {
  const d = currentDay();
  need(d && d.status !== 'closed', 'There is no open day to close');
  const due = db
    .prepare(
      `${orderListSql} WHERE o.pickup_date <= ? AND o.status IN ('open','ready') AND o.type IN ('order','wholesale') AND o.outlet_id = ?
    ORDER BY o.pickup_date, o.pickup_window, o.id`,
    )
    .all(d.date, requestContext().outletId);
  const pay = paymentTotals(d.date, false);
  const drawer = openDrawer();
  const s = getSettings();
  return {
    day: { ...d, eod: d.eod ? JSON.parse(d.eod) : null, summary: undefined },
    due,
    quotes_due: db
      .prepare("SELECT COUNT(*) AS n FROM orders WHERE pickup_date <= ? AND status = 'quote' AND outlet_id = ?")
      .get(d.date, requestContext().outletId).n,
    drawer_open: drawer ? zReport(drawer.id) : null,
    payments: pay,
    drawers: daySummary(d.date).drawers,
    products: trackedProducts(),
    pending_links: db
      .prepare(
        `SELECT pr.*, c.name AS customer_name FROM payment_requests pr JOIN orders o ON o.id = pr.order_id
      LEFT JOIN customers c ON c.id = o.customer_id WHERE pr.status = 'pending' AND o.status != 'cancelled' AND o.outlet_id = ? ORDER BY pr.id`,
      )
      .all(requestContext().outletId),
    online_waiting: db.prepare("SELECT COUNT(*) AS n FROM orders WHERE status = 'quote' AND channel = 'shop' AND outlet_id = ?").get(requestContext().outletId)
      .n,
    clocked_in: clockedIn().map(e => ({ name: e.name, since: e.clock_in, on_break: !!e.break_started })),
    waste_reasons: String(s.waste_reasons || '')
      .split('\n')
      .map(x => x.trim())
      .filter(Boolean),
    maker_checker: s.eod_maker_checker === '1',
  };
}
export const getDayEod = () => eodSheet();
export const postDayEodOrdersById = req => {
  const d = currentDay();
  need(d && d.status === 'open', 'The day is not open');
  const o = loadOrder(req.params.id);
  need(['open', 'ready'].includes(o.status), `Order is already ${o.status}`);
  const by = requestContext().approver || req.user.name;
  if (req.body.action === 'move') {
    const to = req.body.date || addDaysStr(d.date, 1);
    need(isDate(to) && to > d.date, 'Pick a later date');
    db.prepare('UPDATE orders SET pickup_date = ? WHERE id = ?').run(to, o.id);
    dayEvent(d.id, 'order_moved', by, req.body.note || null, { order_id: o.id, from: o.pickup_date, to });
  } else if (req.body.action === 'noshow') {
    tx(() => {
      cancelOrder(o, by, req.body.note ? `No-show: ${req.body.note}` : 'No-show');
      db.prepare(`UPDATE orders SET status = 'cancelled', notes = TRIM(COALESCE(notes || ' · ', '') || ?) WHERE id = ?`).run(
        `No-show on ${fmtShort(d.date)}`,
        o.id,
      );
      dayEvent(d.id, 'order_noshow', by, req.body.note || null, { order_id: o.id, paid: o.paid, total: o.total });
    });
  } else throw new HttpError(400, 'Unknown action');
  return loadOrder(o.id);
};
export const postDayEodPrepare = req => {
  const sheet = eodSheet();
  const d = sheet.day;
  need(d.status === 'open', 'This day has already been prepared — a manager must approve or send it back');
  need(!sheet.due.length, `${sheet.due.length} order${sheet.due.length > 1 ? 's are' : ' is'} still due — complete, move or mark no-show first`);
  const held = db.prepare('SELECT COUNT(*) AS n FROM held_carts WHERE deleted_at IS NULL').get().n;
  need(!held, `${held} held bill${held > 1 ? 's are' : ' is'} still open: resume or delete ${held > 1 ? 'them' : 'it'} first`); // R6
  const estimates = db.prepare("SELECT COUNT(*) AS n FROM estimates WHERE status = 'open' AND outlet_id = ?").get(requestContext().outletId).n;
  need(
    !estimates,
    `${estimates} estimate${estimates > 1 ? 's are' : ' is'} still waiting at the cashier: collect or void ${estimates > 1 ? 'them' : 'it'} first`,
  ); // R35
  const unpaid = db
    .prepare(
      "SELECT COUNT(*) AS n FROM orders WHERE cashier_pending = 1 AND status != 'cancelled' AND total - paid > 0.009 AND (stage IS NULL OR cake_settled_at IS NOT NULL)",
    )
    .get().n;
  need(!unpaid, `${unpaid} bill${unpaid > 1 ? 's are' : ' is'} unpaid at the cashier: collect or cancel ${unpaid > 1 ? 'them' : 'it'} first`); // R35
  need(!sheet.drawer_open, 'Count and close the cash drawer first');
  const b = req.body || {};
  // UPI and card: what the bank / machine says against what the till recorded.
  const recon = {};
  for (const m of ['upi', 'card']) {
    const actual = Number(b.recon?.[m]);
    need(
      b.recon?.[m] !== '' && b.recon?.[m] != null && Number.isFinite(actual) && actual >= 0,
      `Enter the ${m.toUpperCase()} total from the ${m === 'upi' ? 'UPI app / bank' : 'card machine'}`,
    );
    const system = round2(sheet.payments.byMethod[m] || 0);
    recon[m] = { system, actual: round2(actual), difference: round2(actual - system) };
  }
  const reconNote = String(b.recon?.note || '').trim();
  if (Object.values(recon).some(r => Math.abs(r.difference) > 0.009)) need(reconNote, 'Explain the UPI / card difference in the note');
  // Leftovers: every stock-tracked product is counted and split into carry over, waste and staff use.
  const given = new Map((Array.isArray(b.leftovers) ? b.leftovers : []).map(l => [Number(l.product_id), l]));
  const leftovers = sheet.products.map(p => {
    const l = given.get(p.id);
    need(l && l.counted !== '' && l.counted != null && Number(l.counted) >= 0, `Count what's left of ${p.name}`);
    const counted = round2(l.counted),
      waste = round2(l.waste || 0),
      staff = round2(l.staff || 0);
    need(waste >= 0 && staff >= 0 && waste + staff <= counted + 0.001, `${p.name}: waste and staff use can't be more than what's left`);
    const reason = String(l.waste_reason || '').trim();
    if (waste > 0) need(reason, `${p.name}: choose a reason for the waste`);
    return {
      product_id: p.id,
      name: p.name,
      price: p.price,
      cost: p.cost,
      system: p.stock,
      counted,
      waste,
      waste_reason: reason || null,
      staff,
      carry: round2(counted - waste - staff),
    };
  });
  const eod = {
    recon: { ...recon, note: reconNote || null },
    leftovers,
    note: String(b.note || '').trim() || null,
    clocked_in: sheet.clocked_in.map(c => c.name),
  };
  db.prepare(`UPDATE business_days SET status = 'closing', prepared_by = ?, prepared_at = datetime('now','localtime'), eod = ? WHERE id = ?`).run(
    req.user.name,
    JSON.stringify(eod),
    d.id,
  );
  dayEvent(d.id, 'prepared', req.user.name, eod.note);
  return { ok: true, day: currentDay() };
};
export const postDayEodReject = req => {
  const d = currentDay();
  need(d && d.status === 'closing', 'Nothing is waiting for approval');
  const note = String(req.body.note || '').trim();
  need(note, 'Say what needs fixing');
  tx(() => {
    db.prepare("UPDATE business_days SET status = 'open', prepared_by = NULL, prepared_at = NULL, eod = NULL WHERE id = ?").run(d.id);
    unlate(d.date);
    dayEvent(d.id, 'rejected', req.user.name, note);
  });
  return { ok: true, day: currentDay() };
};
// Sales made while the close was pending belong to the day again once it reopens.
export function unlate(date) {
  for (const t of ['orders', 'stock_movements'])
    db.prepare(`UPDATE ${t} SET late = 0 WHERE business_date = ? AND late = 1 AND outlet_id = ?`).run(date, requestContext().outletId);
  db.prepare('UPDATE payments SET late = 0 WHERE business_date = ? AND late = 1 AND order_id IN (SELECT id FROM orders WHERE outlet_id = ?)').run(
    date,
    requestContext().outletId,
  );
}
export const postDayEodApprove = req => {
  const d = currentDay();
  need(d && d.status === 'closing', 'Nothing is waiting for approval');
  pinGuard(req);
  const u = findUserByPin(req.body.pin);
  pinResult(req, !!u);
  need(u, 'Wrong PIN');
  need(can(u, 'oversee'), `${u.name} doesn't approve the day close`);
  if (getSettings().eod_maker_checker === '1') need(u.name !== d.prepared_by, `${d.prepared_by} prepared this close — a different manager must approve it`);
  const eod = JSON.parse(d.eod);
  tx(() => {
    // Stock: the count correction, waste and staff use belong to the day being closed, not to late sales.
    for (const l of eod.leftovers) {
      const at = { by: d.prepared_by, date: d.date, late: 0 };
      moveStock(l.product_id, l.counted - l.system, 'count', { ...at, reason: 'End of Day count' });
      moveStock(l.product_id, -l.waste, 'waste', { ...at, reason: l.waste_reason });
      moveStock(l.product_id, -l.staff, 'staff', { ...at, reason: 'End of Day' });
    }
    // Whoever is still clocked in leaves with the close.
    for (const e of clockedIn()) clockAction({ id: e.user_id, name: e.name }, 'out');
    db.prepare(`UPDATE business_days SET status = 'closed', closed_by = ?, closed_at = datetime('now','localtime'), summary = ? WHERE id = ?`).run(
      u.name,
      JSON.stringify(daySummary(d.date)),
      d.id,
    );
    dayEvent(d.id, 'closed', u.name, req.body.note || null);
  });
  let backup = null;
  try {
    backup = backupNow(db, getSettings(), 'eod').name;
  } catch (e) {
    backup = `Backup failed: ${e.message}`;
  }
  return { ok: true, backup, report: eodReport(d.date) };
};
export const postDayReopen = req => {
  const d = currentDay();
  need(d && d.status === 'closed', 'The latest day is not closed');
  const reason = String(req.body.reason || '').trim();
  need(reason, 'Give a reason for reopening the day');
  tx(() => {
    db.prepare("UPDATE business_days SET status = 'open', closed_by = NULL, closed_at = NULL WHERE id = ?").run(d.id);
    unlate(d.date);
    dayEvent(d.id, 'reopened', req.user.name, reason, { previous: { closed_by: d.closed_by, closed_at: d.closed_at, prepared_by: d.prepared_by } });
  });
  return { ok: true, day: currentDay() };
};
export const getDayHistory = () =>
  db
    .prepare(
      `SELECT id, date, status, opened_by, opened_at, prepared_by, prepared_at, closed_by, closed_at
  FROM business_days WHERE outlet_id = ? ORDER BY id DESC LIMIT 60`,
    )
    .all(requestContext().outletId);
export const getDayByDateReport = req => eodReport(req.params.date);
// The End of Day report, in the same shape as the other reports so it prints and exports the same way.
export function eodReport(date) {
  const d = db.prepare('SELECT * FROM business_days WHERE date = ? AND outlet_id = ?').get(date, requestContext().outletId);
  if (!d) throw new HttpError(404, 'No business day on that date');
  const ds = d.status === 'closed' && d.summary ? JSON.parse(d.summary) : daySummary(date);
  const eod = d.eod ? JSON.parse(d.eod) : null;
  const late = lateSummary(date);
  const events = db.prepare('SELECT * FROM day_events WHERE day_id = ? ORDER BY id').all(d.id);
  const methodRows = ['cash', 'upi', 'card', 'online', 'bank', 'other']
    .map(m => {
      const r = ds.payments.rows.find(x => x.method === m) || { taken: 0, refunded: 0, net: 0 };
      const rc = eod?.recon?.[m];
      return {
        method: m.toUpperCase(),
        taken: r.taken,
        refunded: r.refunded,
        net: r.net,
        actual: rc ? rc.actual : null,
        difference: rc ? rc.difference : null,
      };
    })
    .filter(r => r.taken || r.refunded || r.actual != null);
  const cashDiff = round2(ds.drawers.reduce((a, z) => a + (z.difference || 0), 0));
  const kpis = [
    { label: 'Takings (net)', value: ds.payments.net, fmt: 'money' },
    { label: 'Walk-in sales', value: ds.sales.total, fmt: 'money' },
    { label: 'Orders taken', value: ds.taken.total, fmt: 'money' },
    { label: 'Cash over / short', value: cashDiff, fmt: 'money' },
    { label: 'Waste (at price)', value: ds.waste.value, fmt: 'money' },
    { label: 'Late sales', value: late.total, fmt: 'money' },
  ];
  const tables = [
    {
      title: 'Payments and reconciliation',
      columns: [
        col('method', 'Method'),
        col('taken', 'Taken', 'money'),
        col('refunded', 'Refunded', 'money'),
        col('net', 'Net (till)', 'money'),
        col('actual', 'Bank / machine', 'money'),
        col('difference', 'Difference', 'money'),
      ],
      rows: methodRows,
      totals: { method: 'Total', taken: sum(methodRows, 'taken'), refunded: sum(methodRows, 'refunded'), net: sum(methodRows, 'net') },
    },
    {
      title: 'Sales',
      columns: [col('what', 'Item'), col('count', 'Count', 'int'), col('amount', 'Amount', 'money')],
      rows: [
        { what: 'Walk-in sales', count: ds.sales.n, amount: ds.sales.total },
        { what: 'Orders taken (future, wholesale)', count: ds.taken.n, amount: ds.taken.total },
        { what: 'Quotes saved', count: ds.quotes, amount: null },
        { what: 'Discounts on walk-in sales', count: null, amount: ds.sales.discount },
        { what: 'Due bills (still owed)', count: ds.due.n, amount: ds.due.owed },
        { what: 'Complimentary bills (value given)', count: ds.comp.n, amount: ds.comp.value },
        { what: 'Tax on walk-in sales', count: null, amount: ds.sales.tax },
        { what: 'Orders with a manager override', count: ds.overrides, amount: null },
      ],
    },
    {
      title: 'Cash drawer',
      columns: [
        col('id', '#', 'int'),
        col('opened_by', 'Opened by'),
        col('closed_by', 'Closed by'),
        col('float', 'Float', 'money'),
        col('expected', 'Expected', 'money'),
        col('counted', 'Counted', 'money'),
        col('difference', 'Over / short', 'money'),
      ],
      rows: ds.drawers,
    },
  ];
  if (eod) {
    tables.push({
      title: 'Leftovers, waste and carry-over',
      columns: [
        col('name', 'Product'),
        col('system', 'Till stock', 'num'),
        col('counted', 'Counted', 'num'),
        col('waste', 'Waste', 'num'),
        col('waste_reason', 'Reason'),
        col('staff', 'Staff use', 'num'),
        col('carry', 'Carried over', 'num'),
        col('waste_value', 'Waste value', 'money'),
      ],
      rows: eod.leftovers.map(l => ({ ...l, waste_value: round2(l.waste * l.price) })),
      totals: {
        name: 'Total',
        waste: sum(eod.leftovers, 'waste'),
        staff: sum(eod.leftovers, 'staff'),
        carry: sum(eod.leftovers, 'carry'),
        waste_value: round2(eod.leftovers.reduce((a, l) => a + l.waste * l.price, 0)),
      },
    });
  }
  const resolved = events
    .filter(e => e.kind === 'order_moved' || e.kind === 'order_noshow')
    .map(e => {
      const x = JSON.parse(e.data || '{}');
      return {
        order_id: x.order_id,
        what: e.kind === 'order_moved' ? `Moved to ${fmtShort(x.to)}` : `No-show (deposit kept ₹${x.paid ?? 0})`,
        by: e.by_name,
        note: e.note,
      };
    });
  if (resolved.length)
    tables.push({
      title: 'Orders resolved at close',
      columns: [col('order_id', 'Order', 'int'), col('what', 'Action'), col('by', 'By'), col('note', 'Note')],
      rows: resolved,
    });
  tables.push({
    title: 'Late sales (after the close, not in the totals above)',
    columns: [
      col('created_at', 'Time', 'datetime'),
      col('order_id', 'Order', 'int'),
      col('type', 'Type'),
      col('method', 'Method'),
      col('amount', 'Amount', 'money'),
      col('taken_by', 'By'),
    ],
    rows: late.payments.map(p => ({ ...p, method: p.method.toUpperCase() })),
    totals: { created_at: 'Total', amount: late.total },
  });
  const notes = [
    ...events
      .filter(e => ['opened', 'prepared', 'rejected', 'closed', 'reopened'].includes(e.kind))
      .map(e => `${e.kind[0].toUpperCase()}${e.kind.slice(1)} by ${e.by_name || '—'} at ${e.created_at}${e.note ? ` — ${e.note}` : ''}`),
    eod?.recon?.note ? `Reconciliation note: ${eod.recon.note}` : null,
    d.status !== 'closed' ? 'This day is not closed yet: figures may still change.' : null,
  ].filter(Boolean);
  const outletName = db.prepare('SELECT COUNT(*) AS n FROM outlets WHERE active = 1').get().n > 1 ? ` · ${outletById(requestContext().outletId).name}` : '';
  return {
    kind: 'eod',
    title: `End of Day${outletName}`,
    period: { from: date, to: date, label: fmtShort(date) },
    basis_label: d.status === 'closed' ? `Prepared by ${d.prepared_by} · approved by ${d.closed_by}` : `Status: ${d.status}`,
    generated_at: nowLocal(),
    bakery: getSettings().bakery_name,
    kpis,
    tables,
    notes,
  };
}

// Used by server/index.js (stock and the kitchen read the open business day).
export { currentDay } from './data.js';
