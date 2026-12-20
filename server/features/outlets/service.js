// Outlets, outlet menus, dispatch slots and indents: the rules.
// What this feature needs from others comes in through `useOutletDeps` (set once by routes.js), never by reading their tables.
import { HttpError, need } from '../../lib/http.js';
import { addDaysStr, fmtShort, isDate, nowLocal, today } from '../../lib/dates.js';
import { round2 } from '../../lib/money.js';
import { cleanText } from '../../lib/text.js';
import { requestContext } from '../../platform/context.js';
import * as data from './data.js';
import { can } from '../staff/rights.js';
import { modules } from '../../app-parts.js';
import { userView } from '../staff/sign-in.js';
import { productRows } from '../products/service.js';
import { managerOk } from '../orders/service.js';
import { moveStock } from '../stock/service.js';

export const { outletById } = data;
export const activeOutlet = id => {
  const o = id && outletById(id);
  return o?.active ? o.id : null;
};

const here = () => requestContext().outletId;

// ----- Outlets -----
const outletRow = o => ({ ...o, kitchen: o.supplied_by ? outletById(o.supplied_by)?.name : null });
export const outletList = user => ({ outlets: data.listOutlets().map(outletRow), current: here(), can_switch: !user.home_outlet || can(user, 'manage') });
function outletValues(b) {
  const name = String(b.name || '').trim();
  need(name, 'Give the outlet a name');
  const kind = b.kind === 'kitchen' ? 'kitchen' : 'shop';
  const sup = b.supplied_by ? Number(b.supplied_by) : null;
  if (sup) need(outletById(sup)?.kind === 'kitchen', 'An outlet can only be supplied by a central kitchen');
  return [
    name,
    String(b.code || '')
      .trim()
      .toUpperCase()
      .slice(0, 8) || null,
    kind,
    String(b.address || '').trim() || null,
    String(b.phone || '').trim() || null,
    sup,
    b.online_pickup === false || b.online_pickup === 0 ? 0 : 1,
    b.active === false || b.active === 0 ? 0 : 1,
  ];
}
// R126: the plan's number of outlets (a central kitchen counts as one). Outlets already open are never closed.
function outletRoom(active, id = 0) {
  const limit = modules.plan()?.outlet_limit;
  if (!limit || !active || outletById(id)?.active) return;
  need(data.countActiveOutlets() < limit, `Your BakeWise plan has ${limit} outlet${limit === 1 ? '' : 's'}. Ask BakeWise to add another`);
}
export function addOutlet(b) {
  outletRoom(outletValues(b)[7]);
  return outletRow(outletById(data.insertOutlet(outletValues(b))));
}
export function changeOutlet(id, b) {
  need(outletById(id), 'Unknown outlet');
  const v = outletValues(b);
  need(v[5] !== id, "An outlet can't supply itself");
  outletRoom(v[7], id);
  if (!v[7]) need(data.countActiveOutlets(id) > 0, 'Keep at least one active outlet');
  data.updateOutlet(id, v);
  return outletRow(outletById(id));
}
// Work at another outlet (managers, or staff without a home outlet).
export function switchOutlet(user, outletId) {
  const id = activeOutlet(outletId);
  need(id, 'Unknown outlet');
  if (user.home_outlet && id !== user.home_outlet) need(can(user, 'manage'), `${user.name} works at ${outletById(user.home_outlet).name} only`);
  data.setSessionOutlet(user.session_token, id);
  requestContext().outletId = id;
  return { user: userView(user) };
}
export const setDeviceOutlet = (deviceId, outletId) => {
  data.setDeviceOutlet(deviceId, activeOutlet(outletId));
  return { ok: true };
};

