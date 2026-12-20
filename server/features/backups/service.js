// Backups: the business rules. See README.md.
import { HUB } from '../../app-parts.js';
import { backupFile, backupNow, drills, listBackups, restoreDrill, status as backupStatus } from '../../backup.js';
import { db, getSettings } from '../../db.js';
import { escHtml } from '../../lib/text.js';
import { backupsDir } from '../../paths.js';
import { siteSync } from '../cloud/service.js';

export const getBackups = () => {
  const s = getSettings();
  const site = HUB ? null : siteSync.status();
  return {
    backups: listBackups(),
    dir: backupsDir,
    extra_dir: process.env.BACKUP_DIR || s.backup_dir || '',
    extra_dir_from_env: !!process.env.BACKUP_DIR,
    ...backupStatus,
    drills: drills(db, 6), // R135
    offsite: site?.enrolled ? { on: true, at: site.offsite_at, name: site.offsite_name, error: site.offsite_error } : { on: false },
  }; // R134
};
export const postBackups = () => backupNow(db, getSettings(), 'manual');
export const postBackupsDrill = req => restoreDrill(db, { by: req.user.name });
export const getBackupsSheet = (req, res) => {
  const s = getSettings(),
    last = listBackups()[0],
    site = HUB ? null : siteSync.status();
  const when = t =>
    t ? new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'none yet';
  const extra = process.env.BACKUP_DIR || s.backup_dir || '';
  const line = '<span class="blank"></span>';
  res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>If the shop computer dies · ${escHtml(s.bakery_name)}</title><style>
body{font:14px/1.45 system-ui,"Segoe UI",sans-serif;color:#111;max-width:760px;margin:24px auto;padding:0 16px}h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:16px 0 4px}
ol{margin:4px 0;padding-left:22px}li{margin:2px 0}.muted{color:#555}.box{border:1px solid #999;border-radius:6px;padding:8px 12px;margin-top:10px}
.blank{display:inline-block;min-width:220px;border-bottom:1px solid #555;height:1em}@media print{body{margin:0}button{display:none}}</style></head><body>
<button onclick="print()">Print</button>
<h1>If the shop computer dies</h1><div class="muted">${escHtml(s.bakery_name)}${s.phone ? ` · ${escHtml(s.phone)}` : ''} · printed ${escHtml(when(Date.now()))}. Keep this page by the till.</div>
<div class="box"><strong>Last backup on this computer:</strong> ${escHtml(when(last?.created))}<br>
<strong>Copy in the BakeWise cloud:</strong> ${site?.enrolled ? escHtml(when(site.offsite_at)) : 'not linked to the cloud yet'}<br>
<strong>Second copy folder:</strong> ${extra ? escHtml(extra) : 'not set'}<br>
<strong>Spare laptop kept at:</strong> ${line}<br><strong>BakeWise support phone:</strong> ${line}<br><strong>Who in the shop can do this:</strong> ${line}</div>
<h2>1. The power goes</h2><ol>
<li>The UPS keeps the computer and the internet box on. Keep billing.</li>
<li>If the power is not back in 10 minutes, finish the bill on screen, then shut the computer down properly (Start, Power, Shut down) before the UPS runs out.</li>
<li>Until it is back, write bills on the paper bill book, with the time on each.</li></ol>
<h2>2. The computer will not start, or stops and does not come back</h2><ol>
<li>Note the time. Bill on the paper bill book from now on.</li>
<li>Take out the spare laptop. Plug it into power and connect it to the shop's Wi-Fi or cable.</li>
<li>Phone BakeWise support. They put the last backup on the spare laptop (from the cloud copy or the second copy folder) and start BakeWise. This takes about 15 minutes.</li>
<li>Counters and phones: open the new counter address support gives you.</li>
<li>Type the paper bills into BakeWise, oldest first, and keep the paper with the day's papers.</li></ol>
<h2>3. Once a month</h2><ol>
<li>Switch the spare laptop on and let it update, so it is ready.</li>
<li>Check the Backups screen says the last backup, the cloud copy and the last restore drill are recent.</li>
<li>Press the UPS's test button, or switch its power off for a minute: the computer must stay on.</li></ol>
<p class="muted">Never write a password or PIN on this page.</p></body></html>`);
};
export const getBackupsByName = (req, res) => {
  const file = backupFile(req.params.name);
  if (!file) return res.status(404).json({ error: 'No such backup' });
  res.download(file, req.params.name);
};
