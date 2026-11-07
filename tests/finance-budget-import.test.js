import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {parseOwnerBudgetCsv,applyOwnerBudgetImport,applyOwnerBudgetItemRemoval,applyOwnerVendorPurchaseBudget} from '../server/finance-budget-import.js';
import {emptyWorkspace} from '../public/finance-workspace-model.js';
import {initializeWorkspace,workspaceFor} from '../server/finance-workspace.js';
import {activeCommitmentPlan,commitmentActuals} from '../public/finance-commitments-model.js';
import {monthlyRecord,ownerSnapshot,budgetPlan,vendorBudgetRows} from '../public/finance-monthly-model.js';
import {PEOPLE} from '../public/finance-prototype-model.js';
const csv=Buffer.from(`Main Category,Subcategory,Item / Vendor / Person,Location,Monthly Budget INR,Payment Frequency\nPeople & professional services,Salaries,Staff,All locations,1200,Monthly\nPeople & professional services,Professional services,Auditor,Shared,100,Monthly\nPremises & utilities,Rent,Shop rent,Vengikkal,500,Monthly\nPremises & utilities,Electricity,Shop power,Vengikkal,200,Monthly\nPremises & utilities,Maintenance & AMC,Lift,Vengikkal,50,Annual - confirm payment schedule\nPurchases & suppliers,Vendor purchases,Overall purchases,All locations,2000,As supplier bills fall due\nVehicles & travel,Fuel,Diesel,Shared,50,Monthly\n"Loans, interest & taxes",Monthly HL Interest,Interest,Shared,100,Monthly\nAdministration & marketing,Office supplies,Paper,Shared,20,Monthly\n`);
function fixture(t){const db=new DatabaseSync(':memory:'),state=emptyWorkspace();state.expenses.push({id:'legacy',date:'2026-10-02',category:'Other expenses',description:'Unclassified older cost',amount:30,outlet:'Vengikkal'});initializeWorkspace(db,state);t.after(()=>db.close());return db;}
const read=db=>JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
const input={month:'2026-10',filename:'Owner budget.csv',csv:csv.toString('base64')};
test('R92 CSV import preserves monthly provisions, rejects incomplete amounts and duplicates',()=>{
  const parsed=parseOwnerBudgetCsv(csv,'2026-10');assert.equal(parsed.lines.length,9);assert.equal(parsed.total,4220);assert.equal(parsed.lines.find(l=>l.name==='Lift').amount,50);assert.equal(parsed.lines.find(l=>l.name==='Lift').frequency,'Annual - confirm payment schedule');
  assert.throws(()=>parseOwnerBudgetCsv(Buffer.from(csv.toString().replace(',500,Monthly',',,Monthly')),'2026-10'),/Blank amounts/);
  assert.throws(()=>parseOwnerBudgetCsv(Buffer.from(csv.toString()+csv.toString().split('\n')[1]+'\n'),'2026-10'),/Duplicate/);
  assert.throws(()=>parseOwnerBudgetCsv(csv,'2026-09'),/October/);
});
test('R92 owner-directed import is atomic and idempotent, preserving transactions and vendor budgets',t=>{
  const db=fixture(t),before=read(db),receipt=applyOwnerBudgetImport(db,input);assert.equal(receipt.status,'Applied');assert.equal(receipt.total,4220);const state=read(db);
  assert.deepEqual(state.expenses,before.expenses);assert.deepEqual(state.vendors,before.vendors);assert.deepEqual(state.budgetBaseline,before.budgetBaseline);
  assert.equal(activeCommitmentPlan(state,'2026-09'),null);assert.equal(activeCommitmentPlan(state,'2026-10').total,4220);assert.equal(activeCommitmentPlan(state,'2026-11').total,4220);
  const revision=db.prepare('SELECT revision FROM finance_workspace').get().revision;
  assert.equal(applyOwnerBudgetImport(db,input).status,'Already applied');assert.equal(db.prepare('SELECT revision FROM finance_workspace').get().revision,revision);assert.equal(read(db).commitmentPlans.length,1);
  assert.throws(()=>applyOwnerBudgetImport(db,{...input,csv:Buffer.from(csv.toString().replace(',500,Monthly',',-1,Monthly')).toString('base64')}),/valid non-negative/);assert.equal(read(db).commitmentPlans.length,1);
  assert.deepEqual(workspaceFor(state,PEOPLE.purchase).commitmentPlans,[]);assert.deepEqual(workspaceFor(state,PEOPLE.vengikkal).commitmentPlans,[]);
});
test('R92 imported item changes require Owner; expense costs roll up once and ambiguous legacy costs remain visible',t=>{
  const db=fixture(t);applyOwnerBudgetImport(db,input);const state=read(db),line=state.commitmentPlans[0].lines.find(l=>l.name==='Auditor');
  monthlyRecord(state,PEOPLE.finance,'budgetRequest',{scope:'commitments',key:line.id,month:'2026-11',amount:150},'2026-11-05');assert.equal(activeCommitmentPlan(state,'2026-11').total,4220);
  assert.throws(()=>monthlyRecord(state,PEOPLE.finance,'budgetDecision',{id:state.budgetRequests.at(-1).id,decision:'Approved'}),/Only the owner/);
  monthlyRecord(state,PEOPLE.owner,'budgetDecision',{id:state.budgetRequests.at(-1).id,decision:'Approved'});assert.equal(activeCommitmentPlan(state,'2026-10').total,4220);assert.equal(activeCommitmentPlan(state,'2026-11').total,4270);
  monthlyRecord(state,PEOPLE.finance,'expenseBill',{date:'2026-10-10',dueDate:'2026-10-20',category:'Other expenses',budgetLine:line.id,outlet:'Vengikkal',description:'October auditor bill',amount:100,paidNow:40,mode:'Bank'},'2026-11-05');
  monthlyRecord(state,PEOPLE.finance,'expensePayment',{id:state.expenseDues[0].id,date:'2026-11-01',amount:60,mode:'Bank'},'2026-11-05');
  const result=commitmentActuals(state,'2026-10');assert.equal(result.groups.length,6);assert.equal(result.lines.find(l=>l.id===line.id).actual,100);assert.equal(result.groups.find(g=>g.key==='People & professional services').actual,100);assert.equal(result.unassigned,30);assert.equal(result.totalActual,130);assert.equal(commitmentActuals(state,'2026-11').totalActual,0);
  const report=ownerSnapshot(state,'2026-10','2026-11-05');assert.equal(report.shop.find(r=>r.key==='People & professional services').budget,1300);assert.equal(report.shop.find(r=>r.key==='Unassigned costs').actual,30);assert.ok(report.checks.some(c=>c.includes('unassigned expense')));
  assert.throws(()=>monthlyRecord(state,PEOPLE.finance,'expenseBill',{date:'2026-10-10',dueDate:'2026-10-20',category:'Rent',budgetLine:line.id,outlet:'Vengikkal',description:'Wrong kind',amount:100,paidNow:0},'2026-11-05'),/matching budget item/);
});

