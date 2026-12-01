import { SHOP_BUDGETS, monthEnd, validDate, freeCash, missingOutletSalesDays } from './finance-workspace-model.js';
import { OUTLETS, cashPosition } from './finance-prototype-model.js';
import { commitmentLine, commitmentActuals, approvedVendorBudgetPlan, vendorPurchaseBudgetEnabled } from './finance-commitments-model.js';
import { adjustedAmount, salaryRemaining, salaryAccounts } from './finance-balance-adjustments.js';
const sum=(rows,key)=>Math.round(rows.reduce((n,r)=>n+Number(r[key]||0),0)*100)/100;
const fail=message=>{throw new Error(message);};
export const indiaToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const EXPENSE_CATEGORIES=['Rent','Electricity','Interest','Other expenses','Loan principal'];
export function initializeMonthly(state) {
  // Freeze the imported plan once. Later changes are dated approved revisions.
  state.budgetBaseline ||= {shop:{...state.budgets},vendors:Object.fromEntries(state.vendors.map(v=>[v.id,v.budget||0]))};
  state.budgetRequests ||= [];state.monthReports ||= [];state.expenseDues ||= [];state.expenseSubcategories ||= [];
  return state;
}
export function budgetPlan(state,month) {
  const base=state.budgetBaseline||{shop:state.budgets,vendors:Object.fromEntries(state.vendors.map(v=>[v.id,v.budget||0]))};
  const plan={shop:{...base.shop},vendors:{...base.vendors},children:{},commitments:{},removed:{shop:[],vendors:[],children:[]}};
  for(const change of (state.budgetRequests||[]).filter(r=>r.status==='Approved'&&r.month<=month).sort((a,b)=>a.month.localeCompare(b.month)||a.sequence-b.sequence))plan[change.scope][change.key]=change.amount;
  for(const removal of (state.budgetRequests||[]).filter(r=>r.operation==='Remove'&&r.status==='Approved'&&r.month<=month))if(plan.removed[removal.scope]){plan.removed[removal.scope].push(removal.key);plan[removal.scope][removal.key]=0;}
  const vendorPlan=approvedVendorBudgetPlan(state,month);plan.vendors=vendorPlan.vendors;plan.removed.vendors=vendorPlan.removed;
  if(vendorPurchaseBudgetEnabled(state,month)){plan.shop.Purchases=vendorPlan.total;plan.removed.shop=plan.removed.shop.filter(key=>key!=='Purchases');}
  return plan;
}
export function subcategoryName(state,id) {return (state.expenseSubcategories||[]).find(c=>c.id===id)?.name||'Unassigned';}
// Owner, Finance and Purchase read the same approved allocations and pending proposals.
export function vendorBudgetRows(state,month) {
  const plan=budgetPlan(state,month);
  return state.vendors.filter(v=>!plan.removed.vendors.includes(v.id)).map(v=>{
    const budget=plan.vendors[v.id]||0,actual=sum(state.purchases.filter(p=>p.vendor===v.id&&p.date.startsWith(month)),'amount');
    return {id:v.id,name:v.name,budget,actual,remaining:Math.round((budget-actual)*100)/100,used:budget?100*actual/budget:null,
      pending:(state.budgetRequests||[]).filter(r=>r.scope==='vendors'&&r.key===v.id&&r.status==='Pending').sort((a,b)=>a.month.localeCompare(b.month)||a.sequence-b.sequence)};
  });
}
export function expenseBreakdown(state,month,parent) {
  const plan=budgetPlan(state,month),bills=[...state.expenses.filter(e=>!e.expenseDueId),...(state.expenseDues||[])].filter(e=>e.category===parent&&e.date.startsWith(month));
  const rows=(state.expenseSubcategories||[]).filter(c=>c.parent===parent&&!plan.removed.children.includes(c.id)).map(c=>({...c,budget:plan.children[c.id]||0,actual:sum(bills.filter(e=>e.subcategory===c.id),'amount')}));
  const allocated=sum(rows,'budget'),assigned=sum(rows,'actual');
  return {rows,allocated,unallocated:Math.round(((plan.shop[parent]||0)-allocated)*100)/100,unassigned:Math.round((sum(bills,'amount')-assigned)*100)/100};
}
function validateAllocations(state) {
  for(const month of new Set([state.startDate.slice(0,7),...state.budgetRequests.filter(r=>r.status==='Approved').map(r=>r.month)])) {
    const plan=budgetPlan(state,month);
    for(const parent of EXPENSE_CATEGORIES) {
      const allocated=(state.expenseSubcategories||[]).filter(c=>c.parent===parent).reduce((total,c)=>total+(plan.children[c.id]||0),0);
      if(allocated>(plan.shop[parent]||0)+0.001)fail(`Subcategory budgets exceed the approved ${parent} total in ${month}. Increase the main budget or reduce allocations first.`);
    }
  }
}
export function monthlyActual(state,month) {
  const rows=items=>items.filter(r=>r.date.startsWith(month));
  const costs=Object.fromEntries(Object.keys(SHOP_BUDGETS).map(k=>[k,0]));
  costs.Purchases=sum(rows(state.purchases),'amount');costs.Salaries=sum(rows(state.payroll).filter(row=>!row.openingBalance),'due');
  for(const row of [...rows(state.expenses).filter(r=>!r.expenseDueId),...rows(state.expenseDues||[])])costs[row.category]=(costs[row.category]||0)+row.amount;
  return costs;
}
export function dashboardActivity(state, month) {
  const inMonth = rows => rows.filter(row => row.date.startsWith(month));
  const costs = monthlyActual(state, month);
  const dayBook = dayBookActuals(state, month);
  const otherExpenses = sum(Object.entries(costs)
    .filter(([category]) => !['Purchases', 'Salaries', 'Loan principal'].includes(category))
    .map(([, amount]) => ({ amount })), 'amount');
  const salariesPaid = sum(inMonth(state.salaryPayments), 'amount');
  const suppliersPaid = sum(inMonth(state.payments), 'amount');
  return {
    sales: dayBook?.gross ?? sum(inMonth(state.sales), 'sales'),
    salesFromDayBook: Boolean(dayBook),
    purchases: costs.Purchases,
    otherExpenses,
    totalExpenses: Math.round((costs.Purchases + costs.Salaries + otherExpenses) * 100) / 100,
    salariesDue: costs.Salaries,
    salariesPaid,
    suppliersPaid,
    paidOut: Math.round((salariesPaid + suppliersPaid + sum(inMonth(state.expenses), 'amount')) * 100) / 100,
  };
}
export function expenseOutstanding(state,asOf) {
  return (state.expenseDues||[]).filter(r=>r.date<=asOf).map(r=>({...r,remaining:Math.round((adjustedAmount(state,'expense',r.id,r.amount,asOf)-sum(state.expenses.filter(p=>p.expenseDueId===r.id&&p.date<=asOf),'amount'))*100)/100}));
}
function amount(value) {if(value===''||value===null||value===undefined||!Number.isFinite(Number(value))||Number(value)<0||Number(value)>100000000)fail('Enter a valid amount.');return Math.round(Number(value)*100)/100;}
export function monthlyRecord(state,person,kind,input,today=indiaToday()) {
  initializeMonthly(state);
  if(kind==='salaryBudgetLine') {
    if(person.role!=='finance')fail('Only finance chooses the budget line for salary dues.');
    const line=commitmentLine(state,input.month,String(input.key||''));
    if(!line||line.costCategory!=='Salaries')fail('Choose a salary line from the budget plan.');
    state.salaryBudgetLine=line.id;
    state.activity.unshift({date:today,by:person.name,action:'Chose the budget line for salary dues',detail:line.name});
    return;
  }
  if(kind==='expenseSubcategory') {
    if(person.role!=='finance')fail('Only finance can add expense subcategories.');
    if(!EXPENSE_CATEGORIES.includes(input.parent))fail('Choose a main expense category.');
    const name=String(input.name||'').trim();if(!name||name.length>80)fail('Enter a subcategory name of 1 to 80 characters.');
    if(!OUTLETS.includes(input.outlet))fail('Choose the location for this subcategory.');
    if(state.expenseSubcategories.some(c=>c.parent===input.parent&&c.name.toLowerCase()===name.toLowerCase()))fail('That subcategory already exists under this main category.');
    // Validate the optional proposal before changing state, including for direct model callers.
    const proposed=amount(input.amount??0);
    if(proposed>0&&(!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month||'')||`${input.month}-01`<state.startDate))fail('Choose a valid budget month.');
    const row={id:crypto.randomUUID(),parent:input.parent,name,outlet:input.outlet,by:person.name};state.expenseSubcategories.push(row);
    if(proposed>0)state.budgetRequests.push({id:crypto.randomUUID(),sequence:state.budgetRequests.length+1,scope:'children',key:row.id,month:input.month,amount:proposed,status:'Pending',by:person.name,at:new Date().toISOString()});
  } else if(kind==='budgetRemoveRequest') {
    const scope=input.scope,key=String(input.key||''),plan=budgetPlan(state,input.month);
    if(!(person.role==='finance'&&['shop','children','commitments','vendors'].includes(scope)||person.role==='purchase'&&scope==='vendors'))fail('Only the responsible department can request this budget removal.');
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month||'')||`${input.month}-01`<state.startDate)fail('Choose a valid budget month.');
    const item=scope==='commitments'?commitmentLine(state,input.month,key):scope==='vendors'?state.vendors.find(v=>v.id===key):scope==='children'?state.expenseSubcategories.find(c=>c.id===key):Object.hasOwn(SHOP_BUDGETS,key)?{name:key}:null;
    if(!item||plan.removed[scope]?.includes(key))fail('Choose an active budget item.');
    if(vendorPurchaseBudgetEnabled(state,input.month)&&(scope==='shop'&&key==='Purchases'||scope==='commitments'&&item.costCategory==='Purchases'))fail('The purchase budget is calculated from approved vendor allocations. Change individual vendor budgets instead.');
    const reason=String(input.reason||'').trim();if(!reason||reason.length>300)fail('Enter a reason for removal, up to 300 characters.');
    if(state.budgetRequests.some(r=>r.scope===scope&&r.key===key&&r.month===input.month&&r.status==='Pending'))fail('A change for this budget and month is already awaiting approval.');
    state.budgetRequests.push({id:crypto.randomUUID(),sequence:state.budgetRequests.length+1,scope,key,month:input.month,amount:0,operation:'Remove',label:item.name,reason,status:'Pending',by:person.name,at:new Date().toISOString()});
  } else if(kind==='budgetRequest') {
    const scope=input.scope,key=String(input.key||'');
    if((['shop','children','commitments'].includes(scope)&&person.role!=='finance')||(scope==='vendors'&&person.role!=='purchase')||!['shop','vendors','children','commitments'].includes(scope))fail('Only the responsible department can propose this budget.');
    if(scope==='shop'&&!Object.hasOwn(SHOP_BUDGETS,key)||scope==='vendors'&&!state.vendors.some(v=>v.id===key))fail('Choose a valid budget.');
    if(scope==='children'&&!state.expenseSubcategories.some(c=>c.id===key))fail('Choose a valid expense subcategory.');
    if(scope==='commitments'&&!commitmentLine(state,input.month,key))fail('Choose a valid imported budget item.');
    if(vendorPurchaseBudgetEnabled(state,input.month)&&(scope==='shop'&&key==='Purchases'||scope==='commitments'&&commitmentLine(state,input.month,key)?.costCategory==='Purchases'))fail('The purchase budget is calculated from approved vendor allocations. Change individual vendor budgets instead.');
    if(budgetPlan(state,input.month).removed[scope]?.includes(key))fail('This budget item has been removed.');
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month||'')||`${input.month}-01`<state.startDate)fail('Choose a valid budget month.');
    if(state.budgetRequests.some(r=>r.scope===scope&&r.key===key&&r.month===input.month&&r.status==='Pending'))fail('A change for this budget and month is already awaiting approval.');
    const row={id:crypto.randomUUID(),sequence:state.budgetRequests.length+1,scope,key,month:input.month,amount:amount(input.amount),status:'Pending',by:person.name,at:new Date().toISOString()};state.budgetRequests.push(row);
  } else if(kind==='budgetDecision') {
    if(person.role!=='owner')fail('Only the owner approves budgets.');
    const row=state.budgetRequests.find(r=>r.id===input.id);if(!row||row.status!=='Pending')fail('This request is no longer pending.');
    if(!['Approved','Rejected'].includes(input.decision))fail('Choose approve or reject.');
    if(input.decision==='Approved'&&row.scope!=='commitments') {const candidate=structuredClone(state);candidate.budgetRequests.find(r=>r.id===row.id).status='Approved';validateAllocations(candidate);}
    row.status=input.decision;row.reviewedBy=person.name;row.reviewedAt=new Date().toISOString();
    if(row.status==='Approved'&&row.operation==='Remove')for(const other of state.budgetRequests.filter(r=>r.id!==row.id&&r.status==='Pending'&&r.scope===row.scope&&r.key===row.key&&r.month>=row.month))Object.assign(other,{status:'Rejected',reviewedBy:person.name,reviewedAt:row.reviewedAt,reason:'Item removed from budget'});
  } else if(kind==='expenseBill') {
    if(!['finance','cashier'].includes(person.role))fail('This task belongs to finance.');
    if(!validDate(input.date)||input.date<state.startDate||input.date>today)fail('Choose a valid expense date.');
    if(!EXPENSE_CATEGORIES.includes(input.category))fail('Choose an expense category.');
    if(!validDate(input.dueDate)||input.dueDate<input.date)fail('Choose a valid payment due date.');
    const outlet=person.role==='cashier'?person.outlet:'Whole bakery';
    if(person.role==='cashier'&&!OUTLETS.includes(outlet))fail('Choose a location.');
    const child=input.subcategory?state.expenseSubcategories.find(c=>c.id===input.subcategory):null;
    if(input.subcategory&&(!child||child.parent!==input.category||person.role==='cashier'&&child.outlet!==outlet))fail('Choose a subcategory belonging to this expense category.');
    const budgetItem=input.budgetLine?commitmentLine(state,input.date.slice(0,7),input.budgetLine):null;
    if(input.budgetLine&&(!budgetItem||budgetItem.costCategory!==input.category||person.role!=='finance'))fail('Choose a matching budget item for this expense.');
    if(typeof input.description!=='string'||!input.description.trim()||input.description.length>200)fail('Enter an expense description.');
    const total=amount(input.amount),paid=amount(input.paidNow);if(total<=0||paid>total)fail('Payment must not exceed the expense.');
    if(person.role==='cashier'&&(input.category!=='Other expenses'||paid!==total||input.mode!=='Cash'))fail('Cashiers record paid cash petty expenses only.');
    if(paid>0&&!['Bank','UPI','Cash'].includes(input.mode))fail('Choose a payment mode.');
    if(person.role==='cashier'&&state.sales.some(s=>s.date===input.date&&s.outlet===outlet&&s.status==='Reviewed'))fail('This day has been reviewed. Ask finance to check it.');
    const row={id:crypto.randomUUID(),date:input.date,dueDate:input.dueDate,category:input.category,subcategory:child?.id||'',budgetLine:budgetItem?.id||'',description:input.description.trim(),outlet,amount:total,by:person.name};state.expenseDues.push(row);
    if(paid>0)state.expenses.push({...row,id:crypto.randomUUID(),expenseDueId:row.id,amount:paid,mode:input.mode,drawerUnassigned:person.role==='finance'});
    if(person.role==='cashier'&&paid>0&&input.mode==='Cash')for(const s of state.sales)if(s.date===input.date&&s.outlet===outlet)s.status='Submitted';
  } else if(kind==='expensePayment') {
    if(person.role!=='finance')fail('Only finance can settle unpaid expenses.');
    const due=expenseOutstanding(state,input.date).find(r=>r.id===input.id),paid=amount(input.amount);
    if(!due||!validDate(input.date)||input.date<state.startDate||input.date>today||paid<=0||paid>due.remaining)fail('Check the payment date and remaining expense balance.');
    if(!['Bank','UPI','Cash'].includes(input.mode))fail('Choose a payment mode.');
    state.expenses.push({...due,id:crypto.randomUUID(),expenseDueId:due.id,date:input.date,amount:paid,mode:input.mode,by:person.name,outlet:'Whole bakery',drawerUnassigned:true});
  } else if(kind==='finalReport') {
    if(person.role!=='owner')fail('Only the owner can finalise the month snapshot.');
    const report=ownerSnapshot(state,input.month,today);if(report.to>=today)fail('Finalise after the last day of the month.');
    if(report.checks.length)fail('Complete the month-end checks before finalising: '+report.checks.join('; '));
    state.monthReports.push({id:crypto.randomUUID(),month:input.month,at:new Date().toISOString(),by:person.name,report});
  } else fail('Unknown monthly action.');
  state.activity.unshift({date:today,by:person.name,action:{budgetRemoveRequest:'Requested removal from monthly budget',expenseSubcategory:'Added expense subcategory',budgetRequest:'Proposed monthly budget',budgetDecision:'Reviewed monthly budget',expenseBill:'Recorded expense bill',expensePayment:'Paid outstanding expense',finalReport:'Finalised owner snapshot'}[kind],detail:input.name||input.month||input.key||input.description||input.id||''});
}
export function dayBookActuals(state, month, through = monthEnd(month)) {
  const book = state.dayBooks?.find(entry => entry.month === month);
  if (!book) return null;
  const days = new Map();
  for (const row of book.sales) {
    if (row.date > through) continue;
    if (!days.has(row.date)) days.set(row.date, { date: row.date, channels: [0, 0, 0, 0, 0, 0], cash: 0, bank: 0, fees: 0 });
    const day = days.get(row.date);
    row.channels.forEach((value, index) => { day.channels[index] += value; });
    for (const key of ['cash', 'bank', 'fees']) day[key] += row[key];
  }
  const daily = [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map(day => ({
    date: day.date, channels: day.channels.map(value => value / 100),
    cash: day.cash / 100, bank: day.bank / 100, fees: day.fees / 100,
    gross: (day.cash + day.bank + day.fees) / 100,
  }));
  return { daily, gross: sum(daily, 'gross'), fees: sum(daily, 'fees'), cash: sum(daily, 'cash'), bank: sum(daily, 'bank'),
    observations: book.observations.filter(row => row.date <= through) };
}

export function ownerSnapshot(state,month,today=indiaToday()) {
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month||'')||`${month}-01`<state.startDate)fail('Choose a reporting month on or after the start date.');
  const to=monthEnd(month),from=`${month}-01`,cutoff=to<today?to:today;
  const inMonth=rows=>rows.filter(r=>r.date>=from&&r.date<=cutoff),plan=budgetPlan(state,month),costs=monthlyActual(state,month),cash=freeCash(state,month,cutoff);
  const sales=inMonth(state.sales),salaries=state.payroll.filter(p=>p.date<=cutoff),unpaidSalary=sum(salaryAccounts(state,cutoff),'pending');
  const expenses=expenseOutstanding(state,cutoff),checks=[];
  const dayBook = dayBookActuals(state, month, cutoff);
  const imported=commitmentActuals(state,month);
  if(imported?.unassigned)checks.push('Classify unassigned expense costs before finalising');
  const missingDays=missingOutletSalesDays(state,month,cutoff).length;
  if(missingDays)checks.push(`${missingDays} outlet days not entered`);
  if(!cash.monthEnd||cash.actual===null)checks.push('Month-end cash and bank balances required');
  if(cash.missing)checks.push(`${cash.missing} supplier opening / credit details incomplete`);
  const pendingBills=state.purchases.filter(p=>p.date<=cutoff&&!p.reviewed).length;if(pendingBills)checks.push(`${pendingBills} supplier bills awaiting review`);
  const unreviewed=sales.filter(s=>s.status!=='Reviewed').length;if(unreviewed)checks.push(`${unreviewed} daily collections awaiting review`);
  const pendingCashier=(state.cashierSubmissions||[]).filter(row=>row.status==='Pending'&&row.date<=cutoff).length;
  if(pendingCashier)checks.push(`${pendingCashier} cashier submissions awaiting Finance review`);
  const missingSalary=state.employees.filter(e=>!state.payroll.some(p=>!p.openingBalance&&p.employeeId===e.id&&p.date.startsWith(month))).length;if(missingSalary)checks.push(`${missingSalary} employee salary dues missing (enter zero if none)`);
  const pendingBudgets=(state.budgetRequests||[]).filter(r=>r.status==='Pending'&&r.month<=month).length;if(pendingBudgets)checks.push(`${pendingBudgets} budget changes awaiting decision`);
  if(cash.variance!==null&&Math.abs(cash.variance)>0.01)checks.push('Cash / bank reconciliation difference to resolve');
  const vendorRows=cash.vendors.map(v=>({...v,budget:plan.vendors[v.id]||0,purchases:sum(inMonth(state.purchases).filter(p=>p.vendor===v.id),'amount')}));
  return {month,from,to,cutoff,checks,missingDays,missingSalary,dayBookGross:dayBook?.gross,cash:{actual:cash.actual,asOf:cash.asOf,monthEnd:cash.monthEnd,free:cash.free,supplierNeed:cash.supplierNeed,collections:cash.collections,outflow:cash.outflow,variance:cash.variance,calculated:cash.calculated},sales:sum(sales,'sales'),salaryOutstanding:unpaidSalary,salaryAdvances:sum(salaryAccounts(state,cutoff),'advance'),expenseOutstanding:sum(expenses,'remaining'),maturedExpenses:sum(expenses.filter(e=>e.dueDate<=cutoff),'remaining'),supplierOutstanding:sum(vendorRows.map(v=>({amount:Math.max(0,v.outstanding)})),'amount'),supplierAdvances:sum(vendorRows.map(v=>({amount:Math.max(0,-v.outstanding)})),'amount'),shop:imported?[...imported.groups,...(imported.unassigned?[{key:'Unassigned costs',budget:0,actual:imported.unassigned}]:[])]:Object.keys(SHOP_BUDGETS).map(key=>({key,budget:plan.shop[key]||0,actual:costs[key]||0})),vendors:vendorRows.map(({name,budget,purchases,outstanding,matured,excess,required})=>({name,budget,purchases,outstanding,matured,excess,required})),outlets:OUTLETS.slice(0,2).map(name=>({name,sales:sum(sales.filter(s=>s.outlet===name),'sales'),cashDifference:sales.some(s=>s.outlet===name&&cashPosition(state,s).difference===null)?null:sum(sales.filter(s=>s.outlet===name).map(s=>({amount:cashPosition(state,s).difference})),'amount')}))};
}
