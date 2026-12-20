// Settings: the requests. Who may call them is decided by the rights check in server/index.js.
import { h } from '../../lib/http.js';
import { publicSettings, saveSettings } from './service.js';

// `hubGuard` and `modules` are the app's own (server/index.js).
export function registerSettings(app, { hubGuard, modules }) {
  const view = () => publicSettings({ cloudServer: hubGuard.on, hubServer: process.env.SYNC_ROLE === 'hub', modules });
  app.get(
    '/api/settings',
    h(() => view()),
  );
  app.put(
    '/api/settings',
    h(req => {
      saveSettings(req.body);
      return view();
    }),
  );
  return { publicSettings: view };
}
