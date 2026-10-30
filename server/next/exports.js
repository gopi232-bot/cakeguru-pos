import { authorize,identifier as id,requireValue as need } from './security.js';
import { report } from './operations.js';
import { audit } from './service.js';
export async function exportAccess(c,u,outlet){if(u.is_admin)await authorize(c,u,null,'admin');else await authorize(c,u,outlet,'finance');}
export async function requestExport(c,u,b,rid){
  const outlet=id(b.outletId);await exportAccess(c,u,outlet);await report(c,u,outlet,b.from,b.to);
  const pending=(await c.query("SELECT count(*) AS n FROM report_exports WHERE requested_by=$1 AND state='pending'",[u.id])).rows[0];need(Number(pending.n)<5,'Wait for existing exports before requesting more',429);
  const row=(await c.query('INSERT INTO report_exports(outlet_id,requested_by,from_day,to_day) VALUES($1,$2,$3,$4) RETURNING id,state',[outlet,u.id,b.from,b.to])).rows[0];
  await audit(c,u,outlet,'report.export_requested',row.id,{from:b.from,to:b.to},rid);return row;
}
export function csvCell(value){let str=String(value??'');if(/^[\s]*[=+\-@\t\r]/.test(str))str="'"+str;return '"'+str.replaceAll('"','""')+'"';}
export async function buildOneExport(db){return db.transaction(async c=>{
  const job=(await c.query("SELECT * FROM report_exports WHERE state='pending' ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED")).rows[0];if(!job)return false;
  await c.query('SAVEPOINT export_build');
  try{
    const user=(await c.query('SELECT id,is_admin,active FROM staff WHERE id=$1',[job.requested_by])).rows[0];await exportAccess(c,user,job.outlet_id);
    const rows=(await c.query(`SELECT i.number,i.issued_at,i.net_cents,i.tax_cents,i.total_cents,i.credit_cents,i.cancelled_at FROM invoices i JOIN orders o ON o.id=i.order_id WHERE o.outlet_id=$1
      AND i.issued_at>=($2::date::timestamp AT TIME ZONE 'Asia/Kolkata') AND i.issued_at<(($3::date+1)::timestamp AT TIME ZONE 'Asia/Kolkata') ORDER BY i.issued_at,i.id LIMIT 50001`,[job.outlet_id,job.from_day,job.to_day])).rows;
    need(rows.length<=50000,'Export exceeds 50,000 invoices; request a shorter period');
    const keys=['number','issued_at','net_cents','tax_cents','total_cents','credit_cents','cancelled_at'];
    const csv=[keys.map(csvCell).join(','),...rows.map(r=>keys.map(k=>csvCell(r[k] instanceof Date?r[k].toISOString():r[k])).join(','))].join('\r\n')+'\r\n';
    await c.query("UPDATE report_exports SET state='ready',csv=$2,completed_at=clock_timestamp() WHERE id=$1",[job.id,csv]);
  }catch(e){await c.query('ROLLBACK TO SAVEPOINT export_build');await c.query("UPDATE report_exports SET state='failed',error=$2,completed_at=clock_timestamp() WHERE id=$1",[job.id,e.status?e.message:'Export failed; contact administrator']);}
  return true;
});}
