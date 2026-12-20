// Start of Day, End of Day, and the light at the top of the screen.
import { api } from './api.js';
import { $, $$, DASH, S, esc, fail, fmtDate, fmtDateTime, money, round2, toast, views } from './basics.js';
import { drawerCloseModal } from './cash-drawer.js';
import { confirmBox, modal } from './dialogs.js';
import { loadBase, paintNav } from './navigation.js';
import { handOver, openOrder } from './order-detail.js';
import { outletName } from './outlets.js';
import { printHtml } from './printouts.js';
import { reportBodyHtml, reportCsv, reportPrintHtml } from './reports.js';
import { badge, balanceOf } from './shared.js';
import { can, has, paintUserBox, timeOf } from './sign-in.js';

// ---------- Business day: banner, Start of Day, End of Day ----------
export async function refreshDay() {
  try {
    S.day = await api('/day', { approve: false });
  } catch {
    return;
  }
  const el = $('#day-bar');
  if (!el) return;
  const d = S.day,
    day = d.day;
  const bar = (cls, html) => `<div class="day-banner ${cls}">${html}</div>`;
  if (d.mode === 'start') {
    el.innerHTML = bar(
      'blocked',
      `☀️ <strong>The day hasn't been started.</strong> <span class="grow">Sales and payments are locked until Start of Day.${has('day.start') ? '' : ' The <strong>cashier</strong> (or a manager) signs in and starts it.'}</span>
      ${has('day.start') ? '<a class="btn sm primary" href="#/sod">Start of Day</a>' : ''}`,
    );
  } else if (d.mode === 'unclosed') {
    el.innerHTML = bar(
      'blocked',
      `🌙 <strong>${esc(fmtDate(day.date))} hasn't been closed.</strong> <span class="grow">${
        day.status === 'closing'
          ? `${esc(day.prepared_by)} prepared it — finance must approve it before anything can be sold.`
          : 'Nothing can be sold until its End of Day is done.'
      }</span>
      ${can('sell') ? '<a class="btn sm primary" href="#/eod">End of Day</a>' : ''}`,
    );
  } else if (d.mode === 'late') {
    const lateTxt = d.late?.count ? ` ${d.late.count} late payment${d.late.count > 1 ? 's' : ''} so far (${money(d.late.total)}).` : '';
    el.innerHTML = bar(
      'late',
      day.status === 'closing'
        ? `⏳ <strong>End of Day prepared by ${esc(day.prepared_by)}</strong> <span class="grow">— waiting for finance. Sales now are late sales.${lateTxt}</span>
         ${can('oversee') ? '<a class="btn sm primary" href="#/eod">Review &amp; approve</a>' : ''}`
        : `🌙 <strong>Day closed</strong> by ${esc(day.closed_by)} at ${esc(timeOf(day.closed_at))}. <span class="grow">Sales now are recorded as late sales of ${esc(fmtDate(day.date))}.${lateTxt}</span>`,
    );
  } else el.innerHTML = '';
}
// A role finance changes from the dashboard reaches an open till without a new sign-in (R38).
export async function refreshMe() {
  const u = await api('/auth/me', { approve: false }).catch(() => null);
  if (!u || !S.user || JSON.stringify(u.rights) === JSON.stringify(S.user.rights)) return;
  const collecting = u.rights.includes('bill.collect') && !S.user.rights.includes('bill.collect');
  S.user = u;
  paintUserBox();
  paintNav();
  toast(collecting ? 'You can now collect payments at this till' : 'Your role was changed');
}
setInterval(() => {
  if (S.user) {
    refreshDay();
    refreshMe();
    paintLight();
  }
}, 60_000);
// R138: green, amber when messages are waiting or a service is not answering, red when the cloud has not been reached for an hour.
export let lightState = { light: 'green', reasons: [] };
export async function paintLight() {
  const el = $('#ub-light');
  if (!el || DASH) return;
  const st = await api('/status/light', { approve: false }).catch(() => null);
  if (!st) return;
  lightState = st;
  el.dataset.light = st.light;
  const text = st.reasons.map(r => r.text).join(' · ') || 'All well';
  el.title = text;
  el.setAttribute('aria-label', `Status: ${text}`);
}
export function outsideCard(st) {
  const when = ms => (ms ? new Date(ms).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—');
  return `<div class="card"><h2>Outside services</h2>
    <p class="small muted">WhatsApp, Razorpay, email and the BakeWise cloud. Each call waits at most 10 seconds. After 5 failures in a row a service rests for 10 minutes and its work waits; a failed message is tried again after 1, 5 and 30 minutes.</p>
    <table class="small"><thead><tr><th>Service</th><th>State</th><th>Last worked</th><th class="num">Waiting</th></tr></thead><tbody>${st.services
      .map(
        s => `<tr><td>${esc(s.name)}</td>
      <td>${s.resting ? `<span class="bad">Resting until ${esc(when(s.resting_until))}</span>` : s.fails ? `<span class="warn-text">${s.fails} failure${s.fails === 1 ? '' : 's'}: ${esc(s.last_error || '')}</span>` : s.last_ok_at ? 'Working' : 'Not used yet'}</td>
      <td>${esc(when(s.last_ok_at))}</td><td class="num">${st.waiting[s.service] || 0}</td></tr>`,
      )
      .join('')}</tbody></table>
    ${st.failed.length ? `<h3>Could not be sent</h3><table class="small"><tbody>${st.failed.map(j => `<tr><td>${esc(j.kind === 'whatsapp' ? 'WhatsApp message' : 'Report email')} ${esc(j.ref)}</td><td>${esc(j.last_error || '')}</td><td class="right"><button class="btn sm" data-job-retry="${j.id}">Try again</button></td></tr>`).join('')}</tbody></table>` : ''}</div>`;
}
// ----- Start of Day -----
views.sod = async main => {
  const [info, st] = await Promise.all([api('/day'), api('/day/start')]);
  S.day = info;
  if (!info.can_start) {
    main.innerHTML = `<div class="toolbar"><h1>Start of Day</h1></div><div class="card">${
      info.mode === 'unclosed'
        ? `<p>${esc(fmtDate(info.day.date))} hasn't been closed yet. Finish its End of Day first.</p><a class="btn primary" href="#/eod">End of Day</a>`
        : `<p>${esc(fmtDate(info.day.date))} was started by <strong>${esc(info.day.opened_by)}</strong> at ${esc(timeOf(info.day.opened_at))}.</p>
         ${info.mode === 'late' ? '<p class="muted">It has been closed; the next day can be started tomorrow.</p>' : ''}<a class="btn" href="#/today">Back to Today</a>`
    }</div>`;
    return;
  }
  const late = st.late,
    last = st.last;
  main.innerHTML = `
    <div class="toolbar"><h1>☀️ Start of Day · ${esc(fmtDate(info.today))}${S.multi ? ` · ${esc(outletName(S.outletId))}` : ''}</h1></div>
    <div class="grid g2">
      <div class="card eod-step"><h2>1. The last day</h2>
        ${
          last
            ? `<p>${esc(fmtDate(last.date))} was closed by <strong>${esc(last.closed_by)}</strong> at ${esc(fmtDateTime(last.closed_at))}, prepared by ${esc(last.prepared_by)}.</p>
          <a class="btn sm" href="#/eod/${last.date}">Its End of Day report</a>`
            : '<p>This is the first business day.</p>'
        }
        ${
          late?.count
            ? `<div class="card notice" style="margin-top:12px"><div><strong>${late.count} late payment${late.count > 1 ? 's' : ''} after the close: ${money(late.total)}</strong>
            <div class="small muted">${Object.entries(late.by_method)
              .map(([m, v]) => `${m.toUpperCase()} ${money(v)}`)
              .join(' · ')}</div>
            <label class="check" style="margin-top:6px"><input type="checkbox" id="sd-ack"> I've checked the late sales${late.cash ? ` and the late cash (${money(late.cash)}) is with the takings` : ''}</label></div></div>`
            : ''
        }
      </div>
      <div class="card eod-step"><h2>2. Cash drawer</h2>
        ${st.drawer_open ? '<p>A drawer is already open.</p>' : `<label class="field">Opening float (cash in the drawer now)<input id="sd-float" type="number" min="0" step="1" value="2000"></label>`}
      </div>
    </div>
    <div class="card eod-step"><h2>3. This morning's bake <span class="muted small">optional — more can be added later from Production</span></h2>
      ${
        st.products.length
          ? `<table><thead><tr><th>Product</th><th>Category</th><th class="num">Carried over</th><th class="num">Baked now</th></tr></thead><tbody>
        ${st.products
          .map(
            p => `<tr><td>${esc(p.name)}</td><td class="muted">${esc(p.category)}</td><td class="num">${p.stock}</td>
          <td class="num"><input type="number" min="0" step="1" data-bake="${p.id}"></td></tr>`,
          )
          .join('')}</tbody></table>`
          : '<p class="muted">No stock-tracked products.</p>'
      }
    </div>
    <div class="toolbar"><span class="grow"></span><button class="btn primary big" id="sd-go">Start the day</button></div>`;
  $('#sd-go').onclick = async () => {
    const body = {
      opening_float: st.drawer_open ? 0 : Number($('#sd-float').value || 0),
      late_ack: $('#sd-ack')?.checked || false,
      baked: $$('[data-bake]', main)
        .map(i => ({ product_id: Number(i.dataset.bake), qty: Number(i.value) || 0 }))
        .filter(b => b.qty > 0),
    };
    try {
      await api('/day/start', { method: 'POST', body });
      await Promise.all([refreshDay(), loadBase()]);
      toast('Good morning — the day is open');
      location.hash = '#/today';
    } catch (e) {
      fail(e);
    }
  };
};
// ----- End of Day -----
export let eodDraft = { left: {} };
views.eod = async (main, [date] = []) => {
  const info = await api('/day');
  S.day = info;
  const cur = info.day;
  if (date && (!cur || date !== cur.date || cur.status === 'closed')) return eodReportView(main, date);
  if (!cur) {
    main.innerHTML = `<div class="toolbar"><h1>End of Day</h1></div><div class="empty card">No business day yet. <a href="#/sod">Start the day</a>.</div>`;
    return;
  }
  if (cur.status === 'closing') return eodReview(main, cur);
  if (cur.status === 'closed') return eodReportView(main, cur.date);
  return eodWizard(main);
};
export async function eodWizard(main) {
  const sh = await api('/day/eod');
  const d = sh.day,
    dr = eodDraft;
  if (dr.date !== d.date) eodDraft = Object.assign(dr, { date: d.date, left: {}, upi: '', card: '', rnote: '', note: '' });
  const state = ok => `<span class="state ${ok ? 'ok' : 'todo'}">${ok ? 'Done' : 'To do'}</span>`;
  const sys = m => sh.payments.byMethod[m] || 0;
  const reasons = sh.waste_reasons;
  const leftOf = p => dr.left[p.id] || (dr.left[p.id] = { counted: '', waste: '', reason: '', staff: '' });
  main.innerHTML = `
    <div class="toolbar"><h1>🌙 End of Day · ${esc(fmtDate(d.date))}${S.multi ? ` · ${esc(outletName(S.outletId))}` : ''}</h1><span class="grow muted small">Opened by ${esc(d.opened_by || '—')} at ${esc(timeOf(d.opened_at))}</span>
      <a class="btn" href="#/eod/history">Past days</a></div>
    ${d.status === 'open' && sh.maker_checker ? '<p class="small muted">You count and prepare the close; finance then approves it with their PIN.</p>' : ''}

    <div class="card eod-step"><h2>1. Orders still due ${state(!sh.due.length)}</h2>
      ${
        sh.due.length
          ? `<p class="small muted">Hand each one over, move it to another day, or mark a no-show (keeps the deposit; needs a supervisor).</p>
        <table><thead><tr><th>Order</th><th>Customer</th><th>Due</th><th>Items</th><th class="num">Balance</th><th></th></tr></thead><tbody>
        ${sh.due
          .map(
            o => `<tr data-oid="${o.id}"><td>#${o.id} ${badge(o.status)}</td><td>${esc(o.customer_name || '')}<div class="small muted">${esc(o.customer_phone || '')}</div></td>
          <td>${esc(fmtDate(o.pickup_date))} ${esc(o.pickup_window || '')}</td><td class="small">${esc(o.summary || '')}</td><td class="num">${money(balanceOf(o))}</td>
          <td class="right nowrap"><button class="btn sm primary" data-ho>Complete order</button> <button class="btn sm" data-mv>Move to tomorrow</button> <button class="btn sm danger" data-ns>No-show</button></td></tr>`,
          )
          .join('')}
        </tbody></table>`
          : '<p>Everything due has been completed or moved.</p>'
      }
      ${sh.quotes_due ? `<p class="small muted">${sh.quotes_due} unconfirmed quote${sh.quotes_due > 1 ? 's were' : ' was'} due; quotes don't block the close.</p>` : ''}
    </div>

    <div class="card eod-step"><h2>2. Cash drawer ${state(!sh.drawer_open)}</h2>
      ${
        sh.drawer_open
          ? `<p>The drawer is open — cash in it should be <strong>${money(sh.drawer_open.cash.expected)}</strong>. Count it and print the Z report.</p>
        <button class="btn primary" id="eo-count">Count &amp; close drawer</button>`
          : sh.drawers.length
            ? `<table class="small"><tbody>${sh.drawers
                .map(
                  z => `<tr><td>Drawer #${z.id}</td><td>expected ${money(z.expected)}</td><td>counted ${money(z.counted)}</td>
          <td class="${Math.abs(z.difference || 0) > 0.009 ? 'diff-bad' : 'diff-ok'}">${z.difference ? `${z.difference > 0 ? 'over' : 'short'} ${money(Math.abs(z.difference))}` : 'exact'}</td></tr>`,
                )
                .join('')}</tbody></table>`
            : '<p class="muted">No drawer was used today.</p>'
      }
    </div>

    <div class="card eod-step"><h2>3. UPI and card check <span id="rc-state"></span></h2>
      <p class="small muted">Enter today's totals from the UPI app or bank statement and from the card machine's settlement slip.</p>
      <table><thead><tr><th>Method</th><th class="num">Till says</th><th class="num">Bank / machine says</th><th class="num">Difference</th></tr></thead><tbody>
        ${['upi', 'card']
          .map(
            m => `<tr><td>${m.toUpperCase()}</td><td class="num">${money(sys(m))}</td>
          <td class="num"><input type="number" min="0" step="0.01" data-k="${m}" value="${esc(dr[m])}"></td><td class="num" id="rc-${m}"></td></tr>`,
          )
          .join('')}
        <tr><td>Cash</td><td class="num">${money(sys('cash'))}</td><td colspan="2" class="small muted">Checked by the drawer count</td></tr>
      </tbody></table>
      <label class="field full" style="margin-top:8px">Note (needed if anything differs)<input data-k="rnote" value="${esc(dr.rnote)}" placeholder="e.g. ₹200 UPI arrived after 10 pm, will show tomorrow"></label>
    </div>

    <div class="card eod-step"><h2>4. Leftovers and waste <span id="lf-state"></span></h2>
      ${
        sh.products.length
          ? `<p class="small muted">Count what's left of each item. Whatever isn't waste or staff use is carried over to tomorrow.
        <button class="btn sm" id="lf-match">Counts match the till</button>
        ${sh.products.some(p => p.expiring > 0) ? '<button class="btn sm" id="lf-exp">Waste what\'s expiring</button>' : ''}</p>
      <div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Till stock</th><th class="num">Expiring</th><th class="num">Counted</th><th class="num">Waste</th><th>Reason</th><th class="num">Staff use</th><th class="num">Carry over</th></tr></thead><tbody>
        ${sh.products
          .map(p => {
            const l = leftOf(p);
            return `<tr data-pid="${p.id}"><td>${esc(p.name)}</td><td class="num">${p.stock}</td>
          <td class="num">${p.shelf_life_days == null ? '<span class="muted">—</span>' : p.expiring > 0 ? `<span class="diff-bad">${p.expiring}</span>` : '0'}</td>
          <td class="num"><input type="number" min="0" step="1" data-l="counted" value="${esc(l.counted)}"></td>
          <td class="num"><input type="number" min="0" step="1" data-l="waste" value="${esc(l.waste)}"></td>
          <td><select data-l="reason"><option value=""></option>${reasons.map(r => `<option ${l.reason === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></td>
          <td class="num"><input type="number" min="0" step="1" data-l="staff" value="${esc(l.staff)}"></td><td class="num carry"></td></tr>`;
          })
          .join('')}
      </tbody></table></div>`
          : '<p class="muted">No stock-tracked products.</p>'
      }
    </div>

    <div class="grid g2">
      <div class="card eod-step"><h2>5. Check before you go</h2>
        ${
          sh.pending_links.length
            ? `<p><strong>${sh.pending_links.length} payment link${sh.pending_links.length > 1 ? 's' : ''} not marked paid.</strong> If the money is in the bank, open the order and press Mark paid.</p>
          <table class="small"><tbody>${sh.pending_links.map(l => `<tr data-oid="${l.order_id}" class="click"><td>#${l.order_id}</td><td>${esc(l.customer_name || '')}</td><td class="num">${money(l.amount)}</td><td class="muted">${esc(fmtDateTime(l.created_at))}</td></tr>`).join('')}</tbody></table>`
            : '<p>No payment links waiting.</p>'
        }
        ${sh.online_waiting ? `<p>${sh.online_waiting} online order${sh.online_waiting > 1 ? 's' : ''} waiting for payment.</p>` : ''}
      </div>
      <div class="card eod-step"><h2>6. Staff</h2>
        ${
          sh.clocked_in.length
            ? `<p>Still clocked in: ${sh.clocked_in.map(c => `<strong>${esc(c.name)}</strong> <span class="small muted">since ${esc(timeOf(c.since))}${c.on_break ? ', on break' : ''}</span>`).join(', ')}.</p>
          <p class="small muted">Everyone still clocked in is clocked out when the day is approved.</p>`
            : '<p>Nobody is clocked in.</p>'
        }
      </div>
    </div>

    <div class="card eod-step"><label class="field full">Notes for finance<textarea data-k="note" rows="2" placeholder="Anything unusual today">${esc(dr.note)}</textarea></label></div>
    <div class="toolbar"><span class="grow muted small" id="eo-msg"></span><button class="btn primary big" id="eo-submit">Submit for approval</button></div>`;

  const go = () => eodWizard(main);
  const n = v => (v === '' || v == null ? null : Number(v));
  const paint = () => {
    let rcOk = true;
    for (const m of ['upi', 'card']) {
      const a = n(dr[m]),
        c = $(`#rc-${m}`, main);
      if (a == null) {
        c.innerHTML = '<span class="muted">—</span>';
        rcOk = false;
        continue;
      }
      const diff = round2(a - sys(m));
      c.innerHTML =
        Math.abs(diff) < 0.01 ? '<span class="diff-ok">✓ matches</span>' : `<span class="diff-bad">${diff > 0 ? '+' : '−'}${money(Math.abs(diff))}</span>`;
      if (Math.abs(diff) >= 0.01 && !dr.rnote.trim()) rcOk = false;
    }
    $('#rc-state', main).innerHTML = state(rcOk);
    let lfOk = true;
    for (const p of sh.products) {
      const l = leftOf(p),
        row = $(`tr[data-pid="${p.id}"]`, main);
      const counted = n(l.counted);
      const carry = counted == null ? null : round2(counted - (n(l.waste) || 0) - (n(l.staff) || 0));
      row.querySelector('.carry').innerHTML = carry == null ? '<span class="muted">—</span>' : carry < 0 ? '<span class="diff-bad">too much</span>' : carry;
      if (counted == null || carry < 0 || ((n(l.waste) || 0) > 0 && !l.reason)) lfOk = false;
    }
    if ($('#lf-state', main)) $('#lf-state', main).innerHTML = state(lfOk);
    const todo = [
      sh.due.length && 'orders still due',
      sh.drawer_open && 'the cash drawer',
      !rcOk && 'the UPI / card check',
      !lfOk && 'the leftovers count',
    ].filter(Boolean);
    $('#eo-msg', main).textContent = todo.length ? `Still to do: ${todo.join(', ')}.` : 'Everything is done — submit it for finance to approve.';
  };
  main.oninput = main.onchange = e => {
    const t = e.target;
    if (t.dataset.k) dr[t.dataset.k] = t.value;
    if (t.dataset.l) leftOf({ id: Number(t.closest('[data-pid]').dataset.pid) })[t.dataset.l] = t.value;
    paint();
  };
  main.onclick = async e => {
    const b = e.target.closest('button, tr.click');
    if (!b) return;
    const oid = Number(b.closest('[data-oid]')?.dataset.oid);
    try {
      if (b.id === 'eo-count') return drawerCloseModal(sh.drawer_open, go);
      if (b.id === 'lf-exp') {
        const why = reasons.find(r => /expir|stale/i.test(r)) || reasons[0] || '';
        for (const p of sh.products.filter(x => x.expiring > 0)) {
          const l = leftOf(p);
          if (l.counted === '') l.counted = String(Math.max(0, p.stock));
          l.waste = String(Math.min(Number(l.counted), p.expiring));
          l.reason = why;
        }
        return go();
      }
      if (b.id === 'lf-match') {
        for (const p of sh.products) {
          const l = leftOf(p);
          if (l.counted === '') l.counted = String(Math.max(0, p.stock));
        }
        return go();
      }
      if (b.matches('tr.click')) return openOrder(oid, go);
      if (b.hasAttribute('data-ho')) {
        if (await handOver(sh.due.find(o => o.id === oid))) go();
        return;
      }
      if (b.hasAttribute('data-mv')) {
        await api(`/day/eod/orders/${oid}`, { method: 'POST', body: { action: 'move' } });
        toast(`Order #${oid} moved to tomorrow`);
        return go();
      }
      if (b.hasAttribute('data-ns')) {
        if (!(await confirmBox(`Mark order #${oid} as a no-show? It is cancelled and any deposit is kept.`, 'No-show', true))) return;
        await api(`/day/eod/orders/${oid}`, { method: 'POST', body: { action: 'noshow' } });
        toast(`Order #${oid} marked no-show`);
        return go();
      }
      if (b.id === 'eo-submit') {
        const body = {
          recon: { upi: dr.upi, card: dr.card, note: dr.rnote },
          note: dr.note,
          leftovers: sh.products.map(p => {
            const l = leftOf(p);
            return { product_id: p.id, counted: l.counted, waste: n(l.waste) || 0, waste_reason: l.reason, staff: n(l.staff) || 0 };
          }),
        };
        await api('/day/eod/prepare', { method: 'POST', body });
        eodDraft = { left: {} };
        toast('Submitted — finance can now approve the End of Day');
        await refreshDay();
        return views.eod(main);
      }
    } catch (er) {
      fail(er);
    }
  };
  paint();
}
export async function eodReview(main, day) {
  const rep = await api(`/day/${day.date}/report`);
  const mc = S.day.maker_checker;
  main.innerHTML = `
    <div class="toolbar"><h1>🌙 End of Day · ${esc(fmtDate(day.date))}</h1><span class="badge">Waiting for approval</span><span class="grow"></span>
      <a class="btn" href="#/eod/history">Past days</a></div>
    <div class="card notice"><div class="grow">Prepared by <strong>${esc(day.prepared_by)}</strong> at ${esc(timeOf(day.prepared_at))}.
      ${mc ? `Someone from finance other than ${esc(day.prepared_by)} must approve it.` : 'Finance approves it with their PIN.'} Sales made now are recorded as late sales.</div>
      <button class="btn danger" id="rv-back">Send back</button><button class="btn primary" id="rv-ok">Approve &amp; close the day</button></div>
    <div class="spacer"></div>
    ${reportBodyHtml(rep)}`;
  $('#rv-back').onclick = () => {
    const m = modal({
      title: 'Send the End of Day back',
      body: `<label class="field full">What needs fixing?<textarea id="rb-note" rows="3"></textarea></label>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn danger" id="rb-go">Send back</button>',
    });
    $('#rb-go', m.el).onclick = async () => {
      try {
        await api('/day/eod/reject', { method: 'POST', body: { note: $('#rb-note', m.el).value } });
        m.close();
        toast('Sent back — the day is open again');
        await refreshDay();
        views.eod(main);
      } catch (e) {
        fail(e);
      }
    };
  };
  $('#rv-ok').onclick = () => {
    const m = modal({
      title: 'Approve the End of Day',
      body: `<p>Approving closes ${esc(fmtDate(day.date))}: stock counts and waste are applied, everyone still clocked in is clocked out, and a backup is taken.</p>
        <label class="field">Approver's PIN<input id="ap-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8"></label><div id="ap-err" class="small err-text"></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="ap-go">Approve</button>',
    });
    const goApprove = async () => {
      try {
        const r = await api('/day/eod/approve', { method: 'POST', body: { pin: $('#ap-pin', m.el).value }, approve: false });
        m.close();
        toast(r.backup?.startsWith('Backup failed') ? `Day closed. ${r.backup}` : 'Day closed and backed up', r.backup?.startsWith('Backup failed'));
        await refreshDay();
        eodReportView(main, day.date, r.report);
      } catch (e) {
        $('#ap-err', m.el).textContent = e.message;
        $('#ap-pin', m.el).select();
      }
    };
    $('#ap-go', m.el).onclick = goApprove;
    $('#ap-pin', m.el).addEventListener('keydown', e => {
      if (e.key === 'Enter') goApprove();
    });
    setTimeout(() => $('#ap-pin', m.el).focus(), 30);
  };
}
export async function eodReportView(main, date, rep) {
  if (date === 'history') return eodHistory(main);
  rep ||= await api(`/day/${date}/report`);
  const info = S.day;
  const canReopen = can('admin') && info?.day?.date === date && info.day.status === 'closed';
  main.innerHTML = `
    <div class="toolbar"><h1>🌙 End of Day · ${esc(fmtDate(date))}</h1><span class="muted small grow">${esc(rep.basis_label)}</span>
      <a class="btn" href="#/eod/history">Past days</a>
      <button class="btn" id="er-csv">⬇ CSV</button><button class="btn primary" id="er-print">🖨 Print</button>
      ${canReopen ? '<button class="btn danger" id="er-reopen">Reopen day</button>' : ''}</div>
    ${reportBodyHtml(rep)}`;
  $('#er-print').onclick = () => printHtml(reportPrintHtml(rep));
  $('#er-csv').onclick = () => reportCsv(rep);
  $('#er-reopen')?.addEventListener('click', () => {
    const m = modal({
      title: `Reopen ${fmtDate(date)}`,
      body: `<p>The day becomes open again for corrections and must be closed again with a new End of Day. This is recorded.</p>
      <label class="field full">Reason<textarea id="ro-why" rows="2"></textarea></label>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn danger" id="ro-go">Reopen</button>',
    });
    $('#ro-go', m.el).onclick = async () => {
      try {
        await api('/day/reopen', { method: 'POST', body: { reason: $('#ro-why', m.el).value } });
        m.close();
        toast('Day reopened');
        await refreshDay();
        views.eod(main);
      } catch (e) {
        fail(e);
      }
    };
  });
}
export async function eodHistory(main) {
  const days = await api('/day/history');
  const st = { open: 'Open', closing: 'Waiting for approval', closed: 'Closed' };
  main.innerHTML = `<div class="toolbar"><h1>Business days</h1></div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>Day</th><th>Status</th><th>Opened</th><th>Prepared</th><th>Approved</th></tr></thead><tbody>
      ${
        days
          .map(
            d => `<tr class="click" data-date="${d.date}"><td><strong>${esc(fmtDate(d.date))}</strong></td><td>${st[d.status]}</td>
        <td class="small">${esc(d.opened_by || '')} ${esc(timeOf(d.opened_at))}</td><td class="small">${esc(d.prepared_by || '')} ${esc(timeOf(d.prepared_at))}</td>
        <td class="small">${esc(d.closed_by || '')} ${esc(timeOf(d.closed_at))}</td></tr>`,
          )
          .join('') || '<tr><td colspan="5" class="muted">No days yet</td></tr>'
      }
    </tbody></table></div>`;
  main.onclick = e => {
    const r = e.target.closest('[data-date]');
    if (r) location.hash = `#/eod/${r.dataset.date}`;
  };
}
