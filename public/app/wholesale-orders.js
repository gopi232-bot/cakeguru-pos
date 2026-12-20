// Wholesale: orders, invoices, menus and money.
import { api } from './api.js';
import { $, $$, S, addDays, esc, fail, fmtDate, money, round2, staff, toast, todayStr } from './basics.js';
import { confirmBox, modal, withOverride } from './dialogs.js';
import { openOrder } from './order-detail.js';
import { billNo, printHtml, printOrders, shopHead } from './printouts.js';
import { badge, balanceOf } from './shared.js';
import { INVOICE_STATE, PAY_METHODS, lockInfoText, lockLabel } from './wholesale.js';

// ----- Orders tab -----
export let wsOrdState = { from: todayStr(), to: addDays(todayStr(), 7), scope: 'open' };
export async function wholesaleOrders(main, head) {
  const qs = new URLSearchParams({ type: 'wholesale', date_field: 'pickup', from: wsOrdState.from, to: wsOrdState.to });
  if (wsOrdState.scope === 'open') qs.set('open', '1');
  const list = (await api(`/orders?${qs}`)).sort((a, b) => a.pickup_date.localeCompare(b.pickup_date) || a.id - b.id);
  main.innerHTML = `${head}
    <div class="toolbar"><div class="tabs">${[
      ['open', 'To deliver'],
      ['all', 'All'],
    ]
      .map(([k, l]) => `<button class="tab ${wsOrdState.scope === k ? 'active' : ''}" data-scope="${k}">${l}</button>`)
      .join('')}</div>
      <label class="small muted">From <input type="date" id="wo-from" value="${wsOrdState.from}"></label><label class="small muted">to <input type="date" id="wo-to" value="${wsOrdState.to}"></label>
      <span class="grow"></span><button class="btn" id="wo-gen">Generate standing orders now</button><button class="btn primary" id="wo-new">+ Wholesale order</button></div>
    <div class="toolbar small" id="wo-bulk" style="display:none"><span id="wo-count"></span>
      <button class="btn sm" data-bulk="deliver">✅ Mark delivered</button><button class="btn sm" data-bulk="packing">📦 Packing slips</button><button class="btn sm" data-bulk="invoice">🧾 Invoices</button></div>
    <div class="card table-wrap" style="padding:0">${
      list.length
        ? `<table><thead><tr><th style="width:30px"><input type="checkbox" id="wo-all"></th><th>#</th><th>Delivery</th><th>Account</th><th>Items</th><th>Status</th><th class="num">Total</th><th></th></tr></thead><tbody>
      ${list
        .map(
          o => `<tr data-id="${o.id}"><td><input type="checkbox" class="wo-pick" value="${o.id}"></td><td class="click" data-open>${o.id}</td>
        <td>${esc(fmtDate(o.pickup_date))}${lockInfoText(o.pickup_date)}<div class="small muted">${esc(o.delivery_address || 'Pickup')}</div></td>
        <td>${esc(o.customer_name)}</td><td class="small">${esc(o.summary || '')}</td><td>${badge(o.status)}</td><td class="num">${money(o.total)}</td>
        <td class="right">${['open', 'ready'].includes(o.status) ? '<button class="btn sm" data-edit>Edit</button>' : ''}</td></tr>`,
        )
        .join('')}</tbody></table>`
        : '<div class="empty">No wholesale orders in this range.</div>'
    }</div>`;
  const go = () => wholesaleOrders(main, head);
  const picked = () => $$('.wo-pick:checked', main).map(i => Number(i.value));
  const paintBulk = () => {
    const n = picked().length;
    $('#wo-bulk').style.display = n ? '' : 'none';
    $('#wo-count').textContent = `${n} selected`;
  };
  main.onclick = async e => {
    if (e.target.matches('input[type=checkbox]')) {
      if (e.target.id === 'wo-all') $$('.wo-pick', main).forEach(i => (i.checked = e.target.checked));
      return paintBulk();
    }
    const b = e.target.closest('button, [data-open]');
    if (!b) return;
    const row = e.target.closest('tr[data-id]');
    if (b.dataset.scope) {
      wsOrdState.scope = b.dataset.scope;
      return go();
    }
    if (b.dataset.open !== undefined) return openOrder(Number(row.dataset.id), go);
    if (b.dataset.edit !== undefined) {
      if (await editWholesaleItems(Number(row.dataset.id))) go();
      return;
    }
    if (b.dataset.bulk === 'deliver') {
      const ids = picked().filter(i => ['open', 'ready'].includes(list.find(o => o.id === i)?.status));
      if (!ids.length || !(await confirmBox(`Mark ${ids.length} order${ids.length > 1 ? 's' : ''} delivered? They become invoices.`, 'Mark delivered'))) return;
      for (const oid of ids) {
        try {
          await api(`/orders/${oid}/fulfill`, { method: 'POST', body: { taken_by: staff() } });
        } catch (er) {
          fail(er);
        }
      }
      toast(`${ids.length} delivered`);
      return go();
    }
    if (b.dataset.bulk) return printOrders(picked(), b.dataset.bulk);
  };
  $('#wo-from').onchange = e => {
    wsOrdState.from = e.target.value;
    go();
  };
  $('#wo-to').onchange = e => {
    wsOrdState.to = e.target.value;
    go();
  };
  $('#wo-new').onclick = () => newWholesaleOrder(null, go);
  $('#wo-gen').onclick = async () => {
    try {
      let n = 0;
      for (let i = 0; i <= Number(S.settings.wholesale_lead_days || 0); i++)
        n += (await api('/wholesale/generate', { method: 'POST', body: { date: addDays(todayStr(), i) } })).created;
      toast(n ? `${n} orders created` : 'Everything is already generated');
      go();
    } catch (er) {
      fail(er);
    }
  };
}
// ----- Invoices tab -----
export let wsInvState = { status: 'unpaid' };
export async function wholesaleInvoices(main, head) {
  const list = await api(`/wholesale/invoices?status=${wsInvState.status}`);
  const total = round2(list.reduce((s, i) => s + i.balance, 0));
  main.innerHTML = `${head}
    <div class="toolbar"><div class="tabs">${[
      ['unpaid', 'Unpaid'],
      ['overdue', 'Overdue'],
      ['paid', 'Paid'],
      ['all', 'All'],
    ]
      .map(([k, l]) => `<button class="tab ${wsInvState.status === k ? 'active' : ''}" data-st="${k}">${l}</button>`)
      .join('')}</div>
      <span class="grow muted small">${list.length} invoice${list.length === 1 ? '' : 's'}${total > 0.009 ? ` · ${money(total)} outstanding` : ''}</span>
      <button class="btn" id="iv-print">🖨 Print selected</button></div>
    <div class="card table-wrap" style="padding:0">${
      list.length
        ? `<table><thead><tr><th style="width:30px"><input type="checkbox" id="iv-all"></th><th>#</th><th>Account</th><th>Delivered</th><th>Due</th><th class="num">Total</th><th class="num">Balance</th><th></th></tr></thead><tbody>
      ${list
        .map(
          i => `<tr class="click" data-id="${i.id}" data-acc="${i.customer_id}"><td><input type="checkbox" class="iv-pick" value="${i.id}"></td><td>${i.id}</td><td>${esc(i.customer_name)}</td>
        <td>${esc(fmtDate(i.delivered_on || i.pickup_date))}</td><td>${esc(fmtDate(i.due_date))}</td><td class="num">${money(i.total)}</td>
        <td class="num">${i.balance > 0.009 ? money(i.balance) : '—'}</td><td>${INVOICE_STATE[i.state]}</td></tr>`,
        )
        .join('')}</tbody></table>`
        : '<div class="empty">No invoices here.</div>'
    }</div>`;
  main.onclick = e => {
    if (e.target.matches('input[type=checkbox]')) {
      if (e.target.id === 'iv-all') $$('.iv-pick', main).forEach(i => (i.checked = e.target.checked));
      return;
    }
    const b = e.target.closest('[data-st]');
    if (b) {
      wsInvState.status = b.dataset.st;
      return wholesaleInvoices(main, head);
    }
    const r = e.target.closest('tr[data-id]');
    if (r) openOrder(Number(r.dataset.id), () => wholesaleInvoices(main, head));
  };
  $('#iv-print').onclick = () => {
    const ids = $$('.iv-pick:checked', main).map(i => Number(i.value));
    ids.length ? printOrders(ids, 'invoice') : toast('Tick the invoices to print', true);
  };
}
// ----- Menus tab -----
export async function wholesaleMenus(main, head) {
  const [menus, accounts, products] = await Promise.all([api('/wholesale-menus'), api('/customers?type=wholesale'), api('/products?all=1')]);
  const standard = products.filter(p => p.kind === 'standard');
  main.innerHTML = `${head}
    <div class="toolbar"><span class="muted small grow">A menu price is what the account pays. Leave the price empty to charge retail minus the account’s discount. If an account has two menus with the same item, the lower price wins.</span>
      <input id="mn-name" placeholder="New menu name"><button class="btn primary" id="mn-add">+ New menu</button></div>
    ${
      menus
        .map(
          m => `<div class="card menu-card" data-menu="${m.id}">
      <div class="row"><input class="mn-title" value="${esc(m.name)}"><span class="grow"></span><button class="btn sm danger" data-mdel>Delete menu</button><button class="btn sm primary" data-msave>Save menu</button></div>
      <div class="small muted" style="margin-top:8px">Accounts</div>
      <div class="chips">${accounts.map(a => `<label class="check chip"><input type="checkbox" data-macc="${a.id}" ${m.customer_ids.includes(a.id) ? 'checked' : ''}> ${esc(a.name)}</label>`).join('') || '<span class="muted small">No wholesale accounts</span>'}</div>
      <table class="small" style="margin-top:8px"><thead><tr><th>Product</th><th class="num">Retail</th><th class="num">Menu price</th><th></th></tr></thead><tbody>
        ${m.items
          .map(
            i => `<tr data-mi="${i.product_id}"><td>${esc(i.name)}${i.wholesale_only ? ' <span class="badge">Wholesale only</span>' : ''}</td><td class="num">${money(i.retail)}</td>
          <td class="num"><input class="mi-price" type="number" min="0" step="0.5" value="${i.price ?? ''}" placeholder="retail − %" style="width:100px"></td>
          <td class="right"><button class="btn sm danger" data-mirm>✕</button></td></tr>`,
          )
          .join('')}</tbody></table>
      <div class="row" style="margin-top:8px"><select class="mi-add"><option value="">+ Add a product…</option>${standard
        .filter(p => !m.items.some(i => i.product_id === p.id))
        .map(p => `<option value="${p.id}">${esc(p.name)} · ${money(p.price)}</option>`)
        .join('')}</select></div>
    </div><div class="spacer"></div>`,
        )
        .join('') || '<div class="empty card">No menus yet.</div>'
    }`;
  const go = () => wholesaleMenus(main, head);
  main.onchange = e => {
    if (!e.target.matches('.mi-add') || !e.target.value) return;
    const card = e.target.closest('[data-menu]');
    const p = standard.find(x => x.id === Number(e.target.value));
    $('tbody', card).insertAdjacentHTML(
      'beforeend',
      `<tr data-mi="${p.id}"><td>${esc(p.name)}</td><td class="num">${money(p.price)}</td>
      <td class="num"><input class="mi-price" type="number" min="0" step="0.5" placeholder="retail − %" style="width:100px"></td><td class="right"><button class="btn sm danger" data-mirm>✕</button></td></tr>`,
    );
    e.target.querySelector(`option[value="${p.id}"]`).remove();
    e.target.value = '';
  };
  main.onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    const card = b.closest('[data-menu]');
    try {
      if (b.id === 'mn-add') {
        await api('/wholesale-menus', { method: 'POST', body: { name: $('#mn-name').value } });
        return go();
      }
      if (b.dataset.mirm !== undefined) {
        b.closest('tr').remove();
        return;
      }
      if (b.dataset.mdel !== undefined) {
        if (!(await confirmBox('Delete this menu? Accounts on it fall back to retail minus their discount.', 'Delete', true))) return;
        await api(`/wholesale-menus/${card.dataset.menu}`, { method: 'DELETE' });
        return go();
      }
      if (b.dataset.msave !== undefined) {
        await api(`/wholesale-menus/${card.dataset.menu}`, {
          method: 'PUT',
          body: {
            name: $('.mn-title', card).value,
            items: $$('tr[data-mi]', card).map(tr => ({ product_id: Number(tr.dataset.mi), price: $('.mi-price', tr).value })),
            customer_ids: $$('[data-macc]:checked', card).map(i => Number(i.dataset.macc)),
          },
        });
        toast('Menu saved');
        return go();
      }
    } catch (er) {
      fail(er);
    }
  };
}
// ----- Order entry & editing -----
// Quantity grid over the account's catalog. Returns [{product_id, qty}] or null.
export function qtyGridHtml(catalog, current = new Map()) {
  return `<input class="qg-search" placeholder="Search products…" style="width:100%;margin-bottom:8px">
    <div class="qty-grid">${catalog
      .map(
        p => `<div class="qg-row ${current.get(p.id) ? 'sel' : ''}" data-pid="${p.id}" data-name="${esc(p.name.toLowerCase())}">
      <span class="grow"><strong>${esc(p.name)}</strong>${p.in_menu ? '' : ' <span class="muted small">(off menu)</span>'}${p.wholesale_only ? ' <span class="badge">W/S only</span>' : ''}
        <div class="small muted">${money(p.price)}${p.min > 1 || p.inc > 1 ? ` · min ${p.min}, steps of ${p.inc}` : ''}</div></span>
      <input type="number" min="0" step="${p.inc}" value="${current.get(p.id) || ''}" placeholder="0" data-min="${p.min}" data-inc="${p.inc}" data-price="${p.price}">
    </div>`,
      )
      .join('')}</div>`;
}
export function bindQtyGrid(root, onChange) {
  $('.qg-search', root).addEventListener('input', e => {
    const q = e.target.value.toLowerCase();
    $$('.qg-row', root).forEach(r => (r.style.display = !q || r.dataset.name.includes(q) ? '' : 'none'));
  });
  root.addEventListener('input', e => {
    if (!e.target.matches('.qg-row input')) return;
    const i = e.target,
      n = Number(i.value) || 0,
      min = Number(i.dataset.min),
      inc = Number(i.dataset.inc);
    i.closest('.qg-row').classList.toggle('sel', n > 0);
    i.classList.toggle('bad', n > 0 && (n < min || (n - min) % inc !== 0));
    onChange?.();
  });
}
export const qtyGridItems = root =>
  $$('.qg-row input', root)
    .filter(i => Number(i.value) > 0)
    .map(i => ({ product_id: Number(i.closest('.qg-row').dataset.pid), qty: Number(i.value), price: Number(i.dataset.price) }));
