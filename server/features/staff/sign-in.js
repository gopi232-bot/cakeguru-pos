// Sign-in: PINs at the till, passwords and one-time codes on the dashboard, sessions and trusted devices.
// The rules only; SQL is in data.js.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import { checkPin, createDeviceCode, getSettings, normLogin, pinKey, setPassword, sha256 } from '../../db.js';
import { HttpError, need, readCookie, setCookie } from '../../lib/http.js';
import { minutesBetween, nowLocal } from '../../lib/dates.js';
import { cleanText } from '../../lib/text.js';
import { log } from '../../log.js';
import { requestContext } from '../../platform/context.js';
import { activeOutlet, outletById } from '../outlets/service.js';
import { can, canDash, permsOf, rightsOf, rolesOf } from './rights.js';
import * as data from './data.js';
import { clockStatus } from './staff.js';
import { hubGuard } from '../../app-parts.js';
import { gstRateOrNull } from '../products/service.js';

export const { lockouts, endDashSessions } = data;

export function findUserByPin(pin) {
  pin = String(pin || '').trim();
  if (!/^\d{4,8}$/.test(pin)) return null;
  const key = pinKey(pin);
  const u = data.activeUserByPinKey(key);
  if (u) return u;
  // Owner's PIN carried over from the old shared manager PIN: upgrade it on first use.
  for (const l of data.activeLegacyPinUsers()) {
    if (!checkPin(pin, l.legacy_pin_hash)) continue;
    if (!data.pinKeyTaken(key)) data.setPinKey(l.id, key);
    return data.userById(l.id);
  }
  return null;
}
// Like findUserByPin but read-only (used only to warn that 1234 still opens an admin account).
function findUserByPinNoUpgrade(pin) {
  const u = data.activeUserByPinKey(pinKey(pin));
  if (u) return u;
  return data.activeLegacyPinUsers().find(l => checkPin(pin, l.legacy_pin_hash)) || null;
}

// Five wrong PINs from one device locks PIN entry for a minute; 30 wrong PINs across all devices
// in 15 minutes locks PIN entry everywhere for 15 minutes (someone is guessing).
setInterval(() => lockouts.sweep(), 600_000).unref();
export function pinGuard(req) {
  const all = lockouts.waitMs('pin-all', '*');
  if (all) throw new HttpError(429, `PIN sign-in is paused after many wrong PINs — try again in ${Math.ceil(all / 60000)} min`);
  const mine = lockouts.waitMs('pin-ip', req.ip);
  if (mine) throw new HttpError(429, `Too many wrong PINs — try again in ${Math.ceil(mine / 1000)}s`);
}
export function pinResult(req, ok) {
  if (ok) return lockouts.clear('pin-ip', req.ip);
  lockouts.fail('pin-ip', req.ip, { max: 5, windowMs: 15 * 60_000, lockMs: 60_000 });
  if (lockouts.fail('pin-all', '*', { max: 30, windowMs: 15 * 60_000, lockMs: 15 * 60_000 })) {
    log.warn('security', `30 wrong PINs in 15 minutes (last from ${req.ip}) — PIN sign-in paused for 15 minutes`);
  }
}

