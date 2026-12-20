// The BakeWise cloud: the business rules. See README.md.
import { APP_VERSION, HUB, outside } from '../../app-parts.js';
import { backupNow, hooks as backupHooks, lastDrill, listBackups, status as backupStatus } from '../../backup.js';
import { db, getSettings } from '../../db.js';
import { createHubAccounts } from '../../hub-accounts.js';
import { backupCloud, cloudBackup, listCloudBackups } from '../../hub-backup.js';
import { createHubBilling } from '../../hub-billing.js';
import { openHubDb } from '../../hub-db.js';
import { createHubHealth, telegramSender } from '../../hub-health.js';
import { createHubLists } from '../../hub-lists.js';
import { isDate, today } from '../../lib/dates.js';
import { HttpError, need } from '../../lib/http.js';
import { errorsSince, log } from '../../log.js';
import { migrateCloud } from '../../migrate.js';
import { MODULES, PACKAGES, bakeryCode } from '../../modules.js';
import { backupsDir, dataDir } from '../../paths.js';
import { createHubStore, minutesSince, registerHubRoutes } from '../../sync-hub.js';
import { createSiteSync } from '../../sync-site.js';
import { statfsSync } from 'node:fs';
import { join } from 'node:path';

// SYNC_ROLE=hub makes this server a bakery's cloud copy. Any other server can be enrolled as a site;
// until then nothing is recorded or sent, and billing never waits on the sync.
// Opened once by server/index.js (openCloud). On a shop computer only siteSync is set.
export let siteSync = null,
  hubDb = null,
  hubStore = null,
  hubHealth = null,
  hubAccounts = null,
  hubBilling = null,
  hubLists = null;