// ----- Outlet menus: what each outlet sells, at what price, and the par stock it keeps -----
export function outletMenu(id) {
  need(outletById(id), 'Unknown outlet');
  return productRows('WHERE p.active = 1 AND p.wholesale_only = 0', [], { outlet: Number(id) }).map(p => ({
    id: p.id,
    name: p.name,
    category: p.category,
    kind: p.kind,
    base_price: p.base_price,
    price: p.outlet_price,
    active: p.outlet_active,
    par: p.par,
    stock: p.stock,
    track_stock: p.track_stock,
  }));
}
function saveMenuRow(outletId, r) {
  const active = r.active === false || r.active === 0 ? 0 : 1;
  const price = r.price === '' || r.price == null ? null : round2(r.price);
  const par = r.par === '' || r.par == null ? null : Math.max(0, round2(r.par));
  need(price == null || price >= 0, 'Prices cannot be negative');
  need(price == null || data.productKind(r.product_id) !== 'sized', 'An item with variations takes its prices from the variations');
  // A row only exists when something differs from the defaults.
  if (active && price == null && par == null) data.deleteMenuRow(outletId, r.product_id);
  else data.upsertMenuRow(outletId, r.product_id, active, price, par);
}
export function saveMenu(id, list) {
  need(outletById(id), 'Unknown outlet');
  const items = Array.isArray(list) ? list : [];
  data.transaction(() => {
    for (const r of items) saveMenuRow(id, { ...r, product_id: Number(r.product_id) });
  });
  return { ok: true, count: items.length };
}
// Copies one outlet's menu (what is sold, prices, par stock) to other outlets.
export function copyMenu(from, list) {
  need(outletById(from), 'Unknown outlet');
  const to = (Array.isArray(list) ? list : []).map(Number).filter(t => t !== from && outletById(t));
  need(to.length, 'Choose the outlets to copy to');
  data.transaction(() => {
    for (const t of to) data.copyMenu(from, t);
  });
  return { ok: true, copied_to: to.length };
}
// Raise or lower prices at some outlets by a percentage or an amount, optionally one category, rounded.
export function changePrices(b) {
  const outlets = (Array.isArray(b.outlet_ids) ? b.outlet_ids : []).map(Number).filter(id => outletById(id));
  need(outlets.length, 'Choose at least one outlet');
  const value = Number(b.value);
  need(Number.isFinite(value) && value !== 0, 'Enter the change');
  if (b.mode === 'pct') need(value > -90 && value < 500, 'The percentage looks wrong');
  const step = [1, 5, 10].includes(Number(b.round)) ? Number(b.round) : 1;
  const prods = data.pricedProducts(b.category);
  let n = 0;
  data.transaction(() => {
    for (const o of outlets)
      for (const pr of prods) {
        const row = data.menuRow(o, pr.id);
        const now = row?.price ?? pr.price;
        const next = Math.max(0, Math.round((b.mode === 'pct' ? now * (1 + value / 100) : now + value) / step) * step);
        saveMenuRow(o, { product_id: pr.id, active: row ? row.active : 1, price: next === pr.price ? null : next, par: row?.par ?? null });
        n++;
      }
  });
  return { ok: true, updated: n };
}

// ----- Dispatch slots (when the kitchen sends stock, and when orders for each run close) -----
export const slotList = kitchen => data.listSlots(kitchen);
function slotValues(b) {
  const kitchen = outletById(b.kitchen_id);
  need(kitchen?.kind === 'kitchen', 'Choose a central kitchen');
  const name = String(b.name || '').trim();
  need(name, 'Name the slot, e.g. Morning run');
  const hm = v => (/^\d{2}:\d{2}$/.test(String(v || '')) ? v : null);
  need(hm(b.cutoff_time), 'Set the cut-off time');
  const days = Math.max(0, Math.min(7, Math.round(Number(b.cutoff_days) || 0)));
  return [kitchen.id, name, hm(b.dispatch_time), b.cutoff_time, days, b.active === false || b.active === 0 ? 0 : 1];
}
export const addSlot = b => data.slotById(data.insertSlot(slotValues(b)));
export function changeSlot(id, b) {
  data.updateSlot(id, slotValues(b));
  return data.slotById(id);
}

