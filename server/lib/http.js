// Shared helpers for answering a request (Sprint 4, server/lib/).
import { log } from '../log.js';

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
// A 400 answer with `msg` unless `cond` holds.
export const need = (cond, msg) => {
  if (!cond) throw new HttpError(400, msg);
};

// Wraps handlers (plain or async) so thrown errors become JSON responses.
export const h = fn => (req, res) => {
  const fail = err => {
    if (!(err instanceof HttpError) || err.status >= 500) log.error('server', err);
    if (!res.headersSent) res.status(err.status || 500).json({ error: err.message || 'Server error', ...(err.extra || {}) });
  };
  const send = out => {
    if (out !== undefined && !res.headersSent) res.json(out);
  };
  try {
    const out = fn(req, res);
    if (out && typeof out.then === 'function') out.then(send, fail);
    else send(out);
  } catch (err) {
    fail(err);
  }
};

// Cookies are Secure whenever the visitor came in over HTTPS (directly or through the proxy).
export function setCookie(req, res, name, value, maxAge) {
  const cookie = `${name}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${req.secure ? '; Secure' : ''}`;
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', prev ? [].concat(prev, cookie) : cookie);
}
export const readCookie = (req, name) => {
  const hit = String(req.headers.cookie || '')
    .split(';')
    .map(s => s.trim())
    .find(s => s.startsWith(`${name}=`));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
};

// R140: the most each kind of upload may be, in one place. Photos are made smaller in the browser before they are sent
// (at most 1600 pixels, JPEG), so a phone's 12 MB photo arrives as a few hundred KB. Excel imports are read in memory
// and never saved, so nothing is left behind to delete.
export const MB = 1024 * 1024;
export const UPLOAD_LIMITS = { photo: 3 * MB, shop_photo: 3 * MB, voice: 6 * MB, import: 5 * MB };
export const tooBig = (buf, kind, what) => need(buf.length > 0 && buf.length <= UPLOAD_LIMITS[kind], `${what} must be under ${UPLOAD_LIMITS[kind] / MB} MB`);
