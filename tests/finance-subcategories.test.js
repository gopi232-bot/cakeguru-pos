import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyWorkspace } from '../public/finance-workspace-model.js';
import { initializeMonthly,monthlyRecord,budgetPlan,expenseBreakdown,monthlyActual,expenseOutstanding } from '../public/finance-monthly-model.js';
import { PEOPLE } from '../public/finance-prototype-model.js';
const record=(s,p,k,r)=>monthlyRecord(s,PEOPLE[p],k,r,'2026-11-05');
function add(s,name,outlet,amount=0,month='2026-10'){record(s,'finance','expenseSubcategory',{parent:'Rent',name,outlet,amount,month});return s.expenseSubcategories.at(-1);}
function approve(s,request=s.budgetRequests.at(-1)){record(s,'owner','budgetDecision',{id:request.id,decision:'Approved'});}
test('R91 finance adds named expense subcategories; budgets await Owner and divide the main budget',()=>{
  const s=initializeMonthly(emptyWorkspace());const gandhi=add(s,'Gandhi Nagar rent','Gandhi Nagar',100000),production=add(s,'Production rent','Central kitchen',200000),vengikkal=add(s,'Vengikkal rent','Vengikkal',120000);
  assert.equal(budgetPlan(s,'2026-10').children[gandhi.id],undefined);for(const request of s.budgetRequests)approve(s,request);
  const plan=budgetPlan(s,'2026-10'),detail=expenseBreakdown(s,'2026-10','Rent');assert.equal(plan.shop.Rent,420000);assert.equal(detail.allocated,420000);assert.equal(detail.unallocated,0);
  assert.deepEqual(detail.rows.map(c=>c.budget),[100000,200000,120000]);assert.equal(budgetPlan(s,'2026-11').children[production.id],200000);
  record(s,'finance','budgetRequest',{scope:'children',key:vengikkal.id,month:'2026-11',amount:130000});assert.throws(()=>approve(s),/exceed the approved Rent/);assert.equal(s.budgetRequests.at(-1).status,'Pending');assert.equal(budgetPlan(s,'2026-11').shop.Rent,420000);
});
test('R91 category matching and unpaid settlement retain the child and count cost once',()=>{
  const s=initializeMonthly(emptyWorkspace());const child=add(s,'Gandhi Nagar rent','Gandhi Nagar',100000);approve(s);
  const input={date:'2026-10-25',dueDate:'2026-11-01',outlet:'Gandhi Nagar',category:'Rent',subcategory:child.id,description:'Rent invoice',amount:100000,paidNow:25000,mode:'Bank'};
  record(s,'finance','expenseBill',input);assert.equal(monthlyActual(s,'2026-10').Rent,100000);assert.equal(expenseBreakdown(s,'2026-10','Rent').rows[0].actual,100000);
  record(s,'finance','expensePayment',{id:s.expenseDues[0].id,date:'2026-11-02',amount:75000,mode:'Bank'});assert.equal(s.expenses.at(-1).subcategory,child.id);assert.equal(monthlyActual(s,'2026-11').Rent,0);assert.equal(expenseBreakdown(s,'2026-11','Rent').rows[0].actual,0);assert.equal(expenseOutstanding(s,'2026-11-05')[0].remaining,0);
  assert.throws(()=>record(s,'finance','expenseBill',{...input,category:'Electricity'}),/belonging/);assert.throws(()=>record(s,'finance','expenseBill',{...input,outlet:'Vengikkal'}),/belonging/);assert.throws(()=>record(s,'finance','expenseBill',{...input,subcategory:'made-up'}),/belonging/);
  s.expenses.push({date:'2026-10-01',category:'Rent',amount:500,outlet:'Gandhi Nagar'});assert.equal(expenseBreakdown(s,'2026-10','Rent').unassigned,500);assert.equal(monthlyActual(s,'2026-10').Rent,100500);
});
test('R91 duplicates and unauthorised changes refused; future allocations also constrain parent budget reductions',()=>{
  const s=initializeMonthly(emptyWorkspace());const child=add(s,'Production rent','Central kitchen',400000,'2026-12');approve(s);
  assert.throws(()=>add(s,' production RENT ','Central kitchen'),/already exists/);
  assert.throws(()=>record(s,'purchase','expenseSubcategory',{parent:'Rent',name:'No',outlet:'Vengikkal'}),/Only finance/);
  assert.throws(()=>record(s,'owner','expenseSubcategory',{parent:'Rent',name:'No',outlet:'Vengikkal'}),/Only finance/);
  assert.throws(()=>record(s,'purchase','budgetRequest',{scope:'children',key:child.id,month:'2026-11',amount:10}),/responsible department/);
  record(s,'finance','budgetRequest',{scope:'shop',key:'Rent',month:'2026-11',amount:300000});assert.throws(()=>approve(s),/2026-12/);assert.equal(budgetPlan(s,'2026-11').shop.Rent,420000);
  assert.equal(expenseBreakdown(s,'2026-10','Rent').rows[0].budget,0);
});
