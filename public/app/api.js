// Talking to the server.
import { APP, S } from './basics.js';
import { refreshDay } from './day.js';
import { askManager } from './dialogs.js';
import { showLock } from './sign-in.js';

// A change sent twice at once (a double tap) is sent once; both callers get the same answer.
export const inFlight = new Map();
export const requestKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
export async function api(path, opts = {}) {
  const { method = 'GET', body, managerPin } = opts;
  if (method === 'GET') return apiOnce(path, opts);
  const same = `${method} ${path} ${managerPin ? 'pin' : ''} ${body ? JSON.stringify(body) : ''}`;
  if (inFlight.has(same)) return inFlight.get(same);
  const p = apiOnce(path, { ...opts, key: requestKey() }).finally(() => inFlight.delete(same));
  inFlight.set(same, p);
  return p;
}
export async function apiOnce(path, { method = 'GET', body, approve = true, managerPin, key } = {}) {
  const headers = { 'x-cg-app': APP };
  if (body) headers['Content-Type'] = 'application/json';
  if (managerPin) headers['x-manager-pin'] = managerPin;
  // Stage 0: money actions carry a key, so a resend after a dropped line is answered once by the server, never paid twice.
  if (key) headers['Idempotency-Key'] = key;
  // Never from the browser's cache: an old copy (e.g. kept while the till was briefly closed) would hide today's state.
  const send = () => fetch(`/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  let res;
  try {
    res = await send();
  } catch (e) {
    if (!key) throw e;
    await new Promise(r => setTimeout(r, 800));
    res = await send(); // same key: if the first one reached the till, this returns its answer instead of saving again
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && data.code === 'AUTH' && S.user) showLock('Please sign in again');
    if (res.status === 401 && data.code === 'DEVICE' && S.user) showLock();
    if (res.status === 409 && data.code === 'DAY') refreshDay();
    if (res.status === 403 && data.code === 'FORBIDDEN' && approve && !managerPin) {
      const pin = await askManager([`${data.error} — a supervisor can approve this once.`], { title: 'Needs approval', action: 'Approve' });
      if (pin) return api(path, { method, body, approve: false, managerPin: pin });
    }
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}
