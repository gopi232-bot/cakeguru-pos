// Staff sign-in, the lock screen and the time clock.
import { api } from './api.js';
import { $, $$, DASH, S, esc, fail, money, round2, toast } from './basics.js';
import { forgetCart } from './cart.js';
import { lightState, paintLight, refreshDay } from './day.js';
import { modal } from './dialogs.js';
import { loadBase, paintNav, route } from './navigation.js';
import { outletName, switchOutlet } from './outlets.js';

export const ROLE_LABEL = {
  biller: 'Biller',
  cashier: 'Cashier',
  supervisor: 'Supervisor',
  kitchen: 'Icing team',
  live_kitchen: 'Live kitchen',
  dispatcher: 'Dispatcher',
  wholesale: 'Wholesale',
  admin: 'Admin',
  finance: 'Finance manager',
  production_manager: 'Production manager',
  purchase_manager: 'Purchase manager',
  manager: 'Manager (shop and back office)',
};
export const can = perm => !!S.user && (Array.isArray(perm) ? perm.some(can) : perm === 'any' || S.user.perms.includes(perm));
// R60: tables, bundles and the time clock can be switched off per bakery.
export const featureOn = name => S.settings[`feature_${name}`] !== '0';
// R126: the modules this bakery has. moduleShown also covers one that left the plan but has records to look at.
export const moduleRow = key => S.settings.modules?.list.find(m => m.key === key);
export const moduleOn = key => moduleRow(key)?.on !== false;
export const moduleShown = keys =>
  [].concat(keys).some(k => {
    const m = moduleRow(k);
    return !m || m.on || m.old;
  });
