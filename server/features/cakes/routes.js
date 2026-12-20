// Cakes: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import {
  cakeMenuTables,
  deleteCakeSelectionsById,
  deleteCakeSizesById,
  deleteCakeTemplatesById,
  getCakeConfig,
  getCakeMenu,
  postCakeOrders,
  postCakeOrdersByIdSettle,
  postCakePrice,
  postCakeSelections,
  postCakeSelectionsReorder,
  postCakeSizes,
  postCakeTemplates,
  postUploads,
  postUploadsAudio,
  putCakeOrdersById,
  putCakeSelectionsById,
  putCakeSizesById,
  putCakeSizesByIdExclusions,
  putCakeTemplatesById,
  cakeListHandlers,
} from './service.js';
import {
  getCakeKitchen,
  getCakeKitchenBoard,
  getDispatch,
  postCakeKitchenByIdAssign,
  postCakeKitchenByIdPrepared,
  postCakeKitchenPhoto,
  postDispatchByIdDelivered,
} from './kitchen.js';

// Custom cake configuration
export function registerCakeConfig(app) {
  app.get('/api/cake-config', h(getCakeConfig));
  app.post('/api/cake-templates', h(postCakeTemplates));
  app.put('/api/cake-templates/:id', h(putCakeTemplatesById));
  app.delete('/api/cake-templates/:id', h(deleteCakeTemplatesById));
  app.post('/api/cake-sizes', h(postCakeSizes));
  app.put('/api/cake-sizes/:id', h(putCakeSizesById));
  app.put('/api/cake-sizes/:id/exclusions', h(putCakeSizesByIdExclusions));
  app.delete('/api/cake-sizes/:id', h(deleteCakeSizesById));
  app.post('/api/cake-selections', h(postCakeSelections));
  app.put('/api/cake-selections/:id', h(putCakeSelectionsById));
  app.post('/api/cake-selections/reorder', h(postCakeSelectionsReorder));
  app.delete('/api/cake-selections/:id', h(deleteCakeSelectionsById));
  app.post('/api/cake-price', h(postCakePrice));
  app.post('/api/uploads/audio', h(postUploadsAudio));
}

// Photo uploads (inspiration / print images)
export function registerPhotoUploads(app) {
  app.post('/api/uploads', h(postUploads));
}

// Cake order form
export function registerCakeForm(app) {
  app.get('/api/cake-menu', h(getCakeMenu));
  for (const [path, { table, body }] of Object.entries(cakeMenuTables)) {
    const s = cakeListHandlers({ table, body });
    app.post(`/api/${path}`, h(s.add));
    app.put(`/api/${path}/:id`, h(s.change));
    // Orders keep their own copy of names and prices, so deleting from a list is safe.
    app.delete(`/api/${path}/:id`, h(s.remove));
  }
  app.post('/api/cake-orders', h(postCakeOrders));
  // Modify a cake order until the kitchen has prepared it. Payments stay; the discount code's % is applied again.
  app.put('/api/cake-orders/:id', h(putCakeOrdersById));
  // R27: once the kitchen has prepared it, the biller settles the cake and the final bill goes to the cashier.
  // Settlement: the finished cake's actual weight and any add-ons put on in the kitchen. Only these change:
  // each flavour keeps its booked rate, per-unit add-ons that followed the weight follow it again, existing add-ons,
  // design, guest, dates and payments stay. If the advance is now more than the bill, the difference goes back.
  app.post('/api/cake-orders/:id/settle', h(postCakeOrdersByIdSettle));
  // A confirmed cake order goes straight to the kitchen: it waits (stage 'punched') until the kitchen starts it with a
  // chef ('inprocess', with the chef's name), then marks it prepared. Quotes wait for their advance.
  app.get('/api/cake-kitchen', h(getCakeKitchen));
  // R25: the board, by delivery date. With no dates it shows today; a delayed cake stays on Delayed, whatever day it was due.
  app.get('/api/cake-kitchen/board', h(getCakeKitchenBoard));
  app.post('/api/cake-kitchen/photo', h(postCakeKitchenPhoto));
  // R25: anyone in the kitchen starts a cake with the chef who will make it, or moves it to another chef.
  app.post('/api/cake-kitchen/:id/assign', h(postCakeKitchenByIdAssign));
  // R25: prepared needs the photo of the finished cake. It can also go into the cake album. From here the order is with sales.
  app.post('/api/cake-kitchen/:id/prepared', h(postCakeKitchenByIdPrepared));
  // Dispatch: prepared deliveries with where to go and what to collect; the rider marks them delivered.
  app.get('/api/dispatch', h(getDispatch));
  app.post('/api/dispatch/:id/delivered', h(postDispatchByIdDelivered));
}
