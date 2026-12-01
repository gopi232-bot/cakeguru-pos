// R76: every table on screen gets the same tools without its screen doing anything: ten rows to a page,
// Print, PDF and CSV above it, and a filter on each column heading. Rows are only hidden, never removed, so
// a screen's own buttons and handlers keep working. A table opts out with data-plain; printed documents and
// tables people type into are left alone (see plainTable).
export const PAGE_SIZE = 10;
const MAX_LISTED = 200;   // values listed in a filter; typing in its search box narrows them

// ---------- Plain helpers (no page needed; tested in tests/tables.test.js) ----------
export const pageCount = (n, size = PAGE_SIZE) => Math.max(1, Math.ceil(n / size));
export const clampPage = (page, n, size = PAGE_SIZE) => Math.min(Math.max(1, page), pageCount(n, size));
export const rangeLabel = (page, n, size = PAGE_SIZE) => (n ? `Showing ${(page - 1) * size + 1}–${Math.min(page * size, n)} of ${n}` : 'Showing 0 of 0');
// 1 2 3 4 5 when they fit, otherwise 1 … 7 8 9 … 20. Null marks a gap.
export function pageButtons(page, pages) {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const keep = [...new Set([1, page - 1, page, page + 1, pages])].filter(p => p >= 1 && p <= pages).sort((a, b) => a - b);
  return keep.flatMap((p, i) => (i && p - keep[i - 1] > 1 ? [null, p] : [p]));
}
// ₹1,200.50 and −₹50 become plain numbers so a spreadsheet can add them up.
export function csvValue(text) {
  const s = String(text ?? '').trim();
  const money = s.replace(/^([−-]?)\s*₹\s*/, '$1').replace(/−/g, '-');
  if (/^-?\d{1,3}(,\d{2,3})*(\.\d+)?$|^-?\d+(\.\d+)?$/.test(money) && /^[−-]?\s*(₹|\d)/.test(s)) return money.replace(/,/g, '');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;   // a spreadsheet would run these as formulas
}
export const csvCell = text => `"${csvValue(text).replace(/"/g, '""')}"`;
export const csvText = lines => `﻿${lines.map(cells => cells.map(csvCell).join(',')).join('\r\n')}`;
export const fileSlug = (title, day) => `${String(title || 'table').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '') || 'table'}_${day}`;

const naturalOrder = new Intl.Collator('en', {numeric:true,sensitivity:'base'}).compare;
function sortValue(value) {
  const text=String(value??'').trim();
  if(!text||/^(—|–|-|not set|not ready|not entered|n\/a|unconfirmed|pending terms)$/i.test(text))return {type:3,value:''};
  const number=text.replace(/−/g,'-').replace(/₹|,/g,'').replace(/%$/,'').trim();
  if(/^-?\d+(\.\d+)?$/.test(number))return {type:0,value:Number(number)};
  let date;
  if(/^\d{4}-\d{2}-\d{2}(?:[ T].*)?$/.test(text))date=Date.parse(text);
  else if(/^\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}$/.test(text))date=Date.parse(text);
  else {const m=text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);if(m)date=Date.UTC(Number(m[3]),Number(m[2])-1,Number(m[1]));}
  if(Number.isFinite(date))return {type:1,value:date};
  return {type:2,value:text};
}
// Stable sorting across all rows, before paging. Blanks stay last in either direction.
export function sortTableRows(rows,index,direction='asc') {
  const sign=direction==='desc'?-1:1;
  return rows.map((row,order)=>({row,order,key:sortValue(row.values[index])})).sort((a,b)=>{
    if(a.key.type!==b.key.type)return a.key.type-b.key.type;
    const difference=a.key.type===2?naturalOrder(a.key.value,b.key.value):a.key.value-b.key.value;
    return (difference||0)*sign||a.order-b.order;
  }).map(item=>item.row);
}

