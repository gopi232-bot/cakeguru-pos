// Small helpers every screen uses. Imports nothing from the other screen files, so it is always ready first.

export const APP = document.body.dataset.app === 'dash' ? 'dash' : 'pos';
export const DASH = APP === 'dash';
// ---------- Utilities ----------
export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
// What the till saw paid on a bill; the server refuses a payment if that changed meanwhile (taken twice).
export const seenPaid = o => (typeof o?.paid === 'number' ? { expect_paid: o.paid } : {});
export const pad = n => String(n).padStart(2, '0');
export const dateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayStr = () => dateStr(new Date());
export const addDays = (s, n) => {
  const d = new Date(`${s}T12:00:00`);
  d.setDate(d.getDate() + n);
  return dateStr(d);
};
export const fmtDate = s => (s ? new Date(`${s}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : '');
export const fmtDateTime = s =>
  s ? new Date(s.replace(' ', 'T')).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
export const lines = s =>
  String(s || '')
    .split('\n')
    .map(x => x.trim())
    .filter(Boolean);
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const STATUS_LABEL = { quote: 'Quote', open: 'Open', ready: 'Ready', fulfilled: 'Completed', cancelled: 'Cancelled' };
export const TYPE_LABEL = { sale: 'Walk-in', order: 'Order', wholesale: 'Wholesale' };
export const METHODS = [
  ['cash', '💵 Cash'],
  ['card', '💳 Card'],
  ['upi', '📱 UPI'],
  ['other', '🔁 Other'],
];
export const S = { settings: {}, products: [], allProducts: [], customers: [], departments: [], seasons: [], cake: { templates: [], selections: [] } };
export const money = n =>
  `${Number(n) < 0 ? '−' : ''}${S.settings.currency || '₹'}${Math.abs(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
// Who is signed in (the server records this on everything anyway).
export const staff = () => S.user?.name || '';
export function toast(msg, isErr = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `show${isErr ? ' err' : ''}`;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.className = ''), 2800);
}
export const fail = err => toast(err.message || String(err), true);
export const views = {};
