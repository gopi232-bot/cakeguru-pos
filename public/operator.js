// R129: BakeWise's own screens on the BakeWise cloud. Everything to open is in the menu on the left, as a tree;
// the right side is one table with a search and, at most, one or two buttons. Loaded by app.js on the cloud only.
// Addresses: #/bw/<section>/<page>/<filter>, and #/bw/bakery/<id>/<page> for one bakery.
const STATUS = { working: 'Working', attention: 'Attention', setup: 'Setting up', off: 'Closed' };
const SHOP = { ok: 'Reporting', quiet: 'Not reporting', unlinked: 'Not linked yet' };
const INVOICE = { waiting: 'Waiting', overdue: 'Overdue', paid: 'Paid', cancelled: 'Cancelled' };
const SUB = { running: 'Running', ending: 'Ending soon', ended: 'Ended', later: 'Starts later', none: 'No subscription' };
const LOGIN = { active: 'Can sign in', waiting: 'Not signed in yet', off: 'Switched off' };
const KIND = { money: 'Overdue invoices', subscription: 'Subscriptions', shop: 'Shops not reporting', plan: 'Over the plan', setup: 'Set-up not finished' };
const GOOD = ['working', 'ok', 'paid', 'running', 'active'], BAD = ['attention', 'quiet', 'overdue', 'ended'];
const BAKERY_PAGES = [['summary', 'Summary'], ['plan', 'Plan and modules'], ['shops', 'Shops'], ['sales', 'Daily sales'], ['whatsapp', 'WhatsApp messages'], ['logins', 'Owner and head office'],
  ['invoices', 'Invoices'], ['billing', 'Billing details'], ['export', 'Export']];
const SETTINGS = {
  company: ['BakeWise details', [['seller_name', 'Legal name'], ['seller_address', 'Address'], ['seller_gstin', 'GSTIN'], ['seller_pan', 'PAN'], ['seller_email', 'Email'], ['seller_phone', 'Phone']]],
  bank: ['Bank and UPI', [['bank_name', 'Bank'], ['bank_account', 'Account number'], ['bank_ifsc', 'IFSC'], ['upi_id', 'UPI ID']]],
  prices: ['Prices and tax', [['subscription_price', 'Subscription, per outlet a year (₹)'], ['setup_price', 'Set-up fee (₹)'], ['free_setups', 'Free set-ups for the first bakeries'],
    ['wa_rate', 'WhatsApp message above the plan (₹)'], ['gst_rate', 'GST %'], ['sac', 'SAC code'], ['due_days', 'Days to pay']]],
};
const RECENT_MAX = 5, RECENT_KEY = 'bw_recent';

