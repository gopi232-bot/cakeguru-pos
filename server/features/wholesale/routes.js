// Wholesale: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import { getWholesaleAccounts, getWholesaleByCidStatement, getWholesaleInvoices, postWholesaleByCidCredits, postWholesaleByCidPayments } from './invoices.js';
import {
  getCustomersByIdPortalUsers,
  getPortalCatalog,
  getPortalInvoices,
  getPortalInvoicesById,
  getPortalMe,
  getPortalOrders,
  getPortalStatement,
  postCustomersByIdPortalUsers,
  postPortalAccept,
  postPortalInviteInfo,
  postPortalInvoicesByIdPay,
  postPortalLogin,
  postPortalLogout,
  postPortalOrders,
  postPortalUsersByIdInvite,
  putPortalOrdersByIdItems,
  putPortalUsersById,
} from './portal.js';
import {
  deleteAddressesById,
  deleteWholesaleMenusById,
  getWholesaleByCidCatalog,
  getWholesaleMenus,
  postCustomersByIdAddresses,
  postWholesaleMenus,
  putAddressesById,
  putCustomersByIdMenus,
  putWholesaleMenusById,
} from './service.js';
import { deleteStandingOrdersById, getStandingOrders, postWholesaleGenerate, putWholesaleByCidStanding } from './standing.js';

// Wholesale: menus, pricing, rules
export function registerWholesale(app) {
  app.get('/api/wholesale-menus', h(getWholesaleMenus));
  app.post('/api/wholesale-menus', h(postWholesaleMenus));
  app.put('/api/wholesale-menus/:id', h(putWholesaleMenusById));
  app.delete('/api/wholesale-menus/:id', h(deleteWholesaleMenusById));
  // What one account can order, at its price, menu items first.
  app.get('/api/wholesale/:cid/catalog', h(getWholesaleByCidCatalog));
  app.post('/api/customers/:id/addresses', h(postCustomersByIdAddresses));
  app.put('/api/addresses/:id', h(putAddressesById));
  app.delete('/api/addresses/:id', h(deleteAddressesById));
  app.put('/api/customers/:id/menus', h(putCustomersByIdMenus));
}

// Wholesale standing orders
export function registerStanding(app) {
  app.get('/api/standing-orders', h(getStandingOrders));
  // Replaces one account's weekly grid for one address (or for "no address" when address_id is empty).
  app.put('/api/wholesale/:cid/standing', h(putWholesaleByCidStanding));
  app.delete('/api/standing-orders/:id', h(deleteStandingOrdersById));
  app.post('/api/wholesale/generate', h(postWholesaleGenerate));
}

// Wholesale: invoices, credits, payments, statements
export function registerWholesaleInvoices(app) {
  app.get('/api/wholesale/invoices', h(getWholesaleInvoices));
  app.get('/api/wholesale/accounts', h(getWholesaleAccounts));
  app.post('/api/wholesale/:cid/credits', h(postWholesaleByCidCredits));
  // One payment spread over invoices: chosen ones in order, else oldest first. Account credit can go first;
  // anything left over is kept as account credit.
  app.post('/api/wholesale/:cid/payments', h(postWholesaleByCidPayments));
  // Statement: delivered invoices add, payments and credits subtract. Credit applied from the account
  // is an allocation, not new money, so only the credit's creation counts.
  app.get('/api/wholesale/:cid/statement', h(getWholesaleByCidStatement));
}

// Wholesale portal
export function registerPortal(app) {
  app.post('/api/portal/invite-info', h(postPortalInviteInfo));
  app.post('/api/portal/accept', h(postPortalAccept));
  app.post('/api/portal/login', h(postPortalLogin));
  app.post('/api/portal/logout', h(postPortalLogout));
  app.get('/api/portal/me', h(getPortalMe));
  app.get('/api/portal/catalog', h(getPortalCatalog));
  app.get('/api/portal/orders', h(getPortalOrders));
  app.post('/api/portal/orders', h(postPortalOrders));
  app.put('/api/portal/orders/:id/items', h(putPortalOrdersByIdItems));
  app.get('/api/portal/invoices', h(getPortalInvoices));
  app.get('/api/portal/invoices/:id', h(getPortalInvoicesById));
  app.post('/api/portal/invoices/:id/pay', h(postPortalInvoicesByIdPay));
  app.get('/api/portal/statement', h(getPortalStatement));
  app.get('/api/customers/:id/portal-users', h(getCustomersByIdPortalUsers));
  app.post('/api/customers/:id/portal-users', h(postCustomersByIdPortalUsers));
  app.put('/api/portal-users/:id', h(putPortalUsersById));
  app.post('/api/portal-users/:id/invite', h(postPortalUsersByIdInvite));
}
