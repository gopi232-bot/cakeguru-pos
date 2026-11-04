// Wholesale portal — for a bakery's business customers. All rules are enforced by the server.
import { initTables } from '/tables.js';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const pad = n => String(n).padStart(2, '0');
const dateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return dateStr(d); };
const fmtDate = s => (s ? new Date(`${s}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : '');
const money = n => `${Number(n) < 0 ? '−' : ''}₹${Math.abs(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const STATE = { open: '<span class="badge warn">Open</span>', overdue: '<span class="badge bad">Overdue</span>', paid: '<span class="badge ok">Paid</span>' };
let ME = null;

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api/portal${path}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.code === 'AUTH' && ME) { ME = null; location.hash = '#/login'; }
  if (!res.ok) { const e = new Error(data.error || 'Something went wrong'); e.data = data; throw e; }
  return data;
}
function toast(msg, bad = false) {
  const t = $('#toast'); t.textContent = msg; t.className = `toast show${bad ? ' bad' : ''}`;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = 'toast'), 2800);
}
function sheet(title, body, foot = '') {
  const bg = document.createElement('div');
  bg.className = 'sheet-bg';
  bg.innerHTML = `<div class="sheet"><div class="sheet-head"><h2>${esc(title)}</h2><button class="x" data-close aria-label="Close">×</button></div>${body}${foot ? `<div class="spacer"></div>${foot}` : ''}</div>`;
  bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('[data-close]')) bg.remove(); });
  $('#sheet-root').append(bg);
  return { el: bg, close: () => bg.remove() };
}
const rulesBox = e => (e.data?.violations?.length ? `<div class="warn-box"><strong>That can't go through:</strong><ul>${e.data.violations.map(v => `<li>${esc(v)}</li>`).join('')}</ul></div>` : `<div class="err">${esc(e.message)}</div>`);

// ---------- Sign in / invite ----------
function viewLogin(app) {
  app.innerHTML = `<div class="card auth"><h1>Sign in</h1><p class="muted small">Wholesale customers only. Ask the bakery for an invite if you don't have a login.</p>
    <div class="form"><label class="field full">Email<input id="lg-email" type="email" autocomplete="username"></label>
    <label class="field full">Password<input id="lg-pass" type="password" autocomplete="current-password"></label></div>
    <div class="err" id="lg-err" style="margin-top:8px"></div><div class="spacer"></div><button class="btn primary big block" id="lg-go">Sign in</button>
    <p class="small muted">Forgot your password? Ask the bakery to send you a new invite link.</p></div>`;
  const go = async () => {
    try { ME = await api('/login', { method: 'POST', body: { email: $('#lg-email').value, password: $('#lg-pass').value } }); location.hash = '#/home'; }
    catch (e) { $('#lg-err').textContent = e.message; }
  };
  $('#lg-go').onclick = go;
  $('#lg-pass').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
}
async function viewInvite(app, token) {
  let inv;
  try { inv = await api('/invite-info', { method: 'POST', body: { token } }); } catch (e) { app.innerHTML = `<div class="card auth"><h1>Invite link</h1><p>${esc(e.message)}</p><a class="btn" href="#/login">Sign in</a></div>`; return; }
  app.innerHTML = `<div class="card auth"><h1>Welcome, ${esc(inv.name.split(' ')[0])}</h1>
    <p class="muted">Set a password to order for <strong>${esc(inv.account)}</strong>. You'll sign in with <strong>${esc(inv.email)}</strong>.</p>
    <div class="form"><label class="field full">New password (8+ characters)<input id="iv-pass" type="password" autocomplete="new-password"></label>
    <label class="field full">Repeat password<input id="iv-pass2" type="password" autocomplete="new-password"></label></div>
    <div class="err" id="iv-err" style="margin-top:8px"></div><div class="spacer"></div><button class="btn primary big block" id="iv-go">Set password & continue</button></div>`;
  $('#iv-go').onclick = async () => {
    if ($('#iv-pass').value !== $('#iv-pass2').value) { $('#iv-err').textContent = "The passwords don't match"; return; }
    try { ME = await api('/accept', { method: 'POST', body: { token, password: $('#iv-pass').value } }); history.replaceState(null, '', '/portal#/home'); route(); }
    catch (e) { $('#iv-err').textContent = e.message; }
  };
}

