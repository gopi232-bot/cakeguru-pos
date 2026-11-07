import XLSX from 'xlsx';
import {createHash} from 'node:crypto';
import {PEOPLE,reviewRecord} from '../public/finance-prototype-model.js';
const hash=value=>createHash('sha256').update(value).digest('hex');
const norm=value=>String(value||'').toLowerCase().replace(/agencies/g,'agency').replace(/stores/g,'store').replace(/traders/g,'trader').replace(/[^a-z0-9]/g,'');
const aliases={
  'Bhuvaneshwari Agency':'Bhuvaneswari Agencies','Akira Gas Agency':'Akira  Indane Gas Agency','South India Trading':'South India Trading company','Puratos':'Puratos Food Ingredients India Pvt.Ltd.',
  'Viveka Essence Mart':'Viveka Essence','Rk Palkhova':'R.K. Palkhova & Sweets','Sri Kumar Super Market':'Shri Kumar Super Market','Senthil Sugar':'Tvl.S.Sankar,Senthil Sugars',
  'Nutan Industries':'M/s Nutan Industries','Kassthuri Agencies':'Sri Kassthuri Agencies','Sakhivel Traders':'Sakthivel Traders','Vajiravelu Mudaliar':'S. Vajiravelu  Mudaliar','Preethi Agriculture Farm':'Preethi Agriculture - Ooty Vegitable'
};
function fail(message){throw new Error(message);}
function amount(value,row){if(value===''||value===null||value===undefined)return 0;const n=Number(String(value).replaceAll(',','').trim());if(!Number.isFinite(n)||n<0||n>100000000||Math.abs(n*100-Math.round(n*100))>.0001)fail(`Invalid amount on workbook row ${row}.`);return n;}
export function parseCreditSummary(file) {
  if(!Buffer.isBuffer(file)||file.length>4*1024*1024)fail('Choose a purchase workbook no larger than 4 MB.');
  const book=XLSX.read(file,{type:'buffer'}),sheetName=book.SheetNames[0],grid=XLSX.utils.sheet_to_json(book.Sheets[sheetName],{header:1,defval:''});
  const expected=['S.NO','DATE','PARTY NAME','BILL VALUE','CASH','FUN TRANS','CREDIT','CREDIT PAY DATE','CREDIT PAY','CREDIT BALANCE'];
  if(expected.some((h,i)=>String(grid[1]?.[i]||'').trim().toUpperCase()!==h))fail('The workbook does not match the October credit-summary columns.');
  const rows=grid.slice(2).map((r,i)=>({r,index:i+3})).filter(({r})=>Number.isInteger(Number(r[0]))&&Number(r[0])>0&&r[2]).map(({r,index})=>{
    const match=String(r[1]).trim().match(/^(\d{2})\.(\d{2})\.(\d{4})$/);if(!match)fail(`Invalid date on row ${index}.`);
    const date=`${match[3]}-${match[2]}-${match[1]}`;if(!date.startsWith('2026-10')||new Date(date+'T12:00:00Z').toISOString().slice(0,10)!==date)fail(`Date outside October 2026 on row ${index}.`);
    const [bill,cash,bank,credit,creditPaid,balance]=[3,4,5,6,8,9].map(c=>amount(r[c],index));
    if(bill<=0||Math.abs(bill-cash-bank-credit)>.01||Math.abs(balance-credit+creditPaid)>.01)fail(`Bill/payment amounts do not reconcile on row ${index}.`);
    if(creditPaid||(credit&&r[7]))fail('This import requires the owner-confirmed unpaid October credit file; later credit settlements need a separate payment entry.');
    const party=String(r[2]).trim();if(!party||party.length>160)fail(`Invalid party name on row ${index}.`);
    return {sourceRow:index,serial:Number(r[0]),date,party,amount:bill,cash,bank,credit,sourceCreditPayDate:String(r[7]||''),rowKey:hash(JSON.stringify([date,norm(party),bill,cash,bank,credit]))};
  });
  if(!rows.length||rows.length>2000)fail('Workbook must contain 1 to 2000 purchase entries.');
  if(new Set(rows.map(r=>r.rowKey)).size!==rows.length)fail('Repeated date/party/amount rows need review before import because invoice numbers are absent.');
  const totals=Object.fromEntries(['amount','cash','bank','credit'].map(key=>[key,Math.round(rows.reduce((n,r)=>n+r[key],0)*100)/100]));
  return {id:hash('credit-summary:2026-10:'+hash(file)),sourceHash:hash(file),sheetName,month:'2026-10',rows,totals};
}
export function matchImportVendor(state,party) {
  const requested=aliases[party]||party,matches=state.vendors.filter(v=>norm(v.name)===norm(requested));
  if(matches.length>1)fail('More than one supplier matches '+party+'. Review supplier names before importing.');
  return matches.length===1?{vendor:matches[0],alias:requested!==party}:null;
}
// Caller takes a snapshot before calling. No POS database import or external payment is performed here.
export function applyCreditSummaryImport(db,input) {
  if(!input?.unpaidConfirmed||input?.location!=='Central kitchen'||input?.terms!=='pending')fail('Confirm the central-stores location, unpaid credit and pending credit terms before import.');
  const batch=parseCreditSummary(Buffer.from(input.file||'','base64'));
  db.exec('BEGIN IMMEDIATE');
  try{
    const saved=db.prepare('SELECT body FROM finance_workspace WHERE id=1').get(),state=JSON.parse(saved.body);state.purchaseImports ||= [];state.importParties ||= [];
    const prior=state.purchaseImports.find(b=>b.id===batch.id);
    if(prior){db.exec('COMMIT');return {...prior.receipt,status:prior.receipt.status==='Applied'?'Already applied':prior.receipt.status};}
    const existingKeys=new Set([...state.purchases,...(state.expenseDues||[])].map(r=>r.importRowKey).filter(Boolean));
    const conflicts=batch.rows.filter(r=>!existingKeys.has(r.rowKey)&&state.purchases.some(p=>p.date===r.date&&Number(p.amount)===r.amount&&(norm(state.vendors.find(v=>v.id===p.vendor)?.name)===norm(r.party)||matchImportVendor(state,r.party)?.vendor.id===p.vendor)));
    if(conflicts.length){
      const receipt={status:'Needs duplicate review',id:batch.id,rows:batch.rows.length,conflictRows:conflicts.map(r=>r.sourceRow),...batch.totals};
      state.purchaseImports.push({id:batch.id,month:batch.month,receipt,filename:input.filename,at:new Date().toISOString()});db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));db.exec('COMMIT');return receipt;
    }
    let purchases=0,expenses=0,payments=0,addedVendors=0,pendingCredit=0,skipped=0;
    const vendorAliases=[];
    for(const row of batch.rows){
      if(existingKeys.has(row.rowKey)){skipped++;continue;}
      const reference=`OCT26-WORKBOOK-ROW-${row.sourceRow}`,base={date:row.date,outlet:'Central kitchen',by:'Purchase import',sourceReference:reference,sourceParty:row.party,sourceHash:batch.sourceHash,sourceRow:row.sourceRow,sourceCreditPayDate:row.sourceCreditPayDate,importRowKey:row.rowKey};
      if(norm(row.party)==='expence'||norm(row.party)==='expense'){
        if(row.credit)fail('Unpaid general expenses require separate classification.');
        const due={...base,id:'import-expense-'+row.rowKey.slice(0,24),amount:row.amount,dueDate:row.date,category:'Other expenses',description:`Imported expense · ${reference}`,subcategory:'',budgetLine:''};state.expenseDues ||= [];state.expenseDues.push(due);expenses++;
        for(const [mode,value]of [['Cash',row.cash],['Bank',row.bank]])if(value){state.expenses.push({...base,id:due.id+'-'+mode,expenseDueId:due.id,category:'Other expenses',description:due.description,amount:value,mode});payments++;}
        continue;
      }
      let vendorId;
      if(['cashpurchase','vegetablepurchase'].includes(norm(row.party))){
        if(row.credit)fail('Unallocated purchase buckets cannot carry supplier credit.');
        vendorId='import-bucket-'+norm(row.party);if(!state.importParties.some(v=>v.id===vendorId))state.importParties.push({id:vendorId,name:row.party,type:'Unallocated cash purchase'});
      }else{
        let matched=matchImportVendor(state,row.party);
        if(!matched){
          const vendor={id:'import-party-'+hash(norm(row.party)).slice(0,24),name:row.party,opening:0,openingDate:'2026-10-01',openingDueDate:'2026-10-01',openingConfirmed:true,outlet:'Central kitchen',budget:0,creditDays:0,creditLimit:0,importNameReview:true};
          state.vendors.push(vendor);matched={vendor,alias:false};addedVendors++;
        }
        vendorId=matched.vendor.id;
        if(matched.alias&&!vendorAliases.some(a=>a.source===row.party))vendorAliases.push({source:row.party,vendor:matched.vendor.name});
        if(matched.vendor.openingDate>row.date)fail('Supplier opening date conflicts with imported bill date: '+matched.vendor.name);
      }
      const purchase={...base,id:'import-purchase-'+row.rowKey.slice(0,24),vendor:vendorId,invoice:'',description:`October workbook purchase · ${row.party}`,amount:row.amount,category:'Unclassified purchase',dueDate:row.credit?null:row.date,maturityPending:row.credit>0,reviewed:false};
      state.purchases.push(purchase);purchases++;if(row.credit)pendingCredit++;
      for(const [mode,value]of [['Cash',row.cash],['Bank',row.bank]])if(value){state.payments.push({...base,id:purchase.id+'-'+mode,purchaseId:purchase.id,vendor:vendorId,amount:value,mode,dateReview:mode==='Bank'&&!!row.sourceCreditPayDate,reference:reference+'-'+mode});payments++;}
    }
    const receipt={status:'Applied',id:batch.id,rows:batch.rows.length,purchases,expenses,paymentEntries:payments,addedVendors,pendingCreditBills:pendingCredit,skipped,...batch.totals};
    state.purchaseImports.push({id:batch.id,month:batch.month,filename:input.filename,at:new Date().toISOString(),receipt,aliases:vendorAliases,missingInvoiceNumbers:true,terms:'Pending Purchase confirmation'});
    state.activity.unshift({date:new Date().toISOString().slice(0,10),by:'Owner',action:'Imported October purchase and credit records',detail:`${batch.rows.length} workbook rows · credit ${batch.totals.credit} INR · maturity pending`});
    db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
    db.prepare('INSERT INTO finance_audit(at,department,action,detail) VALUES(?,?,?,?)').run(new Date().toISOString(),'owner','Imported purchase workbook',JSON.stringify(receipt));
    db.exec('COMMIT');return receipt;
  }catch(e){db.exec('ROLLBACK');throw e;}
}

