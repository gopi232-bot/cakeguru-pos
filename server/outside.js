// Sprint 2 (R136, R137): every call to a service outside the shop (WhatsApp, Razorpay, email, the BakeWise cloud) goes
// through here, so a slow or broken service can never hold up a bill.
//  - R136 one helper: a 10-second limit on each call, and a circuit breaker per service: after 5 failures in a row the
//    service is not called for 10 minutes and its work waits. The state is kept in the database, so it is shown on the
//    dashboard and survives a restart.
//  - R137 jobs: work for an outside service (a WhatsApp message, a report email) is a row in `jobs`. A failed job is tried
//    again after 1, 5 and 30 minutes, then marked failed and shown on the dashboard. A restart carries on where it stopped.
import { log } from './log.js';

export const CALL_MS = 10_000;
export const BREAK_AFTER = 5, BREAK_MS = 10 * 60_000;
export const RETRY_MS = [60_000, 5 * 60_000, 30 * 60_000];
export const SERVICES = { whatsapp: 'WhatsApp', razorpay: 'Razorpay', email: 'Email', cloud: 'BakeWise cloud' };

// The service is resting after repeated failures; nothing was sent.
export class ServiceResting extends Error {
  constructor(service, untilMs) {
    super(`${SERVICES[service] || service} is not being called for a few minutes after repeated failures`);
    this.service = service; this.until = untilMs; this.resting = true;
  }
}

