export const COLLECTION_MODES=[['Cash','Cash'],['Card','Card'],['Upi','UPI / PP'],['Due','Due'],['Cancel','Cancel Bill (reference only)']];
const round=n=>Math.round(n*100)/100;
export function collectionComparison(row){
 const lines=COLLECTION_MODES.map(([key,label])=>({key,label,pos:Number(row[`pos${key}`]||0),actual:Number(row[`actual${key}`]||0)})).map(r=>({...r,difference:round(r.actual-r.pos)}));
 const business=lines.filter(r=>r.key!=='Cancel');
 const pos=round(business.reduce((n,r)=>n+r.pos,0)),actual=round(business.reduce((n,r)=>n+r.actual,0));
 return {lines,pos,actual,difference:round(actual-pos)};
}
// Older entries never captured the per-mode POS figures. Display them as missing.
export function legacyCollectionComparison(row){
 const number=value=>typeof value==='number'&&Number.isFinite(value)?value:null;
 const fields={Cash:'cash',Card:'card',Upi:'upi',Due:'due'};
 const lines=COLLECTION_MODES.map(([key,label])=>({key,label,pos:null,actual:key==='Cancel'?null:number(row[fields[key]]),difference:null}));
 const pos=number(row.sales),modes=lines.filter(r=>r.key!=='Cancel');
 const actual=modes.every(r=>r.actual!==null)&&!row.platforms&&!row.complimentary?round(modes.reduce((n,r)=>n+r.actual,0)):null;
 return {lines,pos,actual,difference:pos!==null&&actual!==null?round(actual-pos):null};
}
export function normalizeCollection(row){
 for(const[key,label]of COLLECTION_MODES)for(const side of ['pos','actual']){
  const field=side+key,value=row[field];
  if(value==null||!['number','string'].includes(typeof value)||String(value).trim()===''||!Number.isFinite(Number(value))||Math.abs(Number(value))>100000000||key==='Cancel'&&Number(value)<0)throw Error(`Enter a valid ${side==='pos'?'POS':'Cashier'} amount for ${label}.`);
  row[field]=round(Number(value));
 }
 const comparison=collectionComparison(row);
 row.sales=comparison.pos;row.cash=row.actualCash;row.card=row.actualCard;row.upi=row.actualUpi;row.due=row.actualDue;
 row.platforms=0;row.complimentary=0;
 row.drawerCounted=row.counted!==''&&row.counted!==null&&row.counted!==undefined;
 if(!row.drawerCounted)row.counted=0;
 return row;
}
