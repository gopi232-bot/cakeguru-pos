// What each app shows, the menu, and opening a screen.
import { api } from './api.js';
import { $, $$, APP, DASH, S, esc, fail, lines, views } from './basics.js';
import { refreshDay } from './day.js';
import { can, cashierOnly, has, moduleOn, moduleRow, moduleShown } from './sign-in.js';
import { loadOperator } from './sites.js';

// ---------- Data loading ----------
export async function loadBase() {
  let o;
  // Kitchen staff, the live kitchen and dispatchers don't get the menu, prices or departments.
  const sells = !S.user || can(['sell', 'wholesale', 'back_view']);
  [S.settings, S.products, S.cake, S.departments, o] = await Promise.all([
    api('/settings'),
    sells ? api('/products') : [],
    sells ? api('/cake-config') : { templates: [], selections: [] },
    sells ? api('/departments') : [],
    api('/outlets'),
  ]);
  S.outlets = o.outlets;
  S.outletId = o.current;
  S.canSwitchOutlet = o.can_switch;
  S.multi = S.outlets.filter(x => x.active).length > 1;
  if (S.user) paintNav();
  $('#brand-name').textContent = S.settings.bakery_name || '';
  document.title = `BakeWise ${DASH ? 'Dashboard' : 'POS'}${S.settings.bakery_name ? ` · ${S.settings.bakery_name}` : ''}`;
}
export const windows = () => lines(S.settings.pickup_windows);
export const spots = () => lines(S.settings.storage_spots);
export const deliveryCharges = () =>
  lines(S.settings.delivery_charges).map(l => {
    const [label, amt] = l.split('|');
    return { label: label.trim(), amount: Number(amt) || 0 };
  });
