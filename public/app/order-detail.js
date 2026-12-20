// One order opened up, and settling a cake.
import { api } from './api.js';
import { $, $$, DASH, S, TYPE_LABEL, esc, fail, fmtDate, fmtDateTime, money, seenPaid, staff, toast, todayStr } from './basics.js';
import { auditModal, einvoiceModal, feedbackModal, orderExtrasHtml, payMethodModal, returnModal, waiveModal } from './bill-extras.js';
import { askManager, confirmBox, modal, withOverride } from './dialogs.js';
import { cakePhotos, fmtHM, fmtQty, fmtWhen, stageBadge } from './item-pickers.js';
import { spots, windows } from './navigation.js';
import { estimateRow } from './orders.js';
import { depositDue, payModal, requestPayment, showRequest } from './payment.js';
import { printKots } from './pos-tables.js';
import { WA_LABEL } from './pos.js';
import { billDateTime, collectAdvance, collectBill, discLabel, fulfilLine, kotNos, money2, printHtml, printOrders, qtyCell, totalsTable } from './printouts.js';
import { badge, balanceOf, cakeSpecLines, isCake, payBadge, voicePlayers } from './shared.js';
import { can, cashierOnly, codeOff, has, orderCode } from './sign-in.js';
import { editWholesaleItems } from './wholesale-orders.js';

