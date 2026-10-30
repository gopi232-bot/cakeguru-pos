import test from 'node:test';
import assert from 'node:assert/strict';
import { runContext, requestContext } from '../server/platform/context.js';
test('overlapping requests preserve outlet, approver and correlation ID', async () => {
  const results = await Promise.all([1,2,3].map(outletId => runContext({ outletId }, async () => {
    requestContext().approver = `manager-${outletId}`;
    await new Promise(resolve => setTimeout(resolve, (4-outletId)*5));
    assert.equal(requestContext().outletId, outletId);
    assert.equal(requestContext().approver, `manager-${outletId}`);
    return requestContext().requestId;
  })));
  assert.equal(new Set(results).size,3);
});
test('jobs must declare context and nested jobs do not overwrite their parent', () => {
  assert.throws(requestContext, /explicit/);
  runContext({outletId:7},()=>{
    runContext({outletId:9},()=>assert.equal(requestContext().outletId,9));
    assert.equal(requestContext().outletId,7);
  });
});
