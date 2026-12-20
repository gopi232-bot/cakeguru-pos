// The BakeWise cloud keeps watch over every shop computer (Sprint 1, R131, R132, R134).
//  - R131 heartbeat: each site reports every minute with its site key: app version, last bill, last backup, last restore
//    drill, work waiting to send, errors in the last hour, how full its disk is, and whether its business day is open.
//    Counts and times only: never bills, names or phone numbers.
//  - R132 alerts: the cloud checks every 30 seconds and sends a Telegram message when a site goes quiet while its day is open,
//    has no backup for 26 hours, logs more than 10 errors in an hour, or its disk is over 85% full; and again when it is fixed.
//    The bot's token and the chat it writes to are set on the cloud server (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID), never in code.
//  - R134 off-site backups: a site sends each nightly and End of Day backup here, kept per bakery and site (the last 14).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nowLocal } from './hub-db.js';
import { log } from './log.js';

// "Within 5 minutes": a site reports every minute, and is called silent after 4 minutes without a report.
export const LIMITS = { silentMs: 4 * 60_000, backupHours: 26, errorsHour: 10, diskFullPct: 85 };
const BACKUP_NAME = /^cakeguru-\d{4}-\d{2}-\d{2}_\d{6}-(auto|manual|eod|migration)\.db$/;
const num = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const ms = v => { const n = num(v); return n != null && n > 0 ? Math.round(n) : null; };
const ago = (t, now) => { const m = Math.round((now - t) / 60000); return m < 120 ? `${m} minutes` : `${Math.round(m / 60)} hours`; };

