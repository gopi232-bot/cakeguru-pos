// Multi-site sync, the site side (docs/multi-site-sync-plan.md, Stage 1 "Sales up"; R70).
// Every change to a synced table is copied into sync_log by a trigger, inside the same transaction
// as the change itself, so a sale and its outbox entry are saved together or not at all.
// A background job sends the outbox to the bakery's cloud copy (the hub) and retries until the hub acknowledges it.
// Nothing here is on the billing path: if the hub cannot be reached, the till bills exactly as before.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { cleanPlan } from './modules.js';

export const SYNC_PROTOCOL = 1;
// Site work that goes up in Stage 1 (Part 7, "Site" class), plus orders, which carry the sales.
// outlets and products go up as reference copies only, so the cloud copy can show names; Stage 2 turns them round.
export const SYNC_TABLES = [
  'orders', 'order_items', 'payments', 'estimates', 'kots', 'tabs', 'tab_items', 'order_audit',
  'business_days', 'day_events', 'drawer_sessions', 'drawer_movements', 'expenses',
  'stock_movements', 'stock_batches', 'outlet_stock', 'material_stock', 'material_moves', 'stock_audits', 'stock_audit_items',
  'purchases', 'purchase_items', 'outlets', 'products',
  'whatsapp_messages',   // R119: counted per outlet for the plan's monthly allowance; who it went to and what it said stay at the site
];
// Columns that never leave the site: the guest's private tracking link, and a WhatsApp message's number and wording.
export const PRIVATE_COLUMNS = { orders: ['public_token'], whatsapp_messages: ['to_number', 'params', 'error', 'wamid'] };
// Record numbers per site (Stage 0): site n issues new ids from (n - 1) x 10,000,000,000, so ids never clash across sites.
// Site 1 keeps the numbers it already has.
export const SITE_ID_SPAN = 10_000_000_000;
const BATCH = 300;

const q = name => `"${String(name).replace(/"/g, '""')}"`;
const sha = v => createHash('sha256').update(String(v)).digest('hex');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// R131: how often the site reports to the cloud. Every minute, so a stopped till is noticed within 5 minutes.
export const BEAT_MS = 60_000;