// ---------- Trusted devices ----------
// Once the app is online, staff screens are only reachable from the shop's own network or from
// devices set up with a one-time code. The shop, portal and payment pages stay public.
const DEVICE_COOKIE = 'cg_device';
export function isLocalNetwork(req) {
  // Anything relayed by a proxy or tunnel counts as remote, even though it reaches us from localhost.
  if (req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'] || req.headers.forwarded) return false;
  const a = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  return (
    a === '127.0.0.1' ||
    a === '::1' ||
    /^10\./.test(a) ||
    /^192\.168\./.test(a) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(a) ||
    /^f[cd]/i.test(a) ||
    /^fe80:/i.test(a)
  );
}
export function deviceOf(req) {
  const token = readCookie(req, DEVICE_COOKIE);
  if (!token) return null;
  const d = data.deviceByTokenHash(sha256(token));
  if (d && (!d.last_seen || minutesBetween(d.last_seen, nowLocal()) > 10)) data.touchDevice(d.id);
  return d || null;
}
export function deviceTrusted(req) {
  const s = getSettings();
  if (s.require_trusted_device !== '1') return true;
  // On a cloud server there is no shop network to trust, so the host can switch it off for good.
  if (s.trust_local_network === '1' && process.env.TRUST_LOCAL_NETWORK !== '0' && isLocalNetwork(req)) return true;
  return !!deviceOf(req);
}
export const DEVICE_MSG = "This device isn't set up for staff sign-in";

const COOKIE = 'cg_session';
const SESSION_HOURS = 12;
// The dashboard has its own session and cookie, so one browser can hold both; it stays signed in for a week.
const DASH_COOKIE = 'cg_dash';
const DASH_HOURS = 7 * 24;
export function sessionUser(req, appName = 'pos') {
  const token = readCookie(req, appName === 'dash' ? DASH_COOKIE : COOKIE);
  if (!token) return null;
  const row = data.sessionRow(token, appName);
  if (!row) return null;
  if (minutesBetween(row.last_seen, nowLocal()) > (appName === 'dash' ? DASH_HOURS : SESSION_HOURS) * 60) {
    data.deleteSession(token);
    return null;
  }
  data.touchSession(token);
  return row;
}

export const userView = u => {
  if (!u) return u;
  const o = outletById(requestContext().outletId);
  return {
    id: u.id,
    name: u.name,
    roles: rolesOf(u),
    perms: [...permsOf(u)],
    rights: [...rightsOf(u)],
    clock: clockStatus(u.id),
    home_outlet: u.home_outlet,
    outlet: o && { id: o.id, name: o.name, kind: o.kind },
    can_switch_outlet: !u.home_outlet || can(u, 'manage'),
    login: u.login || null,
    has_password: !!u.password_hash,
    must_change_password: !!u.must_change_password,
    totp_on: !!u.totp_on,
    codes_needed: hubGuard.on && !u.totp_on,
    can_dashboard: canDash(u),
  };
};

export function setPin(userId, pin) {
  pin = String(pin || '').trim();
  need(/^\d{4,8}$/.test(pin), 'PIN must be 4–8 digits');
  const key = pinKey(pin);
  const clash = data.pinKeyOwner(key, userId);
  need(!clash, 'That PIN is already taken — choose another');
  data.setPinKey(userId, key);
}
export function setPasswordOr400(userId, password) {
  try {
    setPassword(userId, password);
  } catch (e) {
    throw new HttpError(400, e.message);
  }
}

// R122: a new installation has no staff and no PIN. Its first owner is created once, from the server computer itself
// (or with `npm run first-owner` where there is no screen), and chooses their own PIN and dashboard password.
const noStaffYet = () => !data.anyUser();
const onThisComputer = req =>
  /^(::ffff:)?127\.0\.0\.1$|^::1$/.test(String(req.socket.remoteAddress || '')) &&
  !(req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'] || req.headers.forwarded) &&
  /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.get('host') || '');
// PINs anyone would try first: one digit repeated, or digits in a row.
const easyPin = pin => /^(\d)\1+$/.test(pin) || '01234567890'.includes(pin) || '09876543210'.includes(pin);
export function firstOwner(req) {
  if (!noStaffYet()) throw new HttpError(409, 'This installation already has staff. Sign in instead.');
  const origin = req.get('origin');
  if (!onThisComputer(req) || req.get('sec-fetch-site') === 'cross-site' || (origin && origin !== `${req.protocol}://${req.get('host')}`)) {
    throw new HttpError(403, 'Set up the first owner on the server computer itself, at http://localhost. On a server with no screen, run: npm run first-owner');
  }
  const b = req.body || {};
  const bakery = cleanText(b.bakery_name, 80),
    name = cleanText(b.name, 60),
    pin = String(b.pin || '').trim(),
    login = normLogin(b.login);
  need(bakery, "Enter the bakery's name");
  need(name, 'Enter your name');
  need(/^\d{4,8}$/.test(pin), 'PIN must be 4–8 digits');
  need(!easyPin(pin), 'That PIN is too easy to guess. Choose another');
  need(login, 'Enter an email address or a 10-digit mobile number to sign in to the dashboard');
  // Address and tax details are optional here. Only what is filled in is saved; the rest stays in Settings.
  const gstin = String(b.gstin || '')
      .replace(/\s/g, '')
      .toUpperCase(),
    fssai = String(b.fssai || '').replace(/\s/g, '');
  const rate = String(b.tax_rate ?? '').trim();
  need(!gstin || /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin), "That GSTIN doesn't look right (15 characters, e.g. 29ABCDE1234F1Z5)");
  need(!fssai || /^\d{14}$/.test(fssai), 'The FSSAI licence number has 14 digits');
  if (rate) gstRateOrNull(rate);
  const details = {
    bakery_name: bakery,
    address: cleanText(b.address, 200),
    phone: cleanText(b.phone, 20),
    gstin,
    state_code: gstin.slice(0, 2),
    fssai,
    tax_rate: rate,
    prices_include_tax: b.prices_include_tax === true ? '1' : '',
  };
  return data.transaction(() => {
    const id = data.insertFirstOwner(name);
    setPin(id, pin);
    setPasswordOr400(id, b.password);
    data.setLogin(id, login);
    data.saveSettings(Object.entries(details).filter(([, v]) => v));
    data.addStaffAudit(id, name, 'First owner set up');
    return { ok: true };
  });
}