test('R92 payroll dues are visible as unallocated costs when no individual salary item is selected', t => {
  const db = fixture(t);
  const leadership = 'People & professional services,Leadership remuneration,CEO,Shared,200,Monthly\n';
  applyOwnerBudgetImport(db, { ...input, csv: Buffer.from(csv.toString() + leadership).toString('base64') });
  const state = read(db);
  const staff = state.commitmentPlans[0].lines.find(row => row.name === 'Staff');
  state.payroll.push({ date:'2026-10-01', due:800 }, { date:'2026-10-01', due:100, budgetLine:staff.id }, { date:'2026-11-01', due:200 });
  state.salaryPayments.push({ date:'2026-10-05', amount:700 });
  const result = commitmentActuals(state, '2026-10');
  assert.equal(result.groups.find(row => row.key === staff.main).actual, 900);
  assert.equal(result.lines.find(row => row.id === staff.id).actual, 100);
  assert.deepEqual(result.unallocated, [{ main:staff.main, sub:null, category:'Salaries', actual:800 }]);
  assert.equal(result.totalActual, 930);
});


test('R92 owner removes three monthly budget items without deleting history or changing transactions',t=>{
 const db=fixture(t),extra='Premises & utilities,Housekeeping,Laundry - Rooms,Vengikkal,20000,Monthly\nPremises & utilities,Housekeeping,House Keeping Material,All locations,20000,Monthly\nVehicles & travel,Vehicle maintenance,Two Wheeler Maintenance,Two wheeler,10000,Monthly\n';
 applyOwnerBudgetImport(db,{...input,csv:Buffer.from(csv.toString()+extra).toString('base64')});
 const state=read(db),plan=activeCommitmentPlan(state,'2026-10'),removed=plan.lines.find(l=>l.name==='Laundry - Rooms'),other=plan.lines.find(l=>l.name==='Auditor');
 monthlyRecord(state,PEOPLE.finance,'budgetRequest',{scope:'commitments',key:removed.id,month:'2026-11',amount:21000});
 monthlyRecord(state,PEOPLE.finance,'budgetRequest',{scope:'commitments',key:other.id,month:'2026-10',amount:150});
 state.monthReports.push({id:'saved',report:{month:'2026-10',approvedTotal:plan.total}});
 db.prepare('UPDATE finance_workspace SET body=?').run(JSON.stringify(state));
 const before=read(db),actualBefore=commitmentActuals(before,'2026-10').totalActual;
 const request={authorization:'Owner requested removal of Laundry - Rooms, House Keeping Material and Two Wheeler Maintenance on 2026-11-05',month:'2026-10'};
 const receipt=applyOwnerBudgetItemRemoval(db,request),after=read(db);
 assert.equal(receipt.reduction,50000);assert.equal(receipt.remainingItems,9);assert.equal(activeCommitmentPlan(after,'2026-10').total,4220);assert.equal(activeCommitmentPlan(after,'2026-11').total,4220);assert.equal(activeCommitmentPlan(after,'2026-09'),null);
 for(const name of ['Laundry - Rooms','House Keeping Material','Two Wheeler Maintenance'])assert.ok(!activeCommitmentPlan(after,'2026-10').lines.some(l=>l.name===name));
 assert.deepEqual(after.commitmentPlans,before.commitmentPlans);assert.deepEqual(after.monthReports,before.monthReports);
 for(const key of ['purchases','payments','expenses','expenseDues','vendors','payroll','salaryPayments','cashBalances'])assert.deepEqual(after[key],before[key]);
 assert.equal(commitmentActuals(after,'2026-10').totalActual,actualBefore);assert.equal(after.budgetRequests[0].status,'Rejected');assert.deepEqual(after.budgetRequests[1],before.budgetRequests[1]);
 assert.throws(()=>monthlyRecord(after,PEOPLE.finance,'budgetRequest',{scope:'commitments',key:removed.id,month:'2026-11',amount:21000}),/valid imported budget item/);
 assert.deepEqual(workspaceFor(after,PEOPLE.purchase).commitmentRetirements,[]);assert.deepEqual(workspaceFor(after,PEOPLE.vengikkal).budgetMaintenance,[]);
 const revision=db.prepare('SELECT revision FROM finance_workspace').get().revision;assert.equal(applyOwnerBudgetItemRemoval(db,request).status,'Already applied');assert.equal(db.prepare('SELECT revision FROM finance_workspace').get().revision,revision);
});

