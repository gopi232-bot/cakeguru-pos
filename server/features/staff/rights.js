// Staff roles and rights (R1, R2, R8, R35, R51, R82): who may do what. Rules only, no SQL.
// Roles stack: admin > manager > biller; "wholesale" is the wholesale order-taker role. Admins don't record sales.
// R2: the biller builds bills and takes no money; the cashier collects. One person may hold both roles (R1).
// Kitchen staff see only the cakes in the kitchen; the live kitchen only its KOTs (R79); dispatchers only the deliveries that are ready.
export const ROLE_PERMS = {
  // The admin sees the production module but changes nothing in it, apart from approving purchase orders (R57).
  admin: ['admin', 'manage', 'wholesale', 'sell', 'kitchen', 'dispatch', 'approve', 'oversee', 'back_view', 'po_approve'],
  // One person doing the shop's and the back office's work, for bakeries that don't split it.
  manager: ['manage', 'wholesale', 'sell', 'kitchen', 'kot', 'dispatch', 'approve', 'oversee', 'back_view', 'finance', 'purchase', 'production', 'materials'],
  supervisor: ['sell', 'approve'],
  biller: ['sell'],
  cashier: ['sell'],
  wholesale: ['wholesale'],
  kitchen: ['kitchen'],
  live_kitchen: ['kot'],
  dispatcher: ['dispatch'],
  finance: ['oversee', 'back_view', 'finance'],
  production_manager: ['back_view', 'production', 'materials'],
  purchase_manager: ['back_view', 'purchase', 'materials'],
};
export const ROLES = Object.keys(ROLE_PERMS);
export const PERM_LABEL = {
  admin: 'Admins',
  manage: 'Managers',
  wholesale: 'Wholesale staff',
  sell: 'Till staff',
  kitchen: 'Icing team',
  kot: 'Live kitchen',
  dispatch: 'Dispatchers',
  any: 'Signed-in staff',
  approve: 'Supervisors',
  oversee: 'Finance and the owner',
  back_view: 'Back office staff',
  finance: 'Finance',
  purchase: 'The purchase manager',
  production: 'The production manager',
  materials: 'Production and purchasing',
  po_approve: 'The owner',
};
export const rolesOf = u => [
  ...new Set(
    String(u?.roles || '')
      .split(',')
      .filter(r => ROLES.includes(r)),
  ),
];
export const permsOf = u => new Set(rolesOf(u).flatMap(r => ROLE_PERMS[r]));
export const can = (u, perm) => !!u && (perm === 'any' || permsOf(u).has(perm));

