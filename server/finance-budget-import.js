import XLSX from 'xlsx';
import {createHash} from 'node:crypto';
import {activeCommitmentPlan,approvedVendorBudgetPlan} from '../public/finance-commitments-model.js';
const MAIN=['People & professional services','Premises & utilities','Purchases & suppliers','Vehicles & travel','Loans, interest & taxes','Administration & marketing'];
const headers=['Main Category','Subcategory','Item / Vendor / Person','Location','Monthly Budget INR','Payment Frequency'];
function fail(message){throw new Error(message);}
export function parseOwnerBudgetCsv(csv,month) {
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month||'')||month<'2026-10')fail('Choose a valid budget month from October 2026.');
  if(!Buffer.isBuffer(csv)||csv.length>1024*1024)fail('Budget CSV must be no larger than 1 MB.');
  const book=XLSX.read(csv,{type:'buffer',raw:true}),grid=XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{header:1,defval:'',blankrows:false});
  const headings=grid.shift()?.map(h=>String(h).replace(/^\uFEFF/,'').trim())||[];
  if(headers.some(h=>!headings.includes(h)))fail('CSV must include: '+headers.join(', '));
  if(!grid.length||grid.length>500)fail('CSV must contain 1 to 500 budget rows.');
  const seen=new Set();
  const lines=grid.map((row,index)=>{
    const entry=Object.fromEntries(headings.map((h,i)=>[h,String(row[i]??'').trim()])),main=entry[headers[0]],sub=entry[headers[1]],name=entry[headers[2]],location=entry[headers[3]],value=entry[headers[4]],frequency=entry[headers[5]];
    if(!MAIN.includes(main)||!sub||sub.length>100||!name||name.length>160||!location||location.length>120||!frequency||frequency.length>100)fail(`Check category, item, location and frequency on CSV row ${index+2}.`);
    if(!/^\d+(\.\d{1,2})?$/.test(value)||Number(value)>100000000)fail(`Enter a valid non-negative monthly budget on CSV row ${index+2}. Blank amounts are not zero.`);
    const identity=[main,sub,name].map(v=>v.toLowerCase()).join('\n');if(seen.has(identity))fail(`Duplicate budget item on CSV row ${index+2}.`);seen.add(identity);
    let costCategory='Other expenses';
    if(main==='Purchases & suppliers')costCategory='Purchases';
    else if(main==='People & professional services'&&['Salaries','Leadership remuneration'].includes(sub))costCategory='Salaries';
    else if(main==='Premises & utilities'&&['Rent','Electricity'].includes(sub))costCategory=sub;
    else if(main==='Loans, interest & taxes'&&sub==='Loan repayments')costCategory='Loan principal';
    else if(main==='Loans, interest & taxes'&&sub==='Monthly HL Interest')costCategory='Interest';
    return {id:'commitment-'+createHash('sha256').update(identity).digest('hex').slice(0,24),main,sub,name,location,amount:Number(value),frequency,costCategory};
  });
  const sourceHash=createHash('sha256').update(csv).digest('hex');
  return {id:createHash('sha256').update(month+':'+sourceHash).digest('hex'),sourceHash,month,lines,total:Math.round(lines.reduce((n,l)=>n+l.amount,0)*100)/100};
}
// Caller must take a database backup before applying an owner-directed import.
export function applyOwnerBudgetImport(db,input) {
  if(!input||typeof input.csv!=='string')fail('Budget CSV payload is required.');
  const plan=parseOwnerBudgetCsv(Buffer.from(input.csv,'base64'),input.month);
  db.exec('BEGIN IMMEDIATE');
  try{
    const saved=db.prepare('SELECT revision,body FROM finance_workspace WHERE id=1').get(),state=JSON.parse(saved.body);
    state.commitmentPlans ||= [];
    if(state.commitmentPlans.some(p=>p.id===plan.id)){db.exec('COMMIT');return {status:'Already applied',id:plan.id,month:plan.month,total:plan.total,lines:plan.lines.length};}
    const entry={...plan,sequence:state.commitmentPlans.length+1,approvedBy:'Owner-directed CSV import',approvedAt:new Date().toISOString(),filename:String(input.filename||'Owner budget CSV').slice(0,180)};
    state.commitmentPlans.push(entry);
    state.activity.unshift({date:new Date().toISOString().slice(0,10),by:'Owner',action:'Approved CSV budget plan',detail:`${plan.month} · ${plan.lines.length} items · ${plan.total} INR`});
    db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
    db.prepare('INSERT INTO finance_audit(at,department,action,detail) VALUES(?,?,?,?)').run(new Date().toISOString(),'owner','Approved CSV budget import',`${plan.month} · ${plan.id} · ${plan.total} INR`);
    db.exec('COMMIT');return {status:'Applied',id:plan.id,month:plan.month,total:plan.total,lines:plan.lines.length};
  }catch(e){db.exec('ROLLBACK');throw e;}
}

