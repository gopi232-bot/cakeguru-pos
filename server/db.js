// The shop's database. Importing this file opens it and runs the frozen setup code, in this order.
// It opens the LIVE database unless DB_PATH is set (server/paths.js).
import './db/setup-1-first-tables.js';
import './db/setup-2-starting-settings.js';
import './db/setup-3-outlets-and-counter.js';
import './db/setup-4-bills-and-stores.js';

export { uploadsDir } from './paths.js';
export { db, getSettings, tx } from './db/open.js';
export { checkPin, createDeviceCode, hashPin, normLogin, pinKey, setPassword, sha256 } from './db/sign-in.js';
