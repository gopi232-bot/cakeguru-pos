// Purchase workflow on a disposable PostgreSQL schema: order → owner approval → goods receipt → return → supplier payment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDatabase } from '../server/next/database.js';
import { createService, command } from '../server/next/service.js';
import { passwordHash } from '../server/next/security.js';
import { supplier,createOrder,decideOrder,closeOrder,receiveGoods,returnGoods,paySupplier,purchasing,approvals,purchaseReport,dues } from '../server/next/purchasing.js';

test('purchase orders need owner approval; receipts, returns and payments keep stock and supplier dues exact', {timeout:60000}, async t=>{
  const schema=`purchase_${randomUUID().replaceAll('-','')}`, db=createDatabase({schema}), service=createService(db);
  await db.migrate();
  const hash=await passwordHash('Synthetic-Test-Password-Only');
  const staff=async(name,admin=false)=>(await db.pool.query('INSERT INTO staff(login,name,password_hash,is_admin) VALUES($1,$1,$2,$3) RETURNING *',[name,hash,admin])).rows[0];
  const run=(user,fn,key=randomUUID())=>command(db,user,key,'purchase-test',{key},randomUUID(),c=>fn(c,user));
  try {
    const owner=await staff('owner',true), buyer=await staff('buyer'), finance=await staff('finance'), shopFinance=await staff('shopfinance');
    const {outlets:[kitchen,shop]}=await run(owner,(c,u)=>service.setup(c,u,{name:'Synthetic HO',outlets:[{code:'PU',name:'Kitchen',kind:'kitchen'},{code:'TN',name:'Shop',kind:'shop'}]},randomUUID()));
    for(const [u,role,o] of [[buyer,'purchase_manager',kitchen],[finance,'finance',kitchen],[shopFinance,'finance',shop]])await run(owner,(c,x)=>service.grant(c,x,{userId:u.id,outletId:o.id,role,reason:'Synthetic fixture'},randomUUID()));
    const flour=await run(buyer,(c,u)=>service.product(c,u,{name:'Synthetic flour',unit:'kg',rateCents:0,taxBps:0,trackStock:true,isIngredient:true,outletId:kitchen.id},randomUUID()));
    const boxes=await run(buyer,(c,u)=>service.product(c,u,{name:'Synthetic boxes',unit:'each',rateCents:0,taxBps:0,trackStock:true,isIngredient:true,outletId:kitchen.id},randomUUID()));
    const cake=await run(owner,(c,u)=>service.product(c,u,{name:'Synthetic cake',unit:'kg',rateCents:100000,taxBps:500},randomUUID()));
    const vendor=await run(buyer,(c,u)=>supplier(c,u,{outletId:kitchen.id,name:'Synthetic Mills',gstin:'33abcde1234f1z5'},randomUUID()));
    assert.equal(vendor.gstin,'33ABCDE1234F1Z5');
    await assert.rejects(run(buyer,(c,u)=>supplier(c,u,{outletId:kitchen.id,name:'synthetic mills'},randomUUID())),/already exists/);
    await assert.rejects(run(buyer,(c,u)=>supplier(c,u,{outletId:kitchen.id,name:'Bad GST',gstin:'123'},randomUUID())),/GSTIN/);
    const stock=async p=>Number((await db.pool.query('SELECT qty_milli FROM stock_balances WHERE outlet_id=$1 AND product_id=$2',[kitchen.id,p.id])).rows[0]?.qty_milli||0);

    let po;
    await t.test('purchase manager raises, only the owner decides, and the order is replay-safe',async()=>{
      const body={outletId:kitchen.id,supplierId:vendor.id,expectedOn:'2026-11-05',lines:[{productId:flour.id,qtyMilli:50000,rateCents:4000,taxBps:500},{productId:boxes.id,qtyMilli:100000,rateCents:1250,taxBps:1800}]};
      const key=randomUUID();po=await run(buyer,(c,u)=>createOrder(c,u,body,randomUUID()),key);
      assert.deepEqual(await run(buyer,(c,u)=>createOrder(c,u,body,randomUUID()),key),po);
      assert.match(po.number,/^PO\/PU\//);assert.equal(po.state,'pending');
      // 50 kg × ₹40 = ₹2000 + 5% ; 100 × ₹12.50 = ₹1250 + 18%
      assert.equal(Number(po.net_cents),325000);assert.equal(Number(po.tax_cents),10000+22500);assert.equal(Number(po.total_cents),357500);
      assert.equal((await db.pool.query('SELECT count(*) FROM purchase_orders')).rows[0].count,'1');
      await assert.rejects(run(owner,(c,u)=>createOrder(c,u,body,randomUUID())),/Admins cannot operate/);
      await assert.rejects(run(buyer,(c,u)=>createOrder(c,u,{...body,lines:[{productId:cake.id,qtyMilli:1000,rateCents:1}]},randomUUID())),/ingredients only/);
      await assert.rejects(run(buyer,(c,u)=>createOrder(c,u,{...body,lines:[{productId:boxes.id,qtyMilli:1500,rateCents:1}]},randomUUID())),/whole pieces/);
      await assert.rejects(run(finance,(c,u)=>createOrder(c,u,body,randomUUID())),/purchase_manager access/);
      await assert.rejects(run(buyer,(c,u)=>receiveGoods(c,u,po.id,{supplierInvoice:'B-1',supplierInvoiceDate:'2026-11-01',lines:[]},randomUUID())),/not approved/);
      await assert.rejects(run(buyer,(c,u)=>decideOrder(c,u,po.id,{action:'approve'},randomUUID())),/Admin only/);
      assert.equal((await db.transaction(c=>approvals(c,owner))).length,1);
      await assert.rejects(run(owner,(c,u)=>decideOrder(c,u,po.id,{action:'reject'},randomUUID())),/Rejection reason/);
      const approved=await run(owner,(c,u)=>decideOrder(c,u,po.id,{action:'approve'},randomUUID()));
      assert.equal(approved.state,'approved');assert.equal(approved.decided_by,owner.id);
      await assert.rejects(run(owner,(c,u)=>decideOrder(c,u,po.id,{action:'reject',reason:'Late'},randomUUID())),/already approved/);
      assert.equal((await db.transaction(c=>approvals(c,owner))).length,0);
    });

    let bill,lines;
    await t.test('goods receipt adds dated stock, blocks over-receipt, higher price and duplicate bills',async()=>{
      lines=(await db.pool.query('SELECT * FROM purchase_order_lines WHERE po_id=$1',[po.id])).rows;
      const flourLine=lines.find(l=>l.product_id===flour.id),boxLine=lines.find(l=>l.product_id===boxes.id);
      const receive=(b,u=buyer)=>run(u,(c,x)=>receiveGoods(c,x,po.id,b,randomUUID()));
      await assert.rejects(receive({supplierInvoice:'B-1',supplierInvoiceDate:'2026-11-01',lines:[{poLineId:flourLine.id,qtyMilli:60000,expiresOn:'2027-01-01'}]}),/more than the approved balance/);
      await assert.rejects(receive({supplierInvoice:'B-1',supplierInvoiceDate:'2026-11-01',lines:[{poLineId:flourLine.id,qtyMilli:10000,rateCents:4100,expiresOn:'2027-01-01'}]}),/above the approved rate/);
      await assert.rejects(receive({supplierInvoice:'B-1',supplierInvoiceDate:'2026-11-01',lines:[{poLineId:flourLine.id,qtyMilli:10000,expiresOn:'2027-01-01'}]},finance),/purchase_manager access/);
      // 30 kg flour at a lower billed rate of ₹38, all 100 boxes.
      bill=await receive({supplierInvoice:'B-1',supplierInvoiceDate:'2026-11-01',lines:[{poLineId:flourLine.id,qtyMilli:30000,rateCents:3800,expiresOn:'2027-01-01'},{poLineId:boxLine.id,qtyMilli:100000,expiresOn:'2028-01-01'}]});
      assert.match(bill.number,/^GRN\/PU\//);
      assert.equal(Number(bill.net_cents),114000+125000);assert.equal(Number(bill.tax_cents),5700+22500);assert.equal(Number(bill.total_cents),267200);
      assert.equal(await stock(flour),30000);assert.equal(await stock(boxes),100000);
      assert.equal((await db.pool.query("SELECT count(*) FROM stock_lots WHERE source_key LIKE 'purchase:%'")).rows[0].count,'2');
      assert.equal((await db.pool.query('SELECT state FROM purchase_orders WHERE id=$1',[po.id])).rows[0].state,'partial');
      await assert.rejects(receive({supplierInvoice:'b-1',supplierInvoiceDate:'2026-11-02',lines:[{poLineId:flourLine.id,qtyMilli:1000,expiresOn:'2027-01-01'}]}),/already entered/);
      await assert.rejects(receive({supplierInvoice:'B-2',supplierInvoiceDate:'2026-11-02',lines:[{poLineId:boxLine.id,qtyMilli:1000,expiresOn:'2027-01-01'}]}),/more than the approved balance/);
      assert.equal(await db.transaction(c=>dues(c,kitchen.id,vendor.id)),267200);
    });

    await t.test('partial returns reduce stock and dues and add up exactly to the bill line',async()=>{
      const bl=(await db.pool.query('SELECT * FROM purchase_bill_lines WHERE bill_id=$1',[bill.id])).rows,flourLine=bl.find(l=>l.product_id===flour.id);
      const ret=q=>run(buyer,(c,u)=>returnGoods(c,u,bill.id,{reason:'Damp bags',lines:[{billLineId:flourLine.id,qtyMilli:q}]},randomUUID()));
      await assert.rejects(ret(31000),/more than the quantity still held/);
      const parts=[await ret(10000),await ret(10000),await ret(10000)];
      assert.match(parts[0].number,/^PRN\/PU\//);
      assert.equal(parts.reduce((n,r)=>n+Number(r.total_cents),0),Number(flourLine.total_cents));
      assert.equal(await stock(flour),0);
      await assert.rejects(ret(1000),/more than the quantity still held/);
      assert.equal(await db.transaction(c=>dues(c,kitchen.id,vendor.id)),267200-Number(flourLine.total_cents));
    });

    await t.test('only Finance at the outlet pays, and never more than is due, even concurrently',async()=>{
      const due=await db.transaction(c=>dues(c,kitchen.id,vendor.id));assert.equal(due,147500);
      const pay=(amountCents,u=finance,outletId=kitchen.id)=>run(u,(c,x)=>paySupplier(c,x,{outletId,supplierId:vendor.id,amountCents,method:'bank',reference:'UTR-SYNTHETIC'},randomUUID()));
      await assert.rejects(pay(1000,buyer),/finance access/);
      await assert.rejects(pay(1000,owner),/Admins cannot operate/);
      await assert.rejects(pay(1000,shopFinance,shop.id),/more than the 0.00 due/);
      await assert.rejects(pay(due+1),/more than/);
      const first=await pay(100000);assert.match(first.number,/^SPAY\/PU\//);
      const results=await Promise.allSettled([pay(40000),pay(40000)]);
      assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
      assert.equal(await db.transaction(c=>dues(c,kitchen.id,vendor.id)),7500);
    });

    await t.test('short-close, cancel, overview access and purchase register',async()=>{
      await assert.rejects(run(buyer,(c,u)=>closeOrder(c,u,po.id,{},randomUUID())),/Short-close reason/);
      assert.equal((await run(buyer,(c,u)=>closeOrder(c,u,po.id,{reason:'Supplier out of stock'},randomUUID()))).state,'closed');
      const other=await run(buyer,(c,u)=>createOrder(c,u,{outletId:kitchen.id,supplierId:vendor.id,lines:[{productId:flour.id,qtyMilli:1000,rateCents:4000}]},randomUUID()));
      assert.equal((await run(buyer,(c,u)=>closeOrder(c,u,other.id,{reason:'Raised by mistake'},randomUUID()))).state,'cancelled');
      await assert.rejects(run(owner,(c,u)=>decideOrder(c,u,other.id,{action:'approve'},randomUUID())),/already cancelled/);
      const view=await db.transaction(c=>purchasing(c,buyer,kitchen.id));
      assert.equal(view.role,'purchase_manager');assert.equal(view.orders.length,2);assert.equal(view.bills.length,1);assert.equal(view.returns.length,3);assert.equal(Number(view.suppliers[0].due_cents),7500);
      assert.equal((await db.transaction(c=>purchasing(c,finance,kitchen.id))).role,'finance');
      await assert.rejects(db.transaction(c=>purchasing(c,shopFinance,kitchen.id)),/Finance access required/);
      const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
      const r=await db.transaction(c=>purchaseReport(c,owner,kitchen.id,today,today));
      assert.equal(Number(r.bills.total_cents),267200);assert.equal(Number(r.returns.count),3);
      assert.equal(r.payments.reduce((n,p)=>n+Number(p.amount_cents),0),140000);
      assert.equal(Number(r.items.find(i=>i.name==='Synthetic flour').qty_milli),0);
      const actions=(await db.pool.query("SELECT action FROM audit_events WHERE action LIKE 'purchase.%' OR action LIKE 'supplier.%'")).rows.map(r=>r.action);
      for(const a of ['supplier.created','purchase.ordered','purchase.approved','purchase.received','purchase.returned','supplier.paid','purchase.closed','purchase.cancelled'])assert.ok(actions.includes(a),a);
    });
  } finally { await db.pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await db.close(); }
});
