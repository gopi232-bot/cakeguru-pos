import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../public/finance-workspace.js',import.meta.url),'utf8');
const navigation=source.slice(source.indexOf('function showBudgetDetails()'),source.indexOf("\ndocument.addEventListener('input'"));
for(const role of ['owner','finance'])for(const [attribute,value] of [['commitmentMain','Purchases & suppliers'],['commitmentMain','People & professional services'],['commitmentSub','Salaries']]){
 test(`Budget ${attribute} reveals the selected details for ${role}`,async()=>{
  const calls=[];let click;
  const target={focus:()=>calls.push('focus'),scrollIntoView:()=>calls.push('scroll')};
  const context={person:{role},view:'budgets',saving:false,commitmentMain:'',commitmentSub:'Professional services',
   render:()=>calls.push('render'),notify:message=>assert.fail(message),
   document:{addEventListener:(_,handler)=>{click=handler;},getElementById:id=>{assert.equal(id,'budget-category-details');return target;}}};
  runInNewContext(navigation,context);
  await click({target:{closest:()=>({dataset:{[attribute]:value},hasAttribute:name=>name===`data-${attribute.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())}`})}});
  assert.equal(context[attribute],value);
  if(attribute==='commitmentMain')assert.equal(context.commitmentSub,'all');
  assert.deepEqual(calls,['render','focus','scroll'],'Reveal the newly rendered details, including repeat clicks');
  if(attribute==='commitmentMain'){
   calls.length=0;
   await click({target:{closest:()=>({dataset:{commitmentMain:value},hasAttribute:name=>name==='data-commitment-main'})}});
   assert.equal(context.commitmentMain,'','Clicking the selected category collapses it');
   assert.deepEqual(calls,['render']);
  }
 });
}

test('Budget detail is directly after its parent row and absent when collapsed',()=>{
 const htmlSource=source.slice(source.indexOf('function panel('),source.indexOf('\nfunction overview('));
 // Only the two markup helpers are needed; no server, browser or financial records.
 const helpers=htmlSource.slice(0,htmlSource.indexOf('\n',htmlSource.indexOf('function table(')));
 const context={esc:String};runInNewContext(helpers,context);
 const rows=[['People','1100000'],['Premises','420000']];
 const closed=context.table('Budgets',['Category','Budget'],rows);
 assert.ok(!closed.includes('budget-detail-row'));
 const open=context.table('Budgets',['Category','Budget'],rows,{detailRows:{0:'<div>Staff salaries</div>'}});
 assert.match(open,/<td>1100000<\/td><\/tr><tr class="sub-row budget-detail-row"><td colspan="2"><div>Staff salaries<\/div><\/td><\/tr><tr><td>Premises/);
});
