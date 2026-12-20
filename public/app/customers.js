// Screen: Customers.
import { api } from './api.js';
import { $, DASH, esc, fail, fmtDate, money, toast, views } from './basics.js';
import { walletTopUp } from './bill-extras.js';
import { cart, freshCart, setCart } from './cart.js';
import { confirmBox, modal } from './dialogs.js';
import { loyalty } from './navigation.js';
import { openOrder } from './order-detail.js';
import { customerForm, readForm } from './payment.js';
import { badge } from './shared.js';
import { has } from './sign-in.js';

export let custQ = '';
views.customers = async main => {
  const [list, bdays] = await Promise.all([api(`/customers?q=${encodeURIComponent(custQ)}`), api('/customers/birthdays')]);
  main.innerHTML = `
    <div class="toolbar"><h1>Customers</h1><input id="cu-q" placeholder="Search…" value="${esc(custQ)}"><button class="btn primary" id="cu-new">+ New customer</button></div>
    ${bdays.length ? `<div class="card notice">🎂 Upcoming birthdays: ${bdays.map(c => `<a href="#" data-cid="${c.id}">${esc(c.name)}</a> (${c.days_until === 0 ? 'today' : `in ${c.days_until}d`})`).join(', ')}</div><div class="spacer"></div>` : ''}
    <div class="card table-wrap" style="padding:0">${
      list.length
        ? `<table><thead><tr><th>Name</th><th>Phone</th><th>Type</th><th class="num">Points</th><th class="num">Orders</th><th class="num">Lifetime</th><th class="num">Balance</th></tr></thead><tbody>
      ${list
        .map(
          c => `<tr class="click" data-cid="${c.id}"><td><strong>${esc(c.name)}</strong><div class="small muted">${esc(c.email || '')}</div></td><td>${esc(c.phone || '')}</td>
        <td>${c.type === 'wholesale' ? 'Wholesale' : 'Retail'}</td><td class="num">${c.loyalty_member ? `★ ${c.loyalty_points}` : '—'}</td><td class="num">${c.order_count}</td>
        <td class="num">${money(c.lifetime)}</td><td class="num">${c.balance > 0.009 ? `<strong>${money(c.balance)}</strong>` : '—'}</td></tr>`,
        )
        .join('')}</tbody></table>`
        : '<div class="empty">No customers yet.</div>'
    }</div>`;
  const go = () => views.customers(main);
  main.onclick = e => {
    const r = e.target.closest('[data-cid]');
    if (r) {
      e.preventDefault();
      openCustomer(Number(r.dataset.cid), go);
    }
  };
  $('#cu-new').onclick = () => editCustomer({ loyalty_member: loyalty().enabled }, go);
  let t;
  $('#cu-q').oninput = e => {
    clearTimeout(t);
    t = setTimeout(() => {
      custQ = e.target.value;
      go().then(() => {
        const i = $('#cu-q');
        i.focus();
        i.setSelectionRange(i.value.length, i.value.length);
      });
    }, 250);
  };
};
export function editCustomer(c, after) {
  const m = modal({
    title: c.id ? `Edit ${c.name}` : 'New customer',
    body: customerForm(c),
    foot: `${c.id ? '<button class="btn danger" id="ce-del">Delete</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="ce-save">Save</button>`,
  });
  $('#ce-save', m.el).onclick = async () => {
    try {
      await api(c.id ? `/customers/${c.id}` : '/customers', { method: c.id ? 'PUT' : 'POST', body: readForm(m.body) });
      m.close();
      toast('Saved');
      after?.();
    } catch (e) {
      fail(e);
    }
  };
  $('#ce-del', m.el)?.addEventListener('click', async () => {
    if (!(await confirmBox(`Delete ${c.name}? Their past orders stay, without a customer.`, 'Delete', true))) return;
    try {
      await api(`/customers/${c.id}`, { method: 'DELETE' });
      m.close();
      after?.();
    } catch (e) {
      fail(e);
    }
  });
}
export async function openCustomer(id, after) {
  let c;
  try {
    c = await api(`/customers/${id}`);
  } catch (e) {
    return fail(e);
  }
  const m = modal({
    title: c.name,
    wide: true,
    body: `<div class="grid g2">
        <div><div>${esc(c.phone || '')}</div><div>${esc(c.email || '')}</div><div class="muted">${esc(c.address || '')}</div>
          ${c.birthday ? `<div>🎂 ${esc(fmtDate(c.birthday))}</div>` : ''}${c.notes ? `<p class="muted">${esc(c.notes)}</p>` : ''}</div>
        <div class="card">${c.loyalty_member ? `<div class="kpi"><div class="v">★ ${c.loyalty_points}</div><div class="l">loyalty points</div></div>` : '<div class="muted">Not in the loyalty program</div>'}
          ${c.type === 'wholesale' ? `<div class="small">Wholesale · ${c.discount_pct}% discount</div>` : ''}
          <div class="row" style="margin-top:8px"><span class="grow">👛 Wallet <strong>${money(c.wallet_balance || 0)}</strong></span>${has('bill.wallet') ? '<button class="btn sm" id="cd-wallet">Top up</button>' : ''}</div></div>
      </div>
      ${c.locality ? `<div class="small muted">📍 ${esc(c.locality)}</div>` : ''}
      <h3 style="margin-top:16px">Orders</h3>
      ${
        c.orders.length
          ? `<table class="small"><thead><tr><th>#</th><th>Date</th><th>Items</th><th>Status</th><th class="num">Total</th></tr></thead><tbody>
        ${c.orders.map(o => `<tr class="click" data-oid="${o.id}"><td>${o.id}</td><td>${esc(fmtDate(o.pickup_date))}</td><td>${esc(o.summary || '')}</td><td>${badge(o.status)}</td><td class="num">${money(o.total)}</td></tr>`).join('')}</tbody></table>`
          : '<div class="muted">No orders yet.</div>'
      }`,
    foot: `<button class="btn" id="cd-edit">Edit</button>${DASH ? '' : `<button class="btn primary" id="cd-order">New order for ${esc(c.name.split(' ')[0])}</button>`}`,
  });
  m.el.addEventListener('click', e => {
    const r = e.target.closest('[data-oid]');
    if (r) openOrder(Number(r.dataset.oid));
  });
  $('#cd-edit', m.el).onclick = () => {
    m.close();
    editCustomer(c, after);
  };
  $('#cd-wallet', m.el)?.addEventListener('click', async () => {
    if (await walletTopUp(c)) {
      m.close();
      openCustomer(c.id, after);
    }
  });
  if ($('#cd-order', m.el))
    $('#cd-order', m.el).onclick = () => {
      m.close();
      setCart(freshCart());
      cart.mode = 'order';
      cart.customer = c;
      cart.address = c.address || '';
      location.hash = '#/pos';
    };
}
