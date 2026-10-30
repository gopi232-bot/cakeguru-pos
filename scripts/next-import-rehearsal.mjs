import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { createDatabase } from '../server/next/database.js';
import { readLegacySnapshot,rehearseImport } from '../server/next/legacy-import.js';
const schema=`import_${randomUUID().replaceAll('-','')}`,db=createDatabase({schema});
try{
  const source=readLegacySnapshot(fileURLToPath(new URL('../data/cakeguru.db',import.meta.url)));await db.migrate();
  const result=await db.transaction(c=>rehearseImport(c,source));
  const replay=await db.transaction(c=>rehearseImport(c,source));if(!isDeepStrictEqual(result,replay))throw Error('Import replay did not match');
  const evidence={capturedAt:new Date().toISOString(),sourceFingerprint:source.fingerprint,replayMatched:true,...result};
  await writeFile(new URL('../docs/local-import-evidence.json',import.meta.url),JSON.stringify(evidence,null,2)+'\n');console.log(JSON.stringify(evidence,null,2));
}finally{if(/^import_[a-f0-9]{32}$/.test(schema))await db.pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await db.close();}
