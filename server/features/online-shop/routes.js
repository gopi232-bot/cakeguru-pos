// Online shop: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import { getShopCatalog, getShopInfo, getShopOrderByToken, postShopCheck, postShopOrder, postShopUpload } from './service.js';

// Online shop (public)
export function registerOnlineShop(app) {
  app.get('/api/shop/info', h(getShopInfo));
  app.get('/api/shop/catalog', h(getShopCatalog));
  app.post('/api/shop/check', h(postShopCheck));
  app.post('/api/shop/upload', h(postShopUpload));
  app.post('/api/shop/order', h(postShopOrder));
  app.get('/api/shop/order/:token', h(getShopOrderByToken));
}
