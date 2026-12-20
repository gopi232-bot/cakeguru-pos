// Saved and scheduled reports: the requests. Each handler is in service.js. See README.md.
import { outside } from '../../app-parts.js';
import { h } from '../../lib/http.js';
import {
  deleteSavedReportsById,
  emailRun,
  getReportRuns,
  getReportRunsById,
  getSavedReports,
  postSavedReports,
  postSavedReportsByIdRun,
  postSavedReportsByIdSendNow,
  putSavedReportsById,
} from './service.js';

// Saved & scheduled reports
export function registerSavedReports(app) {
  app.get('/api/saved-reports', h(getSavedReports));
  app.post('/api/saved-reports', h(postSavedReports));
  app.put('/api/saved-reports/:id', h(putSavedReportsById));
  app.delete('/api/saved-reports/:id', h(deleteSavedReportsById));
  app.post('/api/saved-reports/:id/run', h(postSavedReportsByIdRun));
  app.post('/api/saved-reports/:id/send-now', postSavedReportsByIdSendNow);
  app.get('/api/report-runs', h(getReportRuns));
  app.get('/api/report-runs/:id', h(getReportRunsById));
  outside.handle('report-email', emailRun);
}