// ---------- Signed-in shell ----------
function shell(app, tab, inner) {
  const tabs = [['home', 'Home'], ME.user.can_order && ['order', 'New order'], ['orders', 'Orders'], ME.user.can_pay && ['invoices', 'Invoices'], ME.user.can_pay && ['statement', 'Statement']].filter(Boolean);
  app.innerHTML = `<div class="spacer"></div><div class="row"><h1 class="grow">${esc(ME.account.name)}</h1></div><div class="spacer"></div>
    <nav class="tabs">${tabs.map(([k, l]) => `<a href="#/${k}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</nav><div class="spacer"></div>
    ${ME.account.suspended ? '<div class="card warn-box">Your account is on hold — please contact the bakery before ordering.</div><div class="spacer"></div>' : ''}
    <div id="pane">${inner}</div><div class="spacer"></div>`;
  return $('#pane');
}

async function viewHome(app) {
  const [orders, invoices] = await Promise.all([api('/orders'), ME.user.can_pay ? api('/invoices') : Promise.resolve([])]);
  const upcoming = orders.filter(o => ['open', 'ready'].includes(o.status)).sort((a, b) => a.pickup_date.localeCompare(b.pickup_date));
  const unpaid = invoices.filter(i => i.state !== 'paid');
  const overdue = unpaid.filter(i => i.state === 'overdue');
  shell(app, 'home', `<div class="kpis">
      <div class="card kpi"><div class="v">${upcoming[0] ? esc(fmtDate(upcoming[0].pickup_date)) : '—'}</div><div class="l">Next delivery</div></div>
      ${ME.user.can_pay ? `<div class="card kpi"><div class="v">${money(unpaid.reduce((s, i) => s + i.balance, 0))}</div><div class="l">Invoices to pay (${unpaid.length})</div></div>
      <div class="card kpi"><div class="v" style="${overdue.length ? 'color:var(--bad)' : ''}">${money(overdue.reduce((s, i) => s + i.balance, 0))}</div><div class="l">Overdue</div></div>
      <div class="card kpi"><div class="v">${money(ME.account.credit)}</div><div class="l">Credit on account</div></div>` : ''}
    </div><div class="spacer"></div>
    <div class="card"><h2>Coming up</h2>${upcoming.length ? upcoming.slice(0, 6).map(o => `<div class="row" style="padding:8px 0;border-bottom:1px dashed var(--line)">
      <strong style="min-width:120px">${esc(fmtDate(o.pickup_date))}</strong><span class="grow small">${esc(o.items.map(i => `${i.qty}× ${i.name}`).join(', '))}</span>
      <span>${money(o.total)}</span>${o.editable ? '<span class="badge ok">Can change</span>' : '<span class="badge">Locked</span>'}</div>`).join('') : '<div class="empty">Nothing scheduled.</div>'}
      <p class="small muted">Orders lock at ${esc(ME.shop.lock_time || '—')} the day before delivery. After that, please call ${esc(ME.shop.phone || 'the bakery')}.</p></div>`);
}

// Quantity grid shared by new orders and edits. Minimums and steps are shown and checked as you type.
function qtyGrid(catalog, current = new Map()) {
  return `<input class="qg-search" placeholder="Search products…" style="margin-bottom:8px">
    <div class="qgrid">${catalog.map(p => `<div class="qrow ${current.get(p.id) ? 'sel' : ''}" data-pid="${p.id}" data-name="${esc(p.name.toLowerCase())}">
      <span class="grow"><strong>${esc(p.name)}</strong><div class="small muted">${money(p.price)}${p.min > 1 || p.inc > 1 ? ` · min ${p.min}, steps of ${p.inc}` : ''}</div></span>
      <input type="number" min="0" step="${p.inc}" value="${current.get(p.id) || ''}" placeholder="0" data-min="${p.min}" data-inc="${p.inc}" data-price="${p.price}" aria-label="Quantity of ${esc(p.name)}"></div>`).join('')}</div>`;
}
function bindGrid(root, onChange) {
  $('.qg-search', root).oninput = e => { const q = e.target.value.toLowerCase(); $$('.qrow', root).forEach(r => (r.style.display = !q || r.dataset.name.includes(q) ? '' : 'none')); };
  root.addEventListener('input', e => {
    const i = e.target.closest('.qrow input'); if (!i) return;
    const n = Number(i.value) || 0, min = Number(i.dataset.min), inc = Number(i.dataset.inc);
    i.closest('.qrow').classList.toggle('sel', n > 0);
    i.classList.toggle('bad', n > 0 && (n < min || (n - min) % inc !== 0));
    onChange?.();
  });
}
const gridItems = root => $$('.qrow input', root).filter(i => Number(i.value) > 0).map(i => ({ product_id: Number(i.closest('.qrow').dataset.pid), qty: Number(i.value), price: Number(i.dataset.price) }));

async function viewNewOrder(app) {
  const catalog = await api('/catalog');
  const tomorrow = addDays(dateStr(new Date()), 1);
  const pane = shell(app, 'order', `<div class="card"><div class="form">
      <label class="field">Deliver to<select id="no-addr">${ME.account.addresses.map(a => `<option value="${a.id}">${esc(a.label)} · ${esc(a.address)}</option>`).join('') || '<option value="">Collect from the bakery</option>'}</select></label>
      <label class="field">Delivery date<input id="no-date" type="date" min="${tomorrow}" value="${addDays(tomorrow, 1)}"></label>
      <label class="field full">Notes<input id="no-notes" maxlength="300" placeholder="Delivery instructions…"></label></div></div><div class="spacer"></div>
    <div class="card">${catalog.length ? qtyGrid(catalog) : '<div class="empty">No products on your menu yet — please contact the bakery.</div>'}</div><div class="spacer"></div>
    <div class="card"><div class="row"><span class="grow" id="no-total"></span><button class="btn primary big" id="no-go">Place order</button></div><div id="no-err" style="margin-top:8px"></div></div>`);
  const total = () => {
    const items = gridItems(pane);
    $('#no-total').innerHTML = `<strong>${money(items.reduce((s, i) => s + i.qty * i.price, 0))}</strong> <span class="small muted">${ME.shop.tax_inclusive ? 'incl. tax' : '+ tax'} · ${items.length} product${items.length === 1 ? '' : 's'}</span>`;
  };
  if (catalog.length) bindGrid(pane, total);
  total();
  $('#no-go').onclick = async () => {
    $('#no-err').innerHTML = '';
    try {
      const o = await api('/orders', { method: 'POST', body: { address_id: Number($('#no-addr').value) || null, pickup_date: $('#no-date').value, notes: $('#no-notes').value,
        items: gridItems(pane).map(({ product_id, qty }) => ({ product_id, qty })) } });
      toast(`Order #${o.id} placed for ${fmtDate(o.pickup_date)} · ${money(o.total)}`);
      location.hash = '#/orders';
    } catch (e) { $('#no-err').innerHTML = rulesBox(e); }
  };
}

