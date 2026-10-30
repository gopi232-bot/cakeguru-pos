import test from 'node:test';
import assert from 'node:assert/strict';
import { priceLine } from '../server/next/money.js';
test('weight and tax round half-up in exact integer arithmetic',()=>{
  assert.deepEqual(priceLine(19999,1250,500),{net:24999,tax:1250,total:26249});
  assert.deepEqual(priceLine(1,500,0),{net:1,tax:0,total:1});
  assert.deepEqual(priceLine(10,1000,500),{net:10,tax:1,total:11});
});
test('invalid numeric and excessive-value inputs cannot coerce into a valid price',()=>{
  for(const value of [NaN,Infinity,-1,1.5,'100'])assert.throws(()=>priceLine(value,1000,0));
  assert.throws(()=>priceLine(1_000_000_000,1_000_000,10000),/exceeds/);
});
test('tax-inclusive catalogue prices preserve the customer total and extract rounded tax',()=>{
  assert.deepEqual(priceLine(10000,1000,500,true),{net:9524,tax:476,total:10000});
  assert.deepEqual(priceLine(10000,1050,500,true),{net:10000,tax:500,total:10500});
  assert.deepEqual(priceLine(1,1000,0,true),{net:1,tax:0,total:1});
});
