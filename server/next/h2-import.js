// H2: bring the original app's outlets links, active menu and earlier transactions (read-only archive) into the workflow.
// Dry run by default; apply only with the fingerprint of the snapshot that was reviewed. Re-running never duplicates.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { requireValue as need } from './security.js';
import { audit } from './service.js';
const cents=v=>{need(typeof v==='number'&&Number.isFinite(v)&&v>=0,'Invalid amount in the original database');return Math.round(v*100);};
export function readSnapshot(path){
  const db=new DatabaseSync(path,{readOnly:true});
  try{
    db.exec('PRAGMA query_only=ON; BEGIN');
    need(db.prepare('PRAGMA quick_check').all().every(r=>Object.values(r)[0]==='ok'),'Original database integrity check failed');
    // Explicit columns only: no customer details, staff credentials or settings beyond tax.
    const settings=Object.fromEntries(db.prepare("SELECT key,value FROM settings WHERE key IN ('tax_rate','prices_include_tax','default_hsn')").all().map(r=>[r.key,r.value]));
    const outlets=db.prepare('SELECT id,name,code,kind,active FROM outlets ORDER BY id').all();
    const products=db.prepare("SELECT id,code,name,category,price,gst_rate,hsn,by_weight,track_stock,kind FROM products WHERE active=1 ORDER BY id").all();
    const orders=db.prepare('SELECT id,outlet_id,type,status,subtotal,discount,tax,total,paid,created_at FROM orders ORDER BY id').all();
    const payments=db.prepare('SELECT p.id,p.order_id,o.outlet_id,p.amount,p.method,p.created_at FROM payments p JOIN orders o ON o.id=p.order_id ORDER BY p.id').all();
    db.exec('COMMIT');
    const snapshot={settings,outlets,products,orders,payments};
    return {...snapshot,fingerprint:createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')};
  }finally{db.close();}
}
export async function plan(c,snapshot,config){
  const errors=[],warnings=[],one=async(q,p)=>(await c.query(q,p)).rows[0];
  const outlets=[];
  for(const m of config.outlets){
    const source=snapshot.outlets.find(o=>o.id===m.legacyId);
    if(!source){errors.push(`Original outlet ${m.legacyId} not found`);continue;}
    if(m.name&&source.name!==m.name)errors.push(`Original outlet ${m.legacyId} is "${source.name}", expected "${m.name}"`);
    const target=await one('SELECT * FROM outlets WHERE legacy_id=$1',[m.legacyId])||await one('SELECT * FROM outlets WHERE code=$1 AND legacy_id IS NULL',[m.workflowCode]);
    if(!target){errors.push(`Workflow outlet ${m.workflowCode} not found`);continue;}
    if(target.kind!==source.kind)errors.push(`${source.name} is a ${source.kind} but workflow ${target.name} is a ${target.kind}`);
    const numbered=!!(await one('SELECT 1 FROM document_sequences WHERE outlet_id=$1',[target.id]));
    if(target.code!==m.code&&numbered)errors.push(`${target.name} has numbered documents; its code cannot change to ${m.code}`);
    if(target.code!==m.code&&await one('SELECT 1 FROM outlets WHERE code=$1 AND id<>$2',[m.code,target.id]))errors.push(`Code ${m.code} is used by another outlet`);
    outlets.push({legacyId:source.id,legacyName:source.name,workflowId:target.id,workflowName:target.name,kind:target.kind,fromCode:target.code,toCode:m.code,link:Number(target.legacy_id)!==source.id});
  }
  const byCode=Object.fromEntries(outlets.map(o=>[o.toCode,o])),supply=[];
  for(const [shop,kitchen] of Object.entries(config.suppliedBy||{})){
    const s=byCode[shop],k=byCode[kitchen];
    if(!s||!k||s.kind!=='shop'||k.kind!=='kitchen'){errors.push(`Supply ${shop} ← ${kitchen} must map a shop to a kitchen`);continue;}
    const current=(await one('SELECT supplied_by FROM outlets WHERE id=$1',[s.workflowId])).supplied_by;
    supply.push({shop,kitchen,change:current!==k.workflowId});
  }
  const excluded=new Set();
  for(const x of config.exclude||[]){
    const p=snapshot.products.find(p=>p.id===x.legacyId);
    if(!p)warnings.push(`Excluded item ${x.legacyId} (${x.name}) is not an active original product`);
    else if(p.name!==x.name)errors.push(`Original product ${x.legacyId} is "${p.name}", expected "${x.name}"`);
    else excluded.add(p.id);
  }
  const nil=new Set(config.nilRated||[]);
  for(const name of nil)if(snapshot.products.filter(p=>p.name===name).length!==1)warnings.push(`Zero-rated item "${name}" matches ${snapshot.products.filter(p=>p.name===name).length} active products`);
  const taxDefault=Number(snapshot.settings.tax_rate??0),inclusive=snapshot.settings.prices_include_tax==='1',hsnDefault=snapshot.settings.default_hsn||null;
  const existing=new Map((await c.query('SELECT legacy_id,id FROM products WHERE legacy_id IS NOT NULL')).rows.map(r=>[Number(r.legacy_id),r.id]));
  const create=[],byCategory={};let already=0,skippedKinds=0;
  for(const p of snapshot.products){
    if(excluded.has(p.id))continue;
    if(p.kind!=='standard'){skippedKinds++;continue;}
    if(existing.has(p.id)){already++;continue;}
    const rate=nil.has(p.name)?0:Number(p.gst_rate??taxDefault);if(!(rate>=0&&rate<=100)){errors.push(`${p.name}: invalid GST ${rate}`);continue;}
    const hsn=String(p.hsn||hsnDefault||'').trim()||null;if(hsn&&!/^\d{4,8}$/.test(hsn))warnings.push(`${p.name}: HSN "${hsn}" ignored (not 4–8 digits)`);
    const code=p.code===null||p.code===undefined?null:String(p.code);
    if(code){const clash=await one('SELECT name FROM products WHERE lower(code)=lower($1) AND legacy_id IS NULL',[code]);if(clash)errors.push(`Code ${code} (${p.name}) is already used by workflow product "${clash.name}"`);}
    const row={legacyId:p.id,code,name:p.name,category:p.category||null,rateCents:cents(p.price),taxBps:Math.round(rate*100),unit:p.by_weight?'kg':'each',trackStock:!!p.track_stock,priceIncludesTax:inclusive,hsn:hsn&&/^\d{4,8}$/.test(hsn)?hsn:null};
    create.push(row);const cat=byCategory[row.category||'(none)']||={count:0,rateCents:0};cat.count++;cat.rateCents+=row.rateCents;
  }
  const archived=new Set((await c.query("SELECT kind||':'||source_id AS k FROM legacy_financial_archive")).rows.map(r=>r.k));
  const orders=snapshot.orders.filter(o=>!archived.has(`order:${o.id}`)),payments=snapshot.payments.filter(p=>!archived.has(`payment:${p.id}`));
  return {fingerprint:snapshot.fingerprint,errors,warnings,outlets,supply,
    products:{activeInOriginal:snapshot.products.length,create,already,excluded:[...excluded],nilRated:create.filter(p=>nil.has(p.name)).map(p=>p.name),skippedKinds,byCategory},
    archive:{orders:orders.length,payments:payments.length,orderCents:orders.reduce((n,o)=>n+cents(o.total),0),paymentCents:payments.reduce((n,p)=>n+cents(p.amount),0),toArchive:{orders,payments}}};
}
export async function apply(db,actor,snapshot,config,reviewedFingerprint,rid){
  return db.transaction(async c=>{
    await c.query("SELECT pg_advisory_xact_lock(hashtext('cakeguru-h2-import'))");
    need((await c.query('SELECT is_admin,active FROM staff WHERE id=$1',[actor.id])).rows[0]?.is_admin,'Only the owner can apply the import',403);
    need(snapshot.fingerprint===reviewedFingerprint,'The original database changed since the dry run; run the dry run again and review it',409);
    const prior=(await c.query('SELECT reconciliation FROM legacy_imports WHERE fingerprint=$1',['h2:'+snapshot.fingerprint])).rows[0];if(prior)return {...prior.reconciliation,repeated:true};
    const p=await plan(c,snapshot,config);need(!p.errors.length,'Import refused: '+p.errors.join('; '),422);
    const run=(await c.query('INSERT INTO legacy_imports(fingerprint,source_counts,reconciliation) VALUES($1,$2,$3) RETURNING id',['h2:'+snapshot.fingerprint,
      JSON.stringify({outlets:snapshot.outlets.length,activeProducts:snapshot.products.length,orders:snapshot.orders.length,payments:snapshot.payments.length}),'{}'])).rows[0];
    for(const o of p.outlets){
      await c.query('UPDATE outlets SET code=$2,legacy_id=$3 WHERE id=$1',[o.workflowId,o.toCode,o.legacyId]);
      if(o.link||o.fromCode!==o.toCode)await audit(c,actor,o.workflowId,'outlet.linked',o.workflowId,{legacyId:o.legacyId,fromCode:o.fromCode,toCode:o.toCode},rid);
    }
    const ids=Object.fromEntries(p.outlets.map(o=>[o.toCode,o.workflowId]));
    for(const s of p.supply)if(s.change){await c.query('UPDATE outlets SET supplied_by=$2 WHERE id=$1',[ids[s.shop],ids[s.kitchen]]);await audit(c,actor,ids[s.shop],'outlet.supplier',ids[s.shop],{kitchenId:ids[s.kitchen]},rid);}
    for(const x of p.products.create)await c.query('INSERT INTO products(name,rate_cents,tax_bps,unit,track_stock,price_includes_tax,code,category,hsn,legacy_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [x.name,x.rateCents,x.taxBps,x.unit,x.trackStock,x.priceIncludesTax,x.code,x.category,x.hsn,x.legacyId]);
    const {orders,payments}=p.archive.toArchive;
    for(const o of orders)await c.query("INSERT INTO legacy_financial_archive VALUES($1,'order',$2,$3,$4)",[run.id,o.id,o.outlet_id,JSON.stringify({type:o.type,status:o.status,subtotalCents:cents(o.subtotal),discountCents:cents(o.discount||0),taxCents:cents(o.tax||0),totalCents:cents(o.total),paidCents:cents(o.paid||0),createdAt:o.created_at})]);
    for(const x of payments)await c.query("INSERT INTO legacy_financial_archive VALUES($1,'payment',$2,$3,$4)",[run.id,x.id,x.outlet_id,JSON.stringify({orderSourceId:x.order_id,amountCents:cents(x.amount),method:x.method,createdAt:x.created_at})]);
    // Reconcile what was written against the plan before committing.
    const made=(await c.query('SELECT COALESCE(category,$2) AS category,count(*) AS n,sum(rate_cents) AS cents FROM products WHERE legacy_id=ANY($1::bigint[]) GROUP BY 1',[p.products.create.map(x=>x.legacyId),'(none)'])).rows;
    for(const [cat,v] of Object.entries(p.products.byCategory)){const r=made.find(m=>m.category===cat);need(r&&Number(r.n)===v.count&&Number(r.cents)===v.rateCents,`Reconciliation failed for category ${cat}`,500);}
    const sums=(await c.query(`SELECT count(*) FILTER(WHERE kind='order') AS orders,count(*) FILTER(WHERE kind='payment') AS payments,COALESCE(sum((payload->>'totalCents')::bigint) FILTER(WHERE kind='order'),0) AS order_cents,
      COALESCE(sum((payload->>'amountCents')::bigint) FILTER(WHERE kind='payment'),0) AS payment_cents FROM legacy_financial_archive WHERE import_id=$1`,[run.id])).rows[0];
    need(Number(sums.orders)===orders.length&&Number(sums.payments)===payments.length&&Number(sums.order_cents)===p.archive.orderCents&&Number(sums.payment_cents)===p.archive.paymentCents,'Archive reconciliation failed',500);
    const result={importId:run.id,fingerprint:snapshot.fingerprint,outlets:p.outlets.map(({workflowId,...o})=>o),supply:p.supply,productsCreated:p.products.create.length,productsAlreadyLinked:p.products.already,
      excluded:p.products.excluded,nilRated:p.products.nilRated,byCategory:p.products.byCategory,archivedOrders:orders.length,archivedPayments:payments.length,orderCents:p.archive.orderCents,paymentCents:p.archive.paymentCents,warnings:p.warnings};
    await c.query('UPDATE legacy_imports SET reconciliation=$2 WHERE id=$1',[run.id,JSON.stringify(result)]);
    await audit(c,actor,null,'h2.imported',run.id,{productsCreated:result.productsCreated,archivedOrders:orders.length},rid);
    return result;
  });
}
export async function dryRun(db,snapshot,config){
  const client=await db.pool.connect();
  try{await client.query('BEGIN READ ONLY');return await plan(client,snapshot,config);}finally{await client.query('ROLLBACK');client.release();}
}
