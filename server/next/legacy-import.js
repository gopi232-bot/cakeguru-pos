import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { requireValue as need } from './security.js';
export function readLegacySnapshot(path){
  const sqlite=new DatabaseSync(path,{readOnly:true});
  try{
    sqlite.exec('PRAGMA query_only=ON; BEGIN');
    need(sqlite.prepare('PRAGMA quick_check').all().every(r=>Object.values(r)[0]==='ok'),'Legacy database integrity check failed');
    need(!sqlite.prepare('PRAGMA foreign_key_check').all().length,'Legacy database has foreign-key violations');
    const settings=Object.fromEntries(sqlite.prepare("SELECT key,value FROM settings WHERE key IN ('tax_rate','prices_include_tax')").all().map(r=>[r.key,r.value]));
    // Explicit field allowlists exclude customer details, passwords, API settings, card data and free-text notes.
    const outlets=sqlite.prepare('SELECT id,name,code,kind,active,supplied_by FROM outlets ORDER BY id').all();
    const products=sqlite.prepare('SELECT id,name,price,gst_rate,by_weight,track_stock,active,kind FROM products ORDER BY id').all();
    const orders=sqlite.prepare('SELECT id,outlet_id,type,status,subtotal,discount,tax,total,paid,created_at FROM orders ORDER BY id').all();
    const payments=sqlite.prepare('SELECT p.id,p.order_id,o.outlet_id,p.amount,p.method,p.created_at FROM payments p JOIN orders o ON o.id=p.order_id ORDER BY p.id').all();
    const stocks=sqlite.prepare('SELECT outlet_id,product_id,stock FROM outlet_stock ORDER BY outlet_id,product_id').all();
    sqlite.exec('COMMIT');
    const snapshot={settings,outlets,products,orders,payments,stocks};
    return {...snapshot,fingerprint:createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')};
  }finally{sqlite.close();}
}
function cents(value){need(typeof value==='number'&&Number.isFinite(value),'Invalid legacy monetary value');const result=Math.round(value*100);need(Number.isSafeInteger(result)&&Math.abs(result)<=1_000_000_000,'Legacy amount exceeds supported range');return result;}
export async function rehearseImport(c,snapshot){
  const prior=(await c.query('SELECT * FROM legacy_imports WHERE fingerprint=$1',[snapshot.fingerprint])).rows[0];if(prior)return prior.reconciliation;
  const orderCents=snapshot.orders.reduce((n,r)=>n+cents(r.total),0),paymentCents=snapshot.payments.reduce((n,r)=>n+cents(r.amount),0);
  const counts={outlets:snapshot.outlets.length,products:snapshot.products.length,orders:snapshot.orders.length,payments:snapshot.payments.length};
  const run=(await c.query('INSERT INTO legacy_imports(fingerprint,source_counts,reconciliation) VALUES($1,$2,$3) RETURNING id',[snapshot.fingerprint,JSON.stringify(counts),'{}'])).rows[0];
  const outletMap=new Map(),codes=new Set();let synthesizedCodes=0,productsImported=0,unsupportedProducts=0;
  for(const source of snapshot.outlets){
    let code=String(source.code||'').toUpperCase();if(!/^[A-Z0-9-]{1,12}$/.test(code)||codes.has(code)){code=`LEGACY-${source.id}`;synthesizedCodes++;}codes.add(code);
    const row=(await c.query('INSERT INTO outlets(code,name,kind,active) VALUES($1,$2,$3,$4) RETURNING id',[code,source.name,source.kind,!!source.active])).rows[0];outletMap.set(source.id,row.id);
    await c.query("INSERT INTO legacy_mappings VALUES($1,'outlet',$2,$3)",[run.id,source.id,row.id]);
  }
  for(const source of snapshot.outlets)if(source.supplied_by){need(outletMap.has(source.supplied_by),'Legacy supplying kitchen is missing');await c.query('UPDATE outlets SET supplied_by=$2 WHERE id=$1',[outletMap.get(source.id),outletMap.get(source.supplied_by)]);}
  const productMap=new Map();
  for(const source of snapshot.products){
    if(!source.active)continue;
    if(source.kind!=='standard'){unsupportedProducts++;continue;}
    const tax=Number(source.gst_rate??snapshot.settings.tax_rate??0);need(Number.isFinite(tax)&&tax>=0&&tax<=100,'Invalid legacy tax rate');
    const row=(await c.query('INSERT INTO products(name,rate_cents,tax_bps,unit,track_stock) VALUES($1,$2,$3,$4,$5) RETURNING id',[source.name,cents(source.price),Math.round(tax*100),source.by_weight?'kg':'each',!!source.track_stock])).rows[0];productMap.set(source.id,row.id);productsImported++;
    await c.query('UPDATE products SET price_includes_tax=$2 WHERE id=$1',[row.id,snapshot.settings.prices_include_tax==='1']);
    await c.query("INSERT INTO legacy_mappings VALUES($1,'product',$2,$3)",[run.id,source.id,row.id]);
  }
  let negativeStock=0,unmappedStock=0;
  for(const source of snapshot.stocks){
    if(source.stock<0){negativeStock++;continue;}
    const outlet=outletMap.get(source.outlet_id),product=productMap.get(source.product_id);if(!outlet||!product){unmappedStock++;continue;}
    const qty=Math.round(source.stock*1000);need(Number.isSafeInteger(qty)&&qty>=0,'Invalid legacy stock quantity');
    await c.query('INSERT INTO stock_balances(outlet_id,product_id,qty_milli) VALUES($1,$2,$3)',[outlet,product,qty]);
    if(qty)await c.query('INSERT INTO stock_lots(outlet_id,product_id,source_key,qty_milli) VALUES($1,$2,$3,$4)',[outlet,product,`legacy:${run.id}:${source.outlet_id}:${source.product_id}`,qty]);
  }
  for(const source of snapshot.orders)await c.query("INSERT INTO legacy_financial_archive VALUES($1,'order',$2,$3,$4)",[run.id,source.id,source.outlet_id,JSON.stringify({type:source.type,status:source.status,subtotalCents:cents(source.subtotal),discountCents:cents(source.discount),taxCents:cents(source.tax),totalCents:cents(source.total),paidCents:cents(source.paid),legacyLocalTimestamp:source.created_at})]);
  for(const source of snapshot.payments)await c.query("INSERT INTO legacy_financial_archive VALUES($1,'payment',$2,$3,$4)",[run.id,source.id,source.outlet_id,JSON.stringify({orderSourceId:source.order_id,amountCents:cents(source.amount),method:source.method,legacyLocalTimestamp:source.created_at})]);
  const sums=(await c.query(`SELECT count(*) FILTER(WHERE kind='order') AS orders,count(*) FILTER(WHERE kind='payment') AS payments,
    COALESCE(sum((payload->>'totalCents')::bigint) FILTER(WHERE kind='order'),0) AS order_cents,COALESCE(sum((payload->>'amountCents')::bigint) FILTER(WHERE kind='payment'),0) AS payment_cents FROM legacy_financial_archive WHERE import_id=$1`,[run.id])).rows[0];
  need(Number(sums.orders)===counts.orders&&Number(sums.payments)===counts.payments&&Number(sums.order_cents)===orderCents&&Number(sums.payment_cents)===paymentCents,'Legacy financial reconciliation failed');
  const differences=snapshot.orders.filter(o=>cents(o.paid)!==snapshot.payments.filter(p=>p.order_id===o.id).reduce((n,p)=>n+cents(p.amount),0)).length;
  const result={sourceCounts:counts,financialArchiveMatched:true,orderCents,paymentCents,productsImported,unsupportedProducts,synthesizedCodes,negativeStock,unmappedStock,orderPaymentDifferences:differences,openOrders:snapshot.orders.filter(o=>!['fulfilled','cancelled'].includes(o.status)).length,
    productionCutoverApproved:false,limitations:['Disposable rehearsal only; no legacy database changes','Historical financial archive is separate from live invoices/receipts to prevent double collection','Customers, staff credentials, marketing consent and free-text notes are not imported','Bundle products require a reviewed composition mapping; inclusive catalogue prices are preserved','Opening stock lacks batch provenance; review expiry and physical counts before cutover','Open orders and full wholesale/loyalty/portal parity require a separate cutover mapping']};
  await c.query('UPDATE legacy_imports SET reconciliation=$2 WHERE id=$1',[run.id,JSON.stringify(result)]);return result;
}
