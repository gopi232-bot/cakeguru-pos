// New sale: tables, rounds sent to the kitchen, and held bills.
import { api } from './api.js';
import { $, S, esc, fail, money, staff, toast } from './basics.js';
import { cart, freshCart, nextLineKey, setCart } from './cart.js';
import { askManager, askReason, confirmBox, modal } from './dialogs.js';
import { fmtHM, fmtQty } from './item-pickers.js';
import { cartItems, paintCart, textBox } from './pos-bill.js';
import { cartTotals } from './pos.js';
import { kotHtml, printHtml } from './printouts.js';
import { cakeSummary } from './shared.js';
import { has } from './sign-in.js';

export const tableChip = () =>
  cart.tab
    ? `<div class="cust-chip"><div><strong>🍽 Table ${esc(cart.tab.label)}</strong>
    <div class="small muted">Open since ${esc(fmtHM(cart.tab.opened_at.slice(11, 16)))} · ${money(cart.tab.subtotal)} sent</div></div>
    <div class="row"><button class="btn sm" data-act="table">Change</button><button class="btn sm danger" data-act="voidtab">Cancel table</button></div></div>`
    : '<button class="btn block" data-act="table">🍽 Choose or open a table</button>';
export const sentLinesHtml = () =>
  (cart.tab?.items || [])
    .filter(i => !i.void)
    .map(
      i => `
  <div class="cart-line sent"><div><div class="nm">${esc(i.name)}</div>${i.details ? `<div class="small muted">${esc(cakeSummary(i.details))}</div>` : ''}
    ${i.note ? `<div class="small muted">↳ ${esc(i.note)}</div>` : ''}<div class="small muted">✓ Sent · round ${i.round}</div></div>
    <div class="qty"><span>${fmtQty(i.qty)}</span><button data-voiditem="${i.id}" title="Cancel this item (manager)" aria-label="Cancel ${esc(i.name)}">✕</button></div>
    <div class="right"><strong>${money(i.qty * i.unit_price)}</strong></div></div>`,
    )
    .join('') + (cart.lines.length && cart.tab?.items.some(i => !i.void) ? '<div class="small muted sent-sep">New, not sent yet</div>' : '');