async function viewOrders(app) {
  const orders = await api('/orders');
  const up = orders.filter(o => ['open', 'ready'].includes(o.status)).sort((a, b) => a.pickup_date.localeCompare(b.pickup_date));
  const past = orders.filter(o => o.status === 'fulfilled');
  const row = o => `<tr><td>#${o.id}</td><td>${esc(fmtDate(o.pickup_date))}${o.standing ? ' <span class="badge">Regular</span>' : ''}</td>
    <td class="small">${esc(o.items.map(i => `${i.qty}× ${i.name}`).join(', '))}</td><td class="num">${money(o.total)}</td>
    <td>${o.editable ? `<button class="btn sm" data-edit="${o.id}">Change</button><div class="small muted">until ${esc(o.locks_at || '')}</div>` : ['open', 'ready'].includes(o.status) ? '<span class="badge">Locked</span>' : '<span class="badge ok">Delivered</span>'}</td></tr>`;
  const pane = shell(app, 'orders', `<div class="card table-wrap"><h2>Upcoming</h2>${up.length ? `<table><thead><tr><th>#</th><th>Delivery</th><th>Items</th><th class="num">Total</th><th></th></tr></thead><tbody>${up.map(row).join('')}</tbody></table>` : '<div class="empty">Nothing upcoming.</div>'}</div>
    <div class="spacer"></div><div class="card table-wrap"><h2>Delivered (last 30 days)</h2>${past.length ? `<table><tbody>${past.map(row).join('')}</tbody></table>` : '<div class="empty">None yet.</div>'}</div>`);
  pane.onclick = async e => {
    const b = e.target.closest('[data-edit]'); if (!b || !ME.user.can_order) return;
    const o = orders.find(x => x.id === Number(b.dataset.edit));
    const catalog = await api('/catalog');
    const s = sheet(`Change order #${o.id} · ${fmtDate(o.pickup_date)}`, `<div id="ed">${qtyGrid(catalog, new Map(o.items.map(i => [i.product_id, i.qty])))}</div><div id="ed-err" style="margin-top:8px"></div>`,
      '<button class="btn primary big block" id="ed-go">Save changes</button>');
    bindGrid($('#ed', s.el));
    $('#ed-go', s.el).onclick = async () => {
      try {
        const r = await api(`/orders/${o.id}/items`, { method: 'PUT', body: { items: gridItems($('#ed', s.el)).map(({ product_id, qty }) => ({ product_id, qty })) } });
        s.close(); toast(`Order #${o.id} updated · ${money(r.total)}`); viewOrders(app);
      } catch (er) { $('#ed-err', s.el).innerHTML = rulesBox(er); }
    };
  };
}

