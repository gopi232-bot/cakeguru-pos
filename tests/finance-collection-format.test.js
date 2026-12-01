import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyWorkspace,freeCash} from '../public/finance-workspace-model.js';
import {addRecord,PEOPLE,cashPosition} from '../public/finance-prototype-model.js';
import {collectionComparison,legacyCollectionComparison} from '../public/finance-collection-format.js';
const entry=()=>({date:'2026-11-01',collectionFormat:'simple-v1',posCash:600,actualCash:590,posCard:100,actualCard:100,posUpi:300,actualUpi:310,posDue:50,actualDue:50,posCancel:100,actualCancel:100,counted:''});
test('R111 simple comparison totals exclude reference cancellations, preserve channels and do not invent a closing count',()=>{
 const s=emptyWorkspace('2026-10-01'),row=addRecord(s,PEOPLE.gandhi,'sale',{...entry(),sales:999999,cash:999999});
 assert.equal(row.outlet,'Gandhi Nagar');assert.equal(row.sales,1050);assert.equal(row.cash,590);assert.equal(row.upi,310);assert.equal(row.due,50);
 const comparison=collectionComparison(row);assert.equal(comparison.pos,1050);assert.equal(comparison.actual,1050);assert.equal(comparison.difference,0);assert.equal(comparison.lines[0].difference,-10);
 assert.equal(cashPosition(s,row).difference,null);
 s.cashBalances=[{month:'2026-11',asOf:'2026-11-01',openingCash:0,openingBank:0,actualCash:590,actualBank:410}];
 assert.equal(freeCash(s,'2026-11').collections,1000);
 assert.equal(freeCash(s,'2026-11').outflow,0);
});
test('R111 signed net channels are accepted; reference cancellations must be positive and all comparison inputs valid',()=>{
 const s=emptyWorkspace('2026-10-01');const row=addRecord(s,PEOPLE.gandhi,'sale',{...entry(),posCard:-50,actualCard:-50,counted:590});assert.equal(row.card,-50);assert.equal(cashPosition(s,row).difference,0);
 for(const patch of [{actualCash:''},{actualCash:'bad'},{posCancel:-1},{actualCancel:Infinity},{collectionFormat:'unknown'}])assert.throws(()=>addRecord(emptyWorkspace('2026-10-01'),PEOPLE.gandhi,'sale',{...entry(),...patch}));
});
test('R111 legacy collection and petty-cash drawer calculations retain their existing meaning',()=>{
 const s=emptyWorkspace('2026-10-01');s.expenses=[{date:'2026-11-01',outlet:'Gandhi Nagar',mode:'Cash',amount:10}];
 const row=addRecord(s,PEOPLE.gandhi,'sale',{date:'2026-11-01',sales:100,cash:100,counted:90});
 assert.equal(cashPosition(s,row).difference,0);assert.equal(row.collectionFormat,undefined);
});
test('R111 older records use the compact comparison without inventing POS splits or changing stored figures',()=>{
 const row={sales:142496,cash:41275,upi:78296,card:15300,due:0,platforms:0,complimentary:0,counted:41275};
 const before=structuredClone(row),view=legacyCollectionComparison(row);
 assert.equal(view.pos,142496);assert.equal(view.actual,134871);assert.equal(view.difference,-7625);
 assert.ok(view.lines.every(line=>line.pos===null&&line.difference===null));assert.equal(view.lines.at(-1).actual,null);assert.deepEqual(row,before);
 assert.equal(legacyCollectionComparison({...row,platforms:100}).actual,null);
 assert.equal(legacyCollectionComparison({...row,cash:undefined}).actual,null);
});
