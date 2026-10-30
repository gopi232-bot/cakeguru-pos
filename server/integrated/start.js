import { createDatabase } from '../next/database.js';
import { app as legacyApp } from '../index.js';
import { db as legacyDb } from '../db.js';
import { createDashboardApp } from './app.js';
const db=createDatabase();await db.assertReady();
const server=createDashboardApp({workflowDb:db,legacyDb,legacyApp}).listen(Number(process.env.NEXT_PORT||3100),process.env.NEXT_HOST||'127.0.0.1',()=>console.log('Cake Guru original dashboard + integrated workflows: http://127.0.0.1:3100/dashboard'));
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{server.close(async()=>{await db.close();legacyDb.close();process.exit(0);});setTimeout(()=>process.exit(1),10000).unref();});
