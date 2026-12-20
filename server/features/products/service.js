// Products: the business rules. See README.md.
import { root } from '../../app-parts.js';
import { db, tx } from '../../db.js';
import { withReserved } from '../orders/service.js';
import { today } from '../../lib/dates.js';
import { need } from '../../lib/http.js';
import { round2 } from '../../lib/money.js';
import { cleanText } from '../../lib/text.js';
import { XLSX_TYPE } from '../../lib/xlsx.js';
import { requestContext } from '../../platform/context.js';
import { moveStock, outletStock, syncBatches } from '../stock/service.js';
import { menuBook, menuImport } from './menu-sheet.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const productFields = [
  'name',
  'category',
  'price',
  'wholesale_price',
  'track_stock',
  'stock',
  'low_stock',
  'active',
  'lead_days',
  'wholesale_only',
  'wholesale_min_qty',
  'wholesale_increment',
  'online_enabled',
  'cost',
  'gst_rate',
  'hsn',
  'shelf_life_days',
  'by_weight',
  'item_group',
  'brand',
  'tags',
  'commission_pct',
  'commission_amt',
  'food_type',
];
// GST slabs in India; NULL means "use the shop's default rate".
export const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28, 40];
export function gstRateOrNull(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  need(GST_RATES.includes(n), `GST rate must be one of ${GST_RATES.join(', ')}%`);
  return n;
}
// R78: one label per item.
export const FOOD_TYPES = ['Veg', 'Non-veg', 'Eggless'];
export function foodTypeOrNull(v) {
  if (v === '' || v == null) return null;
  const hit = FOOD_TYPES.find(f => f.toLowerCase() === String(v).trim().toLowerCase());
  need(hit, `Food type must be ${FOOD_TYPES.join(', ')}`);
  return hit;
}
export const productValues = b => [
  String(b.name || '').trim(),
  String(b.category || 'Other').trim() || 'Other',
  round2(b.price),
  b.wholesale_price === '' || b.wholesale_price == null ? null : round2(b.wholesale_price),
  b.track_stock ? 1 : 0,
  Number(b.stock) || 0,
  Number(b.low_stock) || 0,
  b.active === false || b.active === 0 ? 0 : 1,
  Math.max(0, Math.min(365, Math.round(Number(b.lead_days) || 0))),
  b.wholesale_only ? 1 : 0,
  Math.max(1, Math.round(Number(b.wholesale_min_qty) || 1)),
  Math.max(1, Math.round(Number(b.wholesale_increment) || 1)),
  b.online_enabled === false || b.online_enabled === 0 ? 0 : 1,
  b.cost === '' || b.cost == null ? null : Math.max(0, round2(b.cost)),
  gstRateOrNull(b.gst_rate),
  String(b.hsn || '').trim() || null,
  b.shelf_life_days === '' || b.shelf_life_days == null ? null : Math.max(0, Math.min(365, Math.round(Number(b.shelf_life_days) || 0))),
  b.by_weight ? 1 : 0,
  cleanText(b.item_group, 60) || null,
  cleanText(b.brand, 60) || null,
  [
    ...new Set(
      String(b.tags || '')
        .split(',')
        .map(t => cleanText(t, 30))
        .filter(Boolean),
    ),
  ].join(', ') || null,
  b.commission_pct === '' || b.commission_pct == null ? null : Math.max(0, Math.min(100, round2(b.commission_pct))),
  b.commission_amt === '' || b.commission_amt == null ? null : Math.max(0, round2(b.commission_amt)),
  foodTypeOrNull(b.food_type),
];
export const STOCK_AT = productFields.indexOf('stock');
// A product's short code: the typed number, or the next free one (from 100) when left blank.
export function setCode(id, typed) {
  if (typed === '' || typed == null) {
    if (db.prepare('SELECT code FROM products WHERE id = ?').get(id)?.code != null) return;
    const next = Math.max(99, db.prepare('SELECT MAX(code) AS m FROM products').get().m || 0) + 1;
    return db.prepare('UPDATE products SET code = ? WHERE id = ?').run(next, id);
  }
  const n = Number(typed);
  need(Number.isInteger(n) && n >= 1 && n <= 999999, 'Short code must be a whole number');
  const taken = db.prepare('SELECT name FROM products WHERE code = ? AND id <> ?').get(n, id);
  need(!taken, `Short code ${n} is already used by ${taken?.name}`);
  db.prepare('UPDATE products SET code = ? WHERE id = ?').run(n, id);
}
// Bundle definition with each choice's current price, for the POS picker and server pricing.
export function loadBundle(productId) {
  const b = db.prepare('SELECT * FROM bundles WHERE product_id = ?').get(productId);
  if (!b) return null;
  b.groups = db.prepare('SELECT * FROM bundle_groups WHERE bundle_id = ? ORDER BY sort, id').all(productId);
  const items = db.prepare(`SELECT p.id AS product_id, p.name, p.price, p.active FROM bundle_group_items gi
    JOIN products p ON p.id = gi.product_id WHERE gi.group_id = ? ORDER BY p.name`);
  for (const g of b.groups) g.items = items.all(g.id);
  return b;
}
// R78: every item's sizes and add-ons, by product.
export function productOptions() {
  const byProduct = table => {
    const out = new Map();
    for (const o of db.prepare(`SELECT product_id, name, price FROM ${table} ORDER BY sort, id`).all()) {
      if (!out.has(o.product_id)) out.set(o.product_id, []);
      out.get(o.product_id).push({ name: o.name, price: o.price });
    }
    return out;
  };
  return { variations: byProduct('product_variations'), addons: byProduct('product_addons') };
}
// Products as seen at one outlet: its stock, its batches, and (for selling) its menu price.
export function productRows(where = '', args = [], { outlet = requestContext().outletId, forSale = false } = {}) {
  const t = today();
  const o = Number(outlet) || 1;
  const rows = db
    .prepare(
      `SELECT p.*, (SELECT GROUP_CONCAT(department_id) FROM product_departments WHERE product_id = p.id) AS dept_ids,
      (SELECT GROUP_CONCAT(season_id) FROM product_seasons WHERE product_id = p.id) AS season_ids,
      (SELECT COALESCE(SUM(qty_left), 0) FROM stock_batches WHERE product_id = p.id AND outlet_id = ${o} AND qty_left > 0 AND expires_on < '${t}') AS expired_qty,
      (SELECT COALESCE(SUM(qty_left), 0) FROM stock_batches WHERE product_id = p.id AND outlet_id = ${o} AND qty_left > 0 AND expires_on = '${t}') AS expiring_today,
      COALESCE(os.stock, 0) AS outlet_stock, op.price AS outlet_price, COALESCE(op.active, 1) AS outlet_active, op.par
    FROM products p LEFT JOIN outlet_stock os ON os.product_id = p.id AND os.outlet_id = ${o}
      LEFT JOIN outlet_products op ON op.product_id = p.id AND op.outlet_id = ${o}
    ${where} ORDER BY p.category, p.name`,
    )
    .all(...args);
  const options = productOptions();
  return rows.map(({ dept_ids, season_ids, ...p }) => ({
    ...p,
    stock_all: p.stock,
    stock: p.outlet_stock,
    base_price: p.price,
    price: forSale && p.outlet_price != null ? p.outlet_price : p.price,
    departments: dept_ids ? String(dept_ids).split(',').map(Number) : [],
    seasons: season_ids ? String(season_ids).split(',').map(Number) : [],
    bundle: p.kind === 'bundle' ? loadBundle(p.id) : undefined,
    variations: options.variations.get(p.id) || [],
    addons: options.addons.get(p.id) || [],
  }));
}
export const productById = id => productRows('WHERE p.id = ?', [id])[0];
export function setSeasons(productId, ids) {
  if (!Array.isArray(ids)) return;
  db.prepare('DELETE FROM product_seasons WHERE product_id = ?').run(productId);
  const ins = db.prepare('INSERT OR IGNORE INTO product_seasons (product_id, season_id) VALUES (?, ?)');
  for (const id of ids.map(Number).filter(Boolean)) ins.run(productId, id);
}
export function setDepartments(productId, ids) {
  if (!Array.isArray(ids)) return;
  db.prepare('DELETE FROM product_departments WHERE product_id = ?').run(productId);
  const ins = db.prepare('INSERT OR IGNORE INTO product_departments (product_id, department_id) VALUES (?, ?)');
  for (const d of ids.map(Number).filter(Boolean)) ins.run(productId, d);
}
// R78: limits and checks shared by the Add item form and the Excel upload.
export const MAX_VARIATIONS = 4,
  MAX_ADDONS = 5;
