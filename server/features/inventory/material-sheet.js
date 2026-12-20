// Stores and purchasing: the business rules. See README.md.
import { db, tx } from '../../db.js';
import { need, tooBig } from '../../lib/http.js';
import { r3, r4 } from '../../lib/money.js';
import { cleanText } from '../../lib/text.js';
import { readFirstSheet, xlsxBook, xlsxSheet } from '../../lib/xlsx.js';
import { requestContext } from '../../platform/context.js';
import { matRow, updateMaterial } from './data.js';
import { UNITS, materialFields, materialInUse, moveMaterial, saveMaterial } from './service.js';

// R65: the raw material sheet. The headers are the format; the code ties a row back to an item, so its name can be corrected.
export const MATERIAL_SHEET = [
  ['code', 'Item code (blank for a new item)'],
  ['brand', 'Brand'],
  ['item', 'Item name'],
  ['category', 'Category'],
  ['unit', 'Stock unit'],
  ['purchase_unit', 'Purchase unit'],
  ['units_per_purchase', 'Stock units in one purchase unit'],
  ['supplier1', 'Approved supplier 1'],
  ['supplier2', 'Approved supplier 2'],
  ['min_level', 'Minimum stock level'],
  ['danger_level', 'Danger level'],
  ['gst_rate', 'GST %'],
  ['hsn', 'HSN'],
  ['opening', 'Opening stock (new items only)'],
  ['cost', 'Opening price per stock unit (new items only)'],
  ['average', 'Average price (not uploaded)'],
];
export const NUM_COLS = new Set(['code', 'units_per_purchase', 'min_level', 'danger_level', 'gst_rate', 'opening', 'cost', 'average']);
export function sendMaterialBook(res, title, mats) {
  const head = MATERIAL_SHEET.map(([, label]) => ({ v: label, style: 1 }));
  const rows = mats
    .map(m => ({ ...m, code: m.id, item: m.item || m.name, average: m.cost, opening: '', cost: '' }))
    .map(m => MATERIAL_SHEET.map(([k]) => (m[k] === '' || m[k] == null ? null : { v: m[k], num: NUM_COLS.has(k) })));
  const help = [
    ['How to fill this in'],
    ['Fill one row per raw material on the first sheet, keep the column headers as they are, and upload the file under Raw materials.'],
    ['Nothing saves until the preview shows no errors and you confirm.'],
    [],
    ['Column', 'What to enter', 'Example'],
    ['Brand', 'The brand. Use "No brand" for loose items such as vegetables', 'Amul'],
    ['Item name', 'The item without the brand', 'Butter 500 g'],
    ['Category', 'Your own groups', 'Dairy'],
    ['Stock unit', `The small unit used in the store. One of ${UNITS.join(', ')}`, 'pcs'],
    ['Purchase unit', 'The unit you buy in, from the same list', 'box'],
    ['Stock units in one purchase unit', '1 box = 50 pcs is entered as 50. Enter 1 if the two units are the same', '50'],
    ['Approved supplier 1', 'Required. Use "Local market" for market buying. A new name is created as a new supplier for the owner to confirm', 'Sharma Dairy'],
    ['Approved supplier 2', 'Optional backup', ''],
    ['Minimum stock level', 'In stock units. Below this it is time to order', '100'],
    ['Danger level', "In stock units. About to run out. Can't be above the minimum", '20'],
    ['GST %, HSN', 'Used on purchase bills', '12'],
    ['Opening stock and price', 'New items only, once. In stock units. After that stock changes only through bills, counts and the audit', '60'],
    ['Average price', 'Calculated from bills. Shown for reference and ignored on upload', ''],
  ].map(r => r.map((v, i) => ({ v, style: i === 0 && r.length > 1 ? 1 : 0 })));
  const book = xlsxBook([
    { name: 'Raw materials', xml: xlsxSheet([head, ...rows], { freeze: 1 }) },
    { name: 'Instructions', xml: xlsxSheet(help) },
  ]);
  res
    .set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${title.replace(/[^\w-]+/g, '_')}.xlsx"`,
    })
    .send(book);
}
export function materialImport(file, apply, by) {
  need(typeof file === 'string' && file, 'Choose the Excel file');
  const buf = Buffer.from(file, 'base64');
  tooBig(buf, 'import', 'The Excel file');
  let sheet;
  try {
    sheet = readFirstSheet(buf);
  } catch {
    need(false, 'That file could not be read. Save it as an Excel workbook (.xlsx) and try again');
  }
  need(sheet.length, 'The first sheet is empty');
  const norm = s =>
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9%]+/g, '');
  const headers = sheet[0].cells.map(norm),
    at = Object.fromEntries(MATERIAL_SHEET.map(([k, label]) => [k, headers.indexOf(norm(label))]));
  const required = MATERIAL_SHEET.filter(([k]) => !['code', 'supplier2', 'gst_rate', 'hsn', 'opening', 'cost', 'average'].includes(k)).filter(
    ([k]) => at[k] < 0,
  );
  need(!required.length, `This file is not the raw material format. Missing column: ${required[0]?.[1]}. Download the format and use its headers`);
  const rowsIn = sheet.slice(1);
  need(rowsIn.length <= 5000, 'That is more than 5000 rows');
  const suppliers = new Map(
    db
      .prepare('SELECT id, name FROM suppliers WHERE active = 1')
      .all()
      .map(s => [s.name.toLowerCase(), s]),
  );
  const fresh = new Map(),
    errors = [],
    added = [],
    changed = [],
    seen = new Map();
  let same = 0;
  const parsed = [];
  for (const { row, cells } of rowsIn) {
    const val = k => (at[k] >= 0 ? (cells[at[k]] ?? '') : '');
    const sup = k => {
      const name = cleanText(val(k), 80);
      if (!name) return { id: null };
      const s = suppliers.get(name.toLowerCase());
      if (s) return { id: s.id };
      fresh.set(name.toLowerCase(), name);
      return { name };
    };
    const s1 = sup('supplier1'),
      s2 = sup('supplier2');
    const { problems, fields } = materialFields({
      brand: val('brand'),
      item: val('item'),
      category: val('category'),
      unit: val('unit'),
      purchase_unit: val('purchase_unit'),
      units_per_purchase: val('units_per_purchase'),
      min_level: val('min_level'),
      danger_level: val('danger_level'),
      gst_rate: val('gst_rate'),
      hsn: val('hsn'),
      supplier1_id: s1.id,
      supplier1_new: !!s1.name,
      supplier2_id: s2.id,
      old_unit: val('code') ? matRow(val('code'))?.unit : undefined,
    });
    if (s1.name && s1.name.toLowerCase() === s2.name?.toLowerCase()) problems.push('Approved supplier 1 and 2 must be different');
    const code = val('code');
    let old = null;
    if (code) {
      old = matRow(code);
      if (!old) problems.push(`No item has the code ${code}`);
      else if (old.kind !== 'raw') problems.push(`${old.name} is a semi-finished item and can't be uploaded`);
    }
    const byName = db.prepare('SELECT * FROM materials WHERE lower(name) = lower(?)').get(fields.name);
    if (old && byName && byName.id !== old.id) problems.push(`There is already an item called ${fields.name}`);
    if (!old && byName) {
      if (byName.kind === 'raw') old = byName;
      else problems.push(`${fields.name} is a semi-finished item and can't be uploaded`);
    }
    if (old && fields.unit !== old.unit && materialInUse(old.id))
      problems.push(`The stock unit of ${old.name} is locked, because it already has stock entries`);
    const opening = val('opening') === '' ? 0 : Number(val('opening')),
      cost = val('cost') === '' ? 0 : Number(val('cost'));
    if (!(opening >= 0)) problems.push('Opening stock must be a number');
    if (!(cost >= 0)) problems.push('Opening price must be a number');
    if (old && (opening || cost)) problems.push(`${old.name} already exists, so its stock and average price can't be changed by an upload`);
    const key = fields.name.toLowerCase();
    if (fields.item && seen.has(key)) problems.push(`${fields.name} is also on row ${seen.get(key)}`);
    seen.set(key, row);
    for (const message of problems) errors.push({ row, item: fields.name, message });
    parsed.push({ row, fields, old, s1, s2, opening, cost });
  }
  need(parsed.length, 'There are no items under the headers');
  for (const p of parsed) {
    if (!p.old) {
      added.push({ row: p.row, name: p.fields.name });
      continue;
    }
    const fieldsSame =
      ['name', 'category', 'unit', 'purchase_unit', 'units_per_purchase', 'min_level', 'danger_level', 'gst_rate', 'hsn', 'brand', 'item'].every(
        k => (p.fields[k] ?? null) === (p.old[k] ?? null),
      ) &&
      !p.s1.name &&
      !p.s2.name &&
      p.fields.supplier1_id === p.old.supplier1_id &&
      p.fields.supplier2_id === p.old.supplier2_id;
    if (fieldsSame) same++;
    else changed.push({ row: p.row, name: p.fields.name });
  }
  const summary = { added, changed, unchanged: same, new_suppliers: [...fresh.values()], errors };
  if (!apply) return summary;
  need(!errors.length, 'Fix the errors in the file first');
  tx(() => {
    const ids = new Map();
    for (const [key, name] of fresh) ids.set(key, Number(db.prepare('INSERT INTO suppliers (name, confirmed) VALUES (?, 0)').run(name).lastInsertRowid));
    for (const p of parsed) {
      const f = { ...p.fields };
      if (p.s1.name) f.supplier1_id = ids.get(p.s1.name.toLowerCase());
      if (p.s2.name) f.supplier2_id = ids.get(p.s2.name.toLowerCase());
      if (p.old) {
        updateMaterial(p.old.id, { ...f, active: p.old.active });
        continue;
      }
      const mid = saveMaterial(f, r4(p.cost));
      if (p.opening) moveMaterial(mid, requestContext().outletId, r3(p.opening), 'opening', { rate: r4(p.cost), by, note: 'Opening stock, Excel upload' });
    }
  });
  return { ...summary, saved: true };
}
