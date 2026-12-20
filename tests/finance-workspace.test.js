import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import XLSX from 'xlsx';
import { addPlan, line as planLine } from './helpers/budget-plan.js';
import {activeCommitmentPlan} from '../public/finance-commitments-model.js';
import { emptyWorkspace, applyMaster, vendorPosition, freeCash, activeFrom, defaultWorkingDate } from '../public/finance-workspace-model.js';
import { PEOPLE, addRecord } from '../public/finance-prototype-model.js';
import { dashboardActivity, ownerSnapshot } from '../public/finance-monthly-model.js';
import { initializeWorkspace } from '../server/features/finance/service.js';
import { registerFinanceWorkspace } from '../server/features/finance/routes.js';

const vendor = { id:'v',name:'Test supplier',opening:0,openingConfirmed:true,openingDate:'2026-01-01',openingDueDate:'2026-01-01',outlet:'Central kitchen',creditLimit:50000,creditDays:15,budget:100000 };
test('R89 working date follows the latest recorded activity in the reporting month',()=>{
  const state = emptyWorkspace('2026-10-01');
  state.sales = [{ date:'2026-10-03' }, { date:'2026-11-02' }];
  state.expenseDues = [{ date:'2026-10-24', dueDate:'2026-10-31' }];
  state.activity = [{ date:'2026-10-31' }];
  state.cashBalances = [{ month:'2026-10', asOf:'2026-10-31', actualCash:null, actualBank:null }];
  assert.equal(defaultWorkingDate(state,'2026-10','2026-11-06'),'2026-10-24');
  state.dayBooks = [{ month:'2026-10', sales:[{ date:'2026-10-31' }], observations:[] }];
  assert.equal(defaultWorkingDate(state,'2026-10','2026-11-06'),'2026-10-31');
  state.payroll = [{ date:'2026-11-30' }];
  assert.equal(defaultWorkingDate(state,'2026-11','2026-11-06'),'2026-11-02');
  assert.equal(defaultWorkingDate(emptyWorkspace('2026-10-01'),'2026-11','2026-11-06'),'2026-11-01');
  assert.equal(defaultWorkingDate(state,'2026-12','2026-11-06'),'2026-11-06');
});
function stateWithBills() {
  const s=emptyWorkspace('2026-10-01');s.startDate='2026-01-01';s.vendors=[{...vendor}];
  s.purchases=[{id:'old',vendor:'v',date:'2026-01-01',dueDate:'2026-01-16',amount:30000,outlet:'Central kitchen',reviewed:true},{id:'new',vendor:'v',date:'2026-01-20',dueDate:'2026-02-04',amount:60000,outlet:'Central kitchen',reviewed:true}];
  return s;
}
test('R87 free cash reserves matured bills or credit-limit excess once per supplier',()=>{
  const s=stateWithBills();
  let p=vendorPosition(s,s.vendors[0],'2026-01-31');
  assert.deepEqual([p.outstanding,p.matured,p.excess,p.required],[90000,30000,40000,40000]);
  s.cashBalances=[{month:'2026-01',openingCash:20000,openingBank:180000,actualCash:20000,actualBank:180000,asOf:'2026-01-31'}];
  assert.equal(freeCash(s,'2026-01').free,160000);
  s.vendors[0].creditLimit=100000;
  assert.equal(freeCash(s,'2026-01').free,170000);
  s.payments.push({id:'pay',vendor:'v',date:'2026-01-22',amount:20000,outlet:'Central kitchen'});
  p=vendorPosition(s,s.vendors[0],'2026-01-31');
  assert.deepEqual([p.outstanding,p.matured,p.required],[70000,10000,10000]);
  assert.equal(freeCash(s,'2026-01').free,190000);
});
test('R87 bills mature on due date, never early; opening advances do not offset other suppliers',()=>{
  const s=stateWithBills();
  assert.equal(vendorPosition(s,s.vendors[0],'2026-01-15').matured,0);
  assert.equal(vendorPosition(s,s.vendors[0],'2026-01-16').matured,30000);
  s.vendors.push({...vendor,id:'advance',name:'Advance supplier',opening:-50000});
  s.cashBalances=[{month:'2026-01',openingCash:0,openingBank:100000,actualCash:0,actualBank:100000,asOf:'2026-01-31'}];
  assert.equal(freeCash(s,'2026-01').supplierNeed,40000);
  assert.equal(freeCash(s,'2026-01').free,60000);
  s.payments.push({vendor:'v',date:'2026-02-01',amount:30000});
  assert.equal(freeCash(s,'2026-01').supplierNeed,40000);
});
test('R87 missing balance or credit details cannot silently produce a healthy free-cash number',()=>{
  const s=stateWithBills();assert.equal(freeCash(s,'2026-01').free,null);
  s.cashBalances=[{month:'2026-01',openingCash:0,openingBank:100000,actualCash:0,actualBank:0,asOf:'2026-01-31'}];
  assert.equal(freeCash(s,'2026-01').free,-40000);
  s.vendors[0].creditLimit=null;assert.equal(freeCash(s,'2026-01').free,null);
  s.vendors[0].creditLimit=0;s.vendors[0].openingConfirmed=false;assert.equal(freeCash(s,'2026-01').free,null);
});
test('R88 six-month active window includes current month and preserves older history',()=>{
  assert.equal(activeFrom('2026-11-05'),'2026-06-01');
  assert.equal(activeFrom('2026-01-10'),'2025-08-01');
  const s=stateWithBills();
  const before=structuredClone(s.purchases);
  applyMaster(s,PEOPLE.finance,'receipt',{date:'2026-02-01',outlet:'Central kitchen',amount:100,mode:'Bank',description:'Current receipt',reference:'R-1'});
  assert.deepEqual(s.purchases,before);
  assert.equal(vendorPosition(s,s.vendors[0],'2026-01-31').outstanding,90000);
});
test('R87 bill maturity comes from master credit days, not a forged client due date',()=>{
  const s=emptyWorkspace('2026-10-01');s.startDate='2025-12-01';s.vendors=[{...vendor}];
  const p=addRecord(s,PEOPLE.purchase,'purchase',{vendor:'v',date:'2026-01-01',dueDate:'2099-01-01',outlet:'Central kitchen',invoice:'T-1',category:'Ingredients',description:'Test ingredients',amount:500});
  assert.equal(p.dueDate,'2026-01-16');
  assert.throws(()=>addRecord(s,PEOPLE.purchase,'purchase',{...p,invoice:'T-2',date:'2025-12-31'}),/opening balance date/);
});
test('R87 vendor and employee masters validate duplicates, terms and role restrictions',()=>{
  const s=emptyWorkspace('2026-10-01');s.startDate='2026-01-01';
  applyMaster(s,PEOPLE.purchase,'vendor',{...vendor,id:undefined});
  assert.throws(()=>applyMaster(s,PEOPLE.purchase,'vendor',{...vendor,id:undefined}),/already exists/);
  assert.throws(()=>applyMaster(s,PEOPLE.purchase,'vendor',{...vendor,name:'Other',creditDays:-1}),/valid/);
  assert.throws(()=>applyMaster(s,PEOPLE.finance,'vendor',vendor),/another team/);
  const input={code:'E1',name:'Test employee',department:'Production',designation:'Assistant',outlet:'Central kitchen',basic:20000,gross:22000,net:21000};
  const e=applyMaster(s,PEOPLE.finance,'employee',input);
  assert.throws(()=>applyMaster(s,PEOPLE.finance,'employee',input),/already exists/);
  assert.throws(()=>applyMaster(s,PEOPLE.purchase,'employee',input),/another team/);
  addRecord(s,PEOPLE.finance,'salary',{employeeId:e.id,date:'2026-01-15',outlet:'Central kitchen',due:21000});
  assert.equal(s.payroll[0].date,'2026-01-01');
  assert.throws(()=>addRecord(s,PEOPLE.finance,'salary',{employeeId:e.id,date:'2026-01-20',outlet:'Central kitchen',due:21000}),/already recorded/);
  addRecord(s,PEOPLE.finance,'salary',{employeeId:e.id,date:'2026-02-01',outlet:'Central kitchen',due:21000});
  assert.equal(s.payroll.length,2);
});

