// The rights check: which permission and rights each request needs, and the middleware that enforces them
// (R1, R2, R8, R16, R34, R35, R39, R60, R79, R82, R126). Rules only; SQL is in data.js.
import { getSettings } from '../../db.js';
import { requestContext } from '../../platform/context.js';
import { activeOutlet } from '../outlets/service.js';
import { KOT_REPORTS, kotReport, REPORT_GROUP } from '../reports/groups.js';
import { BILLING_RIGHTS, billingBarred, can, canDash, hasRight, PERM_LABEL, RIGHT_LABEL, roleUsed, rolesOf } from './rights.js';
import { recordRoleUsed } from './data.js';
import { deviceOf, deviceTrusted, DEVICE_MSG, findUserByPin, pinGuard, pinResult, sessionUser } from './sign-in.js';
import { orderForRights } from '../orders/service.js';
import { sentToKitchen } from '../billing/service.js';
import { ACCOUNT_FIELDS } from '../customers/service.js';
import { hubGuard, modules } from '../../app-parts.js';
import { supplierIsLocal } from '../inventory/service.js';

export { KOT_REPORTS };
// The rights a request needs, besides its role permission.
export function requiredRights(req) {
  const m = req.method,
    p = req.path,
    b = req.body || {};
  const is = (method, re) => method === m && re.test(p);
  const r = [];
  const extras = () => {
    if (b.due_bill) r.push('bill.due');
    if (b.complimentary) r.push('bill.comp');
    if (b.discount_code) r.push('disc.code');
    if (Number(b.redeem_rewards) > 0) r.push('disc.loyalty');
    if (Array.isArray(b.items) && b.items.some(i => i?.nc)) r.push('bill.nc');
  };
  if (is('POST', /^\/orders$/)) {
    if (b.type === 'sale') r.push('bill.sale');
    else if (b.type === 'order') r.push('bill.orders');
    if (b.type !== 'wholesale') extras();
  } else if (is('POST', /^\/cake-orders$/)) {
    r.push('bill.orders');
    extras();
  } else if (is('POST', /^\/tabs(\/\d+\/(items|bill))?$/)) {
    r.push('bill.tables');
    if (p.endsWith('/bill')) extras();
  } else if (is('PATCH', /^\/orders\/\d+$/) && b.status === 'cancelled') {
    // R35: an unpaid walk-in bill still at the cashier can be voided there; anything else is a cancellation.
    const o = orderForRights(Number(p.split('/')[2]));
    r.push(o?.type === 'sale' && o.cashier_pending && o.paid <= 0.009 ? 'bill.reject' : 'bill.cancel');
    if (sentToKitchen(Number(p.split('/')[2])).size) r.push('bill.cancel_kot'); // the kitchen already has it
  } else if (is('POST', /^\/estimates\/\d+\/convert$/)) r.push('bill.collect');
  else if (is('POST', /^\/estimates\/\d+\/(return|void)$/)) r.push('bill.reject');
  else if (is('POST', /^\/orders\/\d+\/payments$/) || is('POST', /^\/payment-requests\/\d+\/paid$/)) r.push('bill.collect');
  else if (is('POST', /^\/orders\/\d+\/fulfill$/)) r.push('bill.handover');
  else if (is('POST', /^\/orders\/\d+\/printed$/) && (orderForRights(Number(p.split('/')[2]))?.bill_prints || 0) > 0) r.push('bill.reprint');
  else if (is('POST', /^\/drawer\/(open|move|close)$/)) r.push('drawer.use');
  else if (is('POST', /^\/day\/start$/)) r.push('day.start');
  else if (is('GET', /^\/report(\.xlsx)?$/) && REPORT_GROUP[req.query.kind] && !kotReport(req)) {
    r.push(`rep.${REPORT_GROUP[req.query.kind]}`);
  } else if (m !== 'GET' && /^\/(products|bundles)(\/\d+)?$/.test(p)) r.push('prod.edit');
  else if (is('POST', /^\/orders\/\d+\/return$/)) r.push('bill.return');
  else if (is('POST', /^\/orders\/\d+\/waive$/)) r.push('bill.waive');
  else if (is('POST', /^\/payments\/\d+\/method$/)) r.push('bill.paymod');
  else if (is('POST', /^\/(customers\/\d+\/wallet|gift-cards)$/)) r.push('bill.wallet');
  else if (m !== 'GET' && /^\/expenses(\/\d+)?$/.test(p)) r.push('cash.expense');
  else if (m !== 'GET' && /^\/inv\/(materials|recipes)(\/|$)/.test(p)) r.push('inv.recipes');
  else if (m !== 'GET' && /^\/inv\/(stock|production|transfers)(\/|$)/.test(p)) r.push('inv.stock');
  else if (
    is('POST', /^\/inv\/pos\/\d+\/approve$/) ||
    is('POST', /^\/inv\/purchases\/\d+\/review$/) ||
    is('POST', /^\/inv\/suppliers\/(\d+\/owner|confirm-all)$/) ||
    is('POST', /^\/inv\/audits\/\d+\/(approve|send-back|reopen|relock)$/)
  )
    r.push('inv.po_approve');
  else if (m !== 'GET' && /^\/inv\/audits(\/|$)/.test(p)) r.push('inv.stock');
  else if (m !== 'GET' && /^\/inv\/(suppliers|purchases|supplier-payments|pos)(\/|$)/.test(p)) r.push('inv.purchase');
  else if (is('POST', /^\/orders\/\d+\/refund-out$/)) r.push('bill.collect');
  else if (is('POST', /^\/cake-orders\/\d+\/settle$/) && b.refund_method) r.push('bill.collect'); // R24
  if (is('POST', /^\/tabs\/\d+\/items$/) && Array.isArray(b.items) && b.items.some(i => i?.nc)) r.push('bill.nc');
  // R2: taking money with a bill, an order or a handover is the cashier's job.
  const takesMoney = (Array.isArray(b.payments) && b.payments.some(x => Number(x?.amount) > 0)) || Number(b.amount) > 0;
  if (m === 'POST' && takesMoney && /^\/(orders|cake-orders|tabs\/\d+\/bill|orders\/\d+\/fulfill)$/.test(p) && !r.includes('bill.collect'))
    r.push('bill.collect');
  return r;
}

