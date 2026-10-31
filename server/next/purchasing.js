import { authorize,identifier as id,whole,text,requireValue as need } from './security.js';
import { businessDate } from './operations.js';
import { pickLots } from './lots.js';
import { priceLine } from './money.js';
import { audit,number,effectiveAccess } from './service.js';
// Purchase Manager raises orders, receives goods and returns them; only the owner (admin) approves orders; only Finance pays suppliers.
const one=async(c,q,p=[])=>(await c.query(q,p)).rows[0];
const optional=(value,label,max=200)=>value===undefined||value===null||value===''?null:text(value,label,max);
const share=(amount,part,whole)=>Number(BigInt(amount)*BigInt(part)/BigInt(whole));
async function lockedOrder(c,poId){const po=await one(c,'SELECT * FROM purchase_orders WHERE id=$1 FOR UPDATE',[id(poId)]);need(po,'Purchase order not found',404);return po;}
export async function dues(c,outlet,supplier){
  const r=await one(c,`SELECT COALESCE((SELECT sum(total_cents) FROM purchase_bills WHERE outlet_id=$1 AND supplier_id=$2),0)
    -COALESCE((SELECT sum(total_cents) FROM purchase_returns WHERE outlet_id=$1 AND supplier_id=$2),0)
    -COALESCE((SELECT sum(amount_cents) FROM supplier_payments WHERE outlet_id=$1 AND supplier_id=$2),0) AS due`,[outlet,supplier]);
  return Number(r.due);
}
export async function supplier(c,u,b,rid){
  if(u.is_admin)await authorize(c,u,null,'admin');else await authorize(c,u,id(b.outletId),'purchase_manager');
  const gstin=optional(b.gstin,'GSTIN',15)?.toUpperCase()??null;need(!gstin||/^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(gstin),'GSTIN must be 15 characters, for example 33ABCDE1234F1Z5');
  const phone=optional(b.phone,'Phone',20);need(!phone||/^\+?[0-9 -]{6,20}$/.test(phone),'Enter a valid phone number');
  const name=text(b.name,'Supplier name',120);need(!(await one(c,'SELECT id FROM suppliers WHERE lower(name)=lower($1)',[name])),'A supplier with this name already exists',409);
  const row=await one(c,'INSERT INTO suppliers(name,gstin,phone,created_by) VALUES($1,$2,$3,$4) RETURNING *',[name,gstin,phone,u.id]);
  await audit(c,u,null,'supplier.created',row.id,{},rid);return row;
}
export async function createOrder(c,u,b,rid){
  const outlet=id(b.outletId);await authorize(c,u,outlet,'purchase_manager');
  const vendor=await one(c,'SELECT * FROM suppliers WHERE id=$1 AND active',[id(b.supplierId)]);need(vendor,'Choose an active supplier');
  need(Array.isArray(b.lines)&&b.lines.length>0&&b.lines.length<=50,'Enter 1–50 items');
  if(b.expectedOn)businessDate(b.expectedOn);
  const seen=new Set(),lines=[];let net=0,tax=0;
  for(const l of b.lines){
    const p=await one(c,'SELECT * FROM products WHERE id=$1 AND is_ingredient AND track_stock',[id(l.productId)]);need(p,'Purchase orders take stock-tracked ingredients only');
    need(!seen.has(p.id),`${p.name} appears twice; combine the quantity`);seen.add(p.id);
    const qty=whole(l.qtyMilli,'Ordered quantity',{min:1,max:1_000_000_000});need(p.unit!=='each'||qty%1000===0,`${p.name} is counted in whole pieces`);
    const rate=whole(l.rateCents,'Rate',{max:100_000_000}),taxBps=whole(l.taxBps??0,'GST basis points',{max:10000}),v=priceLine(rate,qty,taxBps,false);
    net+=v.net;tax+=v.tax;lines.push({p,qty,rate,taxBps});
  }
  need(net+tax>0,'Purchase order value must be more than zero');
  const po=await one(c,'INSERT INTO purchase_orders(number,outlet_id,supplier_id,expected_on,note,net_cents,tax_cents,total_cents,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *',
    [await number(c,outlet,'PO'),outlet,vendor.id,b.expectedOn||null,optional(b.note,'Note',500),net,tax,net+tax,u.id]);
  for(const l of lines)await c.query('INSERT INTO purchase_order_lines(po_id,product_id,qty_milli,rate_cents,tax_bps) VALUES($1,$2,$3,$4,$5)',[po.id,l.p.id,l.qty,l.rate,l.taxBps]);
  await audit(c,u,outlet,'purchase.ordered',po.id,{totalCents:po.total_cents},rid);return po;
}
export async function decideOrder(c,u,poId,b,rid){
  await authorize(c,u,null,'admin');const po=await lockedOrder(c,poId);
  need(po.state==='pending',`This purchase order is already ${po.state}`,409);need(['approve','reject'].includes(b.action),'Choose approve or reject');
  const reason=b.action==='reject'?text(b.reason,'Rejection reason',300):optional(b.reason,'Approval note',300);
  const row=await one(c,'UPDATE purchase_orders SET state=$2,decided_by=$3,decided_at=clock_timestamp(),decision_reason=$4 WHERE id=$1 RETURNING *',[po.id,b.action==='approve'?'approved':'rejected',u.id,reason]);
  await audit(c,u,po.outlet_id,`purchase.${row.state}`,po.id,{reason},rid);return row;
}
export async function closeOrder(c,u,poId,b,rid){
  const po=await lockedOrder(c,poId);await authorize(c,u,po.outlet_id,'purchase_manager');
  const received=Number((await one(c,'SELECT COALESCE(sum(received_milli),0) AS n FROM purchase_order_lines WHERE po_id=$1',[po.id])).n);
  need(['pending','approved','partial'].includes(po.state),`This purchase order is already ${po.state}`,409);
  const state=received?'closed':'cancelled',reason=text(b.reason,received?'Short-close reason':'Cancellation reason',300);
  const row=await one(c,'UPDATE purchase_orders SET state=$2,closed_by=$3,closed_at=clock_timestamp(),close_reason=$4 WHERE id=$1 RETURNING *',[po.id,state,u.id,reason]);
  await audit(c,u,po.outlet_id,`purchase.${state}`,po.id,{reason},rid);return row;
}
export async function receiveGoods(c,u,poId,b,rid){
  const po=await lockedOrder(c,poId);await authorize(c,u,po.outlet_id,'purchase_manager');
  need(['approved','partial'].includes(po.state),po.state==='pending'?'The owner has not approved this purchase order yet':`Cannot receive against a ${po.state} purchase order`,409);
  const invoice=text(b.supplierInvoice,'Supplier bill number',60);businessDate(b.supplierInvoiceDate);
  need(!(await one(c,'SELECT id FROM purchase_bills WHERE supplier_id=$1 AND lower(supplier_invoice)=lower($2)',[po.supplier_id,invoice])),'This supplier bill number is already entered',409);
  need(Array.isArray(b.lines)&&b.lines.length>0&&b.lines.length<=50,'Enter the received items');
  const seen=new Set(),lines=[];let net=0,tax=0;
  for(const l of b.lines){
    const line=await one(c,'SELECT l.*,p.name,p.unit FROM purchase_order_lines l JOIN products p ON p.id=l.product_id WHERE l.id=$1 AND l.po_id=$2 FOR UPDATE OF l',[id(l.poLineId),po.id]);need(line,'Item is not on this purchase order');
    need(!seen.has(line.id),`${line.name} appears twice`);seen.add(line.id);
    const qty=whole(l.qtyMilli,'Received quantity',{min:1,max:1_000_000_000});need(line.unit!=='each'||qty%1000===0,`${line.name} is counted in whole pieces`);
    need(qty<=Number(line.qty_milli)-Number(line.received_milli),`${line.name}: received quantity is more than the approved balance; raise a new purchase order for the extra`,409);
    const rate=l.rateCents===undefined||l.rateCents===null?Number(line.rate_cents):whole(l.rateCents,'Billed rate',{max:100_000_000});
    need(rate<=Number(line.rate_cents),`${line.name}: billed rate is above the approved rate; raise a new purchase order for the higher price`,409);
    businessDate(l.expiresOn);const v=priceLine(rate,qty,line.tax_bps,false);net+=v.net;tax+=v.tax;lines.push({line,qty,rate,v,expiresOn:l.expiresOn});
  }
  const bill=await one(c,'INSERT INTO purchase_bills(number,po_id,outlet_id,supplier_id,supplier_invoice,supplier_invoice_date,net_cents,tax_cents,total_cents,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *',
    [await number(c,po.outlet_id,'GRN'),po.id,po.outlet_id,po.supplier_id,invoice,b.supplierInvoiceDate,net,tax,net+tax,u.id]);
  for(const {line,qty,rate,v,expiresOn} of lines){
    const row=await one(c,'INSERT INTO purchase_bill_lines(bill_id,po_line_id,product_id,qty_milli,rate_cents,tax_bps,net_cents,tax_cents,total_cents,expires_on) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',
      [bill.id,line.id,line.product_id,qty,rate,line.tax_bps,v.net,v.tax,v.total,expiresOn]);
    await c.query('UPDATE purchase_order_lines SET received_milli=received_milli+$2 WHERE id=$1',[line.id,qty]);
    await c.query('INSERT INTO stock_balances(outlet_id,product_id,qty_milli) VALUES($1,$2,$3) ON CONFLICT(outlet_id,product_id) DO UPDATE SET qty_milli=stock_balances.qty_milli+EXCLUDED.qty_milli',[po.outlet_id,line.product_id,qty]);
    await c.query('INSERT INTO stock_lots(outlet_id,product_id,expires_on,source_key,qty_milli) VALUES($1,$2,$3,$4,$5)',[po.outlet_id,line.product_id,expiresOn,`purchase:${row.id}`,qty]);
    await c.query('INSERT INTO stock_movements(outlet_id,product_id,qty_milli,source_key,actor_id) VALUES($1,$2,$3,$4,$5)',[po.outlet_id,line.product_id,qty,`purchase:${row.id}`,u.id]);
  }
  const open=Number((await one(c,'SELECT count(*) AS n FROM purchase_order_lines WHERE po_id=$1 AND received_milli<qty_milli',[po.id])).n);
  await c.query('UPDATE purchase_orders SET state=$2 WHERE id=$1',[po.id,open?'partial':'received']);
  await audit(c,u,po.outlet_id,'purchase.received',bill.id,{poId:po.id,totalCents:bill.total_cents},rid);return bill;
}
export async function returnGoods(c,u,billId,b,rid){
  const bill=await one(c,'SELECT * FROM purchase_bills WHERE id=$1 FOR UPDATE',[id(billId)]);need(bill,'Goods receipt not found',404);await authorize(c,u,bill.outlet_id,'purchase_manager');
  const reason=text(b.reason,'Return reason',300);need(Array.isArray(b.lines)&&b.lines.length>0&&b.lines.length<=50,'Enter the items being returned');
  const seen=new Set(),lines=[];let net=0,tax=0;
  for(const l of b.lines){
    const line=await one(c,'SELECT l.*,p.name,p.unit FROM purchase_bill_lines l JOIN products p ON p.id=l.product_id WHERE l.id=$1 AND l.bill_id=$2 FOR UPDATE OF l',[id(l.billLineId),bill.id]);need(line,'Item is not on this goods receipt');
    need(!seen.has(line.id),`${line.name} appears twice`);seen.add(line.id);
    const qty=whole(l.qtyMilli,'Returned quantity',{min:1,max:1_000_000_000}),done=Number(line.returned_milli),all=Number(line.qty_milli);
    need(line.unit!=='each'||qty%1000===0,`${line.name} is counted in whole pieces`);need(qty<=all-done,`${line.name}: return is more than the quantity still held from this receipt`,409);
    // Value the cumulative return so repeated partial returns add up exactly to the bill line.
    const cut=amount=>share(amount,done+qty,all)-share(amount,done,all),v={net:cut(line.net_cents),tax:cut(line.tax_cents)};v.total=v.net+v.tax;
    net+=v.net;tax+=v.tax;lines.push({line,qty,v});
  }
  const ret=await one(c,'INSERT INTO purchase_returns(number,bill_id,outlet_id,supplier_id,reason,net_cents,tax_cents,total_cents,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *',
    [await number(c,bill.outlet_id,'PRN'),bill.id,bill.outlet_id,bill.supplier_id,reason,net,tax,net+tax,u.id]);
  for(const {line,qty,v} of lines){
    const stock=await c.query('UPDATE stock_balances SET qty_milli=qty_milli-$3 WHERE outlet_id=$1 AND product_id=$2 AND qty_milli-reserved_milli>=$3',[bill.outlet_id,line.product_id,qty]);
    need(stock.rowCount,`${line.name}: not enough stock on hand to return`,409);
    // Take the goods from this receipt's own lot first, then from the oldest remaining lots.
    const own=await one(c,'SELECT id,qty_milli-reserved_milli AS free FROM stock_lots WHERE source_key=$1 FOR UPDATE',[`purchase:${line.id}`]);
    const fromOwn=Math.min(qty,Number(own?.free||0));if(fromOwn)await c.query('UPDATE stock_lots SET qty_milli=qty_milli-$2 WHERE id=$1',[own.id,fromOwn]);
    if(qty>fromOwn)await pickLots(c,bill.outlet_id,line.product_id,qty-fromOwn,{allowExpired:true});
    await c.query('UPDATE purchase_bill_lines SET returned_milli=returned_milli+$2 WHERE id=$1',[line.id,qty]);
    await c.query('INSERT INTO purchase_return_lines(return_id,bill_line_id,qty_milli,net_cents,tax_cents,total_cents) VALUES($1,$2,$3,$4,$5,$6)',[ret.id,line.id,qty,v.net,v.tax,v.total]);
    await c.query('INSERT INTO stock_movements(outlet_id,product_id,qty_milli,source_key,actor_id) VALUES($1,$2,$3,$4,$5)',[bill.outlet_id,line.product_id,-qty,`purchase-return:${ret.id}:${line.id}`,u.id]);
  }
  await audit(c,u,bill.outlet_id,'purchase.returned',ret.id,{billId:bill.id,totalCents:ret.total_cents},rid);return ret;
}
export async function paySupplier(c,u,b,rid){
  const outlet=id(b.outletId);await authorize(c,u,outlet,'finance');
  const vendor=await one(c,'SELECT * FROM suppliers WHERE id=$1',[id(b.supplierId)]);need(vendor,'Supplier not found',404);
  need(['cash','upi','bank','cheque'].includes(b.method),'Choose cash, UPI, bank transfer or cheque');
  const amount=whole(b.amountCents,'Payment amount',{min:1}),reference=text(b.reference,'Payment reference (UTR, cheque or voucher number)',100);
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`supplier-dues:${outlet}:${vendor.id}`]);
  const due=await dues(c,outlet,vendor.id);need(amount<=due,`Payment is more than the ${(due/100).toFixed(2)} due to ${vendor.name} at this outlet`,409);
  const row=await one(c,'INSERT INTO supplier_payments(number,outlet_id,supplier_id,amount_cents,method,reference,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',
    [await number(c,outlet,'SPAY'),outlet,vendor.id,amount,b.method,reference,u.id]);
  await audit(c,u,outlet,'supplier.paid',row.id,{amountCents:amount},rid);return row;
}
// Read access: owner (any outlet), or Purchase Manager / Finance at the outlet.
export async function purchaseAccess(c,u,outlet){
  if(u.is_admin)return 'admin';
  const roles=(await effectiveAccess(c,u)).filter(g=>g.outlet_id===outlet).map(g=>g.role);
  const role=['purchase_manager','finance'].find(r=>roles.includes(r));need(role,'Purchase Manager or Finance access required for this outlet',403);return role;
}
export async function purchasing(c,u,outletId){
  const outlet=id(outletId),role=await purchaseAccess(c,u,outlet);
  const suppliers=(await c.query(`SELECT s.id,s.name,s.gstin,s.phone,s.active,
    COALESCE((SELECT sum(total_cents) FROM purchase_bills b WHERE b.supplier_id=s.id AND b.outlet_id=$1),0)
    -COALESCE((SELECT sum(total_cents) FROM purchase_returns r WHERE r.supplier_id=s.id AND r.outlet_id=$1),0)
    -COALESCE((SELECT sum(amount_cents) FROM supplier_payments p WHERE p.supplier_id=s.id AND p.outlet_id=$1),0) AS due_cents
    FROM suppliers s ORDER BY s.name`,[outlet])).rows;
  const orders=(await c.query(`SELECT o.*,s.name AS supplier_name,(SELECT name FROM staff WHERE id=o.decided_by) AS decided_by_name,
    (SELECT json_agg(json_build_object('id',l.id,'productId',l.product_id,'name',p.name,'unit',p.unit,'qtyMilli',l.qty_milli,'receivedMilli',l.received_milli,'rateCents',l.rate_cents,'taxBps',l.tax_bps) ORDER BY p.name)
      FROM purchase_order_lines l JOIN products p ON p.id=l.product_id WHERE l.po_id=o.id) AS lines
    FROM purchase_orders o JOIN suppliers s ON s.id=o.supplier_id WHERE o.outlet_id=$1 ORDER BY o.created_at DESC LIMIT 100`,[outlet])).rows;
  const bills=(await c.query(`SELECT b.*,s.name AS supplier_name,o.number AS po_number,
    (SELECT json_agg(json_build_object('id',l.id,'name',p.name,'unit',p.unit,'qtyMilli',l.qty_milli,'returnedMilli',l.returned_milli,'rateCents',l.rate_cents,'taxBps',l.tax_bps,'totalCents',l.total_cents,'expiresOn',l.expires_on) ORDER BY p.name)
      FROM purchase_bill_lines l JOIN products p ON p.id=l.product_id WHERE l.bill_id=b.id) AS lines
    FROM purchase_bills b JOIN suppliers s ON s.id=b.supplier_id JOIN purchase_orders o ON o.id=b.po_id WHERE b.outlet_id=$1 ORDER BY b.created_at DESC LIMIT 100`,[outlet])).rows;
  const returns=(await c.query('SELECT r.*,s.name AS supplier_name,b.number AS bill_number FROM purchase_returns r JOIN suppliers s ON s.id=r.supplier_id JOIN purchase_bills b ON b.id=r.bill_id WHERE r.outlet_id=$1 ORDER BY r.created_at DESC LIMIT 100',[outlet])).rows;
  const payments=(await c.query('SELECT p.*,s.name AS supplier_name FROM supplier_payments p JOIN suppliers s ON s.id=p.supplier_id WHERE p.outlet_id=$1 ORDER BY p.created_at DESC LIMIT 100',[outlet])).rows;
  return {role,suppliers,orders,bills,returns,payments};
}
export async function approvals(c,u){
  await authorize(c,u,null,'admin');
  return (await c.query(`SELECT o.*,s.name AS supplier_name,l.name AS outlet_name,st.name AS raised_by,
    (SELECT json_agg(json_build_object('name',p.name,'unit',p.unit,'qtyMilli',pl.qty_milli,'rateCents',pl.rate_cents,'taxBps',pl.tax_bps) ORDER BY p.name)
      FROM purchase_order_lines pl JOIN products p ON p.id=pl.product_id WHERE pl.po_id=o.id) AS lines
    FROM purchase_orders o JOIN suppliers s ON s.id=o.supplier_id JOIN outlets l ON l.id=o.outlet_id JOIN staff st ON st.id=o.created_by
    WHERE o.state='pending' ORDER BY o.created_at LIMIT 200`)).rows;
}
export async function purchaseReport(c,u,outletId,from,to){
  const outlet=id(outletId);await purchaseAccess(c,u,outlet);businessDate(from);businessDate(to);need(from<=to,'From date must not be after the To date');
  const day="(created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date";
  const bills=await one(c,`SELECT count(*) AS count,COALESCE(sum(net_cents),0) AS net_cents,COALESCE(sum(tax_cents),0) AS tax_cents,COALESCE(sum(total_cents),0) AS total_cents FROM purchase_bills WHERE outlet_id=$1 AND ${day}`,[outlet,from,to]);
  const returns=await one(c,`SELECT count(*) AS count,COALESCE(sum(net_cents),0) AS net_cents,COALESCE(sum(tax_cents),0) AS tax_cents,COALESCE(sum(total_cents),0) AS total_cents FROM purchase_returns WHERE outlet_id=$1 AND ${day}`,[outlet,from,to]);
  const payments=(await c.query(`SELECT method,count(*) AS count,sum(amount_cents) AS amount_cents FROM supplier_payments WHERE outlet_id=$1 AND ${day} GROUP BY method ORDER BY method`,[outlet,from,to])).rows;
  const items=(await c.query(`SELECT p.name,p.unit,sum(l.qty_milli-l.returned_milli) AS qty_milli,sum(l.total_cents) AS billed_cents FROM purchase_bill_lines l JOIN purchase_bills b ON b.id=l.bill_id JOIN products p ON p.id=l.product_id
    WHERE b.outlet_id=$1 AND (b.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date GROUP BY p.name,p.unit ORDER BY sum(l.total_cents) DESC LIMIT 100`,[outlet,from,to])).rows;
  return {from,to,bills,returns,payments,items};
}
