// H2 import and HO/outlet menu on a synthetic original database and a disposable PostgreSQL schema.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createDatabase } from '../server/next/database.js';
import { createService, command } from '../server/next/service.js';
import { passwordHash } from '../server/next/security.js';
import { readSnapshot,dryRun,apply } from '../server/next/h2-import.js';
import { updateProduct,setOutletMenu,changeOutletCode,outletMenu } from '../server/next/catalogue.js';
import { legacyMasterWrite } from '../server/integrated/app.js';

function original(path){
  const d=new DatabaseSync(path);
  d.exec(`CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE outlets(id INTEGER PRIMARY KEY,name TEXT,code TEXT,kind TEXT,active INTEGER);
    CREATE TABLE products(id INTEGER PRIMARY KEY,code INTEGER,name TEXT,category TEXT,price REAL,gst_rate REAL,hsn TEXT,by_weight INTEGER,track_stock INTEGER,kind TEXT,active INTEGER);
    CREATE TABLE orders(id INTEGER PRIMARY KEY,outlet_id INTEGER,type TEXT,status TEXT,subtotal REAL,discount REAL,tax REAL,total REAL,paid REAL,created_at TEXT);
    CREATE TABLE payments(id INTEGER PRIMARY KEY,order_id INTEGER,amount REAL,method TEXT,created_at TEXT);
    INSERT INTO settings VALUES('tax_rate','5'),('prices_include_tax','1'),('default_hsn','1905'),('gstin','synthetic-not-copied');
    INSERT INTO outlets VALUES(1,'Main shop','GN','shop',1),(2,'Thendral Nagar',NULL,'shop',1),(3,'Production unit',NULL,'kitchen',1);
    INSERT INTO products VALUES(10,100,'Synthetic Milk Bread','Bread & Buns',50,NULL,NULL,0,0,'standard',1),
      (11,101,'Synthetic Bun 2pcs','Bread & Buns',80,NULL,NULL,0,0,'standard',1),(12,102,'Synthetic Bun (2 Pcs)','Bread & Buns',80,NULL,NULL,0,0,'standard',1),
      (13,103,'Synthetic Black Forest','Party Cakes',900,NULL,NULL,1,0,'standard',1),(14,104,'Synthetic Puff','Puffs',25,18,'190590',0,0,'standard',1),
      (15,105,'Synthetic Old Item','Puffs',20,NULL,NULL,0,0,'standard',0);
    INSERT INTO orders VALUES(1,1,'sale','fulfilled',1260,0,60,1260,1260,'2026-10-28'),(2,1,'order','fulfilled',1950,0,93,1950,1950,'2026-10-28');
    INSERT INTO payments VALUES(1,1,1260,'cash','2026-10-28'),(2,2,1000,'upi','2026-10-27'),(3,2,950,'cash','2026-10-28');`);
  d.close();
}
const config={outlets:[{legacyId:1,name:'Main shop',workflowCode:'0002',code:'GN'},{legacyId:2,name:'Thendral Nagar',workflowCode:'0001',code:'TN'},{legacyId:3,name:'Production unit',workflowCode:'0003',code:'PU'}],
  suppliedBy:{GN:'PU',TN:'PU'},nilRated:['Synthetic Milk Bread'],exclude:[{legacyId:11,name:'Synthetic Bun 2pcs'}]};

