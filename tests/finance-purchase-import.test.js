import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import XLSX from 'xlsx';
import {parseCreditSummary,applyCreditSummaryImport,applyOwnerImportApproval} from '../server/finance-purchase-import.js';
import {initializeWorkspace,workspaceFor} from '../server/finance-workspace.js';
import {emptyWorkspace,vendorPosition,freeCash,applyMaster,locationLabel} from '../public/finance-workspace-model.js';
import {PEOPLE,addRecord} from '../public/finance-prototype-model.js';
import {monthlyActual,expenseOutstanding} from '../public/finance-monthly-model.js';
function workbook(rows){const b=XLSX.utils.book_new();XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([['October'],['S.NO','DATE','PARTY NAME','BILL VALUE','CASH','FUN TRANS','CREDIT','CREDIT PAY DATE','CREDIT PAY','CREDIT BALANCE'],...rows]),'Sheet1');return XLSX.write(b,{type:'buffer',bookType:'xlsx'});}
const rows=[[1,'01.10.2026','Supplier',100,0,0,100,'',0,100],[2,'02.10.2026','Supplier',80,30,50,0,'',0,0],[3,'02.10.2026','Expence',20,20,0,0,'',0,0],[4,'03.10.2026','Cash Purchase',15,15,0,0,'',0,0],[5,'03.10.2026','Vegetable Purchase',10,10,0,0,'',0,0]];
const vendor={id:'v1',name:'Supplier',outlet:'Central kitchen',budget:500,creditDays:0,creditLimit:0,opening:0,openingDate:'2026-10-01',openingDueDate:'2026-10-01',openingConfirmed:true};
const input=(data=rows)=>({file:workbook(data).toString('base64'),filename:'Credit summary.xlsx',location:'Central kitchen',unpaidConfirmed:true,terms:'pending'});
const read=db=>JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
function fixture(t){const db=new DatabaseSync(':memory:'),state=emptyWorkspace();state.vendors.push({...vendor});initializeWorkspace(db,state);t.after(()=>db.close());return db;}
test('R93 validates amounts, dates and ambiguous repeated rows before importing',()=>{
  assert.deepEqual(parseCreditSummary(workbook(rows)).totals,{amount:225,cash:75,bank:50,credit:100});
  assert.throws(()=>parseCreditSummary(workbook([...rows,rows[0]])),/Repeated/);
  assert.throws(()=>parseCreditSummary(workbook([[1,'32.10.2026','Supplier',100,100,0,0,'',0,0]])));
  assert.throws(()=>parseCreditSummary(workbook([[1,'01.10.2026','Supplier',100,90,0,0,'',0,0]])),/reconcile/);
  assert.throws(()=>parseCreditSummary(workbook([[1,'01.10.2026','Supplier',100,0,0,100,'',10,90]])),/settlements/);
});
test('R93 import is atomic/idempotent; preserves budgets and separates expenses and cash buckets',t=>{
  const db=fixture(t),before=read(db),receipt=applyCreditSummaryImport(db,input());
  assert.equal(receipt.purchases,4);assert.equal(receipt.expenses,1);assert.equal(receipt.pendingCreditBills,1);
  const state=read(db);assert.deepEqual(state.budgetBaseline,before.budgetBaseline);assert.equal(state.vendors.length,1);assert.equal(state.importParties.length,2);
  assert.equal(monthlyActual(state,'2026-10').Purchases,205);assert.equal(expenseOutstanding(state,'2026-10-31')[0].remaining,0);
  assert.equal(state.payments.reduce((n,r)=>n+r.amount,0)+state.expenses.reduce((n,r)=>n+r.amount,0),125);
  assert.equal(state.purchases[0].invoice,'');assert.match(state.purchases[0].sourceReference,/WORKBOOK-ROW/);
  assert.equal(applyCreditSummaryImport(db,input()).status,'Already applied');assert.equal(read(db).purchases.length,4);
  const beforeBad=db.prepare('SELECT body FROM finance_workspace').get().body;
  assert.throws(()=>applyCreditSummaryImport(db,input([[1,'04.10.2026','Expence',100,0,0,100,'',0,100]])),/Unpaid general expenses/);
  assert.equal(db.prepare('SELECT body FROM finance_workspace').get().body,beforeBad);
  assert.deepEqual(workspaceFor(state,PEOPLE.vengikkal).purchaseImports,[]);
});
test('R93 paid bills settle themselves; unpaid imported bills wait for Purchase credit confirmation',t=>{
  const db=fixture(t);applyCreditSummaryImport(db,input());const state=read(db),v=state.vendors[0];
  let position=vendorPosition(state,v,'2026-10-31');assert.equal(position.outstanding,100);assert.equal(position.bills.find(b=>b.amount===80).remaining,0);assert.equal(position.pendingMaturity,true);assert.equal(position.required,null);
  state.cashBalances.push({month:'2026-10',asOf:'2026-10-31',openingCash:0,openingBank:0,actualCash:200,actualBank:100});assert.equal(freeCash(state,'2026-10').free,null);
  assert.throws(()=>applyMaster(state,PEOPLE.finance,'confirmCreditTerms',{vendor:v.id,creditDays:15,creditLimit:500}),/another team/);
  assert.throws(()=>applyMaster(state,PEOPLE.purchase,'confirmCreditTerms',{vendor:v.id,creditDays:1.5,creditLimit:500}),/whole number/);
  applyMaster(state,PEOPLE.purchase,'confirmCreditTerms',{vendor:v.id,creditDays:15,creditLimit:500});
  assert.equal(state.purchases[0].dueDate,'2026-10-16');assert.equal(state.purchases[1].dueDate,'2026-10-02');assert.equal(v.budget,500);
  assert.equal(vendorPosition(state,v,'2026-10-15').required,0);assert.equal(vendorPosition(state,v,'2026-10-16').required,100);assert.equal(freeCash(state,'2026-10').free,200);
});
test('R93 nonempty invoices retain duplicate protection; blank invoices are optional for operational entries',()=>{
  const state=emptyWorkspace();state.vendors.push({...vendor});const row={vendor:'v1',outlet:'Central kitchen',date:'2026-10-04',description:'Bill',category:'Ingredients',amount:20,invoice:''};
  addRecord(state,PEOPLE.purchase,'purchase',row);addRecord(state,PEOPLE.purchase,'purchase',row);assert.notEqual(state.purchases[0].id,state.purchases[1].id);
  addRecord(state,PEOPLE.purchase,'purchase',{...row,invoice:'A1'});assert.throws(()=>addRecord(state,PEOPLE.purchase,'purchase',{...row,invoice:'A1'}),/already recorded/);
  assert.equal(locationLabel('Central kitchen'),'Central stores');assert.equal(state.purchases[0].outlet,'Central kitchen');
});
test('R93 uncertain supplier names remain separate; possible manual duplicates hold the batch',t=>{
  const db=fixture(t);let state=read(db);state.vendors.push({...vendor,id:'v2',name:'Sri Mahaveer Marketing'});db.prepare('UPDATE finance_workspace SET body=?').run(JSON.stringify(state));
  applyCreditSummaryImport(db,input([[1,'01.10.2026','Mahaveer Marketing',10,0,0,10,'',0,10]]));state=read(db);assert.equal(state.vendors.length,3);assert.equal(state.vendors.at(-1).name,'Mahaveer Marketing');assert.equal(state.vendors.at(-1).importNameReview,true);
  const other=fixture(t),s=read(other);s.purchases.push({id:'manual',date:'2026-10-01',vendor:'v1',amount:100});other.prepare('UPDATE finance_workspace SET body=?').run(JSON.stringify(s));
  const held=applyCreditSummaryImport(other,input());assert.equal(held.status,'Needs duplicate review');assert.equal(read(other).purchases.length,1);assert.equal(read(other).payments.length,0);
});


