// The few single objects the whole app shares, made once at start-up: the switched-on modules, the helper for outside
// services, and whether this server is a shop computer or the BakeWise cloud. Features import them from here.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, getSettings } from './db.js';
import { createHubGuard } from './hub-guard.js';
import { createModules } from './modules.js';
import { createOutside } from './outside.js';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const APP_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  } catch {
    return '';
  }
})();
// SYNC_ROLE=hub makes this server the bakeries' cloud copy.
export const HUB = process.env.SYNC_ROLE === 'hub';
// R127: the BakeWise cloud on the internet answers only what the cloud needs.
export const hubGuard = createHubGuard();
// R126: which modules this bakery has.
export const modules = createModules(db, getSettings);
// R136, R137: calls to WhatsApp, Razorpay, email and the cloud go through one helper, and their work is kept as jobs.
export const outside = createOutside(db);
