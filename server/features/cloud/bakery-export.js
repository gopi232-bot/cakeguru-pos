// The BakeWise cloud: the business rules. See README.md.
import { APP_VERSION, HUB } from '../../app-parts.js';
import { can } from '../staff/rights.js';
import { exportBakery, readExport, restoreBakery } from '../../hub-export.js';
import { HttpError, need } from '../../lib/http.js';
import { log } from '../../log.js';
import { backupsDir } from '../../paths.js';
import { hubDb, refusal } from './service.js';
import express from 'express';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Only the cloud's operator with admin rights. A restore first saves what the cloud holds for that bakery now,
// so a restore can itself be undone.
export const cloudAdmin = req => {
  need(HUB, 'Bakery export and restore are on the BakeWise cloud');
  if (!can(req.user, 'admin')) throw new HttpError(403, 'Only the cloud operator can export or restore a bakery');
};
export const restoreBody = express.raw({ type: 'application/octet-stream', limit: '512mb' });
export const getHubBakeriesByIdExport = async (req, res) => {
  cloudAdmin(req);
  let x;
  try {
    x = await exportBakery(hubDb, req.params.id, { appVersion: APP_VERSION, by: req.user.name });
  } catch (e) {
    return refusal(e);
  }
  log.info('hub', `${req.user.name} exported bakery ${x.bakery.id} (${x.bakery.name}): ${x.counts.records} records`);
  res.set({ 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="${x.name}"` }).send(x.bytes);
};
export const postHubRestoreCheck = async req => {
  cloudAdmin(req);
  try {
    return (await readExport(hubDb, req.body)).summary;
  } catch (e) {
    return refusal(e);
  }
};
export const postHubRestore = async req => {
  cloudAdmin(req);
  let check;
  try {
    check = await readExport(hubDb, req.body);
  } catch (e) {
    return refusal(e);
  }
  let saved = null;
  if (check.replaces) {
    const before = await exportBakery(hubDb, check.summary.bakery_id, { appVersion: APP_VERSION, by: `${req.user.name}, before a restore` });
    mkdirSync(backupsDir, { recursive: true });
    saved = before.name.replace(/\.json\.gz$/, '-before-restore.json.gz');
    writeFileSync(join(backupsDir, saved), before.bytes);
  }
  try {
    const r = await restoreBakery(hubDb, req.body, { confirm: req.get('x-confirm-bakery') ? decodeURIComponent(req.get('x-confirm-bakery')) : '' });
    log.info('hub', `${req.user.name} restored bakery ${r.bakery_id} (${r.bakery}) from the export of ${r.exported_at}`);
    return { ...r, saved_before: saved };
  } catch (e) {
    return refusal(e);
  }
};
