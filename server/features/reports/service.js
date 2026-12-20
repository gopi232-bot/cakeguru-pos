import { NUM_FMTS, autoTotals, groupBy, resolveRange, fmtCell } from '../../lib/report-filters.js';
import { round2 } from '../../lib/money.js';
import { need } from '../../lib/http.js';
import { builders } from './queries/index.js';
import { KOT_REPORTS, REPORT_GROUP } from './groups.js';
import { requestContext } from '../../platform/context.js';
import { nowLocal } from '../../lib/dates.js';
import { getSettings } from '../../db.js';
import { escHtml } from '../../lib/text.js';
import { xlsxBook, xlsxCell, xlsxSheet } from '../../lib/xlsx.js';

// Every report returns one model: { title, period, basis_label, kpis[], tables[{title, columns[], rows[], totals}], chart?, notes[] }.
// The screen, print, CSV, the report inbox and scheduled emails all render from it.
export const REPORTS = {
  summary: 'Sales summary',
  transactions: 'Transactions',
  payments: 'Payments',
  items: 'Items sold',
  gst: 'GST summary',
  staff: 'Staff sales',
  delivery: 'Delivery sheet',
  drawers: 'Cash drawer (Z reports)',
  wastage: 'Wastage',
  stock: 'Stock movements',
  gstr1: 'GSTR-1 (outward supplies)',
  expiry: 'Expiry (stock by best-before)',
  concessions: 'Discounts, dues & complimentary',
  executive: 'Executive summary',
  collection: 'POS collection',
  daywise: 'Day / month / year wise',
  orders: 'Orders master',
  paywise: 'Payment wise bills',
  invoices: 'Invoice series',
  item_status: 'Items by result',
  item_day: 'Items by day',
  item_hourly: 'Hourly sales',
  item_bills: 'Items with bill numbers',
  biller_items: 'Biller wise items',
  category: 'Category wise',
  item_tax: 'Tax by item',
  hsn: 'HSN wise',
  customers: 'Customer spend',
  cash_dues: 'Due bills',
  cash_payments: 'Payments',
  cash_day: 'Day collection',
  cash_drawers: 'Drawer history',
  ck_orders: 'Cake orders',
  ck_flavours: 'Flavour wise',
  ck_chefs: 'Chef wise',
  ck_delayed: 'Delayed cakes',
  cancelled: 'Cancelled bills',
  due_received: 'Due payments received',
  advance: 'Advance orders',
  timing: 'Time slot sales',
  loyalty: 'Loyalty points',
  discounts: 'Discounted bills & coupons',
  cakes: 'Cake flavours, sizes & add-ons',
  estimates: 'Estimates not billed',
  kot_cancels: 'Items cancelled after KOT',
  kot_slips: 'Cancel KOTs',
  reprints: 'Reprinted bills',
  kitchen_time: 'Cake kitchen times',
  counters: 'Billing counter wise',
  returns: 'Sales returns',
  expenses: 'Expenses & withdrawals',
  groups: 'Group / brand / tag wise',
  localities: 'Locality wise',
  feedback: 'Customer feedback',
  offers: 'Automatic & buy-get offers',
  irn: 'GSTIN invoices & e-invoice (IRN)',
  audit: 'Changes after print (audit)',
  settlement: 'Bill settlement',
  nc_items: 'Non-chargeable (NC) items',
  pax: 'Pax & spend per person',
  waiters: 'Waiter, captain & delivery staff',
  commission: 'Staff commission',
  tips: 'Tips',
  kot_time: 'KOT process time',
  inv_stock: 'Current stock (materials)',
  inv_flow: 'Opening – closing stock',
  inv_consumption: 'Material consumption',
  inv_order_use: 'Bill wise consumption',
  inv_costing: 'Food costing',
  inv_purchases: 'Purchases',
  inv_returns: 'Purchase returns',
  inv_supplier_pay: 'Supplier payments',
  inv_dues: 'Supplier dues',
  inv_transfers: 'Material transfers',
  inv_variance: 'Stock & transfer variance',
  inv_po: 'Purchase orders',
  inv_no_po: 'No-PO purchases',
  inv_manual: 'Manual stock entries',
  inv_wastage: 'Material wastage',
  inv_asof: 'Stock at a date & time',
  ledger: 'Payment ledger (to pay / to collect)',
  online_orders: 'Online orders',
  platforms: 'Platform summary & item performance',
  wallet: 'Customer wallet',
  gift_cards: 'Gift cards',
  whatsapp: 'WhatsApp messages by outlet',
};
export const BASIS_LABEL = {
  business: 'by business day',
  entry: 'by date ordered',
  fulfilment: 'by date completed',
  payment: 'by date paid',
  pickup: 'by pickup/delivery date',
  opened: 'by date the drawer was opened',
};
// Finishing touches every report gets: sub-totals, min / max / average rows and hidden columns, as chosen on screen.
// sub: {"table title": "column key"}, hide: {"table title": ["key", …]}, stats: "1".
export function finishTables(model, p) {
  const parse = v => {
    try {
      return typeof v === 'string' ? JSON.parse(v) : v || {};
    } catch {
      return {};
    }
  };
  const subs = parse(p.sub),
    hide = parse(p.hide);
  for (const t of model.tables || []) {
    t.all_columns = t.columns;
    const key = subs[t.title];
    if (key && !t.kv && t.columns.some(c => c.key === key)) {
      const sorted = [...t.rows].sort((a, b) => String(a[key] ?? '').localeCompare(String(b[key] ?? ''), 'en', { numeric: true }));
      t.rows = [...groupBy(sorted, r => String(r[key] ?? ''))].flatMap(([k, rows]) => [
        ...rows,
        { ...autoTotals(t.columns, rows, ''), [key]: `${k || '—'} total`, _sub: true },
      ]);
      t.sub_by = key;
    }
    if (p.stats === '1' && !t.kv) {
      const base = t.rows.filter(r => !r._sub),
        st = { min: {}, max: {}, avg: {} };
      for (const c of t.columns) {
        if (!NUM_FMTS.includes(c.fmt) && c.fmt !== 'pct') continue;
        const v = base
          .map(r => r[c.key])
          .filter(x => x != null && x !== '' && !isNaN(Number(x)))
          .map(Number);
        if (!v.length) continue;
        st.min[c.key] = v.reduce((a, b) => Math.min(a, b));
        st.max[c.key] = v.reduce((a, b) => Math.max(a, b));
        st.avg[c.key] = round2(v.reduce((a, b) => a + b, 0) / v.length);
      }
      Object.assign(st.min, { [t.columns[0].key]: 'Minimum' });
      Object.assign(st.max, { [t.columns[0].key]: 'Maximum' });
      Object.assign(st.avg, { [t.columns[0].key]: 'Average' });
      t.stats = st;
    }
    const h = hide[t.title];
    if (Array.isArray(h) && h.length) t.columns = t.columns.filter((c, i) => i === 0 || !h.includes(c.key));
  }
  return model;
}
// Rows to print for a table: its rows (sub-totals bold), the totals row, then min / max / average.
export const tableLines = t => [
  ...t.rows.map(r => ({ r, bold: !!r._sub })),
  ...(t.totals ? [{ r: t.totals, bold: true }] : []),
  ...(t.stats ? ['min', 'max', 'avg'].map(k => ({ r: t.stats[k], muted: true })) : []),
];
export const cellFmt = (r, c) => (r._fmt && c.fmt !== 'text' ? r._fmt : c.fmt);
export function buildReport(kind, params = {}) {
  need(builders[kind], 'Unknown report');
  const p = { ...params };
  if (!p.basis) p.basis = kind === 'gst' || kind === 'hsn' ? 'fulfilment' : kind === 'delivery' ? 'pickup' : kind === 'payments' ? 'payment' : 'entry';
  if (kind === 'drawers') p.basis = 'opened';
  if (kind === 'wastage' || kind === 'stock') p.basis = 'business';
  if (kind === 'gstr1') p.basis = 'fulfilment';
  if (kind === 'due_received') p.basis = p.by === 'invoice' ? 'entry' : 'payment';
  if (kind === 'kot_cancels' || kind === 'kot_slips') p.basis = 'business';
  if (kind === 'kitchen_time') p.basis = 'fulfilment';
  if (REPORT_GROUP[kind] === 'kitchen') p.basis = 'pickup';
  if (REPORT_GROUP[kind] === 'cash') {
    p.outlet = String(requestContext().outletId);
    p.basis = 'payment';
  }
  if (KOT_REPORTS.includes(kind) && requestContext()?.ownShop) p.outlet = String(requestContext().outletId);
  const range = resolveRange(p);
  const model = builders[kind](p, range);
  return finishTables(
    {
      kind,
      title: REPORTS[kind],
      period: range,
      basis: p.basis,
      basis_label: BASIS_LABEL[p.basis],
      params: p,
      generated_at: nowLocal(),
      bakery: getSettings().bakery_name,
      notes: [],
      ...model,
    },
    p,
  );
}
export function renderReportHtml(m) {
  const td = (v, c, r = {}) =>
    `<td style="padding:4px 8px;border-bottom:1px solid #ddd;${['money', 'num', 'int', 'pct', 'hours'].includes(c.fmt) ? 'text-align:right;' : ''}">${escHtml(fmtCell(v, cellFmt(r, c)))}</td>`;
  return `<div style="font-family:system-ui,Segoe UI,sans-serif;color:#222">
    <h2 style="margin:0">${escHtml(m.bakery)} · ${escHtml(m.title)}</h2>
    <p style="color:#666;margin:4px 0 12px">${escHtml(m.period.label)} · ${escHtml(m.basis_label || '')} · generated ${escHtml(m.generated_at)}</p>
    ${m.kpis?.length ? `<p>${m.kpis.map(k => `<b>${escHtml(k.label)}:</b> ${escHtml(fmtCell(k.value, k.fmt))}`).join(' &nbsp;·&nbsp; ')}</p>` : ''}
    ${m.tables
      .map(
        t => `<h3 style="margin:16px 0 6px">${escHtml(t.title)}</h3><table style="border-collapse:collapse;font-size:13px">
      <tr>${t.columns.map(c => `<th style="text-align:left;padding:4px 8px;border-bottom:2px solid #333">${escHtml(c.label)}</th>`).join('')}</tr>
      ${
        t.rows.length
          ? tableLines(t)
              .map(
                ({ r, bold, muted }) =>
                  `<tr style="${bold ? 'font-weight:700;' : ''}${muted ? 'color:#777;font-style:italic;' : ''}">${t.columns.map(c => td(r[c.key], c, r)).join('')}</tr>`,
              )
              .join('')
          : `<tr><td colspan="${t.columns.length}" style="padding:6px;color:#888">Nothing in this period</td></tr>`
      }</table>`,
      )
      .join('')}
    ${m.notes?.length ? `<p style="color:#666;font-size:12px">${m.notes.map(escHtml).join('<br>')}</p>` : ''}</div>`;
}
export function renderReportCsv(m) {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const out = [[`${m.title}`, m.period.label, m.basis_label || ''].map(q).join(',')];
  for (const t of m.tables) {
    out.push('', q(t.title), t.columns.map(c => q(c.label)).join(','));
    for (const { r } of tableLines(t)) out.push(t.columns.map(c => q(r[c.key])).join(','));
  }
  return out.join('\r\n');
}
export function reportXlsx(m) {
  const sheets = [];
  const summary = [
    [{ v: `${m.bakery || ''} · ${m.title}`, style: 1 }],
    [{ v: 'Period' }, { v: m.period.label }],
    [{ v: 'Basis' }, { v: m.basis_label || '' }],
    [{ v: 'Generated' }, { v: m.generated_at }],
    [],
  ];
  for (const k of m.kpis || []) summary.push([{ v: k.label }, xlsxCell(k.value, k.fmt) || { v: '' }]);
  if (m.notes?.length) summary.push([], ...m.notes.map(n => [{ v: n, style: 4 }]));
  sheets.push({ name: 'Summary', xml: xlsxSheet(summary) });
  const used = new Set(['summary']);
  for (const t of m.tables || []) {
    let name =
      String(t.title)
        .replace(/[[\]:*?/\\]/g, ' ')
        .slice(0, 31)
        .trim() || 'Sheet';
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${name.slice(0, 28)} ${i}`;
    used.add(name.toLowerCase());
    const rows = [[{ v: t.title, style: 1 }], t.columns.map(c => ({ v: c.label, style: 1 }))];
    for (const { r, bold, muted } of tableLines(t)) rows.push(t.columns.map(c => xlsxCell(r[c.key], cellFmt(r, c), bold, muted)));
    if (!t.rows.length) rows.push([{ v: 'Nothing in this period', style: 4 }]);
    sheets.push({ name, xml: xlsxSheet(rows, { freeze: 2 }) });
  }
  return xlsxBook(sheets);
}
export const reportFileName = m => `${m.title} ${m.period.from}${m.period.to !== m.period.from ? ` to ${m.period.to}` : ''}`.replace(/[^\w-]+/g, '_');
export function sendXlsx(res, m) {
  res
    .set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${reportFileName(m)}.xlsx"`,
    })
    .send(reportXlsx(m));
}

export const isReport = kind => !!builders[kind];