test('R92 changed budget amounts stop the entire removal rather than partially editing the plan',t=>{
 const db=fixture(t);applyOwnerBudgetImport(db,input);const before=db.prepare('SELECT body FROM finance_workspace').get().body;
 assert.throws(()=>applyOwnerBudgetItemRemoval(db,{authorization:'Owner requested removal of Laundry - Rooms, House Keeping Material and Two Wheeler Maintenance on 2026-11-05',month:'2026-10'}),/Selected budget changed/);
 assert.equal(db.prepare('SELECT body FROM finance_workspace').get().body,before);
});


test('R94 Finance removal stays pending, needs Owner, is dated and preserves historical costs and reports',t=>{
 const db=fixture(t);applyOwnerBudgetImport(db,input);const state=read(db),line=activeCommitmentPlan(state,'2026-10').lines.find(l=>l.name==='Auditor');
 state.monthReports.push({id:'saved',report:{month:'2026-10',budget:4220}});const before=structuredClone(state);
 assert.throws(()=>monthlyRecord(state,PEOPLE.purchase,'budgetRemoveRequest',{scope:'commitments',key:line.id,month:'2026-11',reason:'Duplicate'}),/responsible department/);
 assert.throws(()=>monthlyRecord(state,PEOPLE.finance,'budgetRemoveRequest',{scope:'commitments',key:line.id,month:'2026-11',reason:''}),/reason/);
 monthlyRecord(state,PEOPLE.finance,'budgetRemoveRequest',{scope:'commitments',key:line.id,month:'2026-11',reason:'Duplicate'});
 const row=state.budgetRequests.at(-1);assert.equal(row.operation,'Remove');assert.equal(row.status,'Pending');assert.equal(activeCommitmentPlan(state,'2026-11').total,4220);
 assert.throws(()=>monthlyRecord(state,PEOPLE.finance,'budgetDecision',{id:row.id,decision:'Approved'}),/Only the owner/);
 monthlyRecord(state,PEOPLE.owner,'budgetDecision',{id:row.id,decision:'Approved'});
 assert.equal(activeCommitmentPlan(state,'2026-10').total,4220);assert.equal(activeCommitmentPlan(state,'2026-11').total,4120);assert.equal(activeCommitmentPlan(state,'2026-12').total,4120);assert.ok(!activeCommitmentPlan(state,'2026-11').lines.some(l=>l.id===line.id));
 assert.deepEqual(state.expenses,before.expenses);assert.deepEqual(state.monthReports,before.monthReports);assert.deepEqual(state.commitmentPlans,before.commitmentPlans);
 assert.throws(()=>monthlyRecord(state,PEOPLE.finance,'budgetRequest',{scope:'commitments',key:line.id,month:'2026-12',amount:200}),/valid imported/);
});


