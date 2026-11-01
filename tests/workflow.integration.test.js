import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID,createHmac } from 'node:crypto';
import { createDatabase } from '../server/next/database.js';
import { createService, command } from '../server/next/service.js';
import { createApp } from '../server/next/app.js';
import { passwordHash } from '../server/next/security.js';
import { simulateOne } from '../server/next/jobs.js';
import { createPrivacyService,withdraw,currentConsent } from '../server/next/privacy.js';
import { createOperations,report } from '../server/next/operations.js';
import { erase,correct,incident,incidentEvent,replayTombstones,retentionSweep } from '../server/next/privacy-lifecycle.js';
import { dispatchMany,reportDiscrepancy,approveDiscrepancy } from '../server/next/logistics.js';
import { manageMfa,verifyMfa,totp } from '../server/next/mfa.js';
import { recipe,ingredientReceipt } from '../server/next/manufacturing.js';
import { requestExport,buildOneExport,csvCell } from '../server/next/exports.js';
import { startIntent,acceptWebhook,createOneProviderOrder,reconcileOne,collectIntent,recoverIntent,verifyCheckout } from '../server/next/payments.js';
import { dispatchOneMessage,messageStatuses } from '../server/next/messaging.js';
import { saveCakeItem,saveMedia,kitchenView } from '../server/next/cakes.js';

