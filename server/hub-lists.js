// R129: the operator portal's tables, built for hundreds of bakeries. Each list is searched and filtered here, not in the browser,
// and gives at most LIMIT rows, with the true total. No list reads a bakery's bills, customers or sales.
// What a bakery pays (invoices, subscriptions, what needs attention) is for the cloud's admin only.
import { companyView } from './hub-company.js';
import { bakeryCode } from './modules.js';
import { minutesSince } from './sync-hub.js';

export const LIMIT = 500;
export const QUIET_MINUTES = 24 * 60;
const RENEW_DAYS = 60;
const fail = (status, message) => Object.assign(new Error(message), { status });
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const tally = (rows, key) => rows.reduce((t, r) => { t[key(r)] = (t[key(r)] || 0) + 1; return t; }, {});

export const shopState = m => (m == null ? 'unlinked' : m > QUIET_MINUTES ? 'quiet' : 'ok');
const loginState = u => (!u.active ? 'off' : u.has_password ? 'active' : 'waiting');
const subState = (b, today) => (b.state !== 'Subscribed' ? { 'Subscription ended': 'ended', 'Starts later': 'later' }[b.state] || 'none' : b.ends <= addDays(today, RENEW_DAYS) ? 'ending' : 'running');
const invoiceState = (i, today) => (i.status === 'issued' ? (i.due_date < today ? 'overdue' : 'waiting') : i.status);

export function createHubLists(q, store) {
  // admin false: the money columns are left out, not only hidden.
  async function bakeries(today, admin) {
    const d = await companyView(q, store, today);
    const bad = new Set(d.attention.filter(a => a.level === 'bad' && (admin || a.kind === 'shop')).map(a => a.bakery));
    return d.bakeries.map(b => {
      const status = b.state === 'Inactive' ? 'off' : b.minutes_ago == null ? 'setup' : bad.has(b.id) ? 'attention' : 'working';
      const row = { id: b.id, code: b.code, name: b.name, since: b.since, status, package: b.package, package_key: b.package_key, outlet_limit: b.outlet_limit, sites: b.sites, outlets: b.outlets, minutes_ago: b.minutes_ago };
      return admin ? { ...row, state: b.state, sub: subState(b, today), paid_outlets: b.paid_outlets, yearly: b.yearly, ends: b.ends, owed: b.owed, overdue: b.overdue } : row;
    });
  }
  const shops = async () => (await q.all(`SELECT s.bakery_id, b.name AS bakery, s.site_no, s.name, s.last_batch_at, s.pending, s.app_version, s.clock_skew_s
    FROM hub_sites s JOIN hub_bakeries b ON b.id = s.bakery_id WHERE s.active = 1 AND b.active = 1 ORDER BY b.id, s.site_no`))
    .map(({ last_batch_at, ...s }) => { const m = minutesSince(last_batch_at); return { ...s, code: bakeryCode(s.bakery_id), minutes_ago: m, state: shopState(m) }; });
  const logins = async () => (await q.all(`SELECT u.id, u.bakery_id, b.name AS bakery, u.name, u.login, u.role, u.active, u.last_login, CASE WHEN u.password_hash IS NULL THEN 0 ELSE 1 END AS has_password
    FROM hub_users u JOIN hub_bakeries b ON b.id = u.bakery_id ORDER BY b.id, u.role, u.name`))
    .map(u => ({ ...u, code: bakeryCode(u.bakery_id), state: loginState(u) }));
  const invoices = async today => (await q.all(`SELECT i.id, i.bakery_id, b.name AS bakery, i.invoice_no, i.invoice_date, i.due_date, i.total, i.status, i.paid_at
    FROM hub_invoices i JOIN hub_bakeries b ON b.id = i.bakery_id ORDER BY i.invoice_date DESC, i.id DESC`))
    .map(i => ({ ...i, code: bakeryCode(i.bakery_id), state: invoiceState(i, today) }));

  const LISTS = {
    bakeries: { rows: bakeries, text: b => [b.code, b.name], keys: { status: b => b.status, package: b => b.package_key } },
    shops: { rows: shops, text: s => [s.code, s.bakery, s.name], keys: { state: s => s.state } },
    logins: { rows: logins, text: u => [u.code, u.bakery, u.name, u.login], keys: { state: u => u.state } },
    invoices: { admin: true, rows: invoices, text: i => [i.code, i.bakery, i.invoice_no], keys: { state: i => i.state } },
    subscriptions: { admin: true, rows: bakeries, text: b => [b.code, b.name], keys: { state: b => b.sub } },
    attention: { admin: true, rows: async today => (await companyView(q, store, today)).attention.map(a => ({ ...a, code: bakeryCode(a.bakery) })), text: a => [a.code, a.name, a.what], keys: { kind: a => a.kind } },
  };

  return {
    async list(name, params, { today, admin }) {
      const l = Object.hasOwn(LISTS, name) ? LISTS[name] : null;
      if (!l) throw fail(404, 'No such list');
      if (l.admin && !admin) throw fail(403, 'Only the cloud operator can see this');
      let rows = await l.rows(today, admin);
      for (const [k, of] of Object.entries(l.keys)) if (params[k]) rows = rows.filter(r => of(r) === String(params[k]));
      const find = String(params.q || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 80);
      if (find) rows = rows.filter(r => l.text(r).some(t => String(t ?? '').toLowerCase().includes(find)));
      return { total: rows.length, limit: LIMIT, rows: rows.slice(0, LIMIT) };
    },
    // The numbers beside the menu.
    async counts(today, admin) {
      const [b, s, u] = [await bakeries(today, admin), await shops(), await logins()];
      const out = { bakeries: { all: b.length, ...tally(b, x => x.status) }, packages: tally(b, x => x.package_key), shops: { all: s.length, ...tally(s, x => x.state) }, logins: { all: u.length, ...tally(u, x => x.state) } };
      if (admin) {
        const i = await invoices(today), a = (await companyView(q, store, today)).attention;
        Object.assign(out, { invoices: { all: i.length, ...tally(i, x => x.state) }, subscriptions: { all: b.length, ...tally(b, x => x.sub) }, attention: { all: a.length, ...tally(a, x => x.kind) } });
      }
      return out;
    },
    async bakery(id, { today, admin }) {
      const row = (await bakeries(today, admin)).find(b => b.id === Number(id));
      if (!row) throw fail(404, 'No such bakery in the BakeWise cloud');
      const view = await store.forBakery(row.id);
      const attention = (await companyView(q, store, today)).attention.filter(a => a.bakery === row.id && (admin || a.kind === 'shop' || a.kind === 'setup'));
      const profile = await q.get('SELECT 1 AS x FROM hub_bakery_billing WHERE bakery_id = ?', row.id);
      const own = (await logins()).filter(u => u.bakery_id === row.id && u.role === 'owner' && u.active);
      return { ...row, plan: view.bakery.plan, attention, setup: { shop: row.sites > 0, linked: row.minutes_ago != null, owner: own.length > 0, owner_in: own.some(u => u.has_password), billing: !!profile } };
    },
  };
}
