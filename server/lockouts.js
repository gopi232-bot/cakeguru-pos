// R133: wrong-PIN and wrong-password counts, and the request limits, are kept in the database, so restarting the app
// does not give someone guessing PINs a fresh start. Old entries are swept every 10 minutes.
export function createLockouts(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS lockouts (
    bucket  TEXT NOT NULL,              -- what is counted: pin-ip, pin-all, dash-login, cloud-ip, rate:<name>
    key     TEXT NOT NULL,              -- whose: an address, a sign-in name, or * for everyone
    times   TEXT NOT NULL DEFAULT '[]', -- when the recent failures or requests happened (ms), newest last
    until   INTEGER NOT NULL DEFAULT 0, -- locked until this time (ms); 0 when not locked
    updated INTEGER NOT NULL,
    PRIMARY KEY (bucket, key)
  )`);
  const get = db.prepare('SELECT times, until FROM lockouts WHERE bucket = ? AND key = ?');
  const put = db.prepare(`INSERT INTO lockouts (bucket, key, times, until, updated) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(bucket, key) DO UPDATE SET times = excluded.times, until = excluded.until, updated = excluded.updated`);
  const del = db.prepare('DELETE FROM lockouts WHERE bucket = ? AND key = ?');
  const recent = (row, windowMs, now) => (row ? JSON.parse(row.times) : []).filter(t => now - t < windowMs);

  return {
    // How long this key is still locked, in ms (0 = not locked).
    waitMs(bucket, key, now = Date.now()) {
      const row = get.get(bucket, String(key));
      return row && row.until > now ? row.until - now : 0;
    },
    // One failure. When `max` failures fall inside `windowMs`, the key locks for `lockMs` and counting starts again.
    // Returns true when this failure caused the lock.
    fail(bucket, key, { max, windowMs, lockMs }, now = Date.now()) {
      const row = get.get(bucket, String(key));
      const times = recent(row, windowMs, now).concat(now).slice(-max);
      const locks = times.length >= max;
      put.run(bucket, String(key), JSON.stringify(locks ? [] : times), locks ? now + lockMs : (row?.until > now ? row.until : 0), now);
      return locks;
    },
    // One request under a limit of `max` per `windowMs`. Returns false (and records nothing) when over the limit.
    hit(bucket, key, { max, windowMs }, now = Date.now()) {
      const row = get.get(bucket, String(key));
      const times = recent(row, windowMs, now);
      if (times.length >= max) return false;
      put.run(bucket, String(key), JSON.stringify(times.concat(now)), 0, now);
      return true;
    },
    clear(bucket, key) { del.run(bucket, String(key)); },
    // Unlocked entries untouched for a day are removed, so the table stays small.
    sweep(now = Date.now()) {
      return Number(db.prepare('DELETE FROM lockouts WHERE until < ? AND updated < ?').run(now, now - 86_400_000).changes);
    },
  };
}
