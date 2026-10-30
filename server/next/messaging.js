import { createHmac,randomUUID,timingSafeEqual } from 'node:crypto';
import { currentConsent } from './privacy.js';
import { orderDocument,renderOrderPdf } from './order-document.js';
import { authorize,identifier as id,requireValue as need,text } from './security.js';
import { audit } from './service.js';
const one=async(c,q,p=[])=>(await c.query(q,p)).rows[0];
export function messageConfig(){return {enabled:process.env.PROVIDER_WHATSAPP_ENABLED==='true',version:process.env.META_GRAPH_VERSION,phoneId:process.env.WHATSAPP_PHONE_ID,token:process.env.WHATSAPP_TOKEN,template:process.env.WHATSAPP_ORDER_TEMPLATE,language:process.env.WHATSAPP_TEMPLATE_LANGUAGE,appSecret:process.env.META_APP_SECRET,verifyToken:process.env.META_VERIFY_TOKEN,fontPath:process.env.ORDER_DOCUMENT_FONT};}
export async function dispatchOneMessage(db,config=messageConfig(),fetcher=fetch){
  if(!config.enabled)return false;
  need(/^v[0-9]{1,3}\.0$/.test(config.version)&&/^[0-9]{1,100}$/.test(config.phoneId)&&config.token&&/^[a-z0-9_]{1,100}$/.test(config.template)&&/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(config.language),'Configure the reviewed WhatsApp template, language, explicit Graph version and sender credentials',503);
  const lease=randomUUID();let job,pdf,detail;
  job=await db.transaction(async c=>{
    const candidates=(await c.query("SELECT id,order_id FROM outbox WHERE kind='order-form' AND (state='pending' OR(state='leased' AND lease_until<clock_timestamp())) ORDER BY created_at,id LIMIT 25")).rows;
    for(const candidate of candidates){
      await c.query('SELECT id FROM orders WHERE id=$1 FOR SHARE',[candidate.order_id]);
      const row=await one(c,"SELECT * FROM outbox WHERE id=$1 AND (state='pending' OR(state='leased' AND lease_until<clock_timestamp())) FOR UPDATE SKIP LOCKED",[candidate.id]);if(!row)continue;
      if(!await currentConsent(c,row.order_id)){await c.query("UPDATE outbox SET state='suppressed',payload='{}'::jsonb WHERE id=$1",[row.id]);return {suppressed:true};}
      await c.query("UPDATE outbox SET state='leased',lease_token=$2,lease_until=clock_timestamp()+interval '30 seconds',attempts=attempts+1 WHERE id=$1",[row.id,lease]);return row;
    }
    return null;
  });if(!job)return false;if(job.suppressed)return true;
  try{
    await db.transaction(async c=>{
      await c.query('SELECT id FROM orders WHERE id=$1 FOR SHARE',[job.order_id]);
      detail=await orderDocument(c,job.order_id);need(detail.order.customer_phone&&/^\+[1-9][0-9]{7,14}$/.test(detail.order.customer_phone),'Order has no verified-format opted-in recipient',409);
      pdf=await renderOrderPdf(detail,{fontPath:config.fontPath});
    });
  }catch{await db.pool.query("UPDATE outbox SET state='failed',last_error='Document or recipient preparation failed; review before retry',lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2 AND state='leased'",[job.id,lease]);return true;}
  const marked=await db.pool.query("UPDATE outbox SET state='dispatching' WHERE id=$1 AND lease_token=$2 AND state='leased' RETURNING id",[job.id,lease]);if(!marked.rowCount)return true;
  let rejected=false;
  try{
    await db.transaction(async c=>{
      // Withdrawal commits either before this check or after this send attempt: it cannot be overtaken by a later send.
      await c.query('SELECT id FROM orders WHERE id=$1 FOR SHARE',[job.order_id]);
      const locked=await one(c,"SELECT id FROM outbox WHERE id=$1 AND lease_token=$2 AND state='dispatching' FOR UPDATE",[job.id,lease]);if(!locked)return;
      if(!await currentConsent(c,job.order_id)){await c.query("UPDATE outbox SET state='suppressed',payload='{}'::jsonb,lease_token=NULL,lease_until=NULL WHERE id=$1",[job.id]);return;}
      const current=await one(c,'SELECT customer_phone,whatsapp_opt_in,state FROM orders WHERE id=$1',[job.order_id]);need(current.state!=='cancelled'&&current.whatsapp_opt_in&&current.customer_phone===detail.order.customer_phone,'Order recipient, status or preference changed; review before sending',409);
      const base=`https://graph.facebook.com/${config.version}/${config.phoneId}`,headers={authorization:`Bearer ${config.token}`},form=new FormData();form.append('messaging_product','whatsapp');form.append('type','application/pdf');form.append('file',new Blob([pdf],{type:'application/pdf'}),'order-form.pdf');
      const media=await fetcher(`${base}/media`,{method:'POST',headers,body:form,signal:AbortSignal.timeout(7000)});if(!media.ok){rejected=true;throw Error('Media rejected');}const uploaded=await media.json();need(/^[0-9]{1,100}$/.test(uploaded.id),'Invalid media response',502);
      const number=detail.invoice?.number||detail.advance?.number||detail.order.id;
      const response=await fetcher(`${base}/messages`,{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to:current.customer_phone.slice(1),type:'template',template:{name:config.template,language:{code:config.language},components:[{type:'header',parameters:[{type:'document',document:{id:uploaded.id,filename:`order-${detail.order.id}.pdf`}}]},{type:'body',parameters:[{type:'text',text:number},{type:'text',text:`INR ${(detail.paidCents/100).toFixed(2)}`}]}]}}),signal:AbortSignal.timeout(7000)});if(!response.ok){rejected=true;throw Error('Message rejected');}const sent=await response.json();need(typeof sent.messages?.[0]?.id==='string'&&sent.messages[0].id.length<=200,'Invalid message response',502);
      await c.query("UPDATE outbox SET state='provider_accepted',provider_message_id=$2,lease_token=NULL,lease_until=NULL,last_error=NULL WHERE id=$1",[job.id,sent.messages[0].id]);
    });
  }catch{
    await db.pool.query("UPDATE outbox SET state=$3,last_error=$4,lease_until=NULL WHERE id=$1 AND lease_token=$2 AND state='dispatching'",[job.id,lease,rejected?'failed':'unknown',rejected?'Provider rejected this request; review configuration before retry':'Send outcome uncertain. Do not resend until external delivery is reconciled.']);
  }
  // 'dispatching' left by a crash is also never reclaimed blindly.
  return true;
}
export async function messageStatuses(db,raw,signature,config=messageConfig()){
  need(config.appSecret,'Messaging webhook verification is not configured',503);need(Buffer.isBuffer(raw)&&typeof signature==='string'&&/^sha256=[a-f0-9]{64}$/i.test(signature),'Invalid messaging webhook signature',401);
  const expected=createHmac('sha256',config.appSecret).update(raw).digest();need(timingSafeEqual(expected,Buffer.from(signature.slice(7),'hex')),'Invalid messaging webhook signature',401);
  let body;try{body=JSON.parse(raw.toString('utf8'));}catch{need(false,'Malformed messaging callback');}
  const statuses=(body.entry||[]).flatMap(e=>(e.changes||[]).flatMap(change=>change.value?.statuses||[]));need(statuses.length<=200,'Too many message status events');
  return db.transaction(async c=>{for(const status of statuses){
    if(!['sent','delivered','read','failed'].includes(status.status))continue;
    const messageId=text(status.id,'Message reference',200),timestamp=Number(status.timestamp);need(Number.isSafeInteger(timestamp)&&timestamp>=0,'Invalid status timestamp');
    const job=await one(c,'SELECT id,state FROM outbox WHERE provider_message_id=$1 FOR UPDATE',[messageId]);if(!job)continue;
    await c.query('INSERT INTO message_status_events(message_id,status,event_timestamp) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[messageId,status.status,timestamp]);
    if(job.state==='suppressed')continue;
    if(['delivered','read'].includes(status.status))await c.query("UPDATE outbox SET state='delivered' WHERE id=$1",[job.id]);
    else if(status.status==='failed'&&job.state!=='delivered')await c.query("UPDATE outbox SET state='failed',last_error='Provider delivery failed; reviewed retry required' WHERE id=$1",[job.id]);
  }return {ok:true};});
}
export async function retryMessage(c,user,jobId,b,rid){
  await authorize(c,user,null,'admin');const reference=await one(c,'SELECT order_id FROM outbox WHERE id=$1',[id(jobId)]);need(reference?.order_id,'Notification not found',404);
  const order=await one(c,'SELECT id,whatsapp_opt_in,customer_phone,state FROM orders WHERE id=$1 FOR SHARE',[reference.order_id]);const job=await one(c,'SELECT * FROM outbox WHERE id=$1 FOR UPDATE',[jobId]);need(job.state==='failed','Only an explicitly failed delivery can be retried; uncertain sends require external reconciliation',409);need(order.state!=='cancelled'&&order.whatsapp_opt_in&&order.customer_phone&&await currentConsent(c,job.order_id),'Active order, current optional-message consent and recipient are required',409);
  const reason=text(b.reason,'Reviewed retry reason');const next=await one(c,"INSERT INTO outbox(order_id,kind,payload) VALUES($1,'order-form',$2) RETURNING id",[job.order_id,JSON.stringify({retryOf:job.id})]);
  await c.query("UPDATE outbox SET state='suppressed',payload='{}'::jsonb WHERE id=$1",[job.id]);await audit(c,user,null,'notification.retry_requested',job.id,{newJobId:next.id,reason},rid);return next;
}
