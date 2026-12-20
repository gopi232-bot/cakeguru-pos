// The BakeWise cloud: the business rules. See README.md.
import { HUB } from '../../app-parts.js';
import { lockouts } from '../staff/sign-in.js';
import { isDate, today } from '../../lib/dates.js';
import { HttpError, h, need, readCookie, setCookie } from '../../lib/http.js';
import { round2 } from '../../lib/money.js';
import { log } from '../../log.js';
import { MODULES, packageLabel, packageOf } from '../../modules.js';
import { minutesSince } from '../../sync-hub.js';
import { hubAccounts, hubStore, refusal } from './service.js';

// A bakery's owner and head office sign in at /cloud and see their own bakery only. The bakery always comes
// from the signed-in login; any bakery named in the request is ignored. The cloud's operator adds the first login.
export const CLOUD_COOKIE = 'bw_cloud';
// Per address: many wrong passwords or codes pause sign-in from there for 15 minutes (kept in the database, R133).
export function cloudGuard(req) {
  const wait = lockouts.waitMs('cloud-ip', req.ip);
  if (wait) throw new HttpError(429, `Too many wrong tries from here. Try again in ${Math.ceil(wait / 60000)} min.`);
}
export function cloudResult(req, ok) {
  if (ok) return;
  if (lockouts.fail('cloud-ip', req.ip, { max: 20, windowMs: 15 * 60_000, lockMs: 15 * 60_000 })) {
    log.warn('security', `20 wrong cloud sign-ins in 15 minutes from ${req.ip}; paused for 15 minutes`);
  }
}
export const cloudUser = req => hubAccounts.session(readCookie(req, CLOUD_COOKIE));
export const cloudOnly = fn =>
  h(async (req, res) => {
    need(HUB, 'Head-office sign-in is on the BakeWise cloud');
    req.cloud = await cloudUser(req);
    if (!req.cloud) throw new HttpError(401, 'Please sign in', { code: 'AUTH' });
    try {
      return await fn(req, res);
    } catch (e) {
      return refusal(e);
    }
  });
export const cloudOwner = fn =>
  cloudOnly((req, res) => {
    if (req.cloud.role !== 'owner') throw new HttpError(403, "Only the bakery's owner can do this");
    return fn(req, res);
  });
export async function cloudSignIn(req, res, attempt) {
  need(HUB, 'Head-office sign-in is on the BakeWise cloud');
  cloudGuard(req);
  let r;
  try {
    r = await attempt();
  } catch (e) {
    cloudResult(req, !(e.status === 400 || e.status === 401) || e.message.startsWith('The password must'));
    return refusal(e);
  }
  cloudResult(req, true);
  setCookie(req, res, CLOUD_COOKIE, r.token, hubAccounts.IDLE_HOURS * 3600);
  return r.user;
}
export const postCloudLogin = (req, res) => cloudSignIn(req, res, () => hubAccounts.signIn({ login: req.body.login, password: req.body.password }));
export const postCloudSetup = (req, res) =>
  cloudSignIn(req, res, () => hubAccounts.setup({ login: req.body.login, code: req.body.code, password: req.body.password }));
export const postCloudLogout = async (req, res) => {
  if (HUB) await hubAccounts.signOut(readCookie(req, CLOUD_COOKIE));
  setCookie(req, res, CLOUD_COOKIE, '', 0);
  return { ok: true };
};
export const getCloudMe = req => req.cloud;
export const postCloudPassword = req => hubAccounts.changePassword(req.cloud, req.body.current, req.body.password);
export const getCloudOverview = async req => {
  const date = isDate(req.query.date) ? req.query.date : today();
  const view = await hubStore.forBakery(req.cloud.bakery_id);
  const sites = (await view.sites()).map(({ site_no, name, last_batch_at, pending }) => ({
    site_no,
    name,
    last_batch_at,
    pending,
    minutes_ago: minutesSince(last_batch_at),
  }));
  const figures = await view.figures(date);
  const sum = k => round2(figures.reduce((t, f) => t + (Number(f[k]) || 0), 0));
  return {
    bakery: view.bakery.name,
    date,
    sites,
    figures,
    totals: { bills: sum('bills'), sales: sum('sales'), taken: sum('taken'), refunded: sum('refunded') },
  };
};
export const getCloudPlan = async req => {
  const { plan } = (await hubStore.forBakery(req.cloud.bakery_id)).bakery;
  return {
    code: plan.code,
    package: packageLabel(packageOf(plan.modules)),
    outlet_limit: plan.outlet_limit,
    modules: Object.entries(MODULES).map(([key, m]) => ({ key, label: m.label, about: m.about, has: !plan.modules || plan.modules.includes(key) })),
  };
};
export const getCloudLogins = req => hubAccounts.logins(req.cloud.bakery_id);
export const postCloudLogins = req =>
  hubAccounts.addLogin({ bakery_id: req.cloud.bakery_id, name: req.body.name, login: req.body.login, role: req.body.role, by: req.cloud.name });
export const postCloudLoginsByIdReset = req => hubAccounts.resetLogin(req.cloud.bakery_id, req.params.id);
export const postCloudLoginsByIdActive = req => hubAccounts.setActive(req.cloud.bakery_id, req.params.id, !!req.body.active, req.cloud);
export const postHubBakeriesByIdLogins = req => {
  need(HUB, 'Head-office logins are added on the BakeWise cloud');
  return hubAccounts
    .addLogin({ bakery_id: req.params.id, name: req.body.name, login: req.body.login, role: req.body.role || 'owner', by: req.user.name })
    .catch(refusal);
};
