// Integrates workflows into the original dashboard; original views remain in app.js.
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=c=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(Number(c||0)/100);
export const workflowNav=[
  {view:'workflow-office',icon:'📋',label:'Current orders',admin:true,target:'admin',section:'office'},
  {view:'workflow-today',icon:'🏠',label:'Today',roles:['biller'],target:'biller',section:'today'},
  {view:'workflow-sale',icon:'🛒',label:'New sale',roles:['biller'],target:'biller'},
  {view:'workflow-cake',icon:'🎂',label:'Cake builder',roles:['biller'],target:'biller',section:'cake'},
  {view:'workflow-cashier',icon:'💳',label:'Cashier',roles:['cashier'],target:'cashier'},
  {view:'workflow-finance',icon:'🧾',label:'Finance',roles:['finance'],target:'finance'},
  {view:'workflow-production',icon:'👩‍🍳',label:'Production',roles:['production_manager'],target:'production_manager'},
  {view:'workflow-purchasing',icon:'🧺',label:'Purchasing',roles:['purchase_manager'],target:'purchase_manager'},
  {view:'workflow-icing',icon:'🧁',label:'Cake kitchen',roles:['icing'],target:'icing'},
  {view:'workflow-receipt',icon:'🚛',label:'Outlet receipt & waste',roles:['supervisor'],target:'supervisor'},
  {view:'workflow-approvals',icon:'✅',label:'Purchase approvals',admin:true,target:'admin',section:'purchases'},
  {view:'workflow-access',icon:'🔑',label:'Roles & access',admin:true,target:'admin',section:'staff'},
  {view:'workflow-catalog',icon:'🥐',label:'HO & outlet menu',admin:true,target:'admin',section:'products'},
  {view:'workflow-locations',icon:'🏬',label:'Workflow outlets',admin:true,target:'admin',section:'outlets'},
  {view:'workflow-privacy',icon:'🛡️',label:'Privacy',admin:true,roles:['privacy'],target:'privacy'},
  {view:'workflow-security',icon:'🔐',label:'Account security',any:true,target:'security'},
].map(n=>({...n,workflow:true,app:'dash',perm:'any'}));
export function workflowAllowed(item,user){return !!user.integrated&&(item.any||item.admin&&!user.workflow_only||item.roles?.some(r=>user.workflow_roles?.includes(r)));}
async function request(path,body){const response=await fetch(path,{method:body===undefined?'GET':'POST',headers:body===undefined?{'x-cg-app':'dash'}:{'Content-Type':'application/json','x-cg-app':'dash'},body:body===undefined?undefined:JSON.stringify(body)});const data=await response.json();if(!response.ok){const error=new Error(data.error||'Sign-in failed');error.status=response.status;error.data={...data,code:response.status===401?'AUTH':data.code};throw error;}return data;}
export async function integratedAuth(path,options){
  if(path==='/auth/dash/login'){
    try{await request('/workflows/api/login',options.body);}catch(e){
      if(e.status!==401)throw e;
      // Existing email/mobile dashboard accounts keep their original sign-in; never copy their passwords.
      if(!/@|\d{10}/.test(options.body?.login||''))throw e;
      return {handled:false};
    }
    return {handled:true,value:{user:await request('/api/auth/me')}};
  }
  if(path==='/auth/dash/logout'||path==='/auth/logout')await request('/workflows/api/logout',{}).catch(()=>{});
  return {handled:false};
}
export function mountWorkflow(main,item){
  const params=new URLSearchParams({embed:'1',view:item.target,...(item.section?{section:item.section}:{})});
  main.innerHTML=`<iframe id="workflow-frame" class="workflow-frame" allow="microphone" title="${esc(item.label)}" src="/workflows/?${params}" referrerpolicy="same-origin"></iframe>`;
}
export async function addWorkflowSummary(main){
  const [summary,me]=await Promise.all([request('/workflows/api/summary'),request('/workflows/api/me')]);
  const invoices=summary.invoices.reduce((n,r)=>n+Number(r.invoiced_cents),0),payments=summary.payments.reduce((n,r)=>n+Number(r.received_cents),0),refunds=summary.refunds.reduce((n,r)=>n+Number(r.refunded_cents),0);
  main.insertAdjacentHTML('beforeend',`<div class="spacer"></div><section class="card" id="workflow-summary"><div class="toolbar"><h2>Current billing workflow</h2><span class="grow"></span><a class="btn sm" href="#/workflow-office">View current orders</a></div><p class="small muted">The dashboard above preserves your existing records. These are the separately recorded workflow totals across its history; they are not added to the older figures.</p><div class="grid g3"><div class="kpi"><div class="v">${money(invoices)}</div><div class="l">Invoiced</div></div><div class="kpi"><div class="v">${money(payments)}</div><div class="l">Received</div></div><div class="kpi"><div class="v">${money(refunds)}</div><div class="l">Finance refunds</div></div></div>${!me.organization.setup_complete?'<p><a class="btn primary" href="#/workflow-locations">Set up workflow outlets and staff</a></p>':''}</section>`);
}
export function installWorkflowMessages({onExpired}){
  window.addEventListener('message',event=>{
    const frame=document.querySelector('#workflow-frame');if(event.origin!==location.origin||event.source!==frame?.contentWindow)return;
    if(event.data?.type==='cg-workflow-size'&&Number.isFinite(event.data.height))frame.style.height=`${Math.max(500,Math.min(30000,event.data.height))}px`;
    if(event.data?.type==='cg-workflow-auth-expired')onExpired();
  });
}