export function createOutside(db, { now = () => Date.now() } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS outside_services (
    service      TEXT PRIMARY KEY,
    fails        INTEGER NOT NULL DEFAULT 0,   -- failures in a row
    resting_until INTEGER NOT NULL DEFAULT 0,  -- ms; not called before this
    last_ok_at   INTEGER,
    last_fail_at INTEGER,
    last_error   TEXT
  );
  CREATE TABLE IF NOT EXISTS jobs (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    kind       TEXT NOT NULL,                  -- whatsapp | report-email
    ref        TEXT NOT NULL,                  -- what it is for, e.g. the message id; one job per kind + ref
    service    TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'waiting',-- waiting | running | done | failed
    attempts   INTEGER NOT NULL DEFAULT 0,
    next_at    INTEGER NOT NULL,               -- ms; not tried before this
    last_error TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    done_at    TEXT,
    UNIQUE (kind, ref)
  );
  CREATE INDEX IF NOT EXISTS idx_jobs_due ON jobs(status, next_at);`);
  // A job left running when the app stopped is tried again.
  db.prepare("UPDATE jobs SET status = 'waiting' WHERE status = 'running'").run();

  const row = service => db.prepare('SELECT * FROM outside_services WHERE service = ?').get(service);
  const touch = service => db.prepare('INSERT OR IGNORE INTO outside_services (service) VALUES (?)').run(service);

  // One call. `fn` gets an AbortSignal that fires after `timeoutMs`.
  async function call(service, fn, { timeoutMs = CALL_MS } = {}) {
    touch(service);
    const r = row(service), t = now();
    if (r.resting_until > t) throw new ServiceResting(service, r.resting_until);
    try {
      const out = await fn(AbortSignal.timeout(timeoutMs));
      db.prepare('UPDATE outside_services SET fails = 0, resting_until = 0, last_ok_at = ?, last_error = NULL WHERE service = ?').run(now(), service);
      return out;
    } catch (e) {
      const msg = e?.name === 'TimeoutError' || e?.name === 'AbortError' ? `no answer in ${Math.round(timeoutMs / 1000)} seconds` : String(e?.message || e);
      const fails = row(service).fails + 1, rest = fails >= BREAK_AFTER;
      db.prepare('UPDATE outside_services SET fails = ?, resting_until = ?, last_fail_at = ?, last_error = ? WHERE service = ?')
        .run(rest ? 0 : fails, rest ? now() + BREAK_MS : 0, now(), msg.slice(0, 300), service);
      if (rest) log.warn('outside', `${SERVICES[service] || service} failed ${BREAK_AFTER} times in a row; resting for 10 minutes`, { error: msg });
      const err = e instanceof Error && e.message === msg ? e : new Error(msg);
      err.outside = service;
      throw err;
    }
  }
  // fetch through the helper, for code that reads the answer itself (the cloud copy). A refusal (4xx) is returned to the
  // caller as it is; no answer, or a server error (5xx), counts as a failure of the service. A caller that passes its own
  // signal (a large backup upload) sets its own time limit.
  const fetchVia = (service, { timeoutMs } = {}) => async (url, opts = {}) => {
    let res = null;
    await call(service, async signal => {
      res = await fetch(url, { ...opts, signal: opts.signal || signal });
      if (res.status >= 500) throw new Error(`answered ${res.status}`);
    }, { timeoutMs }).catch(e => { if (!res) throw e; });
    return res;
  };

  // ---------- Jobs ----------
  const handlers = new Map();
  const handle = (kind, fn) => handlers.set(kind, fn);
  function add(kind, ref, service) {
    db.prepare('INSERT OR IGNORE INTO jobs (kind, ref, service, next_at) VALUES (?, ?, ?, ?)').run(kind, String(ref), service, now());
    return db.prepare('SELECT * FROM jobs WHERE kind = ? AND ref = ?').get(kind, String(ref));
  }
  async function runOne(job) {
    const fn = handlers.get(job.kind);
    if (!fn) return job;
    if (row(job.service)?.resting_until > now()) return job;   // its service is resting: the job waits, nothing is counted
    db.prepare("UPDATE jobs SET status = 'running' WHERE id = ?").run(job.id);
    try {
      await fn(job.ref, job);
      db.prepare("UPDATE jobs SET status = 'done', attempts = attempts + 1, last_error = NULL, done_at = datetime('now','localtime') WHERE id = ?").run(job.id);
    } catch (e) {
      if (e?.resting) { db.prepare("UPDATE jobs SET status = 'waiting' WHERE id = ?").run(job.id); return job; }
      const attempts = job.attempts + 1, wait = RETRY_MS[attempts - 1];
      db.prepare('UPDATE jobs SET status = ?, attempts = ?, next_at = ?, last_error = ? WHERE id = ?')
        .run(wait == null ? 'failed' : 'waiting', attempts, wait == null ? job.next_at : now() + wait, String(e?.message || e).slice(0, 300), job.id);
      if (wait == null) log.error('jobs', `${job.kind} ${job.ref} failed after ${attempts} tries: ${e?.message || e}`);
    }
    return db.prepare('SELECT * FROM jobs WHERE id = ?').get(job.id);
  }
  // Runs one job now (the first try straight after it is added).
  const runNow = async (kind, ref) => { const j = db.prepare('SELECT * FROM jobs WHERE kind = ? AND ref = ?').get(kind, String(ref)); return j && j.status === 'waiting' ? runOne(j) : j; };
  let busy = false;
  async function runDue(limit = 25) {
    if (busy) return 0;
    busy = true;
    let n = 0;
    try {
      for (const j of db.prepare("SELECT * FROM jobs WHERE status = 'waiting' AND next_at <= ? ORDER BY next_at, id LIMIT ?").all(now(), limit)) { await runOne(j); n++; }
    } finally { busy = false; }
    return n;
  }
  // A failed job tried again from the dashboard.
  function retry(id) {
    return db.prepare("UPDATE jobs SET status = 'waiting', attempts = 0, next_at = ? WHERE id = ? AND status = 'failed'").run(now(), id).changes > 0;
  }

  // What the till's light and the dashboard show.
  function state() {
    const services = Object.keys(SERVICES).map(s => ({ service: s, name: SERVICES[s], ...(row(s) || { fails: 0, resting_until: 0 }) }))
      .map(s => ({ ...s, resting: s.resting_until > now() }));
    const waiting = db.prepare("SELECT service, COUNT(*) AS n FROM jobs WHERE status IN ('waiting','running') GROUP BY service").all();
    const failed = db.prepare("SELECT id, kind, ref, service, attempts, last_error, created_at FROM jobs WHERE status = 'failed' ORDER BY id DESC LIMIT 50").all();
    return { services, waiting: Object.fromEntries(waiting.map(w => [w.service, w.n])), failed };
  }
  return { call, fetchVia, handle, add, runNow, runDue, retry, state };
}
