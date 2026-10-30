import { createHmac,timingSafeEqual } from 'node:crypto';
import { authorize,digest,identifier as id,whole,text,requireValue as need } from './security.js';
import { audit } from './service.js';
import { moneyDay } from './operations.js';
const one=async(c,q,p=[])=>(await c.query(q,p)).rows[0];
export function paymentConfig(){return {enabled:process.env.PROVIDER_PAYMENTS_ENABLED==='true',keyId:process.env.RAZORPAY_KEY_ID,keySecret:process.env.RAZORPAY_KEY_SECRET,webhookSecrets:[process.env.RAZORPAY_WEBHOOK_SECRET,process.env.RAZORPAY_PREVIOUS_WEBHOOK_SECRET].filter(Boolean)};}
export async function startIntent(c,u,orderId,b,rid,config){
  need(config.enabled&&config.keyId&&config.keySecret,'Payment provider is disabled; use the local cashier workflow',503);
  const o=await one(c,'SELECT * FROM orders WHERE id=$1 FOR UPDATE',[id(orderId)]);need(o,'Order not found',404);await authorize(c,u,o.outlet_id,'cashier');await moneyDay(c,o.outlet_id);need(o.state!=='cancelled','Order cancelled',409);
  const invoice=await one(c,'SELECT * FROM invoices WHERE order_id=$1',[o.id]);need(invoice||o.kind==='cake','Issue the sale invoice first',409);need(!invoice?.cancelled_at,'Invoice cancelled',409);
  const paid=await one(c,'SELECT COALESCE((SELECT sum(amount_cents) FROM receipts WHERE order_id=$1),0)-COALESCE((SELECT sum(amount_cents) FROM refunds WHERE order_id=$1),0) AS amount',[o.id]);
  const due=(invoice?Number(invoice.total_cents)-Number(invoice.credit_cents):Number(o.agreed_advance_cents))-Number(paid.amount),amount=whole(b.amountCents,'Provider collection amount',{min:100});need(amount<=due,'Provider amount exceeds outstanding balance',409);
  const prior=await one(c,"SELECT id FROM payment_intents WHERE order_id=$1 AND state<>'collected'",[o.id]);need(!prior,'An existing provider attempt must be reconciled first',409);
  const row=await one(c,'INSERT INTO payment_intents(order_id,requested_by,amount_cents) VALUES($1,$2,$3) RETURNING *',[o.id,u.id,amount]);await audit(c,u,o.outlet_id,'payment.intent_requested',row.id,{amountCents:amount},rid);return row;
}
export async function acceptWebhook(db,raw,eventId,signature,config){
  need(config.webhookSecrets?.length,'Webhook verification is not configured',503);
  need(Buffer.isBuffer(raw)&&typeof signature==='string'&&/^[a-f0-9]{64}$/i.test(signature),'Invalid webhook signature',401);
  const supplied=Buffer.from(signature,'hex');need(config.webhookSecrets.some(secret=>timingSafeEqual(createHmac('sha256',secret).update(raw).digest(),supplied)),'Invalid webhook signature',401);
  text(eventId,'Provider event ID',200);let payload;try{payload=JSON.parse(raw.toString('utf8'));}catch{need(false,'Malformed webhook JSON');}
  const kind=text(payload.event,'Provider event type',100),p=payload.payload?.payment?.entity;
  const supported=['payment.captured','payment.authorized','payment.failed'].includes(kind);
  if(supported){need(p&&typeof p==='object','Missing payment entity');need(/^pay_[A-Za-z0-9]+$/.test(p.id)&&/^order_[A-Za-z0-9]+$/.test(p.order_id),'Invalid provider references');whole(p.amount,'Provider payment amount',{min:1});whole(p.amount_refunded??0,'Provider refunded amount');text(p.currency,'Currency',10);text(p.status,'Payment status',30);text(p.method,'Payment method',30);}
  return db.transaction(async c=>{
    const hash=digest(raw),prior=await one(c,'SELECT body_hash FROM provider_inbox WHERE event_id=$1',[eventId]);if(prior){need(prior.body_hash===hash,'Event identifier reused with different content',409);return {ok:true,duplicate:true};}
    // Store reconciliation fields only. Raw payload may include contact, VPA and card metadata.
    await c.query(`INSERT INTO provider_inbox(event_id,body_hash,event_type,payment_id,provider_order_id,amount_cents,currency,status,method,refunded_cents,state)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(event_id) DO NOTHING`,[eventId,hash,kind,supported?p.id:null,supported?p.order_id:null,supported?p.amount:null,supported?p.currency:null,supported?p.status:null,supported?p.method:null,supported?p.amount_refunded||0:null,supported?'unmatched':'ignored']);
    need((await one(c,'SELECT body_hash FROM provider_inbox WHERE event_id=$1',[eventId])).body_hash===hash,'Event identifier reused with different content',409);
    return {ok:true,queued:true};
  });
}
export async function reconcileOne(db){return db.transaction(async c=>{
  const events=(await c.query("SELECT * FROM provider_inbox WHERE state='unmatched' ORDER BY created_at,event_id LIMIT 50")).rows;
  for(const event of events){
    const intent=await one(c,'SELECT * FROM payment_intents WHERE provider_order_id=$1 FOR UPDATE SKIP LOCKED',[event.provider_order_id]);if(!intent)continue;
    const locked=await one(c,"SELECT * FROM provider_inbox WHERE event_id=$1 AND state='unmatched' FOR UPDATE SKIP LOCKED",[event.event_id]);if(!locked)continue;
    if(event.event_type!=='payment.captured'){await c.query("UPDATE provider_inbox SET state='ignored' WHERE event_id=$1",[event.event_id]);return true;}
    const method=({upi:'upi',card:'card',netbanking:'bank',bank_transfer:'bank'})[event.method];
    const valid=event.currency==='INR'&&event.status==='captured'&&Number(event.refunded_cents)===0&&Number(event.amount_cents)===Number(intent.amount_cents)&&method;
    if(!valid||intent.provider_payment_id&&intent.provider_payment_id!==event.payment_id){
      await c.query("UPDATE provider_inbox SET state='review' WHERE event_id=$1",[event.event_id]);if(intent.state!=='collected')await c.query("UPDATE payment_intents SET state='review',last_error='Provider payment mismatch; Finance review required' WHERE id=$1",[intent.id]);return true;
    }
    if(intent.state!=='collected')await c.query("UPDATE payment_intents SET state='captured',provider_payment_id=$2,method=$3,updated_at=clock_timestamp() WHERE id=$1",[intent.id,event.payment_id,method]);
    await c.query("UPDATE provider_inbox SET state='applied' WHERE event_id=$1",[event.event_id]);return true;
  }
  return false;
});}
export async function collectIntent(c,u,intentId,b,rid,service){
  // Match ordinary collection's order-first lock sequence to avoid deadlocks.
  const reference=await one(c,'SELECT order_id FROM payment_intents WHERE id=$1',[id(intentId)]);need(reference,'Provider attempt not found',404);
  const o=await one(c,'SELECT * FROM orders WHERE id=$1 FOR UPDATE',[reference.order_id]);await authorize(c,u,o.outlet_id,'cashier');
  const intent=await one(c,'SELECT * FROM payment_intents WHERE id=$1 FOR UPDATE',[intentId]);need(intent.state==='captured'&&intent.provider_payment_id,'Await a verified captured payment',409);
  const result=await service.collect(c,u,o.id,{methods:[{method:intent.method,amountCents:Number(intent.amount_cents)}]},rid,intent);
  await c.query("UPDATE payment_intents SET state='collected',receipt_id=$2,updated_at=clock_timestamp() WHERE id=$1",[intent.id,result.receipt.id]);
  await audit(c,u,o.outlet_id,'payment.provider_reconciled',intent.id,{receiptId:result.receipt.id,providerPaymentId:intent.provider_payment_id},rid);return result;
}
export async function createOneProviderOrder(db,config=paymentConfig(),fetcher=fetch){
  if(!config.enabled)return false;need(config.keyId&&config.keySecret,'Configure provider keys before enabling payments',503);
  need(process.env.NODE_ENV==='production'||config.keyId.startsWith('rzp_test_'),'Local development permits test provider keys only');
  const job=await db.transaction(async c=>{const job=await one(c,"SELECT * FROM payment_intents WHERE state='pending' ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED");if(!job)return null;await c.query("UPDATE payment_intents SET state='creating',updated_at=clock_timestamp() WHERE id=$1",[job.id]);return job;});if(!job)return false;
  try{
    const response=await fetcher('https://api.razorpay.com/v1/orders',{method:'POST',headers:{authorization:'Basic '+Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64'),'content-type':'application/json'},body:JSON.stringify({amount:Number(job.amount_cents),currency:'INR',receipt:job.id,partial_payment:false}),signal:AbortSignal.timeout(10000)});
    need(response.ok,'Provider order creation failed; reconciliation is required',502);const data=await response.json();need(/^order_[A-Za-z0-9]+$/.test(data.id)&&data.receipt===job.id&&Number(data.amount)===Number(job.amount_cents)&&data.currency==='INR','Provider order response mismatch',502);
    await db.pool.query("UPDATE payment_intents SET state='ready',provider_order_id=$2,updated_at=clock_timestamp() WHERE id=$1 AND state='creating'",[job.id,data.id]);
  }catch{await db.pool.query("UPDATE payment_intents SET state='unknown',last_error='Provider outcome uncertain; do not create or charge another attempt. Finance must reconcile it.',updated_at=clock_timestamp() WHERE id=$1 AND state='creating'",[job.id]);}
  // A crash after the remote request leaves 'creating': deliberately never blindly re-create it.
  return true;
}
export async function recoverIntent(c,u,intentId,b,rid,config,fetcher=fetch){
  const intent=await one(c,'SELECT p.*,o.outlet_id FROM payment_intents p JOIN orders o ON o.id=p.order_id WHERE p.id=$1 FOR UPDATE OF p',[id(intentId)]);need(intent,'Provider attempt not found',404);await authorize(c,u,intent.outlet_id,'finance');
  need(['unknown','creating'].includes(intent.state),'Only uncertain attempts require recovery',409);need(config.enabled&&config.keyId&&config.keySecret,'Provider is disabled',503);
  need(typeof b.providerOrderId==='string'&&/^order_[A-Za-z0-9]{1,80}$/.test(b.providerOrderId),'Invalid provider order reference');
  const response=await fetcher(`https://api.razorpay.com/v1/orders/${b.providerOrderId}`,{headers:{authorization:'Basic '+Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64')},signal:AbortSignal.timeout(10000)});need(response.ok,'Could not verify provider order',502);const data=await response.json();
  need(data.id===b.providerOrderId&&data.receipt===intent.id&&data.currency==='INR'&&Number(data.amount)===Number(intent.amount_cents),'Provider order does not match this attempt',409);
  await c.query("UPDATE payment_intents SET state='ready',provider_order_id=$2,last_error=NULL,updated_at=clock_timestamp() WHERE id=$1",[intent.id,data.id]);
  await audit(c,u,intent.outlet_id,'payment.intent_recovered',intent.id,{providerOrderId:data.id,reason:text(b.reason,'Recovery evidence')},rid);return {ok:true};
}
export async function verifyCheckout(c,u,intentId,b,rid,config,fetcher=fetch){
  need(config.enabled&&config.keyId&&config.keySecret,'Provider is disabled',503);
  const intent=await one(c,'SELECT p.*,o.outlet_id FROM payment_intents p JOIN orders o ON o.id=p.order_id WHERE p.id=$1 FOR UPDATE OF p',[id(intentId)]);need(intent,'Provider attempt not found',404);await authorize(c,u,intent.outlet_id,'cashier');
  need(intent.provider_order_id,'Await provider order creation',409);need(/^pay_[A-Za-z0-9]{1,80}$/.test(b.paymentId),'Invalid payment reference');need(typeof b.signature==='string'&&/^[a-f0-9]{64}$/i.test(b.signature),'Invalid checkout signature',401);
  const expected=createHmac('sha256',config.keySecret).update(`${intent.provider_order_id}|${b.paymentId}`).digest();need(timingSafeEqual(expected,Buffer.from(b.signature,'hex')),'Invalid checkout signature',401);
  const response=await fetcher(`https://api.razorpay.com/v1/payments/${b.paymentId}`,{headers:{authorization:'Basic '+Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64')},signal:AbortSignal.timeout(10000)});need(response.ok,'Could not verify payment with provider',502);const p=await response.json();
  need(p.id===b.paymentId&&p.order_id===intent.provider_order_id&&p.currency==='INR'&&Number(p.amount)===Number(intent.amount_cents)&&p.status==='captured'&&Number(p.amount_refunded||0)===0,'Provider has not confirmed an unrefunded captured payment matching this attempt',409);
  const fields={id:p.id,order:p.order_id,amount:p.amount,currency:p.currency,status:p.status,method:p.method};
  await c.query(`INSERT INTO provider_inbox(event_id,body_hash,event_type,payment_id,provider_order_id,amount_cents,currency,status,method,refunded_cents)
    VALUES($1,$2,'payment.captured',$3,$4,$5,$6,$7,$8,0) ON CONFLICT(event_id) DO NOTHING`,[`checkout:${p.id}`,digest(JSON.stringify(fields)),p.id,p.order_id,p.amount,p.currency,p.status,p.method]);
  await audit(c,u,intent.outlet_id,'payment.checkout_verified',intent.id,{providerPaymentId:p.id},rid);return {ok:true,collectionPending:true};
}