test('PostgreSQL workflows preserve money, stock and outlet permissions', {timeout:90000}, async t=>{
  const schema=`test_${randomUUID().replaceAll('-','')}`, db=createDatabase({schema}), service=createService(db),privacy=createPrivacyService();
  await db.migrate();
  const operations=createOperations();
  const password='Synthetic-Test-Password-Only', hash=await passwordHash(password);
  const staff=async(name,admin=false)=>(await db.pool.query('INSERT INTO staff(login,name,password_hash,is_admin) VALUES($1,$1,$2,$3) RETURNING *',[name,hash,admin])).rows[0];
  const owner=await staff('owner',true), biller=await staff('biller'), cashier=await staff('cashier'), finance=await staff('finance'), production=await staff('production'), supervisor=await staff('supervisor'), icing=await staff('icing');
  const invoke=(user,method,body={},extra=null,key=randomUUID())=>command(db,user,key,`${method}:${extra||''}`,body,randomUUID(),c=>extra?service[method](c,user,extra,body,randomUUID()):service[method](c,user,body,randomUUID()));
  let shop,kitchen,other,product,cake;
  let server;
  try {
    await t.test('HO setup is idempotent and supports arbitrary outlet count',async()=>{
      const key=randomUUID(), body={name:'Synthetic HO',outlets:[{code:'A',name:'Shop A',kind:'shop'},{code:'K',name:'Kitchen',kind:'kitchen'},{code:'B',name:'Shop B',kind:'shop'}]};
      const a=await invoke(owner,'setup',body,null,key), b=await invoke(owner,'setup',body,null,key);
      assert.deepEqual(a,b); [shop,kitchen,other]=a.outlets;
      assert.equal((await db.pool.query('SELECT count(*) FROM outlets')).rows[0].count,'3');
      await invoke(owner,'supplier',{kitchenId:kitchen.id},shop.id);
      await assert.rejects(invoke(owner,'setup',body),/already complete/);
    });
    const grant=async(user,role,outlet=shop.id,endsAt=null)=>invoke(owner,'grant',{userId:user.id,outletId:outlet,role,endsAt,reason:'Synthetic fixture'});
    await grant(biller,'biller'); await grant(cashier,'cashier'); await grant(finance,'finance'); await grant(production,'production',kitchen.id); await grant(supervisor,'supervisor'); await grant(icing,'icing',kitchen.id);
    await db.transaction(c=>privacy.publish(c,owner,{version:'synthetic-v1',language:'en',title:'Synthetic test notice',body:'Synthetic order updates only; no actual communications are sent.',contact:'Synthetic privacy desk',categories:['Order reference','Payment status'],purposes:['order_updates'],confirmReviewed:true},randomUUID()));
    product=await invoke(owner,'product',{name:'Synthetic pastry',unit:'each',rateCents:10000,taxBps:500});
    cake=await invoke(owner,'product',{name:'Synthetic cake',unit:'kg',rateCents:200000,taxBps:0,trackStock:false});
    const quote=(user=biller,kind='sale',agreedAdvanceCents=0)=>invoke(user,'quote',{outletId:shop.id,kind,customerLabel:'Synthetic customer',customerMobile:'9000000000',customerPhone:'+919000000000',whatsappOptIn:true,noticeVersion:'synthetic-v1',agreedAdvanceCents,deliveryDate:'2026-11-04',preparationDate:'2026-11-03',kitchenId:kitchen.id,...(kind==='cake'?{details:{deliveryTime:'17:00'}}:{}),lines:[{productId:kind==='cake'?cake.id:product.id,qtyMilli:1000}]});
    await t.test('produce, dispatch and partial receipt conserve quantities with replay protection',async()=>{
      const batch=await invoke(production,'production',{outletId:kitchen.id,productId:product.id,qtyMilli:20000,madeOn:'2026-11-01',expiresOn:'2026-11-05'});
      const transfer=await invoke(production,'dispatch',{outletId:kitchen.id,toOutlet:shop.id,productId:product.id,batchId:batch.id,qtyMilli:20000});
      const key=randomUUID(), body={qtyMilli:18000};
      const first=await invoke(supervisor,'receive',body,transfer.id,key), replay=await invoke(supervisor,'receive',body,transfer.id,key);
      assert.deepEqual(first,replay);assert.equal(first.state,'partial');assert.equal(Number(first.sent_milli)-Number(first.received_milli),2000);
      assert.equal(Number((await db.pool.query('SELECT qty_milli FROM stock_balances WHERE outlet_id=$1',[shop.id])).rows[0].qty_milli),18000);
      await assert.rejects(invoke(supervisor,'receive',{qtyMilli:3000},transfer.id),/exceeds unresolved/);
    });
    let q, invoice;
    await t.test('biller issues before collection and biller-only cannot collect',async()=>{
      q=(await quote()).order;
      invoice=await invoke(biller,'issue',{version:1},q.id);
      assert.ok(invoice.number.startsWith('INV/A/'));
      assert.equal((await db.pool.query('SELECT count(*) FROM receipts')).rows[0].count,'0');
      await assert.rejects(invoke(biller,'handover',{},q.id),/Collect remaining/);
      await assert.rejects(invoke(biller,'collect',{methods:[{method:'cash',amountCents:10500}]},q.id),/cashier/);
    });
    await t.test('concurrent cashiers cannot double-collect and paid tile leaves queue',async()=>{
      const results=await Promise.allSettled([1,2].map(()=>invoke(cashier,'collect',{methods:[{method:'cash',amountCents:10500}]},q.id)));
      assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
      assert.equal((await db.pool.query('SELECT count(*) FROM receipts WHERE order_id=$1',[q.id])).rows[0].count,'1');
      assert.equal((await db.pool.query('SELECT count(*) FROM stock_movements WHERE source_key LIKE $1',[`sale:${invoice.id}:%`])).rows[0].count,'1');
    });
    await t.test('temporary combined role can collect own invoice; revocation keeps biller and blocks new collection',async()=>{
      const temp=await grant(biller,'cashier',shop.id,new Date(Date.now()+60000).toISOString());
      const own=(await quote()).order; await invoke(biller,'issue',{version:1},own.id);
      const receipt=await invoke(biller,'collect',{methods:[{method:'upi',amountCents:10500}]},own.id);
      assert.equal(receipt.receipt.collector_id,biller.id);assert.equal(receipt.receipt.authorizing_grant,temp.id);
      await invoke(owner,'revoke',{reason:'Shift ended'},temp.id);
      const later=(await quote()).order;await invoke(biller,'issue',{version:1},later.id);
      await assert.rejects(invoke(biller,'collect',{methods:[{method:'cash',amountCents:10500}]},later.id),/cashier/);
      await assert.rejects(invoke(biller,'grant',{userId:biller.id,outletId:shop.id,role:'cashier',reason:'Self'}),/Admin only/);
    });
    await t.test('expired and other-outlet grants do not authorize collection',async()=>{
      await invoke(owner,'grant',{userId:biller.id,outletId:shop.id,role:'cashier',reason:'Expired',startsAt:'2020-01-01T00:00:00Z',endsAt:'2020-01-01T01:00:00Z'});
      await grant(biller,'cashier',other.id);
      const own=(await quote()).order;await invoke(biller,'issue',{version:1},own.id);
      await assert.rejects(invoke(biller,'collect',{methods:[{method:'cash',amountCents:10500}]},own.id),/cashier/);
      await assert.rejects(invoke(owner,'collect',{methods:[{method:'cash',amountCents:10500}]},own.id),/Admins cannot/);
    });
    await t.test('cashier cannot refund/cancel; finance cancellation retains invoice and releases reservation',async()=>{
      const own=(await quote()).order;const issued=await invoke(biller,'issue',{version:1},own.id);
      await assert.rejects(invoke(cashier,'cancel',{reason:'No payment'},own.id),/finance/);
      await assert.rejects(invoke(cashier,'refund',{amountCents:100,reason:'Spoiled'},q.id),/finance/);
      await invoke(finance,'cancel',{reason:'Unpaid after closing'},own.id);
      assert.ok((await db.pool.query('SELECT cancelled_at FROM invoices WHERE id=$1',[issued.id])).rows[0].cancelled_at);
      const refund=await invoke(finance,'refund',{amountCents:500,reason:'Spoilage allowance'},q.id);assert.equal(Number(refund.amount_cents),500);
    });
    await t.test('cake form: eggless rate, two tiers, add-ons, kitchen deadline, and the kitchen sees no phone or address (R17-R22)',async()=>{
      const save=b=>db.transaction(c=>saveCakeItem(c,owner,b,randomUUID()));
      const choc=await save({role:'flavour',name:'Synthetic chocolate',rateCents:100000,egglessRateCents:120000,taxBps:0}),van=await save({role:'flavour',name:'Synthetic vanilla',rateCents:80000,egglessRateCents:90000,taxBps:0});
      const fondant=await save({role:'addon',charge:'per_kg',name:'Synthetic fondant',rateCents:20000,taxBps:0}),topper=await save({role:'addon',charge:'at_order',name:'Synthetic photo topper',taxBps:0}),candle=await save({role:'addon',charge:'fixed',name:'Synthetic candle',rateCents:1000,taxBps:0});
      await assert.rejects(save({role:'flavour',name:'Synthetic',rateCents:100000,taxBps:0}),/Eggless price/);
      await assert.rejects(invoke(biller,'quote',{outletId:shop.id,kind:'sale',customerLabel:'Walk-in',lines:[{productId:choc.id,qtyMilli:1000}]}),/cake price list/);
      const body={outletId:shop.id,kind:'cake',customerLabel:'Synthetic tiers',customerMobile:'9000000002',agreedAdvanceCents:150000,deliveryDate:'2026-11-04',kitchenId:kitchen.id,
        lines:[{productId:choc.id,qtyMilli:1000,eggless:true},{productId:van.id,qtyMilli:1500},{productId:fondant.id,qtyMilli:1000},{productId:topper.id,qtyMilli:1000,rateCents:30000}],
        details:{deliveryTime:'00:30',cakeMessage:'Synthetic message',delivery:{mode:'delivery',address:'Synthetic street 1'},recipient:{name:'Synthetic friend',mobile:'9000000003'}}};
      await assert.rejects(invoke(biller,'quote',{...body,details:{}}),/handover time/);
      await assert.rejects(invoke(biller,'quote',{...body,lines:[{productId:topper.id,qtyMilli:1000,rateCents:30000}]}),/at least one flavour/);
      const {order:o}=await invoke(biller,'quote',body);
      // Eggless chocolate 1 kg 1,200 + vanilla 1.5 kg 1,200 + fondant on the whole 2.5 kg 500 + topper agreed at 300.
      assert.equal(Number(o.estimated_cents),320000);
      assert.equal(o.details.kitchenBy,'2026-11-03 23:30');
      assert.equal((await db.pool.query("SELECT to_char(preparation_date,'YYYY-MM-DD') AS d FROM orders WHERE id=$1",[o.id])).rows[0].d,'2026-11-03');
      const kitchenSees=kitchenView(o.details);assert.equal(kitchenSees.recipient,undefined);assert.deepEqual(kitchenSees.delivery,{mode:'delivery'});assert.equal(kitchenSees.cakeMessage,'Synthetic message');
      // R21: a later price change does not touch the booked cake.
      await save({id:choc.id,role:'flavour',name:'Synthetic chocolate',rateCents:200000,egglessRateCents:250000,taxBps:0});
      await invoke(cashier,'collect',{methods:[{method:'cash',amountCents:150000}]},o.id);
      const tiers=(await db.pool.query("SELECT id FROM order_lines WHERE order_id=$1 AND cake_part='flavour'",[o.id])).rows;
      const issued=await invoke(biller,'issue',{version:1,weights:Object.fromEntries(tiers.map(l=>[l.id,1000])),extraLines:[{productId:candle.id,qtyMilli:2000}]},o.id);
      // R20-R22: 1 kg at the booked eggless 1,200 + 1 kg vanilla 800 + fondant on the final 2 kg 400 + topper 300 + 2 candles 20.
      assert.equal(Number(issued.total_cents),272000);
      await assert.rejects(db.transaction(c=>saveMedia(c,biller,'photo',shop.id,Buffer.from('<svg/>'))),/JPEG, PNG/);
      await assert.rejects(db.transaction(c=>saveMedia(c,biller,'design',shop.id,Buffer.from([0xff,0xd8,0xff,0xe0]))),/Admin only/);
      assert.equal((await db.transaction(c=>saveMedia(c,biller,'photo',shop.id,Buffer.from([0xff,0xd8,0xff,0xe0,0,0])))).mime,'image/jpeg');
    });
    await t.test('a cake reaches the kitchen only after the whole advance asked for is paid (R13, R15)',async()=>{
      const o=(await quote(biller,'cake',100000)).order;
      await invoke(cashier,'collect',{methods:[{method:'cash',amountCents:60000}]},o.id);
      await assert.rejects(invoke(icing,'prepare',{state:'inprogress'},o.id),/Advance must/,'part of the advance is not enough, even above 25%');
      await invoke(cashier,'collect',{methods:[{method:'upi',amountCents:40000}]},o.id);
      await invoke(icing,'prepare',{state:'inprogress'},o.id);
    });
    await t.test('cake advance estimate has no payment effect; 25% minimum and actual-weight billing reuse advance',async()=>{
      await assert.rejects(quote(biller,'cake',49999),/at least 25%/);
      const cakeQuote=await quote(biller,'cake',50000);const o=cakeQuote.order;
      assert.ok(cakeQuote.advanceDocument.number.startsWith('ADV/A/'));
      assert.equal((await db.pool.query('SELECT count(*) FROM receipts WHERE order_id=$1',[o.id])).rows[0].count,'0');
      await assert.rejects(invoke(icing,'prepare',{state:'inprogress'},o.id),/Advance must/);
      await invoke(cashier,'collect',{methods:[{method:'cash',amountCents:50000}]},o.id);
      await invoke(icing,'prepare',{state:'inprogress'},o.id);await invoke(icing,'prepare',{state:'prepared'},o.id);
      const line=(await db.pool.query('SELECT id FROM order_lines WHERE order_id=$1',[o.id])).rows[0];
      const issued=await invoke(biller,'issue',{version:1,weights:{[line.id]:1100}},o.id);assert.equal(Number(issued.total_cents),220000);
      const result=await invoke(cashier,'collect',{methods:[{method:'card',amountCents:170000}]},o.id);assert.equal(result.outstandingCents,0);
      assert.equal(Number((await db.pool.query('SELECT sum(amount_cents) AS n FROM receipts WHERE order_id=$1',[o.id])).rows[0].n),220000);
      assert.ok((await db.pool.query('SELECT * FROM outbox WHERE order_id=$1',[o.id])).rowCount>0);
      await assert.rejects(invoke(biller,'handover',{},o.id),/physically receive/);
      await db.transaction(c=>operations.arrival(c,supervisor,o.id,{physicallyVerified:true},randomUUID()));
      await invoke(biller,'handover',{},o.id);
      assert.ok((await db.pool.query('SELECT fulfilled_at FROM orders WHERE id=$1',[o.id])).rows[0].fulfilled_at);
    });
    await t.test('only Finance can cancel an unpaid advance estimate and its running number remains recorded',async()=>{
      const saved=await quote(biller,'cake',50000);await assert.rejects(invoke(cashier,'cancel',{reason:'Cannot cancel'},saved.order.id),/finance/);
      await invoke(finance,'cancel',{reason:'Customer did not pay the requested advance'},saved.order.id);
      assert.equal((await db.pool.query('SELECT state FROM orders WHERE id=$1',[saved.order.id])).rows[0].state,'cancelled');
      assert.equal((await db.pool.query('SELECT number FROM advance_documents WHERE order_id=$1',[saved.order.id])).rows[0].number,saved.advanceDocument.number);
      await assert.rejects(invoke(cashier,'collect',{methods:[{method:'cash',amountCents:50000}]},saved.order.id),/cancelled/);
    });
    await t.test('a lower final weight requires Finance to return excess advance before handover',async()=>{
      const saved=await quote(biller,'cake',50000),o=saved.order;await invoke(cashier,'collect',{methods:[{method:'cash',amountCents:50000}]},o.id);
      await invoke(icing,'prepare',{state:'inprogress'},o.id);await invoke(icing,'prepare',{state:'prepared'},o.id);
      await db.transaction(c=>operations.arrival(c,supervisor,o.id,{physicallyVerified:true},randomUUID()));
      const line=(await db.pool.query('SELECT id FROM order_lines WHERE order_id=$1',[o.id])).rows[0];
      await invoke(biller,'issue',{version:1,weights:{[line.id]:100}},o.id);
      await assert.rejects(invoke(biller,'handover',{},o.id),/overpayment/);
      await invoke(finance,'refund',{amountCents:30000,reason:'Final weight reduced total below advance',method:'cash'},o.id);
      assert.equal(Number((await db.pool.query('SELECT credit_cents FROM invoices WHERE order_id=$1',[o.id])).rows[0].credit_cents),0);
      await invoke(biller,'handover',{},o.id);
    });
    await t.test('wastage replay and kitchen acknowledgment cannot deduct twice',async()=>{
      const key=randomUUID(),body={outletId:shop.id,productId:product.id,qtyMilli:3000,reason:'Spoiled'};
      const before=Number((await db.pool.query('SELECT qty_milli FROM stock_balances WHERE outlet_id=$1',[shop.id])).rows[0].qty_milli);
      const w=await invoke(supervisor,'waste',body,null,key);await invoke(supervisor,'waste',body,null,key);
      await invoke(production,'acknowledge',{outletId:kitchen.id},w.id);
      const after=Number((await db.pool.query('SELECT qty_milli FROM stock_balances WHERE outlet_id=$1',[shop.id])).rows[0].qty_milli);assert.equal(before-after,3000);
    });
    await t.test('same command key cannot be reused with a different body',async()=>{
      const key=randomUUID(),body={outletId:shop.id,productId:product.id,qtyMilli:1000,reason:'Fixture'};
      await invoke(supervisor,'waste',body,null,key);
      await assert.rejects(invoke(supervisor,'waste',{...body,qtyMilli:2000},null,key),/different command/);
    });
    await t.test('concurrent local workers claim separate jobs and mark simulated, not delivered',async()=>{
      const before=Number((await db.pool.query("SELECT count(*) FROM outbox WHERE state='pending'")).rows[0].count);
      const results=await Promise.all([simulateOne(db),simulateOne(db)]);
      assert.equal(results.filter(Boolean).length,Math.min(2,before));
      assert.equal(Number((await db.pool.query("SELECT count(*) FROM outbox WHERE state='simulated'")).rows[0].count),Math.min(2,before));
      assert.equal((await db.pool.query('SELECT count(*) FROM outbox WHERE attempts>1')).rows[0].count,'0');
    });
    await t.test('optional messaging requires notice evidence; declining it does not prevent a sale',async()=>{
      const body={outletId:shop.id,kind:'sale',customerLabel:'Synthetic',lines:[{productId:product.id,qtyMilli:1000}],whatsappOptIn:true};
      await assert.rejects(invoke(biller,'quote',body),/notice version/);
      const ordinary=await invoke(biller,'quote',{...body,whatsappOptIn:false});
      assert.equal(ordinary.preferences,null);
      assert.equal((await db.pool.query('SELECT count(*) FROM consent_events WHERE order_id=$1',[ordinary.order.id])).rows[0].count,'0');
    });
    await t.test('withdrawal suppresses queued payloads without undoing collected money',async()=>{
      const saved=await quote(biller,'cake',50000),o=saved.order;
      await invoke(cashier,'collect',{methods:[{method:'cash',amountCents:50000}]},o.id);
      assert.equal(await currentConsent(db.pool,o.id),true);
      const token=saved.preferences.withdrawalPath.split('#')[1];
      await db.transaction(c=>withdraw(c,token,randomUUID()));await db.transaction(c=>withdraw(c,token,randomUUID()));
      assert.equal(await currentConsent(db.pool,o.id),false);
      const jobs=(await db.pool.query('SELECT state,payload FROM outbox WHERE order_id=$1',[o.id])).rows;
      assert.ok(jobs.every(j=>j.state==='suppressed'&&Object.keys(j.payload).length===0));
      assert.equal((await db.pool.query("SELECT count(*) FROM consent_events WHERE order_id=$1 AND action='withdrawn'",[o.id])).rows[0].count,'1');
      assert.equal(Number((await db.pool.query('SELECT sum(amount_cents) AS amount FROM receipts WHERE order_id=$1',[o.id])).rows[0].amount),50000);
    });
    await t.test('privacy cases require verification and separate officer authority',async()=>{
      await assert.rejects(db.transaction(c=>privacy.open(c,finance,{orderId:q.id,kind:'access',summary:'Synthetic access request'},randomUUID())),/privacy/);
      const request=await db.transaction(c=>privacy.open(c,owner,{orderId:q.id,kind:'access',summary:'Synthetic access request'},randomUUID()));
      await assert.rejects(db.transaction(c=>privacy.access(c,owner,request.id,randomUUID())),/Verified access/);
      await db.transaction(c=>privacy.update(c,owner,request.id,{action:'verify',verificationMethod:'in-person-record-match'},randomUUID()));
      const result=await db.transaction(c=>privacy.access(c,owner,request.id,randomUUID()));assert.equal(result.order.id,q.id);assert.ok(!result.order.password_hash);
      await db.transaction(c=>privacy.update(c,owner,request.id,{action:'complete',resolution:'Reviewed order-specific response supplied through approved process'},randomUUID()));
      await assert.rejects(db.transaction(c=>privacy.retention(c,owner,{recordClass:'order',minimumDays:30,purpose:'Test',confirmLegalReview:true},randomUUID())),/365/);
      const erasure=await db.transaction(c=>privacy.open(c,owner,{orderId:q.id,kind:'erasure',summary:'Synthetic erasure request'},randomUUID()));
      await db.transaction(c=>privacy.update(c,owner,erasure.id,{action:'verify',verificationMethod:'in-person-record-match'},randomUUID()));
      await assert.rejects(db.transaction(c=>privacy.update(c,owner,erasure.id,{action:'complete',resolution:'Attempt unchecked erasure'},randomUUID())),/retained-record/);
    });
    await t.test('cake cart keeps each-priced addons fixed while repricing only weight lines',async()=>{
      const addon=await invoke(owner,'product',{name:'Synthetic topper',unit:'each',rateCents:5000,taxBps:0,trackStock:false});
      const saved=await invoke(biller,'quote',{outletId:shop.id,kind:'cake',customerLabel:'Synthetic multi-line cake',customerMobile:'9000000001',agreedAdvanceCents:51250,preparationDate:'2026-11-03',deliveryDate:'2026-11-04',kitchenId:kitchen.id,lines:[{productId:cake.id,qtyMilli:1000},{productId:addon.id,qtyMilli:1000}],details:{flavour:'Vanilla',cakeMessage:'Synthetic',deliveryTime:'17:00'}});
      await invoke(cashier,'collect',{methods:[{method:'cash',amountCents:51250}]},saved.order.id);
      const line=(await db.pool.query("SELECT id FROM order_lines WHERE order_id=$1 AND unit='kg'",[saved.order.id])).rows[0];
      const issued=await invoke(biller,'issue',{version:1,weights:{[line.id]:1100}},saved.order.id);assert.equal(Number(issued.total_cents),225000);
    });
    await t.test('live kitchen: a bill prints one KOT per section with only its own items',async()=>{
      const counter=await import('../server/next/counter.js');
      const pizza=await invoke(owner,'product',{name:'Synthetic pizza',unit:'each',rateCents:24900,taxBps:500,trackStock:false,category:'Pizza'});
      const scoop=await invoke(owner,'product',{name:'Synthetic scoop',unit:'each',rateCents:8000,taxBps:500,trackStock:false,category:'Ice cream'});
      await assert.rejects(db.transaction(c=>counter.saveKitchenSection(c,biller,{name:'Pizza oven',categories:'Pizza'},randomUUID())));
      await db.transaction(c=>counter.saveKitchenSection(c,owner,{name:'Pizza oven',categories:'Pizza'},randomUUID()));
      await db.transaction(c=>counter.saveKitchenSection(c,owner,{name:'Ice cream counter',categories:' ice cream , '},randomUUID()));
      await assert.rejects(db.transaction(c=>counter.saveKitchenSection(c,owner,{name:'Second oven',categories:'pizza'},randomUUID())),/already sent to Pizza oven/);
      const q=(await invoke(biller,'quote',{outletId:shop.id,kind:'sale',customerLabel:'Synthetic table',lines:[{productId:pizza.id,qtyMilli:2000},{productId:scoop.id,qtyMilli:1000},{productId:product.id,qtyMilli:1000}]})).order;
      await invoke(biller,'issue',{version:q.version},q.id);
      const kots=await counter.orderKots(db.pool,q.id);
      assert.deepEqual(kots.map(k=>[k.section,k.lines.map(l=>l.name+' x'+Number(l.qty_milli)/1000)]),[['Pizza oven',['Synthetic pizza x2']],['Ice cream counter',['Synthetic scoop x1']]]);
    });
    await t.test('counter: held bills, mobile search, pickup extras, excess advance, and advances kept out of sales',async()=>{
      const counter=await import('../server/next/counter.js'),day=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
      const cakeBody={outletId:shop.id,kind:'cake',customerLabel:'Synthetic pickup',customerMobile:'+91 98765 43210',agreedAdvanceCents:150000,preparationDate:'2026-11-03',deliveryDate:'2026-11-04',kitchenId:kitchen.id,details:{deliveryTime:'17:00'},lines:[{productId:cake.id,qtyMilli:1000}]};
      await assert.rejects(invoke(biller,'quote',{...cakeBody,customerLabel:'Walk-in'}),/name/);
      await assert.rejects(invoke(biller,'quote',{...cakeBody,customerMobile:''}),/mobile/);
      await assert.rejects(invoke(biller,'quote',{...cakeBody,customerMobile:'12345'}),/10 digits/);
      const held=await db.transaction(c=>counter.holdBill(c,biller,{outletId:shop.id,kind:'sale',label:'Synthetic table',payload:{fields:{customerLabel:'Synthetic table'},lines:[{productId:product.id,quantity:'1'}]}},randomUUID()));
      assert.equal((await db.transaction(c=>counter.heldBills(c,biller,shop.id))).length,1);
      const sale={outletId:shop.id,kind:'sale',customerLabel:'Synthetic table',heldId:held.id,lines:[{productId:product.id,qtyMilli:1000}]};
      await invoke(biller,'quote',sale);await assert.rejects(invoke(biller,'quote',sale),/already completed/);
      assert.equal((await db.transaction(c=>counter.heldBills(c,biller,shop.id))).length,0);
      assert.deepEqual((await db.pool.query('SELECT payload FROM held_bills WHERE id=$1',[held.id])).rows[0].payload,{});
      const report0=await db.transaction(c=>report(c,finance,shop.id,day,day));
      const o=(await invoke(biller,'quote',cakeBody)).order;assert.equal(o.customer_mobile,'9876543210');
      await invoke(cashier,'collect',{methods:[{method:'cash',amountCents:150000}]},o.id);
      const report1=await db.transaction(c=>report(c,finance,shop.id,day,day));
      assert.equal(report1.advanceTotalCents-report0.advanceTotalCents,150000);assert.equal(report1.sales.amount_cents,report0.sales.amount_cents);
      const found=await db.transaction(c=>counter.findOrders(c,biller,shop.id,'98765 43210'));assert.deepEqual(found.map(f=>f.id),[o.id]);
      const line=(await db.pool.query("SELECT id FROM order_lines WHERE order_id=$1 AND unit='kg'",[o.id])).rows[0];
      await assert.rejects(invoke(biller,'issue',{version:1,weights:{[line.id]:600},extraLines:[{productId:product.id,qtyMilli:1000}]},o.id),/add-on from the cake price list/);
      const candles=await db.transaction(c=>saveCakeItem(c,owner,{role:'addon',charge:'fixed',name:'Synthetic candles',rateCents:10000,taxBps:500},randomUUID()));
      await assert.rejects(invoke(biller,'issue',{version:1,weights:{[line.id]:600},extraLines:[{productId:candles.id,qtyMilli:1500}]},o.id),/Whole items/);
      const issued=await invoke(biller,'issue',{version:1,weights:{[line.id]:600},extraLines:[{productId:candles.id,qtyMilli:1000}]},o.id);
      assert.equal(Number(issued.total_cents),120000+10500);
      const report2=await db.transaction(c=>report(c,finance,shop.id,day,day));
      assert.equal(report2.sales.amount_cents-report1.sales.amount_cents,130500);assert.equal(report2.advanceTotalCents,report1.advanceTotalCents);
      assert.equal(Number(report2.advancesAdjusted.amount_cents)-Number(report1.advancesAdjusted.amount_cents),130500);
      assert.deepEqual((await db.transaction(c=>counter.excessDue(c,cashier,shop.id))).map(x=>[x.order_id,Number(x.excess_cents)]),[[o.id,19500]]);
      await assert.rejects(db.transaction(c=>counter.returnExcess(c,biller,o.id,{method:'cash'},randomUUID())),/cashier/);
      await db.transaction(c=>counter.returnExcess(c,cashier,o.id,{method:'cash'},randomUUID()));
      await assert.rejects(db.transaction(c=>counter.returnExcess(c,cashier,o.id,{method:'cash'},randomUUID())),/Nothing to return/);
      const report3=await db.transaction(c=>report(c,finance,shop.id,day,day));
      assert.equal(Number(report3.advanceRefunds.amount_cents),Number(report2.advanceRefunds.amount_cents));
    });
    await t.test('reviewed erasure respects retention and holds, redacts copies and preserves deduplication and money',async()=>{
      const saved=await quote(),o=saved.order;await invoke(biller,'issue',{version:1},o.id);await invoke(cashier,'collect',{methods:[{method:'cash',amountCents:10500}]},o.id);await invoke(biller,'handover',{},o.id);
      const request=await db.transaction(c=>privacy.open(c,owner,{orderId:o.id,kind:'erasure',summary:'Synthetic erasure request'},randomUUID()));
      await db.transaction(c=>privacy.update(c,owner,request.id,{action:'verify',verificationMethod:'in-person-record-match'},randomUUID()));
      await db.transaction(c=>privacy.retention(c,owner,{recordClass:'order',minimumDays:365,purpose:'Synthetic retention review only',confirmLegalReview:true},randomUUID()));
      const body={confirmReviewed:true,reason:'Reviewed optional content only'};
      await assert.rejects(db.transaction(c=>erase(c,owner,request.id,body,randomUUID())),/not elapsed/);
      await db.pool.query("UPDATE orders SET fulfilled_at=clock_timestamp()-interval '366 days' WHERE id=$1",[o.id]);
      const hold=await db.transaction(c=>privacy.hold(c,owner,{orderId:o.id,reason:'Synthetic legal hold',expiresAt:new Date(Date.now()+86400000).toISOString()},randomUUID()));
      await assert.rejects(db.transaction(c=>erase(c,owner,request.id,body,randomUUID())),/legal hold/);
      await db.pool.query('UPDATE privacy_holds SET released_at=clock_timestamp() WHERE id=$1',[hold.id]);
      await db.transaction(c=>erase(c,owner,request.id,body,randomUUID()));
      assert.equal((await db.pool.query('SELECT customer_label FROM orders WHERE id=$1',[o.id])).rows[0].customer_label,'[erased]');
      assert.equal((await db.pool.query('SELECT sum(amount_cents) AS total FROM receipts WHERE order_id=$1',[o.id])).rows[0].total,'10500');
      assert.equal((await db.pool.query('SELECT count(*) FROM withdrawal_links WHERE order_id=$1',[o.id])).rows[0].count,'0');
      assert.ok((await db.pool.query('SELECT result FROM command_results WHERE result->>\'retired\'=\'true\'')).rowCount>0);
      // Simulate restoring an older copy, then apply the latest external suppression manifest.
      const manifest=(await db.pool.query('SELECT * FROM privacy_tombstones WHERE order_id=$1',[o.id])).rows;
      await db.pool.query("UPDATE orders SET customer_label='Restored old customer',details='{\"instructions\":\"Old private content\"}'::jsonb WHERE id=$1",[o.id]);
      await db.transaction(c=>replayTombstones(c,manifest));
      assert.equal((await db.pool.query('SELECT customer_label FROM orders WHERE id=$1',[o.id])).rows[0].customer_label,'[erased]');
    });
    await t.test('verified correction and incident evidence remain separate from Finance',async()=>{
      const saved=await quote();const request=await db.transaction(c=>privacy.open(c,owner,{orderId:saved.order.id,kind:'correction',summary:'Correct synthetic reference'},randomUUID()));
      await assert.rejects(db.transaction(c=>correct(c,owner,request.id,{customerLabel:'Corrected',reason:'Verified'},randomUUID())),/verified correction/);
      await db.transaction(c=>privacy.update(c,owner,request.id,{action:'verify',verificationMethod:'in-person-record-match'},randomUUID()));
      await db.transaction(c=>correct(c,owner,request.id,{customerLabel:'Corrected',customerPhone:'+919000000001',reason:'Verified with customer'},randomUUID()));
      assert.equal((await db.pool.query('SELECT customer_label FROM orders WHERE id=$1',[saved.order.id])).rows[0].customer_label,'Corrected');
      assert.equal((await db.pool.query('SELECT customer_phone FROM orders WHERE id=$1',[saved.order.id])).rows[0].customer_phone,'+919000000001');
      await assert.rejects(db.transaction(c=>incident(c,finance,{outletId:shop.id,detectedAt:new Date().toISOString(),summary:'Synthetic drill'},randomUUID())),/privacy/);
      const drill=await db.transaction(c=>incident(c,owner,{outletId:shop.id,detectedAt:new Date().toISOString(),summary:'Synthetic drill'},randomUUID()));
      await db.transaction(c=>incidentEvent(c,owner,drill.id,{action:'containment',evidence:'Synthetic containment evidence'},randomUUID()));
      await db.transaction(c=>incidentEvent(c,owner,drill.id,{action:'resolution',evidence:'Synthetic review completed'},randomUUID()));
      await assert.rejects(db.transaction(c=>incidentEvent(c,owner,drill.id,{action:'assessment',evidence:'Late'},randomUUID())),/already resolved/);
    });
    await t.test('expiry-aware batches and approved transit loss conserve stock',async()=>{
      const item=await invoke(owner,'product',{name:'Synthetic expiry check',unit:'each',rateCents:100,taxBps:0});
      const expired=await invoke(production,'production',{outletId:kitchen.id,productId:item.id,qtyMilli:5000,madeOn:'2020-01-01',expiresOn:'2020-01-02'});
      await assert.rejects(invoke(production,'dispatch',{outletId:kitchen.id,toOutlet:shop.id,productId:item.id,batchId:expired.id,qtyMilli:1000}),/eligible batch/);
      await invoke(production,'production',{outletId:kitchen.id,productId:item.id,qtyMilli:3000,madeOn:'2026-10-30',expiresOn:'2099-01-01'});
      await invoke(production,'production',{outletId:kitchen.id,productId:item.id,qtyMilli:2000,madeOn:'2026-10-30',expiresOn:'2099-02-01'});
      const group=await db.transaction(c=>dispatchMany(c,production,{outletId:kitchen.id,toOutlet:shop.id,items:[{productId:item.id,qtyMilli:4000}]},randomUUID(),service));
      const transfer=group.transfers[0];assert.equal((await db.pool.query('SELECT count(*) FROM transfer_lots WHERE transfer_id=$1',[transfer.id])).rows[0].count,'2');
      await invoke(supervisor,'receive',{qtyMilli:3000},transfer.id);
      await db.transaction(c=>reportDiscrepancy(c,supervisor,transfer.id,{qtyMilli:1000,reason:'Missing at physical count'},randomUUID()));
      await assert.rejects(db.transaction(c=>approveDiscrepancy(c,cashier,transfer.id,{reason:'Invalid'},randomUUID())),/finance/);
      await db.transaction(c=>approveDiscrepancy(c,finance,transfer.id,{reason:'Reviewed carrier loss'},randomUUID()));
      await assert.rejects(invoke(supervisor,'receive',{qtyMilli:1000},transfer.id),/unresolved/);
      const balance=(await db.pool.query('SELECT qty_milli FROM stock_balances WHERE outlet_id=$1 AND product_id=$2',[shop.id,item.id])).rows[0];assert.equal(Number(balance.qty_milli),3000);
      const lot=(await db.pool.query('SELECT sum(qty_milli) AS total FROM stock_lots WHERE outlet_id=$1 AND product_id=$2',[shop.id,item.id])).rows[0];assert.equal(Number(lot.total),3000);
      // The expired stock remains traceable at the kitchen, never available for sale.
      assert.equal(Number((await db.pool.query('SELECT qty_milli FROM stock_lots WHERE batch_id=$1',[expired.id])).rows[0].qty_milli),5000);
    });
    await t.test('recipe production consumes eligible ingredients atomically and records its recipe version',async()=>{
      const flour=await invoke(owner,'product',{name:'Synthetic flour',unit:'kg',rateCents:0,taxBps:0,isIngredient:true});
      const output=await invoke(owner,'product',{name:'Synthetic recipe pastry',unit:'each',rateCents:1000,taxBps:0});
      await db.transaction(c=>recipe(c,owner,{productId:output.id,components:[{productId:flour.id,qtyMilli:250}]},randomUUID()));
      await db.transaction(c=>ingredientReceipt(c,production,{outletId:kitchen.id,productId:flour.id,qtyMilli:1000,expiresOn:'2099-01-01',supplierReference:'Synthetic supplier document'},randomUUID()));
      const body={outletId:kitchen.id,productId:output.id,qtyMilli:4000,madeOn:'2026-10-30',expiresOn:'2099-01-01'},key=randomUUID();
      const batch=await invoke(production,'production',body,null,key);await invoke(production,'production',body,null,key);
      const snapshot=(await db.pool.query('SELECT recipe_snapshot FROM production_batches WHERE id=$1',[batch.id])).rows[0].recipe_snapshot;assert.equal(snapshot.version,1);assert.equal(snapshot.components[0].consumedMilli,1000);
      assert.equal(Number((await db.pool.query('SELECT qty_milli FROM stock_balances WHERE outlet_id=$1 AND product_id=$2',[kitchen.id,flour.id])).rows[0].qty_milli),0);
      await assert.rejects(invoke(production,'production',body),/Insufficient ingredient/);
      assert.equal((await db.pool.query('SELECT count(*) FROM production_batches WHERE product_id=$1',[output.id])).rows[0].count,'1');
      await assert.rejects(invoke(biller,'quote',{outletId:shop.id,kind:'sale',lines:[{productId:flour.id,qtyMilli:1000}]}),/Ingredients cannot be billed/);
    });
    await t.test('authenticator enrollment encrypts secrets, rejects replay and consumes recovery codes once',async()=>{
      const member=await staff('mfa-synthetic'),key=Buffer.alloc(32,7);
      const setup=await db.transaction(c=>manageMfa(c,member,{action:'start',currentPassword:password},randomUUID(),key));
      const pending=(await db.pool.query('SELECT totp_pending FROM staff WHERE id=$1',[member.id])).rows[0];assert.ok(!pending.totp_pending.includes(setup.secret));
      const code=totp(setup.secret,Math.floor(Date.now()/30000));
      const confirmed=await db.transaction(c=>manageMfa(c,member,{action:'confirm',currentPassword:password,code},randomUUID(),key));assert.equal(confirmed.recoveryCodes.length,10);
      const current=async()=>(await db.pool.query('SELECT * FROM staff WHERE id=$1',[member.id])).rows[0];
      assert.equal(await db.transaction(async c=>verifyMfa(c,await current(),code,key)),false);
      const recovery=confirmed.recoveryCodes[0];assert.equal(await db.transaction(async c=>verifyMfa(c,await current(),recovery,key)),true);
      assert.equal(await db.transaction(async c=>verifyMfa(c,await current(),recovery,key)),false);
      await db.transaction(c=>manageMfa(c,member,{action:'disable',currentPassword:password,code:confirmed.recoveryCodes[1]},randomUUID(),key));assert.equal((await current()).totp_secret,null);
    });
    await t.test('staff disable and password changes revoke sessions without granting operational roles',async()=>{
      const member=await staff('lifecycle-synthetic');await db.pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES('synthetic-token',$1,clock_timestamp()+interval '1 hour')",[member.id]);
      await assert.rejects(db.transaction(c=>operations.staff(c,cashier,member.id,{action:'disable',reason:'Invalid'},randomUUID())),/Admin only/);
      await db.transaction(c=>operations.staff(c,owner,member.id,{action:'disable',reason:'Shift access ended'},randomUUID()));
      assert.equal((await db.pool.query('SELECT count(*) FROM sessions WHERE user_id=$1',[member.id])).rows[0].count,'0');
      await assert.rejects(invoke(member,'quote',{outletId:shop.id,kind:'sale',lines:[{productId:product.id,qtyMilli:1000}]}),/inactive/);
      await db.transaction(c=>operations.staff(c,owner,member.id,{action:'enable',reason:'Reviewed reactivation'},randomUUID()));
      await assert.rejects(db.transaction(c=>operations.password(c,member,{currentPassword:'Wrong',newPassword:'Another-Synthetic-Password'},randomUUID())),/incorrect/);
      await db.transaction(c=>operations.password(c,member,{currentPassword:password,newPassword:'Another-Synthetic-Password'},randomUUID()));
      assert.equal((await db.pool.query('SELECT count(*) FROM role_grants WHERE user_id=$1',[member.id])).rows[0].count,'0');
    });
    await t.test('business-day submission freezes financial entries until Finance reopens; unpaid invoices persist',async()=>{
      const day=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
      const totals=await db.transaction(c=>report(c,finance,shop.id,day,day));assert.ok(Number(totals.unpaid.count)>0);
      await db.transaction(c=>operations.day(c,cashier,{outletId:shop.id,day,action:'open',openingCents:10000},randomUUID()));
      const counter=await import('../server/next/counter.js');
      await assert.rejects(db.transaction(c=>operations.day(c,cashier,{outletId:shop.id,day,action:'submit',countedCents:0,reason:'Synthetic'},randomUUID())),/stock count/);
      const sheet=await db.transaction(c=>counter.countSheet(c,supervisor,shop.id,day));
      const before=sheet.items.find(i=>i.id===product.id);assert.ok(Number(before.system_milli)-1000>=Number(before.reserved_milli));
      await assert.rejects(db.transaction(c=>counter.stockCount(c,supervisor,{outletId:shop.id,day,items:[{productId:product.id,countedMilli:0}]},randomUUID())),/every stock-tracked/);
      const items=sheet.items.map(i=>({productId:i.id,countedMilli:i.id===product.id?Number(i.system_milli)-1000:Number(i.system_milli)}));
      const counted=await db.transaction(c=>counter.stockCount(c,supervisor,{outletId:shop.id,day,items},randomUUID()));
      assert.deepEqual(counted.differences.map(d=>d.changeMilli),[-1000]);
      assert.equal(Number((await db.pool.query('SELECT qty_milli FROM stock_balances WHERE outlet_id=$1 AND product_id=$2',[shop.id,product.id])).rows[0].qty_milli),Number(before.system_milli)-1000);
      assert.equal(Number((await db.pool.query('SELECT sum(qty_milli) AS n FROM stock_lots WHERE outlet_id=$1 AND product_id=$2',[shop.id,product.id])).rows[0].n),Number(before.system_milli)-1000);
      const held=await db.transaction(c=>counter.holdBill(c,biller,{outletId:shop.id,kind:'sale',label:'Late guest',payload:{fields:{}}},randomUUID()));
      await assert.rejects(db.transaction(c=>operations.day(c,cashier,{outletId:shop.id,day,action:'submit',countedCents:0,reason:'Synthetic'},randomUUID())),/held bill/);
      await db.transaction(c=>counter.deleteHeld(c,biller,held.id,{reason:'Guest left'},randomUUID()));
      const submitted=await db.transaction(c=>operations.day(c,cashier,{outletId:shop.id,day,action:'submit',countedCents:0,reason:'Synthetic count difference'},randomUUID()));
      assert.deepEqual(submitted.snapshot.stockDifferences.map(d=>Number(d.difference_milli)),[-1000]);
      await assert.rejects(db.transaction(c=>counter.stockCount(c,supervisor,{outletId:shop.id,day,items},randomUUID())),/submitted/);
      assert.equal(submitted.state,'submitted');assert.ok(submitted.snapshot.differenceCents<0);
      const late=(await quote()).order;
      await assert.rejects(invoke(biller,'issue',{version:1},late.id),/Finance must reopen/);
      await assert.rejects(db.transaction(c=>operations.day(c,cashier,{outletId:shop.id,day,action:'approve',reason:'Self'},randomUUID())),/finance/);
      const closed=await db.transaction(c=>operations.day(c,finance,{outletId:shop.id,day,action:'approve',reason:'Reviewed synthetic discrepancy'},randomUUID()));assert.equal(closed.state,'closed');
      assert.equal((await db.transaction(c=>report(c,finance,shop.id,day,day))).unpaid.count,totals.unpaid.count);
      await db.transaction(c=>operations.day(c,finance,{outletId:shop.id,day,action:'reopen',reason:'Late payment processing'},randomUUID()));
      assert.ok((await invoke(biller,'issue',{version:1},late.id)).number);
    });
    await t.test('signed payment callbacks are deduplicated and require cashier reconciliation to collect',async()=>{
      const config={enabled:true,keyId:'rzp_test_Synthetic',keySecret:'Synthetic provider key',webhookSecrets:['Synthetic webhook secret']};
      const saved=await invoke(biller,'quote',{outletId:shop.id,kind:'sale',lines:[{productId:cake.id,qtyMilli:1000}]});await invoke(biller,'issue',{version:1},saved.order.id);
      await assert.rejects(db.transaction(c=>startIntent(c,biller,saved.order.id,{amountCents:200000},randomUUID(),config)),/cashier/);
      const intent=await db.transaction(c=>startIntent(c,cashier,saved.order.id,{amountCents:200000},randomUUID(),config));
      await assert.rejects(invoke(cashier,'collect',{providerIntentId:intent.id,methods:[{method:'cash',amountCents:200000}]},saved.order.id),/active provider attempt/);
      await assert.rejects(invoke(finance,'cancel',{reason:'Not before provider reconciliation'},saved.order.id),/active provider attempt/);
      const stub=async(url,options)=>({ok:true,json:async()=>({id:'order_Synthetic',...JSON.parse(options.body)})});
      assert.equal(await createOneProviderOrder(db,config,stub),true);
      const payload={event:'payment.captured',payload:{payment:{entity:{id:'pay_Synthetic',order_id:'order_Synthetic',amount:200000,currency:'INR',status:'captured',method:'upi',amount_refunded:0,contact:'DO-NOT-STORE',email:'DO-NOT-STORE'}}}},raw=Buffer.from(JSON.stringify(payload));
      const sign=body=>createHmac('sha256',config.webhookSecrets[0]).update(body).digest('hex');
      const checkoutSignature=createHmac('sha256',config.keySecret).update('order_Synthetic|pay_Synthetic').digest('hex');
      await assert.rejects(db.transaction(c=>verifyCheckout(c,cashier,intent.id,{paymentId:'pay_Synthetic',signature:'0'.repeat(64)},randomUUID(),config)),/signature/);
      await db.transaction(c=>verifyCheckout(c,cashier,intent.id,{paymentId:'pay_Synthetic',signature:checkoutSignature},randomUUID(),config,async()=>({ok:true,json:async()=>payload.payload.payment.entity})));
      await assert.rejects(acceptWebhook(db,raw,'evt_synthetic','0'.repeat(64),config),/signature/);
      await acceptWebhook(db,raw,'evt_synthetic',sign(raw),config);assert.equal((await acceptWebhook(db,raw,'evt_synthetic',sign(raw),config)).duplicate,true);
      const changed=Buffer.from(JSON.stringify({...payload,event:'payment.authorized'}));await assert.rejects(acceptWebhook(db,changed,'evt_synthetic',sign(changed),config),/different content/);
      await Promise.all([reconcileOne(db),reconcileOne(db)]);
      await reconcileOne(db);
      assert.equal((await db.pool.query('SELECT state FROM payment_intents WHERE id=$1',[intent.id])).rows[0].state,'captured');
      assert.equal((await db.pool.query('SELECT count(*) FROM receipts WHERE order_id=$1',[saved.order.id])).rows[0].count,'0');
      assert.ok(!JSON.stringify((await db.pool.query('SELECT * FROM provider_inbox WHERE event_id=$1',['evt_synthetic'])).rows).includes('DO-NOT-STORE'));
      await assert.rejects(db.transaction(c=>collectIntent(c,finance,intent.id,{},randomUUID(),service)),/cashier/);
      await db.transaction(c=>collectIntent(c,cashier,intent.id,{},randomUUID(),service));
      await assert.rejects(db.transaction(c=>collectIntent(c,cashier,intent.id,{},randomUUID(),service)),/verified captured/);
      assert.equal((await db.pool.query('SELECT count(*) FROM receipts WHERE order_id=$1',[saved.order.id])).rows[0].count,'1');
    });
    await t.test('ambiguous provider creation is not retried; Finance recovery verifies amount and receipt',async()=>{
      const config={enabled:true,keyId:'rzp_test_Synthetic',keySecret:'Synthetic provider key'};
      const saved=await invoke(biller,'quote',{outletId:shop.id,kind:'sale',lines:[{productId:cake.id,qtyMilli:1000}]});await invoke(biller,'issue',{version:1},saved.order.id);
      const intent=await db.transaction(c=>startIntent(c,cashier,saved.order.id,{amountCents:200000},randomUUID(),config));let attempts=0;
      await createOneProviderOrder(db,config,async()=>{attempts++;throw Error('Synthetic timeout after request');});
      assert.equal(await createOneProviderOrder(db,config,async()=>{attempts++;}),false);assert.equal(attempts,1);
      const body={providerOrderId:'order_Recovered',reason:'Verified in provider dashboard'};
      await assert.rejects(db.transaction(c=>recoverIntent(c,finance,intent.id,body,randomUUID(),config,async()=>({ok:true,json:async()=>({id:body.providerOrderId,receipt:'wrong',currency:'INR',amount:200000})}))),/does not match/);
      await db.transaction(c=>recoverIntent(c,finance,intent.id,body,randomUUID(),config,async()=>({ok:true,json:async()=>({id:body.providerOrderId,receipt:intent.id,currency:'INR',amount:200000})})));
      assert.equal((await db.pool.query('SELECT state FROM payment_intents WHERE id=$1',[intent.id])).rows[0].state,'ready');
    });
    await t.test('WhatsApp attaches the complete PDF, records acceptance separately and verifies delivery callbacks',async()=>{
      const config={enabled:true,version:'v24.0',phoneId:'12345',token:'Synthetic token',template:'synthetic_order_document',language:'en',appSecret:'Synthetic Meta app secret'};let uploads=0,sends=0;
      await dispatchOneMessage(db,config,async(url,options)=>{
        if(url.endsWith('/media')){uploads++;const file=options.body.get('file');assert.equal(Buffer.from(await file.arrayBuffer()).subarray(0,5).toString(),'%PDF-');return {ok:true,json:async()=>({id:'123456789'})};}
        sends++;const body=JSON.parse(options.body);assert.equal(body.type,'template');assert.equal(body.to,'919000000000');assert.equal(body.template.components[0].parameters[0].type,'document');return {ok:true,json:async()=>({messages:[{id:'wamid.synthetic_pdf'}]})};
      });assert.equal(uploads,1);assert.equal(sends,1);
      const accepted=(await db.pool.query("SELECT * FROM outbox WHERE provider_message_id='wamid.synthetic_pdf'")).rows[0];assert.equal(accepted.state,'provider_accepted');
      const callback=status=>Buffer.from(JSON.stringify({entry:[{changes:[{value:{statuses:[{id:'wamid.synthetic_pdf',status,timestamp:'1793376000',recipient_id:'DO-NOT-STORE'}]}}]}]}));
      const signature=raw=>'sha256='+createHmac('sha256',config.appSecret).update(raw).digest('hex');
      await assert.rejects(messageStatuses(db,callback('delivered'),'sha256='+'0'.repeat(64),config),/signature/);
      const delivered=callback('delivered');await messageStatuses(db,delivered,signature(delivered),config);await messageStatuses(db,delivered,signature(delivered),config);
      const lateFailure=callback('failed');await messageStatuses(db,lateFailure,signature(lateFailure),config);
      assert.equal((await db.pool.query('SELECT state FROM outbox WHERE id=$1',[accepted.id])).rows[0].state,'delivered');
      assert.equal((await db.pool.query("SELECT count(*) FROM message_status_events WHERE message_id='wamid.synthetic_pdf' AND status='delivered'")).rows[0].count,'1');
      await dispatchOneMessage(db,config,async()=>{throw Error('Synthetic uncertain upload outcome');});
      const unknown=(await db.pool.query("SELECT id,attempts FROM outbox WHERE state='unknown' ORDER BY created_at LIMIT 1")).rows[0];assert.ok(unknown);
      await dispatchOneMessage(db,config,async()=>{throw Error('Synthetic second uncertain outcome');});
      assert.equal((await db.pool.query('SELECT attempts FROM outbox WHERE id=$1',[unknown.id])).rows[0].attempts,unknown.attempts);
    });
    await t.test('export workers claim once and enforce current Finance permissions',async()=>{
      const day=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}),b={outletId:shop.id,from:day,to:day};
      await assert.rejects(db.transaction(c=>requestExport(c,cashier,b,randomUUID())),/finance/);
      const requested=await db.transaction(c=>requestExport(c,finance,b,randomUUID()));
      const workers=await Promise.all([buildOneExport(db),buildOneExport(db)]);assert.equal(workers.filter(Boolean).length,1);
      const result=(await db.pool.query('SELECT * FROM report_exports WHERE id=$1',[requested.id])).rows[0];assert.equal(result.state,'ready');assert.match(result.csv,/net_cents/);assert.match(result.csv,/INV\/A\//);
      assert.equal(csvCell('=HYPERLINK("bad")'),'"\'=HYPERLINK(""bad"")"');
    });
    await t.test('retention batches respect legal holds and retire responses without deleting money or deduplication keys',async()=>{
      const key=randomUUID(),rid=randomUUID();await command(db,owner,key,'synthetic-retention',{},rid,async()=>({orderId:q.id,optionalContent:'Synthetic cached response'}));
      await db.pool.query("UPDATE command_results SET created_at=clock_timestamp()-interval '366 days' WHERE command_key=$1",[key]);
      await db.transaction(c=>privacy.retention(c,owner,{recordClass:'command_cache',minimumDays:365,purpose:'Reviewed test retention',confirmLegalReview:true},randomUUID()));
      const hold=await db.transaction(c=>privacy.hold(c,owner,{orderId:q.id,expiresAt:new Date(Date.now()+86400000).toISOString(),reason:'Synthetic active hold'},randomUUID()));
      const blocked=await db.transaction(c=>retentionSweep(c,owner,{action:'preview'},randomUUID()));assert.equal(blocked.eligibleThisBatch.command_cache,0);
      await db.pool.query('UPDATE privacy_holds SET released_at=clock_timestamp() WHERE id=$1',[hold.id]);
      const result=await db.transaction(c=>retentionSweep(c,owner,{action:'execute',confirmReviewed:true},randomUUID()));assert.equal(result.eligibleThisBatch.command_cache,1);
      assert.equal((await db.pool.query('SELECT result FROM command_results WHERE command_key=$1',[key])).rows[0].result.retired,true);
      await assert.rejects(command(db,owner,key,'synthetic-retention',{},rid,async()=>{throw Error('Must not repeat command');}),/retired by retention/);
      assert.equal((await db.pool.query('SELECT count(*) FROM receipts WHERE order_id=$1',[q.id])).rows[0].count,'1');
    });
    await t.test('revoked roles cannot retrieve sensitive cached command responses',async()=>{
      const member=await staff('cached-response-synthetic');const access=await grant(member,'biller');const key=randomUUID();
      const b={outletId:shop.id,kind:'sale',customerLabel:'Sensitive synthetic reference',lines:[{productId:cake.id,qtyMilli:1000}]};
      const saved=await invoke(member,'quote',b,null,key);assert.ok(saved.order.id);
      await invoke(owner,'revoke',{reason:'End access'},access.id);
      await assert.rejects(invoke(member,'quote',b,null,key),/Access changed/);
    });
    await t.test('HTTP sessions, security headers, tile query and object access',async()=>{
      const providerConfig={enabled:true,keyId:'rzp_test_Synthetic',keySecret:'Synthetic key',webhookSecrets:['Synthetic HTTP webhook secret']};
      server=createApp(db,{payments:providerConfig,mfaKey:Buffer.alloc(32,1)}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
      const base=`http://127.0.0.1:${server.address().port}`;
      const raw=' { "event" : "provider.synthetic" } ',signature=createHmac('sha256',providerConfig.webhookSecrets[0]).update(raw).digest('hex');
      const webhook=await fetch(base+'/webhooks/razorpay',{method:'POST',headers:{'content-type':'application/json','x-razorpay-event-id':'evt_http_synthetic','x-razorpay-signature':signature},body:raw});assert.equal(webhook.status,200);
      const badWebhook=await fetch(base+'/webhooks/razorpay',{method:'POST',headers:{'content-type':'application/json','x-razorpay-event-id':'evt_http_invalid','x-razorpay-signature':'0'.repeat(64)},body:raw});assert.equal(badWebhook.status,401);
      const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({login:'cashier',password})});assert.equal(login.status,200);
      const cookie=login.headers.get('set-cookie').split(';')[0];assert.match(login.headers.get('set-cookie'),/HttpOnly/);
      const queue=await fetch(base+`/api/queue?outletId=${shop.id}`,{headers:{cookie}});assert.equal(queue.status,200);
      const tiles=await queue.json();assert.ok(!tiles.some(t=>t.order_id===q.id));assert.ok(tiles.length>0);
      const denied=await fetch(base+`/api/queue?outletId=${other.id}`,{headers:{cookie}});assert.equal(denied.status,403);
      const csrf=await fetch(base+'/api/logout',{method:'POST',headers:{cookie,origin:'https://other.example'}});assert.equal(csrf.status,403);
      assert.equal((await fetch(base+'/api/me')).status,401);
      const kitchenLogin=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({login:'icing',password})});
      const kitchenCookie=kitchenLogin.headers.get('set-cookie').split(';')[0];
      const menu=await (await fetch(base+'/api/products',{headers:{cookie:kitchenCookie}})).json();
      assert.ok(menu.every(p=>!('rate_cents' in p)&&!('tax_bps' in p)));
      assert.equal((await fetch(base+`/api/orders/${q.id}`,{headers:{cookie:kitchenCookie}})).status,403);
    });
  } finally {
    if(server) await new Promise(r=>server.close(r));
    // Only this randomly generated, strictly validated test schema is removed.
    assert.match(schema,/^test_[a-f0-9]{32}$/);
    await db.pool.query(`DROP SCHEMA ${schema} CASCADE`); await db.close();
  }
});
