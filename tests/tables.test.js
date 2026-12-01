// R76: the shared table tool's arithmetic and files. What it does on screen is checked in a browser walk.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAGE_SIZE, clampPage, csvCell, csvText, csvValue, fileSlug, pageButtons, pageCount, plainClass, rangeLabel, sortTableRows, sortEntryTableRows, pageEntryTableRows } from '../public/tables.js';

test('R76 a table shows ten rows to a page and says where you are', () => {
  assert.equal(PAGE_SIZE, 10);
  assert.equal(pageCount(0), 1);
  assert.equal(pageCount(10), 1);
  assert.equal(pageCount(11), 2);
  assert.equal(pageCount(50), 5);
  assert.equal(rangeLabel(1, 50), 'Showing 1–10 of 50');
  assert.equal(rangeLabel(2, 50), 'Showing 11–20 of 50');
  assert.equal(rangeLabel(6, 53), 'Showing 51–53 of 53');
  assert.equal(rangeLabel(1, 0), 'Showing 0 of 0');
});

test('R76 a filter that shrinks a table never leaves you on a page that no longer exists', () => {
  assert.equal(clampPage(5, 12), 2);
  assert.equal(clampPage(5, 0), 1);
  assert.equal(clampPage(0, 50), 1);
  assert.equal(clampPage(3, 50), 3);
});

test('R76 page numbers show in full when they fit and shorten when they do not', () => {
  assert.deepEqual(pageButtons(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(pageButtons(1, 7), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(pageButtons(1, 20), [1, 2, null, 20]);
  assert.deepEqual(pageButtons(10, 20), [1, null, 9, 10, 11, null, 20]);
  assert.deepEqual(pageButtons(20, 20), [1, null, 19, 20]);
});

test('R76 a CSV has plain numbers a spreadsheet can add, and cannot run a formula', () => {
  assert.equal(csvValue('₹1,200.50'), '1200.50');
  assert.equal(csvValue('₹1,20,000'), '120000');
  assert.equal(csvValue('−₹50'), '-50');
  assert.equal(csvValue('-5'), '-5');
  assert.equal(csvValue('12'), '12');
  assert.equal(csvValue('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvValue('+91 98765'), "'+91 98765");
  assert.equal(csvValue('@cmd'), "'@cmd");
  assert.equal(csvValue('26-27/GN/10/0001'), '26-27/GN/10/0001');
  assert.equal(csvCell('Say "hi", now'), '"Say ""hi"", now"');
  assert.equal(csvText([['A', 'B'], ['₹5', 'x']]), '﻿"A","B"\r\n"5","x"');
  assert.equal(fileSlug('Purchase orders', '2026-11-04'), 'Purchase_orders_2026-11-04');
  assert.equal(fileSlug('', '2026-11-04'), 'table_2026-11-04');
});

test('R76 printed documents stay as they are, and every staff and portal page loads the tool', () => {
  for (const c of ['doc-items', 'doc-totals', 'bill-items', 'bill-totals', 'signoff', 'deco-spec', 'count-table', 'layer-grid doc-items']) assert.ok(plainClass(c), c);
  for (const c of ['table', 'small', 'small standing', '']) assert.ok(!plainClass(c), c);
  const read = f => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  for (const f of ['app.js', 'portal.js']) assert.match(read(f), /import \{ initTables[^}]*\} from '\.?\/tables\.js'/, f);
  assert.match(read('sw.js'), /'\/tables\.js'/);
  for (const f of ['app.css', 'site.css']) assert.match(read(f), /\.tt-pop\b/, f);
});

test('R76 every table offers Print, Export PDF and Export CSV to anyone who can see it', () => {
  const read = f => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const tool = read('tables.js');
  for (const label of ['🖨 Print', '⬇ Export PDF', '⬇ Export CSV']) assert.ok(tool.includes(label), label);
  assert.doesNotMatch(tool, /canExport/);
  assert.doesNotMatch(read('app.js'), /rep\.export/);
});

test('R77 the search box sits above the bill in the centre, and the products on the right', () => {
  const read = f => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const app = read('app.js'), search = app.indexOf('id="pos-q"'), bill = app.indexOf('id="pos-cart"'), products = app.indexOf('class="pos-products"');
  assert.ok(search > 0 && bill > search, 'the search box comes before the bill');
  assert.ok(bill > 0 && products > bill, 'the bill comes before the products');
  assert.match(read('app.css'), /\.cart-lines \{[^}]*overflow-y: scroll/);
});

test('R80 an order with an advance prints an advance receipt, not a bill', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('function advanceReceiptHtml'), layout = app.slice(start, app.indexOf('function receiptHtml'));
  assert.ok(start > 0);
  for (const words of ['ADVANCE RECEIPT', 'Advance paid', 'NOT A TAX INVOICE', 'This is an estimate only. The final bill may vary based on the final weight.']) assert.ok(layout.includes(words), words);
  for (const words of ['Inv No', 'Amount Due', 'billSeal']) assert.ok(!layout.includes(words), words);
  assert.match(app, /function receiptHtml\(o\) \{\s+if \(isAdvanceReceipt\(o\)\) return advanceReceiptHtml\(o\);/);
});

test('R81 the Pax button only shows when a bakery has turned it on', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /S\.settings\.feature_bill_extras === '1' \? `<button[^`]*data-act="extras"/);
});

test('R81 with the time clock off, the side panel still opens the first screen', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /if \(featureOn\('timeclock'\)\) \$\('#ub-clock'\)\.onclick = myClock;/);
});

