// Staff, sign-in, trusted devices and the time clock: SQL only.
import { db, tx } from '../../db.js';
import { createLockouts } from '../../lockouts.js';

export const transaction = tx;

// ----- Users -----
export const userById = id => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
export const activeUserByPinKey = key => db.prepare('SELECT * FROM users WHERE pin_key = ? AND active = 1').get(key);
export const activeLegacyPinUsers = () => db.prepare('SELECT * FROM users WHERE legacy_pin_hash IS NOT NULL AND active = 1').all();
export const pinKeyTaken = key => !!db.prepare('SELECT 1 FROM users WHERE pin_key = ?').get(key);
export const pinKeyOwner = (key, exceptId) => db.prepare('SELECT name FROM users WHERE pin_key = ? AND id != ?').get(key, exceptId);
export const setPinKey = (id, key) => db.prepare('UPDATE users SET pin_key = ?, legacy_pin_hash = NULL WHERE id = ?').run(key, id);
export const activeUserByLogin = login => db.prepare('SELECT * FROM users WHERE login = ? AND active = 1').get(login);
export const loginOwner = (login, exceptId) => db.prepare('SELECT name FROM users WHERE login = ? AND id != ?').get(login, exceptId);
export const loginOf = id => db.prepare('SELECT login FROM users WHERE id = ?').get(id)?.login;
export const setLogin = (id, login) => db.prepare('UPDATE users SET login = ? WHERE id = ?').run(login, id);
export const setMustChangePassword = (id, on) => db.prepare('UPDATE users SET must_change_password = ? WHERE id = ?').run(on, id);
export const setTotpSecret = (id, secret) => db.prepare('UPDATE users SET totp_secret = ?, totp_last = NULL WHERE id = ?').run(secret, id);
export const setTotpOn = (id, step) => db.prepare('UPDATE users SET totp_on = 1, totp_last = ? WHERE id = ?').run(step, id);
export const setTotpLast = (id, step) => db.prepare('UPDATE users SET totp_last = ? WHERE id = ?').run(step, id);
export const clearTotp = id => db.prepare('UPDATE users SET totp_on = 0, totp_secret = NULL, totp_last = NULL WHERE id = ?').run(id);
export const markLastLogin = id => db.prepare("UPDATE users SET last_login = datetime('now','localtime') WHERE id = ?").run(id);
export const anyUser = () => !!db.prepare('SELECT 1 FROM users').get();
export const userExists = id => !!db.prepare('SELECT 1 FROM users WHERE id = ?').get(id);
export const insertFirstOwner = name => Number(db.prepare("INSERT INTO users (name, roles) VALUES (?, 'admin')").run(name).lastInsertRowid);
export const listStaff = () =>
  db
    .prepare(
      'SELECT id, name, roles, rights, active, last_login, created_at, pin_key, legacy_pin_hash, home_outlet, login, password_hash, totp_on FROM users ORDER BY active DESC, name',
    )
    .all();
export const listUsersForTimesheet = () => db.prepare('SELECT id, name, roles, active FROM users ORDER BY active DESC, name').all();
export const insertStaff = ({ name, roles, active, homeOutlet, rights }) =>
  Number(
    db.prepare('INSERT INTO users (name, roles, active, home_outlet, rights) VALUES (?, ?, ?, ?, ?)').run(name, roles, active, homeOutlet, rights)
      .lastInsertRowid,
  );
export const staffBefore = id => db.prepare('SELECT roles, active, rights FROM users WHERE id = ?').get(id);
export const updateStaff = (id, { name, roles, active, rights }) =>
  db.prepare('UPDATE users SET name = ?, roles = ?, active = ?, rights = ? WHERE id = ?').run(name, roles, active, rights, id);
export const setHomeOutlet = (id, outlet) => db.prepare('UPDATE users SET home_outlet = ? WHERE id = ?').run(outlet, id);
export const activeAdmins = () => db.prepare("SELECT COUNT(*) AS n FROM users WHERE active = 1 AND (',' || roles || ',') LIKE '%,admin,%'").get().n;
export const addStaffAudit = (userId, by, what) => db.prepare('INSERT INTO staff_audit (user_id, by, what) VALUES (?, ?, ?)').run(userId, by, what);
export const staffHistory = userId => db.prepare('SELECT at, by, what FROM staff_audit WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(userId);
// The bakery's details the first owner gives (R122). Only what is filled in is saved.
export function saveSettings(entries) {
  const save = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [k, v] of entries) save.run(k, v);
}

// ----- Sessions -----
export const sessionRow = (token, app) =>
  db
    .prepare(
      `SELECT u.*, s.last_seen, s.outlet_id AS session_outlet, s.token AS session_token, s.app AS session_app
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.app = ? AND u.active = 1`,
    )
    .get(token, app);
