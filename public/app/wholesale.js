// Screen: Wholesale.
import { api } from './api.js';
import { $, $$, S, WEEKDAYS, addDays, esc, fail, fmtDate, fmtDateTime, money, round2, toast, views } from './basics.js';
import { editCustomer } from './customers.js';
import { confirmBox, modal } from './dialogs.js';
import { openOrder } from './order-detail.js';
import { readForm } from './payment.js';
import { printOrders } from './printouts.js';
import {
  addCredit,
  editWholesaleItems,
  newWholesaleOrder,
  receivePayment,
  statementModal,
  wholesaleInvoices,
  wholesaleMenus,
  wholesaleOrders,
} from './wholesale-orders.js';

// ---------- View: Wholesale ----------
// #/wholesale (accounts) · #/wholesale/orders · #/wholesale/invoices · #/wholesale/menus · #/wholesale/account/<id>
export const INVOICE_STATE = {
  open: '<span class="badge open">Open</span>',
  overdue: '<span class="badge due">Overdue</span>',
  paid: '<span class="badge paid">Paid</span>',
};
export const PAY_METHODS = [
  ['bank', 'Bank transfer'],
  ['upi', 'UPI'],
  ['cheque', 'Cheque'],
  ['cash', 'Cash'],
  ['card', 'Card'],
];
export const lockLabel = () => `${S.settings.wholesale_lock_time || '—'} the day before delivery`;
views.wholesale = async (main, [sub = 'accounts', id] = []) => {
  const tabs = [
    ['accounts', 'Accounts'],
    ['orders', 'Orders'],
    ['invoices', 'Invoices'],
    ['menus', 'Menus'],
  ];
  const head = `<div class="toolbar"><h1>Wholesale</h1>
    <div class="tabs">${tabs.map(([k, l]) => `<a class="tab ${sub === k || (sub === 'account' && k === 'accounts') ? 'active' : ''}" href="#/wholesale${k === 'accounts' ? '' : `/${k}`}">${l}</a>`).join('')}</div></div>`;
  if (sub === 'account') return accountPage(main, Number(id), head);
  if (sub === 'orders') return wholesaleOrders(main, head);
  if (sub === 'invoices') return wholesaleInvoices(main, head);
  if (sub === 'menus') return wholesaleMenus(main, head);
  return wholesaleAccounts(main, head);
};
export async function wholesaleAccounts(main, head) {
  const accounts = await api('/wholesale/accounts');
  main.innerHTML = `${head}
    <div class="toolbar"><span class="muted small grow">Standing orders turn into orders ${esc(S.settings.wholesale_lead_days || 0)} days ahead · changes lock at ${esc(lockLabel())} · <a href="#/settings">change</a></span>
      <button class="btn" id="ws-neworder">+ Wholesale order</button><button class="btn primary" id="ws-newacc">+ New account</button></div>
    <div class="card table-wrap" style="padding:0">${
      accounts.length
        ? `<table><thead><tr><th>Account</th><th>Terms</th><th class="num">Credit limit</th>
      <th class="num">Invoices due</th><th class="num">Overdue</th><th class="num">Upcoming</th><th class="num">Credit</th></tr></thead><tbody>
      ${accounts
        .map(
          a => `<tr class="click" data-acc="${a.id}"><td><strong>${esc(a.name)}</strong> ${a.suspended ? '<span class="badge due">Suspended</span>' : ''}${a.tax_exempt ? ' <span class="badge">Tax exempt</span>' : ''}
          <div class="small muted">${esc(a.phone || '')} ${a.discount_pct ? `· ${a.discount_pct}% off retail` : ''}</div></td>
        <td>${a.terms_days} days</td><td class="num">${a.credit_limit != null ? money(a.credit_limit) : '—'}</td>
        <td class="num">${a.invoiced_due > 0.009 ? money(a.invoiced_due) : '—'}</td>
        <td class="num">${a.overdue > 0.009 ? `<strong class="bad-text">${money(a.overdue)}</strong>` : '—'}</td>
        <td class="num">${a.upcoming_orders ? `${a.upcoming_orders} · ${money(a.upcoming_owed)}` : '—'}</td>
        <td class="num">${a.credit > 0.009 ? money(a.credit) : '—'}</td></tr>`,
        )
        .join('')}</tbody></table>`
        : '<div class="empty">No wholesale accounts yet.</div>'
    }</div>`;
  main.onclick = e => {
    const r = e.target.closest('[data-acc]');
    if (r) location.hash = `#/wholesale/account/${r.dataset.acc}`;
  };
  $('#ws-newacc').onclick = () => editCustomer({ type: 'wholesale', loyalty_member: false }, () => views.wholesale(main));
  $('#ws-neworder').onclick = () => newWholesaleOrder(null, () => views.wholesale(main));
}
// ----- Account page -----
export async function accountPage(main, id, head) {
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
      <div class="card"><h2>Invoices</h2>${
        invoices.length
          ? `<table class="small"><thead><tr><th></th><th>#</th><th>Delivered</th><th>Due</th><th class="num">Total</th><th class="num">Balance</th><th></th><th></th></tr></thead><tbody>
        ${invoices
          .slice(0, 40)
          .map(
            i => `<tr data-inv="${i.id}"><td>${i.state !== 'paid' ? `<input type="checkbox" class="inv-pick" value="${i.id}">` : ''}</td>
          <td class="click" data-open="${i.id}">${i.id}</td><td>${esc(fmtDate(i.delivered_on || i.pickup_date))}</td><td>${esc(fmtDate(i.due_date))}</td>
          <td class="num">${money(i.total)}</td><td class="num">${i.balance > 0.009 ? money(i.balance) : '—'}</td><td>${INVOICE_STATE[i.state]}</td>
          <td class="right nowrap"><button class="btn sm" data-invprint="${i.id}">🖨</button>${i.state !== 'paid' ? ` <button class="btn sm" data-invcredit="${i.id}">Credit</button>` : ''}</td></tr>`,
          )
          .join('')}
        </tbody></table><p class="small muted">Tick invoices to pay them first in “Receive payment”.</p>`
          : '<div class="empty">No invoices yet — an order becomes an invoice when it’s delivered.</div>'
      }</div>
      <div class="card"><h2>Upcoming orders</h2>${
        upcoming.length
          ? `<table class="small"><tbody>${upcoming
              .map(
                o => `<tr>
          <td class="click" data-open="${o.id}">#${o.id}</td><td>${esc(fmtDate(o.pickup_date))}${lockInfoText(o.pickup_date)}</td>
          <td>${esc(o.summary || '')}</td><td class="num">${money(o.total)}</td>
          <td class="right"><button class="btn sm" data-edititems="${o.id}">Edit</button></td></tr>`,
              )
              .join('')}</tbody></table>`
          : '<div class="empty">Nothing upcoming.</div>'
      }</div>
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
        <table class="small"><tbody>${
          c.addresses
            .map(
              a => `<tr data-addr="${a.id}"><td><input class="ad-label" value="${esc(a.label)}" style="width:110px"></td>
          <td><input class="ad-address" value="${esc(a.address)}"></td><td><input class="ad-charge" type="number" min="0" value="${a.delivery_charge}" style="width:80px" title="Delivery charge"></td>
          <td class="right nowrap"><button class="btn sm" data-adsave>Save</button> <button class="btn sm danger" data-addel>✕</button></td></tr>`,
            )
            .join('') || '<tr><td class="muted">No addresses — orders will be pickups.</td></tr>'
        }</tbody></table>
        <div class="row" style="margin-top:8px"><input id="ad-label" placeholder="Name, e.g. Kitchen" style="width:120px"><input id="ad-address" class="grow" placeholder="Address">
          <input id="ad-charge" type="number" min="0" placeholder="Charge" style="width:80px"><button class="btn sm" id="ad-add">Add</button></div>
        <h2 style="margin-top:16px">Menus</h2>
        <div class="chips">${menus.map(m => `<label class="check chip"><input type="checkbox" data-menu="${m.id}" ${c.menu_ids.includes(m.id) ? 'checked' : ''}> ${esc(m.name)}</label>`).join('') || '<span class="muted small">No menus yet</span>'}</div>
        <button class="btn sm" id="ac-menus">Save menus</button> <a class="small" href="#/wholesale/menus">Edit menus</a>
        <h2 style="margin-top:16px">Credits</h2>${
          c.credits.length
            ? `<table class="small"><tbody>${c.credits
                .slice(0, 15)
                .map(
                  cr => `<tr><td>${esc(fmtDateTime(cr.created_at))}</td>
          <td>${esc(cr.reason)}${cr.order_id ? ` · #${cr.order_id}` : ''}</td><td class="num">${money(cr.amount)}</td><td class="num muted">${cr.remaining > 0.009 ? `${money(cr.remaining)} left` : ''}</td></tr>`,
                )
                .join('')}</tbody></table>`
            : '<div class="muted small">None</div>'
        }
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
      if (b.dataset.invcredit) {
        if (await addCredit(c, invoices, Number(b.dataset.invcredit))) go();
        return;
      }
      if (b.dataset.edititems) {
        if (await editWholesaleItems(Number(b.dataset.edititems))) go();
        return;
      }
      const ar = b.closest('[data-addr]');
      if (ar && b.dataset.adsave !== undefined) {
        await api(`/addresses/${ar.dataset.addr}`, {
          method: 'PUT',
          body: { label: $('.ad-label', ar).value, address: $('.ad-address', ar).value, delivery_charge: $('.ad-charge', ar).value },
        });
        toast('Address saved');
        return go();
      }
      if (ar && b.dataset.addel !== undefined) {
        if (!(await confirmBox('Remove this address? Its standing orders go with it.', 'Remove', true))) return;
        await api(`/addresses/${ar.dataset.addr}`, { method: 'DELETE' });
        return go();
      }
      if (b.id === 'ad-add') {
        await api(`/customers/${id}/addresses`, {
          method: 'POST',
          body: { label: $('#ad-label').value, address: $('#ad-address').value, delivery_charge: $('#ad-charge').value },
        });
        return go();
      }
      if (b.id === 'ac-menus') {
        await api(`/customers/${id}/menus`, { method: 'PUT', body: { menu_ids: $$('[data-menu]:checked', main).map(i => Number(i.dataset.menu)) } });
        toast('Menus saved');
        return go();
      }
      if (b.id === 'ac-save') {
        const body = { ...readForm($('#ac-form')), type: 'wholesale', address: c.address, birthday: c.birthday, loyalty_member: c.loyalty_member };
        await api(`/customers/${id}`, { method: 'PUT', body });
        toast('Account saved');
        return go();
      }
      if (b.id === 'ac-pay') {
        if (
          await receivePayment(
            c,
            $$('.inv-pick:checked', main).map(i => Number(i.value)),
          )
        )
          go();
        return;
      }
      if (b.id === 'ac-credit') {
        if (await addCredit(c, invoices)) go();
        return;
      }
      if (b.id === 'ac-statement') return statementModal(c);
      if (b.id === 'ac-order') return newWholesaleOrder(c.id, go);
    } catch (er) {
      fail(er);
    }
  };
}
export function lockInfoText(date) {
  const t = S.settings.wholesale_lock_time;
  if (!/^\d{2}:\d{2}$/.test(t || '')) return '';
  const lockAt = new Date(`${addDays(date, -1)}T${t}:00`);
  return new Date() >= lockAt ? ' <span class="badge">🔒 locked</span>' : '';
}
export async function paintPortalUsers(box, c) {
  const users = await api(`/customers/${c.id}/portal-users`);
  box.innerHTML = `${
    users.length
      ? `<table class="small"><thead><tr><th>Contact</th><th>Can</th><th>Status</th><th></th></tr></thead><tbody>${users
          .map(
            u => `<tr data-pu="${u.id}">
      <td><strong>${esc(u.name)}</strong><div class="muted">${esc(u.email)}</div></td>
      <td><label class="check"><input type="checkbox" data-perm="can_order" ${u.can_order ? 'checked' : ''}> order</label> <label class="check"><input type="checkbox" data-perm="can_pay" ${u.can_pay ? 'checked' : ''}> invoices</label></td>
      <td>${!u.active ? '<span class="badge">Disabled</span>' : u.joined ? `<span class="badge paid">Active</span><div class="muted">${u.last_login ? `last in ${esc(fmtDateTime(u.last_login))}` : ''}</div>` : '<span class="badge open">Invited</span>'}</td>
      <td class="right nowrap"><button class="btn sm" data-link>${u.joined ? 'Reset link' : 'New link'}</button> <button class="btn sm ${u.active ? 'danger' : ''}" data-toggle>${u.active ? 'Disable' : 'Enable'}</button></td></tr>`,
          )
          .join('')}</tbody></table>`
      : '<div class="muted small">No portal logins yet.</div>'
  }
    <div class="row" style="margin-top:10px"><input id="pu-name" placeholder="Contact name" style="width:160px"><input id="pu-email" type="email" placeholder="Email" class="grow">
      <button class="btn sm primary" id="pu-add">Invite</button></div>`;
  const showLink = (who, url) => {
    const text = `Hi ${who.split(' ')[0]}, here's your link to order from ${S.settings.bakery_name} online: ${url} (valid 7 days)`;
    const digits = String(c.phone || '').replace(/\D/g, '');
    const m = modal({
      title: 'Portal invite link',
      body: `<p class="small muted">Send this to ${esc(who)}. It works once and expires in 7 days.</p><input id="pl-url" readonly value="${esc(url)}">`,
      foot: `<button class="btn" id="pl-copy">📋 Copy message</button>${digits ? `<a class="btn" target="_blank" rel="noopener" href="https://wa.me/${digits.length === 10 ? `91${digits}` : digits}?text=${encodeURIComponent(text)}">💬 WhatsApp</a>` : ''}<button class="btn primary" data-close>Done</button>`,
    });
    $('#pl-copy', m.el).onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        toast('Copied');
      } catch {
        $('#pl-url', m.el).select();
      }
    };
  };
  box.onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    const row = b.closest('[data-pu]');
    const u = row && users.find(x => x.id === Number(row.dataset.pu));
    try {
      if (b.id === 'pu-add') {
        const name = $('#pu-name').value;
        const r = await api(`/customers/${c.id}/portal-users`, { method: 'POST', body: { name, email: $('#pu-email').value } });
        showLink(name, r.invite_url);
        return paintPortalUsers(box, c);
      }
      if (b.dataset.link !== undefined) {
        const r = await api(`/portal-users/${u.id}/invite`, { method: 'POST' });
        showLink(u.name, r.invite_url);
        return paintPortalUsers(box, c);
      }
      if (b.dataset.toggle !== undefined) {
        await api(`/portal-users/${u.id}`, { method: 'PUT', body: { can_order: !!u.can_order, can_pay: !!u.can_pay, active: !u.active } });
        toast(u.active ? 'Portal login disabled' : 'Enabled');
        return paintPortalUsers(box, c);
      }
    } catch (er) {
      fail(er);
    }
  };
  box.onchange = async e => {
    const i = e.target.closest('[data-perm]');
    if (!i) return;
    const row = i.closest('[data-pu]');
    const body = {
      can_order: $('[data-perm="can_order"]', row).checked,
      can_pay: $('[data-perm="can_pay"]', row).checked,
      active: !!users.find(x => x.id === Number(row.dataset.pu)).active,
    };
    try {
      await api(`/portal-users/${row.dataset.pu}`, { method: 'PUT', body });
      toast('Saved');
    } catch (er) {
      fail(er);
    }
  };
}
// Weekly grid per delivery address: rows are products, columns weekdays.
export async function paintStanding(box, c, after) {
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
      ${
        pids
          .map(
            pid => `<tr data-pid="${pid}"><td><strong>${esc(p(pid).name)}</strong><div class="muted">${money(p(pid).price)}${p(pid).min > 1 || p(pid).inc > 1 ? ` · min ${p(pid).min}, steps of ${p(pid).inc}` : ''}</div></td>
        ${WEEKDAYS.map((_, wd) => `<td class="num"><input type="number" min="0" step="${p(pid).inc}" data-wd="${wd}" value="${val(pid, wd)}" style="width:58px"></td>`).join('')}
        <td><button class="btn sm danger" data-rmrow>✕</button></td></tr>`,
          )
          .join('') || `<tr><td colspan="9" class="muted">No standing order for ${esc(places.find(x => x.id === place).label)} yet.</td></tr>`
      }
      </tbody></table></div>
      <div class="row" style="margin-top:8px"><select id="st-add"><option value="">+ Add a product…</option>${catalog
        .filter(x => !pids.includes(x.id))
        .map(x => `<option value="${x.id}">${esc(x.name)}${x.in_menu ? '' : ' (off menu)'} · ${money(x.price)}</option>`)
        .join('')}</select>
        <span class="grow"></span><button class="btn primary" id="st-save">Save standing order</button></div>`;
  };
  const collect = () =>
    $$('tr[data-pid]', box).flatMap(tr =>
      $$('[data-wd]', tr)
        .filter(i => Number(i.value) > 0)
        .map(i => ({ product_id: Number(tr.dataset.pid), weekday: Number(i.dataset.wd), qty: Number(i.value), address_id: place })),
    );
  const keep = () => {
    c.standing = [
      ...c.standing.filter(s => (s.address_id || null) !== place),
      ...collect().map(l => ({ ...l, product_name: catalog.find(x => x.id === l.product_id)?.name })),
    ];
  };
  box.onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.place !== undefined) {
      keep();
      place = b.dataset.place ? Number(b.dataset.place) : null;
      return draw();
    }
    if (b.dataset.rmrow !== undefined) {
      b.closest('tr').remove();
      keep();
      return draw();
    }
    if (b.id === 'st-save') {
      try {
        await api(`/wholesale/${c.id}/standing`, { method: 'PUT', body: { address_id: place, lines: collect() } });
        toast('Standing order saved');
        after();
      } catch (er) {
        fail(er);
      }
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
