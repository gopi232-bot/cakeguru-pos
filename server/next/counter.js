// Counter work: held bills, finding an order by number or mobile, returning an advance larger than the final bill,
// and the day-end physical stock count.
import { authorize, identifier as id, requireValue as need, whole, text } from './security.js';
import { audit, effectiveAccess } from './service.js';
import { moneyDay, businessDate } from './operations.js';
import { pickLots } from './lots.js';
const one=async(c,q,p=[])=>(await c.query(q,p)).rows[0];
const today=async c=>(await one(c,"SELECT to_char(clock_timestamp() AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AS day")).day;

export async function holdBill(c,u,b,rid){
  const outlet=id(b.outletId);await authorize(c,u,outlet,'biller');
  need(['sale','cake'].includes(b.kind),'Choose sale or cake');
  need(b.payload&&typeof b.payload==='object'&&!Array.isArray(b.payload)&&JSON.stringify(b.payload).length<=20000,'Nothing to hold');
  const label=String(b.label||'').trim().slice(0,80)||'Walk-in';
  const held=await one(c,'INSERT INTO held_bills(outlet_id,kind,label,payload,held_by) VALUES($1,$2,$3,$4,$5) RETURNING id,kind,label,held_at',[outlet,b.kind,label,JSON.stringify(b.payload),u.id]);
  await audit(c,u,outlet,'bill.held',held.id,{kind:b.kind},rid);return held;
}
export async function heldBills(c,u,outletId){
  const outlet=id(outletId);await authorize(c,u,outlet,'biller');
  return (await c.query(`SELECT h.id,h.kind,h.label,h.payload,h.held_at,s.name AS held_by FROM held_bills h JOIN staff s ON s.id=h.held_by
    WHERE h.outlet_id=$1 AND h.closed_at IS NULL ORDER BY h.held_at LIMIT 100`,[outlet])).rows;
}
export async function deleteHeld(c,u,heldId,b,rid){
  const held=await one(c,'SELECT * FROM held_bills WHERE id=$1 FOR UPDATE',[id(heldId)]);need(held,'Held bill not found',404);
  await authorize(c,u,held.outlet_id,'biller');need(!held.closed_at,'This held bill was already completed or deleted',409);
  const reason=text(b.reason,'Reason for deleting the held bill');
  await c.query("UPDATE held_bills SET closed_at=clock_timestamp(),closed_by=$2,outcome='deleted',reason=$3,payload='{}'::jsonb WHERE id=$1",[held.id,u.id,reason]);
  await audit(c,u,held.outlet_id,'bill.hold_deleted',held.id,{reason},rid);return {ok:true};
}

// Billers and cashiers find an order by its advance or invoice number, or by the customer's mobile.
export async function findOrders(c,u,outletId,query){
  const outlet=id(outletId);
  const roles=(await effectiveAccess(c,u)).filter(g=>g.outlet_id===outlet).map(g=>g.role);
  await authorize(c,u,outlet,roles.includes('biller')?'biller':'cashier');
  const q=String(query||'').trim();need(q.length>=3&&q.length<=60,'Enter at least 3 characters of the order number or mobile');
  const digits=q.replace(/\D/g,'').slice(-10);
  return (await c.query(`SELECT o.id,o.kind,o.state,o.customer_label,o.customer_mobile,o.delivery_date,o.details->>'deliveryTime' AS delivery_time,o.fulfilled_at,
      a.number AS advance_number,i.number AS invoice_number
    FROM orders o LEFT JOIN advance_documents a ON a.order_id=o.id LEFT JOIN invoices i ON i.order_id=o.id
    WHERE o.outlet_id=$1 AND (upper(a.number) LIKE '%'||upper($2)||'%' OR upper(i.number) LIKE '%'||upper($2)||'%' OR (length($3)=10 AND o.customer_mobile=$3))
    ORDER BY o.state='cancelled',o.fulfilled_at IS NOT NULL,o.delivery_date NULLS LAST,o.created_at DESC LIMIT 20`,[outlet,q,digits])).rows;
}

