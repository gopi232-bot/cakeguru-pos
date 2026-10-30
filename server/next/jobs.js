import { randomUUID } from 'node:crypto';
import { currentConsent } from './privacy.js';
export async function simulateOne(database) {
  const token=randomUUID();
  const job=await database.transaction(async c=>{
    const candidates=(await c.query(`SELECT id,order_id FROM outbox WHERE (state='pending' OR (state='leased' AND lease_until<clock_timestamp())) AND next_attempt<=clock_timestamp() ORDER BY created_at,id LIMIT 25`)).rows;
    for(const candidate of candidates){
    // Match withdrawal's lock order: order first, then outbox. This avoids deadlocks.
    if(candidate.order_id)await c.query('SELECT id FROM orders WHERE id=$1 FOR SHARE',[candidate.order_id]);
    const result=(await c.query(`SELECT * FROM outbox WHERE id=$1 AND (state='pending' OR (state='leased' AND lease_until<clock_timestamp())) FOR UPDATE SKIP LOCKED`,[candidate.id])).rows[0];
    if(!result)continue;
    await c.query("UPDATE outbox SET state='leased',lease_token=$2,lease_until=clock_timestamp()+interval '30 seconds',attempts=attempts+1 WHERE id=$1",[result.id,token]);return result;
    }
    return null;
  });
  if(!job)return false;
  // No provider request is made. Simulated is deliberately distinct from delivered.
  await database.transaction(async c=>{
    if(job.order_id)await c.query('SELECT id FROM orders WHERE id=$1 FOR SHARE',[job.order_id]);
    const eligible=job.kind!=='order-form'||(job.order_id&&await currentConsent(c,job.order_id));
    await c.query(`UPDATE outbox SET state=$3,lease_until=NULL,payload=CASE WHEN $3='suppressed' THEN '{}'::jsonb ELSE payload END WHERE id=$1 AND lease_token=$2 AND state='leased'`,[job.id,token,eligible?'simulated':'suppressed']);
  });
  return true;
}
