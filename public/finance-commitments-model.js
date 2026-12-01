const sum=(rows,key)=>Math.round(rows.reduce((n,r)=>n+Number(r[key]||0),0)*100)/100;
export const vendorPurchaseBudgetEnabled=(state,month)=>state.purchaseBudgetBasis?.method==='approved-vendors'&&state.purchaseBudgetBasis.from<=month;
export function approvedVendorBudgetPlan(state,month) {
  const vendors={...(state.budgetBaseline?.vendors||Object.fromEntries(state.vendors.map(v=>[v.id,v.budget||0])))};
  const changes=(state.budgetRequests||[]).filter(r=>r.scope==='vendors'&&r.status==='Approved'&&r.month<=month).sort((a,b)=>a.month.localeCompare(b.month)||a.sequence-b.sequence);
  for(const row of changes)vendors[row.key]=row.amount;
  const removed=[...new Set(changes.filter(r=>r.operation==='Remove').map(r=>r.key))];
  for(const id of removed)vendors[id]=0;
  const active=state.vendors.filter(v=>!removed.includes(v.id));
  return {vendors,removed,count:active.length,total:sum(active.map(v=>({amount:vendors[v.id]||0})),'amount')};
}
export function activeCommitmentPlan(state,month) {
  const plan=(state.commitmentPlans||[]).filter(p=>p.month<=month).sort((a,b)=>b.month.localeCompare(a.month)||b.sequence-a.sequence)[0];
  if(!plan)return null;
  const copy=structuredClone(plan);
  const retired=new Set((state.commitmentRetirements||[]).filter(r=>r.from<=month).map(r=>r.id));
  for(const r of (state.budgetRequests||[]).filter(r=>r.scope==='commitments'&&r.operation==='Remove'&&r.status==='Approved'&&r.month<=month))retired.add(r.key);
  const derived=vendorPurchaseBudgetEnabled(state,month);
  copy.lines=copy.lines.filter(l=>!retired.has(l.id)||(derived&&l.costCategory==='Purchases'));
  for(const change of (state.budgetRequests||[]).filter(r=>r.scope==='commitments'&&r.status==='Approved'&&r.month>=plan.month&&r.month<=month).sort((a,b)=>a.month.localeCompare(b.month)||a.sequence-b.sequence)){
    const line=copy.lines.find(l=>l.id===change.key);if(line)line.amount=change.amount;
  }
  if(derived){
    const purchases=copy.lines.filter(l=>l.costCategory==='Purchases');
    if(purchases.length){const total=approvedVendorBudgetPlan(state,month).total;for(const [index,line]of purchases.entries())Object.assign(line,{amount:index===0?total:0,derived:true});}
  }
  copy.total=sum(copy.lines,'amount');return copy;
}
export function commitmentLine(state,month,id) {return activeCommitmentPlan(state,month)?.lines.find(l=>l.id===id);}
export function commitmentActuals(state,month) {
  const plan=activeCommitmentPlan(state,month);if(!plan)return null;
  const lines=plan.lines.map(l=>({...l,actual:0}));
  // R123: salary dues count against the line Finance chose. With no choice, the only salary line takes them.
  const salaryLines=lines.filter(l=>l.costCategory==='Salaries');
  const salaryLine=state.salaryBudgetLine?salaryLines.find(l=>l.id===state.salaryBudgetLine):salaryLines.length===1?salaryLines[0]:null;
  const groups=[...new Set(lines.map(l=>l.main))].map(key=>({key,budget:sum(lines.filter(l=>l.main===key),'amount'),actual:0}));
  const unallocatedItems = new Map();
  let unassigned=0;
  const costs=[...state.purchases.map(r=>({...r,costCategory:'Purchases',costAmount:r.amount})),...state.payroll.filter(r=>!r.openingBalance).map(r=>({...r,costCategory:'Salaries',costAmount:r.due})),...state.expenses.filter(r=>!r.expenseDueId).map(r=>({...r,costCategory:r.category,costAmount:r.amount})),...(state.expenseDues||[]).map(r=>({...r,costCategory:r.category,costAmount:r.amount}))].filter(r=>r.date.startsWith(month));
  for(const row of costs){
    const line=row.budgetLine?lines.find(l=>l.id===row.budgetLine&&l.costCategory===row.costCategory)
      :row.costCategory==='Salaries'?salaryLine:null;
    if(line){line.actual+=row.costAmount;groups.find(g=>g.key===line.main).actual+=row.costAmount;}
    else {
      const matchingLines = lines.filter(l => l.costCategory === row.costCategory);
      const matchingGroups = new Set(matchingLines.map(l => l.main));
      if (matchingGroups.size !== 1) {
        unassigned += row.costAmount;
        continue;
      }
      const main = matchingLines[0].main;
      groups.find(g => g.key === main).actual += row.costAmount;
      const subs = new Set(matchingLines.map(l => l.sub));
      const item = unallocatedItems.get(row.costCategory) || {
        main, sub: subs.size === 1 ? matchingLines[0].sub : null, category: row.costCategory, actual: 0,
      };
      item.actual += row.costAmount;
      unallocatedItems.set(row.costCategory, item);
    }
  }
  for(const row of [...lines,...groups])row.actual=Math.round(row.actual*100)/100;
  const unallocated = [...unallocatedItems.values()].map(row => ({ ...row, actual: Math.round(row.actual * 100) / 100 }));
  return {plan,lines,groups,unallocated,unassigned:Math.round(unassigned*100)/100,totalActual:sum(costs,'costAmount')};
}
