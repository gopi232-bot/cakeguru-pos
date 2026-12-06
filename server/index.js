import express from 'express';
import { contextMiddleware,requestContext,runContext } from './platform/context.js';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { connect as netConnect } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import nodemailer from 'nodemailer';
import QRCode from 'qrcode';
import { backupFile, backupIfDue, backupNow, drills, hooks as backupHooks, lastDrill, listBackups, restoreDrill, status as backupStatus } from './backup.js';
import { checkPin, createDeviceCode, db, getSettings, hashPin, normLogin, pinKey, setPassword, sha256, tx, uploadsDir } from './db.js';
import { backupsDir, dataDir } from './paths.js';
import { registerFinanceWorkspace } from './finance-workspace.js';
import { proxyTrust } from './platform/proxy.js';
import { bakeryCode, createModules, MODULES, PACKAGES, packageLabel, packageOf, ROLE_MODULES } from './modules.js';
import { createSiteSync } from './sync-site.js';
import { createHubStore, minutesSince, registerHubRoutes, WA_INCLUDED } from './sync-hub.js';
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
import { createLockouts } from './lockouts.js';
import { migrateCloud, migrateShop } from './migrate.js';
// Sprint 4: shared helpers live in server/lib/.
import { h, HttpError, need, readCookie, setCookie, tooBig, UPLOAD_LIMITS } from './lib/http.js';
import { addDaysStr, fmtShort, isDate, minutesBetween, nowLocal, today, weekdayOf } from './lib/dates.js';
import { r3, r4, round2, toRupee } from './lib/money.js';
import { cleanText, escHtml } from './lib/text.js';
// Sprints 4 to 6: features in their own folders (server/features/*/README.md).
import { registerSettings } from './features/settings/routes.js';
import { registerOutlets } from './features/outlets/routes.js';
import { activeOutlet, outletById } from './features/outlets/service.js';
import { registerAccess } from './features/staff/access.js';
import { registerSignIn, registerStaff } from './features/staff/routes.js';
import { BILLING_RIGHTS, billingBarred, can, canDash, hasRight, parseRights, permsOf, PERM_LABEL, RIGHT_GROUPS, RIGHT_KEYS, RIGHT_LABEL, ROLE_PERMS, ROLE_RIGHTS, ROLES, roleRights, rightsOf, rolesOf } from './features/staff/rights.js';
import { deviceOf, deviceTrusted, DEVICE_MSG, endDashSessions, findUserByPin, lockouts, pinGuard, pinResult, setPasswordOr400, setPin, userView } from './features/staff/sign-in.js';
import { auditStaff, clockAction, clockStatus, entryHours } from './features/staff/staff.js';
import { KOT_REPORTS, kotReport, REPORT_GROUP } from './features/reports/groups.js';
import { registerReports } from './features/reports/routes.js';
import { buildReport, renderReportCsv, renderReportHtml, REPORTS, reportXlsx, sendXlsx } from './features/reports/service.js';
import { builders } from './features/reports/queries/index.js';
import { col, isInterState, ncol, outletSql, resolveRange, sum } from './lib/report-filters.js';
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

// ---------- Custom cake configuration ----------
const LISTS = ['flavor', 'filling', 'frosting', 'decoration'];

function cakeConfig(includeInactive = false) {
  const templates = db.prepare(`SELECT * FROM cake_templates ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY sort, id`).all();
  const sizes = db.prepare('SELECT * FROM cake_sizes ORDER BY sort, id').all();
  const excl = db.prepare('SELECT * FROM cake_size_exclusions').all();
  for (const s of sizes) s.excluded = excl.filter(e => e.size_id === s.id).map(e => e.selection_id);
  for (const t of templates) t.sizes = sizes.filter(s => s.template_id === t.id);
  const selections = db.prepare(`SELECT * FROM cake_selections ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY list, sort, id`).all();
  return { templates, selections };
}
app.get('/api/cake-config', h(req => cakeConfig(req.query.all === '1')));

app.post('/api/cake-templates', h(req => {
  const name = String(req.body.name || '').trim();
  need(name, 'Name is required');
  const sort = db.prepare('SELECT COALESCE(MAX(sort),0) + 1 AS n FROM cake_templates').get().n;
  const r = db.prepare('INSERT INTO cake_templates (name, allow_tiers, sort) VALUES (?, ?, ?)').run(name, req.body.allow_tiers ? 1 : 0, sort);
  return db.prepare('SELECT * FROM cake_templates WHERE id = ?').get(r.lastInsertRowid);
}));
app.put('/api/cake-templates/:id', h(req => {
  const name = String(req.body.name || '').trim();
  need(name, 'Name is required');
  db.prepare('UPDATE cake_templates SET name = ?, allow_tiers = ?, active = ?, department_id = ?, lead_days = ? WHERE id = ?')
    .run(name, req.body.allow_tiers ? 1 : 0, req.body.active === false ? 0 : 1, Number(req.body.department_id) || null,
      Math.max(0, Math.round(Number(req.body.lead_days) || 0)), req.params.id);
  if ('gst_rate' in req.body) db.prepare('UPDATE cake_templates SET gst_rate = ?, hsn = ? WHERE id = ?')
    .run(gstRateOrNull(req.body.gst_rate), String(req.body.hsn || '').trim() || null, req.params.id);
  return db.prepare('SELECT * FROM cake_templates WHERE id = ?').get(req.params.id);
}));
app.delete('/api/cake-templates/:id', h(req => {
  db.prepare('DELETE FROM cake_templates WHERE id = ?').run(req.params.id);
  return { ok: true };
}));

const sizeValues = b => {
  const name = String(b.name || '').trim();
  need(name, 'Size name is required');
  const layers = Math.round(Number(b.layers));
  need(layers >= 1 && layers <= 12, 'Layers must be between 1 and 12');
  return [name, round2(b.price), b.servings ? Number(b.servings) : null, layers,
    b.extra_layer_price === '' || b.extra_layer_price == null ? null : round2(b.extra_layer_price)];
};
app.post('/api/cake-sizes', h(req => {
  need(db.prepare('SELECT 1 FROM cake_templates WHERE id = ?').get(req.body.template_id), 'Unknown template');
  const sort = db.prepare('SELECT COALESCE(MAX(sort),0) + 1 AS n FROM cake_sizes WHERE template_id = ?').get(req.body.template_id).n;
  const r = db.prepare('INSERT INTO cake_sizes (template_id, name, price, servings, layers, extra_layer_price, sort) VALUES (?,?,?,?,?,?,?)')
    .run(req.body.template_id, ...sizeValues(req.body), sort);
  return db.prepare('SELECT * FROM cake_sizes WHERE id = ?').get(r.lastInsertRowid);
}));
app.put('/api/cake-sizes/:id', h(req => {
  db.prepare('UPDATE cake_sizes SET name=?, price=?, servings=?, layers=?, extra_layer_price=? WHERE id = ?')
    .run(...sizeValues(req.body), req.params.id);
  return db.prepare('SELECT * FROM cake_sizes WHERE id = ?').get(req.params.id);
}));
app.put('/api/cake-sizes/:id/exclusions', h(req => {
  const ids = (Array.isArray(req.body.selection_ids) ? req.body.selection_ids : []).map(Number).filter(Boolean);
  tx(() => {
    db.prepare('DELETE FROM cake_size_exclusions WHERE size_id = ?').run(req.params.id);
    const ins = db.prepare('INSERT OR IGNORE INTO cake_size_exclusions (size_id, selection_id) VALUES (?, ?)');
    for (const id of ids) ins.run(req.params.id, id);
  });
  return { ok: true };
}));
app.delete('/api/cake-sizes/:id', h(req => {
  db.prepare('DELETE FROM cake_sizes WHERE id = ?').run(req.params.id);
  return { ok: true };
}));

app.post('/api/cake-selections', h(req => {
  const name = String(req.body.name || '').trim();
  need(LISTS.includes(req.body.list), 'Invalid list');
  need(name, 'Name is required');
  const sort = db.prepare('SELECT COALESCE(MAX(sort),0) + 1 AS n FROM cake_selections WHERE list = ?').get(req.body.list).n;
  const r = db.prepare('INSERT INTO cake_selections (list, name, price, sort) VALUES (?,?,?,?)').run(req.body.list, name, round2(req.body.price), sort);
  return db.prepare('SELECT * FROM cake_selections WHERE id = ?').get(r.lastInsertRowid);
}));
app.put('/api/cake-selections/:id', h(req => {
  const name = String(req.body.name || '').trim();
  need(name, 'Name is required');
  db.prepare('UPDATE cake_selections SET name = ?, price = ?, active = ? WHERE id = ?')
    .run(name, round2(req.body.price), req.body.active === false ? 0 : 1, req.params.id);
  return db.prepare('SELECT * FROM cake_selections WHERE id = ?').get(req.params.id);
}));
app.post('/api/cake-selections/reorder', h(req => {
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).map(Number);
  const up = db.prepare('UPDATE cake_selections SET sort = ? WHERE id = ?');
  tx(() => ids.forEach((id, i) => up.run(i, id)));
  return { ok: true };
}));
app.delete('/api/cake-selections/:id', h(req => {
  // Old orders keep their names in JSON, so deleting a pick-list entry is safe.
  db.prepare('DELETE FROM cake_selections WHERE id = ?').run(req.params.id);
  return { ok: true };
}));

// Prices a cake from its spec so the till can't drift from the configured matrix.
// Spec: { tiers: [{ size_id, layers: [{id}], fillings: [{id}], frosting: {id}, decorations: [{id}] }], decorations: [{id}] }
function priceCake(d) {
  need(Array.isArray(d.tiers) && d.tiers.length, 'Cake has no tiers');
  const sel = new Map(db.prepare('SELECT * FROM cake_selections').all().map(s => [s.id, s]));
  const getSel = (pick, list, label) => {
    const s = sel.get(Number(pick?.id));
    need(s && s.list === list, `Unknown ${label}`);
    return s;
  };
  let total = 0, servings = 0;
  for (const [i, t] of d.tiers.entries()) {
    const size = db.prepare('SELECT * FROM cake_sizes WHERE id = ?').get(t.size_id);
    need(size, `Tier ${i + 1}: unknown size`);
    const excluded = new Set(db.prepare('SELECT selection_id FROM cake_size_exclusions WHERE size_id = ?').all(size.id).map(r => r.selection_id));
    const layers = Array.isArray(t.layers) ? t.layers : [];
    need(layers.length >= size.layers, `Tier ${i + 1}: ${size.name} needs ${size.layers} layers`);
    const extra = layers.length - size.layers;
    if (extra > 0) need(size.extra_layer_price != null, `Tier ${i + 1}: extra layers aren't offered for ${size.name}`);
    const fillings = Array.isArray(t.fillings) ? t.fillings : [];
    need(fillings.length === layers.length - 1, `Tier ${i + 1}: needs ${layers.length - 1} fillings`);
    let tier = size.price + extra * (size.extra_layer_price || 0);
    const charged = new Set();
    const charge = s => {
      need(!excluded.has(s.id), `${s.name} isn't available in ${size.name}`);
      if (!charged.has(s.id)) { charged.add(s.id); tier += s.price; }
    };
    layers.forEach(l => charge(getSel(l, 'flavor', 'flavour')));
    fillings.forEach(f => charge(getSel(f, 'filling', 'filling')));
    charge(getSel(t.frosting, 'frosting', 'frosting'));
    (t.decorations || []).forEach(x => { tier += getSel(x, 'decoration', 'decoration').price; });
    total += tier;
    servings += size.servings || 0;
  }
  (d.decorations || []).forEach(x => { total += getSel(x, 'decoration', 'decoration').price; });
  return { price: round2(total), servings };
}
app.post('/api/cake-price', h(req => priceCake(req.body || {})));

// R140: upload limits are in server/lib/http.js (UPLOAD_LIMITS, tooBig).
export { UPLOAD_LIMITS, lockouts };

// Voice notes for decorators, recorded in the browser (WebM/Ogg on Chrome and Android, MP4 on iPhone).
const AUDIO_TYPES = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' };
app.post('/api/uploads/audio', h(req => {
  const m = /^data:(audio\/[a-z0-9]+)(?:;[^,;]*)*;base64,(.+)$/.exec(String(req.body.data_url || ''));
  need(m && AUDIO_TYPES[m[1]], 'Upload a voice recording (WebM, Ogg, MP4, MP3 or WAV)');
  const buf = Buffer.from(m[2], 'base64');
  tooBig(buf, 'voice', 'A voice note (about 3 minutes)');
  const file = `${randomUUID()}.${AUDIO_TYPES[m[1]]}`;
  writeFileSync(join(uploadsDir, file), buf);
  return { url: `/uploads/${file}` };
}));

// ---------- Photo uploads (inspiration / print images) ----------
const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const saveImage = dataUrl => {
  const m = /^data:(image\/[a-z]+);base64,(.+)$/.exec(String(dataUrl || ''));
  need(m && IMAGE_TYPES[m[1]], 'Upload a JPEG, PNG or WebP image');
  const buf = Buffer.from(m[2], 'base64');
  tooBig(buf, 'photo', 'A photo');
  const file = `${randomUUID()}.${IMAGE_TYPES[m[1]]}`;
  writeFileSync(join(uploadsDir, file), buf);
  return `/uploads/${file}`;
};
app.post('/api/uploads', h(req => ({ url: saveImage(req.body.data_url) })));

// ---------- Seasons & closures ----------
const rangeValues = b => {
  const name = String(b.name || '').trim();
  need(name, 'Name is required');
  need(isDate(b.start_date) && isDate(b.end_date), 'Pick start and end dates');
  need(b.start_date <= b.end_date, 'End date is before the start date');
  return [name, b.start_date, b.end_date];
};
for (const table of ['seasons', 'closures']) {
  app.get(`/api/${table}`, h(() => db.prepare(`SELECT * FROM ${table} ORDER BY start_date`).all()));
  app.post(`/api/${table}`, h(req => {
    const r = db.prepare(`INSERT INTO ${table} (name, start_date, end_date) VALUES (?, ?, ?)`).run(...rangeValues(req.body));
    return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(r.lastInsertRowid);
  }));
  app.put(`/api/${table}/:id`, h(req => {
    db.prepare(`UPDATE ${table} SET name = ?, start_date = ?, end_date = ? WHERE id = ?`).run(...rangeValues(req.body), req.params.id);
    return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(req.params.id);
  }));
  app.delete(`/api/${table}/:id`, h(req => {
    db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(req.params.id);
    return { ok: true };
  }));
}

// ---------- Order rules ----------
// Returns the reasons an order can't be taken as-is. Staff can still take it with a manager PIN.
const WEEKDAY_NAMES = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

function closedReason(date, s = getSettings()) {
  const closedDays = String(s.closed_weekdays || '').split(',').filter(x => x !== '').map(Number);
  if (closedDays.includes(weekdayOf(date))) return `We're closed on ${WEEKDAY_NAMES[weekdayOf(date)]}`;
  const c = db.prepare('SELECT name FROM closures WHERE ? BETWEEN start_date AND end_date').get(date);
  return c ? `${fmtShort(date)} is closed: ${c.name}` : null;
}

function orderRules({ type, pickup_date, items }) {
  const s = getSettings();
  const violations = [];
  const now = today();
  const date = type === 'sale' ? now : pickup_date;
  if (!isDate(date)) return { violations, earliest: null };

  // Lead time: the longest notice any item needs. Bundles need their own and their contents'.
  let lead = 0;
  const leadOf = [];
  const tplLead = new Map(db.prepare('SELECT id, name, lead_days FROM cake_templates').all().map(t => [t.id, t]));
  const prodStmt = db.prepare('SELECT id, name, lead_days FROM products WHERE id = ?');
  const seasonStmt = db.prepare('SELECT s.* FROM seasons s JOIN product_seasons ps ON ps.season_id = s.id WHERE ps.product_id = ?');
  const checked = new Set();
  const consider = (pid, label) => {
    if (!pid || checked.has(pid)) return;
    checked.add(pid);
    const p = prodStmt.get(pid);
    if (!p) return;
    if (p.lead_days > lead) lead = p.lead_days;
    if (p.lead_days) leadOf.push([p.name, p.lead_days]);
    const seasons = seasonStmt.all(pid);
    if (seasons.length && !seasons.some(x => date >= x.start_date && date <= x.end_date)) {
      violations.push(`${label || p.name} is only available ${seasons.map(x => `${fmtShort(x.start_date)} – ${fmtShort(x.end_date)}`).join(' or ')}`);
    }
  };
  for (const it of items || []) {
    const d = it.details;
    if (d?.kind === 'cake') {
      const t = tplLead.get(Number(d.template_id));
      if (t?.lead_days) { leadOf.push([`${t.name}`, t.lead_days]); lead = Math.max(lead, t.lead_days); }
    }
    consider(Number(it.product_id) || null, it.name);
    for (const c of componentLines([it])) consider(c.product_id);
  }

  if (type !== 'sale') {
    const closed = closedReason(date, s);
    if (closed) violations.push(closed);
    if (lead > 0 && date < addDaysStr(now, lead)) {
      const worst = leadOf.filter(([, n]) => n === lead).map(([nm]) => nm).join(', ');
      violations.push(`${worst} need${leadOf.length === 1 ? 's' : ''} ${lead} day${lead > 1 ? 's' : ''}' notice`);
    }
    const cutoff = String(s.next_day_cutoff || '');
    const hhmm = new Date().toTimeString().slice(0, 5);
    if (type === 'order' && /^\d{2}:\d{2}$/.test(cutoff) && date === addDaysStr(now, 1) && hhmm >= cutoff) violations.push(`Orders for tomorrow close at ${cutoff}`);
  }

  // Earliest pickup that satisfies lead time, cutoff and closures (seasons are listed separately).
  let earliest = addDaysStr(now, lead);
  const cutoff = String(s.next_day_cutoff || '');
  if (/^\d{2}:\d{2}$/.test(cutoff) && new Date().toTimeString().slice(0, 5) >= cutoff && earliest <= addDaysStr(now, 1)) earliest = addDaysStr(now, 2);
  for (let i = 0; i < 60 && closedReason(earliest, s); i++) earliest = addDaysStr(earliest, 1);
  return { violations, earliest, lead };
}

function managerOk(pin) {
  const u = findUserByPin(pin);
  if (!u || !can(u, 'approve')) return false;
  requestContext().approver = u.name;
  return true;
}
// Throws a 409 listing the problems unless a valid manager PIN came with the request.
function enforceRules(violations, pin) {
  if (!violations.length) return null;
  if (pin) {
    need(managerOk(pin), 'Wrong manager PIN');
    return violations.join('; ');
  }
  throw new HttpError(409, violations[0], { code: 'RULES', violations });
}

app.post('/api/check-order', h(req => orderRules(req.body || {})));

