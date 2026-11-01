import { createHash } from 'node:crypto';
import { authorize, DomainError, requireValue as need, whole, identifier as id, text, passwordHash } from './security.js';
import { priceLine } from './money.js';
import { recordOrderConsent } from './privacy.js';
import { moneyDay } from './operations.js';
import { pickLots,settleLots,acceptLots } from './lots.js';
import { consumeRecipe } from './manufacturing.js';
import { sellingPrice,productCode,hsnCode } from './catalogue.js';
import { cakeDetails } from './cakes.js';

const one = async (c,sql,args=[]) => (await c.query(sql,args)).rows[0];
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value==='object' ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])) : value;
export async function audit(c, actor, outlet, action, object, data, requestId) {
  await c.query('INSERT INTO audit_events(actor_id,outlet_id,action,object_id,data,request_id) VALUES($1,$2,$3,$4,$5,$6)',[actor.id,outlet,action,object,JSON.stringify(data),requestId]);
}
export async function command(db,actor,key,route,payload,requestId,action) {
  id(key);
  const hash = createHash('sha256').update(JSON.stringify(canonical(payload))).digest('hex');
  return db.transaction(async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${actor.id}:${key}`]);
    const current=await one(c,'SELECT active,is_admin FROM staff WHERE id=$1 FOR SHARE',[actor.id]);need(current?.active,'Account is inactive',403);
    const grants=current.is_admin?[]:await effectiveAccess(c,actor);
    const accessFingerprint=createHash('sha256').update(JSON.stringify({admin:current.is_admin,grants:grants.map(g=>g.id).sort()})).digest('hex');
    const previous = await one(c,'SELECT * FROM command_results WHERE actor_id=$1 AND command_key=$2',[actor.id,key]);
    if(previous) { need(previous.route===route&&previous.payload_hash===hash,'Idempotency key was used for a different command',409);need(previous.access_fingerprint===accessFingerprint,'Access changed since this command; inspect the existing record through your current workspace',403);need(!previous.result?.retired,'Command response was retired by retention; inspect the existing record instead of replaying it',410); return previous.result; }
    const result = JSON.parse(JSON.stringify(await action(c)));
    await c.query('INSERT INTO command_results(actor_id,command_key,route,payload_hash,result,access_fingerprint) VALUES($1,$2,$3,$4,$5,$6)',[actor.id,key,route,hash,JSON.stringify(result),accessFingerprint]);
    return result;
  });
}
export async function number(c,outlet,kind) {
  const location=await one(c,'SELECT code FROM outlets WHERE id=$1 AND active=true',[id(outlet)]);
  need(location,'Outlet is inactive or missing');
  const period=(await one(c,"SELECT to_char(clock_timestamp() AT TIME ZONE 'Asia/Kolkata','YYYY-MM') AS p")).p;
  const seq=await one(c,`INSERT INTO document_sequences(outlet_id,kind,period,last_number) VALUES($1,$2,$3,1)
    ON CONFLICT(outlet_id,kind,period) DO UPDATE SET last_number=document_sequences.last_number+1 RETURNING last_number`,[outlet,kind,period]);
  return `${kind}/${location.code}/${period}/${String(seq.last_number).padStart(6,'0')}`;
}
async function order(c,orderId) {
  const record=await one(c,'SELECT * FROM orders WHERE id=$1 FOR UPDATE',[id(orderId)]); need(record,'Order not found',404); return record;
}
// Indian mobile numbers: 10 digits starting 6–9; a +91 or 0 prefix is accepted and dropped.
export function customerMobile(value){
  if(value===undefined||value===null||String(value).trim()==='')return null;
  const digits=String(value).replace(/[\s-]/g,'').replace(/^(\+91|0)/,'');
  need(/^[6-9][0-9]{9}$/.test(digits),'Mobile number must be 10 digits starting with 6, 7, 8 or 9');return digits;
}
async function received(c,orderId) {
  const r=await one(c,`SELECT COALESCE((SELECT SUM(amount_cents) FROM receipts WHERE order_id=$1),0)-COALESCE((SELECT SUM(amount_cents) FROM refunds WHERE order_id=$1),0) AS amount`,[orderId]);
  return Number(r.amount);
}
export async function effectiveAccess(c,user) {
  return (await c.query(`SELECT g.id,g.role,g.outlet_id,g.starts_at,g.ends_at,o.name AS outlet_name,o.code,o.kind
    FROM role_grants g JOIN outlets o ON o.id=g.outlet_id WHERE g.user_id=$1 AND g.revoked_at IS NULL
    AND g.starts_at<=clock_timestamp() AND (g.ends_at IS NULL OR g.ends_at>clock_timestamp()) AND o.active ORDER BY o.code,g.role`,[user.id])).rows;
}
export function createService(db) {
  return {
    async setup(c,user,b,rid) {
      await authorize(c,user,null,'admin');
      const ho=await one(c,'SELECT * FROM organization WHERE id=1 FOR UPDATE');
      need(!ho.setup_complete,'Initial setup is already complete; use Settings to add outlets',409);
      need(Array.isArray(b.outlets)&&b.outlets.length>0&&b.outlets.length<=100,'Enter 1–100 outlets');
      const outlets=[];
      for(const outlet of b.outlets) outlets.push(await this.addOutlet(c,user,outlet,rid));
      await c.query('UPDATE organization SET name=$1,setup_complete=true WHERE id=1',[text(b.name,'Head office name')]);
      await audit(c,user,null,'setup.completed','1',{outletCount:outlets.length},rid); return {outlets};
    },
    async addOutlet(c,user,b,rid) {
      await authorize(c,user,null,'admin');
      const code=text(b.code,'Outlet code',12).toUpperCase(); need(/^[A-Z0-9-]+$/.test(code),'Outlet code must use letters, numbers or hyphens');
      need(['shop','kitchen'].includes(b.kind),'Choose shop or kitchen');
      const o=await one(c,'INSERT INTO outlets(code,name,kind) VALUES($1,$2,$3) RETURNING *',[code,text(b.name,'Outlet name'),b.kind]);
      await audit(c,user,o.id,'outlet.created',o.id,{code},rid); return o;
    },
    async addStaff(c,user,b,rid) {
      await authorize(c,user,null,'admin');
      const hash=await passwordHash(b.password);
      const member=await one(c,'INSERT INTO staff(login,name,password_hash) VALUES($1,$2,$3) RETURNING id,login,name',[text(b.login,'Login',100).toLowerCase(),text(b.name,'Staff name'),hash]);
      await audit(c,user,null,'staff.created',member.id,{login:member.login},rid); return member;
    },
    async grant(c,user,b,rid) {
      await authorize(c,user,null,'admin');
      need(b.userId!==user.id,'Self-grants are not allowed',403);
      const target=await one(c,'SELECT * FROM staff WHERE id=$1 AND active FOR UPDATE',[id(b.userId)]);
      need(target&&!target.is_admin,'Choose an active non-admin staff member');
      need(['biller','cashier','supervisor','production','icing','finance','privacy','purchase_manager','production_manager'].includes(b.role),'Unknown role');
      const start=b.startsAt ? new Date(b.startsAt) : new Date();
      const end=b.endsAt ? new Date(b.endsAt) : null;
      need(Number.isFinite(+start)&&(!end||(Number.isFinite(+end)&&end>start)),'Invalid grant time range');
      const grant=await one(c,`INSERT INTO role_grants(user_id,outlet_id,role,starts_at,ends_at,granted_by,reason) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,[target.id,id(b.outletId),b.role,start,end,user.id,text(b.reason,'Grant reason')]);
      await audit(c,user,grant.outlet_id,'role.granted',grant.id,{role:grant.role,userId:target.id,endsAt:end,reason:b.reason},rid); return grant;
    },
    async supplier(c,user,outletId,b,rid) {
      await authorize(c,user,null,'admin');
      const kitchen=await one(c,"SELECT id FROM outlets WHERE id=$1 AND kind='kitchen' AND active",[id(b.kitchenId)]);need(kitchen,'Choose an active kitchen');
      const shop=await one(c,"UPDATE outlets SET supplied_by=$2 WHERE id=$1 AND kind='shop' RETURNING *",[id(outletId),kitchen.id]);need(shop,'Choose a shop');
      await audit(c,user,shop.id,'outlet.supplier',shop.id,{kitchenId:kitchen.id},rid);return shop;
    },
    async revoke(c,user,grantId,b,rid) {
      await authorize(c,user,null,'admin');
      const grant=await one(c,'SELECT * FROM role_grants WHERE id=$1 FOR UPDATE',[id(grantId)]); need(grant,'Grant not found',404);
      await c.query('UPDATE role_grants SET revoked_at=COALESCE(revoked_at,clock_timestamp()),revoked_by=$2 WHERE id=$1',[grant.id,user.id]);
      await audit(c,user,grant.outlet_id,'role.revoked',grant.id,{reason:text(b.reason,'Revocation reason')},rid); return {ok:true};
    },
    async product(c,user,b,rid) {
      if(!user.is_admin&&b.isIngredient===true)await authorize(c,user,id(b.outletId),'purchase_manager');else await authorize(c,user,null,'admin');
      need(['each','kg'].includes(b.unit),'Unit must be each or kg');
      const p=await one(c,`INSERT INTO products(name,rate_cents,tax_bps,unit,track_stock) VALUES($1,$2,$3,$4,$5) RETURNING *`,[text(b.name,'Product name'),whole(b.rateCents,'Rate'),whole(b.taxBps??0,'Tax basis points',{max:10000}),b.unit,b.trackStock!==false]);
      if(b.priceIncludesTax===true){await c.query('UPDATE products SET price_includes_tax=true WHERE id=$1',[p.id]);p.price_includes_tax=true;}
      if(!b.isIngredient&&(b.code||b.category||b.hsn)){
        const code=productCode(b.code);if(code)need(!(await one(c,'SELECT id FROM products WHERE lower(code)=lower($1)',[code])),'Another product already uses this code',409);
        Object.assign(p,await one(c,'UPDATE products SET code=$2,category=$3,hsn=$4 WHERE id=$1 RETURNING code,category,hsn',[p.id,code,b.category?text(b.category,'Category',60):null,hsnCode(b.hsn)]));
      }
      if(b.isIngredient===true){need(b.trackStock!==false,'Ingredients must track stock');await c.query('UPDATE products SET is_ingredient=true WHERE id=$1',[p.id]);p.is_ingredient=true;}
      await audit(c,user,null,'product.created',p.id,{},rid); return p;
    },
    async quote(c,user,b,rid) {
      const outlet=id(b.outletId); await authorize(c,user,outlet,'biller');
      need(['sale','cake'].includes(b.kind),'Choose sale or cake');
      need(Array.isArray(b.lines)&&b.lines.length>0&&b.lines.length<=50,'Enter 1–50 lines');
      if(b.kind==='cake') need(b.deliveryDate&&/^\d{4}-\d{2}-\d{2}$/.test(b.deliveryDate),'Cake delivery date required');
      let details={},preparationDate=b.preparationDate||null;
      if(b.kind==='cake'){
        details=await cakeDetails(c,b);preparationDate||=details.kitchenBy.slice(0,10);
        need(preparationDate<=b.deliveryDate,'Preparation date must be on or before delivery');
        const kitchen=await one(c,"SELECT id FROM outlets WHERE id=$1 AND active AND kind='kitchen'",[id(b.kitchenId)]);need(kitchen,'Assign an active kitchen');
      }
      const lines=[];
      for(const input of b.lines) {
        const p=await one(c,'SELECT * FROM products WHERE id=$1',[id(input.productId)]); need(p,'Product not found');
        need(!p.is_ingredient,'Ingredients cannot be billed as finished products');
        need(b.kind==='cake'||!p.cake_role,`${p.name} is on the cake price list; add it on a cake order`);
        const qty=whole(input.qtyMilli,'Quantity',{min:1,max:1_000_000});
        need(p.unit!=='each'||qty%1000===0,'Whole items require whole quantities');
        let rate=await sellingPrice(c,outlet,p),name=p.name,part=null,eggless=false;
        // R17: a flavour is charged at its regular or eggless rate per kg; an add-on fixed, per kg of cake, or at the price agreed now.
        if(p.cake_role==='flavour'){part='flavour';if(input.eggless===true){need(p.eggless_rate_cents,`${p.name} has no eggless rate`);rate=Number(p.eggless_rate_cents);name=`${p.name} · eggless`;eggless=true;}}
        else if(p.cake_role==='addon'){part=p.addon_charge==='per_kg'?'addon_per_kg':'addon';if(p.addon_charge==='at_order')rate=whole(input.rateCents,`Price for ${p.name}`,{min:1,max:10_000_000});}
        lines.push({...p,name,rate_cents:rate,qty,cake_part:part,eggless});
      }
      const cakeLine=l=>l.cake_part==='flavour'||!l.cake_part&&l.unit==='kg'&&b.kind==='cake';
      // R22: a per-kg add-on (e.g. fondant covering) is always charged on the whole cake's weight.
      const cakeMilli=lines.filter(cakeLine).reduce((n,l)=>n+l.qty,0);
      for(const l of lines){if(l.cake_part==='addon_per_kg')l.qty=cakeMilli;Object.assign(l,priceLine(l.rate_cents,l.qty,l.tax_bps,l.price_includes_tax));}
      const total=lines.reduce((n,l)=>n+l.total,0); whole(total,'Order total',{min:1});
      need(b.kind!=='cake'||cakeMilli>0,'A custom cake needs at least one flavour with its weight');
      const mobile=customerMobile(b.customerMobile);
      if(b.kind==='cake'){need(mobile,"Enter the customer's 10-digit mobile number");need(b.customerLabel&&!/^walk-?in$/i.test(String(b.customerLabel).trim()),"Enter the customer's name for a cake order");}
      const advance=b.kind==='cake'?whole(b.agreedAdvanceCents,'Agreed advance',{min:1}):0;
      need(b.kind!=='cake'||(advance>=Math.ceil(total/4)&&advance<=total),'Advance must be at least 25% and no more than estimated total');
      const o=await one(c,`INSERT INTO orders(outlet_id,kind,state,created_by,customer_label,whatsapp_opt_in,estimated_cents,agreed_advance_cents,details,preparation_date,delivery_date,kitchen_id,customer_mobile)
        VALUES($1,$2,'quote',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,[outlet,b.kind,user.id,text(b.customerLabel||'Walk-in','Customer label'),b.whatsappOptIn===true,total,advance,JSON.stringify(details),preparationDate,b.deliveryDate||null,b.kitchenId?id(b.kitchenId):null,mobile]);
      if(b.heldId){const held=await c.query("UPDATE held_bills SET closed_at=clock_timestamp(),closed_by=$3,outcome='completed',payload='{}'::jsonb WHERE id=$1 AND outlet_id=$2 AND closed_at IS NULL",[id(b.heldId),outlet,user.id]);need(held.rowCount,'This held bill was already completed or deleted',409);}
      for(const l of lines) await c.query(`INSERT INTO order_lines(order_id,product_id,name,unit,rate_cents,tax_bps,qty_milli,net_cents,tax_cents,total_cents,cake_part,eggless) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[o.id,l.id,l.name,l.unit,l.rate_cents,l.tax_bps,l.qty,l.net,l.tax,l.total,l.cake_part,l.eggless]);
      await c.query('UPDATE order_lines l SET price_includes_tax=p.price_includes_tax FROM products p WHERE l.product_id=p.id AND l.order_id=$1',[o.id]);
      let document=null;
      if(b.kind==='cake') document=await one(c,'INSERT INTO advance_documents(order_id,number,amount_cents) VALUES($1,$2,$3) RETURNING *',[o.id,await number(c,outlet,'ADV'),advance]);
      const preferences=await recordOrderConsent(c,user,o,b,rid);
      if(b.whatsappOptIn===true){need(typeof b.customerPhone==='string'&&/^\+[1-9][0-9]{7,14}$/.test(b.customerPhone),'Enter the opted-in WhatsApp number with country code');await c.query('UPDATE orders SET customer_phone=$2 WHERE id=$1',[o.id,b.customerPhone]);o.customer_phone=b.customerPhone;}
      await audit(c,user,outlet,'order.quoted',o.id,{kind:b.kind,total,advance},rid); return {order:o,advanceDocument:document,preferences};
    },
    async issue(c,user,orderId,b,rid) {
      const o=await order(c,orderId); await authorize(c,user,o.outlet_id,'biller');
      const existing=await one(c,'SELECT * FROM invoices WHERE order_id=$1',[o.id]); if(existing) return existing;
      await moneyDay(c,o.outlet_id);
      need(o.state!=='cancelled','Order is cancelled',409);
      need(b.version===o.version,'Order version changed',409);
      if(o.kind==='cake') need(await received(c,o.id)>=Math.ceil(Number(o.estimated_cents)/4),'Collect minimum advance before final cake invoice',409);
      if(b.extraLines!==undefined){
        // Items the customer adds at cake pickup (candles, knife) are charged at today's outlet price.
        need(o.kind==='cake'&&Array.isArray(b.extraLines)&&b.extraLines.length<=20,'Extra items can be added only to a cake at pickup');
        for(const input of b.extraLines){
          const p=await one(c,"SELECT * FROM products WHERE id=$1 AND cake_role='addon'",[id(input.productId)]);need(p,'Choose an add-on from the cake price list');
          // A per-kg add-on is charged on the final weight below; its quantity here is a placeholder.
          const qty=p.addon_charge==='per_kg'?1000:whole(input.qtyMilli,'Quantity',{min:1,max:1_000_000});need(p.unit!=='each'||qty%1000===0,'Whole items require whole quantities');
          const rate=p.addon_charge==='at_order'?whole(input.rateCents,`Price for ${p.name}`,{min:1,max:10_000_000}):await sellingPrice(c,o.outlet_id,p),price=priceLine(rate,qty,p.tax_bps,p.price_includes_tax);
          await c.query(`INSERT INTO order_lines(order_id,product_id,name,unit,rate_cents,tax_bps,qty_milli,net_cents,tax_cents,total_cents,price_includes_tax,cake_part) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[o.id,p.id,p.name,p.unit,rate,p.tax_bps,qty,price.net,price.tax,price.total,p.price_includes_tax,p.addon_charge==='per_kg'?'addon_per_kg':'addon']);
        }
      }
      const lines=(await c.query('SELECT l.*,p.track_stock FROM order_lines l JOIN products p ON p.id=l.product_id WHERE l.order_id=$1 ORDER BY l.product_id,l.id',[o.id])).rows;
      let net=0,tax=0;
      // R20/R21: each flavour gets its weight on the scale at the rate booked; nothing else about it changes.
      const reprice=(l,grams)=>{const price=priceLine(l.rate_cents,grams,l.tax_bps,l.price_includes_tax);l.qty_milli=grams;l.net_cents=price.net;l.tax_cents=price.tax;l.total_cents=price.total;};
      const weighed=lines.filter(l=>o.kind==='cake'&&(l.cake_part==='flavour'||!l.cake_part&&l.unit==='kg'));
      for(const l of weighed)reprice(l,whole(b.weights?.[l.id],'Finished weight in grams',{min:1,max:1_000_000}));
      const finalMilli=weighed.reduce((n,l)=>n+Number(l.qty_milli),0);
      for(const l of lines) {
        if(l.cake_part==='addon_per_kg')reprice(l,finalMilli);
        net+=Number(l.net_cents); tax+=Number(l.tax_cents);
        if(l.track_stock) {
          const result=await c.query('UPDATE stock_balances SET reserved_milli=reserved_milli+$3 WHERE outlet_id=$1 AND product_id=$2 AND qty_milli-reserved_milli >= $3 RETURNING *',[o.outlet_id,l.product_id,l.qty_milli]);
          need(result.rowCount,'Insufficient available stock',409);
          await pickLots(c,o.outlet_id,l.product_id,Number(l.qty_milli),{reserveLine:l.id});
          await c.query('UPDATE order_lines SET stock_milli=$2 WHERE id=$1',[l.id,l.qty_milli]);
        }
      }
      whole(net+tax,'Final invoice total',{min:1});
      const invoice=await one(c,`INSERT INTO invoices(order_id,number,net_cents,tax_cents,total_cents,final_lines,issued_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,[o.id,await number(c,o.outlet_id,'INV'),net,tax,net+tax,JSON.stringify(lines),user.id]);
      await c.query("UPDATE orders SET state='issued',version=version+1 WHERE id=$1",[o.id]);
      await audit(c,user,o.outlet_id,'invoice.issued',invoice.id,{orderId:o.id,number:invoice.number},rid); return invoice;
    },
    async collect(c,user,orderId,b,rid,verifiedIntent=null) {
      const o=await order(c,orderId); const grant=await authorize(c,user,o.outlet_id,'cashier');
      await moneyDay(c,o.outlet_id);
      const providerAttempt=await one(c,"SELECT id,state FROM payment_intents WHERE order_id=$1 AND state<>'collected'",[o.id]);
      need(!providerAttempt||(verifiedIntent?.id===providerAttempt.id&&providerAttempt.state==='captured'),'Reconcile the active provider attempt before recording another collection',409);
      need(o.state!=='cancelled','Order is cancelled',409);
      const invoice=await one(c,'SELECT * FROM invoices WHERE order_id=$1',[o.id]);
      need(!invoice?.cancelled_at,'Invoice is cancelled',409);
      const already=await received(c,o.id), target=invoice?Number(invoice.total_cents)-Number(invoice.credit_cents||0):Number(o.agreed_advance_cents);
      need(invoice||o.kind==='cake','Issue invoice before collecting this sale',409);
      need(Array.isArray(b.methods)&&b.methods.length>0&&b.methods.length<=5,'Choose payment modes');
      let amount=0;
      for(const p of b.methods) { need(['cash','upi','card','bank'].includes(p.method),'Unsupported payment mode'); amount+=whole(p.amountCents,'Payment amount',{min:1}); }
      need(amount<=target-already&&amount>0,'Collection exceeds outstanding amount or is already paid',409);
      await authorize(c,user,o.outlet_id,'cashier');
      const receipt=await one(c,'INSERT INTO receipts(order_id,collector_id,authorizing_grant,amount_cents,methods) VALUES($1,$2,$3,$4,$5) RETURNING *',[o.id,user.id,grant,amount,JSON.stringify(b.methods)]);
      if(invoice&&already+amount===target) {
        const lines=(await c.query('SELECT * FROM order_lines WHERE order_id=$1 ORDER BY product_id,id',[o.id])).rows;
        for(const l of lines) if(Number(l.stock_milli)>0) {
          await c.query('UPDATE stock_balances SET qty_milli=qty_milli-$3,reserved_milli=reserved_milli-$3 WHERE outlet_id=$1 AND product_id=$2',[o.outlet_id,l.product_id,l.stock_milli]);
          await settleLots(c,l.id,true);
          await c.query('INSERT INTO stock_movements(outlet_id,product_id,qty_milli,source_key,actor_id) VALUES($1,$2,$3,$4,$5)',[o.outlet_id,l.product_id,-Number(l.stock_milli),`sale:${invoice.id}:${l.id}`,user.id]);
          await c.query('UPDATE order_lines SET stock_milli=0 WHERE id=$1',[l.id]);
        }
      }
      if(!invoice&&already+amount>=Math.max(Math.ceil(Number(o.estimated_cents)/4),Number(o.agreed_advance_cents||0))) await c.query("UPDATE orders SET state='confirmed' WHERE id=$1",[o.id]);
      if(o.whatsapp_opt_in) {
        const lines=(await c.query('SELECT name,qty_milli,unit,rate_cents,total_cents FROM order_lines WHERE order_id=$1 ORDER BY id',[o.id])).rows;
        await c.query('INSERT INTO outbox(order_id,kind,payload) VALUES($1,$2,$3)',[o.id,'order-form',JSON.stringify({receiptId:receipt.id,orderId:o.id,collectedCents:already+amount,estimateCents:o.estimated_cents,customerLabel:o.customer_label,deliveryDate:o.delivery_date,details:o.details,lines})]);
      }
      await audit(c,user,o.outlet_id,'payment.collected',receipt.id,{orderId:o.id,amountCents:amount,grantId:grant},rid); return {receipt,outstandingCents:target-already-amount};
    },
    async cancel(c,user,orderId,b,rid) {
      const o=await order(c,orderId); await authorize(c,user,o.outlet_id,'finance');
      await moneyDay(c,o.outlet_id);
      need(!await one(c,"SELECT id FROM payment_intents WHERE order_id=$1 AND state<>'collected'",[o.id]),'Reconcile the active provider attempt before cancellation',409);
      const invoice=await one(c,'SELECT * FROM invoices WHERE order_id=$1 FOR UPDATE',[o.id]);
      need(o.state!=='cancelled'&&(!invoice||!invoice.cancelled_at),'Active invoice or advance estimate not found');
      need(await received(c,o.id)===0,'Collected money requires finance refund before cancellation',409);
      const reason=text(b.reason,'Cancellation reason');
      if(!invoice){
        need(o.kind==='cake','Active invoice not found');
        await c.query("UPDATE orders SET state='cancelled',version=version+1 WHERE id=$1",[o.id]);
        await c.query("UPDATE outbox SET state='suppressed',payload='{}'::jsonb,lease_token=NULL,lease_until=NULL WHERE order_id=$1 AND state IN ('pending','leased','failed','dispatching')",[o.id]);
        await audit(c,user,o.outlet_id,'quote.cancelled',o.id,{reason},rid);return {ok:true};
      }
      const lines=(await c.query('SELECT * FROM order_lines WHERE order_id=$1 ORDER BY product_id,id',[o.id])).rows;
      for(const l of lines) if(Number(l.stock_milli)>0){await c.query('UPDATE stock_balances SET reserved_milli=reserved_milli-$3 WHERE outlet_id=$1 AND product_id=$2',[o.outlet_id,l.product_id,l.stock_milli]);await settleLots(c,l.id,false);}
      await c.query('UPDATE order_lines SET stock_milli=0 WHERE order_id=$1',[o.id]);
      await c.query('UPDATE invoices SET cancelled_at=clock_timestamp(),cancellation_reason=$2 WHERE id=$1',[invoice.id,reason]);
      await c.query("UPDATE orders SET state='cancelled' WHERE id=$1",[o.id]);
      await c.query("UPDATE outbox SET state='suppressed',payload='{}'::jsonb,lease_token=NULL,lease_until=NULL WHERE order_id=$1 AND state IN ('pending','leased','failed','dispatching')",[o.id]);
      await audit(c,user,o.outlet_id,'invoice.cancelled',invoice.id,{reason},rid); return {ok:true};
    },
    async handover(c,user,orderId,b,rid) {
      const o=await order(c,orderId);await authorize(c,user,o.outlet_id,'biller');
      const invoice=await one(c,'SELECT * FROM invoices WHERE order_id=$1',[o.id]);need(invoice&&!invoice.cancelled_at,'Active final invoice required',409);
      if(o.fulfilled_at)return {fulfilledAt:o.fulfilled_at};
      const paid=await received(c,o.id),due=Number(invoice.total_cents)-Number(invoice.credit_cents);
      need(paid>=due,'Collect remaining payment before handover',409);
      need(paid===due,'Finance must refund or reconcile the overpayment before handover',409);
      need(due>0,'A fully credited invoice cannot authorize a new handover',409);
      need(o.kind!=='cake'||o.preparation_state==='prepared','Cake must be marked prepared',409);
      need(o.kind!=='cake'||o.arrived_at,'Supervisor must physically receive the cake at the outlet before handover',409);
      const result=await one(c,'UPDATE orders SET fulfilled_at=clock_timestamp(),fulfilled_by=$2 WHERE id=$1 RETURNING fulfilled_at',[o.id,user.id]);
      await audit(c,user,o.outlet_id,'order.handed_over',o.id,{},rid);return {fulfilledAt:result.fulfilled_at};
    },
    async refund(c,user,orderId,b,rid) {
      const o=await order(c,orderId); await authorize(c,user,o.outlet_id,'finance');
      await moneyDay(c,o.outlet_id);
      const amount=whole(b.amountCents,'Refund amount',{min:1}), paid=await received(c,o.id); need(amount<=paid,'Refund exceeds received funds');
      const reason=text(b.reason,'Refund reason');
      const invoice=await one(c,'SELECT * FROM invoices WHERE order_id=$1 FOR UPDATE',[o.id]);
      if(invoice) {
        const excess=Math.max(0,paid-(Number(invoice.total_cents)-Number(invoice.credit_cents)));
        await c.query('UPDATE invoices SET credit_cents=credit_cents+$2 WHERE id=$1',[invoice.id,Math.max(0,amount-excess)]);
      }
      const method=b.method||'unspecified';need(['cash','upi','card','bank','unspecified'].includes(method),'Invalid refund mode');
      const result=await one(c,'INSERT INTO refunds(order_id,amount_cents,reason,finance_id,method) VALUES($1,$2,$3,$4,$5) RETURNING *',[o.id,amount,reason,user.id,method]);
      await audit(c,user,o.outlet_id,'refund.recorded',result.id,{amountCents:amount,reason,disbursement:'manual-record-only'},rid); return result;
    },
    async production(c,user,b,rid) {
      const outlet=id(b.outletId); await authorize(c,user,outlet,'production');
      const location=await one(c,"SELECT * FROM outlets WHERE id=$1 AND kind='kitchen'",[outlet]); need(location,'Production must be posted at a kitchen');
      const qty=whole(b.qtyMilli,'Made quantity',{min:1});
      const recipeSnapshot=await consumeRecipe(c,user,outlet,b.productId,qty,rid);
      const batch=await one(c,'INSERT INTO production_batches(outlet_id,product_id,qty_milli,made_on,expires_on,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[outlet,id(b.productId),qty,b.madeOn,b.expiresOn,user.id]);
      if(recipeSnapshot)await c.query('UPDATE production_batches SET recipe_snapshot=$2 WHERE id=$1',[batch.id,JSON.stringify(recipeSnapshot)]);
      await c.query('INSERT INTO stock_balances(outlet_id,product_id,qty_milli) VALUES($1,$2,$3) ON CONFLICT(outlet_id,product_id) DO UPDATE SET qty_milli=stock_balances.qty_milli+EXCLUDED.qty_milli',[outlet,b.productId,qty]);
      await c.query('INSERT INTO stock_lots(outlet_id,product_id,batch_id,expires_on,source_key,qty_milli) VALUES($1,$2,$3,$4,$5,$6)',[outlet,b.productId,batch.id,b.expiresOn,`produce:${batch.id}`,qty]);
      await c.query('INSERT INTO stock_movements(outlet_id,product_id,qty_milli,source_key,actor_id) VALUES($1,$2,$3,$4,$5)',[outlet,b.productId,qty,`produce:${batch.id}`,user.id]);
      await audit(c,user,outlet,'production.posted',batch.id,{qtyMilli:qty},rid); return batch;
    },
    async dispatch(c,user,b,rid) {
      const outlet=id(b.outletId); await authorize(c,user,outlet,'production');
      const qty=whole(b.qtyMilli,'Dispatch quantity',{min:1});
      const dest=await one(c,"SELECT id FROM outlets WHERE id=$1 AND active AND kind='shop'",[id(b.toOutlet)]); need(dest&&dest.id!==outlet,'Choose a destination shop');
      if(b.batchId) { const batch=await one(c,'SELECT id FROM production_batches WHERE id=$1 AND outlet_id=$2 AND product_id=$3',[id(b.batchId),outlet,id(b.productId)]); need(batch,'Batch does not match dispatch'); }
      const result=await c.query('UPDATE stock_balances SET qty_milli=qty_milli-$3 WHERE outlet_id=$1 AND product_id=$2 AND qty_milli-reserved_milli >= $3 RETURNING *',[outlet,id(b.productId),qty]); need(result.rowCount,'Insufficient stock',409);
      const allocations=await pickLots(c,outlet,b.productId,qty,{batchId:b.batchId||null});
      const transfer=await one(c,'INSERT INTO transfers(from_outlet,to_outlet,product_id,batch_id,sent_milli,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[outlet,dest.id,b.productId,b.batchId||null,qty,user.id]);
      for(const a of allocations)await c.query('INSERT INTO transfer_lots(transfer_id,batch_id,expires_on,qty_milli) VALUES($1,$2,$3,$4)',[transfer.id,a.batchId,a.expiresOn,a.qtyMilli]);
      await c.query('INSERT INTO stock_movements(outlet_id,product_id,qty_milli,source_key,actor_id) VALUES($1,$2,$3,$4,$5)',[outlet,b.productId,-qty,`dispatch:${transfer.id}`,user.id]);
      await audit(c,user,outlet,'transfer.dispatched',transfer.id,{qtyMilli:qty,to:dest.id},rid); return transfer;
    },
    async receive(c,user,transferId,b,rid) {
      const t=await one(c,'SELECT * FROM transfers WHERE id=$1 FOR UPDATE',[id(transferId)]); need(t,'Transfer not found',404);
      await authorize(c,user,t.to_outlet,'supervisor'); const qty=whole(b.qtyMilli,'Newly accepted quantity',{min:1});
      need(qty<=Number(t.sent_milli)-Number(t.received_milli)-Number(t.lost_milli),'Receipt exceeds unresolved quantity',409);
      const updated=await one(c,"UPDATE transfers SET received_milli=received_milli+$2,state=CASE WHEN received_milli+$2+lost_milli=sent_milli THEN 'received' ELSE 'partial' END WHERE id=$1 RETURNING *",[t.id,qty]);
      await c.query('INSERT INTO stock_balances(outlet_id,product_id,qty_milli) VALUES($1,$2,$3) ON CONFLICT(outlet_id,product_id) DO UPDATE SET qty_milli=stock_balances.qty_milli+EXCLUDED.qty_milli',[t.to_outlet,t.product_id,qty]);
      await acceptLots(c,t,qty);
      await c.query('INSERT INTO stock_movements(outlet_id,product_id,qty_milli,source_key,actor_id) VALUES($1,$2,$3,$4,$5)',[t.to_outlet,t.product_id,qty,`receive:${t.id}:${updated.received_milli}`,user.id]);
      await audit(c,user,t.to_outlet,'transfer.received',t.id,{qtyMilli:qty,unresolvedMilli:Number(t.sent_milli)-Number(updated.received_milli)},rid); return updated;
    },
    async waste(c,user,b,rid) {
      const outlet=id(b.outletId); await authorize(c,user,outlet,'supervisor'); const qty=whole(b.qtyMilli,'Wasted quantity',{min:1});
      const reason=text(b.reason,'Wastage reason');
      const result=await c.query('UPDATE stock_balances SET qty_milli=qty_milli-$3 WHERE outlet_id=$1 AND product_id=$2 AND qty_milli-reserved_milli >= $3 RETURNING *',[outlet,id(b.productId),qty]); need(result.rowCount,'Insufficient available stock',409);
      await pickLots(c,outlet,b.productId,qty,{allowExpired:true});
      const w=await one(c,'INSERT INTO wastage(outlet_id,product_id,qty_milli,reason,created_by) VALUES($1,$2,$3,$4,$5) RETURNING *',[outlet,b.productId,qty,reason,user.id]);
      await c.query('INSERT INTO stock_movements(outlet_id,product_id,qty_milli,source_key,actor_id) VALUES($1,$2,$3,$4,$5)',[outlet,b.productId,-qty,`waste:${w.id}`,user.id]);
      await audit(c,user,outlet,'waste.posted',w.id,{qtyMilli:qty,reason},rid); return w;
    },
    async acknowledge(c,user,wasteId,b,rid) {
      await authorize(c,user,id(b.outletId),'production'); const w=await one(c,'SELECT w.* FROM wastage w JOIN outlets o ON o.id=w.outlet_id WHERE w.id=$1 AND o.supplied_by=$2 FOR UPDATE OF w',[id(wasteId),b.outletId]); need(w,'Wastage not found for this supplying kitchen',404);
      await c.query('UPDATE wastage SET acknowledged_by=COALESCE(acknowledged_by,$2),acknowledged_at=COALESCE(acknowledged_at,clock_timestamp()) WHERE id=$1',[w.id,user.id]);
      await audit(c,user,b.outletId,'waste.acknowledged',w.id,{},rid); return {ok:true};
    },
    async prepare(c,user,orderId,b,rid) {
      const o=await order(c,orderId); need(o.kind==='cake'&&o.kitchen_id,'Cake kitchen assignment required'); await authorize(c,user,o.kitchen_id,'icing');
      need(['confirmed','issued'].includes(o.state),'Advance must be collected before preparation',409);
      need((o.preparation_state==='waiting'&&b.state==='inprogress')||(o.preparation_state==='inprogress'&&b.state==='prepared'),'Invalid preparation transition',409);
      await c.query("UPDATE orders SET preparation_state=$2,prepared_by=CASE WHEN $2='prepared' THEN $3 ELSE prepared_by END,prepared_at=CASE WHEN $2='prepared' THEN clock_timestamp() ELSE prepared_at END WHERE id=$1",[o.id,b.state,user.id]);
      await audit(c,user,o.kitchen_id,'cake.preparation',o.id,{state:b.state},rid); return {ok:true};
    },
  };
}