async function server(t) {
  process.env.FINANCE_WORKSPACE_ENABLED='1';
  const db=new DatabaseSync(':memory:');initializeWorkspace(db,emptyWorkspace('2026-10-01'));
  const app=express();app.use(express.json());registerFinanceWorkspace(app,db);
  const listener=app.listen(0,'127.0.0.1');await once(listener,'listening');
  t.after(()=>{listener.close();db.close();});
  const base=`http://127.0.0.1:${listener.address().port}/api/finance-workspace`;
  const request=async(path,body,cookie='',headers={})=>{
    const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',cookie,...headers},body:body===undefined?undefined:JSON.stringify(body)});
    const attachment=r.headers.get('content-disposition');
    return {status:r.status,data:attachment?Buffer.from(await r.arrayBuffer()):await r.json(),attachment,cookie:r.headers.get('set-cookie')?.split(';')[0]};
  };
  return {db,request};
}

test('R103 month-opening API is Owner-only, revision guarded and closes prior financial entry',async t=>{
  const {request,db}=await server(t);
  const ownerPin=String(randomInt(100000000,999999999)),financePin=String(randomInt(100000000,999999999));
  await request('/setup',{pin:ownerPin});
  const owner=await request('/login',{department:'owner',pin:ownerPin});
  await request('/departments',{department:'finance',pin:financePin},owner.cookie);
  const finance=await request('/login',{department:'finance',pin:financePin});
  assert.equal((await request('/month-opening?month=2026-11',undefined,finance.cookie)).status,403);
  assert.equal((await request('/month-opening',{month:'2026-11'},finance.cookie)).status,403);
  const preview=await request('/month-opening?month=2026-11',undefined,owner.cookie);
  assert.equal(preview.status,200);
  const payload={month:'2026-11',revision:preview.data.revision,rows:preview.data.preview.rows,
    openingCash:100,openingBank:200,reason:'Verified by Owner',confirm:true};
  const saved=await request('/month-opening',payload,owner.cookie);
  assert.equal(saved.status,200);
  assert.equal(saved.data.state.cashBalances[0].openingCash,100);
  assert.equal((await request('/month-opening',payload,owner.cookie)).status,409);
  assert.equal((await request('/records',{kind:'receipt',revision:saved.data.revision,
    input:{date:'2026-10-31',outlet:'Central kitchen',amount:1,mode:'Cash',description:'Old receipt',reference:'old'}},finance.cookie)).status,400);
  const financeState=await request('/state',undefined,finance.cookie);
  assert.equal(financeState.data.state.monthOpenings[0].reason,undefined);
  assert.equal(db.prepare("SELECT count(*) AS n FROM finance_audit WHERE action='Confirmed month opening balances'").get().n,1);
});
test('R107 only Owner receives activity and saved snapshots or can open the month-end report',async t=>{
  const {db,request}=await server(t);
  const state=JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
  state.activity.push({by:'Finance team',date:'2026-10-03',action:'Recorded expense'});
  state.monthReports.push({id:'snapshot',month:'2026-10',report:{sales:100}});
  db.prepare('UPDATE finance_workspace SET body=? WHERE id=1').run(JSON.stringify(state));
  const pin=()=>String(randomInt(100000000,999999999));
  const ownerPin=pin();
  await request('/setup',{pin:ownerPin});
  const owner=await request('/login',{department:'owner',pin:ownerPin});
  assert.deepEqual(owner.data.state.activity,state.activity);
  assert.deepEqual(owner.data.state.monthReports,state.monthReports);
  assert.equal((await request('/month-report?month=2026-10',undefined,owner.cookie)).status,200);
  assert.equal((await request('/month-report?id=snapshot',undefined,owner.cookie)).status,200);
  for (const department of ['finance','purchase','gandhi']) {
    const departmentPin=pin();
    await request('/departments',{department,pin:departmentPin},owner.cookie);
    const session=await request('/login',{department,pin:departmentPin});
    assert.equal(session.status,200);
    assert.deepEqual(session.data.state.activity,[]);
    assert.deepEqual(session.data.state.monthReports,[]);
    assert.equal((await request('/month-report?month=2026-10',undefined,session.cookie)).status,403);
    assert.equal((await request('/month-report?id=snapshot',undefined,session.cookie)).status,403);
  }
});
test('R105 a supplier marked paid at once saves a linked same-day payment once and preserves Owner review',async t=>{
  const {db,request}=await server(t);
  const snapshot=()=>db.prepare('SELECT revision,body FROM finance_workspace WHERE id=1').get();
  assert.equal(JSON.parse(snapshot().body).vendors.length,0,'R123: no supplier is created by itself');

  const pin=()=>String(randomInt(100000000,999999999));
  const ownerPin=pin(),purchasePin=pin();
  await request('/setup',{pin:ownerPin});
  const owner=await request('/login',{department:'owner',pin:ownerPin});
  await request('/departments',{department:'purchase',pin:purchasePin},owner.cookie);
  let purchase=await request('/login',{department:'purchase',pin:purchasePin});
  const master={name:'Counter cash buys',outlet:'Central kitchen',budget:0,creditDays:0,creditLimit:0,opening:0,openingDate:'2026-10-01',openingDueDate:'2026-10-01',payOnPurchase:'yes'};
  const added=await request('/records',{kind:'vendor',revision:purchase.data.revision,input:master},purchase.cookie);
  assert.equal(added.status,200);
  const local=added.data.state.vendors[0];
  assert.equal(local.payOnPurchase,true);
  // An edit that does not mention the setting keeps it.
  const {payOnPurchase,...unchanged}=master;
  const edited=await request('/records',{kind:'vendor',revision:added.data.revision,input:{...unchanged,id:local.id,creditDays:5}},purchase.cookie);
  assert.equal(edited.data.state.vendors[0].payOnPurchase,true);
  purchase={...purchase,data:{...purchase.data,revision:edited.data.revision}};
  const initialized=snapshot();
  const input={date:'2026-10-04',outlet:'Gandhi Nagar',vendor:local.id,category:'Ingredients',description:'Market supplies',invoice:'LP1',amount:123.45};
  const payload={kind:'purchase',revision:purchase.data.revision,input};
  assert.equal((await request('/records',payload,purchase.cookie)).status,400);
  assert.deepEqual(snapshot(),initialized);
  const paid={...payload,input:{...input,mode:'UPI'}};
  const saved=await request('/records',paid,purchase.cookie);
  assert.equal(saved.status,200);
  const {purchases:[bill],payments:[payment]}=saved.data.state;
  assert.equal(bill.reviewed,false);
  assert.equal(bill.dueDate,input.date);
  assert.deepEqual([payment.purchaseId,payment.date,payment.vendor,payment.outlet,payment.amount,payment.mode],
    [bill.id,input.date,local.id,input.outlet,123.45,'UPI']);
  assert.equal(vendorPosition(saved.data.state,local,input.date).outstanding,0);
  assert.equal((await request('/records',paid,purchase.cookie)).status,409);
  assert.equal((await request('/records',{...paid,revision:saved.data.revision},purchase.cookie)).status,400);
  const reviewed=await request('/records',{kind:'reviewPurchase',revision:saved.data.revision,input:{id:bill.id}},owner.cookie);
  assert.equal(reviewed.status,200);
  assert.equal(reviewed.data.state.payments.length,1);
  assert.equal(dashboardActivity(reviewed.data.state,'2026-10').purchases,123.45);
  assert.equal(dashboardActivity(reviewed.data.state,'2026-10').suppliersPaid,123.45);
  const manual={kind:'payment',revision:reviewed.data.revision,input:{...input,mode:'Cash',reference:payment.reference}};
  assert.equal((await request('/records',manual,purchase.cookie)).status,400);

  const other=await request('/records',{kind:'vendor',revision:reviewed.data.revision,input:vendor},purchase.cookie);
  assert.equal(other.status,200);
  const ordinary=await request('/records',{...paid,revision:other.data.revision,input:{...paid.input,vendor:other.data.state.vendors.at(-1).id}},purchase.cookie);
  assert.equal(ordinary.status,200);
  assert.equal(ordinary.data.state.purchases.length,2);
  assert.equal(ordinary.data.state.payments.length,1);
});
test('R106 Finance and Purchase can record vendor advances before bills and carry unused credit forward',()=>{
  const state=emptyWorkspace('2026-10-01');
  const supplier={...vendor,openingDate:'2026-10-01',openingDueDate:'2026-10-01'};
  state.vendors.push(supplier);
  const payment={vendor:supplier.id,outlet:'Gandhi Nagar',date:'2026-10-31',mode:'Bank',amount:100,reference:'ADV-1'};
  addRecord(state,PEOPLE.finance,'payment',payment);
  assert.equal(vendorPosition(state,supplier,payment.date).outstanding,-100);
  assert.equal(freeCash(state,'2026-10',payment.date).outflow,100);
  assert.equal(dashboardActivity(state,'2026-10').totalExpenses,0);
  assert.throws(()=>addRecord(state,PEOPLE.purchase,'payment',{...payment,reference:' adv-1 '}),/reference already exists/);
  const bill={vendor:supplier.id,outlet:'Central kitchen',date:'2026-11-01',invoice:'B1',category:'Ingredients',description:'Supplies',amount:120};
  const recorded=addRecord(state,PEOPLE.purchase,'purchase',bill);
  assert.equal(vendorPosition(state,supplier,bill.date).outstanding,20);
  assert.equal(vendorPosition(state,supplier,bill.date).bills[0].remaining,20);
  const extra={...payment,date:bill.date,amount:30,reference:'PAY-2'};
  assert.throws(()=>addRecord(state,PEOPLE.purchase,'payment',extra),/review/);
  recorded.reviewed=true;
  addRecord(state,PEOPLE.purchase,'payment',extra);
  assert.equal(vendorPosition(state,supplier,bill.date).outstanding,-10);
  assert.equal(vendorPosition(state,supplier,bill.date).required,0);
  assert.equal(dashboardActivity(state,'2026-11').totalExpenses,120);
  assert.equal(dashboardActivity(state,'2026-11').suppliersPaid,30);
});
test('R89 concurrent collection saves use the cashier outlet and date and preserve the first submission',async t=>{
  const {db,request}=await server(t);
  const pin=()=>String(randomInt(100000000,999999999));
  const ownerPin=pin();
  await request('/setup',{pin:ownerPin});
  const owner=await request('/login',{department:'owner',pin:ownerPin});
  async function signIn(department) {
    const departmentPin=pin();
    assert.equal((await request('/departments',{department,pin:departmentPin},owner.cookie)).status,200);
    const login=await request('/login',{department,pin:departmentPin});
    assert.equal(login.status,200);
    return login;
  }
  const gandhi=await signIn('gandhi');
  const vengikkal=await signIn('vengikkal');
  const sale={kind:'sale',revision:gandhi.data.revision,input:{date:'2026-10-04',sales:100,cash:100,counted:100,outlet:'Vengikkal'}};
  const first=await request('/records',sale,gandhi.cookie);
  assert.equal(first.status,200);
  assert.equal(first.data.state.cashierSubmissions[0].outlet,'Gandhi Nagar');
  const results=await Promise.all([
    request('/records',sale,vengikkal.cookie),
    request('/records',{...sale,input:{...sale.input,sales:200}},vengikkal.cookie),
  ]);
  const saved=results.find(r=>r.status===200);
  const conflict=results.find(r=>r.status===409);
  assert.ok(saved);
  assert.match(conflict?.data.error,/already awaiting Finance review for this outlet and date/);
  const current=await request('/state',undefined,owner.cookie);
  assert.equal(current.data.state.sales.length,0);
  assert.equal(current.data.state.cashierSubmissions.length,2);
  assert.deepEqual(current.data.state.cashierSubmissions.find(s=>s.outlet==='Gandhi Nagar'),first.data.state.cashierSubmissions[0]);
  assert.deepEqual(current.data.state.cashierSubmissions.find(s=>s.outlet==='Vengikkal'),saved.data.state.cashierSubmissions[0]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM finance_audit WHERE action='sale'").get().n,2);
});
test('R104 Finance decisions post cashier entries once and rejected figures can be corrected and resubmitted',async t=>{
  const {request}=await server(t);
  const pin=()=>String(randomInt(100000000,999999999));
  const ownerPin=pin();
  await request('/setup',{pin:ownerPin});
  const owner=await request('/login',{department:'owner',pin:ownerPin});
  const users={};
  for(const department of ['gandhi','vengikkal','finance','purchase']) {
    const departmentPin=pin();
    await request('/departments',{department,pin:departmentPin},owner.cookie);
    users[department]=(await request('/login',{department,pin:departmentPin})).cookie;
  }
  const read=department=>request('/state',undefined,users[department]);
  async function save(department,kind,input) {
    const {data}=await read(department);
    return request('/records',{kind,input,revision:data.revision},users[department]);
  }
  const date='2026-10-04';
  const sale={date,sales:100,cash:100,counted:90};
  assert.equal((await save('gandhi','sale',sale)).status,200);
  assert.equal((await save('gandhi','expenseBill',{date,dueDate:date,category:'Other expenses',description:'Outlet supplies',amount:10,paidNow:10,mode:'Cash'})).status,200);
  const {data:{state:pending}}=await read('finance');
  const [collection,petty]=pending.cashierSubmissions;
  assert.equal(dashboardActivity(pending,'2026-10').sales,0);
  assert.equal(dashboardActivity(pending,'2026-10').paidOut,0);
  assert.deepEqual(pending.expenseDues,[]);
  assert.ok(ownerSnapshot(pending,'2026-10','2026-11-09').checks.includes('2 cashier submissions awaiting Finance review'));
  const opening=await request('/month-opening?month=2026-11',undefined,owner.cookie);
  const open=await request('/month-opening',{month:'2026-11',revision:opening.data.revision,confirm:true,reason:'Verified'},owner.cookie);
  assert.match(open.data.error,/review pending cashier submissions/);
  for(const department of ['vengikkal','purchase'])assert.deepEqual((await read(department)).data.state.cashierSubmissions,[]);
  assert.equal((await save('gandhi','cashierDecision',{id:collection.id,decision:'Accepted'})).status,403);
  assert.match((await save('finance','cashierDecision',{id:collection.id,decision:'Accepted'})).data.error,/petty cash submissions/);
  assert.equal((await save('finance','cashierDecision',{id:collection.id,decision:'Rejected',reason:' '})).status,400);
  assert.equal((await save('finance','cashierDecision',{id:collection.id,decision:'Rejected',reason:'Check the invoice total'})).status,200);
  assert.equal((await read('gandhi')).data.state.cashierSubmissions[0].reason,'Check the invoice total');
  assert.equal((await save('gandhi','sale',{...sale,sales:110,cash:110,counted:100})).status,200);
  const corrected=(await read('gandhi')).data.state.cashierSubmissions.at(-1);
  assert.equal((await save('finance','cashierDecision',{id:petty.id,decision:'Accepted'})).status,200);
  const accepted=await save('finance','cashierDecision',{id:corrected.id,decision:'Accepted'});
  assert.equal(accepted.status,200);
  const posted=accepted.data.state;
  assert.deepEqual(posted.sales.map(s=>[s.sales,s.status]),[[110,'Reviewed']]);
  assert.equal(posted.expenseDues.length,1);
  assert.equal(dashboardActivity(posted,'2026-10').paidOut,10);
  assert.equal(dashboardActivity(posted,'2026-10').sales,110);
  assert.equal((await save('finance','cashierDecision',{id:corrected.id,decision:'Accepted'})).status,409);
  assert.equal((await save('gandhi','sale',sale)).status,409);
});
test('R111 simple collections retain the pending, rejection, correction and once-only Finance acceptance flow',async t=>{
  const {request}=await server(t),pin=()=>String(randomInt(100000000,999999999)),ownerPin=pin();
  await request('/setup',{pin:ownerPin});const owner=await request('/login',{department:'owner',pin:ownerPin}),users={};
  for(const department of ['gandhi','finance']){const p=pin();await request('/departments',{department,pin:p},owner.cookie);users[department]=(await request('/login',{department,pin:p})).cookie;}
  const read=department=>request('/state',undefined,users[department]);
  async function save(department,kind,input){const {data}=await read(department);return request('/records',{kind,input,revision:data.revision},users[department]);}
  const input={date:'2026-10-05',collectionFormat:'simple-v1',posCash:100,actualCash:90,posCard:0,actualCard:0,posUpi:20,actualUpi:20,posDue:0,actualDue:0,posCancel:10,actualCancel:10,counted:''};
  assert.equal((await save('gandhi','sale',input)).status,200);
  let pending=(await read('finance')).data.state;assert.equal(pending.sales.length,0);assert.equal(pending.cashierSubmissions[0].record.sales,120);
  const first=pending.cashierSubmissions[0];assert.equal((await save('gandhi','cashierDecision',{id:first.id,decision:'Accepted'})).status,403);
  assert.equal((await save('finance','cashierDecision',{id:first.id,decision:'Rejected',reason:'Check cash'})).status,200);
  assert.equal((await save('gandhi','sale',{...input,actualCash:100})).status,200);
  const next=(await read('finance')).data.state.cashierSubmissions.at(-1);
  const accepted=await save('finance','cashierDecision',{id:next.id,decision:'Accepted'});assert.equal(accepted.status,200);
  const row=accepted.data.state.sales[0];assert.equal(row.actualCash,100);assert.equal(row.posCancel,10);assert.equal(row.sales,120);assert.equal(row.drawerCounted,false);assert.equal(row.status,'Reviewed');
  assert.equal((await save('finance','cashierDecision',{id:next.id,decision:'Accepted'})).status,409);
  assert.equal((await save('gandhi','sale',input)).status,409);
});
test('R87 real PIN sessions enforce server roles and redact payroll from purchase responses',async t=>{
  const {db,request}=await server(t);const pin=()=>String(randomInt(100000000,999999999));const ownerPin=pin(),purchasePin=pin(),financePin=pin();
  assert.equal((await request('/state')).status,401);
  assert.equal((await request('/setup',{pin:ownerPin})).status,200);
  assert.equal((await request('/setup',{pin:ownerPin})).status,409);
  const owner=await request('/login',{department:'owner',pin:ownerPin});assert.equal(owner.status,200);assert.match(owner.cookie,/bw_finance_session/);
  const account=db.prepare("SELECT * FROM finance_departments WHERE id='owner'").get();assert.notEqual(account.digest,ownerPin);assert.ok(!JSON.stringify(account).includes(ownerPin));
  await request('/departments',{department:'purchase',pin:purchasePin},owner.cookie);await request('/departments',{department:'finance',pin:financePin},owner.cookie);
  const purchase=await request('/login',{department:'purchase',pin:purchasePin});const finance=await request('/login',{department:'finance',pin:financePin});
  assert.equal((await request('/records',{kind:'employee',input:{},revision:0},purchase.cookie)).status,403);
  assert.equal((await request('/records',{kind:'vendor',input:vendor,revision:0},owner.cookie)).status,403);
  const employee={code:'E1',name:'Private employee',department:'Test',designation:'Test',outlet:'Vengikkal',basic:1,gross:2,net:1};
  assert.equal((await request('/records',{kind:'employee',input:employee,revision:0},finance.cookie)).status,200);
  const read=await request('/state',undefined,purchase.cookie);assert.deepEqual(read.data.state.employees,[]);assert.deepEqual(read.data.state.payroll,[]);assert.ok(!JSON.stringify(read.data).includes('Private employee'));
  assert.equal((await request('/records',{kind:'vendor',input:vendor,revision:0},purchase.cookie)).status,409);
  assert.equal((await request('/records',{kind:'vendor',input:vendor,revision:1},purchase.cookie)).status,200);
  const reset=await request('/departments',{department:'purchase',pin:pin()},owner.cookie);assert.equal(reset.status,200);
  assert.equal((await request('/state',undefined,purchase.cookie)).status,401);
});
test('R87 wrong PINs are throttled and foreign-origin writes are refused',async t=>{
  const {request}=await server(t);const p=String(randomInt(100000000,999999999));await request('/setup',{pin:p});
  for(let i=0;i<5;i++)assert.equal((await request('/login',{department:'owner',pin:'not-a-pin'})).status,401);
  assert.equal((await request('/login',{department:'owner',pin:p})).status,429);
  assert.equal((await request('/setup',{pin:p},'',{origin:'https://another.example'})).status,403);
});
test('R89 finance Excel preview/confirm is server protected, atomic and checks the preview revision',async t=>{
  const {request}=await server(t), pin=()=>String(randomInt(100000000,999999999)), ownerPin=pin(), financePin=pin(), purchasePin=pin();
  await request('/setup',{pin:ownerPin});const owner=await request('/login',{department:'owner',pin:ownerPin});
  await request('/departments',{department:'finance',pin:financePin},owner.cookie);await request('/departments',{department:'purchase',pin:purchasePin},owner.cookie);
  const finance=await request('/login',{department:'finance',pin:financePin}), purchase=await request('/login',{department:'purchase',pin:purchasePin});
  await request('/records',{kind:'employee',revision:0,input:{code:'E1',name:'Salary test employee',department:'Test',designation:'Test',outlet:'Central kitchen',basic:1000,gross:1000,net:1000}},finance.cookie);
  const template='/salary-template.xlsx?month=2026-10';
  for(const [department, pin] of [['finance',financePin],['owner',ownerPin],['purchase',purchasePin]]) {
    const headers={'X-Finance-Department':department};
    const session=await request('/login',{department,pin},'',headers);
    assert.equal((await request(template,undefined,session.cookie)).status,401);
    const result=await request(template,undefined,session.cookie,headers);
    if(department==='purchase'){assert.equal(result.status,403);continue;}
    assert.equal(result.status,200);
    assert.equal(result.attachment,'attachment; filename="Salary_dues_2026-10.xlsx"');
    const workbook=XLSX.read(result.data,{type:'buffer'});
    assert.equal(workbook.Sheets['Salary dues'].A2.v,'E1');
  }
  const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['Employee code','Salary due'],['E1',1500]]),'Salary dues');
  const input={month:'2026-10',filename:'Salary_dues_2026-10.xlsx',file:XLSX.write(book,{type:'buffer',bookType:'xlsx'}).toString('base64')};
  assert.equal((await request('/salary-upload',input,purchase.cookie)).status,403);
  assert.equal((await request('/salary-upload',input,owner.cookie)).status,403);
  const preview=await request('/salary-upload',input,finance.cookie);assert.equal(preview.data.errors,0);assert.equal(preview.data.revision,1);
  assert.equal((await request('/state',undefined,finance.cookie)).data.state.payroll.length,0);
  assert.equal((await request('/salary-upload',{...input,confirm:true,revision:0},finance.cookie)).status,409);
  const saved=await request('/salary-upload',{...input,confirm:true,revision:1},finance.cookie);
  assert.equal(saved.status,200);assert.equal(saved.data.state.payroll[0].due,1500);assert.equal(saved.data.state.salaryPayments.length,0);
  const redacted=await request('/state',undefined,purchase.cookie);assert.deepEqual(redacted.data.state.salaryImports,[]);assert.ok(!JSON.stringify(redacted.data).includes('Salary test employee'));
});