// ----- Rights: what each person may do, on top of their roles (Staff → Edit → Rights) -----
// A role ticks its rights by default; the admin can tick or untick any right for one person.
export const RIGHT_GROUPS = [
  [
    'Billing',
    [
      ['bill.sale', 'Take-away bills'],
      ['bill.tables', 'Dine-in tables'],
      ['bill.orders', 'Orders and cake orders'],
      ['bill.due', 'Due bills (pay later)'],
      ['bill.comp', 'Ask for complimentary bills'],
      ['bill.collect', 'Take payments'],
      ['bill.handover', 'Complete orders'],
      ['bill.wallet', 'Top up wallets and sell gift cards'],
    ],
  ],
  [
    'Bill control',
    [
      ['bill.reprint', 'Reprint a bill'],
      ['bill.cancel', 'Cancel bills and refund'],
      ['bill.cancel_kot', 'Take items off a table after the KOT'],
      ['bill.cancel_table', 'Cancel a table'],
      ['bill.reject', 'Return an estimate to the biller or void it'],
      ['bill.nc', 'Give an item free (non-chargeable)'],
      ['bill.return', 'Take back items (sales return)'],
      ['bill.waive', 'Waive off what is left on a bill'],
      ['bill.paymod', 'Change how a bill was paid'],
    ],
  ],
  [
    'Discounts',
    [
      ['disc.code', 'Apply discount codes'],
      ['disc.loyalty', 'Redeem loyalty points'],
    ],
  ],
  [
    'Cash & day',
    [
      ['drawer.use', 'Open and close the drawer, paid in / out'],
      ['drawer.expected', 'See the cash the drawer should hold'],
      ['day.start', 'Start of Day'],
      ['cash.expense', 'Record expenses'],
    ],
  ],
  [
    'Reports',
    [
      ['rep.sales', 'Sales reports'],
      ['rep.items', 'Item reports'],
      ['rep.tax', 'Tax reports'],
      ['rep.customers', 'Customers & dues reports'],
      ['rep.control', 'Control reports'],
      ['rep.staff', 'Staff & kitchen reports'],
      ['rep.stock', 'Stock reports'],
      ['rep.inventory', 'Inventory and purchase reports'],
      ['rep.online', 'Online orders, wallet and gift card reports'],
      ['rep.cash', 'Cashier reports (this shop)'],
      ['rep.kitchen', 'Cake kitchen reports (no prices)'],
    ],
  ],
  ['Products', [['prod.edit', 'Add and change products and prices']]],
  [
    'Inventory',
    [
      ['inv.recipes', 'Raw materials and recipes'],
      ['inv.stock', 'Count stock, wastage, production and transfers'],
      ['inv.purchase', 'Purchases, suppliers and supplier payments'],
      ['inv.po_approve', 'Approve purchase orders'],
    ],
  ],
];
export const RIGHT_LABEL = Object.fromEntries(RIGHT_GROUPS.flatMap(([, rs]) => rs));
export const RIGHT_KEYS = Object.keys(RIGHT_LABEL);
export const BILLING_RIGHTS = RIGHT_GROUPS[0][1].map(([k]) => k);
export const groupKeys = (...names) => RIGHT_GROUPS.filter(([g]) => names.includes(g)).flatMap(([, rs]) => rs.map(([k]) => k));
// Rights that take money: the cashier's, not the biller's (R2).
export const CASHIER_ONLY = ['bill.collect', 'bill.wallet'];
export const ROLE_RIGHTS = {
  admin: RIGHT_KEYS.filter(k => !BILLING_RIGHTS.includes(k)),
  manager: RIGHT_KEYS.filter(k => k !== 'inv.po_approve'), // R51: the owner approves purchase orders
  // R8, R35: the supervisor applies discount codes and cancels bills, by signing in or with their PIN at someone else's till.
  supervisor: ['disc.code', 'bill.cancel', 'bill.reject', 'bill.cancel_kot', 'bill.cancel_table', 'bill.reprint', 'rep.kitchen'],
  // R8: a biller's bill with a code needs a supervisor's PIN.
  biller: groupKeys('Billing', 'Discounts').filter(k => !CASHIER_ONLY.includes(k) && k !== 'disc.code'),
  cashier: [...CASHIER_ONLY, 'bill.reprint', 'bill.reject', 'bill.paymod', 'rep.cash', ...groupKeys('Cash & day')],
  wholesale: [],
  kitchen: ['rep.kitchen'],
  live_kitchen: [],
  dispatcher: [],
  finance: [...groupKeys('Reports'), 'bill.return', 'bill.waive', 'bill.paymod', 'bill.reprint', 'inv.purchase'],
  production_manager: ['inv.recipes', 'inv.stock', 'rep.stock', 'rep.inventory'],
  purchase_manager: ['inv.recipes', 'inv.stock', 'inv.purchase', 'rep.inventory'],
};
export const roleRights = roles => new Set(roles.flatMap(r => ROLE_RIGHTS[r] || []));
// Admins never record sales unless they were also given the Biller role on purpose.
export const billingBarred = roles => roles.includes('admin') && !roles.includes('biller');
export const parseRights = v => {
  try {
    const o = JSON.parse(v || '{}');
    return o && typeof o === 'object' ? o : {};
  } catch {
    return {};
  }
};
export function rightsOf(u) {
  const roles = rolesOf(u),
    set = roleRights(roles);
  for (const [k, on] of Object.entries(parseRights(u?.rights)))
    if (RIGHT_KEYS.includes(k)) {
      if (on) set.add(k);
      else set.delete(k);
    }
  if (billingBarred(roles) || !roles.some(r => ['biller', 'cashier', 'manager'].includes(r))) for (const k of BILLING_RIGHTS) set.delete(k);
  return set;
}
export const hasRight = (u, r) => rightsOf(u).has(r);

export const canDash = u => can(u, 'wholesale') || can(u, 'back_view'); // the shop floor (billers, cashiers, supervisors, icing team) uses the POS only

// R1: one person may hold several roles; the role used is the first of theirs that allows the request.
export const roleUsed = (u, perm, rights) => {
  const roles = rolesOf(u),
    allows = r => perm === 'any' || ROLE_PERMS[r].includes(perm);
  return roles.find(r => allows(r) && rights.every(k => (ROLE_RIGHTS[r] || []).includes(k))) || roles.find(allows) || null;
};
