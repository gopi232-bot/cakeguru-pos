// Products: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import { postBundlePrice, postBundles, putBundlesById } from './bundles.js';
import {
  deleteDepartmentsById,
  getDepartments,
  getProducts,
  getProductsFormatXlsx,
  getProductsMenuXlsx,
  postDepartments,
  postProducts,
  postProductsUploadConfirm,
  postProductsUploadPreview,
  putDepartmentsById,
  putProductsById,
} from './service.js';

// Products
export function registerProducts(app) {
  app.get('/api/products', h(getProducts));
  // R78: the menu format, the current menu in that format, and the upload.
  app.get('/api/products/format.xlsx', getProductsFormatXlsx);
  app.get('/api/products/menu.xlsx', getProductsMenuXlsx);
  app.post('/api/products/upload/preview', h(postProductsUploadPreview));
  app.post('/api/products/upload/confirm', h(postProductsUploadConfirm));
  app.post('/api/products', h(postProducts));
  app.put('/api/products/:id', h(putProductsById));
}

// Bundles
export function registerBundles(app) {
  app.post('/api/bundles', h(postBundles));
  app.put('/api/bundles/:id', h(putBundlesById));
  app.post('/api/bundle-price', h(postBundlePrice));
}

// Departments
export function registerDepartments(app) {
  app.get('/api/departments', h(getDepartments));
  app.post('/api/departments', h(postDepartments));
  app.put('/api/departments/:id', h(putDepartmentsById));
  app.delete('/api/departments/:id', h(deleteDepartmentsById));
}
