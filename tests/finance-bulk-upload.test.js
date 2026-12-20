import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {DatabaseSync} from 'node:sqlite';
import {once} from 'node:events';
import {randomInt} from 'node:crypto';
import XLSX from 'xlsx';
import {emptyWorkspace} from '../public/finance-workspace-model.js';
import {PEOPLE} from '../public/finance-prototype-model.js';
import {salaryAccountPosition} from '../public/finance-balance-adjustments.js';
import {previewBulkUpload,commitBulkUpload} from '../server/features/finance/bulk-upload.js';
import { initializeWorkspace, workspaceFor } from '../server/features/finance/service.js';
import { registerFinanceWorkspace } from '../server/features/finance/routes.js';
const fixture=()=>{
 const s=emptyWorkspace('2026-10-01');s.employees=[{id:'e',code:'101',name:'Employee'}];
 s.vendors=[{id:'v',name:'Vendor',opening:0,openingConfirmed:true,openingDate:'2026-10-01',openingDueDate:'2026-10-01',outlet:'Central kitchen',creditDays:15,creditLimit:5000}];
 s.commitmentPlans=[{month:'2026-10',sequence:1,lines:[{id:'rent',name:'Shop rent',costCategory:'Rent',amount:1000}]}];return s;
};
function file(kind,rows){
 const headers=['Source','Date','Vendor','Employee code','Amount','Mode','Reference','Invoice','Category','Budget item','Description','Location','Paid now','Due date'];
 const sheet=XLSX.utils.aoa_to_sheet([headers,...rows.map(r=>headers.map(k=>r[k]??''))]),book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,sheet,'Import');
 return {kind,filename:'Import.xlsx',file:XLSX.write(book,{type:'buffer',bookType:'xlsx'}).toString('base64')};
}
const row={Source:'voucher-1',Date:'2026-11-02',Vendor:'Vendor','Employee code':'101',Amount:10000,Mode:'Bank',Reference:'Voucher 1',Invoice:'',Category:'Ingredients',Description:'Stock',Location:'Central stores'};
test('R113 preview is read-only; salary payment preserves running advances and re-upload skips it',()=>{
 const s=fixture(),before=structuredClone(s),input=file('salaryPayment',[row]);
 assert.equal(previewBulkUpload(s,PEOPLE.finance,input).rows[0].status,'Ready');assert.deepEqual(s,before);
 const receipt=commitBulkUpload(s,{id:'finance',...PEOPLE.finance},input);assert.equal(receipt.rows.length,1);
 assert.equal(salaryAccountPosition(s,'e','2026-11-02').advance,10000);
 assert.equal(previewBulkUpload(s,PEOPLE.finance,input).rows[0].status,'Review / skip');assert.equal(s.salaryPayments.length,1);
 assert.equal(workspaceFor(s,{id:'purchase',...PEOPLE.purchase}).bulkUploads.length,0);
});
test('R113 unknown masters and invalid amounts skip without inventing or updating masters',()=>{
 const s=fixture(),input=file('purchase',[{...row,Source:'bad',Vendor:'Unknown'},{...row,Source:'negative',Amount:-2},{...row,Source:'valid'}]);
 const preview=previewBulkUpload(s,PEOPLE.purchase,input);assert.deepEqual(preview.rows.map(r=>r.status),['Blocked','Blocked','Ready']);
 commitBulkUpload(s,{id:'purchase',...PEOPLE.purchase},input);assert.equal(s.vendors.length,1);assert.equal(s.purchases.length,1);assert.equal(s.purchases[0].reviewed,false);assert.equal(s.purchases[0].dueDate,'2026-11-17');
});
test('R113 department rights, period locks and Owner bill review remain mandatory',()=>{
 const s=fixture();assert.throws(()=>previewBulkUpload(s,PEOPLE.finance,file('purchase',[row])),/department/);
 assert.throws(()=>previewBulkUpload(s,PEOPLE.owner,file('payment',[row])),/department/);
 s.purchases=[{id:'bill',vendor:'v',date:'2026-11-01',amount:500,reviewed:false,outlet:'Central kitchen'}];
 assert.match(previewBulkUpload(s,PEOPLE.purchase,file('payment',[row])).rows[0].reason,/owner must review/i);
 s.monthOpenings=[{active:true,date:'2026-12-01',month:'2026-12',sections:{vendor:true},rows:[]}];
 assert.equal(previewBulkUpload(s,PEOPLE.purchase,file('purchase',[row])).rows[0].status,'Blocked');
});
test('R113 Local Purchase uses the existing automatic payment exactly once',()=>{
 const s=fixture();s.vendors[0].payOnPurchase=true;const input=file('purchase',[row]);
 commitBulkUpload(s,{id:'purchase',...PEOPLE.purchase},input);assert.equal(s.payments.length,1);assert.equal(s.payments[0].amount,10000);
 assert.equal(previewBulkUpload(s,PEOPLE.purchase,input).rows[0].status,'Review / skip');
});
test('R113 manually recorded duplicates and duplicate file sources cannot post twice',()=>{
 const s=fixture();s.salaryPayments=[{employeeId:'e',date:row.Date,amount:10000,mode:'Cash'}];
 assert.equal(previewBulkUpload(s,PEOPLE.finance,file('salaryPayment',[row])).rows[0].status,'Review / skip');
 const p=previewBulkUpload(fixture(),PEOPLE.purchase,file('purchase',[row,{...row,Amount:9000}]));
 assert.equal(p.rows[1].status,'Blocked');assert.match(p.rows[1].reason,/Repeated Source/);
});
test('R113 mapped expense records cost once and require an existing matching budget item',()=>{
 const s=fixture(),input=file('expenseBill',[{...row,Category:'Rent','Budget item':'Shop rent','Paid now':500,'Due date':row.Date}]);
 commitBulkUpload(s,{id:'finance',...PEOPLE.finance},input);assert.equal(s.expenseDues.length,1);assert.equal(s.expenses.length,1);assert.equal(s.expenses[0].amount,500);assert.equal(s.expenseDues[0].amount,10000);
 assert.equal(previewBulkUpload(s,PEOPLE.finance,file('expenseBill',[{...row,'Budget item':'Missing'}])).rows[0].status,'Blocked');
});
test('R113 API requires authentication, preview revision and unchanged file hash',async t=>{
 process.env.FINANCE_WORKSPACE_ENABLED='1';const db=new DatabaseSync(':memory:');initializeWorkspace(db,fixture());
 const app=express();app.use(express.json({limit:'4mb'}));registerFinanceWorkspace(app,db);const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>{server.close();db.close();});const base=`http://127.0.0.1:${server.address().port}/api/finance-workspace`;
 const pin=String(randomInt(100000,999999));let cookie='';
 const req=async(path,body)=>{const r=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return {status:r.status,body:await r.json()};};
 assert.equal((await req('/bulk-upload',file('payment',[row]))).status,401);
 await req('/setup',{pin});await req('/login',{department:'owner',pin});await req('/departments',{department:'finance',pin});await req('/login',{department:'finance',pin});
 const input=file('salaryPayment',[row]),p=await req('/bulk-upload',input);assert.equal(p.status,200);
 assert.equal((await req('/bulk-upload',{...input,confirm:true,revision:p.body.revision+1,previewHash:p.body.hash})).status,409);
 assert.equal((await req('/bulk-upload',{...input,confirm:true,revision:p.body.revision,previewHash:'changed'})).status,409);
 assert.equal(JSON.parse(db.prepare('SELECT body FROM finance_workspace').get().body).salaryPayments.length,0);
 const saved=await req('/bulk-upload',{...input,confirm:true,revision:p.body.revision,previewHash:p.body.hash});assert.equal(saved.status,200);assert.equal(saved.body.receipt.rows.length,1);
 assert.equal((await req('/bulk-upload',input)).body.rows[0].status,'Review / skip');
});
