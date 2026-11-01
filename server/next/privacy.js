import { randomBytes } from 'node:crypto';
import { authorize, digest, identifier, requireValue as need, text, whole } from './security.js';

const one=async(c,sql,args=[])=>(await c.query(sql,args)).rows[0];
async function event(c,user,outlet,action,object,data,rid){
  await c.query('INSERT INTO audit_events(actor_id,outlet_id,action,object_id,data,request_id) VALUES($1,$2,$3,$4,$5,$6)',[user?.id||null,outlet,action,object,JSON.stringify(data),rid]);
}
export async function privacyOfficer(c,user,outlet=null){
  if(user.is_admin)return authorize(c,user,null,'admin');
  need(outlet,'An outlet scope is required',403);return authorize(c,user,outlet,'privacy');
}
export async function currentConsent(c,orderId,purpose='order_updates'){
  const row=await one(c,'SELECT action FROM consent_events WHERE order_id=$1 AND purpose=$2 ORDER BY id DESC LIMIT 1',[orderId,purpose]);
  return row?.action==='granted';
}
export async function makeWithdrawalLink(c,orderId){
  const token=randomBytes(32).toString('base64url');
  await c.query("INSERT INTO withdrawal_links(token_hash,order_id,expires_at) VALUES($1,$2,clock_timestamp()+interval '1 year')",[digest(token),orderId]);
  return {withdrawalPath:`/preferences.html#${token}`,scope:'Optional WhatsApp updates for this order only'};
}
export async function recordOrderConsent(c,user,order,body,rid){
  if(!body.whatsappOptIn)return null;
  const notice=await one(c,'SELECT * FROM privacy_notices WHERE version=$1',[text(body.noticeVersion,'Published privacy notice version',60)]);
  need(notice&&notice.purposes.includes('order_updates'),'Read and acknowledge a published notice for order updates');
  await c.query("INSERT INTO consent_events(order_id,purpose,action,notice_id,actor_id,channel,request_id) VALUES($1,'order_updates','granted',$2,$3,'counter',$4)",[order.id,notice.id,user.id,rid]);
  return makeWithdrawalLink(c,order.id);
}
export async function withdraw(c,token,rid){
  need(typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token),'Invalid preference link',404);
  const link=await one(c,'SELECT order_id FROM withdrawal_links WHERE token_hash=$1 AND expires_at>clock_timestamp()',[digest(token)]);
  need(link,'Preference link has expired or is invalid; contact the bakery privacy contact',404);
  const order=await one(c,'SELECT id,outlet_id FROM orders WHERE id=$1 FOR UPDATE',[link.order_id]);need(order,'Preference reference not found',404);
  if(await currentConsent(c,order.id)){
    await c.query("INSERT INTO consent_events(order_id,purpose,action,channel,request_id) VALUES($1,'order_updates','withdrawn','public_link',$2)",[order.id,rid]);
    await event(c,null,order.outlet_id,'privacy.withdrawn',order.id,{purpose:'order_updates'},rid);
  }
  await c.query('UPDATE orders SET whatsapp_opt_in=false WHERE id=$1',[order.id]);
  await c.query("UPDATE outbox SET state='suppressed',payload='{}'::jsonb,lease_token=NULL,lease_until=NULL WHERE order_id=$1 AND kind='order-form' AND state IN ('pending','leased','failed')",[order.id]);
  return {ok:true,message:'Optional WhatsApp updates for this order are stopped. The order and required financial records are retained.'};
}
export function createPrivacyService(){return {
  async publish(c,user,b,rid){
    await authorize(c,user,null,'admin');need(b.confirmReviewed===true,'An authorized owner must review the notice before publication');
    const purposes=b.purposes;need(Array.isArray(purposes)&&purposes.length>0&&purposes.every(p=>['order_updates','marketing','fulfillment','employment'].includes(p)),'Choose valid processing purposes');
    need(Array.isArray(b.categories)&&b.categories.length>0&&b.categories.length<=20,'Describe the personal-data categories');
    const categories=b.categories.map(s=>text(s,'Data category',150));
    const notice=await one(c,`INSERT INTO privacy_notices(version,language,title,body,contact,categories,purposes,approved_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,[text(b.version,'Version',60),text(b.language,'Language',20),text(b.title,'Title'),text(b.body,'Notice body',20000),text(b.contact,'Privacy contact',500),JSON.stringify(categories),JSON.stringify(purposes),user.id]);
    await event(c,user,null,'privacy.notice.published',notice.id,{version:notice.version,language:notice.language},rid);return notice;
  },
  async open(c,user,b,rid){
    let outlet=null;if(b.orderId){const o=await one(c,'SELECT outlet_id FROM orders WHERE id=$1',[identifier(b.orderId)]);need(o,'Order not found',404);outlet=o.outlet_id;}
    await privacyOfficer(c,user,outlet);
    need(['access','correction','erasure','grievance','nomination'].includes(b.kind),'Invalid request type');
    const request=await one(c,'INSERT INTO privacy_requests(order_id,kind,summary,opened_by) VALUES($1,$2,$3,$4) RETURNING *',[b.orderId||null,b.kind,text(b.summary,'Request summary',2000),user.id]);
    await event(c,user,outlet,'privacy.request.opened',request.id,{kind:b.kind},rid);return request;
  },
  async update(c,user,requestId,b,rid){
    const request=await one(c,'SELECT r.*,o.outlet_id FROM privacy_requests r LEFT JOIN orders o ON o.id=r.order_id WHERE r.id=$1 FOR UPDATE OF r',[identifier(requestId)]);need(request,'Request not found',404);
    await privacyOfficer(c,user,request.outlet_id);
    if(b.action==='verify'){
      need(request.state==='received','Only received requests can be verified',409);
      const method=text(b.verificationMethod,'Verification method',250);
      need(['existing-contact-verified','in-person-record-match','authorized-guardian-verified'].includes(method),'Choose an approved verification method; do not upload identity documents');
      const result=await one(c,"UPDATE privacy_requests SET state='verified',verified_by=$2,verification_method=$3 WHERE id=$1 RETURNING *",[request.id,user.id,method]);
      await event(c,user,request.outlet_id,'privacy.request.verified',request.id,{method},rid);return result;
    }
    need(['complete','reject','hold'].includes(b.action),'Choose verify, hold, complete or reject');
    need(!['completed','rejected'].includes(request.state),'Request already resolved',409);
    const resolution=text(b.resolution,'Resolution/reason',2000);
    if(b.action==='complete'){
      need(request.verified_by,'Verify identity before completing the request',409);
      need(request.kind!=='erasure','Erasure completion requires the retained-record erasure workflow',409);
      need(request.kind!=='correction','Use the verified correction workflow to complete this case',409);
    }
    const state=b.action==='complete'?'completed':b.action==='hold'?'on_hold':'rejected';
    const result=await one(c,'UPDATE privacy_requests SET state=$2,resolution=$3,resolved_by=$4,resolved_at=CASE WHEN $2 IN (\'completed\',\'rejected\') THEN clock_timestamp() ELSE NULL END WHERE id=$1 RETURNING *',[request.id,state,resolution,user.id]);
    await event(c,user,request.outlet_id,'privacy.request.updated',request.id,{state},rid);return result;
  },
  async access(c,user,requestId,rid){
    const request=await one(c,'SELECT r.*,o.outlet_id FROM privacy_requests r LEFT JOIN orders o ON o.id=r.order_id WHERE r.id=$1',[identifier(requestId)]);need(request,'Request not found',404);await privacyOfficer(c,user,request.outlet_id);
    need(request.kind==='access'&&request.verified_by,'Verified access request required',403);
    const order=await one(c,'SELECT id,customer_label,customer_phone,customer_mobile,details,delivery_date,estimated_cents,state FROM orders WHERE id=$1',[request.order_id]);
    const receipts=(await c.query('SELECT amount_cents,methods,created_at FROM receipts WHERE order_id=$1 ORDER BY created_at',[request.order_id])).rows;
    const consent=(await c.query('SELECT purpose,action,created_at FROM consent_events WHERE order_id=$1 ORDER BY id',[request.order_id])).rows;
    await event(c,user,request.outlet_id,'privacy.subject.accessed',request.id,{},rid);
    return {scope:'This verified order only; profile-wide search and third-party recipient redaction require separate review',order,receipts,consent};
  },
  async retention(c,user,b,rid){
    await authorize(c,user,null,'admin');need(b.confirmLegalReview===true,'Approve the retention basis before enabling policy');
    need(['order','notification','command_cache','security'].includes(b.recordClass),'Unknown record class');
    const days=whole(b.minimumDays,'Minimum retention days',{min:365,max:36500});
    const policy=await one(c,`INSERT INTO retention_policies(record_class,minimum_days,purpose,approved_by) VALUES($1,$2,$3,$4)
      ON CONFLICT(record_class) DO UPDATE SET minimum_days=EXCLUDED.minimum_days,purpose=EXCLUDED.purpose,approved_by=EXCLUDED.approved_by,approved_at=clock_timestamp() RETURNING *`,[b.recordClass,days,text(b.purpose,'Retention purpose/legal basis',2000),user.id]);
    await event(c,user,null,'privacy.retention.approved',b.recordClass,{minimumDays:days},rid);return policy;
  },
  async hold(c,user,b,rid){
    const o=await one(c,'SELECT outlet_id FROM orders WHERE id=$1',[identifier(b.orderId)]);need(o,'Order not found',404);await privacyOfficer(c,user,o.outlet_id);
    const until=new Date(b.expiresAt);need(Number.isFinite(+until)&&+until>Date.now(),'Hold expiry must be in the future');
    const hold=await one(c,'INSERT INTO privacy_holds(order_id,reason,expires_at,approved_by) VALUES($1,$2,$3,$4) RETURNING *',[b.orderId,text(b.reason,'Legal hold reason'),until,user.id]);
    await event(c,user,o.outlet_id,'privacy.hold.created',hold.id,{},rid);return hold;
  },
};}