export const deleteSession = token => db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
export const deleteDashSession = token => db.prepare("DELETE FROM sessions WHERE token = ? AND app = 'dash'").run(token);
export const touchSession = token => db.prepare("UPDATE sessions SET last_seen = datetime('now','localtime') WHERE token = ?").run(token);
export const insertPosSession = (token, userId, outletId) =>
  db.prepare('INSERT INTO sessions (token, user_id, outlet_id) VALUES (?, ?, ?)').run(token, userId, outletId);
export const insertDashSession = (token, userId, outletId) =>
  db.prepare("INSERT INTO sessions (token, user_id, outlet_id, app) VALUES (?, ?, ?, 'dash')").run(token, userId, outletId);
export const pruneSessions = (app, hours) =>
  db.prepare("DELETE FROM sessions WHERE app = ? AND last_seen < datetime('now','localtime', ?)").run(app, `-${hours} hours`);
export const endDashSessions = (userId, keepToken = null) =>
  db.prepare("DELETE FROM sessions WHERE user_id = ? AND app = 'dash' AND token IS NOT ?").run(userId, keepToken);
export const endAllSessions = userId => db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);

// ----- Trusted devices -----
export const deviceByTokenHash = hash => db.prepare('SELECT * FROM devices WHERE token_hash = ? AND revoked_at IS NULL').get(hash);
export const touchDevice = id => db.prepare("UPDATE devices SET last_seen = datetime('now','localtime') WHERE id = ?").run(id);
export const validDeviceCode = hash => db.prepare("SELECT * FROM device_codes WHERE code_hash = ? AND expires > datetime('now','localtime')").get(hash);
export function enrollDevice(codeHash, name, tokenHash, createdBy) {
  db.prepare('DELETE FROM device_codes WHERE code_hash = ?').run(codeHash);
  db.prepare('INSERT INTO devices (name, token_hash, created_by) VALUES (?, ?, ?)').run(name, tokenHash, createdBy);
}
export const listDevices = () =>
  db.prepare('SELECT id, name, created_by, created_at, last_seen, revoked_at, outlet_id FROM devices ORDER BY revoked_at IS NOT NULL, id DESC').all();
export const revokeDevice = id => db.prepare("UPDATE devices SET revoked_at = datetime('now','localtime') WHERE id = ? AND revoked_at IS NULL").run(id);

// ----- Time clock -----
export const openEntry = userId => db.prepare('SELECT * FROM time_entries WHERE user_id = ? AND clock_out IS NULL ORDER BY id DESC LIMIT 1').get(userId);
export const entryById = id => db.prepare('SELECT * FROM time_entries WHERE id = ?').get(id);
export const clockIn = (userId, at, outletId) =>
  db.prepare('INSERT INTO time_entries (user_id, clock_in, outlet_id) VALUES (?, ?, ?)').run(userId, at, outletId);
export const startBreak = (id, at) => db.prepare('UPDATE time_entries SET break_started = ? WHERE id = ?').run(at, id);
export const endBreak = (id, minutes) =>
  db.prepare('UPDATE time_entries SET break_minutes = break_minutes + ?, break_started = NULL WHERE id = ?').run(minutes, id);
export const clockOut = (id, at, breakMinutes) =>
  db.prepare('UPDATE time_entries SET clock_out = ?, break_minutes = ?, break_started = NULL WHERE id = ?').run(at, breakMinutes, id);
export const entriesBetween = (from, to) => db.prepare('SELECT * FROM time_entries WHERE date(clock_in) BETWEEN ? AND ? ORDER BY clock_in').all(from, to);
export const insertEntry = (userId, v, by) =>
  db
    .prepare('INSERT INTO time_entries (user_id, clock_in, clock_out, break_minutes, edited_by, edit_reason) VALUES (?,?,?,?,?,?)')
    .run(userId, v.cin, v.cout, v.brk, by, v.reason);
export const updateEntry = (id, v, by) =>
  db
    .prepare(
      'UPDATE time_entries SET clock_in = ?, clock_out = ?, break_minutes = ?, break_started = CASE WHEN ? IS NULL THEN break_started END, edited_by = ?, edit_reason = ? WHERE id = ?',
    )
    .run(v.cin, v.cout, v.brk, v.cout, by, v.reason, id);
export const deleteEntry = id => db.prepare('DELETE FROM time_entries WHERE id = ?').run(id);

// ----- The rights check -----
// R1: the role used for each new bill and payment is written down by the database, from the request.
export function recordRoleUsed(roleNow) {
  db.function('role_used', { deterministic: false }, roleNow);
  for (const t of ['payments', 'orders']) {
    db.exec(
      `CREATE TEMP TRIGGER ${t}_role AFTER INSERT ON main.${t} WHEN NEW.role IS NULL BEGIN UPDATE main.${t} SET role = role_used() WHERE id = NEW.id; END`,
    );
  }
}

// R133: wrong PINs and passwords are counted in the database, so a restart does not clear them.
export const lockouts = createLockouts(db);
