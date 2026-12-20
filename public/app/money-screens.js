// Screens: Rush-hour cashiers, Due bills, the cashier's Reports, Expenses and Gift cards.
import { api } from './api.js';
import { $, $$, S, addDays, esc, fail, fmtDate, fmtDateTime, money, toast, todayStr, views } from './basics.js';
import { PAY_NAME } from './bill-extras.js';
import { showZ } from './cash-drawer.js';
import { confirmBox, modal } from './dialogs.js';
import { openOrder } from './order-detail.js';
import { payModal } from './payment.js';
import { printHtml, printOrders } from './printouts.js';
import { reportBodyHtml, reportPrintHtml } from './reports.js';
import { balanceOf } from './shared.js';
import { can, has } from './sign-in.js';

// ---------- View: Rush-hour cashiers (R38) ----------
views.rush = async main => {
  const paint = rows => {
    main.innerHTML = `<div class="toolbar"><h1>⚡ Rush-hour cashiers</h1></div>
      <p class="muted">Give a biller the cashier role and they bill and collect in one step at their till, within a minute. Turn it off when the rush is over. Every change is recorded.</p>
      <div class="card"><div class="table-wrap"><table class="table"><thead><tr><th>Biller</th><th>Outlet</th><th>Collects payments</th></tr></thead><tbody>
        ${rows.map(u => `<tr><td><strong>${esc(u.name)}</strong></td><td>${esc(u.outlet)}</td><td><label class="check"><input type="checkbox" data-rush="${u.id}" ${u.on ? 'checked' : ''}> ${u.on ? 'Biller and cashier' : 'Biller only'}</label></td></tr>`).join('') || '<tr><td colspan="3" class="muted">No active billers.</td></tr>'}
      </tbody></table></div></div>`;
    $$('[data-rush]', main).forEach(
      i =>
        (i.onchange = async () => {
          try {
            paint(await api(`/rush-cashiers/${i.dataset.rush}`, { method: 'POST', body: { on: i.checked } }));
            toast('Saved');
          } catch (e) {
            fail(e);
            views.rush(main);
          }
        }),
    );
  };
  paint(await api('/rush-cashiers'));
};
// ---------- View: Due bills, settled by finance (R39) ----------
export const DUE_RANGES = [
  ['', 'All dates'],
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['this_week', 'This week'],
  ['this_month', 'This month'],
  ['last_month', 'Last month'],
  ['custom', 'Custom dates'],
];
export const DUE_METHODS = [
  ['cash', '💵 Cash'],
  ['upi', '📱 UPI'],
  ['card', '💳 Card'],
  ['bank', '🏦 Bank'],
  ['cheque', '🧾 Cheque'],
  ['other', '🔁 Other'],
];
export let dueState = { range: '', from: '', to: '', state: 'pending', q: '', outlet: '' };
views.duebills = async main => {
  const s = dueState;
  const params = Object.entries(s).filter(([k, v]) => v && (!['from', 'to'].includes(k) || s.range === 'custom'));
  const d = await api(`/due-bills?${new URLSearchParams(params)}`);
  const owed = d.bills.reduce((a, o) => a + o.balance, 0),
    got = d.received.reduce((a, p) => a + p.amount, 0);
  const sel = (id, opts, val, label) =>
    `<label class="field">${label}<select id="${id}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  main.innerHTML = `<div class="toolbar"><h1>🧾 Due bills</h1></div>
    <div class="card"><div class="form">
      ${sel('du-range', DUE_RANGES, s.range, 'Period')}
      ${s.range === 'custom' ? `<label class="field">From<input type="date" id="du-from" value="${esc(s.from || todayStr())}"></label><label class="field">To<input type="date" id="du-to" value="${esc(s.to || s.from || todayStr())}"></label>` : ''}
      ${sel(
        'du-state',
        [
          ['pending', 'Still owed'],
          ['settled', 'Settled'],
          ['all', 'All'],
        ],
        s.state,
        'Status',
      )}
      ${S.multi ? sel('du-outlet', [['', 'All outlets'], ...S.outlets.filter(o => o.active).map(o => [o.id, o.name])], s.outlet, 'Outlet') : ''}
      <label class="field">Customer, mobile or bill no.<input id="du-q" value="${esc(s.q)}" placeholder="Press Enter to search" autocomplete="off"></label>
    </div></div><div class="spacer"></div>
    <div class="grid g4">
      <div class="card kpi"><div class="v">${money(owed)}</div><div class="l">Still owed on these bills</div></div>
      <div class="card kpi"><div class="v">${d.bills.length}</div><div class="l">Bills</div></div>
      <div class="card kpi"><div class="v">${money(got)}</div><div class="l">Received${d.period ? ' in this period' : ' so far'}</div></div>
    </div><div class="spacer"></div>
    <div class="card"><h2>Bills</h2><p class="small muted">Dates here are the bill date.</p>${
      d.bills.length
        ? `<div class="table-wrap"><table class="table"><thead><tr><th>Bill</th><th>Date</th><th>Customer</th>${S.multi ? '<th>Outlet</th>' : ''}<th>Accepted by</th><th class="num">Total</th><th class="num">Paid</th><th class="num">Still owed</th><th class="num">Days old</th><th></th></tr></thead><tbody>
      ${d.bills
        .map(
          o => `<tr data-bill="${o.order_id}"><td><strong>${esc(o.bill)}</strong></td><td>${esc(fmtDate(o.day))}</td><td>${esc(o.customer)}<div class="small muted">${esc(o.phone)}</div></td>${S.multi ? `<td>${esc(o.outlet || '')}</td>` : ''}<td>${esc(o.accepted_by || '')}</td>
        <td class="num">${money(o.total)}</td><td class="num">${money(o.paid)}</td><td class="num"><strong>${money(o.balance)}</strong></td><td class="num">${o.age}</td>
        <td class="right"><button class="btn sm" data-bill-open>Open</button> <button class="btn sm" data-bill-print>🧾 Receipt</button> ${o.balance > 0.009 ? '<button class="btn sm primary" data-bill-settle>Settle</button>' : ''}</td></tr>`,
        )
        .join('')}</tbody></table></div>`
        : '<div class="empty">No due bills match this search.</div>'
    }</div>
    <div class="spacer"></div>
    <div class="card"><h2>Money received (${d.received.length})</h2><p class="small muted">Dates here are the day the money came in.</p>${
      d.received.length
        ? `<div class="table-wrap"><table class="table"><thead><tr><th>When</th><th>Bill</th><th>Customer</th>${S.multi ? '<th>Outlet</th>' : ''}<th>Mode</th><th>Taken by</th><th class="num">Amount</th></tr></thead><tbody>
      ${d.received.map(p => `<tr><td>${esc(fmtDateTime(p.at))}</td><td><strong>${esc(p.bill)}</strong></td><td>${esc(p.customer)}</td>${S.multi ? `<td>${esc(p.outlet || '')}</td>` : ''}<td>${esc(p.method.toUpperCase())}</td><td>${esc(p.taken_by || '')}</td><td class="num">${money(p.amount)}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="muted">Nothing received in this period.</p>'
    }</div>`;
  const go = () => views.duebills(main),
    on = (id, ev, fn) => $(id)?.addEventListener(ev, fn);
  const set = (k, v) => {
    dueState = { ...dueState, [k]: v };
    go();
  };
  [
    ['#du-range', 'range'],
    ['#du-state', 'state'],
    ['#du-outlet', 'outlet'],
    ['#du-from', 'from'],
    ['#du-to', 'to'],
    ['#du-q', 'q'],
  ].forEach(([id, k]) => on(id, 'change', e => set(k, e.target.value.trim())));
  main.onclick = async e => {
    const b = e.target.closest('button'),
      row = b?.closest('[data-bill]');
    if (!row) return;
    const id = Number(row.dataset.bill),
      bill = d.bills.find(o => o.order_id === id);
    if (b.dataset.billOpen !== undefined) return openOrder(id, go);
    if (b.dataset.billPrint !== undefined) return printOrders([id], 'receipt');
    if (b.dataset.billSettle === undefined) return;
    const payments = await payModal({ title: `Settle · bill ${bill.bill}`, due: bill.balance, minimum: 0.01, only: DUE_METHODS });
    if (!payments) return;
    try {
      const o = await api(`/due-bills/${id}/settle`, { method: 'POST', body: { payments } });
      toast(balanceOf(o) > 0.009 ? `✅ Part paid · ${money(balanceOf(o))} still owed` : `✅ Bill ${bill.bill} settled`);
      printOrders([id], 'receipt');
      go();
    } catch (er) {
      fail(er);
    }
  };
};
// ---------- View: Cashier's reports, this shop only (R39) ----------
export const CASH_REPORTS = [
  ['cash_dues', '🧾 Due bills'],
  ['cash_payments', '💳 Payments'],
  ['cash_day', '📅 Day collection'],
  ['cash_drawers', '💵 Drawer history'],
];
export const CASH_RANGES = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['this_week', 'This week'],
  ['this_month', 'This month'],
  ['last_month', 'Last month'],
  ['custom', 'Custom dates'],
];
export let cashRep = { kind: 'cash_dues', range: 'this_month', from: '', to: '', state: 'pending', q: '', method: '' };
views.cashreports = async main => {
  const s = cashRep,
    kind = s.kind;
  const params = {
    kind,
    range: s.range,
    ...(s.range === 'custom' ? { from: s.from || todayStr(), to: s.to || s.from || todayStr() } : {}),
    ...(kind === 'cash_dues' ? { state: s.state, q: s.q } : {}),
    ...(kind === 'cash_payments' && s.method ? { method: s.method } : {}),
  };
  let model = null,
    err = null;
  try {
    model = await api(`/report?${new URLSearchParams(params)}`);
  } catch (e) {
    err = e.message;
  }
  const sel = (id, opts, val, label) =>
    `<label class="field">${label}<select id="${id}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  main.innerHTML = `<div class="toolbar"><h1>📈 Reports</h1></div>
    <div class="row">${CASH_REPORTS.map(([k, l]) => `<button class="btn ${k === kind ? 'primary' : ''}" data-rep="${k}">${l}</button>`).join('')}</div><div class="spacer"></div>
    <div class="card"><div class="form">
      ${sel('cr-range', CASH_RANGES, s.range, 'Period')}
      ${s.range === 'custom' ? `<label class="field">From<input type="date" id="cr-from" value="${esc(s.from || todayStr())}"></label><label class="field">To<input type="date" id="cr-to" value="${esc(s.to || s.from || todayStr())}"></label>` : ''}
      ${
        kind === 'cash_dues'
          ? `${sel(
              'cr-state',
              [
                ['pending', 'Still owed'],
                ['settled', 'Settled'],
                ['', 'All'],
              ],
              s.state,
              'Status',
            )}<label class="field">Customer, mobile or bill no.<input id="cr-q" value="${esc(s.q)}" placeholder="Press Enter to search" autocomplete="off"></label>`
          : ''
      }
      ${kind === 'cash_payments' ? sel('cr-method', [['', 'All modes'], ...['cash', 'upi', 'card', 'bank', 'cheque', 'other', 'wallet', 'gift'].map(x => [x, x.toUpperCase()])], s.method, 'Mode') : ''}
    </div></div><div class="spacer"></div>
    ${err ? `<div class="empty card">⚠️ ${esc(err)}</div>` : `<div class="toolbar"><h2 class="grow" style="margin:0">${esc(model.title)} <span class="muted small">· ${esc(model.period.label)}</span></h2><button class="btn" id="cr-print">🖨 Print</button></div>${reportBodyHtml(model, { plain: true })}`}`;
  const go = () => views.cashreports(main),
    on = (id, ev, fn) => $(id)?.addEventListener(ev, fn);
  const set = (k, v) => {
    cashRep = { ...cashRep, [k]: v };
    go();
  };
  [
    ['#cr-range', 'range'],
    ['#cr-from', 'from'],
    ['#cr-to', 'to'],
    ['#cr-state', 'state'],
    ['#cr-method', 'method'],
    ['#cr-q', 'q'],
  ].forEach(([id, k]) => on(id, 'change', e => set(k, e.target.value.trim())));
  on('#cr-print', 'click', () => printHtml(reportPrintHtml(model)));
  main.onclick = e => {
    const b = e.target.closest('[data-rep],[data-oid],[data-zid]');
    if (b?.dataset.rep) return set('kind', b.dataset.rep);
    if (b?.dataset.oid) return openOrder(Number(b.dataset.oid));
    if (b?.dataset.zid) return showZ(Number(b.dataset.zid));
  };
};
// ---------- View: Expenses ----------
export let expState = { from: '', to: '' };
views.expenses = async main => {
  const from = expState.from || todayStr(),
    to = expState.to || todayStr();
  const d = await api(`/expenses?from=${from}&to=${to}`);
  const rows = d.rows.filter(r => !r.void);
  main.innerHTML = `<div class="toolbar"><h1>Expenses</h1>
      <label class="small muted">From <input type="date" id="ex-from" value="${from}"></label><label class="small muted">To <input type="date" id="ex-to" value="${to}"></label>
      <span class="grow"></span>${has('cash.expense') ? '<button class="btn primary" id="ex-add">+ Expense / withdrawal</button>' : ''}</div>
    <div class="grid g4"><div class="card kpi"><div class="v">${money(rows.reduce((s, r) => s + r.amount, 0))}</div><div class="l">Total</div></div>
      <div class="card kpi"><div class="v">${money(rows.filter(r => r.method === 'cash').reduce((s, r) => s + r.amount, 0))}</div><div class="l">From the cash drawer</div></div></div>
    <div class="spacer"></div>
    <div class="card table-wrap">${
      rows.length
        ? `<table><thead><tr><th>When</th><th>Category</th><th>Paid to</th><th>By</th><th class="num">Amount</th><th>Note</th><th>Recorded by</th><th></th></tr></thead><tbody>
      ${rows
        .map(
          r => `<tr><td>${esc(fmtDateTime(r.created_at))}</td><td>${esc(r.category)}</td><td>${esc(r.paid_to || '')}</td><td>${esc(PAY_NAME[r.method] || r.method)}</td><td class="num">${money(r.amount)}</td>
        <td>${esc(r.note || '')}</td><td>${esc(r.created_by || '')}</td><td class="right">${can('approve') ? `<button class="btn sm danger" data-exdel="${r.id}">✕</button>` : ''}</td></tr>`,
        )
        .join('')}</tbody></table>`
        : '<div class="empty">No expenses in this period.</div>'
    }</div>
    <p class="small muted">A cash expense comes out of the open drawer (paid out) and shows on the Z report.</p>`;
  const go = () => views.expenses(main);
  $('#ex-from').onchange = e => {
    expState.from = e.target.value;
    go();
  };
  $('#ex-to').onchange = e => {
    expState.to = e.target.value;
    go();
  };
  main.onclick = async e => {
    const b = e.target.closest('[data-exdel]');
    if (!b || !(await confirmBox('Remove this expense? Cash goes back into the drawer.', 'Remove', true))) return;
    try {
      await api(`/expenses/${b.dataset.exdel}`, { method: 'DELETE' });
      go();
    } catch (er) {
      fail(er);
    }
  };
  $('#ex-add')?.addEventListener('click', () => {
    const m = modal({
      title: 'Expense or withdrawal',
      body: `<div class="form"><label class="field">Amount *<input id="ea-amt" type="number" min="1" step="0.01" inputmode="decimal"></label>
        <label class="field">For *<select id="ea-cat">${d.categories.map(c => `<option>${esc(c)}</option>`).join('')}</select></label>
        <label class="field">Paid by<select id="ea-m">${['cash', 'upi', 'card', 'bank', 'cheque', 'other'].map(x => `<option value="${x}">${PAY_NAME[x]}</option>`).join('')}</select></label>
        <label class="field">Paid to<input id="ea-to" maxlength="80" placeholder="e.g. Gas agency"></label>
        <label class="field full">Note<input id="ea-note" maxlength="200"></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="ea-go">Save</button>',
    });
    setTimeout(() => $('#ea-amt', m.el).focus(), 30);
    $('#ea-go', m.el).onclick = async () => {
      try {
        await api('/expenses', {
          method: 'POST',
          body: {
            amount: Number($('#ea-amt', m.el).value),
            category: $('#ea-cat', m.el).value,
            method: $('#ea-m', m.el).value,
            paid_to: $('#ea-to', m.el).value,
            note: $('#ea-note', m.el).value,
          },
        });
        m.close();
        toast('Expense saved');
        go();
      } catch (er) {
        fail(er);
      }
    };
  });
};
// ---------- View: Gift cards ----------
views.giftcards = async main => {
  const cards = await api('/gift-cards');
  main.innerHTML = `<div class="toolbar"><h1>Gift cards</h1><input id="gc-q" placeholder="Check a card code…" style="text-transform:uppercase"><button class="btn" id="gc-check">Check</button>
      <span class="grow"></span>${has('bill.wallet') ? '<button class="btn primary" id="gc-sell">+ Sell a gift card</button>' : ''}</div>
    <div class="card table-wrap">${
      cards.length
        ? `<table><thead><tr><th>Code</th><th>Holder</th><th>Sold</th><th class="num">Value</th><th class="num">Balance</th><th>Expires</th><th>Status</th><th></th></tr></thead><tbody>
      ${cards
        .map(
          g => `<tr><td><strong>${esc(g.code)}</strong></td><td>${esc(g.name || '')} <span class="muted small">${esc(g.phone || '')}</span></td><td>${esc(fmtDate(g.created_at.slice(0, 10)))}</td>
        <td class="num">${money(g.initial)}</td><td class="num">${money(g.balance)}</td><td>${esc(g.expires_on ? fmtDate(g.expires_on) : '')}</td>
        <td>${!g.active ? '<span class="badge cancelled">Blocked</span>' : g.expires_on && g.expires_on < todayStr() ? '<span class="badge due">Expired</span>' : g.balance > 0 ? '<span class="badge paid">Live</span>' : '<span class="badge">Used up</span>'}</td>
        <td class="right">${can('approve') ? `<button class="btn sm" data-gcact="${g.id}" data-on="${g.active ? 0 : 1}">${g.active ? 'Block' : 'Unblock'}</button>` : ''}</td></tr>`,
        )
        .join('')}</tbody></table>`
        : '<div class="empty">No gift cards sold yet.</div>'
    }</div>`;
  const go = () => views.giftcards(main);
  main.onclick = async e => {
    const b = e.target.closest('[data-gcact]');
    if (b) {
      try {
        await api(`/gift-cards/${b.dataset.gcact}`, { method: 'PUT', body: { active: b.dataset.on === '1' } });
        go();
      } catch (er) {
        fail(er);
      }
    }
  };
  $('#gc-check').onclick = async () => {
    const code = $('#gc-q').value.trim();
    if (!code) return;
    try {
      const g = await api(`/gift-cards?code=${encodeURIComponent(code)}`);
      modal({
        title: `Gift card ${g.code}`,
        body: `<div class="done-big">${money(g.balance)}</div><p class="c">of ${money(g.initial)} · ${g.expires_on ? `expires ${esc(fmtDate(g.expires_on))}` : 'no expiry'}${g.active ? '' : ' · <strong>blocked</strong>'}</p>
        <table class="small"><tbody>${g.txns.map(x => `<tr><td>${esc(fmtDateTime(x.created_at))}</td><td>${esc({ issue: 'Sold', redeem: 'Spent', refund: 'Refunded' }[x.kind] || x.kind)}</td><td class="num">${money(x.amount)}</td></tr>`).join('')}</tbody></table>`,
        foot: '<button class="btn primary" data-close>Close</button>',
      });
    } catch (er) {
      fail(er);
    }
  };
  $('#gc-sell')?.addEventListener('click', () => {
    const m = modal({
      title: 'Sell a gift card',
      body: `<div class="form"><label class="field">Value *<input id="gs-amt" type="number" min="1" step="1" inputmode="decimal"></label>
        <label class="field">Paid by<select id="gs-m">${[
          ['cash', 'Cash'],
          ['upi', 'UPI'],
          ['card', 'Card'],
          ['other', 'Other'],
        ]
          .map(([k, l]) => `<option value="${k}">${l}</option>`)
          .join('')}</select></label>
        <label class="field">For (name)<input id="gs-name" maxlength="80"></label><label class="field">Mobile<input id="gs-phone" inputmode="tel" maxlength="14"></label>
        <label class="field">Expires<input id="gs-exp" type="date" value="${addDays(todayStr(), 365)}" min="${todayStr()}"></label>
        <label class="field">Card code <span class="muted">(blank = make one)</span><input id="gs-code" maxlength="20" style="text-transform:uppercase"></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="gs-go">Sell</button>',
    });
    $('#gs-go', m.el).onclick = async () => {
      try {
        const g = await api('/gift-cards', {
          method: 'POST',
          body: {
            amount: Number($('#gs-amt', m.el).value),
            method: $('#gs-m', m.el).value,
            name: $('#gs-name', m.el).value,
            phone: $('#gs-phone', m.el).value,
            expires_on: $('#gs-exp', m.el).value,
            code: $('#gs-code', m.el).value,
          },
        });
        m.close();
        toast(`🎁 Gift card ${g.code} sold`);
        go();
      } catch (er) {
        fail(er);
      }
    };
  });
};