// R82: someone who is only the admin sets things up and verifies; recording the day's work is for staff. The admin's PIN can still approve at someone else's till.
export const ENTRY_WRITES =
  /^\/(orders|cake-orders|cake-kitchen|tabs|held-carts|estimates|drawer|expenses|gift-cards|payments|payment-requests|due-bills|dispatch|kots|stock|kitchen\/send|indents|standing-orders|time-entries|time\/me|wholesale\/\d+\/(credits|payments|standing)|wholesale\/generate|day\/start|day\/eod\/(prepare|orders)|customers\/\d+\/(wallet|loyalty)|products\/\d+\/stock)(\/|$)/;
export function recordsData(req) {
  const m = req.method,
    p = req.path,
    b = req.body || {};
  if (m === 'GET' || /^\/orders\/\d+\/printed$/.test(p)) return false;
  if (/^\/customers(\/\d+)?$/.test(p)) return b.type !== 'wholesale' && !Object.keys(ACCOUNT_FIELDS).some(k => k in b);
  return ENTRY_WRITES.test(p);
}

export function requiredPerm(req) {
  const m = req.method,
    p = req.path,
    b = req.body || {};
  const is = (method, re) => (method === '*' || method === m) && re.test(p);
  if (is('GET', /^\/auth\/me$/) || is('POST', /^\/(auth\/my-pin|auth\/outlet|manager-check)$/) || /^\/time\/me$/.test(p) || is('GET', /^\/outlets$/))
    return 'any';
  if (/^\/auth\/account\//.test(p)) return 'any';
  if (is('GET', /^\/status\/light$/)) return 'any'; // R138: the till's status light
  if (/^\/outside(\/|$)/.test(p)) return m === 'GET' ? 'oversee' : 'admin'; // R137: waiting and failed jobs
  if (is('GET', /^\/dashboard$/)) return 'oversee';
  if (/^\/(sync|hub)(\/|$)/.test(p)) return m === 'GET' ? 'oversee' : 'admin'; // R70: sites and the cloud copy
  if (/^\/dispatch-slots(\/|$)/.test(p)) return m === 'GET' ? 'any' : 'manage';
  // Finished goods: the production manager fills indents and sends stock; the shop's supervisor asks and receives (R55, R58).
  if (is('GET', /^\/kitchen\/indents$/) || is('GET', /^\/(production|layer-report)$/)) return can(req.user, 'production') ? 'production' : 'oversee'; // R68
  if (is('POST', /^\/indents\/\d+\/dispatch$/) || is('POST', /^\/kitchen\/send$/)) return 'production';
  if (/^\/(indents|kitchen)(\/|$)/.test(p)) return m === 'GET' ? 'sell' : 'approve';
  if (/^\/outlets(\/|$)/.test(p)) return /\/(menu|prices|copy-menu)$/.test(p) ? 'manage' : m === 'GET' ? 'manage' : 'admin';
  if (is('GET', /^\/report(\.xlsx)?$/) && kotReport(req)) return 'kot';
  if (is('GET', /^\/report(\.xlsx)?$/) && REPORT_GROUP[req.query.kind] === 'kitchen') return can(req.user, 'kitchen') ? 'kitchen' : 'approve'; // R26
  if (is('GET', /^\/report(\.xlsx)?$/)) return req.query.kind === 'delivery' || REPORT_GROUP[req.query.kind] === 'cash' ? 'sell' : 'back_view';
  if (/^\/drawer(\/|$)/.test(p)) return 'sell';
  if (/^\/(saved-reports|report-runs)(\/|$)/.test(p)) return 'back_view';
  if (is('GET', /^\/staff-names$/)) return 'sell';
  if (/^\/staff/.test(p)) return m === 'GET' ? 'manage' : 'admin';
  if (/^\/(devices|backups)(\/|$)/.test(p) || /^\/settings\/(razorpay|whatsapp)-test$/.test(p)) return 'admin';
  if (/^\/day(\/|$)/.test(p)) {
    if (is('POST', /^\/day\/reopen$/)) return 'admin';
    if (is('POST', /^\/day\/eod\/reject$/)) return 'oversee';
    if (is('POST', /^\/day\/eod\/prepare$/)) return 'approve'; // R40: the supervisor's physical count
    if (is('POST', /^\/day\/eod\/approve$/)) return 'any'; // whoever approves is identified by their own PIN
    if (is('POST', /^\/day\/eod\/orders\/\d+$/)) return b.action === 'noshow' ? 'approve' : 'sell';
    return m === 'GET' ? 'any' : 'sell'; // whoever approves the close is identified by their own PIN
  }
  // Finished goods made are the production manager's to record (R55); wastage and counts at a shop are the supervisor's.
  if (is('POST', /^\/stock\/bulk$/) || is('POST', /^\/products\/\d+\/stock$/)) {
    const baked = b.kind === 'baked' || (Array.isArray(b.items) && b.items.some(i => i?.kind === 'baked'));
    return baked && !modules.roleOff('production_manager') ? 'production' : 'approve'; // R126: without production or a central kitchen, the shop makes its own goods
  }
  if (/^\/(timesheets|time-entries)/.test(p)) return 'manage';
  if (is('PUT', /^\/settings$/)) return 'admin';
  if (/^\/discount-codes(\/|$)/.test(p)) return m === 'GET' ? 'sell' : 'admin';
  if (/^\/cake-kitchen(\/|$)/.test(p)) return 'kitchen';
  if (/^\/dispatch(\/|$)/.test(p)) return 'dispatch';
  if (/^\/cake-orders$/.test(p)) return 'sell';
  if (is('POST', /^\/cake-orders\/\d+\/settle$/)) return 'sell';
  if (/^\/cake-orders\/\d+$/.test(p)) return 'approve';
  if (/^\/(cake-menu|cake-flavours|cake-addons|cake-album)(\/|$)/.test(p)) return m === 'GET' ? 'sell' : 'manage';
  if (/^\/kitchen-counters(\/|$)/.test(p)) return m === 'GET' ? 'sell' : 'manage';
  if (/^\/tabs(\/|$)/.test(p)) return 'sell';
  if (/^\/held-carts(\/|$)/.test(p) || /^\/estimates\//.test(p)) return 'sell';
  if (/^\/(rush-cashiers|due-bills)(\/|$)/.test(p)) return 'finance';
  if (is('POST', /^\/orders$/)) return b.type === 'wholesale' ? 'wholesale' : 'sell';
  // R79: everyone at the till can watch KOTs; only the live kitchen acts on them.
  if (/^\/kots(\/|$)/.test(p)) return m === 'GET' && !can(req.user, 'kot') ? 'any' : 'kot';
  if (is('POST', /^\/offers\/check$/)) return 'sell';
  // R33: refunds on issued invoices are finance's.
  if (is('POST', /^\/orders\/\d+\/(return|waive)$/)) return 'oversee';
  if (is('POST', /^\/payments\/\d+\/method$/)) return can(req.user, 'oversee') ? 'oversee' : 'sell'; // R36: the cashier corrects how a bill was paid
  if (is('POST', /^\/orders\/\d+\/(feedback|refund-out)$/)) return 'sell';
  if (/^\/orders\/\d+\/(audit|einvoice\.json)$/.test(p) || /^\/einvoice\.json$/.test(p) || is('PUT', /^\/orders\/\d+\/irn$/)) return 'manage';
  if (/^\/(expenses|gift-cards)(\/|$)/.test(p) || /^\/customers\/\d+\/wallet$/.test(p)) return 'sell';
  if (/^\/inv(\/|$)/.test(p)) {
    if (is('GET', /^\/inv\/recipes$/)) return can(req.user, 'production') ? 'production' : 'oversee'; // R68
    if (m === 'GET') return 'back_view';
    if (
      is('POST', /^\/inv\/pos\/\d+\/(approve|reject)$/) ||
      is('POST', /^\/inv\/purchases\/\d+\/review$/) ||
      is('POST', /^\/inv\/suppliers\/(\d+\/owner|confirm-all)$/) ||
      is('POST', /^\/inv\/audits\/\d+\/(approve|send-back|reopen|relock)$/)
    )
      return 'po_approve'; // R51, R57
    if (/^\/inv\/audits(\/|$)/.test(p)) return 'materials'; // R66
    if (/^\/inv\/(recipes|production|indents)(\/|$)/.test(p)) return 'production'; // R53
    if (/^\/inv\/supplier-payments(\/|$)/.test(p)) return 'finance';
    if (/^\/inv\/stock(\/|$)/.test(p) || is('POST', /^\/inv\/transfers\/\d+\/receive$/)) return 'materials';
    if (is('POST', /^\/inv\/purchases$/) && Number(b.paid?.amount) > 0) return supplierIsLocal(b.supplier_id) ? 'purchase' : 'finance'; // a purchase bill paid on the spot is a supplier payment; a local market bill is bought for cash
    return 'purchase'; // R50, R52, R54
  }
  if (is('PATCH', /^\/orders\/\d+$/)) return 'sell'; // cancelling also needs the bill.cancel right
  if (is('POST', /^\/orders\/\d+\/printed$/)) return can(req.user, 'finance') ? 'finance' : 'sell'; // R39: finance prints the receipt for a due bill it settles
  if (is('POST', /^\/orders\/\d+\/(payments|fulfill|payment-requests|to-cashier)$/)) return 'sell';
  if (is('PUT', /^\/orders\/\d+\/items$/)) return 'wholesale';
  if (is('POST', /^\/payment-requests\/\d+\/(paid|cancel)$/)) return 'sell';
  if (is('POST', /^\/orders\/\d+\/whatsapp\/\d+\/retry$/)) return 'sell';
  if (is('POST', /^\/customers$/)) return b.type === 'wholesale' ? 'manage' : 'sell';
  if (is('PUT', /^\/customers\/\d+$/)) return Object.keys(ACCOUNT_FIELDS).some(k => k in b) ? 'manage' : b.type === 'wholesale' ? 'wholesale' : 'sell';
  if (is('POST', /^\/customers\/\d+\/loyalty$/)) return 'sell';
  if (is('POST', /^\/(uploads|uploads\/audio|check-order|cake-price|bundle-price|manager-check)$/)) return 'sell';
  if (is('PUT', /^\/wholesale\/\d+\/standing$/) || is('POST', /^\/wholesale\/generate$/) || /^\/(customers\/\d+\/addresses|addresses\/\d+)$/.test(p))
    return 'wholesale';
  if (is('GET', /^\/(wholesale|wholesale-menus)(\/|$)/)) return 'wholesale';
  return m === 'GET' ? 'any' : 'manage';
}
export const PUBLIC = [
  ['POST', '/auth/pin'],
  ['POST', '/auth/clock'],
  ['GET', '/auth/info'],
  ['POST', '/auth/logout'],
  ['POST', '/auth/enroll'],
  ['POST', '/auth/first-owner'],
  ['POST', '/auth/dash/login'],
  ['POST', '/auth/dash/logout'],
];

// R60: tables, bundles and the time clock are switched per bakery in Settings. Open tables can still be finished.
export const FEATURE_ROUTES = [
  ['tables', 'POST', /^\/tabs$/, 'Dine-in tables are switched off'],
  ['bundles', 'POST', /^\/bundles$/, 'Bundles are switched off'],
  ['bundles', 'PUT', /^\/bundles\/\d+$/, 'Bundles are switched off'],
  ['timeclock', 'POST', /^\/(auth\/clock|time\/me|time-entries)$/, 'The time clock is switched off'],
];
export const featureOn = name => getSettings()[`feature_${name}`] !== '0';

// Back office staff read only what their screens need; finance also reads orders, customers and money.
const BACK_READS = /^\/(products|departments|cake-config|closures|staff-names|dispatch-slots)(\/|$)/;

// Adds the two checks to the app, at the place the old code had them, and records the role used for each bill (R1).
export function registerAccess(app) {
  // R60: a switched-off feature refuses new work.
  app.use('/api', (req, res, next) => {
    const off = FEATURE_ROUTES.find(([f, m, re]) => m === req.method && re.test(req.path) && !featureOn(f));
    if (off) return res.status(409).json({ error: off[3], code: 'FEATURE_OFF' });
    next();
  });

  recordRoleUsed(() => {
    try {
      return requestContext().role ?? null;
    } catch {
      return null;
    }
  }); // null outside a request
  app.use('/api', (req, res, next) => {
    requestContext().approver = null;
    requestContext().outletId = 1;
    requestContext().counter = null;
    requestContext().role = null;
    if (PUBLIC.some(([m, p]) => m === req.method && p === req.path) || /^\/(shop|portal|cloud)\//.test(req.path)) return next();
    // The dashboard signs in with a password (and optional one-time code) from anywhere; the POS only on trusted devices.
    const appName = req.get('x-cg-app') === 'dash' ? 'dash' : 'pos';
    if (appName === 'pos' && !deviceTrusted(req)) return res.status(401).json({ error: DEVICE_MSG, code: 'DEVICE' });
    const u = sessionUser(req, appName);
    if (!u) return res.status(401).json({ error: 'Please sign in', code: 'AUTH' });
    if (appName === 'dash' && !canDash(u)) return res.status(401).json({ error: `${u.name} uses the POS only`, code: 'AUTH' });
    req.user = u;
    requestContext().user = u.name;
    requestContext().outletId = activeOutlet(u.session_outlet) || activeOutlet(u.home_outlet) || 1;
    requestContext().counter = appName === 'dash' ? 'Dashboard' : deviceOf(req)?.name || 'Till';
    requestContext().ownShop = !can(u, 'back_view');
    if (hubGuard.on) {
      let open = false;
      hubGuard.codes(req, res, () => {
        open = true;
      });
      if (!open) return;
    }
    // Everything is recorded under whoever is signed in; the client can't claim someone else.
    if (req.body && typeof req.body === 'object' && !Array.isArray(req.body) && req.method !== 'GET') req.body.taken_by = u.name;
    if (rolesOf(u).join() === 'admin' && recordsData(req))
      return res.status(403).json({ error: `${u.name} sets things up and checks the work. Staff record it.`, code: 'NO_ENTRY' });
    const perm = requiredPerm(req);
    // Kitchen staff and dispatchers get their own boards, not the orders, customers and money everyone else can read.
    if (
      perm === 'any' &&
      !can(u, 'sell') &&
      !can(u, 'wholesale') &&
      !can(u, 'oversee') &&
      !/^\/(auth\/|time\/me$|settings$|outlets$|day$)/.test(req.path) &&
      !(can(u, 'back_view') && BACK_READS.test(req.path))
    ) {
      return res.status(403).json({ error: 'Not part of your work', code: 'FORBIDDEN', need: 'sell' });
    }
    const wanted = requiredRights(req),
      missing = wanted.filter(r => !hasRight(u, r));
    requestContext().role = roleUsed(u, perm, wanted);
    if (can(u, perm) && !missing.length) return next();
    // An admin doesn't record sales, not even with someone's approval.
    if (missing.some(r => BILLING_RIGHTS.includes(r)) && billingBarred(rolesOf(u))) {
      return res.status(403).json({ error: `${u.name} is an admin and doesn't record sales. A biller signs in to bill.`, code: 'NO_BILLING' });
    }
    // Another person can approve a single action for someone without the permission or right:
    // a manager or the owner for anything, a supervisor for what they may do themselves (R8, R16, R34, R35).
    const pin = req.get('x-manager-pin');
    if (pin) {
      try {
        pinGuard(req);
      } catch (err) {
        return res.status(err.status).json({ error: err.message });
      }
      const m = findUserByPin(pin);
      pinResult(req, !!m);
      if (m && can(m, perm) && (!missing.length || (m.id !== u.id && (can(m, 'manage') || (can(m, 'approve') && missing.every(r => hasRight(m, r))))))) {
        requestContext().approver = m.name;
        return next();
      }
      return res.status(403).json({
        error: !m ? 'Wrong PIN' : m.id === u.id ? 'Another person must approve this' : `${m.name} can't approve this either`,
        code: 'FORBIDDEN',
        need: perm,
      });
    }
    const error = !can(u, perm) ? `${PERM_LABEL[perm]} only` : `${u.name} doesn't have the right: ${RIGHT_LABEL[missing[0]]}`;
    res.status(403).json({ error, code: 'FORBIDDEN', need: perm, right: missing[0] });
  });
}
