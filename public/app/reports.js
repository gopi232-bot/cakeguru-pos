// Screen: Reports.
import { PDF_HINT, namePdf } from '../tables.js';
import { api } from './api.js';
import { $, APP, S, WEEKDAYS, esc, fail, fmtDate, fmtDateTime, money, toast, todayStr, views } from './basics.js';
import { showZ } from './cash-drawer.js';
import { confirmBox, modal } from './dialogs.js';
import { openOrder } from './order-detail.js';
import { printHtml } from './printouts.js';
import {
  BASES,
  BASIS_NAME,
  CATEGORY_KINDS,
  DEFAULT_PARAMS,
  NO_STATUS,
  ORDER_KINDS,
  OTYPE_OPTS,
  PAY_OPTS,
  PERIOD_KINDS,
  RANGES,
  REPORT_GROUPS,
  REPORT_KINDS,
  REPORT_RIGHT,
  STATUS_OPTS,
} from './report-lists.js';
import { has, moduleShown } from './sign-in.js';

export const fmtVal = (v, fmt) => {
  if (v == null || v === '') return '';
  if (typeof v === 'string' && !['text', 'date', 'datetime'].includes(fmt) && isNaN(Number(v))) return esc(v);
  switch (fmt) {
    case 'money':
      return money(v);
    case 'int':
      return Number(v).toLocaleString('en-IN');
    case 'num':
      return Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
    case 'pct':
      return `${Number(v).toFixed(1)}%`;
    case 'hours':
      return `${Number(v).toFixed(2)} h`;
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(v) ? esc(fmtDate(v)) : esc(v);
    case 'datetime':
      return /^\d{4}-\d{2}-\d{2} /.test(v) ? esc(fmtDateTime(v)) : esc(v);
    default:
      return esc(v);
  }
};
export const isNumCol = c => ['money', 'int', 'num', 'pct', 'hours'].includes(c.fmt);
export const cellFmt = (r, c) => (r._fmt && c.fmt !== 'text' ? r._fmt : c.fmt);
// A table's printed rows: its rows (sub-totals marked), the totals row, then minimum / maximum / average.
export const tableLines = t => [
  ...t.rows.map(r => ({ r, cls: r._sub ? 'sub-row' : '' })),
  ...(t.totals ? [{ r: t.totals, cls: 'totals-row' }] : []),
  ...(t.stats ? ['min', 'max', 'avg'].map(k => ({ r: t.stats[k], cls: 'stats-row' })) : []),
];
export const jsonParam = v => {
  try {
    return JSON.parse(v || '{}');
  } catch {
    return {};
  }
};
export function reportBodyHtml(m, { print = false, plain = false } = {}) {
  const maxPt = Math.max(1, ...(m.chart?.points || []).map(p => p.value));
  const sub = jsonParam(m.params?.sub),
    hide = jsonParam(m.params?.hide);
  const tools = (t, i) =>
    print || plain || t.kv || !t.all_columns || !t.rows.length
      ? ''
      : `<div class="rep-tools">
    <details class="multi" ${repState.openCols === t.title ? 'open' : ''}><summary>Columns${(hide[t.title] || []).length ? ` · ${hide[t.title].length} hidden` : ''}</summary><div class="multi-list">
      ${t.all_columns
        .slice(1)
        .map(
          c =>
            `<label class="check"><input type="checkbox" data-col="${esc(c.key)}" data-t="${i}" ${(hide[t.title] || []).includes(c.key) ? '' : 'checked'}> ${esc(c.label)}</label>`,
        )
        .join('')}</div></details>
    <label class="small">Sub-totals by <select data-sub="${i}"><option value="">—</option>${t.all_columns
      .filter(c => !isNumCol(c))
      .map(c => `<option value="${esc(c.key)}" ${sub[t.title] === c.key ? 'selected' : ''}>${esc(c.label)}</option>`)
      .join('')}</select></label></div>`;
  return `
    ${m.kpis?.length ? `<div class="grid g4 rep-kpis">${m.kpis.map(k => `<div class="${print ? 'kpi-print' : 'card kpi'}"><div class="v">${fmtVal(k.value, k.fmt)}</div><div class="l">${esc(k.label)}</div></div>`).join('')}</div>` : ''}
    ${!print && m.chart?.points.length > 1 ? `<div class="card"><h3>${esc(m.chart.title)}</h3><div class="bars">${m.chart.points.map(p => `<div class="bar" style="height:${(p.value / maxPt) * 100}%" data-tip="${esc(/^\d{4}-\d{2}-\d{2}$/.test(p.label) ? fmtDate(p.label) : p.label)}: ${esc(money(p.value))}"></div>`).join('')}</div></div>` : ''}
    ${m.tables
      .map(
        (
          t,
          i,
        ) => `<div class="${print ? '' : 'card table-wrap'} rep-table${t.driver ? ' driver' : ''}"><div class="rep-thead"><h3>${esc(t.title)}${t.rows.length > 12 ? ` <span class="muted small">(${t.rows.filter(r => !r._sub).length})</span>` : ''}</h3>${tools(t, i)}</div>
      ${
        t.rows.length
          ? `<table class="${print ? 'doc-items' : ''}"><thead><tr>${t.columns.map(c => `<th class="${isNumCol(c) ? 'num' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>
        ${tableLines(t)
          .map(
            ({ r, cls }) =>
              `<tr ${!cls && (r.order_id || (t.title === 'Orders' && r.id)) ? `data-oid="${r.order_id || r.id}" class="click"` : !cls && r.opened ? `data-zid="${r.id}" class="click"` : `class="${cls}"`}>${t.columns.map(c => `<td class="${isNumCol(c) ? 'num' : ''}">${fmtVal(r[c.key], cellFmt(r, c))}</td>`).join('')}</tr>`,
          )
          .join('')}
      </tbody></table>`
          : '<div class="empty">Nothing in this period.</div>'
      }</div>`,
      )
      .join(print ? '' : '<div class="spacer"></div>')}
    ${m.notes?.length ? `<p class="small muted">${m.notes.map(esc).join('<br>')}</p>` : ''}`;
}
export const reportPrintHtml = m => `<div class="doc page ${m.kind === 'delivery' || m.tables.some(t => t.columns.length > 9) ? 'landscape' : ''}">
  <div class="doc-head"><div><strong>${esc(m.bakery)}</strong><div class="doc-title">${esc(m.title).toUpperCase()}</div></div>
    <div class="doc-meta"><div>${esc(m.period.label)}</div><div class="small">${esc(m.basis_label || '')}</div><div class="small">Printed ${esc(fmtDateTime(m.generated_at))}</div></div></div>
  ${reportBodyHtml(m, { print: true })}</div>`;
export const reportFile = m => `${m.title.replace(/[^\w-]+/g, '_')}_${m.period.from}_${m.period.to}`;
export const saveBlob = (blob, name) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
export function reportCsv(m) {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const out = [[m.title, m.period.label, m.basis_label || ''].map(q).join(',')];
  if (m.kpis?.length) out.push('', ...m.kpis.map(k => [q(k.label), q(k.value)].join(',')));
  for (const t of m.tables) {
    out.push('', q(t.title), t.columns.map(c => q(c.label)).join(','));
    for (const { r } of tableLines(t)) out.push(t.columns.map(c => q(r[c.key])).join(','));
  }
  saveBlob(new Blob(['﻿' + out.join('\r\n')], { type: 'text/csv' }), `${reportFile(m)}.csv`);
}
// Excel comes from the server (one sheet per table); the API needs the app header, so fetch it rather than link to it.
export async function reportExcel(m, url) {
  const res = await fetch(url, { headers: { 'x-cg-app': APP } });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Excel download failed');
  saveBlob(await res.blob(), `${reportFile(m)}.xlsx`);
}
export let repState = { kind: 'summary', params: { ...DEFAULT_PARAMS.summary }, saved: null, inbox: null, openCols: null, find: '' };
// Start on the first report this person may open.
export const firstReport = () => REPORT_GROUPS.find(([g]) => has(`rep.${REPORT_RIGHT[g]}`))?.[1][0][0] || 'summary';
views.reports = async main => {
  const groupShown = g => has(`rep.${REPORT_RIGHT[g]}`) && (g !== 'Inventory' || moduleShown(['stores', 'production'])); // R126
  const allowed = REPORT_GROUPS.filter(([g]) => groupShown(g)).flatMap(([, ks]) => ks.map(k => k[0]));
  if (!repState.inbox && !repState.saved && !allowed.includes(repState.kind) && allowed.length)
    repState = { ...repState, kind: firstReport(), params: { ...(DEFAULT_PARAMS[firstReport()] || { range: 'today' }) } };
  const [savedList, cats] = await Promise.all([api('/saved-reports'), Promise.resolve([...new Set(S.products.map(p => p.category))].sort())]);
  if (['inv_stock', 'inv_flow'].includes(repState.kind) && !S.matCats)
    S.matCats = await api('/inv/materials')
      .then(r => [...new Set((r.materials || r).map(m => m.category).filter(Boolean))].sort())
      .catch(() => []);
  const { kind, params } = repState;
  const query = () => new URLSearchParams({ kind, ...params });
  let model = null,
    err = null;
  try {
    if (repState.inbox) model = (await api(`/report-runs/${repState.inbox}`)).model;
    else model = await api(`/report?${query()}`);
  } catch (e) {
    err = e.message;
  }
  const sel = (id, opts, val, label) =>
    `<label class="field">${label}<select id="${id}">${opts.map(([v, l]) => `<option value="${v}" ${String(val ?? '') === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  const typeOpts =
    kind === 'delivery'
      ? [
          ['', 'Retail & wholesale'],
          ['order', 'Retail orders'],
          ['wholesale', 'Wholesale'],
        ]
      : [
          ['', 'All sales'],
          ['sale', 'Walk-in'],
          ['order', 'Orders'],
          ['wholesale', 'Wholesale'],
        ];
  const isOrder = ORDER_KINDS.includes(kind),
    timed = isOrder || ['payments', 'due_received'].includes(kind);
  const outs = S.outlets.filter(o => o.active),
    picked = String(params.outlet || '')
      .split(',')
      .filter(Boolean);
  const outletPick =
    S.multi && !['delivery', 'gstr1'].includes(kind)
      ? `<div class="field">Outlets<details class="multi" ${repState.openOutlets ? 'open' : ''}><summary>${
          picked.length
            ? esc(
                outs
                  .filter(o => picked.includes(String(o.id)))
                  .map(o => o.name)
                  .join(', '),
              )
            : 'All outlets'
        }</summary>
    <div class="multi-list">${outs.map(o => `<label class="check"><input type="checkbox" data-outlet="${o.id}" ${picked.includes(String(o.id)) ? 'checked' : ''}> ${esc(o.name)}</label>`).join('')}</div></details></div>`
      : '';
  main.innerHTML = `
    <div class="toolbar"><h1>Reports</h1><span class="grow"></span><button class="btn" id="rp-inbox">📥 Report inbox</button></div>
    <div class="rep-layout">
      <aside class="rep-side">
        <input id="rp-find" class="rep-find" placeholder="Find a report…" value="${esc(repState.find)}" autocomplete="off">
        ${REPORT_GROUPS.filter(([g]) => groupShown(g))
          .map(
            ([g, ks]) =>
              `<h3 class="rep-sub" data-group>${esc(g)}</h3>${ks.map(([k, l, ic]) => `<button class="rep-pick ${!repState.inbox && !repState.saved && k === kind ? 'active' : ''}" data-kind="${k}" data-name="${esc(l.toLowerCase())}">${ic} ${l}</button>`).join('')}`,
          )
          .join('')}
        <h3 class="rep-sub">Saved</h3>
        ${savedList.map(sv => `<button class="rep-pick ${repState.saved === sv.id ? 'active' : ''}" data-saved="${sv.id}">⭐ ${esc(sv.name)}${sv.schedule ? `<span class="small muted"> · ${esc(scheduleText(sv.schedule))}</span>` : ''}</button>`).join('') || '<p class="small muted">Save a report to rerun it in one tap — or to have it sent on a schedule.</p>'}
      </aside>
      <section class="rep-main">
        ${
          repState.inbox
            ? `<div class="card notice">📥 Saved run from ${esc(fmtDateTime(model?.generated_at || ''))} <button class="btn sm" data-kind="${kind}">Back to live reports</button></div><div class="spacer"></div>`
            : `
        <div class="card rep-controls"><div class="form">
          ${sel('rp-range', RANGES, params.range || 'custom', 'Period')}
          ${params.range === 'custom' || !params.range ? `<label class="field">From<input type="date" id="rp-from" value="${esc(params.from || todayStr())}"></label><label class="field">To<input type="date" id="rp-to" value="${esc(params.to || params.from || todayStr())}"></label>` : ''}
          ${
            BASES[kind]
              ? sel(
                  'rp-basis',
                  BASES[kind].map(b => [b, BASIS_NAME[b]]),
                  params.basis || BASES[kind][0],
                  'Dates are',
                )
              : ''
          }
          ${
            kind === 'due_received'
              ? sel(
                  'rp-by',
                  [
                    ['', 'Date the money came in'],
                    ['invoice', 'Bill date'],
                  ],
                  params.by || '',
                  'Dates are',
                )
              : ''
          }
          ${PERIOD_KINDS.includes(kind) ? sel('rp-period', [['', kind === 'invoices' ? 'Whole period' : 'Day wise'], ...(kind === 'invoices' ? [['day', 'Day wise']] : []), ['month', 'Month wise'], ['year', 'Year wise']], params.period || '', 'Group by') : ''}
          ${isOrder && !NO_STATUS.includes(kind) ? sel('rp-status', STATUS_OPTS, params.status || '', 'Bill status') : ''}
          ${isOrder ? sel('rp-otype', OTYPE_OPTS, params.otype || '', 'Order type') : ''}
          ${isOrder ? sel('rp-pay', PAY_OPTS, params.pay || '', 'Payment') : ''}
          ${['summary', 'transactions', 'items', 'staff', 'gst', 'delivery'].includes(kind) ? sel('rp-type', typeOpts, params.type || '', 'Sales') : ''}
          ${
            kind === 'transactions'
              ? sel(
                  'rp-group',
                  [
                    ['', 'Every order'],
                    ['day', 'Totals per day'],
                  ],
                  params.group || '',
                  'Show',
                )
              : ''
          }
          ${
            kind === 'gst'
              ? sel(
                  'rp-group',
                  [
                    ['day', 'Per day'],
                    ['month', 'Per month'],
                  ],
                  params.group || 'day',
                  'Group',
                )
              : ''
          }
          ${kind === 'payments' ? sel('rp-method', [['', 'All methods'], ...['cash', 'card', 'upi', 'bank', 'cheque', 'other'].map(x => [x, x.toUpperCase()])], params.method || '', 'Method') : ''}
          ${CATEGORY_KINDS.includes(kind) ? sel('rp-category', [['', 'All categories'], ...cats.map(c => [c, c])], params.category || '', 'Category') : ''}
          ${kind === 'items' ? sel('rp-department', [['', 'All departments'], ...S.departments.map(dp => [dp.id, dp.name])], params.department || '', 'Department') : ''}
          ${
            kind === 'groups'
              ? sel(
                  'rp-by',
                  [
                    ['group', 'Group'],
                    ['brand', 'Brand'],
                    ['tag', 'Tag'],
                  ],
                  params.by || 'group',
                  'Show by',
                )
              : ''
          }
          ${
            kind === 'audit'
              ? sel(
                  'rp-action',
                  [
                    ['', 'Every change'],
                    ['reprint', 'Reprints'],
                    ['cancel', 'Cancelled after print / KOT'],
                    ['payment_method', 'Payment method changed'],
                    ['payment_added', 'Payment added after print'],
                    ['item_void', 'Item taken off after KOT'],
                    ['table_void', 'Table cancelled'],
                    ['waive', 'Waived off'],
                    ['return', 'Sales returns'],
                  ],
                  params.action || '',
                  'Change',
                )
              : ''
          }
          ${['inv_stock', 'inv_flow'].includes(kind) ? sel('rp-category', [['', 'All categories'], ...(S.matCats || []).map(c => [c, c])], params.category || '', 'Category') : ''}
          ${kind === 'inv_stock' ? `<label class="check"><input type="checkbox" id="rp-low" ${params.low === '1' ? 'checked' : ''}> Only low / out of stock</label>` : ''}
          ${kind === 'inv_asof' ? `<label class="field">At time<input type="time" id="rp-time_to" value="${esc(params.time_to || '')}"></label>` : ''}
          ${kind === 'hsn' ? `<label class="field">HSN starts with<input id="rp-hsn" inputmode="numeric" value="${esc(params.hsn || '')}"></label>` : ''}
          ${kind === 'due_received' ? `<label class="field">Customer mobile<input id="rp-phone" inputmode="tel" value="${esc(params.phone || '')}"></label>` : ''}
          ${timed ? `<label class="field">From time<input type="time" id="rp-time_from" value="${esc(params.time_from || '')}"></label><label class="field">To time<input type="time" id="rp-time_to" value="${esc(params.time_to || '')}"></label>` : ''}
          ${outletPick}
          ${kind === 'items' ? `<label class="check"><input type="checkbox" id="rp-expand" ${params.expand === '1' ? 'checked' : ''}> Count what's inside bundles</label>` : ''}
          <label class="check"><input type="checkbox" id="rp-stats" ${params.stats === '1' ? 'checked' : ''}> Show minimum, maximum and average</label>
        </div>
        <div class="row" style="margin-top:10px">
          ${Object.keys(params).some(k => !['range', 'from', 'to', 'basis'].includes(k) && params[k] !== (DEFAULT_PARAMS[kind] || {})[k]) ? '<button class="btn sm" id="rp-reset">Clear filters</button>' : ''}
          ${repState.saved ? `<span class="small muted grow">⭐ ${esc(savedList.find(x => x.id === repState.saved)?.name || '')}</span><button class="btn sm" id="rp-editsaved">Schedule / rename</button><button class="btn sm danger" id="rp-delsaved">Delete</button>` : '<span class="grow"></span><button class="btn sm" id="rp-save">⭐ Save…</button>'}
        </div></div><div class="spacer"></div>`
        }
        ${
          err
            ? `<div class="empty card">⚠️ ${esc(err)}</div>`
            : model
              ? `
          <div class="toolbar"><h2 class="grow" style="margin:0">${esc(model.title)} <span class="muted small">· ${esc(model.period.label)} · ${esc(model.basis_label || '')}</span></h2>
            <button class="btn" id="rp-print">🖨 Print</button><button class="btn" id="rp-pdf">⬇ Export PDF</button><button class="btn" id="rp-xlsx">⬇ Excel</button><button class="btn" id="rp-csv">⬇ Export CSV</button></div>
          ${reportBodyHtml(model)}`
              : ''
        }
      </section>
    </div>`;

  const go = () => views.reports(main);
  const setParam = (k, v) => {
    repState.params = { ...repState.params, [k]: v };
    if (!v) delete repState.params[k];
    go();
  };
  const setTableParam = (k, title, v) => {
    const all = jsonParam(repState.params[k]);
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) delete all[title];
    else all[title] = v;
    setParam(k, Object.keys(all).length ? JSON.stringify(all) : '');
  };
  main.onclick = async e => {
    const b = e.target.closest('[data-kind],[data-saved],[data-oid],[data-zid]');
    if (b?.dataset.kind) {
      repState = {
        ...repState,
        kind: b.dataset.kind,
        params: { ...(DEFAULT_PARAMS[b.dataset.kind] || { range: 'today' }) },
        saved: null,
        inbox: null,
        openCols: null,
      };
      return go();
    }
    if (b?.dataset.saved) {
      const sv = savedList.find(x => x.id === Number(b.dataset.saved));
      repState = { ...repState, kind: sv.kind, params: { ...sv.params }, saved: sv.id, inbox: null, openCols: null };
      return go();
    }
    if (b?.dataset.oid) return openOrder(Number(b.dataset.oid));
    if (b?.dataset.zid) return showZ(Number(b.dataset.zid));
  };
  main.onchange = e => {
    const x = e.target;
    if (x.dataset.outlet) {
      repState.openOutlets = true;
      return setParam('outlet', [...main.querySelectorAll('[data-outlet]:checked')].map(c => c.dataset.outlet).join(','));
    }
    if (x.dataset.col) {
      const t = model.tables[Number(x.dataset.t)];
      repState.openCols = t.title;
      return setTableParam(
        'hide',
        t.title,
        [...main.querySelectorAll(`[data-col][data-t="${x.dataset.t}"]`)].filter(c => !c.checked).map(c => c.dataset.col),
      );
    }
    if (x.dataset.sub) return setTableParam('sub', model.tables[Number(x.dataset.sub)].title, x.value);
  };
  const filterSide = q => {
    repState.find = q;
    const s = q.trim().toLowerCase();
    main.querySelectorAll('.rep-pick[data-kind]').forEach(el => {
      el.style.display = !s || el.dataset.name.includes(s) ? '' : 'none';
    });
    main.querySelectorAll('.rep-sub[data-group]').forEach(h => {
      let n = h.nextElementSibling,
        any = false;
      while (n && n.matches('.rep-pick')) {
        if (n.style.display !== 'none') any = true;
        n = n.nextElementSibling;
      }
      h.style.display = any ? '' : 'none';
    });
  };
  filterSide(repState.find);
  const on = (id, ev, fn) => $(id)?.addEventListener(ev, fn);
  on('#rp-find', 'input', e => filterSide(e.target.value));
  on('#rp-range', 'change', e => {
    const p2 = { ...repState.params, range: e.target.value };
    if (e.target.value !== 'custom') {
      delete p2.from;
      delete p2.to;
    } else {
      p2.from = model?.period.from || todayStr();
      p2.to = model?.period.to || todayStr();
    }
    repState.params = p2;
    go();
  });
  for (const k of [
    'from',
    'to',
    'basis',
    'type',
    'group',
    'method',
    'category',
    'department',
    'status',
    'otype',
    'pay',
    'period',
    'by',
    'action',
    'time_from',
    'time_to',
    'hsn',
    'phone',
  ])
    on(`#rp-${k}`, 'change', e => setParam(k, e.target.value));
  on('#rp-expand', 'change', e => setParam('expand', e.target.checked ? '1' : ''));
  on('#rp-low', 'change', e => setParam('low', e.target.checked ? '1' : ''));
  on('#rp-stats', 'change', e => setParam('stats', e.target.checked ? '1' : ''));
  on('#rp-reset', 'click', () => {
    repState.params = { ...(DEFAULT_PARAMS[kind] || { range: 'today' }), range: params.range, from: params.from, to: params.to, basis: params.basis };
    for (const k of Object.keys(repState.params)) if (repState.params[k] == null) delete repState.params[k];
    go();
  });
  on('#rp-print', 'click', () => printHtml(reportPrintHtml(model)));
  on('#rp-pdf', 'click', () => {
    toast(PDF_HINT);
    namePdf(model.title);
    printHtml(reportPrintHtml(model));
  });
  on('#rp-csv', 'click', () => reportCsv(model));
  on('#rp-xlsx', 'click', async () => {
    try {
      await reportExcel(model, repState.inbox ? `/api/report-runs/${repState.inbox}/xlsx` : `/api/report.xlsx?${query()}`);
    } catch (er) {
      fail(er);
    }
  });
  on('#rp-save', 'click', () => saveReportModal(null, kind, repState.params, go));
  on('#rp-editsaved', 'click', () =>
    saveReportModal(
      savedList.find(x => x.id === repState.saved),
      kind,
      repState.params,
      go,
    ),
  );
  on('#rp-delsaved', 'click', async () => {
    if (!(await confirmBox('Delete this saved report and its schedule?', 'Delete', true))) return;
    try {
      await api(`/saved-reports/${repState.saved}`, { method: 'DELETE' });
      repState.saved = null;
      go();
    } catch (er) {
      fail(er);
    }
  });
  on('#rp-inbox', 'click', () =>
    reportInbox(id => {
      repState.inbox = id;
      go();
    }),
  );
  document.querySelectorAll('details.multi').forEach(d =>
    d.addEventListener('toggle', () => {
      if (!d.open) {
        if (d.querySelector('[data-outlet]')) repState.openOutlets = false;
        else repState.openCols = null;
      }
    }),
  );
};
export const scheduleText = s =>
  !s ? '' : s.freq === 'daily' ? `daily ${s.time}` : s.freq === 'weekly' ? `${WEEKDAYS[s.weekday]} ${s.time}` : `monthly on ${s.monthday} at ${s.time}`;
export function saveReportModal(existing, kind, params, after) {
  const sc = existing?.schedule || {};
  const m = modal({
    title: existing ? `Saved report · ${existing.name}` : 'Save report',
    body: `<div class="form">
      <label class="field full">Name<input id="sv-name" value="${esc(existing?.name || REPORT_KINDS.find(k => k[0] === kind)[1])}"></label>
      <label class="field">Send<select id="sv-freq"><option value="">Don't schedule</option>${[
        ['daily', 'Every day'],
        ['weekly', 'Every week'],
        ['monthly', 'Every month'],
      ]
        .map(([v, l]) => `<option value="${v}" ${sc.freq === v ? 'selected' : ''}>${l}</option>`)
        .join('')}</select></label>
      <label class="field" id="sv-wd-w">On<select id="sv-wd">${WEEKDAYS.map((w, i) => `<option value="${i}" ${Number(sc.weekday ?? 1) === i ? 'selected' : ''}>${w}</option>`).join('')}</select></label>
      <label class="field" id="sv-md-w">Day of month<input id="sv-md" type="number" min="1" max="31" value="${esc(sc.monthday || 1)}"></label>
      <label class="field">At<input id="sv-time" type="time" value="${esc(sc.time || '07:00')}"></label>
      <label class="field full">Email to (optional)<input id="sv-email" placeholder="accounts@yourbakery.in, owner@…" value="${esc(existing?.email_to || '')}"></label></div>
      <p class="small muted">Scheduled runs land in the 📥 Report inbox. Email needs a mail server in Settings → Reports email.
      The period stays relative — “last month” is always the month before the run.</p>
      ${existing?.next_run ? `<p class="small">Next run: <strong>${esc(fmtDateTime(existing.next_run))}</strong></p>` : ''}`,
    foot: `${existing ? '<button class="btn" id="sv-now">Run & send now</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="sv-go">Save</button>`,
  });
  const sync = () => {
    const f = $('#sv-freq', m.el).value;
    $('#sv-wd-w', m.el).style.display = f === 'weekly' ? '' : 'none';
    $('#sv-md-w', m.el).style.display = f === 'monthly' ? '' : 'none';
  };
  $('#sv-freq', m.el).onchange = sync;
  sync();
  $('#sv-go', m.el).onclick = async () => {
    const freq = $('#sv-freq', m.el).value;
    const body = {
      name: $('#sv-name', m.el).value,
      kind,
      params,
      email_to: $('#sv-email', m.el).value,
      schedule: freq ? { freq, time: $('#sv-time', m.el).value, weekday: $('#sv-wd', m.el).value, monthday: $('#sv-md', m.el).value } : null,
    };
    try {
      const sv = await api(existing ? `/saved-reports/${existing.id}` : '/saved-reports', { method: existing ? 'PUT' : 'POST', body });
      repState.saved = sv.id;
      m.close();
      toast(sv.next_run ? `Saved · next run ${fmtDateTime(sv.next_run)}` : 'Saved');
      after();
    } catch (e) {
      fail(e);
    }
  };
  $('#sv-now', m.el)?.addEventListener('click', async () => {
    try {
      const r = await api(`/saved-reports/${existing.id}/send-now`, { method: 'POST' });
      toast(
        r.email_error ? `In the inbox · email failed: ${r.email_error}` : r.emailed_to ? `Sent to ${r.emailed_to}` : 'Added to the report inbox',
        !!r.email_error,
      );
    } catch (e) {
      fail(e);
    }
  });
}
export async function reportInbox(open) {
  const runs = await api('/report-runs');
  const m = modal({
    title: 'Report inbox',
    wide: true,
    body: runs.length
      ? `<table><thead><tr><th>Report</th><th>Ran</th><th>Email</th></tr></thead><tbody>${runs
          .map(
            r => `<tr class="click" data-run="${r.id}">
      <td><strong>${esc(r.name)}</strong></td><td>${esc(fmtDateTime(r.ran_at))}</td>
      <td class="small">${r.email_error ? `<span class="bad-text">${esc(r.email_error)}</span>` : esc(r.emailed_to || '—')}</td></tr>`,
          )
          .join('')}</tbody></table>`
      : '<div class="empty">Nothing yet. Schedule a saved report and its runs collect here.</div>',
  });
  m.el.addEventListener('click', e => {
    const r = e.target.closest('[data-run]');
    if (r) {
      m.close();
      open(Number(r.dataset.run));
    }
  });
}

// Other screen files change these through here (a module's own variables cannot be set from outside).
export const setRepState = v => {
  repState = v;
};
