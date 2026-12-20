import express from 'express';
import { contextMiddleware,requestContext,runContext } from './platform/context.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { connect as netConnect } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';
import { backupFile, backupIfDue, backupNow, drills, hooks as backupHooks, lastDrill, listBackups, restoreDrill, status as backupStatus } from './backup.js';
import { checkPin, db, getSettings, hashPin, tx, uploadsDir } from './db.js';
import { backupsDir, dataDir } from './paths.js';
import { registerFinanceWorkspace } from './finance-workspace.js';
import { proxyTrust } from './platform/proxy.js';
import { bakeryCode, createModules, MODULES, PACKAGES, packageLabel, packageOf } from './modules.js';
import { createSiteSync } from './sync-site.js';
import { createHubStore, minutesSince, registerHubRoutes } from './sync-hub.js';
import { openHubDb } from './hub-db.js';
import { createHubAccounts } from './hub-accounts.js';
import { exportBakery, readExport, restoreBakery } from './hub-export.js';
import { companyView } from './hub-company.js';
import { createHubLists } from './hub-lists.js';
import { createHubGuard } from './hub-guard.js';
import { backupCloud, backupCloudIfDue, cloudBackup, listCloudBackups } from './hub-backup.js';
import { createHubBilling, invoiceHtml, STATES } from './hub-billing.js';
import { errorsSince, log, pruneLogs, useContext } from './log.js';
import { createHubHealth, telegramSender } from './hub-health.js';
import { createOutside } from './outside.js';
import { migrateCloud, migrateShop } from './migrate.js';
// Sprint 4: shared helpers live in server/lib/.
import { h, HttpError, need, readCookie, setCookie, tooBig, UPLOAD_LIMITS } from './lib/http.js';
import { addDaysStr, fmtShort, isDate, minutesBetween, nowLocal, today, weekdayOf } from './lib/dates.js';
import { r3, r4, round2, toRupee, fmtQtyS } from './lib/money.js';
import { cleanText, escHtml } from './lib/text.js';
// Sprints 4 to 6: features in their own folders (server/features/*/README.md).
import { registerSettings } from './features/settings/routes.js';
import { registerOutlets } from './features/outlets/routes.js';
import { activeOutlet, outletById } from './features/outlets/service.js';
import { registerAccess } from './features/staff/access.js';
import { registerSignIn, registerStaff } from './features/staff/routes.js';
import { can, hasRight } from './features/staff/rights.js';
import { lockouts, userView } from './features/staff/sign-in.js';
import { registerReports } from './features/reports/routes.js';
import { registerCakeConfig, registerCakeForm, registerPhotoUploads } from './features/cakes/routes.js';
import { registerEstimates, registerOrderRules, registerOrders, registerSeasons } from './features/orders/routes.js';
import { registerCollect, registerDiscountCodes, registerEInvoice, registerSettlement } from './features/billing/routes.js';
import { registerDueBills, registerPaymentRequests, registerRazorpay, registerReturns } from './features/payments/routes.js';
import { registerCashDrawer, registerDayClose } from './features/day-close/routes.js';
import { audit, drawerMove, sentToKitchen } from './features/billing/service.js';
import { currentDay, hhmm, period } from './features/day-close/service.js';
import { WEEKDAY_NAMES, closedReason, createOrder, loadOrder, managerOk, orderRules, withReserved } from './features/orders/service.js';
import { baseUrl } from './features/payments/service.js';
import { IMAGE_TYPES, cakeConfig } from './features/cakes/service.js';
import { useCakesDeps } from './features/cakes/deps.js';
import { useOrdersDeps } from './features/orders/deps.js';
import { useBillingDeps } from './features/billing/deps.js';
import { usePaymentsDeps } from './features/payments/deps.js';
import { useDayCloseDeps } from './features/day-close/deps.js';
import { buildReport, renderReportCsv, renderReportHtml, REPORTS, reportXlsx } from './features/reports/service.js';
import { builders } from './features/reports/queries/index.js';
import { col, ncol, outletSql } from './lib/report-filters.js';
import { readFirstSheet, XLSX_TYPE, xlsxBook, xlsxSheet } from './lib/xlsx.js';

export const app = express();
app.use(contextMiddleware);
// R130: every log line carries the request ID, the signed-in person and the route.
useContext(() => { const c = requestContext(); return { requestId: c.requestId, user: c.user, route: c.route }; });
app.use((req, res, next) => { requestContext().route = `${req.method} ${req.path}`; next(); });
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

// Behind a reverse proxy or tunnel on this machine (Caddy, cloudflared), believe its X-Forwarded-* headers;
// set TRUST_PROXY when the proxy runs elsewhere (e.g. "1" for one hop in Docker).
app.set('trust proxy', proxyTrust(process.env.TRUST_PROXY));
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(), payment=()');   // microphone: voice notes for decorators
  // No inline scripts anywhere, so scripts are locked to this site. Inline style attributes are used, hence unsafe-inline for styles only.
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
    "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
});
// R127: the BakeWise cloud on the internet answers only what the cloud needs.
const hubGuard = createHubGuard();
if (hubGuard.on) app.use(hubGuard.guard);
// Digital Asset Links: proves to Android that the Play Store apps belong to this site, so they open full-screen.
app.get('/.well-known/assetlinks.json', (req, res) => {
  const s = getSettings();
  const prints = String(s.android_cert_sha256 || '').split(/\s+/).map(x => x.trim().toUpperCase()).filter(x => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(x));
  const pkgs = [s.android_staff_package, s.android_shop_package].map(x => String(x || '').trim()).filter(Boolean);
  res.json(prints.length ? pkgs.map(package_name => ({ relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name, sha256_cert_fingerprints: prints } })) : []);
});
app.get('/healthz', (req, res) => {
  try { db.prepare('SELECT 1').get(); res.json({ ok: true }); } catch { res.status(500).json({ ok: false }); }
});

// Live data is never kept by the browser: a till must always see the current day, bills and rights.
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// R140: photos, voice notes and Excel files arrive as base64 in JSON, so only the routes that take a file accept up to
// 12 MB; every other request is limited to 2 MB. The Razorpay webhook is verified against the exact bytes received, so keep them.
const FILE_ROUTES = /^\/api\/(uploads(\/audio)?|cake-kitchen\/photo|shop\/upload|products\/upload\/(preview|confirm)|inv\/materials\/import\/(preview|confirm)|finance-workspace\/(salary|bulk)-upload)$/;
const keepRaw = (req, res, buf) => { if (req.originalUrl.startsWith('/razorpay/webhook')) req.rawBody = buf; };
const bigJson = express.json({ limit: '12mb', verify: keepRaw }), smallJson = express.json({ limit: '2mb', verify: keepRaw });
app.use((req, res, next) => (FILE_ROUTES.test(req.path) ? bigJson : smallJson)(req, res, next));
// R126: modules that are off refuse new work on the server, whatever the screen shows.
export const modules = createModules(db, getSettings);
app.use('/api', modules.guard);
registerFinanceWorkspace(app, db);
if (process.env.FINANCE_ROOT === '1') app.get('/', (req,res)=>res.redirect('/finance'));
app.get('/finance', (req, res) => res.sendFile(join(root, 'public', 'finance.html')));
// R125: the installable customer apps carry the bakery's own name.
app.get(['/manifest-shop.webmanifest', '/manifest-portal.webmanifest'], (req, res) => {
  const manifest = JSON.parse(readFileSync(join(root, 'public', req.path.slice(1)), 'utf8'));
  const bakery = String(getSettings().bakery_name || '').trim();
  if (bakery) manifest.name = `${bakery} — ${manifest.name}`;
  res.set('Cache-Control', 'no-cache').type('application/manifest+json').send(JSON.stringify(manifest));
});
app.use(express.static(join(root, 'public')));
app.use('/uploads', express.static(uploadsDir, { maxAge: '30d', immutable: true }));

// ---------- Staff, sign-in and the rights check: server/features/staff/ ----------
const DUE_MSG = 'Due bills are settled by finance on the dashboard. The cashier only accepts them.';   // R39
const wholesaleOutlet = () => activeOutlet(getSettings().wholesale_outlet_id) || 1;

// The rights check on every request. Facts it needs from other parts of the app are read when a request comes in.
registerAccess(app, {
  hubGuard, modules, rateLimit, gstRateOrNull, sentToKitchen,
  accountFields: () => ACCOUNT_FIELDS,
  orderForRights: id => db.prepare('SELECT type, cashier_pending, paid, bill_prints FROM orders WHERE id = ?').get(id),
  supplierIsLocal: id => db.prepare('SELECT is_local FROM suppliers WHERE id = ?').get(id)?.is_local,
});

// Stage 0 of the sites plan: a money action repeated by a double tap, or resent after the line dropped, is saved once.
// The till sends an Idempotency-Key with each such request; the same key gets the first answer back, not a second payment.
db.exec(`CREATE TABLE IF NOT EXISTS request_keys (
  key        TEXT PRIMARY KEY,
  method     TEXT NOT NULL,
  path       TEXT NOT NULL,
  status     INTEGER,                    -- NULL while the first request is still being saved
  body       TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_request_keys_at ON request_keys(created_at);`);
const ONCE = /^\/(orders|cake-orders|orders\/\d+\/(payments|fulfill|refund-out|return|waive)|cake-orders\/\d+\/settle|estimates\/\d+\/convert|due-bills\/\d+\/settle|wholesale\/\d+\/payments|payment-requests\/\d+\/paid|expenses|drawer\/(move|close)|day\/eod\/(prepare|approve)|gift-cards|customers\/\d+\/wallet)$/;
app.use('/api', (req, res, next) => {
  const raw = req.get('idempotency-key');
  if (!raw || req.method !== 'POST' || !ONCE.test(req.path)) return next();
  if (!/^[\w-]{8,80}$/.test(raw)) return res.status(400).json({ error: 'Bad request key' });
  const key = `${req.user?.id || 0}:${raw}`;
  const seen = db.prepare('SELECT * FROM request_keys WHERE key = ?').get(key);
  if (seen) {
    if (seen.path !== req.path) return res.status(422).json({ error: 'This request key was already used for something else' });
    if (seen.status == null) return res.status(409).json({ error: 'This is already being saved. Please wait a moment.', code: 'IN_PROGRESS' });
    res.set('Idempotent-Replay', 'true');
    return res.status(seen.status).type('application/json').send(seen.body);
  }
  db.prepare("DELETE FROM request_keys WHERE created_at < datetime('now','localtime','-2 days')").run();
  db.prepare('INSERT INTO request_keys (key, method, path) VALUES (?, ?, ?)').run(key, req.method, req.path);
  const json = res.json.bind(res);
  res.json = body => {
    // A refusal is not remembered, so the same action can be tried again once the problem is fixed.
    if (res.statusCode < 400) db.prepare('UPDATE request_keys SET status = ?, body = ? WHERE key = ?').run(res.statusCode, JSON.stringify(body), key);
    else db.prepare('DELETE FROM request_keys WHERE key = ?').run(key);
    return json(body);
  };
  next();
});

// Money and stock only move inside a business day: blocked before Start of Day, and while an older day
// is still waiting for its End of Day. After the close, selling goes on as late sales (drawer actions don't).
app.use('/api', (req, res, next) => {
  const m = req.method, p = req.path, b = req.body || {};
  const selling = (m === 'POST' && (p === '/orders' || p === '/cake-orders' || /^\/tabs(\/\d+\/(items|bill))?$/.test(p) || /^\/orders\/\d+\/(payments|fulfill)$/.test(p) || /^\/dispatch\/\d+\/delivered$/.test(p) || /^\/payment-requests\/\d+\/paid$/.test(p)
      || /^\/wholesale\/\d+\/payments$/.test(p) || (p === '/stock/bulk' && b.kind !== 'baked') || /^\/products\/\d+\/stock$/.test(p)
      || /^\/orders\/\d+\/(return|waive|refund-out)$/.test(p) || /^\/estimates\/\d+\/(convert|return|void)$/.test(p) || /^\/customers\/\d+\/wallet$/.test(p) || p === '/gift-cards' || p === '/expenses'))
    || (m === 'PATCH' && /^\/orders\/\d+$/.test(p) && b.status === 'cancelled');
  const drawer = m === 'POST' && /^\/drawer\/(open|move)$/.test(p);
  if (!selling && !drawer) return next();
  const per = period();
  if (per.mode === 'start') return res.status(409).json({ error: 'Start the day before selling', code: 'DAY', mode: per.mode });
  if (per.mode === 'unclosed') return res.status(409).json({ error: `${fmtShort(per.day.date)} hasn't been closed yet — a manager must finish its End of Day first`, code: 'DAY', mode: per.mode });
  if (drawer && per.mode !== 'open') return res.status(409).json({ error: 'The day is closed — the drawer opens again at Start of Day', code: 'DAY', mode: per.mode });
  next();
});

// Sign-in, dashboard sign-in, your own account, trusted devices: server/features/staff/routes.js
registerSignIn(app);

// ---------- Outlets, outlet menus, dispatch slots, indents: server/features/outlets/ ----------
registerOutlets(app, { modules, can, managerOk, userView, productRows, moveStock });

// ---------- Time clock and staff management: server/features/staff/ ----------
registerStaff(app);

// ---------- Settings: server/features/settings/ ----------
registerSettings(app, { hubGuard, modules });

// ---------- Products ----------
const productFields = ['name', 'category', 'price', 'wholesale_price', 'track_stock', 'stock', 'low_stock', 'active', 'lead_days',
  'wholesale_only', 'wholesale_min_qty', 'wholesale_increment', 'online_enabled', 'cost', 'gst_rate', 'hsn', 'shelf_life_days', 'by_weight',
  'item_group', 'brand', 'tags', 'commission_pct', 'commission_amt', 'food_type'];
// GST slabs in India; NULL means "use the shop's default rate".
const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28, 40];
function gstRateOrNull(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  need(GST_RATES.includes(n), `GST rate must be one of ${GST_RATES.join(', ')}%`);
  return n;
}
// R78: one label per item.
const FOOD_TYPES = ['Veg', 'Non-veg', 'Eggless'];
function foodTypeOrNull(v) {
  if (v === '' || v == null) return null;
  const hit = FOOD_TYPES.find(f => f.toLowerCase() === String(v).trim().toLowerCase());
  need(hit, `Food type must be ${FOOD_TYPES.join(', ')}`);
  return hit;
}
const productValues = b => [
  String(b.name || '').trim(), String(b.category || 'Other').trim() || 'Other', round2(b.price),
  b.wholesale_price === '' || b.wholesale_price == null ? null : round2(b.wholesale_price),
  b.track_stock ? 1 : 0, Number(b.stock) || 0, Number(b.low_stock) || 0, b.active === false || b.active === 0 ? 0 : 1,
  Math.max(0, Math.min(365, Math.round(Number(b.lead_days) || 0))),
  b.wholesale_only ? 1 : 0, Math.max(1, Math.round(Number(b.wholesale_min_qty) || 1)), Math.max(1, Math.round(Number(b.wholesale_increment) || 1)),
  b.online_enabled === false || b.online_enabled === 0 ? 0 : 1,
  b.cost === '' || b.cost == null ? null : Math.max(0, round2(b.cost)),
  gstRateOrNull(b.gst_rate), String(b.hsn || '').trim() || null,
  b.shelf_life_days === '' || b.shelf_life_days == null ? null : Math.max(0, Math.min(365, Math.round(Number(b.shelf_life_days) || 0))),
  b.by_weight ? 1 : 0,
  cleanText(b.item_group, 60) || null, cleanText(b.brand, 60) || null,
  [...new Set(String(b.tags || '').split(',').map(t => cleanText(t, 30)).filter(Boolean))].join(', ') || null,
  b.commission_pct === '' || b.commission_pct == null ? null : Math.max(0, Math.min(100, round2(b.commission_pct))),
  b.commission_amt === '' || b.commission_amt == null ? null : Math.max(0, round2(b.commission_amt)),
  foodTypeOrNull(b.food_type),
];
const STOCK_AT = productFields.indexOf('stock');
// A product's short code: the typed number, or the next free one (from 100) when left blank.
function setCode(id, typed) {
  if (typed === '' || typed == null) {
    if (db.prepare('SELECT code FROM products WHERE id = ?').get(id)?.code != null) return;
    const next = Math.max(99, db.prepare('SELECT MAX(code) AS m FROM products').get().m || 0) + 1;
    return db.prepare('UPDATE products SET code = ? WHERE id = ?').run(next, id);
  }
  const n = Number(typed);
  need(Number.isInteger(n) && n >= 1 && n <= 999999, 'Short code must be a whole number');
  const taken = db.prepare('SELECT name FROM products WHERE code = ? AND id <> ?').get(n, id);
  need(!taken, `Short code ${n} is already used by ${taken?.name}`);
  db.prepare('UPDATE products SET code = ? WHERE id = ?').run(n, id);
}

// Bundle definition with each choice's current price, for the POS picker and server pricing.
function loadBundle(productId) {
  const b = db.prepare('SELECT * FROM bundles WHERE product_id = ?').get(productId);
  if (!b) return null;
  b.groups = db.prepare('SELECT * FROM bundle_groups WHERE bundle_id = ? ORDER BY sort, id').all(productId);
  const items = db.prepare(`SELECT p.id AS product_id, p.name, p.price, p.active FROM bundle_group_items gi
    JOIN products p ON p.id = gi.product_id WHERE gi.group_id = ? ORDER BY p.name`);
  for (const g of b.groups) g.items = items.all(g.id);
  return b;
}

// R78: every item's sizes and add-ons, by product.
function productOptions() {
  const byProduct = table => {
    const out = new Map();
    for (const o of db.prepare(`SELECT product_id, name, price FROM ${table} ORDER BY sort, id`).all()) {
      if (!out.has(o.product_id)) out.set(o.product_id, []);
      out.get(o.product_id).push({ name: o.name, price: o.price });
    }
    return out;
  };
  return { variations: byProduct('product_variations'), addons: byProduct('product_addons') };
}

// Products as seen at one outlet: its stock, its batches, and (for selling) its menu price.
function productRows(where = '', args = [], { outlet = requestContext().outletId, forSale = false } = {}) {
  const t = today();
  const o = Number(outlet) || 1;
  const rows = db.prepare(`SELECT p.*, (SELECT GROUP_CONCAT(department_id) FROM product_departments WHERE product_id = p.id) AS dept_ids,
      (SELECT GROUP_CONCAT(season_id) FROM product_seasons WHERE product_id = p.id) AS season_ids,
      (SELECT COALESCE(SUM(qty_left), 0) FROM stock_batches WHERE product_id = p.id AND outlet_id = ${o} AND qty_left > 0 AND expires_on < '${t}') AS expired_qty,
      (SELECT COALESCE(SUM(qty_left), 0) FROM stock_batches WHERE product_id = p.id AND outlet_id = ${o} AND qty_left > 0 AND expires_on = '${t}') AS expiring_today,
      COALESCE(os.stock, 0) AS outlet_stock, op.price AS outlet_price, COALESCE(op.active, 1) AS outlet_active, op.par
    FROM products p LEFT JOIN outlet_stock os ON os.product_id = p.id AND os.outlet_id = ${o}
      LEFT JOIN outlet_products op ON op.product_id = p.id AND op.outlet_id = ${o}
    ${where} ORDER BY p.category, p.name`).all(...args);
  const options = productOptions();
  return rows.map(({ dept_ids, season_ids, ...p }) => ({
    ...p, stock_all: p.stock, stock: p.outlet_stock, base_price: p.price, price: forSale && p.outlet_price != null ? p.outlet_price : p.price,
    departments: dept_ids ? String(dept_ids).split(',').map(Number) : [],
    seasons: season_ids ? String(season_ids).split(',').map(Number) : [],
    bundle: p.kind === 'bundle' ? loadBundle(p.id) : undefined,
    variations: options.variations.get(p.id) || [], addons: options.addons.get(p.id) || [],
  }));
}
const productById = id => productRows('WHERE p.id = ?', [id])[0];

function setSeasons(productId, ids) {
  if (!Array.isArray(ids)) return;
  db.prepare('DELETE FROM product_seasons WHERE product_id = ?').run(productId);
  const ins = db.prepare('INSERT OR IGNORE INTO product_seasons (product_id, season_id) VALUES (?, ?)');
  for (const id of ids.map(Number).filter(Boolean)) ins.run(productId, id);
}

function setDepartments(productId, ids) {
  if (!Array.isArray(ids)) return;
  db.prepare('DELETE FROM product_departments WHERE product_id = ?').run(productId);
  const ins = db.prepare('INSERT OR IGNORE INTO product_departments (product_id, department_id) VALUES (?, ?)');
  for (const d of ids.map(Number).filter(Boolean)) ins.run(productId, d);
}

// R78: limits and checks shared by the Add item form and the Excel upload.
const MAX_VARIATIONS = 4, MAX_ADDONS = 5;
function cleanOptions(list, what, max) {
  const out = [], seen = new Set();
  for (const o of Array.isArray(list) ? list : []) {
    const name = cleanText(o?.name, 40), blankPrice = o?.price === '' || o?.price == null;
    if (!name && blankPrice) continue;
    need(name && !blankPrice, `Each ${what} needs a name and a price`);
    const price = Number(o.price);
    need(price >= 0, `${name}: the price must be a number`);
    need(!seen.has(name.toLowerCase()), `${name} is entered twice`);
    seen.add(name.toLowerCase());
    out.push({ name, price: round2(price) });
  }
  need(out.length <= max, `An item can have at most ${max} ${what}s`);
  return out;
}
function optionProblems(old, { by_weight, wholesale_only }, variations, addons) {
  const problems = [];
  if (by_weight && (variations.length || addons.length)) problems.push("An item sold by weight can't have variations or add-ons");
  if (old?.kind === 'bundle' && (variations.length || addons.length)) problems.push("A bundle can't have variations or add-ons");
  if (!variations.length) return problems;
  if (wholesale_only) problems.push("A wholesale-only item can't have variations yet");
  if (old?.track_stock && old.stock > 0) problems.push(`${old.name} still has ${old.stock} in stock. Bring it to zero before giving it variations`);
  if (old && db.prepare('SELECT 1 FROM bundle_group_items WHERE product_id = ?').get(old.id)) problems.push(`${old.name} is part of a bundle. Take it out of the bundle before giving it variations`);
  return problems;
}
function saveOptions(id, variations, addons) {
  for (const [table, list] of [['product_variations', variations], ['product_addons', addons]]) {
    db.prepare(`DELETE FROM ${table} WHERE product_id = ?`).run(id);
    const ins = db.prepare(`INSERT INTO ${table} (product_id, name, price, sort) VALUES (?, ?, ?, ?)`);
    list.forEach((o, i) => ins.run(id, o.name, o.price, i));
  }
  // An item with sizes is made to order, and its lowest size is the "from" price on the till.
  if (variations.length) db.prepare("UPDATE products SET kind = 'sized', track_stock = 0, price = ? WHERE id = ?").run(Math.min(...variations.map(o => o.price)), id);
  else db.prepare("UPDATE products SET kind = 'standard' WHERE id = ? AND kind = 'sized'").run(id);
}
const bodyOptions = b => ({ variations: cleanOptions(b.variations, 'variation', MAX_VARIATIONS), addons: cleanOptions(b.addons, 'add-on', MAX_ADDONS) });
// R78: a line's price from what was chosen on the till, never from the browser.
function priceChoice(productId, details) {
  const p = productRows('WHERE p.id = ?', [Number(productId)], { forSale: true })[0];
  need(p && p.kind !== 'bundle', 'Unknown product');
  need(!p.wholesale_only, `${p.name} is sold wholesale only`);
  const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  let base = p.price, variation = null;
  if (p.variations.length) {
    need(details?.variation, `Choose the variation of ${p.name}`);
    variation = p.variations.find(v => same(v.name, details.variation));
    need(variation, `${details.variation} is no longer offered for ${p.name}`);
    base = variation.price;
  } else need(!details?.variation, `${p.name} has no variations`);
  const addons = [...new Set((Array.isArray(details?.addons) ? details.addons : []).map(a => String(a?.name ?? a).trim().toLowerCase()))].map(name => {
    const a = p.addons.find(x => same(x.name, name));
    need(a, `That add-on is no longer offered for ${p.name}`);
    return a;
  });
  return { price: round2(base + addons.reduce((s, a) => s + a.price, 0)), name: variation ? `${p.name} (${variation.name})` : p.name,
    details: { kind: 'choice', variation: variation?.name || null, base, addons } };
}

