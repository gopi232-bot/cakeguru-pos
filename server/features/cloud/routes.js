// The BakeWise cloud: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import { getHubBakeriesByIdExport, postHubRestore, postHubRestoreCheck, restoreBody } from './bakery-export.js';
import {
  billing,
  getCloudInvoices,
  getCloudInvoicesById,
  getHubBakeriesByIdBilling,
  getHubBakeriesByIdDay,
  getHubBakeriesByIdLogins,
  getHubBakeriesByIdShops,
  getHubBakeriesByIdSummary,
  getHubBakeriesByIdWhatsapp,
  getHubBillingSettings,
  getHubCompany,
  getHubCounts,
  getHubInstallations,
  getHubInvoicesById,
  getHubListByName,
  getHubSiteBackupByBakeryBySiteLatest,
  postHubBakeriesByIdBilling,
  postHubBakeriesByIdInvoices,
  postHubBakeriesByIdInvoicesPreview,
  postHubBakeriesByIdLoginsByUidReset,
  postHubBillingSettings,
  postHubInvoicesByIdCancel,
  postHubInvoicesByIdPaid,
} from './billing.js';
import {
  cloudOnly,
  cloudOwner,
  getCloudLogins,
  getCloudMe,
  getCloudOverview,
  getCloudPlan,
  postCloudLogin,
  postCloudLogins,
  postCloudLoginsByIdActive,
  postCloudLoginsByIdReset,
  postCloudLogout,
  postCloudPassword,
  postCloudSetup,
  postHubBakeriesByIdLogins,
} from './head-office.js';
import {
  getOutside,
  getStatusLight,
  getSyncStatus,
  postHubBakeries,
  postHubBakeriesByIdPlan,
  postHubSites,
  postOutsideJobsByIdRetry,
  postSyncEnrol,
  postSyncSend,
} from './service.js';

// Sites and the cloud copy (R70, docs/multi-site-sync-plan.md Stage 1)
export function registerSites(app) {
  // R116: the hub holds every bakery. Its Sites screen is for the cloud's operator; every figure is read for one named bakery.
  app.get('/api/sync/status', h(getSyncStatus));
  app.get('/api/status/light', h(getStatusLight));
  app.get('/api/outside', h(getOutside));
  app.post('/api/outside/jobs/:id/retry', h(postOutsideJobsByIdRetry));
  app.post('/api/sync/enrol', h(postSyncEnrol));
  app.post('/api/sync/send', h(postSyncSend));
  // The site key is shown once, here, to be typed into the site's own enrolment form. Only its hash is kept.
  app.post('/api/hub/sites', h(postHubSites));
  app.post('/api/hub/bakeries', h(postHubBakeries));
  // R126: BakeWise sets what a bakery has. Its sites get the new plan the next time they report, usually within a minute.
  app.post('/api/hub/bakeries/:id/plan', h(postHubBakeriesByIdPlan));
}

// Head-office sign-in on the BakeWise cloud (R117)
export function registerHeadOffice(app) {
  app.post('/api/cloud/login', h(postCloudLogin));
  app.post('/api/cloud/setup', h(postCloudSetup));
  app.post('/api/cloud/logout', h(postCloudLogout));
  app.get('/api/cloud/me', cloudOnly(getCloudMe));
  app.post('/api/cloud/password', cloudOnly(postCloudPassword));
  app.get('/api/cloud/overview', cloudOnly(getCloudOverview));
  // R126: the bakery's own plan, to read only.
  app.get('/api/cloud/plan', cloudOnly(getCloudPlan));
  app.get('/api/cloud/logins', cloudOwner(getCloudLogins));
  app.post('/api/cloud/logins', cloudOwner(postCloudLogins));
  app.post('/api/cloud/logins/:id/reset', cloudOwner(postCloudLoginsByIdReset));
  app.post('/api/cloud/logins/:id/active', cloudOwner(postCloudLoginsByIdActive));
  // The cloud's operator (on its own Sites screen) adds a bakery's first login, or gives a new setup code when the owner is locked out.
  app.post('/api/hub/bakeries/:id/logins', h(postHubBakeriesByIdLogins));
}

// One bakery out of, or back into, the BakeWise cloud (R118)
export function registerBakeryExport(app) {
  app.get('/api/hub/bakeries/:id/export', h(getHubBakeriesByIdExport));
  app.post('/api/hub/restore/check', restoreBody, h(postHubRestoreCheck));
  app.post('/api/hub/restore', restoreBody, h(postHubRestore));
}

// BakeWise invoicing its bakeries (R120)
export function registerHubBilling(app) {
  // R128: BakeWise's own performance. Admin only, because it holds what every bakery pays.
  app.get('/api/hub/company', billing(getHubCompany));
  // R131: every shop computer the cloud watches, worst first.
  app.get('/api/hub/installations', h(getHubInstallations));
  // R141: the latest copy of one shop's backup kept in the cloud, so support can put it on a spare computer. Admin only.
  app.get('/api/hub/site-backup/:bakery/:site/latest', getHubSiteBackupByBakeryBySiteLatest);
  app.get('/api/hub/counts', billing(getHubCounts));
  app.get('/api/hub/list/:name', billing(getHubListByName));
  app.get('/api/hub/bakeries/:id/summary', billing(getHubBakeriesByIdSummary));
  app.get('/api/hub/bakeries/:id/shops', billing(getHubBakeriesByIdShops));
  app.get('/api/hub/bakeries/:id/logins', billing(getHubBakeriesByIdLogins));
  app.get('/api/hub/bakeries/:id/day', billing(getHubBakeriesByIdDay));
  app.get('/api/hub/bakeries/:id/whatsapp', billing(getHubBakeriesByIdWhatsapp));
  app.get('/api/hub/billing/settings', billing(getHubBillingSettings));
  app.post('/api/hub/billing/settings', billing(postHubBillingSettings));
  app.get('/api/hub/bakeries/:id/billing', billing(getHubBakeriesByIdBilling));
  app.post('/api/hub/bakeries/:id/billing', billing(postHubBakeriesByIdBilling));
  app.post('/api/hub/bakeries/:id/invoices/preview', billing(postHubBakeriesByIdInvoicesPreview));
  app.post('/api/hub/bakeries/:id/invoices', billing(postHubBakeriesByIdInvoices));
  app.get('/api/hub/invoices/:id', billing(getHubInvoicesById));
  app.post('/api/hub/invoices/:id/paid', billing(postHubInvoicesByIdPaid));
  app.post('/api/hub/invoices/:id/cancel', billing(postHubInvoicesByIdCancel));
  // The bakery's owner sees its own invoices only; head-office viewers do not see money owed to BakeWise.
  app.get('/api/cloud/invoices', cloudOwner(getCloudInvoices));
  app.get('/api/cloud/invoices/:id', cloudOwner(getCloudInvoicesById));
  app.post('/api/hub/bakeries/:id/logins/:uid/reset', h(postHubBakeriesByIdLoginsByUidReset));
}