export function cleanOptions(list, what, max) {
  const out = [],
    seen = new Set();
  for (const o of Array.isArray(list) ? list : []) {
    const name = cleanText(o?.name, 40),
      blankPrice = o?.price === '' || o?.price == null;
    if (!name && blankPrice) continue;
    need(name && !blankPrice, `Each ${what} needs a name and a price`);
    const price = Number(o.price);
    need(price >= 0, `${name}: the price must be a number`);
    need(!seen.has(name.toLowerCase()), `${name} is entered twice`);
    seen.add(name.toLowerCase());
    out.push({ name, price: round2(price) });
  }
  need(out.length <= max, `An item can have at most ${max} ${what}s`);
  return out;
}
export function optionProblems(old, { by_weight, wholesale_only }, variations, addons) {
  const problems = [];
  if (by_weight && (variations.length || addons.length)) problems.push("An item sold by weight can't have variations or add-ons");
  if (old?.kind === 'bundle' && (variations.length || addons.length)) problems.push("A bundle can't have variations or add-ons");
  if (!variations.length) return problems;
  if (wholesale_only) problems.push("A wholesale-only item can't have variations yet");
  if (old?.track_stock && old.stock > 0) problems.push(`${old.name} still has ${old.stock} in stock. Bring it to zero before giving it variations`);
  if (old && db.prepare('SELECT 1 FROM bundle_group_items WHERE product_id = ?').get(old.id))
    problems.push(`${old.name} is part of a bundle. Take it out of the bundle before giving it variations`);
  return problems;
}
export function saveOptions(id, variations, addons) {
  for (const [table, list] of [
    ['product_variations', variations],
    ['product_addons', addons],
  ]) {
    db.prepare(`DELETE FROM ${table} WHERE product_id = ?`).run(id);
    const ins = db.prepare(`INSERT INTO ${table} (product_id, name, price, sort) VALUES (?, ?, ?, ?)`);
    list.forEach((o, i) => ins.run(id, o.name, o.price, i));
  }
  // An item with sizes is made to order, and its lowest size is the "from" price on the till.
  if (variations.length)
    db.prepare("UPDATE products SET kind = 'sized', track_stock = 0, price = ? WHERE id = ?").run(Math.min(...variations.map(o => o.price)), id);
  else db.prepare("UPDATE products SET kind = 'standard' WHERE id = ? AND kind = 'sized'").run(id);
}
export const bodyOptions = b => ({ variations: cleanOptions(b.variations, 'variation', MAX_VARIATIONS), addons: cleanOptions(b.addons, 'add-on', MAX_ADDONS) });
// R78: a line's price from what was chosen on the till, never from the browser.
export function priceChoice(productId, details) {
  const p = productRows('WHERE p.id = ?', [Number(productId)], { forSale: true })[0];
  need(p && p.kind !== 'bundle', 'Unknown product');
  need(!p.wholesale_only, `${p.name} is sold wholesale only`);
  const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  let base = p.price,
    variation = null;
  if (p.variations.length) {
    need(details?.variation, `Choose the variation of ${p.name}`);
    variation = p.variations.find(v => same(v.name, details.variation));
    need(variation, `${details.variation} is no longer offered for ${p.name}`);
    base = variation.price;
  } else need(!details?.variation, `${p.name} has no variations`);
  const addons = [
    ...new Set(
      (Array.isArray(details?.addons) ? details.addons : []).map(a =>
        String(a?.name ?? a)
          .trim()
          .toLowerCase(),
      ),
    ),
  ].map(name => {
    const a = p.addons.find(x => same(x.name, name));
    need(a, `That add-on is no longer offered for ${p.name}`);
    return a;
  });
  return {
    price: round2(base + addons.reduce((s, a) => s + a.price, 0)),
    name: variation ? `${p.name} (${variation.name})` : p.name,
    details: { kind: 'choice', variation: variation?.name || null, base, addons },
  };
}
export const getProducts = req =>
  req.query.all === '1' ? productRows() : withReserved(productRows('WHERE p.active = 1 AND COALESCE(op.active, 1) = 1', [], { forSale: true }));
