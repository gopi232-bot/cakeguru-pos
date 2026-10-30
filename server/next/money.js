import { whole, requireValue } from './security.js';
export function priceLine(rateCents,qtyMilli,taxBps,inclusive=false) {
  whole(rateCents,'Rate');whole(qtyMilli,'Quantity',{min:1,max:1_000_000});whole(taxBps,'Tax basis points',{max:10000});
  const priced=(BigInt(rateCents)*BigInt(qtyMilli)+500n)/1000n;
  const divisor=10000n+BigInt(taxBps);
  const tax=inclusive?(priced*BigInt(taxBps)+divisor/2n)/divisor:(priced*BigInt(taxBps)+5000n)/10000n;
  const net=inclusive?priced-tax:priced;
  requireValue(net+tax<=1_000_000_000n,'Line value exceeds supported limit');
  return {net:Number(net),tax:Number(tax),total:Number(net+tax)};
}
