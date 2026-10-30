// Synthetic original SQLite database + disposable PostgreSQL schema; never opens shop data.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createDatabase} from '../server/next/database.js';
import {createService} from '../server/next/service.js';
import {passwordHash} from '../server/next/security.js';
import {createDashboardApp} from '../server/integrated/app.js';
const runId=randomUUID().replaceAll('-',''),schema='integrated_'+runId;
const folder=new URL('../test-results/integrated/'+runId+'/',import.meta.url);
await mkdir(folder,{recursive:true});
process.env.DB_PATH=fileURLToPath(new URL('original.sqlite',folder));
const {app:legacyApp}=await import('../server/index.js');
const {db:legacyDb}=await import('../server/db.js');
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/Admin/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs').href);
const db=createDatabase({schema}),service=createService(db),password='Synthetic-Integration-Only-2026';
const checks=[],errors=[];let browser,server;
const record=text=>{checks.push(text);console.log('PASS: '+text);};
try{
  await db.migrate();const hash=await passwordHash(password);
  const staff=async(login,admin=false)=>(await db.pool.query('INSERT INTO staff(login,name,password_hash,is_admin) VALUES($1,$1,$2,$3) RETURNING *',[login,hash,admin])).rows[0];
  const owner=await staff('owner',true),biller=await staff('biller'),purchase=await staff('purchaser'),production=await staff('producer');
  const setup=await db.transaction(c=>service.setup(c,owner,{name:'Synthetic HO',outlets:[{code:'S',name:'Synthetic shop',kind:'shop'},{code:'K',name:'Synthetic kitchen',kind:'kitchen'}]},randomUUID()));
  const [shop,kitchen]=setup.outlets;
  for(const [user,role,outlet] of [[biller,'biller',shop],[purchase,'purchase_manager',kitchen],[production,'production_manager',kitchen]])await db.transaction(c=>service.grant(c,owner,{userId:user.id,role,outletId:outlet.id,reason:'Synthetic integration'},randomUUID()));
  const finished=await db.transaction(c=>service.product(c,owner,{name:'Synthetic cake',rateCents:10000,taxBps:0,unit:'kg',trackStock:false},randomUUID()));
  // One synthetic earlier open order with a balance (normally offers payment, cancel and hand-over), so the read-only order dialog is exercised.
  {const oid=Number(legacyDb.prepare("INSERT INTO orders(type,status,subtotal,total,paid,pickup_date) VALUES('order','open',100,100,50,date('now','localtime'))").run().lastInsertRowid);
   legacyDb.prepare("INSERT INTO order_items(order_id,name,qty,unit_price,line_total) VALUES(?,'Synthetic bun',1,100,100)").run(oid);
   legacyDb.prepare("INSERT INTO payments(order_id,amount,method) VALUES(?,50,'cash')").run(oid);}
  const before=legacyDb.prepare('SELECT count(*) n FROM products').get().n;
  server=createDashboardApp({workflowDb:db,legacyDb,legacyApp,workflowOptions:{mfaKey:Buffer.alloc(32,1),payments:{enabled:false},messaging:{enabled:false}}}).listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}`;
  browser=await chromium.launch({headless:true,channel:process.env.BROWSER_CHANNEL||'msedge'});
  async function login(name){const context=await browser.newContext({viewport:{width:1440,height:1100}});const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(base);await page.locator('#dl-login').fill(name);await page.locator('#dl-pass').fill(password);await page.locator('#dl-form button[type=submit]').click();await page.locator('#lock').waitFor({state:'hidden'});return {context,page};}
  async function request(context,path,body){const response=await context.request.fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'x-cg-app':'dash',...(body===undefined?{}:{'Idempotency-Key':randomUUID()})},...(body===undefined?{}:{data:body})});return {status:response.status(),data:await response.json()};}
  const admin=await login('owner');await admin.page.locator('#hm-refresh').waitFor();await admin.page.locator('#workflow-summary').waitFor();
  assert.equal(await admin.page.locator('.grid.g4 .card.kpi').count(),4);assert.ok(await admin.page.getByText('Last 7 days',{exact:true}).count());
  assert.equal((await request(admin.context,'/api/dashboard')).status,200);
  assert.equal((await request(admin.context,'/api/inv/stock')).status,403);
  assert.equal((await request(admin.context,'/api/orders',{})).status,403);
  assert.equal(legacyDb.prepare('SELECT count(*) n FROM products').get().n,before);
  record('Original dashboard, four KPI cards, seven-day graph and existing products preserved');
  await admin.page.screenshot({path:fileURLToPath(new URL('original-dashboard.png',folder)),fullPage:true});
  for(const view of ['giftcards','expenses','eod','inventory'])assert.equal(await admin.page.locator(`#nav [data-view=${view}]`).count(),0,view);
  await admin.page.evaluate(()=>{location.hash='#/products';});await admin.page.locator('main table tbody tr').first().waitFor();
  assert.ok(legacyDb.prepare('SELECT count(*) n FROM products WHERE track_stock=1 AND active=1').get().n>0);
  assert.equal(await admin.page.locator('main [data-stock]').count(),0);
  const legacyOrder=legacyDb.prepare('SELECT id FROM orders ORDER BY id LIMIT 1').get();
  if(legacyOrder){await admin.page.evaluate(()=>{location.hash='#/orders';});await admin.page.locator('main table tbody tr').first().click();
    await admin.page.getByText('Earlier record, read-only here.').waitFor();
    assert.equal(await admin.page.locator('#od-pay,#od-cancel,#od-fulfil,#od-return,#od-waive,[data-paymod]').count(),0);
    assert.ok(await admin.page.locator('.modal [data-print=receipt]').count());await admin.page.keyboard.press('Escape');}
  record(`Money, stock and day screens hidden; products have no stock buttons${legacyOrder?'; earlier orders open read-only with printing kept':''}`);
  await admin.page.locator('#nav [data-view=workflow-office]').click();
  await admin.page.frameLocator('#workflow-frame').getByRole('heading',{name:'Current workflow orders'}).waitFor();
  record('Current orders opens within the original dashboard without another sign-in');
  await admin.page.locator('#nav [data-view=workflow-access]').click();
  await admin.page.frameLocator('#workflow-frame').getByRole('heading',{name:'Staff roles & access'}).waitFor();
  assert.equal(await admin.page.locator('#nav [data-view=workflow-production]').count(),0);
  record('Owner manages staff access but cannot open manager production data or record legacy payments');
  const seller=await login('biller');await seller.page.frameLocator('#workflow-frame').getByRole('heading',{name:'Billing',exact:true}).waitFor();
  assert.equal((await request(seller.context,'/api/dashboard')).status,403);
  assert.equal((await request(seller.context,'/workflows/api/operations?outletId='+kitchen.id)).status,403);
  record('Biller receives workflow navigation and cannot read original office or kitchen data');
  const buyer=await login('purchaser');await buyer.page.frameLocator('#workflow-frame').getByRole('heading',{name:'Purchasing',exact:true}).waitFor();
  const ingredient=await request(buyer.context,'/workflows/api/products',{name:'Synthetic flour',unit:'kg',rateCents:0,taxBps:0,trackStock:true,isIngredient:true,outletId:kitchen.id});assert.equal(ingredient.status,200);
  assert.equal((await request(buyer.context,'/workflows/api/ingredients/receipts',{outletId:kitchen.id,productId:ingredient.data.id,qtyMilli:1000,expiresOn:'2099-01-01',supplierReference:'Synthetic receipt'})).status,200);
  const recipe={productId:finished.id,outletId:kitchen.id,components:[{productId:ingredient.data.id,qtyMilli:250}]};
  assert.equal((await request(buyer.context,'/workflows/api/recipes',recipe)).status,403);
  assert.equal((await request(admin.context,'/workflows/api/recipes',recipe)).status,403);
  const maker=await login('producer');await maker.page.frameLocator('#workflow-frame').getByRole('heading',{name:'Production and dispatch',exact:true}).waitFor();
  assert.equal((await request(maker.context,'/workflows/api/recipes',recipe)).status,200);
  assert.equal((await request(maker.context,'/workflows/api/ingredients/receipts',{outletId:kitchen.id,productId:ingredient.data.id})).status,403);
  assert.equal(await maker.page.frameLocator('#workflow-frame').locator('#ingredient-receipt').count(),0);
  assert.equal(await maker.page.frameLocator('#workflow-frame').locator('#recipe').count(),1);
  const sellerProducts=await request(seller.context,'/workflows/api/products');assert.ok(!sellerProducts.data.some(p=>p.is_ingredient));
  record('Purchase Manager receives ingredients; Production Manager edits recipes; other staff and Admin are denied');
  assert.deepEqual(errors,[]);record('No browser JavaScript errors');
  await writeFile(new URL('../docs/integrated-dashboard-evidence.json',import.meta.url),JSON.stringify({at:new Date().toISOString(),scope:'Disposable synthetic databases; no customer records, real payments or messages',passed:true,checks,screenshot:fileURLToPath(new URL('original-dashboard.png',folder))},null,2)+'\n');
}finally{
  if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));legacyDb.close();
  await db.pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await db.close();
}