export async function newWholesaleOrder(accountId, after) {
  const accounts = (await api('/wholesale/accounts')).filter(a => !a.suspended);
  if (!accounts.length) return toast('Add an active wholesale account first', true);
  let acc = accounts.find(a => a.id === accountId) || accounts[0];
  const m = modal({
    title: 'Wholesale order',
    xl: true,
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
    $('#wn-total', m.el).innerHTML =
      `<strong>${money(sub)}</strong> <span class="muted small">+ tax${addr?.delivery_charge ? ` + ${money(addr.delivery_charge)} delivery` : ''} · ${items.length} item${items.length === 1 ? '' : 's'}</span>`;
  };
  const load = async () => {
    [account] = await Promise.all([api(`/customers/${acc.id}`)]);
    const catalog = await api(`/wholesale/${acc.id}/catalog`);
    $('#wn-addr', m.el).innerHTML =
      account.addresses.map(a => `<option value="${a.id}">${esc(a.label)} · ${esc(a.address)}</option>`).join('') ||
      '<option value="">Pickup (no address on file)</option>';
    $('#wn-grid', m.el).innerHTML = qtyGridHtml(catalog);
    bindQtyGrid($('#wn-grid', m.el), total);
    total();
  };
  $('#wn-acc', m.el).onchange = e => {
    acc = accounts.find(a => a.id === Number(e.target.value));
    load().catch(fail);
  };
  $('#wn-addr', m.el).onchange = total;
  $('#wn-save', m.el).onclick = async () => {
    const items = qtyGridItems(m.el);
    if (!items.length) return toast('Enter at least one quantity', true);
    try {
      const o = await withOverride(pin =>
        api('/orders', {
          method: 'POST',
          body: {
            type: 'wholesale',
            customer_id: acc.id,
            address_id: Number($('#wn-addr', m.el).value) || null,
            pickup_date: $('#wn-date', m.el).value,
            notes: $('#wn-notes', m.el).value,
            items: items.map(i => ({ product_id: i.product_id, qty: i.qty, unit_price: 0 })),
            taken_by: staff(),
            override_pin: pin,
          },
        }),
      );
      if (!o) return;
      m.close();
      toast(`Wholesale order #${o.id} placed · ${money(o.total)}`);
      after?.();
    } catch (er) {
      fail(er);
    }
  };
  await load();
}
export async function editWholesaleItems(orderId) {
  const o = await api(`/orders/${orderId}`);
  const catalog = await api(`/wholesale/${o.customer_id}/catalog`);
  const current = new Map(o.items.map(i => [i.product_id, i.qty]));
  // Items on the order that aren't in the catalog any more still need a row.
  for (const i of o.items)
    if (!catalog.some(p => p.id === i.product_id)) catalog.unshift({ id: i.product_id, name: i.name, price: i.unit_price, min: 1, inc: 1, in_menu: false });
  return new Promise(resolve => {
    let saved = false;
    const m = modal({
      title: `Edit #${o.id} · ${o.customer_name} · ${fmtDate(o.pickup_date)}`,
      xl: true,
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
        saved = true;
        m.close();
        toast(`#${o.id} updated · ${money(done.total)}`);
      } catch (er) {
        fail(er);
      }
    };
  });
}
// ----- Money: payments, credits, statements -----
export function receivePayment(c, preselected = []) {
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
        const r = await api(`/wholesale/${c.id}/payments`, {
          method: 'POST',
          body: {
            amount: Number($('#rp-amt', m.el).value) || 0,
            method: $('#rp-method', m.el).value,
            note: $('#rp-note', m.el).value,
            use_credit: !!$('#rp-credit', m.el)?.checked,
            order_ids: preselected,
            taken_by: staff(),
          },
        });
        const paidInv = [...new Set(r.applied.map(a => a.order_id))];
        toast(
          `Applied to ${paidInv.length} invoice${paidInv.length === 1 ? '' : 's'}${r.leftover_credit ? ` · ${money(r.leftover_credit)} kept as credit` : ''}`,
        );
        done = true;
        m.close();
      } catch (er) {
        fail(er);
      }
    };
    setTimeout(() => $('#rp-amt', m.el).focus(), 30);
  });
}
export function addCredit(c, invoices, invoiceId) {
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
        await api(`/wholesale/${c.id}/credits`, {
          method: 'POST',
          body: {
            amount: Number($('#cr-amt', m.el).value),
            reason: $('#cr-reason', m.el).value,
            order_id: Number($('#cr-inv', m.el).value) || null,
            taken_by: staff(),
          },
        });
        toast('Credit added');
        done = true;
        m.close();
      } catch (er) {
        fail(er);
      }
    };
  });
}
export async function statementModal(c) {
  const t = todayStr();
  let from = `${t.slice(0, 8)}01`,
    to = t;
  const m = modal({
    title: `Statement · ${c.name}`,
    wide: true,
    body: '<div id="sm-body"></div>',
    foot: `<label class="small muted">From <input type="date" id="sm-from" value="${from}"></label><label class="small muted">to <input type="date" id="sm-to" value="${to}"></label>
      <span class="grow"></span><button class="btn primary" id="sm-print">🖨 Print / PDF</button>`,
  });
  let st;
  const load = async () => {
    st = await api(`/wholesale/${c.id}/statement?from=${from}&to=${to}`);
    $('#sm-body', m.el).innerHTML = statementHtml(st, false);
  };
  $('#sm-from', m.el).onchange = e => {
    from = e.target.value;
    load().catch(fail);
  };
  $('#sm-to', m.el).onchange = e => {
    to = e.target.value;
    load().catch(fail);
  };
  $('#sm-print', m.el).onclick = () => printHtml(statementHtml(st, true));
  await load();
}
export function statementHtml(st, print) {
  const c = st.customer;
  return `<div class="${print ? 'doc page' : ''}">
    ${
      print
        ? `<div class="doc-head">${shopHead()}<div class="doc-meta"><div class="doc-title">STATEMENT</div><div>${esc(fmtDate(st.from))} – ${esc(fmtDate(st.to))}</div></div></div>
      <div class="doc-cust"><strong>${esc(c.name)}</strong>${c.billing_email ? ` · ${esc(c.billing_email)}` : ''}${c.tax_exempt_no ? `<div>Tax exempt no. ${esc(c.tax_exempt_no)}</div>` : ''}</div>`
        : ''
    }
    <table class="doc-items"><thead><tr><th>Date</th><th>Details</th><th class="num">Amount</th><th class="num">Balance</th></tr></thead><tbody>
      <tr><td>${esc(fmtDate(st.from))}</td><td><em>Opening balance</em></td><td></td><td class="num">${money(st.opening)}</td></tr>
      ${st.lines.map(l => `<tr><td>${esc(fmtDate(l.date))}</td><td>${esc(l.description)}</td><td class="num">${money(l.amount)}</td><td class="num">${money(l.balance)}</td></tr>`).join('')}
      <tr><td>${esc(fmtDate(st.to))}</td><td><strong>Closing balance</strong></td><td></td><td class="num"><strong>${st.closing < 0 ? `${money(-st.closing)} in credit` : money(st.closing)}</strong></td></tr>
    </tbody></table>
    ${
      st.unpaid.length
        ? `<h3 style="margin-top:14px">Unpaid invoices</h3><table class="doc-items"><thead><tr><th>Invoice</th><th>Delivered</th><th>Due</th><th class="num">Balance</th><th></th></tr></thead><tbody>
      ${st.unpaid.map(i => `<tr><td>#${i.id}</td><td>${esc(fmtDate(i.delivered_on || i.pickup_date))}</td><td>${esc(fmtDate(i.due_date))}</td><td class="num">${money(i.balance)}</td><td>${i.state === 'overdue' ? '<strong>OVERDUE</strong>' : ''}</td></tr>`).join('')}</tbody></table>`
        : ''
    }
    ${st.credit > 0.009 ? `<p>Credit on account: <strong>${money(st.credit)}</strong></p>` : ''}
    <p class="small muted">Payment terms: ${st.terms_days} days.${S.settings.upi_id ? ` UPI: ${esc(S.settings.upi_id)}` : ''}</p>
  </div>`;
}
export function invoiceHtml(o) {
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