// ----- Indents: an outlet asks its kitchen for stock for a date and slot -----
const slotCutoff = (slot, date) => `${addDaysStr(date, -slot.cutoff_days)} ${slot.cutoff_time}:00`;
function indentView(i) {
  const items = data.indentItemsNamed(i.id);
  const slot = i.slot_id ? data.slotById(i.slot_id) : null;
  return {
    ...i,
    outlet: outletById(i.outlet_id)?.name,
    kitchen: outletById(i.kitchen_id)?.name,
    slot: slot?.name || null,
    cutoff: slot ? slotCutoff(slot, i.date) : null,
    items,
  };
}
const indentNow = id => indentView(data.indentById(id));
// Suggested quantities: par stock minus what the outlet holds now, minus what it already asked for that day.
export function suggestIndent(q) {
  const date = isDate(q.date) ? q.date : addDaysStr(today(), 1);
  const asked = new Map(data.askedByProduct(here(), date, Number(q.except) || 0).map(r => [r.product_id, r.q]));
  return productRows("WHERE p.active = 1 AND p.kind = 'standard' AND p.wholesale_only = 0 AND COALESCE(op.active, 1) = 1", [], { outlet: here() }).map(p => ({
    product_id: p.id,
    name: p.name,
    category: p.category,
    par: p.par,
    stock: p.stock,
    asked: asked.get(p.id) || 0,
    suggested: p.par ? Math.max(0, Math.ceil(p.par - Math.max(0, p.stock) - (asked.get(p.id) || 0))) : 0,
  }));
}
export const indentList = q => data.listIndents(here(), isDate(q.from) ? q.from : null).map(indentView);
function cleanIndentItems(list) {
  const items = (Array.isArray(list) ? list : [])
    .map(it => ({ product_id: Number(it.product_id), qty: round2(it.qty) }))
    .filter(it => it.product_id && it.qty > 0);
  for (const it of items) need(data.isStandardProduct(it.product_id), 'Unknown product');
  return items;
}
// Submitting after the slot's cut-off needs a manager (their PIN comes in the x-manager-pin header).
function checkCutoff(user, pin, slot, date) {
  if (nowLocal() <= slotCutoff(slot, date)) return null;
  if (pin && managerOk(pin)) return requestContext().approver;
  if (can(user, 'approve')) return user.name;
  throw new HttpError(
    403,
    `Orders for the ${slot.name} on ${fmtShort(date)} closed at ${slot.cutoff_time}${slot.cutoff_days ? ` ${slot.cutoff_days === 1 ? 'the day before' : `${slot.cutoff_days} days before`}` : ''}`,
    { code: 'FORBIDDEN', need: 'manage' },
  );
}
export function addIndent(user, pin, b) {
  const outlet = outletById(here());
  need(outlet.supplied_by, `${outlet.name} isn't supplied by a central kitchen — set that under Outlets`);
  need(isDate(b.date) && b.date >= today(), 'Choose the delivery date');
  const slot = data.activeSlotOfKitchen(Number(b.slot_id), outlet.supplied_by);
  need(slot, 'Choose a dispatch slot');
  const items = cleanIndentItems(b.items);
  need(items.length, 'Add at least one item');
  const lateBy = b.submit ? checkCutoff(user, pin, slot, b.date) : null;
  const id = data.transaction(() => {
    const id = data.insertIndent({
      outletId: outlet.id,
      kitchenId: outlet.supplied_by,
      slotId: slot.id,
      date: b.date,
      submit: !!b.submit,
      note: String(b.note || '').trim() || null,
      by: user.name,
      lateBy,
    });
    data.replaceIndentItems(id, items);
    return id;
  });
  return indentNow(id);
}
export function changeIndent(user, pin, id, b) {
  const i = data.indentOfOutlet(id, here());
  need(i, 'Indent not found');
  need(['draft', 'submitted'].includes(i.status), `This indent is already ${i.status}`);
  const slot = data.slotById(i.slot_id);
  const items = cleanIndentItems(b.items);
  need(items.length, 'Add at least one item — or cancel the indent');
  const submit = i.status === 'submitted' || b.submit;
  const lateBy = submit && slot ? checkCutoff(user, pin, slot, i.date) : null;
  data.transaction(() => {
    data.replaceIndentItems(i.id, items);
    data.updateIndentStatus(i.id, {
      status: submit ? 'submitted' : 'draft',
      note: String(b.note || '').trim() || null,
      submittedBy: submit ? user.name : null,
      submittedAt: submit ? nowLocal() : null,
      lateBy,
    });
  });
  return indentNow(i.id);
}
export function cancelIndent(id) {
  const i = data.indentOfOutlet(id, here());
  need(i && ['draft', 'submitted'].includes(i.status), 'Only indents not yet dispatched can be cancelled');
  data.cancelIndent(i.id);
  return { ok: true };
}
// The kitchen's view: everything its outlets asked for on a date, by slot, with totals to make.
export function kitchenDay(q) {
  const date = isDate(q.date) ? q.date : today();
  const list = data.kitchenIndents(here(), date).map(indentView);
  const totals = new Map();
  for (const i of list)
    for (const it of i.items) {
      const t = totals.get(it.product_id) || { product_id: it.product_id, name: it.name, category: it.category, requested: 0, dispatched: 0 };
      t.requested = round2(t.requested + it.qty_requested);
      t.dispatched = round2(t.dispatched + (it.qty_dispatched || 0));
      totals.set(it.product_id, t);
    }
  const slots = data.activeSlotsOfKitchen(here());
  return {
    date,
    indents: list,
    totals: [...totals.values()].sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)),
    slots,
    is_kitchen: outletById(here())?.kind === 'kitchen',
  };
}
const givenQty = list => new Map((Array.isArray(list) ? list : []).map(it => [Number(it.product_id), round2(it.qty)]));
// Kitchen sends it: stock leaves the kitchen.
export function dispatchIndent(user, id, list) {
  const i = data.indentOfKitchen(id, here());
  need(i, 'This indent is not for this kitchen');
  need(i.status === 'submitted', i.status === 'draft' ? 'The outlet has not submitted this indent yet' : `Already ${i.status}`);
  const given = givenQty(list);
  const items = data.indentItems(i.id);
  const to = outletById(i.outlet_id).name;
  data.transaction(() => {
    for (const it of items) {
      const q = Math.max(0, given.has(it.product_id) ? given.get(it.product_id) : it.qty_requested);
      data.setDispatchedQty(i.id, it.product_id, q);
      moveStock(it.product_id, -q, 'transfer_out', { reason: `Indent #${i.id} to ${to}`, by: user.name, outlet: i.kitchen_id });
    }
    data.markDispatched(i.id, user.name);
  });
  return indentNow(i.id);
}
// R58: the production manager can send finished goods nobody asked for; the shop counts them in the same way.
export function sendFromKitchen(user, b) {
  const kitchen = outletById(here());
  need(kitchen?.kind === 'kitchen', 'Finished goods are sent from a kitchen: switch to it first');
  const to = outletById(activeOutlet(b.to_outlet));
  need(to && to.id !== kitchen.id, 'Choose the shop it goes to');
  const items = (Array.isArray(b.items) ? b.items : []).map(it => ({ product_id: Number(it.product_id), qty: round2(it.qty) })).filter(it => it.qty > 0);
  need(items.length, 'Enter what is going');
  need(
    items.every(it => data.productExists(it.product_id)),
    'Unknown product',
  );
  const id = data.transaction(() => {
    const iid = data.insertSentIndent({
      outletId: to.id,
      kitchenId: kitchen.id,
      date: today(),
      note: cleanText(b.note, 200) || 'Sent without an indent',
      by: user.name,
    });
    for (const it of items) {
      data.insertSentItem(iid, it.product_id, it.qty);
      moveStock(it.product_id, -it.qty, 'transfer_out', { reason: `Sent to ${to.name}`, by: user.name, outlet: kitchen.id });
    }
    return iid;
  });
  return indentNow(id);
}
// The outlet checks what arrived: stock comes in; any shortfall stays on record.
export function receiveIndent(user, id, list) {
  const i = data.indentOfOutlet(id, here());
  need(i, 'Indent not found');
  need(i.status === 'dispatched', i.status === 'received' ? 'Already received' : 'The kitchen has not dispatched this yet');
  const given = givenQty(list);
  const items = data.indentItems(i.id);
  const from = outletById(i.kitchen_id).name;
  data.transaction(() => {
    for (const it of items) {
      const q = Math.max(0, given.has(it.product_id) ? given.get(it.product_id) : it.qty_dispatched || 0);
      data.setReceivedQty(i.id, it.product_id, q);
      moveStock(it.product_id, q, 'transfer_in', { reason: `Indent #${i.id} from ${from}`, by: user.name, outlet: i.outlet_id });
    }
    data.markReceived(i.id, user.name);
  });
  return indentNow(i.id);
}