async function viewInvoices(app) {
  const list = await api('/invoices');
  const pane = shell(app, 'invoices', `<div class="card table-wrap">${list.length ? `<table><thead><tr><th>Invoice</th><th>Delivered</th><th>Due</th><th class="num">Total</th><th class="num">To pay</th><th></th><th></th></tr></thead><tbody>
    ${list.map(i => `<tr><td>#${i.id}</td><td>${esc(fmtDate(i.delivered_on || i.pickup_date))}</td><td>${esc(fmtDate(i.due_date))}</td><td class="num">${money(i.total)}</td>
      <td class="num">${i.balance > 0.009 ? money(i.balance) : '—'}</td><td>${STATE[i.state]}</td>
      <td class="right" style="white-space:nowrap"><button class="btn sm" data-view="${i.id}">View</button>${i.balance > 0.009 ? ` <button class="btn sm primary" data-pay="${i.id}">Pay</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No invoices yet.</div>'}</div>`);
  pane.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.pay) { const r = await api(`/invoices/${b.dataset.pay}/pay`, { method: 'POST' }); window.open(r.url, '_blank', 'noopener'); toast('Payment page opened. The bakery marks it paid when it arrives.'); }
      if (b.dataset.view) showInvoice(await api(`/invoices/${b.dataset.view}`));
    } catch (er) { toast(er.message, true); }
  };
}
function showInvoice(o) {
  const html = `<div class="doc"><h2>Invoice #${o.id}</h2><div class="small">Delivered ${esc(fmtDate(o.delivered_on))} · Due ${esc(fmtDate(o.due_date))}<br>${esc(ME.account.name)}${o.delivery_address ? ` · ${esc(o.delivery_address)}` : ''}</div>
    <table style="margin-top:10px"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead><tbody>
    ${o.items.map(i => `<tr><td>${esc(i.name)}</td><td class="num">${i.qty}</td><td class="num">${money(i.unit_price)}</td><td class="num">${money(i.line_total)}</td></tr>`).join('')}
    <tr><td colspan="3">${o.tax_inclusive ? 'Incl. tax' : 'Tax'}</td><td class="num">${money(o.tax)}</td></tr>${o.delivery_charge ? `<tr><td colspan="3">Delivery</td><td class="num">${money(o.delivery_charge)}</td></tr>` : ''}
    <tr><td colspan="3"><strong>Total</strong></td><td class="num"><strong>${money(o.total)}</strong></td></tr>
    ${o.payments.map(p => `<tr><td colspan="3">${esc(p.method)} ${esc(fmtDate(p.date))}${p.note ? ` · ${esc(p.note)}` : ''}</td><td class="num">−${money(p.amount)}</td></tr>`).join('')}
    <tr><td colspan="3"><strong>Balance</strong></td><td class="num"><strong>${money(o.total - o.paid)}</strong></td></tr></tbody></table></div>`;
  const s = sheet(`Invoice #${o.id}`, html, '<button class="btn block" id="iv-print">🖨 Print / save as PDF</button>');
  $('#iv-print', s.el).onclick = () => { $('#print').innerHTML = html; window.print(); };
}

