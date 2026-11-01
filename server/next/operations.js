import { authorize, identifier as id, requireValue as need, whole, text, passwordHash, passwordMatches } from './security.js';
import { audit, effectiveAccess } from './service.js';
import { dayBlockers } from './counter.js';
const one=async(c,q,p=[])=>(await c.query(q,p)).rows[0];
export async function moneyDay(c,outlet){
  const day=(await one(c,"SELECT to_char(transaction_timestamp() AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AS day")).day;
  await c.query('SELECT pg_advisory_xact_lock_shared(hashtext($1))',[`day:${outlet}:${day}`]);
  const record=await one(c,'SELECT state FROM business_days WHERE outlet_id=$1 AND day=$2',[outlet,day]);
  need(!record||record.state==='open','Business day is submitted or closed; Finance must reopen it before new financial entries',409);
  return day;
}
export function businessDate(value){
  const date=new Date(value);need(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(+date)&&date.toISOString().slice(0,10)===value,'Use a valid YYYY-MM-DD date');return value;
}
export async function report(c,user,outlet,from,to){
  id(outlet); businessDate(from);businessDate(to);need(from<=to,'Start date must precede end date');
  need((new Date(to)-new Date(from))/86400000<=366,'Reports support at most 367 calendar days');
  if(user.is_admin)await authorize(c,user,null,'admin');
  else {const access=await effectiveAccess(c,user);need(access.some(g=>g.outlet_id===outlet&&['finance','cashier','supervisor'].includes(g.role)),'Reporting access denied',403);}
  const bounds=[outlet,from,to];
  const range=col=>`${col}>=($2::date::timestamp AT TIME ZONE 'Asia/Kolkata') AND ${col}<(($3::date+1)::timestamp AT TIME ZONE 'Asia/Kolkata')`;
  const invoices=await one(c,`SELECT count(*) AS count,COALESCE(sum(i.net_cents),0) AS net_cents,COALESCE(sum(i.tax_cents),0) AS tax_cents,COALESCE(sum(i.total_cents),0) AS total_cents
    FROM invoices i JOIN orders o ON o.id=i.order_id WHERE o.outlet_id=$1 AND ${range('i.issued_at')}`,bounds);
  const cancellations=await one(c,`SELECT count(*) AS count,COALESCE(sum(i.total_cents-i.credit_cents),0) AS amount_cents FROM invoices i JOIN orders o ON o.id=i.order_id WHERE o.outlet_id=$1 AND ${range('i.cancelled_at')}`,bounds);
  const receipts=(await c.query(`SELECT m->>'method' AS method,sum((m->>'amountCents')::bigint) AS amount_cents FROM receipts r JOIN orders o ON o.id=r.order_id CROSS JOIN LATERAL jsonb_array_elements(r.methods) m WHERE o.outlet_id=$1 AND ${range('r.created_at')} GROUP BY m->>'method' ORDER BY method`,bounds)).rows;
  const refunds=(await c.query(`SELECT r.method,sum(r.amount_cents) AS amount_cents FROM refunds r JOIN orders o ON o.id=r.order_id WHERE o.outlet_id=$1 AND ${range('r.created_at')} GROUP BY r.method ORDER BY method`,bounds)).rows;
  const unpaid=await one(c,`SELECT count(*) AS count,COALESCE(sum(balance),0) AS amount_cents FROM (SELECT i.total_cents-i.credit_cents
    -COALESCE((SELECT sum(amount_cents) FROM receipts WHERE order_id=o.id),0)+COALESCE((SELECT sum(amount_cents) FROM refunds WHERE order_id=o.id),0) AS balance
    FROM invoices i JOIN orders o ON o.id=i.order_id WHERE o.outlet_id=$1 AND i.cancelled_at IS NULL) x WHERE balance>0`,[outlet]);
  // Advances are money for cakes not yet billed: kept out of sales, which count only on the invoice day.
  const beforeInvoice=(alias,col)=>`NOT EXISTS (SELECT 1 FROM invoices x WHERE x.order_id=${alias}.order_id AND x.issued_at<=${col} AND x.cancelled_at IS NULL)`;
  const advances=(await c.query(`SELECT m->>'method' AS method,sum((m->>'amountCents')::bigint) AS amount_cents FROM receipts r JOIN orders o ON o.id=r.order_id CROSS JOIN LATERAL jsonb_array_elements(r.methods) m
    WHERE o.outlet_id=$1 AND o.kind='cake' AND ${range('r.created_at')} AND ${beforeInvoice('r','r.created_at')} GROUP BY m->>'method' ORDER BY method`,bounds)).rows;
  const advanceRefunds=await one(c,`SELECT count(*) AS count,COALESCE(sum(r.amount_cents),0) AS amount_cents FROM refunds r JOIN orders o ON o.id=r.order_id
    WHERE o.outlet_id=$1 AND o.kind='cake' AND ${range('r.created_at')} AND ${beforeInvoice('r','r.created_at')}`,bounds);
  const advancesAdjusted=await one(c,`SELECT count(*) AS count,COALESCE(sum(LEAST(i.total_cents,
      COALESCE((SELECT sum(amount_cents) FROM receipts WHERE order_id=o.id AND created_at<i.issued_at),0)-COALESCE((SELECT sum(amount_cents) FROM refunds WHERE order_id=o.id AND created_at<i.issued_at),0))),0) AS amount_cents
    FROM invoices i JOIN orders o ON o.id=i.order_id WHERE o.outlet_id=$1 AND o.kind='cake' AND ${range('i.issued_at')}`,bounds);
  const sum=rows=>rows.reduce((n,r)=>n+Number(r.amount_cents),0);
  const advanceTotal=sum(advances);
  const held=await one(c,'SELECT count(*) AS count FROM held_bills WHERE outlet_id=$1 AND closed_at IS NULL',[outlet]);
  const stockDifferences=(await c.query(`SELECT k.day,p.name,p.unit,k.system_milli,k.counted_milli,k.counted_milli-k.system_milli AS difference_milli FROM stock_counts k JOIN products p ON p.id=k.product_id
    WHERE k.outlet_id=$1 AND k.day BETWEEN $2::date AND $3::date AND k.counted_milli<>k.system_milli ORDER BY k.day,p.name LIMIT 500`,bounds)).rows;
  return {outletId:outlet,from,to,invoices,cancellations,receipts,refunds,unpaid,unpaidScope:'Current outstanding across all dates; never automatically cancelled',timezone:'Asia/Kolkata',
    sales:{count:Number(invoices.count)-Number(cancellations.count),amount_cents:Number(invoices.total_cents)-Number(cancellations.amount_cents)},
    advances,advanceTotalCents:advanceTotal,advanceRefunds,advancesAdjusted,
    collectionsOnBillsCents:sum(receipts)-advanceTotal,heldBills:Number(held.count),stockDifferences};
}
export function createOperations(){return {
  async arrival(c,u,orderId,b,rid){
    const o=await one(c,'SELECT * FROM orders WHERE id=$1 FOR UPDATE',[id(orderId)]);need(o,'Order not found',404);await authorize(c,u,o.outlet_id,'supervisor');
    need(o.kind==='cake'&&o.preparation_state==='prepared'&&o.state!=='cancelled','Only prepared active cakes can be physically accepted',409);
    need(b.physicallyVerified===true,'Confirm physical verification');
    await c.query('UPDATE orders SET arrived_at=COALESCE(arrived_at,clock_timestamp()),arrived_by=COALESCE(arrived_by,$2) WHERE id=$1',[o.id,u.id]);
    await audit(c,u,o.outlet_id,'cake.physically_received',o.id,{},rid);return {ok:true};
  },
  async password(c,u,b,rid){
    const member=await one(c,'SELECT * FROM staff WHERE id=$1 FOR UPDATE',[u.id]);
    need(await passwordMatches(b.currentPassword,member.password_hash),'Current password is incorrect',403);
    need(b.newPassword!==b.currentPassword,'Choose a different password');
    const hash=await passwordHash(b.newPassword);
    await c.query('UPDATE staff SET password_hash=$2,password_changed_at=clock_timestamp() WHERE id=$1',[u.id,hash]);
    await c.query('DELETE FROM sessions WHERE user_id=$1',[u.id]);
    await audit(c,u,null,'staff.password_changed',u.id,{},rid);return {ok:true,signInRequired:true};
  },
  async staff(c,u,staffId,b,rid){
    await authorize(c,u,null,'admin');need(staffId!==u.id,'Use your own password settings for this account');
    const target=await one(c,'SELECT * FROM staff WHERE id=$1 FOR UPDATE',[id(staffId)]);need(target&&!target.is_admin,'Choose a non-admin staff member');
    const reason=text(b.reason,'Reason');
    if(b.action==='reset_password')await c.query('UPDATE staff SET password_hash=$2,password_changed_at=clock_timestamp() WHERE id=$1',[target.id,await passwordHash(b.newPassword)]);
    else {need(['disable','enable','revoke_sessions'].includes(b.action),'Unknown account action');if(b.action!=='revoke_sessions')await c.query('UPDATE staff SET active=$2 WHERE id=$1',[target.id,b.action==='enable']);}
    await c.query('DELETE FROM sessions WHERE user_id=$1',[target.id]);
    await audit(c,u,null,`staff.${b.action}`,target.id,{reason},rid);return {ok:true};
  },
  async day(c,u,b,rid){
    const outlet=id(b.outletId),day=businessDate(b.day);
    const finance=['approve','reopen'].includes(b.action);await authorize(c,u,outlet,finance?'finance':'cashier');
    const today=(await one(c,"SELECT to_char(clock_timestamp() AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AS day")).day;need(day<=today,'Future days cannot be reconciled');
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`day:${outlet}:${day}`]);
    await c.query('INSERT INTO business_days(outlet_id,day) VALUES($1,$2) ON CONFLICT DO NOTHING',[outlet,day]);
    const current=await one(c,'SELECT * FROM business_days WHERE outlet_id=$1 AND day=$2 FOR UPDATE',[outlet,day]);
    if(b.action==='open'){
      need(current.state==='open'&&!current.submitted_at,'Opening float can only be set before first submission',409);
      await c.query('UPDATE business_days SET opening_cents=$3 WHERE outlet_id=$1 AND day=$2',[outlet,day,whole(b.openingCents,'Opening float')]);
    }else if(b.action==='submit'){
      need(current.state==='open','Day is already submitted/closed',409);
      const blockers=await dayBlockers(c,outlet,day);need(!blockers.length,blockers.join('. '),409);
      const snapshot=await report(c,u,outlet,day,day);
      const cash=Number(snapshot.receipts.find(x=>x.method==='cash')?.amount_cents||0)-Number(snapshot.refunds.find(x=>x.method==='cash')?.amount_cents||0)+Number(current.opening_cents);
      const counted=whole(b.countedCents,'Counted cash');const difference=counted-cash;
      const reason=difference?text(b.reason,'Explain the cash difference'):String(b.reason||'Balanced');
      snapshot.expectedCashCents=cash;snapshot.differenceCents=difference;snapshot.openingCents=Number(current.opening_cents);snapshot.countedCents=counted;snapshot.zAt=new Date().toISOString();
      await c.query("UPDATE business_days SET state='submitted',counted_cents=$3,snapshot=$4,submitted_by=$5,submitted_at=clock_timestamp(),reason=$6 WHERE outlet_id=$1 AND day=$2",[outlet,day,counted,JSON.stringify(snapshot),u.id,reason]);
    }else if(b.action==='approve'){
      need(current.state==='submitted','Cashier must submit the count first',409);need(current.submitted_by!==u.id,'A different Finance staff member must approve the day',403);
      await c.query("UPDATE business_days SET state='closed',approved_by=$3,approved_at=clock_timestamp(),reason=reason||' | Finance: '||$4 WHERE outlet_id=$1 AND day=$2",[outlet,day,u.id,text(b.reason,'Approval reason')]);
    }else if(b.action==='reopen'){
      need(current.state!=='open','Day is already open',409);
      await c.query("UPDATE business_days SET state='open',approved_by=NULL,approved_at=NULL,revision=revision+1,reason=$3 WHERE outlet_id=$1 AND day=$2",[outlet,day,text(b.reason,'Reopening reason')]);
    }else need(false,'Unknown day action');
    const result=await one(c,'SELECT * FROM business_days WHERE outlet_id=$1 AND day=$2',[outlet,day]);
    await audit(c,u,outlet,`business_day.${b.action}`,`${outlet}:${day}`,{revision:result.revision,snapshot:result.snapshot,reason:result.reason},rid);return result;
  },
};}
