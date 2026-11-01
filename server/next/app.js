import express from 'express';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { contextMiddleware, requestContext } from '../platform/context.js';
import { authorize, digest, passwordMatches, DomainError, requireValue as need, identifier as id, text } from './security.js';
import { createService, command, effectiveAccess } from './service.js';
import { createPrivacyService,privacyOfficer,withdraw,makeWithdrawalLink } from './privacy.js';
import { createOperations,report } from './operations.js';
import { erase,correct,incident,incidentEvent,retentionSweep } from './privacy-lifecycle.js';
import { dispatchMany,reportDiscrepancy,approveDiscrepancy } from './logistics.js';
import { localMfaKey,manageMfa,verifyMfa } from './mfa.js';
import { recipe,ingredientReceipt } from './manufacturing.js';
import { updateProduct,setOutletMenu,changeOutletCode,outletMenu } from './catalogue.js';
import { supplier,createOrder,decideOrder,closeOrder,receiveGoods,returnGoods,paySupplier,purchasing,approvals,purchaseReport } from './purchasing.js';
import { holdBill,heldBills,deleteHeld,findOrders,returnExcess,excessDue,countSheet,stockCount,kitchenSections,saveKitchenSection,orderKots } from './counter.js';
import { requestExport,exportAccess } from './exports.js';
import { cakeCatalogue,saveCakeItem,saveCakeDesign,saveMedia,readMedia,kitchenView,MEDIA_LIMIT } from './cakes.js';
import { paymentConfig,startIntent,acceptWebhook,collectIntent,recoverIntent,verifyCheckout } from './payments.js';
import { createMetrics } from './metrics.js';
import { orderDocument,renderOrderPdf } from './order-document.js';
import { messageConfig,messageStatuses,retryMessage } from './messaging.js';