export function authInfo(req) {
  const s = getSettings();
  const withDefault = findUserByPinNoUpgrade('1234');
  const trusted = deviceTrusted(req);
  return {
    hub: process.env.SYNC_ROLE === 'hub',
    bakery_name: s.bakery_name,
    auto_lock_minutes: Number(s.auto_lock_minutes) || 0,
    device_trusted: trusted,
    time_clock: s.feature_timeclock !== '0',
    default_admin_pin: trusted && rolesOf(withDefault).includes('admin'),
    needs_setup: noStaffYet(),
    setup_here: onThisComputer(req),
  };
}

export function pinSignIn(req, res) {
  if (!deviceTrusted(req)) throw new HttpError(403, DEVICE_MSG, { code: 'DEVICE' });
  pinGuard(req);
  const u = findUserByPin(req.body?.pin);
  pinResult(req, !!u);
  if (!u) throw new HttpError(401, 'Wrong PIN');
  if (!rolesOf(u).length) throw new HttpError(403, `${u.name} can use the time clock only`, { code: 'CLOCK_ONLY' });
  const token = randomBytes(24).toString('base64url');
  // A device set up for an outlet signs in there; otherwise the person's home outlet, else the first.
  requestContext().outletId = activeOutlet(deviceOf(req)?.outlet_id) || activeOutlet(u.home_outlet) || 1;
  data.insertPosSession(token, u.id, requestContext().outletId);
  data.markLastLogin(u.id);
  data.pruneSessions('pos', SESSION_HOURS);
  setCookie(req, res, COOKIE, token, SESSION_HOURS * 3600);
  return { user: userView(u) };
}
export function signOut(req, res) {
  const token = readCookie(req, COOKIE);
  if (token) data.deleteSession(token);
  setCookie(req, res, COOKIE, '', 0);
  return { ok: true };
}
export function changeMyPin(user, body) {
  need(findUserByPin(body.current)?.id === user.id, 'Your current PIN is wrong');
  setPin(user.id, body.pin);
  return { ok: true };
}

