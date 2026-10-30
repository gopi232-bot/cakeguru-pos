import PDFDocument from 'pdfkit';
import { requireValue as need,identifier as id } from './security.js';
const one=async(c,q,p=[])=>(await c.query(q,p)).rows[0];
const money=n=>`INR ${(Number(n||0)/100).toFixed(2)}`;
export async function orderDocument(c,orderId){
  const order=await one(c,'SELECT * FROM orders WHERE id=$1',[id(orderId)]);need(order,'Order not found',404);
  const lines=(await c.query('SELECT * FROM order_lines WHERE order_id=$1 ORDER BY id',[order.id])).rows;
  const invoice=await one(c,'SELECT * FROM invoices WHERE order_id=$1',[order.id]);
  const advance=await one(c,'SELECT * FROM advance_documents WHERE order_id=$1',[order.id]);
  const paid=await one(c,'SELECT COALESCE((SELECT sum(amount_cents) FROM receipts WHERE order_id=$1),0)-COALESCE((SELECT sum(amount_cents) FROM refunds WHERE order_id=$1),0) AS amount',[order.id]);
  return {order,lines,invoice,advance,paidCents:Number(paid.amount),organization:await one(c,'SELECT name FROM organization WHERE id=1'),outlet:await one(c,'SELECT name,code FROM outlets WHERE id=$1',[order.outlet_id])};
}
export async function renderOrderPdf(d,{fontPath=process.env.ORDER_DOCUMENT_FONT}={}){
  const textContent=JSON.stringify({customer:d.order.customer_label,details:d.order.details,products:d.lines.map(l=>l.name),organization:d.organization.name,outlet:d.outlet.name});
  need(fontPath||!/[\u0080-\uffff]/.test(textContent),'Configure a licensed Unicode font for order documents containing non-English text',409);
  const doc=new PDFDocument({size:'A4',margins:{top:48,left:48,right:48,bottom:65},bufferPages:true,info:{Title:'Cake Guru order form',Author:d.organization.name}}),chunks=[];
  const output=new Promise((resolve,reject)=>{doc.on('data',b=>chunks.push(b));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);});
  try{
    if(fontPath)doc.font(fontPath);else doc.font('Helvetica');
    doc.fillColor('#31201c').fontSize(22).text(d.organization.name);doc.fontSize(10).fillColor('#555555').text(`${d.outlet.name} (${d.outlet.code})`);doc.moveDown();
    doc.fillColor('#111111').fontSize(16).text(d.invoice?'Order form / final billing details':'Order form / advance receipt - estimate');doc.moveDown(.5);
    doc.fontSize(9).text(`Order reference: ${d.order.id}`);if(d.advance)doc.text(`Advance estimate number: ${d.advance.number}`);if(d.invoice)doc.text(`Final invoice: ${d.invoice.number}`);
    doc.moveDown().fontSize(11).text(`Customer: ${d.order.customer_label}`);if(d.order.delivery_date)doc.text(`Handover date: ${d.order.delivery_date}${d.order.details.deliveryTime?' at '+d.order.details.deliveryTime:''}`);if(d.order.preparation_date)doc.text(`Preparation date: ${d.order.preparation_date}`);doc.moveDown();
    const lines=d.invoice?.final_lines||d.lines;
    function heading(){const y=doc.y;doc.fillColor('#f0e9e5').rect(48,y,499,24).fill();doc.fillColor('#31201c').fontSize(10).text('Product',56,y+7,{width:270}).text('Quantity / kg',330,y+7,{width:90}).text('Amount',430,y+7,{width:105,align:'right'});doc.y=y+30;}
    heading();
    for(const line of lines){const height=Math.max(26,doc.heightOfString(line.name,{width:265})+12);if(doc.y+height>doc.page.height-85){doc.addPage();heading();}const y=doc.y;doc.fillColor('#222222').fontSize(10).text(line.name,56,y,{width:265}).text(`${Number(line.qty_milli)/1000} ${line.unit}`,330,y,{width:90}).text(money(line.total_cents),430,y,{width:105,align:'right'});doc.moveTo(48,y+height-6).lineTo(547,y+height-6).strokeColor('#ded8d4').stroke();doc.y=y+height;}
    doc.x=48;doc.moveDown();doc.fontSize(11).fillColor('#111111').text(`Estimated order value: ${money(d.order.estimated_cents)}`);
    if(d.advance)doc.text(`Advance requested: ${money(d.advance.amount_cents)}`);
    doc.text(`Net payments recorded: ${money(d.paidCents)}`);
    if(d.invoice){doc.text(`Final value: ${money(d.invoice.total_cents)}`);doc.text(`Finance credits: ${money(d.invoice.credit_cents)}`);doc.text(`Remaining payment: ${money(Number(d.invoice.total_cents)-Number(d.invoice.credit_cents)-d.paidCents)}`);}
    else doc.fontSize(10).text('This is an estimate. The actual bill will be generated based on the weight of the finished product at handover. Requested advance is not proof of payment.');
    doc.moveDown();const labels={flavour:'Flavour',shape:'Shape',icing:'Icing / finish',cakeMessage:'Message on cake',instructions:'Chef instructions'};
    for(const [key,label] of Object.entries(labels))if(d.order.details[key]){doc.fontSize(10).fillColor('#555555').text(label);doc.fillColor('#111111').text(d.order.details[key]);doc.moveDown(.5);}
    const range=doc.bufferedPageRange();for(let p=range.start;p<range.start+range.count;p++){doc.switchToPage(p);const margin=doc.page.margins.bottom;doc.page.margins.bottom=0;doc.fontSize(8).fillColor('#777777').text(`Cake Guru | Order form | Page ${p+1} of ${range.count}`,48,doc.page.height-35,{width:499,align:'center',lineBreak:false});doc.page.margins.bottom=margin;}
    doc.end();return await output;
  }catch(e){doc.destroy();throw e;}
}
