// Day close: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import {
  getDashboard,
  getDay,
  getDayByDateReport,
  getDayEod,
  getDayHistory,
  getDayStart,
  getDrawer,
  getDrawerSessionsById,
  postDayEodApprove,
  postDayEodOrdersById,
  postDayEodPrepare,
  postDayEodReject,
  postDayReopen,
  postDayStart,
  postDrawerClose,
  postDrawerMove,
  postDrawerOpen,
} from './service.js';

// Cash drawer
export function registerCashDrawer(app) {
  app.get('/api/drawer', h(getDrawer));
  app.post('/api/drawer/open', h(postDrawerOpen));
  app.post('/api/drawer/move', h(postDrawerMove));
  app.post('/api/drawer/close', h(postDrawerClose));
  app.get('/api/drawer/sessions/:id', h(getDrawerSessionsById));
}

// Dashboard home: every outlet at a glance
export function registerDayClose(app) {
  app.get('/api/dashboard', h(getDashboard));
  app.get('/api/day', h(getDay));
  // ----- Start of Day -----
  app.get('/api/day/start', h(getDayStart));
  app.post('/api/day/start', h(postDayStart));
  app.get('/api/day/eod', h(getDayEod));
  // Orders still due when closing: move them on, or record a no-show (deposit kept, needs a manager).
  app.post('/api/day/eod/orders/:id', h(postDayEodOrdersById));
  // The maker prepares the close: everything is checked and recorded, then it waits for a manager.
  app.post('/api/day/eod/prepare', h(postDayEodPrepare));
  app.post('/api/day/eod/reject', h(postDayEodReject));
  // The checker approves with their own PIN; with maker-checker on, it must be someone other than the preparer.
  app.post('/api/day/eod/approve', h(postDayEodApprove));
  app.post('/api/day/reopen', h(postDayReopen));
  app.get('/api/day/history', h(getDayHistory));
  app.get('/api/day/:date/report', h(getDayByDateReport));
}
