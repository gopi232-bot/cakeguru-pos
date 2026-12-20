// Products: the business rules. See README.md.
import { db, getSettings } from '../../db.js';
import { round2 } from '../../lib/money.js';

// GST per line: the product's (or cake template's) rate, else the shop's default. An order-level discount is
// shared across lines in proportion to their value, and tax is charged on what is left — or, when prices
// include GST, taken out of it (₹105 at 5% holds ₹5 of GST).
export function gstOf(line) {
  const s = getSettings();
  const d = typeof line.details === 'string' ? JSON.parse(line.details || 'null') : line.details;
  let row = null;
  if (d?.kind === 'cake_addon') return { rate: Number(d.gst_rate) || 0, hsn: s.default_hsn || null };
  if (d?.kind === 'cake') row = db.prepare('SELECT gst_rate, hsn FROM cake_templates WHERE id = ?').get(Number(d.template_id));
  else if (line.product_id) row = db.prepare('SELECT gst_rate, hsn FROM products WHERE id = ?').get(line.product_id);
  return { rate: row?.gst_rate ?? (Number(s.tax_rate) || 0), hsn: row?.hsn || s.default_hsn || null };
}
export function lineTaxes(lines, discount, exempt, inclusive = false) {
  const sub = lines.reduce((a, l) => a + l.line_total, 0);
  let left = round2(discount);
  const out = lines.map((l, i) => {
    const share = i === lines.length - 1 ? left : sub ? round2((discount * l.line_total) / sub) : 0;
    left = round2(left - share);
    const g = gstOf(l);
    const rate = exempt ? 0 : g.rate;
    const net = l.line_total - share;
    return { ...l, tax_rate: rate, hsn: g.hsn, tax_amount: round2(inclusive ? (net * rate) / (100 + rate) : (net * rate) / 100) };
  });
  return { lines: out, tax: round2(out.reduce((a, l) => a + l.tax_amount, 0)) };
}
// Order lines → the real products they use (bundles expand to their components).
export function componentLines(items) {
  const out = [];
  for (const it of items) {
    const d = typeof it.details === 'string' ? JSON.parse(it.details) : it.details;
    if (d?.kind === 'bundle') for (const g of d.groups) for (const c of g.items) out.push({ product_id: c.product_id, name: c.name, qty: c.qty * it.qty });
    else if (it.product_id && d?.kind !== 'cake') out.push({ product_id: it.product_id, name: it.name, qty: it.qty });
  }
  return out;
}
