// Head-office sign-in on the BakeWise cloud, one bakery per login (R117).
// A bakery's owner and head-office staff sign in at /cloud with an email or mobile number and a password,
// and see only their own bakery: every read takes the bakery from the signed-in login, never from the request.
// These logins live in the cloud only. They are not staff of any till, and a till's staff cannot use them.
// Nobody chooses a password for someone else: a new login (or a reset) gets a one-time setup code,
// and the person sets their own password with it.
// Runs on the cloud's database, SQLite or PostgreSQL (server/hub-db.js). Every method is async.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { nowLocal, sqliteHubDb } from './hub-db.js';

const sha = v => createHash('sha256').update(String(v)).digest('hex');
const fail = (status, message, extra) => Object.assign(new Error(message), { status, extra });
const SETUP_HOURS = 72, IDLE_HOURS = 12, MAX_FAILS = 5, LOCK_MINUTES = 15;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O or 1/I mix-ups; 32 symbols, so bytes map evenly

// An email (lower-cased) or a 10-digit Indian mobile number; null if it is neither. Same as the till's dashboard logins.
export function normLogin(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (s.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 120 ? s : null;
  const d = s.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  return /^\d{10}$/.test(d) ? d : null;
}
const hashPassword = pw => { const salt = randomBytes(16).toString('hex'); return `${salt}:${scryptSync(String(pw), salt, 32).toString('hex')}`; };
const DUMMY = hashPassword(randomBytes(12).toString('hex'));
function passwordOk(pw, stored) {
  const [salt, hash] = String(stored || DUMMY).split(':');
  const ok = timingSafeEqual(scryptSync(String(pw ?? ''), salt, 32), Buffer.from(hash, 'hex'));
  return ok && !!stored;
}
const newCode = () => { const raw = [...randomBytes(12)].map(b => CODE_ALPHABET[b % 32]).join(''); return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`; };
const codeKey = c => sha(String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
const checkPassword = pw => { if (String(pw ?? '').length < 8) throw fail(400, 'The password must be at least 8 characters'); };

function createSqliteTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS hub_users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    bakery_id     INTEGER NOT NULL REFERENCES hub_bakeries(id),
    name          TEXT NOT NULL,
    login         TEXT NOT NULL UNIQUE,              -- email or 10-digit mobile; one login belongs to one bakery
    role          TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('owner', 'viewer')),
    password_hash TEXT,
    setup_hash    TEXT,                              -- hash of the one-time setup code, until it is used
    setup_expires INTEGER,
    active        INTEGER NOT NULL DEFAULT 1,
    failed        INTEGER NOT NULL DEFAULT 0,
    locked_until  INTEGER,
    last_login    TEXT,
    created_by    TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE TABLE IF NOT EXISTS hub_sessions (
    token_hash TEXT PRIMARY KEY,                     -- only a hash of the cookie is kept
    user_id    INTEGER NOT NULL REFERENCES hub_users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    last_seen  INTEGER NOT NULL
  );`);
}

