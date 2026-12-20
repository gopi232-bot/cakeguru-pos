// Stores and purchasing: bills, purchase orders, suppliers, indents and transfers.
import { api } from './api.js';
import { $, $$, S, addDays, esc, fail, fmtDate, fmtDateTime, money, round2, toast, todayStr } from './basics.js';
import { askReason, confirmBox, modal } from './dialogs.js';
import { fmtQty } from './item-pickers.js';
import { printHtml, shopHead } from './printouts.js';
import { buyLines, matLines, r3c } from './stores.js';

export async function showPurchasesTab({ canBuy, canPay, mats, sups, canOwner, go, body, ROUTE_S, purchaseModal, payModalSup }) {
  const list = await api(`/inv/purchases?from=${addDays(todayStr(), -60)}&to=${todayStr()}`);
  body.innerHTML = `<div class="toolbar"><span class="grow small muted">Last 60 days. Reports → Inventory has every period.</span>${canBuy ? '<button class="btn primary" id="pu-new">+ Purchase bill</button>' : ''}</div>
      <div class="card table-wrap">${
        list.length
          ? `<table><thead><tr><th>Date</th><th>Bill</th><th>Supplier</th><th>How</th><th class="num">Total</th><th class="num">Paid</th><th class="num">Balance</th></tr></thead><tbody>
        ${list
          .map(
            p => `<tr class="click" data-pu="${p.id}"><td>${esc(fmtDate(p.bill_date))}</td><td>${esc(p.bill_no || `#${p.id}`)}</td><td>${esc(p.supplier)}</td><td>${p.kind === 'return' ? '<span class="badge cancelled">Return</span>' : esc(ROUTE_S[p.route] || '')}${p.review_status === 'pending' ? ' <span class="badge open">To review</span>' : ''}${p.off_list ? ' <span class="badge open">Off-list</span>' : ''}</td>
          <td class="num">${money(p.total)}</td><td class="num">${p.kind === 'return' ? '' : money(p.paid)}</td><td class="num">${p.kind === 'return' ? '' : money(round2(p.total - p.paid))}</td></tr>`,
          )
          .join('')}</tbody></table>`
          : '<div class="empty">No purchases yet.</div>'
      }</div>`;
  if (canBuy) $('#pu-new').onclick = () => (sups.length ? purchaseModal(null) : toast('Add a supplier first', true));
  body.onclick = async e => {
    const r = e.target.closest('[data-pu]');
    if (!r) return;
    const p = await api(`/inv/purchases/${r.dataset.pu}`);
    const sup = sups.find(s => s.id === p.supplier_id);
    const m = modal({
      title: `${p.kind === 'return' ? 'Purchase return' : 'Purchase'} ${p.bill_no || `#${p.id}`} · ${p.supplier}`,
      wide: true,
      body: `<table class="small"><thead><tr><th>Material</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">GST</th><th class="num">Amount</th></tr></thead><tbody>
          ${p.items.map(i => `<tr><td>${esc(i.name)}</td><td class="num">${fmtQty(i.qty)} ${esc(i.unit)}</td><td class="num">${money(i.rate)}</td><td class="num">${money(i.tax)}</td><td class="num">${money(i.amount + i.tax)}</td></tr>`).join('')}</tbody></table>
          <p>${p.cartage ? `Cartage ${money(p.cartage)} · ` : ''}Total ${money(p.total)}${p.kind === 'purchase' ? ` · paid ${money(p.paid)} · returned ${money(p.returned)}` : ''}${p.notes ? `<br><span class="muted">${esc(p.notes)}</span>` : ''}</p>
          ${p.review_reason ? `<p class="small"><strong>${p.review_status === 'pending' ? 'Waiting for the owner' : `Reviewed by ${esc(p.reviewed_by || '')}`}:</strong> ${esc(p.review_reason)}${p.review_note ? ` · ${esc(p.review_note)}` : ''}</p>` : ''}
          ${p.kind === 'purchase' ? '<h3>Return items</h3><div id="pr-lines"></div><label class="field full">Reason<input id="pr-notes" maxlength="200"></label>' : ''}`,
      foot: `<button class="btn" data-close>Close</button>${p.kind === 'purchase' ? `${canBuy ? '<button class="btn danger" id="pr-go">Return these</button>' : ''}${canOwner && p.review_status === 'pending' ? '<button class="btn primary" id="pr-rev">Mark reviewed</button>' : ''}${canPay && p.total - p.paid > 0.009 && !(p.route === 'urgent' && p.review_status === 'pending') ? '<button class="btn primary" id="pr-pay">Pay</button>' : ''}` : ''}`,
    });
    const pmats = mats.filter(x => p.items.some(i => i.material_id === x.id));
    const read = p.kind === 'purchase' ? matLines($('#pr-lines', m.el), pmats, [['qty', 'Qty back']]) : null;
    $('#pr-pay', m.el)?.addEventListener('click', () => {
      m.close();
      payModalSup(sup, p);
    });
    $('#pr-rev', m.el)?.addEventListener('click', async () => {
      try {
        await api(`/inv/purchases/${p.id}/review`, { method: 'POST', body: {} });
        m.close();
        toast('Reviewed');
        go();
      } catch (er) {
        fail(er);
      }
    });
    $('#pr-go', m.el)?.addEventListener('click', async () => {
      try {
        await api(`/inv/purchases/${p.id}/return`, { method: 'POST', body: { items: read(), notes: $('#pr-notes', m.el).value } });
        m.close();
        toast('Returned to the supplier');
        go();
      } catch (er) {
        fail(er);
      }
    });
  };
}
export async function showPosTab({ canBuy, mats, sups, canOwner, go, body, supOpts, PO_S, purchaseModal }) {
  const pos = await api('/inv/pos');
  const limit = Number(S.settings.po_approval_limit) || 0;
  body.innerHTML = `<div class="toolbar"><span class="grow small muted">Up to ${money(limit)} per supplier per day is approved automatically. Above that, the owner approves.</span>${canBuy ? '<button class="btn primary" id="po-new">+ Purchase order</button>' : ''}</div>
      <div class="card table-wrap">${
        pos.length
          ? `<table><thead><tr><th>PO</th><th>Date</th><th>Supplier</th><th>Status</th><th>Raised by</th><th>Approved by</th><th class="num">Value</th><th></th></tr></thead><tbody>
        ${pos
          .map(
            p => `<tr data-po="${p.id}"><td>PO-${p.id}</td><td>${esc(fmtDate(p.created_at.slice(0, 10)))}</td><td>${esc(p.supplier)}</td><td><span class="badge ${PO_S[p.status][1]}">${PO_S[p.status][0]}</span>${p.status === 'raised' && p.approval_reason ? `<div class="small muted">${esc(p.approval_reason)}</div>` : ''}</td>
          <td>${esc(p.raised_by || '')}</td><td>${esc(p.approved_by || '')}</td><td class="num">${money(p.value)}</td>
          <td class="right nowrap"><button class="btn sm" data-poa="print" aria-label="Print PO-${p.id}">🖨</button> ${p.status === 'raised' && canOwner ? '<button class="btn sm primary" data-poa="approve">Approve</button> <button class="btn sm danger" data-poa="reject">Reject</button> ' : ''}${canBuy && ['approved', 'partial'].includes(p.status) ? '<button class="btn sm primary" data-poa="receive">Receive</button> <button class="btn sm" data-poa="close">Close PO</button> ' : ''}
            ${canBuy && ['raised', 'approved'].includes(p.status) ? '<button class="btn sm danger" data-poa="cancel" aria-label="Cancel PO-' + p.id + '">✕</button>' : ''}</td></tr>`,
          )
          .join('')}</tbody></table>`
          : '<div class="empty">No purchase orders yet.</div>'
      }</div>`;
  const printPo = p =>
    printHtml(`<div class="doc">${shopHead()}${S.settings.gstin ? `<div>GSTIN ${esc(S.settings.gstin)}</div>` : ''}<h2>Purchase order PO-${p.id}</h2><p>Date ${esc(fmtDate(p.created_at.slice(0, 10)))}${p.expected_on ? ` · Expected ${esc(fmtDate(p.expected_on))}` : ''}<br>To: <strong>${esc(p.supplier)}</strong>${p.outlet ? `<br>Deliver to: ${esc(p.outlet)}` : ''}</p>
      <table class="doc-items"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">GST %</th><th class="num">Amount</th></tr></thead><tbody>${p.items.map(i => `<tr><td>${esc(i.name)}</td><td class="num">${fmtQty(i.entered_qty ?? i.qty)} ${esc(i.entered_unit || i.unit)}</td><td class="num">${money(i.entered_rate ?? i.rate)}</td><td class="num">${i.tax_rate || 0}</td><td class="num">${money(i.qty * i.rate * (1 + (i.tax_rate || 0) / 100))}</td></tr>`).join('')}</tbody></table>
      <p>${p.cartage ? `Cartage ${money(p.cartage)}<br>` : ''}<strong>Total ${money(p.value)}</strong></p>${p.approved_by ? `<p class="small">Approved: ${esc(p.approved_by)}</p>` : ''}${p.notes ? `<p class="small">${esc(p.notes)}</p>` : ''}${S.settings.po_terms ? `<h3>Terms</h3><p class="small" style="white-space:pre-line">${esc(S.settings.po_terms)}</p>` : ''}</div>`);
  if (canBuy)
    $('#po-new').onclick = () => {
      if (!sups.length) return toast('Add a supplier first', true);
      const m = modal({
        title: 'Purchase order',
        xl: true,
        body: `<div class="form"><label class="field">Supplier *<select id="po-sup">${supOpts()}</select></label>
          <label class="field">Expected on<input id="po-exp" type="date" min="${todayStr()}"></label><label class="field">Cartage<input id="po-cart" type="number" min="0" step="0.01"></label><div class="field"><span>Total with GST&nbsp;</span><strong id="po-total"></strong><div class="small muted" id="po-hint"></div></div><label class="field full">Notes<input id="po-notes" maxlength="300"></label></div><div id="po-lines"></div>`,
        foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="po-go">Raise PO</button>',
      });
      let lines = null;
      const sum = () => {
        const v = lines.total() + (Number($('#po-cart', m.el).value) || 0);
        $('#po-total', m.el).textContent = money(v);
        $('#po-hint', m.el).textContent = v > limit ? 'Goes to the owner for approval' : '';
      };
      lines = buyLines($('#po-lines', m.el), mats, {
        supplierId: () => Number($('#po-sup', m.el).value),
        onChange: () => {
          if ($('#po-total', m.el) && lines) sum();
        },
      });
      sum();
      $('#po-cart', m.el).oninput = sum;
      $('#po-sup', m.el).onchange = () => lines.refresh();
      $('#po-go', m.el).onclick = async () => {
        try {
          const po = await api('/inv/pos', {
            method: 'POST',
            body: {
              supplier_id: Number($('#po-sup', m.el).value),
              expected_on: $('#po-exp', m.el).value || null,
              cartage: Number($('#po-cart', m.el).value) || 0,
              notes: $('#po-notes', m.el).value,
              items: lines.read(),
            },
          });
          m.close();
          toast(po.status === 'approved' ? 'PO raised and approved: it is within the limit' : 'PO sent to the owner for approval');
          go();
        } catch (e) {
          fail(e);
        }
      };
    };
  body.onclick = async e => {
    const b = e.target.closest('[data-poa]');
    if (!b) return;
    const po = pos.find(p => p.id === Number(b.closest('[data-po]').dataset.po));
    if (b.dataset.poa === 'receive') return purchaseModal(po);
    if (b.dataset.poa === 'print') return printPo(po);
    if (b.dataset.poa === 'reject') {
      const reason = await askReason(`Reject PO-${po.id}?`, 'Why is it rejected?', 'Reject');
      if (!reason) return;
      try {
        await api(`/inv/pos/${po.id}/reject`, { method: 'POST', body: { reason } });
        go();
      } catch (er) {
        fail(er);
      }
      return;
    }
    if (b.dataset.poa === 'cancel' && !(await confirmBox(`Cancel PO-${po.id}?`, 'Cancel PO', true))) return;
    try {
      await api(`/inv/pos/${po.id}/${b.dataset.poa}`, { method: 'POST' });
      go();
    } catch (er) {
      fail(er);
    }
  };
}
export async function showSuppliersTab({ canBuy, canPay, sups, canOwner, go, body, payModalSup }) {
  const fresh = sups.filter(s => !s.confirmed);
  const tags = s =>
    [
      s.is_local ? '<span class="badge ready">Local market</span>' : '',
      s.approved ? `<span class="badge paid">Approved · ${s.items} item${s.items === 1 ? '' : 's'}</span>` : '',
      s.is_daily ? '<span class="badge ready">Daily, no PO</span>' : '',
      s.confirmed ? '' : '<span class="badge open">New</span>',
    ].join(' ');
  body.innerHTML = `<div class="toolbar"><span class="grow small muted">A supplier is approved once it is confirmed and named on an item. Approved suppliers need a PO.</span>${canOwner && fresh.length > 1 ? `<button class="btn" id="su-all">Confirm all ${fresh.length} new</button>` : ''}${canBuy ? '<button class="btn primary" id="su-new">+ Supplier</button>' : ''}</div>
      <div class="card table-wrap">${
        sups.length
          ? `<table><thead><tr><th>Supplier</th><th></th><th>Phone</th><th>GSTIN</th><th class="num">To pay</th><th></th></tr></thead><tbody>
        ${sups
          .map(
            s => `<tr data-su="${s.id}" class="${s.active ? '' : 'muted'}"><td><strong>${esc(s.name)}</strong></td><td>${tags(s)}</td><td>${esc(s.phone || '')}</td><td>${esc(s.gstin || '')}</td><td class="num">${money(s.balance)}</td>
          <td class="right nowrap">${canOwner && !s.confirmed ? '<button class="btn sm primary" data-sua="confirm">Confirm</button> ' : ''}${canOwner && !s.is_local ? `<button class="btn sm" data-sua="daily">${s.is_daily ? 'Not daily' : 'Daily supplier'}</button> ` : ''}${canBuy ? '<button class="btn sm" data-sua="edit">Edit</button> ' : ''}${canPay && s.balance > 0.009 ? '<button class="btn sm primary" data-sua="pay">Pay</button>' : ''}</td></tr>`,
          )
          .join('')}</tbody></table>`
          : '<div class="empty">No suppliers yet.</div>'
      }</div>`;
  $('#su-all', body)?.addEventListener('click', async () => {
    try {
      await api('/inv/suppliers/confirm-all', { method: 'POST', body: {} });
      toast('Confirmed');
      go();
    } catch (e) {
      fail(e);
    }
  });
  const editSup = s => {
    const m = modal({
      title: s ? s.name : 'New supplier',
      body: `<div class="form"><label class="field">Name *<input id="su-name" maxlength="80" value="${esc(s?.name || '')}"></label>
          <label class="field">Phone<input id="su-phone" maxlength="20" value="${esc(s?.phone || '')}"></label><label class="field">Email<input id="su-email" maxlength="80" value="${esc(s?.email || '')}"></label>
          <label class="field">GSTIN<input id="su-gstin" maxlength="15" style="text-transform:uppercase" value="${esc(s?.gstin || '')}"></label>
          <label class="field full">Address<input id="su-addr" maxlength="200" value="${esc(s?.address || '')}"></label>
          <label class="field">Opening balance (we owe)<input id="su-open" type="number" step="0.01" value="${esc(s?.opening_balance ?? 0)}"></label>
          ${s ? `<label class="check"><input type="checkbox" id="su-on" ${s.active ? 'checked' : ''}> Active</label>` : ''}</div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="su-go">Save</button>',
    });
    $('#su-go', m.el).onclick = async () => {
      const b = {
        name: $('#su-name', m.el).value,
        phone: $('#su-phone', m.el).value,
        email: $('#su-email', m.el).value,
        gstin: $('#su-gstin', m.el).value,
        address: $('#su-addr', m.el).value,
        opening_balance: Number($('#su-open', m.el).value) || 0,
        active: s ? $('#su-on', m.el).checked : true,
      };
      try {
        await api(s ? `/inv/suppliers/${s.id}` : '/inv/suppliers', { method: s ? 'PUT' : 'POST', body: b });
        m.close();
        toast('Saved');
        go();
      } catch (e) {
        fail(e);
      }
    };
  };
  if (canBuy) $('#su-new').onclick = () => editSup(null);
  body.onclick = e => {
    const b = e.target.closest('[data-sua]');
    if (!b) return;
    const s = sups.find(x => x.id === Number(b.closest('[data-su]').dataset.su));
    if (b.dataset.sua === 'confirm' || b.dataset.sua === 'daily') {
      api(`/inv/suppliers/${s.id}/owner`, { method: 'POST', body: b.dataset.sua === 'confirm' ? { confirmed: true } : { is_daily: !s.is_daily } })
        .then(() => {
          toast('Saved');
          go();
        })
        .catch(fail);
    } else if (b.dataset.sua === 'edit') editSup(s);
    else payModalSup(s, null);
  };
}
export async function showIndentsTab({ canBuy, canMake, mats, go, body }) {
  // R53, R54: the production manager asks; the purchase manager sends against it.
  const list = await api('/inv/indents');
  const ST = { open: ['Waiting', 'open'], partial: ['Part sent', 'open'], filled: ['Sent', 'paid'], cancelled: ['Cancelled', 'cancelled'] };
  body.innerHTML = `<div class="toolbar"><span class="grow small muted">The production manager asks for what production needs; the purchase manager sends it.</span>${canMake ? '<button class="btn primary" id="mi-new">+ Material indent</button>' : ''}</div>
      <div class="card table-wrap">${
        list.length
          ? `<table><thead><tr><th>#</th><th>Date</th><th>For</th><th>Needed on</th><th>Asked by</th><th>Items</th><th>Status</th><th></th></tr></thead><tbody>
        ${list
          .map(
            i => `<tr data-mi="${i.id}"><td>${i.id}</td><td>${esc(fmtDate(i.created_at.slice(0, 10)))}</td><td>${esc(i.outlet || '')}</td><td>${esc(fmtDate(i.needed_on))}</td><td>${esc(i.raised_by || '')}</td>
          <td class="small">${i.items.map(x => `${fmtQty(x.qty)} ${esc(x.unit)} ${esc(x.name)}${x.qty_sent ? ` (${fmtQty(x.qty_sent)} sent)` : ''}`).join(', ')}${i.notes ? `<div class="muted">${esc(i.notes)}</div>` : ''}</td>
          <td><span class="badge ${ST[i.status][1]}">${ST[i.status][0]}</span></td>
          <td class="right nowrap">${canBuy && ['open', 'partial'].includes(i.status) ? '<button class="btn sm primary" data-mia="send">Send</button> ' : ''}${canMake && i.status === 'open' ? '<button class="btn sm danger" data-mia="cancel">✕</button>' : ''}</td></tr>`,
          )
          .join('')}</tbody></table>`
          : '<div class="empty">No material indents yet.</div>'
      }</div>`;
  if (canMake)
    $('#mi-new').onclick = () => {
      const m = modal({
        title: 'Material indent',
        wide: true,
        body: `<div class="form"><label class="field">Needed on<input id="mi-on" type="date" min="${todayStr()}"></label><label class="field full">Notes<input id="mi-notes" maxlength="300"></label></div><div id="mi-lines"></div>`,
        foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="mi-go">Send to purchasing</button>',
      });
      const read = matLines($('#mi-lines', m.el), mats, [['qty', 'Qty']]);
      $('#mi-go', m.el).onclick = async () => {
        try {
          await api('/inv/indents', { method: 'POST', body: { needed_on: $('#mi-on', m.el).value || null, notes: $('#mi-notes', m.el).value, items: read() } });
          m.close();
          toast('Sent to purchasing');
          go();
        } catch (e) {
          fail(e);
        }
      };
    };
  body.onclick = async e => {
    const b = e.target.closest('[data-mia]');
    if (!b) return;
    const i = list.find(x => x.id === Number(b.closest('[data-mi]').dataset.mi));
    if (b.dataset.mia === 'cancel') {
      if (!(await confirmBox(`Cancel indent #${i.id}?`, 'Cancel indent', true))) return;
      try {
        await api(`/inv/indents/${i.id}/cancel`, { method: 'POST' });
        go();
      } catch (er) {
        fail(er);
      }
      return;
    }
    const stockOf = id => mats.find(x => x.id === id)?.qty ?? 0;
    const m = modal({
      title: `Send against indent #${i.id}`,
      wide: true,
      body: `<table class="small"><thead><tr><th>Material</th><th class="num">Asked</th><th class="num">Sent</th><th class="num">In stock</th><th class="num">Sending</th></tr></thead><tbody>
          ${i.items
            .map(x => {
              const left = r3c(x.qty - x.qty_sent);
              return `<tr><td>${esc(x.name)}</td><td class="num">${fmtQty(x.qty)} ${esc(x.unit)}</td><td class="num">${fmtQty(x.qty_sent)}</td><td class="num">${fmtQty(stockOf(x.material_id))}</td>
            <td class="num"><input type="number" min="0" max="${left}" step="any" data-misend="${x.material_id}" value="${left}" style="width:90px"></td></tr>`;
            })
            .join('')}</tbody></table>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="ms-go">Send to production</button>',
    });
    $('#ms-go', m.el).onclick = async () => {
      try {
        await api('/inv/transfers', {
          method: 'POST',
          body: { indent_id: i.id, items: $$('[data-misend]', m.el).map(x => ({ material_id: Number(x.dataset.misend), qty: Number(x.value) || 0 })) },
        });
        m.close();
        toast('Sent to production');
        go();
      } catch (er) {
        fail(er);
      }
    };
  };
}
export async function showTransfersTab({ canBuy, canCount, mats, go, body }) {
  const ts = await api('/inv/transfers');
  const ST = { sent: ['On the way', 'open'], received: ['Received', 'paid'], cancelled: ['Cancelled', 'cancelled'] };
  body.innerHTML = `<div class="toolbar"><span class="grow small muted">Sent at average price; the receiving outlet enters what actually arrived.</span>${canBuy ? '<button class="btn primary" id="tr-new">+ Send materials</button>' : ''}</div>
      <div class="card table-wrap">${
        ts.length
          ? `<table><thead><tr><th>#</th><th>Sent</th><th>From → to</th><th>Items</th><th class="num">Value</th><th>Status</th><th></th></tr></thead><tbody>
        ${ts
          .map(
            x => `<tr data-tr="${x.id}"><td>${x.id}</td><td>${esc(fmtDateTime(x.sent_at))}</td><td>${esc(x.from_name)} → ${esc(x.to_name)}</td><td class="small">${x.items.map(i => `${fmtQty(i.qty_sent)} ${esc(i.unit)} ${esc(i.name)}`).join(', ')}</td>
          <td class="num">${money(x.value)}</td><td><span class="badge ${ST[x.status][1]}">${ST[x.status][0]}</span></td>
          <td class="right nowrap">${canCount && x.status === 'sent' && x.to_outlet === S.outletId ? '<button class="btn sm primary" data-tra="receive">Receive</button> ' : ''}${canBuy && x.status === 'sent' ? '<button class="btn sm danger" data-tra="cancel">✕</button>' : ''}</td></tr>`,
          )
          .join('')}</tbody></table>`
          : '<div class="empty">No transfers yet.</div>'
      }</div>`;
  if (canBuy)
    $('#tr-new').onclick = () => {
      const outs = S.outlets.filter(o => o.active && o.id !== S.outletId);
      const m = modal({
        title: 'Send materials',
        wide: true,
        body: `<div class="form"><label class="field">To<select id="tr-to">${outs.map(o => `<option value="${o.id}">${esc(o.name)}</option>`).join('')}</select></label>
          <label class="field full">Notes<input id="tr-notes" maxlength="300"></label></div><div id="tr-lines"></div>`,
        foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="tr-go">Send</button>',
      });
      const read = matLines($('#tr-lines', m.el), mats, [['qty', 'Qty']]);
      $('#tr-go', m.el).onclick = async () => {
        try {
          await api('/inv/transfers', {
            method: 'POST',
            body: { to_outlet: Number($('#tr-to', m.el).value), notes: $('#tr-notes', m.el).value, items: read() },
          });
          m.close();
          toast('Sent');
          go();
        } catch (e) {
          fail(e);
        }
      };
    };
  body.onclick = async e => {
    const b = e.target.closest('[data-tra]');
    if (!b) return;
    const x = ts.find(y => y.id === Number(b.closest('[data-tr]').dataset.tr));
    if (b.dataset.tra === 'cancel') {
      if (!(await confirmBox('Cancel this transfer? The stock goes back to the sender.', 'Cancel transfer', true))) return;
      try {
        await api(`/inv/transfers/${x.id}/cancel`, { method: 'POST' });
        go();
      } catch (er) {
        fail(er);
      }
      return;
    }
    const m = modal({
      title: `Receive transfer #${x.id}`,
      body: `<table class="small"><thead><tr><th>Material</th><th class="num">Sent</th><th class="num">Arrived</th></tr></thead><tbody>
          ${x.items.map(i => `<tr><td>${esc(i.name)}</td><td class="num">${fmtQty(i.qty_sent)} ${esc(i.unit)}</td><td class="num"><input type="number" min="0" step="any" data-rcv="${i.material_id}" value="${i.qty_sent}" style="width:90px"></td></tr>`).join('')}</tbody></table>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="rv-go">Receive</button>',
    });
    $('#rv-go', m.el).onclick = async () => {
      try {
        await api(`/inv/transfers/${x.id}/receive`, {
          method: 'POST',
          body: { items: $$('[data-rcv]', m.el).map(i => ({ material_id: Number(i.dataset.rcv), qty_received: Number(i.value) })) },
        });
        m.close();
        toast('Received');
        go();
      } catch (er) {
        fail(er);
      }
    };
  };
}