// The cake weighed less than the advance covered: the cashier pays the difference back.
export async function returnExcess(c,u,orderId,b,rid){
  const o=await one(c,'SELECT * FROM orders WHERE id=$1 FOR UPDATE',[id(orderId)]);need(o,'Order not found',404);
  await authorize(c,u,o.outlet_id,'cashier');await moneyDay(c,o.outlet_id);
  const invoice=await one(c,'SELECT * FROM invoices WHERE order_id=$1 FOR UPDATE',[o.id]);need(invoice&&!invoice.cancelled_at,'Issue the final bill first',409);
  const paid=Number((await one(c,`SELECT COALESCE((SELECT sum(amount_cents) FROM receipts WHERE order_id=$1),0)-COALESCE((SELECT sum(amount_cents) FROM refunds WHERE order_id=$1),0) AS n`,[o.id])).n);
  const excess=paid-(Number(invoice.total_cents)-Number(invoice.credit_cents));need(excess>0,'Nothing to return: the customer has not paid more than the bill',409);
  const method=b.method||'cash';need(['cash','upi','card','bank'].includes(method),'Choose how the money is returned');
  const refund=await one(c,'INSERT INTO refunds(order_id,amount_cents,reason,finance_id,method) VALUES($1,$2,$3,$4,$5) RETURNING *',[o.id,excess,'Advance was more than the final bill',u.id,method]);
  await audit(c,u,o.outlet_id,'advance.excess_returned',refund.id,{amountCents:excess,method},rid);return refund;
}
export async function excessDue(c,u,outletId){
  const outlet=id(outletId);await authorize(c,u,outlet,'cashier');
  return (await c.query(`SELECT * FROM (SELECT o.id AS order_id,o.customer_label,i.number,
      COALESCE((SELECT sum(amount_cents) FROM receipts WHERE order_id=o.id),0)-COALESCE((SELECT sum(amount_cents) FROM refunds WHERE order_id=o.id),0)-(i.total_cents-i.credit_cents) AS excess_cents
    FROM orders o JOIN invoices i ON i.order_id=o.id WHERE o.outlet_id=$1 AND i.cancelled_at IS NULL AND o.kind='cake') x WHERE excess_cents>0 ORDER BY number LIMIT 100`,[outlet])).rows;
}

// Day-end stock count. Counted quantities replace the system's; each difference is posted as a stock movement.
export async function countSheet(c,u,outletId,day){
  const outlet=id(outletId);await authorize(c,u,outlet,'supervisor');day=businessDate(day||await today(c));
  const rows=(await c.query(`SELECT p.id,p.name,p.unit,COALESCE(s.qty_milli,0) AS system_milli,COALESCE(s.reserved_milli,0) AS reserved_milli,k.counted_milli,k.system_milli AS counted_system_milli
    FROM products p LEFT JOIN stock_balances s ON s.product_id=p.id AND s.outlet_id=$1 LEFT JOIN stock_counts k ON k.product_id=p.id AND k.outlet_id=$1 AND k.day=$2
    WHERE p.track_stock AND (NOT p.is_ingredient OR s.product_id IS NOT NULL) ORDER BY p.name LIMIT 1000`,[outlet,day])).rows;
  const record=await one(c,'SELECT state,stock_counted_at FROM business_days WHERE outlet_id=$1 AND day=$2',[outlet,day]);
  return {day,state:record?.state||'open',countedAt:record?.stock_counted_at||null,items:rows};
}
export async function stockCount(c,u,b,rid){
  const outlet=id(b.outletId);await authorize(c,u,outlet,'supervisor');
  const day=businessDate(b.day);need(day===await today(c),'Count today\'s stock; earlier days are already closed',409);
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`day:${outlet}:${day}`]);
  await c.query('INSERT INTO business_days(outlet_id,day) VALUES($1,$2) ON CONFLICT DO NOTHING',[outlet,day]);
  const record=await one(c,'SELECT state FROM business_days WHERE outlet_id=$1 AND day=$2 FOR UPDATE',[outlet,day]);
  need(record.state==='open','The day has been submitted; Finance must reopen it before stock is recounted',409);
  need(Array.isArray(b.items)&&b.items.length>0&&b.items.length<=1000,'Enter the counted quantities');
  const sheet=new Map((await countSheet(c,u,outlet,day)).items.map(r=>[r.id,r]));
  need(b.items.length===sheet.size&&b.items.every(i=>sheet.has(i.productId)),'Count every stock-tracked item');
  const differences=[];
  for(const item of [...b.items].sort((x,y)=>x.productId.localeCompare(y.productId))){
    const p=sheet.get(item.productId),counted=whole(item.countedMilli,`Counted ${p.name}`,{min:0,max:100_000_000});
    need(p.unit!=='each'||counted%1000===0,`${p.name} is counted in whole pieces`);
    const balance=await one(c,'SELECT qty_milli,reserved_milli FROM stock_balances WHERE outlet_id=$1 AND product_id=$2 FOR UPDATE',[outlet,p.id]);
    const system=Number(balance?.qty_milli||0),reserved=Number(balance?.reserved_milli||0),change=counted-system;
    need(counted>=reserved,`${p.name}: count is below what is already billed and not yet paid (${reserved/1000} ${p.unit})`,409);
    if(change<0){
      await c.query('UPDATE stock_balances SET qty_milli=qty_milli+$3 WHERE outlet_id=$1 AND product_id=$2',[outlet,p.id,change]);
      await pickLots(c,outlet,p.id,-change,{allowExpired:true});
    }else if(change>0){
      await c.query('INSERT INTO stock_balances(outlet_id,product_id,qty_milli) VALUES($1,$2,$3) ON CONFLICT(outlet_id,product_id) DO UPDATE SET qty_milli=stock_balances.qty_milli+$3',[outlet,p.id,change]);
      await c.query("INSERT INTO stock_lots(outlet_id,product_id,source_key,qty_milli) VALUES($1,$2,'count:'||gen_random_uuid(),$3)",[outlet,p.id,change]);
    }
    if(change)await c.query("INSERT INTO stock_movements(outlet_id,product_id,qty_milli,source_key,actor_id) VALUES($1,$2,$3,'count:'||gen_random_uuid(),$4)",[outlet,p.id,change,u.id]);
    await c.query(`INSERT INTO stock_counts(outlet_id,day,product_id,system_milli,counted_milli,counted_by) VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(outlet_id,day,product_id) DO UPDATE SET system_milli=$4,counted_milli=$5,counted_by=$6,counted_at=clock_timestamp()`,[outlet,day,p.id,system,counted,u.id]);
    if(change)differences.push({productId:p.id,name:p.name,changeMilli:change});
  }
  await c.query('UPDATE business_days SET stock_counted_at=clock_timestamp(),stock_counted_by=$3 WHERE outlet_id=$1 AND day=$2',[outlet,day,u.id]);
  await audit(c,u,outlet,'stock.counted',`${outlet}:${day}`,{items:b.items.length,differences},rid);return {day,differences};
}
// What still blocks the cashier from closing the day.
export async function dayBlockers(c,outlet,day){
  const blockers=[];
  const held=Number((await one(c,`SELECT count(*) AS n FROM held_bills WHERE outlet_id=$1 AND closed_at IS NULL AND (held_at AT TIME ZONE 'Asia/Kolkata')::date<=$2`,[outlet,day])).n);
  if(held)blockers.push(`${held} held bill${held>1?'s are':' is'} still open: complete or delete ${held>1?'them':'it'} first`);
  const tracked=Number((await one(c,`SELECT count(*) AS n FROM products p LEFT JOIN stock_balances s ON s.product_id=p.id AND s.outlet_id=$1 WHERE p.track_stock AND (NOT p.is_ingredient OR s.product_id IS NOT NULL)`,[outlet])).n);
  const counted=await one(c,'SELECT stock_counted_at FROM business_days WHERE outlet_id=$1 AND day=$2',[outlet,day]);
  if(tracked&&!counted?.stock_counted_at)blockers.push('The supervisor has not done the day-end stock count');
  return blockers;
}

