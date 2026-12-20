// Screens: Estimates and Orders.
import { api } from './api.js';
import { $, $$, DASH, S, TYPE_LABEL, esc, fail, fmtDate, money, staff, toast, views } from './basics.js';
import { askReason, confirmBox, modal } from './dialogs.js';
import { fmtHM, fmtQty } from './item-pickers.js';
import { openOrder } from './order-detail.js';
import { depositDue, payModal, requestPayment } from './payment.js';
import { billDateTime, billNo, discLabel, fulfilLine, kotsHtml, markPrinted, money2, printHtml, printOrders, qtyCell, receiptHtml } from './printouts.js';
import { badge, balanceOf, isCake, itemLabel } from './shared.js';
import { has } from './sign-in.js';

// ---------- Estimates (R3, R36) ----------
export const ESTIMATE_KIND = { due: 'Due bill', comp: 'Complimentary' };
export const estimateRow = (l, v) => `<tr><td>${l}</td><td class="rs">: Rs.</td><td class="right">${v}</td></tr>`;
export const estimateHtml = x => `<div class="receipt bill page">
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
export function estimateDone(x) {
  const m = modal({
    title: `Estimate ${x.estimate_no} · ${money(x.total)}`,
    body: `<p>Sent to the cashier. Please give the customer this estimate.</p><p class="small muted">It isn't a bill. The tax invoice and any KOTs come when the cashier ${ESTIMATE_KIND[x.kind] ? 'accepts it' : 'collects the payment'}.</p>`,
    foot: '<button class="btn" id="ed-print">🖨 Print again</button><button class="btn primary" data-close>Next customer</button>',
  });
  $('#ed-print', m.el).onclick = () => printHtml(estimateHtml(x));
  printHtml(estimateHtml(x));
}
export const estimateVerb = x =>
  x.kind === 'comp' ? 'Accept complimentary' : x.kind === 'due' ? 'Accept due bill' : x.total > 0.009 ? `Collect ${money(x.total)}` : 'Accept';