test('H2 import is reviewed, reconciled and never duplicates; outlet menu prices drive billing', {timeout:60000}, async t=>{
  const folder=mkdtempSync(join(tmpdir(),'cg-h2-')),source=join(folder,'original.sqlite');original(source);
  const schema=`h2_${randomUUID().replaceAll('-','')}`, db=createDatabase({schema}), service=createService(db);
  await db.migrate();
  const hash=await passwordHash('Synthetic-Test-Password-Only');
  const staff=async(name,admin=false)=>(await db.pool.query('INSERT INTO staff(login,name,password_hash,is_admin) VALUES($1,$1,$2,$3) RETURNING *',[name,hash,admin])).rows[0];
  const run=(user,fn)=>{const key=randomUUID();return command(db,user,key,'h2-test',{key},randomUUID(),c=>fn(c,user));};
  const count=async q=>Number((await db.pool.query(q)).rows[0].n);
  try{
    const owner=await staff('owner',true),biller=await staff('biller');
    const {outlets:[tn,gn,pu]}=await run(owner,(c,u)=>service.setup(c,u,{name:'Synthetic HO',outlets:[{code:'0001',name:'Thendral Nagar',kind:'shop'},{code:'0002',name:'Gandhi nagar',kind:'shop'},{code:'0003',name:'Production unit',kind:'kitchen'}]},randomUUID()));
    for(const o of [gn,tn])await run(owner,(c,u)=>service.grant(c,u,{userId:biller.id,outletId:o.id,role:'biller',reason:'Synthetic fixture'},randomUUID()));
    let snapshot=readSnapshot(source),result;

    await t.test('dry run writes nothing and shows the mapping',async()=>{
      const p=await dryRun(db,snapshot,config);
      assert.deepEqual(p.errors,[]);
      assert.deepEqual(p.outlets.map(o=>[o.legacyName,o.workflowName,o.fromCode,o.toCode]),[['Main shop','Gandhi nagar','0002','GN'],['Thendral Nagar','Thendral Nagar','0001','TN'],['Production unit','Production unit','0003','PU']]);
      assert.equal(p.products.create.length,4);assert.deepEqual(p.products.excluded,[11]);assert.deepEqual(p.products.nilRated,['Synthetic Milk Bread']);
      assert.equal(p.archive.orders,2);assert.equal(p.archive.orderCents,321000);assert.equal(p.archive.paymentCents,321000);
      assert.equal(await count('SELECT count(*) AS n FROM products'),0);assert.equal(await count("SELECT count(*) AS n FROM outlets WHERE code='GN'"),0);
      assert.equal(snapshot.settings.gstin,undefined);
      const bad=await dryRun(db,snapshot,{...config,outlets:[{...config.outlets[0],name:'Wrong shop'},config.outlets[1],config.outlets[2]]});assert.match(bad.errors.join(),/expected "Wrong shop"/);
    });

    await t.test('apply needs the reviewed fingerprint, then reconciles outlets, menu and archive',async()=>{
      await assert.rejects(apply(db,owner,snapshot,config,'0'.repeat(64),randomUUID()),/changed since the dry run/);
      await assert.rejects(apply(db,biller,snapshot,config,snapshot.fingerprint,randomUUID()),/Only the owner/);
      result=await apply(db,owner,snapshot,config,snapshot.fingerprint,randomUUID());
      assert.equal(result.productsCreated,4);assert.equal(result.archivedOrders,2);assert.equal(result.archivedPayments,3);
      const outlets=(await db.pool.query('SELECT code,legacy_id,supplied_by FROM outlets ORDER BY code')).rows;
      assert.deepEqual(outlets.map(o=>[o.code,Number(o.legacy_id)]),[['GN',1],['PU',3],['TN',2]]);
      assert.ok(outlets.filter(o=>o.code!=='PU').every(o=>o.supplied_by===pu.id));
      const p=Object.fromEntries((await db.pool.query('SELECT * FROM products')).rows.map(r=>[r.name,r]));
      assert.equal(p['Synthetic Milk Bread'].tax_bps,0);assert.equal(p['Synthetic Bun (2 Pcs)'].tax_bps,500);assert.equal(p['Synthetic Puff'].tax_bps,1800);
      assert.equal(p['Synthetic Black Forest'].unit,'kg');assert.equal(Number(p['Synthetic Black Forest'].rate_cents),90000);
      assert.ok(Object.values(p).every(r=>r.price_includes_tax&&!r.track_stock&&r.active));
      assert.equal(p['Synthetic Puff'].hsn,'190590');assert.equal(p['Synthetic Bun (2 Pcs)'].hsn,'1905');assert.equal(p['Synthetic Bun (2 Pcs)'].code,'102');
      assert.equal(p['Synthetic Bun 2pcs'],undefined);assert.equal(p['Synthetic Old Item'],undefined);
      assert.equal(await count("SELECT count(*) AS n FROM audit_events WHERE action='h2.imported'"),1);
    });

    await t.test('re-running, even after the original changes, never duplicates',async()=>{
      const again=await apply(db,owner,snapshot,config,snapshot.fingerprint,randomUUID());assert.equal(again.repeated,true);
      const d=new DatabaseSync(source);d.exec("INSERT INTO products VALUES(16,106,'Synthetic New Puff','Puffs',30,NULL,NULL,0,0,'standard',1)");d.close();
      snapshot=readSnapshot(source);const p=await dryRun(db,snapshot,config);
      assert.equal(p.products.create.length,1);assert.equal(p.products.already,4);assert.equal(p.archive.orders,0);assert.equal(p.outlets.every(o=>!o.link),true);
      const second=await apply(db,owner,snapshot,config,snapshot.fingerprint,randomUUID());assert.equal(second.productsCreated,1);
      assert.equal(await count('SELECT count(*) AS n FROM products'),5);assert.equal(await count('SELECT count(*) AS n FROM legacy_financial_archive'),5);
    });

    await t.test('outlet price and availability drive billing; HO changes never touch issued bills',async()=>{
      const puff=(await db.pool.query("SELECT * FROM products WHERE name='Synthetic Puff'")).rows[0],forest=(await db.pool.query("SELECT * FROM products WHERE name='Synthetic Black Forest'")).rows[0];
      await assert.rejects(run(biller,(c,u)=>setOutletMenu(c,u,{outletId:tn.id,productId:puff.id,rateCents:3000},randomUUID())),/Admin only/);
      await run(owner,(c,u)=>setOutletMenu(c,u,{outletId:tn.id,productId:puff.id,rateCents:3000},randomUUID()));
      await run(owner,(c,u)=>setOutletMenu(c,u,{outletId:gn.id,productId:forest.id,available:false},randomUUID()));
      const sale=(outlet,product)=>run(biller,(c,u)=>service.quote(c,u,{outletId:outlet.id,kind:'sale',customerLabel:'Walk-in',lines:[{productId:product.id,qtyMilli:1000}]},randomUUID()));
      const atTn=await sale(tn,puff),atGn=await sale(gn,puff);
      assert.equal(Number(atTn.order.estimated_cents),3000);assert.equal(Number(atGn.order.estimated_cents),2500);
      await assert.rejects(sale(gn,forest),/not sold at this outlet/);
      const menuGn=await db.transaction(c=>outletMenu(c,biller,gn.id));assert.ok(!menuGn.some(r=>r.id===forest.id));
      assert.ok((await db.transaction(c=>outletMenu(c,owner,gn.id))).some(r=>r.id===forest.id&&!r.available));
      await run(owner,(c,u)=>updateProduct(c,u,puff.id,{rateCents:2800},randomUUID()));
      assert.equal(Number((await sale(gn,puff)).order.estimated_cents),2800);
      assert.equal(Number((await sale(tn,puff)).order.estimated_cents),3000);
      assert.equal(Number((await db.pool.query('SELECT rate_cents FROM order_lines WHERE order_id=$1',[atGn.order.id])).rows[0].rate_cents),2500);
      await run(owner,(c,u)=>setOutletMenu(c,u,{outletId:tn.id,productId:puff.id,rateCents:null},randomUUID()));
      assert.equal(Number((await sale(tn,puff)).order.estimated_cents),2800);
      await run(owner,(c,u)=>updateProduct(c,u,puff.id,{active:false},randomUUID()));
      await assert.rejects(sale(tn,puff),/not on the menu/);
      await assert.rejects(run(owner,(c,u)=>updateProduct(c,u,forest.id,{code:'102'},randomUUID())),/already uses this code/);
      assert.ok(await count("SELECT count(*) AS n FROM audit_events WHERE action IN ('menu.outlet_updated','menu.ho_updated')")>=5);
    });

    await t.test('outlet code is fixed once the outlet numbers a document',async()=>{
      await run(owner,(c,u)=>changeOutletCode(c,u,tn.id,{code:'tnr'},randomUUID()));
      assert.equal((await db.pool.query('SELECT code FROM outlets WHERE id=$1',[tn.id])).rows[0].code,'TNR');
      const bread=(await db.pool.query("SELECT * FROM products WHERE name='Synthetic Milk Bread'")).rows[0];
      const q=await run(biller,(c,u)=>service.quote(c,u,{outletId:tn.id,kind:'sale',customerLabel:'Walk-in',lines:[{productId:bread.id,qtyMilli:1000}]},randomUUID()));
      const inv=await run(biller,(c,u)=>service.issue(c,u,q.order.id,{version:1},randomUUID()));assert.match(inv.number,/^INV\/TNR\//);assert.equal(Number(inv.tax_cents),0);
      await assert.rejects(run(owner,(c,u)=>changeOutletCode(c,u,tn.id,{code:'TN'},randomUUID())),/can no longer change/);
    });

    await t.test('after the import the integrated host treats product, outlet and staff writes as master writes',()=>{
      for(const path of ['/products','/products/5','/bundles/2','/outlets','/outlets/2/menu','/outlets/prices','/staff/3'])assert.ok(legacyMasterWrite('POST',path),path);
      assert.ok(!legacyMasterWrite('GET','/products'));assert.ok(!legacyMasterWrite('PUT','/settings'));assert.ok(!legacyMasterWrite('POST','/customers'));
    });
  }finally{await db.pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await db.close();rmSync(folder,{recursive:true,force:true});}
});