app.get('/api/products', h(req => (req.query.all === '1' ? productRows() : withReserved(productRows('WHERE p.active = 1 AND COALESCE(op.active, 1) = 1', [], { forSale: true })))));
// R78: the menu format, the current menu in that format, and the upload.
app.get('/api/products/format.xlsx', (req, res) => {
  res.set({ 'Content-Type': XLSX_TYPE, 'Content-Disposition': 'attachment; filename="Menu_format.xlsx"' }).send(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'assets', 'menu-upload-format.xlsx')));
});
app.get('/api/products/menu.xlsx', (req, res) => {
  try { res.set({ 'Content-Type': XLSX_TYPE, 'Content-Disposition': 'attachment; filename="Menu.xlsx"' }).send(menuBook()); } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
app.post('/api/products/upload/preview', h(req => menuImport(req.body?.file, false)));
app.post('/api/products/upload/confirm', h(req => menuImport(req.body?.file, true)));
app.post('/api/products', h(req => {
  const v = productValues(req.body);
  need(v[0], 'Name is required');
  const { variations, addons } = bodyOptions(req.body);
  need(!optionProblems(null, req.body, variations, addons)[0], optionProblems(null, req.body, variations, addons)[0]);
  const id = tx(() => {
    const opening = variations.length ? 0 : v[STOCK_AT];
    v[STOCK_AT] = 0;
    const r = db.prepare(`INSERT INTO products (${productFields.join(',')}) VALUES (${productFields.map(() => '?').join(',')})`).run(...v);
    moveStock(Number(r.lastInsertRowid), opening, 'count', { reason: 'Opening stock', by: req.user.name });
    syncBatches(Number(r.lastInsertRowid));
    setDepartments(Number(r.lastInsertRowid), req.body.departments);
    setSeasons(Number(r.lastInsertRowid), req.body.seasons);
    setCode(Number(r.lastInsertRowid), req.body.code);
    saveOptions(Number(r.lastInsertRowid), variations, addons);
    return Number(r.lastInsertRowid);
  });
  return productById(id);
}));
app.put('/api/products/:id', h(req => {
  const v = productValues(req.body);
  need(v[0], 'Name is required');
  const old = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  need(old, 'Unknown product');
  const kept = productOptions();
  const { variations, addons } = 'variations' in req.body || 'addons' in req.body ? bodyOptions(req.body)
    : { variations: kept.variations.get(old.id) || [], addons: kept.addons.get(old.id) || [] };
  const refused = optionProblems(old, req.body, variations, addons)[0];
  need(!refused, refused);
  const typed = v[STOCK_AT];
  v[STOCK_AT] = old.stock;                      // the total stays; the typed figure is this outlet's stock
  const here = outletStock(Number(req.params.id));
  tx(() => {
    db.prepare(`UPDATE products SET ${productFields.map(f => `${f} = ?`).join(',')} WHERE id = ?`).run(...v, req.params.id);
    if (typed !== here && !variations.length) moveStock(Number(req.params.id), typed - here, 'count', { reason: 'Set on the product page', by: req.user.name });
    syncBatches(Number(req.params.id));
    // Bundles are made from other stock, never stocked themselves.
    db.prepare("UPDATE products SET track_stock = 0 WHERE id = ? AND kind = 'bundle'").run(req.params.id);
    setDepartments(Number(req.params.id), req.body.departments);
    setSeasons(Number(req.params.id), req.body.seasons);
    if ('code' in req.body) setCode(Number(req.params.id), req.body.code);
    saveOptions(Number(req.params.id), variations, addons);
  });
  return productById(req.params.id);
}));

// ---------- Bundles ----------
function saveBundle(productId, b) {
  need(['fixed', 'sum', 'sum_plus'].includes(b.price_mode), 'Pick a price mode');
  const groups = Array.isArray(b.groups) ? b.groups : [];
  need(groups.length, 'Add at least one group of choices');
  for (const [i, g] of groups.entries()) {
    const label = `Group ${i + 1}`;
    need(String(g.name || '').trim(), `${label}: name is required`);
    const min = Number(g.min_qty), max = Number(g.max_qty);
    need(Number.isInteger(min) && Number.isInteger(max) && min >= 0 && max >= 1 && min <= max, `${label}: choose between a valid min and max`);
    need(Array.isArray(g.items) && g.items.length, `${label}: add at least one item`);
    if (g.max_distinct) need(Number(g.max_distinct) >= 1, `${label}: max different must be 1 or more`);
    if (g.min_each) need(Number(g.min_each) >= 1 && Number(g.min_each) <= max, `${label}: min of each can't exceed the max`);
  }
  db.prepare(`INSERT INTO bundles (product_id, price_mode, upcharge) VALUES (?, ?, ?)
    ON CONFLICT(product_id) DO UPDATE SET price_mode = excluded.price_mode, upcharge = excluded.upcharge`)
    .run(productId, b.price_mode, b.price_mode === 'sum_plus' ? Math.max(0, round2(b.upcharge)) : 0);
  db.prepare('DELETE FROM bundle_groups WHERE bundle_id = ?').run(productId);
  const insG = db.prepare('INSERT INTO bundle_groups (bundle_id, name, min_qty, max_qty, max_distinct, min_each, sort) VALUES (?,?,?,?,?,?,?)');
  const insI = db.prepare('INSERT OR IGNORE INTO bundle_group_items (group_id, product_id) VALUES (?, ?)');
  const isStandard = db.prepare("SELECT 1 FROM products WHERE id = ? AND kind = 'standard'");
  groups.forEach((g, i) => {
    const gid = Number(insG.run(productId, g.name.trim(), Number(g.min_qty), Number(g.max_qty),
      g.max_distinct ? Number(g.max_distinct) : null, g.min_each ? Number(g.min_each) : null, i).lastInsertRowid);
    for (const pid of g.items.map(Number)) {
      need(isStandard.get(pid), 'Bundles can only contain regular products');
      insI.run(gid, pid);
    }
  });
}

app.post('/api/bundles', h(req => {
  const b = req.body;
  need(String(b.name || '').trim(), 'Name is required');
  const id = tx(() => {
    const r = db.prepare(`INSERT INTO products (name, category, price, track_stock, stock, low_stock, active, kind)
      VALUES (?, ?, ?, 0, 0, 0, ?, 'bundle')`).run(b.name.trim(), String(b.category || 'Bundles').trim() || 'Bundles',
      b.price_mode === 'fixed' ? round2(b.price) : 0, b.active === false ? 0 : 1);
    const pid = Number(r.lastInsertRowid);
    saveBundle(pid, b);
    setDepartments(pid, b.departments);
    setSeasons(pid, b.seasons);
    setCode(pid, b.code);
    db.prepare('UPDATE products SET lead_days = ? WHERE id = ?').run(Math.max(0, Math.round(Number(b.lead_days) || 0)), pid);
    return pid;
  });
  return productById(id);
}));
app.put('/api/bundles/:id', h(req => {
  const b = req.body;
  need(String(b.name || '').trim(), 'Name is required');
  need(db.prepare("SELECT 1 FROM products WHERE id = ? AND kind = 'bundle'").get(req.params.id), 'Not a bundle');
  tx(() => {
    db.prepare('UPDATE products SET name = ?, category = ?, price = ?, active = ? WHERE id = ?')
      .run(b.name.trim(), String(b.category || 'Bundles').trim() || 'Bundles', b.price_mode === 'fixed' ? round2(b.price) : 0,
        b.active === false ? 0 : 1, req.params.id);
    saveBundle(Number(req.params.id), b);
    setSeasons(Number(req.params.id), b.seasons);
    db.prepare('UPDATE products SET lead_days = ? WHERE id = ?').run(Math.max(0, Math.round(Number(b.lead_days) || 0)), req.params.id);
  });
  return productById(req.params.id);
}));

// Validates a customer's choices against the bundle rules and prices them.
// details.groups: [{ group_id, items: [{ product_id, qty }] }]  →  { price, details (normalised with names) }
function priceBundle(productId, details) {
  const product = db.prepare("SELECT * FROM products WHERE id = ? AND kind = 'bundle'").get(productId);
  need(product, 'Unknown bundle');
  const def = loadBundle(productId);
  const chosen = new Map((details?.groups || []).map(g => [Number(g.group_id), g.items || []]));
  let sum = 0;
  const groups = def.groups.map(g => {
    const picks = (chosen.get(g.id) || []).map(it => ({ product_id: Number(it.product_id), qty: Math.round(Number(it.qty)) })).filter(it => it.qty > 0);
    const total = picks.reduce((s, it) => s + it.qty, 0);
    need(total >= g.min_qty && total <= g.max_qty, g.min_qty === g.max_qty
      ? `${g.name}: choose exactly ${g.max_qty}` : `${g.name}: choose between ${g.min_qty} and ${g.max_qty}`);
    if (g.max_distinct) need(picks.length <= g.max_distinct, `${g.name}: at most ${g.max_distinct} different`);
    const items = picks.map(it => {
      const opt = g.items.find(o => o.product_id === it.product_id);
      need(opt, `${g.name}: that item isn't part of this bundle`);
      if (g.min_each) need(it.qty >= g.min_each, `${g.name}: at least ${g.min_each} of each`);
      sum += it.qty * opt.price;
      return { product_id: opt.product_id, name: opt.name, qty: it.qty };
    });
    return { group_id: g.id, name: g.name, items };
  });
  const price = def.price_mode === 'fixed' ? product.price : def.price_mode === 'sum_plus' ? sum + def.upcharge : sum;
  return { price: round2(price), details: { kind: 'bundle', version: 1, bundle_id: product.id, price_mode: def.price_mode, groups, notes: details?.notes || '' } };
}
app.post('/api/bundle-price', h(req => priceBundle(req.body.product_id, req.body.details)));

// GST per line: the product's (or cake template's) rate, else the shop's default. An order-level discount is
// shared across lines in proportion to their value, and tax is charged on what is left — or, when prices
// include GST, taken out of it (₹105 at 5% holds ₹5 of GST).
function gstOf(line) {
  const s = getSettings();
  const d = typeof line.details === 'string' ? JSON.parse(line.details || 'null') : line.details;
  let row = null;
  if (d?.kind === 'cake_addon') return { rate: Number(d.gst_rate) || 0, hsn: s.default_hsn || null };
  if (d?.kind === 'cake') row = db.prepare('SELECT gst_rate, hsn FROM cake_templates WHERE id = ?').get(Number(d.template_id));
  else if (line.product_id) row = db.prepare('SELECT gst_rate, hsn FROM products WHERE id = ?').get(line.product_id);
  return { rate: row?.gst_rate ?? (Number(s.tax_rate) || 0), hsn: row?.hsn || s.default_hsn || null };
}
function lineTaxes(lines, discount, exempt, inclusive = false) {
  const sub = lines.reduce((a, l) => a + l.line_total, 0);
  let left = round2(discount);
  const out = lines.map((l, i) => {
    const share = i === lines.length - 1 ? left : sub ? round2(discount * l.line_total / sub) : 0;
    left = round2(left - share);
    const g = gstOf(l);
    const rate = exempt ? 0 : g.rate;
    const net = l.line_total - share;
    return { ...l, tax_rate: rate, hsn: g.hsn, tax_amount: round2(inclusive ? net * rate / (100 + rate) : net * rate / 100) };
  });
  return { lines: out, tax: round2(out.reduce((a, l) => a + l.tax_amount, 0)) };
}

// Order lines → the real products they use (bundles expand to their components).
function componentLines(items) {
  const out = [];
  for (const it of items) {
    const d = typeof it.details === 'string' ? JSON.parse(it.details) : it.details;
    if (d?.kind === 'bundle') for (const g of d.groups) for (const c of g.items) out.push({ product_id: c.product_id, name: c.name, qty: c.qty * it.qty });
    else if (it.product_id && d?.kind !== 'cake') out.push({ product_id: it.product_id, name: it.name, qty: it.qty });
  }
  return out;
}

// ---------- Departments ----------
app.get('/api/departments', h(() => db.prepare('SELECT * FROM departments ORDER BY sort, name').all()));
app.post('/api/departments', h(req => {
  const name = String(req.body.name || '').trim();
  need(name, 'Name is required');
  const sort = db.prepare('SELECT COALESCE(MAX(sort),0) + 1 AS n FROM departments').get().n;
  const r = db.prepare('INSERT INTO departments (name, sort) VALUES (?, ?)').run(name, sort);
  return db.prepare('SELECT * FROM departments WHERE id = ?').get(r.lastInsertRowid);
}));
app.put('/api/departments/:id', h(req => {
  const name = String(req.body.name || '').trim();
  need(name, 'Name is required');
  db.prepare('UPDATE departments SET name = ? WHERE id = ?').run(name, req.params.id);
  return db.prepare('SELECT * FROM departments WHERE id = ?').get(req.params.id);
}));
app.delete('/api/departments/:id', h(req => {
  db.prepare('DELETE FROM departments WHERE id = ?').run(req.params.id);
  return { ok: true };
}));
// ---------- Stock ----------
// Every change to finished-goods stock is a movement, so there is always a history of who, why and when.
const STOCK_KINDS = { baked: 'Baked', received: 'Received', sale: 'Sold', refund: 'Back from cancelled sale', waste: 'Waste',
  staff: 'Staff use', complimentary: 'Complimentary', count: 'Count correction', adjust: 'Adjustment', transfer_in: 'Received from kitchen', transfer_out: 'Sent to outlet' };
// Dated batches for products with a shelf life: stock in makes a batch, stock out uses the oldest first.
function batchMove(productId, qty, kind, expires, outlet = requestContext().outletId) {
  const p = db.prepare('SELECT shelf_life_days FROM products WHERE id = ?').get(productId);
  if (p?.shelf_life_days == null) return;
  if (qty > 0) {
    const made = (typeof currentDay === 'function' && currentDay(outlet)?.status === 'open' ? currentDay(outlet).date : null) || today();
    let exp = isDate(expires) ? expires : addDaysStr(made, p.shelf_life_days);
    // Items coming back from a cancelled sale join the freshest batch rather than looking new.
    if (kind === 'refund') exp = db.prepare('SELECT MAX(expires_on) AS e FROM stock_batches WHERE product_id = ? AND outlet_id = ?').get(productId, outlet).e || exp;
    db.prepare('INSERT INTO stock_batches (product_id, qty_left, made_on, expires_on, source, outlet_id) VALUES (?, ?, ?, ?, ?, ?)').run(productId, qty, made, exp, kind, outlet);
    return;
  }
  let need_ = -qty;
  for (const b of db.prepare('SELECT * FROM stock_batches WHERE product_id = ? AND outlet_id = ? AND qty_left > 0 ORDER BY expires_on, id').all(productId, outlet)) {
    if (need_ <= 0) break;
    const take = Math.min(b.qty_left, need_);
    db.prepare('UPDATE stock_batches SET qty_left = ? WHERE id = ?').run(round2(b.qty_left - take), b.id);
    need_ = round2(need_ - take);
  }
}
const outletStock = (productId, outlet = requestContext().outletId) =>
  db.prepare('SELECT stock FROM outlet_stock WHERE outlet_id = ? AND product_id = ?').get(outlet, productId)?.stock || 0;
// Brings an outlet's batches in line with its stock figure (expiry switched on, or a manual edit). No outlet = all outlets.
function syncBatches(productId, outlet = null) {
  const p = db.prepare('SELECT shelf_life_days FROM products WHERE id = ?').get(productId);
  if (!p) return;
  if (p.shelf_life_days == null) { db.prepare('DELETE FROM stock_batches WHERE product_id = ?').run(productId); return; }
  const outlets = outlet ? [outlet] : db.prepare('SELECT outlet_id FROM outlet_stock WHERE product_id = ?').all(productId).map(r => r.outlet_id);
  for (const o of outlets) {
    const inBatches = db.prepare('SELECT COALESCE(SUM(qty_left), 0) AS q FROM stock_batches WHERE product_id = ? AND outlet_id = ? AND qty_left > 0').get(productId, o).q;
    const diff = round2(Math.max(0, outletStock(productId, o)) - inBatches);
    if (diff) batchMove(productId, diff, 'count', null, o);
  }
}
// Stock is held per outlet; products.stock is the total across outlets.
function moveStock(productId, qty, kind, { reason = null, orderId = null, by = null, date = null, late = null, expires = null, outlet = requestContext().outletId } = {}) {
  qty = round2(qty);
  if (!qty) return;
  const p = db.prepare('SELECT track_stock FROM products WHERE id = ?').get(productId);
  if (!p?.track_stock) return;
  db.prepare('INSERT INTO outlet_stock (outlet_id, product_id, stock) VALUES (?, ?, ?) ON CONFLICT(outlet_id, product_id) DO UPDATE SET stock = stock + excluded.stock')
    .run(outlet, productId, qty);
  db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(qty, productId);
  batchMove(productId, qty, kind, expires, outlet);
  db.prepare('INSERT INTO stock_movements (product_id, kind, qty, reason, order_id, created_by, business_date, late, outlet_id) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(productId, kind, qty, reason, orderId, by, date, late ?? 0, outlet);
  // Baking a stocked item uses up its recipe's materials.
  if (kind === 'baked') consumeRecipes([{ product_id: productId, qty }], { outlet, by, tracked: true });
  // Without an explicit day, the trigger stamps the outlet's current business day (and whether it is late).
}
// One stock change from a person. qty is positive; the kind decides the direction (count sets the total).
function stockChange(productId, b, by) {
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  need(p, 'Unknown product');
  need(p.track_stock, `${p.name} isn't stock-tracked`);
  const kind = b.kind || 'adjust';
  need(['baked', 'received', 'waste', 'staff', 'count', 'adjust'].includes(kind), 'Unknown stock change');
  const n = Number(b.qty ?? b.delta);
  need(Number.isFinite(n), 'Enter a quantity');
  const reason = String(b.reason || '').trim() || null;
  if (kind === 'waste') need(reason, 'Choose a reason for the waste');
  if (kind === 'adjust') need(reason, 'Give a reason for the adjustment');
  let delta;
  if (kind === 'count') { need(n >= 0, "A count can't be negative"); delta = n - outletStock(p.id); }
  else if (kind === 'adjust') delta = n;
  else { need(n > 0, 'Quantity must be positive'); delta = ['waste', 'staff'].includes(kind) ? -n : n; }
  if (b.expires) need(isDate(b.expires) && b.expires >= today(), "The best-before date can't be in the past");
  moveStock(p.id, delta, kind, { reason, by, expires: b.expires || null });
}
app.post('/api/products/:id/stock', h(req => {
  tx(() => stockChange(Number(req.params.id), req.body, req.user.name));
  return db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
}));
// Several products at once: the morning bake, a delivery, or end-of-shift waste.
app.post('/api/stock/bulk', h(req => {
  const items = (Array.isArray(req.body.items) ? req.body.items : []).filter(i => Number(i.qty) || i.kind === 'count');
  need(items.length, 'Enter at least one quantity');
  tx(() => { for (const i of items) stockChange(Number(i.product_id), { kind: req.body.kind, reason: req.body.reason, ...i }, req.user.name); });
  return { ok: true, count: items.length };
}));
app.get('/api/products/:id/batches', h(req => db.prepare(`SELECT id, qty_left, made_on, expires_on, source FROM stock_batches
  WHERE product_id = ? AND outlet_id = ? AND qty_left > 0 ORDER BY expires_on, id`).all(req.params.id, requestContext().outletId)));
app.get('/api/products/:id/movements', h(req => db.prepare(`SELECT m.*, o.type AS order_type FROM stock_movements m
  LEFT JOIN orders o ON o.id = m.order_id WHERE m.product_id = ? AND m.outlet_id = ? ORDER BY m.id DESC LIMIT 100`).all(req.params.id, requestContext().outletId)
  .map(r => ({ ...r, kind_label: STOCK_KINDS[r.kind] || r.kind }))));
app.delete('/api/products/:id', h(req => {
  // Soft delete keeps order history intact.
  db.prepare('UPDATE products SET active = 0 WHERE id = ?').run(req.params.id);
  return { ok: true };
}));

// ---------- Customers ----------
const customerValues = b => [
  String(b.name || '').trim(), b.phone || null, b.email || null, b.birthday || null, b.address || null, b.notes || null,
  b.type === 'wholesale' ? 'wholesale' : 'retail', Number(b.discount_pct) || 0, b.loyalty_member ? 1 : 0, b.whatsapp_opt_in ? 1 : 0,
  cleanText(b.locality, 60) || null,
];
const numOrNull = v => (v === '' || v == null ? null : Number(v));
// Wholesale account fields; only the ones sent are changed, so the retail customer form can't wipe them.
const ACCOUNT_FIELDS = {
  credit_limit: v => { const n = numOrNull(v); need(n == null || n >= 0, 'Credit limit cannot be negative'); return n; },
  payment_terms_days: v => { const n = numOrNull(v); need(n == null || (Number.isInteger(n) && n >= 0 && n <= 180), 'Terms must be 0–180 days'); return n; },
  tax_exempt: v => (v ? 1 : 0),
  tax_exempt_no: v => (String(v || '').trim() || null),
  suspended: v => (v ? 1 : 0),
  billing_email: v => (String(v || '').trim() || null),
  gstin: v => {
    const g = String(v || '').trim().toUpperCase();
    need(!g || /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g), 'That GSTIN doesn\'t look right (15 characters, e.g. 29ABCDE1234F1Z5)');
    return g || null;
  },
};
function saveAccountFields(id, b) {
  for (const [k, fn] of Object.entries(ACCOUNT_FIELDS)) if (k in b) db.prepare(`UPDATE customers SET ${k} = ? WHERE id = ?`).run(fn(b[k]), id);
}

app.get('/api/customers', h(req => {
  const q = `%${req.query.q || ''}%`;
  const type = req.query.type;
  return db.prepare(`
    SELECT c.*,
      (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id AND o.status != 'cancelled') AS order_count,
      (SELECT COALESCE(SUM(total),0) FROM orders o WHERE o.customer_id = c.id AND o.status NOT IN ('cancelled','quote')) AS lifetime,
      (SELECT COALESCE(SUM(total - paid),0) FROM orders o WHERE o.customer_id = c.id AND o.status NOT IN ('cancelled','quote')) AS balance
    FROM customers c
    WHERE (c.name LIKE ? OR COALESCE(c.phone,'') LIKE ? OR COALESCE(c.email,'') LIKE ?)
      ${type ? 'AND c.type = ?' : ''}
    ORDER BY c.name`).all(...[q, q, q, ...(type ? [type] : [])]);
}));
app.get('/api/customers/birthdays', h(() => {
  // Birthdays in the next 14 days, wrapping around year end.
  const rows = db.prepare("SELECT * FROM customers WHERE birthday IS NOT NULL AND birthday != ''").all();
  const now = new Date(); now.setHours(0, 0, 0, 0);
  return rows.map(c => {
    const [, m, d] = c.birthday.split('-').map(Number);
    let next = new Date(now.getFullYear(), m - 1, d);
    if (next < now) next = new Date(now.getFullYear() + 1, m - 1, d);
    return { ...c, days_until: Math.round((next - now) / 86400000) };
  }).filter(c => c.days_until <= 14).sort((a, b) => a.days_until - b.days_until);
}));
app.get('/api/customers/:id', h(req => {
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
  if (!c) throw new HttpError(404, 'Customer not found');
  c.orders = db.prepare(`SELECT o.*, (SELECT GROUP_CONCAT(CASE WHEN qty = CAST(qty AS INTEGER) THEN CAST(qty AS INTEGER) ELSE qty END || '× ' || name, ', ') FROM order_items WHERE order_id = o.id) AS summary
    FROM orders o WHERE customer_id = ? ORDER BY id DESC LIMIT 100`).all(c.id);
  c.standing = db.prepare(`SELECT s.*, p.name AS product_name FROM standing_orders s JOIN products p ON p.id = s.product_id
    WHERE s.customer_id = ? ORDER BY s.weekday, p.name`).all(c.id);
  c.addresses = db.prepare('SELECT * FROM customer_addresses WHERE customer_id = ? ORDER BY id').all(c.id);
  c.menu_ids = db.prepare('SELECT menu_id FROM customer_menus WHERE customer_id = ?').all(c.id).map(r => r.menu_id);
  c.credits = db.prepare('SELECT * FROM credits WHERE customer_id = ? ORDER BY id DESC').all(c.id);
  c.credit_available = creditAvailable(c.id);
  c.owed = accountOwed(c.id);
  c.terms_days = termsDays(c);
  return c;
}));
app.post('/api/customers', h(req => {
  const v = customerValues(req.body);
  need(v[0], 'Name is required');
  if (v[1]) {
    const dupe = db.prepare('SELECT name FROM customers WHERE phone = ?').get(v[1]);
    need(!dupe || req.body.allow_duplicate_phone, `Phone already belongs to ${dupe?.name}`);
  }
  const id = tx(() => {
    const r = db.prepare('INSERT INTO customers (name, phone, email, birthday, address, notes, type, discount_pct, loyalty_member, whatsapp_opt_in, locality) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(...v);
    const cid = Number(r.lastInsertRowid);
    saveAccountFields(cid, req.body);
    // A new wholesale account starts with its address as the main delivery address.
    if (v[6] === 'wholesale' && v[4]) db.prepare("INSERT INTO customer_addresses (customer_id, label, address) VALUES (?, 'Main', ?)").run(cid, v[4]);
    return cid;
  });
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
}));
app.put('/api/customers/:id', h(req => {
  const v = customerValues(req.body);
  need(v[0], 'Name is required');
  tx(() => {
    db.prepare('UPDATE customers SET name=?, phone=?, email=?, birthday=?, address=?, notes=?, type=?, discount_pct=?, loyalty_member=?, whatsapp_opt_in=?, locality=? WHERE id = ?').run(...v, req.params.id);
    saveAccountFields(Number(req.params.id), req.body);
  });
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
}));
app.post('/api/customers/:id/loyalty', h(req => {
  db.prepare('UPDATE customers SET loyalty_member = 1 WHERE id = ?').run(req.params.id);
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
}));
app.delete('/api/customers/:id', h(req => {
  db.prepare('DELETE FROM customers WHERE id = ?').run(req.params.id);
  return { ok: true };
}));

// ---------- Custom cake configuration: server/features/cakes/ ----------
registerCakeConfig(app);
// R140: upload limits are in server/lib/http.js (UPLOAD_LIMITS, tooBig).
export { UPLOAD_LIMITS, lockouts };

// ---------- Photo uploads (inspiration / print images): server/features/cakes/ ----------
registerPhotoUploads(app);

// ---------- Seasons & closures: server/features/orders/ ----------
registerSeasons(app);

// ---------- Order rules: server/features/orders/ ----------
registerOrderRules(app);

// ---------- Discount codes (owner only; the till lists the active ones): server/features/billing/ ----------
registerDiscountCodes(app);

// ---------- Cake order form: server/features/cakes/ ----------
registerCakeForm(app);

// ---------- Orders: server/features/orders/ ----------
registerOrders(app);

// ---------- Estimates (R3, R36): server/features/orders/ ----------
registerEstimates(app);

// ---------- Rush hour (R38): server/features/billing/ ----------
registerCollect(app);

// ---------- Due bills: server/features/payments/ ----------
registerDueBills(app);

// ---------- After-print audit, settlement, offers, wallet, gift cards, platforms: server/features/billing/ ----------
registerSettlement(app);

// ---------- Sales returns, waive off, payment changes, feedback: server/features/payments/ ----------
registerReturns(app);

// ---------- Expenses (paid from the till or elsewhere) ----------
const expenseCategories = () => String(getSettings().expense_categories || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
// Names only, for "served by" on a bill.
app.get('/api/staff-names', h(() => db.prepare('SELECT name FROM users WHERE active = 1 ORDER BY name').all().map(u => u.name)));
app.get('/api/expenses', h(req => {
  const from = isDate(req.query.from) ? req.query.from : today(), to = isDate(req.query.to) ? req.query.to : from;
  return { categories: expenseCategories(), rows: db.prepare('SELECT * FROM expenses WHERE outlet_id = ? AND COALESCE(business_date, date(created_at)) BETWEEN ? AND ? ORDER BY id DESC').all(requestContext().outletId, from, to) };
}));
app.post('/api/expenses', h(req => {
  const amount = round2(req.body.amount);
  need(amount > 0, 'Enter the amount');
  const category = cleanText(req.body.category, 60);
  need(category, 'Choose what it was for');
  const method = ['cash', 'card', 'upi', 'bank', 'cheque', 'other'].includes(req.body.method) ? req.body.method : 'cash';
  const note = cleanText(req.body.note, 200) || null, paidTo = cleanText(req.body.paid_to, 80) || null;
  const id = tx(() => {
    const mv = method === 'cash' ? drawerMove(requestContext().outletId, 'paid_out', amount, `Expense: ${category}${paidTo ? ` (${paidTo})` : ''}`, req.user.name) : null;
    return Number(db.prepare('INSERT INTO expenses (outlet_id, category, amount, method, paid_to, note, created_by, drawer_movement_id) VALUES (?,?,?,?,?,?,?,?)')
      .run(requestContext().outletId, category, amount, method, paidTo, note, req.user.name, mv).lastInsertRowid);
  });
  return db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
}));
app.delete('/api/expenses/:id', h(req => {
  const e = db.prepare('SELECT * FROM expenses WHERE id = ?').get(req.params.id);
  need(e && !e.void, 'Expense not found');
  need(can(req.user, 'approve'), 'Only a supervisor can remove an expense');
  tx(() => {
    db.prepare('UPDATE expenses SET void = 1 WHERE id = ?').run(e.id);
    if (e.drawer_movement_id) drawerMove(e.outlet_id, 'paid_in', e.amount, `Expense removed: ${e.category}`, req.user.name);
  });
  return { ok: true };
}));

// ---------- KOT board: the live kitchen accepts a ticket, then finishes it (R79, KOT process time) ----------
const kotToWork = req => {
  const k = db.prepare('SELECT * FROM kots WHERE id = ? AND outlet_id = ?').get(req.params.id, requestContext().outletId);
  need(k, 'KOT not found');
  need(!k.voided_at, 'This KOT was cancelled');
  return k;
};
app.get('/api/kots', h(req => {
  const date = businessDateOf(requestContext().outletId);
  // Today's cancel slips show too, so a kitchen working from the screen hears about them. A voided ticket leaves the board.
  return db.prepare(`SELECT * FROM kots WHERE outlet_id = ? AND voided_at IS NULL AND ((kind = 'new' AND (business_date = ? OR done_at IS NULL)) OR (kind = 'cancel' AND business_date = ?)) ${req.query.counter ? 'AND counter_id = ?' : ''}
    ORDER BY done_at IS NOT NULL, id DESC LIMIT 200`).all(...[requestContext().outletId, date, date, ...(req.query.counter ? [Number(req.query.counter)] : [])]).map(kotRow);
}));
app.post('/api/kots/:id/accept', h(req => {
  const k = kotToWork(req);
  need(k.kind === 'new', 'A cancel KOT only needs to be seen');
  db.prepare("UPDATE kots SET accepted_at = datetime('now','localtime'), accepted_by = ? WHERE id = ? AND accepted_at IS NULL").run(req.user.name, k.id);
  return kotRow(db.prepare('SELECT * FROM kots WHERE id = ?').get(k.id));
}));
app.post('/api/kots/:id/done', h(req => {
  const k = kotToWork(req);
  need(k.kind === 'cancel' || k.accepted_at, 'Accept this KOT first');
  // Finished stays finished: nobody can take it back (R79).
  db.prepare("UPDATE kots SET done_at = datetime('now','localtime'), done_by = ? WHERE id = ? AND done_at IS NULL").run(req.user.name, k.id);
  return kotRow(db.prepare('SELECT * FROM kots WHERE id = ?').get(k.id));
}));

// ---------- E-invoice (GST IRN): server/features/billing/ ----------
registerEInvoice(app);

// ---------- Inventory: raw materials, recipes, suppliers, purchases, purchase orders, transfers ----------
// Materials are kept per outlet and valued at their weighted-average purchase price. Selling a made-to-order item uses up its
// recipe at once; a stocked item uses its recipe when it is baked (production), since that's when the materials go in.
const matRow = id => db.prepare('SELECT * FROM materials WHERE id = ?').get(Number(id));
const matQty = (id, outlet) => db.prepare('SELECT qty FROM material_stock WHERE material_id = ? AND outlet_id = ?').get(id, outlet)?.qty || 0;
function moveMaterial(materialId, outlet, qty, kind, { rate = null, refType = null, refId = null, orderId = null, by = null, note = null } = {}) {
  qty = r3(qty);
  if (!qty) return;
  const m = matRow(materialId);
  if (!m) return;
  db.prepare('INSERT INTO material_stock (material_id, outlet_id, qty) VALUES (?, ?, ?) ON CONFLICT(material_id, outlet_id) DO UPDATE SET qty = ROUND(qty + excluded.qty, 3)')
    .run(materialId, outlet, qty);
  db.prepare('INSERT INTO material_moves (material_id, outlet_id, kind, qty, rate, ref_type, ref_id, order_id, note, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(materialId, outlet, kind, qty, r4(rate ?? m.cost), refType, refId, orderId, note, by);
}
// New stock at a price moves the average: (value held + value in) / (qty held + qty in), across all outlets.
function averageIn(materialId, qty, rate) {
  const m = matRow(materialId);
  const held = Math.max(0, db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM material_stock WHERE material_id = ?').get(materialId).q);
  const cost = held + qty > 0 ? r4((held * m.cost + qty * rate) / (held + qty)) : r4(rate);
  db.prepare('UPDATE materials SET cost = ? WHERE id = ?').run(cost, materialId);
}
const recipeOf = where => {
  const r = db.prepare(`SELECT * FROM recipes WHERE ${where}`).get();
  if (!r) return null;
  r.items = db.prepare('SELECT ri.*, m.name, m.unit, m.cost FROM recipe_items ri JOIN materials m ON m.id = ri.material_id WHERE ri.recipe_id = ? ORDER BY m.name').all(r.id);
  r.cost = r4(r.items.reduce((a, i) => a + i.qty * i.cost, 0) / (r.yield_qty || 1));
  return r;
};
const productRecipe = pid => recipeOf(`product_id = ${Number(pid)}`);
const materialRecipe = mid => recipeOf(`material_id = ${Number(mid)}`);
// Use up recipes for sold or baked items. tracked: true for stocked items (at baking), false for made-to-order ones (at sale).
// sign −1 puts the materials back (a cancelled bill). kind 'waste' records them as wasted (R43).
function consumeRecipes(lines, { orderId = null, outlet = requestContext().outletId, by = null, sign = 1, tracked = false, note = null, kind = 'consume' } = {}) {
  for (const c of componentLines(lines)) {
    const p = db.prepare('SELECT name, track_stock FROM products WHERE id = ?').get(c.product_id);
    if (!p || !!p.track_stock !== tracked) continue;
    const r = productRecipe(c.product_id);
    if (!r) continue;
    for (const i of r.items) {
      moveMaterial(i.material_id, outlet, -sign * i.qty * c.qty / (r.yield_qty || 1), kind,
        { orderId, by, refType: orderId ? 'order' : 'production', refId: c.product_id, note: note ? `${note}: ${p.name}` : p.name });
    }
  }
}

const UNITS = ['kg', 'g', 'l', 'ml', 'pcs', 'pack', 'box', 'dozen', 'tray', 'bag', 'carton', 'bottle', 'tin'];
const NO_BRAND = 'No brand';
// R61: the master record of a material. Gives back the clean fields and every problem found, so the Excel upload can list them all.
function materialFields(b) {
  const problems = [], kind = b.kind === 'semi' ? 'semi' : 'raw', active = b.active === false || b.active === 0 ? 0 : 1;
  const brand = cleanText(b.brand, 40), item = cleanText(b.item ?? b.name, 80);
  if (!item) problems.push('Name the item');
  const strict = kind === 'raw' && active;   // an item being retired need not be completed first
  if (strict && !brand) problems.push(`Enter the brand, or "${NO_BRAND}" for a loose item`);
  const unit = String(b.unit || '').trim().toLowerCase(), purchaseUnit = String(b.purchase_unit || '').trim().toLowerCase();
  if (!UNITS.includes(unit) && unit !== b.old_unit) problems.push(`Stock unit must be one of ${UNITS.join(', ')}`);
  if (strict && !UNITS.includes(purchaseUnit) && purchaseUnit !== unit) problems.push(`Purchase unit must be one of ${UNITS.join(', ')}`);
  const factor = b.units_per_purchase === '' || b.units_per_purchase == null ? (purchaseUnit && purchaseUnit === unit ? 1 : NaN) : Number(b.units_per_purchase);
  if (strict && !(factor > 0)) problems.push('Enter how many stock units are in one purchase unit');
  if (strict && purchaseUnit === unit && factor !== 1) problems.push('The two units are the same, so one purchase unit must equal 1 stock unit');
  const category = cleanText(b.category, 60);
  if (strict && !category) problems.push('Enter the category');
  const num = (v, label) => { const n = v === '' || v == null ? NaN : Number(v); if (strict && !(n >= 0)) problems.push(`Enter the ${label}`); return n >= 0 ? n : 0; };
  const min_level = num(b.min_level, 'minimum stock level'), danger_level = kind === 'raw' ? num(b.danger_level, 'danger level') : 0;
  if (strict && danger_level > min_level) problems.push("The danger level can't be higher than the minimum stock level");
  const supplier1_id = Number(b.supplier1_id) || null, supplier2_id = Number(b.supplier2_id) || null;
  if (strict && !supplier1_id && !b.supplier1_new) problems.push('Choose approved supplier 1');
  if (supplier1_id && supplier1_id === supplier2_id) problems.push('Approved supplier 1 and 2 must be different');
  for (const id of [supplier1_id, supplier2_id]) if (id && !db.prepare('SELECT 1 FROM suppliers WHERE id = ? AND active = 1').get(id)) problems.push('That supplier is not in use');
  let gst_rate = null;
  try { gst_rate = gstRateOrNull(b.gst_rate); } catch (e) { problems.push(e.message); }
  const name = brand && brand.toLowerCase() !== NO_BRAND.toLowerCase() ? `${brand} ${item}`.slice(0, 120) : item;
  return { problems, fields: { name, brand: brand || null, item: item || null, unit, purchase_unit: purchaseUnit || null, units_per_purchase: factor > 0 ? factor : 1, category: category || 'General', kind,
    min_level, danger_level, supplier1_id, supplier2_id, gst_rate, hsn: cleanText(b.hsn, 8) || null, active } };
}
function materialBody(b) {
  const { problems, fields } = materialFields(b);
  need(!problems.length, problems[0]);
  return fields;
}
const MATERIAL_COLS = ['name', 'brand', 'item', 'unit', 'purchase_unit', 'units_per_purchase', 'category', 'kind', 'min_level', 'danger_level', 'supplier1_id', 'supplier2_id', 'gst_rate', 'hsn', 'active'];
const saveMaterial = (f, cost) => Number(db.prepare(`INSERT INTO materials (${MATERIAL_COLS.join(', ')}, cost) VALUES (${MATERIAL_COLS.map(() => '?').join(',')},?)`).run(...MATERIAL_COLS.map(k => f[k]), cost).lastInsertRowid);
const updateMaterial = (id, f) => db.prepare(`UPDATE materials SET ${MATERIAL_COLS.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...MATERIAL_COLS.map(k => f[k]), id);
const materialInUse = id => !!db.prepare(`SELECT 1 WHERE EXISTS (SELECT 1 FROM material_moves WHERE material_id = ?1) OR EXISTS (SELECT 1 FROM purchase_items WHERE material_id = ?1)
  OR EXISTS (SELECT 1 FROM po_items WHERE material_id = ?1) OR EXISTS (SELECT 1 FROM recipe_items WHERE material_id = ?1)`).get(id);
const lastRate = id => db.prepare("SELECT pi.rate FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id WHERE pi.material_id = ? AND p.kind = 'purchase' AND p.void = 0 ORDER BY p.id DESC, pi.id DESC LIMIT 1").get(id)?.rate ?? null;
const materialView = outlet => db.prepare(`SELECT m.*, COALESCE((SELECT qty FROM material_stock WHERE material_id = m.id AND outlet_id = ?), 0) AS qty,
    COALESCE((SELECT SUM(qty) FROM material_stock WHERE material_id = m.id), 0) AS qty_all,
    EXISTS (SELECT 1 FROM recipes WHERE material_id = m.id) AS has_recipe, s1.name AS supplier1, s2.name AS supplier2
  FROM materials m LEFT JOIN suppliers s1 ON s1.id = m.supplier1_id LEFT JOIN suppliers s2 ON s2.id = m.supplier2_id
  ORDER BY m.active DESC, m.category, m.name`).all(outlet).map(m => ({ ...m, qty: r3(m.qty), qty_all: r3(m.qty_all), value: round2(m.qty * m.cost), last_rate: lastRate(m.id), locked: materialInUse(m.id),
    details_missing: m.kind === 'raw' && !!m.active && !(m.brand && m.item && m.purchase_unit && m.supplier1_id) }));
app.get('/api/inv/materials', h(() => materialView(requestContext().outletId)));
app.post('/api/inv/materials', h(req => {
  const m = materialBody(req.body || {});
  need(!db.prepare('SELECT 1 FROM materials WHERE lower(name) = lower(?)').get(m.name), `There is already a material called ${m.name}`);
  const cost = Math.max(0, r4(req.body.cost || 0)), opening = Math.max(0, r3(req.body.opening || 0));
  const id = tx(() => {
    const mid = saveMaterial(m, cost);
    if (opening) moveMaterial(mid, requestContext().outletId, opening, 'opening', { rate: cost, by: req.user.name, note: 'Opening stock' });
    return mid;
  });
  return matRow(id);
}));
app.put('/api/inv/materials/:id', h(req => {
  const old = matRow(req.params.id);
  need(old, 'Material not found');
  const m = materialBody({ ...req.body, old_unit: old.unit });   // an item from before the unit list keeps its own unit
  need(!db.prepare('SELECT 1 FROM materials WHERE lower(name) = lower(?) AND id != ?').get(m.name, old.id), `There is already a material called ${m.name}`);
  need(m.unit === old.unit || !materialInUse(old.id), `The stock unit of ${old.name} is locked, because it already has stock entries`);   // R61
  updateMaterial(old.id, m);
  return matRow(old.id);
}));
app.get('/api/inv/materials/template.xlsx', (req, res) => {
  try { sendMaterialBook(res, 'Raw materials format', []); } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
app.get('/api/inv/materials/export.xlsx', (req, res) => {
  try { sendMaterialBook(res, 'Raw materials', materialView(requestContext().outletId).filter(m => m.kind === 'raw')); } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
app.post('/api/inv/materials/import/preview', h(req => materialImport(req.body?.file, false, req.user.name)));
app.post('/api/inv/materials/import/confirm', h(req => materialImport(req.body?.file, true, req.user.name)));
app.get('/api/inv/materials/:id/moves', h(req => db.prepare(`SELECT mm.*, o.name AS outlet FROM material_moves mm LEFT JOIN outlets o ON o.id = mm.outlet_id
  WHERE mm.material_id = ? ORDER BY mm.id DESC LIMIT 300`).all(req.params.id)));

// Recipes: for a product (per unit, or per kg when sold by weight) or a semi-finished material (per batch of yield_qty).
app.get('/api/inv/recipes', h(() => {
  const rows = db.prepare(`SELECT r.id, r.product_id, r.material_id, p.name AS product, p.price, p.gst_rate, m.name AS material FROM recipes r
    LEFT JOIN products p ON p.id = r.product_id LEFT JOIN materials m ON m.id = r.material_id ORDER BY COALESCE(p.name, m.name)`).all();
  return rows.map(r => ({ ...r, ...recipeOf(`id = ${r.id}`) }));
}));
app.put('/api/inv/recipes', h(req => {
  const b = req.body || {};
  const productId = Number(b.product_id) || null, materialId = Number(b.material_id) || null;
  need(!!productId !== !!materialId, 'A recipe is for one product or one semi-finished material');
  if (productId) need(db.prepare('SELECT 1 FROM products WHERE id = ?').get(productId), 'Unknown product');
  if (materialId) need(matRow(materialId)?.kind === 'semi', 'Only semi-finished materials have recipes');
  const items = (Array.isArray(b.items) ? b.items : []).map(i => ({ material_id: Number(i.material_id), qty: r4(i.qty) })).filter(i => i.qty > 0);
  need(items.length, 'Add at least one material');
  for (const i of items) {
    need(matRow(i.material_id), 'Unknown material');
    need(i.material_id !== materialId, "A material can't be made from itself");
  }
  need(new Set(items.map(i => i.material_id)).size === items.length, 'Each material once, please');
  const yieldQty = Math.max(0.001, r3(b.yield_qty || 1));
  return tx(() => {
    const ex = db.prepare(`SELECT id FROM recipes WHERE ${productId ? 'product_id' : 'material_id'} = ?`).get(productId || materialId);
    const id = ex ? ex.id : Number(db.prepare('INSERT INTO recipes (product_id, material_id) VALUES (?, ?)').run(productId, materialId).lastInsertRowid);
    db.prepare('UPDATE recipes SET yield_qty = ?, notes = ? WHERE id = ?').run(productId ? 1 : yieldQty, cleanText(b.notes, 300) || null, id);
    db.prepare('DELETE FROM recipe_items WHERE recipe_id = ?').run(id);
    const ins = db.prepare('INSERT INTO recipe_items (recipe_id, material_id, qty) VALUES (?, ?, ?)');
    for (const i of items) ins.run(id, i.material_id, i.qty);
    return recipeOf(`id = ${id}`);
  });
}));
app.delete('/api/inv/recipes/:id', h(req => { db.prepare('DELETE FROM recipes WHERE id = ?').run(req.params.id); return { ok: true }; }));

// Stock: count (sets the quantity here), waste (out, with a reason) or adjust (in or out).
function stockEntry(e, by) {
  const m = matRow(e.material_id);
  need(m, 'Unknown material');
  const kind = ['count', 'waste', 'adjust'].includes(e.kind) ? e.kind : 'count';
  const qty = r3(e.qty);
  const note = cleanText(e.note, 200) || null;
  if (kind === 'count') {
    need(qty >= 0, 'A count can’t be negative');
    const before = r3(matQty(m.id, requestContext().outletId));
    moveMaterial(m.id, requestContext().outletId, qty - before, 'count', { by, refType: 'count', note: `System ${before} ${m.unit}, counted ${qty}${note ? ` · ${note}` : ''}` });
  } else if (kind === 'waste') {
    need(qty > 0, 'Enter how much was wasted');
    need(note, 'Say why it was wasted');
    moveMaterial(m.id, requestContext().outletId, -qty, 'waste', { by, note });
  } else {
    need(qty !== 0, 'Enter how much to add (or take off, with a minus)');
    need(note, 'Say why the stock is adjusted');
    moveMaterial(m.id, requestContext().outletId, qty, 'adjust', { by, note });
  }
}
app.post('/api/inv/stock', h(req => { tx(() => stockEntry(req.body || {}, req.user.name)); return matRow(req.body.material_id); }));
app.post('/api/inv/stock/bulk', h(req => {
  const list = Array.isArray(req.body?.entries) ? req.body.entries : [];
  need(list.length, 'Nothing to save');
  tx(() => { for (const e of list) stockEntry(e, req.user.name); });
  return { ok: true, count: list.length };
}));
// Make a batch of a semi-finished material (e.g. 5 kg of buttercream): its recipe is used up and the batch is valued at that cost.
app.post('/api/inv/production', h(req => {
  const m = matRow(req.body.material_id);
  need(m?.kind === 'semi', 'Choose a semi-finished material');
  const r = materialRecipe(m.id);
  need(r, `${m.name} has no recipe yet`);
  const qty = r3(req.body.qty);
  need(qty > 0, 'Enter how much was made');
  tx(() => {
    const factor = qty / (r.yield_qty || 1);
    for (const i of r.items) moveMaterial(i.material_id, requestContext().outletId, -i.qty * factor, 'consume', { by: req.user.name, refType: 'production', refId: m.id, note: `Made ${m.name}` });
    averageIn(m.id, qty, r.cost);
    moveMaterial(m.id, requestContext().outletId, qty, 'produce', { rate: r.cost, by: req.user.name, refType: 'production', note: cleanText(req.body.note, 200) || null });
  });
  return matRow(m.id);
}));

// Suppliers and what is owed to them.
function supplierBody(b) {
  const name = cleanText(b.name, 80);
  need(name, 'Name the supplier');
  const gstin = String(b.gstin || '').trim().toUpperCase();
  need(!gstin || /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin), "That GSTIN doesn't look right");
  return [name, cleanText(b.phone, 20) || null, cleanText(b.email, 80) || null, gstin || null, cleanText(b.address, 200) || null, round2(b.opening_balance || 0), b.active === false || b.active === 0 ? 0 : 1];
}
// R63: one supplier, one record. The same name or GST number can't come back as a second supplier.
function supplierUnique(v, id = 0) {
  need(!db.prepare('SELECT 1 FROM suppliers WHERE lower(name) = lower(?) AND id != ?').get(v[0], id), `There is already a supplier called ${v[0]}`);
  if (v[3]) {
    const same = db.prepare('SELECT name FROM suppliers WHERE gstin = ? AND id != ?').get(v[3], id);
    need(!same, `That GST number already belongs to ${same?.name}`);
  }
}
const isApprovedSupplier = s => !!s.confirmed && !s.is_local && !!db.prepare('SELECT 1 FROM materials WHERE active = 1 AND (supplier1_id = ?1 OR supplier2_id = ?1)').get(s.id);
const onApprovedList = (m, supplierId) => !(m.supplier1_id || m.supplier2_id) || m.supplier1_id === supplierId || m.supplier2_id === supplierId;
const poRequired = () => getSettings().po_required !== '0';
const poLimit = () => Math.max(0, Number(getSettings().po_approval_limit) || 0);
const supplierNeedsPo = s => poRequired() && !s.is_daily && isApprovedSupplier(s);
const supplierRow = s => ({ ...s, balance: supplierBalance(s.id), approved: isApprovedSupplier(s), needs_po: supplierNeedsPo(s),
  items: db.prepare('SELECT COUNT(*) AS n FROM materials WHERE active = 1 AND (supplier1_id = ?1 OR supplier2_id = ?1)').get(s.id).n });
const supplierBalance = id => {
  const s = db.prepare('SELECT opening_balance FROM suppliers WHERE id = ?').get(id);
  const bills = db.prepare("SELECT COALESCE(SUM(CASE WHEN kind = 'return' THEN -total ELSE total END), 0) AS v FROM purchases WHERE supplier_id = ? AND void = 0").get(id).v;
  const paid = db.prepare('SELECT COALESCE(SUM(amount), 0) AS v FROM supplier_payments WHERE supplier_id = ?').get(id).v;
  return round2((s?.opening_balance || 0) + bills - paid);
};
app.get('/api/inv/suppliers', h(() => db.prepare('SELECT * FROM suppliers ORDER BY active DESC, name').all().map(supplierRow)));
app.get('/api/inv/suppliers/:id', h(req => {
  const s = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
  need(s, 'Supplier not found');
  return { ...s, balance: supplierBalance(s.id),
    purchases: db.prepare('SELECT * FROM purchases WHERE supplier_id = ? AND void = 0 ORDER BY bill_date DESC, id DESC LIMIT 200').all(s.id),
    payments: db.prepare('SELECT * FROM supplier_payments WHERE supplier_id = ? ORDER BY paid_on DESC, id DESC LIMIT 200').all(s.id) };
}));
app.post('/api/inv/suppliers', h(req => {
  const v = supplierBody(req.body || {});
  supplierUnique(v);
  const id = Number(db.prepare('INSERT INTO suppliers (name, phone, email, gstin, address, opening_balance, active, confirmed) VALUES (?,?,?,?,?,?,?,0)').run(...v).lastInsertRowid);
  return db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
}));
// R63: the owner's own decisions on a supplier.
app.post('/api/inv/suppliers/confirm-all', h(() => ({ confirmed: Number(db.prepare('UPDATE suppliers SET confirmed = 1 WHERE confirmed = 0').run().changes) })));
app.post('/api/inv/suppliers/:id/owner', h(req => {
  const s = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
  need(s, 'Supplier not found');
  const b = req.body || {};
  if (b.confirmed != null) db.prepare('UPDATE suppliers SET confirmed = ? WHERE id = ?').run(b.confirmed ? 1 : 0, s.id);
  if (b.is_daily != null) { need(!s.is_local, 'Local market never needs a PO'); db.prepare('UPDATE suppliers SET is_daily = ? WHERE id = ?').run(b.is_daily ? 1 : 0, s.id); }
  return supplierRow(db.prepare('SELECT * FROM suppliers WHERE id = ?').get(s.id));
}));
app.put('/api/inv/suppliers/:id', h(req => {
  const v = supplierBody(req.body || {});
  need(db.prepare('SELECT 1 FROM suppliers WHERE id = ?').get(req.params.id), 'Supplier not found');
  supplierUnique(v, Number(req.params.id));
  db.prepare('UPDATE suppliers SET name = ?, phone = ?, email = ?, gstin = ?, address = ?, opening_balance = ?, active = ? WHERE id = ?').run(...v, req.params.id);
  return db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
}));

// Purchases (goods received with the supplier's bill) and purchase returns. Receiving against a purchase order fills it.
const purchaseView = id => {
  const p = db.prepare(`SELECT p.*, s.name AS supplier, o.name AS outlet FROM purchases p JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN outlets o ON o.id = p.outlet_id WHERE p.id = ?`).get(id);
  need(p, 'Purchase not found');
  p.items = db.prepare('SELECT pi.*, m.name, m.unit, m.purchase_unit, m.units_per_purchase FROM purchase_items pi JOIN materials m ON m.id = pi.material_id WHERE pi.purchase_id = ? ORDER BY pi.id').all(id);
  p.payments = db.prepare('SELECT * FROM supplier_payments WHERE purchase_id = ? ORDER BY id').all(id);
  p.returned = db.prepare("SELECT COALESCE(SUM(total), 0) AS v FROM purchases WHERE return_of = ? AND void = 0").get(id).v;
  return p;
};
app.get('/api/inv/purchases', h(req => {
  const from = isDate(req.query.from) ? req.query.from : addDaysStr(today(), -30), to = isDate(req.query.to) ? req.query.to : today();
  return db.prepare(`SELECT p.*, s.name AS supplier FROM purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE p.bill_date BETWEEN ? AND ? AND p.void = 0
    ORDER BY p.bill_date DESC, p.id DESC`).all(from, to);
}));
app.get('/api/inv/purchases/:id', h(req => purchaseView(req.params.id)));
// R61: a line can be typed in the purchase unit (5 boxes at 900) or the stock unit. Stock and reports always hold the stock unit.
function enteredUnits(m, i) {
  const pack = i.uom === 'purchase' && m.purchase_unit, f = pack ? (m.units_per_purchase || 1) : 1;
  const entered_qty = r3(i.qty), entered_rate = r4(i.rate);
  return { qty: r3(entered_qty * f), rate: r4(entered_rate / f), amount: round2(entered_qty * entered_rate), entered_qty, entered_rate, entered_unit: pack ? m.purchase_unit : m.unit };
}
const monthLocked = (outlet, date) => !!db.prepare("SELECT 1 FROM stock_audits WHERE outlet_id = ? AND status = 'approved' AND month >= ?").get(outlet, String(date).slice(0, 7));   // R66
function purchaseLines(items) {
  const out = (Array.isArray(items) ? items : []).map(i => {
    const m = matRow(i.material_id);
    need(m, 'Unknown material');
    const u = enteredUnits(m, i), taxRate = Math.max(0, Number(i.tax_rate) || 0);
    need(u.qty > 0, `Enter the quantity of ${m.name}`);
    need(u.rate >= 0, `Enter the price of ${m.name}`);
    const tax = round2(u.amount * taxRate / 100);
    return { m, material_id: m.id, ...u, tax_rate: taxRate, tax };
  });
  need(out.length, 'Add at least one material');
  return out;
}
function supplierPay(b, supplierId, purchaseId, by) {
  const amount = round2(b.amount);
  if (!(amount > 0)) return;
  const method = ['cash', 'petty', 'bank', 'upi', 'card', 'cheque', 'other'].includes(b.method) ? b.method : 'bank';
  db.prepare('INSERT INTO supplier_payments (supplier_id, purchase_id, amount, method, ref, paid_on, outlet_id, created_by) VALUES (?,?,?,?,?,?,?,?)')
    .run(supplierId, purchaseId, amount, method, cleanText(b.ref, 60) || null, isDate(b.paid_on) ? b.paid_on : today(), requestContext().outletId, by);
  if (purchaseId) db.prepare('UPDATE purchases SET paid = ROUND(paid + ?, 2) WHERE id = ?').run(amount, purchaseId);
  const sname = db.prepare('SELECT name FROM suppliers WHERE id = ?').get(supplierId)?.name;
  if (method === 'cash') drawerMove(requestContext().outletId, 'paid_out', amount, `Paid supplier ${sname}`, by);
}
app.post('/api/inv/purchases', h(req => {
  const b = req.body || {};
  const sup = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(b.supplier_id);
  need(sup, 'Choose the supplier');
  const lines = purchaseLines(b.items);
  const billDate = isDate(b.bill_date) ? b.bill_date : today();
  need(billDate <= today(), "The bill date can't be in the future");
  const po = b.po_id ? db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(b.po_id) : null;
  if (b.po_id) {
    need(po && po.supplier_id === sup.id, 'That purchase order is for another supplier');
    need(['approved', 'partial'].includes(po.status), po?.status === 'raised' ? 'The purchase order needs approval first' : `The purchase order is ${po?.status}`);
  }
  need(!monthLocked(requestContext().outletId, billDate), `${billDate.slice(0, 7)} is closed by the month-end audit. Ask the owner to reopen it`);   // R66
  const cartage = Math.max(0, round2(b.cartage || 0));
  const subtotal = round2(lines.reduce((a, l) => a + l.amount, 0)), tax = round2(lines.reduce((a, l) => a + l.tax, 0));
  const total = round2(subtotal + tax + cartage);
  need(!(round2(b.paid?.amount) > total + 0.001), 'Paid is more than the bill');
  // R63, R64: which road this purchase came by, and whether the owner should look at it.
  const urgentReason = cleanText(b.urgent_reason, 200);
  const route = po ? 'po' : sup.is_local ? 'local' : sup.is_daily ? 'daily' : !isApprovedSupplier(sup) ? 'unlisted' : poRequired() ? 'urgent' : 'direct';
  need(route !== 'urgent' || urgentReason, `${sup.name} is an approved supplier, so this needs a purchase order. If the goods are at the door, save it as Urgent, no PO, and say why`);
  need(route !== 'urgent' || !(round2(b.paid?.amount) > 0), "An urgent bill can't be paid until the owner has reviewed it");
  if (round2(b.paid?.amount) > 0 && !can(req.user, 'finance')) need(['cash', 'petty'].includes(b.paid.method), 'A local market bill paid on the spot is paid from counter cash or petty cash');
  let extra = 0;
  if (po) {
    const onPo = poView(po.id).items;
    for (const l of lines) {
      const line = onPo.find(x => x.material_id === l.material_id);
      extra += Math.max(0, l.qty - (line ? Math.max(0, line.qty - line.received_qty) : 0)) * l.rate;
    }
  }
  const extraValue = round2(extra), offList = lines.filter(l => !onApprovedList(l.m, sup.id)).length;
  const reviewReason = route === 'urgent' ? `Urgent, no PO: ${urgentReason}` : extraValue > 0.009 ? 'Items or quantities not on the PO'
    : ['local', 'unlisted', 'direct'].includes(route) && total > poLimit() ? `No PO, above the ${poLimit()} limit` : null;
  const landed = subtotal > 0 ? 1 + cartage / subtotal : 1;
  const id = tx(() => {
    const pid = Number(db.prepare(`INSERT INTO purchases (kind, supplier_id, outlet_id, bill_no, bill_date, po_id, subtotal, tax, cartage, total, due_date, notes, created_by, route, urgent_reason, review_status, review_reason, off_list, extra_value)
      VALUES ('purchase', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(sup.id, requestContext().outletId, cleanText(b.bill_no, 40) || null, billDate, po?.id || null, subtotal, tax, cartage, total,
      isDate(b.due_date) ? b.due_date : null, cleanText(b.notes, 300) || null, req.user.name, route, route === 'urgent' ? urgentReason : null, reviewReason ? 'pending' : null, reviewReason, offList, extraValue).lastInsertRowid);
    const ins = db.prepare('INSERT INTO purchase_items (purchase_id, material_id, qty, rate, tax_rate, tax, amount, prev_rate, entered_qty, entered_unit, entered_rate) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
    for (const l of lines) {
      ins.run(pid, l.material_id, l.qty, l.rate, l.tax_rate, l.tax, l.amount, lastRate(l.material_id), l.entered_qty, l.entered_unit, l.entered_rate);
      averageIn(l.material_id, l.qty, l.rate * landed);
      moveMaterial(l.material_id, requestContext().outletId, l.qty, 'purchase', { rate: l.rate, refType: 'purchase', refId: pid, by: req.user.name, note: sup.name });
      if (po) db.prepare('UPDATE po_items SET received_qty = ROUND(received_qty + ?, 3) WHERE po_id = ? AND material_id = ?').run(l.qty, po.id, l.material_id);
    }
    if (po) {
      const left = db.prepare('SELECT COUNT(*) AS n FROM po_items WHERE po_id = ? AND received_qty < qty - 0.0005').get(po.id).n;
      db.prepare('UPDATE purchase_orders SET status = ? WHERE id = ?').run(left ? 'partial' : 'received', po.id);
    }
    if (b.paid) supplierPay(b.paid, sup.id, pid, req.user.name);
    return pid;
  });
  return purchaseView(id);
}));
// R64: the owner looks at a bill. An urgent bill can be paid from here on.
app.post('/api/inv/purchases/:id/review', h(req => {
  const p = purchaseView(req.params.id);
  need(p.review_status === 'pending', 'This bill is not waiting for review');
  db.prepare("UPDATE purchases SET review_status = 'reviewed', reviewed_by = ?, reviewed_at = datetime('now','localtime'), review_note = ? WHERE id = ?").run(requestContext().approver || req.user.name, cleanText(req.body?.note, 200) || null, p.id);
  return purchaseView(p.id);
}));
// Send goods back: they leave this outlet's stock at the price paid, and the supplier owes us (or we owe less).
app.post('/api/inv/purchases/:id/return', h(req => {
  const p = purchaseView(req.params.id);
  need(p.kind === 'purchase', 'Only a purchase can be returned');
  const want = (Array.isArray(req.body?.items) ? req.body.items : []).map(x => ({ item: p.items.find(i => i.material_id === Number(x.material_id)), qty: r3(x.qty) })).filter(x => x.qty > 0);
  need(want.length, 'Choose what goes back');
  const back = db.prepare(`SELECT pi.material_id, SUM(pi.qty) AS q FROM purchase_items pi JOIN purchases r ON r.id = pi.purchase_id WHERE r.return_of = ? AND r.void = 0 GROUP BY pi.material_id`).all(p.id);
  for (const w of want) {
    need(w.item, 'That material is not on this bill');
    const already = back.find(x => x.material_id === w.item.material_id)?.q || 0;
    need(w.qty <= r3(w.item.qty - already) + 0.0005, `Only ${r3(w.item.qty - already)} ${w.item.unit} of ${w.item.name} can still go back`);
  }
  const reason = cleanText(req.body.notes, 300);
  need(reason, 'Say why the goods go back');
  const lines = want.map(w => { const amount = round2(w.qty * w.item.rate); return { ...w, amount, tax: round2(amount * w.item.tax_rate / 100) }; });
  const subtotal = round2(lines.reduce((a, l) => a + l.amount, 0)), tax = round2(lines.reduce((a, l) => a + l.tax, 0));
  const id = tx(() => {
    const rid = Number(db.prepare(`INSERT INTO purchases (kind, supplier_id, outlet_id, bill_no, bill_date, return_of, subtotal, tax, total, notes, created_by)
      VALUES ('return', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(p.supplier_id, p.outlet_id, cleanText(req.body.bill_no, 40) || null, today(), p.id, subtotal, tax, round2(subtotal + tax), reason, req.user.name).lastInsertRowid);
    const ins = db.prepare('INSERT INTO purchase_items (purchase_id, material_id, qty, rate, tax_rate, tax, amount) VALUES (?,?,?,?,?,?,?)');
    for (const l of lines) {
      ins.run(rid, l.item.material_id, l.qty, l.item.rate, l.item.tax_rate, l.tax, l.amount);
      moveMaterial(l.item.material_id, p.outlet_id, -l.qty, 'purchase_return', { rate: l.item.rate, refType: 'purchase', refId: rid, by: req.user.name, note: reason });
    }
    return rid;
  });
  return purchaseView(id);
}));
app.post('/api/inv/supplier-payments', h(req => {
  const b = req.body || {};
  const sup = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(b.supplier_id);
  need(sup, 'Choose the supplier');
  need(round2(b.amount) > 0, 'Enter the amount');
  if (b.purchase_id) {
    const p = db.prepare('SELECT * FROM purchases WHERE id = ? AND supplier_id = ?').get(b.purchase_id, sup.id);
    need(p && p.kind === 'purchase', 'That bill is not from this supplier');
    need(round2(b.amount) <= round2(p.total - p.paid) + 0.001, `Only ₹${round2(p.total - p.paid)} is left on that bill`);
    need(!(p.route === 'urgent' && p.review_status === 'pending'), 'This urgent bill is waiting for the owner to review it');   // R64
  } else {
    const held = db.prepare("SELECT COALESCE(SUM(total - paid), 0) AS v FROM purchases WHERE supplier_id = ? AND void = 0 AND route = 'urgent' AND review_status = 'pending'").get(sup.id).v;
    need(!held || round2(b.amount) <= round2(supplierBalance(sup.id) - held) + 0.001, `₹${round2(held)} of this supplier's balance is waiting for the owner's review`);
  }
  tx(() => supplierPay(b, sup.id, Number(b.purchase_id) || null, req.user.name));
  return { balance: supplierBalance(sup.id) };
}));

// Purchase orders: raised, approved by someone with the right, then received (in one or more deliveries).
const poView = id => {
  const po = db.prepare('SELECT po.*, s.name AS supplier, o.name AS outlet FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id LEFT JOIN outlets o ON o.id = po.outlet_id WHERE po.id = ?').get(id);
  need(po, 'Purchase order not found');
  po.items = db.prepare('SELECT pi.*, m.name, m.unit, m.purchase_unit, m.units_per_purchase FROM po_items pi JOIN materials m ON m.id = pi.material_id WHERE pi.po_id = ? ORDER BY m.name').all(id);
  po.subtotal = round2(po.items.reduce((a, i) => a + i.qty * i.rate, 0));
  po.tax = round2(po.items.reduce((a, i) => a + i.qty * i.rate * (i.tax_rate || 0) / 100, 0));
  po.value = round2(po.subtotal + po.tax + (po.cartage || 0));
  return po;
};
app.get('/api/inv/pos', h(req => db.prepare(`SELECT id FROM purchase_orders ${req.query.open === '1' ? "WHERE status IN ('raised','approved','partial')" : ''} ORDER BY id DESC LIMIT 200`).all().map(r => poView(r.id))));
app.get('/api/inv/pos/:id', h(req => poView(req.params.id)));
app.post('/api/inv/pos', h(req => {
  const b = req.body || {};
  const sup = db.prepare('SELECT * FROM suppliers WHERE id = ? AND active = 1').get(b.supplier_id);
  need(sup, 'Choose the supplier');
  const items = (Array.isArray(b.items) ? b.items : []).map(i => {
    const m = matRow(i.material_id);
    if (!m) return { m };
    const f = i.uom === 'purchase' && m.purchase_unit ? (m.units_per_purchase || 1) : 1, typed = Math.max(0, r4(i.rate || 0));
    return { m, ...enteredUnits(m, { ...i, rate: typed || m.cost * f }), tax_rate: i.tax_rate === '' || i.tax_rate == null ? (m.gst_rate ?? 0) : Math.max(0, Number(i.tax_rate) || 0) };
  }).filter(i => !i.m || i.qty > 0);
  need(items.length, 'Add at least one material');
  need(items.every(i => i.m), 'Unknown material');
  const cartage = Math.max(0, round2(b.cartage || 0));
  const own = round2(items.reduce((a, i) => a + i.qty * i.rate * (1 + i.tax_rate / 100), 0) + cartage);
  const earlier = db.prepare("SELECT id FROM purchase_orders WHERE supplier_id = ? AND outlet_id = ? AND date(created_at) = ? AND status != 'cancelled'").all(sup.id, requestContext().outletId, today()).reduce((a, r) => a + poView(r.id).value, 0);
  // R62: why this order needs the owner. The limit looks at the supplier's whole day, so splitting an order changes nothing.
  const reasons = [];
  if (!sup.confirmed) reasons.push('New supplier');
  const off = items.filter(i => !onApprovedList(i.m, sup.id));
  if (off.length) reasons.push(`Not an approved supplier for ${off.map(i => i.m.name).join(', ')}`);
  if (round2(earlier + own) > poLimit()) reasons.push(`Above the ${poLimit()} limit${earlier > 0.009 ? ` (${round2(earlier + own)} for this supplier today)` : ''}`);
  const id = tx(() => {
    const pid = Number(db.prepare(`INSERT INTO purchase_orders (supplier_id, outlet_id, status, expected_on, notes, raised_by, cartage, approval_reason, approved_by, approved_at)
      VALUES (?,?,?,?,?,?,?,?,?,${reasons.length ? 'NULL' : "datetime('now','localtime')"})`)
      .run(sup.id, requestContext().outletId, reasons.length ? 'raised' : 'approved', isDate(b.expected_on) ? b.expected_on : null, cleanText(b.notes, 300) || null, req.user.name, cartage, reasons.join(' · ') || null, reasons.length ? null : 'Within limit').lastInsertRowid);
    const ins = db.prepare('INSERT INTO po_items (po_id, material_id, qty, rate, tax_rate, entered_qty, entered_unit, entered_rate) VALUES (?,?,?,?,?,?,?,?)');
    for (const i of items) ins.run(pid, i.m.id, i.qty, i.rate, i.tax_rate, i.entered_qty, i.entered_unit, i.entered_rate);
    return pid;
  });
  return poView(id);
}));
app.post('/api/inv/pos/:id/approve', h(req => {
  const po = poView(req.params.id);
  need(po.status === 'raised', `This purchase order is ${po.status}`);
  db.prepare("UPDATE purchase_orders SET status = 'approved', approved_by = ?, approved_at = datetime('now','localtime') WHERE id = ?").run(requestContext().approver || req.user.name, po.id);
  return poView(po.id);
}));
app.post('/api/inv/pos/:id/reject', h(req => {
  const po = poView(req.params.id);
  need(po.status === 'raised', `This purchase order is ${po.status}`);
  const reason = cleanText(req.body?.reason, 200);
  need(reason, 'Say why it is rejected');
  db.prepare("UPDATE purchase_orders SET status = 'cancelled', notes = TRIM(COALESCE(notes || ' · ', '') || ?) WHERE id = ?").run(`Rejected by ${requestContext().approver || req.user.name}: ${reason}`, po.id);
  return poView(po.id);
}));
app.post('/api/inv/pos/:id/cancel', h(req => {
  const po = poView(req.params.id);
  need(['raised', 'approved', 'partial'].includes(po.status), `This purchase order is ${po.status}`);
  db.prepare("UPDATE purchase_orders SET status = 'cancelled', notes = TRIM(COALESCE(notes || ' · ', '') || ?) WHERE id = ?").run(`Cancelled by ${req.user.name}`, po.id);
  return poView(po.id);
}));

// A part-delivered order that won't be completed is closed, so it stops counting as open.
app.post('/api/inv/pos/:id/close', h(req => {
  const po = poView(req.params.id);
  need(['approved', 'partial'].includes(po.status), `This purchase order is ${po.status}`);
  db.prepare("UPDATE purchase_orders SET status = 'closed', notes = TRIM(COALESCE(notes || ' · ', '') || ?) WHERE id = ?").run(`Closed by ${req.user.name}`, po.id);
  return poView(po.id);
}));

// R66: the month-end audit. System quantities stay out of what counters can read until the counts lock.
const lastDayOfMonth = month => { const [y, m] = month.split('-').map(Number); return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`; };
function auditView(id) {
  const a = db.prepare('SELECT a.*, o.name AS outlet FROM stock_audits a LEFT JOIN outlets o ON o.id = a.outlet_id WHERE a.id = ?').get(id);
  need(a, 'Audit not found');
  a.items = db.prepare(`SELECT ai.*, m.name, m.unit, m.category, m.purchase_unit, m.units_per_purchase FROM stock_audit_items ai JOIN materials m ON m.id = ai.material_id
    WHERE ai.audit_id = ? ORDER BY m.category, m.name`).all(id);
  if (a.status === 'counting') for (const i of a.items) delete i.system_qty;
  a.reason_above = Number(getSettings().audit_reason_above) || 0;
  a.gain_value = round2(a.items.reduce((s, i) => s + Math.max(0, i.diff_value || 0), 0));
  a.loss_value = round2(a.items.reduce((s, i) => s + Math.min(0, i.diff_value || 0), 0));
  return a;
}
const auditMonthsOpen = outlet => {
  const t = today(), thisMonth = t.slice(0, 7), prev = addDaysStr(`${thisMonth}-01`, -1).slice(0, 7);
  const taken = new Set(db.prepare('SELECT month FROM stock_audits WHERE outlet_id = ?').all(outlet).map(r => r.month));
  return [prev, ...(t === lastDayOfMonth(thisMonth) ? [thisMonth] : [])].filter(m => !taken.has(m));
};
app.get('/api/inv/audits', h(req => {
  const outlet = requestContext().outletId, everywhere = can(req.user, 'po_approve');   // the owner approves audits from every location
  return { months_open: auditMonthsOpen(outlet), audits: db.prepare(`SELECT a.id, a.month, a.status, o.name AS outlet, a.started_by, a.started_at, a.approved_by, a.approved_at, a.owner_note,
      COUNT(ai.material_id) AS items, COALESCE(SUM(MAX(ai.diff_value, 0)), 0) AS gain_value, COALESCE(SUM(MIN(ai.diff_value, 0)), 0) AS loss_value
    FROM stock_audits a LEFT JOIN outlets o ON o.id = a.outlet_id LEFT JOIN stock_audit_items ai ON ai.audit_id = a.id WHERE a.outlet_id = ? OR ? GROUP BY a.id ORDER BY a.month DESC, a.id DESC LIMIT 36`).all(outlet, everywhere ? 1 : 0) };
}));
app.get('/api/inv/audits/:id', h(req => auditView(req.params.id)));
app.post('/api/inv/audits', h(req => {
  const outlet = requestContext().outletId, month = String(req.body?.month || '');
  need(/^\d{4}-\d{2}$/.test(month), 'Choose the month');
  need(!db.prepare('SELECT 1 FROM stock_audits WHERE outlet_id = ? AND month = ?').get(outlet, month), 'That month already has an audit');
  need(today() >= lastDayOfMonth(month), 'The month-end audit opens on the last day of the month');
  if (today() === lastDayOfMonth(month)) {
    const d = currentDay(outlet);
    need(!d || d.date !== today() || d.status === 'closed', 'Finish End of Day first, then start the month-end audit');
  }
  const id = tx(() => {
    const aid = Number(db.prepare('INSERT INTO stock_audits (outlet_id, month, started_by) VALUES (?,?,?)').run(outlet, month, req.user.name).lastInsertRowid);
    db.prepare(`INSERT INTO stock_audit_items (audit_id, material_id, system_qty)
      SELECT ?, m.id, COALESCE((SELECT qty FROM material_stock WHERE material_id = m.id AND outlet_id = ?), 0) FROM materials m WHERE m.active = 1`).run(aid, outlet);
    return aid;
  });
  return auditView(id);
}));
app.put('/api/inv/audits/:id/counts', h(req => {
  const a = auditView(req.params.id);
  need(a.status === 'counting', 'The counts are locked');
  const up = db.prepare('UPDATE stock_audit_items SET counted_qty = ? WHERE audit_id = ? AND material_id = ?');
  tx(() => {
    for (const i of Array.isArray(req.body?.items) ? req.body.items : []) {
      const q = i.counted_qty === '' || i.counted_qty == null ? null : r3(i.counted_qty);
      need(q == null || q >= 0, "A count can't be negative");
      up.run(q, a.id, Number(i.material_id));
    }
  });
  return auditView(a.id);
}));
// Counts lock here, and only now do the differences appear.
app.post('/api/inv/audits/:id/submit', h(req => {
  const a = auditView(req.params.id);
  need(a.status === 'counting', 'The counts are already locked');
  const missing = a.items.filter(i => i.counted_qty == null);
  need(!missing.length, `${missing.length} item${missing.length === 1 ? ' is' : 's are'} not counted yet, starting with ${missing[0]?.name}`);
  tx(() => {
    db.prepare(`UPDATE stock_audit_items SET diff_qty = ROUND(counted_qty - system_qty, 3),
      rate = (SELECT cost FROM materials WHERE id = material_id), diff_value = ROUND((counted_qty - system_qty) * (SELECT cost FROM materials WHERE id = material_id), 2) WHERE audit_id = ?`).run(a.id);
    db.prepare("UPDATE stock_audits SET status = 'reasons', submitted_by = ?, submitted_at = datetime('now','localtime') WHERE id = ?").run(req.user.name, a.id);
  });
  return auditView(a.id);
}));
app.post('/api/inv/audits/:id/send', h(req => {
  const a = auditView(req.params.id);
  need(a.status === 'reasons', 'This audit is not waiting for reasons');
  const given = new Map((Array.isArray(req.body?.items) ? req.body.items : []).map(i => [Number(i.material_id), cleanText(i.reason, 200)]));
  const missing = a.items.filter(i => Math.abs(i.diff_value) > a.reason_above && !given.get(i.material_id));
  need(!missing.length, `Give a reason for the difference on ${missing[0]?.name}`);
  tx(() => {
    const up = db.prepare('UPDATE stock_audit_items SET reason = ? WHERE audit_id = ? AND material_id = ?');
    for (const [mid, reason] of given) up.run(reason || null, a.id, mid);
    db.prepare("UPDATE stock_audits SET status = 'waiting' WHERE id = ?").run(a.id);
  });
  return auditView(a.id);
}));
app.post('/api/inv/audits/:id/approve', h(req => {
  const a = auditView(req.params.id);
  need(a.status === 'waiting', 'This audit is not waiting for approval');
  const by = requestContext().approver || req.user.name;
  tx(() => {
    for (const i of a.items) {
      moveMaterial(i.material_id, a.outlet_id, i.diff_qty, 'count', { by, refType: 'audit', refId: a.id, note: `Month-end audit ${a.month}: system ${i.system_qty} ${i.unit}, counted ${i.counted_qty}${i.reason ? ` · ${i.reason}` : ''}` });
    }
    db.prepare("UPDATE stock_audits SET status = 'approved', approved_by = ?, approved_at = datetime('now','localtime') WHERE id = ?").run(by, a.id);
  });
  return auditView(a.id);
}));
app.post('/api/inv/audits/:id/send-back', h(req => {
  const a = auditView(req.params.id);
  need(['reasons', 'waiting'].includes(a.status), 'This audit can no longer be sent back');
  const reason = cleanText(req.body?.reason, 200);
  need(reason, 'Say why it goes back for a recount');
  tx(() => {
    db.prepare('UPDATE stock_audit_items SET diff_qty = NULL, rate = NULL, diff_value = NULL WHERE audit_id = ?').run(a.id);   // the recount is blind again
    db.prepare("UPDATE stock_audits SET status = 'counting', owner_note = ? WHERE id = ?").run(`Sent back by ${requestContext().approver || req.user.name}: ${reason}`, a.id);
  });
  return auditView(a.id);
}));
// Reopening lets backdated bills in again. The stock correction already made stays.
app.post('/api/inv/audits/:id/reopen', h(req => {
  const a = auditView(req.params.id);
  need(a.status === 'approved', 'Only a closed month can be reopened');
  const reason = cleanText(req.body?.reason, 200);
  need(reason, 'Say why the month is reopened');
  db.prepare("UPDATE stock_audits SET status = 'reopened', owner_note = ? WHERE id = ?").run(`Reopened by ${requestContext().approver || req.user.name}: ${reason}`, a.id);
  return auditView(a.id);
}));
app.post('/api/inv/audits/:id/relock', h(req => {
  const a = auditView(req.params.id);
  need(a.status === 'reopened', 'This month is not reopened');
  db.prepare("UPDATE stock_audits SET status = 'approved', owner_note = TRIM(COALESCE(owner_note || ' · ', '') || ?) WHERE id = ?").run(`Closed again by ${requestContext().approver || req.user.name}`, a.id);
  return auditView(a.id);
}));

// The module's Home screen: what needs someone today.
function noPoFigures(from, to, outlet) {
  const where = `p.kind = 'purchase' AND p.void = 0 AND p.bill_date BETWEEN ? AND ?${outlet ? ` AND p.outlet_id = ${Number(outlet)}` : ''}`;
  const all = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS v FROM purchases p WHERE ${where}`).get(from, to);
  const off = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS v FROM purchases p WHERE ${where} AND p.po_id IS NULL`).get(from, to);
  return { bills: all.n, value: round2(all.v), no_po_bills: off.n, no_po_value: round2(off.v), share: all.v ? round2(off.v / all.v * 100) : 0 };
}
app.get('/api/inv/home', h(() => {
  const outlet = requestContext().outletId, t = today(), monthStart = `${t.slice(0, 7)}-01`;
  const mats = materialView(outlet).filter(m => m.active);
  const danger = mats.filter(m => m.danger_level > 0 && m.qty <= m.danger_level);
  const low = mats.filter(m => m.min_level > 0 && m.qty < m.min_level && !(m.danger_level > 0 && m.qty <= m.danger_level));
  const pending = db.prepare("SELECT id FROM purchase_orders WHERE status = 'raised' ORDER BY id DESC LIMIT 100").all().map(r => poView(r.id));
  const reviews = db.prepare(`SELECT p.id, p.bill_no, p.bill_date, p.total, p.route, p.review_reason, p.created_by, s.name AS supplier FROM purchases p JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.review_status = 'pending' AND p.void = 0 ORDER BY p.id DESC LIMIT 100`).all();
  const rises = db.prepare(`SELECT pi.material_id, m.name, m.unit, pi.rate, pi.prev_rate, p.bill_date, s.name AS supplier FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id JOIN materials m ON m.id = pi.material_id JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.kind = 'purchase' AND p.void = 0 AND p.bill_date >= ? AND pi.prev_rate > 0 AND pi.rate > pi.prev_rate + 0.0001 ORDER BY (pi.rate - pi.prev_rate) / pi.prev_rate DESC LIMIT 50`).all(monthStart)
    .map(r => ({ ...r, pct: round2((r.rate - r.prev_rate) / r.prev_rate * 100) }));
  const dues = db.prepare('SELECT id FROM suppliers').all().reduce((a, s) => a + Math.max(0, supplierBalance(s.id)), 0);
  const staleFrom = addDaysStr(t, -15);
  return {
    stock_value: round2(mats.reduce((a, m) => a + m.value, 0)), items: mats.length, details_missing: mats.filter(m => m.details_missing).length,
    danger: danger.map(m => ({ id: m.id, name: m.name, qty: m.qty, unit: m.unit, level: m.danger_level })), low: low.map(m => ({ id: m.id, name: m.name, qty: m.qty, unit: m.unit, level: m.min_level })),
    pos_waiting: pending, reviews, price_rises: rises, dues: round2(dues),
    new_suppliers: db.prepare('SELECT COUNT(*) AS n FROM suppliers WHERE confirmed = 0').get().n,
    pos_stale: db.prepare("SELECT COUNT(*) AS n FROM purchase_orders WHERE status IN ('approved','partial') AND date(created_at) < ?").get(staleFrom).n,
    no_po: noPoFigures(monthStart, t, outlet), audits_open: auditMonthsOpen(outlet),
    audit_waiting: db.prepare("SELECT a.id, a.month, o.name AS outlet FROM stock_audits a LEFT JOIN outlets o ON o.id = a.outlet_id WHERE a.status = 'waiting'").all(),
    limit: poLimit(), po_required: poRequired(),
  };
}));

// Transfers between outlets: sent at the average price, received (counted) at the other end; any shortfall is the variance.
const transferView = id => {
  const t = db.prepare(`SELECT t.*, a.name AS from_name, b.name AS to_name FROM material_transfers t LEFT JOIN outlets a ON a.id = t.from_outlet LEFT JOIN outlets b ON b.id = t.to_outlet WHERE t.id = ?`).get(id);
  need(t, 'Transfer not found');
  t.items = db.prepare('SELECT ti.*, m.name, m.unit FROM transfer_items ti JOIN materials m ON m.id = ti.material_id WHERE ti.transfer_id = ?').all(id);
  return t;
};
app.get('/api/inv/transfers', h(() => db.prepare('SELECT id FROM material_transfers ORDER BY id DESC LIMIT 200').all().map(r => transferView(r.id))));
const materialIndentView = id => {
  const i = db.prepare('SELECT mi.*, o.name AS outlet FROM material_indents mi LEFT JOIN outlets o ON o.id = mi.outlet_id WHERE mi.id = ?').get(id);
  need(i, 'Indent not found');
  i.items = db.prepare('SELECT ii.*, m.name, m.unit FROM material_indent_items ii JOIN materials m ON m.id = ii.material_id WHERE ii.indent_id = ? ORDER BY m.name').all(id);
  return i;
};
app.get('/api/inv/indents', h(() => db.prepare('SELECT id FROM material_indents ORDER BY id DESC LIMIT 200').all().map(r => materialIndentView(r.id))));
// R53: the production manager asks for what production needs, at the outlet they are working at.
app.post('/api/inv/indents', h(req => {
  const b = req.body || {};
  const items = (Array.isArray(b.items) ? b.items : []).map(i => ({ m: matRow(i.material_id), qty: r3(i.qty) })).filter(i => i.qty > 0);
  need(items.length && items.every(i => i.m), 'Add the materials production needs');
  const id = tx(() => {
    const iid = Number(db.prepare('INSERT INTO material_indents (outlet_id, needed_on, notes, raised_by) VALUES (?,?,?,?)')
      .run(requestContext().outletId, isDate(b.needed_on) ? b.needed_on : null, cleanText(b.notes, 300) || null, req.user.name).lastInsertRowid);
    const ins = db.prepare('INSERT INTO material_indent_items (indent_id, material_id, qty) VALUES (?,?,?)');
    for (const i of items) ins.run(iid, i.m.id, i.qty);
    return iid;
  });
  return materialIndentView(id);
}));
app.post('/api/inv/indents/:id/cancel', h(req => {
  const i = materialIndentView(req.params.id);
  need(i.status === 'open', i.status === 'partial' ? 'Part of this indent has been sent; it can no longer be cancelled' : `This indent is ${i.status}`);
  db.prepare("UPDATE material_indents SET status = 'cancelled' WHERE id = ?").run(i.id);
  return materialIndentView(i.id);
}));
// R54: the purchase manager sends against the indent. When stores and production share one outlet the stock stays
// where it is and the issue is recorded; between outlets it travels like any transfer.
function issueAgainstIndent(indentId, items, by) {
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
  const tid = Number(db.prepare("INSERT INTO material_transfers (from_outlet, to_outlet, notes, sent_by, status, received_by, received_at, indent_id) VALUES (?,?,?,?, 'received', ?, datetime('now','localtime'), ?)")
    .run(here, here, `Issued to production against indent #${ind.id}`, by, by, ind.id).lastInsertRowid);
  let value = 0;
  for (const i of items) {
    db.prepare('INSERT INTO transfer_items (transfer_id, material_id, qty_sent, qty_received, rate) VALUES (?,?,?,?,?)').run(tid, i.m.id, i.qty, i.qty, i.m.cost);
    value += i.qty * i.m.cost;
  }
  db.prepare('UPDATE material_transfers SET value = ? WHERE id = ?').run(round2(value), tid);
  return { issued: tid, ind };
}
app.post('/api/inv/transfers', h(req => {
  const b = req.body || {};
  const items = (Array.isArray(b.items) ? b.items : []).map(i => ({ m: matRow(i.material_id), qty: r3(i.qty) })).filter(i => i.qty > 0);
  need(items.length && items.every(i => i.m), 'Add what goes');
  const against = b.indent_id ? tx(() => issueAgainstIndent(b.indent_id, items, req.user.name)) : null;
  if (against?.issued) return transferView(against.issued);
  const to = against ? against.to : activeOutlet(b.to_outlet);
  need(to && to !== requestContext().outletId, 'Choose the outlet it goes to');
  const id = tx(() => {
    const tid = Number(db.prepare('INSERT INTO material_transfers (from_outlet, to_outlet, notes, sent_by, indent_id) VALUES (?,?,?,?,?)').run(requestContext().outletId, to, cleanText(b.notes, 300) || (against ? `Against indent #${against.ind.id}` : null), req.user.name, against?.ind.id ?? null).lastInsertRowid);
    let value = 0;
    for (const i of items) {
      db.prepare('INSERT INTO transfer_items (transfer_id, material_id, qty_sent, rate) VALUES (?,?,?,?)').run(tid, i.m.id, i.qty, i.m.cost);
      moveMaterial(i.m.id, requestContext().outletId, -i.qty, 'transfer_out', { refType: 'transfer', refId: tid, by: req.user.name, note: `To ${outletById(to)?.name}` });
      value += i.qty * i.m.cost;
    }
    db.prepare('UPDATE material_transfers SET value = ? WHERE id = ?').run(round2(value), tid);
    return tid;
  });
  return transferView(id);
}));
app.post('/api/inv/transfers/:id/receive', h(req => {
  const t = transferView(req.params.id);
  need(t.status === 'sent', `This transfer is ${t.status}`);
  const got = new Map((Array.isArray(req.body?.items) ? req.body.items : []).map(i => [Number(i.material_id), r3(i.qty_received)]));
  tx(() => {
    for (const i of t.items) {
      const q = got.has(i.material_id) ? Math.max(0, got.get(i.material_id)) : i.qty_sent;
      db.prepare('UPDATE transfer_items SET qty_received = ? WHERE transfer_id = ? AND material_id = ?').run(q, t.id, i.material_id);
      moveMaterial(i.material_id, t.to_outlet, q, 'transfer_in', { rate: i.rate, refType: 'transfer', refId: t.id, by: req.user.name, note: `From ${t.from_name}` });
    }
    db.prepare("UPDATE material_transfers SET status = 'received', received_by = ?, received_at = datetime('now','localtime') WHERE id = ?").run(req.user.name, t.id);
  });
  return transferView(t.id);
}));
app.post('/api/inv/transfers/:id/cancel', h(req => {
  const t = transferView(req.params.id);
  need(t.status === 'sent', `This transfer is ${t.status}`);
  tx(() => {
    for (const i of t.items) moveMaterial(i.material_id, t.from_outlet, i.qty_sent, 'transfer_in', { rate: i.rate, refType: 'transfer', refId: t.id, by: req.user.name, note: 'Transfer cancelled' });
    db.prepare("UPDATE material_transfers SET status = 'cancelled', received_by = ?, received_at = datetime('now','localtime') WHERE id = ?").run(req.user.name, t.id);
  });
  return transferView(t.id);
}));

// ---------- Invoice numbers: server/features/orders/ ----------

// ---------- Live kitchen: counters and KOTs ----------
const counterRow = c => ({ ...c, categories: JSON.parse(c.categories || '[]') });
// Category (lower case) → its active counter.
function counterMap() {
  const map = new Map();
  for (const c of db.prepare('SELECT * FROM kitchen_counters WHERE active = 1 ORDER BY sort, id').all().map(counterRow)) {
    for (const cat of c.categories) if (!map.has(cat.trim().toLowerCase())) map.set(cat.trim().toLowerCase(), c);
  }
  return map;
}
const kotRow = k => ({ ...k, items: JSON.parse(k.items) });
const cancelSlips = (p, range) => db.prepare(`SELECT created_at, kot_no, counter_name, table_label, taken_by, items FROM kots WHERE kind = 'cancel' AND business_date BETWEEN ? AND ? ${outletSql(p, 'outlet_id')} ORDER BY id`).all(range.from, range.to)
  .flatMap(k => JSON.parse(k.items || '[]').map(i => ({ at: k.created_at, kot: k.kot_no, counter: k.counter_name, table: k.table_label || '', name: i.name, qty: i.qty, by: k.taken_by || '' })));
const CANCEL_SLIP_COLS = () => [col('at', 'When', 'datetime'), ncol('kot', 'Cancel KOT no.', 'int'), col('counter', 'Counter'), col('table', 'Table'), col('name', 'Item'), col('qty', 'Qty', 'num'), col('by', 'By')];
const businessDateOf = outlet => db.prepare('SELECT date FROM business_days WHERE outlet_id = ? ORDER BY id DESC LIMIT 1').get(outlet)?.date || today();

// One KOT per counter for the kitchen items among `lines`; other items are left out. KOT numbers start at 1
// each business day per outlet. kind 'cancel' tells the counter to stop making those items.
function makeKots({ outlet, lines, orderId = null, tabId = null, round = null, label = null, takenBy = null, kind = 'new' }) {
  const map = counterMap();
  if (!map.size) return [];
  const catOf = db.prepare('SELECT category FROM products WHERE id = ?');
  const groups = new Map();
  for (const l of lines) {
    const c = l.product_id && map.get(String(catOf.get(l.product_id)?.category || '').trim().toLowerCase());
    if (!c) continue;
    if (!groups.has(c.id)) groups.set(c.id, { c, items: [] });
    const d = typeof l.details === 'string' ? JSON.parse(l.details) : l.details;
    groups.get(c.id).items.push({ name: l.name, qty: l.qty, note: l.note || null, details: d || null });
  }
  if (!groups.size) return [];
  const date = businessDateOf(outlet);
  const next = db.prepare('SELECT COALESCE(MAX(kot_no), 0) + 1 AS n FROM kots WHERE outlet_id = ? AND business_date = ?');
  const ins = db.prepare(`INSERT INTO kots (outlet_id, business_date, kot_no, counter_id, counter_name, kind, order_id, tab_id, round, table_label, items, taken_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  return tx(() => [...groups.values()].sort((a, b) => a.c.sort - b.c.sort || a.c.id - b.c.id).map(({ c, items }) => {
    const id = Number(ins.run(outlet, date, next.get(outlet, date).n, c.id, c.name, kind, orderId, tabId, round, label, JSON.stringify(items), takenBy || null).lastInsertRowid);
    if (c.printer && !requestContext().previewing) setImmediate(() => printKot(id, c.printer));
    return kotRow(db.prepare('SELECT * FROM kots WHERE id = ?').get(id));
  }));
}
// R37: a kitchen section's own network printer, spoken to directly (raw ESC/POS, the usual port 9100).
function sendToPrinter(address, text) {
  const [host, port] = address.split(':');
  return new Promise((resolve, reject) => {
    const sock = netConnect({ host, port: Number(port) || 9100 });
    sock.setTimeout(4000, () => sock.destroy(new Error('The printer did not answer')));
    sock.on('error', reject);
    sock.on('connect', () => sock.end(Buffer.from(text, 'latin1'), resolve));
  });
}
const plain = v => String(v ?? '').replace(/[^\x20-\x7e\n]/g, '?');
function kotText(k) {
  const bill = k.order_id && db.prepare('SELECT invoice_no FROM orders WHERE id = ?').get(k.order_id)?.invoice_no;
  const lines = k.items.map(i => `${fmtQtyS(Number(i.qty))} x ${plain(i.name)}${i.note ? `\n   > ${plain(i.note)}` : ''}`).join('\n');
  return `\x1b@\x1d!\x11${k.kind === 'cancel' ? 'CANCEL ' : ''}KOT ${k.kot_no}\n\x1d!\x00${plain(k.counter_name)}\n${k.table_label ? `Table ${plain(k.table_label)}` : 'Counter sale'}${bill ? `\nBill ${plain(bill)}` : ''}\n${k.created_at}\n--------------------\n${lines}\n--------------------\n${k.kind === 'cancel' ? 'CANCELLED: do not make these\n' : ''}\n\n\n\x1dV\x42\x00`;
}
async function printKot(id, printer) {
  const row = db.prepare('SELECT * FROM kots WHERE id = ?').get(id);
  if (!row) return;
  try {
    await sendToPrinter(printer, kotText(kotRow(row)));
    db.prepare('UPDATE kots SET print_error = NULL WHERE id = ?').run(id);
  } catch (e) {
    db.prepare('UPDATE kots SET print_error = ? WHERE id = ?').run(String(e.message).slice(0, 120), id);
  }
}

function counterBody(b, id = null) {
  const name = cleanText(b.name, 60);
  need(name, 'Name the counter');
  // A printer on this shop's own network, so the till never connects anywhere else.
  const printer = String(b.printer || '').trim() || null;
  need(!printer || /^(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|127\.\d+\.\d+\.\d+)(:\d{2,5})?$/.test(printer), "Enter the printer's address on this shop's network, e.g. 192.168.1.50 or 192.168.1.50:9100");
  const categories = [...new Set((Array.isArray(b.categories) ? b.categories : []).map(c => cleanText(c, 60)).filter(Boolean))];
  const active = b.active === false || b.active === 0 ? 0 : 1;
  if (active) {
    const taken = new Map();
    for (const c of db.prepare('SELECT * FROM kitchen_counters WHERE active = 1 AND id != ?').all(id ?? 0).map(counterRow)) for (const cat of c.categories) taken.set(cat.toLowerCase(), c.name);
    const clash = categories.find(c => taken.has(c.toLowerCase()));
    need(!clash, `${clash} is already made at ${taken.get(clash?.toLowerCase())}`);
  }
  return { name, categories: JSON.stringify(categories), active, printer };
}
app.get('/api/held-carts', h(() => db.prepare('SELECT id, label, items, total, held_by, held_at FROM held_carts WHERE outlet_id = ? AND deleted_at IS NULL ORDER BY id').all(requestContext().outletId)));
app.post('/api/held-carts', h(req => {
  const { label, cart, total } = req.body || {}, raw = JSON.stringify(cart ?? null);
  need(cart && Array.isArray(cart.lines) && cart.lines.length, 'Nothing to hold');
  need(raw.length <= 50000, 'This bill is too large to hold');
  const name = String(label || '').trim().slice(0, 60) || 'Walk-in';
  // A returned estimate held again keeps its one place in the list.
  const fromEstimate = (Number(cart.replaces_estimate) && db.prepare('SELECT from_estimate_id FROM held_carts WHERE from_estimate_id = ? AND outlet_id = ? AND deleted_at IS NULL').get(Number(cart.replaces_estimate), requestContext().outletId)?.from_estimate_id) || null;
  return tx(() => {
    if (fromEstimate) db.prepare('DELETE FROM held_carts WHERE from_estimate_id = ?').run(fromEstimate);
    const id = Number(db.prepare('INSERT INTO held_carts (outlet_id, label, cart, items, total, held_by, from_estimate_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(requestContext().outletId, name, raw, cart.lines.length, Number(total) || 0, req.user.name, fromEstimate).lastInsertRowid);
    return { id, label: name };
  });
}));
app.post('/api/held-carts/:id/resume', h(req => {
  const row = db.prepare('SELECT * FROM held_carts WHERE id = ? AND outlet_id = ? AND deleted_at IS NULL').get(req.params.id, requestContext().outletId);
  if (!row) throw new HttpError(404, 'This bill was already resumed or deleted');
  // R36: a returned estimate stays listed until it goes out again or is deleted, so clearing the cart can't lose it.
  if (!row.from_estimate_id) db.prepare('DELETE FROM held_carts WHERE id = ?').run(row.id);
  return { id: row.id, label: row.label, cart: JSON.parse(row.cart) };
}));
// R5: a deleted held bill stays on record with who deleted it and why.
app.delete('/api/held-carts/:id', h(req => {
  const reason = cleanText(req.body?.reason, 200);
  need(reason, 'Say why this held bill is deleted');
  const row = db.prepare('SELECT from_estimate_id FROM held_carts WHERE id = ? AND outlet_id = ? AND deleted_at IS NULL').get(req.params.id, requestContext().outletId);
  return tx(() => {
    if (row?.from_estimate_id) db.prepare("UPDATE estimates SET status = 'voided', decided_by = ?, reason = ?, decided_at = datetime('now','localtime') WHERE id = ?").run(req.user.name, reason, row.from_estimate_id);
    db.prepare("UPDATE held_carts SET deleted_at = datetime('now','localtime'), deleted_by = ?, delete_reason = ? WHERE id = ? AND outlet_id = ? AND deleted_at IS NULL")
      .run(req.user.name, reason, req.params.id, requestContext().outletId);
    return { ok: true };
  });
}));
app.get('/api/kitchen-counters', h(() => db.prepare('SELECT * FROM kitchen_counters ORDER BY sort, id').all().map(counterRow)));
app.post('/api/kitchen-counters', h(req => {
  const c = counterBody(req.body || {});
  const id = Number(db.prepare('INSERT INTO kitchen_counters (name, categories, active, printer, sort) VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM kitchen_counters))')
    .run(c.name, c.categories, c.active, c.printer).lastInsertRowid);
  return counterRow(db.prepare('SELECT * FROM kitchen_counters WHERE id = ?').get(id));
}));
app.put('/api/kitchen-counters/:id', h(req => {
  const id = Number(req.params.id);
  need(db.prepare('SELECT 1 FROM kitchen_counters WHERE id = ?').get(id), 'Counter not found');
  const c = counterBody(req.body || {}, id);
  db.prepare('UPDATE kitchen_counters SET name = ?, categories = ?, active = ?, printer = ? WHERE id = ?').run(c.name, c.categories, c.active, c.printer, id);
  return counterRow(db.prepare('SELECT * FROM kitchen_counters WHERE id = ?').get(id));
}));
app.post('/api/kitchen-counters/:id/test-print', h(async req => {
  const c = db.prepare('SELECT * FROM kitchen_counters WHERE id = ?').get(Number(req.params.id));
  need(c?.printer, 'Save a printer address for this counter first');
  try { await sendToPrinter(c.printer, `\x1b@${plain(c.name)}\nTest print from the till\n\n\n\x1dV\x42\x00`); } catch (e) { need(false, `Could not reach the printer: ${e.message}`); }
  return { ok: true };
}));
app.delete('/api/kitchen-counters/:id', h(req => { db.prepare('DELETE FROM kitchen_counters WHERE id = ?').run(req.params.id); return { ok: true }; }));

// ---------- Dine-in tables ----------
// A table is a tab: rounds of items go to the kitchen as they are ordered (new KOTs for new items only),
// and the bill is made from everything still on it when the guests pay.
function tabView(id) {
  const t = db.prepare('SELECT * FROM tabs WHERE id = ?').get(id);
  if (!t) throw new HttpError(404, 'Table not found');
  t.items = db.prepare('SELECT * FROM tab_items WHERE tab_id = ? ORDER BY id').all(id).map(i => ({ ...i, details: i.details ? JSON.parse(i.details) : null }));
  t.kots = db.prepare('SELECT * FROM kots WHERE tab_id = ? ORDER BY id').all(id).map(kotRow);
  t.subtotal = round2(t.items.filter(i => !i.void).reduce((s, i) => s + i.qty * i.unit_price, 0));
  return t;
}
function openTab(id) {
  const t = tabView(id);
  need(t.status === 'open', t.status === 'billed' ? 'This table has already been billed' : 'This table was cancelled');
  need(t.outlet_id === requestContext().outletId, 'This table is at another outlet');
  return t;
}
// Lines for a table, checked like the till's: products must exist; bundles are re-priced; custom cakes have their own form.
function tabLines(items) {
  const productStmt = db.prepare('SELECT * FROM products WHERE id = ?');
  need(Array.isArray(items) && items.length, 'Add items first');
  return items.map(it => {
    const qty = Number(it.qty);
    need(qty > 0, 'Quantity must be positive');
    let unit = round2(it.unit_price), details = it.details || null;
    need(!details || details.kind === 'bundle' || details.kind === 'choice', 'Take custom cakes on the cake order form');
    let lineName = cleanText(it.name || 'Item', 120);
    if (details?.kind === 'bundle') ({ price: unit, details } = priceBundle(it.product_id, details));
    else if (details?.kind === 'choice') ({ price: unit, details, name: lineName } = priceChoice(it.product_id, details));
    else if (it.product_id) {
      const p = productStmt.get(it.product_id);
      need(p, 'Unknown product');
      need(p.kind !== 'bundle', `Choose what goes in the ${it.name}`);
      need(p.kind !== 'sized', `Choose the variation of ${p.name}`);
      need(!p.wholesale_only, `${p.name} is sold wholesale only`);
    }
    need(unit >= 0, 'Price cannot be negative');
    let menuPrice = null, ncReason = null;
    if (it.nc) {
      ncReason = cleanText(typeof it.nc === 'string' ? it.nc : it.nc_reason, 120);
      need(ncReason, `Say why ${it.name || 'the item'} is free`);
      menuPrice = unit; unit = 0;
    }
    return { product_id: it.product_id || null, name: lineName, qty, unit_price: unit, details, note: cleanText(it.note, 120) || null, menu_price: menuPrice, nc_reason: ncReason };
  });
}
// Persons at the table and who serves it (for the pax, waiter and commission reports).
function tabPeople(b) {
  const pax = b.pax ? Math.max(1, Math.min(999, Math.round(Number(b.pax)) || 1)) : null;
  const servedBy = b.served_by ? cleanText(b.served_by, 80) : null;
  need(!servedBy || db.prepare('SELECT 1 FROM users WHERE name = ? AND active = 1').get(servedBy), `${servedBy} isn't on the staff list`);
  return { pax, servedBy };
}

app.get('/api/tabs', h(() => db.prepare(`SELECT t.*,
    COALESCE((SELECT SUM(qty * unit_price) FROM tab_items WHERE tab_id = t.id AND void = 0), 0) AS subtotal,
    (SELECT COUNT(*) FROM tab_items WHERE tab_id = t.id AND void = 0) AS item_count
  FROM tabs t WHERE t.status = 'open' AND t.outlet_id = ? ORDER BY t.opened_at`).all(requestContext().outletId).map(t => ({ ...t, subtotal: round2(t.subtotal) }))));
app.get('/api/tabs/:id', h(req => tabView(req.params.id)));
app.post('/api/tabs', h(req => {
  const label = cleanText(req.body?.label, 20);
  need(label, 'Enter the table number');
  need(!db.prepare("SELECT 1 FROM tabs WHERE status = 'open' AND outlet_id = ? AND lower(label) = lower(?)").get(requestContext().outletId, label), `Table ${label} is already open`);
  const { pax, servedBy } = tabPeople(req.body);
  const id = Number(db.prepare('INSERT INTO tabs (outlet_id, label, opened_by, pax, served_by) VALUES (?, ?, ?, ?, ?)').run(requestContext().outletId, label, req.body.taken_by || null, pax, servedBy).lastInsertRowid);
  return tabView(id);
}));
app.put('/api/tabs/:id', h(req => {
  const t = openTab(req.params.id);
  const { pax, servedBy } = tabPeople(req.body || {});
  db.prepare('UPDATE tabs SET pax = ?, served_by = ? WHERE id = ?').run(pax, servedBy, t.id);
  return tabView(t.id);
}));
// A round: the new items go on the table, and the kitchen gets KOTs for the ones it makes.
app.post('/api/tabs/:id/items', h(req => {
  const t = openTab(req.params.id);
  const lines = tabLines(req.body?.items);
  return tx(() => {
    const round = (db.prepare('SELECT COALESCE(MAX(round), 0) AS r FROM tab_items WHERE tab_id = ?').get(t.id).r || 0) + 1;
    const ins = db.prepare('INSERT INTO tab_items (tab_id, product_id, name, qty, unit_price, details, note, round, added_by, menu_price, nc_reason) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
    for (const l of lines) ins.run(t.id, l.product_id, l.name, l.qty, l.unit_price, l.details ? JSON.stringify(l.details) : null, l.note, round, req.body.taken_by || null, l.menu_price, l.nc_reason);
    const kots = makeKots({ outlet: t.outlet_id, lines, tabId: t.id, round, label: t.label, takenBy: req.body.taken_by });
    return { tab: tabView(t.id), kots };
  });
}));
// Taking an item off a table after it was sent needs a manager; its counter gets a cancel KOT.
app.post('/api/tabs/:id/items/:item/void', h(req => {
  const t = openTab(req.params.id);
  const it = t.items.find(i => i.id === Number(req.params.item) && !i.void);
  need(it, 'That item is not on this table');
  const reason = cleanText(req.body?.reason, 120);
  need(reason, 'Say why the item is cancelled');
  if (hasRight(req.user, 'bill.cancel_kot')) requestContext().approver = req.user.name;
  else need(managerOk(req.body.override_pin), 'Wrong manager PIN');
  return tx(() => {
    db.prepare('UPDATE tab_items SET void = 1, void_by = ?, void_reason = ? WHERE id = ?').run(requestContext().approver, reason, it.id);
    const kots = makeKots({ outlet: t.outlet_id, lines: [it], tabId: t.id, round: it.round, label: t.label, takenBy: req.body.taken_by, kind: 'cancel' });
    audit(null, 'item_void', { tabId: t.id, kotId: kots[0]?.id || null, item: `${fmtQtyS(it.qty)} × ${it.name}`, old: it.qty, now: 0, reason, by: requestContext().approver });
    return { tab: tabView(t.id), kots };
  });
}));
// Cancel a whole table (opened by mistake, or the guests left). With items on it a manager approves.
app.post('/api/tabs/:id/void', h(req => {
  const t = openTab(req.params.id);
  const live = t.items.filter(i => !i.void);
  const reason = cleanText(req.body?.reason, 120);
  let by = req.body?.taken_by || null;
  if (live.length) {
    need(reason, 'Say why the table is cancelled');
    if (hasRight(req.user, 'bill.cancel_table')) requestContext().approver = req.user.name;
    else need(managerOk(req.body.override_pin), 'Wrong manager PIN');
    by = requestContext().approver;
  }
  return tx(() => {
    db.prepare('UPDATE tab_items SET void = 1, void_by = ?, void_reason = ? WHERE tab_id = ? AND void = 0').run(by, reason || null, t.id);
    db.prepare("UPDATE tabs SET status = 'void', closed_by = ?, closed_at = datetime('now','localtime'), void_reason = ? WHERE id = ?").run(by, reason || null, t.id);
    const kots = live.length ? makeKots({ outlet: t.outlet_id, lines: live, tabId: t.id, label: t.label, takenBy: req.body.taken_by, kind: 'cancel' }) : [];
    if (live.length) audit(null, 'table_void', { tabId: t.id, item: `Table ${t.label}`, old: t.subtotal, now: 0, reason: reason || null, by });
    return { tab: tabView(t.id), kots };
  });
}));
// The bill: a walk-in sale of everything on the table, paid like any other (discount codes, due and complimentary bills too).
// Its KOTs were printed round by round, so none print now.
app.post('/api/tabs/:id/bill', h(req => {
  const t = openTab(req.params.id);
  const items = t.items.filter(i => !i.void).map(({ product_id, name, qty, unit_price, details, note, menu_price, nc_reason }) =>
    (nc_reason ? { product_id, name, qty, unit_price: menu_price, details, note, nc: nc_reason } : { product_id, name, qty, unit_price, details, note }));
  need(items.length, 'Nothing on this table yet');
  return tx(() => {
    const id = createOrder({ ...req.body, type: 'sale', items, outlet_id: t.outlet_id }, { tab: t });
    db.prepare("UPDATE tabs SET status = 'billed', order_id = ?, closed_by = ?, closed_at = datetime('now','localtime') WHERE id = ?").run(id, req.body.taken_by || null, t.id);
    db.prepare('UPDATE kots SET order_id = ? WHERE tab_id = ?').run(id, t.id);
    db.prepare('UPDATE order_audit SET order_id = ? WHERE tab_id = ? AND order_id IS NULL').run(id, t.id);
    return loadOrder(id);
  });
}));

// ---------- Payment requests: server/features/payments/ ----------
registerPaymentRequests(app);

// ---------- WhatsApp (Cloud API) ----------
// Order updates as pre-approved WhatsApp templates. Messages are queued in whatsapp_messages (once per
// order + event + ref) and sent in the background, with retries. See docs/WHATSAPP.md for the templates.
const WA_API = process.env.WHATSAPP_API_BASE || 'https://graph.facebook.com/v21.0';
// R136, R137: calls to WhatsApp, Razorpay, email and the cloud go through one helper, and their work is kept as jobs.
export const outside = createOutside(db);
const WA_TEMPLATES = { confirmed: 'cg_order_confirmed', payment_link: 'cg_payment_link', paid: 'cg_payment_received', ready: 'cg_order_ready', reminder: 'cg_pickup_reminder' };
const waOn = () => { const s = getSettings(); return !!(s.whatsapp_token && s.whatsapp_phone_id); };
const waWanted = ev => waOn() && String(getSettings().wa_events || '').split(',').includes(ev);
function waNumber(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  if (d.length === 10) return `91${d}`;
  if (d.length === 12 && d.startsWith('91')) return d;
  if (d.length === 11 && d.startsWith('0')) return `91${d.slice(1)}`;
  return null;
}
const waMoney = n => `₹${round2(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const waWhen = o => `${o.fulfillment === 'delivery' ? 'Delivery' : 'Pickup'} on ${fmtShort(o.pickup_date)}${o.pickup_window ? `, ${o.pickup_window}` : ''}`;
function trackUrl(o) {
  const base = (getSettings().public_url || '').replace(/\/+$/, '');
  if (!base) return '-';
  let token = o.public_token;
  if (!token) { token = randomBytes(12).toString('base64url'); db.prepare('UPDATE orders SET public_token = ? WHERE id = ?').run(token, o.id); }
  return `${base}/shop#/order/${token}`;
}
// Queues one update for a retail order's customer, if they agreed to WhatsApp and the event is switched on.
function notify(orderId, event, extra = {}) {
  try {
    if (!waWanted(event)) return;
    const o = loadOrder(orderId);
    if (o.type !== 'order' || !o.customer_id) return;
    const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(o.customer_id);
    const to = c?.whatsapp_opt_in && waNumber(c.phone);
    if (!to) return;
    const first = String(c.name || 'there').trim().split(/\s+/)[0];
    const items = o.items.map(i => `${i.qty}× ${i.name}`).join(', ');
    const params = {
      confirmed: [first, `#${o.id}`, items.length > 80 ? `${items.slice(0, 77)}…` : items, waWhen(o), trackUrl(o)],
      payment_link: [first, waMoney(extra.amount), `#${o.id}`, extra.url || '-'],
      paid: [first, waMoney(extra.amount), `#${o.id}`, waMoney(Math.max(0, o.total - o.paid))],
      ready: [first, `#${o.id}`, o.fulfillment === 'delivery' ? 'packed and will be out for delivery soon' : `ready for pickup${o.pickup_window ? ` (${o.pickup_window})` : ''}`],
      reminder: [first, `#${o.id}`, waWhen(o)],
    }[event].map(v => String(v || '-').replace(/\s*\n\s*/g, ' ').slice(0, 300));
    const r = db.prepare('INSERT OR IGNORE INTO whatsapp_messages (order_id, customer_id, event, ref, to_number, template, params) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(o.id, c.id, event, extra.ref || '', to, WA_TEMPLATES[event], JSON.stringify(params));
    if (r.changes) { const id = Number(r.lastInsertRowid); outside.add('whatsapp', id, 'whatsapp'); setImmediate(() => outside.runNow('whatsapp', id).catch(() => {})); }
  } catch (e) { log.error('whatsapp', `could not queue ${event} for order ${orderId}: ${e.message}`); }
}
const waQueued = (orderId, event, ref) => !!db.prepare('SELECT 1 FROM whatsapp_messages WHERE order_id = ? AND event = ? AND ref = ?').get(orderId, event, ref);
async function waPost(to, template) {
  const s = getSettings();
  return outside.call('whatsapp', async signal => {
    const res = await fetch(`${WA_API}/${encodeURIComponent(s.whatsapp_phone_id)}/messages`, { method: 'POST', signal,
      headers: { authorization: `Bearer ${s.whatsapp_token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'template', template }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error?.error_user_msg || data.error?.message || `error ${res.status}`);
    return data.messages?.[0]?.id || null;
  });
}
// R137: one job per message. A failure is tried again after 1, 5 and 30 minutes, then shown on the dashboard.
// While WhatsApp is resting or unreachable the message waits; the bill was saved long before.
outside.handle('whatsapp', async ref => {
  const m = db.prepare('SELECT * FROM whatsapp_messages WHERE id = ?').get(Number(ref));
  if (!m || m.status === 'sent') return;
  if (!waOn()) throw new Error('WhatsApp is not set up');
  try {
    const wamid = await waPost(m.to_number, { name: m.template, language: { code: getSettings().whatsapp_lang || 'en' },
      components: [{ type: 'body', parameters: JSON.parse(m.params).map(text => ({ type: 'text', text })) }] });
    db.prepare("UPDATE whatsapp_messages SET status = 'sent', wamid = ?, error = NULL, attempts = attempts + 1, sent_at = datetime('now','localtime') WHERE id = ?").run(wamid, m.id);
  } catch (e) {
    if (!e.resting) {
      db.prepare("UPDATE whatsapp_messages SET status = 'failed', error = ?, attempts = attempts + 1 WHERE id = ?").run(String(e.message).slice(0, 300), m.id);
      log.error('whatsapp', `message ${m.id} (${m.event}) failed: ${e.message}`);
    }
    throw e;
  }
});
// Messages queued before jobs existed get one, then everything due is tried.
async function waFlush() {
  for (const m of db.prepare("SELECT id FROM whatsapp_messages WHERE status IN ('queued','failed') AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'whatsapp' AND j.ref = CAST(whatsapp_messages.id AS TEXT))").all()) {
    outside.add('whatsapp', m.id, 'whatsapp');
  }
  return outside.runDue();
}
// Reminders for tomorrow's pickups and deliveries, once a day at the set time.
function waReminders() {
  const s = getSettings();
  if (!waWanted('reminder') || s.wa_reminder_last === today() || hhmm() < (s.wa_reminder_time || '18:00')) return;
  db.prepare("INSERT INTO settings (key, value) VALUES ('wa_reminder_last', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(today());
  const tomorrow = addDaysStr(today(), 1);
  for (const o of db.prepare("SELECT id FROM orders WHERE type = 'order' AND status IN ('open','ready') AND pickup_date = ?").all(tomorrow)) notify(o.id, 'reminder', { ref: tomorrow });
}
app.post('/api/settings/whatsapp-test', h(async req => {
  need(waOn(), 'Enter the access token and phone number ID first, and save');
  const to = waNumber(req.body.to);
  need(to, 'Enter a 10-digit mobile number to send the test to');
  // hello_world is the sample template every WhatsApp Business account has.
  const wamid = await waPost(to, { name: 'hello_world', language: { code: 'en_US' } }).catch(e => { throw new HttpError(502, `WhatsApp: ${e.message}`); });
  return { ok: true, wamid };
}));
app.post('/api/orders/:id/whatsapp/:msgId/retry', h(req => {
  const r = db.prepare("UPDATE whatsapp_messages SET status = 'queued', attempts = 0 WHERE id = ? AND order_id = ? AND status = 'failed'").run(req.params.msgId, req.params.id);
  if (r.changes) {
    const job = outside.add('whatsapp', Number(req.params.msgId), 'whatsapp');
    if (job.status === 'failed') outside.retry(job.id);
    setImmediate(() => outside.runNow('whatsapp', Number(req.params.msgId)).catch(() => {}));
  }
  return { ok: true };
}));

// ---------- Razorpay (online payment): server/features/payments/ ----------
registerRazorpay(app);

// ---------- Wholesale: menus, pricing, rules ----------
const termsDays = c => c?.payment_terms_days ?? (Number(getSettings().wholesale_terms_days) || 0);

// What an account pays: the lowest price on any of its menus; a menu item without a price,
// or anything off-menu, is retail minus the account's discount.
function wholesalePricing(customerId) {
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
  need(c, 'Unknown account');
  const rows = db.prepare(`SELECT mi.product_id, mi.price FROM menu_items mi
    JOIN customer_menus cm ON cm.menu_id = mi.menu_id WHERE cm.customer_id = ?`).all(customerId);
  const menu = new Map();
  for (const r of rows) {
    const cur = menu.get(r.product_id);
    if (!cur) menu.set(r.product_id, { price: r.price });
    else if (r.price != null && (cur.price == null || r.price < cur.price)) cur.price = r.price;
  }
  const disc = (Number(c.discount_pct) || 0) / 100;
  const priceOf = p => {
    const m = menu.get(p.id);
    return round2(m && m.price != null ? m.price : p.price * (1 - disc));
  };
  return { customer: c, inMenu: id => menu.has(id), priceOf };
}

function qtyRule(p, qty) {
  const min = p.wholesale_min_qty || 1, inc = p.wholesale_increment || 1;
  if (qty < min) return `${p.name}: at least ${min}`;
  if ((qty - min) % inc) return `${p.name}: ${min}, then in steps of ${inc} (${min}, ${min + inc}, ${min + 2 * inc}…)`;
  return null;
}

// Owed on everything not cancelled (delivered or not) — what the credit limit is checked against.
const accountOwed = customerId => round2(db.prepare(`SELECT COALESCE(SUM(total - paid), 0) AS n FROM orders
  WHERE customer_id = ? AND type = 'wholesale' AND status NOT IN ('cancelled','quote')`).get(customerId).n);
const creditAvailable = customerId => round2(db.prepare('SELECT COALESCE(SUM(remaining), 0) AS n FROM credits WHERE customer_id = ?').get(customerId).n);

// Wholesale orders lock at wholesale_lock_time the day before delivery.
function lockInfo(date) {
  const time = /^\d{2}:\d{2}$/.test(getSettings().wholesale_lock_time || '') ? getSettings().wholesale_lock_time : null;
  if (!time || !isDate(date)) return { locked: false };
  const lockAt = new Date(`${addDaysStr(date, -1)}T${time}:00`);
  return { locked: new Date() >= lockAt, lockAt, label: `${fmtShort(addDaysStr(date, -1))} ${time}` };
}

// Checks shared by new wholesale orders and item edits.
function wholesaleViolations(customer, lines, date, extraTotal) {
  const v = [];
  const prod = db.prepare('SELECT * FROM products WHERE id = ?');
  for (const l of lines) {
    if (!l.product_id) continue;
    const p = prod.get(l.product_id);
    const bad = p && qtyRule(p, l.qty);
    if (bad) v.push(bad);
  }
  const lock = lockInfo(date);
  if (lock.locked) v.push(`Orders for ${fmtShort(date)} locked at ${lock.label}`);
  if (customer.credit_limit != null && extraTotal > 0) {
    const owed = accountOwed(customer.id);
    if (owed + extraTotal > customer.credit_limit + 0.001) v.push(`Over the credit limit of ₹${customer.credit_limit} (owes ₹${owed}, this adds ₹${round2(extraTotal)})`);
  }
  return v;
}

app.get('/api/wholesale-menus', h(() => {
  const menus = db.prepare('SELECT * FROM wholesale_menus ORDER BY sort, name').all();
  const items = db.prepare(`SELECT mi.product_id, mi.price, p.name, p.price AS retail, p.category, p.wholesale_only FROM menu_items mi
    JOIN products p ON p.id = mi.product_id WHERE mi.menu_id = ? ORDER BY p.category, p.name`);
  const custs = db.prepare('SELECT customer_id FROM customer_menus WHERE menu_id = ?');
  return menus.map(m => ({ ...m, items: items.all(m.id), customer_ids: custs.all(m.id).map(r => r.customer_id) }));
}));
app.post('/api/wholesale-menus', h(req => {
  const name = String(req.body.name || '').trim();
  need(name, 'Name is required');
  const r = db.prepare('INSERT INTO wholesale_menus (name, sort) VALUES (?, (SELECT COALESCE(MAX(sort),0)+1 FROM wholesale_menus))').run(name);
  return db.prepare('SELECT * FROM wholesale_menus WHERE id = ?').get(r.lastInsertRowid);
}));
app.put('/api/wholesale-menus/:id', h(req => {
  const id = Number(req.params.id);
  const name = String(req.body.name || '').trim();
  need(name, 'Name is required');
  tx(() => {
    db.prepare('UPDATE wholesale_menus SET name = ? WHERE id = ?').run(name, id);
    if (Array.isArray(req.body.items)) {
      db.prepare('DELETE FROM menu_items WHERE menu_id = ?').run(id);
      const ins = db.prepare('INSERT OR REPLACE INTO menu_items (menu_id, product_id, price) VALUES (?, ?, ?)');
      for (const it of req.body.items) {
        const price = it.price === '' || it.price == null ? null : round2(it.price);
        need(price == null || price >= 0, 'Prices cannot be negative');
        ins.run(id, Number(it.product_id), price);
      }
    }
    if (Array.isArray(req.body.customer_ids)) {
      db.prepare('DELETE FROM customer_menus WHERE menu_id = ?').run(id);
      const ins = db.prepare('INSERT OR IGNORE INTO customer_menus (customer_id, menu_id) VALUES (?, ?)');
      for (const c of req.body.customer_ids) ins.run(Number(c), id);
    }
  });
  return { ok: true };
}));
app.delete('/api/wholesale-menus/:id', h(req => {
  db.prepare('DELETE FROM wholesale_menus WHERE id = ?').run(req.params.id);
  return { ok: true };
}));

// What one account can order, at its price, menu items first.
app.get('/api/wholesale/:cid/catalog', h(req => {
  const ws = wholesalePricing(req.params.cid);
  return db.prepare("SELECT * FROM products WHERE active = 1 AND kind = 'standard' ORDER BY category, name").all()
    .map(p => ({ id: p.id, name: p.name, category: p.category, retail: p.price, price: ws.priceOf(p), in_menu: ws.inMenu(p.id),
      wholesale_only: p.wholesale_only, min: p.wholesale_min_qty || 1, inc: p.wholesale_increment || 1 }))
    .filter(p => p.in_menu || !p.wholesale_only)
    .sort((a, b) => Number(b.in_menu) - Number(a.in_menu) || a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
}));

app.post('/api/customers/:id/addresses', h(req => {
  const label = String(req.body.label || '').trim(), address = String(req.body.address || '').trim();
  need(label && address, 'Name and address are required');
  const r = db.prepare('INSERT INTO customer_addresses (customer_id, label, address, delivery_charge) VALUES (?, ?, ?, ?)')
    .run(req.params.id, label, address, Math.max(0, round2(req.body.delivery_charge)));
  return db.prepare('SELECT * FROM customer_addresses WHERE id = ?').get(r.lastInsertRowid);
}));
app.put('/api/addresses/:id', h(req => {
  const label = String(req.body.label || '').trim(), address = String(req.body.address || '').trim();
  need(label && address, 'Name and address are required');
  db.prepare('UPDATE customer_addresses SET label = ?, address = ?, delivery_charge = ? WHERE id = ?')
    .run(label, address, Math.max(0, round2(req.body.delivery_charge)), req.params.id);
  return db.prepare('SELECT * FROM customer_addresses WHERE id = ?').get(req.params.id);
}));
app.delete('/api/addresses/:id', h(req => {
  db.prepare('DELETE FROM customer_addresses WHERE id = ?').run(req.params.id);
  return { ok: true };
}));
app.put('/api/customers/:id/menus', h(req => {
  const ids = (Array.isArray(req.body.menu_ids) ? req.body.menu_ids : []).map(Number);
  tx(() => {
    db.prepare('DELETE FROM customer_menus WHERE customer_id = ?').run(req.params.id);
    const ins = db.prepare('INSERT OR IGNORE INTO customer_menus (customer_id, menu_id) VALUES (?, ?)');
    for (const m of ids) ins.run(req.params.id, m);
  });
  return { ok: true };
}));

// ---------- Wholesale standing orders ----------
app.get('/api/standing-orders', h(() => db.prepare(`
  SELECT s.*, c.name AS customer_name, p.name AS product_name, a.label AS address_label
  FROM standing_orders s JOIN customers c ON c.id = s.customer_id JOIN products p ON p.id = s.product_id
  LEFT JOIN customer_addresses a ON a.id = s.address_id
  ORDER BY c.name, s.weekday, p.name`).all()));
// Replaces one account's weekly grid for one address (or for "no address" when address_id is empty).
app.put('/api/wholesale/:cid/standing', h(req => {
  const cid = Number(req.params.cid);
  const addressId = Number(req.body.address_id) || null;
  const lines = (Array.isArray(req.body.lines) ? req.body.lines : []).map(l => ({ product_id: Number(l.product_id), weekday: Number(l.weekday), qty: Number(l.qty) }))
    .filter(l => l.qty > 0);
  const prod = db.prepare('SELECT * FROM products WHERE id = ?');
  for (const l of lines) {
    need(l.weekday >= 0 && l.weekday <= 6, 'Invalid weekday');
    const p = prod.get(l.product_id);
    need(p, 'Unknown product');
    const bad = qtyRule(p, l.qty);
    need(!bad, `${WEEKDAY_NAMES[l.weekday].slice(0, 3)} · ${bad}`);
  }
  tx(() => {
    db.prepare('DELETE FROM standing_orders WHERE customer_id = ? AND COALESCE(address_id, 0) = ?').run(cid, addressId || 0);
    const ins = db.prepare('INSERT INTO standing_orders (customer_id, weekday, product_id, qty, address_id) VALUES (?,?,?,?,?)');
    for (const l of lines) ins.run(cid, l.weekday, l.product_id, l.qty, addressId);
  });
  return { ok: true };
}));
app.delete('/api/standing-orders/:id', h(req => {
  db.prepare('DELETE FROM standing_orders WHERE id = ?').run(req.params.id);
  return { ok: true };
}));

// Standing-order lines for a date that haven't become an order yet (per account and address).
function pendingStanding(date) {
  return db.prepare(`
    SELECT s.customer_id, s.address_id, c.name AS customer_name, c.suspended, s.product_id, p.name AS product_name, p.category, s.qty
    FROM standing_orders s JOIN customers c ON c.id = s.customer_id JOIN products p ON p.id = s.product_id
    WHERE s.weekday = ? AND NOT EXISTS (
      SELECT 1 FROM orders o WHERE o.customer_id = s.customer_id AND o.type = 'wholesale'
        AND (COALESCE(o.address_id, 0) = COALESCE(s.address_id, 0) OR o.address_id IS NULL)   -- NULL: generated before addresses existed
        AND o.pickup_date = ? AND o.status != 'cancelled' AND o.notes LIKE 'Standing order%')`).all(weekdayOf(date), date);
}

function generateStanding(date) {
  const groups = new Map();
  for (const l of pendingStanding(date)) {
    if (l.suspended) continue;   // suspended accounts get nothing until reinstated
    const key = `${l.customer_id}|${l.address_id || 0}`;
    if (!groups.has(key)) groups.set(key, { customer_id: l.customer_id, address_id: l.address_id, items: [] });
    groups.get(key).items.push({ product_id: l.product_id, name: l.product_name, qty: l.qty });
  }
  const created = [];
  for (const g of groups.values()) {
    const addressId = g.address_id || db.prepare('SELECT id FROM customer_addresses WHERE customer_id = ? ORDER BY id LIMIT 1').get(g.customer_id)?.id || null;
    created.push(createOrder({ type: 'wholesale', customer_id: g.customer_id, address_id: addressId, pickup_date: date, items: g.items,
      notes: `Standing order for ${date}` }, { internal: true }));
  }
  return created;
}

app.post('/api/wholesale/generate', h(req => {
  const date = req.body.date || today();
  need(isDate(date), 'Invalid date');
  const ids = generateStanding(date);
  return { created: ids.length, ids };
}));

// Standing orders become real orders wholesale_lead_days ahead, so they reach production in time.
function autoGenerate() {
  const s = getSettings();
  if (s.wholesale_auto_generate !== '1' || !modules.on('wholesale')) return;
  const lead = Math.max(0, Math.min(14, Number(s.wholesale_lead_days) || 0));
  for (let i = 0; i <= lead; i++) {
    try { generateStanding(addDaysStr(today(), i)); } catch (err) { log.error('standing-orders', `generation failed: ${err.message}`); }
  }
}

// ---------- Wholesale: invoices, credits, payments, statements ----------
const invoiceState = o => (o.total - o.paid <= 0.009 ? 'paid' : o.due_date && o.due_date < today() ? 'overdue' : 'open');

app.get('/api/wholesale/invoices', h(req => {
  const where = ["o.type = 'wholesale'", "o.status = 'fulfilled'"], args = [];
  if (req.query.customer_id) { where.push('o.customer_id = ?'); args.push(req.query.customer_id); }
  const rows = db.prepare(`SELECT o.id, o.customer_id, o.pickup_date, date(o.fulfilled_at) AS delivered_on, o.due_date, o.total, o.paid, o.delivery_address, c.name AS customer_name
    FROM orders o JOIN customers c ON c.id = o.customer_id WHERE ${where.join(' AND ')} ORDER BY o.fulfilled_at DESC, o.id DESC LIMIT 1000`).all(...args)
    .map(o => ({ ...o, balance: round2(o.total - o.paid), state: invoiceState(o) }));
  const st = req.query.status;
  return st && st !== 'all' ? rows.filter(r => (st === 'unpaid' ? r.state !== 'paid' : r.state === st)) : rows;
}));

app.get('/api/wholesale/accounts', h(() => db.prepare("SELECT * FROM customers WHERE type = 'wholesale' ORDER BY name").all().map(c => {
  const inv = db.prepare(`SELECT total, paid, due_date FROM orders WHERE customer_id = ? AND type = 'wholesale' AND status = 'fulfilled' AND total - paid > 0.009`).all(c.id);
  const upcoming = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total - paid),0) AS owed FROM orders WHERE customer_id = ? AND type = 'wholesale' AND status IN ('open','ready')`).get(c.id);
  return {
    ...c, terms_days: termsDays(c), invoiced_due: round2(inv.reduce((s, o) => s + o.total - o.paid, 0)),
    overdue: round2(inv.filter(o => o.due_date && o.due_date < today()).reduce((s, o) => s + o.total - o.paid, 0)),
    upcoming_orders: upcoming.n, upcoming_owed: round2(upcoming.owed), credit: creditAvailable(c.id), owed: accountOwed(c.id),
  };
})));

app.post('/api/wholesale/:cid/credits', h(req => {
  const cid = Number(req.params.cid);
  const amount = round2(req.body.amount);
  const reason = String(req.body.reason || '').trim();
  need(amount > 0, 'Amount must be positive');
  need(reason, 'Give a reason for the credit');
  return tx(() => {
    if (req.body.order_id) {
      // Against one invoice: reduces what that invoice still owes.
      const o = loadOrder(req.body.order_id);
      need(o.customer_id === cid && o.type === 'wholesale', 'That invoice belongs to another account');
      const bal = round2(o.total - o.paid);
      need(amount <= bal + 0.001, `Invoice #${o.id} only owes ₹${bal} — put the rest on account`);
      const cr = Number(db.prepare('INSERT INTO credits (customer_id, order_id, amount, remaining, reason, created_by) VALUES (?, ?, ?, 0, ?, ?)')
        .run(cid, o.id, amount, reason, req.body.taken_by || null).lastInsertRowid);
      db.prepare("INSERT INTO payments (order_id, amount, method, taken_by, note, credit_id) VALUES (?, ?, 'credit', ?, ?, ?)").run(o.id, amount, req.body.taken_by || null, reason, cr);
      db.prepare('UPDATE orders SET paid = paid + ? WHERE id = ?').run(amount, o.id);
    } else {
      db.prepare('INSERT INTO credits (customer_id, amount, remaining, reason, created_by) VALUES (?, ?, ?, ?, ?)').run(cid, amount, amount, reason, req.body.taken_by || null);
    }
    return { ok: true, credit: creditAvailable(cid) };
  });
}));

// One payment spread over invoices: chosen ones in order, else oldest first. Account credit can go first;
// anything left over is kept as account credit.
app.post('/api/wholesale/:cid/payments', h(req => {
  const cid = Number(req.params.cid);
  const amount = Math.max(0, round2(req.body.amount));
  const method = String(req.body.method || 'bank');
  const taker = req.body.taken_by || null;
  // Oldest delivered invoices first; undelivered orders are only paid when picked explicitly.
  const chosen = Array.isArray(req.body.order_ids) && req.body.order_ids.length ? req.body.order_ids.map(Number) : null;
  let open = db.prepare(`SELECT * FROM orders WHERE customer_id = ? AND type = 'wholesale' AND status NOT IN ('cancelled','quote') AND total - paid > 0.009
    ORDER BY COALESCE(due_date, pickup_date), id`).all(cid);
  if (chosen) {
    open = chosen.map(id => open.find(o => o.id === id)).filter(Boolean);
    need(open.length, 'None of those invoices has anything to pay');
  } else open = open.filter(o => o.status === 'fulfilled');
  need(amount > 0 || req.body.use_credit, 'Enter an amount');
  return tx(() => {
    const applied = [];
    const pay = db.prepare('INSERT INTO payments (order_id, amount, method, taken_by, note, credit_id) VALUES (?, ?, ?, ?, ?, ?)');
    const bump = db.prepare('UPDATE orders SET paid = paid + ? WHERE id = ?');
    const due = o => round2(o.total - o.paid);
    let creditUsed = 0;
    if (req.body.use_credit) {
      for (const cr of db.prepare('SELECT * FROM credits WHERE customer_id = ? AND remaining > 0.009 ORDER BY id').all(cid)) {
        let left = cr.remaining;
        for (const o of open) {
          if (left <= 0.009) break;
          const take = round2(Math.min(left, due(o)));
          if (take <= 0) continue;
          pay.run(o.id, take, 'credit', taker, `Account credit: ${cr.reason}`, cr.id);
          bump.run(take, o.id); o.paid = round2(o.paid + take); left = round2(left - take); creditUsed = round2(creditUsed + take);
          applied.push({ order_id: o.id, amount: take, from: 'credit' });
        }
        db.prepare('UPDATE credits SET remaining = ? WHERE id = ?').run(left, cr.id);
      }
    }
    let left = amount;
    for (const o of open) {
      if (left <= 0.009) break;
      const take = round2(Math.min(left, due(o)));
      if (take <= 0) continue;
      pay.run(o.id, take, method, taker, req.body.note || null, null);
      bump.run(take, o.id); o.paid = round2(o.paid + take); left = round2(left - take);
      applied.push({ order_id: o.id, amount: take, from: method });
    }
    if (left > 0.009) {
      db.prepare('INSERT INTO credits (customer_id, amount, remaining, reason, created_by) VALUES (?, ?, ?, ?, ?)')
        .run(cid, left, left, `Overpayment (${method.toUpperCase()} ₹${amount})`, taker);
    }
    return { applied, credit_used: creditUsed, leftover_credit: left > 0.009 ? left : 0, credit: creditAvailable(cid) };
  });
}));

// Statement: delivered invoices add, payments and credits subtract. Credit applied from the account
// is an allocation, not new money, so only the credit's creation counts.
app.get('/api/wholesale/:cid/statement', h(req => statementData(Number(req.params.cid), req.query.from, req.query.to)));
function statementData(cid, qFrom, qTo) {
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(cid);
  need(c, 'Unknown account');
  const to = isDate(qTo) ? qTo : today();
  const from = isDate(qFrom) ? qFrom : `${to.slice(0, 8)}01`;
  const entries = [
    ...db.prepare(`SELECT date(fulfilled_at) AS date, 'invoice' AS kind, id AS ref, total AS amount FROM orders
      WHERE customer_id = ? AND type = 'wholesale' AND status = 'fulfilled'`).all(cid)
      .map(e => ({ ...e, description: `Invoice #${e.ref}` })),
    ...db.prepare(`SELECT date(p.created_at) AS date, 'payment' AS kind, p.order_id AS ref, -p.amount AS amount, p.method FROM payments p
      JOIN orders o ON o.id = p.order_id WHERE o.customer_id = ? AND o.type = 'wholesale' AND o.status != 'cancelled' AND p.method != 'credit'`).all(cid)
      .map(e => ({ ...e, description: `Payment (${e.method.toUpperCase()}) · #${e.ref}` })),
    ...db.prepare(`SELECT date(created_at) AS date, 'credit' AS kind, order_id AS ref, -amount AS amount, reason FROM credits WHERE customer_id = ?`).all(cid)
      .map(e => ({ ...e, description: `Credit${e.ref ? ` on #${e.ref}` : ''}: ${e.reason}` })),
  ].sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'invoice' ? -1 : 1));
  const opening = round2(entries.filter(e => e.date < from).reduce((s, e) => s + e.amount, 0));
  let running = opening;
  const lines = entries.filter(e => e.date >= from && e.date <= to).map(e => ({ ...e, balance: (running = round2(running + e.amount)) }));
  const unpaid = db.prepare(`SELECT id, pickup_date, date(fulfilled_at) AS delivered_on, due_date, total, paid FROM orders WHERE customer_id = ? AND type = 'wholesale'
    AND status = 'fulfilled' AND total - paid > 0.009 ORDER BY fulfilled_at`).all(cid).map(o => ({ ...o, balance: round2(o.total - o.paid), state: invoiceState(o) }));
  return { customer: c, from, to, opening, lines, closing: running, unpaid, credit: creditAvailable(cid), terms_days: termsDays(c) };
}

// ---------- Production planning ----------
// What an outlet makes: its own orders plus those of the outlets it supplies (a central kitchen).
function productionScope() {
  return [requestContext().outletId, ...db.prepare('SELECT id FROM outlets WHERE supplied_by = ? AND active = 1').all(requestContext().outletId).map(r => r.id)];
}
app.get('/api/production', h(req => {
  const date = isDate(req.query.date) ? req.query.date : today();
  const scope = productionScope();
  const here = requestContext().outletId;
  // R85: a shop's own orders reach the kitchen through its supervisor's indent, so they are not counted again here.
  const lines = db.prepare(`
    SELECT oi.product_id, oi.name, oi.qty, oi.details, o.type
    FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE o.pickup_date = ? AND o.status NOT IN ('cancelled','quote')
      AND ((o.type = 'wholesale' AND o.outlet_id IN (${scope.join(',')})) OR (o.type = 'order' AND o.outlet_id = ?))`).all(date, here);
  const info = new Map(productRows().map(p => [p.id, p]));
  const lookup = id => info.get(id) || productById(id) || { category: 'Other', departments: [] };

  const map = new Map();
  const add = (pid, name, kind, qty) => {
    const sized = lookup(pid).kind === 'sized', key = sized ? `${pid}|${name}` : pid;   // R78: each size on its own row
    if (!map.has(key)) {
      const p = lookup(pid);
      map.set(key, { product_id: pid, name: sized ? name : p.name || name, category: p.category, departments: p.departments, retail: 0, wholesale: 0, standing: 0, indents: 0, by_shop: {} });
    }
    map.get(key)[kind] += qty;
    return map.get(key);
  };
  // Bundles count as their components. Custom cakes are the icing team's (R85).
  for (const l of lines) {
    const kind = l.type === 'wholesale' ? 'wholesale' : 'retail';
    for (const c of componentLines([l])) add(c.product_id, c.name, kind, c.qty);
  }
  const standing = scope.includes(wholesaleOutlet()) ? pendingStanding(date) : [];
  for (const s of standing) add(s.product_id, s.product_name, 'standing', s.qty);
  // What each shop's supervisor has sent for the date. A draft is not sent yet.
  const indented = db.prepare(`SELECT i.outlet_id, ii.product_id, p.name, SUM(ii.qty_requested) AS qty FROM indent_items ii JOIN indents i ON i.id = ii.indent_id
    JOIN products p ON p.id = ii.product_id WHERE i.kitchen_id = ? AND i.date = ? AND i.status IN ('submitted','dispatched','received') GROUP BY i.outlet_id, ii.product_id`).all(here, date);
  for (const r of indented) {
    const row = add(r.product_id, r.name, 'indents', r.qty);
    row.by_shop[r.outlet_id] = (row.by_shop[r.outlet_id] || 0) + r.qty;
  }
  const supplied = db.prepare('SELECT id, name FROM outlets WHERE supplied_by = ? AND active = 1 ORDER BY name').all(here);
  const sent = new Set(indented.map(r => r.outlet_id));

  const items = [...map.values()].map(i => ({ ...i, total: i.retail + i.wholesale + i.standing + i.indents }))
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

  const departments = db.prepare('SELECT * FROM departments ORDER BY sort, name').all();
  return { date, items, departments, standing_pending: standing.length, supplies_shops: supplied.length > 0, shops: supplied.filter(o => sent.has(o.id)), no_indent: supplied.filter(o => !sent.has(o.id)).map(o => o.name) };
}));

// Sponge layers to bake (flavour × size) and fillings to make, from every custom cake due on a date.
// R86: a cake order (flavour and weight) needs one sponge of that flavour and size, eggless kept apart.
app.get('/api/layer-report', h(req => {
  const date = isDate(req.query.date) ? req.query.date : today();
  const rows = db.prepare(`SELECT oi.qty, oi.details FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE oi.details IS NOT NULL AND o.pickup_date = ? AND o.status NOT IN ('cancelled','quote') AND o.outlet_id IN (${productionScope().join(',')})`).all(date);
  const layers = new Map(), fillings = new Map(), frostings = new Map(), sponges = new Map();
  const bump = (map, key, base, n) => { if (!map.has(key)) map.set(key, { ...base, count: 0 }); map.get(key).count += n; };
  let cakes = 0;
  for (const r of rows) {
    const d = JSON.parse(r.details);
    if (d.kind === 'cake' && Array.isArray(d.flavours) && !Array.isArray(d.tiers)) {
      cakes += r.qty;
      for (const f of d.flavours) if (f?.name && f.qty > 0) {
        const size = `${round2(f.qty)} ${f.uom || 'kg'}`;
        bump(sponges, `${f.name}|${size}`, { flavour: f.name, size, kg: f.uom === 'kg' || !f.uom ? round2(f.qty) : 0 }, r.qty);
      }
      continue;
    }
    if (d.version !== 2 || !Array.isArray(d.tiers)) continue;
    cakes += r.qty;
    for (const t of d.tiers) {
      for (const l of t.layers || []) bump(layers, `${l.name}|${t.size}`, { flavor: l.name, size: t.size }, r.qty);
      for (const f of t.fillings || []) bump(fillings, `${f.name}|${t.size}`, { filling: f.name, size: t.size }, r.qty);
      if (t.frosting) bump(frostings, `${t.frosting.name}|${t.size}`, { frosting: t.frosting.name, size: t.size }, r.qty);
    }
  }
  const sort = (a, b) => Object.values(a)[0].localeCompare(Object.values(b)[0]) || a.size.localeCompare(b.size, undefined, { numeric: true });
  return { date, cakes, sponges: [...sponges.values()].sort(sort), layers: [...layers.values()].sort(sort), fillings: [...fillings.values()].sort(sort), frostings: [...frostings.values()].sort(sort) };
}));

// ---------- Public endpoints: rate limiting ----------
// Simple per-IP sliding window; the shop and portal are open to the internet.
function rateLimit(req, bucket, max, windowMs) {
  if (!lockouts.hit(`rate:${bucket}`, req.ip, { max, windowMs })) throw new HttpError(429, 'Too many requests — please wait a little and try again');
}

const phoneDigits = v => String(v || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');

// ---------- Online shop (public) ----------
const shopOn = () => getSettings().online_enabled === '1' && modules.on('online_shop');
const deliveryZones = () => String(getSettings().delivery_charges || '').split('\n').map(l => l.split('|')).filter(([l]) => l?.trim())
  .map(([label, amt]) => ({ label: label.trim(), amount: Math.max(0, Number(amt) || 0) }));
const windowsList = () => String(getSettings().pickup_windows || '').split('\n').map(x => x.trim()).filter(Boolean);

app.get('/api/shop/info', h(() => {
  const s = getSettings();
  const closed = [];
  for (let i = 0; i < 90; i++) { const d = addDaysStr(today(), i); if (closedReason(d)) closed.push(d); }
  return {
    bakery_name: s.bakery_name, phone: s.phone, address: s.address, currency: s.currency, tax_rate: Number(s.tax_rate) || 0, tax_inclusive: s.prices_include_tax === '1',
    open: shopOn(), message: s.online_message, payment: s.online_payment, deposit_pct: Number(s.deposit_required_pct) || 0,
    delivery: s.online_delivery === '1' ? deliveryZones() : [], windows: windowsList(), closed, cutoff: s.next_day_cutoff, upi: !!s.upi_id, whatsapp: waOn(),
    outlets: shopOutlets().map(o => ({ id: o.id, name: o.name, address: o.address, phone: o.phone })),
  };
}));

// Shops customers can collect from (and whose menus the online shop shows).
const shopOutlets = () => db.prepare("SELECT * FROM outlets WHERE active = 1 AND kind = 'shop' AND online_pickup = 1 ORDER BY sort, id").all();
const shopOutlet = id => { const list = shopOutlets(); return list.find(o => o.id === Number(id)) || list[0] || { id: 1 }; };
app.get('/api/shop/catalog', h(req => {
  const seasons = db.prepare('SELECT s.start_date, s.end_date FROM seasons s JOIN product_seasons ps ON ps.season_id = s.id WHERE ps.product_id = ?');
  const products = productRows("WHERE p.active = 1 AND p.kind <> 'sized' AND p.online_enabled = 1 AND p.wholesale_only = 0 AND COALESCE(op.active, 1) = 1", [], { outlet: shopOutlet(req.query.outlet).id, forSale: true })
    .map(p => ({ id: p.id, name: p.name, category: p.category, price: p.price, kind: p.kind, lead_days: p.lead_days, gst_rate: p.gst_rate,
      seasons: seasons.all(p.id), bundle: p.bundle ? { price_mode: p.bundle.price_mode, upcharge: p.bundle.upcharge,
        groups: p.bundle.groups.map(g => ({ id: g.id, name: g.name, min_qty: g.min_qty, max_qty: g.max_qty, max_distinct: g.max_distinct, min_each: g.min_each,
          items: g.items.filter(i => i.active).map(i => ({ product_id: i.product_id, name: i.name, price: i.price })) })) } : undefined }));
  return { products, cake: cakeConfig() };
}));

app.post('/api/shop/check', h(req => {
  rateLimit(req, 'shop-check', 120, 600_000);
  const items = (Array.isArray(req.body.items) ? req.body.items : []).slice(0, 30);
  return orderRules({ type: 'order', pickup_date: req.body.pickup_date, items });
}));

app.post('/api/shop/upload', h(req => {
  rateLimit(req, 'shop-upload', 15, 3_600_000);
  need(shopOn(), 'Online ordering is closed right now');
  const m = /^data:(image\/(jpeg|png|webp));base64,(.+)$/.exec(String(req.body.data_url || ''));
  need(m, 'Upload a JPEG, PNG or WebP photo');
  const buf = Buffer.from(m[3], 'base64');
  tooBig(buf, 'shop_photo', 'A photo');
  const file = `${randomUUID()}.${IMAGE_TYPES[m[1]]}`;
  writeFileSync(join(uploadsDir, file), buf);
  return { url: `/uploads/${file}` };
}));

app.post('/api/shop/order', h(req => {
  rateLimit(req, 'shop-order', 6, 3_600_000);
  const s = getSettings();
  need(shopOn(), 'Online ordering is closed right now');
  const b = req.body || {};
  need(!b.website, 'Order not accepted');   // honeypot field real customers never see
  const pickupOutlet = shopOutlet(b.outlet_id);
  const name = cleanText(b.name, 60), phone = phoneDigits(b.phone), email = cleanText(b.email, 120);
  need(name.length >= 2, 'Please enter your name');
  need(/^\d{10}$/.test(phone), 'Please enter a 10-digit mobile number');
  need(!email || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email), 'That email address looks wrong');
  need(isDate(b.pickup_date), 'Choose a date');
  const windowsOk = windowsList();
  const pickupWindow = b.pickup_window && windowsOk.includes(b.pickup_window) ? b.pickup_window : null;
  need(!windowsOk.length || pickupWindow, 'Choose a time');
  let fulfillment = 'pickup', address = null, charge = 0;
  if (b.fulfillment === 'delivery') {
    need(s.online_delivery === '1', 'Delivery isn’t available online');
    const zone = deliveryZones().find(z => z.label === b.delivery_zone);
    need(zone, 'Choose a delivery area');
    address = cleanText(b.delivery_address, 200);
    need(address.length >= 8, 'Please enter the full delivery address');
    fulfillment = 'delivery'; charge = zone.amount;
  }
  // Only what the shop shows can be bought; prices come from the server, never the browser.
  const raw = Array.isArray(b.items) ? b.items : [];
  need(raw.length && raw.length <= 30, 'Your basket is empty');
  const items = raw.map(it => {
    const qty = Math.round(Number(it.qty));
    need(qty >= 1 && qty <= 200, 'Check the quantities');
    if (it.details?.kind === 'cake') {
      const d = it.details;
      need(Array.isArray(d.tiers) && d.tiers.length >= 1 && d.tiers.length <= 5, 'Check the cake');
      return { product_id: null, name: cleanText(it.name, 80) || 'Custom cake', qty, unit_price: 0, details: {
        kind: 'cake', version: 2, template_id: Number(d.template_id), template: cleanText(d.template, 60), tiers: d.tiers, decorations: Array.isArray(d.decorations) ? d.decorations : [],
        inscription: cleanText(d.inscription, 80), inscription_color: cleanText(d.inscription_color, 30), notes: cleanText(d.notes, 400),
        photos: (Array.isArray(d.photos) ? d.photos : []).filter(u => /^\/uploads\/[\w-]+\.(jpg|png|webp)$/.test(u)).slice(0, 4), design_charge: 0, servings: Number(d.servings) || null,
      } };
    }
    const p = productRows("WHERE p.id = ? AND p.active = 1 AND p.kind <> 'sized' AND p.online_enabled = 1 AND p.wholesale_only = 0 AND COALESCE(op.active, 1) = 1", [Number(it.product_id)], { outlet: pickupOutlet.id, forSale: true })[0];
    need(p, 'Something in your basket is no longer available — please remove it');
    if (p.kind === 'bundle') {
      need(it.details?.kind === 'bundle', `Choose what goes in the ${p.name}`);
      return { product_id: p.id, name: p.name, qty, unit_price: 0, details: { kind: 'bundle', groups: it.details.groups, notes: cleanText(it.details.notes, 200) } };
    }
    return { product_id: p.id, name: p.name, qty, unit_price: p.price };
  });
  const rules = orderRules({ type: 'order', pickup_date: b.pickup_date, items });
  if (rules.violations.length) throw new HttpError(409, rules.violations[0], { code: 'RULES', violations: rules.violations, earliest: rules.earliest });

  return tx(() => {
    let cust = db.prepare("SELECT * FROM customers WHERE type = 'retail' AND replace(replace(replace(COALESCE(phone,''),' ',''),'-',''),'+91','') = ? ORDER BY id LIMIT 1").get(phone);
    if (!cust) {
      const id = Number(db.prepare("INSERT INTO customers (name, phone, email, notes) VALUES (?, ?, ?, 'Signed up through the online shop')").run(name, phone, email || null).lastInsertRowid);
      cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    } else if (email && !cust.email) db.prepare('UPDATE customers SET email = ? WHERE id = ?').run(email, cust.id);
    if (b.whatsapp) db.prepare('UPDATE customers SET whatsapp_opt_in = 1 WHERE id = ?').run(cust.id);
    const mode = s.online_payment;
    const id = createOrder({
      type: 'order', customer_id: cust.id, items, fulfillment, pickup_date: b.pickup_date, pickup_window: pickupWindow, outlet_id: pickupOutlet.id,
      delivery_address: address, delivery_charge: charge, as_quote: mode !== 'none', taken_by: 'Online shop',
      notes: [`🌐 Online order — ${name}, ${phone}`, cleanText(b.notes, 300)].filter(Boolean).join(' · '),
    }, { internal: true, confirmUnpaid: mode === 'none' });
    const token = randomBytes(12).toString('base64url');
    db.prepare("UPDATE orders SET public_token = ?, channel = 'shop' WHERE id = ?").run(token, id);
    const o = loadOrder(id);
    let pay = null;
    if (mode !== 'none') {
      const pct = Number(s.deposit_required_pct) || 0;
      const due = mode === 'full' || !pct ? o.total : Math.max(1, Math.ceil(o.total * pct / 100));
      const prToken = randomBytes(12).toString('base64url');
      const prId = db.prepare("INSERT INTO payment_requests (order_id, token, amount, created_by) VALUES (?, ?, ?, 'Online shop')").run(id, prToken, round2(Math.min(due, o.total))).lastInsertRowid;
      pay = { amount: round2(Math.min(due, o.total)), url: `/pay/${prToken}` };
      notify(id, 'payment_link', { ref: `pr${prId}`, amount: pay.amount, url: `${baseUrl(req)}${pay.url}` });
    }
    return { order: id, token, total: o.total, pay, status: o.status };
  });
}));

const SHOP_STATUS = { quote: 'Awaiting payment', open: 'Confirmed — being made', ready: 'Ready for you', fulfilled: 'Collected', cancelled: 'Cancelled' };
app.get('/api/shop/order/:token', h(req => {
  rateLimit(req, 'shop-track', 120, 600_000);
  const row = db.prepare('SELECT id FROM orders WHERE public_token = ?').get(String(req.params.token));
  if (!row) throw new HttpError(404, 'We couldn’t find that order');
  const o = loadOrder(row.id);
  const pr = o.payment_requests.find(p => p.status === 'pending');
  return {
    id: o.id, status: o.status, status_label: SHOP_STATUS[o.status], fulfillment: o.fulfillment, pickup_date: o.pickup_date, pickup_window: o.pickup_window,
    delivery_address: o.delivery_address, items: o.items.map(i => ({ name: i.name, qty: i.qty, line_total: i.line_total, inscription: i.details?.inscription || null })),
    subtotal: o.subtotal, discount: o.discount, tax: o.tax, tax_inclusive: !!o.tax_inclusive, delivery_charge: o.delivery_charge, total: o.total, paid: o.paid, balance: round2(o.total - o.paid),
    pay: pr ? { amount: pr.amount, url: `/pay/${pr.token}` } : null, created_at: o.created_at,
  };
}));

// ---------- Wholesale portal ----------
const PORTAL_COOKIE = 'cg_portal';
function portalUser(req) {
  const token = readCookie(req, PORTAL_COOKIE);
  if (!token) return null;
  const row = db.prepare(`SELECT pu.*, s.last_seen FROM portal_sessions s JOIN portal_users pu ON pu.id = s.portal_user_id
    JOIN customers c ON c.id = pu.customer_id WHERE s.token = ? AND pu.active = 1`).get(token);
  if (!row) return null;
  if (minutesBetween(row.last_seen, nowLocal()) > 7 * 24 * 60) { db.prepare('DELETE FROM portal_sessions WHERE token = ?').run(token); return null; }
  db.prepare("UPDATE portal_sessions SET last_seen = datetime('now','localtime') WHERE token = ?").run(token);
  return row;
}
const portalAuth = (perm) => (req) => {
  const u = portalUser(req);
  if (!u) throw new HttpError(401, 'Please sign in', { code: 'AUTH' });
  if (perm === 'order') need(u.can_order, 'Your login can’t place orders — ask your account owner');
  if (perm === 'pay') need(u.can_pay, 'Your login can’t see invoices — ask your account owner');
  return u;
};
function portalSession(req, res, userId) {
  const token = randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO portal_sessions (token, portal_user_id) VALUES (?, ?)').run(token, userId);
  db.prepare("UPDATE portal_users SET last_login = datetime('now','localtime') WHERE id = ?").run(userId);
  setCookie(req, res, PORTAL_COOKIE, token, 7 * 24 * 3600);
}
const portalMe = u => {
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(u.customer_id);
  return {
    user: { name: u.name, email: u.email, can_order: !!u.can_order, can_pay: !!u.can_pay },
    account: { name: c.name, suspended: !!c.suspended, terms_days: termsDays(c), credit_limit: c.credit_limit, owed: accountOwed(c.id), credit: creditAvailable(c.id),
      addresses: db.prepare('SELECT id, label, address, delivery_charge FROM customer_addresses WHERE customer_id = ? ORDER BY id').all(c.id) },
    shop: { name: getSettings().bakery_name, phone: getSettings().phone, lock_time: getSettings().wholesale_lock_time, tax_inclusive: getSettings().prices_include_tax === '1' },
  };
};

app.post('/api/portal/invite-info', h(req => {
  rateLimit(req, 'portal-invite', 30, 600_000);
  const u = db.prepare("SELECT pu.*, c.name AS account FROM portal_users pu JOIN customers c ON c.id = pu.customer_id WHERE invite_token = ? AND active = 1 AND invite_expires > datetime('now','localtime')").get(String(req.body.token || ''));
  if (!u) throw new HttpError(404, 'This invite link has expired or was already used. Ask the bakery for a new one.');
  return { name: u.name, email: u.email, account: u.account };
}));
app.post('/api/portal/accept', h((req, res) => {
  rateLimit(req, 'portal-invite', 30, 600_000);
  const u = db.prepare("SELECT * FROM portal_users WHERE invite_token = ? AND active = 1 AND invite_expires > datetime('now','localtime')").get(String(req.body.token || ''));
  if (!u) throw new HttpError(404, 'This invite link has expired or was already used.');
  const pw = String(req.body.password || '');
  need(pw.length >= 8, 'Use at least 8 characters for your password');
  db.prepare('UPDATE portal_users SET password_hash = ?, invite_token = NULL, invite_expires = NULL WHERE id = ?').run(hashPin(pw), u.id);
  portalSession(req, res, u.id);
  return portalMe(u);
}));
app.post('/api/portal/login', h((req, res) => {
  rateLimit(req, 'portal-login', 10, 600_000);
  const u = db.prepare('SELECT * FROM portal_users WHERE email = ? AND active = 1').get(cleanText(req.body.email, 120));
  if (!u || !u.password_hash || !checkPin(String(req.body.password || ''), u.password_hash)) throw new HttpError(401, 'Wrong email or password');
  portalSession(req, res, u.id);
  return portalMe(u);
}));
app.post('/api/portal/logout', h((req, res) => {
  const token = readCookie(req, PORTAL_COOKIE);
  if (token) db.prepare('DELETE FROM portal_sessions WHERE token = ?').run(token);
  setCookie(req, res, PORTAL_COOKIE, '', 0);
  return { ok: true };
}));
app.get('/api/portal/me', h(req => portalMe(portalAuth()(req))));
app.get('/api/portal/catalog', h(req => {
  const u = portalAuth('order')(req);
  const ws = wholesalePricing(u.customer_id);
  return db.prepare("SELECT * FROM products WHERE active = 1 AND kind = 'standard' ORDER BY category, name").all()
    .filter(p => ws.inMenu(p.id))   // the portal only offers the account's menus
    .map(p => ({ id: p.id, name: p.name, category: p.category, price: ws.priceOf(p), min: p.wholesale_min_qty || 1, inc: p.wholesale_increment || 1 }));
}));
const portalOrderView = o => {
  const lock = lockInfo(o.pickup_date);
  return { id: o.id, status: o.status, pickup_date: o.pickup_date, delivery_address: o.delivery_address, total: o.total, paid: o.paid, notes: o.notes,
    items: o.items.map(i => ({ product_id: i.product_id, name: i.name, qty: i.qty, unit_price: i.unit_price, line_total: i.line_total })),
    editable: ['open', 'ready'].includes(o.status) && !lock.locked, locks_at: lock.lockAt ? lock.label : null, standing: /^Standing order/.test(o.notes || '') };
};
app.get('/api/portal/orders', h(req => {
  const u = portalAuth()(req);
  const ids = db.prepare(`SELECT id FROM orders WHERE customer_id = ? AND type = 'wholesale' AND (status IN ('open','ready') OR (status = 'fulfilled' AND fulfilled_at >= datetime('now','localtime','-30 days')))
    ORDER BY pickup_date DESC, id DESC LIMIT 60`).all(u.customer_id);
  return ids.map(r => portalOrderView(loadOrder(r.id)));
}));
// Same rules as staff orders, but nobody can override them from the portal.
function portalRules(u, items, date, extra = 0) {
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(u.customer_id);
  need(!c.suspended, 'Your account is on hold — please contact the bakery');
  const ws = wholesalePricing(c.id);
  const prod = db.prepare('SELECT * FROM products WHERE id = ?');
  const lines = items.map(i => {
    const p = prod.get(Number(i.product_id));
    need(p && p.active && p.kind === 'standard' && ws.inMenu(p.id), 'One of those items isn’t on your menu');
    return { product_id: p.id, qty: Math.round(Number(i.qty)), unit: ws.priceOf(p) };
  }).filter(l => l.qty > 0);
  need(lines.length, 'Add at least one item');
  const v = [...orderRules({ type: 'wholesale', pickup_date: date, items: lines }).violations, ...wholesaleViolations(c, lines, date, extra)];
  if (v.length) throw new HttpError(409, v[0], { code: 'RULES', violations: v });
  return lines;
}
app.post('/api/portal/orders', h(req => {
  rateLimit(req, 'portal-order', 30, 3_600_000);
  const u = portalAuth('order')(req);
  need(isDate(req.body.pickup_date) && req.body.pickup_date > today(), 'Choose a delivery date from tomorrow on');
  const items = Array.isArray(req.body.items) ? req.body.items.slice(0, 60) : [];
  const ws = wholesalePricing(u.customer_id);
  const est = items.reduce((s, i) => { const p = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(i.product_id)); return s + (p ? ws.priceOf(p) * (Number(i.qty) || 0) : 0); }, 0);
  const lines = portalRules(u, items, req.body.pickup_date, est);
  const addressId = Number(req.body.address_id) || null;
  if (addressId) need(db.prepare('SELECT 1 FROM customer_addresses WHERE id = ? AND customer_id = ?').get(addressId, u.customer_id), 'Unknown delivery address');
  const id = createOrder({ type: 'wholesale', customer_id: u.customer_id, address_id: addressId, pickup_date: req.body.pickup_date,
    items: lines.map(l => ({ product_id: l.product_id, qty: l.qty, unit_price: 0 })), taken_by: `Portal: ${u.name}`,
    notes: [`Portal order by ${u.name}`, cleanText(req.body.notes, 300)].filter(Boolean).join(' · ') }, { internal: true });
  db.prepare("UPDATE orders SET channel = 'portal' WHERE id = ?").run(id);
  return portalOrderView(loadOrder(id));
}));
app.put('/api/portal/orders/:id/items', h(req => {
  const u = portalAuth('order')(req);
  const o = loadOrder(Number(req.params.id));
  need(o.customer_id === u.customer_id && o.type === 'wholesale', 'Order not found');
  need(['open', 'ready'].includes(o.status), 'This order can’t be changed any more');
  const items = Array.isArray(req.body.items) ? req.body.items.slice(0, 60) : [];
  const ws = wholesalePricing(u.customer_id);
  const est = items.reduce((s, i) => { const p = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(i.product_id)); return s + (p ? ws.priceOf(p) * (Number(i.qty) || 0) : 0); }, 0);
  const lines = portalRules(u, items, o.pickup_date, Math.max(0, est - o.subtotal));
  const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(u.customer_id);
  const subtotal = round2(lines.reduce((s, l) => s + l.qty * l.unit, 0));
  const prod = db.prepare('SELECT name FROM products WHERE id = ?');
  const taxed = lineTaxes(lines.map(l => ({ product_id: l.product_id, name: prod.get(l.product_id).name, qty: l.qty, unit_price: l.unit, line_total: round2(l.qty * l.unit) })), 0, !!cust.tax_exempt, !!o.tax_inclusive);
  const tax = taxed.tax;
  const { total, round_off: roundOff } = toRupee(round2(subtotal + (o.tax_inclusive ? 0 : tax) + o.delivery_charge));
  need(total >= o.paid - 0.001, 'You’ve already paid more than the new total — contact the bakery');
  tx(() => {
    db.prepare('DELETE FROM order_items WHERE order_id = ?').run(o.id);
    const ins = db.prepare('INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total, tax_rate, tax_amount, hsn) VALUES (?,?,?,?,?,?,?,?,?)');
    for (const l of taxed.lines) ins.run(o.id, l.product_id, l.name, l.qty, l.unit_price, l.line_total, l.tax_rate, l.tax_amount, l.hsn);
    db.prepare('UPDATE orders SET subtotal = ?, discount = 0, tax = ?, total = ?, round_off = ? WHERE id = ?').run(subtotal, tax, total, roundOff, o.id);
  });
  return portalOrderView(loadOrder(o.id));
}));
app.get('/api/portal/invoices', h(req => {
  const u = portalAuth('pay')(req);
  return db.prepare(`SELECT id, pickup_date, date(fulfilled_at) AS delivered_on, due_date, total, paid FROM orders WHERE customer_id = ? AND type = 'wholesale' AND status = 'fulfilled'
    ORDER BY fulfilled_at DESC LIMIT 200`).all(u.customer_id).map(o => ({ ...o, balance: round2(o.total - o.paid), state: invoiceState(o) }));
}));
app.get('/api/portal/invoices/:id', h(req => {
  const u = portalAuth('pay')(req);
  const o = loadOrder(Number(req.params.id));
  need(o.customer_id === u.customer_id && o.type === 'wholesale', 'Invoice not found');
  return { ...portalOrderView(o), subtotal: o.subtotal, tax: o.tax, tax_inclusive: !!o.tax_inclusive, delivery_charge: o.delivery_charge, due_date: o.due_date, delivered_on: o.fulfilled_at?.slice(0, 10),
    payments: o.payments.map(p => ({ amount: p.amount, method: p.method === 'credit' ? 'Credit' : p.method.toUpperCase(), note: p.note, date: p.created_at.slice(0, 10) })) };
}));
app.post('/api/portal/invoices/:id/pay', h(req => {
  const u = portalAuth('pay')(req);
  const o = loadOrder(Number(req.params.id));
  need(o.customer_id === u.customer_id && o.type === 'wholesale', 'Invoice not found');
  const bal = round2(o.total - o.paid);
  need(bal > 0.009, 'This invoice is already paid');
  let pr = o.payment_requests.find(p => p.status === 'pending' && Math.abs(p.amount - bal) < 0.01);
  if (!pr) {
    const token = randomBytes(12).toString('base64url');
    db.prepare('INSERT INTO payment_requests (order_id, token, amount, created_by) VALUES (?, ?, ?, ?)').run(o.id, token, bal, `Portal: ${u.name}`);
    pr = { token, amount: bal };
  }
  return { url: `/pay/${pr.token}`, amount: pr.amount };
}));
app.get('/api/portal/statement', h(req => {
  const u = portalAuth('pay')(req);
  const st = statementData(u.customer_id, req.query.from, req.query.to);
  return { ...st, customer: { name: st.customer.name } };
}));

// Staff side: invite / manage portal contacts for a wholesale account.
const inviteUrl = (req, token) => `${baseUrl(req)}/portal#/invite/${token}`;
app.get('/api/customers/:id/portal-users', h(req => db.prepare(`SELECT id, name, email, can_order, can_pay, active, last_login, created_at,
    password_hash IS NOT NULL AS joined, invite_expires FROM portal_users WHERE customer_id = ? ORDER BY active DESC, name`).all(req.params.id)));
app.post('/api/customers/:id/portal-users', h(req => {
  const name = cleanText(req.body.name, 60), email = cleanText(req.body.email, 120).toLowerCase();
  need(name, 'Name is required');
  need(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email), 'Enter their email address');
  need(db.prepare("SELECT 1 FROM customers WHERE id = ? AND type = 'wholesale'").get(req.params.id), 'Only wholesale accounts get portal access');
  need(!db.prepare('SELECT 1 FROM portal_users WHERE email = ?').get(email), 'That email already has a portal login');
  const token = randomBytes(18).toString('base64url');
  db.prepare("INSERT INTO portal_users (customer_id, name, email, can_order, can_pay, invite_token, invite_expires) VALUES (?, ?, ?, ?, ?, ?, datetime('now','localtime','+7 days'))")
    .run(req.params.id, name, email, req.body.can_order === false ? 0 : 1, req.body.can_pay === false ? 0 : 1, token);
  return { invite_url: inviteUrl(req, token) };
}));
app.put('/api/portal-users/:id', h(req => {
  db.prepare('UPDATE portal_users SET can_order = ?, can_pay = ?, active = ? WHERE id = ?')
    .run(req.body.can_order ? 1 : 0, req.body.can_pay ? 1 : 0, req.body.active === false ? 0 : 1, req.params.id);
  if (req.body.active === false) db.prepare('DELETE FROM portal_sessions WHERE portal_user_id = ?').run(req.params.id);
  return { ok: true };
}));
app.post('/api/portal-users/:id/invite', h(req => {
  // New link (also how a contact resets a forgotten password).
  const token = randomBytes(18).toString('base64url');
  db.prepare("UPDATE portal_users SET invite_token = ?, invite_expires = datetime('now','localtime','+7 days'), active = 1 WHERE id = ?").run(token, req.params.id);
  return { invite_url: inviteUrl(req, token) };
}));

app.get('/shop', (req, res) => res.sendFile(join(root, 'public', 'shop.html')));
app.get('/portal', (req, res) => res.sendFile(join(root, 'public', 'portal.html')));
app.get('/dashboard', (req, res) => res.sendFile(join(root, 'public', 'dashboard.html')));
// R117: head-office sign-in, only on the BakeWise cloud.
app.get('/cloud', (req, res, next) => process.env.SYNC_ROLE === 'hub' ? res.sendFile(join(root, 'public', 'cloud.html')) : next());

// ---------- Reports: server/features/reports/ ----------
// The reports screen and its Excel files: server/features/reports/
registerReports(app, {
  CANCEL_SLIP_COLS, STOCK_KINDS, cancelSlips, noPoFigures, poView,
  recipeOf, supplierBalance, transferView,
});

// ----- Rendering for email and the report inbox (the app has its own richer view) -----

// ----- Excel (.xlsx) export: a Summary sheet plus one sheet per table, written without a spreadsheet library -----
// ----- Excel (.xlsx) reading: only what the raw material upload needs, without a spreadsheet library -----
// R65: the raw material sheet. The headers are the format; the code ties a row back to an item, so its name can be corrected.
const MATERIAL_SHEET = [['code', 'Item code (blank for a new item)'], ['brand', 'Brand'], ['item', 'Item name'], ['category', 'Category'], ['unit', 'Stock unit'], ['purchase_unit', 'Purchase unit'],
  ['units_per_purchase', 'Stock units in one purchase unit'], ['supplier1', 'Approved supplier 1'], ['supplier2', 'Approved supplier 2'], ['min_level', 'Minimum stock level'], ['danger_level', 'Danger level'],
  ['gst_rate', 'GST %'], ['hsn', 'HSN'], ['opening', 'Opening stock (new items only)'], ['cost', 'Opening price per stock unit (new items only)'], ['average', 'Average price (not uploaded)']];
const NUM_COLS = new Set(['code', 'units_per_purchase', 'min_level', 'danger_level', 'gst_rate', 'opening', 'cost', 'average']);
function sendMaterialBook(res, title, mats) {
  const head = MATERIAL_SHEET.map(([, label]) => ({ v: label, style: 1 }));
  const rows = mats.map(m => ({ ...m, code: m.id, item: m.item || m.name, average: m.cost, opening: '', cost: '' })).map(m => MATERIAL_SHEET.map(([k]) => (m[k] === '' || m[k] == null ? null : { v: m[k], num: NUM_COLS.has(k) })));
  const help = [['How to fill this in'], ['Fill one row per raw material on the first sheet, keep the column headers as they are, and upload the file under Raw materials.'], ['Nothing saves until the preview shows no errors and you confirm.'], [],
    ['Column', 'What to enter', 'Example'], ['Brand', 'The brand. Use "No brand" for loose items such as vegetables', 'Amul'], ['Item name', 'The item without the brand', 'Butter 500 g'], ['Category', 'Your own groups', 'Dairy'],
    ['Stock unit', `The small unit used in the store. One of ${UNITS.join(', ')}`, 'pcs'], ['Purchase unit', 'The unit you buy in, from the same list', 'box'], ['Stock units in one purchase unit', '1 box = 50 pcs is entered as 50. Enter 1 if the two units are the same', '50'],
    ['Approved supplier 1', 'Required. Use "Local market" for market buying. A new name is created as a new supplier for the owner to confirm', 'Sharma Dairy'], ['Approved supplier 2', 'Optional backup', ''],
    ['Minimum stock level', 'In stock units. Below this it is time to order', '100'], ['Danger level', "In stock units. About to run out. Can't be above the minimum", '20'], ['GST %, HSN', 'Used on purchase bills', '12'],
    ['Opening stock and price', 'New items only, once. In stock units. After that stock changes only through bills, counts and the audit', '60'], ['Average price', 'Calculated from bills. Shown for reference and ignored on upload', '']]
    .map(r => r.map((v, i) => ({ v, style: i === 0 && r.length > 1 ? 1 : 0 })));
  const book = xlsxBook([{ name: 'Raw materials', xml: xlsxSheet([head, ...rows], { freeze: 1 }) }, { name: 'Instructions', xml: xlsxSheet(help) }]);
  res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${title.replace(/[^\w-]+/g, '_')}.xlsx"` }).send(book);
}
const MENU_SHEET = [['code', 'Serial number *'], ['name', 'Item name *'], ['category', 'Category *'], ['food', 'Food type *'], ['has_var', 'Has variation? *'], ['base', 'Base price (₹)'],
  ...[1, 2, 3, 4].flatMap(i => [[`v${i}`, `Variation ${i}`], [`v${i}p`, `Variation ${i} price (₹)`]]), ['has_add', 'Has add-ons? *'],
  ...[1, 2, 3, 4, 5].flatMap(i => [[`a${i}`, `Add-on ${i}`], [`a${i}p`, `Add-on ${i} price (₹)`]]), ['sold', 'Sold by'], ['gst', 'GST %']];
function menuBook() {
  const head = MENU_SHEET.map(([, label]) => ({ v: label, style: 1 }));
  const rows = productRows("WHERE p.kind <> 'bundle'").map(p => {
    const row = { code: p.code, name: p.name, category: p.category, food: p.food_type, has_var: p.variations.length ? 'Yes' : 'No', base: p.variations.length ? null : p.base_price,
      has_add: p.addons.length ? 'Yes' : 'No', sold: p.by_weight ? 'Weight' : 'Piece', gst: p.gst_rate };
    p.variations.forEach((o, i) => { row[`v${i + 1}`] = o.name; row[`v${i + 1}p`] = o.price; });
    p.addons.forEach((o, i) => { row[`a${i + 1}`] = o.name; row[`a${i + 1}p`] = o.price; });
    return MENU_SHEET.map(([k]) => (row[k] == null || row[k] === '' ? null : { v: row[k], num: typeof row[k] === 'number' }));
  });
  const help = [['This is your menu as it stands today. Change it and upload it under Menu, Products.'], ['A serial number already on the menu updates that item. A new one adds an item. Nothing is deleted, and stock never changes.'],
    ['Base price is only for items without variations. Each variation holds its full selling price. A blank GST % keeps what the item has now.']].map(r => r.map(v => ({ v })));
  return xlsxBook([{ name: 'Menu', xml: xlsxSheet([head, ...rows], { freeze: 1 }) }, { name: 'Read me', xml: xlsxSheet(help) }]);
}
function menuImport(file, apply) {
  need(typeof file === 'string' && file, 'Choose the Excel file');
  const buf = Buffer.from(file, 'base64');
  tooBig(buf, 'import', 'The Excel file');
  let sheet;
  try { sheet = readFirstSheet(buf); } catch { need(false, 'That file could not be read. Save it as an Excel workbook (.xlsx) and try again'); }
  need(sheet.length, 'The first sheet is empty');
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9%]+/g, '');
  const headers = sheet[0].cells.map(norm), at = Object.fromEntries(MENU_SHEET.map(([k, label]) => [k, headers.indexOf(norm(label))]));
  const missing = MENU_SHEET.find(([k]) => !['sold', 'gst'].includes(k) && at[k] < 0);
  need(!missing, `This file is not the menu format. Missing column: ${missing?.[1].replace(' *', '')}. Download the format and use its headers`);
  const options = productOptions(), byCode = db.prepare('SELECT * FROM products WHERE code = ?'), byName = db.prepare('SELECT * FROM products WHERE lower(name) = lower(?)');
  const sameCategory = new Map(db.prepare('SELECT DISTINCT category FROM products ORDER BY category').all().map(c => [c.category.toLowerCase(), c]));
  const errors = [], added = [], changed = [], parsed = [], codes = new Map(), names = new Map();
  let unchanged = 0;
  const rowsIn = sheet.slice(1).filter(({ row, cells }) => {
    const val = k => (at[k] >= 0 ? cells[at[k]] ?? '' : '');
    if (row === 2 && !/^\d+(\.0+)?$/.test(val('code'))) return false;   // the pale notes row under the headings
    return MENU_SHEET.some(([k]) => val(k) !== '');                      // a row with only the Check column is empty
  });
  need(rowsIn.length, 'There are no items under the headers');
  need(rowsIn.length <= 2000, 'That is more than 2000 rows');
  for (const { row, cells } of rowsIn) {
    const val = k => (at[k] >= 0 ? cells[at[k]] ?? '' : '');
    const name = cleanText(val('name'), 120), problems = [];
    const yesNo = (k, label) => { const v = val(k).toLowerCase(); if (v !== 'yes' && v !== 'no') problems.push(`${label} must be Yes or No`); return v === 'yes'; };
    const code = Number(val('code'));
    if (!Number.isInteger(code) || code < 1 || code > 999999) problems.push('Serial number must be a whole number');
    else if (codes.has(code)) problems.push(`Serial number ${code} is also on row ${codes.get(code)}`);
    else codes.set(code, row);
    if (!name) problems.push('Enter the item name');
    else if (names.has(name.toLowerCase())) problems.push(`${name} is also on row ${names.get(name.toLowerCase())}`);
    else names.set(name.toLowerCase(), row);
    // "cake slices" joins an existing "Cake Slices" instead of making a second tab on the till.
    const typedCategory = cleanText(val('category'), 60), category = sameCategory.get(typedCategory.toLowerCase())?.category || typedCategory;
    if (!category) problems.push('Enter the category');
    const hasVar = yesNo('has_var', 'Has variation?'), hasAdd = yesNo('has_add', 'Has add-ons?');
    const collect = (prefix, count, what, on) => {
      const typed = [];
      for (let i = 1; i <= count; i++) if (val(`${prefix}${i}`) !== '' || val(`${prefix}${i}p`) !== '') typed.push({ name: val(`${prefix}${i}`), price: val(`${prefix}${i}p`) });
      if (on && !typed.length) problems.push(`Enter the ${what}s, or choose No`);
      if (!on && typed.length) problems.push(`Clear the ${what}s, or choose Yes`);
      try { return on ? cleanOptions(typed, what, count) : []; } catch (e) { problems.push(e.message); return []; }
    };
    const variations = collect('v', 4, 'variation', hasVar), addons = collect('a', 5, 'add-on', hasAdd);
    const baseText = val('base'), base = Number(baseText);
    if (hasVar && baseText !== '') problems.push('Clear the base price: the variations have the prices');
    if (!hasVar && (baseText === '' || !(base >= 0))) problems.push('Enter the base price');
    const old = Number.isInteger(code) ? byCode.get(code) : null, sameName = name ? byName.get(name) : null;
    // An item from before food types can stay blank, so the owner can change prices on the current menu without labelling everything first.
    const food = FOOD_TYPES.find(f => f.toLowerCase() === val('food').toLowerCase()) || null;
    if (!food && !(old && !old.food_type && !val('food'))) problems.push(`Food type must be ${FOOD_TYPES.join(', ')}`);
    if (old?.kind === 'bundle') problems.push(`${old.name} is a bundle and can't be uploaded`);
    if (sameName && sameName.id !== old?.id) problems.push(`There is already an item called ${sameName.name}, serial number ${sameName.code}`);
    const soldText = val('sold').toLowerCase();
    if (soldText && !['piece', 'weight'].includes(soldText)) problems.push('Sold by must be Piece or Weight');
    const by_weight = soldText ? (soldText === 'weight' ? 1 : 0) : old?.by_weight || 0;
    let gst = old ? old.gst_rate : null;
    if (val('gst') !== '') { try { gst = gstRateOrNull(val('gst').replace('%', '').trim()); } catch (e) { problems.push(e.message); } }
    problems.push(...optionProblems(old, { by_weight, wholesale_only: old?.wholesale_only }, variations, addons));
    for (const message of problems) errors.push({ row, item: name, message });
    const price = hasVar ? (variations.length ? Math.min(...variations.map(o => o.price)) : 0) : round2(base);
    parsed.push({ row, code, name, category, food, price, by_weight, gst, variations, addons, old });
  }
  for (const p of parsed) {
    if (!p.old) { added.push({ row: p.row, name: p.name }); continue; }
    const now = o => JSON.stringify([o.name, o.category, o.price, o.food, o.by_weight, o.gst, o.variations, o.addons]);
    const had = { name: p.old.name, category: p.old.category, price: p.old.price, food: p.old.food_type, by_weight: p.old.by_weight, gst: p.old.gst_rate,
      variations: options.variations.get(p.old.id) || [], addons: options.addons.get(p.old.id) || [] };
    if (now(had) === now(p)) unchanged++; else changed.push({ row: p.row, name: p.name });
  }
  const summary = { added, changed, unchanged, errors };
  if (!apply) return summary;
  need(!errors.length, 'Fix the errors in the file first');
  tx(() => {
    for (const p of parsed) {
      let id = p.old?.id;
      if (id) db.prepare('UPDATE products SET name = ?, category = ?, price = ?, food_type = ?, by_weight = ?, gst_rate = ? WHERE id = ?').run(p.name, p.category, p.price, p.food, p.by_weight, p.gst, id);
      else {
        id = Number(db.prepare('INSERT INTO products (name, category, price, food_type, by_weight, gst_rate, track_stock) VALUES (?, ?, ?, ?, ?, ?, 0)').run(p.name, p.category, p.price, p.food, p.by_weight, p.gst).lastInsertRowid);
        setCode(id, p.code);
      }
      saveOptions(id, p.variations, p.addons);
    }
  });
  return { ...summary, saved: true };
}
function materialImport(file, apply, by) {
  need(typeof file === 'string' && file, 'Choose the Excel file');
  const buf = Buffer.from(file, 'base64');
  tooBig(buf, 'import', 'The Excel file');
  let sheet;
  try { sheet = readFirstSheet(buf); } catch { need(false, 'That file could not be read. Save it as an Excel workbook (.xlsx) and try again'); }
  need(sheet.length, 'The first sheet is empty');
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9%]+/g, '');
  const headers = sheet[0].cells.map(norm), at = Object.fromEntries(MATERIAL_SHEET.map(([k, label]) => [k, headers.indexOf(norm(label))]));
  const required = MATERIAL_SHEET.filter(([k]) => !['code', 'supplier2', 'gst_rate', 'hsn', 'opening', 'cost', 'average'].includes(k)).filter(([k]) => at[k] < 0);
  need(!required.length, `This file is not the raw material format. Missing column: ${required[0]?.[1]}. Download the format and use its headers`);
  const rowsIn = sheet.slice(1);
  need(rowsIn.length <= 5000, 'That is more than 5000 rows');
  const suppliers = new Map(db.prepare('SELECT id, name FROM suppliers WHERE active = 1').all().map(s => [s.name.toLowerCase(), s]));
  const fresh = new Map(), errors = [], added = [], changed = [], seen = new Map();
  let same = 0;
  const parsed = [];
  for (const { row, cells } of rowsIn) {
    const val = k => (at[k] >= 0 ? cells[at[k]] ?? '' : '');
    const sup = k => {
      const name = cleanText(val(k), 80);
      if (!name) return { id: null };
      const s = suppliers.get(name.toLowerCase());
      if (s) return { id: s.id };
      fresh.set(name.toLowerCase(), name);
      return { name };
    };
    const s1 = sup('supplier1'), s2 = sup('supplier2');
    const { problems, fields } = materialFields({ brand: val('brand'), item: val('item'), category: val('category'), unit: val('unit'), purchase_unit: val('purchase_unit'), units_per_purchase: val('units_per_purchase'),
      min_level: val('min_level'), danger_level: val('danger_level'), gst_rate: val('gst_rate'), hsn: val('hsn'), supplier1_id: s1.id, supplier1_new: !!s1.name, supplier2_id: s2.id, old_unit: val('code') ? matRow(val('code'))?.unit : undefined });
    if (s1.name && s1.name.toLowerCase() === s2.name?.toLowerCase()) problems.push('Approved supplier 1 and 2 must be different');
    const code = val('code');
    let old = null;
    if (code) { old = matRow(code); if (!old) problems.push(`No item has the code ${code}`); else if (old.kind !== 'raw') problems.push(`${old.name} is a semi-finished item and can't be uploaded`); }
    const byName = db.prepare('SELECT * FROM materials WHERE lower(name) = lower(?)').get(fields.name);
    if (old && byName && byName.id !== old.id) problems.push(`There is already an item called ${fields.name}`);
    if (!old && byName) { if (byName.kind === 'raw') old = byName; else problems.push(`${fields.name} is a semi-finished item and can't be uploaded`); }
    if (old && fields.unit !== old.unit && materialInUse(old.id)) problems.push(`The stock unit of ${old.name} is locked, because it already has stock entries`);
    const opening = val('opening') === '' ? 0 : Number(val('opening')), cost = val('cost') === '' ? 0 : Number(val('cost'));
    if (!(opening >= 0)) problems.push('Opening stock must be a number');
    if (!(cost >= 0)) problems.push('Opening price must be a number');
    if (old && (opening || cost)) problems.push(`${old.name} already exists, so its stock and average price can't be changed by an upload`);
    const key = fields.name.toLowerCase();
    if (fields.item && seen.has(key)) problems.push(`${fields.name} is also on row ${seen.get(key)}`);
    seen.set(key, row);
    for (const message of problems) errors.push({ row, item: fields.name, message });
    parsed.push({ row, fields, old, s1, s2, opening, cost });
  }
  need(parsed.length, 'There are no items under the headers');
  for (const p of parsed) {
    if (!p.old) { added.push({ row: p.row, name: p.fields.name }); continue; }
    const fieldsSame = ['name', 'category', 'unit', 'purchase_unit', 'units_per_purchase', 'min_level', 'danger_level', 'gst_rate', 'hsn', 'brand', 'item'].every(k => (p.fields[k] ?? null) === (p.old[k] ?? null))
      && !p.s1.name && !p.s2.name && p.fields.supplier1_id === p.old.supplier1_id && p.fields.supplier2_id === p.old.supplier2_id;
    if (fieldsSame) same++; else changed.push({ row: p.row, name: p.fields.name });
  }
  const summary = { added, changed, unchanged: same, new_suppliers: [...fresh.values()], errors };
  if (!apply) return summary;
  need(!errors.length, 'Fix the errors in the file first');
  tx(() => {
    const ids = new Map();
    for (const [key, name] of fresh) ids.set(key, Number(db.prepare('INSERT INTO suppliers (name, confirmed) VALUES (?, 0)').run(name).lastInsertRowid));
    for (const p of parsed) {
      const f = { ...p.fields };
      if (p.s1.name) f.supplier1_id = ids.get(p.s1.name.toLowerCase());
      if (p.s2.name) f.supplier2_id = ids.get(p.s2.name.toLowerCase());
      if (p.old) { updateMaterial(p.old.id, { ...f, active: p.old.active }); continue; }
      const mid = saveMaterial(f, r4(p.cost));
      if (p.opening) moveMaterial(mid, requestContext().outletId, r3(p.opening), 'opening', { rate: r4(p.cost), by, note: 'Opening stock, Excel upload' });
    }
  });
  return { ...summary, saved: true };
}

// ---------- Cash drawer: server/features/day-close/ ----------
registerCashDrawer(app);

// ---------- Saved & scheduled reports ----------
// schedule: { freq: daily|weekly|monthly, time: 'HH:MM', weekday: 0-6, monthday: 1-31 }
function nextRun(schedule, after = nowLocal()) {
  if (!schedule) return null;
  const [hh, mm] = (schedule.time || '07:00').split(':').map(Number);
  const base = new Date(after.replace(' ', 'T'));
  for (let i = 0; i < 400; i++) {
    const d = new Date(base); d.setDate(base.getDate() + i); d.setHours(hh, mm, 0, 0);
    if (d <= base) continue;
    if (schedule.freq === 'weekly' && d.getDay() !== Number(schedule.weekday ?? 1)) continue;
    if (schedule.freq === 'monthly') {
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      if (d.getDate() !== Math.min(Number(schedule.monthday || 1), last)) continue;
    }
    const p2 = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(hh)}:${p2(mm)}:00`;
  }
  return null;
}
function savedValues(b) {
  const name = String(b.name || '').trim();
  need(name, 'Name the report');
  need(builders[b.kind], 'Unknown report');
  let schedule = null;
  if (b.schedule?.freq) {
    need(['daily', 'weekly', 'monthly'].includes(b.schedule.freq), 'Unknown schedule');
    need(/^\d{2}:\d{2}$/.test(b.schedule.time || ''), 'Pick a time');
    schedule = { freq: b.schedule.freq, time: b.schedule.time, weekday: Number(b.schedule.weekday ?? 1), monthday: Number(b.schedule.monthday ?? 1) };
  }
  const emails = String(b.email_to || '').split(/[,;\s]+/).filter(Boolean);
  for (const e of emails) need(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e), `${e} isn't an email address`);
  const { taken_by, ...params } = b.params || {};
  buildReport(b.kind, params);   // fails early on bad parameters
  return { name, kind: b.kind, params: JSON.stringify(params), schedule: schedule ? JSON.stringify(schedule) : null, email_to: emails.join(', ') || null, next_run: nextRun(schedule) };
}
const savedView = r => ({ ...r, params: JSON.parse(r.params), schedule: r.schedule ? JSON.parse(r.schedule) : null });
app.get('/api/saved-reports', h(() => db.prepare('SELECT * FROM saved_reports ORDER BY name').all().map(savedView)));
app.post('/api/saved-reports', h(req => {
  const v = savedValues(req.body);
  const r = db.prepare('INSERT INTO saved_reports (name, kind, params, schedule, email_to, next_run, created_by) VALUES (?,?,?,?,?,?,?)')
    .run(v.name, v.kind, v.params, v.schedule, v.email_to, v.next_run, req.user.name);
  return savedView(db.prepare('SELECT * FROM saved_reports WHERE id = ?').get(r.lastInsertRowid));
}));
app.put('/api/saved-reports/:id', h(req => {
  const v = savedValues(req.body);
  db.prepare('UPDATE saved_reports SET name = ?, kind = ?, params = ?, schedule = ?, email_to = ?, next_run = ? WHERE id = ?')
    .run(v.name, v.kind, v.params, v.schedule, v.email_to, v.next_run, req.params.id);
  return savedView(db.prepare('SELECT * FROM saved_reports WHERE id = ?').get(req.params.id));
}));
app.delete('/api/saved-reports/:id', h(req => { db.prepare('DELETE FROM saved_reports WHERE id = ?').run(req.params.id); return { ok: true }; }));
app.post('/api/saved-reports/:id/run', h(req => {
  const r = db.prepare('SELECT * FROM saved_reports WHERE id = ?').get(req.params.id);
  need(r, 'Unknown saved report');
  return { ...buildReport(r.kind, JSON.parse(r.params)), title: r.name };
}));
app.post('/api/saved-reports/:id/send-now', async (req, res) => {
  try {
    const run = await runSaved(Number(req.params.id), { reschedule: false });
    res.json(run);
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
app.get('/api/report-runs', h(() => db.prepare('SELECT id, saved_report_id, name, ran_at, emailed_to, email_error FROM report_runs ORDER BY id DESC LIMIT 50').all()));
app.get('/api/report-runs/:id', h(req => {
  const r = db.prepare('SELECT * FROM report_runs WHERE id = ?').get(req.params.id);
  need(r, 'Not found');
  return { ...r, model: JSON.parse(r.model) };
}));

function mailer() {
  const s = getSettings();
  if (!s.smtp_host) return null;
  // "test" builds the message without sending it (used to check scheduling end to end).
  if (s.smtp_host === 'test') return nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
  return nodemailer.createTransport({ host: s.smtp_host, port: Number(s.smtp_port) || 587, secure: s.smtp_secure === '1',
    auth: s.smtp_user ? { user: s.smtp_user, pass: s.smtp_pass } : undefined,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 10_000 });   // R136: 10 seconds
}
async function runSaved(id, { reschedule = true } = {}) {
  const r = db.prepare('SELECT * FROM saved_reports WHERE id = ?').get(id);
  need(r, 'Unknown saved report');
  const model = { ...buildReport(r.kind, JSON.parse(r.params)), title: r.name };
  const runId = Number(db.prepare('INSERT INTO report_runs (saved_report_id, name, model) VALUES (?, ?, ?)').run(r.id, r.name, JSON.stringify(model)).lastInsertRowid);
  if (reschedule && r.schedule) db.prepare('UPDATE saved_reports SET next_run = ? WHERE id = ?').run(nextRun(JSON.parse(r.schedule)), r.id);
  if (r.email_to) {
    const t = mailer();
    if (!t) db.prepare("UPDATE report_runs SET email_error = 'No email server set up (Settings → Reports email)' WHERE id = ?").run(runId);
    else {
      // R137: the email is a job: tried now, and again after 1, 5 and 30 minutes if the email server cannot be reached.
      outside.add('report-email', runId, 'email');
      await outside.runNow('report-email', runId).catch(() => {});
    }
  }
  return db.prepare('SELECT id, saved_report_id, name, ran_at, emailed_to, email_error FROM report_runs WHERE id = ?').get(runId);
}
outside.handle('report-email', async ref => {
  const run = db.prepare('SELECT * FROM report_runs WHERE id = ?').get(Number(ref));
  const r = run && db.prepare('SELECT * FROM saved_reports WHERE id = ?').get(run.saved_report_id);
  if (!run || !r?.email_to || run.emailed_to) return;
  const t = mailer();
  if (!t) { db.prepare("UPDATE report_runs SET email_error = 'No email server set up (Settings → Reports email)' WHERE id = ?").run(run.id); return; }
  const model = JSON.parse(run.model), s = getSettings();
  try {
    const info = await outside.call('email', () => t.sendMail({
      from: s.smtp_from || s.smtp_user || `reports@${(s.bakery_name || 'bakery').replace(/\W+/g, '').toLowerCase()}.local`,
      to: r.email_to, subject: `${s.bakery_name} · ${run.name} · ${model.period.label}`,
      html: renderReportHtml(model), text: `${run.name}\n${model.period.label}\n\nThe full report is attached (Excel and CSV).`,
      attachments: [{ filename: `${run.name.replace(/[^\w-]+/g, '_')}.xlsx`, content: reportXlsx(model) },
        { filename: `${run.name.replace(/[^\w-]+/g, '_')}.csv`, content: renderReportCsv(model) }],
    }));
    db.prepare('UPDATE report_runs SET emailed_to = ?, email_error = NULL WHERE id = ?').run(r.email_to + (info.message ? ` (test: ${info.message.length} bytes built, not sent)` : ''), run.id);
  } catch (err) {
    db.prepare('UPDATE report_runs SET email_error = ? WHERE id = ?').run(String(err.message).slice(0, 300), run.id);
    throw err;
  }
});
let schedulerBusy = false;
async function runDueReports() {
  if (schedulerBusy) return;
  schedulerBusy = true;
  try {
    for (const r of db.prepare('SELECT id FROM saved_reports WHERE schedule IS NOT NULL AND next_run IS NOT NULL AND next_run <= ?').all(nowLocal())) {
      try { await runSaved(r.id); } catch (err) { log.error('reports', `scheduled report failed: ${err.message}`); }
    }
  } finally { schedulerBusy = false; }
}

// ---------- Business day: server/features/day-close/ ----------

// ---------- Dashboard home: server/features/day-close/ ----------
registerDayClose(app);

// ---------- Backups (admin) ----------
app.get('/api/backups', h(() => {
  const s = getSettings();
  const site = HUB ? null : siteSync.status();
  return { backups: listBackups(), dir: backupsDir, extra_dir: process.env.BACKUP_DIR || s.backup_dir || '',
    extra_dir_from_env: !!process.env.BACKUP_DIR, ...backupStatus, drills: drills(db, 6),   // R135
    offsite: site?.enrolled ? { on: true, at: site.offsite_at, name: site.offsite_name, error: site.offsite_error } : { on: false } };   // R134
}));
app.post('/api/backups', h(() => backupNow(db, getSettings(), 'manual')));
// R135: try putting the newest backup back, on a copy, and log the result.
app.post('/api/backups/drill', h(req => restoreDrill(db, { by: req.user.name })));
// R141: one printed page for the shop: what to do when the power goes or the computer dies. Filled in from this shop's
// own settings and backups; the blanks are for the owner to write in by hand (never a password or PIN).
app.get('/api/backups/sheet', (req, res) => {
  const s = getSettings(), last = listBackups()[0], site = HUB ? null : siteSync.status();
  const when = t => (t ? new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'none yet');
  const extra = process.env.BACKUP_DIR || s.backup_dir || '';
  const line = '<span class="blank"></span>';
  res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>If the shop computer dies · ${escHtml(s.bakery_name)}</title><style>
body{font:14px/1.45 system-ui,"Segoe UI",sans-serif;color:#111;max-width:760px;margin:24px auto;padding:0 16px}h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:16px 0 4px}
ol{margin:4px 0;padding-left:22px}li{margin:2px 0}.muted{color:#555}.box{border:1px solid #999;border-radius:6px;padding:8px 12px;margin-top:10px}
.blank{display:inline-block;min-width:220px;border-bottom:1px solid #555;height:1em}@media print{body{margin:0}button{display:none}}</style></head><body>
<button onclick="print()">Print</button>
<h1>If the shop computer dies</h1><div class="muted">${escHtml(s.bakery_name)}${s.phone ? ` · ${escHtml(s.phone)}` : ''} · printed ${escHtml(when(Date.now()))}. Keep this page by the till.</div>
<div class="box"><strong>Last backup on this computer:</strong> ${escHtml(when(last?.created))}<br>
<strong>Copy in the BakeWise cloud:</strong> ${site?.enrolled ? escHtml(when(site.offsite_at)) : 'not linked to the cloud yet'}<br>
<strong>Second copy folder:</strong> ${extra ? escHtml(extra) : 'not set'}<br>
<strong>Spare laptop kept at:</strong> ${line}<br><strong>BakeWise support phone:</strong> ${line}<br><strong>Who in the shop can do this:</strong> ${line}</div>
<h2>1. The power goes</h2><ol>
<li>The UPS keeps the computer and the internet box on. Keep billing.</li>
<li>If the power is not back in 10 minutes, finish the bill on screen, then shut the computer down properly (Start, Power, Shut down) before the UPS runs out.</li>
<li>Until it is back, write bills on the paper bill book, with the time on each.</li></ol>
<h2>2. The computer will not start, or stops and does not come back</h2><ol>
<li>Note the time. Bill on the paper bill book from now on.</li>
<li>Take out the spare laptop. Plug it into power and connect it to the shop's Wi-Fi or cable.</li>
<li>Phone BakeWise support. They put the last backup on the spare laptop (from the cloud copy or the second copy folder) and start BakeWise. This takes about 15 minutes.</li>
<li>Counters and phones: open the new counter address support gives you.</li>
<li>Type the paper bills into BakeWise, oldest first, and keep the paper with the day's papers.</li></ol>
<h2>3. Once a month</h2><ol>
<li>Switch the spare laptop on and let it update, so it is ready.</li>
<li>Check the Backups screen says the last backup, the cloud copy and the last restore drill are recent.</li>
<li>Press the UPS's test button, or switch its power off for a minute: the computer must stay on.</li></ol>
<p class="muted">Never write a password or PIN on this page.</p></body></html>`);
});
app.get('/api/backups/:name', (req, res) => {
  const file = backupFile(req.params.name);
  if (!file) return res.status(404).json({ error: 'No such backup' });
  res.download(file, req.params.name);
});

// ---------- Sites and the cloud copy (R70, docs/multi-site-sync-plan.md Stage 1) ----------
// SYNC_ROLE=hub makes this server a bakery's cloud copy. Any other server can be enrolled as a site;
// until then nothing is recorded or sent, and billing never waits on the sync.
const HUB = process.env.SYNC_ROLE === 'hub';
const APP_VERSION = (() => { try { return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version; } catch { return ''; } })();
// The cloud's own data: the server's SQLite file, or hosted PostgreSQL when HUB_DATABASE_URL is set (R121).
export const hubDb = HUB ? await openHubDb(db) : null;
export const hubStore = HUB ? createHubStore(hubDb) : null;
// R131, R132, R134: the cloud keeps each site's latest report and its backups, and sends alerts by Telegram.
export const hubHealth = HUB ? createHubHealth(hubDb, { dir: join(dataDir, 'site-backups'), send: telegramSender() }) : null;
if (hubStore) registerHubRoutes(app, hubStore, hubHealth);
// R142: the cloud's numbered migrations, after its tables are made. A backup first when a new one runs on a cloud with data.
if (hubDb) await migrateCloud(hubDb, { backup: () => (hubDb.kind === 'pg' ? backupCloud(hubDb, [backupsDir, process.env.BACKUP_DIR].filter(Boolean)) : backupNow(db, getSettings(), 'migration')) });
// R131: what this site reports every minute. Counts and times only.
const localMs = t => (t ? Date.parse(String(t).replace(' ', 'T')) || null : null);
function siteHealth() {
  const lastBill = db.prepare('SELECT created_at FROM orders ORDER BY id DESC LIMIT 1').get()?.created_at;
  const backup = listBackups()[0], drill = lastDrill(db, true);
  let disk = null;
  try { const f = statfsSync(dataDir); disk = f.blocks ? Math.round((1 - f.bavail / f.blocks) * 1000) / 10 : null; } catch { /* not every system says */ }
  return { last_bill_ms: localMs(lastBill), last_backup_ms: backup ? Date.parse(backup.created) : null, last_drill_ms: localMs(drill?.at),
    errors_hour: errorsSince(), disk_used_pct: disk, trading: !!db.prepare("SELECT 1 AS x FROM business_days WHERE status != 'closed' LIMIT 1").get() };
}
export const siteSync = createSiteSync(db, { appVersion: APP_VERSION, log, health: siteHealth, fetchImpl: outside.fetchVia('cloud') });
// R134: every nightly and End of Day backup also goes to the BakeWise cloud, once this computer is a site. Nothing to switch on.
backupHooks.afterBackup = (file, name, kind) => { if (!HUB && kind !== 'manual' && siteSync.site()) siteSync.uploadBackup(file, name); };
// The sync modules report a refusal as an error with a status; it becomes a normal refusal here, not a logged crash.
const refusal = e => { throw e?.status ? new HttpError(e.status, e.message, e.extra) : e; };
// R116: the hub holds every bakery. Its Sites screen is for the cloud's operator; every figure is read for one named bakery.
app.get('/api/sync/status', h(async req => {
  if (!HUB) return siteSync.status();
  const date = isDate(req.query.date) ? req.query.date : today();
  const bakeries = (await hubStore.bakeries()).map(b => ({ ...b, code: bakeryCode(b.id), minutes_ago: minutesSince(b.last_batch_at) }));
  const chosen = bakeries.find(b => b.id === Number(req.query.bakery)) || bakeries[0];
  if (!chosen) return { role: 'hub', store: hubStore.kind, date, bakeries, bakery: null, modules: MODULES, packages: PACKAGES, backup: hubBackupState(), sites: [], figures: [] };
  const view = await hubStore.forBakery(chosen.id);
  const [sites, figures, logins, whatsapp] = [await view.sites(), await view.figures(date), await hubAccounts.logins(chosen.id), await view.whatsapp(date.slice(0, 7))];
  return { role: 'hub', store: hubStore.kind, date, bakeries, bakery: view.bakery, modules: MODULES, packages: PACKAGES, backup: hubBackupState(), sites: sites.map(x => ({ ...x, minutes_ago: minutesSince(x.last_batch_at) })), figures, logins, whatsapp };
}));
// R138: the till's light. Green: all well. Amber: messages or emails waiting, or a service resting after failures.
// Red: this computer is linked to the BakeWise cloud and has not reached it for an hour.
export function statusLight(now = Date.now()) {
  const st = outside.state(), reasons = [];
  const site = HUB ? null : siteSync.status();
  if (site?.enrolled) {
    const ok = site.last_ok_at ? Date.parse(site.last_ok_at) : Date.parse(String(db.prepare('SELECT enrolled_at FROM sync_site').get()?.enrolled_at || '').replace(' ', 'T'));
    if (!Number.isFinite(ok) || now - ok > 3600_000) reasons.push({ level: 'red', text: 'The BakeWise cloud has not been reached for over an hour. Bills are safe here and go up when the line is back.' });
  }
  const waiting = Object.values(st.waiting).reduce((a, b) => a + b, 0);
  if (waiting) reasons.push({ level: 'amber', text: `${waiting} message${waiting === 1 ? '' : 's'} waiting to go out` });
  for (const s of st.services.filter(x => x.resting)) reasons.push({ level: 'amber', text: `${s.name} is not answering; trying again shortly` });
  if (st.failed.length) reasons.push({ level: 'amber', text: `${st.failed.length} could not be sent: see Settings → Outside services` });
  const light = reasons.some(r => r.level === 'red') ? 'red' : reasons.length ? 'amber' : 'green';
  return { light, reasons };
}
app.get('/api/status/light', h(() => statusLight()));
app.get('/api/outside', h(() => outside.state()));
app.post('/api/outside/jobs/:id/retry', h(async req => {
  need(outside.retry(Number(req.params.id)), 'That job is not waiting to be tried again');
  await outside.runDue();
  return outside.state();
}));
app.post('/api/sync/enrol', h(async req => {
  need(!HUB, 'This computer is the BakeWise cloud. Sites are added in the list below.');
  return siteSync.enrol({ hub_url: req.body.hub_url, site_no: req.body.site_no, token: req.body.token, by: req.user.name }).catch(refusal);
}));
app.post('/api/sync/send', h(async () => {
  need(!HUB && siteSync.site(), 'This computer is not a site yet');
  const r = await siteSync.sendNow();
  return { ...siteSync.status(), result: r };
}));
// The latest nightly backup and anything wrong with it, for the operator.
function hubBackupState() {
  const server = listBackups()[0]?.created || null, cloud = hubStore.kind === 'pg' ? listCloudBackups(backupsDir)[0]?.created || null : server;
  return { at: server && cloud ? [server, cloud].sort()[0] : null, error: [backupStatus.last_error, backupStatus.extra_error, cloudBackup.last_error].filter(Boolean).join(' · ') || null };
}
// The site key is shown once, here, to be typed into the site's own enrolment form. Only its hash is kept.
app.post('/api/hub/sites', h(req => {
  need(HUB, 'Sites are added on the cloud copy');
  return hubStore.createSite({ bakery_id: req.body.bakery_id, site_no: req.body.site_no, name: req.body.name, by: req.user.name }).catch(refusal);
}));
app.post('/api/hub/bakeries', h(req => {
  need(HUB, 'Bakeries are added on the BakeWise cloud');
  return hubStore.createBakery({ name: req.body.name, modules: req.body.modules, outlet_limit: req.body.outlet_limit, by: req.user.name }).catch(refusal);
}));
// R126: BakeWise sets what a bakery has. Its sites get the new plan the next time they report, usually within a minute.
app.post('/api/hub/bakeries/:id/plan', h(req => {
  need(HUB, 'Plans are set on the BakeWise cloud');
  return hubStore.setPlan(req.params.id, { modules: req.body.modules, outlet_limit: req.body.outlet_limit, by: req.user.name }).catch(refusal);
}));

// ---------- Head-office sign-in on the BakeWise cloud (R117) ----------
// A bakery's owner and head office sign in at /cloud and see their own bakery only. The bakery always comes
// from the signed-in login; any bakery named in the request is ignored. The cloud's operator adds the first login.
export const hubAccounts = HUB ? createHubAccounts(hubDb) : null;
const CLOUD_COOKIE = 'bw_cloud';
// Per address: many wrong passwords or codes pause sign-in from there for 15 minutes (kept in the database, R133).
function cloudGuard(req) {
  const wait = lockouts.waitMs('cloud-ip', req.ip);
  if (wait) throw new HttpError(429, `Too many wrong tries from here. Try again in ${Math.ceil(wait / 60000)} min.`);
}
function cloudResult(req, ok) {
  if (ok) return;
  if (lockouts.fail('cloud-ip', req.ip, { max: 20, windowMs: 15 * 60_000, lockMs: 15 * 60_000 })) { log.warn('security', `20 wrong cloud sign-ins in 15 minutes from ${req.ip}; paused for 15 minutes`); }
}
const cloudUser = req => hubAccounts.session(readCookie(req, CLOUD_COOKIE));
const cloudOnly = fn => h(async (req, res) => {
  need(HUB, 'Head-office sign-in is on the BakeWise cloud');
  req.cloud = await cloudUser(req);
  if (!req.cloud) throw new HttpError(401, 'Please sign in', { code: 'AUTH' });
  try { return await fn(req, res); } catch (e) { return refusal(e); }
});
const cloudOwner = fn => cloudOnly((req, res) => { if (req.cloud.role !== 'owner') throw new HttpError(403, "Only the bakery's owner can do this"); return fn(req, res); });
async function cloudSignIn(req, res, attempt) {
  need(HUB, 'Head-office sign-in is on the BakeWise cloud');
  cloudGuard(req);
  let r;
  try { r = await attempt(); } catch (e) { cloudResult(req, !(e.status === 400 || e.status === 401) || e.message.startsWith('The password must')); return refusal(e); }
  cloudResult(req, true);
  setCookie(req, res, CLOUD_COOKIE, r.token, hubAccounts.IDLE_HOURS * 3600);
  return r.user;
}
app.post('/api/cloud/login', h((req, res) => cloudSignIn(req, res, () => hubAccounts.signIn({ login: req.body.login, password: req.body.password }))));
app.post('/api/cloud/setup', h((req, res) => cloudSignIn(req, res, () => hubAccounts.setup({ login: req.body.login, code: req.body.code, password: req.body.password }))));
app.post('/api/cloud/logout', h(async (req, res) => {
  if (HUB) await hubAccounts.signOut(readCookie(req, CLOUD_COOKIE));
  setCookie(req, res, CLOUD_COOKIE, '', 0);
  return { ok: true };
}));
app.get('/api/cloud/me', cloudOnly(req => req.cloud));
app.post('/api/cloud/password', cloudOnly(req => hubAccounts.changePassword(req.cloud, req.body.current, req.body.password)));
app.get('/api/cloud/overview', cloudOnly(async req => {
  const date = isDate(req.query.date) ? req.query.date : today();
  const view = await hubStore.forBakery(req.cloud.bakery_id);
  const sites = (await view.sites()).map(({ site_no, name, last_batch_at, pending }) => ({ site_no, name, last_batch_at, pending, minutes_ago: minutesSince(last_batch_at) }));
  const figures = await view.figures(date);
  const sum = k => round2(figures.reduce((t, f) => t + (Number(f[k]) || 0), 0));
  return { bakery: view.bakery.name, date, sites, figures, totals: { bills: sum('bills'), sales: sum('sales'), taken: sum('taken'), refunded: sum('refunded') } };
}));
// R126: the bakery's own plan, to read only.
app.get('/api/cloud/plan', cloudOnly(async req => {
  const { plan } = (await hubStore.forBakery(req.cloud.bakery_id)).bakery;
  return { code: plan.code, package: packageLabel(packageOf(plan.modules)), outlet_limit: plan.outlet_limit,
    modules: Object.entries(MODULES).map(([key, m]) => ({ key, label: m.label, about: m.about, has: !plan.modules || plan.modules.includes(key) })) };
}));
app.get('/api/cloud/logins', cloudOwner(req => hubAccounts.logins(req.cloud.bakery_id)));
app.post('/api/cloud/logins', cloudOwner(req => hubAccounts.addLogin({ bakery_id: req.cloud.bakery_id, name: req.body.name, login: req.body.login, role: req.body.role, by: req.cloud.name })));
app.post('/api/cloud/logins/:id/reset', cloudOwner(req => hubAccounts.resetLogin(req.cloud.bakery_id, req.params.id)));
app.post('/api/cloud/logins/:id/active', cloudOwner(req => hubAccounts.setActive(req.cloud.bakery_id, req.params.id, !!req.body.active, req.cloud)));
// The cloud's operator (on its own Sites screen) adds a bakery's first login, or gives a new setup code when the owner is locked out.
app.post('/api/hub/bakeries/:id/logins', h(req => {
  need(HUB, 'Head-office logins are added on the BakeWise cloud');
  return hubAccounts.addLogin({ bakery_id: req.params.id, name: req.body.name, login: req.body.login, role: req.body.role || 'owner', by: req.user.name }).catch(refusal);
}));
// ---------- One bakery out of, or back into, the BakeWise cloud (R118) ----------
// Only the cloud's operator with admin rights. A restore first saves what the cloud holds for that bakery now,
// so a restore can itself be undone.
const cloudAdmin = req => { need(HUB, 'Bakery export and restore are on the BakeWise cloud'); if (!can(req.user, 'admin')) throw new HttpError(403, 'Only the cloud operator can export or restore a bakery'); };
const restoreBody = express.raw({ type: 'application/octet-stream', limit: '512mb' });
app.get('/api/hub/bakeries/:id/export', h(async (req, res) => {
  cloudAdmin(req);
  let x;
  try { x = await exportBakery(hubDb, req.params.id, { appVersion: APP_VERSION, by: req.user.name }); } catch (e) { return refusal(e); }
  log.info('hub', `${req.user.name} exported bakery ${x.bakery.id} (${x.bakery.name}): ${x.counts.records} records`);
  res.set({ 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="${x.name}"` }).send(x.bytes);
}));
app.post('/api/hub/restore/check', restoreBody, h(async req => {
  cloudAdmin(req);
  try { return (await readExport(hubDb, req.body)).summary; } catch (e) { return refusal(e); }
}));
app.post('/api/hub/restore', restoreBody, h(async req => {
  cloudAdmin(req);
  let check;
  try { check = await readExport(hubDb, req.body); } catch (e) { return refusal(e); }
  let saved = null;
  if (check.replaces) {
    const before = await exportBakery(hubDb, check.summary.bakery_id, { appVersion: APP_VERSION, by: `${req.user.name}, before a restore` });
    mkdirSync(backupsDir, { recursive: true });
    saved = before.name.replace(/\.json\.gz$/, '-before-restore.json.gz');
    writeFileSync(join(backupsDir, saved), before.bytes);
  }
  try {
    const r = await restoreBakery(hubDb, req.body, { confirm: req.get('x-confirm-bakery') ? decodeURIComponent(req.get('x-confirm-bakery')) : '' });
    log.info('hub', `${req.user.name} restored bakery ${r.bakery_id} (${r.bakery}) from the export of ${r.exported_at}`);
    return { ...r, saved_before: saved };
  } catch (e) { return refusal(e); }
}));
// ---------- BakeWise invoicing its bakeries (R120) ----------
// The cloud's operator sets BakeWise's details and prices, each bakery's billing details, and issues invoices.
// Reading needs oversee; anything that writes needs admin (requiredPerm on /hub). A bakery's owner sees its own invoices at /cloud.
export const hubBilling = HUB ? createHubBilling(hubDb, hubStore) : null;
const billing = fn => h(async req => { need(HUB, 'Invoicing is on the BakeWise cloud'); try { return await fn(req); } catch (e) { return refusal(e); } });
const invoiceOpts = b => ({ date: b.date, setup: b.setup || 'none',
  subscription: b.subscription ? { from: b.subscription.from, outlets: Number(b.subscription.outlets) } : null,
  whatsapp: b.whatsapp ? { from: b.whatsapp.from, to: b.whatsapp.to } : null });
// R128: BakeWise's own performance. Admin only, because it holds what every bakery pays.
app.get('/api/hub/company', billing(req => {
  if (!can(req.user, 'admin')) throw new HttpError(403, 'Only the cloud operator can see this');
  return companyView(hubDb, hubStore, today());
}));
// R129: the operator portal's menu counts, tables and one bakery's pages.
const hubLists = HUB ? createHubLists(hubDb, hubStore) : null;
const forOperator = req => ({ today: today(), admin: can(req.user, 'admin') });
// R131: every shop computer the cloud watches, worst first.
app.get('/api/hub/installations', h(async () => { need(HUB, 'Installations are watched from the BakeWise cloud'); return { sites: await hubHealth.installations(), telegram: !!process.env.TELEGRAM_BOT_TOKEN && !!process.env.TELEGRAM_CHAT_ID }; }));
// R141: the latest copy of one shop's backup kept in the cloud, so support can put it on a spare computer. Admin only.
app.get('/api/hub/site-backup/:bakery/:site/latest', (req, res) => {
  if (!HUB || !can(req.user, 'admin')) return res.status(403).json({ error: 'Only the cloud\'s admin can download a shop\'s backup' });
  const latest = hubHealth.offsiteList(req.params.bakery, req.params.site)[0];
  if (!latest) return res.status(404).json({ error: 'No backup from this shop has reached the cloud yet' });
  log.info('hub', `${req.user.name} downloaded ${latest.name} of bakery ${Number(req.params.bakery)} site ${Number(req.params.site)}`);
  res.download(join(hubHealth.folder(req.params.bakery, req.params.site), latest.name), latest.name);
});
app.get('/api/hub/counts', billing(async req => ({ counts: await hubLists.counts(today(), can(req.user, 'admin')), modules: MODULES, packages: PACKAGES, store: hubStore.kind, backup: hubBackupState() })));
app.get('/api/hub/list/:name', billing(req => hubLists.list(req.params.name, req.query, forOperator(req))));
app.get('/api/hub/bakeries/:id/summary', billing(req => hubLists.bakery(req.params.id, forOperator(req))));
app.get('/api/hub/bakeries/:id/shops', billing(async req => ({ sites: (await (await hubStore.forBakery(req.params.id)).sites()).map(x => ({ ...x, minutes_ago: minutesSince(x.last_batch_at) })) })));
app.get('/api/hub/bakeries/:id/logins', billing(async req => ({ logins: await hubAccounts.logins((await hubStore.forBakery(req.params.id)).bakery.id) })));
app.get('/api/hub/bakeries/:id/day', billing(async req => {
  const date = isDate(req.query.date) ? req.query.date : today(), view = await hubStore.forBakery(req.params.id);
  return { date, sites: await view.sites(), figures: await view.figures(date) };
}));
app.get('/api/hub/bakeries/:id/whatsapp', billing(async req => {
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(req.query.month) ? req.query.month : today().slice(0, 7), view = await hubStore.forBakery(req.params.id);
  return { month, sites: await view.sites(), rows: await view.whatsapp(month) };
}));
app.get('/api/hub/billing/settings', billing(async () => ({ settings: await hubBilling.settings(), states: STATES })));
app.post('/api/hub/billing/settings', billing(req => hubBilling.saveSettings(req.body, req.user.name)));
app.get('/api/hub/bakeries/:id/billing', billing(async req => ({ profile: await hubBilling.profile(req.params.id), suggest: await hubBilling.suggest(req.params.id), invoices: await hubBilling.list(req.params.id), states: STATES })));
app.post('/api/hub/bakeries/:id/billing', billing(req => hubBilling.saveProfile(req.params.id, req.body, req.user.name)));
app.post('/api/hub/bakeries/:id/invoices/preview', billing(async req => { const { marks, ...d } = await hubBilling.draft(req.params.id, invoiceOpts(req.body)); return d; }));
app.post('/api/hub/bakeries/:id/invoices', billing(async req => {
  const inv = await hubBilling.issue(req.params.id, invoiceOpts(req.body), req.user.name);
  log.info('hub', `${req.user.name} issued ${inv.invoice_no} to bakery ${inv.bakery_id} for ${inv.total}`);
  return inv;
}));
app.get('/api/hub/invoices/:id', billing(async req => { const inv = await hubBilling.get(req.params.id); return { ...inv, html: invoiceHtml(inv) }; }));
app.post('/api/hub/invoices/:id/paid', billing(req => hubBilling.markPaid(req.params.id, { date: req.body.date, ref: req.body.ref })));
app.post('/api/hub/invoices/:id/cancel', billing(req => hubBilling.cancel(req.params.id, req.body.reason)));
// The bakery's owner sees its own invoices only; head-office viewers do not see money owed to BakeWise.
app.get('/api/cloud/invoices', cloudOwner(req => hubBilling.list(req.cloud.bakery_id)));
app.get('/api/cloud/invoices/:id', cloudOwner(async req => { const inv = await hubBilling.get(req.params.id, req.cloud.bakery_id); return { ...inv, html: invoiceHtml(inv) }; }));

app.post('/api/hub/bakeries/:id/logins/:uid/reset', h(req => {
  need(HUB, 'Head-office logins are on the BakeWise cloud');
  return hubAccounts.resetLogin(req.params.id, req.params.uid).catch(refusal);
}));

// R142: the shop's numbered migrations run last, once every module has made its tables. A backup first when a new
// one runs on a database with bills in it.
// The report builder, for scripts/money-snapshot.mjs (the before-and-after check while the big files are split).
// What the features moved in Sprint 5 still take from this file (each feature's deps.js).
useCakesDeps({ gstRateOrNull, lineTaxes, notify, phoneDigits });
useOrdersDeps({ DUE_MSG, businessDateOf, componentLines, consumeRecipes, kotRow, lineTaxes, makeKots, moveStock, notify, phoneDigits, priceBundle, priceChoice, wholesaleOutlet, wholesalePricing, wholesaleViolations });
useBillingDeps({ DUE_MSG, businessDateOf, componentLines, consumeRecipes, makeKots, moveStock, notify, phoneDigits, termsDays });
usePaymentsDeps({ DUE_MSG, componentLines, lineTaxes, moveStock, notify, outside, rateLimit, waQueued, wholesalePricing, wholesaleViolations });
useDayCloseDeps({ moveStock, stockChange });

export { buildReport, REPORTS };
export const schema = migrateShop(db, { backup: () => backupNow(db, getSettings(), 'migration') });

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

export function startServer() {
  return app.listen(PORT, HOST, () => runContext({}, () => {
  log.info('server', `BakeWise POS running at http://localhost:${PORT}`);
  pruneLogs();
  setInterval(() => pruneLogs(), 86_400_000).unref();
  backupIfDue(db, getSettings());
  setInterval(() => runContext({},() => backupIfDue(db, getSettings())), 60 * 1000);
  // The cloud is not a till: no standing orders, report emails or reminders of its own (R127).
  if (HUB) {
    setInterval(() => runContext({}, () => hubHealth.check().catch(e => log.error('alerts', e.message))), 30_000).unref();   // R132
    if (hubDb.kind !== 'pg') return;
    const nightly = () => backupCloudIfDue(hubDb, [backupsDir, process.env.BACKUP_DIR].filter(Boolean), getSettings());
    nightly();
    setInterval(() => runContext({}, nightly), 60 * 1000);
    return;
  }
  siteSync.start();
  autoGenerate();
  setInterval(() => runContext({},autoGenerate), 30 * 60 * 1000);
  runDueReports();
  setInterval(() => runContext({},runDueReports), 60 * 1000);
  setInterval(() => runContext({},() => { try { waReminders(); } catch (e) { log.error('whatsapp', `reminders: ${e.message}`); } }), 60 * 1000);
  waFlush().catch(e => log.error('jobs', e.message));
  setInterval(() => runContext({}, () => outside.runDue().catch(e => log.error('jobs', e.message))), 15 * 1000);   // R137
}));
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  // A crash is written down before the app stops; the startup task (or start.cmd) starts it again.
  process.on('uncaughtException', e => { log.error('server', e); process.exit(1); });
  process.on('unhandledRejection', e => log.error('server', e instanceof Error ? e : String(e)));
  startServer();
}
