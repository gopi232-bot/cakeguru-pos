import { createDatabase } from '../server/next/database.js';
const db=createDatabase();
try { await db.migrate(); console.log(`Workflow schema ready: ${db.schema}`); } finally { await db.close(); }
