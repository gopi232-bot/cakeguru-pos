// Screen: Today.
import { api } from './api.js';
import { $, S, STATUS_LABEL, addDays, esc, fail, fmtDate, money, toast, todayStr, views } from './basics.js';
import { payMethodModal } from './bill-extras.js';
import { driverSheet, paintDrawerBar } from './cash-drawer.js';
import { modal } from './dialogs.js';
import { fmtHM } from './item-pickers.js';
import { currentView } from './navigation.js';
import { cakesReadyCard, handOver, markReady, openOrder, settleCake } from './order-detail.js';
import { estimateClick, estimateTile, ordState } from './orders.js';
import { depositDue } from './payment.js';
import { billNo, collectAdvance, collectBill, printOrders } from './printouts.js';
import { badge, balanceOf, payBadge } from './shared.js';
import { can, cashierOnly, has } from './sign-in.js';

export let todayState = { date: todayStr(), filter: 'all', q: '', method: '' };
export const refundsCard = d =>
  d.refunds_due?.length
    ? `<div class="spacer"></div><div class="card"><h2>↩️ Money to give back (${d.refunds_due.length})</h2>
  <div class="table-wrap"><table class="table">${d.refunds_due
    .map(
      o => `<tr data-refund="${o.id}"><td><strong>#${o.id}</strong></td><td>${esc(o.customer_name || '')}</td>
    <td class="small">${o.status === 'cancelled' ? 'Cake order cancelled' : 'Advance above the final bill'}</td><td class="num"><strong>${money(o.refund_due)}</strong></td>
    <td class="right"><button class="btn sm primary" data-refund-pay>Pay out</button></td></tr>`,
    )
    .join('')}</table></div></div>`
    : '';
