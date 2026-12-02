// BakeWise head office (R117): a bakery's owner and head office see their own bakery's figures from the BakeWise cloud.
// The server decides which bakery from the signed-in login; this page never names one.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const dateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmtDate = s => (s ? new Date(`${s}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '');
const money = n => `${Number(n) < 0 ? '−' : ''}₹${Math.abs(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const ago = m => (m == null ? 'Never' : m < 1 ? 'Just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min ago` : `${Math.floor(m / 1440)} days ago`);
let ME = null, day = '', timer = null;

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api/cloud${path}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.code === 'AUTH' && ME) { ME = null; location.hash = '#/login'; }
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}
function toast(msg, bad = false) {
  const t = $('#toast'); t.textContent = msg; t.className = `toast show${bad ? ' bad' : ''}`;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = 'toast'), 2800);
}
function sheet(title, body) {
  const bg = document.createElement('div');
  bg.className = 'sheet-bg';
  bg.innerHTML = `<div class="sheet"><div class="sheet-head"><h2>${esc(title)}</h2><button class="x" data-close aria-label="Close">×</button></div>${body}</div>`;
  bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('[data-close]')) bg.remove(); });
  $('#sheet-root').append(bg);
  return { el: bg, close: () => bg.remove() };
}
const showCode = (r, what) => sheet(`${what}: ${r.user.name}`, `<p>Give this setup code to <strong>${esc(r.user.name)}</strong> in person or on a call. They open this page, choose <strong>First time or new code</strong>,
  and set their own password with it. It works once, for ${r.expires_hours} hours, and is not shown again.</p><p class="code">${esc(r.code)}</p>
  <p class="small muted">Do not send it by message or photo.</p><button class="btn primary block" data-close>Done</button>`);

// ---------- Sign in ----------
function viewLogin(app) {
  app.innerHTML = `<div class="card auth"><h1>Head office sign in</h1><p class="muted small">For a bakery's owner and head office. You see your own bakery only.</p>
    <div class="form"><label class="field full">Email or mobile number<input id="lg-login" autocomplete="username"></label>
    <label class="field full">Password<input id="lg-pass" type="password" autocomplete="current-password"></label></div>
    <div class="err" id="lg-err" style="margin-top:8px"></div><div class="spacer"></div><button class="btn primary big block" id="lg-go">Sign in</button>
    <div class="spacer"></div><a class="btn block" href="#/setup">First time or new code</a>
    <p class="small muted">Forgot your password? Ask your bakery's owner (or BakeWise) for a new setup code.</p></div>`;
  const go = async () => {
    try { ME = await api('/login', { method: 'POST', body: { login: $('#lg-login').value, password: $('#lg-pass').value } }); location.hash = '#/home'; }
    catch (e) { $('#lg-err').textContent = e.message; }
  };
  $('#lg-go').onclick = go;
  $('#lg-pass').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
}
function viewSetup(app) {
  app.innerHTML = `<div class="card auth"><h1>Set your password</h1><p class="muted small">Use the setup code you were given. It works once.</p>
    <div class="form"><label class="field full">Email or mobile number<input id="su-login" autocomplete="username"></label>
    <label class="field full">Setup code<input id="su-code" autocomplete="one-time-code" placeholder="XXXX-XXXX-XXXX"></label>
    <label class="field full">New password (8+ characters)<input id="su-pass" type="password" autocomplete="new-password"></label>
    <label class="field full">Repeat password<input id="su-pass2" type="password" autocomplete="new-password"></label></div>
    <div class="err" id="su-err" style="margin-top:8px"></div><div class="spacer"></div><button class="btn primary big block" id="su-go">Set password & continue</button>
    <div class="spacer"></div><a class="btn block" href="#/login">Back to sign in</a></div>`;
  $('#su-go').onclick = async () => {
    if ($('#su-pass').value !== $('#su-pass2').value) { $('#su-err').textContent = "The passwords don't match"; return; }
    try { ME = await api('/setup', { method: 'POST', body: { login: $('#su-login').value, code: $('#su-code').value, password: $('#su-pass').value } }); location.hash = '#/home'; }
    catch (e) { $('#su-err').textContent = e.message; }
  };
}

