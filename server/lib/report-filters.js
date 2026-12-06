import { addDaysStr, fmtShort, isDate, today, weekdayOf } from '../lib/dates.js';
import { need } from '../lib/http.js';
import { round2 } from '../lib/money.js';
import { db, getSettings } from '../db.js';

export const RANGE_LABEL = {
  today: 'Today',
  yesterday: 'Yesterday',
  tomorrow: 'Tomorrow',
  this_week: 'This week',
  last_week: 'Last week',
  this_month: 'This month',
  last_month: 'Last month',
  last_7: 'Last 7 days',
  last_30: 'Last 30 days',
  next_7: 'Next 7 days',
  custom: 'Custom',
};
export const col = (key, label, fmt = 'text') => ({ key, label, fmt });
export function resolveRange(p) {
  const t = today();
  const dow = (weekdayOf(t) + 6) % 7; // Monday = 0
  const monday = addDaysStr(t, -dow);
  const firstOfMonth = `${t.slice(0, 8)}01`;
  const lastMonthEnd = addDaysStr(firstOfMonth, -1);
  const r = {
    today: [t, t],
    yesterday: [addDaysStr(t, -1), addDaysStr(t, -1)],
    tomorrow: [addDaysStr(t, 1), addDaysStr(t, 1)],
    this_week: [monday, t],
    last_week: [addDaysStr(monday, -7), addDaysStr(monday, -1)],
    this_month: [firstOfMonth, t],
    last_month: [`${lastMonthEnd.slice(0, 8)}01`, lastMonthEnd],
    last_7: [addDaysStr(t, -6), t],
    last_30: [addDaysStr(t, -29), t],
    next_7: [t, addDaysStr(t, 6)],
  }[p.range];
  const [from, to] = r || [isDate(p.from) ? p.from : t, isDate(p.to) ? p.to : isDate(p.from) ? p.from : t];
  need(from <= to, 'The start date is after the end date');
  const label = from === to ? fmtShort(from) : `${fmtShort(from)} – ${fmtShort(to)}`;
  return { from, to, label: r ? `${RANGE_LABEL[p.range]} (${label})` : label };
}
// WHERE clause + args for orders on the chosen date basis. Cancelled orders and quotes never count as sales,
// unless the status filter asks for cancelled bills (or all of them).
export function orderScope(p, range) {
  const st = p.status || '';
  const where = [st === 'cancelled' ? "o.status = 'cancelled'" : st === 'all' ? "o.status != 'quote'" : "o.status NOT IN ('cancelled','quote')"],
    args = [];
  if (st === 'success') where.push("COALESCE(o.bill_kind, 'normal') = 'normal'");
  else if (st === 'comp' || st === 'due' || st === 'return') where.push(`o.bill_kind = '${st}'`);
  if (p.basis === 'fulfilment') {
    if (st !== 'cancelled' && st !== 'all') where.push("o.status = 'fulfilled'");
    where.push('date(o.fulfilled_at) BETWEEN ? AND ?');
  } else if (p.basis === 'pickup') where.push('o.pickup_date BETWEEN ? AND ?');
  else where.push('date(o.created_at) BETWEEN ? AND ?');
  args.push(range.from, range.to);
  if (['sale', 'order', 'wholesale'].includes(p.type)) {
    where.push('o.type = ?');
    args.push(p.type);
  }
  if (p.staff) {
    where.push('o.taken_by = ?');
    args.push(p.staff);
  }
  commonFilters(p, where, args);
  return { where: where.join(' AND '), args };
}
export const basisDate = p => (p.basis === 'fulfilment' ? 'date(o.fulfilled_at)' : p.basis === 'pickup' ? 'o.pickup_date' : 'date(o.created_at)');
export const sum = (rows, k) => round2(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0));
// outlet: one id or a comma list; time_from/time_to: HH:MM window inside each day; otype: dine_in | takeaway | pickup | delivery;
// pay: a payment method, due, notpaid or part; status: success | comp | due | cancelled | all (blank = every sale that counts).
export const outletList = p =>
  String(p.outlet ?? '')
    .split(',')
    .map(Number)
    .filter(n => n > 0);
export const outletSql = (p, column) => {
  const o = outletList(p);
  return o.length ? `AND ${column} IN (${o.join(',')})` : '';
};
export const ORDER_TYPES = { dine_in: 'Dine-in', takeaway: 'Take away', pickup: 'Pick-up', delivery: 'Delivery', online: 'Online' };
export const ORDER_TYPE_SQL = {
  dine_in: 'o.tab_id IS NOT NULL',
  takeaway: "o.type = 'sale' AND o.tab_id IS NULL AND o.platform IS NULL",
  pickup: "o.type != 'sale' AND o.fulfillment = 'pickup'",
  delivery: "o.fulfillment = 'delivery' AND o.platform IS NULL",
  online: 'o.platform IS NOT NULL',
};
export const otypeOf = o =>
  o.platform
    ? 'Online'
    : o.tab_id
      ? 'Dine-in'
      : o.type === 'sale'
        ? 'Take away'
        : o.type === 'wholesale'
          ? 'Wholesale'
          : o.fulfillment === 'delivery'
            ? 'Delivery'
            : 'Pick-up';
