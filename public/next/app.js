const $=s=>document.querySelector(s), esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const money=c=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(Number(c||0)/100);

let state={me:null,outlets:[],products:[],view:'',outlet:''}, refresh;

const roles=['biller','cashier','supervisor','production','icing','finance','privacy','purchase_manager','production_manager'];
const WORKFLOW_ROOT=location.pathname.startsWith('/workflows/')?'/workflows':'';
const embed=document.body.dataset.embedded==='true',requested=new URLSearchParams(location.search);
if(embed)new ResizeObserver(()=>parent.postMessage({type:'cg-workflow-size',height:document.documentElement.scrollHeight},location.origin)).observe(document.body);

const cents=value=>{const n=Math.round(Number(value)*100);if(!Number.isSafeInteger(n)||n<0)throw Error('Enter a valid money amount');return n;};

const milli=value=>{const n=Math.round(Number(value)*1000);if(!Number.isSafeInteger(n)||n<=0)throw Error('Enter positive quantity / kg');return n;};

function message(value,error=false){$('#message').className=error?'error':'success';$('#message').textContent=value;}

async function api(path,body,key){const res=await fetch(WORKFLOW_ROOT+'/api'+path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json','Idempotency-Key':key||crypto.randomUUID()},body:body===undefined?undefined:JSON.stringify(body)});const out=await res.json();if(!res.ok){const error=Error(out.error);error.status=res.status;throw error;}return out;}

function field(name,label,type='text',value='',extra=''){return `<label>${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;}

function select(name,label,options){return `<label>${esc(label)}<select name="${name}">${options.map(([v,l])=>`<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select></label>`;}

// Billing uses the outlet's menu (outlet price, items switched off there left out); other screens use the full product list.
const menuItems=()=>state.menu||state.products.filter(p=>!p.is_ingredient);
const productSelect=()=>{const groups={};for(const p of menuItems())(groups[p.category||'Other']||=[]).push(p);
  return `<label>Product<select name="productId">${Object.entries(groups).map(([g,items])=>`<optgroup label="${esc(g)}">${items.map(p=>`<option value="${esc(p.id)}">${esc((p.code?p.code+' · ':'')+p.name)}${p.rate_cents!==undefined?` · ${money(p.rate_cents)}/${esc(p.unit)}`:` · ${esc(p.unit)}`}</option>`).join('')}</optgroup>`).join('')}</select></label>`;};
// Typing a code or part of a name narrows every product list in the form; an exact code match is selected.
function menuSearch(container){
  container.insertAdjacentHTML('afterbegin','<label>Find item<input class="menu-search" type="search" placeholder="Code or name" autocomplete="off"></label>');
  const box=container.querySelector('.menu-search');
  box.oninput=()=>{const t=box.value.trim().toLowerCase(),exact=menuItems().find(p=>String(p.code||'').toLowerCase()===t);
    container.querySelectorAll('select[name=productId]').forEach(sel=>{let first=null;for(const o of sel.options){const show=!t||o.textContent.toLowerCase().includes(t);o.hidden=!show;if(show&&!first)first=o;}
      for(const g of sel.querySelectorAll('optgroup'))g.hidden=![...g.children].some(o=>!o.hidden);
      if(exact&&[...sel.options].some(o=>o.value===exact.id))sel.value=exact.id;else if(first&&sel.selectedOptions[0]?.hidden)sel.value=first.value;});};
}

const localDate=()=>new Date().toLocaleDateString('en-CA');

function form(id,content,label='Save'){return `<form id="${id}">${content}<button class="primary">${label}</button></form>`;}

function bind(id,action){const el=$('#'+id);if(!el)return;el.addEventListener('input',()=>{delete el.dataset.commandKey;});el.addEventListener('submit',async event=>{event.preventDefault();const button=el.querySelector('button[type=submit],button:not([type])');button.disabled=true;message('Saving...');el.dataset.commandKey ||= crypto.randomUUID();try{await action(Object.fromEntries(new FormData(el)),el.dataset.commandKey);message('Saved');if(el.id!=='quote')delete el.dataset.commandKey;}catch(e){message(e.message,true);}finally{button.disabled=false;}});}

function print(html){$('#print-document').innerHTML=html;window.print();}

async function boot(){try{state.me=await api('/me');$('#environment-notice').textContent='Local development workspace | '+(state.me.integrations?.whatsapp?'WhatsApp delivery enabled for opted-in orders':'Notifications are simulated')+(state.me.integrations?.payments?' | Online payments enabled':'')+' | Existing POS data is separate';state.outlets=await api('/locations');state.products=await api('/products');state.notices=await (await fetch(WORKFLOW_ROOT+'/privacy/notices')).json();$('#identity').textContent=state.me.user.name;$('#logout').hidden=false;await navigate(roles.includes(requested.get('view'))?requested.get('view'):undefined);}catch(e){if(e.status===401)login();else message(e.message,true);}}

function accountSettings(){

  clearTimeout(refresh);$('#workspace').innerHTML=`<h1>Change password</h1><p>Changing your password signs out every session for this account.</p>${form('password-change',field('currentPassword','Current password','password','','required autocomplete="current-password"')+field('newPassword','New password','password','','required minlength="12" maxlength="128" autocomplete="new-password"'),'Change and sign out')}`;

  bind('password-change',async(b,k)=>{await api('/account/password',b,k);login();});

  $('#workspace').insertAdjacentHTML('beforeend',`<section class=card><h2>Authenticator protection · ${state.me.user.mfa_enabled?'Enabled':'Not enabled'}</h2><p>Use a standard authenticator app. Keep recovery codes securely; each works once.</p>${form('mfa',field('currentPassword','Current password','password','','required autocomplete="current-password"')+select('action','Action',state.me.user.mfa_enabled?[['disable','Disable with authenticator/recovery code']]:[['start','Start setup'],['confirm','Confirm setup']])+field('code','Authenticator / recovery code','text','','autocomplete="one-time-code"'),'Continue')}<section id=mfa-result></section></section>`);

  bind('mfa',async b=>{const result=await api('/account/mfa',b);if(result.secret)$('#mfa-result').innerHTML=`<p>Enter this setup key in your authenticator, then choose Confirm setup and enter its six-digit code.</p><pre>${esc(result.secret)}</pre>`;else if(result.recoveryCodes){$('#workspace').innerHTML=`<h1>Authenticator enabled</h1><p>Save these recovery codes securely. They are displayed once. All sessions have been signed out. Wait for the next authenticator code before signing in.</p><pre>${esc(result.recoveryCodes.join('\n'))}</pre><button id=mfa-done>Return to sign in</button>`;$('#mfa-done').onclick=login;}else login();});

}

function login(){if(embed)parent.postMessage({type:'cg-workflow-auth-expired'},location.origin);clearTimeout(refresh);$('#navigation').innerHTML='';$('#identity').textContent='';$('#logout').hidden=true;$('#workspace').innerHTML=`<div class="card login"><img class="login-logo" src="./bakewise-mark.svg" alt="BakeWise POS" width="120" height="120"><h1>Sign in</h1>${form('login',field('login','Staff login','text','','required autocomplete="username"')+field('password','Password','password','','required autocomplete="current-password"')+field('code','Authenticator / recovery code (if enabled)','text','','autocomplete="one-time-code"'),'Sign in')}</div>`;bind('login',async b=>{await api('/login',b);await boot();});}

$('#logout').onclick=async()=>{try{await api('/logout',{});login();}catch(e){message(e.message,true);}};

async function navigate(view){

  clearTimeout(refresh);

  if(!state.me.organization.setup_complete&&state.me.user.is_admin)return setup();

  const grants=state.me.grants;

  const available=state.me.user.is_admin?['admin']:roles.filter(r=>(!state.me.restrictProduction||r!=='production')&&grants.some(g=>g.role===r));

  state.view=available.includes(view)?view:available.includes(state.view)?state.view:available[0];

  const locations=state.me.user.is_admin?state.outlets:state.outlets.filter(o=>grants.some(g=>g.outlet_id===o.id&&g.role===state.view));

  if(!locations.some(o=>o.id===state.outlet))state.outlet=locations[0]?.id||'';

  $('#navigation').innerHTML=available.map(r=>`<button data-view="${r}" class="${state.view===r?'active':''}">${esc(r[0].toUpperCase()+r.slice(1))}</button>`).join('')+select('outlet','Outlet',locations.map(o=>[o.id,o.name]));

  $('#navigation select').value=state.outlet;

  $('#navigation select').onchange=async e=>{state.outlet=e.target.value;await render();};

  $('#navigation').querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>navigate(b.dataset.view));

  $('#navigation').insertAdjacentHTML('beforeend','<button id="account-settings">My password</button>');$('#account-settings').onclick=accountSettings;

  const expiry=grants.filter(g=>g.role===state.view&&g.outlet_id===state.outlet&&g.ends_at).sort((a,b)=>+new Date(b.ends_at)-+new Date(a.ends_at))[0];

  if(expiry)$('#navigation').insertAdjacentHTML('beforeend',`<small>Temporary access until ${esc(new Date(expiry.ends_at).toLocaleString())}</small>`);

  if(!state.view){$('#workspace').innerHTML='<h1>No active role assignments</h1><p>Ask your administrator for outlet access.</p>';return;}

  await render();

}

async function setup(){

  $('#navigation').innerHTML='';$('#workspace').innerHTML=`<h1>Set up your head office</h1><p>Create the outlets, then add staff and role assignments. You can add more outlets later.</p>${form('setup',field('name','Head office name','text','Cake Guru HO','required')+field('count','Number of outlets','number',1,'min="1" max="100" required')+'<div id="outlet-fields"></div>','Create outlets')}`;

  let renderedCount=0;
  function rows(){const count=$('#setup [name=count]'),n=Math.max(1,Math.min(100,Math.floor(Number(count.value)||1)));count.value=String(n);if(n===renderedCount)return;
    const saved=Object.fromEntries(Array.from($('#outlet-fields').querySelectorAll('input,select'),el=>[el.name,el.value]));
    $('#outlet-fields').innerHTML=Array.from({length:n},(_,i)=>`<fieldset><legend>Outlet ${i+1}</legend>${field(`name${i}`,'Name','text',saved[`name${i}`]||'','required')}${field(`code${i}`,'Unique code','text',saved[`code${i}`]||'','required maxlength="12"')}${select(`kind${i}`,'Type',[['shop','Shop'],['kitchen','Central kitchen']])}</fieldset>`).join('');
    $('#outlet-fields').querySelectorAll('select').forEach(el=>{if(saved[el.name])el.value=saved[el.name];});renderedCount=n;
  }rows();$('#setup [name=count]').onchange=rows;

  bind('setup',async(b,key)=>{await api('/setup',{name:b.name,outlets:Array.from({length:Number(b.count)},(_,i)=>({name:b[`name${i}`],code:b[`code${i}`],kind:b[`kind${i}`]}))},key);await boot();});

}

async function render(){

  const main=$('#workspace');main.innerHTML='<p>Loading workspace…</p>';state.menu=null;

  try{if(state.view==='admin')await admin();else if(state.view==='biller')await biller();else if(['cashier','finance'].includes(state.view))await queue();else if(state.view==='icing')await icing();else if(state.view==='privacy')await privacyDesk();else if(state.view==='purchase_manager')await purchasing();else await operations();if(embed)await embeddedSection();}

  catch(e){message(e.message,true);main.innerHTML='<p>Workspace could not load. Refresh to retry.</p>';}

}

async function embeddedSection(){
  if(requested.get('view')==='security'){await accountSettings();return;}
  if(requested.get('view')==='privacy'&&state.me.user.is_admin){await privacyDesk();return;}
  const section=requested.get('section');
  if(state.view==='biller'&&section==='cake')$('#new-cake')?.click();
  if(state.view==='biller'&&section==='today')$('#today')?.click();
  if(state.view!=='admin')return;
  if(section==='office'){await officeOrders();return;}
  if(section==='products'){await menuScreen();return;}
  if(section==='purchases'){$('#workspace').innerHTML='<h1>Purchase approvals</h1><p class="muted">Purchase Managers raise orders; nothing can be received until you approve it.</p><div id="approvals-host"></div>';await purchaseApprovals();return;}
  const ids=section==='staff'?['staff','grant','staff-action']:section==='products'?['product']:section==='outlets'?['outlet','supplier','outlet-code']:null;
  if(!ids)return;
  const nodes=ids.map(id=>document.getElementById(id)?.closest('.card')).filter(Boolean);
  if(section==='staff'){const table=$('#workspace table');if(table)nodes.push(table);}
  const main=$('#workspace'),title=document.createElement('h1');title.textContent=section==='staff'?'Staff roles & access':section==='products'?'Workflow product catalogue':'Workflow outlets';main.replaceChildren(title,...nodes);
}
async function menuScreen(){
  clearTimeout(refresh);
  const outlets=state.outlets;if(!outlets.length){$('#workspace').innerHTML='<p>Create an outlet first.</p>';return;}
  let scope=menuScreen.scope||'',category='',term='';
  $('#workspace').innerHTML=`<h1>HO &amp; outlet menu</h1><p class="muted">HO prices apply at every outlet unless that outlet has its own price. Switch an item off to stop selling it at one outlet. Bills already issued keep the price they were billed at.</p>
    <div class="row">${select('scope','Menu for',[['','HO menu (all outlets)'],...outlets.filter(o=>o.kind==='shop').map(o=>[o.id,`${o.name} (${o.code})`])])}<label>Category<select name="category"></select></label><label>Find<input name="find" type="search" placeholder="Code or name"></label></div>
    <div id="menu-table"></div><section class="card" id="kitchen-sections" style="margin-top:22px"></section>
    <section class="card"><h2>Add menu item</h2>${form('menu-add',field('name','Product name','text','','required')+field('code','Code (optional, unique)','text','','maxlength="20"')+field('category','Category')+field('rate','HO price INR','number','','required min="0" step="0.01"')+select('unit','Sold by',[['each','Piece'],['kg','Kilogram']])+field('tax','GST %','number','5','min="0" max="100" step="0.01"')+select('priceIncludesTax','Price',[['yes','GST included in price'],['no','GST added to price']])+field('hsn','HSN (optional)','text','','maxlength="8"')+select('trackStock','Stock',[['no','Not stock-tracked'],['yes','Track stock']]),'Add to HO menu')}</section>`;
  $('#workspace [name=scope]').value=scope;
  bind('menu-add',async(b,k)=>{await api('/products',{name:b.name,code:b.code||undefined,category:b.category||undefined,hsn:b.hsn||undefined,rateCents:cents(b.rate),unit:b.unit,taxBps:Math.round(Number(b.tax||0)*100),priceIncludesTax:b.priceIncludesTax==='yes',trackStock:b.trackStock==='yes'},k);state.products=await api('/products');await load();});
  let rows=[];
  async function load(){rows=await api(`/menu?outletId=${scope||outlets[0].id}`);const cats=[...new Set(rows.map(r=>r.category||'Other'))].sort();
    $('#workspace [name=category]').innerHTML=['<option value="">All</option>',...cats.map(c=>`<option>${esc(c)}</option>`)].join('');$('#workspace [name=category]').value=cats.includes(category)?category:'';draw();}
  function draw(){
    const t=term.toLowerCase(),list=rows.filter(r=>(!category||(r.category||'Other')===category)&&(!t||String(r.code||'').toLowerCase()===t||r.name.toLowerCase().includes(t))),shown=list.slice(0,300);
    $('#menu-table').innerHTML=`<p class="muted">${list.length} items${list.length>300?' · showing 300, narrow with category or search':''}</p><table><thead><tr><th>Code</th><th>Item</th>${scope?'<th>HO price</th><th>Outlet price (blank = HO)</th><th>Sold here</th>':'<th>Price</th><th>GST %</th><th>HSN</th><th>On menu</th>'}<th></th></tr></thead><tbody>${shown.map(r=>`<tr data-row="${r.id}"><td>${esc(r.code||'')}</td><td>${esc(r.name)}<br><small>${esc(r.category||'Other')} · per ${r.unit==='kg'?'kg':'piece'}${r.price_includes_tax?' · GST incl.':''}</small></td>${scope
      ?`<td>${money(r.ho_rate_cents)}</td><td><input name="rate" type="number" min="0" step="0.01" value="${r.outlet_rate_cents===null?'':Number(r.outlet_rate_cents)/100}" placeholder="${Number(r.ho_rate_cents)/100}"></td><td><input name="available" type="checkbox" ${r.available?'checked':''}></td>`
      :`<td><input name="rate" type="number" min="0" step="0.01" value="${Number(r.ho_rate_cents)/100}" required></td><td><input name="tax" type="number" min="0" max="100" step="0.01" value="${Number(r.tax_bps)/100}"></td><td><input name="hsn" maxlength="8" value="${esc(r.hsn||'')}"></td><td><input name="active" type="checkbox" ${r.active?'checked':''}></td>`}<td><button data-save="${r.id}">Save</button></td></tr>`).join('')}</tbody></table>`;
    document.querySelectorAll('[data-save]').forEach(btn=>btn.onclick=async()=>{const tr=btn.closest('tr'),v=n=>tr.querySelector(`[name=${n}]`);btn.disabled=true;try{
      if(scope){const rate=v('rate').value.trim();await api('/outlet-menu',{outletId:scope,productId:btn.dataset.save,available:v('available').checked,rateCents:rate===''?null:cents(rate)});}
      else await api(`/products/${btn.dataset.save}`,{rateCents:cents(v('rate').value),taxBps:Math.round(Number(v('tax').value||0)*100),hsn:v('hsn').value.trim(),active:v('active').checked});
      message('Saved');await load();}catch(e){message(e.message,true);btn.disabled=false;}});
  }
  await kitchenSectionsCard();
  $('#workspace [name=scope]').onchange=async e=>{scope=menuScreen.scope=e.target.value;await load();};$('#workspace [name=category]').onchange=e=>{category=e.target.value;draw();};$('#workspace [name=find]').oninput=e=>{term=e.target.value.trim();draw();};
  await load();
}
// Live kitchen: each section gets its own KOT, with the items from its menu categories, when a bill is issued.
async function kitchenSectionsCard(){
  const sections=await api('/kitchen-sections');
  $('#kitchen-sections').innerHTML=`<h2>Live kitchen sections (KOTs)</h2><p class="muted">When a bill has items from these menu categories, a separate KOT prints for each section along with the bill. Separate categories with commas.</p>
    ${sections.length?`<table><thead><tr><th>Section</th><th>Menu categories</th><th>Prints KOTs</th><th></th></tr></thead><tbody>${sections.map(x=>`<tr data-section="${x.id}"><td><input name="name" value="${esc(x.name)}" maxlength="60"></td><td><input name="categories" value="${esc(x.categories.join(', '))}"></td><td><input type="checkbox" name="active" ${x.active?'checked':''}></td><td><button data-save-section="${x.id}">Save</button></td></tr>`).join('')}</tbody></table>`:'<p>No sections yet. Bills print without KOTs.</p>'}
    ${form('section-add',field('name','Section name','text','','required maxlength="60" placeholder="Pizza oven"')+field('categories','Menu categories','text','','required placeholder="Pizza"'),'Add section')}`;
  bind('section-add',async(b,k)=>{await api('/kitchen-sections',{name:b.name,categories:b.categories},k);await kitchenSectionsCard();});
  $('#kitchen-sections').querySelectorAll('[data-save-section]').forEach(btn=>btn.onclick=async()=>{const row=btn.closest('tr'),v=n=>row.querySelector(`[name=${n}]`);btn.disabled=true;
    try{await api('/kitchen-sections',{id:btn.dataset.saveSection,name:v('name').value,categories:v('categories').value,active:v('active').checked});message('Saved');await kitchenSectionsCard();}catch(e){message(e.message,true);btn.disabled=false;}});
}
async function officeOrders(){
  const rows=await api('/office/orders');$('#workspace').innerHTML=`<h1>Current workflow orders</h1><p class="muted">Read-only office overview. Earlier orders remain in the original Orders screen.</p><table><thead><tr><th>Document / outlet</th><th>Customer</th><th>State</th><th>Total</th><th>Net paid</th></tr></thead><tbody>${rows.map(o=>`<tr><td>${esc(o.number||o.id)}<br><small>${esc(o.outlet_name)}</small></td><td>${esc(o.customer_label)}</td><td>${esc(o.fulfilled_at?'Handed over':o.state)}</td><td>${money(o.total_cents)}</td><td>${money(o.paid_cents)}</td></tr>`).join('')||'<tr><td colspan="5">No current workflow orders.</td></tr>'}</tbody></table>`;
}
const qty=(m,unit)=>`${Number(m)/1000} ${esc(unit)}`;
const poStates={pending:'Waiting for owner approval',approved:'Approved · ready to receive',partial:'Partly received',received:'Fully received',closed:'Short-closed',rejected:'Rejected',cancelled:'Cancelled'};
async function purchasing(){
  const [stock,data]=await Promise.all([api(`/stock?outletId=${state.outlet}`),api(`/purchasing?outletId=${state.outlet}`)]);
  const ingredients=state.products.filter(p=>p.is_ingredient),active=data.suppliers.filter(s=>s.active),due=data.suppliers.reduce((n,s)=>n+Number(s.due_cents),0);
  $('#workspace').innerHTML=`<h1>Purchasing</h1><p class="muted">Raise a purchase order → the owner approves it → receive the goods against the supplier's bill → Finance pays the supplier. Returns reduce the amount due.</p>
    <section class="card"><h2>Supplier dues at this outlet · ${money(due)}</h2>${data.suppliers.filter(s=>Number(s.due_cents)).map(s=>`<p>${esc(s.name)}: ${money(s.due_cents)}</p>`).join('')||'<p>Nothing due.</p>'}</section>
    <div class="grid">
    <section class="card"><h2>New purchase order</h2>${active.length&&ingredients.length?form('po',select('supplierId','Supplier',active.map(s=>[s.id,s.name]))+'<div id="po-lines"></div><button type="button" id="po-add">Add item</button>'+field('expectedOn','Expected delivery','date')+field('note','Note for the owner'),'Send for approval'):'<p>Add a supplier and at least one ingredient first.</p>'}</section>
    <section class="card"><h2>Add supplier</h2>${form('supplier',field('name','Supplier name','text','','required maxlength="120"')+field('gstin','GSTIN (optional)','text','','maxlength="15"')+field('phone','Phone (optional)','tel'),'Add supplier')}</section>
    <section class="card"><h2>Add ingredient</h2>${form('ingredient-master',field('name','Ingredient name','text','','required')+select('unit','Base unit',[['kg','Kilogram'],['each','Piece']]),'Create ingredient')}</section></div>
    <section id="po-detail"></section>
    <h2>Purchase orders</h2><table><thead><tr><th>PO / supplier</th><th>Items</th><th>Value</th><th>Status</th><th></th></tr></thead><tbody>${data.orders.map(o=>`<tr><td>${esc(o.number)}<br><small>${esc(o.supplier_name)} · ${esc(new Date(o.created_at).toLocaleDateString())}</small></td><td>${(o.lines||[]).map(l=>`${esc(l.name)}: ${qty(l.receivedMilli,l.unit)} of ${qty(l.qtyMilli,l.unit)} @ ${money(l.rateCents)}`).join('<br>')}</td><td>${money(o.total_cents)}</td><td>${esc(poStates[o.state])}${o.decision_reason?`<br><small>${esc(o.decision_reason)}</small>`:''}${o.close_reason?`<br><small>${esc(o.close_reason)}</small>`:''}</td><td>${['approved','partial'].includes(o.state)?`<button data-po-receive="${o.id}">Receive goods</button>`:''}${['pending','approved','partial'].includes(o.state)?`<button data-po-close="${o.id}">${o.state==='partial'?'Short-close':'Cancel'}</button>`:''}<button data-po-print="${o.id}">Print</button></td></tr>`).join('')||'<tr><td colspan="5">No purchase orders yet.</td></tr>'}</tbody></table>
    <h2>Goods receipts (supplier bills)</h2><table><thead><tr><th>Receipt / bill</th><th>Items</th><th>Value</th><th></th></tr></thead><tbody>${data.bills.map(b=>`<tr><td>${esc(b.number)}<br><small>${esc(b.supplier_name)} bill ${esc(b.supplier_invoice)} · ${esc(b.supplier_invoice_date)} · ${esc(b.po_number)}</small></td><td>${(b.lines||[]).map(l=>`${esc(l.name)}: ${qty(l.qtyMilli,l.unit)}${Number(l.returnedMilli)?` (returned ${qty(l.returnedMilli,l.unit)})`:''} · exp ${esc(l.expiresOn)}`).join('<br>')}</td><td>${money(b.total_cents)}<br><small>GST ${money(b.tax_cents)}</small></td><td>${(b.lines||[]).some(l=>Number(l.returnedMilli)<Number(l.qtyMilli))?`<button data-bill-return="${b.id}">Return to supplier</button>`:''}</td></tr>`).join('')||'<tr><td colspan="4">No goods received yet.</td></tr>'}</tbody></table>
    ${data.returns.length?`<h2>Purchase returns</h2><table><thead><tr><th>Return</th><th>Reason</th><th>Value</th></tr></thead><tbody>${data.returns.map(r=>`<tr><td>${esc(r.number)}<br><small>${esc(r.supplier_name)} · ${esc(r.bill_number)}</small></td><td>${esc(r.reason)}</td><td>${money(r.total_cents)}</td></tr>`).join('')}</tbody></table>`:''}
    <h2>Ingredient stock</h2><table><thead><tr><th>Ingredient</th><th>Available</th></tr></thead><tbody>${stock.filter(p=>p.is_ingredient).map(p=>`<tr><td>${esc(p.name)}</td><td>${qty(p.eligible_available_milli,p.unit)}</td></tr>`).join('')||'<tr><td colspan="2">No ingredient stock.</td></tr>'}</tbody></table>
    <button id="purchase-report">Purchase register</button>`;
  function poLine(){const div=document.createElement('fieldset');div.className='po-line';div.innerHTML=select('productId','Ingredient',ingredients.map(p=>[p.id,`${p.name} (${p.unit})`]))+field('quantity','Quantity (kg or pieces)','number','','min="0.001" step="0.001" required')+field('rate','Rate per kg/piece before GST (INR)','number','','min="0" step="0.01" required')+field('gst','GST %','number','0','min="0" max="100" step="0.01"')+'<button type="button">Remove</button>';div.querySelector('button').onclick=()=>div.remove();$('#po-lines').append(div);}
  if($('#po-add')){$('#po-add').onclick=poLine;poLine();}
  bind('po',async(b,k)=>{const lines=Array.from(document.querySelectorAll('.po-line'),r=>({productId:r.querySelector('[name=productId]').value,qtyMilli:milli(r.querySelector('[name=quantity]').value),rateCents:cents(r.querySelector('[name=rate]').value),taxBps:Math.round(Number(r.querySelector('[name=gst]').value||0)*100)}));await api('/purchase-orders',{outletId:state.outlet,supplierId:b.supplierId,expectedOn:b.expectedOn||undefined,note:b.note||undefined,lines},k);await render();message('Purchase order sent to the owner for approval');});
  bind('supplier',async(b,k)=>{await api('/suppliers',{...b,outletId:state.outlet},k);await render();});
  bind('ingredient-master',async(b,k)=>{await api('/products',{name:b.name,unit:b.unit,isIngredient:true,rateCents:0,taxBps:0,trackStock:true,outletId:state.outlet},k);await boot();});
  document.querySelectorAll('[data-po-receive]').forEach(btn=>btn.onclick=()=>{const o=data.orders.find(o=>o.id===btn.dataset.poReceive),open=o.lines.filter(l=>Number(l.receivedMilli)<Number(l.qtyMilli));
    $('#po-detail').innerHTML=`<section class="card"><h2>Receive goods · ${esc(o.number)} · ${esc(o.supplier_name)}</h2><p class="muted">Enter what physically arrived. Leave quantity 0 for items not delivered. The billed rate cannot be above the approved rate.</p>${form('grn',field('supplierInvoice','Supplier bill number','text','','required maxlength="60"')+field('supplierInvoiceDate','Supplier bill date','date',localDate(),'required')+open.map(l=>`<fieldset class="grn-line" data-line="${l.id}"><legend>${esc(l.name)} · balance ${qty(Number(l.qtyMilli)-Number(l.receivedMilli),l.unit)}</legend>${field('quantity','Received quantity','number',(Number(l.qtyMilli)-Number(l.receivedMilli))/1000,`min="0" max="${(Number(l.qtyMilli)-Number(l.receivedMilli))/1000}" step="0.001" required`)}${field('rate','Billed rate before GST (INR)','number',Number(l.rateCents)/100,`min="0" max="${Number(l.rateCents)/100}" step="0.01" required`)}${field('expiresOn','Use by / expiry','date','','required')}</fieldset>`).join(''),'Save goods receipt')}</section>`;
    bind('grn',async(b,k)=>{const lines=Array.from(document.querySelectorAll('.grn-line'),r=>({poLineId:r.dataset.line,quantity:Number(r.querySelector('[name=quantity]').value),rateCents:cents(r.querySelector('[name=rate]').value),expiresOn:r.querySelector('[name=expiresOn]').value})).filter(l=>l.quantity>0).map(({quantity,...l})=>({...l,qtyMilli:milli(quantity)}));if(!lines.length)throw Error('Enter at least one received quantity');await api(`/purchase-orders/${o.id}/receive`,{supplierInvoice:b.supplierInvoice,supplierInvoiceDate:b.supplierInvoiceDate,lines},k);await render();message('Goods received and added to stock');});
    $('#po-detail').scrollIntoView();});
  document.querySelectorAll('[data-po-close]').forEach(btn=>btn.onclick=async()=>{const reason=prompt('Reason (for example: supplier cannot deliver the rest)');if(!reason)return;try{await api(`/purchase-orders/${btn.dataset.poClose}/close`,{reason});await render();}catch(e){message(e.message,true);}});
  document.querySelectorAll('[data-po-print]').forEach(btn=>btn.onclick=()=>{const o=data.orders.find(o=>o.id===btn.dataset.poPrint),s=data.suppliers.find(s=>s.id===o.supplier_id);print(`<h1>Purchase Order</h1><p>${esc(o.number)} · ${esc(new Date(o.created_at).toLocaleDateString())}<br>Supplier: ${esc(s?.name)}${s?.gstin?` · GSTIN ${esc(s.gstin)}`:''}<br>Deliver to: ${esc(state.outlets.find(x=>x.id===o.outlet_id)?.name)}${o.expected_on?` by ${esc(o.expected_on)}`:''}<br>Status: ${esc(poStates[o.state])}</p><table><tr><th>Item</th><th>Quantity</th><th>Rate</th><th>GST</th></tr>${o.lines.map(l=>`<tr><td>${esc(l.name)}</td><td>${qty(l.qtyMilli,l.unit)}</td><td>${money(l.rateCents)}</td><td>${Number(l.taxBps)/100}%</td></tr>`).join('')}</table><p>Value ${money(o.net_cents)} + GST ${money(o.tax_cents)} = ${money(o.total_cents)}</p>`);});
  document.querySelectorAll('[data-bill-return]').forEach(btn=>btn.onclick=()=>{const b=data.bills.find(b=>b.id===btn.dataset.billReturn);
    $('#po-detail').innerHTML=`<section class="card"><h2>Return to supplier · ${esc(b.number)} · ${esc(b.supplier_name)}</h2>${form('prn',b.lines.filter(l=>Number(l.returnedMilli)<Number(l.qtyMilli)).map(l=>`<fieldset class="prn-line" data-line="${l.id}"><legend>${esc(l.name)} · can return ${qty(Number(l.qtyMilli)-Number(l.returnedMilli),l.unit)}</legend>${field('quantity','Return quantity','number','0',`min="0" max="${(Number(l.qtyMilli)-Number(l.returnedMilli))/1000}" step="0.001"`)}</fieldset>`).join('')+field('reason','Reason (damaged, expired, wrong item…)','text','','required'),'Save return')}</section>`;
    bind('prn',async(x,k)=>{const lines=Array.from(document.querySelectorAll('.prn-line'),r=>({billLineId:r.dataset.line,quantity:Number(r.querySelector('[name=quantity]').value)})).filter(l=>l.quantity>0).map(l=>({billLineId:l.billLineId,qtyMilli:milli(l.quantity)}));if(!lines.length)throw Error('Enter a return quantity');await api(`/purchase-bills/${b.id}/return`,{reason:x.reason,lines},k);await render();message('Return saved; stock and supplier due reduced');});
    $('#po-detail').scrollIntoView();});
  $('#purchase-report').onclick=purchaseRegister;
}
async function purchaseRegister(){
  clearTimeout(refresh);
  $('#workspace').innerHTML=`<h1>Purchase register</h1><button id="purchase-back">Back</button>${form('purchase-filter',field('from','From','date',localDate().slice(0,8)+'01','required')+field('to','To','date',localDate(),'required'),'View')}<section id="purchase-result"></section>`;
  $('#purchase-back').onclick=render;
  async function load(b){const r=await api('/purchasing/report?'+new URLSearchParams({outletId:state.outlet,from:b.from,to:b.to}));
    $('#purchase-result').innerHTML=`<section class="card"><h2>${esc(r.from)} to ${esc(r.to)}</h2><p>Goods received ${esc(r.bills.count)} bills · value ${money(r.bills.net_cents)} · GST input ${money(r.bills.tax_cents)} · total ${money(r.bills.total_cents)}</p><p>Returns ${esc(r.returns.count)} · value ${money(r.returns.net_cents)} · GST ${money(r.returns.tax_cents)} · total ${money(r.returns.total_cents)}</p><h3>Supplier payments</h3>${r.payments.map(p=>`<p>${esc(p.method)}: ${esc(p.count)} · ${money(p.amount_cents)}</p>`).join('')||'<p>No payments.</p>'}<h3>Items bought</h3><table><tr><th>Item</th><th>Kept quantity</th><th>Billed</th></tr>${r.items.map(i=>`<tr><td>${esc(i.name)}</td><td>${qty(i.qty_milli,i.unit)}</td><td>${money(i.billed_cents)}</td></tr>`).join('')}</table><button id="print-purchase">Print</button></section>`;
    $('#print-purchase').onclick=()=>print($('#purchase-result').innerHTML.replace(/<button[^>]*>.*?<\/button>/g,''));}
  bind('purchase-filter',load);await load({from:localDate().slice(0,8)+'01',to:localDate()});
}
async function supplierPayments(){
  let data;try{data=await api(`/purchasing?outletId=${state.outlet}`);}catch(e){if(e.status===403)return;throw e;}
  const owed=data.suppliers.filter(s=>Number(s.due_cents)>0);if(!owed.length&&!data.payments.length)return;
  $('#workspace').insertAdjacentHTML('beforeend',`<section class="card"><h2>Supplier payments</h2><p>Pay only against goods received. A payment cannot exceed what is due to that supplier at this outlet.</p>${owed.map(s=>`<p>${esc(s.name)} · due ${money(s.due_cents)}</p>`).join('')||'<p>Nothing due.</p>'}${owed.length?form('supplier-pay',select('supplierId','Supplier',owed.map(s=>[s.id,`${s.name} · due ${money(s.due_cents)}`]))+field('amount','Amount INR','number','','min="0.01" step="0.01" required')+select('method','Paid by',[['bank','Bank transfer'],['upi','UPI'],['cheque','Cheque'],['cash','Cash']])+field('reference','UTR / cheque / voucher number','text','','required maxlength="100"'),'Record supplier payment'):''}<h3>Recent payments</h3>${data.payments.map(p=>`<p>${esc(p.number)} · ${esc(p.supplier_name)} · ${money(p.amount_cents)} · ${esc(p.method)} ${esc(p.reference)}</p>`).join('')||'<p>No payments yet.</p>'}</section>`);
  bind('supplier-pay',async(b,k)=>{await api('/supplier-payments',{outletId:state.outlet,supplierId:b.supplierId,amountCents:cents(b.amount),method:b.method,reference:b.reference},k);await render();message('Supplier payment recorded');});
}
async function purchaseApprovals(){
  const rows=await api('/purchasing/approvals');
  const html=`<section class="card" id="purchase-approvals"><h2>Purchase approvals · ${rows.length} waiting</h2>${rows.map(o=>`<article class="card"><strong>${esc(o.number)} · ${esc(o.supplier_name)} · ${money(o.total_cents)}</strong><p>${esc(o.outlet_name)} · raised by ${esc(o.raised_by)} · ${esc(new Date(o.created_at).toLocaleString())}${o.expected_on?` · needed by ${esc(o.expected_on)}`:''}</p><p>${(o.lines||[]).map(l=>`${esc(l.name)}: ${qty(l.qtyMilli,l.unit)} @ ${money(l.rateCents)} + ${Number(l.taxBps)/100}% GST`).join('<br>')}</p>${o.note?`<p>${esc(o.note)}</p>`:''}<button class="primary" data-po-approve="${o.id}">Approve</button> <button data-po-reject="${o.id}">Reject</button></article>`).join('')||'<p>No purchase orders are waiting.</p>'}</section>`;
  const host=$('#approvals-host');if(host)host.innerHTML=html;else $('#workspace').insertAdjacentHTML('afterbegin',html);
  const decide=async(poId,action)=>{const reason=action==='reject'?prompt('Reason for rejecting'):'';if(action==='reject'&&!reason)return;try{await api(`/purchase-orders/${poId}/decision`,{action,reason:reason||undefined});message(action==='approve'?'Purchase order approved':'Purchase order rejected');if($('#approvals-host'))await purchaseApprovals();else await render();}catch(e){message(e.message,true);}};
  document.querySelectorAll('[data-po-approve]').forEach(b=>b.onclick=()=>decide(b.dataset.poApprove,'approve'));
  document.querySelectorAll('[data-po-reject]').forEach(b=>b.onclick=()=>decide(b.dataset.poReject,'reject'));
}

async function admin(){

  const [staff,grants]=await Promise.all([api('/staff'),api('/grants')]);

  $('#workspace').innerHTML=`<h1>Head office · Settings</h1><div class="grid">

    <section class="card"><h2>Add outlet</h2>${form('outlet',field('name','Name','text','','required')+field('code','Code','text','','required')+select('kind','Type',[['shop','Shop'],['kitchen','Central kitchen']]))}</section>

    <section class="card"><h2>Create staff login</h2>${form('staff',field('name','Staff name','text','','required')+field('login','Login','text','','required')+field('password','Password (12–128 characters)','password','','required minlength="12" maxlength="128"'))}</section>

    <section class="card"><h2>Assign role / shift access</h2>${form('grant',select('userId','Staff',staff.filter(s=>!s.is_admin).map(s=>[s.id,s.name]))+select('outletId','Outlet',state.outlets.map(o=>[o.id,o.name]))+select('role','Role',roles.filter(r=>!state.me.restrictProduction||r!=='production').map(r=>[r,r.replaceAll('_',' ')]))+field('startsAt','Start (blank = now)','datetime-local')+field('endsAt','End (blank = permanent)','datetime-local')+field('reason','Reason','text','','required'))}<p class="muted">Assign Biller and Cashier separately to combine them. A temporary cashier grant expires automatically.</p></section>

    <section class="card"><h2>Add product</h2>${form('product',field('name','Product name','text','','required')+field('rate','Rate in INR','number','','required min="0" step="0.01"')+select('unit','Pricing unit',[['each','Each'],['kg','Kilogram']])+field('tax','GST percent','number','0','min="0" max="100" step="0.01"')+select('trackStock','Track finished stock',[['yes','Yes'],['no','Made to order / no finished stock']]))}</section></div>

    <h2>Role assignment history</h2><table><thead><tr><th>Staff / outlet</th><th>Role</th><th>Validity</th><th>Reason</th><th>Action</th></tr></thead><tbody>${grants.map(g=>`<tr><td>${esc(g.staff_name)}<br>${esc(g.outlet_name)}</td><td>${esc(g.role)}</td><td>${esc(new Date(g.starts_at).toLocaleString())}<br>${g.ends_at?esc(new Date(g.ends_at).toLocaleString()):'Permanent'}${g.revoked_at?'<br>Revoked':''}</td><td>${esc(g.reason)}</td><td>${g.revoked_at?'':`<button data-revoke="${g.id}">Revoke</button>`}</td></tr>`).join('')}</tbody></table>`;

  bind('outlet',async(b,k)=>{await api('/outlets',b,k);await boot();});bind('staff',async(b,k)=>{await api('/staff',b,k);await render();});

  bind('grant',async(b,k)=>{if(b.startsAt)b.startsAt=new Date(b.startsAt).toISOString();else delete b.startsAt;if(b.endsAt)b.endsAt=new Date(b.endsAt).toISOString();else delete b.endsAt;await api('/grants',b,k);await render();});

  bind('product',async(b,k)=>{await api('/products',{name:b.name,rateCents:cents(b.rate),unit:b.unit,taxBps:Math.round(Number(b.tax)*100),trackStock:b.trackStock==='yes',isIngredient:b.isIngredient==='yes',priceIncludesTax:b.priceIncludesTax==='yes'},k);await boot();});

  $('#workspace').insertAdjacentHTML('beforeend',`<section class="card"><h2>Set supplying kitchen</h2>${form('supplier',select('outletId','Shop',state.outlets.filter(o=>o.kind==='shop').map(o=>[o.id,o.name]))+select('kitchenId','Supplying kitchen',state.outlets.filter(o=>o.kind==='kitchen').map(o=>[o.id,o.name])))}</section>`);

  bind('supplier',async(b,k)=>{await api(`/outlets/${b.outletId}/supplier`,{kitchenId:b.kitchenId},k);await boot();});
  $('#workspace').insertAdjacentHTML('beforeend',`<section class="card"><h2>Change outlet code</h2><p class="muted">The code is printed in every bill number. It can change only until the outlet issues its first document.</p>${form('outlet-code',select('outletId','Outlet',state.outlets.map(o=>[o.id,`${o.name} · ${o.code}`]))+field('code','New code','text','','required maxlength="12"'),'Change code')}</section><button id="menu-open">HO &amp; outlet menu</button>`);
  bind('outlet-code',async(b,k)=>{await api(`/outlets/${b.outletId}/code`,{code:b.code},k);await boot();});$('#menu-open').onclick=menuScreen;

  $('#workspace').insertAdjacentHTML('beforeend','<section class="card"><h2>Privacy administration</h2><p>Publish reviewed notices and manage verified privacy cases separately from finance.</p><button id="privacy-desk">Open privacy desk</button><p><a href="/privacy.html" target="_blank" rel="noopener">Published notices and privacy contact</a></p></section>');

  $('#privacy-desk').onclick=privacyDesk;

  $('#workspace').insertAdjacentHTML('beforeend',`<section class="card"><h2>Staff account controls</h2>${form('staff-action',select('staffId','Staff',staff.filter(s=>!s.is_admin).map(s=>[s.id,`${s.name} · ${s.active?'Active':'Disabled'}`]))+select('action','Action',[['revoke_sessions','Sign out all devices'],['disable','Disable account'],['enable','Enable account'],['reset_password','Reset password']])+field('newPassword','New password (reset only)','password','','minlength="12" maxlength="128"')+field('reason','Reason','text','','required'))}</section><button id="admin-reports">Outlet reports</button>`);

  bind('staff-action',async(b,k)=>{await api(`/staff/${b.staffId}/actions`,b,k);await render();});$('#admin-reports').onclick=reports;
  $('#product').insertAdjacentHTML('afterbegin',select('priceIncludesTax','Catalogue price',[['no','GST added to rate'],['yes','GST included in rate']]));
  if(!state.me.restrictProduction){
  $('#product').insertAdjacentHTML('afterbegin',select('isIngredient','Product type',[['no','Finished product'],['yes','Raw ingredient']]));
  $('#workspace').insertAdjacentHTML('beforeend',`<section class="card"><h2>Manufacturing recipe</h2><p>Quantities are consumed for each finished unit, or each kilogram for weight-priced products.</p>${form('recipe',select('productId','Finished product',state.products.filter(p=>!p.is_ingredient).map(p=>[p.id,p.name]))+'<div id="recipe-components"></div><button type="button" id="recipe-add">Add ingredient</button>','Save recipe version')}</section>`);
  function ingredientRow(){const div=document.createElement('fieldset');div.className='recipe-row';div.innerHTML=select('ingredient','Ingredient',state.products.filter(p=>p.is_ingredient).map(p=>[p.id,`${p.name} (${p.unit})`]))+field('quantity','Quantity per finished unit/kg','number','','min="0.001" step="0.001" required')+'<button type="button">Remove</button>';div.querySelector('button').onclick=()=>div.remove();$('#recipe-components').append(div);}
  $('#recipe-add').onclick=ingredientRow;ingredientRow();bind('recipe',async(b,k)=>{const components=Array.from(document.querySelectorAll('.recipe-row'),r=>({productId:r.querySelector('select').value,qtyMilli:milli(r.querySelector('input').value)}));await api('/recipes',{productId:b.productId,components},k);});

  }

  const summary=await api('/summary');

  $('#workspace').insertAdjacentHTML('afterbegin',`<section class="card"><h2>Outlet totals · all workflow history</h2><p>Invoiced ${money(summary.invoices.reduce((n,r)=>n+Number(r.invoiced_cents),0))} · received ${money(summary.payments.reduce((n,r)=>n+Number(r.received_cents),0))} · refunded ${money(summary.refunds.reduce((n,r)=>n+Number(r.refunded_cents),0))}</p><small>Invoice issue and payment collection are separate events; outstanding advances also contribute to receipts.</small></section>`);

  await purchaseApprovals();

  document.querySelectorAll('[data-revoke]').forEach(btn=>btn.onclick=async()=>{const reason=prompt('Reason for revoking access');if(!reason)return;try{await api(`/grants/${btn.dataset.revoke}/revoke`,{reason});await render();message('Access revoked');}catch(e){message(e.message,true);}});

}

async function biller(){

  const [stock,menu]=await Promise.all([api(`/stock?outletId=${state.outlet}`),api(`/menu?outletId=${state.outlet}`)]);state.menu=menu;

  $('#workspace').innerHTML=`<h1>Billing</h1><div class="row"><button id="new-sale">New Sale</button><button id="new-cake">Cake Builder</button></div><section class="card"><h2 id="order-title">New sale</h2><div id="order-form"></div></section><section class="card"><h2>Find order · cake pickup · print</h2>${form('lookup',field('orderId','Order number or customer mobile','search','','required minlength="3"'),'Find order')}<div id="order-detail"></div></section>`;
  const stockOf=Object.fromEntries(stock.map(p=>[p.id,p])),product=id=>menuItems().find(p=>p.id===id);
  const refreshHeld=async()=>{try{const rows=await api(`/held-bills?outletId=${state.outlet}`);if($('#held'))$('#held').textContent=`Held bills (${rows.length})`;}catch{}};
  let saleCat='All';

  // Walk-in sale with the counter till's look: tap a tile (or type a code and press Enter) to fill the cart.
  // The biller never takes money here (R2): "Send to cashier" issues the invoice and the cashier collects it (R3).
  function saleScreen(held=null){
    const cart=[],notices=(state.notices||[]).filter(n=>n.purposes.includes('order_updates')),cats=['All',...new Set(menuItems().map(p=>p.category||'Other'))];
    $('#order-title').textContent='New sale'+(held?` · resumed bill for ${held.label}`:'');
    $('#order-form').innerHTML=`<div class="till"><div class="till-left"><input id="till-q" type="search" placeholder="Code or name, e.g. 101 ↵" autocomplete="off" aria-label="Find item by code or name"><div class="till-cats" id="till-cats">${cats.map(c=>`<button type="button" data-cat="${esc(c)}" class="${c===saleCat?'active':''}">${esc(c)}</button>`).join('')}</div><div class="till-grid" id="till-grid"></div></div>
      <form id="sale" class="till-cart">${field('customerLabel','Customer','text','Walk-in','required')}${field('customerMobile','Mobile (optional)','tel','',`inputmode="numeric" pattern="(\\+91|0)?[6-9][0-9]{9}" title="10-digit mobile number"`)}<div id="till-lines"></div><div id="till-total"></div>
      <details class="till-more"><summary>WhatsApp updates for the customer</summary><label><span><input type="checkbox" name="whatsapp"${notices.length?'':' disabled'}> Customer opted in to WhatsApp updates</span></label>${notices.length?select('noticeVersion','Notice presented to customer',notices.map(n=>[n.version,`${n.title} · ${n.language} · ${n.version}`])):'<p class="muted">No reviewed order-update notice is published, so optional messaging is off.</p>'}${field('customerPhone','WhatsApp number with country code (opt-in only)','tel','','placeholder="+91..."')}<p><a href="/privacy.html" target="_blank" rel="noopener">Privacy notice and contact</a></p></details>
      <div class="row"><button type="button" id="till-clear">Clear</button><button type="button" id="hold-bill">⏸ Hold</button></div><button class="primary" id="sale-send">Send to cashier</button></form></div>`;
    const lineTotal=l=>{const p=product(l.productId),net=Math.round(Number(p?.rate_cents||0)*(Number(l.quantity)||0));return net+(p?.price_includes_tax?0:Math.round(net*Number(p?.tax_bps||0)/10000));};
    const paintTotal=()=>{$('#till-total').innerHTML=`<span>Estimated total</span><span>${money(cart.reduce((s,l)=>s+lineTotal(l),0))}</span>`;$('#sale-send').disabled=!cart.length;};
    function paintCart(){
      $('#till-lines').innerHTML=cart.map((l,i)=>{const p=product(l.productId)||{name:'Item not on this menu',unit:''};
        return `<div class="till-line"><span>${p.code?`<b>${esc(p.code)}</b> `:''}${esc(p.name)}</span>${p.unit==='kg'?`<label class="till-kg"><input type="number" data-kg="${i}" value="${esc(l.quantity)}" min="0.001" step="0.001" aria-label="Weight in kg for ${esc(p.name)}">kg</label>`:`<span class="till-qty"><button type="button" data-dec="${i}" aria-label="One less ${esc(p.name)}">−</button><b>${esc(l.quantity)}</b><button type="button" data-inc="${i}" aria-label="One more ${esc(p.name)}">+</button></span>`}<span class="till-amt">${money(lineTotal(l))}</span><button type="button" data-del="${i}" aria-label="Remove ${esc(p.name)}">×</button></div>`;}).join('')||'<p class="muted">Tap an item or type its code.</p>';
      paintTotal();
    }
    // Any change to the cart is a new bill, so a fresh idempotency key is used when it is sent.
    const changed=()=>{paintCart();$('#sale').dispatchEvent(new Event('input'));};
    const add=p=>{const line=p.unit!=='kg'&&cart.find(l=>l.productId===p.id);if(line)line.quantity=String(Number(line.quantity)+1);else cart.push({productId:p.id,quantity:'1'});changed();if(p.unit==='kg')$(`[data-kg="${cart.length-1}"]`)?.select();};
    function paintGrid(){const q=$('#till-q').value.trim().toLowerCase();
      const list=menuItems().filter(p=>q?String(p.code||'').toLowerCase().startsWith(q)||p.name.toLowerCase().includes(q):saleCat==='All'||(p.category||'Other')===saleCat);
      $('#till-grid').innerHTML=list.map(p=>{const s=stockOf[p.id],left=s?.track_stock?Number(s.eligible_available_milli)/1000:null;
        return `<button type="button" class="tile${left!==null&&left<=0?' out':''}" data-add="${esc(p.id)}"><span class="tile-name">${p.code?`<b>${esc(p.code)}</b> `:''}${esc(p.name)}</span><small>${left===null?'Made to order':`${left} ${esc(p.unit)} in stock`}</small><span class="tile-price">${money(p.rate_cents)}${p.unit==='kg'?'/kg':''}</span></button>`;}).join('')||'<p class="muted">No item matches.</p>';}
    $('#till-cats').onclick=e=>{const b=e.target.closest('[data-cat]');if(!b)return;saleCat=b.dataset.cat;document.querySelectorAll('#till-cats button').forEach(x=>x.classList.toggle('active',x===b));paintGrid();};
    $('#till-q').oninput=paintGrid;
    $('#till-q').onkeydown=e=>{if(e.key!=='Enter')return;e.preventDefault();const q=e.target.value.trim().toLowerCase(),p=menuItems().find(p=>String(p.code||'').toLowerCase()===q);if(!p)return q&&message(`No item with code ${e.target.value.trim()}`,true);e.target.value='';paintGrid();add(p);};
    $('#till-grid').onclick=e=>{const b=e.target.closest('[data-add]');if(b)add(product(b.dataset.add));};
    $('#till-lines').onclick=e=>{const b=e.target.closest('button');if(!b)return;const i=Number(b.dataset.inc??b.dataset.dec??b.dataset.del);
      if(b.dataset.inc!==undefined)cart[i].quantity=String(Number(cart[i].quantity)+1);else if(b.dataset.dec!==undefined&&Number(cart[i].quantity)>1)cart[i].quantity=String(Number(cart[i].quantity)-1);else cart.splice(i,1);changed();};
    $('#till-lines').oninput=e=>{const i=e.target.dataset.kg;if(i===undefined)return;cart[i].quantity=e.target.value;e.target.closest('.till-line').querySelector('.till-amt').textContent=money(lineTotal(cart[i]));paintTotal();};
    $('#till-clear').onclick=()=>{cart.length=0;changed();};
    // Hold keeps the cart; any biller at this outlet can finish it later. No invoice, no payment, no stock change (R4).
    $('#hold-bill').onclick=async()=>{try{if(!cart.length)throw Error('Add an item before holding the bill');const fields=Object.fromEntries(new FormData($('#sale')));
      if(held)await api(`/held-bills/${held.id}/delete`,{reason:'Held again with changes'});
      await api('/held-bills',{outletId:state.outlet,kind:'sale',label:fields.customerLabel,payload:{fields,lines:cart}});message(`Bill held for ${fields.customerLabel||'walk-in'}`);saleScreen();refreshHeld();}catch(e){message(e.message,true);}};
    bind('sale',async(b,key)=>{if(!cart.length)throw Error('Add an item first');const result=await api('/orders',{outletId:state.outlet,kind:'sale',heldId:held?.id,customerLabel:b.customerLabel,customerMobile:b.customerMobile,whatsappOptIn:b.whatsapp==='on',customerPhone:b.customerPhone,noticeVersion:b.noticeVersion,lines:cart.map(l=>({productId:l.productId,qtyMilli:milli(l.quantity)}))},key);
      await api(`/orders/${result.order.id}/issue`,{version:result.order.version},result.order.id);const saved=await showOrder(result.order.id);if(saved.kots?.length)printOrder(saved,{kots:true});
      if(result.preferences)$('#order-detail').insertAdjacentHTML('beforeend',`<p>Customer preference link: <a href="${esc(result.preferences.withdrawalPath)}" target="_blank" rel="noopener">Stop optional updates for this order</a></p>`);
      saleScreen();if(held)refreshHeld();});
    if(held){const {fields={},lines=[]}=held.payload;
      for(const [k,v] of Object.entries(fields)){const el=$('#sale').querySelector(`[name="${k}"]`);if(!el)continue;if(el.type==='checkbox')el.checked=v==='on';else el.value=v;}
      cart.push(...lines.filter(l=>l.productId));}
    paintGrid();paintCart();
  }

  function orderForm(kind,held=null){$('#order-title').textContent=(kind==='cake'?'Cake Builder · Save Quote':'New Sale')+(held?` · resumed bill for ${held.label}`:'');$('#order-form').innerHTML=form('quote',field('customerLabel',kind==='cake'?'Customer name':'Customer / walk-in reference','text',kind==='cake'?'':'Walk-in','required')+field('customerMobile',kind==='cake'?'Customer mobile (10 digits)':'Customer mobile (optional)','tel','',`${kind==='cake'?'required ':''}inputmode="numeric" pattern="(\\+91|0)?[6-9][0-9]{9}" title="10-digit mobile number"`)+productSelect()+field('quantity',kind==='cake'?'Estimated weight in kg':'Quantity','number','1','min="0.001" step="0.001" required')+(kind==='cake'?field('agreedAdvance','Agreed advance (minimum 25% of estimated total)','number','','min="0.01" step="0.01" required')+field('preparationDate','Preparation date','date',localDate(),'required')+field('deliveryDate','Delivery date','date',localDate(),'required')+select('kitchenId','Assigned kitchen',state.outlets.filter(o=>o.kind==='kitchen').map(o=>[o.id,o.name]))+'<label>Chef instructions<textarea name="instructions" maxlength="2000"></textarea></label>':'')+'<label><span><input type="checkbox" name="whatsapp"> Customer opted in to WhatsApp updates</span></label>',kind==='cake'?'Save Quote':'Issue invoice');

    if(kind==='cake')$('#quote > label [name=productId]').innerHTML=menuItems().filter(p=>p.unit==='kg').map(p=>`<option value="${esc(p.id)}">${esc(p.name)} - ${money(p.rate_cents)}/kg</option>`).join('');
    const notices=(state.notices||[]).filter(n=>n.purposes.includes('order_updates'));

    $('#quote').insertAdjacentHTML('beforeend',`<p><a href="/privacy.html" target="_blank" rel="noopener">Privacy notice and contact</a></p>${notices.length?select('noticeVersion','Notice presented to customer',notices.map(n=>[n.version,`${n.title} · ${n.language} · ${n.version}`])):'<p class="notice">No reviewed order-update notice is published. Optional messaging is disabled; you can still take the order and print its documents.</p>'}`);

    if(!notices.length)$('#quote [name=whatsapp]').disabled=true;
    $('#quote').insertAdjacentHTML('beforeend',field('customerPhone','WhatsApp number with country code (opt-in only)','tel','','placeholder="+91..."'));$('#quote [name=whatsapp]').onchange=e=>{$('#quote [name=customerPhone]').required=e.target.checked;};

    $('#quote').insertAdjacentHTML('afterbegin','<div id="extra-lines"></div><button type="button" id="add-line">Add product / addon</button>');menuSearch($('#quote'));

    $('#add-line').onclick=()=>{if(document.querySelectorAll('.cart-line').length>=49)return;$('#extra-lines').insertAdjacentHTML('beforeend',`<fieldset class="cart-line">${productSelect()}${field('quantity','Quantity / kg','number','1','min="0.001" step="0.001" required')}<button type="button" class="remove-line">Remove</button></fieldset>`);$('#extra-lines').lastElementChild.querySelector('.remove-line').onclick=e=>{e.target.closest('.cart-line').remove();$('#quote').dispatchEvent(new Event('input'));};};

    const cart=()=>[{productId:$('#quote > label [name=productId]').value,qtyMilli:milli($('#quote > label [name=quantity]').value)},...Array.from(document.querySelectorAll('.cart-line'),row=>({productId:row.querySelector('[name=productId]').value,qtyMilli:milli(row.querySelector('[name=quantity]').value)}))];

    if(kind==='cake')$('#extra-lines').insertAdjacentHTML('beforebegin',field('flavour','Flavour')+field('shape','Shape')+field('icing','Icing / finish')+field('cakeMessage','Message on cake','text','','maxlength="300"')+field('deliveryTime','Handover time','time'));

    bind('quote',async(b,key)=>{const result=await api('/orders',{outletId:state.outlet,kind,heldId:held?.id,customerLabel:b.customerLabel,customerMobile:b.customerMobile,whatsappOptIn:b.whatsapp==='on',customerPhone:b.customerPhone,noticeVersion:b.noticeVersion,lines:cart(),...(kind==='cake'?{agreedAdvanceCents:cents(b.agreedAdvance),preparationDate:b.preparationDate,deliveryDate:b.deliveryDate,kitchenId:b.kitchenId||null,details:{instructions:b.instructions,flavour:b.flavour,shape:b.shape,icing:b.icing,cakeMessage:b.cakeMessage,deliveryTime:b.deliveryTime}}:{})},key);if(kind==='sale')await api(`/orders/${result.order.id}/issue`,{version:result.order.version},result.order.id);const saved=await showOrder(result.order.id);if(kind==='cake')printOrder(saved);else if(saved.kots?.length)printOrder(saved,{kots:true});if(result.preferences)$('#order-detail').insertAdjacentHTML('beforeend',`<p>Customer preference link: <a href="${esc(result.preferences.withdrawalPath)}" target="_blank" rel="noopener">Stop optional updates for this order</a></p>`);});

    if(kind==='cake'){

      $('#quote').insertAdjacentHTML('afterbegin','<p id="advance-preview" class="notice"></p>');

      function preview(){try{const total=cart().reduce((sum,l)=>{const p=menuItems().find(p=>p.id===l.productId),net=Math.round(Number(p?.rate_cents||0)*l.qtyMilli/1000);return sum+net+(p?.price_includes_tax?0:Math.round(net*Number(p?.tax_bps||0)/10000));},0),minimum=Math.ceil(total/4);$('#advance-preview').textContent=`Estimated total ${money(total)} · minimum advance ${money(minimum)} (25%)`;$('#quote [name=agreedAdvance]').min=String(minimum/100);}catch{$('#advance-preview').textContent='Enter valid quantities to preview the advance.';}}

      $('#quote').addEventListener('input',preview);preview();

    }

    // Who the order is for comes first on the form.
    $('#quote').prepend($('#quote [name=customerLabel]').closest('label'),$('#quote [name=customerMobile]').closest('label'));

    // Hold keeps what is typed so far; any biller at this outlet can finish it later. Nothing is billed or reserved.
    $('#quote button.primary').insertAdjacentHTML('beforebegin','<button type="button" id="hold-bill">Hold bill</button>');
    $('#hold-bill').onclick=async()=>{try{const fields=Object.fromEntries([...new FormData($('#quote'))].filter(([k])=>!['productId','quantity'].includes(k)));
      const lines=[{productId:$('#quote > label [name=productId]').value,quantity:$('#quote > label [name=quantity]').value},...Array.from(document.querySelectorAll('.cart-line'),row=>({productId:row.querySelector('[name=productId]').value,quantity:row.querySelector('[name=quantity]').value}))];
      if(held)await api(`/held-bills/${held.id}/delete`,{reason:'Held again with changes'});
      await api('/held-bills',{outletId:state.outlet,kind,label:fields.customerLabel,payload:{fields,lines}});message(`Bill held for ${fields.customerLabel||'walk-in'}`);orderForm(kind);}catch(e){message(e.message,true);}};
    if(held){
      const {fields={},lines=[]}=held.payload;
      for(const [k,v] of Object.entries(fields)){const el=$('#quote').querySelector(`[name="${k}"]`);if(!el)continue;if(el.type==='checkbox')el.checked=v==='on';else el.value=v;}
      lines.forEach((l,i)=>{if(i)$('#add-line').click();const row=i?$('#extra-lines').lastElementChild:null;(row?row.querySelector('[name=productId]'):$('#quote > label [name=productId]')).value=l.productId;(row?row.querySelector('[name=quantity]'):$('#quote > label [name=quantity]')).value=l.quantity;});
      $('#quote').dispatchEvent(new Event('input'));
    }

  }

  $('#new-sale').onclick=()=>saleScreen();$('#new-cake').onclick=()=>orderForm('cake');saleScreen();
  bind('lookup',async b=>{if(/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(b.orderId.trim()))return showOrder(b.orderId.trim());const rows=await api('/order-search?'+new URLSearchParams({outletId:state.outlet,q:b.orderId}));if(rows.length===1)return showOrder(rows[0].id);
    $('#order-detail').innerHTML=rows.length?`<div class="grid">${rows.map(o=>`<button class="card" data-open-order="${o.id}"><strong>${esc(o.invoice_number||o.advance_number)}</strong><p>${esc(o.customer_label)}${o.customer_mobile?' · '+esc(o.customer_mobile):''}</p><small>${o.kind==='cake'?`Cake · deliver ${esc(o.delivery_date||'')} ${esc(o.delivery_time||'')}`:'Sale'} · ${esc(o.fulfilled_at?'Handed over':o.state)}</small></button>`).join('')}</div>`:'<p>No order matches that number or mobile.</p>';
    document.querySelectorAll('[data-open-order]').forEach(btn=>btn.onclick=()=>showOrder(btn.dataset.openOrder));});
  $('#new-cake').insertAdjacentHTML('afterend','<button id="held">Held bills</button>');refreshHeld();
  $('#held').onclick=async()=>{try{const rows=await api(`/held-bills?outletId=${state.outlet}`);$('#order-detail').innerHTML=`<h2>Held bills</h2><div class="grid">${rows.map(h=>`<article class="card"><strong>${esc(h.label)}</strong><p>${h.kind==='cake'?'Cake order':'Sale'} · ${(h.payload?.lines||[]).length} item(s) · held ${esc(new Date(h.held_at).toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit'}))} by ${esc(h.held_by)}</p><button data-resume="${h.id}">Resume</button> <button data-drop="${h.id}">Delete</button></article>`).join('')||'<p>No held bills.</p>'}</div>`;
    document.querySelectorAll('[data-resume]').forEach(btn=>btn.onclick=()=>{const h=rows.find(r=>r.id===btn.dataset.resume);if(h.kind==='sale')saleScreen(h);else orderForm(h.kind,h);$('#order-title').scrollIntoView();});
    document.querySelectorAll('[data-drop]').forEach(btn=>btn.onclick=async()=>{const reason=prompt('Why delete this held bill?');if(!reason)return;try{await api(`/held-bills/${btn.dataset.drop}/delete`,{reason});$('#held').click();refreshHeld();}catch(e){message(e.message,true);}});}catch(e){message(e.message,true);}};

  $('#new-sale').insertAdjacentHTML('beforebegin','<button id="today">Today</button>');

  $('#today').onclick=async()=>{try{const rows=await api(`/today?outletId=${state.outlet}`);$('#order-detail').innerHTML=`<h2>Today</h2><div class="grid">${rows.map(o=>`<button class="card" data-open-order="${o.id}">${esc(o.invoice_number||o.advance_number||o.id)}<p>${esc(o.customer_label)} · ${esc(o.fulfilled_at?'Handed over':o.state)} · ${esc(o.preparation_state)}</p></button>`).join('')||'<p>No orders due or created today.</p>'}</div>`;document.querySelectorAll('[data-open-order]').forEach(btn=>btn.onclick=()=>showOrder(btn.dataset.openOrder));}catch(e){message(e.message,true);}};

}

async function showOrder(orderId){

  const detail=await api(`/orders/${orderId}`),o=detail.order,inv=detail.invoice,paid=Number(detail.paidCents||0),requested=Number(detail.advanceDocument?.amount_cents||0);
  const due=inv?Number(inv.total_cents)-Number(inv.credit_cents)-paid:null;
  const status=o.state==='cancelled'?'Cancelled':o.fulfilled_at?'Handed over':inv?(due>0?`Balance ${money(due)} to collect at the cashier`:due<0?`Advance was more than the bill: the cashier returns ${money(-due)}`:'Fully paid'):o.kind==='cake'?(paid>=requested?`Advance paid ${money(paid)}`:`Advance ${money(requested-paid)} still to pay at the cashier`):'';
  const kitchen={waiting:'not started in the kitchen',inprogress:'being decorated',prepared:'ready in the kitchen'}[o.preparation_state]||'';

  $('#order-detail').innerHTML=`<h2>${esc(inv?.number||detail.advanceDocument?.number||'')}</h2><p>${esc(o.customer_label)}${o.customer_mobile?' · '+esc(o.customer_mobile):''}</p>${o.kind==='cake'?`<p>Deliver ${esc(o.delivery_date||'')} ${esc(o.details.deliveryTime||'')} · ${esc(kitchen)}${o.arrived_at?' · received at the shop':''}</p>`:''}<p>${inv?`Bill ${money(inv.total_cents)} · paid ${money(paid)}`:`Estimate ${money(o.estimated_cents)} · paid ${money(paid)}`}</p><p><b>${esc(status)}</b></p><button id="print-order">Print</button>${detail.kots?.length?' <button id="print-kots">Reprint KOTs</button>':''}${o.kind==='cake'&&!inv&&o.state!=='cancelled'?'<h3>Cake pickup: final bill</h3>'+form('weight',detail.lines.filter(l=>l.unit==='kg').map(l=>field(l.id,`${l.name}: weight on the scale (kg) · booked ${Number(l.qty_milli)/1000} kg at ${money(l.rate_cents)}/kg`,'number','','min="0.001" step="0.001" required')).join('')+'<div id="pickup-extras"></div><button type="button" id="pickup-add">Add item (candles, knife…)</button>','Issue final bill'):''}`;

  $('#order-detail').insertAdjacentHTML('beforeend',`<p><a href="${WORKFLOW_ROOT}/api/orders/${o.id}/document">Download order form PDF</a></p>`);
  if($('#print-kots'))$('#print-kots').onclick=()=>print(kotPages(detail));
  $('#print-order').onclick=async()=>{try{detail.preferences=await api(`/orders/${o.id}/preferences-link`,{});printOrder(detail);}catch(e){message(e.message,true);}};

  if($('#pickup-add'))$('#pickup-add').onclick=()=>{$('#pickup-extras').insertAdjacentHTML('beforeend',`<fieldset class="pickup-extra">${productSelect()}${field('quantity','Quantity','number','1','min="0.001" step="0.001" required')}<button type="button" class="remove-line">Remove</button></fieldset>`);const row=$('#pickup-extras').lastElementChild;row.querySelector('.remove-line').onclick=()=>row.remove();};
  // Weight-priced lines keep the booked rate; added items are charged at today's price.
  bind('weight',async(b,k)=>{const weights=Object.fromEntries(detail.lines.filter(l=>l.unit==='kg').map(l=>[l.id,milli(b[l.id])]));const extraLines=Array.from(document.querySelectorAll('.pickup-extra'),row=>({productId:row.querySelector('[name=productId]').value,qtyMilli:milli(row.querySelector('[name=quantity]').value)}));await api(`/orders/${o.id}/issue`,{version:o.version,weights,...(extraLines.length?{extraLines}:{})},k);printOrder(await showOrder(o.id),{kots:true});});

  if(inv&&!o.fulfilled_at){$('#order-detail').insertAdjacentHTML('beforeend','<button id="handover">Hand over paid order</button>');$('#handover').onclick=async()=>{try{await api(`/orders/${o.id}/handover`,{});await showOrder(o.id);message('Handover recorded');}catch(e){message(e.message,true);}};}

  return detail;

}

function kotPages(d){
  const o=d.order,at=new Date().toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'});
  return (d.kots||[]).map(k=>`<div class="kot"><h1>KOT · ${esc(k.section)}</h1><p>Bill ${esc(d.invoice?.number||'')} · ${esc(at)}<br>${esc(o.customer_label||'Walk-in')}</p><table><tr><th>Qty</th><th>Item</th></tr>${k.lines.map(l=>`<tr><td><b>${Number(l.qty_milli)/1000}${l.unit==='kg'?' kg':''}</b></td><td><b>${esc(l.name)}</b></td></tr>`).join('')}</table>${o.details?.instructions?`<p>${esc(o.details.instructions)}</p>`:''}</div>`).join('');
}
function printOrder(d,{kots=false}={}){

  const o=d.order,invoice=d.invoice,lines=invoice?.final_lines||d.lines,paid=Number(d.paidCents||0),requested=Number(d.advanceDocument?.amount_cents||0);

  const preferences=d.preferences?new URL(d.preferences.withdrawalPath,location.origin).href:'';
  const advancePaid=invoice?(d.receipts||[]).filter(r=>r.created_at<invoice.issued_at).reduce((n,r)=>n+Number(r.amount_cents),0):0;
  const advanceDone=paid>0&&paid>=requested;
  const labels={flavour:'Flavour',shape:'Shape',icing:'Finish',cakeMessage:'Message on cake'};
  const cake=o.kind==='cake'?`<p>Delivery ${esc(o.delivery_date||'')} ${esc(o.details.deliveryTime||'')}${Object.keys(labels).filter(k=>o.details[k]).map(k=>`<br>${labels[k]}: ${esc(o.details[k])}`).join('')}</p>`:'';
  const due=Number(d.outstandingCents||0);

  print(`<div class="bill"><h1>${invoice?'Tax Invoice':advanceDone?'Advance receipt – PAID':'Advance payment slip'}</h1><h2>${esc(invoice?.number||d.advanceDocument?.number)}</h2><p>Customer: ${esc(o.customer_label)}${o.customer_mobile?`<br>Mobile: ${esc(o.customer_mobile)}`:''}</p>${cake}<table><tr><th>Product</th><th>Quantity / weight</th><th>Amount</th></tr>${lines.map(l=>`<tr><td>${esc(l.name)}</td><td>${Number(l.qty_milli)/1000} ${esc(l.unit)}</td><td>${money(l.total_cents)}</td></tr>`).join('')}</table>${invoice?`<p>Taxable value ${money(invoice.net_cents)} · GST ${money(invoice.tax_cents)}<br>Total ${money(invoice.total_cents)}${Number(invoice.credit_cents)?` · credits ${money(invoice.credit_cents)}`:''}${advancePaid?`<br>Advance already paid ${money(advancePaid)}`:''}<br>Paid ${money(paid)} · ${due>0?`<b>Balance to pay ${money(due)}</b>`:due<0?`<b>To return to the customer ${money(-due)}</b>`:'Fully paid'}</p>`:`<p>Estimated total ${money(o.estimated_cents)}</p>${advanceDone?`<p><b>Advance received ${money(paid)}</b><br>The balance is paid at pickup, on the actual weight.</p>`:`<p><b>Advance to pay ${money(requested-paid)}</b><br>Please pay at the cashier, quoting the order number above.</p>`}<p>This is an estimate. The final bill uses the weight of the finished cake at pickup.</p>`}<p>${esc(o.details.instructions||'')}</p>${preferences?`<p>Optional order updates can be stopped at:<br>${esc(preferences)}</p>`:''}</div>`+(kots&&invoice?kotPages(d):''));

}

async function queue(){

  const finance=state.view==='finance',tiles=await api(`/queue?outletId=${state.outlet}&role=${finance?'finance':'cashier'}`);

  $('#workspace').innerHTML=`<h1>${finance?'Finance exceptions':'Pending payments'}</h1><p class="muted">${finance?'Finance only: refunds and issued unpaid-invoice cancellation.':'Tap a bill, choose how the customer pays and collect. Paid bills leave this list.'}</p><div class="till"><div class="till-left">${field('search','Find by order number, name or mobile','search')}<div id="tiles" class="till-grid pay-grid"></div></div><section id="selected" class="till-cart"><p class="muted">Select a bill to collect.</p></section></div>${finance?`<h2>Refund by order reference</h2>${form('refund',field('orderId','Order reference','text','','required')+select('method','Refund paid through',[['cash','Cash'],['upi','UPI'],['card','Card'],['bank','Bank']])+field('amount','Refund in INR','number','','required min="0.01" step="0.01"')+field('reason','Reason','text','','required'),'Record manual refund')}`:''}`;

  function draw(){const term=$('[name=search]').value.toLowerCase();$('#tiles').innerHTML=tiles.filter(t=>[t.number,t.customer_label,t.customer_mobile].some(v=>String(v||'').toLowerCase().includes(term))).map(t=>`<button class="tile pay-tile${t.order_id===state.pick?' sel':''}" data-order="${t.order_id}"><span class="tile-name">${esc(t.number)}</span><small>${esc(t.customer_label)}${t.customer_mobile?' · '+esc(t.customer_mobile):''}</small><span class="pay-amt">${money(t.outstanding_cents)}</span><small>${kindOf(t)} · ${esc(t.biller)}</small></button>`).join('')||'<p class="muted">No matching pending payments.</p>';document.querySelectorAll('[data-order]').forEach(btn=>btn.onclick=()=>choose(tiles.find(t=>t.order_id===btn.dataset.order)));}

  function kindOf(t){return t.document_type==='advance'?'🎂 Cake advance':t.kind==='cake'?'🎂 Cake balance':'Bill';}

  // The pay panel: the bill's items, then the mode, amount, change to give and optional split, as on the counter till.
  // The cashier only collects; items and prices cannot be changed here.
  async function choose(tile){
    state.pick=tile.order_id;document.querySelectorAll('[data-order]').forEach(b=>b.classList.toggle('sel',b.dataset.order===tile.order_id));
    const d=await api(`/orders/${tile.order_id}`),lines=d.invoice?.final_lines||d.lines||[],due=Number(tile.outstanding_cents),advance=tile.document_type==='advance';
    const head=`<h2>${esc(tile.number)}</h2><p>${esc(tile.customer_label)}${tile.customer_mobile?' · '+esc(tile.customer_mobile):''}<br><small>${advance?'Cake advance: the order goes to the kitchen once it is paid':kindOf(tile)} · billed by ${esc(tile.biller)}</small></p><div class="pay-lines">${lines.map(l=>`<div><span>${esc(l.name)} · ${Number(l.qty_milli)/1000} ${esc(l.unit)}</span><span>${money(l.total_cents)}</span></div>`).join('')}</div>`;
    if(finance){$('#selected').innerHTML=head+`<p>Outstanding ${money(due)}</p>`+form('cancel',field('reason','Cancellation reason','text','','required'),'Cancel unpaid document');
      bind('cancel',async(b,key)=>{await api(`/orders/${tile.order_id}/cancel`,{reason:b.reason},key);await render();});return;}
    $('#selected').innerHTML=head+`<div class="pay-due"><span>${advance?'Advance to collect':'To collect'}</span><strong id="pay-due"></strong></div><form id="collect"><div class="pay-modes">${[['cash','💵 Cash'],['upi','📱 UPI'],['card','💳 Card'],['bank','🏦 Bank']].map(([k,l])=>`<button type="button" data-mode="${k}">${l}</button>`).join('')}</div>${field('amount','Amount INR','number',due/100,'min="0" step="0.01" required inputmode="decimal"')}<label id="tender-wrap">Cash given by the customer<input id="tender" type="number" min="0" step="1" inputmode="decimal" placeholder="optional"></label><p id="pay-change" class="pay-change"></p><div id="pay-list"></div><button type="button" id="pay-split">Split: add another mode</button><button type="submit" class="primary" id="pay-collect">Collect payment</button></form>`;
    const pays=[],amount=$('#collect [name=amount]'),left=()=>due-pays.reduce((s,p)=>s+p.amountCents,0);let mode='cash';
    function paint(){$('#pay-due').textContent=money(left());document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b.dataset.mode===mode));$('#tender-wrap').classList.toggle('is-hidden',mode!=='cash');
      const given=Number($('#tender').value),a=Number(amount.value);$('#pay-change').textContent=mode==='cash'&&given>0&&a>0&&given>=a?`Change to give: ${money(Math.round((given-a)*100))}`:'';
      $('#pay-list').innerHTML=pays.map((p,i)=>`<div><span>${esc(p.method.toUpperCase())}</span><span>${money(p.amountCents)}</span><button type="button" data-unpay="${i}" aria-label="Remove this payment">×</button></div>`).join('');}
    $('#collect').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.mode){mode=b.dataset.mode;paint();}if(b.dataset.unpay){pays.splice(Number(b.dataset.unpay),1);amount.value=left()/100;paint();}});
    amount.addEventListener('input',paint);$('#tender').addEventListener('input',paint);
    $('#pay-split').onclick=()=>{try{const a=cents(amount.value);if(!a)return;if(a>=left())throw Error('This covers everything due; collect it without a split');pays.push({method:mode,amountCents:a});amount.value=left()/100;$('#tender').value='';mode=mode==='cash'?'upi':'cash';paint();$('#collect').dispatchEvent(new Event('input'));}catch(e){message(e.message,true);}};
    bind('collect',async(b,key)=>{const a=cents(b.amount||0),methods=[...pays,...(a?[{method:mode,amountCents:a}]:[])];if(!methods.length)throw Error('Enter the amount collected');
      if(methods.reduce((s,p)=>s+p.amountCents,0)>due)throw Error(`That is more than the ${money(due)} due`);
      await api(`/orders/${tile.order_id}/collect`,{methods},key);await render();printOrder(await api(`/orders/${tile.order_id}`));});
    paint();
  }

  $('#workspace').insertAdjacentHTML('afterbegin','<button id=reports>Reports and day-end</button>');$('#reports').onclick=reports;
  if(!finance){
    // A cake that weighed less than the advance covered: the difference goes back to the customer.
    const excess=await api(`/excess-advances?outletId=${state.outlet}`);
    if(excess.length){$('.till').insertAdjacentHTML('beforebegin',`<section class="card"><h2>Return extra advance</h2>${excess.map(x=>`<p><strong>${esc(x.number)}</strong> · ${esc(x.customer_label)} · return ${money(x.excess_cents)} <select data-excess-method="${x.order_id}"><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank">Bank</option></select> <button data-excess="${x.order_id}">Returned</button></p>`).join('')}</section>`);
      document.querySelectorAll('[data-excess]').forEach(btn=>btn.onclick=async()=>{try{await api(`/orders/${btn.dataset.excess}/return-excess`,{method:document.querySelector(`[data-excess-method="${btn.dataset.excess}"]`).value});message('Recorded');await render();}catch(e){message(e.message,true);}});}
  }
  if(finance){const discrepancies=await api(`/discrepancies?outletId=${state.outlet}`);$('#workspace').insertAdjacentHTML('beforeend',`<h2>Transfer discrepancy approvals</h2>${discrepancies.map(d=>`<section class="card"><p>Transfer ${esc(d.transfer_id)}<br>Missing/damaged ${Number(d.qty_milli)/1000}<br>${esc(d.reason)}</p>${d.approved_at?'Approved':`<button data-loss="${d.transfer_id}">Approve transit loss</button>`}</section>`).join('')||'<p>No reported discrepancies.</p>'}`);document.querySelectorAll('[data-loss]').forEach(btn=>btn.onclick=async()=>{const reason=prompt('Finance approval evidence / reason');if(!reason)return;try{await api(`/transfers/${btn.dataset.loss}/approve-loss`,{reason});await render();}catch(e){message(e.message,true);}});}

  $('[name=search]').oninput=draw;draw();{const again=tiles.find(t=>t.order_id===state.pick);if(again)choose(again);}bind('refund',async(b,key)=>{await api(`/orders/${b.orderId}/refund`,{amountCents:cents(b.amount),reason:b.reason,method:b.method},key);await render();});

  await providerPanel(finance);
  if(finance)await supplierPayments();
  refresh=setInterval(async()=>{try{state.me=await api('/me');const active=state.me.grants.some(g=>g.role===state.view&&g.outlet_id===state.outlet);if(active&&document.activeElement?.closest('form'))return;await navigate(state.view);}catch(e){message(e.message,true);}},15000);

}

async function providerPanel(finance){
  const qs=new URLSearchParams({outletId:state.outlet,role:finance?'finance':'cashier'}),config=await api('/payment-provider?'+qs);if(!config.enabled)return;
  const rows=await api('/payment-intents?'+qs);
  $('#workspace').insertAdjacentHTML('beforeend',`<section class="card"><h2>Online payment reconciliation</h2><p>Use the verified payment action after the provider confirms capture. Do not collect the same amount again through another mode.</p>${finance?form('provider-recover',field('intentId','Uncertain attempt reference','text','','required')+field('providerOrderId','Provider order reference','text','','required')+field('reason','Recovery evidence','text','','required'),'Verify and recover attempt'):form('provider-start',field('orderId','Order reference','text','','required')+field('amount','Collect online INR','number','','min="1" step="0.01" required'),'Prepare online payment')}<div>${rows.map(r=>`<article class="card"><strong>${esc(r.document_number)}</strong><p>${money(r.amount_cents)} · ${esc(r.state)}<br>Attempt ${esc(r.id)}</p>${r.last_error?`<p>${esc(r.last_error)}</p>`:''}${!finance&&r.state==='ready'?`<button data-checkout="${r.id}">Open customer payment</button>`:''}${!finance&&r.state==='captured'?`<button data-provider-collect="${r.id}">Save verified collection</button>`:''}</article>`).join('')}</div></section>`);
  bind('provider-start',async(b,k)=>{await api(`/orders/${b.orderId}/payment-intents`,{amountCents:cents(b.amount)},k);await render();});
  bind('provider-recover',async(b,k)=>{await api(`/payment-intents/${b.intentId}/recover`,b,k);await render();});
  document.querySelectorAll('[data-provider-collect]').forEach(btn=>btn.onclick=async()=>{try{await api(`/payment-intents/${btn.dataset.providerCollect}/collect`,{});await render();}catch(e){message(e.message,true);}});
  document.querySelectorAll('[data-checkout]').forEach(btn=>btn.onclick=async()=>{try{
    if(!window.Razorpay)await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='https://checkout.razorpay.com/v1/checkout.js';script.onload=resolve;script.onerror=()=>reject(Error('Could not load the payment provider'));document.head.append(script);});
    const attempt=rows.find(r=>r.id===btn.dataset.checkout);
    const checkout=new window.Razorpay({key:config.keyId,order_id:attempt.provider_order_id,amount:Number(attempt.amount_cents),currency:'INR',name:'Cake Guru',description:attempt.document_number,handler:async result=>{try{await api(`/payment-intents/${attempt.id}/verify`,{paymentId:result.razorpay_payment_id,signature:result.razorpay_signature});message('Payment verified. Wait for reconciliation, then save the verified collection.');await render();}catch(e){message(e.message,true);}}});checkout.open();
  }catch(e){message(e.message,true);}});
}
// One layout for the on-screen report, the X report (mid-day, closes nothing) and the Z report (the submitted day).
// Cake advances are shown apart from sales: a cake counts as a sale only on the day its bill is issued.
function reportHtml(r,title,extra=''){
  const modes=rows=>rows?.length?rows.map(x=>`<tr><td>${esc(x.method)}</td><td>${money(x.amount_cents)}</td></tr>`).join(''):'<tr><td colspan="2">None</td></tr>';
  const sales=r.sales||{count:r.invoices.count,amount_cents:r.invoices.total_cents};
  return `<h2>${title}</h2>${extra}<h3>Sales (bills issued)</h3><p>Bills ${esc(r.invoices.count)} · ${money(r.invoices.total_cents)} (GST ${money(r.invoices.tax_cents)})<br>Cancelled ${esc(r.cancellations.count)} · ${money(r.cancellations.amount_cents)}<br><b>Net sales ${money(sales.amount_cents)}</b></p>
    <h3>Cake advances (not sales)</h3><table>${modes(r.advances)}</table><p><b>Advances received ${money(r.advanceTotalCents||0)}</b><br>Advances adjusted in today's cake bills ${money(r.advancesAdjusted?.amount_cents||0)} (${esc(r.advancesAdjusted?.count||0)} cakes)<br>Advances refunded ${money(r.advanceRefunds?.amount_cents||0)}</p>
    <h3>All money received, by mode</h3><table>${modes(r.receipts)}</table>${r.advances?`<p>Of this, on bills ${money(r.collectionsOnBillsCents)} · cake advances ${money(r.advanceTotalCents)}</p>`:''}
    <h3>Refunds by mode</h3><table>${modes(r.refunds)}</table>
    <p>Unpaid bills (all dates): ${esc(r.unpaid.count)} · ${money(r.unpaid.amount_cents)}${r.heldBills?`<br>Held bills still open: ${esc(r.heldBills)}`:''}</p>
    ${r.stockDifferences?.length?`<h3>Stock count differences</h3><table>${r.stockDifferences.map(x=>`<tr><td>${esc(x.day)} ${esc(x.name)}</td><td>${Number(x.difference_milli)>0?'+':''}${Number(x.difference_milli)/1000} ${esc(x.unit)} (system ${Number(x.system_milli)/1000}, counted ${Number(x.counted_milli)/1000})</td></tr>`).join('')}</table>`:''}`;
}
async function reports(){

  clearTimeout(refresh);const finance=state.view==='finance',cashier=state.view==='cashier';

  $('#workspace').innerHTML=`<h1>Outlet reports and day-end</h1><p>Amounts use India calendar dates. Unpaid invoices remain available for collection. Reopening and final approval require Finance.</p>${form('report-filter',field('from','From','date',localDate(),'required')+field('to','To','date',localDate(),'required'),'View report')}<section id="report-result"></section><section id="day-result"></section>${cashier?`<section class="card"><h2>Cash drawer</h2>${form('day-open',field('day','Business date','date',localDate(),'required')+field('opening','Opening cash INR','number','0','min="0" step="0.01" required'),'Set opening float')}${form('day-submit',field('day','Business date','date',localDate(),'required')+field('counted','Physically counted cash INR','number','','min="0" step="0.01" required')+field('reason','Difference explanation / note'),'Submit day for Finance')}</section>`:''}${finance?`<section class="card"><h2>Finance review</h2>${form('day-finance',field('day','Business date','date',localDate(),'required')+select('action','Action',[['approve','Approve submitted count'],['reopen','Reopen for late entries']])+field('reason','Approval / reopening reason','text','','required'))}</section>`:''}`;

  async function load(b){

    const result=await api('/reports?'+new URLSearchParams({outletId:state.outlet,from:b.from,to:b.to}));

    const days=await api('/business-days?'+new URLSearchParams({outletId:state.outlet,day:b.to}));

    $('#report-result').innerHTML=`<section class="card">${reportHtml(result,`${esc(b.from)} to ${esc(b.to)}`)}<button id="print-report">Print report</button> <button id="x-report">Print X report (now)</button></section>`;
    $('#x-report').onclick=async()=>{try{const day=localDate(),now=await api('/reports?'+new URLSearchParams({outletId:state.outlet,from:day,to:day}));print(reportHtml(now,`X REPORT · ${esc(day)}`,`<p>${esc(state.outlets.find(o=>o.id===state.outlet)?.name||'')} · printed ${esc(new Date().toLocaleTimeString('en-IN'))}<br>Mid-day report: the day is not closed.</p>`));}catch(e){message(e.message,true);}};

    $('#print-report').onclick=()=>print($('#report-result').innerHTML.replace(/<button[^>]*>.*?<\/button>/g,''));

    $('#day-result').innerHTML=`<h2>Reconciliation history</h2>${days.map(d=>`<section class="card"><strong>${esc(d.day)} · ${esc(d.state)} · revision ${d.revision}</strong><p>Opening ${money(d.opening_cents)} · expected ${d.snapshot?money(d.snapshot.expectedCashCents):'Not submitted'} · counted ${d.counted_cents===null?'Not submitted':money(d.counted_cents)} · difference ${d.snapshot?money(d.snapshot.differenceCents):'—'}</p><p>${esc(d.reason)}</p>${d.snapshot?`<button data-z="${esc(d.day)}">Print Z report</button>`:''}</section>`).join('')||'<p>No drawer submissions.</p>'}`;
    document.querySelectorAll('[data-z]').forEach(btn=>btn.onclick=()=>{const d=days.find(x=>x.day===btn.dataset.z),z=d.snapshot;print(reportHtml(z,`Z REPORT · ${esc(d.day)}`,`<p>${esc(state.outlets.find(o=>o.id===state.outlet)?.name||'')} · revision ${d.revision} · ${esc(d.state)}</p><p>Opening cash ${money(d.opening_cents)} · expected in drawer ${money(z.expectedCashCents)} · counted ${money(d.counted_cents)} · difference ${money(z.differenceCents)}<br><small>Cash in the drawer includes cake advances taken in cash.</small></p>`));});

  }

  bind('report-filter',load);bind('day-open',async(b,k)=>{await api('/business-days',{outletId:state.outlet,day:b.day,action:'open',openingCents:cents(b.opening)},k);await load({from:b.day,to:b.day});});

  bind('day-submit',async(b,k)=>{await api('/business-days',{outletId:state.outlet,day:b.day,action:'submit',countedCents:cents(b.counted),reason:b.reason},k);await load({from:b.day,to:b.day});});

  bind('day-finance',async(b,k)=>{await api('/business-days',{outletId:state.outlet,...b},k);await load({from:b.day,to:b.day});});
  if(finance||state.me.user.is_admin){
    $('#workspace').insertAdjacentHTML('beforeend','<section class="card"><h2>Invoice exports</h2><p>CSV money columns use integer paise. Exports are built by the background worker.</p><button id="export-request">Export selected date range</button><button id="export-refresh">Refresh exports</button><div id="export-list"></div></section>');
    async function exports(){const rows=await api(`/exports?outletId=${state.outlet}`);$('#export-list').innerHTML=rows.map(r=>`<p>${esc(r.from_day)} to ${esc(r.to_day)} · ${esc(r.state)} ${r.state==='ready'?`<a href="${WORKFLOW_ROOT}/api/exports/${r.id}/download">Download CSV</a>`:esc(r.error||'')}</p>`).join('')||'<p>No exports.</p>';}
    $('#export-request').onclick=async()=>{try{await api('/exports',{outletId:state.outlet,from:$('#report-filter [name=from]').value,to:$('#report-filter [name=to]').value});await exports();}catch(e){message(e.message,true);}};
    $('#export-refresh').onclick=()=>exports().catch(e=>message(e.message,true));await exports();
  }

  await load({from:localDate(),to:localDate()});

}

