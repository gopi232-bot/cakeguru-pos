// Stock: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import { deleteProductsById, getProductsByIdBatches, getProductsByIdMovements, postProductsByIdStock, postStockBulk } from './service.js';

// Stock
export function registerStock(app) {
  app.post('/api/products/:id/stock', h(postProductsByIdStock));
  // Several products at once: the morning bake, a delivery, or end-of-shift waste.
  app.post('/api/stock/bulk', h(postStockBulk));
  app.get('/api/products/:id/batches', h(getProductsByIdBatches));
  app.get('/api/products/:id/movements', h(getProductsByIdMovements));
  app.delete('/api/products/:id', h(deleteProductsById));
}
