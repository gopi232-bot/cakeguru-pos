// Returns, waive off, feedback, bill history, payment changes and e-invoice.
import { api } from './api.js';
import { $, $$, APP, esc, fail, fmtDateTime, money, staff, toast, todayStr } from './basics.js';
import { cart } from './cart.js';
import { confirmBox, modal } from './dialogs.js';
import { fmtQty } from './item-pickers.js';
import { billNo, printOrders } from './printouts.js';
import { saveBlob } from './reports.js';
import { itemLabel } from './shared.js';

export const PAY_NAME = {
  petty: 'Petty cash',
  cash: 'Cash',
  card: 'Card',
  upi: 'UPI',
  bank: 'Bank',
  cheque: 'Cheque',
  other: 'Other',
  credit: 'Account credit',
  wallet: 'Wallet',
  gift: 'Gift card',
  online: 'Paid online',
};
export function orderExtrasHtml(o) {
  const bits = [
    o.pax ? `👪 ${o.pax} pax` : '',
    o.served_by ? `🧑‍💼 Served by ${esc(o.served_by)}` : '',
    o.counter ? `🖥 ${esc(o.counter)}` : '',
    o.platform ? `🛵 ${esc(o.platform)} ${esc(o.platform_order_no || '')} · commission ${money(o.platform_commission)}` : '',
    o.tip ? `🙏 Tip ${money(o.tip)} (${esc(PAY_NAME[o.tip_method] || o.tip_method || '')})` : '',
    o.waived ? `✂️ Waived off ${money(o.waived)}` : '',
    o.irn ? `🧾 IRN ${esc(o.irn.slice(0, 12))}… · Ack ${esc(o.irn_ack_no || '')}` : '',
  ].filter(Boolean);
  return bits.length ? `<div class="small" style="margin-top:8px">${bits.join(' · ')}</div>` : '';
}
export function returnModal(o) {
  return new Promise(resolve => {
    let done = false;
    const items = o.items.filter(i => i.qty - (i.returned_qty || 0) > 0);
    const refunds = [
      ['cash', 'Cash'],
      ['upi', 'UPI'],
      ['card', 'Card'],
      ['bank', 'Bank'],
      ['other', 'Other'],
      ...(o.customer_id ? [['wallet', 'Into the customer’s wallet']] : []),
      ...(o.payments.some(p => p.method === 'gift') ? [['gift', 'Back onto the gift card']] : []),
      ['none', 'No refund'],
    ];
    const first = o.payments.find(p => p.amount > 0)?.method;
    const m = modal({
      title: `Sales return · ${billNo(o)}`,
      body: `<p class="small muted">Enter what comes back. A credit note is made and the money goes back the way you choose.</p>
        <table class="small"><thead><tr><th>Item</th><th class="num">Can return</th><th class="num">Returning</th></tr></thead><tbody>
        ${items
          .map(
            i => `<tr><td>${esc(itemLabel(i))}</td><td class="num">${fmtQty(i.qty - (i.returned_qty || 0))}</td>
          <td class="num"><input type="number" data-ret="${i.id}" min="0" max="${i.qty - (i.returned_qty || 0)}" step="any" value="0" style="width:90px"></td></tr>`,
          )
          .join('')}</tbody></table>
        <div class="form" style="margin-top:10px"><label class="field full">Reason *<input id="rt-reason" maxlength="200" placeholder="e.g. Stale, wrong item"></label>
          <label class="field">Refund<select id="rt-method">${refunds.map(([k, l]) => `<option value="${k}" ${k === first ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="check"><input type="checkbox" id="rt-restock"> Put the items back in stock</label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn danger" id="rt-go">Make credit note</button>',
      onClose: () => {
        if (!done) resolve(false);
      },
    });
    $('#rt-go', m.el).onclick = async () => {
      const lines = $$('[data-ret]', m.el)
        .map(x => ({ item_id: Number(x.dataset.ret), qty: Number(x.value) }))
        .filter(x => x.qty > 0);
      if (!lines.length) return toast('Enter how many come back', true);
      const reason = $('#rt-reason', m.el).value.trim();
      if (!reason) {
        toast('Say why it is returned', true);
        return $('#rt-reason', m.el).focus();
      }
      try {
        const r = await api(`/orders/${o.id}/return`, {
          method: 'POST',
          body: { items: lines, reason, refund_method: $('#rt-method', m.el).value, restock: $('#rt-restock', m.el).checked, taken_by: staff() },
        });
        done = true;
        m.close();
        toast(`↩️ Credit note ${r.invoice_no || ''} made`);
        resolve(true);
        if (await confirmBox('Print the credit note?', 'Print')) printOrders([r.id], 'receipt');
      } catch (e) {
        fail(e);
      }
    };
  });
}
export function waiveModal(o, bal) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: `Waive off · ${billNo(o)}`,
      body: `<p>${money(bal)} is still to collect. Waiving takes it off the bill (it shows in the audit report).</p>
        <div class="form"><label class="field">Amount to waive<input id="wv-amt" type="number" min="0.01" step="0.01" max="${bal}" value="${bal}"></label>
        <label class="field full">Reason *<input id="wv-reason" maxlength="200" placeholder="e.g. Short change, regular customer"></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn danger" id="wv-go">Waive off</button>',
      onClose: () => {
        if (!done) resolve(false);
      },
    });
    $('#wv-go', m.el).onclick = async () => {
      const reason = $('#wv-reason', m.el).value.trim();
      if (!reason) return toast('Say why it is waived', true);
      try {
        await api(`/orders/${o.id}/waive`, { method: 'POST', body: { amount: Number($('#wv-amt', m.el).value), reason } });
        done = true;
        m.close();
        toast('Waived off');
        resolve(true);
      } catch (e) {
        fail(e);
      }
    };
  });
}
export function feedbackModal(o) {
  let rating = 5;
  const m = modal({
    title: `Feedback · ${billNo(o)}`,
    body: `<div class="pay-methods" id="fb-stars">${[1, 2, 3, 4, 5].map(n => `<button class="opt" data-star="${n}">${'★'.repeat(n)}</button>`).join('')}</div>
      <label class="field full">What did they say?<textarea id="fb-c" rows="3" maxlength="500"></textarea></label>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="fb-go">Save</button>',
  });
  const paint = () => $$('[data-star]', m.el).forEach(b => b.classList.toggle('sel', Number(b.dataset.star) === rating));
  m.el.addEventListener('click', e => {
    const b = e.target.closest('[data-star]');
    if (b) {
      rating = Number(b.dataset.star);
      paint();
    }
  });
  paint();
  $('#fb-go', m.el).onclick = async () => {
    try {
      await api(`/orders/${o.id}/feedback`, { method: 'POST', body: { rating, comment: $('#fb-c', m.el).value } });
      m.close();
      toast('Thanks — feedback saved');
    } catch (e) {
      fail(e);
    }
  };
}
export const AUDIT_NAME = {
  kitchen_made: 'Kitchen made it?',
  print: 'Printed',
  reprint: 'Reprinted',
  cancel: 'Cancelled after print / KOT',
  payment_method: 'Payment method changed',
  payment_added: 'Payment added after print',
  item_void: 'Item taken off after KOT',
  table_void: 'Table cancelled',
  waive: 'Waived off',
  return: 'Sales return',
};
export async function auditModal(o) {
  let rows;
  try {
    rows = await api(`/orders/${o.id}/audit`);
  } catch (e) {
    return fail(e);
  }
  modal({
    title: `History · ${billNo(o)}`,
    wide: true,
    body: rows.length
      ? `<table class="small"><thead><tr><th>When</th><th>Change</th><th>Item / payment</th><th>Old</th><th>New</th><th>By</th><th>Reason</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${esc(fmtDateTime(r.at))}</td><td>${esc(AUDIT_NAME[r.action] || r.action)}</td><td>${esc(r.item || '')}</td><td>${esc(r.old_value ?? '')}</td><td>${esc(r.new_value ?? '')}</td><td>${esc(r.by || '')}</td><td>${esc(r.reason || '')}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">No changes after printing.</div>',
    foot: '<button class="btn primary" data-close>Close</button>',
  });
}
export function payMethodModal(o, pid) {
  const p = o.payments.find(x => x.id === pid);
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: 'Change how it was paid',
      body: `<p>${money(p.amount)} recorded as <strong>${esc(PAY_NAME[p.method] || p.method)}</strong>.</p>
        <div class="form"><label class="field">Actually paid by<select id="pmx-m">${['cash', 'card', 'upi', 'bank', 'cheque', 'other']
          .filter(x => x !== p.method)
          .map(x => `<option value="${x}">${PAY_NAME[x]}</option>`)
          .join('')}</select></label>
        <label class="field full">Reason *<input id="pmx-r" maxlength="200" placeholder="e.g. Pressed cash by mistake"></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="pmx-go">Change</button>',
      onClose: () => {
        if (!done) resolve(false);
      },
    });
    $('#pmx-go', m.el).onclick = async () => {
      const reason = $('#pmx-r', m.el).value.trim();
      if (!reason) return toast('Say why it changes', true);
      try {
        await api(`/payments/${pid}/method`, { method: 'POST', body: { method: $('#pmx-m', m.el).value, reason } });
        done = true;
        m.close();
        toast('Payment changed');
        resolve(true);
      } catch (e) {
        fail(e);
      }
    };
  });
}
export async function downloadApi(path, name) {
  const res = await fetch(`/api${path}`, { headers: { 'x-cg-app': APP } });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Download failed');
  saveBlob(await res.blob(), name);
}
export function einvoiceModal(o) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: `E-invoice · ${billNo(o)}`,
      wide: true,
      body: `<ol class="small"><li>Download the JSON and upload it on the e-invoice portal (IRP).</li><li>Copy the IRN, acknowledgement and signed QR code it gives back into the boxes below.</li></ol>
        <div class="row"><button class="btn" id="ei-json">⬇ This bill's JSON</button><button class="btn" id="ei-month">⬇ All B2B bills this month without an IRN</button></div>
        <div class="form" style="margin-top:12px">
          <label class="field full">IRN (64 characters)<input id="ei-irn" maxlength="64" value="${esc(o.irn || '')}" style="font-family:monospace"></label>
          <label class="field">Ack no.<input id="ei-ack" maxlength="20" value="${esc(o.irn_ack_no || '')}"></label>
          <label class="field">Ack date<input id="ei-dt" placeholder="YYYY-MM-DD HH:MM:SS" value="${esc(o.irn_ack_date || '')}"></label>
          <label class="field full">Signed QR code<textarea id="ei-qr" rows="3">${esc(o.irn_qr || '')}</textarea></label></div>
        <div id="ei-img" class="c"></div>`,
      foot: '<button class="btn" data-close>Close</button><button class="btn primary" id="ei-save">Save IRN</button>',
      onClose: () => {
        if (!done) resolve(false);
      },
    });
    const file = String(o.invoice_no).replace(/\W+/g, '_');
    $('#ei-json', m.el).onclick = () => downloadApi(`/orders/${o.id}/einvoice.json`, `einvoice-${file}.json`).catch(fail);
    $('#ei-month', m.el).onclick = () =>
      downloadApi(`/einvoice.json?from=${todayStr().slice(0, 8)}01&to=${todayStr()}`, `einvoice-${todayStr().slice(0, 7)}.json`).catch(fail);
    if (o.irn)
      fetch(`/api/orders/${o.id}/irn-qr.svg`, { headers: { 'x-cg-app': APP } })
        .then(r => (r.ok ? r.blob() : null))
        .then(b => {
          if (b) $('#ei-img', m.el).innerHTML = `<img src="${URL.createObjectURL(b)}" alt="QR" style="width:160px">`;
        })
        .catch(() => {});
    $('#ei-save', m.el).onclick = async () => {
      try {
        await api(`/orders/${o.id}/irn`, {
          method: 'PUT',
          body: {
            irn: $('#ei-irn', m.el).value.trim(),
            ack_no: $('#ei-ack', m.el).value.trim(),
            ack_date: $('#ei-dt', m.el).value.trim(),
            signed_qr: $('#ei-qr', m.el).value.trim(),
          },
        });
        done = true;
        m.close();
        toast('IRN saved — it prints on the bill');
        resolve(true);
      } catch (e) {
        fail(e);
      }
    };
  });
}
export function walletTopUp(c) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: `Top up ${c.name}'s wallet`,
      body: `<p>Balance now ${money(c.wallet_balance || 0)}. The money is spent later as a payment.</p>
        <div class="form"><label class="field">Amount<input id="wt-amt" type="number" min="1" step="1" inputmode="decimal"></label>
        <label class="field">Paid by<select id="wt-m">${[
          ['cash', 'Cash'],
          ['upi', 'UPI'],
          ['card', 'Card'],
          ['other', 'Other'],
        ]
          .map(([k, l]) => `<option value="${k}">${l}</option>`)
          .join('')}</select></label>
        <label class="field full">Note<input id="wt-note" maxlength="120"></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="wt-go">Top up</button>',
      onClose: () => {
        if (!done) resolve(false);
      },
    });
    setTimeout(() => $('#wt-amt', m.el).focus(), 30);
    $('#wt-go', m.el).onclick = async () => {
      try {
        const r = await api(`/customers/${c.id}/wallet`, {
          method: 'POST',
          body: { amount: Number($('#wt-amt', m.el).value), method: $('#wt-m', m.el).value, note: $('#wt-note', m.el).value },
        });
        done = true;
        m.close();
        toast(`👛 Wallet now ${money(r.balance)}`);
        if (cart.customer?.id === c.id) cart.customer.wallet_balance = r.balance;
        resolve(true);
      } catch (e) {
        fail(e);
      }
    };
  });
}
