// New sale: the bill side, tables, held bills, discounts and paying.
import { api } from './api.js';
import { $, $$, S, esc, fail, fmtDate, money, round2, staff, toast, todayStr } from './basics.js';
import { cart, freshCart, keepCart, setCart } from './cart.js';
import { askManager, confirmBox, modal, withOverride } from './dialogs.js';
import { bundlePicker } from './item-pickers.js';
import { deliveryCharges, loyalty, windows } from './navigation.js';
import { doneModal, estimateDone } from './orders.js';
import { payModal, pickCustomer } from './payment.js';
import { heldCartsModal, holdCart, pickTable, sendRound, sentLinesHtml, tableChip, voidTab, voidTabItem } from './pos-tables.js';
import { cartTotals, choicePicker, fmtKg, isWeighed, weightBox } from './pos.js';
import { cakeSummary } from './shared.js';
import { codeOff, featureOn, has } from './sign-in.js';

export const kitchenCats = () => new Set((S.counters || []).filter(c => c.active).flatMap(c => c.categories.map(x => x.toLowerCase())));
export const isKitchenLine = l => {
  const p = l.product_id && S.products?.find(x => x.id === l.product_id);
  return !!p && kitchenCats().has(String(p.category).toLowerCase());
};
// The lines on the bill: at a table, what was already sent plus the new ones.
export const billLines = () => [...(cart.mode === 'table' && cart.tab ? cart.tab.items.filter(i => !i.void) : []), ...cart.lines];
// One line of text, e.g. a kitchen note or a reason. Resolves to the text, or null if closed.
export function textBox({ title, label, value = '', placeholder = '', ok = 'Save', required = false }) {
  return new Promise(resolve => {
    let out = null;
    const m = modal({
      title,
      body: `<label class="field">${esc(label)}<input id="tx-v" maxlength="120" value="${esc(value)}" placeholder="${esc(placeholder)}"></label>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="tx-ok">${esc(ok)}</button>`,
      onClose: () => resolve(out),
    });
    const done = () => {
      const v = $('#tx-v', m.el).value.trim();
      if (required && !v) return toast(`Enter the ${label.toLowerCase()}`, true);
      out = v;
      m.close();
    };
    $('#tx-ok', m.el).onclick = done;
    $('#tx-v', m.el).onkeydown = e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        done();
      }
    };
    setTimeout(() => $('#tx-v', m.el).focus(), 30);
  });
}
export function paintCart() {
  keepCart();
  const el = $('#pos-cart');
  if (!el) return;
  const t = cartTotals();
  const c = cart.customer;
  const L = loyalty();
  const maxRewards = c?.loyalty_member && L.enabled && L.rewardPoints ? Math.floor(c.loyalty_points / L.rewardPoints) : 0;
  if (cart.rewards > maxRewards) cart.rewards = maxRewards;
  const isOrder = cart.mode === 'order';
  const isTable = cart.mode === 'table';
  const hasItems = billLines().length > 0;

  // R77: a redraw keeps your place in a long bill, and a new item comes into view.
  const scrolled = $('.cart-lines', el)?.scrollTop ?? 0,
    grew = cart.lines.length > Number(el.dataset.lines || 0);
  el.innerHTML = `
    <div class="cart-head">
      <div class="seg"><button class="${cart.mode === 'sale' ? 'on' : ''}" data-mode="sale">Walk-in sale</button>${featureOn('tables') || isTable ? `<button class="${isTable ? 'on' : ''}" data-mode="table">🍽 Table</button>` : ''}<button class="${isOrder ? 'on' : ''}" data-mode="order">Future order</button></div>
      ${isTable ? tableChip() : ''}
      ${
        c
          ? `<div class="cust-chip">
          <div><strong>${esc(c.name)}</strong> <span class="muted small">${esc(c.phone || '')}</span>
            ${c.loyalty_member ? `<div class="small loyal-txt">★ ${c.loyalty_points} points${maxRewards ? ` · ${maxRewards} reward${maxRewards > 1 ? 's' : ''} available` : ''}</div>` : ''}</div>
          <div class="row">${!c.loyalty_member && L.enabled ? '<button class="btn sm" data-act="join">★ Join loyalty</button>' : ''}<button class="btn sm" data-act="cust">Change</button><button class="btn sm" data-act="nocust">✕</button></div>
        </div>`
          : `<button class="btn block" data-act="cust">👤 ${isOrder ? 'Choose customer (required)' : 'Add customer (optional)'}</button>`
      }
      ${
        isOrder
          ? `
        <div class="seg"><button class="${cart.fulfillment === 'pickup' ? 'on' : ''}" data-ful="pickup">🛍 Pickup</button><button class="${cart.fulfillment === 'delivery' ? 'on' : ''}" data-ful="delivery">🚚 Delivery</button></div>
        <div class="row">
          <input type="date" id="ct-date" class="grow" value="${esc(cart.pickup_date)}" min="${todayStr()}">
          <select id="ct-win" class="grow"><option value="">Any time</option>${windows()
            .map(w => `<option ${w === cart.pickup_window ? 'selected' : ''}>${esc(w)}</option>`)
            .join('')}</select>
        </div>
        ${
          cart.fulfillment === 'delivery'
            ? `
          <input id="ct-addr" placeholder="Delivery address" value="${esc(cart.address)}">
          <select id="ct-dc"><option value="0">No delivery charge</option>${deliveryCharges()
            .map(
              d => `<option value="${d.amount}" ${Number(cart.delivery_charge) === d.amount ? 'selected' : ''}>${esc(d.label)} · ${money(d.amount)}</option>`,
            )
            .join('')}</select>`
            : ''
        }
        <input id="ct-notes" placeholder="Order notes (optional)" value="${esc(cart.notes)}">
        <div id="ct-rules"></div>`
          : ''
      }
    </div>
    <div class="cart-lines">${isTable ? sentLinesHtml() : ''}${
      cart.lines.length
        ? cart.lines
            .map(
              l => `
      <div class="cart-line" data-key="${l.key}">
        <div><div class="nm">${esc(l.name)}</div>
          ${l.details && cakeSummary(l.details) ? `<div class="small muted">${esc(cakeSummary(l.details))}</div>` : ''}${l.details?.kind === 'bundle' ? '<button class="link small" data-act="editbundle">Change choices</button>' : ''}
          <div class="ln-meta"><span class="small muted">${money(l.unit_price)}${isWeighed(l) ? '/kg' : ' each'}</span>${l.details?.kind === 'choice' ? '<button class="link small" data-act="editchoice">Change</button>' : ''}${!isOrder ? `<button class="link small ${l.nc ? 'warn-text' : ''}" data-act="nc">${l.nc ? `🆓 No charge: ${esc(l.nc)}` : '🆓 NC'}</button> ` : ''}${isKitchenLine(l) ? `<button class="link small" data-act="note">${l.note ? `↳ ${esc(l.note)}` : '✎ Kitchen note'}</button>` : ''}</div></div>
        <div class="qty">${
          isWeighed(l)
            ? `<button class="qty-n" data-act="qty" title="Change the weight">${fmtKg(l.qty)}</button>`
            : `<button data-act="dec">−</button><button class="qty-n" data-act="qty" title="Type the quantity">${l.qty}</button><button data-act="inc">+</button>`
        }</div>
        <div class="right">${l.nc ? `<s class="muted small">${money(l.qty * l.unit_price)}</s><br><strong>${money(0)}</strong>` : `<strong>${money(l.qty * l.unit_price)}</strong>`}</div>
      </div>`,
            )
            .join('')
        : hasItems
          ? ''
          : '<div class="empty">Tap products to add them</div>'
    }</div>
    <div class="cart-foot">
      <div class="row small">
        <button class="btn sm ${cart.discount.code ? 'primary' : ''}" data-act="disc">🏷 ${cart.discount.code ? `${esc(cart.discount.code)}: −${money(t.manual)}` : 'Discount'}</button>
        ${
          !isOrder
            ? `<button class="btn sm" data-act="due" ${hasItems ? '' : 'disabled'}>🧾 Due bill</button>
          <button class="btn sm" data-act="comp" ${hasItems ? '' : 'disabled'}>🎁 Complimentary</button>
          ${S.settings.feature_bill_extras === '1' ? `<button class="btn sm ${extrasText() ? 'primary' : ''}" data-act="extras">👪 ${esc(extrasText() || 'Pax · waiter · tip · online')}</button>` : ''}`
            : ''
        }
        ${maxRewards ? `<button class="btn sm ${cart.rewards ? 'primary' : ''}" data-act="reward">★ ${cart.rewards ? `Using ${cart.rewards} reward${cart.rewards > 1 ? 's' : ''}` : `Use reward (−${money(L.rewardValue)})`}</button>` : ''}
      </div>
      <div class="totals">
        <div><span>Subtotal</span><span>${money(t.sub)}</span></div>
        ${t.disc ? `<div><span>${t.offer && !cart.discount.code ? `🎁 ${esc(t.offer.name)}` : 'Discount'}</span><span>−${money(t.disc)}</span></div>` : ''}
        ${Number(cart.extra.tip) > 0 && !isOrder ? `<div class="small muted"><span>Tip (not in the bill)</span><span>${money(Number(cart.extra.tip))}</span></div>` : ''}
        ${t.incl ? '' : `<div><span>GST</span><span>${money(t.tax)}</span></div>`}
        ${t.dc ? `<div><span>Delivery</span><span>${money(t.dc)}</span></div>` : ''}
        ${t.ro ? `<div class="small muted"><span>Round off</span><span>${t.ro > 0 ? '+' : '−'}${money(Math.abs(t.ro))}</span></div>` : ''}
        <div class="grand"><span>Total</span><span>${money(t.total)}</span></div>
        ${t.incl ? `<div class="small muted"><span>Includes GST</span><span>${money(t.tax)}</span></div>` : ''}
      </div>
      <div class="row">
        <button class="btn" data-act="clear" ${cart.lines.length ? '' : 'disabled'}>Clear</button>
        ${!isTable ? `<button class="btn" data-act="hold" ${cart.lines.length ? '' : 'disabled'} title="Park this bill and serve the next customer">⏸ Hold</button>` : ''}
        <button class="btn ${S.held?.length ? 'primary' : ''}" data-act="held" title="Bills on hold at this shop">📋 Held${S.held?.length ? ` (${S.held.length})` : ''}</button>
        ${isOrder ? `<button class="btn" data-act="quote" ${cart.lines.length ? '' : 'disabled'}>Save quote</button>` : ''}
        ${isTable ? `<button class="btn" data-act="send" ${cart.lines.length && cart.tab ? '' : 'disabled'}>🍳 Send to kitchen</button>` : ''}
        <button class="btn primary big grow" data-act="checkout" ${hasItems ? '' : 'disabled'}>${!has('bill.collect') ? `Send to cashier · ${money(t.total)}` : isOrder ? 'Place order' : isTable ? `Bill ${money(t.total)}` : `Charge ${money(t.total)}`}</button>
      </div>
    </div>`;
  const billList = $('.cart-lines', el);
  billList.scrollTop = grew ? billList.scrollHeight : scrolled;
  el.dataset.lines = cart.lines.length;

  el.onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    const lineEl = e.target.closest('.cart-line');
    const line = lineEl && cart.lines.find(l => l.key === Number(lineEl.dataset.key));
    if (b.dataset.mode) {
      if (cart.replaces_estimate && b.dataset.mode !== 'sale')
        return toast('This estimate came back from the cashier: it goes out again as a walk-in bill', true);
      cart.mode = b.dataset.mode;
      return paintCart();
    }
    if (b.dataset.voiditem) return voidTabItem(Number(b.dataset.voiditem));
    if (b.dataset.ful) {
      cart.fulfillment = b.dataset.ful;
      if (b.dataset.ful === 'delivery' && !cart.address) cart.address = cart.customer?.address || '';
      return paintCart();
    }
    switch (b.dataset.act) {
      case 'inc':
        line.qty++;
        break;
      case 'qty': {
        if (isWeighed(line)) {
          const kg = await weightBox(
            S.products.find(x => x.id === line.product_id),
            line.qty,
          );
          if (kg) line.qty = kg;
          break;
        }
        const v = await textBox({ title: line.name, label: 'Quantity', value: String(line.qty), ok: 'Set' });
        const n = Math.round(Number(v));
        if (v !== null && n > 0) line.qty = n;
        else if (v !== null && v.trim() !== '') toast('Enter a whole number above 0', true);
        break;
      }
      case 'dec':
        line.qty--;
        if (line.qty <= 0) cart.lines = cart.lines.filter(l => l !== line);
        break;
      case 'editbundle': {
        const bp = S.products.find(p => p.id === line.product_id);
        const upd = bp && (await bundlePicker(bp, line));
        if (upd) Object.assign(line, upd);
        break;
      }
      case 'editchoice': {
        const cp = S.products.find(p => p.id === line.product_id);
        const upd = cp && (await choicePicker(cp, line));
        if (upd) Object.assign(line, upd);
        break;
      }
      case 'cust': {
        const picked = await pickCustomer();
        if (picked) {
          cart.customer = picked;
          cart.rewards = 0;
          if (!cart.address) cart.address = picked.address || '';
        }
        break;
      }
      case 'nocust':
        cart.customer = null;
        cart.rewards = 0;
        break;
      case 'join':
        try {
          cart.customer = await api(`/customers/${cart.customer.id}/loyalty`, { method: 'POST' });
          toast('🎉 Joined the loyalty program');
        } catch (er) {
          fail(er);
        }
        break;
      case 'reward':
        cart.rewards = cart.rewards >= maxRewards ? 0 : cart.rewards + 1;
        break;
      case 'disc':
        await discountModal();
        break;
      case 'nc': {
        if (line.nc) {
          delete line.nc;
          break;
        }
        const v = await textBox({
          title: `${line.name}: no charge`,
          label: 'Why is it free?',
          placeholder: 'e.g. Regular guest, replacement, tasting',
          ok: 'Give free',
        });
        if (v && v.trim()) line.nc = v.trim();
        else if (v !== null) toast('Say why it is free', true);
        break;
      }
      case 'extras':
        await extrasModal();
        break;
      case 'clear':
        if (await confirmBox('Clear this cart?', 'Clear', true)) setCart(freshCart());
        break;
      case 'hold':
        await holdCart();
        break;
      case 'held':
        await heldCartsModal();
        break;
      case 'note': {
        const v = await textBox({ title: line.name, label: 'Note for the kitchen', value: line.note || '', placeholder: 'e.g. less spicy, no onion' });
        if (v !== null) line.note = v;
        break;
      }
      case 'table': {
        const tb = await pickTable();
        if (tb) cart.tab = tb;
        break;
      }
      case 'voidtab':
        await voidTab();
        return;
      case 'send':
        await sendRound();
        return;
      case 'checkout':
        await checkout();
        return;
      case 'quote':
        await checkout(true);
        return;
      case 'due':
        await checkout(false, 'due');
        return;
      case 'comp':
        await checkout(false, 'comp');
        return;
      case 'earliest':
        cart.pickup_date = b.dataset.d;
        break;
      default:
        return;
    }
    paintCart();
  };
  const bind = (id, key, num = false, repaint = false) => {
    const i = $(id, el);
    if (!i) return;
    i.addEventListener(i.tagName === 'SELECT' || i.type === 'date' ? 'change' : 'input', () => {
      cart[key] = num ? Number(i.value) : i.value;
      if (repaint) paintCart();
    });
  };
  bind('#ct-date', 'pickup_date');
  bind('#ct-win', 'pickup_window');
  bind('#ct-addr', 'address');
  bind('#ct-notes', 'notes');
  scheduleOffer();
  bind('#ct-dc', 'delivery_charge', true, true);
  $('#ct-date', el)?.addEventListener('change', scheduleRuleCheck);
  if (isOrder) scheduleRuleCheck();
}
// A 10-digit Indian mobile (6-9 first), from whatever was typed; null if it isn't one.
export const mobileOf = v => {
  const d = String(v || '')
    .replace(/\D/g, '')
    .replace(/^(91|0)(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(d) ? d : null;
};
// Only the owner's discount codes can be given; a code may ask for the staff member's mobile.
export function discountModal() {
  return new Promise(resolve => {
    const codes = S.discountCodes || [];
    let pick = codes.find(c => c.code === cart.discount.code) || null;
    const m = modal({
      title: 'Discount',
      body: codes.length
        ? `<div class="pay-methods">${codes.map(c => `<button class="opt" data-code="${esc(c.code)}">${esc(c.name)}<br><strong>${esc(codeOff(c))}</strong> <span class="small muted">${esc(c.code)}</span></button>`).join('')}</div>
        <div id="dm-mob"><div class="spacer"></div><label class="field">Staff mobile number<input id="dm-ref" inputmode="numeric" maxlength="14" value="${esc(cart.discount.ref || '')}" placeholder="10-digit mobile"></label></div>
        <p class="small muted">Only the discounts the owner has set up can be given.${has('disc.code') ? '' : ' <strong>A supervisor approves the code with their PIN when the bill is sent.</strong>'}</p>`
        : '<p>No discounts are set up yet. The owner adds them in Settings on the dashboard.</p>',
      foot: `<button class="btn" id="dm-clear">Remove discount</button>${codes.length ? '<button class="btn primary" id="dm-ok">Apply</button>' : ''}`,
      onClose: resolve,
    });
    const paint = () => {
      $$('[data-code]', m.el).forEach(b => b.classList.toggle('sel', b.dataset.code === pick?.code));
      const mob = $('#dm-mob', m.el);
      if (mob) mob.style.display = pick?.needs_mobile ? '' : 'none';
      if (pick?.needs_mobile) setTimeout(() => $('#dm-ref', m.el)?.focus(), 30);
    };
    m.el.addEventListener('click', e => {
      const b = e.target.closest('[data-code]');
      if (b) {
        pick = codes.find(c => c.code === b.dataset.code);
        paint();
      }
    });
    $('#dm-clear', m.el).onclick = () => {
      cart.discount = freshCart().discount;
      m.close();
    };
    $('#dm-ok', m.el)?.addEventListener('click', () => {
      if (!pick) return toast('Choose a discount', true);
      let ref = '';
      if (pick.needs_mobile) {
        ref = mobileOf($('#dm-ref', m.el).value);
        if (!ref) return toast("Enter the staff member's 10-digit mobile number", true);
      }
      cart.discount = { code: pick.code, kind: pick.kind, pct: pick.pct, amount: pick.amount, name: pick.name, ref };
      m.close();
    });
    paint();
  });
}
// Due bill: the customer takes the goods now and pays later. Name and mobile are required.
export function dueBillModal(total) {
  return new Promise(resolve => {
    let out = null;
    const c = cart.customer;
    const m = modal({
      title: `Due bill · ${money(total)}`,
      body: `<div class="form">
          <label class="field">Name<input id="db-name" value="${esc(c?.name || '')}" maxlength="80"></label>
          <label class="field">Mobile number<input id="db-phone" inputmode="numeric" maxlength="14" value="${esc(c?.phone || '')}" placeholder="10-digit mobile"></label>
</div>
        <p class="small muted">${has('bill.collect') ? 'Saved as a due bill. Finance settles it on the dashboard.' : 'The cashier accepts it, and the due bill is generated then. Finance settles it on the dashboard.'}</p>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="db-ok">${has('bill.collect') ? 'Save due bill' : 'Send to cashier'}</button>`,
      onClose: () => resolve(out),
    });
    $('#db-ok', m.el).onclick = () => {
      const name = $('#db-name', m.el).value.trim(),
        phone = mobileOf($('#db-phone', m.el).value);
      if (!name) return toast("Enter the customer's name", true);
      if (!phone) return toast('Enter a 10-digit mobile number', true);
      out = { name, phone };
      m.close();
    };
    setTimeout(() => $('#db-name', m.el).focus(), 30);
  });
}
// Complimentary bill: the goods are given free. A reason is required, and a supervisor approves it.
export const COMP_REASONS = ['Staff meal', 'Customer complaint / goodwill', 'Tasting sample', 'Owner / family', 'Event or sponsorship', 'Other'];
export function compModal(value) {
  return new Promise(resolve => {
    let out = null;
    const m = modal({
      title: `Complimentary bill · ${money(value)}`,
      body: `<div class="form">
          <label class="field full">Reason<select id="cp-reason"><option value="">Choose…</option>${COMP_REASONS.map(r => `<option>${esc(r)}</option>`).join('')}</select></label>
          <label class="field full">Note<input id="cp-note" maxlength="120" placeholder="Details (needed for Other)"></label>
          <label class="field">Given to (optional)<input id="cp-name" maxlength="80" value="${esc(cart.customer?.name || '')}"></label>
          <label class="field">Mobile (optional)<input id="cp-phone" inputmode="numeric" maxlength="14" value="${esc(cart.customer?.phone || '')}"></label></div>
        <p class="small muted">The items leave stock, but the bill is ₹0 with no GST. A supervisor's PIN approves it, and it shows in the Discounts &amp; dues report.</p>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="cp-ok">Continue</button>`,
      onClose: () => resolve(out),
    });
    $('#cp-ok', m.el).onclick = () => {
      const r = $('#cp-reason', m.el).value,
        note = $('#cp-note', m.el).value.trim(),
        rawPhone = $('#cp-phone', m.el).value.trim();
      if (!r) return toast('Choose a reason', true);
      if (r === 'Other' && !note) return toast('Write a note for “Other”', true);
      const phone = rawPhone ? mobileOf(rawPhone) : '';
      if (rawPhone && !phone) return toast('Enter a 10-digit mobile number, or leave it empty', true);
      out = { reason: note ? `${r}: ${note}` : r, name: $('#cp-name', m.el).value.trim(), phone };
      m.close();
    };
  });
}
export const cartItems = () =>
  cart.lines.map(({ product_id, name, qty, unit_price, details, note, nc }) => ({ product_id, name, qty, unit_price, details, note, ...(nc ? { nc } : {}) }));
// Pax, waiter, tip and online-platform details for the bill (walk-in sales and tables).
export const extrasText = () => {
  const e = cart.extra;
  return [
    e.pax ? `${e.pax} pax` : '',
    e.served_by,
    e.platform ? `${e.platform} ${e.platform_order_no}`.trim() : '',
    Number(e.tip) > 0 ? `tip ${money(Number(e.tip))}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
};
export const extrasBody = () => {
  if (cart.mode === 'order') return {};
  const e = cart.extra;
  return {
    pax: Number(e.pax) || undefined,
    served_by: e.served_by || undefined,
    platform: e.platform || undefined,
    platform_order_no: e.platform ? e.platform_order_no : undefined,
    tip: Number(e.tip) > 0 ? { amount: Number(e.tip), method: e.tip_method } : undefined,
  };
};
export const platformNames = () =>
  String(S.settings.platforms || '')
    .split('\n')
    .map(l => l.split('|')[0].trim())
    .filter(Boolean);
export async function extrasModal() {
  if (!S.staffNames) S.staffNames = await api('/staff-names').catch(() => []);
  const e = cart.extra,
    isTable = cart.mode === 'table';
  const pax = e.pax || (isTable ? cart.tab?.pax || '' : ''),
    srv = e.served_by || (isTable ? cart.tab?.served_by || '' : '');
  const m = modal({
    title: 'Bill details',
    body: `<div class="form">
      <label class="field">Persons (pax)<input id="bx-pax" type="number" min="1" max="999" inputmode="numeric" value="${esc(pax)}"></label>
      <label class="field">Served by<select id="bx-srv"><option value="">—</option>${S.staffNames.map(n => `<option ${n === srv ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
      ${
        isTable
          ? ''
          : `<label class="field">Order from<select id="bx-plat"><option value="">This counter</option>${platformNames()
              .map(p => `<option ${p === e.platform ? 'selected' : ''}>${esc(p)}</option>`)
              .join('')}</select></label>
      <label class="field">Platform order no.<input id="bx-pno" maxlength="40" value="${esc(e.platform_order_no)}"></label>`
      }
      <label class="field">Tip (not part of the bill)<input id="bx-tip" type="number" min="0" step="1" inputmode="decimal" value="${esc(e.tip)}"></label>
      <label class="field">Tip paid by<select id="bx-tipm">${[
        ['cash', 'Cash'],
        ['card', 'Card'],
        ['upi', 'UPI'],
        ['other', 'Other'],
      ]
        .map(([k, l]) => `<option value="${k}" ${k === e.tip_method ? 'selected' : ''}>${l}</option>`)
        .join('')}</select></label>
    </div><p class="small muted">A cash tip goes into the drawer. For Swiggy, Zomato and other platforms the commission comes from Settings → Online platforms.</p>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn" id="bx-clear">Clear</button><button class="btn primary" id="bx-ok">Done</button>',
  });
  $('#bx-clear', m.el).onclick = () => {
    cart.extra = freshCart().extra;
    m.close();
    paintCart();
  };
  $('#bx-ok', m.el).onclick = async () => {
    const plat = $('#bx-plat', m.el)?.value || '',
      pno = ($('#bx-pno', m.el)?.value || '').trim();
    if (plat && !pno) return toast(`Enter the ${plat} order number`, true);
    cart.extra = {
      pax: $('#bx-pax', m.el).value,
      served_by: $('#bx-srv', m.el).value,
      platform: plat,
      platform_order_no: plat ? pno : '',
      tip: $('#bx-tip', m.el).value,
      tip_method: $('#bx-tipm', m.el).value,
    };
    if (isTable && cart.tab) {
      try {
        cart.tab = await api(`/tabs/${cart.tab.id}`, { method: 'PUT', body: { pax: Number(cart.extra.pax) || null, served_by: cart.extra.served_by || null } });
      } catch (er) {
        return fail(er);
      }
    }
    m.close();
    paintCart();
  };
}
// The automatic or buy-get offer the server will give on these items (checked shortly after the cart changes).
export let offerSig = '',
  offerTimer = null;
export const offerItems = () => [
  ...(cart.mode === 'table' && cart.tab
    ? cart.tab.items.filter(i => !i.void).map(({ product_id, name, qty, unit_price, details }) => ({ product_id, name, qty, unit_price, details }))
    : []),
  ...cartItems(),
];
export async function fetchOffer() {
  if (cart.mode === 'order') {
    cart.offer = null;
    return false;
  }
  const items = offerItems(),
    sig = JSON.stringify([items, cart.discount.code]);
  offerSig = sig;
  const r = items.length ? await api('/offers/check', { method: 'POST', body: { items, code: cart.discount.code || undefined } }).catch(() => null) : null;
  if (sig !== offerSig) return false;
  const next = r && r.value > 0 ? { code: r.code, name: r.name, kind: r.kind, auto: r.auto, value: r.value } : null;
  const changed = JSON.stringify(next) !== JSON.stringify(cart.offer);
  cart.offer = next;
  return changed;
}
export function scheduleOffer() {
  const sig = JSON.stringify([cart.mode === 'order' ? null : offerItems(), cart.discount.code]);
  if (sig === offerSig) return;
  offerSig = sig;
  clearTimeout(offerTimer);
  offerTimer = setTimeout(async () => {
    if (await fetchOffer()) paintCart();
  }, 300);
}
// Live check of order rules while a future order is being built.
export let ruleTimer;
export function scheduleRuleCheck() {
  clearTimeout(ruleTimer);
  ruleTimer = setTimeout(checkCartRules, 250);
}
export async function checkCartRules() {
  const box = $('#ct-rules');
  if (!box) return;
  if (cart.mode !== 'order' || !cart.lines.length || !cart.pickup_date) {
    box.innerHTML = '';
    return;
  }
  let r;
  try {
    r = await api('/check-order', { method: 'POST', body: { type: 'order', pickup_date: cart.pickup_date, items: cartItems() } });
  } catch {
    return;
  }
  const el = $('#ct-rules');
  if (!el) return;
  el.innerHTML = r.violations.length
    ? `<div class="rules-warn"><strong>⚠ Can't take this as it is</strong>
    <ul>${r.violations.map(v => `<li>${esc(v)}</li>`).join('')}</ul>
    <div class="row small">${r.earliest && r.earliest > cart.pickup_date ? `<button class="btn sm" data-act="earliest" data-d="${r.earliest}">Use ${esc(fmtDate(r.earliest))}</button>` : ''}
      <span class="muted">or a supervisor can override</span></div></div>`
    : '';
}
export function depositChoice(required, paid) {
  return new Promise(resolve => {
    let v = null;
    const m = modal({
      title: 'Deposit below the minimum',
      body: `<p>${money(paid)} paid. A deposit of <strong>${money(required)}</strong> (${esc(S.settings.deposit_required_pct)}%) confirms the order.</p>
        <p class="small muted">Saved as a quote, it stays off production until the deposit is paid. You can send the customer a payment link.</p>`,
      foot: `<button class="btn" data-close>Back</button><button class="btn" data-v="confirm">Confirm anyway (supervisor)</button><button class="btn primary" data-v="quote">Save as quote</button>`,
      onClose: () => resolve(v),
    });
    m.el.addEventListener('click', e => {
      const b = e.target.closest('[data-v]');
      if (b) {
        v = b.dataset.v;
        m.close();
      }
    });
  });
}
export async function checkout(asQuote = false, kind = null) {
  // A table's new items go to the kitchen first; the bill is for everything on the table.
  const isTable = cart.mode === 'table';
  if (isTable) {
    if (!cart.tab) return toast('Choose a table first', true);
    if (cart.lines.length && !(await sendRound())) return;
    if (!cart.tab.items.some(i => !i.void)) return toast('Nothing on this table yet', true);
  }
  clearTimeout(offerTimer);
  await fetchOffer();
  const t = cartTotals();
  const isOrder = cart.mode === 'order';
  let extra = {};
  if (isOrder) {
    if (!cart.customer) {
      toast('Choose a customer for the order', true);
      const c = await pickCustomer();
      if (!c) return;
      cart.customer = c;
      paintCart();
      return;
    }
    if (!cart.pickup_date) return toast('Pick a date', true);
    if (cart.fulfillment === 'delivery' && !cart.address.trim()) return toast('Enter the delivery address', true);
  }
  let pin;
  if (isOrder) {
    const r = await api('/check-order', { method: 'POST', body: { type: 'order', pickup_date: cart.pickup_date, items: cartItems() } }).catch(() => ({
      violations: [],
    }));
    if (r.violations.length) {
      pin = await askManager(r.violations);
      if (!pin) return;
    }
  }
  const reqPct = Number(S.settings.deposit_required_pct) || 0;
  const required = Math.ceil(round2((t.total * reqPct) / 100));
  let payments = [];
  // R2, R3: without the right to take payments, the bill (or the order's deposit) goes to the cashier. So do due and complimentary bills (maker-checker).
  const toCashier = !has('bill.collect');
  if (toCashier) extra = { to_cashier: true };
  if (kind === 'due') {
    const d = await dueBillModal(t.total);
    if (!d) return;
    extra = { ...extra, due_bill: { name: d.name, phone: d.phone } };
  } else if (kind === 'comp') {
    const c = await compModal(t.sub);
    if (!c) return;
    extra = { ...extra, complimentary: c, discount_code: null };
    pin = await askManager([`Complimentary bill worth ${money(t.sub)}: ${c.reason}`], { title: 'Manager approval', action: 'Approve' });
    if (!pin) return;
  } else if (!toCashier && !asQuote) {
    if (isOrder) {
      const dep = round2((t.total * (Number(S.settings.deposit_pct) || 0)) / 100);
      const suggestions = [];
      if (dep > 0 && dep < t.total) suggestions.push([`Deposit ${S.settings.deposit_pct}%`, dep]);
      if (required > 0 && required < t.total && required !== dep) suggestions.push([`Minimum ${reqPct}%`, required]);
      payments = await payModal({ title: 'Payment for order', due: t.total, minimum: 0, suggestions, wallet: cart.customer?.wallet_balance || 0 });
    } else {
      payments = await payModal({ title: 'Charge', due: t.total, platform: cart.extra.platform, wallet: cart.customer?.wallet_balance || 0 });
    }
    if (!payments) return;
    if (isOrder) {
      const paid = round2(payments.reduce((s, p) => s + p.amount, 0));
      if (paid < required - 0.001) {
        const choice = await depositChoice(required, paid);
        if (!choice) return;
        if (choice === 'quote') asQuote = true;
        else if (!pin) {
          pin = await askManager([`Deposit is ${money(paid)}; ${reqPct}% (${money(required)}) is needed to confirm`], { action: 'Confirm order' });
          if (!pin) return;
        }
      }
    }
  }
  const body = {
    type: isOrder ? 'order' : 'sale',
    customer_id: cart.customer?.id || null,
    items: cartItems(),
    discount_code: cart.discount.code,
    discount_ref: cart.discount.ref,
    redeem_rewards: kind === 'comp' ? 0 : cart.rewards,
    payments,
    taken_by: staff(),
    as_quote: asQuote,
    ...extrasBody(),
    ...extra,
    ...(cart.replaces_estimate ? { replaces_estimate: cart.replaces_estimate } : {}),
    ...(isOrder
      ? {
          fulfillment: cart.fulfillment,
          pickup_date: cart.pickup_date,
          pickup_window: cart.pickup_window,
          delivery_address: cart.address,
          delivery_charge: cart.delivery_charge,
          notes: cart.notes,
        }
      : {}),
  };
  let o;
  const send = p => api(isTable ? `/tabs/${cart.tab.id}/bill` : '/orders', { method: 'POST', body: { ...body, override_pin: p } });
  try {
    o = await withOverride(send, pin);
  } catch (e) {
    // Over the daily complimentary limit: only the owner can approve.
    if (e.data?.code !== 'COMP_LIMIT') return fail(e);
    const owner = await askManager([e.message], { title: 'Owner approval', action: 'Approve' });
    if (!owner) return;
    try {
      o = await send(owner);
    } catch (er) {
      return fail(er);
    }
  }
  if (!o) return;
  if (cart.replaces_estimate) S.held = await api('/held-carts').catch(() => S.held);
  setCart({ ...freshCart(), mode: isTable ? 'table' : 'sale' });
  paintCart();
  S.products = await api('/products').catch(() => S.products);
  if ($('#pos-grid')) $('#pos-q').dispatchEvent(new Event('input'));
  if (o.is_estimate) estimateDone(o);
  else doneModal(o);
}