// q: the cloud's database (server/hub-db.js), or a node:sqlite database for tests.
export function createHubAccounts(dbOrQ) {
  const q = dbOrQ?.kind ? dbOrQ : sqliteHubDb(dbOrQ);
  if (q.kind === 'sqlite') createSqliteTables(q.raw);

  const view = u => u && { id: u.id, bakery_id: u.bakery_id, bakery: u.bakery_name, name: u.name, login: u.login, role: u.role, active: !!u.active,
    has_password: !!u.password_hash, setup_waiting: !!u.setup_hash && u.setup_expires > Date.now(), last_login: u.last_login, created_at: u.created_at };
  const byId = (bakeryId, id) => q.get('SELECT u.*, b.name AS bakery_name FROM hub_users u JOIN hub_bakeries b ON b.id = u.bakery_id WHERE u.id = ? AND u.bakery_id = ?', Number(id), Number(bakeryId));
  const giveCode = async id => { const code = newCode(); await q.run('UPDATE hub_users SET setup_hash = ?, setup_expires = ? WHERE id = ?', codeKey(code), Date.now() + SETUP_HOURS * 3600_000, id); return code; };
  async function openSession(u) {
    const token = randomBytes(32).toString('base64url'), now = Date.now();
    await q.run('INSERT INTO hub_sessions (token_hash, user_id, created_at, last_seen) VALUES (?, ?, ?, ?)', sha(token), u.id, now, now);
    await q.run('UPDATE hub_users SET failed = 0, locked_until = NULL, last_login = ? WHERE id = ?', nowLocal(), u.id);
    await q.run('DELETE FROM hub_sessions WHERE last_seen < ?', now - IDLE_HOURS * 3600_000);
    return { token, user: view(await byId(u.bakery_id, u.id)) };
  }
  // Wrong passwords or codes count against the login; after five, it waits 15 minutes.
  function locked(u) { if (u?.locked_until > Date.now()) throw fail(429, `Too many wrong tries. Try again in ${Math.ceil((u.locked_until - Date.now()) / 60000)} min.`); }
  async function wrong(u) {
    if (!u) return;
    const n = u.failed + 1;
    await q.run('UPDATE hub_users SET failed = ?, locked_until = ? WHERE id = ?', n >= MAX_FAILS ? 0 : n, n >= MAX_FAILS ? Date.now() + LOCK_MINUTES * 60_000 : null, u.id);
  }
  const findLogin = async login => {
    const l = normLogin(login);
    return l ? q.get('SELECT u.*, b.name AS bakery_name, b.active AS bakery_active FROM hub_users u JOIN hub_bakeries b ON b.id = u.bakery_id WHERE u.login = ?', l) : null;
  };

  return {
    // A new head-office login for one bakery. The setup code is returned once and only its hash is kept.
    async addLogin({ bakery_id, name, login, role = 'viewer', by }) {
      if (!await q.get('SELECT 1 AS x FROM hub_bakeries WHERE id = ?', Number(bakery_id))) throw fail(404, 'No such bakery in the BakeWise cloud');
      const n = String(name || '').trim().slice(0, 80), l = normLogin(login);
      if (!n) throw fail(400, "Enter the person's name");
      if (!l) throw fail(400, 'Enter an email address or a 10-digit mobile number');
      if (!['owner', 'viewer'].includes(role)) throw fail(400, 'Choose Owner or Head office');
      if (await q.get('SELECT 1 AS x FROM hub_users WHERE login = ?', l)) throw fail(409, 'That email or mobile number already has a login');
      const id = (await q.run('INSERT INTO hub_users (bakery_id, name, login, role, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
        Number(bakery_id), n, l, role, by || null, nowLocal())).rows[0].id;
      const code = await giveCode(id);
      return { user: view(await byId(bakery_id, id)), code, expires_hours: SETUP_HOURS };
    },
    // Forgotten password: the old password and every session stop working, and a new setup code is given.
    async resetLogin(bakeryId, id) {
      const u = await byId(bakeryId, id);
      if (!u) throw fail(404, 'No such login in this bakery');
      await q.run('UPDATE hub_users SET password_hash = NULL, failed = 0, locked_until = NULL WHERE id = ?', u.id);
      await q.run('DELETE FROM hub_sessions WHERE user_id = ?', u.id);
      const code = await giveCode(u.id);
      return { user: view(await byId(bakeryId, id)), code, expires_hours: SETUP_HOURS };
    },
    async setActive(bakeryId, id, active, actor) {
      const u = await byId(bakeryId, id);
      if (!u) throw fail(404, 'No such login in this bakery');
      if (!active && actor && actor.id === u.id) throw fail(400, 'You cannot switch off your own login');
      if (!active && u.role === 'owner' && (await q.get("SELECT COUNT(*) AS n FROM hub_users WHERE bakery_id = ? AND role = 'owner' AND active = 1 AND id != ?", u.bakery_id, u.id)).n === 0) {
        throw fail(400, 'A bakery keeps at least one owner login');
      }
      await q.run('UPDATE hub_users SET active = ? WHERE id = ?', active ? 1 : 0, u.id);
      if (!active) await q.run('DELETE FROM hub_sessions WHERE user_id = ?', u.id);
      return view(await byId(bakeryId, id));
    },
    logins: async bakeryId => (await q.all('SELECT u.*, b.name AS bakery_name FROM hub_users u JOIN hub_bakeries b ON b.id = u.bakery_id WHERE u.bakery_id = ? ORDER BY u.role, u.name', Number(bakeryId))).map(view),
    // First sign-in, or after a reset: the setup code and a new password of the person's own choosing.
    async setup({ login, code, password }) {
      const u = await findLogin(login);
      locked(u);
      if (!u || !u.active || !u.bakery_active || !u.setup_hash || !(u.setup_expires > Date.now())
        || !timingSafeEqual(Buffer.from(u.setup_hash), Buffer.from(codeKey(code)))) { await wrong(u); throw fail(400, 'That setup code is not right, or it has expired. Ask for a new one.'); }
      checkPassword(password);
      await q.run('UPDATE hub_users SET password_hash = ?, setup_hash = NULL, setup_expires = NULL WHERE id = ?', hashPassword(password), u.id);
      return openSession(u);
    },
    async signIn({ login, password }) {
      const u = await findLogin(login);
      locked(u);
      const ok = passwordOk(password, u?.password_hash);
      if (!ok || !u.active || !u.bakery_active) { await wrong(u); throw fail(401, 'Wrong email, mobile number or password'); }
      return openSession(u);
    },
    // The signed-in login for a cookie, or null. A switched-off login or bakery is signed out at once.
    async session(token) {
      if (!token) return null;
      const now = Date.now();
      const r = await q.get(`SELECT u.*, b.name AS bakery_name, s.last_seen FROM hub_sessions s JOIN hub_users u ON u.id = s.user_id JOIN hub_bakeries b ON b.id = u.bakery_id
        WHERE s.token_hash = ? AND u.active = 1 AND b.active = 1`, sha(token));
      if (!r) return null;
      if (r.last_seen < now - IDLE_HOURS * 3600_000) { await q.run('DELETE FROM hub_sessions WHERE token_hash = ?', sha(token)); return null; }
      await q.run('UPDATE hub_sessions SET last_seen = ? WHERE token_hash = ?', now, sha(token));
      return view(r);
    },
    async signOut(token) { if (token) await q.run('DELETE FROM hub_sessions WHERE token_hash = ?', sha(token)); },
    async changePassword(user, current, next) {
      const u = await byId(user.bakery_id, user.id);
      if (!u || !passwordOk(current, u.password_hash)) throw fail(400, 'Your current password is wrong');
      checkPassword(next);
      await q.run('UPDATE hub_users SET password_hash = ? WHERE id = ?', hashPassword(next), u.id);
      return view(await byId(user.bakery_id, user.id));
    },
    IDLE_HOURS,
  };
}
