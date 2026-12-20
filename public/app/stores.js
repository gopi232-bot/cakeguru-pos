// Screen: Stores and purchasing.
import { api } from './api.js';
import { $, $$, APP, S, esc, fail, money, round2, views } from './basics.js';
import { fmtQty } from './item-pickers.js';
import { saveBlob } from './reports.js';
import { can } from './sign-in.js';
import { showIndentsTab, showPosTab, showPurchasesTab, showSuppliersTab, showTransfersTab } from './stores-buying.js';
import { storeForms } from './stores-forms.js';
import { showAuditTab, showHomeTab, showMaterialsTab, showRecipesTab, showStockTab } from './stores-tabs.js';

export const UNITS = ['kg', 'g', 'l', 'ml', 'pcs', 'pack', 'box', 'dozen', 'tray', 'bag', 'carton', 'bottle', 'tin'];
export let invTab = 'home',
  openAudit = null;
export const INV_GROUPS = [
  ['home', '🏠 Home', [['home']]],
  ['materials', '🧺 Raw materials', [['materials']]],
  [
    'buy',
    '🛒 Buy',
    [
      ['pos', 'Purchase orders'],
      ['purchases', 'Purchase bills'],
    ],
  ],
  [
    'send',
    '🚛 Send & receive',
    [
      ['indents', 'Material indents'],
      ['transfers', 'Transfers'],
    ],
  ],
  [
    'stockaudit',
    '📦 Stock & audit',
    [
      ['stock', 'Stock'],
      ['audit', 'Month-end audit'],
    ],
  ],
  ['suppliers', '🏭 Suppliers', [['suppliers']]],
  ['recipes', '🥣 Recipes', [['recipes']]],
];
export const invDownload = async (url, name) => {
  try {
    const res = await fetch(url, { headers: { 'x-cg-app': APP } });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Download failed');
    saveBlob(await res.blob(), name);
  } catch (e) {
    fail(e);
  }
};
export const packNote = x =>
  x.purchase_unit && x.purchase_unit !== x.unit ? `1 ${x.purchase_unit} = ${fmtQty(x.units_per_purchase)} ${x.unit}` : x.purchase_unit ? `${x.unit} only` : '';
export const inPacks = x =>
  x.purchase_unit && x.purchase_unit !== x.unit && x.units_per_purchase > 0 ? ` (${fmtQty(x.qty / x.units_per_purchase)} ${x.purchase_unit})` : '';