export function createOperator({ S, $, $$, esc, api, APP, can, money, modal, toast, fail, confirmBox, downloadApi, todayStr }) {
  const admin = () => can('admin');
  // An answer that arrives after the screen has moved on is dropped.
  const stale = mine => mine !== turn || !here().startsWith('bw');
  const ago = m => { if (m == null) return 'Never'; if (m < 1) return 'Just now'; if (m < 60) return `${m} min ago`; if (m < 1440) return `${Math.floor(m / 60)} h ago`; const d = Math.floor(m / 1440); return `${d} day${d === 1 ? '' : 's'} ago`; };
  const day = s => (s ? new Date(`${String(s).slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  const monthName = m => new Date(`${m}-15T12:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const tag = (key, names) => `<span class="badge ${GOOD.includes(key) ? 'paid' : BAD.includes(key) ? 'due' : 'open'}">${esc(names[key] || key)}</span>`;
  let base = { counts: {}, modules: {}, packages: {}, backup: {} };
  let path = [], opened = new Set(), shut = new Set(), menuEl = null, turn = 0;

  // ---------- The menu ----------
  const readRecent = () => { try { return JSON.parse(sessionStorage.getItem(RECENT_KEY)) || []; } catch { return []; } };
  let recent = readRecent().filter(x => Number.isInteger(x?.id)).slice(0, RECENT_MAX);
  const keepRecent = () => { try { sessionStorage.setItem(RECENT_KEY, JSON.stringify(recent)); } catch { /* not kept */ } };
  const remember = b => {
    const i = recent.findIndex(x => x.id === b.id);
    if (i >= 0 && recent[i].name === b.name) return;
    if (i >= 0) recent[i] = { id: b.id, name: b.name }; else recent = [{ id: b.id, name: b.name }, ...recent].slice(0, RECENT_MAX);
    keepRecent(); drawMenu();
  };
  const leaf = (label, to, n) => ({ label, to, n });
  const branch = (id, label, kids, extra = {}) => ({ id, label, kids, ...extra });
  const each = (names, to, counts) => Object.entries(names).map(([k, l]) => leaf(l, `${to}/${k}`, counts?.[k] || 0));
  function tree() {
    const c = base.counts, a = admin();
    return [
      ...(a ? [branch('performance', 'Performance', [leaf('Key numbers', 'performance/numbers'), leaf('Month by month', 'performance/months'),
        branch('attention', 'Needs attention', [leaf('Everything', 'performance/attention/all', c.attention?.all || 0), ...each(KIND, 'performance/attention', c.attention)])], { icon: '📈' })] : []),
      branch('bakeries', 'Bakeries', [leaf('All bakeries', 'bakeries/all', c.bakeries?.all || 0), ...(a ? [leaf('Add a bakery', 'bakeries/add')] : []),
        branch('bstatus', 'By status', each(STATUS, 'bakeries/status', c.bakeries)),
        branch('bpackage', 'By package', [...Object.entries(base.packages).map(([k, p]) => leaf(p.label, `bakeries/package/${k}`, c.packages?.[k] || 0)), ...(c.packages?.custom ? [leaf('Own choice of modules', 'bakeries/package/custom', c.packages.custom)] : [])]),
        ...(recent.length ? [branch('opened', 'Opened bakeries', recent.map(b => branch(`bakery-${b.id}`, b.name,
          BAKERY_PAGES.filter(([k]) => a || !['export', 'billing', 'invoices'].includes(k)).map(([k, l]) => leaf(l, `bakery/${b.id}/${k}`)), { close: b.id })))] : [])], { icon: '🥐' }),
      branch('shops', 'Shops', [leaf('All shops', 'shops/all', c.shops?.all || 0), ...each(SHOP, 'shops', c.shops), leaf('Installations', 'installations')], { icon: '🏬' }),
      ...(a ? [branch('billing', 'Billing', [branch('invoices', 'Invoices', [leaf('All invoices', 'invoices/all', c.invoices?.all || 0), ...each(INVOICE, 'invoices', c.invoices)]),
        branch('subs', 'Subscriptions', [leaf('All subscriptions', 'subscriptions/all', c.subscriptions?.all || 0), ...each(SUB, 'subscriptions', c.subscriptions)])], { icon: '🧾' })] : []),
      branch('logins', 'Bakery logins', [leaf('All logins', 'logins/all', c.logins?.all || 0), ...each(LOGIN, 'logins', c.logins)], { icon: '🔑' }),
      ...(a ? [branch('settings', 'Settings', [...Object.entries(SETTINGS).map(([k, [l]]) => leaf(l, `settings/${k}`)), branch('data', 'Data safety', [leaf('Backups', 'settings/backups'), leaf('Restore a bakery', 'settings/restore')])], { icon: '⚙️' })] : []),
      ...(can('manage') ? [{ label: 'BakeWise staff', href: '#/staff', icon: '🧑‍💼' }] : []),
    ];
  }
  const here = () => location.hash.replace(/^#\//, '').split('?')[0];
  const isHere = n => (n.href ? `#/${here()}` === n.href : here() === `bw/${n.to}`);
  const holds = n => (n.kids ? n.kids.some(holds) : isHere(n));
  const isOpen = n => !shut.has(n.id) && (opened.has(n.id) || holds(n));
  function drawMenu() {
    if (!menuEl) return;
    const at = menuEl.scrollTop, focus = document.activeElement?.closest?.('#nav [data-node]')?.dataset.node;
    const draw = (n, depth) => {
      const icon = n.icon ? `${n.icon} ` : '';
      if (!n.kids) return `<li><a href="${n.href || `#/bw/${n.to}`}" ${isHere(n) ? 'class="active" aria-current="page"' : ''}>${icon}<span>${esc(n.label)}</span>${n.n === undefined ? '' : `<em>${n.n}</em>`}</a></li>`;
      const open = isOpen(n);
      return `<li class="${open ? 'open' : ''} ${holds(n) ? 'holds' : ''}"><div class="tree-row"><button type="button" data-node="${n.id}" aria-expanded="${open}">${icon}<span>${esc(n.label)}</span></button>
        ${n.close ? `<button type="button" class="tree-x" data-close-bakery="${n.close}" aria-label="Close ${esc(n.label)}">×</button>` : ''}</div>${open ? `<ul>${n.kids.map(k => draw(k, depth + 1)).join('')}</ul>` : ''}</li>`;
    };
    const nodes = tree();
    menuEl.innerHTML = `<button type="button" class="tree-toggle" aria-expanded="${document.body.classList.contains('tree-shown')}">☰ Menu</button><ul class="tree">${nodes.map(n => draw(n, 0)).join('')}</ul>`;
    menuEl.scrollTop = at;
    if (focus) menuEl.querySelector(`[data-node="${focus}"]`)?.focus();
    menuEl.onclick = e => {
      if (e.target.closest('.tree-toggle')) { document.body.classList.toggle('tree-shown'); return drawMenu(); }
      const x = e.target.closest('[data-close-bakery]');
      if (x) {
        const id = Number(x.dataset.closeBakery);
        recent = recent.filter(b => b.id !== id); keepRecent();
        if (here().startsWith(`bw/bakery/${id}/`)) location.hash = '#/bw/bakeries/all'; else drawMenu();
        return;
      }
      const b = e.target.closest('[data-node]');
      if (b) {
        const find = list => { for (const n of list) { if (n.id === b.dataset.node) return [n, list]; const f = n.kids && find(n.kids); if (f) return f; } return null; };
        const [n, beside] = find(nodes), open = !isOpen(n);
        // One open at a time among the same parent's children, so a long menu stays short.
        for (const k of beside) if (k.kids && k !== n) { opened.delete(k.id); if (open) shut.add(k.id); }
        if (open) { opened.add(n.id); shut.delete(n.id); } else { opened.delete(n.id); shut.add(n.id); }
        return drawMenu();
      }
      if (e.target.closest('a')) document.body.classList.remove('tree-shown');
    };
  }
  async function recount() { base = await api('/hub/counts'); drawMenu(); }
  function paintMenu(el) { menuEl = el; document.body.classList.add('operator'); drawMenu(); recount().catch(() => {}); }
  // Moving to another page opens its own branch and closes the others.
  function syncMenu() { opened.clear(); shut.clear(); drawMenu(); }

  // ---------- The right side ----------
  const top = (title, { crumb = '', search = false, extra = '' } = {}) => `<div class="toolbar"><div class="grow">${crumb ? `<div class="small muted">${esc(crumb)}</div>` : ''}<h1>${esc(title)}</h1></div>
    ${search ? '<input type="search" id="bw-q" placeholder="Search" aria-label="Search" autocomplete="off">' : ''}${extra}</div>`;
  const table = (heads, rows, empty = 'Nothing here.', attrs = '') => `<div class="card"><div class="table-wrap"><table class="table" ${attrs}><thead><tr>${heads.map(h => (h.startsWith('#') ? `<th class="num">${h.slice(1)}</th>` : `<th>${h}</th>`)).join('')}</tr></thead>
    <tbody>${rows.join('') || `<tr><td colspan="${heads.length}" class="muted">${empty}</td></tr>`}</tbody></table></div></div>`;
  const openLink = (id, name, page = 'summary') => `<a href="#/bw/bakery/${id}/${page}"><strong>${esc(name)}</strong></a>`;
  const num = v => `<td class="num">${v}</td>`;

  // A searched list from the server. Only the table is drawn again while typing, so the search box keeps its place.
  async function listPage(main, { title, crumb, name, filter = {}, heads, row, extra = '', empty, wire }) {
    const mine = turn;
    main.innerHTML = `${top(title, { crumb, search: true, extra })}<div id="bw-list"><div class="empty">Loading…</div></div>`;
    let ask = 0;
    const load = async () => {
      const no = ++ask, d = await api(`/hub/list/${name}?${new URLSearchParams({ ...filter, q: $('#bw-q', main)?.value || '' })}`);
      if (stale(mine) || no !== ask) return;
      $('#bw-list', main).innerHTML = `${d.total > d.rows.length ? `<p class="small warn-text">Showing the first ${d.rows.length} of ${d.total}. Search to find the rest.</p>` : ''}${table(heads, d.rows.map(row), empty)}`;
    };
    let wait;
    $('#bw-q', main).oninput = () => { clearTimeout(wait); wait = setTimeout(() => load().catch(fail), 250); };
    wire?.(main, load);
    await load();
  }
  const bakeryRow = b => `<tr><td>${esc(b.code)}</td><td>${openLink(b.id, b.name)}</td><td>${tag(b.status, STATUS)}</td><td>${esc(b.package)}</td>${num(b.sites)}<td>${esc(ago(b.minutes_ago))}</td>${admin() ? num(money(b.owed)) : ''}</tr>`;
  const bakeryHeads = () => ['Bakery ID', 'Bakery', 'Status', 'Package', '#Shops', 'Last report', ...(admin() ? ['#Owed'] : [])];
  const invoiceActions = i => `<button class="btn sm" data-iprint="${i.id}">Print</button>${admin() && i.status === 'issued' ? ` <button class="btn sm" data-ipaid="${i.id}">Mark paid</button> <button class="btn sm danger" data-icancel="${i.id}">Cancel</button>` : ''}`;
  function wireInvoices(main, load) {
    const done = async text => { toast(text); await load(); recount().catch(() => {}); };
    main.onclick = async e => {
      const b = e.target.closest('[data-iprint],[data-ipaid],[data-icancel]');
      if (!b) return;
      const { iprint, ipaid, icancel } = b.dataset;
      if (iprint) {
        try {
          const inv = await api(`/hub/invoices/${iprint}`), w = window.open(URL.createObjectURL(new Blob([inv.html], { type: 'text/html' })));
          if (!w) return toast('Allow pop-ups to print the invoice', true);
          w.addEventListener('load', () => w.print());
        } catch (er) { fail(er); }
      } else if (ipaid) {
        const m = modal({ title: 'Mark the invoice paid', body: `<div class="form"><label class="field">Date the money arrived<input type="date" id="ip-date" value="${todayStr()}"></label>
          <label class="field">Payment reference (UTR, cheque or UPI number)<input id="ip-ref" maxlength="80"></label></div>`, foot: '<button class="btn" data-close>Cancel</button> <button class="btn primary" id="ip-go">Mark paid</button>' });
        $('#ip-go', m.el).onclick = async () => { try { await api(`/hub/invoices/${ipaid}/paid`, { method: 'POST', body: { date: $('#ip-date', m.el).value, ref: $('#ip-ref', m.el).value } }); m.close(); await done('Marked paid'); } catch (er) { fail(er); } };
      } else {
        const m = modal({ title: 'Cancel the invoice', body: '<p>The invoice stays in the number series, marked cancelled. Issue a new one if something was wrong.</p><div class="form"><label class="field full">Reason<input id="ic-why" maxlength="200"></label></div>',
          foot: '<button class="btn" data-close>Keep it</button> <button class="btn danger" id="ic-go">Cancel invoice</button>' });
        $('#ic-go', m.el).onclick = async () => { try { await api(`/hub/invoices/${icancel}/cancel`, { method: 'POST', body: { reason: $('#ic-why', m.el).value } }); m.close(); await done('Invoice cancelled'); } catch (er) { fail(er); } };
      }
    };
  }

  // ---------- Plan: used by Add a bakery and a bakery's own plan ----------
  const planTop = (mods, limit) => `<label class="field">Package<select id="pl-pkg">${mods ? '' : '<option value="">Choose…</option>'}${Object.entries(base.packages).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join('')}<option value="custom">Own choice of modules</option></select></label>
    <label class="field">Outlets in the plan<input type="number" min="1" max="9999" id="pl-limit" value="${limit || ''}" placeholder="No limit"></label>`;
  const planTable = (mods, ro) => table(['Module', 'What it does', 'Included'], [`<tr><td><strong>POS and dashboard</strong></td><td>Billing, cashier, day close, menu, staff and reports</td><td>Always</td></tr>`,
    ...Object.entries(base.modules).map(([k, m]) => `<tr><td><strong>${esc(m.label)}</strong></td><td>${esc(m.about)}</td><td>${ro ? (mods.includes(k) ? 'Yes' : 'No') : `<input type="checkbox" data-mod value="${k}" aria-label="${esc(m.label)}" ${mods?.includes(k) ? 'checked' : ''}>`}</td></tr>`)], '', 'data-plain');
  function wirePlan(main, chosen) {
    const ticks = $$('[data-mod]', main), pkg = $('#pl-pkg', main), on = () => ticks.filter(t => t.checked).map(t => t.value);
    const match = () => { const now = on(); pkg.value = Object.keys(base.packages).find(k => base.packages[k].modules.length === now.length && now.every(m => base.packages[k].modules.includes(m))) || 'custom'; };
    if (chosen) match();
    pkg.onchange = () => { const p = base.packages[pkg.value]; if (p) ticks.forEach(t => { t.checked = p.modules.includes(t.value); }); };
    // A module brings the ones it needs, and takes away the ones that need it.
    ticks.forEach(t => { t.onchange = () => {
      if (t.checked) (base.modules[t.value].needs || []).forEach(n => { ticks.find(x => x.value === n).checked = true; });
      else ticks.filter(x => base.modules[x.value].needs?.includes(t.value)).forEach(x => { x.checked = false; });
      match();
    }; });
    return () => { if (!pkg.value) throw new Error('Choose a package'); return { modules: on(), outlet_limit: $('#pl-limit', main).value }; };
  }
  const showCode = (r, then) => modal({ title: `${r.user.bakery} · ${r.user.name}`, body: `<p>Give this setup code to <strong>${esc(r.user.name)}</strong> in person or on a call. They open <strong>/cloud</strong>, choose <strong>First time or new code</strong>, and set their own password. It works once, for ${r.expires_hours} hours, and is not shown again. Do not send it by message or photo.</p>
    <p><code style="user-select:all;font-size:1.3rem">${esc(r.code)}</code></p>`, foot: '<button class="btn primary" data-close>Done</button>', onClose: then });
  function addShop(b, next, then) {
    const m = modal({ title: `Add a shop to ${b.name}`, body: `<p class="small muted">Each shop computer is added once. You get a key to type into that computer.</p><div class="form"><label class="field">Shop number<input type="number" id="as-no" min="1" max="99999" value="${next}"></label>
      <label class="field">Name<input id="as-name" maxlength="80" placeholder="Main Road"></label></div>`, foot: '<button class="btn" data-close>Cancel</button> <button class="btn primary" id="as-go">Add shop</button>' });
    $('#as-go', m.el).onclick = async () => {
      try {
        const r = await api('/hub/sites', { method: 'POST', body: { bakery_id: b.id, site_no: Number($('#as-no', m.el).value), name: $('#as-name', m.el).value.trim() } });
        m.close();
        modal({ title: `${r.bakery} · shop ${r.site_no} · ${r.name}`, body: `<p>Type this key into the shop computer's <strong>Sites & cloud copy</strong> screen. It is shown only now and is not kept here, so do not close this until it is entered. Do not send it by message or photo.</p>
          <p><code style="user-select:all;word-break:break-all">${esc(r.token)}</code></p>`, foot: '<button class="btn primary" data-close>Done</button>', onClose: then });
      } catch (e) { fail(e); }
    };
  }
  function addLogin(b, then, role = 'viewer') {
    const m = modal({ title: `Add a login for ${b.name}`, body: `<div class="form"><label class="field">Name<input id="al-name" maxlength="80"></label><label class="field">Email or mobile number<input id="al-login"></label>
      <label class="field">Role<select id="al-role"><option value="owner">Owner</option><option value="viewer" ${role === 'viewer' ? 'selected' : ''}>Head office</option></select></label></div>`, foot: '<button class="btn" data-close>Cancel</button> <button class="btn primary" id="al-go">Add login</button>' });
    $('#al-go', m.el).onclick = async () => {
      try { const r = await api(`/hub/bakeries/${b.id}/logins`, { method: 'POST', body: { name: $('#al-name', m.el).value.trim(), login: $('#al-login', m.el).value.trim(), role: $('#al-role', m.el).value } }); m.close(); showCode(r, then); } catch (e) { fail(e); }
    };
  }
  function newInvoice(b, bill, then) {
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
          <table class="table" data-plain><tbody>${d.lines.map(l => `<tr><td>${esc(l.description)}</td><td class="num">${l.qty} × ${money(l.rate)}</td><td class="num">${money(l.amount)}</td></tr>`).join('')}
          <tr><td colspan="2">Taxable value</td><td class="num">${money(d.taxable)}</td></tr>
          ${d.igst ? `<tr><td colspan="2">IGST ${d.gst_rate}%</td><td class="num">${money(d.igst)}</td></tr>` : `<tr><td colspan="2">CGST + SGST ${d.gst_rate}%</td><td class="num">${money(d.cgst + d.sgst)}</td></tr>`}
          <tr><td colspan="2"><strong>Total</strong></td><td class="num"><strong>${money(d.total)}</strong></td></tr></tbody></table><p class="small muted">${esc(d.words)}. Due ${esc(day(d.due_date))}.</p>`;
      } catch (e) { fail(e); }
    };
    $('#ni-issue', m.el).onclick = async () => {
      if (!(await confirmBox('Issue this invoice? It gets the next number and cannot be changed afterwards.', 'Issue invoice'))) return;
      try { const inv = await api(`/hub/bakeries/${b.id}/invoices`, { method: 'POST', body: body() }); m.close(); toast(`${inv.invoice_no} issued`); then(); } catch (e) { fail(e); }
    };
  }

  // ---------- Pages ----------
  const pages = {
    async performance(main, [page = 'numbers', kind = 'all']) {
      if (page === 'attention') return listPage(main, { title: kind === 'all' ? 'Needs attention' : KIND[kind] || 'Needs attention', crumb: 'Performance', name: 'attention', filter: kind === 'all' ? {} : { kind }, heads: ['Bakery ID', 'Bakery', 'What', '#Amount'], empty: 'Nothing needs attention.',
        row: a => `<tr><td>${esc(a.code)}</td><td>${openLink(a.bakery, a.name)}</td><td>${a.level === 'bad' ? '<span class="badge due">Act now</span>' : '<span class="badge open">Look</span>'} ${esc(a.what)}</td>${num(a.amount ? money(a.amount) : '')}</tr>` });
      const mine = turn, d = await api('/hub/company'), t = d.totals;
      if (stale(mine)) return;
      if (page === 'months') {
        main.innerHTML = top('Month by month', { crumb: 'Performance' }) + table(['Month', '#Bakeries joined', '#Billed', '#Received'], [...d.months].reverse().map(m => `<tr><td>${esc(monthName(m.month))}</td>${num(m.joined)}${num(money(m.billed))}${num(money(m.received))}</tr>`));
        return;
      }
      main.innerHTML = top('Key numbers', { crumb: 'Performance' }) + table(['', '#Now', '#This month', `#Since ${esc(day(d.fy_start))}`], [
        ['Bakeries', t.bakeries, t.joined_month ? `${t.joined_month} joined` : '', ''], ['With a running subscription', t.subscribed, '', ''], ['Outlets paid for', t.paid_outlets, '', ''], ['Outlets reporting', t.outlets, '', ''],
        ['Running subscriptions, a year, before GST', money(t.yearly), '', ''], ['Billed, with GST', '', money(t.billed_month), money(t.billed_fy)], ['Received, with GST', '', money(t.received_month), money(t.received_fy)],
        ['Waiting to be paid', money(t.owed), '', ''], ['Overdue', money(t.overdue), '', '']].map(r => `<tr><td><strong>${r[0]}</strong></td>${r.slice(1).map(num).join('')}</tr>`), '', 'data-plain');
    },
    async bakeries(main, [page = 'all', key]) {
      if (page === 'add' && admin()) {
        main.innerHTML = `${top('Add a bakery', { crumb: 'Bakeries', extra: '<button class="btn primary" id="nb-go">Add bakery</button>' })}<div class="card"><div class="form"><label class="field">Bakery name<input id="nb-name" maxlength="80"></label>${planTop(null, null)}</div></div><div class="spacer"></div>${planTable(null)}`;
        const body = wirePlan(main, false);
        $('#nb-go', main).onclick = async () => { try { const b = await api('/hub/bakeries', { method: 'POST', body: { name: $('#nb-name', main).value.trim(), ...body() } }); toast(`${b.name} added`); remember(b); recount().catch(() => {}); location.hash = `#/bw/bakery/${b.id}/summary`; } catch (e) { fail(e); } };
        return;
      }
      const filter = page === 'status' ? { status: key } : page === 'package' ? { package: key } : {};
      const title = page === 'status' ? STATUS[key] : page === 'package' ? base.packages[key]?.label || 'Own choice of modules' : 'All bakeries';
      await listPage(main, { title: title || 'Bakeries', crumb: 'Bakeries', name: 'bakeries', filter, heads: bakeryHeads(), row: bakeryRow, empty: 'No bakeries here.', extra: admin() ? '<a class="btn primary" href="#/bw/bakeries/add">Add bakery</a>' : '' });
    },
    shops: (main, [key = 'all']) => listPage(main, { title: key === 'all' ? 'All shops' : SHOP[key] || 'Shops', crumb: 'Shops', name: 'shops', filter: key === 'all' ? {} : { state: key }, empty: 'No shops here.',
      heads: ['Bakery', 'Shop', 'State', 'Last report', '#Waiting to send', 'Clock', 'Version'],
      row: s => `<tr><td>${openLink(s.bakery_id, s.bakery, 'shops')}<div class="small muted">${esc(s.code)}</div></td><td>${s.site_no} · ${esc(s.name)}</td><td>${tag(s.state, SHOP)}</td><td>${esc(ago(s.minutes_ago))}</td>${num(s.pending || 0)}<td>${clock(s)}</td><td>${esc(s.app_version || '')}</td></tr>` }),
    // R131: every shop computer's latest report, worst first. Counts and times only.
    async installations(main) {
      const mine = turn, d = await api('/hub/installations');
      if (stale(mine)) return;
      const when = t => (t ? new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
      const state = s => (!s.problems.length ? '<span class="badge paid">All well</span>'
        : s.problems.map(p => `<div><span class="badge ${p.key === 'never' ? 'open' : 'due'}">${esc(p.text)}</span></div>`).join(''));
      main.innerHTML = top('Installations', { crumb: 'Shops' })
        + (d.telegram ? '' : '<div class="card"><p class="warn-text">Alerts are not being sent: the Telegram bot is not set up on this server (TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID).</p></div>')
        + table(['Bakery', 'Shop', 'State', 'Last report', 'Day', 'Last bill', 'Last backup', 'Copy in the cloud', 'Last restore drill', '#Errors (hour)', '#Disk used', '#Waiting to send', 'Version'],
          d.sites.map(s => `<tr><td>${openLink(s.bakery_id, s.bakery, 'shops')}</td><td>${s.site_no} · ${esc(s.name)}</td><td>${state(s)}</td><td>${esc(ago(s.minutes_ago))}</td>
            <td>${s.received_ms == null ? '—' : s.trading ? 'Open' : 'Closed'}</td><td>${when(s.last_bill_ms)}</td><td>${when(s.last_backup_ms)}</td><td>${when(s.offsite_ms)}${s.offsite_ms && admin() ? ` <a class="btn sm" href="/api/hub/site-backup/${s.bakery_id}/${s.site_no}/latest" download>Download</a>` : ''}</td><td>${when(s.last_drill_ms)}</td>
            ${num(s.errors_hour ?? '—')}${num(s.disk_used_pct == null ? '—' : `${Math.round(s.disk_used_pct)}%`)}${num(s.pending ?? '—')}<td>${esc(s.app_version || '')}</td></tr>`), 'No shops yet.')
        + '<p class="small muted">Each shop computer reports every minute. A message goes to Telegram when a shop stops reporting while its day is open, has no backup for 26 hours, logs more than 10 errors in an hour, or its disk is over 85% full.</p>';
    },
    invoices: (main, [key = 'all']) => listPage(main, { title: key === 'all' ? 'All invoices' : `${INVOICE[key] || ''} invoices`, crumb: 'Billing', name: 'invoices', filter: key === 'all' ? {} : { state: key }, empty: 'No invoices here.', heads: ['Invoice', 'Bakery', 'Date', 'Due', '#Total', 'Status', ''], wire: wireInvoices,
      row: i => `<tr><td><strong>${esc(i.invoice_no)}</strong></td><td>${openLink(i.bakery_id, i.bakery, 'invoices')}</td><td>${day(i.invoice_date)}</td><td>${day(i.due_date)}</td>${num(money(i.total))}<td>${tag(i.state, INVOICE)}</td><td class="right">${invoiceActions(i)}</td></tr>` }),
    subscriptions: (main, [key = 'all']) => listPage(main, { title: key === 'all' ? 'All subscriptions' : `Subscriptions: ${SUB[key] || ''}`, crumb: 'Billing', name: 'subscriptions', filter: key === 'all' ? {} : { state: key }, empty: 'No subscriptions here.', heads: ['Bakery ID', 'Bakery', 'Subscription', 'Paid until', '#Outlets paid', '#Reporting', '#A year'],
      row: b => `<tr><td>${esc(b.code)}</td><td>${openLink(b.id, b.name, 'invoices')}</td><td>${tag(b.sub, SUB)}</td><td>${day(b.ends)}</td>${num(b.paid_outlets)}${num(b.outlets)}${num(money(b.yearly))}</tr>` }),
    logins: (main, [key = 'all']) => listPage(main, { title: key === 'all' ? 'All logins' : LOGIN[key] || 'Logins', crumb: 'Bakery logins', name: 'logins', filter: key === 'all' ? {} : { state: key }, empty: 'No logins here.', heads: ['Bakery', 'Name', 'Email or mobile', 'Role', 'State', 'Last sign-in'],
      row: u => `<tr><td>${openLink(u.bakery_id, u.bakery, 'logins')}<div class="small muted">${esc(u.code)}</div></td><td><strong>${esc(u.name)}</strong></td><td>${esc(u.login)}</td><td>${u.role === 'owner' ? 'Owner' : 'Head office'}</td><td>${tag(u.state, LOGIN)}</td><td>${esc(u.last_login || '—')}</td></tr>` }),
    async settings(main, [page = 'company']) {
      if (page === 'backups') {
        const k = base.backup || {};
        main.innerHTML = top('Backups', { crumb: 'Settings' }) + table(['', ''], [['Last backup', k.at ? new Date(k.at).toLocaleString('en-IN') : 'None yet'], ['Problem', k.error || 'None'], ['Made', 'Every night by itself']].map(r => `<tr><td><strong>${r[0]}</strong></td><td>${esc(r[1])}</td></tr>`), '', 'data-plain');
        return;
      }
      if (page === 'restore') {
        main.innerHTML = `${top('Restore a bakery', { crumb: 'Settings', extra: '<label class="btn primary">Choose the file<input type="file" id="rs-file" accept=".gz,application/gzip" hidden></label>' })}
          <div class="card"><p>Brings one bakery back from its export file. Other bakeries are not touched. You see what is in the file before anything changes.</p></div>`;
        $('#rs-file', main).onchange = restore;
        return;
      }
      const [title, fields] = SETTINGS[page] || SETTINGS.company, mine = turn, d = await api('/hub/billing/settings');
      if (stale(mine)) return;
      main.innerHTML = top(title, { crumb: 'Settings', extra: '<button class="btn primary" id="st-save">Save</button>' }) + table(['', ''], fields.map(([k, l]) => `<tr><td><label for="st-${k}"><strong>${l}</strong></label></td><td><input class="bw-in" id="st-${k}" data-set="${k}" maxlength="300" value="${esc(d.settings[k])}"></td></tr>`), '', 'data-plain')
        + '<p class="small muted">Used on new invoices. Invoices already issued do not change.</p>';
      $('#st-save', main).onclick = async () => { try { await api('/hub/billing/settings', { method: 'POST', body: Object.fromEntries($$('[data-set]', main).map(i => [i.dataset.set, i.value])) }); toast('Saved'); } catch (e) { fail(e); } };
    },
    async bakery(main, [id, page = 'summary']) {
      const mine = turn, b = await api(`/hub/bakeries/${Number(id)}/summary`);
      if (stale(mine)) return;
      remember(b);
      const again = () => { recount().catch(() => {}); if (here().startsWith(`bw/bakery/${b.id}/`)) show(main, path); };
      const go = p => { location.hash = `#/bw/bakery/${b.id}/${p}`; };
      const title = BAKERY_PAGES.find(([k]) => k === page)?.[1] || 'Summary', head = (extra, t = title) => top(t, { crumb: `${b.name} · ${b.code}`, extra });
      const put = html => { if (!stale(mine)) main.innerHTML = html; return !stale(mine); };
      if (page === 'plan') {
        const mods = b.plan.modules || Object.keys(base.modules);
        put(head(admin() ? '<button class="btn primary" id="pl-save">Save plan</button>' : '') + (admin() ? `<div class="card"><div class="form">${planTop(mods, b.plan.outlet_limit)}</div><p class="small muted">Reaches each shop the next time it reports. Taking a module out deletes nothing.</p></div><div class="spacer"></div>` : '') + planTable(mods, !admin()));
        if (admin()) { const body = wirePlan(main, true); $('#pl-save', main).onclick = async () => { try { await api(`/hub/bakeries/${b.id}/plan`, { method: 'POST', body: body() }); toast('Plan saved'); again(); } catch (e) { fail(e); } }; }
      } else if (page === 'shops') {
        const { sites } = await api(`/hub/bakeries/${b.id}/shops`);
        if (!put(head(admin() ? '<button class="btn primary" id="sh-add">Add shop</button>' : '') + table(['#No.', 'Shop', 'State', 'Last report', '#Waiting to send', 'Clock', 'Version'], sites.map(s => `<tr>${num(s.site_no)}<td><strong>${esc(s.name)}</strong></td><td>${tag(s.minutes_ago == null ? 'unlinked' : s.minutes_ago > 1440 ? 'quiet' : 'ok', SHOP)}</td><td>${esc(ago(s.minutes_ago))}</td>${num(s.pending || 0)}<td>${clock(s)}</td><td>${esc(s.app_version || '')}</td></tr>`), 'No shops yet.'))) return;
        $('#sh-add', main)?.addEventListener('click', () => addShop(b, Math.max(0, ...sites.map(s => s.site_no)) + 1, again));
      } else if (page === 'sales') {
        const load = async date => {
          const d = await api(`/hub/bakeries/${b.id}/day${date ? `?date=${date}` : ''}`), name = n => d.sites.find(x => x.site_no === n)?.name || `Shop ${n}`;
          if (!put(head(`<input type="date" id="sa-date" aria-label="Business day" value="${esc(d.date)}">`) + table(['Shop', 'Outlet', '#Bills', '#Sales', '#Money taken', '#Refunded', 'Last bill'], d.figures.map(r => `<tr><td>${esc(name(r.site_no))}</td><td>${esc(r.outlet || `Outlet ${r.outlet_id}`)}</td>${num(r.bills)}${num(money(r.sales))}${num(money(r.taken))}${num(money(r.refunded))}<td>${esc(r.last_bill || '')}</td></tr>`), 'Nothing received for this day.'))) return;
          $('#sa-date', main).onchange = e => load(e.target.value).catch(fail);
        };
        await load();
      } else if (page === 'whatsapp') {
        const load = async month => {
          const d = await api(`/hub/bakeries/${b.id}/whatsapp${month ? `?month=${month}` : ''}`), name = n => d.sites.find(x => x.site_no === n)?.name || `Shop ${n}`;
          if (!put(head(`<input type="month" id="wa-m" aria-label="Month" value="${esc(d.month)}">`) + table(['Shop', 'Outlet', '#Sent', '#In the plan', '#Above the plan'], d.rows.map(r => `<tr><td>${esc(name(r.site_no))}</td><td>${esc(r.outlet || `Outlet ${r.outlet_id}`)}</td>${num(r.sent)}${num(r.included)}${num(r.extra)}</tr>`), 'No WhatsApp messages this month.'))) return;
          $('#wa-m', main).onchange = e => load(e.target.value).catch(fail);
        };
        await load();
      } else if (page === 'logins') {
        const { logins } = await api(`/hub/bakeries/${b.id}/logins`);
        if (!put(head(admin() ? '<button class="btn primary" id="lg-add">Add login</button>' : '') + table(['Name', 'Email or mobile', 'Role', 'State', 'Last sign-in', ''], logins.map(u => `<tr><td><strong>${esc(u.name)}</strong></td><td>${esc(u.login)}</td><td>${u.role === 'owner' ? 'Owner' : 'Head office'}</td><td>${tag(!u.active ? 'off' : u.has_password ? 'active' : 'waiting', LOGIN)}</td><td>${esc(u.last_login || '—')}</td><td class="right">${admin() ? `<button class="btn sm" data-code="${u.id}">New code</button>` : ''}</td></tr>`), 'No logins yet.'))) return;
        $('#lg-add', main)?.addEventListener('click', () => addLogin(b, again, logins.some(u => u.role === 'owner') ? 'viewer' : 'owner'));
        main.onclick = async e => {
          const x = e.target.closest('[data-code]');
          if (!x || !(await confirmBox('Give a new setup code? Their current password stops working at once.', 'Give new code', true))) return;
          try { showCode(await api(`/hub/bakeries/${b.id}/logins/${x.dataset.code}/reset`, { method: 'POST' }), again); } catch (er) { fail(er); }
        };
      } else if (page === 'invoices' && admin()) {
        const bill = await api(`/hub/bakeries/${b.id}/billing`);
        if (!put(head('<button class="btn primary" id="in-new">New invoice</button>') + table(['Invoice', 'Date', 'Due', '#Total', 'Status', ''], bill.invoices.map(i => `<tr><td><strong>${esc(i.invoice_no)}</strong></td><td>${day(i.invoice_date)}</td><td>${day(i.due_date)}</td>${num(money(i.total))}<td>${tag(i.status === 'issued' ? (i.overdue ? 'overdue' : 'waiting') : i.status, INVOICE)}</td><td class="right">${invoiceActions(i)}</td></tr>`), 'No invoices yet.'))) return;
        wireInvoices(main, async () => again());
        $('#in-new', main).onclick = () => newInvoice(b, bill, again);
      } else if (page === 'billing' && admin()) {
        const bill = await api(`/hub/bakeries/${b.id}/billing`), p = bill.profile || {};
        const states = Object.entries(bill.states).sort((x, y) => x[1].localeCompare(y[1])), inp = (k, l, max) => `<tr><td><label for="bb-${k}"><strong>${l}</strong></label></td><td><input class="bw-in" id="bb-${k}" maxlength="${max}" value="${esc(p[k] || '')}"></td></tr>`;
        if (!put(head('<button class="btn primary" id="bb-save">Save</button>') + table(['', ''], [inp('legal_name', 'Legal name', 120), inp('gstin', 'GSTIN, if registered', 15),
          `<tr><td><label for="bb-state"><strong>State</strong></label></td><td><select class="bw-in" id="bb-state"><option value="">Choose…</option>${states.map(([c, n]) => `<option value="${c}" ${c === p.state_code ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></td></tr>`,
          inp('email', 'Billing email', 120), inp('address', 'Billing address', 300)], '', 'data-plain'))) return;
        $('#bb-save', main).onclick = async () => { try { await api(`/hub/bakeries/${b.id}/billing`, { method: 'POST', body: { legal_name: $('#bb-legal_name').value, gstin: $('#bb-gstin').value, state_code: $('#bb-state').value, email: $('#bb-email').value, address: $('#bb-address').value } }); toast('Billing details saved'); again(); } catch (e) { fail(e); } };
      } else if (page === 'export' && admin()) {
        put(head('<button class="btn primary" id="ex-go">Export</button>') + '<div class="card"><p>One file with everything the cloud holds for this bakery, and nothing of any other. It holds the bakery\'s sales, so keep it as safely as a backup.</p></div>');
        $('#ex-go', main).onclick = async () => { try { await downloadApi(`/hub/bakeries/${b.id}/export`, `bakewise-${b.id}.json.gz`); toast(`${b.name} exported`); } catch (e) { fail(e); } };
      } else {
        const s = b.setup, line = (l, v) => `<tr><td><strong>${l}</strong></td><td>${v}</td></tr>`;
        const todo = [[!s.shop, 'Add the first shop', 'shops'], [s.shop && !s.linked, 'Type the shop key into the shop computer', 'shops'], [!s.owner, 'Add the owner’s login', 'logins'], [s.owner && !s.owner_in, 'The owner has not signed in yet', 'logins'], [admin() && !s.billing, 'Fill in the billing details', 'billing']].filter(x => x[0]);
        const facts = [line('Status', tag(b.status, STATUS)), line('Package', esc(b.package)), line('Outlets in the plan', b.plan.outlet_limit || 'No limit'), line('Outlets reporting', b.outlets), line('Shops', b.sites), line('Last report', esc(ago(b.minutes_ago))), line('Joined', day(b.since)),
          ...(admin() ? [line('Subscription', tag(b.sub, SUB)), line('Outlets paid for', b.paid_outlets), line('Paid until', day(b.ends)), line('A year, before GST', money(b.yearly)), line('Owed', money(b.owed)), line('Overdue', money(b.overdue))] : [])];
        const rest = b.attention.filter(a => a.kind !== 'setup');
        put(top(b.name, { crumb: b.code }) + (todo.length ? `${table(['Still to set up', ''], todo.map(([, l, p]) => `<tr><td>${esc(l)}</td><td class="right"><button class="btn sm primary" data-go="${p}">Do this</button></td></tr>`), '', 'data-plain')}<div class="spacer"></div>` : '')
          + (rest.length ? `${table(['Needs attention', '#Amount'], rest.map(a => `<tr><td>${esc(a.what)}</td>${num(a.amount ? money(a.amount) : '')}</tr>`), '', 'data-plain')}<div class="spacer"></div>` : '') + table(['', ''], facts, '', 'data-plain'));
        main.onclick = e => { const x = e.target.closest('[data-go]'); if (x) go(x.dataset.go); };
      }
    },
  };
  const clock = s => (s.clock_skew_s != null && Math.abs(s.clock_skew_s) > 300 ? `<span class="badge due">${Math.round(s.clock_skew_s / 60)} min out</span>` : 'OK');

  async function restore(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const send = async (to, name) => {
      const res = await fetch(`/api${to}`, { method: 'POST', body: file, headers: { 'x-cg-app': APP, 'content-type': 'application/octet-stream', ...(name ? { 'x-confirm-bakery': encodeURIComponent(name) } : {}) } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Restore failed');
      return data;
    };
    try {
      const c = await send('/hub/restore/check');
      const m = modal({ title: `Restore ${c.bakery}`, body: `<p>This file is <strong>${esc(c.bakery)}</strong> as it was on <strong>${esc(new Date(c.exported_at).toLocaleString('en-IN'))}</strong>: ${c.sites} shops, ${c.users} logins, ${c.records} records.</p>
        ${c.replaces ? `<div class="rules-warn">Everything the cloud holds for ${esc(c.bakery)} now is replaced by the file. Other bakeries are not touched. What the cloud holds now is saved first, so this can be undone. Its shops then send everything again by themselves, so work done after the export comes back.</div>
        <div class="form"><label class="field full">Type the bakery's name to confirm<input id="rs-name" autocomplete="off"></label></div>` : `<p>${esc(c.bakery)} is not in this cloud yet. It is added with the same number, its shops and its logins.</p>`}`,
        foot: '<button class="btn" data-close>Cancel</button> <button class="btn danger" id="rs-go">Restore</button>' });
      $('#rs-go', m.el).onclick = async () => {
        try {
          const r = await send('/hub/restore', c.replaces ? $('#rs-name', m.el).value : '');
          m.close(); toast(`${r.bakery} restored${r.saved_before ? `; the previous state is saved as ${r.saved_before}` : ''}`);
          recount().catch(() => {}); location.hash = `#/bw/bakery/${r.bakery_id}/summary`;
        } catch (er) { fail(er); }
      };
    } catch (er) { fail(er); }
  }

  async function show(main, params) {
    const [section, ...rest] = params;
    const closed = ['performance', 'invoices', 'subscriptions', 'settings'];
    if (!Object.hasOwn(pages, section || '') || !here().startsWith('bw/') || (closed.includes(section) && !admin())) { location.hash = admin() ? '#/bw/performance/numbers' : '#/bw/bakeries/all'; return; }
    const mine = ++turn;
    path = params;
    main.onclick = null;
    const counted = recount().catch(() => {});
    if (!Object.keys(base.packages).length) await counted;
    if (stale(mine)) return;
    try { await pages[section](main, rest); } catch (e) { if (!stale(mine)) main.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }
  return { show, paintMenu, syncMenu };
}
