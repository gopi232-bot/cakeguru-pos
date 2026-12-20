import express from 'express';
import { contextMiddleware, requestContext, runContext } from './platform/context.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupIfDue, backupNow } from './backup.js';
import { db, getSettings, uploadsDir } from './db.js';
import { backupsDir } from './paths.js';
import { registerFinanceWorkspace } from './features/finance/routes.js';
import { proxyTrust } from './platform/proxy.js';
import { HUB, hubGuard, modules, outside, root } from './app-parts.js';
import { backupCloudIfDue } from './hub-backup.js';
import { log, pruneLogs, useContext } from './log.js';
import { migrateShop } from './migrate.js';
import { UPLOAD_LIMITS } from './lib/http.js';
import { fmtShort } from './lib/dates.js';
// Sprints 4 to 6: features in their own folders (server/features/*/README.md).
import { registerSettings } from './features/settings/routes.js';
import { registerOutlets } from './features/outlets/routes.js';
import { registerAccess } from './features/staff/access.js';
import { registerSignIn, registerStaff } from './features/staff/routes.js';
import { lockouts } from './features/staff/sign-in.js';
import { registerReports } from './features/reports/routes.js';
import { registerBundles, registerDepartments, registerProducts } from './features/products/routes.js';
import { registerStock } from './features/stock/routes.js';
import { registerCustomers } from './features/customers/routes.js';
import { registerExpenses } from './features/expenses/routes.js';
import { registerKitchen, registerKotBoard, registerTables } from './features/kitchen/routes.js';
import {
  registerAudits,
  registerMaterials,
  registerPurchaseOrders,
  registerPurchases,
  registerStoresHome,
  registerSuppliers,
  registerTransfers,
} from './features/inventory/routes.js';
import { registerWhatsApp } from './features/whatsapp/routes.js';
import { registerPortal, registerStanding, registerWholesale, registerWholesaleInvoices } from './features/wholesale/routes.js';
import { registerProduction } from './features/production/routes.js';
import { registerOnlineShop } from './features/online-shop/routes.js';
import { registerSavedReports } from './features/saved-reports/routes.js';
import { registerBackups } from './features/backups/routes.js';
import { registerBakeryExport, registerHeadOffice, registerHubBilling, registerSites } from './features/cloud/routes.js';
import { hubAccounts, hubBilling, hubDb, hubHealth, hubStore, openCloud, siteSync, statusLight } from './features/cloud/service.js';
import { autoGenerate } from './features/wholesale/standing.js';
import { runDueReports } from './features/saved-reports/service.js';
import { waFlush, waReminders } from './features/whatsapp/service.js';
import { registerCakeConfig, registerCakeForm, registerPhotoUploads } from './features/cakes/routes.js';
import { registerEstimates, registerOrderRules, registerOrders, registerSeasons } from './features/orders/routes.js';
import { registerCollect, registerDiscountCodes, registerEInvoice, registerSettlement } from './features/billing/routes.js';
import { registerDueBills, registerPaymentRequests, registerRazorpay, registerReturns } from './features/payments/routes.js';
import { registerCashDrawer, registerDayClose } from './features/day-close/routes.js';
import { period } from './features/day-close/service.js';
import { buildReport, REPORTS } from './features/reports/service.js';

export const app = express();
app.use(contextMiddleware);
// R130: every log line carries the request ID, the signed-in person and the route.
useContext(() => {
  const c = requestContext();
  return { requestId: c.requestId, user: c.user, route: c.route };
});
app.use((req, res, next) => {
  requestContext().route = `${req.method} ${req.path}`;
  next();
});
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
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(), payment=()'); // microphone: voice notes for decorators
  // No inline scripts anywhere, so scripts are locked to this site. Inline style attributes are used, hence unsafe-inline for styles only.
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
      "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  );
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
});
// R127: the BakeWise cloud on the internet answers only what the cloud needs.
if (hubGuard.on) app.use(hubGuard.guard);
// Digital Asset Links: proves to Android that the Play Store apps belong to this site, so they open full-screen.
app.get('/.well-known/assetlinks.json', (req, res) => {
  const s = getSettings();
  const prints = String(s.android_cert_sha256 || '')
    .split(/\s+/)
    .map(x => x.trim().toUpperCase())
    .filter(x => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(x));
  const pkgs = [s.android_staff_package, s.android_shop_package].map(x => String(x || '').trim()).filter(Boolean);
  res.json(
    prints.length
      ? pkgs.map(package_name => ({
          relation: ['delegate_permission/common.handle_all_urls'],
          target: { namespace: 'android_app', package_name, sha256_cert_fingerprints: prints },
        }))
      : [],
  );
});
app.get('/healthz', (req, res) => {
  try {
    db.prepare('SELECT 1').get();
    res.json({ ok: true });
  } catch {
    res.status(500).json({ ok: false });
  }
});

