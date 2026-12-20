// Bills, receipts, KOTs and other printed papers.
import { api } from './api.js';
import { $, $$, METHODS, S, esc, fail, fmtDate, fmtDateTime, money, round2, seenPaid, staff, toast } from './basics.js';
import { cakePhotos, fmtHM, fmtQty, fmtWhen } from './item-pickers.js';
import { estimateRow } from './orders.js';
import { depositDue, payModal } from './payment.js';
import { gstBreakdown, gstWord } from './pos.js';
import { balanceOf, bundleText, cakeSpecLines, cakeSummary, isAddon, isCake, itemLabel, tierLabel } from './shared.js';
import { invoiceHtml } from './wholesale-orders.js';

export async function printHtml(html) {
  const area = $('#print-area');
  area.innerHTML = html;
  // Photos must finish loading or they print blank; give up waiting after 4s.
  const imgs = $$('img', area).map(img => img.decode().catch(() => {}));
  await Promise.race([Promise.all(imgs), new Promise(r => setTimeout(r, 4000))]);
  window.print();
}
export const shopHead =
  () => `<div class="doc-shop"><strong>${esc(S.settings.bakery_name)}</strong>${S.settings.legal_name ? `<div>${esc(S.settings.legal_name)}</div>` : ''}
  ${S.settings.address ? `<div>${esc(S.settings.address)}</div>` : ''}${S.settings.phone ? `<div>☎ ${esc(S.settings.phone)}</div>` : ''}
  ${S.settings.gstin ? `<div>GSTIN ${esc(S.settings.gstin)}</div>` : ''}${S.settings.fssai ? `<div>FSSAI ${esc(S.settings.fssai)}</div>` : ''}</div>`;
export const fulfilLine = o =>
  `${o.fulfillment === 'delivery' ? '🚚 Delivery' : '🛍 Pickup'} · ${esc(fmtDate(o.pickup_date))}${o.pickup_window ? ` · ${esc(fmtHM(o.pickup_window))}` : ''}`;
// "Discount (STAFF 10%)", or "Complimentary" when the whole bill was given away.
export const discLabel = o =>
  o.bill_kind === 'comp'
    ? 'Complimentary'
    : `Discount${o.discount_code ? ` (${o.discount_code} ${o.discount_flat != null ? money(o.discount_flat) : `${o.discount_pct}%`})` : ''}`;
export const billBanner = o =>
  o.bill_kind === 'return'
    ? `<div><strong>CREDIT NOTE (SALES RETURN)</strong>${o.cancel_reason ? ` · ${esc(o.cancel_reason)}` : ''}</div>`
    : o.bill_kind === 'comp'
      ? `<div><strong>COMPLIMENTARY</strong>${o.comp_reason ? ` · ${esc(o.comp_reason)}` : ''}</div>`
      : o.bill_kind === 'due'
        ? `<div><strong>DUE BILL</strong> · ${esc(o.bill_name || '')} ${esc(o.bill_phone || '')}</div>`
        : '';
