// The open bill at the till, kept in this browser (R139).
import { addDays, todayStr } from './basics.js';

export const freshCart = () => ({
  mode: 'sale',
  tab: null,
  lines: [],
  customer: null,
  discount: { code: null, pct: 0, name: '', ref: '' },
  rewards: 0,
  fulfillment: 'pickup',
  pickup_date: addDays(todayStr(), 1),
  pickup_window: '',
  address: '',
  delivery_charge: 0,
  notes: '',
  extra: { pax: '', served_by: '', platform: '', platform_order_no: '', tip: '', tip_method: 'cash' },
  offer: null,
});
export let cart = freshCart();
// R139: the open cart is kept in this browser, so a refresh or a dropped connection loses nothing typed.
// A table's items are on the server already; only what is not sent yet is kept here. Signing out of the till clears it.
export const CART_KEY = 'bw_open_cart';
export function keepCart() {
  try {
    if (cart.lines.length || cart.customer) localStorage.setItem(CART_KEY, JSON.stringify({ ...cart, tab: null, kept_at: Date.now() }));
    else localStorage.removeItem(CART_KEY);
  } catch {
    /* the browser may not allow it */
  }
}
export function restoreCart() {
  if (cart.lines.length || cart.customer) return;
  try {
    const { kept_at, ...kept } = JSON.parse(localStorage.getItem(CART_KEY)) || {};
    if (!kept.lines?.length || Date.now() - kept_at > 12 * 3600_000) return;
    cart = { ...freshCart(), ...kept, tab: null };
    for (const l of cart.lines) l.key = ++lineKey;
  } catch {
    /* nothing usable kept */
  }
}
export const forgetCart = () => {
  try {
    localStorage.removeItem(CART_KEY);
  } catch {
    /* nothing kept */
  }
};
export let lineKey = 0;

// Other screen files change these through here (a module's own variables cannot be set from outside).
export const nextLineKey = () => ++lineKey;
export const setCart = v => {
  cart = v;
};