// Move the existing editable rows so values, focusable controls and field names stay together.
export function sortEntryTableRows(table, index, direction) {
  const head = headerRow(table);
  if (!head) return;
  for (const body of table.tBodies) {
    const rows = [...body.rows].filter(row => row !== head && row.cells.length === head.cells.length
      && [...row.cells].every(cell => cell.colSpan === 1));
    const entries = rows.map(row => ({ row, values:[...row.cells].map(cell => {
      const control = cell.querySelector('input, select, textarea');
      return control ? control.value : tidy(cell.querySelector('strong')?.textContent || mainText(cell));
    }) }));
    for (const entry of sortTableRows(entries, index, direction)) body.appendChild(entry.row);
  }
}

export function pageEntryTableRows(table, requestedPage) {
  const head = headerRow(table);
  const rows = [...table.tBodies].flatMap(body => [...body.rows]).filter(row => row !== head
    && row.cells.length === head?.cells.length && [...row.cells].every(cell => cell.colSpan === 1));
  const page = clampPage(requestedPage, rows.length);
  const start = (page - 1) * PAGE_SIZE;
  rows.forEach((row,index) => row.classList.toggle('tt-hide', index < start || index >= start + PAGE_SIZE));
  return { page, total:rows.length };
}

// ---------- Which tables ----------
const DOCUMENT = '#print-area, .doc, .bill, .kot';
const DOC_CLASS = /(^|\s)(doc-items|doc-totals|bill-items|bill-totals|deco-spec|signoff|count-table|layer-grid)(\s|$)/;
const ENTRY = 'input:not([type=checkbox]):not([type=radio]), select, textarea';
export const plainClass = cls => DOC_CLASS.test(cls || '');
function plainTable(t) {
  return t.hasAttribute('data-plain') || t.closest(DOCUMENT) || plainClass(t.className)
    || [...t.tBodies].some(b => b.querySelector(ENTRY));   // someone must fill every row; a hidden row would get missed
}
const headerRow = t => (t.tHead?.rows.length ? t.tHead.rows[t.tHead.rows.length - 1]
  : [...(t.tBodies[0]?.rows[0]?.cells || [])].every(c => c.tagName === 'TH') && t.tBodies[0]?.rows[0]?.cells.length ? t.tBodies[0].rows[0] : null);

const tidy = s => String(s || '').replace(/\s+/g, ' ').trim();
const CONTROLS = 'button, .btn, input, select, textarea, script, svg, img, .tt-f';
function cellText(cell) {
  if (!cell) return '';
  if (!cell.querySelector(CONTROLS)) return tidy(cell.textContent);
  const copy = cell.cloneNode(true);
  copy.querySelectorAll(CONTROLS).forEach(n => n.remove());
  return tidy(copy.textContent);
}
// A filter lists the main value: "Red Velvet", not "Red Velvet Cakes & Decorating 16 expire today".
function mainText(cell) {
  if (!cell?.querySelector('div, .small, .muted, .badge')) return cellText(cell);
  const copy = cell.cloneNode(true);
  copy.querySelectorAll(`${CONTROLS}, div, .small, .muted, .badge`).forEach(n => n.remove());
  return tidy(copy.textContent) || cellText(cell);
}
// A printout or file keeps the small print, set apart from the main value.
function fullText(cell) {
  if (!cell?.querySelector('div, .small')) return cellText(cell);
  const copy = cell.cloneNode(true);
  copy.querySelectorAll(CONTROLS).forEach(n => n.remove());
  copy.querySelectorAll('div, .small').forEach(n => n.before(' · '));
  return tidy(copy.textContent).replace(/^(· )+/, '');
}
const escapeHtml = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;

function titleOf(t) {
  const box = t.closest('.rep-table, .card, .modal') || t.parentElement;
  const near = box?.querySelector('h3, h2, .modal-title');
  const top = document.querySelector('main h1, #main h1');
  return tidy((near && !t.contains(near) ? near : top)?.textContent) || document.title;
}

// ---------- The tool ----------
const today = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
// The browser's print window makes the PDF; this names the file after what is being saved.
export function namePdf(title) {
  const was = document.title;
  document.title = fileSlug(title, today());
  addEventListener('afterprint', () => { document.title = was; }, { once: true });
}
export const PDF_HINT = 'In the window that opens, choose "Save as PDF"';