// ---------- Cake settlement ----------
// R27: the kitchen has prepared the cake. Its actual weight per flavour and the add-ons put on in the kitchen make the
// final bill, which goes to the cashier. Nothing else changes; the booked rate per kg stays and payments stay.
export const settlementSlipHtml = o => `<div class="receipt bill page">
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
export function settlementDone(o) {
  if (o.status === 'fulfilled') {
    toast(`Nothing left to pay. Order #${o.id} is completed`);
    printOrders([o.id], 'receipt');
    return;
  }
  const left = balanceOf(o);
  const m = modal({
    title: `Final bill ${money(o.total)} · #${o.id}`,
    body:
      o.refund_due > 0.009
        ? `<p>The advance is more than the final bill. The cashier gives back <strong>${money(o.refund_due)}</strong>.</p>`
        : left > 0.009
          ? `<p>Sent to the cashier to collect <strong>${money(left)}</strong>. Please give the customer this slip.</p><p class="small muted">The tax invoice comes when the cashier collects the payment.</p>`
          : '<p>Nothing left to pay. The rider takes this delivery from Dispatch.</p>',
    foot: '<button class="btn" id="sd-print">🖨 Print again</button><button class="btn primary" data-close>Done</button>',
  });
  $('#sd-print', m.el).onclick = () => printHtml(settlementSlipHtml(o));
  printHtml(settlementSlipHtml(o));
}
export async function settleCake(o) {
  const cake = o.items.find(i => i.details?.kind === 'cake' && i.details.flavours);
  let menu;
  try {
    menu = await api('/cake-menu');
  } catch (e) {
    fail(e);
    return false;
  }
  const d = cake.details,
    added = [];
  const kept = o.items.filter(i => i.details?.kind === 'cake_addon');
  return new Promise(resolve => {
    let done = false,
      timer = null,
      seq = 0;
    const m = modal({
      title: `Settlement · #${o.id} · ${o.customer_name || ''}`,
      wide: true,
      onClose: () => {
        clearTimeout(timer);
        if (!done) resolve(false);
      },
      body: `${o.prepared_photo ? `<div class="photos"><a href="${esc(o.prepared_photo)}" target="_blank" rel="noopener" class="photo"><img src="${esc(o.prepared_photo)}" alt="Finished cake"></a></div>` : ''}
        <p class="small muted">Only the weight and new add-ons change. Rates, design, guest, dates and payments stay as booked.</p>
        <table class="table"><tr><th>Flavour</th><th>Booked</th><th style="width:130px">Final</th><th class="num">Rate</th><th class="num">Amount</th></tr>
        ${d.flavours.map((f, i) => `<tr><td>${esc(f.name)}</td><td>${fmtQty(d.booked_weight != null && d.flavours.length === 1 ? d.booked_weight : f.qty)} ${esc(f.uom)}</td><td><input type="number" min="0.001" step="0.001" inputmode="decimal" data-w="${i}" value="${f.qty}" aria-label="Final quantity of ${esc(f.name)}"></td><td class="num">${money(f.price)}</td><td class="num" data-amt="${i}"></td></tr>`).join('')}</table>
        <h3>Add-ons</h3>${kept.length ? `<ul class="small">${kept.map(i => `<li>${esc(i.name)} × ${fmtQty(i.qty)}${i.details.charge === 'per_unit' ? ' (follows the weight)' : ''} · ${money(i.line_total)}</li>`).join('')}</ul>` : '<p class="small muted">None yet.</p>'}
        <div id="st-added"></div>
        <div class="row"><select id="st-addon" class="grow"><option value="">Add an add-on used in the kitchen…</option>${menu.addons.map(a => `<option value="${a.id}">${esc(a.name)} · ${a.charge === 'dynamic' ? 'price at order' : `${money(a.price)}${a.charge === 'per_unit' ? ` per ${esc(a.unit || 'kg')}` : ''}`}</option>`).join('')}</select></div>
        ${
          o.paid > 0 && has('bill.collect')
            ? `<label class="field">If the advance is more than the final bill, return the difference by<select id="st-refund">${[
                ['cash', 'Cash'],
                ['upi', 'UPI'],
                ['card', 'Card'],
                ['bank', 'Bank'],
              ]
                .map(([k, l]) => `<option value="${k}">${l}</option>`)
                .join('')}</select></label>`
            : ''
        }
        <div class="spacer"></div><h3>Final bill</h3><div id="st-sum" class="small muted">Working it out…</div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="st-save" disabled>Send to cashier</button>',
    });
    const weights = () => $$('[data-w]', m.el).map(x => Number(x.value));
    const body = () => ({
      weights: weights(),
      taken_by: staff(),
      addons: added.map(a => ({ addon_id: a.addon_id, qty: a.charge === 'per_unit' ? undefined : a.qty, price: a.charge === 'dynamic' ? a.price : undefined })),
    });
    // The server works out the bill, so what the biller sees is what the cashier gets.
    const preview = async () => {
      const mine = ++seq,
        save = $('#st-save', m.el),
        sum = $('#st-sum', m.el);
      save.disabled = true;
      try {
        const p = await api(`/cake-orders/${o.id}/settle`, { method: 'POST', body: { ...body(), preview: true } });
        if (mine !== seq) return;
        const row = (l, v, cls = '') => `<tr class="${cls}"><td>${l}</td><td class="num">${v}</td></tr>`;
        sum.className = '';
        sum.innerHTML = `<table class="table">${row('Sub total', money(p.subtotal))}${p.discount ? row('Discount', `−${money(p.discount)}`) : ''}${p.tax ? row(p.tax_inclusive ? 'Includes GST' : 'GST', money(p.tax)) : ''}${p.delivery_charge ? row('Delivery', money(p.delivery_charge)) : ''}${Math.abs(p.round_off) >= 0.005 ? row('Round off', `${p.round_off > 0 ? '+' : '−'}${money(Math.abs(p.round_off))}`) : ''}
          <tr><td><strong>Final bill</strong></td><td class="num"><strong>${money(p.total)}</strong></td></tr>${row('Advance paid', `−${money(p.paid)}`)}
          <tr><td><strong>${p.refund > 0.009 ? 'Cashier gives back' : 'Cashier collects'}</strong></td><td class="num"><strong>${money(p.refund > 0.009 ? p.refund : p.balance)}</strong></td></tr></table>`;
        save.textContent =
          p.balance > 0.009
            ? `Send ${money(p.balance)} to cashier`
            : p.refund > 0.009
              ? has('bill.collect')
                ? 'Give back and finish'
                : 'Send to cashier'
              : 'Finish';
        save.disabled = false;
      } catch (e) {
        if (mine !== seq) return;
        sum.className = 'small warn-text';
        sum.textContent = e.message;
      }
    };
    const paint = () => {
      weights().forEach((q, i) => {
        $(`[data-amt="${i}"]`, m.el).textContent = money(q * d.flavours[i].price);
      });
      $('#st-added', m.el).innerHTML = added
        .map(
          (a, i) => `<div class="row" data-ai="${i}"><span class="grow">${esc(a.name)}</span>
        ${a.charge === 'per_unit' ? `<span class="small muted">× final weight</span>` : `<input type="number" min="1" step="1" style="width:80px" data-aq value="${a.qty}" aria-label="Quantity of ${esc(a.name)}">`}
        ${a.charge === 'dynamic' ? `<input type="number" min="0" step="1" style="width:100px" placeholder="Price" data-ap value="${a.price || ''}" aria-label="Price of ${esc(a.name)}">` : `<span>${money(a.price)}</span>`}
        <button class="btn sm danger" data-arm aria-label="Remove ${esc(a.name)}">×</button></div>`,
        )
        .join('');
      preview();
    };
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(preview, 300);
    };
    m.el.addEventListener('input', e => {
      const row = e.target.closest('[data-ai]');
      if (row) {
        const a = added[Number(row.dataset.ai)];
        if (e.target.matches('[data-aq]')) a.qty = Number(e.target.value);
        if (e.target.matches('[data-ap]')) a.price = Number(e.target.value);
        return later();
      }
      if (e.target.matches('[data-w]')) {
        weights().forEach((q, i) => {
          $(`[data-amt="${i}"]`, m.el).textContent = money(q * d.flavours[i].price);
        });
        later();
      }
    });
    m.el.addEventListener('click', e => {
      const rm = e.target.closest('[data-arm]');
      if (rm) {
        added.splice(Number(rm.closest('[data-ai]').dataset.ai), 1);
        paint();
      }
    });
    $('#st-addon', m.el).onchange = e => {
      const a = menu.addons.find(x => x.id === Number(e.target.value));
      e.target.value = '';
      if (a) {
        added.push({ addon_id: a.addon_id ?? a.id, name: a.name, charge: a.charge, price: a.charge === 'dynamic' ? 0 : a.price, qty: 1 });
        paint();
      }
    };
    $('#st-save', m.el).onclick = async () => {
      try {
        const after = await api(`/cake-orders/${o.id}/settle`, { method: 'POST', body: { ...body(), refund_method: $('#st-refund', m.el)?.value } });
        done = true;
        m.close();
        resolve(true);
        settlementDone(after);
      } catch (e) {
        fail(e);
      }
    };
    paint();
  });
}
// R27: what the kitchen has prepared and the biller has not settled yet.
export const cakesReadyCard = d =>
  d.cakes_ready?.length
    ? `<div class="spacer"></div><div class="card"><h2>🎂 Cakes ready for settlement (${d.cakes_ready.length})</h2>
  <p class="small muted">From the kitchen. Enter the final weight and add-ons to make the final bill for the cashier.</p>
  <div class="await-grid">${d.cakes_ready
    .map(
      o => `<div class="await-tile">
    <div class="row"><strong class="grow">#${o.id}</strong><span class="small muted">Advance ${money(o.paid)}</span></div>
    <div class="await-who">${esc(o.customer_name || '')}</div>
    <div class="small muted await-items">${esc(o.summary || '')}</div>
    <div class="small muted">${o.fulfillment === 'delivery' ? '🚚 Delivery' : '🛍 Pickup'} ${esc(fmtDate(o.pickup_date))} ${esc(fmtHM(o.pickup_window))}</div>
    ${o.prepared_photo ? `<div class="photos"><a href="${esc(o.prepared_photo)}" target="_blank" rel="noopener" class="photo"><img src="${esc(o.prepared_photo)}" alt="Finished cake"></a></div>` : ''}
    <div class="row await-acts"><button class="btn sm primary grow" data-cake-settle="${o.id}">⚖️ Settlement</button></div>
  </div>`,
    )
    .join('')}</div></div>`
    : '';
// ---------- Order detail ----------
export async function openOrder(id, after) {
  let o;
  try {
    o = await api(`/orders/${id}`);
  } catch (e) {
    return fail(e);
  }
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
    title:
      `${o.channel === 'shop' ? '🌐 Online ' : o.channel === 'portal' ? '🔗 Portal ' : ''}${o.status === 'quote' ? 'quote' : TYPE_LABEL[o.type].toLowerCase()} #${o.id}${o.invoice_no ? ` · ${o.invoice_no}` : ''}`.replace(
        /^./,
        ch => ch.toUpperCase(),
      ),
    wide: true,
    body: `
      <div class="row">${badge(o.status)} ${stageBadge(o)} ${payBadge(o)} ${o.storage_spot ? `<span class="badge">📍 ${esc(o.storage_spot)}</span>` : ''}
        <span class="muted small grow right">Taken ${esc(fmtDateTime(o.created_at))}${o.order_taken_by ? ` by ${esc(o.order_taken_by)}${o.taken_by && o.taken_by !== o.order_taken_by ? ` (keyed in by ${esc(o.taken_by)})` : ''}` : o.taken_by ? ` by ${esc(o.taken_by)}` : ''}</span></div>
      ${
        o.stage
          ? `<div class="small" style="margin-top:6px">${o.kitchen_by ? `⏰ Kitchen ready by <strong>${esc(fmtWhen(o.kitchen_by))}</strong>` : ''}
        ${o.recipient_name || o.recipient_phone ? ` · 🎁 Recipient ${esc(o.recipient_name || '')} ${esc(o.recipient_phone || '')}` : ''}${o.delivery_note ? ` · 📝 ${esc(o.delivery_note)}` : ''}</div>`
          : ''
      }
      ${
        o.status === 'quote'
          ? `<div class="card notice" style="margin-top:10px">📝 Quote — not on production lists yet. ${
              depositDue(o) > 0
                ? `A deposit of <strong>${money(depositDue(o))}</strong> confirms it automatically.`
                : 'The deposit is covered; confirm it as an order.'
            }</div>`
          : ''
      }
      ${
        o.bill_kind === 'due'
          ? `<div class="card notice" style="margin-top:10px">🧾 Due bill: <strong>${esc(o.bill_name || '')}</strong> · ${esc(o.bill_phone || '')}.
        ${bal > 0.009 ? `<strong>${money(bal)}</strong> still to collect.` : 'Paid in full.'}</div>`
          : ''
      }
      ${o.bill_kind === 'comp' ? `<div class="card notice" style="margin-top:10px">🎁 Complimentary: ${esc(o.comp_reason || '')}${o.bill_name ? ` · given to ${esc(o.bill_name)} ${esc(o.bill_phone || '')}` : ''}. Approved by ${esc(o.override_by || '')}.</div>` : ''}
      ${o.discount_code ? `<div class="small" style="margin-top:8px">🏷 ${esc(o.discount_code)} ${esc(codeOff(orderCode(o)))}${o.discount_ref ? ` · staff mobile ${esc(o.discount_ref)}${o.discount_ref_name ? ` (${esc(o.discount_ref_name)})` : ''}` : ''}</div>` : ''}
      ${o.bill_kind === 'return' ? `<div class="card notice" style="margin-top:10px">↩️ Sales return (credit note) against <a href="#" data-orig="${o.return_of}">bill #${o.return_of}</a>${o.cancel_reason ? `: ${esc(o.cancel_reason)}` : ''}</div>` : ''}
      ${orderExtrasHtml(o)}
      ${o.override_note && o.bill_kind !== 'comp' ? `<div class="small warn-text" style="margin-top:8px">⚠ Manager override${o.override_by ? ` (${esc(o.override_by)})` : ''}: ${esc(o.override_note)}</div>` : ''}
      <div class="spacer"></div>
      <div class="grid g2">
        <div><h3>Customer</h3>${
          o.customer_name
            ? `<div><strong>${esc(o.customer_name)}</strong></div><div class="muted">${esc(o.customer_phone || '')} ${esc(o.customer_email || '')}</div>
          ${o.loyalty_member ? `<div class="small">★ ${o.customer_points} loyalty points</div>` : ''}`
            : '<div class="muted">Walk-in</div>'
        }</div>
        <div><h3>${o.type === 'sale' ? 'Sold' : 'Fulfilment'}</h3>${
          o.type === 'sale'
            ? `<div>${esc(fmtDateTime(o.created_at))}</div>${o.table_label ? `<div>🍽 Table ${esc(o.table_label)}</div>` : ''}${kotNos(o).length ? `<div class="small muted">KOT ${kotNos(o).join(', ')}</div>` : ''}`
            : `<div>${fulfilLine(o)}</div>
          ${o.delivery_address ? `<div class="muted">${esc(o.delivery_address)}</div>` : ''}`
        }</div>
      </div>
      <div class="spacer"></div>
      <div class="table-wrap"><table><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead><tbody>
        ${o.items
          .map(
            i => `<tr><td><strong>${esc(i.name)}</strong>${i.nc_reason ? `<div class="small warn-text">🆓 No charge: ${esc(i.nc_reason)} (menu ${money(i.menu_price || 0)})</div>` : ''}${i.returned_qty ? `<div class="small muted">↩️ ${fmtQty(i.returned_qty)} returned</div>` : ''}${i.note ? `<div class="small muted">↳ ${esc(i.note)}</div>` : ''}${cakeSpecLines(
              i.details,
            )
              .map(([k, v]) => `<div class="small muted">${esc(k)}: ${esc(v)}</div>`)
              .join('')}
          ${voicePlayers(i.details)}
          ${
            cakePhotos(i.details).length
              ? `<div class="photos">${cakePhotos(i.details)
                  .map(u => `<a href="${esc(u)}" target="_blank" rel="noopener" class="photo"><img src="${esc(u)}" alt="Cake photo"></a>`)
                  .join('')}</div>`
              : ''
          }</td>
          <td class="num">${i.qty}</td><td class="num">${money(i.unit_price)}</td><td class="num">${money(i.line_total)}</td></tr>`,
          )
          .join('')}
      </tbody></table></div>
      ${
        o.prepared_photo
          ? `<div class="spacer"></div><h3>Finished cake</h3><div class="small muted">${o.chef ? `${esc(o.chef)}, ` : ''}${esc(fmtWhen(o.ready_at.slice(0, 16)))}</div>
        <div class="photos"><a href="${esc(o.prepared_photo)}" target="_blank" rel="noopener" class="photo"><img src="${esc(o.prepared_photo)}" alt="Finished cake"></a></div>`
          : ''
      }
      <div class="grid g2" style="margin-top:12px">
        <div>${o.notes ? `<h3>Notes</h3><p>${esc(o.notes)}</p>` : ''}
          <h3>Payments</h3>${
            o.payments.length
              ? `<table class="small"><tbody>${o.payments
                  .map(
                    p => `<tr><td>${esc(fmtDateTime(p.created_at))}</td><td>${esc(p.method.toUpperCase())}${p.ref ? ` <span class="muted">${esc(p.ref)}</span>` : ''}</td><td class="num">${money(p.amount)}</td>
            <td class="right">${has('bill.paymod') && !cashierView && o.status !== 'cancelled' && p.amount > 0 && ['cash', 'card', 'upi', 'bank', 'cheque', 'other'].includes(p.method) ? `<button class="btn sm" data-paymod="${p.id}" title="Change how this was paid">✎</button>` : ''}</td></tr>`,
                  )
                  .join('')}</tbody></table>`
              : '<div class="muted">None yet</div>'
          }
          ${
            reqs.length
              ? `<h3 style="margin-top:12px">Payment links</h3><table class="small"><tbody>${reqs
                  .map(
                    r => `<tr data-rid="${r.id}">
            <td>${esc(fmtDateTime(r.created_at))}</td><td class="num">${money(r.amount)}</td>
            <td>${r.status === 'paid' ? '<span class="badge paid">Paid</span>' : r.status === 'cancelled' ? '<span class="badge cancelled">Cancelled</span>' : '<span class="badge open">Waiting</span>'}</td>
            <td class="right nowrap">${r.status === 'pending' && o.status !== 'cancelled' ? '<button class="btn sm" data-rq="share">Share</button> <button class="btn sm primary" data-rq="paid">Mark paid</button> <button class="btn sm danger" data-rq="cancel">✕</button>' : ''}</td></tr>`,
                  )
                  .join('')}</tbody></table>`
              : ''
          }</div>
        <div class="card">${totalsTable(o)}${
          o.whatsapp?.length
            ? `<h3 style="margin-top:12px">WhatsApp</h3><table class="small"><tbody>${o.whatsapp
                .map(
                  w => `<tr data-wid="${w.id}">
          <td>${esc(WA_LABEL[w.event] || w.event)}</td><td class="muted">${esc(fmtDateTime(w.sent_at || w.created_at))}</td>
          <td>${
            w.status === 'sent'
              ? '<span class="badge paid">Sent</span>'
              : w.status === 'queued'
                ? '<span class="badge open">Sending</span>'
                : `<span class="badge due" title="${esc(w.error || '')}">Failed</span> <button class="btn sm" data-waretry>Retry</button>`
          }</td></tr>`,
                )
                .join('')}</tbody></table>`
            : ''
        }</div>
      </div>
      ${
        editable && !cashierView && o.type !== 'sale' && !o.stage
          ? `<div class="spacer"></div><div class="row small"><span class="muted">Reschedule:</span>
        <input type="date" id="od-date" value="${esc(o.pickup_date)}" min="${todayStr()}"><select id="od-win"><option value="">Any time</option>${windows()
          .map(w => `<option ${w === o.pickup_window ? 'selected' : ''}>${esc(w)}</option>`)
          .join('')}</select>
        <button class="btn sm" id="od-resched">Save</button></div>`
          : ''
      }`,
    foot: cashierView
      ? cashierFoot
      : `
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
  const refresh = () => {
    m.close();
    after?.();
    openOrder(id, after);
  };
  const patch = body => api(`/orders/${o.id}`, { method: 'PATCH', body: { ...body, taken_by: staff() } });
  $$('[data-print]', m.el).forEach(b => (b.onclick = () => printOrders([o.id], b.dataset.print)));
  $('#od-pay', m.el)?.addEventListener('click', async () => {
    const pays = await payModal({ due: bal, minimum: 0.01, suggestions: o.status === 'quote' && depositDue(o) > 0 ? [['Deposit', depositDue(o)]] : [] });
    if (!pays) return;
    try {
      const after2 = await api(`/orders/${o.id}/payments`, { method: 'POST', body: { payments: pays, ...seenPaid(o), taken_by: staff() } });
      toast(o.status === 'quote' && after2.status === 'open' ? '✅ Deposit received — confirmed as an order' : 'Payment recorded');
      refresh();
    } catch (e) {
      fail(e);
    }
  });
  $('#od-request', m.el)?.addEventListener('click', async () => {
    if (await requestPayment(o)) {
      after?.();
    }
  });
  $('#od-settle', m.el)?.addEventListener('click', async () => {
    if (await settleCake(o)) refresh();
  });
  m.el.addEventListener('click', async e => {
    const w = e.target.closest('[data-waretry]');
    if (w) {
      try {
        await api(`/orders/${o.id}/whatsapp/${w.closest('[data-wid]').dataset.wid}/retry`, { method: 'POST' });
        toast('Sending again');
        setTimeout(refresh, 1500);
      } catch (er) {
        fail(er);
      }
      return;
    }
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
      if (b.dataset.rq === 'cancel') {
        await api(`/payment-requests/${r.id}/cancel`, { method: 'POST' });
        return refresh();
      }
    } catch (er) {
      fail(er);
    }
  });
  $('#od-confirm', m.el)?.addEventListener('click', async () => {
    try {
      await patch({ status: 'open' });
      toast('Confirmed as an order');
      refresh();
    } catch (e) {
      if (!/deposit/i.test(e.message)) return fail(e);
      const pin = await askManager([e.message], { action: 'Confirm order' });
      if (!pin) return;
      try {
        await patch({ status: 'open', override_pin: pin });
        toast('Confirmed by the supervisor');
        refresh();
      } catch (er) {
        fail(er);
      }
    }
  });
  $('#od-ready', m.el)?.addEventListener('click', async () => {
    if (await markReady(o)) refresh();
  });
  $('#od-items', m.el)?.addEventListener('click', async () => {
    if (await editWholesaleItems(o.id)) refresh();
  });
  $('#od-modify', m.el)?.addEventListener('click', () => {
    m.close();
    location.hash = `#/cakeorder/${o.id}`;
  });
  $('#od-invoice', m.el)?.addEventListener('click', () => printOrders([o.id], 'invoice'));
  $('#od-reopen', m.el)?.addEventListener('click', async () => {
    try {
      await patch({ status: 'open' });
      refresh();
    } catch (e) {
      fail(e);
    }
  });
  $('#od-fulfil', m.el)?.addEventListener('click', async () => {
    if (await handOver(o)) refresh();
  });
  $('#od-collect', m.el)?.addEventListener('click', async () => {
    if (await (o.status === 'quote' ? collectAdvance(o) : collectBill(o))) {
      m.close();
      after?.();
    }
  });
  $('#od-return', m.el)?.addEventListener('click', async () => {
    if (await returnModal(o)) refresh();
  });
  $('#od-waive', m.el)?.addEventListener('click', async () => {
    if (await waiveModal(o, bal)) refresh();
  });
  $('#od-fb', m.el)?.addEventListener('click', () => feedbackModal(o));
  $('#od-audit', m.el)?.addEventListener('click', () => auditModal(o));
  $('#od-einv', m.el)?.addEventListener('click', async () => {
    if (await einvoiceModal(o)) refresh();
  });
  m.el.addEventListener('click', async e => {
    const pm = e.target.closest('[data-paymod]');
    if (pm) {
      if (await payMethodModal(o, Number(pm.dataset.paymod))) refresh();
      return;
    }
    const og = e.target.closest('[data-orig]');
    if (og) {
      e.preventDefault();
      m.close();
      openOrder(Number(og.dataset.orig), after);
    }
  });
  $('#od-cancel', m.el)?.addEventListener('click', async () => {
    const what = `${o.status === 'quote' ? 'quote' : TYPE_LABEL[o.type].toLowerCase()} #${o.id}`;
    const paid = o.paid > 0.009;
    const firstMethod = o.payments.find(p => p.amount > 0 && p.method !== 'credit')?.method || 'cash';
    // R34: a cake order's advance. Before the kitchen starts it all goes back; after, the supervisor decides. The cashier pays it out.
    const cakePaid = paid && !!o.stage,
      started = o.stage === 'inprocess' || o.status === 'ready';
    const c = modal({
      title: `Cancel ${what}`,
      body: `<div class="form"><label class="field full">Why is it cancelled? *<input id="cx-reason" maxlength="200" placeholder="e.g. Customer changed mind, wrong item billed"></label></div>
        ${!o.tab_id && o.kots?.some(k => k.kind === 'new') ? '<p class="small muted">The kitchen already has this bill, so a supervisor approves and the kitchen gets a cancel KOT.</p>' : ''}
        ${o.kitchen_has ? `<div class="form"><label class="field full">Had the kitchen already made it? *<select id="cx-made"><option value="">Choose</option><option value="yes" ${o.kots.some(k => k.kind === 'new' && k.done_at) ? 'selected' : ''}>Yes, it was made: its ingredients count as wastage</option><option value="no">No, not made: its ingredients go back to stock</option></select></label></div>` : ''}
        ${
          cakePaid
            ? started
              ? `<p>The kitchen has started and ${money(o.paid)} was paid. How much goes back?</p><div class="form"><label class="field">Goes back<input id="cx-due" type="number" min="0" max="${o.paid}" step="0.01"></label></div><p class="small muted">The cashier pays it out.</p>`
              : `<p>The kitchen has not started, so the whole advance of <strong>${money(o.paid)}</strong> goes back. The cashier pays it out.</p>`
            : paid
              ? `<p>${money(o.paid)} was paid. How does it go back?</p>
        <div class="form"><label class="field">Refund<select id="cx-method">${['cash', 'card', 'upi', 'bank', 'other'].map(x => `<option value="${x}" ${x === firstMethod ? 'selected' : ''}>${x.toUpperCase()}</option>`).join('')}<option value="">No refund</option></select></label>
        <label class="field">Amount<input id="cx-amt" type="number" min="0" step="0.01" value="${o.paid}"></label></div>
        <p class="small muted">A cash refund comes out of the open drawer and shows on the Z report.</p>`
              : ''
        }`,
      foot: `<button class="btn" data-close>Keep the order</button><button class="btn danger" id="cx-go">${paid && !cakePaid ? 'Cancel & refund' : 'Cancel it'}</button>`,
    });
    $('#cx-reason', c.el).focus();
    $('#cx-method', c.el)?.addEventListener('change', e => {
      $('#cx-amt', c.el).disabled = !e.target.value;
    });
    $('#cx-go', c.el).onclick = async () => {
      const method = paid && !cakePaid ? $('#cx-method', c.el).value : '';
      const cancel_reason = $('#cx-reason', c.el).value.trim();
      if (!cancel_reason) {
        toast('Say why it is cancelled', true);
        return $('#cx-reason', c.el).focus();
      }
      const made = $('#cx-made', c.el)?.value;
      if (o.kitchen_has && !made) {
        toast('Say whether the kitchen already made it', true);
        return $('#cx-made', c.el).focus();
      }
      try {
        await patch({
          status: 'cancelled',
          cancel_reason,
          kitchen_made: o.kitchen_has ? made === 'yes' : undefined,
          refund: method ? { method, amount: Number($('#cx-amt', c.el).value) } : null,
          refund_amount: $('#cx-due', c.el)?.value,
        });
        const now = await api(`/orders/${o.id}`).catch(() => null);
        printKots((now?.kots || []).filter(k => k.kind === 'cancel' && !o.kots?.some(x => x.id === k.id))); // R37
        c.close();
        toast(
          cakePaid
            ? 'Cancelled · the refund is on the cashier’s list'
            : method
              ? `Cancelled · refund ${money(Number($('#cx-amt', c.el).value))} ${method.toUpperCase()}`
              : 'Cancelled',
        );
        refresh();
      } catch (e) {
        fail(e);
      }
    };
  });
  $('#od-resched', m.el)?.addEventListener('click', async () => {
    try {
      const done = await withOverride(pin => patch({ pickup_date: $('#od-date', m.el).value, pickup_window: $('#od-win', m.el).value, override_pin: pin }));
      if (done) {
        toast('Rescheduled');
        refresh();
      }
    } catch (e) {
      fail(e);
    }
  });
}
export function markReady(o) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: `Order #${o.id} is ready — where is it?`,
      body: `<div class="opt-grid">${spots()
        .map(s => `<button class="opt ${s === o.storage_spot ? 'sel' : ''}" data-spot="${esc(s)}">📍 ${esc(s)}</button>`)
        .join('')}</div>
        <div class="spacer"></div><label class="field">Or type a spot<input id="rs-other" value="${esc(spots().includes(o.storage_spot) ? '' : o.storage_spot || '')}"></label>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="rs-save">Mark ready</button>`,
      onClose: () => {
        if (!done) resolve(false);
      },
    });
    let spot = o.storage_spot || '';
    m.el.addEventListener('click', e => {
      const b = e.target.closest('[data-spot]');
      if (!b) return;
      spot = b.dataset.spot;
      $('#rs-other', m.el).value = '';
      $$('[data-spot]', m.el).forEach(x => x.classList.toggle('sel', x === b));
    });
    $('#rs-save', m.el).onclick = async () => {
      const typed = $('#rs-other', m.el).value.trim();
      try {
        await api(`/orders/${o.id}`, { method: 'PATCH', body: { status: 'ready', storage_spot: typed || spot } });
        done = true;
        m.close();
        toast(`#${o.id} ready${typed || spot ? ` · ${typed || spot}` : ''}`);
        resolve(true);
      } catch (e) {
        fail(e);
      }
    };
  });
}
export async function handOver(o) {
  const bal = balanceOf(o);
  let payments = [],
    force = false;
  if (bal > 0.009) {
    if (o.type === 'wholesale') {
      const choice = await confirmBox(`Wholesale order #${o.id} has ${money(bal)} unpaid. Deliver on account (invoice later)?`, 'Deliver on account');
      if (!choice) return false;
      force = true;
    } else if (!has('bill.collect')) {
      // R2, R23: the customer pays the balance at the cashier first.
      try {
        await api(`/orders/${o.id}/to-cashier`, { method: 'POST' });
      } catch (e) {
        fail(e);
        return false;
      }
      toast(`#${o.id}: the customer pays ${money(bal)} at the cashier. Hand it over once it is paid`);
      return true;
    } else {
      payments = await payModal({ title: `Collect balance · #${o.id}`, due: bal });
      if (!payments) return false;
    }
  } else if (!(await confirmBox(`Complete order #${o.id} for ${o.customer_name || 'the customer'}?`, 'Complete order'))) return false;
  try {
    const done = await api(`/orders/${o.id}/fulfill`, {
      method: 'POST',
      body: { payments, force, ...(payments.length ? seenPaid(o) : {}), taken_by: staff() },
    });
    toast(`#${o.id} completed${done.points_earned ? ` · +${done.points_earned} pts` : ''}`);
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}
