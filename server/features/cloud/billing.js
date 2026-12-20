// The BakeWise cloud: the business rules. See README.md.
import { HUB } from '../../app-parts.js';
import { can } from '../staff/rights.js';
import { STATES, invoiceHtml } from '../../hub-billing.js';
import { companyView } from '../../hub-company.js';
import { isDate, today } from '../../lib/dates.js';
import { HttpError, h, need } from '../../lib/http.js';
import { log } from '../../log.js';
import { MODULES, PACKAGES } from '../../modules.js';
import { minutesSince } from '../../sync-hub.js';
import { hubAccounts, hubBackupState, hubBilling, hubDb, hubHealth, hubLists, hubStore, refusal } from './service.js';
import { join } from 'node:path';

// The cloud's operator sets BakeWise's details and prices, each bakery's billing details, and issues invoices.
// Reading needs oversee; anything that writes needs admin (requiredPerm on /hub). A bakery's owner sees its own invoices at /cloud.
export const billing = fn =>
  h(async req => {
    need(HUB, 'Invoicing is on the BakeWise cloud');
    try {
      return await fn(req);
    } catch (e) {
      return refusal(e);
    }
  });
export const invoiceOpts = b => ({
  date: b.date,
  setup: b.setup || 'none',
  subscription: b.subscription ? { from: b.subscription.from, outlets: Number(b.subscription.outlets) } : null,
  whatsapp: b.whatsapp ? { from: b.whatsapp.from, to: b.whatsapp.to } : null,
});
export const getHubCompany = req => {
  if (!can(req.user, 'admin')) throw new HttpError(403, 'Only the cloud operator can see this');
  return companyView(hubDb, hubStore, today());
};
// R129: the operator portal's menu counts, tables and one bakery's pages.
export const forOperator = req => ({ today: today(), admin: can(req.user, 'admin') });
export const getHubInstallations = async () => {
  need(HUB, 'Installations are watched from the BakeWise cloud');
  return { sites: await hubHealth.installations(), telegram: !!process.env.TELEGRAM_BOT_TOKEN && !!process.env.TELEGRAM_CHAT_ID };
};
export const getHubSiteBackupByBakeryBySiteLatest = (req, res) => {
  if (!HUB || !can(req.user, 'admin')) return res.status(403).json({ error: "Only the cloud's admin can download a shop's backup" });
  const latest = hubHealth.offsiteList(req.params.bakery, req.params.site)[0];
  if (!latest) return res.status(404).json({ error: 'No backup from this shop has reached the cloud yet' });
  log.info('hub', `${req.user.name} downloaded ${latest.name} of bakery ${Number(req.params.bakery)} site ${Number(req.params.site)}`);
  res.download(join(hubHealth.folder(req.params.bakery, req.params.site), latest.name), latest.name);
};
export const getHubCounts = async req => ({
  counts: await hubLists.counts(today(), can(req.user, 'admin')),
  modules: MODULES,
  packages: PACKAGES,
  store: hubStore.kind,
  backup: hubBackupState(),
});
export const getHubListByName = req => hubLists.list(req.params.name, req.query, forOperator(req));
export const getHubBakeriesByIdSummary = req => hubLists.bakery(req.params.id, forOperator(req));
export const getHubBakeriesByIdShops = async req => ({
  sites: (await (await hubStore.forBakery(req.params.id)).sites()).map(x => ({ ...x, minutes_ago: minutesSince(x.last_batch_at) })),
});
export const getHubBakeriesByIdLogins = async req => ({ logins: await hubAccounts.logins((await hubStore.forBakery(req.params.id)).bakery.id) });
export const getHubBakeriesByIdDay = async req => {
  const date = isDate(req.query.date) ? req.query.date : today(),
    view = await hubStore.forBakery(req.params.id);
  return { date, sites: await view.sites(), figures: await view.figures(date) };
};
export const getHubBakeriesByIdWhatsapp = async req => {
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(req.query.month) ? req.query.month : today().slice(0, 7),
    view = await hubStore.forBakery(req.params.id);
  return { month, sites: await view.sites(), rows: await view.whatsapp(month) };
};
export const getHubBillingSettings = async () => ({ settings: await hubBilling.settings(), states: STATES });
export const postHubBillingSettings = req => hubBilling.saveSettings(req.body, req.user.name);
export const getHubBakeriesByIdBilling = async req => ({
  profile: await hubBilling.profile(req.params.id),
  suggest: await hubBilling.suggest(req.params.id),
  invoices: await hubBilling.list(req.params.id),
  states: STATES,
});
export const postHubBakeriesByIdBilling = req => hubBilling.saveProfile(req.params.id, req.body, req.user.name);
export const postHubBakeriesByIdInvoicesPreview = async req => {
  const { marks, ...d } = await hubBilling.draft(req.params.id, invoiceOpts(req.body));
  return d;
};
export const postHubBakeriesByIdInvoices = async req => {
  const inv = await hubBilling.issue(req.params.id, invoiceOpts(req.body), req.user.name);
  log.info('hub', `${req.user.name} issued ${inv.invoice_no} to bakery ${inv.bakery_id} for ${inv.total}`);
  return inv;
};
export const getHubInvoicesById = async req => {
  const inv = await hubBilling.get(req.params.id);
  return { ...inv, html: invoiceHtml(inv) };
};
export const postHubInvoicesByIdPaid = req => hubBilling.markPaid(req.params.id, { date: req.body.date, ref: req.body.ref });
export const postHubInvoicesByIdCancel = req => hubBilling.cancel(req.params.id, req.body.reason);
export const getCloudInvoices = req => hubBilling.list(req.cloud.bakery_id);
export const getCloudInvoicesById = async req => {
  const inv = await hubBilling.get(req.params.id, req.cloud.bakery_id);
  return { ...inv, html: invoiceHtml(inv) };
};
export const postHubBakeriesByIdLoginsByUidReset = req => {
  need(HUB, 'Head-office logins are on the BakeWise cloud');
  return hubAccounts.resetLogin(req.params.id, req.params.uid).catch(refusal);
};
