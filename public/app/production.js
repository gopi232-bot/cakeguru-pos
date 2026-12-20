// Screen: Bake list.
import { api } from './api.js';
import { $, addDays, esc, fail, fmtDate, toast, todayStr, views } from './basics.js';
import { printHtml } from './printouts.js';
import { can } from './sign-in.js';
import { bakeDialog } from './stock.js';

export let prodDate = addDays(todayStr(), 1);
export let prodDept = 'all'; // 'all' | department id | 'none'
views.production = async main => {
  const [d, lr] = await Promise.all([api(`/production?date=${prodDate}`), api(`/layer-report?date=${prodDate}`).catch(() => null)]);
  const sponges = lr && (lr.sponges?.length || lr.layers.length) ? spongesHtml(lr) : ''; // R86: what production bakes for the icing team
  // R85: what the shops indented, by department. Custom cakes and decoration are the icing team's, on the Cake kitchen screen.
  const sliceFor = key => d.items.filter(i => key === 'all' || (key === 'none' ? !i.departments.length : i.departments.includes(key)));
  const allTabs = [{ key: 'all', name: 'All' }, ...d.departments.map(x => ({ key: x.id, name: x.name }))];
  if (d.items.some(i => !i.departments.length)) allTabs.push({ key: 'none', name: 'No department' });
  const counts = new Map(allTabs.map(t => [t.key, sliceFor(t.key).reduce((a, i) => a + i.total, 0)]));
  const tabs = allTabs.filter(t => t.key === 'all' || counts.get(t.key) > 0);
  if (!tabs.some(t => t.key === prodDept)) prodDept = 'all';
  const items = sliceFor(prodDept);
  const shops = d.shops || []; // a kitchen's shops that sent an indent for this day
  const extras = [
    ['retail', 'Orders'],
    ['wholesale', 'Wholesale'],
    ['standing', 'Standing'],
  ].filter(([k]) => d.items.some(i => i[k]));

  const itemsTable = (list, printable) => {
    const byCat = {};
    list.forEach(i => (byCat[i.category] ||= []).push(i));
    const cols = 2 + shops.length + extras.length + (printable ? 1 : 0);
    return `<table class="${printable ? 'doc-items' : ''}"><thead><tr><th>Item</th>${shops.map(o => `<th class="num">${esc(o.name)}</th>`).join('')}${extras.map(([, l]) => `<th class="num">${l}</th>`).join('')}<th class="num">To bake</th>${printable ? '<th style="width:60px">Done</th>' : ''}</tr></thead><tbody>
      ${Object.entries(byCat)
        .map(
          ([cat, rows]) =>
            `<tr class="cat-row"><td colspan="${cols}">${esc(cat)}</td></tr>` +
            rows
              .map(
                i => `<tr><td>${esc(i.name)}</td>
        ${shops.map(o => `<td class="num">${i.by_shop?.[o.id] || ''}</td>`).join('')}${extras.map(([k]) => `<td class="num">${i[k] || ''}</td>`).join('')}<td class="num"><strong>${i.total}</strong></td>
        ${printable ? '<td><span class="box"></span></td>' : ''}</tr>`,
              )
              .join(''),
        )
        .join('')}</tbody></table>`;
  };
  const sheet = (
    title,
    list,
    extra = '',
  ) => `<div class="doc page"><div class="doc-head"><div class="doc-title">${esc(title)}</div><div class="doc-meta"><strong>${esc(fmtDate(prodDate))}</strong></div></div>
    ${list.length ? itemsTable(list, true) : ''}${extra}</div>`;
  const spongeSheet = sponges
    ? `<div class="doc-title" style="margin-top:16px;font-size:15px">SPONGES FOR THE ICING TEAM (${lr.cakes} cake${lr.cakes === 1 ? '' : 's'})</div>${sponges}`
    : '';

  main.innerHTML = `
    <div class="toolbar"><h1>Production · ${esc(fmtDate(prodDate))}</h1>
      <button class="btn" data-day="-1">‹</button><input type="date" id="pr-date" value="${prodDate}"><button class="btn" data-day="1">›</button>
      <button class="btn" id="pr-print">🖨 Print ${prodDept === 'all' ? 'bake list' : 'this list'}</button>
      <button class="btn" id="pr-bydept">🗂 Print by department</button>
      ${can('production') ? '<button class="btn" id="pr-bake">➕ Add baked stock</button>' : ''}</div>
    ${
      d.standing_pending
        ? `<div class="card notice">🚚 ${d.standing_pending} standing wholesale lines for this day aren't orders yet — they're included below as “standing”.
      <button class="btn sm" id="pr-gen">Generate wholesale orders</button></div><div class="spacer"></div>`
        : ''
    }
    <div class="tabs" id="pr-tabs">${tabs.map(t => `<button class="tab ${t.key === prodDept ? 'active' : ''}" data-dept="${t.key}">${esc(t.name)} <span class="muted small">${counts.get(t.key) || 0}</span></button>`).join('')}</div>
    <div class="spacer"></div>
    ${d.no_indent?.length ? `<div class="card notice">🚛 No indent yet from ${esc(d.no_indent.join(', '))} for this day.</div><div class="spacer"></div>` : ''}
    <div class="card"><h2>What to bake</h2>${items.length ? itemsTable(items) : `<div class="empty">${d.supplies_shops ? 'Nothing indented for this list yet.' : 'Nothing pre-ordered for this list.'}</div>`}
      ${extras.length ? '<p class="small muted">Bundles are counted as the items inside them.</p>' : ''}</div>
    ${
      sponges
        ? `<div class="spacer"></div><div class="card"><h2>Sponges for the icing team · ${lr.cakes} cake${lr.cakes === 1 ? '' : 's'}</h2>${sponges}
      <p class="small muted">From the custom cake orders due this day. The icing team decorates them.</p></div>`
        : ''
    }`;

  const go = () => views.production(main);
  main.onclick = async e => {
    const b = e.target.closest('[data-day]');
    if (b) {
      prodDate = addDays(prodDate, Number(b.dataset.day));
      return go();
    }
    const t = e.target.closest('[data-dept]');
    if (t) {
      prodDept = ['all', 'none'].includes(t.dataset.dept) ? t.dataset.dept : Number(t.dataset.dept);
      return go();
    }
  };
  $('#pr-date').onchange = e => {
    prodDate = e.target.value || todayStr();
    go();
  };
  $('#pr-gen')?.addEventListener('click', async () => {
    try {
      const r = await api('/wholesale/generate', { method: 'POST', body: { date: prodDate } });
      toast(`${r.created} wholesale orders created`);
      go();
    } catch (er) {
      fail(er);
    }
  });
  $('#pr-print').onclick = () => {
    const name = tabs.find(x => x.key === prodDept)?.name;
    const extra = prodDept === 'all' ? spongeSheet : '';
    if (!items.length && !extra) return toast('Nothing to bake on this list', true);
    printHtml(sheet(prodDept === 'all' ? 'BAKE LIST' : name.toUpperCase(), items, extra));
  };
  // One page per department that has work today.
  $('#pr-bake')?.addEventListener('click', () => bakeDialog(() => views.production(main)));
  $('#pr-bydept').onclick = () => {
    const pages = tabs.filter(x => x.key !== 'all').map(x => sheet(x.name.toUpperCase(), sliceFor(x.key)));
    if (spongeSheet) pages.push(sheet('SPONGES', [], spongeSheet));
    if (!pages.length) return toast('Nothing to make on this day', true);
    printHtml(pages.join(''));
  };
};
// R86: sponges by flavour and size, with the weight to bake. Layered cakes add their sponge layers. No customer details.
export function spongesHtml(lr) {
  const sizes = [...new Set((lr.sponges || []).map(r => r.size))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const names = [...new Set((lr.sponges || []).map(r => r.flavour))];
  const rows = n => lr.sponges.filter(r => r.flavour === n);
  const table = names.length
    ? `<table class="layer-grid doc-items"><thead><tr><th>Sponge</th>${sizes.map(sz => `<th class="num">${esc(sz)}</th>`).join('')}<th class="num">Sponges</th><th class="num">Total kg</th></tr></thead><tbody>
    ${names
      .map(
        n => `<tr><td><strong>${esc(n)}</strong></td>${sizes.map(sz => `<td class="num">${rows(n).find(r => r.size === sz)?.count || ''}</td>`).join('')}
      <td class="num"><strong>${rows(n).reduce((s, r) => s + r.count, 0)}</strong></td><td class="num">${
        +rows(n)
          .reduce((s, r) => s + r.kg * r.count, 0)
          .toFixed(2) || ''
      }</td></tr>`,
      )
      .join('')}</tbody></table>`
    : '';
  return (
    table + (lr.layers.length ? `<h3 style="margin-top:14px">Layered cakes: sponge layers</h3>${layerReportHtml({ ...lr, fillings: [], frostings: [] })}` : '')
  );
}
// Flavour × size grid of sponge layers, then fillings and frostings by size.
export function layerReportHtml(lr) {
  const grid = (rows, key) => {
    const sizes = [...new Set(rows.map(r => r.size))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const names = [...new Set(rows.map(r => r[key]))];
    const cell = (n, sz) => rows.find(r => r[key] === n && r.size === sz)?.count || '';
    return `<table class="layer-grid doc-items"><thead><tr><th>${key === 'flavor' ? 'Sponge' : key[0].toUpperCase() + key.slice(1)}</th>
      ${sizes.map(sz => `<th class="num">${esc(sz)}</th>`).join('')}<th class="num">Total</th></tr></thead><tbody>
      ${names
        .map(
          n => `<tr><td><strong>${esc(n)}</strong></td>${sizes.map(sz => `<td class="num">${cell(n, sz)}</td>`).join('')}
        <td class="num"><strong>${rows.filter(r => r[key] === n).reduce((s, r) => s + r.count, 0)}</strong></td></tr>`,
        )
        .join('')}</tbody></table>`;
  };
  return `${grid(lr.layers, 'flavor')}
    ${lr.fillings.length ? `<h3 style="margin-top:14px">Fillings (layers to fill)</h3>${grid(lr.fillings, 'filling')}` : ''}
    ${lr.frostings.length ? `<h3 style="margin-top:14px">Frostings (tiers to cover)</h3>${grid(lr.frostings, 'frosting')}` : ''}`;
}
