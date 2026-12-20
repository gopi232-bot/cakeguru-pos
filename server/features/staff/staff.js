// The time clock and staff management: the rules. SQL is in data.js.
import { checkPin, normLogin, pinKey } from '../../db.js';
import { HttpError, need } from '../../lib/http.js';
import { addDaysStr, isDate, minutesBetween, nowLocal, today } from '../../lib/dates.js';
import { round2 } from '../../lib/money.js';
import { MODULES, ROLE_MODULES } from '../../modules.js';
import { requestContext } from '../../platform/context.js';
import { activeOutlet } from '../outlets/service.js';
import { BILLING_RIGHTS, billingBarred, canDash, parseRights, RIGHT_KEYS, RIGHT_LABEL, rightsOf, roleRights, rolesOf } from './rights.js';
import * as data from './data.js';
import { deviceOf, deviceTrusted, DEVICE_MSG, endDashSessions, findUserByPin, pinGuard, pinResult, setPasswordOr400, setPin } from './sign-in.js';
import { modules } from '../../app-parts.js';

// ---------- Time clock ----------
export function clockStatus(userId) {
  const e = data.openEntry(userId);
  return e ? { state: e.break_started ? 'break' : 'in', since: e.break_started || e.clock_in, entry_id: e.id, clock_in: e.clock_in } : { state: 'out' };
}
export function clockAction(u, action) {
  const st = clockStatus(u.id);
  const now = nowLocal();
  const t = new Date(now.replace(' ', 'T')).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  switch (action) {
    case 'in':
      need(st.state === 'out', `${u.name} is already clocked in`);
      data.clockIn(u.id, now, requestContext().outletId);
      return `${u.name} clocked in at ${t}`;
    case 'break_start':
      need(st.state === 'in', st.state === 'break' ? `${u.name} is already on a break` : `${u.name} isn't clocked in`);
      data.startBreak(st.entry_id, now);
      return `${u.name} started a break at ${t}`;
    case 'break_end':
      need(st.state === 'break', `${u.name} isn't on a break`);
      data.endBreak(st.entry_id, round2(minutesBetween(st.since, now)));
      return `${u.name} is back from break at ${t}`;
    case 'out': {
      need(st.state !== 'out', `${u.name} isn't clocked in`);
      const e = data.entryById(st.entry_id);
      const brk = e.break_minutes + (e.break_started ? minutesBetween(e.break_started, now) : 0);
      data.clockOut(e.id, now, round2(brk));
      const worked = (minutesBetween(e.clock_in, now) - brk) / 60;
      return `${u.name} clocked out at ${t} · ${worked.toFixed(2)} h worked`;
    }
    default:
      throw new HttpError(400, 'Unknown clock action');
  }
}
// The time clock by PIN, on a trusted device, without signing in.
export function clockByPin(req) {
  if (!deviceTrusted(req)) throw new HttpError(403, DEVICE_MSG, { code: 'DEVICE' });
  pinGuard(req);
  const u = findUserByPin(req.body?.pin);
  pinResult(req, !!u);
  if (!u) throw new HttpError(401, 'Wrong PIN');
  if (!req.body.action) return { name: u.name, clock: clockStatus(u.id) }; // just ask what state they're in
  requestContext().outletId = activeOutlet(deviceOf(req)?.outlet_id) || activeOutlet(u.home_outlet) || 1;
  const message = clockAction(u, req.body.action);
  return { name: u.name, message, clock: clockStatus(u.id) };
}

export const entryHours = e => {
  const end = e.clock_out || nowLocal();
  const brk = e.break_minutes + (e.break_started ? minutesBetween(e.break_started, end) : 0);
  return round2((minutesBetween(e.clock_in, end) - brk) / 60);
};
export function timesheets(q) {
  const to = isDate(q.to) ? q.to : today();
  const from = isDate(q.from) ? q.from : addDaysStr(to, -6);
  const users = data.listUsersForTimesheet();
  const entries = data.entriesBetween(from, to).map(e => ({ ...e, hours: entryHours(e), open: !e.clock_out }));
  return {
    from,
    to,
    staff: users
      .map(u => {
        const mine = entries.filter(e => e.user_id === u.id);
        return { ...u, entries: mine, hours: round2(mine.reduce((s, e) => s + e.hours, 0)), clock: clockStatus(u.id) };
      })
      .filter(u => u.active || u.entries.length),
  };
}
const entryValues = b => {
  const fix = v =>
    String(v || '')
      .replace('T', ' ')
      .slice(0, 16) + (String(v || '').length >= 16 ? ':00' : '');
  const cin = fix(b.clock_in),
    cout = b.clock_out ? fix(b.clock_out) : null;
  need(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(cin), 'Clock-in time is required');
  need(!cout || cout > cin, 'Clock-out must be after clock-in');
  const brk = Math.max(0, Number(b.break_minutes) || 0);
  need(!cout || brk <= minutesBetween(cin, cout), 'Break is longer than the shift');
  need(String(b.reason || '').trim(), 'Give a reason for the change');
  return { cin, cout, brk, reason: String(b.reason).trim() };
};
export function addEntry(user, b) {
  const v = entryValues(b);
  need(data.userExists(b.user_id), 'Unknown staff member');
  data.insertEntry(b.user_id, v, user.name);
  return { ok: true };
}
export function changeEntry(user, id, b) {
  data.updateEntry(id, entryValues(b), user.name);
  return { ok: true };
}
export function removeEntry(id) {
  data.deleteEntry(id);
  return { ok: true };
}

