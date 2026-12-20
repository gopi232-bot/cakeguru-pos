// Sign-in, trusted devices, the time clock and staff management: the requests. Who may call them is decided by the
// rights check (access.js).
import { h } from '../../lib/http.js';
import { BILLING_RIGHTS, RIGHT_GROUPS, ROLE_RIGHTS } from './rights.js';
import * as signIn from './sign-in.js';
import * as staff from './staff.js';

// Sign-in and trusted devices. Registered where the old code had them, after the rights check.
export function registerSignIn(app) {
  app.post(
    '/api/auth/first-owner',
    h(req => signIn.firstOwner(req)),
  );
  app.get(
    '/api/auth/info',
    h(req => signIn.authInfo(req)),
  );
  app.post(
    '/api/auth/pin',
    h((req, res) => signIn.pinSignIn(req, res)),
  );
  app.post(
    '/api/auth/logout',
    h((req, res) => signIn.signOut(req, res)),
  );
  app.get(
    '/api/auth/me',
    h(req => signIn.userView(req.user)),
  );
  app.post(
    '/api/auth/my-pin',
    h(req => signIn.changeMyPin(req.user, req.body)),
  );
  // Dashboard sign-in and your own password and one-time codes.
  app.post(
    '/api/auth/dash/login',
    h((req, res) => signIn.dashSignIn(req, res)),
  );
  app.post(
    '/api/auth/dash/logout',
    h((req, res) => signIn.dashSignOut(req, res)),
  );
  app.post(
    '/api/auth/account/password',
    h(req => signIn.changeMyPassword(req.user, req.body)),
  );
  app.post(
    '/api/auth/account/2fa/setup',
    h(req => signIn.startTwoFactor(req.user)),
  );
  app.post(
    '/api/auth/account/2fa/enable',
    h(req => signIn.enableTwoFactor(req.user, req.body)),
  );
  app.post(
    '/api/auth/account/2fa/disable',
    h(req => signIn.disableTwoFactor(req.user, req.body)),
  );
  // Trusted devices
  app.post(
    '/api/auth/enroll',
    h((req, res) => signIn.enrollDevice(req, res)),
  );
  app.get(
    '/api/devices',
    h(req => signIn.deviceList(req)),
  );
  app.post(
    '/api/devices/code',
    h(req => signIn.newDeviceCode(req.user)),
  );
  app.post(
    '/api/devices/:id/revoke',
    h(req => signIn.revokeDevice(req.params.id)),
  );
}

// The time clock and staff management.
export function registerStaff(app) {
  app.post(
    '/api/auth/clock',
    h(req => staff.clockByPin(req)),
  );
  app.get(
    '/api/time/me',
    h(req => staff.clockStatus(req.user.id)),
  );
  app.post(
    '/api/time/me',
    h(req => ({ message: staff.clockAction(req.user, req.body.action), clock: staff.clockStatus(req.user.id) })),
  );
  app.get(
    '/api/timesheets',
    h(req => staff.timesheets(req.query)),
  );
  app.post(
    '/api/time-entries',
    h(req => staff.addEntry(req.user, req.body)),
  );
  app.put(
    '/api/time-entries/:id',
    h(req => staff.changeEntry(req.user, req.params.id, req.body)),
  );
  app.delete(
    '/api/time-entries/:id',
    h(req => staff.removeEntry(req.params.id)),
  );
  app.get(
    '/api/staff',
    h(() => staff.staffList()),
  );
  app.get(
    '/api/rights',
    h(() => ({ groups: RIGHT_GROUPS, roles: Object.fromEntries(Object.entries(ROLE_RIGHTS)), billing: BILLING_RIGHTS })),
  );
  app.get(
    '/api/staff/:id/history',
    h(req => staff.staffHistory(req.params.id)),
  );
  app.post(
    '/api/staff',
    h(req => staff.addStaff(req.user, req.body)),
  );
  app.put(
    '/api/staff/:id',
    h(req => staff.changeStaff(req.user, Number(req.params.id), req.body)),
  );
}
