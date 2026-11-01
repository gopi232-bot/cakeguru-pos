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
// Menu items sit under headings that open one at a time; open the heading before clicking the item.
const openNav=async(page,view)=>{const item=page.locator(`#nav [data-view=${view}]`);if(!await item.isVisible()){const head=page.locator('#nav .nav-group',{has:page.locator(`[data-view=${view}]`)}).locator('.nav-head');if(await head.count())await head.click();}await item.click();};
try{
  await db.migrate();const hash=await passwordHash(password);
  const staff=async(login,admin=false)=>(await db.pool.query('INSERT INTO staff(login,name,password_hash,is_admin) VALUES($1,$1,$2,$3) RETURNING *',[login,hash,admin])).rows[0];
  const owner=await staff('owner',true),biller=await staff('biller'),purchase=await staff('purchaser'),production=await staff('producer'),payer=await staff('payer');
  const setup=await db.transaction(c=>service.setup(c,owner,{name:'Synthetic HO',outlets:[{code:'S',name:'Synthetic shop',kind:'shop'},{code:'K',name:'Synthetic kitchen',kind:'kitchen'}]},randomUUID()));
  const [shop,kitchen]=setup.outlets;
  for(const [user,role,outlet] of [[biller,'biller',shop],[purchase,'purchase_manager',kitchen],[production,'production_manager',kitchen],[payer,'finance',kitchen]])await db.transaction(c=>service.grant(c,owner,{userId:user.id,role,outletId:outlet.id,reason:'Synthetic integration'},randomUUID()));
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
  await openNav(admin.page,'workflow-office');
  await admin.page.frameLocator('#workflow-frame').getByRole('heading',{name:'Current workflow orders'}).waitFor();
  record('Current orders opens within the original dashboard without another sign-in');
  await openNav(admin.page,'workflow-access');
  {// Grouped menu fits a laptop screen without scrolling; only the open heading lists its screens.
    await admin.page.setViewportSize({width:1366,height:680});
    const nav=await admin.page.locator('#nav').evaluate(n=>({fits:n.scrollHeight<=n.clientHeight+1,open:n.querySelectorAll('.nav-group.open').length,heads:n.querySelectorAll('.nav-head').length}));
    await admin.page.screenshot({path:fileURLToPath(new URL('grouped-menu.png',folder))});
    assert.ok(nav.fits,'menu taller than the screen');assert.equal(nav.open,1);assert.ok(nav.heads>=3);
    await admin.page.setViewportSize({width:1440,height:1100});record('Dashboard menu grouped under headings and fits a 680px-high screen');}
  await admin.page.frameLocator('#workflow-frame').getByRole('heading',{name:'Staff roles & access'}).waitFor();
  assert.equal(await admin.page.locator('#nav [data-view=workflow-production]').count(),0);
  record('Owner manages staff access but cannot open manager production data or record legacy payments');
  {// HO & outlet menu: owner sets a Synthetic shop price; the biller sees it and can find the item by code.
    const pastry=await db.transaction(c=>service.product(c,owner,{name:'Synthetic pastry',code:'777',category:'Pastries',rateCents:5000,taxBps:500,unit:'each',priceIncludesTax:true,trackStock:false},randomUUID()));
    await openNav(admin.page,'workflow-catalog');const mf=admin.page.frameLocator('#workflow-frame');
    await mf.getByRole('heading',{name:'HO & outlet menu'}).waitFor();await mf.locator('[name=scope]').selectOption({label:'Synthetic shop (S)'});await mf.getByText('Outlet price (blank = HO)').waitFor();
    const row=mf.locator(`tr[data-row="${pastry.id}"]`);await row.locator('[name=rate]').fill('55');await row.locator('[data-save]').click();
    await mf.locator('#message.success',{hasText:'Saved'}).waitFor();
    assert.equal(Number((await db.pool.query('SELECT rate_cents FROM outlet_menu WHERE product_id=$1',[pastry.id])).rows[0]?.rate_cents),5500);
    await admin.page.screenshot({path:fileURLToPath(new URL('menu.png',folder)),fullPage:true});
    record('Owner edits the HO & outlet menu and sets an outlet price from the dashboard');}
  const seller=await login('biller');await seller.page.frameLocator('#workflow-frame').getByRole('heading',{name:'Billing',exact:true}).waitFor();
  assert.equal((await request(seller.context,'/api/dashboard')).status,403);
  assert.equal((await request(seller.context,'/workflows/api/operations?outletId='+kitchen.id)).status,403);
  {const bf=seller.page.frameLocator('#workflow-frame');await bf.locator('#quote .menu-search').fill('777');
    assert.match(await bf.locator('#quote > label [name=productId] option:checked').textContent(),/777 · Synthetic pastry · ₹55\.00/);}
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
  {// Purchase order → owner approval → goods receipt → supplier payment, all through the screens.
    await buyer.page.reload();const bf=buyer.page.frameLocator('#workflow-frame');await bf.getByRole('heading',{name:'Purchasing',exact:true}).waitFor();
    await bf.locator('#supplier [name=name]').fill('Synthetic Mills');await bf.locator('#supplier button.primary').click();await bf.locator('#po [name=supplierId] option',{hasText:'Synthetic Mills'}).waitFor({state:'attached'});
    await bf.locator('#po [name=supplierId]').waitFor();
    await bf.locator('.po-line [name=quantity]').fill('10');await bf.locator('.po-line [name=rate]').fill('40');await bf.locator('.po-line [name=gst]').fill('5');
    await bf.locator('#po button.primary').click();await bf.getByText('Waiting for owner approval').waitFor();
    assert.equal((await request(buyer.context,'/workflows/api/purchasing/approvals')).status,403);
    await openNav(admin.page,'workflow-approvals');const af=admin.page.frameLocator('#workflow-frame');
    await af.getByRole('heading',{name:'Purchase approvals',exact:true}).waitFor();await af.getByText('₹420.00').first().waitFor();
    await admin.page.screenshot({path:fileURLToPath(new URL('purchase-approval.png',folder)),fullPage:true});
    await af.locator('[data-po-approve]').click();await af.getByText('No purchase orders are waiting.').waitFor();
    await buyer.page.reload();await bf.locator('[data-po-receive]').click();
    await bf.locator('#grn [name=supplierInvoice]').fill('SM-001');await bf.locator('.grn-line [name=expiresOn]').fill('2099-01-01');
    await bf.locator('#grn button.primary').click();await bf.getByText('Fully received').waitFor();await bf.getByText('11 kg').waitFor();
    await buyer.page.screenshot({path:fileURLToPath(new URL('purchasing.png',folder)),fullPage:true});
    const finance=await login('payer');const ff=finance.page.frameLocator('#workflow-frame');await ff.getByRole('heading',{name:'Finance exceptions'}).waitFor();
    await ff.locator('p',{hasText:'Synthetic Mills · due ₹420.00'}).waitFor();
    await ff.locator('#supplier-pay [name=amount]').fill('500');await ff.locator('#supplier-pay [name=reference]').fill('UTR-SYNTH-1');await ff.locator('#supplier-pay button.primary').click();
    await ff.getByText(/more than the 420.00 due/).waitFor();
    await ff.locator('#supplier-pay [name=amount]').fill('420');await ff.locator('#supplier-pay button.primary').click();await ff.locator('p',{hasText:/SPAY\/K\//}).waitFor();
    const left=await request(finance.context,'/workflows/api/purchasing?outletId='+kitchen.id);assert.equal(Number(left.data.suppliers[0].due_cents),0);
    record('Purchase Manager raises a PO, owner approves it, goods are received into stock, Finance pays the supplier (overpayment refused)');}
  assert.deepEqual(errors,[]);record('No browser JavaScript errors');
  await writeFile(new URL('../docs/integrated-dashboard-evidence.json',import.meta.url),JSON.stringify({at:new Date().toISOString(),scope:'Disposable synthetic databases; no customer records, real payments or messages',passed:true,checks,screenshot:fileURLToPath(new URL('original-dashboard.png',folder))},null,2)+'\n');
}finally{
  if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));legacyDb.close();
  await db.pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await db.close();
}