// Explicit owner maintenance request, after the hosted entry point's database backup.
// Retain original plan/history; retire duplicate commitments from the specified month.
export function applyOwnerBudgetItemRemoval(db,input) {
  if(input?.authorization!=='Owner requested removal of Laundry - Rooms, House Keeping Material and Two Wheeler Maintenance on 2026-11-05'||input?.month!=='2026-10')fail('Explicit owner authorization for the October duplicate budget correction is required.');
  const id=createHash('sha256').update(input.authorization+':'+input.month).digest('hex');
  db.exec('BEGIN IMMEDIATE');
  try{
    const state=JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
    state.budgetMaintenance ||= [];
    const prior=state.budgetMaintenance.find(r=>r.id===id);if(prior){db.exec('COMMIT');return {...prior,status:'Already applied'};}
    const before=activeCommitmentPlan(state,input.month);if(!before)fail('The approved October budget was not found.');
    const targets=[{main:'Premises & utilities',sub:'Housekeeping',name:'Laundry - Rooms',amount:20000},{main:'Premises & utilities',sub:'Housekeeping',name:'House Keeping Material',amount:20000},{main:'Vehicles & travel',sub:'Vehicle maintenance',name:'Two Wheeler Maintenance',amount:10000}],names=targets.map(t=>t.name);
    const lines=targets.map(target=>{
      const matches=before.lines.filter(l=>l.main===target.main&&l.sub===target.sub&&l.name===target.name);
      if(matches.length!==1||matches[0].amount!==target.amount)fail('Selected budget changed; review the current items before removal.');
      return matches[0];
    });
    const at=new Date().toISOString();state.commitmentRetirements ||= [];
    for(const line of lines)state.commitmentRetirements.push({id:line.id,name:line.name,from:input.month,approvedBy:'Owner',at,reason:line.name==='Two Wheeler Maintenance'?'Removed at Owner request':'Already included in purchase budget',previousAmount:line.amount});
    // Preserve requests as history, but do not leave a removed item's request actionable.
    for(const request of state.budgetRequests.filter(r=>r.scope==='commitments'&&r.status==='Pending'&&lines.some(l=>l.id===r.key)))Object.assign(request,{status:'Rejected',reviewedBy:'Owner',reviewedAt:at,reason:'Item removed at Owner request'});
    const after=activeCommitmentPlan(state,input.month);
    const receipt={id,status:'Applied',month:input.month,removed:names,reduction:before.total-after.total,beforeTotal:before.total,afterTotal:after.total,remainingItems:after.lines.length,at};
    state.budgetMaintenance.push(receipt);
    state.activity.unshift({date:at.slice(0,10),by:'Owner',action:'Removed Owner-selected budget items',detail:names.join(' and ')+' · 50000 INR monthly reduction'});
    db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
    db.prepare('INSERT INTO finance_audit(at,department,action,detail) VALUES(?,?,?,?)').run(at,'owner','Removed Owner-selected budget items',JSON.stringify(receipt));
    db.exec('COMMIT');return receipt;
  }catch(e){db.exec('ROLLBACK');throw e;}
}


// Explicit Owner instruction supersedes the old fixed purchase envelope; retain source history.
export function applyOwnerVendorPurchaseBudget(db,input){
  if(input?.month!=='2026-10'||input.authorization!=='Owner requested purchase budget equal approved vendor allocations on 2026-11-05')fail('Explicit Owner authorization for the vendor-derived purchase budget is required.');
  const id=createHash('sha256').update(input.authorization+input.month).digest('hex');
  db.exec('BEGIN IMMEDIATE');
  try{
    const state=JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);state.budgetMaintenance ||= [];
    const prior=state.budgetMaintenance.find(r=>r.id===id);if(prior){db.exec('COMMIT');return {...prior,status:'Already applied'};}
    const before=activeCommitmentPlan(state,input.month);if(!before)fail('The approved October plan was not found.');
    const purchaseIds=new Set(before.lines.filter(l=>l.costCategory==='Purchases').map(l=>l.id));if(!purchaseIds.size)fail('The purchase category was not found.');
    const at=new Date().toISOString();state.purchaseBudgetBasis={method:'approved-vendors',from:input.month,approvedBy:'Owner',at};
    for(const request of state.budgetRequests.filter(r=>r.status==='Pending'&&(r.scope==='shop'&&r.key==='Purchases'||r.scope==='commitments'&&purchaseIds.has(r.key))))Object.assign(request,{status:'Rejected',reviewedBy:'Owner',reviewedAt:at,reason:'Purchase total now follows approved vendor allocations'});
    const after=activeCommitmentPlan(state,input.month),vendors=approvedVendorBudgetPlan(state,input.month);
    const receipt={id,status:'Applied',month:input.month,purchaseBudget:vendors.total,vendors:vendors.count,beforeTotal:before.total,afterTotal:after.total,at};
    state.budgetMaintenance.push(receipt);state.activity.unshift({date:at.slice(0,10),by:'Owner',action:'Purchase budget now follows approved vendors',detail:`${input.month} · ${vendors.total} INR · ${vendors.count} active vendor allocations`});
    db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));db.prepare('INSERT INTO finance_audit(at,department,action,detail) VALUES(?,?,?,?)').run(at,'owner','Enabled vendor-derived purchase budget',JSON.stringify(receipt));
    db.exec('COMMIT');return receipt;
  }catch(e){db.exec('ROLLBACK');throw e;}
}
