import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyWorkspace, vendorPosition, freeCash, applyMaster } from '../public/finance-workspace-model.js';
import { initializeMonthly, monthlyActual, expenseOutstanding, ownerSnapshot } from '../public/finance-monthly-model.js';
import { supplierBalance, addRecord, PEOPLE } from '../public/finance-prototype-model.js';
import { salaryRemaining, assertOpenTransactionDate } from '../public/finance-balance-adjustments.js';
import { monthOpeningPreview, applyMonthOpening } from '../server/features/finance/month-opening.js';

const today = '2026-11-07';
function fixture() {
  const state = initializeMonthly(emptyWorkspace('2026-10-01'));
  state.vendors = [{ id:'v',name:'Vendor',opening:0,openingDate:'2026-10-01',openingConfirmed:true,
    outlet:'Central kitchen',creditDays:15,creditLimit:1000 }];
  state.purchases = [{ id:'bill',vendor:'v',date:'2026-10-01',dueDate:'2026-10-16',amount:1000,reviewed:true,outlet:'Central kitchen' }];
  state.payments = [{ id:'p',vendor:'v',date:'2026-10-20',amount:200,mode:'Bank',outlet:'Central kitchen',reference:'P1' }];
  state.employees = [{ id:'e',name:'Employee' },{ id:'new',name:'Earlier employee' }];
  state.payroll = [{ id:'s',employeeId:'e',name:'Employee',date:'2026-10-01',due:500 }];
  state.salaryPayments = [{ employee:'s',date:'2026-10-10',amount:100 }];
  state.expenseDues = [{ id:'rent',date:'2026-10-01',dueDate:'2026-10-05',amount:300,category:'Rent',description:'Rent' }];
  state.expenses = [{ expenseDueId:'rent',date:'2026-10-05',amount:100,category:'Rent' }];
  state.cashBalances = [{ month:'2026-10',asOf:'2026-10-31',actualCash:100,actualBank:200,openingCash:0,openingBank:0 }];
  return state;
}
function input(state) {
  const preview = monthOpeningPreview(state,'2026-11',today);
  return { month:'2026-11',rows:preview.rows,openingCash:preview.openingCash,openingBank:preview.openingBank,reason:'Owner verified',confirm:true };
}

test('R103 opens November with dated corrections, preserves October and uses adjusted balances for payments',()=>{
  const state = fixture(), before = structuredClone(state), draft = input(state);
  assert.deepEqual(draft.rows.map(row=>row.existing),[800,400,0]);
  draft.rows.find(row=>row.kind==='vendor').amount=500;
  draft.rows.find(row=>row.key==='s').amount=0;
  draft.rows.find(row=>row.employeeId==='new').amount=50;
  applyMonthOpening(state,PEOPLE.owner,draft,today);
  assert.equal(supplierBalance(state,state.vendors[0],'2026-10-31'),800);
  assert.equal(supplierBalance(state,state.vendors[0],'2026-11-01'),500);
  assert.equal(vendorPosition(state,state.vendors[0],'2026-11-01').matured,500);
  assert.equal(salaryRemaining(state,state.payroll[0],'2026-10-31'),400);
  assert.equal(salaryRemaining(state,state.payroll[0],'2026-11-01'),0);
  assert.equal(ownerSnapshot(state,'2026-11',today).salaryOutstanding,50);
  assert.equal(expenseOutstanding(state,'2026-11-01')[0].remaining,200);
  assert.deepEqual(monthlyActual(state,'2026-10'),monthlyActual(before,'2026-10'));
  assert.equal(monthlyActual(state,'2026-11').Salaries,0);
  assert.equal(freeCash(state,'2026-11').outflow,0);
  assert.equal(state.cashBalances[1].openingCash,100);
  assert.equal(state.cashBalances[1].actualCash,null);
  assert.throws(()=>applyMaster(state,PEOPLE.finance,'cashBalance',{month:'2026-11',asOf:'2026-11-07',
    openingCash:999,openingBank:200,actualCash:10,actualBank:20}),/Owner has confirmed/);
  assert.equal(state.payments.length,before.payments.length);
  assert.doesNotThrow(()=>addRecord(state,PEOPLE.finance,'salaryPayment',{date:'2026-11-02',employee:'s',amount:1,mode:'Cash'}));
  assert.throws(()=>assertOpenTransactionDate(state,'2026-10-31'),/closed/);
  assert.doesNotThrow(()=>assertOpenTransactionDate(state,'2026-11-01'));
});

test('R103 a vendor advance and source-linked payments keep correct maturity and credit balances',()=>{
  const state=fixture(),draft=input(state);
  state.payments[0].purchaseId='bill';
  draft.rows.find(row=>row.kind==='vendor').amount=-100;
  applyMonthOpening(state,PEOPLE.owner,draft,today);
  assert.equal(vendorPosition(state,state.vendors[0],'2026-11-01').outstanding,-100);
  assert.equal(vendorPosition(state,state.vendors[0],'2026-11-01').matured,0);
  state.purchases.push({id:'new-bill',vendor:'v',date:'2026-11-02',dueDate:'2026-11-02',amount:50,outlet:'Central kitchen'});
  assert.equal(vendorPosition(state,state.vendors[0],'2026-11-02').outstanding,-50);
  assert.equal(vendorPosition(state,state.vendors[0],'2026-11-02').required,0);
});

