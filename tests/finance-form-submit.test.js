import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

// HTMLFormElement named fields can shadow .id; exercise the real submit handler.
const source=readFileSync(new URL('../public/finance-workspace.js',import.meta.url),'utf8');
const handlerSource=source.slice(source.indexOf("document.addEventListener('submit',async event=>{"),source.indexOf('\ninitTables('));
for(const kind of ['cashierDecision','expensePayment'])test(`Finance ${kind} submits when its id field shadows the form id`,async()=>{
 let handler,prevented=false,closed=false,saved;
 const submit={disabled:false,value:'Accepted'};
 const form={id:{value:'record-123'},getAttribute:name=>name==='id'?'record-form':null,dataset:{kind},querySelector:()=>submit};
 runInNewContext(handlerSource,{
  document:{addEventListener:(name,fn)=>{handler=fn;}},
  FormData:class{*[Symbol.iterator](){yield ['id','record-123'];yield ['amount','100'];}},
  save:async(k,input)=>{saved={kind:k,input};return true;},
  $:()=>({close:()=>{closed=true;}}),notify:()=>{},person:{role:'finance'},
 });
 await handler({target:form,submitter:submit,preventDefault(){prevented=true;}});
 assert.equal(prevented,true,'Prevent native navigation, retaining the workspace');
 assert.equal(saved?.kind,kind);assert.equal(saved?.input.id,'record-123');
 if(kind==='cashierDecision')assert.equal(saved.input.decision,'Accepted');
 assert.equal(closed,true);assert.equal(submit.disabled,false);
});