export const totalsTable = o => `<table class="doc-totals">
  <tr><td>Subtotal</td><td>${money(o.subtotal)}</td></tr>
  ${o.discount ? `<tr><td>${discLabel(o)}${o.points_used ? ` (incl. ${o.points_used} pts)` : ''}</td><td>−${money(o.discount)}</td></tr>` : ''}
  ${
    gstBreakdown(o).length
      ? gstBreakdown(o)
          .map(([r, v]) => `<tr><td>${gstWord(o)} ${r}%</td><td>${money(v)}</td></tr>`)
          .join('')
      : `<tr><td>${gstWord(o)}</td><td>${money(o.tax)}</td></tr>`
  }
  ${o.delivery_charge ? `<tr><td>${o.stage ? 'Delivery &amp; packing' : 'Delivery'}</td><td>${money(o.delivery_charge)}</td></tr>` : ''}
  ${Math.abs(o.round_off || 0) >= 0.005 ? `<tr><td>Round off</td><td>${o.round_off > 0 ? '+' : '−'}${money(Math.abs(o.round_off))}</td></tr>` : ''}
  <tr class="grand"><td>Total</td><td>${money(o.total)}</td></tr>
  <tr><td>Paid</td><td>${money(o.paid)}</td></tr>
  ${balanceOf(o) > 0.009 ? `<tr class="grand"><td>Balance due</td><td>${money(balanceOf(o))}</td></tr>` : ''}
</table>`;
// Bill number: the invoice number once the bill is complete (26-27/GN/10/0001), else the order number.
export const billNo = o => o.invoice_no || `#${o.id}`;
// A KOT: what one kitchen counter makes, without prices.
export function kotHtml(k, o) {
  const where = k.table_label ? `Table ${k.table_label}${k.round ? ` · round ${k.round}` : ''}` : 'Counter sale';
  return `<div class="receipt page kot">
    <div class="kot-no">${k.kind === 'cancel' ? 'CANCEL ' : ''}KOT ${k.kot_no}</div>
    <h3>${esc(k.counter_name)}</h3>
    <div class="c">${esc(where)}${o?.invoice_no ? `<br>Bill ${esc(o.invoice_no)}` : ''}</div>
    <div class="c">${esc(fmtDateTime(k.created_at))}${k.taken_by ? ` · ${esc(k.taken_by)}` : ''}</div><hr>
    <table>${k.items.map(i => `<tr><td class="kot-q">${fmtQty(i.qty)} ×</td><td><strong>${esc(i.name)}</strong>${i.details ? `<div>${esc(cakeSummary(i.details))}</div>` : ''}${i.note ? `<div>↳ ${esc(i.note)}</div>` : ''}</td></tr>`).join('')}</table>
    ${k.kind === 'cancel' ? '<hr><div class="c"><strong>CANCELLED: do not make these</strong></div>' : ''}
  </div>`;
}
export const kotsHtml = o => (o.kots || []).map(k => kotHtml(k, o)).join('');
export const kotNos = o => (o.kots || []).filter(k => k.kind === 'new').map(k => k.kot_no);
// The till bill, laid out like the shop's thermal bill: header with legal name, FSSAI and GSTIN; bill number, time, source
// and payment; item columns; GST split by rate; round-off; amount due; KOT numbers. Reprints say "Duplicate Copy".
export const money2 = n => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
export const billDateTime = s => (s ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)} ${s.slice(11, 19)}` : '');
export const qtyCell = q => (Number.isInteger(Number(q)) ? String(Number(q)) : Number(q).toFixed(3));
export const payMode = o =>
  o.bill_kind === 'comp'
    ? 'Complimentary'
    : o.payments.length
      ? [...new Set(o.payments.map(p => (METHODS.find(([k]) => k === p.method)?.[1] || p.method).replace(/^\S+\s/, '')))].join(' + ')
      : o.bill_kind === 'due'
        ? 'Due'
        : 'Unpaid';
export const billKind = o =>
  o.platform
    ? `Online · ${o.platform} ${o.platform_order_no || ''}`.trim()
    : o.table_label
      ? `Dine-in · Table ${o.table_label}`
      : o.type === 'sale'
        ? 'Take Away'
        : o.fulfillment === 'delivery'
          ? 'Delivery'
          : 'Pickup';
// R3: goods are handed over only against an invoice with this seal.
export const billSeal = o => {
  const seal =
    o.status === 'cancelled' ? '' : o.bill_kind === 'comp' ? 'COMPLIMENTARY' : balanceOf(o) <= 0.009 ? 'PAID' : o.bill_kind === 'due' ? 'DUE BILL' : '';
  return seal ? `<div class="bill-seal">${seal}</div>${o.accepted_by ? `<div class="c small">Cashier: ${esc(o.accepted_by)}</div>` : ''}` : '';
};
// R80: money taken before the final bill. The advance is the big line; everything else is small, and it is plainly not an invoice.
export const isAdvanceReceipt = o =>
  o.type === 'order' && !o.invoice_no && o.paid > 0.009 && !o.cake_settled_at && !['fulfilled', 'cancelled'].includes(o.status);
export function advanceReceiptHtml(o) {
  const st = S.settings,
    lastPaid = o.payments.at(-1)?.created_at;
  return `<div class="receipt bill page adv-receipt">
    ${o.bill_prints > 0 ? '<div class="c small">Duplicate Copy</div>' : ''}
    <div class="bill-name">${esc(st.bakery_name)}</div>
    <div class="adv-title">ADVANCE RECEIPT</div>
    <div class="adv-label">Advance paid</div>
    <div class="adv-paid">Rs. ${money2(o.paid)}</div>
    <div class="c adv-how">Paid by ${esc(payMode(o))}${lastPaid ? ` · ${esc(billDateTime(lastPaid))}` : ''}</div>
    <div class="adv-note"><strong>NOT A TAX INVOICE</strong><br>This is an estimate only. The final bill may vary based on the final weight.</div>
    <div class="adv-small">
      ${st.legal_name ? `<div class="c">${esc(st.legal_name)}</div>` : ''}
      <div class="c">${esc(st.address || '')}${st.phone ? `<br>Ph: ${esc(st.phone)}` : ''}${st.fssai ? `<br>FSSAI: ${esc(st.fssai)}` : ''}${st.gstin ? `<br>GST: ${esc(st.gstin)}` : ''}</div>
      <div class="bill-meta"><div class="row-lr"><strong>Order #${o.id}</strong><span>${esc(billKind(o))}</span></div>
        ${o.taken_by ? `<div>Taken by: ${esc(o.order_taken_by || o.taken_by)}</div>` : ''}
        ${o.customer_name ? `<div>Customer: ${esc(o.customer_name)} ${esc(o.customer_phone || '')}</div>` : ''}
        <div>${fulfilLine(o)}</div></div>
      <table class="bill-items"><thead><tr><th>Item</th><th class="right">Qty</th><th class="right">Amount</th></tr></thead><tbody>
        ${o.items.map(i => `<tr><td>${esc(itemLabel(i))}</td><td class="right">${qtyCell(i.qty)}</td><td class="right">${money2(i.line_total)}</td></tr>`).join('')}
      </tbody></table>
      <table class="bill-totals"><tbody>
        ${estimateRow('Sub Total', money2(o.subtotal))}
        ${o.discount ? estimateRow(esc(discLabel(o)), `-${money2(o.discount)}`) : ''}
        ${o.tax ? estimateRow(o.tax_inclusive ? 'Includes GST' : 'GST', money2(o.tax)) : ''}
        ${o.delivery_charge ? estimateRow('Delivery &amp; packing', money2(o.delivery_charge)) : ''}
        ${Math.abs(o.round_off || 0) >= 0.005 ? estimateRow('Round off', `${o.round_off > 0 ? '+' : ''}${money2(o.round_off)}`) : ''}
        ${estimateRow('<strong>Estimated total</strong>', `<strong>${money2(o.total)}</strong>`)}
        ${estimateRow('Advance paid', `-${money2(o.paid)}`)}
        ${estimateRow('<strong>Estimated balance</strong>', `<strong>${money2(Math.max(0, balanceOf(o)))}</strong>`)}
      </tbody></table>
      ${st.receipt_footer ? `<div class="c bill-foot">${esc(st.receipt_footer)}</div>` : ''}
    </div>
  </div>`;
}
export function receiptHtml(o) {
  if (isAdvanceReceipt(o)) return advanceReceiptHtml(o);
  const st = S.settings,
    row = (l, v, cls = '') => `<tr class="${cls}"><td>${l}</td><td class="rs">: Rs.</td><td class="right">${v}</td></tr>`;
  const gst = gstBreakdown(o).flatMap(([r, v]) => {
    if (st.gst_split === 'igst') return [row(`IGST @${r.toFixed(2)}`, money2(v))];
    const c = round2(v / 2);
    return [row(`CGST @${(r / 2).toFixed(2)}`, money2(c)), row(`SGST @${(r / 2).toFixed(2)}`, money2(round2(v - c)))];
  });
  // When prices include GST the bill still reads like the shop's old one: prices before tax, GST added back below.
  const incl = !!o.tax_inclusive;
  const ex = (v, r) => (incl ? round2((v * 100) / (100 + (Number(r) || 0))) : v);
  const lines = o.items.map(i => ({ ...i, price: ex(i.unit_price, i.tax_rate), amount: ex(i.line_total, i.tax_rate) }));
  const sub = incl ? round2(lines.reduce((s, i) => s + i.amount, 0)) : o.subtotal;
  // The discount before tax, and the paise left over, so the lines add up to the amount due.
  const disc = incl && o.discount ? round2(sub + o.tax + o.delivery_charge + o.round_off - o.total) : o.discount;
  const ro = incl ? round2(o.total - (sub - disc + o.tax + o.delivery_charge)) : o.round_off;
  const source = o.channel === 'shop' ? 'Online' : o.channel === 'portal' ? 'Portal' : 'Outlet';
  return `<div class="receipt bill page">
    ${o.bill_prints > 0 ? '<div class="c small">Duplicate Copy</div>' : ''}
    <div class="bill-name">${esc(st.bakery_name)}</div>
    ${st.legal_name ? `<div class="c bill-legal">${esc(st.legal_name)}</div>` : ''}
    <div class="c small">${esc(st.address || '')}${st.phone ? `<br>Ph: ${esc(st.phone)}` : ''}${st.fssai ? `<br>FSSAI: ${esc(st.fssai)}` : ''}${st.gstin ? `<br>GST: ${esc(st.gstin)}` : ''}</div>
    <div class="bill-meta"><div class="bill-inv">Inv No: ${esc(billNo(o))}</div>
      <div class="row-lr"><span>Source: ${source}</span><span>${esc(billDateTime(o.type !== 'sale' && o.fulfilled_at ? o.fulfilled_at : o.created_at))}</span></div>
      <div class="row-lr"><span>${o.taken_by ? `By: ${esc(o.taken_by)}` : ''}</span><span class="bill-pay">Pay Mode: ${esc(payMode(o))}</span></div></div>
    <div class="c bill-kind">${esc(billKind(o))}</div>
    ${o.customer_name || o.bill_name ? `<div>Customer: ${esc(o.customer_name || o.bill_name)} ${esc(o.customer_phone || o.bill_phone || '')}</div>` : ''}
    ${o.type !== 'sale' ? `<div>${fulfilLine(o)}</div>` : ''}${billBanner(o)}
    <table class="bill-items"><thead><tr><th>Item</th><th class="right">Qty</th><th class="right">Price</th><th class="right">Amount</th></tr></thead><tbody>
      ${lines.map(i => `<tr><td>${esc(itemLabel(i))}${i.nc_reason ? ' (NC)' : ''}</td><td class="right">${qtyCell(i.qty)}</td><td class="right">${money2(i.price)}</td><td class="right">${money2(i.amount)}</td></tr>`).join('')}
    </tbody></table>
    <table class="bill-totals"><tbody>
      <tr><td>Items: ${o.items.length}</td><td></td><td></td></tr>
      ${row('Sub Total', money2(sub))}
      ${o.discount ? row(esc(discLabel(o)), `-${money2(disc)}`) : ''}
      ${gst.length ? gst.join('') : o.tax ? row('GST', money2(o.tax)) : ''}
      ${o.delivery_charge ? row(o.stage ? 'Delivery &amp; packing' : 'Delivery', money2(o.delivery_charge)) : ''}
      ${Math.abs(ro) >= 0.005 ? row('Round off', `${ro > 0 ? '+' : ''}${money2(ro)}`) : ''}
    </tbody></table>
    <div class="bill-due">Amount Due: ${money2(o.total)}</div>
    ${billSeal(o)}
    ${o.waived ? `<div class="c small">Waived off: ${money2(o.waived)}</div>` : ''}${o.tip ? `<div class="c small">Tip: ${money2(o.tip)} · thank you!</div>` : ''}
    ${o.pax ? `<div class="c small">Pax: ${o.pax}${o.served_by ? ` · Served by ${esc(o.served_by)}` : ''}</div>` : ''}
    ${o.irn ? `<div class="small bill-irn">IRN: ${esc(o.irn)}<br>Ack No: ${esc(o.irn_ack_no || '')} · ${esc(o.irn_ack_date || '')}</div><div class="c"><img class="irn-qr" src="/api/orders/${o.id}/irn-qr.svg" alt="e-invoice QR"></div>` : ''}
    ${o.paid < o.total - 0.009 ? `<div class="c">Paid ${money2(o.paid)} · <strong>Balance ${money2(balanceOf(o))}</strong></div>` : ''}
    ${kotNos(o).length ? `<div class="bill-kot">KOT No: ${kotNos(o).join(', ')}</div>` : ''}
    ${o.points_earned ? `<div class="c">★ You earned ${o.points_earned} loyalty points</div>` : ''}
    ${st.receipt_footer ? `<div class="c bill-foot">${esc(st.receipt_footer)}</div>` : ''}
  </div>`;
}
// Bills printed: the server counts them so reprints say "Duplicate Copy".
export const markPrinted = ids => ids.forEach(id => api(`/orders/${id}/printed`, { method: 'POST' }).catch(() => {}));
export function orderFormHtml(o) {
  return `<div class="doc page">
    <div class="doc-head">${shopHead()}<div class="doc-meta"><div class="doc-title">${o.status === 'quote' ? (o.advance_due ? 'ADVANCE PAYMENT SLIP' : 'QUOTE') : 'ORDER'} #${o.id}</div>
      <div>${fulfilLine(o)}</div>${o.delivery_address ? `<div>${esc(o.delivery_address)}</div>` : ''}
      <div>Taken ${esc(fmtDateTime(o.created_at))}${o.order_taken_by || o.taken_by ? ` by ${esc(o.order_taken_by || o.taken_by)}` : ''}</div></div></div>
    <div class="doc-cust"><strong>${esc(o.customer_name || 'Walk-in')}</strong> ${esc(o.customer_phone || '')} ${esc(o.customer_email || '')}
      ${o.recipient_name || o.recipient_phone ? `<div>Recipient: ${esc(o.recipient_name || '')} ${esc(o.recipient_phone || '')}</div>` : ''}
      ${o.delivery_note ? `<div>${esc(o.delivery_note)}</div>` : ''}</div>
    <table class="doc-items"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead><tbody>
    ${o.items
      .map(
        i => `<tr><td><strong>${esc(i.name)}</strong>${cakeSpecLines(i.details, 'guest')
          .map(([k, v]) => `<div class="spec">${esc(k)}: ${esc(v)}</div>`)
          .join('')}</td>
      <td class="num">${i.qty}</td><td class="num">${money(i.unit_price)}</td><td class="num">${money(i.line_total)}</td></tr>`,
      )
      .join('')}
    </tbody></table>
    ${o.status === 'quote' && depositDue(o) > 0 ? `<div class="doc-notes"><strong>Advance to pay at the cashier: ${money(depositDue(o))}</strong><br>Quote order #${o.id}. The cake is made once the advance is paid.</div>` : ''}
    ${totalsTable(o)}
    ${o.notes ? `<div class="doc-notes"><strong>Notes:</strong> ${esc(o.notes)}</div>` : ''}
    <div class="doc-foot">${esc(S.settings.receipt_footer || '')}</div>
  </div>`;
}
// Each tier drawn as it's built, top of the cake first: sponge, filling, sponge…
export function decoSpecHtml(d) {
  const n = d.tiers.length;
  const tiers = d.tiers
    .map((t, i) => ({ t, i }))
    .reverse()
    .map(({ t, i }) => {
      const stack = [];
      for (let l = t.layers.length - 1; l >= 0; l--) {
        stack.push(`<tr class="sponge"><th>Layer ${l + 1}</th><td>${esc(t.layers[l].name)} sponge</td></tr>`);
        if (l > 0) stack.push(`<tr class="fill"><th>Filling</th><td>${esc(t.fillings[l - 1].name)}</td></tr>`);
      }
      return `<div class="deco-tier"><div class="deco-tier-head">${esc(tierLabel(i, n))}: ${esc(t.size)} · ${t.layers.length} layers${t.servings ? ` · serves ${t.servings}` : ''}</div>
      <table class="deco-spec">${stack.join('')}
        <tr><th>Frosting</th><td><strong>${esc(t.frosting?.name || '—')}</strong></td></tr>
        ${t.decorations?.length ? `<tr><th>Tier deco</th><td>${esc(t.decorations.map(x => x.name).join(', '))}</td></tr>` : ''}</table></div>`;
    })
    .join('');
  const extras = [
    d.decorations?.length && ['Decorations', d.decorations.map(x => x.name).join(', ')],
    d.inscription && ['Inscription', `“${d.inscription}”${d.inscription_color ? ` in ${d.inscription_color}` : ''}`],
    d.notes && ['Decorator notes', d.notes],
    d.voice_notes?.length && ['Voice notes', `🎤 ${d.voice_notes.length} recorded: play them on the order in the app`],
  ].filter(Boolean);
  return `${tiers}
    ${extras.length ? `<table class="deco-spec">${extras.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>` : ''}
    ${d.photos?.length ? `<div class="deco-photos">${d.photos.map(u => `<img src="${esc(u)}" alt="">`).join('')}</div>` : ''}`;
}
// Decorator ticket: everything needed to make the item, deliberately no prices.
export function decoTicketsHtml(o) {
  const items = o.items.filter(isCake);
  return items
    .map(
      (i, n) => `<div class="doc deco page">
    <div class="deco-top"><div><div class="doc-title">DECO TICKET</div><div>Order #${o.id}${items.length > 1 ? ` · item ${n + 1} of ${items.length}` : ''}</div></div>
      <div class="deco-when">${fulfilLine(o)}</div></div>
    <div class="deco-who">For <strong>${esc(o.customer_name || 'Walk-in')}</strong>${o.customer_phone && !o.stage ? ` · ${esc(o.customer_phone)}` : ''} · Taken by ${esc(o.order_taken_by || o.taken_by || '—')}</div>
    ${o.kitchen_by ? `<div class="deco-who">⏰ Kitchen ready by <strong>${esc(fmtWhen(o.kitchen_by))}</strong></div>` : ''}
    <div class="deco-item">${i.qty > 1 ? `${i.qty} × ` : ''}${esc(i.name)}</div>
    ${
      i.details.version === 2
        ? decoSpecHtml(i.details)
        : `<table class="deco-spec">${cakeSpecLines(i.details, 'kitchen')
            .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`)
            .join('')}
        ${
          o.items.some(isAddon)
            ? `<tr><th>Options</th><td>${esc(
                o.items
                  .filter(isAddon)
                  .map(a => `${a.name} × ${fmtQty(a.qty)}${a.details.unit ? ` ${a.details.unit}` : ''}`)
                  .join(', '),
              )}</td></tr>`
            : ''
        }</table>
        ${
          i.details.version === 3 && cakePhotos(i.details).length
            ? `<div class="deco-photos">${cakePhotos(i.details)
                .map(u => `<img src="${esc(u)}" alt="">`)
                .join('')}</div>`
            : ''
        }`
    }
    ${o.notes ? `<div class="doc-notes"><strong>Order notes:</strong> ${esc(o.notes)}</div>` : ''}
    <table class="signoff"><tr><td>Stacked by</td><td>Iced by</td><td>Decorated by</td><td>Checked by</td></tr><tr><td></td><td></td><td></td><td></td></tr></table>
  </div>`,
    )
    .join('');
}
export function packingSlipHtml(o) {
  return `<div class="doc page">
    <div class="doc-head">${shopHead()}<div class="doc-meta"><div class="doc-title">PACKING SLIP #${o.id}</div>
      <div>${fulfilLine(o)}</div>${o.storage_spot ? `<div>Spot: <strong>${esc(o.storage_spot)}</strong></div>` : ''}</div></div>
    <div class="doc-cust"><strong>${esc(o.customer_name || 'Walk-in')}</strong> ${esc(o.customer_phone || '')}
      ${o.delivery_address ? `<div>${esc(o.delivery_address)}</div>` : ''}</div>
    <table class="doc-items"><thead><tr><th style="width:40px">✓</th><th class="num" style="width:60px">Qty</th><th>Item</th></tr></thead><tbody>
    ${o.items.map(i => `<tr><td><span class="box"></span></td><td class="num">${i.qty}</td><td>${esc(itemLabel(i))}${i.details?.inscription || i.details?.message ? `<div class="spec">“${esc(i.details.inscription || i.details.message)}”</div>` : ''}${i.details?.kind === 'bundle' ? `<div class="spec">${esc(bundleText(i.details))}${i.details.notes ? ` · ${esc(i.details.notes)}` : ''}</div>` : ''}</td></tr>`).join('')}
    </tbody></table>
    ${
      balanceOf(o) <= 0.009
        ? '<div class="doc-paid">PAID IN FULL</div>'
        : o.type === 'wholesale'
          ? `<div class="doc-paid">ON ACCOUNT · ${money(balanceOf(o))} to invoice</div>`
          : `<div class="doc-due">COLLECT ${money(balanceOf(o))} AT PICKUP OR DELIVERY</div>`
    }
    ${o.notes ? `<div class="doc-notes"><strong>Notes:</strong> ${esc(o.notes)}</div>` : ''}
    <table class="signoff"><tr><td>Packed by</td><td>Checked by</td><td>Boxes</td><td>Received by</td></tr><tr><td></td><td></td><td></td><td></td></tr></table>
  </div>`;
}
export async function printOrders(ids, kind) {
  try {
    const orders = await api(`/orders-bulk?ids=${ids.join(',')}`);
    const fn = { deco: decoTicketsHtml, form: orderFormHtml, packing: packingSlipHtml, receipt: receiptHtml, invoice: invoiceHtml, kot: kotsHtml }[kind];
    const html = orders.map(fn).join('');
    if (!html) return toast(kind === 'deco' ? 'No custom items to print a deco ticket for' : 'Nothing to print', true);
    // A bill already printed is a reprint: the server checks the right (or asks a manager) before the copy prints.
    if (kind === 'receipt') for (const o of orders.filter(x => x.bill_prints > 0)) await api(`/orders/${o.id}/printed`, { method: 'POST' });
    printHtml(html);
    if (kind === 'receipt') markPrinted(orders.filter(x => !(x.bill_prints > 0)).map(o => o.id));
  } catch (e) {
    fail(e);
  }
}
// The cashier collects a booked cake's advance; once it is paid the order is confirmed and goes to the kitchen.
export async function collectAdvance(o) {
  const pays = await payModal({ title: `Advance · cake order #${o.id}`, due: depositDue(o), minimum: 0.01 });
  if (!pays) return false;
  try {
    const after = await api(`/orders/${o.id}/payments`, { method: 'POST', body: { payments: pays, ...seenPaid(o), taken_by: staff() } });
    toast(
      after.status === 'open'
        ? `✅ Advance received. Cake #${o.id} is confirmed and sent to the kitchen`
        : `Payment recorded. ${money(depositDue(after))} more is needed before it goes to the kitchen`,
    );
    printOrders([o.id], 'receipt');
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}
// R2: the cashier collects a bill a biller sent, in full, and prints the receipt.
export async function collectBill(o) {
  const pays = await payModal({ title: `Collect · bill ${billNo(o)}`, due: balanceOf(o) });
  if (!pays) return false;
  try {
    await api(`/orders/${o.id}/payments`, { method: 'POST', body: { payments: pays, ...seenPaid(o), taken_by: staff() } });
    toast(`✅ Bill ${billNo(o)} paid`);
    printOrders([o.id], 'receipt');
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}
