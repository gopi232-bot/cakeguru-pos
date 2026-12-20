// The BakeWise cloud's database, behind one small async interface (R112, R121):
//  - SQLite (the default): the cloud's tables sit in the server's own database file. Used for tests and trials.
//  - PostgreSQL (hosted, for example Supabase): set HUB_DATABASE_URL. Used for the real cloud. Sites never use this.
// The cloud's modules (sync-hub, hub-accounts, hub-export, hub-billing) write their SQL once, with ? placeholders and the
// small dialect helpers below, and run on either. Times are local-time text made here, so both stores hold the same values.
import { readFileSync } from 'node:fs';
import { databaseProblem } from './hub-guard.js';
import { fileURLToPath } from 'node:url';
import { log } from './log.js';

export const nowLocal = () => {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

// Many rows in a few statements (a restore, or a site's batch), so a cloud database across the internet is not asked
// once per row. `tail` is added after the VALUES, for example an ON CONFLICT clause.
export async function insertMany(q, table, cols, rows, tail = '', per = 200) {
  for (let i = 0; i < rows.length; i += per) {
    const part = rows.slice(i, i + per);
    const one = `(${cols.map(() => '?').join(', ')})`;
    await q.run(`INSERT INTO ${table} (${cols.join(', ')}) VALUES ${part.map(() => one).join(', ')} ${tail}`, ...part.flat());
  }
}

// ---------- SQLite ----------
export function sqliteHubDb(db) {
  let depth = 0;
  const q = {
    kind: 'sqlite', raw: db,
    all: async (sql, ...p) => db.prepare(sql).all(...p),
    get: async (sql, ...p) => db.prepare(sql).get(...p) ?? null,
    run: async (sql, ...p) => {
      if (/\breturning\b/i.test(sql)) { const rows = db.prepare(sql).all(...p); return { changes: rows.length, rows }; }
      const r = db.prepare(sql).run(...p);
      return { changes: Number(r.changes), rows: [] };
    },
    exec: async sql => db.exec(sql),
    // One transaction. SQLite has one connection, so a transaction inside a transaction simply joins it.
    async tx(fn, { lock } = {}) {
      if (depth) return fn(q);
      db.exec(lock ? 'BEGIN IMMEDIATE' : 'BEGIN');
      depth++;
      try { const out = await fn(q); depth--; db.exec('COMMIT'); return out; } catch (e) { depth--; db.exec('ROLLBACK'); throw e; }
    },
    // Work for one bakery. On SQLite the bakery is kept apart by the queries themselves (every query names it).
    asBakery: (_id, fn) => q.tx(fn),
    // After rows were added with their own ids (a restore), new ids carry on after them. SQLite does this by itself.
    fixIds: async () => {},
    j: (col, key) => `json_extract(${col}, '$.${key}')`,
    jn: (col, key) => `json_extract(${col}, '$.${key}')`,
    jpk: (col, key) => `json_array(json_extract(${col}, '$.${key}'))`,
    data: r => (r == null ? null : typeof r === 'string' ? JSON.parse(r) : r),
  };
  return q;
}

// ---------- PostgreSQL ----------
const SCHEMA_SQL = fileURLToPath(new URL('./sync-hub-postgres.sql', import.meta.url));
const toDollar = sql => { let n = 0; return sql.replace(/\?/g, () => `$${++n}`); };

export async function postgresHubDb({ url, schema = 'bakewise', ca } = {}) {
  if (!/^[a-z_][a-z0-9_]{0,40}$/.test(schema)) throw new Error('HUB_DATABASE_SCHEMA must be a plain lower-case name');
  const { default: pg } = await import('pg');
  // Whole numbers and decimals come back as numbers, as they do from SQLite. Record ids stay well inside 2^53.
  const types = { getTypeParser: (oid, format) => (oid === 20 || oid === 1700 ? v => (v === null ? null : Number(v)) : pg.types.getTypeParser(oid, format)) };
  const ssl = /sslmode=disable/.test(url) || /@(localhost|127\.0\.0\.1)[:/]/.test(url) ? false
    : ca ? { ca: readFileSync(ca, 'utf8'), rejectUnauthorized: true } : { rejectUnauthorized: false };
  const pool = new pg.Pool({ connectionString: url.replace(/[?&]sslmode=[^&]*/g, ''), ssl, types, max: Number(process.env.HUB_DATABASE_POOL) || 8, idleTimeoutMillis: 30_000 });
  pool.on('connect', c => c.query(`SET search_path TO ${schema}`).catch(() => {}));
  pool.on('error', e => log.error('hub', `database connection: ${e.message}`));

  const wrap = (runner, inTx) => {
    const q = {
      kind: 'pg', schema, pool,
      all: async (sql, ...p) => (await runner.query(toDollar(sql), p)).rows,
      get: async (sql, ...p) => (await runner.query(toDollar(sql), p)).rows[0] ?? null,
      run: async (sql, ...p) => { const r = await runner.query(toDollar(sql), p); return { changes: r.rowCount, rows: r.rows }; },
      exec: async sql => { await runner.query(sql); },
      async tx(fn, { lock } = {}) {
        if (inTx) return fn(q);
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          if (lock) await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${schema}:${lock}`]);
          const out = await fn(wrap(c, true));
          await c.query('COMMIT');
          return out;
        } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
      },
      // Work for one bakery, as the restricted role: the database itself refuses any other bakery's rows (R116).
      async asBakery(id, fn) {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          await c.query('SET LOCAL ROLE bakewise_app');
          await c.query("SELECT set_config('app.bakery_id', $1, true)", [String(Number(id))]);
          const out = await fn(wrap(c, true));
          await c.query('COMMIT');
          return out;
        } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
      },
      fixIds: async table => { await runner.query(`SELECT setval(pg_get_serial_sequence('${schema}.${table}', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM ${table}), 1))`); },
      j: (col, key) => `(${col}->>'${key}')`,
      jn: (col, key) => `(${col}->>'${key}')::numeric`,
      jpk: (col, key) => `jsonb_build_array(${col}->'${key}')::text`,
      data: r => (r == null ? null : typeof r === 'string' ? JSON.parse(r) : r),
      end: () => pool.end(),
    };
    return q;
  };
  const q = wrap(pool, false);
  // The tables, the restricted role and its policies. Safe to run on every start.
  const c = await pool.connect();
  try {
    await c.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
    await c.query(`SET search_path TO ${schema}`);
    await c.query(readFileSync(SCHEMA_SQL, 'utf8').replaceAll('{{schema}}', schema));
  } finally { c.release(); }
  return q;
}

// The cloud's database as configured: PostgreSQL when HUB_DATABASE_URL is set, otherwise the server's own SQLite file.
export async function openHubDb(sqliteDb, env = process.env) {
  if (!env.HUB_DATABASE_URL) return sqliteHubDb(sqliteDb);
  const problem = databaseProblem(env);   // R127
  if (problem) throw new Error(problem);
  const q = await postgresHubDb({ url: env.HUB_DATABASE_URL, schema: env.HUB_DATABASE_SCHEMA || 'bakewise', ca: env.HUB_DATABASE_CA || null });
  log.info('hub', `BakeWise cloud data in PostgreSQL (schema ${q.schema})`);
  return q;
}
