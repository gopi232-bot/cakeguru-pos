import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Everything the shop owns lives next to the database: photos in uploads/, snapshots in backups/.
export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const dbPath = process.env.DB_PATH || join(root, 'data', 'cakeguru.db');
export const dataDir = dirname(dbPath);
export const uploadsDir = join(dataDir, 'uploads');
export const backupsDir = join(dataDir, 'backups');
for (const d of [dataDir, uploadsDir, backupsDir]) mkdirSync(d, { recursive: true });
