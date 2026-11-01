import { identifier as id, requireValue as need, text } from './security.js';
import { privacyOfficer } from './privacy.js';
import { audit } from './service.js';
const one=async(c,q,p=[])=>(await c.query(q,p)).rows[0];
export async function redactOrder(c,orderId){
  // Keep financial snapshots, quantities and consent evidence; remove optional customer content.
  await c.query("UPDATE orders SET customer_label='[erased]',customer_phone=NULL,customer_mobile=NULL,details='{}'::jsonb,whatsapp_opt_in=false WHERE id=$1",[orderId]);
  await c.query("UPDATE outbox SET payload='{}'::jsonb,state='suppressed',lease_token=NULL,lease_until=NULL,last_error=NULL WHERE order_id=$1",[orderId]);
  await c.query('DELETE FROM withdrawal_links WHERE order_id=$1',[orderId]);
  // Preserve the deduplication keys: deleting keys could repeat a financial command on retry.
  await c.query("UPDATE command_results SET result='{\"retired\":true}'::jsonb WHERE strpos(result::text,$1)>0",[orderId]);
  await c.query("UPDATE privacy_requests SET summary='[erased case content]',resolution='[erased case content]' WHERE order_id=$1 AND state IN ('completed','rejected')",[orderId]);
}
export async function replayTombstones(c,records){
  need(Array.isArray(records)&&records.length<=100000,'Invalid tombstone manifest');let applied=0;
  for(const record of records){
    id(record.order_id);id(record.request_id);need(record.scope==='optional-customer-content'&&record.financial_records_retained===true,'Unsupported tombstone scope');
    const date=new Date(record.erased_at);need(Number.isFinite(+date),'Invalid tombstone date');
    const order=await one(c,'SELECT id FROM orders WHERE id=$1 FOR UPDATE',[record.order_id]);
    await c.query('INSERT INTO privacy_tombstones(order_id,erased_at,request_id,scope,financial_records_retained) VALUES($1,$2,$3,$4,true) ON CONFLICT(order_id) DO NOTHING',[record.order_id,date,record.request_id,record.scope]);
    if(order){await redactOrder(c,record.order_id);applied++;}
  }
  return {applied,manifestEntries:records.length};
}
export async function retentionSweep(c,user,b,rid){
  await privacyOfficer(c,user,null);need(user.is_admin,'Only Admin may run the reviewed retention policies',403);
  need(['preview','execute'].includes(b.action),'Choose preview or execute');
  if(b.action==='execute')need(b.confirmReviewed===true,'Review the approved policies and legal holds before execution');
  const policies=(await c.query('SELECT * FROM retention_policies')).rows,results={};
  for(const policy of policies){
    if(policy.record_class==='notification'){
      const rows=(await c.query(`SELECT j.id FROM outbox j JOIN orders o ON o.id=j.order_id WHERE j.created_at<clock_timestamp()-make_interval(days=>$1::integer)
        AND (o.fulfilled_at IS NOT NULL OR o.state='cancelled') AND j.payload<>'{}'::jsonb AND j.state IN ('simulated','suppressed','failed','provider_accepted','delivered')
        AND NOT EXISTS(SELECT 1 FROM privacy_holds h WHERE h.order_id=o.id AND h.released_at IS NULL AND h.expires_at>clock_timestamp()) ORDER BY j.created_at,j.id LIMIT 500 FOR UPDATE OF j`,[policy.minimum_days])).rows;
      results.notification=rows.length;if(b.action==='execute')await c.query("UPDATE outbox SET payload='{}'::jsonb,last_error=NULL WHERE id=ANY($1::uuid[])",[rows.map(r=>r.id)]);
    }
    if(policy.record_class==='command_cache'){
      const rows=(await c.query(`SELECT r.actor_id,r.command_key FROM command_results r WHERE r.created_at<clock_timestamp()-make_interval(days=>$1::integer)
        AND NOT r.result @> '{"retired":true}'::jsonb
        AND NOT EXISTS(SELECT 1 FROM privacy_holds h WHERE h.released_at IS NULL AND h.expires_at>clock_timestamp() AND strpos(r.result::text,h.order_id::text)>0)
        ORDER BY r.created_at,r.command_key LIMIT 500 FOR UPDATE OF r`,[policy.minimum_days])).rows;
      results.command_cache=rows.length;if(b.action==='execute')for(const row of rows)await c.query("UPDATE command_results SET result='{\"retired\":true}'::jsonb WHERE actor_id=$1 AND command_key=$2",[row.actor_id,row.command_key]);
    }
  }
  if(b.action==='execute')await audit(c,user,null,'privacy.retention_batch_executed','policies',results,rid);
  return {action:b.action,eligibleThisBatch:results,batchLimit:500,financialRecordsDeleted:false,deduplicationKeysDeleted:false};
}
export async function erase(c,user,requestId,b,rid){
  const request=await one(c,'SELECT r.*,o.outlet_id FROM privacy_requests r JOIN orders o ON o.id=r.order_id WHERE r.id=$1 FOR UPDATE OF r',[id(requestId)]);need(request,'Order-linked erasure case not found',404);
  await privacyOfficer(c,user,request.outlet_id);
  need(request.kind==='erasure'&&request.verified_by&&!['completed','rejected'].includes(request.state),'An unresolved verified erasure case is required',409);
  need(b.confirmReviewed===true,'Review statutory retention and the customer scope before erasing optional content');
  const reason=text(b.reason,'Erasure decision reason',2000);
  const order=await one(c,'SELECT * FROM orders WHERE id=$1 FOR UPDATE',[request.order_id]);
  need(order.fulfilled_at||order.state==='cancelled','Finish or cancel the order before erasure',409);
  const hold=await one(c,'SELECT id FROM privacy_holds WHERE order_id=$1 AND released_at IS NULL AND expires_at>clock_timestamp()',[order.id]);need(!hold,'An active legal hold prevents erasure',409);
  const other=await one(c,"SELECT id FROM privacy_requests WHERE order_id=$1 AND id<>$2 AND state NOT IN ('completed','rejected') LIMIT 1",[order.id,request.id]);need(!other,'Resolve the other active privacy cases first',409);
  const policy=await one(c,"SELECT minimum_days FROM retention_policies WHERE record_class='order'");need(policy,'Approve a reviewed order-retention policy first',409);
  const eligible=await one(c,`SELECT $1::timestamptz < clock_timestamp()-make_interval(days=>$2::integer) AS ok`,[order.fulfilled_at||order.created_at,policy.minimum_days]);need(eligible.ok,'The approved retention period has not elapsed',409);
  await c.query("UPDATE privacy_requests SET state='completed',resolved_by=$2,resolved_at=clock_timestamp(),resolution=$3 WHERE id=$1",[request.id,user.id,reason]);
  await c.query("INSERT INTO privacy_tombstones(order_id,request_id,scope,financial_records_retained) VALUES($1,$2,'optional-customer-content',true) ON CONFLICT(order_id) DO NOTHING",[order.id,request.id]);
  await redactOrder(c,order.id);
  await audit(c,user,order.outlet_id,'privacy.optional_content_erased',order.id,{caseId:request.id,financialRecordsRetained:true},rid);
  return {ok:true,orderId:order.id,financialRecordsRetained:true,scope:'Optional customer content; financial records and consent evidence retained'};
}
export async function correct(c,user,requestId,b,rid){
  const request=await one(c,'SELECT r.*,o.outlet_id FROM privacy_requests r JOIN orders o ON o.id=r.order_id WHERE r.id=$1 FOR UPDATE OF r',[id(requestId)]);need(request,'Order-linked correction case not found',404);await privacyOfficer(c,user,request.outlet_id);
  need(request.kind==='correction'&&request.verified_by&&!['completed','rejected'].includes(request.state),'Unresolved verified correction case required',409);
  const order=await one(c,'SELECT id FROM orders WHERE id=$1 FOR UPDATE',[request.order_id]);
  need(!(await one(c,'SELECT order_id FROM privacy_tombstones WHERE order_id=$1',[order.id])),'Erased content cannot be recreated',409);
  need(b.customerLabel||b.customerPhone,'Provide a corrected customer reference or phone number');
  if(b.customerLabel)await c.query('UPDATE orders SET customer_label=$2 WHERE id=$1',[order.id,text(b.customerLabel,'Corrected customer label')]);
  if(b.customerPhone){need(typeof b.customerPhone==='string'&&/^\+[1-9][0-9]{7,14}$/.test(b.customerPhone),'Use the corrected phone number with country code');await c.query('UPDATE orders SET customer_phone=$2 WHERE id=$1',[order.id,b.customerPhone]);}
  // Invalidate unsent snapshots; do not send obsolete customer data.
  await c.query("UPDATE outbox SET payload='{}'::jsonb,state='suppressed',lease_token=NULL,lease_until=NULL WHERE order_id=$1 AND state IN ('pending','leased','failed')",[order.id]);
  await c.query("UPDATE privacy_requests SET state='completed',resolution=$2,resolved_by=$3,resolved_at=clock_timestamp() WHERE id=$1",[request.id,text(b.reason,'Correction evidence',2000),user.id]);
  await audit(c,user,request.outlet_id,'privacy.customer_reference_corrected',order.id,{caseId:request.id,fields:[b.customerLabel?'customer_label':null,b.customerPhone?'customer_phone':null].filter(Boolean)},rid);return {ok:true};
}
export async function incident(c,user,b,rid){
  const outlet=b.outletId?id(b.outletId):null;await privacyOfficer(c,user,outlet);
  const detected=new Date(b.detectedAt);need(Number.isFinite(+detected)&&+detected<=Date.now(),'Detection time must be valid and not in the future');
  const row=await one(c,'INSERT INTO privacy_incidents(outlet_id,summary,detected_at,opened_by) VALUES($1,$2,$3,$4) RETURNING *',[outlet,text(b.summary,'Incident summary',2000),detected,user.id]);
  await audit(c,user,outlet,'privacy.incident.opened',row.id,{},rid);return row;
}
export async function incidentEvent(c,user,incidentId,b,rid){
  const row=await one(c,'SELECT * FROM privacy_incidents WHERE id=$1 FOR UPDATE',[id(incidentId)]);need(row,'Incident not found',404);await privacyOfficer(c,user,row.outlet_id);need(row.state!=='resolved','Incident already resolved',409);
  need(['assessment','containment','board_notification','customer_notification','resolution'].includes(b.action),'Unknown incident action');
  await c.query('INSERT INTO privacy_incident_events(incident_id,action,evidence,actor_id) VALUES($1,$2,$3,$4)',[row.id,b.action,text(b.evidence,'Assessment or external notification evidence/reference',4000),user.id]);
  if(b.action==='containment'||b.action==='resolution')await c.query('UPDATE privacy_incidents SET state=$2 WHERE id=$1',[row.id,b.action==='resolution'?'resolved':'contained']);
  await audit(c,user,row.outlet_id,`privacy.incident.${b.action}`,row.id,{},rid);return {ok:true,delivery:'Evidence recorded only; this application does not send regulatory or customer notices'};
}
