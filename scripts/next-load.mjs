// Synthetic, disposable schema. Never runs workloads against cg_next or the legacy shop database.
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createDatabase } from '../server/next/database.js';
import { createApp } from '../server/next/app.js';
import { createService } from '../server/next/service.js';
import { passwordHash } from '../server/next/security.js';
const schema=`load_${randomUUID().replaceAll('-','')}`,db=createDatabase({schema}),service=createService(db);
const count=Number(process.env.LOAD_ORDERS||100), concurrency=Number(process.env.LOAD_CONCURRENCY||8);
if(!Number.isInteger(count)||count<1||count>2000||!Number.isInteger(concurrency)||concurrency<1||concurrency>50)throw Error('Invalid load size');
let server;
try {
  await db.migrate();
  const hash=await passwordHash('Synthetic-Local-Load-Only');
  const owner=(await db.pool.query("INSERT INTO staff(login,name,password_hash,is_admin) VALUES('load-owner','Synthetic owner',$1,true) RETURNING *",[hash])).rows[0];
  const user=(await db.pool.query("INSERT INTO staff(login,name,password_hash) VALUES('load-user','Synthetic combined user',$1) RETURNING *",[hash])).rows[0];
  const setup=await db.transaction(c=>service.setup(c,owner,{name:'Synthetic load',outlets:[{code:'LOAD',name:'Synthetic shop',kind:'shop'}]},randomUUID())),outlet=setup.outlets[0];
  for(const role of ['biller','cashier'])await db.transaction(c=>service.grant(c,owner,{userId:user.id,outletId:outlet.id,role,reason:'Synthetic load'},randomUUID()));
  const product=await db.transaction(c=>service.product(c,owner,{name:'Synthetic untracked product',rateCents:10000,taxBps:500,unit:'each',trackStock:false},randomUUID()));
  server=createApp(db).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const base=`http://127.0.0.1:${server.address().port}`;
  const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({login:'load-user',password:'Synthetic-Local-Load-Only'})});
  if(!login.ok)throw Error('Synthetic login failed');const cookie=login.headers.get('set-cookie').split(';')[0];
  const latencies={quote:[],issue:[],collect:[]};let next=0;
  async function post(path,body,type){const start=performance.now(),response=await fetch(base+'/api'+path,{method:'POST',headers:{cookie,'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify(body)});const result=await response.json();latencies[type].push(performance.now()-start);if(!response.ok)throw Error(`${type}: ${result.error}`);return result;}
  const started=performance.now();
  await Promise.all(Array.from({length:concurrency},async()=>{while(next++<count){const q=await post('/orders',{outletId:outlet.id,kind:'sale',customerLabel:'Synthetic',lines:[{productId:product.id,qtyMilli:1000}]},'quote');await post(`/orders/${q.order.id}/issue`,{version:1},'issue');await post(`/orders/${q.order.id}/collect`,{methods:[{method:'cash',amountCents:10500}]},'collect');}}));
  const elapsed=performance.now()-started;
  const totals=(await db.pool.query('SELECT (SELECT count(*) FROM invoices) AS invoices,(SELECT count(*) FROM receipts) AS receipts,(SELECT sum(amount_cents) FROM receipts) AS collected_cents')).rows[0];
  if(Number(totals.invoices)!==count||Number(totals.receipts)!==count||Number(totals.collected_cents)!==count*10500)throw Error('Load reconciliation failed');
  const percentile=(array,p)=>array.slice().sort((a,b)=>a-b)[Math.min(array.length-1,Math.ceil(array.length*p)-1)];
  const evidence={capturedAt:new Date().toISOString(),scope:'Synthetic local HTTP burst; not a peak/soak/production capacity certification',orders:count,concurrency,elapsedMs:Math.round(elapsed),completedOrdersPerSecond:count/(elapsed/1000),latencyMs:Object.fromEntries(Object.entries(latencies).map(([k,a])=>[k,{p50:percentile(a,.5),p95:percentile(a,.95),p99:percentile(a,.99)}])),totals};
  await writeFile(new URL('../docs/local-load-evidence.json',import.meta.url),JSON.stringify(evidence,null,2)+'\n');console.log(JSON.stringify(evidence,null,2));
}finally{
  if(server)await new Promise(r=>server.close(r));
  if(!/^load_[a-f0-9]{32}$/.test(schema))throw Error('Refusing cleanup of non-test schema');
  await db.pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await db.close();
}
