// Stores and purchasing: single queries. See README.md.
import { db } from '../../db.js';
import { r3, round2 } from '../../lib/money.js';
import { MATERIAL_COLS, lastRate, materialInUse } from './service.js';

// Materials are kept per outlet and valued at their weighted-average purchase price. Selling a made-to-order item uses up its
// recipe at once; a stocked item uses its recipe when it is baked (production), since that's when the materials go in.
export const matRow = id => db.prepare('SELECT * FROM materials WHERE id = ?').get(Number(id));
export const updateMaterial = (id, f) =>
  db.prepare(`UPDATE materials SET ${MATERIAL_COLS.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...MATERIAL_COLS.map(k => f[k]), id);
export const materialView = outlet =>
  db
    .prepare(
      `SELECT m.*, COALESCE((SELECT qty FROM material_stock WHERE material_id = m.id AND outlet_id = ?), 0) AS qty,
    COALESCE((SELECT SUM(qty) FROM material_stock WHERE material_id = m.id), 0) AS qty_all,
    EXISTS (SELECT 1 FROM recipes WHERE material_id = m.id) AS has_recipe, s1.name AS supplier1, s2.name AS supplier2
  FROM materials m LEFT JOIN suppliers s1 ON s1.id = m.supplier1_id LEFT JOIN suppliers s2 ON s2.id = m.supplier2_id
  ORDER BY m.active DESC, m.category, m.name`,
    )
    .all(outlet)
    .map(m => ({
      ...m,
      qty: r3(m.qty),
      qty_all: r3(m.qty_all),
      value: round2(m.qty * m.cost),
      last_rate: lastRate(m.id),
      locked: materialInUse(m.id),
      details_missing: m.kind === 'raw' && !!m.active && !(m.brand && m.item && m.purchase_unit && m.supplier1_id),
    }));
export const supplierIsLocal = id => db.prepare('SELECT is_local FROM suppliers WHERE id = ?').get(id)?.is_local;