// Payment in full, or the cashier's acceptance, makes the tax invoice and KOTs. Both print here (R37).
export async function acceptEstimate(x) {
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
  } catch (e) {
    fail(e);
    return false;
  }
}
export function openEstimate(x, after) {
  const m = modal({
    title: `Estimate ${x.estimate_no}${ESTIMATE_KIND[x.kind] ? ` · ${ESTIMATE_KIND[x.kind]}` : ''}`,
    wide: true,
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
  const act = (id, title, label, ok, path, done) =>
    $(id, m.el)?.addEventListener('click', async () => {
      const reason = await askReason(title, label, ok);
      if (!reason) return;
      try {
        await api(`/estimates/${x.id}/${path}`, { method: 'POST', body: { reason } });
        m.close();
        toast(done);
        after?.();
      } catch (e) {
        fail(e);
      }
    });
  act(
    '#es-back',
    `Return estimate ${x.estimate_no} to the biller?`,
    'What does the customer want changed?',
    'Return to biller',
    'return',
    `Sent back. ${x.taken_by || 'The biller'} finds it under held bills`,
  );
  act('#es-void', `Void estimate ${x.estimate_no}?`, "Why doesn't the customer want it?", 'Void', 'void', 'Estimate voided');
  $('#es-go', m.el)?.addEventListener('click', async () => {
    if (await acceptEstimate(x)) {
      m.close();
      after?.();
    }
  });
}
export const estimateTile = x => `<div class="await-tile" data-est="${x.id}">
    <div class="row"><strong class="grow">Estimate ${x.estimate_no}</strong><strong class="await-amt">${money(x.total)}</strong></div>
    <div class="await-who">${esc(x.customer_name || x.bill_name || 'Walk-in')}${x.taken_by ? ` <span class="small muted">· ${esc(x.taken_by)}</span>` : ''}</div>
    <div class="small muted await-items">${esc(x.items.map(i => `${fmtQty(i.qty)}× ${i.name}`).join(', '))}</div>
    <div class="small muted">${ESTIMATE_KIND[x.kind] ? `<strong>${ESTIMATE_KIND[x.kind]}</strong> · ` : ''}${esc(fmtHM(String(x.created_at || '').slice(11, 16)))}</div>
    <div class="row await-acts"><button class="btn sm" data-est-open>Open</button>${has('bill.collect') ? `<button class="btn sm primary grow" data-est-go>${estimateVerb(x)}</button>` : ''}</div>
  </div>`;
export const estimateClick = async (b, x, go) => {
  if (b.dataset.estOpen !== undefined) return openEstimate(x, go);
  if (b.dataset.estGo !== undefined && (await acceptEstimate(x))) go();
};
export function doneModal(o) {
  const isOrder = o.type !== 'sale';
  const quote = o.status === 'quote';
  const m = modal({
    title: o.cashier_pending
      ? `${isOrder ? `Order #${o.id}` : `Bill ${billNo(o)}`} sent to the cashier`
      : quote
        ? `Quote #${o.id} saved`
        : isOrder
          ? `Order #${o.id} placed`
          : o.bill_kind === 'due'
            ? `Due bill ${billNo(o)} saved`
            : o.bill_kind === 'comp'
              ? `Complimentary bill ${billNo(o)}`
              : `${o.table_label ? `Table ${o.table_label}: bill` : 'Sale'} ${billNo(o)} complete`,
    body: `<div class="done-big">${quote ? '📝' : o.bill_kind === 'due' ? '🧾' : o.bill_kind === 'comp' ? '🎁' : '✅'} ${money(o.bill_kind === 'comp' ? o.subtotal : o.total)}</div>
      <p class="c">${
        o.cashier_pending
          ? `The customer pays <strong>${money(isOrder ? depositDue(o) : balanceOf(o))}</strong> at the cashier${isOrder ? ' (deposit); the order is confirmed once it is paid' : ''}.`
          : isOrder
            ? `${esc(o.customer_name)} · ${fulfilLine(o)}<br>${
                quote
                  ? `Not on production yet — <strong>${money(depositDue(o))}</strong> deposit confirms it.`
                  : balanceOf(o) > 0.009
                    ? `Paid ${money(o.paid)} · <strong>${money(balanceOf(o))} due at pickup or delivery</strong>`
                    : 'Paid in full'
              }`
            : o.bill_kind === 'due'
              ? `${esc(o.bill_name)} · ${esc(o.bill_phone)}<br>Paid ${money(o.paid)} · <strong>${money(balanceOf(o))} still due</strong>`
              : o.bill_kind === 'comp'
                ? `Given free: ${esc(o.comp_reason)}<br>Approved by ${esc(o.override_by || '')}`
                : `Paid by ${o.payments.map(p => esc(p.method.toUpperCase())).join(' + ')}`
      }
      ${o.points_earned ? `<br>★ ${o.points_earned} loyalty points earned` : ''}
      ${o.override_note && o.bill_kind !== 'comp' ? `<br><span class="small warn-text">Manager override: ${esc(o.override_note)}</span>` : ''}</p>`,
    foot: `<button class="btn" data-print="receipt">🧾 Receipt</button>
      ${o.kots?.length ? '<button class="btn" data-print="kot">🍳 KOT</button>' : ''}
      ${isOrder ? `<button class="btn" data-print="form">📄 ${quote ? 'Quote' : 'Order form'}</button>` : ''}
      ${o.items.some(isCake) && !quote ? '<button class="btn" data-print="deco">🎂 Deco ticket</button>' : ''}
      ${isOrder && balanceOf(o) > 0.009 ? `<button class="btn" id="dm-request">📲 Request ${quote ? 'deposit' : 'payment'}</button>` : ''}
      <button class="btn primary" data-close>Next customer</button>`,
  });
  $$('[data-print]', m.el).forEach(b => (b.onclick = () => printOrders([o.id], b.dataset.print)));
  // The bill and its KOTs print one after the other. A table's KOTs went out round by round, so only its bill.
  if (S.settings.kot_auto_print !== '0' && (o.tab_id || o.kots?.length)) {
    printHtml(receiptHtml(o) + (o.tab_id ? '' : kotsHtml(o)));
    markPrinted([o.id]);
  }
  $('#dm-request', m.el)?.addEventListener('click', () => {
    m.close();
    requestPayment(o);
  });
}
// ---------- View: Orders ----------
export let ordState = { scope: 'open', type: '', from: '', to: '', q: '' };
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
      <div class="tabs">${[
        ['open', 'Open & ready'],
        ['due', 'Dues'],
        ['quote', 'Quotes'],
        ['fulfilled', 'Fulfilled'],
        ['cancelled', 'Cancelled'],
        ['all', 'All'],
      ]
        .map(([k, l]) => `<button class="tab ${ordState.scope === k ? 'active' : ''}" data-scope="${k}">${l}</button>`)
        .join('')}</div>
      <select id="or-type"><option value="">All types</option>${Object.entries(TYPE_LABEL)
        .map(([k, l]) => `<option value="${k}" ${ordState.type === k ? 'selected' : ''}>${l}</option>`)
        .join('')}</select>
      <label class="small muted">Due from <input type="date" id="or-from" value="${ordState.from}"></label>
      <label class="small muted">to <input type="date" id="or-to" value="${ordState.to}"></label>
      <input id="or-q" class="grow" placeholder="Search name, phone, order #" value="${esc(ordState.q)}">
    </div>
    <div class="toolbar small" id="or-bulk" style="display:none"><span id="or-count"></span>
      <button class="btn sm" data-bulk="packing">📦 Packing slips</button><button class="btn sm" data-bulk="deco">🎂 Deco tickets</button><button class="btn sm" data-bulk="form">📄 Order forms</button></div>
    <div class="card table-wrap" style="padding:0">${
      list.length
        ? `<table><thead><tr>
      <th style="width:30px"><input type="checkbox" id="or-all"></th><th>#</th><th>Due</th><th>Customer</th><th>Items</th><th>Status</th><th class="num">Total</th><th class="num">Balance</th></tr></thead><tbody>
      ${list
        .map(
          o => `<tr class="click" data-id="${o.id}">
        <td><input type="checkbox" class="or-pick" value="${o.id}"></td>
        <td>${o.id}<div class="small muted">${TYPE_LABEL[o.type]}${o.bill_kind === 'due' ? ' · 🧾 Due' : o.bill_kind === 'comp' ? ' · 🎁 Comp' : ''}</div></td>
        <td>${esc(fmtDate(o.pickup_date))}<div class="small muted">${esc(fmtHM(o.pickup_window))} ${o.fulfillment === 'delivery' ? '🚚' : ''}</div></td>
        <td>${esc(o.customer_name || 'Walk-in')}<div class="small muted">${esc(o.customer_phone || '')}</div></td>
        <td class="small">${o.custom_count ? '🎂 ' : ''}${esc(o.summary || '')}</td>
        <td>${badge(o.status)}${o.storage_spot ? `<div class="small">📍 ${esc(o.storage_spot)}</div>` : ''}</td>
        <td class="num">${money(o.total)}</td>
        <td class="num">${balanceOf(o) > 0.009 && o.status !== 'cancelled' ? `<strong>${money(balanceOf(o))}</strong>` : '—'}</td></tr>`,
        )
        .join('')}
      </tbody></table>`
        : '<div class="empty">No orders found.</div>'
    }</div>`;

  const go = () => views.orders(main);
  const picked = () => $$('.or-pick:checked', main).map(i => Number(i.value));
  const paintBulk = () => {
    const n = picked().length;
    $('#or-bulk').style.display = n ? '' : 'none';
    $('#or-count').textContent = `${n} selected`;
  };
  main.onclick = e => {
    if (e.target.matches('input[type=checkbox]')) {
      if (e.target.id === 'or-all') $$('.or-pick', main).forEach(i => (i.checked = e.target.checked));
      return paintBulk();
    }
    const b = e.target.closest('[data-scope],[data-bulk]');
    if (b?.dataset.scope) {
      ordState.scope = b.dataset.scope;
      return go();
    }
    if (b?.dataset.bulk) return printOrders(picked(), b.dataset.bulk);
    const tr = e.target.closest('tr[data-id]');
    if (tr) openOrder(Number(tr.dataset.id), go);
  };
  $('#or-type').onchange = e => {
    ordState.type = e.target.value;
    go();
  };
  $('#or-from').onchange = e => {
    ordState.from = e.target.value;
    go();
  };
  $('#or-to').onchange = e => {
    ordState.to = e.target.value;
    go();
  };
  let t;
  $('#or-q').oninput = e => {
    clearTimeout(t);
    t = setTimeout(() => {
      ordState.q = e.target.value;
      go().then(() => {
        const i = $('#or-q');
        i.focus();
        i.setSelectionRange(i.value.length, i.value.length);
      });
    }, 300);
  };
};