// Live-kitchen sections. A category belongs to one active section; its items on a bill print on that section's KOT.
export async function kitchenSections(c){
  return (await c.query('SELECT id,name,categories,active,sort FROM kitchen_sections ORDER BY sort,name')).rows;
}
export async function saveKitchenSection(c,u,b,rid){
  await authorize(c,u,null,'admin');
  const name=text(b.name,'Section name',60),active=b.active!==false;
  const categories=[...new Set((Array.isArray(b.categories)?b.categories:String(b.categories||'').split(',')).map(x=>String(x).trim()).filter(Boolean))];
  need(categories.length&&categories.every(x=>x.length<=60),'Name at least one menu category');
  const sectionId=b.id?id(b.id):null;
  if(active){
    const clash=(await c.query('SELECT name,categories FROM kitchen_sections WHERE active AND id IS DISTINCT FROM $1',[sectionId])).rows
      .find(s=>s.categories.some(x=>categories.some(y=>x.toLowerCase()===y.toLowerCase())));
    need(!clash,`A category is already sent to ${clash?.name}`);
  }
  const saved=sectionId
    ?await one(c,'UPDATE kitchen_sections SET name=$2,categories=$3,active=$4 WHERE id=$1 RETURNING id,name,categories,active,sort',[sectionId,name,categories,active])
    :await one(c,'INSERT INTO kitchen_sections(name,categories,active,sort,created_by) VALUES($1,$2,$3,(SELECT COALESCE(MAX(sort),0)+1 FROM kitchen_sections),$4) RETURNING id,name,categories,active,sort',[name,categories,active,u.id]);
  need(saved,'Section not found',404);
  await audit(c,u,null,sectionId?'kitchen.section.updated':'kitchen.section.created',saved.id,{name,categories,active},rid);return saved;
}
// One KOT per active section that has items on this order, in section order.
export async function orderKots(c,orderId){
  const lines=(await c.query('SELECT l.name,l.qty_milli,l.unit,lower(p.category) AS category FROM order_lines l JOIN products p ON p.id=l.product_id WHERE l.order_id=$1 ORDER BY l.id',[orderId])).rows;
  return (await kitchenSections(c)).filter(s=>s.active).map(s=>{const cats=s.categories.map(x=>x.toLowerCase());
    return {section:s.name,lines:lines.filter(l=>cats.includes(l.category)).map(({name,qty_milli,unit})=>({name,qty_milli,unit}))};}).filter(k=>k.lines.length);
}
