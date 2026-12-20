// Stores and purchasing: the business rules. See README.md.
import { db, tx } from '../../db.js';
import { need } from '../../lib/http.js';
import { r3, r4 } from '../../lib/money.js';
import { cleanText } from '../../lib/text.js';
import { requestContext } from '../../platform/context.js';
import { gstRateOrNull } from '../products/service.js';
import { componentLines } from '../products/taxes.js';
import { matRow, materialView, updateMaterial } from './data.js';
import { materialImport, sendMaterialBook } from './material-sheet.js';

export const matQty = (id, outlet) => db.prepare('SELECT qty FROM material_stock WHERE material_id = ? AND outlet_id = ?').get(id, outlet)?.qty || 0;
export function moveMaterial(materialId, outlet, qty, kind, { rate = null, refType = null, refId = null, orderId = null, by = null, note = null } = {}) {
  qty = r3(qty);
  if (!qty) return;
  const m = matRow(materialId);
  if (!m) return;
  db.prepare(
    'INSERT INTO material_stock (material_id, outlet_id, qty) VALUES (?, ?, ?) ON CONFLICT(material_id, outlet_id) DO UPDATE SET qty = ROUND(qty + excluded.qty, 3)',
  ).run(materialId, outlet, qty);
  db.prepare(
    'INSERT INTO material_moves (material_id, outlet_id, kind, qty, rate, ref_type, ref_id, order_id, note, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)',
  ).run(materialId, outlet, kind, qty, r4(rate ?? m.cost), refType, refId, orderId, note, by);
}
// New stock at a price moves the average: (value held + value in) / (qty held + qty in), across all outlets.
export function averageIn(materialId, qty, rate) {
  const m = matRow(materialId);
  const held = Math.max(0, db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM material_stock WHERE material_id = ?').get(materialId).q);
  const cost = held + qty > 0 ? r4((held * m.cost + qty * rate) / (held + qty)) : r4(rate);
  db.prepare('UPDATE materials SET cost = ? WHERE id = ?').run(cost, materialId);
}
export const recipeOf = where => {
  const r = db.prepare(`SELECT * FROM recipes WHERE ${where}`).get();
  if (!r) return null;
  r.items = db
    .prepare('SELECT ri.*, m.name, m.unit, m.cost FROM recipe_items ri JOIN materials m ON m.id = ri.material_id WHERE ri.recipe_id = ? ORDER BY m.name')
    .all(r.id);
  r.cost = r4(r.items.reduce((a, i) => a + i.qty * i.cost, 0) / (r.yield_qty || 1));
  return r;
};
export const productRecipe = pid => recipeOf(`product_id = ${Number(pid)}`);
export const materialRecipe = mid => recipeOf(`material_id = ${Number(mid)}`);
// Use up recipes for sold or baked items. tracked: true for stocked items (at baking), false for made-to-order ones (at sale).
// sign −1 puts the materials back (a cancelled bill). kind 'waste' records them as wasted (R43).
export function consumeRecipes(
  lines,
  { orderId = null, outlet = requestContext().outletId, by = null, sign = 1, tracked = false, note = null, kind = 'consume' } = {},
) {
  for (const c of componentLines(lines)) {
    const p = db.prepare('SELECT name, track_stock FROM products WHERE id = ?').get(c.product_id);
    if (!p || !!p.track_stock !== tracked) continue;
    const r = productRecipe(c.product_id);
    if (!r) continue;
    for (const i of r.items) {
      moveMaterial(i.material_id, outlet, (-sign * i.qty * c.qty) / (r.yield_qty || 1), kind, {
        orderId,
        by,
        refType: orderId ? 'order' : 'production',
        refId: c.product_id,
        note: note ? `${note}: ${p.name}` : p.name,
      });
    }
  }
}
export const UNITS = ['kg', 'g', 'l', 'ml', 'pcs', 'pack', 'box', 'dozen', 'tray', 'bag', 'carton', 'bottle', 'tin'];
export const NO_BRAND = 'No brand';
// R61: the master record of a material. Gives back the clean fields and every problem found, so the Excel upload can list them all.
export function materialFields(b) {
  const problems = [],
    kind = b.kind === 'semi' ? 'semi' : 'raw',
    active = b.active === false || b.active === 0 ? 0 : 1;
  const brand = cleanText(b.brand, 40),
    item = cleanText(b.item ?? b.name, 80);
  if (!item) problems.push('Name the item');
  const strict = kind === 'raw' && active; // an item being retired need not be completed first
  if (strict && !brand) problems.push(`Enter the brand, or "${NO_BRAND}" for a loose item`);
  const unit = String(b.unit || '')
      .trim()
      .toLowerCase(),
    purchaseUnit = String(b.purchase_unit || '')
      .trim()
      .toLowerCase();
  if (!UNITS.includes(unit) && unit !== b.old_unit) problems.push(`Stock unit must be one of ${UNITS.join(', ')}`);
  if (strict && !UNITS.includes(purchaseUnit) && purchaseUnit !== unit) problems.push(`Purchase unit must be one of ${UNITS.join(', ')}`);
  const factor = b.units_per_purchase === '' || b.units_per_purchase == null ? (purchaseUnit && purchaseUnit === unit ? 1 : NaN) : Number(b.units_per_purchase);
  if (strict && !(factor > 0)) problems.push('Enter how many stock units are in one purchase unit');
  if (strict && purchaseUnit === unit && factor !== 1) problems.push('The two units are the same, so one purchase unit must equal 1 stock unit');
  const category = cleanText(b.category, 60);
  if (strict && !category) problems.push('Enter the category');
  const num = (v, label) => {
    const n = v === '' || v == null ? NaN : Number(v);
    if (strict && !(n >= 0)) problems.push(`Enter the ${label}`);
    return n >= 0 ? n : 0;
  };
  const min_level = num(b.min_level, 'minimum stock level'),
    danger_level = kind === 'raw' ? num(b.danger_level, 'danger level') : 0;
  if (strict && danger_level > min_level) problems.push("The danger level can't be higher than the minimum stock level");
  const supplier1_id = Number(b.supplier1_id) || null,
    supplier2_id = Number(b.supplier2_id) || null;
  if (strict && !supplier1_id && !b.supplier1_new) problems.push('Choose approved supplier 1');
  if (supplier1_id && supplier1_id === supplier2_id) problems.push('Approved supplier 1 and 2 must be different');
  for (const id of [supplier1_id, supplier2_id])
    if (id && !db.prepare('SELECT 1 FROM suppliers WHERE id = ? AND active = 1').get(id)) problems.push('That supplier is not in use');
  let gst_rate = null;
  try {
    gst_rate = gstRateOrNull(b.gst_rate);
  } catch (e) {
    problems.push(e.message);
  }
  const name = brand && brand.toLowerCase() !== NO_BRAND.toLowerCase() ? `${brand} ${item}`.slice(0, 120) : item;
  return {
    problems,
    fields: {
      name,
      brand: brand || null,
      item: item || null,
      unit,
      purchase_unit: purchaseUnit || null,
      units_per_purchase: factor > 0 ? factor : 1,
      category: category || 'General',
      kind,
      min_level,
      danger_level,
      supplier1_id,
      supplier2_id,
      gst_rate,
      hsn: cleanText(b.hsn, 8) || null,
      active,
    },
  };
}
export function materialBody(b) {
  const { problems, fields } = materialFields(b);
  need(!problems.length, problems[0]);
  return fields;
}
export const MATERIAL_COLS = [
  'name',
  'brand',
  'item',
  'unit',
  'purchase_unit',
  'units_per_purchase',
  'category',
  'kind',
  'min_level',
  'danger_level',
  'supplier1_id',
  'supplier2_id',
  'gst_rate',
  'hsn',
  'active',
];
export const saveMaterial = (f, cost) =>
  Number(
    db
      .prepare(`INSERT INTO materials (${MATERIAL_COLS.join(', ')}, cost) VALUES (${MATERIAL_COLS.map(() => '?').join(',')},?)`)
      .run(...MATERIAL_COLS.map(k => f[k]), cost).lastInsertRowid,
  );
export const materialInUse = id =>
  !!db
    .prepare(
      `SELECT 1 WHERE EXISTS (SELECT 1 FROM material_moves WHERE material_id = ?1) OR EXISTS (SELECT 1 FROM purchase_items WHERE material_id = ?1)
  OR EXISTS (SELECT 1 FROM po_items WHERE material_id = ?1) OR EXISTS (SELECT 1 FROM recipe_items WHERE material_id = ?1)`,
    )
    .get(id);
export const lastRate = id =>
  db
    .prepare(
      "SELECT pi.rate FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id WHERE pi.material_id = ? AND p.kind = 'purchase' AND p.void = 0 ORDER BY p.id DESC, pi.id DESC LIMIT 1",
    )
    .get(id)?.rate ?? null;
export const getInvMaterials = () => materialView(requestContext().outletId);
export const postInvMaterials = req => {
  const m = materialBody(req.body || {});
  need(!db.prepare('SELECT 1 FROM materials WHERE lower(name) = lower(?)').get(m.name), `There is already a material called ${m.name}`);
  const cost = Math.max(0, r4(req.body.cost || 0)),
    opening = Math.max(0, r3(req.body.opening || 0));
  const id = tx(() => {
    const mid = saveMaterial(m, cost);
    if (opening) moveMaterial(mid, requestContext().outletId, opening, 'opening', { rate: cost, by: req.user.name, note: 'Opening stock' });
    return mid;
  });
  return matRow(id);
};
export const putInvMaterialsById = req => {
  const old = matRow(req.params.id);
  need(old, 'Material not found');
  const m = materialBody({ ...req.body, old_unit: old.unit }); // an item from before the unit list keeps its own unit
  need(!db.prepare('SELECT 1 FROM materials WHERE lower(name) = lower(?) AND id != ?').get(m.name, old.id), `There is already a material called ${m.name}`);
  need(m.unit === old.unit || !materialInUse(old.id), `The stock unit of ${old.name} is locked, because it already has stock entries`); // R61
  updateMaterial(old.id, m);
  return matRow(old.id);
};
export const getInvMaterialsTemplateXlsx = (req, res) => {
  try {
    sendMaterialBook(res, 'Raw materials format', []);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};
export const getInvMaterialsExportXlsx = (req, res) => {
  try {
    sendMaterialBook(
      res,
      'Raw materials',
      materialView(requestContext().outletId).filter(m => m.kind === 'raw'),
    );
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};
export const postInvMaterialsImportPreview = req => materialImport(req.body?.file, false, req.user.name);
export const postInvMaterialsImportConfirm = req => materialImport(req.body?.file, true, req.user.name);
export const getInvMaterialsByIdMoves = req =>
  db
    .prepare(
      `SELECT mm.*, o.name AS outlet FROM material_moves mm LEFT JOIN outlets o ON o.id = mm.outlet_id
  WHERE mm.material_id = ? ORDER BY mm.id DESC LIMIT 300`,
    )
    .all(req.params.id);
export const getInvRecipes = () => {
  const rows = db
    .prepare(
      `SELECT r.id, r.product_id, r.material_id, p.name AS product, p.price, p.gst_rate, m.name AS material FROM recipes r
    LEFT JOIN products p ON p.id = r.product_id LEFT JOIN materials m ON m.id = r.material_id ORDER BY COALESCE(p.name, m.name)`,
    )
    .all();
  return rows.map(r => ({ ...r, ...recipeOf(`id = ${r.id}`) }));
};
export const putInvRecipes = req => {
  const b = req.body || {};
  const productId = Number(b.product_id) || null,
    materialId = Number(b.material_id) || null;
  need(!!productId !== !!materialId, 'A recipe is for one product or one semi-finished material');
  if (productId) need(db.prepare('SELECT 1 FROM products WHERE id = ?').get(productId), 'Unknown product');
  if (materialId) need(matRow(materialId)?.kind === 'semi', 'Only semi-finished materials have recipes');
  const items = (Array.isArray(b.items) ? b.items : []).map(i => ({ material_id: Number(i.material_id), qty: r4(i.qty) })).filter(i => i.qty > 0);
  need(items.length, 'Add at least one material');
  for (const i of items) {
    need(matRow(i.material_id), 'Unknown material');
    need(i.material_id !== materialId, "A material can't be made from itself");
  }
  need(new Set(items.map(i => i.material_id)).size === items.length, 'Each material once, please');
  const yieldQty = Math.max(0.001, r3(b.yield_qty || 1));
  return tx(() => {
    const ex = db.prepare(`SELECT id FROM recipes WHERE ${productId ? 'product_id' : 'material_id'} = ?`).get(productId || materialId);
    const id = ex ? ex.id : Number(db.prepare('INSERT INTO recipes (product_id, material_id) VALUES (?, ?)').run(productId, materialId).lastInsertRowid);
    db.prepare('UPDATE recipes SET yield_qty = ?, notes = ? WHERE id = ?').run(productId ? 1 : yieldQty, cleanText(b.notes, 300) || null, id);
    db.prepare('DELETE FROM recipe_items WHERE recipe_id = ?').run(id);
    const ins = db.prepare('INSERT INTO recipe_items (recipe_id, material_id, qty) VALUES (?, ?, ?)');
    for (const i of items) ins.run(id, i.material_id, i.qty);
    return recipeOf(`id = ${id}`);
  });
};
export const deleteInvRecipesById = req => {
  db.prepare('DELETE FROM recipes WHERE id = ?').run(req.params.id);
  return { ok: true };
};
// Stock: count (sets the quantity here), waste (out, with a reason) or adjust (in or out).
export function stockEntry(e, by) {
  const m = matRow(e.material_id);
  need(m, 'Unknown material');
  const kind = ['count', 'waste', 'adjust'].includes(e.kind) ? e.kind : 'count';
  const qty = r3(e.qty);
  const note = cleanText(e.note, 200) || null;
  if (kind === 'count') {
    need(qty >= 0, 'A count can’t be negative');
    const before = r3(matQty(m.id, requestContext().outletId));
    moveMaterial(m.id, requestContext().outletId, qty - before, 'count', {
      by,
      refType: 'count',
      note: `System ${before} ${m.unit}, counted ${qty}${note ? ` · ${note}` : ''}`,
    });
  } else if (kind === 'waste') {
    need(qty > 0, 'Enter how much was wasted');
    need(note, 'Say why it was wasted');
    moveMaterial(m.id, requestContext().outletId, -qty, 'waste', { by, note });
  } else {
    need(qty !== 0, 'Enter how much to add (or take off, with a minus)');
    need(note, 'Say why the stock is adjusted');
    moveMaterial(m.id, requestContext().outletId, qty, 'adjust', { by, note });
  }
}
export const postInvStock = req => {
  tx(() => stockEntry(req.body || {}, req.user.name));
  return matRow(req.body.material_id);
};
export const postInvStockBulk = req => {
  const list = Array.isArray(req.body?.entries) ? req.body.entries : [];
  need(list.length, 'Nothing to save');
  tx(() => {
    for (const e of list) stockEntry(e, req.user.name);
  });
  return { ok: true, count: list.length };
};
export const postInvProduction = req => {
  const m = matRow(req.body.material_id);
  need(m?.kind === 'semi', 'Choose a semi-finished material');
  const r = materialRecipe(m.id);
  need(r, `${m.name} has no recipe yet`);
  const qty = r3(req.body.qty);
  need(qty > 0, 'Enter how much was made');
  tx(() => {
    const factor = qty / (r.yield_qty || 1);
    for (const i of r.items)
      moveMaterial(i.material_id, requestContext().outletId, -i.qty * factor, 'consume', {
        by: req.user.name,
        refType: 'production',
        refId: m.id,
        note: `Made ${m.name}`,
      });
    averageIn(m.id, qty, r.cost);
    moveMaterial(m.id, requestContext().outletId, qty, 'produce', {
      rate: r.cost,
      by: req.user.name,
      refType: 'production',
      note: cleanText(req.body.note, 200) || null,
    });
  });
  return matRow(m.id);
};
export { supplierIsLocal } from './data.js';