export const PAY_LABEL = {
  petty: 'Petty cash',
  cash: 'Cash',
  card: 'Card',
  upi: 'UPI',
  bank: 'Bank',
  cheque: 'Cheque',
  other: 'Other',
  credit: 'Account credit',
  wallet: 'Wallet',
  gift: 'Gift card',
  online: 'Paid online (platform)',
};
export function timeWindow(p, at, where, args) {
  const ok = v => /^\d{2}:\d{2}$/.test(v || '');
  const t = `strftime('%H:%M', ${at})`;
  if (ok(p.time_from) && ok(p.time_to) && p.time_from > p.time_to) {
    where.push(`(${t} >= ? OR ${t} <= ?)`);
    args.push(p.time_from, p.time_to);
    return;
  }
  if (ok(p.time_from)) {
    where.push(`${t} >= ?`);
    args.push(p.time_from);
  }
  if (ok(p.time_to)) {
    where.push(`${t} <= ?`);
    args.push(p.time_to);
  }
}
export function commonFilters(p, where, args) {
  timeWindow(p, 'o.created_at', where, args);
  const outs = outletList(p);
  if (outs.length) where.push(`o.outlet_id IN (${outs.join(',')})`);
  if (ORDER_TYPE_SQL[p.otype]) where.push(`(${ORDER_TYPE_SQL[p.otype]})`);
  if (p.pay === 'due') where.push("(o.bill_kind = 'due' OR o.total - o.paid > 0.009)");
  else if (p.pay === 'notpaid') where.push('o.paid <= 0.009');
  else if (p.pay === 'part') where.push('(SELECT COUNT(DISTINCT method) FROM payments WHERE order_id = o.id AND amount > 0) > 1');
  else if (PAY_LABEL[p.pay]) {
    where.push('EXISTS (SELECT 1 FROM payments WHERE order_id = o.id AND amount > 0 AND method = ?)');
    args.push(p.pay);
  }
}
export const PERIOD_NAME = { day: 'Day', month: 'Month', year: 'Year' };
export const periodOf = (d, per) => (!d ? '' : per === 'year' ? d.slice(0, 4) : per === 'month' ? d.slice(0, 7) : d);
export const periodCol = (key, per) => col(key, PERIOD_NAME[per] || 'Day', per === 'month' || per === 'year' ? 'text' : 'date');
export const ncol = (key, label, fmt) => ({ ...col(key, label, fmt), nosum: true }); // a number that must not be added up (averages, rates)
export const NUM_FMTS = ['money', 'num', 'int', 'hours'];
// Totals row: adds up every summable number column.
export function autoTotals(columns, rows, label = 'Total') {
  const t = { [columns[0].key]: label };
  for (const c of columns.slice(1)) if (NUM_FMTS.includes(c.fmt) && !c.nosum) t[c.key] = sum(rows, c.key);
  return t;
}
export const addTo = (o, k, v) => {
  o[k] = round2((o[k] || 0) + (Number(v) || 0));
};
// GST split columns, one pair per rate (or IGST when the shop bills inter-state).
export const isInterState = () => getSettings().gst_split === 'igst';
export function addTax(o, rate, tax, taxable, inter) {
  if (rate > 0) {
    if (inter) addTo(o, `igst_${rate}`, tax);
    else {
      const c = round2(tax / 2);
      addTo(o, `cgst_${rate}`, c);
      addTo(o, `sgst_${rate}`, tax - c);
    }
    addTo(o, 'taxable', taxable);
  } else addTo(o, 'exempt', taxable);
  addTo(o, 'tax', tax);
}
export const taxColumns = (rates, inter) =>
  [...new Set(rates)]
    .filter(r => r > 0)
    .sort((a, b) => a - b)
    .flatMap(r =>
      inter ? [col(`igst_${r}`, `IGST @${r}%`, 'money')] : [col(`cgst_${r}`, `CGST @${r / 2}%`, 'money'), col(`sgst_${r}`, `SGST @${r / 2}%`, 'money')],
    );
// Group rows into a Map keyed by fn(row), keeping first-seen order.
export function groupBy(rows, fn) {
  const m = new Map();
  for (const r of rows) {
    const k = fn(r);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
}
export const hourLabel = h => `${String(h).padStart(2, '0')}:00–${String((Number(h) + 1) % 24).padStart(2, '0')}:00`;
export const multiOutlet = () => db.prepare('SELECT COUNT(*) AS n FROM outlets').get().n > 1;
export const DEFAULT_TIME_SLOTS = [
  { name: 'Morning', from: '06:00', to: '11:00' },
  { name: 'Lunch', from: '11:00', to: '15:00' },
  { name: 'Evening', from: '15:00', to: '19:00' },
  { name: 'Night', from: '19:00', to: '23:59' },
];

// How a report cell is shown on screen, in print and in emails (money in rupees, Indian digit grouping).
export const fmtCell = (v, fmt) => {
  if (v == null || v === '') return '';
  if (typeof v === 'string' && fmt !== 'text' && isNaN(Number(v))) return v;
  if (fmt === 'money')
    return `${Number(v) < 0 ? '−' : ''}₹${Math.abs(Number(v)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (fmt === 'pct') return `${Number(v).toFixed(1)}%`;
  if (fmt === 'hours') return `${Number(v).toFixed(2)} h`;
  if (fmt === 'num' || fmt === 'int') return Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return String(v);
};
