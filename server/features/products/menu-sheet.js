// Products: the business rules. See README.md.
import { db, tx } from '../../db.js';
import { need, tooBig } from '../../lib/http.js';
import { round2 } from '../../lib/money.js';
import { cleanText } from '../../lib/text.js';
import { readFirstSheet, xlsxBook, xlsxSheet } from '../../lib/xlsx.js';
import { FOOD_TYPES, cleanOptions, gstRateOrNull, optionProblems, productOptions, productRows, saveOptions, setCode } from './service.js';

export const MENU_SHEET = [
  ['code', 'Serial number *'],
  ['name', 'Item name *'],
  ['category', 'Category *'],
  ['food', 'Food type *'],
  ['has_var', 'Has variation? *'],
  ['base', 'Base price (₹)'],
  ...[1, 2, 3, 4].flatMap(i => [
    [`v${i}`, `Variation ${i}`],
    [`v${i}p`, `Variation ${i} price (₹)`],
  ]),
  ['has_add', 'Has add-ons? *'],
  ...[1, 2, 3, 4, 5].flatMap(i => [
    [`a${i}`, `Add-on ${i}`],
    [`a${i}p`, `Add-on ${i} price (₹)`],
  ]),
  ['sold', 'Sold by'],
  ['gst', 'GST %'],
];
export function menuBook() {
  const head = MENU_SHEET.map(([, label]) => ({ v: label, style: 1 }));
  const rows = productRows("WHERE p.kind <> 'bundle'").map(p => {
    const row = {
      code: p.code,
      name: p.name,
      category: p.category,
      food: p.food_type,
      has_var: p.variations.length ? 'Yes' : 'No',
      base: p.variations.length ? null : p.base_price,
      has_add: p.addons.length ? 'Yes' : 'No',
      sold: p.by_weight ? 'Weight' : 'Piece',
      gst: p.gst_rate,
    };
    p.variations.forEach((o, i) => {
      row[`v${i + 1}`] = o.name;
      row[`v${i + 1}p`] = o.price;
    });
    p.addons.forEach((o, i) => {
      row[`a${i + 1}`] = o.name;
      row[`a${i + 1}p`] = o.price;
    });
    return MENU_SHEET.map(([k]) => (row[k] == null || row[k] === '' ? null : { v: row[k], num: typeof row[k] === 'number' }));
  });
  const help = [
    ['This is your menu as it stands today. Change it and upload it under Menu, Products.'],
    ['A serial number already on the menu updates that item. A new one adds an item. Nothing is deleted, and stock never changes.'],
    ['Base price is only for items without variations. Each variation holds its full selling price. A blank GST % keeps what the item has now.'],
  ].map(r => r.map(v => ({ v })));
  return xlsxBook([
    { name: 'Menu', xml: xlsxSheet([head, ...rows], { freeze: 1 }) },
    { name: 'Read me', xml: xlsxSheet(help) },
  ]);
}
export function menuImport(file, apply) {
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
    at = Object.fromEntries(MENU_SHEET.map(([k, label]) => [k, headers.indexOf(norm(label))]));
  const missing = MENU_SHEET.find(([k]) => !['sold', 'gst'].includes(k) && at[k] < 0);
  need(!missing, `This file is not the menu format. Missing column: ${missing?.[1].replace(' *', '')}. Download the format and use its headers`);
  const options = productOptions(),
    byCode = db.prepare('SELECT * FROM products WHERE code = ?'),
    byName = db.prepare('SELECT * FROM products WHERE lower(name) = lower(?)');
  const sameCategory = new Map(
    db
      .prepare('SELECT DISTINCT category FROM products ORDER BY category')
      .all()
      .map(c => [c.category.toLowerCase(), c]),
  );
  const errors = [],
    added = [],
    changed = [],
    parsed = [],
    codes = new Map(),
    names = new Map();
  let unchanged = 0;
  const rowsIn = sheet.slice(1).filter(({ row, cells }) => {
    const val = k => (at[k] >= 0 ? (cells[at[k]] ?? '') : '');
    if (row === 2 && !/^\d+(\.0+)?$/.test(val('code'))) return false; // the pale notes row under the headings
    return MENU_SHEET.some(([k]) => val(k) !== ''); // a row with only the Check column is empty
  });
  need(rowsIn.length, 'There are no items under the headers');
  need(rowsIn.length <= 2000, 'That is more than 2000 rows');
  for (const { row, cells } of rowsIn) {
    const val = k => (at[k] >= 0 ? (cells[at[k]] ?? '') : '');
    const name = cleanText(val('name'), 120),
      problems = [];
    const yesNo = (k, label) => {
      const v = val(k).toLowerCase();
      if (v !== 'yes' && v !== 'no') problems.push(`${label} must be Yes or No`);
      return v === 'yes';
    };
    const code = Number(val('code'));
    if (!Number.isInteger(code) || code < 1 || code > 999999) problems.push('Serial number must be a whole number');
    else if (codes.has(code)) problems.push(`Serial number ${code} is also on row ${codes.get(code)}`);
    else codes.set(code, row);
    if (!name) problems.push('Enter the item name');
    else if (names.has(name.toLowerCase())) problems.push(`${name} is also on row ${names.get(name.toLowerCase())}`);
    else names.set(name.toLowerCase(), row);
    // "cake slices" joins an existing "Cake Slices" instead of making a second tab on the till.
    const typedCategory = cleanText(val('category'), 60),
      category = sameCategory.get(typedCategory.toLowerCase())?.category || typedCategory;
    if (!category) problems.push('Enter the category');
    const hasVar = yesNo('has_var', 'Has variation?'),
      hasAdd = yesNo('has_add', 'Has add-ons?');
    const collect = (prefix, count, what, on) => {
      const typed = [];
      for (let i = 1; i <= count; i++)
        if (val(`${prefix}${i}`) !== '' || val(`${prefix}${i}p`) !== '') typed.push({ name: val(`${prefix}${i}`), price: val(`${prefix}${i}p`) });
      if (on && !typed.length) problems.push(`Enter the ${what}s, or choose No`);
      if (!on && typed.length) problems.push(`Clear the ${what}s, or choose Yes`);
      try {
        return on ? cleanOptions(typed, what, count) : [];
      } catch (e) {
        problems.push(e.message);
        return [];
      }
    };
    const variations = collect('v', 4, 'variation', hasVar),
      addons = collect('a', 5, 'add-on', hasAdd);
    const baseText = val('base'),
      base = Number(baseText);
    if (hasVar && baseText !== '') problems.push('Clear the base price: the variations have the prices');
    if (!hasVar && (baseText === '' || !(base >= 0))) problems.push('Enter the base price');
    const old = Number.isInteger(code) ? byCode.get(code) : null,
      sameName = name ? byName.get(name) : null;
    // An item from before food types can stay blank, so the owner can change prices on the current menu without labelling everything first.
    const food = FOOD_TYPES.find(f => f.toLowerCase() === val('food').toLowerCase()) || null;
    if (!food && !(old && !old.food_type && !val('food'))) problems.push(`Food type must be ${FOOD_TYPES.join(', ')}`);
    if (old?.kind === 'bundle') problems.push(`${old.name} is a bundle and can't be uploaded`);
    if (sameName && sameName.id !== old?.id) problems.push(`There is already an item called ${sameName.name}, serial number ${sameName.code}`);
    const soldText = val('sold').toLowerCase();
    if (soldText && !['piece', 'weight'].includes(soldText)) problems.push('Sold by must be Piece or Weight');
    const by_weight = soldText ? (soldText === 'weight' ? 1 : 0) : old?.by_weight || 0;
    let gst = old ? old.gst_rate : null;
    if (val('gst') !== '') {
      try {
        gst = gstRateOrNull(val('gst').replace('%', '').trim());
      } catch (e) {
        problems.push(e.message);
      }
    }
    problems.push(...optionProblems(old, { by_weight, wholesale_only: old?.wholesale_only }, variations, addons));
    for (const message of problems) errors.push({ row, item: name, message });
    const price = hasVar ? (variations.length ? Math.min(...variations.map(o => o.price)) : 0) : round2(base);
    parsed.push({ row, code, name, category, food, price, by_weight, gst, variations, addons, old });
  }
  for (const p of parsed) {
    if (!p.old) {
      added.push({ row: p.row, name: p.name });
      continue;
    }
    const now = o => JSON.stringify([o.name, o.category, o.price, o.food, o.by_weight, o.gst, o.variations, o.addons]);
    const had = {
      name: p.old.name,
      category: p.old.category,
      price: p.old.price,
      food: p.old.food_type,
      by_weight: p.old.by_weight,
      gst: p.old.gst_rate,
      variations: options.variations.get(p.old.id) || [],
      addons: options.addons.get(p.old.id) || [],
    };
    if (now(had) === now(p)) unchanged++;
    else changed.push({ row: p.row, name: p.name });
  }
  const summary = { added, changed, unchanged, errors };
  if (!apply) return summary;
  need(!errors.length, 'Fix the errors in the file first');
  tx(() => {
    for (const p of parsed) {
      let id = p.old?.id;
      if (id)
        db.prepare('UPDATE products SET name = ?, category = ?, price = ?, food_type = ?, by_weight = ?, gst_rate = ? WHERE id = ?').run(
          p.name,
          p.category,
          p.price,
          p.food,
          p.by_weight,
          p.gst,
          id,
        );
      else {
        id = Number(
          db
            .prepare('INSERT INTO products (name, category, price, food_type, by_weight, gst_rate, track_stock) VALUES (?, ?, ?, ?, ?, ?, 0)')
            .run(p.name, p.category, p.price, p.food, p.by_weight, p.gst).lastInsertRowid,
        );
        setCode(id, p.code);
      }
      saveOptions(id, p.variations, p.addons);
    }
  });
  return { ...summary, saved: true };
}
