// Custom cake price list and album (R17): flavours priced per kg with their own eggless rate, add-ons charged fixed,
// per kg of cake or at a price agreed when ordering, design pictures, and the photos and voice notes taken with an order.
import { authorize, identifier as id, requireValue as need, whole, text } from './security.js';
import { audit, customerMobile } from './service.js';
const one=async(c,q,p=[])=>(await c.query(q,p)).rows[0];

export async function cakeCatalogue(c,all=false){
  const products=(await c.query(`SELECT id,name,cake_role,rate_cents,eggless_rate_cents,addon_charge,unit,tax_bps,price_includes_tax,active FROM products
    WHERE cake_role IS NOT NULL ${all?'':'AND active'} ORDER BY cake_role,name`)).rows;
  const designs=(await c.query(`SELECT id,name,category,media_id,active FROM cake_designs ${all?'':'WHERE active'} ORDER BY category,sort,name`)).rows;
  return {flavours:products.filter(p=>p.cake_role==='flavour'),addons:products.filter(p=>p.cake_role==='addon'),designs};
}

// The owner adds or changes a flavour or an add-on. Its unit follows from what it is: flavours and per-kg add-ons are per kg.
export async function saveCakeItem(c,u,b,rid){
  await authorize(c,u,null,'admin');
  need(['flavour','addon'].includes(b.role),'Choose flavour or add-on');
  const charge=b.role==='addon'?b.charge:null;
  need(b.role==='flavour'||['fixed','per_kg','at_order'].includes(charge),'Choose how the add-on is charged');
  const rate=charge==='at_order'?0:whole(b.rateCents,'Price',{min:1}),eggless=b.role==='flavour'?whole(b.egglessRateCents,'Eggless price',{min:1}):null;
  const taxBps=whole(b.taxBps??0,'GST',{max:10000}),unit=b.role==='flavour'||charge==='per_kg'?'kg':'each';
  if(b.id){
    const p=await one(c,'SELECT * FROM products WHERE id=$1 AND cake_role=$2',[id(b.id),b.role]);need(p,'Price list item not found',404);
    need(p.unit===unit,'Make a new add-on to change how it is charged');
    const saved=await one(c,`UPDATE products SET name=$2,rate_cents=$3,eggless_rate_cents=$4,tax_bps=$5,active=$6,addon_charge=$7 WHERE id=$1 RETURNING *`,
      [p.id,text(b.name,'Name',80),rate,eggless,taxBps,b.active!==false,charge]);
    await audit(c,u,null,'cake.item.updated',p.id,{role:b.role},rid);return saved;
  }
  const saved=await one(c,`INSERT INTO products(name,rate_cents,tax_bps,unit,track_stock,cake_role,eggless_rate_cents,addon_charge) VALUES($1,$2,$3,$4,false,$5,$6,$7) RETURNING *`,
    [text(b.name,'Name',80),rate,taxBps,unit,b.role,eggless,charge]);
  if(b.priceIncludesTax===true)await c.query('UPDATE products SET price_includes_tax=true WHERE id=$1',[saved.id]);
  await audit(c,u,null,'cake.item.created',saved.id,{role:b.role},rid);return saved;
}

export async function saveCakeDesign(c,u,b,rid){
  await authorize(c,u,null,'admin');
  if(b.id){const d=await one(c,'UPDATE cake_designs SET name=$2,category=$3,active=$4 WHERE id=$1 RETURNING *',[id(b.id),text(b.name,'Design name',80),String(b.category||'').trim().slice(0,40),b.active!==false]);need(d,'Design not found',404);return d;}
  const media=await one(c,"SELECT id FROM cake_media WHERE id=$1 AND kind='design'",[id(b.mediaId)]);need(media,'Upload the design picture first');
  const d=await one(c,'INSERT INTO cake_designs(name,category,media_id,created_by) VALUES($1,$2,$3,$4) RETURNING *',[text(b.name,'Design name',80),String(b.category||'').trim().slice(0,40),media.id,u.id]);
  await audit(c,u,null,'cake.design.created',d.id,{},rid);return d;
}

// Pictures and voice notes are checked by their first bytes, not by the name the browser gives them.
const SIGNATURES=[['image/jpeg',b=>b[0]===0xff&&b[1]===0xd8&&b[2]===0xff],['image/png',b=>b.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))],
  ['image/webp',b=>b.subarray(0,4).toString('latin1')==='RIFF'&&b.subarray(8,12).toString('latin1')==='WEBP'],
  ['audio/webm',b=>b[0]===0x1a&&b[1]===0x45&&b[2]===0xdf&&b[3]===0xa3],['audio/ogg',b=>b.subarray(0,4).toString('latin1')==='OggS'],
  ['audio/wav',b=>b.subarray(0,4).toString('latin1')==='RIFF'&&b.subarray(8,12).toString('latin1')==='WAVE'],['audio/mp4',b=>b.subarray(4,8).toString('latin1')==='ftyp'],
  ['audio/mpeg',b=>b.subarray(0,3).toString('latin1')==='ID3'||b[0]===0xff&&(b[1]&0xe0)===0xe0]];
