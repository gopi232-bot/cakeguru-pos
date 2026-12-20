// Payments and refunds: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import {
  getDueBills,
  getOrdersBulk,
  getOrdersByIdAudit,
  getPayByToken,
  getPayByTokenDone,
  getPayByTokenGo,
  getPayByTokenQrSvg,
  getPaymentRequestsById,
  postDueBillsByIdSettle,
  postOrdersByIdFeedback,
  postOrdersByIdPaymentRequests,
  postOrdersByIdReturn,
  postOrdersByIdWaive,
  postPaymentRequestsByIdCancel,
  postPaymentRequestsByIdPaid,
  postPaymentsByIdMethod,
  postRazorpayWebhook,
  postSettingsRazorpayTest,
  putOrdersByIdItems,
} from './service.js';

// Due bills: settled by finance on the dashboard (R39)
export function registerDueBills(app) {
  app.get('/api/due-bills', h(getDueBills));
  // Full or part payment, on the dashboard only: never at a till.
  app.post('/api/due-bills/:id/settle', h(postDueBillsByIdSettle));
}

// Sales returns, waive off, payment changes, feedback
export function registerReturns(app) {
  // A return is a credit note against the original bill: a bill of its own with negative amounts, so every sales total nets it off.
  // The items go back on the shelf (or are written off as waste) and the money goes back by the chosen method.
  app.post('/api/orders/:id/return', h(postOrdersByIdReturn));
  // Waive off: write off what is left on a bill (a few rupees short, a goodwill gesture). The bill total comes down by it.
  app.post('/api/orders/:id/waive', h(postOrdersByIdWaive));
  // Change how a payment was taken (e.g. cash was really UPI). Logged as an after-print change.
  app.post('/api/payments/:id/method', h(postPaymentsByIdMethod));
  app.get('/api/orders/:id/audit', h(getOrdersByIdAudit));
  app.post('/api/orders/:id/feedback', h(postOrdersByIdFeedback));
}

// Payment requests
export function registerPaymentRequests(app) {
  app.post('/api/orders/:id/payment-requests', h(postOrdersByIdPaymentRequests));
  app.get('/api/payment-requests/:id', h(getPaymentRequestsById));
  app.post('/api/payment-requests/:id/paid', h(postPaymentRequestsByIdPaid));
  app.post('/api/payment-requests/:id/cancel', h(postPaymentRequestsByIdCancel));
  // QR for the UPI payment, as SVG.
  app.get('/pay/:token/qr.svg', getPayByTokenQrSvg);
  // Customer-facing page. Shows only what the customer needs: shop, order number, items, amount.
}

// Razorpay (online payment)
export function registerRazorpay(app) {
  app.get('/pay/:token/go', getPayByTokenGo);
  // Razorpay sends the customer back here; the signature proves the result came from Razorpay.
  app.get('/pay/:token/done', getPayByTokenDone);
  // Webhook (set it up in the Razorpay dashboard for the "payment_link.paid" event).
  app.post('/razorpay/webhook', postRazorpayWebhook);
  app.post('/api/settings/razorpay-test', h(postSettingsRazorpayTest));
  app.get('/pay/:token', getPayByToken);
  // Change what's on a wholesale order. After the lock time this needs the manager PIN.
  app.put('/api/orders/:id/items', h(putOrdersByIdItems));
  // Bulk load for printing several orders at once.
  app.get('/api/orders-bulk', h(getOrdersBulk));
}