async function icing(){

  $('#workspace').innerHTML=`<h1>Icing work queue</h1>${form('filter',field('preparationDate','Preparation date','date')+field('deliveryDate','Delivery date','date'),'Filter')}<div id="tasks" class="grid"></div>`;

  async function load(b={}){const qs=new URLSearchParams({outletId:state.outlet,...b}),tasks=await api('/icing?'+qs);$('#tasks').innerHTML=tasks.map(t=>`<article class="card"><strong>${t.lines.map(l=>`${esc(l.name)} · ${qty(l.qtyMilli,l.unit)}`).join('<br>')||'Cake'}</strong><p class="muted">${esc(t.number||'')}${t.number?' · ':''}for ${esc(t.shop)}</p><p>Prepare ${esc(t.preparation_date?.slice(0,10))} · deliver ${esc(t.delivery_date?.slice(0,10))}${t.details.deliveryTime?' at '+esc(t.details.deliveryTime):''}</p>${[['flavour','Flavour'],['shape','Shape'],['icing','Finish'],['cakeMessage','Message on cake'],['instructions','Chef instructions']].filter(([k])=>t.details[k]).map(([k,l])=>`<p><b>${l}:</b> ${k==='cakeMessage'?`“${esc(t.details[k])}”`:esc(t.details[k])}</p>`).join('')}<p><b>${{waiting:'Not started',inprogress:'In progress',prepared:'Prepared'}[t.preparation_state]||esc(t.preparation_state)}</b></p>${t.preparation_state==='prepared'?'':`<button data-task="${t.id}" data-state="${t.preparation_state==='waiting'?'inprogress':'prepared'}">${t.preparation_state==='waiting'?'Start':'Mark prepared'}</button>`}</article>`).join('')||'<p>No work for these dates.</p>';document.querySelectorAll('[data-task]').forEach(btn=>btn.onclick=async()=>{try{await api(`/icing/${btn.dataset.task}/state`,{state:btn.dataset.state});await load(b);}catch(e){message(e.message,true);}});}bind('filter',load);await load();

}