export const roleOffered = role => {
  const need = S.settings.role_modules?.[role];
  return !need || need.some(moduleOn);
};
// Someone who only takes money: their screens are about payments and nothing else.
export const cashierOnly = () => has('bill.collect') && !has('bill.sale') && !has('bill.orders') && !has('bill.tables') && !can('approve') && !can('oversee');
// A right from Staff → Rights (e.g. 'bill.reprint').
export const has = right => !!S.user?.rights?.includes(right);
// A discount code's value: a % off or a flat amount off.
export const codeOff = c => (c.kind === 'bogo' ? `buy ${c.buy_qty} get ${c.get_qty} free` : c.kind === 'flat' ? `${money(c.amount)} off` : `${c.pct}% off`);
export const codeAmount = (c, sub) => (!c ? 0 : c.kind === 'flat' ? Math.min(sub, Number(c.amount) || 0) : round2((sub * (Number(c.pct) || 0)) / 100));
export const orderCode = o => (o.discount_flat != null ? { kind: 'flat', amount: o.discount_flat } : { kind: 'pct', pct: o.discount_pct });
export const CLOCK_LABEL = { out: 'Clocked out', in: 'On shift', break: 'On break' };
export const CLOCK_ACTIONS = {
  out: [['in', 'Clock in']],
  in: [
    ['break_start', 'Start break'],
    ['out', 'Clock out'],
  ],
  break: [
    ['break_end', 'End break'],
    ['out', 'Clock out'],
  ],
};
export const timeOf = s => (s ? new Date(s.replace(' ', 'T')).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '');
export async function boot() {
  try {
    S.user = await api('/auth/me', { approve: false });
  } catch (e) {
    if (e.status === 401) return showLock();
    throw e;
  }
  await startSession();
}
export async function startSession() {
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
export function askSecurity() {
  if (!DASH || !S.user) return;
  if (S.user.must_change_password) forcePasswordChange();
  else if (S.user.codes_needed) {
    toast('Turn on one-time codes to use the BakeWise cloud');
    accountSecurity();
  }
}
// A password someone else set is temporary: nothing else can be used until the owner picks their own.
export function forcePasswordChange() {
  const m = modal({
    title: 'Choose your own password',
    body: `<p class="small muted">You signed in with a temporary password. Pick your own before you carry on; it signs you out everywhere else.</p>
      <div class="form">
        <label class="field full">Temporary password<input id="fp-cur" type="password" autocomplete="current-password"></label>
        <label class="field">New password (8+ characters)<input id="fp-new" type="password" autocomplete="new-password"></label>
        <label class="field">Repeat new password<input id="fp-new2" type="password" autocomplete="new-password"></label></div>`,
    foot: '<button class="btn primary" id="fp-go">Save password</button>',
    onClose: () => {
      if (S.user?.must_change_password) setTimeout(forcePasswordChange, 0);
    },
  });
  $('.x', m.el).hidden = true;
  $('#fp-cur', m.el).focus();
  $('#fp-go', m.el).onclick = async () => {
    if ($('#fp-new', m.el).value !== $('#fp-new2', m.el).value) return toast("The new passwords don't match", true);
    try {
      await api('/auth/account/password', { method: 'POST', approve: false, body: { current: $('#fp-cur', m.el).value, password: $('#fp-new', m.el).value } });
      S.user = await api('/auth/me');
      m.close();
      toast('Password saved');
      askSecurity();
    } catch (e) {
      fail(e);
    }
  };
}
export let lockInfo = {};
export async function showLock(message = '') {
  S.user = null;
  $$('.modal-bg').forEach(m => m.remove());
  $('#view').innerHTML = '';
  $('#user-box').innerHTML = '';
  document.body.classList.add('locked');
  lockInfo = await api('/auth/info', { approve: false }).catch(() => ({}));
  if (lockInfo.hub) document.body.classList.add('operator'); // BakeWise's own pages do not carry the POS name (R129)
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
  const msg = (t, bad = false) => {
    const m = $('#lk-msg');
    m.textContent = t;
    m.classList.toggle('bad', bad);
    if (bad) {
      m.classList.remove('shake');
      void m.offsetWidth;
      m.classList.add('shake');
    }
  };
  const dots = () => {
    $('#lk-dots').innerHTML = Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<span class="${i < pin.length ? 'on' : ''}"></span>`).join('');
  };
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
      pin = '';
      dots();
      msg(
        e.data?.code === 'CLOCK_ONLY'
          ? lockInfo.time_clock !== false
            ? `${e.message} — use ⏱ Clock in / out`
            : 'This person has no role yet. Ask the owner to give them one.'
          : e.message,
        true,
      );
    }
  };
  const clockPanel = async action => {
    if (pin.length < 4) return msg('Enter your PIN first, then tap Clock', true);
    try {
      const r = await api('/auth/clock', { method: 'POST', body: { pin, action }, approve: false });
      const panel = $('#lk-clockpanel');
      if (action) {
        pin = '';
        dots();
        panel.innerHTML = '';
        msg(`✓ ${r.message}`);
        setTimeout(() => {
          if ($('#lk-msg')?.textContent.startsWith('✓')) msg('Enter your PIN');
        }, 6000);
        return;
      }
      panel.innerHTML = `<div class="clock-panel"><div><strong>${esc(r.name)}</strong> · ${CLOCK_LABEL[r.clock.state]}${r.clock.since ? ` since ${timeOf(r.clock.since)}` : ''}</div>
        <div class="lock-actions">${CLOCK_ACTIONS[r.clock.state].map(([a, l]) => `<button class="btn big ${a === 'in' || a === 'out' ? 'primary' : ''}" data-clock="${a}">${l}</button>`).join('')}</div></div>`;
    } catch (e) {
      pin = '';
      dots();
      $('#lk-clockpanel').innerHTML = '';
      msg(e.message, true);
    }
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
export let lockKeys = () => {};
// Sign-in screens show the BakeWise POS logo; the bakery's own name sits underneath.
export const brandHead = sub => `<img class="lock-logo" src="/brand/bakewise-mark.svg" alt="" width="132" height="132">
    <div class="lock-brand">Bake<b>Wise</b> <span class="pos-tag">POS</span></div>
    <div class="lock-shop">${[lockInfo.bakery_name, sub].filter(Boolean).map(esc).join(' · ')}</div>`;
document.addEventListener('keydown', e => lockKeys(e));
// R122: a new installation has no staff yet. The owner sets up on the server computer and chooses their own PIN and password.
export function firstRun(el) {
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
  const msg = t => {
    const m = $('#fr-msg');
    m.textContent = t;
    m.classList.add('bad');
    m.scrollIntoView({ block: 'center' });
  };
  $('#fr-form').onsubmit = async e => {
    e.preventDefault();
    if ($('#fr-pass').value !== $('#fr-pass2').value) return msg("The passwords don't match");
    if ($('#fr-pin').value !== $('#fr-pin2').value) return msg("The PINs don't match");
    try {
      await api('/auth/first-owner', {
        method: 'POST',
        approve: false,
        body: {
          bakery_name: $('#fr-bakery').value,
          name: $('#fr-name').value,
          login: $('#fr-login').value,
          password: $('#fr-pass').value,
          pin: $('#fr-pin').value,
          address: $('#fr-address').value,
          phone: $('#fr-phone').value,
          gstin: $('#fr-gstin').value,
          fssai: $('#fr-fssai').value,
          tax_rate: $('#fr-rate').value,
          prices_include_tax: $('#fr-incl').checked,
        },
      });
      await showLock('Set up. Sign in to begin.');
    } catch (err) {
      msg(err.message);
    }
  };
  $('#fr-bakery').focus();
}
// Away from the shop's own network, staff screens only open on devices set up with a one-time code.
export function deviceSetup(el) {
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
    } catch (e) {
      m.textContent = e.message;
      m.classList.add('bad');
    }
  };
  $('#ds-go').onclick = go;
  $('#ds-code').onkeydown = e => {
    if (e.key === 'Enter') go();
  };
  $('#ds-code').focus();
}
export async function lockTill(message) {
  forgetCart();
  await api(DASH ? '/auth/dash/logout' : '/auth/logout', { method: 'POST', approve: false }).catch(() => {});
  showLock(message);
}
// Dashboard sign-in: email or mobile number and password, then the one-time code if it is switched on.
export function dashLogin(el, message = '') {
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
    <p class="small muted">No password yet, or forgotten it? An admin sets it under Staff → Edit.${lockInfo?.hub ? '' : ' Counter staff use the <a href="/">POS</a>.'}</p>
  </div>`;
  const msg = (t, bad = false) => {
    const m = $('#dl-msg');
    m.textContent = t;
    m.classList.toggle('bad', bad);
  };
  $('#dl-form').onsubmit = async e => {
    e.preventDefault();
    try {
      const r = await api('/auth/dash/login', {
        method: 'POST',
        approve: false,
        body: { login: $('#dl-login').value, password: $('#dl-pass').value, code: $('#dl-code').value },
      });
      S.user = r.user;
      await startSession();
      toast(`Hello, ${S.user.name}`);
    } catch (er) {
      if (er.data?.code === 'OTP') {
        $('#dl-codewrap').hidden = false;
        $('#dl-code').value = '';
        $('#dl-code').focus();
      }
      msg(er.message, true);
    }
  };
  $('#dl-login').focus();
}
// Lock automatically after a few idle minutes (Settings → auto-lock).
export let lastActivity = Date.now();
['pointerdown', 'keydown', 'touchstart'].forEach(ev =>
  document.addEventListener(
    ev,
    () => {
      lastActivity = Date.now();
    },
    { passive: true },
  ),
);
setInterval(() => {
  const mins = Number(S.settings.auto_lock_minutes) || 0;
  if (!DASH && S.user && mins > 0 && Date.now() - lastActivity > mins * 60_000) lockTill('Locked after inactivity');
}, 15_000);
export function paintUserBox() {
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
      <button class="btn sm status-light" id="ub-light" data-light="green" title="All well" aria-label="Status: all well">●</button>
    </div></div>`;
  $('#ub-lock').onclick = () => lockTill();
  $('#ub-light').onclick = () => toast(lightState.reasons.map(r => r.text).join(' · ') || 'All well: messages and the cloud are up to date');
  paintLight();
  paintOutletChip();
  $('#ub-pin').onclick = changeMyPin;
  if (featureOn('timeclock')) $('#ub-clock').onclick = myClock;
}
export function paintOutletChip() {
  if (!S.multi) return;
  $('.user-name', $('#user-box')).insertAdjacentHTML(
    'beforeend',
    `<button class="btn sm outlet-chip" id="ub-outlet" title="${S.canSwitchOutlet ? 'Work at another outlet' : 'Your outlet'}">📍 ${esc(outletName(S.outletId))}</button>`,
  );
  $('#ub-outlet').onclick = switchOutlet;
}
// Your dashboard password and one-time codes (an authenticator app on your phone).
export function accountSecurity() {
  const u = S.user;
  const m = modal({
    title: 'Sign-in & security',
    wide: true,
    body: `<h3>Password</h3>
      <p class="small muted">You sign in to the dashboard as <strong>${esc(u.login || '—')}</strong>. Changing the password signs you out everywhere else.</p>
      <div class="form">
        ${u.has_password ? '<label class="field full">Current password<input id="as-cur" type="password" autocomplete="current-password"></label>' : ''}
        <label class="field">New password (8+ characters)<input id="as-new" type="password" autocomplete="new-password"></label>
        <label class="field">Repeat new password<input id="as-new2" type="password" autocomplete="new-password"></label></div>
      <div class="row" style="margin-top:8px"><button class="btn" id="as-pw">Change password</button></div>
      <h3 style="margin-top:20px">One-time codes ${u.totp_on ? '<span class="badge paid">On</span>' : '<span class="badge">Off</span>'}</h3>
      <p class="small muted">With codes on, signing in also needs the 6-digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Authy…). Recommended for owners.</p>
      <div id="as-2fa">${
        u.totp_on && S.settings.cloud_server
          ? '<p class="small muted">Codes stay on for everyone on the BakeWise cloud.</p>'
          : u.totp_on
            ? '<div class="row"><input id="as-offpw" type="password" placeholder="Your password" autocomplete="current-password"><button class="btn danger" id="as-off">Turn off</button></div>'
            : '<button class="btn primary" id="as-on">Turn on</button>'
      }</div>`,
    foot: '<button class="btn" data-close>Close</button>',
  });
  const refresh = async () => {
    S.user = await api('/auth/me');
  };
  m.el.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.id === 'as-pw') {
        if ($('#as-new', m.el).value !== $('#as-new2', m.el).value) return toast("The new passwords don't match", true);
        await api('/auth/account/password', {
          method: 'POST',
          approve: false,
          body: { current: $('#as-cur', m.el)?.value, password: $('#as-new', m.el).value },
        });
        await refresh();
        m.close();
        toast('Password changed');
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
        await refresh();
        m.close();
        toast('One-time codes are on');
        if (S.settings.cloud_server) route();
      } else if (b.id === 'as-off') {
        await api('/auth/account/2fa/disable', { method: 'POST', approve: false, body: { password: $('#as-offpw', m.el).value } });
        await refresh();
        m.close();
        toast('One-time codes are off');
      }
    } catch (er) {
      fail(er);
    }
  });
}
export async function myClock() {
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
      S.user.clock = r.clock;
      paintUserBox();
      m.close();
      toast(r.message);
    } catch (er) {
      fail(er);
    }
  });
}
export function changeMyPin() {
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
      m.close();
      toast('PIN changed');
    } catch (e) {
      fail(e);
    }
  };
}
