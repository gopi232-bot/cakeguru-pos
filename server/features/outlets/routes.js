// Outlets, outlet menus, dispatch slots and indents: the requests. Who may call them is decided by the rights check in
// server/index.js.
import { h } from '../../lib/http.js';
import * as outlets from './service.js';

// `deps`: { modules, can, managerOk, userView, productRows, moveStock } from the app (see service.js).
export function registerOutlets(app, deps) {
  outlets.useOutletDeps(deps);
  app.get(
    '/api/outlets',
    h(req => outlets.outletList(req.user)),
  );
  app.post(
    '/api/outlets',
    h(req => outlets.addOutlet(req.body)),
  );
  app.put(
    '/api/outlets/:id',
    h(req => outlets.changeOutlet(Number(req.params.id), req.body)),
  );
  app.post(
    '/api/auth/outlet',
    h(req => outlets.switchOutlet(req.user, req.body.outlet_id)),
  );
  // Outlet menus
  app.get(
    '/api/outlets/:id/menu',
    h(req => outlets.outletMenu(req.params.id)),
  );
  app.put(
    '/api/outlets/:id/menu',
    h(req => outlets.saveMenu(Number(req.params.id), req.body.items)),
  );
  app.post(
    '/api/outlets/:id/copy-menu',
    h(req => outlets.copyMenu(Number(req.params.id), req.body.to)),
  );
  app.post(
    '/api/outlets/prices',
    h(req => outlets.changePrices(req.body || {})),
  );
  // Dispatch slots
  app.get(
    '/api/dispatch-slots',
    h(req => outlets.slotList(req.query.kitchen)),
  );
  app.post(
    '/api/dispatch-slots',
    h(req => outlets.addSlot(req.body)),
  );
  app.put(
    '/api/dispatch-slots/:id',
    h(req => outlets.changeSlot(req.params.id, req.body)),
  );
  // Indents
  app.get(
    '/api/indents/suggest',
    h(req => outlets.suggestIndent(req.query)),
  );
  app.get(
    '/api/indents',
    h(req => outlets.indentList(req.query)),
  );
  app.post(
    '/api/indents',
    h(req => outlets.addIndent(req.user, req.get('x-manager-pin'), req.body || {})),
  );
  app.put(
    '/api/indents/:id',
    h(req => outlets.changeIndent(req.user, req.get('x-manager-pin'), req.params.id, req.body)),
  );
  app.post(
    '/api/indents/:id/cancel',
    h(req => outlets.cancelIndent(req.params.id)),
  );
  app.get(
    '/api/kitchen/indents',
    h(req => outlets.kitchenDay(req.query)),
  );
  app.post(
    '/api/indents/:id/dispatch',
    h(req => outlets.dispatchIndent(req.user, req.params.id, req.body.items)),
  );
  app.post(
    '/api/kitchen/send',
    h(req => outlets.sendFromKitchen(req.user, req.body || {})),
  );
  app.post(
    '/api/indents/:id/receive',
    h(req => outlets.receiveIndent(req.user, req.params.id, req.body.items)),
  );
  app.post(
    '/api/devices/:id/outlet',
    h(req => outlets.setDeviceOutlet(req.params.id, req.body.outlet_id)),
  );
}
