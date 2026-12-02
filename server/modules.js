// R126: which parts of BakeWise a bakery has. Billing, cashier, day close, menu, staff, reports and the dashboard are always on.
// BakeWise sets a bakery's modules on the cloud; each shop computer keeps the last plan it was given, so it works offline.
// A computer that is not linked to the cloud, or a bakery with no plan set, has every module.
// The owner may switch off a module the bakery has (setting module_<key> = '0'), never switch on one it doesn't have.
// Switching a module off stops new work in it. Records stay readable, and work already started can be finished.
export const MODULES = {
  cakes: { label: 'Cake orders', about: 'Custom cake orders with advance, the cake kitchen, settlement and the cake menu' },
  stores: { label: 'Stores & purchasing', about: 'Raw materials, suppliers, purchase orders, receiving and stock audits' },
  production: { label: 'Production', about: 'Recipes, bake list, finished goods and material indents', needs: ['stores'] },
  central_kitchen: { label: 'Central kitchen', about: 'Shops ask a central kitchen for goods; it sends and they receive' },
  wholesale: { label: 'Wholesale', about: 'Wholesale accounts, standing orders, invoices and the buyer portal' },
  online_shop: { label: 'Online shop', about: "Customers order on the bakery's own online shop" },
  finance: { label: 'Finance workspace', about: 'Budgets, supplier dues, salaries and the monthly finance report' },
};
export const MODULE_KEYS = Object.keys(MODULES);
export const PACKAGES = {
  pos: { label: 'POS & dashboard', modules: [] },
  cakes: { label: 'POS & cakes', modules: ['cakes'] },
  online: { label: 'POS, cakes & online shop', modules: ['cakes', 'online_shop'] },
  production: { label: 'Bakery with production', modules: ['cakes', 'stores', 'production', 'central_kitchen'] },
  full: { label: 'Full', modules: MODULE_KEYS },
};
// The staff roles that only make sense with one of these modules.
export const ROLE_MODULES = { kitchen: ['cakes'], production_manager: ['production', 'central_kitchen'], purchase_manager: ['stores'], wholesale: ['wholesale'] };

const fail = (status, message) => Object.assign(new Error(message), { status });
export const bakeryCode = id => `BW-${1000 + Number(id)}`;

// A list of modules from a screen, checked: known ones only, and none without the module it depends on.
export function checkModules(list) {
  if (!Array.isArray(list)) throw fail(400, 'Choose the modules');
  if (list.some(k => !Object.hasOwn(MODULES, k))) throw fail(400, 'Unknown module');
  const out = MODULE_KEYS.filter(k => list.includes(k));
  for (const k of out) for (const n of MODULES[k].needs || []) if (!out.includes(n)) throw fail(400, `${MODULES[k].label} needs ${MODULES[n].label}`);
  return out;
}
export const packageOf = modules => (modules == null ? 'full' : Object.keys(PACKAGES).find(p => PACKAGES[p].modules.length === modules.length && PACKAGES[p].modules.every(m => modules.includes(m))) || 'custom');
export const packageLabel = key => PACKAGES[key]?.label || 'Custom';

// A plan received from the cloud, reduced to what is understood. null when it makes no sense, so a bad answer changes nothing.
export function cleanPlan(p) {
  if (!p || typeof p !== 'object') return null;
  if (p.modules != null && !Array.isArray(p.modules)) return null;
  const limit = Number(p.outlet_limit);
  return { code: String(p.code || '').slice(0, 20), modules: p.modules == null ? null : MODULE_KEYS.filter(k => p.modules.includes(k)), outlet_limit: Number.isInteger(limit) && limit > 0 ? limit : null };
}