export function healthTablesSqlite(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS hub_heartbeats (
    bakery_id      INTEGER NOT NULL,
    site_no        INTEGER NOT NULL,
    received_at    TEXT NOT NULL,                -- cloud time of the latest report
    received_ms    INTEGER NOT NULL,
    app_version    TEXT,
    last_bill_ms   INTEGER,                      -- times are milliseconds since 1970, as the site's clock had them
    last_backup_ms INTEGER,
    last_drill_ms  INTEGER,
    pending        INTEGER,
    errors_hour    INTEGER,
    disk_used_pct  REAL,
    trading        INTEGER NOT NULL DEFAULT 0,   -- 1 while the site's business day is open
    alerts         TEXT NOT NULL DEFAULT '[]',   -- the problems already sent to Telegram, so each is sent once
    PRIMARY KEY (bakery_id, site_no),
    FOREIGN KEY (bakery_id, site_no) REFERENCES hub_sites(bakery_id, site_no)
  )`);
}

// What is wrong with one site right now, worst first. `h` is its heartbeat row (or null), `site` its hub_sites row.
export function problemsOf(h, { now = Date.now(), offsiteMs = null, siteCreatedMs = null } = {}) {
  const out = [];
  if (!h) return [{ key: 'never', text: 'has not reported yet' }];
  if (h.trading && now - h.received_ms > LIMITS.silentMs) out.push({ key: 'silent', text: `has not reported for ${ago(h.received_ms, now)} while its day is open` });
  const day = LIMITS.backupHours * 3600_000;
  if (!h.last_backup_ms || now - h.last_backup_ms > day) out.push({ key: 'backup', text: h.last_backup_ms ? `has no backup for ${ago(h.last_backup_ms, now)}` : 'has never made a backup' });
  const oldEnough = siteCreatedMs == null || now - siteCreatedMs > day;
  if (oldEnough && (!offsiteMs || now - offsiteMs > day)) out.push({ key: 'offsite', text: offsiteMs ? `has sent no backup to the cloud for ${ago(offsiteMs, now)}` : 'has never sent a backup to the cloud' });
  if (h.errors_hour > LIMITS.errorsHour) out.push({ key: 'errors', text: `logged ${h.errors_hour} errors in the last hour` });
  if (h.disk_used_pct > LIMITS.diskFullPct) out.push({ key: 'disk', text: `disk is ${Math.round(h.disk_used_pct)}% full` });
  return out;
}

// Telegram, when the cloud server has a bot set up. Returns null when it has not.
export function telegramSender(env = process.env, fetchImpl = (...a) => fetch(...a)) {
  const token = env.TELEGRAM_BOT_TOKEN, chat = env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return null;
  const api = String(env.TELEGRAM_API || 'https://api.telegram.org').replace(/\/+$/, '');
  return async text => {
    const res = await fetchImpl(`${api}/bot${token}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }), signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Telegram answered ${res.status}`);   // the address holds the token, so it is never written down
  };
}

export function createHubHealth(q, { dir, send = null, keep = Number(process.env.SITE_BACKUP_KEEP) || 14 } = {}) {
  if (q.kind === 'sqlite') healthTablesSqlite(q.raw);
  const folder = (bakeryId, siteNo) => join(dir, String(Number(bakeryId)), String(Number(siteNo)));
  const offsiteList = (bakeryId, siteNo) => {
    const f = folder(bakeryId, siteNo);
    if (!existsSync(f)) return [];
    return readdirSync(f).filter(n => n.endsWith('.db.gz') && BACKUP_NAME.test(n.slice(0, -3))).sort().reverse()
      .map(name => { const st = statSync(join(f, name)); return { name, size: st.size, ms: st.mtimeMs }; });
  };

  async function beat(site, b = {}) {
    const now = Date.now();
    const row = [site.bakery_id, site.site_no, nowLocal(), now, String(b.app_version || '').slice(0, 40) || null, ms(b.last_bill_ms), ms(b.last_backup_ms), ms(b.last_drill_ms),
      Math.max(0, num(b.pending) ?? 0), Math.max(0, num(b.errors_hour) ?? 0), num(b.disk_used_pct), b.trading ? 1 : 0];
    await q.run(`INSERT INTO hub_heartbeats (bakery_id, site_no, received_at, received_ms, app_version, last_bill_ms, last_backup_ms, last_drill_ms, pending, errors_hour, disk_used_pct, trading)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (bakery_id, site_no) DO UPDATE SET received_at = excluded.received_at, received_ms = excluded.received_ms, app_version = excluded.app_version,
        last_bill_ms = excluded.last_bill_ms, last_backup_ms = excluded.last_backup_ms, last_drill_ms = excluded.last_drill_ms, pending = excluded.pending,
        errors_hour = excluded.errors_hour, disk_used_pct = excluded.disk_used_pct, trading = excluded.trading`, ...row);
    return { ok: true };
  }

  // Every active site of every active bakery with its latest report and what is wrong, worst first.
  async function installations(now = Date.now()) {
    const rows = await q.all(`SELECT s.bakery_id, b.name AS bakery, s.site_no, s.name, s.created_at, h.received_at, h.received_ms, h.app_version, h.last_bill_ms, h.last_backup_ms,
        h.last_drill_ms, h.pending, h.errors_hour, h.disk_used_pct, h.trading, h.alerts
      FROM hub_sites s JOIN hub_bakeries b ON b.id = s.bakery_id LEFT JOIN hub_heartbeats h ON h.bakery_id = s.bakery_id AND h.site_no = s.site_no
      WHERE s.active = 1 AND b.active = 1`);
    return rows.map(r => {
      const off = offsiteList(r.bakery_id, r.site_no)[0] || null;
      const h = r.received_ms == null ? null : r;
      const problems = problemsOf(h, { now, offsiteMs: off?.ms ?? null, siteCreatedMs: Date.parse(String(r.created_at).replace(' ', 'T')) || null });
      return { ...r, alerts: undefined, sent: JSON.parse(r.alerts || '[]'), offsite_ms: off?.ms ?? null, offsite_name: off?.name ?? null, problems,
        minutes_ago: h ? Math.round((now - h.received_ms) / 60000) : null };
    }).sort((a, b) => {
      const w = x => (x.problems.some(p => p.key === 'silent') ? 100 : 0) + x.problems.length * 10 + (x.problems.some(p => p.key === 'never') ? -5 : 0);
      return w(b) - w(a) || (a.received_ms ?? 0) - (b.received_ms ?? 0) || a.bakery_id - b.bakery_id || a.site_no - b.site_no;
    });
  }

  // Sends what is new, and says when it is fixed. A message that could not be sent is tried again next time.
  let checking = false;
  async function check(now = Date.now()) {
    if (checking) return { sent: 0 };
    checking = true;
    let sent = 0;
    try {
      for (const s of await installations(now)) {
        if (s.received_ms == null) continue;   // a site that never reported is listed, not alerted
        const was = new Set(s.sent), nowKeys = new Set(s.problems.map(p => p.key));
        const news = s.problems.filter(p => !was.has(p.key)), fixed = [...was].filter(k => !nowKeys.has(k));
        if (!news.length && !fixed.length) continue;
        const where = `${s.bakery} · site ${s.site_no} (${s.name})`;
        const lines = [...news.map(p => `⚠️ ${where} ${p.text}.`), ...(fixed.length ? [`✅ ${where} is back to normal (${fixed.join(', ')}).`] : [])];
        let remember = [...nowKeys];
        if (send) {
          try { await send(`BakeWise\n${lines.join('\n')}`); sent++; }
          catch (e) { log.error('alerts', `could not send to Telegram: ${e.message}`); remember = [...was]; }
        } else log.warn('alerts', lines.join(' '), { telegram: 'not set up' });
        await q.run('UPDATE hub_heartbeats SET alerts = ? WHERE bakery_id = ? AND site_no = ?', JSON.stringify(remember), s.bakery_id, s.site_no);
      }
    } finally { checking = false; }
    return { sent };
  }

  // R134: one backup from a site, checked against the fingerprint the site sent, then kept beside the others.
  function storeBackup(site, { name, sha256, bytes }) {
    if (!BACKUP_NAME.test(String(name || ''))) throw Object.assign(new Error('Not a BakeWise backup name'), { status: 400 });
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw Object.assign(new Error('The backup was empty'), { status: 400 });
    if (createHash('sha256').update(bytes).digest('hex') !== String(sha256 || '').toLowerCase()) throw Object.assign(new Error('The backup arrived damaged. Send it again.'), { status: 422 });
    const f = folder(site.bakery_id, site.site_no), file = join(f, `${name}.gz`);
    mkdirSync(f, { recursive: true });
    writeFileSync(`${file}.tmp`, bytes);
    renameSync(`${file}.tmp`, file);
    for (const old of offsiteList(site.bakery_id, site.site_no).slice(Math.max(1, keep))) rmSync(join(f, old.name), { force: true });
    return { stored: name, size: bytes.length };
  }

  return { beat, installations, check, storeBackup, offsiteList, folder };
}
