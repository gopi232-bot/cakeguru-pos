// One test per rule in docs/business-rules.md, against a synthetic SQLite file and the real API.
// A test marked `todo` names a gap in part 3 of that document: it shows up in the report but does not fail the build.
// When the gap is built, remove the `todo` so the rule stays protected.
import assert from 'node:assert/strict';
import test from 'node:test';
import { OWNER, PARVATI, PREM, RAVI, as, base, db, financeOnDash, inDays } from './helpers/rules.mjs';
import { clientCode } from './helpers/client.mjs';

// ---------- Stores and purchasing ----------
let rawSerial = 0;
const rawItem = (extra = {}) => ({
  brand: 'Testco',
  item: `Butter ${++rawSerial}`,
  category: 'Dairy',
  unit: 'pcs',
  purchase_unit: 'box',
  units_per_purchase: 50,
  min_level: 100,
  danger_level: 20,
  gst_rate: 12,
  ...extra,
});
const newSupplier = async (name, confirm = true) => {
  const s = await (await as(PARVATI)).ok('POST', '/api/inv/suppliers', { name });
  assert.equal(s.confirmed, 0, 'a new supplier starts unconfirmed');
  if (confirm) await (await as(OWNER)).ok('POST', `/api/inv/suppliers/${s.id}/owner`, { confirmed: true });
  return s.id;
};
const localMarket = () => db.prepare('SELECT id FROM suppliers WHERE is_local = 1').get().id;
const stockIs = id => db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM material_stock WHERE material_id = ?').get(id).q;
const bill = (supplier_id, material_id, qty, rate, extra = {}) => ({ supplier_id, items: [{ material_id, qty, rate, tax_rate: 0 }], ...extra });
const poFor = (supplier_id, material_id, qty, rate, tax_rate = 0) => ({ supplier_id, items: [{ material_id, qty, rate, tax_rate }] });
// A small workbook laid out the way Excel saves one: shared strings, a blank row, empty cells left out, stored without compression.
function workbook(rows) {
  const shared = [];
  const cell = (v, c, r) => {
    if (v === '' || v == null) return '';
    const ref = `${String.fromCharCode(65 + c)}${r}`;
    if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
    shared.push(v);
    return `<c r="${ref}" t="s"><v>${shared.length - 1}</v></c>`;
  };
  const data = rows.map((row, i) => `<row r="${i + 1}">${row.map((v, c) => cell(v, c, i + 1)).join('')}</row>`).join('') + `<row r="${rows.length + 1}"/>`;
  const files = {
    'xl/workbook.xml': '<workbook xmlns:r="x"><sheets><sheet name="Raw materials" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${data}</sheetData></worksheet>`,
    'xl/sharedStrings.xml': `<sst>${shared.map(s => `<si><t>${s.replace(/&/g, '&amp;')}</t></si>`).join('')}</sst>`,
  };
  const parts = [],
    central = [];
  let off = 0;
  for (const [n, text] of Object.entries(files)) {
    const name = Buffer.from(n),
      raw = Buffer.from(text),
      head = Buffer.alloc(30),
      dir = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt32LE(raw.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(name.length, 26);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt32LE(raw.length, 20);
    dir.writeUInt32LE(raw.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE(off, 42);
    parts.push(head, name, raw);
    central.push(dir, name);
    off += 30 + name.length + raw.length;
  }
  const cd = Buffer.concat(central),
    end = Buffer.alloc(22),
    count = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]).toString('base64');
}
const SHEET_HEAD = [
  'Item code (blank for a new item)',
  'Brand',
  'Item name',
  'Category',
  'Stock unit',
  'Purchase unit',
  'Stock units in one purchase unit',
  'Approved supplier 1',
  'Approved supplier 2',
  'Minimum stock level',
  'Danger level',
  'GST %',
  'HSN',
  'Opening stock (new items only)',
  'Opening price per stock unit (new items only)',
];