// Live data is never kept by the browser: a till must always see the current day, bills and rights.
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// R140: photos, voice notes and Excel files arrive as base64 in JSON, so only the routes that take a file accept up to
// 12 MB; every other request is limited to 2 MB. The Razorpay webhook is verified against the exact bytes received, so keep them.
const FILE_ROUTES =
  /^\/api\/(uploads(\/audio)?|cake-kitchen\/photo|shop\/upload|products\/upload\/(preview|confirm)|inv\/materials\/import\/(preview|confirm)|finance-workspace\/(salary|bulk)-upload)$/;
const keepRaw = (req, res, buf) => {
  if (req.originalUrl.startsWith('/razorpay/webhook')) req.rawBody = buf;
};
const bigJson = express.json({ limit: '12mb', verify: keepRaw }),
  smallJson = express.json({ limit: '2mb', verify: keepRaw });
app.use((req, res, next) => (FILE_ROUTES.test(req.path) ? bigJson : smallJson)(req, res, next));
// R126: modules that are off refuse new work on the server, whatever the screen shows.
app.use('/api', modules.guard);
registerFinanceWorkspace(app, db);
if (process.env.FINANCE_ROOT === '1') app.get('/', (req, res) => res.redirect('/finance'));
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

// Staff, sign-in and the rights check

// The rights check on every request.
registerAccess(app);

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
const ONCE =
  /^\/(orders|cake-orders|orders\/\d+\/(payments|fulfill|refund-out|return|waive)|cake-orders\/\d+\/settle|estimates\/\d+\/convert|due-bills\/\d+\/settle|wholesale\/\d+\/payments|payment-requests\/\d+\/paid|expenses|drawer\/(move|close)|day\/eod\/(prepare|approve)|gift-cards|customers\/\d+\/wallet)$/;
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
  const m = req.method,
    p = req.path,
    b = req.body || {};
  const selling =
    (m === 'POST' &&
      (p === '/orders' ||
        p === '/cake-orders' ||
        /^\/tabs(\/\d+\/(items|bill))?$/.test(p) ||
        /^\/orders\/\d+\/(payments|fulfill)$/.test(p) ||
        /^\/dispatch\/\d+\/delivered$/.test(p) ||
        /^\/payment-requests\/\d+\/paid$/.test(p) ||
        /^\/wholesale\/\d+\/payments$/.test(p) ||
        (p === '/stock/bulk' && b.kind !== 'baked') ||
        /^\/products\/\d+\/stock$/.test(p) ||
        /^\/orders\/\d+\/(return|waive|refund-out)$/.test(p) ||
        /^\/estimates\/\d+\/(convert|return|void)$/.test(p) ||
        /^\/customers\/\d+\/wallet$/.test(p) ||
        p === '/gift-cards' ||
        p === '/expenses')) ||
    (m === 'PATCH' && /^\/orders\/\d+$/.test(p) && b.status === 'cancelled');
  const drawer = m === 'POST' && /^\/drawer\/(open|move)$/.test(p);
  if (!selling && !drawer) return next();
  const per = period();
  if (per.mode === 'start') return res.status(409).json({ error: 'Start the day before selling', code: 'DAY', mode: per.mode });
  if (per.mode === 'unclosed')
    return res
      .status(409)
      .json({ error: `${fmtShort(per.day.date)} hasn't been closed yet — a manager must finish its End of Day first`, code: 'DAY', mode: per.mode });
  if (drawer && per.mode !== 'open')
    return res.status(409).json({ error: 'The day is closed — the drawer opens again at Start of Day', code: 'DAY', mode: per.mode });
  next();
});

// Sign-in, dashboard sign-in, your own account, trusted devices: server/features/staff/routes.js
registerSignIn(app);

// Outlets, outlet menus, dispatch slots, indents
registerOutlets(app);

// Time clock and staff management
registerStaff(app);

// Settings
registerSettings(app, { hubGuard, modules });

// Products
registerProducts(app);

// Bundles
registerBundles(app);

// Departments
registerDepartments(app);

// Stock
registerStock(app);

// Customers
registerCustomers(app);

// Custom cake configuration
registerCakeConfig(app);

// Photo uploads (inspiration / print images)
registerPhotoUploads(app);

// Seasons & closures
registerSeasons(app);

// Order rules
registerOrderRules(app);

// Discount codes (owner only; the till lists the active ones)
registerDiscountCodes(app);

// Cake order form
registerCakeForm(app);

// Orders
registerOrders(app);

// Estimates (R3, R36)
registerEstimates(app);

// Rush hour (R38)
registerCollect(app);

// Due bills
registerDueBills(app);