// ---------- Discount codes (owner only; the till lists the active ones) ----------
// A mobile number: 10 digits starting 6-9, with any +91 / 0 prefix and spaces removed.
function mobileOf(v) {
  const d = phoneDigits(v).replace(/^0(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}
function discountCodeBody(b) {
  const code = String(b.code || '').trim().toUpperCase();
  need(/^[A-Z0-9_-]{2,20}$/.test(code), 'The code needs 2 to 20 letters or digits');
  const kind = ['flat', 'bogo'].includes(b.kind) ? b.kind : 'pct';
  const pct = kind === 'pct' ? round2(b.pct) : 0, amount = kind === 'flat' ? round2(b.amount) : null;
  if (kind === 'pct') need(pct > 0 && pct <= 100, 'The discount must be more than 0% and at most 100%');
  else if (kind === 'flat') need(amount > 0, 'Enter the amount off');
  let productId = null, buy = null, get = null;
  if (kind === 'bogo') {
    productId = Number(b.product_id) || null;
    need(productId && db.prepare('SELECT 1 FROM products WHERE id = ?').get(productId), 'Choose the item the offer is on');
    buy = Math.round(Number(b.buy_qty)); get = Math.round(Number(b.get_qty));
    need(buy >= 1 && buy <= 20 && get >= 1 && get <= 20, 'Buy and get must be 1 to 20');
  }
  const minBill = Number(b.min_bill) > 0 ? round2(b.min_bill) : null;
  // Offers that apply by themselves can't ask for a staff mobile.
  const auto = b.auto && !b.needs_mobile ? 1 : 0;
  return [code, cleanText(b.name, 60) || code, pct, b.needs_mobile ? 1 : 0, b.active === false || b.active === 0 ? 0 : 1, kind, amount, auto, minBill, productId, buy, get];
}
app.get('/api/discount-codes', h(req => db.prepare(`SELECT * FROM discount_codes ${req.query.all === '1' ? '' : 'WHERE active = 1'} ORDER BY active DESC, code`).all()));
app.post('/api/discount-codes', h(req => {
  const v = discountCodeBody(req.body || {});
  need(!db.prepare('SELECT 1 FROM discount_codes WHERE code = ?').get(v[0]), `There is already a code ${v[0]}`);
  const r = db.prepare('INSERT INTO discount_codes (code, name, pct, needs_mobile, active, kind, amount, auto, min_bill, product_id, buy_qty, get_qty) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(...v);
  return db.prepare('SELECT * FROM discount_codes WHERE id = ?').get(r.lastInsertRowid);
}));
app.put('/api/discount-codes/:id', h(req => {
  const v = discountCodeBody(req.body || {});
  need(db.prepare('SELECT 1 FROM discount_codes WHERE id = ?').get(req.params.id), 'Unknown discount code');
  need(!db.prepare('SELECT 1 FROM discount_codes WHERE code = ? AND id != ?').get(v[0], req.params.id), `There is already a code ${v[0]}`);
  db.prepare('UPDATE discount_codes SET code = ?, name = ?, pct = ?, needs_mobile = ?, active = ?, kind = ?, amount = ?, auto = ?, min_bill = ?, product_id = ?, buy_qty = ?, get_qty = ? WHERE id = ?').run(...v, req.params.id);
  return db.prepare('SELECT * FROM discount_codes WHERE id = ?').get(req.params.id);
}));
app.get('/api/calendar', h(req => {
  // Closed days in the next N days, so the date picker can warn up front.
  const days = Math.min(120, Number(req.query.days) || 60);
  const out = [];
  for (let i = 0; i < days; i++) {
    const d = addDaysStr(today(), i);
    const why = closedReason(d);
    if (why) out.push({ date: d, reason: why });
  }
  return out;
}));
app.post('/api/manager-check', h(req => {
  pinGuard(req);
  const ok = managerOk(req.body.pin);
  pinResult(req, ok);
  if (ok) return { ok, name: requestContext().approver };
  const who = findUserByPin(req.body.pin);
  return { ok: false, error: who ? `${who.name} isn't a manager` : 'Wrong PIN' };
}));

// ---------- Cake order form ----------
// One form takes the whole cake order: flavour rows (price per unit × quantity), cake type, message, design photos
// or album picks, guest and chef instructions, voice notes, add-ons, the guest, delivery and the advance.
// Prices always come from the flavour and add-on lists here, never from the till.
const CAKE_UOMS = ['kg', 'lb', 'Half Sheet', 'Full Sheet', 'ltr', 'Nos', 'pcs'];
const CAKE_TYPES = ['Regular', 'Vegan'];   // eggless is chosen per flavour (R17a)
const ADDON_CHARGES = ['fixed', 'per_unit', 'dynamic'];
const qty3 = v => Math.round(Number(v) * 1000) / 1000;
const isTime = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));
const uploadUrl = (v, exts) => (new RegExp(`^/uploads/[\\w-]+\\.(${exts})$`).test(String(v || '')) ? String(v) : null);

app.get('/api/cake-menu', h(req => {
  const all = req.query.all === '1' && can(req.user, 'manage');
  const act = all ? '' : 'WHERE active = 1';
  return {
    flavours: db.prepare(`SELECT * FROM cake_flavours ${act} ORDER BY sort, name COLLATE NOCASE`).all(),
    addons: db.prepare(`SELECT * FROM cake_addons ${act} ORDER BY sort, name COLLATE NOCASE`).all(),
    album: db.prepare(`SELECT * FROM cake_album ${act} ORDER BY category COLLATE NOCASE, id DESC`).all(),
    uoms: CAKE_UOMS, types: CAKE_TYPES,
    // Who can be named as having taken the order: everyone who sells, grouped by their home outlet.
    staff: db.prepare('SELECT id, name, roles, home_outlet FROM users WHERE active = 1 ORDER BY name COLLATE NOCASE').all()
      .filter(u => can(u, 'sell')).map(u => ({ id: u.id, name: u.name, outlet_id: u.home_outlet })),
  };
}));

const cakeMenuTables = {
  'cake-flavours': { table: 'cake_flavours', body: b => {
    const name = cleanText(b.name, 80);
    need(name, 'Enter the flavour, e.g. Black Forest');
    const price = round2(b.price);
    need(price >= 0, 'Enter the price per unit');
    const eggless = b.eggless_price === '' || b.eggless_price == null ? null : round2(b.eggless_price);
    need(eggless === null || eggless >= 0, 'Enter the eggless price, or leave it empty if it is not made eggless');
    return { name, price, eggless_price: eggless, active: b.active === false || b.active === 0 ? 0 : 1 };
  } },
  'cake-addons': { table: 'cake_addons', body: b => {
    const name = cleanText(b.name, 80);
    need(name, 'Enter the add-on name');
    need(ADDON_CHARGES.includes(b.charge), 'Choose how it is charged');
    const price = round2(b.price || 0);
    need(price >= 0, "The price can't be negative");
    need(b.charge === 'dynamic' || price > 0, 'Enter the price');
    const gst = round2(b.gst_rate ?? 5);
    need(gst >= 0 && gst <= 28, 'GST must be between 0 and 28%');
    return { name, charge: b.charge, price, unit: CAKE_UOMS.includes(b.unit) ? b.unit : null, gst_rate: gst, active: b.active === false || b.active === 0 ? 0 : 1 };
  } },
  'cake-album': { table: 'cake_album', body: b => {
    const photo = uploadUrl(b.photo, 'jpg|png|webp');
    need(photo, 'Add a photo of the design');
    return { photo, category: cleanText(b.category, 60), name: cleanText(b.name, 80), active: b.active === false || b.active === 0 ? 0 : 1 };
  } },
};
for (const [path, { table, body }] of Object.entries(cakeMenuTables)) {
  app.post(`/api/${path}`, h(req => {
    const v = body(req.body || {});
    const r = db.prepare(`INSERT INTO ${table} (${Object.keys(v).join(', ')}) VALUES (${Object.keys(v).map(() => '?').join(', ')})`).run(...Object.values(v));
    return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(r.lastInsertRowid);
  }));
  app.put(`/api/${path}/:id`, h(req => {
    need(db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(req.params.id), 'Not found');
    const v = body(req.body || {});
    db.prepare(`UPDATE ${table} SET ${Object.keys(v).map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(v), req.params.id);
    return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(req.params.id);
  }));
  // Orders keep their own copy of names and prices, so deleting from a list is safe.
  app.delete(`/api/${path}/:id`, h(req => {
    db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(req.params.id);
    return { ok: true };
  }));
}

// The cake and its add-ons as order lines, priced from the lists.
function cakeItems(b) {
  const flav = new Map(db.prepare('SELECT * FROM cake_flavours WHERE active = 1').all().map(f => [f.id, f]));
  const rows = (Array.isArray(b.flavours) ? b.flavours : []).filter(r => r && r.flavour_id);
  need(rows.length, 'Pick at least one flavour');
  const flavours = rows.map((r, i) => {
    const f = flav.get(Number(r.flavour_id));
    need(f, `Flavour ${i + 1} isn't on the flavour list`);
    const qty = qty3(r.qty);
    need(qty > 0 && qty <= 1000, `${f.name}: enter the quantity`);
    // R17a: Egg or Eggless per flavour, each at its own rate; the booked rate stays with the order (R21).
    const eggless = r.eggless === true;
    need(!eggless || f.eggless_price != null, `${f.name} isn't made eggless. Choose Egg, or ask a manager to set its eggless price`);
    const price = eggless ? f.eggless_price : f.price;
    return { id: f.id, name: eggless ? `${f.name} · Eggless` : f.name, eggless, qty, uom: CAKE_UOMS.includes(r.uom) ? r.uom : 'kg', price, amount: round2(qty * price) };
  });
  const weight = qty3(flavours.reduce((s, f) => s + f.qty, 0));
  need(CAKE_TYPES.includes(b.cake_type), 'Choose the cake type: Regular or Vegan');
  const egglessRows = flavours.filter(f => f.eggless).length;
  const cakeType = b.cake_type === 'Vegan' ? 'Vegan' : !egglessRows ? 'Regular' : egglessRows === flavours.length ? 'Eggless' : 'Egg + eggless';
  const photos = (Array.isArray(b.photos) ? b.photos : []).map(u => uploadUrl(u, 'jpg|png|webp')).filter(Boolean).slice(0, 6);
  const albumIds = (Array.isArray(b.album_ids) ? b.album_ids : []).map(Number).slice(0, 6);
  const album = albumIds.map(id => db.prepare('SELECT id, category, name, photo FROM cake_album WHERE id = ?').get(id)).filter(Boolean);
  const voice = (Array.isArray(b.voice_notes) ? b.voice_notes : []).slice(0, 3)
    .map(v => ({ url: uploadUrl(v?.url, 'webm|ogg|m4a|mp3|wav'), secs: Math.max(0, Math.round(Number(v?.secs) || 0)) })).filter(v => v.url);
  const details = {
    kind: 'cake', version: 3, flavours, weight, cake_type: cakeType,
    message: cleanText(b.message, 120), photos, album, voice_notes: voice,
    guest_note: cleanText(b.guest_note, 500), chef_note: cleanText(b.chef_note, 500),
  };
  const names = flavours.map(f => f.name);
  const items = [{ product_id: null, name: `Custom cake · ${names[0]}${names.length > 1 ? ` + ${names.length - 1} more` : ''}`, qty: 1,
    unit_price: round2(flavours.reduce((s, f) => s + f.amount, 0)), details }];
  const addons = new Map(db.prepare('SELECT * FROM cake_addons WHERE active = 1').all().map(a => [a.id, a]));
  for (const a of Array.isArray(b.addons) ? b.addons : []) {
    const x = addons.get(Number(a?.addon_id));
    need(x, "An add-on isn't on the list any more");
    // Per-unit add-ons follow the cake's quantity (₹2000/kg on a 2 kg cake is 2 × ₹2000) unless changed.
    const qty = x.charge === 'per_unit' ? (Number(a.qty) > 0 ? qty3(a.qty) : weight) : Math.max(1, qty3(a.qty) || 1);
    const price = x.charge === 'dynamic' ? round2(a.price) : x.price;
    need(price > 0, `${x.name}: enter its price`);
    items.push({ product_id: null, name: x.name, qty, unit_price: price,
      details: { kind: 'cake_addon', addon_id: x.id, charge: x.charge, unit: x.unit, gst_rate: x.gst_rate } });
  }
  return items;
}

// R18: the kitchen always finishes 1 hour before the delivery time; nobody types it in.
const kitchenDeadline = when => new Date(Date.parse(`${when.replace(' ', 'T')}:00Z`) - 3600000).toISOString().slice(0, 16).replace('T', ' ');

// Guest, delivery and who took it, checked.
function cakeOrderFields(b) {
  const f = {
    name: cleanText(b.guest_name, 80), phone: b.guest_phone ? mobileOf(b.guest_phone) : null, email: cleanText(b.guest_email, 120) || null,
    fulfillment: b.fulfillment === 'delivery' ? 'delivery' : 'pickup',
    address: cleanText(b.delivery_address, 300) || null, delivery_note: cleanText(b.delivery_note, 300) || null,
    recipient_name: cleanText(b.recipient_name, 80) || null, recipient_phone: b.recipient_phone ? mobileOf(b.recipient_phone) : null,
    remarks: cleanText(b.remarks, 500) || null,
  };
  need(f.name && !/^walk[\s-]*in$/i.test(f.name), "Enter the guest's name");     // R10
  need(f.phone, "Enter the guest's 10-digit mobile number");
  need(!b.recipient_phone || f.recipient_phone, "Enter the recipient's 10-digit mobile number, or leave it empty");
  need(isDate(b.date) && isTime(b.time), 'Pick the delivery date and time');
  f.when = `${b.date} ${b.time}`;
  need(f.when >= nowLocal().slice(0, 16), "The delivery time can't be in the past");
  f.kitchen_by = kitchenDeadline(f.when);
  if (f.fulfillment === 'delivery') need(f.address, 'Enter the delivery address');
  f.taken_by = db.prepare('SELECT name FROM users WHERE id = ? AND active = 1').get(Number(b.order_taken_by))?.name;
  need(f.taken_by, 'Choose who took the order');
  return f;
}

// The guest's customer record: found by mobile, else created.
function cakeCustomer(f) {
  const found = f.phone && db.prepare('SELECT id, phone, email FROM customers').all().find(c => phoneDigits(c.phone) === f.phone);
  if (found) {
    if (f.email && !found.email) db.prepare('UPDATE customers SET email = ? WHERE id = ?').run(f.email, found.id);
    return found.id;
  }
  return Number(db.prepare('INSERT INTO customers (name, phone, email) VALUES (?, ?, ?)').run(f.name, f.phone, f.email).lastInsertRowid);
}
const cakeExtras = db.prepare(`UPDATE orders SET kitchen_by = ?, order_taken_by = ?, recipient_name = ?, recipient_phone = ?, delivery_note = ? WHERE id = ?`);

app.post('/api/cake-orders', h(req => {
  const b = req.body || {};
  const f = cakeOrderFields(b);
  const items = cakeItems(b);
  // The biller agrees the advance; nothing is paid here. The order waits as a quote until the cashier collects it,
  // then confirmIfDeposited moves it to the kitchen. A manager's PIN can still confirm it without the advance.
  const advance = Math.ceil(round2(b.advance || 0));   // R28
  need(advance >= 0, "The advance can't be negative");
  return loadOrder(tx(() => {
    const id = createOrder({
      type: 'order', customer_id: cakeCustomer(f), items, fulfillment: f.fulfillment, pickup_date: b.date, pickup_window: b.time,
      delivery_address: f.address, delivery_charge: b.packing_charge, discount_code: b.discount_code, discount_ref: b.discount_ref,
      payments: [], as_quote: advance > 0 && !b.override_pin, notes: f.remarks, taken_by: b.taken_by, override_pin: b.override_pin, outlet_id: b.outlet_id,
    }, { cake: true });
    db.prepare("UPDATE orders SET stage = 'punched', advance_due = ? WHERE id = ?").run(advance || null, id);
    cakeExtras.run(f.kitchen_by, f.taken_by, f.recipient_name, f.recipient_phone, f.delivery_note, id);
    return id;
  }));
}));

// Modify a cake order until the kitchen has prepared it. Payments stay; the discount code's % is applied again.
app.put('/api/cake-orders/:id', h(req => {
  const o = loadOrder(req.params.id);
  need(o.stage && ['quote', 'open'].includes(o.status), 'Only cake orders that are not prepared yet can be changed');
  const b = req.body || {};
  const f = cakeOrderFields(b);
  const lines = cakeItems(b).map(it => ({ ...it, line_total: round2(it.qty * it.unit_price), details: JSON.stringify(it.details) }));
  const subtotal = round2(lines.reduce((s, l) => s + l.line_total, 0));
  const discount = o.bill_kind === 'comp' ? subtotal : Math.min(subtotal, o.discount_flat != null ? o.discount_flat : round2(subtotal * (o.discount_pct || 0) / 100));
  const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(o.customer_id);
  const taxed = lineTaxes(lines, discount, !!cust?.tax_exempt, o.tax_inclusive === 1);
  const delivery = Math.max(0, round2(b.packing_charge));
  const { total, round_off: roundOff } = toRupee(round2(subtotal - discount + (o.tax_inclusive === 1 ? 0 : taxed.tax) + delivery));
  need(o.paid <= total + 0.001, `${o.paid} has been paid, more than the new total of ${total}. Refund the difference first`);
  const note = b.date !== o.pickup_date ? enforceRules(orderRules({ type: 'order', pickup_date: b.date, items: lines }).violations, b.override_pin) : null;
  tx(() => {
    const customerId = cakeCustomer(f);
    db.prepare('DELETE FROM order_items WHERE order_id = ?').run(o.id);
    const ins = db.prepare('INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total, details, tax_rate, tax_amount, hsn) VALUES (?,?,?,?,?,?,?,?,?,?)');
    for (const l of taxed.lines) ins.run(o.id, l.product_id, l.name, l.qty, l.unit_price, l.line_total, l.details, l.tax_rate, l.tax_amount, l.hsn);
    db.prepare(`UPDATE orders SET customer_id = ?, fulfillment = ?, pickup_date = ?, pickup_window = ?, delivery_address = ?, delivery_charge = ?,
        subtotal = ?, discount = ?, tax = ?, total = ?, notes = ?, outlet_id = COALESCE(?, outlet_id) WHERE id = ?`)
      .run(customerId, f.fulfillment, b.date, b.time, f.fulfillment === 'delivery' ? f.address : null, delivery,
        subtotal, discount, taxed.tax, total, f.remarks, activeOutlet(b.outlet_id), o.id);
    db.prepare('UPDATE orders SET round_off = ? WHERE id = ?').run(roundOff, o.id);
    cakeExtras.run(f.kitchen_by, f.taken_by, f.recipient_name, f.recipient_phone, f.delivery_note, o.id);
    const changed = [`Modified by ${b.taken_by}`, note].filter(Boolean).join('; ');
    db.prepare("UPDATE orders SET override_by = COALESCE(?, override_by), override_note = TRIM(COALESCE(override_note || '; ', '') || ?, '; ') WHERE id = ?")
      .run(note ? requestContext().approver : null, changed, o.id);
    confirmIfDeposited(o.id);
  });
  return loadOrder(o.id);
}));

// R27: once the kitchen has prepared it, the biller settles the cake and the final bill goes to the cashier.
// Settlement: the finished cake's actual weight and any add-ons put on in the kitchen. Only these change:
// each flavour keeps its booked rate, per-unit add-ons that followed the weight follow it again, existing add-ons,
// design, guest, dates and payments stay. If the advance is now more than the bill, the difference goes back.
app.post('/api/cake-orders/:id/settle', h(req => {
  const o = loadOrder(req.params.id);
  need(o.stage && o.status !== 'fulfilled', 'Only a cake order that has not been completed can be settled');
  need(o.status === 'ready', 'The kitchen has not marked this cake prepared yet');
  const b = req.body || {};
  const rows = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(o.id).map(i => ({ ...i, details: i.details ? JSON.parse(i.details) : null }));
  const cake = rows.find(i => i.details?.kind === 'cake' && Array.isArray(i.details.flavours));
  need(cake, 'This order has no custom cake to settle');
  const d = cake.details, oldWeight = Number(d.weight) || 0;
  const qtys = Array.isArray(b.weights) ? b.weights : [];
  need(qtys.length === d.flavours.length, 'Enter the final quantity for each flavour');
  const flavours = d.flavours.map((f, i) => {
    const qty = qty3(qtys[i]);
    need(qty > 0 && qty <= 1000, `${f.name}: enter the final quantity`);
    return { ...f, qty, amount: round2(qty * f.price) };
  });
  const weight = qty3(flavours.reduce((t, f) => t + f.qty, 0));
  const changes = flavours.map((f, i) => (f.qty !== d.flavours[i].qty ? `${f.name} ${d.flavours[i].qty} → ${f.qty} ${f.uom}` : null)).filter(Boolean);
  const lines = rows.map(i => {
    if (i === cake) return { ...i, unit_price: round2(flavours.reduce((t, f) => t + f.amount, 0)), details: { ...d, flavours, weight, booked_weight: d.booked_weight ?? oldWeight } };
    if (i.details?.kind === 'cake_addon' && i.details.charge === 'per_unit' && Math.abs(i.qty - oldWeight) < 0.001) return { ...i, qty: weight };
    return i;
  });
  const addons = new Map(db.prepare('SELECT * FROM cake_addons WHERE active = 1').all().map(a => [a.id, a]));
  for (const a of Array.isArray(b.addons) ? b.addons : []) {
    const x = addons.get(Number(a?.addon_id));
    need(x, "An add-on isn't on the list any more");
    const qty = x.charge === 'per_unit' ? (Number(a.qty) > 0 ? qty3(a.qty) : weight) : Math.max(1, qty3(a.qty) || 1);
    const price = x.charge === 'dynamic' ? round2(a.price) : x.price;
    need(price > 0, `${x.name}: enter its price`);
    lines.push({ product_id: null, name: x.name, qty, unit_price: price, details: { kind: 'cake_addon', addon_id: x.id, charge: x.charge, unit: x.unit, gst_rate: x.gst_rate, added_at_settlement: true } });
    changes.push(`added ${x.name}${qty !== 1 ? ` × ${qty}` : ''}`);
  }
  const priced = lines.map(l => ({ ...l, line_total: round2(l.qty * l.unit_price), details: JSON.stringify(l.details) }));
  const subtotal = round2(priced.reduce((t, l) => t + l.line_total, 0));
  const discount = o.bill_kind === 'comp' ? subtotal : Math.min(subtotal, o.discount_flat != null ? o.discount_flat : round2(subtotal * (o.discount_pct || 0) / 100));
  const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(o.customer_id);
  const taxed = lineTaxes(priced, discount, !!cust?.tax_exempt, o.tax_inclusive === 1);
  const { total, round_off: roundOff } = toRupee(round2(subtotal - discount + (o.tax_inclusive === 1 ? 0 : taxed.tax) + (Number(o.delivery_charge) || 0)));
  const excess = round2(o.paid - total);
  if (b.preview) return { subtotal, discount, tax: taxed.tax, tax_inclusive: o.tax_inclusive === 1, delivery_charge: Number(o.delivery_charge) || 0, round_off: roundOff, total, paid: o.paid, balance: Math.max(0, round2(total - o.paid)), refund: Math.max(0, excess) };
  // R24: the cashier returns it. A cashier settling says how; otherwise it waits on the cashier's list.
  if (excess > 0.009 && b.refund_method) need(['cash', 'card', 'upi', 'bank', 'other'].includes(b.refund_method), 'Choose how it goes back to the guest');
  const by = req.user?.name || b.taken_by || null;
  tx(() => {
    db.prepare('DELETE FROM order_items WHERE order_id = ?').run(o.id);
    const ins = db.prepare('INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total, details, tax_rate, tax_amount, hsn) VALUES (?,?,?,?,?,?,?,?,?,?)');
    for (const l of taxed.lines) ins.run(o.id, l.product_id, l.name, l.qty, l.unit_price, l.line_total, l.details, l.tax_rate, l.tax_amount, l.hsn);
    db.prepare('UPDATE orders SET subtotal = ?, discount = ?, tax = ?, total = ?, round_off = ? WHERE id = ?').run(subtotal, discount, taxed.tax, total, roundOff, o.id);
    if (excess > 0.009 && b.refund_method) {
      db.prepare("INSERT INTO payments (order_id, amount, method, taken_by, note) VALUES (?, ?, ?, ?, 'Refund: advance above final bill')").run(o.id, -excess, b.refund_method, by);
      db.prepare('UPDATE orders SET paid = paid - ?, refund_due = 0 WHERE id = ?').run(excess, o.id);
    } else db.prepare('UPDATE orders SET refund_due = ? WHERE id = ?').run(Math.max(0, excess), o.id);
    db.prepare("UPDATE orders SET cake_settled_at = datetime('now','localtime'), cake_settled_by = ?, cashier_pending = ? WHERE id = ?").run(by, total - o.paid > 0.009 ? 1 : 0, o.id);
    audit(o.id, 'settle', { item: changes.join('; ') || `weight ${oldWeight} kept`, old: o.total, now: total, by });
  });
  finishCake(o.id, by);
  return loadOrder(o.id);
}));

// R27: a settled pickup cake with nothing left to collect or give back is done: handed over, with its tax invoice.
// A delivery stays ready for the rider.
function finishCake(id, by) {
  const o = loadOrder(id);
  if (o.stage && o.cake_settled_at && o.status === 'ready' && o.fulfillment !== 'delivery' && o.total - o.paid <= 0.009 && !(o.refund_due > 0.009)) fulfilOrder(o, { taken_by: by });
}

// Kitchen board: what to make and by when, without prices, phone numbers or the guest's own instructions.
function kitchenCard(o) {
  const items = db.prepare('SELECT name, qty, details FROM order_items WHERE order_id = ? ORDER BY id').all(o.id).map(i => ({ ...i, details: i.details ? JSON.parse(i.details) : null }));
  return {
    id: o.id, status: o.status, stage: o.stage, outlet: outletById(o.outlet_id)?.name, kitchen_by: o.kitchen_by, pickup_date: o.pickup_date, pickup_window: o.pickup_window,
    fulfillment: o.fulfillment, guest: o.customer_name, order_taken_by: o.order_taken_by, booked_at: o.created_at, ready_at: o.ready_at, chef: o.chef, chef_at: o.chef_at, prepared_photo: o.prepared_photo,
    cakes: items.filter(i => i.details?.kind === 'cake').map(i => {
      const { guest_note, flavours, ...d } = i.details;
      return { qty: i.qty, details: { ...d, flavours: (flavours || []).map(f => ({ name: f.name, qty: f.qty, uom: f.uom })) } };
    }),
    addons: items.filter(i => i.details?.kind === 'cake_addon').map(i => ({ name: i.name, qty: i.qty, unit: i.details.unit })),
  };
}
// A confirmed cake order goes straight to the kitchen: it waits (stage 'punched') until the kitchen starts it with a
// chef ('inprocess', with the chef's name), then marks it prepared. Quotes wait for their advance.
app.get('/api/cake-kitchen', h(() => db.prepare(`SELECT o.*, c.name AS customer_name FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
    WHERE o.stage IN ('punched','inprocess') AND (o.status = 'open' OR (o.status = 'ready' AND date(o.ready_at) = ?))
    ORDER BY o.status = 'ready', o.kitchen_by, o.id`).all(today()).map(kitchenCard)));
// R26: one row per cake order delivered in the period. Late is measured against the kitchen deadline (R18).
function kitchenReportRows(p, range) {
  const now = nowLocal();
  return db.prepare(`SELECT o.*, c.name AS customer_name FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
    WHERE o.stage IS NOT NULL AND o.status NOT IN ('quote', 'cancelled') AND o.pickup_date BETWEEN ? AND ? ${outletSql(p, 'o.outlet_id')} ORDER BY o.pickup_date, o.pickup_window, o.id`).all(range.from, range.to).map(o => {
    const card = kitchenCard(o), flavours = card.cakes.flatMap(c => c.details.flavours.map(f => ({ ...f, qty: f.qty * (c.qty || 1) })));
    const late = o.kitchen_by ? Math.round((Date.parse((o.ready_at || now).replace(' ', 'T')) - Date.parse(o.kitchen_by.replace(' ', 'T'))) / 60000) : null;
    return { id: o.id, card, bill: `#${o.id}`, outlet: card.outlet || '', day: o.pickup_date, time: o.pickup_window || '', guest: card.guest || '',
      cake: flavours.map(f => `${f.qty} ${f.uom} ${f.name}`).join(', '), type: card.cakes.map(c => c.details.cake_type).filter(Boolean).join(', '), kg: round2(flavours.filter(f => f.uom === 'kg').reduce((a, f) => a + f.qty, 0)),
      state: o.status === 'fulfilled' ? 'Completed' : o.status === 'ready' ? 'Prepared' : o.stage === 'inprocess' ? 'In process' : 'Pending', chef: o.chef || '', due: o.kitchen_by || '', ready: o.ready_at || '',
      minutes: o.chef_at && o.ready_at ? Math.round(minutesBetween(o.chef_at, o.ready_at)) : null, late: late > 0 ? late : 0,
      on_time: late == null ? '' : late <= 0 ? (o.ready_at ? 'On time' : '') : o.ready_at ? 'Late' : 'Overdue' };
  }).filter(r => r.card.cakes.length);   // orders from before the cake form have no cake details to report
}
// Kitchen staff who can be given a cake.
const kitchenChefs = () => db.prepare('SELECT id, name, roles FROM users WHERE active = 1 ORDER BY name').all()
  .filter(u => rolesOf(u).includes('kitchen')).map(({ id, name }) => ({ id, name }));
// R25: the board, by delivery date. With no dates it shows today; a delayed cake stays on Delayed, whatever day it was due.
app.get('/api/cake-kitchen/board', h(req => {
  const { from, to, time_from, time_to, outlet } = req.query;
  const dated = isDate(from) || isDate(to), day = today();
  const now = db.prepare("SELECT strftime('%Y-%m-%d %H:%M', 'now', 'localtime') AS n").get().n;
  const range = ['o.pickup_date BETWEEN ? AND ?', isDate(from) ? from : '0000-00-00', isDate(to) ? to : '9999-12-31'];
  const cards = (where, ...args) => {
    const sql = ['o.stage IS NOT NULL', where], vals = [...args];
    if (/^\d\d:\d\d$/.test(String(time_from || ''))) { sql.push('o.pickup_window >= ?'); vals.push(time_from); }
    if (/^\d\d:\d\d$/.test(String(time_to || ''))) { sql.push('o.pickup_window <= ?'); vals.push(time_to); }
    if (Number(outlet)) { sql.push('o.outlet_id = ?'); vals.push(Number(outlet)); }
    return db.prepare(`SELECT o.*, c.name AS customer_name FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE ${sql.join(' AND ')} ORDER BY o.kitchen_by, o.id`).all(...vals).map(kitchenCard);
  };
  const onDay = dated ? range : ['o.pickup_date = ?', day];
  return {
    now, today: day,
    pending: cards(`o.status = 'open' AND o.stage = 'punched' AND ${onDay[0]}`, ...onDay.slice(1)),
    inprocess: cards(`o.status = 'open' AND o.stage = 'inprocess' AND ${onDay[0]}`, ...onDay.slice(1)),
    prepared: cards(`o.status IN ('ready', 'fulfilled') AND o.ready_at IS NOT NULL AND ${dated ? range[0] : '(o.pickup_date = ? OR date(o.ready_at) = ?)'}`, ...(dated ? range.slice(1) : [day, day])),
    delayed: cards(`o.status = 'open' AND o.kitchen_by < ?${dated ? ` AND ${range[0]}` : ''}`, now, ...(dated ? range.slice(1) : [])),
    future: cards(`o.status = 'open' AND o.pickup_date > ?${dated ? ` AND ${range[0]}` : ''}`, day, ...(dated ? range.slice(1) : [])),
    chefs: kitchenChefs(),
    outlets: db.prepare('SELECT id, name FROM outlets WHERE active = 1 ORDER BY sort, id').all(),
    categories: db.prepare("SELECT DISTINCT category FROM cake_album WHERE category != '' ORDER BY category COLLATE NOCASE").all().map(r => r.category),
  };
}));
app.post('/api/cake-kitchen/photo', h(req => ({ url: saveImage(req.body.data_url) })));
const kitchenOrder = id => {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  need(o && o.stage && o.status === 'open', 'This cake is not waiting in the kitchen');
  return o;
};
const setChef = (o, chef) => db.prepare("UPDATE orders SET stage = 'inprocess', chef_id = ?, chef = ?, chef_at = datetime('now','localtime') WHERE id = ?").run(chef.id, chef.name, o.id);
// R25: anyone in the kitchen starts a cake with the chef who will make it, or moves it to another chef.
app.post('/api/cake-kitchen/:id/assign', h(req => {
  const o = kitchenOrder(req.params.id);
  const chef = db.prepare('SELECT id, name, roles FROM users WHERE id = ? AND active = 1').get(Number(req.body?.chef_id));
  need(chef && rolesOf(chef).includes('kitchen'), 'Choose a kitchen staff member');
  setChef(o, chef);
  return kitchenCard(db.prepare('SELECT o.*, c.name AS customer_name FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.id = ?').get(o.id));
}));
// R25: prepared needs the photo of the finished cake. It can also go into the cake album. From here the order is with sales.
app.post('/api/cake-kitchen/:id/prepared', h(req => {
  const o = kitchenOrder(req.params.id), b = req.body || {};
  need(o.stage === 'inprocess', 'Start preparing this cake first');
  const photo = uploadUrl(b.photo, 'jpg|png|webp');
  need(photo, 'Add a photo of the finished cake');
  if (b.album) {
    const category = cleanText(b.category, 60);
    need(category, 'Choose a category for the album');
    const minQty = b.min_qty === '' || b.min_qty == null ? null : Number(b.min_qty);
    need(minQty === null || minQty > 0, 'Enter a valid minimum quantity');
    const name = kitchenCard(o).cakes.flatMap(c => c.details.flavours.map(f => f.name)).join(' + ');
    db.prepare('INSERT INTO cake_album (category, name, photo, min_qty) VALUES (?, ?, ?, ?)').run(category, cleanText(name, 80), photo, minQty);
  }
  db.prepare("UPDATE orders SET status = 'ready', ready_at = datetime('now','localtime'), prepared_photo = ? WHERE id = ?").run(photo, o.id);
  notify(o.id, 'ready');
  return { ok: true };
}));

// Dispatch: prepared deliveries with where to go and what to collect; the rider marks them delivered.
app.get('/api/dispatch', h(() => db.prepare(`SELECT o.id, o.outlet_id, o.pickup_date, o.pickup_window, o.delivery_address, o.delivery_note, o.recipient_name, o.recipient_phone,
    o.storage_spot, o.total - o.paid AS balance, c.name AS customer_name, c.phone AS customer_phone,
    (SELECT GROUP_CONCAT(CASE WHEN qty = CAST(qty AS INTEGER) THEN CAST(qty AS INTEGER) ELSE qty END || '× ' || name, ', ') FROM order_items WHERE order_id = o.id) AS summary
  FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
  WHERE o.status = 'ready' AND o.fulfillment = 'delivery' AND o.type = 'order' AND (o.stage IS NULL OR o.cake_settled_at IS NOT NULL) ORDER BY o.pickup_date, o.pickup_window, o.id`).all()
  .map(o => ({ ...o, balance: round2(o.balance), outlet: outletById(o.outlet_id)?.name }))));
app.post('/api/dispatch/:id/delivered', h(req => {
  const o = loadOrder(req.params.id);
  need(o.status === 'ready' && o.fulfillment === 'delivery', 'This delivery is not ready');
  const { id } = fulfilOrder(o, { payments: req.body.payments, taken_by: req.body.taken_by });
  return { id, ok: true };
}));

// ---------- Orders ----------
// quote: not confirmed yet (deposit short); stays off production lists until confirmed.
const STATUSES = ['quote', 'open', 'ready', 'fulfilled', 'cancelled'];

function loadOrder(id) {
  const o = db.prepare(`SELECT o.*, c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email,
      c.loyalty_member, c.loyalty_points AS customer_points, c.tax_exempt_no, c.billing_email, c.address AS customer_address, c.gstin AS customer_gstin,
      c.wallet_balance AS customer_wallet
    FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.id = ?`).get(id);
  if (!o) throw new HttpError(404, 'Order not found');
  o.items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(id)
    .map(i => ({ ...i, details: i.details ? JSON.parse(i.details) : null }));
  o.payments = db.prepare('SELECT * FROM payments WHERE order_id = ? ORDER BY id').all(id);
  o.payment_requests = db.prepare('SELECT * FROM payment_requests WHERE order_id = ? ORDER BY id DESC').all(id);
  o.kots = db.prepare('SELECT * FROM kots WHERE order_id = ? ORDER BY id').all(id).map(kotRow);
  o.kitchen_has = o.type === 'sale' && sentToKitchen(id, { tabs: true }).size > 0;   // R43
  return o;
}

const PAY_METHODS = ['cash', 'card', 'upi', 'bank', 'cheque', 'other', 'credit', 'wallet', 'gift', 'online'];
const TIP_METHODS = ['cash', 'card', 'upi', 'other'];
const cleanPayments = list => (Array.isArray(list) ? list : [])
  .map(p => ({ amount: round2(p.amount), method: String(p.method || 'cash'), ref: p.method === 'gift' ? String(p.ref || '').trim().toUpperCase() : null }))
  .filter(p => p.amount > 0)
  .map(p => { need(PAY_METHODS.includes(p.method), `Unknown payment method ${p.method}`); return p; });

function loyaltyConfig() {
  const s = getSettings();
  return {
    enabled: s.loyalty_enabled === '1',
    spendPerPoint: Number(s.loyalty_spend_per_point) || 0,
    rewardPoints: Number(s.loyalty_reward_points) || 0,
    rewardValue: Number(s.loyalty_reward_value) || 0,
  };
}

// Awards points once, when an order is fulfilled (that's when revenue is earned).
function awardPoints(orderId) {
  const o = db.prepare(`SELECT o.*, c.loyalty_member FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.id = ?`).get(orderId);
  const cfg = loyaltyConfig();
  if (!o || !o.customer_id || !o.loyalty_member || !cfg.enabled || !cfg.spendPerPoint || o.points_earned) return;
  const pts = Math.floor((o.subtotal - o.discount) / cfg.spendPerPoint);
  if (pts <= 0) return;
  db.prepare('UPDATE orders SET points_earned = ? WHERE id = ?').run(pts, o.id);
  db.prepare('UPDATE customers SET loyalty_points = loyalty_points + ? WHERE id = ?').run(pts, o.customer_id);
}

// `frozen` is an estimate being turned into its bill: its offer, approvals and total were settled when the biller made it.
function createOrder(body, { internal = false, confirmUnpaid = false, cake = false, tab = null, frozen = null } = {}) {
  const type = ['sale', 'order', 'wholesale'].includes(body.type) ? body.type : 'sale';
  if (frozen?.approved_by) requestContext().approver = frozen.approved_by;
  const cust = body.customer_id ? db.prepare('SELECT * FROM customers WHERE id = ?').get(body.customer_id) : null;
  const ws = type === 'wholesale' ? wholesalePricing(body.customer_id) : null;
  if (ws) {
    need(cust.type === 'wholesale', `${cust.name} isn't a wholesale account`);
    need(!cust.suspended, `${cust.name}'s account is suspended`);
    if (body.address_id) {
      const a = db.prepare('SELECT * FROM customer_addresses WHERE id = ? AND customer_id = ?').get(body.address_id, cust.id);
      need(a, 'Unknown delivery address');
      body = { ...body, fulfillment: 'delivery', delivery_address: `${a.label}: ${a.address}`, delivery_charge: body.delivery_charge ?? a.delivery_charge };
    }
  }
  const items = Array.isArray(body.items) ? body.items : [];
  need(items.length > 0, 'Order has no items');
  if (type !== 'sale') {
    need(body.customer_id, 'Pick a customer for this order');
    need(isDate(body.pickup_date), 'Pick a pickup/delivery date');
  }
  const fulfillment = body.fulfillment === 'delivery' ? 'delivery' : 'pickup';
  if (fulfillment === 'delivery') need(String(body.delivery_address || '').trim(), 'Delivery address is required');

  const productStmt = db.prepare('SELECT * FROM products WHERE id = ?');
  const lines = items.map(it => {
    const qty = Number(it.qty);
    need(qty > 0, 'Quantity must be positive');
    let unit = round2(it.unit_price);
    let details = it.details || null;
    if (details?.kind === 'cake_addon' || (details?.kind === 'cake' && details.version === 3)) {
      // Lines from the cake order form are priced on the server from the flavour and add-on lists.
      need(cake, 'Take custom cakes on the cake order form');
    } else if (details?.kind === 'cake' && details.version === 2) {
      // Custom cakes are re-priced from the matrix, plus any design charge staff added.
      const design = Math.max(0, round2(details.design_charge));
      unit = round2(priceCake(details).price + design);
    } else if (details?.kind === 'bundle') {
      ({ price: unit, details } = priceBundle(it.product_id, details));
    } else if (details?.kind === 'choice') {
      need(!ws, 'Items with variations or add-ons are not sold wholesale yet');
      // A table's lines were priced when they went to the kitchen, and keep that price if the menu changes before the bill.
      if (!tab) { const c = priceChoice(it.product_id, details); unit = c.price; details = c.details; it = { ...it, name: c.name }; }
    } else if (it.product_id) {
      const p = productStmt.get(it.product_id);
      need(p, 'Unknown product');
      need(p.kind !== 'bundle', `Choose what goes in the ${it.name}`);
      need(p.kind !== 'sized', `Choose the variation of ${p.name}`);
      need(ws || !p.wholesale_only, `${p.name} is sold wholesale only`);
      // Wholesale prices always come from the account's menus, never from the till.
      if (ws) { unit = ws.priceOf(p); it = { ...it, name: p.name }; }
    }
    need(unit >= 0, 'Price cannot be negative');
    // A non-chargeable item goes out free; its menu price and the reason are kept for the NC report.
    let menuPrice = null, ncReason = null;
    if (it.nc) {
      ncReason = cleanText(typeof it.nc === 'string' ? it.nc : it.nc_reason, 120);
      need(ncReason, `Say why ${it.name || 'the item'} is free`);
      menuPrice = it.menu_price != null && !it.product_id ? round2(it.menu_price) : unit; unit = 0;
    }
    return {
      product_id: it.product_id || null, name: String(it.name || 'Item'), qty, unit_price: unit,
      line_total: round2(qty * unit), details: details ? JSON.stringify(details) : null, note: cleanText(it.note, 120) || null,
      menu_price: menuPrice, nc_reason: ncReason,
    };
  });
  const subtotal = round2(lines.reduce((s, l) => s + l.line_total, 0));

  // Loyalty redemption converts whole rewards into a discount.
  let pointsUsed = 0, loyaltyDiscount = 0;
  const rewards = Math.max(0, Math.floor(Number(body.redeem_rewards) || 0));
  if (rewards) {
    const cfg = loyaltyConfig();
    const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(body.customer_id);
    need(cfg.enabled && cust?.loyalty_member, 'Customer is not in the loyalty program');
    pointsUsed = rewards * cfg.rewardPoints;
    need(cust.loyalty_points >= pointsUsed, 'Not enough loyalty points');
    loyaltyDiscount = rewards * cfg.rewardValue;
  }
  // Discounts come only from the owner's discount codes. Due bills are walk-in sales paid later;
  // complimentary bills give the goods away (stock goes out, no revenue or GST) with a manager's approval.
  need(!(Number(body.discount) > 0), 'Discounts can only be given with a discount code the owner has set up');
  const kind = body.complimentary ? 'comp' : body.due_bill ? 'due' : 'normal';
  need(kind === 'normal' || type === 'sale', 'Due and complimentary bills are for walk-in sales');
  let code = null, codeRef = null, codeRefName = null;
  if (body.discount_code && kind !== 'comp') {
    need(!ws, "Discount codes don't apply to wholesale");
    code = db.prepare(`SELECT * FROM discount_codes WHERE code = ? ${frozen ? '' : 'AND active = 1'}`).get(String(body.discount_code).trim().toUpperCase());
    need(code, 'That discount code is not available');
    need(!(code.min_bill > 0) || subtotal >= code.min_bill - 0.001, `${code.name} needs a bill of at least ₹${code.min_bill}`);
    need(offerValue(code, lines, subtotal) > 0, `${code.name} doesn't apply to this bill`);
    if (code.needs_mobile) {
      codeRef = mobileOf(body.discount_ref);
      need(codeRef, `${code.name} needs the staff member's 10-digit mobile number`);
      codeRefName = db.prepare('SELECT name FROM users WHERE login = ?').get(codeRef)?.name || null;
    }
  }
  let billName = null, billPhone = null, compReason = null, compBy = null;
  if (kind === 'due') {
    billName = cleanText(body.due_bill.name, 80); billPhone = mobileOf(body.due_bill.phone);
    need(billName, "A due bill needs the customer's name");
    need(billPhone, 'A due bill needs a 10-digit mobile number');
  }
  if (kind === 'comp') {
    const c = body.complimentary;
    compReason = cleanText(c.reason, 200);
    need(compReason, 'Say why this bill is complimentary');
    need(!rewards, "Loyalty rewards can't be used on a complimentary bill");
    billName = cleanText(c.name, 80) || null;
    billPhone = c.phone ? mobileOf(c.phone) : null;
    need(!c.phone || billPhone, 'Enter a 10-digit mobile number, or leave it empty');
    if (frozen) compBy = frozen.approved_by;
    else if (!body.override_pin) throw new HttpError(409, "A complimentary bill needs a manager's approval", { code: 'RULES', violations: [`Complimentary bill worth ${subtotal}: ${compReason}`] });
    const u = frozen ? null : findUserByPin(body.override_pin);
    need(frozen || (u && can(u, 'approve')), 'Wrong supervisor PIN');
    const limit = frozen ? 0 : Number(getSettings().comp_daily_limit) || 0;
    if (limit) {
      const used = db.prepare("SELECT COALESCE(SUM(subtotal), 0) AS v FROM orders WHERE bill_kind = 'comp' AND status != 'cancelled' AND outlet_id = ? AND date(created_at) = ?")
        .get(activeOutlet(body.outlet_id) || requestContext().outletId, today()).v;
      if (round2(used + subtotal) > limit && !can(u, 'admin')) throw new HttpError(409,
        `Complimentary bills today would come to ₹${round2(used + subtotal)}, over the daily limit of ₹${limit}. The owner's PIN is needed`, { code: 'COMP_LIMIT' });
    }
    if (!frozen) compBy = u.name;
  }
  // Offers that apply by themselves: the best one the bill qualifies for, when no code was chosen.
  let autoApplied = !!frozen?.auto_offer;
  if (!code && !body.no_auto_offer && kind !== 'comp' && !ws && type === 'sale') {
    code = bestAutoOffer(lines, subtotal);
    autoApplied = !!code;
  }
  // Wholesale discounts are already in the menu prices.
  const codeDiscount = offerValue(code, lines, subtotal);
  const discount = kind === 'comp' ? subtotal : ws ? 0 : Math.min(subtotal, round2(codeDiscount + loyaltyDiscount));
  const inclusive = getSettings().prices_include_tax === '1';
  const taxed = lineTaxes(lines, discount, !!cust?.tax_exempt, inclusive);
  const tax = taxed.tax;
  // Cake orders charge delivery & packing even when the guest takes the cake away.
  const deliveryCharge = fulfillment === 'delivery' || cake ? Math.max(0, round2(body.delivery_charge)) : 0;
  const exact = round2(subtotal - discount + (inclusive ? 0 : tax) + deliveryCharge);
  const { total, round_off: roundOff } = toRupee(exact);
  if (frozen) need(Math.abs(total - frozen.total) < 0.01, 'The price list changed after this estimate was made. Return it to the biller');
  const payments = cleanPayments(body.payments);
  need(kind !== 'due' || !payments.length, DUE_MSG);
  const paid = round2(payments.reduce((s, p) => s + p.amount, 0));
  need(paid <= total + 0.001, 'Payment exceeds order total');
  checkStoredValue(payments, body.customer_id);
  const platform = body.platform ? platformOf(body.platform) : null;
  need(!body.platform || platform, 'Unknown online platform');
  const platformNo = platform ? cleanText(body.platform_order_no, 40) : null;
  if (platform) need(platformNo, `Enter the ${platform.name} order number`);
  need(!payments.some(p => p.method === 'online') || platform || body.channel, 'Online payment is for platform orders');
  const tip = body.tip && round2(body.tip.amount) > 0 ? { amount: round2(body.tip.amount), method: TIP_METHODS.includes(body.tip.method) ? body.tip.method : 'cash' } : null;
  const pax = body.pax ? Math.max(1, Math.min(999, Math.round(Number(body.pax)) || 1)) : null;
  const servedBy = body.served_by ? cleanText(body.served_by, 80) : null;
  need(!servedBy || db.prepare('SELECT 1 FROM users WHERE name = ? AND active = 1').get(servedBy), `${servedBy} isn't on the staff list`);
  // R2: a table's bill is issued now and waits at the cashier. A walk-in's never gets here unpaid: it is an estimate (R3).
  const toCashier = !!body.to_cashier && type !== 'wholesale' && kind !== 'comp';
  if (toCashier) need(!payments.length, 'The cashier takes the payment');
  if (type === 'sale' && kind !== 'due' && !toCashier) need(paid >= total - 0.001, 'Walk-in sale must be fully paid');
  if (kind === 'due') need(paid < total - 0.001, 'This bill is fully paid: charge it as a normal sale');
  if (type !== 'sale') need(body.pickup_date >= today(), "The pickup date can't be in the past");

  // Order rules (closures, lead time, cutoff, seasons), overridable with the manager PIN.
  const notes = [];
  // R8: a code applied on a manager's approval says whose, on the bill and in the reports.
  if (body.discount_code && code && !autoApplied && requestContext().approver) notes.push(`Discount code ${code.code} approved`);
  if (!internal) {
    const violations = orderRules({ type, pickup_date: body.pickup_date, items }).violations;
    if (ws) violations.push(...wholesaleViolations(cust, lines, body.pickup_date, total));
    const overridden = enforceRules(violations, body.override_pin);
    if (overridden) notes.push(overridden);
  }
  // Retail orders below the deposit threshold stay quotes until paid up (or a manager confirms).
  let status = type === 'sale' ? 'fulfilled' : 'open';
  const requiredPct = Number(getSettings().deposit_required_pct) || 0;
  if (type === 'order') {
    if (body.as_quote || toCashier) status = 'quote';
    else if (!confirmUnpaid && paid < round2(total * requiredPct / 100) - 0.001) {
      if (body.override_pin) {
        need(managerOk(body.override_pin), 'Wrong manager PIN');
        notes.push(`Confirmed with deposit below ${requiredPct}%`);
      } else status = 'quote';
    }
  }
  if (compBy) { requestContext().approver = compBy; notes.push(`Complimentary: ${compReason}`); }
  const overrideNote = notes.join('; ') || null;
  // Wholesale is filled by the wholesale outlet; the online shop says which outlet; otherwise where the till is.
  const orderOutlet = activeOutlet(body.outlet_id) || (type === 'wholesale' ? wholesaleOutlet() : requestContext().outletId);

  return tx(() => {
    // A due bill is tied to a customer record (found by mobile, or created), so the balance can be followed up.
    let customerId = body.customer_id || null;
    if (kind === 'due' && !customerId) {
      customerId = db.prepare('SELECT id, phone FROM customers').all().find(c => phoneDigits(c.phone) === billPhone)?.id
        || Number(db.prepare('INSERT INTO customers (name, phone) VALUES (?, ?)').run(billName, billPhone).lastInsertRowid);
    }
    const r = db.prepare(`INSERT INTO orders (type, status, customer_id, fulfillment, pickup_date, pickup_window, delivery_address,
        delivery_charge, subtotal, discount, points_used, tax, total, paid, notes, taken_by, override_by, override_note, address_id, outlet_id,
        discount_code, discount_pct, discount_flat, discount_ref, discount_ref_name, bill_kind, bill_name, bill_phone, comp_reason, tax_inclusive, fulfilled_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,${inclusive ? 1 : 0}, ${type === 'sale' ? "datetime('now','localtime')" : 'NULL'})`).run(
      type, status, customerId, fulfillment, type === 'sale' ? today() : body.pickup_date,
      body.pickup_window || null, fulfillment === 'delivery' ? body.delivery_address : null, deliveryCharge,
      subtotal, discount, pointsUsed, tax, total, paid, body.notes || null, body.taken_by || null,
      overrideNote ? requestContext().approver || body.taken_by : null, overrideNote, ws ? Number(body.address_id) || null : null, orderOutlet,
      code?.code || null, code?.kind === 'pct' ? code.pct : null, code?.kind === 'flat' ? round2(code.amount) : code?.kind === 'bogo' ? codeDiscount : null, codeRef, codeRefName, kind, billName, billPhone, compReason);
    const id = Number(r.lastInsertRowid);
    const ins = db.prepare('INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total, details, tax_rate, tax_amount, hsn, note) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
    for (const l of taxed.lines) {
      const li = Number(ins.run(id, l.product_id, l.name, l.qty, l.unit_price, l.line_total, l.details, l.tax_rate, l.tax_amount, l.hsn, l.note).lastInsertRowid);
      const comm = servedBy ? commissionOf(l, subtotal ? discount * l.line_total / subtotal : 0) : 0;
      if (l.nc_reason || comm) db.prepare('UPDATE order_items SET menu_price = ?, nc_reason = ?, commission = ? WHERE id = ?').run(l.menu_price, l.nc_reason, comm, li);
    }
    if (roundOff) db.prepare('UPDATE orders SET round_off = ? WHERE id = ?').run(roundOff, id);
    if (toCashier) db.prepare('UPDATE orders SET cashier_pending = 1 WHERE id = ?').run(id);
    if (frozen) db.prepare('UPDATE orders SET estimate_id = ?, accepted_by = ? WHERE id = ?').run(frozen.id, body.collected_by || null, id);
    db.prepare(`UPDATE orders SET pax = ?, served_by = ?, counter = ?, tip = ?, tip_method = ?, platform = ?, platform_order_no = ?, platform_commission = ?,
        platform_discount = ?, discount_auto = ? WHERE id = ?`).run(pax ?? tab?.pax ?? null, servedBy ?? tab?.served_by ?? null, requestContext().counter, tip?.amount || 0, tip?.method || null,
      platform?.name || null, platformNo, platform ? round2(total * platform.pct / 100) : 0, platform ? Math.max(0, round2(body.platform_discount)) : 0, autoApplied ? 1 : 0, id);
    if (tip?.method === 'cash') drawerIn(orderOutlet, tip.amount, `Tip on bill #${id}`, body.taken_by);
    if (status === 'fulfilled') issueInvoice(id);
    // Kitchen items print a KOT per counter; a table's were printed round by round.
    if (tab) db.prepare('UPDATE orders SET tab_id = ?, table_label = ? WHERE id = ?').run(tab.id, tab.label, id);
    else if (type === 'sale') makeKots({ outlet: orderOutlet, lines, orderId: id, takenBy: body.taken_by });
    // Walk-in sales come off the shelf (bundles by their components); future orders are baked to order.
    if (type === 'sale') for (const c of componentLines(lines)) moveStock(c.product_id, -c.qty, kind === 'comp' ? 'complimentary' : 'sale', { orderId: id, by: body.taken_by, outlet: orderOutlet });
    const pay = db.prepare('INSERT INTO payments (order_id, amount, method, taken_by) VALUES (?,?,?,?)');
    for (const p of payments) pay.run(id, p.amount, p.method, body.collected_by || body.taken_by || null);
    spendStoredValue(payments, id, body.customer_id, body.collected_by || body.taken_by, orderOutlet);
    if (pointsUsed) db.prepare('UPDATE customers SET loyalty_points = loyalty_points - ? WHERE id = ?').run(pointsUsed, body.customer_id);
    if (status === 'fulfilled') awardPoints(id);
    settleIfPaid(id, body.taken_by);
    if (type === 'sale') consumeRecipes(lines, { orderId: id, outlet: orderOutlet, by: body.taken_by });
    if (type === 'order' && status === 'open') notify(id, 'confirmed');
    return id;
  });
}

const orderListSql = `SELECT o.*, c.name AS customer_name, c.phone AS customer_phone,
    (SELECT GROUP_CONCAT(CASE WHEN qty = CAST(qty AS INTEGER) THEN CAST(qty AS INTEGER) ELSE qty END || '× ' || name, ', ') FROM order_items WHERE order_id = o.id) AS summary,
    (SELECT COUNT(*) FROM order_items WHERE order_id = o.id AND details LIKE '%"kind":"cake"%') AS custom_count
  FROM orders o LEFT JOIN customers c ON c.id = o.customer_id`;

app.get('/api/orders', h(req => {
  const where = [], args = [];
  const { status, type, from, to, date_field, q, open } = req.query;
  const field = date_field === 'pickup' ? 'o.pickup_date' : 'date(o.created_at)';
  if (status) { where.push('o.status = ?'); args.push(status); }
  if (type) { where.push('o.type = ?'); args.push(type); }
  if (from) { where.push(`${field} >= ?`); args.push(from); }
  if (to) { where.push(`${field} <= ?`); args.push(to); }
  if (open === '1') where.push("o.status IN ('open','ready')");
  if (req.query.due === '1') where.push("o.bill_kind = 'due' AND o.status != 'cancelled' AND o.total - o.paid > 0.009");
  if (q) {
    where.push("(c.name LIKE ? OR COALESCE(c.phone,'') LIKE ? OR CAST(o.id AS TEXT) = ? OR COALESCE(o.notes,'') LIKE ? OR COALESCE(o.invoice_no,'') LIKE ?)");
    args.push(`%${q}%`, `%${q}%`, q.replace(/\D/g, ''), `%${q}%`, `%${q}`);
  }
  return db.prepare(`${orderListSql} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY COALESCE(o.pickup_date, date(o.created_at)) DESC, o.pickup_window, o.id DESC LIMIT 500`).all(...args);
}));

// Home screen: everything due on a date that isn't a walk-in sale.
// R84: what this person brought in, for incentives. A return comes off the biller of the original bill, whoever handled it.
app.get('/api/my-business', h(req => {
  const day = today(), month = `${day.slice(0, 7)}-01`;
  const r = db.prepare(`SELECT COALESCE(SUM(CASE WHEN date(o.created_at) = ? THEN o.total END), 0) AS day_total,
      COUNT(CASE WHEN date(o.created_at) = ? AND o.return_of IS NULL THEN 1 END) AS day_bills,
      COALESCE(SUM(o.total), 0) AS month_total, COUNT(CASE WHEN o.return_of IS NULL THEN 1 END) AS month_bills
    FROM orders o LEFT JOIN orders src ON src.id = o.return_of
    WHERE o.status NOT IN ('cancelled','quote') AND COALESCE(o.bill_kind, 'normal') != 'comp' AND date(o.created_at) BETWEEN ? AND ?
      AND COALESCE(src.order_taken_by, src.taken_by, o.order_taken_by, o.taken_by) = ?`).get(day, day, month, day, req.user.name);
  return { day: { total: round2(r.day_total), bills: r.day_bills }, month: { total: round2(r.month_total), bills: r.month_bills } };
}));

app.get('/api/today', h(req => {
  const date = isDate(req.query.date) ? req.query.date : today();
  const orders = db.prepare(`${orderListSql} WHERE o.pickup_date = ? AND o.type != 'sale' AND o.status NOT IN ('cancelled','quote') AND o.outlet_id = ?
    ORDER BY COALESCE(o.pickup_window, '99'), o.id`).all(date, requestContext().outletId);
  const sales = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total FROM orders
    WHERE type = 'sale' AND status != 'cancelled' AND date(created_at) = ? AND outlet_id = ?`).get(date, requestContext().outletId);
  const taken = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total FROM orders
    WHERE type != 'sale' AND status NOT IN ('cancelled','quote') AND date(created_at) = ? AND outlet_id = ?`).get(date, requestContext().outletId);
  // Cake orders booked here and waiting for the cashier to collect the advance before they go to the kitchen.
  // Also bills and orders a biller sent to the cashier (R2): only this shop's (R3), until paid (a sale) or confirmed (an order).
  const awaiting = db.prepare(`${orderListSql} WHERE o.outlet_id = ? AND o.status != 'cancelled' AND ((o.status = 'quote' AND o.stage IS NOT NULL)
      OR (o.cashier_pending = 1 AND o.total - o.paid > 0.009 AND (o.stage IS NULL OR o.cake_settled_at IS NOT NULL)))
    ORDER BY o.id DESC LIMIT 50`).all(requestContext().outletId);
  const estimates = db.prepare("SELECT * FROM estimates WHERE outlet_id = ? AND status = 'open' ORDER BY id DESC LIMIT 100").all(requestContext().outletId).map(estimateView);
  // R27: prepared by the kitchen, waiting for the biller's settlement.
  const cakes_ready = db.prepare(`${orderListSql} WHERE o.outlet_id = ? AND o.stage IS NOT NULL AND o.status = 'ready' AND o.cake_settled_at IS NULL ORDER BY o.pickup_date, o.pickup_window, o.id`).all(requestContext().outletId).filter(o => o.custom_count);
  const refunds_due = collects(req) ? db.prepare(`${orderListSql} WHERE o.outlet_id = ? AND o.refund_due > 0.009 ORDER BY o.id DESC LIMIT 50`).all(requestContext().outletId) : [];
  // The cashier's own record of the day, so a wrong payment mode can be found and corrected (R36).
  const payments_today = collects(req) ? db.prepare(`SELECT p.id, p.order_id, p.amount, p.method, p.created_at, p.taken_by, p.note, o.invoice_no, o.type, COALESCE(c.name, o.bill_name) AS customer
    FROM payments p JOIN orders o ON o.id = p.order_id LEFT JOIN customers c ON c.id = o.customer_id
    WHERE o.outlet_id = ? AND date(p.created_at) = ? AND p.finance_settled = 0 ORDER BY p.id DESC LIMIT 100`).all(requestContext().outletId, date) : [];
  return { date, orders, sales, taken, awaiting, estimates, cakes_ready, refunds_due, payments_today };
}));

app.get('/api/orders/:id', h(req => ({ ...loadOrder(req.params.id),
  whatsapp: db.prepare('SELECT id, event, status, error, created_at, sent_at FROM whatsapp_messages WHERE order_id = ? ORDER BY id').all(req.params.id) })));
app.post('/api/orders', h(req => {
  const body = req.body || {}, returned = Number(body.replaces_estimate) || null;
  if (returned) {
    need((body.type || 'sale') === 'sale', 'A returned estimate goes out again as a walk-in bill');
    need(db.prepare("SELECT 1 FROM estimates e JOIN held_carts h ON h.from_estimate_id = e.id AND h.deleted_at IS NULL WHERE e.id = ? AND e.status = 'returned'").get(returned), 'This returned estimate was already sent again or deleted');
  }
  // R3: from a biller who takes no money, a walk-in bill is an estimate for the cashier.
  if (body.to_cashier && (body.type || 'sale') === 'sale') return saveEstimate(body, returned);
  return loadOrder(tx(() => {
    const id = createOrder(body);
    if (returned) closeEstimate(returned, 'converted', { orderId: id, by: body.taken_by });   // R38: a biller who also collects sent it out directly
    return id;
  }));
}));

// ---------- Estimates (R3, R36) ----------
const ROLLED_BACK = Symbol('rolled back');
// The bill as it would read, with every check and approval run on it, and nothing kept.
function previewOrder(body) {
  const ctx = requestContext();
  let order, approver;
  ctx.previewing = true;
  try {
    tx(() => { order = loadOrder(createOrder(body)); approver = requestContext().approver || null; throw ROLLED_BACK; });
  } catch (e) { if (e !== ROLLED_BACK) throw e; } finally { ctx.previewing = false; }
  return { order, approver };
}
const estimateView = e => ({ ...JSON.parse(e.preview), id: e.id, is_estimate: true, estimate_no: e.estimate_no, status: e.status, kind: e.kind, taken_by: e.taken_by, created_at: e.created_at, approved_by: e.approved_by });
function closeEstimate(id, status, { orderId = null, by = null, reason = null } = {}) {
  db.prepare("UPDATE estimates SET status = ?, order_id = ?, decided_by = ?, reason = ?, decided_at = datetime('now','localtime') WHERE id = ?").run(status, orderId, by, reason, id);
  db.prepare('DELETE FROM held_carts WHERE from_estimate_id = ? AND deleted_at IS NULL').run(id);
}
function saveEstimate(body, returned) {
  const { override_pin, replaces_estimate, payments, ...kept } = body;
  need(!cleanPayments(payments).length, 'The cashier takes the payment');
  const { order: o, approver } = previewOrder({ ...kept, override_pin });
  // Settled now, so the cashier sees exactly this: the offer that applied, and who approved what.
  const frozen = { ...kept, discount_code: o.bill_kind === 'comp' ? null : o.discount_code, no_auto_offer: true };
  const preview = JSON.stringify({ ...o, id: null, invoice_no: null, kots: [], whatsapp: undefined, payments: [] });
  const stock = JSON.stringify(componentLines(o.items).map(c => ({ product_id: c.product_id, qty: c.qty })));
  const values = [o.bill_kind, JSON.stringify(frozen), preview, stock, o.total, o.discount_auto ? 1 : 0, approver];
  const id = tx(() => {
    if (returned) {
      db.prepare("UPDATE estimates SET status = 'open', kind = ?, body = ?, preview = ?, stock = ?, total = ?, auto_offer = ?, approved_by = ?, reason = NULL, decided_by = NULL, decided_at = NULL WHERE id = ?").run(...values, returned);
      db.prepare('DELETE FROM held_carts WHERE from_estimate_id = ? AND deleted_at IS NULL').run(returned);
      return returned;
    }
    const outlet = o.outlet_id, date = businessDateOf(outlet);
    const no = db.prepare('SELECT COALESCE(MAX(estimate_no), 0) + 1 AS n FROM estimates WHERE outlet_id = ? AND business_date = ?').get(outlet, date).n;
    return Number(db.prepare('INSERT INTO estimates (outlet_id, business_date, estimate_no, kind, body, preview, stock, total, auto_offer, approved_by, taken_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(outlet, date, no, ...values, body.taken_by || null).lastInsertRowid);
  });
  return estimateView(db.prepare('SELECT * FROM estimates WHERE id = ?').get(id));
}
function openEstimate(id) {
  const e = db.prepare('SELECT * FROM estimates WHERE id = ?').get(Number(id));
  need(e && e.status === 'open', 'This estimate is no longer waiting at the cashier');
  need(e.outlet_id === requestContext().outletId, "This estimate is waiting at another shop's cashier");
  return e;
}
// Payment in full (or the cashier's acceptance of a due or complimentary bill) makes the tax invoice, the KOTs and the stock move, together.
app.post('/api/estimates/:id/convert', h(req => {
  const e = openEstimate(req.params.id);
  const by = req.body?.taken_by || req.user.name;
  const payments = ['comp', 'due'].includes(e.kind) ? [] : req.body?.payments;   // R3, R39: the cashier only accepts these
  return loadOrder(tx(() => {
    const id = createOrder({ ...JSON.parse(e.body), to_cashier: false, payments, collected_by: by }, { internal: true, frozen: e });
    closeEstimate(e.id, 'converted', { orderId: id, by });
    return id;
  }));
}));
// R36: the same estimate, with its number, goes back to the biller's held bills to be changed. Its stock is free again until it is sent back.
app.post('/api/estimates/:id/return', h(req => {
  const e = openEstimate(req.params.id);
  const reason = cleanText(req.body?.reason, 200);
  need(reason, 'Say what the customer wants changed');
  const b = JSON.parse(e.body), v = JSON.parse(e.preview);
  const customer = b.customer_id ? db.prepare('SELECT * FROM customers WHERE id = ?').get(b.customer_id) : null;
  const cart = { mode: 'sale', lines: b.items, customer, replaces_estimate: e.id };
  const held = tx(() => {
    db.prepare("UPDATE estimates SET status = 'returned', reason = ?, decided_by = ?, decided_at = datetime('now','localtime') WHERE id = ?").run(reason, req.user.name, e.id);
    return Number(db.prepare('INSERT INTO held_carts (outlet_id, label, cart, items, total, held_by, from_estimate_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(e.outlet_id, `Back from cashier · Est ${e.estimate_no}: ${reason}`.slice(0, 60), JSON.stringify(cart), b.items.length, v.total, e.taken_by || req.user.name, e.id).lastInsertRowid);
  });
  return { ok: true, held_id: held };
}));
// R35: the customer doesn't want it. No invoice was made, so nothing else needs undoing.
app.post('/api/estimates/:id/void', h(req => {
  const e = openEstimate(req.params.id);
  const reason = cleanText(req.body?.reason, 200);
  need(reason, 'Say why it is voided');
  closeEstimate(e.id, 'voided', { by: req.user.name, reason });
  return { ok: true };
}));
// What open estimates hold back from sale at this shop (R3).
function withReserved(rows) {
  const held = new Map();
  for (const e of db.prepare("SELECT stock FROM estimates WHERE status = 'open' AND outlet_id = ?").all(requestContext().outletId)) for (const c of JSON.parse(e.stock)) held.set(c.product_id, (held.get(c.product_id) || 0) + c.qty);
  return rows.map(p => (held.has(p.id) ? { ...p, stock: round2(p.stock - held.get(p.id)) } : p));
}

// ---------- Rush hour (R38): finance lets a biller collect too, from the dashboard ----------
const billerRows = () => db.prepare("SELECT u.id, u.name, u.roles, o.name AS outlet FROM users u LEFT JOIN outlets o ON o.id = u.home_outlet WHERE u.active = 1 AND (',' || u.roles || ',') LIKE '%,biller,%' ORDER BY u.name").all()
  .map(u => ({ id: u.id, name: u.name, outlet: u.outlet || '', on: rolesOf(u).includes('cashier') }));
app.get('/api/rush-cashiers', h(() => billerRows()));
app.post('/api/rush-cashiers/:id', h(req => {
  const id = Number(req.params.id);
  const u = db.prepare('SELECT id, roles, active, rights FROM users WHERE id = ?').get(id);
  need(u?.active && rolesOf(u).includes('biller'), 'Only an active biller can be given the cashier role here');
  const roles = rolesOf(u).filter(r => r !== 'cashier');
  if (req.body?.on) roles.push('cashier');
  tx(() => {
    db.prepare('UPDATE users SET roles = ? WHERE id = ?').run(roles.join(','), id);
    auditStaff(id, req.user.name, u, { roles: roles.join(','), active: u.active, rights: u.rights });
  });
  return billerRows();
}));
// The bill was printed: later prints are marked "Duplicate Copy".
app.post('/api/orders/:id/printed', h(req => {
  const o = db.prepare('SELECT id, bill_prints FROM orders WHERE id = ?').get(req.params.id);
  need(o, 'Order not found');
  db.prepare(`UPDATE orders SET bill_prints = bill_prints + 1, first_printed_at = COALESCE(first_printed_at, datetime('now','localtime')),
    last_printed_at = datetime('now','localtime') WHERE id = ?`).run(o.id);
  audit(o.id, o.bill_prints ? 'reprint' : 'print', { now: o.bill_prints + 1, by: requestContext().approver || req.user.name });
  return { ok: true };
}));

app.patch('/api/orders/:id', h(req => {
  const o = loadOrder(req.params.id);
  const { status, pickup_date, pickup_window, notes, storage_spot, override_pin } = req.body;
  const overrideNotes = [];
  if (status !== undefined) {
    need(STATUSES.includes(status), 'Invalid status');
    need(status !== 'fulfilled', 'Use Complete order to finish an order');
    need(o.status !== 'cancelled', 'Order is cancelled');
    need(status !== 'quote' || o.status === 'quote', "A confirmed order can't go back to a quote");
    need(!(o.status === 'quote' && status === 'ready'), 'Confirm the quote first');
    need(!(o.stage && status === 'ready' && o.status !== 'ready'), 'The kitchen marks a cake prepared, with its photo');   // R25
    need(!(o.cake_settled_at && status === 'open'), 'This cake is already settled');   // R27
    if (o.status === 'quote' && status === 'open') {
      const pct = Number(getSettings().deposit_required_pct) || 0;
      if (o.paid < round2(o.total * pct / 100) - 0.001) {
        need(override_pin, `A ${pct}% deposit is needed to confirm. Take a payment or use the manager PIN.`);
        need(managerOk(override_pin), 'Wrong manager PIN');
        overrideNotes.push(`Confirmed with deposit below ${pct}%`);
      }
    }
    if (status === 'cancelled' && o.status !== 'cancelled' && o.stage && o.paid > 0.009) {
      // R34: before the kitchen starts the whole advance goes back; after, the supervisor decides how much. The cashier pays it out.
      const reason = cleanText(req.body.cancel_reason, 200);
      need(reason, 'Say why it is cancelled');
      const started = o.stage === 'inprocess' || o.status === 'ready';
      const amt = started ? round2(req.body.refund_amount) : round2(o.paid);
      if (started) need(req.body.refund_amount !== '' && req.body.refund_amount != null && amt >= 0 && amt <= round2(o.paid) + 0.001, `The kitchen has started: enter how much of the ₹${o.paid} goes back`);
      db.prepare('UPDATE orders SET refund_due = ? WHERE id = ?').run(amt, o.id);
      audit(o.id, 'refund_decided', { old: o.paid, now: amt, reason, by: requestContext().approver || req.user?.name });
      cancelOrder(o, requestContext().approver || req.user?.name, reason);
      if (requestContext().approver) overrideNotes.push('Cancellation approved');
    } else if (status === 'cancelled' && o.status !== 'cancelled') {
      const kitchen = o.type === 'sale' ? [...sentToKitchen(o.id, { tabs: true }).values()] : [];   // R43
      if (kitchen.length) need(typeof req.body.kitchen_made === 'boolean', 'Say whether the kitchen already made it');
      if (o.cashier_pending) need(cleanText(req.body.cancel_reason, 200), 'Say why it is cancelled');   // R35
      const refund = req.body.refund;
      if (refund && Number(refund.amount) > 0) {
        need(can(req.user, 'oversee'), 'Refunds on a paid bill are done by finance');   // R33
        const amt = round2(refund.amount);
        need(amt <= round2(o.paid) + 0.001, `Only ₹${o.paid} was paid`);
        need(['cash', 'card', 'upi', 'bank', 'other', 'wallet', 'gift'].includes(refund.method), 'Choose how the money goes back');
        db.prepare("INSERT INTO payments (order_id, amount, method, taken_by, note) VALUES (?, ?, ?, ?, 'Refund')").run(o.id, -amt, refund.method, req.body.taken_by || null);
        refundStoredValue(o, refund.method, amt, req.body.taken_by);
        db.prepare('UPDATE orders SET paid = paid - ? WHERE id = ?').run(amt, o.id);
      }
      const cancelledBy = requestContext().approver || req.body.taken_by || req.user?.name;
      cancelOrder(o, cancelledBy, req.body.cancel_reason, req.body.kitchen_made === true ? kitchen : []);
      if (kitchen.length) audit(o.id, 'kitchen_made', { item: req.body.kitchen_made ? 'Already made: ingredients recorded as wastage' : 'Not made: ingredients back in stock', by: cancelledBy });
      if (requestContext().approver) overrideNotes.push(`Cancellation approved`);
    }
  }
  if (pickup_date !== undefined) {
    need(isDate(pickup_date), 'Invalid date');
    need(pickup_date >= today(), "The pickup date can't be in the past");
    if (pickup_date !== o.pickup_date && o.type === 'order') {
      const note = enforceRules(orderRules({ type: o.type, pickup_date, items: o.items }).violations, override_pin);
      if (note) overrideNotes.push(note);
    }
  }
  if (overrideNotes.length) {
    db.prepare("UPDATE orders SET override_by = ?, override_note = TRIM(COALESCE(override_note || '; ', '') || ?, '; ') WHERE id = ?")
      .run(requestContext().approver || req.body.taken_by, overrideNotes.join('; '), o.id);
  }
  db.prepare(`UPDATE orders SET
      status = COALESCE(?, status),
      ready_at = CASE WHEN ? = 'ready' AND ready_at IS NULL THEN datetime('now','localtime') WHEN ? = 'open' THEN NULL ELSE ready_at END,
      pickup_date = COALESCE(?, pickup_date), pickup_window = COALESCE(?, pickup_window),
      notes = COALESCE(?, notes), storage_spot = COALESCE(?, storage_spot)
    WHERE id = ?`).run(status ?? null, status ?? null, status ?? null, pickup_date ?? null, pickup_window ?? null,
    notes ?? null, storage_spot ?? null, o.id);
  if (o.status === 'quote' && status === 'open') notify(o.id, 'confirmed');
  if (status === 'ready' && o.status !== 'ready') notify(o.id, 'ready');
  return loadOrder(o.id);
}));

function cancelOrder(o, by = null, reason = null, made = []) {
  tx(() => {
    need(o.bill_kind !== 'return', "A return can't be cancelled");
    need(!db.prepare("SELECT 1 FROM orders WHERE return_of = ? AND status != 'cancelled'").get(o.id), 'Items on this bill were returned; it can no longer be cancelled');
    db.prepare("UPDATE orders SET cancelled_at = datetime('now','localtime'), cancelled_by = ?, cancel_reason = ? WHERE id = ?")
      .run(by || null, cleanText(reason, 200) || null, o.id);
    if (o.bill_prints > 0 || o.kots?.length) audit(o.id, 'cancel', { old: o.total, now: 0, reason: cleanText(reason, 200) || null, by });
    if (o.type === 'sale' || o.status === 'fulfilled') consumeRecipes(o.items, { orderId: o.id, outlet: o.outlet_id || 1, by, sign: -1, note: 'Bill cancelled' });
    consumeRecipes(made, { orderId: o.id, outlet: o.outlet_id || 1, by, kind: 'waste', note: 'Made, then bill cancelled' });   // R43
    // Walk-in stock goes back on the shelf; loyalty points are reversed both ways.
    if (o.type === 'sale') for (const c of componentLines(o.items)) moveStock(c.product_id, c.qty, 'refund', { orderId: o.id, outlet: o.outlet_id || 1 });
    if (o.customer_id && (o.points_used || o.points_earned)) {
      db.prepare('UPDATE customers SET loyalty_points = MAX(0, loyalty_points + ? - ?) WHERE id = ?')
        .run(o.points_used, o.points_earned, o.customer_id);
      db.prepare('UPDATE orders SET points_used = 0, points_earned = 0 WHERE id = ?').run(o.id);
    }
    cancelInKitchen(o, by, reason);
  });
}

// R37: what the kitchen has for a walk-in bill, per product: its KOTs less its cancel KOTs.
function sentToKitchen(orderId, { tabs = false } = {}) {
  const idOf = new Map(db.prepare('SELECT name, product_id FROM order_items WHERE order_id = ?').all(orderId).map(i => [i.name, i.product_id]));
  const sent = new Map();
  for (const k of db.prepare(`SELECT kind, items FROM kots WHERE order_id = ?${tabs ? '' : ' AND tab_id IS NULL'}`).all(orderId)) for (const i of JSON.parse(k.items)) {
    const product_id = idOf.get(i.name);
    if (!product_id) continue;
    const had = sent.get(product_id) || { product_id, name: i.name, qty: 0 };
    sent.set(product_id, { ...had, qty: round2(had.qty + (k.kind === 'cancel' ? -i.qty : i.qty)) });
  }
  for (const [id, s] of sent) if (s.qty <= 0) sent.delete(id);
  return sent;
}
function auditKitchenCancel(orderId, kots, reason, by) {
  for (const k of kots) for (const i of k.items) audit(orderId, 'item_void', { kotId: k.id, item: `${fmtQtyS(i.qty)} × ${i.name}`, old: i.qty, now: 0, reason: cleanText(reason, 120) || null, by });
}
// A bill is gone for good: today's kitchen stops work on it. Yesterday's food is long gone, so no slip for that.
function cancelInKitchen(o, by, reason) {
  if (o.type !== 'sale' || !db.prepare('SELECT 1 FROM kots WHERE order_id = ? AND tab_id IS NULL AND business_date = ?').get(o.id, businessDateOf(o.outlet_id || 1))) return [];
  const kots = makeKots({ outlet: o.outlet_id || 1, lines: [...sentToKitchen(o.id).values()], orderId: o.id, takenBy: by, kind: 'cancel' });
  db.prepare("UPDATE kots SET voided_at = datetime('now','localtime') WHERE order_id = ? AND kind = 'new' AND done_at IS NULL").run(o.id);
  auditKitchenCancel(o.id, kots, reason, requestContext().approver || by);
  return kots;
}

const collects = req => hasRight(req.user, 'bill.collect');
// R24, R34: the cashier pays out what is owed back to the guest.
app.post('/api/orders/:id/refund-out', h(req => {
  const o = loadOrder(req.params.id);
  need(o.refund_due > 0.009, 'No refund is waiting on this order');
  const method = req.body?.method;
  need(['cash', 'card', 'upi', 'bank', 'other'].includes(method), 'Choose how it goes back to the guest');
  tx(() => {
    db.prepare('INSERT INTO payments (order_id, amount, method, taken_by, note) VALUES (?, ?, ?, ?, ?)').run(o.id, -o.refund_due, method, req.user.name,
      o.status === 'cancelled' ? 'Refund: cake order cancelled' : 'Refund: advance above final bill');
    db.prepare('UPDATE orders SET paid = paid - ?, refund_due = 0 WHERE id = ?').run(o.refund_due, o.id);
  });
  finishCake(o.id, req.user.name);
  return loadOrder(o.id);
}));
app.post('/api/orders/:id/payments', h(req => {
  const o = loadOrder(req.params.id);
  need(o.status !== 'cancelled', 'Order is cancelled');
  need(o.bill_kind !== 'due', DUE_MSG);
  // A bill sent to the cashier is collected at its own shop (R2).
  need(!o.cashier_pending || o.outlet_id === requestContext().outletId, "This bill is waiting at another shop's cashier");
  const payments = cleanPayments(req.body.payments || [req.body]);
  need(payments.length, 'Amount must be positive');
  paidAsSeen(o, req.body);
  const sum = round2(payments.reduce((s, p) => s + p.amount, 0));
  need(sum <= round2(o.total - o.paid) + 0.001, 'Payment exceeds balance due');
  checkStoredValue(payments, o.customer_id);
  tx(() => {
    const pay = db.prepare('INSERT INTO payments (order_id, amount, method, taken_by) VALUES (?,?,?,?)');
    let last = 0;
    for (const p of payments) last = Number(pay.run(o.id, p.amount, p.method, req.body.taken_by || null).lastInsertRowid);
    spendStoredValue(payments, o.id, o.customer_id, req.body.taken_by, o.outlet_id);
    db.prepare('UPDATE orders SET paid = paid + ? WHERE id = ?').run(sum, o.id);
    settleIfPaid(o.id, req.body.taken_by);
    if (o.bill_prints > 0) audit(o.id, 'payment_added', { item: payments.map(p => `${p.method.toUpperCase()} ₹${p.amount}`).join(' + '), old: o.paid, now: round2(o.paid + sum), by: req.body.taken_by });
    notify(o.id, 'paid', { ref: `pay${last}`, amount: sum });
    confirmIfDeposited(o.id);
  });
  finishCake(o.id, req.body.taken_by);
  return loadOrder(o.id);
}));

// Stage 0: the till says how much it saw paid. If that changed, someone already took this money (another tap, till or retry).
function paidAsSeen(o, body) {
  if (body?.expect_paid == null || body.expect_paid === '') return;
  if (Math.abs(round2(body.expect_paid) - round2(o.paid)) > 0.009) {
    throw new HttpError(409, `This bill changed: ₹${round2(o.paid)} is already paid on it. Check it again before taking more money.`, { code: 'CHANGED', paid: round2(o.paid) });
  }
}

// A quote becomes a real order as soon as its deposit reaches the threshold.
function confirmIfDeposited(orderId) {
  const pct = Number(getSettings().deposit_required_pct) || 0;
  const r = db.prepare(`UPDATE orders SET status = 'open' WHERE id = ? AND status = 'quote' AND paid >= MAX(ROUND(total * ? / 100, 2), COALESCE(advance_due, 0)) - 0.001`).run(orderId, pct);
  if (r.changes) { db.prepare('UPDATE orders SET cashier_pending = 0 WHERE id = ?').run(orderId); notify(orderId, 'confirmed'); }
}

// R2, R23: at pickup the biller sends the balance to the cashier; the order is handed over once it is paid.
app.post('/api/orders/:id/to-cashier', h(req => {
  const o = loadOrder(req.params.id);
  need(['open', 'ready'].includes(o.status), `Order is already ${o.status}`);
  need(!o.stage || o.cake_settled_at, 'Do the settlement first: it sends the final bill to the cashier');   // R27
  need(o.total - o.paid > 0.009, 'Nothing is left to pay');
  db.prepare('UPDATE orders SET cashier_pending = 1 WHERE id = ?').run(o.id);
  return loadOrder(o.id);
}));

// Pickup / delivery handover: optionally takes the final payment, then marks fulfilled.
app.post('/api/orders/:id/fulfill', h(req => fulfilOrder(loadOrder(req.params.id), req.body)));
function fulfilOrder(o, body) {
  need(['open', 'ready'].includes(o.status), `Order is already ${o.status}`);
  paidAsSeen(o, body);
  need(!o.stage || o.cake_settled_at, 'Do the settlement first: enter the final weight and add-ons');   // R27
  const payments = cleanPayments(body.payments);
  need(o.bill_kind !== 'due' || !payments.length, DUE_MSG);
  const sum = round2(payments.reduce((s, p) => s + p.amount, 0));
  need(sum <= round2(o.total - o.paid) + 0.001, 'Payment exceeds balance due');
  const balanceAfter = round2(o.total - o.paid - sum);
  // Wholesale is invoiced, so it can leave with a balance; retail must be paid unless a manager forces it.
  if (balanceAfter > 0.009 && o.type !== 'wholesale') {
    need(body.override_pin, `Balance of ${balanceAfter} still due`);
    need(managerOk(body.override_pin), 'Wrong manager PIN');
  }
  checkStoredValue(payments, o.customer_id);
  tx(() => {
    const pay = db.prepare('INSERT INTO payments (order_id, amount, method, taken_by) VALUES (?,?,?,?)');
    for (const p of payments) pay.run(o.id, p.amount, p.method, body.taken_by || null);
    spendStoredValue(payments, o.id, o.customer_id, body.taken_by, o.outlet_id);
    const due = o.type === 'wholesale' ? addDaysStr(today(), termsDays(db.prepare('SELECT * FROM customers WHERE id = ?').get(o.customer_id))) : null;
    db.prepare(`UPDATE orders SET paid = paid + ?, status = 'fulfilled', fulfilled_at = datetime('now','localtime'), due_date = ?,
      ready_at = COALESCE(ready_at, datetime('now','localtime')) WHERE id = ?`).run(sum, due, o.id);
    db.prepare('UPDATE orders SET fulfilled_by = ? WHERE id = ?').run(body.taken_by || null, o.id);
    issueInvoice(o.id);
    awardPoints(o.id);
    settleIfPaid(o.id, body.taken_by);
    consumeRecipes(o.items, { orderId: o.id, outlet: o.outlet_id, by: body.taken_by });
  });
  return loadOrder(o.id);
}

// ---------- Due bills: settled by finance on the dashboard (R39) ----------
const DUE_MODES = ['cash', 'upi', 'card', 'bank', 'cheque', 'other'];
// Finance holds this money, so it stays out of the shop's drawer and day figures.
const financeSettled = id => db.prepare('UPDATE payments SET finance_settled = 1, drawer_session_id = NULL WHERE id = ?').run(id);
const dueFilters = ({ q, outlet }, where, args) => {
  if (outlet) { where.push('o.outlet_id = ?'); args.push(Number(outlet)); }
  if (q) {
    where.push("(COALESCE(o.bill_name, '') LIKE ? OR COALESCE(c.name, '') LIKE ? OR COALESCE(o.bill_phone, '') LIKE ? OR COALESCE(c.phone, '') LIKE ? OR COALESCE(o.invoice_no, '') LIKE ?)");
    args.push(...Array(5).fill(`%${q}%`));
  }
};
function dueBillRows({ from, to, state, q, outlet }) {
  const where = ["o.bill_kind = 'due'", "o.status != 'cancelled'"], args = [];
  if (from) { where.push('date(o.created_at) BETWEEN ? AND ?'); args.push(from, to); }
  if (state === 'pending') where.push('o.total - o.paid > 0.009');
  if (state === 'settled') where.push('o.total - o.paid <= 0.009');
  dueFilters({ q, outlet }, where, args);
  return db.prepare(`SELECT o.id AS order_id, COALESCE(o.invoice_no, '#' || o.id) AS bill, date(o.created_at) AS day, COALESCE(o.bill_name, c.name, '') AS customer, COALESCE(o.bill_phone, c.phone, '') AS phone,
      o.taken_by AS biller, o.accepted_by, o.total, o.paid, ROUND(o.total - o.paid, 2) AS balance, o.settled_at, o.settled_by, ou.name AS outlet,
      CAST(julianday(date('now','localtime')) - julianday(date(o.created_at)) AS INTEGER) AS age
    FROM orders o LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN outlets ou ON ou.id = o.outlet_id WHERE ${where.join(' AND ')} ORDER BY o.id DESC`).all(...args);
}
app.get('/api/due-bills', h(req => {
  const { range: named, from, q: text, outlet, state = 'pending' } = req.query;
  const range = named || from ? resolveRange(req.query) : null, q = cleanText(text, 80);
  const where = ["o.bill_kind = 'due'", 'p.amount > 0', "p.method != 'credit'"], args = [];
  if (range) { where.push('date(p.created_at) BETWEEN ? AND ?'); args.push(range.from, range.to); }
  dueFilters({ q, outlet }, where, args);
  const received = db.prepare(`SELECT p.id, p.order_id, p.created_at AS at, COALESCE(o.invoice_no, '#' || o.id) AS bill, COALESCE(o.bill_name, c.name, '') AS customer, p.method, p.amount, p.taken_by, ou.name AS outlet
    FROM payments p JOIN orders o ON o.id = p.order_id LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN outlets ou ON ou.id = o.outlet_id
    WHERE ${where.join(' AND ')} ORDER BY p.id DESC`).all(...args);
  return { period: range, bills: dueBillRows({ from: range?.from, to: range?.to, state, q, outlet }), received };
}));
// Full or part payment, on the dashboard only: never at a till.
app.post('/api/due-bills/:id/settle', h(req => {
  need(req.get('x-cg-app') === 'dash', DUE_MSG);
  const o = loadOrder(req.params.id);
  need(o.bill_kind === 'due', 'This is not a due bill');
  need(o.status !== 'cancelled', 'Order is cancelled');
  const payments = cleanPayments(req.body.payments);
  need(payments.length, 'Amount must be positive');
  need(payments.every(p => DUE_MODES.includes(p.method)), 'Choose cash, UPI, card, bank, cheque or other');
  const sum = round2(payments.reduce((s, p) => s + p.amount, 0));
  need(sum <= round2(o.total - o.paid) + 0.001, 'Payment exceeds balance due');
  tx(() => {
    const pay = db.prepare('INSERT INTO payments (order_id, amount, method, taken_by) VALUES (?,?,?,?)');
    let last = 0;
    for (const p of payments) { last = Number(pay.run(o.id, p.amount, p.method, req.user.name).lastInsertRowid); financeSettled(last); }
    db.prepare('UPDATE orders SET paid = paid + ? WHERE id = ?').run(sum, o.id);
    settleIfPaid(o.id, req.user.name);
    audit(o.id, 'payment_added', { item: payments.map(p => `${p.method.toUpperCase()} ₹${p.amount}`).join(' + '), old: o.paid, now: round2(o.paid + sum), by: req.user.name });
    notify(o.id, 'paid', { ref: `pay${last}`, amount: sum });
  });
  return loadOrder(o.id);
}));

// ---------- After-print audit, settlement, offers, wallet, gift cards, platforms ----------
// Every change to a bill once it was printed or sent to the kitchen is logged here (the after-print reports read it).
function audit(orderId, action, { item = null, old = null, now = null, reason = null, by = null, tabId = null, kotId = null } = {}) {
  db.prepare('INSERT INTO order_audit (order_id, tab_id, kot_id, by, action, item, old_value, new_value, reason) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(orderId, tabId, kotId, by, action, item, old == null ? null : String(old), now == null ? null : String(now), reason);
}
const printedOnce = id => (db.prepare('SELECT bill_prints FROM orders WHERE id = ?').get(id)?.bill_prints || 0) > 0;
// A bill is settled when nothing is left to pay; the time and person feed the bill settlement report.
function settleIfPaid(id, by) {
  db.prepare(`UPDATE orders SET settled_at = datetime('now','localtime'), settled_by = ? WHERE id = ? AND settled_at IS NULL
    AND status NOT IN ('quote','cancelled') AND total - paid <= 0.009`).run(by || null, id);
}
// Cash that comes in without a sale (a tip, a wallet top-up, a gift card) or goes out (an expense) moves the open drawer.
function drawerMove(outlet, kind, amount, reason, by) {
  const s = db.prepare('SELECT id FROM drawer_sessions WHERE closed_at IS NULL AND outlet_id = ? ORDER BY id DESC LIMIT 1').get(outlet);
  if (!s || !(amount > 0)) return null;
  return Number(db.prepare('INSERT INTO drawer_movements (session_id, kind, amount, reason, created_by) VALUES (?, ?, ?, ?, ?)').run(s.id, kind, round2(amount), reason, by || null).lastInsertRowid);
}
const drawerIn = (outlet, amount, reason, by) => drawerMove(outlet, 'paid_in', amount, reason, by);

// Discount offers: % off, flat off, or buy-X-get-Y free on one item (the cheapest of its lines is the free one).
function offerValue(code, lines, subtotal) {
  if (!code) return 0;
  if (code.kind === 'bogo') {
    const ls = lines.filter(l => l.product_id === code.product_id && !l.nc_reason && l.unit_price > 0);
    const q = ls.reduce((a, l) => a + l.qty, 0), buy = code.buy_qty || 1, get = code.get_qty || 1;
    const free = Math.floor(q / (buy + get)) * get;
    return free > 0 ? round2(free * Math.min(...ls.map(l => l.unit_price))) : 0;
  }
  if (code.kind === 'flat') return Math.min(subtotal, round2(code.amount));
  return round2(subtotal * code.pct / 100);
}
// The best automatic offer this bill qualifies for.
function bestAutoOffer(lines, subtotal) {
  let best = null, bestValue = 0;
  for (const c of db.prepare('SELECT * FROM discount_codes WHERE active = 1 AND auto = 1 AND needs_mobile = 0').all()) {
    if (c.min_bill > 0 && subtotal < c.min_bill - 0.001) continue;
    const v = offerValue(c, lines, subtotal);
    if (v > bestValue) { best = c; bestValue = v; }
  }
  return best;
}
app.post('/api/offers/check', h(req => {
  const lines = (Array.isArray(req.body?.items) ? req.body.items : []).map(i => ({ product_id: i.product_id || null, qty: Number(i.qty) || 0,
    unit_price: i.nc ? 0 : round2(i.unit_price), nc_reason: i.nc ? 'x' : null, line_total: i.nc ? 0 : round2((Number(i.qty) || 0) * round2(i.unit_price)) }));
  const subtotal = round2(lines.reduce((a, l) => a + l.line_total, 0));
  const code = req.body?.code ? db.prepare('SELECT * FROM discount_codes WHERE code = ? AND active = 1').get(String(req.body.code).toUpperCase()) : bestAutoOffer(lines, subtotal);
  return code ? { code: code.code, name: code.name, kind: code.kind, auto: !req.body?.code, value: offerValue(code, lines, subtotal) } : { code: null, value: 0 };
}));

// Commission for the person who served: a fixed amount per unit, or a % of the line after its share of the discount.
function commissionOf(line, discountShare) {
  if (!line.product_id) return 0;
  const p = db.prepare('SELECT commission_pct, commission_amt FROM products WHERE id = ?').get(line.product_id);
  if (!p) return 0;
  if (p.commission_amt > 0) return round2(p.commission_amt * line.qty);
  if (p.commission_pct > 0) return round2((line.line_total - discountShare) * p.commission_pct / 100);
  return 0;
}

// Online platforms (Swiggy, Zomato…) from Settings: one per line, "Name|commission %".
const platformList = () => String(getSettings().platforms || '').split(/\r?\n/).map(l => l.split('|')).filter(([n]) => n && n.trim())
  .map(([n, pct]) => ({ name: n.trim(), pct: Math.max(0, Number(pct) || 0) }));
const platformOf = name => platformList().find(x => x.name.toLowerCase() === String(name).trim().toLowerCase()) || null;

// Wallet and gift card payments: checked before the bill is saved, spent with it.
function giftCard(code) {
  const g = db.prepare('SELECT * FROM gift_cards WHERE code = ?').get(String(code || '').trim().toUpperCase());
  need(g, `No gift card ${code || ''}`.trim());
  need(g.active, `Gift card ${g.code} is blocked`);
  need(!g.expires_on || g.expires_on >= today(), `Gift card ${g.code} expired on ${fmtShort(g.expires_on)}`);
  return g;
}
function checkStoredValue(payments, customerId) {
  const w = round2(payments.filter(p => p.method === 'wallet').reduce((a, p) => a + p.amount, 0));
  if (w) {
    need(customerId, 'Choose the customer whose wallet pays');
    const c = db.prepare('SELECT name, wallet_balance FROM customers WHERE id = ?').get(customerId);
    need(c && c.wallet_balance >= w - 0.001, `${c?.name || 'The customer'} has only ₹${round2(c?.wallet_balance || 0)} in the wallet`);
  }
  const cards = new Map();
  for (const p of payments.filter(x => x.method === 'gift')) cards.set(p.ref, round2((cards.get(p.ref) || 0) + p.amount));
  for (const [code, amt] of cards) { const g = giftCard(code); need(g.balance >= amt - 0.001, `Gift card ${g.code} has only ₹${g.balance} left`); }
}
function spendStoredValue(payments, orderId, customerId, by, outlet) {
  for (const p of payments) {
    if (p.method === 'wallet') {
      db.prepare('UPDATE customers SET wallet_balance = ROUND(wallet_balance - ?, 2) WHERE id = ?').run(p.amount, customerId);
      db.prepare("INSERT INTO wallet_txns (customer_id, kind, amount, order_id, outlet_id, created_by) VALUES (?, 'spend', ?, ?, ?, ?)").run(customerId, -p.amount, orderId, outlet, by || null);
    } else if (p.method === 'gift') {
      const g = giftCard(p.ref);
      db.prepare('UPDATE gift_cards SET balance = ROUND(balance - ?, 2) WHERE id = ?').run(p.amount, g.id);
      db.prepare("INSERT INTO gift_txns (card_id, kind, amount, order_id, outlet_id, created_by) VALUES (?, 'redeem', ?, ?, ?, ?)").run(g.id, -p.amount, orderId, outlet, by || null);
    }
  }
}
// A refund back into the customer's wallet, or onto the gift card the bill was paid with.
function refundStoredValue(o, method, amount, by) {
  if (method === 'wallet') {
    need(o.customer_id, 'Only a customer on the bill can be refunded to a wallet');
    db.prepare('UPDATE customers SET wallet_balance = ROUND(wallet_balance + ?, 2) WHERE id = ?').run(amount, o.customer_id);
    db.prepare("INSERT INTO wallet_txns (customer_id, kind, amount, order_id, outlet_id, created_by) VALUES (?, 'refund', ?, ?, ?, ?)").run(o.customer_id, amount, o.id, o.outlet_id, by || null);
  } else if (method === 'gift') {
    const t = db.prepare("SELECT card_id FROM gift_txns WHERE order_id = ? AND kind = 'redeem' ORDER BY id DESC LIMIT 1").get(o.id);
    need(t, 'This bill was not paid with a gift card');
    db.prepare('UPDATE gift_cards SET balance = ROUND(balance + ?, 2) WHERE id = ?').run(amount, t.card_id);
    db.prepare("INSERT INTO gift_txns (card_id, kind, amount, order_id, outlet_id, created_by) VALUES (?, 'refund', ?, ?, ?, ?)").run(t.card_id, amount, o.id, o.outlet_id, by || null);
  }
}

// Wallet: top up (the money is taken now, by cash into the drawer or another method) and look at the history.
app.get('/api/customers/:id/wallet', h(req => ({
  balance: db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get(req.params.id)?.wallet_balance ?? 0,
  txns: db.prepare('SELECT * FROM wallet_txns WHERE customer_id = ? ORDER BY id DESC LIMIT 100').all(req.params.id),
})));
app.post('/api/customers/:id/wallet', h(req => {
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
  need(c, 'Customer not found');
  const amount = round2(req.body.amount), method = TIP_METHODS.includes(req.body.method) ? req.body.method : 'cash';
  need(amount > 0 && amount <= 100000, 'Enter an amount from ₹1 to ₹1,00,000');
  tx(() => {
    db.prepare('UPDATE customers SET wallet_balance = ROUND(wallet_balance + ?, 2) WHERE id = ?').run(amount, c.id);
    db.prepare("INSERT INTO wallet_txns (customer_id, kind, amount, method, outlet_id, note, created_by) VALUES (?, 'topup', ?, ?, ?, ?, ?)")
      .run(c.id, amount, method, requestContext().outletId, cleanText(req.body.note, 120) || null, req.user.name);
    if (method === 'cash') drawerIn(requestContext().outletId, amount, `Wallet top-up: ${c.name}`, req.user.name);
  });
  return { balance: db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get(c.id).wallet_balance };
}));

// Gift cards: sold for money now, spent later as a payment method.
app.get('/api/gift-cards', h(req => {
  if (req.query.code) {
    const g = db.prepare('SELECT * FROM gift_cards WHERE code = ?').get(String(req.query.code).trim().toUpperCase());
    need(g, 'No such gift card');
    return { ...g, txns: db.prepare('SELECT * FROM gift_txns WHERE card_id = ? ORDER BY id DESC').all(g.id) };
  }
  return db.prepare('SELECT * FROM gift_cards ORDER BY id DESC LIMIT 300').all();
}));
app.post('/api/gift-cards', h(req => {
  const amount = round2(req.body.amount), method = TIP_METHODS.includes(req.body.method) ? req.body.method : 'cash';
  need(amount > 0 && amount <= 100000, 'Enter an amount from ₹1 to ₹1,00,000');
  const expires = req.body.expires_on ? String(req.body.expires_on) : addDaysStr(today(), 365);
  need(isDate(expires) && expires >= today(), 'The expiry date must be today or later');
  const phone = req.body.phone ? mobileOf(req.body.phone) : null;
  need(!req.body.phone || phone, 'Enter a 10-digit mobile number, or leave it empty');
  let code = String(req.body.code || '').trim().toUpperCase();
  if (code) need(/^[A-Z0-9-]{4,20}$/.test(code), 'A gift card code has 4 to 20 letters or digits');
  else do code = `GC${randomBytes(4).toString('hex').toUpperCase()}`; while (db.prepare('SELECT 1 FROM gift_cards WHERE code = ?').get(code));
  need(!db.prepare('SELECT 1 FROM gift_cards WHERE code = ?').get(code), `Gift card ${code} already exists`);
  const id = tx(() => {
    const gid = Number(db.prepare('INSERT INTO gift_cards (code, initial, balance, name, phone, expires_on, outlet_id, created_by) VALUES (?,?,?,?,?,?,?,?)')
      .run(code, amount, amount, cleanText(req.body.name, 80) || null, phone, expires, requestContext().outletId, req.user.name).lastInsertRowid);
    db.prepare("INSERT INTO gift_txns (card_id, kind, amount, method, outlet_id, created_by) VALUES (?, 'issue', ?, ?, ?, ?)").run(gid, amount, method, requestContext().outletId, req.user.name);
    if (method === 'cash') drawerIn(requestContext().outletId, amount, `Gift card ${code} sold`, req.user.name);
    return gid;
  });
  return db.prepare('SELECT * FROM gift_cards WHERE id = ?').get(id);
}));
app.put('/api/gift-cards/:id', h(req => {
  need(can(req.user, 'approve'), 'Supervisors only');
  db.prepare('UPDATE gift_cards SET active = ? WHERE id = ?').run(req.body.active ? 1 : 0, req.params.id);
  return db.prepare('SELECT * FROM gift_cards WHERE id = ?').get(req.params.id);
}));

// ---------- Sales returns, waive off, payment changes, feedback ----------
// A return is a credit note against the original bill: a bill of its own with negative amounts, so every sales total nets it off.
// The items go back on the shelf (or are written off as waste) and the money goes back by the chosen method.
app.post('/api/orders/:id/return', h(req => {
  const o = loadOrder(req.params.id);
  need(o.type === 'sale' && o.status === 'fulfilled' && o.bill_kind !== 'return', 'Only completed walk-in bills can take a return');
  need(o.bill_kind !== 'comp', 'A complimentary bill has nothing to refund');
  const reason = cleanText(req.body.reason, 200);
  need(reason, 'Say why the items came back');
  const want = (Array.isArray(req.body.items) ? req.body.items : []).map(x => ({ item: o.items.find(i => i.id === Number(x.item_id)), qty: Number(x.qty) })).filter(x => x.qty > 0);
  need(want.length, 'Choose what comes back');
  for (const w of want) {
    need(w.item, 'That item is not on this bill');
    need(w.qty <= round2(w.item.qty - (w.item.returned_qty || 0)) + 0.0001, `Only ${round2(w.item.qty - (w.item.returned_qty || 0))} × ${w.item.name} can still come back`);
  }
  // Each line comes back at what was charged for it: its price, less its share of the bill discount, plus its tax.
  const lines = want.map(({ item, qty }) => {
    const f = qty / item.qty, share = o.subtotal ? o.discount * item.line_total / o.subtotal : 0;
    return { item, qty, line_total: round2(item.line_total * f), discount: round2(share * f), tax: round2((item.tax_amount || 0) * f) };
  });
  const subtotal = round2(lines.reduce((a, l) => a + l.line_total, 0)), discount = round2(lines.reduce((a, l) => a + l.discount, 0));
  const tax = round2(lines.reduce((a, l) => a + l.tax, 0));
  const exactBack = round2(subtotal - discount + (o.tax_inclusive ? 0 : tax));
  const left = round2(o.total + db.prepare("SELECT COALESCE(SUM(total), 0) AS n FROM orders WHERE return_of = ? AND status != 'cancelled'").get(o.id).n);
  const total = Math.min(toRupee(exactBack).total, left);
  const method = String(req.body.refund_method || 'cash');
  need([...TIP_METHODS, 'bank', 'wallet', 'gift', 'none'].includes(method), 'Choose how the money goes back');
  const restock = req.body.restock !== false;
  const id = tx(() => {
    const r = db.prepare(`INSERT INTO orders (type, status, customer_id, fulfillment, pickup_date, subtotal, discount, tax, total, paid, notes, taken_by, outlet_id,
        bill_kind, bill_name, bill_phone, tax_inclusive, fulfilled_at, return_of, counter, cancel_reason)
      VALUES ('sale', 'fulfilled', ?, 'pickup', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'return', ?, ?, ?, datetime('now','localtime'), ?, ?, ?)`).run(
      o.customer_id, today(), -subtotal, -discount, -tax, -total, method === 'none' ? 0 : -total, `Return against ${o.invoice_no || `#${o.id}`}`, req.user.name,
      o.outlet_id, o.bill_name, o.bill_phone, o.tax_inclusive, o.id, requestContext().counter, reason);
    const rid = Number(r.lastInsertRowid);
    db.prepare('UPDATE orders SET round_off = ? WHERE id = ?').run(round2(exactBack - total), rid);
    const ins = db.prepare('INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total, details, tax_rate, tax_amount, hsn) VALUES (?,?,?,?,?,?,?,?,?,?)');
    for (const l of lines) {
      ins.run(rid, l.item.product_id, l.item.name, -l.qty, l.item.unit_price, -l.line_total, l.item.details ? JSON.stringify(l.item.details) : null, l.item.tax_rate, -l.tax, l.item.hsn);
      db.prepare('UPDATE order_items SET returned_qty = returned_qty + ? WHERE id = ?').run(l.qty, l.item.id);
    }
    issueCreditNote(rid);
    if (method !== 'none') {
      db.prepare("INSERT INTO payments (order_id, amount, method, taken_by, note) VALUES (?, ?, ?, ?, 'Refund')").run(rid, -total, method, req.user.name);
      refundStoredValue({ ...o, id: rid }, method, total, req.user.name);
    }
    for (const c of componentLines(lines.map(l => ({ ...l.item, qty: l.qty })))) {
      moveStock(c.product_id, restock ? c.qty : 0, 'refund', { orderId: rid, by: req.user.name, outlet: o.outlet_id });
    }
    settleIfPaid(rid, req.user.name);
    audit(o.id, 'return', { item: lines.map(l => `${fmtQtyS(l.qty)} × ${l.item.name}`).join(', '), old: o.total, now: round2(o.total - total), reason, by: requestContext().approver || req.user.name });
    return rid;
  });
  return loadOrder(id);
}));
const fmtQtyS = q => (Number.isInteger(q) ? String(q) : String(round2(q)));
// Credit notes have their own series: CN/<outlet>/<month>/0001.
function issueCreditNote(id) {
  const o = db.prepare('SELECT id, outlet_id FROM orders WHERE id = ?').get(id);
  const d = today(), month = `CN-${d.slice(0, 7)}`;
  const seq = db.prepare('SELECT COALESCE(MAX(invoice_seq), 0) + 1 AS n FROM orders WHERE outlet_id = ? AND invoice_month = ?').get(o.outlet_id, month).n;
  db.prepare('UPDATE orders SET invoice_no = ?, invoice_month = ?, invoice_seq = ? WHERE id = ?')
    .run(`CN/${branchCode(o.outlet_id)}/${d.slice(2, 4)}${d.slice(5, 7)}/${String(seq).padStart(4, '0')}`, month, seq, id);
}

// Waive off: write off what is left on a bill (a few rupees short, a goodwill gesture). The bill total comes down by it.
app.post('/api/orders/:id/waive', h(req => {
  const o = loadOrder(req.params.id);
  need(o.status !== 'cancelled' && o.status !== 'quote', `This bill is ${o.status}`);
  const bal = round2(o.total - o.paid);
  const amount = req.body.amount == null ? bal : round2(req.body.amount);
  need(amount > 0 && amount <= bal + 0.001, `Only ₹${bal} is left on this bill`);
  const reason = cleanText(req.body.reason, 200);
  need(reason, 'Say why it is waived off');
  tx(() => {
    db.prepare('UPDATE orders SET total = ROUND(total - ?, 2), waived = ROUND(waived + ?, 2) WHERE id = ?').run(amount, amount, o.id);
    audit(o.id, 'waive', { old: o.total, now: round2(o.total - amount), reason, by: requestContext().approver || req.user.name });
    settleIfPaid(o.id, req.user.name);
  });
  return loadOrder(o.id);
}));

// Change how a payment was taken (e.g. cash was really UPI). Logged as an after-print change.
app.post('/api/payments/:id/method', h(req => {
  const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(req.params.id);
  need(p, 'Payment not found');
  need(!p.finance_settled || can(req.user, 'finance'), DUE_MSG);
  const method = String(req.body.method || '');
  need(['cash', 'card', 'upi', 'bank', 'cheque', 'other'].includes(method), 'Choose cash, card, UPI, bank, cheque or other');
  need(!['wallet', 'gift', 'credit', 'online'].includes(p.method), "Wallet, gift card, account and platform payments can't be changed");
  need(method !== p.method, 'That is already the method');
  const reason = cleanText(req.body.reason, 200);
  need(reason, 'Say why the payment method changes');
  tx(() => {
    db.prepare('UPDATE payments SET method = ? WHERE id = ?').run(method, p.id);
    audit(p.order_id, 'payment_method', { item: `₹${Math.abs(p.amount)}`, old: p.method, now: method, reason, by: requestContext().approver || req.user.name });
  });
  return loadOrder(p.order_id);
}));
app.get('/api/orders/:id/audit', h(req => db.prepare('SELECT * FROM order_audit WHERE order_id = ? ORDER BY id').all(req.params.id)));

app.post('/api/orders/:id/feedback', h(req => {
  const o = loadOrder(req.params.id);
  const rating = Math.round(Number(req.body.rating));
  need(rating >= 1 && rating <= 5, 'Choose 1 to 5 stars');
  db.prepare('INSERT INTO feedback (order_id, customer_id, rating, comment, created_by) VALUES (?, ?, ?, ?, ?)')
    .run(o.id, o.customer_id, rating, cleanText(req.body.comment, 500) || null, req.user.name);
  return { ok: true };
}));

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

// ---------- E-invoice (GST IRN) ----------
// For bills to registered buyers: the JSON the e-invoice portal (IRP) takes, in the government's schema 1.1, and a place
// to record the IRN, acknowledgement and signed QR the portal gives back. Uploading needs the bakery's own IRP / GSP login.
function einvoiceJson(o) {
  const s = getSettings();
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(o.customer_id) || {};
  need(c.gstin, `Bill ${o.invoice_no || o.id} has no buyer GSTIN, so it isn't a B2B invoice`);
  need(o.invoice_no, 'The bill has no invoice number yet');
  need(o.invoice_no.length <= 16, `Invoice number ${o.invoice_no} is longer than 16 characters, which the e-invoice portal does not accept. Shorten the outlet code (Outlets → Edit) so new invoice numbers fit.`);
  const inter = isInterState() || (c.gstin && s.state_code && c.gstin.slice(0, 2) !== s.state_code);
  const ddmmyyyy = d => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
  const items = o.items.map((i, n) => {
    const share = o.subtotal ? o.discount * i.line_total / o.subtotal : 0;
    const assessable = round2(i.line_total - share - (o.tax_inclusive ? i.tax_amount || 0 : 0));
    const tax = round2(i.tax_amount || 0), half = round2(tax / 2);
    return { SlNo: String(n + 1), PrdDesc: i.name, IsServc: 'N', HsnCd: i.hsn || s.default_hsn || '1905', Qty: i.qty, Unit: 'NOS',
      UnitPrice: round2(i.unit_price), TotAmt: round2(i.line_total), Discount: round2(share), AssAmt: assessable, GstRt: i.tax_rate || 0,
      IgstAmt: inter ? tax : 0, CgstAmt: inter ? 0 : half, SgstAmt: inter ? 0 : round2(tax - half), TotItemVal: round2(assessable + tax) };
  });
  const sumOf = k => round2(items.reduce((a, x) => a + x[k], 0));
  return {
    Version: '1.1',
    TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: o.bill_kind === 'return' ? 'CRN' : 'INV', No: o.invoice_no, Dt: ddmmyyyy((o.fulfilled_at || o.created_at).slice(0, 10)) },
    SellerDtls: { Gstin: s.gstin || '', LglNm: s.legal_name || s.bakery_name || '', Addr1: (s.address || '').slice(0, 100), Loc: s.city || '', Pin: Number(s.pincode) || 0, Stcd: s.state_code || (s.gstin || '').slice(0, 2) },
    BuyerDtls: { Gstin: c.gstin, LglNm: c.name, Pos: c.gstin.slice(0, 2), Addr1: (c.address || o.delivery_address || '').slice(0, 100) || 'NA', Loc: c.locality || 'NA', Stcd: c.gstin.slice(0, 2) },
    ItemList: items,
    ValDtls: { AssVal: sumOf('AssAmt'), CgstVal: sumOf('CgstAmt'), SgstVal: sumOf('SgstAmt'), IgstVal: sumOf('IgstAmt'), OthChrg: round2(o.delivery_charge || 0),
      RndOffAmt: round2(o.round_off || 0), TotInvVal: round2(Math.abs(o.total)) },
  };
}
const sendJson = (res, name, data) => { res.set('content-type', 'application/json'); res.set('content-disposition', `attachment; filename="${name}"`); res.send(JSON.stringify(data, null, 2)); };
app.get('/api/orders/:id/einvoice.json', (req, res) => {
  try { const o = loadOrder(req.params.id); sendJson(res, `einvoice-${String(o.invoice_no).replace(/\W+/g, '_')}.json`, [einvoiceJson(o)]); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
// Every B2B bill in a period without an IRN yet, for a bulk upload.
app.get('/api/einvoice.json', (req, res) => {
  try {
    const from = isDate(req.query.from) ? req.query.from : today(), to = isDate(req.query.to) ? req.query.to : from;
    const ids = db.prepare(`SELECT o.id FROM orders o JOIN customers c ON c.id = o.customer_id WHERE c.gstin IS NOT NULL AND c.gstin != '' AND o.invoice_no IS NOT NULL
      AND o.status = 'fulfilled' AND o.irn IS NULL AND date(COALESCE(o.fulfilled_at, o.created_at)) BETWEEN ? AND ?`).all(from, to).map(r => r.id);
    sendJson(res, `einvoice-${from}-${to}.json`, ids.map(id => einvoiceJson(loadOrder(id))));
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
app.put('/api/orders/:id/irn', h(req => {
  const o = loadOrder(req.params.id);
  const irn = String(req.body.irn || '').trim();
  need(/^[0-9a-f]{64}$/i.test(irn), 'An IRN is 64 letters and digits');
  db.prepare('UPDATE orders SET irn = ?, irn_ack_no = ?, irn_ack_date = ?, irn_qr = ? WHERE id = ?')
    .run(irn.toLowerCase(), cleanText(req.body.ack_no, 30) || null, cleanText(req.body.ack_date, 30) || null, String(req.body.signed_qr || '').trim().slice(0, 4000) || null, o.id);
  return loadOrder(o.id);
}));
app.get('/api/orders/:id/irn-qr.svg', async (req, res) => {
  const o = db.prepare('SELECT irn_qr FROM orders WHERE id = ?').get(req.params.id);
  if (!o?.irn_qr) return res.status(404).end();
  res.type('image/svg+xml').send(await QRCode.toString(o.irn_qr, { type: 'svg', margin: 1 }));
});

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

// ---------- Invoice numbers ----------
// 26-27/GN/10/0001: financial year (April–March) / outlet short code / month / running number, from 0001 each month per outlet.
// A bill gets its number when it is completed: a walk-in sale at once, an order when it is handed over or delivered.
const branchCode = outletId => String(outletById(outletId)?.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '') || `O${outletId}`;
function issueInvoice(id) {
  const o = db.prepare('SELECT id, outlet_id, invoice_no FROM orders WHERE id = ?').get(id);
  if (!o || o.invoice_no) return;
  const d = today(), y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
  const fy = m >= 4 ? y : y - 1;
  const yy = n => String(n % 100).padStart(2, '0');
  const month = d.slice(0, 7);
  const seq = db.prepare('SELECT COALESCE(MAX(invoice_seq), 0) + 1 AS n FROM orders WHERE outlet_id = ? AND invoice_month = ?').get(o.outlet_id, month).n;
  const no = `${yy(fy)}-${yy(fy + 1)}/${branchCode(o.outlet_id)}/${String(m).padStart(2, '0')}/${String(seq).padStart(4, '0')}`;
  db.prepare('UPDATE orders SET invoice_no = ?, invoice_month = ?, invoice_seq = ? WHERE id = ?').run(no, month, seq, id);
}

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

// ---------- Payment requests ----------
// A shareable link per request. The page shows a UPI QR / app button for the exact amount.
// Without a payment gateway nothing confirms automatically: staff press "Mark paid" when the money lands.
const baseUrl = req => (getSettings().public_url || '').replace(/\/+$/, '') || `${req.protocol}://${req.get('host')}`;
function upiLink(pr) {
  const s = getSettings();
  // A VPA looks like name@bank; keep the @ literal, some UPI apps reject it encoded.
  if (!/^[\w.-]+@[\w.-]+$/.test(s.upi_id || '')) return null;
  const q = new URLSearchParams({ pn: s.upi_name || s.bakery_name || 'Bakery', am: pr.amount.toFixed(2), cu: 'INR', tn: `Order ${pr.order_id}` });
  return `upi://pay?pa=${s.upi_id}&${q}`;
}
const requestView = (req, pr) => ({ ...pr, url: `${baseUrl(req)}/pay/${pr.token}`, upi: upiLink(pr) });

app.post('/api/orders/:id/payment-requests', h(req => {
  const o = loadOrder(req.params.id);
  need(o.bill_kind !== 'due', DUE_MSG);
  need(['quote', 'open', 'ready'].includes(o.status), `Order is ${o.status}`);
  const balance = round2(o.total - o.paid);
  const amount = round2(req.body.amount ?? balance);
  need(amount > 0 && amount <= balance + 0.001, `Amount must be between 1 and ${balance}`);
  const token = randomBytes(12).toString('base64url');
  const r = db.prepare('INSERT INTO payment_requests (order_id, token, amount, created_by) VALUES (?, ?, ?, ?)')
    .run(o.id, token, amount, req.body.taken_by || null);
  const pr = requestView(req, db.prepare('SELECT * FROM payment_requests WHERE id = ?').get(r.lastInsertRowid));
  if (req.body.whatsapp !== false) notify(o.id, 'payment_link', { ref: `pr${pr.id}`, amount, url: pr.url });
  return { ...pr, whatsapp: waQueued(o.id, 'payment_link', `pr${pr.id}`) };
}));
app.get('/api/payment-requests/:id', h(req => {
  const pr = db.prepare('SELECT * FROM payment_requests WHERE id = ?').get(req.params.id);
  if (!pr) throw new HttpError(404, 'Not found');
  return requestView(req, pr);
}));
// Records the money for a payment request: by staff ("Mark paid") or by the gateway. Safe to call twice.
function markRequestPaid(prId, { method = 'upi', by = null, note = null, gatewayPaymentId = null } = {}) {
  return tx(() => {
    const pr = db.prepare('SELECT * FROM payment_requests WHERE id = ?').get(prId);
    need(pr, 'Payment request not found');
    if (pr.status === 'paid') return loadOrder(pr.order_id);
    need(pr.status === 'pending', 'This request is no longer pending');
    const o = loadOrder(pr.order_id);
    need(o.status !== 'cancelled', 'Order is cancelled');
    const amount = Math.min(pr.amount, round2(o.total - o.paid));
    need(amount > 0, 'Nothing left to pay on this order');
    const payId = db.prepare('INSERT INTO payments (order_id, amount, method, taken_by, note) VALUES (?, ?, ?, ?, ?)').run(o.id, amount, method, by, note).lastInsertRowid;
    if (o.bill_kind === 'due') financeSettled(payId);   // a link sent before R39, paid online
    db.prepare('UPDATE orders SET paid = paid + ? WHERE id = ?').run(amount, o.id);
    notify(o.id, 'paid', { ref: `pr${pr.id}`, amount });
    db.prepare("UPDATE payment_requests SET status = 'paid', paid_at = datetime('now','localtime'), gateway_payment_id = COALESCE(?, gateway_payment_id) WHERE id = ?")
      .run(gatewayPaymentId, pr.id);
    confirmIfDeposited(o.id);
    return loadOrder(o.id);
  });
}
app.post('/api/payment-requests/:id/paid', h(req => {
  need(!db.prepare("SELECT 1 FROM payment_requests r JOIN orders o ON o.id = r.order_id WHERE r.id = ? AND o.bill_kind = 'due'").get(req.params.id), DUE_MSG);
  return markRequestPaid(Number(req.params.id), { method: String(req.body.method || 'upi'), by: req.body.taken_by || null });
}));
app.post('/api/payment-requests/:id/cancel', h(req => {
  db.prepare("UPDATE payment_requests SET status = 'cancelled' WHERE id = ? AND status = 'pending'").run(req.params.id);
  return { ok: true };
}));

// QR for the UPI payment, as SVG.
app.get('/pay/:token/qr.svg', async (req, res) => {
  const pr = db.prepare("SELECT * FROM payment_requests WHERE token = ?").get(req.params.token);
  const link = pr && upiLink(pr);
  if (!link) return res.status(404).end();
  res.type('image/svg+xml').send(await QRCode.toString(link, { type: 'svg', margin: 1, width: 240 }));
});

// Customer-facing page. Shows only what the customer needs: shop, order number, items, amount.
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

// ---------- Razorpay (online payment) ----------
// Each payment request gets a Razorpay payment link when the customer chooses to pay online. Razorpay
// confirms the payment by redirecting back (signed) and by webhook (signed); either marks it paid.
const RZP_API = process.env.RAZORPAY_API_BASE || 'https://api.razorpay.com';
const rzpOn = () => { const s = getSettings(); return !!(s.razorpay_key_id && s.razorpay_key_secret); };
async function rzp(method, path, body) {
  const s = getSettings();
  let res, data;
  try {
    // R136: no answer or a server error counts against Razorpay; a refusal of this request (4xx) does not.
    ({ res, data } = await outside.call('razorpay', async signal => {
      const r = await fetch(RZP_API + path, { method, signal, body: body ? JSON.stringify(body) : undefined,
        headers: { authorization: `Basic ${Buffer.from(`${s.razorpay_key_id}:${s.razorpay_key_secret}`).toString('base64')}`, 'content-type': 'application/json' } });
      const d = await r.json().catch(() => ({}));
      if (r.status >= 500) throw new Error(`error ${r.status}`);
      return { res: r, data: d };
    }));
  } catch (e) { throw new HttpError(e.resting ? 503 : 502, `Razorpay: ${e.message}`); }
  if (!res.ok) throw new HttpError(502, `Razorpay: ${data.error?.description || `error ${res.status}`}`);
  return data;
}
const hmacHex = (key, text) => createHmac('sha256', key).update(text).digest('hex');
const sameHex = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
// Asks Razorpay whether a pending request's link has been paid (covers a missed redirect and webhook).
async function rzpReconcile(pr) {
  if (!pr?.gateway_link_id || pr.status !== 'pending' || !rzpOn()) return;
  try {
    const link = await rzp('GET', `/v1/payment_links/${encodeURIComponent(pr.gateway_link_id)}`);
    if (link.status === 'paid') {
      const pid = link.payments?.[0]?.payment_id || null;
      markRequestPaid(pr.id, { method: 'online', note: `Razorpay ${pid || link.id}`, gatewayPaymentId: pid });
    }
  } catch (e) { log.error('razorpay', `status check for request ${pr.id} failed: ${e.message}`); }
}

app.get('/pay/:token/go', async (req, res) => {
  const pr = db.prepare('SELECT * FROM payment_requests WHERE token = ?').get(req.params.token);
  const back = msg => res.redirect(303, `/pay/${encodeURIComponent(req.params.token)}${msg ? `?msg=${msg}` : ''}`);
  try {
    if (!pr || pr.status !== 'pending' || !rzpOn()) return back();
    rateLimit(req, 'pay-go', 20, 600_000);
    if (pr.gateway_url) return res.redirect(303, pr.gateway_url);
    const o = loadOrder(pr.order_id);
    if (o.status === 'cancelled') return back();
    const amount = Math.min(pr.amount, round2(o.total - o.paid));
    if (amount <= 0) return back();
    const s = getSettings();
    const phone = String(o.customer_phone || '').replace(/\D/g, '').slice(-10);
    const customer = { ...(o.customer_name ? { name: o.customer_name } : {}), ...(phone.length === 10 ? { contact: `+91${phone}` } : {}),
      ...(o.customer_email ? { email: o.customer_email } : {}) };
    const link = await rzp('POST', '/v1/payment_links', {
      amount: Math.round(amount * 100), currency: 'INR', accept_partial: false,
      reference_id: `PR${pr.id}-${Date.now().toString(36)}`.slice(0, 40),
      description: `Order #${o.id} · ${s.bakery_name || 'Bakery'}`.slice(0, 200),
      ...(Object.keys(customer).length ? { customer } : {}),
      notify: { sms: false, email: false }, reminder_enable: false,
      callback_url: `${baseUrl(req)}/pay/${pr.token}/done`, callback_method: 'get',
      notes: { payment_request_id: String(pr.id), order_id: String(o.id) },
    });
    db.prepare('UPDATE payment_requests SET gateway_link_id = ?, gateway_url = ? WHERE id = ?').run(link.id, link.short_url, pr.id);
    res.redirect(303, link.short_url);
  } catch (e) {
    log.error('razorpay', `could not start payment: ${e.message}`);
    back('gateway');
  }
});

// Razorpay sends the customer back here; the signature proves the result came from Razorpay.
app.get('/pay/:token/done', (req, res) => {
  const pr = db.prepare('SELECT * FROM payment_requests WHERE token = ?').get(req.params.token);
  const q = req.query;
  try {
    if (pr && rzpOn() && q.razorpay_payment_link_id === pr.gateway_link_id && q.razorpay_payment_link_status === 'paid') {
      const expected = hmacHex(getSettings().razorpay_key_secret,
        `${q.razorpay_payment_link_id}|${q.razorpay_payment_link_reference_id}|${q.razorpay_payment_link_status}|${q.razorpay_payment_id}`);
      if (sameHex(String(q.razorpay_signature || ''), expected)) {
        markRequestPaid(pr.id, { method: 'online', note: `Razorpay ${q.razorpay_payment_id}`, gatewayPaymentId: String(q.razorpay_payment_id) });
      } else log.warn('razorpay', `bad callback signature for request ${pr.id}`);
    }
  } catch (e) { log.error('razorpay', `callback: ${e.message}`); }
  res.redirect(303, `/pay/${encodeURIComponent(req.params.token)}`);
});

// Webhook (set it up in the Razorpay dashboard for the "payment_link.paid" event).
app.post('/razorpay/webhook', (req, res) => {
  const secret = getSettings().razorpay_webhook_secret;
  if (!secret || !req.rawBody || !sameHex(String(req.get('x-razorpay-signature') || ''), hmacHex(secret, req.rawBody))) return res.status(400).json({ ok: false });
  try {
    if (req.body.event === 'payment_link.paid') {
      const linkId = req.body.payload?.payment_link?.entity?.id;
      const pid = req.body.payload?.payment?.entity?.id || null;
      const pr = linkId && db.prepare('SELECT * FROM payment_requests WHERE gateway_link_id = ?').get(linkId);
      if (pr) markRequestPaid(pr.id, { method: 'online', note: `Razorpay ${pid || linkId}`, gatewayPaymentId: pid });
    }
  } catch (e) { log.error('razorpay', `webhook: ${e.message}`); }
  res.json({ ok: true });
});

app.post('/api/settings/razorpay-test', h(async () => {
  need(rzpOn(), 'Enter the Key ID and Key secret first, and save');
  await rzp('GET', '/v1/payment_links?count=1');
  return { ok: true, mode: getSettings().razorpay_key_id.startsWith('rzp_live_') ? 'live' : 'test' };
}));

app.get('/pay/:token', async (req, res) => {
  const pr0 = db.prepare('SELECT * FROM payment_requests WHERE token = ?').get(req.params.token);
  await rzpReconcile(pr0);
  const pr = db.prepare('SELECT * FROM payment_requests WHERE token = ?').get(req.params.token);
  const s = getSettings();
  const page = body => res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pay ${escHtml(s.bakery_name)}</title><style>
:root{--brand:#005954;--ink:#1d2b29;--muted:#66766f;--bg:#f6f3ea;--line:#e3ded0}
@media (prefers-color-scheme:dark){:root{--ink:#f2eee3;--muted:#9cafa9;--bg:#0c1c1a;--line:#26403c}}
body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--ink)}
main{max-width:420px;margin:0 auto;padding:24px 16px}h1{font-size:1.3rem;margin:0}.muted{color:var(--muted)}
.card{background:#fff;color:#1d2b29;border-radius:16px;padding:20px;margin-top:16px;box-shadow:0 2px 12px rgba(0,0,0,.08)}
.amt{font-size:2.2rem;font-weight:800;color:var(--brand)}ul{padding-left:18px;margin:8px 0}
.btn{display:block;text-align:center;background:var(--brand);color:#fff;text-decoration:none;padding:14px;border-radius:12px;font-weight:700;margin-top:14px}
.qr{display:block;margin:12px auto;width:220px;height:220px}.ok{color:#2e7d32;font-weight:700;font-size:1.2rem}
</style></head><body><main><h1>🎂 ${escHtml(s.bakery_name)}</h1>${s.phone ? `<div class="muted">☎ ${escHtml(s.phone)}</div>` : ''}${body}</main></body></html>`);
  if (!pr) return page('<div class="card">This payment link isn’t valid. Please contact the bakery.</div>');
  const o = loadOrder(pr.order_id);
  if (pr.status === 'paid') return page(`<div class="card"><div class="ok">✓ Paid — thank you!</div><div class="muted">Order #${o.id}</div></div>`);
  if (pr.status === 'cancelled' || o.status === 'cancelled') return page('<div class="card">This payment request was cancelled. Please contact the bakery.</div>');
  const link = upiLink(pr);
  const online = rzpOn();
  const when = o.pickup_date ? new Date(`${o.pickup_date}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }) : '';
  page(`<div class="card">
    <div class="muted">Payment for order #${o.id}${o.customer_name ? ` · ${escHtml(o.customer_name)}` : ''}</div>
    <div class="amt">₹${pr.amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</div>
    ${when ? `<div>${o.fulfillment === 'delivery' ? 'Delivery' : 'Pickup'} on ${escHtml(when)}${o.pickup_window ? `, ${escHtml(o.pickup_window)}` : ''}</div>` : ''}
    <ul>${o.items.map(i => `<li>${i.qty} × ${escHtml(i.name)}</li>`).join('')}</ul>
    <div class="muted">Order total ₹${o.total.toLocaleString('en-IN')} · paid so far ₹${o.paid.toLocaleString('en-IN')}</div>
    ${req.query.msg === 'gateway' ? '<p class="muted">Online payment is not available right now. Please pay by UPI below or contact the bakery.</p>' : ''}
    ${online ? `<a class="btn" href="/pay/${escHtml(pr.token)}/go">Pay online · UPI, card, netbanking</a>
      <p class="muted" style="text-align:center;margin:6px 0 0">Secure payment by Razorpay. Your order is confirmed as soon as it's paid.</p>` : ''}
    ${link ? `${online ? '<p class="muted" style="text-align:center;margin-top:18px">Or pay to our UPI ID — the bakery confirms it by hand:</p>' : ''}<a class="btn" ${online ? 'style="background:#fff;color:var(--brand);border:2px solid var(--brand)"' : ''} href="${escHtml(link)}">Pay with a UPI app</a>
      <img class="qr" src="/pay/${escHtml(pr.token)}/qr.svg" alt="UPI QR code for ₹${pr.amount}">
      <div class="muted" style="text-align:center">Or scan with any UPI app · UPI ID ${escHtml(s.upi_id)}</div>`
    : '<p>Please pay at the counter or contact the bakery for payment details.</p>'}
    ${online ? '' : '<p class="muted">The bakery will confirm your order once the payment arrives.</p>'}</div>`);
});

// Change what's on a wholesale order. After the lock time this needs the manager PIN.
app.put('/api/orders/:id/items', h(req => {
  const o = loadOrder(req.params.id);
  need(o.type === 'wholesale', 'Only wholesale orders can be edited line by line');
  need(['open', 'ready'].includes(o.status), `Order is ${o.status}`);
  const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(o.customer_id);
  const ws = wholesalePricing(o.customer_id);
  const prod = db.prepare('SELECT * FROM products WHERE id = ?');
  const lines = (Array.isArray(req.body.items) ? req.body.items : []).filter(i => Number(i.qty) > 0).map(i => {
    const p = prod.get(i.product_id);
    need(p && p.kind === 'standard', 'Unknown product');
    const unit = ws.priceOf(p);
    return { product_id: p.id, name: p.name, qty: Number(i.qty), unit_price: unit, line_total: round2(Number(i.qty) * unit) };
  });
  need(lines.length, 'An order needs at least one item — cancel it instead');
  const subtotal = round2(lines.reduce((s, l) => s + l.line_total, 0));
  const taxed = lineTaxes(lines, 0, !!cust.tax_exempt, !!o.tax_inclusive);
  const tax = taxed.tax;
  const { total, round_off: roundOff } = toRupee(round2(subtotal + (o.tax_inclusive ? 0 : tax) + o.delivery_charge));
  need(total >= o.paid - 0.001, `Already paid ₹${o.paid}; the new total can't be lower`);
  const note = enforceRules(wholesaleViolations(cust, lines, o.pickup_date, round2(total - o.total)), req.body.override_pin);
  tx(() => {
    db.prepare('DELETE FROM order_items WHERE order_id = ?').run(o.id);
    const ins = db.prepare('INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total, tax_rate, tax_amount, hsn) VALUES (?,?,?,?,?,?,?,?,?)');
    for (const l of taxed.lines) ins.run(o.id, l.product_id, l.name, l.qty, l.unit_price, l.line_total, l.tax_rate, l.tax_amount, l.hsn);
    db.prepare('UPDATE orders SET subtotal = ?, discount = 0, tax = ?, total = ?, round_off = ? WHERE id = ?').run(subtotal, tax, total, roundOff, o.id);
    if (note) db.prepare("UPDATE orders SET override_by = ?, override_note = TRIM(COALESCE(override_note || '; ', '') || ?, '; ') WHERE id = ?").run(requestContext().approver || req.body.taken_by, note, o.id);
  });
  return loadOrder(o.id);
}));

// Bulk load for printing several orders at once.
app.get('/api/orders-bulk', h(req => {
  const ids = String(req.query.ids || '').split(',').map(Number).filter(Boolean).slice(0, 200);
  return ids.map(loadOrder);
}));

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
  CANCEL_SLIP_COLS, STOCK_KINDS, cancelSlips, dueBillRows, fmtQtyS, kitchenReportRows, noPoFigures, poView,
  recipeOf, supplierBalance, transferView, zReport,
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

// ---------- Cash drawer ----------
// The bills that count as sales in a drawer's time (R30): walk-in bills when made, orders when handed over and billed.
const drawerBills = s => db.prepare(`SELECT id, type, bill_kind, total, tax, fulfilled_at FROM orders WHERE outlet_id = ? AND status NOT IN ('cancelled', 'quote')
  AND CASE WHEN type = 'sale' THEN created_at ELSE fulfilled_at END BETWEEN ? AND COALESCE(?, datetime('now','localtime'))`).all(s.outlet_id, s.opened_at, s.closed_at);
const billsTotal = bills => round2(bills.reduce((a, b) => a + b.total, 0));
// R31: the sales in this drawer's time, the money taken, and what makes up any difference between them.
function drawerSales(s, pays, isAdvance) {
  const bills = drawerBills(s), counted = new Set(bills.map(b => b.id));
  const sold = bills.filter(b => b.type === 'sale' && b.bill_kind !== 'return'), handed = bills.filter(b => b.type !== 'sale'), returned = bills.filter(b => b.bill_kind === 'return');
  const total = billsTotal(bills), taken = round2(pays.reduce((a, p) => a + p.amount, 0));
  const here = new Map();   // what this drawer took on each bill, advances apart
  let advances = 0, earlier = 0;
  for (const p of pays) {
    if (isAdvance(p)) advances += p.amount;
    else if (counted.has(p.order_id)) here.set(p.order_id, (here.get(p.order_id) || 0) + p.amount);
    else earlier += p.amount;
  }
  const used = new Map(db.prepare(`SELECT p.order_id, SUM(p.amount) AS n FROM payments p JOIN orders o ON o.id = p.order_id
    WHERE o.type = 'order' AND p.amount > 0 AND p.created_at < o.fulfilled_at AND o.id IN (${handed.map(b => b.id).join(',') || 0}) GROUP BY p.order_id`).all().map(r => [r.order_id, r.n]));
  const open = b => round2(b.total - (used.get(b.id) || 0) - (here.get(b.id) || 0));
  const dues = bills.filter(b => b.bill_kind === 'due' && Math.abs(open(b)) > 0.009), others = bills.filter(b => b.bill_kind !== 'due' && Math.abs(open(b)) > 0.009);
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
  return { walkin: { n: sold.length, total: billsTotal(sold) }, orders: { n: handed.length, total: billsTotal(handed) }, returns: { n: returned.length, total: billsTotal(returned) },
    total, tax: round2(bills.reduce((a, b) => a + b.tax, 0)), bills: bills.length, taken, difference: round2(taken - total), why,
    day_total: sameDay.length ? round2(total + sameDay.reduce((a, d) => a + billsTotal(drawerBills(d)), 0)) : null };
}
function zReport(id) {
  const s = db.prepare('SELECT * FROM drawer_sessions WHERE id = ?').get(id);
  if (!s) throw new HttpError(404, 'Drawer session not found');
  const pays = db.prepare(`SELECT p.*, o.type, o.fulfilled_at FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.drawer_session_id = ?`).all(id);
  // An advance is money taken on a pre-order before it is handed over: it is not a sale until the handover bill.
  const isAdvance = p => p.type === 'order' && p.amount > 0 && (!p.fulfilled_at || p.created_at < p.fulfilled_at);
  const moves = db.prepare('SELECT * FROM drawer_movements WHERE session_id = ? ORDER BY id').all(id);
  const byMethod = [...pays.reduce((m, p) => {
    const x = m.get(p.method) || { method: p.method.toUpperCase(), count: 0, taken: 0, refunded: 0 };
    x.count++; if (p.amount < 0) x.refunded = round2(x.refunded - p.amount); else x.taken = round2(x.taken + p.amount);
    return m.set(p.method, x);
  }, new Map()).values()].map(x => ({ ...x, net: round2(x.taken - x.refunded) }));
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
  advances.adjusted = round2(db.prepare(`SELECT COALESCE(SUM(p.amount),0) AS n FROM orders o JOIN payments p ON p.order_id = o.id
    WHERE o.type = 'order' AND o.outlet_id = ? AND o.fulfilled_at >= ? AND o.fulfilled_at <= COALESCE(?, datetime('now','localtime')) AND p.created_at < o.fulfilled_at AND p.amount > 0`).get(s.outlet_id, s.opened_at, s.closed_at).n);
  const orderIds = [...new Set(pays.map(p => p.order_id))];
  const tax = orderIds.length ? db.prepare(`SELECT COALESCE(SUM(tax),0) AS tax, COALESCE(SUM(discount),0) AS discounts FROM orders WHERE id IN (${orderIds.map(() => '?').join(',')}) AND type = 'sale' AND status != 'cancelled'`).get(...orderIds) : { tax: 0, discounts: 0 };
  return {
    ...s, counts: s.counts ? JSON.parse(s.counts) : null, by_method: byMethod, cash, movements: moves, advances, sales: drawerSales(s, pays, isAdvance),
    transactions: orderIds.length, tax: tax.tax, discounts: tax.discounts,
    difference: s.counted_cash != null ? round2(s.counted_cash - (s.expected_cash ?? cash.expected)) : null,
    counted: s.counted_cash,
  };
}
const openDrawer = (outlet = requestContext().outletId) => db.prepare('SELECT * FROM drawer_sessions WHERE closed_at IS NULL AND outlet_id = ? ORDER BY id DESC LIMIT 1').get(outlet);
// Without the right to see it, the cash the drawer should hold stays hidden until it is counted and closed.
const blindZ = (req, z) => (hasRight(req.user, 'drawer.expected') ? z : { ...z, cash: { ...z.cash, expected: null } });
app.get('/api/drawer', h(req => { const s = openDrawer(); return { open: s ? blindZ(req, zReport(s.id)) : null }; }));
app.post('/api/drawer/open', h(req => {
  need(!openDrawer(), 'A drawer is already open — close it first');
  const float = round2(req.body.float);
  need(float >= 0, 'Float cannot be negative');
  const id = Number(db.prepare('INSERT INTO drawer_sessions (opened_by, opening_float, outlet_id) VALUES (?, ?, ?)').run(req.user.name, float, requestContext().outletId).lastInsertRowid);
  return zReport(id);
}));
app.post('/api/drawer/move', h(req => {
  const s = openDrawer();
  need(s, 'Open the drawer first');
  need(['paid_in', 'paid_out'].includes(req.body.kind), 'Choose paid in or paid out');
  const amount = round2(req.body.amount);
  need(amount > 0, 'Amount must be positive');
  need(String(req.body.reason || '').trim(), 'Give a reason');
  db.prepare('INSERT INTO drawer_movements (session_id, kind, amount, reason, created_by) VALUES (?, ?, ?, ?, ?)').run(s.id, req.body.kind, amount, req.body.reason.trim(), req.user.name);
  return blindZ(req, zReport(s.id));
}));
app.post('/api/drawer/close', h(req => {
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
  db.prepare(`UPDATE drawer_sessions SET closed_at = datetime('now','localtime'), closed_by = ?, expected_cash = ?, counted_cash = ?, counts = ?, notes = ? WHERE id = ?`)
    .run(req.user.name, z.cash.expected, counted, JSON.stringify({ ...counts, coins: Number(req.body.coins) || 0 }), req.body.notes || null, s.id);
  return zReport(s.id);
}));
app.get('/api/drawer/sessions/:id', h(req => zReport(Number(req.params.id))));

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

// ---------- Business day: Start of Day, End of Day, late sales ----------
// Like a bank: the day is opened in the morning and closed by the closing staff (maker) and a manager
// (checker). Sales after the close are allowed but recorded as late sales of the closed day. Once the
// roll-over time passes, nothing can be sold until the next day is started — or, if a day was never
// closed, until its End of Day is done.
const currentDay = (outlet = requestContext().outletId) => db.prepare('SELECT * FROM business_days WHERE outlet_id = ? ORDER BY id DESC LIMIT 1').get(outlet);
const hhmm = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
function period(outlet = requestContext().outletId) {
  const d = currentDay(outlet);
  if (!d) return { mode: 'start', day: null };
  const t = today();
  const rolled = d.date < t && (d.date < addDaysStr(t, -1) || hhmm() >= (getSettings().day_rollover_time || '05:00'));
  if (d.status === 'open') return { mode: rolled ? 'unclosed' : 'open', day: d };
  if (rolled) return { mode: d.status === 'closed' ? 'start' : 'unclosed', day: d };
  return { mode: 'late', day: d };          // prepared or closed today: selling continues as late sales
}
const dayEvent = (dayId, kind, by, note = null, data = null) =>
  db.prepare('INSERT INTO day_events (day_id, kind, by_name, note, data) VALUES (?, ?, ?, ?, ?)').run(dayId, kind, by, note, data ? JSON.stringify(data) : null);
const realPayments = "p.method != 'credit'";

// A day's figures are always for one outlet (the current one).
function paymentTotals(date, late, outlet = requestContext().outletId) {
  const rows = db.prepare(`SELECT p.method, COUNT(*) AS n, ROUND(SUM(CASE WHEN p.amount > 0 THEN p.amount ELSE 0 END), 2) AS taken,
      ROUND(SUM(CASE WHEN p.amount < 0 THEN -p.amount ELSE 0 END), 2) AS refunded, ROUND(SUM(p.amount), 2) AS net
    FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.business_date = ? AND p.late = ? AND o.outlet_id = ? AND p.finance_settled = 0 AND ${realPayments}
    GROUP BY p.method ORDER BY p.method`).all(date, late ? 1 : 0, outlet);
  return { rows, net: round2(rows.reduce((a, r) => a + r.net, 0)), byMethod: Object.fromEntries(rows.map(r => [r.method, r.net])) };
}
function lateSummary(date, outlet = requestContext().outletId) {
  const pays = db.prepare(`SELECT p.*, o.type FROM payments p JOIN orders o ON o.id = p.order_id
    WHERE p.business_date = ? AND p.late = 1 AND o.outlet_id = ? AND p.finance_settled = 0 AND ${realPayments} ORDER BY p.id`).all(date, outlet);
  const t = paymentTotals(date, true, outlet);
  return { count: pays.length, orders: new Set(pays.map(p => p.order_id)).size, total: t.net, by_method: t.byMethod, cash: t.byMethod.cash || 0, payments: pays,
    sales: db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM orders WHERE business_date = ? AND late = 1 AND type = 'sale' AND status != 'cancelled' AND outlet_id = ?").get(date, outlet) };
}
// The day's figures, excluding late sales (they are reported separately).
function daySummary(date, outlet = requestContext().outletId) {
  const one = sql => db.prepare(sql).get(date, outlet);
  const sales = one("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total, COALESCE(SUM(tax), 0) AS tax, COALESCE(SUM(CASE WHEN bill_kind = 'comp' THEN 0 ELSE discount END), 0) AS discount FROM orders WHERE business_date = ? AND outlet_id = ? AND late = 0 AND type = 'sale' AND status != 'cancelled'");
  const comp = one("SELECT COUNT(*) AS n, COALESCE(SUM(subtotal), 0) AS value FROM orders WHERE business_date = ? AND outlet_id = ? AND late = 0 AND bill_kind = 'comp' AND status != 'cancelled'");
  const due = one("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total, COALESCE(SUM(total - paid), 0) AS owed FROM orders WHERE business_date = ? AND outlet_id = ? AND late = 0 AND bill_kind = 'due' AND status != 'cancelled'");
  const taken = one("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM orders WHERE business_date = ? AND outlet_id = ? AND late = 0 AND type IN ('order','wholesale') AND status NOT IN ('cancelled','quote')");
  const quotes = one("SELECT COUNT(*) AS n FROM orders WHERE business_date = ? AND outlet_id = ? AND late = 0 AND status = 'quote'");
  const overrides = one("SELECT COUNT(*) AS n FROM orders WHERE business_date = ? AND outlet_id = ? AND late = 0 AND override_note IS NOT NULL");
  const drawers = db.prepare('SELECT id FROM drawer_sessions WHERE business_date = ? AND outlet_id = ? ORDER BY id').all(date, outlet).map(r => zReport(r.id));
  const waste = db.prepare(`SELECT m.kind, ROUND(SUM(-m.qty), 2) AS qty, ROUND(SUM(-m.qty * p.price), 2) AS value, ROUND(SUM(-m.qty * COALESCE(p.cost, 0)), 2) AS cost
    FROM stock_movements m JOIN products p ON p.id = m.product_id WHERE m.business_date = ? AND m.outlet_id = ? AND m.late = 0 AND m.kind IN ('waste','staff') GROUP BY m.kind`).all(date, outlet);
  const w = k => waste.find(x => x.kind === k) || { qty: 0, value: 0, cost: 0 };
  return {
    sales: { n: sales.n, total: round2(sales.total), tax: round2(sales.tax), discount: round2(sales.discount) },
    taken: { n: taken.n, total: round2(taken.total) }, quotes: quotes.n, overrides: overrides.n,
    comp: { n: comp.n, value: round2(comp.value) }, due: { n: due.n, total: round2(due.total), owed: round2(due.owed) },
    payments: paymentTotals(date, false, outlet),
    drawers: drawers.map(z => ({ id: z.id, opened_by: z.opened_by, closed_by: z.closed_by, float: z.cash.float, expected: z.cash.expected, counted: z.counted, difference: z.difference })),
    waste: w('waste'), staff_use: w('staff'),
  };
}
// ---------- Dashboard home: every outlet at a glance ----------
app.get('/api/dashboard', h(() => {
  const t = today();
  const outlets = db.prepare('SELECT * FROM outlets WHERE active = 1 ORDER BY id').all().map(o => {
    const per = period(o.id), d = per.day;
    const one = (sql, ...a) => db.prepare(sql).get(...a);
    const sales = one("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM orders WHERE outlet_id = ? AND type = 'sale' AND status != 'cancelled' AND date(created_at) = ?", o.id, t);
    const taken = one("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM orders WHERE outlet_id = ? AND type != 'sale' AND status NOT IN ('cancelled','quote') AND date(created_at) = ?", o.id, t);
    const pays = db.prepare(`SELECT p.method, ROUND(SUM(p.amount), 2) AS net FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE o.outlet_id = ? AND date(p.created_at) = ? AND ${realPayments} GROUP BY p.method`).all(o.id, t);
    const due = one("SELECT COUNT(*) AS n, COALESCE(SUM(status = 'ready'), 0) AS ready FROM orders WHERE outlet_id = ? AND pickup_date = ? AND type != 'sale' AND status IN ('open','ready')", o.id, t);
    const low = one(`SELECT COUNT(*) AS n FROM products p LEFT JOIN outlet_stock os ON os.product_id = p.id AND os.outlet_id = ?
      LEFT JOIN outlet_products op ON op.product_id = p.id AND op.outlet_id = ?
      WHERE p.active = 1 AND p.track_stock = 1 AND p.kind = 'standard' AND COALESCE(op.active, 1) = 1 AND COALESCE(os.stock, 0) <= p.low_stock`, o.id, o.id).n;
    const expiring = one('SELECT COALESCE(SUM(qty_left), 0) AS q FROM stock_batches WHERE outlet_id = ? AND qty_left > 0 AND expires_on <= ?', o.id, t).q;
    const indents = o.kind === 'kitchen'
      ? one("SELECT COUNT(*) AS n FROM indents WHERE kitchen_id = ? AND status = 'submitted' AND date <= ?", o.id, addDaysStr(t, 1)).n
      : one("SELECT COUNT(*) AS n FROM indents WHERE outlet_id = ? AND status = 'dispatched'", o.id).n;
    return { id: o.id, name: o.name, kind: o.kind, mode: per.mode, day: d && { date: d.date, status: d.status, prepared_by: d.prepared_by, closed_by: d.closed_by },
      drawer_open: !!openDrawer(o.id), sales: { n: sales.n, total: round2(sales.total) }, taken: { n: taken.n, total: round2(taken.total) },
      payments: Object.fromEntries(pays.map(p => [p.method, p.net])), due: due.n, ready: due.ready, low_stock: low, expiring: round2(expiring), indents };
  });
  const quotes = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM orders WHERE status = 'quote'").get();
  const overdue = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total - paid), 0) AS owed FROM orders
    WHERE type = 'wholesale' AND status = 'fulfilled' AND total - paid > 0.009 AND due_date IS NOT NULL AND due_date < ?`).get(t);
  const days = [];
  for (let i = 6; i >= 0; i--) days.push(addDaysStr(t, -i));
  const trend = days.map(date => ({ date, total: round2(db.prepare(`SELECT COALESCE(SUM(total), 0) AS s FROM orders
    WHERE status NOT IN ('cancelled','quote') AND date(created_at) = ?`).get(date).s) }));
  return { today: t, outlets, quotes: { n: quotes.n, total: round2(quotes.total) }, overdue: { n: overdue.n, owed: round2(overdue.owed) }, trend };
}));

function clockedIn() {
  return db.prepare('SELECT t.*, u.name FROM time_entries t JOIN users u ON u.id = t.user_id WHERE t.clock_out IS NULL AND t.outlet_id = ? ORDER BY t.clock_in').all(requestContext().outletId);
}
function trackedProducts() {
  const d = currentDay()?.date || today();
  return db.prepare(`SELECT p.id, p.name, p.category, COALESCE(os.stock, 0) AS stock, COALESCE(op.price, p.price) AS price, p.cost, p.shelf_life_days,
      (SELECT COALESCE(SUM(qty_left), 0) FROM stock_batches b WHERE b.product_id = p.id AND b.outlet_id = ? AND b.qty_left > 0 AND b.expires_on <= ?) AS expiring
    FROM products p LEFT JOIN outlet_stock os ON os.product_id = p.id AND os.outlet_id = ?
      LEFT JOIN outlet_products op ON op.product_id = p.id AND op.outlet_id = ?
    WHERE p.active = 1 AND p.track_stock = 1 AND p.kind = 'standard' AND COALESCE(op.active, 1) = 1 ORDER BY p.category, p.name`).all(requestContext().outletId, d, requestContext().outletId, requestContext().outletId);
}

app.get('/api/day', h(() => {
  const per = period();
  const d = per.day;
  const s = getSettings();
  const can_start = !d || (d.status === 'closed' && d.date < today());
  return { mode: per.mode, today: today(), day: d && { ...d, eod: undefined, summary: undefined }, can_start,
    late: d && d.status !== 'open' ? lateSummary(d.date) : null, rollover: s.day_rollover_time || '05:00', maker_checker: s.eod_maker_checker === '1' };
}));

// ----- Start of Day -----
app.get('/api/day/start', h(() => {
  const d = currentDay();
  return { last: d && { ...d, eod: undefined, summary: undefined }, late: d && d.status === 'closed' ? lateSummary(d.date) : null,
    drawer_open: !!openDrawer(), products: trackedProducts() };
}));
app.post('/api/day/start', h(req => {
  const last = currentDay();
  if (last && last.status !== 'closed') throw new HttpError(409, `${fmtShort(last.date)} hasn't been closed yet — finish its End of Day first`, { code: 'DAY', mode: 'unclosed' });
  need(!last || last.date < today(), 'Today has already been started');
  const late = last ? lateSummary(last.date) : null;
  if (late?.count) need(req.body.late_ack, `Confirm the ${late.count} late sale payment${late.count > 1 ? 's' : ''} from ${fmtShort(last.date)} first`);
  const float = round2(req.body.opening_float);
  need(float >= 0, 'Enter the opening float (0 if none)');
  const baked = (Array.isArray(req.body.baked) ? req.body.baked : []).filter(b => Number(b.qty) > 0);
  const by = req.user.name;
  tx(() => {
    const id = Number(db.prepare('INSERT INTO business_days (outlet_id, date, opened_by, opening_float) VALUES (?, ?, ?, ?)').run(requestContext().outletId, today(), by, float).lastInsertRowid);
    dayEvent(id, 'opened', by, req.body.note || null, { opening_float: float, late_ack: late?.count ? { date: last.date, ...late, payments: undefined } : null });
    for (const b of baked) stockChange(Number(b.product_id), { kind: 'baked', qty: b.qty }, by);
    if (!openDrawer()) db.prepare('INSERT INTO drawer_sessions (opened_by, opening_float, outlet_id) VALUES (?, ?, ?)').run(by, float, requestContext().outletId);
  });
  return { ok: true, day: currentDay() };
}));

// ----- End of Day -----
function eodSheet() {
  const d = currentDay();
  need(d && d.status !== 'closed', 'There is no open day to close');
  const due = db.prepare(`${orderListSql} WHERE o.pickup_date <= ? AND o.status IN ('open','ready') AND o.type IN ('order','wholesale') AND o.outlet_id = ?
    ORDER BY o.pickup_date, o.pickup_window, o.id`).all(d.date, requestContext().outletId);
  const pay = paymentTotals(d.date, false);
  const drawer = openDrawer();
  const s = getSettings();
  return {
    day: { ...d, eod: d.eod ? JSON.parse(d.eod) : null, summary: undefined },
    due, quotes_due: db.prepare("SELECT COUNT(*) AS n FROM orders WHERE pickup_date <= ? AND status = 'quote' AND outlet_id = ?").get(d.date, requestContext().outletId).n,
    drawer_open: drawer ? zReport(drawer.id) : null,
    payments: pay, drawers: daySummary(d.date).drawers,
    products: trackedProducts(),
    pending_links: db.prepare(`SELECT pr.*, c.name AS customer_name FROM payment_requests pr JOIN orders o ON o.id = pr.order_id
      LEFT JOIN customers c ON c.id = o.customer_id WHERE pr.status = 'pending' AND o.status != 'cancelled' AND o.outlet_id = ? ORDER BY pr.id`).all(requestContext().outletId),
    online_waiting: db.prepare("SELECT COUNT(*) AS n FROM orders WHERE status = 'quote' AND channel = 'shop' AND outlet_id = ?").get(requestContext().outletId).n,
    clocked_in: clockedIn().map(e => ({ name: e.name, since: e.clock_in, on_break: !!e.break_started })),
    waste_reasons: String(s.waste_reasons || '').split('\n').map(x => x.trim()).filter(Boolean),
    maker_checker: s.eod_maker_checker === '1',
  };
}
app.get('/api/day/eod', h(() => eodSheet()));

// Orders still due when closing: move them on, or record a no-show (deposit kept, needs a manager).
app.post('/api/day/eod/orders/:id', h(req => {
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
      db.prepare(`UPDATE orders SET status = 'cancelled', notes = TRIM(COALESCE(notes || ' · ', '') || ?) WHERE id = ?`).run(`No-show on ${fmtShort(d.date)}`, o.id);
      dayEvent(d.id, 'order_noshow', by, req.body.note || null, { order_id: o.id, paid: o.paid, total: o.total });
    });
  } else throw new HttpError(400, 'Unknown action');
  return loadOrder(o.id);
}));

// The maker prepares the close: everything is checked and recorded, then it waits for a manager.
app.post('/api/day/eod/prepare', h(req => {
  const sheet = eodSheet();
  const d = sheet.day;
  need(d.status === 'open', 'This day has already been prepared — a manager must approve or send it back');
  need(!sheet.due.length, `${sheet.due.length} order${sheet.due.length > 1 ? 's are' : ' is'} still due — complete, move or mark no-show first`);
  const held = db.prepare('SELECT COUNT(*) AS n FROM held_carts WHERE deleted_at IS NULL').get().n;
  need(!held, `${held} held bill${held > 1 ? 's are' : ' is'} still open: resume or delete ${held > 1 ? 'them' : 'it'} first`);   // R6
  const estimates = db.prepare("SELECT COUNT(*) AS n FROM estimates WHERE status = 'open' AND outlet_id = ?").get(requestContext().outletId).n;
  need(!estimates, `${estimates} estimate${estimates > 1 ? 's are' : ' is'} still waiting at the cashier: collect or void ${estimates > 1 ? 'them' : 'it'} first`);   // R35
  const unpaid = db.prepare("SELECT COUNT(*) AS n FROM orders WHERE cashier_pending = 1 AND status != 'cancelled' AND total - paid > 0.009 AND (stage IS NULL OR cake_settled_at IS NOT NULL)").get().n;
  need(!unpaid, `${unpaid} bill${unpaid > 1 ? 's are' : ' is'} unpaid at the cashier: collect or cancel ${unpaid > 1 ? 'them' : 'it'} first`);   // R35
  need(!sheet.drawer_open, 'Count and close the cash drawer first');
  const b = req.body || {};
  // UPI and card: what the bank / machine says against what the till recorded.
  const recon = {};
  for (const m of ['upi', 'card']) {
    const actual = Number(b.recon?.[m]);
    need(b.recon?.[m] !== '' && b.recon?.[m] != null && Number.isFinite(actual) && actual >= 0, `Enter the ${m.toUpperCase()} total from the ${m === 'upi' ? 'UPI app / bank' : 'card machine'}`);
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
    const counted = round2(l.counted), waste = round2(l.waste || 0), staff = round2(l.staff || 0);
    need(waste >= 0 && staff >= 0 && waste + staff <= counted + 0.001, `${p.name}: waste and staff use can't be more than what's left`);
    const reason = String(l.waste_reason || '').trim();
    if (waste > 0) need(reason, `${p.name}: choose a reason for the waste`);
    return { product_id: p.id, name: p.name, price: p.price, cost: p.cost, system: p.stock, counted, waste, waste_reason: reason || null, staff, carry: round2(counted - waste - staff) };
  });
  const eod = { recon: { ...recon, note: reconNote || null }, leftovers, note: String(b.note || '').trim() || null, clocked_in: sheet.clocked_in.map(c => c.name) };
  db.prepare(`UPDATE business_days SET status = 'closing', prepared_by = ?, prepared_at = datetime('now','localtime'), eod = ? WHERE id = ?`)
    .run(req.user.name, JSON.stringify(eod), d.id);
  dayEvent(d.id, 'prepared', req.user.name, eod.note);
  return { ok: true, day: currentDay() };
}));

app.post('/api/day/eod/reject', h(req => {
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
}));
// Sales made while the close was pending belong to the day again once it reopens.
function unlate(date) {
  for (const t of ['orders', 'stock_movements']) db.prepare(`UPDATE ${t} SET late = 0 WHERE business_date = ? AND late = 1 AND outlet_id = ?`).run(date, requestContext().outletId);
  db.prepare('UPDATE payments SET late = 0 WHERE business_date = ? AND late = 1 AND order_id IN (SELECT id FROM orders WHERE outlet_id = ?)').run(date, requestContext().outletId);
}

// The checker approves with their own PIN; with maker-checker on, it must be someone other than the preparer.
app.post('/api/day/eod/approve', h(req => {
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
    db.prepare(`UPDATE business_days SET status = 'closed', closed_by = ?, closed_at = datetime('now','localtime'), summary = ? WHERE id = ?`)
      .run(u.name, JSON.stringify(daySummary(d.date)), d.id);
    dayEvent(d.id, 'closed', u.name, req.body.note || null);
  });
  let backup = null;
  try { backup = backupNow(db, getSettings(), 'eod').name; } catch (e) { backup = `Backup failed: ${e.message}`; }
  return { ok: true, backup, report: eodReport(d.date) };
}));

app.post('/api/day/reopen', h(req => {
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
}));

app.get('/api/day/history', h(() => db.prepare(`SELECT id, date, status, opened_by, opened_at, prepared_by, prepared_at, closed_by, closed_at
  FROM business_days WHERE outlet_id = ? ORDER BY id DESC LIMIT 60`).all(requestContext().outletId)));
app.get('/api/day/:date/report', h(req => eodReport(req.params.date)));

// The End of Day report, in the same shape as the other reports so it prints and exports the same way.
function eodReport(date) {
  const d = db.prepare('SELECT * FROM business_days WHERE date = ? AND outlet_id = ?').get(date, requestContext().outletId);
  if (!d) throw new HttpError(404, 'No business day on that date');
  const ds = d.status === 'closed' && d.summary ? JSON.parse(d.summary) : daySummary(date);
  const eod = d.eod ? JSON.parse(d.eod) : null;
  const late = lateSummary(date);
  const events = db.prepare('SELECT * FROM day_events WHERE day_id = ? ORDER BY id').all(d.id);
  const methodRows = ['cash', 'upi', 'card', 'online', 'bank', 'other'].map(m => {
    const r = ds.payments.rows.find(x => x.method === m) || { taken: 0, refunded: 0, net: 0 };
    const rc = eod?.recon?.[m];
    return { method: m.toUpperCase(), taken: r.taken, refunded: r.refunded, net: r.net, actual: rc ? rc.actual : null, difference: rc ? rc.difference : null };
  }).filter(r => r.taken || r.refunded || r.actual != null);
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
    { title: 'Payments and reconciliation', columns: [col('method', 'Method'), col('taken', 'Taken', 'money'), col('refunded', 'Refunded', 'money'), col('net', 'Net (till)', 'money'),
      col('actual', 'Bank / machine', 'money'), col('difference', 'Difference', 'money')], rows: methodRows,
      totals: { method: 'Total', taken: sum(methodRows, 'taken'), refunded: sum(methodRows, 'refunded'), net: sum(methodRows, 'net') } },
    { title: 'Sales', columns: [col('what', 'Item'), col('count', 'Count', 'int'), col('amount', 'Amount', 'money')], rows: [
      { what: 'Walk-in sales', count: ds.sales.n, amount: ds.sales.total },
      { what: 'Orders taken (future, wholesale)', count: ds.taken.n, amount: ds.taken.total },
      { what: 'Quotes saved', count: ds.quotes, amount: null },
      { what: 'Discounts on walk-in sales', count: null, amount: ds.sales.discount },
      { what: 'Due bills (still owed)', count: ds.due.n, amount: ds.due.owed },
      { what: 'Complimentary bills (value given)', count: ds.comp.n, amount: ds.comp.value },
      { what: 'Tax on walk-in sales', count: null, amount: ds.sales.tax },
      { what: 'Orders with a manager override', count: ds.overrides, amount: null },
    ] },
    { title: 'Cash drawer', columns: [col('id', '#', 'int'), col('opened_by', 'Opened by'), col('closed_by', 'Closed by'), col('float', 'Float', 'money'),
      col('expected', 'Expected', 'money'), col('counted', 'Counted', 'money'), col('difference', 'Over / short', 'money')], rows: ds.drawers },
  ];
  if (eod) {
    tables.push({ title: 'Leftovers, waste and carry-over', columns: [col('name', 'Product'), col('system', 'Till stock', 'num'), col('counted', 'Counted', 'num'),
      col('waste', 'Waste', 'num'), col('waste_reason', 'Reason'), col('staff', 'Staff use', 'num'), col('carry', 'Carried over', 'num'), col('waste_value', 'Waste value', 'money')],
      rows: eod.leftovers.map(l => ({ ...l, waste_value: round2(l.waste * l.price) })), totals: { name: 'Total', waste: sum(eod.leftovers, 'waste'), staff: sum(eod.leftovers, 'staff'),
        carry: sum(eod.leftovers, 'carry'), waste_value: round2(eod.leftovers.reduce((a, l) => a + l.waste * l.price, 0)) } });
  }
  const resolved = events.filter(e => e.kind === 'order_moved' || e.kind === 'order_noshow').map(e => {
    const x = JSON.parse(e.data || '{}');
    return { order_id: x.order_id, what: e.kind === 'order_moved' ? `Moved to ${fmtShort(x.to)}` : `No-show (deposit kept ₹${x.paid ?? 0})`, by: e.by_name, note: e.note };
  });
  if (resolved.length) tables.push({ title: 'Orders resolved at close', columns: [col('order_id', 'Order', 'int'), col('what', 'Action'), col('by', 'By'), col('note', 'Note')], rows: resolved });
  tables.push({ title: 'Late sales (after the close, not in the totals above)', columns: [col('created_at', 'Time', 'datetime'), col('order_id', 'Order', 'int'),
    col('type', 'Type'), col('method', 'Method'), col('amount', 'Amount', 'money'), col('taken_by', 'By')], rows: late.payments.map(p => ({ ...p, method: p.method.toUpperCase() })),
    totals: { created_at: 'Total', amount: late.total } });
  const notes = [
    ...events.filter(e => ['opened', 'prepared', 'rejected', 'closed', 'reopened'].includes(e.kind))
      .map(e => `${e.kind[0].toUpperCase()}${e.kind.slice(1)} by ${e.by_name || '—'} at ${e.created_at}${e.note ? ` — ${e.note}` : ''}`),
    eod?.recon?.note ? `Reconciliation note: ${eod.recon.note}` : null,
    d.status !== 'closed' ? 'This day is not closed yet: figures may still change.' : null,
  ].filter(Boolean);
  const outletName = db.prepare('SELECT COUNT(*) AS n FROM outlets WHERE active = 1').get().n > 1 ? ` · ${outletById(requestContext().outletId).name}` : '';
  return { kind: 'eod', title: `End of Day${outletName}`, period: { from: date, to: date, label: fmtShort(date) },
    basis_label: d.status === 'closed' ? `Prepared by ${d.prepared_by} · approved by ${d.closed_by}` : `Status: ${d.status}`,
    generated_at: nowLocal(), bakery: getSettings().bakery_name, kpis, tables, notes };
}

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
