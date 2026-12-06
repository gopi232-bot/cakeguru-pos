import { h, need } from '../../lib/http.js';
import { hasRight } from '../staff/rights.js';
import { buildReport, sendXlsx } from './service.js';
import { savedRunModel } from './data.js';
import { useReportDeps } from './deps.js';

// The reports screen: one report as a model, or as an Excel file.
export function registerReports(app, d) {
  useReportDeps(d);
  app.get(
    '/api/report',
    h(req => {
      const { kind, ...params } = req.query;
      const model = buildReport(kind, params);
      // Without the right to see it, the cash a drawer should hold stays hidden (blind count).
      if (kind === 'cash_drawers' && !hasRight(req.user, 'drawer.expected')) {
        model.kpis = model.kpis.filter(k => k.label === 'Drawers');
        for (const t of model.tables) t.columns = t.columns.filter(c => !['expected', 'over_short'].includes(c.key));
      }
      return model;
    }),
  );
  app.get('/api/report.xlsx', (req, res) => {
    try {
      const { kind, ...params } = req.query;
      sendXlsx(res, buildReport(kind, params));
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  });
  app.get('/api/report-runs/:id/xlsx', (req, res) => {
    try {
      const r = savedRunModel(req.params.id);
      need(r, 'Not found');
      sendXlsx(res, JSON.parse(r.model));
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  });
}