export const awaitingTile = o => {
  const isQuote = o.status === 'quote',
    amount = isQuote ? depositDue(o) : balanceOf(o);
  const when = isQuote
    ? `Advance of ${money(o.total)} · due ${esc(fmtDate(o.pickup_date))}`
    : o.type === 'sale'
      ? `Bill · ${esc(fmtHM(String(o.created_at || '').slice(11, 16)))}`
      : `Balance at pickup · ${esc(fmtDate(o.pickup_date))}`;
  return `<div class="await-tile" data-await="${o.id}">
    <div class="row"><strong class="grow">${o.type === 'sale' ? esc(billNo(o)) : `#${o.id}`}</strong><strong class="await-amt">${money(amount)}</strong></div>
    <div class="await-who">${esc(o.customer_name || o.bill_name || (o.type === 'sale' ? 'Walk-in' : ''))}${o.taken_by ? ` <span class="small muted">· ${esc(o.taken_by)}</span>` : ''}</div>
    <div class="small muted await-items">${esc(o.summary || '')}</div>
    <div class="small muted">${when}</div>
    <div class="row await-acts"><button class="btn sm" data-await-open>Open</button><button class="btn sm primary grow" data-collect>${isQuote ? 'Collect advance' : `Collect ${money(amount)}`}</button></div>
  </div>`;
};
export const awaitingCard = d =>
  d.awaiting?.length || d.estimates?.length
    ? `<div class="spacer"></div><div class="card"><h2>💳 Waiting at the cashier (${d.awaiting.length + d.estimates.length})</h2>
  <p class="small muted">Estimates become tax invoices, and go to the kitchen, once collected or accepted. Cake orders go to the kitchen once the advance is collected.</p>
  <div class="await-grid">${d.estimates.map(estimateTile).join('')}${d.awaiting.map(awaitingTile).join('')}</div></div>`
    : '';
// The cashier's home: money only. What is waiting, what goes back, what the drawer holds and what was taken today.
export let cashierTimer = null,
  cashierSeen = '';
export async function cashierHome(main, quiet = false) {
  const today = todayStr();
  const d = await api(`/today?date=${today}`);
  const seen = JSON.stringify(d);
  if (quiet && seen === cashierSeen) return; // nothing new: leave the screen alone
  cashierSeen = seen;
  const toCollect =
    d.awaiting.reduce((a, o) => a + (o.status === 'quote' ? depositDue(o) : balanceOf(o)), 0) +
    d.estimates.reduce((a, x) => a + (x.kind === 'normal' ? x.total : 0), 0);
  const waitingCount = d.awaiting.length + d.estimates.length;
  const giveBack = d.refunds_due.reduce((a, o) => a + o.refund_due, 0);
  const pays = d.payments_today,
    taken = pays.reduce((a, p) => a + p.amount, 0);
  const byMethod = Object.entries(pays.reduce((a, p) => ({ ...a, [p.method]: (a[p.method] || 0) + p.amount }), {})).filter(([, v]) => Math.abs(v) > 0.009);
  const canFix = p => p.amount > 0 && ['cash', 'card', 'upi', 'bank', 'cheque', 'other'].includes(p.method);
  main.innerHTML = `
    <div class="toolbar"><h1>💳 Cashier · ${esc(fmtDate(today))}</h1><span class="grow"></span>
      ${S.day?.mode !== 'open' && S.day?.can_start && has('day.start') ? '<a class="btn primary" href="#/sod">☀️ Start of Day</a>' : ''}</div>
    <div class="drawer-bar card" id="drawer-bar"></div><div class="spacer"></div>
    <div class="grid g4">
      <div class="card kpi"><div class="v">${money(toCollect)}</div><div class="l">To collect now (${waitingCount})</div></div>
      <div class="card kpi"><div class="v">${money(taken)}</div><div class="l">Collected today, after refunds</div></div>
      <div class="card kpi"><div class="v">${money(giveBack)}</div><div class="l">To give back (${d.refunds_due.length})</div></div>
      <div class="card kpi"><div class="l">By payment mode</div>${byMethod.map(([k, v]) => `<div class="row small"><span class="grow">${esc(k.toUpperCase())}</span><strong>${money(v)}</strong></div>`).join('') || '<div class="small muted">Nothing yet</div>'}</div>
    </div>
    ${refundsCard(d)}
    ${awaitingCard(d)}
    ${waitingCount || d.refunds_due.length ? '' : '<div class="spacer"></div><div class="card empty">Nothing is waiting. New bills from the billers appear here.</div>'}
    <div class="spacer"></div>
    <div class="card"><h2>Today's payments (${pays.length})</h2>${
      pays.length
        ? `<div class="table-wrap"><table class="table"><thead><tr><th>Time</th><th>Bill</th><th>Customer</th><th>Mode</th><th>Taken by</th><th class="num">Amount</th><th></th></tr></thead><tbody>
      ${pays
        .map(
          p => `<tr data-pay="${p.id}" data-oid="${p.order_id}"><td>${esc(fmtHM(String(p.created_at || '').slice(11, 16)))}</td><td><strong>${esc(p.invoice_no || `#${p.order_id}`)}</strong></td><td>${esc(p.customer || 'Walk-in')}</td>
        <td>${esc(p.method.toUpperCase())}${p.note ? `<div class="small muted">${esc(p.note)}</div>` : ''}</td><td>${esc(p.taken_by || '')}</td><td class="num">${money(p.amount)}</td>
        <td class="right"><button class="btn sm" data-pay-receipt>🧾 Receipt</button> ${canFix(p) ? '<button class="btn sm" data-pay-fix>✎ Change mode</button>' : ''}</td></tr>`,
        )
        .join('')}</tbody></table></div>`
        : '<p class="muted">No payments yet today.</p>'
    }</div>`;
  const go = () => cashierHome(main);
  paintDrawerBar($('#drawer-bar'));
  main.onclick = async e => {
    const rf = e.target.closest('[data-refund-pay]');
    if (rf)
      return refundOut(
        d.refunds_due.find(x => x.id === Number(rf.closest('[data-refund]').dataset.refund)),
        go,
      );
    const rc = e.target.closest('[data-pay-receipt]');
    if (rc) return printOrders([Number(rc.closest('[data-pay]').dataset.oid)], 'receipt');
    const fix = e.target.closest('[data-pay-fix]');
    if (fix) {
      const row = fix.closest('[data-pay]');
      try {
        if (await payMethodModal(await api(`/orders/${row.dataset.oid}`), Number(row.dataset.pay))) go();
      } catch (er) {
        fail(er);
      }
      return;
    }
    const b = e.target.closest('button');
    const est = b && e.target.closest('[data-est]');
    if (est)
      return estimateClick(
        b,
        d.estimates.find(x => x.id === Number(est.dataset.est)),
        go,
      );
    const aw = b && e.target.closest('[data-await]');
    if (!aw) return;
    const o = d.awaiting.find(x => x.id === Number(aw.dataset.await));
    if (b.dataset.awaitOpen !== undefined) return openOrder(o.id, go);
    if (b.dataset.collect !== undefined && (await (o.status !== 'quote' ? collectBill(o) : collectAdvance(o)))) go();
  };
  // Bills arrive from the billers while the cashier watches this screen.
  clearInterval(cashierTimer);
  cashierTimer = setInterval(() => {
    if (currentView !== 'today' || !document.body.contains(main)) clearInterval(cashierTimer);
    else if (S.user && !document.querySelector('.modal-bg')) cashierHome(main, true).catch(() => {});
  }, 15_000);
}
// The cashier pays back what is owed to the guest (R24, R34).
export function refundOut(o, after) {
  const m = modal({
    title: `Give back ${money(o.refund_due)} · #${o.id}`,
    body: `<div class="form"><label class="field">How<select id="ro-m">${['cash', 'upi', 'card', 'bank', 'other'].map(x => `<option value="${x}">${x.toUpperCase()}</option>`).join('')}</select></label></div>
      <p class="small muted">Cash comes out of the drawer and shows on the Z report.</p>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="ro-go">Paid out</button>',
  });
  $('#ro-go', m.el).onclick = async () => {
    try {
      await api(`/orders/${o.id}/refund-out`, { method: 'POST', body: { method: $('#ro-m', m.el).value } });
      m.close();
      toast('Refund recorded');
      after();
    } catch (e) {
      fail(e);
    }
  };
}
views.today = async main => {
  if (cashierOnly()) return cashierHome(main);
  // R84: a biller's own business, not the shop's.
  const [d, mine] = await Promise.all([
    api(`/today?date=${todayState.date}`),
    has('bill.sale') || has('bill.orders') ? api('/my-business').catch(() => null) : null,
  ]);
  const counts = { all: d.orders.length, open: 0, ready: 0, fulfilled: 0 };
  d.orders.forEach(o => counts[o.status]++);
  const dueTotal = d.orders.filter(o => o.status !== 'fulfilled').reduce((s, o) => s + Math.max(0, balanceOf(o)), 0);
  const q = todayState.q.toLowerCase();
  const list = d.orders.filter(
    o =>
      (todayState.filter === 'all' || o.status === todayState.filter) &&
      (!todayState.method || o.fulfillment === todayState.method) &&
      (!q || `${o.id} ${o.customer_name} ${o.customer_phone} ${o.summary}`.toLowerCase().includes(q)),
  );
  const isToday = todayState.date === todayStr();

  main.innerHTML = `
    <div class="toolbar">
      <h1>${isToday ? "Today's pickups & deliveries" : `Due ${esc(fmtDate(todayState.date))}`}</h1>
      <button class="btn" data-day="-1">‹</button>
      <input type="date" id="td-date" value="${todayState.date}">
      <button class="btn" data-day="1">›</button>
      ${isToday ? '' : '<button class="btn" data-day="0">Today</button>'}
      <button class="btn" id="td-driver">🚚 Driver sheet</button>
      ${S.day?.mode === 'open' ? (can('approve') ? '<a class="btn" href="#/eod">🌙 End of Day</a>' : '') : S.day?.can_start && has('day.start') ? '<a class="btn" href="#/sod">☀️ Start of Day</a>' : ''}
      <a class="btn primary" href="#/pos">+ New sale / order</a>
    </div>
    ${isToday ? '<div class="drawer-bar card" id="drawer-bar"></div><div class="spacer"></div><div id="online-bar"></div>' : ''}
    ${
      mine
        ? `<div class="card my-biz"><strong class="my-biz-title">🏆 My business</strong>
      <div class="kpi"><div class="v">${money(mine.day.total)}</div><div class="l">Today · ${mine.day.bills} bill${mine.day.bills === 1 ? '' : 's'}</div></div>
      <div class="kpi"><div class="v">${money(mine.month.total)}</div><div class="l">This month · ${mine.month.bills} bill${mine.month.bills === 1 ? '' : 's'}</div></div></div><div class="spacer"></div>`
        : ''
    }
    <div class="grid g4">
      <div class="card kpi"><div class="v">${counts.open}</div><div class="l">Still to prepare</div></div>
      <div class="card kpi"><div class="v">${counts.ready}</div><div class="l">Ready, waiting for pickup</div></div>
      <div class="card kpi"><div class="v">${counts.fulfilled}</div><div class="l">Completed</div></div>
      <div class="card kpi"><div class="v">${money(dueTotal)}</div><div class="l">Balance to collect</div></div>
    </div>
    ${refundsCard(d)}
    ${cakesReadyCard(d)}
    ${awaitingCard(d)}
    <div class="spacer"></div>
    <div class="toolbar">
      <div class="tabs">${['all', 'open', 'ready', 'fulfilled'].map(f => `<button class="tab ${todayState.filter === f ? 'active' : ''}" data-filter="${f}">${f === 'all' ? 'All' : STATUS_LABEL[f]} (${counts[f]})</button>`).join('')}</div>
      <select id="td-method"><option value="">Pickup & delivery</option><option value="pickup" ${todayState.method === 'pickup' ? 'selected' : ''}>Pickup only</option><option value="delivery" ${todayState.method === 'delivery' ? 'selected' : ''}>Delivery only</option></select>
      <input id="td-q" class="grow" placeholder="Search name, phone, order #" value="${esc(todayState.q)}">
      ${list.length ? `<button class="btn" data-bulk="packing">📦 Print packing slips</button><button class="btn" data-bulk="deco">🎂 Print deco tickets</button>` : ''}
    </div>
    <div class="pickups">${
      list.length
        ? list
            .map(
              o => `
      <div class="pickup card ${o.status}" data-id="${o.id}">
        <div class="pk-time">${esc(o.pickup_window || 'Any time')}<div class="small muted">${o.fulfillment === 'delivery' ? '🚚 Delivery' : '🛍 Pickup'}</div></div>
        <div class="pk-main">
          <div><strong>${esc(o.customer_name || 'Walk-in')}</strong> <span class="muted small">#${o.id} ${esc(o.customer_phone || '')}</span>
            ${o.type === 'wholesale' ? '<span class="badge">Wholesale</span>' : ''} ${o.custom_count ? '<span class="badge custom">🎂 Custom</span>' : ''}</div>
          <div class="small muted pk-sum">${esc(o.summary || '')}</div>
        </div>
        <div class="pk-badges">${badge(o.status)} ${payBadge(o)}${o.storage_spot ? `<div class="small">📍 ${esc(o.storage_spot)}</div>` : ''}</div>
        <div class="pk-acts">
          ${
            o.stage && o.status === 'open'
              ? '<span class="muted small">In the kitchen</span>'
              : o.stage && o.status === 'ready' && !o.cake_settled_at
                ? '<button class="btn primary" data-act="settle">⚖️ Settlement</button>'
                : o.stage && o.status === 'ready' && balanceOf(o) > 0.009
                  ? '<span class="muted small">At the cashier</span>'
                  : `${o.status === 'open' ? '<button class="btn" data-act="ready">Ready</button>' : ''}
          ${o.status !== 'fulfilled' ? '<button class="btn primary" data-act="handover">Complete order</button>' : '<span class="muted small">Done ✓</span>'}`
          }
        </div>
      </div>`,
            )
            .join('')
        : `<div class="empty card">${d.orders.length ? 'Nothing matches the filter.' : 'No orders due on this day.'}</div>`
    }
    </div>
    <div class="spacer"></div>
    <div class="muted small">Walk-in sales ${isToday ? 'today' : 'that day'}: ${d.sales.n} · ${money(d.sales.total)} &nbsp;|&nbsp; New orders taken: ${d.taken.n} · ${money(d.taken.total)}</div>`;

  const go = () => views.today(main);
  main.onclick = async e => {
    const rf = e.target.closest('[data-refund-pay]');
    if (rf)
      return refundOut(
        d.refunds_due.find(x => x.id === Number(rf.closest('[data-refund]').dataset.refund)),
        go,
      );
    const cs = e.target.closest('[data-cake-settle]');
    if (cs) {
      try {
        if (await settleCake(await api(`/orders/${cs.dataset.cakeSettle}`))) go();
      } catch (er) {
        fail(er);
      }
      return;
    }
    const b = e.target.closest('button, .pickup');
    if (!b) return;
    if (b.dataset.day !== undefined) {
      todayState.date = b.dataset.day === '0' ? todayStr() : addDays(todayState.date, Number(b.dataset.day));
      return go();
    }
    if (b.dataset.filter) {
      todayState.filter = b.dataset.filter;
      return go();
    }
    if (b.dataset.bulk)
      return printOrders(
        list.map(o => o.id),
        b.dataset.bulk,
      );
    const est = e.target.closest('[data-est]');
    if (est)
      return estimateClick(
        b,
        d.estimates.find(x => x.id === Number(est.dataset.est)),
        go,
      );
    const aw = e.target.closest('[data-await]');
    if (aw) {
      const o = d.awaiting.find(x => x.id === Number(aw.dataset.await));
      if (b.dataset.awaitOpen !== undefined) return openOrder(o.id, go);
      if (b.dataset.collect !== undefined) {
        if (await (o.status !== 'quote' ? collectBill(o) : collectAdvance(o))) go();
      }
      return;
    }
    const card = e.target.closest('.pickup');
    if (!card) return;
    const o = d.orders.find(x => x.id === Number(card.dataset.id));
    if (b.dataset.act === 'ready') {
      if (await markReady(o)) go();
      return;
    }
    if (b.dataset.act === 'handover') {
      if (await handOver(o)) go();
      return;
    }
    if (b.dataset.act === 'settle') {
      try {
        if (await settleCake(await api(`/orders/${o.id}`))) go();
      } catch (er) {
        fail(er);
      }
      return;
    }
    openOrder(o.id, go);
  };
  $('#td-date').onchange = e => {
    todayState.date = e.target.value || todayStr();
    go();
  };
  $('#td-driver').onclick = () => driverSheet(todayState.date);
  paintDrawerBar($('#drawer-bar'));
  if (isToday)
    api('/orders?status=quote')
      .then(qs => {
        const online = qs.filter(o => o.channel === 'shop');
        const el = $('#online-bar');
        if (el && online.length)
          el.innerHTML = `<div class="card notice">🌐 <strong>${online.length} online order${online.length > 1 ? 's' : ''}</strong> waiting for payment —
      check the money arrived, then open the order and press “Mark paid”. <a href="#/orders" id="ob-go">See quotes</a></div><div class="spacer"></div>`;
        $('#ob-go')?.addEventListener('click', () => {
          ordState.scope = 'quote';
        });
      })
      .catch(() => {});
  $('#td-method').onchange = e => {
    todayState.method = e.target.value;
    go();
  };
  let t;
  $('#td-q').oninput = e => {
    clearTimeout(t);
    t = setTimeout(() => {
      todayState.q = e.target.value;
      go().then(() => {
        const i = $('#td-q');
        i.focus();
        i.setSelectionRange(i.value.length, i.value.length);
      });
    }, 250);
  };
};
