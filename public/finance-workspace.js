import { OUTLETS, PEOPLE, money, filtered, supplierBalance, cashPosition } from './finance-prototype-model.js';
import { freeCash, vendorPosition, monthEnd, activeFrom, WORKSPACE_START, SHOP_BUDGETS, locationLabel, salesReconciliationRows, missingOutletSalesDays, defaultWorkingDate } from './finance-workspace-model.js';
import { initTables } from './tables.js';
import { budgetPlan, monthlyActual, expenseOutstanding, ownerSnapshot, EXPENSE_CATEGORIES, expenseBreakdown, subcategoryName, vendorBudgetRows, dayBookActuals, dashboardActivity } from './finance-monthly-model.js';
import { activeCommitmentPlan, commitmentActuals, commitmentLine, vendorPurchaseBudgetEnabled } from './finance-commitments-model.js';
import { snapshotHtml } from './finance-monthly-report.js';
import { salaryRemaining, balanceAdjustments } from './finance-balance-adjustments.js';

const API = '/api/finance-workspace';
const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g,c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
let month = WORKSPACE_START.slice(0,7), person = null, state = null, revision = 0, info = null, view = 'overview', tab = 'bills', saving = false;
let outlet = 'all', entryDay=WORKSPACE_START, salaryUploadInput=null, salaryUploadPreview=null;
let payrollPage = 'payments';
let openingMonth = '2026-11', openingPreview = null, openingRevision = 0;
let budgetCategory='Rent',expenseCategory='all',expenseChild='',commitmentMain='',commitmentSub='all';
let departmentHint='';try{departmentHint=sessionStorage.getItem('cakeguru-finance-department')||'';}catch{}
const sum = (rows,key) => rows.reduce((n,r) => n + Number(r[key] || 0),0);
const labelMonth = m => new Date(`${m}-01T12:00:00Z`).toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'});
const date = d => d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}) : 'Not set';
const asOf = () => month === today.slice(0,7) ? today : monthEnd(month);
const filters = () => ({from:`${month}-01`,to:monthEnd(month),outlet:person?.outlet || outlet});
const rowsFor = rows => filtered(rows,filters());
const supplier = id => state.vendors.find(v=>v.id===id)?.name || state.importParties?.find(v=>v.id===id)?.name || id;
const salaryName = id => { const r=state.payroll.find(p=>p.id===id); return r ? `${r.name} · ${r.openingBalance?'Opening salary balance':labelMonth(r.date.slice(0,7))}${r.openingSettlement?' work · allocation pending':''}` : id; };
const badge = (value,tone='') => `<span class="badge ${tone}">${esc(value)}</span>`;
const brand = '<div class="brand"><img src="/brand/bakewise-mark.svg" alt=""><div>Cake Guru<small>Finance workspace</small></div></div>';
const titles = {overview:'Overall dashboard',sales:'Sales & collections',purchases:'Purchases & suppliers',expenses:'Expenses & receipts',payroll:'Employees & salaries',employeeMaster:'Employee Master Records',budgets:'Budgets',monthOpening:'Month opening balances',activity:'Activity trail',archive:'History & archive',access:'Department access',report:'Month-end snapshot'};
function nav() { return person.role==='owner' ? Object.keys(titles) : person.role==='finance' ? ['overview','sales','purchases','expenses','payroll','employeeMaster','budgets','activity','archive','report'] : person.role==='purchase' ? ['purchases','budgets','activity','archive'] : ['sales','expenses','activity','archive']; }
function sidebarNav() {
  const item = key => `<button data-view="${key}" class="${view===key?'active':''}" ${view===key?'aria-current="page"':''}>${esc(titles[key])}</button>`;
  const payrollChild = ['payroll', 'employeeMaster'].includes(view)
    ? `<div class="payroll-nav-child">${item('employeeMaster')}</div>` : '';
  return nav().filter(key => key !== 'employeeMaster').map(key => key === 'payroll'
    ? `<div class="payroll-nav" role="group" aria-label="Payroll">${item(key)}${payrollChild}</div>`
    : item(key)).join('');
}
function notify(text) { $('#notice').textContent=text; $('#notice').classList.add('visible'); clearTimeout(notify.timer); notify.timer=setTimeout(()=>$('#notice').classList.remove('visible'),4500); }
async function api(path,body,{ attachment = false } = {}) {
  const department=path==='/login'?body.department:departmentHint,headers=body===undefined?{}:{'Content-Type':'application/json'};
  if(department)headers['X-Finance-Department']=department;
  const response=await fetch(`${API}${path}`,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'same-origin'});
  if(response.ok && attachment) {
    if(!response.headers.get('Content-Disposition')?.startsWith('attachment')) throw new Error('The server did not return a download.');
    return response.blob();
  }
  let result; try { result=await response.json(); } catch { throw new Error('The server did not return a valid response.'); }
  if(!response.ok) {
    if(response.status===401 && path!=='/login') { person=null; state=null;$('#entry-dialog').close();login();$('#login-error').textContent=`Please sign in${PEOPLE[departmentHint]?' as '+PEOPLE[departmentHint].label:''} to continue.`; }
    const e=new Error(result.error || 'Unable to complete this action.'); e.status=response.status; throw e;
  }
  return result;
}
function accept(result) {
  const openingWorkspace = !person;
  person = result.person;
  state = result.state;
  revision = result.revision;
  departmentHint = person.id;
  if (openingWorkspace) entryDay = defaultWorkingDate(state, month, today);
  try { sessionStorage.setItem('cakeguru-finance-department', departmentHint); } catch {}
}
async function refresh() { accept(await api('/state')); render(); }
async function downloadSalaryTemplate(button) {
  const selectedMonth = month;
  button.disabled = true;
  try {
    const file = await api(`/salary-template.xlsx?month=${encodeURIComponent(selectedMonth)}`, undefined, { attachment: true });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Salary_dues_${selectedMonth}.xlsx`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } finally {
    button.disabled = false;
  }
}
function metric(label, value, note, { view, section, tab, dark } = {}) {
  return `<button type="button" class="metric dashboard-tile${dark?' dark':''}" data-view="${view}"
    data-dashboard-tile ${section?`data-dashboard-section="${section}"`:''} ${tab?`data-dashboard-tab="${tab}"`:''}>
    <span class="metric-label">${label}<span aria-hidden="true">↗</span></span>
    <strong class="${value===null?'na':''}">${value===null?'Not ready':money(value)}</strong><small>${note}</small>
  </button>`;
}
function monthlyDashboard() {
  const activity = dashboardActivity(state, month);
  return `<h2 class="dashboard-heading">Monthly activity · ${labelMonth(month)}</h2><div class="metrics">
    ${metric('Total sales', activity.sales, activity.salesFromDayBook?'Accounting day book':'Cashier sales records', { view: 'sales' })}
    ${metric('Total purchases', activity.purchases, 'Supplier bills by bill date', { view: 'purchases', tab: 'bills' })}
    ${metric('Other expenses', activity.otherExpenses, 'Rent, utilities and other recorded expenses', { view: 'expenses' })}
    ${metric('Total recorded expenses', activity.totalExpenses, 'Purchases + salary dues + other expenses', { view: 'budgets' })}
    ${metric('Salary due', activity.salariesDue, 'Total due for this payroll month', { view: 'payroll', section: 'salary-dues' })}
    ${metric('Salary paid', activity.salariesPaid, 'Payments made during this month', { view: 'payroll', section: 'salary-payments' })}
    ${metric('Supplier payments', activity.suppliersPaid, 'Payments made during this month', { view: 'purchases', tab: 'payments' })}
    ${metric('Total paid out', activity.paidOut, 'Supplier, salary and expense payments', { view: 'overview', section: 'cash-details' })}
  </div>`;
}
function panel(title,sub,body,actions='') { return `<section class="panel"><div class="panel-head"><div><h2>${title}</h2><p>${sub}</p></div>${actions}</div>${body}</section>`; }
function table(title,headers,rows,plain=false) { return `<div class="table-wrap"><table aria-label="${esc(title)}" ${plain?'data-plain':''}><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.map(row=>`<tr>${row.map(c=>`<td>${c}</td>`).join('')}</tr>`).join(''):`<tr><td colspan="${headers.length}" class="empty">No records in this view.</td></tr>`}</tbody></table></div>`; }

async function loadOpeningBalances() {
  const result = await api(`/month-opening?month=${encodeURIComponent(openingMonth)}`);
  openingPreview = result.preview;
  openingRevision = result.revision;
}
async function openRequestedMonth() {
  const link=(globalThis.location?.hash||'').match(/^#month-opening-(\d{4}-\d{2})$/);
  if(person?.role==='owner'&&link){openingMonth=link[1];view='monthOpening';await loadOpeningBalances();}
}

function monthOpeningView() {
  const preview = openingPreview;
  const selector = `<div class="master-actions"><label class="field">Month to open<input type="month" min="2026-11" max="${today.slice(0,7)}" value="${openingMonth}" data-opening-month></label>
    <button type="button" class="btn" data-reload-opening>Reload balances</button></div>`;
  if (!preview) return selector + '<div class="help-strip">Load the month to review opening balances.</div>';
  const number = (name, label, value, negative=false) => `<input class="opening-balance" type="number" name="${name}" aria-label="${esc(label)}" value="${value===null?'':value}" min="${negative?'-100000000':'0'}" max="100000000" step="0.01" required>`;
  const balanceRows = kind => preview.rows.flatMap((row,index) => row.kind === kind ? [[
    `<strong>${esc(row.name)}</strong><small>${esc(row.detail)}</small>`, money(row.existing),
    number(`balance-${index}`, `${row.name} opening balance`, row.amount, kind==='vendor'),
    ...(kind==='vendor' ? [`<input type="date" name="maturity-${index}" aria-label="${esc(row.name)} added balance due date" min="${preview.date}" value="${esc(row.dueDate)}" required>`] : []),
  ]] : []);
  const moneyOrMissing = value => value === null ? 'Not entered' : money(value);
  return `${selector}<form id="month-opening-form">
    <div class="help-strip"><strong>Opening date ${date(preview.date)}</strong> · Review the balances at ${date(preview.closingDate)} and enter the figures agreed for the new month.
    ${preview.confirmed?`<br>Previously confirmed. Saving records a revised opening and retains the earlier version.`:''}</div>
    ${panel('Cash & bank openings', `Closing balances at ${date(preview.closingDate)}`, table('Cash and bank opening balances',
      ['Balance', 'Recorded closing balance', 'New opening balance'], [
        ['Cash on hand', moneyOrMissing(preview.closingCash), number('openingCash','Opening cash',preview.openingCash)],
        ['Available bank balance', moneyOrMissing(preview.closingBank), number('openingBank','Opening bank',preview.openingBank)],
      ], true))}
    ${panel('Vendor balances', 'Positive = unpaid to vendor · Negative = advance paid to vendor. The due date applies to any added balance.',
      table('Vendor opening balances', ['Vendor', 'Recorded closing balance', 'New opening balance', 'Added balance due date'], balanceRows('vendor'), true))}
    ${panel('Salary balances', 'Review each earlier payroll balance. New-month salary dues are entered separately.',
      table('Salary opening balances', ['Employee / salary month', 'Recorded unpaid balance', 'New opening unpaid balance'], balanceRows('salary'), true))}
    ${panel('Unpaid expense bills', 'Rent, utilities and other unpaid expense bills carry forward with their original dates.',
      table('Expense opening balances', ['Expense bill', 'Recorded unpaid balance', 'New opening unpaid balance'], balanceRows('expense'), true))}
    <div class="form-grid">${field('openingReason','Owner confirmation note / reason','text',preview.reason,'maxlength="500"')}</div>
    <div class="warning">Confirming closes earlier financial entry. Further corrections are made through opening balances. Earlier reports and transaction history remain available.</div>
    <label class="field"><span><input type="checkbox" name="confirmOpening" required> I confirm these opening balances for ${date(preview.date)}.</span></label>
    <div class="form-error" id="opening-error" role="alert"></div>
    <div class="dialog-actions"><button type="submit" class="btn primary">Confirm ${labelMonth(openingMonth)} opening balances</button></div>
  </form>`;
}
function button(kind,text,cls='') { return `<button class="btn ${cls}" data-add="${kind}">${text}</button>`; }
function removeBudgetButton(scope,key){return (person.role==='finance'||person.role==='purchase'&&scope==='vendors')?`<button class="budget-remove" type="button" data-remove-budget="${scope}" data-budget-key="${esc(key)}" title="Remove permanently (Owner approval required)" aria-label="Request permanent budget removal">−</button>`:'';}
function login() {
  const setup=info?.setupRequired;
  $('#prototype').innerHTML=`<div class="login"><section class="login-story">${brand}<h1>Your teams.<br>Your numbers.<br>One workspace.</h1><p>Purchases, collections, expenses and payroll. A clear view of the money available to your bakery.</p><div class="story-footer">Shared records saved on your bakery’s server.<br>Department PINs protect each workspace.</div></section><section class="login-form"><div class="login-inner"><div class="eyebrow">${setup?'First-time setup':'Department sign-in'}</div><h2>${setup?'Set your owner PIN':'Welcome back'}</h2><p>${setup?'On the server computer, choose your owner PIN. Once signed in, open Department access to set a separate PIN for each team.':'Select your department and enter its PIN. Cashiers see only their assigned outlet.'}</p><form id="login-form">${setup?'':`<label class="small muted">Department<select name="department" aria-label="Department">${(info?.departments||[]).filter(d=>d.enabled).map(d=>`<option value="${esc(d.id)}" ${d.id===departmentHint?'selected':''}>${esc(d.label)}</option>`).join('')}</select></label>`}<label class="small muted">${setup?'New owner PIN':'Department PIN'}<input type="password" name="pin" aria-label="${setup?'New owner PIN':'Department PIN'}" inputmode="numeric" pattern="[0-9]{6,12}" minlength="6" maxlength="12" autocomplete="${setup?'new-password':'current-password'}" required></label>${setup?'<label class="small muted">Confirm owner PIN<input type="password" name="confirm" aria-label="Confirm owner PIN" inputmode="numeric" pattern="[0-9]{6,12}" minlength="6" maxlength="12" autocomplete="new-password" required></label>':''}<div id="login-error" class="form-error" role="alert"></div><button type="submit" class="btn primary" style="width:100%">${setup?'Save owner PIN':'Sign in'}</button></form><div class="login-note">Use 6–12 digits. PINs are stored as protected hashes.<br>${setup?'Do not send PINs in chat. Enter them only here.':'Sign-in expires after eight hours. Sign out when you leave.'}</div></div></section></div>`;
}
function overview() {
  const cash=freeCash(state,month,asOf());
  const pending=state.purchases.filter(p=>!p.reviewed).length, unconfirmed=state.vendors.filter(v=>!v.openingConfirmed).length;
  const salaryDues=state.payroll.filter(p=>p.date<=cash.asOf).reduce((n,p)=>n+Math.max(0,salaryRemaining(state,p,cash.asOf)),0);
  return `${monthlyDashboard()}<h2 class="dashboard-heading" id="cash-details" tabindex="-1">Cash position</h2><div class="status-line">${cash.monthEnd?'Month-end position':'Position to date'} · ${date(cash.asOf)} · Whole bakery, including all locations</div><div class="metrics">${metric('Free cash available',cash.free,'After matured / over-limit supplier dues',{view:'overview',section:'cash-details',dark:true})}${metric('Closing cash + available bank',cash.actual,'Finance-entered available balances',{view:'overview',section:'cash-details'})}${metric('Supplier payment needed now',cash.missing?null:cash.supplierNeed,'Matured debt or credit excess, counted once',{view:'purchases',tab:'balances'})}${metric('Unpaid salaries (separate)',salaryDues,'Across payroll months through the cash position date',{view:'payroll',section:'salary-dues'})}</div><div class="cash-formula"><b>Free cash</b> = closing cash + available bank − supplier payments needed now.<small>For each supplier, reserve the greater of matured unpaid bills and outstanding above its acceptable credit limit. Bills still within credit terms are not reserved unless the credit limit is exceeded.</small></div>${cash.actual===null?'<div class="warning">Finance must enter actual closing cash and available bank balances before free cash can be shown.</div>':''}${cash.missing?`<div class="warning">${cash.missing} supplier master records need opening-balance, credit-limit or bill-maturity confirmation. Free cash stays unavailable until these are complete.</div>`:''}<div class="grid">${panel('Cash movement check','Recorded receipts and payments, not a P&L',`<div class="panel-body detail-list">${[['Opening cash + bank',state.cashBalances.find(c=>c.month===month)?state.cashBalances.find(c=>c.month===month).openingCash+state.cashBalances.find(c=>c.month===month).openingBank:null],['Recorded collections + other receipts',cash.collections],['Payments and expenses',-cash.outflow],['Calculated closing balance',cash.calculated],['Actual available balance',cash.actual],['Unreconciled difference',cash.variance]].map(([k,v])=>`<div><span>${k}</span><strong>${v===null?'Not entered':money(v)}</strong></div>`).join('')}</div>`,person.role==='finance'?button('cashBalance','Enter balances'): '')}${panel('Needs attention','Complete the figures before relying on free cash',`<div class="panel-body"><div class="alert-item"><div><strong>${unconfirmed} opening balances to confirm</strong><p>Historical supplier dues were not assumed to be current.</p>${person.role==='finance'&&unconfirmed?button('confirmOpenings','Confirm remaining zero openings'):''}</div></div><div class="alert-item"><div><strong>${pending} purchase bills awaiting owner review</strong><p>Purchase and finance can pay after review.</p></div></div></div>`)}</div>${panel('Supplier cash requirement',`Whole bakery as of ${date(cash.asOf)} · FIFO settlement by maturity date`,supplierNeeds(cash))}<div class="help-strip">Bank transfers from your cash drawer are internal transfers, not expenses. UPI and card fields are actual received amounts. Platform invoice values are not included in cash until finance records the settlement as an other receipt. Salary dues are shown separately under your chosen free-cash formula.</div>`;
}
function supplierNeeds(cash) { return table('Supplier cash requirement',['Supplier','Outstanding','Credit limit','Matured unpaid','Over limit','Payment needed now'],cash.vendors.filter(v=>v.outstanding!==0||!v.confirmed).map(v=>[esc(v.name),money(v.outstanding),v.creditLimit===null||v.creditLimit===undefined?badge('Not set','amber'):money(v.creditLimit),v.pendingMaturity?badge('Pending terms','amber'):money(v.matured),v.excess===null?'Not set':money(v.excess),!v.confirmed?badge('Confirm opening','amber'):v.required===null?badge(v.pendingMaturity?'Confirm credit terms':'Set credit limit','amber'):`<strong>${money(v.required)}</strong>`])); }
function salesReconciliationPanel() {
  if (!['owner', 'finance'].includes(person.role)) return '';
  const batch = state.salesReconciliations?.find(entry => entry.month === month);
  if (!batch) {
    const months = (state.salesReconciliations || []).map(entry => labelMonth(entry.month)).join(', ');
    return months ? panel('Daily sales reconciliation', 'Choose a reporting month with an imported workbook.',
      `<div class="help-strip">Available for ${esc(months)}.</div>`) : '';
  }
  const visible = salesReconciliationRows(batch.rows, outlet);
  if (!visible.length) return panel('Daily sales reconciliation', labelMonth(month),
    `<div class="help-strip">This workbook covers Gandhi Nagar and Vengikkal. Choose one of those outlets or All locations.</div>`);
  const amount = paise => paise === null ? '—' : money(paise / 100);
  const outlets = [...new Set(visible.map(row => row.outlet))];
  const summary = outlets.map(name => {
    const rows = visible.filter(row => row.outlet === name);
    const pos = rows.reduce((total, row) => total + row.pos[4], 0);
    const actual = rows.reduce((total, row) => total + row.actual[4], 0);
    return [esc(locationLabel(name)), rows.length, amount(pos), amount(actual), amount(actual - pos)];
  });
  const detail = visible.map(row => [
    date(row.date), esc(locationLabel(row.outlet)), amount(row.pos[4]), amount(row.actual[4]), amount(row.actual[4] - row.pos[4]),
    ...row.pos.slice(0, 4).map((value, index) => `${amount(value)} / ${amount(row.actual[index])}`),
    amount(row.oldAdvance), amount(row.newAdvance),
  ]);
  return panel('Daily sales reconciliation', `${labelMonth(month)} · ${esc(batch.source)} · 27 populated days · 14, 15, 30 and 31 October unavailable`,
    table('Outlet reconciliation totals', ['Outlet', 'Days', 'POS business', 'Entered actuals', 'Actuals − POS'], summary) +
    '<div class="help-strip">The workbook calls Vengikkal “Thendral Nagar”. These figures are kept separate from accounting sales, cashier submissions and the free-cash calculation. Advances retain their workbook signs.</div>' +
    table('Daily outlet reconciliation', ['Date', 'Outlet', 'POS business', 'Entered actuals', 'Actuals − POS',
      'Cash POS / actual', 'Card POS / actual', 'UPI POS / actual', 'Due POS / actual', 'Old advances', 'New advances'], detail));
}
function accountingDayBookPanel() {
  if (!['owner', 'finance'].includes(person.role) || outlet !== 'all') return '';
  const book = dayBookActuals(state, month);
  if (!book) return '';
  const daily = book.daily.map(day => [
    date(day.date), ...day.channels.slice(0, 4).map(money), money(day.channels[4] + day.channels[5]),
    money(day.gross), money(day.cash), money(day.bank), money(day.fees)
  ]);
  const rows = book.observations.map(row => [
    date(row.date), esc(row.kind), esc(row.voucher), esc(row.ledger), esc(row.mode), money(row.amount / 100),
    (row.kind === 'Receipt'
      ? state.receipts.some(entry => entry.sourceVoucher === row.voucher) && 'Posted to Other receipts'
      : state.expenses.some(entry => entry.sourceVoucher === row.voucher) && 'Posted to Expenses') || 'Awaiting allocation'
  ]);
  return panel('October accounting day book',
    money(book.gross) + ' booked sales vouchers · ' + money(book.cash) + ' cash debits · ' +
    money(book.bank) + ' bank debits · ' + money(book.fees) + ' processing fees',
    table('Day book daily sales', ['Date', 'Vengikkal cash sales', 'Gandhi Nagar cash sales', 'PhonePe', 'Paytm card',
      'Other income', 'Booked sales vouchers', 'Cash debits', 'Bank debits', 'Fees'], daily) +
    '<div class="help-strip">Source amounts from the day book. Outlet drawer reconciliation is recorded separately.</div>') +
    panel('Day book payment and receipt references', 'Source vouchers with their current allocation status.',
      table('Day book references', ['Date', 'Type', 'Voucher', 'Ledger', 'Mode', 'Amount', 'Status'], rows));
}
function salesView() {
  const locations=person.outlet?[person.outlet]:outlet==='all'?OUTLETS.slice(0,2):OUTLETS.slice(0,2).filter(o=>o===outlet);
  const cashier = person.role === 'cashier';
  const missing = missingOutletSalesDays(state, month, today, locations).map(({ date: day, outlet: name }) => [
    date(day), esc(name), badge('Not entered','amber'), cashier ? `<button class="btn" data-work-day="${day}">Enter this day</button>` : '',
  ]);
  const checklist = panel(cashier ? 'Cashier submissions still to enter' : 'Days still to enter',
    `${missing.length} outlet days missing in ${labelMonth(month)}${cashier ? '' : ' · Includes workbook and cashier coverage'}`,
    table('Missing daily entries', ['Date', 'Outlet', 'Status', ''], missing));
  return `${salesReconciliationPanel()}${accountingDayBookPanel()}${panel('Cashier daily submissions',`${labelMonth(month)} · Daily collection records entered by cashiers`,table('Cashier daily submissions',['Date','Outlet','Invoiced sales','Cash','UPI + card received','Cash difference','Review',''],rowsFor(state.sales).sort((a,b)=>b.date.localeCompare(a.date)).map(s=>[date(s.date),esc(locationLabel(s.outlet)),money(s.sales),money(s.cash),money(s.upi+s.card),money(cashPosition(state,s).difference),badge(s.status,s.status==='Reviewed'?'':'amber'),`<button class="btn" data-cash-detail="${esc(s.id)}">View</button>`])),cashier?button('sale','+ Daily collection','primary'):'')}<div class="help-strip">Advances remain separate from sales. Cash expected = opening float + cash receipts + cash advances − refunds − petty cash expenses − cash handed over / banked. A saved zero-sales day counts as entered; a missing day does not.</div>${checklist}`;
}
function purchasesView() {
  const canPay=['purchase','finance'].includes(person.role), canMaster=person.role==='purchase', data=rowsFor(state.purchases);
  const pendingTerms=state.vendors.filter(v=>state.purchases.some(p=>p.vendor===v.id&&p.maturityPending));
  const imports=(state.purchaseImports||[]).filter(b=>b.month===month);
  const importNotice=imports.map(b=>`<div class="help-strip"><strong>October workbook: ${esc(b.receipt.status)}</strong> · ${b.receipt.rows} rows · ${money(b.receipt.amount)} total · ${money(b.receipt.credit)} unpaid at 31 October. Invoice numbers were not supplied; workbook references identify the rows.</div>`).join('');
  const termsNotice=pendingTerms.length?`<div class="warning">${pendingTerms.length} suppliers have imported bills with credit terms still pending. Free cash remains unavailable until Purchase confirms their credit periods and limits. ${canMaster?button('confirmCreditTerms','Confirm imported credit terms'):''}</div>`:'';
  let body;
  if(tab==='masters') body=table('Supplier masters',['Supplier','Monthly budget','Credit days','Credit limit','Opening balance','Status',''],state.vendors.map(v=>[esc(v.name),v.budget===null||v.budget===undefined?'Not set':money(budgetPlan(state,month).vendors[v.id]||0),v.creditDays??'Not set',v.creditLimit===null||v.creditLimit===undefined?'Not set':money(v.creditLimit),v.openingConfirmed?money(v.opening):'Unconfirmed',badge(v.importNameReview?'Check supplier name':state.purchases.some(p=>p.vendor===v.id&&p.maturityPending)?'Confirm credit terms':v.openingConfirmed?'Ready':'Needs details',v.importNameReview?'amber':''),canMaster?`<button class="btn" data-edit-vendor="${esc(v.id)}">Edit master</button>`:'']));
  else if(tab==='payments') body=table('Supplier payments',['Date','Supplier','Location','Amount','Mode','Reference','Entered by'],rowsFor(state.payments).map(p=>[date(p.date),esc(supplier(p.vendor)),esc(locationLabel(p.outlet)),money(p.amount),esc(p.mode),esc(p.reference)+(p.dateReview?`<small>Check payment date: source note ${esc(p.sourceCreditPayDate)}</small>`:''),esc(p.by)]));
  else if(tab==='balances') body=table('Supplier balances',['Supplier','Outstanding','Matured','Credit excess','Needed now',''],state.vendors.map(v=>{const p=vendorPosition(state,v,asOf());return [esc(v.name),money(p.outstanding),p.pendingMaturity?badge('Pending terms','amber'):money(p.matured),p.excess===null?'Not set':money(p.excess),p.required===null?'Not set':money(p.required),`<button class="btn" data-ledger="${esc(v.id)}">Ledger</button>`];}));
  else body=table('Purchase register',['Date','Supplier / invoice','Location','Amount','Matures on','Review'],data.sort((a,b)=>b.date.localeCompare(a.date)).map(p=>[date(p.date),`<strong>${esc(supplier(p.vendor))}</strong><small>${esc(p.invoice||p.sourceReference||'No invoice number')} · ${esc(p.description)}</small>`,esc(locationLabel(p.outlet)),money(p.amount),date(p.dueDate),p.reviewed?badge('Reviewed'):`${badge('Pending','amber')} ${person.role==='owner'?`<button class="btn" data-review-purchase="${esc(p.id)}">Review</button>`:''}`]));
  return `${importNotice}${termsNotice}<div class="section-toolbar"><div class="subnav">${[['bills','Purchase bills'],['payments','Record payments'],['balances','Supplier balances'],['masters','Vendor masters']].map(([id,name])=>`<button data-tab="${id}" class="${tab===id?'active':''}">${name}</button>`).join('')}</div><div class="master-actions">${canMaster?button('vendor','+ Add vendor'):''}${canPay?button('payment','+ Record payment','primary'):''}${canMaster?button('purchase','+ Record purchase','primary'):''}</div></div>${panel(tab==='masters'?'Vendor master records':tab==='balances'?'Supplier balances':tab==='payments'?'Payment register':'Purchase register',tab==='masters'?'Imported supplier names and purchase budgets · opening balances and credit terms need confirmation':tab==='balances'?`Whole bakery · balances through ${date(asOf())}`:labelMonth(month),body)}<div class="help-strip">Monthly budget and acceptable credit limit are different. Credit period determines bill maturity; the credit limit measures the total acceptable unpaid balance. Matured bills and credit excess are reserved once in the free-cash calculation.</div>`;
}
function expensesView() {
  const cashier=person.role==='cashier';
  const matches=e=>(expenseCategory==='all'||e.category===expenseCategory)&&(!expenseChild||e.subcategory===expenseChild);
  const categories=cashier?['Other expenses']:EXPENSE_CATEGORIES;
  const tabs=`<div class="subnav" aria-label="Main expense categories"><button data-expense-category="all" class="${expenseCategory==='all'?'active':''}">All expenses</button>${categories.map(c=>`<span class="category-tab"><button data-expense-category="${esc(c)}" class="${expenseCategory===c?'active':''}">${esc(c)}</button>${person.role==='finance'?`<button class="category-plus" data-add-subcategory="${esc(c)}" aria-label="Add subcategory under ${esc(c)}">+</button>`:''}</span>`).join('')}</div>${expenseCategory!=='all'?`<div class="subnav child-tabs" aria-label="${esc(expenseCategory)} subcategories"><button data-expense-child="" class="${!expenseChild?'active':''}">All ${esc(expenseCategory)}</button>${(state.expenseSubcategories||[]).filter(c=>c.parent===expenseCategory).map(c=>`<button data-expense-child="${esc(c.id)}" class="${expenseChild===c.id?'active':''}">${esc(c.name)}</button>`).join('')}</div>`:''}`;
  const outstanding=expenseOutstanding(state,asOf()).filter(e=>e.remaining>0&&(!person.outlet||e.outlet===person.outlet)&&matches(e));
  const duePanel=panel('Outstanding expenses','Unpaid bills through the selected month; original expense month is retained.',table('Outstanding expenses',['Expense date','Due date','Location','Category / description','Remaining',''],outstanding.map(e=>[date(e.date),date(e.dueDate),esc(locationLabel(e.outlet)),esc(e.category)+' · '+esc(e.description),money(e.remaining),person.role==='finance'?'<button class="btn" data-expense-payment="'+esc(e.id)+'">Record payment</button>':''])));
  return `${tabs}${panel(cashier?'Petty cash register':'Expense payments','Supplier and salary payments are entered in their own registers',table('Expense register',['Date','Location','Category','Description','Amount','Mode'],rowsFor(state.expenses).filter(matches).map(e=>[date(e.date),esc(locationLabel(e.outlet)),esc(e.category)+(e.subcategory?`<small>${esc(subcategoryName(state,e.subcategory))}</small>`:''),esc(e.description),money(e.amount),esc(e.mode)])),['finance','cashier'].includes(person.role)?button('expenseBill','+ Record expense bill','primary'):'')}${panel('Expense bills',`${labelMonth(month)} · costs recorded once in their expense month`,table('Expense bills',['Date','Category / subcategory','Location','Description','Bill total'],rowsFor(state.expenseDues||[]).filter(matches).map(e=>[date(e.date),esc(e.category)+(e.subcategory?`<small>${esc(subcategoryName(state,e.subcategory))}</small>`:''),esc(locationLabel(e.outlet)),esc(e.description),money(e.amount)])))}${duePanel}${cashier?'':`<div style="height:20px"></div>${panel('Other receipts','Platform settlements, due collections and other funds received. Do not enter cash-to-bank transfers.',table('Other receipts',['Date','Location','Description','Amount','Mode','Reference'],rowsFor(state.receipts).map(r=>[date(r.date),esc(r.outlet),esc(r.description),money(r.amount),esc(r.mode),esc(r.reference)])),person.role==='finance'?button('receipt','+ Record receipt'):'')}`}`;
}
function payrollView() {
  if (payrollPage === 'dues') return salaryDuesView();
  const finance = person.role === 'finance';
  const payments = state.salaryPayments.filter(row => row.date.startsWith(month));
  const actions = `<div class="master-actions" style="padding:0"><button type="button" class="btn" data-view="payroll" data-payroll-page="dues">View salary dues</button>
    ${finance ? button('salaryPayment', '+ Record salary payment', 'primary') : ''}</div>`;
  const paymentPanel = panel('Salary payments', labelMonth(month),
    table('Salary payments', ['Date', 'Employee / salary month', 'Amount', 'Mode', 'Entered by'], payments.map(payment => [
      date(payment.date), esc(salaryName(payment.employee)) + (payment.sourceVoucher ? `<small>Day book voucher ${esc(payment.sourceVoucher)}</small>` : ''),
      money(payment.amount), esc(payment.mode), esc(payment.by),
    ])), actions);
  return `<div id="salary-payments" tabindex="-1">${paymentPanel}</div>`;
}

function salaryDuesView() {
  const finance = person.role === 'finance';
  const payroll = state.payroll.filter(row => row.date.startsWith(month) && !row.openingBalance);
  const dueRows = payroll.map(row => {
    const paid = sum(state.salaryPayments.filter(payment => payment.employee === row.id && payment.date <= monthEnd(month)), 'amount');
    const remaining = salaryRemaining(state, row, monthEnd(month));
    return [esc(row.name), money(row.due), money(paid), money(remaining),
      finance && remaining > 0 ? `<button class="btn" data-salary-payment="${esc(row.id)}">Record payment</button>` : ''];
  });
  const excelActions = `<div class="master-actions" style="margin-bottom:18px"><button type="button" class="btn" data-view="payroll">Back to salary payments</button>
    ${finance ? button('salaryUpload', 'Upload calculated salary dues', 'primary') : ''}
    <button type="button" class="btn" data-download-salary-template>Download salary Excel format</button></div>`;
  const duePanel = panel(`Salary dues · ${labelMonth(month)}`, 'Whole bakery · Payroll is labelled by pay month. October payroll covers September work.',
    table('Salary dues', ['Employee', 'Due', 'Paid to date', 'Remaining', ''], dueRows), finance ? button('salary', '+ Record salary due') : '');

  return `<div id="salary-dues" tabindex="-1">${excelActions}${duePanel}</div>`;
}

function employeeMasterView() {
  const finance = person.role === 'finance';
  return panel('Employee master records', 'Salary references for the whole bakery',
    table('Employee master', ['Code', 'Employee', 'Department / designation', 'Location', 'Basic', 'Gross', 'Net reference', ''], state.employees.map(employee => [
      esc(employee.code), esc(employee.name), `${esc(employee.department)}<small>${esc(employee.designation)}</small>`,
      esc(locationLabel(employee.outlet) || '—'), money(employee.basic), money(employee.gross), money(employee.net),
      finance ? `<button class="btn" data-edit-employee="${esc(employee.id)}">Edit</button>` : '',
    ])), finance ? button('employee', '+ Add employee', 'primary') : '');

}
function vendorBudgetsPanel(){
  const rows=vendorBudgetRows(state,month),approved=sum(rows,'budget'),pending=rows.reduce((n,r)=>n+r.pending.length,0);
  const body=table('Vendor-wise purchase budgets',['Vendor','Approved monthly budget','Purchases this month','Remaining','Used',''],rows.map(v=>{
    const pendingDetails=v.pending.map(r=>`${r.operation==='Remove'?'Remove from budget':money(r.amount)} · ${labelMonth(r.month)} · awaiting Owner approval${r.reason?' · '+r.reason:''}`).join('\n');
    return [
    pendingDetails?`<span title="${esc(pendingDetails)}" tabindex="0">${esc(v.name)}</span>`:esc(v.name),money(v.budget),money(v.actual),money(v.remaining),v.used===null?'—':v.used.toFixed(1)+'%',
    (person.role==='owner'?v.pending.map(r=>`<div><small>${labelMonth(r.month)}</small><button class="btn" data-budget-decision="${esc(r.id)}" data-decision="Approved" aria-label="Approve ${esc(v.name)} ${esc(r.month)} budget">Approve</button> <button class="btn" data-budget-decision="${esc(r.id)}" data-decision="Rejected">Reject</button></div>`).join(''):removeBudgetButton('vendors',v.id))
  ];}));
  return panel('Vendor-wise purchase budgets',`${rows.length} vendors · ${money(approved)} approved allocations · ${pending} pending requests. Approved vendor allocations determine the total purchase budget; this total is counted once in the monthly plan.`,body,person.role==='purchase'?button('vendorBudget','Propose vendor budget change'):'');
}
function importedBudgetsView(data) {
  const plan=data.plan;if(!data.groups.some(g=>g.key===commitmentMain))commitmentMain=data.groups[0]?.key||'';
  const group=data.groups.find(g=>g.key===commitmentMain)||{actual:0},items=data.lines.filter(l=>l.main===commitmentMain),subs=[...new Set(items.map(l=>l.sub))];
  if(commitmentSub!=='all'&&!subs.includes(commitmentSub))commitmentSub='all';
  const pending=(state.budgetRequests||[]).filter(r=>['commitments','vendors'].includes(r.scope));
  const summary=panel('Approved monthly budget',`${labelMonth(month)} · Owner-approved plan effective ${plan.month} · ${money(plan.total)} total`,table('Main category budgets',['Main category','Approved budget','Recorded cost','Remaining','Used'],data.groups.map(g=>[`<span>${esc(g.key)}</span> <button class="btn" data-commitment-main="${esc(g.key)}" aria-label="View ${esc(g.key)} details">View</button>`,money(g.budget),money(g.actual),money(g.budget-g.actual),g.budget?(100*g.actual/g.budget).toFixed(1)+'%':'—'])));
  const visibleSubcategory = row => commitmentSub === 'all' || row.sub === commitmentSub;
  const itemRows = items.filter(visibleSubcategory).map(l => [esc(l.sub), esc(l.name), esc(locationLabel(l.location)),
    money(l.amount), money(l.actual), esc(l.frequency), person.role==='finance'?`<button class="btn" data-commitment-budget="${esc(l.id)}">Edit monthly budget</button> ${removeBudgetButton('commitments',l.id)}`:'']);
  const unallocated = data.unallocated.filter(row => row.main === commitmentMain && row.actual !== 0);
  const unallocatedRows = unallocated.filter(row => visibleSubcategory(row) || (!row.sub && row.category === commitmentSub)).map(row => [esc(row.sub || row.category),
    `<strong>${esc(row.category === 'Salaries' ? 'Salary dues awaiting allocation' : `${row.category} awaiting allocation`)}</strong>`,
    '—', '—', money(row.actual), '—', row.category === 'Salaries' ? '<button class="btn" data-view="payroll" data-payroll-page="dues">View salary dues</button>' : '']);
  const allocationNote = unallocated.length ? '<div class="help-strip">Costs awaiting allocation are already included in the main category total. Use All to see costs that span subcategories.</div>' : '';
  let detail=panel(esc(commitmentMain),'Subcategories and individual commitments. Totals include each cost once.',`<div class="subnav"><button data-commitment-sub="all" class="${commitmentSub==='all'?'active':''}">All</button>${subs.map(sub=>`<button data-commitment-sub="${esc(sub)}" class="${commitmentSub===sub?'active':''}">${esc(sub)}</button>`).join('')}</div>${table('Individual commitment budgets',['Subcategory','Item','Location','Monthly budget','Recorded cost','Frequency',''],[...unallocatedRows,...itemRows])}${allocationNote}`);
  const purchaseCategory=commitmentMain==='Purchases & suppliers';
  if(purchaseCategory){
    const vendorRows=vendorBudgetRows(state,month),outside=Math.max(0,group.actual-sum(vendorRows,'actual'));
    detail=`<section class="panel"><div class="panel-head"><div><h2>Purchases & suppliers</h2><p>Purchase budget${vendorPurchaseBudgetEnabled(state,month)?' (sum of approved vendor allocations)':''}: ${money(group.budget)} · recorded purchases: ${money(group.actual)}. Individual vendor budgets are shown below.</p></div>${person.role==='finance'&&!vendorPurchaseBudgetEnabled(state,month)?items.map(l=>`<button class="btn" data-commitment-budget="${esc(l.id)}">Edit overall purchase budget</button>`).join(''):''}</div></section>`+vendorBudgetsPanel()+`<div class="help-strip">${money(outside)} of recorded purchases is outside the active named-vendor allocations, including unallocated cash/vegetable purchases. All purchases remain included in the overall category total.</div>`;
  }
  const vendors=purchaseCategory?'':vendorBudgetsPanel();
  const approvals=panel('Budget change requests','Finance proposes item changes; Owner approves. CSV import was explicitly approved by the Owner.',table('Imported budget approvals',['Effective month','Item / vendor','Proposed budget','Status',''],pending.map(r=>[esc(r.month),esc(r.label||(r.scope==='vendors'?supplier(r.key):commitmentLine(state,r.month,r.key)?.name||r.key))+(r.reason?`<small>${esc(r.reason)}</small>`:''),r.operation==='Remove'?badge('Remove from budget','amber'):money(r.amount),badge(r.status,r.status==='Pending'?'amber':''),person.role==='owner'&&r.status==='Pending'?`<button class="btn" data-budget-decision="${esc(r.id)}" data-decision="Approved">Approve</button> <button class="btn" data-budget-decision="${esc(r.id)}" data-decision="Rejected">Reject</button>`:''])));
  return summary+detail+(data.unassigned?`<div class="warning">${money(data.unassigned)} in recorded expense costs needs a budget-item classification. It is not silently assigned to a main category.</div>`:'')+vendors+approvals+`<div class="help-strip">Monthly plan: ${money(plan.total)}. Budgets recur until an approved change takes effect. Annual AMC rows use the supplied monthly provision; they do not create a monthly payable. Bills, payments and outstanding balances are recorded separately.</div>`;
}
function budgetsView() {
  const imported=commitmentActuals(state,month);if(imported&&person.role!=='purchase')return importedBudgetsView(imported);
  const plan=budgetPlan(state,month),actual=monthlyActual(state,month);
  const shop=person.role==='purchase'?'':panel('Shop monthly budgets',`${labelMonth(month)} · select an expense category to see its subcategories`,table('Shop monthly budgets',['Category','Approved budget','Recorded this month','Remaining','Used',''],Object.keys(SHOP_BUDGETS).filter(key=>!plan.removed.shop.includes(key)).map(key=>[EXPENSE_CATEGORIES.includes(key)?`<span class="category-tab"><span>${esc(key)}</span><button data-budget-category="${esc(key)}" aria-label="View ${esc(key)} subcategories">▾</button>${person.role==='finance'?`<button class="category-plus" data-add-subcategory="${esc(key)}" aria-label="Add subcategory under ${esc(key)}">+</button>`:''}</span>`:esc(key),money(plan.shop[key]),money(actual[key]),money(plan.shop[key]-actual[key]),plan.shop[key]?`${(100*actual[key]/plan.shop[key]).toFixed(1)}%`:'—',removeBudgetButton('shop',key)])),person.role==='finance'?button('budgetRequest','Propose shop budget change'):'');
  const detail=expenseBreakdown(state,month,budgetCategory);
  const children=person.role==='purchase'?'':panel(`${budgetCategory} subcategories`,'Subcategory budgets are allocations within the main budget, not extra budget. Existing unassigned records stay in the main total.',table('Expense subcategory budgets',['Subcategory','Location','Approved allocation','Recorded cost','Remaining',''],[...detail.rows.map(c=>[esc(c.name),esc(locationLabel(c.outlet)),money(c.budget),money(c.actual),money(c.budget-c.actual),person.role==='finance'?`<button class="btn" data-child-budget="${esc(c.id)}">Propose allocation</button> ${removeBudgetButton('children',c.id)}`:'']),['Unallocated budget / unassigned costs','—',money(detail.unallocated),money(detail.unassigned),money(detail.unallocated-detail.unassigned),'']]),person.role==='finance'?`<button class="btn" data-add-subcategory="${esc(budgetCategory)}">+ Add subcategory</button>`:'');
  const requests=(state.budgetRequests||[]).filter(r=>r.month<=month||r.status==='Pending').filter(r=>person.role!=='purchase'||r.scope==='vendors');
  return `${shop}${children}${vendorBudgetsPanel()}${panel('Budget approval requests','Changes take effect only after Owner approval, from the selected month onward.',table('Budget approvals',['Effective month','Budget','Proposed amount','Requested by','Status',''],requests.map(r=>[esc(r.month),esc(r.label||(r.scope==='shop'?r.key:r.scope==='children'?subcategoryName(state,r.key):supplier(r.key)))+(r.reason?`<small>${esc(r.reason)}</small>`:''),r.operation==='Remove'?badge('Remove from budget','amber'):money(r.amount),esc(r.by),badge(r.status,r.status==='Pending'?'amber':''),person.role==='owner'&&r.status==='Pending'?`<button class="btn" data-budget-decision="${esc(r.id)}" data-decision="Approved">Approve</button> <button class="btn" data-budget-decision="${esc(r.id)}" data-decision="Rejected">Reject</button>`:''])))}<div class="help-strip">A new month starts at zero recorded cost against the approved plan; unused budget does not accumulate. Old unpaid bills carry forward. Payments settle those bills without consuming the new month’s cost budget. Shop and vendor budgets are separate views; do not add them together.</div>`;
}
function reportView() {
  const report=ownerSnapshot(state,month,today),versions=(state.monthReports||[]).filter(r=>r.month===month).slice().reverse();
  return `<div class="master-actions"><button class="btn primary" data-print-snapshot>Print / save PDF · 2 pages</button>${person.role==='owner'?'<button class="btn" data-final-report>Finalise month snapshot</button>':''}</div><p class="status-line">Live draft below. Finalise after month end and after all checks pass. Saved snapshots remain unchanged if later entries are added; finalise again to retain a revised version.</p>${versions.length?panel('Saved final snapshots','Each saved version preserves its original figures.',table('Final snapshots',['Saved on','Version',''],versions.map(r=>[esc(r.at.slice(0,19).replace('T',' ')),esc(r.id.slice(0,8)),`<button class="btn" data-print-snapshot="${esc(r.id)}">Print / save PDF</button>`]))):''}${snapshotHtml({report})}`;
}
async function printSnapshot(id) {
  const saved=await api('/month-report?'+(id?'id='+encodeURIComponent(id):'month='+month));
  $('#print-area').innerHTML=snapshotHtml(saved);document.body.classList.add('monthly-print');
  try{await document.fonts.ready;window.print();}finally{document.body.classList.remove('monthly-print');}
}
function activityView() { return panel('Activity trail','Entries in the selected month · server records keep the department used',table('Activity trail',['Date','Department','Action','Details'],state.activity.filter(a=>a.date.startsWith(month)).map(a=>[date(a.date),esc(a.by),esc(a.action),esc(a.detail)]))); }
function archiveView() {
  const entries=[...rowsFor(state.sales).map(r=>({date:r.date,type:'Daily collection',description:r.outlet,amount:r.sales,by:r.by})),...rowsFor(state.purchases).map(r=>({date:r.date,type:'Purchase bill',description:`${supplier(r.vendor)} · ${r.invoice||r.sourceReference||'No invoice number'}`,amount:r.amount,by:r.by})),...rowsFor(state.payments).map(r=>({date:r.date,type:'Supplier payment',description:`${supplier(r.vendor)} · ${r.reference}`,amount:r.amount,by:r.by})),...rowsFor(state.expenses).map(r=>({date:r.date,type:'Expense',description:r.description,amount:r.amount,by:r.by})),...rowsFor(state.receipts).map(r=>({date:r.date,type:'Receipt',description:r.description,amount:r.amount,by:r.by})),...state.payroll.filter(r=>r.date.startsWith(month)).map(r=>({date:r.date,type:'Salary due',description:r.name,amount:r.due,by:r.by})),...state.salaryPayments.filter(r=>r.date.startsWith(month)).map(r=>({date:r.date,type:'Salary payment',description:salaryName(r.employee),amount:r.amount,by:r.by}))].sort((a,b)=>b.date.localeCompare(a.date));
  return `<div class="help-strip">The current month and previous five months form the active six-month window, starting ${date(activeFrom(today))}. Older records stay in the same server database and are available here. Select any month above; use the table column filters to search by supplier, employee, reference or record type. Your department’s access still applies. Nothing is deleted when it becomes archived.</div>${panel(month<activeFrom(today).slice(0,7)?'Archived history':'Recent history',`${labelMonth(month)} · read-only history view`,table('Finance history',['Date','Record type','Supplier / employee / description','Amount','Entered by'],entries.map(r=>[date(r.date),esc(r.type),esc(r.description),money(r.amount),esc(r.by)])))}`;
}
function accessView() { return panel('Department PINs','Owner only · a changed PIN signs that department out on all devices',`<div class="panel-body">${Object.entries(PEOPLE).map(([id,p])=>`<div class="pin-status"><span><strong>${esc(p.label)}</strong><small class="muted"> ${info?.departments.find(d=>d.id===id)?.enabled?'Enabled':'Not configured'}</small></span><button class="btn" data-department="${id}">Set / change PIN</button></div>`).join('')}</div>`); }
function render() {
  if(!person) return login();
  if(!nav().includes(view)) view=nav()[0];
  $('#prototype').innerHTML=`<div class="app"><aside class="sidebar">${brand}<div class="workspace-label">YOUR WORKSPACE</div><nav class="nav" aria-label="Workspace navigation">${sidebarNav()}</nav><div class="sidebar-bottom"><div class="demo-box"><strong>Shared finance records</strong>Saved on the bakery server. Supplier and employee records are protected by department access.</div><div class="person"><span class="avatar">${person.initials}</span><span><strong>${esc(person.label)}</strong><small>PIN sign-in</small></span></div></div></aside><div class="main"><header class="topbar"><span>Workspace / <strong>${titles[view]}</strong></span><div class="topbar-right"><span>Shared server records</span><button class="btn" data-refresh>Refresh</button><button class="btn" data-logout>Sign out</button></div></header><main class="content"><div class="heading"><div><div class="eyebrow" style="margin-bottom:8px">${person.role==='owner'?'The owner’s desk':esc(person.label)}</div><h1 id="workspace-heading" tabindex="-1">${titles[view]}</h1><p>Records start 1 October 2026. Fill each day, including zero-activity days.</p></div><div class="heading-actions" ${view==='monthOpening'?'hidden':''}><label><span class="eyebrow">Month </span><input class="month-select" type="month" min="${WORKSPACE_START.slice(0,7)}" aria-label="Reporting month" value="${month}" data-month></label>${person.role==='finance'&&view==='overview'?button('cashBalance','Enter cash & bank','primary'):''}</div></div><div class="entry-day" ${view==='monthOpening'?'hidden':''}><strong>Working date</strong><button class="btn" data-day-step="-1" aria-label="Previous entry date">←</button><input type="date" aria-label="Working date" min="${WORKSPACE_START}" max="${today}" value="${entryDay}" data-entry-day><button class="btn" data-day-step="1" aria-label="Next entry date">→</button><small>Forms use this date. Reports cover the selected month.</small></div>${!['overview','access','payroll','employeeMaster','monthOpening'].includes(view)?`<div class="filters"><label class="filter-control">Location <select aria-label="Location filter" data-outlet ${person.outlet?'disabled':''}><option value="all">All locations</option>${OUTLETS.map(o=>`<option value="${esc(o)}" ${o===(person.outlet||outlet)?'selected':''}>${esc(locationLabel(o))}</option>`).join('')}</select></label><span class="scope">Supplier balances, payroll, masters and free cash cover the whole bakery.</span></div>`:''}${({overview,sales:salesView,purchases:purchasesView,expenses:expensesView,payroll:payrollView,employeeMaster:employeeMasterView,budgets:budgetsView,monthOpening:monthOpeningView,activity:activityView,archive:archiveView,access:accessView,report:reportView})[view]()}<div class="footer-note"><span>Cake Guru · Finance workspace</span><span>PIN access · Revision ${revision}</span></div></main></div></div>`;
}
function dialog(title,body) { $('#entry-dialog').innerHTML=`<div class="dialog-head"><h2 id="dialog-title">${title}</h2><button data-close aria-label="Close dialog">×</button></div><div class="dialog-body">${body}</div>`;$('#entry-dialog').showModal(); }
const field=(name,label,type='text',value='',extra='',required=true)=>`<label class="field">${label}<input name="${name}" aria-label="${esc(label)}" type="${type}" value="${esc(value)}" ${extra} ${required?'required':''}></label>`;
const amount=(name,label,value=0,extra='')=>field(name,label,'number',value,`min="0" max="100000000" step=".01" ${extra}`);
const select=(name,label,options,value='')=>`<label class="field">${label}<select name="${name}" aria-label="${esc(label)}" required>${options.map(o=>{const [id,text]=Array.isArray(o)?o:[o,o];return `<option value="${esc(id)}" ${id===value?'selected':''}>${esc(OUTLETS.includes(id)?locationLabel(text):text)}</option>`;}).join('')}</select></label>`;
const inputDate=()=>field('date','Entry date','date',entryDay,`min="${WORKSPACE_START}" max="${today}"`);
const location=()=>person.outlet?`<div class="field">Location<strong>${esc(locationLabel(person.outlet))}</strong></div>`:select('outlet','Location',OUTLETS,outlet==='all'?'Central kitchen':outlet);
const modes=()=>select('mode','Payment mode',['Bank','UPI','Cash']);
function form(kind,id='') {
  if(kind==='salaryUpload')return salaryUploadDialog();
  let title='',fields='',note='';
  if(kind==='budgetRemoval'){
    const {scope,key}=id;kind='budgetRemoveRequest';
    const label=scope==='commitments'?commitmentLine(state,month,key)?.name:scope==='vendors'?supplier(key):scope==='children'?subcategoryName(state,key):key;
    title='Permanently remove from budget';fields=`<input type="hidden" name="scope" value="${esc(scope)}"><input type="hidden" name="key" value="${esc(key)}"><div class="field wide"><strong>${esc(label)}</strong></div>${field('month','Effective month','month',month,'min="2026-10"')}${field('reason','Reason for removal','text','','maxlength="300"')}`;
    note='The Owner must approve this request. Once approved, it permanently removes the item from this and future monthly budgets, starting in the selected month. Vendor masters, expense types, existing bills, payments, unpaid balances and saved reports remain intact.';
  } else if(kind==='confirmCreditTerms') {
    title='Confirm imported credit terms';
    const pending=state.vendors.filter(v=>state.purchases.some(p=>p.vendor===v.id&&p.maturityPending));
    fields=`${select('vendor','Supplier',pending.map(v=>[v.id,v.name]))}${field('creditDays','Confirmed credit period (days)','number','','min="0" max="365" step="1"')}${field('creditLimit','Confirmed acceptable credit limit (₹)','number','','min="0" max="100000000" step=".01"')}`;
    note='Confirm the agreed terms. Imported unpaid bills will mature on bill date plus this number of days. This updates this supplier’s credit master, preserves approved budgets and does not record a payment.';
  } else if(kind==='vendor') {
    const v=state.vendors.find(v=>v.id===id)||{};
    title=id?'Edit vendor master':'Add vendor';
    fields=`${id?`<input type="hidden" name="id" value="${esc(id)}">`:''}${field('name','Supplier name','text',v.name||'','maxlength="120"')}${select('outlet','Opening balance location',OUTLETS,v.outlet||'Central kitchen')}<input type="hidden" name="budget" value="0"><div class="field">Approved monthly budget<strong>${money(budgetPlan(state,month).vendors[v.id]||0)}</strong><small>Propose changes under Budgets for Owner approval.</small></div>${amount('creditLimit','Acceptable credit limit (₹)',v.creditLimit??0)}${field('creditDays','Acceptable credit period (days)','number',v.creditDays??0,'min="0" max="365" step="1"')}${field('opening','Opening outstanding (₹; negative = advance)','number',v.openingConfirmed?v.opening:0,'min="-100000000" max="100000000" step=".01"')}${field('openingDate','Opening balance as of','date',v.openingDate||WORKSPACE_START)}${field('openingDueDate','Opening balance matures on','date',v.openingDueDate||WORKSPACE_START)}`;
    note='Opening dues default to zero on 1 October 2026; check them before entering bills. Zero credit days means payable immediately; zero credit limit means no unpaid credit is acceptable. Historical file balances were not imported. If opening dues have mixed maturity dates, use zero opening and enter their individual unpaid bills from a suitable opening date. Opening details lock after transactions. Budget and credit terms remain editable.';
  } else if(kind==='employee') {
    const e=state.employees.find(e=>e.id===id)||{};
    title=id?'Edit employee':'Add employee';
    fields=`${id?`<input type="hidden" name="id" value="${esc(id)}">`:''}${field('code','Employee code','text',e.code||'','maxlength="50"')}${field('name','Employee name','text',e.name||'','maxlength="100"')}${field('department','Department','text',e.department||'','maxlength="80"')}${field('designation','Designation','text',e.designation||'','maxlength="100"')}${select('outlet','Work location',[['','Choose a location'],...OUTLETS],e.outlet||'')}${amount('basic','Basic salary (₹)',e.basic??0)}${amount('gross','Gross salary (₹)',e.gross??0)}${amount('net','Net salary reference (₹)',e.net??0)}`;
    note='Employee salary details are a reference, not a payment. Use Record salary due for each month, then record actual payments. Imported records retain their October salary breakdown on the server.';
  } else if(kind==='purchase') {
    title='Record purchase bill'; fields=`${inputDate()}${location()}${select('vendor','Supplier',state.vendors.map(v=>[v.id,v.name]))}${field('invoice','Supplier invoice number (optional)','text','','maxlength="80"',false)}${select('category','Category',['Ingredients','Packaging'])}${amount('amount','Invoice total (₹)')}${field('description','What was purchased?','text','','maxlength="200"')}<div class="field wide"><small id="maturity-preview">Maturity is calculated from the supplier master credit period.</small></div>`;
    note='Bill maturity is fixed from its bill date and the supplier’s credit period. The owner must review the bill before payment. Enter the complete bill value, including its charges.';
  } else if(kind==='payment') {
    title='Record supplier payment';fields=`${inputDate()}${location()}${select('vendor','Supplier',state.vendors.map(v=>[v.id,v.name]))}${amount('amount','Payment amount (₹)')}${modes()}${field('reference','Payment reference / voucher','text','','maxlength="100"')}`;
    note='A payment reduces supplier dues and cash available once. Payments settle the supplier’s oldest maturity dates first. The reference must be unique for this supplier.';
  } else if(kind==='sale') {
    title='Submit daily collection';fields=`${inputDate()}${location()}${amount('sales','Invoiced sales (₹)')}${amount('cash','Cash against invoices (₹)')}${amount('upi','UPI actually received (₹)')}${amount('card','Card actually received (₹)',0)}${amount('platforms','Platform invoice value (₹)',0)}${amount('due','Due invoice value (₹)',0)}${amount('complimentary','Complimentary value (₹)',0)}${amount('opening','Opening cash float (₹)',0)}${amount('advance','Cash advances received (₹)',0)}${amount('refund','Cash advance refunds (₹)',0)}${amount('banked','Cash handed over / banked (₹)',0)}${amount('counted','Closing cash counted (₹)')}`;
    note='One collection per outlet per day. Report actual UPI/card credits, not amounts still awaiting settlement. Finance records platform settlement separately when received.';
  } else if(kind==='expenseSubcategory') {
    title='Add subcategory · '+id;
    fields=`<input type="hidden" name="parent" value="${esc(id)}">${field('name','Subcategory name','text','','maxlength="80" placeholder="e.g. Gandhi Nagar rent"')}${select('outlet','Associated location',OUTLETS)}${field('month','Budget effective month','month',month,'min="2026-10"')}${amount('amount','Proposed monthly allocation (₹)',0)}`;
    note='Finance adds the subcategory. Any proposed budget goes to the Owner for approval. Allocations must fit inside the approved main budget; they do not increase it. Zero starts without an allocation.';
  } else if(kind==='childBudget') {
    kind='budgetRequest';const child=state.expenseSubcategories.find(c=>c.id===id);
    title='Propose allocation · '+child.name;fields=`<input type="hidden" name="scope" value="children"><input type="hidden" name="key" value="${esc(id)}">${field('month','Effective month','month',month,'min="2026-10"')}${amount('amount','Monthly allocation (₹)',budgetPlan(state,month).children[id]||0)}`;
    note='Owner approval is required. All subcategory allocations together must fit within the main category budget for every affected month.';
  } else if(kind==='expenseBill') {
    title='Record expense bill';fields=`${inputDate()}${location()}${select('category','Expense category',person.role==='cashier'?['Other expenses']:['Rent','Electricity','Interest','Other expenses','Loan principal'])}<div id="expense-child-field" class="field"></div>${amount('amount','Expense / bill total (₹)')}${amount('paidNow','Amount paid now (₹)')}${field('dueDate','Payment due date','date',entryDay)}${person.role==='cashier'?'<input type="hidden" name="mode" value="Cash">':modes()}${field('description','Description / voucher','text','','maxlength="200"')}`;
    note='Record the bill in the month the expense belongs to. Enter zero paid now for an unpaid bill, or the amount paid for a part payment. Settle the remainder from Outstanding expenses. Cashiers must pay the full petty-cash amount now. Supplier and salary bills use their own registers.';
  } else if(kind==='receipt') {
    title='Record other receipt';fields=`${inputDate()}${location()}${amount('amount','Amount received (₹)')}${modes()}${field('description','Receipt description','text','','maxlength="200"')}${field('reference','Receipt reference','text','','maxlength="100"')}`;
    note='For platform settlements, due recoveries, capital or other funds actually received. Do not repeat sales collections already entered by the cashier. Do not enter internal cash-to-bank transfers.';
  } else if(kind==='salary') {
    title='Record monthly salary due';fields=`${field('date','Salary month date','date',`${month}-01`)}${select('employeeId','Employee',state.employees.map(e=>[e.id,`${e.code} · ${e.name}`]))}${amount('due','Net salary payable this month (₹)')}`;
    note='Select an employee. The net payable is recorded once for that month. Use the current employee reference as a starting point and check attendance or deductions.';
  } else if(kind==='salaryPayment') {
    title='Record salary payment';fields=`${inputDate()}${select('employee','Employee / salary month',state.payroll.filter(p=>p.date<=entryDay&&salaryRemaining(state,p,entryDay)>0).map(p=>[p.id,salaryName(p.id)]),id)}${amount('amount','Amount paid (₹)')}${modes()}`;
    note='Choose the salary month being paid. Part payments reduce its remaining balance; they do not add another expense.';
  } else if(kind==='cashBalance') {
    const previous=state.cashBalances.filter(c=>c.month<month&&c.asOf===monthEnd(c.month)&&c.actualCash!==null&&c.actualBank!==null).sort((a,b)=>b.month.localeCompare(a.month))[0];const priorMonth=new Date(Number(month.slice(0,4)),Number(month.slice(5,7))-2,1);const priorKey=priorMonth.getFullYear()+'-'+String(priorMonth.getMonth()+1).padStart(2,'0');const c=state.cashBalances.find(c=>c.month===month)||(previous?.month===priorKey?{openingCash:previous.actualCash,openingBank:previous.actualBank}:{});title='Cash and available bank balances';
    const openingLocked=(state.monthOpenings||[]).some(opening=>opening.active!==false&&opening.month===month);
    fields=`${field('month','Month','month',month,'readonly')}${field('asOf','Closing balance date','date',c.asOf||asOf())}${amount('openingCash','Cash at start of month (₹)',c.openingCash??0,openingLocked?'readonly':'')}${amount('openingBank','Bank at start of month (₹)',c.openingBank??0,openingLocked?'readonly':'')}<label class="field">Actual closing cash (₹)<input name="actualCash" aria-label="Actual closing cash (₹)" type="number" min="0" max="100000000" step=".01" value="${c.actualCash??''}"></label><label class="field">Available bank balance (₹)<input name="actualBank" aria-label="Available bank balance (₹)" type="number" min="0" max="100000000" step=".01" value="${c.actualBank??''}"></label>`;
    note='Enter actual counted cash and available bank after uncleared holds. Leave both closing figures blank until checked. Free cash uses these actual balances, less matured supplier debt or credit-limit excess. For a month-end result, enter balances on the last day of the month.';
  } else if(kind==='commitmentBudget') {
    kind='budgetRequest';const line=commitmentLine(state,month,id);
    title='Propose budget · '+line.name;fields=`<input type="hidden" name="scope" value="commitments"><input type="hidden" name="key" value="${esc(id)}">${field('month','Effective month','month',month,'min="2026-10"')}${amount('amount','Proposed monthly budget (₹)',line.amount)}`;
    note='This individual item rolls up into its subcategory and main category. The Owner must approve this change before it takes effect.';
  } else if(kind==='budgetRequest'||kind==='vendorBudget') {
    const scope=kind==='vendorBudget'?'vendors':'shop';kind='budgetRequest';
    title='Propose monthly budget';fields=`<input type="hidden" name="scope" value="${scope}">${field('month','Effective month','month',month,'min="2026-10"')}${select('key',scope==='shop'?'Category':'Supplier',scope==='shop'?Object.keys(SHOP_BUDGETS):state.vendors.map(v=>[v.id,v.name]))}${amount('amount','Proposed monthly budget (₹)')}`;
    note='The Owner must approve this request. The last approved plan carries forward until a change takes effect; earlier months keep their earlier plan.';
  } else if(kind==='expensePayment') {
    title='Pay outstanding expense';fields=`${inputDate()}${select('id','Unpaid expense',expenseOutstanding(state,asOf()).filter(e=>e.remaining>0).map(e=>[e.id,e.date+' · '+e.category+' · '+e.description+' · '+money(e.remaining)]),id)}${amount('amount','Payment amount (₹)')}${modes()}`;
    note='This payment reduces the original bill balance and cash. It does not add the expense to this month’s budget again.';
  } else if(kind==='confirmOpenings') {
    title='Confirm remaining supplier openings as zero';fields=field('date','Opening date','date',`${month}-01`);
    note=`You are confirming that ALL ${state.vendors.filter(v=>!v.openingConfirmed).length} unconfirmed suppliers have zero opening dues. Enter suppliers with real dues individually first. This action is recorded under Finance.`;
  }
  dialog(title,`<form id="record-form" data-kind="${kind}"><div class="form-grid">${fields}</div><div class="help-strip">${note}</div><div class="form-error" id="form-error" role="alert"></div><div class="dialog-actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit">Save record</button></div></form>`);
  if(kind==='salary') salaryDefault();
  if(kind==='expenseBill')addImportedExpenseChoice();
  if(kind==='expenseBill'){const form=$('#record-form');if(expenseCategory!=='all')form.elements.category.value=expenseCategory;const child=state.expenseSubcategories?.find(c=>c.id===expenseChild);if(child&&!person.outlet)form.elements.outlet.value=child.outlet;updateExpenseChild();}
}
function addImportedExpenseChoice() {
  const form=$('#record-form'),plan=activeCommitmentPlan(state,form.elements.date.value.slice(0,7));if(!plan||person.role!=='finance')return;
  const choices=plan.lines.filter(l=>!['Salaries','Purchases'].includes(l.costCategory));
  const holder=document.createElement('div');holder.className='field wide';holder.innerHTML=select('budgetLine','Approved budget item',[['','Select item / leave unassigned'],...choices.map(l=>[l.id,l.main+' / '+l.sub+' / '+l.name])]);form.querySelector('.form-grid').prepend(holder);
}
function updateImportedExpenseChoice() {
  const form=$('#record-form');if(form?.dataset.kind!=='expenseBill'||!form.elements.budgetLine)return;
  const line=commitmentLine(state,form.elements.date.value.slice(0,7),form.elements.budgetLine.value);if(!line)return;
  form.elements.category.value=line.costCategory;const aliases={'Gandhi Nagar new shop':'Gandhi Nagar','Gandhi Nagar old shop':'Gandhi Nagar'};const location=aliases[line.location]||line.location;if(OUTLETS.includes(location))form.elements.outlet.value=location;
  updateExpenseChild();
}
function updateExpenseChild() {
  const form=$('#record-form');if(form?.dataset.kind!=='expenseBill')return;
  const location=person.outlet||form.elements.outlet.value,category=form.elements.category.value;
  const choices=(state.expenseSubcategories||[]).filter(c=>c.parent===category&&c.outlet===location);
  const old=form.elements.subcategory?.value||expenseChild;
  $('#expense-child-field').innerHTML=`<label>Expense subcategory<select name="subcategory" aria-label="Expense subcategory"><option value="">Unassigned / main category</option>${choices.map(c=>`<option value="${esc(c.id)}" ${c.id===old?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label>`;
}
function salaryDefault() { const form=$('#record-form');const e=state.employees.find(e=>e.id===form?.elements.employeeId?.value);if(e) form.elements.due.value=e.net; }
function salaryUploadDialog() {
  salaryUploadInput=null;salaryUploadPreview=null;
  dialog('Upload calculated salary dues',`<form id="salary-upload-form"><div class="form-grid">${field('month','Salary month','month',month,`min="${WORKSPACE_START.slice(0,7)}"`)}<label class="field wide">Excel salary file<input type="file" name="file" aria-label="Excel salary file" accept=".xlsx,.xls,.csv" required></label></div><div class="help-strip">Use Employee code / Emp ID and Salary due / Net Pay columns. Your payroll software’s .xls register is accepted. Older templates may include a Location column, which is ignored. This updates the selected month’s calculated dues; it never records salary payments.</div><div class="form-error" id="upload-error" role="alert"></div><div class="dialog-actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn" type="submit">Preview / recheck file</button></div></form><div id="salary-upload-preview"></div><div class="dialog-actions"><button class="btn primary" data-confirm-salary-upload hidden>Confirm salary dues</button></div>`);
}
async function previewUpload(form) {
  const file=form.elements.file.files[0];
  if(!file||file.size>4*1024*1024)throw new Error('Choose a salary file no larger than 4 MB.');
  const encoded=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(new Error('Unable to read this file.'));reader.readAsDataURL(file);});
  salaryUploadInput={month:form.elements.month.value,filename:file.name,file:encoded};
  salaryUploadPreview=await api('/salary-upload',salaryUploadInput);
  const p=salaryUploadPreview;
  $('#salary-upload-preview').innerHTML=`<div class="help-strip">${p.count} employee rows · Calculated dues ${money(p.total)} · ${p.errors?`${p.errors} errors — nothing saved`:'Ready to confirm; no payments will be created'}</div>${table('Salary upload preview',['Excel row','Code','Employee','Calculated due','Previous due','Already paid','Action / errors'],p.rows.map(r=>[r.row,esc(r.code),esc(r.name),r.due===null?'Invalid':money(r.due),r.previous===null?'New':money(r.previous),money(r.paid),r.errors.length?`<span class="negative">${r.errors.map(esc).join('<br>')}</span>`:badge(r.action)]))}`;
  $('[data-confirm-salary-upload]').hidden=p.errors>0;
}
async function save(kind,input) {
  if(saving) return false; saving=true;
  try { const result=await api('/records',{kind,input,revision});accept(result);render();return true; }
  catch(e) { if(e.status===409) {accept(await api('/state'));} throw e; }
  finally {saving=false;}
}
function showLedger(id) {
  const v=state.vendors.find(v=>v.id===id);if(!v)return;const p=vendorPosition(state,v,asOf());
  const rows=[...state.purchases.filter(p=>p.vendor===id&&p.date<=asOf()).map(p=>({date:p.date,label:`Bill ${p.invoice||p.sourceReference||'No invoice number'}`,value:p.amount,due:p.dueDate})),...state.payments.filter(p=>p.vendor===id&&p.date<=asOf()).map(p=>({date:p.date,label:`Payment ${p.reference}`,value:-p.amount,due:''})),
    ...balanceAdjustments(state,'vendor',id,asOf()).filter(row=>row.delta!==0).map(row=>({date:row.date,label:'Owner opening adjustment',value:row.delta,due:row.delta>0?row.dueDate:''}))].sort((a,b)=>a.date.localeCompare(b.date));
  dialog(esc(v.name),`<div class="help-strip">Opening: ${v.openingConfirmed?money(v.opening):'Not confirmed'} · Outstanding: ${money(p.outstanding)} · Matured: ${money(p.matured)} · Needed now: ${p.required===null?'Set credit limit':money(p.required)}</div>${table('Supplier ledger',['Date','Entry','Bill / payment','Matures'],rows.map(r=>[date(r.date),esc(r.label),money(r.value),r.due?date(r.due):'—']))}<div class="dialog-actions"><button class="btn" data-close>Close</button></div>`);
}
function cashDetail(id) {
  const s=state.sales.find(s=>s.id===id);if(!s)return;const c=cashPosition(state,s);
  dialog(`${esc(locationLabel(s.outlet))} · ${date(s.date)}`,`<div class="detail-list">${[['Sales',s.sales],['Cash received',s.cash],['UPI + card received',s.upi+s.card],['Platform invoice value',s.platforms],['Advances',s.advance],['Refunds',s.refund],['Petty cash',c.petty],['Cash handed over',s.banked],['Expected closing cash',c.expected],['Counted cash',s.counted],['Cash difference',c.difference],['Sales allocation difference',s.sales-s.cash-s.upi-s.card-s.platforms-s.due-s.complimentary]].map(([k,v])=>`<div><span>${k}</span><strong>${money(v)}</strong></div>`).join('')}</div><div class="dialog-actions">${person.role==='owner'&&s.status!=='Reviewed'?`<button class="btn primary" data-review-sale="${esc(s.id)}">Mark reviewed</button>`:''}<button class="btn" data-close>Close</button></div>`);
}
document.addEventListener('click',async event=>{
  const b=event.target.closest('button');if(!b)return;
  try {
    if(b.dataset.removeBudget)form('budgetRemoval',{scope:b.dataset.removeBudget,key:b.dataset.budgetKey});
    else if(b.hasAttribute('data-commitment-main')){commitmentMain=b.dataset.commitmentMain;commitmentSub='all';render();}
    else if(b.hasAttribute('data-commitment-sub')){commitmentSub=b.dataset.commitmentSub;render();}
    else if(b.dataset.commitmentBudget)form('commitmentBudget',b.dataset.commitmentBudget);
    else if(b.dataset.addSubcategory)form('expenseSubcategory',b.dataset.addSubcategory);
    else if(b.dataset.childBudget)form('childBudget',b.dataset.childBudget);
    else if(b.dataset.budgetCategory){budgetCategory=b.dataset.budgetCategory;render();}
    else if(b.hasAttribute('data-expense-category')){expenseCategory=b.dataset.expenseCategory;expenseChild='';render();}
    else if(b.hasAttribute('data-expense-child')){expenseChild=b.dataset.expenseChild;render();}
    else if(b.hasAttribute('data-print-snapshot'))await printSnapshot(b.dataset.printSnapshot);
    else if(b.hasAttribute('data-final-report')){await save('finalReport',{month});notify('Final month snapshot saved.');}
    else if(b.dataset.budgetDecision){await save('budgetDecision',{id:b.dataset.budgetDecision,decision:b.dataset.decision});notify('Budget decision recorded.');}
    else if(b.dataset.expensePayment)form('expensePayment',b.dataset.expensePayment);
    else if(b.dataset.view && nav().includes(b.dataset.view)){
      view=b.dataset.view;
      if(view==='monthOpening') {
        openingPreview=null;
        await loadOpeningBalances();
      }
      if(view==='payroll') payrollPage=b.dataset.payrollPage==='dues'||b.dataset.dashboardSection==='salary-dues'?'dues':'payments';
      if(view==='access')info=await api('/info');
      if(b.hasAttribute('data-dashboard-tile')) {
        outlet='all'; expenseCategory='all'; expenseChild='';
        if(b.dataset.dashboardTab) tab=b.dataset.dashboardTab;
      }
      render();
      if(b.hasAttribute('data-dashboard-tile') || ['payroll','employeeMaster'].includes(view)) {
        const target = document.getElementById(b.dataset.dashboardSection || 'workspace-heading');
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'start' });
      }
    }
    else if(b.dataset.tab){tab=b.dataset.tab;render();}
    else if(b.hasAttribute('data-download-salary-template'))await downloadSalaryTemplate(b);
    else if(b.dataset.add)form(b.dataset.add);
    else if(b.hasAttribute('data-confirm-salary-upload')){
      if(!salaryUploadInput||!salaryUploadPreview||salaryUploadPreview.errors)throw new Error('Preview and fix the file first.');
      b.disabled=true;
      try{accept(await api('/salary-upload',{...salaryUploadInput,confirm:true,revision:salaryUploadPreview.revision}));if(month!==salaryUploadInput.month){month=salaryUploadInput.month;entryDay=defaultWorkingDate(state,month,today);}$('#entry-dialog').close();render();notify('Calculated salary dues updated. No payments were recorded.');}
      finally{b.disabled=false;}
    }
    else if(b.dataset.editVendor)form('vendor',b.dataset.editVendor);
    else if(b.dataset.editEmployee)form('employee',b.dataset.editEmployee);
    else if(b.dataset.salaryPayment)form('salaryPayment',b.dataset.salaryPayment);
    else if(b.dataset.ledger)showLedger(b.dataset.ledger);
    else if(b.dataset.cashDetail)cashDetail(b.dataset.cashDetail);
    else if(b.dataset.reviewPurchase){const p=state.purchases.find(p=>p.id===b.dataset.reviewPurchase);dialog(`Review ${esc(p.invoice||p.sourceReference||'No invoice number')}`,`<div class="detail-list">${[['Supplier',supplier(p.vendor)],['Bill date',date(p.date)],['Amount',money(p.amount)],['Matures',date(p.dueDate)],['Description',p.description],['Entered by',p.by]].map(([k,v])=>`<div><span>${k}</span><strong>${esc(v)}</strong></div>`).join('')}</div><div class="dialog-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" data-confirm-bill="${esc(p.id)}">Mark reviewed</button></div>`);}
    else if(b.dataset.confirmBill||b.dataset.reviewSale){if(await save(b.dataset.confirmBill?'reviewPurchase':'reviewSale',{id:b.dataset.confirmBill||b.dataset.reviewSale})){$('#entry-dialog').close();notify('Review recorded.');}}
    else if(b.dataset.department){dialog(`Set PIN · ${esc(PEOPLE[b.dataset.department].label)}`,`<form id="department-form"><input type="hidden" name="department" value="${b.dataset.department}">${field('pin','New PIN','password','','inputmode="numeric" pattern="[0-9]{6,12}" minlength="6" maxlength="12" autocomplete="new-password"')}${field('confirm','Confirm PIN','password','','inputmode="numeric" pattern="[0-9]{6,12}" minlength="6" maxlength="12" autocomplete="new-password"')}<div id="form-error" class="form-error" role="alert"></div><div class="help-strip">Use a different PIN for each department. The affected department will be signed out on all devices.</div><div class="dialog-actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit">Save PIN</button></div></form>`);}
    else if(b.hasAttribute('data-close'))$('#entry-dialog').close();
    else if(b.hasAttribute('data-logout')){await api('/logout',{});person=null;state=null;info=await api('/info');login();}
    else if(b.hasAttribute('data-refresh')){await refresh();notify('Latest records loaded.');}
    else if(b.hasAttribute('data-reload-opening')){await loadOpeningBalances();render();}
    else if(b.dataset.dayStep){const day=new Date(`${entryDay}T12:00:00Z`);day.setUTCDate(day.getUTCDate()+Number(b.dataset.dayStep));const next=day.toISOString().slice(0,10);if(next>=WORKSPACE_START&&next<=today){entryDay=next;month=next.slice(0,7);render();}}
    else if(b.dataset.workDay){entryDay=b.dataset.workDay;form('sale');}
    else if(b.hasAttribute('data-open-masters')){view='purchases';tab='masters';render();}
  } catch(e){notify(e.message);}
});
document.addEventListener('change',async event=>{
  if(event.target.hasAttribute('data-opening-month')) {
    openingMonth=event.target.value; openingPreview=null;
    try { await loadOpeningBalances(); } catch(e) { notify(e.message); }
    render(); return;
  }
  if(event.target.closest('#salary-upload-form')){salaryUploadInput=null;salaryUploadPreview=null;$('#salary-upload-preview').innerHTML='';$('[data-confirm-salary-upload]').hidden=true;}
  if(event.target.hasAttribute('data-entry-day')){if(event.target.value>=WORKSPACE_START&&event.target.value<=today){entryDay=event.target.value;month=entryDay.slice(0,7);render();}}
  if(event.target.hasAttribute('data-month')){if(/^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value)){month=event.target.value;entryDay=defaultWorkingDate(state,month,today);render();}}
  if(event.target.hasAttribute('data-outlet')){outlet=event.target.value;render();}
  if(event.target.name==='employeeId')salaryDefault();
  if(event.target.name==='budgetLine')updateImportedExpenseChoice();
  if(event.target.name==='category'&&$('#record-form')?.dataset.kind==='expenseBill'&&$('#record-form').elements.budgetLine)$('#record-form').elements.budgetLine.value='';
  if(['category','outlet'].includes(event.target.name))updateExpenseChild();

  const form=$('#record-form');if(form?.dataset.kind==='purchase'&&['vendor','date'].includes(event.target.name)){const v=state.vendors.find(v=>v.id===form.elements.vendor.value);if(v&&v.creditDays!==null){const d=new Date(`${form.elements.date.value}T12:00:00Z`);if(!Number.isNaN(d.valueOf())){d.setUTCDate(d.getUTCDate()+v.creditDays);$('#maturity-preview').textContent=`Matures on ${date(d.toISOString().slice(0,10))} · ${v.creditDays} days credit`;}}}
});
document.addEventListener('submit',async event=>{
  if(event.target.id==='month-opening-form') {
    event.preventDefault();
    const form=event.target, submit=form.querySelector('[type=submit]');
    submit.disabled=true;
    try {
      if(!openingPreview)throw new Error('Reload the opening balances.');
      const rows=openingPreview.rows.map((row,index)=>({kind:row.kind,key:row.key,
        amount:form.elements[`balance-${index}`].value,dueDate:form.elements[`maturity-${index}`]?.value}));
      accept(await api('/month-opening',{month:openingMonth,revision:openingRevision,rows,
        openingCash:form.elements.openingCash.value,openingBank:form.elements.openingBank.value,
        reason:form.elements.openingReason.value,confirm:form.elements.confirmOpening.checked}));
      month=openingMonth; entryDay=`${month}-01`;
      await loadOpeningBalances();render();notify('Opening balances confirmed. The new month is ready.');
    } catch(e) { $('#opening-error').textContent=e.message; }
    finally { submit.disabled=false; }
    return;
  }
  const form=event.target;if(!['login-form','record-form','department-form','salary-upload-form'].includes(form.id))return;event.preventDefault();
  if(form.id==='salary-upload-form'){const b=form.querySelector('[type=submit]');b.disabled=true;$('#upload-error').textContent='';try{await previewUpload(form);}catch(e){$('#upload-error').textContent=e.message;}finally{b.disabled=false;}return;}
  const data=Object.fromEntries(new FormData(form));const submit=form.querySelector('[type=submit]');submit.disabled=true;
  try {
    if(form.id==='login-form'){
      if(info.setupRequired){if(data.pin!==data.confirm)throw new Error('The PIN confirmation does not match.');await api('/setup',{pin:data.pin});info=await api('/info');login();notify('Owner PIN saved. Sign in to configure your teams.');}
      else{accept(await api('/login',data));view=nav()[0];await openRequestedMonth();render();}
    }else if(form.id==='department-form'){
      if(data.pin!==data.confirm)throw new Error('The PIN confirmation does not match.');const result=await api('/departments',{department:data.department,pin:data.pin});$('#entry-dialog').close();info=await api('/info');if(result.signedOut){person=null;state=null;}render();notify('Department PIN saved.');
    }else if(await save(form.dataset.kind,data)){if(form.dataset.kind==='sale'){const next=new Date(`${data.date}T12:00:00Z`);next.setUTCDate(next.getUTCDate()+1);entryDay=next.toISOString().slice(0,10)>today?today:next.toISOString().slice(0,10);month=entryDay.slice(0,7);render();}$('#entry-dialog').close();notify('Saved to the shared server.');}
  }catch(e){const target=form.querySelector('.form-error');if(target)target.textContent=e.message;else notify(e.message);}
  finally{submit.disabled=false;}
});
initTables({head:()=>`<h1>Cake Guru · ${labelMonth(month)}</h1>`,print:html=>{$('#print-area').innerHTML=html;document.body.classList.add('table-print');window.print();document.body.classList.remove('table-print');}});
async function start(){try{info=await api('/info');if(!info.setupRequired){try{accept(await api('/state'));}catch(e){if(e.status!==401)throw e;}}
  await openRequestedMonth();
  render();}catch(e){$('#prototype').innerHTML=`<div class="app-error"><h1>Unable to open finance workspace</h1><p class="help-strip">${esc(e.message)}</p><p>Start the prepared trial with <code>npm run finance:trial</code>, or enable the finance module on the configured server.</p></div>`;}}
await start();
setInterval(()=>{if(person&&view!=='monthOpening'&&!saving&&!$('#entry-dialog').open&&document.visibilityState==='visible')refresh().catch(e=>notify(e.message));},45000);