test('R93 a payment date without repayment amount stays a visible source note rather than creating extra cash flow',t=>{
 const db=fixture(t);applyCreditSummaryImport(db,input([[1,'21.10.2026','Supplier',11104,990,10114,0,'23.10.2026',0,0]]));const state=read(db);assert.equal(state.payments.length,2);assert.equal(state.payments.find(p=>p.mode==='Bank').dateReview,true);assert.equal(state.payments.find(p=>p.mode==='Bank').sourceCreditPayDate,'23.10.2026');assert.equal(state.payments.find(p=>p.mode==='Bank').date,'2026-10-21');
});


test('R93 owner-directed batch approval changes review status only, preserves other bills and is idempotent',t=>{
 const db=fixture(t),source=[];for(let i=1;i<=289;i++)source.push([i,'01.10.2026','Supplier',i===289?2164966:i,0,0,i===289?2164966:i,'',0,i===289?2164966:i]);
 const imported=applyCreditSummaryImport(db,input(source)),before=read(db);before.purchases.push({id:'unrelated',vendor:'v1',date:'2026-10-01',amount:7,reviewed:false});db.prepare('UPDATE finance_workspace SET body=?').run(JSON.stringify(before));
 const request={authorization:'Owner requested October imported purchase approval on 2026-11-05',batchId:imported.id,expectedCount:289,expectedAmount:2206582};
 assert.throws(()=>applyOwnerImportApproval(db,{...request,authorization:''}),/authorization/);
 const receipt=applyOwnerImportApproval(db,request),after=read(db);assert.equal(receipt.approved,289);assert.equal(receipt.pendingInBatch,0);assert.equal(after.purchases.at(-1).reviewed,false);
 assert.deepEqual(after.payments,before.payments);assert.deepEqual(after.vendors,before.vendors);assert.deepEqual(after.budgetBaseline,before.budgetBaseline);assert.deepEqual(after.expenses,before.expenses);
 const strip=p=>Object.fromEntries(Object.entries(p).filter(([key])=>!['reviewed','reviewedAt','reviewedBy','reviewAuthorization'].includes(key)));
 assert.deepEqual(after.purchases.map(strip),before.purchases.map(strip));assert.ok(after.purchases.slice(0,289).every(p=>p.reviewed&&p.reviewedBy==='Owner'&&p.reviewedAt));
 const revision=db.prepare('SELECT revision FROM finance_workspace').get().revision;assert.equal(applyOwnerImportApproval(db,request).status,'Already applied');assert.equal(db.prepare('SELECT revision FROM finance_workspace').get().revision,revision);
});
