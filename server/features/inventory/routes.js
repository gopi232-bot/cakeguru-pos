// Stores and purchasing: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import {
  getInvAudits,
  getInvAuditsById,
  postInvAudits,
  postInvAuditsByIdApprove,
  postInvAuditsByIdRelock,
  postInvAuditsByIdReopen,
  postInvAuditsByIdSend,
  postInvAuditsByIdSendBack,
  postInvAuditsByIdSubmit,
  putInvAuditsByIdCounts,
} from './audits.js';
import { getInvHome } from './home.js';
import {
  getInvPos,
  getInvPosById,
  postInvPos,
  postInvPosByIdApprove,
  postInvPosByIdCancel,
  postInvPosByIdClose,
  postInvPosByIdReject,
} from './purchase-orders.js';
import {
  getInvPurchases,
  getInvPurchasesById,
  postInvPurchases,
  postInvPurchasesByIdReturn,
  postInvPurchasesByIdReview,
  postInvSupplierPayments,
} from './purchases.js';
import {
  deleteInvRecipesById,
  getInvMaterials,
  getInvMaterialsByIdMoves,
  getInvMaterialsExportXlsx,
  getInvMaterialsTemplateXlsx,
  getInvRecipes,
  postInvMaterials,
  postInvMaterialsImportConfirm,
  postInvMaterialsImportPreview,
  postInvProduction,
  postInvStock,
  postInvStockBulk,
  putInvMaterialsById,
  putInvRecipes,
} from './service.js';
import {
  getInvSuppliers,
  getInvSuppliersById,
  postInvSuppliers,
  postInvSuppliersByIdOwner,
  postInvSuppliersConfirmAll,
  putInvSuppliersById,
} from './suppliers.js';
import {
  getInvIndents,
  getInvTransfers,
  postInvIndents,
  postInvIndentsByIdCancel,
  postInvTransfers,
  postInvTransfersByIdCancel,
  postInvTransfersByIdReceive,
} from './transfers.js';

// Inventory: raw materials, recipes, suppliers, purchases, purchase orders, transfers
export function registerMaterials(app) {
  app.get('/api/inv/materials', h(getInvMaterials));
  app.post('/api/inv/materials', h(postInvMaterials));
  app.put('/api/inv/materials/:id', h(putInvMaterialsById));
  app.get('/api/inv/materials/template.xlsx', getInvMaterialsTemplateXlsx);
  app.get('/api/inv/materials/export.xlsx', getInvMaterialsExportXlsx);
  app.post('/api/inv/materials/import/preview', h(postInvMaterialsImportPreview));
  app.post('/api/inv/materials/import/confirm', h(postInvMaterialsImportConfirm));
  app.get('/api/inv/materials/:id/moves', h(getInvMaterialsByIdMoves));
  // Recipes: for a product (per unit, or per kg when sold by weight) or a semi-finished material (per batch of yield_qty).
  app.get('/api/inv/recipes', h(getInvRecipes));
  app.put('/api/inv/recipes', h(putInvRecipes));
  app.delete('/api/inv/recipes/:id', h(deleteInvRecipesById));
  app.post('/api/inv/stock', h(postInvStock));
  app.post('/api/inv/stock/bulk', h(postInvStockBulk));
  // Make a batch of a semi-finished material (e.g. 5 kg of buttercream): its recipe is used up and the batch is valued at that cost.
  app.post('/api/inv/production', h(postInvProduction));
}

// Suppliers
export function registerSuppliers(app) {
  app.get('/api/inv/suppliers', h(getInvSuppliers));
  app.get('/api/inv/suppliers/:id', h(getInvSuppliersById));
  app.post('/api/inv/suppliers', h(postInvSuppliers));
  // R63: the owner's own decisions on a supplier.
  app.post('/api/inv/suppliers/confirm-all', h(postInvSuppliersConfirmAll));
  app.post('/api/inv/suppliers/:id/owner', h(postInvSuppliersByIdOwner));
  app.put('/api/inv/suppliers/:id', h(putInvSuppliersById));
}

// Purchases and returns
export function registerPurchases(app) {
  app.get('/api/inv/purchases', h(getInvPurchases));
  app.get('/api/inv/purchases/:id', h(getInvPurchasesById));
  app.post('/api/inv/purchases', h(postInvPurchases));
  // R64: the owner looks at a bill. An urgent bill can be paid from here on.
  app.post('/api/inv/purchases/:id/review', h(postInvPurchasesByIdReview));
  // Send goods back: they leave this outlet's stock at the price paid, and the supplier owes us (or we owe less).
  app.post('/api/inv/purchases/:id/return', h(postInvPurchasesByIdReturn));
  app.post('/api/inv/supplier-payments', h(postInvSupplierPayments));
}

// Purchase orders
export function registerPurchaseOrders(app) {
  app.get('/api/inv/pos', h(getInvPos));
  app.get('/api/inv/pos/:id', h(getInvPosById));
  app.post('/api/inv/pos', h(postInvPos));
  app.post('/api/inv/pos/:id/approve', h(postInvPosByIdApprove));
  app.post('/api/inv/pos/:id/reject', h(postInvPosByIdReject));
  app.post('/api/inv/pos/:id/cancel', h(postInvPosByIdCancel));
  // A part-delivered order that won't be completed is closed, so it stops counting as open.
  app.post('/api/inv/pos/:id/close', h(postInvPosByIdClose));
}

// Month-end audit
export function registerAudits(app) {
  app.get('/api/inv/audits', h(getInvAudits));
  app.get('/api/inv/audits/:id', h(getInvAuditsById));
  app.post('/api/inv/audits', h(postInvAudits));
  app.put('/api/inv/audits/:id/counts', h(putInvAuditsByIdCounts));
  // Counts lock here, and only now do the differences appear.
  app.post('/api/inv/audits/:id/submit', h(postInvAuditsByIdSubmit));
  app.post('/api/inv/audits/:id/send', h(postInvAuditsByIdSend));
  app.post('/api/inv/audits/:id/approve', h(postInvAuditsByIdApprove));
  app.post('/api/inv/audits/:id/send-back', h(postInvAuditsByIdSendBack));
  // Reopening lets backdated bills in again. The stock correction already made stays.
  app.post('/api/inv/audits/:id/reopen', h(postInvAuditsByIdReopen));
  app.post('/api/inv/audits/:id/relock', h(postInvAuditsByIdRelock));
}

// Stores home
export function registerStoresHome(app) {
  app.get('/api/inv/home', h(getInvHome));
}

// Transfers and indents
export function registerTransfers(app) {
  app.get('/api/inv/transfers', h(getInvTransfers));
  app.get('/api/inv/indents', h(getInvIndents));
  // R53: the production manager asks for what production needs, at the outlet they are working at.
  app.post('/api/inv/indents', h(postInvIndents));
  app.post('/api/inv/indents/:id/cancel', h(postInvIndentsByIdCancel));
  app.post('/api/inv/transfers', h(postInvTransfers));
  app.post('/api/inv/transfers/:id/receive', h(postInvTransfersByIdReceive));
  app.post('/api/inv/transfers/:id/cancel', h(postInvTransfersByIdCancel));
}