export function initTables({ print, head = () => '' } = {}) {
  const live = new Set();       // tables being looked after
  const editableTables = new WeakSet();
  const states = new Map();     // page and filters survive a screen redrawing itself; a new screen starts fresh
  let pop = null;
  addEventListener('hashchange', () => { states.clear(); closePop(); });

  function closePop() { pop?.remove(); pop = null; }

  function entrySorting(table) {
    if (editableTables.has(table) || table.closest(DOCUMENT)) return;
    const header = headerRow(table);
    if (!header) return;
    editableTables.add(table);
    let sort = null;
    let page = 1;
    const pager = table.hasAttribute('data-entry-page') ? document.createElement('div') : null;
    if (pager) {
      pager.className = 'tt-bar tt-bottom';
      table.after(pager);
    }
    const paintPage = () => {
      if (!pager) return;
      const result = pageEntryTableRows(table,page);
      page = result.page;
      pager.hidden = result.total <= PAGE_SIZE;
      pager.innerHTML = `<span class="tt-count">${rangeLabel(page,result.total)}</span><span class="tt-pages">${pageButtons(page,pageCount(result.total)).map(number => number === null ? '<span class="tt-gap">…</span>'
        : `<button type="button" data-entry-p="${number}" class="${number===page?'on':''}" aria-label="Page ${number}" ${number===page?'aria-current="page"':''}>${number}</button>`).join('')}</span>`;
      guard();
    };
    if (pager) pager.onclick = event => {
      const button = event.target.closest('[data-entry-p]');
      if (!button) return;
      event.stopPropagation();
      page = Number(button.dataset.entryP);
      paintPage();
      pager.querySelector(`[data-entry-p="${page}"]`)?.focus({preventScroll:true});
      header.scrollIntoView({block:'start'});
    };
    const buttons = [];
    for (const [index, cell] of [...header.cells].entries()) {
      const label = cellText(cell);
      if (!label) continue;
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'tt-sort'; button.textContent = '↕';
      button.setAttribute('aria-label', `Sort ${label} ascending`);
      button.title = `Sort ${label} ascending`;
      cell.append(button);
      buttons.push({ cell, button, label, index });
      const toggle = () => {
        const direction = sort?.index === index && sort.direction === 'asc' ? 'desc' : 'asc';
        sort = { index, direction };
        sortEntryTableRows(table,index,direction);
        page = 1;
        paintPage();
        for (const item of buttons) {
          const active = item.index === index;
          const next = active && direction === 'asc' ? 'descending' : 'ascending';
          item.cell.setAttribute('aria-sort', active ? direction === 'asc' ? 'ascending' : 'descending' : 'none');
          item.button.textContent = active ? direction === 'asc' ? '↑' : '↓' : '↕';
          item.button.title = `Sort ${item.label} ${next}`;
          item.button.setAttribute('aria-label', item.button.title);
        }
        guard();
      };
      button.onclick = event => { event.stopPropagation(); toggle(); };
      cell.onclick = event => { if (!event.target.closest('button,input,select,a')) toggle(); };
      cell.style.cursor = 'pointer';
    }
    paintPage();
  }

  function read(e) {
    const { table } = e;
    e.head = headerRow(table);
    const cells = e.head ? [...e.head.cells] : [];
    const simple = cells.every(c => c.colSpan === 1 && c.rowSpan === 1);
    e.cols = cells.map((c, i) => ({ i, name: cellText(c), num: c.classList.contains('num') }));
    e.rows = []; e.pinned = []; e.extras = [];
    let group = null, last = null;
    for (const tr of [...table.tBodies].flatMap(b => [...b.rows])) {
      if (tr === e.head) continue;
      if (tr.matches('.totals-row, .stats-row, .grand')) { e.pinned.push(tr); continue; }
      if (tr.matches('.cat-row')) { group = tr; e.extras.push({ tr, group: true }); continue; }
      if (tr.matches('.sub-row') || (e.head && simple && tr.cells.length !== cells.length) || [...tr.cells].some(c => c.colSpan > 1)) {
        e.extras.push({ tr, after: last }); continue;
      }
      last = { tr, group, values: [...tr.cells].map(mainText), texts: [...tr.cells].map(fullText) };
      e.rows.push(last);
    }
    // A column of nothing but buttons is left out of filters, printouts and files.
    for (const c of e.cols) c.useful = !!c.name || e.rows.some(r => r.values[c.i]);
    e.filterable = !!e.head && simple;
    if (e.filterable) for (const c of e.cols) c.filter = !!c.name && e.rows.some(r => r.values[c.i]);
  }

  const passing = (e, except = null) => {
    const f = Object.entries(e.state.filters).filter(([k]) => k !== except);
    if (!f.length) return e.rows;
    const at = Object.fromEntries(e.cols.map(c => [c.name, c.i]));
    return e.rows.filter(r => f.every(([k, set]) => !(k in at) || set.has(r.values[at[k]] ?? '')));
  };
  const filtered = e => Object.keys(e.state.filters).some(k => e.cols.some(c => c.name === k));

  function paint(e) {
    e.sortedRows=null;
    if(e.state.sort&&e.filterable){
      const column=e.cols.find(c=>c.name===e.state.sort.column);
      if(column){
        const bodies=new Map(),ordered=[];
        for(const row of e.rows){const body=row.tr.parentElement;if(!bodies.has(body))bodies.set(body,new Map());const groups=bodies.get(body);if(!groups.has(row.group))groups.set(row.group,[]);groups.get(row.group).push(row);}
        for(const [body,groups]of bodies)for(const group of groups.values()){
          const sorted=sortTableRows(group,column.i,e.state.sort.direction),anchor=document.createComment('table-sort');
          body.insertBefore(anchor,group[0].tr);
          for(const row of sorted){body.insertBefore(row.tr,anchor);for(const extra of e.extras.filter(x=>x.after===row&&!x.group))body.insertBefore(extra.tr,anchor);}
          anchor.remove();ordered.push(...sorted);
        }
        e.sortedRows=ordered;
      }
    }else e.sortedRows=null;
    const keep=new Set(passing(e)),rows=(e.sortedRows||e.rows).filter(r=>keep.has(r)), on = filtered(e);
    e.state.page = clampPage(e.state.page, rows.length);
    const start = (e.state.page - 1) * PAGE_SIZE, shown = new Set(rows.slice(start, start + PAGE_SIZE));
    for (const r of e.rows) r.tr.classList.toggle('tt-hide', !shown.has(r));
    const groups = new Set([...shown].map(r => r.group));
    for (const x of e.extras) {
      const see = x.group ? groups.has(x.tr) : e.rows.length === 0 || ((!on || x.tr.matches('.budget-detail-row')) && (x.after ? shown.has(x.after) : e.state.page === 1));
      x.tr.classList.toggle('tt-hide', !see);
    }
    const foot = [...(e.table.tFoot?.rows || []), ...e.pinned];
    for (const tr of foot) tr.classList.toggle('tt-hide', on);   // totals are for all rows, so they would mislead

    if (e.head && e.filterable) for (const c of e.cols) {
      const th = e.head.cells[c.i];
      let sort=th.querySelector(':scope > .tt-sort');
      if(c.filter){
        const active=e.state.sort?.column===c.name,direction=active&&e.state.sort.direction==='asc'?'desc':'asc';
        if(!sort){sort=document.createElement('button');sort.type='button';sort.className='tt-sort';th.append(sort);}
        sort.textContent=active?(e.state.sort.direction==='asc'?'↑':'↓'):'↕';
        sort.title=`Sort ${c.name} ${direction==='asc'?'ascending':'descending'}`;sort.setAttribute('aria-label',sort.title);
        th.setAttribute('aria-sort',active?(e.state.sort.direction==='asc'?'ascending':'descending'):'none');
        const toggle=()=>{e.state.sort={column:c.name,direction};e.state.page=1;closePop();for(const table of live)if(table.state===e.state)paint(table);};
        sort.onclick=ev=>{ev.stopPropagation();toggle();};
        th.onclick=ev=>{if(!ev.target.closest('button,input,select,a'))toggle();};
        th.style.cursor='pointer';
      }else {sort?.remove();th.removeAttribute('aria-sort');th.onclick=null;th.style.cursor='';}
      let b = th.querySelector(':scope > .tt-f');
      if (!c.filter) { b?.remove(); continue; }
      if (!b) {
        b = document.createElement('button');
        b.type = 'button'; b.className = 'tt-f'; b.textContent = '▾';
        b.setAttribute('aria-label', `Filter ${c.name}`);
        b.title = `Filter ${c.name}`;
        th.append(b);
      }
      b.onclick = ev => { ev.stopPropagation(); openPop(e, c, b); };
      b.classList.toggle('on', !!e.state.filters[c.name]);
    }
    paintBars(e, rows, on);
  }

  function paintBars(e, rows, on) {
    const big = e.rows.length > PAGE_SIZE;
    const usable = e.head || big;
    e.top.hidden = !usable || !e.rows.length;
    const pages = pageCount(rows.length);
    e.bottom.hidden = !(big || on);
    e.bottom.innerHTML = `<span class="tt-count">${rangeLabel(e.state.page, rows.length)}${on ? ` (filtered from ${e.rows.length})` : ''}</span>
      ${on ? '<button type="button" class="tt-link tt-clear">Clear filters</button>' : ''}
      ${on && (e.pinned.length || e.table.tFoot) ? '<span class="tt-note">Totals return when the filter is cleared</span>' : ''}
      <span class="tt-pages">${pages > 1 ? pageButtons(e.state.page, pages).map(p => (p === null ? '<span class="tt-gap">…</span>'
        : `<button type="button" data-p="${p}" class="${p === e.state.page ? 'on' : ''}"${p === e.state.page ? ' aria-current="page"' : ''} aria-label="Page ${p}">${p}</button>`)).join('') : ''}</span>`;
    guard();
  }

  // Tick boxes on rows: "select all" means the rows the filter allows, on every page, and never one it hides.
  function dropFiltered(e) {
    const keep = new Set(passing(e));
    for (const r of e.rows) if (!keep.has(r)) r.tr.querySelectorAll('input[type=checkbox]:checked').forEach(i => { i.checked = false; i.dispatchEvent(new Event('change', { bubbles: true })); });
  }
  function refilter(state) {
    state.page = 1;
    for (const e of live) if (e.state === state) { dropFiltered(e); paint(e); }
  }

  function openPop(e, col, anchor) {
    const same = pop?.dataset.col === col.name;
    closePop();
    if (same) return;
    const counts = new Map();
    for (const r of passing(e, col.name)) { const v = r.values[col.i] ?? ''; counts.set(v, (counts.get(v) || 0) + 1); }
    const values = [...counts.keys()].sort(compare);
    const current = e.state.filters[col.name];
    const ticks = new Set(values.filter(v => !current || current.has(v)));
    pop = document.createElement('div');
    pop.className = 'tt-pop'; pop.dataset.col = col.name;
    pop.innerHTML = `<div class="tt-pop-h">${escapeHtml(col.name)}</div>
      <input type="search" class="tt-q" placeholder="Search" aria-label="Search ${escapeHtml(col.name)}">
      <label class="tt-all"><input type="checkbox"> Select all</label>
      <div class="tt-list"></div>
      <div class="tt-pop-f"><button type="button" class="tt-link tt-none">Clear</button><button type="button" class="tt-apply">Apply</button></div>`;
    const list = pop.querySelector('.tt-list'), q = pop.querySelector('.tt-q'), all = pop.querySelector('.tt-all input');
    const matching = () => values.filter(v => v.toLowerCase().includes(q.value.trim().toLowerCase()));
    const syncAll = () => { const m = matching(); all.checked = m.length > 0 && m.every(v => ticks.has(v)); };
    const draw = () => {
      const m = matching();
      list.innerHTML = m.slice(0, MAX_LISTED).map((v, i) => `<label><input type="checkbox" data-i="${i}" ${ticks.has(v) ? 'checked' : ''}> <span>${escapeHtml(v || '(blank)')}</span> <em>${counts.get(v)}</em></label>`).join('')
        + (m.length > MAX_LISTED ? `<div class="tt-note">Showing the first ${MAX_LISTED}. Type to narrow.</div>` : '') + (m.length ? '' : '<div class="tt-note">No match</div>');
      list.querySelectorAll('input').forEach(i => { i.onchange = () => { const v = m[Number(i.dataset.i)]; if (i.checked) ticks.add(v); else ticks.delete(v); syncAll(); }; });
      syncAll();
    };
    q.oninput = draw;
    all.onchange = () => { for (const v of matching()) { if (all.checked) ticks.add(v); else ticks.delete(v); } draw(); };
    const finish = set => {
      const { state } = e;
      if (set) state.filters[col.name] = set; else delete state.filters[col.name];
      closePop();
      refilter(state);
    };
    pop.querySelector('.tt-none').onclick = () => finish(null);
    pop.querySelector('.tt-apply').onclick = () => {
      // Typing a search and pressing Apply keeps what the search found, as a spreadsheet does.
      const chosen = q.value.trim() ? matching().filter(v => ticks.has(v)) : values.filter(v => ticks.has(v));
      finish(chosen.length === values.length ? null : new Set(chosen));
    };
    q.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); pop.querySelector('.tt-apply').click(); } };
    pop.addEventListener('click', ev => ev.stopPropagation());
    document.body.append(pop);
    draw();
    const a = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    pop.style.left = `${Math.max(8, Math.min(a.left, innerWidth - w - 8))}px`;
    pop.style.top = `${a.bottom + h + 8 > innerHeight ? Math.max(8, a.top - h - 4) : a.bottom + 4}px`;
    q.focus();
  }

  // ---------- Print and file: every row the filters allow, not only this page ----------
  function lines(e) {
    const on = filtered(e), keep = new Set(passing(e));
    const cols = e.cols.filter(c => c.useful);
    const out = [];
    const trs = [...e.table.tBodies].flatMap(b => [...b.rows]).filter(tr => tr !== e.head);
    const byTr = new Map(e.rows.map(r => [r.tr, r]));
    const groupsSeen = new Set([...keep].map(r => r.group));
    for (const tr of [...trs, ...(e.table.tFoot?.rows || [])]) {
      const r = byTr.get(tr);
      if (r) { if (keep.has(r)) out.push({ cells: e.head ? cols.map(c => r.texts[c.i] ?? '') : r.texts }); continue; }
      if (tr.matches('.cat-row')) { if (groupsSeen.has(tr)) out.push({ heading: cellText(tr.cells[0]), cells: [cellText(tr.cells[0])] }); continue; }
      if (on || !e.rows.length) continue;
      const vals = [...tr.cells].map(cellText);
      out.push({ cells: e.head && tr.cells.length === e.cols.length ? cols.map(c => vals[c.i] ?? '') : vals, bold: true });
    }
    return { cols, out };
  }

  function saveCsv(e) {
    const { cols, out } = lines(e);
    const rows = [...(e.head ? [cols.map(c => c.name)] : []), ...out.map(l => l.cells)];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csvText(rows)], { type: 'text/csv' }));
    a.download = `${fileSlug(titleOf(e.table), today())}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function printIt(e) {
    const { cols, out } = lines(e);
    const width = e.head ? cols.length : Math.max(1, ...out.map(l => l.cells.length));
    const num = i => (e.head && cols[i]?.num ? ' class="num"' : '');
    const html = `<div class="doc page ${width > 9 ? 'landscape' : ''}">${head()}
      <div class="doc-head"><div><div class="doc-title">${escapeHtml(titleOf(e.table)).toUpperCase()}</div><div class="small">Printed ${escapeHtml(new Date().toLocaleString('en-IN'))}${filtered(e) ? ' · filtered' : ''}</div></div></div>
      <table class="doc-items">${e.head ? `<thead><tr>${cols.map((c, i) => `<th${num(i)}>${escapeHtml(c.name)}</th>`).join('')}</tr></thead>` : ''}<tbody>
      ${out.map(l => (l.heading !== undefined ? `<tr><td colspan="${width}"><strong>${escapeHtml(l.heading)}</strong></td></tr>`
        : `<tr>${l.cells.map((v, i) => `<td${num(i)}>${l.bold ? `<strong>${escapeHtml(v)}</strong>` : escapeHtml(v)}</td>`).join('')}</tr>`)).join('')}
      </tbody></table></div>`;
    if (print) return print(html);
    let area = document.getElementById('print-area');
    if (!area) { area = document.createElement('div'); area.id = 'print-area'; document.body.append(area); }
    area.innerHTML = html;
    window.print();
  }

  // ---------- Looking after the page ----------
  function adopt(table) {
    const hdr = headerRow(table);
    const key = `${location.hash}|${titleOf(table)}|${hdr ? [...hdr.cells].map(cellText).join('~') : 'no-head'}`;
    if (!states.has(key)) states.set(key, { page: 1, filters: {} });
    const e = { table, state: states.get(key) };
    e.top = document.createElement('div');
    e.top.className = 'tt-bar tt-top';
    e.top.innerHTML = '<button type="button" class="tt-btn tt-print">🖨 Print</button><button type="button" class="tt-btn tt-pdf">⬇ Export PDF</button><button type="button" class="tt-btn tt-csv">⬇ Export CSV</button>';
    e.bottom = document.createElement('div');
    e.bottom.className = 'tt-bar tt-bottom';
    e.top.querySelector('.tt-print').onclick = ev => { ev.stopPropagation(); printIt(e); };
    e.top.querySelector('.tt-pdf').onclick = ev => {
      ev.stopPropagation();
      if (!e.top.querySelector('.tt-note')) {
        const note = document.createElement('span');
        note.className = 'tt-note';
        note.textContent = PDF_HINT;
        e.top.prepend(note);
        setTimeout(() => note.remove(), 15000);
      }
      namePdf(titleOf(e.table));
      printIt(e);
    };
    e.top.querySelector('.tt-csv').onclick = ev => { ev.stopPropagation(); saveCsv(e); };
    e.bottom.onclick = ev => {
      ev.stopPropagation();
      if (ev.target.closest('.tt-clear')) { e.state.filters = {}; return refilter(e.state); }
      const p = ev.target.closest('[data-p]');
      if (p) { e.state.page = Number(p.dataset.p); for (const x of live) if (x.state === e.state) paint(x); }
    };
    table.before(e.top);
    table.after(e.bottom);
    table.dataset.tt = '1';
    live.add(e);
    read(e);
    dropFiltered(e);
    paint(e);
    return e;
  }

  function scan(records) {
    for (const table of document.querySelectorAll('table[data-entry-sort]')) entrySorting(table);
    for (const e of [...live]) {
      if (e.table.isConnected) continue;
      e.top.remove(); e.bottom.remove(); live.delete(e);
    }
    const touched = new Set();
    for (const m of records || []) for (const e of live) if (e.table.contains(m.target)) touched.add(e);
    for (const e of touched) {
      if (plainTable(e.table)) { e.table.querySelectorAll('.tt-hide').forEach(n => n.classList.remove('tt-hide')); e.table.querySelectorAll('.tt-f').forEach(n => n.remove()); e.top.remove(); e.bottom.remove(); delete e.table.dataset.tt; live.delete(e); continue; }
      read(e); dropFiltered(e); paint(e);
    }
    for (const t of document.querySelectorAll('table:not([data-tt])')) if (!plainTable(t)) adopt(t);
    guard();
  }
  const watcher = new MutationObserver(scan);
  // What we change ourselves must not wake the watcher again.
  const guard = () => watcher.takeRecords();

  // "Select all" comes from the screen's own code, which runs first and ticks everything.
  document.addEventListener('change', ev => {
    if (!ev.target.matches?.('thead input[type=checkbox], tr:first-child > th input[type=checkbox]')) return;
    for (const e of live) if (e.table.contains(ev.target)) dropFiltered(e);
  });
  document.addEventListener('click', () => closePop());
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && pop) { ev.stopPropagation(); closePop(); } }, true);
  addEventListener('resize', closePop);

  watcher.observe(document.body, { childList: true, subtree: true });
  scan();
}