test('R93 credit confirmation is Purchase-only, revision guarded and ignores forged review fields',async t=>{
  const {db,request}=await server(t),ownerPin=String(randomInt(100000000,999999999)),purchasePin=String(randomInt(100000000,999999999));
  await request('/setup',{pin:ownerPin});const owner=await request('/login',{department:'owner',pin:ownerPin});
  await request('/departments',{department:'purchase',pin:purchasePin},owner.cookie);const purchase=await request('/login',{department:'purchase',pin:purchasePin});
  const state=JSON.parse(db.prepare('SELECT body FROM finance_workspace').get().body);state.vendors.push({...vendor,openingDate:'2026-10-01',openingDueDate:'2026-10-01'});state.purchases.push({id:'imported',vendor:'v',date:'2026-10-01',amount:100,dueDate:null,maturityPending:true,reviewed:false,outlet:'Central kitchen'});db.prepare('UPDATE finance_workspace SET body=?').run(JSON.stringify(state));
  const input={vendor:'v',creditDays:15,creditLimit:500,reviewed:true};
  assert.equal((await request('/records',{kind:'confirmCreditTerms',revision:0,input},owner.cookie)).status,403);
  const result=await request('/records',{kind:'confirmCreditTerms',revision:0,input},purchase.cookie);assert.equal(result.status,200);assert.equal(result.data.state.purchases[0].dueDate,'2026-10-16');assert.equal(result.data.state.purchases[0].reviewed,false);
  assert.equal((await request('/records',{kind:'confirmCreditTerms',revision:0,input},purchase.cookie)).status,409);
});