function recipeEditor(){
  $('#workspace').insertAdjacentHTML('beforeend',`<section class="card"><h2>Manufacturing recipe</h2><p>Quantities are consumed for each finished unit, or each kilogram for weight-priced products.</p>${form('recipe',select('productId','Finished product',state.products.filter(p=>!p.is_ingredient).map(p=>[p.id,p.name]))+'<div id="recipe-components"></div><button type="button" id="recipe-add">Add ingredient</button>','Save recipe version')}</section>`);
  function ingredientRow(){const div=document.createElement('fieldset');div.className='recipe-row';div.innerHTML=select('ingredient','Ingredient',state.products.filter(p=>p.is_ingredient).map(p=>[p.id,`${p.name} (${p.unit})`]))+field('quantity','Quantity per finished unit/kg','number','','min="0.001" step="0.001" required')+'<button type="button">Remove</button>';div.querySelector('button').onclick=()=>div.remove();$('#recipe-components').append(div);}
  $('#recipe-add').onclick=ingredientRow;ingredientRow();bind('recipe',async(b,k)=>{const components=Array.from(document.querySelectorAll('.recipe-row'),r=>({productId:r.querySelector('select').value,qtyMilli:milli(r.querySelector('input').value)}));await api('/recipes',{productId:b.productId,components,outletId:state.outlet},k);});

}