export const getProductsFormatXlsx = (req, res) => {
  res
    .set({ 'Content-Type': XLSX_TYPE, 'Content-Disposition': 'attachment; filename="Menu_format.xlsx"' })
    .send(readFileSync(join(root, 'server', 'assets', 'menu-upload-format.xlsx')));
};
export const getProductsMenuXlsx = (req, res) => {
  try {
    res.set({ 'Content-Type': XLSX_TYPE, 'Content-Disposition': 'attachment; filename="Menu.xlsx"' }).send(menuBook());
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};
export const postProductsUploadPreview = req => menuImport(req.body?.file, false);
export const postProductsUploadConfirm = req => menuImport(req.body?.file, true);
export const postProducts = req => {
  const v = productValues(req.body);
  need(v[0], 'Name is required');
  const { variations, addons } = bodyOptions(req.body);
  need(!optionProblems(null, req.body, variations, addons)[0], optionProblems(null, req.body, variations, addons)[0]);
  const id = tx(() => {
    const opening = variations.length ? 0 : v[STOCK_AT];
    v[STOCK_AT] = 0;
    const r = db.prepare(`INSERT INTO products (${productFields.join(',')}) VALUES (${productFields.map(() => '?').join(',')})`).run(...v);
    moveStock(Number(r.lastInsertRowid), opening, 'count', { reason: 'Opening stock', by: req.user.name });
    syncBatches(Number(r.lastInsertRowid));
    setDepartments(Number(r.lastInsertRowid), req.body.departments);
    setSeasons(Number(r.lastInsertRowid), req.body.seasons);
    setCode(Number(r.lastInsertRowid), req.body.code);
    saveOptions(Number(r.lastInsertRowid), variations, addons);
    return Number(r.lastInsertRowid);
  });
  return productById(id);
};
export const putProductsById = req => {
  const v = productValues(req.body);
  need(v[0], 'Name is required');
  const old = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  need(old, 'Unknown product');
  const kept = productOptions();
  const { variations, addons } =
    'variations' in req.body || 'addons' in req.body
      ? bodyOptions(req.body)
      : { variations: kept.variations.get(old.id) || [], addons: kept.addons.get(old.id) || [] };
  const refused = optionProblems(old, req.body, variations, addons)[0];
  need(!refused, refused);
  const typed = v[STOCK_AT];
  v[STOCK_AT] = old.stock; // the total stays; the typed figure is this outlet's stock
  const here = outletStock(Number(req.params.id));
  tx(() => {
    db.prepare(`UPDATE products SET ${productFields.map(f => `${f} = ?`).join(',')} WHERE id = ?`).run(...v, req.params.id);
    if (typed !== here && !variations.length) moveStock(Number(req.params.id), typed - here, 'count', { reason: 'Set on the product page', by: req.user.name });
    syncBatches(Number(req.params.id));
    // Bundles are made from other stock, never stocked themselves.
    db.prepare("UPDATE products SET track_stock = 0 WHERE id = ? AND kind = 'bundle'").run(req.params.id);
    setDepartments(Number(req.params.id), req.body.departments);
    setSeasons(Number(req.params.id), req.body.seasons);
    if ('code' in req.body) setCode(Number(req.params.id), req.body.code);
    saveOptions(Number(req.params.id), variations, addons);
  });
  return productById(req.params.id);
};
export const getDepartments = () => db.prepare('SELECT * FROM departments ORDER BY sort, name').all();
export const postDepartments = req => {
  const name = String(req.body.name || '').trim();
  need(name, 'Name is required');
  const sort = db.prepare('SELECT COALESCE(MAX(sort),0) + 1 AS n FROM departments').get().n;
  const r = db.prepare('INSERT INTO departments (name, sort) VALUES (?, ?)').run(name, sort);
  return db.prepare('SELECT * FROM departments WHERE id = ?').get(r.lastInsertRowid);
};
export const putDepartmentsById = req => {
  const name = String(req.body.name || '').trim();
  need(name, 'Name is required');
  db.prepare('UPDATE departments SET name = ? WHERE id = ?').run(name, req.params.id);
  return db.prepare('SELECT * FROM departments WHERE id = ?').get(req.params.id);
};
export const deleteDepartmentsById = req => {
  db.prepare('DELETE FROM departments WHERE id = ?').run(req.params.id);
  return { ok: true };
};
