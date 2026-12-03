// BakeWise POS — single-page front end. No build step; talks to the JSON API in server/index.js.
// The same code runs two apps: the POS (/, counter and kitchen of one outlet, PIN sign-in on trusted devices)
// and the dashboard (/dashboard, owners, managers and the office, password sign-in from anywhere).
import { initTables, namePdf, PDF_HINT } from './tables.js';
const APP = document.body.dataset.app === 'dash' ? 'dash' : 'pos';
const DASH = APP === 'dash';

// ---------- Utilities ----------
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

// A change sent twice at once (a double tap) is sent once; both callers get the same answer.
const inFlight = new Map();
const requestKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
// What the till saw paid on a bill; the server refuses a payment if that changed meanwhile (taken twice).
const seenPaid = o => (typeof o?.paid === 'number' ? { expect_paid: o.paid } : {});
async function api(path, opts = {}) {
  const { method = 'GET', body, managerPin } = opts;
  if (method === 'GET') return apiOnce(path, opts);
  const same = `${method} ${path} ${managerPin ? 'pin' : ''} ${body ? JSON.stringify(body) : ''}`;
  if (inFlight.has(same)) return inFlight.get(same);
  const p = apiOnce(path, { ...opts, key: requestKey() }).finally(() => inFlight.delete(same));
  inFlight.set(same, p);
  return p;
}
async function apiOnce(path, { method = 'GET', body, approve = true, managerPin, key } = {}) {
  const headers = { 'x-cg-app': APP };
  if (body) headers['Content-Type'] = 'application/json';
  if (managerPin) headers['x-manager-pin'] = managerPin;
  // Stage 0: money actions carry a key, so a resend after a dropped line is answered once by the server, never paid twice.
  if (key) headers['Idempotency-Key'] = key;
  // Never from the browser's cache: an old copy (e.g. kept while the till was briefly closed) would hide today's state.
  const send = () => fetch(`/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  let res;
  try { res = await send(); } catch (e) {
    if (!key) throw e;
    await new Promise(r => setTimeout(r, 800));
    res = await send();   // same key: if the first one reached the till, this returns its answer instead of saving again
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
    err.data = data; err.status = res.status;
    throw err;
  }
  return data;
}

const pad = n => String(n).padStart(2, '0');
const dateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => dateStr(new Date());
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return dateStr(d); };
const fmtDate = s => s ? new Date(`${s}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
const fmtDateTime = s => s ? new Date(s.replace(' ', 'T')).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
const lines = s => String(s || '').split('\n').map(x => x.trim()).filter(Boolean);
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const STATUS_LABEL = { quote: 'Quote', open: 'Open', ready: 'Ready', fulfilled: 'Completed', cancelled: 'Cancelled' };
const TYPE_LABEL = { sale: 'Walk-in', order: 'Order', wholesale: 'Wholesale' };
const METHODS = [['cash', '💵 Cash'], ['card', '💳 Card'], ['upi', '📱 UPI'], ['other', '🔁 Other']];

const S = { settings: {}, products: [], allProducts: [], customers: [], departments: [], seasons: [], cake: { templates: [], selections: [] } };
const money = n => `${Number(n) < 0 ? '−' : ''}${S.settings.currency || '₹'}${Math.abs(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
// Who is signed in (the server records this on everything anyway).
const staff = () => S.user?.name || '';

function toast(msg, isErr = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `show${isErr ? ' err' : ''}`;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.className = ''), 2800);
}
const fail = err => toast(err.message || String(err), true);

// ---------- Modal ----------
function modal({ title, body = '', foot = '', wide = false, xl = false, onClose }) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal ${xl ? 'xl' : wide ? 'wide' : ''}" role="dialog" aria-modal="true">
    <div class="modal-head"><h2>${esc(title)}</h2><button class="x" data-close aria-label="Close">×</button></div>
    <div class="modal-body">${body}</div>
    ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
  </div>`;
  const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); onClose?.(); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  $('#modal-root').append(bg);
  return { el: bg, close, body: $('.modal-body', bg), foot: $('.modal-foot', bg) };
}

// Asks for a required reason; resolves to the text, or null if cancelled.
function askReason(title, label, okLabel = 'OK') {
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    const m = modal({ title, body: `<label class="field full">${esc(label)} *<input id="rs-text" maxlength="200"></label>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn danger" id="rs-go">${esc(okLabel)}</button>`, onClose: () => finish(null) });
    const box = $('#rs-text', m.el);
    box.focus();
    $('#rs-go', m.el).onclick = () => {
      const v = box.value.trim();
      if (!v) { toast('Enter the reason', true); return box.focus(); }
      finish(v); m.close();
    };
  });
}
function confirmBox(message, okLabel = 'OK', danger = false) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: 'Please confirm', body: `<p>${esc(message)}</p>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(okLabel)}</button>`,
      onClose: () => { if (!done) resolve(false); },
    });
    $('[data-ok]', m.el).onclick = () => { done = true; m.close(); resolve(true); };
  });
}

// ---------- Manager override ----------
// Asks for the manager PIN (checked with the server) to push through the listed problems.
function askManager(reasons, { title = 'Manager override', action = 'Override' } = {}) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title,
      body: `<p>This can't go through as it is:</p><ul class="reasons">${reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul>
        <label class="field">Manager PIN<input id="mg-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8"></label>
        <div id="mg-err" class="small err-text"></div>`,
      foot: `<button class="btn" data-close>Go back</button><button class="btn primary" id="mg-ok">${esc(action)}</button>`,
      onClose: () => { if (!done) resolve(null); },
    });
    const go = async () => {
      const pin = $('#mg-pin', m.el).value.trim();
      if (!pin) return;
      const r = await api('/manager-check', { method: 'POST', body: { pin } }).catch(() => ({ ok: false }));
      if (!r.ok) { $('#mg-err', m.el).textContent = r.error || 'Not a supervisor’s PIN'; $('#mg-pin', m.el).select(); return; }
      done = true; m.close(); resolve(pin);
    };
    $('#mg-ok', m.el).onclick = go;
    $('#mg-pin', m.el).addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    setTimeout(() => $('#mg-pin', m.el).focus(), 30);
  });
}

// Runs fn(pin). If the server answers with rule problems, asks for the PIN and retries once.
async function withOverride(fn, pin) {
  try { return await fn(pin); } catch (e) {
    if (e.data?.code !== 'RULES' || pin) throw e;
    const got = await askManager(e.data.violations);
    return got ? fn(got) : null;
  }
}

// ---------- Payment requests ----------
const depositDue = o => Math.max(0, Math.ceil(round2(Math.max(o.total * (Number(S.settings.deposit_required_pct) || 0) / 100, Number(o.advance_due) || 0) - o.paid)));   // R28

function requestPayment(o) {
  return new Promise(resolve => {
    const bal = balanceOf(o);
    const dep = o.status === 'quote' ? depositDue(o) : 0;
    let done = false;
    const m = modal({
      title: `Request payment · #${o.id}`,
      body: `<label class="field">Amount to request<input id="rq-amt" type="number" min="1" step="1" value="${dep || bal}"></label>
        <div class="row small" style="margin-top:8px">${dep && dep < bal ? `<button class="btn sm" data-amt="${dep}">Deposit ${money(dep)}</button>` : ''}<button class="btn sm" data-amt="${bal}">Full balance ${money(bal)}</button></div>
        ${S.settings.upi_id ? '' : '<p class="small warn-text">No UPI ID set yet — the link will show the amount but no UPI button. Add it in Settings → Payments.</p>'}`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="rq-go">Create link</button>`,
      onClose: () => { if (!done) resolve(null); },
    });
    m.el.addEventListener('click', e => { const b = e.target.closest('[data-amt]'); if (b) $('#rq-amt', m.el).value = b.dataset.amt; });
    $('#rq-go', m.el).onclick = async () => {
      try {
        const pr = await api(`/orders/${o.id}/payment-requests`, { method: 'POST', body: { amount: Number($('#rq-amt', m.el).value), taken_by: staff() } });
        done = true; m.close(); showRequest(o, pr); resolve(pr);
        if (pr.whatsapp) toast('Payment link sent to the customer on WhatsApp');
      } catch (er) { fail(er); }
    };
  });
}

function showRequest(o, pr) {
  const digits = String(o.customer_phone || '').replace(/\D/g, '');
  const wa = digits.length === 10 ? `91${digits}` : digits;
  const first = String(o.customer_name || '').split(' ')[0];
  const text = `Hi ${first}, please pay ${money(pr.amount)} for your ${S.settings.bakery_name} order #${o.id}${o.pickup_date ? ` (${fmtDate(o.pickup_date)})` : ''}: ${pr.url}${S.settings.upi_id ? `\nUPI ID: ${S.settings.upi_id}` : ''}`;
  const localOnly = !S.settings.public_url && /\/\/(localhost|127\.|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(pr.url);
  const m = modal({
    title: `Payment link · ${money(pr.amount)}`,
    body: `${pr.upi ? `<img class="qr-img" src="/pay/${esc(pr.token)}/qr.svg" alt="UPI QR code">` : ''}
      <label class="field">Link<input id="sr-url" readonly value="${esc(pr.url)}"></label>
      ${localOnly ? '<p class="small warn-text">This link only opens on your shop network. To send it to customers, put the app online and set its public address in Settings → Payments.</p>' : ''}
      <p class="small muted">Customers can scan the QR at the counter too. When the money arrives, open the order and press “Mark paid”.</p>`,
    foot: `<button class="btn" id="sr-copy">📋 Copy message</button>
      ${wa ? `<a class="btn" target="_blank" rel="noopener" href="https://wa.me/${esc(wa)}?text=${encodeURIComponent(text)}">💬 WhatsApp</a>` : ''}
      <a class="btn" target="_blank" rel="noopener" href="${esc(pr.url)}">Open page</a>
      <button class="btn primary" data-close>Done</button>`,
  });
  $('#sr-copy', m.el).onclick = async () => {
    try { await navigator.clipboard.writeText(text); toast('Message copied'); }
    catch { $('#sr-url', m.el).select(); toast('Select and copy the link', true); }
  };
}

// ---------- Staff sign-in, lock screen & time clock ----------
const ROLE_LABEL = { biller: 'Biller', cashier: 'Cashier', supervisor: 'Supervisor', kitchen: 'Icing team', live_kitchen: 'Live kitchen', dispatcher: 'Dispatcher', wholesale: 'Wholesale', admin: 'Admin', finance: 'Finance manager',
  production_manager: 'Production manager', purchase_manager: 'Purchase manager', manager: 'Manager (shop and back office)' };
const can = perm => !!S.user && (Array.isArray(perm) ? perm.some(can) : perm === 'any' || S.user.perms.includes(perm));
// R60: tables, bundles and the time clock can be switched off per bakery.
const featureOn = name => S.settings[`feature_${name}`] !== '0';
// R126: the modules this bakery has. moduleShown also covers one that left the plan but has records to look at.
const moduleRow = key => S.settings.modules?.list.find(m => m.key === key);
const moduleOn = key => moduleRow(key)?.on !== false;
const moduleShown = keys => [].concat(keys).some(k => { const m = moduleRow(k); return !m || m.on || m.old; });
const roleOffered = role => { const need = S.settings.role_modules?.[role]; return !need || need.some(moduleOn); };
// Someone who only takes money: their screens are about payments and nothing else.
const cashierOnly = () => has('bill.collect') && !has('bill.sale') && !has('bill.orders') && !has('bill.tables') && !can('approve') && !can('oversee');
// A right from Staff → Rights (e.g. 'bill.reprint').
const has = right => !!S.user?.rights?.includes(right);
// A discount code's value: a % off or a flat amount off.
const codeOff = c => (c.kind === 'bogo' ? `buy ${c.buy_qty} get ${c.get_qty} free` : c.kind === 'flat' ? `${money(c.amount)} off` : `${c.pct}% off`);
const codeAmount = (c, sub) => (!c ? 0 : c.kind === 'flat' ? Math.min(sub, Number(c.amount) || 0) : round2(sub * (Number(c.pct) || 0) / 100));
const orderCode = o => (o.discount_flat != null ? { kind: 'flat', amount: o.discount_flat } : { kind: 'pct', pct: o.discount_pct });
const CLOCK_LABEL = { out: 'Clocked out', in: 'On shift', break: 'On break' };
const CLOCK_ACTIONS = { out: [['in', 'Clock in']], in: [['break_start', 'Start break'], ['out', 'Clock out']], break: [['break_end', 'End break'], ['out', 'Clock out']] };
const timeOf = s => (s ? new Date(s.replace(' ', 'T')).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '');

async function boot() {
  try { S.user = await api('/auth/me', { approve: false }); }
  catch (e) { if (e.status === 401) return showLock(); throw e; }
  await startSession();
}

async function startSession() {
  $('#lock').hidden = true;
  document.body.classList.remove('locked');
  await loadBase();
  await refreshDay();
  paintUserBox();
  paintNav();
  lastActivity = Date.now();
  route();
  askSecurity();
}
// R127: on the BakeWise cloud one-time codes come straight after the operator's own password.
function askSecurity() {
  if (!DASH || !S.user) return;
  if (S.user.must_change_password) forcePasswordChange();
  else if (S.user.codes_needed) { toast('Turn on one-time codes to use the BakeWise cloud'); accountSecurity(); }
}

// A password someone else set is temporary: nothing else can be used until the owner picks their own.
function forcePasswordChange() {
  const m = modal({ title: 'Choose your own password',
    body: `<p class="small muted">You signed in with a temporary password. Pick your own before you carry on; it signs you out everywhere else.</p>
      <div class="form">
        <label class="field full">Temporary password<input id="fp-cur" type="password" autocomplete="current-password"></label>
        <label class="field">New password (8+ characters)<input id="fp-new" type="password" autocomplete="new-password"></label>
        <label class="field">Repeat new password<input id="fp-new2" type="password" autocomplete="new-password"></label></div>`,
    foot: '<button class="btn primary" id="fp-go">Save password</button>',
    onClose: () => { if (S.user?.must_change_password) setTimeout(forcePasswordChange, 0); } });
  $('.x', m.el).hidden = true;
  $('#fp-cur', m.el).focus();
  $('#fp-go', m.el).onclick = async () => {
    if ($('#fp-new', m.el).value !== $('#fp-new2', m.el).value) return toast("The new passwords don't match", true);
    try {
      await api('/auth/account/password', { method: 'POST', approve: false, body: { current: $('#fp-cur', m.el).value, password: $('#fp-new', m.el).value } });
      S.user = await api('/auth/me'); m.close(); toast('Password saved'); askSecurity();
    } catch (e) { fail(e); }
  };
}

let lockInfo = {};
async function showLock(message = '') {
  S.user = null;
  $$('.modal-bg').forEach(m => m.remove());
  $('#view').innerHTML = '';
  $('#user-box').innerHTML = '';
  document.body.classList.add('locked');
  lockInfo = await api('/auth/info', { approve: false }).catch(() => ({}));
  const el = $('#lock');
  el.hidden = false;
  if (lockInfo.needs_setup) return firstRun(el);
  if (DASH) return dashLogin(el, message);
  if (lockInfo.device_trusted === false) return deviceSetup(el);
  el.innerHTML = `<div class="lock-card">
    ${brandHead()}
    <div class="lock-msg" id="lk-msg">${esc(message || 'Enter your PIN')}</div>
    <div class="pin-dots" id="lk-dots"></div>
    <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-k="${n}">${n}</button>`).join('')}
      <button data-k="back" aria-label="Delete">⌫</button><button data-k="0">0</button><button data-k="clear" aria-label="Clear">C</button></div>
    <div class="lock-actions"><button class="btn primary big" id="lk-signin">Sign in</button>${lockInfo.time_clock !== false ? '<button class="btn big" id="lk-clock">⏱ Clock in / out</button>' : ''}</div>
    <div id="lk-clockpanel"></div>
    ${lockInfo.default_admin_pin ? '<p class="lock-warn">⚠ The default PIN 1234 still opens an admin account. Sign in and change it under 🔑.</p>' : ''}
  </div>`;
  let pin = '';
  const msg = (t, bad = false) => { const m = $('#lk-msg'); m.textContent = t; m.classList.toggle('bad', bad); if (bad) { m.classList.remove('shake'); void m.offsetWidth; m.classList.add('shake'); } };
  const dots = () => { $('#lk-dots').innerHTML = Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<span class="${i < pin.length ? 'on' : ''}"></span>`).join(''); };
  const press = k => {
    if (k === 'back') pin = pin.slice(0, -1);
    else if (k === 'clear') pin = '';
    else if (/^\d$/.test(k) && pin.length < 8) pin += k;
    dots();
  };
  const signIn = async () => {
    if (pin.length < 4) return msg('Enter your 4–8 digit PIN', true);
    try {
      const r = await api('/auth/pin', { method: 'POST', body: { pin }, approve: false });
      S.user = r.user;
      pin = '';
      await startSession();
      toast(`Hello, ${S.user.name}${S.user.clock.state === 'out' ? ' — remember to clock in' : ''}`);
    } catch (e) {
      pin = ''; dots();
      msg(e.data?.code === 'CLOCK_ONLY' ? (lockInfo.time_clock !== false ? `${e.message} — use ⏱ Clock in / out` : 'This person has no role yet. Ask the owner to give them one.') : e.message, true);
    }
  };
  const clockPanel = async (action) => {
    if (pin.length < 4) return msg('Enter your PIN first, then tap Clock', true);
    try {
      const r = await api('/auth/clock', { method: 'POST', body: { pin, action }, approve: false });
      const panel = $('#lk-clockpanel');
      if (action) {
        pin = ''; dots(); panel.innerHTML = '';
        msg(`✓ ${r.message}`);
        setTimeout(() => { if ($('#lk-msg')?.textContent.startsWith('✓')) msg('Enter your PIN'); }, 6000);
        return;
      }
      panel.innerHTML = `<div class="clock-panel"><div><strong>${esc(r.name)}</strong> · ${CLOCK_LABEL[r.clock.state]}${r.clock.since ? ` since ${timeOf(r.clock.since)}` : ''}</div>
        <div class="lock-actions">${CLOCK_ACTIONS[r.clock.state].map(([a, l]) => `<button class="btn big ${a === 'in' || a === 'out' ? 'primary' : ''}" data-clock="${a}">${l}</button>`).join('')}</div></div>`;
    } catch (e) { pin = ''; dots(); $('#lk-clockpanel').innerHTML = ''; msg(e.message, true); }
  };
  el.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.k) return press(b.dataset.k);
    if (b.id === 'lk-signin') return signIn();
    if (b.id === 'lk-clock') return clockPanel();
    if (b.dataset.clock) return clockPanel(b.dataset.clock);
  };
  lockKeys = e => {
    if ($('#lock').hidden) return;
    if (/^\d$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('back');
    else if (e.key === 'Escape') press('clear');
    else if (e.key === 'Enter') signIn();
  };
  dots();
}
let lockKeys = () => {};
// Sign-in screens show the BakeWise POS logo; the bakery's own name sits underneath.
const brandHead = sub => `<img class="lock-logo" src="/brand/bakewise-mark.svg" alt="" width="132" height="132">
    <div class="lock-brand">Bake<b>Wise</b> <span class="pos-tag">POS</span></div>
    <div class="lock-shop">${[lockInfo.bakery_name, sub].filter(Boolean).map(esc).join(' · ')}</div>`;
document.addEventListener('keydown', e => lockKeys(e));

// R122: a new installation has no staff yet. The owner sets up on the server computer and chooses their own PIN and password.
function firstRun(el) {
  lockKeys = () => {};
  if (!lockInfo.setup_here) {
    el.innerHTML = `<div class="lock-card">${brandHead()}
      <div class="lock-msg">This installation isn't set up yet</div>
      <p class="small muted">The owner sets it up on the server computer, at <strong>http://localhost</strong> with the same port. On a server with no screen, run <code>npm run first-owner</code> there.</p></div>`;
    return;
  }
  el.innerHTML = `<div class="lock-card">
    ${brandHead()}
    <div class="lock-msg" id="fr-msg">Set up your bakery</div>
    <form class="form" id="fr-form">
      <label class="field full">Bakery name<input id="fr-bakery" maxlength="80" required></label>
      <label class="field full">Your name (owner)<input id="fr-name" maxlength="60" autocomplete="name" required></label>
      <label class="field full">Email or mobile number, for the dashboard<input id="fr-login" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
      <label class="field full">Dashboard password (8+ characters)<input id="fr-pass" type="password" autocomplete="new-password" minlength="8" required></label>
      <label class="field full">Repeat the password<input id="fr-pass2" type="password" autocomplete="new-password" required></label>
      <label class="field full">Your PIN, 4 to 8 digits<input id="fr-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8" required></label>
      <label class="field full">Repeat the PIN<input id="fr-pin2" type="password" inputmode="numeric" autocomplete="off" maxlength="8" required></label>
      <details class="full"><summary>Address and tax details (optional)</summary>
        <p class="small muted">You can leave these blank and add them later under Settings.</p>
        <div class="form">
        <label class="field full">Address<input id="fr-address" maxlength="200" autocomplete="street-address"></label>
        <label class="field full">Bakery phone<input id="fr-phone" type="tel" maxlength="20"></label>
        <label class="field full">GSTIN<input id="fr-gstin" autocapitalize="characters" spellcheck="false"></label>
        <label class="field full">FSSAI licence number<input id="fr-fssai" inputmode="numeric"></label>
        <label class="field full">Default GST rate<select id="fr-rate"><option value="">Choose later (starts at 5%)</option>${[0, 5, 12, 18, 28, 40].map(r => `<option value="${r}">${r}%</option>`).join('')}</select></label>
        <label class="check full"><input type="checkbox" id="fr-incl"> Prices include GST</label>
        </div></details>
      <div class="lock-actions full"><button class="btn primary big" type="submit">Set up</button></div>
    </form>
    <p class="small muted">The owner sets things up and checks the work. After signing in to the dashboard, add your staff under Staff and your menu under Products.</p>
  </div>`;
  const msg = t => { const m = $('#fr-msg'); m.textContent = t; m.classList.add('bad'); m.scrollIntoView({ block: 'center' }); };
  $('#fr-form').onsubmit = async e => {
    e.preventDefault();
    if ($('#fr-pass').value !== $('#fr-pass2').value) return msg("The passwords don't match");
    if ($('#fr-pin').value !== $('#fr-pin2').value) return msg("The PINs don't match");
    try {
      await api('/auth/first-owner', { method: 'POST', approve: false, body: { bakery_name: $('#fr-bakery').value, name: $('#fr-name').value,
        login: $('#fr-login').value, password: $('#fr-pass').value, pin: $('#fr-pin').value,
        address: $('#fr-address').value, phone: $('#fr-phone').value, gstin: $('#fr-gstin').value, fssai: $('#fr-fssai').value,
        tax_rate: $('#fr-rate').value, prices_include_tax: $('#fr-incl').checked } });
      await showLock('Set up. Sign in to begin.');
    } catch (err) { msg(err.message); }
  };
  $('#fr-bakery').focus();
}

// Away from the shop's own network, staff screens only open on devices set up with a one-time code.
function deviceSetup(el) {
  lockKeys = () => {};
  el.innerHTML = `<div class="lock-card">
    ${brandHead()}
    <div class="lock-msg" id="ds-msg">Set up this device for staff</div>
    <p class="small muted">This browser isn't a staff device yet. Ask an admin for a setup code (Staff → Devices), then enter it here. Customers: use the <a href="/shop">online shop</a>.</p>
    <div class="form">
      <label class="field full">Setup code<input id="ds-code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX" maxlength="20"></label>
      <label class="field full">Name this device<input id="ds-name" maxlength="60" placeholder="e.g. Meera's phone, Office laptop"></label></div>
    <div class="lock-actions"><button class="btn primary big" id="ds-go">Set up this device</button></div>
  </div>`;
  const go = async () => {
    const m = $('#ds-msg');
    try {
      await api('/auth/enroll', { method: 'POST', body: { code: $('#ds-code').value, name: $('#ds-name').value }, approve: false });
      showLock('Device set up — enter your PIN');
    } catch (e) { m.textContent = e.message; m.classList.add('bad'); }
  };
  $('#ds-go').onclick = go;
  $('#ds-code').onkeydown = e => { if (e.key === 'Enter') go(); };
  $('#ds-code').focus();
}

async function lockTill(message) {
  await api(DASH ? '/auth/dash/logout' : '/auth/logout', { method: 'POST', approve: false }).catch(() => {});
  showLock(message);
}

// Dashboard sign-in: email or mobile number and password, then the one-time code if it is switched on.
function dashLogin(el, message = '') {
  lockKeys = () => {};
  el.innerHTML = `<div class="lock-card">
    ${brandHead('Dashboard')}
    <div class="lock-msg" id="dl-msg">${esc(message || 'Sign in')}</div>
    <form class="form" id="dl-form">
      <label class="field full">Email or mobile number<input id="dl-login" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
      <label class="field full">Password<input id="dl-pass" type="password" autocomplete="current-password" required></label>
      <label class="field full" id="dl-codewrap" hidden>6-digit code from your authenticator app<input id="dl-code" inputmode="numeric" autocomplete="one-time-code" maxlength="32"></label>
      <div class="lock-actions full"><button class="btn primary big" type="submit">Sign in</button></div>
    </form>
    <p class="small muted">No password yet, or forgotten it? An admin sets it under Staff → Edit. Counter staff use the <a href="/">POS</a>.</p>
  </div>`;
  const msg = (t, bad = false) => { const m = $('#dl-msg'); m.textContent = t; m.classList.toggle('bad', bad); };
  $('#dl-form').onsubmit = async e => {
    e.preventDefault();
    try {
      const r = await api('/auth/dash/login', { method: 'POST', approve: false,
        body: { login: $('#dl-login').value, password: $('#dl-pass').value, code: $('#dl-code').value } });
      S.user = r.user;
      await startSession();
      toast(`Hello, ${S.user.name}`);
    } catch (er) {
      if (er.data?.code === 'OTP') { $('#dl-codewrap').hidden = false; $('#dl-code').value = ''; $('#dl-code').focus(); }
      msg(er.message, true);
    }
  };
  $('#dl-login').focus();
}

// Lock automatically after a few idle minutes (Settings → auto-lock).
let lastActivity = Date.now();
['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, () => { lastActivity = Date.now(); }, { passive: true }));
setInterval(() => {
  const mins = Number(S.settings.auto_lock_minutes) || 0;
  if (!DASH && S.user && mins > 0 && Date.now() - lastActivity > mins * 60_000) lockTill('Locked after inactivity');
}, 15_000);

function paintUserBox() {
  const u = S.user;
  if (DASH) {
    $('#user-box').innerHTML = `<div class="user-chip">
      <div class="user-name"><strong>${esc(u.name)}</strong><span class="small muted">${esc(u.roles.map(r => ROLE_LABEL[r]).join(' · '))}</span></div>
      <div class="user-actions">
        <button class="btn sm" id="ub-sec" title="Password and one-time codes">🔐 <span>Security</span></button>
        <button class="btn sm" id="ub-out" title="Sign out of the dashboard">↩ <span>Sign out</span></button>
      </div></div>`;
    $('#ub-out').onclick = () => lockTill('Signed out');
    $('#ub-sec').onclick = accountSecurity;
    paintOutletChip();
    return;
  }
  $('#user-box').innerHTML = `<div class="user-chip">
    <div class="user-name"><strong>${esc(u.name)}</strong><span class="small muted">${esc(u.roles.map(r => ROLE_LABEL[r]).join(' · '))}</span></div>
    <div class="user-actions">
      ${featureOn('timeclock') ? `<button class="btn sm" id="ub-clock" title="Time clock">⏱ <span>${CLOCK_LABEL[u.clock.state]}</span></button>` : ''}
      <button class="btn sm" id="ub-pin" title="Change my PIN">🔑</button>
      <button class="btn sm" id="ub-lock" title="Lock the till">🔒 <span>Lock</span></button>
    </div></div>`;
  $('#ub-lock').onclick = () => lockTill();
  paintOutletChip();
  $('#ub-pin').onclick = changeMyPin;
  if (featureOn('timeclock')) $('#ub-clock').onclick = myClock;
}
function paintOutletChip() {
  if (!S.multi) return;
  $('.user-name', $('#user-box')).insertAdjacentHTML('beforeend', `<button class="btn sm outlet-chip" id="ub-outlet" title="${S.canSwitchOutlet ? 'Work at another outlet' : 'Your outlet'}">📍 ${esc(outletName(S.outletId))}</button>`);
  $('#ub-outlet').onclick = switchOutlet;
}

// Your dashboard password and one-time codes (an authenticator app on your phone).
function accountSecurity() {
  const u = S.user;
  const m = modal({ title: 'Sign-in & security', wide: true,
    body: `<h3>Password</h3>
      <p class="small muted">You sign in to the dashboard as <strong>${esc(u.login || '—')}</strong>. Changing the password signs you out everywhere else.</p>
      <div class="form">
        ${u.has_password ? '<label class="field full">Current password<input id="as-cur" type="password" autocomplete="current-password"></label>' : ''}
        <label class="field">New password (8+ characters)<input id="as-new" type="password" autocomplete="new-password"></label>
        <label class="field">Repeat new password<input id="as-new2" type="password" autocomplete="new-password"></label></div>
      <div class="row" style="margin-top:8px"><button class="btn" id="as-pw">Change password</button></div>
      <h3 style="margin-top:20px">One-time codes ${u.totp_on ? '<span class="badge paid">On</span>' : '<span class="badge">Off</span>'}</h3>
      <p class="small muted">With codes on, signing in also needs the 6-digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Authy…). Recommended for owners.</p>
      <div id="as-2fa">${u.totp_on && S.settings.cloud_server ? '<p class="small muted">Codes stay on for everyone on the BakeWise cloud.</p>' : u.totp_on
        ? '<div class="row"><input id="as-offpw" type="password" placeholder="Your password" autocomplete="current-password"><button class="btn danger" id="as-off">Turn off</button></div>'
        : '<button class="btn primary" id="as-on">Turn on</button>'}</div>`,
    foot: '<button class="btn" data-close>Close</button>' });
  const refresh = async () => { S.user = await api('/auth/me'); };
  m.el.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.id === 'as-pw') {
        if ($('#as-new', m.el).value !== $('#as-new2', m.el).value) return toast("The new passwords don't match", true);
        await api('/auth/account/password', { method: 'POST', approve: false, body: { current: $('#as-cur', m.el)?.value, password: $('#as-new', m.el).value } });
        await refresh(); m.close(); toast('Password changed');
      } else if (b.id === 'as-on') {
        const r = await api('/auth/account/2fa/setup', { method: 'POST', approve: false });
        $('#as-2fa', m.el).innerHTML = `<div class="totp-setup"><div class="totp-qr">${r.qr}</div><div>
          <ol class="small"><li>In your authenticator app, add an account and scan this code.</li>
            <li>Can't scan? Type this key instead: <code>${esc(r.secret.match(/.{1,4}/g).join(' '))}</code></li>
            <li>Enter the 6-digit code the app shows:</li></ol>
          <div class="row"><input id="as-code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="123456"><button class="btn primary" id="as-confirm">Confirm</button></div></div></div>`;
        $('#as-code', m.el).focus();
      } else if (b.id === 'as-confirm') {
        await api('/auth/account/2fa/enable', { method: 'POST', approve: false, body: { code: $('#as-code', m.el).value } });
        await refresh(); m.close(); toast('One-time codes are on'); if (S.settings.cloud_server) route();
      } else if (b.id === 'as-off') {
        await api('/auth/account/2fa/disable', { method: 'POST', approve: false, body: { password: $('#as-offpw', m.el).value } });
        await refresh(); m.close(); toast('One-time codes are off');
      }
    } catch (er) { fail(er); }
  });
}

async function myClock() {
  const st = await api('/time/me');
  const m = modal({
    title: `Time clock · ${S.user.name}`,
    body: `<p class="c" style="font-size:1.2rem">${CLOCK_LABEL[st.state]}${st.since ? ` since <strong>${timeOf(st.since)}</strong>` : ''}</p>
      ${st.clock_in && st.state !== 'out' ? `<p class="c muted small">Shift started ${timeOf(st.clock_in)}</p>` : ''}`,
    foot: `<button class="btn" data-close>Close</button>${CLOCK_ACTIONS[st.state].map(([a, l]) => `<button class="btn ${a === 'in' || a === 'out' ? 'primary' : ''}" data-clock="${a}">${l}</button>`).join('')}`,
  });
  m.el.addEventListener('click', async e => {
    const b = e.target.closest('[data-clock]');
    if (!b) return;
    try {
      const r = await api('/time/me', { method: 'POST', body: { action: b.dataset.clock } });
      S.user.clock = r.clock; paintUserBox(); m.close(); toast(r.message);
    } catch (er) { fail(er); }
  });
}

function changeMyPin() {
  const m = modal({
    title: 'Change my PIN',
    body: `<div class="form">
      <label class="field full">Current PIN<input id="cp-cur" type="password" inputmode="numeric" maxlength="8" autocomplete="off"></label>
      <label class="field">New PIN (4–8 digits)<input id="cp-new" type="password" inputmode="numeric" maxlength="8" autocomplete="off"></label>
      <label class="field">Repeat new PIN<input id="cp-new2" type="password" inputmode="numeric" maxlength="8" autocomplete="off"></label></div>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="cp-save">Change PIN</button>`,
  });
  $('#cp-save', m.el).onclick = async () => {
    if ($('#cp-new', m.el).value !== $('#cp-new2', m.el).value) return toast("The new PINs don't match", true);
    try {
      await api('/auth/my-pin', { method: 'POST', body: { current: $('#cp-cur', m.el).value, pin: $('#cp-new', m.el).value }, approve: false });
      m.close(); toast('PIN changed');
    } catch (e) { fail(e); }
  };
}

// ---------- Data loading ----------
async function loadBase() {
  let o;
  // Kitchen staff, the live kitchen and dispatchers don't get the menu, prices or departments.
  const sells = !S.user || can(['sell', 'wholesale', 'back_view']);
  [S.settings, S.products, S.cake, S.departments, o] = await Promise.all([api('/settings'), sells ? api('/products') : [],
    sells ? api('/cake-config') : { templates: [], selections: [] }, sells ? api('/departments') : [], api('/outlets')]);
  S.outlets = o.outlets; S.outletId = o.current; S.canSwitchOutlet = o.can_switch;
  S.multi = S.outlets.filter(x => x.active).length > 1;
  if (S.user) paintNav();
  $('#brand-name').textContent = S.settings.bakery_name || '';
  document.title = `BakeWise ${DASH ? 'Dashboard' : 'POS'}${S.settings.bakery_name ? ` · ${S.settings.bakery_name}` : ''}`;
}

const windows = () => lines(S.settings.pickup_windows);
const spots = () => lines(S.settings.storage_spots);
const deliveryCharges = () => lines(S.settings.delivery_charges).map(l => {
  const [label, amt] = l.split('|');
  return { label: label.trim(), amount: Number(amt) || 0 };
});
const loyalty = () => ({
  enabled: S.settings.loyalty_enabled === '1',
  perPoint: Number(S.settings.loyalty_spend_per_point) || 0,
  rewardPoints: Number(S.settings.loyalty_reward_points) || 0,
  rewardValue: Number(S.settings.loyalty_reward_value) || 0,
});

// ---------- Navigation: what each app shows ----------
// app: which app the screen belongs to ('both' = either). at: POS screens for a shop or a kitchen only.
const NAV = [
  { view: 'company', icon: '📈', label: 'Company', perm: 'admin', app: 'dash', hub: true },
  { view: 'home', icon: '📊', label: 'Home', perm: 'oversee', app: 'dash' },
  { view: 'financeworkspace', icon: '₹', label: 'Finance workspace', perm: ['oversee', 'purchase'], app: 'dash', href: '/finance', module: 'finance' },
  { view: 'today', icon: '🏠', label: 'Today', perm: 'sell', app: 'pos', at: 'shop' },
  { view: 'pos', icon: '🛒', label: 'New Sale / Order', perm: 'sell', app: 'pos', at: 'shop', billing: true },
  { view: 'cakeorder', icon: '🎂', label: 'Cake order', perm: 'sell', app: 'pos', at: 'shop', billing: true, module: 'cakes' },
  { view: 'cakekitchen', icon: '🧁', label: 'Cake kitchen', perm: 'kitchen', app: 'pos', module: 'cakes' },
  { view: 'kots', icon: '🍳', label: 'KOTs', perm: ['sell', 'kot'], app: 'pos', notCashier: true },
  { view: 'kotreports', icon: '⏱', label: 'KOT reports', perm: 'kot', app: 'pos' },
  { view: 'dispatch', icon: '🛵', label: 'Dispatch', perm: 'dispatch', app: 'pos' },
  { view: 'orders', icon: '📋', label: 'Orders', perm: ['sell', 'oversee'], app: 'both', notCashier: true },
  { view: 'stock', icon: '📦', label: 'Stock', perm: 'approve', app: 'pos' },
  { view: 'indents', icon: '🚛', label: 'Indents', perm: 'approve', app: 'pos', multi: true, module: 'central_kitchen' },
  { view: 'customers', icon: '👥', label: 'Customers', perm: ['sell', 'oversee'], app: 'both', at: 'shop', notCashier: true },
  { view: 'giftcards', icon: '🎁', label: 'Gift cards', perm: 'sell', app: 'both', at: 'shop', notCashier: true },
  { view: 'expenses', icon: '🧾', label: 'Expenses', perm: 'sell', app: 'both' },
  { view: 'cashreports', icon: '📈', label: 'Reports', perm: 'sell', app: 'pos', right: 'rep.cash' },
  { view: 'kitchenreports', icon: '🧁', label: 'Kitchen reports', perm: ['kitchen', 'approve'], app: 'pos', right: 'rep.kitchen', module: 'cakes' },
  { view: 'duebills', icon: '🧾', label: 'Due bills', perm: 'finance', app: 'dash' },
  { view: 'wholesale', icon: '🚚', label: 'Wholesale', perm: 'wholesale', app: 'dash', module: 'wholesale' },
  { view: 'products', icon: '🥐', label: 'Products', perm: 'manage', app: 'dash' },
  { view: 'cakemenu', icon: '🎂', label: 'Cake menu', perm: 'manage', app: 'dash', module: 'cakes' },
  { view: 'inventory', icon: '🧺', label: 'Stores & purchasing', perm: 'back_view', app: 'dash', module: 'stores' },
  { view: 'production', icon: '👩‍🍳', label: 'Bake list', perm: ['production', 'oversee'], app: 'dash', module: 'production' },
  { view: 'finished', icon: '🏭', label: 'Finished goods', perm: ['production', 'oversee'], app: 'dash', module: ['production', 'central_kitchen'] },
  { view: 'outlets', icon: '🏬', label: 'Outlets', perm: 'manage', app: 'dash', multiOrAdmin: true },
  { view: 'sites', icon: '🌐', label: 'Sites & cloud copy', perm: 'oversee', app: 'dash' },
  { view: 'reports', icon: '📈', label: 'Reports', perm: 'back_view', app: 'dash' },
  { view: 'eod', icon: '🌙', label: 'Days', perm: ['approve', 'oversee'], app: 'both', menu: 'dash', href: '#/eod/history' },
  { view: 'staff', icon: '🧑‍🍳', label: 'Staff', perm: 'manage', app: 'dash' },
  { view: 'rush', icon: '⚡', label: 'Rush-hour cashiers', perm: 'finance', app: 'dash' },
  { view: 'settings', icon: '⚙️', label: 'Business settings', perm: 'admin', app: 'dash' },
  { view: 'sod', perm: 'sell', app: 'pos', menu: 'none' },
];
const atKitchen = () => S.outlets?.find(o => o.id === S.outletId)?.kind === 'kitchen';
// R127: the BakeWise cloud's operator has the Company, Sites and Staff screens only.
const onCloud = n => (S.settings.hub_server ? n.hub || n.view === 'sites' || n.view === 'staff' : !n.hub);
const viewAllowed = name => { const n = NAV.find(x => x.view === name); return !n ? !S.settings.hub_server : onCloud(n) && ((n.app === 'both' || n.app === APP) && (!n.module || moduleShown(n.module)) && can(n.perm) && (!n.right || has(n.right)) && !(n.notCashier && cashierOnly())); };
function navItems() {
  return NAV.filter(n => (n.menu || n.app) === APP || (n.menu || n.app) === 'both')
    .filter(n => onCloud(n) && can(n.perm) && (!n.module || moduleShown(n.module)) && (DASH || !n.at || (n.at === 'kitchen') === atKitchen())
      && (!n.multi || S.multi) && (!n.multiOrAdmin || S.multi || can('admin'))
      && (!n.billing || has('bill.sale') || has('bill.tables') || has('bill.orders')) && (!n.right || has(n.right)) && !(n.notCashier && cashierOnly()));
}
// Menu headings for each app; a screen not listed here stays at the top level (Home, Today, New Sale).
const POS_NAV_GROUPS = [
  { id: 'orders', icon: '📋', label: 'Orders', views: ['cakeorder', 'orders', 'customers', 'giftcards'] },
  { id: 'kitchen', icon: '👩‍🍳', label: 'Kitchen', views: ['cakekitchen', 'kots', 'dispatch'] },
  { id: 'stock', icon: '📦', label: 'Stock & expenses', views: ['stock', 'indents', 'expenses'] },
  { id: 'cashrep', icon: '📈', label: 'Reports', views: ['cashreports', 'kitchenreports', 'kotreports'] },
];
const DASH_NAV_GROUPS = [
  { id: 'sales', icon: '🧾', label: 'Sales', views: ['orders', 'customers', 'giftcards', 'expenses', 'duebills', 'wholesale'] },
  { id: 'module', icon: '🏭', label: 'Production module', views: ['inventory', 'production', 'finished'] },
  { id: 'menu', icon: '🥐', label: 'Menu', views: ['products', 'cakemenu'] },
  { id: 'people', icon: '🏬', label: 'Outlets & staff', views: ['outlets', 'sites', 'staff', 'rush'] },
  { id: 'reports', icon: '📈', label: 'Reports', views: ['reports', 'eod'] },
  { id: 'settings', icon: '⚙️', label: 'Settings', views: ['settings'] },
];
function paintNav() {
  const other = DASH ? (can('sell') && !S.settings.hub_server ? '<a href="/" class="nav-switch">🛒 <span>Open the POS</span></a>' : '')
    : (S.user?.can_dashboard ? '<a href="/dashboard" class="nav-switch">📊 <span>Dashboard</span></a>' : '');
  const items = navItems(), link = n => `<a href="${n.href || `#/${n.view}`}" data-view="${n.view}">${n.icon} <span>${esc(n.label)}</span></a>`;
  const NAV_GROUPS = DASH ? DASH_NAV_GROUPS : POS_NAV_GROUPS;
  const grouped = new Set(NAV_GROUPS.flatMap(g => g.views));
  // A heading with a single screen would only add a click, so that screen is shown on its own.
  $('#nav').innerHTML = items.filter(n => !grouped.has(n.view)).map(link).join('') + NAV_GROUPS.map(g => {
    const own = g.views.map(v => items.find(n => n.view === v)).filter(Boolean);
    if (own.length < 2) return own.map(link).join('');
    return `<div class="nav-group" data-group="${g.id}"><button type="button" class="nav-head" aria-expanded="false">${g.icon} <span>${esc(g.label)}</span></button><div class="nav-sub">${own.map(link).join('')}</div></div>`;
  }).join('') + other;
  $$('#nav .nav-head').forEach(b => b.onclick = () => openNavGroup(b.closest('.nav-group'), b.getAttribute('aria-expanded') !== 'true'));
  syncNav();
}
// One heading open at a time, so the menu fits the screen.
function openNavGroup(group, open) {
  $$('#nav .nav-group').forEach(g => { const on = open && g === group; g.classList.toggle('open', on); g.querySelector('.nav-head').setAttribute('aria-expanded', on); });
}
function syncNav() {
  $$('#nav a').forEach(a => a.classList.toggle('active', a.dataset.view === currentView));
  const active = $('#nav .nav-group a.active');
  if (active) openNavGroup(active.closest('.nav-group'), true);
  $$('#nav .nav-group').forEach(g => g.classList.toggle('has-active', !!g.querySelector('a.active')));
}

// ---------- Router ----------
const views = {};
let currentView = '';
async function route() {
  if (!S.user) return;
  const first = navItems()[0]?.view;
  let [name, ...params] = (location.hash.replace('#/', '') || first || 'today').split('?')[0].split('/');
  if (!views[name] || !viewAllowed(name)) { name = first; params = []; }
  if (!name) {
    $('#view').innerHTML = `<div class="empty card">${DASH ? 'There is nothing for you in the dashboard.' : 'Your work is in the dashboard.'}
      <p><a class="btn primary" href="${DASH ? '/' : '/dashboard'}">${DASH ? 'Open the POS' : 'Open the dashboard'}</a></p></div>`;
    return;
  }
  currentView = name;
  syncNav();
  const main = $('#view');
  // Each view installs its own handlers; drop the previous view's.
  main.onclick = main.oninput = main.onchange = null;
  main.innerHTML = '<div class="empty">Loading…</div>';
  refreshDay();
  try { await views[currentView](main, params); } catch (err) { main.innerHTML = `<div class="empty">⚠️ ${esc(err.message)}</div>`; }
  const mods = [].concat(NAV.find(n => n.view === name)?.module || []);
  if (currentView === name && mods.length && !mods.some(moduleOn)) main.insertAdjacentHTML('afterbegin', `<div class="card notice">${esc(moduleRow(mods[0])?.label || 'This')} is no longer in your BakeWise plan. You can look at old records and finish work already started.</div><div class="spacer"></div>`);
}
const rerender = () => route();
window.addEventListener('hashchange', route);

// ---------- Shared bits ----------
const badge = status => `<span class="badge ${status}">${STATUS_LABEL[status] || status}</span>`;
const balanceOf = o => round2(o.total - o.paid);
const payBadge = o => {
  const bal = balanceOf(o);
  if (o.status === 'cancelled') return '';
  if (bal <= 0.009) return '<span class="badge paid">Paid</span>';
  return `<span class="badge due">Due ${money(bal)}</span>`;
};

// "Chocolate" when every entry matches, else "Chocolate / Vanilla / Chocolate" (bottom first).
const sameOrList = picks => {
  const names = (picks || []).map(p => p?.name).filter(Boolean);
  return names.length && names.every(n => n === names[0]) ? names[0] : names.join(' / ');
};
const tierLabel = (i, n) => n === 1 ? 'Cake' : i === 0 ? 'Tier 1 (bottom)' : i === n - 1 ? `Tier ${i + 1} (top)` : `Tier ${i + 1}`;

const isCake = i => i.details?.kind === 'cake';
const isAddon = i => i.details?.kind === 'cake_addon';
// R78: the green, red or yellow dot for Veg, Non-veg or Eggless.
const foodDot = p => (p.food_type ? `<span class="ft-dot ft-${p.food_type.toLowerCase().replace(/[^a-z]/g, '')}" title="${esc(p.food_type)}"></span> ` : '');
// R78: a line with its add-ons, for documents that print only one name.
const itemLabel = i => (i.details?.kind === 'choice' && i.details.addons?.length ? `${i.name} + ${i.details.addons.map(x => x.name).join(', ')}` : i.name);
const bundleText = d => d.groups.flatMap(g => g.items.map(i => `${i.qty}× ${i.name}`)).join(', ');

// One-line summary for the cart and lists.
function cakeSummary(d) {
  if (d.kind === 'bundle') return [bundleText(d), d.notes].filter(Boolean).join(' · ');
  if (d.kind === 'choice') return d.addons?.length ? `+ ${d.addons.map(a => a.name).join(', ')}` : '';
  if (d.version === 3) return [d.flavours.map(f => f.name).join(' + '), d.cake_type, d.message && `“${d.message}”`, cakePhotos(d).length && `📷 ${cakePhotos(d).length}`,
    d.voice_notes?.length && `🎤 ${d.voice_notes.length}`].filter(Boolean).join(' · ');
  if (d.version !== 2) return [d.flavor, d.frosting, d.inscription && `“${d.inscription}”`].filter(Boolean).join(' · ');
  return [sameOrList(d.tiers.flatMap(t => t.layers)), sameOrList(d.tiers.map(t => t.frosting)),
    d.inscription && `“${d.inscription}”`, d.photos?.length && `📷 ${d.photos.length}`, d.voice_notes?.length && `🎤 ${d.voice_notes.length}`].filter(Boolean).join(' · ');
}

// "1:05" from seconds.
const fmtSecs = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
// Players for a cake's voice notes (order detail and production).
const voicePlayers = d => (d?.voice_notes?.length ? `<div class="voice-list">${d.voice_notes.map((v, i) => `<div class="voice-note"><span class="small">🎤 ${i + 1}${v.secs ? ` · ${fmtSecs(v.secs)}` : ''}</span>
  <audio controls preload="none" src="${esc(v.url)}"></audio></div>`).join('')}</div>` : '');

function cakeSpecLines(d, who = 'staff') {
  if (!d) return [];
  if (d.kind === 'bundle') return d.groups.map(g => [g.name, g.items.map(i => `${i.qty}× ${i.name}`).join(', ')]).concat(d.notes ? [['Notes', d.notes]] : []);
  if (d.kind === 'choice') return d.addons?.length ? [['Add-ons', d.addons.map(a => a.name).join(', ')]] : [];
  const out = [];
  if (d.version === 3) {
    d.flavours.forEach((f, i) => out.push([d.flavours.length > 1 ? `Flavour ${i + 1}` : 'Flavour', `${f.name} × ${fmtQty(f.qty)} ${f.uom}`]));
    out.push(['Cake type', d.cake_type]);
    if (d.message) out.push(['Message on cake', `“${d.message}”`]);
    if (d.guest_note && who !== 'kitchen') out.push(['Guest instructions', d.guest_note]);
    if (d.chef_note && who !== 'guest') out.push(['Chef instructions', d.chef_note]);
    const pics = cakePhotos(d).length;
    if (pics && who !== 'guest') out.push(['Design', `${pics} image${pics > 1 ? 's' : ''}${d.album?.length ? ` (${d.album.length} from the album)` : ''}`]);
    if (d.voice_notes?.length && who !== 'guest') out.push(['Voice instructions', `${d.voice_notes.length} recorded (play in the app)`]);
    return out;
  }
  if (d.version === 2) {
    d.tiers.forEach((t, i) => {
      const parts = [`${t.size} · ${t.layers.length} layers${t.servings ? ` · serves ${t.servings}` : ''}`,
        `Sponge ${sameOrList(t.layers)}`, t.fillings.length ? `Filling ${sameOrList(t.fillings)}` : '', `Frosting ${t.frosting?.name || '—'}`,
        t.decorations?.length ? `Deco ${t.decorations.map(x => x.name).join(', ')}` : ''];
      out.push([tierLabel(i, d.tiers.length), parts.filter(Boolean).join(' · ')]);
    });
    if (d.decorations?.length) out.push(['Decorations', d.decorations.map(x => x.name).join(', ')]);
    if (d.inscription) out.push(['Inscription', `“${d.inscription}”${d.inscription_color ? ` in ${d.inscription_color}` : ''}`]);
    if (d.notes) out.push(['Decorator notes', d.notes]);
    if (d.photos?.length) out.push(['Photos', `${d.photos.length} attached`]);
    if (d.voice_notes?.length) out.push(['Voice notes', `${d.voice_notes.length} recorded (play in the app)`]);
    return out;
  }
  if (d.size) out.push(['Size', `${d.size}${d.servings ? ` · serves ${d.servings}` : ''}`]);
  if (d.flavor) out.push(['Sponge', d.flavor]);
  if (d.filling) out.push(['Filling', d.filling]);
  if (d.frosting) out.push(['Frosting', d.frosting]);
  if (d.decorations?.length) out.push(['Decorations', d.decorations.join(', ')]);
  if (d.inscription) out.push(['Inscription', `“${d.inscription}”${d.inscription_color ? ` in ${d.inscription_color}` : ''}`]);
  if (d.notes) out.push(['Decorator notes', d.notes]);
  return out;
}

// ---------- Payment modal ----------
// Resolves to an array of {amount, method}, or null if dismissed.
function payModal({ title = 'Take payment', due, minimum = due, suggestions = [], platform = '', wallet = 0, only = null }) {
  return new Promise(resolve => {
    const pays = [];
    const methods = only || [...(platform ? [['online', `🛵 Paid on ${platform}`]] : []), ...METHODS, ...(wallet > 0.009 ? [['wallet', `👛 Wallet (${money(wallet)})`]] : []), ['gift', '🎁 Gift card']];
    let method = platform ? 'online' : 'cash', done = false;
    const m = modal({
      title,
      body: `
        <div class="pay-due"><span class="muted">Amount due</span><strong id="pm-due"></strong></div>
        <div class="pay-methods">${methods.map(([k, l]) => `<button class="opt ${k === method ? 'sel' : ''}" data-method="${k}">${l}</button>`).join('')}</div>
        <div class="spacer"></div>
        <div class="row">
          <label class="field grow">Amount<input id="pm-amt" type="number" min="0" step="0.01" inputmode="decimal"></label>
          <label class="field grow" id="pm-tender-wrap">Cash tendered<input id="pm-tender" type="number" min="0" step="1" inputmode="decimal" placeholder="optional"></label>
          <label class="field grow" id="pm-ref-wrap" style="display:none">Gift card code<input id="pm-ref" maxlength="20" style="text-transform:uppercase" placeholder="GC…"></label>
        </div>
        <div class="row small" id="pm-quick"></div>
        <div id="pm-change" class="change"></div>
        <div id="pm-list"></div>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn" id="pm-split">Split: add another</button><button class="btn primary big" id="pm-done">Done</button>`,
      onClose: () => { if (!done) resolve(null); },
    });
    const amt = $('#pm-amt', m.el), tender = $('#pm-tender', m.el);
    const remaining = () => round2(due - pays.reduce((s, p) => s + p.amount, 0));
    const paint = () => {
      const rem = remaining();
      $('#pm-due', m.el).textContent = money(rem);
      $('#pm-tender-wrap', m.el).style.display = method === 'cash' ? '' : 'none';
      $('#pm-ref-wrap', m.el).style.display = method === 'gift' ? '' : 'none';
      $$('[data-method]', m.el).forEach(b => b.classList.toggle('sel', b.dataset.method === method));
      $('#pm-quick', m.el).innerHTML = [['Full', rem], ...suggestions.filter(([, v]) => v <= rem + 0.001)]
        .map(([l, v]) => `<button class="btn sm" data-quick="${v}">${esc(l)} ${money(v)}</button>`).join('');
      $('#pm-list', m.el).innerHTML = pays.length ? `<table class="small"><tbody>${pays.map((p, i) =>
        `<tr><td>${esc(p.method.toUpperCase())}${p.ref ? ` ${esc(p.ref)}` : ''}</td><td class="num">${money(p.amount)}</td><td class="right"><button class="btn sm danger" data-del="${i}">✕</button></td></tr>`).join('')}</tbody></table>` : '';
      const t = Number(tender.value), a = Number(amt.value);
      $('#pm-change', m.el).textContent = method === 'cash' && t > 0 && a > 0 && t >= a ? `Change to give: ${money(t - a)}` : '';
    };
    const addCurrent = () => {
      const a = round2(amt.value);
      if (!(a > 0)) return true;
      if (a > remaining() + 0.001) { toast('Amount is more than what is due', true); return false; }
      if (method === 'wallet' && a > wallet + 0.001) { toast(`The wallet has only ${money(wallet)}`, true); return false; }
      const ref = $('#pm-ref', m.el).value.trim().toUpperCase();
      if (method === 'gift' && !ref) { toast('Enter the gift card code', true); $('#pm-ref', m.el).focus(); return false; }
      pays.push({ amount: a, method, ...(method === 'gift' ? { ref } : {}) });
      $('#pm-ref', m.el).value = '';
      amt.value = ''; tender.value = '';
      return true;
    };
    amt.value = remaining() || '';
    m.el.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.method) { method = b.dataset.method; paint(); }
      if (b.dataset.quick) { amt.value = b.dataset.quick; paint(); }
      if (b.dataset.del) { pays.splice(Number(b.dataset.del), 1); amt.value = remaining(); paint(); }
    });
    amt.addEventListener('input', paint);
    tender.addEventListener('input', () => {
      // Tendering more than due auto-fills the amount with what's due.
      if (Number(tender.value) > 0 && !Number(amt.value)) amt.value = remaining();
      paint();
    });
    $('#pm-split', m.el).onclick = () => { if (addCurrent()) { amt.value = remaining() || ''; paint(); } };
    $('#pm-done', m.el).onclick = () => {
      if (!addCurrent()) return;
      const sum = round2(pays.reduce((s, p) => s + p.amount, 0));
      if (sum < minimum - 0.001) { toast(`At least ${money(minimum)} is required`, true); return; }
      done = true; m.close(); resolve(pays);
    };
    paint();
    setTimeout(() => amt.select(), 30);
  });
}

// ---------- Customer picker ----------
function customerForm(c = {}) {
  return `<div class="form">
    <label class="field">Name *<input name="name" value="${esc(c.name)}" required></label>
    <label class="field">Phone<input name="phone" value="${esc(c.phone)}" inputmode="tel"></label>
    <label class="field">Email<input name="email" type="email" value="${esc(c.email)}"></label>
    <label class="field">Birthday<input name="birthday" type="date" value="${esc(c.birthday)}"></label>
    <label class="field full">Address<input name="address" value="${esc(c.address)}"></label>
    <label class="field">Locality / area<input name="locality" maxlength="60" value="${esc(c.locality)}" placeholder="e.g. Anna Nagar"></label>
    <label class="field">Type<select name="type"><option value="retail">Retail</option><option value="wholesale" ${c.type === 'wholesale' ? 'selected' : ''}>Wholesale</option></select></label>
    <label class="field">Wholesale discount %<input name="discount_pct" type="number" min="0" max="100" value="${esc(c.discount_pct ?? 0)}"></label>
    <label class="check full"><input type="checkbox" name="loyalty_member" ${c.loyalty_member ? 'checked' : ''}> Member of the loyalty program</label>
    <label class="check full"><input type="checkbox" name="whatsapp_opt_in" ${c.whatsapp_opt_in ? 'checked' : ''}> Agreed to order updates on WhatsApp</label>
    <label class="field full">Notes<textarea name="notes" rows="2">${esc(c.notes)}</textarea></label>
  </div>`;
}
const readForm = el => {
  const out = {};
  $$('input, select, textarea', el).forEach(i => {
    if (!i.name) return;
    out[i.name] = i.type === 'checkbox' ? i.checked : i.value;
  });
  return out;
};

function pickCustomer() {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: 'Customer',
      body: `<div class="row"><input id="cp-q" class="grow" placeholder="Search name, phone or email" autofocus><button class="btn" id="cp-new">+ New customer</button></div>
        <div id="cp-list" class="cp-list"></div><div id="cp-form"></div>`,
      onClose: () => { if (!done) resolve(null); },
    });
    const pick = c => { done = true; m.close(); resolve(c); };
    const search = async () => {
      const q = $('#cp-q', m.el).value.trim();
      const list = await api(`/customers?q=${encodeURIComponent(q)}`);
      $('#cp-list', m.el).innerHTML = list.length ? list.slice(0, 40).map(c => `
        <button class="cp-row" data-id="${c.id}">
          <span><strong>${esc(c.name)}</strong> ${c.type === 'wholesale' ? '<span class="badge">Wholesale</span>' : ''} ${c.loyalty_member ? `<span class="badge loyal">★ ${c.loyalty_points}</span>` : ''}</span>
          <span class="muted small">${esc(c.phone || '')} ${esc(c.email || '')}</span>
        </button>`).join('') : `<div class="empty">No match. Add them as a new customer.</div>`;
      $$('.cp-row', m.el).forEach(b => b.onclick = () => pick(list.find(c => c.id === Number(b.dataset.id))));
    };
    let t;
    $('#cp-q', m.el).addEventListener('input', () => { clearTimeout(t); t = setTimeout(search, 180); });
    $('#cp-new', m.el).onclick = () => {
      const q = $('#cp-q', m.el).value.trim();
      const guess = /^[\d +-]{6,}$/.test(q) ? { phone: q } : { name: q };
      $('#cp-list', m.el).innerHTML = '';
      $('#cp-form', m.el).innerHTML = customerForm({ ...guess, loyalty_member: loyalty().enabled }) +
        `<div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn primary" id="cp-save">Save customer</button></div>`;
      $('#cp-save', m.el).onclick = async () => {
        try { pick(await api('/customers', { method: 'POST', body: readForm($('#cp-form', m.el)) })); } catch (e) { fail(e); }
      };
    };
    search().catch(fail);
  });
}

// ---------- Cake order form: shared bits ----------
// Cake orders go straight to the kitchen: Waiting → Being made (a chef picked it up or was assigned) → Ready (prepared) → Fulfilled (delivered).
const CAKE_STAGE = { punched: 'Waiting in kitchen', inprocess: 'Being made' };
// A booked cake that is still a quote hasn't reached the kitchen: it waits for its advance at the cashier.
const stageBadge = o => (!o.stage ? '' : o.status === 'quote' ? '<span class="badge due">Waiting for advance</span>'
  : o.status === 'open' ? `<span class="badge stage-${o.stage}">${CAKE_STAGE[o.stage]}</span>` : '');
const ADDON_CHARGE = { fixed: 'Fixed charge', per_unit: 'Per unit of cake', dynamic: 'Price typed at order' };
const fmtQty = n => String(Math.round(Number(n) * 1000) / 1000);
// "4:30 pm" from "16:30"; anything else (an old pickup window) as it is.
const fmtHM = t => {
  if (!/^\d{2}:\d{2}$/.test(t || '')) return t || '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'am' : 'pm'}`;
};
const fmtWhen = dt => (dt ? `${fmtDate(dt.slice(0, 10))} ${fmtHM(dt.slice(11, 16))}` : '');
// R18: the kitchen's deadline is always 1 hour before delivery (the server sets the same).
const kitchenByText = (date, time) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !/^\d{2}:\d{2}$/.test(time || '')) return '⏰ The kitchen will have it ready 1 hour before the delivery time';
  const by = new Date(Date.parse(`${date}T${time}:00Z`) - 3600000).toISOString().slice(0, 16).replace('T', ' ');
  return `⏰ Kitchen ready by <strong>${esc(fmtWhen(by))}</strong> (1 hour before delivery)`;
};
// Design photos: uploaded ones and the album designs picked.
const cakePhotos = d => [...(d?.photos || []), ...(d?.album || []).map(a => a.photo)];

async function resizeImage(file, max = 1600) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error(`Can't read ${file.name}`)); img.src = url; });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } finally { URL.revokeObjectURL(url); }
}

// Voice instructions: record, pause and stop in the browser; each note uploads when stopped. At most 3, each up to 3 minutes.
// `list` holds {url, secs} and is changed in place.
function voiceRecorder(box, list) {
  box.innerHTML = `<div class="row"><button type="button" class="btn sm" data-rec>🎤 Record</button><button type="button" class="btn sm" data-pause hidden>⏸ Pause</button>
    <span class="small muted" data-rec-st></span></div><div class="voice-list" data-voice-list></div>`;
  const btn = $('[data-rec]', box), pauseBtn = $('[data-pause]', box);
  const status = t => { $('[data-rec-st]', box).textContent = t; };
  let rec = null;
  const paint = () => {
    $('[data-voice-list]', box).innerHTML = list.map((v, i) => `<div class="voice-note"><span class="small">🎤 ${i + 1}${v.secs ? ` · ${fmtSecs(v.secs)}` : ''}</span>
      <audio controls preload="none" src="${esc(v.url)}"></audio><button type="button" class="btn sm danger" data-voice-del="${i}" aria-label="Remove voice note">×</button></div>`).join('');
    btn.disabled = !rec && list.length >= 3;
  };
  const elapsed = () => Math.round((rec.used + (rec.since ? Date.now() - rec.since : 0)) / 1000);
  const stop = () => { if (rec && rec.recorder.state !== 'inactive') rec.recorder.stop(); };
  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      return toast(window.isSecureContext ? "This browser can't record audio" : 'Voice notes need the app on https:// (or on this computer)', true);
    }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return toast('Allow the microphone to record a voice note', true); }
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported?.(t)) || '';
    const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks = [];
    rec = { recorder, used: 0, since: Date.now(), timer: setInterval(() => {
      const s = elapsed();
      status(`${rec.since ? '⏺ Recording' : '⏸ Paused'} ${fmtSecs(s)}`);
      if (s >= 180 || !box.isConnected) stop();   // time limit, or the form was left
    }, 500) };
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = async () => {
      const secs = elapsed();
      clearInterval(rec.timer); stream.getTracks().forEach(t => t.stop());
      rec = null; btn.textContent = '🎤 Record'; pauseBtn.hidden = true;
      const blob = new Blob(chunks, { type: (recorder.mimeType || type || 'audio/webm').split(';')[0] });
      if (!blob.size || !box.isConnected) { status(''); return; }
      status('Saving…');
      try {
        const data_url = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
        const { url } = await api('/uploads/audio', { method: 'POST', body: { data_url } });
        list.push({ url, secs });
        status('');
      } catch (er) { status(''); fail(er); }
      paint();
    };
    recorder.start(1000);
    btn.textContent = '⏹ Stop'; pauseBtn.hidden = false; pauseBtn.textContent = '⏸ Pause';
    status('⏺ Recording 0:00');
  };
  btn.onclick = () => (rec ? stop() : start());
  pauseBtn.onclick = () => {
    if (!rec) return;
    if (rec.since) { rec.recorder.pause(); rec.used += Date.now() - rec.since; rec.since = 0; pauseBtn.textContent = '▶ Resume'; }
    else { rec.recorder.resume(); rec.since = Date.now(); pauseBtn.textContent = '⏸ Pause'; }
  };
  box.addEventListener('click', e => { const b = e.target.closest('[data-voice-del]'); if (b) { list.splice(Number(b.dataset.voiceDel), 1); paint(); } });
  paint();
}

// Choose designs from the cake album. Resolves to the picked ids, or null if closed.
function albumPicker(album, picked) {
  return new Promise(resolve => {
    const sel = new Set(picked);
    let done = false, cat = '', q = '';
    const cats = [...new Set(album.map(a => a.category).filter(Boolean))].sort();
    const m = modal({
      title: 'Choose from the cake album', xl: true,
      body: album.length ? `<div class="row"><select id="al-cat"><option value="">All categories</option>${cats.map(c => `<option>${esc(c)}</option>`).join('')}</select>
          <input id="al-q" class="grow" placeholder="Search designs"></div><div class="spacer"></div><div class="album-grid" id="al-grid"></div>`
        : '<div class="empty">The album is empty. A manager adds designs under Cake menu → Album in the dashboard.</div>',
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="al-done">Use <span id="al-n">${sel.size}</span> selected</button>`,
      onClose: () => { if (!done) resolve(null); },
    });
    const paint = () => {
      const g = $('#al-grid', m.el); if (!g) return;
      const list = album.filter(a => (!cat || a.category === cat) && (!q || `${a.name} ${a.category}`.toLowerCase().includes(q)));
      g.innerHTML = list.map(a => `<button type="button" class="album-tile ${sel.has(a.id) ? 'sel' : ''}" data-aid="${a.id}">
        <img src="${esc(a.photo)}" alt="" loading="lazy"><span class="small">${esc(a.name || a.category || `Design ${a.id}`)}${a.min_qty ? ` · min ${fmtQty(a.min_qty)} kg` : ''}</span></button>`).join('') || '<div class="empty">No designs match.</div>';
      $('#al-n', m.el).textContent = sel.size;
    };
    $('#al-cat', m.el)?.addEventListener('change', e => { cat = e.target.value; paint(); });
    $('#al-q', m.el)?.addEventListener('input', e => { q = e.target.value.trim().toLowerCase(); paint(); });
    m.el.addEventListener('click', e => {
      const t = e.target.closest('[data-aid]'); if (!t) return;
      const id = Number(t.dataset.aid);
      sel.has(id) ? sel.delete(id) : sel.add(id);
      paint();
    });
    $('#al-done', m.el).onclick = () => { done = true; m.close(); resolve([...sel]); };
    paint();
  });
}

// Three-way choice when the advance is short of the deposit: go back, save as a quote, or a manager confirms.
function shortAdvance(need, pct) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: 'Advance is short',
      body: `<p>Orders are confirmed with at least ${pct}% advance: <strong>${money(need)}</strong>.</p>
        <p class="small muted">Saved as a quote, the order stays off the kitchen list until the advance is paid. A supervisor can confirm it now instead.</p>`,
      foot: `<button class="btn" data-close>Go back</button><button class="btn" id="sa-quote">Save as quote</button><button class="btn primary" id="sa-pin">Manager confirms</button>`,
      onClose: () => { if (!done) resolve(null); },
    });
    $('#sa-quote', m.el).onclick = () => { done = true; m.close(); resolve('quote'); };
    $('#sa-pin', m.el).onclick = async () => {
      done = true; m.close();
      resolve(await askManager([`Advance below ${pct}% (${money(need)})`], { action: 'Confirm order' }));
    };
  });
}

// ---------- Bundle picker ----------
// Rules per group: choose between min_qty and max_qty items, at most max_distinct different ones,
// and at least min_each of any item chosen. Pricing mirrors priceBundle() on the server.
const groupRule = g => [
  g.min_qty === g.max_qty ? `choose ${g.max_qty}` : `choose ${g.min_qty}–${g.max_qty}`,
  g.max_distinct ? `up to ${g.max_distinct} different` : '',
  g.min_each > 1 ? `at least ${g.min_each} of each` : '',
].filter(Boolean).join(' · ');

function bundlePicker(product, existing) {
  return new Promise(resolve => {
    const def = product.bundle;
    if (!def?.groups?.length) { toast('This bundle has no choices set up yet', true); return resolve(null); }
    const mode = def.price_mode;
    // qty[groupId][productId]
    const qty = {};
    for (const g of def.groups) {
      qty[g.id] = {};
      const prior = existing?.details?.groups?.find(x => x.group_id === g.id);
      for (const it of prior?.items || []) qty[g.id][it.product_id] = it.qty;
      // A single fixed item is simply included.
      if (!prior && g.items.length === 1 && g.min_qty === g.max_qty) qty[g.id][g.items[0].product_id] = g.max_qty;
    }
    const total = g => Object.values(qty[g.id]).reduce((s, n) => s + n, 0);
    const distinct = g => Object.values(qty[g.id]).filter(n => n > 0).length;
    const groupOk = g => {
      const t = total(g);
      if (t < g.min_qty || t > g.max_qty) return false;
      if (g.max_distinct && distinct(g) > g.max_distinct) return false;
      if (g.min_each && Object.values(qty[g.id]).some(n => n > 0 && n < g.min_each)) return false;
      return true;
    };
    const sum = () => def.groups.reduce((s, g) => s + g.items.reduce((a, it) => a + (qty[g.id][it.product_id] || 0) * it.price, 0), 0);
    const unit = () => round2(mode === 'fixed' ? product.price : mode === 'sum_plus' ? sum() + def.upcharge : sum());

    let done = false;
    const m = modal({
      title: product.name, wide: true,
      body: `<div id="bp-groups"></div>
        <div class="form" style="margin-top:12px">
          <label class="field">Quantity<input id="bp-qty" type="number" min="1" value="${esc(existing?.qty || 1)}"></label>
          <label class="field full">Notes (packing, gift message…)<input id="bp-notes" value="${esc(existing?.details?.notes)}"></label>
        </div>`,
      foot: `<div class="grow" id="bp-price"></div><button class="btn" data-close>Cancel</button><button class="btn primary big" id="bp-add">${existing ? 'Update' : 'Add to order'}</button>`,
      onClose: () => { if (!done) resolve(null); },
    });

    const paint = () => {
      $('#bp-groups', m.el).innerHTML = def.groups.map(g => {
        const t = total(g), full = t >= g.max_qty, d = distinct(g);
        const fixedOne = g.items.length === 1 && g.min_qty === g.max_qty;
        return `<div class="card bundle-group ${groupOk(g) ? 'ok' : ''}" data-gid="${g.id}">
          <div class="row"><h3 class="grow">${esc(g.name)}</h3>
            <span class="badge ${groupOk(g) ? 'paid' : 'open'}">${fixedOne ? 'Included' : `${t} / ${g.max_qty}`}</span></div>
          ${fixedOne ? '' : `<div class="small muted">${esc(groupRule(g))}</div>`}
          ${g.max_qty > 1 && !fixedOne ? `<div class="hbar"><div style="width:${Math.min(100, (t / g.max_qty) * 100)}%"></div></div>` : ''}
          <div class="bundle-items">${g.items.map(it => {
            const n = qty[g.id][it.product_id] || 0;
            const blockedNew = !n && g.max_distinct && d >= g.max_distinct;
            const step = !n && g.min_each > 1 ? g.min_each : 1;
            const canAdd = !fixedOne && !blockedNew && t + step <= g.max_qty;
            return `<div class="bundle-item ${n ? 'sel' : ''}" data-pid="${it.product_id}">
              <span class="grow">${esc(it.name)}${mode !== 'fixed' ? ` <span class="muted small">${money(it.price)}</span>` : ''}${it.active ? '' : ' <span class="badge low">hidden</span>'}</span>
              ${fixedOne ? `<strong>${n}×</strong>` : `<div class="qty"><button data-d="-1" ${n ? '' : 'disabled'}>−</button><span>${n}</span><button data-d="1" ${canAdd ? '' : 'disabled'}>+</button></div>`}
            </div>`;
          }).join('')}</div>
        </div>`;
      }).join('');
      const q = Math.max(1, Number($('#bp-qty', m.el).value) || 1);
      $('#bp-price', m.el).innerHTML = `<strong>${money(unit() * q)}</strong>
        <span class="muted small">${mode === 'fixed' ? 'fixed price' : mode === 'sum_plus' ? `items ${money(sum())} + packaging ${money(def.upcharge)}` : 'sum of items'}${q > 1 ? ` · ${q} × ${money(unit())}` : ''}</span>`;
      $('#bp-add', m.el).disabled = !def.groups.every(groupOk);
    };

    m.el.addEventListener('click', e => {
      const b = e.target.closest('[data-d]');
      if (!b) return;
      const g = def.groups.find(x => x.id === Number(b.closest('[data-gid]').dataset.gid));
      const pid = Number(b.closest('[data-pid]').dataset.pid);
      const n = qty[g.id][pid] || 0;
      const minEach = g.min_each > 1 ? g.min_each : 1;
      let next = n + Number(b.dataset.d);
      // Jump straight to/from the minimum per item so staff never sit in an invalid state.
      if (Number(b.dataset.d) > 0 && n === 0) next = minEach;
      if (Number(b.dataset.d) < 0 && n <= minEach) next = 0;
      qty[g.id][pid] = Math.max(0, next);
      paint();
    });
    $('#bp-qty', m.el).addEventListener('input', paint);
    $('#bp-add', m.el).onclick = () => {
      const groups = def.groups.map(g => ({
        group_id: g.id, name: g.name,
        items: g.items.filter(it => qty[g.id][it.product_id] > 0).map(it => ({ product_id: it.product_id, name: it.name, qty: qty[g.id][it.product_id] })),
      }));
      done = true; m.close();
      resolve({
        product_id: product.id, name: product.name, qty: Math.max(1, Number($('#bp-qty', m.el).value) || 1), unit_price: unit(),
        details: { kind: 'bundle', version: 1, bundle_id: product.id, price_mode: mode, groups, notes: $('#bp-notes', m.el).value.trim() },
      });
    };
    paint();
  });
}

// ---------- Printouts ----------
async function printHtml(html) {
  const area = $('#print-area');
  area.innerHTML = html;
  // Photos must finish loading or they print blank; give up waiting after 4s.
  const imgs = $$('img', area).map(img => img.decode().catch(() => {}));
  await Promise.race([Promise.all(imgs), new Promise(r => setTimeout(r, 4000))]);
  window.print();
}
const shopHead = () => `<div class="doc-shop"><strong>${esc(S.settings.bakery_name)}</strong>${S.settings.legal_name ? `<div>${esc(S.settings.legal_name)}</div>` : ''}
  ${S.settings.address ? `<div>${esc(S.settings.address)}</div>` : ''}${S.settings.phone ? `<div>☎ ${esc(S.settings.phone)}</div>` : ''}
  ${S.settings.gstin ? `<div>GSTIN ${esc(S.settings.gstin)}</div>` : ''}${S.settings.fssai ? `<div>FSSAI ${esc(S.settings.fssai)}</div>` : ''}</div>`;
const fulfilLine = o => `${o.fulfillment === 'delivery' ? '🚚 Delivery' : '🛍 Pickup'} · ${esc(fmtDate(o.pickup_date))}${o.pickup_window ? ` · ${esc(fmtHM(o.pickup_window))}` : ''}`;
// "Discount (STAFF 10%)", or "Complimentary" when the whole bill was given away.
const discLabel = o => (o.bill_kind === 'comp' ? 'Complimentary' : `Discount${o.discount_code ? ` (${o.discount_code} ${o.discount_flat != null ? money(o.discount_flat) : `${o.discount_pct}%`})` : ''}`);
const billBanner = o => (o.bill_kind === 'return' ? `<div><strong>CREDIT NOTE (SALES RETURN)</strong>${o.cancel_reason ? ` · ${esc(o.cancel_reason)}` : ''}</div>`
  : o.bill_kind === 'comp' ? `<div><strong>COMPLIMENTARY</strong>${o.comp_reason ? ` · ${esc(o.comp_reason)}` : ''}</div>`
  : o.bill_kind === 'due' ? `<div><strong>DUE BILL</strong> · ${esc(o.bill_name || '')} ${esc(o.bill_phone || '')}</div>` : '');
const totalsTable = o => `<table class="doc-totals">
  <tr><td>Subtotal</td><td>${money(o.subtotal)}</td></tr>
  ${o.discount ? `<tr><td>${discLabel(o)}${o.points_used ? ` (incl. ${o.points_used} pts)` : ''}</td><td>−${money(o.discount)}</td></tr>` : ''}
  ${gstBreakdown(o).length ? gstBreakdown(o).map(([r, v]) => `<tr><td>${gstWord(o)} ${r}%</td><td>${money(v)}</td></tr>`).join('') : `<tr><td>${gstWord(o)}</td><td>${money(o.tax)}</td></tr>`}
  ${o.delivery_charge ? `<tr><td>${o.stage ? 'Delivery &amp; packing' : 'Delivery'}</td><td>${money(o.delivery_charge)}</td></tr>` : ''}
  ${Math.abs(o.round_off || 0) >= 0.005 ? `<tr><td>Round off</td><td>${o.round_off > 0 ? '+' : '−'}${money(Math.abs(o.round_off))}</td></tr>` : ''}
  <tr class="grand"><td>Total</td><td>${money(o.total)}</td></tr>
  <tr><td>Paid</td><td>${money(o.paid)}</td></tr>
  ${balanceOf(o) > 0.009 ? `<tr class="grand"><td>Balance due</td><td>${money(balanceOf(o))}</td></tr>` : ''}
</table>`;

// Bill number: the invoice number once the bill is complete (26-27/GN/10/0001), else the order number.
const billNo = o => o.invoice_no || `#${o.id}`;
// A KOT: what one kitchen counter makes, without prices.
function kotHtml(k, o) {
  const where = k.table_label ? `Table ${k.table_label}${k.round ? ` · round ${k.round}` : ''}` : 'Counter sale';
  return `<div class="receipt page kot">
    <div class="kot-no">${k.kind === 'cancel' ? 'CANCEL ' : ''}KOT ${k.kot_no}</div>
    <h3>${esc(k.counter_name)}</h3>
    <div class="c">${esc(where)}${o?.invoice_no ? `<br>Bill ${esc(o.invoice_no)}` : ''}</div>
    <div class="c">${esc(fmtDateTime(k.created_at))}${k.taken_by ? ` · ${esc(k.taken_by)}` : ''}</div><hr>
    <table>${k.items.map(i => `<tr><td class="kot-q">${fmtQty(i.qty)} ×</td><td><strong>${esc(i.name)}</strong>${i.details ? `<div>${esc(cakeSummary(i.details))}</div>` : ''}${i.note ? `<div>↳ ${esc(i.note)}</div>` : ''}</td></tr>`).join('')}</table>
    ${k.kind === 'cancel' ? '<hr><div class="c"><strong>CANCELLED: do not make these</strong></div>' : ''}
  </div>`;
}
const kotsHtml = o => (o.kots || []).map(k => kotHtml(k, o)).join('');
const kotNos = o => (o.kots || []).filter(k => k.kind === 'new').map(k => k.kot_no);

// The till bill, laid out like the shop's thermal bill: header with legal name, FSSAI and GSTIN; bill number, time, source
// and payment; item columns; GST split by rate; round-off; amount due; KOT numbers. Reprints say "Duplicate Copy".
const money2 = n => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
const billDateTime = s => (s ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)} ${s.slice(11, 19)}` : '');
const qtyCell = q => (Number.isInteger(Number(q)) ? String(Number(q)) : Number(q).toFixed(3));
const payMode = o => (o.bill_kind === 'comp' ? 'Complimentary' : o.payments.length
  ? [...new Set(o.payments.map(p => (METHODS.find(([k]) => k === p.method)?.[1] || p.method).replace(/^\S+\s/, '')))].join(' + ')
  : o.bill_kind === 'due' ? 'Due' : 'Unpaid');
const billKind = o => (o.platform ? `Online · ${o.platform} ${o.platform_order_no || ''}`.trim() : o.table_label ? `Dine-in · Table ${o.table_label}` : o.type === 'sale' ? 'Take Away' : o.fulfillment === 'delivery' ? 'Delivery' : 'Pickup');
// R3: goods are handed over only against an invoice with this seal.
const billSeal = o => {
  const seal = o.status === 'cancelled' ? '' : o.bill_kind === 'comp' ? 'COMPLIMENTARY' : balanceOf(o) <= 0.009 ? 'PAID' : o.bill_kind === 'due' ? 'DUE BILL' : '';
  return seal ? `<div class="bill-seal">${seal}</div>${o.accepted_by ? `<div class="c small">Cashier: ${esc(o.accepted_by)}</div>` : ''}` : '';
};
// R80: money taken before the final bill. The advance is the big line; everything else is small, and it is plainly not an invoice.
const isAdvanceReceipt = o => o.type === 'order' && !o.invoice_no && o.paid > 0.009 && !o.cake_settled_at && !['fulfilled', 'cancelled'].includes(o.status);
function advanceReceiptHtml(o) {
  const st = S.settings, lastPaid = o.payments.at(-1)?.created_at;
  return `<div class="receipt bill page adv-receipt">
    ${o.bill_prints > 0 ? '<div class="c small">Duplicate Copy</div>' : ''}
    <div class="bill-name">${esc(st.bakery_name)}</div>
    <div class="adv-title">ADVANCE RECEIPT</div>
    <div class="adv-label">Advance paid</div>
    <div class="adv-paid">Rs. ${money2(o.paid)}</div>
    <div class="c adv-how">Paid by ${esc(payMode(o))}${lastPaid ? ` · ${esc(billDateTime(lastPaid))}` : ''}</div>
    <div class="adv-note"><strong>NOT A TAX INVOICE</strong><br>This is an estimate only. The final bill may vary based on the final weight.</div>
    <div class="adv-small">
      ${st.legal_name ? `<div class="c">${esc(st.legal_name)}</div>` : ''}
      <div class="c">${esc(st.address || '')}${st.phone ? `<br>Ph: ${esc(st.phone)}` : ''}${st.fssai ? `<br>FSSAI: ${esc(st.fssai)}` : ''}${st.gstin ? `<br>GST: ${esc(st.gstin)}` : ''}</div>
      <div class="bill-meta"><div class="row-lr"><strong>Order #${o.id}</strong><span>${esc(billKind(o))}</span></div>
        ${o.taken_by ? `<div>Taken by: ${esc(o.order_taken_by || o.taken_by)}</div>` : ''}
        ${o.customer_name ? `<div>Customer: ${esc(o.customer_name)} ${esc(o.customer_phone || '')}</div>` : ''}
        <div>${fulfilLine(o)}</div></div>
      <table class="bill-items"><thead><tr><th>Item</th><th class="right">Qty</th><th class="right">Amount</th></tr></thead><tbody>
        ${o.items.map(i => `<tr><td>${esc(itemLabel(i))}</td><td class="right">${qtyCell(i.qty)}</td><td class="right">${money2(i.line_total)}</td></tr>`).join('')}
      </tbody></table>
      <table class="bill-totals"><tbody>
        ${estimateRow('Sub Total', money2(o.subtotal))}
        ${o.discount ? estimateRow(esc(discLabel(o)), `-${money2(o.discount)}`) : ''}
        ${o.tax ? estimateRow(o.tax_inclusive ? 'Includes GST' : 'GST', money2(o.tax)) : ''}
        ${o.delivery_charge ? estimateRow('Delivery &amp; packing', money2(o.delivery_charge)) : ''}
        ${Math.abs(o.round_off || 0) >= 0.005 ? estimateRow('Round off', `${o.round_off > 0 ? '+' : ''}${money2(o.round_off)}`) : ''}
        ${estimateRow('<strong>Estimated total</strong>', `<strong>${money2(o.total)}</strong>`)}
        ${estimateRow('Advance paid', `-${money2(o.paid)}`)}
        ${estimateRow('<strong>Estimated balance</strong>', `<strong>${money2(Math.max(0, balanceOf(o)))}</strong>`)}
      </tbody></table>
      ${st.receipt_footer ? `<div class="c bill-foot">${esc(st.receipt_footer)}</div>` : ''}
    </div>
  </div>`;
}
function receiptHtml(o) {
  if (isAdvanceReceipt(o)) return advanceReceiptHtml(o);
  const st = S.settings, row = (l, v, cls = '') => `<tr class="${cls}"><td>${l}</td><td class="rs">: Rs.</td><td class="right">${v}</td></tr>`;
  const gst = gstBreakdown(o).flatMap(([r, v]) => {
    if (st.gst_split === 'igst') return [row(`IGST @${r.toFixed(2)}`, money2(v))];
    const c = round2(v / 2);
    return [row(`CGST @${(r / 2).toFixed(2)}`, money2(c)), row(`SGST @${(r / 2).toFixed(2)}`, money2(round2(v - c)))];
  });
  // When prices include GST the bill still reads like the shop's old one: prices before tax, GST added back below.
  const incl = !!o.tax_inclusive;
  const ex = (v, r) => (incl ? round2(v * 100 / (100 + (Number(r) || 0))) : v);
  const lines = o.items.map(i => ({ ...i, price: ex(i.unit_price, i.tax_rate), amount: ex(i.line_total, i.tax_rate) }));
  const sub = incl ? round2(lines.reduce((s, i) => s + i.amount, 0)) : o.subtotal;
  // The discount before tax, and the paise left over, so the lines add up to the amount due.
  const disc = incl && o.discount ? round2(sub + o.tax + o.delivery_charge + o.round_off - o.total) : o.discount;
  const ro = incl ? round2(o.total - (sub - disc + o.tax + o.delivery_charge)) : o.round_off;
  const source = o.channel === 'shop' ? 'Online' : o.channel === 'portal' ? 'Portal' : 'Outlet';
  return `<div class="receipt bill page">
    ${o.bill_prints > 0 ? '<div class="c small">Duplicate Copy</div>' : ''}
    <div class="bill-name">${esc(st.bakery_name)}</div>
    ${st.legal_name ? `<div class="c bill-legal">${esc(st.legal_name)}</div>` : ''}
    <div class="c small">${esc(st.address || '')}${st.phone ? `<br>Ph: ${esc(st.phone)}` : ''}${st.fssai ? `<br>FSSAI: ${esc(st.fssai)}` : ''}${st.gstin ? `<br>GST: ${esc(st.gstin)}` : ''}</div>
    <div class="bill-meta"><div class="bill-inv">Inv No: ${esc(billNo(o))}</div>
      <div class="row-lr"><span>Source: ${source}</span><span>${esc(billDateTime(o.type !== 'sale' && o.fulfilled_at ? o.fulfilled_at : o.created_at))}</span></div>
      <div class="row-lr"><span>${o.taken_by ? `By: ${esc(o.taken_by)}` : ''}</span><span class="bill-pay">Pay Mode: ${esc(payMode(o))}</span></div></div>
    <div class="c bill-kind">${esc(billKind(o))}</div>
    ${o.customer_name || o.bill_name ? `<div>Customer: ${esc(o.customer_name || o.bill_name)} ${esc(o.customer_phone || o.bill_phone || '')}</div>` : ''}
    ${o.type !== 'sale' ? `<div>${fulfilLine(o)}</div>` : ''}${billBanner(o)}
    <table class="bill-items"><thead><tr><th>Item</th><th class="right">Qty</th><th class="right">Price</th><th class="right">Amount</th></tr></thead><tbody>
      ${lines.map(i => `<tr><td>${esc(itemLabel(i))}${i.nc_reason ? ' (NC)' : ''}</td><td class="right">${qtyCell(i.qty)}</td><td class="right">${money2(i.price)}</td><td class="right">${money2(i.amount)}</td></tr>`).join('')}
    </tbody></table>
    <table class="bill-totals"><tbody>
      <tr><td>Items: ${o.items.length}</td><td></td><td></td></tr>
      ${row('Sub Total', money2(sub))}
      ${o.discount ? row(esc(discLabel(o)), `-${money2(disc)}`) : ''}
      ${gst.length ? gst.join('') : o.tax ? row('GST', money2(o.tax)) : ''}
      ${o.delivery_charge ? row(o.stage ? 'Delivery &amp; packing' : 'Delivery', money2(o.delivery_charge)) : ''}
      ${Math.abs(ro) >= 0.005 ? row('Round off', `${ro > 0 ? '+' : ''}${money2(ro)}`) : ''}
    </tbody></table>
    <div class="bill-due">Amount Due: ${money2(o.total)}</div>
    ${billSeal(o)}
    ${o.waived ? `<div class="c small">Waived off: ${money2(o.waived)}</div>` : ''}${o.tip ? `<div class="c small">Tip: ${money2(o.tip)} · thank you!</div>` : ''}
    ${o.pax ? `<div class="c small">Pax: ${o.pax}${o.served_by ? ` · Served by ${esc(o.served_by)}` : ''}</div>` : ''}
    ${o.irn ? `<div class="small bill-irn">IRN: ${esc(o.irn)}<br>Ack No: ${esc(o.irn_ack_no || '')} · ${esc(o.irn_ack_date || '')}</div><div class="c"><img class="irn-qr" src="/api/orders/${o.id}/irn-qr.svg" alt="e-invoice QR"></div>` : ''}
    ${o.paid < o.total - 0.009 ? `<div class="c">Paid ${money2(o.paid)} · <strong>Balance ${money2(balanceOf(o))}</strong></div>` : ''}
    ${kotNos(o).length ? `<div class="bill-kot">KOT No: ${kotNos(o).join(', ')}</div>` : ''}
    ${o.points_earned ? `<div class="c">★ You earned ${o.points_earned} loyalty points</div>` : ''}
    ${st.receipt_footer ? `<div class="c bill-foot">${esc(st.receipt_footer)}</div>` : ''}
  </div>`;
}
// Bills printed: the server counts them so reprints say "Duplicate Copy".
const markPrinted = ids => ids.forEach(id => api(`/orders/${id}/printed`, { method: 'POST' }).catch(() => {}));

function orderFormHtml(o) {
  return `<div class="doc page">
    <div class="doc-head">${shopHead()}<div class="doc-meta"><div class="doc-title">${o.status === 'quote' ? (o.advance_due ? 'ADVANCE PAYMENT SLIP' : 'QUOTE') : 'ORDER'} #${o.id}</div>
      <div>${fulfilLine(o)}</div>${o.delivery_address ? `<div>${esc(o.delivery_address)}</div>` : ''}
      <div>Taken ${esc(fmtDateTime(o.created_at))}${o.order_taken_by || o.taken_by ? ` by ${esc(o.order_taken_by || o.taken_by)}` : ''}</div></div></div>
    <div class="doc-cust"><strong>${esc(o.customer_name || 'Walk-in')}</strong> ${esc(o.customer_phone || '')} ${esc(o.customer_email || '')}
      ${o.recipient_name || o.recipient_phone ? `<div>Recipient: ${esc(o.recipient_name || '')} ${esc(o.recipient_phone || '')}</div>` : ''}
      ${o.delivery_note ? `<div>${esc(o.delivery_note)}</div>` : ''}</div>
    <table class="doc-items"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead><tbody>
    ${o.items.map(i => `<tr><td><strong>${esc(i.name)}</strong>${cakeSpecLines(i.details, 'guest').map(([k, v]) => `<div class="spec">${esc(k)}: ${esc(v)}</div>`).join('')}</td>
      <td class="num">${i.qty}</td><td class="num">${money(i.unit_price)}</td><td class="num">${money(i.line_total)}</td></tr>`).join('')}
    </tbody></table>
    ${o.status === 'quote' && depositDue(o) > 0 ? `<div class="doc-notes"><strong>Advance to pay at the cashier: ${money(depositDue(o))}</strong><br>Quote order #${o.id}. The cake is made once the advance is paid.</div>` : ''}
    ${totalsTable(o)}
    ${o.notes ? `<div class="doc-notes"><strong>Notes:</strong> ${esc(o.notes)}</div>` : ''}
    <div class="doc-foot">${esc(S.settings.receipt_footer || '')}</div>
  </div>`;
}

// Each tier drawn as it's built, top of the cake first: sponge, filling, sponge…
function decoSpecHtml(d) {
  const n = d.tiers.length;
  const tiers = d.tiers.map((t, i) => ({ t, i })).reverse().map(({ t, i }) => {
    const stack = [];
    for (let l = t.layers.length - 1; l >= 0; l--) {
      stack.push(`<tr class="sponge"><th>Layer ${l + 1}</th><td>${esc(t.layers[l].name)} sponge</td></tr>`);
      if (l > 0) stack.push(`<tr class="fill"><th>Filling</th><td>${esc(t.fillings[l - 1].name)}</td></tr>`);
    }
    return `<div class="deco-tier"><div class="deco-tier-head">${esc(tierLabel(i, n))}: ${esc(t.size)} · ${t.layers.length} layers${t.servings ? ` · serves ${t.servings}` : ''}</div>
      <table class="deco-spec">${stack.join('')}
        <tr><th>Frosting</th><td><strong>${esc(t.frosting?.name || '—')}</strong></td></tr>
        ${t.decorations?.length ? `<tr><th>Tier deco</th><td>${esc(t.decorations.map(x => x.name).join(', '))}</td></tr>` : ''}</table></div>`;
  }).join('');
  const extras = [
    d.decorations?.length && ['Decorations', d.decorations.map(x => x.name).join(', ')],
    d.inscription && ['Inscription', `“${d.inscription}”${d.inscription_color ? ` in ${d.inscription_color}` : ''}`],
    d.notes && ['Decorator notes', d.notes],
    d.voice_notes?.length && ['Voice notes', `🎤 ${d.voice_notes.length} recorded: play them on the order in the app`],
  ].filter(Boolean);
  return `${tiers}
    ${extras.length ? `<table class="deco-spec">${extras.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>` : ''}
    ${d.photos?.length ? `<div class="deco-photos">${d.photos.map(u => `<img src="${esc(u)}" alt="">`).join('')}</div>` : ''}`;
}

// Decorator ticket: everything needed to make the item, deliberately no prices.
function decoTicketsHtml(o) {
  const items = o.items.filter(isCake);
  return items.map((i, n) => `<div class="doc deco page">
    <div class="deco-top"><div><div class="doc-title">DECO TICKET</div><div>Order #${o.id}${items.length > 1 ? ` · item ${n + 1} of ${items.length}` : ''}</div></div>
      <div class="deco-when">${fulfilLine(o)}</div></div>
    <div class="deco-who">For <strong>${esc(o.customer_name || 'Walk-in')}</strong>${o.customer_phone && !o.stage ? ` · ${esc(o.customer_phone)}` : ''} · Taken by ${esc(o.order_taken_by || o.taken_by || '—')}</div>
    ${o.kitchen_by ? `<div class="deco-who">⏰ Kitchen ready by <strong>${esc(fmtWhen(o.kitchen_by))}</strong></div>` : ''}
    <div class="deco-item">${i.qty > 1 ? `${i.qty} × ` : ''}${esc(i.name)}</div>
    ${i.details.version === 2 ? decoSpecHtml(i.details)
      : `<table class="deco-spec">${cakeSpecLines(i.details, 'kitchen').map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}
        ${o.items.some(isAddon) ? `<tr><th>Options</th><td>${esc(o.items.filter(isAddon).map(a => `${a.name} × ${fmtQty(a.qty)}${a.details.unit ? ` ${a.details.unit}` : ''}`).join(', '))}</td></tr>` : ''}</table>
        ${i.details.version === 3 && cakePhotos(i.details).length ? `<div class="deco-photos">${cakePhotos(i.details).map(u => `<img src="${esc(u)}" alt="">`).join('')}</div>` : ''}`}
    ${o.notes ? `<div class="doc-notes"><strong>Order notes:</strong> ${esc(o.notes)}</div>` : ''}
    <table class="signoff"><tr><td>Stacked by</td><td>Iced by</td><td>Decorated by</td><td>Checked by</td></tr><tr><td></td><td></td><td></td><td></td></tr></table>
  </div>`).join('');
}

function packingSlipHtml(o) {
  return `<div class="doc page">
    <div class="doc-head">${shopHead()}<div class="doc-meta"><div class="doc-title">PACKING SLIP #${o.id}</div>
      <div>${fulfilLine(o)}</div>${o.storage_spot ? `<div>Spot: <strong>${esc(o.storage_spot)}</strong></div>` : ''}</div></div>
    <div class="doc-cust"><strong>${esc(o.customer_name || 'Walk-in')}</strong> ${esc(o.customer_phone || '')}
      ${o.delivery_address ? `<div>${esc(o.delivery_address)}</div>` : ''}</div>
    <table class="doc-items"><thead><tr><th style="width:40px">✓</th><th class="num" style="width:60px">Qty</th><th>Item</th></tr></thead><tbody>
    ${o.items.map(i => `<tr><td><span class="box"></span></td><td class="num">${i.qty}</td><td>${esc(itemLabel(i))}${i.details?.inscription || i.details?.message ? `<div class="spec">“${esc(i.details.inscription || i.details.message)}”</div>` : ''}${i.details?.kind === 'bundle' ? `<div class="spec">${esc(bundleText(i.details))}${i.details.notes ? ` · ${esc(i.details.notes)}` : ''}</div>` : ''}</td></tr>`).join('')}
    </tbody></table>
    ${balanceOf(o) <= 0.009 ? '<div class="doc-paid">PAID IN FULL</div>'
      : o.type === 'wholesale' ? `<div class="doc-paid">ON ACCOUNT · ${money(balanceOf(o))} to invoice</div>`
      : `<div class="doc-due">COLLECT ${money(balanceOf(o))} AT PICKUP OR DELIVERY</div>`}
    ${o.notes ? `<div class="doc-notes"><strong>Notes:</strong> ${esc(o.notes)}</div>` : ''}
    <table class="signoff"><tr><td>Packed by</td><td>Checked by</td><td>Boxes</td><td>Received by</td></tr><tr><td></td><td></td><td></td><td></td></tr></table>
  </div>`;
}

async function printOrders(ids, kind) {
  try {
    const orders = await api(`/orders-bulk?ids=${ids.join(',')}`);
    const fn = { deco: decoTicketsHtml, form: orderFormHtml, packing: packingSlipHtml, receipt: receiptHtml, invoice: invoiceHtml, kot: kotsHtml }[kind];
    const html = orders.map(fn).join('');
    if (!html) return toast(kind === 'deco' ? 'No custom items to print a deco ticket for' : 'Nothing to print', true);
    // A bill already printed is a reprint: the server checks the right (or asks a manager) before the copy prints.
    if (kind === 'receipt') for (const o of orders.filter(x => x.bill_prints > 0)) await api(`/orders/${o.id}/printed`, { method: 'POST' });
    printHtml(html);
    if (kind === 'receipt') markPrinted(orders.filter(x => !(x.bill_prints > 0)).map(o => o.id));
  } catch (e) { fail(e); }
}

// The cashier collects a booked cake's advance; once it is paid the order is confirmed and goes to the kitchen.
async function collectAdvance(o) {
  const pays = await payModal({ title: `Advance · cake order #${o.id}`, due: depositDue(o), minimum: 0.01 });
  if (!pays) return false;
  try {
    const after = await api(`/orders/${o.id}/payments`, { method: 'POST', body: { payments: pays, ...seenPaid(o), taken_by: staff() } });
    toast(after.status === 'open' ? `✅ Advance received. Cake #${o.id} is confirmed and sent to the kitchen` : `Payment recorded. ${money(depositDue(after))} more is needed before it goes to the kitchen`);
    printOrders([o.id], 'receipt');
    return true;
  } catch (e) { fail(e); return false; }
}

// R2: the cashier collects a bill a biller sent, in full, and prints the receipt.
async function collectBill(o) {
  const pays = await payModal({ title: `Collect · bill ${billNo(o)}`, due: balanceOf(o) });
  if (!pays) return false;
  try {
    await api(`/orders/${o.id}/payments`, { method: 'POST', body: { payments: pays, ...seenPaid(o), taken_by: staff() } });
    toast(`✅ Bill ${billNo(o)} paid`);
    printOrders([o.id], 'receipt');
    return true;
  } catch (e) { fail(e); return false; }
}

// ---------- Cake settlement ----------
// R27: the kitchen has prepared the cake. Its actual weight per flavour and the add-ons put on in the kitchen make the
// final bill, which goes to the cashier. Nothing else changes; the booked rate per kg stays and payments stay.
const settlementSlipHtml = o => `<div class="receipt bill page">
    <div class="bill-name">${esc(S.settings.bakery_name)}</div>
    <div class="bill-seal bill-seal-est">FINAL BILL</div>
    <div class="c"><strong>NOT A TAX INVOICE</strong><br>Pay at the cashier. The cake is released against the invoice with the seal.</div>
    <div class="bill-meta"><div class="bill-inv">Cake order #${o.id}</div><div class="row-lr"><span>${o.cake_settled_by ? `By: ${esc(o.cake_settled_by)}` : ''}</span><span>${esc(billDateTime(o.cake_settled_at))}</span></div></div>
    ${o.customer_name ? `<div>Customer: ${esc(o.customer_name)}</div>` : ''}
    <table class="bill-items"><thead><tr><th>Item</th><th class="right">Qty</th><th class="right">Amount</th></tr></thead><tbody>
      ${o.items.map(i => `<tr><td>${esc(i.name)}${i.details?.kind === 'cake' ? `<div class="small">${esc(i.details.flavours.map(f => `${fmtQty(f.qty)} ${f.uom} ${f.name}`).join(', '))}</div>` : ''}</td><td class="right">${qtyCell(i.qty)}</td><td class="right">${money2(i.line_total)}</td></tr>`).join('')}
    </tbody></table>
    <table class="bill-totals"><tbody>
      ${estimateRow('Sub Total', money2(o.subtotal))}
      ${o.discount ? estimateRow(esc(discLabel(o)), `-${money2(o.discount)}`) : ''}
      ${o.tax ? estimateRow(o.tax_inclusive ? 'Includes GST' : 'GST', money2(o.tax)) : ''}
      ${o.delivery_charge ? estimateRow('Delivery', money2(o.delivery_charge)) : ''}
      ${Math.abs(o.round_off || 0) >= 0.005 ? estimateRow('Round off', `${o.round_off > 0 ? '+' : ''}${money2(o.round_off)}`) : ''}
      ${estimateRow('<strong>Final bill</strong>', `<strong>${money2(o.total)}</strong>`)}
      ${estimateRow('Advance paid', `-${money2(o.paid)}`)}
    </tbody></table>
    <div class="bill-due">${o.refund_due > 0.009 ? `To give back: ${money2(o.refund_due)}` : `To pay: ${money2(Math.max(0, o.total - o.paid))}`}</div></div>`;
function settlementDone(o) {
  if (o.status === 'fulfilled') { toast(`Nothing left to pay. Order #${o.id} is completed`); printOrders([o.id], 'receipt'); return; }
  const left = balanceOf(o);
  const m = modal({
    title: `Final bill ${money(o.total)} · #${o.id}`,
    body: o.refund_due > 0.009 ? `<p>The advance is more than the final bill. The cashier gives back <strong>${money(o.refund_due)}</strong>.</p>`
      : left > 0.009 ? `<p>Sent to the cashier to collect <strong>${money(left)}</strong>. Please give the customer this slip.</p><p class="small muted">The tax invoice comes when the cashier collects the payment.</p>`
        : '<p>Nothing left to pay. The rider takes this delivery from Dispatch.</p>',
    foot: '<button class="btn" id="sd-print">🖨 Print again</button><button class="btn primary" data-close>Done</button>',
  });
  $('#sd-print', m.el).onclick = () => printHtml(settlementSlipHtml(o));
  printHtml(settlementSlipHtml(o));
}
async function settleCake(o) {
  const cake = o.items.find(i => i.details?.kind === 'cake' && i.details.flavours);
  let menu; try { menu = await api('/cake-menu'); } catch (e) { fail(e); return false; }
  const d = cake.details, added = [];
  const kept = o.items.filter(i => i.details?.kind === 'cake_addon');
  return new Promise(resolve => {
    let done = false, timer = null, seq = 0;
    const m = modal({ title: `Settlement · #${o.id} · ${o.customer_name || ''}`, wide: true, onClose: () => { clearTimeout(timer); if (!done) resolve(false); },
      body: `${o.prepared_photo ? `<div class="photos"><a href="${esc(o.prepared_photo)}" target="_blank" rel="noopener" class="photo"><img src="${esc(o.prepared_photo)}" alt="Finished cake"></a></div>` : ''}
        <p class="small muted">Only the weight and new add-ons change. Rates, design, guest, dates and payments stay as booked.</p>
        <table class="table"><tr><th>Flavour</th><th>Booked</th><th style="width:130px">Final</th><th class="num">Rate</th><th class="num">Amount</th></tr>
        ${d.flavours.map((f, i) => `<tr><td>${esc(f.name)}</td><td>${fmtQty(d.booked_weight != null && d.flavours.length === 1 ? d.booked_weight : f.qty)} ${esc(f.uom)}</td><td><input type="number" min="0.001" step="0.001" inputmode="decimal" data-w="${i}" value="${f.qty}" aria-label="Final quantity of ${esc(f.name)}"></td><td class="num">${money(f.price)}</td><td class="num" data-amt="${i}"></td></tr>`).join('')}</table>
        <h3>Add-ons</h3>${kept.length ? `<ul class="small">${kept.map(i => `<li>${esc(i.name)} × ${fmtQty(i.qty)}${i.details.charge === 'per_unit' ? ' (follows the weight)' : ''} · ${money(i.line_total)}</li>`).join('')}</ul>` : '<p class="small muted">None yet.</p>'}
        <div id="st-added"></div>
        <div class="row"><select id="st-addon" class="grow"><option value="">Add an add-on used in the kitchen…</option>${menu.addons.map(a => `<option value="${a.id}">${esc(a.name)} · ${a.charge === 'dynamic' ? 'price at order' : `${money(a.price)}${a.charge === 'per_unit' ? ` per ${esc(a.unit || 'kg')}` : ''}`}</option>`).join('')}</select></div>
        ${o.paid > 0 && has('bill.collect') ? `<label class="field">If the advance is more than the final bill, return the difference by<select id="st-refund">${[['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank', 'Bank']].map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>` : ''}
        <div class="spacer"></div><h3>Final bill</h3><div id="st-sum" class="small muted">Working it out…</div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="st-save" disabled>Send to cashier</button>' });
    const weights = () => $$('[data-w]', m.el).map(x => Number(x.value));
    const body = () => ({ weights: weights(), taken_by: staff(),
      addons: added.map(a => ({ addon_id: a.addon_id, qty: a.charge === 'per_unit' ? undefined : a.qty, price: a.charge === 'dynamic' ? a.price : undefined })) });
    // The server works out the bill, so what the biller sees is what the cashier gets.
    const preview = async () => {
      const mine = ++seq, save = $('#st-save', m.el), sum = $('#st-sum', m.el);
      save.disabled = true;
      try {
        const p = await api(`/cake-orders/${o.id}/settle`, { method: 'POST', body: { ...body(), preview: true } });
        if (mine !== seq) return;
        const row = (l, v, cls = '') => `<tr class="${cls}"><td>${l}</td><td class="num">${v}</td></tr>`;
        sum.className = '';
        sum.innerHTML = `<table class="table">${row('Sub total', money(p.subtotal))}${p.discount ? row('Discount', `−${money(p.discount)}`) : ''}${p.tax ? row(p.tax_inclusive ? 'Includes GST' : 'GST', money(p.tax)) : ''}${p.delivery_charge ? row('Delivery', money(p.delivery_charge)) : ''}${Math.abs(p.round_off) >= 0.005 ? row('Round off', `${p.round_off > 0 ? '+' : '−'}${money(Math.abs(p.round_off))}`) : ''}
          <tr><td><strong>Final bill</strong></td><td class="num"><strong>${money(p.total)}</strong></td></tr>${row('Advance paid', `−${money(p.paid)}`)}
          <tr><td><strong>${p.refund > 0.009 ? 'Cashier gives back' : 'Cashier collects'}</strong></td><td class="num"><strong>${money(p.refund > 0.009 ? p.refund : p.balance)}</strong></td></tr></table>`;
        save.textContent = p.balance > 0.009 ? `Send ${money(p.balance)} to cashier` : p.refund > 0.009 ? (has('bill.collect') ? 'Give back and finish' : 'Send to cashier') : 'Finish';
        save.disabled = false;
      } catch (e) {
        if (mine !== seq) return;
        sum.className = 'small warn-text'; sum.textContent = e.message;
      }
    };
    const paint = () => {
      weights().forEach((q, i) => { $(`[data-amt="${i}"]`, m.el).textContent = money(q * d.flavours[i].price); });
      $('#st-added', m.el).innerHTML = added.map((a, i) => `<div class="row" data-ai="${i}"><span class="grow">${esc(a.name)}</span>
        ${a.charge === 'per_unit' ? `<span class="small muted">× final weight</span>` : `<input type="number" min="1" step="1" style="width:80px" data-aq value="${a.qty}" aria-label="Quantity of ${esc(a.name)}">`}
        ${a.charge === 'dynamic' ? `<input type="number" min="0" step="1" style="width:100px" placeholder="Price" data-ap value="${a.price || ''}" aria-label="Price of ${esc(a.name)}">` : `<span>${money(a.price)}</span>`}
        <button class="btn sm danger" data-arm aria-label="Remove ${esc(a.name)}">×</button></div>`).join('');
      preview();
    };
    const later = () => { clearTimeout(timer); timer = setTimeout(preview, 300); };
    m.el.addEventListener('input', e => {
      const row = e.target.closest('[data-ai]');
      if (row) { const a = added[Number(row.dataset.ai)]; if (e.target.matches('[data-aq]')) a.qty = Number(e.target.value); if (e.target.matches('[data-ap]')) a.price = Number(e.target.value); return later(); }
      if (e.target.matches('[data-w]')) { weights().forEach((q, i) => { $(`[data-amt="${i}"]`, m.el).textContent = money(q * d.flavours[i].price); }); later(); }
    });
    m.el.addEventListener('click', e => { const rm = e.target.closest('[data-arm]'); if (rm) { added.splice(Number(rm.closest('[data-ai]').dataset.ai), 1); paint(); } });
    $('#st-addon', m.el).onchange = e => {
      const a = menu.addons.find(x => x.id === Number(e.target.value)); e.target.value = '';
      if (a) { added.push({ addon_id: a.addon_id ?? a.id, name: a.name, charge: a.charge, price: a.charge === 'dynamic' ? 0 : a.price, qty: 1 }); paint(); }
    };
    $('#st-save', m.el).onclick = async () => {
      try {
        const after = await api(`/cake-orders/${o.id}/settle`, { method: 'POST', body: { ...body(), refund_method: $('#st-refund', m.el)?.value } });
        done = true; m.close(); resolve(true);
        settlementDone(after);
      } catch (e) { fail(e); }
    };
    paint();
  });
}
// R27: what the kitchen has prepared and the biller has not settled yet.
const cakesReadyCard = d => (d.cakes_ready?.length ? `<div class="spacer"></div><div class="card"><h2>🎂 Cakes ready for settlement (${d.cakes_ready.length})</h2>
  <p class="small muted">From the kitchen. Enter the final weight and add-ons to make the final bill for the cashier.</p>
  <div class="await-grid">${d.cakes_ready.map(o => `<div class="await-tile">
    <div class="row"><strong class="grow">#${o.id}</strong><span class="small muted">Advance ${money(o.paid)}</span></div>
    <div class="await-who">${esc(o.customer_name || '')}</div>
    <div class="small muted await-items">${esc(o.summary || '')}</div>
    <div class="small muted">${o.fulfillment === 'delivery' ? '🚚 Delivery' : '🛍 Pickup'} ${esc(fmtDate(o.pickup_date))} ${esc(fmtHM(o.pickup_window))}</div>
    ${o.prepared_photo ? `<div class="photos"><a href="${esc(o.prepared_photo)}" target="_blank" rel="noopener" class="photo"><img src="${esc(o.prepared_photo)}" alt="Finished cake"></a></div>` : ''}
    <div class="row await-acts"><button class="btn sm primary grow" data-cake-settle="${o.id}">⚖️ Settlement</button></div>
  </div>`).join('')}</div></div>` : '');

// ---------- Order detail ----------
async function openOrder(id, after) {
  let o;
  try { o = await api(`/orders/${id}`); } catch (e) { return fail(e); }
  const bal = balanceOf(o);
  const live = ['open', 'ready'].includes(o.status);
  const editable = live || o.status === 'quote';
  const reqs = o.payment_requests || [];
  const cashierView = cashierOnly();
  const atCashier = o.type === 'sale' && o.cashier_pending && o.paid <= 0.009 && o.status !== 'cancelled';
  const fixable = o.status === 'cancelled' ? [] : o.payments.filter(p => p.amount > 0 && ['cash', 'card', 'upi', 'bank', 'cheque', 'other'].includes(p.method));
  // R36: the receipt, collecting, changing the payment mode, or voiding a table's unpaid bill.
  const collectable = o.status === 'quote' ? o.stage && depositDue(o) > 0.009 : o.status !== 'cancelled' && bal > 0.009;
  const cashierFoot = `<div class="row grow"><button class="btn" data-print="receipt">🧾 Receipt</button></div>${fixable.map(p => `<button class="btn" data-paymod="${p.id}">✎ Change payment mode${fixable.length > 1 ? ` (${money(p.amount)})` : ''}</button>`).join('')}
    ${atCashier ? '<button class="btn danger" id="od-cancel">Void</button>' : ''}
    ${collectable ? `<button class="btn primary" id="od-collect">${o.status === 'quote' ? 'Collect advance' : `Collect ${money(bal)}`}</button>` : ''}`;
  const m = modal({
    title: `${o.channel === 'shop' ? '🌐 Online ' : o.channel === 'portal' ? '🔗 Portal ' : ''}${o.status === 'quote' ? 'quote' : TYPE_LABEL[o.type].toLowerCase()} #${o.id}${o.invoice_no ? ` · ${o.invoice_no}` : ''}`.replace(/^./, ch => ch.toUpperCase()), wide: true,
    body: `
      <div class="row">${badge(o.status)} ${stageBadge(o)} ${payBadge(o)} ${o.storage_spot ? `<span class="badge">📍 ${esc(o.storage_spot)}</span>` : ''}
        <span class="muted small grow right">Taken ${esc(fmtDateTime(o.created_at))}${o.order_taken_by ? ` by ${esc(o.order_taken_by)}${o.taken_by && o.taken_by !== o.order_taken_by ? ` (keyed in by ${esc(o.taken_by)})` : ''}` : o.taken_by ? ` by ${esc(o.taken_by)}` : ''}</span></div>
      ${o.stage ? `<div class="small" style="margin-top:6px">${o.kitchen_by ? `⏰ Kitchen ready by <strong>${esc(fmtWhen(o.kitchen_by))}</strong>` : ''}
        ${o.recipient_name || o.recipient_phone ? ` · 🎁 Recipient ${esc(o.recipient_name || '')} ${esc(o.recipient_phone || '')}` : ''}${o.delivery_note ? ` · 📝 ${esc(o.delivery_note)}` : ''}</div>` : ''}
      ${o.status === 'quote' ? `<div class="card notice" style="margin-top:10px">📝 Quote — not on production lists yet. ${depositDue(o) > 0
        ? `A deposit of <strong>${money(depositDue(o))}</strong> confirms it automatically.` : 'The deposit is covered; confirm it as an order.'}</div>` : ''}
      ${o.bill_kind === 'due' ? `<div class="card notice" style="margin-top:10px">🧾 Due bill: <strong>${esc(o.bill_name || '')}</strong> · ${esc(o.bill_phone || '')}.
        ${bal > 0.009 ? `<strong>${money(bal)}</strong> still to collect.` : 'Paid in full.'}</div>` : ''}
      ${o.bill_kind === 'comp' ? `<div class="card notice" style="margin-top:10px">🎁 Complimentary: ${esc(o.comp_reason || '')}${o.bill_name ? ` · given to ${esc(o.bill_name)} ${esc(o.bill_phone || '')}` : ''}. Approved by ${esc(o.override_by || '')}.</div>` : ''}
      ${o.discount_code ? `<div class="small" style="margin-top:8px">🏷 ${esc(o.discount_code)} ${esc(codeOff(orderCode(o)))}${o.discount_ref ? ` · staff mobile ${esc(o.discount_ref)}${o.discount_ref_name ? ` (${esc(o.discount_ref_name)})` : ''}` : ''}</div>` : ''}
      ${o.bill_kind === 'return' ? `<div class="card notice" style="margin-top:10px">↩️ Sales return (credit note) against <a href="#" data-orig="${o.return_of}">bill #${o.return_of}</a>${o.cancel_reason ? `: ${esc(o.cancel_reason)}` : ''}</div>` : ''}
      ${orderExtrasHtml(o)}
      ${o.override_note && o.bill_kind !== 'comp' ? `<div class="small warn-text" style="margin-top:8px">⚠ Manager override${o.override_by ? ` (${esc(o.override_by)})` : ''}: ${esc(o.override_note)}</div>` : ''}
      <div class="spacer"></div>
      <div class="grid g2">
        <div><h3>Customer</h3>${o.customer_name ? `<div><strong>${esc(o.customer_name)}</strong></div><div class="muted">${esc(o.customer_phone || '')} ${esc(o.customer_email || '')}</div>
          ${o.loyalty_member ? `<div class="small">★ ${o.customer_points} loyalty points</div>` : ''}` : '<div class="muted">Walk-in</div>'}</div>
        <div><h3>${o.type === 'sale' ? 'Sold' : 'Fulfilment'}</h3>${o.type === 'sale' ? `<div>${esc(fmtDateTime(o.created_at))}</div>${o.table_label ? `<div>🍽 Table ${esc(o.table_label)}</div>` : ''}${kotNos(o).length ? `<div class="small muted">KOT ${kotNos(o).join(', ')}</div>` : ''}` : `<div>${fulfilLine(o)}</div>
          ${o.delivery_address ? `<div class="muted">${esc(o.delivery_address)}</div>` : ''}`}</div>
      </div>
      <div class="spacer"></div>
      <div class="table-wrap"><table><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead><tbody>
        ${o.items.map(i => `<tr><td><strong>${esc(i.name)}</strong>${i.nc_reason ? `<div class="small warn-text">🆓 No charge: ${esc(i.nc_reason)} (menu ${money(i.menu_price || 0)})</div>` : ''}${i.returned_qty ? `<div class="small muted">↩️ ${fmtQty(i.returned_qty)} returned</div>` : ''}${i.note ? `<div class="small muted">↳ ${esc(i.note)}</div>` : ''}${cakeSpecLines(i.details).map(([k, v]) => `<div class="small muted">${esc(k)}: ${esc(v)}</div>`).join('')}
          ${voicePlayers(i.details)}
          ${cakePhotos(i.details).length ? `<div class="photos">${cakePhotos(i.details).map(u => `<a href="${esc(u)}" target="_blank" rel="noopener" class="photo"><img src="${esc(u)}" alt="Cake photo"></a>`).join('')}</div>` : ''}</td>
          <td class="num">${i.qty}</td><td class="num">${money(i.unit_price)}</td><td class="num">${money(i.line_total)}</td></tr>`).join('')}
      </tbody></table></div>
      ${o.prepared_photo ? `<div class="spacer"></div><h3>Finished cake</h3><div class="small muted">${o.chef ? `${esc(o.chef)}, ` : ''}${esc(fmtWhen(o.ready_at.slice(0, 16)))}</div>
        <div class="photos"><a href="${esc(o.prepared_photo)}" target="_blank" rel="noopener" class="photo"><img src="${esc(o.prepared_photo)}" alt="Finished cake"></a></div>` : ''}
      <div class="grid g2" style="margin-top:12px">
        <div>${o.notes ? `<h3>Notes</h3><p>${esc(o.notes)}</p>` : ''}
          <h3>Payments</h3>${o.payments.length ? `<table class="small"><tbody>${o.payments.map(p => `<tr><td>${esc(fmtDateTime(p.created_at))}</td><td>${esc(p.method.toUpperCase())}${p.ref ? ` <span class="muted">${esc(p.ref)}</span>` : ''}</td><td class="num">${money(p.amount)}</td>
            <td class="right">${has('bill.paymod') && !cashierView && o.status !== 'cancelled' && p.amount > 0 && ['cash', 'card', 'upi', 'bank', 'cheque', 'other'].includes(p.method) ? `<button class="btn sm" data-paymod="${p.id}" title="Change how this was paid">✎</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="muted">None yet</div>'}
          ${reqs.length ? `<h3 style="margin-top:12px">Payment links</h3><table class="small"><tbody>${reqs.map(r => `<tr data-rid="${r.id}">
            <td>${esc(fmtDateTime(r.created_at))}</td><td class="num">${money(r.amount)}</td>
            <td>${r.status === 'paid' ? '<span class="badge paid">Paid</span>' : r.status === 'cancelled' ? '<span class="badge cancelled">Cancelled</span>' : '<span class="badge open">Waiting</span>'}</td>
            <td class="right nowrap">${r.status === 'pending' && o.status !== 'cancelled' ? '<button class="btn sm" data-rq="share">Share</button> <button class="btn sm primary" data-rq="paid">Mark paid</button> <button class="btn sm danger" data-rq="cancel">✕</button>' : ''}</td></tr>`).join('')}</tbody></table>` : ''}</div>
        <div class="card">${totalsTable(o)}${o.whatsapp?.length ? `<h3 style="margin-top:12px">WhatsApp</h3><table class="small"><tbody>${o.whatsapp.map(w => `<tr data-wid="${w.id}">
          <td>${esc(WA_LABEL[w.event] || w.event)}</td><td class="muted">${esc(fmtDateTime(w.sent_at || w.created_at))}</td>
          <td>${w.status === 'sent' ? '<span class="badge paid">Sent</span>' : w.status === 'queued' ? '<span class="badge open">Sending</span>'
            : `<span class="badge due" title="${esc(w.error || '')}">Failed</span> <button class="btn sm" data-waretry>Retry</button>`}</td></tr>`).join('')}</tbody></table>` : ''}</div>
      </div>
      ${editable && !cashierView && o.type !== 'sale' && !o.stage ? `<div class="spacer"></div><div class="row small"><span class="muted">Reschedule:</span>
        <input type="date" id="od-date" value="${esc(o.pickup_date)}" min="${todayStr()}"><select id="od-win"><option value="">Any time</option>${windows().map(w => `<option ${w === o.pickup_window ? 'selected' : ''}>${esc(w)}</option>`).join('')}</select>
        <button class="btn sm" id="od-resched">Save</button></div>` : ''}`,
    foot: cashierView ? cashierFoot : `
      <div class="row grow">
        <button class="btn sm" data-print="receipt">🧾 Receipt</button>
        ${o.kots?.length ? '<button class="btn sm" data-print="kot">🍳 KOT</button>' : ''}
        <button class="btn sm" data-print="form">📄 ${o.status === 'quote' ? 'Quote' : 'Order form'}</button>
        ${o.items.some(isCake) && o.status !== 'quote' ? '<button class="btn sm" data-print="deco">🎂 Deco ticket</button>' : ''}
        ${o.type !== 'sale' && o.status !== 'quote' ? '<button class="btn sm" data-print="packing">📦 Packing slip</button>' : ''}
        ${has('bill.return') && o.status === 'fulfilled' && o.type === 'sale' && !['return', 'comp'].includes(o.bill_kind) && o.items.some(i => i.qty - (i.returned_qty || 0) > 0) ? '<button class="btn sm" id="od-return">↩️ Return</button>' : ''}
        ${has('bill.waive') && o.status !== 'cancelled' && o.status !== 'quote' && o.bill_kind !== 'return' && bal > 0.009 ? '<button class="btn sm" id="od-waive">✂️ Waive off</button>' : ''}
        ${o.status !== 'cancelled' && o.status !== 'quote' && o.bill_kind !== 'return' ? '<button class="btn sm" id="od-fb">💬 Feedback</button>' : ''}
        ${can('manage') ? '<button class="btn sm" id="od-audit">🕵 History</button>' : ''}
        ${can('manage') && o.invoice_no && o.customer_gstin && o.status !== 'cancelled' ? `<button class="btn sm" id="od-einv">🧾 E-invoice${o.irn ? ' ✓' : ''}</button>` : ''}
      </div>
      ${o.status !== 'cancelled' && o.status !== 'fulfilled' ? '<button class="btn danger" id="od-cancel">Cancel</button>' : ''}
      ${o.status === 'fulfilled' ? '<button class="btn danger" id="od-cancel">Void</button>' : ''}
      ${editable && o.bill_kind !== 'due' && bal > 0.009 ? '<button class="btn" id="od-request">📲 Request payment</button><button class="btn" id="od-pay">Take payment</button>' : ''}
      ${o.status === 'quote' ? '<button class="btn primary" id="od-confirm">Confirm order</button>' : ''}
      ${o.type === 'wholesale' && live ? '<button class="btn" id="od-items">Edit items</button>' : ''}
      ${o.stage && ['quote', 'open'].includes(o.status) && can('approve') && !DASH ? '<button class="btn" id="od-modify">✏️ Modify</button>' : ''}
      ${o.type === 'wholesale' ? '<button class="btn" id="od-invoice">🧾 Invoice</button>' : ''}
      ${o.status === 'open' && !o.stage ? '<button class="btn" id="od-ready">Mark ready</button>' : ''}
      ${o.status === 'ready' && !o.cake_settled_at ? '<button class="btn" id="od-reopen">Back to open</button>' : ''}
      ${o.status === 'ready' && o.stage && o.items.some(i => i.details?.kind === 'cake' && i.details.flavours) ? `<button class="btn ${o.cake_settled_at ? '' : 'primary'}" id="od-settle">⚖️ ${o.cake_settled_at ? 'Settle again' : 'Settlement'}</button>` : ''}
      ${live && (!o.stage || (o.cake_settled_at && bal <= 0.009)) ? '<button class="btn primary" id="od-fulfil">Complete order</button>' : ''}`,
  });
  const refresh = () => { m.close(); after?.(); openOrder(id, after); };
  const patch = body => api(`/orders/${o.id}`, { method: 'PATCH', body: { ...body, taken_by: staff() } });
  $$('[data-print]', m.el).forEach(b => b.onclick = () => printOrders([o.id], b.dataset.print));
  $('#od-pay', m.el)?.addEventListener('click', async () => {
    const pays = await payModal({ due: bal, minimum: 0.01, suggestions: o.status === 'quote' && depositDue(o) > 0 ? [['Deposit', depositDue(o)]] : [] });
    if (!pays) return;
    try {
      const after2 = await api(`/orders/${o.id}/payments`, { method: 'POST', body: { payments: pays, ...seenPaid(o), taken_by: staff() } });
      toast(o.status === 'quote' && after2.status === 'open' ? '✅ Deposit received — confirmed as an order' : 'Payment recorded');
      refresh();
    } catch (e) { fail(e); }
  });
  $('#od-request', m.el)?.addEventListener('click', async () => { if (await requestPayment(o)) { after?.(); } });
  $('#od-settle', m.el)?.addEventListener('click', async () => { if (await settleCake(o)) refresh(); });
  m.el.addEventListener('click', async e => {
    const w = e.target.closest('[data-waretry]');
    if (w) { try { await api(`/orders/${o.id}/whatsapp/${w.closest('[data-wid]').dataset.wid}/retry`, { method: 'POST' }); toast('Sending again'); setTimeout(refresh, 1500); } catch (er) { fail(er); } return; }
    const b = e.target.closest('[data-rq]');
    if (!b) return;
    const r = reqs.find(x => x.id === Number(b.closest('[data-rid]').dataset.rid));
    try {
      if (b.dataset.rq === 'share') return showRequest(o, await api(`/payment-requests/${r.id}`));
      if (b.dataset.rq === 'paid') {
        if (!(await confirmBox(`Has ${money(r.amount)} arrived for order #${o.id}? This records a UPI payment.`, 'Yes, mark paid'))) return;
        const done = await api(`/payment-requests/${r.id}/paid`, { method: 'POST', body: { method: 'upi', taken_by: staff() } });
        toast(o.status === 'quote' && done.status === 'open' ? '✅ Paid — quote confirmed as an order' : 'Payment recorded');
        return refresh();
      }
      if (b.dataset.rq === 'cancel') { await api(`/payment-requests/${r.id}/cancel`, { method: 'POST' }); return refresh(); }
    } catch (er) { fail(er); }
  });
  $('#od-confirm', m.el)?.addEventListener('click', async () => {
    try { await patch({ status: 'open' }); toast('Confirmed as an order'); refresh(); } catch (e) {
      if (!/deposit/i.test(e.message)) return fail(e);
      const pin = await askManager([e.message], { action: 'Confirm order' });
      if (!pin) return;
      try { await patch({ status: 'open', override_pin: pin }); toast('Confirmed by the supervisor'); refresh(); } catch (er) { fail(er); }
    }
  });
  $('#od-ready', m.el)?.addEventListener('click', async () => { if (await markReady(o)) refresh(); });
  $('#od-items', m.el)?.addEventListener('click', async () => { if (await editWholesaleItems(o.id)) refresh(); });
  $('#od-modify', m.el)?.addEventListener('click', () => { m.close(); location.hash = `#/cakeorder/${o.id}`; });
  $('#od-invoice', m.el)?.addEventListener('click', () => printOrders([o.id], 'invoice'));
  $('#od-reopen', m.el)?.addEventListener('click', async () => {
    try { await patch({ status: 'open' }); refresh(); } catch (e) { fail(e); }
  });
  $('#od-fulfil', m.el)?.addEventListener('click', async () => { if (await handOver(o)) refresh(); });
  $('#od-collect', m.el)?.addEventListener('click', async () => {
    if (await (o.status === 'quote' ? collectAdvance(o) : collectBill(o))) { m.close(); after?.(); }
  });
  $('#od-return', m.el)?.addEventListener('click', async () => { if (await returnModal(o)) refresh(); });
  $('#od-waive', m.el)?.addEventListener('click', async () => { if (await waiveModal(o, bal)) refresh(); });
  $('#od-fb', m.el)?.addEventListener('click', () => feedbackModal(o));
  $('#od-audit', m.el)?.addEventListener('click', () => auditModal(o));
  $('#od-einv', m.el)?.addEventListener('click', async () => { if (await einvoiceModal(o)) refresh(); });
  m.el.addEventListener('click', async e => {
    const pm = e.target.closest('[data-paymod]');
    if (pm) { if (await payMethodModal(o, Number(pm.dataset.paymod))) refresh(); return; }
    const og = e.target.closest('[data-orig]');
    if (og) { e.preventDefault(); m.close(); openOrder(Number(og.dataset.orig), after); }
  });
  $('#od-cancel', m.el)?.addEventListener('click', async () => {
    const what = `${o.status === 'quote' ? 'quote' : TYPE_LABEL[o.type].toLowerCase()} #${o.id}`;
    const paid = o.paid > 0.009;
    const firstMethod = o.payments.find(p => p.amount > 0 && p.method !== 'credit')?.method || 'cash';
    // R34: a cake order's advance. Before the kitchen starts it all goes back; after, the supervisor decides. The cashier pays it out.
    const cakePaid = paid && !!o.stage, started = o.stage === 'inprocess' || o.status === 'ready';
    const c = modal({
      title: `Cancel ${what}`,
      body: `<div class="form"><label class="field full">Why is it cancelled? *<input id="cx-reason" maxlength="200" placeholder="e.g. Customer changed mind, wrong item billed"></label></div>
        ${!o.tab_id && o.kots?.some(k => k.kind === 'new') ? '<p class="small muted">The kitchen already has this bill, so a supervisor approves and the kitchen gets a cancel KOT.</p>' : ''}
        ${o.kitchen_has ? `<div class="form"><label class="field full">Had the kitchen already made it? *<select id="cx-made"><option value="">Choose</option><option value="yes" ${o.kots.some(k => k.kind === 'new' && k.done_at) ? 'selected' : ''}>Yes, it was made: its ingredients count as wastage</option><option value="no">No, not made: its ingredients go back to stock</option></select></label></div>` : ''}
        ${cakePaid ? (started
          ? `<p>The kitchen has started and ${money(o.paid)} was paid. How much goes back?</p><div class="form"><label class="field">Goes back<input id="cx-due" type="number" min="0" max="${o.paid}" step="0.01"></label></div><p class="small muted">The cashier pays it out.</p>`
          : `<p>The kitchen has not started, so the whole advance of <strong>${money(o.paid)}</strong> goes back. The cashier pays it out.</p>`)
        : paid ? `<p>${money(o.paid)} was paid. How does it go back?</p>
        <div class="form"><label class="field">Refund<select id="cx-method">${['cash', 'card', 'upi', 'bank', 'other'].map(x => `<option value="${x}" ${x === firstMethod ? 'selected' : ''}>${x.toUpperCase()}</option>`).join('')}<option value="">No refund</option></select></label>
        <label class="field">Amount<input id="cx-amt" type="number" min="0" step="0.01" value="${o.paid}"></label></div>
        <p class="small muted">A cash refund comes out of the open drawer and shows on the Z report.</p>` : ''}`,
      foot: `<button class="btn" data-close>Keep the order</button><button class="btn danger" id="cx-go">${paid && !cakePaid ? 'Cancel & refund' : 'Cancel it'}</button>`,
    });
    $('#cx-reason', c.el).focus();
    $('#cx-method', c.el)?.addEventListener('change', e => { $('#cx-amt', c.el).disabled = !e.target.value; });
    $('#cx-go', c.el).onclick = async () => {
      const method = paid && !cakePaid ? $('#cx-method', c.el).value : '';
      const cancel_reason = $('#cx-reason', c.el).value.trim();
      if (!cancel_reason) { toast('Say why it is cancelled', true); return $('#cx-reason', c.el).focus(); }
      const made = $('#cx-made', c.el)?.value;
      if (o.kitchen_has && !made) { toast('Say whether the kitchen already made it', true); return $('#cx-made', c.el).focus(); }
      try {
        await patch({ status: 'cancelled', cancel_reason, kitchen_made: o.kitchen_has ? made === 'yes' : undefined, refund: method ? { method, amount: Number($('#cx-amt', c.el).value) } : null, refund_amount: $('#cx-due', c.el)?.value });
        const now = await api(`/orders/${o.id}`).catch(() => null);
        printKots((now?.kots || []).filter(k => k.kind === 'cancel' && !o.kots?.some(x => x.id === k.id)));   // R37
        c.close(); toast(cakePaid ? 'Cancelled · the refund is on the cashier’s list' : method ? `Cancelled · refund ${money(Number($('#cx-amt', c.el).value))} ${method.toUpperCase()}` : 'Cancelled'); refresh();
      } catch (e) { fail(e); }
    };
  });
  $('#od-resched', m.el)?.addEventListener('click', async () => {
    try {
      const done = await withOverride(pin => patch({ pickup_date: $('#od-date', m.el).value, pickup_window: $('#od-win', m.el).value, override_pin: pin }));
      if (done) { toast('Rescheduled'); refresh(); }
    } catch (e) { fail(e); }
  });
}

function markReady(o) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: `Order #${o.id} is ready — where is it?`,
      body: `<div class="opt-grid">${spots().map(s => `<button class="opt ${s === o.storage_spot ? 'sel' : ''}" data-spot="${esc(s)}">📍 ${esc(s)}</button>`).join('')}</div>
        <div class="spacer"></div><label class="field">Or type a spot<input id="rs-other" value="${esc(spots().includes(o.storage_spot) ? '' : o.storage_spot || '')}"></label>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="rs-save">Mark ready</button>`,
      onClose: () => { if (!done) resolve(false); },
    });
    let spot = o.storage_spot || '';
    m.el.addEventListener('click', e => {
      const b = e.target.closest('[data-spot]');
      if (!b) return;
      spot = b.dataset.spot; $('#rs-other', m.el).value = '';
      $$('[data-spot]', m.el).forEach(x => x.classList.toggle('sel', x === b));
    });
    $('#rs-save', m.el).onclick = async () => {
      const typed = $('#rs-other', m.el).value.trim();
      try {
        await api(`/orders/${o.id}`, { method: 'PATCH', body: { status: 'ready', storage_spot: typed || spot } });
        done = true; m.close(); toast(`#${o.id} ready${typed || spot ? ` · ${typed || spot}` : ''}`); resolve(true);
      } catch (e) { fail(e); }
    };
  });
}

async function handOver(o) {
  const bal = balanceOf(o);
  let payments = [], force = false;
  if (bal > 0.009) {
    if (o.type === 'wholesale') {
      const choice = await confirmBox(`Wholesale order #${o.id} has ${money(bal)} unpaid. Deliver on account (invoice later)?`, 'Deliver on account');
      if (!choice) return false;
      force = true;
    } else if (!has('bill.collect')) {
      // R2, R23: the customer pays the balance at the cashier first.
      try { await api(`/orders/${o.id}/to-cashier`, { method: 'POST' }); } catch (e) { fail(e); return false; }
      toast(`#${o.id}: the customer pays ${money(bal)} at the cashier. Hand it over once it is paid`);
      return true;
    } else {
      payments = await payModal({ title: `Collect balance · #${o.id}`, due: bal });
      if (!payments) return false;
    }
  } else if (!(await confirmBox(`Complete order #${o.id} for ${o.customer_name || 'the customer'}?`, 'Complete order'))) return false;
  try {
    const done = await api(`/orders/${o.id}/fulfill`, { method: 'POST', body: { payments, force, ...(payments.length ? seenPaid(o) : {}), taken_by: staff() } });
    toast(`#${o.id} completed${done.points_earned ? ` · +${done.points_earned} pts` : ''}`);
    return true;
  } catch (e) { fail(e); return false; }
}

// ---------- View: Today (home) ----------
let todayState = { date: todayStr(), filter: 'all', q: '', method: '' };
const refundsCard = d => (d.refunds_due?.length ? `<div class="spacer"></div><div class="card"><h2>↩️ Money to give back (${d.refunds_due.length})</h2>
  <div class="table-wrap"><table class="table">${d.refunds_due.map(o => `<tr data-refund="${o.id}"><td><strong>#${o.id}</strong></td><td>${esc(o.customer_name || '')}</td>
    <td class="small">${o.status === 'cancelled' ? 'Cake order cancelled' : 'Advance above the final bill'}</td><td class="num"><strong>${money(o.refund_due)}</strong></td>
    <td class="right"><button class="btn sm primary" data-refund-pay>Pay out</button></td></tr>`).join('')}</table></div></div>` : '');
const awaitingTile = o => {
  const isQuote = o.status === 'quote', amount = isQuote ? depositDue(o) : balanceOf(o);
  const when = isQuote ? `Advance of ${money(o.total)} · due ${esc(fmtDate(o.pickup_date))}` : o.type === 'sale' ? `Bill · ${esc(fmtHM(String(o.created_at || '').slice(11, 16)))}` : `Balance at pickup · ${esc(fmtDate(o.pickup_date))}`;
  return `<div class="await-tile" data-await="${o.id}">
    <div class="row"><strong class="grow">${o.type === 'sale' ? esc(billNo(o)) : `#${o.id}`}</strong><strong class="await-amt">${money(amount)}</strong></div>
    <div class="await-who">${esc(o.customer_name || o.bill_name || (o.type === 'sale' ? 'Walk-in' : ''))}${o.taken_by ? ` <span class="small muted">· ${esc(o.taken_by)}</span>` : ''}</div>
    <div class="small muted await-items">${esc(o.summary || '')}</div>
    <div class="small muted">${when}</div>
    <div class="row await-acts"><button class="btn sm" data-await-open>Open</button><button class="btn sm primary grow" data-collect>${isQuote ? 'Collect advance' : `Collect ${money(amount)}`}</button></div>
  </div>`;
};
const awaitingCard = d => (d.awaiting?.length || d.estimates?.length ? `<div class="spacer"></div><div class="card"><h2>💳 Waiting at the cashier (${d.awaiting.length + d.estimates.length})</h2>
  <p class="small muted">Estimates become tax invoices, and go to the kitchen, once collected or accepted. Cake orders go to the kitchen once the advance is collected.</p>
  <div class="await-grid">${d.estimates.map(estimateTile).join('')}${d.awaiting.map(awaitingTile).join('')}</div></div>` : '');
// The cashier's home: money only. What is waiting, what goes back, what the drawer holds and what was taken today.
let cashierTimer = null, cashierSeen = '';
async function cashierHome(main, quiet = false) {
  const today = todayStr();
  const d = await api(`/today?date=${today}`);
  const seen = JSON.stringify(d);
  if (quiet && seen === cashierSeen) return;   // nothing new: leave the screen alone
  cashierSeen = seen;
  const toCollect = d.awaiting.reduce((a, o) => a + (o.status === 'quote' ? depositDue(o) : balanceOf(o)), 0) + d.estimates.reduce((a, x) => a + (x.kind === 'normal' ? x.total : 0), 0);
  const waitingCount = d.awaiting.length + d.estimates.length;
  const giveBack = d.refunds_due.reduce((a, o) => a + o.refund_due, 0);
  const pays = d.payments_today, taken = pays.reduce((a, p) => a + p.amount, 0);
  const byMethod = Object.entries(pays.reduce((a, p) => ({ ...a, [p.method]: (a[p.method] || 0) + p.amount }), {})).filter(([, v]) => Math.abs(v) > 0.009);
  const canFix = p => p.amount > 0 && ['cash', 'card', 'upi', 'bank', 'cheque', 'other'].includes(p.method);
  main.innerHTML = `
    <div class="toolbar"><h1>💳 Cashier · ${esc(fmtDate(today))}</h1><span class="grow"></span>
      ${S.day?.mode !== 'open' && S.day?.can_start && has('day.start') ? '<a class="btn primary" href="#/sod">☀️ Start of Day</a>' : ''}</div>
    <div class="drawer-bar card" id="drawer-bar"></div><div class="spacer"></div>
    <div class="grid g4">
      <div class="card kpi"><div class="v">${money(toCollect)}</div><div class="l">To collect now (${waitingCount})</div></div>
      <div class="card kpi"><div class="v">${money(taken)}</div><div class="l">Collected today, after refunds</div></div>
      <div class="card kpi"><div class="v">${money(giveBack)}</div><div class="l">To give back (${d.refunds_due.length})</div></div>
      <div class="card kpi"><div class="l">By payment mode</div>${byMethod.map(([k, v]) => `<div class="row small"><span class="grow">${esc(k.toUpperCase())}</span><strong>${money(v)}</strong></div>`).join('') || '<div class="small muted">Nothing yet</div>'}</div>
    </div>
    ${refundsCard(d)}
    ${awaitingCard(d)}
    ${waitingCount || d.refunds_due.length ? '' : '<div class="spacer"></div><div class="card empty">Nothing is waiting. New bills from the billers appear here.</div>'}
    <div class="spacer"></div>
    <div class="card"><h2>Today's payments (${pays.length})</h2>${pays.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Time</th><th>Bill</th><th>Customer</th><th>Mode</th><th>Taken by</th><th class="num">Amount</th><th></th></tr></thead><tbody>
      ${pays.map(p => `<tr data-pay="${p.id}" data-oid="${p.order_id}"><td>${esc(fmtHM(String(p.created_at || '').slice(11, 16)))}</td><td><strong>${esc(p.invoice_no || `#${p.order_id}`)}</strong></td><td>${esc(p.customer || 'Walk-in')}</td>
        <td>${esc(p.method.toUpperCase())}${p.note ? `<div class="small muted">${esc(p.note)}</div>` : ''}</td><td>${esc(p.taken_by || '')}</td><td class="num">${money(p.amount)}</td>
        <td class="right"><button class="btn sm" data-pay-receipt>🧾 Receipt</button> ${canFix(p) ? '<button class="btn sm" data-pay-fix>✎ Change mode</button>' : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No payments yet today.</p>'}</div>`;
  const go = () => cashierHome(main);
  paintDrawerBar($('#drawer-bar'));
  main.onclick = async e => {
    const rf = e.target.closest('[data-refund-pay]');
    if (rf) return refundOut(d.refunds_due.find(x => x.id === Number(rf.closest('[data-refund]').dataset.refund)), go);
    const rc = e.target.closest('[data-pay-receipt]');
    if (rc) return printOrders([Number(rc.closest('[data-pay]').dataset.oid)], 'receipt');
    const fix = e.target.closest('[data-pay-fix]');
    if (fix) {
      const row = fix.closest('[data-pay]');
      try { if (await payMethodModal(await api(`/orders/${row.dataset.oid}`), Number(row.dataset.pay))) go(); } catch (er) { fail(er); }
      return;
    }
    const b = e.target.closest('button');
    const est = b && e.target.closest('[data-est]');
    if (est) return estimateClick(b, d.estimates.find(x => x.id === Number(est.dataset.est)), go);
    const aw = b && e.target.closest('[data-await]');
    if (!aw) return;
    const o = d.awaiting.find(x => x.id === Number(aw.dataset.await));
    if (b.dataset.awaitOpen !== undefined) return openOrder(o.id, go);
    if (b.dataset.collect !== undefined && await (o.status !== 'quote' ? collectBill(o) : collectAdvance(o))) go();
  };
  // Bills arrive from the billers while the cashier watches this screen.
  clearInterval(cashierTimer);
  cashierTimer = setInterval(() => { if (currentView !== 'today' || !document.body.contains(main)) clearInterval(cashierTimer); else if (S.user && !document.querySelector('.modal-bg')) cashierHome(main, true).catch(() => {}); }, 15_000);
}
// The cashier pays back what is owed to the guest (R24, R34).
function refundOut(o, after) {
  const m = modal({ title: `Give back ${money(o.refund_due)} · #${o.id}`, body: `<div class="form"><label class="field">How<select id="ro-m">${['cash', 'upi', 'card', 'bank', 'other'].map(x => `<option value="${x}">${x.toUpperCase()}</option>`).join('')}</select></label></div>
      <p class="small muted">Cash comes out of the drawer and shows on the Z report.</p>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="ro-go">Paid out</button>' });
  $('#ro-go', m.el).onclick = async () => {
    try { await api(`/orders/${o.id}/refund-out`, { method: 'POST', body: { method: $('#ro-m', m.el).value } }); m.close(); toast('Refund recorded'); after(); } catch (e) { fail(e); }
  };
}
views.today = async main => {
  if (cashierOnly()) return cashierHome(main);
  // R84: a biller's own business, not the shop's.
  const [d, mine] = await Promise.all([api(`/today?date=${todayState.date}`), has('bill.sale') || has('bill.orders') ? api('/my-business').catch(() => null) : null]);
  const counts = { all: d.orders.length, open: 0, ready: 0, fulfilled: 0 };
  d.orders.forEach(o => counts[o.status]++);
  const dueTotal = d.orders.filter(o => o.status !== 'fulfilled').reduce((s, o) => s + Math.max(0, balanceOf(o)), 0);
  const q = todayState.q.toLowerCase();
  const list = d.orders.filter(o => (todayState.filter === 'all' || o.status === todayState.filter)
    && (!todayState.method || o.fulfillment === todayState.method)
    && (!q || `${o.id} ${o.customer_name} ${o.customer_phone} ${o.summary}`.toLowerCase().includes(q)));
  const isToday = todayState.date === todayStr();

  main.innerHTML = `
    <div class="toolbar">
      <h1>${isToday ? "Today's pickups & deliveries" : `Due ${esc(fmtDate(todayState.date))}`}</h1>
      <button class="btn" data-day="-1">‹</button>
      <input type="date" id="td-date" value="${todayState.date}">
      <button class="btn" data-day="1">›</button>
      ${isToday ? '' : '<button class="btn" data-day="0">Today</button>'}
      <button class="btn" id="td-driver">🚚 Driver sheet</button>
      ${S.day?.mode === 'open' ? (can('approve') ? '<a class="btn" href="#/eod">🌙 End of Day</a>' : '') : S.day?.can_start && has('day.start') ? '<a class="btn" href="#/sod">☀️ Start of Day</a>' : ''}
      <a class="btn primary" href="#/pos">+ New sale / order</a>
    </div>
    ${isToday ? '<div class="drawer-bar card" id="drawer-bar"></div><div class="spacer"></div><div id="online-bar"></div>' : ''}
    ${mine ? `<div class="card my-biz"><strong class="my-biz-title">🏆 My business</strong>
      <div class="kpi"><div class="v">${money(mine.day.total)}</div><div class="l">Today · ${mine.day.bills} bill${mine.day.bills === 1 ? '' : 's'}</div></div>
      <div class="kpi"><div class="v">${money(mine.month.total)}</div><div class="l">This month · ${mine.month.bills} bill${mine.month.bills === 1 ? '' : 's'}</div></div></div><div class="spacer"></div>` : ''}
    <div class="grid g4">
      <div class="card kpi"><div class="v">${counts.open}</div><div class="l">Still to prepare</div></div>
      <div class="card kpi"><div class="v">${counts.ready}</div><div class="l">Ready, waiting for pickup</div></div>
      <div class="card kpi"><div class="v">${counts.fulfilled}</div><div class="l">Completed</div></div>
      <div class="card kpi"><div class="v">${money(dueTotal)}</div><div class="l">Balance to collect</div></div>
    </div>
    ${refundsCard(d)}
    ${cakesReadyCard(d)}
    ${awaitingCard(d)}
    <div class="spacer"></div>
    <div class="toolbar">
      <div class="tabs">${['all', 'open', 'ready', 'fulfilled'].map(f => `<button class="tab ${todayState.filter === f ? 'active' : ''}" data-filter="${f}">${f === 'all' ? 'All' : STATUS_LABEL[f]} (${counts[f]})</button>`).join('')}</div>
      <select id="td-method"><option value="">Pickup & delivery</option><option value="pickup" ${todayState.method === 'pickup' ? 'selected' : ''}>Pickup only</option><option value="delivery" ${todayState.method === 'delivery' ? 'selected' : ''}>Delivery only</option></select>
      <input id="td-q" class="grow" placeholder="Search name, phone, order #" value="${esc(todayState.q)}">
      ${list.length ? `<button class="btn" data-bulk="packing">📦 Print packing slips</button><button class="btn" data-bulk="deco">🎂 Print deco tickets</button>` : ''}
    </div>
    <div class="pickups">${list.length ? list.map(o => `
      <div class="pickup card ${o.status}" data-id="${o.id}">
        <div class="pk-time">${esc(o.pickup_window || 'Any time')}<div class="small muted">${o.fulfillment === 'delivery' ? '🚚 Delivery' : '🛍 Pickup'}</div></div>
        <div class="pk-main">
          <div><strong>${esc(o.customer_name || 'Walk-in')}</strong> <span class="muted small">#${o.id} ${esc(o.customer_phone || '')}</span>
            ${o.type === 'wholesale' ? '<span class="badge">Wholesale</span>' : ''} ${o.custom_count ? '<span class="badge custom">🎂 Custom</span>' : ''}</div>
          <div class="small muted pk-sum">${esc(o.summary || '')}</div>
        </div>
        <div class="pk-badges">${badge(o.status)} ${payBadge(o)}${o.storage_spot ? `<div class="small">📍 ${esc(o.storage_spot)}</div>` : ''}</div>
        <div class="pk-acts">
          ${o.stage && o.status === 'open' ? '<span class="muted small">In the kitchen</span>' : o.stage && o.status === 'ready' && !o.cake_settled_at ? '<button class="btn primary" data-act="settle">⚖️ Settlement</button>'
            : o.stage && o.status === 'ready' && balanceOf(o) > 0.009 ? '<span class="muted small">At the cashier</span>' : `${o.status === 'open' ? '<button class="btn" data-act="ready">Ready</button>' : ''}
          ${o.status !== 'fulfilled' ? '<button class="btn primary" data-act="handover">Complete order</button>' : '<span class="muted small">Done ✓</span>'}`}
        </div>
      </div>`).join('') : `<div class="empty card">${d.orders.length ? 'Nothing matches the filter.' : 'No orders due on this day.'}</div>`}
    </div>
    <div class="spacer"></div>
    <div class="muted small">Walk-in sales ${isToday ? 'today' : 'that day'}: ${d.sales.n} · ${money(d.sales.total)} &nbsp;|&nbsp; New orders taken: ${d.taken.n} · ${money(d.taken.total)}</div>`;

  const go = () => views.today(main);
  main.onclick = async e => {
    const rf = e.target.closest('[data-refund-pay]');
    if (rf) return refundOut(d.refunds_due.find(x => x.id === Number(rf.closest('[data-refund]').dataset.refund)), go);
    const cs = e.target.closest('[data-cake-settle]');
    if (cs) { try { if (await settleCake(await api(`/orders/${cs.dataset.cakeSettle}`))) go(); } catch (er) { fail(er); } return; }
    const b = e.target.closest('button, .pickup');
    if (!b) return;
    if (b.dataset.day !== undefined) { todayState.date = b.dataset.day === '0' ? todayStr() : addDays(todayState.date, Number(b.dataset.day)); return go(); }
    if (b.dataset.filter) { todayState.filter = b.dataset.filter; return go(); }
    if (b.dataset.bulk) return printOrders(list.map(o => o.id), b.dataset.bulk);
    const est = e.target.closest('[data-est]');
    if (est) return estimateClick(b, d.estimates.find(x => x.id === Number(est.dataset.est)), go);
    const aw = e.target.closest('[data-await]');
    if (aw) {
      const o = d.awaiting.find(x => x.id === Number(aw.dataset.await));
      if (b.dataset.awaitOpen !== undefined) return openOrder(o.id, go);
      if (b.dataset.collect !== undefined) { if (await (o.status !== 'quote' ? collectBill(o) : collectAdvance(o))) go(); }
      return;
    }
    const card = e.target.closest('.pickup');
    if (!card) return;
    const o = d.orders.find(x => x.id === Number(card.dataset.id));
    if (b.dataset.act === 'ready') { if (await markReady(o)) go(); return; }
    if (b.dataset.act === 'handover') { if (await handOver(o)) go(); return; }
    if (b.dataset.act === 'settle') { try { if (await settleCake(await api(`/orders/${o.id}`))) go(); } catch (er) { fail(er); } return; }
    openOrder(o.id, go);
  };
  $('#td-date').onchange = e => { todayState.date = e.target.value || todayStr(); go(); };
  $('#td-driver').onclick = () => driverSheet(todayState.date);
  paintDrawerBar($('#drawer-bar'));
  if (isToday) api('/orders?status=quote').then(qs => {
    const online = qs.filter(o => o.channel === 'shop');
    const el = $('#online-bar');
    if (el && online.length) el.innerHTML = `<div class="card notice">🌐 <strong>${online.length} online order${online.length > 1 ? 's' : ''}</strong> waiting for payment —
      check the money arrived, then open the order and press “Mark paid”. <a href="#/orders" id="ob-go">See quotes</a></div><div class="spacer"></div>`;
    $('#ob-go')?.addEventListener('click', () => { ordState.scope = 'quote'; });
  }).catch(() => {});
  $('#td-method').onchange = e => { todayState.method = e.target.value; go(); };
  let t;
  $('#td-q').oninput = e => { clearTimeout(t); t = setTimeout(() => { todayState.q = e.target.value; go().then(() => { const i = $('#td-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 250); };
};

// ---------- View: POS / order entry ----------
const freshCart = () => ({
  mode: 'sale', tab: null, lines: [], customer: null, discount: { code: null, pct: 0, name: '', ref: '' }, rewards: 0,
  fulfillment: 'pickup', pickup_date: addDays(todayStr(), 1), pickup_window: '', address: '', delivery_charge: 0, notes: '',
  extra: { pax: '', served_by: '', platform: '', platform_order_no: '', tip: '', tip_method: 'cash' }, offer: null,
});
let cart = freshCart();
let posCat = 'All', posQ = '';
let lineKey = 0;

// The GST rate of a cart line: its product's or cake template's own rate, else the shop default (the server re-checks).
function gstRateOf(l) {
  const def = Number(S.settings.tax_rate) || 0;
  if (l.details?.kind === 'cake') return S.cake.templates.find(t => t.id === Number(l.details.template_id))?.gst_rate ?? def;
  const p = l.product_id && (S.products.find(x => x.id === l.product_id) || S.allProducts?.find(x => x.id === l.product_id));
  return p?.gst_rate ?? def;
}
const WA_LABEL = { confirmed: 'Order confirmed', payment_link: 'Payment link', paid: 'Payment received', ready: 'Ready', reminder: 'Reminder' };
// Expiry warning for a product: expired stock first, then what expires today.
const expiryBadge = p => (p.expired_qty > 0 ? `<span class="badge due" title="Past best-before: sell or waste">⚠ ${p.expired_qty} expired</span>`
  : p.expiring_today > 0 ? `<span class="badge open" title="Best-before is today">${p.expiring_today} expire today</span>` : '');
// "GST 5%: ₹12 · GST 18%: ₹9" from an order's items. When prices include GST it is shown as "Incl. GST".
const gstWord = o => (o.tax_inclusive ? 'Incl. GST' : 'GST');
const pricesInclTax = () => S.settings.prices_include_tax === '1';
function gstBreakdown(o) {
  const by = new Map();
  for (const i of o.items || []) if (i.tax_amount) by.set(i.tax_rate, round2((by.get(i.tax_rate) || 0) + i.tax_amount));
  return [...by.entries()].sort((a, b) => a[0] - b[0]);
}
const GST_CHOICES = [0, 5, 12, 18, 28];
const gstSelect = (name, value, idAttr = '') => `<select ${idAttr || `name="${name}"`}><option value="">Shop default (${esc(S.settings.tax_rate)}%)</option>
  ${GST_CHOICES.map(r => `<option value="${r}" ${value !== null && value !== undefined && value !== '' && Number(value) === r ? 'selected' : ''}>${r}%</option>`).join('')}</select>`;

// A non-chargeable (NC) line keeps its menu price on screen but is billed at 0.
const linePrice = l => (l.nc ? 0 : l.unit_price);
function cartTotals() {
  const sub = round2(billLines().reduce((s, l) => s + l.qty * linePrice(l), 0));
  // The server works out buy-get and automatic offers; /offers/check tells the till what it will give.
  const off = cart.offer && cart.offer.value > 0 && (cart.offer.code === cart.discount.code || (!cart.discount.code && cart.offer.auto)) ? cart.offer : null;
  const manual = off ? Math.min(sub, off.value) : cart.discount.code ? codeAmount(cart.discount, sub) : 0;
  const loyal = cart.rewards * loyalty().rewardValue;
  const disc = Math.min(sub, round2(manual + loyal));
  const incl = pricesInclTax();
  const tax = round2(billLines().reduce((s, l) => {
    const v = l.qty * linePrice(l), net = v - (sub ? disc * v / sub : 0), r = gstRateOf(l);
    return s + (incl ? net * r / (100 + r) : net * r / 100);
  }, 0));
  const dc = cart.mode === 'order' && cart.fulfillment === 'delivery' ? round2(cart.delivery_charge) : 0;
  const exact = round2(sub - disc + (incl ? 0 : tax) + dc);
  const ro = round2(Math.round(exact) - exact);   // R28
  return { sub, manual, loyal, disc, tax, dc, incl, ro, total: round2(exact + ro), offer: off };
}

function addLine(line) {
  if (line.product_id && (!line.details || line.details.kind === 'choice')) {
    const key = JSON.stringify(line.details || null);
    const same = cart.lines.find(l => l.product_id === line.product_id && JSON.stringify(l.details || null) === key && l.unit_price === line.unit_price);
    if (same) { same.qty += line.qty; return; }
  }
  cart.lines.push({ ...line, key: ++lineKey });
}

views.pos = async main => {
  [S.products, S.discountCodes, S.counters, S.held] = await Promise.all([api('/products'), api('/discount-codes').catch(() => []), api('/kitchen-counters').catch(() => []), api('/held-carts').catch(() => [])]);
  if (!featureOn('bundles')) S.products = S.products.filter(p => p.kind !== 'bundle');
  // Another till may have added to, billed or cancelled the table since.
  if (cart.tab) cart.tab = await api(`/tabs/${cart.tab.id}`).then(t => (t.status === 'open' ? t : null)).catch(() => null);
  const cats = ['All', ...new Set(S.products.map(p => p.category))];
  const noBilling = !has('bill.sale') && !has('bill.tables') && !has('bill.orders');
  main.innerHTML = `<div class="pos">
    <div class="pos-bill">
      <input id="pos-q" placeholder="Code or name, e.g. 101 ↵" value="${esc(posQ)}" autocomplete="off">
      <div class="card cart" id="pos-cart"></div>
    </div>
    <div class="pos-products">
      ${noBilling ? `<div class="card notice">${can('admin') ? 'Admins don’t record sales.' : 'You don’t have billing rights.'} You can look things up here; a biller signs in to bill.</div>` : ''}
      <div class="tabs" id="pos-cats">${cats.map(c => `<button class="tab ${c === posCat ? 'active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <div class="products-grid" id="pos-grid"></div>
    </div>
  </div>`;

  const paintGrid = () => {
    const q = posQ.toLowerCase();
    // A number searches short codes (across all categories); words search names.
    const isCode = /^\d+$/.test(q);
    const list = S.products.filter(p => !p.wholesale_only && (isCode ? String(p.code ?? '').startsWith(q)
      : (posCat === 'All' || p.category === posCat) && (!q || p.name.toLowerCase().includes(q))));
    if (isCode) list.sort((a, b) => (String(a.code) === q ? -1 : 0) - (String(b.code) === q ? -1 : 0) || a.code - b.code);
    // The custom cake builder sits with the cakes: under All and Party Cakes, or when a search matches it.
    const cakeTile = !moduleOn('cakes') ? false : q ? 'custom cake'.includes(q) : posCat === 'All' || /party cakes?/i.test(posCat);
    $('#pos-grid').innerHTML = (cakeTile ? `<button class="product-tile cake-tile" data-cake>
        <span class="name">🎂 Custom cake</span><span class="stock" title="Flavour, weight, design, delivery">Flavour, weight, design, delivery…</span><span class="price">New order</span></button>` : '') +
      list.map(p => {
        if (p.kind === 'bundle') {
          const rule = p.bundle?.groups?.map(g => g.name).join(' + ') || '';
          return `<button class="product-tile bundle-tile" data-pid="${p.id}">
            <span class="name">${p.code != null ? `<span class="pcode">${p.code}</span> ` : ''}🧺 ${esc(p.name)}</span><span class="stock" title="${esc(rule)}">${esc(rule)}</span>
            <span class="price">${p.bundle?.price_mode === 'fixed' ? money(p.price) : 'Choose'}</span></button>`;
        }
        if (p.variations?.length) return `<button class="product-tile" data-pid="${p.id}">
          <span class="name">${p.code != null ? `<span class="pcode">${p.code}</span> ` : ''}${foodDot(p)}${esc(p.name)}</span><span class="stock">${esc(p.variations.map(v => v.name).join(' · '))}</span>
          <span class="price">from ${money(Math.min(...p.variations.map(v => v.price)))}</span></button>`;
        const low = p.track_stock && p.stock <= p.low_stock;
        return `<button class="product-tile ${p.track_stock && p.stock <= 0 ? 'out' : ''}" data-pid="${p.id}">
          <span class="name">${p.code != null ? `<span class="pcode">${p.code}</span> ` : ''}${foodDot(p)}${esc(p.name)}</span>
          ${p.track_stock ? `<span class="stock ${low ? 'low' : ''}" title="${p.stock} in stock">${p.expired_qty > 0 ? `${p.stock} · ⚠ ${p.expired_qty} expired` : p.expiring_today > 0 ? `${p.stock} · ${p.expiring_today} exp. today` : `${p.stock} in stock`}</span>` : '<span class="stock">Made to order</span>'}
          ${p.addons?.length ? '<span class="stock">+ add-ons</span>' : ''}<span class="price">${money(p.price)}${p.by_weight ? '/kg' : ''}</span></button>`;
      }).join('');
  };
  paintGrid();
  paintCart();

  $('#pos-cats').onclick = e => {
    const b = e.target.closest('[data-cat]'); if (!b) return;
    posCat = b.dataset.cat; $$('#pos-cats .tab').forEach(t => t.classList.toggle('active', t === b)); paintGrid();
  };
  $('#pos-q').oninput = e => { posQ = e.target.value; paintGrid(); };
  // Type a short code and press Enter: the item goes in the cart and the box clears for the next code.
  $('#pos-q').onkeydown = async e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = posQ.trim();
    const p = /^\d+$/.test(q) ? S.products.find(x => !x.wholesale_only && String(x.code) === q) : null;
    if (!p) return q && /^\d+$/.test(q) && toast(`No item with code ${q}`, true);
    posQ = ''; e.target.value = ''; paintGrid();
    await addProduct(p);
    $('#pos-q')?.focus();
  };
  $('#pos-grid').onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.cake !== undefined) { location.hash = '#/cakeorder'; return; }
    await addProduct(S.products.find(x => x.id === Number(b.dataset.pid)));
  };
  async function addProduct(p) {
    if (p.kind === 'bundle') {
      const line = await bundlePicker(p);
      if (!line) return;
      addLine(line);
      return paintCart();
    }
    if (p.variations?.length || p.addons?.length) {
      const line = await choicePicker(p);
      if (!line) return;
      addLine({ ...line, qty: 1 });
      return paintCart();
    }
    if (p.by_weight) {
      const kg = await weightBox(p);
      if (!kg) return;
      cart.lines.push({ product_id: p.id, name: p.name, qty: kg, unit_price: p.price, key: ++lineKey });
      return paintCart();
    }
    addLine({ product_id: p.id, name: p.name, qty: 1, unit_price: p.price });
    paintCart();
  }
};

// R78: choose the variation and the add-ons. Resolves to a bill line without its quantity, or null.
function choicePicker(p, existing) {
  return new Promise(resolve => {
    let out = null, variation = existing?.details?.variation || (p.variations.length === 1 ? p.variations[0].name : null);
    const ticked = new Set((existing?.details?.addons || []).map(a => a.name));
    const build = () => {
      const v = p.variations.find(x => x.name === variation), addons = p.addons.filter(a => ticked.has(a.name)), base = v ? v.price : p.price;
      return { product_id: p.id, name: v ? `${p.name} (${v.name})` : p.name, unit_price: round2(base + addons.reduce((s, a) => s + a.price, 0)), details: { kind: 'choice', variation: v?.name || null, base, addons } };
    };
    const m = modal({
      title: p.name,
      body: `${p.food_type ? `<p class="small muted">${foodDot(p)}${esc(p.food_type)}</p>` : ''}
        ${p.variations.length ? `<h3>Choose one</h3><div class="opt-grid">${p.variations.map(v => `<button type="button" class="opt ${v.name === variation ? 'sel' : ''}" data-v="${esc(v.name)}"><strong>${esc(v.name)}</strong><span class="p">${money(v.price)}</span></button>`).join('')}</div>` : ''}
        ${p.addons.length ? `<h3>Add-ons</h3><div class="chips">${p.addons.map(a => `<label class="check chip"><input type="checkbox" data-a="${esc(a.name)}" ${ticked.has(a.name) ? 'checked' : ''}> ${esc(a.name)} <span class="muted">+${money(a.price)}</span></label>`).join('')}</div>` : ''}`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="cp-ok"></button>`,
      onClose: () => resolve(out),
    });
    const paint = () => { $('#cp-ok', m.el).textContent = `${existing ? 'Save' : 'Add to bill'}${!p.variations.length || variation ? ` · ${money(build().unit_price)}` : ''}`; };
    const done = () => {
      if (p.variations.length && !variation) return toast('Choose one first', true);
      out = build(); m.close();
    };
    m.el.addEventListener('click', e => {
      const b = e.target.closest('[data-v]');
      if (!b) return;
      variation = b.dataset.v;
      $$('[data-v]', m.el).forEach(x => x.classList.toggle('sel', x === b));
      paint();
      if (!p.addons.length) done();   // nothing more to ask, so the one tap adds it
    });
    m.el.addEventListener('change', e => {
      if (!e.target.dataset.a) return;
      if (e.target.checked) ticked.add(e.target.dataset.a); else ticked.delete(e.target.dataset.a);
      paint();
    });
    $('#cp-ok', m.el).onclick = done;
    paint();
  });
}

const isWeighed = l => !!(l.product_id && S.products?.find(x => x.id === l.product_id)?.by_weight);
const fmtKg = kg => `${Number(kg).toFixed(3)} kg`;
// The weight of a loose item: quick weights, or typed in grams or kg. Resolves to kg (3 decimals), or null.
function weightBox(p, current) {
  return new Promise(resolve => {
    let out = null, unit = 'g';
    const m = modal({
      title: `${p.name} · ${money(p.price)}/kg`,
      body: `<div class="pay-methods">${[[0.1, '100 g'], [0.25, '250 g'], [0.5, '500 g'], [1, '1 kg']].map(([kg, l]) => `<button type="button" class="opt" data-kg="${kg}">${l}<br><span class="small muted">${money(round2(kg * p.price))}</span></button>`).join('')}</div>
        <div class="spacer"></div><div class="row"><input id="wb-v" class="grow" type="number" min="0" step="any" inputmode="decimal" placeholder="Weight" value="${current ? round2(current * 1000) : ''}">
          <div class="seg"><button type="button" class="on" data-unit="g">g</button><button type="button" data-unit="kg">kg</button></div></div>
        <p class="small muted" id="wb-amt"></p>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="wb-ok">Add</button>`,
      onClose: () => resolve(out),
    });
    const kg = () => { const v = Number($('#wb-v', m.el).value); return v > 0 ? Math.round((unit === 'g' ? v / 1000 : v) * 1000) / 1000 : 0; };
    const paint = () => { const k = kg(); $('#wb-amt', m.el).textContent = k ? `${fmtKg(k)} · ${money(round2(k * p.price))}` : ''; };
    const done = k => { if (!(k > 0)) return toast('Enter the weight', true); out = k; m.close(); };
    m.el.addEventListener('click', e => {
      const q = e.target.closest('[data-kg]'); if (q) return done(Number(q.dataset.kg));
      const u = e.target.closest('[data-unit]');
      if (u) { unit = u.dataset.unit; $$('[data-unit]', m.el).forEach(b => b.classList.toggle('on', b === u)); paint(); }
    });
    $('#wb-v', m.el).oninput = paint;
    $('#wb-v', m.el).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); done(kg()); } };
    $('#wb-ok', m.el).onclick = () => done(kg());
    setTimeout(() => $('#wb-v', m.el).focus(), 30);
    paint();
  });
}

// ----- Live kitchen and dine-in tables -----
const kitchenCats = () => new Set((S.counters || []).filter(c => c.active).flatMap(c => c.categories.map(x => x.toLowerCase())));
const isKitchenLine = l => {
  const p = l.product_id && S.products?.find(x => x.id === l.product_id);
  return !!p && kitchenCats().has(String(p.category).toLowerCase());
};
// The lines on the bill: at a table, what was already sent plus the new ones.
const billLines = () => [...(cart.mode === 'table' && cart.tab ? cart.tab.items.filter(i => !i.void) : []), ...cart.lines];
const tableChip = () => (cart.tab ? `<div class="cust-chip"><div><strong>🍽 Table ${esc(cart.tab.label)}</strong>
    <div class="small muted">Open since ${esc(fmtHM(cart.tab.opened_at.slice(11, 16)))} · ${money(cart.tab.subtotal)} sent</div></div>
    <div class="row"><button class="btn sm" data-act="table">Change</button><button class="btn sm danger" data-act="voidtab">Cancel table</button></div></div>`
  : '<button class="btn block" data-act="table">🍽 Choose or open a table</button>');
const sentLinesHtml = () => (cart.tab?.items || []).filter(i => !i.void).map(i => `
  <div class="cart-line sent"><div><div class="nm">${esc(i.name)}</div>${i.details ? `<div class="small muted">${esc(cakeSummary(i.details))}</div>` : ''}
    ${i.note ? `<div class="small muted">↳ ${esc(i.note)}</div>` : ''}<div class="small muted">✓ Sent · round ${i.round}</div></div>
    <div class="qty"><span>${fmtQty(i.qty)}</span><button data-voiditem="${i.id}" title="Cancel this item (manager)" aria-label="Cancel ${esc(i.name)}">✕</button></div>
    <div class="right"><strong>${money(i.qty * i.unit_price)}</strong></div></div>`).join('')
  + (cart.lines.length && cart.tab?.items.some(i => !i.void) ? '<div class="small muted sent-sep">New, not sent yet</div>' : '');

// One line of text, e.g. a kitchen note or a reason. Resolves to the text, or null if closed.
function textBox({ title, label, value = '', placeholder = '', ok = 'Save', required = false }) {
  return new Promise(resolve => {
    let out = null;
    const m = modal({
      title, body: `<label class="field">${esc(label)}<input id="tx-v" maxlength="120" value="${esc(value)}" placeholder="${esc(placeholder)}"></label>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="tx-ok">${esc(ok)}</button>`,
      onClose: () => resolve(out),
    });
    const done = () => {
      const v = $('#tx-v', m.el).value.trim();
      if (required && !v) return toast(`Enter the ${label.toLowerCase()}`, true);
      out = v; m.close();
    };
    $('#tx-ok', m.el).onclick = done;
    $('#tx-v', m.el).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); done(); } };
    setTimeout(() => $('#tx-v', m.el).focus(), 30);
  });
}

// Open tables at this outlet, or open a new one. Resolves to the table, or null.
async function pickTable() {
  let tabs;
  try { tabs = await api('/tabs'); } catch (e) { fail(e); return null; }
  tabs.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  return new Promise(resolve => {
    let out = null;
    const m = modal({
      title: 'Tables',
      body: `${tabs.length ? `<div class="pay-methods">${tabs.map(t => `<button class="opt ${t.id === cart.tab?.id ? 'sel' : ''}" data-tid="${t.id}">🍽 <strong>${esc(t.label)}</strong><br>
          <span class="small muted">${t.item_count} item${t.item_count === 1 ? '' : 's'} · ${money(t.subtotal)} · since ${esc(fmtHM(t.opened_at.slice(11, 16)))}</span></button>`).join('')}</div>`
        : '<div class="empty">No tables are open.</div>'}
        <div class="spacer"></div><div class="row"><input id="tb-label" class="grow" maxlength="20" placeholder="New table, e.g. T4"><button class="btn primary" id="tb-open">Open table</button></div>`,
      onClose: () => resolve(out),
    });
    m.el.addEventListener('click', async e => {
      const b = e.target.closest('[data-tid]'); if (!b) return;
      try { out = await api(`/tabs/${b.dataset.tid}`); m.close(); } catch (er) { fail(er); }
    });
    const open = async () => {
      try { out = await api('/tabs', { method: 'POST', body: { label: $('#tb-label', m.el).value, taken_by: staff() } }); m.close(); } catch (er) { fail(er); }
    };
    $('#tb-open', m.el).onclick = open;
    $('#tb-label', m.el).onkeydown = e => { if (e.key === 'Enter') open(); };
    setTimeout(() => $('#tb-label', m.el).focus(), 30);
  });
}

const printKots = kots => { if (kots.length) printHtml(kots.map(k => kotHtml(k)).join('')); };
// Send the new lines to the table: the kitchen gets KOTs for its items. True when sent.
async function sendRound() {
  try {
    const r = await api(`/tabs/${cart.tab.id}/items`, { method: 'POST', body: { items: cartItems(), taken_by: staff() } });
    cart.tab = r.tab; cart.lines = [];
    paintCart();
    toast(r.kots.length ? `Sent to the kitchen: KOT ${r.kots.map(k => k.kot_no).join(', ')}` : `Added to table ${r.tab.label}`);
    printKots(r.kots);
    return true;
  } catch (e) { fail(e); return false; }
}
async function voidTabItem(itemId) {
  const it = cart.tab.items.find(i => i.id === itemId);
  const reason = await textBox({ title: `Cancel ${it.name}`, label: 'Reason', placeholder: 'e.g. Guest changed the order', ok: 'Continue', required: true });
  if (!reason) return;
  const pin = has('bill.cancel_kot') ? '' : await askManager([`Cancel ${fmtQty(it.qty)} × ${it.name} on table ${cart.tab.label}: ${reason}`], { title: 'Manager approval', action: 'Cancel item' });
  if (!pin && !has('bill.cancel_kot')) return;
  try {
    const r = await api(`/tabs/${cart.tab.id}/items/${itemId}/void`, { method: 'POST', body: { reason, override_pin: pin, taken_by: staff() } });
    cart.tab = r.tab; paintCart();
    toast(`${it.name} cancelled`);
    printKots(r.kots);
  } catch (e) { fail(e); }
}
async function voidTab() {
  const t = cart.tab, has = t.items.some(i => !i.void);
  let body = { taken_by: staff() };
  if (has) {
    const reason = await textBox({ title: `Cancel table ${t.label}`, label: 'Reason', placeholder: 'e.g. Guests left', ok: 'Continue', required: true });
    if (!reason) return;
    const pin = has('bill.cancel_table') ? '' : await askManager([`Cancel table ${t.label} with ${money(t.subtotal)} on it: ${reason}`], { title: 'Manager approval', action: 'Cancel table' });
    if (!pin && !has('bill.cancel_table')) return;
    body = { ...body, reason, override_pin: pin };
  } else if (!(await confirmBox(`Close table ${t.label}? Nothing is on it.`, 'Close table'))) return;
  try {
    const r = await api(`/tabs/${t.id}/void`, { method: 'POST', body });
    cart.tab = null; paintCart();
    toast(`Table ${t.label} cancelled`);
    printKots(r.kots);
  } catch (e) { fail(e); }
}

// Hold: park the cart on the server (any till of this shop can resume it) and start a new one.
async function holdCart() {
  const label = await textBox({ title: 'Hold this bill', label: 'Name or note to find it again', value: cart.customer?.name || '', placeholder: 'e.g. Blue shirt, Table by the window' });
  if (label === null) return;
  try {
    const held = await api('/held-carts', { method: 'POST', body: { label, cart, total: cartTotals().total } });
    cart = freshCart(); S.held = await api('/held-carts');
    toast(`Bill held: ${held.label}`);
  } catch (e) { toast(e.message, true); }
}
async function heldCartsModal() {
  try { S.held = await api('/held-carts'); } catch (e) { return toast(e.message, true); }
  if (!S.held.length) { paintCart(); return toast('No bills on hold'); }
  const m = modal({ title: 'Bills on hold', wide: true, body: `<table class="table"><tr><th>Name</th><th>Items</th><th>Total</th><th>Held</th><th></th></tr>${S.held.map(x => `<tr>
      <td><strong>${esc(x.label)}</strong></td><td>${x.items}</td><td>${money(x.total)}</td><td class="small muted">${esc(String(x.held_at).slice(11, 16))} · ${esc(x.held_by || '')}</td>
      <td class="right"><button class="btn sm primary" data-resume="${x.id}">Resume</button> <button class="btn sm danger" data-drop="${x.id}">Delete</button></td></tr>`).join('')}</table>` });
  m.el.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.resume) {
        if (cart.lines.length && !(await confirmBox('The cart has items. Replace them with the held bill? (Hold the current one first to keep it.)', 'Replace', true))) return;
        const held = await api(`/held-carts/${b.dataset.resume}/resume`, { method: 'POST' });
        cart = { ...freshCart(), ...held.cart, tab: null };
        for (const l of cart.lines) l.key = ++lineKey;
        m.close(); toast(`Resumed: ${held.label}`);
      } else if (b.dataset.drop) {
        const reason = await askReason('Delete this held bill?', 'Why is it deleted?', 'Delete');
        if (!reason) return;
        await api(`/held-carts/${b.dataset.drop}`, { method: 'DELETE', body: { reason } });
        m.close();
      } else return;
      S.held = await api('/held-carts'); paintCart();
    } catch (e) { toast(e.message, true); }
  };
}

function paintCart() {
  const el = $('#pos-cart');
  if (!el) return;
  const t = cartTotals();
  const c = cart.customer;
  const L = loyalty();
  const maxRewards = c?.loyalty_member && L.enabled && L.rewardPoints ? Math.floor(c.loyalty_points / L.rewardPoints) : 0;
  if (cart.rewards > maxRewards) cart.rewards = maxRewards;
  const isOrder = cart.mode === 'order';
  const isTable = cart.mode === 'table';
  const hasItems = billLines().length > 0;

  // R77: a redraw keeps your place in a long bill, and a new item comes into view.
  const scrolled = $('.cart-lines', el)?.scrollTop ?? 0, grew = cart.lines.length > Number(el.dataset.lines || 0);
  el.innerHTML = `
    <div class="cart-head">
      <div class="seg"><button class="${cart.mode === 'sale' ? 'on' : ''}" data-mode="sale">Walk-in sale</button>${featureOn('tables') || isTable ? `<button class="${isTable ? 'on' : ''}" data-mode="table">🍽 Table</button>` : ''}<button class="${isOrder ? 'on' : ''}" data-mode="order">Future order</button></div>
      ${isTable ? tableChip() : ''}
      ${c ? `<div class="cust-chip">
          <div><strong>${esc(c.name)}</strong> <span class="muted small">${esc(c.phone || '')}</span>
            ${c.loyalty_member ? `<div class="small loyal-txt">★ ${c.loyalty_points} points${maxRewards ? ` · ${maxRewards} reward${maxRewards > 1 ? 's' : ''} available` : ''}</div>` : ''}</div>
          <div class="row">${!c.loyalty_member && L.enabled ? '<button class="btn sm" data-act="join">★ Join loyalty</button>' : ''}<button class="btn sm" data-act="cust">Change</button><button class="btn sm" data-act="nocust">✕</button></div>
        </div>` : `<button class="btn block" data-act="cust">👤 ${isOrder ? 'Choose customer (required)' : 'Add customer (optional)'}</button>`}
      ${isOrder ? `
        <div class="seg"><button class="${cart.fulfillment === 'pickup' ? 'on' : ''}" data-ful="pickup">🛍 Pickup</button><button class="${cart.fulfillment === 'delivery' ? 'on' : ''}" data-ful="delivery">🚚 Delivery</button></div>
        <div class="row">
          <input type="date" id="ct-date" class="grow" value="${esc(cart.pickup_date)}" min="${todayStr()}">
          <select id="ct-win" class="grow"><option value="">Any time</option>${windows().map(w => `<option ${w === cart.pickup_window ? 'selected' : ''}>${esc(w)}</option>`).join('')}</select>
        </div>
        ${cart.fulfillment === 'delivery' ? `
          <input id="ct-addr" placeholder="Delivery address" value="${esc(cart.address)}">
          <select id="ct-dc"><option value="0">No delivery charge</option>${deliveryCharges().map(d => `<option value="${d.amount}" ${Number(cart.delivery_charge) === d.amount ? 'selected' : ''}>${esc(d.label)} · ${money(d.amount)}</option>`).join('')}</select>` : ''}
        <input id="ct-notes" placeholder="Order notes (optional)" value="${esc(cart.notes)}">
        <div id="ct-rules"></div>` : ''}
    </div>
    <div class="cart-lines">${isTable ? sentLinesHtml() : ''}${cart.lines.length ? cart.lines.map(l => `
      <div class="cart-line" data-key="${l.key}">
        <div><div class="nm">${esc(l.name)}</div>
          ${l.details && cakeSummary(l.details) ? `<div class="small muted">${esc(cakeSummary(l.details))}</div>` : ''}${l.details?.kind === 'bundle' ? '<button class="link small" data-act="editbundle">Change choices</button>' : ''}
          <div class="ln-meta"><span class="small muted">${money(l.unit_price)}${isWeighed(l) ? '/kg' : ' each'}</span>${l.details?.kind === 'choice' ? '<button class="link small" data-act="editchoice">Change</button>' : ''}${!isOrder ? `<button class="link small ${l.nc ? 'warn-text' : ''}" data-act="nc">${l.nc ? `🆓 No charge: ${esc(l.nc)}` : '🆓 NC'}</button> ` : ''}${isKitchenLine(l) ? `<button class="link small" data-act="note">${l.note ? `↳ ${esc(l.note)}` : '✎ Kitchen note'}</button>` : ''}</div></div>
        <div class="qty">${isWeighed(l) ? `<button class="qty-n" data-act="qty" title="Change the weight">${fmtKg(l.qty)}</button>`
          : `<button data-act="dec">−</button><button class="qty-n" data-act="qty" title="Type the quantity">${l.qty}</button><button data-act="inc">+</button>`}</div>
        <div class="right">${l.nc ? `<s class="muted small">${money(l.qty * l.unit_price)}</s><br><strong>${money(0)}</strong>` : `<strong>${money(l.qty * l.unit_price)}</strong>`}</div>
      </div>`).join('') : hasItems ? '' : '<div class="empty">Tap products to add them</div>'}</div>
    <div class="cart-foot">
      <div class="row small">
        <button class="btn sm ${cart.discount.code ? 'primary' : ''}" data-act="disc">🏷 ${cart.discount.code ? `${esc(cart.discount.code)}: −${money(t.manual)}` : 'Discount'}</button>
        ${!isOrder ? `<button class="btn sm" data-act="due" ${hasItems ? '' : 'disabled'}>🧾 Due bill</button>
          <button class="btn sm" data-act="comp" ${hasItems ? '' : 'disabled'}>🎁 Complimentary</button>
          ${S.settings.feature_bill_extras === '1' ? `<button class="btn sm ${extrasText() ? 'primary' : ''}" data-act="extras">👪 ${esc(extrasText() || 'Pax · waiter · tip · online')}</button>` : ''}` : ''}
        ${maxRewards ? `<button class="btn sm ${cart.rewards ? 'primary' : ''}" data-act="reward">★ ${cart.rewards ? `Using ${cart.rewards} reward${cart.rewards > 1 ? 's' : ''}` : `Use reward (−${money(L.rewardValue)})`}</button>` : ''}
      </div>
      <div class="totals">
        <div><span>Subtotal</span><span>${money(t.sub)}</span></div>
        ${t.disc ? `<div><span>${t.offer && !cart.discount.code ? `🎁 ${esc(t.offer.name)}` : 'Discount'}</span><span>−${money(t.disc)}</span></div>` : ''}
        ${Number(cart.extra.tip) > 0 && !isOrder ? `<div class="small muted"><span>Tip (not in the bill)</span><span>${money(Number(cart.extra.tip))}</span></div>` : ''}
        ${t.incl ? '' : `<div><span>GST</span><span>${money(t.tax)}</span></div>`}
        ${t.dc ? `<div><span>Delivery</span><span>${money(t.dc)}</span></div>` : ''}
        ${t.ro ? `<div class="small muted"><span>Round off</span><span>${t.ro > 0 ? '+' : '−'}${money(Math.abs(t.ro))}</span></div>` : ''}
        <div class="grand"><span>Total</span><span>${money(t.total)}</span></div>
        ${t.incl ? `<div class="small muted"><span>Includes GST</span><span>${money(t.tax)}</span></div>` : ''}
      </div>
      <div class="row">
        <button class="btn" data-act="clear" ${cart.lines.length ? '' : 'disabled'}>Clear</button>
        ${!isTable ? `<button class="btn" data-act="hold" ${cart.lines.length ? '' : 'disabled'} title="Park this bill and serve the next customer">⏸ Hold</button>` : ''}
        <button class="btn ${S.held?.length ? 'primary' : ''}" data-act="held" title="Bills on hold at this shop">📋 Held${S.held?.length ? ` (${S.held.length})` : ''}</button>
        ${isOrder ? `<button class="btn" data-act="quote" ${cart.lines.length ? '' : 'disabled'}>Save quote</button>` : ''}
        ${isTable ? `<button class="btn" data-act="send" ${cart.lines.length && cart.tab ? '' : 'disabled'}>🍳 Send to kitchen</button>` : ''}
        <button class="btn primary big grow" data-act="checkout" ${hasItems ? '' : 'disabled'}>${!has('bill.collect') ? `Send to cashier · ${money(t.total)}` : isOrder ? 'Place order' : isTable ? `Bill ${money(t.total)}` : `Charge ${money(t.total)}`}</button>
      </div>
    </div>`;
  const billList = $('.cart-lines', el);
  billList.scrollTop = grew ? billList.scrollHeight : scrolled;
  el.dataset.lines = cart.lines.length;

  el.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    const lineEl = e.target.closest('.cart-line');
    const line = lineEl && cart.lines.find(l => l.key === Number(lineEl.dataset.key));
    if (b.dataset.mode) {
      if (cart.replaces_estimate && b.dataset.mode !== 'sale') return toast('This estimate came back from the cashier: it goes out again as a walk-in bill', true);
      cart.mode = b.dataset.mode; return paintCart();
    }
    if (b.dataset.voiditem) return voidTabItem(Number(b.dataset.voiditem));
    if (b.dataset.ful) { cart.fulfillment = b.dataset.ful; if (b.dataset.ful === 'delivery' && !cart.address) cart.address = cart.customer?.address || ''; return paintCart(); }
    switch (b.dataset.act) {
      case 'inc': line.qty++; break;
      case 'qty': {
        if (isWeighed(line)) {
          const kg = await weightBox(S.products.find(x => x.id === line.product_id), line.qty);
          if (kg) line.qty = kg;
          break;
        }
        const v = await textBox({ title: line.name, label: 'Quantity', value: String(line.qty), ok: 'Set' });
        const n = Math.round(Number(v));
        if (v !== null && n > 0) line.qty = n;
        else if (v !== null && v.trim() !== '') toast('Enter a whole number above 0', true);
        break;
      }
      case 'dec': line.qty--; if (line.qty <= 0) cart.lines = cart.lines.filter(l => l !== line); break;
      case 'editbundle': {
        const bp = S.products.find(p => p.id === line.product_id);
        const upd = bp && await bundlePicker(bp, line);
        if (upd) Object.assign(line, upd);
        break;
      }
      case 'editchoice': {
        const cp = S.products.find(p => p.id === line.product_id);
        const upd = cp && await choicePicker(cp, line);
        if (upd) Object.assign(line, upd);
        break;
      }
      case 'cust': { const picked = await pickCustomer(); if (picked) { cart.customer = picked; cart.rewards = 0; if (!cart.address) cart.address = picked.address || ''; } break; }
      case 'nocust': cart.customer = null; cart.rewards = 0; break;
      case 'join':
        try { cart.customer = await api(`/customers/${cart.customer.id}/loyalty`, { method: 'POST' }); toast('🎉 Joined the loyalty program'); } catch (er) { fail(er); }
        break;
      case 'reward': cart.rewards = cart.rewards >= maxRewards ? 0 : cart.rewards + 1; break;
      case 'disc': await discountModal(); break;
      case 'nc': {
        if (line.nc) { delete line.nc; break; }
        const v = await textBox({ title: `${line.name}: no charge`, label: 'Why is it free?', placeholder: 'e.g. Regular guest, replacement, tasting', ok: 'Give free' });
        if (v && v.trim()) line.nc = v.trim(); else if (v !== null) toast('Say why it is free', true);
        break;
      }
      case 'extras': await extrasModal(); break;
      case 'clear': if (await confirmBox('Clear this cart?', 'Clear', true)) cart = freshCart(); break;
      case 'hold': await holdCart(); break;
      case 'held': await heldCartsModal(); break;
      case 'note': {
        const v = await textBox({ title: line.name, label: 'Note for the kitchen', value: line.note || '', placeholder: 'e.g. less spicy, no onion' });
        if (v !== null) line.note = v;
        break;
      }
      case 'table': { const tb = await pickTable(); if (tb) cart.tab = tb; break; }
      case 'voidtab': await voidTab(); return;
      case 'send': await sendRound(); return;
      case 'checkout': await checkout(); return;
      case 'quote': await checkout(true); return;
      case 'due': await checkout(false, 'due'); return;
      case 'comp': await checkout(false, 'comp'); return;
      case 'earliest': cart.pickup_date = b.dataset.d; break;
      default: return;
    }
    paintCart();
  };
  const bind = (id, key, num = false, repaint = false) => {
    const i = $(id, el); if (!i) return;
    i.addEventListener(i.tagName === 'SELECT' || i.type === 'date' ? 'change' : 'input', () => { cart[key] = num ? Number(i.value) : i.value; if (repaint) paintCart(); });
  };
  bind('#ct-date', 'pickup_date'); bind('#ct-win', 'pickup_window'); bind('#ct-addr', 'address'); bind('#ct-notes', 'notes');
  scheduleOffer();
  bind('#ct-dc', 'delivery_charge', true, true);
  $('#ct-date', el)?.addEventListener('change', scheduleRuleCheck);
  if (isOrder) scheduleRuleCheck();
}

// A 10-digit Indian mobile (6-9 first), from whatever was typed; null if it isn't one.
const mobileOf = v => { const d = String(v || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, ''); return /^[6-9]\d{9}$/.test(d) ? d : null; };

// Only the owner's discount codes can be given; a code may ask for the staff member's mobile.
function discountModal() {
  return new Promise(resolve => {
    const codes = S.discountCodes || [];
    let pick = codes.find(c => c.code === cart.discount.code) || null;
    const m = modal({
      title: 'Discount',
      body: codes.length ? `<div class="pay-methods">${codes.map(c => `<button class="opt" data-code="${esc(c.code)}">${esc(c.name)}<br><strong>${esc(codeOff(c))}</strong> <span class="small muted">${esc(c.code)}</span></button>`).join('')}</div>
        <div id="dm-mob"><div class="spacer"></div><label class="field">Staff mobile number<input id="dm-ref" inputmode="numeric" maxlength="14" value="${esc(cart.discount.ref || '')}" placeholder="10-digit mobile"></label></div>
        <p class="small muted">Only the discounts the owner has set up can be given.${has('disc.code') ? '' : ' <strong>A supervisor approves the code with their PIN when the bill is sent.</strong>'}</p>`
        : '<p>No discounts are set up yet. The owner adds them in Settings on the dashboard.</p>',
      foot: `<button class="btn" id="dm-clear">Remove discount</button>${codes.length ? '<button class="btn primary" id="dm-ok">Apply</button>' : ''}`,
      onClose: resolve,
    });
    const paint = () => {
      $$('[data-code]', m.el).forEach(b => b.classList.toggle('sel', b.dataset.code === pick?.code));
      const mob = $('#dm-mob', m.el); if (mob) mob.style.display = pick?.needs_mobile ? '' : 'none';
      if (pick?.needs_mobile) setTimeout(() => $('#dm-ref', m.el)?.focus(), 30);
    };
    m.el.addEventListener('click', e => { const b = e.target.closest('[data-code]'); if (b) { pick = codes.find(c => c.code === b.dataset.code); paint(); } });
    $('#dm-clear', m.el).onclick = () => { cart.discount = freshCart().discount; m.close(); };
    $('#dm-ok', m.el)?.addEventListener('click', () => {
      if (!pick) return toast('Choose a discount', true);
      let ref = '';
      if (pick.needs_mobile) {
        ref = mobileOf($('#dm-ref', m.el).value);
        if (!ref) return toast("Enter the staff member's 10-digit mobile number", true);
      }
      cart.discount = { code: pick.code, kind: pick.kind, pct: pick.pct, amount: pick.amount, name: pick.name, ref }; m.close();
    });
    paint();
  });
}

// Due bill: the customer takes the goods now and pays later. Name and mobile are required.
function dueBillModal(total) {
  return new Promise(resolve => {
    let out = null;
    const c = cart.customer;
    const m = modal({
      title: `Due bill · ${money(total)}`,
      body: `<div class="form">
          <label class="field">Name<input id="db-name" value="${esc(c?.name || '')}" maxlength="80"></label>
          <label class="field">Mobile number<input id="db-phone" inputmode="numeric" maxlength="14" value="${esc(c?.phone || '')}" placeholder="10-digit mobile"></label>
</div>
        <p class="small muted">${has('bill.collect') ? 'Saved as a due bill. Finance settles it on the dashboard.' : 'The cashier accepts it, and the due bill is generated then. Finance settles it on the dashboard.'}</p>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="db-ok">${has('bill.collect') ? 'Save due bill' : 'Send to cashier'}</button>`,
      onClose: () => resolve(out),
    });
    $('#db-ok', m.el).onclick = () => {
      const name = $('#db-name', m.el).value.trim(), phone = mobileOf($('#db-phone', m.el).value);
      if (!name) return toast("Enter the customer's name", true);
      if (!phone) return toast('Enter a 10-digit mobile number', true);
      out = { name, phone };
      m.close();
    };
    setTimeout(() => $('#db-name', m.el).focus(), 30);
  });
}

// Complimentary bill: the goods are given free. A reason is required, and a supervisor approves it.
const COMP_REASONS = ['Staff meal', 'Customer complaint / goodwill', 'Tasting sample', 'Owner / family', 'Event or sponsorship', 'Other'];
function compModal(value) {
  return new Promise(resolve => {
    let out = null;
    const m = modal({
      title: `Complimentary bill · ${money(value)}`,
      body: `<div class="form">
          <label class="field full">Reason<select id="cp-reason"><option value="">Choose…</option>${COMP_REASONS.map(r => `<option>${esc(r)}</option>`).join('')}</select></label>
          <label class="field full">Note<input id="cp-note" maxlength="120" placeholder="Details (needed for Other)"></label>
          <label class="field">Given to (optional)<input id="cp-name" maxlength="80" value="${esc(cart.customer?.name || '')}"></label>
          <label class="field">Mobile (optional)<input id="cp-phone" inputmode="numeric" maxlength="14" value="${esc(cart.customer?.phone || '')}"></label></div>
        <p class="small muted">The items leave stock, but the bill is ₹0 with no GST. A supervisor's PIN approves it, and it shows in the Discounts &amp; dues report.</p>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="cp-ok">Continue</button>`,
      onClose: () => resolve(out),
    });
    $('#cp-ok', m.el).onclick = () => {
      const r = $('#cp-reason', m.el).value, note = $('#cp-note', m.el).value.trim(), rawPhone = $('#cp-phone', m.el).value.trim();
      if (!r) return toast('Choose a reason', true);
      if (r === 'Other' && !note) return toast('Write a note for “Other”', true);
      const phone = rawPhone ? mobileOf(rawPhone) : '';
      if (rawPhone && !phone) return toast('Enter a 10-digit mobile number, or leave it empty', true);
      out = { reason: note ? `${r}: ${note}` : r, name: $('#cp-name', m.el).value.trim(), phone };
      m.close();
    };
  });
}

const cartItems = () => cart.lines.map(({ product_id, name, qty, unit_price, details, note, nc }) => ({ product_id, name, qty, unit_price, details, note, ...(nc ? { nc } : {}) }));
// Pax, waiter, tip and online-platform details for the bill (walk-in sales and tables).
const extrasText = () => {
  const e = cart.extra;
  return [e.pax ? `${e.pax} pax` : '', e.served_by, e.platform ? `${e.platform} ${e.platform_order_no}`.trim() : '', Number(e.tip) > 0 ? `tip ${money(Number(e.tip))}` : ''].filter(Boolean).join(' · ');
};
const extrasBody = () => {
  if (cart.mode === 'order') return {};
  const e = cart.extra;
  return { pax: Number(e.pax) || undefined, served_by: e.served_by || undefined, platform: e.platform || undefined, platform_order_no: e.platform ? e.platform_order_no : undefined,
    tip: Number(e.tip) > 0 ? { amount: Number(e.tip), method: e.tip_method } : undefined };
};
const platformNames = () => String(S.settings.platforms || '').split('\n').map(l => l.split('|')[0].trim()).filter(Boolean);
async function extrasModal() {
  if (!S.staffNames) S.staffNames = await api('/staff-names').catch(() => []);
  const e = cart.extra, isTable = cart.mode === 'table';
  const pax = e.pax || (isTable ? cart.tab?.pax || '' : ''), srv = e.served_by || (isTable ? cart.tab?.served_by || '' : '');
  const m = modal({
    title: 'Bill details',
    body: `<div class="form">
      <label class="field">Persons (pax)<input id="bx-pax" type="number" min="1" max="999" inputmode="numeric" value="${esc(pax)}"></label>
      <label class="field">Served by<select id="bx-srv"><option value="">—</option>${S.staffNames.map(n => `<option ${n === srv ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
      ${isTable ? '' : `<label class="field">Order from<select id="bx-plat"><option value="">This counter</option>${platformNames().map(p => `<option ${p === e.platform ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
      <label class="field">Platform order no.<input id="bx-pno" maxlength="40" value="${esc(e.platform_order_no)}"></label>`}
      <label class="field">Tip (not part of the bill)<input id="bx-tip" type="number" min="0" step="1" inputmode="decimal" value="${esc(e.tip)}"></label>
      <label class="field">Tip paid by<select id="bx-tipm">${[['cash', 'Cash'], ['card', 'Card'], ['upi', 'UPI'], ['other', 'Other']].map(([k, l]) => `<option value="${k}" ${k === e.tip_method ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </div><p class="small muted">A cash tip goes into the drawer. For Swiggy, Zomato and other platforms the commission comes from Settings → Online platforms.</p>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn" id="bx-clear">Clear</button><button class="btn primary" id="bx-ok">Done</button>',
  });
  $('#bx-clear', m.el).onclick = () => { cart.extra = freshCart().extra; m.close(); paintCart(); };
  $('#bx-ok', m.el).onclick = async () => {
    const plat = $('#bx-plat', m.el)?.value || '', pno = ($('#bx-pno', m.el)?.value || '').trim();
    if (plat && !pno) return toast(`Enter the ${plat} order number`, true);
    cart.extra = { pax: $('#bx-pax', m.el).value, served_by: $('#bx-srv', m.el).value, platform: plat, platform_order_no: plat ? pno : '', tip: $('#bx-tip', m.el).value, tip_method: $('#bx-tipm', m.el).value };
    if (isTable && cart.tab) {
      try { cart.tab = await api(`/tabs/${cart.tab.id}`, { method: 'PUT', body: { pax: Number(cart.extra.pax) || null, served_by: cart.extra.served_by || null } }); } catch (er) { return fail(er); }
    }
    m.close(); paintCart();
  };
}
// The automatic or buy-get offer the server will give on these items (checked shortly after the cart changes).
let offerSig = '', offerTimer = null;
const offerItems = () => [...(cart.mode === 'table' && cart.tab ? cart.tab.items.filter(i => !i.void).map(({ product_id, name, qty, unit_price, details }) => ({ product_id, name, qty, unit_price, details })) : []), ...cartItems()];
async function fetchOffer() {
  if (cart.mode === 'order') { cart.offer = null; return false; }
  const items = offerItems(), sig = JSON.stringify([items, cart.discount.code]);
  offerSig = sig;
  const r = items.length ? await api('/offers/check', { method: 'POST', body: { items, code: cart.discount.code || undefined } }).catch(() => null) : null;
  if (sig !== offerSig) return false;
  const next = r && r.value > 0 ? { code: r.code, name: r.name, kind: r.kind, auto: r.auto, value: r.value } : null;
  const changed = JSON.stringify(next) !== JSON.stringify(cart.offer);
  cart.offer = next;
  return changed;
}
function scheduleOffer() {
  const sig = JSON.stringify([cart.mode === 'order' ? null : offerItems(), cart.discount.code]);
  if (sig === offerSig) return;
  offerSig = sig;
  clearTimeout(offerTimer);
  offerTimer = setTimeout(async () => { if (await fetchOffer()) paintCart(); }, 300);
}

// Live check of order rules while a future order is being built.
let ruleTimer;
function scheduleRuleCheck() { clearTimeout(ruleTimer); ruleTimer = setTimeout(checkCartRules, 250); }
async function checkCartRules() {
  const box = $('#ct-rules');
  if (!box) return;
  if (cart.mode !== 'order' || !cart.lines.length || !cart.pickup_date) { box.innerHTML = ''; return; }
  let r;
  try { r = await api('/check-order', { method: 'POST', body: { type: 'order', pickup_date: cart.pickup_date, items: cartItems() } }); } catch { return; }
  const el = $('#ct-rules');
  if (!el) return;
  el.innerHTML = r.violations.length ? `<div class="rules-warn"><strong>⚠ Can't take this as it is</strong>
    <ul>${r.violations.map(v => `<li>${esc(v)}</li>`).join('')}</ul>
    <div class="row small">${r.earliest && r.earliest > cart.pickup_date ? `<button class="btn sm" data-act="earliest" data-d="${r.earliest}">Use ${esc(fmtDate(r.earliest))}</button>` : ''}
      <span class="muted">or a supervisor can override</span></div></div>` : '';
}

function depositChoice(required, paid) {
  return new Promise(resolve => {
    let v = null;
    const m = modal({
      title: 'Deposit below the minimum',
      body: `<p>${money(paid)} paid. A deposit of <strong>${money(required)}</strong> (${esc(S.settings.deposit_required_pct)}%) confirms the order.</p>
        <p class="small muted">Saved as a quote, it stays off production until the deposit is paid. You can send the customer a payment link.</p>`,
      foot: `<button class="btn" data-close>Back</button><button class="btn" data-v="confirm">Confirm anyway (supervisor)</button><button class="btn primary" data-v="quote">Save as quote</button>`,
      onClose: () => resolve(v),
    });
    m.el.addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) { v = b.dataset.v; m.close(); } });
  });
}

async function checkout(asQuote = false, kind = null) {
  // A table's new items go to the kitchen first; the bill is for everything on the table.
  const isTable = cart.mode === 'table';
  if (isTable) {
    if (!cart.tab) return toast('Choose a table first', true);
    if (cart.lines.length && !(await sendRound())) return;
    if (!cart.tab.items.some(i => !i.void)) return toast('Nothing on this table yet', true);
  }
  clearTimeout(offerTimer);
  await fetchOffer();
  const t = cartTotals();
  const isOrder = cart.mode === 'order';
  let extra = {};
  if (isOrder) {
    if (!cart.customer) { toast('Choose a customer for the order', true); const c = await pickCustomer(); if (!c) return; cart.customer = c; paintCart(); return; }
    if (!cart.pickup_date) return toast('Pick a date', true);
    if (cart.fulfillment === 'delivery' && !cart.address.trim()) return toast('Enter the delivery address', true);
  }
  let pin;
  if (isOrder) {
    const r = await api('/check-order', { method: 'POST', body: { type: 'order', pickup_date: cart.pickup_date, items: cartItems() } }).catch(() => ({ violations: [] }));
    if (r.violations.length) { pin = await askManager(r.violations); if (!pin) return; }
  }
  const reqPct = Number(S.settings.deposit_required_pct) || 0;
  const required = Math.ceil(round2(t.total * reqPct / 100));
  let payments = [];
  // R2, R3: without the right to take payments, the bill (or the order's deposit) goes to the cashier. So do due and complimentary bills (maker-checker).
  const toCashier = !has('bill.collect');
  if (toCashier) extra = { to_cashier: true };
  if (kind === 'due') {
    const d = await dueBillModal(t.total);
    if (!d) return;
    extra = { ...extra, due_bill: { name: d.name, phone: d.phone } };
  } else if (kind === 'comp') {
    const c = await compModal(t.sub);
    if (!c) return;
    extra = { ...extra, complimentary: c, discount_code: null };
    pin = await askManager([`Complimentary bill worth ${money(t.sub)}: ${c.reason}`], { title: 'Manager approval', action: 'Approve' });
    if (!pin) return;
  } else if (!toCashier && !asQuote) {
    if (isOrder) {
      const dep = round2(t.total * (Number(S.settings.deposit_pct) || 0) / 100);
      const suggestions = [];
      if (dep > 0 && dep < t.total) suggestions.push([`Deposit ${S.settings.deposit_pct}%`, dep]);
      if (required > 0 && required < t.total && required !== dep) suggestions.push([`Minimum ${reqPct}%`, required]);
      payments = await payModal({ title: 'Payment for order', due: t.total, minimum: 0, suggestions, wallet: cart.customer?.wallet_balance || 0 });
    } else {
      payments = await payModal({ title: 'Charge', due: t.total, platform: cart.extra.platform, wallet: cart.customer?.wallet_balance || 0 });
    }
    if (!payments) return;
    if (isOrder) {
      const paid = round2(payments.reduce((s, p) => s + p.amount, 0));
      if (paid < required - 0.001) {
        const choice = await depositChoice(required, paid);
        if (!choice) return;
        if (choice === 'quote') asQuote = true;
        else if (!pin) {
          pin = await askManager([`Deposit is ${money(paid)}; ${reqPct}% (${money(required)}) is needed to confirm`], { action: 'Confirm order' });
          if (!pin) return;
        }
      }
    }
  }
  const body = {
    type: isOrder ? 'order' : 'sale', customer_id: cart.customer?.id || null, items: cartItems(),
    discount_code: cart.discount.code, discount_ref: cart.discount.ref, redeem_rewards: kind === 'comp' ? 0 : cart.rewards, payments, taken_by: staff(), as_quote: asQuote, ...extrasBody(), ...extra,
    ...(cart.replaces_estimate ? { replaces_estimate: cart.replaces_estimate } : {}),
    ...(isOrder ? {
      fulfillment: cart.fulfillment, pickup_date: cart.pickup_date, pickup_window: cart.pickup_window,
      delivery_address: cart.address, delivery_charge: cart.delivery_charge, notes: cart.notes,
    } : {}),
  };
  let o;
  const send = p => api(isTable ? `/tabs/${cart.tab.id}/bill` : '/orders', { method: 'POST', body: { ...body, override_pin: p } });
  try { o = await withOverride(send, pin); } catch (e) {
    // Over the daily complimentary limit: only the owner can approve.
    if (e.data?.code !== 'COMP_LIMIT') return fail(e);
    const owner = await askManager([e.message], { title: 'Owner approval', action: 'Approve' });
    if (!owner) return;
    try { o = await send(owner); } catch (er) { return fail(er); }
  }
  if (!o) return;
  if (cart.replaces_estimate) S.held = await api('/held-carts').catch(() => S.held);
  cart = { ...freshCart(), mode: isTable ? 'table' : 'sale' };
  paintCart();
  S.products = await api('/products').catch(() => S.products);
  if ($('#pos-grid')) $('#pos-q').dispatchEvent(new Event('input'));
  if (o.is_estimate) estimateDone(o); else doneModal(o);
}

// ---------- Estimates (R3, R36) ----------
const ESTIMATE_KIND = { due: 'Due bill', comp: 'Complimentary' };
const estimateRow = (l, v) => `<tr><td>${l}</td><td class="rs">: Rs.</td><td class="right">${v}</td></tr>`;
const estimateHtml = x => `<div class="receipt bill page">
    <div class="bill-name">${esc(S.settings.bakery_name)}</div>
    <div class="bill-seal bill-seal-est">ESTIMATE</div>
    <div class="c"><strong>NOT A TAX INVOICE</strong><br>Pay at the cashier. Goods are released only against the invoice with the seal.</div>
    <div class="bill-meta"><div class="bill-inv">Estimate No: ${x.estimate_no}</div><div class="row-lr"><span>${x.taken_by ? `By: ${esc(x.taken_by)}` : ''}</span><span>${esc(billDateTime(x.created_at))}</span></div></div>
    ${ESTIMATE_KIND[x.kind] ? `<div class="c bill-kind">${ESTIMATE_KIND[x.kind]}</div>` : ''}
    ${x.customer_name || x.bill_name ? `<div>Customer: ${esc(x.customer_name || x.bill_name)}</div>` : ''}
    <table class="bill-items"><thead><tr><th>Item</th><th class="right">Qty</th><th class="right">Amount</th></tr></thead><tbody>
      ${x.items.map(i => `<tr><td>${esc(itemLabel(i))}</td><td class="right">${qtyCell(i.qty)}</td><td class="right">${money2(i.line_total)}</td></tr>`).join('')}
    </tbody></table>
    <table class="bill-totals"><tbody>
      ${estimateRow('Sub Total', money2(x.subtotal))}
      ${x.discount ? estimateRow(esc(discLabel(x)), `-${money2(x.discount)}`) : ''}
      ${x.tax ? estimateRow(x.tax_inclusive ? 'Includes GST' : 'GST', money2(x.tax)) : ''}
      ${x.delivery_charge ? estimateRow('Delivery', money2(x.delivery_charge)) : ''}
      ${Math.abs(x.round_off || 0) >= 0.005 ? estimateRow('Round off', `${x.round_off > 0 ? '+' : ''}${money2(x.round_off)}`) : ''}
    </tbody></table>
    <div class="bill-due">To pay: ${money2(x.total)}</div></div>`;
function estimateDone(x) {
  const m = modal({
    title: `Estimate ${x.estimate_no} · ${money(x.total)}`,
    body: `<p>Sent to the cashier. Please give the customer this estimate.</p><p class="small muted">It isn't a bill. The tax invoice and any KOTs come when the cashier ${ESTIMATE_KIND[x.kind] ? 'accepts it' : 'collects the payment'}.</p>`,
    foot: '<button class="btn" id="ed-print">🖨 Print again</button><button class="btn primary" data-close>Next customer</button>',
  });
  $('#ed-print', m.el).onclick = () => printHtml(estimateHtml(x));
  printHtml(estimateHtml(x));
}
const estimateVerb = x => (x.kind === 'comp' ? 'Accept complimentary' : x.kind === 'due' ? 'Accept due bill' : x.total > 0.009 ? `Collect ${money(x.total)}` : 'Accept');
// Payment in full, or the cashier's acceptance, makes the tax invoice and KOTs. Both print here (R37).
async function acceptEstimate(x) {
  let payments = [];
  if (x.kind === 'normal' && x.total > 0.009) {
    payments = await payModal({ title: `Collect · estimate ${x.estimate_no}`, due: x.total, platform: x.platform });
    if (!payments) return false;
  } else if (!(await confirmBox(`${estimateVerb(x)} for estimate ${x.estimate_no} (${money(x.total)})? The bill is generated now.`, 'Accept'))) return false;
  try {
    const o = await api(`/estimates/${x.id}/convert`, { method: 'POST', body: { payments, taken_by: staff() } });
    toast(`✅ Bill ${billNo(o)} generated`);
    printHtml(receiptHtml(o) + (S.settings.kot_auto_print !== '0' ? kotsHtml(o) : ''));
    markPrinted([o.id]);
    return true;
  } catch (e) { fail(e); return false; }
}
function openEstimate(x, after) {
  const m = modal({
    title: `Estimate ${x.estimate_no}${ESTIMATE_KIND[x.kind] ? ` · ${ESTIMATE_KIND[x.kind]}` : ''}`, wide: true,
    body: `<div class="row small"><span class="grow muted">By ${esc(x.taken_by || '')} · ${esc(fmtHM(String(x.created_at || '').slice(11, 16)))}</span><span class="badge low">Not a tax invoice</span></div>
      ${x.customer_name || x.bill_name ? `<p><strong>${esc(x.customer_name || x.bill_name)}</strong></p>` : ''}
      ${x.comp_reason ? `<p class="small">Why complimentary: ${esc(x.comp_reason)}${x.approved_by ? ` · approved by ${esc(x.approved_by)}` : ''}</p>` : ''}
      <div class="table-wrap"><table class="table"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead><tbody>
      ${x.items.map(i => `<tr><td>${esc(itemLabel(i))}${i.note ? `<div class="small muted">${esc(i.note)}</div>` : ''}</td><td class="num">${fmtQty(i.qty)}</td><td class="num">${money(i.unit_price)}</td><td class="num">${money(i.line_total)}</td></tr>`).join('')}</tbody></table></div>
      <div class="row"><span class="grow small muted">${x.discount ? `Discount ${money(x.discount)} · ` : ''}GST ${money(x.tax)}</span><strong>Total ${money(x.total)}</strong></div>`,
    foot: `<div class="row grow"><button class="btn" id="es-print">🖨 Estimate</button></div>
      ${has('bill.reject') ? '<button class="btn" id="es-back">↩️ Return to biller</button><button class="btn danger" id="es-void">Void</button>' : ''}
      ${has('bill.collect') ? `<button class="btn primary" id="es-go">${estimateVerb(x)}</button>` : ''}`,
  });
  $('#es-print', m.el).onclick = () => printHtml(estimateHtml(x));
  const act = (id, title, label, ok, path, done) => $(id, m.el)?.addEventListener('click', async () => {
    const reason = await askReason(title, label, ok);
    if (!reason) return;
    try { await api(`/estimates/${x.id}/${path}`, { method: 'POST', body: { reason } }); m.close(); toast(done); after?.(); } catch (e) { fail(e); }
  });
  act('#es-back', `Return estimate ${x.estimate_no} to the biller?`, 'What does the customer want changed?', 'Return to biller', 'return', `Sent back. ${x.taken_by || 'The biller'} finds it under held bills`);
  act('#es-void', `Void estimate ${x.estimate_no}?`, "Why doesn't the customer want it?", 'Void', 'void', 'Estimate voided');
  $('#es-go', m.el)?.addEventListener('click', async () => { if (await acceptEstimate(x)) { m.close(); after?.(); } });
}
const estimateTile = x => `<div class="await-tile" data-est="${x.id}">
    <div class="row"><strong class="grow">Estimate ${x.estimate_no}</strong><strong class="await-amt">${money(x.total)}</strong></div>
    <div class="await-who">${esc(x.customer_name || x.bill_name || 'Walk-in')}${x.taken_by ? ` <span class="small muted">· ${esc(x.taken_by)}</span>` : ''}</div>
    <div class="small muted await-items">${esc(x.items.map(i => `${fmtQty(i.qty)}× ${i.name}`).join(', '))}</div>
    <div class="small muted">${ESTIMATE_KIND[x.kind] ? `<strong>${ESTIMATE_KIND[x.kind]}</strong> · ` : ''}${esc(fmtHM(String(x.created_at || '').slice(11, 16)))}</div>
    <div class="row await-acts"><button class="btn sm" data-est-open>Open</button>${has('bill.collect') ? `<button class="btn sm primary grow" data-est-go>${estimateVerb(x)}</button>` : ''}</div>
  </div>`;
const estimateClick = async (b, x, go) => {
  if (b.dataset.estOpen !== undefined) return openEstimate(x, go);
  if (b.dataset.estGo !== undefined && await acceptEstimate(x)) go();
};

function doneModal(o) {
  const isOrder = o.type !== 'sale';
  const quote = o.status === 'quote';
  const m = modal({
    title: o.cashier_pending ? `${isOrder ? `Order #${o.id}` : `Bill ${billNo(o)}`} sent to the cashier` : quote ? `Quote #${o.id} saved` : isOrder ? `Order #${o.id} placed` : o.bill_kind === 'due' ? `Due bill ${billNo(o)} saved`
      : o.bill_kind === 'comp' ? `Complimentary bill ${billNo(o)}` : `${o.table_label ? `Table ${o.table_label}: bill` : 'Sale'} ${billNo(o)} complete`,
    body: `<div class="done-big">${quote ? '📝' : o.bill_kind === 'due' ? '🧾' : o.bill_kind === 'comp' ? '🎁' : '✅'} ${money(o.bill_kind === 'comp' ? o.subtotal : o.total)}</div>
      <p class="c">${o.cashier_pending ? `The customer pays <strong>${money(isOrder ? depositDue(o) : balanceOf(o))}</strong> at the cashier${isOrder ? ' (deposit); the order is confirmed once it is paid' : ''}.`
      : isOrder ? `${esc(o.customer_name)} · ${fulfilLine(o)}<br>${quote
        ? `Not on production yet — <strong>${money(depositDue(o))}</strong> deposit confirms it.`
        : balanceOf(o) > 0.009 ? `Paid ${money(o.paid)} · <strong>${money(balanceOf(o))} due at pickup or delivery</strong>` : 'Paid in full'}`
      : o.bill_kind === 'due' ? `${esc(o.bill_name)} · ${esc(o.bill_phone)}<br>Paid ${money(o.paid)} · <strong>${money(balanceOf(o))} still due</strong>`
      : o.bill_kind === 'comp' ? `Given free: ${esc(o.comp_reason)}<br>Approved by ${esc(o.override_by || '')}`
      : `Paid by ${o.payments.map(p => esc(p.method.toUpperCase())).join(' + ')}`}
      ${o.points_earned ? `<br>★ ${o.points_earned} loyalty points earned` : ''}
      ${o.override_note && o.bill_kind !== 'comp' ? `<br><span class="small warn-text">Manager override: ${esc(o.override_note)}</span>` : ''}</p>`,
    foot: `<button class="btn" data-print="receipt">🧾 Receipt</button>
      ${o.kots?.length ? '<button class="btn" data-print="kot">🍳 KOT</button>' : ''}
      ${isOrder ? `<button class="btn" data-print="form">📄 ${quote ? 'Quote' : 'Order form'}</button>` : ''}
      ${o.items.some(isCake) && !quote ? '<button class="btn" data-print="deco">🎂 Deco ticket</button>' : ''}
      ${isOrder && balanceOf(o) > 0.009 ? `<button class="btn" id="dm-request">📲 Request ${quote ? 'deposit' : 'payment'}</button>` : ''}
      <button class="btn primary" data-close>Next customer</button>`,
  });
  $$('[data-print]', m.el).forEach(b => b.onclick = () => printOrders([o.id], b.dataset.print));
  // The bill and its KOTs print one after the other. A table's KOTs went out round by round, so only its bill.
  if (S.settings.kot_auto_print !== '0' && (o.tab_id || o.kots?.length)) { printHtml(receiptHtml(o) + (o.tab_id ? '' : kotsHtml(o))); markPrinted([o.id]); }
  $('#dm-request', m.el)?.addEventListener('click', () => { m.close(); requestPayment(o); });
}

// ---------- View: Orders ----------
let ordState = { scope: 'open', type: '', from: '', to: '', q: '' };
views.orders = async main => {
  const qs = new URLSearchParams({ date_field: 'pickup' });
  if (ordState.scope === 'open') qs.set('open', '1');
  else if (ordState.scope === 'due') qs.set('due', '1');
  else if (ordState.scope !== 'all') qs.set('status', ordState.scope);
  if (ordState.type) qs.set('type', ordState.type);
  if (ordState.from) qs.set('from', ordState.from);
  if (ordState.to) qs.set('to', ordState.to);
  if (ordState.q) qs.set('q', ordState.q);
  const list = await api(`/orders?${qs}`);
  main.innerHTML = `
    <div class="toolbar"><h1>Orders</h1>${DASH ? '' : '<a class="btn primary" href="#/pos">+ New order</a>'}</div>
    <div class="toolbar">
      <div class="tabs">${[['open', 'Open & ready'], ['due', 'Dues'], ['quote', 'Quotes'], ['fulfilled', 'Fulfilled'], ['cancelled', 'Cancelled'], ['all', 'All']].map(([k, l]) => `<button class="tab ${ordState.scope === k ? 'active' : ''}" data-scope="${k}">${l}</button>`).join('')}</div>
      <select id="or-type"><option value="">All types</option>${Object.entries(TYPE_LABEL).map(([k, l]) => `<option value="${k}" ${ordState.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <label class="small muted">Due from <input type="date" id="or-from" value="${ordState.from}"></label>
      <label class="small muted">to <input type="date" id="or-to" value="${ordState.to}"></label>
      <input id="or-q" class="grow" placeholder="Search name, phone, order #" value="${esc(ordState.q)}">
    </div>
    <div class="toolbar small" id="or-bulk" style="display:none"><span id="or-count"></span>
      <button class="btn sm" data-bulk="packing">📦 Packing slips</button><button class="btn sm" data-bulk="deco">🎂 Deco tickets</button><button class="btn sm" data-bulk="form">📄 Order forms</button></div>
    <div class="card table-wrap" style="padding:0">${list.length ? `<table><thead><tr>
      <th style="width:30px"><input type="checkbox" id="or-all"></th><th>#</th><th>Due</th><th>Customer</th><th>Items</th><th>Status</th><th class="num">Total</th><th class="num">Balance</th></tr></thead><tbody>
      ${list.map(o => `<tr class="click" data-id="${o.id}">
        <td><input type="checkbox" class="or-pick" value="${o.id}"></td>
        <td>${o.id}<div class="small muted">${TYPE_LABEL[o.type]}${o.bill_kind === 'due' ? ' · 🧾 Due' : o.bill_kind === 'comp' ? ' · 🎁 Comp' : ''}</div></td>
        <td>${esc(fmtDate(o.pickup_date))}<div class="small muted">${esc(fmtHM(o.pickup_window))} ${o.fulfillment === 'delivery' ? '🚚' : ''}</div></td>
        <td>${esc(o.customer_name || 'Walk-in')}<div class="small muted">${esc(o.customer_phone || '')}</div></td>
        <td class="small">${o.custom_count ? '🎂 ' : ''}${esc(o.summary || '')}</td>
        <td>${badge(o.status)}${o.storage_spot ? `<div class="small">📍 ${esc(o.storage_spot)}</div>` : ''}</td>
        <td class="num">${money(o.total)}</td>
        <td class="num">${balanceOf(o) > 0.009 && o.status !== 'cancelled' ? `<strong>${money(balanceOf(o))}</strong>` : '—'}</td></tr>`).join('')}
      </tbody></table>` : '<div class="empty">No orders found.</div>'}</div>`;

  const go = () => views.orders(main);
  const picked = () => $$('.or-pick:checked', main).map(i => Number(i.value));
  const paintBulk = () => { const n = picked().length; $('#or-bulk').style.display = n ? '' : 'none'; $('#or-count').textContent = `${n} selected`; };
  main.onclick = e => {
    if (e.target.matches('input[type=checkbox]')) {
      if (e.target.id === 'or-all') $$('.or-pick', main).forEach(i => (i.checked = e.target.checked));
      return paintBulk();
    }
    const b = e.target.closest('[data-scope],[data-bulk]');
    if (b?.dataset.scope) { ordState.scope = b.dataset.scope; return go(); }
    if (b?.dataset.bulk) return printOrders(picked(), b.dataset.bulk);
    const tr = e.target.closest('tr[data-id]');
    if (tr) openOrder(Number(tr.dataset.id), go);
  };
  $('#or-type').onchange = e => { ordState.type = e.target.value; go(); };
  $('#or-from').onchange = e => { ordState.from = e.target.value; go(); };
  $('#or-to').onchange = e => { ordState.to = e.target.value; go(); };
  let t;
  $('#or-q').oninput = e => { clearTimeout(t); t = setTimeout(() => { ordState.q = e.target.value; go().then(() => { const i = $('#or-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); };
};

// ---------- View: Production ----------
let prodDate = addDays(todayStr(), 1);
let prodDept = 'all';   // 'all' | department id | 'none'
views.production = async main => {
  const [d, lr] = await Promise.all([api(`/production?date=${prodDate}`), api(`/layer-report?date=${prodDate}`).catch(() => null)]);
  const sponges = lr && (lr.sponges?.length || lr.layers.length) ? spongesHtml(lr) : '';   // R86: what production bakes for the icing team
  // R85: what the shops indented, by department. Custom cakes and decoration are the icing team's, on the Cake kitchen screen.
  const sliceFor = key => d.items.filter(i => key === 'all' || (key === 'none' ? !i.departments.length : i.departments.includes(key)));
  const allTabs = [{ key: 'all', name: 'All' }, ...d.departments.map(x => ({ key: x.id, name: x.name }))];
  if (d.items.some(i => !i.departments.length)) allTabs.push({ key: 'none', name: 'No department' });
  const counts = new Map(allTabs.map(t => [t.key, sliceFor(t.key).reduce((a, i) => a + i.total, 0)]));
  const tabs = allTabs.filter(t => t.key === 'all' || counts.get(t.key) > 0);
  if (!tabs.some(t => t.key === prodDept)) prodDept = 'all';
  const items = sliceFor(prodDept);
  const shops = d.shops || [];   // a kitchen's shops that sent an indent for this day
  const extras = [['retail', 'Orders'], ['wholesale', 'Wholesale'], ['standing', 'Standing']].filter(([k]) => d.items.some(i => i[k]));

  const itemsTable = (list, printable) => {
    const byCat = {};
    list.forEach(i => (byCat[i.category] ||= []).push(i));
    const cols = 2 + shops.length + extras.length + (printable ? 1 : 0);
    return `<table class="${printable ? 'doc-items' : ''}"><thead><tr><th>Item</th>${shops.map(o => `<th class="num">${esc(o.name)}</th>`).join('')}${extras.map(([, l]) => `<th class="num">${l}</th>`).join('')}<th class="num">To bake</th>${printable ? '<th style="width:60px">Done</th>' : ''}</tr></thead><tbody>
      ${Object.entries(byCat).map(([cat, rows]) => `<tr class="cat-row"><td colspan="${cols}">${esc(cat)}</td></tr>` + rows.map(i => `<tr><td>${esc(i.name)}</td>
        ${shops.map(o => `<td class="num">${i.by_shop?.[o.id] || ''}</td>`).join('')}${extras.map(([k]) => `<td class="num">${i[k] || ''}</td>`).join('')}<td class="num"><strong>${i.total}</strong></td>
        ${printable ? '<td><span class="box"></span></td>' : ''}</tr>`).join('')).join('')}</tbody></table>`;
  };
  const sheet = (title, list, extra = '') => `<div class="doc page"><div class="doc-head"><div class="doc-title">${esc(title)}</div><div class="doc-meta"><strong>${esc(fmtDate(prodDate))}</strong></div></div>
    ${list.length ? itemsTable(list, true) : ''}${extra}</div>`;
  const spongeSheet = sponges ? `<div class="doc-title" style="margin-top:16px;font-size:15px">SPONGES FOR THE ICING TEAM (${lr.cakes} cake${lr.cakes === 1 ? '' : 's'})</div>${sponges}` : '';

  main.innerHTML = `
    <div class="toolbar"><h1>Production · ${esc(fmtDate(prodDate))}</h1>
      <button class="btn" data-day="-1">‹</button><input type="date" id="pr-date" value="${prodDate}"><button class="btn" data-day="1">›</button>
      <button class="btn" id="pr-print">🖨 Print ${prodDept === 'all' ? 'bake list' : 'this list'}</button>
      <button class="btn" id="pr-bydept">🗂 Print by department</button>
      ${can('production') ? '<button class="btn" id="pr-bake">➕ Add baked stock</button>' : ''}</div>
    ${d.standing_pending ? `<div class="card notice">🚚 ${d.standing_pending} standing wholesale lines for this day aren't orders yet — they're included below as “standing”.
      <button class="btn sm" id="pr-gen">Generate wholesale orders</button></div><div class="spacer"></div>` : ''}
    <div class="tabs" id="pr-tabs">${tabs.map(t => `<button class="tab ${t.key === prodDept ? 'active' : ''}" data-dept="${t.key}">${esc(t.name)} <span class="muted small">${counts.get(t.key) || 0}</span></button>`).join('')}</div>
    <div class="spacer"></div>
    ${d.no_indent?.length ? `<div class="card notice">🚛 No indent yet from ${esc(d.no_indent.join(', '))} for this day.</div><div class="spacer"></div>` : ''}
    <div class="card"><h2>What to bake</h2>${items.length ? itemsTable(items) : `<div class="empty">${d.supplies_shops ? 'Nothing indented for this list yet.' : 'Nothing pre-ordered for this list.'}</div>`}
      ${extras.length ? '<p class="small muted">Bundles are counted as the items inside them.</p>' : ''}</div>
    ${sponges ? `<div class="spacer"></div><div class="card"><h2>Sponges for the icing team · ${lr.cakes} cake${lr.cakes === 1 ? '' : 's'}</h2>${sponges}
      <p class="small muted">From the custom cake orders due this day. The icing team decorates them.</p></div>` : ''}`;

  const go = () => views.production(main);
  main.onclick = async e => {
    const b = e.target.closest('[data-day]');
    if (b) { prodDate = addDays(prodDate, Number(b.dataset.day)); return go(); }
    const t = e.target.closest('[data-dept]');
    if (t) { prodDept = ['all', 'none'].includes(t.dataset.dept) ? t.dataset.dept : Number(t.dataset.dept); return go(); }
  };
  $('#pr-date').onchange = e => { prodDate = e.target.value || todayStr(); go(); };
  $('#pr-gen')?.addEventListener('click', async () => {
    try { const r = await api('/wholesale/generate', { method: 'POST', body: { date: prodDate } }); toast(`${r.created} wholesale orders created`); go(); } catch (er) { fail(er); }
  });
  $('#pr-print').onclick = () => {
    const name = tabs.find(x => x.key === prodDept)?.name;
    const extra = prodDept === 'all' ? spongeSheet : '';
    if (!items.length && !extra) return toast('Nothing to bake on this list', true);
    printHtml(sheet(prodDept === 'all' ? 'BAKE LIST' : name.toUpperCase(), items, extra));
  };
  // One page per department that has work today.
  $('#pr-bake')?.addEventListener('click', () => bakeDialog(() => views.production(main)));
  $('#pr-bydept').onclick = () => {
    const pages = tabs.filter(x => x.key !== 'all').map(x => sheet(x.name.toUpperCase(), sliceFor(x.key)));
    if (spongeSheet) pages.push(sheet('SPONGES', [], spongeSheet));
    if (!pages.length) return toast('Nothing to make on this day', true);
    printHtml(pages.join(''));
  };
};

// R86: sponges by flavour and size, with the weight to bake. Layered cakes add their sponge layers. No customer details.
function spongesHtml(lr) {
  const sizes = [...new Set((lr.sponges || []).map(r => r.size))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const names = [...new Set((lr.sponges || []).map(r => r.flavour))];
  const rows = n => lr.sponges.filter(r => r.flavour === n);
  const table = names.length ? `<table class="layer-grid doc-items"><thead><tr><th>Sponge</th>${sizes.map(sz => `<th class="num">${esc(sz)}</th>`).join('')}<th class="num">Sponges</th><th class="num">Total kg</th></tr></thead><tbody>
    ${names.map(n => `<tr><td><strong>${esc(n)}</strong></td>${sizes.map(sz => `<td class="num">${rows(n).find(r => r.size === sz)?.count || ''}</td>`).join('')}
      <td class="num"><strong>${rows(n).reduce((s, r) => s + r.count, 0)}</strong></td><td class="num">${+rows(n).reduce((s, r) => s + r.kg * r.count, 0).toFixed(2) || ''}</td></tr>`).join('')}</tbody></table>` : '';
  return table + (lr.layers.length ? `<h3 style="margin-top:14px">Layered cakes: sponge layers</h3>${layerReportHtml({ ...lr, fillings: [], frostings: [] })}` : '');
}

// Flavour × size grid of sponge layers, then fillings and frostings by size.
function layerReportHtml(lr) {
  const grid = (rows, key) => {
    const sizes = [...new Set(rows.map(r => r.size))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const names = [...new Set(rows.map(r => r[key]))];
    const cell = (n, sz) => rows.find(r => r[key] === n && r.size === sz)?.count || '';
    return `<table class="layer-grid doc-items"><thead><tr><th>${key === 'flavor' ? 'Sponge' : key[0].toUpperCase() + key.slice(1)}</th>
      ${sizes.map(sz => `<th class="num">${esc(sz)}</th>`).join('')}<th class="num">Total</th></tr></thead><tbody>
      ${names.map(n => `<tr><td><strong>${esc(n)}</strong></td>${sizes.map(sz => `<td class="num">${cell(n, sz)}</td>`).join('')}
        <td class="num"><strong>${rows.filter(r => r[key] === n).reduce((s, r) => s + r.count, 0)}</strong></td></tr>`).join('')}</tbody></table>`;
  };
  return `${grid(lr.layers, 'flavor')}
    ${lr.fillings.length ? `<h3 style="margin-top:14px">Fillings (layers to fill)</h3>${grid(lr.fillings, 'filling')}` : ''}
    ${lr.frostings.length ? `<h3 style="margin-top:14px">Frostings (tiers to cover)</h3>${grid(lr.frostings, 'frosting')}` : ''}`;
}

// ---------- View: Customers ----------
let custQ = '';
views.customers = async main => {
  const [list, bdays] = await Promise.all([api(`/customers?q=${encodeURIComponent(custQ)}`), api('/customers/birthdays')]);
  main.innerHTML = `
    <div class="toolbar"><h1>Customers</h1><input id="cu-q" placeholder="Search…" value="${esc(custQ)}"><button class="btn primary" id="cu-new">+ New customer</button></div>
    ${bdays.length ? `<div class="card notice">🎂 Upcoming birthdays: ${bdays.map(c => `<a href="#" data-cid="${c.id}">${esc(c.name)}</a> (${c.days_until === 0 ? 'today' : `in ${c.days_until}d`})`).join(', ')}</div><div class="spacer"></div>` : ''}
    <div class="card table-wrap" style="padding:0">${list.length ? `<table><thead><tr><th>Name</th><th>Phone</th><th>Type</th><th class="num">Points</th><th class="num">Orders</th><th class="num">Lifetime</th><th class="num">Balance</th></tr></thead><tbody>
      ${list.map(c => `<tr class="click" data-cid="${c.id}"><td><strong>${esc(c.name)}</strong><div class="small muted">${esc(c.email || '')}</div></td><td>${esc(c.phone || '')}</td>
        <td>${c.type === 'wholesale' ? 'Wholesale' : 'Retail'}</td><td class="num">${c.loyalty_member ? `★ ${c.loyalty_points}` : '—'}</td><td class="num">${c.order_count}</td>
        <td class="num">${money(c.lifetime)}</td><td class="num">${c.balance > 0.009 ? `<strong>${money(c.balance)}</strong>` : '—'}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No customers yet.</div>'}</div>`;
  const go = () => views.customers(main);
  main.onclick = e => {
    const r = e.target.closest('[data-cid]');
    if (r) { e.preventDefault(); openCustomer(Number(r.dataset.cid), go); }
  };
  $('#cu-new').onclick = () => editCustomer({ loyalty_member: loyalty().enabled }, go);
  let t;
  $('#cu-q').oninput = e => { clearTimeout(t); t = setTimeout(() => { custQ = e.target.value; go().then(() => { const i = $('#cu-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 250); };
};

function editCustomer(c, after) {
  const m = modal({
    title: c.id ? `Edit ${c.name}` : 'New customer', body: customerForm(c),
    foot: `${c.id ? '<button class="btn danger" id="ce-del">Delete</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="ce-save">Save</button>`,
  });
  $('#ce-save', m.el).onclick = async () => {
    try {
      await api(c.id ? `/customers/${c.id}` : '/customers', { method: c.id ? 'PUT' : 'POST', body: readForm(m.body) });
      m.close(); toast('Saved'); after?.();
    } catch (e) { fail(e); }
  };
  $('#ce-del', m.el)?.addEventListener('click', async () => {
    if (!(await confirmBox(`Delete ${c.name}? Their past orders stay, without a customer.`, 'Delete', true))) return;
    try { await api(`/customers/${c.id}`, { method: 'DELETE' }); m.close(); after?.(); } catch (e) { fail(e); }
  });
}

async function openCustomer(id, after) {
  let c;
  try { c = await api(`/customers/${id}`); } catch (e) { return fail(e); }
  const m = modal({
    title: c.name, wide: true,
    body: `<div class="grid g2">
        <div><div>${esc(c.phone || '')}</div><div>${esc(c.email || '')}</div><div class="muted">${esc(c.address || '')}</div>
          ${c.birthday ? `<div>🎂 ${esc(fmtDate(c.birthday))}</div>` : ''}${c.notes ? `<p class="muted">${esc(c.notes)}</p>` : ''}</div>
        <div class="card">${c.loyalty_member ? `<div class="kpi"><div class="v">★ ${c.loyalty_points}</div><div class="l">loyalty points</div></div>` : '<div class="muted">Not in the loyalty program</div>'}
          ${c.type === 'wholesale' ? `<div class="small">Wholesale · ${c.discount_pct}% discount</div>` : ''}
          <div class="row" style="margin-top:8px"><span class="grow">👛 Wallet <strong>${money(c.wallet_balance || 0)}</strong></span>${has('bill.wallet') ? '<button class="btn sm" id="cd-wallet">Top up</button>' : ''}</div></div>
      </div>
      ${c.locality ? `<div class="small muted">📍 ${esc(c.locality)}</div>` : ''}
      <h3 style="margin-top:16px">Orders</h3>
      ${c.orders.length ? `<table class="small"><thead><tr><th>#</th><th>Date</th><th>Items</th><th>Status</th><th class="num">Total</th></tr></thead><tbody>
        ${c.orders.map(o => `<tr class="click" data-oid="${o.id}"><td>${o.id}</td><td>${esc(fmtDate(o.pickup_date))}</td><td>${esc(o.summary || '')}</td><td>${badge(o.status)}</td><td class="num">${money(o.total)}</td></tr>`).join('')}</tbody></table>` : '<div class="muted">No orders yet.</div>'}`,
    foot: `<button class="btn" id="cd-edit">Edit</button>${DASH ? '' : `<button class="btn primary" id="cd-order">New order for ${esc(c.name.split(' ')[0])}</button>`}`,
  });
  m.el.addEventListener('click', e => { const r = e.target.closest('[data-oid]'); if (r) openOrder(Number(r.dataset.oid)); });
  $('#cd-edit', m.el).onclick = () => { m.close(); editCustomer(c, after); };
  $('#cd-wallet', m.el)?.addEventListener('click', async () => { if (await walletTopUp(c)) { m.close(); openCustomer(c.id, after); } });
  if ($('#cd-order', m.el)) $('#cd-order', m.el).onclick = () => {
    m.close();
    cart = freshCart(); cart.mode = 'order'; cart.customer = c; cart.address = c.address || '';
    location.hash = '#/pos';
  };
}

// ---------- View: Wholesale ----------
// ---------- View: Wholesale ----------
// #/wholesale (accounts) · #/wholesale/orders · #/wholesale/invoices · #/wholesale/menus · #/wholesale/account/<id>
const INVOICE_STATE = { open: '<span class="badge open">Open</span>', overdue: '<span class="badge due">Overdue</span>', paid: '<span class="badge paid">Paid</span>' };
const PAY_METHODS = [['bank', 'Bank transfer'], ['upi', 'UPI'], ['cheque', 'Cheque'], ['cash', 'Cash'], ['card', 'Card']];
const lockLabel = () => `${S.settings.wholesale_lock_time || '—'} the day before delivery`;

views.wholesale = async (main, [sub = 'accounts', id] = []) => {
  const tabs = [['accounts', 'Accounts'], ['orders', 'Orders'], ['invoices', 'Invoices'], ['menus', 'Menus']];
  const head = `<div class="toolbar"><h1>Wholesale</h1>
    <div class="tabs">${tabs.map(([k, l]) => `<a class="tab ${sub === k || (sub === 'account' && k === 'accounts') ? 'active' : ''}" href="#/wholesale${k === 'accounts' ? '' : `/${k}`}">${l}</a>`).join('')}</div></div>`;
  if (sub === 'account') return accountPage(main, Number(id), head);
  if (sub === 'orders') return wholesaleOrders(main, head);
  if (sub === 'invoices') return wholesaleInvoices(main, head);
  if (sub === 'menus') return wholesaleMenus(main, head);
  return wholesaleAccounts(main, head);
};

async function wholesaleAccounts(main, head) {
  const accounts = await api('/wholesale/accounts');
  main.innerHTML = `${head}
    <div class="toolbar"><span class="muted small grow">Standing orders turn into orders ${esc(S.settings.wholesale_lead_days || 0)} days ahead · changes lock at ${esc(lockLabel())} · <a href="#/settings">change</a></span>
      <button class="btn" id="ws-neworder">+ Wholesale order</button><button class="btn primary" id="ws-newacc">+ New account</button></div>
    <div class="card table-wrap" style="padding:0">${accounts.length ? `<table><thead><tr><th>Account</th><th>Terms</th><th class="num">Credit limit</th>
      <th class="num">Invoices due</th><th class="num">Overdue</th><th class="num">Upcoming</th><th class="num">Credit</th></tr></thead><tbody>
      ${accounts.map(a => `<tr class="click" data-acc="${a.id}"><td><strong>${esc(a.name)}</strong> ${a.suspended ? '<span class="badge due">Suspended</span>' : ''}${a.tax_exempt ? ' <span class="badge">Tax exempt</span>' : ''}
          <div class="small muted">${esc(a.phone || '')} ${a.discount_pct ? `· ${a.discount_pct}% off retail` : ''}</div></td>
        <td>${a.terms_days} days</td><td class="num">${a.credit_limit != null ? money(a.credit_limit) : '—'}</td>
        <td class="num">${a.invoiced_due > 0.009 ? money(a.invoiced_due) : '—'}</td>
        <td class="num">${a.overdue > 0.009 ? `<strong class="bad-text">${money(a.overdue)}</strong>` : '—'}</td>
        <td class="num">${a.upcoming_orders ? `${a.upcoming_orders} · ${money(a.upcoming_owed)}` : '—'}</td>
        <td class="num">${a.credit > 0.009 ? money(a.credit) : '—'}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">No wholesale accounts yet.</div>'}</div>`;
  main.onclick = e => { const r = e.target.closest('[data-acc]'); if (r) location.hash = `#/wholesale/account/${r.dataset.acc}`; };
  $('#ws-newacc').onclick = () => editCustomer({ type: 'wholesale', loyalty_member: false }, () => views.wholesale(main));
  $('#ws-neworder').onclick = () => newWholesaleOrder(null, () => views.wholesale(main));
}

// ----- Account page -----
async function accountPage(main, id, head) {
  const [c, invoices, menus] = await Promise.all([api(`/customers/${id}`), api(`/wholesale/invoices?customer_id=${id}`), api('/wholesale-menus')]);
  const unpaid = invoices.filter(i => i.state !== 'paid');
  const upcoming = c.orders.filter(o => o.type === 'wholesale' && ['open', 'ready'].includes(o.status));
  const due = round2(unpaid.reduce((s, i) => s + i.balance, 0));
  const overdue = round2(unpaid.filter(i => i.state === 'overdue').reduce((s, i) => s + i.balance, 0));
  main.innerHTML = `${head}
    <div class="toolbar"><a class="btn sm" href="#/wholesale">‹ Accounts</a><h1 class="grow">${esc(c.name)}</h1>
      ${c.suspended ? '<span class="badge due">Suspended</span>' : ''}
      <button class="btn" id="ac-order">+ Order</button><button class="btn" id="ac-credit">Add credit</button>
      <button class="btn" id="ac-statement">Statement</button><button class="btn primary" id="ac-pay">Receive payment</button></div>
    <div class="grid g4">
      <div class="card kpi"><div class="v">${money(due)}</div><div class="l">Invoices due (${unpaid.length})</div></div>
      <div class="card kpi"><div class="v ${overdue > 0.009 ? 'bad-text' : ''}">${money(overdue)}</div><div class="l">Overdue</div></div>
      <div class="card kpi"><div class="v">${money(c.owed)}</div><div class="l">Owed incl. upcoming${c.credit_limit != null ? ` · limit ${money(c.credit_limit)}` : ''}</div></div>
      <div class="card kpi"><div class="v">${money(c.credit_available)}</div><div class="l">Credit on account</div></div>
    </div>
    <div class="spacer"></div>
    <div class="grid g2">
      <div class="card"><h2>Invoices</h2>${invoices.length ? `<table class="small"><thead><tr><th></th><th>#</th><th>Delivered</th><th>Due</th><th class="num">Total</th><th class="num">Balance</th><th></th><th></th></tr></thead><tbody>
        ${invoices.slice(0, 40).map(i => `<tr data-inv="${i.id}"><td>${i.state !== 'paid' ? `<input type="checkbox" class="inv-pick" value="${i.id}">` : ''}</td>
          <td class="click" data-open="${i.id}">${i.id}</td><td>${esc(fmtDate(i.delivered_on || i.pickup_date))}</td><td>${esc(fmtDate(i.due_date))}</td>
          <td class="num">${money(i.total)}</td><td class="num">${i.balance > 0.009 ? money(i.balance) : '—'}</td><td>${INVOICE_STATE[i.state]}</td>
          <td class="right nowrap"><button class="btn sm" data-invprint="${i.id}">🖨</button>${i.state !== 'paid' ? ` <button class="btn sm" data-invcredit="${i.id}">Credit</button>` : ''}</td></tr>`).join('')}
        </tbody></table><p class="small muted">Tick invoices to pay them first in “Receive payment”.</p>` : '<div class="empty">No invoices yet — an order becomes an invoice when it’s delivered.</div>'}</div>
      <div class="card"><h2>Upcoming orders</h2>${upcoming.length ? `<table class="small"><tbody>${upcoming.map(o => `<tr>
          <td class="click" data-open="${o.id}">#${o.id}</td><td>${esc(fmtDate(o.pickup_date))}${lockInfoText(o.pickup_date)}</td>
          <td>${esc(o.summary || '')}</td><td class="num">${money(o.total)}</td>
          <td class="right"><button class="btn sm" data-edititems="${o.id}">Edit</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty">Nothing upcoming.</div>'}</div>
    </div>
    <div class="spacer"></div>
    <div class="card"><h2>Standing orders</h2><div id="ac-standing"></div></div>
    <div class="spacer"></div>
    <div class="grid g2">
      <div class="card"><h2>Account</h2><div class="form" id="ac-form">
        <label class="field">Name<input name="name" value="${esc(c.name)}"></label>
        <label class="field">Phone<input name="phone" value="${esc(c.phone)}"></label>
        <label class="field">Email<input name="email" value="${esc(c.email)}"></label>
        <label class="field">Billing email<input name="billing_email" value="${esc(c.billing_email)}"></label>
        <label class="field">Discount off retail %<input name="discount_pct" type="number" min="0" max="100" value="${esc(c.discount_pct)}"></label>
        <label class="field">Payment terms (days)<input name="payment_terms_days" type="number" min="0" max="180" value="${esc(c.payment_terms_days ?? '')}" placeholder="default ${esc(S.settings.wholesale_terms_days)}"></label>
        <label class="field">Credit limit<input name="credit_limit" type="number" min="0" value="${esc(c.credit_limit ?? '')}" placeholder="no limit"></label>
        <label class="field">GSTIN <span class="muted">(B2B in GSTR-1)</span><input name="gstin" value="${esc(c.gstin ?? '')}" maxlength="15" placeholder="29ABCDE1234F1Z5"></label>
        <label class="field">Tax-exempt number<input name="tax_exempt_no" value="${esc(c.tax_exempt_no)}"></label>
        <label class="check"><input type="checkbox" name="tax_exempt" ${c.tax_exempt ? 'checked' : ''}> Tax exempt</label>
        <label class="check"><input type="checkbox" name="suspended" ${c.suspended ? 'checked' : ''}> Suspended (no new orders)</label>
        <label class="field full">Notes<textarea name="notes" rows="2">${esc(c.notes)}</textarea></label>
        <div class="full"><button class="btn primary" id="ac-save">Save account</button></div></div></div>
      <div class="card"><h2>Delivery addresses</h2>
        <table class="small"><tbody>${c.addresses.map(a => `<tr data-addr="${a.id}"><td><input class="ad-label" value="${esc(a.label)}" style="width:110px"></td>
          <td><input class="ad-address" value="${esc(a.address)}"></td><td><input class="ad-charge" type="number" min="0" value="${a.delivery_charge}" style="width:80px" title="Delivery charge"></td>
          <td class="right nowrap"><button class="btn sm" data-adsave>Save</button> <button class="btn sm danger" data-addel>✕</button></td></tr>`).join('') || '<tr><td class="muted">No addresses — orders will be pickups.</td></tr>'}</tbody></table>
        <div class="row" style="margin-top:8px"><input id="ad-label" placeholder="Name, e.g. Kitchen" style="width:120px"><input id="ad-address" class="grow" placeholder="Address">
          <input id="ad-charge" type="number" min="0" placeholder="Charge" style="width:80px"><button class="btn sm" id="ad-add">Add</button></div>
        <h2 style="margin-top:16px">Menus</h2>
        <div class="chips">${menus.map(m => `<label class="check chip"><input type="checkbox" data-menu="${m.id}" ${c.menu_ids.includes(m.id) ? 'checked' : ''}> ${esc(m.name)}</label>`).join('') || '<span class="muted small">No menus yet</span>'}</div>
        <button class="btn sm" id="ac-menus">Save menus</button> <a class="small" href="#/wholesale/menus">Edit menus</a>
        <h2 style="margin-top:16px">Credits</h2>${c.credits.length ? `<table class="small"><tbody>${c.credits.slice(0, 15).map(cr => `<tr><td>${esc(fmtDateTime(cr.created_at))}</td>
          <td>${esc(cr.reason)}${cr.order_id ? ` · #${cr.order_id}` : ''}</td><td class="num">${money(cr.amount)}</td><td class="num muted">${cr.remaining > 0.009 ? `${money(cr.remaining)} left` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="muted small">None</div>'}
      </div>
    </div>
    <div class="spacer"></div>
    <div class="card"><h2>Portal access</h2><p class="small muted">Contacts sign in at <strong>/portal</strong> to order from their menus, change orders until the lock time, and see or pay invoices.</p><div id="ac-portal"></div></div>`;

  const go = () => accountPage(main, id, head);
  paintStanding($('#ac-standing'), c, go);
  paintPortalUsers($('#ac-portal'), c);
  main.onclick = async e => {
    const b = e.target.closest('button, [data-open]');
    if (!b) return;
    try {
      if (b.dataset.open) return openOrder(Number(b.dataset.open), go);
      if (b.dataset.invprint) return printOrders([Number(b.dataset.invprint)], 'invoice');
      if (b.dataset.invcredit) { if (await addCredit(c, invoices, Number(b.dataset.invcredit))) go(); return; }
      if (b.dataset.edititems) { if (await editWholesaleItems(Number(b.dataset.edititems))) go(); return; }
      const ar = b.closest('[data-addr]');
      if (ar && b.dataset.adsave !== undefined) {
        await api(`/addresses/${ar.dataset.addr}`, { method: 'PUT', body: { label: $('.ad-label', ar).value, address: $('.ad-address', ar).value, delivery_charge: $('.ad-charge', ar).value } });
        toast('Address saved'); return go();
      }
      if (ar && b.dataset.addel !== undefined) {
        if (!(await confirmBox('Remove this address? Its standing orders go with it.', 'Remove', true))) return;
        await api(`/addresses/${ar.dataset.addr}`, { method: 'DELETE' }); return go();
      }
      if (b.id === 'ad-add') {
        await api(`/customers/${id}/addresses`, { method: 'POST', body: { label: $('#ad-label').value, address: $('#ad-address').value, delivery_charge: $('#ad-charge').value } });
        return go();
      }
      if (b.id === 'ac-menus') {
        await api(`/customers/${id}/menus`, { method: 'PUT', body: { menu_ids: $$('[data-menu]:checked', main).map(i => Number(i.dataset.menu)) } });
        toast('Menus saved'); return go();
      }
      if (b.id === 'ac-save') {
        const body = { ...readForm($('#ac-form')), type: 'wholesale', address: c.address, birthday: c.birthday, loyalty_member: c.loyalty_member };
        await api(`/customers/${id}`, { method: 'PUT', body });
        toast('Account saved'); return go();
      }
      if (b.id === 'ac-pay') { if (await receivePayment(c, $$('.inv-pick:checked', main).map(i => Number(i.value)))) go(); return; }
      if (b.id === 'ac-credit') { if (await addCredit(c, invoices)) go(); return; }
      if (b.id === 'ac-statement') return statementModal(c);
      if (b.id === 'ac-order') return newWholesaleOrder(c.id, go);
    } catch (er) { fail(er); }
  };
}

function lockInfoText(date) {
  const t = S.settings.wholesale_lock_time;
  if (!/^\d{2}:\d{2}$/.test(t || '')) return '';
  const lockAt = new Date(`${addDays(date, -1)}T${t}:00`);
  return new Date() >= lockAt ? ' <span class="badge">🔒 locked</span>' : '';
}

async function paintPortalUsers(box, c) {
  const users = await api(`/customers/${c.id}/portal-users`);
  box.innerHTML = `${users.length ? `<table class="small"><thead><tr><th>Contact</th><th>Can</th><th>Status</th><th></th></tr></thead><tbody>${users.map(u => `<tr data-pu="${u.id}">
      <td><strong>${esc(u.name)}</strong><div class="muted">${esc(u.email)}</div></td>
      <td><label class="check"><input type="checkbox" data-perm="can_order" ${u.can_order ? 'checked' : ''}> order</label> <label class="check"><input type="checkbox" data-perm="can_pay" ${u.can_pay ? 'checked' : ''}> invoices</label></td>
      <td>${!u.active ? '<span class="badge">Disabled</span>' : u.joined ? `<span class="badge paid">Active</span><div class="muted">${u.last_login ? `last in ${esc(fmtDateTime(u.last_login))}` : ''}</div>` : '<span class="badge open">Invited</span>'}</td>
      <td class="right nowrap"><button class="btn sm" data-link>${u.joined ? 'Reset link' : 'New link'}</button> <button class="btn sm ${u.active ? 'danger' : ''}" data-toggle>${u.active ? 'Disable' : 'Enable'}</button></td></tr>`).join('')}</tbody></table>`
    : '<div class="muted small">No portal logins yet.</div>'}
    <div class="row" style="margin-top:10px"><input id="pu-name" placeholder="Contact name" style="width:160px"><input id="pu-email" type="email" placeholder="Email" class="grow">
      <button class="btn sm primary" id="pu-add">Invite</button></div>`;
  const showLink = (who, url) => {
    const text = `Hi ${who.split(' ')[0]}, here's your link to order from ${S.settings.bakery_name} online: ${url} (valid 7 days)`;
    const digits = String(c.phone || '').replace(/\D/g, '');
    const m = modal({ title: 'Portal invite link', body: `<p class="small muted">Send this to ${esc(who)}. It works once and expires in 7 days.</p><input id="pl-url" readonly value="${esc(url)}">`,
      foot: `<button class="btn" id="pl-copy">📋 Copy message</button>${digits ? `<a class="btn" target="_blank" rel="noopener" href="https://wa.me/${digits.length === 10 ? `91${digits}` : digits}?text=${encodeURIComponent(text)}">💬 WhatsApp</a>` : ''}<button class="btn primary" data-close>Done</button>` });
    $('#pl-copy', m.el).onclick = async () => { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { $('#pl-url', m.el).select(); } };
  };
  box.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    const row = b.closest('[data-pu]');
    const u = row && users.find(x => x.id === Number(row.dataset.pu));
    try {
      if (b.id === 'pu-add') {
        const name = $('#pu-name').value;
        const r = await api(`/customers/${c.id}/portal-users`, { method: 'POST', body: { name, email: $('#pu-email').value } });
        showLink(name, r.invite_url); return paintPortalUsers(box, c);
      }
      if (b.dataset.link !== undefined) { const r = await api(`/portal-users/${u.id}/invite`, { method: 'POST' }); showLink(u.name, r.invite_url); return paintPortalUsers(box, c); }
      if (b.dataset.toggle !== undefined) {
        await api(`/portal-users/${u.id}`, { method: 'PUT', body: { can_order: !!u.can_order, can_pay: !!u.can_pay, active: !u.active } });
        toast(u.active ? 'Portal login disabled' : 'Enabled'); return paintPortalUsers(box, c);
      }
    } catch (er) { fail(er); }
  };
  box.onchange = async e => {
    const i = e.target.closest('[data-perm]'); if (!i) return;
    const row = i.closest('[data-pu]');
    const body = { can_order: $('[data-perm="can_order"]', row).checked, can_pay: $('[data-perm="can_pay"]', row).checked, active: !!users.find(x => x.id === Number(row.dataset.pu)).active };
    try { await api(`/portal-users/${row.dataset.pu}`, { method: 'PUT', body }); toast('Saved'); } catch (er) { fail(er); }
  };
}

// Weekly grid per delivery address: rows are products, columns weekdays.
async function paintStanding(box, c, after) {
  const catalog = await api(`/wholesale/${c.id}/catalog`);
  const places = c.addresses.map(a => ({ id: a.id, label: a.label }));
  if (!places.length || c.standing.some(s => !s.address_id)) places.push({ id: null, label: places.length ? 'No address' : 'Pickup' });
  let place = places[0].id;
  const draw = () => {
    const lines = c.standing.filter(s => (s.address_id || null) === place);
    const pids = [...new Set([...lines.map(l => l.product_id)])];
    const val = (pid, wd) => lines.find(l => l.product_id === pid && l.weekday === wd)?.qty || '';
    const p = pid => catalog.find(x => x.id === pid) || { id: pid, name: lines.find(l => l.product_id === pid)?.product_name, price: 0, min: 1, inc: 1 };
    box.innerHTML = `${places.length > 1 ? `<div class="tabs">${places.map(pl => `<button class="tab ${pl.id === place ? 'active' : ''}" data-place="${pl.id ?? ''}">${esc(pl.label)}</button>`).join('')}</div><div class="spacer"></div>` : ''}
      <div class="table-wrap"><table class="small standing"><thead><tr><th>Product</th>${WEEKDAYS.map(w => `<th class="num">${w}</th>`).join('')}<th></th></tr></thead><tbody>
      ${pids.map(pid => `<tr data-pid="${pid}"><td><strong>${esc(p(pid).name)}</strong><div class="muted">${money(p(pid).price)}${p(pid).min > 1 || p(pid).inc > 1 ? ` · min ${p(pid).min}, steps of ${p(pid).inc}` : ''}</div></td>
        ${WEEKDAYS.map((_, wd) => `<td class="num"><input type="number" min="0" step="${p(pid).inc}" data-wd="${wd}" value="${val(pid, wd)}" style="width:58px"></td>`).join('')}
        <td><button class="btn sm danger" data-rmrow>✕</button></td></tr>`).join('') || `<tr><td colspan="9" class="muted">No standing order for ${esc(places.find(x => x.id === place).label)} yet.</td></tr>`}
      </tbody></table></div>
      <div class="row" style="margin-top:8px"><select id="st-add"><option value="">+ Add a product…</option>${catalog.filter(x => !pids.includes(x.id)).map(x => `<option value="${x.id}">${esc(x.name)}${x.in_menu ? '' : ' (off menu)'} · ${money(x.price)}</option>`).join('')}</select>
        <span class="grow"></span><button class="btn primary" id="st-save">Save standing order</button></div>`;
  };
  const collect = () => $$('tr[data-pid]', box).flatMap(tr => $$('[data-wd]', tr).filter(i => Number(i.value) > 0)
    .map(i => ({ product_id: Number(tr.dataset.pid), weekday: Number(i.dataset.wd), qty: Number(i.value), address_id: place })));
  const keep = () => { c.standing = [...c.standing.filter(s => (s.address_id || null) !== place), ...collect().map(l => ({ ...l, product_name: catalog.find(x => x.id === l.product_id)?.name }))]; };
  box.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.place !== undefined) { keep(); place = b.dataset.place ? Number(b.dataset.place) : null; return draw(); }
    if (b.dataset.rmrow !== undefined) { b.closest('tr').remove(); keep(); return draw(); }
    if (b.id === 'st-save') {
      try { await api(`/wholesale/${c.id}/standing`, { method: 'PUT', body: { address_id: place, lines: collect() } }); toast('Standing order saved'); after(); } catch (er) { fail(er); }
    }
  };
  box.onchange = e => {
    if (e.target.id !== 'st-add' || !e.target.value) return;
    keep();
    const pid = Number(e.target.value);
    const prod = catalog.find(x => x.id === pid);
    for (const wd of [1, 2, 3, 4, 5]) c.standing.push({ product_id: pid, weekday: wd, qty: prod.min, address_id: place, product_name: prod.name });
    draw();
  };
  draw();
}

// ----- Orders tab -----
let wsOrdState = { from: todayStr(), to: addDays(todayStr(), 7), scope: 'open' };
async function wholesaleOrders(main, head) {
  const qs = new URLSearchParams({ type: 'wholesale', date_field: 'pickup', from: wsOrdState.from, to: wsOrdState.to });
  if (wsOrdState.scope === 'open') qs.set('open', '1');
  const list = (await api(`/orders?${qs}`)).sort((a, b) => a.pickup_date.localeCompare(b.pickup_date) || a.id - b.id);
  main.innerHTML = `${head}
    <div class="toolbar"><div class="tabs">${[['open', 'To deliver'], ['all', 'All']].map(([k, l]) => `<button class="tab ${wsOrdState.scope === k ? 'active' : ''}" data-scope="${k}">${l}</button>`).join('')}</div>
      <label class="small muted">From <input type="date" id="wo-from" value="${wsOrdState.from}"></label><label class="small muted">to <input type="date" id="wo-to" value="${wsOrdState.to}"></label>
      <span class="grow"></span><button class="btn" id="wo-gen">Generate standing orders now</button><button class="btn primary" id="wo-new">+ Wholesale order</button></div>
    <div class="toolbar small" id="wo-bulk" style="display:none"><span id="wo-count"></span>
      <button class="btn sm" data-bulk="deliver">✅ Mark delivered</button><button class="btn sm" data-bulk="packing">📦 Packing slips</button><button class="btn sm" data-bulk="invoice">🧾 Invoices</button></div>
    <div class="card table-wrap" style="padding:0">${list.length ? `<table><thead><tr><th style="width:30px"><input type="checkbox" id="wo-all"></th><th>#</th><th>Delivery</th><th>Account</th><th>Items</th><th>Status</th><th class="num">Total</th><th></th></tr></thead><tbody>
      ${list.map(o => `<tr data-id="${o.id}"><td><input type="checkbox" class="wo-pick" value="${o.id}"></td><td class="click" data-open>${o.id}</td>
        <td>${esc(fmtDate(o.pickup_date))}${lockInfoText(o.pickup_date)}<div class="small muted">${esc(o.delivery_address || 'Pickup')}</div></td>
        <td>${esc(o.customer_name)}</td><td class="small">${esc(o.summary || '')}</td><td>${badge(o.status)}</td><td class="num">${money(o.total)}</td>
        <td class="right">${['open', 'ready'].includes(o.status) ? '<button class="btn sm" data-edit>Edit</button>' : ''}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">No wholesale orders in this range.</div>'}</div>`;
  const go = () => wholesaleOrders(main, head);
  const picked = () => $$('.wo-pick:checked', main).map(i => Number(i.value));
  const paintBulk = () => { const n = picked().length; $('#wo-bulk').style.display = n ? '' : 'none'; $('#wo-count').textContent = `${n} selected`; };
  main.onclick = async e => {
    if (e.target.matches('input[type=checkbox]')) { if (e.target.id === 'wo-all') $$('.wo-pick', main).forEach(i => (i.checked = e.target.checked)); return paintBulk(); }
    const b = e.target.closest('button, [data-open]');
    if (!b) return;
    const row = e.target.closest('tr[data-id]');
    if (b.dataset.scope) { wsOrdState.scope = b.dataset.scope; return go(); }
    if (b.dataset.open !== undefined) return openOrder(Number(row.dataset.id), go);
    if (b.dataset.edit !== undefined) { if (await editWholesaleItems(Number(row.dataset.id))) go(); return; }
    if (b.dataset.bulk === 'deliver') {
      const ids = picked().filter(i => ['open', 'ready'].includes(list.find(o => o.id === i)?.status));
      if (!ids.length || !(await confirmBox(`Mark ${ids.length} order${ids.length > 1 ? 's' : ''} delivered? They become invoices.`, 'Mark delivered'))) return;
      for (const oid of ids) { try { await api(`/orders/${oid}/fulfill`, { method: 'POST', body: { taken_by: staff() } }); } catch (er) { fail(er); } }
      toast(`${ids.length} delivered`); return go();
    }
    if (b.dataset.bulk) return printOrders(picked(), b.dataset.bulk);
  };
  $('#wo-from').onchange = e => { wsOrdState.from = e.target.value; go(); };
  $('#wo-to').onchange = e => { wsOrdState.to = e.target.value; go(); };
  $('#wo-new').onclick = () => newWholesaleOrder(null, go);
  $('#wo-gen').onclick = async () => {
    try {
      let n = 0;
      for (let i = 0; i <= Number(S.settings.wholesale_lead_days || 0); i++) n += (await api('/wholesale/generate', { method: 'POST', body: { date: addDays(todayStr(), i) } })).created;
      toast(n ? `${n} orders created` : 'Everything is already generated'); go();
    } catch (er) { fail(er); }
  };
}

// ----- Invoices tab -----
let wsInvState = { status: 'unpaid' };
async function wholesaleInvoices(main, head) {
  const list = await api(`/wholesale/invoices?status=${wsInvState.status}`);
  const total = round2(list.reduce((s, i) => s + i.balance, 0));
  main.innerHTML = `${head}
    <div class="toolbar"><div class="tabs">${[['unpaid', 'Unpaid'], ['overdue', 'Overdue'], ['paid', 'Paid'], ['all', 'All']].map(([k, l]) => `<button class="tab ${wsInvState.status === k ? 'active' : ''}" data-st="${k}">${l}</button>`).join('')}</div>
      <span class="grow muted small">${list.length} invoice${list.length === 1 ? '' : 's'}${total > 0.009 ? ` · ${money(total)} outstanding` : ''}</span>
      <button class="btn" id="iv-print">🖨 Print selected</button></div>
    <div class="card table-wrap" style="padding:0">${list.length ? `<table><thead><tr><th style="width:30px"><input type="checkbox" id="iv-all"></th><th>#</th><th>Account</th><th>Delivered</th><th>Due</th><th class="num">Total</th><th class="num">Balance</th><th></th></tr></thead><tbody>
      ${list.map(i => `<tr class="click" data-id="${i.id}" data-acc="${i.customer_id}"><td><input type="checkbox" class="iv-pick" value="${i.id}"></td><td>${i.id}</td><td>${esc(i.customer_name)}</td>
        <td>${esc(fmtDate(i.delivered_on || i.pickup_date))}</td><td>${esc(fmtDate(i.due_date))}</td><td class="num">${money(i.total)}</td>
        <td class="num">${i.balance > 0.009 ? money(i.balance) : '—'}</td><td>${INVOICE_STATE[i.state]}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No invoices here.</div>'}</div>`;
  main.onclick = e => {
    if (e.target.matches('input[type=checkbox]')) { if (e.target.id === 'iv-all') $$('.iv-pick', main).forEach(i => (i.checked = e.target.checked)); return; }
    const b = e.target.closest('[data-st]');
    if (b) { wsInvState.status = b.dataset.st; return wholesaleInvoices(main, head); }
    const r = e.target.closest('tr[data-id]');
    if (r) openOrder(Number(r.dataset.id), () => wholesaleInvoices(main, head));
  };
  $('#iv-print').onclick = () => { const ids = $$('.iv-pick:checked', main).map(i => Number(i.value)); ids.length ? printOrders(ids, 'invoice') : toast('Tick the invoices to print', true); };
}

// ----- Menus tab -----
async function wholesaleMenus(main, head) {
  const [menus, accounts, products] = await Promise.all([api('/wholesale-menus'), api('/customers?type=wholesale'), api('/products?all=1')]);
  const standard = products.filter(p => p.kind === 'standard');
  main.innerHTML = `${head}
    <div class="toolbar"><span class="muted small grow">A menu price is what the account pays. Leave the price empty to charge retail minus the account’s discount. If an account has two menus with the same item, the lower price wins.</span>
      <input id="mn-name" placeholder="New menu name"><button class="btn primary" id="mn-add">+ New menu</button></div>
    ${menus.map(m => `<div class="card menu-card" data-menu="${m.id}">
      <div class="row"><input class="mn-title" value="${esc(m.name)}"><span class="grow"></span><button class="btn sm danger" data-mdel>Delete menu</button><button class="btn sm primary" data-msave>Save menu</button></div>
      <div class="small muted" style="margin-top:8px">Accounts</div>
      <div class="chips">${accounts.map(a => `<label class="check chip"><input type="checkbox" data-macc="${a.id}" ${m.customer_ids.includes(a.id) ? 'checked' : ''}> ${esc(a.name)}</label>`).join('') || '<span class="muted small">No wholesale accounts</span>'}</div>
      <table class="small" style="margin-top:8px"><thead><tr><th>Product</th><th class="num">Retail</th><th class="num">Menu price</th><th></th></tr></thead><tbody>
        ${m.items.map(i => `<tr data-mi="${i.product_id}"><td>${esc(i.name)}${i.wholesale_only ? ' <span class="badge">Wholesale only</span>' : ''}</td><td class="num">${money(i.retail)}</td>
          <td class="num"><input class="mi-price" type="number" min="0" step="0.5" value="${i.price ?? ''}" placeholder="retail − %" style="width:100px"></td>
          <td class="right"><button class="btn sm danger" data-mirm>✕</button></td></tr>`).join('')}</tbody></table>
      <div class="row" style="margin-top:8px"><select class="mi-add"><option value="">+ Add a product…</option>${standard.filter(p => !m.items.some(i => i.product_id === p.id)).map(p => `<option value="${p.id}">${esc(p.name)} · ${money(p.price)}</option>`).join('')}</select></div>
    </div><div class="spacer"></div>`).join('') || '<div class="empty card">No menus yet.</div>'}`;
  const go = () => wholesaleMenus(main, head);
  main.onchange = e => {
    if (!e.target.matches('.mi-add') || !e.target.value) return;
    const card = e.target.closest('[data-menu]');
    const p = standard.find(x => x.id === Number(e.target.value));
    $('tbody', card).insertAdjacentHTML('beforeend', `<tr data-mi="${p.id}"><td>${esc(p.name)}</td><td class="num">${money(p.price)}</td>
      <td class="num"><input class="mi-price" type="number" min="0" step="0.5" placeholder="retail − %" style="width:100px"></td><td class="right"><button class="btn sm danger" data-mirm>✕</button></td></tr>`);
    e.target.querySelector(`option[value="${p.id}"]`).remove();
    e.target.value = '';
  };
  main.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    const card = b.closest('[data-menu]');
    try {
      if (b.id === 'mn-add') { await api('/wholesale-menus', { method: 'POST', body: { name: $('#mn-name').value } }); return go(); }
      if (b.dataset.mirm !== undefined) { b.closest('tr').remove(); return; }
      if (b.dataset.mdel !== undefined) {
        if (!(await confirmBox('Delete this menu? Accounts on it fall back to retail minus their discount.', 'Delete', true))) return;
        await api(`/wholesale-menus/${card.dataset.menu}`, { method: 'DELETE' }); return go();
      }
      if (b.dataset.msave !== undefined) {
        await api(`/wholesale-menus/${card.dataset.menu}`, { method: 'PUT', body: {
          name: $('.mn-title', card).value,
          items: $$('tr[data-mi]', card).map(tr => ({ product_id: Number(tr.dataset.mi), price: $('.mi-price', tr).value })),
          customer_ids: $$('[data-macc]:checked', card).map(i => Number(i.dataset.macc)),
        } });
        toast('Menu saved'); return go();
      }
    } catch (er) { fail(er); }
  };
}

// ----- Order entry & editing -----
// Quantity grid over the account's catalog. Returns [{product_id, qty}] or null.
function qtyGridHtml(catalog, current = new Map()) {
  return `<input class="qg-search" placeholder="Search products…" style="width:100%;margin-bottom:8px">
    <div class="qty-grid">${catalog.map(p => `<div class="qg-row ${current.get(p.id) ? 'sel' : ''}" data-pid="${p.id}" data-name="${esc(p.name.toLowerCase())}">
      <span class="grow"><strong>${esc(p.name)}</strong>${p.in_menu ? '' : ' <span class="muted small">(off menu)</span>'}${p.wholesale_only ? ' <span class="badge">W/S only</span>' : ''}
        <div class="small muted">${money(p.price)}${p.min > 1 || p.inc > 1 ? ` · min ${p.min}, steps of ${p.inc}` : ''}</div></span>
      <input type="number" min="0" step="${p.inc}" value="${current.get(p.id) || ''}" placeholder="0" data-min="${p.min}" data-inc="${p.inc}" data-price="${p.price}">
    </div>`).join('')}</div>`;
}
function bindQtyGrid(root, onChange) {
  $('.qg-search', root).addEventListener('input', e => {
    const q = e.target.value.toLowerCase();
    $$('.qg-row', root).forEach(r => (r.style.display = !q || r.dataset.name.includes(q) ? '' : 'none'));
  });
  root.addEventListener('input', e => {
    if (!e.target.matches('.qg-row input')) return;
    const i = e.target, n = Number(i.value) || 0, min = Number(i.dataset.min), inc = Number(i.dataset.inc);
    i.closest('.qg-row').classList.toggle('sel', n > 0);
    i.classList.toggle('bad', n > 0 && (n < min || (n - min) % inc !== 0));
    onChange?.();
  });
}
const qtyGridItems = root => $$('.qg-row input', root).filter(i => Number(i.value) > 0).map(i => ({ product_id: Number(i.closest('.qg-row').dataset.pid), qty: Number(i.value), price: Number(i.dataset.price) }));

async function newWholesaleOrder(accountId, after) {
  const accounts = (await api('/wholesale/accounts')).filter(a => !a.suspended);
  if (!accounts.length) return toast('Add an active wholesale account first', true);
  let acc = accounts.find(a => a.id === accountId) || accounts[0];
  const m = modal({
    title: 'Wholesale order', xl: true,
    body: `<div class="form">
        <label class="field">Account<select id="wn-acc">${accounts.map(a => `<option value="${a.id}" ${a.id === acc.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
        <label class="field">Deliver to<select id="wn-addr"></select></label>
        <label class="field">Date<input id="wn-date" type="date" min="${todayStr()}" value="${addDays(todayStr(), 2)}"></label>
        <label class="field full">Notes<input id="wn-notes" placeholder="Delivery instructions, packing notes…"></label></div>
      <div class="spacer"></div><div id="wn-grid"></div>`,
    foot: `<div class="grow" id="wn-total"></div><button class="btn" data-close>Cancel</button><button class="btn primary" id="wn-save">Place order</button>`,
  });
  let account;
  const total = () => {
    const items = qtyGridItems(m.el);
    const sub = items.reduce((s, i) => s + i.qty * i.price, 0);
    const addr = account?.addresses.find(a => a.id === Number($('#wn-addr', m.el).value));
    $('#wn-total', m.el).innerHTML = `<strong>${money(sub)}</strong> <span class="muted small">+ tax${addr?.delivery_charge ? ` + ${money(addr.delivery_charge)} delivery` : ''} · ${items.length} item${items.length === 1 ? '' : 's'}</span>`;
  };
  const load = async () => {
    [account] = await Promise.all([api(`/customers/${acc.id}`)]);
    const catalog = await api(`/wholesale/${acc.id}/catalog`);
    $('#wn-addr', m.el).innerHTML = account.addresses.map(a => `<option value="${a.id}">${esc(a.label)} · ${esc(a.address)}</option>`).join('') || '<option value="">Pickup (no address on file)</option>';
    $('#wn-grid', m.el).innerHTML = qtyGridHtml(catalog);
    bindQtyGrid($('#wn-grid', m.el), total);
    total();
  };
  $('#wn-acc', m.el).onchange = e => { acc = accounts.find(a => a.id === Number(e.target.value)); load().catch(fail); };
  $('#wn-addr', m.el).onchange = total;
  $('#wn-save', m.el).onclick = async () => {
    const items = qtyGridItems(m.el);
    if (!items.length) return toast('Enter at least one quantity', true);
    try {
      const o = await withOverride(pin => api('/orders', { method: 'POST', body: {
        type: 'wholesale', customer_id: acc.id, address_id: Number($('#wn-addr', m.el).value) || null, pickup_date: $('#wn-date', m.el).value,
        notes: $('#wn-notes', m.el).value, items: items.map(i => ({ product_id: i.product_id, qty: i.qty, unit_price: 0 })), taken_by: staff(), override_pin: pin,
      } }));
      if (!o) return;
      m.close(); toast(`Wholesale order #${o.id} placed · ${money(o.total)}`); after?.();
    } catch (er) { fail(er); }
  };
  await load();
}

async function editWholesaleItems(orderId) {
  const o = await api(`/orders/${orderId}`);
  const catalog = await api(`/wholesale/${o.customer_id}/catalog`);
  const current = new Map(o.items.map(i => [i.product_id, i.qty]));
  // Items on the order that aren't in the catalog any more still need a row.
  for (const i of o.items) if (!catalog.some(p => p.id === i.product_id)) catalog.unshift({ id: i.product_id, name: i.name, price: i.unit_price, min: 1, inc: 1, in_menu: false });
  return new Promise(resolve => {
    let saved = false;
    const m = modal({
      title: `Edit #${o.id} · ${o.customer_name} · ${fmtDate(o.pickup_date)}`, xl: true,
      body: `${lockInfoText(o.pickup_date) ? `<p class="warn-text small">🔒 This delivery is past its lock time (${esc(lockLabel())}). Saving needs the manager PIN.</p>` : ''}<div id="we-grid">${qtyGridHtml(catalog, current)}</div>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="we-save">Save changes</button>`,
      onClose: () => resolve(saved),
    });
    bindQtyGrid($('#we-grid', m.el));
    $('#we-save', m.el).onclick = async () => {
      try {
        const items = qtyGridItems(m.el).map(i => ({ product_id: i.product_id, qty: i.qty }));
        const done = await withOverride(pin => api(`/orders/${o.id}/items`, { method: 'PUT', body: { items, override_pin: pin, taken_by: staff() } }));
        if (!done) return;
        saved = true; m.close(); toast(`#${o.id} updated · ${money(done.total)}`);
      } catch (er) { fail(er); }
    };
  });
}

// ----- Money: payments, credits, statements -----
function receivePayment(c, preselected = []) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: `Receive payment · ${c.name}`,
      body: `<div class="form">
          <label class="field">Amount<input id="rp-amt" type="number" min="0" step="0.01" placeholder="0"></label>
          <label class="field">Method<select id="rp-method">${PAY_METHODS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
          <label class="field full">Reference<input id="rp-note" placeholder="UTR / cheque no."></label>
          ${c.credit_available > 0.009 ? `<label class="check full"><input type="checkbox" id="rp-credit" checked> Use ${money(c.credit_available)} account credit first</label>` : ''}
        </div>
        <p class="small muted">${preselected.length ? `Pays invoices ${preselected.map(i => `#${i}`).join(', ')} in that order.` : 'Pays the oldest delivered invoices first.'} Anything left over is kept as account credit.</p>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="rp-go">Record payment</button>`,
      onClose: () => resolve(done),
    });
    $('#rp-go', m.el).onclick = async () => {
      try {
        const r = await api(`/wholesale/${c.id}/payments`, { method: 'POST', body: {
          amount: Number($('#rp-amt', m.el).value) || 0, method: $('#rp-method', m.el).value, note: $('#rp-note', m.el).value,
          use_credit: !!$('#rp-credit', m.el)?.checked, order_ids: preselected, taken_by: staff(),
        } });
        const paidInv = [...new Set(r.applied.map(a => a.order_id))];
        toast(`Applied to ${paidInv.length} invoice${paidInv.length === 1 ? '' : 's'}${r.leftover_credit ? ` · ${money(r.leftover_credit)} kept as credit` : ''}`);
        done = true; m.close();
      } catch (er) { fail(er); }
    };
    setTimeout(() => $('#rp-amt', m.el).focus(), 30);
  });
}

function addCredit(c, invoices, invoiceId) {
  return new Promise(resolve => {
    let done = false;
    const open = invoices.filter(i => i.state !== 'paid');
    const m = modal({
      title: `Credit · ${c.name}`,
      body: `<div class="form">
        <label class="field">Amount<input id="cr-amt" type="number" min="0" step="0.01"></label>
        <label class="field">Apply to<select id="cr-inv"><option value="">Account (use later)</option>${open.map(i => `<option value="${i.id}" ${i.id === invoiceId ? 'selected' : ''}>Invoice #${i.id} · owes ${money(i.balance)}</option>`).join('')}</select></label>
        <label class="field full">Reason<input id="cr-reason" placeholder="e.g. 6 croissants missed in packing"></label></div>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="cr-go">Add credit</button>`,
      onClose: () => resolve(done),
    });
    $('#cr-go', m.el).onclick = async () => {
      try {
        await api(`/wholesale/${c.id}/credits`, { method: 'POST', body: { amount: Number($('#cr-amt', m.el).value), reason: $('#cr-reason', m.el).value, order_id: Number($('#cr-inv', m.el).value) || null, taken_by: staff() } });
        toast('Credit added'); done = true; m.close();
      } catch (er) { fail(er); }
    };
  });
}

async function statementModal(c) {
  const t = todayStr();
  let from = `${t.slice(0, 8)}01`, to = t;
  const m = modal({ title: `Statement · ${c.name}`, wide: true, body: '<div id="sm-body"></div>',
    foot: `<label class="small muted">From <input type="date" id="sm-from" value="${from}"></label><label class="small muted">to <input type="date" id="sm-to" value="${to}"></label>
      <span class="grow"></span><button class="btn primary" id="sm-print">🖨 Print / PDF</button>` });
  let st;
  const load = async () => {
    st = await api(`/wholesale/${c.id}/statement?from=${from}&to=${to}`);
    $('#sm-body', m.el).innerHTML = statementHtml(st, false);
  };
  $('#sm-from', m.el).onchange = e => { from = e.target.value; load().catch(fail); };
  $('#sm-to', m.el).onchange = e => { to = e.target.value; load().catch(fail); };
  $('#sm-print', m.el).onclick = () => printHtml(statementHtml(st, true));
  await load();
}

function statementHtml(st, print) {
  const c = st.customer;
  return `<div class="${print ? 'doc page' : ''}">
    ${print ? `<div class="doc-head">${shopHead()}<div class="doc-meta"><div class="doc-title">STATEMENT</div><div>${esc(fmtDate(st.from))} – ${esc(fmtDate(st.to))}</div></div></div>
      <div class="doc-cust"><strong>${esc(c.name)}</strong>${c.billing_email ? ` · ${esc(c.billing_email)}` : ''}${c.tax_exempt_no ? `<div>Tax exempt no. ${esc(c.tax_exempt_no)}</div>` : ''}</div>` : ''}
    <table class="doc-items"><thead><tr><th>Date</th><th>Details</th><th class="num">Amount</th><th class="num">Balance</th></tr></thead><tbody>
      <tr><td>${esc(fmtDate(st.from))}</td><td><em>Opening balance</em></td><td></td><td class="num">${money(st.opening)}</td></tr>
      ${st.lines.map(l => `<tr><td>${esc(fmtDate(l.date))}</td><td>${esc(l.description)}</td><td class="num">${money(l.amount)}</td><td class="num">${money(l.balance)}</td></tr>`).join('')}
      <tr><td>${esc(fmtDate(st.to))}</td><td><strong>Closing balance</strong></td><td></td><td class="num"><strong>${st.closing < 0 ? `${money(-st.closing)} in credit` : money(st.closing)}</strong></td></tr>
    </tbody></table>
    ${st.unpaid.length ? `<h3 style="margin-top:14px">Unpaid invoices</h3><table class="doc-items"><thead><tr><th>Invoice</th><th>Delivered</th><th>Due</th><th class="num">Balance</th><th></th></tr></thead><tbody>
      ${st.unpaid.map(i => `<tr><td>#${i.id}</td><td>${esc(fmtDate(i.delivered_on || i.pickup_date))}</td><td>${esc(fmtDate(i.due_date))}</td><td class="num">${money(i.balance)}</td><td>${i.state === 'overdue' ? '<strong>OVERDUE</strong>' : ''}</td></tr>`).join('')}</tbody></table>` : ''}
    ${st.credit > 0.009 ? `<p>Credit on account: <strong>${money(st.credit)}</strong></p>` : ''}
    <p class="small muted">Payment terms: ${st.terms_days} days.${S.settings.upi_id ? ` UPI: ${esc(S.settings.upi_id)}` : ''}</p>
  </div>`;
}

function invoiceHtml(o) {
  const credits = o.payments.filter(p => p.method === 'credit');
  const payments = o.payments.filter(p => p.method !== 'credit');
  return `<div class="doc page">
    <div class="doc-head">${shopHead()}<div class="doc-meta"><div class="doc-title">${o.status === 'fulfilled' ? `TAX INVOICE ${esc(billNo(o))}` : `PRO-FORMA #${o.id}`}</div>
      <div>${o.fulfilled_at ? `Delivered ${esc(fmtDate(o.fulfilled_at.slice(0, 10)))}` : `Due for delivery ${esc(fmtDate(o.pickup_date))}`}</div>${o.due_date ? `<div><strong>Due ${esc(fmtDate(o.due_date))}</strong></div>` : ''}</div></div>
    <div class="doc-cust"><div class="small muted">Bill to</div><strong>${esc(o.customer_name)}</strong>${o.billing_email ? ` · ${esc(o.billing_email)}` : ''}
      ${o.delivery_address ? `<div>Deliver to: ${esc(o.delivery_address)}</div>` : ''}${o.tax_exempt_no ? `<div>Tax exempt no. ${esc(o.tax_exempt_no)}</div>` : ''}</div>
    <table class="doc-items"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead><tbody>
      ${o.items.map(i => `<tr><td>${esc(i.name)}</td><td class="num">${i.qty}</td><td class="num">${money(i.unit_price)}</td><td class="num">${money(i.line_total)}</td></tr>`).join('')}
    </tbody></table>
    <table class="doc-totals">
      <tr><td>Subtotal</td><td>${money(o.subtotal)}</td></tr>
      <tr><td>${o.tax_inclusive ? 'Incl. tax' : 'Tax'}${o.tax ? '' : ' (exempt)'}</td><td>${money(o.tax)}</td></tr>
      ${o.delivery_charge ? `<tr><td>Delivery</td><td>${money(o.delivery_charge)}</td></tr>` : ''}
      ${Math.abs(o.round_off || 0) >= 0.005 ? `<tr><td>Round off</td><td>${o.round_off > 0 ? '+' : '−'}${money(Math.abs(o.round_off))}</td></tr>` : ''}
      <tr class="grand"><td>Total</td><td>${money(o.total)}</td></tr>
      ${credits.map(p => `<tr><td>Credit: ${esc(p.note || '')}</td><td>−${money(p.amount)}</td></tr>`).join('')}
      ${payments.map(p => `<tr><td>Paid ${esc(p.method.toUpperCase())} ${esc(fmtDate(p.created_at.slice(0, 10)))}</td><td>−${money(p.amount)}</td></tr>`).join('')}
      <tr class="grand"><td>Balance due</td><td>${money(balanceOf(o))}</td></tr>
    </table>
    ${o.notes ? `<div class="doc-notes">${esc(o.notes)}</div>` : ''}
    <div class="doc-foot">${S.settings.upi_id ? `Pay by UPI to ${esc(S.settings.upi_id)} · ` : ''}Please quote invoice #${o.id} with your payment.</div>
  </div>`;
}

// ---------- View: Products ----------
let cakeTplId = null;
const LIST_LABEL = { flavor: 'Sponge flavours', filling: 'Fillings', frosting: 'Frostings', decoration: 'Decorations' };
views.products = async main => {
  const [list, cfg, depts, seasons] = await Promise.all([api('/products?all=1'), api('/cake-config'), api('/departments'), api('/seasons')]);
  S.seasons = seasons;
  S.cake = cfg; S.departments = depts; S.allProducts = list;
  if (!cfg.templates.some(t => t.id === cakeTplId)) cakeTplId = cfg.templates[0]?.id ?? null;
  const tpl = cfg.templates.find(t => t.id === cakeTplId);
  main.innerHTML = `
    <div class="toolbar"><h1>Products</h1><span class="grow"></span><button class="btn" id="pd-format">⬇ Download format</button><button class="btn" id="pd-list">⬇ Download current menu</button><button class="btn" id="pd-up">⬆ Upload Excel</button><button class="btn" id="pd-newb">+ New bundle</button><button class="btn primary" id="pd-new">+ Add item</button></div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th class="num">Code</th><th>Product</th><th>Category</th><th class="num">Price</th><th>Wholesale</th><th class="num">Stock</th><th></th></tr></thead><tbody>
      ${list.map(p => `<tr class="${p.active ? '' : 'inactive'}" data-pid="${p.id}"><td class="num muted">${p.code ?? ''}</td><td class="click" data-edit>${foodDot(p)}<strong>${esc(p.name)}</strong>${p.kind === 'bundle' ? ' <span class="badge custom">Bundle</span>' : ''}${p.active ? '' : ' <span class="badge">Hidden</span>'}
        <div class="small muted">${p.variations?.length ? `${esc(p.variations.map(v => v.name).join(', '))} · ` : ''}${p.addons?.length ? `${p.addons.length} add-on${p.addons.length > 1 ? 's' : ''} · ` : ''}${p.kind === 'bundle' ? esc(MODE_LABEL[p.bundle?.price_mode] || '') : esc(deptNames(p.departments) || 'No department')}${p.lead_days ? ` · ${p.lead_days}d notice` : ''}${p.seasons?.length ? ` · 🗓 ${esc(p.seasons.map(id => seasons.find(x => x.id === id)?.name).filter(Boolean).join(', '))}` : ''}</div></td><td>${esc(p.category)}</td>
        <td class="num">${p.kind === 'bundle' && p.bundle?.price_mode !== 'fixed' ? '<span class="muted">by choice</span>' : `${p.variations?.length ? 'from ' : ''}${money(p.price)}`}</td><td class="small">${p.kind === 'bundle' ? '' : `${p.wholesale_only ? '<span class="badge">Only</span> ' : ''}${p.wholesale_min_qty > 1 || p.wholesale_increment > 1 ? `min ${p.wholesale_min_qty}, ×${p.wholesale_increment}` : ''}`}</td>
        <td class="num">${p.kind === 'bundle' ? '<span class="muted">from items</span>' : p.track_stock ? `<span class="${p.stock <= p.low_stock ? 'badge low' : ''}">${p.stock}</span> ${expiryBadge(p)}` : '<span class="muted">n/a</span>'}</td>
        <td class="right">${p.track_stock ? `<button class="btn sm" data-stock="-1">−</button> <button class="btn sm" data-stock="1">+</button> <button class="btn sm" data-stock="ask">Stock…</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="spacer"></div>
    <div class="card"><h2>Seasons</h2><p class="small muted">Products in a season can only be ordered for pickup inside its dates (e.g. Diwali boxes, Christmas plum cake). Tick seasons on each product.</p>
      <table class="small"><tbody>${seasons.map(x => `<tr data-sid2="${x.id}"><td><strong>${esc(x.name)}</strong></td><td>${esc(fmtDate(x.start_date))} – ${esc(fmtDate(x.end_date))}</td>
        <td class="muted">${list.filter(pp => pp.seasons?.includes(x.id)).length} products</td><td class="right"><button class="btn sm danger" data-sdel2>Remove</button></td></tr>`).join('') || '<tr><td class="muted">No seasons yet</td></tr>'}</tbody></table>
      <div class="row" style="margin-top:8px"><input id="se-name" placeholder="e.g. Raksha Bandhan 2027" class="grow"><input id="se-from" type="date"><input id="se-to" type="date"><button class="btn sm" id="se-add">Add season</button></div></div>
    <div class="spacer"></div>
    <div class="card"><h2>Departments</h2><p class="small muted">Who makes what. Production prints one list per department; a product can be in several.</p>
      <div class="chips">${depts.map(d => `<span class="chip dept-chip" data-did="${d.id}"><input class="dp-name" value="${esc(d.name)}" size="${Math.max(6, d.name.length)}">
        <button class="link small" data-dsave>Save</button> <button class="link small danger" data-ddel>Delete</button></span>`).join('')}</div>
      <div class="row" style="margin-top:8px"><input id="dep-new" placeholder="New department, e.g. Savoury"><button class="btn sm" id="dep-add">Add</button></div></div>
    <div class="spacer"></div>
    <div class="toolbar"><h1>Custom cakes</h1><span class="muted small grow">A template holds sizes; each size sets its price, servings and layers. Flavour and filling upcharges apply once per tier.</span></div>
    <div class="card">
      <div class="row"><div class="tabs">${cfg.templates.map(t => `<button class="tab ${t.id === cakeTplId ? 'active' : ''}" data-tpl="${t.id}">${esc(t.name)}</button>`).join('')}</div>
        <button class="btn sm" id="ct-newtpl">+ New template</button></div>
      ${tpl ? `<div class="spacer"></div>
      <div class="row"><label class="field">Template name<input id="ct-tname" value="${esc(tpl.name)}"></label>
        <label class="field">Days' notice<input id="ct-tlead" type="number" min="0" max="60" value="${tpl.lead_days || 0}" style="width:90px"></label>
        <label class="field">Made by<select id="ct-tdept"><option value="">— no department —</option>${depts.map(d => `<option value="${d.id}" ${d.id === tpl.department_id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>
        <label class="check"><input type="checkbox" id="ct-tiers" ${tpl.allow_tiers ? 'checked' : ''}> Allow stacked tiers</label>
        <label class="field">GST rate${gstSelect('', tpl.gst_rate, 'id="ct-tgst"')}</label>
        <label class="field">HSN<input id="ct-thsn" value="${esc(tpl.hsn || '')}" placeholder="${esc(S.settings.default_hsn || '1905')}" maxlength="8" style="width:90px"></label>
        <button class="btn sm" id="ct-tsave">Save template</button><button class="btn sm danger" id="ct-tdel">Delete template</button></div>
      <div class="spacer"></div>
      <div class="table-wrap"><table class="small"><thead><tr><th>Size</th><th class="num">Price</th><th class="num">Serves</th><th class="num">Layers</th><th class="num">Extra layer</th><th>Not offered</th><th></th></tr></thead><tbody>
        ${tpl.sizes.map(s => `<tr data-sid="${s.id}">
          <td><input class="sz-name" value="${esc(s.name)}"></td>
          <td class="num"><input class="sz-price" type="number" min="0" value="${s.price}" style="width:90px"></td>
          <td class="num"><input class="sz-serv" type="number" min="0" value="${s.servings ?? ''}" style="width:70px"></td>
          <td class="num"><input class="sz-layers" type="number" min="1" max="12" value="${s.layers}" style="width:60px"></td>
          <td class="num"><input class="sz-extra" type="number" min="0" value="${s.extra_layer_price ?? ''}" placeholder="not offered" style="width:100px"></td>
          <td><button class="btn sm" data-excl>${s.excluded.length ? `${s.excluded.length} item${s.excluded.length > 1 ? 's' : ''}` : 'All offered'}</button></td>
          <td class="right"><button class="btn sm" data-ssave>Save</button> <button class="btn sm danger" data-sdel>✕</button></td></tr>`).join('')}
        <tr><td><input id="nsz-name" placeholder="New size, e.g. 9 inch round"></td><td class="num"><input id="nsz-price" type="number" min="0" style="width:90px"></td>
          <td class="num"><input id="nsz-serv" type="number" min="0" style="width:70px"></td><td class="num"><input id="nsz-layers" type="number" min="1" max="12" value="3" style="width:60px"></td>
          <td class="num"><input id="nsz-extra" type="number" min="0" placeholder="not offered" style="width:100px"></td><td></td><td class="right"><button class="btn sm primary" id="nsz-add">Add size</button></td></tr>
      </tbody></table></div>` : '<div class="empty">Create a template to start selling custom cakes.</div>'}
    </div>
    <div class="spacer"></div>
    <div class="grid g2 sel-lists">${Object.entries(LIST_LABEL).map(([key, label]) => {
      const rows = cfg.selections.filter(s => s.list === key);
      return `<div class="card"><h2>${label}</h2><table class="small"><tbody>${rows.map((s, i) => `<tr data-selid="${s.id}" data-list="${key}">
          <td><input class="sl-name" value="${esc(s.name)}"></td><td><input class="sl-price" type="number" min="0" value="${s.price}" style="width:80px" title="Upcharge"></td>
          <td class="right nowrap"><button class="btn sm" data-move="-1" ${i === 0 ? 'disabled' : ''} title="Move up">↑</button><button class="btn sm" data-move="1" ${i === rows.length - 1 ? 'disabled' : ''} title="Move down">↓</button>
            <button class="btn sm" data-lsave>Save</button> <button class="btn sm danger" data-ldel>✕</button></td></tr>`).join('')}</tbody></table>
        <div class="row" style="margin-top:8px"><input class="grow" placeholder="Add to ${label.toLowerCase()}" data-newname="${key}"><input type="number" min="0" placeholder="Upcharge" style="width:90px" data-newprice="${key}"><button class="btn sm" data-ladd="${key}">Add</button></div>
      </div>`;
    }).join('')}</div>`;

  const go = () => views.products(main);
  main.onclick = async e => {
    const row = e.target.closest('tr[data-pid]');
    const p = row && list.find(x => x.id === Number(row.dataset.pid));
    const b = e.target.closest('button');
    try {
      if (b?.dataset.stock) {
        if (b.dataset.stock === 'ask') return stockDialog(p, go);
        const delta = Number(b.dataset.stock);
        await api(`/products/${p.id}/stock`, { method: 'POST', body: delta > 0 ? { kind: 'received', qty: 1 } : { kind: 'adjust', delta: -1, reason: 'Quick −1' } }); return go();
      }
      if (e.target.closest('[data-edit]')) return p.kind === 'bundle' ? editBundle(p, go) : editProduct(p, go);
      if (!b) return;
      const dchip = b.closest('[data-did]');
      if (dchip && b.dataset.dsave !== undefined) { await api(`/departments/${dchip.dataset.did}`, { method: 'PUT', body: { name: $('.dp-name', dchip).value } }); toast('Saved'); return go(); }
      if (dchip && b.dataset.ddel !== undefined) {
        if (!(await confirmBox(`Delete department “${$('.dp-name', dchip).value}”? Products just lose that tag.`, 'Delete', true))) return;
        await api(`/departments/${dchip.dataset.did}`, { method: 'DELETE' }); return go();
      }
      if (b.id === 'dep-add') { await api('/departments', { method: 'POST', body: { name: $('#dep-new').value } }); return go(); }
      if (b.id === 'se-add') {
        await api('/seasons', { method: 'POST', body: { name: $('#se-name').value, start_date: $('#se-from').value, end_date: $('#se-to').value } });
        toast('Season added'); return go();
      }
      if (b.dataset.sdel2 !== undefined) {
        if (!(await confirmBox('Remove this season? Its products become available all year.', 'Remove', true))) return;
        await api(`/seasons/${b.closest('[data-sid2]').dataset.sid2}`, { method: 'DELETE' }); return go();
      }
      if (b.dataset.tpl) { cakeTplId = Number(b.dataset.tpl); return go(); }
      if (b.id === 'ct-newtpl') {
        const name = prompt('Template name, e.g. "Heart cakes" or "Cupcakes":', '');
        if (!name?.trim()) return;
        cakeTplId = (await api('/cake-templates', { method: 'POST', body: { name, allow_tiers: false } })).id;
        return go();
      }
      if (b.id === 'ct-tsave') {
        await api(`/cake-templates/${tpl.id}`, { method: 'PUT', body: { name: $('#ct-tname').value, allow_tiers: $('#ct-tiers').checked, department_id: $('#ct-tdept').value, lead_days: $('#ct-tlead').value, gst_rate: $('#ct-tgst').value, hsn: $('#ct-thsn').value } });
        toast('Template saved'); return go();
      }
      if (b.id === 'ct-tdel') {
        if (!(await confirmBox(`Delete “${tpl.name}” and its ${tpl.sizes.length} sizes? Past orders keep their details.`, 'Delete', true))) return;
        await api(`/cake-templates/${tpl.id}`, { method: 'DELETE' }); return go();
      }
      if (b.id === 'nsz-add') {
        await api('/cake-sizes', { method: 'POST', body: { template_id: tpl.id, name: $('#nsz-name').value, price: $('#nsz-price').value, servings: $('#nsz-serv').value, layers: $('#nsz-layers').value, extra_layer_price: $('#nsz-extra').value } });
        return go();
      }
      const srow = b.closest('tr[data-sid]');
      if (srow) {
        const size = tpl.sizes.find(s => s.id === Number(srow.dataset.sid));
        if (b.dataset.ssave !== undefined) {
          await api(`/cake-sizes/${size.id}`, { method: 'PUT', body: { name: $('.sz-name', srow).value, price: $('.sz-price', srow).value, servings: $('.sz-serv', srow).value, layers: $('.sz-layers', srow).value, extra_layer_price: $('.sz-extra', srow).value } });
          toast('Size saved'); return go();
        }
        if (b.dataset.sdel !== undefined) {
          if (!(await confirmBox(`Delete size “${size.name}”?`, 'Delete', true))) return;
          await api(`/cake-sizes/${size.id}`, { method: 'DELETE' }); return go();
        }
        if (b.dataset.excl !== undefined) { if (await editExclusions(size)) go(); return; }
      }
      const lrow = b.closest('tr[data-selid]');
      if (lrow) {
        const id = Number(lrow.dataset.selid);
        if (b.dataset.lsave !== undefined) {
          await api(`/cake-selections/${id}`, { method: 'PUT', body: { name: $('.sl-name', lrow).value, price: $('.sl-price', lrow).value } });
          toast('Saved'); return go();
        }
        if (b.dataset.ldel !== undefined) { await api(`/cake-selections/${id}`, { method: 'DELETE' }); return go(); }
        if (b.dataset.move) {
          const ids = cfg.selections.filter(s => s.list === lrow.dataset.list).map(s => s.id);
          const i = ids.indexOf(id), j = i + Number(b.dataset.move);
          [ids[i], ids[j]] = [ids[j], ids[i]];
          await api('/cake-selections/reorder', { method: 'POST', body: { ids } }); return go();
        }
      }
      if (b.dataset.ladd) {
        const k = b.dataset.ladd;
        await api('/cake-selections', { method: 'POST', body: { list: k, name: $(`[data-newname="${k}"]`).value, price: $(`[data-newprice="${k}"]`).value } });
        return go();
      }
    } catch (er) { fail(er); }
  };
  $('#pd-new').onclick = () => editProduct({ category: 'Pastries', track_stock: 1, active: 1, low_stock: 5, departments: [] }, go);
  $('#pd-newb').onclick = () => editBundle({ category: 'Bundles', active: 1 }, go);
  $('#pd-format').onclick = () => invDownload('/api/products/format.xlsx', 'Menu format.xlsx');
  $('#pd-list').onclick = () => invDownload('/api/products/menu.xlsx', 'Menu.xlsx');
  $('#pd-up').onclick = () => uploadMenu(go);
};

// Tick what a size does NOT offer (e.g. no fondant on a 6-inch).
function editExclusions(size) {
  return new Promise(resolve => {
    let saved = false;
    const ex = new Set(size.excluded);
    const m = modal({
      title: `Not offered in ${size.name}`,
      body: `<p class="muted small">Ticked items won't appear in the cake builder for this size.</p>
        ${['flavor', 'filling', 'frosting'].map(k => `<h3>${LIST_LABEL[k]}</h3><div class="chips">${S.cake.selections.filter(s => s.list === k).map(s =>
          `<label class="check chip"><input type="checkbox" value="${s.id}" ${ex.has(s.id) ? 'checked' : ''}> ${esc(s.name)}</label>`).join('')}</div>`).join('')}`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="ex-save">Save</button>`,
      onClose: () => resolve(saved),
    });
    $('#ex-save', m.el).onclick = async () => {
      try {
        await api(`/cake-sizes/${size.id}/exclusions`, { method: 'PUT', body: { selection_ids: $$('input:checked', m.body).map(i => Number(i.value)) } });
        saved = true; toast('Saved'); m.close();
      } catch (e) { fail(e); }
    };
  });
}

// R78: the name and price rows for an item's variations or add-ons.
const optionRows = (kind, list, max, eg) => `<div class="opt-rows" data-rows="${kind}">${Array.from({ length: max }, (_, i) => `<div class="opt-row"><input data-n maxlength="40" value="${esc(list?.[i]?.name ?? '')}" placeholder="${i ? '' : `e.g. ${eg}`}" aria-label="Name ${i + 1}"><input data-p type="number" min="0" step="0.01" value="${esc(list?.[i]?.price ?? '')}" placeholder="Price" aria-label="Price ${i + 1}"></div>`).join('')}</div>`;

// R78: upload, preview, then confirm. Nothing saves before the confirm.
function uploadMenu(after) {
  const m = modal({ title: 'Upload the menu from Excel', wide: true,
    body: `<p class="small muted">Use the downloaded format and keep its column headings. A serial number already on the menu updates that item, and a new one adds an item. Nothing is deleted, and stock never changes.</p>
      <label class="field full">Excel file (.xlsx)<input id="xl-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label><div id="xl-preview"></div>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="xl-go" disabled>Confirm upload</button>' });
  let file = null;
  const names = list => list.slice(0, 8).map(x => esc(x.name)).join(', ') + (list.length > 8 ? ` and ${list.length - 8} more` : '');
  $('#xl-file', m.el).onchange = async e => {
    const f = e.target.files[0];
    file = null; $('#xl-go', m.el).disabled = true; $('#xl-preview', m.el).innerHTML = '';
    if (!f) return;
    const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(new Error('That file could not be opened')); r.readAsDataURL(f); }).catch(fail);
    if (!data) return;
    try {
      const p = await api('/products/upload/preview', { method: 'POST', body: { file: data } });
      $('#xl-preview', m.el).innerHTML = `<div class="grid g4" style="margin:10px 0"><div class="card kpi"><div class="v">${p.added.length}</div><div class="l">New items</div></div><div class="card kpi"><div class="v">${p.changed.length}</div><div class="l">Changed</div></div>
          <div class="card kpi"><div class="v">${p.unchanged}</div><div class="l">Unchanged</div></div><div class="card kpi"><div class="v ${p.errors.length ? 'bad' : ''}">${p.errors.length}</div><div class="l">Errors</div></div></div>
        ${p.added.length ? `<p class="small"><strong>New:</strong> ${names(p.added)}</p>` : ''}${p.changed.length ? `<p class="small"><strong>Changed:</strong> ${names(p.changed)}</p>` : ''}
        ${p.errors.length ? `<p class="bad small">Fix these in the file and upload it again. Nothing has been saved.</p><div class="table-wrap"><table class="small"><thead><tr><th>Excel row</th><th>Item</th><th>Problem</th></tr></thead><tbody>${p.errors.map(x => `<tr><td>${x.row}</td><td>${esc(x.item)}</td><td>${esc(x.message)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
      if (!p.errors.length && (p.added.length || p.changed.length)) { file = data; $('#xl-go', m.el).disabled = false; }
    } catch (er) { fail(er); }
  };
  $('#xl-go', m.el).onclick = async () => {
    try { const r = await api('/products/upload/confirm', { method: 'POST', body: { file } }); m.close(); toast(`Saved: ${r.added.length} new, ${r.changed.length} changed`); S.products = await api('/products'); after?.(); } catch (e) { fail(e); }
  };
}

function editProduct(p, after) {
  const cats = [...new Set(S.products.map(x => x.category))];
  const m = modal({
    title: p.id ? `Edit ${p.name}` : 'Add item',
    body: `<div class="form">
      <label class="field full">Name *<input name="name" value="${esc(p.name)}"></label>
      <label class="field">Short code<input name="code" type="number" min="1" step="1" value="${esc(p.code ?? '')}" placeholder="Next free number"></label>
      <label class="field">Category<input name="category" list="pd-cats" value="${esc(p.category)}"><datalist id="pd-cats">${cats.map(c => `<option>${esc(c)}</option>`).join('')}</datalist></label>
      <label class="field">Food type<select name="food_type"><option value="">Choose</option>${['Veg', 'Non-veg', 'Eggless'].map(f => `<option ${p.food_type === f ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
      <label class="field" id="pe-price">Base price<input name="price" type="number" min="0" step="0.01" value="${esc(p.price ?? '')}"></label>
      <div class="field full"><label class="check"><input type="checkbox" id="pe-hasvar" ${p.variations?.length ? 'checked' : ''}> Has variation <span class="muted">(such as Small, Medium, Large. Each one holds its full selling price)</span></label>${optionRows('v', p.variations, 4, 'Small')}</div>
      <div class="field full"><label class="check"><input type="checkbox" id="pe-hasadd" ${p.addons?.length ? 'checked' : ''}> Has add-ons <span class="muted">(such as Extra cheese. The price is added to the item)</span></label>${optionRows('a', p.addons, 5, 'Extra cheese')}</div>
      <label class="check"><input type="checkbox" name="by_weight" ${p.by_weight ? 'checked' : ''}> Sold by weight <span class="muted">(the price is per kg; the till asks for the weight)</span></label>
      <label class="check"><input type="checkbox" name="wholesale_only" ${p.wholesale_only ? 'checked' : ''}> Wholesale only (hidden from the till)</label>
      <label class="field">Wholesale minimum<input name="wholesale_min_qty" type="number" min="1" value="${esc(p.wholesale_min_qty ?? 1)}"></label>
      <label class="field">Then in steps of<input name="wholesale_increment" type="number" min="1" value="${esc(p.wholesale_increment ?? 1)}"></label>
      <label class="check"><input type="checkbox" name="track_stock" ${p.track_stock ? 'checked' : ''}> Track stock</label>
      <label class="field">In stock<input name="stock" type="number" value="${esc(p.stock ?? 0)}"></label>
      <label class="field">Low-stock alert at<input name="low_stock" type="number" value="${esc(p.low_stock ?? 5)}"></label>
      <label class="field">Cost price <span class="muted">(optional, values waste at cost)</span><input name="cost" type="number" min="0" step="0.01" value="${esc(p.cost ?? '')}"></label>
      <label class="field">Shelf life (days) <span class="muted">(blank = don't track expiry, 0 = same day)</span><input name="shelf_life_days" type="number" min="0" max="365" value="${esc(p.shelf_life_days ?? '')}"></label>
      <label class="field">GST rate${gstSelect('gst_rate', p.gst_rate)}</label>
      <label class="field">HSN code<input name="hsn" value="${esc(p.hsn ?? '')}" placeholder="${esc(S.settings.default_hsn || '1905')}" maxlength="8"></label>
      <label class="field">Group <span class="muted">(for reports)</span><input name="item_group" maxlength="60" value="${esc(p.item_group ?? '')}" placeholder="e.g. Bakery"></label>
      <label class="field">Brand<input name="brand" maxlength="60" value="${esc(p.brand ?? '')}"></label>
      <label class="field">Tags <span class="muted">(comma separated)</span><input name="tags" maxlength="200" value="${esc(p.tags ?? '')}" placeholder="e.g. veg, bestseller"></label>
      <label class="field">Staff commission % <span class="muted">(earned by “served by”)</span><input name="commission_pct" type="number" min="0" max="100" step="0.01" value="${esc(p.commission_pct ?? '')}"></label>
      <label class="field">or commission ₹ per item<input name="commission_amt" type="number" min="0" step="0.01" value="${esc(p.commission_amt ?? '')}"></label>
      <label class="field">Days' notice for orders<input name="lead_days" type="number" min="0" max="365" value="${esc(p.lead_days ?? 0)}"></label>
      <div class="field full">Seasons <span class="muted">(none = all year)</span><div class="chips">${S.seasons.map(x => `<label class="check chip"><input type="checkbox" data-season="${x.id}" ${(p.seasons || []).includes(x.id) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('') || '<span class="muted small">Add seasons on the Products page</span>'}</div></div>
      <label class="check"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> Show on POS</label>
      <label class="check"><input type="checkbox" name="online_enabled" ${p.online_enabled !== 0 ? 'checked' : ''}> Sell in the online shop</label>
      <div class="field full">Departments<div class="chips">${S.departments.map(d => `<label class="check chip"><input type="checkbox" data-dep="${d.id}" ${(p.departments || []).includes(d.id) ? 'checked' : ''}> ${esc(d.name)}</label>`).join('') || '<span class="muted small">Add departments on the Products page</span>'}</div></div>
    </div>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="pe-save">Save</button>`,
  });
  const syncOptions = () => {
    const hasVar = $('#pe-hasvar', m.el).checked, hasAdd = $('#pe-hasadd', m.el).checked;
    $('[data-rows="v"]', m.el).hidden = !hasVar; $('[data-rows="a"]', m.el).hidden = !hasAdd;
    $('#pe-price', m.el).style.display = hasVar ? 'none' : '';
    const weight = $('[name="by_weight"]', m.el), track = $('[name="track_stock"]', m.el);
    if (hasVar || hasAdd) weight.checked = false;
    weight.disabled = hasVar || hasAdd;
    if (hasVar) track.checked = false;
    track.disabled = hasVar;
  };
  $('#pe-hasvar', m.el).onchange = syncOptions; $('#pe-hasadd', m.el).onchange = syncOptions;
  syncOptions();
  const readOptions = (kind, on) => (on ? $$(`[data-rows="${kind}"] .opt-row`, m.el).map(r => ({ name: $('[data-n]', r).value.trim(), price: $('[data-p]', r).value })).filter(o => o.name || o.price !== '') : []);
  $('#pe-save', m.el).onclick = async () => {
    try {
      const hasVar = $('#pe-hasvar', m.el).checked, hasAdd = $('#pe-hasadd', m.el).checked;
      const variations = readOptions('v', hasVar), addons = readOptions('a', hasAdd);
      if (!p.id && !$('[name="food_type"]', m.el).value) return toast('Choose the food type', true);
      if (hasVar && !variations.length) return toast('Enter the variations, or untick Has variation', true);
      if (hasAdd && !addons.length) return toast('Enter the add-ons, or untick Has add-ons', true);
      if (!hasVar && $('[name="price"]', m.el).value === '') return toast('Enter the base price', true);
      const body = { ...readForm(m.body), variations, addons, departments: $$('[data-dep]:checked', m.body).map(i => Number(i.dataset.dep)),
        seasons: $$('[data-season]:checked', m.body).map(i => Number(i.dataset.season)) };
      await api(p.id ? `/products/${p.id}` : '/products', { method: p.id ? 'PUT' : 'POST', body });
      m.close(); toast('Saved'); S.products = await api('/products'); after?.();
    } catch (e) { fail(e); }
  };
}

const MODE_LABEL = { fixed: 'Fixed price', sum: 'Sum of the items chosen', sum_plus: 'Sum of items + packaging & labour' };
const deptNames = ids => (ids || []).map(id => S.departments.find(d => d.id === id)?.name).filter(Boolean).join(', ');

// Bundle = choice groups over regular products. Saved via /api/bundles.
function editBundle(p, after) {
  const standard = S.allProducts.filter(x => x.kind === 'standard');
  const cats = [...new Set(standard.map(x => x.category))];
  const groups = (p.bundle?.groups || []).map(g => ({ ...g, items: new Set(g.items.map(i => i.product_id)) }));
  if (!groups.length) groups.push({ name: '', min_qty: 6, max_qty: 6, max_distinct: '', min_each: '', items: new Set() });
  const mode0 = p.bundle?.price_mode || 'sum';
  const m = modal({
    title: p.id ? `Edit bundle · ${p.name}` : 'New bundle', xl: true,
    body: `<div class="form">
        <label class="field">Name *<input id="be-name" value="${esc(p.name)}" placeholder="e.g. Cupcake 6-pack"></label>
        <label class="field">Category<input id="be-cat" list="be-cats" value="${esc(p.category || 'Bundles')}"><datalist id="be-cats">${[...new Set([...cats, 'Bundles'])].map(c => `<option>${esc(c)}</option>`).join('')}</datalist></label>
        <label class="field">Pricing<select id="be-mode">${Object.entries(MODE_LABEL).map(([k, l]) => `<option value="${k}" ${k === mode0 ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field" id="be-price-wrap">Price (${esc(S.settings.currency)})<input id="be-price" type="number" min="0" step="1" value="${esc(p.price || '')}"></label>
        <label class="field" id="be-up-wrap">Packaging & labour (${esc(S.settings.currency)})<input id="be-up" type="number" min="0" step="1" value="${esc(p.bundle?.upcharge || '')}"></label>
        <label class="field">Days' notice<input id="be-lead" type="number" min="0" max="365" value="${esc(p.lead_days || 0)}"></label>
        <label class="check"><input type="checkbox" id="be-active" ${p.active === 0 ? '' : 'checked'}> Show on POS</label>
        <div class="field full">Seasons <span class="muted">(none = all year)</span><div class="chips">${S.seasons.map(x => `<label class="check chip"><input type="checkbox" data-bseason="${x.id}" ${(p.seasons || []).includes(x.id) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('') || '<span class="muted small">No seasons yet</span>'}</div></div>
      </div>
      <div class="spacer"></div>
      <div id="be-groups"></div>
      <button class="btn block add-tier" id="be-addg">+ Add a group of choices</button>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="be-save">Save bundle</button>`,
  });
  const syncMode = () => {
    const mode = $('#be-mode', m.el).value;
    $('#be-price-wrap', m.el).style.display = mode === 'fixed' ? '' : 'none';
    $('#be-up-wrap', m.el).style.display = mode === 'sum_plus' ? '' : 'none';
  };
  // Keep typed values when the group list is redrawn.
  const readGroups = () => $$('.be-group', m.el).forEach((el, i) => {
    const g = groups[i];
    for (const k of ['name', 'min_qty', 'max_qty', 'max_distinct', 'min_each']) g[k] = $(`[data-k="${k}"]`, el).value;
  });
  const paint = () => {
    $('#be-groups', m.el).innerHTML = groups.map((g, gi) => `<div class="card be-group" data-gi="${gi}">
      <div class="row"><h3 class="grow">Group ${gi + 1}</h3>
        <button class="btn sm" data-gm="-1" ${gi === 0 ? 'disabled' : ''}>↑</button><button class="btn sm" data-gm="1" ${gi === groups.length - 1 ? 'disabled' : ''}>↓</button>
        <button class="btn sm danger" data-gdel ${groups.length === 1 ? 'disabled' : ''}>Remove</button></div>
      <div class="form">
        <label class="field full">Group name<input data-k="name" value="${esc(g.name)}" placeholder="e.g. Choose 6 cupcakes"></label>
        <label class="field">Choose at least<input data-k="min_qty" type="number" min="0" value="${esc(g.min_qty)}"></label>
        <label class="field">Choose at most<input data-k="max_qty" type="number" min="1" value="${esc(g.max_qty)}"></label>
        <label class="field">Max different items<input data-k="max_distinct" type="number" min="1" value="${esc(g.max_distinct ?? '')}" placeholder="any"></label>
        <label class="field">At least of each<input data-k="min_each" type="number" min="1" value="${esc(g.min_each ?? '')}" placeholder="1"></label>
      </div>
      <div class="small muted" style="margin-top:8px">Items to choose from (${g.items.size} selected)</div>
      ${cats.map(c => `<div class="be-cat"><span class="small muted">${esc(c)}</span><div class="chips">${standard.filter(x => x.category === c).map(x =>
        `<button class="chip ${g.items.has(x.id) ? 'sel' : ''}" data-item="${x.id}">${esc(x.name)} <span class="muted">${money(x.price)}</span></button>`).join('')}</div></div>`).join('')}
    </div>`).join('');
  };
  m.el.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const gEl = b.closest('.be-group');
    const gi = gEl ? Number(gEl.dataset.gi) : -1;
    if (b.dataset.item) {
      const set = groups[gi].items, id = Number(b.dataset.item);
      set.has(id) ? set.delete(id) : set.add(id);
      b.classList.toggle('sel', set.has(id));
      $('.small.muted', gEl).textContent = `Items to choose from (${set.size} selected)`;
      return;
    }
    if (b.id === 'be-addg') { readGroups(); groups.push({ name: '', min_qty: 1, max_qty: 1, max_distinct: '', min_each: '', items: new Set() }); return paint(); }
    if (b.dataset.gdel !== undefined) { readGroups(); groups.splice(gi, 1); return paint(); }
    if (b.dataset.gm) { readGroups(); const j = gi + Number(b.dataset.gm); [groups[gi], groups[j]] = [groups[j], groups[gi]]; return paint(); }
  });
  $('#be-mode', m.el).addEventListener('change', syncMode);
  $('#be-save', m.el).onclick = async () => {
    readGroups();
    const body = {
      name: $('#be-name', m.el).value, category: $('#be-cat', m.el).value, price_mode: $('#be-mode', m.el).value,
      price: $('#be-price', m.el).value, upcharge: $('#be-up', m.el).value, active: $('#be-active', m.el).checked,
      lead_days: $('#be-lead', m.el).value, seasons: $$('[data-bseason]:checked', m.el).map(i => Number(i.dataset.bseason)),
      groups: groups.map(g => ({ ...g, items: [...g.items] })),
    };
    try {
      await api(p.id ? `/bundles/${p.id}` : '/bundles', { method: p.id ? 'PUT' : 'POST', body });
      m.close(); toast('Bundle saved'); S.products = await api('/products'); after?.();
    } catch (er) { fail(er); }
  };
  syncMode();
  paint();
}

// ---------- View: Reports ----------
// The server returns one model per report; this renders it on screen, for print and as CSV.
const REPORT_GROUPS = [
  ['Sales', [['executive', 'Executive summary', '📊'], ['summary', 'Sales summary', '📈'], ['collection', 'POS collection', '🧾'], ['daywise', 'Day / month / year wise', '📅'],
    ['transactions', 'Transactions', '📋'], ['orders', 'Orders master', '🗂'], ['paywise', 'Payment wise bills', '💳'], ['payments', 'Payments', '💰'],
    ['invoices', 'Invoice series', '🔢'], ['timing', 'Time slot sales', '🕒'], ['counters', 'Billing counter wise', '🖥'], ['returns', 'Sales returns', '↩️'],
    ['expenses', 'Expenses & withdrawals', '🧾']]],
  ['Items', [['items', 'Items sold', '🥐'], ['item_status', 'Items by result', '✅'], ['item_day', 'Items by day', '📆'], ['item_hourly', 'Hourly sales', '⏱'],
    ['item_bills', 'Items with bill numbers', '🔎'], ['biller_items', 'Biller wise items', '🧑‍💼'], ['category', 'Category wise', '🗃'], ['groups', 'Group / brand / tag wise', '🏷'], ['cakes', 'Cakes: flavours & add-ons', '🎂']]],
  ['Tax', [['gst', 'GST summary', '🏛'], ['item_tax', 'Tax by item', '🧮'], ['hsn', 'HSN wise', '🏷'], ['gstr1', 'GSTR-1', '📑'], ['irn', 'GSTIN invoices & e-invoice', '🧾']]],
  ['Customers & dues', [['customers', 'Customer spend', '👥'], ['due_received', 'Due payments received', '💸'], ['advance', 'Advance orders', '📦'],
    ['loyalty', 'Loyalty points', '⭐'], ['discounts', 'Discounts & coupons', '🎟'], ['offers', 'Automatic & buy-get offers', '🎁'], ['concessions', 'Discounts, dues & comp', '🏷'],
    ['localities', 'Locality wise', '📍'], ['feedback', 'Customer feedback', '💬']]],
  ['Control', [['cancelled', 'Cancelled bills', '❌'], ['estimates', 'Estimates not billed', '📝'], ['kot_cancels', 'Items cancelled after KOT', '🚫'], ['reprints', 'Reprinted bills', '🖨'], ['audit', 'Changes after print', '🕵'], ['settlement', 'Bill settlement', '✔️'],
    ['nc_items', 'Non-chargeable items', '🆓'], ['drawers', 'Cash drawer (Z)', '💵']]],
  ['Staff & kitchen', [['staff', 'Staff sales', '🧑‍🍳'], ['waiters', 'Waiter, captain & delivery staff', '🧑‍💼'], ['pax', 'Pax & spend per person', '👪'], ['commission', 'Staff commission', '💹'],
    ['tips', 'Tips', '🙏'], ['kot_time', 'KOT process time', '⏱'], ['kitchen_time', 'Cake kitchen times', '⏲'], ['delivery', 'Delivery sheet', '🚚']]],
  ['Stock', [['wastage', 'Wastage', '🗑'], ['stock', 'Stock movements', '📦'], ['expiry', 'Expiry', '⏳']]],
  ['Inventory', [['inv_stock', 'Current stock (materials)', '🧺'], ['inv_flow', 'Opening – closing', '🔁'], ['inv_asof', 'Stock at a date & time', '🕰'],
    ['inv_consumption', 'Material consumption', '🥣'], ['inv_order_use', 'Bill wise consumption', '🧾'], ['inv_costing', 'Food costing', '🧮'],
    ['inv_purchases', 'Purchases', '🛒'], ['inv_returns', 'Purchase returns', '↩️'], ['inv_po', 'Purchase orders', '📝'], ['inv_no_po', 'No-PO purchases', '🧾'], ['inv_supplier_pay', 'Supplier payments', '💸'],
    ['inv_dues', 'Supplier dues', '📒'], ['ledger', 'Payment ledger', '⚖️'], ['inv_transfers', 'Material transfers', '🚛'], ['inv_variance', 'Stock & transfer variance', '📉'],
    ['inv_manual', 'Manual stock entries', '✍️'], ['inv_wastage', 'Material wastage', '🗑']]],
  ['Online & wallet', [['online_orders', 'Online orders', '🛵'], ['platforms', 'Platform summary & items', '📱'], ['wallet', 'Customer wallet', '👛'], ['gift_cards', 'Gift cards', '🎁'], ['whatsapp', 'WhatsApp messages', '💬']]],
];
const REPORT_KINDS = REPORT_GROUPS.flatMap(([, ks]) => ks);
const REPORT_RIGHT = { Sales: 'sales', Items: 'items', Tax: 'tax', 'Customers & dues': 'customers', Control: 'control', 'Staff & kitchen': 'staff', Stock: 'stock', Inventory: 'inventory', 'Online & wallet': 'online' };
const RANGES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['this_week', 'This week'], ['last_week', 'Last week'], ['this_month', 'This month'],
  ['last_month', 'Last month'], ['last_7', 'Last 7 days'], ['last_30', 'Last 30 days'], ['tomorrow', 'Tomorrow'], ['next_7', 'Next 7 days'], ['custom', 'Custom dates']];
const BASES = { summary: ['entry', 'fulfilment'], transactions: ['entry', 'fulfilment'], items: ['entry', 'fulfilment', 'pickup'], gst: ['fulfilment', 'entry'], staff: ['entry', 'fulfilment'],
  collection: ['entry', 'fulfilment'], orders: ['entry', 'fulfilment', 'pickup'], category: ['entry', 'fulfilment'], item_tax: ['entry', 'fulfilment'], hsn: ['fulfilment', 'entry'],
  advance: ['pickup', 'entry'], daywise: ['entry', 'fulfilment'], item_day: ['entry', 'fulfilment'] };
const BASIS_NAME = { entry: 'Date ordered', fulfilment: 'Date completed', pickup: 'Pickup / delivery date' };
const DEFAULT_PARAMS = { summary: { range: 'today' }, transactions: { range: 'today' }, payments: { range: 'today' }, items: { range: 'this_week' },
  gst: { range: 'last_month', group: 'month' }, staff: { range: 'this_week' }, concessions: { range: 'today' }, delivery: { range: 'tomorrow' }, drawers: { range: 'this_week' },
  daywise: { range: 'this_month' }, item_day: { range: 'this_week' }, invoices: { range: 'this_month' }, advance: { range: 'next_7', basis: 'pickup' },
  hsn: { range: 'last_month' }, item_tax: { range: 'last_month' }, customers: { range: 'this_month' }, loyalty: { range: 'this_month' },
  inv_flow: { range: 'this_month' }, inv_consumption: { range: 'this_week' }, inv_costing: { range: 'this_month' }, inv_purchases: { range: 'this_month' }, inv_returns: { range: 'this_month' },
  inv_supplier_pay: { range: 'this_month' }, inv_po: { range: 'this_month' }, inv_no_po: { range: 'this_month' }, inv_transfers: { range: 'this_month' }, inv_variance: { range: 'this_month' }, inv_wastage: { range: 'this_week' },
  inv_manual: { range: 'this_week' }, expenses: { range: 'this_month' }, platforms: { range: 'this_month' }, commission: { range: 'this_month' }, feedback: { range: 'this_month' },
  localities: { range: 'this_month' }, groups: { range: 'this_week', by: 'group' } };
// Which filters each report understands.
const ORDER_KINDS = ['summary', 'transactions', 'items', 'gst', 'staff', 'concessions', 'executive', 'collection', 'daywise', 'orders', 'paywise', 'invoices', 'item_status',
  'item_day', 'item_hourly', 'item_bills', 'biller_items', 'category', 'item_tax', 'hsn', 'customers', 'advance', 'timing', 'loyalty', 'discounts', 'cakes', 'reprints', 'cancelled',
  'counters', 'returns', 'groups', 'localities', 'offers', 'settlement', 'nc_items', 'pax', 'waiters', 'commission', 'tips', 'online_orders', 'platforms', 'inv_costing'];
const NO_STATUS = ['executive', 'daywise', 'invoices', 'item_status', 'cancelled', 'counters', 'returns', 'inv_costing'];
const PERIOD_KINDS = ['daywise', 'item_day', 'invoices', 'cancelled'];
const CATEGORY_KINDS = ['items', 'item_day', 'item_hourly', 'item_bills', 'item_tax', 'hsn'];
const STATUS_OPTS = [['', 'Sales that count'], ['success', 'Paid in full'], ['due', 'Due bills'], ['comp', 'Complimentary'], ['cancelled', 'Cancelled'], ['return', 'Sales returns'], ['all', 'All, with cancelled']];
const OTYPE_OPTS = [['', 'All order types'], ['dine_in', 'Dine-in'], ['takeaway', 'Take away'], ['pickup', 'Pick-up'], ['delivery', 'Delivery'], ['online', 'Online (Swiggy, Zomato…)']];
const PAY_OPTS = [['', 'All payments'], ...['cash', 'card', 'upi', 'bank', 'cheque', 'other'].map(x => [x, x.toUpperCase()]), ['wallet', 'Wallet'], ['gift', 'Gift card'], ['online', 'Paid online (platform)'], ['part', 'Part payment (split)'], ['due', 'Not fully paid'], ['notpaid', 'Nothing paid']];

const fmtVal = (v, fmt) => {
  if (v == null || v === '') return '';
  if (typeof v === 'string' && !['text', 'date', 'datetime'].includes(fmt) && isNaN(Number(v))) return esc(v);
  switch (fmt) {
    case 'money': return money(v);
    case 'int': return Number(v).toLocaleString('en-IN');
    case 'num': return Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
    case 'pct': return `${Number(v).toFixed(1)}%`;
    case 'hours': return `${Number(v).toFixed(2)} h`;
    case 'date': return /^\d{4}-\d{2}-\d{2}$/.test(v) ? esc(fmtDate(v)) : esc(v);
    case 'datetime': return /^\d{4}-\d{2}-\d{2} /.test(v) ? esc(fmtDateTime(v)) : esc(v);
    default: return esc(v);
  }
};
const isNumCol = c => ['money', 'int', 'num', 'pct', 'hours'].includes(c.fmt);
const cellFmt = (r, c) => (r._fmt && c.fmt !== 'text' ? r._fmt : c.fmt);
// A table's printed rows: its rows (sub-totals marked), the totals row, then minimum / maximum / average.
const tableLines = t => [...t.rows.map(r => ({ r, cls: r._sub ? 'sub-row' : '' })), ...(t.totals ? [{ r: t.totals, cls: 'totals-row' }] : []),
  ...(t.stats ? ['min', 'max', 'avg'].map(k => ({ r: t.stats[k], cls: 'stats-row' })) : [])];
const jsonParam = v => { try { return JSON.parse(v || '{}'); } catch { return {}; } };

function reportBodyHtml(m, { print = false, plain = false } = {}) {
  const maxPt = Math.max(1, ...(m.chart?.points || []).map(p => p.value));
  const sub = jsonParam(m.params?.sub), hide = jsonParam(m.params?.hide);
  const tools = (t, i) => (print || plain || t.kv || !t.all_columns || !t.rows.length ? '' : `<div class="rep-tools">
    <details class="multi" ${repState.openCols === t.title ? 'open' : ''}><summary>Columns${(hide[t.title] || []).length ? ` · ${hide[t.title].length} hidden` : ''}</summary><div class="multi-list">
      ${t.all_columns.slice(1).map(c => `<label class="check"><input type="checkbox" data-col="${esc(c.key)}" data-t="${i}" ${(hide[t.title] || []).includes(c.key) ? '' : 'checked'}> ${esc(c.label)}</label>`).join('')}</div></details>
    <label class="small">Sub-totals by <select data-sub="${i}"><option value="">—</option>${t.all_columns.filter(c => !isNumCol(c)).map(c => `<option value="${esc(c.key)}" ${sub[t.title] === c.key ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select></label></div>`);
  return `
    ${m.kpis?.length ? `<div class="grid g4 rep-kpis">${m.kpis.map(k => `<div class="${print ? 'kpi-print' : 'card kpi'}"><div class="v">${fmtVal(k.value, k.fmt)}</div><div class="l">${esc(k.label)}</div></div>`).join('')}</div>` : ''}
    ${!print && m.chart?.points.length > 1 ? `<div class="card"><h3>${esc(m.chart.title)}</h3><div class="bars">${m.chart.points.map(p => `<div class="bar" style="height:${(p.value / maxPt) * 100}%" data-tip="${esc(/^\d{4}-\d{2}-\d{2}$/.test(p.label) ? fmtDate(p.label) : p.label)}: ${esc(money(p.value))}"></div>`).join('')}</div></div>` : ''}
    ${m.tables.map((t, i) => `<div class="${print ? '' : 'card table-wrap'} rep-table${t.driver ? ' driver' : ''}"><div class="rep-thead"><h3>${esc(t.title)}${t.rows.length > 12 ? ` <span class="muted small">(${t.rows.filter(r => !r._sub).length})</span>` : ''}</h3>${tools(t, i)}</div>
      ${t.rows.length ? `<table class="${print ? 'doc-items' : ''}"><thead><tr>${t.columns.map(c => `<th class="${isNumCol(c) ? 'num' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>
        ${tableLines(t).map(({ r, cls }) => `<tr ${!cls && (r.order_id || (t.title === 'Orders' && r.id)) ? `data-oid="${r.order_id || r.id}" class="click"` : !cls && r.opened ? `data-zid="${r.id}" class="click"` : `class="${cls}"`}>${t.columns.map(c => `<td class="${isNumCol(c) ? 'num' : ''}">${fmtVal(r[c.key], cellFmt(r, c))}</td>`).join('')}</tr>`).join('')}
      </tbody></table>` : '<div class="empty">Nothing in this period.</div>'}</div>`).join(print ? '' : '<div class="spacer"></div>')}
    ${m.notes?.length ? `<p class="small muted">${m.notes.map(esc).join('<br>')}</p>` : ''}`;
}
const reportPrintHtml = m => `<div class="doc page ${m.kind === 'delivery' || m.tables.some(t => t.columns.length > 9) ? 'landscape' : ''}">
  <div class="doc-head"><div><strong>${esc(m.bakery)}</strong><div class="doc-title">${esc(m.title).toUpperCase()}</div></div>
    <div class="doc-meta"><div>${esc(m.period.label)}</div><div class="small">${esc(m.basis_label || '')}</div><div class="small">Printed ${esc(fmtDateTime(m.generated_at))}</div></div></div>
  ${reportBodyHtml(m, { print: true })}</div>`;
const reportFile = m => `${m.title.replace(/[^\w-]+/g, '_')}_${m.period.from}_${m.period.to}`;
const saveBlob = (blob, name) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
function reportCsv(m) {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const out = [[m.title, m.period.label, m.basis_label || ''].map(q).join(',')];
  if (m.kpis?.length) out.push('', ...m.kpis.map(k => [q(k.label), q(k.value)].join(',')));
  for (const t of m.tables) {
    out.push('', q(t.title), t.columns.map(c => q(c.label)).join(','));
    for (const { r } of tableLines(t)) out.push(t.columns.map(c => q(r[c.key])).join(','));
  }
  saveBlob(new Blob(['﻿' + out.join('\r\n')], { type: 'text/csv' }), `${reportFile(m)}.csv`);
}
// Excel comes from the server (one sheet per table); the API needs the app header, so fetch it rather than link to it.
async function reportExcel(m, url) {
  const res = await fetch(url, { headers: { 'x-cg-app': APP } });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Excel download failed');
  saveBlob(await res.blob(), `${reportFile(m)}.xlsx`);
}

let repState = { kind: 'summary', params: { ...DEFAULT_PARAMS.summary }, saved: null, inbox: null, openCols: null, find: '' };
// Start on the first report this person may open.
const firstReport = () => REPORT_GROUPS.find(([g]) => has(`rep.${REPORT_RIGHT[g]}`))?.[1][0][0] || 'summary';
views.reports = async main => {
  const groupShown = g => has(`rep.${REPORT_RIGHT[g]}`) && (g !== 'Inventory' || moduleShown(['stores', 'production']));   // R126
  const allowed = REPORT_GROUPS.filter(([g]) => groupShown(g)).flatMap(([, ks]) => ks.map(k => k[0]));
  if (!repState.inbox && !repState.saved && !allowed.includes(repState.kind) && allowed.length) repState = { ...repState, kind: firstReport(), params: { ...(DEFAULT_PARAMS[firstReport()] || { range: 'today' }) } };
  const [savedList, cats] = await Promise.all([api('/saved-reports'), Promise.resolve([...new Set(S.products.map(p => p.category))].sort())]);
  if (['inv_stock', 'inv_flow'].includes(repState.kind) && !S.matCats) S.matCats = await api('/inv/materials').then(r => [...new Set((r.materials || r).map(m => m.category).filter(Boolean))].sort()).catch(() => []);
  const { kind, params } = repState;
  const query = () => new URLSearchParams({ kind, ...params });
  let model = null, err = null;
  try {
    if (repState.inbox) model = (await api(`/report-runs/${repState.inbox}`)).model;
    else model = await api(`/report?${query()}`);
  } catch (e) { err = e.message; }
  const sel = (id, opts, val, label) => `<label class="field">${label}<select id="${id}">${opts.map(([v, l]) => `<option value="${v}" ${String(val ?? '') === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  const typeOpts = kind === 'delivery' ? [['', 'Retail & wholesale'], ['order', 'Retail orders'], ['wholesale', 'Wholesale']] : [['', 'All sales'], ['sale', 'Walk-in'], ['order', 'Orders'], ['wholesale', 'Wholesale']];
  const isOrder = ORDER_KINDS.includes(kind), timed = isOrder || ['payments', 'due_received'].includes(kind);
  const outs = S.outlets.filter(o => o.active), picked = String(params.outlet || '').split(',').filter(Boolean);
  const outletPick = S.multi && !['delivery', 'gstr1'].includes(kind) ? `<div class="field">Outlets<details class="multi" ${repState.openOutlets ? 'open' : ''}><summary>${picked.length ? esc(outs.filter(o => picked.includes(String(o.id))).map(o => o.name).join(', ')) : 'All outlets'}</summary>
    <div class="multi-list">${outs.map(o => `<label class="check"><input type="checkbox" data-outlet="${o.id}" ${picked.includes(String(o.id)) ? 'checked' : ''}> ${esc(o.name)}</label>`).join('')}</div></details></div>` : '';
  main.innerHTML = `
    <div class="toolbar"><h1>Reports</h1><span class="grow"></span><button class="btn" id="rp-inbox">📥 Report inbox</button></div>
    <div class="rep-layout">
      <aside class="rep-side">
        <input id="rp-find" class="rep-find" placeholder="Find a report…" value="${esc(repState.find)}" autocomplete="off">
        ${REPORT_GROUPS.filter(([g]) => groupShown(g)).map(([g, ks]) => `<h3 class="rep-sub" data-group>${esc(g)}</h3>${ks.map(([k, l, ic]) => `<button class="rep-pick ${!repState.inbox && !repState.saved && k === kind ? 'active' : ''}" data-kind="${k}" data-name="${esc(l.toLowerCase())}">${ic} ${l}</button>`).join('')}`).join('')}
        <h3 class="rep-sub">Saved</h3>
        ${savedList.map(sv => `<button class="rep-pick ${repState.saved === sv.id ? 'active' : ''}" data-saved="${sv.id}">⭐ ${esc(sv.name)}${sv.schedule ? `<span class="small muted"> · ${esc(scheduleText(sv.schedule))}</span>` : ''}</button>`).join('') || '<p class="small muted">Save a report to rerun it in one tap — or to have it sent on a schedule.</p>'}
      </aside>
      <section class="rep-main">
        ${repState.inbox ? `<div class="card notice">📥 Saved run from ${esc(fmtDateTime(model?.generated_at || ''))} <button class="btn sm" data-kind="${kind}">Back to live reports</button></div><div class="spacer"></div>` : `
        <div class="card rep-controls"><div class="form">
          ${sel('rp-range', RANGES, params.range || 'custom', 'Period')}
          ${params.range === 'custom' || !params.range ? `<label class="field">From<input type="date" id="rp-from" value="${esc(params.from || todayStr())}"></label><label class="field">To<input type="date" id="rp-to" value="${esc(params.to || params.from || todayStr())}"></label>` : ''}
          ${BASES[kind] ? sel('rp-basis', BASES[kind].map(b => [b, BASIS_NAME[b]]), params.basis || BASES[kind][0], 'Dates are') : ''}
          ${kind === 'due_received' ? sel('rp-by', [['', 'Date the money came in'], ['invoice', 'Bill date']], params.by || '', 'Dates are') : ''}
          ${PERIOD_KINDS.includes(kind) ? sel('rp-period', [['', kind === 'invoices' ? 'Whole period' : 'Day wise'], ...(kind === 'invoices' ? [['day', 'Day wise']] : []), ['month', 'Month wise'], ['year', 'Year wise']], params.period || '', 'Group by') : ''}
          ${isOrder && !NO_STATUS.includes(kind) ? sel('rp-status', STATUS_OPTS, params.status || '', 'Bill status') : ''}
          ${isOrder ? sel('rp-otype', OTYPE_OPTS, params.otype || '', 'Order type') : ''}
          ${isOrder ? sel('rp-pay', PAY_OPTS, params.pay || '', 'Payment') : ''}
          ${['summary', 'transactions', 'items', 'staff', 'gst', 'delivery'].includes(kind) ? sel('rp-type', typeOpts, params.type || '', 'Sales') : ''}
          ${kind === 'transactions' ? sel('rp-group', [['', 'Every order'], ['day', 'Totals per day']], params.group || '', 'Show') : ''}
          ${kind === 'gst' ? sel('rp-group', [['day', 'Per day'], ['month', 'Per month']], params.group || 'day', 'Group') : ''}
          ${kind === 'payments' ? sel('rp-method', [['', 'All methods'], ...['cash', 'card', 'upi', 'bank', 'cheque', 'other'].map(x => [x, x.toUpperCase()])], params.method || '', 'Method') : ''}
          ${CATEGORY_KINDS.includes(kind) ? sel('rp-category', [['', 'All categories'], ...cats.map(c => [c, c])], params.category || '', 'Category') : ''}
          ${kind === 'items' ? sel('rp-department', [['', 'All departments'], ...S.departments.map(dp => [dp.id, dp.name])], params.department || '', 'Department') : ''}
          ${kind === 'groups' ? sel('rp-by', [['group', 'Group'], ['brand', 'Brand'], ['tag', 'Tag']], params.by || 'group', 'Show by') : ''}
          ${kind === 'audit' ? sel('rp-action', [['', 'Every change'], ['reprint', 'Reprints'], ['cancel', 'Cancelled after print / KOT'], ['payment_method', 'Payment method changed'], ['payment_added', 'Payment added after print'], ['item_void', 'Item taken off after KOT'], ['table_void', 'Table cancelled'], ['waive', 'Waived off'], ['return', 'Sales returns']], params.action || '', 'Change') : ''}
          ${['inv_stock', 'inv_flow'].includes(kind) ? sel('rp-category', [['', 'All categories'], ...(S.matCats || []).map(c => [c, c])], params.category || '', 'Category') : ''}
          ${kind === 'inv_stock' ? `<label class="check"><input type="checkbox" id="rp-low" ${params.low === '1' ? 'checked' : ''}> Only low / out of stock</label>` : ''}
          ${kind === 'inv_asof' ? `<label class="field">At time<input type="time" id="rp-time_to" value="${esc(params.time_to || '')}"></label>` : ''}
          ${kind === 'hsn' ? `<label class="field">HSN starts with<input id="rp-hsn" inputmode="numeric" value="${esc(params.hsn || '')}"></label>` : ''}
          ${kind === 'due_received' ? `<label class="field">Customer mobile<input id="rp-phone" inputmode="tel" value="${esc(params.phone || '')}"></label>` : ''}
          ${timed ? `<label class="field">From time<input type="time" id="rp-time_from" value="${esc(params.time_from || '')}"></label><label class="field">To time<input type="time" id="rp-time_to" value="${esc(params.time_to || '')}"></label>` : ''}
          ${outletPick}
          ${kind === 'items' ? `<label class="check"><input type="checkbox" id="rp-expand" ${params.expand === '1' ? 'checked' : ''}> Count what's inside bundles</label>` : ''}
          <label class="check"><input type="checkbox" id="rp-stats" ${params.stats === '1' ? 'checked' : ''}> Show minimum, maximum and average</label>
        </div>
        <div class="row" style="margin-top:10px">
          ${Object.keys(params).some(k => !['range', 'from', 'to', 'basis'].includes(k) && params[k] !== (DEFAULT_PARAMS[kind] || {})[k]) ? '<button class="btn sm" id="rp-reset">Clear filters</button>' : ''}
          ${repState.saved ? `<span class="small muted grow">⭐ ${esc(savedList.find(x => x.id === repState.saved)?.name || '')}</span><button class="btn sm" id="rp-editsaved">Schedule / rename</button><button class="btn sm danger" id="rp-delsaved">Delete</button>` : '<span class="grow"></span><button class="btn sm" id="rp-save">⭐ Save…</button>'}
        </div></div><div class="spacer"></div>`}
        ${err ? `<div class="empty card">⚠️ ${esc(err)}</div>` : model ? `
          <div class="toolbar"><h2 class="grow" style="margin:0">${esc(model.title)} <span class="muted small">· ${esc(model.period.label)} · ${esc(model.basis_label || '')}</span></h2>
            <button class="btn" id="rp-print">🖨 Print</button><button class="btn" id="rp-pdf">⬇ Export PDF</button><button class="btn" id="rp-xlsx">⬇ Excel</button><button class="btn" id="rp-csv">⬇ Export CSV</button></div>
          ${reportBodyHtml(model)}` : ''}
      </section>
    </div>`;

  const go = () => views.reports(main);
  const setParam = (k, v) => { repState.params = { ...repState.params, [k]: v }; if (!v) delete repState.params[k]; go(); };
  const setTableParam = (k, title, v) => {
    const all = jsonParam(repState.params[k]);
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) delete all[title]; else all[title] = v;
    setParam(k, Object.keys(all).length ? JSON.stringify(all) : '');
  };
  main.onclick = async e => {
    const b = e.target.closest('[data-kind],[data-saved],[data-oid],[data-zid]');
    if (b?.dataset.kind) { repState = { ...repState, kind: b.dataset.kind, params: { ...(DEFAULT_PARAMS[b.dataset.kind] || { range: 'today' }) }, saved: null, inbox: null, openCols: null }; return go(); }
    if (b?.dataset.saved) {
      const sv = savedList.find(x => x.id === Number(b.dataset.saved));
      repState = { ...repState, kind: sv.kind, params: { ...sv.params }, saved: sv.id, inbox: null, openCols: null };
      return go();
    }
    if (b?.dataset.oid) return openOrder(Number(b.dataset.oid));
    if (b?.dataset.zid) return showZ(Number(b.dataset.zid));
  };
  main.onchange = e => {
    const x = e.target;
    if (x.dataset.outlet) {
      repState.openOutlets = true;
      return setParam('outlet', [...main.querySelectorAll('[data-outlet]:checked')].map(c => c.dataset.outlet).join(','));
    }
    if (x.dataset.col) {
      const t = model.tables[Number(x.dataset.t)];
      repState.openCols = t.title;
      return setTableParam('hide', t.title, [...main.querySelectorAll(`[data-col][data-t="${x.dataset.t}"]`)].filter(c => !c.checked).map(c => c.dataset.col));
    }
    if (x.dataset.sub) return setTableParam('sub', model.tables[Number(x.dataset.sub)].title, x.value);
  };
  const filterSide = q => {
    repState.find = q;
    const s = q.trim().toLowerCase();
    main.querySelectorAll('.rep-pick[data-kind]').forEach(el => { el.style.display = !s || el.dataset.name.includes(s) ? '' : 'none'; });
    main.querySelectorAll('.rep-sub[data-group]').forEach(h => { let n = h.nextElementSibling, any = false; while (n && n.matches('.rep-pick')) { if (n.style.display !== 'none') any = true; n = n.nextElementSibling; } h.style.display = any ? '' : 'none'; });
  };
  filterSide(repState.find);
  const on = (id, ev, fn) => $(id)?.addEventListener(ev, fn);
  on('#rp-find', 'input', e => filterSide(e.target.value));
  on('#rp-range', 'change', e => { const p2 = { ...repState.params, range: e.target.value }; if (e.target.value !== 'custom') { delete p2.from; delete p2.to; } else { p2.from = model?.period.from || todayStr(); p2.to = model?.period.to || todayStr(); } repState.params = p2; go(); });
  for (const k of ['from', 'to', 'basis', 'type', 'group', 'method', 'category', 'department', 'status', 'otype', 'pay', 'period', 'by', 'action', 'time_from', 'time_to', 'hsn', 'phone']) on(`#rp-${k}`, 'change', e => setParam(k, e.target.value));
  on('#rp-expand', 'change', e => setParam('expand', e.target.checked ? '1' : ''));
  on('#rp-low', 'change', e => setParam('low', e.target.checked ? '1' : ''));
  on('#rp-stats', 'change', e => setParam('stats', e.target.checked ? '1' : ''));
  on('#rp-reset', 'click', () => { repState.params = { ...(DEFAULT_PARAMS[kind] || { range: 'today' }), range: params.range, from: params.from, to: params.to, basis: params.basis }; for (const k of Object.keys(repState.params)) if (repState.params[k] == null) delete repState.params[k]; go(); });
  on('#rp-print', 'click', () => printHtml(reportPrintHtml(model)));
  on('#rp-pdf', 'click', () => { toast(PDF_HINT); namePdf(model.title); printHtml(reportPrintHtml(model)); });
  on('#rp-csv', 'click', () => reportCsv(model));
  on('#rp-xlsx', 'click', async () => {
    try { await reportExcel(model, repState.inbox ? `/api/report-runs/${repState.inbox}/xlsx` : `/api/report.xlsx?${query()}`); } catch (er) { fail(er); }
  });
  on('#rp-save', 'click', () => saveReportModal(null, kind, repState.params, go));
  on('#rp-editsaved', 'click', () => saveReportModal(savedList.find(x => x.id === repState.saved), kind, repState.params, go));
  on('#rp-delsaved', 'click', async () => {
    if (!(await confirmBox('Delete this saved report and its schedule?', 'Delete', true))) return;
    try { await api(`/saved-reports/${repState.saved}`, { method: 'DELETE' }); repState.saved = null; go(); } catch (er) { fail(er); }
  });
  on('#rp-inbox', 'click', () => reportInbox(id => { repState.inbox = id; go(); }));
  document.querySelectorAll('details.multi').forEach(d => d.addEventListener('toggle', () => {
    if (!d.open) { if (d.querySelector('[data-outlet]')) repState.openOutlets = false; else repState.openCols = null; }
  }));
};

const scheduleText = s => !s ? '' : s.freq === 'daily' ? `daily ${s.time}` : s.freq === 'weekly' ? `${WEEKDAYS[s.weekday]} ${s.time}` : `monthly on ${s.monthday} at ${s.time}`;

function saveReportModal(existing, kind, params, after) {
  const sc = existing?.schedule || {};
  const m = modal({
    title: existing ? `Saved report · ${existing.name}` : 'Save report',
    body: `<div class="form">
      <label class="field full">Name<input id="sv-name" value="${esc(existing?.name || REPORT_KINDS.find(k => k[0] === kind)[1])}"></label>
      <label class="field">Send<select id="sv-freq"><option value="">Don't schedule</option>${[['daily', 'Every day'], ['weekly', 'Every week'], ['monthly', 'Every month']].map(([v, l]) => `<option value="${v}" ${sc.freq === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field" id="sv-wd-w">On<select id="sv-wd">${WEEKDAYS.map((w, i) => `<option value="${i}" ${Number(sc.weekday ?? 1) === i ? 'selected' : ''}>${w}</option>`).join('')}</select></label>
      <label class="field" id="sv-md-w">Day of month<input id="sv-md" type="number" min="1" max="31" value="${esc(sc.monthday || 1)}"></label>
      <label class="field">At<input id="sv-time" type="time" value="${esc(sc.time || '07:00')}"></label>
      <label class="field full">Email to (optional)<input id="sv-email" placeholder="accounts@yourbakery.in, owner@…" value="${esc(existing?.email_to || '')}"></label></div>
      <p class="small muted">Scheduled runs land in the 📥 Report inbox. Email needs a mail server in Settings → Reports email.
      The period stays relative — “last month” is always the month before the run.</p>
      ${existing?.next_run ? `<p class="small">Next run: <strong>${esc(fmtDateTime(existing.next_run))}</strong></p>` : ''}`,
    foot: `${existing ? '<button class="btn" id="sv-now">Run & send now</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="sv-go">Save</button>`,
  });
  const sync = () => {
    const f = $('#sv-freq', m.el).value;
    $('#sv-wd-w', m.el).style.display = f === 'weekly' ? '' : 'none';
    $('#sv-md-w', m.el).style.display = f === 'monthly' ? '' : 'none';
  };
  $('#sv-freq', m.el).onchange = sync; sync();
  $('#sv-go', m.el).onclick = async () => {
    const freq = $('#sv-freq', m.el).value;
    const body = { name: $('#sv-name', m.el).value, kind, params, email_to: $('#sv-email', m.el).value,
      schedule: freq ? { freq, time: $('#sv-time', m.el).value, weekday: $('#sv-wd', m.el).value, monthday: $('#sv-md', m.el).value } : null };
    try {
      const sv = await api(existing ? `/saved-reports/${existing.id}` : '/saved-reports', { method: existing ? 'PUT' : 'POST', body });
      repState.saved = sv.id; m.close();
      toast(sv.next_run ? `Saved · next run ${fmtDateTime(sv.next_run)}` : 'Saved'); after();
    } catch (e) { fail(e); }
  };
  $('#sv-now', m.el)?.addEventListener('click', async () => {
    try {
      const r = await api(`/saved-reports/${existing.id}/send-now`, { method: 'POST' });
      toast(r.email_error ? `In the inbox · email failed: ${r.email_error}` : r.emailed_to ? `Sent to ${r.emailed_to}` : 'Added to the report inbox', !!r.email_error);
    } catch (e) { fail(e); }
  });
}

async function reportInbox(open) {
  const runs = await api('/report-runs');
  const m = modal({
    title: 'Report inbox', wide: true,
    body: runs.length ? `<table><thead><tr><th>Report</th><th>Ran</th><th>Email</th></tr></thead><tbody>${runs.map(r => `<tr class="click" data-run="${r.id}">
      <td><strong>${esc(r.name)}</strong></td><td>${esc(fmtDateTime(r.ran_at))}</td>
      <td class="small">${r.email_error ? `<span class="bad-text">${esc(r.email_error)}</span>` : esc(r.emailed_to || '—')}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">Nothing yet. Schedule a saved report and its runs collect here.</div>',
  });
  m.el.addEventListener('click', e => { const r = e.target.closest('[data-run]'); if (r) { m.close(); open(Number(r.dataset.run)); } });
}

// ---------- Cash drawer ----------
const DENOMS = [2000, 500, 200, 100, 50, 20, 10];
let drawerState = null;

async function paintDrawerBar(el) {
  if (!el) return;
  try { drawerState = (await api('/drawer')).open; } catch { el.innerHTML = ''; return; }
  const d = drawerState;
  el.innerHTML = d
    ? `<span>💵 Drawer open since <strong>${timeOf(d.opened_at)}</strong> by ${esc(d.opened_by || '')}${d.cash.expected != null ? ` · cash in drawer should be <strong>${money(d.cash.expected)}</strong>` : ''}</span>
       <span class="grow"></span><button class="btn sm" data-dr="in">Paid in</button><button class="btn sm" data-dr="out">Paid out</button>
       <button class="btn sm" data-dr="x">X report</button><button class="btn sm primary" data-dr="close">Count & close</button>`
    : S.day?.mode === 'late' ? `<span>💵 The drawer was counted at End of Day. Keep late-sale cash with the takings; it is confirmed at Start of Day.</span>`
    : S.day?.mode !== 'open' ? (S.day?.can_start && has('day.start') ? `<span>💵 The drawer opens with the float at Start of Day.</span> <a class="btn sm primary" href="#/sod">☀️ Start of Day</a>`
      : `<span>☀️ The day hasn't started yet. The <strong>cashier</strong> (or a manager) signs in and presses <strong>Start of Day</strong>; billing opens after that.</span>`)
    : `<span>💵 The cash drawer is closed — cash taken now isn't tied to a drawer count.</span><span class="grow"></span><button class="btn sm primary" data-dr="open">Open drawer</button>`;
  el.onclick = async e => {
    const b = e.target.closest('[data-dr]'); if (!b) return;
    const act = b.dataset.dr;
    if (act === 'open') return drawerOpenModal(() => paintDrawerBar(el));
    if (act === 'in' || act === 'out') return drawerMoveModal(act === 'in' ? 'paid_in' : 'paid_out', () => paintDrawerBar(el));
    if (act === 'x') return showZ(null, drawerState);
    if (act === 'close') return drawerCloseModal(drawerState, () => paintDrawerBar(el));
  };
}

async function drawerOpenModal(after) {
  const m = modal({
    title: 'Open the cash drawer',
    body: `<label class="field">Opening float (cash already in the drawer)<input id="do-float" type="number" min="0" step="1" value="2000"></label>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="do-go">Open drawer</button>`,
  });
  $('#do-go', m.el).onclick = async () => {
    try { await api('/drawer/open', { method: 'POST', body: { float: Number($('#do-float', m.el).value) } }); m.close(); toast('Drawer open'); after(); } catch (e) { fail(e); }
  };
}

function drawerMoveModal(kind, after) {
  const m = modal({
    title: kind === 'paid_in' ? 'Cash paid into the drawer' : 'Cash paid out of the drawer',
    body: `<div class="form"><label class="field">Amount<input id="dm-amt" type="number" min="0" step="1"></label>
      <label class="field full">Reason<input id="dm-why" placeholder="${kind === 'paid_in' ? 'e.g. Extra change from bank' : 'e.g. Milk from the shop next door'}"></label></div>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="dm-go">Record</button>`,
  });
  $('#dm-go', m.el).onclick = async () => {
    try { await api('/drawer/move', { method: 'POST', body: { kind, amount: Number($('#dm-amt', m.el).value), reason: $('#dm-why', m.el).value } }); m.close(); toast('Recorded'); after(); } catch (e) { fail(e); }
  };
}

function drawerCloseModal(d, after) {
  const m = modal({
    title: 'Count the drawer and close',
    body: `<p class="small muted">Count what's physically in the drawer, including the float.</p>
      <table class="count-table"><tbody>${DENOMS.map(n => `<tr><td>₹${n}</td><td>×</td><td><input type="number" min="0" step="1" data-denom="${n}" placeholder="0"></td><td class="num" data-sub="${n}"></td></tr>`).join('')}
        <tr><td colspan="2">Coins (total)</td><td><input type="number" min="0" step="1" id="dc-coins" placeholder="0"></td><td></td></tr></tbody></table>
      <div class="count-sum"><div>Counted <strong id="dc-counted">${money(0)}</strong></div>${d.cash.expected != null ? `<div>Expected <strong>${money(d.cash.expected)}</strong></div>` : ''}<div id="dc-diff"></div></div>
      <label class="field">Notes<input id="dc-notes" placeholder="Anything to explain a difference"></label>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="dc-go">Close drawer & print Z</button>`,
  });
  const counts = () => Object.fromEntries($$('[data-denom]', m.el).map(i => [i.dataset.denom, Math.max(0, Math.floor(Number(i.value) || 0))]));
  const total = () => Object.entries(counts()).reduce((s, [k, v]) => s + Number(k) * v, 0) + Math.max(0, Number($('#dc-coins', m.el).value) || 0);
  const paint = () => {
    for (const [k, v] of Object.entries(counts())) $(`[data-sub="${k}"]`, m.el).textContent = v ? money(Number(k) * v) : '';
    const t = total(), diff = round2(t - d.cash.expected);
    $('#dc-counted', m.el).textContent = money(t);
    if (d.cash.expected == null) return;
    $('#dc-diff', m.el).innerHTML = Math.abs(diff) < 0.01 ? '<span class="paid-text">✓ Balanced</span>' : `<span class="${diff < 0 ? 'bad-text' : 'warn-text'}">${diff < 0 ? 'Short' : 'Over'} ${money(Math.abs(diff))}</span>`;
  };
  m.el.addEventListener('input', paint); paint();
  $('#dc-go', m.el).onclick = async () => {
    try {
      const z = await api('/drawer/close', { method: 'POST', body: { counts: counts(), coins: Number($('#dc-coins', m.el).value) || 0, notes: $('#dc-notes', m.el).value } });
      m.close(); after(); showZ(null, z, true);
    } catch (e) { fail(e); }
  };
}

// Z report (closed drawer) or X report (open drawer, mid-shift read).
const signedMoney = n => `${n > 0 ? '+' : ''}${money(n)}`;
async function showZ(id, z, autoPrint = false) {
  if (!z) { try { z = await api(`/drawer/sessions/${id}`); } catch (e) { return fail(e); } }
  const closed = !!z.closed_at;
  const html = `<div class="receipt page">
    <h3>${esc(S.settings.bakery_name)}</h3><div class="c"><strong>${closed ? 'Z REPORT' : 'X REPORT (drawer still open)'}</strong> · drawer #${z.id}</div><hr>
    <div>Opened ${esc(fmtDateTime(z.opened_at))} · ${esc(z.opened_by || '')}</div>
    ${closed ? `<div>Closed ${esc(fmtDateTime(z.closed_at))} · ${esc(z.closed_by || '')}</div>` : `<div>Read at ${esc(new Date().toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}</div>`}<hr>
    <table><tr><td>Walk-in bills (${z.sales.walkin.n})</td><td class="right">${money(z.sales.walkin.total)}</td></tr>
      ${z.sales.orders.n ? `<tr><td>Orders completed (${z.sales.orders.n})</td><td class="right">${money(z.sales.orders.total)}</td></tr>` : ''}
      ${z.sales.returns.n ? `<tr><td>Returns (${z.sales.returns.n})</td><td class="right">${money(z.sales.returns.total)}</td></tr>` : ''}
      <tr><td><strong>TOTAL SALES</strong></td><td class="right"><strong>${money(z.sales.total)}</strong></td></tr>
      <tr><td>&nbsp;GST included</td><td class="right">${money(z.sales.tax)}</td></tr>
      ${z.sales.day_total != null ? `<tr><td>Whole day, all drawers</td><td class="right">${money(z.sales.day_total)}</td></tr>` : ''}</table><hr>
    <table>${z.by_method.map(b => `<tr><td>${esc(b.method)} (${b.count})</td><td class="right">${money(b.net)}</td></tr>${b.refunded ? `<tr><td>&nbsp;incl. refunds</td><td class="right">−${money(b.refunded)}</td></tr>` : ''}`).join('') || '<tr><td>No payments</td><td></td></tr>'}
      <tr><td><strong>Total taken</strong></td><td class="right"><strong>${money(z.by_method.reduce((s, b) => s + b.net, 0))}</strong></td></tr>
      ${z.advances ? `<tr><td>&nbsp;of which cake-order advances</td><td class="right">${money(z.advances.received)}</td></tr><tr><td>&nbsp;Advances used in completed orders</td><td class="right">${money(z.advances.adjusted)}</td></tr>` : ''}</table>
    ${z.advances ? '<div class="muted">Advances are not sales: an order counts as a sale when it is completed and billed.</div>' : ''}<hr>
    <table><tr><td><strong>${z.sales.difference ? 'DIFFERENCE, taken less sales' : 'No difference, taken equals sales'}</strong></td><td class="right"><strong>${z.sales.difference ? signedMoney(z.sales.difference) : ''}</strong></td></tr>
      ${z.sales.why.map(x => `<tr><td>&nbsp;${esc(x.label)}</td><td class="right">${signedMoney(x.amount)}</td></tr>`).join('')}</table><hr>
    <table><tr><td>Opening float</td><td class="right">${money(z.cash.float)}</td></tr><tr><td>+ Cash sales</td><td class="right">${money(z.cash.sales)}</td></tr>${z.cash.advances ? `<tr><td>+ Cash advances</td><td class="right">${money(z.cash.advances)}</td></tr>` : ''}
      <tr><td>− Cash refunds</td><td class="right">${money(z.cash.refunds)}</td></tr><tr><td>+ Paid in</td><td class="right">${money(z.cash.paid_in)}</td></tr>
      <tr><td>− Paid out</td><td class="right">${money(z.cash.paid_out)}</td></tr><tr><td><strong>Expected cash</strong></td><td class="right"><strong>${money(z.cash.expected)}</strong></td></tr>
      ${closed ? `<tr><td><strong>Counted</strong></td><td class="right"><strong>${money(z.counted)}</strong></td></tr>
        <tr><td><strong>${z.difference < 0 ? 'SHORT' : z.difference > 0 ? 'OVER' : 'Balanced'}</strong></td><td class="right"><strong>${z.difference ? money(Math.abs(z.difference)) : ''}</strong></td></tr>` : ''}</table>
    ${z.movements.length ? `<hr>${z.movements.map(mv => `<div>${mv.kind === 'paid_in' ? 'IN ' : 'OUT'} ${money(mv.amount)} · ${esc(mv.reason)} (${esc(mv.created_by || '')})</div>`).join('')}` : ''}
    ${z.counts ? `<hr>${DENOMS.filter(n => z.counts[n]).map(n => `<div>₹${n} × ${z.counts[n]} = ${money(n * z.counts[n])}</div>`).join('')}${z.counts.coins ? `<div>Coins ${money(z.counts.coins)}</div>` : ''}` : ''}
    ${z.notes ? `<hr><div>Note: ${esc(z.notes)}</div>` : ''}
    <hr><div class="c">Signed: ____________________</div></div>`;
  const m = modal({ title: closed ? `Z report · drawer #${z.id}` : 'X report (mid-shift)', body: `<div class="z-preview">${html}</div>`,
    foot: `<button class="btn" data-close>Close</button><button class="btn primary" id="z-print">🖨 Print</button>` });
  $('#z-print', m.el).onclick = () => printHtml(html);
  if (autoPrint) printHtml(html);
}

// Driver sheet for till staff (managers also find it under Reports).
async function driverSheet(date) {
  try {
    const m = await api(`/report?${new URLSearchParams({ kind: 'delivery', from: date, to: date })}`);
    if (!m.tables[0].rows.length) return toast(`No deliveries on ${fmtDate(date)}`, true);
    printHtml(reportPrintHtml(m));
  } catch (e) { fail(e); }
}

// ---------- View: Staff ----------
// #/staff (team) · #/staff/time (timesheets)
const hrs = n => `${(Number(n) || 0).toFixed(2)} h`;
const dtLocal = s => (s ? s.replace(' ', 'T').slice(0, 16) : '');
let tsRange = null;

views.staff = async (main, [sub = can('admin') ? 'team' : 'time'] = []) => {
  const head = `<div class="toolbar"><h1>Staff</h1><div class="tabs">
    <a class="tab ${sub === 'team' ? 'active' : ''}" href="#/staff/team">Team</a>${featureOn('timeclock') && !S.settings.cloud_server ? `<a class="tab ${sub === 'time' ? 'active' : ''}" href="#/staff/time">Time sheets</a>` : ''}
    ${can('admin') && !S.settings.cloud_server ? `<a class="tab ${sub === 'devices' ? 'active' : ''}" href="#/staff/devices">Devices</a>` : ''}</div></div>`;
  return sub === 'time' ? timesheets(main, head) : sub === 'devices' && can('admin') ? devices(main, head) : team(main, head);
};

async function devices(main, head) {
  const { devices: list, local } = await api('/devices');
  const trust = S.settings.require_trusted_device === '1', lan = S.settings.trust_local_network === '1';
  main.innerHTML = `${head}
    <div class="toolbar"><span class="grow muted small">${trust
      ? `Staff can sign in ${lan ? 'on the shop’s own Wi-Fi, and ' : ''}on the devices below. Everywhere else the app asks for a setup code. The shop, portal and payment pages are open to everyone.`
      : '⚠ Any device can reach the staff sign-in (Settings → Security & backups). Turn on trusted devices before the app goes online.'}</span>
      <button class="btn primary" id="dv-code">+ Set up a device</button></div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>Device</th><th>Set up by</th><th>Added</th><th>Last used</th><th></th></tr></thead><tbody>
      ${list.map(d => `<tr class="${d.revoked_at ? 'inactive' : ''}" data-did="${d.id}">
        <td><strong>${esc(d.name)}</strong>${d.this_device ? ' <span class="muted small">(this device)</span>' : ''}${d.revoked_at ? ' <span class="badge">Removed</span>' : ''}</td>
        <td>${esc(d.created_by || '')}</td><td class="small">${esc(fmtDateTime(d.created_at))}</td>
        <td class="small">${d.last_seen ? esc(fmtDateTime(d.last_seen)) : '<span class="muted">never</span>'}</td>
        <td class="right">${S.multi && !d.revoked_at ? `${outletSelect(`dv-o-${d.id}`, d.outlet_id, { blank: 'Outlet: by person' })} ` : ''}${d.revoked_at ? '' : '<button class="btn sm danger" data-revoke>Remove</button>'}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No devices yet</td></tr>'}
    </tbody></table></div>
    <p class="small muted">You are ${local ? 'on the shop’s own network' : 'connected from outside the shop'}. A removed device is signed out at once and needs a new code.
      Lost every device? On the server run <code>npm run device-code</code>.</p>`;
  const go = () => devices(main, head);
  $('#dv-code').onclick = async () => {
    try {
      const r = await api('/devices/code', { method: 'POST' });
      modal({ title: 'Device setup code', body: `<p>On the new phone, tablet or laptop, open <strong>${esc(S.settings.public_url || location.origin)}</strong> and enter:</p>
        <div class="setup-code">${esc(r.code)}</div>
        <p class="small muted">Works once, for ${r.minutes} minutes. Share it only with the person setting up the device.</p>`,
      foot: '<button class="btn primary" data-close>Done</button>', onClose: go });
    } catch (e) { fail(e); }
  };
  main.onchange = async e => {
    const s = e.target.closest('select[id^="dv-o-"]'); if (!s) return;
    try { await api(`/devices/${s.id.slice(5)}/outlet`, { method: 'POST', body: { outlet_id: s.value || null } }); toast('Device outlet saved'); } catch (er) { fail(er); }
  };
  main.onclick = async e => {
    const b = e.target.closest('[data-revoke]');
    if (!b) return;
    const d = list.find(x => x.id === Number(b.closest('[data-did]').dataset.did));
    if (!await confirmBox(`Remove “${d.name}”? It will need a new setup code to sign in again.`, 'Remove', true)) return;
    try { await api(`/devices/${d.id}/revoke`, { method: 'POST' }); toast('Device removed'); go(); } catch (er) { fail(er); }
  };
}

async function team(main, head) {
  const staffList = await api('/staff');
  main.innerHTML = `${head}
    <div class="toolbar"><span class="grow muted small">Everyone signs in on the POS with their own PIN; a supervisor's PIN approves what someone isn't allowed to do. Admins, managers and wholesale staff can also have a dashboard sign-in. No roles = time clock only.</span>
      ${can('admin') ? '<button class="btn primary" id="sf-new">+ Add staff</button>' : ''}</div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>Name</th><th>Roles</th><th>Clock</th><th>Last sign-in</th><th></th></tr></thead><tbody>
      ${staffList.map(u => `<tr class="${u.active ? '' : 'inactive'}" data-uid="${u.id}">
        <td><strong>${esc(u.name)}</strong>${u.active ? '' : ' <span class="badge">Inactive</span>'}${u.default_pin ? ' <span class="badge due">PIN 1234</span>' : ''}${u.id === S.user.id ? ' <span class="muted small">(you)</span>' : ''}</td>
        <td>${u.roles.length ? u.roles.map(r => `<span class="badge role-${r}">${ROLE_LABEL[r]}</span>`).join(' ') : '<span class="muted small">Time clock only</span>'}
          ${Object.keys(u.rights || {}).length ? `<span class="small muted" title="Rights changed from the role">· ${Object.keys(u.rights).length} right${Object.keys(u.rights).length > 1 ? 's' : ''} changed</span>` : ''}
          ${u.can_dashboard && u.login && u.has_password ? `<div class="small muted" title="Dashboard sign-in">📊 ${esc(u.login)}${u.totp_on ? ' · 🔐 codes on' : ''}</div>` : ''}</td>
        <td>${u.clock.state === 'out' ? '<span class="muted small">Out</span>' : `<span class="badge ${u.clock.state === 'in' ? 'paid' : 'open'}">${CLOCK_LABEL[u.clock.state]}</span> <span class="small muted">since ${timeOf(u.clock.since)}</span>`}</td>
        <td class="small">${u.last_login ? esc(fmtDateTime(u.last_login)) : '<span class="muted">never</span>'}</td>
        <td class="right">${can('admin') ? '<button class="btn sm" data-edit>Edit</button>' : ''}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="small muted">Roles: <strong>Admin</strong> everything incl. settings, staff and rights, except recording sales · <strong>Manager</strong> billing, cancellations, refunds, reports, products, time sheets, approvals ·
      <strong>Biller</strong> bills, tables and orders, sends them to the cashier · <strong>Cashier</strong> collects payments and advances, drawer and day · <strong>Wholesale</strong> wholesale orders & standing orders. Each person's rights can be changed under Edit → Rights.</p>`;
  const go = () => team(main, head);
  main.onclick = e => {
    const b = e.target.closest('[data-edit]');
    if (b) editStaff(staffList.find(u => u.id === Number(b.closest('[data-uid]').dataset.uid)), go);
  };
  $('#sf-new')?.addEventListener('click', () => editStaff({ roles: ['biller'], active: 1 }, go));
}

async function editStaff(u, after) {
  const cat = await api('/rights');
  const over = { ...(u.rights || {}) };     // rights ticked or unticked for this person
  const m = modal({ wide: true,
    title: u.id ? `Edit ${u.name}` : 'Add staff',
    body: `<div class="form">
      <label class="field full">Name<input id="se-name" value="${esc(u.name)}"></label>
      <div class="field full">Roles<div class="chips">${Object.entries(ROLE_LABEL).filter(([k]) => u.roles?.includes(k) || roleOffered(k)).map(([k, l]) => `<label class="check chip"><input type="checkbox" data-role="${k}" ${u.roles?.includes(k) ? 'checked' : ''}> ${l}</label>`).join('')}</div>
        <span class="small muted">Leave all unticked for someone who only clocks in and out.</span></div>
      <label class="field">${u.id ? 'New PIN (leave empty to keep)' : 'PIN (4–8 digits)'}<input id="se-pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off"></label>
      ${u.id ? `<label class="check"><input type="checkbox" id="se-active" ${u.active ? 'checked' : ''}> Active</label>` : ''}
      ${S.multi ? `<label class="field">Works at${outletSelect('se-outlet', u.home_outlet, { blank: 'Any outlet' })}<span class="small muted">Managers can still switch.</span></label>` : ''}
      <div class="field full"><strong>Dashboard sign-in</strong><div class="small muted">For the admin, finance, production, purchase and wholesale staff. The shop floor uses the POS only.</div></div>
      <label class="field">Email or mobile number<input id="se-login" value="${esc(u.login || '')}" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
      <label class="field">${u.has_password ? 'New password (leave empty to keep)' : 'Password (8+ characters)'}<input id="se-pass" type="password" autocomplete="new-password"></label>
      ${u.totp_on ? '<label class="check full"><input type="checkbox" id="se-2fa"> Turn off their one-time codes (e.g. a lost phone)</label>' : ''}
      <div class="field full"><div class="row"><strong class="grow">Rights</strong><button type="button" class="btn sm" id="se-reset">Reset to role</button></div>
        <div class="small muted">Ticked from the roles above. Tick or untick to change it for ${u.id ? esc(u.name) : 'this person'} only.</div></div>
      <div class="rights full" id="se-rights"></div>
    </div>`,
    foot: `${u.id ? '<button class="btn" id="se-hist">History</button>' : ''}<span class="grow"></span><button class="btn" data-close>Cancel</button><button class="btn primary" id="se-save">Save</button>`,
  });
  const rolesNow = () => $$('[data-role]:checked', m.el).map(i => i.dataset.role);
  const paintRights = () => {
    const roles = rolesNow(), base = new Set(roles.flatMap(r => cat.roles[r] || []));
    const barred = roles.includes('admin') && !roles.includes('biller'), canBill = !barred && roles.some(r => ['biller', 'manager'].includes(r));
    $('#se-rights', m.el).innerHTML = cat.groups.map(([g, rs]) => `<div class="rights-group"><h4>${esc(g)}</h4>${rs.map(([k, l]) => {
      const locked = cat.billing.includes(k) && !canBill;
      const on = !locked && (k in over ? over[k] : base.has(k)), changed = !locked && k in over && over[k] !== base.has(k);
      return `<label class="check ${locked ? 'muted' : ''}"><input type="checkbox" data-right="${k}" ${on ? 'checked' : ''} ${locked ? 'disabled' : ''}> ${esc(l)}${changed ? ' <span class="badge due">changed</span>' : ''}</label>`;
    }).join('')}</div>`).join('')
      + (barred ? '<p class="small muted">Admins don’t record sales. Tick <strong>Biller</strong> as well only if this person must bill.</p>' : !canBill ? '<p class="small muted">Billing needs the Biller or Manager role.</p>' : '');
  };
  m.el.addEventListener('change', e => {
    if (e.target.dataset.role) paintRights();
    else if (e.target.dataset.right) { over[e.target.dataset.right] = e.target.checked; paintRights(); }
  });
  $('#se-reset', m.el).onclick = () => { for (const k of Object.keys(over)) delete over[k]; paintRights(); };
  $('#se-hist', m.el)?.addEventListener('click', async () => {
    const h = await api(`/staff/${u.id}/history`);
    modal({ title: `${u.name} · history`, wide: true, body: h.length ? `<table class="small"><thead><tr><th>When</th><th>By</th><th>Change</th></tr></thead><tbody>${h.map(x => `<tr><td class="nowrap">${esc(fmtDateTime(x.at))}</td><td>${esc(x.by || '')}</td><td>${esc(x.what)}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">No changes recorded yet.</div>' });
  });
  paintRights();
  $('#se-save', m.el).onclick = async () => {
    const body = {
      name: $('#se-name', m.el).value, roles: $$('[data-role]:checked', m.el).map(i => i.dataset.role),
      pin: $('#se-pin', m.el).value, active: u.id ? $('#se-active', m.el).checked : true,
      ...(S.multi ? { home_outlet: $('#se-outlet', m.el).value || null } : {}),
      login: $('#se-login', m.el).value, password: $('#se-pass', m.el).value, reset_2fa: $('#se-2fa', m.el)?.checked || false,
      rights: Object.fromEntries($$('[data-right]:not(:disabled)', m.el).map(i => [i.dataset.right, i.checked])),
    };
    try {
      await api(u.id ? `/staff/${u.id}` : '/staff', { method: u.id ? 'PUT' : 'POST', body });
      m.close(); toast('Saved'); after();
      if (u.id === S.user.id) { S.user = await api('/auth/me'); paintUserBox(); }
    } catch (e) { fail(e); }
  };
}

async function timesheets(main, head) {
  const t = todayStr();
  const monday = addDays(t, -((new Date(`${t}T12:00:00`).getDay() + 6) % 7));
  tsRange ||= { from: monday, to: t };
  const d = await api(`/timesheets?from=${tsRange.from}&to=${tsRange.to}`);
  const total = d.staff.reduce((s, u) => s + u.hours, 0);
  const presets = [['This week', monday, t], ['Last week', addDays(monday, -7), addDays(monday, -1)], ['Today', t, t]];
  main.innerHTML = `${head}
    <div class="toolbar"><div class="tabs">${presets.map(([l, f, to]) => `<button class="tab ${tsRange.from === f && tsRange.to === to ? 'active' : ''}" data-f="${f}" data-t="${to}">${l}</button>`).join('')}</div>
      <input type="date" id="ts-from" value="${tsRange.from}"> – <input type="date" id="ts-to" value="${tsRange.to}">
      <span class="grow muted small">${hrs(total)} in total</span><button class="btn" id="ts-csv">⬇ CSV for payroll</button></div>
    ${d.staff.map(u => `<div class="card ts-card" data-uid="${u.id}">
      <div class="row"><h3 class="grow">${esc(u.name)} <span class="muted small">${u.clock.state === 'out' ? '' : `· ${CLOCK_LABEL[u.clock.state]} since ${timeOf(u.clock.since)}`}</span></h3>
        <strong>${hrs(u.hours)}</strong><button class="btn sm" data-add>+ Add shift</button></div>
      ${u.entries.length ? `<table class="small"><thead><tr><th>Day</th><th>In</th><th>Out</th><th class="num">Break</th><th class="num">Hours</th><th>Note</th><th></th></tr></thead><tbody>
        ${u.entries.map(e => `<tr data-eid="${e.id}"><td>${esc(fmtDate(e.clock_in.slice(0, 10)))}</td><td>${timeOf(e.clock_in)}</td>
          <td>${e.clock_out ? timeOf(e.clock_out) : '<span class="badge paid">on shift</span>'}</td><td class="num">${Math.round(e.break_minutes)} min</td>
          <td class="num">${hrs(e.hours)}</td><td class="small muted">${e.edited_by ? `✎ ${esc(e.edited_by)}: ${esc(e.edit_reason)}` : ''}</td>
          <td class="right"><button class="btn sm" data-edit>Edit</button></td></tr>`).join('')}</tbody></table>` : '<div class="muted small">No shifts in this period.</div>'}
    </div>`).join('<div class="spacer"></div>')}`;
  const go = () => timesheets(main, head);
  main.onclick = async e => {
    const p = e.target.closest('[data-f]');
    if (p) { tsRange = { from: p.dataset.f, to: p.dataset.t }; return go(); }
    const b = e.target.closest('button'); if (!b) return;
    const card = b.closest('[data-uid]');
    const u = card && d.staff.find(x => x.id === Number(card.dataset.uid));
    if (b.dataset.add !== undefined) return editShift(u, null, go);
    if (b.dataset.edit !== undefined) return editShift(u, u.entries.find(x => x.id === Number(b.closest('[data-eid]').dataset.eid)), go);
  };
  $('#ts-from').onchange = e => { tsRange.from = e.target.value; go(); };
  $('#ts-to').onchange = e => { tsRange.to = e.target.value; go(); };
  $('#ts-csv').onclick = () => {
    const rows = [['Staff', 'Date', 'Clock in', 'Clock out', 'Break (min)', 'Hours', 'Edited by', 'Reason']];
    for (const u of d.staff) for (const e of u.entries) rows.push([u.name, e.clock_in.slice(0, 10), e.clock_in.slice(11, 16), e.clock_out?.slice(11, 16) || '', Math.round(e.break_minutes), e.hours.toFixed(2), e.edited_by || '', e.edit_reason || '']);
    for (const u of d.staff) rows.push([u.name, 'TOTAL', '', '', '', u.hours.toFixed(2), '', '']);
    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `timesheets_${tsRange.from}_to_${tsRange.to}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
}

function editShift(u, e, after) {
  const day = todayStr();
  const m = modal({
    title: `${e ? 'Edit shift' : 'Add shift'} · ${u.name}`,
    body: `<div class="form">
      <label class="field">Clock in<input id="sh-in" type="datetime-local" value="${dtLocal(e?.clock_in) || `${day}T09:00`}"></label>
      <label class="field">Clock out<input id="sh-out" type="datetime-local" value="${dtLocal(e?.clock_out)}"></label>
      <label class="field">Break (minutes)<input id="sh-brk" type="number" min="0" value="${Math.round(e?.break_minutes || 0)}"></label>
      <label class="field full">Reason (kept on record)<input id="sh-why" placeholder="e.g. Forgot to clock out" value=""></label></div>`,
    foot: `${e ? '<button class="btn danger" id="sh-del">Delete</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="sh-save">Save</button>`,
  });
  $('#sh-save', m.el).onclick = async () => {
    const body = { user_id: u.id, clock_in: $('#sh-in', m.el).value, clock_out: $('#sh-out', m.el).value, break_minutes: $('#sh-brk', m.el).value, reason: $('#sh-why', m.el).value };
    try { await api(e ? `/time-entries/${e.id}` : '/time-entries', { method: e ? 'PUT' : 'POST', body }); m.close(); toast('Saved'); after(); } catch (er) { fail(er); }
  };
  $('#sh-del', m.el)?.addEventListener('click', async () => {
    if (!(await confirmBox(`Delete this shift for ${u.name}?`, 'Delete', true))) return;
    try { await api(`/time-entries/${e.id}`, { method: 'DELETE' }); m.close(); after(); } catch (er) { fail(er); }
  });
}

// ---------- View: Settings ----------
views.settings = async main => {
  const [s, closures, bk, codes, counters, prods] = await Promise.all([api('/settings'), api('/closures'), api('/backups').catch(() => null), api('/discount-codes?all=1'),
    api('/kitchen-counters'), api('/products?all=1')]);
  const mb = n => `${(n / 1048576).toFixed(1)} MB`;
  const f = (k, label, type = 'text', extra = '') => `<label class="field">${label}<input name="${k}" type="${type}" value="${esc(s[k])}" ${extra}></label>`;
  const ta = (k, label, hint) => `<label class="field">${label}<textarea name="${k}" rows="6">${esc(s[k])}</textarea><span class="small muted">${hint}</span></label>`;
  const closedDays = String(s.closed_weekdays || '').split(',').filter(x => x !== '').map(Number);
  main.innerHTML = `
    <div class="toolbar"><h1>Settings</h1><button class="btn primary" id="st-save">Save settings</button></div>
    <div class="grid g2">
      <div class="card"><h2>Bakery</h2><div class="form">
        ${f('bakery_name', 'Name')}${f('legal_name', 'Legal / company name (on bills)')}${f('phone', 'Phone')}${f('gstin', 'GSTIN')}
        ${f('fssai', 'FSSAI licence number')}${f('currency', 'Currency symbol')}
        <label class="field full">Address<input name="address" value="${esc(s.address)}"></label>
        <label class="field full">Receipt footer<input name="receipt_footer" value="${esc(s.receipt_footer)}"></label></div></div>
      <div class="card"><h2>Money</h2><div class="form">
        ${f('tax_rate', 'Default GST rate %', 'number', 'min="0" step="0.01"')}${f('state_code', 'GST state code', 'text', 'maxlength="2" placeholder="e.g. 29"')}
        <label class="check full"><input type="checkbox" name="prices_include_tax" ${s.prices_include_tax === '1' ? 'checked' : ''}> Prices include GST <span class="small muted">— a ₹90 item costs ₹90; the bill shows the GST inside it</span></label>
        ${f('default_hsn', 'Default HSN code', 'text', 'maxlength="8"')}${f('deposit_pct', 'Suggested deposit %', 'number', 'min="0" max="100"')}
        ${f('deposit_required_pct', 'Deposit needed to confirm %', 'number', 'min="0" max="100"')}
        <label class="field">GST split<select name="gst_split"><option value="cgst_sgst" ${s.gst_split !== 'igst' ? 'selected' : ''}>CGST + SGST (same state)</option><option value="igst" ${s.gst_split === 'igst' ? 'selected' : ''}>IGST (other state)</option></select></label></div>
        <p class="small muted">Orders paid below the “needed” deposit are kept as quotes — off production — until paid or confirmed by a supervisor. Set 0 to confirm every order.</p>
        <h2 style="margin-top:16px">Loyalty</h2><div class="form">
        <label class="check full"><input type="checkbox" name="loyalty_enabled" ${s.loyalty_enabled === '1' ? 'checked' : ''}> Loyalty program on</label>
        ${f('loyalty_spend_per_point', `Spend ${esc(s.currency)} per 1 point`, 'number', 'min="1"')}
        ${f('loyalty_reward_points', 'Points for a reward', 'number', 'min="1"')}
        ${f('loyalty_reward_value', `Reward value (${esc(s.currency)} off)`, 'number', 'min="0"')}</div>
        <p class="small muted">Points are earned when an order is completed, on the amount after discounts and before tax.</p></div>
      <div class="card"><h2>Discount codes</h2>
        ${codes.length ? `<table class="small"><thead><tr><th>Code</th><th>Name</th><th class="num">Off</th><th>Asks for</th><th>Status</th><th></th></tr></thead><tbody>
          ${codes.map(c => `<tr data-dc="${c.id}"><td><strong>${esc(c.code)}</strong></td><td>${esc(c.name)}</td><td class="num">${esc(codeOff(c))}</td>
            <td>${c.needs_mobile ? 'Staff mobile' : '—'}</td><td>${c.active ? '<span class="badge paid">On</span>' : '<span class="badge cancelled">Off</span>'}</td>
            <td class="right"><button class="btn sm" data-dcedit>Edit</button></td></tr>`).join('')}</tbody></table>` : '<div class="muted">No discount codes yet.</div>'}
        <div class="spacer"></div><button class="btn sm" id="dc-add">+ New discount code</button>
        <p class="small muted">The till can give only these discounts. Turn a code off to stop it; past bills keep it.</p>
        <h2 style="margin-top:16px">Complimentary bills</h2><div class="form">
        ${f('comp_daily_limit', `Daily limit per outlet (${esc(s.currency)}, 0 = no limit)`, 'number', 'min="0" step="1"')}</div>
        <p class="small muted">Each complimentary bill needs a reason and a supervisor's PIN. Over the limit, only the owner's PIN approves it.</p></div>
      <div class="card"><h2>Modules</h2>
        ${s.modules.linked ? `<p>Your BakeWise plan: <strong>${esc(s.modules.package)}</strong> · bakery ID <strong>${esc(s.modules.code)}</strong>${s.modules.outlet_limit ? ` · ${s.modules.outlet_limit} outlet${s.modules.outlet_limit === 1 ? '' : 's'}` : ''}</p>` : ''}
        <div class="form">${s.modules.list.filter(m => m.subscribed).map(m => `<label class="check full"><input type="checkbox" data-module="${m.key}" ${s[`module_${m.key}`] !== '0' ? 'checked' : ''}> <span><strong>${esc(m.label)}</strong><br><span class="small muted">${esc(m.about)}${m.needs.length ? `. Needs ${esc(m.needs.map(n => moduleRow(n).label).join(', '))}` : ''}</span></span></label>`).join('') || '<p class="muted full">Billing, cashier, day close, menu, staff, reports and the dashboard.</p>'}</div>
        <p class="small muted">Untick what you don't use: its screens and roles disappear. Nothing is deleted, and ticking it brings everything back.${s.modules.linked ? ' To add a module to your plan, ask BakeWise.' : ''}</p></div>
      <div class="card"><h2>Live kitchen (KOT)</h2>
        ${counters.length ? `<table class="small"><thead><tr><th>Counter</th><th>Makes</th><th>Status</th><th></th></tr></thead><tbody>
          ${counters.map(c => `<tr data-kcid="${c.id}"><td><strong>${esc(c.name)}</strong></td><td>${esc(c.categories.join(', ') || '—')}</td>
            <td>${c.active ? '<span class="badge paid">On</span>' : '<span class="badge cancelled">Off</span>'}</td><td class="right"><button class="btn sm" data-kcedit>Edit</button></td></tr>`).join('')}</tbody></table>`
          : '<div class="muted">No counters yet, so no KOTs print.</div>'}
        <div class="spacer"></div><button class="btn sm" id="kc-add">+ New counter</button>
        <div class="form" style="margin-top:12px"><strong class="full">Features for this bakery</strong>
          <label class="check full"><input type="checkbox" name="feature_tables" ${s.feature_tables !== '0' ? 'checked' : ''}> Dine-in tables</label>
          <label class="check full"><input type="checkbox" name="feature_bundles" ${s.feature_bundles !== '0' ? 'checked' : ''}> Bundles</label>
          <label class="check full"><input type="checkbox" name="feature_timeclock" ${s.feature_timeclock !== '0' ? 'checked' : ''}> Time clock</label>
          <label class="check full"><input type="checkbox" name="feature_bill_extras" ${s.feature_bill_extras === '1' ? 'checked' : ''}> Pax, waiter, tip and online order details on a sale</label></div>
        <div class="form" style="margin-top:12px"><label class="check full"><input type="checkbox" name="kot_auto_print" ${s.kot_auto_print !== '0' ? 'checked' : ''}> At the cashier desk: print KOTs along with the tax invoice</label></div>
        <p class="small muted">Each paid bill makes one KOT per kitchen section, with only that section's items and no prices. KOT numbers start at 1 every business day. Tables make a new KOT for each round of new items.</p>
        <p class="small muted">KOTs always show on the KOTs screen in the kitchen. A kitchen section can also have its own network printer: set its address under Kitchen counters.</p>
        <p class="small muted">Bill numbers look like 26-27/GN/10/0001: financial year, the outlet's short code (set under Outlets), month, and a number that starts at 0001 each month.</p></div>
      <div class="card"><h2>Order rules</h2>
        <div class="field">Closed every week<div class="chips">${WEEKDAYS.map((w, i) => `<label class="check chip"><input type="checkbox" data-wd="${i}" ${closedDays.includes(i) ? 'checked' : ''}> ${w}</label>`).join('')}</div></div>
        <div class="form" style="margin-top:10px">${f('next_day_cutoff', 'Orders for tomorrow close at', 'time')}</div>
        <p class="small muted">Lead times are set per product and per cake template on the Products page; seasons too.</p>
        <h3 style="margin-top:14px">Closed dates</h3>
        <table class="small"><tbody>${closures.map(c => `<tr data-cid="${c.id}"><td>${esc(c.name)}</td><td>${esc(fmtDate(c.start_date))}${c.end_date !== c.start_date ? ` – ${esc(fmtDate(c.end_date))}` : ''}</td>
          <td class="right"><button class="btn sm danger" data-cdel>Remove</button></td></tr>`).join('') || '<tr><td class="muted">None</td></tr>'}</tbody></table>
        <div class="row" style="margin-top:8px"><input id="cl-name" placeholder="e.g. Holi – closed, or Orders full" class="grow">
          <input id="cl-from" type="date"><input id="cl-to" type="date"><button class="btn sm" id="cl-add">Add</button></div></div>
      <div class="card"${moduleShown(['online_shop', 'wholesale']) ? '' : ' hidden'}><h2>Online shop & portal</h2><div class="form">
        <label class="check full"><input type="checkbox" name="online_enabled" ${s.online_enabled === '1' ? 'checked' : ''}> Take orders in the online shop</label>
        <label class="field">Customers pay online<select name="online_payment">${[['deposit', `A deposit (${esc(s.deposit_required_pct)}% — set under Money)`], ['full', 'The full amount'], ['none', 'Nothing — pay at pickup']].map(([v, l]) => `<option value="${v}" ${s.online_payment === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="check"><input type="checkbox" name="online_delivery" ${s.online_delivery === '1' ? 'checked' : ''}> Offer delivery online</label>
        <label class="field full">Message at the top of the shop<input name="online_message" maxlength="200" value="${esc(s.online_message)}" placeholder="e.g. Diwali boxes are here! Order 2 days ahead."></label></div>
        <p class="small muted">Shop: <a href="/shop" target="_blank" rel="noopener">${esc(location.origin)}/shop</a> · Wholesale portal: <a href="/portal" target="_blank" rel="noopener">${esc(location.origin)}/portal</a>.
          Customers can only reach these once the app is online — set its address under Payments & links.</p></div>
      <div class="card"><h2>Business day</h2><div class="form">
        <label class="check full"><input type="checkbox" name="eod_maker_checker" ${s.eod_maker_checker === '1' ? 'checked' : ''}> End of Day needs a second person: one prepares, a different manager approves</label>
        ${f('day_rollover_time', 'Late sales stop, next day must start at', 'time')}
        <label class="field full">Waste reasons<textarea name="waste_reasons" rows="4">${esc(s.waste_reasons)}</textarea><span class="small muted">One per line</span></label></div>
        <p class="small muted">Selling is locked until someone does Start of Day. After End of Day, sales are recorded as late sales of that day until the time above.</p></div>
      <div class="card"><h2>WhatsApp updates</h2><div class="form">
        <label class="field full">Access token<input name="whatsapp_token" type="password" autocomplete="new-password" placeholder="${s.whatsapp_token_set ? '•••••• saved — type to replace' : 'From Meta → WhatsApp → API setup (permanent system-user token)'}"></label>
        ${f('whatsapp_phone_id', 'Phone number ID', 'text', 'placeholder="e.g. 123456789012345"')}${f('whatsapp_lang', 'Template language code', 'text', 'placeholder="en"')}
        <div class="field full">Send<div class="chips">${Object.entries(WA_LABEL).map(([k, l]) => `<label class="check chip"><input type="checkbox" data-wa="${k}" ${String(s.wa_events || '').split(',').includes(k) ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>
        ${f('wa_reminder_time', 'Send reminders for tomorrow at', 'time')}
        <label class="field">Send a test to<input id="wa-to" inputmode="tel" placeholder="10-digit mobile"></label>
        <div class="field"><span>&nbsp;</span><button class="btn" id="wa-test" type="button">Send test</button></div></div>
        <p class="small muted">Only customers who agreed (a tick at online checkout, or on their customer record) get messages, and only about their own retail orders.
          The five message templates must be approved in WhatsApp Manager first — see docs/WHATSAPP.md. Each order shows what was sent.</p></div>
      <div class="card"><h2>Android apps</h2>
        <p class="small">Staff, customers and wholesale buyers can install the app on Android from Chrome (menu → <em>Install app</em>) once it is online over HTTPS:
          staff <a href="/" target="_blank" rel="noopener">${esc(location.origin)}/</a> · customers <a href="/shop" target="_blank" rel="noopener">/shop</a> · wholesale <a href="/portal" target="_blank" rel="noopener">/portal</a>.</p>
        <div class="form">
        ${f('android_staff_package', 'Play Store package: staff app', 'text', 'placeholder="in.yourbakery.staff"')}${f('android_shop_package', 'Play Store package: customer app', 'text', 'placeholder="in.yourbakery.shop"')}
        <label class="field full">App signing key fingerprints (SHA-256)<textarea name="android_cert_sha256" rows="2" placeholder="AB:CD:…  (from Play Console → App integrity)">${esc(s.android_cert_sha256)}</textarea>
          <span class="small muted">Only needed for the Play Store versions. They let the apps open full-screen without a browser bar. See docs/ANDROID.md.</span></label></div></div>
      <div class="card"><h2>Reports email</h2><div class="form">
        ${f('smtp_host', 'Mail server (SMTP host)', 'text', 'placeholder="smtp.gmail.com"')}${f('smtp_port', 'Port', 'number')}
        ${f('smtp_user', 'Username')}
        <label class="field">Password<input name="smtp_pass" type="password" autocomplete="new-password" placeholder="${s.smtp_pass_set ? '•••••• saved — type to replace' : ''}"></label>
        ${f('smtp_from', 'Send from (email)')}
        <label class="check"><input type="checkbox" name="smtp_secure" ${s.smtp_secure === '1' ? 'checked' : ''}> Use SSL (port 465)</label></div>
        <p class="small muted">Used only for scheduled reports. Gmail needs an “app password”. Leave the host empty to keep reports in the inbox only.</p>
        <div class="form" style="margin-top:12px"><label class="field full">Time slots for the time-slot report<textarea name="time_slots" rows="4" placeholder="Morning 06:00-11:00&#10;Lunch 11:00-15:00&#10;Evening 15:00-19:00&#10;Night 19:00-23:59">${esc(s.time_slots)}</textarea>
          <span class="small muted">One per line: a name, then from-to in 24-hour time. Leave empty for the four shown.</span></label></div></div>
      <div class="card"><h2>Payments & links</h2><div class="form">
        ${f('upi_id', 'UPI ID (VPA)', 'text', 'placeholder="yourshop@okhdfcbank"')}${f('upi_name', 'Name shown in UPI apps')}
        <label class="field full">Public web address<input name="public_url" value="${esc(s.public_url)}" placeholder="https://orders.yourbakery.in"><span class="small muted">Where customers can reach this app. Leave empty while it only runs in the shop.</span></label></div>
        <h3 style="margin-top:14px">Online payment (Razorpay)</h3>
        <div class="form">
          ${f('razorpay_key_id', 'Key ID', 'text', 'placeholder="rzp_live_… or rzp_test_…" autocomplete="off"')}
          <label class="field">Key secret<input name="razorpay_key_secret" type="password" autocomplete="new-password" placeholder="${s.razorpay_secret_set ? '•••••• saved — type to replace' : ''}"></label>
          <label class="field">Webhook secret<input name="razorpay_webhook_secret" type="password" autocomplete="new-password" placeholder="${s.razorpay_webhook_set ? '•••••• saved — type to replace' : 'optional, recommended'}"></label>
          <div class="field"><span>&nbsp;</span><button class="btn" id="rz-test" type="button">Test connection</button></div></div>
        <p class="small muted">With keys saved, payment links, online-shop orders and portal invoices get a <strong>Pay online</strong> button (UPI, cards, netbanking) and mark themselves paid.
          Create the keys in the Razorpay dashboard → Account &amp; Settings → API keys. Webhook URL: <code>${esc((s.public_url || location.origin).replace(/\/+$/, ''))}/razorpay/webhook</code>, event <code>payment_link.paid</code>.</p>
        <p class="small muted" style="margin-top:12px">Overrides (order rules, low deposits, orders completed unpaid) are approved with a supervisor's own PIN.</p></div>
      <div class="card"${moduleShown('wholesale') ? '' : ' hidden'}><h2>Wholesale</h2><div class="form">
        ${f('wholesale_lead_days', 'Create standing orders this many days ahead', 'number', 'min="0" max="14"')}
        ${f('wholesale_lock_time', 'Lock orders at (day before delivery)', 'time')}
        ${f('wholesale_terms_days', 'Default payment terms (days)', 'number', 'min="0" max="180"')}
        <label class="check full"><input type="checkbox" name="wholesale_auto_generate" ${s.wholesale_auto_generate === '1' ? 'checked' : ''}> Create standing orders automatically</label></div>
        <p class="small muted">After the lock time, changing a wholesale order needs the manager PIN. Accounts can have their own terms.</p></div>
      <div class="card"><h2>Pickup & storage</h2><div class="grid g2">
        ${ta('pickup_windows', 'Pickup / delivery windows', 'One per line, e.g. 10:00-11:00')}
        ${ta('storage_spots', 'Storage spots', 'Where ready orders wait — one per line')}</div></div>
      <div class="card"><h2>Online platforms & expenses</h2><div class="grid g2">
        ${ta('platforms', 'Online platforms', 'Name|commission %, one per line, e.g. Swiggy|22')}
        ${ta('expense_categories', 'Expense categories', 'One per line, e.g. Gas & fuel')}</div></div>
      <div class="card"><h2>Delivery & till</h2><div class="grid g2">
        ${ta('delivery_charges', 'Delivery charges', 'Label|amount, one per line')}
        <div class="field">Till lock<div class="form">${f('auto_lock_minutes', 'Lock after this many idle minutes (0 = never)', 'number', 'min="0" max="240"')}</div>
          <span class="small muted">Staff, roles and PINs are on the <a href="#/staff">Staff</a> page.</span></div></div></div>
      <div class="card"><h2>Security & backups</h2><div class="form">
        <label class="check full"><input type="checkbox" name="require_trusted_device" ${s.require_trusted_device === '1' ? 'checked' : ''}> Staff sign-in only on trusted devices</label>
        <label class="check full"><input type="checkbox" name="trust_local_network" ${s.trust_local_network === '1' ? 'checked' : ''}> Trust every device on the shop’s own Wi-Fi</label></div>
        <p class="small muted">Keep both on once the app is online: strangers then can't even reach the PIN screen. Add phones and laptops under <a href="#/staff/devices">Staff → Devices</a>.</p>
        <div class="form" style="margin-top:12px">
        ${f('backup_time', 'Nightly backup at', 'time')}${f('backup_keep', 'Keep this many backups', 'number', 'min="1" max="365"')}
        <label class="field full">Also copy each backup to<input name="backup_dir" value="${esc(s.backup_dir)}" ${bk?.extra_dir_from_env ? 'disabled' : ''} placeholder="Full path of a OneDrive / Google Drive folder or another drive"><span class="small muted">${bk?.extra_dir_from_env ? `Set on the server (BACKUP_DIR): ${esc(bk.extra_dir)}` : 'A folder that syncs offsite (OneDrive, Google Drive, Dropbox) or another drive, so a dead PC doesn’t take your data with it.'}</span></label></div>
        ${bk ? `<div class="toolbar" style="margin-top:12px"><span class="grow small">${bk.backups[0] ? `Last backup ${esc(new Date(bk.backups[0].created).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}` : 'No backups yet'}
            ${bk.last_error ? `<br><span class="bad">⚠ ${esc(bk.last_error)}</span>` : ''}${bk.extra_error ? `<br><span class="bad">⚠ ${esc(bk.extra_error)}</span>` : ''}</span>
            <button class="btn" id="bk-now">Back up now</button></div>
          <table class="small"><tbody>${bk.backups.slice(0, 5).map(b => `<tr><td>${esc(b.name)}</td><td class="num">${mb(b.size)}</td><td class="right"><a class="btn sm" href="/api/backups/${encodeURIComponent(b.name)}" download>Download</a></td></tr>`).join('')}</tbody></table>
          <p class="small muted">Saved in ${esc(bk.dir)}. Each file holds the whole database and the cake photos. To restore, stop the app and run <code>npm run restore -- &lt;file&gt;</code>.</p>` : ''}</div>
    </div>`;
  const go = () => views.settings(main);
  const editCode = c => {
    const m = modal({
      title: c ? `Discount code ${c.code}` : 'New discount code',
      body: `<div class="form">
          <label class="field">Code<input id="dc-code" maxlength="20" value="${esc(c?.code || '')}" placeholder="e.g. STAFF" style="text-transform:uppercase"></label>
          <label class="field">Name<input id="dc-name" maxlength="60" value="${esc(c?.name || '')}" placeholder="e.g. Staff discount"></label>
          <label class="field">Gives<select id="dc-kind"><option value="pct">% off the bill</option><option value="flat" ${c?.kind === 'flat' ? 'selected' : ''}>Flat ₹ off the bill</option><option value="bogo" ${c?.kind === 'bogo' ? 'selected' : ''}>Buy X get Y free (one item)</option></select></label>
          <label class="field dc-bogo">Item<select id="dc-prod">${prods.filter(p => p.kind !== 'bundle').map(p => `<option value="${p.id}" ${c?.product_id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
          <label class="field dc-bogo">Buy<input id="dc-buy" type="number" min="1" max="20" value="${esc(c?.buy_qty ?? 2)}"></label>
          <label class="field dc-bogo">Get free<input id="dc-get" type="number" min="1" max="20" value="${esc(c?.get_qty ?? 1)}"></label>
          <label class="field">Minimum bill ₹ <span class="muted">(optional)</span><input id="dc-min" type="number" min="0" step="1" value="${esc(c?.min_bill ?? '')}"></label>
          <label class="field" id="dc-vwrap"><span id="dc-vl">${c?.kind === 'flat' ? 'Amount off (₹)' : 'Discount %'}</span><input id="dc-val" type="number" min="0.01" step="0.01" value="${esc(c?.kind === 'flat' ? c.amount : c?.pct ?? '')}"></label>
          <label class="check full"><input type="checkbox" id="dc-auto" ${c?.auto ? 'checked' : ''}> Apply by itself when a bill qualifies (no code to pick)</label>
          <label class="check full"><input type="checkbox" id="dc-mob" ${c?.needs_mobile ? 'checked' : ''}> Ask for the staff member's mobile number</label>
          <label class="check full"><input type="checkbox" id="dc-on" ${!c || c.active ? 'checked' : ''}> Available at the till</label></div>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="dc-save">Save</button>`,
    });
    const kindUi = () => { const k = $('#dc-kind', m.el).value; $('#dc-vl', m.el).textContent = k === 'flat' ? 'Amount off (₹)' : 'Discount %'; $('#dc-vwrap', m.el).style.display = k === 'bogo' ? 'none' : ''; $$('.dc-bogo', m.el).forEach(x => { x.style.display = k === 'bogo' ? '' : 'none'; }); };
    $('#dc-kind', m.el).onchange = kindUi; kindUi();
    $('#dc-save', m.el).onclick = async () => {
      const kind = $('#dc-kind', m.el).value, v = Number($('#dc-val', m.el).value);
      const body = { code: $('#dc-code', m.el).value, name: $('#dc-name', m.el).value, kind, pct: kind === 'pct' ? v : 0, amount: kind === 'flat' ? v : null,
        needs_mobile: $('#dc-mob', m.el).checked, active: $('#dc-on', m.el).checked, auto: $('#dc-auto', m.el).checked, min_bill: Number($('#dc-min', m.el).value) || null,
        product_id: kind === 'bogo' ? Number($('#dc-prod', m.el).value) : null, buy_qty: Number($('#dc-buy', m.el).value), get_qty: Number($('#dc-get', m.el).value) };
      try { await api(c ? `/discount-codes/${c.id}` : '/discount-codes', { method: c ? 'PUT' : 'POST', body }); toast('Discount code saved'); m.close(); go(); } catch (e) { fail(e); }
    };
  };
  $('#dc-add').onclick = () => editCode(null);
  $$('[data-dcedit]', main).forEach(b => b.onclick = () => editCode(codes.find(c => c.id === Number(b.closest('[data-dc]').dataset.dc))));
  // A category is made at one counter; categories another counter already has are shown but can't be ticked.
  const cats = [...new Set(prods.map(p => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const editCounter = c => {
    const taken = new Map(counters.filter(x => x.active && x.id !== c?.id).flatMap(x => x.categories.map(k => [k.toLowerCase(), x.name])));
    const mine = new Set((c?.categories || []).map(k => k.toLowerCase()));
    const m = modal({
      title: c ? c.name : 'New kitchen counter',
      body: `<div class="form"><label class="field full">Name<input id="kc-name" maxlength="60" value="${esc(c?.name || '')}" placeholder="e.g. Ice-cream counter"></label></div>
        <div class="field">Categories made here<div class="chips">${cats.map(k => { const by = taken.get(k.toLowerCase());
          return `<label class="check chip"><input type="checkbox" data-kc="${esc(k)}" ${mine.has(k.toLowerCase()) ? 'checked' : ''} ${by ? 'disabled' : ''}> ${esc(k)}${by ? ` <span class="small muted">(${esc(by)})</span>` : ''}</label>`; }).join('')}</div></div>
        <div class="form"><label class="field full">Kitchen printer address (optional)<input id="kc-printer" maxlength="30" value="${esc(c?.printer || '')}" placeholder="e.g. 192.168.1.50"></label></div>
        ${c?.printer ? '<button type="button" class="btn sm" id="kc-test">🖨 Test print</button>' : ''}
        <label class="check"><input type="checkbox" id="kc-on" ${!c || c.active ? 'checked' : ''}> In use</label>`,
      foot: `${c ? '<button class="btn danger" id="kc-del">Delete</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="kc-save">Save</button>`,
    });
    $('#kc-save', m.el).onclick = async () => {
      const body = { name: $('#kc-name', m.el).value, categories: $$('[data-kc]:checked', m.el).map(i => i.dataset.kc), active: $('#kc-on', m.el).checked, printer: $('#kc-printer', m.el).value };
      try { await api(c ? `/kitchen-counters/${c.id}` : '/kitchen-counters', { method: c ? 'PUT' : 'POST', body }); toast('Counter saved'); m.close(); go(); } catch (e) { fail(e); }
    };
    $('#kc-test', m.el)?.addEventListener('click', async () => {
      try { await api(`/kitchen-counters/${c.id}/test-print`, { method: 'POST' }); toast('Sent to the printer'); } catch (e) { fail(e); }
    });
    $('#kc-del', m.el)?.addEventListener('click', async () => {
      if (!(await confirmBox(`Delete ${c.name}? Its categories stop printing KOTs.`, 'Delete', true))) return;
      try { await api(`/kitchen-counters/${c.id}`, { method: 'DELETE' }); m.close(); go(); } catch (e) { fail(e); }
    });
  };
  $('#kc-add').onclick = () => editCounter(null);
  $$('[data-kcedit]', main).forEach(b => b.onclick = () => editCounter(counters.find(c => c.id === Number(b.closest('[data-kcid]').dataset.kcid))));
  $('#st-save').onclick = async () => {
    const body = readForm(main);
    body.loyalty_enabled = body.loyalty_enabled ? '1' : '0';
    body.closed_weekdays = $$('[data-wd]:checked', main).map(i => i.dataset.wd).join(',');
    body.wholesale_auto_generate = body.wholesale_auto_generate ? '1' : '0';
    body.smtp_secure = body.smtp_secure ? '1' : '0';
    body.online_enabled = body.online_enabled ? '1' : '0';
    body.online_delivery = body.online_delivery ? '1' : '0';
    body.require_trusted_device = body.require_trusted_device ? '1' : '0';
    body.trust_local_network = body.trust_local_network ? '1' : '0';
    body.eod_maker_checker = body.eod_maker_checker ? '1' : '0';
    body.kot_auto_print = body.kot_auto_print ? '1' : '0';
    for (const f of ['feature_tables', 'feature_bundles', 'feature_timeclock', 'feature_bill_extras']) body[f] = body[f] ? '1' : '0';
    $$('[data-module]', main).forEach(i => { body[`module_${i.dataset.module}`] = i.checked ? '1' : '0'; });
    body.wa_events = $$('[data-wa]:checked', main).map(i => i.dataset.wa).join(',');
    if (bk?.extra_dir_from_env) delete body.backup_dir;
    try { await api('/settings', { method: 'PUT', body }); await loadBase(); toast('Settings saved'); } catch (e) { fail(e); }
  };
  $('#cl-from').onchange = e => { if (!$('#cl-to').value) $('#cl-to').value = e.target.value; };
  $('#cl-add').onclick = async () => {
    try {
      await api('/closures', { method: 'POST', body: { name: $('#cl-name').value, start_date: $('#cl-from').value, end_date: $('#cl-to').value || $('#cl-from').value } });
      toast('Closed date added'); go();
    } catch (e) { fail(e); }
  };
  $('#wa-test')?.addEventListener('click', async e => {
    e.target.disabled = true;
    try { await api('/settings/whatsapp-test', { method: 'POST', body: { to: $('#wa-to').value } }); toast('Test message sent — check WhatsApp on that phone'); } catch (er) { fail(er); }
    e.target.disabled = false;
  });
  $('#rz-test')?.addEventListener('click', async e => {
    e.target.disabled = true;
    try { const r = await api('/settings/razorpay-test', { method: 'POST' }); toast(`Razorpay connected (${r.mode} mode)`); } catch (er) { fail(er); }
    e.target.disabled = false;
  });
  $('#bk-now')?.addEventListener('click', async e => {
    e.target.disabled = true;
    try { const r = await api('/backups', { method: 'POST' }); toast(r.extra_error ? `Backed up, but: ${r.extra_error}` : `Backed up (${mb(r.size)})`, !!r.extra_error); go(); }
    catch (er) { fail(er); e.target.disabled = false; }
  });
  main.onclick = async e => {
    const b = e.target.closest('[data-cdel]');
    if (!b) return;
    try { await api(`/closures/${b.closest('[data-cid]').dataset.cid}`, { method: 'DELETE' }); go(); } catch (er) { fail(er); }
  };
};

// ---------- Outlets ----------
const outletName = id => S.outlets?.find(o => o.id === Number(id))?.name || '';
const kitchens = () => (S.outlets || []).filter(o => o.kind === 'kitchen' && o.active);
function switchOutlet() {
  if (!S.canSwitchOutlet) return toast(`You work at ${outletName(S.outletId)}`);
  const m = modal({ title: 'Work at', body: `<div class="chips">${S.outlets.filter(o => o.active).map(o => `<button class="btn ${o.id === S.outletId ? 'primary' : ''}" data-oid="${o.id}">${o.kind === 'kitchen' ? '🏭' : '🏬'} ${esc(o.name)}</button>`).join(' ')}</div>
    <p class="small muted">Sales, stock, the cash drawer and Start / End of Day all follow the outlet you work at.</p>` });
  m.el.addEventListener('click', async e => {
    const b = e.target.closest('[data-oid]'); if (!b) return;
    try { S.user = (await api('/auth/outlet', { method: 'POST', body: { outlet_id: Number(b.dataset.oid) } })).user; m.close(); await loadBase(); await refreshDay(); paintUserBox(); paintNav(); toast(`Now at ${outletName(S.outletId)}`); route(); } catch (er) { fail(er); }
  });
}
const outletSelect = (id, val, { blank = '', only } = {}) => `<select id="${id}">${blank ? `<option value="">${esc(blank)}</option>` : ''}${(S.outlets || []).filter(o => o.active && (!only || only(o)))
  .map(o => `<option value="${o.id}" ${Number(val) === o.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select>`;

let outletTab = 'list', menuOutlet = null;
views.outlets = async (main, [sub] = []) => {
  outletTab = sub || outletTab;
  const head = `<div class="toolbar"><h1>Outlets</h1><div class="tabs">
    ${[['list', 'Outlets'], ['menu', 'Menu & prices'], ['slots', 'Dispatch slots']].map(([k, l]) => `<a class="tab ${outletTab === k ? 'active' : ''}" href="#/outlets/${k}">${l}</a>`).join('')}</div></div>`;
  if (outletTab === 'menu') return outletMenu(main, head);
  if (outletTab === 'slots') return dispatchSlots(main, head);
  const { outlets } = await api('/outlets');
  main.innerHTML = `${head}
    <div class="toolbar"><span class="grow muted small">Each outlet has its own stock, cash drawer, Start / End of Day and menu. A central kitchen makes stock for the shops it supplies, against their indents.</span>
      ${can('admin') ? '<button class="btn primary" id="ol-new">+ Add outlet</button>' : ''}</div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>Outlet</th><th>Type</th><th>Supplied by</th><th>Online pickup</th><th></th></tr></thead><tbody>
      ${outlets.map(o => `<tr class="${o.active ? '' : 'inactive'}" data-oid="${o.id}"><td><strong>${esc(o.name)}</strong> ${o.code ? `<span class="muted small">${esc(o.code)}</span>` : ''}${o.active ? '' : ' <span class="badge">Inactive</span>'}
        <div class="small muted">${esc([o.address, o.phone].filter(Boolean).join(' · '))}</div></td>
        <td>${o.kind === 'kitchen' ? '🏭 Central kitchen' : '🏬 Shop'}</td><td>${esc(o.kitchen || '—')}</td><td>${o.kind === 'shop' && o.online_pickup ? 'Yes' : '—'}</td>
        <td class="right">${can('admin') ? '<button class="btn sm" data-edit>Edit</button>' : ''}</td></tr>`).join('')}
    </tbody></table></div>`;
  const go = () => views.outlets(main, ['list']);
  const edit = o => {
    const m = modal({ title: o.id ? `Edit ${o.name}` : 'Add outlet', body: `<div class="form">
      <label class="field">Name<input id="oe-name" value="${esc(o.name || '')}"></label><label class="field">Short code (in bill numbers)<input id="oe-code" maxlength="8" value="${esc(o.code || '')}"></label>
      <label class="field">Type<select id="oe-kind"><option value="shop">Shop</option><option value="kitchen" ${o.kind === 'kitchen' ? 'selected' : ''}>Central kitchen</option></select></label>
      <label class="field">Supplied by${outletSelect('oe-sup', o.supplied_by, { blank: '— none —', only: x => x.kind === 'kitchen' && x.id !== o.id })}</label>
      <label class="field full">Address<input id="oe-addr" value="${esc(o.address || '')}"></label><label class="field">Phone<input id="oe-phone" value="${esc(o.phone || '')}"></label>
      <label class="check"><input type="checkbox" id="oe-pick" ${o.online_pickup !== 0 ? 'checked' : ''}> Pickup point in the online shop</label>
      ${o.id ? `<label class="check"><input type="checkbox" id="oe-active" ${o.active ? 'checked' : ''}> Active</label>` : ''}</div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="oe-save">Save</button>' });
    $('#oe-save', m.el).onclick = async () => {
      const body = { name: $('#oe-name', m.el).value, code: $('#oe-code', m.el).value, kind: $('#oe-kind', m.el).value, supplied_by: $('#oe-sup', m.el).value || null,
        address: $('#oe-addr', m.el).value, phone: $('#oe-phone', m.el).value, online_pickup: $('#oe-pick', m.el).checked, active: o.id ? $('#oe-active', m.el).checked : true };
      try { await api(o.id ? `/outlets/${o.id}` : '/outlets', { method: o.id ? 'PUT' : 'POST', body }); m.close(); toast('Saved'); await loadBase(); paintUserBox(); go(); } catch (e) { fail(e); }
    };
  };
  $('#ol-new')?.addEventListener('click', () => edit({ kind: 'shop', active: 1 }));
  main.onclick = e => { const b = e.target.closest('[data-edit]'); if (b) edit(outlets.find(o => o.id === Number(b.closest('[data-oid]').dataset.oid))); };
};

async function outletMenu(main, head) {
  menuOutlet = menuOutlet || S.outletId;
  const rows = await api(`/outlets/${menuOutlet}/menu`);
  const cats = [...new Set(rows.map(r => r.category))];
  main.innerHTML = `${head}
    <div class="toolbar"><label class="field">Outlet${outletSelect('om-outlet', menuOutlet)}</label><span class="grow"></span>
      <button class="btn" id="om-copy">Copy this menu to…</button><button class="btn" id="om-bulk">Change prices…</button><button class="btn primary" id="om-save">Save</button></div>
    <p class="small muted">Untick what this outlet doesn't sell. Leave the price empty to use the normal price. <strong>Par</strong> is the stock to hold at the start of a day; indents suggest the difference.</p>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>Sell</th><th>Product</th><th class="num">Normal price</th><th class="num">Price here</th><th class="num">Par stock</th><th class="num">In stock</th></tr></thead><tbody>
      ${cats.map(c => `<tr class="cat-row"><td colspan="6">${esc(c)}</td></tr>` + rows.filter(r => r.category === c).map(r => `<tr data-pid="${r.id}">
        <td><input type="checkbox" data-m="active" ${r.active ? 'checked' : ''}></td><td>${esc(r.name)}</td><td class="num">${money(r.base_price)}</td>
        <td class="num">${r.kind === 'sized' ? '<span class="muted small">by variation</span>' : `<input type="number" min="0" step="1" data-m="price" value="${esc(r.price ?? '')}" placeholder="${esc(r.base_price)}" style="width:90px">`}</td>
        <td class="num">${r.kind === 'bundle' || !r.track_stock ? '<span class="muted">—</span>' : `<input type="number" min="0" step="1" data-m="par" value="${esc(r.par ?? '')}" style="width:80px">`}</td>
        <td class="num">${r.track_stock ? r.stock : ''}</td></tr>`).join('')).join('')}
    </tbody></table></div>`;
  const go = () => outletMenu(main, head);
  $('#om-outlet').onchange = e => { menuOutlet = Number(e.target.value); go(); };
  $('#om-save').onclick = async () => {
    const items = $$('tr[data-pid]', main).map(tr => ({ product_id: Number(tr.dataset.pid), active: $('[data-m=active]', tr).checked,
      price: $('[data-m=price]', tr).value, par: $('[data-m=par]', tr)?.value ?? '' }));
    try { await api(`/outlets/${menuOutlet}/menu`, { method: 'PUT', body: { items } }); toast('Menu saved'); await loadBase(); go(); } catch (e) { fail(e); }
  };
  $('#om-copy').onclick = () => {
    const m = modal({ title: `Copy ${outletName(menuOutlet)}'s menu`, body: `<p>Replaces what the chosen outlets sell, their prices and par stock with ${esc(outletName(menuOutlet))}'s.</p>
      <div class="chips">${S.outlets.filter(o => o.active && o.id !== menuOutlet).map(o => `<label class="check chip"><input type="checkbox" data-to="${o.id}"> ${esc(o.name)}</label>`).join('')}</div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="cm-go">Copy</button>' });
    $('#cm-go', m.el).onclick = async () => {
      try { const r = await api(`/outlets/${menuOutlet}/copy-menu`, { method: 'POST', body: { to: $$('[data-to]:checked', m.el).map(i => Number(i.dataset.to)) } }); m.close(); toast(`Copied to ${r.copied_to} outlet${r.copied_to > 1 ? 's' : ''}`); } catch (e) { fail(e); }
    };
  };
  $('#om-bulk').onclick = () => {
    const m = modal({ title: 'Change prices', body: `<div class="form">
      <div class="field full">At<div class="chips">${S.outlets.filter(o => o.active).map(o => `<label class="check chip"><input type="checkbox" data-po="${o.id}" ${o.id === menuOutlet ? 'checked' : ''}> ${esc(o.name)}</label>`).join('')}</div></div>
      <label class="field">Products<select id="bp-cat"><option value="">All categories</option>${cats.map(c => `<option>${esc(c)}</option>`).join('')}</select></label>
      <label class="field">Change<select id="bp-mode"><option value="pct">By %</option><option value="amount">By amount (₹)</option></select></label>
      <label class="field">Value<input id="bp-val" type="number" step="0.5" placeholder="e.g. 10 or -5"></label>
      <label class="field">Round to<select id="bp-round"><option value="1">₹1</option><option value="5">₹5</option><option value="10">₹10</option></select></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="bp-go">Apply</button>' });
    $('#bp-go', m.el).onclick = async () => {
      const body = { outlet_ids: $$('[data-po]:checked', m.el).map(i => Number(i.dataset.po)), category: $('#bp-cat', m.el).value, mode: $('#bp-mode', m.el).value,
        value: Number($('#bp-val', m.el).value), round: Number($('#bp-round', m.el).value) };
      try { const r = await api('/outlets/prices', { method: 'POST', body }); m.close(); toast(`Updated ${r.updated} prices`); go(); } catch (e) { fail(e); }
    };
  };
}

async function dispatchSlots(main, head) {
  const slots = await api('/dispatch-slots');
  const ks = kitchens();
  main.innerHTML = `${head}
    <div class="toolbar"><span class="grow muted small">A dispatch slot is a run from a central kitchen, e.g. "Morning run, leaves 06:00". Indents for it close at the cut-off, e.g. 20:00 the day before; later changes need a manager.</span>
      ${ks.length ? '<button class="btn primary" id="ds-new">+ Add slot</button>' : ''}</div>
    ${ks.length ? `<div class="card table-wrap" style="padding:0"><table><thead><tr><th>Kitchen</th><th>Slot</th><th>Leaves at</th><th>Indents close</th><th></th></tr></thead><tbody>
      ${slots.map(s => `<tr class="${s.active ? '' : 'inactive'}" data-sid="${s.id}"><td>${esc(s.kitchen)}</td><td><strong>${esc(s.name)}</strong></td><td>${esc(s.dispatch_time || '—')}</td>
        <td>${esc(s.cutoff_time)} ${s.cutoff_days ? (s.cutoff_days === 1 ? 'the day before' : `${s.cutoff_days} days before`) : 'the same day'}</td><td class="right"><button class="btn sm" data-edit>Edit</button></td></tr>`).join('')
        || '<tr><td colspan="5" class="muted">No slots yet</td></tr>'}</tbody></table></div>` : '<div class="card empty">Add a central kitchen on the Outlets tab first.</div>'}`;
  const go = () => dispatchSlots(main, head);
  const edit = s => {
    const m = modal({ title: s.id ? 'Edit slot' : 'Add dispatch slot', body: `<div class="form">
      <label class="field">Kitchen${outletSelect('sl-k', s.kitchen_id || ks[0]?.id, { only: o => o.kind === 'kitchen' })}</label>
      <label class="field">Name<input id="sl-name" value="${esc(s.name || '')}" placeholder="Morning run"></label>
      <label class="field">Leaves at<input id="sl-dt" type="time" value="${esc(s.dispatch_time || '06:00')}"></label>
      <label class="field">Indents close at<input id="sl-ct" type="time" value="${esc(s.cutoff_time || '20:00')}"></label>
      <label class="field">…how many days before<input id="sl-cd" type="number" min="0" max="7" value="${esc(s.cutoff_days ?? 1)}"></label>
      ${s.id ? `<label class="check"><input type="checkbox" id="sl-act" ${s.active ? 'checked' : ''}> Active</label>` : ''}</div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="sl-save">Save</button>' });
    $('#sl-save', m.el).onclick = async () => {
      const body = { kitchen_id: $('#sl-k', m.el).value, name: $('#sl-name', m.el).value, dispatch_time: $('#sl-dt', m.el).value, cutoff_time: $('#sl-ct', m.el).value,
        cutoff_days: $('#sl-cd', m.el).value, active: s.id ? $('#sl-act', m.el).checked : true };
      try { await api(s.id ? `/dispatch-slots/${s.id}` : '/dispatch-slots', { method: s.id ? 'PUT' : 'POST', body }); m.close(); toast('Saved'); go(); } catch (e) { fail(e); }
    };
  };
  $('#ds-new')?.addEventListener('click', () => edit({}));
  main.onclick = e => { const b = e.target.closest('[data-edit]'); if (b) edit(slots.find(s => s.id === Number(b.closest('[data-sid]').dataset.sid))); };
}

// ----- Indents: shops ask the kitchen; the kitchen dispatches; the shop receives -----
const INDENT_STATUS = { draft: 'Draft', submitted: 'Sent to kitchen', dispatched: 'On its way', received: 'Received', cancelled: 'Cancelled' };
let kitchenDate = null;
views.indents = async main => {
  const here = S.outlets.find(o => o.id === S.outletId);
  if (here?.kind === 'kitchen') { main.innerHTML = '<div class="card empty">The kitchen’s indents are in the dashboard, under Production module → Finished goods.</div>'; return; }
  const list = await api('/indents');
  main.innerHTML = `<div class="toolbar"><h1>Indents · ${esc(here?.name || '')}</h1><span class="grow muted small">${here?.supplied_by ? `Supplied by ${esc(outletName(here.supplied_by))}` : 'Not supplied by a kitchen — set that under Outlets'}</span>
      ${here?.supplied_by ? '<button class="btn primary" id="in-new">+ New indent</button>' : ''}</div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>#</th><th>For</th><th>Slot</th><th>Status</th><th>Items</th><th></th></tr></thead><tbody>
      ${list.map(i => `<tr data-iid="${i.id}"><td>${i.id}</td><td>${esc(fmtDate(i.date))}</td><td>${esc(i.slot || '')}${i.cutoff ? `<div class="small muted">closes ${esc(fmtDateTime(i.cutoff))}</div>` : ''}</td>
        <td><span class="badge ${i.status === 'received' ? 'paid' : i.status === 'cancelled' ? 'cancelled' : 'open'}">${INDENT_STATUS[i.status]}</span>${i.late_ok_by ? ` <span class="small muted">late, OK'd by ${esc(i.late_ok_by)}</span>` : ''}</td>
        <td class="small">${i.items.map(x => `${x.qty_received ?? x.qty_dispatched ?? x.qty_requested}× ${esc(x.name)}`).join(', ')}</td>
        <td class="right nowrap">${['draft', 'submitted'].includes(i.status) ? '<button class="btn sm" data-ed>Edit</button> <button class="btn sm danger" data-cx>Cancel</button>' : ''}${i.status === 'dispatched' ? '<button class="btn sm primary" data-rx>Receive</button>' : ''}</td></tr>`).join('')
        || '<tr><td colspan="6" class="muted">No indents yet</td></tr>'}</tbody></table></div>`;
  const go = () => views.indents(main);
  $('#in-new')?.addEventListener('click', () => indentEditor(null, go));
  main.onclick = async e => {
    const tr = e.target.closest('[data-iid]'); if (!tr) return;
    const i = list.find(x => x.id === Number(tr.dataset.iid));
    try {
      if (e.target.closest('[data-ed]')) return indentEditor(i, go);
      if (e.target.closest('[data-cx]')) { if (await confirmBox(`Cancel indent #${i.id}?`, 'Cancel indent', true)) { await api(`/indents/${i.id}/cancel`, { method: 'POST' }); go(); } return; }
      if (e.target.closest('[data-rx]')) return indentQty(i, 'receive', go);
    } catch (er) { fail(er); }
  };
};

async function indentEditor(i, after) {
  const here = S.outlets.find(o => o.id === S.outletId);
  const slots = (await api(`/dispatch-slots?kitchen=${here.supplied_by}`)).filter(s => s.active);
  if (!slots.length) return toast('The kitchen has no dispatch slots yet — add one under Outlets → Dispatch slots', true);
  const date = i?.date || addDays(todayStr(), 1);
  const m = modal({ title: i ? `Indent #${i.id}` : 'New indent', xl: true, body: `<div class="form">
      <label class="field">For<input type="date" id="ie-date" value="${date}" min="${todayStr()}" ${i ? 'disabled' : ''}></label>
      <label class="field">Slot<select id="ie-slot" ${i ? 'disabled' : ''}>${slots.map(s => `<option value="${s.id}" ${i?.slot_id === s.id ? 'selected' : ''}>${esc(s.name)} · closes ${esc(s.cutoff_time)}${s.cutoff_days ? ` −${s.cutoff_days}d` : ''}</option>`).join('')}</select></label>
      <label class="field full">Note<input id="ie-note" value="${esc(i?.note || '')}"></label></div>
    <div id="ie-items" class="table-wrap" style="max-height:55vh;margin-top:10px"></div>`,
    foot: `<button class="btn" data-close>Close</button>${!i || i.status === 'draft' ? '<button class="btn" id="ie-draft">Save draft</button>' : ''}<button class="btn primary" id="ie-send">${i?.status === 'submitted' ? 'Save changes' : 'Send to kitchen'}</button>` });
  const load = async () => {
    const sug = await api(`/indents/suggest?date=${$('#ie-date', m.el).value}&except=${i?.id || 0}`);
    const have = new Map((i?.items || []).map(x => [x.product_id, x.qty_requested]));
    $('#ie-items', m.el).innerHTML = `<table><thead><tr><th>Product</th><th class="num">Par</th><th class="num">In stock</th><th class="num">Already asked</th><th class="num">Ask for</th></tr></thead><tbody>
      ${sug.map(x => `<tr data-pid="${x.product_id}"><td>${esc(x.name)} <span class="muted small">${esc(x.category)}</span></td><td class="num">${x.par ?? '—'}</td><td class="num">${x.stock}</td><td class="num">${x.asked || ''}</td>
        <td class="num"><input type="number" min="0" step="1" style="width:80px" value="${have.has(x.product_id) ? have.get(x.product_id) : x.suggested || ''}"></td></tr>`).join('')}</tbody></table>`;
  };
  $('#ie-date', m.el).onchange = load;
  await load();
  const save = async submit => {
    const items = $$('#ie-items tr[data-pid]', m.el).map(tr => ({ product_id: Number(tr.dataset.pid), qty: Number($('input', tr).value) || 0 })).filter(x => x.qty > 0);
    const body = { date: $('#ie-date', m.el).value, slot_id: Number($('#ie-slot', m.el).value), note: $('#ie-note', m.el).value, items, submit };
    try { await api(i ? `/indents/${i.id}` : '/indents', { method: i ? 'PUT' : 'POST', body }); m.close(); toast(submit ? 'Sent to the kitchen' : 'Draft saved'); after(); } catch (e) { fail(e); }
  };
  $('#ie-draft', m.el)?.addEventListener('click', () => save(false));
  $('#ie-send', m.el).onclick = () => save(true);
}

// Dispatch (kitchen) or receive (shop): quantities start at what was asked for / sent.
function indentQty(i, action, after) {
  const base = x => (action === 'dispatch' ? x.qty_requested : x.qty_dispatched ?? 0);
  const m = modal({ title: `${action === 'dispatch' ? 'Dispatch' : 'Receive'} indent #${i.id} · ${i.outlet}`, wide: true,
    body: `<p class="small muted">${action === 'dispatch' ? 'Enter what is actually going in the van.' : 'Count what arrived. Any difference stays on record.'}</p>
      <table><thead><tr><th>Product</th><th class="num">Asked</th>${action === 'receive' ? '<th class="num">Sent</th>' : ''}<th class="num">${action === 'dispatch' ? 'Sending' : 'Received'}</th></tr></thead><tbody>
      ${i.items.map(x => `<tr data-pid="${x.product_id}"><td>${esc(x.name)}</td><td class="num">${x.qty_requested}</td>${action === 'receive' ? `<td class="num">${x.qty_dispatched ?? 0}</td>` : ''}
        <td class="num"><input type="number" min="0" step="1" style="width:80px" value="${base(x)}"></td></tr>`).join('')}</tbody></table>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="iq-go">${action === 'dispatch' ? 'Dispatch' : 'Receive into stock'}</button>` });
  $('#iq-go', m.el).onclick = async () => {
    const items = $$('tr[data-pid]', m.el).map(tr => ({ product_id: Number(tr.dataset.pid), qty: Number($('input', tr).value) || 0 }));
    try { await api(`/indents/${i.id}/${action}`, { method: 'POST', body: { items } }); m.close(); toast(action === 'dispatch' ? 'Dispatched' : 'Received into stock'); after(); } catch (e) { fail(e); }
  };
}

// R58: finished goods sent without a shop asking; the shop's supervisor counts them in like any indent.
async function sendFinished(after) {
  const prods = (await api('/products')).filter(p => p.track_stock && p.kind !== 'bundle');
  const shops = S.outlets.filter(o => o.active && o.id !== S.outletId && o.kind !== 'kitchen');
  if (!shops.length) return toast('There is no shop to send to', true);
  const m = modal({ title: 'Send finished goods', wide: true, body: `<div class="form"><label class="field">To<select id="sf-to">${shops.map(o => `<option value="${o.id}">${esc(o.name)}</option>`).join('')}</select></label>
      <label class="field full">Note<input id="sf-note" maxlength="200"></label></div>
      <div class="table-wrap" style="max-height:55vh;margin-top:10px"><table><thead><tr><th>Product</th><th class="num">In stock</th><th class="num">Sending</th></tr></thead><tbody>
      ${prods.map(p => `<tr><td>${esc(p.name)}</td><td class="num">${p.stock}</td><td class="num"><input type="number" min="0" step="1" data-send="${p.id}" style="width:80px"></td></tr>`).join('')}</tbody></table></div>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="sf-go">Send</button>' });
  $('#sf-go', m.el).onclick = async () => {
    const items = $$('[data-send]', m.el).map(i => ({ product_id: Number(i.dataset.send), qty: Number(i.value) || 0 })).filter(i => i.qty > 0);
    try { await api('/kitchen/send', { method: 'POST', body: { to_outlet: Number($('#sf-to', m.el).value), note: $('#sf-note', m.el).value, items } }); m.close(); toast('Sent. The shop counts it on receipt'); after(); } catch (e) { fail(e); }
  };
}
// Production module: indents from the shops and what the kitchen sends. It works from the kitchen, so anyone elsewhere is offered it.
views.finished = async main => {
  const kitchens = S.outlets.filter(o => o.active && o.kind === 'kitchen');
  if (atKitchen() || !kitchens.length) return kitchenView(main);
  main.innerHTML = `<div class="toolbar"><h1>🏭 Finished goods</h1></div><div class="card notice">This screen works from the kitchen. ${kitchens.map(o => `<button class="btn sm primary" data-kit="${o.id}">Switch to ${esc(o.name)}</button>`).join(' ')}</div>`;
  main.onclick = async e => {
    const b = e.target.closest('[data-kit]');
    if (!b) return;
    try { await api('/auth/outlet', { method: 'POST', body: { outlet_id: Number(b.dataset.kit) } }); location.reload(); } catch (er) { fail(er); }
  };
};
async function kitchenView(main) {
  kitchenDate = kitchenDate || addDays(todayStr(), 1);
  const d = await api(`/kitchen/indents?date=${kitchenDate}`);
  const bySlot = new Map();
  for (const i of d.indents) (bySlot.get(i.slot || 'No slot') || bySlot.set(i.slot || 'No slot', []).get(i.slot || 'No slot')).push(i);
  main.innerHTML = `<div class="toolbar"><h1>🏭 Kitchen indents</h1><input type="date" id="kv-date" value="${kitchenDate}"><span class="grow"></span><a class="btn" href="#/production">Bake list</a>
      ${can('production') ? '<button class="btn" id="kv-bake">➕ Add baked stock</button><button class="btn primary" id="kv-send">🚛 Send without an indent</button>' : ''}</div>
    <div class="grid g2">
      <div class="card"><h2>To make for ${esc(fmtDate(kitchenDate))}</h2>${d.totals.length ? `<table class="small"><thead><tr><th>Product</th><th class="num">Asked</th><th class="num">Sent</th></tr></thead><tbody>
        ${d.totals.map(t => `<tr><td>${esc(t.name)}</td><td class="num"><strong>${t.requested}</strong></td><td class="num">${t.dispatched || ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No indents for this day yet.</p>'}</div>
      <div>${[...bySlot.entries()].map(([slot, list]) => `<div class="card" style="margin-bottom:12px"><h2>${esc(slot)}</h2>
        ${list.map(i => `<div class="row" data-iid="${i.id}" style="justify-content:space-between;border-top:1px solid var(--line);padding:8px 0">
          <div><strong>${esc(i.outlet)}</strong> <span class="badge ${i.status === 'received' ? 'paid' : 'open'}">${INDENT_STATUS[i.status]}</span>
            <div class="small muted">${i.items.map(x => `${x.qty_dispatched ?? x.qty_requested}× ${esc(x.name)}${x.qty_received != null && x.qty_received !== x.qty_dispatched ? ` (got ${x.qty_received})` : ''}`).join(', ')}</div></div>
          ${i.status === 'submitted' && can('production') ? '<button class="btn sm primary" data-dx>Dispatch</button>' : ''}</div>`).join('')}</div>`).join('') || '<div class="card empty">Nothing to dispatch.</div>'}</div>
    </div>`;
  const go = () => kitchenView(main);
  $('#kv-date').onchange = e => { kitchenDate = e.target.value; go(); };
  $('#kv-bake')?.addEventListener('click', () => bakeDialog(go));
  $('#kv-send')?.addEventListener('click', () => sendFinished(go));
  main.onclick = e => { const b = e.target.closest('[data-dx]'); if (b) indentQty(d.indents.find(x => x.id === Number(b.closest('[data-iid]').dataset.iid)), 'dispatch', go); };
}

// ---------- Business day: banner, Start of Day, End of Day ----------
async function refreshDay() {
  try { S.day = await api('/day', { approve: false }); } catch { return; }
  const el = $('#day-bar');
  if (!el) return;
  const d = S.day, day = d.day;
  const bar = (cls, html) => `<div class="day-banner ${cls}">${html}</div>`;
  if (d.mode === 'start') {
    el.innerHTML = bar('blocked', `☀️ <strong>The day hasn't been started.</strong> <span class="grow">Sales and payments are locked until Start of Day.${has('day.start') ? '' : ' The <strong>cashier</strong> (or a manager) signs in and starts it.'}</span>
      ${has('day.start') ? '<a class="btn sm primary" href="#/sod">Start of Day</a>' : ''}`);
  } else if (d.mode === 'unclosed') {
    el.innerHTML = bar('blocked', `🌙 <strong>${esc(fmtDate(day.date))} hasn't been closed.</strong> <span class="grow">${day.status === 'closing'
      ? `${esc(day.prepared_by)} prepared it — finance must approve it before anything can be sold.` : 'Nothing can be sold until its End of Day is done.'}</span>
      ${can('sell') ? '<a class="btn sm primary" href="#/eod">End of Day</a>' : ''}`);
  } else if (d.mode === 'late') {
    const lateTxt = d.late?.count ? ` ${d.late.count} late payment${d.late.count > 1 ? 's' : ''} so far (${money(d.late.total)}).` : '';
    el.innerHTML = bar('late', day.status === 'closing'
      ? `⏳ <strong>End of Day prepared by ${esc(day.prepared_by)}</strong> <span class="grow">— waiting for finance. Sales now are late sales.${lateTxt}</span>
         ${can('oversee') ? '<a class="btn sm primary" href="#/eod">Review &amp; approve</a>' : ''}`
      : `🌙 <strong>Day closed</strong> by ${esc(day.closed_by)} at ${esc(timeOf(day.closed_at))}. <span class="grow">Sales now are recorded as late sales of ${esc(fmtDate(day.date))}.${lateTxt}</span>`);
  } else el.innerHTML = '';
}
// A role finance changes from the dashboard reaches an open till without a new sign-in (R38).
async function refreshMe() {
  const u = await api('/auth/me', { approve: false }).catch(() => null);
  if (!u || !S.user || JSON.stringify(u.rights) === JSON.stringify(S.user.rights)) return;
  const collecting = u.rights.includes('bill.collect') && !S.user.rights.includes('bill.collect');
  S.user = u; paintUserBox(); paintNav();
  toast(collecting ? 'You can now collect payments at this till' : 'Your role was changed');
}
setInterval(() => { if (S.user) { refreshDay(); refreshMe(); } }, 60_000);

// ----- Start of Day -----
views.sod = async main => {
  const [info, st] = await Promise.all([api('/day'), api('/day/start')]);
  S.day = info;
  if (!info.can_start) {
    main.innerHTML = `<div class="toolbar"><h1>Start of Day</h1></div><div class="card">${info.mode === 'unclosed'
      ? `<p>${esc(fmtDate(info.day.date))} hasn't been closed yet. Finish its End of Day first.</p><a class="btn primary" href="#/eod">End of Day</a>`
      : `<p>${esc(fmtDate(info.day.date))} was started by <strong>${esc(info.day.opened_by)}</strong> at ${esc(timeOf(info.day.opened_at))}.</p>
         ${info.mode === 'late' ? '<p class="muted">It has been closed; the next day can be started tomorrow.</p>' : ''}<a class="btn" href="#/today">Back to Today</a>`}</div>`;
    return;
  }
  const late = st.late, last = st.last;
  main.innerHTML = `
    <div class="toolbar"><h1>☀️ Start of Day · ${esc(fmtDate(info.today))}${S.multi ? ` · ${esc(outletName(S.outletId))}` : ''}</h1></div>
    <div class="grid g2">
      <div class="card eod-step"><h2>1. The last day</h2>
        ${last ? `<p>${esc(fmtDate(last.date))} was closed by <strong>${esc(last.closed_by)}</strong> at ${esc(fmtDateTime(last.closed_at))}, prepared by ${esc(last.prepared_by)}.</p>
          <a class="btn sm" href="#/eod/${last.date}">Its End of Day report</a>` : '<p>This is the first business day.</p>'}
        ${late?.count ? `<div class="card notice" style="margin-top:12px"><div><strong>${late.count} late payment${late.count > 1 ? 's' : ''} after the close: ${money(late.total)}</strong>
            <div class="small muted">${Object.entries(late.by_method).map(([m, v]) => `${m.toUpperCase()} ${money(v)}`).join(' · ')}</div>
            <label class="check" style="margin-top:6px"><input type="checkbox" id="sd-ack"> I've checked the late sales${late.cash ? ` and the late cash (${money(late.cash)}) is with the takings` : ''}</label></div></div>` : ''}
      </div>
      <div class="card eod-step"><h2>2. Cash drawer</h2>
        ${st.drawer_open ? '<p>A drawer is already open.</p>' : `<label class="field">Opening float (cash in the drawer now)<input id="sd-float" type="number" min="0" step="1" value="2000"></label>`}
      </div>
    </div>
    <div class="card eod-step"><h2>3. This morning's bake <span class="muted small">optional — more can be added later from Production</span></h2>
      ${st.products.length ? `<table><thead><tr><th>Product</th><th>Category</th><th class="num">Carried over</th><th class="num">Baked now</th></tr></thead><tbody>
        ${st.products.map(p => `<tr><td>${esc(p.name)}</td><td class="muted">${esc(p.category)}</td><td class="num">${p.stock}</td>
          <td class="num"><input type="number" min="0" step="1" data-bake="${p.id}"></td></tr>`).join('')}</tbody></table>` : '<p class="muted">No stock-tracked products.</p>'}
    </div>
    <div class="toolbar"><span class="grow"></span><button class="btn primary big" id="sd-go">Start the day</button></div>`;
  $('#sd-go').onclick = async () => {
    const body = { opening_float: st.drawer_open ? 0 : Number($('#sd-float').value || 0), late_ack: $('#sd-ack')?.checked || false,
      baked: $$('[data-bake]', main).map(i => ({ product_id: Number(i.dataset.bake), qty: Number(i.value) || 0 })).filter(b => b.qty > 0) };
    try {
      await api('/day/start', { method: 'POST', body });
      await Promise.all([refreshDay(), loadBase()]);
      toast('Good morning — the day is open');
      location.hash = '#/today';
    } catch (e) { fail(e); }
  };
};

// ----- End of Day -----
let eodDraft = { left: {} };
views.eod = async (main, [date] = []) => {
  const info = await api('/day');
  S.day = info;
  const cur = info.day;
  if (date && (!cur || date !== cur.date || cur.status === 'closed')) return eodReportView(main, date);
  if (!cur) { main.innerHTML = `<div class="toolbar"><h1>End of Day</h1></div><div class="empty card">No business day yet. <a href="#/sod">Start the day</a>.</div>`; return; }
  if (cur.status === 'closing') return eodReview(main, cur);
  if (cur.status === 'closed') return eodReportView(main, cur.date);
  return eodWizard(main);
};

async function eodWizard(main) {
  const sh = await api('/day/eod');
  const d = sh.day, dr = eodDraft;
  if (dr.date !== d.date) eodDraft = Object.assign(dr, { date: d.date, left: {}, upi: '', card: '', rnote: '', note: '' });
  const state = ok => `<span class="state ${ok ? 'ok' : 'todo'}">${ok ? 'Done' : 'To do'}</span>`;
  const sys = m => sh.payments.byMethod[m] || 0;
  const reasons = sh.waste_reasons;
  const leftOf = p => dr.left[p.id] || (dr.left[p.id] = { counted: '', waste: '', reason: '', staff: '' });
  main.innerHTML = `
    <div class="toolbar"><h1>🌙 End of Day · ${esc(fmtDate(d.date))}${S.multi ? ` · ${esc(outletName(S.outletId))}` : ''}</h1><span class="grow muted small">Opened by ${esc(d.opened_by || '—')} at ${esc(timeOf(d.opened_at))}</span>
      <a class="btn" href="#/eod/history">Past days</a></div>
    ${d.status === 'open' && sh.maker_checker ? '<p class="small muted">You count and prepare the close; finance then approves it with their PIN.</p>' : ''}

    <div class="card eod-step"><h2>1. Orders still due ${state(!sh.due.length)}</h2>
      ${sh.due.length ? `<p class="small muted">Hand each one over, move it to another day, or mark a no-show (keeps the deposit; needs a supervisor).</p>
        <table><thead><tr><th>Order</th><th>Customer</th><th>Due</th><th>Items</th><th class="num">Balance</th><th></th></tr></thead><tbody>
        ${sh.due.map(o => `<tr data-oid="${o.id}"><td>#${o.id} ${badge(o.status)}</td><td>${esc(o.customer_name || '')}<div class="small muted">${esc(o.customer_phone || '')}</div></td>
          <td>${esc(fmtDate(o.pickup_date))} ${esc(o.pickup_window || '')}</td><td class="small">${esc(o.summary || '')}</td><td class="num">${money(balanceOf(o))}</td>
          <td class="right nowrap"><button class="btn sm primary" data-ho>Complete order</button> <button class="btn sm" data-mv>Move to tomorrow</button> <button class="btn sm danger" data-ns>No-show</button></td></tr>`).join('')}
        </tbody></table>` : '<p>Everything due has been completed or moved.</p>'}
      ${sh.quotes_due ? `<p class="small muted">${sh.quotes_due} unconfirmed quote${sh.quotes_due > 1 ? 's were' : ' was'} due; quotes don't block the close.</p>` : ''}
    </div>

    <div class="card eod-step"><h2>2. Cash drawer ${state(!sh.drawer_open)}</h2>
      ${sh.drawer_open ? `<p>The drawer is open — cash in it should be <strong>${money(sh.drawer_open.cash.expected)}</strong>. Count it and print the Z report.</p>
        <button class="btn primary" id="eo-count">Count &amp; close drawer</button>`
      : sh.drawers.length ? `<table class="small"><tbody>${sh.drawers.map(z => `<tr><td>Drawer #${z.id}</td><td>expected ${money(z.expected)}</td><td>counted ${money(z.counted)}</td>
          <td class="${Math.abs(z.difference || 0) > 0.009 ? 'diff-bad' : 'diff-ok'}">${z.difference ? `${z.difference > 0 ? 'over' : 'short'} ${money(Math.abs(z.difference))}` : 'exact'}</td></tr>`).join('')}</tbody></table>`
      : '<p class="muted">No drawer was used today.</p>'}
    </div>

    <div class="card eod-step"><h2>3. UPI and card check <span id="rc-state"></span></h2>
      <p class="small muted">Enter today's totals from the UPI app or bank statement and from the card machine's settlement slip.</p>
      <table><thead><tr><th>Method</th><th class="num">Till says</th><th class="num">Bank / machine says</th><th class="num">Difference</th></tr></thead><tbody>
        ${['upi', 'card'].map(m => `<tr><td>${m.toUpperCase()}</td><td class="num">${money(sys(m))}</td>
          <td class="num"><input type="number" min="0" step="0.01" data-k="${m}" value="${esc(dr[m])}"></td><td class="num" id="rc-${m}"></td></tr>`).join('')}
        <tr><td>Cash</td><td class="num">${money(sys('cash'))}</td><td colspan="2" class="small muted">Checked by the drawer count</td></tr>
      </tbody></table>
      <label class="field full" style="margin-top:8px">Note (needed if anything differs)<input data-k="rnote" value="${esc(dr.rnote)}" placeholder="e.g. ₹200 UPI arrived after 10 pm, will show tomorrow"></label>
    </div>

    <div class="card eod-step"><h2>4. Leftovers and waste <span id="lf-state"></span></h2>
      ${sh.products.length ? `<p class="small muted">Count what's left of each item. Whatever isn't waste or staff use is carried over to tomorrow.
        <button class="btn sm" id="lf-match">Counts match the till</button>
        ${sh.products.some(p => p.expiring > 0) ? '<button class="btn sm" id="lf-exp">Waste what\'s expiring</button>' : ''}</p>
      <div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Till stock</th><th class="num">Expiring</th><th class="num">Counted</th><th class="num">Waste</th><th>Reason</th><th class="num">Staff use</th><th class="num">Carry over</th></tr></thead><tbody>
        ${sh.products.map(p => { const l = leftOf(p); return `<tr data-pid="${p.id}"><td>${esc(p.name)}</td><td class="num">${p.stock}</td>
          <td class="num">${p.shelf_life_days == null ? '<span class="muted">—</span>' : p.expiring > 0 ? `<span class="diff-bad">${p.expiring}</span>` : '0'}</td>
          <td class="num"><input type="number" min="0" step="1" data-l="counted" value="${esc(l.counted)}"></td>
          <td class="num"><input type="number" min="0" step="1" data-l="waste" value="${esc(l.waste)}"></td>
          <td><select data-l="reason"><option value=""></option>${reasons.map(r => `<option ${l.reason === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></td>
          <td class="num"><input type="number" min="0" step="1" data-l="staff" value="${esc(l.staff)}"></td><td class="num carry"></td></tr>`; }).join('')}
      </tbody></table></div>` : '<p class="muted">No stock-tracked products.</p>'}
    </div>

    <div class="grid g2">
      <div class="card eod-step"><h2>5. Check before you go</h2>
        ${sh.pending_links.length ? `<p><strong>${sh.pending_links.length} payment link${sh.pending_links.length > 1 ? 's' : ''} not marked paid.</strong> If the money is in the bank, open the order and press Mark paid.</p>
          <table class="small"><tbody>${sh.pending_links.map(l => `<tr data-oid="${l.order_id}" class="click"><td>#${l.order_id}</td><td>${esc(l.customer_name || '')}</td><td class="num">${money(l.amount)}</td><td class="muted">${esc(fmtDateTime(l.created_at))}</td></tr>`).join('')}</tbody></table>`
        : '<p>No payment links waiting.</p>'}
        ${sh.online_waiting ? `<p>${sh.online_waiting} online order${sh.online_waiting > 1 ? 's' : ''} waiting for payment.</p>` : ''}
      </div>
      <div class="card eod-step"><h2>6. Staff</h2>
        ${sh.clocked_in.length ? `<p>Still clocked in: ${sh.clocked_in.map(c => `<strong>${esc(c.name)}</strong> <span class="small muted">since ${esc(timeOf(c.since))}${c.on_break ? ', on break' : ''}</span>`).join(', ')}.</p>
          <p class="small muted">Everyone still clocked in is clocked out when the day is approved.</p>` : '<p>Nobody is clocked in.</p>'}
      </div>
    </div>

    <div class="card eod-step"><label class="field full">Notes for finance<textarea data-k="note" rows="2" placeholder="Anything unusual today">${esc(dr.note)}</textarea></label></div>
    <div class="toolbar"><span class="grow muted small" id="eo-msg"></span><button class="btn primary big" id="eo-submit">Submit for approval</button></div>`;

  const go = () => eodWizard(main);
  const n = v => (v === '' || v == null ? null : Number(v));
  const paint = () => {
    let rcOk = true;
    for (const m of ['upi', 'card']) {
      const a = n(dr[m]), c = $(`#rc-${m}`, main);
      if (a == null) { c.innerHTML = '<span class="muted">—</span>'; rcOk = false; continue; }
      const diff = round2(a - sys(m));
      c.innerHTML = Math.abs(diff) < 0.01 ? '<span class="diff-ok">✓ matches</span>' : `<span class="diff-bad">${diff > 0 ? '+' : '−'}${money(Math.abs(diff))}</span>`;
      if (Math.abs(diff) >= 0.01 && !dr.rnote.trim()) rcOk = false;
    }
    $('#rc-state', main).innerHTML = state(rcOk);
    let lfOk = true;
    for (const p of sh.products) {
      const l = leftOf(p), row = $(`tr[data-pid="${p.id}"]`, main);
      const counted = n(l.counted);
      const carry = counted == null ? null : round2(counted - (n(l.waste) || 0) - (n(l.staff) || 0));
      row.querySelector('.carry').innerHTML = carry == null ? '<span class="muted">—</span>' : carry < 0 ? '<span class="diff-bad">too much</span>' : carry;
      if (counted == null || carry < 0 || ((n(l.waste) || 0) > 0 && !l.reason)) lfOk = false;
    }
    if ($('#lf-state', main)) $('#lf-state', main).innerHTML = state(lfOk);
    const todo = [sh.due.length && 'orders still due', sh.drawer_open && 'the cash drawer', !rcOk && 'the UPI / card check', !lfOk && 'the leftovers count'].filter(Boolean);
    $('#eo-msg', main).textContent = todo.length ? `Still to do: ${todo.join(', ')}.` : 'Everything is done — submit it for finance to approve.';
  };
  main.oninput = main.onchange = e => {
    const t = e.target;
    if (t.dataset.k) dr[t.dataset.k] = t.value;
    if (t.dataset.l) leftOf({ id: Number(t.closest('[data-pid]').dataset.pid) })[t.dataset.l] = t.value;
    paint();
  };
  main.onclick = async e => {
    const b = e.target.closest('button, tr.click');
    if (!b) return;
    const oid = Number(b.closest('[data-oid]')?.dataset.oid);
    try {
      if (b.id === 'eo-count') return drawerCloseModal(sh.drawer_open, go);
      if (b.id === 'lf-exp') {
        const why = reasons.find(r => /expir|stale/i.test(r)) || reasons[0] || '';
        for (const p of sh.products.filter(x => x.expiring > 0)) {
          const l = leftOf(p);
          if (l.counted === '') l.counted = String(Math.max(0, p.stock));
          l.waste = String(Math.min(Number(l.counted), p.expiring)); l.reason = why;
        }
        return go();
      }
      if (b.id === 'lf-match') { for (const p of sh.products) { const l = leftOf(p); if (l.counted === '') l.counted = String(Math.max(0, p.stock)); } return go(); }
      if (b.matches('tr.click')) return openOrder(oid, go);
      if (b.hasAttribute('data-ho')) { if (await handOver(sh.due.find(o => o.id === oid))) go(); return; }
      if (b.hasAttribute('data-mv')) { await api(`/day/eod/orders/${oid}`, { method: 'POST', body: { action: 'move' } }); toast(`Order #${oid} moved to tomorrow`); return go(); }
      if (b.hasAttribute('data-ns')) {
        if (!await confirmBox(`Mark order #${oid} as a no-show? It is cancelled and any deposit is kept.`, 'No-show', true)) return;
        await api(`/day/eod/orders/${oid}`, { method: 'POST', body: { action: 'noshow' } }); toast(`Order #${oid} marked no-show`); return go();
      }
      if (b.id === 'eo-submit') {
        const body = { recon: { upi: dr.upi, card: dr.card, note: dr.rnote }, note: dr.note,
          leftovers: sh.products.map(p => { const l = leftOf(p); return { product_id: p.id, counted: l.counted, waste: n(l.waste) || 0, waste_reason: l.reason, staff: n(l.staff) || 0 }; }) };
        await api('/day/eod/prepare', { method: 'POST', body });
        eodDraft = { left: {} };
        toast('Submitted — finance can now approve the End of Day');
        await refreshDay();
        return views.eod(main);
      }
    } catch (er) { fail(er); }
  };
  paint();
}

async function eodReview(main, day) {
  const rep = await api(`/day/${day.date}/report`);
  const mc = S.day.maker_checker;
  main.innerHTML = `
    <div class="toolbar"><h1>🌙 End of Day · ${esc(fmtDate(day.date))}</h1><span class="badge">Waiting for approval</span><span class="grow"></span>
      <a class="btn" href="#/eod/history">Past days</a></div>
    <div class="card notice"><div class="grow">Prepared by <strong>${esc(day.prepared_by)}</strong> at ${esc(timeOf(day.prepared_at))}.
      ${mc ? `Someone from finance other than ${esc(day.prepared_by)} must approve it.` : 'Finance approves it with their PIN.'} Sales made now are recorded as late sales.</div>
      <button class="btn danger" id="rv-back">Send back</button><button class="btn primary" id="rv-ok">Approve &amp; close the day</button></div>
    <div class="spacer"></div>
    ${reportBodyHtml(rep)}`;
  $('#rv-back').onclick = () => {
    const m = modal({ title: 'Send the End of Day back', body: `<label class="field full">What needs fixing?<textarea id="rb-note" rows="3"></textarea></label>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn danger" id="rb-go">Send back</button>' });
    $('#rb-go', m.el).onclick = async () => {
      try { await api('/day/eod/reject', { method: 'POST', body: { note: $('#rb-note', m.el).value } }); m.close(); toast('Sent back — the day is open again'); await refreshDay(); views.eod(main); } catch (e) { fail(e); }
    };
  };
  $('#rv-ok').onclick = () => {
    const m = modal({ title: 'Approve the End of Day',
      body: `<p>Approving closes ${esc(fmtDate(day.date))}: stock counts and waste are applied, everyone still clocked in is clocked out, and a backup is taken.</p>
        <label class="field">Approver's PIN<input id="ap-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8"></label><div id="ap-err" class="small err-text"></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="ap-go">Approve</button>' });
    const goApprove = async () => {
      try {
        const r = await api('/day/eod/approve', { method: 'POST', body: { pin: $('#ap-pin', m.el).value }, approve: false });
        m.close();
        toast(r.backup?.startsWith('Backup failed') ? `Day closed. ${r.backup}` : 'Day closed and backed up', r.backup?.startsWith('Backup failed'));
        await refreshDay();
        eodReportView(main, day.date, r.report);
      } catch (e) { $('#ap-err', m.el).textContent = e.message; $('#ap-pin', m.el).select(); }
    };
    $('#ap-go', m.el).onclick = goApprove;
    $('#ap-pin', m.el).addEventListener('keydown', e => { if (e.key === 'Enter') goApprove(); });
    setTimeout(() => $('#ap-pin', m.el).focus(), 30);
  };
}

async function eodReportView(main, date, rep) {
  if (date === 'history') return eodHistory(main);
  rep ||= await api(`/day/${date}/report`);
  const info = S.day;
  const canReopen = can('admin') && info?.day?.date === date && info.day.status === 'closed';
  main.innerHTML = `
    <div class="toolbar"><h1>🌙 End of Day · ${esc(fmtDate(date))}</h1><span class="muted small grow">${esc(rep.basis_label)}</span>
      <a class="btn" href="#/eod/history">Past days</a>
      <button class="btn" id="er-csv">⬇ CSV</button><button class="btn primary" id="er-print">🖨 Print</button>
      ${canReopen ? '<button class="btn danger" id="er-reopen">Reopen day</button>' : ''}</div>
    ${reportBodyHtml(rep)}`;
  $('#er-print').onclick = () => printHtml(reportPrintHtml(rep));
  $('#er-csv').onclick = () => reportCsv(rep);
  $('#er-reopen')?.addEventListener('click', () => {
    const m = modal({ title: `Reopen ${fmtDate(date)}`, body: `<p>The day becomes open again for corrections and must be closed again with a new End of Day. This is recorded.</p>
      <label class="field full">Reason<textarea id="ro-why" rows="2"></textarea></label>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn danger" id="ro-go">Reopen</button>' });
    $('#ro-go', m.el).onclick = async () => {
      try { await api('/day/reopen', { method: 'POST', body: { reason: $('#ro-why', m.el).value } }); m.close(); toast('Day reopened'); await refreshDay(); views.eod(main); } catch (e) { fail(e); }
    };
  });
}

async function eodHistory(main) {
  const days = await api('/day/history');
  const st = { open: 'Open', closing: 'Waiting for approval', closed: 'Closed' };
  main.innerHTML = `<div class="toolbar"><h1>Business days</h1></div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>Day</th><th>Status</th><th>Opened</th><th>Prepared</th><th>Approved</th></tr></thead><tbody>
      ${days.map(d => `<tr class="click" data-date="${d.date}"><td><strong>${esc(fmtDate(d.date))}</strong></td><td>${st[d.status]}</td>
        <td class="small">${esc(d.opened_by || '')} ${esc(timeOf(d.opened_at))}</td><td class="small">${esc(d.prepared_by || '')} ${esc(timeOf(d.prepared_at))}</td>
        <td class="small">${esc(d.closed_by || '')} ${esc(timeOf(d.closed_at))}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No days yet</td></tr>'}
    </tbody></table></div>`;
  main.onclick = e => { const r = e.target.closest('[data-date]'); if (r) location.hash = `#/eod/${r.dataset.date}`; };
}

// ----- Stock: one product, and the morning bake -----
async function stockDialog(p, after) {
  const [moves, batches] = await Promise.all([api(`/products/${p.id}/movements`), p.shelf_life_days != null ? api(`/products/${p.id}/batches`) : []]);
  const reasons = lines(S.settings.waste_reasons);
  const kinds = [['baked', 'Baked (add)'], ['received', 'Received (add)'], ['waste', 'Waste (remove)'], ['staff', 'Staff use (remove)'], ['count', 'Physical count (set total)'], ['adjust', 'Other adjustment (+/−)']];
  const m = modal({ title: `Stock · ${p.name}`, wide: true,
    body: `<p>In stock now: <strong>${p.stock}</strong></p>
      <div class="form"><label class="field">What happened<select id="sk-kind">${kinds.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
        <label class="field">Quantity<input id="sk-qty" type="number" step="1"></label>
        ${p.shelf_life_days != null ? `<label class="field" id="sk-expwrap">Best before <span class="muted">(default: ${p.shelf_life_days === 0 ? 'today' : `${p.shelf_life_days} day${p.shelf_life_days > 1 ? 's' : ''}`})</span><input id="sk-exp" type="date" min="${todayStr()}"></label>` : ''}
        <label class="field full" id="sk-rwrap">Reason<select id="sk-rsel"><option value=""></option>${reasons.map(r => `<option>${esc(r)}</option>`).join('')}</select><input id="sk-rtxt" placeholder="Reason" hidden></label></div>
      ${p.shelf_life_days != null ? `<h3 style="margin-top:14px">Batches, oldest first</h3>${batches.length ? `<table class="small"><thead><tr><th>Made</th><th>Best before</th><th class="num">Left</th></tr></thead><tbody>
        ${batches.map(b => `<tr><td>${esc(fmtDate(b.made_on))}</td><td class="${b.expires_on < todayStr() ? 'diff-bad' : b.expires_on === todayStr() ? 'diff-bad' : ''}">${esc(fmtDate(b.expires_on))}${b.expires_on < todayStr() ? ' · expired' : b.expires_on === todayStr() ? ' · today' : ''}</td><td class="num">${b.qty_left}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">No stock in batches.</p>'}` : ''}
      <h3 style="margin-top:14px">History</h3>
      <div class="table-wrap" style="max-height:260px"><table class="small"><thead><tr><th>When</th><th>What</th><th class="num">Qty</th><th>Reason</th><th>By</th></tr></thead><tbody>
        ${moves.map(x => `<tr><td>${esc(fmtDateTime(x.created_at))}</td><td>${esc(x.kind_label)}${x.late ? ' <span class="badge">late</span>' : ''}${x.order_id ? ` <span class="muted">#${x.order_id}</span>` : ''}</td>
          <td class="num">${x.qty > 0 ? '+' : ''}${x.qty}</td><td>${esc(x.reason || '')}</td><td>${esc(x.created_by || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No movements yet</td></tr>'}
      </tbody></table></div>`,
    foot: '<button class="btn" data-close>Close</button><button class="btn primary" id="sk-go">Save</button>' });
  const kindSel = $('#sk-kind', m.el);
  const syncReason = () => {
    const k = kindSel.value;
    $('#sk-rwrap', m.el).hidden = !['waste', 'adjust', 'count'].includes(k);
    $('#sk-rsel', m.el).hidden = k !== 'waste';
    $('#sk-rtxt', m.el).hidden = k === 'waste';
    $('#sk-qty', m.el).placeholder = k === 'count' ? 'Total on the shelf' : k === 'adjust' ? 'e.g. -2 or 5' : 'How many';
    if ($('#sk-expwrap', m.el)) $('#sk-expwrap', m.el).hidden = !['baked', 'received'].includes(k);
  };
  kindSel.onchange = syncReason; syncReason();
  $('#sk-go', m.el).onclick = async () => {
    const kind = kindSel.value, q = Number($('#sk-qty', m.el).value);
    const reason = kind === 'waste' ? $('#sk-rsel', m.el).value : $('#sk-rtxt', m.el).value;
    try {
      const expires = ['baked', 'received'].includes(kind) && $('#sk-exp', m.el)?.value || undefined;
      await api(`/products/${p.id}/stock`, { method: 'POST', body: kind === 'adjust' ? { kind, delta: q, reason } : { kind, qty: q, reason, expires } });
      m.close(); toast('Stock updated'); after();
    } catch (e) { fail(e); }
  };
}

async function bakeDialog(after) {
  const prods = (await api('/products')).filter(p => p.track_stock && p.kind !== 'bundle');
  const m = modal({ title: 'Add baked stock', wide: true,
    body: `<p class="small muted">Enter what just came out of the oven. It is added to stock now.</p>
      <div class="table-wrap" style="max-height:60vh"><table><thead><tr><th>Product</th><th class="num">In stock</th><th class="num">Baked</th></tr></thead><tbody>
      ${prods.map(p => `<tr><td>${esc(p.name)}</td><td class="num">${p.stock}</td><td class="num"><input type="number" min="0" step="1" data-bake="${p.id}" style="width:90px"></td></tr>`).join('')}
      </tbody></table></div>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="bk-go">Add to stock</button>' });
  $('#bk-go', m.el).onclick = async () => {
    const items = $$('[data-bake]', m.el).map(i => ({ product_id: Number(i.dataset.bake), qty: Number(i.value) || 0 })).filter(i => i.qty > 0);
    try { await api('/stock/bulk', { method: 'POST', body: { kind: 'baked', items } }); m.close(); toast(`Added ${items.length} product${items.length > 1 ? 's' : ''} to stock`); after?.(); } catch (e) { fail(e); }
  };
}

// ---------- Dashboard home: every outlet at a glance ----------
const DAY_STATE = { open: ['paid', 'Open'], late: ['open', 'Closed · late sales'], start: ['', 'Not started'], unclosed: ['due', 'Not closed'] };
views.home = async main => {
  const d = await api('/dashboard');
  const sum = f => round2(d.outlets.reduce((a, o) => a + (Number(f(o)) || 0), 0));
  const pay = m => sum(o => o.payments[m]);
  const alerts = [];
  for (const o of d.outlets) {
    if (o.mode === 'unclosed') alerts.push(['due', `🌙 ${esc(o.name)}: ${esc(fmtDate(o.day.date))} hasn't been closed — nothing can be sold there until it is.`]);
    else if (o.day?.status === 'closing') alerts.push(['open', `⏳ ${esc(o.name)}: End of Day prepared by ${esc(o.day.prepared_by)}, waiting for finance's approval.`]);
    if (o.expiring > 0) alerts.push(['due', `⚠ ${esc(o.name)}: ${o.expiring} item${o.expiring === 1 ? '' : 's'} at or past best-before.`]);
    if (o.low_stock > 0) alerts.push(['low', `📦 ${esc(o.name)}: ${o.low_stock} product${o.low_stock === 1 ? '' : 's'} low on stock.`]);
    if (o.indents > 0) alerts.push(['open', o.kind === 'kitchen' ? `🚛 ${esc(o.name)}: ${o.indents} indent${o.indents === 1 ? '' : 's'} to dispatch.` : `🚛 ${esc(o.name)}: ${o.indents} indent${o.indents === 1 ? '' : 's'} on the way, not yet received.`]);
  }
  if (d.quotes.n) alerts.push(['open', `💬 ${d.quotes.n} quote${d.quotes.n === 1 ? '' : 's'} waiting for a deposit (${money(d.quotes.total)}).`]);
  if (d.overdue.n) alerts.push(['due', `🚚 ${d.overdue.n} overdue wholesale invoice${d.overdue.n === 1 ? '' : 's'} (${money(d.overdue.owed)}).`]);
  const maxT = Math.max(1, ...d.trend.map(t => t.total));
  const hour = new Date().getHours();
  main.innerHTML = `
    <div class="toolbar"><h1>${hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}, ${esc(S.user.name)}</h1><span class="grow"></span>
      <span class="muted">${esc(fmtDate(d.today))}</span><button class="btn sm" id="hm-refresh">↻ Refresh</button></div>
    <div class="grid g4">
      <div class="card kpi"><div class="v">${money(sum(o => o.sales.total))}</div><div class="l">Counter sales today · ${sum(o => o.sales.n)} bills</div></div>
      <div class="card kpi"><div class="v">${money(sum(o => o.taken.total))}</div><div class="l">Orders taken today · ${sum(o => o.taken.n)}</div></div>
      <div class="card kpi"><div class="v">${money(pay('cash') + pay('upi') + pay('card') + pay('online') + pay('other') + pay('bank'))}</div>
        <div class="l">Money in today · cash ${money(pay('cash'))} · UPI ${money(pay('upi'))} · card ${money(pay('card'))}${pay('online') ? ` · online ${money(pay('online'))}` : ''}</div></div>
      <div class="card kpi"><div class="v">${sum(o => o.due)}</div><div class="l">Pickups &amp; deliveries due today · ${sum(o => o.ready)} ready</div></div>
    </div>
    <div class="spacer"></div>
    <div class="grid g2">
      <div class="card"><h2>Needs attention</h2>${alerts.length
        ? `<ul class="alert-list">${alerts.map(([cls, t]) => `<li class="${cls}">${t}</li>`).join('')}</ul>` : '<p class="muted">All clear ✓</p>'}</div>
      <div class="card"><h2>Last 7 days</h2><div class="bars">${d.trend.map(t => `<div class="bar" style="height:${(t.total / maxT) * 100}%" data-tip="${esc(fmtDate(t.date))}: ${esc(money(t.total))}"></div>`).join('')}</div>
        <div class="bar-labels small muted">${d.trend.map(t => `<span>${esc(WEEKDAYS[new Date(`${t.date}T12:00:00`).getDay()])}</span>`).join('')}</div></div>
    </div>
    <div class="spacer"></div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>Outlet</th><th>Today's day</th><th class="num">Counter sales</th><th class="num">Orders taken</th>
      <th class="num">Cash</th><th class="num">UPI</th><th class="num">Card</th><th class="num">Due today</th><th class="num">Low stock</th><th>Drawer</th></tr></thead><tbody>
      ${d.outlets.map(o => { const [cls, txt] = DAY_STATE[o.mode] || ['', o.mode]; return `<tr>
        <td><strong>${o.kind === 'kitchen' ? '🏭' : '🏬'} ${esc(o.name)}</strong></td>
        <td><span class="badge ${cls}">${o.day?.status === 'closing' ? 'Awaiting approval' : txt}</span></td>
        <td class="num">${money(o.sales.total)} <span class="muted small">(${o.sales.n})</span></td><td class="num">${money(o.taken.total)}</td>
        <td class="num">${money(o.payments.cash || 0)}</td><td class="num">${money(o.payments.upi || 0)}</td><td class="num">${money(o.payments.card || 0)}</td>
        <td class="num">${o.due}${o.ready ? ` <span class="muted small">(${o.ready} ready)</span>` : ''}</td>
        <td class="num">${o.low_stock ? `<span class="badge low">${o.low_stock}</span>` : '0'}</td><td>${o.drawer_open ? 'Open' : '<span class="muted">Closed</span>'}</td></tr>`; }).join('')}
    </tbody></table></div>
    <p class="small muted">Figures are by the date things happened today, for all outlets. Use Reports for business-day totals and other periods.</p>`;
  $('#hm-refresh').onclick = () => views.home(main);
};

// ---------- Stock (POS): this outlet's shelf ----------
views.stock = async main => {
  const prods = (await api('/products')).filter(p => p.track_stock && p.kind !== 'bundle');
  main.innerHTML = `
    <div class="toolbar"><h1>Stock${S.multi ? ` · ${esc(outletName(S.outletId))}` : ''}</h1><span class="grow"></span>
      <input id="st-q" placeholder="Search" style="max-width:220px"></div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>Product</th><th>Category</th><th class="num">In stock</th><th></th></tr></thead><tbody>
      ${prods.map(p => `<tr data-pid="${p.id}" data-name="${esc(p.name.toLowerCase())}"><td><strong>${esc(p.name)}</strong></td><td class="muted">${esc(p.category)}</td>
        <td class="num"><span class="${p.stock <= p.low_stock ? 'badge low' : ''}">${p.stock}</span> ${expiryBadge(p)}</td>
        <td class="right"><button class="btn sm" data-stock>Waste, count or receive…</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">No products keep stock. Turn on “Track stock” for a product in the dashboard.</td></tr>'}
    </tbody></table></div>
    <p class="small muted">Waste needs a reason. A physical count sets the total; the difference is recorded. Everything appears in the Wastage and Stock movements reports.</p>`;
  const go = () => views.stock(main);
  $('#st-q').oninput = e => { const q = e.target.value.trim().toLowerCase(); $$('tr[data-pid]', main).forEach(r => { r.hidden = q && !r.dataset.name.includes(q); }); };
  main.onclick = e => {
    const b = e.target.closest('[data-stock]');
    if (b) stockDialog(prods.find(p => p.id === Number(b.closest('tr').dataset.pid)), go);
  };
};

// ---------- View: Cake order form ----------
// The whole custom cake order on one screen: the cake, the guest, delivery and money. #/cakeorder/<id> modifies one.
views.cakeorder = async (main, [editId] = []) => {
  const [menu, codes, order] = await Promise.all([api('/cake-menu'), api('/discount-codes').catch(() => []), editId ? api(`/orders/${editId}`) : null]);
  if (order && !(order.stage && ['quote', 'open'].includes(order.status))) {
    main.innerHTML = `<div class="empty card">Order #${order.id} can't be changed any more: it is ${esc(STATUS_LABEL[order.status].toLowerCase())}.</div>`;
    return;
  }
  const d = order?.items.find(i => i.details?.kind === 'cake')?.details || {};
  const flav = id => menu.flavours.find(f => f.id === Number(id));
  // R17a: each row is Egg or Eggless, priced at that flavour's own rate.
  const rate = r => { const f = flav(r.flavour_id); return f ? (r.eggless && f.eggless_price != null ? f.eggless_price : f.price) : 0; };
  const addon = id => menu.addons.find(a => a.id === Number(id));
  const st = {
    flavours: d.flavours?.map(f => ({ flavour_id: f.id, qty: f.qty, uom: f.uom, eggless: !!f.eggless })) || [{ flavour_id: '', qty: 1, uom: 'kg', eggless: false }],
    cake_type: d.cake_type === 'Vegan' ? 'Vegan' : 'Regular', photos: [...(d.photos || [])], album: (d.album || []).map(a => a.id).filter(id => menu.album.some(x => x.id === id)),
    voice: [...(d.voice_notes || [])], fulfillment: order?.fulfillment || 'pickup', pay: 'cash',
    // Per-unit add-ons follow the cake's quantity until someone types their own.
    addons: (order?.items || []).filter(i => i.details?.kind === 'cake_addon' && addon(i.details.addon_id))
      .map(i => ({ addon_id: i.details.addon_id, qty: i.qty, price: i.unit_price, auto: i.details.charge === 'per_unit' && Math.abs(i.qty - (d.weight || 0)) < 0.001 })),
    code: order?.discount_code || '',
  };
  const shops = (S.outlets || []).filter(o => o.active && o.kind !== 'kitchen');
  const byOutlet = new Map();
  menu.staff.forEach(s => { const k = shops.find(o => o.id === s.outlet_id)?.name || 'All outlets'; byOutlet.set(k, [...(byOutlet.get(k) || []), s]); });
  const takerId = order ? menu.staff.find(s => s.name === order.order_taken_by)?.id : S.user.id;
  const recipOn = !!(order?.recipient_name || order?.recipient_phone);
  const flavOpts = sel => `<option value="">Choose a flavour…</option>${menu.flavours.map(f => `<option value="${f.id}" ${f.id === Number(sel) ? 'selected' : ''}>${esc(f.name)} · ${money(f.price)}</option>`).join('')}`;

  main.innerHTML = `
    <div class="toolbar"><h1>${order ? `Modify cake order #${order.id}` : 'New cake order'}</h1>
      <label class="field inline">Order taken by<select id="co-taker"><option value="">Choose…</option>${[...byOutlet].map(([o, list]) => `<optgroup label="${esc(o)}">${list.map(s =>
        `<option value="${s.id}" ${s.id === takerId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</optgroup>`).join('')}</select></label></div>
    ${menu.flavours.length ? '' : `<div class="card notice">No flavours are set up yet. ${can('manage') ? 'Add them in the dashboard under Cake menu.' : 'Ask a manager to add them in the dashboard under Cake menu.'}</div><div class="spacer"></div>`}
    <div class="cake-order">
      <div class="co-main">
        <div class="card"><h2>Cake</h2>
          <div class="table-wrap"><table class="co-flav"><thead><tr><th>Flavour *</th><th style="width:120px">Egg / Eggless</th><th style="width:100px">Qty *</th><th style="width:120px">Unit</th><th class="num" style="width:110px">Price / unit</th><th class="num" style="width:100px">Amount</th><th style="width:40px"></th></tr></thead>
            <tbody id="co-flav"></tbody></table></div>
          <button type="button" class="btn sm" id="co-addflav">+ Add flavour</button>
          <div class="spacer"></div>
          <div class="field">Cake type *<div class="chips" id="co-type">${menu.types.map(t => `<button type="button" class="chip ${t === st.cake_type ? 'sel' : ''}" data-type="${esc(t)}">${esc(t)}</button>`).join('')}</div></div>
          <div class="form">
            <label class="field full">Message on cake<input id="co-msg" maxlength="120" placeholder="e.g. Happy Birthday Anu" value="${esc(d.message)}"></label>
          </div>
          <h3>Cake image</h3>
          <div class="photos" id="co-photos"></div>
          <div class="row"><label class="btn sm"><input type="file" id="co-file" accept="image/*" multiple hidden>📷 Upload image</label>
            <button type="button" class="btn sm" id="co-album">🖼 Choose from album</button><span class="small muted" id="co-up"></span></div>
          <div class="form" style="margin-top:12px">
            <label class="field">Guest instructions<textarea id="co-gnote" rows="3" maxlength="500" placeholder="What the guest asked for (printed on the guest's copy)">${esc(d.guest_note)}</textarea></label>
            <label class="field">Chef instructions<textarea id="co-cnote" rows="3" maxlength="500" placeholder="For the kitchen only">${esc(d.chef_note)}</textarea></label>
          </div>
          <h3>Voice instructions</h3><div id="co-voice"></div>
          <h3>Additional options</h3>
          <select id="co-addon"><option value="">Add an option…</option>${menu.addons.map(a => `<option value="${a.id}">${esc(a.name)} · ${a.charge === 'dynamic' ? 'price at order' : `${money(a.price)}${a.charge === 'per_unit' ? ` / ${esc(a.unit || 'unit')}` : ''}`}</option>`).join('')}</select>
          <div class="table-wrap"><table class="co-addons"><tbody id="co-addons"></tbody></table></div>
        </div>
        <div class="card"><h2>Guest</h2><div class="form">
          <label class="field">Mobile<input id="co-phone" inputmode="tel" maxlength="16" placeholder="10-digit mobile" value="${esc(order?.customer_phone)}"></label>
          <label class="field">Name *<input id="co-name" maxlength="80" value="${esc(order?.customer_name)}"></label>
          <label class="field full">Email<input id="co-email" type="email" maxlength="120" value="${esc(order?.customer_email)}"></label></div></div>
        <div class="card"><h2>Delivery</h2>
          <div class="chips" id="co-ful"><button type="button" class="chip ${st.fulfillment === 'pickup' ? 'sel' : ''}" data-ful="pickup">🛍 Take away</button>
            <button type="button" class="chip ${st.fulfillment === 'delivery' ? 'sel' : ''}" data-ful="delivery">🚚 Home delivery</button></div>
          <div class="form">
            <label class="field">Date *<input id="co-date" type="date" min="${todayStr()}" value="${esc(order?.pickup_date || '')}"></label>
            <label class="field">Time *<input id="co-time" type="time" value="${esc(/^\d{2}:\d{2}$/.test(order?.pickup_window || '') ? order.pickup_window : '')}"></label>
            <div class="small full" id="co-kby">${kitchenByText(order?.pickup_date, order?.pickup_window)}</div>
            ${shops.length > 1 ? `<label class="field full"><span id="co-outlet-l">Pick-up outlet</span><select id="co-outlet">${shops.map(o => `<option value="${o.id}" ${o.id === (order?.outlet_id || S.outletId) ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></label>` : ''}
            <label class="field full co-d">Delivery address *<textarea id="co-addr" rows="2" maxlength="300">${esc(order?.delivery_address)}</textarea></label>
            <label class="field full co-d">Delivery instructions<input id="co-dnote" maxlength="300" placeholder="Landmark, call before coming…" value="${esc(order?.delivery_note)}"></label>
            <label class="check full"><input type="checkbox" id="co-ron" ${recipOn ? 'checked' : ''}> Enter recipient details (someone else receives the cake)</label>
            <label class="field co-r" ${recipOn ? '' : 'hidden'}>Recipient name<input id="co-rname" maxlength="80" value="${esc(order?.recipient_name)}"></label>
            <label class="field co-r" ${recipOn ? '' : 'hidden'}>Recipient mobile<input id="co-rphone" inputmode="tel" maxlength="16" value="${esc(order?.recipient_phone)}"></label>
          </div></div>
      </div>
      <div class="card co-cost"><h2>Cost</h2>
        <div id="co-lines"></div>
        <label class="field">Delivery &amp; packing<input id="co-pack" type="number" min="0" step="1" inputmode="decimal" value="${esc(order ? order.delivery_charge || '' : '')}" placeholder="0"></label>
        ${order ? (order.discount_code ? `<div class="small">🏷 ${esc(order.discount_code)} ${esc(codeOff(orderCode(order)))} (kept from the order)</div>` : '')
          : `<label class="field">Discount code<select id="co-code"><option value="">No discount</option>${codes.map(c => `<option value="${esc(c.code)}">${esc(c.code)} · ${esc(c.name)} ${esc(codeOff(c))}</option>`).join('')}</select>${has('disc.code') ? '' : '<span class="small muted">A manager approves it with their PIN</span>'}</label>
          <label class="field" id="co-ref-w" hidden>Staff mobile *<input id="co-ref" inputmode="tel" maxlength="16"></label>`}
        <div id="co-totals"></div>
        ${order ? `<div class="small muted">Paid so far ${money(order.paid)}. Take more payments on the order.</div>` : `
        <label class="field">Advance to collect at the cashier<input id="co-adv" type="number" min="0" step="1" inputmode="decimal" placeholder="0"></label>`}
        <div id="co-bal"></div>
        <label class="field">Remarks<textarea id="co-remarks" rows="2" maxlength="500">${esc(order?.notes)}</textarea></label>
        <div class="row"><a class="btn" href="${order ? '#/orders' : '#/pos'}">Cancel</a><button class="btn primary big grow" id="co-place">${order ? 'Save changes' : 'Place order'}</button></div>
      </div>
    </div>`;

  const val = id => $(`#${id}`, main)?.value ?? '';
  const weight = () => round2(st.flavours.filter(r => flav(r.flavour_id)).reduce((s, r) => s + (Number(r.qty) || 0), 0));
  const addonQty = a => (addon(a.addon_id).charge === 'per_unit' && a.auto ? weight() : Number(a.qty) || 0);
  const addonPrice = a => (addon(a.addon_id).charge === 'dynamic' ? Number(a.price) || 0 : addon(a.addon_id).price);
  const code = () => (order ? (order.discount_code ? orderCode(order) : null) : codes.find(c => c.code === val('co-code')));

  // Mirrors the server: GST per line (cake at the shop's rate, each add-on at its own), the discount shared by value.
  const totals = () => {
    const cake = round2(st.flavours.reduce((s, r) => s + (flav(r.flavour_id) ? round2((Number(r.qty) || 0) * rate(r)) : 0), 0));
    const ls = [{ total: cake, rate: Number(S.settings.tax_rate) || 0 }, ...st.addons.map(a => ({ total: round2(addonQty(a) * addonPrice(a)), rate: addon(a.addon_id).gst_rate }))];
    const sub = round2(ls.reduce((s, l) => s + l.total, 0));
    const disc = order?.bill_kind === 'comp' ? sub : codeAmount(code(), sub);
    const incl = order ? order.tax_inclusive === 1 : pricesInclTax();
    let left = disc;
    const gst = new Map();
    ls.forEach((l, i) => {
      const share = i === ls.length - 1 ? left : sub ? round2(disc * l.total / sub) : 0;
      left = round2(left - share);
      const net = l.total - share;
      gst.set(l.rate, round2((gst.get(l.rate) || 0) + round2(incl ? net * l.rate / (100 + l.rate) : net * l.rate / 100)));
    });
    const tax = round2([...gst.values()].reduce((s, v) => s + v, 0));
    const pack = Math.max(0, round2(val('co-pack')));
    const exact = round2(sub - disc + (incl ? 0 : tax) + pack), total = Math.round(exact);   // R28
    return { cake, deco: round2(sub - cake), sub, disc, gst, tax, incl, pack, roundOff: round2(total - exact), total };
  };

  const paintFlav = () => {
    $('#co-flav', main).innerHTML = st.flavours.map((r, i) => {
      const f = flav(r.flavour_id);
      if (r.eggless && f && f.eggless_price == null) r.eggless = false;
      return `<tr data-row="${i}"><td><select data-k="flavour_id">${flavOpts(r.flavour_id)}</select></td>
        <td><select data-k="eggless"><option value="">Egg</option><option value="1" ${r.eggless ? 'selected' : ''} ${f && f.eggless_price == null ? 'disabled' : ''}>Eggless${f?.eggless_price != null ? ` · ${money(f.eggless_price)}` : ''}</option></select></td>
        <td><input type="number" data-k="qty" min="0" step="0.25" inputmode="decimal" value="${esc(r.qty)}"></td>
        <td><select data-k="uom">${menu.uoms.map(u => `<option ${u === r.uom ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></td>
        <td class="num">${f ? money(rate(r)) : '—'}</td><td class="num" data-amt>${f ? money((Number(r.qty) || 0) * rate(r)) : '—'}</td>
        <td>${st.flavours.length > 1 ? `<button type="button" class="btn sm danger" data-delflav="${i}" aria-label="Delete flavour">×</button>` : ''}</td></tr>`;
    }).join('');
  };
  const paintAddons = () => {
    $('#co-addons', main).innerHTML = st.addons.map((a, i) => {
      const x = addon(a.addon_id);
      return `<tr data-ad="${i}"><td><strong>${esc(x.name)}</strong><div class="small muted">${ADDON_CHARGE[x.charge]}${x.unit ? ` · ${esc(x.unit)}` : ''} · GST ${x.gst_rate}%</div></td>
        <td style="width:90px"><input type="number" data-ak="qty" min="0" step="${x.charge === 'per_unit' ? '0.25' : '1'}" value="${esc(fmtQty(addonQty(a)))}" aria-label="Quantity"></td>
        <td style="width:110px">${x.charge === 'dynamic' ? `<input type="number" data-ak="price" min="0" step="1" value="${esc(a.price ?? '')}" placeholder="Price" aria-label="Price">` : `<span class="small">× ${money(x.price)}</span>`}</td>
        <td class="num" data-aamt style="width:100px">${money(addonQty(a) * addonPrice(a))}</td>
        <td style="width:40px"><button type="button" class="btn sm danger" data-delad="${i}" aria-label="Remove option">×</button></td></tr>`;
    }).join('');
  };
  const paintPhotos = () => {
    const al = st.album.map(id => menu.album.find(a => a.id === id)).filter(Boolean);
    $('#co-photos', main).innerHTML = st.photos.map((u, i) => `<div class="photo"><img src="${esc(u)}" alt="Cake image ${i + 1}"><button type="button" class="x" data-photo="${i}" aria-label="Remove image">×</button></div>`).join('')
      + al.map(a => `<div class="photo"><img src="${esc(a.photo)}" alt="${esc(a.name || 'Album design')}"><span class="tag">Album</span><button type="button" class="x" data-alb="${a.id}" aria-label="Remove album design">×</button></div>`).join('');
  };
  const paintCost = () => {
    const t = totals();
    $('#co-lines', main).innerHTML = `<div class="line"><span>Cake</span><span>${money(t.cake)}</span></div>
      <div class="line"><span>Decoration (options)</span><span>${money(t.deco)}</span></div>`;
    $('#co-totals', main).innerHTML = `<div class="line"><span>Subtotal</span><span>${money(t.sub)}</span></div>
      ${t.disc ? `<div class="line"><span>Discount</span><span>−${money(t.disc)}</span></div>` : ''}
      ${[...t.gst].filter(([, v]) => v).map(([r, v]) => `<div class="line small"><span>${t.incl ? 'Incl. GST' : 'GST'} ${r}%</span><span>${money(v)}</span></div>`).join('')}
      ${t.pack ? `<div class="line"><span>Delivery &amp; packing</span><span>${money(t.pack)}</span></div>` : ''}
      ${Math.abs(t.roundOff) >= 0.005 ? `<div class="line small"><span>Round off</span><span>${t.roundOff > 0 ? '+' : '−'}${money(Math.abs(t.roundOff))}</span></div>` : ''}
      <div class="total">${money(t.total)}</div>`;
    const pct = Number(S.settings.deposit_required_pct) || 0;
    if (order) { $('#co-bal', main).innerHTML = `<div class="line"><span>Balance due</span><strong>${money(Math.max(0, t.total - order.paid))}</strong></div>`; return; }
    const adv = Math.max(0, Number(val('co-adv')) || 0);
    $('#co-bal', main).innerHTML = `<div class="line"><span>Balance at pickup</span><strong>${money(Math.max(0, t.total - adv))}</strong></div>
      <div class="small muted">The guest pays the advance at the cashier. The order goes to the kitchen once it is paid${pct && t.total ? ` (at least ${pct}%: ${money(Math.ceil(round2(t.total * pct / 100)))})` : ''}.</div>`;
  };
  const paintRows = () => {
    // Update amounts in place so typing in a quantity keeps its focus.
    st.flavours.forEach((r, i) => { const f = flav(r.flavour_id); const c = $(`[data-row="${i}"] [data-amt]`, main); if (c) c.textContent = f ? money((Number(r.qty) || 0) * rate(r)) : '—'; });
    st.addons.forEach((a, i) => {
      const row = $(`[data-ad="${i}"]`, main); if (!row) return;
      $('[data-aamt]', row).textContent = money(addonQty(a) * addonPrice(a));
      if (a.auto && document.activeElement !== $('[data-ak="qty"]', row)) $('[data-ak="qty"]', row).value = fmtQty(addonQty(a));
    });
    paintCost();
  };
  const paintFul = () => {
    $$('[data-ful]', main).forEach(b => b.classList.toggle('sel', b.dataset.ful === st.fulfillment));
    $$('.co-d', main).forEach(el => { el.hidden = st.fulfillment !== 'delivery'; });
  };

  paintFlav(); paintAddons(); paintPhotos(); paintFul(); paintCost();
  voiceRecorder($('#co-voice', main), st.voice);

  main.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'co-addflav') { st.flavours.push({ flavour_id: '', qty: 1, uom: st.flavours[st.flavours.length - 1]?.uom || 'kg', eggless: false }); paintFlav(); return paintRows(); }
    if (b.dataset.delflav !== undefined) { st.flavours.splice(Number(b.dataset.delflav), 1); paintFlav(); return paintRows(); }
    if (b.dataset.delad !== undefined) { st.addons.splice(Number(b.dataset.delad), 1); paintAddons(); return paintCost(); }
    if (b.dataset.type) { st.cake_type = b.dataset.type; $$('[data-type]', main).forEach(x => x.classList.toggle('sel', x === b)); return; }
    if (b.dataset.ful) { st.fulfillment = b.dataset.ful; return paintFul(); }
    if (b.dataset.pay) { st.pay = b.dataset.pay; $$('[data-pay]', main).forEach(x => x.classList.toggle('sel', x === b)); return; }
    if (b.dataset.photo !== undefined) { st.photos.splice(Number(b.dataset.photo), 1); return paintPhotos(); }
    if (b.dataset.alb) { st.album = st.album.filter(id => id !== Number(b.dataset.alb)); return paintPhotos(); }
    if (b.id === 'co-album') { const ids = await albumPicker(menu.album, st.album); if (ids) { st.album = ids; paintPhotos(); } return; }
    if (b.id === 'co-place') return place();
  };
  main.oninput = e => {
    const el = e.target;
    const row = el.closest('[data-row]'), ad = el.closest('[data-ad]');
    if (row && el.dataset.k === 'qty') { st.flavours[Number(row.dataset.row)].qty = el.value; return paintRows(); }
    if (ad) {
      const a = st.addons[Number(ad.dataset.ad)];
      if (el.dataset.ak === 'qty') { a.qty = el.value; a.auto = false; }
      if (el.dataset.ak === 'price') a.price = el.value;
      return paintRows();
    }
    if (['co-pack', 'co-adv'].includes(el.id)) paintCost();
  };
  main.onchange = async e => {
    const el = e.target;
    const row = el.closest('[data-row]');
    if (row && el.dataset.k) {
      const r = st.flavours[Number(row.dataset.row)];
      r[el.dataset.k] = el.dataset.k === 'eggless' ? el.value === '1' : el.value;
      if (el.dataset.k === 'flavour_id' || el.dataset.k === 'eggless') paintFlav();
      return paintRows();
    }
    if (el.id === 'co-addon' && el.value) {
      const x = addon(el.value);
      el.value = '';
      if (x.charge === 'per_unit' && !weight()) return toast('Enter the cake quantity first', true);
      const same = st.addons.find(a => a.addon_id === x.id && x.charge === 'fixed');
      if (same) same.qty = (Number(same.qty) || 1) + 1;
      else st.addons.push({ addon_id: x.id, qty: 1, price: x.charge === 'dynamic' ? '' : x.price, auto: x.charge === 'per_unit' });
      paintAddons(); return paintCost();
    }
    if (el.id === 'co-code') {
      const c = code();
      $('#co-ref-w', main).hidden = !c?.needs_mobile;
      return paintCost();
    }
    if (el.id === 'co-ron') { $$('.co-r', main).forEach(x => { x.hidden = !el.checked; }); return; }
    if (el.id === 'co-date' || el.id === 'co-time') {
      $('#co-kby', main).innerHTML = kitchenByText(val('co-date'), val('co-time'));
      return;
    }
    if (el.id === 'co-phone') {
      const digits = el.value.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
      if (!/^[6-9]\d{9}$/.test(digits)) return;
      const hit = (await api(`/customers?q=${digits}`).catch(() => [])).find(c => String(c.phone || '').replace(/\D/g, '').endsWith(digits));
      if (hit) {
        if (!val('co-name')) $('#co-name', main).value = hit.name;
        if (!val('co-email') && hit.email) $('#co-email', main).value = hit.email;
        if (!val('co-addr') && hit.address) $('#co-addr', main).value = hit.address;
        toast(`Returning guest: ${hit.name}`);
      }
    }
    if (el.id === 'co-file') {
      const files = [...el.files];
      el.value = '';
      for (const [i, f] of files.entries()) {
        $('#co-up', main).textContent = `Uploading ${i + 1} of ${files.length}…`;
        try {
          const { url } = await api('/uploads', { method: 'POST', body: { data_url: await resizeImage(f) } });
          st.photos.push(url);
          paintPhotos();
        } catch (er) { fail(er); }
      }
      $('#co-up', main).textContent = '';
    }
  };

  const body = () => ({
    order_taken_by: Number(val('co-taker')) || null,
    flavours: st.flavours.filter(r => r.flavour_id).map(r => ({ flavour_id: Number(r.flavour_id), qty: Number(r.qty), uom: r.uom, eggless: !!r.eggless })),
    cake_type: st.cake_type, message: val('co-msg').trim(), photos: st.photos, album_ids: st.album,
    guest_note: val('co-gnote').trim(), chef_note: val('co-cnote').trim(), voice_notes: st.voice,
    addons: st.addons.map(a => ({ addon_id: a.addon_id, qty: a.auto ? undefined : Number(a.qty), price: addon(a.addon_id).charge === 'dynamic' ? Number(a.price) : undefined })),
    guest_name: val('co-name').trim(), guest_phone: val('co-phone').trim(), guest_email: val('co-email').trim(),
    fulfillment: st.fulfillment, date: val('co-date'), time: val('co-time'),
    outlet_id: Number(val('co-outlet')) || undefined,
    delivery_address: st.fulfillment === 'delivery' ? val('co-addr').trim() : '', delivery_note: val('co-dnote').trim(),
    recipient_name: $('#co-ron', main).checked ? val('co-rname').trim() : '', recipient_phone: $('#co-ron', main).checked ? val('co-rphone').trim() : '',
    packing_charge: Number(val('co-pack')) || 0, remarks: val('co-remarks').trim(),
    discount_code: order ? undefined : val('co-code') || undefined, discount_ref: order ? undefined : val('co-ref').trim() || undefined,
    advance: order ? undefined : Number(val('co-adv')) || 0, pay_method: st.pay,
  });

  let busy = false;
  async function place() {
    if (busy) return;
    const b = body();
    const missing = [!b.order_taken_by && 'who took the order', !b.flavours.length && 'a flavour', !b.cake_type && 'the cake type', !b.guest_name && "the guest's name",
      !(b.date && b.time) && 'the delivery date and time', b.fulfillment === 'delivery' && !b.delivery_address && 'the delivery address'].filter(Boolean);
    if (missing.length) return toast(`Enter ${missing.join(', ')}`, true);
    const t = totals();
    let pin;
    const pct = Number(S.settings.deposit_required_pct) || 0;
    const need = Math.ceil(round2(t.total * pct / 100));
    if (!order && pct && b.advance < need - 0.001) {
      const r = await shortAdvance(need, pct);
      if (!r) return;
      if (r !== 'quote') pin = r;
    }
    if (!order && b.advance > t.total + 0.001) return toast('The advance is more than the total', true);
    busy = true; $('#co-place', main).disabled = true;
    try {
      const save = p => api(order ? `/cake-orders/${order.id}` : '/cake-orders', { method: order ? 'PUT' : 'POST', body: { ...b, override_pin: p } });
      const o = await withOverride(save, pin);
      if (!o) return;
      if (!order && o.status === 'quote') {
        toast(`Cake order #${o.id} saved. The guest pays ${money(depositDue(o))} at the cashier; then it goes to the kitchen`);
        printOrders([o.id], 'form');   // the advance payment slip the guest takes to the cashier
      } else toast(order ? `Order #${o.id} updated` : `Cake order #${o.id} placed`);
      location.hash = '#/orders';
      openOrder(o.id);
    } catch (er) { fail(er); } finally { busy = false; const p = $('#co-place', main); if (p) p.disabled = false; }
  }
};

// ---------- View: Cake kitchen ----------
// What the kitchen makes and by when, up to Prepared (R25). No prices, phone numbers or the guest's own instructions.
const ckState = { tab: 'today', stage: 'all', look: 'tile', f: { from: '', to: '', time_from: '', time_to: '', outlet: '' }, chef: {} };
const CK_TABS = [['today', "Today's order"], ['future', 'Future order'], ['delayed', 'Delayed']];
const CK_STAGES = [['all', 'All'], ['pending', 'Pending'], ['inprocess', 'In process'], ['prepared', 'Prepared']];
const ckAddons = o => o.addons.map(a => `${a.name} × ${fmtQty(a.qty)}${a.unit ? ` ${a.unit}` : ''}`).join(', ');
const ckDelivery = o => `${o.fulfillment === 'delivery' ? '🚚 Delivery' : '🛍 Take away'} ${esc(fmtDate(o.pickup_date))} ${esc(fmtHM(o.pickup_window))}`;
const ckBadge = o => (o.status === 'fulfilled' ? '<span class="badge fulfilled">Completed</span>' : o.status === 'ready' ? '<span class="badge ready">Prepared</span>'
  : o.chef ? `<span class="badge stage-inprocess">👩‍🍳 ${esc(o.chef)}</span>` : '<span class="badge stage-punched">Pending</span>');
const ckPrepPhoto = o => (o.prepared_photo ? `<div class="small muted" style="margin-top:8px">Finished cake${o.chef ? `, ${esc(o.chef)}` : ''}, ${esc(fmtWhen(o.ready_at.slice(0, 16)))}</div>
  <div class="photos"><a href="${esc(o.prepared_photo)}" target="_blank" rel="noopener" class="photo"><img src="${esc(o.prepared_photo)}" alt="Finished cake"></a></div>` : '');
const ckDetails = o => `<div class="small muted">${ckDelivery(o)}${o.outlet ? ` · ${esc(o.outlet)}` : ''}</div>
  ${o.cakes.map(c => `<table class="deco-spec">${cakeSpecLines(c.details, 'kitchen').map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>
    ${cakePhotos(c.details).length ? `<div class="photos">${cakePhotos(c.details).map(u => `<a href="${esc(u)}" target="_blank" rel="noopener" class="photo"><img src="${esc(u)}" alt="Design"></a>`).join('')}</div>` : ''}
    ${voicePlayers(c.details)}`).join('')}
  ${o.addons.length ? `<div class="small"><strong>Options:</strong> ${esc(ckAddons(o))}</div>` : ''}${ckPrepPhoto(o)}`;
// One page per order: no prices or phone numbers.
const ckSheetHtml = o => `<div class="doc deco page">
  <div class="deco-top"><div><div class="doc-title">CAKE ORDER SHEET</div><div>Order #${o.id}${o.outlet ? ` · ${esc(o.outlet)}` : ''}</div></div><div class="deco-when">${ckDelivery(o)}</div></div>
  <div class="deco-who">For <strong>${esc(o.guest || '')}</strong> · Taken by ${esc(o.order_taken_by || '—')}${o.chef ? ` · Chef ${esc(o.chef)}` : ''}</div>
  ${o.kitchen_by ? `<div class="deco-who">⏰ Kitchen ready by <strong>${esc(fmtWhen(o.kitchen_by))}</strong></div>` : ''}
  ${o.cakes.map(c => `<table class="deco-spec">${cakeSpecLines(c.details, 'kitchen').map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>
    ${cakePhotos(c.details).length ? `<div class="deco-photos">${cakePhotos(c.details).map(u => `<img src="${esc(u)}" alt="">`).join('')}</div>` : ''}`).join('')}
  ${o.addons.length ? `<div class="doc-notes"><strong>Options:</strong> ${esc(ckAddons(o))}</div>` : ''}
  <table class="signoff"><tr><td>Stacked by</td><td>Iced by</td><td>Decorated by</td><td>Checked by</td></tr><tr><td></td><td></td><td></td><td></td></tr></table>
</div>`;
const ckWeights = o => o.cakes.flatMap(c => c.details.flavours.map(f => `${fmtQty(f.qty)} ${f.uom} ${f.name}`)).join(', ');
const ckConsolidatedHtml = (list, title) => `<div class="doc page"><div class="doc-title">CONSOLIDATED ORDER SHEET</div><div>${esc(title)}</div>
  <table class="doc-items"><thead><tr><th>Order</th><th>Delivery</th><th>Ready by</th><th>Cake</th><th>Type</th><th>Message</th><th>Chef instructions</th><th>Options</th><th>Chef</th></tr></thead><tbody>
  ${list.map(o => `<tr><td>#${o.id}${o.outlet ? `<br>${esc(o.outlet)}` : ''}</td><td>${ckDelivery(o)}</td><td>${esc(fmtWhen(o.kitchen_by))}</td><td>${esc(ckWeights(o))}</td>
    <td>${esc(o.cakes.map(c => c.details.cake_type).join(', '))}</td><td>${esc(o.cakes.map(c => c.details.message || '').filter(Boolean).join(', '))}</td>
    <td>${esc(o.cakes.map(c => c.details.chef_note || '').filter(Boolean).join(', '))}</td><td>${esc(ckAddons(o))}</td><td>${esc(o.chef || '')}</td></tr>`).join('')}
  </tbody></table></div>`;
// What to make in all: each flavour and cake type added up, then the options.
const ckProductHtml = (list, title) => {
  const cakes = new Map(), options = new Map();
  for (const o of list) {
    for (const c of o.cakes) for (const f of c.details.flavours) {
      const key = `${f.name}|${c.details.cake_type}|${f.uom}`, row = cakes.get(key) || { name: f.name, type: c.details.cake_type, uom: f.uom, qty: 0, orders: new Set() };
      row.qty += f.qty * (c.qty || 1); row.orders.add(o.id); cakes.set(key, row);
    }
    for (const a of o.addons) {
      const key = `${a.name}|${a.unit || ''}`, row = options.get(key) || { name: a.name, unit: a.unit, qty: 0 };
      row.qty += a.qty; options.set(key, row);
    }
  }
  return `<div class="doc page"><div class="doc-title">PRODUCT ORDER SHEET</div><div>${esc(title)}</div>
    <table class="doc-items"><thead><tr><th>Flavour</th><th>Cake type</th><th class="num">Orders</th><th class="num">Total</th></tr></thead><tbody>
    ${[...cakes.values()].map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.type || '')}</td><td class="num">${r.orders.size}</td><td class="num">${fmtQty(r.qty)} ${esc(r.uom)}</td></tr>`).join('')}</tbody></table>
    ${options.size ? `<table class="doc-items"><thead><tr><th>Option</th><th class="num">Total</th></tr></thead><tbody>${[...options.values()].map(r => `<tr><td>${esc(r.name)}</td><td class="num">${fmtQty(r.qty)}${r.unit ? ` ${esc(r.unit)}` : ''}</td></tr>`).join('')}</tbody></table>` : ''}</div>`;
};
// R25: the photo is compulsory. The album fields only show when it is going into the album.
function ckPreparedBox(o, categories) {
  return new Promise(resolve => {
    let done = false, photo = '';
    const m = modal({
      title: `Order #${o.id} is prepared`,
      body: `<p class="small muted">Add a photo of the finished cake. It stays on the order for sales to see.</p>
        <div class="row"><label class="btn">📷 Take photo<input type="file" id="pp-camera" accept="image/*" capture="environment" hidden></label>
          <label class="btn">🖼 From gallery<input type="file" id="pp-gallery" accept="image/*" hidden></label><span class="small muted" id="pp-up"></span></div>
        <div class="photos" id="pp-view"></div><div class="spacer"></div>
        <label class="row small"><input type="checkbox" id="pp-album"> Add this photo to the cake album</label>
        <div id="pp-album-fields" hidden><div class="spacer"></div>
          <label class="field">Category<input id="pp-cat" list="pp-cats" maxlength="60"><datalist id="pp-cats">${categories.map(c => `<option>${esc(c)}</option>`).join('')}</datalist></label>
          <label class="field">Minimum order (kg, optional)<input id="pp-min" type="number" min="0.1" step="0.1"></label></div>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="pp-save" disabled>✅ Mark prepared</button>`,
      onClose: () => { if (!done) resolve(false); },
    });
    const take = async e => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      $('#pp-up', m.el).textContent = 'Uploading…';
      try {
        photo = (await api('/cake-kitchen/photo', { method: 'POST', body: { data_url: await resizeImage(f, 1200) } })).url;
        $('#pp-view', m.el).innerHTML = `<span class="photo"><img src="${esc(photo)}" alt="Finished cake"></span>`;
        $('#pp-save', m.el).disabled = false;
      } catch (er) { fail(er); }
      $('#pp-up', m.el).textContent = '';
    };
    $('#pp-camera', m.el).onchange = take;
    $('#pp-gallery', m.el).onchange = take;
    $('#pp-album', m.el).onchange = e => { $('#pp-album-fields', m.el).hidden = !e.target.checked; };
    $('#pp-save', m.el).onclick = async () => {
      try {
        await api(`/cake-kitchen/${o.id}/prepared`, { method: 'POST', body: { photo, album: $('#pp-album', m.el).checked, category: $('#pp-cat', m.el).value, min_qty: $('#pp-min', m.el).value } });
        done = true; m.close(); resolve(true);
      } catch (er) { fail(er); }
    };
  });
}
views.cakekitchen = async main => {
  const st = ckState;
  const query = new URLSearchParams(Object.entries(st.f).filter(([, v]) => v)).toString();
  const b = await api(`/cake-kitchen/board${query ? `?${query}` : ''}`);
  const dated = st.f.from || st.f.to;
  const lists = { today: [...b.pending, ...b.inprocess, ...b.prepared], future: b.future, delayed: b.delayed };
  const list = st.tab === 'today' && st.stage !== 'all' ? b[st.stage] : lists[st.tab];
  const label = id => (id === 'today' && dated ? 'Orders in these dates' : CK_TABS.find(t => t[0] === id)[1]);
  const stageName = st.tab === 'today' && st.stage !== 'all' ? ` · ${CK_STAGES.find(t => t[0] === st.stage)[1]}` : '';
  const title = `${label(st.tab)}${stageName}${dated ? ` · ${st.f.from ? fmtDate(st.f.from) : ''} to ${st.f.to ? fmtDate(st.f.to) : ''}` : st.tab === 'today' ? ` · ${fmtDate(b.today)}` : ''}`;
  const isLate = o => o.status === 'open' && o.kitchen_by && o.kitchen_by < b.now;
  const chefPick = (o, attr) => {
    const me = b.chefs.find(c => c.name === S.user?.name);
    const current = st.chef[o.id] || (o.chef ? b.chefs.find(c => c.name === o.chef)?.id : me?.id) || '';
    return `<select ${attr}="${o.id}" aria-label="Chef for order ${o.id}">${current ? '' : '<option value="">Choose chef…</option>'}
      ${b.chefs.map(c => `<option value="${c.id}" ${String(c.id) === String(current) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`;
  };
  const actions = o => (o.status !== 'open' ? '' : o.stage === 'punched'
    ? `<div class="row">${chefPick(o, 'data-chef')}<button class="btn primary" data-start="${o.id}">▶ Start preparing</button></div>`
    : `<div class="row">${chefPick(o, 'data-move')}<button class="btn primary" data-prep="${o.id}">✅ Mark prepared</button></div>`);
  const card = o => `<div class="card kitchen-card ${isLate(o) ? 'late' : ''}">
      <div class="row"><strong class="grow">#${o.id} · ${esc(o.guest || '')}</strong>${ckBadge(o)}<button class="btn sm" data-sheet="${o.id}" title="Print cake order sheet" aria-label="Print cake order sheet for order ${o.id}">🖨</button></div>
      <div class="kitchen-by ${isLate(o) ? 'warn-text' : ''}">⏰ Ready by <strong>${esc(fmtWhen(o.kitchen_by))}</strong>${isLate(o) ? ' · LATE' : ''}</div>
      ${ckDetails(o)}
      ${o.status === 'open' ? `<div class="spacer"></div>${actions(o)}` : ''}
    </div>`;
  const tableRow = o => `<tr class="${isLate(o) ? 'late' : ''}">
      <td class="ck-actions"><button class="btn sm" data-show="${o.id}" title="Show order" aria-label="Show order ${o.id}">👁</button> <button class="btn sm" data-sheet="${o.id}" title="Print cake order sheet" aria-label="Print cake order sheet for order ${o.id}">🖨</button>${actions(o)}</td>
      <td>${esc(o.outlet || '')}</td><td>#${o.id}</td><td>${esc(fmtWhen((o.booked_at || '').slice(0, 16)))}</td><td>${ckBadge(o)}</td>
      <td>${esc(fmtDate(o.pickup_date))}</td><td>${esc(fmtHM(o.pickup_window))}</td><td class="${isLate(o) ? 'warn-text' : ''}">${esc(fmtWhen(o.kitchen_by))}</td>
      <td>${o.ready_at ? esc(fmtWhen(o.ready_at.slice(0, 16))) : ''}</td><td>${esc(ckWeights(o))}</td>
      <td>${esc(o.cakes.map(c => c.details.cake_type).join(', '))}</td><td>${esc(o.cakes.map(c => c.details.message || '').filter(Boolean).join(', '))}</td>
      <td>${esc(o.cakes.map(c => c.details.chef_note || '').filter(Boolean).join(', '))}</td><td>${o.cakes.map(c => voicePlayers(c.details)).join('')}</td>
      <td>${esc(ckAddons(o))}</td><td>${o.fulfillment === 'delivery' ? 'Delivery' : 'Take away'}</td></tr>`;
  main.innerHTML = `<div class="toolbar"><h1>Cake kitchen</h1><span class="muted small grow">Updates every minute</span><button class="btn" id="ck-refresh">↻ Refresh</button></div>
    <div class="ck-tiles">${CK_TABS.map(([id, name]) => `<button class="ck-tile ${st.tab === id ? 'on' : ''} ${id === 'delayed' && b.delayed.length ? 'bad' : ''}" data-cktab="${id}">
      <span class="v">${lists[id].length}</span><span class="l">${esc(label(id))}</span></button>`).join('')}</div>
    <div class="card ck-search"><label class="field small">Delivery from<input type="date" data-f="from" value="${esc(st.f.from)}"></label>
      <label class="field small">Delivery to<input type="date" data-f="to" value="${esc(st.f.to)}"></label>
      <label class="field small">Time from<input type="time" data-f="time_from" value="${esc(st.f.time_from)}"></label>
      <label class="field small">Time to<input type="time" data-f="time_to" value="${esc(st.f.time_to)}"></label>
      ${b.outlets.length > 1 ? `<label class="field small">Outlet<select data-f="outlet"><option value="">All outlets</option>${b.outlets.map(o => `<option value="${o.id}" ${String(o.id) === String(st.f.outlet) ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></label>` : ''}
      <button class="btn primary" id="ck-search">Search</button>${query ? '<button class="btn" id="ck-clear">Clear</button>' : ''}</div>
    ${st.tab === 'today' ? `<div class="tabs ck-stages">${CK_STAGES.map(([id, name]) => `<button class="tab ${st.stage === id ? 'active' : ''}" data-ckstage="${id}">${name} (${id === 'all' ? lists.today.length : b[id].length})</button>`).join('')}</div>` : ''}
    <div class="toolbar"><h2 class="grow">${esc(title)} (${list.length})</h2>
      <button class="btn" data-print="sheets" ${list.length ? '' : 'disabled'}>🖨 All order sheets</button><button class="btn" data-print="consolidated" ${list.length ? '' : 'disabled'}>🖨 Consolidated</button><button class="btn" data-print="product" ${list.length ? '' : 'disabled'}>🖨 Product totals</button>
      <div class="seg ck-look"><button data-look="tile" class="${st.look === 'tile' ? 'on' : ''}">Tiles</button><button data-look="table" class="${st.look === 'table' ? 'on' : ''}">Table</button></div></div>
    ${!list.length ? `<div class="empty card">No cakes under ${esc(label(st.tab))}${esc(stageName)}.</div>` : st.look === 'tile' ? `<div class="kitchen-grid">${list.map(card).join('')}</div>`
      : `<div class="card table-wrap"><table class="ck-table"><thead><tr><th>Action</th><th>Outlet</th><th>Order</th><th>Booked</th><th>Status</th><th>Delivery date</th><th>Delivery time</th><th>Ready by</th><th>Prepared</th><th>Weight</th><th>Type</th><th>Message</th><th>Chef instructions</th><th>Voice</th><th>Options</th><th>Delivery type</th></tr></thead>
        <tbody>${list.map(tableRow).join('')}</tbody></table></div>`}`;
  const go = () => { if (currentView === 'cakekitchen') views.cakekitchen(main); };
  const orderOf = id => list.find(o => o.id === Number(id));
  main.onclick = async e => {
    if (e.target.closest('#ck-refresh') || e.target.closest('#ck-search')) return go();
    if (e.target.closest('#ck-clear')) { st.f = { from: '', to: '', time_from: '', time_to: '', outlet: '' }; return go(); }
    const tab = e.target.closest('[data-cktab]');
    if (tab) { st.tab = tab.dataset.cktab; st.stage = 'all'; return go(); }
    const stage = e.target.closest('[data-ckstage]');
    if (stage) { st.stage = stage.dataset.ckstage; return go(); }
    const look = e.target.closest('[data-look]');
    if (look) { st.look = look.dataset.look; return go(); }
    const print = e.target.closest('[data-print]');
    if (print) return printHtml(print.dataset.print === 'sheets' ? list.map(ckSheetHtml).join('') : print.dataset.print === 'consolidated' ? ckConsolidatedHtml(list, title) : ckProductHtml(list, title));
    const sheet = e.target.closest('[data-sheet]');
    if (sheet) return printHtml(ckSheetHtml(orderOf(sheet.dataset.sheet)));
    const show = e.target.closest('[data-show]');
    if (show) { const o = orderOf(show.dataset.show); modal({ title: `Order #${o.id} · ${o.guest || ''}`, wide: true, body: `<div class="kitchen-by">⏰ Ready by <strong>${esc(fmtWhen(o.kitchen_by))}</strong></div>${ckDetails(o)}` }); return; }
    const start = e.target.closest('[data-start]');
    if (start) {
      const id = start.dataset.start, chef = $(`[data-chef="${id}"]`, main).value;
      if (!chef) return toast('Choose the chef first', true);
      const name = b.chefs.find(c => String(c.id) === chef)?.name;
      if (!(await confirmBox(`Start preparing order #${id} with ${name}?`, 'Yes, start'))) return;
      try { await api(`/cake-kitchen/${id}/assign`, { method: 'POST', body: { chef_id: Number(chef) } }); delete st.chef[id]; toast(`#${id} is in process with ${name}`); go(); } catch (er) { fail(er); }
      return;
    }
    const prep = e.target.closest('[data-prep]');
    if (prep && await ckPreparedBox(orderOf(prep.dataset.prep), b.categories)) { toast(`#${prep.dataset.prep} prepared, now with sales`); go(); }
  };
  main.onchange = async e => {
    const f = e.target.closest('[data-f]');
    if (f) { st.f[f.dataset.f] = f.value; return; }
    const pick = e.target.closest('[data-chef]');
    if (pick) { st.chef[pick.dataset.chef] = pick.value; return; }
    const sel = e.target.closest('[data-move]'); if (!sel || !sel.value) return;
    try { const r = await api(`/cake-kitchen/${sel.dataset.move}/assign`, { method: 'POST', body: { chef_id: Number(sel.value) } }); toast(`#${r.id} given to ${r.chef}`); go(); } catch (er) { fail(er); }
  };
  clearTimeout(views.cakekitchen.timer);
  const tick = () => { if ($('.modal')) views.cakekitchen.timer = setTimeout(tick, 60_000); else go(); };
  views.cakekitchen.timer = setTimeout(tick, 60_000);
};

// ---------- View: Dispatch ----------
// Prepared deliveries: where to go, who receives it, and what to collect.
views.dispatch = async main => {
  const list = await api('/dispatch');
  main.innerHTML = `<div class="toolbar"><h1>Dispatch</h1><span class="grow"></span><button class="btn" id="dp-refresh">↻ Refresh</button></div>
    ${list.length ? `<div class="kitchen-grid">${list.map(o => `<div class="card">
      <div class="row"><strong class="grow">#${o.id} · ${esc(fmtDate(o.pickup_date))} ${esc(fmtHM(o.pickup_window))}</strong>${o.storage_spot ? `<span class="badge">📍 ${esc(o.storage_spot)}</span>` : ''}</div>
      <div>${esc(o.customer_name || '')} ${o.customer_phone ? `· <a href="tel:${esc(o.customer_phone)}">${esc(o.customer_phone)}</a>` : ''}</div>
      ${o.recipient_name || o.recipient_phone ? `<div>Recipient: <strong>${esc(o.recipient_name || '')}</strong> ${o.recipient_phone ? `· <a href="tel:${esc(o.recipient_phone)}">${esc(o.recipient_phone)}</a>` : ''}</div>` : ''}
      <div class="dispatch-addr">📍 ${esc(o.delivery_address || '')}</div>
      ${o.delivery_note ? `<div class="small">📝 ${esc(o.delivery_note)}</div>` : ''}
      <div class="small muted">${esc(o.summary || '')}${o.outlet ? ` · from ${esc(o.outlet)}` : ''}</div>
      <div class="spacer"></div>
      <div class="row">${o.balance > 0.009 ? `<span class="doc-due grow">Collect ${money(o.balance)}</span>` : '<span class="badge paid grow">Paid</span>'}
        <button class="btn primary" data-deliver="${o.id}">Delivered</button></div></div>`).join('')}</div>`
      : '<div class="empty card">No prepared deliveries waiting.</div>'}`;
  const go = () => views.dispatch(main);
  main.onclick = async e => {
    if (e.target.closest('#dp-refresh')) return go();
    const b = e.target.closest('[data-deliver]'); if (!b) return;
    const o = list.find(x => x.id === Number(b.dataset.deliver));
    let payments = [];
    if (o.balance > 0.009) {
      payments = await payModal({ title: `Collect balance · #${o.id}`, due: o.balance });
      if (!payments) return;
    } else if (!(await confirmBox(`Order #${o.id} delivered to ${o.recipient_name || o.customer_name || 'the guest'}?`, 'Delivered'))) return;
    try { await api(`/dispatch/${o.id}/delivered`, { method: 'POST', body: { payments } }); toast(`#${o.id} delivered`); go(); } catch (er) { fail(er); }
  };
};

// ---------- View: Cake menu (dashboard) ----------
// The flavour price list, additional options and the design album the cake order form uses.
let cakeMenuTab = 'flavours';
views.cakemenu = async main => {
  const menu = await api('/cake-menu?all=1');
  const tabs = [['flavours', `Flavours (${menu.flavours.length})`], ['addons', `Additional options (${menu.addons.length})`], ['album', `Album (${menu.album.length})`]];
  const off = x => (x.active ? '' : ' <span class="badge cancelled">Off</span>');
  const body = {
    flavours: () => `<div class="toolbar"><span class="muted small grow">One row per flavour, with its price and its own eggless price per unit (leave eggless empty if it isn't made eggless). The biller picks Egg or Eggless on each cake.</span>
        <button class="btn" id="cm-paste">📋 Paste a list</button><button class="btn primary" data-new="flavours">+ Add flavour</button></div>
      <div class="card table-wrap" style="padding:0">${menu.flavours.length ? `<table><thead><tr><th>Flavour</th><th class="num">Price per unit</th><th class="num">Eggless per unit</th></tr></thead><tbody>
        ${menu.flavours.map(f => `<tr class="click" data-edit="${f.id}"><td>${esc(f.name)}${off(f)}</td><td class="num">${money(f.price)}</td><td class="num">${f.eggless_price != null ? money(f.eggless_price) : '<span class="muted">not made</span>'}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No flavours yet.</div>'}</div>`,
    addons: () => `<div class="toolbar"><span class="muted small grow">Fixed: a set price. Per unit: price × the cake's quantity (e.g. ₹2000 per kg). Price at order: staff type the price each time.</span>
        <button class="btn primary" data-new="addons">+ Add option</button></div>
      <div class="card table-wrap" style="padding:0">${menu.addons.length ? `<table><thead><tr><th>Option</th><th>Type</th><th class="num">Price</th><th>Unit</th><th class="num">GST</th></tr></thead><tbody>
        ${menu.addons.map(a => `<tr class="click" data-edit="${a.id}"><td>${esc(a.name)}${off(a)}</td><td>${ADDON_CHARGE[a.charge]}</td><td class="num">${a.charge === 'dynamic' ? '—' : money(a.price)}</td>
          <td>${esc(a.unit || '')}</td><td class="num">${a.gst_rate}%</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No options yet.</div>'}</div>`,
    album: () => `<div class="toolbar"><span class="muted small grow">Designs staff can pick on the cake order form. Give each a category so they are easy to find.</span>
        <label class="btn primary"><input type="file" id="cm-file" accept="image/*" multiple hidden>+ Add designs</label></div>
      ${menu.album.length ? `<div class="album-grid">${menu.album.map(a => `<button type="button" class="album-tile" data-edit="${a.id}"><img src="${esc(a.photo)}" alt="" loading="lazy">
        <span class="small">${esc(a.name || '')}${a.category ? ` <span class="muted">· ${esc(a.category)}</span>` : ''}${off(a)}</span></button>`).join('')}</div>` : '<div class="empty card">No designs yet.</div>'}`,
  };
  main.innerHTML = `<div class="toolbar"><h1>Cake menu</h1></div>
    <div class="tabs">${tabs.map(([k, l]) => `<button class="tab ${k === cakeMenuTab ? 'active' : ''}" data-tab="${k}">${l}</button>`).join('')}</div><div class="spacer"></div>
    ${body[cakeMenuTab]()}`;
  const go = () => views.cakemenu(main);
  const path = { flavours: 'cake-flavours', addons: 'cake-addons', album: 'cake-album' }[cakeMenuTab];
  const edit = x => {
    const isNew = !x.id;
    const fields = {
      flavours: `<label class="field full">Flavour *<input name="name" value="${esc(x.name)}" maxlength="80" placeholder="Black Forest"></label>
        <label class="field">Price per unit *<input name="price" type="number" min="0" step="1" value="${esc(x.price ?? '')}"></label>
        <label class="field">Eggless price per unit<input name="eggless_price" type="number" min="0" step="1" placeholder="Not made eggless" value="${esc(x.eggless_price ?? '')}"></label>`,
      addons: `<label class="field full">Option *<input name="name" value="${esc(x.name)}" maxlength="80"></label>
        <label class="field">Charge<select name="charge">${Object.entries(ADDON_CHARGE).map(([k, l]) => `<option value="${k}" ${k === (x.charge || 'fixed') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field">Price<input name="price" type="number" min="0" step="1" value="${esc(x.price ?? '')}"></label>
        <label class="field">Unit<select name="unit"><option value="">—</option>${menu.uoms.map(u => `<option ${u === x.unit ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></label>
        <label class="field">GST %<input name="gst_rate" type="number" min="0" max="28" step="0.5" value="${esc(x.gst_rate ?? 5)}"></label>`,
      album: `<div class="full"><img src="${esc(x.photo)}" alt="" class="album-preview"></div><input type="hidden" name="photo" value="${esc(x.photo)}">
        <label class="field">Category<input name="category" list="cm-cats" value="${esc(x.category)}" maxlength="60"><datalist id="cm-cats">${[...new Set(menu.album.map(a => a.category).filter(Boolean))].map(c => `<option>${esc(c)}</option>`).join('')}</datalist></label>
        <label class="field">Name<input name="name" value="${esc(x.name)}" maxlength="80"></label>`,
    }[cakeMenuTab];
    const m = modal({
      title: isNew ? 'Add' : 'Edit',
      body: `<div class="form">${fields}<label class="check full"><input type="checkbox" name="active" ${x.active === 0 ? '' : 'checked'}> In use</label></div>`,
      foot: `${isNew ? '' : '<button class="btn danger" id="cm-del">Delete</button>'}<span class="grow"></span><button class="btn" data-close>Cancel</button><button class="btn primary" id="cm-save">Save</button>`,
    });
    $('#cm-save', m.el).onclick = async () => {
      try { await api(isNew ? `/${path}` : `/${path}/${x.id}`, { method: isNew ? 'POST' : 'PUT', body: readForm(m.el) }); m.close(); go(); } catch (er) { fail(er); }
    };
    $('#cm-del', m.el)?.addEventListener('click', async () => {
      if (!(await confirmBox('Delete this? Orders already taken keep their copy.', 'Delete', true))) return;
      try { await api(`/${path}/${x.id}`, { method: 'DELETE' }); m.close(); go(); } catch (er) { fail(er); }
    });
  };
  main.onclick = async e => {
    const t = e.target.closest('[data-tab]');
    if (t) { cakeMenuTab = t.dataset.tab; return go(); }
    const n = e.target.closest('[data-new]');
    if (n) return edit({});
    const r = e.target.closest('[data-edit]');
    if (r) return edit(menu[cakeMenuTab].find(x => x.id === Number(r.dataset.edit)));
    if (e.target.closest('#cm-paste')) {
      const m = modal({
        title: 'Paste flavours',
        body: `<p class="small muted">One per line: the name, @ the price per unit, and optionally @ the eggless price. For example:<br><code>Black Forest@700@850</code><br><code>Rasmalai@1100</code></p>
          <textarea id="cm-list" rows="12" class="block"></textarea>`,
        foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="cm-add">Add them</button>',
      });
      $('#cm-add', m.el).onclick = async () => {
        const rows = lines($('#cm-list', m.el).value).map(l => l.split('@')).map(([nm, p, e]) => ({ name: (nm || '').trim().replace(/\s*-\s*$/, ''), price: Number(String(p || '').replace(/[^\d.]/g, '')),
          eggless_price: String(e || '').replace(/[^\d.]/g, '') === '' ? null : Number(String(e).replace(/[^\d.]/g, '')) }));
        const bad = rows.filter(r => !r.name || !(r.price >= 0) || Number.isNaN(r.price));
        if (!rows.length || bad.length) return toast(bad.length ? `Check: ${bad[0].name || '(no name)'}` : 'Paste at least one line', true);
        const have = new Set(menu.flavours.map(f => f.name.toLowerCase()));
        let added = 0;
        for (const r of rows) {
          if (have.has(r.name.toLowerCase())) continue;
          try { await api('/cake-flavours', { method: 'POST', body: r }); have.add(r.name.toLowerCase()); added++; } catch (er) { fail(er); break; }
        }
        m.close(); toast(`${added} flavour${added === 1 ? '' : 's'} added${rows.length - added ? `, ${rows.length - added} already there` : ''}`); go();
      };
    }
  };
  $('#cm-file', main)?.addEventListener('change', async e => {
    const files = [...e.target.files];
    for (const f of files) {
      try {
        const { url } = await api('/uploads', { method: 'POST', body: { data_url: await resizeImage(f, 1200) } });
        await api('/cake-album', { method: 'POST', body: { photo: url, name: f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ') } });
      } catch (er) { fail(er); }
    }
    toast(`${files.length} design${files.length === 1 ? '' : 's'} added`); go();
  });
};

// ---------- Bill extras: returns, waive off, feedback, history, payment changes, e-invoice ----------
const PAY_NAME = { petty: 'Petty cash', cash: 'Cash', card: 'Card', upi: 'UPI', bank: 'Bank', cheque: 'Cheque', other: 'Other', credit: 'Account credit', wallet: 'Wallet', gift: 'Gift card', online: 'Paid online' };
function orderExtrasHtml(o) {
  const bits = [o.pax ? `👪 ${o.pax} pax` : '', o.served_by ? `🧑‍💼 Served by ${esc(o.served_by)}` : '', o.counter ? `🖥 ${esc(o.counter)}` : '',
    o.platform ? `🛵 ${esc(o.platform)} ${esc(o.platform_order_no || '')} · commission ${money(o.platform_commission)}` : '',
    o.tip ? `🙏 Tip ${money(o.tip)} (${esc(PAY_NAME[o.tip_method] || o.tip_method || '')})` : '', o.waived ? `✂️ Waived off ${money(o.waived)}` : '',
    o.irn ? `🧾 IRN ${esc(o.irn.slice(0, 12))}… · Ack ${esc(o.irn_ack_no || '')}` : ''].filter(Boolean);
  return bits.length ? `<div class="small" style="margin-top:8px">${bits.join(' · ')}</div>` : '';
}
function returnModal(o) {
  return new Promise(resolve => {
    let done = false;
    const items = o.items.filter(i => i.qty - (i.returned_qty || 0) > 0);
    const refunds = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank', 'Bank'], ['other', 'Other'], ...(o.customer_id ? [['wallet', 'Into the customer’s wallet']] : []),
      ...(o.payments.some(p => p.method === 'gift') ? [['gift', 'Back onto the gift card']] : []), ['none', 'No refund']];
    const first = o.payments.find(p => p.amount > 0)?.method;
    const m = modal({
      title: `Sales return · ${billNo(o)}`,
      body: `<p class="small muted">Enter what comes back. A credit note is made and the money goes back the way you choose.</p>
        <table class="small"><thead><tr><th>Item</th><th class="num">Can return</th><th class="num">Returning</th></tr></thead><tbody>
        ${items.map(i => `<tr><td>${esc(itemLabel(i))}</td><td class="num">${fmtQty(i.qty - (i.returned_qty || 0))}</td>
          <td class="num"><input type="number" data-ret="${i.id}" min="0" max="${i.qty - (i.returned_qty || 0)}" step="any" value="0" style="width:90px"></td></tr>`).join('')}</tbody></table>
        <div class="form" style="margin-top:10px"><label class="field full">Reason *<input id="rt-reason" maxlength="200" placeholder="e.g. Stale, wrong item"></label>
          <label class="field">Refund<select id="rt-method">${refunds.map(([k, l]) => `<option value="${k}" ${k === first ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="check"><input type="checkbox" id="rt-restock"> Put the items back in stock</label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn danger" id="rt-go">Make credit note</button>',
      onClose: () => { if (!done) resolve(false); },
    });
    $('#rt-go', m.el).onclick = async () => {
      const lines = $$('[data-ret]', m.el).map(x => ({ item_id: Number(x.dataset.ret), qty: Number(x.value) })).filter(x => x.qty > 0);
      if (!lines.length) return toast('Enter how many come back', true);
      const reason = $('#rt-reason', m.el).value.trim();
      if (!reason) { toast('Say why it is returned', true); return $('#rt-reason', m.el).focus(); }
      try {
        const r = await api(`/orders/${o.id}/return`, { method: 'POST', body: { items: lines, reason, refund_method: $('#rt-method', m.el).value, restock: $('#rt-restock', m.el).checked, taken_by: staff() } });
        done = true; m.close(); toast(`↩️ Credit note ${r.invoice_no || ''} made`); resolve(true);
        if (await confirmBox('Print the credit note?', 'Print')) printOrders([r.id], 'receipt');
      } catch (e) { fail(e); }
    };
  });
}
function waiveModal(o, bal) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: `Waive off · ${billNo(o)}`,
      body: `<p>${money(bal)} is still to collect. Waiving takes it off the bill (it shows in the audit report).</p>
        <div class="form"><label class="field">Amount to waive<input id="wv-amt" type="number" min="0.01" step="0.01" max="${bal}" value="${bal}"></label>
        <label class="field full">Reason *<input id="wv-reason" maxlength="200" placeholder="e.g. Short change, regular customer"></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn danger" id="wv-go">Waive off</button>',
      onClose: () => { if (!done) resolve(false); },
    });
    $('#wv-go', m.el).onclick = async () => {
      const reason = $('#wv-reason', m.el).value.trim();
      if (!reason) return toast('Say why it is waived', true);
      try { await api(`/orders/${o.id}/waive`, { method: 'POST', body: { amount: Number($('#wv-amt', m.el).value), reason } }); done = true; m.close(); toast('Waived off'); resolve(true); } catch (e) { fail(e); }
    };
  });
}
function feedbackModal(o) {
  let rating = 5;
  const m = modal({
    title: `Feedback · ${billNo(o)}`,
    body: `<div class="pay-methods" id="fb-stars">${[1, 2, 3, 4, 5].map(n => `<button class="opt" data-star="${n}">${'★'.repeat(n)}</button>`).join('')}</div>
      <label class="field full">What did they say?<textarea id="fb-c" rows="3" maxlength="500"></textarea></label>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="fb-go">Save</button>',
  });
  const paint = () => $$('[data-star]', m.el).forEach(b => b.classList.toggle('sel', Number(b.dataset.star) === rating));
  m.el.addEventListener('click', e => { const b = e.target.closest('[data-star]'); if (b) { rating = Number(b.dataset.star); paint(); } });
  paint();
  $('#fb-go', m.el).onclick = async () => {
    try { await api(`/orders/${o.id}/feedback`, { method: 'POST', body: { rating, comment: $('#fb-c', m.el).value } }); m.close(); toast('Thanks — feedback saved'); } catch (e) { fail(e); }
  };
}
const AUDIT_NAME = { kitchen_made: 'Kitchen made it?', print: 'Printed', reprint: 'Reprinted', cancel: 'Cancelled after print / KOT', payment_method: 'Payment method changed', payment_added: 'Payment added after print',
  item_void: 'Item taken off after KOT', table_void: 'Table cancelled', waive: 'Waived off', return: 'Sales return' };
async function auditModal(o) {
  let rows;
  try { rows = await api(`/orders/${o.id}/audit`); } catch (e) { return fail(e); }
  modal({
    title: `History · ${billNo(o)}`, wide: true,
    body: rows.length ? `<table class="small"><thead><tr><th>When</th><th>Change</th><th>Item / payment</th><th>Old</th><th>New</th><th>By</th><th>Reason</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${esc(fmtDateTime(r.at))}</td><td>${esc(AUDIT_NAME[r.action] || r.action)}</td><td>${esc(r.item || '')}</td><td>${esc(r.old_value ?? '')}</td><td>${esc(r.new_value ?? '')}</td><td>${esc(r.by || '')}</td><td>${esc(r.reason || '')}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">No changes after printing.</div>',
    foot: '<button class="btn primary" data-close>Close</button>',
  });
}
function payMethodModal(o, pid) {
  const p = o.payments.find(x => x.id === pid);
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: 'Change how it was paid',
      body: `<p>${money(p.amount)} recorded as <strong>${esc(PAY_NAME[p.method] || p.method)}</strong>.</p>
        <div class="form"><label class="field">Actually paid by<select id="pmx-m">${['cash', 'card', 'upi', 'bank', 'cheque', 'other'].filter(x => x !== p.method).map(x => `<option value="${x}">${PAY_NAME[x]}</option>`).join('')}</select></label>
        <label class="field full">Reason *<input id="pmx-r" maxlength="200" placeholder="e.g. Pressed cash by mistake"></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="pmx-go">Change</button>',
      onClose: () => { if (!done) resolve(false); },
    });
    $('#pmx-go', m.el).onclick = async () => {
      const reason = $('#pmx-r', m.el).value.trim();
      if (!reason) return toast('Say why it changes', true);
      try { await api(`/payments/${pid}/method`, { method: 'POST', body: { method: $('#pmx-m', m.el).value, reason } }); done = true; m.close(); toast('Payment changed'); resolve(true); } catch (e) { fail(e); }
    };
  });
}
async function downloadApi(path, name) {
  const res = await fetch(`/api${path}`, { headers: { 'x-cg-app': APP } });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Download failed');
  saveBlob(await res.blob(), name);
}
function einvoiceModal(o) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: `E-invoice · ${billNo(o)}`, wide: true,
      body: `<ol class="small"><li>Download the JSON and upload it on the e-invoice portal (IRP).</li><li>Copy the IRN, acknowledgement and signed QR code it gives back into the boxes below.</li></ol>
        <div class="row"><button class="btn" id="ei-json">⬇ This bill's JSON</button><button class="btn" id="ei-month">⬇ All B2B bills this month without an IRN</button></div>
        <div class="form" style="margin-top:12px">
          <label class="field full">IRN (64 characters)<input id="ei-irn" maxlength="64" value="${esc(o.irn || '')}" style="font-family:monospace"></label>
          <label class="field">Ack no.<input id="ei-ack" maxlength="20" value="${esc(o.irn_ack_no || '')}"></label>
          <label class="field">Ack date<input id="ei-dt" placeholder="YYYY-MM-DD HH:MM:SS" value="${esc(o.irn_ack_date || '')}"></label>
          <label class="field full">Signed QR code<textarea id="ei-qr" rows="3">${esc(o.irn_qr || '')}</textarea></label></div>
        <div id="ei-img" class="c"></div>`,
      foot: '<button class="btn" data-close>Close</button><button class="btn primary" id="ei-save">Save IRN</button>',
      onClose: () => { if (!done) resolve(false); },
    });
    const file = String(o.invoice_no).replace(/\W+/g, '_');
    $('#ei-json', m.el).onclick = () => downloadApi(`/orders/${o.id}/einvoice.json`, `einvoice-${file}.json`).catch(fail);
    $('#ei-month', m.el).onclick = () => downloadApi(`/einvoice.json?from=${todayStr().slice(0, 8)}01&to=${todayStr()}`, `einvoice-${todayStr().slice(0, 7)}.json`).catch(fail);
    if (o.irn) fetch(`/api/orders/${o.id}/irn-qr.svg`, { headers: { 'x-cg-app': APP } }).then(r => (r.ok ? r.blob() : null)).then(b => { if (b) $('#ei-img', m.el).innerHTML = `<img src="${URL.createObjectURL(b)}" alt="QR" style="width:160px">`; }).catch(() => {});
    $('#ei-save', m.el).onclick = async () => {
      try {
        await api(`/orders/${o.id}/irn`, { method: 'PUT', body: { irn: $('#ei-irn', m.el).value.trim(), ack_no: $('#ei-ack', m.el).value.trim(), ack_date: $('#ei-dt', m.el).value.trim(), signed_qr: $('#ei-qr', m.el).value.trim() } });
        done = true; m.close(); toast('IRN saved — it prints on the bill'); resolve(true);
      } catch (e) { fail(e); }
    };
  });
}
function walletTopUp(c) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: `Top up ${c.name}'s wallet`,
      body: `<p>Balance now ${money(c.wallet_balance || 0)}. The money is spent later as a payment.</p>
        <div class="form"><label class="field">Amount<input id="wt-amt" type="number" min="1" step="1" inputmode="decimal"></label>
        <label class="field">Paid by<select id="wt-m">${[['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['other', 'Other']].map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
        <label class="field full">Note<input id="wt-note" maxlength="120"></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="wt-go">Top up</button>',
      onClose: () => { if (!done) resolve(false); },
    });
    setTimeout(() => $('#wt-amt', m.el).focus(), 30);
    $('#wt-go', m.el).onclick = async () => {
      try {
        const r = await api(`/customers/${c.id}/wallet`, { method: 'POST', body: { amount: Number($('#wt-amt', m.el).value), method: $('#wt-m', m.el).value, note: $('#wt-note', m.el).value } });
        done = true; m.close(); toast(`👛 Wallet now ${money(r.balance)}`);
        if (cart.customer?.id === c.id) cart.customer.wallet_balance = r.balance;
        resolve(true);
      } catch (e) { fail(e); }
    };
  });
}

// ---------- View: KOTs (kitchen display) ----------
let kotTimer = null;
views.kots = async main => {
  const ks = await api('/kots');
  const works = can('kot');   // R79: only the live kitchen acts on a KOT; others can see where it has got to
  const open = ks.filter(k => !k.done_at), done = ks.filter(k => k.done_at).slice(0, 20);
  const age = k => Math.max(0, Math.round((Date.now() - new Date(k.created_at.replace(' ', 'T')).getTime()) / 60000));
  const cancel = k => k.kind === 'cancel';
  const action = k => !works || k.done_at ? ''
    : cancel(k) ? `<button class="btn primary block" data-done="${k.id}">✓ Seen</button>`
    : k.accepted_at ? `<button class="btn primary block" data-done="${k.id}">✓ Finished</button>`
    : `<button class="btn primary block" data-accept="${k.id}">✓ Accept</button>`;
  const status = k => cancel(k) ? '' : k.done_at ? `Finished${k.done_by ? ` by ${esc(k.done_by)}` : ''}`
    : k.accepted_at ? `<strong>In the kitchen</strong>${k.accepted_by ? `: accepted by ${esc(k.accepted_by)} at ${esc(fmtHM(k.accepted_at.slice(11, 16)))}` : ''}`
    : '<strong>New</strong>: waiting for the kitchen to accept';
  const card = k => `<div class="card kot-card ${k.done_at ? 'done' : cancel(k) ? 'cancel' : age(k) >= 15 ? 'late' : k.accepted_at ? 'accepted' : ''}" data-kot="${k.id}">
    <div class="row"><strong class="grow">${cancel(k) ? 'CANCEL ' : ''}KOT ${k.kot_no} · ${esc(k.counter_name)}</strong><span class="small muted">${k.done_at ? `finished ${esc(fmtHM(k.done_at.slice(11, 16)))}` : `${age(k)} min`}</span></div>
    <div class="small muted">${k.table_label ? `🍽 Table ${esc(k.table_label)}` : 'Counter sale'}${k.taken_by ? ` · ${esc(k.taken_by)}` : ''}</div>
    <ul class="kot-items">${k.items.map(i => `<li><strong>${fmtQty(i.qty)} ×</strong> ${esc(itemLabel(i))}${i.note ? `<div class="small">↳ ${esc(i.note)}</div>` : ''}</li>`).join('')}</ul>
    ${cancel(k) && !k.done_at ? '<div class="small"><strong>Do not make these</strong></div>' : ''}
    ${k.print_error ? `<div class="small err-text">⚠ Kitchen printer: ${esc(k.print_error)}</div>` : ''}
    ${status(k) ? `<div class="small">${status(k)}</div>` : ''}
    ${action(k)}</div>`;
  main.innerHTML = `<div class="toolbar"><h1>KOTs</h1><span class="grow small muted">${works ? 'Accept a KOT when you start it, and mark it finished when it leaves the counter.' : 'The live kitchen accepts and finishes each KOT. You can see here where it has got to.'}</span><button class="btn" id="kt-ref">↻ Refresh</button></div>
    ${open.length ? `<div class="kot-grid">${open.map(card).join('')}</div>` : '<div class="empty card">Nothing waiting 👍</div>'}
    ${done.length ? `<h3 style="margin-top:16px">Finished today</h3><div class="kot-grid">${done.map(card).join('')}</div>` : ''}`;
  main.onclick = async e => {
    const b = e.target.closest('[data-accept], [data-done]');
    if (b) { try { await api(`/kots/${b.dataset.accept || b.dataset.done}/${b.dataset.accept ? 'accept' : 'done'}`, { method: 'POST' }); views.kots(main); } catch (er) { fail(er); } }
  };
  $('#kt-ref').onclick = () => views.kots(main);
  clearInterval(kotTimer);
  kotTimer = setInterval(() => { if (currentView === 'kots' && document.body.contains(main) && !document.querySelector('.modal-bg')) views.kots(main).catch(() => {}); else if (currentView !== 'kots') clearInterval(kotTimer); }, 20000);
};

// R79: the live kitchen's reports, for its own shop, with no prices.
const KOT_REPORT_TABS = [['kot_time', '⏱ KOT process time'], ['kot_slips', '🚫 Cancel KOTs']];
let kotRep = { kind: 'kot_time', range: 'today', from: '', to: '' };
views.kotreports = async main => {
  const s = kotRep;
  const params = { kind: s.kind, range: s.range, ...(s.range === 'custom' ? { from: s.from || todayStr(), to: s.to || s.from || todayStr() } : {}) };
  let model = null, err = null;
  await api(`/report?${new URLSearchParams(params)}`).then(m => { model = m; }).catch(e => { err = e.message; });
  main.innerHTML = `<div class="toolbar"><h1>⏱ KOT reports</h1></div>
    <div class="row">${KOT_REPORT_TABS.map(([k, l]) => `<button class="btn ${k === s.kind ? 'primary' : ''}" data-rep="${k}">${l}</button>`).join('')}</div><div class="spacer"></div>
    <div class="card"><div class="form">
      <label class="field">Date<select id="kq-range">${CASH_RANGES.map(([v, l]) => `<option value="${esc(v)}" ${s.range === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      ${s.range === 'custom' ? `<label class="field">From<input type="date" id="kq-from" value="${esc(s.from || todayStr())}"></label><label class="field">To<input type="date" id="kq-to" value="${esc(s.to || s.from || todayStr())}"></label>` : ''}
    </div></div><div class="spacer"></div>
    ${err ? `<div class="empty card">⚠️ ${esc(err)}</div>` : `<div class="toolbar"><h2 class="grow" style="margin:0">${esc(model.title)} <span class="muted small">· ${esc(model.period.label)}</span></h2><button class="btn" id="kq-print">🖨 Print</button></div>${reportBodyHtml(model, { plain: true })}`}`;
  const set = (k, v) => { kotRep = { ...kotRep, [k]: v }; views.kotreports(main); };
  [['#kq-range', 'range'], ['#kq-from', 'from'], ['#kq-to', 'to']].forEach(([id, k]) => $(id)?.addEventListener('change', e => set(k, e.target.value)));
  $('#kq-print')?.addEventListener('click', () => printHtml(reportPrintHtml(model)));
  main.onclick = e => { const b = e.target.closest('[data-rep]'); if (b) set('kind', b.dataset.rep); };
};

// ---------- View: Rush-hour cashiers (R38) ----------
views.rush = async main => {
  const paint = rows => {
    main.innerHTML = `<div class="toolbar"><h1>⚡ Rush-hour cashiers</h1></div>
      <p class="muted">Give a biller the cashier role and they bill and collect in one step at their till, within a minute. Turn it off when the rush is over. Every change is recorded.</p>
      <div class="card"><div class="table-wrap"><table class="table"><thead><tr><th>Biller</th><th>Outlet</th><th>Collects payments</th></tr></thead><tbody>
        ${rows.map(u => `<tr><td><strong>${esc(u.name)}</strong></td><td>${esc(u.outlet)}</td><td><label class="check"><input type="checkbox" data-rush="${u.id}" ${u.on ? 'checked' : ''}> ${u.on ? 'Biller and cashier' : 'Biller only'}</label></td></tr>`).join('') || '<tr><td colspan="3" class="muted">No active billers.</td></tr>'}
      </tbody></table></div></div>`;
    $$('[data-rush]', main).forEach(i => i.onchange = async () => {
      try { paint(await api(`/rush-cashiers/${i.dataset.rush}`, { method: 'POST', body: { on: i.checked } })); toast('Saved'); } catch (e) { fail(e); views.rush(main); }
    });
  };
  paint(await api('/rush-cashiers'));
};

// ---------- View: Sites and the cloud copy (R70, sites plan Stage 1) ----------
// On a site server: whether its work has reached the cloud copy. On the cloud copy: every site's figures and when each last reported.
const agoText = m => m == null ? 'Never' : m < 1 ? 'Just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min ago` : `${Math.floor(m / 1440)} days ago`;
let sitesDate = '', sitesBakery = '';
// ---------- BakeWise's own performance, on the BakeWise cloud (R128) ----------
views.company = async main => {
  const d = await api('/hub/company'), t = d.totals;
  const kpi = (v, l, bad) => `<div class="card kpi"><div class="v" ${bad ? 'style="color:var(--bad)"' : ''}>${v}</div><div class="l">${l}</div></div>`;
  const top = Math.max(1, ...d.months.flatMap(m => [m.billed, m.received]));
  const bar = (v, colour) => `<div style="height:8px;border-radius:4px;background:${colour};width:${v ? Math.max(1, v / top * 100) : 0}%"></div>`;
  const label = m => new Date(`${m}-15T12:00:00`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
  main.innerHTML = `<div class="toolbar"><h1>📈 Company</h1><span class="grow"></span><a class="btn primary" href="#/sites">+ Add a bakery</a></div>
    <p class="muted">BakeWise's own business. It does not use any bakery's sales, bills or customers. Money billed and received includes GST unless it says otherwise.</p>
    <div class="grid g4">
      ${kpi(t.bakeries, `Bakeries${t.joined_month ? ` · ${t.joined_month} joined this month` : ''}`)}
      ${kpi(t.subscribed, 'With a running subscription')}
      ${kpi(`${t.paid_outlets} / ${t.outlets}`, 'Outlets paid for / reporting')}
      ${kpi(money(t.yearly), 'Subscriptions running, a year, before GST')}
      ${kpi(money(t.billed_fy), `Billed since ${fmtDate(d.fy_start)} · ${money(t.billed_month)} this month`)}
      ${kpi(money(t.received_fy), `Received since ${fmtDate(d.fy_start)} · ${money(t.received_month)} this month`)}
      ${kpi(money(t.owed), 'Waiting to be paid')}
      ${kpi(money(t.overdue), 'Overdue', t.overdue > 0)}
    </div><div class="spacer"></div>
    <div class="card"><h2>Needs attention</h2>${d.attention.length ? `<ul class="alert-list">${d.attention.map(a => `<li class="${a.level === 'bad' ? 'due' : 'low'}">
      <a href="#/sites" data-open="${a.bakery}"><strong>${esc(a.name)}</strong></a> · ${esc(a.what)}${a.amount ? ` · ${money(a.amount)}` : ''}</li>`).join('')}</ul>` : '<p class="muted">Nothing needs attention.</p>'}</div>
    <div class="spacer"></div>
    <div class="card"><h2>Last 12 months</h2><p class="small muted"><span style="color:var(--brand)">■</span> Billed &nbsp; <span style="color:var(--warn)">■</span> Received</p>
      ${d.months.map(m => `<div style="display:grid;grid-template-columns:60px 1fr minmax(150px,auto);gap:10px;align-items:center;margin-bottom:8px">
        <span class="small">${esc(label(m.month))}</span><div style="display:grid;gap:3px">${bar(m.billed, 'var(--brand)')}${bar(m.received, 'var(--warn)')}</div>
        <span class="small" style="text-align:right">${money(m.billed)} · ${money(m.received)}${m.joined ? `<br>${m.joined} joined` : ''}</span></div>`).join('')}</div>
    <div class="spacer"></div>
    <div class="card"><h2>Bakeries</h2><div class="table-wrap"><table class="table"><thead><tr><th>Bakery ID</th><th>Bakery</th><th>Status</th><th>Package</th><th class="num">Outlets paid</th><th class="num">Reporting</th><th class="num">A year</th><th>Paid until</th><th>Last report</th><th class="num">Owed</th><th></th></tr></thead><tbody>
      ${d.bakeries.map(b => `<tr><td>${esc(b.code)}</td><td><strong>${esc(b.name)}</strong></td><td>${esc(b.state)}</td><td>${esc(b.package)}</td><td class="num">${b.paid_outlets}</td><td class="num">${b.outlets}</td>
        <td class="num">${money(b.yearly)}</td><td>${b.ends ? esc(fmtDate(b.ends)) : '—'}</td><td>${esc(agoText(b.minutes_ago))}</td><td class="num">${money(b.owed)}</td><td class="right"><button class="btn sm" data-open="${b.id}">Open</button></td></tr>`).join('') || '<tr><td colspan="11" class="muted">No bakeries yet.</td></tr>'}
    </tbody></table></div></div>`;
  main.onclick = e => {
    const x = e.target.closest('[data-open]');
    if (!x) return;
    sitesBakery = x.dataset.open; location.hash = '#/sites';
  };
};
views.sites = async main => {
  const go = () => views.sites(main);
  const q = new URLSearchParams(Object.entries({ date: sitesDate, bakery: sitesBakery }).filter(([, v]) => v));
  const st = await api(`/sync/status${String(q) ? `?${q}` : ''}`);
  if (st.role === 'hub') {
    // R120: invoicing. The chosen bakery's billing details and invoices; BakeWise's own details and prices for the admin.
    const bill = st.bakery ? await api(`/hub/bakeries/${st.bakery.id}/billing`) : null;
    const bset = can('admin') ? await api('/hub/billing/settings') : null;
    const stateOpts = (states, v) => `<option value="">Choose…</option>${Object.entries(states).map(([c, n]) => `<option value="${c}" ${c === v ? 'selected' : ''}>${c} ${esc(n)}</option>`).join('')}`;
    const invState = i => (i.status === 'cancelled' ? 'Cancelled' : i.status === 'paid' ? `Paid ${esc(i.paid_at)}` : i.overdue ? '⚠️ Overdue' : 'Waiting for payment');
    // R126: a package fills in the ticks; the ticks can then be changed.
    const planForm = (id, mods, limit) => `<label class="field">Package<select data-pkg="${id}"><option value="">${mods ? 'Custom' : 'Choose…'}</option>${Object.entries(st.packages).map(([k, p]) => `<option value="${k}" ${mods && p.modules.length === mods.length && p.modules.every(m => mods.includes(m)) ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select></label>
      <label class="field">Outlets in the plan<input type="number" min="1" max="9999" data-limit="${id}" value="${limit || ''}" placeholder="No limit"></label>
      <div class="field full">Modules<div class="chips">${Object.entries(st.modules).map(([k, m]) => `<label class="check chip" title="${esc(m.about)}"><input type="checkbox" data-mod="${id}" value="${k}" ${mods?.includes(k) ? 'checked' : ''}> ${esc(m.label)}</label>`).join('')}</div></div>`;
    const ticks = id => $$(`[data-mod="${id}"]`, main);
    const planBody = id => {
      const modules = ticks(id).filter(i => i.checked).map(i => i.value);
      if (!modules.length && $(`[data-pkg="${id}"]`, main).value !== 'pos') throw new Error('Choose a package');
      return { modules, outlet_limit: $(`[data-limit="${id}"]`, main).value };
    };
    const fig = st.figures, b = st.bakery, name = n => st.sites.find(x => x.site_no === n)?.name || `Site ${n}`;
    main.innerHTML = `<div class="toolbar"><h1>🌐 Sites & cloud copy</h1></div>
      <p class="muted">This is the BakeWise cloud. It holds every bakery in one database and keeps each bakery's records apart (R116). Figures are only as new as each site's last report.</p>
      ${st.backup?.error ? `<p class="small warn-text">⚠️ Backup problem: ${esc(st.backup.error)}</p>` : `<p class="small muted">${st.backup?.at ? `Last backup: ${esc(new Date(st.backup.at).toLocaleString('en-IN'))}` : 'No backup yet'}</p>`}
      <div class="card"><h2>Bakeries</h2><div class="table-wrap"><table class="table"><thead><tr><th>Bakery ID</th><th>Bakery</th><th class="num">Sites</th><th>Last updated</th><th></th></tr></thead><tbody>
        ${st.bakeries.map(x => `<tr><td>${esc(x.code)}</td><td><strong>${esc(x.name)}</strong></td><td class="num">${x.sites}</td><td>${esc(agoText(x.minutes_ago))}</td>
          <td class="right">${b && x.id === b.id ? '<span class="small muted">Showing</span>' : `<button class="btn sm" data-bakery="${x.id}">Show</button>`}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No bakeries yet.</td></tr>'}
      </tbody></table></div>
      ${can('admin') ? `<div class="form"><label class="field">New bakery<input id="si-bname" maxlength="80" placeholder="Bakery name"></label>${planForm('nb', null, null)}</div><button class="btn" id="si-badd">Add bakery</button>
        <div class="spacer"></div><p class="small muted">One bakery's export file holds everything the cloud has for that bakery and nothing of any other (R118). Keep export files as safely as a backup: they hold the bakery's sales.</p>
        ${b ? `<button class="btn" id="si-export">⬇ Export ${esc(b.name)}</button> ` : ''}<label class="btn">⬆ Restore a bakery from a file<input type="file" id="si-restore" accept=".gz,application/gzip" hidden></label>` : ''}</div>
      ${b ? `<div class="spacer"></div>
      <div class="card"><h2>${esc(b.name)}: plan</h2><p class="small muted">Bakery ID <strong>${esc(b.plan.code)}</strong>. It identifies the bakery and is not a password. Billing, cashier, day close, menu, staff, reports and the dashboard are always on. A change reaches each site the next time it reports, usually within a minute. Taking a module out deletes nothing: old records stay readable and started work can be finished.</p>
        ${can('admin') ? `<div class="form">${planForm('pl', b.plan.modules || Object.keys(st.modules), b.plan.outlet_limit)}</div><button class="btn primary" id="pl-save">Save plan</button>`
          : `<p>${esc((b.plan.modules || Object.keys(st.modules)).map(k => st.modules[k].label).join(', ') || 'POS & dashboard only')}</p>`}</div><div class="spacer"></div>
      <div class="card"><h2>${esc(b.name)}: sites</h2><div class="table-wrap"><table class="table"><thead><tr><th>Site</th><th>Name</th><th>Last updated</th><th class="num">Still waiting at the site</th><th>Clock</th><th>Version</th></tr></thead><tbody>
        ${st.sites.map(x => `<tr><td>${x.site_no}</td><td><strong>${esc(x.name)}</strong></td><td>${x.minutes_ago != null && x.minutes_ago > 15 ? '⚠️ ' : ''}${esc(agoText(x.minutes_ago))}</td>
          <td class="num">${x.pending || 0}</td><td>${x.clock_skew_s != null && Math.abs(x.clock_skew_s) > 300 ? `⚠️ ${Math.round(x.clock_skew_s / 60)} min out` : 'OK'}</td><td>${esc(x.app_version || '')}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No sites yet.</td></tr>'}
      </tbody></table></div></div><div class="spacer"></div>
      <div class="card"><div class="form"><label class="field">Business day<input type="date" id="si-date" value="${esc(st.date)}"></label></div>
        <h2>${esc(b.name)}: figures for ${esc(fmtDate(st.date))}</h2><div class="table-wrap"><table class="table"><thead><tr><th>Site</th><th>Outlet</th><th class="num">Bills</th><th class="num">Sales</th><th class="num">Money taken</th><th class="num">Refunded</th><th>Last bill no.</th></tr></thead><tbody>
        ${fig.map(r => `<tr><td>${esc(name(r.site_no))}</td><td>${esc(r.outlet || `Outlet ${r.outlet_id}`)}</td><td class="num">${r.bills}</td><td class="num">${money(r.sales)}</td><td class="num">${money(r.taken)}</td><td class="num">${money(r.refunded)}</td><td>${esc(r.last_bill || '')}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nothing received for this day.</td></tr>'}
      </tbody></table></div></div>
      <div class="spacer"></div><div class="card"><h2>${esc(b.name)}: WhatsApp messages in ${esc(new Date(`${st.date.slice(0, 7)}-15T12:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }))}</h2>
        <p class="small muted">Messages WhatsApp accepted, per outlet, for the calendar month of the business day above. The plan includes ${(st.whatsapp?.[0]?.included || 1000).toLocaleString('en-IN')} per outlet a month; above that goes on the bakery's invoice at cost (R119).</p>
        <div class="table-wrap"><table class="table"><thead><tr><th>Site</th><th>Outlet</th><th class="num">Sent</th><th class="num">Included</th><th class="num">Above the plan</th></tr></thead><tbody>
        ${(st.whatsapp || []).map(r => `<tr><td>${esc(name(r.site_no))}</td><td>${esc(r.outlet || `Outlet ${r.outlet_id}`)}</td><td class="num">${r.sent}</td><td class="num">${r.included}</td><td class="num">${r.extra ? `<strong>${r.extra}</strong>` : 0}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No WhatsApp messages this month.</td></tr>'}
        </tbody></table></div></div>
      ${can('admin') ? `<div class="spacer"></div><div class="card"><h2>Add a site to ${esc(b.name)}</h2><p class="small muted">Each outlet or production unit's server is a site (R74). You get a site key once, to type into that server's own Sites screen. The key only ever sends records into ${esc(b.name)}.</p>
        <div class="form"><label class="field">Site number<input type="number" id="si-no" min="1" max="99999" value="${Math.max(0, ...st.sites.map(x => x.site_no)) + 1}"></label>
        <label class="field">Name<input id="si-name" maxlength="80" placeholder="e.g. Indiranagar outlet"></label></div>
        <button class="btn primary" id="si-add">Add site</button></div>` : ''}
      <div class="spacer"></div><div class="card"><h2>${esc(b.name)}: head-office logins</h2><p class="small muted">The bakery's owner and head office sign in at <strong>/cloud</strong> on this server and see this bakery only (R117). Add the owner's first login here; after that the owner adds the rest.</p>
        <div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Email or mobile</th><th>Role</th><th>Status</th><th>Last sign-in</th><th></th></tr></thead><tbody>
        ${(st.logins || []).map(u => `<tr><td><strong>${esc(u.name)}</strong></td><td>${esc(u.login)}</td><td>${u.role === 'owner' ? 'Owner' : 'Head office'}</td>
          <td>${!u.active ? 'Off' : u.has_password ? 'Active' : u.setup_waiting ? 'Code given' : 'Needs a new code'}</td><td>${esc(u.last_login || '')}</td>
          <td class="right">${can('admin') ? `<button class="btn sm" data-lreset="${u.id}">New code</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No head-office logins yet.</td></tr>'}
        </tbody></table></div>
        ${can('admin') ? `<div class="form"><label class="field">Name<input id="si-lname" maxlength="80"></label><label class="field">Email or mobile number<input id="si-llogin"></label>
          <label class="field">Role<select id="si-lrole"><option value="owner">Owner</option><option value="viewer">Head office</option></select></label></div>
          <button class="btn" id="si-ladd">Add login</button>` : ''}</div>
      ${bill ? `<div class="spacer"></div><div class="card"><h2>${esc(b.name)}: invoices</h2>
        <p class="small muted">BakeWise's invoices to this bakery (R120): the yearly subscription per outlet, the one-time set-up, and WhatsApp messages above the plan, all plus GST. An issued invoice never changes; a mistake is cancelled and stays in the number series.</p>
        <div class="table-wrap"><table class="table"><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th class="num">Total</th><th>Status</th><th></th></tr></thead><tbody>
        ${bill.invoices.map(i => `<tr><td><strong>${esc(i.invoice_no)}</strong></td><td>${esc(fmtDate(i.invoice_date))}</td><td>${esc(fmtDate(i.due_date))}</td><td class="num">${money(i.total)}</td><td>${invState(i)}</td>
          <td class="right"><button class="btn sm" data-iprint="${i.id}">Print</button>${can('admin') && i.status === 'issued' ? ` <button class="btn sm" data-ipaid="${i.id}">Mark paid</button> <button class="btn sm danger" data-icancel="${i.id}">Cancel</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No invoices yet.</td></tr>'}
        </tbody></table></div>
        ${can('admin') ? `<h3>Billing details of ${esc(b.name)}</h3><div class="form">
          <label class="field">Legal name<input id="bb-name" maxlength="120" value="${esc(bill.profile?.legal_name || '')}"></label>
          <label class="field">GSTIN (if registered)<input id="bb-gstin" maxlength="15" value="${esc(bill.profile?.gstin || '')}"></label>
          <label class="field">State<select id="bb-state">${stateOpts(bill.states, bill.profile?.state_code)}</select></label>
          <label class="field">Billing email<input id="bb-email" maxlength="120" value="${esc(bill.profile?.email || '')}"></label>
          <label class="field full">Billing address<input id="bb-addr" maxlength="300" value="${esc(bill.profile?.address || '')}"></label></div>
          <button class="btn" id="bb-save">Save billing details</button> <button class="btn primary" id="bb-new">New invoice</button>` : ''}</div>` : ''}` : ''}
      ${bset ? `<div class="spacer"></div><div class="card"><h2>BakeWise billing details and prices</h2><p class="small muted">Shown on every new invoice. Issued invoices keep the details and prices they were made with. Confirm the SAC code with BakeWise's accountant.</p>
        <div class="form">${[['seller_name', 'BakeWise legal name'], ['seller_gstin', 'BakeWise GSTIN'], ['seller_pan', 'PAN'], ['seller_email', 'Email'], ['seller_phone', 'Phone'],
          ['bank_name', 'Bank'], ['bank_account', 'Account number'], ['bank_ifsc', 'IFSC'], ['upi_id', 'UPI ID'], ['sac', 'SAC code'], ['gst_rate', 'GST %'],
          ['subscription_price', 'Subscription per outlet a year (₹)'], ['setup_price', 'Set-up fee (₹)'], ['free_setups', 'Free set-ups (first bakeries)'], ['wa_rate', 'WhatsApp per message above the plan (₹)'], ['due_days', 'Days to pay']]
          .map(([k, l]) => `<label class="field">${l}<input data-bset="${k}" value="${esc(bset.settings[k])}"></label>`).join('')}
          <label class="field full">BakeWise address<input data-bset="seller_address" maxlength="300" value="${esc(bset.settings.seller_address)}"></label></div>
        <button class="btn" id="bs-save">Save BakeWise details</button></div>` : ''}`;
    $('#si-date')?.addEventListener('change', e => { sitesDate = e.target.value; go(); });
    $$('[data-pkg]', main).forEach(sel => {
      const id = sel.dataset.pkg;
      sel.onchange = () => { const p = st.packages[sel.value]; if (p) ticks(id).forEach(i => { i.checked = p.modules.includes(i.value); }); };
      ticks(id).forEach(i => i.onchange = () => {
        // A module brings the ones it needs, and takes away the ones that need it.
        if (i.checked) (st.modules[i.value].needs || []).forEach(n => { ticks(id).find(t => t.value === n).checked = true; });
        else ticks(id).filter(t => st.modules[t.value].needs?.includes(i.value)).forEach(t => { t.checked = false; });
        const now = ticks(id).filter(t => t.checked).map(t => t.value);
        sel.value = Object.keys(st.packages).find(k => st.packages[k].modules.length === now.length && now.every(m => st.packages[k].modules.includes(m))) || '';
      });
    });
    $('#pl-save')?.addEventListener('click', async () => {
      try { await api(`/hub/bakeries/${b.id}/plan`, { method: 'POST', body: planBody('pl') }); toast('Plan saved'); go(); } catch (e) { fail(e); }
    });
    $$('[data-bakery]', main).forEach(x => x.onclick = () => { sitesBakery = x.dataset.bakery; go(); });
    $('#si-badd')?.addEventListener('click', async () => {
      try { const nb = await api('/hub/bakeries', { method: 'POST', body: { name: $('#si-bname').value.trim(), ...planBody('nb') } }); sitesBakery = String(nb.id); toast(`${nb.name} added`); go(); } catch (e) { fail(e); }
    });
    const showCode = r => modal({ title: `${r.user.bakery} · ${r.user.name}`, body: `<p>Give this setup code to <strong>${esc(r.user.name)}</strong> in person or on a call. They open <strong>/cloud</strong>, choose <strong>First time or new code</strong>, and set their own password. It works once, for ${r.expires_hours} hours, and is not shown again. Do not send it by message or photo.</p>
      <p><code style="user-select:all;font-size:1.3rem">${esc(r.code)}</code></p>`, foot: '<button class="btn primary" data-close>Done</button>', onClose: go });
    const printInvoice = async id => {
      const inv = await api(`/hub/invoices/${id}`);
      const w = window.open(URL.createObjectURL(new Blob([inv.html], { type: 'text/html' })));
      if (!w) return toast('Allow pop-ups to print the invoice', true);
      w.addEventListener('load', () => w.print());
    };
    $$('[data-iprint]', main).forEach(x => x.onclick = () => printInvoice(x.dataset.iprint).catch(fail));
    $$('[data-ipaid]', main).forEach(x => x.onclick = () => {
      const m = modal({ title: 'Mark the invoice paid', body: `<div class="form"><label class="field">Date the money arrived<input type="date" id="ip-date" value="${todayStr()}"></label>
        <label class="field">Payment reference (UTR, cheque or UPI number)<input id="ip-ref" maxlength="80"></label></div>`, foot: '<button class="btn" data-close>Cancel</button> <button class="btn primary" id="ip-go">Mark paid</button>' });
      $('#ip-go', m.el).onclick = async () => { try { await api(`/hub/invoices/${x.dataset.ipaid}/paid`, { method: 'POST', body: { date: $('#ip-date', m.el).value, ref: $('#ip-ref', m.el).value } }); m.close(); toast('Marked paid'); go(); } catch (e) { fail(e); } };
    });
    $$('[data-icancel]', main).forEach(x => x.onclick = () => {
      const m = modal({ title: 'Cancel the invoice', body: `<p>The invoice stays in the number series, marked cancelled. Issue a new one if something was wrong.</p><div class="form"><label class="field full">Reason<input id="ic-why" maxlength="200"></label></div>`,
        foot: '<button class="btn" data-close>Keep it</button> <button class="btn danger" id="ic-go">Cancel invoice</button>' });
      $('#ic-go', m.el).onclick = async () => { try { await api(`/hub/invoices/${x.dataset.icancel}/cancel`, { method: 'POST', body: { reason: $('#ic-why', m.el).value } }); m.close(); toast('Invoice cancelled'); go(); } catch (e) { fail(e); } };
    });
    $('#bb-save')?.addEventListener('click', async () => {
      try { await api(`/hub/bakeries/${b.id}/billing`, { method: 'POST', body: { legal_name: $('#bb-name').value, gstin: $('#bb-gstin').value, state_code: $('#bb-state').value, email: $('#bb-email').value, address: $('#bb-addr').value } }); toast('Billing details saved'); go(); } catch (e) { fail(e); }
    });
    $('#bs-save')?.addEventListener('click', async () => {
      try { await api('/hub/billing/settings', { method: 'POST', body: Object.fromEntries($$('[data-bset]', main).map(i => [i.dataset.bset, i.value])) }); toast('BakeWise details saved'); go(); } catch (e) { fail(e); }
    });
    $('#bb-new')?.addEventListener('click', () => {
      const sg = bill.suggest, lastMonth = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; })();
      const m = modal({ title: `New invoice: ${b.name}`, wide: true, body: `<div class="form"><label class="field">Invoice date<input type="date" id="ni-date" value="${todayStr()}"></label></div>
        <label class="check"><input type="checkbox" id="ni-sub" checked> Yearly subscription</label>
        <div class="form"><label class="field">Year starts<input type="date" id="ni-from" value="${esc(sg.next_sub_from)}"></label><label class="field">Outlets (central kitchen counts as one)<input type="number" id="ni-out" min="1" value="${sg.outlets || 1}"></label></div>
        <div class="form"><label class="field">Set-up fee<select id="ni-setup">${sg.setup_done ? '<option value="none">Already invoiced</option>' : `<option value="auto">${sg.setup_waive ? 'Free (one of the first bakeries)' : 'Charge'}</option><option value="charge">Charge</option><option value="waive">Free</option><option value="none">Not on this invoice</option>`}</select></label></div>
        <label class="check"><input type="checkbox" id="ni-wa"> WhatsApp messages above the plan</label>
        <div class="form"><label class="field">From month<input type="month" id="ni-wf" value="${esc(sg.next_wa_from || lastMonth)}"></label><label class="field">To month<input type="month" id="ni-wt" value="${lastMonth}"></label></div>
        <div id="ni-prev"></div>`, foot: '<button class="btn" data-close>Close</button> <button class="btn" id="ni-preview">Preview</button> <button class="btn primary" id="ni-issue">Issue invoice</button>' });
      const body = () => ({ date: $('#ni-date', m.el).value, setup: $('#ni-setup', m.el).value,
        subscription: $('#ni-sub', m.el).checked ? { from: $('#ni-from', m.el).value, outlets: Number($('#ni-out', m.el).value) } : null,
        whatsapp: $('#ni-wa', m.el).checked ? { from: $('#ni-wf', m.el).value, to: $('#ni-wt', m.el).value } : null });
      $('#ni-preview', m.el).onclick = async () => {
        try {
          const d = await api(`/hub/bakeries/${b.id}/invoices/preview`, { method: 'POST', body: body() });
          $('#ni-prev', m.el).innerHTML = `${d.problems.length ? `<div class="rules-warn"><strong>Can't issue yet:</strong><ul>${d.problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
            <table class="table"><tbody>${d.lines.map(l => `<tr><td>${esc(l.description)}</td><td class="num">${l.qty} × ${money(l.rate)}</td><td class="num">${money(l.amount)}</td></tr>`).join('')}
            <tr><td colspan="2">Taxable value</td><td class="num">${money(d.taxable)}</td></tr>
            ${d.igst ? `<tr><td colspan="2">IGST ${d.gst_rate}%</td><td class="num">${money(d.igst)}</td></tr>` : `<tr><td colspan="2">CGST + SGST ${d.gst_rate}%</td><td class="num">${money(d.cgst + d.sgst)}</td></tr>`}
            <tr><td colspan="2"><strong>Total</strong></td><td class="num"><strong>${money(d.total)}</strong></td></tr></tbody></table><p class="small muted">${esc(d.words)}. Due ${esc(fmtDate(d.due_date))}.</p>`;
        } catch (e) { fail(e); }
      };
      $('#ni-issue', m.el).onclick = async () => {
        if (!(await confirmBox('Issue this invoice? It gets the next number and cannot be changed afterwards.', 'Issue invoice'))) return;
        try { const inv = await api(`/hub/bakeries/${b.id}/invoices`, { method: 'POST', body: body() }); m.close(); toast(`${inv.invoice_no} issued`); go(); } catch (e) { fail(e); }
      };
    });
    $('#si-export')?.addEventListener('click', async () => {
      try { await downloadApi(`/hub/bakeries/${b.id}/export`, `bakewise-${b.id}.json.gz`); toast(`${b.name} exported`); } catch (e) { fail(e); }
    });
    $('#si-restore')?.addEventListener('change', async e => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const send = async (path, confirmName) => {
        const res = await fetch(`/api${path}`, { method: 'POST', body: file, headers: { 'x-cg-app': APP, 'content-type': 'application/octet-stream', ...(confirmName ? { 'x-confirm-bakery': encodeURIComponent(confirmName) } : {}) } });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Restore failed');
        return data;
      };
      try {
        const c = await send('/hub/restore/check');
        const m = modal({ title: `Restore ${c.bakery}`, body: `<p>This file is <strong>${esc(c.bakery)}</strong> (bakery ${c.bakery_id}) as it was on <strong>${esc(new Date(c.exported_at).toLocaleString('en-IN'))}</strong>: ${c.sites} sites, ${c.users} head-office logins, ${c.records} records.</p>
          ${c.replaces ? `<div class="rules-warn">Everything the cloud holds for ${esc(c.bakery)} now is replaced by the file. Other bakeries are not touched. What the cloud holds now is saved first, so this can be undone. Its sites then send everything again by themselves, so work done after the export comes back.</div>
          <div class="form"><label class="field full">Type the bakery's name to confirm<input id="rs-name" autocomplete="off"></label></div>` : `<p>${esc(c.bakery)} is not in this cloud yet. It is added with the same number, its sites and its logins.</p>`}`,
          foot: '<button class="btn" data-close>Cancel</button> <button class="btn danger" id="rs-go">Restore</button>' });
        $('#rs-go', m.el).onclick = async () => {
          try {
            const r = await send('/hub/restore', c.replaces ? $('#rs-name', m.el).value : '');
            m.close(); sitesBakery = String(r.bakery_id);
            toast(`${r.bakery} restored${r.saved_before ? `; the previous state is saved as ${r.saved_before}` : ''}`); go();
          } catch (err) { fail(err); }
        };
      } catch (err) { fail(err); }
    });
    $('#si-ladd')?.addEventListener('click', async () => {
      try { showCode(await api(`/hub/bakeries/${b.id}/logins`, { method: 'POST', body: { name: $('#si-lname').value.trim(), login: $('#si-llogin').value.trim(), role: $('#si-lrole').value } })); } catch (e) { fail(e); }
    });
    $$('[data-lreset]', main).forEach(x => x.onclick = async () => {
      if (!(await confirmBox('Give a new setup code? Their current password stops working at once.', 'Give new code', true))) return;
      try { showCode(await api(`/hub/bakeries/${b.id}/logins/${x.dataset.lreset}/reset`, { method: 'POST' })); } catch (e) { fail(e); }
    });
    $('#si-add')?.addEventListener('click', async () => {
      try {
        const r = await api('/hub/sites', { method: 'POST', body: { bakery_id: b.id, site_no: Number($('#si-no').value), name: $('#si-name').value.trim() } });
        modal({ title: `${r.bakery} · site ${r.site_no} · ${r.name}`, body: `<p>Type this key into the site server's <strong>Sites & cloud copy</strong> screen. It is shown only now and is not kept here, so do not close this until it is entered. Do not send it by message or photo.</p>
          <p><code style="user-select:all;word-break:break-all">${esc(r.token)}</code></p>`, foot: '<button class="btn primary" data-close>Done</button>', onClose: go });
      } catch (e) { fail(e); }
    });
    return;
  }
  if (st.role === 'site') {
    const behind = st.pending > 0;
    main.innerHTML = `<div class="toolbar"><h1>🌐 Sites & cloud copy</h1></div>
      <p class="muted">This computer is <strong>site ${st.site_no}${st.site_name ? ` · ${esc(st.site_name)}` : ''}</strong>. It bills on its own and sends its work to the cloud copy whenever the internet is up. Billing never waits for this.</p>
      <div class="grid g4">
        <div class="card kpi"><div class="v">${behind ? `⏳ ${st.pending}` : '✅'}</div><div class="l">${behind ? `Changes waiting to send${st.oldest_waiting ? `, since ${esc(fmtDateTime(st.oldest_waiting))}` : ''}` : 'Everything has reached the cloud copy'}</div></div>
        <div class="card kpi"><div class="v">${esc(st.last_ok_at ? fmtDateTime(st.last_ok_at) : 'Never')}</div><div class="l">Last sent</div></div>
      </div><div class="spacer"></div>
      <div class="card"><p>Cloud copy: <strong>${esc(st.hub_url)}</strong> · key ending …${esc(st.key_fingerprint)}</p>
        ${st.last_error ? `<p class="warn-text">Last try ${esc(fmtDateTime(st.last_try_at))}: ${esc(st.last_error)}. It keeps trying by itself.</p>` : ''}
        ${can('admin') ? '<button class="btn" id="si-send">Send now</button>' : ''}</div>`;
    $('#si-send')?.addEventListener('click', async () => {
      try { const r = await api('/sync/send', { method: 'POST' }); toast(r.result.ok ? 'Sent' : `Not sent: ${r.result.error}`, !r.result.ok); go(); } catch (e) { fail(e); }
    });
    return;
  }
  main.innerHTML = `<div class="toolbar"><h1>🌐 Sites & cloud copy</h1></div>
    <p class="muted">This computer is not linked to a cloud copy, so it works on its own as it always has. To link it, add it as a site on your bakery's cloud copy first and bring the site key here. Linking needs the internet once.</p>
    ${can('admin') ? `<div class="card"><h2>Link this computer as a site</h2><div class="form">
      <label class="field">Cloud copy address<input id="se-url" placeholder="https://" autocomplete="off"></label>
      <label class="field">Site number<input type="number" id="se-no" min="1" max="99999"></label>
      <label class="field">Site key<input type="password" id="se-key" autocomplete="off"></label></div>
      <p class="small muted">From now on, new records here get numbers in this site's own range, and everything already on this computer is sent up once.</p>
      <button class="btn primary" id="se-go">Link as a site</button></div>` : '<p class="muted">The owner links it.</p>'}`;
  $('#se-go')?.addEventListener('click', async () => {
    try {
      await api('/sync/enrol', { method: 'POST', body: { hub_url: $('#se-url').value.trim(), site_no: Number($('#se-no').value), token: $('#se-key').value.trim() } });
      toast('Linked. Sending to the cloud copy'); go();
    } catch (e) { fail(e); }
  });
};

// ---------- View: Due bills, settled by finance (R39) ----------
const DUE_RANGES = [['', 'All dates'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['this_week', 'This week'], ['this_month', 'This month'], ['last_month', 'Last month'], ['custom', 'Custom dates']];
const DUE_METHODS = [['cash', '💵 Cash'], ['upi', '📱 UPI'], ['card', '💳 Card'], ['bank', '🏦 Bank'], ['cheque', '🧾 Cheque'], ['other', '🔁 Other']];
let dueState = { range: '', from: '', to: '', state: 'pending', q: '', outlet: '' };
views.duebills = async main => {
  const s = dueState;
  const params = Object.entries(s).filter(([k, v]) => v && (!['from', 'to'].includes(k) || s.range === 'custom'));
  const d = await api(`/due-bills?${new URLSearchParams(params)}`);
  const owed = d.bills.reduce((a, o) => a + o.balance, 0), got = d.received.reduce((a, p) => a + p.amount, 0);
  const sel = (id, opts, val, label) => `<label class="field">${label}<select id="${id}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  main.innerHTML = `<div class="toolbar"><h1>🧾 Due bills</h1></div>
    <div class="card"><div class="form">
      ${sel('du-range', DUE_RANGES, s.range, 'Period')}
      ${s.range === 'custom' ? `<label class="field">From<input type="date" id="du-from" value="${esc(s.from || todayStr())}"></label><label class="field">To<input type="date" id="du-to" value="${esc(s.to || s.from || todayStr())}"></label>` : ''}
      ${sel('du-state', [['pending', 'Still owed'], ['settled', 'Settled'], ['all', 'All']], s.state, 'Status')}
      ${S.multi ? sel('du-outlet', [['', 'All outlets'], ...S.outlets.filter(o => o.active).map(o => [o.id, o.name])], s.outlet, 'Outlet') : ''}
      <label class="field">Customer, mobile or bill no.<input id="du-q" value="${esc(s.q)}" placeholder="Press Enter to search" autocomplete="off"></label>
    </div></div><div class="spacer"></div>
    <div class="grid g4">
      <div class="card kpi"><div class="v">${money(owed)}</div><div class="l">Still owed on these bills</div></div>
      <div class="card kpi"><div class="v">${d.bills.length}</div><div class="l">Bills</div></div>
      <div class="card kpi"><div class="v">${money(got)}</div><div class="l">Received${d.period ? ' in this period' : ' so far'}</div></div>
    </div><div class="spacer"></div>
    <div class="card"><h2>Bills</h2><p class="small muted">Dates here are the bill date.</p>${d.bills.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Bill</th><th>Date</th><th>Customer</th>${S.multi ? '<th>Outlet</th>' : ''}<th>Accepted by</th><th class="num">Total</th><th class="num">Paid</th><th class="num">Still owed</th><th class="num">Days old</th><th></th></tr></thead><tbody>
      ${d.bills.map(o => `<tr data-bill="${o.order_id}"><td><strong>${esc(o.bill)}</strong></td><td>${esc(fmtDate(o.day))}</td><td>${esc(o.customer)}<div class="small muted">${esc(o.phone)}</div></td>${S.multi ? `<td>${esc(o.outlet || '')}</td>` : ''}<td>${esc(o.accepted_by || '')}</td>
        <td class="num">${money(o.total)}</td><td class="num">${money(o.paid)}</td><td class="num"><strong>${money(o.balance)}</strong></td><td class="num">${o.age}</td>
        <td class="right"><button class="btn sm" data-bill-open>Open</button> <button class="btn sm" data-bill-print>🧾 Receipt</button> ${o.balance > 0.009 ? '<button class="btn sm primary" data-bill-settle>Settle</button>' : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No due bills match this search.</div>'}</div>
    <div class="spacer"></div>
    <div class="card"><h2>Money received (${d.received.length})</h2><p class="small muted">Dates here are the day the money came in.</p>${d.received.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>When</th><th>Bill</th><th>Customer</th>${S.multi ? '<th>Outlet</th>' : ''}<th>Mode</th><th>Taken by</th><th class="num">Amount</th></tr></thead><tbody>
      ${d.received.map(p => `<tr><td>${esc(fmtDateTime(p.at))}</td><td><strong>${esc(p.bill)}</strong></td><td>${esc(p.customer)}</td>${S.multi ? `<td>${esc(p.outlet || '')}</td>` : ''}<td>${esc(p.method.toUpperCase())}</td><td>${esc(p.taken_by || '')}</td><td class="num">${money(p.amount)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nothing received in this period.</p>'}</div>`;
  const go = () => views.duebills(main), on = (id, ev, fn) => $(id)?.addEventListener(ev, fn);
  const set = (k, v) => { dueState = { ...dueState, [k]: v }; go(); };
  [['#du-range', 'range'], ['#du-state', 'state'], ['#du-outlet', 'outlet'], ['#du-from', 'from'], ['#du-to', 'to'], ['#du-q', 'q']].forEach(([id, k]) => on(id, 'change', e => set(k, e.target.value.trim())));
  main.onclick = async e => {
    const b = e.target.closest('button'), row = b?.closest('[data-bill]');
    if (!row) return;
    const id = Number(row.dataset.bill), bill = d.bills.find(o => o.order_id === id);
    if (b.dataset.billOpen !== undefined) return openOrder(id, go);
    if (b.dataset.billPrint !== undefined) return printOrders([id], 'receipt');
    if (b.dataset.billSettle === undefined) return;
    const payments = await payModal({ title: `Settle · bill ${bill.bill}`, due: bill.balance, minimum: 0.01, only: DUE_METHODS });
    if (!payments) return;
    try {
      const o = await api(`/due-bills/${id}/settle`, { method: 'POST', body: { payments } });
      toast(balanceOf(o) > 0.009 ? `✅ Part paid · ${money(balanceOf(o))} still owed` : `✅ Bill ${bill.bill} settled`);
      printOrders([id], 'receipt');
      go();
    } catch (er) { fail(er); }
  };
};

// ---------- View: Cashier's reports, this shop only (R39) ----------
const CASH_REPORTS = [['cash_dues', '🧾 Due bills'], ['cash_payments', '💳 Payments'], ['cash_day', '📅 Day collection'], ['cash_drawers', '💵 Drawer history']];
const CASH_RANGES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['this_week', 'This week'], ['this_month', 'This month'], ['last_month', 'Last month'], ['custom', 'Custom dates']];
let cashRep = { kind: 'cash_dues', range: 'this_month', from: '', to: '', state: 'pending', q: '', method: '' };
views.cashreports = async main => {
  const s = cashRep, kind = s.kind;
  const params = { kind, range: s.range, ...(s.range === 'custom' ? { from: s.from || todayStr(), to: s.to || s.from || todayStr() } : {}),
    ...(kind === 'cash_dues' ? { state: s.state, q: s.q } : {}), ...(kind === 'cash_payments' && s.method ? { method: s.method } : {}) };
  let model = null, err = null;
  try { model = await api(`/report?${new URLSearchParams(params)}`); } catch (e) { err = e.message; }
  const sel = (id, opts, val, label) => `<label class="field">${label}<select id="${id}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  main.innerHTML = `<div class="toolbar"><h1>📈 Reports</h1></div>
    <div class="row">${CASH_REPORTS.map(([k, l]) => `<button class="btn ${k === kind ? 'primary' : ''}" data-rep="${k}">${l}</button>`).join('')}</div><div class="spacer"></div>
    <div class="card"><div class="form">
      ${sel('cr-range', CASH_RANGES, s.range, 'Period')}
      ${s.range === 'custom' ? `<label class="field">From<input type="date" id="cr-from" value="${esc(s.from || todayStr())}"></label><label class="field">To<input type="date" id="cr-to" value="${esc(s.to || s.from || todayStr())}"></label>` : ''}
      ${kind === 'cash_dues' ? `${sel('cr-state', [['pending', 'Still owed'], ['settled', 'Settled'], ['', 'All']], s.state, 'Status')}<label class="field">Customer, mobile or bill no.<input id="cr-q" value="${esc(s.q)}" placeholder="Press Enter to search" autocomplete="off"></label>` : ''}
      ${kind === 'cash_payments' ? sel('cr-method', [['', 'All modes'], ...['cash', 'upi', 'card', 'bank', 'cheque', 'other', 'wallet', 'gift'].map(x => [x, x.toUpperCase()])], s.method, 'Mode') : ''}
    </div></div><div class="spacer"></div>
    ${err ? `<div class="empty card">⚠️ ${esc(err)}</div>` : `<div class="toolbar"><h2 class="grow" style="margin:0">${esc(model.title)} <span class="muted small">· ${esc(model.period.label)}</span></h2><button class="btn" id="cr-print">🖨 Print</button></div>${reportBodyHtml(model, { plain: true })}`}`;
  const go = () => views.cashreports(main), on = (id, ev, fn) => $(id)?.addEventListener(ev, fn);
  const set = (k, v) => { cashRep = { ...cashRep, [k]: v }; go(); };
  [['#cr-range', 'range'], ['#cr-from', 'from'], ['#cr-to', 'to'], ['#cr-state', 'state'], ['#cr-method', 'method'], ['#cr-q', 'q']].forEach(([id, k]) => on(id, 'change', e => set(k, e.target.value.trim())));
  on('#cr-print', 'click', () => printHtml(reportPrintHtml(model)));
  main.onclick = e => {
    const b = e.target.closest('[data-rep],[data-oid],[data-zid]');
    if (b?.dataset.rep) return set('kind', b.dataset.rep);
    if (b?.dataset.oid) return openOrder(Number(b.dataset.oid));
    if (b?.dataset.zid) return showZ(Number(b.dataset.zid));
  };
};

// ---------- View: Kitchen reports ----------
// R26: the icing team and the supervisor see the same reports. View only, no prices or phone numbers.
const KITCHEN_REPORTS = [['ck_orders', '🎂 Cake orders'], ['ck_flavours', '🍰 Flavour wise'], ['ck_chefs', '👩‍🍳 Chef wise'], ['ck_delayed', '⏰ Delayed cakes']];
let kitchenRep = { kind: 'ck_orders', range: 'today', from: '', to: '', outlet: '' };
views.kitchenreports = async main => {
  const s = kitchenRep;
  const params = { kind: s.kind, range: s.range, ...(s.range === 'custom' ? { from: s.from || todayStr(), to: s.to || s.from || todayStr() } : {}), ...(s.outlet ? { outlet: s.outlet } : {}) };
  let model = null, err = null;
  const [outlets] = await Promise.all([api('/outlets').then(r => r.outlets.filter(o => o.active)).catch(() => []),
    api(`/report?${new URLSearchParams(params)}`).then(m => { model = m; }).catch(e => { err = e.message; })]);
  const sel = (id, opts, val, label) => `<label class="field">${label}<select id="${id}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  main.innerHTML = `<div class="toolbar"><h1>🧁 Kitchen reports</h1></div>
    <div class="row">${KITCHEN_REPORTS.map(([k, l]) => `<button class="btn ${k === s.kind ? 'primary' : ''}" data-rep="${k}">${l}</button>`).join('')}</div><div class="spacer"></div>
    <div class="card"><div class="form">
      ${sel('kr-range', CASH_RANGES, s.range, 'Delivery date')}
      ${s.range === 'custom' ? `<label class="field">From<input type="date" id="kr-from" value="${esc(s.from || todayStr())}"></label><label class="field">To<input type="date" id="kr-to" value="${esc(s.to || s.from || todayStr())}"></label>` : ''}
      ${outlets.length > 1 ? sel('kr-outlet', [['', 'All outlets'], ...outlets.map(o => [o.id, o.name])], s.outlet, 'Outlet') : ''}
    </div></div><div class="spacer"></div>
    ${err ? `<div class="empty card">⚠️ ${esc(err)}</div>` : `<div class="toolbar"><h2 class="grow" style="margin:0">${esc(model.title)} <span class="muted small">· ${esc(model.period.label)}</span></h2><button class="btn" id="kr-print">🖨 Print</button></div>${reportBodyHtml(model, { plain: true })}`}`;
  const set = (k, v) => { kitchenRep = { ...kitchenRep, [k]: v }; views.kitchenreports(main); };
  [['#kr-range', 'range'], ['#kr-from', 'from'], ['#kr-to', 'to'], ['#kr-outlet', 'outlet']].forEach(([id, k]) => $(id)?.addEventListener('change', e => set(k, e.target.value)));
  $('#kr-print')?.addEventListener('click', () => printHtml(reportPrintHtml(model)));
  main.onclick = e => { const b = e.target.closest('[data-rep]'); if (b) set('kind', b.dataset.rep); };
};

// ---------- View: Expenses ----------
let expState = { from: '', to: '' };
views.expenses = async main => {
  const from = expState.from || todayStr(), to = expState.to || todayStr();
  const d = await api(`/expenses?from=${from}&to=${to}`);
  const rows = d.rows.filter(r => !r.void);
  main.innerHTML = `<div class="toolbar"><h1>Expenses</h1>
      <label class="small muted">From <input type="date" id="ex-from" value="${from}"></label><label class="small muted">To <input type="date" id="ex-to" value="${to}"></label>
      <span class="grow"></span>${has('cash.expense') ? '<button class="btn primary" id="ex-add">+ Expense / withdrawal</button>' : ''}</div>
    <div class="grid g4"><div class="card kpi"><div class="v">${money(rows.reduce((s, r) => s + r.amount, 0))}</div><div class="l">Total</div></div>
      <div class="card kpi"><div class="v">${money(rows.filter(r => r.method === 'cash').reduce((s, r) => s + r.amount, 0))}</div><div class="l">From the cash drawer</div></div></div>
    <div class="spacer"></div>
    <div class="card table-wrap">${rows.length ? `<table><thead><tr><th>When</th><th>Category</th><th>Paid to</th><th>By</th><th class="num">Amount</th><th>Note</th><th>Recorded by</th><th></th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${esc(fmtDateTime(r.created_at))}</td><td>${esc(r.category)}</td><td>${esc(r.paid_to || '')}</td><td>${esc(PAY_NAME[r.method] || r.method)}</td><td class="num">${money(r.amount)}</td>
        <td>${esc(r.note || '')}</td><td>${esc(r.created_by || '')}</td><td class="right">${can('approve') ? `<button class="btn sm danger" data-exdel="${r.id}">✕</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No expenses in this period.</div>'}</div>
    <p class="small muted">A cash expense comes out of the open drawer (paid out) and shows on the Z report.</p>`;
  const go = () => views.expenses(main);
  $('#ex-from').onchange = e => { expState.from = e.target.value; go(); };
  $('#ex-to').onchange = e => { expState.to = e.target.value; go(); };
  main.onclick = async e => {
    const b = e.target.closest('[data-exdel]');
    if (!b || !(await confirmBox('Remove this expense? Cash goes back into the drawer.', 'Remove', true))) return;
    try { await api(`/expenses/${b.dataset.exdel}`, { method: 'DELETE' }); go(); } catch (er) { fail(er); }
  };
  $('#ex-add')?.addEventListener('click', () => {
    const m = modal({
      title: 'Expense or withdrawal',
      body: `<div class="form"><label class="field">Amount *<input id="ea-amt" type="number" min="1" step="0.01" inputmode="decimal"></label>
        <label class="field">For *<select id="ea-cat">${d.categories.map(c => `<option>${esc(c)}</option>`).join('')}</select></label>
        <label class="field">Paid by<select id="ea-m">${['cash', 'upi', 'card', 'bank', 'cheque', 'other'].map(x => `<option value="${x}">${PAY_NAME[x]}</option>`).join('')}</select></label>
        <label class="field">Paid to<input id="ea-to" maxlength="80" placeholder="e.g. Gas agency"></label>
        <label class="field full">Note<input id="ea-note" maxlength="200"></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="ea-go">Save</button>',
    });
    setTimeout(() => $('#ea-amt', m.el).focus(), 30);
    $('#ea-go', m.el).onclick = async () => {
      try {
        await api('/expenses', { method: 'POST', body: { amount: Number($('#ea-amt', m.el).value), category: $('#ea-cat', m.el).value, method: $('#ea-m', m.el).value, paid_to: $('#ea-to', m.el).value, note: $('#ea-note', m.el).value } });
        m.close(); toast('Expense saved'); go();
      } catch (er) { fail(er); }
    };
  });
};

// ---------- View: Gift cards ----------
views.giftcards = async main => {
  const cards = await api('/gift-cards');
  main.innerHTML = `<div class="toolbar"><h1>Gift cards</h1><input id="gc-q" placeholder="Check a card code…" style="text-transform:uppercase"><button class="btn" id="gc-check">Check</button>
      <span class="grow"></span>${has('bill.wallet') ? '<button class="btn primary" id="gc-sell">+ Sell a gift card</button>' : ''}</div>
    <div class="card table-wrap">${cards.length ? `<table><thead><tr><th>Code</th><th>Holder</th><th>Sold</th><th class="num">Value</th><th class="num">Balance</th><th>Expires</th><th>Status</th><th></th></tr></thead><tbody>
      ${cards.map(g => `<tr><td><strong>${esc(g.code)}</strong></td><td>${esc(g.name || '')} <span class="muted small">${esc(g.phone || '')}</span></td><td>${esc(fmtDate(g.created_at.slice(0, 10)))}</td>
        <td class="num">${money(g.initial)}</td><td class="num">${money(g.balance)}</td><td>${esc(g.expires_on ? fmtDate(g.expires_on) : '')}</td>
        <td>${!g.active ? '<span class="badge cancelled">Blocked</span>' : g.expires_on && g.expires_on < todayStr() ? '<span class="badge due">Expired</span>' : g.balance > 0 ? '<span class="badge paid">Live</span>' : '<span class="badge">Used up</span>'}</td>
        <td class="right">${can('approve') ? `<button class="btn sm" data-gcact="${g.id}" data-on="${g.active ? 0 : 1}">${g.active ? 'Block' : 'Unblock'}</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No gift cards sold yet.</div>'}</div>`;
  const go = () => views.giftcards(main);
  main.onclick = async e => {
    const b = e.target.closest('[data-gcact]');
    if (b) { try { await api(`/gift-cards/${b.dataset.gcact}`, { method: 'PUT', body: { active: b.dataset.on === '1' } }); go(); } catch (er) { fail(er); } }
  };
  $('#gc-check').onclick = async () => {
    const code = $('#gc-q').value.trim();
    if (!code) return;
    try {
      const g = await api(`/gift-cards?code=${encodeURIComponent(code)}`);
      modal({ title: `Gift card ${g.code}`, body: `<div class="done-big">${money(g.balance)}</div><p class="c">of ${money(g.initial)} · ${g.expires_on ? `expires ${esc(fmtDate(g.expires_on))}` : 'no expiry'}${g.active ? '' : ' · <strong>blocked</strong>'}</p>
        <table class="small"><tbody>${g.txns.map(x => `<tr><td>${esc(fmtDateTime(x.created_at))}</td><td>${esc({ issue: 'Sold', redeem: 'Spent', refund: 'Refunded' }[x.kind] || x.kind)}</td><td class="num">${money(x.amount)}</td></tr>`).join('')}</tbody></table>`,
      foot: '<button class="btn primary" data-close>Close</button>' });
    } catch (er) { fail(er); }
  };
  $('#gc-sell')?.addEventListener('click', () => {
    const m = modal({
      title: 'Sell a gift card',
      body: `<div class="form"><label class="field">Value *<input id="gs-amt" type="number" min="1" step="1" inputmode="decimal"></label>
        <label class="field">Paid by<select id="gs-m">${[['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['other', 'Other']].map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
        <label class="field">For (name)<input id="gs-name" maxlength="80"></label><label class="field">Mobile<input id="gs-phone" inputmode="tel" maxlength="14"></label>
        <label class="field">Expires<input id="gs-exp" type="date" value="${addDays(todayStr(), 365)}" min="${todayStr()}"></label>
        <label class="field">Card code <span class="muted">(blank = make one)</span><input id="gs-code" maxlength="20" style="text-transform:uppercase"></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="gs-go">Sell</button>',
    });
    $('#gs-go', m.el).onclick = async () => {
      try {
        const g = await api('/gift-cards', { method: 'POST', body: { amount: Number($('#gs-amt', m.el).value), method: $('#gs-m', m.el).value, name: $('#gs-name', m.el).value, phone: $('#gs-phone', m.el).value,
          expires_on: $('#gs-exp', m.el).value, code: $('#gs-code', m.el).value } });
        m.close(); toast(`🎁 Gift card ${g.code} sold`); go();
      } catch (er) { fail(er); }
    };
  });
};

// ---------- View: Inventory (raw materials, recipes, suppliers, purchases, POs, transfers) ----------
const UNITS = ['kg', 'g', 'l', 'ml', 'pcs', 'pack', 'box', 'dozen', 'tray', 'bag', 'carton', 'bottle', 'tin'];
let invTab = 'home', openAudit = null;
const INV_GROUPS = [['home', '🏠 Home', [['home']]], ['materials', '🧺 Raw materials', [['materials']]], ['buy', '🛒 Buy', [['pos', 'Purchase orders'], ['purchases', 'Purchase bills']]],
  ['send', '🚛 Send & receive', [['indents', 'Material indents'], ['transfers', 'Transfers']]], ['stockaudit', '📦 Stock & audit', [['stock', 'Stock'], ['audit', 'Month-end audit']]], ['suppliers', '🏭 Suppliers', [['suppliers']]], ['recipes', '🥣 Recipes', [['recipes']]]];
const invDownload = async (url, name) => {
  try {
    const res = await fetch(url, { headers: { 'x-cg-app': APP } });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Download failed');
    saveBlob(await res.blob(), name);
  } catch (e) { fail(e); }
};
const packNote = x => (x.purchase_unit && x.purchase_unit !== x.unit ? `1 ${x.purchase_unit} = ${fmtQty(x.units_per_purchase)} ${x.unit}` : x.purchase_unit ? `${x.unit} only` : '');
const inPacks = x => (x.purchase_unit && x.purchase_unit !== x.unit && x.units_per_purchase > 0 ? ` (${fmtQty(x.qty / x.units_per_purchase)} ${x.purchase_unit})` : '');
// R61: lines of a PO or bill, typed in the purchase unit or the stock unit, showing stock and last price. read() gives what the server takes.
function buyLines(el, mats, { init = [], supplierId = () => null, onChange = () => {} } = {}) {
  const item = id => mats.find(x => x.id === Number(id));
  const opts = sel => {
    const list = mats.filter(x => (x.active && x.kind !== 'semi') || x.id === sel), sup = supplierId();
    const mine = sup ? list.filter(x => x.supplier1_id === sup || x.supplier2_id === sup) : [], rest = list.filter(x => !mine.includes(x));
    const o = x => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(x.name)}</option>`;
    return mine.length ? `<optgroup label="Approved for this supplier">${mine.map(o).join('')}</optgroup><optgroup label="Other items">${rest.map(o).join('')}</optgroup>` : rest.map(o).join('');
  };
  const row = (r = {}) => `<tr data-ref="${r.ref_rate ?? ''}"><td><select data-k="material_id"><option value="">Choose…</option>${opts(r.material_id)}</select><div class="small muted" data-info></div><div class="small bad" data-warn></div></td>
    <td><input data-k="qty" type="number" min="0" step="any" value="${esc(r.qty ?? '')}" style="width:80px"></td><td><select data-k="uom" data-want="${esc(r.uom || '')}"></select></td>
    <td><input data-k="rate" type="number" min="0" step="any" value="${esc(r.rate ?? '')}" style="width:90px"></td><td><input data-k="tax_rate" type="number" min="0" max="40" step="any" value="${esc(r.tax_rate ?? '')}" style="width:64px"></td>
    <td class="num" data-amount></td><td><button class="btn sm danger" data-rm aria-label="Remove line">✕</button></td></tr>`;
  const factor = tr => { const m = item($('[data-k="material_id"]', tr).value); return m && $('[data-k="uom"]', tr).value === 'purchase' ? (m.units_per_purchase || 1) : 1; };
  const paint = tr => {
    const m = item($('[data-k="material_id"]', tr).value), rate = Number($('[data-k="rate"]', tr).value) || 0, qty = Number($('[data-k="qty"]', tr).value) || 0, f = factor(tr);
    $('[data-info]', tr).textContent = m ? `In stock ${fmtQty(m.qty)} ${m.unit}${packNote(m) ? ` · ${packNote(m)}` : ''} · Last price ${m.last_rate != null ? `${money(m.last_rate * f)} per ${f > 1 ? m.purchase_unit : m.unit}` : 'none yet'}` : '';
    const ref = Number(tr.dataset.ref) || m?.last_rate || 0, per = rate / f;
    $('[data-warn]', tr).textContent = m && ref > 0 && per > ref * 1.0001 ? `▲ ${((per - ref) / ref * 100).toFixed(1)}% above the ${tr.dataset.ref ? 'PO' : 'last'} price` : '';
    $('[data-amount]', tr).textContent = m && qty ? money(qty * rate) : '';
  };
  const setItem = (tr, fresh) => {
    const m = item($('[data-k="material_id"]', tr).value), u = $('[data-k="uom"]', tr);
    const pack = m?.purchase_unit && m.purchase_unit !== m.unit;
    u.innerHTML = m ? `${pack ? `<option value="purchase">${esc(m.purchase_unit)}</option>` : ''}<option value="stock">${esc(m.unit)}</option>` : '';
    if (u.dataset.want && !fresh) u.value = u.dataset.want;
    if (fresh && m) {
      $('[data-k="rate"]', tr).value = (m.last_rate ?? m.cost ?? 0) ? round2((m.last_rate ?? m.cost) * factor(tr)) : '';
      $('[data-k="tax_rate"]', tr).value = m.gst_rate ?? '';
    }
    paint(tr);
  };
  const setLines = lines => {
    el.innerHTML = `<table class="small"><thead><tr><th>Item</th><th>Qty</th><th>Unit</th><th>Rate before GST</th><th>GST %</th><th class="num">Amount</th><th></th></tr></thead><tbody>${(lines.length ? lines : [{}]).map(row).join('')}</tbody></table>
      <button class="btn sm" data-addl>+ Add line</button>`;
    $$('tbody tr', el).forEach(tr => setItem(tr, false));
    onChange();
  };
  el.onclick = e => {
    if (e.target.closest('[data-addl]')) { $('tbody', el).insertAdjacentHTML('beforeend', row()); setItem($('tbody', el).lastElementChild, false); }
    if (e.target.closest('[data-rm]')) { e.target.closest('tr').remove(); onChange(); }
  };
  el.addEventListener('input', e => { const tr = e.target.closest('tr'); if (tr && !e.target.matches('select')) { paint(tr); onChange(); } });
  el.addEventListener('change', e => {
    const tr = e.target.closest('tr');
    if (!tr) return;
    if (e.target.matches('[data-k="material_id"]')) { delete tr.dataset.ref; setItem(tr, true); }
    if (e.target.matches('[data-k="uom"]')) {
      const m = item($('[data-k="material_id"]', tr).value), r = $('[data-k="rate"]', tr);
      if (m && r.value) r.value = round2(Number(r.value) * (e.target.value === 'purchase' ? m.units_per_purchase : 1 / m.units_per_purchase));
      paint(tr);
    }
    onChange();
  });
  const read = () => $$('tbody tr', el).map(tr => ({ material_id: Number($('[data-k="material_id"]', tr).value), qty: Number($('[data-k="qty"]', tr).value), rate: Number($('[data-k="rate"]', tr).value), tax_rate: $('[data-k="tax_rate"]', tr).value, uom: $('[data-k="uom"]', tr).value })).filter(r => r.material_id);
  const total = () => read().reduce((a, r) => a + r.qty * r.rate * (1 + (Number(r.tax_rate) || 0) / 100), 0);
  setLines(init);
  return { read, total, setLines, refresh: () => $$('tbody tr', el).forEach(tr => { const s = $('[data-k="material_id"]', tr), v = Number(s.value) || undefined; s.innerHTML = `<option value="">Choose…</option>${opts(v)}`; }) };
}
// Rows of material + numbers, with "add line". cols: [[key, label, attrs]]. read() gives [{material_id, key: number}].
function matLines(el, mats, cols, init = []) {
  const opts = sel => mats.filter(x => x.active).map(x => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(x.name)} (${esc(x.unit)})</option>`).join('');
  const row = (r = {}) => `<tr><td><select data-k="material_id"><option value="">Choose…</option>${opts(r.material_id)}</select></td>
    ${cols.map(([k, , a = '']) => `<td><input data-k="${k}" type="number" step="any" min="0" value="${esc(r[k] ?? '')}" ${a} style="width:90px"></td>`).join('')}<td><button class="btn sm danger" data-rm>✕</button></td></tr>`;
  el.innerHTML = `<table class="small"><thead><tr><th>Material</th>${cols.map(([, l]) => `<th>${esc(l)}</th>`).join('')}<th></th></tr></thead><tbody>${(init.length ? init : [{}]).map(row).join('')}</tbody></table>
    <button class="btn sm" data-addl>+ Add line</button>`;
  el.onclick = e => {
    if (e.target.closest('[data-addl]')) $('tbody', el).insertAdjacentHTML('beforeend', row());
    if (e.target.closest('[data-rm]')) e.target.closest('tr').remove();
  };
  el.addEventListener('change', e => {
    const s = e.target.closest('[data-k="material_id"]');
    const rate = s && s.closest('tr').querySelector('[data-k="rate"]');
    if (rate && !rate.value) rate.value = mats.find(x => x.id === Number(s.value))?.cost || '';
  });
  return () => $$('tbody tr', el).map(tr => Object.fromEntries($$('[data-k]', tr).map(i => [i.dataset.k, Number(i.value)]))).filter(r => r.material_id);
}
views.inventory = async (main, [tab] = []) => {
  if (tab) invTab = tab;
  const canBuy = can('purchase'), canMake = can('production'), canPay = can('finance'), canCount = can('materials');
  const [mats, sups] = await Promise.all([api('/inv/materials'), api('/inv/suppliers')]);
  const canOwner = can('po_approve');
  if (invTab === 'audit' && tab) openAudit = null;
  const showSend = S.multi || canMake || (await api('/inv/indents')).length > 0;
  const groups = INV_GROUPS.filter(([k]) => (k !== 'send' || showSend) && (k !== 'recipes' || can(['production', 'oversee'])));   // R68
  if (!groups.some(([, , subs]) => subs.some(([k]) => k === invTab))) invTab = 'home';
  const group = groups.find(([, , subs]) => subs.some(([k]) => k === invTab));
  main.innerHTML = `<div class="toolbar"><h1>Stores &amp; purchasing</h1>${!canBuy && !canMake && !canPay ? '<span class="small muted">View only, apart from your approvals.</span>' : ''}<div class="tabs">${groups.map(([k, l, subs]) => `<button class="tab ${group[0] === k ? 'active' : ''}" data-itab="${subs[0][0]}">${l}</button>`).join('')}</div></div>
    ${group[2].length > 1 ? `<div class="toolbar"><div class="tabs">${group[2].map(([k, l]) => `<button class="tab ${invTab === k ? 'active' : ''}" data-itab="${k}">${l}</button>`).join('')}</div></div>` : ''}<div id="inv-body"></div>`;
  $$('[data-itab]', main).forEach(b => b.onclick = () => { invTab = b.dataset.itab; if (invTab === 'audit') openAudit = null; views.inventory(main); });
  const go = () => views.inventory(main);
  const body = $('#inv-body', main);
  const supOpts = sel => sups.filter(s => s.active).map(s => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  const PO_S = { raised: ['Waiting for approval', 'open'], approved: ['Approved', 'ready'], partial: ['Part received', 'open'], received: ['Received', 'paid'], closed: ['Closed', 'paid'], cancelled: ['Cancelled', 'cancelled'] };
  const ROUTE_S = { po: 'With PO', urgent: 'Urgent, no PO', daily: 'Daily supplier', local: 'Local market', unlisted: 'Not approved', direct: 'No PO' };

  const supOptions = (sel, blank) => `${blank ? `<option value="">${blank}</option>` : ''}${sups.filter(s => s.active || s.id === sel).map(s => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)}${s.confirmed ? '' : ' (new)'}</option>`).join('')}`;
  const editMaterial = mt => {
    const unitOpts = sel => [...new Set([...UNITS, sel])].map(u => `<option ${u === sel ? 'selected' : ''}>${esc(u)}</option>`).join('');
    const m = modal({
      title: mt ? mt.name : 'New raw material', wide: true,
      body: `<div class="form"><label class="field">Type<select id="mt-kind" ${mt?.locked ? 'disabled' : ''}><option value="raw">Raw material (bought)</option><option value="semi" ${mt?.kind === 'semi' ? 'selected' : ''}>Semi-finished (made here)</option></select></label>
        <label class="field" data-raw>Brand *<input id="mt-brand" maxlength="40" placeholder="No brand, for loose items" value="${esc(mt?.brand || '')}"></label>
        <label class="field">Item name *<input id="mt-name" maxlength="80" value="${esc(mt?.item || mt?.name || '')}"></label>
        <label class="field">Category *<input id="mt-cat" maxlength="60" list="mt-cats" value="${esc(mt?.category || '')}"><datalist id="mt-cats">${[...new Set(mats.map(x => x.category).filter(Boolean))].map(c => `<option>${esc(c)}</option>`).join('')}</datalist></label>
        <label class="field">Stock unit *<select id="mt-unit" ${mt?.locked ? 'disabled' : ''}>${unitOpts(mt?.unit || 'kg')}</select>${mt?.locked ? '<span class="small muted">Locked, because it has stock entries</span>' : ''}</label>
        <label class="field" data-raw>Purchase unit *<select id="mt-punit">${unitOpts(mt?.purchase_unit || mt?.unit || 'kg')}</select></label>
        <label class="field" data-raw>Stock units in one purchase unit *<input id="mt-factor" type="number" min="0" step="any" value="${esc(mt?.units_per_purchase ?? 1)}"></label>
        <label class="field" data-raw>Approved supplier 1 *<select id="mt-s1">${supOptions(mt?.supplier1_id, 'Choose…')}</select></label>
        <label class="field" data-raw>Approved supplier 2<select id="mt-s2">${supOptions(mt?.supplier2_id, 'None')}</select></label>
        <label class="field">Minimum stock level *<input id="mt-min" type="number" min="0" step="any" value="${esc(mt?.min_level ?? '')}"></label>
        <label class="field" data-raw>Danger level *<input id="mt-danger" type="number" min="0" step="any" value="${esc(mt?.danger_level ?? '')}"></label>
        <label class="field">GST % on purchase<input id="mt-gst" type="number" min="0" max="40" step="0.01" value="${esc(mt?.gst_rate ?? '')}"></label>
        <label class="field">HSN<input id="mt-hsn" maxlength="8" value="${esc(mt?.hsn || '')}"></label>
        ${mt ? `<div class="field"><span>Average price</span><strong>${money(mt.cost)} per ${esc(mt.unit)}</strong><span class="small muted">Calculated from bills</span></div><label class="check"><input type="checkbox" id="mt-on" ${mt.active ? 'checked' : ''}> In use</label>`
          : `<label class="field">Opening stock (in stock units)<input id="mt-open" type="number" min="0" step="any"></label>
        <label class="field">Opening price per stock unit<input id="mt-cost" type="number" min="0" step="any"></label>`}</div>
        ${mt ? '<h3 style="margin-top:12px">Recent movements</h3><div id="mt-moves" class="small muted">Loading…</div>' : ''}`,
      foot: `<button class="btn" data-close>${canBuy ? 'Cancel' : 'Close'}</button>${canBuy ? '<button class="btn primary" id="mt-save">Save</button>' : ''}`,
    });
    const syncKind = () => $$('[data-raw]', m.el).forEach(x => { x.style.display = $('#mt-kind', m.el).value === 'semi' ? 'none' : ''; });
    $('#mt-kind', m.el).onchange = syncKind;
    syncKind();
    if (mt) api(`/inv/materials/${mt.id}/moves`).then(ms => { $('#mt-moves', m.el).innerHTML = ms.length ? `<table><tbody>${ms.slice(0, 40).map(x => `<tr><td>${esc(fmtDateTime(x.created_at))}</td><td>${esc(x.kind.replace('_', ' '))}</td><td class="num">${x.qty > 0 ? '+' : ''}${fmtQty(x.qty)}</td><td>${esc(x.note || '')}</td><td>${esc(x.created_by || '')}</td></tr>`).join('')}</tbody></table>` : 'None yet'; }).catch(() => {});
    if (canBuy) $('#mt-save', m.el).onclick = async () => {
      const val = id => $(id, m.el).value;
      const b = { kind: val('#mt-kind'), brand: val('#mt-brand'), item: val('#mt-name'), category: val('#mt-cat'), unit: val('#mt-unit'), purchase_unit: val('#mt-punit'), units_per_purchase: val('#mt-factor'), supplier1_id: Number(val('#mt-s1')) || null, supplier2_id: Number(val('#mt-s2')) || null,
        min_level: val('#mt-min'), danger_level: val('#mt-danger'), gst_rate: val('#mt-gst') === '' ? null : Number(val('#mt-gst')), hsn: val('#mt-hsn'),
        ...(mt ? { active: $('#mt-on', m.el).checked } : { opening: Number(val('#mt-open')) || 0, cost: Number(val('#mt-cost')) || 0 }) };
      try { await api(mt ? `/inv/materials/${mt.id}` : '/inv/materials', { method: mt ? 'PUT' : 'POST', body: b }); m.close(); toast('Saved'); go(); } catch (e) { fail(e); }
    };
  };
  // R65: upload, preview, then confirm. Nothing saves before the confirm.
  const uploadMaterials = () => {
    const m = modal({ title: 'Upload raw materials from Excel', wide: true,
      body: `<p class="small muted">Use the downloaded format and keep its column headers. An upload never changes the stock or average price of an existing item.</p>
        <label class="field full">Excel file (.xlsx)<input id="xl-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label><div id="xl-preview"></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="xl-go" disabled>Confirm upload</button>' });
    let file = null;
    const names = (list, more) => list.slice(0, 8).map(x => esc(x.name || x)).join(', ') + (list.length > 8 ? ` and ${list.length - 8} more` : '') + (more || '');
    $('#xl-file', m.el).onchange = async e => {
      const f = e.target.files[0];
      file = null; $('#xl-go', m.el).disabled = true; $('#xl-preview', m.el).innerHTML = '';
      if (!f) return;
      const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(new Error('That file could not be opened')); r.readAsDataURL(f); }).catch(fail);
      if (!data) return;
      try {
        const p = await api('/inv/materials/import/preview', { method: 'POST', body: { file: data } });
        $('#xl-preview', m.el).innerHTML = `<div class="grid g4" style="margin:10px 0"><div class="card kpi"><div class="v">${p.added.length}</div><div class="l">New items</div></div><div class="card kpi"><div class="v">${p.changed.length}</div><div class="l">Changed items</div></div>
            <div class="card kpi"><div class="v">${p.unchanged}</div><div class="l">Unchanged</div></div><div class="card kpi"><div class="v ${p.errors.length ? 'bad' : ''}">${p.errors.length}</div><div class="l">Errors</div></div></div>
          ${p.added.length ? `<p class="small"><strong>New:</strong> ${names(p.added)}</p>` : ''}${p.changed.length ? `<p class="small"><strong>Changed:</strong> ${names(p.changed)}</p>` : ''}
          ${p.new_suppliers.length ? `<p class="small"><strong>New suppliers, for the owner to confirm:</strong> ${names(p.new_suppliers)}</p>` : ''}
          ${p.errors.length ? `<p class="bad small">Fix these in the file and upload it again. Nothing has been saved.</p><div class="table-wrap"><table class="small"><thead><tr><th>Excel row</th><th>Item</th><th>Problem</th></tr></thead><tbody>${p.errors.slice(0, 200).map(x => `<tr><td>${x.row}</td><td>${esc(x.item || '')}</td><td>${esc(x.message)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
        if (!p.errors.length && (p.added.length || p.changed.length)) { file = data; $('#xl-go', m.el).disabled = false; }
      } catch (er) { fail(er); }
    };
    $('#xl-go', m.el).onclick = async () => {
      try { const r = await api('/inv/materials/import/confirm', { method: 'POST', body: { file } }); m.close(); toast(`Saved: ${r.added.length} new, ${r.changed.length} changed`); go(); } catch (e) { fail(e); }
    };
  };
  const stockEntryModal = kind => {
    const NAME = { count: ['Stock count', 'Counted'], waste: ['Wastage', 'Wasted'], adjust: ['Adjustment', '+ / − qty'] };
    const m = modal({
      title: NAME[kind][0], wide: true,
      body: `${kind === 'count' ? '<p class="small muted">Enter what is actually there. The difference from the system goes to the variance report.</p>' : ''}<div id="se-lines"></div>
        <label class="field full">${kind === 'count' ? 'Note' : 'Reason *'}<input id="se-note" maxlength="200" placeholder="${kind === 'waste' ? 'e.g. Spoilt, expired' : ''}"></label>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="se-go">Save</button>',
    });
    const read = matLines($('#se-lines', m.el), mats, [['qty', NAME[kind][1], kind === 'adjust' ? 'min="-99999"' : '']]);
    $('#se-go', m.el).onclick = async () => {
      const note = $('#se-note', m.el).value.trim(), entries = read().map(r => ({ ...r, kind, note }));
      if (!entries.length) return toast('Add at least one material', true);
      try { await api('/inv/stock/bulk', { method: 'POST', body: { entries } }); m.close(); toast('Saved'); go(); } catch (e) { fail(e); }
    };
  };
  const recipeModal = (r, forSemi = false) => {
    const prods = S.products.filter(p => p.kind !== 'bundle');
    const semis = mats.filter(x => x.kind === 'semi');
    const isSemi = r ? !!r.material_id : forSemi;
    const m = modal({
      title: r ? `Recipe · ${r.product || r.material}` : isSemi ? 'Recipe for a semi-finished material' : 'Recipe for an item', wide: true,
      body: `<div class="form">${isSemi ? `<label class="field">Makes<select id="rc-target" ${r ? 'disabled' : ''}>${semis.map(x => `<option value="${x.id}" ${x.id === r?.material_id ? 'selected' : ''}>${esc(x.name)} (${esc(x.unit)})</option>`).join('')}</select></label>`
        : `<label class="field">Item<select id="rc-target" ${r ? 'disabled' : ''}>${prods.map(p => `<option value="${p.id}" ${p.id === r?.product_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>`}
        <label class="field">One batch makes<input id="rc-yield" type="number" min="0.001" step="any" value="${esc(r?.yield_qty ?? 1)}"></label>
        <label class="field full">Notes<input id="rc-notes" maxlength="300" value="${esc(r?.notes || '')}"></label></div>
        <h3>Materials for one batch</h3><div id="rc-lines"></div>
        <p class="small muted">${isSemi ? 'Making it (Stock → Make) uses these and adds to its stock.' : 'Made-to-order items use these when sold; stocked items when you record baking.'}</p>`,
      foot: `${r ? '<button class="btn danger" id="rc-del">Delete</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="rc-save">Save</button>`,
    });
    const read = matLines($('#rc-lines', m.el), mats.filter(x => !isSemi || x.id !== r?.material_id), [['qty', 'Qty']], r?.items || []);
    $('#rc-save', m.el).onclick = async () => {
      const target = Number($('#rc-target', m.el).value);
      try {
        await api('/inv/recipes', { method: 'PUT', body: { [isSemi ? 'material_id' : 'product_id']: target, yield_qty: Number($('#rc-yield', m.el).value), notes: $('#rc-notes', m.el).value, items: read() } });
        m.close(); toast('Recipe saved'); go();
      } catch (e) { fail(e); }
    };
    $('#rc-del', m.el)?.addEventListener('click', async () => {
      if (!(await confirmBox('Delete this recipe?', 'Delete', true))) return;
      try { await api(`/inv/recipes/${r.id}`, { method: 'DELETE' }); m.close(); go(); } catch (e) { fail(e); }
    });
  };
  const PAY_ON_SPOT = sup => (canPay ? ['cash', 'upi', 'bank', 'cheque', 'card', 'other', 'petty'] : sup?.is_local ? ['cash', 'petty'] : []);
  const purchaseModal = po => {
    const m = modal({
      title: po ? `Receive PO-${po.id} · ${po.supplier}` : 'Purchase bill', xl: true,
      body: `<div class="form"><label class="field">Supplier *<select id="pu-sup" ${po ? 'disabled' : ''}>${supOpts(po?.supplier_id)}</select></label>
        <label class="field">Supplier's bill no.<input id="pu-no" maxlength="40"></label><label class="field">Bill date<input id="pu-date" type="date" value="${todayStr()}" max="${todayStr()}"></label>
        <label class="field">Pay by<input id="pu-due" type="date"></label></div>
        <div id="pu-rule" class="small" style="margin:8px 0"></div>
        <div id="pu-urgent" style="display:none"><label class="check"><input type="checkbox" id="pu-isurgent"> Urgent, no PO: the goods are at the door</label><label class="field full">Why is there no PO? *<input id="pu-why" maxlength="200"></label></div>
        ${po ? '' : '<button class="btn sm" id="pu-copy">Copy this supplier\'s last bill</button>'}
        <div id="pu-lines" style="margin-top:8px"></div>
        <div class="form" style="margin-top:10px"><label class="field">Cartage<input id="pu-cart" type="number" min="0" step="0.01" value="${po?.status === 'approved' && po.cartage ? po.cartage : ''}"></label>
          <div class="field"><span>Bill total&nbsp;</span><strong id="pu-total"></strong></div>
          <label class="field" data-spot>Paid now<input id="pu-paid" type="number" min="0" step="0.01" value="0"></label>
          <label class="field" data-spot>Paid by<select id="pu-pm"></select></label>
          <label class="field full">Notes<input id="pu-notes" maxlength="300"></label></div>
        <p class="small muted">The stock goes up and each item's average price is updated. Cash paid from the counter comes out of the drawer.</p>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="pu-go">Save bill</button>',
    });
    const supNow = () => sups.find(s => s.id === Number($('#pu-sup', m.el).value));
    const lineOf = i => {
      const left = r3c(i.qty - i.received_qty), pack = i.entered_unit && i.entered_unit === i.purchase_unit && i.purchase_unit !== i.unit;
      return pack ? { material_id: i.material_id, qty: r3c(left / i.units_per_purchase), rate: i.entered_rate, uom: 'purchase', tax_rate: i.tax_rate, ref_rate: i.rate } : { material_id: i.material_id, qty: left, rate: i.rate, uom: 'stock', tax_rate: i.tax_rate, ref_rate: i.rate };
    };
    const init = po ? po.items.filter(i => i.qty > i.received_qty).map(lineOf) : [];
    let lines = null;
    const sum = () => { $('#pu-total', m.el).textContent = money(lines.total() + (Number($('#pu-cart', m.el).value) || 0)); };
    lines = buyLines($('#pu-lines', m.el), mats, { init, supplierId: () => supNow()?.id, onChange: () => { if ($('#pu-total', m.el) && lines) sum(); } });
    sum();
    $('#pu-cart', m.el).oninput = sum;
    const paint = async () => {
      const s = supNow(), rule = $('#pu-rule', m.el), urgent = $('#pu-urgent', m.el), methods = PAY_ON_SPOT(s);
      $$('[data-spot]', m.el).forEach(x => { x.style.display = methods.length ? '' : 'none'; });
      $('#pu-pm', m.el).innerHTML = methods.map(x => `<option value="${x}">${x === 'cash' ? 'Counter cash' : PAY_NAME[x]}</option>`).join('');
      urgent.style.display = 'none';
      if (po || !s) { rule.textContent = ''; return; }
      lines.refresh();
      if (!s.needs_po) { rule.textContent = s.is_local ? 'Local market: no PO needed.' : s.is_daily ? 'Daily supplier: no PO needed.' : s.approved ? 'No PO needed.' : 'Not an approved supplier: no PO needed. It shows in the no-PO report.'; return; }
      const open = (await api('/inv/pos?open=1')).filter(p => p.supplier_id === s.id && ['approved', 'partial'].includes(p.status));
      rule.innerHTML = `<strong>${esc(s.name)} is an approved supplier, so a PO is required.</strong> ${open.length ? `Receive against: ${open.map(p => `<button class="btn sm primary" data-frompo="${p.id}">PO-${p.id} · ${money(p.value)}</button>`).join(' ')}` : 'There is no open PO for this supplier.'}`;
      urgent.style.display = '';
      $$('[data-frompo]', rule).forEach(b => b.onclick = () => { m.close(); purchaseModal(open.find(p => p.id === Number(b.dataset.frompo))); });
    };
    $('#pu-sup', m.el).onchange = paint;
    paint();
    $('#pu-copy', m.el)?.addEventListener('click', async () => {
      const s = supNow();
      try {
        const last = (await api(`/inv/suppliers/${s.id}`)).purchases.find(p => p.kind === 'purchase');
        if (!last) return toast('No earlier bill from this supplier', true);
        const b = await api(`/inv/purchases/${last.id}`);
        lines.setLines(b.items.map(i => { const pack = i.entered_unit && i.entered_unit === i.purchase_unit && i.purchase_unit !== i.unit; return { material_id: i.material_id, qty: pack ? i.entered_qty : i.qty, rate: pack ? i.entered_rate : i.rate, uom: pack ? 'purchase' : 'stock', tax_rate: i.tax_rate }; }));
        sum();
      } catch (e) { fail(e); }
    });
    $('#pu-go', m.el).onclick = async () => {
      const paid = Number($('#pu-paid', m.el).value) || 0, s = supNow();
      if (!po && s?.needs_po && !$('#pu-isurgent', m.el).checked) return toast('Receive against a PO, or tick Urgent, no PO and say why', true);
      try {
        await api('/inv/purchases', { method: 'POST', body: { supplier_id: s.id, po_id: po?.id, bill_no: $('#pu-no', m.el).value, bill_date: $('#pu-date', m.el).value, cartage: Number($('#pu-cart', m.el).value) || 0, urgent_reason: $('#pu-isurgent', m.el).checked ? $('#pu-why', m.el).value : null,
          due_date: $('#pu-due', m.el).value || null, notes: $('#pu-notes', m.el).value, items: lines.read(), paid: paid > 0 ? { amount: paid, method: $('#pu-pm', m.el).value } : null } });
        m.close(); toast('Purchase saved'); go();
      } catch (e) { fail(e); }
    };
  };
  const payModalSup = (sup, purchase) => {
    const m = modal({
      title: `Pay ${sup.name}`,
      body: `<p>${purchase ? `Bill ${esc(purchase.bill_no || `#${purchase.id}`)}: ${money(round2(purchase.total - purchase.paid))} unpaid.` : `Balance ${money(sup.balance)}.`}</p>
        <div class="form"><label class="field">Amount<input id="sp-amt" type="number" min="0.01" step="0.01" value="${purchase ? round2(purchase.total - purchase.paid) : Math.max(0, sup.balance)}"></label>
        <label class="field">Paid by<select id="sp-m">${['cash', 'upi', 'bank', 'cheque', 'card', 'other'].map(x => `<option value="${x}">${PAY_NAME[x]}</option>`).join('')}</select></label>
        <label class="field full">Reference<input id="sp-ref" maxlength="60" placeholder="UTR / cheque no."></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="sp-go">Pay</button>',
    });
    $('#sp-go', m.el).onclick = async () => {
      try { await api('/inv/supplier-payments', { method: 'POST', body: { supplier_id: sup.id, purchase_id: purchase?.id, amount: Number($('#sp-amt', m.el).value), method: $('#sp-m', m.el).value, ref: $('#sp-ref', m.el).value } }); m.close(); toast('Payment saved'); go(); } catch (e) { fail(e); }
    };
  };

  if (invTab === 'home') {
    const d = await api('/inv/home');
    const tile = (label, value, tab2, cls = '') => `<button class="card kpi" style="text-align:left;cursor:pointer" data-goto="${tab2}"><div class="v ${cls}">${value}</div><div class="l">${esc(label)}</div></button>`;
    const hasWork = d.pos_waiting.length + d.reviews.length + d.new_suppliers + d.audit_waiting.length;
    body.innerHTML = `<div class="grid g4">${tile('Low stock', `${d.danger.length} danger · ${d.low.length} low`, 'stock', d.danger.length ? 'bad' : '')}${tile('To approve or review', d.pos_waiting.length + d.reviews.length, 'pos', d.pos_waiting.length + d.reviews.length ? 'bad' : '')}
        ${tile('To pay suppliers', money(d.dues), 'suppliers')}${tile('Price rises this month', d.price_rises.length, 'purchases', d.price_rises.length ? 'bad' : '')}${tile(`No-PO purchases this month (${d.no_po.share}% of value)`, `${d.no_po.no_po_bills} · ${money(d.no_po.no_po_value)}`, 'report')}</div>
      <div class="spacer"></div>
      ${d.audits_open.length ? `<div class="card"><strong>Month-end audit:</strong> ${d.audits_open.map(esc).join(', ')} is open for counting. <button class="btn sm primary" data-goto="audit">Open</button></div><div class="spacer"></div>` : ''}
      ${d.audit_waiting.length ? `<div class="card"><strong>Month-end audit waiting for the owner:</strong> ${d.audit_waiting.map(a => `${esc(a.month)}${a.outlet ? `, ${esc(a.outlet)}` : ''}`).join(' · ')} <button class="btn sm primary" data-goto="audit">Open</button></div><div class="spacer"></div>` : ''}
      ${d.details_missing ? `<div class="card"><strong>${d.details_missing} raw material${d.details_missing === 1 ? ' has' : 's have'} details missing.</strong> <button class="btn sm" data-goto="materials">Fill in</button></div><div class="spacer"></div>` : ''}
      ${d.new_suppliers ? `<div class="card"><strong>${d.new_suppliers} new supplier${d.new_suppliers === 1 ? '' : 's'} to confirm.</strong> <button class="btn sm" data-goto="suppliers">Open</button></div><div class="spacer"></div>` : ''}
      ${d.pos_stale ? `<div class="card"><strong>${d.pos_stale} PO${d.pos_stale === 1 ? ' has' : 's have'} been open more than 15 days.</strong> Receive or close ${d.pos_stale === 1 ? 'it' : 'them'}. <button class="btn sm" data-goto="pos">Open</button></div><div class="spacer"></div>` : ''}
      ${d.pos_waiting.length ? `<div class="card table-wrap"><h3>Purchase orders waiting for approval</h3><table><thead><tr><th>PO</th><th>Supplier</th><th>Why</th><th>Raised by</th><th class="num">Value</th><th></th></tr></thead><tbody>
        ${d.pos_waiting.map(p => `<tr><td>PO-${p.id}</td><td>${esc(p.supplier)}</td><td class="small">${esc(p.approval_reason || '')}</td><td>${esc(p.raised_by || '')}</td><td class="num">${money(p.value)}</td><td class="right"><button class="btn sm" data-goto="pos">Open</button></td></tr>`).join('')}</tbody></table></div><div class="spacer"></div>` : ''}
      ${d.reviews.length ? `<div class="card table-wrap"><h3>Bills for the owner to review</h3><table><thead><tr><th>Date</th><th>Bill</th><th>Supplier</th><th>Why</th><th>Saved by</th><th class="num">Total</th><th></th></tr></thead><tbody>
        ${d.reviews.map(p => `<tr data-rev="${p.id}"><td>${esc(fmtDate(p.bill_date))}</td><td>${esc(p.bill_no || `#${p.id}`)}</td><td>${esc(p.supplier)}</td><td class="small">${esc(p.review_reason || '')}</td><td>${esc(p.created_by || '')}</td><td class="num">${money(p.total)}</td>
          <td class="right nowrap">${canOwner ? '<button class="btn sm primary" data-reviewed>Mark reviewed</button>' : ''}</td></tr>`).join('')}</tbody></table></div><div class="spacer"></div>` : ''}
      ${d.danger.length || d.low.length ? `<div class="card table-wrap"><h3>Running out</h3><table><thead><tr><th>Item</th><th class="num">In stock</th><th class="num">Level</th><th></th></tr></thead><tbody>
        ${[...d.danger.map(x => ({ ...x, tag: '<span class="badge due">Danger</span>' })), ...d.low.map(x => ({ ...x, tag: '<span class="badge open">Low</span>' }))].map(x => `<tr><td>${esc(x.name)}</td><td class="num">${fmtQty(x.qty)} ${esc(x.unit)}</td><td class="num">${fmtQty(x.level)}</td><td>${x.tag}</td></tr>`).join('')}</tbody></table></div><div class="spacer"></div>` : ''}
      ${d.price_rises.length ? `<div class="card table-wrap"><h3>Price rises this month</h3><table><thead><tr><th>Item</th><th>Supplier</th><th>Date</th><th class="num">Was</th><th class="num">Now</th><th class="num">Up</th></tr></thead><tbody>
        ${d.price_rises.map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.supplier)}</td><td>${esc(fmtDate(x.bill_date))}</td><td class="num">${money(x.prev_rate)}</td><td class="num">${money(x.rate)}</td><td class="num bad">${x.pct}%</td></tr>`).join('')}</tbody></table></div><div class="spacer"></div>` : ''}
      ${can('admin') ? `<div class="card"><h3>Purchase rules</h3><div class="form"><label class="field">Approval limit per supplier per day<input id="rl-limit" type="number" min="0" step="1" value="${esc(d.limit)}"></label>
          <label class="field">Audit difference that needs a reason, above<input id="rl-audit" type="number" min="0" step="1" value="${esc(S.settings.audit_reason_above ?? 200)}"></label>
          <label class="check"><input type="checkbox" id="rl-req" ${d.po_required ? 'checked' : ''}> Require a PO from approved suppliers</label><label class="field full">Terms printed on every PO<textarea id="rl-terms" rows="3" maxlength="1000">${esc(S.settings.po_terms || '')}</textarea></label></div>
          <button class="btn primary" id="rl-save">Save rules</button></div>` : ''}${!hasWork && !d.danger.length && !d.low.length && !d.price_rises.length && !can('admin') ? '<div class="card empty">Nothing needs you right now.</div>' : ''}`;
    $('#rl-save', body)?.addEventListener('click', async () => {
      try {
        S.settings = await api('/settings', { method: 'PUT', body: { po_approval_limit: Number($('#rl-limit', body).value) || 0, audit_reason_above: Number($('#rl-audit', body).value) || 0, po_required: $('#rl-req', body).checked ? '1' : '0', po_terms: $('#rl-terms', body).value } });
        toast('Rules saved'); go();
      } catch (e) { fail(e); }
    });
    body.onclick = async e => {
      const g = e.target.closest('[data-goto]');
      if (g) {
        if (g.dataset.goto === 'report') { repState = { ...repState, kind: 'inv_no_po', params: { ...DEFAULT_PARAMS.inv_no_po }, saved: null, inbox: null }; location.hash = '#/reports'; return; }
        invTab = g.dataset.goto; openAudit = null; return go();
      }
      if (e.target.closest('[data-reviewed]')) {
        try { await api(`/inv/purchases/${e.target.closest('[data-rev]').dataset.rev}/review`, { method: 'POST', body: {} }); toast('Reviewed'); go(); } catch (er) { fail(er); }
      }
    };
  } else if (invTab === 'materials') {
    const raw = mats;
    body.innerHTML = `<div class="toolbar"><input id="mm-q" placeholder="Search items, brands or suppliers" style="min-width:240px"><span class="grow small muted">${raw.filter(x => x.details_missing).length ? `${raw.filter(x => x.details_missing).length} with details missing` : ''}</span>
        <button class="btn" id="mm-format">⬇ Download format</button><button class="btn" id="mm-list">⬇ Download current list</button>${canBuy ? '<button class="btn" id="mm-up">⬆ Upload Excel</button><button class="btn primary" id="iv-new">+ Raw material</button>' : ''}</div>
      <div class="card table-wrap">${raw.length ? `<table id="mm-table"><thead><tr><th>Item</th><th>Category</th><th>Units</th><th>Approved supplier 1</th><th>Approved supplier 2</th><th class="num">Minimum</th><th class="num">Danger</th><th class="num">Average price</th><th></th></tr></thead><tbody>
        ${raw.map(x => `<tr class="click ${x.active ? '' : 'muted'}" data-mat="${x.id}"><td><strong>${esc(x.name)}</strong>${x.kind === 'semi' ? ' <span class="small muted">Semi-finished</span>' : ''}</td><td>${esc(x.category || '')}</td><td>${esc(packNote(x) || x.unit)}</td><td>${esc(x.supplier1 || '')}</td><td>${esc(x.supplier2 || '')}</td>
          <td class="num">${fmtQty(x.min_level)}</td><td class="num">${fmtQty(x.danger_level)}</td><td class="num">${money(x.cost)} / ${esc(x.unit)}</td><td>${x.details_missing ? '<span class="badge open nowrap">Details missing</span>' : x.active ? '' : '<span class="badge cancelled">Not in use</span>'}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Add your raw materials, one by one or from Excel.</div>'}</div>`;
    $('#mm-q', body).oninput = e => { const q = e.target.value.toLowerCase(); $$('#mm-table tbody tr', body).forEach(tr => { tr.style.display = tr.textContent.toLowerCase().includes(q) ? '' : 'none'; }); };
    $('#mm-format', body).onclick = () => invDownload('/api/inv/materials/template.xlsx', 'Raw materials format.xlsx');
    $('#mm-list', body).onclick = () => invDownload('/api/inv/materials/export.xlsx', 'Raw materials.xlsx');
    if (canBuy) { $('#mm-up', body).onclick = uploadMaterials; $('#iv-new', body).onclick = () => editMaterial(null); }
    body.onclick = e => { const r = e.target.closest('[data-mat]'); if (r) editMaterial(mats.find(x => x.id === Number(r.dataset.mat))); };
  } else if (invTab === 'stock') {
    const value = mats.reduce((s, x) => s + (x.active ? x.value : 0), 0), danger = x => x.danger_level > 0 && x.qty <= x.danger_level, low = mats.filter(x => x.active && x.qty < x.min_level);
    body.innerHTML = `<div class="toolbar"><span class="grow"><strong>${money(value)}</strong> in stock${low.length ? ` · <span class="bad">${low.length} below minimum</span>` : ''}</span>
        ${canCount ? '<button class="btn" id="iv-count">📋 Spot count</button><button class="btn" id="iv-waste">🗑 Wastage</button><button class="btn" id="iv-adj">± Adjust</button>' : ''}
        ${canMake && mats.some(x => x.kind === 'semi') ? '<button class="btn" id="iv-make">🥣 Make</button>' : ''}</div>
      <div class="card table-wrap">${mats.length ? `<table><thead><tr><th>Item</th><th>Category</th><th class="num">In stock</th><th class="num">Minimum</th><th class="num">Danger</th><th class="num">Average price</th><th class="num">Value</th><th></th></tr></thead><tbody>
        ${mats.filter(x => x.active).map(x => `<tr class="click" data-mat="${x.id}"><td><strong>${esc(x.name)}</strong></td><td>${esc(x.category || '')}</td>
          <td class="num">${fmtQty(x.qty)} ${esc(x.unit)}<span class="small muted">${esc(inPacks(x))}</span></td><td class="num">${fmtQty(x.min_level)}</td><td class="num">${fmtQty(x.danger_level)}</td><td class="num">${money(x.cost)}</td><td class="num">${money(x.value)}</td>
          <td>${x.qty <= 0 ? '<span class="badge due">Out</span>' : danger(x) ? '<span class="badge due">Danger</span>' : x.qty < x.min_level ? '<span class="badge open">Low</span>' : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Add your raw materials under Raw materials to start.</div>'}</div>`;
    if (canCount) {
      $('#iv-count').onclick = () => stockEntryModal('count');
      $('#iv-waste').onclick = () => stockEntryModal('waste');
      $('#iv-adj').onclick = () => stockEntryModal('adjust');
    }
    $('#iv-make')?.addEventListener('click', () => {
      const semis = mats.filter(x => x.kind === 'semi' && x.has_recipe);
      if (!semis.length) return toast('Give a semi-finished material a recipe first (Recipes tab)', true);
      const m = modal({ title: 'Make a semi-finished material', body: `<div class="form"><label class="field">What<select id="mk-m">${semis.map(x => `<option value="${x.id}">${esc(x.name)} (${esc(x.unit)})</option>`).join('')}</select></label>
        <label class="field">How much was made<input id="mk-q" type="number" min="0.001" step="any"></label></div><p class="small muted">Its recipe's materials are used up.</p>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="mk-go">Save</button>' });
      $('#mk-go', m.el).onclick = async () => { try { await api('/inv/production', { method: 'POST', body: { material_id: Number($('#mk-m', m.el).value), qty: Number($('#mk-q', m.el).value) } }); m.close(); toast('Saved'); go(); } catch (e) { fail(e); } };
    });
    body.onclick = e => { const r = e.target.closest('[data-mat]'); if (r) editMaterial(mats.find(x => x.id === Number(r.dataset.mat))); };
  } else if (invTab === 'audit') {
    // R66: count blind, lock, explain the differences, the owner approves.
    const AUDIT_S = { counting: ['Counting', 'open'], reasons: ['Differences to explain', 'open'], waiting: ['Waiting for the owner', 'open'], approved: ['Closed', 'paid'], reopened: ['Reopened', 'due'] };
    if (openAudit) {
      const a = await api(`/inv/audits/${openAudit}`);
      const head = `<div class="toolbar"><button class="btn" id="au-back">← All audits</button><h2 style="margin:0">Audit ${esc(a.month)} · ${esc(a.outlet || '')}</h2><span class="badge ${AUDIT_S[a.status][1]}">${AUDIT_S[a.status][0]}</span><span class="grow small muted">${esc(a.owner_note || '')}</span>`;
      const packed = i => i.purchase_unit && i.purchase_unit !== i.unit && i.units_per_purchase > 0;
      if (a.status === 'counting') {
        const counted = a.items.filter(i => i.counted_qty != null).length;
        body.innerHTML = `${head}${canCount ? '<button class="btn" id="au-print">🖨 Print count sheet</button><button class="btn" id="au-save">Save progress</button><button class="btn primary" id="au-submit">Submit counts</button>' : ''}</div>
          <p class="small muted">Enter what is physically there. ${counted} of ${a.items.length} counted. The system quantity stays hidden until the counts are submitted, and then they can't be changed.</p>
          <div class="card table-wrap"><table><thead><tr><th>Item</th><th>Category</th><th>Counted</th></tr></thead><tbody>
          ${a.items.map(i => { const f = packed(i) ? i.units_per_purchase : 0, packs = f && i.counted_qty != null ? Math.floor(i.counted_qty / f + 1e-9) : '', loose = f && i.counted_qty != null ? r3c(i.counted_qty - packs * f) : i.counted_qty ?? '';
            return `<tr data-ai="${i.material_id}" data-f="${f}"><td><strong>${esc(i.name)}</strong></td><td>${esc(i.category || '')}</td><td class="nowrap">${f ? `<input data-packs type="number" min="0" step="1" value="${packs}" style="width:70px" ${canCount ? '' : 'disabled'}> ${esc(i.purchase_unit)} + ` : ''}<input data-loose type="number" min="0" step="any" value="${loose}" style="width:80px" ${canCount ? '' : 'disabled'}> ${esc(i.unit)}</td></tr>`; }).join('')}</tbody></table></div>`;
        const countsNow = () => $$('[data-ai]', body).map(tr => { const f = Number(tr.dataset.f), p = $('[data-packs]', tr)?.value ?? '', l = $('[data-loose]', tr).value; return { material_id: Number(tr.dataset.ai), counted_qty: p === '' && l === '' ? null : (Number(p) || 0) * f + (Number(l) || 0) }; });
        $('#au-print', body)?.addEventListener('click', () => printHtml(`<div class="doc"><h2>Stock count sheet ${esc(a.month)}</h2><p>${esc(a.outlet || '')}. Counted by: ____________</p><table class="doc-items"><thead><tr><th>Item</th><th>Category</th><th>Counted</th></tr></thead><tbody>${a.items.map(i => `<tr><td>${esc(i.name)}</td><td>${esc(i.category || '')}</td><td>${packed(i) ? `____ ${esc(i.purchase_unit)} + ` : ''}____ ${esc(i.unit)}</td></tr>`).join('')}</tbody></table></div>`));
        $('#au-save', body)?.addEventListener('click', async () => { try { await api(`/inv/audits/${a.id}/counts`, { method: 'PUT', body: { items: countsNow() } }); toast('Saved'); go(); } catch (e) { fail(e); } });
        $('#au-submit', body)?.addEventListener('click', async () => {
          try {
            await api(`/inv/audits/${a.id}/counts`, { method: 'PUT', body: { items: countsNow() } });
            if (!(await confirmBox('Submit the counts? They lock, and the differences appear.', 'Submit counts'))) return go();
            await api(`/inv/audits/${a.id}/submit`, { method: 'POST' }); go();
          } catch (e) { fail(e); }
        });
      } else {
        const lines = a.items.filter(i => i.diff_qty !== 0), editing = a.status === 'reasons' && canCount;
        body.innerHTML = `${head}${editing ? '<button class="btn primary" id="au-send">Send to the owner</button>' : ''}${canOwner && ['reasons', 'waiting'].includes(a.status) ? '<button class="btn" id="au-back2">Send back for a recount</button>' : ''}${canOwner && a.status === 'waiting' ? '<button class="btn primary" id="au-ok">Approve and close the month</button>' : ''}${canOwner && a.status === 'approved' ? '<button class="btn" id="au-reopen">Reopen the month</button>' : ''}${canOwner && a.status === 'reopened' ? '<button class="btn primary" id="au-relock">Close the month again</button>' : ''}<button class="btn" id="au-nopo">No-PO report</button></div>
          <div class="grid g4" style="margin-bottom:12px"><div class="card kpi"><div class="v">${a.items.length}</div><div class="l">Items counted</div></div><div class="card kpi"><div class="v">${lines.length}</div><div class="l">With a difference</div></div>
            <div class="card kpi"><div class="v bad">${money(a.loss_value)}</div><div class="l">Stock missing</div></div><div class="card kpi"><div class="v">${money(a.gain_value)}</div><div class="l">Extra stock</div></div></div>
          ${a.gain_value > 0 ? '<p class="small"><strong>Extra stock can mean goods were bought and not recorded.</strong> Check these items against recent deliveries.</p>' : ''}
          <div class="card table-wrap">${lines.length ? `<table><thead><tr><th>Item</th><th class="num">System</th><th class="num">Counted</th><th class="num">Difference</th><th class="num">Value</th><th>Reason</th></tr></thead><tbody>
          ${lines.map(i => `<tr data-ai="${i.material_id}"><td><strong>${esc(i.name)}</strong>${i.diff_qty > 0 ? ' <span class="badge open">Extra stock</span>' : ''}</td><td class="num">${fmtQty(i.system_qty)} ${esc(i.unit)}</td><td class="num">${fmtQty(i.counted_qty)}</td><td class="num ${i.diff_qty < 0 ? 'bad' : ''}">${i.diff_qty > 0 ? '+' : ''}${fmtQty(i.diff_qty)}</td><td class="num">${money(i.diff_value)}</td>
            <td>${editing ? `<input data-why maxlength="200" value="${esc(i.reason || '')}" placeholder="${Math.abs(i.diff_value) > a.reason_above ? 'Reason required' : 'Reason'}">` : esc(i.reason || '')}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Every count matched the system.</div>'}</div>`;
        const act = (id, fn) => $(id, body)?.addEventListener('click', async () => { try { await fn(); go(); } catch (e) { fail(e); } });
        act('#au-send', () => api(`/inv/audits/${a.id}/send`, { method: 'POST', body: { items: $$('[data-why]', body).map(x => ({ material_id: Number(x.closest('[data-ai]').dataset.ai), reason: x.value })) } }));
        act('#au-ok', async () => { if (await confirmBox(`Approve the audit? Stock is corrected by the differences and ${a.month} locks.`, 'Approve')) await api(`/inv/audits/${a.id}/approve`, { method: 'POST' }); });
        act('#au-back2', async () => { const reason = await askReason('Send back for a recount?', 'Why?', 'Send back'); if (reason) await api(`/inv/audits/${a.id}/send-back`, { method: 'POST', body: { reason } }); });
        act('#au-reopen', async () => { const reason = await askReason(`Reopen ${a.month}?`, 'Why is it reopened?', 'Reopen'); if (reason) await api(`/inv/audits/${a.id}/reopen`, { method: 'POST', body: { reason } }); });
        act('#au-relock', () => api(`/inv/audits/${a.id}/relock`, { method: 'POST' }));
        $('#au-nopo', body).onclick = () => {
          const [y, mo] = a.month.split('-').map(Number), to = `${a.month}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`;
          repState = { ...repState, kind: 'inv_no_po', params: { range: 'custom', from: `${a.month}-01`, to }, saved: null, inbox: null };
          location.hash = '#/reports';
        };
      }
      $('#au-back', body).onclick = () => { openAudit = null; go(); };
    } else {
      const { audits, months_open: open } = await api('/inv/audits');
      body.innerHTML = `<div class="toolbar"><span class="grow small muted">Count every item at month end. The owner approves, and the month then locks against backdated bills.</span>
          ${canCount ? open.map(mo => `<button class="btn primary" data-start="${esc(mo)}">Start audit for ${esc(mo)}</button>`).join(' ') : ''}</div>
        <div class="card table-wrap">${audits.length ? `<table><thead><tr><th>Month</th><th>Status</th><th>Started by</th><th>Approved by</th><th class="num">Items</th><th class="num">Missing</th><th class="num">Extra</th></tr></thead><tbody>
          ${audits.map(x => `<tr class="click" data-open="${x.id}"><td><strong>${esc(x.month)}</strong><div class="small muted">${esc(x.outlet || '')}</div></td><td><span class="badge ${AUDIT_S[x.status][1]}">${AUDIT_S[x.status][0]}</span></td><td>${esc(x.started_by || '')}</td><td>${esc(x.approved_by || '')}</td><td class="num">${x.items}</td><td class="num">${['counting'].includes(x.status) ? '' : money(x.loss_value)}</td><td class="num">${['counting'].includes(x.status) ? '' : money(x.gain_value)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No audits yet. The audit for a month opens on its last day, after End of Day.</div>'}</div>`;
      body.onclick = async e => {
        const s = e.target.closest('[data-start]');
        if (s) { try { openAudit = (await api('/inv/audits', { method: 'POST', body: { month: s.dataset.start } })).id; go(); } catch (er) { fail(er); } return; }
        const r = e.target.closest('[data-open]');
        if (r) { openAudit = Number(r.dataset.open); go(); }
      };
    }
  } else if (invTab === 'recipes') {
    const rs = await api('/inv/recipes');
    const items = rs.filter(r => r.product_id), semi = rs.filter(r => r.material_id);
    body.innerHTML = `<div class="toolbar"><span class="grow small muted">Recipe cost uses each material's current average price.</span>${canMake ? `<button class="btn" id="rc-semi">+ Semi-finished recipe</button><button class="btn primary" id="rc-new">+ Item recipe</button>` : ''}</div>
      <div class="card table-wrap">${items.length ? `<table><thead><tr><th>Item</th><th class="num">Materials</th><th class="num">Cost</th><th class="num">Price</th><th class="num">Food cost %</th></tr></thead><tbody>
        ${items.map(r => `<tr class="click" data-rc="${r.id}"><td><strong>${esc(r.product)}</strong></td><td class="num">${r.items.length}</td><td class="num">${money(r.cost)}</td><td class="num">${money(r.price)}</td>
          <td class="num">${r.price ? `${(r.cost / r.price * 100).toFixed(1)}%` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No item recipes yet.</div>'}</div>
      ${semi.length ? `<div class="spacer"></div><div class="card table-wrap"><h3>Semi-finished</h3><table><thead><tr><th>Makes</th><th class="num">Batch</th><th class="num">Cost per unit</th></tr></thead><tbody>
        ${semi.map(r => `<tr class="click" data-rc="${r.id}"><td><strong>${esc(r.material)}</strong></td><td class="num">${fmtQty(r.yield_qty)}</td><td class="num">${money(r.cost)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
    if (canMake) $('#rc-new').onclick = () => recipeModal(null, false);
    if (canMake) $('#rc-semi').onclick = () => (mats.some(x => x.kind === 'semi') ? recipeModal(null, true) : toast('Add a semi-finished material on the Stock tab first', true));
    body.onclick = e => { const r = e.target.closest('[data-rc]'); if (r && canMake) recipeModal(rs.find(x => x.id === Number(r.dataset.rc))); };
  } else if (invTab === 'purchases') {
    const list = await api(`/inv/purchases?from=${addDays(todayStr(), -60)}&to=${todayStr()}`);
    body.innerHTML = `<div class="toolbar"><span class="grow small muted">Last 60 days. Reports → Inventory has every period.</span>${canBuy ? '<button class="btn primary" id="pu-new">+ Purchase bill</button>' : ''}</div>
      <div class="card table-wrap">${list.length ? `<table><thead><tr><th>Date</th><th>Bill</th><th>Supplier</th><th>How</th><th class="num">Total</th><th class="num">Paid</th><th class="num">Balance</th></tr></thead><tbody>
        ${list.map(p => `<tr class="click" data-pu="${p.id}"><td>${esc(fmtDate(p.bill_date))}</td><td>${esc(p.bill_no || `#${p.id}`)}</td><td>${esc(p.supplier)}</td><td>${p.kind === 'return' ? '<span class="badge cancelled">Return</span>' : esc(ROUTE_S[p.route] || '')}${p.review_status === 'pending' ? ' <span class="badge open">To review</span>' : ''}${p.off_list ? ' <span class="badge open">Off-list</span>' : ''}</td>
          <td class="num">${money(p.total)}</td><td class="num">${p.kind === 'return' ? '' : money(p.paid)}</td><td class="num">${p.kind === 'return' ? '' : money(round2(p.total - p.paid))}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No purchases yet.</div>'}</div>`;
    if (canBuy) $('#pu-new').onclick = () => (sups.length ? purchaseModal(null) : toast('Add a supplier first', true));
    body.onclick = async e => {
      const r = e.target.closest('[data-pu]');
      if (!r) return;
      const p = await api(`/inv/purchases/${r.dataset.pu}`);
      const sup = sups.find(s => s.id === p.supplier_id);
      const m = modal({
        title: `${p.kind === 'return' ? 'Purchase return' : 'Purchase'} ${p.bill_no || `#${p.id}`} · ${p.supplier}`, wide: true,
        body: `<table class="small"><thead><tr><th>Material</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">GST</th><th class="num">Amount</th></tr></thead><tbody>
          ${p.items.map(i => `<tr><td>${esc(i.name)}</td><td class="num">${fmtQty(i.qty)} ${esc(i.unit)}</td><td class="num">${money(i.rate)}</td><td class="num">${money(i.tax)}</td><td class="num">${money(i.amount + i.tax)}</td></tr>`).join('')}</tbody></table>
          <p>${p.cartage ? `Cartage ${money(p.cartage)} · ` : ''}Total ${money(p.total)}${p.kind === 'purchase' ? ` · paid ${money(p.paid)} · returned ${money(p.returned)}` : ''}${p.notes ? `<br><span class="muted">${esc(p.notes)}</span>` : ''}</p>
          ${p.review_reason ? `<p class="small"><strong>${p.review_status === 'pending' ? 'Waiting for the owner' : `Reviewed by ${esc(p.reviewed_by || '')}`}:</strong> ${esc(p.review_reason)}${p.review_note ? ` · ${esc(p.review_note)}` : ''}</p>` : ''}
          ${p.kind === 'purchase' ? '<h3>Return items</h3><div id="pr-lines"></div><label class="field full">Reason<input id="pr-notes" maxlength="200"></label>' : ''}`,
        foot: `<button class="btn" data-close>Close</button>${p.kind === 'purchase' ? `${canBuy ? '<button class="btn danger" id="pr-go">Return these</button>' : ''}${canOwner && p.review_status === 'pending' ? '<button class="btn primary" id="pr-rev">Mark reviewed</button>' : ''}${canPay && p.total - p.paid > 0.009 && !(p.route === 'urgent' && p.review_status === 'pending') ? '<button class="btn primary" id="pr-pay">Pay</button>' : ''}` : ''}`,
      });
      const pmats = mats.filter(x => p.items.some(i => i.material_id === x.id));
      const read = p.kind === 'purchase' ? matLines($('#pr-lines', m.el), pmats, [['qty', 'Qty back']]) : null;
      $('#pr-pay', m.el)?.addEventListener('click', () => { m.close(); payModalSup(sup, p); });
      $('#pr-rev', m.el)?.addEventListener('click', async () => { try { await api(`/inv/purchases/${p.id}/review`, { method: 'POST', body: {} }); m.close(); toast('Reviewed'); go(); } catch (er) { fail(er); } });
      $('#pr-go', m.el)?.addEventListener('click', async () => {
        try { await api(`/inv/purchases/${p.id}/return`, { method: 'POST', body: { items: read(), notes: $('#pr-notes', m.el).value } }); m.close(); toast('Returned to the supplier'); go(); } catch (er) { fail(er); }
      });
    };
  } else if (invTab === 'pos') {
    const pos = await api('/inv/pos');
    const limit = Number(S.settings.po_approval_limit) || 0;
    body.innerHTML = `<div class="toolbar"><span class="grow small muted">Up to ${money(limit)} per supplier per day is approved automatically. Above that, the owner approves.</span>${canBuy ? '<button class="btn primary" id="po-new">+ Purchase order</button>' : ''}</div>
      <div class="card table-wrap">${pos.length ? `<table><thead><tr><th>PO</th><th>Date</th><th>Supplier</th><th>Status</th><th>Raised by</th><th>Approved by</th><th class="num">Value</th><th></th></tr></thead><tbody>
        ${pos.map(p => `<tr data-po="${p.id}"><td>PO-${p.id}</td><td>${esc(fmtDate(p.created_at.slice(0, 10)))}</td><td>${esc(p.supplier)}</td><td><span class="badge ${PO_S[p.status][1]}">${PO_S[p.status][0]}</span>${p.status === 'raised' && p.approval_reason ? `<div class="small muted">${esc(p.approval_reason)}</div>` : ''}</td>
          <td>${esc(p.raised_by || '')}</td><td>${esc(p.approved_by || '')}</td><td class="num">${money(p.value)}</td>
          <td class="right nowrap"><button class="btn sm" data-poa="print" aria-label="Print PO-${p.id}">🖨</button> ${p.status === 'raised' && canOwner ? '<button class="btn sm primary" data-poa="approve">Approve</button> <button class="btn sm danger" data-poa="reject">Reject</button> ' : ''}${canBuy && ['approved', 'partial'].includes(p.status) ? '<button class="btn sm primary" data-poa="receive">Receive</button> <button class="btn sm" data-poa="close">Close PO</button> ' : ''}
            ${canBuy && ['raised', 'approved'].includes(p.status) ? '<button class="btn sm danger" data-poa="cancel" aria-label="Cancel PO-' + p.id + '">✕</button>' : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No purchase orders yet.</div>'}</div>`;
    const printPo = p => printHtml(`<div class="doc">${shopHead()}${S.settings.gstin ? `<div>GSTIN ${esc(S.settings.gstin)}</div>` : ''}<h2>Purchase order PO-${p.id}</h2><p>Date ${esc(fmtDate(p.created_at.slice(0, 10)))}${p.expected_on ? ` · Expected ${esc(fmtDate(p.expected_on))}` : ''}<br>To: <strong>${esc(p.supplier)}</strong>${p.outlet ? `<br>Deliver to: ${esc(p.outlet)}` : ''}</p>
      <table class="doc-items"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">GST %</th><th class="num">Amount</th></tr></thead><tbody>${p.items.map(i => `<tr><td>${esc(i.name)}</td><td class="num">${fmtQty(i.entered_qty ?? i.qty)} ${esc(i.entered_unit || i.unit)}</td><td class="num">${money(i.entered_rate ?? i.rate)}</td><td class="num">${i.tax_rate || 0}</td><td class="num">${money(i.qty * i.rate * (1 + (i.tax_rate || 0) / 100))}</td></tr>`).join('')}</tbody></table>
      <p>${p.cartage ? `Cartage ${money(p.cartage)}<br>` : ''}<strong>Total ${money(p.value)}</strong></p>${p.approved_by ? `<p class="small">Approved: ${esc(p.approved_by)}</p>` : ''}${p.notes ? `<p class="small">${esc(p.notes)}</p>` : ''}${S.settings.po_terms ? `<h3>Terms</h3><p class="small" style="white-space:pre-line">${esc(S.settings.po_terms)}</p>` : ''}</div>`);
    if (canBuy) $('#po-new').onclick = () => {
      if (!sups.length) return toast('Add a supplier first', true);
      const m = modal({ title: 'Purchase order', xl: true, body: `<div class="form"><label class="field">Supplier *<select id="po-sup">${supOpts()}</select></label>
          <label class="field">Expected on<input id="po-exp" type="date" min="${todayStr()}"></label><label class="field">Cartage<input id="po-cart" type="number" min="0" step="0.01"></label><div class="field"><span>Total with GST&nbsp;</span><strong id="po-total"></strong><div class="small muted" id="po-hint"></div></div><label class="field full">Notes<input id="po-notes" maxlength="300"></label></div><div id="po-lines"></div>`,
        foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="po-go">Raise PO</button>' });
      let lines = null;
      const sum = () => { const v = lines.total() + (Number($('#po-cart', m.el).value) || 0); $('#po-total', m.el).textContent = money(v); $('#po-hint', m.el).textContent = v > limit ? 'Goes to the owner for approval' : ''; };
      lines = buyLines($('#po-lines', m.el), mats, { supplierId: () => Number($('#po-sup', m.el).value), onChange: () => { if ($('#po-total', m.el) && lines) sum(); } });
      sum();
      $('#po-cart', m.el).oninput = sum;
      $('#po-sup', m.el).onchange = () => lines.refresh();
      $('#po-go', m.el).onclick = async () => {
        try { const po = await api('/inv/pos', { method: 'POST', body: { supplier_id: Number($('#po-sup', m.el).value), expected_on: $('#po-exp', m.el).value || null, cartage: Number($('#po-cart', m.el).value) || 0, notes: $('#po-notes', m.el).value, items: lines.read() } }); m.close(); toast(po.status === 'approved' ? 'PO raised and approved: it is within the limit' : 'PO sent to the owner for approval'); go(); } catch (e) { fail(e); }
      };
    };
    body.onclick = async e => {
      const b = e.target.closest('[data-poa]');
      if (!b) return;
      const po = pos.find(p => p.id === Number(b.closest('[data-po]').dataset.po));
      if (b.dataset.poa === 'receive') return purchaseModal(po);
      if (b.dataset.poa === 'print') return printPo(po);
      if (b.dataset.poa === 'reject') {
        const reason = await askReason(`Reject PO-${po.id}?`, 'Why is it rejected?', 'Reject');
        if (!reason) return;
        try { await api(`/inv/pos/${po.id}/reject`, { method: 'POST', body: { reason } }); go(); } catch (er) { fail(er); }
        return;
      }
      if (b.dataset.poa === 'cancel' && !(await confirmBox(`Cancel PO-${po.id}?`, 'Cancel PO', true))) return;
      try { await api(`/inv/pos/${po.id}/${b.dataset.poa}`, { method: 'POST' }); go(); } catch (er) { fail(er); }
    };
  } else if (invTab === 'suppliers') {
    const fresh = sups.filter(s => !s.confirmed);
    const tags = s => [s.is_local ? '<span class="badge ready">Local market</span>' : '', s.approved ? `<span class="badge paid">Approved · ${s.items} item${s.items === 1 ? '' : 's'}</span>` : '', s.is_daily ? '<span class="badge ready">Daily, no PO</span>' : '', s.confirmed ? '' : '<span class="badge open">New</span>'].join(' ');
    body.innerHTML = `<div class="toolbar"><span class="grow small muted">A supplier is approved once it is confirmed and named on an item. Approved suppliers need a PO.</span>${canOwner && fresh.length > 1 ? `<button class="btn" id="su-all">Confirm all ${fresh.length} new</button>` : ''}${canBuy ? '<button class="btn primary" id="su-new">+ Supplier</button>' : ''}</div>
      <div class="card table-wrap">${sups.length ? `<table><thead><tr><th>Supplier</th><th></th><th>Phone</th><th>GSTIN</th><th class="num">To pay</th><th></th></tr></thead><tbody>
        ${sups.map(s => `<tr data-su="${s.id}" class="${s.active ? '' : 'muted'}"><td><strong>${esc(s.name)}</strong></td><td>${tags(s)}</td><td>${esc(s.phone || '')}</td><td>${esc(s.gstin || '')}</td><td class="num">${money(s.balance)}</td>
          <td class="right nowrap">${canOwner && !s.confirmed ? '<button class="btn sm primary" data-sua="confirm">Confirm</button> ' : ''}${canOwner && !s.is_local ? `<button class="btn sm" data-sua="daily">${s.is_daily ? 'Not daily' : 'Daily supplier'}</button> ` : ''}${canBuy ? '<button class="btn sm" data-sua="edit">Edit</button> ' : ''}${canPay && s.balance > 0.009 ? '<button class="btn sm primary" data-sua="pay">Pay</button>' : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No suppliers yet.</div>'}</div>`;
    $('#su-all', body)?.addEventListener('click', async () => { try { await api('/inv/suppliers/confirm-all', { method: 'POST', body: {} }); toast('Confirmed'); go(); } catch (e) { fail(e); } });
    const editSup = s => {
      const m = modal({ title: s ? s.name : 'New supplier', body: `<div class="form"><label class="field">Name *<input id="su-name" maxlength="80" value="${esc(s?.name || '')}"></label>
          <label class="field">Phone<input id="su-phone" maxlength="20" value="${esc(s?.phone || '')}"></label><label class="field">Email<input id="su-email" maxlength="80" value="${esc(s?.email || '')}"></label>
          <label class="field">GSTIN<input id="su-gstin" maxlength="15" style="text-transform:uppercase" value="${esc(s?.gstin || '')}"></label>
          <label class="field full">Address<input id="su-addr" maxlength="200" value="${esc(s?.address || '')}"></label>
          <label class="field">Opening balance (we owe)<input id="su-open" type="number" step="0.01" value="${esc(s?.opening_balance ?? 0)}"></label>
          ${s ? `<label class="check"><input type="checkbox" id="su-on" ${s.active ? 'checked' : ''}> Active</label>` : ''}</div>`,
        foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="su-go">Save</button>' });
      $('#su-go', m.el).onclick = async () => {
        const b = { name: $('#su-name', m.el).value, phone: $('#su-phone', m.el).value, email: $('#su-email', m.el).value, gstin: $('#su-gstin', m.el).value, address: $('#su-addr', m.el).value,
          opening_balance: Number($('#su-open', m.el).value) || 0, active: s ? $('#su-on', m.el).checked : true };
        try { await api(s ? `/inv/suppliers/${s.id}` : '/inv/suppliers', { method: s ? 'PUT' : 'POST', body: b }); m.close(); toast('Saved'); go(); } catch (e) { fail(e); }
      };
    };
    if (canBuy) $('#su-new').onclick = () => editSup(null);
    body.onclick = e => {
      const b = e.target.closest('[data-sua]');
      if (!b) return;
      const s = sups.find(x => x.id === Number(b.closest('[data-su]').dataset.su));
      if (b.dataset.sua === 'confirm' || b.dataset.sua === 'daily') {
        api(`/inv/suppliers/${s.id}/owner`, { method: 'POST', body: b.dataset.sua === 'confirm' ? { confirmed: true } : { is_daily: !s.is_daily } }).then(() => { toast('Saved'); go(); }).catch(fail);
      } else if (b.dataset.sua === 'edit') editSup(s); else payModalSup(s, null);
    };
  } else if (invTab === 'indents') {
    // R53, R54: the production manager asks; the purchase manager sends against it.
    const list = await api('/inv/indents');
    const ST = { open: ['Waiting', 'open'], partial: ['Part sent', 'open'], filled: ['Sent', 'paid'], cancelled: ['Cancelled', 'cancelled'] };
    body.innerHTML = `<div class="toolbar"><span class="grow small muted">The production manager asks for what production needs; the purchase manager sends it.</span>${canMake ? '<button class="btn primary" id="mi-new">+ Material indent</button>' : ''}</div>
      <div class="card table-wrap">${list.length ? `<table><thead><tr><th>#</th><th>Date</th><th>For</th><th>Needed on</th><th>Asked by</th><th>Items</th><th>Status</th><th></th></tr></thead><tbody>
        ${list.map(i => `<tr data-mi="${i.id}"><td>${i.id}</td><td>${esc(fmtDate(i.created_at.slice(0, 10)))}</td><td>${esc(i.outlet || '')}</td><td>${esc(fmtDate(i.needed_on))}</td><td>${esc(i.raised_by || '')}</td>
          <td class="small">${i.items.map(x => `${fmtQty(x.qty)} ${esc(x.unit)} ${esc(x.name)}${x.qty_sent ? ` (${fmtQty(x.qty_sent)} sent)` : ''}`).join(', ')}${i.notes ? `<div class="muted">${esc(i.notes)}</div>` : ''}</td>
          <td><span class="badge ${ST[i.status][1]}">${ST[i.status][0]}</span></td>
          <td class="right nowrap">${canBuy && ['open', 'partial'].includes(i.status) ? '<button class="btn sm primary" data-mia="send">Send</button> ' : ''}${canMake && i.status === 'open' ? '<button class="btn sm danger" data-mia="cancel">✕</button>' : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No material indents yet.</div>'}</div>`;
    if (canMake) $('#mi-new').onclick = () => {
      const m = modal({ title: 'Material indent', wide: true, body: `<div class="form"><label class="field">Needed on<input id="mi-on" type="date" min="${todayStr()}"></label><label class="field full">Notes<input id="mi-notes" maxlength="300"></label></div><div id="mi-lines"></div>`,
        foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="mi-go">Send to purchasing</button>' });
      const read = matLines($('#mi-lines', m.el), mats, [['qty', 'Qty']]);
      $('#mi-go', m.el).onclick = async () => {
        try { await api('/inv/indents', { method: 'POST', body: { needed_on: $('#mi-on', m.el).value || null, notes: $('#mi-notes', m.el).value, items: read() } }); m.close(); toast('Sent to purchasing'); go(); } catch (e) { fail(e); }
      };
    };
    body.onclick = async e => {
      const b = e.target.closest('[data-mia]');
      if (!b) return;
      const i = list.find(x => x.id === Number(b.closest('[data-mi]').dataset.mi));
      if (b.dataset.mia === 'cancel') {
        if (!(await confirmBox(`Cancel indent #${i.id}?`, 'Cancel indent', true))) return;
        try { await api(`/inv/indents/${i.id}/cancel`, { method: 'POST' }); go(); } catch (er) { fail(er); }
        return;
      }
      const stockOf = id => mats.find(x => x.id === id)?.qty ?? 0;
      const m = modal({ title: `Send against indent #${i.id}`, wide: true, body: `<table class="small"><thead><tr><th>Material</th><th class="num">Asked</th><th class="num">Sent</th><th class="num">In stock</th><th class="num">Sending</th></tr></thead><tbody>
          ${i.items.map(x => { const left = r3c(x.qty - x.qty_sent); return `<tr><td>${esc(x.name)}</td><td class="num">${fmtQty(x.qty)} ${esc(x.unit)}</td><td class="num">${fmtQty(x.qty_sent)}</td><td class="num">${fmtQty(stockOf(x.material_id))}</td>
            <td class="num"><input type="number" min="0" max="${left}" step="any" data-misend="${x.material_id}" value="${left}" style="width:90px"></td></tr>`; }).join('')}</tbody></table>`,
        foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="ms-go">Send to production</button>' });
      $('#ms-go', m.el).onclick = async () => {
        try { await api('/inv/transfers', { method: 'POST', body: { indent_id: i.id, items: $$('[data-misend]', m.el).map(x => ({ material_id: Number(x.dataset.misend), qty: Number(x.value) || 0 })) } }); m.close(); toast('Sent to production'); go(); } catch (er) { fail(er); }
      };
    };
  } else if (invTab === 'transfers') {
    const ts = await api('/inv/transfers');
    const ST = { sent: ['On the way', 'open'], received: ['Received', 'paid'], cancelled: ['Cancelled', 'cancelled'] };
    body.innerHTML = `<div class="toolbar"><span class="grow small muted">Sent at average price; the receiving outlet enters what actually arrived.</span>${canBuy ? '<button class="btn primary" id="tr-new">+ Send materials</button>' : ''}</div>
      <div class="card table-wrap">${ts.length ? `<table><thead><tr><th>#</th><th>Sent</th><th>From → to</th><th>Items</th><th class="num">Value</th><th>Status</th><th></th></tr></thead><tbody>
        ${ts.map(x => `<tr data-tr="${x.id}"><td>${x.id}</td><td>${esc(fmtDateTime(x.sent_at))}</td><td>${esc(x.from_name)} → ${esc(x.to_name)}</td><td class="small">${x.items.map(i => `${fmtQty(i.qty_sent)} ${esc(i.unit)} ${esc(i.name)}`).join(', ')}</td>
          <td class="num">${money(x.value)}</td><td><span class="badge ${ST[x.status][1]}">${ST[x.status][0]}</span></td>
          <td class="right nowrap">${canCount && x.status === 'sent' && x.to_outlet === S.outletId ? '<button class="btn sm primary" data-tra="receive">Receive</button> ' : ''}${canBuy && x.status === 'sent' ? '<button class="btn sm danger" data-tra="cancel">✕</button>' : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No transfers yet.</div>'}</div>`;
    if (canBuy) $('#tr-new').onclick = () => {
      const outs = S.outlets.filter(o => o.active && o.id !== S.outletId);
      const m = modal({ title: 'Send materials', wide: true, body: `<div class="form"><label class="field">To<select id="tr-to">${outs.map(o => `<option value="${o.id}">${esc(o.name)}</option>`).join('')}</select></label>
          <label class="field full">Notes<input id="tr-notes" maxlength="300"></label></div><div id="tr-lines"></div>`,
        foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="tr-go">Send</button>' });
      const read = matLines($('#tr-lines', m.el), mats, [['qty', 'Qty']]);
      $('#tr-go', m.el).onclick = async () => {
        try { await api('/inv/transfers', { method: 'POST', body: { to_outlet: Number($('#tr-to', m.el).value), notes: $('#tr-notes', m.el).value, items: read() } }); m.close(); toast('Sent'); go(); } catch (e) { fail(e); }
      };
    };
    body.onclick = async e => {
      const b = e.target.closest('[data-tra]');
      if (!b) return;
      const x = ts.find(y => y.id === Number(b.closest('[data-tr]').dataset.tr));
      if (b.dataset.tra === 'cancel') {
        if (!(await confirmBox('Cancel this transfer? The stock goes back to the sender.', 'Cancel transfer', true))) return;
        try { await api(`/inv/transfers/${x.id}/cancel`, { method: 'POST' }); go(); } catch (er) { fail(er); }
        return;
      }
      const m = modal({ title: `Receive transfer #${x.id}`, body: `<table class="small"><thead><tr><th>Material</th><th class="num">Sent</th><th class="num">Arrived</th></tr></thead><tbody>
          ${x.items.map(i => `<tr><td>${esc(i.name)}</td><td class="num">${fmtQty(i.qty_sent)} ${esc(i.unit)}</td><td class="num"><input type="number" min="0" step="any" data-rcv="${i.material_id}" value="${i.qty_sent}" style="width:90px"></td></tr>`).join('')}</tbody></table>`,
        foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="rv-go">Receive</button>' });
      $('#rv-go', m.el).onclick = async () => {
        try { await api(`/inv/transfers/${x.id}/receive`, { method: 'POST', body: { items: $$('[data-rcv]', m.el).map(i => ({ material_id: Number(i.dataset.rcv), qty_received: Number(i.value) })) } }); m.close(); toast('Received'); go(); } catch (er) { fail(er); }
      };
    };
  }
};
const r3c = n => Math.round(Number(n) * 1000) / 1000;

// R76: every table gets paging, filters, Print / PDF and CSV. CSV follows the same right as report downloads.
initTables({ print: printHtml, head: shopHead });

// ---------- Boot ----------
boot().catch(err => { $('#view').innerHTML = `<div class="empty">⚠️ Can't reach the server: ${esc(err.message)}</div>`; });
