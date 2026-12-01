const headers=['Source','Date','Vendor','Employee code','Amount','Mode','Reference','Invoice','Category','Budget item','Description','Location','Paid now','Due date'];
const labels={purchase:'Purchase bills',payment:'Supplier payments',salaryPayment:'Salary payments',expenseBill:'Expense bills'};
export function mountBulkUpload(ctx){
  const {person,api,accept,render,notify,dialog,table,money,esc}=ctx;
  if(!['finance','purchase'].includes(person.role))return;
  const toolbar=document.querySelector('.topbar-right'),open=document.createElement('button');
  open.className='btn';open.type='button';open.textContent='Bulk upload';toolbar.prepend(open);
  open.onclick=()=>{
    let upload=null,preview=null,busy=false;
    const kinds=person.role==='purchase'?['purchase','payment']:['payment','salaryPayment','expenseBill'];
    dialog('Bulk upload',`<form id="bulk-upload-form"><div class="form-grid"><label class="field">Entry type<select name="kind" aria-label="Bulk entry type">${kinds.map(k=>`<option value="${k}">${labels[k]}</option>`).join('')}</select></label><label class="field">Excel or CSV file<input type="file" name="file" aria-label="Bulk upload file" accept=".xlsx,.csv" required></label></div><p>Use one entry type per file. Dates must be YYYY-MM-DD. Source must be a stable, unique file / sheet / row or voucher reference. Vendor names, employee codes and budget items must match existing records.</p><p>Purchase bills use Ingredients or Packaging and the existing vendor credit terms. Local Purchase creates its usual automatic payment. Other purchase payments need Owner review. Expense bills require an existing Budget item, Category, Paid now and Due date. Salary payments use employee codes and may create advances.</p><div class="help-strip">Preview saves nothing. Confirm imports only Ready rows; blocked and possible duplicate rows are skipped. Existing records and business rules remain unchanged.</div><div class="form-error" id="bulk-error" role="alert"></div><div class="dialog-actions"><button type="button" class="btn" id="bulk-format">Download CSV format</button><button type="submit" class="btn">Preview file</button></div></form><div id="bulk-preview"></div><div class="dialog-actions"><button class="btn" data-close>Close</button><button type="button" class="btn primary" id="bulk-confirm" hidden>Import ready rows</button></div>`);
    const form=document.querySelector('#bulk-upload-form'),confirm=document.querySelector('#bulk-confirm'),error=document.querySelector('#bulk-error');
    document.querySelector('#bulk-format').onclick=()=>{
      const url=URL.createObjectURL(new Blob(['\uFEFF'+headers.join(',')+'\r\n'],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');
      link.href=url;link.download=`Bulk_${form.elements.kind.value}.csv`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    };
    form.onchange=()=>{if(busy)return;upload=null;preview=null;confirm.hidden=true;document.querySelector('#bulk-preview').innerHTML='';};
    form.onsubmit=async event=>{
      event.preventDefault();if(busy)return;busy=true;confirm.hidden=true;error.textContent='';
      const submit=form.querySelector('[type=submit]');submit.disabled=true;
      try{
        const file=form.elements.file.files[0];if(!file||file.size>2*1024*1024)throw Error('Choose an Excel or CSV file up to 2 MB.');
        const encoded=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('Unable to read the file.'));reader.readAsDataURL(file);});
        upload={kind:form.elements.kind.value,filename:file.name,file:encoded};preview=await api('/bulk-upload',upload);
        const ready=preview.rows.filter(r=>r.status==='Ready');
        document.querySelector('#bulk-preview').innerHTML=`<div class="help-strip">${ready.length} ready · ${preview.rows.length-ready.length} skipped · Ready total ${money(ready.reduce((s,r)=>s+r.amount,0))}. Nothing saved yet.</div>${table('Bulk upload preview',['File row','Source','Date','Account','Amount','Status','Reason'],preview.rows.map(r=>[r.row,esc(r.source),esc(r.date),esc(r.account),money(r.amount),esc(r.status),esc(r.reason)]),{plain:true})}`;
        confirm.hidden=!ready.length;
      }catch(e){upload=null;preview=null;error.textContent=e.message;}finally{busy=false;submit.disabled=false;}
    };
    confirm.onclick=async()=>{
      if(busy||!upload||!preview)return;busy=true;confirm.disabled=true;error.textContent='';
      for(const control of form.elements)control.disabled=true;
      try{
        const result=await api('/bulk-upload',{...upload,confirm:true,revision:preview.revision,previewHash:preview.hash});
        accept(result);render();
        const receipt=result.receipt;upload=null;preview=null;confirm.hidden=true;
        document.querySelector('#bulk-preview').innerHTML=`<div class="help-strip" role="status">Upload complete: ${receipt.rows.length} added, ${receipt.skipped.length} skipped. Receipt ${esc(receipt.id)}.</div>${table('Import receipt',['Source','Date','Account','Amount'],receipt.rows.map(r=>[esc(r.source),esc(r.date),esc(r.account),money(r.amount)]),{plain:true})}${receipt.skipped.length?table('Skipped rows',['File row','Source','Reason'],receipt.skipped.map(r=>[r.row,esc(r.source),esc(r.reason)]),{plain:true}):''}`;
        notify(`Bulk upload saved: ${receipt.rows.length} records.`);
      }catch(e){error.textContent=e.message;confirm.hidden=true;upload=null;preview=null;}finally{busy=false;confirm.disabled=false;for(const control of form.elements)control.disabled=false;}
    };
  };
}
