// Structured logs (R130): one JSON line per event, in a file per day beside the database (logs/bakewise-YYYY-MM-DD.log),
// kept for 30 days. Every line has the time, level, area, message and, inside a request, the request ID, user and route.
// PINs, passwords, keys, codes and tokens are never written, and phone numbers keep only their last 4 digits.
import { appendFileSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from './paths.js';

export const logDir = join(dataDir, 'logs');
const KEEP_DAYS = Math.max(1, Number(process.env.LOG_DAYS) || 30);
const SECRET_KEY = /pin|pass|secret|token|key|otp|totp|code|cookie|authori[sz]ation|signature/i;
const errorTimes = [];
let contextOf = () => ({});

// The request context lives in server/platform/context.js; it is plugged in here so this file has no other imports.
export function useContext(fn) { contextOf = fn; }

const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Phone numbers (10 digits, with or without +91 / 0) keep their last four digits; secrets written as key=value are removed.
export function scrub(text) {
  return String(text)
    .replace(/(\b(?:pin|password|passwd|secret|token|api[_-]?key|otp|code)\b\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi, '$1[hidden]')
    .replace(/(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d(\d{4})(?!\d)/g, '******$1');
}
function clean(value, depth = 0) {
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return scrub(value).slice(0, 2000);
  if (value instanceof Error) return { message: scrub(value.message), stack: scrub(String(value.stack || '')).split('\n').slice(0, 8).join('\n') };
  if (depth > 3) return '[more]';
  if (Array.isArray(value)) return value.slice(0, 20).map(v => clean(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEY.test(k) ? '[hidden]' : clean(v, depth + 1);
    return out;
  }
  return String(value);
}

let dirReady = false;
function write(level, area, message, extra) {
  const now = new Date();
  let ctx = {};
  try { ctx = contextOf() || {}; } catch { ctx = {}; }
  const line = { t: now.toISOString(), level, area, msg: scrub(message instanceof Error ? message.message : message) };
  if (ctx.requestId) line.req = ctx.requestId;
  if (ctx.user) line.user = ctx.user;
  if (ctx.route) line.route = ctx.route;
  if (extra !== undefined) line.data = clean(extra);
  if (message instanceof Error && message.stack) line.stack = clean(message).stack;
  if (level === 'error') { errorTimes.push(now.getTime()); if (errorTimes.length > 5000) errorTimes.splice(0, errorTimes.length - 5000); }
  try {
    if (!dirReady) { mkdirSync(logDir, { recursive: true }); dirReady = true; }
    appendFileSync(join(logDir, `bakewise-${localDate(now)}.log`), `${JSON.stringify(line)}\n`);
  } catch { /* a full disk must never stop a sale; the console line below still appears */ }
  const say = `[${area}] ${line.msg}${line.req ? ` (request ${line.req.slice(0, 8)})` : ''}`;
  if (process.env.LOG_QUIET !== '1') (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(say);
}

export const log = {
  info: (area, message, extra) => write('info', area, message, extra),
  warn: (area, message, extra) => write('warn', area, message, extra),
  error: (area, message, extra) => write('error', area, message, extra),
};

// Errors logged in the last `ms` milliseconds, for the heartbeat (R131).
export function errorsSince(ms = 3_600_000) {
  const from = Date.now() - ms;
  return errorTimes.filter(t => t >= from).length;
}

// Log files older than the kept days are deleted. Runs at start and once a day.
export function pruneLogs(now = new Date()) {
  const cutoff = localDate(new Date(now.getTime() - KEEP_DAYS * 86_400_000));
  let removed = 0;
  try {
    for (const f of readdirSync(logDir)) {
      const m = /^bakewise-(\d{4}-\d{2}-\d{2})\.log$/.exec(f);
      if (m && m[1] < cutoff) { unlinkSync(join(logDir, f)); removed++; }
    }
  } catch { /* no folder yet */ }
  return removed;
}
