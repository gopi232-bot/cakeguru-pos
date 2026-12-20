// Multi-site sync, the cloud side (the hub): the BakeWise cloud, one shared database for every bakery (R70, R116). Stage 1 "Sales up".
// Each site sends its outbox here. Every record is stored once, keyed by bakery + site + table + record id,
// so a batch sent twice, or resent after a cut line, changes nothing.
// Bakeries are kept apart by the data itself, not only by the screens:
//  - a site key belongs to one site of one bakery, and the bakery always comes from the key, never from what the site sends;
//  - every record carries its bakery, and a foreign key refuses a record whose site is not in that bakery;
//  - every read goes through forBakery(id), so there is no way to read records without naming the bakery.
// The store runs on SQLite or, with HUB_DATABASE_URL, on hosted PostgreSQL (R112, R121; server/hub-db.js), where each
// bakery's work runs as a restricted role that row-level security locks to that bakery (server/sync-hub-postgres.sql).
// Sites never run PostgreSQL.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { SYNC_PROTOCOL, SYNC_TABLES } from './sync-site.js';
import { log } from './log.js';
import { insertMany, nowLocal, sqliteHubDb } from './hub-db.js';
import { bakeryCode, checkModules, cleanPlan } from './modules.js';
import { healthTablesSqlite } from './hub-health.js';

const sha = v => createHash('sha256').update(String(v)).digest('hex');
// R119: WhatsApp messages included per outlet each calendar month in the BakeWise plan (docs/national-plan.md).
export const WA_INCLUDED = 1000;
const fail = (status, message, extra) => Object.assign(new Error(message), { status, extra });
const hasColumn = (db, t, c) => db.prepare(`PRAGMA table_info(${t})`).all().some(x => x.name === c);

function createTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS hub_bakeries (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    active     INTEGER NOT NULL DEFAULT 1,
    created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE TABLE IF NOT EXISTS hub_sites (
    bakery_id    INTEGER NOT NULL REFERENCES hub_bakeries(id),
    site_no      INTEGER NOT NULL,
    name         TEXT NOT NULL,
    token_hash   TEXT NOT NULL UNIQUE,               -- only a hash of the site key is kept
    last_seq     INTEGER NOT NULL DEFAULT 0,         -- the last outbox entry stored from this site
    last_batch_at TEXT,                              -- when the site last sent work (the "last updated" time)
    pending      INTEGER NOT NULL DEFAULT 0,         -- what the site said was still waiting to send
    app_version  TEXT,
    clock_skew_s INTEGER,                            -- site clock minus hub clock, in seconds
    active       INTEGER NOT NULL DEFAULT 1,
    created_by   TEXT,
    created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    resend       INTEGER NOT NULL DEFAULT 0,         -- 1 after a restore (R118): the site is asked to send everything again
    PRIMARY KEY (bakery_id, site_no)
  );
  CREATE TABLE IF NOT EXISTS hub_records (
    bakery_id   INTEGER NOT NULL,
    site_no     INTEGER NOT NULL,
    tbl         TEXT NOT NULL,
    pk          TEXT NOT NULL,
    data        TEXT,                                -- the record as the site last sent it
    deleted     INTEGER NOT NULL DEFAULT 0,
    seq         INTEGER NOT NULL,
    changed_at  TEXT,                                -- site time of the change
    received_at TEXT NOT NULL,
    PRIMARY KEY (bakery_id, site_no, tbl, pk),
    FOREIGN KEY (bakery_id, site_no) REFERENCES hub_sites(bakery_id, site_no)
  );
  CREATE INDEX IF NOT EXISTS idx_hub_records_tbl ON hub_records(bakery_id, tbl, site_no);`);
}

function prepareSqlite(db) {
  db.exec('PRAGMA foreign_keys = ON');
  // A hub made before R116 held one bakery: its sites and records become bakery 1.
  const old = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'hub_sites'").get() && !hasColumn(db, 'hub_sites', 'bakery_id');
  if (old) {
    db.exec('PRAGMA foreign_keys = OFF; BEGIN; ALTER TABLE hub_sites RENAME TO hub_sites_old; ALTER TABLE hub_records RENAME TO hub_records_old; DROP INDEX IF EXISTS idx_hub_records_tbl;');
    try {
      createTables(db);
      db.exec(`INSERT INTO hub_bakeries (id, name, created_by) VALUES (1, 'Bakery 1', 'moved from the one-bakery cloud copy');
        INSERT INTO hub_sites (bakery_id, site_no, name, token_hash, last_seq, last_batch_at, pending, app_version, clock_skew_s, active, created_by, created_at)
          SELECT 1, site_no, name, token_hash, last_seq, last_batch_at, pending, app_version, clock_skew_s, active, created_by, created_at FROM hub_sites_old;
        INSERT INTO hub_records (bakery_id, site_no, tbl, pk, data, deleted, seq, changed_at, received_at)
          SELECT 1, site_no, tbl, pk, data, deleted, seq, changed_at, received_at FROM hub_records_old;
        DROP TABLE hub_records_old; DROP TABLE hub_sites_old; COMMIT; PRAGMA foreign_keys = ON;`);
    } catch (e) { db.exec('ROLLBACK; PRAGMA foreign_keys = ON;'); throw e; }
  } else createTables(db);
  for (const [c, t] of [['modules', 'TEXT'], ['outlet_limit', 'INTEGER'], ['plan_by', 'TEXT'], ['plan_at', 'TEXT']]) {   // R126
    if (!hasColumn(db, 'hub_bakeries', c)) db.exec(`ALTER TABLE hub_bakeries ADD COLUMN ${c} ${t}`);
  }
  if (!hasColumn(db, 'hub_sites', 'resend')) db.exec('ALTER TABLE hub_sites ADD COLUMN resend INTEGER NOT NULL DEFAULT 0');
  healthTablesSqlite(db);   // R131: every cloud has it, so the whole-cloud backup always finds it
}

// The cloud's store on either database (server/hub-db.js). Every method is async.
export function createHubStore(q) {
  if (q.kind === 'sqlite') prepareSqlite(q.raw);
  const { j, jn, jpk } = q;
  // R126: no modules saved means every module (a bakery added before plans).
  const withPlan = ({ modules, outlet_limit, ...b }) => ({ ...b, plan: cleanPlan({ code: bakeryCode(b.id), modules: modules == null ? null : JSON.parse(modules), outlet_limit }) });
  const planValues = p => {
    const modules = p.modules == null ? null : JSON.stringify(checkModules(p.modules));
    const limit = p.outlet_limit === '' || p.outlet_limit == null ? null : Number(p.outlet_limit);
    if (limit !== null && !(Number.isInteger(limit) && limit >= 1 && limit <= 9999)) throw fail(400, 'The number of outlets is a whole number from 1, or empty for no limit');
    return [modules, limit];
  };
  const bakery = async id => { const b = await q.get('SELECT * FROM hub_bakeries WHERE id = ?', Number(id)); return b ? withPlan(b) : null; };
  const needBakery = async id => { const b = await bakery(id); if (!b) throw fail(404, 'No such bakery in the BakeWise cloud'); return b; };

  // Everything a head office may read, for one bakery only. Every query names the bakery, and on PostgreSQL each read
  // runs as the restricted role for that bakery, so the database itself refuses other bakeries' rows.
  async function forBakery(bakeryId) {
    const b = await needBakery(bakeryId), id = b.id;
    const scoped = fn => q.asBakery(id, fn);
    return {
      bakery: b,
      sites: () => scoped(t => t.all(`SELECT site_no, name, last_seq, last_batch_at, pending, app_version, clock_skew_s, active, created_at
        FROM hub_sites WHERE bakery_id = ? ORDER BY site_no`, id)),
      // Live records of one table, as the sites sent them.
      records: (tbl, siteNo) => scoped(async t => {
        const rows = siteNo == null ? await t.all('SELECT site_no, pk, data FROM hub_records WHERE bakery_id = ? AND tbl = ? AND deleted = 0', id, tbl)
          : await t.all('SELECT site_no, pk, data FROM hub_records WHERE bakery_id = ? AND tbl = ? AND site_no = ? AND deleted = 0', id, tbl, siteNo);
        return rows.map(r => ({ site_no: r.site_no, pk: r.pk, ...q.data(r.data) }));
      }),
      // The head-office figures for one business date, per site and outlet.
      figures: date => scoped(async t => {
        const outlets = await t.all(`SELECT site_no, ${jn('r.data', 'id')} AS outlet_id, ${j('r.data', 'name')} AS name FROM hub_records r WHERE bakery_id = ? AND tbl = 'outlets' AND deleted = 0`, id);
        const bills = await t.all(`SELECT site_no, ${jn('o.data', 'outlet_id')} AS outlet_id, COUNT(*) AS bills, ROUND(SUM(${jn('o.data', 'total')}), 2) AS total
          FROM hub_records o WHERE bakery_id = ? AND tbl = 'orders' AND deleted = 0 AND ${j('o.data', 'invoice_no')} IS NOT NULL AND ${j('o.data', 'status')} != 'cancelled' AND ${j('o.data', 'business_date')} = ?
          GROUP BY site_no, ${jn('o.data', 'outlet_id')}`, id, date);
        const money = await t.all(`SELECT p.site_no, ${jn('o.data', 'outlet_id')} AS outlet_id,
            ROUND(SUM(CASE WHEN ${jn('p.data', 'amount')} > 0 THEN ${jn('p.data', 'amount')} ELSE 0 END), 2) AS taken,
            ROUND(-SUM(CASE WHEN ${jn('p.data', 'amount')} < 0 THEN ${jn('p.data', 'amount')} ELSE 0 END), 2) AS refunded
          FROM hub_records p JOIN hub_records o ON o.bakery_id = p.bakery_id AND o.site_no = p.site_no AND o.tbl = 'orders' AND o.pk = ${jpk('p.data', 'order_id')}
          WHERE p.bakery_id = ? AND p.tbl = 'payments' AND p.deleted = 0 AND ${j('p.data', 'method')} != 'credit' AND ${j('p.data', 'business_date')} = ?
          GROUP BY p.site_no, ${jn('o.data', 'outlet_id')}`, id, date);
        const key = r => `${r.site_no}|${r.outlet_id}`;
        const by = new Map();
        const row = r => by.get(key(r)) || by.set(key(r), { site_no: r.site_no, outlet_id: r.outlet_id, bills: 0, sales: 0, taken: 0, refunded: 0 }).get(key(r));
        for (const o of outlets) row(o).outlet = o.name;
        for (const x of bills) Object.assign(row(x), { bills: x.bills, sales: x.total || 0 });
        for (const m of money) Object.assign(row(m), { taken: m.taken || 0, refunded: m.refunded || 0 });
        for (const r of by.values()) {
          r.last_bill = (await t.get(`SELECT ${j('o.data', 'invoice_no')} AS no FROM hub_records o WHERE bakery_id = ? AND tbl = 'orders' AND deleted = 0 AND site_no = ?
            AND ${jn('o.data', 'outlet_id')} = ? AND ${j('o.data', 'invoice_no')} IS NOT NULL ORDER BY ${j('o.data', 'invoice_month')} DESC, ${jn('o.data', 'invoice_seq')} DESC LIMIT 1`,
            id, r.site_no, r.outlet_id))?.no || null;
        }
        return [...by.values()].sort((a, c) => a.site_no - c.site_no || a.outlet_id - c.outlet_id);
      }),
      // R119: WhatsApp messages sent in one calendar month (YYYY-MM), per site and outlet, for the plan's allowance.
      whatsapp: month => scoped(async t => {
        const rows = await t.all(`SELECT m.site_no, ${jn('o.data', 'outlet_id')} AS outlet_id, COUNT(*) AS sent
          FROM hub_records m JOIN hub_records o ON o.bakery_id = m.bakery_id AND o.site_no = m.site_no AND o.tbl = 'orders' AND o.pk = ${jpk('m.data', 'order_id')}
          WHERE m.bakery_id = ? AND m.tbl = 'whatsapp_messages' AND m.deleted = 0 AND ${j('m.data', 'status')} = 'sent' AND substr(${j('m.data', 'sent_at')}, 1, 7) = ?
          GROUP BY m.site_no, ${jn('o.data', 'outlet_id')} ORDER BY 1, 2`, id, String(month));
        const names = new Map((await t.all(`SELECT site_no, ${jn('r.data', 'id')} AS id, ${j('r.data', 'name')} AS name FROM hub_records r WHERE bakery_id = ? AND tbl = 'outlets' AND deleted = 0`, id))
          .map(r => [`${r.site_no}|${r.id}`, r.name]));
        return rows.map(r => ({ ...r, outlet: names.get(`${r.site_no}|${r.outlet_id}`) || null, included: WA_INCLUDED, extra: Math.max(0, r.sent - WA_INCLUDED) }));
      }),
      // R120: the active outlets the bakery's sites report, for its invoice.
      activeOutlets: () => scoped(async t => (await t.get(`SELECT COUNT(*) AS n FROM hub_records WHERE bakery_id = ? AND tbl = 'outlets' AND deleted = 0
        AND COALESCE(${jn('data', 'active')}, 1) != 0`, id)).n),
    };
  }

  return {
    kind: q.kind,
    db: q,
    async siteByToken(token) {
      const s = token ? await q.get(`SELECT s.*, b.name AS bakery_name, b.modules, b.outlet_limit FROM hub_sites s JOIN hub_bakeries b ON b.id = s.bakery_id
        WHERE s.token_hash = ? AND s.active = 1 AND b.active = 1`, sha(token)) : null;
      // Compare again in constant time, so the lookup leaks nothing about other keys.
      return s && timingSafeEqual(Buffer.from(s.token_hash), Buffer.from(sha(token))) ? s : null;
    },
    // The operator's list: names and site counts only, never another bakery's records.
    bakeries: () => q.all(`SELECT b.id, b.name, b.active, b.created_at, COUNT(s.site_no) AS sites, MAX(s.last_batch_at) AS last_batch_at
      FROM hub_bakeries b LEFT JOIN hub_sites s ON s.bakery_id = b.id GROUP BY b.id, b.name, b.active, b.created_at ORDER BY b.id`),
    async createBakery({ name, modules, outlet_limit, by }) {
      const n = String(name || '').trim().slice(0, 80);
      if (!n) throw fail(400, "Give the bakery's name");
      const [mods, limit] = planValues({ modules, outlet_limit });
      return q.tx(async t => {
        if (await t.get('SELECT 1 AS x FROM hub_bakeries WHERE lower(name) = lower(?)', n)) throw fail(409, `${n} is already in the BakeWise cloud`);
        const r = await t.run('INSERT INTO hub_bakeries (name, created_by, created_at, modules, outlet_limit) VALUES (?, ?, ?, ?, ?) RETURNING id', n, by || null, nowLocal(), mods, limit);
        return withPlan(await t.get('SELECT * FROM hub_bakeries WHERE id = ?', r.rows[0].id));
      }, { lock: 'bakeries' });
    },
    async setPlan(id, { modules, outlet_limit, by }) {
      const b = await needBakery(id);
      if (!Array.isArray(modules)) throw fail(400, 'Choose the modules');
      await q.run('UPDATE hub_bakeries SET modules = ?, outlet_limit = ?, plan_by = ?, plan_at = ? WHERE id = ?', ...planValues({ modules, outlet_limit }), by || null, nowLocal(), b.id);
      return bakery(b.id);
    },
    planOf: site => withPlan({ id: site.bakery_id, modules: site.modules, outlet_limit: site.outlet_limit }).plan,
    async createSite({ bakery_id, site_no, name, by }) {
      const b = await needBakery(bakery_id), n = Number(site_no);
      if (!Number.isInteger(n) || n < 1 || n > 99999) throw fail(400, 'The site number is a whole number from 1 to 99999');
      if (!String(name || '').trim()) throw fail(400, 'Give the site a name, for example the outlet name');
      if (await q.get('SELECT 1 AS x FROM hub_sites WHERE bakery_id = ? AND site_no = ?', b.id, n)) throw fail(409, `${b.name} already has a site ${n}`);
      const token = randomBytes(32).toString('base64url');
      await q.run('INSERT INTO hub_sites (bakery_id, site_no, name, token_hash, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        b.id, n, String(name).trim().slice(0, 80), sha(token), by || null, nowLocal());
      return { bakery_id: b.id, bakery: b.name, site_no: n, name: String(name).trim(), token };
    },
    // One batch in one transaction: entries the hub already has are skipped, so a resend has no effect.
    // The bakery and site come from the key (the site row), never from the batch. On PostgreSQL the site row is locked
    // while the batch is stored, so two batches from one site never interleave.
    apply(site, batch) {
      return q.asBakery(site.bakery_id, async t => {
        const cur = await t.get(`SELECT last_seq, resend FROM hub_sites WHERE bakery_id = ? AND site_no = ?${q.kind === 'pg' ? ' FOR UPDATE' : ''}`, site.bakery_id, site.site_no);
        if (!cur) throw fail(401, 'This site key is not recognised by the cloud copy');
        const lastSeq = cur.last_seq, after = Number(batch.after) || 0;
        if (after > lastSeq) throw fail(409, `The cloud copy has this site's work only up to entry ${lastSeq}. Send from there.`, { code: 'GAP', last_seq: lastSeq, resend: !!cur.resend });
        const entries = Array.isArray(batch.entries) ? batch.entries : [];
        const allowed = new Set(SYNC_TABLES), at = nowLocal();
        let last = lastSeq, stored = 0;
        // A record changed twice in one batch is stored once, as its latest change (the same end result, in fewer statements).
        const latest = new Map();
        for (const e of [...entries].sort((a, b) => a.seq - b.seq)) {
          const seq = Number(e.seq);
          if (!Number.isInteger(seq) || seq <= lastSeq) continue;
          if (!allowed.has(e.tbl) || typeof e.pk !== 'string' || !['upsert', 'delete'].includes(e.op)) throw fail(400, `Entry ${seq} is not a record the cloud copy accepts`);
          latest.set(`${e.tbl}\u0000${e.pk}`, [site.bakery_id, site.site_no, e.tbl, e.pk, e.op === 'delete' ? null : JSON.stringify(e.data ?? {}), e.op === 'delete' ? 1 : 0, seq, e.at || null, at]);
          stored++;
          last = Math.max(last, seq);
        }
        await insertMany(t, 'hub_records', ['bakery_id', 'site_no', 'tbl', 'pk', 'data', 'deleted', 'seq', 'changed_at', 'received_at'], [...latest.values()],
          `ON CONFLICT (bakery_id, site_no, tbl, pk) DO UPDATE SET data = excluded.data, deleted = excluded.deleted, seq = excluded.seq,
            changed_at = excluded.changed_at, received_at = excluded.received_at WHERE excluded.seq > hub_records.seq`);
        const skew = batch.site_time ? Math.round((Date.parse(batch.site_time) - Date.now()) / 1000) : null;
        await t.run('UPDATE hub_sites SET last_seq = ?, last_batch_at = ?, pending = ?, app_version = ?, clock_skew_s = ?, resend = 0 WHERE bakery_id = ? AND site_no = ?',
          last, at, Math.max(0, Number(batch.pending) || 0), String(batch.app_version || '').slice(0, 40) || null, Number.isFinite(skew) ? skew : null, site.bakery_id, site.site_no);
        return { acked: last, stored };
      });
    },
    forBakery,
  };
}

