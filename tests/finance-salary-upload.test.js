import test from 'node:test';
import assert from 'node:assert/strict';
import XLSX from 'xlsx';
import { emptyWorkspace, configureWorkspace } from '../public/finance-workspace-model.js';
import { PEOPLE, addRecord } from '../public/finance-prototype-model.js';
import { previewSalaryUpload, commitSalaryUpload, salaryTemplate } from '../server/features/finance/salary-upload.js';

function state() {
  const s=emptyWorkspace('2026-10-01');s.employees=[{id:'e1',code:'1001',name:'Test Employee',department:'Production',designation:'Assistant',outlet:'Central kitchen',basic:10000,gross:10000,net:10000}];return s;
}
function file(rows,format='xlsx') {
  const b=XLSX.utils.book_new();XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet(rows),'Salary');
  return {month:'2026-10',filename:`salary_register_2026-10.${format}`,file:XLSX.write(b,{bookType:format==='xls'?'biff8':'xlsx',type:'buffer'}).toString('base64')};
}
const header=['Emp ID','Name','Net Pay'];
test('R89 October start, missing values zero, supplied budgets retained; zero days allow immediate maturity',()=>{
  const s=state();s.vendors=[{id:'v1',name:'Existing budget',budget:50000,outlet:'Central kitchen',opening:0},{id:'v2',name:'Missing budget',budget:null,outlet:'Central kitchen',opening:0}];
  configureWorkspace(s);
  assert.equal(s.startDate,'2026-10-01');assert.equal(s.vendors[0].budget,50000);assert.equal(s.vendors[1].budget,0);
  assert.deepEqual(s.vendors.map(v=>[v.creditDays,v.creditLimit,v.openingDate]),[[0,0,'2026-10-01'],[0,0,'2026-10-01']]);
  const p=addRecord(s,PEOPLE.purchase,'purchase',{date:'2026-10-01',vendor:'v1',outlet:'Central kitchen',invoice:'I-1',amount:100,category:'Ingredients',description:'Test purchase'});
  assert.equal(p.dueDate,'2026-10-01');
  assert.throws(()=>addRecord(s,PEOPLE.vengikkal,'sale',{date:'2026-09-30'}),/Entries start/);
  const zero=addRecord(s,PEOPLE.vengikkal,'sale',{date:'2026-10-01'});assert.equal(zero.sales,0);
});
test('R89 xls and xlsx preview salary dues without creating payments; confirm is idempotent',()=>{
  for(const format of ['xls','xlsx']) {
    const s=state(),input=file([header,[1001,'Test Employee',12345.5]],format);
    const preview=previewSalaryUpload(s,PEOPLE.finance,input);
    assert.equal(preview.errors,0);assert.equal(preview.total,12345.5);assert.equal(s.payroll.length,0);
    commitSalaryUpload(s,PEOPLE.finance,input);
    assert.equal(s.payroll[0].due,12345.5);assert.equal(s.salaryPayments.length,0);assert.equal(s.salaryImports.length,1);
    const id=s.payroll[0].id;commitSalaryUpload(s,PEOPLE.finance,input);
    assert.equal(s.payroll.length,1);assert.equal(s.payroll[0].id,id);assert.equal(s.salaryImports.length,1);
  }
});
test('R89 update calculated salary after part payment without changing payment or another month',()=>{
  const s=state();commitSalaryUpload(s,PEOPLE.finance,file([header,[1001,'Test Employee',10000]]));
  const id=s.payroll[0].id;s.salaryPayments.push({id:'paid',employee:id,date:'2026-10-10',amount:5000,mode:'Bank'});
  s.payroll.push({id:'later',employeeId:'e1',date:'2026-11-01',due:20000});
  commitSalaryUpload(s,PEOPLE.finance,file([header,[1001,'Test Employee',11000]]));
  assert.equal(s.payroll[0].id,id);assert.equal(s.payroll[0].due,11000);assert.equal(s.payroll[1].due,20000);assert.equal(s.salaryPayments[0].amount,5000);
  commitSalaryUpload(s,PEOPLE.finance,file([header,[1001,'Test Employee',4999]]));
  assert.equal(s.payroll[0].due,4999);
  assert.equal(s.salaryPayments[0].amount,5000);
});
test('R89 rejects invalid or duplicate rows atomically, wrong months and non-finance access',()=>{
  const s=state(),input=file([header,[1001,'Test Employee',10000],[1001,'Test Employee',9000],[9999,'Unknown',1000]]);
  assert.ok(previewSalaryUpload(s,PEOPLE.finance,input).errors>=2);
  assert.throws(()=>commitSalaryUpload(s,PEOPLE.finance,input),/Fix all/);assert.equal(s.payroll.length,0);
  assert.throws(()=>previewSalaryUpload(s,PEOPLE.purchase,input),/Only finance/);
  assert.throws(()=>previewSalaryUpload(s,PEOPLE.finance,{...input,month:'2026-09'}),/on or after/);
  assert.throws(()=>previewSalaryUpload(s,PEOPLE.finance,{...input,month:'2026-11'}),/filename indicates/);
  assert.ok(previewSalaryUpload(s,PEOPLE.finance,file([header,[1001,'Test Employee',-1]])).errors>0);
  assert.ok(previewSalaryUpload(s,PEOPLE.finance,file([header,[1001,'Wrong person',1]])).errors>0);
});
test('R89 whole-bakery salary dues need no location and legacy location columns are ignored',()=>{
  const s=state();s.employees[0].outlet='';
  const input=file([header,[1001,'Test Employee',10000]]);
  assert.equal(previewSalaryUpload(s,PEOPLE.finance,input).errors,0);
  commitSalaryUpload(s,PEOPLE.finance,input);
  assert.equal(s.payroll[0].outlet,undefined);
  assert.equal(s.employees[0].outlet,'');
  s.payroll[0].outlet='Vengikkal'; // An earlier salary record may carry a location.
  const legacy=file([[...header,'Location'],[1001,'Test Employee',11000,'Old outlet name']]);
  commitSalaryUpload(s,PEOPLE.finance,{...legacy,defaultOutlet:'Old default'});
  assert.equal(s.payroll[0].due,11000);
  assert.equal(s.payroll[0].outlet,'Vengikkal');
  assert.equal(s.employees[0].outlet,'');
  const manual=addRecord(s,PEOPLE.finance,'salary',{date:'2026-11-01',employeeId:'e1',due:12000});
  assert.equal(manual.outlet,undefined);
  const fresh=state(),template=salaryTemplate(fresh,'2026-10');
  const workbook=XLSX.read(template,{type:'buffer'});
  const [columns]=XLSX.utils.sheet_to_json(workbook.Sheets['Salary dues'],{header:1});
  assert.deepEqual(columns,['Employee code','Name','Salary due','Month']);
  const p=previewSalaryUpload(fresh,PEOPLE.finance,{month:'2026-10',filename:'Salary_dues_2026-10.xlsx',file:template.toString('base64')});
  assert.equal(p.errors,0);assert.equal(p.total,0);
});