// After-print audit, settlement, offers, wallet, gift cards, platforms
registerSettlement(app);

// Sales returns, waive off, payment changes, feedback
registerReturns(app);

// Expenses (paid from the till or elsewhere)
registerExpenses(app);

// KOT board
registerKotBoard(app);

// E-invoice (GST IRN)
registerEInvoice(app);

// Inventory
registerMaterials(app);

// Suppliers
registerSuppliers(app);

// Purchases and returns
registerPurchases(app);

// Purchase orders
registerPurchaseOrders(app);

// Month-end audit
registerAudits(app);

// Stores home
registerStoresHome(app);

// Transfers and indents
registerTransfers(app);

// Live kitchen
registerKitchen(app);

// Dine-in tables
registerTables(app);

// Payment requests
registerPaymentRequests(app);

// WhatsApp (Cloud API)
registerWhatsApp(app);

// Razorpay (online payment)
registerRazorpay(app);

// Wholesale
registerWholesale(app);

// Wholesale standing orders
registerStanding(app);

// Wholesale
registerWholesaleInvoices(app);

// Production planning
registerProduction(app);

// Online shop (public)
registerOnlineShop(app);

// Wholesale portal
registerPortal(app);

// ---------- Pages ----------
app.get('/shop', (req, res) => res.sendFile(join(root, 'public', 'shop.html')));
app.get('/portal', (req, res) => res.sendFile(join(root, 'public', 'portal.html')));
app.get('/dashboard', (req, res) => res.sendFile(join(root, 'public', 'dashboard.html')));
// R117: head-office sign-in, only on the BakeWise cloud.
app.get('/cloud', (req, res, next) => (process.env.SYNC_ROLE === 'hub' ? res.sendFile(join(root, 'public', 'cloud.html')) : next()));

// Reports
registerReports(app);

// Cash drawer
registerCashDrawer(app);

// Saved & scheduled reports
registerSavedReports(app);

// Dashboard home
registerDayClose(app);

// Backups (admin)
registerBackups(app);

// ---------- Cloud start-up ----------
await openCloud(app);

// Sites and the cloud copy (R70, docs/multi-site-sync-plan.md Stage 1)
registerSites(app);

// Head-office sign-in on the BakeWise cloud (R117)
registerHeadOffice(app);

// One bakery out of, or back into, the BakeWise cloud (R118)
registerBakeryExport(app);

// BakeWise invoicing its bakeries (R120)
registerHubBilling(app);

// ---------- Start ----------
// R142: the shop's numbered migrations run last, once every module has made its tables. A backup first when a new
// one runs on a database with bills in it.
export const schema = migrateShop(db, { backup: () => backupNow(db, getSettings(), 'migration') });

// For the scripts and tests.
export { buildReport, hubAccounts, hubBilling, hubDb, hubHealth, hubStore, lockouts, modules, outside, REPORTS, siteSync, statusLight, UPLOAD_LIMITS };

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

export function startServer() {
  return app.listen(PORT, HOST, () =>
    runContext({}, () => {
      log.info('server', `BakeWise POS running at http://localhost:${PORT}`);
      pruneLogs();
      setInterval(() => pruneLogs(), 86_400_000).unref();
      backupIfDue(db, getSettings());
      setInterval(() => runContext({}, () => backupIfDue(db, getSettings())), 60 * 1000);
      // The cloud is not a till: no standing orders, report emails or reminders of its own (R127).
      if (HUB) {
        setInterval(() => runContext({}, () => hubHealth.check().catch(e => log.error('alerts', e.message))), 30_000).unref(); // R132
        if (hubDb.kind !== 'pg') return;
        const nightly = () => backupCloudIfDue(hubDb, [backupsDir, process.env.BACKUP_DIR].filter(Boolean), getSettings());
        nightly();
        setInterval(() => runContext({}, nightly), 60 * 1000);
        return;
      }
      siteSync.start();
      autoGenerate();
      setInterval(() => runContext({}, autoGenerate), 30 * 60 * 1000);
      runDueReports();
      setInterval(() => runContext({}, runDueReports), 60 * 1000);
      setInterval(
        () =>
          runContext({}, () => {
            try {
              waReminders();
            } catch (e) {
              log.error('whatsapp', `reminders: ${e.message}`);
            }
          }),
        60 * 1000,
      );
      waFlush().catch(e => log.error('jobs', e.message));
      setInterval(() => runContext({}, () => outside.runDue().catch(e => log.error('jobs', e.message))), 15 * 1000); // R137
    }),
  );
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // A crash is written down before the app stops; the startup task (or start.cmd) starts it again.
  process.on('uncaughtException', e => {
    log.error('server', e);
    process.exit(1);
  });
  process.on('unhandledRejection', e => log.error('server', e instanceof Error ? e : String(e)));
  startServer();
}
