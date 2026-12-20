// The finance workspace: the requests. Each handler is in service.js. See README.md.
import { base, error, financeHandlers } from './service.js';

export function registerFinanceWorkspace(app, db) {
  const f = financeHandlers(db);
  app.use(base, (req, res, next) => {
    if (process.env.FINANCE_WORKSPACE_ENABLED !== '1') return res.status(503).json({ error: 'Finance workspace has not been enabled on this server.' });
    res.set('Cache-Control', 'no-store');
    // Reject cross-site writes, including attempts to use a browser on the server to claim initial setup.
    if (req.method !== 'GET') {
      const origin = req.get('origin');
      if (req.get('sec-fetch-site') === 'cross-site' || (origin && origin !== `${req.protocol}://${req.get('host')}`))
        return res.status(403).json({ error: 'Open this workspace directly to continue.' });
      if (!req.is('application/json')) return res.status(415).json({ error: 'JSON request required.' });
    }
    try {
      f.ensure();
      next();
    } catch {
      res.status(500).json({ error: 'Unable to open the finance workspace.' });
    }
  });
  function route(method, path, handler, publicRoute = false) {
    app[method](`${base}${path}`, (req, res) => {
      try {
        const person = f.session(req);
        if (!publicRoute && !person) throw error(401, 'Please sign in with your department PIN.');
        handler(req, res, person);
      } catch (e) {
        res.status(e.status || 400).json({ error: e.status === 500 ? 'Unable to save the record.' : e.message });
      }
    });
  }
  route('get', '/info', f.getInfo, true);
  route('post', '/setup', f.postSetup, true);
  route('post', '/login', f.postLogin, true);
  route('get', '/state', f.getState);
  route('get', '/month-report', f.getMonthReport);
  route('post', '/logout', f.postLogout, true);
  route('get', '/departments', f.getDepartments);
  route('post', '/departments', f.postDepartments);
  route('get', '/month-opening', f.getMonthOpening);
  route('post', '/month-opening', f.postMonthOpening);
  route('get', '/salary-template.xlsx', f.getSalaryTemplate);
  route('post', '/salary-upload', f.postSalaryUpload);
  route('post', '/bulk-upload', f.postBulkUpload);
  route('post', '/records', f.postRecords);
}
