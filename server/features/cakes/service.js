// Cakes: the business rules. See README.md.
import { db, tx, uploadsDir } from '../../db.js';
import { activeOutlet } from '../outlets/service.js';
import { can } from '../staff/rights.js';
import { isDate, nowLocal } from '../../lib/dates.js';
import { need, tooBig } from '../../lib/http.js';
import { round2, toRupee } from '../../lib/money.js';
import { cleanText, phoneDigits } from '../../lib/text.js';
import { requestContext } from '../../platform/context.js';
import { audit, confirmIfDeposited, mobileOf } from '../billing/service.js';
import { createOrder, enforceRules, loadOrder, orderRules } from '../orders/service.js';
import { gstRateOrNull } from '../products/service.js';
import { lineTaxes } from '../products/taxes.js';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { finishCake } from './kitchen.js';

export const LISTS = ['flavor', 'filling', 'frosting', 'decoration'];
export function cakeConfig(includeInactive = false) {
  const templates = db.prepare(`SELECT * FROM cake_templates ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY sort, id`).all();
  const sizes = db.prepare('SELECT * FROM cake_sizes ORDER BY sort, id').all();
  const excl = db.prepare('SELECT * FROM cake_size_exclusions').all();
  for (const s of sizes) s.excluded = excl.filter(e => e.size_id === s.id).map(e => e.selection_id);
  for (const t of templates) t.sizes = sizes.filter(s => s.template_id === t.id);
  const selections = db.prepare(`SELECT * FROM cake_selections ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY list, sort, id`).all();
  return { templates, selections };
}
export const getCakeConfig = req => cakeConfig(req.query.all === '1');
export const postCakeTemplates = req => {
  const name = String(req.body.name || '').trim();
  need(name, 'Name is required');
  const sort = db.prepare('SELECT COALESCE(MAX(sort),0) + 1 AS n FROM cake_templates').get().n;
  const r = db.prepare('INSERT INTO cake_templates (name, allow_tiers, sort) VALUES (?, ?, ?)').run(name, req.body.allow_tiers ? 1 : 0, sort);
  return db.prepare('SELECT * FROM cake_templates WHERE id = ?').get(r.lastInsertRowid);
};
export const putCakeTemplatesById = req => {
  const name = String(req.body.name || '').trim();
  need(name, 'Name is required');
  db.prepare('UPDATE cake_templates SET name = ?, allow_tiers = ?, active = ?, department_id = ?, lead_days = ? WHERE id = ?').run(
    name,
    req.body.allow_tiers ? 1 : 0,
    req.body.active === false ? 0 : 1,
    Number(req.body.department_id) || null,
    Math.max(0, Math.round(Number(req.body.lead_days) || 0)),
    req.params.id,
  );
  if ('gst_rate' in req.body)
    db.prepare('UPDATE cake_templates SET gst_rate = ?, hsn = ? WHERE id = ?').run(
      gstRateOrNull(req.body.gst_rate),
      String(req.body.hsn || '').trim() || null,
      req.params.id,
    );
  return db.prepare('SELECT * FROM cake_templates WHERE id = ?').get(req.params.id);
};
export const deleteCakeTemplatesById = req => {
  db.prepare('DELETE FROM cake_templates WHERE id = ?').run(req.params.id);
  return { ok: true };
};
export const sizeValues = b => {
  const name = String(b.name || '').trim();
  need(name, 'Size name is required');
  const layers = Math.round(Number(b.layers));
  need(layers >= 1 && layers <= 12, 'Layers must be between 1 and 12');
  return [
    name,
    round2(b.price),
    b.servings ? Number(b.servings) : null,
    layers,
    b.extra_layer_price === '' || b.extra_layer_price == null ? null : round2(b.extra_layer_price),
  ];
};
export const postCakeSizes = req => {
  need(db.prepare('SELECT 1 FROM cake_templates WHERE id = ?').get(req.body.template_id), 'Unknown template');
  const sort = db.prepare('SELECT COALESCE(MAX(sort),0) + 1 AS n FROM cake_sizes WHERE template_id = ?').get(req.body.template_id).n;
  const r = db
    .prepare('INSERT INTO cake_sizes (template_id, name, price, servings, layers, extra_layer_price, sort) VALUES (?,?,?,?,?,?,?)')
    .run(req.body.template_id, ...sizeValues(req.body), sort);
  return db.prepare('SELECT * FROM cake_sizes WHERE id = ?').get(r.lastInsertRowid);
};
export const putCakeSizesById = req => {
  db.prepare('UPDATE cake_sizes SET name=?, price=?, servings=?, layers=?, extra_layer_price=? WHERE id = ?').run(...sizeValues(req.body), req.params.id);
  return db.prepare('SELECT * FROM cake_sizes WHERE id = ?').get(req.params.id);
};
export const putCakeSizesByIdExclusions = req => {
  const ids = (Array.isArray(req.body.selection_ids) ? req.body.selection_ids : []).map(Number).filter(Boolean);
  tx(() => {
    db.prepare('DELETE FROM cake_size_exclusions WHERE size_id = ?').run(req.params.id);
    const ins = db.prepare('INSERT OR IGNORE INTO cake_size_exclusions (size_id, selection_id) VALUES (?, ?)');
    for (const id of ids) ins.run(req.params.id, id);
  });
  return { ok: true };
};
export const deleteCakeSizesById = req => {
  db.prepare('DELETE FROM cake_sizes WHERE id = ?').run(req.params.id);
  return { ok: true };
};
export const postCakeSelections = req => {
  const name = String(req.body.name || '').trim();
  need(LISTS.includes(req.body.list), 'Invalid list');
  need(name, 'Name is required');
  const sort = db.prepare('SELECT COALESCE(MAX(sort),0) + 1 AS n FROM cake_selections WHERE list = ?').get(req.body.list).n;
  const r = db.prepare('INSERT INTO cake_selections (list, name, price, sort) VALUES (?,?,?,?)').run(req.body.list, name, round2(req.body.price), sort);
  return db.prepare('SELECT * FROM cake_selections WHERE id = ?').get(r.lastInsertRowid);
};
export const putCakeSelectionsById = req => {
  const name = String(req.body.name || '').trim();
  need(name, 'Name is required');
  db.prepare('UPDATE cake_selections SET name = ?, price = ?, active = ? WHERE id = ?').run(
    name,
    round2(req.body.price),
    req.body.active === false ? 0 : 1,
    req.params.id,
  );
  return db.prepare('SELECT * FROM cake_selections WHERE id = ?').get(req.params.id);
};
export const postCakeSelectionsReorder = req => {
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).map(Number);
  const up = db.prepare('UPDATE cake_selections SET sort = ? WHERE id = ?');
  tx(() => ids.forEach((id, i) => up.run(i, id)));
  return { ok: true };
};
export const deleteCakeSelectionsById = req => {
  // Old orders keep their names in JSON, so deleting a pick-list entry is safe.
  db.prepare('DELETE FROM cake_selections WHERE id = ?').run(req.params.id);
  return { ok: true };
};
// Prices a cake from its spec so the till can't drift from the configured matrix.
// Spec: { tiers: [{ size_id, layers: [{id}], fillings: [{id}], frosting: {id}, decorations: [{id}] }], decorations: [{id}] }
export function priceCake(d) {
  need(Array.isArray(d.tiers) && d.tiers.length, 'Cake has no tiers');
  const sel = new Map(
    db
      .prepare('SELECT * FROM cake_selections')
      .all()
      .map(s => [s.id, s]),
  );
  const getSel = (pick, list, label) => {
    const s = sel.get(Number(pick?.id));
    need(s && s.list === list, `Unknown ${label}`);
    return s;
  };
  let total = 0,
    servings = 0;
  for (const [i, t] of d.tiers.entries()) {
    const size = db.prepare('SELECT * FROM cake_sizes WHERE id = ?').get(t.size_id);
    need(size, `Tier ${i + 1}: unknown size`);
    const excluded = new Set(
      db
        .prepare('SELECT selection_id FROM cake_size_exclusions WHERE size_id = ?')
        .all(size.id)
        .map(r => r.selection_id),
    );
    const layers = Array.isArray(t.layers) ? t.layers : [];
    need(layers.length >= size.layers, `Tier ${i + 1}: ${size.name} needs ${size.layers} layers`);
    const extra = layers.length - size.layers;
    if (extra > 0) need(size.extra_layer_price != null, `Tier ${i + 1}: extra layers aren't offered for ${size.name}`);
    const fillings = Array.isArray(t.fillings) ? t.fillings : [];
    need(fillings.length === layers.length - 1, `Tier ${i + 1}: needs ${layers.length - 1} fillings`);
    let tier = size.price + extra * (size.extra_layer_price || 0);
    const charged = new Set();
    const charge = s => {
      need(!excluded.has(s.id), `${s.name} isn't available in ${size.name}`);
      if (!charged.has(s.id)) {
        charged.add(s.id);
        tier += s.price;
      }
    };
    layers.forEach(l => charge(getSel(l, 'flavor', 'flavour')));
    fillings.forEach(f => charge(getSel(f, 'filling', 'filling')));
    charge(getSel(t.frosting, 'frosting', 'frosting'));
    (t.decorations || []).forEach(x => {
      tier += getSel(x, 'decoration', 'decoration').price;
    });
    total += tier;
    servings += size.servings || 0;
  }
  (d.decorations || []).forEach(x => {
    total += getSel(x, 'decoration', 'decoration').price;
  });
  return { price: round2(total), servings };
}
export const postCakePrice = req => priceCake(req.body || {});
// Voice notes for decorators, recorded in the browser (WebM/Ogg on Chrome and Android, MP4 on iPhone).
export const AUDIO_TYPES = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' };
export const postUploadsAudio = req => {
  const m = /^data:(audio\/[a-z0-9]+)(?:;[^,;]*)*;base64,(.+)$/.exec(String(req.body.data_url || ''));
  need(m && AUDIO_TYPES[m[1]], 'Upload a voice recording (WebM, Ogg, MP4, MP3 or WAV)');
  const buf = Buffer.from(m[2], 'base64');
  tooBig(buf, 'voice', 'A voice note (about 3 minutes)');
  const file = `${randomUUID()}.${AUDIO_TYPES[m[1]]}`;
  writeFileSync(join(uploadsDir, file), buf);
  return { url: `/uploads/${file}` };
};
export const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const saveImage = dataUrl => {
  const m = /^data:(image\/[a-z]+);base64,(.+)$/.exec(String(dataUrl || ''));
  need(m && IMAGE_TYPES[m[1]], 'Upload a JPEG, PNG or WebP image');
  const buf = Buffer.from(m[2], 'base64');
  tooBig(buf, 'photo', 'A photo');
  const file = `${randomUUID()}.${IMAGE_TYPES[m[1]]}`;
  writeFileSync(join(uploadsDir, file), buf);
  return `/uploads/${file}`;
};
export const postUploads = req => ({ url: saveImage(req.body.data_url) });
// One form takes the whole cake order: flavour rows (price per unit × quantity), cake type, message, design photos
// or album picks, guest and chef instructions, voice notes, add-ons, the guest, delivery and the advance.
// Prices always come from the flavour and add-on lists here, never from the till.
export const CAKE_UOMS = ['kg', 'lb', 'Half Sheet', 'Full Sheet', 'ltr', 'Nos', 'pcs'];
export const CAKE_TYPES = ['Regular', 'Vegan'];
export const ADDON_CHARGES = ['fixed', 'per_unit', 'dynamic'];
export const qty3 = v => Math.round(Number(v) * 1000) / 1000;
export const isTime = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));
export const uploadUrl = (v, exts) => (new RegExp(`^/uploads/[\\w-]+\\.(${exts})$`).test(String(v || '')) ? String(v) : null);
export const getCakeMenu = req => {
  const all = req.query.all === '1' && can(req.user, 'manage');
  const act = all ? '' : 'WHERE active = 1';
  return {
    flavours: db.prepare(`SELECT * FROM cake_flavours ${act} ORDER BY sort, name COLLATE NOCASE`).all(),
    addons: db.prepare(`SELECT * FROM cake_addons ${act} ORDER BY sort, name COLLATE NOCASE`).all(),
    album: db.prepare(`SELECT * FROM cake_album ${act} ORDER BY category COLLATE NOCASE, id DESC`).all(),
    uoms: CAKE_UOMS,
    types: CAKE_TYPES,
    // Who can be named as having taken the order: everyone who sells, grouped by their home outlet.
    staff: db
      .prepare('SELECT id, name, roles, home_outlet FROM users WHERE active = 1 ORDER BY name COLLATE NOCASE')
      .all()
      .filter(u => can(u, 'sell'))
      .map(u => ({ id: u.id, name: u.name, outlet_id: u.home_outlet })),
  };
};
export const cakeMenuTables = {
  'cake-flavours': {
    table: 'cake_flavours',
    body: b => {
      const name = cleanText(b.name, 80);
      need(name, 'Enter the flavour, e.g. Black Forest');
      const price = round2(b.price);
      need(price >= 0, 'Enter the price per unit');
      const eggless = b.eggless_price === '' || b.eggless_price == null ? null : round2(b.eggless_price);
      need(eggless === null || eggless >= 0, 'Enter the eggless price, or leave it empty if it is not made eggless');
      return { name, price, eggless_price: eggless, active: b.active === false || b.active === 0 ? 0 : 1 };
    },
  },
  'cake-addons': {
    table: 'cake_addons',
    body: b => {
      const name = cleanText(b.name, 80);
      need(name, 'Enter the add-on name');
      need(ADDON_CHARGES.includes(b.charge), 'Choose how it is charged');
      const price = round2(b.price || 0);
      need(price >= 0, "The price can't be negative");
      need(b.charge === 'dynamic' || price > 0, 'Enter the price');
      const gst = round2(b.gst_rate ?? 5);
      need(gst >= 0 && gst <= 28, 'GST must be between 0 and 28%');
      return {
        name,
        charge: b.charge,
        price,
        unit: CAKE_UOMS.includes(b.unit) ? b.unit : null,
        gst_rate: gst,
        active: b.active === false || b.active === 0 ? 0 : 1,
      };
    },
  },
  'cake-album': {
    table: 'cake_album',
    body: b => {
      const photo = uploadUrl(b.photo, 'jpg|png|webp');
      need(photo, 'Add a photo of the design');
      return { photo, category: cleanText(b.category, 60), name: cleanText(b.name, 80), active: b.active === false || b.active === 0 ? 0 : 1 };
    },
  },
};
// The cake and its add-ons as order lines, priced from the lists.
export function cakeItems(b) {
  const flav = new Map(
    db
      .prepare('SELECT * FROM cake_flavours WHERE active = 1')
      .all()
      .map(f => [f.id, f]),
  );
  const rows = (Array.isArray(b.flavours) ? b.flavours : []).filter(r => r && r.flavour_id);
  need(rows.length, 'Pick at least one flavour');
  const flavours = rows.map((r, i) => {
    const f = flav.get(Number(r.flavour_id));
    need(f, `Flavour ${i + 1} isn't on the flavour list`);
    const qty = qty3(r.qty);
    need(qty > 0 && qty <= 1000, `${f.name}: enter the quantity`);
    // R17a: Egg or Eggless per flavour, each at its own rate; the booked rate stays with the order (R21).
    const eggless = r.eggless === true;
    need(!eggless || f.eggless_price != null, `${f.name} isn't made eggless. Choose Egg, or ask a manager to set its eggless price`);
    const price = eggless ? f.eggless_price : f.price;
    return {
      id: f.id,
      name: eggless ? `${f.name} · Eggless` : f.name,
      eggless,
      qty,
      uom: CAKE_UOMS.includes(r.uom) ? r.uom : 'kg',
      price,
      amount: round2(qty * price),
    };
  });
  const weight = qty3(flavours.reduce((s, f) => s + f.qty, 0));
  need(CAKE_TYPES.includes(b.cake_type), 'Choose the cake type: Regular or Vegan');
  const egglessRows = flavours.filter(f => f.eggless).length;
  const cakeType = b.cake_type === 'Vegan' ? 'Vegan' : !egglessRows ? 'Regular' : egglessRows === flavours.length ? 'Eggless' : 'Egg + eggless';
  const photos = (Array.isArray(b.photos) ? b.photos : [])
    .map(u => uploadUrl(u, 'jpg|png|webp'))
    .filter(Boolean)
    .slice(0, 6);
  const albumIds = (Array.isArray(b.album_ids) ? b.album_ids : []).map(Number).slice(0, 6);
  const album = albumIds.map(id => db.prepare('SELECT id, category, name, photo FROM cake_album WHERE id = ?').get(id)).filter(Boolean);
  const voice = (Array.isArray(b.voice_notes) ? b.voice_notes : [])
    .slice(0, 3)
    .map(v => ({ url: uploadUrl(v?.url, 'webm|ogg|m4a|mp3|wav'), secs: Math.max(0, Math.round(Number(v?.secs) || 0)) }))
    .filter(v => v.url);
  const details = {
    kind: 'cake',
    version: 3,
    flavours,
    weight,
    cake_type: cakeType,
    message: cleanText(b.message, 120),
    photos,
    album,
    voice_notes: voice,
    guest_note: cleanText(b.guest_note, 500),
    chef_note: cleanText(b.chef_note, 500),
  };
  const names = flavours.map(f => f.name);
  const items = [
    {
      product_id: null,
      name: `Custom cake · ${names[0]}${names.length > 1 ? ` + ${names.length - 1} more` : ''}`,
      qty: 1,
      unit_price: round2(flavours.reduce((s, f) => s + f.amount, 0)),
      details,
    },
  ];
  const addons = new Map(
    db
      .prepare('SELECT * FROM cake_addons WHERE active = 1')
      .all()
      .map(a => [a.id, a]),
  );
  for (const a of Array.isArray(b.addons) ? b.addons : []) {
    const x = addons.get(Number(a?.addon_id));
    need(x, "An add-on isn't on the list any more");
    // Per-unit add-ons follow the cake's quantity (₹2000/kg on a 2 kg cake is 2 × ₹2000) unless changed.
    const qty = x.charge === 'per_unit' ? (Number(a.qty) > 0 ? qty3(a.qty) : weight) : Math.max(1, qty3(a.qty) || 1);
    const price = x.charge === 'dynamic' ? round2(a.price) : x.price;
    need(price > 0, `${x.name}: enter its price`);
    items.push({
      product_id: null,
      name: x.name,
      qty,
      unit_price: price,
      details: { kind: 'cake_addon', addon_id: x.id, charge: x.charge, unit: x.unit, gst_rate: x.gst_rate },
    });
  }
  return items;
}
// R18: the kitchen always finishes 1 hour before the delivery time; nobody types it in.
export const kitchenDeadline = when => new Date(Date.parse(`${when.replace(' ', 'T')}:00Z`) - 3600000).toISOString().slice(0, 16).replace('T', ' ');
// Guest, delivery and who took it, checked.
export function cakeOrderFields(b) {
  const f = {
    name: cleanText(b.guest_name, 80),
    phone: b.guest_phone ? mobileOf(b.guest_phone) : null,
    email: cleanText(b.guest_email, 120) || null,
    fulfillment: b.fulfillment === 'delivery' ? 'delivery' : 'pickup',
    address: cleanText(b.delivery_address, 300) || null,
    delivery_note: cleanText(b.delivery_note, 300) || null,
    recipient_name: cleanText(b.recipient_name, 80) || null,
    recipient_phone: b.recipient_phone ? mobileOf(b.recipient_phone) : null,
    remarks: cleanText(b.remarks, 500) || null,
  };
  need(f.name && !/^walk[\s-]*in$/i.test(f.name), "Enter the guest's name"); // R10
  need(f.phone, "Enter the guest's 10-digit mobile number");
  need(!b.recipient_phone || f.recipient_phone, "Enter the recipient's 10-digit mobile number, or leave it empty");
  need(isDate(b.date) && isTime(b.time), 'Pick the delivery date and time');
  f.when = `${b.date} ${b.time}`;
  need(f.when >= nowLocal().slice(0, 16), "The delivery time can't be in the past");
  f.kitchen_by = kitchenDeadline(f.when);
  if (f.fulfillment === 'delivery') need(f.address, 'Enter the delivery address');
  f.taken_by = db.prepare('SELECT name FROM users WHERE id = ? AND active = 1').get(Number(b.order_taken_by))?.name;
  need(f.taken_by, 'Choose who took the order');
  return f;
}
// The guest's customer record: found by mobile, else created.
export function cakeCustomer(f) {
  const found =
    f.phone &&
    db
      .prepare('SELECT id, phone, email FROM customers')
      .all()
      .find(c => phoneDigits(c.phone) === f.phone);
  if (found) {
    if (f.email && !found.email) db.prepare('UPDATE customers SET email = ? WHERE id = ?').run(f.email, found.id);
    return found.id;
  }
  return Number(db.prepare('INSERT INTO customers (name, phone, email) VALUES (?, ?, ?)').run(f.name, f.phone, f.email).lastInsertRowid);
}
export const cakeExtras = db.prepare(
  `UPDATE orders SET kitchen_by = ?, order_taken_by = ?, recipient_name = ?, recipient_phone = ?, delivery_note = ? WHERE id = ?`,
);
export const postCakeOrders = req => {
  const b = req.body || {};
  const f = cakeOrderFields(b);
  const items = cakeItems(b);
  // The biller agrees the advance; nothing is paid here. The order waits as a quote until the cashier collects it,
  // then confirmIfDeposited moves it to the kitchen. A manager's PIN can still confirm it without the advance.
  const advance = Math.ceil(round2(b.advance || 0)); // R28
  need(advance >= 0, "The advance can't be negative");
  return loadOrder(
    tx(() => {
      const id = createOrder(
        {
          type: 'order',
          customer_id: cakeCustomer(f),
          items,
          fulfillment: f.fulfillment,
          pickup_date: b.date,
          pickup_window: b.time,
          delivery_address: f.address,
          delivery_charge: b.packing_charge,
          discount_code: b.discount_code,
          discount_ref: b.discount_ref,
          payments: [],
          as_quote: advance > 0 && !b.override_pin,
          notes: f.remarks,
          taken_by: b.taken_by,
          override_pin: b.override_pin,
          outlet_id: b.outlet_id,
        },
        { cake: true },
      );
      db.prepare("UPDATE orders SET stage = 'punched', advance_due = ? WHERE id = ?").run(advance || null, id);
      cakeExtras.run(f.kitchen_by, f.taken_by, f.recipient_name, f.recipient_phone, f.delivery_note, id);
      return id;
    }),
  );
};
export const putCakeOrdersById = req => {
  const o = loadOrder(req.params.id);
  need(o.stage && ['quote', 'open'].includes(o.status), 'Only cake orders that are not prepared yet can be changed');
  const b = req.body || {};
  const f = cakeOrderFields(b);
  const lines = cakeItems(b).map(it => ({ ...it, line_total: round2(it.qty * it.unit_price), details: JSON.stringify(it.details) }));
  const subtotal = round2(lines.reduce((s, l) => s + l.line_total, 0));
  const discount =
    o.bill_kind === 'comp' ? subtotal : Math.min(subtotal, o.discount_flat != null ? o.discount_flat : round2((subtotal * (o.discount_pct || 0)) / 100));
  const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(o.customer_id);
  const taxed = lineTaxes(lines, discount, !!cust?.tax_exempt, o.tax_inclusive === 1);
  const delivery = Math.max(0, round2(b.packing_charge));
  const { total, round_off: roundOff } = toRupee(round2(subtotal - discount + (o.tax_inclusive === 1 ? 0 : taxed.tax) + delivery));
  need(o.paid <= total + 0.001, `${o.paid} has been paid, more than the new total of ${total}. Refund the difference first`);
  const note = b.date !== o.pickup_date ? enforceRules(orderRules({ type: 'order', pickup_date: b.date, items: lines }).violations, b.override_pin) : null;
  tx(() => {
    const customerId = cakeCustomer(f);
    db.prepare('DELETE FROM order_items WHERE order_id = ?').run(o.id);
    const ins = db.prepare(
      'INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total, details, tax_rate, tax_amount, hsn) VALUES (?,?,?,?,?,?,?,?,?,?)',
    );
    for (const l of taxed.lines) ins.run(o.id, l.product_id, l.name, l.qty, l.unit_price, l.line_total, l.details, l.tax_rate, l.tax_amount, l.hsn);
    db.prepare(
      `UPDATE orders SET customer_id = ?, fulfillment = ?, pickup_date = ?, pickup_window = ?, delivery_address = ?, delivery_charge = ?,
        subtotal = ?, discount = ?, tax = ?, total = ?, notes = ?, outlet_id = COALESCE(?, outlet_id) WHERE id = ?`,
    ).run(
      customerId,
      f.fulfillment,
      b.date,
      b.time,
      f.fulfillment === 'delivery' ? f.address : null,
      delivery,
      subtotal,
      discount,
      taxed.tax,
      total,
      f.remarks,
      activeOutlet(b.outlet_id),
      o.id,
    );
    db.prepare('UPDATE orders SET round_off = ? WHERE id = ?').run(roundOff, o.id);
    cakeExtras.run(f.kitchen_by, f.taken_by, f.recipient_name, f.recipient_phone, f.delivery_note, o.id);
    const changed = [`Modified by ${b.taken_by}`, note].filter(Boolean).join('; ');
    db.prepare(
      "UPDATE orders SET override_by = COALESCE(?, override_by), override_note = TRIM(COALESCE(override_note || '; ', '') || ?, '; ') WHERE id = ?",
    ).run(note ? requestContext().approver : null, changed, o.id);
    confirmIfDeposited(o.id);
  });
  return loadOrder(o.id);
};
export const postCakeOrdersByIdSettle = req => {
  const o = loadOrder(req.params.id);
  need(o.stage && o.status !== 'fulfilled', 'Only a cake order that has not been completed can be settled');
  need(o.status === 'ready', 'The kitchen has not marked this cake prepared yet');
  const b = req.body || {};
  const rows = db
    .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id')
    .all(o.id)
    .map(i => ({ ...i, details: i.details ? JSON.parse(i.details) : null }));
  const cake = rows.find(i => i.details?.kind === 'cake' && Array.isArray(i.details.flavours));
  need(cake, 'This order has no custom cake to settle');
  const d = cake.details,
    oldWeight = Number(d.weight) || 0;
  const qtys = Array.isArray(b.weights) ? b.weights : [];
  need(qtys.length === d.flavours.length, 'Enter the final quantity for each flavour');
  const flavours = d.flavours.map((f, i) => {
    const qty = qty3(qtys[i]);
    need(qty > 0 && qty <= 1000, `${f.name}: enter the final quantity`);
    return { ...f, qty, amount: round2(qty * f.price) };
  });
  const weight = qty3(flavours.reduce((t, f) => t + f.qty, 0));
  const changes = flavours.map((f, i) => (f.qty !== d.flavours[i].qty ? `${f.name} ${d.flavours[i].qty} → ${f.qty} ${f.uom}` : null)).filter(Boolean);
  const lines = rows.map(i => {
    if (i === cake)
      return {
        ...i,
        unit_price: round2(flavours.reduce((t, f) => t + f.amount, 0)),
        details: { ...d, flavours, weight, booked_weight: d.booked_weight ?? oldWeight },
      };
    if (i.details?.kind === 'cake_addon' && i.details.charge === 'per_unit' && Math.abs(i.qty - oldWeight) < 0.001) return { ...i, qty: weight };
    return i;
  });
  const addons = new Map(
    db
      .prepare('SELECT * FROM cake_addons WHERE active = 1')
      .all()
      .map(a => [a.id, a]),
  );
  for (const a of Array.isArray(b.addons) ? b.addons : []) {
    const x = addons.get(Number(a?.addon_id));
    need(x, "An add-on isn't on the list any more");
    const qty = x.charge === 'per_unit' ? (Number(a.qty) > 0 ? qty3(a.qty) : weight) : Math.max(1, qty3(a.qty) || 1);
    const price = x.charge === 'dynamic' ? round2(a.price) : x.price;
    need(price > 0, `${x.name}: enter its price`);
    lines.push({
      product_id: null,
      name: x.name,
      qty,
      unit_price: price,
      details: { kind: 'cake_addon', addon_id: x.id, charge: x.charge, unit: x.unit, gst_rate: x.gst_rate, added_at_settlement: true },
    });
    changes.push(`added ${x.name}${qty !== 1 ? ` × ${qty}` : ''}`);
  }
  const priced = lines.map(l => ({ ...l, line_total: round2(l.qty * l.unit_price), details: JSON.stringify(l.details) }));
  const subtotal = round2(priced.reduce((t, l) => t + l.line_total, 0));
  const discount =
    o.bill_kind === 'comp' ? subtotal : Math.min(subtotal, o.discount_flat != null ? o.discount_flat : round2((subtotal * (o.discount_pct || 0)) / 100));
  const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(o.customer_id);
  const taxed = lineTaxes(priced, discount, !!cust?.tax_exempt, o.tax_inclusive === 1);
  const { total, round_off: roundOff } = toRupee(round2(subtotal - discount + (o.tax_inclusive === 1 ? 0 : taxed.tax) + (Number(o.delivery_charge) || 0)));
  const excess = round2(o.paid - total);
  if (b.preview)
    return {
      subtotal,
      discount,
      tax: taxed.tax,
      tax_inclusive: o.tax_inclusive === 1,
      delivery_charge: Number(o.delivery_charge) || 0,
      round_off: roundOff,
      total,
      paid: o.paid,
      balance: Math.max(0, round2(total - o.paid)),
      refund: Math.max(0, excess),
    };
  // R24: the cashier returns it. A cashier settling says how; otherwise it waits on the cashier's list.
  if (excess > 0.009 && b.refund_method) need(['cash', 'card', 'upi', 'bank', 'other'].includes(b.refund_method), 'Choose how it goes back to the guest');
  const by = req.user?.name || b.taken_by || null;
  tx(() => {
    db.prepare('DELETE FROM order_items WHERE order_id = ?').run(o.id);
    const ins = db.prepare(
      'INSERT INTO order_items (order_id, product_id, name, qty, unit_price, line_total, details, tax_rate, tax_amount, hsn) VALUES (?,?,?,?,?,?,?,?,?,?)',
    );
    for (const l of taxed.lines) ins.run(o.id, l.product_id, l.name, l.qty, l.unit_price, l.line_total, l.details, l.tax_rate, l.tax_amount, l.hsn);
    db.prepare('UPDATE orders SET subtotal = ?, discount = ?, tax = ?, total = ?, round_off = ? WHERE id = ?').run(
      subtotal,
      discount,
      taxed.tax,
      total,
      roundOff,
      o.id,
    );
    if (excess > 0.009 && b.refund_method) {
      db.prepare("INSERT INTO payments (order_id, amount, method, taken_by, note) VALUES (?, ?, ?, ?, 'Refund: advance above final bill')").run(
        o.id,
        -excess,
        b.refund_method,
        by,
      );
      db.prepare('UPDATE orders SET paid = paid - ?, refund_due = 0 WHERE id = ?').run(excess, o.id);
    } else db.prepare('UPDATE orders SET refund_due = ? WHERE id = ?').run(Math.max(0, excess), o.id);
    db.prepare("UPDATE orders SET cake_settled_at = datetime('now','localtime'), cake_settled_by = ?, cashier_pending = ? WHERE id = ?").run(
      by,
      total - o.paid > 0.009 ? 1 : 0,
      o.id,
    );
    audit(o.id, 'settle', { item: changes.join('; ') || `weight ${oldWeight} kept`, old: o.total, now: total, by });
  });
  finishCake(o.id, by);
  return loadOrder(o.id);
};
// The requests for each of these lists (registered in a loop in routes.js).
export const cakeListHandlers = ({ table, body }) => ({
  add: req => {
    const v = body(req.body || {});
    const r = db
      .prepare(
        `INSERT INTO ${table} (${Object.keys(v).join(', ')}) VALUES (${Object.keys(v)
          .map(() => '?')
          .join(', ')})`,
      )
      .run(...Object.values(v));
    return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(r.lastInsertRowid);
  },
  change: req => {
    need(db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(req.params.id), 'Not found');
    const v = body(req.body || {});
    db.prepare(
      `UPDATE ${table} SET ${Object.keys(v)
        .map(k => `${k} = ?`)
        .join(', ')} WHERE id = ?`,
    ).run(...Object.values(v), req.params.id);
    return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(req.params.id);
  },
  remove: req => {
    db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(req.params.id);
    return { ok: true };
  },
});