const WRITE = /^(POST|PUT|PATCH|DELETE)$/;
// Work in a module that is off, but already under way, which may still be finished.
const STORES_FINISH = /^\/inv\/(supplier-payments(\/.*)?|transfers\/\d+\/(receive|cancel)|purchases\/\d+\/(review|return)|pos\/\d+\/(reject|cancel|close)|suppliers\/\d+\/owner|suppliers\/confirm-all|audits\/\d+\/(approve|send-back))$/;
const hasCake = b => Array.isArray(b.items) && b.items.some(i => i?.details?.kind === 'cake');
// What each module stops when it is off: new work only. Paths are under /api.
const STOPS = [
  ['cakes', (m, p) => m === 'POST' && p === '/cake-orders'],
  ['cakes', (m, p) => WRITE.test(m) && /^\/(cake-menu|cake-flavours|cake-addons|cake-album|cake-templates|cake-sizes|cake-selections)(\/|$)/.test(p)],
  ['cakes', (m, p, b) => m === 'POST' && (p === '/orders' || p === '/shop/order') && hasCake(b)],
  ['production', (m, p) => WRITE.test(m) && /^\/inv\/(recipes|production)(\/|$)/.test(p)],
  ['production', (m, p) => m === 'POST' && p === '/inv/indents'],
  ['stores', (m, p) => WRITE.test(m) && /^\/inv\//.test(p) && !/^\/inv\/(recipes|production|indents)(\/|$)/.test(p) && !STORES_FINISH.test(p)],
  ['central_kitchen', (m, p) => m === 'POST' && (p === '/indents' || p === '/kitchen/send')],
  ['wholesale', (m, p, b) => m === 'POST' && (p === '/orders' || p === '/customers') && b.type === 'wholesale'],
  ['wholesale', (m, p) => WRITE.test(m) && /^\/(wholesale-menus(\/.*)?|wholesale\/\d+\/standing|wholesale\/generate|portal\/accept|portal\/orders|portal-users\/\d+\/invite)$/.test(p)],
  ['online_shop', (m, p) => m === 'POST' && (p === '/shop/order' || p === '/shop/upload')],
  ['finance', (m, p) => WRITE.test(m) && /^\/finance-workspace\//.test(p) && !/^\/finance-workspace\/(login|logout)$/.test(p)],
];
// Whether the bakery has used a module, so its old records stay reachable after it leaves the plan.
const USED = {
  cakes: 'SELECT 1 FROM orders WHERE stage IS NOT NULL LIMIT 1', stores: 'SELECT 1 FROM materials LIMIT 1', production: 'SELECT 1 FROM recipes LIMIT 1',
  central_kitchen: 'SELECT 1 FROM indents LIMIT 1', wholesale: "SELECT 1 FROM customers WHERE type = 'wholesale' LIMIT 1",
  finance: 'SELECT 1 FROM finance_departments LIMIT 1',
};

export function createModules(db, getSettings) {
  // Read from the site's link, never from settings, so a settings change can't widen the plan.
  const plan = () => {
    try { const row = db.prepare('SELECT plan FROM sync_site WHERE id = 1').get(); return row?.plan ? cleanPlan(JSON.parse(row.plan)) : null; } catch { return null; }
  };
  const subscribed = (key, p = plan()) => !p?.modules || p.modules.includes(key);
  const chain = key => [key, ...(MODULES[key].needs || [])];
  const on = key => {
    const p = plan(), s = getSettings();
    return chain(key).every(k => subscribed(k, p) && s[`module_${k}`] !== '0');
  };
  const used = key => { try { return !!USED[key] && !!db.prepare(USED[key]).get(); } catch { return false; } };
  // For the screens: what is on, what the plan has, and what is out of the plan but has records to look at.
  function view() {
    const p = plan(), s = getSettings();
    return { linked: !!p, code: p?.code || null, package: p ? packageLabel(packageOf(p.modules)) : null, outlet_limit: p?.outlet_limit || null,
      list: Object.entries(MODULES).map(([key, m]) => ({ key, label: m.label, about: m.about, needs: m.needs || [], subscribed: subscribed(key, p),
        on: on(key), old: !subscribed(key, p) && s[`module_${key}`] !== '0' && used(key) })) };
  }
  // True when the role only serves modules this bakery doesn't have on.
  const roleOff = role => !!ROLE_MODULES[role] && !ROLE_MODULES[role].some(on);
  const guard = (req, res, next) => {
    const path = req.path.toLowerCase().replace(/\/+$/, '');   // the router takes /Cake-Orders/ too
    const hit = STOPS.find(([key, test]) => test(req.method, path, req.body || {}) && !on(key));
    if (!hit) return next();
    const key = hit[0], own = chain(key).every(k => subscribed(k));
    res.status(409).json({ error: `${MODULES[key].label} is ${own ? 'switched off in Business settings' : 'not in your BakeWise plan'}`, code: 'MODULE_OFF', module: key });
  };
  return { plan, on, subscribed, view, roleOff, guard };
}