// ---------- Dashboard sign-in: email or phone + password, optional one-time code (TOTP, RFC 6238) ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32encode = buf => {
  let bits = '',
    out = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
};
const b32decode = s => {
  let bits = '';
  for (const c of String(s).toUpperCase()) {
    const v = B32.indexOf(c);
    if (v >= 0) bits += v.toString(2).padStart(5, '0');
  }
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
};
function totpAt(secret, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const hm = createHmac('sha1', b32decode(secret)).update(msg).digest();
  const o = hm[hm.length - 1] & 15;
  return String((hm.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
// The matching 30-second step (one step of clock drift either way), or null. A step already used is refused.
function totpStep(secret, code, lastStep) {
  code = String(code ?? '').replace(/\s/g, '');
  if (!secret || !/^\d{6}$/.test(code)) return null;
  const now = Math.floor(Date.now() / 30_000);
  for (const s of [now - 1, now, now + 1]) {
    if (lastStep != null && s <= lastStep) continue;
    if (timingSafeEqual(Buffer.from(totpAt(secret, s)), Buffer.from(code))) return s;
  }
  return null;
}
// Five wrong passwords or codes for one sign-in name pause it for 15 minutes.
function loginFailed(login) {
  if (lockouts.fail('dash-login', login, { max: 5, windowMs: 60 * 60_000, lockMs: 15 * 60_000 }))
    log.warn('security', `dashboard sign-in for ${login} paused after 5 failures`);
}
// A hash to check against when nobody matches, so the answer takes as long either way.
const NO_HASH = 'a0a0a0a0a0a0a0a0:' + '0'.repeat(64);

export function dashSignIn(req, res) {
  rateLimit(req, 'dash-login', 30, 600_000);
  const login = normLogin(req.body?.login);
  if (!login) throw new HttpError(400, 'Enter your email address or 10-digit mobile number');
  const wait = lockouts.waitMs('dash-login', login);
  if (wait) throw new HttpError(429, `Too many wrong tries — try again in ${Math.ceil(wait / 60000)} min`);
  const u = data.activeUserByLogin(login);
  // Hash even when nobody matches, so the answer takes as long either way.
  const ok = checkPin(String(req.body.password ?? ''), u?.password_hash || NO_HASH) && !!u?.password_hash;
  if (!ok) {
    loginFailed(login);
    throw new HttpError(401, 'Wrong email / phone or password');
  }
  if (!canDash(u)) throw new HttpError(403, `${u.name} uses the POS only — ask an admin for dashboard access`);
  if (u.totp_on) {
    if (!String(req.body.code ?? '').trim()) throw new HttpError(401, 'Enter the 6-digit code from your authenticator app', { code: 'OTP' });
    const step = totpStep(u.totp_secret, req.body.code, u.totp_last);
    if (step == null) {
      loginFailed(login);
      throw new HttpError(401, 'That code is wrong or has expired', { code: 'OTP' });
    }
    data.setTotpLast(u.id, step);
  }
  lockouts.clear('dash-login', login);
  const token = randomBytes(24).toString('base64url');
  requestContext().outletId = activeOutlet(u.home_outlet) || 1;
  data.insertDashSession(token, u.id, requestContext().outletId);
  data.markLastLogin(u.id);
  data.pruneSessions('dash', DASH_HOURS);
  setCookie(req, res, DASH_COOKIE, token, DASH_HOURS * 3600);
  return { user: userView(u) };
}
export function dashSignOut(req, res) {
  const token = readCookie(req, DASH_COOKIE);
  if (token) data.deleteDashSession(token);
  setCookie(req, res, DASH_COOKIE, '', 0);
  return { ok: true };
}
// Your own password and one-time codes.
export function changeMyPassword(user, body) {
  const u = data.userById(user.id);
  if (u.password_hash) need(checkPin(String(body.current ?? ''), u.password_hash), 'Your current password is wrong');
  need(!checkPin(String(body.password ?? ''), u.password_hash || NO_HASH), 'Choose a new password, not the current one');
  setPasswordOr400(u.id, body.password);
  data.setMustChangePassword(u.id, 0);
  endDashSessions(u.id, user.session_token);
  return { ok: true };
}
export async function startTwoFactor(user) {
  const u = data.userById(user.id);
  need(u.login && u.password_hash, 'Set up your dashboard sign-in first');
  need(!u.totp_on, 'One-time codes are already on');
  const secret = b32encode(randomBytes(20));
  data.setTotpSecret(u.id, secret);
  const issuer = getSettings().bakery_name || 'BakeWise';
  const uri = `otpauth://totp/${encodeURIComponent(`${issuer}:${u.login}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
  return { secret, uri, qr: await QRCode.toString(uri, { type: 'svg', margin: 1 }) };
}
export function enableTwoFactor(user, body) {
  const u = data.userById(user.id);
  need(u.totp_secret && !u.totp_on, 'Start the set-up again');
  const step = totpStep(u.totp_secret, body.code, null);
  need(step != null, "That code doesn't match — check the phone's time and try the newest code");
  data.setTotpOn(u.id, step);
  endDashSessions(u.id, user.session_token);
  return { ok: true };
}
export function disableTwoFactor(user, body) {
  need(!hubGuard.on, 'One-time codes stay on for everyone on the BakeWise cloud');
  const u = data.userById(user.id);
  need(u.password_hash && checkPin(String(body.password ?? ''), u.password_hash), 'Your password is wrong');
  data.clearTotp(u.id);
  return { ok: true };
}

// A one-time code (from an admin, or `npm run device-code` on the server) makes this browser a staff device.
export function enrollDevice(req, res) {
  rateLimit(req, 'enroll', 10, 600_000);
  const code = String(req.body.code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const name =
    String(req.body.name || '')
      .trim()
      .slice(0, 60) || 'Staff device';
  const row = code.length === 12 && data.validDeviceCode(sha256(code));
  if (!row) throw new HttpError(400, 'That code is wrong or has expired — ask an admin for a new one');
  const token = randomBytes(32).toString('base64url');
  data.transaction(() => data.enrollDevice(row.code_hash, name, sha256(token), row.created_by));
  setCookie(req, res, DEVICE_COOKIE, token, 400 * 24 * 3600);
  return { ok: true, name };
}
export function deviceList(req) {
  const mine = deviceOf(req);
  return { devices: data.listDevices().map(d => ({ ...d, this_device: d.id === mine?.id })), local: isLocalNetwork(req) };
}
export const newDeviceCode = user => ({ code: createDeviceCode(user.name, 30), minutes: 30 });
export function revokeDevice(id) {
  data.revokeDevice(id);
  return { ok: true };
}

// Simple per-address sliding window for the pages that are open to the internet (shop, portal, sign-in).
export function rateLimit(req, bucket, max, windowMs) {
  if (!lockouts.hit(`rate:${bucket}`, req.ip, { max, windowMs })) throw new HttpError(429, 'Too many requests — please wait a little and try again');
}
