// Billing: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import {
  getCalendar,
  getCustomersByIdWallet,
  getDiscountCodes,
  getEinvoiceJson,
  getGiftCards,
  getOrdersByIdEinvoiceJson,
  getOrdersByIdIrnQrSvg,
  getRushCashiers,
  patchOrdersById,
  postCustomersByIdWallet,
  postDiscountCodes,
  postGiftCards,
  postManagerCheck,
  postOffersCheck,
  postOrdersByIdFulfill,
  postOrdersByIdPayments,
  postOrdersByIdPrinted,
  postOrdersByIdRefundOut,
  postOrdersByIdToCashier,
  postRushCashiersById,
  putDiscountCodesById,
  putGiftCardsById,
  putOrdersByIdIrn,
} from './service.js';

// Discount codes (owner only; the till lists the active ones)
export function registerDiscountCodes(app) {
  app.get('/api/discount-codes', h(getDiscountCodes));
  app.post('/api/discount-codes', h(postDiscountCodes));
  app.put('/api/discount-codes/:id', h(putDiscountCodesById));
  app.get('/api/calendar', h(getCalendar));
  app.post('/api/manager-check', h(postManagerCheck));
}

// Rush hour (R38): finance lets a biller collect too, from the dashboard
export function registerCollect(app) {
  app.get('/api/rush-cashiers', h(getRushCashiers));
  app.post('/api/rush-cashiers/:id', h(postRushCashiersById));
  // The bill was printed: later prints are marked "Duplicate Copy".
  app.post('/api/orders/:id/printed', h(postOrdersByIdPrinted));
  app.patch('/api/orders/:id', h(patchOrdersById));
  // R24, R34: the cashier pays out what is owed back to the guest.
  app.post('/api/orders/:id/refund-out', h(postOrdersByIdRefundOut));
  app.post('/api/orders/:id/payments', h(postOrdersByIdPayments));
  // R2, R23: at pickup the biller sends the balance to the cashier; the order is handed over once it is paid.
  app.post('/api/orders/:id/to-cashier', h(postOrdersByIdToCashier));
  // Pickup / delivery handover: optionally takes the final payment, then marks fulfilled.
  app.post('/api/orders/:id/fulfill', h(postOrdersByIdFulfill));
}

// After-print audit, settlement, offers, wallet, gift cards, platforms
export function registerSettlement(app) {
  app.post('/api/offers/check', h(postOffersCheck));
  // Wallet: top up (the money is taken now, by cash into the drawer or another method) and look at the history.
  app.get('/api/customers/:id/wallet', h(getCustomersByIdWallet));
  app.post('/api/customers/:id/wallet', h(postCustomersByIdWallet));
  // Gift cards: sold for money now, spent later as a payment method.
  app.get('/api/gift-cards', h(getGiftCards));
  app.post('/api/gift-cards', h(postGiftCards));
  app.put('/api/gift-cards/:id', h(putGiftCardsById));
}

// E-invoice (GST IRN)
export function registerEInvoice(app) {
  app.get('/api/orders/:id/einvoice.json', getOrdersByIdEinvoiceJson);
  // Every B2B bill in a period without an IRN yet, for a bulk upload.
  app.get('/api/einvoice.json', getEinvoiceJson);
  app.put('/api/orders/:id/irn', h(putOrdersByIdIrn));
  app.get('/api/orders/:id/irn-qr.svg', getOrdersByIdIrnQrSvg);
}