test('R61 a raw material needs its full master record, and its name carries the brand', async () => {
  const parvati = await as(PARVATI),
    s1 = await newSupplier('R61 Dairy');
  for (const [bad, why] of [
    [{ brand: '' }, /brand/i],
    [{ purchase_unit: 'crate' }, /Purchase unit/],
    [{ units_per_purchase: '' }, /stock units/i],
    [{ danger_level: 500 }, /danger/i],
    [{ supplier1_id: null }, /supplier 1/i],
    [{ supplier2_id: s1 }, /different/],
    [{ min_level: '' }, /minimum/i],
  ]) {
    const r = await parvati.call('POST', '/api/inv/materials', rawItem({ supplier1_id: s1, ...bad }));
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.match(r.data.error, why);
  }
  const m = await parvati.ok('POST', '/api/inv/materials', rawItem({ item: 'Butter 500 g', brand: 'Amulet', supplier1_id: s1 }));
  assert.equal(m.name, 'Amulet Butter 500 g');
  assert.equal(
    (
      await parvati.ok(
        'POST',
        '/api/inv/materials',
        rawItem({ item: 'R61 Potato', brand: 'No brand', unit: 'kg', purchase_unit: 'bag', units_per_purchase: 25, supplier1_id: s1 }),
      )
    ).name,
    'R61 Potato',
  );
  assert.equal(
    (await parvati.call('POST', '/api/inv/materials', rawItem({ item: 'Butter 500 g', brand: 'Amulet', supplier1_id: s1 }))).status,
    400,
    'no duplicate names',
  );
  await parvati.ok('PUT', `/api/inv/materials/${m.id}`, { ...rawItem({ item: 'Butter 500 g', brand: 'Amulet', supplier1_id: s1 }), cost: 999 });
  assert.equal(db.prepare('SELECT cost FROM materials WHERE id = ?').get(m.id).cost, 0, 'the average price is never typed');
  // Entered in the big unit, held in the small one.
  await parvati.ok('POST', '/api/inv/purchases', {
    supplier_id: localMarket(),
    items: [{ material_id: m.id, qty: 2, rate: 900, tax_rate: 0, uom: 'purchase' }],
  });
  assert.equal(stockIs(m.id), 100);
  const row = (await parvati.ok('GET', '/api/inv/materials')).find(x => x.id === m.id);
  assert.equal(row.cost, 18, 'average per stock unit');
  assert.equal(row.last_rate, 18);
  assert.equal(row.details_missing, false);
  assert.match(
    (await parvati.call('PUT', `/api/inv/materials/${m.id}`, rawItem({ item: 'Butter 500 g', brand: 'Amulet', unit: 'kg', supplier1_id: s1 }))).data.error,
    /locked/,
  );
  const legacy = Number(db.prepare("INSERT INTO materials (name, unit) VALUES ('R61 old item', 'kg')").run().lastInsertRowid);
  assert.equal((await parvati.ok('GET', '/api/inv/materials')).find(x => x.id === legacy).details_missing, true);
  await parvati.ok('PUT', `/api/inv/materials/${legacy}`, { item: 'R61 old item', unit: 'kg', active: false }); // retiring an item needs no more details
  // An item from before the unit list keeps its unit and can still be completed; a new item can't choose that unit.
  const eggs = Number(db.prepare("INSERT INTO materials (name, unit) VALUES ('R61 Eggs', 'each')").run().lastInsertRowid);
  assert.equal(
    (
      await parvati.ok(
        'PUT',
        `/api/inv/materials/${eggs}`,
        rawItem({ item: 'R61 Eggs', brand: 'No brand', unit: 'each', purchase_unit: 'tray', units_per_purchase: 30, supplier1_id: s1 }),
      )
    ).purchase_unit,
    'tray',
  );
  assert.equal(
    (
      await parvati.ok(
        'PUT',
        `/api/inv/materials/${eggs}`,
        rawItem({ item: 'R61 Eggs', brand: 'No brand', unit: 'each', purchase_unit: 'each', units_per_purchase: 1, supplier1_id: s1 }),
      )
    ).purchase_unit,
    'each',
  );
  assert.equal((await parvati.call('POST', '/api/inv/materials', rawItem({ unit: 'each', supplier1_id: s1 }))).status, 400);
});
test('R62 the approval limit: the day total, GST and cartage count; new or off-list suppliers go to the owner', async () => {
  const parvati = await as(PARVATI),
    s = await newSupplier('R62 Flour'),
    other = await newSupplier('R62 Other');
  const m = await parvati.ok('POST', '/api/inv/materials', rawItem({ supplier1_id: s }));
  const small = await parvati.ok('POST', '/api/inv/pos', poFor(s, m.id, 1, 300));
  assert.equal(small.status, 'approved');
  assert.equal(small.approved_by, 'Within limit');
  assert.equal((await parvati.ok('POST', '/api/inv/pos', poFor(s, m.id, 1, 200))).status, 'approved', 'exactly the limit is within it');
  const split = await parvati.ok('POST', '/api/inv/pos', poFor(s, m.id, 1, 1));
  assert.equal(split.status, 'raised', 'the day total goes over, so splitting an order does not avoid approval');
  assert.match(split.approval_reason, /limit/);
  const s2 = await newSupplier('R62 Taxed');
  await parvati.ok('PUT', `/api/inv/materials/${m.id}`, rawItem({ item: m.item, brand: m.brand, supplier1_id: s, supplier2_id: s2 }));
  const taxed = await parvati.ok('POST', '/api/inv/pos', poFor(s2, m.id, 1, 480, 5));
  assert.equal(taxed.status, 'raised', 'GST counts');
  assert.equal(taxed.value, 504);
  const s3 = await newSupplier('R62 Carted');
  await parvati.ok('PUT', `/api/inv/materials/${m.id}`, rawItem({ item: m.item, brand: m.brand, supplier1_id: s, supplier2_id: s3 }));
  assert.equal((await parvati.ok('POST', '/api/inv/pos', { ...poFor(s3, m.id, 1, 450), cartage: 60 })).status, 'raised', 'cartage counts');
  assert.match((await parvati.ok('POST', '/api/inv/pos', poFor(other, m.id, 1, 10))).approval_reason, /Not an approved supplier/);
  const fresh = await newSupplier('R62 Brand new', false);
  const free = await parvati.ok('POST', '/api/inv/materials', rawItem({ supplier1_id: fresh }));
  assert.match((await parvati.ok('POST', '/api/inv/pos', poFor(fresh, free.id, 1, 10))).approval_reason, /New supplier/);
  assert.equal((await parvati.call('PUT', '/api/settings', { po_approval_limit: 99999 })).status, 403);
  assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'po_approval_limit'").get().value, '500');
});
test('R63 an approved supplier needs a PO; daily, local and unlisted suppliers do not', async () => {
  const parvati = await as(PARVATI),
    owner = await as(OWNER),
    s = await newSupplier('R63 Dairy'),
    loose = await newSupplier('R63 Unlisted');
  const m = await parvati.ok('POST', '/api/inv/materials', rawItem({ supplier1_id: s }));
  const blocked = await parvati.call('POST', '/api/inv/purchases', bill(s, m.id, 1, 10));
  assert.equal(blocked.status, 400);
  assert.match(blocked.data.error, /needs a purchase order/);
  const po = await parvati.ok('POST', '/api/inv/pos', poFor(s, m.id, 1, 10));
  assert.equal((await parvati.ok('POST', '/api/inv/purchases', bill(s, m.id, 1, 10, { po_id: po.id }))).route, 'po');
  const away = await parvati.ok('POST', '/api/inv/purchases', bill(loose, m.id, 1, 10));
  assert.equal(away.route, 'unlisted');
  assert.equal(away.off_list, 1, 'bought away from its approved suppliers');
  const local = (await parvati.ok('GET', '/api/inv/suppliers')).find(x => x.is_local);
  assert.equal(local.approved, false, 'Local market is never approved');
  assert.equal((await parvati.ok('POST', '/api/inv/purchases', bill(local.id, m.id, 1, 10))).route, 'local');
  // Only the owner marks a daily supplier.
  assert.equal((await parvati.call('POST', `/api/inv/suppliers/${s}/owner`, { is_daily: true })).status, 403);
  assert.equal((await owner.call('POST', `/api/inv/suppliers/${local.id}/owner`, { is_daily: true })).status, 400);
  await owner.ok('POST', `/api/inv/suppliers/${s}/owner`, { is_daily: true });
  assert.equal((await parvati.ok('POST', '/api/inv/purchases', bill(s, m.id, 1, 10))).route, 'daily');
  await owner.ok('POST', `/api/inv/suppliers/${s}/owner`, { is_daily: false });
  // One supplier, one record.
  assert.equal((await parvati.call('POST', '/api/inv/suppliers', { name: 'r63 dairy' })).status, 400);
  await parvati.ok('POST', '/api/inv/suppliers', { name: 'R63 GST one', gstin: '27AAPFU0939F1ZV' });
  assert.match((await parvati.call('POST', '/api/inv/suppliers', { name: 'R63 GST two', gstin: '27AAPFU0939F1ZV' })).data.error, /GST number/);
  // A new supplier named on an item is not approved until the owner confirms it.
  const fresh = await newSupplier('R63 New', false);
  const n = await parvati.ok('POST', '/api/inv/materials', rawItem({ supplier1_id: fresh }));
  assert.equal((await parvati.ok('POST', '/api/inv/purchases', bill(fresh, n.id, 1, 10))).route, 'unlisted');
  assert.equal((await parvati.call('POST', '/api/inv/suppliers/confirm-all', {})).status, 403);
  await owner.ok('POST', '/api/inv/suppliers/confirm-all', {});
  assert.equal((await parvati.call('POST', '/api/inv/purchases', bill(fresh, n.id, 1, 10))).status, 400);
  // A small bakery can turn the requirement off.
  await owner.ok('PUT', '/api/settings', { po_required: '0' });
  assert.equal((await parvati.ok('POST', '/api/inv/purchases', bill(fresh, n.id, 1, 10))).route, 'direct');
  await owner.ok('PUT', '/api/settings', { po_required: '1' });
});
test('R64 urgent bills wait for the owner before payment; other exceptions only go on the review list', async () => {
  const parvati = await as(PARVATI),
    owner = await as(OWNER),
    finance = await financeOnDash(),
    s = await newSupplier('R64 Eggs'),
    other = await newSupplier('R64 Other');
  const m = await parvati.ok('POST', '/api/inv/materials', rawItem({ supplier1_id: s }));
  const urgent = await parvati.ok('POST', '/api/inv/purchases', bill(s, m.id, 10, 10, { urgent_reason: 'Truck at the door, owner away' }));
  assert.equal(urgent.route, 'urgent');
  assert.equal(urgent.review_status, 'pending');
  assert.equal(urgent.created_by, 'Parvati');
  assert.equal(stockIs(m.id), 10, 'the goods are recorded');
  assert.equal(
    (await finance('POST', '/api/inv/purchases', bill(s, m.id, 1, 10, { urgent_reason: 'x', paid: { amount: 10, method: 'bank' } }))).status,
    400,
    'not paid while saving',
  );
  assert.equal((await finance('POST', '/api/inv/supplier-payments', { supplier_id: s, purchase_id: urgent.id, amount: 100, method: 'bank' })).status, 400);
  assert.equal((await finance('POST', '/api/inv/supplier-payments', { supplier_id: s, amount: 100, method: 'bank' })).status, 400, 'nor on account');
  assert.equal((await parvati.call('POST', `/api/inv/purchases/${urgent.id}/review`, {})).status, 403);
  assert.equal((await finance('POST', `/api/inv/purchases/${urgent.id}/review`, {})).status, 403);
  await owner.ok('POST', `/api/inv/purchases/${urgent.id}/review`, { note: 'Fine' });
  assert.ok((await finance('POST', '/api/inv/supplier-payments', { supplier_id: s, purchase_id: urgent.id, amount: 100, method: 'bank' })).status < 400);
  // Above the limit with no PO: on the list, money not held.
  const big = await parvati.ok('POST', '/api/inv/purchases', bill(other, m.id, 10, 60));
  assert.equal(big.review_status, 'pending');
  assert.ok((await finance('POST', '/api/inv/supplier-payments', { supplier_id: other, purchase_id: big.id, amount: 600, method: 'bank' })).status < 400);
  assert.equal((await parvati.ok('POST', '/api/inv/purchases', bill(other, m.id, 1, 10))).review_status, null, 'a small bill is only reported');
  // More than the PO asked for.
  const po = await parvati.ok('POST', '/api/inv/pos', poFor(s, m.id, 1, 10));
  const over = await parvati.ok('POST', '/api/inv/purchases', bill(s, m.id, 3, 10, { po_id: po.id }));
  assert.equal(over.extra_value, 20);
  assert.match(over.review_reason, /not on the PO/);
  assert.ok((await parvati.ok('GET', '/api/inv/home')).reviews.some(r => r.id === over.id));
  // Cash at the market: the purchase manager records it. Any other bill paid on the spot is finance's.
  const cash = await parvati.ok('POST', '/api/inv/purchases', bill(localMarket(), m.id, 1, 50, { paid: { amount: 50, method: 'petty' } }));
  assert.equal(cash.paid, 50);
  assert.equal((await parvati.call('POST', '/api/inv/purchases', bill(localMarket(), m.id, 1, 50, { paid: { amount: 50, method: 'bank' } }))).status, 400);
  assert.equal((await parvati.call('POST', '/api/inv/purchases', bill(other, m.id, 1, 50, { paid: { amount: 50, method: 'cash' } }))).status, 403);
});
test('R65 raw materials upload from Excel: preview first, all or nothing, stock untouched', async () => {
  const parvati = await as(PARVATI),
    s = await newSupplier('R65 Known');
  for (const name of ['template', 'export']) {
    const res = await fetch(`${base}/api/inv/materials/${name}.xlsx`, { headers: { cookie: parvati.cookie } });
    assert.equal(res.status, 200);
    assert.equal(Buffer.from(await res.arrayBuffer()).toString('latin1', 0, 2), 'PK', 'an Excel file');
  }
  const preview = file => parvati.call('POST', '/api/inv/materials/import/preview', { file });
  const confirm = file => parvati.call('POST', '/api/inv/materials/import/confirm', { file });
  assert.match((await preview(Buffer.from('not excel').toString('base64'))).data.error, /could not be read/);
  assert.match(
    (
      await preview(
        workbook([
          ['Brand', 'Something'],
          ['a', 'b'],
        ]),
      )
    ).data.error,
    /not the raw material format/,
  );
  const good = ['', 'Sharma & Sons', 'Sugar 50 kg', 'Dry', 'kg', 'bag', 50, 'R65 Known', 'R65 Brand New', 200, 50, 5, '1701', 120, 44];
  const bad = ['', '', 'No brand here', 'Dry', 'kg', 'crate', 0, '', '', 10, 50];
  const withBad = workbook([SHEET_HEAD, good, bad]);
  const p = (await preview(withBad)).data;
  assert.equal(p.added.length, 2);
  assert.deepEqual(p.new_suppliers, ['R65 Brand New']);
  assert.ok(p.errors.some(e => e.row === 3 && /brand/i.test(e.message)));
  assert.ok(p.errors.some(e => e.row === 3 && /danger/i.test(e.message)));
  assert.equal((await confirm(withBad)).status, 400, 'one bad row stops the whole file');
  const saved = name => db.prepare('SELECT COUNT(*) AS n FROM materials WHERE name = ?').get(name).n;
  assert.equal(saved('Sharma & Sons Sugar 50 kg'), 0, 'nothing saved');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM suppliers WHERE name = 'R65 Brand New'").get().n, 0);
  const clean = workbook([SHEET_HEAD, good]);
  assert.equal((await preview(clean)).data.errors.length, 0);
  assert.equal(saved('Sharma & Sons Sugar 50 kg'), 0, 'a preview saves nothing');
  assert.equal((await (await as(RAVI)).call('POST', '/api/inv/materials/import/confirm', { file: clean })).status, 403);
  assert.equal((await parvati.ok('POST', '/api/inv/materials/import/confirm', { file: clean })).saved, true);
  const m = db.prepare("SELECT * FROM materials WHERE name = 'Sharma & Sons Sugar 50 kg'").get();
  assert.equal(m.units_per_purchase, 50);
  assert.equal(m.supplier1_id, s);
  assert.equal(m.cost, 44);
  assert.equal(stockIs(m.id), 120);
  assert.equal(db.prepare('SELECT confirmed FROM suppliers WHERE id = ?').get(m.supplier2_id).confirmed, 0, 'a supplier from an upload is new');
  // Uploading again changes details only. Stock and average price can't be changed this way.
  const again = workbook([SHEET_HEAD, ['', 'Sharma & Sons', 'Sugar 50 kg', 'Dry', 'kg', 'bag', 50, 'R65 Known', 'R65 Brand New', 300, 50, 5, '1701', 999, 1]]);
  assert.match((await preview(again)).data.errors[0].message, /can't be changed by an upload/);
  const code = workbook([SHEET_HEAD, [m.id, 'Sharma Sons', 'Sugar 50 kg', 'Dry', 'kg', 'bag', 50, 'R65 Known', 'R65 Brand New', 300, 50, 5, '1701']]);
  assert.equal((await preview(code)).data.changed.length, 1);
  await parvati.ok('POST', '/api/inv/materials/import/confirm', { file: code });
  const after = db.prepare('SELECT * FROM materials WHERE id = ?').get(m.id);
  assert.equal(after.name, 'Sharma Sons Sugar 50 kg', 'the code keeps it the same item through a rename');
  assert.equal(after.min_level, 300);
  assert.equal(after.cost, 44);
  assert.equal(stockIs(m.id), 120);
  // The unit lock counts once the item has stock, and one file can't hold the same item twice.
  assert.match(
    (await preview(workbook([SHEET_HEAD, [m.id, 'Sharma Sons', 'Sugar 50 kg', 'Dry', 'g', 'bag', 50, 'R65 Known', '', 300, 50]]))).data.errors[0].message,
    /locked/,
  );
  const twice = ['', 'R65', 'Salt', 'Dry', 'kg', 'bag', 25, 'R65 Known', '', 10, 5];
  assert.match((await preview(workbook([SHEET_HEAD, twice, twice]))).data.errors[0].message, /also on row 2/);
});
test('R67 the no-PO report and the Home screen show purchases without a PO', async () => {
  const parvati = await as(PARVATI),
    s = await newSupplier('R67 Mart'),
    away = await newSupplier('R67 Away');
  const m = await parvati.ok('POST', '/api/inv/materials', rawItem({ supplier1_id: s }));
  const po = await parvati.ok('POST', '/api/inv/pos', poFor(s, m.id, 1, 10));
  await parvati.ok('POST', '/api/inv/purchases', bill(s, m.id, 1, 10, { po_id: po.id }));
  await parvati.ok('POST', '/api/inv/purchases', bill(s, m.id, 1, 12, { urgent_reason: 'Ran out' }));
  await parvati.ok('POST', '/api/inv/purchases', bill(away, m.id, 1, 12));
  const r = await parvati.ok('GET', `/api/report?kind=inv_no_po&range=custom&from=${inDays(0)}&to=${inDays(0)}`);
  const kpi = label => r.kpis.find(k => k.label === label).value;
  const table = title => r.tables.find(t => t.title === title).rows;
  assert.ok(kpi('Bills without a PO') >= 2);
  assert.ok(kpi('Share of all purchases') > 0 && kpi('Share of all purchases') < 100);
  assert.ok(table('By route').some(x => x.route === 'Approved supplier, urgent'));
  assert.ok(table('By supplier').some(x => x.supplier === 'R67 Mart'));
  assert.ok(table('By person').some(x => x.created_by === 'Parvati'));
  assert.ok(table('Bought away from approved suppliers').some(x => x.supplier === 'R67 Away'));
  assert.ok(table('POs raised shortly before receipt').some(x => x.no === `PO-${po.id}`));
  const home = await parvati.ok('GET', '/api/inv/home');
  assert.ok(home.no_po.no_po_bills >= 2);
  assert.ok(
    home.price_rises.some(x => x.material_id === m.id && x.pct === 20),
    'the price rise is flagged',
  );
  assert.equal(home.limit, 500);
});
test('R66 the month-end audit: blind count, locked counts, reasons, the owner approves and the month locks', async () => {
  const parvati = await as(PARVATI),
    owner = await as(OWNER),
    finance = await financeOnDash(),
    prem = await as(PREM);
  assert.match((await parvati.call('POST', '/api/inv/audits', { month: inDays(40).slice(0, 7) })).data.error, /last day/);
  const month = (await parvati.ok('GET', '/api/inv/audits')).months_open[0];
  assert.ok(month, 'last month is open for audit');
  const m = await parvati.ok('POST', '/api/inv/materials', rawItem({ supplier1_id: localMarket(), opening: 100, cost: 10 }));
  const a = await parvati.ok('POST', '/api/inv/audits', { month });
  assert.ok(a.items.some(i => i.material_id === m.id));
  const hidden = v => v.items.every(i => i.system_qty === undefined && i.diff_qty == null && i.diff_value == null);
  assert.ok(hidden(a), 'the system quantity stays hidden while counting');
  assert.ok(hidden(await owner.ok('GET', `/api/inv/audits/${a.id}`)));
  assert.equal((await parvati.call('POST', '/api/inv/audits', { month })).status, 400, 'one audit a month');
  assert.match((await parvati.call('POST', `/api/inv/audits/${a.id}/submit`)).data.error, /not counted/);
  // Everything else is counted as the book says, whatever the book says.
  const onBook = id => Math.max(0, db.prepare('SELECT system_qty FROM stock_audit_items WHERE audit_id = ? AND material_id = ?').get(a.id, id).system_qty);
  const counts = n => a.items.map(i => ({ material_id: i.material_id, counted_qty: i.material_id === m.id ? n : onBook(i.material_id) }));
  await parvati.ok('PUT', `/api/inv/audits/${a.id}/counts`, { items: counts(50) });
  const first = await parvati.ok('POST', `/api/inv/audits/${a.id}/submit`);
  assert.equal(first.status, 'reasons');
  assert.equal(first.items.find(i => i.material_id === m.id).diff_qty, -50);
  assert.equal((await parvati.call('PUT', `/api/inv/audits/${a.id}/counts`, { items: [{ material_id: m.id, counted_qty: 100 }] })).status, 400, 'counts lock');
  // Sent back, the recount is blind again.
  assert.match((await owner.call('POST', `/api/inv/audits/${a.id}/send-back`, {})).data.error, /why/i);
  const back = await owner.ok('POST', `/api/inv/audits/${a.id}/send-back`, { reason: 'Count the store room again' });
  assert.equal(back.status, 'counting');
  assert.ok(hidden(back), 'the old differences are gone');
  await parvati.ok('PUT', `/api/inv/audits/${a.id}/counts`, { items: counts(70) });
  const locked = await parvati.ok('POST', `/api/inv/audits/${a.id}/submit`);
  const line = locked.items.find(i => i.material_id === m.id);
  assert.equal(line.system_qty, 100);
  assert.equal(line.diff_qty, -30);
  assert.equal(line.diff_value, -300);
  assert.match((await parvati.call('POST', `/api/inv/audits/${a.id}/send`, { items: [] })).data.error, /reason/i);
  // Stock moves on after the count started, and that movement must survive the correction.
  db.prepare('UPDATE material_stock SET qty = qty - 5 WHERE material_id = ?').run(m.id);
  const reasons = locked.items
    .filter(i => Math.abs(i.diff_value) > locked.reason_above)
    .map(i => ({ material_id: i.material_id, reason: 'Spilt, not recorded' }));
  assert.equal((await parvati.ok('POST', `/api/inv/audits/${a.id}/send`, { items: reasons })).status, 'waiting');
  // The owner sees it from whichever location the owner is at.
  const elsewhere = Number(db.prepare("INSERT INTO outlets (name) VALUES ('R66 other shop')").run().lastInsertRowid);
  const far = Number(db.prepare("INSERT INTO stock_audits (outlet_id, month, status) VALUES (?, '2020-01', 'waiting')").run(elsewhere).lastInsertRowid);
  assert.ok((await owner.ok('GET', '/api/inv/home')).audit_waiting.some(x => x.id === far && x.outlet === 'R66 other shop'));
  assert.ok((await owner.ok('GET', '/api/inv/audits')).audits.some(x => x.id === far));
  assert.ok(!(await parvati.ok('GET', '/api/inv/audits')).audits.some(x => x.id === far));
  db.prepare('DELETE FROM stock_audits WHERE id = ?').run(far);
  assert.equal((await parvati.call('POST', `/api/inv/audits/${a.id}/approve`)).status, 403);
  assert.equal((await prem.call('POST', `/api/inv/audits/${a.id}/approve`)).status, 403);
  assert.equal((await finance('POST', `/api/inv/audits/${a.id}/approve`)).status, 403);
  assert.equal((await owner.ok('POST', `/api/inv/audits/${a.id}/approve`)).status, 'approved');
  assert.equal(stockIs(m.id), 65, 'corrected by the difference: 95 - 30');
  assert.match(db.prepare("SELECT note FROM material_moves WHERE material_id = ? AND ref_type = 'audit'").get(m.id).note, /Spilt/);
  // Locked against backdated bills, until the owner reopens it. Today's bills are not touched.
  const old = bill(localMarket(), m.id, 1, 10, { bill_date: `${month}-15` });
  assert.match((await parvati.call('POST', '/api/inv/purchases', old)).data.error, /closed by the month-end audit/);
  await parvati.ok('POST', '/api/inv/purchases', bill(localMarket(), m.id, 1, 10));
  assert.equal((await parvati.call('POST', `/api/inv/audits/${a.id}/reopen`, { reason: 'x' })).status, 403);
  assert.match((await owner.call('POST', `/api/inv/audits/${a.id}/reopen`, {})).data.error, /why/i);
  await owner.ok('POST', `/api/inv/audits/${a.id}/reopen`, { reason: 'Late bill found' });
  await parvati.ok('POST', '/api/inv/purchases', old);
  const stockNow = stockIs(m.id);
  assert.equal((await owner.ok('POST', `/api/inv/audits/${a.id}/relock`)).status, 'approved');
  assert.equal(stockIs(m.id), stockNow, 'closing again corrects nothing twice');
  assert.equal((await parvati.call('POST', '/api/inv/purchases', old)).status, 400);
});
test("R68 the purchase manager does not see the production manager's work", async () => {
  const parvati = await as(PARVATI),
    prem = await as(PREM),
    owner = await as(OWNER),
    finance = await financeOnDash();
  for (const path of ['/api/production', '/api/layer-report', '/api/kitchen/indents', '/api/inv/recipes']) {
    assert.equal((await parvati.call('GET', path)).status, 403, path);
    await prem.ok('GET', path);
    await owner.ok('GET', path);
    assert.equal((await finance('GET', path)).status, 200, path);
  }
  assert.equal((await parvati.call('GET', '/api/report?kind=stock')).status, 403, 'finished-goods stock report');
  await prem.ok('GET', '/api/report?kind=stock');
  // Their own work is untouched, including the indents they send against.
  for (const path of ['/api/inv/materials', '/api/inv/indents', '/api/inv/transfers', '/api/inv/pos', '/api/report?kind=inv_stock'])
    await parvati.ok('GET', path);
  const nav = clientCode();
  for (const view of ['production', 'finished'])
    assert.match(nav.match(new RegExp("\\{ view: '" + view + "',[^\\n]*"))[0], /perm: \['production', 'oversee'\]/, view);
});
