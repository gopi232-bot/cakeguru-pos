// Screens: KOTs, KOT reports and Kitchen reports.
import { api } from './api.js';
import { $, esc, fail, todayStr, views } from './basics.js';
import { fmtHM, fmtQty } from './item-pickers.js';
import { CASH_RANGES } from './money-screens.js';
import { currentView } from './navigation.js';
import { printHtml } from './printouts.js';
import { reportBodyHtml, reportPrintHtml } from './reports.js';
import { itemLabel } from './shared.js';
import { can } from './sign-in.js';

// ---------- View: KOTs (kitchen display) ----------
export let kotTimer = null;
views.kots = async main => {
  const ks = await api('/kots');
  const works = can('kot'); // R79: only the live kitchen acts on a KOT; others can see where it has got to
  const open = ks.filter(k => !k.done_at),
    done = ks.filter(k => k.done_at).slice(0, 20);
  const age = k => Math.max(0, Math.round((Date.now() - new Date(k.created_at.replace(' ', 'T')).getTime()) / 60000));
  const cancel = k => k.kind === 'cancel';
  const action = k =>
    !works || k.done_at
      ? ''
      : cancel(k)
        ? `<button class="btn primary block" data-done="${k.id}">✓ Seen</button>`
        : k.accepted_at
          ? `<button class="btn primary block" data-done="${k.id}">✓ Finished</button>`
          : `<button class="btn primary block" data-accept="${k.id}">✓ Accept</button>`;
  const status = k =>
    cancel(k)
      ? ''
      : k.done_at
        ? `Finished${k.done_by ? ` by ${esc(k.done_by)}` : ''}`
        : k.accepted_at
          ? `<strong>In the kitchen</strong>${k.accepted_by ? `: accepted by ${esc(k.accepted_by)} at ${esc(fmtHM(k.accepted_at.slice(11, 16)))}` : ''}`
          : '<strong>New</strong>: waiting for the kitchen to accept';
  const card =
    k => `<div class="card kot-card ${k.done_at ? 'done' : cancel(k) ? 'cancel' : age(k) >= 15 ? 'late' : k.accepted_at ? 'accepted' : ''}" data-kot="${k.id}">
    <div class="row"><strong class="grow">${cancel(k) ? 'CANCEL ' : ''}KOT ${k.kot_no} · ${esc(k.counter_name)}</strong><span class="small muted">${k.done_at ? `finished ${esc(fmtHM(k.done_at.slice(11, 16)))}` : `${age(k)} min`}</span></div>
    <div class="small muted">${k.table_label ? `🍽 Table ${esc(k.table_label)}` : 'Counter sale'}${k.taken_by ? ` · ${esc(k.taken_by)}` : ''}</div>
    <ul class="kot-items">${k.items.map(i => `<li><strong>${fmtQty(i.qty)} ×</strong> ${esc(itemLabel(i))}${i.note ? `<div class="small">↳ ${esc(i.note)}</div>` : ''}</li>`).join('')}</ul>
    ${cancel(k) && !k.done_at ? '<div class="small"><strong>Do not make these</strong></div>' : ''}
    ${k.print_error ? `<div class="small err-text">⚠ Kitchen printer: ${esc(k.print_error)}</div>` : ''}
    ${status(k) ? `<div class="small">${status(k)}</div>` : ''}
    ${action(k)}</div>`;
  main.innerHTML = `<div class="toolbar"><h1>KOTs</h1><span class="grow small muted">${works ? 'Accept a KOT when you start it, and mark it finished when it leaves the counter.' : 'The live kitchen accepts and finishes each KOT. You can see here where it has got to.'}</span><button class="btn" id="kt-ref">↻ Refresh</button></div>
    ${open.length ? `<div class="kot-grid">${open.map(card).join('')}</div>` : '<div class="empty card">Nothing waiting 👍</div>'}
    ${done.length ? `<h3 style="margin-top:16px">Finished today</h3><div class="kot-grid">${done.map(card).join('')}</div>` : ''}`;
  main.onclick = async e => {
    const b = e.target.closest('[data-accept], [data-done]');
    if (b) {
      try {
        await api(`/kots/${b.dataset.accept || b.dataset.done}/${b.dataset.accept ? 'accept' : 'done'}`, { method: 'POST' });
        views.kots(main);
      } catch (er) {
        fail(er);
      }
    }
  };
  $('#kt-ref').onclick = () => views.kots(main);
  clearInterval(kotTimer);
  kotTimer = setInterval(() => {
    if (currentView === 'kots' && document.body.contains(main) && !document.querySelector('.modal-bg')) views.kots(main).catch(() => {});
    else if (currentView !== 'kots') clearInterval(kotTimer);
  }, 20000);
};
// R79: the live kitchen's reports, for its own shop, with no prices.
export const KOT_REPORT_TABS = [
  ['kot_time', '⏱ KOT process time'],
  ['kot_slips', '🚫 Cancel KOTs'],
];
export let kotRep = { kind: 'kot_time', range: 'today', from: '', to: '' };
views.kotreports = async main => {
  const s = kotRep;
  const params = { kind: s.kind, range: s.range, ...(s.range === 'custom' ? { from: s.from || todayStr(), to: s.to || s.from || todayStr() } : {}) };
  let model = null,
    err = null;
  await api(`/report?${new URLSearchParams(params)}`)
    .then(m => {
      model = m;
    })
    .catch(e => {
      err = e.message;
    });
  main.innerHTML = `<div class="toolbar"><h1>⏱ KOT reports</h1></div>
    <div class="row">${KOT_REPORT_TABS.map(([k, l]) => `<button class="btn ${k === s.kind ? 'primary' : ''}" data-rep="${k}">${l}</button>`).join('')}</div><div class="spacer"></div>
    <div class="card"><div class="form">
      <label class="field">Date<select id="kq-range">${CASH_RANGES.map(([v, l]) => `<option value="${esc(v)}" ${s.range === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      ${s.range === 'custom' ? `<label class="field">From<input type="date" id="kq-from" value="${esc(s.from || todayStr())}"></label><label class="field">To<input type="date" id="kq-to" value="${esc(s.to || s.from || todayStr())}"></label>` : ''}
    </div></div><div class="spacer"></div>
    ${err ? `<div class="empty card">⚠️ ${esc(err)}</div>` : `<div class="toolbar"><h2 class="grow" style="margin:0">${esc(model.title)} <span class="muted small">· ${esc(model.period.label)}</span></h2><button class="btn" id="kq-print">🖨 Print</button></div>${reportBodyHtml(model, { plain: true })}`}`;
  const set = (k, v) => {
    kotRep = { ...kotRep, [k]: v };
    views.kotreports(main);
  };
  [
    ['#kq-range', 'range'],
    ['#kq-from', 'from'],
    ['#kq-to', 'to'],
  ].forEach(([id, k]) => $(id)?.addEventListener('change', e => set(k, e.target.value)));
  $('#kq-print')?.addEventListener('click', () => printHtml(reportPrintHtml(model)));
  main.onclick = e => {
    const b = e.target.closest('[data-rep]');
    if (b) set('kind', b.dataset.rep);
  };
};
// ---------- View: Kitchen reports ----------
// R26: the icing team and the supervisor see the same reports. View only, no prices or phone numbers.
export const KITCHEN_REPORTS = [
  ['ck_orders', '🎂 Cake orders'],
  ['ck_flavours', '🍰 Flavour wise'],
  ['ck_chefs', '👩‍🍳 Chef wise'],
  ['ck_delayed', '⏰ Delayed cakes'],
];
export let kitchenRep = { kind: 'ck_orders', range: 'today', from: '', to: '', outlet: '' };
views.kitchenreports = async main => {
  const s = kitchenRep;
  const params = {
    kind: s.kind,
    range: s.range,
    ...(s.range === 'custom' ? { from: s.from || todayStr(), to: s.to || s.from || todayStr() } : {}),
    ...(s.outlet ? { outlet: s.outlet } : {}),
  };
  let model = null,
    err = null;
  const [outlets] = await Promise.all([
    api('/outlets')
      .then(r => r.outlets.filter(o => o.active))
      .catch(() => []),
    api(`/report?${new URLSearchParams(params)}`)
      .then(m => {
        model = m;
      })
      .catch(e => {
        err = e.message;
      }),
  ]);
  const sel = (id, opts, val, label) =>
    `<label class="field">${label}<select id="${id}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  main.innerHTML = `<div class="toolbar"><h1>🧁 Kitchen reports</h1></div>
    <div class="row">${KITCHEN_REPORTS.map(([k, l]) => `<button class="btn ${k === s.kind ? 'primary' : ''}" data-rep="${k}">${l}</button>`).join('')}</div><div class="spacer"></div>
    <div class="card"><div class="form">
      ${sel('kr-range', CASH_RANGES, s.range, 'Delivery date')}
      ${s.range === 'custom' ? `<label class="field">From<input type="date" id="kr-from" value="${esc(s.from || todayStr())}"></label><label class="field">To<input type="date" id="kr-to" value="${esc(s.to || s.from || todayStr())}"></label>` : ''}
      ${outlets.length > 1 ? sel('kr-outlet', [['', 'All outlets'], ...outlets.map(o => [o.id, o.name])], s.outlet, 'Outlet') : ''}
    </div></div><div class="spacer"></div>
    ${err ? `<div class="empty card">⚠️ ${esc(err)}</div>` : `<div class="toolbar"><h2 class="grow" style="margin:0">${esc(model.title)} <span class="muted small">· ${esc(model.period.label)}</span></h2><button class="btn" id="kr-print">🖨 Print</button></div>${reportBodyHtml(model, { plain: true })}`}`;
  const set = (k, v) => {
    kitchenRep = { ...kitchenRep, [k]: v };
    views.kitchenreports(main);
  };
  [
    ['#kr-range', 'range'],
    ['#kr-from', 'from'],
    ['#kr-to', 'to'],
    ['#kr-outlet', 'outlet'],
  ].forEach(([id, k]) => $(id)?.addEventListener('change', e => set(k, e.target.value)));
  $('#kr-print')?.addEventListener('click', () => printHtml(reportPrintHtml(model)));
  main.onclick = e => {
    const b = e.target.closest('[data-rep]');
    if (b) set('kind', b.dataset.rep);
  };
};
