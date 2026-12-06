// Settings: SQL only.
import { db, getSettings, tx } from '../../db.js';

// Every setting, as { key: value }.
export const readSettings = () => getSettings();

// Saves each key's value as text, in one transaction.
export function writeSettings(entries) {
  const up = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  tx(() => {
    for (const [k, v] of entries) up.run(k, String(v ?? ''));
  });
}