test('R92 Finance proposes a budget item at 150000 while Owner is signed in in another tab',async t=>{
 const {db,request}=await server(t),ownerPin=String(randomInt(100000000,999999999)),financePin=String(randomInt(100000000,999999999));
 await request('/setup',{pin:ownerPin});const owner=await request('/login',{department:'owner',pin:ownerPin});await request('/departments',{department:'finance',pin:financePin},owner.cookie);
 const withPlan=addPlan(JSON.parse(db.prepare('SELECT body FROM finance_workspace').get().body),'2026-10',[planLine('lead','People','Leadership','Leadership pay',100000,'Salaries')]);
 db.prepare('UPDATE finance_workspace SET body=?').run(JSON.stringify(withPlan));
 const finance=await request('/login',{department:'finance',pin:financePin},'',{'X-Finance-Department':'finance'});
 const ownerTab=await request('/login',{department:'owner',pin:ownerPin},'',{'X-Finance-Department':'owner'});
 const jar=owner.cookie+'; '+finance.cookie+'; '+ownerTab.cookie;
 const fin=await request('/state',undefined,jar,{'X-Finance-Department':'finance'});assert.equal(fin.data.person.role,'finance');
 const line=activeCommitmentPlan(fin.data.state,'2026-10').lines[0];
 const proposal=await request('/records',{kind:'budgetRequest',revision:fin.data.revision,input:{scope:'commitments',key:line.id,month:'2026-10',amount:150000}},jar,{'X-Finance-Department':'finance'});
 assert.equal(proposal.status,200);assert.equal(proposal.data.state.budgetRequests[0].status,'Pending');assert.equal(activeCommitmentPlan(proposal.data.state,'2026-10').lines[0].amount,100000);
 const id=proposal.data.state.budgetRequests[0].id;
 assert.equal((await request('/records',{kind:'budgetDecision',revision:proposal.data.revision,input:{id,decision:'Approved'}},jar,{'X-Finance-Department':'finance'})).status,403);
 assert.equal((await request('/state',undefined,finance.cookie,{'X-Finance-Department':'owner'})).status,401);
 // A stale Finance tab cannot silently use a different department's legacy cookie.
 assert.equal((await request('/state',undefined,owner.cookie,{'X-Finance-Department':'finance'})).status,401);
 const approved=await request('/records',{kind:'budgetDecision',revision:proposal.data.revision,input:{id,decision:'Approved'}},jar,{'X-Finance-Department':'owner'});
 assert.equal(approved.status,200);assert.equal(activeCommitmentPlan(approved.data.state,'2026-10').lines[0].amount,150000);assert.equal(db.prepare('SELECT department FROM finance_audit WHERE action=? ORDER BY id DESC').get('budgetRequest').department,'finance');
 await request('/logout',{},jar,{'X-Finance-Department':'finance'});
 assert.equal((await request('/state',undefined,jar,{'X-Finance-Department':'finance'})).status,401);assert.equal((await request('/state',undefined,jar,{'X-Finance-Department':'owner'})).status,200);
});