// R61: lines of a PO or bill, typed in the purchase unit or the stock unit, showing stock and last price. read() gives what the server takes.
export function buyLines(el, mats, { init = [], supplierId = () => null, onChange = () => {} } = {}) {
  const item = id => mats.find(x => x.id === Number(id));
  const opts = sel => {
    const list = mats.filter(x => (x.active && x.kind !== 'semi') || x.id === sel),
      sup = supplierId();
    const mine = sup ? list.filter(x => x.supplier1_id === sup || x.supplier2_id === sup) : [],
      rest = list.filter(x => !mine.includes(x));
    const o = x => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(x.name)}</option>`;
    return mine.length
      ? `<optgroup label="Approved for this supplier">${mine.map(o).join('')}</optgroup><optgroup label="Other items">${rest.map(o).join('')}</optgroup>`
      : rest.map(o).join('');
  };
  const row = (
    r = {},
  ) => `<tr data-ref="${r.ref_rate ?? ''}"><td><select data-k="material_id"><option value="">Choose…</option>${opts(r.material_id)}</select><div class="small muted" data-info></div><div class="small bad" data-warn></div></td>
    <td><input data-k="qty" type="number" min="0" step="any" value="${esc(r.qty ?? '')}" style="width:80px"></td><td><select data-k="uom" data-want="${esc(r.uom || '')}"></select></td>
    <td><input data-k="rate" type="number" min="0" step="any" value="${esc(r.rate ?? '')}" style="width:90px"></td><td><input data-k="tax_rate" type="number" min="0" max="40" step="any" value="${esc(r.tax_rate ?? '')}" style="width:64px"></td>
    <td class="num" data-amount></td><td><button class="btn sm danger" data-rm aria-label="Remove line">✕</button></td></tr>`;
  const factor = tr => {
    const m = item($('[data-k="material_id"]', tr).value);
    return m && $('[data-k="uom"]', tr).value === 'purchase' ? m.units_per_purchase || 1 : 1;
  };
  const paint = tr => {
    const m = item($('[data-k="material_id"]', tr).value),
      rate = Number($('[data-k="rate"]', tr).value) || 0,
      qty = Number($('[data-k="qty"]', tr).value) || 0,
      f = factor(tr);
    $('[data-info]', tr).textContent = m
      ? `In stock ${fmtQty(m.qty)} ${m.unit}${packNote(m) ? ` · ${packNote(m)}` : ''} · Last price ${m.last_rate != null ? `${money(m.last_rate * f)} per ${f > 1 ? m.purchase_unit : m.unit}` : 'none yet'}`
      : '';
    const ref = Number(tr.dataset.ref) || m?.last_rate || 0,
      per = rate / f;
    $('[data-warn]', tr).textContent =
      m && ref > 0 && per > ref * 1.0001 ? `▲ ${(((per - ref) / ref) * 100).toFixed(1)}% above the ${tr.dataset.ref ? 'PO' : 'last'} price` : '';
    $('[data-amount]', tr).textContent = m && qty ? money(qty * rate) : '';
  };
  const setItem = (tr, fresh) => {
    const m = item($('[data-k="material_id"]', tr).value),
      u = $('[data-k="uom"]', tr);
    const pack = m?.purchase_unit && m.purchase_unit !== m.unit;
    u.innerHTML = m ? `${pack ? `<option value="purchase">${esc(m.purchase_unit)}</option>` : ''}<option value="stock">${esc(m.unit)}</option>` : '';
    if (u.dataset.want && !fresh) u.value = u.dataset.want;
    if (fresh && m) {
      $('[data-k="rate"]', tr).value = (m.last_rate ?? m.cost ?? 0) ? round2((m.last_rate ?? m.cost) * factor(tr)) : '';
      $('[data-k="tax_rate"]', tr).value = m.gst_rate ?? '';
    }
    paint(tr);
  };
  const setLines = lines => {
    el.innerHTML = `<table class="small"><thead><tr><th>Item</th><th>Qty</th><th>Unit</th><th>Rate before GST</th><th>GST %</th><th class="num">Amount</th><th></th></tr></thead><tbody>${(lines.length ? lines : [{}]).map(row).join('')}</tbody></table>
      <button class="btn sm" data-addl>+ Add line</button>`;
    $$('tbody tr', el).forEach(tr => setItem(tr, false));
    onChange();
  };
  el.onclick = e => {
    if (e.target.closest('[data-addl]')) {
      $('tbody', el).insertAdjacentHTML('beforeend', row());
      setItem($('tbody', el).lastElementChild, false);
    }
    if (e.target.closest('[data-rm]')) {
      e.target.closest('tr').remove();
      onChange();
    }
  };
  el.addEventListener('input', e => {
    const tr = e.target.closest('tr');
    if (tr && !e.target.matches('select')) {
      paint(tr);
      onChange();
    }
  });
  el.addEventListener('change', e => {
    const tr = e.target.closest('tr');
    if (!tr) return;
    if (e.target.matches('[data-k="material_id"]')) {
      delete tr.dataset.ref;
      setItem(tr, true);
    }
    if (e.target.matches('[data-k="uom"]')) {
      const m = item($('[data-k="material_id"]', tr).value),
        r = $('[data-k="rate"]', tr);
      if (m && r.value) r.value = round2(Number(r.value) * (e.target.value === 'purchase' ? m.units_per_purchase : 1 / m.units_per_purchase));
      paint(tr);
    }
    onChange();
  });
  const read = () =>
    $$('tbody tr', el)
      .map(tr => ({
        material_id: Number($('[data-k="material_id"]', tr).value),
        qty: Number($('[data-k="qty"]', tr).value),
        rate: Number($('[data-k="rate"]', tr).value),
        tax_rate: $('[data-k="tax_rate"]', tr).value,
        uom: $('[data-k="uom"]', tr).value,
      }))
      .filter(r => r.material_id);
  const total = () => read().reduce((a, r) => a + r.qty * r.rate * (1 + (Number(r.tax_rate) || 0) / 100), 0);
  setLines(init);
  return {
    read,
    total,
    setLines,
    refresh: () =>
      $$('tbody tr', el).forEach(tr => {
        const s = $('[data-k="material_id"]', tr),
          v = Number(s.value) || undefined;
        s.innerHTML = `<option value="">Choose…</option>${opts(v)}`;
      }),
  };
}
// Rows of material + numbers, with "add line". cols: [[key, label, attrs]]. read() gives [{material_id, key: number}].
export function matLines(el, mats, cols, init = []) {
  const opts = sel =>
    mats
      .filter(x => x.active)
      .map(x => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(x.name)} (${esc(x.unit)})</option>`)
      .join('');
  const row = (r = {}) => `<tr><td><select data-k="material_id"><option value="">Choose…</option>${opts(r.material_id)}</select></td>
    ${cols.map(([k, , a = '']) => `<td><input data-k="${k}" type="number" step="any" min="0" value="${esc(r[k] ?? '')}" ${a} style="width:90px"></td>`).join('')}<td><button class="btn sm danger" data-rm>✕</button></td></tr>`;
  el.innerHTML = `<table class="small"><thead><tr><th>Material</th>${cols.map(([, l]) => `<th>${esc(l)}</th>`).join('')}<th></th></tr></thead><tbody>${(init.length ? init : [{}]).map(row).join('')}</tbody></table>
    <button class="btn sm" data-addl>+ Add line</button>`;
  el.onclick = e => {
    if (e.target.closest('[data-addl]')) $('tbody', el).insertAdjacentHTML('beforeend', row());
    if (e.target.closest('[data-rm]')) e.target.closest('tr').remove();
  };
  el.addEventListener('change', e => {
    const s = e.target.closest('[data-k="material_id"]');
    const rate = s && s.closest('tr').querySelector('[data-k="rate"]');
    if (rate && !rate.value) rate.value = mats.find(x => x.id === Number(s.value))?.cost || '';
  });
  return () =>
    $$('tbody tr', el)
      .map(tr => Object.fromEntries($$('[data-k]', tr).map(i => [i.dataset.k, Number(i.value)])))
      .filter(r => r.material_id);
}
views.inventory = async (main, [tab] = []) => {
  if (tab) invTab = tab;
  const canBuy = can('purchase'),
    canMake = can('production'),
    canPay = can('finance'),
    canCount = can('materials');
  const [mats, sups] = await Promise.all([api('/inv/materials'), api('/inv/suppliers')]);
  const canOwner = can('po_approve');
  if (invTab === 'audit' && tab) openAudit = null;
  const showSend = S.multi || canMake || (await api('/inv/indents')).length > 0;
  const groups = INV_GROUPS.filter(([k]) => (k !== 'send' || showSend) && (k !== 'recipes' || can(['production', 'oversee']))); // R68
  if (!groups.some(([, , subs]) => subs.some(([k]) => k === invTab))) invTab = 'home';
  const group = groups.find(([, , subs]) => subs.some(([k]) => k === invTab));
  main.innerHTML = `<div class="toolbar"><h1>Stores &amp; purchasing</h1>${!canBuy && !canMake && !canPay ? '<span class="small muted">View only, apart from your approvals.</span>' : ''}<div class="tabs">${groups.map(([k, l, subs]) => `<button class="tab ${group[0] === k ? 'active' : ''}" data-itab="${subs[0][0]}">${l}</button>`).join('')}</div></div>
    ${group[2].length > 1 ? `<div class="toolbar"><div class="tabs">${group[2].map(([k, l]) => `<button class="tab ${invTab === k ? 'active' : ''}" data-itab="${k}">${l}</button>`).join('')}</div></div>` : ''}<div id="inv-body"></div>`;
  $$('[data-itab]', main).forEach(
    b =>
      (b.onclick = () => {
        invTab = b.dataset.itab;
        if (invTab === 'audit') openAudit = null;
        views.inventory(main);
      }),
  );
  const go = () => views.inventory(main);
  const body = $('#inv-body', main);
  const supOpts = sel =>
    sups
      .filter(s => s.active)
      .map(s => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)}</option>`)
      .join('');
  const PO_S = {
    raised: ['Waiting for approval', 'open'],
    approved: ['Approved', 'ready'],
    partial: ['Part received', 'open'],
    received: ['Received', 'paid'],
    closed: ['Closed', 'paid'],
    cancelled: ['Cancelled', 'cancelled'],
  };
  const ROUTE_S = { po: 'With PO', urgent: 'Urgent, no PO', daily: 'Daily supplier', local: 'Local market', unlisted: 'Not approved', direct: 'No PO' };

  const ctx = { canOwner, go, body, canBuy, mats, canMake, canCount, canPay, sups, ROUTE_S, supOpts, PO_S };
  Object.assign(ctx, storeForms({ canBuy, canPay, mats, sups, go, supOpts }));
  if (invTab === 'home') await showHomeTab(ctx);
  else if (invTab === 'materials') await showMaterialsTab(ctx);
  else if (invTab === 'stock') await showStockTab(ctx);
  else if (invTab === 'audit') await showAuditTab(ctx);
  else if (invTab === 'recipes') await showRecipesTab(ctx);
  else if (invTab === 'purchases') await showPurchasesTab(ctx);
  else if (invTab === 'pos') await showPosTab(ctx);
  else if (invTab === 'suppliers') await showSuppliersTab(ctx);
  else if (invTab === 'indents') await showIndentsTab(ctx);
  else if (invTab === 'transfers') await showTransfersTab(ctx);
};
export const r3c = n => Math.round(Number(n) * 1000) / 1000;

// Other screen files change these through here (a module's own variables cannot be set from outside).
export const setInvTab = v => {
  invTab = v;
};
export const setOpenAudit = v => {
  openAudit = v;
};
