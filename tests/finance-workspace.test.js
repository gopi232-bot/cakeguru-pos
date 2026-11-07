import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import XLSX from 'xlsx';
import {applyOwnerBudgetImport} from '../server/finance-budget-import.js';
import {activeCommitmentPlan} from '../public/finance-commitments-model.js';
import { emptyWorkspace, applyMaster, vendorPosition, freeCash, activeFrom, defaultWorkingDate } from '../public/finance-workspace-model.js';
import { PEOPLE, addRecord } from '../public/finance-prototype-model.js';
import { initializeWorkspace, registerFinanceWorkspace } from '../server/finance-workspace.js';

const vendor = { id:'v',name:'Test supplier',opening:0,openingConfirmed:true,openingDate:'2026-01-01',openingDueDate:'2026-01-01',outlet:'Central kitchen',creditLimit:50000,creditDays:15,budget:100000 };
test('R89 working date follows the latest recorded activity in the reporting month',()=>{
  const state = emptyWorkspace();
  state.sales = [{ date:'2026-10-03' }, { date:'2026-11-02' }];
  state.expenseDues = [{ date:'2026-10-24', dueDate:'2026-10-31' }];
  state.activity = [{ date:'2026-10-31' }];
  state.cashBalances = [{ month:'2026-10', asOf:'2026-10-31', actualCash:null, actualBank:null }];
  assert.equal(defaultWorkingDate(state,'2026-10','2026-11-06'),'2026-10-24');
  state.dayBooks = [{ month:'2026-10', sales:[{ date:'2026-10-31' }], observations:[] }];
  assert.equal(defaultWorkingDate(state,'2026-10','2026-11-06'),'2026-10-31');
  state.payroll = [{ date:'2026-11-30' }];
  assert.equal(defaultWorkingDate(state,'2026-11','2026-11-06'),'2026-11-02');
  assert.equal(defaultWorkingDate(emptyWorkspace(),'2026-11','2026-11-06'),'2026-11-01');
  assert.equal(defaultWorkingDate(state,'2026-12','2026-11-06'),'2026-11-06');
});
function stateWithBills() {
  const s=emptyWorkspace();s.startDate='2026-01-01';s.vendors=[{...vendor}];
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
  const s=emptyWorkspace();s.startDate='2025-12-01';s.vendors=[{...vendor}];
  const p=addRecord(s,PEOPLE.purchase,'purchase',{vendor:'v',date:'2026-01-01',dueDate:'2099-01-01',outlet:'Central kitchen',invoice:'T-1',category:'Ingredients',description:'Test ingredients',amount:500});
  assert.equal(p.dueDate,'2026-01-16');
  assert.throws(()=>addRecord(s,PEOPLE.purchase,'purchase',{...p,invoice:'T-2',date:'2025-12-31'}),/opening balance date/);
});
test('R87 vendor and employee masters validate duplicates, terms and role restrictions',()=>{
  const s=emptyWorkspace();s.startDate='2026-01-01';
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
  const db=new DatabaseSync(':memory:');initializeWorkspace(db);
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


test('R92 Finance proposes MD remuneration at 150000 while Owner is signed in in another tab',async t=>{
 const {db,request}=await server(t),ownerPin=String(randomInt(100000000,999999999)),financePin=String(randomInt(100000000,999999999));
 await request('/setup',{pin:ownerPin});const owner=await request('/login',{department:'owner',pin:ownerPin});await request('/departments',{department:'finance',pin:financePin},owner.cookie);
 const csv=Buffer.from('Main Category,Subcategory,Item / Vendor / Person,Location,Monthly Budget INR,Payment Frequency\nPeople & professional services,Leadership remuneration,MD Sir remuneration,All locations,100000,Monthly\n');
 applyOwnerBudgetImport(db,{month:'2026-10',filename:'Budget.csv',csv:csv.toString('base64')});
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