let stRange = null;
async function viewStatement(app) {
  const t = dateStr(new Date());
  stRange ||= { from: `${t.slice(0, 8)}01`, to: t };
  const st = await api(`/statement?from=${stRange.from}&to=${stRange.to}`);
  const body = `<div class="doc"><h2>Statement · ${esc(st.customer.name)}</h2><div class="small">${esc(fmtDate(st.from))} – ${esc(fmtDate(st.to))} · terms ${st.terms_days} days</div>
    <table style="margin-top:10px"><thead><tr><th>Date</th><th>Details</th><th class="num">Amount</th><th class="num">Balance</th></tr></thead><tbody>
    <tr><td>${esc(fmtDate(st.from))}</td><td><em>Opening balance</em></td><td></td><td class="num">${money(st.opening)}</td></tr>
    ${st.lines.map(l => `<tr><td>${esc(fmtDate(l.date))}</td><td>${esc(l.description)}</td><td class="num">${money(l.amount)}</td><td class="num">${money(l.balance)}</td></tr>`).join('')}
    <tr><td>${esc(fmtDate(st.to))}</td><td><strong>Closing balance</strong></td><td></td><td class="num"><strong>${st.closing < 0 ? `${money(-st.closing)} in credit` : money(st.closing)}</strong></td></tr></tbody></table></div>`;
  const pane = shell(app, 'statement', `<div class="card"><div class="row"><label class="field">From<input type="date" id="st-from" value="${stRange.from}"></label>
    <label class="field">To<input type="date" id="st-to" value="${stRange.to}"></label><span class="grow"></span><button class="btn" id="st-print">🖨 Print / PDF</button></div></div><div class="spacer"></div>${body}`);
  $('#st-from', pane).onchange = e => { stRange.from = e.target.value; viewStatement(app); };
  $('#st-to', pane).onchange = e => { stRange.to = e.target.value; viewStatement(app); };
  $('#st-print', pane).onclick = () => { $('#print').innerHTML = body; window.print(); };
}

// ---------- Router ----------
async function route() {
  const app = $('#app');
  const h = location.hash.replace(/^#\/?/, '');
  if (h.startsWith('invite/')) return viewInvite(app, h.slice(7));
  if (!ME) { try { ME = await api('/me'); } catch { ME = null; } }
  if (!ME) { $('#pt-user').innerHTML = ''; return viewLogin(app); }
  $('#pt-brand').textContent = `${ME.shop.name} · wholesale`;
  $('#pt-user').innerHTML = `${esc(ME.user.name)} · <a href="#" id="pt-out">Sign out</a>`;
  $('#pt-out').onclick = async e => { e.preventDefault(); await api('/logout', { method: 'POST' }).catch(() => {}); ME = null; location.hash = '#/login'; route(); };
  try {
    if (h === 'order' && ME.user.can_order) return await viewNewOrder(app);
    if (h === 'orders') return await viewOrders(app);
    if (h === 'invoices' && ME.user.can_pay) return await viewInvoices(app);
    if (h === 'statement' && ME.user.can_pay) return await viewStatement(app);
    return await viewHome(app);
  } catch (e) { app.innerHTML = `<div class="spacer"></div><div class="card empty">${esc(e.message)}</div>`; }
}
initTables();   // R76
window.addEventListener('hashchange', route);
route();