// Day-end stock count: the supervisor enters what is physically on the shelf for every stock-tracked item.
async function stockCountCard(){
  const sheet=await api(`/stock-count?outletId=${state.outlet}`);
  if(!sheet.items.length){$('#workspace').insertAdjacentHTML('beforeend','<section class="card"><h2>Day-end stock count</h2><p>No items are stock-tracked here, so there is nothing to count.</p></section>');return;}
  const qty=m=>m===null||m===undefined?'':Number(m)/1000;
  $('#workspace').insertAdjacentHTML('beforeend',`<section class="card"><h2>Day-end stock count · ${esc(sheet.day)}</h2><p>${sheet.countedAt?`Counted at ${esc(new Date(sheet.countedAt).toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit'}))}. You can count again until the day is closed.`:'Count what is physically on the shelf at close. The cashier cannot close the day until this is done.'}</p>${sheet.state!=='open'?'<p>The day is closed.</p>':form('stock-count',`<table><tr><th>Item</th><th>System</th><th>Counted</th></tr>${sheet.items.map(i=>`<tr><td>${esc(i.name)}</td><td>${qty(i.system_milli)} ${esc(i.unit)}</td><td><input name="${i.id}" type="number" min="0" step="${i.unit==='each'?1:0.001}" value="${qty(i.counted_milli)}" required aria-label="${esc(i.name)} counted"></td></tr>`).join('')}</table>`,'Save stock count')}</section>`);
  bind('stock-count',async(b,k)=>{const items=sheet.items.map(i=>({productId:i.id,countedMilli:Math.round(Number(b[i.id])*1000)}));const r=await api('/stock-count',{outletId:state.outlet,day:sheet.day,items},k);message(r.differences.length?`Stock saved: ${r.differences.length} item(s) differed from the system`:'Stock saved: everything matched');await render();});
}
async function operations(){

  const result=await api(`/operations?outletId=${state.outlet}`),production=['production','production_manager'].includes(state.view);

  $('#workspace').innerHTML=`<h1>${production?'Production and dispatch':'Outlet receipt and wastage'}</h1><div class="grid">${production?`<section class="card"><h2>Post production</h2>${form('production',productSelect()+field('quantity','Quantity / kg','number','','min="0.001" step="0.001" required')+field('madeOn','Made on','date',localDate(),'required')+field('expiresOn','Expires on','date',localDate(),'required'))}</section><section class="card"><h2>Dispatch</h2>${form('dispatch',productSelect()+select('toOutlet','Destination shop',state.outlets.filter(o=>o.kind==='shop'&&o.id!==state.outlet).map(o=>[o.id,o.name]))+field('quantity','Quantity / kg','number','','min="0.001" step="0.001" required'))}</section>`:`<section class="card"><h2>Record approved wastage</h2>${form('waste',productSelect()+field('quantity','Quantity / kg','number','','min="0.001" step="0.001" required')+field('reason','Reason','text','','required'))}</section>`}</div><h2>Transfers</h2><div class="grid">${result.transfers.map(t=>`<article class="card"><strong>${esc(state.products.find(p=>p.id===t.product_id)?.name)}</strong><p>Transfer ${esc(t.id)}</p><p>Sent ${Number(t.sent_milli)/1000} · accepted ${Number(t.received_milli)/1000} | approved transit loss ${Number(t.lost_milli||0)/1000} · ${esc(t.state)}</p>${t.to_outlet===state.outlet&&t.state!=='received'?`<button data-receive="${t.id}">Accept counted quantity</button>`:''}</article>`).join('')}</div><h2>Production labels</h2><div class="grid">${result.batches.map(b=>`<article class="card"><strong>${esc(state.products.find(p=>p.id===b.product_id)?.name)}</strong><p>Batch ${esc(b.id)}</p><p>${Number(b.qty_milli)/1000} · ${esc(b.expires_on.slice(0,10))}</p><button data-label="${b.id}">Print label</button></article>`).join('')}</div><h2>Wastage slips</h2><div class="grid">${result.waste.map(w=>`<article class="card"><strong>${esc(state.products.find(p=>p.id===w.product_id)?.name)}</strong><p>Slip ${esc(w.id)}</p><p>${Number(w.qty_milli)/1000} · ${esc(w.reason)}</p><button data-waste-print="${w.id}">Print slip</button></article>`).join('')}</div>`;

  if(!production)await stockCountCard();
  if(!production){$('#workspace').insertAdjacentHTML('beforeend',`<h2>Cakes awaiting physical acceptance</h2>${result.cakes.map(o=>`<article class=card><p>${esc(o.id)} · ${esc(o.preparation_state)} · ${esc(o.delivery_date)}</p>${o.arrived_at?'Physically received':o.preparation_state==='prepared'?`<button data-arrival="${o.id}">Confirm physically received</button>`:'Awaiting preparation'}</article>`).join('')}`);document.querySelectorAll('[data-arrival]').forEach(btn=>btn.onclick=async()=>{try{await api(`/orders/${btn.dataset.arrival}/arrival`,{physicallyVerified:true});await render();}catch(e){message(e.message,true);}});}

  if(production){
    if(state.me.restrictProduction)recipeEditor();
    if(!state.me.restrictProduction){
    $('#workspace').insertAdjacentHTML('beforeend',`<section class="card"><h2>Receive raw ingredients</h2>${form('ingredient-receipt',select('productId','Ingredient',state.products.filter(p=>p.is_ingredient).map(p=>[p.id,`${p.name} (${p.unit})`]))+field('quantity','Physically received quantity / kg','number','','min="0.001" step="0.001" required')+field('expiresOn','Expiry','date',localDate(),'required')+field('supplierReference','Supplier document/reference','text','','required'))}</section>`);
    bind('ingredient-receipt',async(b,k)=>{await api('/ingredients/receipts',{outletId:state.outlet,productId:b.productId,qtyMilli:milli(b.quantity),expiresOn:b.expiresOn,supplierReference:b.supplierReference},k);await render();});
    }
    $('#dispatch').insertAdjacentHTML('beforeend','<div id="dispatch-items"></div><button type="button" id="dispatch-add">Add product</button>');$('#dispatch-add').onclick=()=>{if(document.querySelectorAll('.dispatch-item').length>=49)return;const div=document.createElement('fieldset');div.className='dispatch-item';div.innerHTML=productSelect()+field('quantity','Quantity / kg','number','1','min="0.001" step="0.001" required')+'<button type="button">Remove</button>';div.querySelector('button').onclick=()=>div.remove();$('#dispatch-items').append(div);};
  }else{
    $('#workspace').insertAdjacentHTML('beforeend',`<section class="card"><h2>Report transfer discrepancy</h2>${form('transfer-discrepancy',field('transferId','Transfer reference','text','','required')+field('quantity','Missing/damaged quantity / kg','number','','min="0.001" step="0.001" required')+field('reason','Physical count discrepancy','text','','required'),'Send for Finance approval')}</section>`);
    bind('transfer-discrepancy',async(b,k)=>{await api(`/transfers/${b.transferId}/discrepancy`,{qtyMilli:milli(b.quantity),reason:b.reason},k);await render();});
  }
  bind('production',async(b,k)=>{await api('/production',{outletId:state.outlet,productId:b.productId,qtyMilli:milli(b.quantity),madeOn:b.madeOn,expiresOn:b.expiresOn},k);await render();});bind('dispatch',async(b,k)=>{const items=[{productId:$('#dispatch > label [name=productId]').value,qtyMilli:milli($('#dispatch > label [name=quantity]').value)},...Array.from(document.querySelectorAll('.dispatch-item'),r=>({productId:r.querySelector('select').value,qtyMilli:milli(r.querySelector('input').value)}))];await api('/dispatches',{outletId:state.outlet,toOutlet:b.toOutlet,items},k);await render();});bind('waste',async(b,k)=>{await api('/wastage',{outletId:state.outlet,productId:b.productId,qtyMilli:milli(b.quantity),reason:b.reason},k);await render();});

  document.querySelectorAll('[data-receive]').forEach(btn=>btn.onclick=async()=>{const q=prompt('Newly physically accepted quantity / kg');if(q===null)return;try{await api(`/transfers/${btn.dataset.receive}/receive`,{qtyMilli:milli(q)});await render();}catch(e){message(e.message,true);}});

  document.querySelectorAll('[data-label]').forEach(btn=>btn.onclick=()=>{const b=result.batches.find(b=>b.id===btn.dataset.label),p=state.products.find(p=>p.id===b.product_id);print(`<h1>${esc(p?.name)}</h1><p>Batch ${esc(b.id)}<br>Made ${esc(b.made_on.slice(0,10))}<br>Expiry ${esc(b.expires_on.slice(0,10))}<br>Quantity ${Number(b.qty_milli)/1000} ${esc(p?.unit)}</p>`);});

  document.querySelectorAll('[data-waste-print]').forEach(btn=>btn.onclick=()=>{const w=result.waste.find(w=>w.id===btn.dataset.wastePrint);print(`<h1>Wastage slip</h1><p>${esc(w.id)}<br>Quantity ${Number(w.qty_milli)/1000}<br>Reason ${esc(w.reason)}</p>`);});

  if(production)for(const w of result.waste.filter(w=>!w.acknowledged_at)){

    $('#workspace').insertAdjacentHTML('beforeend',`<button data-ack="${w.id}">Acknowledge waste ${esc(w.id)}</button>`);

  }

  document.querySelectorAll('[data-ack]').forEach(btn=>btn.onclick=async()=>{try{await api(`/wastage/${btn.dataset.ack}/acknowledge`,{outletId:state.outlet});await render();}catch(e){message(e.message,true);}});

}

async function privacyDesk(){

  clearTimeout(refresh);

  const admin=state.me.user.is_admin,requests=await api('/privacy/requests'+(admin?'':`?outletId=${state.outlet}`));

  $('#workspace').innerHTML=`<h1>Privacy desk</h1><p>Record verification and decisions. This workspace does not certify DPDP compliance. Do not place identity-document copies or unnecessary personal data in case notes.</p><p><a href="/privacy.html" target="_blank" rel="noopener">Published privacy notices</a></p><div class="grid">

    <section class="card"><h2>Register a request</h2>${form('privacy-request',field('orderId','Order reference','text','',admin?'':'required')+select('kind','Request type',['access','correction','erasure','grievance','nomination'].map(k=>[k,k]))+field('summary','Brief request summary','text','','required maxlength="2000"'),'Register request')}</section>

    ${admin?`<section class="card"><h2>Publish reviewed notice</h2>${form('notice',field('version','Unique version','text','','required')+field('language','Language code','text','en','required')+field('title','Notice title','text','','required')+field('contact','Business privacy contact','text','','required')+field('categories','Data categories, comma separated','text','','required')+select('purpose','Purpose',[['order_updates','Optional order updates'],['marketing','Optional marketing'],['fulfillment','Order fulfillment'],['employment','Employment']])+'<label>Notice content: purposes, data, rights, withdrawal and contact<textarea name="body" maxlength="20000" rows="8" required></textarea></label><label><span><input type="checkbox" name="reviewed" required> Authorized owner has reviewed this text and its legal basis</span></label>','Publish version')}</section>

    <section class="card"><h2>Approve retention policy</h2><p>Legal/finance review must precede approval. A minimum is not permission to retain everything indefinitely.</p>${form('retention',select('recordClass','Record class',['order','notification','command_cache','security'].map(k=>[k,k]))+field('minimumDays','Minimum days','number','365','min="365" max="36500" required')+field('purpose','Reviewed statutory basis/purpose','text','','required maxlength="2000"')+'<label><span><input name="reviewed" type="checkbox" required> Retention and legal-hold requirements reviewed</span></label>','Approve policy')}</section>`:''}

    <section class="card"><h2>Place a reviewed legal hold</h2>${form('hold',field('orderId','Order reference','text','','required')+field('reason','Reason','text','','required')+field('expiresAt','Review/expiry time','datetime-local','','required'),'Record hold')}</section></div>

    <h2>Cases</h2><div class="grid">${requests.map(r=>`<article class="card"><strong>${esc(r.kind)} · ${esc(r.state)}</strong><p>Case ${esc(r.id)}<br>Order ${esc(r.order_id||'Not specified')}<br>Due ${esc(new Date(r.due_at).toLocaleDateString())}</p><p>${esc(r.summary)}</p>${!['completed','rejected'].includes(r.state)?`${!r.verified_by?`<button data-verify="${r.id}">Record identity verification</button>`:''}<button data-resolve="${r.id}">Record resolution / hold</button>`:''}${r.kind==='access'&&r.verified_by?`<button data-preview="${r.id}">Officer preview</button>`:''}</article>`).join('')||'<p>No requests.</p>'}</div><section id="privacy-preview"></section>`;

  bind('privacy-request',async(b,k)=>{if(!b.orderId)delete b.orderId;await api('/privacy/requests',b,k);await privacyDesk();});

  bind('notice',async(b,k)=>{await api('/privacy/notices',{version:b.version,language:b.language,title:b.title,body:b.body,contact:b.contact,categories:b.categories.split(',').map(s=>s.trim()).filter(Boolean),purposes:[b.purpose],confirmReviewed:b.reviewed==='on'},k);state.notices=await (await fetch(WORKFLOW_ROOT+'/privacy/notices')).json();await privacyDesk();});

  bind('retention',async(b,k)=>{await api('/privacy/retention',{recordClass:b.recordClass,minimumDays:Number(b.minimumDays),purpose:b.purpose,confirmLegalReview:b.reviewed==='on'},k);await privacyDesk();});
  if(admin){$('#workspace').insertAdjacentHTML('beforeend',`<section class="card"><h2>Retention processing</h2><p>Each batch retires up to 500 eligible notification payloads and cached responses under approved policies. Legal holds are respected. Financial records and request deduplication keys remain.</p>${form('retention-run',select('action','Action',[['preview','Preview eligible batch'],['execute','Execute reviewed batch']])+'<label><span><input type="checkbox" name="reviewed"> Reviewed policies and active legal holds</span></label>','Process retention batch')}<pre id="retention-result"></pre></section>`);bind('retention-run',async(b,k)=>{const result=await api('/privacy/retention-run',{action:b.action,confirmReviewed:b.reviewed==='on'},k);$('#retention-result').textContent=JSON.stringify(result,null,2);});}

  bind('hold',async(b,k)=>{await api('/privacy/holds',{orderId:b.orderId,reason:b.reason,expiresAt:new Date(b.expiresAt).toISOString()},k);await privacyDesk();});

  $('#workspace').insertAdjacentHTML('beforeend',`<div class="grid"><section class="card"><h2>Verified correction</h2>${form('privacy-correct',field('requestId','Verified correction case reference','text','','required')+field('customerLabel','Corrected customer reference (if changed)')+field('customerPhone','Corrected phone with country code (if changed)','tel')+field('reason','Verification and correction evidence','text','','required'),'Apply correction')}</section><section class="card"><h2>Reviewed erasure</h2><p>Requires a completed/cancelled order, expired approved retention and no active hold or other unresolved case. Financial records remain.</p>${form('privacy-erase',field('requestId','Verified erasure case reference','text','','required')+field('reason','Reviewed erasure decision','text','','required')+'<label><span><input name="reviewed" type="checkbox" required> Retention, scope and legal obligations reviewed</span></label>','Erase eligible optional content')}</section><section class="card"><h2>Record privacy incident</h2>${form('incident',field('summary','Incident summary (avoid unnecessary personal data)','text','','required')+field('detectedAt','Detected at','datetime-local','','required'),'Register incident')}</section><section class="card"><h2>Incident response evidence</h2>${form('incident-event',field('incidentId','Incident reference','text','','required')+select('action','Action',['assessment','containment','board_notification','customer_notification','resolution'].map(k=>[k,k]))+field('evidence','Evidence / external notification reference','text','','required maxlength="4000"'),'Record evidence')}<p>Notification actions record evidence only. They do not send messages to regulators or customers.</p></section></div><section id="incident-history"></section>`);

  bind('privacy-correct',async(b,k)=>{await api(`/privacy/requests/${b.requestId}/correct`,b,k);await privacyDesk();});

  bind('privacy-erase',async(b,k)=>{await api(`/privacy/requests/${b.requestId}/erase`,{reason:b.reason,confirmReviewed:b.reviewed==='on'},k);await privacyDesk();});

  bind('incident',async(b,k)=>{await api('/privacy/incidents',{...b,detectedAt:new Date(b.detectedAt).toISOString(),...(admin?{}:{outletId:state.outlet})},k);await privacyDesk();});

  bind('incident-event',async(b,k)=>{await api(`/privacy/incidents/${b.incidentId}/events`,b,k);await privacyDesk();});

  const incidents=await api('/privacy/incidents'+(admin?'':`?outletId=${state.outlet}`));
  if(admin){const jobs=await api('/notifications');$('#workspace').insertAdjacentHTML('beforeend',`<h2>Customer notification history</h2><p>Provider accepted and customer delivered are separate states. Uncertain send outcomes are never retried automatically.</p>${jobs.map(j=>`<section class="card"><p>${esc(j.id)}<br>${esc(j.state)} · attempts ${j.attempts}<br>${esc(j.last_error||'')}</p>${j.state==='failed'?`<button data-notification-retry="${j.id}">Request reviewed retry</button>`:''}</section>`).join('')}`);document.querySelectorAll('[data-notification-retry]').forEach(btn=>btn.onclick=async()=>{const reason=prompt('Reviewed provider rejection/delivery failure and reason to retry');if(!reason)return;try{await api(`/notifications/${btn.dataset.notificationRetry}/retry`,{reason});await privacyDesk();}catch(e){message(e.message,true);}});}

  $('#incident-history').innerHTML=`<h2>Incident response history</h2><p>Follow-up time is an internal reminder; the privacy officer must assess applicable notification deadlines.</p>${incidents.map(i=>`<section class="card"><strong>${esc(i.id)} · ${esc(i.state)}</strong><p>${esc(i.summary)}<br>Detected ${esc(new Date(i.detected_at).toLocaleString())}<br>Internal follow-up ${esc(new Date(i.internal_followup_due).toLocaleString())}</p>${i.events.map(e=>`<p>${esc(e.action)} · ${esc(e.evidence)} · ${esc(new Date(e.created_at).toLocaleString())}</p>`).join('')}</section>`).join('')}`;

  document.querySelectorAll('[data-verify]').forEach(btn=>btn.onclick=async()=>{const method=prompt('Verification completed outside this tool? Enter existing-contact-verified, in-person-record-match, or authorized-guardian-verified. Do not enter ID numbers.');if(!method)return;try{await api(`/privacy/requests/${btn.dataset.verify}/actions`,{action:'verify',verificationMethod:method});await privacyDesk();}catch(e){message(e.message,true);}});

  document.querySelectorAll('[data-resolve]').forEach(btn=>btn.onclick=async()=>{const action=prompt('Action: complete, hold, or reject');if(!action)return;const resolution=prompt('Decision and completion evidence (no unnecessary personal data)');if(!resolution)return;try{await api(`/privacy/requests/${btn.dataset.resolve}/actions`,{action,resolution});await privacyDesk();}catch(e){message(e.message,true);}});

  document.querySelectorAll('[data-preview]').forEach(btn=>btn.onclick=async()=>{try{const response=await api(`/privacy/requests/${btn.dataset.preview}/preview`);$('#privacy-preview').innerHTML=`<h2>Officer preview — review/redact before any customer disclosure</h2><pre>${esc(JSON.stringify(response,null,2))}</pre>`;}catch(e){message(e.message,true);}});

}

boot();

