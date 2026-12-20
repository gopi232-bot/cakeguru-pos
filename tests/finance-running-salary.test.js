import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyWorkspace} from '../public/finance-workspace-model.js';
import {addRecord,PEOPLE} from '../public/finance-prototype-model.js';
import {salaryAccountPosition,salaryAccounts} from '../public/finance-balance-adjustments.js';
import {monthOpeningPreview,applyMonthOpening} from '../server/features/finance/month-opening.js';
const fixture=()=>{const s=emptyWorkspace('2026-10-01');s.employees=[{id:'e',name:'Vinoth'},{id:'other',name:'Other employee'}];s.payroll=[{id:'sep',employeeId:'e',name:'Vinoth',date:'2026-10-01',due:400},{id:'oct',employeeId:'e',name:'Vinoth',date:'2026-11-01',due:600}];return s;};
test('R110 salary payments settle one employee balance across months and excess becomes an advance',()=>{
 const s=fixture();addRecord(s,PEOPLE.finance,'salaryPayment',{employeeId:'e',date:'2026-11-02',amount:10000,mode:'Bank'});
 assert.equal(salaryAccountPosition(s,'e','2026-11-02').advance,9000);
 assert.equal(salaryAccountPosition(s,'e','2026-10-31').pending,400);
 assert.equal(salaryAccounts(s,'2026-11-02').length,2);
 addRecord(s,PEOPLE.finance,'salary',{employeeId:'e',date:'2026-12-01',due:12000});
 assert.equal(salaryAccountPosition(s,'e','2026-12-01').pending,3000);
 assert.equal(salaryAccountPosition(s,'other').balance,0);
 assert.equal(s.salaryPayments.length,1);
});
test('R110 a zero-due employee may receive an advance, but invalid employees, roles and modes cannot post',()=>{
 const s=fixture();addRecord(s,PEOPLE.finance,'salaryPayment',{employeeId:'other',date:'2026-11-02',amount:10000,mode:'Cash'});
 assert.equal(salaryAccountPosition(s,'other').advance,10000);
 for(const [person,input]of [[PEOPLE.purchase,{employeeId:'other',mode:'Cash'}],[PEOPLE.finance,{employeeId:'missing',mode:'Cash'}],[PEOPLE.finance,{employeeId:'other',mode:'Invalid'}]])assert.throws(()=>addRecord(s,person,'salaryPayment',{date:'2026-11-02',amount:1,...input}));
});
test('R110 opening balances combine each employee and retain advances and later payments on revision',()=>{
 const s=fixture();s.payroll[1].date='2026-10-01';
 const preview=monthOpeningPreview(s,'2026-11','2026-11-20');assert.equal(preview.rows.filter(r=>r.kind==='salary'&&r.employeeId==='e').length,1);
 preview.rows.find(r=>r.employeeId==='e').amount=-9000;
 const save=rows=>applyMonthOpening(s,PEOPLE.owner,{month:'2026-11',section:'salary',rows,reason:'Verified',confirm:true},'2026-11-20');
 save(preview.rows);assert.equal(salaryAccountPosition(s,'e','2026-11-01').advance,9000);
 addRecord(s,PEOPLE.finance,'salaryPayment',{employeeId:'e',date:'2026-11-02',amount:100,mode:'Bank'});
 const revision=monthOpeningPreview(s,'2026-11','2026-11-20');save(revision.rows);
 assert.equal(salaryAccountPosition(s,'e','2026-11-20').advance,9100);
 assert.equal(salaryAccountPosition(s,'e','2026-10-31').pending,1000);
});