export function createSiteSync(db, { fetchImpl = (...a) => fetch(...a), appVersion = '', log = console, health = () => ({}) } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS sync_site (
    id          INTEGER PRIMARY KEY CHECK (id = 1),
    site_no     INTEGER NOT NULL,
    site_name   TEXT,
    hub_url     TEXT NOT NULL,
    token       TEXT NOT NULL,                       -- the site's key for the hub; never sent to a browser or a log
    acked_seq   INTEGER NOT NULL DEFAULT 0,          -- the last outbox entry the hub confirmed
    enrolled_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    enrolled_by TEXT,
    last_try_at TEXT,
    last_ok_at  TEXT,
    last_error  TEXT
  );
  CREATE TABLE IF NOT EXISTS sync_log (
    seq  INTEGER PRIMARY KEY AUTOINCREMENT,
    tbl  TEXT NOT NULL,
    pk   TEXT NOT NULL,                              -- JSON array of the primary key values
    op   TEXT NOT NULL,                              -- upsert | delete
    data TEXT,                                       -- JSON of the whole row after the change (null for a delete)
    at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );`);

  if (!db.prepare('PRAGMA table_info(sync_site)').all().some(c => c.name === 'plan')) db.exec('ALTER TABLE sync_site ADD COLUMN plan TEXT');
  // R131, R134: the last report to the cloud, and the last backup the cloud kept.
  for (const c of ['beat_at', 'beat_error', 'offsite_at', 'offsite_name', 'offsite_error']) {
    if (!db.prepare('PRAGMA table_info(sync_site)').all().some(x => x.name === c)) db.exec(`ALTER TABLE sync_site ADD COLUMN ${c} TEXT`);
  }
  const site = () => db.prepare('SELECT * FROM sync_site WHERE id = 1').get() || null;
  // R126: the bakery's plan comes with each answer from the cloud and is kept, so it holds without internet.
  // An answer with no plan (an older cloud) or an odd one leaves the last plan as it is.
  function keepPlan(answer) {
    const p = cleanPlan(answer?.plan);
    if (!p) return;
    const text = JSON.stringify(p);
    db.prepare('UPDATE sync_site SET plan = ? WHERE id = 1 AND plan IS NOT ?').run(text, text);
  }
  const tables = () => SYNC_TABLES.filter(t => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t));
  const columnsOf = t => db.prepare(`PRAGMA table_info(${q(t)})`).all();

  // json_object takes a limited number of arguments in older SQLite builds, so wide tables are built in parts and merged.
  function rowJson(t, ref) {
    const hidden = PRIVATE_COLUMNS[t] || [];
    const cols = columnsOf(t).map(c => c.name).filter(c => !hidden.includes(c));
    const parts = [];
    // A binary value would make json_object fail, and with it the sale, so it travels as hex text instead.
    // Decimals go with all 17 digits: json_object alone keeps 15, and the cloud copy must match to the last paisa.
    const val = c => { const x = `${ref}.${q(c)}`;
      return `CASE typeof(${x}) WHEN 'blob' THEN hex(${x}) WHEN 'real' THEN CASE WHEN abs(${x}) < 1e300 THEN json(printf('%!.17g', ${x})) ELSE ${x} END ELSE ${x} END`; };
    for (let i = 0; i < cols.length; i += 40) parts.push(`json_object(${cols.slice(i, i + 40).map(c => `'${c.replace(/'/g, "''")}', ${val(c)}`).join(', ')})`);
    // Joined as text (json_patch would drop empty values).
    return parts.length === 1 ? parts[0] : `(${parts.map((p, i) => i === 0 ? `substr(${p}, 1, length(${p}) - 1)` : i === parts.length - 1 ? `substr(${p}, 2)` : `substr(${p}, 2, length(${p}) - 2)`).join(" || ',' || ")})`;
  }
  const pkJson = (t, ref) => {
    const pk = columnsOf(t).filter(c => c.pk).sort((a, b) => a.pk - b.pk).map(c => `${ref}.${q(c.name)}`);
    return pk.length ? `json_array(${pk.join(', ')})` : null;
  };

  function dropTriggers() {
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'sync\\_%' ESCAPE '\\'").all()) db.exec(`DROP TRIGGER IF EXISTS ${q(name)}`);
  }
  // Rebuilt at every start, so columns added by later versions are carried too.
  function installTriggers() {
    dropTriggers();
    for (const t of tables()) {
      const pkNew = pkJson(t, 'NEW'), pkOld = pkJson(t, 'OLD');
      if (!pkNew) continue;
      db.exec(`CREATE TRIGGER ${q(`sync_${t}_ins`)} AFTER INSERT ON ${q(t)} BEGIN
          INSERT INTO sync_log (tbl, pk, op, data) VALUES ('${t}', ${pkNew}, 'upsert', ${rowJson(t, 'NEW')}); END;
        CREATE TRIGGER ${q(`sync_${t}_upd`)} AFTER UPDATE ON ${q(t)} BEGIN
          INSERT INTO sync_log (tbl, pk, op, data) SELECT '${t}', ${pkOld}, 'delete', NULL WHERE ${pkOld} IS NOT ${pkNew};
          INSERT INTO sync_log (tbl, pk, op, data) VALUES ('${t}', ${pkNew}, 'upsert', ${rowJson(t, 'NEW')}); END;
        CREATE TRIGGER ${q(`sync_${t}_del`)} AFTER DELETE ON ${q(t)} BEGIN
          INSERT INTO sync_log (tbl, pk, op, data) VALUES ('${t}', ${pkOld}, 'delete', NULL); END;`);
    }
  }

  // Stage 0: from enrolment on, every new record gets a number in this site's own range.
  function claimIdRange(siteNo) {
    const start = (siteNo - 1) * SITE_ID_SPAN, end = siteNo * SITE_ID_SPAN;
    const auto = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE '%AUTOINCREMENT%' AND name NOT IN ('sync_log', 'sqlite_sequence') AND name NOT LIKE 'hub\\_%' ESCAPE '\\'").all().map(r => r.name);
    for (const t of auto) {
      const max = Number(db.prepare(`SELECT COALESCE(MAX(rowid), 0) AS m FROM ${q(t)}`).get().m);
      if (max >= end) throw Object.assign(new Error(`Table ${t} already has record numbers beyond site ${siteNo}'s range`), { status: 400 });
      const seq = db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(t);
      const next = Math.max(Number(seq?.seq || 0), max, start);
      if (seq) db.prepare('UPDATE sqlite_sequence SET seq = ? WHERE name = ?').run(next, t);
      else db.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)').run(t, next);
    }
  }

  // Everything already on this computer goes up once, so the cloud copy starts complete.
  function snapshot() {
    for (const t of tables()) {
      const pk = pkJson(t, 'x');
      if (!pk) continue;
      db.exec(`INSERT INTO sync_log (tbl, pk, op, data) SELECT '${t}', ${pk}, 'upsert', ${rowJson(t, 'x')} FROM ${q(t)} AS x ORDER BY x.rowid`);
    }
  }

  const cleanUrl = u => String(u || '').trim().replace(/\/+$/, '');
  async function call(hubUrl, token, path, body) {
    const res = await fetchImpl(`${hubUrl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });   // R136: 10 seconds
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `The cloud copy answered ${res.status}`), { status: res.status, data });
    return data;
  }

  // Enrolment needs the internet once: the hub must recognise the key, and says where this site's outbox continues.
  async function enrol({ hub_url, site_no, token, by }) {
    const hubUrl = cleanUrl(hub_url), siteNo = Number(site_no);
    if (!/^https?:\/\/[^\s]+$/i.test(hubUrl)) throw Object.assign(new Error('Enter the address of the cloud copy, starting with https://'), { status: 400 });
    if (!Number.isInteger(siteNo) || siteNo < 1 || siteNo > 99999) throw Object.assign(new Error('The site number is a whole number from 1 to 99999'), { status: 400 });
    if (!token || String(token).length < 20) throw Object.assign(new Error('Paste the site key the cloud copy gave you'), { status: 400 });
    if (site()) throw Object.assign(new Error('This computer is already a site. Ask your BakeWise support to move it.'), { status: 409 });
    let hello;
    try { hello = await call(hubUrl, String(token), '/sync/v1/hello', { protocol: SYNC_PROTOCOL, site_no: siteNo }); }
    catch (e) { throw Object.assign(new Error(e.status ? e.message : 'The cloud copy could not be reached. Enrolment needs the internet once.'), { status: e.status === 401 ? 400 : 502 }); }
    const last = Number(hello.last_seq) || 0;
    db.exec('BEGIN');
    try {
      claimIdRange(siteNo);
      db.exec('DELETE FROM sync_log');
      // A rebuilt site continues after what the hub already has, so nothing new is mistaken for a resend.
      const seq = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'sync_log'").get();
      if (seq) db.prepare("UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name = 'sync_log'").run(last);
      else db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('sync_log', ?)").run(last);
      db.prepare('INSERT INTO sync_site (id, site_no, site_name, hub_url, token, acked_seq, enrolled_by) VALUES (1, ?, ?, ?, ?, ?, ?)')
        .run(siteNo, [hello.name, hello.bakery].filter(Boolean).join(' · ') || null, hubUrl, String(token), last, by || null);
      keepPlan(hello);
      snapshot();
      installTriggers();
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    checked = true;
    kick();
    return status();
  }

  const pendingCount = () => db.prepare('SELECT COUNT(*) AS n FROM sync_log').get().n;
  function status() {
    const s = site();
    if (!s) return { role: 'none', enrolled: false };
    const oldest = db.prepare('SELECT at FROM sync_log ORDER BY seq LIMIT 1').get();
    return { role: 'site', enrolled: true, site_no: s.site_no, site_name: s.site_name, hub_url: s.hub_url, key_fingerprint: sha(s.token).slice(0, 8),
      acked_seq: s.acked_seq, pending: pendingCount(), oldest_waiting: oldest?.at || null, last_try_at: s.last_try_at, last_ok_at: s.last_ok_at, last_error: s.last_error,
      beat_at: s.beat_at, beat_error: s.beat_error, offsite_at: s.offsite_at, offsite_name: s.offsite_name, offsite_error: s.offsite_error };
  }

  // One batch: the oldest waiting entries, only the latest state of each record, sent in order.
  function nextBatch() {
    const rows = db.prepare('SELECT seq, tbl, pk, op, data, at FROM sync_log ORDER BY seq LIMIT ?').all(BATCH);
    const latest = new Map();
    for (const r of rows) latest.set(`${r.tbl}|${r.pk}`, r);
    return { rows, entries: [...latest.values()].sort((a, b) => a.seq - b.seq).map(r => ({ seq: r.seq, tbl: r.tbl, pk: r.pk, op: r.op, data: r.data === null ? null : JSON.parse(r.data), at: r.at })) };
  }

  // Once per start: if the hub already has entries beyond what this site thinks it confirmed (the computer was restored
  // from a backup, or the hub's answer was lost just before a shutdown), the waiting entries are renumbered after the hub's,
  // so none is mistaken for one the hub already has. Sending something twice is harmless; skipping it is not.
  let checked = false;
  async function catchUp(s) {
    const hello = await call(s.hub_url, s.token, '/sync/v1/hello', { protocol: SYNC_PROTOCOL, site_no: s.site_no });
    keepPlan(hello);
    const last = Number(hello.last_seq) || 0;
    if (last > s.acked_seq) {
      const shift = last - s.acked_seq;   // outside the try, so the warning below can name it
      db.exec('BEGIN');
      try {
        db.exec('UPDATE sync_log SET seq = -seq');
        db.prepare('UPDATE sync_log SET seq = -seq + ?').run(shift);
        const top = db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM sync_log').get().m;
        db.prepare("UPDATE sqlite_sequence SET seq = MAX(seq + ?, ?, ?) WHERE name = 'sync_log'").run(shift, top, last);
        db.prepare('UPDATE sync_site SET acked_seq = ? WHERE id = 1').run(last);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      log.warn?.(`[sync] the cloud copy was ahead of this site by ${shift} entries; waiting work renumbered after it`);
    }
    checked = true;
  }

  // Everything on this computer goes up again, numbered after what the cloud now has. Records are stored by key, so a resend is harmless.
  function resendAll(last) {
    db.exec('BEGIN');
    try {
      db.exec('DELETE FROM sync_log');
      snapshot();
      db.prepare('UPDATE sync_site SET acked_seq = ? WHERE id = 1').run(last);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    log.warn?.(`[sync] the cloud copy was restored to entry ${last}; sending everything on this computer again`);
  }

  let busy = null;
  // Sends until the outbox is empty or the line fails. Never throws: a failure is recorded and retried later.
  function sendNow() {
    if (busy) return busy;
    busy = (async () => {
      let sent = 0;
      try {
        for (;;) {
          const s = site();
          if (!s) return { sent, ok: true };
          if (!checked) {
            try { await catchUp(s); } catch (e) {
              const msg = e.status ? e.message : 'No internet or the cloud copy is not answering';
              db.prepare("UPDATE sync_site SET last_try_at = datetime('now','localtime'), last_error = ? WHERE id = 1").run(msg.slice(0, 300));
              return { sent, ok: false, error: msg };
            }
            continue;
          }
          const { rows, entries } = nextBatch();
          db.prepare("UPDATE sync_site SET last_try_at = datetime('now','localtime') WHERE id = 1").run();
          const upTo = rows.length ? rows[rows.length - 1].seq : s.acked_seq;
          let r;
          try {
            r = await call(s.hub_url, s.token, '/sync/v1/push', { protocol: SYNC_PROTOCOL, site_no: s.site_no, after: s.acked_seq, entries,
              pending: pendingCount() - rows.length, app_version: appVersion, site_time: new Date().toISOString() });
          } catch (e) {
            // The bakery was restored in the cloud from an export (R118), so the cloud is behind this site and asks for
            // everything again. Only then: any other gap (another computer using this site number) stops and is shown.
            if (e.data?.code === 'GAP' && e.data.resend) { resendAll(Number(e.data.last_seq) || 0); continue; }
            // The hub is behind this site (it lost data, or another computer used this site number): stop and show it.
            const msg = e.status ? e.message : 'No internet or the cloud copy is not answering';
            db.prepare('UPDATE sync_site SET last_error = ? WHERE id = 1').run(msg.slice(0, 300));
            return { sent, ok: false, error: msg };
          }
          keepPlan(r);
          const acked = Math.min(Number(r.acked) || 0, upTo);
          db.prepare("UPDATE sync_site SET acked_seq = MAX(acked_seq, ?), last_ok_at = datetime('now','localtime'), last_error = NULL WHERE id = 1").run(acked);
          db.prepare('DELETE FROM sync_log WHERE seq <= ?').run(acked);
          sent += entries.length;
          if (rows.length < BATCH) return { sent, ok: true };
        }
      } catch (e) {
        log.error?.(`[sync] ${e.message}`);
        return { sent, ok: false, error: e.message };
      }
    })();
    // Cleared once settled (not inside the job, which can finish before busy is even set).
    const job = busy;
    job.finally(() => { if (busy === job) busy = null; });
    return job;
  }

  const stampNow = () => new Date().toISOString();
  // R131: one report to the cloud: counts and times only, never bills, names or phone numbers.
  async function beat() {
    const s = site();
    if (!s) return { ok: false, error: 'not a site' };
    try {
      let info = {};
      try { info = health() || {}; } catch (e) { info = {}; log.error?.('sync', `heartbeat details: ${e.message}`); }
      const answer = await call(s.hub_url, s.token, '/sync/v1/heartbeat', { protocol: SYNC_PROTOCOL, site_no: s.site_no, app_version: appVersion, pending: pendingCount(), ...info });
      db.prepare('UPDATE sync_site SET beat_at = ?, beat_error = NULL WHERE id = 1').run(stampNow());
      return { ok: true, ...answer };
    } catch (e) {
      db.prepare('UPDATE sync_site SET beat_error = ? WHERE id = 1').run(String(e.message).slice(0, 300));
      return { ok: false, error: e.message };
    }
  }
  // R134: a backup goes to the BakeWise cloud as soon as it is made. Squeezed with gzip; the cloud checks the fingerprint.
  async function uploadBackup(file, name) {
    const s = site();
    if (!s) return { ok: false, error: 'not a site' };
    try {
      const bytes = await promisify(gzip)(await readFile(file));
      const res = await fetchImpl(`${s.hub_url}/sync/v1/backup`, { method: 'POST', body: bytes, signal: AbortSignal.timeout(15 * 60_000),
        headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${s.token}`, 'x-backup-name': name, 'x-backup-sha256': sha256(bytes) } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `The cloud copy answered ${res.status}`);
      db.prepare('UPDATE sync_site SET offsite_at = ?, offsite_name = ?, offsite_error = NULL WHERE id = 1').run(stampNow(), name);
      return { ok: true, ...data };
    } catch (e) {
      const why = `Off-site copy of ${name} failed: ${e.message}`;
      db.prepare('UPDATE sync_site SET offsite_error = ? WHERE id = 1').run(why.slice(0, 300));
      log.error?.('backup', why);
      return { ok: false, error: e.message };
    }
  }
  let beatTimer = null;

  // Sends a few seconds after a change and on a timer; waits longer while the line is down (at most 30 seconds).
  let timer = null, delay = 5000, stopped = true;
  function schedule(ms) { if (stopped) return; clearTimeout(timer); timer = setTimeout(tick, ms); timer.unref?.(); }
  async function tick() {
    const r = await sendNow();
    delay = r.ok ? 5000 : Math.min(delay * 2, 30000);
    schedule(delay);
  }
  function kick() { if (!stopped) schedule(500); }
  function start() {
    checked = false;
    if (site()) installTriggers();
    stopped = false;
    schedule(2000);
    clearInterval(beatTimer);
    beatTimer = setInterval(() => { beat(); }, BEAT_MS);
    beatTimer.unref?.();
    setTimeout(() => { if (!stopped) beat(); }, 10_000).unref?.();
  }
  function stop() { stopped = true; clearTimeout(timer); clearInterval(beatTimer); }

  if (site()) installTriggers();
  return { status, enrol, sendNow, start, stop, kick, installTriggers, site, beat, uploadBackup };
}
