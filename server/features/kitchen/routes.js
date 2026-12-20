// Kitchen tickets and tables: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import {
  deleteHeldCartsById,
  deleteKitchenCountersById,
  getHeldCarts,
  getKitchenCounters,
  getKots,
  postHeldCarts,
  postHeldCartsByIdResume,
  postKitchenCounters,
  postKitchenCountersByIdTestPrint,
  postKotsByIdAccept,
  postKotsByIdDone,
  putKitchenCountersById,
} from './service.js';
import { getTabs, getTabsById, postTabs, postTabsByIdBill, postTabsByIdItems, postTabsByIdItemsByItemVoid, postTabsByIdVoid, putTabsById } from './tables.js';

// KOT board: the live kitchen accepts a ticket, then finishes it (R79, KOT process time)
export function registerKotBoard(app) {
  app.get('/api/kots', h(getKots));
  app.post('/api/kots/:id/accept', h(postKotsByIdAccept));
  app.post('/api/kots/:id/done', h(postKotsByIdDone));
}

// Live kitchen: counters and KOTs
export function registerKitchen(app) {
  app.get('/api/held-carts', h(getHeldCarts));
  app.post('/api/held-carts', h(postHeldCarts));
  app.post('/api/held-carts/:id/resume', h(postHeldCartsByIdResume));
  // R5: a deleted held bill stays on record with who deleted it and why.
  app.delete('/api/held-carts/:id', h(deleteHeldCartsById));
  app.get('/api/kitchen-counters', h(getKitchenCounters));
  app.post('/api/kitchen-counters', h(postKitchenCounters));
  app.put('/api/kitchen-counters/:id', h(putKitchenCountersById));
  app.post('/api/kitchen-counters/:id/test-print', h(postKitchenCountersByIdTestPrint));
  app.delete('/api/kitchen-counters/:id', h(deleteKitchenCountersById));
}

// Dine-in tables
export function registerTables(app) {
  app.get('/api/tabs', h(getTabs));
  app.get('/api/tabs/:id', h(getTabsById));
  app.post('/api/tabs', h(postTabs));
  app.put('/api/tabs/:id', h(putTabsById));
  // A round: the new items go on the table, and the kitchen gets KOTs for the ones it makes.
  app.post('/api/tabs/:id/items', h(postTabsByIdItems));
  // Taking an item off a table after it was sent needs a manager; its counter gets a cancel KOT.
  app.post('/api/tabs/:id/items/:item/void', h(postTabsByIdItemsByItemVoid));
  // Cancel a whole table (opened by mistake, or the guests left). With items on it a manager approves.
  app.post('/api/tabs/:id/void', h(postTabsByIdVoid));
  // The bill: a walk-in sale of everything on the table, paid like any other (discount codes, due and complimentary bills too).
  // Its KOTs were printed round by round, so none print now.
  app.post('/api/tabs/:id/bill', h(postTabsByIdBill));
}
