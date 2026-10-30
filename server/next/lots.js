import { requireValue as need } from './security.js';
export async function pickLots(c,outlet,product,quantity,{reserveLine=null,batchId=null,allowExpired=false}={}){
  // Caller locks/updates the product balance first. All stock mutations follow this order.
  const lots=(await c.query(`SELECT * FROM stock_lots WHERE outlet_id=$1 AND product_id=$2 AND qty_milli>reserved_milli
    AND ($3::uuid IS NULL OR batch_id=$3) ${allowExpired?'':"AND (expires_on IS NULL OR expires_on>=(clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date)"}
    ORDER BY expires_on NULLS LAST,created_at,id FOR UPDATE`,[outlet,product,batchId])).rows;
  let left=quantity;const allocations=[];
  for(const lot of lots){
    const qty=Math.min(left,Number(lot.qty_milli)-Number(lot.reserved_milli));if(!qty)continue;
    if(reserveLine){await c.query('UPDATE stock_lots SET reserved_milli=reserved_milli+$2 WHERE id=$1',[lot.id,qty]);await c.query('INSERT INTO line_lots(line_id,lot_id,qty_milli) VALUES($1,$2,$3)',[reserveLine,lot.id,qty]);}
    else await c.query('UPDATE stock_lots SET qty_milli=qty_milli-$2 WHERE id=$1',[lot.id,qty]);
    allocations.push({batchId:lot.batch_id,expiresOn:lot.expires_on,qtyMilli:qty});left-=qty;if(!left)break;
  }
  need(!left,'Insufficient eligible batch stock; expired stock cannot be sold or dispatched',409);return allocations;
}
export async function settleLots(c,lineId,consume){
  const lots=(await c.query('SELECT * FROM line_lots WHERE line_id=$1 ORDER BY lot_id',[lineId])).rows;
  for(const lot of lots){
    if(consume){const valid=(await c.query("SELECT expires_on IS NULL OR expires_on>=(clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date AS ok FROM stock_lots WHERE id=$1",[lot.lot_id])).rows[0];need(valid?.ok,'Reserved batch has expired; Finance must cancel the invoice',409);}
    await c.query(`UPDATE stock_lots SET reserved_milli=reserved_milli-$2${consume?',qty_milli=qty_milli-$2':''} WHERE id=$1`,[lot.lot_id,lot.qty_milli]);
  }
  await c.query('DELETE FROM line_lots WHERE line_id=$1',[lineId]);
}
export async function acceptLots(c,transfer,quantity){
  const allocations=(await c.query('SELECT * FROM transfer_lots WHERE transfer_id=$1 AND received_milli<qty_milli ORDER BY expires_on NULLS LAST,id FOR UPDATE',[transfer.id])).rows;
  let left=quantity;
  for(const a of allocations){
    const qty=Math.min(left,Number(a.qty_milli)-Number(a.received_milli));if(!qty)continue;
    await c.query('UPDATE transfer_lots SET received_milli=received_milli+$2 WHERE id=$1',[a.id,qty]);
    await c.query(`INSERT INTO stock_lots(outlet_id,product_id,batch_id,expires_on,source_key,qty_milli) VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(source_key) DO UPDATE SET qty_milli=stock_lots.qty_milli+EXCLUDED.qty_milli`,[transfer.to_outlet,transfer.product_id,a.batch_id,a.expires_on,`transfer:${a.id}`,qty]);
    left-=qty;if(!left)break;
  }
  need(!left,'Transfer batch quantities do not reconcile',409);
}
