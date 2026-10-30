import { randomUUID } from 'node:crypto';
import { authorize,identifier as id,requireValue as need,whole,text } from './security.js';
import { audit } from './service.js';
const one=async(c,q,p=[])=>(await c.query(q,p)).rows[0];
export async function dispatchMany(c,u,b,rid,service){
  need(Array.isArray(b.items)&&b.items.length>0&&b.items.length<=50,'Dispatch requires 1–50 product rows');
  const group=randomUUID(),transfers=[];
  for(const item of [...b.items].sort((a,b)=>String(a.productId).localeCompare(String(b.productId)))){
    const t=await service.dispatch(c,u,{...item,outletId:b.outletId,toOutlet:b.toOutlet},rid);
    await c.query('UPDATE transfers SET group_id=$2 WHERE id=$1',[t.id,group]);transfers.push({...t,group_id:group});
  }
  return {groupId:group,transfers};
}
export async function reportDiscrepancy(c,u,transferId,b,rid){
  const t=await one(c,'SELECT * FROM transfers WHERE id=$1 FOR UPDATE',[id(transferId)]);need(t,'Transfer not found',404);await authorize(c,u,t.to_outlet,'supervisor');
  const qty=whole(b.qtyMilli,'Missing/damaged quantity',{min:1});need(qty<=Number(t.sent_milli)-Number(t.received_milli)-Number(t.lost_milli),'Discrepancy exceeds unresolved quantity',409);
  const previous=await one(c,'SELECT * FROM transfer_discrepancies WHERE transfer_id=$1',[t.id]);need(!previous?.approved_at,'Discrepancy already approved',409);
  const result=await one(c,`INSERT INTO transfer_discrepancies(transfer_id,qty_milli,reason,reported_by) VALUES($1,$2,$3,$4)
    ON CONFLICT(transfer_id) DO UPDATE SET qty_milli=EXCLUDED.qty_milli,reason=EXCLUDED.reason,reported_by=EXCLUDED.reported_by RETURNING *`,[t.id,qty,text(b.reason,'Physical discrepancy reason'),u.id]);
  await audit(c,u,t.to_outlet,'transfer.discrepancy_reported',t.id,{qtyMilli:qty},rid);return result;
}
export async function approveDiscrepancy(c,u,transferId,b,rid){
  const t=await one(c,'SELECT * FROM transfers WHERE id=$1 FOR UPDATE',[id(transferId)]);need(t,'Transfer not found',404);await authorize(c,u,t.to_outlet,'finance');
  const d=await one(c,'SELECT * FROM transfer_discrepancies WHERE transfer_id=$1 FOR UPDATE',[t.id]);need(d&&!d.approved_at,'Unapproved discrepancy not found',409);need(d.reported_by!==u.id,'A different Finance staff member must approve the loss',403);
  need(Number(d.qty_milli)<=Number(t.sent_milli)-Number(t.received_milli)-Number(t.lost_milli),'Transfer changed; supervisor must revise the discrepancy',409);
  await c.query("UPDATE transfers SET lost_milli=lost_milli+$2,state=CASE WHEN received_milli+lost_milli+$2=sent_milli THEN 'received' ELSE 'partial' END WHERE id=$1",[t.id,d.qty_milli]);
  await c.query('UPDATE transfer_discrepancies SET approved_by=$2,approved_at=clock_timestamp() WHERE id=$1',[d.id,u.id]);
  await audit(c,u,t.to_outlet,'transfer.loss_approved',t.id,{qtyMilli:Number(d.qty_milli),reason:text(b.reason,'Approval evidence')},rid);return {ok:true,stockEffect:'No additional shop stock deduction; missing transit quantity was never accepted'};
}
