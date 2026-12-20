import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { request as httpRequest } from 'node:http';
import { proxyTrust } from '../server/platform/proxy.js';
import { registerFinanceWorkspace } from '../server/features/finance/routes.js';

test('R87 hosted HTTPS sign-in passes same-origin guard behind one trusted proxy', async t => {
  process.env.FINANCE_WORKSPACE_ENABLED='1';
  const db=new DatabaseSync(':memory:'),app=express();
  app.set('trust proxy',proxyTrust('1'));app.use(express.json());registerFinanceWorkspace(app,db);
  const listener=app.listen(0,'127.0.0.1');await once(listener,'listening');
  t.after(()=>{listener.close();db.close();});
  const base=`http://127.0.0.1:${listener.address().port}`;
  const request=(origin,extra={})=>new Promise((resolve,reject)=>{
    const req=httpRequest(base+'/api/finance-workspace/login',{method:'POST',headers:{host:'bakery.example',origin,'content-type':'application/json','x-forwarded-proto':'https','sec-fetch-site':'same-origin',...extra}},res=>{
      let body='';res.on('data',chunk=>body+=chunk);res.on('end',()=>resolve({status:res.statusCode,json:async()=>JSON.parse(body)}));
    });req.on('error',reject);req.end(JSON.stringify({department:'owner',pin:'invalid-test-input'}));
  });
  const same=await request('https://bakery.example');assert.equal(same.status,401);
  assert.equal((await same.json()).error,'Department or PIN is incorrect.');
  assert.equal((await request('https://other.example')).status,403);
  assert.equal((await request('https://bakery.example',{'sec-fetch-site':'cross-site'})).status,403);
  assert.equal(proxyTrust('0'),0);assert.equal(proxyTrust('2'),2);assert.equal(proxyTrust(), 'loopback');assert.equal(proxyTrust('loopback'),'loopback');
});
