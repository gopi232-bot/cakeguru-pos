import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { once } from 'node:events';
import { randomInt } from 'node:crypto';
import { emptyWorkspace } from '../public/finance-workspace-model.js';
import { initializeMonthly,budgetPlan,monthlyRecord,monthlyActual,expenseOutstanding,ownerSnapshot,vendorBudgetRows,dashboardActivity } from '../public/finance-monthly-model.js';
import { snapshotHtml } from '../public/finance-monthly-report.js';
import { PEOPLE,OUTLETS } from '../public/finance-prototype-model.js';
import { initializeWorkspace, workspaceFor } from '../server/features/finance/service.js';
import { registerFinanceWorkspace } from '../server/features/finance/routes.js';
const planned=()=>{const s=emptyWorkspace('2026-10-01');s.budgets.Rent=420000;return s;};   // a made-up bakery's rent budget
const today='2026-11-05';
const vendor={id:'v',name:'Test supplier',opening:0,openingConfirmed:true,openingDate:'2026-10-01',openingDueDate:'2026-10-01',outlet:'Central kitchen',budget:1000,creditDays:15,creditLimit:1000};
const record=(s,p,k,r)=>monthlyRecord(s,PEOPLE[p],k,r,today);
test('R102 dashboard separates October bills and dues from October payments',()=>{
  const state=planned();
  const october='2026-10-01', november='2026-11-01';
  state.sales=[{date:october,sales:900},{date:november,sales:800}];
  state.purchases=[{date:october,amount:400}];
  state.payroll=[{date:october,due:300}];
  state.expenseDues=[{date:october,category:'Rent',amount:150}];
  state.expenses=[{date:october,category:'Rent',expenseDueId:'rent',amount:100},
    {date:october,category:'Other expenses',amount:30},{date:october,category:'Loan principal',amount:50}];
  state.payments=[{date:october,amount:200},{date:november,amount:70}];
  state.salaryPayments=[{date:october,amount:60},{date:november,amount:80}];
  assert.deepEqual(dashboardActivity(state,'2026-10'),{sales:900,salesFromDayBook:false,purchases:400,otherExpenses:180,
    totalExpenses:880,salariesDue:300,salariesPaid:60,suppliersPaid:200,paidOut:440});
  state.dayBooks=[{month:'2026-10',sales:[{date:october,channels:[95000,0,0,0,0,0],cash:95000,bank:0,fees:0}],observations:[]}];
  assert.equal(dashboardActivity(state,'2026-10').sales,950);
  assert.equal(dashboardActivity(state,'2026-10').salesFromDayBook,true);
  assert.equal(dashboardActivity(state,'2026-11').paidOut,150);
});
test('R90 budget changes require owner approval and carry forward only from effective month',()=>{
  const s=planned();s.vendors=[{...vendor}];initializeMonthly(s);
  record(s,'finance','budgetRequest',{scope:'shop',key:'Rent',month:'2026-11',amount:450000});
  assert.equal(budgetPlan(s,'2026-11').shop.Rent,420000);
  assert.throws(()=>record(s,'finance','budgetDecision',{id:s.budgetRequests[0].id,decision:'Approved'}),/Only the owner/);
  record(s,'owner','budgetDecision',{id:s.budgetRequests[0].id,decision:'Approved'});
  assert.equal(budgetPlan(s,'2026-10').shop.Rent,420000);assert.equal(budgetPlan(s,'2026-11').shop.Rent,450000);assert.equal(budgetPlan(s,'2026-12').shop.Rent,450000);
  record(s,'purchase','budgetRequest',{scope:'vendors',key:'v',month:'2026-11',amount:2000});
  record(s,'owner','budgetDecision',{id:s.budgetRequests[1].id,decision:'Rejected'});assert.equal(budgetPlan(s,'2026-11').vendors.v,1000);
  assert.throws(()=>record(s,'owner','budgetRequest',{scope:'shop',key:'Rent',month:'2026-11',amount:1}),/responsible department/);
  assert.throws(()=>record(s,'purchase','budgetRequest',{scope:'shop',key:'Rent',month:'2026-11',amount:1}),/responsible department/);
});
test('R90 new-month costs start zero; unpaid expenses carry; November payment never becomes November rent',()=>{
  const s=planned();initializeMonthly(s);
  record(s,'finance','expenseBill',{date:'2026-10-31',dueDate:'2026-11-01',category:'Rent',description:'October rent',outlet:'Vengikkal',amount:420000,paidNow:100000,mode:'Bank'});
  assert.equal(monthlyActual(s,'2026-10').Rent,420000);assert.equal(monthlyActual(s,'2026-11').Rent,0);
  assert.equal(expenseOutstanding(s,'2026-10-31')[0].remaining,320000);
  record(s,'finance','expensePayment',{id:s.expenseDues[0].id,date:'2026-11-02',amount:320000,mode:'Bank'});
  assert.equal(monthlyActual(s,'2026-11').Rent,0);assert.equal(monthlyActual(s,'2026-10').Rent,420000);
  assert.equal(expenseOutstanding(s,'2026-11-30')[0].remaining,0);assert.equal(expenseOutstanding(s,'2026-10-31')[0].remaining,320000);
  assert.equal(s.expenses.filter(e=>e.date.startsWith('2026-11'))[0].amount,320000);
  assert.throws(()=>record(s,'finance','expensePayment',{id:s.expenseDues[0].id,date:'2026-11-03',amount:1,mode:'Cash'}),/remaining/);
  assert.equal(budgetPlan(s,'2026-11').shop.Rent,420000);
});
test('R90 existing paid expenses remain costs once; cashier cannot add unpaid bills or pay old expenses',()=>{
  const s=planned();s.expenses.push({date:'2026-10-02',category:'Rent',amount:500});
  assert.equal(monthlyActual(s,'2026-10').Rent,500);
  assert.throws(()=>record(s,'vengikkal','expenseBill',{date:'2026-10-02',dueDate:'2026-10-02',category:'Other expenses',description:'Petty cash',amount:100,paidNow:0,mode:'Cash'}),/paid cash petty/);
  assert.throws(()=>record(s,'vengikkal','expensePayment',{id:'any',date:'2026-10-02',amount:1,mode:'Cash'}),/Only finance/);
});
function completeMonth(){
  const s=planned();initializeMonthly(s);
  for(let day=1;day<=31;day++)for(const outlet of OUTLETS.slice(0,2))s.sales.push({id:outlet+day,date:`2026-10-${String(day).padStart(2,'0')}`,outlet,sales:0,cash:0,upi:0,card:0,advance:0,refund:0,opening:0,banked:0,counted:0,status:'Reviewed'});
  s.cashBalances.push({month:'2026-10',asOf:'2026-10-31',openingCash:0,openingBank:0,actualCash:0,actualBank:0});return s;
}
test('R90 final snapshot needs completed prior month; saved versions retain original approved budgets and balances',()=>{
  const s=completeMonth();assert.deepEqual(ownerSnapshot(s,'2026-10',today).checks,[]);
  assert.throws(()=>record(s,'finance','finalReport',{month:'2026-10'}),/Only the owner/);
  record(s,'owner','finalReport',{month:'2026-10'});const saved=structuredClone(s.monthReports[0]);
  record(s,'finance','budgetRequest',{scope:'shop',key:'Rent',month:'2026-10',amount:100});record(s,'owner','budgetDecision',{id:s.budgetRequests[0].id,decision:'Approved'});
  assert.deepEqual(s.monthReports[0],saved);record(s,'owner','finalReport',{month:'2026-10'});assert.equal(s.monthReports.length,2);
  assert.equal(s.monthReports[0].report.shop.find(r=>r.key==='Rent').budget,420000);assert.equal(s.monthReports[1].report.shop.find(r=>r.key==='Rent').budget,100);
  const incomplete=completeMonth();incomplete.sales.pop();assert.throws(()=>record(incomplete,'owner','finalReport',{month:'2026-10'}),/not entered/);
  assert.throws(()=>record(s,'owner','finalReport',{month:'2026-11'}),/after the last day/);
  assert.match(snapshotHtml(saved,'Hill <Road>'),/HILL &lt;ROAD&gt; · OWNER MONTH SNAPSHOT/);   // R125
  assert.match(snapshotHtml(saved),/<span>OWNER MONTH SNAPSHOT/);
  const html=snapshotHtml(saved);assert.equal((html.match(/class="report-sheet"/g)||[]).length,2);assert.ok(html.includes('Final snapshot'));assert.ok(html.includes('not a P&amp;L'));
  assert.deepEqual(workspaceFor(s,PEOPLE.purchase).monthReports,[]);assert.deepEqual(workspaceFor(s,PEOPLE.vengikkal).monthReports,[]);
});
test('R90 API refuses budget bypass, protects report and keeps vendor master updates from changing approved plan',async t=>{
  process.env.FINANCE_WORKSPACE_ENABLED='1';const s=planned();s.vendors=[{...vendor}];const db=new DatabaseSync(':memory:');initializeWorkspace(db,s);
  const app=express();app.use(express.json());registerFinanceWorkspace(app,db);const listener=app.listen(0,'127.0.0.1');await once(listener,'listening');t.after(()=>{listener.close();db.close();});
  const base=`http://127.0.0.1:${listener.address().port}/api/finance-workspace`,pin=()=>String(randomInt(100000000,999999999));
  async function req(path,body,cookie=''){const res=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',cookie},body:body===undefined?undefined:JSON.stringify(body)});return {status:res.status,data:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]};}
  const ownerPin=pin(),purchasePin=pin();await req('/setup',{pin:ownerPin});const owner=await req('/login',{department:'owner',pin:ownerPin});await req('/departments',{department:'purchase',pin:purchasePin},owner.cookie);const purchase=await req('/login',{department:'purchase',pin:purchasePin});
  assert.equal((await req('/month-report?month=2026-10')).status,401);assert.equal((await req('/month-report?month=2026-10',undefined,purchase.cookie)).status,403);
  let revision=(await req('/state',undefined,purchase.cookie)).data.revision;
  assert.equal((await req('/records',{kind:'budget',revision,input:{category:'Rent',amount:1}},purchase.cookie)).status,403);
  const changed=await req('/records',{kind:'vendor',revision,input:{...vendor,budget:1,creditLimit:2000}},purchase.cookie);assert.equal(changed.status,200);assert.equal(changed.data.state.vendors[0].budget,1000);assert.equal(changed.data.state.budgetBaseline.vendors.v,1000);assert.deepEqual(changed.data.state.budgetBaseline.shop,{});
  const proposal=await req('/records',{kind:'budgetRequest',revision:changed.data.revision,input:{scope:'vendors',key:'v',month:'2026-11',amount:2}},purchase.cookie);assert.equal(proposal.status,200);
  const decision=await req('/records',{kind:'budgetDecision',revision:proposal.data.revision,input:{id:proposal.data.state.budgetRequests[0].id,decision:'Approved'}},purchase.cookie);assert.equal(decision.status,403);
});


test('R92 Owner and Purchase see the same vendor budgets, including pending values and their effective months',()=>{
 const s=initializeMonthly(planned());s.vendors.push({...vendor},{...vendor,id:'zero',name:'New zero-budget supplier',budget:0});s.budgetBaseline.vendors={v:1000,zero:0};
 s.purchases.push({id:'bill',vendor:'v',date:'2026-10-05',amount:400,outlet:'Central kitchen'});
 record(s,'purchase','budgetRequest',{scope:'vendors',key:'v',month:'2026-10',amount:1500});
 record(s,'purchase','budgetRequest',{scope:'vendors',key:'zero',month:'2026-11',amount:2000});
 const before=structuredClone(s),ownerRows=vendorBudgetRows(workspaceFor(s,PEOPLE.owner),'2026-10'),purchaseRows=vendorBudgetRows(workspaceFor(s,PEOPLE.purchase),'2026-10');
 assert.deepEqual(ownerRows,purchaseRows);assert.equal(ownerRows.length,2);assert.equal(ownerRows[0].budget,1000);assert.equal(ownerRows[0].actual,400);assert.equal(ownerRows[0].remaining,600);assert.equal(ownerRows[0].used,40);
 assert.equal(ownerRows[0].pending[0].amount,1500);assert.equal(ownerRows[1].budget,0);assert.equal(ownerRows[1].pending[0].month,'2026-11');assert.equal(ownerRows[1].pending[0].amount,2000);assert.deepEqual(s,before);
 record(s,'owner','budgetDecision',{id:s.budgetRequests[0].id,decision:'Approved'});assert.equal(vendorBudgetRows(s,'2026-10')[0].budget,1500);assert.equal(vendorBudgetRows(s,'2026-10')[0].pending.length,0);
 record(s,'finance','budgetRemoveRequest',{scope:'vendors',key:'v',month:'2026-11',reason:'No longer budgeted'});record(s,'owner','budgetDecision',{id:s.budgetRequests.at(-1).id,decision:'Approved'});
 assert.equal(vendorBudgetRows(s,'2026-10').length,2);assert.equal(vendorBudgetRows(s,'2026-11').length,1);assert.equal(s.purchases[0].amount,400);
});