// ---------- Signed in ----------
function shell(app, tab, body) {
  $('#cl-brand').textContent = ME.bakery;
  $('#cl-user').innerHTML = `${esc(ME.name)} · <a href="#" id="cl-out">Sign out</a>`;
  $('#cl-out').onclick = async e => { e.preventDefault(); await api('/logout', { method: 'POST' }).catch(() => {}); ME = null; location.hash = '#/login'; };
  const tabs = [['home', 'Figures'], ['plan', 'My plan'], ...(ME.role === 'owner' ? [['logins', 'Logins'], ['invoices', 'Invoices']] : []), ['password', 'My password']];
  app.innerHTML = `<nav class="tabs">${tabs.map(([k, l]) => `<a href="#/${k}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</nav><div class="spacer"></div><div id="pane">${body}</div>`;
  return $('#pane');
}
async function viewHome(app) {
  const o = await api(`/overview${day ? `?date=${day}` : ''}`);
  const site = n => o.sites.find(s => s.site_no === n)?.name || `Site ${n}`;
  const pane = shell(app, 'home', `<div class="card"><div class="row"><label class="field">Business day<input type="date" id="cl-date" value="${esc(o.date)}" max="${dateStr(new Date())}"></label></div>
    <h2>${esc(fmtDate(o.date))}</h2>
    <div class="kpis"><div class="kpi"><div class="v">${money(o.totals.sales)}</div><div class="l">Sales</div></div>
      <div class="kpi"><div class="v">${money(o.totals.taken)}</div><div class="l">Money taken</div></div>
      <div class="kpi"><div class="v">${o.totals.bills}</div><div class="l">Bills</div></div>
      <div class="kpi"><div class="v">${money(o.totals.refunded)}</div><div class="l">Refunded</div></div></div>
    <p class="small muted">Figures are only as new as each site's last report (see "Last updated" below). A site that is offline keeps billing and catches up later.</p></div>
    <div class="spacer"></div>
    <div class="card"><h2>By outlet</h2><div class="table-wrap"><table class="table"><thead><tr><th>Site</th><th>Outlet</th><th class="num">Bills</th><th class="num">Sales</th><th class="num">Money taken</th><th class="num">Refunded</th></tr></thead><tbody>
      ${o.figures.map(r => `<tr><td>${esc(site(r.site_no))}</td><td>${esc(r.outlet || `Outlet ${r.outlet_id}`)}</td><td class="num">${r.bills}</td><td class="num">${money(r.sales)}</td><td class="num">${money(r.taken)}</td><td class="num">${money(r.refunded)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nothing received for this day.</td></tr>'}
    </tbody></table></div></div>
    <div class="spacer"></div>
    <div class="card"><h2>Sites</h2><div class="table-wrap"><table class="table"><thead><tr><th>Site</th><th>Last updated</th><th class="num">Waiting to send</th></tr></thead><tbody>
      ${o.sites.map(s => `<tr><td><strong>${esc(s.name)}</strong></td><td>${s.minutes_ago != null && s.minutes_ago > 15 ? '⚠️ ' : ''}${esc(ago(s.minutes_ago))}</td><td class="num">${s.pending || 0}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">No sites linked yet.</td></tr>'}
    </tbody></table></div></div>`);
  $('#cl-date', pane).onchange = e => { day = e.target.value; route(); };
  clearInterval(timer);
  timer = setInterval(() => { if (location.hash.startsWith('#/home') && !document.hidden) route(); }, 60_000);
}
async function viewLogins(app) {
  const list = await api('/logins');
  const pane = shell(app, 'logins', `<div class="card"><h2>Who can sign in for ${esc(ME.bakery)}</h2><div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Email or mobile</th><th>Role</th><th>Status</th><th>Last sign-in</th><th></th></tr></thead><tbody>
    ${list.map(u => `<tr><td><strong>${esc(u.name)}</strong></td><td>${esc(u.login)}</td><td>${u.role === 'owner' ? 'Owner' : 'Head office'}</td>
      <td>${!u.active ? '<span class="badge bad">Off</span>' : u.has_password ? '<span class="badge ok">Active</span>' : u.setup_waiting ? '<span class="badge warn">Code given</span>' : '<span class="badge warn">Needs a new code</span>'}</td>
      <td>${esc(u.last_login || '')}</td>
      <td class="right">${u.id === ME.id ? '<span class="small muted">You</span>' : `<button class="btn sm" data-reset="${u.id}">New code</button> <button class="btn sm" data-active="${u.id}" data-on="${u.active ? 0 : 1}">${u.active ? 'Switch off' : 'Switch on'}</button>`}</td></tr>`).join('')}
    </tbody></table></div></div><div class="spacer"></div>
    <div class="card"><h2>Add a login</h2><p class="small muted">Owner: sees the figures and manages these logins. Head office: sees the figures only. Each person gets their own login; do not share one.</p>
      <div class="form"><label class="field">Name<input id="ad-name" maxlength="80"></label><label class="field">Email or mobile number<input id="ad-login"></label>
      <label class="field">Role<select id="ad-role"><option value="viewer">Head office</option><option value="owner">Owner</option></select></label></div>
      <button class="btn primary" id="ad-go">Add login</button></div>`);
  $('#ad-go', pane).onclick = async () => {
    try { showCode(await api('/logins', { method: 'POST', body: { name: $('#ad-name').value, login: $('#ad-login').value, role: $('#ad-role').value } }), 'New login'); route(); }
    catch (e) { toast(e.message, true); }
  };
  $$('[data-reset]', pane).forEach(b => b.onclick = async () => {
    if (!confirm('Give a new setup code? Their current password stops working at once.')) return;
    try { showCode(await api(`/logins/${b.dataset.reset}/reset`, { method: 'POST' }), 'New setup code'); route(); } catch (e) { toast(e.message, true); }
  });
  $$('[data-active]', pane).forEach(b => b.onclick = async () => {
    try { await api(`/logins/${b.dataset.active}/active`, { method: 'POST', body: { active: b.dataset.on === '1' } }); route(); } catch (e) { toast(e.message, true); }
  });
}
// R120: BakeWise's invoices to this bakery, for its owner.
async function viewInvoices(app) {
  const list = await api('/invoices');
  const state = i => (i.status === 'cancelled' ? '<span class="badge">Cancelled</span>' : i.status === 'paid' ? `<span class="badge ok">Paid ${esc(i.paid_at)}</span>` : i.overdue ? '<span class="badge bad">Overdue</span>' : '<span class="badge warn">To pay</span>');
  const pane = shell(app, 'invoices', `<div class="card"><h2>BakeWise invoices</h2><p class="small muted">Your BakeWise subscription, set-up and WhatsApp messages above the plan. Print one to get the full tax invoice with BakeWise's payment details.</p>
    <div class="table-wrap"><table class="table"><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th class="num">Total</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.map(i => `<tr><td><strong>${esc(i.invoice_no)}</strong></td><td>${esc(fmtDate(i.invoice_date))}</td><td>${esc(fmtDate(i.due_date))}</td><td class="num">${money(i.total)}</td><td>${state(i)}</td>
      <td class="right"><button class="btn sm" data-print="${i.id}">Print</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No invoices yet.</td></tr>'}
    </tbody></table></div></div>`);
  $$('[data-print]', pane).forEach(b => b.onclick = async () => {
    try {
      const inv = await api(`/invoices/${b.dataset.print}`);
      const w = window.open(URL.createObjectURL(new Blob([inv.html], { type: 'text/html' })));
      if (!w) return toast('Allow pop-ups to print the invoice', true);
      w.addEventListener('load', () => w.print());
    } catch (e) { toast(e.message, true); }
  });
}
// R126: what the bakery's BakeWise plan has. Read only; BakeWise changes it.
async function viewPlan(app) {
  const p = await api('/plan');
  shell(app, 'plan', `<div class="card"><h2>${esc(p.package)}</h2><p>Bakery ID <strong>${esc(p.code)}</strong> · ${p.outlet_limit ? `${p.outlet_limit} outlet${p.outlet_limit === 1 ? '' : 's'}` : 'no outlet limit set'}</p>
    <div class="table-wrap"><table class="table"><thead><tr><th>Module</th><th>In your plan</th></tr></thead><tbody>
    <tr><td><strong>POS & dashboard</strong><br><span class="small muted">Billing, cashier, day close, menu, staff and reports</span></td><td><span class="badge ok">Yes</span></td></tr>
    ${p.modules.map(m => `<tr><td><strong>${esc(m.label)}</strong><br><span class="small muted">${esc(m.about)}</span></td><td>${m.has ? '<span class="badge ok">Yes</span>' : '<span class="badge">No</span>'}</td></tr>`).join('')}
    </tbody></table></div><p class="small muted">To change your plan, ask BakeWise.</p></div>`);
}
function viewPassword(app) {
  const pane = shell(app, 'password', `<div class="card auth" style="margin:0"><h2>Change my password</h2>
    <div class="form"><label class="field full">Current password<input id="pw-cur" type="password" autocomplete="current-password"></label>
    <label class="field full">New password (8+ characters)<input id="pw-new" type="password" autocomplete="new-password"></label>
    <label class="field full">Repeat new password<input id="pw-new2" type="password" autocomplete="new-password"></label></div>
    <div class="err" id="pw-err" style="margin-top:8px"></div><div class="spacer"></div><button class="btn primary block" id="pw-go">Change password</button></div>`);
  $('#pw-go', pane).onclick = async () => {
    if ($('#pw-new').value !== $('#pw-new2').value) { $('#pw-err').textContent = "The passwords don't match"; return; }
    try { await api('/password', { method: 'POST', body: { current: $('#pw-cur').value, password: $('#pw-new').value } }); toast('Password changed'); location.hash = '#/home'; }
    catch (e) { $('#pw-err').textContent = e.message; }
  };
}

async function route() {
  const app = $('#app'), view = (location.hash.replace(/^#\//, '') || 'home').split('?')[0];
  if (view === 'login' || view === 'setup') {
    ME = null; clearInterval(timer); $('#cl-user').textContent = ''; $('#cl-brand').textContent = 'BakeWise head office';
    return view === 'login' ? viewLogin(app) : viewSetup(app);
  }
  if (!ME) { try { ME = await api('/me'); } catch { location.hash = '#/login'; return; } }
  try {
    if (view === 'logins' && ME.role === 'owner') return await viewLogins(app);
    if (view === 'invoices' && ME.role === 'owner') return await viewInvoices(app);
    if (view === 'plan') return await viewPlan(app);
    if (view === 'password') return viewPassword(app);
    return await viewHome(app);
  } catch (e) { app.innerHTML = `<div class="card"><p class="err">${esc(e.message)}</p></div>`; }
}
window.addEventListener('hashchange', route);
route();
