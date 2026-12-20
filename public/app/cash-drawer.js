// The cash drawer.
import { api } from './api.js';
import { $, $$, S, esc, fail, fmtDate, fmtDateTime, money, round2, toast } from './basics.js';
import { modal } from './dialogs.js';
import { printHtml } from './printouts.js';
import { reportPrintHtml } from './reports.js';
import { has, timeOf } from './sign-in.js';

export const DENOMS = [2000, 500, 200, 100, 50, 20, 10];
export let drawerState = null;
export async function paintDrawerBar(el) {
  if (!el) return;
  try {
    drawerState = (await api('/drawer')).open;
  } catch {
    el.innerHTML = '';
    return;
  }
  const d = drawerState;
  el.innerHTML = d
    ? `<span>💵 Drawer open since <strong>${timeOf(d.opened_at)}</strong> by ${esc(d.opened_by || '')}${d.cash.expected != null ? ` · cash in drawer should be <strong>${money(d.cash.expected)}</strong>` : ''}</span>
       <span class="grow"></span><button class="btn sm" data-dr="in">Paid in</button><button class="btn sm" data-dr="out">Paid out</button>
       <button class="btn sm" data-dr="x">X report</button><button class="btn sm primary" data-dr="close">Count & close</button>`
    : S.day?.mode === 'late'
      ? `<span>💵 The drawer was counted at End of Day. Keep late-sale cash with the takings; it is confirmed at Start of Day.</span>`
      : S.day?.mode !== 'open'
        ? S.day?.can_start && has('day.start')
          ? `<span>💵 The drawer opens with the float at Start of Day.</span> <a class="btn sm primary" href="#/sod">☀️ Start of Day</a>`
          : `<span>☀️ The day hasn't started yet. The <strong>cashier</strong> (or a manager) signs in and presses <strong>Start of Day</strong>; billing opens after that.</span>`
        : `<span>💵 The cash drawer is closed — cash taken now isn't tied to a drawer count.</span><span class="grow"></span><button class="btn sm primary" data-dr="open">Open drawer</button>`;
  el.onclick = async e => {
    const b = e.target.closest('[data-dr]');
    if (!b) return;
    const act = b.dataset.dr;
    if (act === 'open') return drawerOpenModal(() => paintDrawerBar(el));
    if (act === 'in' || act === 'out') return drawerMoveModal(act === 'in' ? 'paid_in' : 'paid_out', () => paintDrawerBar(el));
    if (act === 'x') return showZ(null, drawerState);
    if (act === 'close') return drawerCloseModal(drawerState, () => paintDrawerBar(el));
  };
}
export async function drawerOpenModal(after) {
  const m = modal({
    title: 'Open the cash drawer',
    body: `<label class="field">Opening float (cash already in the drawer)<input id="do-float" type="number" min="0" step="1" value="2000"></label>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="do-go">Open drawer</button>`,
  });
  $('#do-go', m.el).onclick = async () => {
    try {
      await api('/drawer/open', { method: 'POST', body: { float: Number($('#do-float', m.el).value) } });
      m.close();
      toast('Drawer open');
      after();
    } catch (e) {
      fail(e);
    }
  };
}
export function drawerMoveModal(kind, after) {
  const m = modal({
    title: kind === 'paid_in' ? 'Cash paid into the drawer' : 'Cash paid out of the drawer',
    body: `<div class="form"><label class="field">Amount<input id="dm-amt" type="number" min="0" step="1"></label>
      <label class="field full">Reason<input id="dm-why" placeholder="${kind === 'paid_in' ? 'e.g. Extra change from bank' : 'e.g. Milk from the shop next door'}"></label></div>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="dm-go">Record</button>`,
  });
  $('#dm-go', m.el).onclick = async () => {
    try {
      await api('/drawer/move', { method: 'POST', body: { kind, amount: Number($('#dm-amt', m.el).value), reason: $('#dm-why', m.el).value } });
      m.close();
      toast('Recorded');
      after();
    } catch (e) {
      fail(e);
    }
  };
}
export function drawerCloseModal(d, after) {
  const m = modal({
    title: 'Count the drawer and close',
    body: `<p class="small muted">Count what's physically in the drawer, including the float.</p>
      <table class="count-table"><tbody>${DENOMS.map(n => `<tr><td>₹${n}</td><td>×</td><td><input type="number" min="0" step="1" data-denom="${n}" placeholder="0"></td><td class="num" data-sub="${n}"></td></tr>`).join('')}
        <tr><td colspan="2">Coins (total)</td><td><input type="number" min="0" step="1" id="dc-coins" placeholder="0"></td><td></td></tr></tbody></table>
      <div class="count-sum"><div>Counted <strong id="dc-counted">${money(0)}</strong></div>${d.cash.expected != null ? `<div>Expected <strong>${money(d.cash.expected)}</strong></div>` : ''}<div id="dc-diff"></div></div>
      <label class="field">Notes<input id="dc-notes" placeholder="Anything to explain a difference"></label>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="dc-go">Close drawer & print Z</button>`,
  });
  const counts = () => Object.fromEntries($$('[data-denom]', m.el).map(i => [i.dataset.denom, Math.max(0, Math.floor(Number(i.value) || 0))]));
  const total = () => Object.entries(counts()).reduce((s, [k, v]) => s + Number(k) * v, 0) + Math.max(0, Number($('#dc-coins', m.el).value) || 0);
  const paint = () => {
    for (const [k, v] of Object.entries(counts())) $(`[data-sub="${k}"]`, m.el).textContent = v ? money(Number(k) * v) : '';
    const t = total(),
      diff = round2(t - d.cash.expected);
    $('#dc-counted', m.el).textContent = money(t);
    if (d.cash.expected == null) return;
    $('#dc-diff', m.el).innerHTML =
      Math.abs(diff) < 0.01
        ? '<span class="paid-text">✓ Balanced</span>'
        : `<span class="${diff < 0 ? 'bad-text' : 'warn-text'}">${diff < 0 ? 'Short' : 'Over'} ${money(Math.abs(diff))}</span>`;
  };
  m.el.addEventListener('input', paint);
  paint();
  $('#dc-go', m.el).onclick = async () => {
    try {
      const z = await api('/drawer/close', {
        method: 'POST',
        body: { counts: counts(), coins: Number($('#dc-coins', m.el).value) || 0, notes: $('#dc-notes', m.el).value },
      });
      m.close();
      after();
      showZ(null, z, true);
    } catch (e) {
      fail(e);
    }
  };
}
// Z report (closed drawer) or X report (open drawer, mid-shift read).
export const signedMoney = n => `${n > 0 ? '+' : ''}${money(n)}`;
export async function showZ(id, z, autoPrint = false) {
  if (!z) {
    try {
      z = await api(`/drawer/sessions/${id}`);
    } catch (e) {
      return fail(e);
    }
  }
  const closed = !!z.closed_at;
  const html = `<div class="receipt page">
    <h3>${esc(S.settings.bakery_name)}</h3><div class="c"><strong>${closed ? 'Z REPORT' : 'X REPORT (drawer still open)'}</strong> · drawer #${z.id}</div><hr>
    <div>Opened ${esc(fmtDateTime(z.opened_at))} · ${esc(z.opened_by || '')}</div>
    ${closed ? `<div>Closed ${esc(fmtDateTime(z.closed_at))} · ${esc(z.closed_by || '')}</div>` : `<div>Read at ${esc(new Date().toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}</div>`}<hr>
    <table><tr><td>Walk-in bills (${z.sales.walkin.n})</td><td class="right">${money(z.sales.walkin.total)}</td></tr>
      ${z.sales.orders.n ? `<tr><td>Orders completed (${z.sales.orders.n})</td><td class="right">${money(z.sales.orders.total)}</td></tr>` : ''}
      ${z.sales.returns.n ? `<tr><td>Returns (${z.sales.returns.n})</td><td class="right">${money(z.sales.returns.total)}</td></tr>` : ''}
      <tr><td><strong>TOTAL SALES</strong></td><td class="right"><strong>${money(z.sales.total)}</strong></td></tr>
      <tr><td>&nbsp;GST included</td><td class="right">${money(z.sales.tax)}</td></tr>
      ${z.sales.day_total != null ? `<tr><td>Whole day, all drawers</td><td class="right">${money(z.sales.day_total)}</td></tr>` : ''}</table><hr>
    <table>${z.by_method.map(b => `<tr><td>${esc(b.method)} (${b.count})</td><td class="right">${money(b.net)}</td></tr>${b.refunded ? `<tr><td>&nbsp;incl. refunds</td><td class="right">−${money(b.refunded)}</td></tr>` : ''}`).join('') || '<tr><td>No payments</td><td></td></tr>'}
      <tr><td><strong>Total taken</strong></td><td class="right"><strong>${money(z.by_method.reduce((s, b) => s + b.net, 0))}</strong></td></tr>
      ${z.advances ? `<tr><td>&nbsp;of which cake-order advances</td><td class="right">${money(z.advances.received)}</td></tr><tr><td>&nbsp;Advances used in completed orders</td><td class="right">${money(z.advances.adjusted)}</td></tr>` : ''}</table>
    ${z.advances ? '<div class="muted">Advances are not sales: an order counts as a sale when it is completed and billed.</div>' : ''}<hr>
    <table><tr><td><strong>${z.sales.difference ? 'DIFFERENCE, taken less sales' : 'No difference, taken equals sales'}</strong></td><td class="right"><strong>${z.sales.difference ? signedMoney(z.sales.difference) : ''}</strong></td></tr>
      ${z.sales.why.map(x => `<tr><td>&nbsp;${esc(x.label)}</td><td class="right">${signedMoney(x.amount)}</td></tr>`).join('')}</table><hr>
    <table><tr><td>Opening float</td><td class="right">${money(z.cash.float)}</td></tr><tr><td>+ Cash sales</td><td class="right">${money(z.cash.sales)}</td></tr>${z.cash.advances ? `<tr><td>+ Cash advances</td><td class="right">${money(z.cash.advances)}</td></tr>` : ''}
      <tr><td>− Cash refunds</td><td class="right">${money(z.cash.refunds)}</td></tr><tr><td>+ Paid in</td><td class="right">${money(z.cash.paid_in)}</td></tr>
      <tr><td>− Paid out</td><td class="right">${money(z.cash.paid_out)}</td></tr><tr><td><strong>Expected cash</strong></td><td class="right"><strong>${money(z.cash.expected)}</strong></td></tr>
      ${
        closed
          ? `<tr><td><strong>Counted</strong></td><td class="right"><strong>${money(z.counted)}</strong></td></tr>
        <tr><td><strong>${z.difference < 0 ? 'SHORT' : z.difference > 0 ? 'OVER' : 'Balanced'}</strong></td><td class="right"><strong>${z.difference ? money(Math.abs(z.difference)) : ''}</strong></td></tr>`
          : ''
      }</table>
    ${z.movements.length ? `<hr>${z.movements.map(mv => `<div>${mv.kind === 'paid_in' ? 'IN ' : 'OUT'} ${money(mv.amount)} · ${esc(mv.reason)} (${esc(mv.created_by || '')})</div>`).join('')}` : ''}
    ${
      z.counts
        ? `<hr>${DENOMS.filter(n => z.counts[n])
            .map(n => `<div>₹${n} × ${z.counts[n]} = ${money(n * z.counts[n])}</div>`)
            .join('')}${z.counts.coins ? `<div>Coins ${money(z.counts.coins)}</div>` : ''}`
        : ''
    }
    ${z.notes ? `<hr><div>Note: ${esc(z.notes)}</div>` : ''}
    <hr><div class="c">Signed: ____________________</div></div>`;
  const m = modal({
    title: closed ? `Z report · drawer #${z.id}` : 'X report (mid-shift)',
    body: `<div class="z-preview">${html}</div>`,
    foot: `<button class="btn" data-close>Close</button><button class="btn primary" id="z-print">🖨 Print</button>`,
  });
  $('#z-print', m.el).onclick = () => printHtml(html);
  if (autoPrint) printHtml(html);
}
// Driver sheet for till staff (managers also find it under Reports).
export async function driverSheet(date) {
  try {
    const m = await api(`/report?${new URLSearchParams({ kind: 'delivery', from: date, to: date })}`);
    if (!m.tables[0].rows.length) return toast(`No deliveries on ${fmtDate(date)}`, true);
    printHtml(reportPrintHtml(m));
  } catch (e) {
    fail(e);
  }
}
