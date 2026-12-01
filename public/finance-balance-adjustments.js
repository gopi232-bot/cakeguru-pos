const round = value => Math.round(value * 100) / 100;
export const OPENING_SECTIONS = ['cash','vendor','salary'];
export const openingSectionSaved = (opening, section) => Boolean(opening && (!opening.sections || opening.sections[section]));
export const openingComplete = opening => OPENING_SECTIONS.every(section => openingSectionSaved(opening, section));

export function balanceAdjustments(state, kind, key, through = '9999') {
  return (state.monthOpenings || []).filter(opening => opening.active !== false && opening.date <= through)
    .flatMap(opening => opening.rows.filter(row => row.kind === kind && row.key === key)
      .map(row => ({ ...row, date: opening.date, id: `${opening.id}-${kind}-${key}` })));
}

export function adjustedAmount(state, kind, key, amount, through = '9999') {
  return round(amount + balanceAdjustments(state, kind, key, through).reduce((total, row) => total + row.delta, 0));
}

export function salaryRemaining(state, salary, through = '9999') {
  if (state.live) {
    const key=salaryEmployeeKey(state,salary);
    const account=salaryAccountPosition(state,key,through);
    let credit=Math.max(0,account.paid-account.openingAdjustment-state.payroll.filter(row=>row.date<=through && salaryEmployeeKey(state,row)===key).reduce((n,row)=>n+Math.min(0,adjustedAmount(state,'salary',row.id,row.due,through)),0));
    for(const due of state.payroll.filter(row=>row.date<=through && salaryEmployeeKey(state,row)===key).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id))) {
      const amount=adjustedAmount(state,'salary',due.id,due.due,through);
      const used=Math.min(credit,Math.max(0,amount));credit=round(credit-used);
      if(due.id===salary.id)return round(Math.max(0,amount-used));
    }
    return 0;
  }
  const paid = state.salaryPayments.filter(row => row.employee === salary.id && row.date <= through)
    .reduce((total, row) => total + row.amount, 0);
  return round(adjustedAmount(state, 'salary', salary.id, salary.due, through) - paid);
}

export function salaryEmployeeKey(state,row) {
  return row.employeeId || state.employees?.find(e=>e.code && e.code===row.employeeCode)?.id || `legacy:${String(row.name||row.id).trim().toLowerCase()}`;
}
export function salaryPaymentKey(state,payment) {
  return payment.employeeId || salaryEmployeeKey(state,state.payroll.find(row=>row.id===payment.employee)||{id:payment.employee});
}
export function salaryAccountPosition(state,key,through='9999') {
  const dues=state.payroll.filter(row=>row.date<=through && salaryEmployeeKey(state,row)===key);
  const due=round(dues.reduce((n,row)=>n+adjustedAmount(state,'salary',row.id,row.due,through),0));
  const paid=round(state.salaryPayments.filter(row=>row.date<=through && salaryPaymentKey(state,row)===key).reduce((n,row)=>n+row.amount,0));
  const openingAdjustment=adjustedAmount(state,'salary',`employee:${key}`,0,through);
  const balance=round(due+openingAdjustment-paid);
  return {key,due,paid,openingAdjustment,balance,pending:Math.max(0,balance),advance:Math.max(0,-balance)};
}
export function salaryAccounts(state,through='9999') {
  const accounts=new Map((state.employees||[]).map(e=>[e.id,{key:e.id,name:e.name,employeeId:e.id}]));
  for(const row of state.payroll.filter(row=>row.date<=through)){
    const key=salaryEmployeeKey(state,row);if(!accounts.has(key))accounts.set(key,{key,name:row.name||row.employeeCode||'Historical employee',employeeId:row.employeeId});
  }
  return [...accounts.values()].map(row=>({...row,...salaryAccountPosition(state,row.key,through)})).sort((a,b)=>b.pending-a.pending||b.advance-a.advance||a.name.localeCompare(b.name));
}

export function vendorOpeningConfirmed(state, vendor, through = '9999') {
  return vendor.openingConfirmed || balanceAdjustments(state, 'vendor', vendor.id, through).length > 0;
}

export function assertOpenTransactionDate(state, date, section) {
  const latest = (state.monthOpenings || []).filter(row => row.active !== false)
    .filter(row => openingComplete(row) || section && openingSectionSaved(row, section))
    .map(row => row.date).sort().at(-1);
  if (latest && date < latest) throw new Error(`Earlier financial entry is closed through ${latest}. Ask the Owner to correct the opening balance.`);
}