test('R95 approved vendor allocations replace the fixed purchase budget once and follow dated approvals/removals',t=>{
 const db=fixture(t);applyOwnerBudgetImport(db,input);const state=read(db);
 state.vendors.push({id:'a',name:'A',budget:1000},{id:'b',name:'B',budget:2000});state.budgetBaseline.vendors={a:1000,b:2000};state.monthReports.push({id:'old',report:{totalBudget:4220}});
 state.purchases.push({id:'bill',vendor:'a',date:'2026-10-10',amount:100,outlet:'Central kitchen'});
 monthlyRecord(state,PEOPLE.purchase,'budgetRequest',{scope:'vendors',key:'a',month:'2026-11',amount:5000});db.prepare('UPDATE finance_workspace SET body=?').run(JSON.stringify(state));
 const before=read(db),request={month:'2026-10',authorization:'Owner requested purchase budget equal approved vendor allocations on 2026-11-05'};
 const receipt=applyOwnerVendorPurchaseBudget(db,request),after=read(db);assert.equal(receipt.purchaseBudget,3000);assert.equal(receipt.beforeTotal,4220);assert.equal(receipt.afterTotal,5220);
 assert.equal(activeCommitmentPlan(after,'2026-10').total,5220);assert.equal(budgetPlan(after,'2026-10').shop.Purchases,3000);assert.equal(vendorBudgetRows(after,'2026-10').reduce((n,v)=>n+v.budget,0),3000);
 assert.equal(commitmentActuals(after,'2026-10').groups.find(g=>g.key==='Purchases & suppliers').budget,3000);assert.equal(commitmentActuals(after,'2026-10').totalActual,130);
 assert.deepEqual(after.commitmentPlans,before.commitmentPlans);assert.deepEqual(after.monthReports,before.monthReports);assert.deepEqual(after.purchases,before.purchases);assert.deepEqual(after.vendors,before.vendors);
 monthlyRecord(after,PEOPLE.owner,'budgetDecision',{id:after.budgetRequests[0].id,decision:'Approved'});
 assert.equal(budgetPlan(after,'2026-10').shop.Purchases,3000);assert.equal(budgetPlan(after,'2026-11').shop.Purchases,7000);assert.equal(activeCommitmentPlan(after,'2026-11').total,9220);
 monthlyRecord(after,PEOPLE.purchase,'budgetRemoveRequest',{scope:'vendors',key:'b',month:'2026-11',reason:'Removed'});monthlyRecord(after,PEOPLE.owner,'budgetDecision',{id:after.budgetRequests.at(-1).id,decision:'Approved'});
 assert.equal(budgetPlan(after,'2026-11').shop.Purchases,5000);assert.equal(activeCommitmentPlan(after,'2026-11').total,7220);
 const line=activeCommitmentPlan(after,'2026-10').lines.find(l=>l.costCategory==='Purchases');
 for(const kind of ['budgetRequest','budgetRemoveRequest'])assert.throws(()=>monthlyRecord(after,PEOPLE.finance,kind,{scope:'commitments',key:line.id,month:'2026-10',amount:9999,reason:'Change total'}),/calculated from approved vendor/);
 assert.equal(applyOwnerVendorPurchaseBudget(db,request).status,'Already applied');
});
test('R95 zero approved vendor allocations produce a zero purchase budget rather than restoring the fixed amount',t=>{
 const db=fixture(t);applyOwnerBudgetImport(db,input);applyOwnerVendorPurchaseBudget(db,{month:'2026-10',authorization:'Owner requested purchase budget equal approved vendor allocations on 2026-11-05'});const state=read(db);
 assert.equal(activeCommitmentPlan(state,'2026-10').lines.find(l=>l.costCategory==='Purchases').amount,0);assert.equal(activeCommitmentPlan(state,'2026-10').total,2220);assert.equal(budgetPlan(state,'2026-10').shop.Purchases,0);
 state.purchaseBudgetBasis.from='2026-11';assert.equal(activeCommitmentPlan(state,'2026-10').total,4220);assert.equal(activeCommitmentPlan(state,'2026-11').total,2220);
});