// The store on the server's own SQLite file (tests, trials, and the cloud until HUB_DATABASE_URL is set).
export const createSqliteHubStore = db => createHubStore(sqliteHubDb(db));

const bearer = req => (/^Bearer\s+(\S+)$/i.exec(req.get('authorization') || '') || [])[1];

// The endpoints a site calls. They sit outside /api: a site signs in with its own key, not a staff session.
export function registerHubRoutes(app, store, health = null) {
  const site = async (req, res) => {
    let s;
    try { s = await store.siteByToken(bearer(req)); } catch (e) {
      log.error('hub', e.message);
      res.status(503).json({ error: 'The cloud copy cannot reach its database. Try again shortly.' });
      return null;
    }
    if (!s) { res.status(401).json({ error: 'This site key is not recognised by the cloud copy' }); return null; }
    if (req.body?.site_no != null && Number(req.body.site_no) !== s.site_no) { res.status(403).json({ error: `This key belongs to site ${s.site_no}` }); return null; }
    if (Number(req.body?.protocol) > SYNC_PROTOCOL) { res.status(426).json({ error: 'This site runs a newer BakeWise than the cloud copy. Update the cloud copy first.' }); return null; }
    return s;
  };
  app.post('/sync/v1/hello', async (req, res) => {
    const s = await site(req, res);
    if (s) res.json({ site_no: s.site_no, name: s.name, bakery: s.bakery_name, plan: store.planOf(s), last_seq: s.last_seq, protocol: SYNC_PROTOCOL, hub_time: new Date().toISOString() });
  });
  app.post('/sync/v1/push', async (req, res) => {
    const s = await site(req, res);
    if (!s) return;
    try { res.json({ ...await store.apply(s, req.body || {}), plan: store.planOf(s) }); }
    catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'The cloud copy could not store this batch', ...(e.extra || {}) }); if (!e.status) log.error('hub', e.message); }
  });
  if (!health) return;
  // R131: the site's report, every minute. Counts and times only.
  app.post('/sync/v1/heartbeat', async (req, res) => {
    const s = await site(req, res);
    if (!s) return;
    try { res.json({ ...await health.beat(s, req.body || {}), hub_time: new Date().toISOString() }); }
    catch (e) { log.error('hub', e.message); res.status(500).json({ error: 'The cloud copy could not store this report' }); }
  });
  // R134: a backup from the site, as gzip bytes, with its name and fingerprint in the headers.
  app.post('/sync/v1/backup', express.raw({ type: 'application/octet-stream', limit: '1gb' }), async (req, res) => {
    const s = await site(req, res);
    if (!s) return;
    try { res.json(health.storeBackup(s, { name: req.get('x-backup-name'), sha256: req.get('x-backup-sha256'), bytes: req.body })); }
    catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'The cloud copy could not keep this backup' }); if (!e.status) log.error('hub', e.message); }
  });
}

// Minutes since a site last sent work, for "Outlet B: last updated 40 minutes ago".
export function minutesSince(local, now = new Date()) {
  if (!local) return null;
  const t = Date.parse(String(local).replace(' ', 'T'));
  return Number.isFinite(t) ? Math.max(0, Math.round((now.getTime() - t) / 60000)) : null;
}