test('R103 revisions replace the active adjustment, validate maturity and preserve subsequent payments',()=>{
  const state=fixture(),draft=input(state);
  draft.rows.find(row=>row.kind==='vendor').amount=500;
  applyMonthOpening(state,PEOPLE.owner,draft,today);
  addRecord(state,PEOPLE.purchase,'payment',{date:'2026-11-02',vendor:'v',outlet:'Central kitchen',amount:100,mode:'Bank',reference:'P2'});
  const revision=input(state);revision.rows.find(row=>row.kind==='vendor').amount=1200;
  revision.rows.find(row=>row.kind==='vendor').dueDate='2026-11-20';
  applyMonthOpening(state,PEOPLE.owner,revision,today);
  assert.equal(state.monthOpenings.length,2);
  assert.equal(state.monthOpenings[0].active,false);
  assert.equal(supplierBalance(state,state.vendors[0],'2026-11-02'),1100);
  assert.equal(vendorPosition(state,state.vendors[0],'2026-11-02').matured,700);
  assert.equal(vendorPosition(state,state.vendors[0],'2026-11-20').matured,1100);
  const invalid=input(state);invalid.rows.find(row=>row.kind==='vendor').amount=1300;
  invalid.rows.find(row=>row.kind==='vendor').dueDate='bad';
  assert.throws(()=>applyMonthOpening(state,PEOPLE.owner,invalid,today),/due date/);
  assert.equal(state.monthOpenings.length,2);
});

test('R103 refuses unauthorized, incomplete, stale shape and already paid reductions atomically',()=>{
  const state=fixture(),draft=input(state),original=structuredClone(state);
  assert.throws(()=>applyMonthOpening(state,PEOPLE.finance,draft,today),/Only the Owner/);
  assert.throws(()=>applyMonthOpening(state,PEOPLE.owner,{...draft,confirm:false},today),/Confirm/);
  assert.throws(()=>applyMonthOpening(state,PEOPLE.owner,{...draft,openingCash:''},today),/valid opening/);
  assert.throws(()=>applyMonthOpening(state,PEOPLE.owner,{...draft,rows:[]},today),/Refresh/);
  assert.deepEqual(state,original);
  state.salaryPayments.push({employee:'s',date:'2026-11-02',amount:200});
  draft.rows.find(row=>row.key==='s').amount=100;
  assert.doesNotThrow(()=>applyMonthOpening(state,PEOPLE.owner,draft,today));
  assert.equal(state.monthOpenings.length,1);
});

test('R103 removing expense opening fields preserves previously confirmed expense corrections on revision',()=>{
  const state=fixture();
  state.monthOpenings=[{id:'previous',month:'2026-11',date:'2026-11-01',active:true,openingCash:100,openingBank:200,
    rows:[{kind:'expense',key:'rent',amount:50,delta:-150}],reason:'Earlier confirmed correction'}];
  const draft=input(state);
  assert.ok(draft.rows.every(row=>row.kind!=='expense'));
  applyMonthOpening(state,PEOPLE.owner,draft,today);
  assert.equal(state.monthOpenings[0].active,false);
  assert.equal(expenseOutstanding(state,'2026-11-01')[0].remaining,50);
  assert.equal(expenseOutstanding(state,'2026-10-31')[0].remaining,200);
});

test('R108 opening sections can be saved without the others and close the prior period only when complete',()=>{
  const state=fixture();
  state.cashBalances=[];
  const draft=input(state);
  const vendorRows=draft.rows.filter(row=>row.kind==='vendor');
  vendorRows[0].amount=600;
  const save=(section,rows=[],cash={})=>applyMonthOpening(state,PEOPLE.owner,{month:'2026-11',section,rows,reason:'Verified',confirm:true,...cash},today);
  const vendor=save('vendor',vendorRows);
  assert.deepEqual(Object.keys(vendor.sections),['vendor']);
  assert.equal(monthOpeningPreview(state,'2026-11',today).confirmed,false);
  assert.equal(supplierBalance(state,state.vendors[0],'2026-11-01'),600);
  assert.equal(salaryRemaining(state,state.payroll[0],'2026-11-01'),400);
  assert.deepEqual(state.cashBalances,[]);
  assert.throws(()=>assertOpenTransactionDate(state,'2026-10-31','vendor'),/closed/);
  assert.doesNotThrow(()=>assertOpenTransactionDate(state,'2026-10-31','salary'));
  assert.doesNotThrow(()=>assertOpenTransactionDate(state,'2026-10-31'));
  state.salaryPayments.push({employee:'s',date:'2026-10-30',amount:100});
  const salaryRows=input(state).rows.filter(row=>row.kind==='salary');
  assert.equal(salaryRows[0].existing,300);
  salaryRows[0].amount=250;
  save('salary',salaryRows);
  assert.equal(salaryRemaining(state,state.payroll[0],'2026-11-01'),250);
  assert.throws(()=>assertOpenTransactionDate(state,'2026-10-31','salary'),/closed/);
  assert.doesNotThrow(()=>assertOpenTransactionDate(state,'2026-10-31'));
  assert.equal(supplierBalance(state,state.vendors[0],'2026-11-01'),600);
  assert.throws(()=>save('cash',[],{openingCash:'',openingBank:50}),/valid opening/);
  save('cash',[],{openingCash:40,openingBank:50});
  assert.equal(monthOpeningPreview(state,'2026-11',today).confirmed,true);
  assert.equal(state.cashBalances[0].openingBank,50);
  assert.throws(()=>assertOpenTransactionDate(state,'2026-10-31'),/closed/);
  assert.equal(state.monthOpenings.filter(row=>row.active).length,1);
  assert.equal(state.monthOpenings.length,3);
});
