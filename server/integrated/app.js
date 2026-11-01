import express from 'express';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createApp } from '../next/app.js';
import { digest } from '../next/security.js';
import { effectiveAccess } from '../next/service.js';
import { contextMiddleware,requestContext } from '../platform/context.js';

const publicRoot=fileURLToPath(new URL('../../public/',import.meta.url));
// Original-API writes this host still accepts: configuration and master data only. Anything that takes money, moves stock,
// creates or changes a transaction, or sends to a customer/provider is not listed, so it is refused (including routes added later).
const LEGACY_WRITE_ALLOW=[
  /^\/auth\/(account\/[a-z0-9/-]+|dash\/login|dash\/logout|logout|outlet|my-pin)$/,
  /^\/backups$/,/^\/settings$/,/^\/staff(\/\d+)?$/,/^\/devices\/(code|\d+\/(outlet|revoke))$/,/^\/time-entries(\/\d+)?$/,/^\/time\/me$/,
  /^\/products(\/\d+)?$/,/^\/bundles(\/\d+)?$/,/^\/(bundle|cake)-price$/,/^\/cake-(?!orders\b|kitchen\b)[a-z-]+(\/\d+)?(\/(exclusions|reorder))?$/,
  /^\/(departments|discount-codes|dispatch-slots|kitchen-counters|seasons|closures|wholesale-menus|saved-reports)(\/\d+)?$/,/^\/saved-reports\/\d+\/run$/,
  /^\/customers(\/\d+)?$/,/^\/customers\/\d+\/(addresses|menus|portal-users)$/,/^\/addresses\/\d+$/,/^\/portal-users\/\d+$/,
  /^\/orders\/\d+\/printed$/,   // counts a reprint of an earlier bill ("Duplicate copy", reprint report); no money or stock
  /^\/wholesale\/\d+\/standing$/,/^\/standing-orders\/\d+$/,
  /^\/outlets(\/\d+)?$/,/^\/outlets\/\d+\/(copy-menu|menu)$/,/^\/outlets\/prices$/,
];
// Once the H2 import has run, the workflow menu, outlets and Roles & access are the master for these.
const LEGACY_MASTER_WRITE=/^\/(products|bundles|outlets|staff)(\/|$)/;
export const legacyMasterWrite=(method,path)=>!['GET','HEAD','OPTIONS'].includes(method)&&LEGACY_MASTER_WRITE.test(path);
export const legacyWriteAllowed=(method,path)=>['GET','HEAD','OPTIONS'].includes(method)||LEGACY_WRITE_ALLOW.some(re=>re.test(path));
const authError=(res,message='Please sign in')=>res.status(401).json({error:message,code:'AUTH'});
export function createDashboardApp({workflowDb,legacyDb,legacyApp,workflowOptions={}}){
  const app=express(),workflows=createApp(workflowDb,{...workflowOptions,restrictProduction:true});
  app.disable('x-powered-by');app.use(contextMiddleware);
  app.use((req,res,next)=>{
    if(!['GET','HEAD','OPTIONS'].includes(req.method)&&req.headers.origin&&req.headers.origin!==`${req.protocol}://${req.get('host')}`)return res.status(403).json({error:'Cross-origin command denied'});
    next();
  });
  // The legacy application is imported, not started: its scheduled mail/payment jobs do not run.
  const identityKey='dashboard_integration_identity';
  let identity=legacyDb.prepare('SELECT value FROM settings WHERE key=?').get(identityKey)?.value;
  if(!identity){identity=randomUUID();legacyDb.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(identityKey,identity);}
  app.get('/',(req,res)=>res.redirect(302,'/dashboard'));
  app.get('/dashboard',async(req,res,next)=>{try{
    const html=await readFile(new URL('../../public/dashboard.html',import.meta.url),'utf8');
    res.set({'Cache-Control':'no-store','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"});
    res.type('html').send(html.replace('data-app="dash"','data-app="dash" data-workflows="true"'));
  }catch(e){next(e);}});
  app.get(['/classic-pos','/index.html'],(req,res)=>res.redirect(302,'/dashboard'));
  app.use('/uploads',(req,res)=>res.status(403).json({error:'Legacy images are excluded from this workspace'}));
  let lockCheckedAt=0,locked=false;
  const masterLocked=async()=>{if(Date.now()-lockCheckedAt>15000){locked=!!(await workflowDb.pool.query("SELECT 1 FROM legacy_imports WHERE fingerprint LIKE 'h2:%' LIMIT 1")).rowCount;lockCheckedAt=Date.now();}return locked;};
  app.get('/integration/status',async(req,res,next)=>{try{res.json({integrated:true,defaultPage:'/dashboard',workflows:'/workflows',legacyScheduledJobs:false,historyMigrated:false,masterLocked:await masterLocked()});}catch(e){next(e);}});
  app.get(['/health/live','/health/ready'],(req,res,next)=>workflows(req,res,next));
  app.use('/workflows',workflows);
  app.use((req,res,next)=>{
    if(/^\/(privacy(?:\/|\.html)|preferences\.html|privacy-public\.js|webhooks\/)/.test(req.path))return workflows(req,res,next);
    next();
  });
  app.use(['/api','/uploads'],async(req,res,next)=>{
    try{
      const token=String(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('cg_next='))?.slice(8);
      const publicAuth=['/auth/info','/auth/dash/login','/auth/dash/logout','/auth/logout','/auth/pin','/auth/clock','/auth/enroll'].includes(req.path);
      if(!token){req.integratedWorkspace=true;return next();}
      const user=(await workflowDb.pool.query(`SELECT u.id,u.name,u.login,u.is_admin,u.active FROM sessions s JOIN staff u ON u.id=s.user_id
        WHERE s.token_hash=$1 AND u.active AND s.expires_at>clock_timestamp() AND s.last_seen>clock_timestamp()-interval '2 hours'`,[digest(token)])).rows[0];
      if(!user){if(publicAuth)return next();return authError(res,'Session expired');}
      await workflowDb.pool.query("UPDATE sessions SET last_seen=clock_timestamp() WHERE token_hash=$1 AND last_seen<clock_timestamp()-interval '1 minute'",[digest(token)]);
      const grants=await effectiveAccess(workflowDb.pool,user),profile={integrated:true,workflow_user_id:user.id,workflow_roles:grants.map(g=>g.role),workflow_grants:grants,workflow_only:!user.is_admin};
      req.integratedWorkspace=true;
      if(user.is_admin){
        // Only the authenticated bootstrap owner may link to the one existing owner. No employee is promoted.
        const admins=legacyDb.prepare('SELECT * FROM users WHERE active=1').all().filter(u=>String(u.roles).split(',').includes('admin'));
        const link=(await workflowDb.pool.query('SELECT * FROM dashboard_identity_links WHERE workflow_user_id=$1',[user.id])).rows[0];
        if(user.login!=='owner')return res.status(409).json({error:'Owner identity needs an explicit migration mapping; original accounts remain available',code:'OWNER_MAPPING'});
        // A recorded link (made automatically, or with `npm run link-owner`) wins; otherwise link only when there is exactly one admin.
        const owner=link?admins.find(a=>a.id===Number(link.legacy_user_id)):admins.length===1?admins[0]:null;
        if(!owner)return res.status(409).json({error:link?'The linked original admin is no longer an active admin; mapping review required':'Owner identity needs an explicit migration mapping (npm run link-owner); original accounts remain available',code:'OWNER_MAPPING'});
        if(link&&link.source_identity!==identity)return res.status(409).json({error:'Original dashboard identity changed; mapping review required',code:'OWNER_MAPPING'});
        if(!link)await workflowDb.transaction(async c=>{
          const inserted=await c.query('INSERT INTO dashboard_identity_links(workflow_user_id,legacy_user_id,source_identity) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING workflow_user_id',[user.id,owner.id,identity]);
          if(inserted.rowCount)await c.query("INSERT INTO audit_events(actor_id,action,object_id,data,request_id) VALUES($1,'dashboard.owner_linked',$2,$3,$4)",[user.id,String(owner.id),JSON.stringify({sourceIdentity:identity}),requestContext().requestId]);
        });
        req.integratedLegacyUser={...owner,must_change_password:0,session_outlet:owner.home_outlet||1,session_app:'dash',workflowProfile:{...profile,workflow_only:false,workflow_login:user.login,workflow_name:user.name}};
        // Ingredient/recipe data belongs exclusively to the explicitly assigned manager workspace.
        if(/^\/inv(?:\/|$)/.test(req.path))return res.status(403).json({error:'Purchase Manager or Production Manager login required. Open the restricted production workspace.',code:'MANAGER_ONLY'});
        return next();
      }
      if(req.path==='/auth/me')return res.json({id:user.id,name:user.name,login:user.login,roles:[],perms:[],rights:[],clock:{state:'out'},has_password:true,can_dashboard:true,...profile});
      if(req.path==='/settings'&&req.method==='GET')return res.json({bakery_name:legacyDb.prepare("SELECT value FROM settings WHERE key='bakery_name'").get()?.value||'Cake Guru',currency:'₹',auto_lock_minutes:'0'});
      if(req.path==='/outlets'&&req.method==='GET'){
        const ids=[...new Set(grants.map(g=>g.outlet_id))];const outlets=(await workflowDb.pool.query('SELECT id,name,kind,active,code FROM outlets WHERE id=ANY($1::uuid[]) ORDER BY code',[ids])).rows;
        return res.json({outlets,current:outlets[0]?.id||null,can_switch:false});
      }
      if(req.path==='/day'&&req.method==='GET')return res.json({mode:'start',day:null});
      if(publicAuth)return next();
      return res.status(403).json({error:'Use your assigned workflow; original dashboard management data is restricted',code:'FORBIDDEN'});
    }catch(e){next(e);}
  });
  // Same-origin authentication for the original application remains available. It does not grant workflow roles.
  app.use('/api/auth/dash/login',(req,res,next)=>{
    const json=res.json.bind(res);res.json=data=>{if(res.statusCode<400&&data?.user)res.append('Set-Cookie','cg_next=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return json(data);};next();
  });
  app.use('/api',async(req,res,next)=>{
    // Only the original dashboard talks to the original API here; the till keeps its own host. Browsers share cookies
    // across ports, so a till session from :3000 would otherwise work on this host too.
    if(req.get('x-cg-app')!=='dash')return res.status(403).json({error:'This host serves the dashboard only. Use the billing workflow or the original till.',code:'DASHBOARD_ONLY'});
    if(/^\/uploads(?:\/|$)/.test(req.path))return res.status(403).json({error:'Image uploads are excluded from this implementation'});
    if(/^\/inv(?:\/|$)/.test(req.path))return res.status(403).json({error:'The production workspace requires an explicitly assigned manager login',code:'MANAGER_ONLY'});
    if(!legacyWriteAllowed(req.method,req.path))return res.status(403).json({error:'Earlier records are read-only here. Use the billing, cashier, Finance or manager workflow for money, stock and transactions.',code:'WORKFLOW_REQUIRED'});
    try{if(legacyMasterWrite(req.method,req.path)&&await masterLocked())return res.status(403).json({error:'Products, prices, outlets and staff are now managed in the HO & outlet menu and Roles & access.',code:'MASTER_MOVED'});}catch(e){return next(e);}
    next();
  });
  // Payment-provider callbacks belong to the workflow (/webhooks); never let them write to the original database here.
  app.use('/razorpay',(req,res)=>res.status(403).json({error:'Provider callbacks are handled by the workflow',code:'WORKFLOW_REQUIRED'}));
  app.use(legacyApp);
  app.use((err,req,res,next)=>{if(res.headersSent)return next(err);console.error(JSON.stringify({event:'dashboard.failed',code:err.code||'UNEXPECTED'}));res.status(500).json({error:'Dashboard request failed'});});
  return app;
}
