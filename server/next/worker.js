import { createDatabase } from './database.js';
import { simulateOne } from './jobs.js';
import { buildOneExport } from './exports.js';
import { createOneProviderOrder,reconcileOne } from './payments.js';
import { messageConfig,dispatchOneMessage } from './messaging.js';
const db=createDatabase();
await db.assertReady();
let stopping=false;
for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{stopping=true;});
console.log('Workflow worker; provider connections require explicit configuration. Notifications are simulated by default.');
while(!stopping) { try { const exported=await buildOneExport(db),notified=messageConfig().enabled?await dispatchOneMessage(db):await simulateOne(db),provider=await createOneProviderOrder(db),reconciled=await reconcileOne(db);if(!exported&&!notified&&!provider&&!reconciled) await new Promise(r=>setTimeout(r,1000)); } catch(e) { console.error(JSON.stringify({event:'worker.failed',code:e.code||'UNKNOWN'})); await new Promise(r=>setTimeout(r,2000)); } }
await db.close();
