// npm run h2:import                         dry run: shows every change, writes nothing
// npm run h2:import -- --apply <fingerprint>  applies exactly the reviewed snapshot (owner account recorded as actor)
// Source: H2_SOURCE (default data/cakeguru.db, opened read-only). Mapping: H2_MAPPING (default scripts/h2-mapping.json).
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createDatabase } from '../server/next/database.js';
import { readSnapshot,dryRun,apply } from '../server/next/h2-import.js';

const source=process.env.H2_SOURCE||'data/cakeguru.db',config=JSON.parse(await readFile(process.env.H2_MAPPING||new URL('./h2-mapping.json',import.meta.url),'utf8'));
const args=process.argv.slice(2),applying=args[0]==='--apply',rupees=c=>'₹'+(Number(c)/100).toFixed(2);
const snapshot=readSnapshot(source),db=createDatabase();
try{
  await db.assertReady();
  if(!applying){
    const p=await dryRun(db,snapshot,config);
    console.log(`DRY RUN, nothing written. Source ${source}\nSnapshot fingerprint: ${p.fingerprint}\n`);
    console.log('Outlets:');for(const o of p.outlets)console.log(`  original ${o.legacyId} "${o.legacyName}" → workflow "${o.workflowName}" (${o.kind}) code ${o.fromCode}${o.fromCode!==o.toCode?` → ${o.toCode}`:''}${o.link?'':' (already linked)'}`);
    console.log('Supply:');for(const s of p.supply)console.log(`  ${s.shop} supplied by ${s.kitchen}${s.change?'':' (already set)'}`);
    console.log(`\nMenu: ${p.products.activeInOriginal} active in original → ${p.products.create.length} to create, ${p.products.already} already imported, ${p.products.excluded.length} duplicates left out`);
    for(const [cat,v] of Object.entries(p.products.byCategory).sort((a,b)=>b[1].count-a[1].count))console.log(`  ${cat}: ${v.count} items, prices total ${rupees(v.rateCents)}`);
    const rates={};for(const x of p.products.create)rates[`${x.taxBps/100}% ${x.priceIncludesTax?'incl.':'excl.'}`]=(rates[`${x.taxBps/100}% ${x.priceIncludesTax?'incl.':'excl.'}`]||0)+1;
    console.log('  GST:',Object.entries(rates).map(([k,n])=>`${k} ${n}`).join(' · '),'| zero-rated:',p.products.nilRated.join(', ')||'none');
    console.log('  Units:',p.products.create.filter(x=>x.unit==='kg').length,'per kg,',p.products.create.filter(x=>x.unit==='each').length,'per piece; with HSN',p.products.create.filter(x=>x.hsn).length);
    console.log(`\nEarlier transactions to archive read-only: ${p.archive.orders} orders ${rupees(p.archive.orderCents)}, ${p.archive.payments} payments ${rupees(p.archive.paymentCents)}`);
    if(p.warnings.length)console.log('\nWarnings:\n  '+p.warnings.join('\n  '));
    if(p.errors.length){console.log('\nERRORS (apply will refuse):\n  '+p.errors.join('\n  '));process.exitCode=1;}
    else console.log(`\nTo apply after a backup:\n  npm run h2:import -- --apply ${p.fingerprint}`);
  }else{
    const owner=(await db.pool.query("SELECT * FROM staff WHERE login='owner' AND is_admin AND active")).rows[0];if(!owner)throw new Error('No active workflow owner account');
    const result=await apply(db,owner,snapshot,config,args[1],randomUUID());
    console.log(result.repeated?'Already applied for this snapshot; nothing changed.':'Applied and reconciled.');console.log(JSON.stringify(result,null,2));
  }
}finally{await db.close();}