export async function openCloud(app) {
  // The cloud's own data: the server's SQLite file, or hosted PostgreSQL when HUB_DATABASE_URL is set (R121).
  hubDb = HUB ? await openHubDb(db) : null;
  hubStore = HUB ? createHubStore(hubDb) : null;
  // R131, R132, R134: the cloud keeps each site's latest report and its backups, and sends alerts by Telegram.
  hubHealth = HUB ? createHubHealth(hubDb, { dir: join(dataDir, 'site-backups'), send: telegramSender() }) : null;
  if (hubStore) registerHubRoutes(app, hubStore, hubHealth);
  // R142: the cloud's numbered migrations, after its tables are made. A backup first when a new one runs on a cloud with data.
  if (hubDb)
    await migrateCloud(hubDb, {
      backup: () =>
        hubDb.kind === 'pg' ? backupCloud(hubDb, [backupsDir, process.env.BACKUP_DIR].filter(Boolean)) : backupNow(db, getSettings(), 'migration'),
    });
  siteSync = createSiteSync(db, { appVersion: APP_VERSION, log, health: siteHealth, fetchImpl: outside.fetchVia('cloud') });
  // R134: every nightly and End of Day backup also goes to the BakeWise cloud, once this computer is a site. Nothing to switch on.
  backupHooks.afterBackup = (file, name, kind) => {
    if (!HUB && kind !== 'manual' && siteSync.site()) siteSync.uploadBackup(file, name);
  };
  // Head-office logins (R117), BakeWise invoicing (R120) and the operator lists (R129).
  hubAccounts = HUB ? createHubAccounts(hubDb) : null;
  hubBilling = HUB ? createHubBilling(hubDb, hubStore) : null;
  hubLists = HUB ? createHubLists(hubDb, hubStore) : null;
}
// R131: what this site reports every minute. Counts and times only.
export const localMs = t => (t ? Date.parse(String(t).replace(' ', 'T')) || null : null);
export function siteHealth() {
  const lastBill = db.prepare('SELECT created_at FROM orders ORDER BY id DESC LIMIT 1').get()?.created_at;
  const backup = listBackups()[0],
    drill = lastDrill(db, true);
  let disk = null;
  try {
    const f = statfsSync(dataDir);
    disk = f.blocks ? Math.round((1 - f.bavail / f.blocks) * 1000) / 10 : null;
  } catch {
    /* not every system says */
  }
  return {
    last_bill_ms: localMs(lastBill),
    last_backup_ms: backup ? Date.parse(backup.created) : null,
    last_drill_ms: localMs(drill?.at),
    errors_hour: errorsSince(),
    disk_used_pct: disk,
    trading: !!db.prepare("SELECT 1 AS x FROM business_days WHERE status != 'closed' LIMIT 1").get(),
  };
}
// The sync modules report a refusal as an error with a status; it becomes a normal refusal here, not a logged crash.
export const refusal = e => {
  throw e?.status ? new HttpError(e.status, e.message, e.extra) : e;
};
export const getSyncStatus = async req => {
  if (!HUB) return siteSync.status();
  const date = isDate(req.query.date) ? req.query.date : today();
  const bakeries = (await hubStore.bakeries()).map(b => ({ ...b, code: bakeryCode(b.id), minutes_ago: minutesSince(b.last_batch_at) }));
  const chosen = bakeries.find(b => b.id === Number(req.query.bakery)) || bakeries[0];
  if (!chosen)
    return {
      role: 'hub',
      store: hubStore.kind,
      date,
      bakeries,
      bakery: null,
      modules: MODULES,
      packages: PACKAGES,
      backup: hubBackupState(),
      sites: [],
      figures: [],
    };
  const view = await hubStore.forBakery(chosen.id);
  const [sites, figures, logins, whatsapp] = [
    await view.sites(),
    await view.figures(date),
    await hubAccounts.logins(chosen.id),
    await view.whatsapp(date.slice(0, 7)),
  ];
  return {
    role: 'hub',
    store: hubStore.kind,
    date,
    bakeries,
    bakery: view.bakery,
    modules: MODULES,
    packages: PACKAGES,
    backup: hubBackupState(),
    sites: sites.map(x => ({ ...x, minutes_ago: minutesSince(x.last_batch_at) })),
    figures,
    logins,
    whatsapp,
  };
};
// R138: the till's light. Green: all well. Amber: messages or emails waiting, or a service resting after failures.
// Red: this computer is linked to the BakeWise cloud and has not reached it for an hour.
export function statusLight(now = Date.now()) {
  const st = outside.state(),
    reasons = [];
  const site = HUB ? null : siteSync.status();
  if (site?.enrolled) {
    const ok = site.last_ok_at
      ? Date.parse(site.last_ok_at)
      : Date.parse(String(db.prepare('SELECT enrolled_at FROM sync_site').get()?.enrolled_at || '').replace(' ', 'T'));
    if (!Number.isFinite(ok) || now - ok > 3600_000)
      reasons.push({ level: 'red', text: 'The BakeWise cloud has not been reached for over an hour. Bills are safe here and go up when the line is back.' });
  }
  const waiting = Object.values(st.waiting).reduce((a, b) => a + b, 0);
  if (waiting) reasons.push({ level: 'amber', text: `${waiting} message${waiting === 1 ? '' : 's'} waiting to go out` });
  for (const s of st.services.filter(x => x.resting)) reasons.push({ level: 'amber', text: `${s.name} is not answering; trying again shortly` });
  if (st.failed.length) reasons.push({ level: 'amber', text: `${st.failed.length} could not be sent: see Settings → Outside services` });
  const light = reasons.some(r => r.level === 'red') ? 'red' : reasons.length ? 'amber' : 'green';
  return { light, reasons };
}
export const getStatusLight = () => statusLight();
export const getOutside = () => outside.state();
export const postOutsideJobsByIdRetry = async req => {
  need(outside.retry(Number(req.params.id)), 'That job is not waiting to be tried again');
  await outside.runDue();
  return outside.state();
};
export const postSyncEnrol = async req => {
  need(!HUB, 'This computer is the BakeWise cloud. Sites are added in the list below.');
  return siteSync.enrol({ hub_url: req.body.hub_url, site_no: req.body.site_no, token: req.body.token, by: req.user.name }).catch(refusal);
};
export const postSyncSend = async () => {
  need(!HUB && siteSync.site(), 'This computer is not a site yet');
  const r = await siteSync.sendNow();
  return { ...siteSync.status(), result: r };
};
// The latest nightly backup and anything wrong with it, for the operator.
export function hubBackupState() {
  const server = listBackups()[0]?.created || null,
    cloud = hubStore.kind === 'pg' ? listCloudBackups(backupsDir)[0]?.created || null : server;
  return {
    at: server && cloud ? [server, cloud].sort()[0] : null,
    error: [backupStatus.last_error, backupStatus.extra_error, cloudBackup.last_error].filter(Boolean).join(' · ') || null,
  };
}
export const postHubSites = req => {
  need(HUB, 'Sites are added on the cloud copy');
  return hubStore.createSite({ bakery_id: req.body.bakery_id, site_no: req.body.site_no, name: req.body.name, by: req.user.name }).catch(refusal);
};
export const postHubBakeries = req => {
  need(HUB, 'Bakeries are added on the BakeWise cloud');
  return hubStore.createBakery({ name: req.body.name, modules: req.body.modules, outlet_limit: req.body.outlet_limit, by: req.user.name }).catch(refusal);
};
export const postHubBakeriesByIdPlan = req => {
  need(HUB, 'Plans are set on the BakeWise cloud');
  return hubStore.setPlan(req.params.id, { modules: req.body.modules, outlet_limit: req.body.outlet_limit, by: req.user.name }).catch(refusal);
};
