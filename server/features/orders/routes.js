// Orders: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import { getMyBusiness, getOrders, getOrdersById, getToday, postCheckOrder, postOrders, datedListHandlers } from './service.js';
import { postEstimatesByIdConvert, postEstimatesByIdReturn, postEstimatesByIdVoid } from './estimates.js';

// Seasons & closures
export function registerSeasons(app) {
  for (const table of ['seasons', 'closures']) {
    const s = datedListHandlers(table);
    app.get(`/api/${table}`, h(s.list));
    app.post(`/api/${table}`, h(s.add));
    app.put(`/api/${table}/:id`, h(s.change));
    app.delete(`/api/${table}/:id`, h(s.remove));
  }
}

// Order rules
export function registerOrderRules(app) {
  app.post('/api/check-order', h(postCheckOrder));
}

// Orders
export function registerOrders(app) {
  app.get('/api/orders', h(getOrders));
  // Home screen: everything due on a date that isn't a walk-in sale.
  // R84: what this person brought in, for incentives. A return comes off the biller of the original bill, whoever handled it.
  app.get('/api/my-business', h(getMyBusiness));
  app.get('/api/today', h(getToday));
  app.get('/api/orders/:id', h(getOrdersById));
  app.post('/api/orders', h(postOrders));
}

// Estimates (R3, R36)
export function registerEstimates(app) {
  // Payment in full (or the cashier's acceptance of a due or complimentary bill) makes the tax invoice, the KOTs and the stock move, together.
  app.post('/api/estimates/:id/convert', h(postEstimatesByIdConvert));
  // R36: the same estimate, with its number, goes back to the biller's held bills to be changed. Its stock is free again until it is sent back.
  app.post('/api/estimates/:id/return', h(postEstimatesByIdReturn));
  // R35: the customer doesn't want it. No invoice was made, so nothing else needs undoing.
  app.post('/api/estimates/:id/void', h(postEstimatesByIdVoid));
}