export const MEDIA_LIMIT=3*1024*1024;
export async function saveMedia(c,u,kind,outletId,bytes){
  need(['design','photo','voice'].includes(kind),'Unknown upload');
  if(kind==='design')await authorize(c,u,null,'admin');else await authorize(c,u,id(outletId),'biller');
  need(Buffer.isBuffer(bytes)&&bytes.length>0,'The file is empty');need(bytes.length<=MEDIA_LIMIT,'The file is larger than 3 MB');
  const mime=SIGNATURES.find(([type,test])=>(kind==='voice')===type.startsWith('audio/')&&test(bytes))?.[0];
  need(mime,kind==='voice'?'Upload a voice recording (WebM, Ogg, MP4, MP3 or WAV)':'Upload a JPEG, PNG or WebP picture');
  return one(c,'INSERT INTO cake_media(kind,mime,bytes,size,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id,kind,mime,size',[kind,mime,bytes,bytes.length,u.id]);
}
export async function readMedia(c,mediaId){return one(c,'SELECT mime,bytes FROM cake_media WHERE id=$1',[id(mediaId)]);}

// What the cake form may store about the order. The kitchen's deadline is always an hour before the handover (R18).
export async function cakeDetails(c,b){
  const d=b.details||{};need(typeof d==='object'&&!Array.isArray(d),'Cake details must be an object');
  const keys=['instructions','flavour','shape','icing','cakeMessage','deliveryTime','designId','photos','voice','delivery','recipient'];
  need(Object.keys(d).every(k=>keys.includes(k)),'Unsupported cake detail');
  const out={};
  for(const k of ['instructions','flavour','shape','icing','cakeMessage']) if(d[k]!==undefined&&d[k]!==''){need(typeof d[k]==='string'&&d[k].length<=2000,'Cake detail must be text of at most 2000 characters');out[k]=d[k];}
  need(typeof d.deliveryTime==='string'&&/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(d.deliveryTime),'Enter the handover time');out.deliveryTime=d.deliveryTime;
  const [y,m,day]=b.deliveryDate.split('-').map(Number),[h,min]=d.deliveryTime.split(':').map(Number),by=new Date(Date.UTC(y,m-1,day,h,min)-3600_000);
  out.kitchenBy=by.toISOString().slice(0,16).replace('T',' ');
  if(d.designId){const design=await one(c,'SELECT id,name,media_id FROM cake_designs WHERE id=$1 AND active',[id(d.designId)]);need(design,'That design is no longer in the album');out.design={id:design.id,name:design.name,mediaId:design.media_id};}
  const media=async(list,kind,max)=>{need(Array.isArray(list)&&list.length<=max,`At most ${max} ${kind==='voice'?'voice notes':'photos'}`);
    const ids=list.map(x=>id(kind==='voice'?x?.id:x));const found=(await c.query('SELECT id FROM cake_media WHERE id=ANY($1::uuid[]) AND kind=$2',[ids,kind])).rows.length;need(found===new Set(ids).size,'An upload is missing; add it again');return ids;};
  if(d.photos!==undefined&&d.photos.length)out.photos=await media(d.photos,'photo',3);
  if(d.voice!==undefined&&d.voice.length){const ids=await media(d.voice,'voice',3);out.voice=ids.map((v,i)=>({id:v,secs:Math.min(600,Math.max(0,Math.round(Number(d.voice[i].secs)||0)))}));}
  if(d.delivery?.mode==='delivery'){out.delivery={mode:'delivery',address:text(d.delivery.address,'Delivery address',500)};if(d.delivery.note)out.delivery.note=String(d.delivery.note).slice(0,300);}
  if(d.recipient&&(d.recipient.name||d.recipient.mobile)){out.recipient={name:text(d.recipient.name,"Recipient's name",80)};const mobile=customerMobile(d.recipient.mobile);if(mobile)out.recipient.mobile=mobile;}
  return out;
}

// The kitchen sees how to make the cake and when it is due, never prices, phone numbers or the address.
export function kitchenView(d={}){
  const out={};for(const k of ['instructions','flavour','shape','icing','cakeMessage','deliveryTime','kitchenBy','design','photos','voice'])if(d[k]!==undefined)out[k]=d[k];
  if(d.delivery?.mode==='delivery')out.delivery={mode:'delivery'};return out;
}