test('R94 Finance and Purchase can request vendor budget removal; only Owner can approve and balances remain',async t=>{
 const {db,request}=await server(t),ownerPin=String(randomInt(100000000,999999999)),financePin=String(randomInt(100000000,999999999)),purchasePin=String(randomInt(100000000,999999999));
 await request('/setup',{pin:ownerPin});const owner=await request('/login',{department:'owner',pin:ownerPin});
 for(const [department,pin]of [['finance',financePin],['purchase',purchasePin]])await request('/departments',{department,pin},owner.cookie);
 const finance=await request('/login',{department:'finance',pin:financePin}),purchase=await request('/login',{department:'purchase',pin:purchasePin});
 const state=JSON.parse(db.prepare('SELECT body FROM finance_workspace').get().body);state.vendors.push({...vendor});state.budgetBaseline.vendors.v=100000;state.purchases.push({id:'bill',vendor:'v',date:'2026-10-01',outlet:'Central kitchen',amount:100,reviewed:true});db.prepare('UPDATE finance_workspace SET body=?').run(JSON.stringify(state));
 assert.equal((await request('/records',{kind:'budgetRemoveRequest',revision:0,input:{scope:'shop',key:'Rent',month:'2026-11',reason:'Remove'}},purchase.cookie)).status,400);
 const removal=await request('/records',{kind:'budgetRemoveRequest',revision:0,input:{scope:'vendors',key:'v',month:'2026-11',reason:'No allocation required'}},purchase.cookie);assert.equal(removal.status,200);
 const id=removal.data.state.budgetRequests[0].id;assert.equal((await request('/records',{kind:'budgetDecision',revision:1,input:{id,decision:'Approved'}},finance.cookie)).status,403);
 const approved=await request('/records',{kind:'budgetDecision',revision:1,input:{id,decision:'Approved'}},owner.cookie);assert.equal(approved.status,200);assert.equal(approved.data.state.vendors[0].id,'v');assert.equal(vendorPosition(approved.data.state,approved.data.state.vendors[0],'2026-11-30').outstanding,100);
 // A separate Finance removal request is also accepted, with revision protection.
 const rejected=await request('/records',{kind:'budgetRemoveRequest',revision:1,input:{scope:'shop',key:'Rent',month:'2026-11',reason:'Duplicate'}},finance.cookie);assert.equal(rejected.status,409);
 const finRemoval=await request('/records',{kind:'budgetRemoveRequest',revision:2,input:{scope:'shop',key:'Rent',month:'2026-11',reason:'Duplicate'}},finance.cookie);assert.equal(finRemoval.status,200);
});
