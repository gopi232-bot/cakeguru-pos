import pg from 'pg';
import { readFile } from 'node:fs/promises';
const { Pool } = pg;
pg.types.setTypeParser(1082,value=>value); // Keep business dates as YYYY-MM-DD, independent of host timezone.
export const LOCAL_DATABASE = 'postgres://cakeguru:local-development-only@127.0.0.1:55432/cakeguru_dev';
export const SCHEMA_VERSION=20;
export function createDatabase({ url = process.env.DATABASE_URL || LOCAL_DATABASE, schema = process.env.CG_SCHEMA || 'cg_next' } = {}) {
  if(process.env.NODE_ENV==='production'&&!process.env.DATABASE_URL) throw new Error('Production requires an explicit managed database connection');
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(schema)) throw new Error('Invalid database schema');
  const pool = new Pool({ connectionString:url, max:8, options:`-c search_path=${schema},public`, connectionTimeoutMillis:5000, statement_timeout:15000 });
  return { pool, schema,
    async migrate() {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`cakeguru-migrate-${schema}`]);
        await client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
        const exists = await client.query('SELECT to_regclass($1) AS name',[`${schema}.schema_migrations`]);
        if (!exists.rows[0].name) await client.query(await readFile(new URL('../../db/migrations/001_workflow.sql',import.meta.url),'utf8'));
        const version=Number((await client.query('SELECT max(version) AS version FROM schema_migrations')).rows[0].version);
        if(version<2) await client.query(await readFile(new URL('../../db/migrations/002_outlet_suppliers.sql',import.meta.url),'utf8'));
        if(version<3) await client.query(await readFile(new URL('../../db/migrations/003_handover.sql',import.meta.url),'utf8'));
        if(version<4) await client.query(await readFile(new URL('../../db/migrations/004_privacy.sql',import.meta.url),'utf8'));
        if(version<5) await client.query(await readFile(new URL('../../db/migrations/005_operations.sql',import.meta.url),'utf8'));
        if(version<6) await client.query(await readFile(new URL('../../db/migrations/006_lots.sql',import.meta.url),'utf8'));
        if(version<7) await client.query(await readFile(new URL('../../db/migrations/007_mfa.sql',import.meta.url),'utf8'));
        if(version<8) await client.query(await readFile(new URL('../../db/migrations/008_recipes.sql',import.meta.url),'utf8'));
        if(version<9) await client.query(await readFile(new URL('../../db/migrations/009_legacy_rehearsal.sql',import.meta.url),'utf8'));
        if(version<10) await client.query(await readFile(new URL('../../db/migrations/010_inclusive_pricing.sql',import.meta.url),'utf8'));
        if(version<11) await client.query(await readFile(new URL('../../db/migrations/011_exports.sql',import.meta.url),'utf8'));
        if(version<12) await client.query(await readFile(new URL('../../db/migrations/012_payments.sql',import.meta.url),'utf8'));
        if(version<13) await client.query(await readFile(new URL('../../db/migrations/013_command_access.sql',import.meta.url),'utf8'));
        if(version<14) await client.query(await readFile(new URL('../../db/migrations/014_messaging.sql',import.meta.url),'utf8'));
        if(version<15) await client.query(await readFile(new URL('../../db/migrations/015_dashboard_roles.sql',import.meta.url),'utf8'));
        if(version<16) await client.query(await readFile(new URL('../../db/migrations/016_purchasing.sql',import.meta.url),'utf8'));
        if(version<17) await client.query(await readFile(new URL('../../db/migrations/017_menu.sql',import.meta.url),'utf8'));
        if(version<18) await client.query(await readFile(new URL('../../db/migrations/018_counter.sql',import.meta.url),'utf8'));
        if(version<19) await client.query(await readFile(new URL('../../db/migrations/019_kitchen.sql',import.meta.url),'utf8'));
        if(version<20) await client.query(await readFile(new URL('../../db/migrations/020_cake.sql',import.meta.url),'utf8'));
        await client.query('COMMIT');
      } catch(e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    },
    async transaction(action) {
      const client = await pool.connect();
      try { await client.query('BEGIN'); const result = await action(client); await client.query('COMMIT'); return result; }
      catch(e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    },
    async assertReady(){const result=await pool.query('SELECT max(version) AS version FROM schema_migrations');if(Number(result.rows[0].version)!==SCHEMA_VERSION)throw new Error(`Database migration required: run npm run db:migrate for version ${SCHEMA_VERSION}`);},
    close:()=>pool.end(),
  };
}
