// Local logical restore rehearsal, not a production failover/clean-host certification.
import { randomUUID,createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir,writeFile } from 'node:fs/promises';
import { createDatabase } from '../server/next/database.js';
import { replayTombstones } from '../server/next/privacy-lifecycle.js';
const source=createDatabase(),scratch=`cg_restore_${randomUUID().replaceAll('-','')}`;
if(process.env.DATABASE_URL)throw Error('This rehearsal only supports the isolated default local Compose database');
let snapshot,target,created=false;
const docker=args=>{const r=spawnSync('docker',['compose','-f','deploy/compose.local.yml','exec','-T','postgres',...args],{encoding:'utf8',maxBuffer:64*1024*1024});if(r.status!==0)throw Error(`Local backup command failed: ${r.stderr}`);return r.stdout;};
async function fingerprints(c){const names=(await c.query("SELECT tablename FROM pg_tables WHERE schemaname='cg_next' ORDER BY tablename")).rows;const result={};for(const {tablename} of names){if(!/^[a-z_]+$/.test(tablename))throw Error('Unexpected table name');result[tablename]=(await c.query(`SELECT count(*) AS rows,md5(COALESCE(string_agg(payload,',' ORDER BY payload),'')) AS digest FROM (SELECT row_to_json(t)::text AS payload FROM cg_next.${tablename} t) s`)).rows[0];}return result;}
try{
  snapshot=await source.pool.connect();await snapshot.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const token=(await snapshot.query('SELECT pg_export_snapshot() AS token')).rows[0].token;
  const before=await fingerprints(snapshot);
  const dump=docker(['pg_dump','-U','cakeguru','-d','cakeguru_dev','--schema=cg_next','--no-owner','--no-privileges',`--snapshot=${token}`]);
  await snapshot.query('COMMIT');snapshot.release();snapshot=null;
  await mkdir(new URL('../data/recovery/',import.meta.url),{recursive:true});
  await writeFile(new URL('../data/recovery/workflow-local.sql',import.meta.url),dump,{mode:0o600});
  const start=performance.now();await source.pool.query(`CREATE DATABASE ${scratch}`);created=true;
  const restored=spawnSync('docker',['compose','-f','deploy/compose.local.yml','exec','-T','postgres','psql','-U','cakeguru','-d',scratch,'-v','ON_ERROR_STOP=1'],{input:dump,encoding:'utf8',maxBuffer:64*1024*1024});
  if(restored.status!==0)throw Error(`Restore failed: ${restored.stderr}`);
  target=createDatabase({url:`postgres://cakeguru:local-development-only@127.0.0.1:55432/${scratch}`});
  const after=await fingerprints(target.pool);if(JSON.stringify(before)!==JSON.stringify(after))throw Error('Restored fingerprints do not match snapshot');
  // Fetch latest erasures after restoring: an older backup must not resurrect later-erased content.
  const tombstones=(await source.pool.query('SELECT * FROM privacy_tombstones ORDER BY order_id')).rows;
  await writeFile(new URL('../data/recovery/privacy-tombstones.json',import.meta.url),JSON.stringify(tombstones,null,2)+'\n',{mode:0o600});
  const suppression=await target.transaction(c=>replayTombstones(c,tombstones));
  const evidence={capturedAt:new Date().toISOString(),scope:'Local logical restore into disposable database on same PostgreSQL server; not clean-host or regional DR',tablesVerified:Object.keys(before).length,restoreAndVerifyMs:Math.round(performance.now()-start),backupSha256:createHash('sha256').update(dump).digest('hex'),sourceSnapshotMatched:true,backupPath:'data/recovery/workflow-local.sql',limitations:['Object storage/media not yet implemented; not covered','Production encryption/PITR and cloud failover deferred','Current local dataset is small']};
  evidence.tombstoneReplay=suppression;
  await writeFile(new URL('../docs/local-recovery-evidence.json',import.meta.url),JSON.stringify(evidence,null,2)+'\n');console.log(JSON.stringify(evidence,null,2));
}finally{
  if(snapshot){await snapshot.query('ROLLBACK');snapshot.release();}if(target)await target.close();
  if(created&&/^cg_restore_[a-f0-9]{32}$/.test(scratch))await source.pool.query(`DROP DATABASE ${scratch}`);
  await source.close();
}
