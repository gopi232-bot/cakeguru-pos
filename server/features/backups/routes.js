// Backups: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import { getBackups, getBackupsByName, getBackupsSheet, postBackups, postBackupsDrill } from './service.js';

// Backups (admin)
export function registerBackups(app) {
  app.get('/api/backups', h(getBackups));
  app.post('/api/backups', h(postBackups));
  // R135: try putting the newest backup back, on a copy, and log the result.
  app.post('/api/backups/drill', h(postBackupsDrill));
  // R141: one printed page for the shop: what to do when the power goes or the computer dies. Filled in from this shop's
  // own settings and backups; the blanks are for the owner to write in by hand (never a password or PIN).
  app.get('/api/backups/sheet', getBackupsSheet);
  app.get('/api/backups/:name', getBackupsByName);
}