// One-time, explicitly owner-directed approval of a previously imported batch.
// Caller must back up first. No public endpoint or automatic future approval is added.
export function applyOwnerImportApproval(db,input) {
  if(input?.authorization!=='Owner requested October imported purchase approval on 2026-11-05'||!/^[a-f0-9]{64}$/.test(input?.batchId||'')||input.expectedCount!==289||input.expectedAmount!==2206582)fail('An explicit owner authorization for the verified October purchase batch is required.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const state=JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
    const batch=state.purchaseImports?.find(b=>b.id===input.batchId&&b.month==='2026-10'&&b.receipt.status==='Applied');
    if(!batch)fail('The applied October purchase import was not found.');
    const bills=state.purchases.filter(p=>p.importRowKey&&p.date.startsWith('2026-10')&&hash('credit-summary:2026-10:'+p.sourceHash)===input.batchId);
    if(bills.length!==input.expectedCount||Math.abs(bills.reduce((n,p)=>n+p.amount,0)-input.expectedAmount)>.01)fail('Imported purchase count or total changed; review the batch before approval.');
    if(batch.ownerApproval){db.exec('COMMIT');return {...batch.ownerApproval,status:'Already applied'};}
    const at=new Date().toISOString(),pending=bills.filter(b=>!b.reviewed);
    for(const bill of pending){reviewRecord(state,PEOPLE.owner,'purchase',bill.id);bill.reviewedAt=at;bill.reviewedBy='Owner';bill.reviewAuthorization=input.authorization;}
    const receipt={status:'Applied',batchId:input.batchId,approved:pending.length,alreadyReviewed:bills.length-pending.length,totalBills:bills.length,amount:input.expectedAmount,pendingInBatch:bills.filter(b=>!b.reviewed).length,at};
    batch.ownerApproval=receipt;
    db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
    db.prepare('INSERT INTO finance_audit(at,department,action,detail) VALUES(?,?,?,?)').run(at,'owner','Owner approved imported October purchases',JSON.stringify(receipt));
    db.exec('COMMIT');return receipt;
  }catch(e){db.exec('ROLLBACK');throw e;}
}