export function createApp(db,{mfaKey=localMfaKey(),payments=paymentConfig(),messaging=messageConfig(),restrictProduction=false}={}) {
  need(!payments.enabled||process.env.NODE_ENV==='production'||payments.keyId?.startsWith('rzp_test_'),'Local development permits test payment keys only');
  const app=express(), service=createService(db), privacy=createPrivacyService(),operations=createOperations();
  const metrics=createMetrics();app.use(metrics.middleware);
  app.disable('x-powered-by');
  app.use(contextMiddleware);
  app.use((req,res,next)=>{
    res.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':req.baseUrl==='/workflows'?'SAMEORIGIN':'DENY','Referrer-Policy':'same-origin','Cache-Control':'no-store',
      'Content-Security-Policy':payments.enabled?"default-src 'self'; script-src 'self' https://checkout.razorpay.com; style-src 'self'; frame-src https://api.razorpay.com https://checkout.razorpay.com; connect-src 'self' https://api.razorpay.com https://checkout.razorpay.com; img-src 'self' data: https://checkout.razorpay.com https://cdn.razorpay.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'":"default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"});
    if(!['GET','HEAD','OPTIONS'].includes(req.method)&&req.headers.origin) {
      if(req.headers.origin!==`${req.protocol}://${req.get('host')}`) return res.status(403).json({error:'Cross-origin command denied'});
    }
    next();
  });
  app.use((req,res,next)=>{if(req.baseUrl==='/workflows')res.set('Content-Security-Policy',res.get('Content-Security-Policy').replace("frame-ancestors 'none'","frame-ancestors 'self'"));next();});
  const handle=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
  app.post('/webhooks/razorpay',express.raw({type:'application/json',limit:'256kb',inflate:false}),handle(async(req,res)=>res.json(await acceptWebhook(db,req.body,req.get('x-razorpay-event-id'),req.get('x-razorpay-signature'),payments))));
  app.get('/webhooks/whatsapp',handle(async(req,res)=>{need(messaging.verifyToken&&req.query['hub.mode']==='subscribe'&&req.query['hub.verify_token']===messaging.verifyToken,'Webhook verification denied',403);res.type('text/plain').send(text(req.query['hub.challenge'],'Challenge',256));}));
  app.post('/webhooks/whatsapp',express.raw({type:'application/json',limit:'256kb',inflate:false}),handle(async(req,res)=>res.json(await messageStatuses(db,req.body,req.get('x-hub-signature-256'),messaging))));
  app.use(express.json({limit:'256kb',inflate:false}));
  const cookie=(res,value,maxAge=43200)=>res.setHeader('Set-Cookie',`cg_next=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${process.env.NODE_ENV==='production'?'; Secure':''}`);
  app.get('/health/live',(req,res)=>res.json({ok:true}));
  app.get('/health/ready',handle(async(req,res)=>{await db.assertReady();res.json({ok:true});}));
  app.get('/privacy/notices',handle(async(req,res)=>res.json((await db.pool.query('SELECT version,language,title,body,contact,categories,purposes,published_at FROM privacy_notices ORDER BY published_at DESC LIMIT 30')).rows)));
  app.post('/privacy/withdraw',handle(async(req,res)=>{
    const key=digest(`withdraw:${req.ip}`);
    const allowed=await db.pool.query(`INSERT INTO login_attempts(key,failures,blocked_until) VALUES($1,1,clock_timestamp()+interval '1 minute')
      ON CONFLICT(key) DO UPDATE SET failures=CASE WHEN login_attempts.blocked_until<clock_timestamp() THEN 1 ELSE login_attempts.failures+1 END,
      blocked_until=CASE WHEN login_attempts.blocked_until<clock_timestamp() THEN clock_timestamp()+interval '1 minute' ELSE login_attempts.blocked_until END RETURNING failures`,[key]);
    need(allowed.rows[0].failures<=30,'Too many preference requests; try again shortly',429);
    res.json(await db.transaction(c=>withdraw(c,req.body.token,requestContext().requestId)));
  }));
  app.post('/api/login',handle(async(req,res)=>{
    const login=text(req.body.login,'Login',100).toLowerCase(), password=req.body.password;
    const key=digest(`${login}:${req.ip}`);
    await db.transaction(async c=>{
      await c.query('INSERT INTO login_attempts(key) VALUES($1) ON CONFLICT DO NOTHING',[key]);
      const state=(await c.query('SELECT * FROM login_attempts WHERE key=$1 FOR UPDATE',[key])).rows[0];
      need(!state.blocked_until||+state.blocked_until<Date.now(),'Too many attempts; try later',429);
    });
    const user=(await db.pool.query('SELECT * FROM staff WHERE login=$1 AND active',[login])).rows[0];
    const fallback='00000000000000000000000000000000:'+ '00'.repeat(64);
    const token=randomBytes(32).toString('base64url');
    let valid=await passwordMatches(password,user?.password_hash||fallback);
    if(valid&&user)valid=await db.transaction(async c=>{
      const current=(await c.query('SELECT * FROM staff WHERE id=$1 FOR UPDATE',[user.id])).rows[0];
      if(!current?.active||current.password_hash!==user.password_hash||!await verifyMfa(c,current,req.body.code,mfaKey))return false;
      await c.query('DELETE FROM login_attempts WHERE key=$1',[key]);
      await c.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,clock_timestamp()+interval '12 hours')",[digest(token),user.id]);
      return true;
    });
    if(!user||!valid) {
      await db.pool.query("UPDATE login_attempts SET failures=failures+1,blocked_until=CASE WHEN failures>=4 THEN clock_timestamp()+interval '15 minutes' ELSE blocked_until END WHERE key=$1",[key]);
      throw new DomainError(401,'Invalid sign-in');
    }
    cookie(res,token); res.json({ok:true});
  }));
  app.use('/api',handle(async(req,res,next)=>{
    const token=String(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('cg_next='))?.slice(8);
    need(token,'Please sign in',401);
    const user=(await db.pool.query(`SELECT u.id,u.name,u.login,u.is_admin,u.active,(u.totp_secret IS NOT NULL) AS mfa_enabled FROM sessions s JOIN staff u ON u.id=s.user_id
      WHERE s.token_hash=$1 AND s.expires_at>clock_timestamp() AND s.last_seen>clock_timestamp()-interval '2 hours' AND u.active`,[digest(token)])).rows[0];
    need(user,'Session expired',401); req.user=user; req.sessionHash=digest(token);
    await db.pool.query("UPDATE sessions SET last_seen=clock_timestamp() WHERE token_hash=$1 AND last_seen<clock_timestamp()-interval '1 minute'",[req.sessionHash]);
    next();
  }));

  app.post('/api/logout',handle(async(req,res)=>{await db.pool.query('DELETE FROM sessions WHERE token_hash=$1',[req.sessionHash]);cookie(res,'',0);res.json({ok:true});}));
  // Enrollment secrets and recovery codes must never enter the command-response cache.
  app.post('/api/account/mfa',handle(async(req,res)=>{
    const attempts=(await db.pool.query(`INSERT INTO login_attempts(key,failures,blocked_until) VALUES($1,1,clock_timestamp()+interval '10 minutes')
      ON CONFLICT(key) DO UPDATE SET failures=CASE WHEN login_attempts.blocked_until<clock_timestamp() THEN 1 ELSE login_attempts.failures+1 END,
      blocked_until=CASE WHEN login_attempts.blocked_until<clock_timestamp() THEN clock_timestamp()+interval '10 minutes' ELSE login_attempts.blocked_until END RETURNING failures`,[`mfa:${req.user.id}`])).rows[0];
    need(attempts.failures<=10,'Too many authenticator changes; try again later',429);
    res.json(await db.transaction(c=>manageMfa(c,req.user,req.body,requestContext().requestId,mfaKey)));
  }));
  app.get('/api/me',handle(async(req,res)=>{
    const grants=await effectiveAccess(db.pool,req.user), organization=(await db.pool.query('SELECT * FROM organization WHERE id=1')).rows[0];
    res.json({user:req.user,grants,organization,restrictProduction,integrations:{payments:payments.enabled,whatsapp:messaging.enabled}});
  }));
  const adminGet=(path,sql)=>app.get(path,handle(async(req,res)=>{
    const result=await db.transaction(async c=>{await authorize(c,req.user,null,'admin');return (await c.query(sql)).rows;});res.json(result);
  }));
  adminGet('/api/staff','SELECT id,login,name,is_admin,active FROM staff ORDER BY name');
  adminGet('/api/grants',`SELECT g.*,s.name AS staff_name,o.name AS outlet_name FROM role_grants g JOIN staff s ON s.id=g.user_id JOIN outlets o ON o.id=g.outlet_id ORDER BY g.starts_at DESC LIMIT 200`);
  adminGet('/api/notifications','SELECT id,order_id,kind,state,attempts,last_error,provider_message_id,created_at FROM outbox ORDER BY created_at DESC LIMIT 100');
  app.get('/api/outlets',handle(async(req,res)=>{
    if(req.user.is_admin) return res.json((await db.pool.query('SELECT * FROM outlets ORDER BY code')).rows);
    const access=await effectiveAccess(db.pool,req.user), ids=[...new Set(access.map(g=>g.outlet_id))];
    res.json((await db.pool.query('SELECT * FROM outlets WHERE id=ANY($1::uuid[]) ORDER BY code',[ids])).rows);
  }));
  app.get('/api/products',handle(async(req,res)=>{
    const grants=await effectiveAccess(db.pool,req.user),manager=grants.some(g=>['purchase_manager','production_manager'].includes(g.role)),financial=req.user.is_admin||manager||grants.some(g=>['biller','cashier','finance'].includes(g.role));
    res.json((await db.pool.query(`SELECT ${financial?'*':'id,name,unit,track_stock,is_ingredient'} FROM products ${restrictProduction&&!manager?'WHERE NOT is_ingredient':''} ORDER BY name LIMIT 1000`)).rows);
  }));
  app.get('/api/locations',handle(async(req,res)=>res.json((await db.pool.query('SELECT id,code,name,kind FROM outlets WHERE active ORDER BY code')).rows)));
  function mutate(path,method,fn) {
    app[method](path,handle(async(req,res)=>{
      const managerRole=!restrictProduction?null:path==='/api/ingredients/receipts'||path==='/api/products'&&req.body.isIngredient?'purchase_manager':path==='/api/recipes'||path==='/api/production'||path==='/api/transfers'||path==='/api/dispatches'?'production_manager':null;
      const result=await command(db,req.user,req.get('Idempotency-Key'),`${req.method}:${req.path}`,req.body,requestContext().requestId,
        async c=>{
          if(managerRole)await authorize(c,req.user,id(req.body.outletId),managerRole);
          if(restrictProduction&&path==='/api/wastage'){
            const raw=(await c.query('SELECT is_ingredient FROM products WHERE id=$1',[id(req.body.productId)])).rows[0]?.is_ingredient;
            if(raw)await authorize(c,req.user,id(req.body.outletId),'production_manager');
          }
          if(restrictProduction&&['/api/transfers','/api/dispatches'].includes(path)){
            const products=path==='/api/transfers'?[req.body.productId]:(req.body.items||[]).map(p=>p.productId);
            need(!(await c.query('SELECT id FROM products WHERE id=ANY($1::uuid[]) AND is_ingredient',[products])).rowCount,'Dispatch finished products only');
          }
          return fn(c,req.user,req.body,requestContext().requestId,req);
        });res.json(result);
    }));
  }
  mutate('/api/setup','post',(c,u,b,r)=>service.setup(c,u,b,r));
  mutate('/api/outlets','post',(c,u,b,r)=>service.addOutlet(c,u,b,r));
  mutate('/api/outlets/:id/supplier','post',(c,u,b,r,req)=>service.supplier(c,u,req.params.id,b,r));
  mutate('/api/staff','post',(c,u,b,r)=>service.addStaff(c,u,b,r));
  app.post('/api/account/password',handle(async(req,res)=>res.json(await db.transaction(c=>operations.password(c,req.user,req.body,requestContext().requestId)))));
  mutate('/api/staff/:id/actions','post',(c,u,b,r,req)=>operations.staff(c,u,req.params.id,b,r));
  mutate('/api/business-days','post',(c,u,b,r)=>operations.day(c,u,b,r));
  mutate('/api/exports','post',(c,u,b,r)=>requestExport(c,u,b,r));
  app.get('/api/exports',handle(async(req,res)=>res.json(await db.transaction(async c=>{
    const outlet=id(req.query.outletId);await exportAccess(c,req.user,outlet);
    return (await c.query('SELECT id,from_day,to_day,state,error,created_at FROM report_exports WHERE outlet_id=$1 ORDER BY created_at DESC LIMIT 50',[outlet])).rows;
  }))));
  app.get('/api/exports/:id/download',handle(async(req,res)=>{
    const csv=await db.transaction(async c=>{
      const row=(await c.query('SELECT * FROM report_exports WHERE id=$1',[id(req.params.id)])).rows[0];need(row,'Export not found',404);await exportAccess(c,req.user,row.outlet_id);need(row.state==='ready','Export is not ready',409);return row.csv;
    });res.setHeader('Content-Disposition','attachment; filename="invoice-export.csv"');res.type('text/csv').send(csv);
  }));
  mutate('/api/orders/:id/arrival','post',(c,u,b,r,req)=>operations.arrival(c,u,req.params.id,b,r));
  app.get('/api/reports',handle(async(req,res)=>res.json(await db.transaction(c=>report(c,req.user,id(req.query.outletId),req.query.from,req.query.to)))));
  app.get('/api/business-days',handle(async(req,res)=>{
    const outlet=id(req.query.outletId);
    await db.transaction(c=>report(c,req.user,outlet,req.query.day,req.query.day));
    res.json((await db.pool.query('SELECT * FROM business_days WHERE outlet_id=$1 ORDER BY day DESC LIMIT 60',[outlet])).rows);
  }));
  mutate('/api/grants','post',(c,u,b,r)=>service.grant(c,u,b,r));
  mutate('/api/grants/:id/revoke','post',(c,u,b,r,req)=>service.revoke(c,u,req.params.id,b,r));
  mutate('/api/products','post',(c,u,b,r)=>service.product(c,u,b,r));
  mutate('/api/products/:id','post',(c,u,b,r,req)=>updateProduct(c,u,req.params.id,b,r));
  mutate('/api/outlet-menu','post',(c,u,b,r)=>setOutletMenu(c,u,b,r));
  mutate('/api/outlets/:id/code','post',(c,u,b,r,req)=>changeOutletCode(c,u,req.params.id,b,r));
  app.get('/api/menu',handle(async(req,res)=>res.json(await db.transaction(c=>outletMenu(c,req.user,req.query.outletId)))));
  mutate('/api/recipes','post',(c,u,b,r)=>recipe(c,u,b,r));
  mutate('/api/ingredients/receipts','post',(c,u,b,r)=>ingredientReceipt(c,u,b,r));
  mutate('/api/suppliers','post',(c,u,b,r)=>supplier(c,u,b,r));
  mutate('/api/purchase-orders','post',(c,u,b,r)=>createOrder(c,u,b,r));
  mutate('/api/purchase-orders/:id/decision','post',(c,u,b,r,req)=>decideOrder(c,u,req.params.id,b,r));
  mutate('/api/purchase-orders/:id/close','post',(c,u,b,r,req)=>closeOrder(c,u,req.params.id,b,r));
  mutate('/api/purchase-orders/:id/receive','post',(c,u,b,r,req)=>receiveGoods(c,u,req.params.id,b,r));
  mutate('/api/purchase-bills/:id/return','post',(c,u,b,r,req)=>returnGoods(c,u,req.params.id,b,r));
  mutate('/api/supplier-payments','post',(c,u,b,r)=>paySupplier(c,u,b,r));
  app.get('/api/purchasing',handle(async(req,res)=>res.json(await db.transaction(c=>purchasing(c,req.user,req.query.outletId)))));
  app.get('/api/purchasing/approvals',handle(async(req,res)=>res.json(await db.transaction(c=>approvals(c,req.user)))));
  app.get('/api/purchasing/report',handle(async(req,res)=>res.json(await db.transaction(c=>purchaseReport(c,req.user,req.query.outletId,req.query.from,req.query.to)))));
  mutate('/api/privacy/notices','post',(c,u,b,r)=>privacy.publish(c,u,b,r));
  mutate('/api/privacy/requests','post',(c,u,b,r)=>privacy.open(c,u,b,r));
  mutate('/api/privacy/requests/:id/actions','post',(c,u,b,r,req)=>privacy.update(c,u,req.params.id,b,r));
  mutate('/api/privacy/retention','post',(c,u,b,r)=>privacy.retention(c,u,b,r));
  mutate('/api/privacy/holds','post',(c,u,b,r)=>privacy.hold(c,u,b,r));
  mutate('/api/privacy/retention-run','post',(c,u,b,r)=>retentionSweep(c,u,b,r));
  mutate('/api/notifications/:id/retry','post',(c,u,b,r,req)=>retryMessage(c,u,req.params.id,b,r));
  mutate('/api/privacy/requests/:id/erase','post',(c,u,b,r,req)=>erase(c,u,req.params.id,b,r));
  mutate('/api/privacy/requests/:id/correct','post',(c,u,b,r,req)=>correct(c,u,req.params.id,b,r));
  mutate('/api/privacy/incidents','post',(c,u,b,r)=>incident(c,u,b,r));
  mutate('/api/privacy/incidents/:id/events','post',(c,u,b,r,req)=>incidentEvent(c,u,req.params.id,b,r));
  app.get('/api/privacy/incidents',handle(async(req,res)=>res.json(await db.transaction(async c=>{
    const outlet=req.user.is_admin?null:id(req.query.outletId);await privacyOfficer(c,req.user,outlet);
    const rows=(await c.query(`SELECT *,detected_at+interval '72 hours' AS internal_followup_due FROM privacy_incidents ${outlet?'WHERE outlet_id=$1':''} ORDER BY detected_at DESC LIMIT 100`,outlet?[outlet]:[])).rows;
    for(const row of rows)row.events=(await c.query('SELECT action,evidence,created_at FROM privacy_incident_events WHERE incident_id=$1 ORDER BY id',[row.id])).rows;
    return rows;
  }))));
  adminGet('/api/privacy/tombstones','SELECT * FROM privacy_tombstones ORDER BY erased_at');
  app.get('/api/privacy/requests',handle(async(req,res)=>{
    const result=await db.transaction(async c=>{
      await privacyOfficer(c,req.user,req.user.is_admin?null:id(req.query.outletId));
      return (await c.query(`SELECT r.* FROM privacy_requests r LEFT JOIN orders o ON o.id=r.order_id ${req.user.is_admin?'':'WHERE o.outlet_id=$1'} ORDER BY r.created_at DESC LIMIT 200`,req.user.is_admin?[]:[req.query.outletId])).rows;
    });res.json(result);
  }));
  app.get('/api/privacy/requests/:id/preview',handle(async(req,res)=>res.json(await db.transaction(c=>privacy.access(c,req.user,req.params.id,requestContext().requestId)))));
  mutate('/api/orders','post',(c,u,b,r)=>service.quote(c,u,b,r));
  app.get('/api/orders/:id/document',handle(async(req,res)=>{
    const pdf=await db.transaction(async c=>{const d=await orderDocument(c,req.params.id),grants=await effectiveAccess(c,req.user);const access=grants.find(g=>g.outlet_id===d.order.outlet_id&&['biller','cashier','finance'].includes(g.role));need(!req.user.is_admin&&access,'Order document access denied',403);await authorize(c,req.user,d.order.outlet_id,access.role);return renderOrderPdf(d);});
    res.type('application/pdf').set('Content-Disposition','attachment; filename="order-form.pdf"').send(pdf);
  }));
  mutate('/api/orders/:id/preferences-link','post',async(c,u,b,r,req)=>{
    const order=(await c.query('SELECT id,outlet_id FROM orders WHERE id=$1',[id(req.params.id)])).rows[0];need(order,'Order not found',404);await authorize(c,u,order.outlet_id,'biller');return makeWithdrawalLink(c,order.id);
  });
  mutate('/api/orders/:id/issue','post',(c,u,b,r,req)=>service.issue(c,u,req.params.id,b,r));
  mutate('/api/orders/:id/collect','post',(c,u,b,r,req)=>service.collect(c,u,req.params.id,b,r));
  mutate('/api/orders/:id/payment-intents','post',(c,u,b,r,req)=>startIntent(c,u,req.params.id,b,r,payments));
  mutate('/api/payment-intents/:id/collect','post',(c,u,b,r,req)=>collectIntent(c,u,req.params.id,b,r,service));
  mutate('/api/payment-intents/:id/recover','post',(c,u,b,r,req)=>recoverIntent(c,u,req.params.id,b,r,payments));
  mutate('/api/payment-intents/:id/verify','post',(c,u,b,r,req)=>verifyCheckout(c,u,req.params.id,b,r,payments));
  app.get('/api/payment-provider',handle(async(req,res)=>{
    await authorize(db.pool,req.user,id(req.query.outletId),req.query.role==='finance'?'finance':'cashier');res.json({enabled:payments.enabled&&!!payments.keyId&&!!payments.keySecret,keyId:payments.enabled?payments.keyId:null});
  }));
  app.get('/api/payment-intents',handle(async(req,res)=>res.json(await db.transaction(async c=>{
    const outlet=id(req.query.outletId),role=req.query.role==='finance'?'finance':'cashier';await authorize(c,req.user,outlet,role);
    return (await c.query('SELECT p.*,COALESCE(i.number,a.number) AS document_number FROM payment_intents p JOIN orders o ON o.id=p.order_id LEFT JOIN invoices i ON i.order_id=o.id LEFT JOIN advance_documents a ON a.order_id=o.id WHERE o.outlet_id=$1 ORDER BY p.created_at DESC LIMIT 100',[outlet])).rows;
  }))));
  mutate('/api/orders/:id/cancel','post',(c,u,b,r,req)=>service.cancel(c,u,req.params.id,b,r));
  mutate('/api/orders/:id/refund','post',(c,u,b,r,req)=>service.refund(c,u,req.params.id,b,r));
  mutate('/api/held-bills','post',(c,u,b,r)=>holdBill(c,u,b,r));
  mutate('/api/held-bills/:id/delete','post',(c,u,b,r,req)=>deleteHeld(c,u,req.params.id,b,r));
  app.get('/api/kitchen-sections',handle(async(req,res)=>res.json(await kitchenSections(db.pool))));
  mutate('/api/kitchen-sections','post',(c,u,b,r)=>saveKitchenSection(c,u,b,r));
  // Cake price list, design album, and the customer's photos and voice notes (R17).
  app.get('/api/cake-catalogue',handle(async(req,res)=>res.json(await cakeCatalogue(db.pool,req.query.all==='1'&&req.user.is_admin))));
  mutate('/api/cake-items','post',(c,u,b,r)=>saveCakeItem(c,u,b,r));
  mutate('/api/cake-designs','post',(c,u,b,r)=>saveCakeDesign(c,u,b,r));
  app.post('/api/cake-media',express.raw({type:['image/*','audio/*','application/octet-stream'],limit:MEDIA_LIMIT}),handle(async(req,res)=>res.json(await db.transaction(c=>saveMedia(c,req.user,req.query.kind,req.query.outletId,req.body)))));
  app.get('/api/cake-media/:id',handle(async(req,res)=>{const m=await readMedia(db.pool,req.params.id);need(m,'Not found',404);res.set({'Content-Type':m.mime,'Cache-Control':'private, max-age=86400','X-Content-Type-Options':'nosniff'}).send(m.bytes);}));
  app.get('/api/held-bills',handle(async(req,res)=>res.json(await db.transaction(c=>heldBills(c,req.user,req.query.outletId)))));
  app.get('/api/order-search',handle(async(req,res)=>res.json(await db.transaction(c=>findOrders(c,req.user,req.query.outletId,req.query.q)))));
  mutate('/api/orders/:id/return-excess','post',(c,u,b,r,req)=>returnExcess(c,u,req.params.id,b,r));
  app.get('/api/excess-advances',handle(async(req,res)=>res.json(await db.transaction(c=>excessDue(c,req.user,req.query.outletId)))));
  app.get('/api/stock-count',handle(async(req,res)=>res.json(await db.transaction(c=>countSheet(c,req.user,req.query.outletId,req.query.day)))));
  mutate('/api/stock-count','post',(c,u,b,r)=>stockCount(c,u,b,r));
  mutate('/api/orders/:id/handover','post',(c,u,b,r,req)=>service.handover(c,u,req.params.id,b,r));
  mutate('/api/production','post',(c,u,b,r)=>service.production(c,u,b,r));
  mutate('/api/transfers','post',(c,u,b,r)=>service.dispatch(c,u,b,r));
  mutate('/api/dispatches','post',(c,u,b,r)=>dispatchMany(c,u,b,r,service));
  mutate('/api/transfers/:id/discrepancy','post',(c,u,b,r,req)=>reportDiscrepancy(c,u,req.params.id,b,r));
  mutate('/api/transfers/:id/approve-loss','post',(c,u,b,r,req)=>approveDiscrepancy(c,u,req.params.id,b,r));
  app.get('/api/discrepancies',handle(async(req,res)=>res.json(await db.transaction(async c=>{
    const outlet=id(req.query.outletId);await authorize(c,req.user,outlet,'finance');
    return (await c.query('SELECT d.*,t.to_outlet,t.product_id FROM transfer_discrepancies d JOIN transfers t ON t.id=d.transfer_id WHERE t.to_outlet=$1 ORDER BY d.created_at DESC LIMIT 200',[outlet])).rows;
  }))));
  mutate('/api/transfers/:id/receive','post',(c,u,b,r,req)=>service.receive(c,u,req.params.id,b,r));
  mutate('/api/wastage','post',(c,u,b,r)=>service.waste(c,u,b,r));
  mutate('/api/wastage/:id/acknowledge','post',(c,u,b,r,req)=>service.acknowledge(c,u,req.params.id,b,r));
  mutate('/api/icing/:id/state','post',(c,u,b,r,req)=>service.prepare(c,u,req.params.id,b,r));
  app.get('/api/orders/:id',handle(async(req,res)=>{
    const o=(await db.pool.query('SELECT * FROM orders WHERE id=$1',[id(req.params.id)])).rows[0];need(o,'Order not found',404);
    const grants=await effectiveAccess(db.pool,req.user);
    need(!req.user.is_admin&&grants.some(g=>g.outlet_id===o.outlet_id&&['biller','cashier','finance'].includes(g.role)),'Order access denied',403);
    const lines=(await db.pool.query('SELECT * FROM order_lines WHERE order_id=$1 ORDER BY id',[o.id])).rows;
    const invoice=(await db.pool.query('SELECT * FROM invoices WHERE order_id=$1',[o.id])).rows[0];
    const advance=(await db.pool.query('SELECT * FROM advance_documents WHERE order_id=$1',[o.id])).rows[0];
    const receipts=(await db.pool.query('SELECT id,amount_cents,methods,created_at FROM receipts WHERE order_id=$1 ORDER BY created_at',[o.id])).rows;
    const refunds=(await db.pool.query('SELECT amount_cents,created_at FROM refunds WHERE order_id=$1',[o.id])).rows;
    const paidCents=receipts.reduce((n,r)=>n+Number(r.amount_cents),0)-refunds.reduce((n,r)=>n+Number(r.amount_cents),0);
    const kots=invoice?await orderKots(db.pool,o.id):[];
    res.json({order:o,lines,invoice,advanceDocument:advance,receipts,paidCents,kots,outstandingCents:invoice?Number(invoice.total_cents)-Number(invoice.credit_cents)-paidCents:null});
  }));
  app.get('/api/summary',handle(async(req,res)=>{
    await authorize(db.pool,req.user,null,'admin');
    const invoices=(await db.pool.query(`SELECT o.outlet_id,COUNT(*) AS invoices,COALESCE(SUM(i.total_cents-i.credit_cents),0) AS invoiced_cents FROM invoices i JOIN orders o ON o.id=i.order_id WHERE i.cancelled_at IS NULL GROUP BY o.outlet_id`)).rows;
    const payments=(await db.pool.query(`SELECT o.outlet_id,SUM(r.amount_cents) AS received_cents FROM receipts r JOIN orders o ON o.id=r.order_id GROUP BY o.outlet_id`)).rows;
    const refunds=(await db.pool.query(`SELECT o.outlet_id,SUM(r.amount_cents) AS refunded_cents FROM refunds r JOIN orders o ON o.id=r.order_id GROUP BY o.outlet_id`)).rows;
    res.json({invoices,payments,refunds,scope:'All local workflow history; invoice amounts and receipts use different accounting events'});
  }));
  app.get('/api/office/orders',handle(async(req,res)=>{
    await authorize(db.pool,req.user,null,'admin');
    res.json((await db.pool.query(`SELECT o.id,o.kind,o.state,o.customer_label,o.created_at,o.delivery_date,o.fulfilled_at,l.name AS outlet_name,
      COALESCE(i.number,a.number) AS number,COALESCE(i.total_cents,o.estimated_cents) AS total_cents,i.credit_cents,
      COALESCE((SELECT sum(amount_cents) FROM receipts r WHERE r.order_id=o.id),0)-COALESCE((SELECT sum(amount_cents) FROM refunds f WHERE f.order_id=o.id),0) AS paid_cents
      FROM orders o JOIN outlets l ON l.id=o.outlet_id LEFT JOIN invoices i ON i.order_id=o.id LEFT JOIN advance_documents a ON a.order_id=o.id ORDER BY o.created_at DESC LIMIT 250`)).rows);
  }));
  app.get('/api/queue',handle(async(req,res)=>{
    const outlet=id(req.query.outletId);
    const result=await db.transaction(async c=>{
      const role=req.query.role==='finance'?'finance':'cashier'; await authorize(c,req.user,outlet,role);
      return (await c.query(`WITH paid AS (SELECT order_id,SUM(amount_cents) AS amount FROM receipts GROUP BY order_id), returned AS (SELECT order_id,SUM(amount_cents) AS amount FROM refunds GROUP BY order_id)
        SELECT o.id AS order_id,o.customer_label,o.customer_mobile,o.kind,s.name AS biller,COALESCE(i.number,a.number) AS number,CASE WHEN i.id IS NULL THEN 'advance' ELSE 'invoice' END AS document_type,
        COALESCE(i.total_cents-i.credit_cents,a.amount_cents)-COALESCE(p.amount,0)+COALESCE(r.amount,0) AS outstanding_cents,o.created_at
        FROM orders o JOIN staff s ON s.id=o.created_by LEFT JOIN invoices i ON i.order_id=o.id LEFT JOIN advance_documents a ON a.order_id=o.id
        LEFT JOIN paid p ON p.order_id=o.id LEFT JOIN returned r ON r.order_id=o.id
        WHERE o.outlet_id=$1 AND o.state<>'cancelled' AND (i.id IS NOT NULL OR a.id IS NOT NULL) AND i.cancelled_at IS NULL
        AND COALESCE(i.total_cents-i.credit_cents,a.amount_cents)-COALESCE(p.amount,0)+COALESCE(r.amount,0)>0 ORDER BY o.created_at LIMIT 200`,[outlet])).rows;
    });res.json(result);
  }));
  app.get('/api/stock',handle(async(req,res)=>{
    const outlet=id(req.query.outletId), grants=await effectiveAccess(db.pool,req.user);
    const manager=grants.some(g=>g.outlet_id===outlet&&['purchase_manager','production_manager'].includes(g.role));
    need(req.user.is_admin||grants.some(g=>g.outlet_id===outlet),'Outlet access denied',403);
    res.json((await db.pool.query(`SELECT p.id,p.name,p.unit,p.track_stock,p.is_ingredient,COALESCE(s.qty_milli,0) AS qty_milli,COALESCE(s.reserved_milli,0) AS reserved_milli,
      COALESCE((SELECT sum(l.qty_milli-l.reserved_milli) FROM stock_lots l WHERE l.outlet_id=$1 AND l.product_id=p.id AND (l.expires_on IS NULL OR l.expires_on>=(clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date)),0) AS eligible_available_milli
      FROM products p LEFT JOIN stock_balances s ON s.product_id=p.id AND s.outlet_id=$1 ${restrictProduction&&!manager?'WHERE NOT p.is_ingredient':''} ORDER BY p.name LIMIT 1000`,[outlet])).rows);
  }));
  app.get('/api/today',handle(async(req,res)=>{
    const outlet=id(req.query.outletId);
    const rows=await db.transaction(async c=>{
      await authorize(c,req.user,outlet,'biller');
      return (await c.query(`SELECT o.id,o.customer_label,o.kind,o.state,o.preparation_state,o.fulfilled_at,i.number AS invoice_number,a.number AS advance_number
        FROM orders o LEFT JOIN invoices i ON i.order_id=o.id LEFT JOIN advance_documents a ON a.order_id=o.id WHERE o.outlet_id=$1
        AND (o.delivery_date=(clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date OR (o.created_at AT TIME ZONE 'Asia/Kolkata')::date=(clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date)
        ORDER BY o.created_at DESC LIMIT 200`,[outlet])).rows;
    });res.json(rows);
  }));
  app.get('/api/icing',handle(async(req,res)=>{
    const result=await db.transaction(async c=>{
      await authorize(c,req.user,id(req.query.outletId),'icing');
      return (await c.query(`SELECT o.id,o.preparation_state,o.preparation_date,o.delivery_date,o.details,a.number,s.name shop,
        COALESCE((SELECT json_agg(json_build_object('name',l.name,'unit',l.unit,'qtyMilli',l.qty_milli) ORDER BY l.name) FROM order_lines l WHERE l.order_id=o.id),'[]') lines
        FROM orders o JOIN outlets s ON s.id=o.outlet_id LEFT JOIN advance_documents a ON a.order_id=o.id WHERE o.kitchen_id=$1 AND o.kind='cake'
        AND o.state IN ('confirmed','issued') AND ($2::date IS NULL OR o.preparation_date=$2::date) AND ($3::date IS NULL OR o.delivery_date=$3::date)
        ORDER BY o.delivery_date,o.details->>'deliveryTime',o.id LIMIT 200`,[req.query.outletId,req.query.preparationDate||null,req.query.deliveryDate||null])).rows;
    });res.json(result.map(t=>({...t,details:kitchenView(t.details)})));
  }));
  app.get('/api/operations',handle(async(req,res)=>{
    const outlet=id(req.query.outletId), grants=await effectiveAccess(db.pool,req.user);
    const kind=(await db.pool.query('SELECT kind FROM outlets WHERE id=$1',[outlet])).rows[0]?.kind;
    need(grants.some(g=>g.outlet_id===outlet&&(restrictProduction?['production_manager','purchase_manager'].includes(g.role)||g.role==='supervisor'&&kind==='shop':['supervisor','production','production_manager','purchase_manager'].includes(g.role))),'Purchase Manager or Production Manager access required for the kitchen',403);
    const transfers=(await db.pool.query('SELECT * FROM transfers WHERE from_outlet=$1 OR to_outlet=$1 ORDER BY created_at DESC LIMIT 200',[outlet])).rows;
    const production=grants.some(g=>g.outlet_id===outlet&&['production','production_manager'].includes(g.role));
    const waste=(await db.pool.query(`SELECT w.* FROM wastage w JOIN outlets o ON o.id=w.outlet_id WHERE ${production?'o.supplied_by=$1':'w.outlet_id=$1'} ORDER BY w.created_at DESC LIMIT 200`,[outlet])).rows;
    const batches=(await db.pool.query('SELECT * FROM production_batches WHERE outlet_id=$1 ORDER BY created_at DESC LIMIT 200',[outlet])).rows;
    const cakes=(await db.pool.query("SELECT id,preparation_state,delivery_date,arrived_at FROM orders WHERE outlet_id=$1 AND kind='cake' AND state IN ('confirmed','issued') AND fulfilled_at IS NULL ORDER BY delivery_date LIMIT 200",[outlet])).rows;
    res.json({transfers,waste,batches,cakes});
  }));
  app.get('/api/audit',handle(async(req,res)=>{
    await authorize(db.pool,req.user,null,'admin');const rows=(await db.pool.query('SELECT * FROM audit_events ORDER BY id DESC LIMIT 200')).rows;res.json(restrictProduction?rows.map(e=>/^(recipe|ingredient|production)\./.test(e.action)?{...e,data:{restricted:true}}:e):rows);
  }));
  app.get('/api/metrics',handle(async(req,res)=>{await authorize(db.pool,req.user,null,'admin');res.json(await metrics.snapshot(db));}));
  app.use('/api',(req,res)=>res.status(404).json({error:'Not found'}));
  app.get('/',handle(async(req,res,next)=>{
    if(req.query.embed!=='1'||req.baseUrl!=='/workflows')return next();
    const html=await readFile(new URL('../../public/next/index.html',import.meta.url),'utf8');
    res.type('html').send(html.replace('</head>','<link rel="stylesheet" href="../app.css"><link rel="stylesheet" href="./embed.css"></head>').replace('<body>','<body data-embedded="true">'));
  }));
  app.use(express.static(fileURLToPath(new URL('../../public/next',import.meta.url))));
  app.use((err,req,res,next)=>{
    if(res.headersSent) return next(err);
    const status=err.status||(['23505','23503','23514','22P02','22007','22008'].includes(err.code)?422:500);
    if(status>=500) console.error(JSON.stringify({event:'request.failed',requestId:requestContext().requestId,code:err.code||'UNEXPECTED'}));
    res.status(status).json({error:err.status?err.message:status===422?'Invalid or conflicting data':'Request failed',requestId:requestContext().requestId});
  });
  return app;
}