// ---------- Staff management ----------
export function staffList() {
  const defaultKey = pinKey('1234');
  return data.listStaff().map(({ pin_key, legacy_pin_hash, password_hash, ...u }) => ({
    ...u,
    roles: rolesOf(u),
    rights: parseRights(u.rights),
    effective: [...rightsOf(u)],
    has_pin: !!(pin_key || legacy_pin_hash),
    has_password: !!password_hash,
    totp_on: !!u.totp_on,
    can_dashboard: canDash(u),
    default_pin: pin_key === defaultKey || (!!legacy_pin_hash && checkPin('1234', legacy_pin_hash)),
    clock: clockStatus(u.id),
  }));
}
function staffValues(b) {
  const name = String(b.name || '').trim();
  need(name, 'Name is required');
  const roles = rolesOf({ roles: (Array.isArray(b.roles) ? b.roles : []).join(',') });
  // Keep only the rights that differ from what the roles give; billing can't be given to an admin without the Biller role.
  let rights = null;
  if (b.rights && typeof b.rights === 'object') {
    const base = roleRights(roles),
      out = {};
    for (const [k, on] of Object.entries(b.rights)) {
      if (!RIGHT_KEYS.includes(k) || !!on === base.has(k)) continue;
      if (on && BILLING_RIGHTS.includes(k) && (billingBarred(roles) || !roles.some(r => ['biller', 'manager'].includes(r)))) continue;
      out[k] = !!on;
    }
    rights = Object.keys(out).length ? JSON.stringify(out) : null;
  }
  return { name, roles: roles.join(','), active: b.active === false ? 0 : 1, rights };
}
// Who changed a person's roles or rights, and when (Staff → History).
export function auditStaff(id, by, before, after) {
  const notes = [];
  if (before.roles !== after.roles) notes.push(`Roles: ${before.roles || 'none'} → ${after.roles || 'none'}`);
  if ((before.active ? 1 : 0) !== after.active) notes.push(after.active ? 'Made active' : 'Made inactive');
  const b = rightsOf(before),
    a = rightsOf(after);
  const added = RIGHT_KEYS.filter(k => a.has(k) && !b.has(k)),
    removed = RIGHT_KEYS.filter(k => b.has(k) && !a.has(k));
  if (added.length) notes.push(`Can now: ${added.map(k => RIGHT_LABEL[k]).join(', ')}`);
  if (removed.length) notes.push(`Can no longer: ${removed.map(k => RIGHT_LABEL[k]).join(', ')}`);
  if (notes.length) data.addStaffAudit(id, by, notes.join(' · '));
}
export const staffHistory = id => data.staffHistory(id);
// Dashboard sign-in for a staff member: the email or phone, a new password, or clearing their one-time codes.
function applyDashLogin(id, b, keepToken, byUserId = null) {
  if ('login' in b) {
    const raw = String(b.login ?? '').trim();
    const login = raw ? normLogin(raw) : null;
    need(!raw || login, 'Dashboard sign-in must be an email address or a 10-digit mobile number');
    const clash = login && data.loginOwner(login, id);
    need(!clash, `${clash?.name} already signs in with that`);
    const before = data.loginOf(id);
    data.setLogin(id, login);
    if (before !== login) endDashSessions(id, keepToken);
  }
  if (b.password) {
    setPasswordOr400(id, b.password);
    endDashSessions(id, keepToken);
    // A password someone else chose is temporary: its owner picks their own at the next sign-in.
    data.setMustChangePassword(id, id === byUserId ? 0 : 1);
  }
  if (b.reset_2fa) data.clearTotp(id);
}
// R126: a role for a module the bakery doesn't have can't be newly given; someone who has it keeps it.
function rolesInPlan(roles, had = '') {
  const bad = rolesOf({ roles }).find(r => modules.roleOff(r) && !rolesOf({ roles: had }).includes(r));
  need(!bad, bad && `That role needs ${ROLE_MODULES[bad].map(k => MODULES[k].label).join(' or ')}, which this bakery doesn't have on`);
}
export function addStaff(user, b) {
  const v = staffValues(b);
  rolesInPlan(v.roles);
  need(b.pin, 'Give them a PIN');
  return data.transaction(() => {
    const id = data.insertStaff({ name: v.name, roles: v.roles, active: v.active, homeOutlet: activeOutlet(b.home_outlet), rights: v.rights });
    auditStaff(id, user.name, { roles: '', active: 1 }, { roles: v.roles, active: v.active, rights: v.rights });
    setPin(id, b.pin);
    applyDashLogin(id, b, null, user.id);
    return { id };
  });
}
export function changeStaff(user, id, b) {
  const v = staffValues(b);
  return data.transaction(() => {
    const before = data.staffBefore(id);
    need(before, 'Unknown staff member');
    rolesInPlan(v.roles, before.roles);
    if (!('rights' in b)) v.rights = before.rights;
    data.updateStaff(id, v);
    auditStaff(id, user.name, before, { roles: v.roles, active: v.active, rights: v.rights });
    if ('home_outlet' in b) data.setHomeOutlet(id, activeOutlet(b.home_outlet));
    if (b.pin) setPin(id, b.pin);
    applyDashLogin(id, b, user.session_token, user.id);
    need(data.activeAdmins() > 0, 'Keep at least one active admin');
    if (!v.active) data.endAllSessions(id);
    if (!canDash({ roles: v.roles })) endDashSessions(id);
    return { ok: true };
  });
}