// Open tables at this outlet, or open a new one. Resolves to the table, or null.
export async function pickTable() {
  let tabs;
  try {
    tabs = await api('/tabs');
  } catch (e) {
    fail(e);
    return null;
  }
  tabs.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  return new Promise(resolve => {
    let out = null;
    const m = modal({
      title: 'Tables',
      body: `${
        tabs.length
          ? `<div class="pay-methods">${tabs
              .map(
                t => `<button class="opt ${t.id === cart.tab?.id ? 'sel' : ''}" data-tid="${t.id}">🍽 <strong>${esc(t.label)}</strong><br>
          <span class="small muted">${t.item_count} item${t.item_count === 1 ? '' : 's'} · ${money(t.subtotal)} · since ${esc(fmtHM(t.opened_at.slice(11, 16)))}</span></button>`,
              )
              .join('')}</div>`
          : '<div class="empty">No tables are open.</div>'
      }
        <div class="spacer"></div><div class="row"><input id="tb-label" class="grow" maxlength="20" placeholder="New table, e.g. T4"><button class="btn primary" id="tb-open">Open table</button></div>`,
      onClose: () => resolve(out),
    });
    m.el.addEventListener('click', async e => {
      const b = e.target.closest('[data-tid]');
      if (!b) return;
      try {
        out = await api(`/tabs/${b.dataset.tid}`);
        m.close();
      } catch (er) {
        fail(er);
      }
    });
    const open = async () => {
      try {
        out = await api('/tabs', { method: 'POST', body: { label: $('#tb-label', m.el).value, taken_by: staff() } });
        m.close();
      } catch (er) {
        fail(er);
      }
    };
    $('#tb-open', m.el).onclick = open;
    $('#tb-label', m.el).onkeydown = e => {
      if (e.key === 'Enter') open();
    };
    setTimeout(() => $('#tb-label', m.el).focus(), 30);
  });
}
export const printKots = kots => {
  if (kots.length) printHtml(kots.map(k => kotHtml(k)).join(''));
};
// Send the new lines to the table: the kitchen gets KOTs for its items. True when sent.
export async function sendRound() {
  try {
    const r = await api(`/tabs/${cart.tab.id}/items`, { method: 'POST', body: { items: cartItems(), taken_by: staff() } });
    cart.tab = r.tab;
    cart.lines = [];
    paintCart();
    toast(r.kots.length ? `Sent to the kitchen: KOT ${r.kots.map(k => k.kot_no).join(', ')}` : `Added to table ${r.tab.label}`);
    printKots(r.kots);
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}
export async function voidTabItem(itemId) {
  const it = cart.tab.items.find(i => i.id === itemId);
  const reason = await textBox({ title: `Cancel ${it.name}`, label: 'Reason', placeholder: 'e.g. Guest changed the order', ok: 'Continue', required: true });
  if (!reason) return;
  const pin = has('bill.cancel_kot')
    ? ''
    : await askManager([`Cancel ${fmtQty(it.qty)} × ${it.name} on table ${cart.tab.label}: ${reason}`], { title: 'Manager approval', action: 'Cancel item' });
  if (!pin && !has('bill.cancel_kot')) return;
  try {
    const r = await api(`/tabs/${cart.tab.id}/items/${itemId}/void`, { method: 'POST', body: { reason, override_pin: pin, taken_by: staff() } });
    cart.tab = r.tab;
    paintCart();
    toast(`${it.name} cancelled`);
    printKots(r.kots);
  } catch (e) {
    fail(e);
  }
}
export async function voidTab() {
  const t = cart.tab,
    has = t.items.some(i => !i.void);
  let body = { taken_by: staff() };
  if (has) {
    const reason = await textBox({ title: `Cancel table ${t.label}`, label: 'Reason', placeholder: 'e.g. Guests left', ok: 'Continue', required: true });
    if (!reason) return;
    const pin = has('bill.cancel_table')
      ? ''
      : await askManager([`Cancel table ${t.label} with ${money(t.subtotal)} on it: ${reason}`], { title: 'Manager approval', action: 'Cancel table' });
    if (!pin && !has('bill.cancel_table')) return;
    body = { ...body, reason, override_pin: pin };
  } else if (!(await confirmBox(`Close table ${t.label}? Nothing is on it.`, 'Close table'))) return;
  try {
    const r = await api(`/tabs/${t.id}/void`, { method: 'POST', body });
    cart.tab = null;
    paintCart();
    toast(`Table ${t.label} cancelled`);
    printKots(r.kots);
  } catch (e) {
    fail(e);
  }
}
// Hold: park the cart on the server (any till of this shop can resume it) and start a new one.
export async function holdCart() {
  const label = await textBox({
    title: 'Hold this bill',
    label: 'Name or note to find it again',
    value: cart.customer?.name || '',
    placeholder: 'e.g. Blue shirt, Table by the window',
  });
  if (label === null) return;
  try {
    const held = await api('/held-carts', { method: 'POST', body: { label, cart, total: cartTotals().total } });
    setCart(freshCart());
    S.held = await api('/held-carts');
    toast(`Bill held: ${held.label}`);
  } catch (e) {
    toast(e.message, true);
  }
}
export async function heldCartsModal() {
  try {
    S.held = await api('/held-carts');
  } catch (e) {
    return toast(e.message, true);
  }
  if (!S.held.length) {
    paintCart();
    return toast('No bills on hold');
  }
  const m = modal({
    title: 'Bills on hold',
    wide: true,
    body: `<table class="table"><tr><th>Name</th><th>Items</th><th>Total</th><th>Held</th><th></th></tr>${S.held
      .map(
        x => `<tr>
      <td><strong>${esc(x.label)}</strong></td><td>${x.items}</td><td>${money(x.total)}</td><td class="small muted">${esc(String(x.held_at).slice(11, 16))} · ${esc(x.held_by || '')}</td>
      <td class="right"><button class="btn sm primary" data-resume="${x.id}">Resume</button> <button class="btn sm danger" data-drop="${x.id}">Delete</button></td></tr>`,
      )
      .join('')}</table>`,
  });
  m.el.onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.dataset.resume) {
        if (
          cart.lines.length &&
          !(await confirmBox('The cart has items. Replace them with the held bill? (Hold the current one first to keep it.)', 'Replace', true))
        )
          return;
        const held = await api(`/held-carts/${b.dataset.resume}/resume`, { method: 'POST' });
        setCart({ ...freshCart(), ...held.cart, tab: null });
        for (const l of cart.lines) l.key = nextLineKey();
        m.close();
        toast(`Resumed: ${held.label}`);
      } else if (b.dataset.drop) {
        const reason = await askReason('Delete this held bill?', 'Why is it deleted?', 'Delete');
        if (!reason) return;
        await api(`/held-carts/${b.dataset.drop}`, { method: 'DELETE', body: { reason } });
        m.close();
      } else return;
      S.held = await api('/held-carts');
      paintCart();
    } catch (e) {
      toast(e.message, true);
    }
  };
}