export const loyalty = () => ({
  enabled: S.settings.loyalty_enabled === '1',
  perPoint: Number(S.settings.loyalty_spend_per_point) || 0,
  rewardPoints: Number(S.settings.loyalty_reward_points) || 0,
  rewardValue: Number(S.settings.loyalty_reward_value) || 0,
});
// ---------- Navigation: what each app shows ----------
// app: which app the screen belongs to ('both' = either). at: POS screens for a shop or a kitchen only.
export const NAV = [
  { view: 'bw', icon: '🏠', label: 'BakeWise', perm: 'oversee', app: 'dash', hub: true },
  { view: 'home', icon: '📊', label: 'Home', perm: 'oversee', app: 'dash' },
  { view: 'financeworkspace', icon: '₹', label: 'Finance workspace', perm: ['oversee', 'purchase'], app: 'dash', href: '/finance', module: 'finance' },
  { view: 'today', icon: '🏠', label: 'Today', perm: 'sell', app: 'pos', at: 'shop' },
  { view: 'pos', icon: '🛒', label: 'New Sale / Order', perm: 'sell', app: 'pos', at: 'shop', billing: true },
  { view: 'cakeorder', icon: '🎂', label: 'Cake order', perm: 'sell', app: 'pos', at: 'shop', billing: true, module: 'cakes' },
  { view: 'cakekitchen', icon: '🧁', label: 'Cake kitchen', perm: 'kitchen', app: 'pos', module: 'cakes' },
  { view: 'kots', icon: '🍳', label: 'KOTs', perm: ['sell', 'kot'], app: 'pos', notCashier: true },
  { view: 'kotreports', icon: '⏱', label: 'KOT reports', perm: 'kot', app: 'pos' },
  { view: 'dispatch', icon: '🛵', label: 'Dispatch', perm: 'dispatch', app: 'pos' },
  { view: 'orders', icon: '📋', label: 'Orders', perm: ['sell', 'oversee'], app: 'both', notCashier: true },
  { view: 'stock', icon: '📦', label: 'Stock', perm: 'approve', app: 'pos' },
  { view: 'indents', icon: '🚛', label: 'Indents', perm: 'approve', app: 'pos', multi: true, module: 'central_kitchen' },
  { view: 'customers', icon: '👥', label: 'Customers', perm: ['sell', 'oversee'], app: 'both', at: 'shop', notCashier: true },
  { view: 'giftcards', icon: '🎁', label: 'Gift cards', perm: 'sell', app: 'both', at: 'shop', notCashier: true },
  { view: 'expenses', icon: '🧾', label: 'Expenses', perm: 'sell', app: 'both' },
  { view: 'cashreports', icon: '📈', label: 'Reports', perm: 'sell', app: 'pos', right: 'rep.cash' },
  { view: 'kitchenreports', icon: '🧁', label: 'Kitchen reports', perm: ['kitchen', 'approve'], app: 'pos', right: 'rep.kitchen', module: 'cakes' },
  { view: 'duebills', icon: '🧾', label: 'Due bills', perm: 'finance', app: 'dash' },
  { view: 'wholesale', icon: '🚚', label: 'Wholesale', perm: 'wholesale', app: 'dash', module: 'wholesale' },
  { view: 'products', icon: '🥐', label: 'Products', perm: 'manage', app: 'dash' },
  { view: 'cakemenu', icon: '🎂', label: 'Cake menu', perm: 'manage', app: 'dash', module: 'cakes' },
  { view: 'inventory', icon: '🧺', label: 'Stores & purchasing', perm: 'back_view', app: 'dash', module: 'stores' },
  { view: 'production', icon: '👩‍🍳', label: 'Bake list', perm: ['production', 'oversee'], app: 'dash', module: 'production' },
  { view: 'finished', icon: '🏭', label: 'Finished goods', perm: ['production', 'oversee'], app: 'dash', module: ['production', 'central_kitchen'] },
  { view: 'outlets', icon: '🏬', label: 'Outlets', perm: 'manage', app: 'dash', multiOrAdmin: true },
  { view: 'sites', icon: '🌐', label: 'Sites & cloud copy', perm: 'oversee', app: 'dash' },
  { view: 'reports', icon: '📈', label: 'Reports', perm: 'back_view', app: 'dash' },
  { view: 'eod', icon: '🌙', label: 'Days', perm: ['approve', 'oversee'], app: 'both', menu: 'dash', href: '#/eod/history' },
  { view: 'staff', icon: '🧑‍🍳', label: 'Staff', perm: 'manage', app: 'dash' },
  { view: 'rush', icon: '⚡', label: 'Rush-hour cashiers', perm: 'finance', app: 'dash' },
  { view: 'settings', icon: '⚙️', label: 'Business settings', perm: 'admin', app: 'dash' },
  { view: 'sod', perm: 'sell', app: 'pos', menu: 'none' },
];
export const atKitchen = () => S.outlets?.find(o => o.id === S.outletId)?.kind === 'kitchen';
// R127: the BakeWise cloud's operator has BakeWise's own screens and Staff only.
export const onCloud = n => (S.settings.hub_server ? n.hub || n.view === 'staff' : !n.hub);
export const viewAllowed = name => {
  const n = NAV.find(x => x.view === name);
  return !n
    ? !S.settings.hub_server
    : onCloud(n) &&
        (n.app === 'both' || n.app === APP) &&
        (!n.module || moduleShown(n.module)) &&
        can(n.perm) &&
        (!n.right || has(n.right)) &&
        !(n.notCashier && cashierOnly());
};
export function navItems() {
  return NAV.filter(n => (n.menu || n.app) === APP || (n.menu || n.app) === 'both').filter(
    n =>
      onCloud(n) &&
      can(n.perm) &&
      (!n.module || moduleShown(n.module)) &&
      (DASH || !n.at || (n.at === 'kitchen') === atKitchen()) &&
      (!n.multi || S.multi) &&
      (!n.multiOrAdmin || S.multi || can('admin')) &&
      (!n.billing || has('bill.sale') || has('bill.tables') || has('bill.orders')) &&
      (!n.right || has(n.right)) &&
      !(n.notCashier && cashierOnly()),
  );
}
// Menu headings for each app; a screen not listed here stays at the top level (Home, Today, New Sale).
export const POS_NAV_GROUPS = [
  { id: 'orders', icon: '📋', label: 'Orders', views: ['cakeorder', 'orders', 'customers', 'giftcards'] },
  { id: 'kitchen', icon: '👩‍🍳', label: 'Kitchen', views: ['cakekitchen', 'kots', 'dispatch'] },
  { id: 'stock', icon: '📦', label: 'Stock & expenses', views: ['stock', 'indents', 'expenses'] },
  { id: 'cashrep', icon: '📈', label: 'Reports', views: ['cashreports', 'kitchenreports', 'kotreports'] },
];
export const DASH_NAV_GROUPS = [
  { id: 'sales', icon: '🧾', label: 'Sales', views: ['orders', 'customers', 'giftcards', 'expenses', 'duebills', 'wholesale'] },
  { id: 'module', icon: '🏭', label: 'Production module', views: ['inventory', 'production', 'finished'] },
  { id: 'menu', icon: '🥐', label: 'Menu', views: ['products', 'cakemenu'] },
  { id: 'people', icon: '🏬', label: 'Outlets & staff', views: ['outlets', 'sites', 'staff', 'rush'] },
  { id: 'reports', icon: '📈', label: 'Reports', views: ['reports', 'eod'] },
  { id: 'settings', icon: '⚙️', label: 'Settings', views: ['settings'] },
];
export function paintNav() {
  if (S.settings.hub_server) return void loadOperator().then(o => o.paintMenu($('#nav')), fail);
  const other = DASH
    ? can('sell') && !S.settings.hub_server
      ? '<a href="/" class="nav-switch">🛒 <span>Open the POS</span></a>'
      : ''
    : S.user?.can_dashboard
      ? '<a href="/dashboard" class="nav-switch">📊 <span>Dashboard</span></a>'
      : '';
  const items = navItems(),
    link = n => `<a href="${n.href || `#/${n.view}`}" data-view="${n.view}">${n.icon} <span>${esc(n.label)}</span></a>`;
  const NAV_GROUPS = DASH ? DASH_NAV_GROUPS : POS_NAV_GROUPS;
  const grouped = new Set(NAV_GROUPS.flatMap(g => g.views));
  // A heading with a single screen would only add a click, so that screen is shown on its own.
  $('#nav').innerHTML =
    items
      .filter(n => !grouped.has(n.view))
      .map(link)
      .join('') +
    NAV_GROUPS.map(g => {
      const own = g.views.map(v => items.find(n => n.view === v)).filter(Boolean);
      if (own.length < 2) return own.map(link).join('');
      return `<div class="nav-group" data-group="${g.id}"><button type="button" class="nav-head" aria-expanded="false">${g.icon} <span>${esc(g.label)}</span></button><div class="nav-sub">${own.map(link).join('')}</div></div>`;
    }).join('') +
    other;
  $$('#nav .nav-head').forEach(b => (b.onclick = () => openNavGroup(b.closest('.nav-group'), b.getAttribute('aria-expanded') !== 'true')));
  syncNav();
}
// One heading open at a time, so the menu fits the screen.
export function openNavGroup(group, open) {
  $$('#nav .nav-group').forEach(g => {
    const on = open && g === group;
    g.classList.toggle('open', on);
    g.querySelector('.nav-head').setAttribute('aria-expanded', on);
  });
}
export function syncNav() {
  if (S.settings.hub_server) return void loadOperator().then(o => o.syncMenu(), fail);
  $$('#nav a').forEach(a => a.classList.toggle('active', a.dataset.view === currentView));
  const active = $('#nav .nav-group a.active');
  if (active) openNavGroup(active.closest('.nav-group'), true);
  $$('#nav .nav-group').forEach(g => g.classList.toggle('has-active', !!g.querySelector('a.active')));
}
// ---------- Router ----------
export let currentView = '';
export async function route() {
  if (!S.user) return;
  const first = navItems()[0]?.view;
  let [name, ...params] = (location.hash.replace('#/', '') || first || 'today').split('?')[0].split('/');
  if (!views[name] || !viewAllowed(name)) {
    name = first;
    params = [];
  }
  if (!name) {
    $('#view').innerHTML = `<div class="empty card">${DASH ? 'There is nothing for you in the dashboard.' : 'Your work is in the dashboard.'}
      <p><a class="btn primary" href="${DASH ? '/' : '/dashboard'}">${DASH ? 'Open the POS' : 'Open the dashboard'}</a></p></div>`;
    return;
  }
  currentView = name;
  syncNav();
  const main = $('#view');
  main.onsubmit = null;
  // Each view installs its own handlers; drop the previous view's.
  main.onclick = main.oninput = main.onchange = null;
  main.innerHTML = '<div class="empty">Loading…</div>';
  refreshDay();
  try {
    await views[currentView](main, params);
  } catch (err) {
    main.innerHTML = `<div class="empty">⚠️ ${esc(err.message)}</div>`;
  }
  const mods = [].concat(NAV.find(n => n.view === name)?.module || []);
  if (currentView === name && mods.length && !mods.some(moduleOn))
    main.insertAdjacentHTML(
      'afterbegin',
      `<div class="card notice">${esc(moduleRow(mods[0])?.label || 'This')} is no longer in your BakeWise plan. You can look at old records and finish work already started.</div><div class="spacer"></div>`,
    );
}
export const rerender = () => route();
window.addEventListener('hashchange', route);
