// The integrated host must refuse every original-API write that takes money, moves stock, changes a transaction or sends
// to a customer/provider. Synthetic SQLite file + disposable PostgreSQL schema; never opens shop data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = mkdtempSync(join(tmpdir(), 'cg-guard-'));
process.env.DB_PATH = join(folder, 'original.sqlite');
const { app: legacyApp } = await import('../server/index.js');
const { db: legacyDb, setPassword } = await import('../server/db.js');
const { createDatabase } = await import('../server/next/database.js');
const { createDashboardApp, legacyWriteAllowed } = await import('../server/integrated/app.js');

// Every write route the original server defines, read from its source so new routes are covered automatically.
const source = readFileSync(new URL('../server/index.js', import.meta.url), 'utf8');
const routes = [...source.matchAll(/app\.(post|put|delete|patch)\('\/api(\/[^']+)'/g)].map(([, m, p]) => [m.toUpperCase(), p.replace(/:[a-zA-Z]+/g, '1')]);
const MONEY_STOCK_OR_SEND = /^\/(orders|cake-orders|cake-kitchen|payments|payment-requests|tabs|kots|drawer|day|expenses|gift-cards|indents|dispatch|stock|inv|portal|shop|uploads)(\/|$)|\/(wallet|loyalty|credits|payments|generate|stock|invite|send-now|retry|whatsapp-test|razorpay-test)(\/|$)|^\/auth\/(pin|clock|enroll)$|^\/(manager-check|offers\/check|check-order)$/;

test('every money, stock, transaction and sending route is outside the allowlist', () => {
  assert.ok(routes.length > 150, `parsed ${routes.length} routes`);
  const PRINT_COUNT = '/orders/1/printed';   // reprinting history is allowed; it only counts prints
  const leaks = routes.filter(([m, p]) => p !== PRINT_COUNT && MONEY_STOCK_OR_SEND.test(p) && legacyWriteAllowed(m, p));
  assert.ok(legacyWriteAllowed('POST', PRINT_COUNT));
  assert.deepEqual(leaks, []);
  const allowed = routes.filter(([m, p]) => legacyWriteAllowed(m, p)).map(([m, p]) => `${m} ${p}`);
  for (const must of ['PUT /settings', 'POST /customers', 'PUT /products/1', 'PUT /staff/1', 'POST /outlets']) assert.ok(allowed.includes(must), must);
});

test('integrated host refuses money/stock writes and till sessions, keeps configuration', { timeout: 60000 }, async () => {
  const schema = 'guard_' + randomUUID().replaceAll('-', ''), workflowDb = createDatabase({ schema });
  let server;
  try {
    await workflowDb.migrate();
    const password = 'Synthetic-Guard-Only-2026';
    legacyDb.prepare("UPDATE users SET login = 'owner@test.local' WHERE id = 1").run();
    setPassword(1, password);
    server = createDashboardApp({ workflowDb, legacyDb, legacyApp, workflowOptions: { mfaKey: Buffer.alloc(32, 1), payments: { enabled: false }, messaging: { enabled: false } } }).listen(0, '127.0.0.1');
    await new Promise(r => server.once('listening', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    let cookie = '';
    const call = async (method, path, body, headers = { 'x-cg-app': 'dash' }) => {
      const r = await fetch(base + path, { method, headers: { ...headers, 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get('set-cookie'); if (sc && /cg_dash=[^;]+/.test(sc)) cookie = sc.match(/cg_dash=[^;]+/)[0];
      return { status: r.status, data: await r.json().catch(() => null) };
    };
    assert.equal((await call('POST', '/api/auth/dash/login', { login: 'owner@test.local', password })).status, 200);
    const count = t => legacyDb.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
    const before = { expenses: count('expenses'), gift_cards: count('gift_cards'), drawer_sessions: count('drawer_sessions'), orders: count('orders'), stock_movements: count('stock_movements') };

    for (const [method, path, body] of [
      ['POST', '/api/expenses', { category: 'Gas', amount: 100, method: 'cash' }],
      ['POST', '/api/gift-cards', { value: 500, method: 'cash' }],
      ['POST', '/api/drawer/open', { opening_float: 0 }],
      ['POST', '/api/day/start', { opening_float: 0 }],
      ['POST', '/api/tabs', { table: 'T1' }],
      ['POST', '/api/customers/1/wallet', { amount: 100, method: 'cash' }],
      ['POST', '/api/customers/1/loyalty', { points: 100 }],
      ['POST', '/api/wholesale/3/payments', { amount: 100, method: 'cash' }],
      ['POST', '/api/wholesale/generate', {}],
      ['POST', '/api/stock/bulk', { items: [] }],
      ['POST', '/api/products/1/stock', { delta: 5 }],
      ['POST', '/api/indents', {}],
      ['POST', '/api/orders', { items: [] }],
      ['POST', '/api/portal/orders', {}],
      ['POST', '/api/shop/order', {}],
      ['POST', '/api/settings/whatsapp-test', {}],
      ['POST', '/api/inv/stock', {}],
    ]) {
      const r = await call(method, path, body);
      assert.equal(r.status, 403, `${method} ${path} → ${r.status} ${JSON.stringify(r.data)}`);
      assert.ok(['WORKFLOW_REQUIRED', 'MANAGER_ONLY'].includes(r.data?.code), `${method} ${path} refused by the original app, not the guard: ${JSON.stringify(r.data)}`);
    }
    assert.equal((await call('POST', '/razorpay/webhook', {})).status, 403);
    assert.deepEqual({ expenses: count('expenses'), gift_cards: count('gift_cards'), drawer_sessions: count('drawer_sessions'), orders: count('orders'), stock_movements: count('stock_movements') }, before);

    // Till requests (no dashboard header) are refused outright, including PIN sign-in.
    const pin = await call('POST', '/api/auth/pin', { pin: '1234' }, {});
    assert.equal(pin.status, 403); assert.equal(pin.data?.code, 'DASHBOARD_ONLY');
    assert.equal((await call('GET', '/api/products', undefined, {})).status, 403);

    // Configuration still works for the original owner.
    assert.equal((await call('GET', '/api/dashboard')).status, 200);
    const made = await call('POST', '/api/customers', { name: 'Synthetic Guard Customer', phone: '9000000001' });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    assert.equal((await call('PUT', '/api/settings', { receipt_footer: 'Synthetic footer' })).status, 200);
  } finally {
    if (server) await new Promise(r => server.close(r));
    await workflowDb.pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await workflowDb.close();
    legacyDb.close(); rmSync(folder, { recursive: true, force: true });
  }
});