test('R85 the bake list screen has no custom cakes, deco tickets or layers', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const screen = app.slice(app.indexOf('views.production = async'), app.indexOf('function layerReportHtml'));
  for (const gone of ['Custom cakes (', 'pr-deco', 'pr-layers', 'cake-ticket', 'customer_name', 'message']) assert.ok(!screen.includes(gone), gone);
});


test('R76 column sorting compares rupees, percentages and natural names, with blanks last',()=>{
 const values=['₹1,20,000','₹950','₹2,000','−₹50','—',''];const table=values.map((v,id)=>({id,values:[v]}));
 assert.deepEqual(sortTableRows(table,0,'asc').map(r=>r.id),[3,1,2,0,4,5]);assert.deepEqual(sortTableRows(table,0,'desc').map(r=>r.id),[0,2,1,3,4,5]);
 const names=['Vendor 10','vendor 2','Alpha','Vendor 2'].map((v,id)=>({id,values:[v]}));assert.deepEqual(sortTableRows(names,0).map(r=>r.id),[2,1,3,0]);assert.deepEqual(names.map(r=>r.id),[0,1,2,3]);
 assert.deepEqual(sortTableRows(['12.5%','2%','100%'].map(v=>({values:[v]})),0).map(r=>r.values[0]),['2%','12.5%','100%']);
});
test('R76 sorting covers all pages and compares displayed dates chronologically',()=>{
 const dates=['1 Nov 2026','31 Oct 2026','2 Jan 2027','2026-10-01','Not set','05/11/2026'].map(v=>({values:[v]}));assert.deepEqual(sortTableRows(dates,0).map(r=>r.values[0]),['2026-10-01','31 Oct 2026','1 Nov 2026','05/11/2026','2 Jan 2027','Not set']);
 const rows=Array.from({length:23},(_,id)=>({id,values:[String(23-id)]}));const sorted=sortTableRows(rows,0);assert.equal(sorted.length,23);assert.equal(sorted[0].values[0],'1');assert.equal(sorted[10].values[0],'11');assert.equal(sorted.at(-1).values[0],'23');
});

test('R103 opening-balance sorting reads current edits and moves controls with their original account rows',()=>{
  const cell=(text,control=null,main=null)=>({colSpan:1,textContent:text,querySelector:selector=>
    selector==='input, select, textarea'?control:selector==='strong'&&main?{textContent:main}:null});
  const control=(name,value)=>({name,value});
  const row=(id,name,amount,date)=>({id,cells:[cell(name+' detail',null,name),cell('',control('balance-'+id,amount)),cell('',control('maturity-'+id,date))]});
  const first=row('1','Vendor 10','500','2026-11-10'),second=row('2','Vendor 2','-10','2026-11-01'),third=row('3','Alpha','0','');
  const body={rows:[first,second,third],appendChild(item){this.rows=this.rows.filter(row=>row!==item);this.rows.push(item);}};
  const table={tHead:{rows:[{cells:[{},{},{}]}]},tBodies:[body]};
  sortEntryTableRows(table,0,'asc');assert.deepEqual(body.rows.map(row=>row.id),['3','2','1']);
  sortEntryTableRows(table,1,'asc');assert.deepEqual(body.rows.map(row=>row.id),['2','3','1']);
  second.cells[1].querySelector('input, select, textarea').value='900';
  sortEntryTableRows(table,1,'desc');assert.deepEqual(body.rows.map(row=>row.id),['2','1','3']);
  assert.equal(body.rows[0],second);assert.equal(second.cells[1].querySelector('input, select, textarea').name,'balance-2');
  sortEntryTableRows(table,2,'desc');assert.deepEqual(body.rows.map(row=>row.id),['1','2','3']);
  assert.equal(second.cells[1].querySelector('input, select, textarea').value,'900');
});

test('R103 vendor opening pages show ten rows and retain edits when paging and sorting across all rows',()=>{
  const rows=Array.from({length:23},(_,id)=>{
    const input={name:'balance-'+id,value:String(id)};
    return{id,input,cells:[{colSpan:1,querySelector:()=>input}],classList:{toggle(name,hidden){this.hidden=hidden;}}};
  });
  const body={rows:[...rows],appendChild(row){this.rows=this.rows.filter(item=>item!==row);this.rows.push(row);}};
  const table={tHead:{rows:[{cells:[{}]}]},tBodies:[body]};
  const visible=()=>body.rows.filter(row=>!row.classList.hidden).map(row=>row.id);
  assert.deepEqual(pageEntryTableRows(table,1),{page:1,total:23});
  assert.deepEqual(visible(),[0,1,2,3,4,5,6,7,8,9]);
  pageEntryTableRows(table,2);assert.deepEqual(visible(),[10,11,12,13,14,15,16,17,18,19]);
  rows[17].input.value='999';
  pageEntryTableRows(table,1);pageEntryTableRows(table,2);
  assert.equal(rows[17].input.value,'999');
  sortEntryTableRows(table,0,'desc');pageEntryTableRows(table,1);
  assert.deepEqual(visible(),[17,22,21,20,19,18,16,15,14,13]);
  assert.equal(body.rows.length,23);
  assert.equal(body.rows[0].input.name,'balance-17');
  assert.deepEqual(pageEntryTableRows(table,9),{page:3,total:23});
  assert.equal(visible().length,3);
});
