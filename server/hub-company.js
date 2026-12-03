// R128: how BakeWise itself is doing, for the cloud's operator: bakeries, outlets, subscriptions, money billed and received, and what needs attention.
// It is BakeWise's own business only. It never reads a bakery's bills, customers or sales.
import { bakeryCode, packageLabel, packageOf } from './modules.js';
import { minutesSince } from './sync-hub.js';

const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const monthsTo = today => Array.from({ length: 12 }, (_, i) => { const d = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 12 + i, 1)); return d.toISOString().slice(0, 7); });
const RENEW_DAYS = 60, QUIET_MINUTES = 24 * 60;

export async function companyView(q, store, today) {
  const bakeries = await q.all('SELECT id, name, active, created_at, modules, outlet_limit FROM hub_bakeries ORDER BY id');
  const sites = await q.all('SELECT bakery_id, site_no, name, last_batch_at, pending FROM hub_sites WHERE active = 1');
  const invoices = await q.all("SELECT bakery_id, invoice_no, invoice_date, due_date, taxable, total, status, paid_at, sub_from, sub_to, lines FROM hub_invoices WHERE status != 'cancelled'");
  const owners = new Set((await q.all("SELECT DISTINCT bakery_id FROM hub_users WHERE role = 'owner' AND active = 1 AND password_hash IS NOT NULL")).map(r => r.bakery_id));
  const profiles = new Set((await q.all('SELECT bakery_id FROM hub_bakery_billing')).map(r => r.bakery_id));
  const fyStart = `${today.slice(5, 7) >= '04' ? today.slice(0, 4) : Number(today.slice(0, 4)) - 1}-04-01`, month = today.slice(0, 7);
  const add = (rows, k) => round2(rows.reduce((t, r) => t + Number(r[k] || 0), 0));
  const upTo = (d, from) => d && d >= from && d <= today;
  const open = invoices.filter(i => i.status === 'issued'), overdue = open.filter(i => i.due_date < today), paid = invoices.filter(i => i.status === 'paid');

  const attention = [], list = [];
  for (const b of bakeries) {
    const mine = invoices.filter(i => i.bakery_id === b.id), own = sites.filter(s => s.bakery_id === b.id);
    const sub = mine.find(i => i.sub_from && i.sub_from <= today && i.sub_to >= today), ends = mine.reduce((m, i) => (i.sub_to && i.sub_to > m ? i.sub_to : m), '') || null;
    const coming = !sub && mine.some(i => i.sub_from && i.sub_from > today);
    const line = sub && JSON.parse(sub.lines).find(l => l.kind === 'subscription');
    const reported = b.active ? await (await store.forBakery(b.id)).activeOutlets() : 0;
    const last = own.map(s => s.last_batch_at).filter(Boolean).sort().pop() || null;
    const owed = mine.filter(i => i.status === 'issued'), late = owed.filter(i => i.due_date < today);
    const state = !b.active ? 'Inactive' : sub ? 'Subscribed' : coming ? 'Starts later' : ends ? 'Subscription ended' : 'Not subscribed yet';
    list.push({ id: b.id, code: bakeryCode(b.id), name: b.name, since: String(b.created_at).slice(0, 10), state, package: packageLabel(packageOf(b.modules == null ? null : JSON.parse(b.modules))),
      outlets: reported, paid_outlets: Number(line?.qty || 0), yearly: round2(line?.amount), ends, sites: own.length, minutes_ago: minutesSince(last), owed: add(owed, 'total'), overdue: add(late, 'total') });
    if (!b.active) {
      for (const i of late) attention.push({ bakery: b.id, name: b.name, level: 'bad', what: `Invoice ${i.invoice_no} is overdue since ${i.due_date}`, amount: round2(i.total) });
      continue;
    }
    const say = (level, what, amount) => attention.push({ bakery: b.id, name: b.name, level, what, ...(amount ? { amount: round2(amount) } : {}) });
    for (const i of late) say('bad', `Invoice ${i.invoice_no} is overdue since ${i.due_date}`, i.total);
    if (state === 'Subscription ended') say('bad', `Subscription ended on ${ends}`);
    else if (ends && state === 'Subscribed' && ends <= addDays(today, RENEW_DAYS)) say('warn', `Subscription ends on ${ends}`);
    for (const s of own) {
      const ago = minutesSince(s.last_batch_at);
      if (ago == null) say('warn', `${s.name} has not been linked yet`);
      else if (ago > QUIET_MINUTES) say('bad', `${s.name} has not reported for ${Math.floor(ago / 1440)} day${ago < 2880 ? '' : 's'}`);
    }
    if (!own.length) say('warn', 'No shop computer added yet');
    if (!owners.has(b.id)) say('warn', 'The owner has not signed in yet');
    if (sub && !profiles.has(b.id)) say('warn', 'Billing details are missing');
    if (sub && reported > Number(line?.qty || 0)) say('warn', `${reported} outlets are reporting, ${Number(line?.qty || 0)} are paid for`);
    if (b.outlet_limit && reported > b.outlet_limit) say('warn', `${reported} outlets are reporting, the plan allows ${b.outlet_limit}`);
  }
  attention.sort((x, y) => (x.level === y.level ? 0 : x.level === 'bad' ? -1 : 1));
  const live = list.filter(b => b.state !== 'Inactive'), subs = list.filter(b => b.state === 'Subscribed');
  const byMonth = monthsTo(today).map(m => ({ month: m, billed: add(invoices.filter(i => i.invoice_date.startsWith(m) && i.invoice_date <= today), 'total'),
    received: add(paid.filter(i => String(i.paid_at).startsWith(m)), 'total'), joined: bakeries.filter(b => String(b.created_at).startsWith(m)).length }));
  return {
    today, fy_start: fyStart,
    totals: { bakeries: live.length, subscribed: subs.length, joined_month: bakeries.filter(b => String(b.created_at).startsWith(month)).length,
      outlets: live.reduce((t, b) => t + b.outlets, 0), paid_outlets: subs.reduce((t, b) => t + b.paid_outlets, 0), sites: live.reduce((t, b) => t + b.sites, 0),
      yearly: add(subs, 'yearly'), billed_month: add(invoices.filter(i => upTo(i.invoice_date, `${month}-01`)), 'total'), received_month: add(paid.filter(i => upTo(i.paid_at, `${month}-01`)), 'total'),
      billed_fy: add(invoices.filter(i => upTo(i.invoice_date, fyStart)), 'total'), billed_fy_net: add(invoices.filter(i => upTo(i.invoice_date, fyStart)), 'taxable'),
      received_fy: add(paid.filter(i => upTo(i.paid_at, fyStart)), 'total'), owed: add(open, 'total'), overdue: add(overdue, 'total') },
    months: byMonth, bakeries: list, attention,
  };
}
