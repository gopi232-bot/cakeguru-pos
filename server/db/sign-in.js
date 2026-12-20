// PINs, passwords and device codes: how they are stored and checked.
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { db } from './open.js';

export function hashPin(pin) {
  const salt = randomBytes(8).toString('hex');
  return `${salt}:${scryptSync(String(pin), salt, 32).toString('hex')}`;
}
export const sha256 = v => createHash('sha256').update(String(v)).digest('hex');
// One-time code that turns a browser into a trusted staff device (shown in Staff → Devices or by `npm run device-code`).
export function createDeviceCode(createdBy, minutes = 30) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 symbols: no 0/O or 1/I mix-ups, and bytes map evenly
  const raw = [...randomBytes(12)].map(b => A[b % A.length]).join('');
  db.prepare("DELETE FROM device_codes WHERE expires < datetime('now','localtime')").run();
  db.prepare("INSERT INTO device_codes (code_hash, created_by, expires) VALUES (?, ?, datetime('now','localtime', ?))").run(
    sha256(raw),
    createdBy,
    `+${minutes} minutes`,
  );
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
}

// Deterministic key for a PIN (keyed with a per-install secret), used to look staff up by PIN.
export function pinKey(pin) {
  const secret = db.prepare("SELECT value FROM settings WHERE key = 'pin_secret'").get()?.value;
  if (!secret) throw new Error('PIN secret missing');
  return createHmac('sha256', secret).update(String(pin)).digest('hex');
}
export function checkPin(pin, stored) {
  if (!pin || !stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const got = scryptSync(String(pin), salt, 32);
  return timingSafeEqual(got, Buffer.from(hash, 'hex'));
}

// An email (lower-cased) or a 10-digit Indian mobile number; null if it is neither.
export function normLogin(v) {
  const s = String(v ?? '')
    .trim()
    .toLowerCase();
  if (s.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 120 ? s : null;
  const d = s.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  return /^\d{10}$/.test(d) ? d : null;
}
export function setPassword(userId, password) {
  password = String(password ?? '');
  if (password.length < 8) throw Object.assign(new Error('Password must be at least 8 characters'), { status: 400 });
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPin(password), userId);
}
