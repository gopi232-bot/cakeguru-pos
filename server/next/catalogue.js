import { authorize,identifier as id,whole,text,requireValue as need } from './security.js';
import { audit,effectiveAccess } from './service.js';
// HO menu = products. An outlet_menu row hides an item at one outlet or gives it that outlet's own price. Owner (admin) only.
const one=async(c,q,p=[])=>(await c.query(q,p)).rows[0];
const optional=(value,label,max)=>value===undefined||value===null||value===''?null:text(value,label,max);
export const productCode=value=>{const code=optional(value,'Product code',20);need(!code||/^[A-Za-z0-9-]+$/.test(code),'Product code uses letters, numbers or hyphens');return code;};
export const hsnCode=value=>{const hsn=optional(value,'HSN',8);need(!hsn||/^\d{4,8}$/.test(hsn),'HSN is 4–8 digits');return hsn;};
export async function updateProduct(c,u,productId,b,rid){
  await authorize(c,u,null,'admin');
  const p=await one(c,'SELECT * FROM products WHERE id=$1 FOR UPDATE',[id(productId)]);need(p,'Product not found',404);
  const next={name:b.name===undefined?p.name:text(b.name,'Product name'),rate_cents:b.rateCents===undefined?Number(p.rate_cents):whole(b.rateCents,'Rate'),
    tax_bps:b.taxBps===undefined?p.tax_bps:whole(b.taxBps,'GST basis points',{max:10000}),code:b.code===undefined?p.code:productCode(b.code),
    category:b.category===undefined?p.category:optional(b.category,'Category',60),hsn:b.hsn===undefined?p.hsn:hsnCode(b.hsn),
    active:b.active===undefined?p.active:b.active===true,price_includes_tax:b.priceIncludesTax===undefined?p.price_includes_tax:b.priceIncludesTax===true};
  if(next.code&&next.code!==p.code)need(!(await one(c,'SELECT id FROM products WHERE lower(code)=lower($1) AND id<>$2',[next.code,p.id])),'Another product already uses this code',409);
  const row=await one(c,'UPDATE products SET name=$2,rate_cents=$3,tax_bps=$4,code=$5,category=$6,hsn=$7,active=$8,price_includes_tax=$9 WHERE id=$1 RETURNING *',
    [p.id,next.name,next.rate_cents,next.tax_bps,next.code,next.category,next.hsn,next.active,next.price_includes_tax]);
  const changed=Object.fromEntries(Object.keys(next).filter(k=>String(p[k]??'')!==String(row[k]??'')).map(k=>[k,{from:p[k],to:row[k]}]));
  await audit(c,u,null,'menu.ho_updated',p.id,changed,rid);return row;
}
export async function setOutletMenu(c,u,b,rid){
  await authorize(c,u,null,'admin');
  const outlet=await one(c,'SELECT * FROM outlets WHERE id=$1',[id(b.outletId)]);need(outlet,'Outlet not found',404);
  const p=await one(c,'SELECT * FROM products WHERE id=$1 AND NOT is_ingredient',[id(b.productId)]);need(p,'Choose a menu item');
  const available=b.available!==false,rate=b.rateCents===undefined||b.rateCents===null?null:whole(b.rateCents,'Outlet price');
  const before=await one(c,'SELECT available,rate_cents FROM outlet_menu WHERE outlet_id=$1 AND product_id=$2',[outlet.id,p.id]);
  if(available&&rate===null)await c.query('DELETE FROM outlet_menu WHERE outlet_id=$1 AND product_id=$2',[outlet.id,p.id]);
  else await c.query(`INSERT INTO outlet_menu(outlet_id,product_id,available,rate_cents,updated_by) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(outlet_id,product_id) DO UPDATE SET available=EXCLUDED.available,rate_cents=EXCLUDED.rate_cents,updated_by=EXCLUDED.updated_by,updated_at=clock_timestamp()`,[outlet.id,p.id,available,rate,u.id]);
  await audit(c,u,outlet.id,'menu.outlet_updated',p.id,{before:before||null,after:available&&rate===null?null:{available,rate_cents:rate}},rid);
  return {outletId:outlet.id,productId:p.id,available,rateCents:rate,hoRateCents:Number(p.rate_cents)};
}
export async function changeOutletCode(c,u,outletId,b,rid){
  await authorize(c,u,null,'admin');
  const outlet=await one(c,'SELECT * FROM outlets WHERE id=$1 FOR UPDATE',[id(outletId)]);need(outlet,'Outlet not found',404);
  const code=text(b.code,'Outlet code',12).toUpperCase();need(/^[A-Z0-9-]+$/.test(code),'Outlet code must use letters, numbers or hyphens');
  if(code===outlet.code)return outlet;
  // Document numbers carry the code; once one is issued the code is fixed so numbering stays continuous.
  need(!(await one(c,'SELECT 1 FROM document_sequences WHERE outlet_id=$1',[outlet.id])),'This outlet has already numbered documents; its code can no longer change',409);
  need(!(await one(c,'SELECT id FROM outlets WHERE code=$1 AND id<>$2',[code,outlet.id])),'Another outlet already uses this code',409);
  const row=await one(c,'UPDATE outlets SET code=$2 WHERE id=$1 RETURNING *',[outlet.id,code]);
  await audit(c,u,outlet.id,'outlet.code_changed',outlet.id,{from:outlet.code,to:code},rid);return row;
}
// What an outlet sells and at what price. Staff see their outlet's sellable items; the owner also sees hidden ones.
export async function outletMenu(c,u,outletId){
  const outlet=id(outletId);
  if(!u.is_admin)need((await effectiveAccess(c,u)).some(g=>g.outlet_id===outlet),'Outlet access denied',403);
  return (await c.query(`SELECT p.id,p.code,p.name,p.category,p.hsn,p.unit,p.tax_bps,p.price_includes_tax,p.track_stock,p.active,
    p.rate_cents AS ho_rate_cents,m.rate_cents AS outlet_rate_cents,COALESCE(m.rate_cents,p.rate_cents) AS rate_cents,COALESCE(m.available,true) AS available
    FROM products p LEFT JOIN outlet_menu m ON m.product_id=p.id AND m.outlet_id=$1
    WHERE NOT p.is_ingredient AND p.cake_role IS NULL ${u.is_admin?'':'AND p.active AND COALESCE(m.available,true)'} ORDER BY p.category NULLS LAST,p.name LIMIT 5000`,[outlet])).rows;
}
// Price used when billing at an outlet; refuses items that are switched off there.
export async function sellingPrice(c,outlet,p){
  need(p.active,`${p.name} is not on the menu`);
  const m=await one(c,'SELECT available,rate_cents FROM outlet_menu WHERE outlet_id=$1 AND product_id=$2',[outlet,p.id]);
  need(!m||m.available,`${p.name} is not sold at this outlet`);
  return m?.rate_cents===null||m?.rate_cents===undefined?Number(p.rate_cents):Number(m.rate_cents);
}
