import { randomUUID } from 'node:crypto';
import { authorize,identifier as id,whole,text,requireValue as need } from './security.js';
import { businessDate } from './operations.js';
import { pickLots } from './lots.js';
import { audit } from './service.js';
const one=async(c,q,p=[])=>(await c.query(q,p)).rows[0];
export async function recipe(c,u,b,rid){
  if(u.is_admin)await authorize(c,u,null,'admin');else await authorize(c,u,id(b.outletId),'production_manager');
  const product=await one(c,'SELECT * FROM products WHERE id=$1 AND NOT is_ingredient',[id(b.productId)]);need(product,'Choose a finished product');
  need(Array.isArray(b.components)&&b.components.length>0&&b.components.length<=30,'Enter 1–30 ingredients per finished unit/kg');
  const ids=new Set(),components=[];
  for(const entry of b.components){
    id(entry.productId);need(!ids.has(entry.productId),'An ingredient must appear only once');ids.add(entry.productId);
    const p=await one(c,'SELECT * FROM products WHERE id=$1 AND is_ingredient AND track_stock',[entry.productId]);need(p,'Choose a stock-tracked ingredient');
    const qty=whole(entry.qtyMilli,'Ingredient quantity per unit/kg',{min:1,max:1_000_000});need(p.unit!=='each'||qty%1000===0,'Each-priced ingredients require whole quantities');
    components.push({productId:p.id,name:p.name,unit:p.unit,qtyMilli:qty});
  }
  components.sort((a,b)=>a.productId.localeCompare(b.productId));
  const result=await one(c,`INSERT INTO recipes(product_id,components,updated_by) VALUES($1,$2,$3) ON CONFLICT(product_id) DO UPDATE SET components=EXCLUDED.components,version=recipes.version+1,updated_by=EXCLUDED.updated_by,updated_at=clock_timestamp() RETURNING *`,[product.id,JSON.stringify(components),u.id]);
  await audit(c,u,null,'recipe.updated',product.id,{version:result.version},rid);return result;
}
export async function ingredientReceipt(c,u,b,rid){
  const outlet=id(b.outletId);
  const purchasing=(await c.query("SELECT id FROM role_grants WHERE user_id=$1 AND outlet_id=$2 AND role='purchase_manager' AND revoked_at IS NULL AND starts_at<=clock_timestamp() AND(ends_at IS NULL OR ends_at>clock_timestamp())",[u.id,outlet])).rowCount;
  await authorize(c,u,outlet,purchasing?'purchase_manager':'production');
  need(await one(c,"SELECT id FROM outlets WHERE id=$1 AND kind='kitchen'",[outlet]),'Receive ingredients at a kitchen');
  const p=await one(c,'SELECT * FROM products WHERE id=$1 AND is_ingredient AND track_stock',[id(b.productId)]);need(p,'Choose a tracked ingredient');
  const qty=whole(b.qtyMilli,'Received ingredient quantity',{min:1});need(p.unit!=='each'||qty%1000===0,'Enter whole ingredient units');
  businessDate(b.expiresOn);
  const receipt=await one(c,'INSERT INTO ingredient_receipts(outlet_id,product_id,qty_milli,expires_on,supplier_reference,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[outlet,p.id,qty,b.expiresOn,text(b.supplierReference,'Supplier document/reference'),u.id]);
  await c.query('INSERT INTO stock_balances(outlet_id,product_id,qty_milli) VALUES($1,$2,$3) ON CONFLICT(outlet_id,product_id) DO UPDATE SET qty_milli=stock_balances.qty_milli+EXCLUDED.qty_milli',[outlet,p.id,qty]);
  await c.query('INSERT INTO stock_lots(outlet_id,product_id,expires_on,source_key,qty_milli) VALUES($1,$2,$3,$4,$5)',[outlet,p.id,b.expiresOn,`ingredient:${receipt.id}`,qty]);
  await c.query('INSERT INTO stock_movements(outlet_id,product_id,qty_milli,source_key,actor_id) VALUES($1,$2,$3,$4,$5)',[outlet,p.id,qty,`ingredient:${receipt.id}`,u.id]);
  await audit(c,u,outlet,'ingredient.received',receipt.id,{qtyMilli:qty},rid);return receipt;
}
export async function consumeRecipe(c,u,outlet,productId,quantity,rid){
  const p=await one(c,'SELECT * FROM products WHERE id=$1',[id(productId)]);need(p&&!p.is_ingredient,'Post production for a finished product');need(p.unit!=='each'||quantity%1000===0,'Finished items require whole units');
  const configured=await one(c,'SELECT * FROM recipes WHERE product_id=$1 FOR SHARE',[p.id]);if(!configured)return null;
  const consumptionId=randomUUID(),consumed=[];
  for(const entry of configured.components){
    let qty=Number((BigInt(entry.qtyMilli)*BigInt(quantity)+999n)/1000n);if(entry.unit==='each')qty=Math.ceil(qty/1000)*1000;whole(qty,'Calculated ingredient quantity',{min:1});
    const result=await c.query('UPDATE stock_balances SET qty_milli=qty_milli-$3 WHERE outlet_id=$1 AND product_id=$2 AND qty_milli-reserved_milli>=$3 RETURNING *',[outlet,entry.productId,qty]);need(result.rowCount,`Insufficient ingredient stock: ${entry.name}`,409);
    const lots=await pickLots(c,outlet,entry.productId,qty);
    await c.query('INSERT INTO stock_movements(outlet_id,product_id,qty_milli,source_key,actor_id) VALUES($1,$2,$3,$4,$5)',[outlet,entry.productId,-qty,`recipe:${consumptionId}:${entry.productId}`,u.id]);
    consumed.push({...entry,consumedMilli:qty,lots});
  }
  await audit(c,u,outlet,'recipe.consumed',consumptionId,{productId,recipeVersion:configured.version},rid);return {consumptionId,version:configured.version,components:consumed};
}
