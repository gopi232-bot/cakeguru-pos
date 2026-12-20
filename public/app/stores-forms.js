// Stores and purchasing: the forms.
import { api } from './api.js';
import { $, $$, S, esc, fail, fmtDateTime, money, round2, toast, todayStr } from './basics.js';
import { PAY_NAME } from './bill-extras.js';
import { confirmBox, modal } from './dialogs.js';
import { fmtQty } from './item-pickers.js';
import { UNITS, buyLines, matLines, r3c } from './stores.js';

// The forms the tabs open: a material, its upload, a stock entry, a recipe, a bill and a supplier payment.
export function storeForms({ canBuy, canPay, mats, sups, go, supOpts }) {
  const supOptions = (sel, blank) =>
    `${blank ? `<option value="">${blank}</option>` : ''}${sups
      .filter(s => s.active || s.id === sel)
      .map(s => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)}${s.confirmed ? '' : ' (new)'}</option>`)
      .join('')}`;
  const editMaterial = mt => {
    const unitOpts = sel => [...new Set([...UNITS, sel])].map(u => `<option ${u === sel ? 'selected' : ''}>${esc(u)}</option>`).join('');
    const m = modal({
      title: mt ? mt.name : 'New raw material',
      wide: true,
      body: `<div class="form"><label class="field">Type<select id="mt-kind" ${mt?.locked ? 'disabled' : ''}><option value="raw">Raw material (bought)</option><option value="semi" ${mt?.kind === 'semi' ? 'selected' : ''}>Semi-finished (made here)</option></select></label>
        <label class="field" data-raw>Brand *<input id="mt-brand" maxlength="40" placeholder="No brand, for loose items" value="${esc(mt?.brand || '')}"></label>
        <label class="field">Item name *<input id="mt-name" maxlength="80" value="${esc(mt?.item || mt?.name || '')}"></label>
        <label class="field">Category *<input id="mt-cat" maxlength="60" list="mt-cats" value="${esc(mt?.category || '')}"><datalist id="mt-cats">${[...new Set(mats.map(x => x.category).filter(Boolean))].map(c => `<option>${esc(c)}</option>`).join('')}</datalist></label>
        <label class="field">Stock unit *<select id="mt-unit" ${mt?.locked ? 'disabled' : ''}>${unitOpts(mt?.unit || 'kg')}</select>${mt?.locked ? '<span class="small muted">Locked, because it has stock entries</span>' : ''}</label>
        <label class="field" data-raw>Purchase unit *<select id="mt-punit">${unitOpts(mt?.purchase_unit || mt?.unit || 'kg')}</select></label>
        <label class="field" data-raw>Stock units in one purchase unit *<input id="mt-factor" type="number" min="0" step="any" value="${esc(mt?.units_per_purchase ?? 1)}"></label>
        <label class="field" data-raw>Approved supplier 1 *<select id="mt-s1">${supOptions(mt?.supplier1_id, 'Choose…')}</select></label>
        <label class="field" data-raw>Approved supplier 2<select id="mt-s2">${supOptions(mt?.supplier2_id, 'None')}</select></label>
        <label class="field">Minimum stock level *<input id="mt-min" type="number" min="0" step="any" value="${esc(mt?.min_level ?? '')}"></label>
        <label class="field" data-raw>Danger level *<input id="mt-danger" type="number" min="0" step="any" value="${esc(mt?.danger_level ?? '')}"></label>
        <label class="field">GST % on purchase<input id="mt-gst" type="number" min="0" max="40" step="0.01" value="${esc(mt?.gst_rate ?? '')}"></label>
        <label class="field">HSN<input id="mt-hsn" maxlength="8" value="${esc(mt?.hsn || '')}"></label>
        ${
          mt
            ? `<div class="field"><span>Average price</span><strong>${money(mt.cost)} per ${esc(mt.unit)}</strong><span class="small muted">Calculated from bills</span></div><label class="check"><input type="checkbox" id="mt-on" ${mt.active ? 'checked' : ''}> In use</label>`
            : `<label class="field">Opening stock (in stock units)<input id="mt-open" type="number" min="0" step="any"></label>
        <label class="field">Opening price per stock unit<input id="mt-cost" type="number" min="0" step="any"></label>`
        }</div>
        ${mt ? '<h3 style="margin-top:12px">Recent movements</h3><div id="mt-moves" class="small muted">Loading…</div>' : ''}`,
      foot: `<button class="btn" data-close>${canBuy ? 'Cancel' : 'Close'}</button>${canBuy ? '<button class="btn primary" id="mt-save">Save</button>' : ''}`,
    });
    const syncKind = () =>
      $$('[data-raw]', m.el).forEach(x => {
        x.style.display = $('#mt-kind', m.el).value === 'semi' ? 'none' : '';
      });
    $('#mt-kind', m.el).onchange = syncKind;
    syncKind();
    if (mt)
      api(`/inv/materials/${mt.id}/moves`)
        .then(ms => {
          $('#mt-moves', m.el).innerHTML = ms.length
            ? `<table><tbody>${ms
                .slice(0, 40)
                .map(
                  x =>
                    `<tr><td>${esc(fmtDateTime(x.created_at))}</td><td>${esc(x.kind.replace('_', ' '))}</td><td class="num">${x.qty > 0 ? '+' : ''}${fmtQty(x.qty)}</td><td>${esc(x.note || '')}</td><td>${esc(x.created_by || '')}</td></tr>`,
                )
                .join('')}</tbody></table>`
            : 'None yet';
        })
        .catch(() => {});
    if (canBuy)
      $('#mt-save', m.el).onclick = async () => {
        const val = id => $(id, m.el).value;
        const b = {
          kind: val('#mt-kind'),
          brand: val('#mt-brand'),
          item: val('#mt-name'),
          category: val('#mt-cat'),
          unit: val('#mt-unit'),
          purchase_unit: val('#mt-punit'),
          units_per_purchase: val('#mt-factor'),
          supplier1_id: Number(val('#mt-s1')) || null,
          supplier2_id: Number(val('#mt-s2')) || null,
          min_level: val('#mt-min'),
          danger_level: val('#mt-danger'),
          gst_rate: val('#mt-gst') === '' ? null : Number(val('#mt-gst')),
          hsn: val('#mt-hsn'),
          ...(mt ? { active: $('#mt-on', m.el).checked } : { opening: Number(val('#mt-open')) || 0, cost: Number(val('#mt-cost')) || 0 }),
        };
        try {
          await api(mt ? `/inv/materials/${mt.id}` : '/inv/materials', { method: mt ? 'PUT' : 'POST', body: b });
          m.close();
          toast('Saved');
          go();
        } catch (e) {
          fail(e);
        }
      };
  };
  // R65: upload, preview, then confirm. Nothing saves before the confirm.
  const uploadMaterials = () => {
    const m = modal({
      title: 'Upload raw materials from Excel',
      wide: true,
      body: `<p class="small muted">Use the downloaded format and keep its column headers. An upload never changes the stock or average price of an existing item.</p>
        <label class="field full">Excel file (.xlsx)<input id="xl-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label><div id="xl-preview"></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="xl-go" disabled>Confirm upload</button>',
    });
    let file = null;
    const names = (list, more) =>
      list
        .slice(0, 8)
        .map(x => esc(x.name || x))
        .join(', ') +
      (list.length > 8 ? ` and ${list.length - 8} more` : '') +
      (more || '');
    $('#xl-file', m.el).onchange = async e => {
      const f = e.target.files[0];
      file = null;
      $('#xl-go', m.el).disabled = true;
      $('#xl-preview', m.el).innerHTML = '';
      if (!f) return;
      const data = await new Promise((ok, no) => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result).split(',')[1] || '');
        r.onerror = () => no(new Error('That file could not be opened'));
        r.readAsDataURL(f);
      }).catch(fail);
      if (!data) return;
      try {
        const p = await api('/inv/materials/import/preview', { method: 'POST', body: { file: data } });
        $('#xl-preview', m.el).innerHTML =
          `<div class="grid g4" style="margin:10px 0"><div class="card kpi"><div class="v">${p.added.length}</div><div class="l">New items</div></div><div class="card kpi"><div class="v">${p.changed.length}</div><div class="l">Changed items</div></div>
            <div class="card kpi"><div class="v">${p.unchanged}</div><div class="l">Unchanged</div></div><div class="card kpi"><div class="v ${p.errors.length ? 'bad' : ''}">${p.errors.length}</div><div class="l">Errors</div></div></div>
          ${p.added.length ? `<p class="small"><strong>New:</strong> ${names(p.added)}</p>` : ''}${p.changed.length ? `<p class="small"><strong>Changed:</strong> ${names(p.changed)}</p>` : ''}
          ${p.new_suppliers.length ? `<p class="small"><strong>New suppliers, for the owner to confirm:</strong> ${names(p.new_suppliers)}</p>` : ''}
          ${
            p.errors.length
              ? `<p class="bad small">Fix these in the file and upload it again. Nothing has been saved.</p><div class="table-wrap"><table class="small"><thead><tr><th>Excel row</th><th>Item</th><th>Problem</th></tr></thead><tbody>${p.errors
                  .slice(0, 200)
                  .map(x => `<tr><td>${x.row}</td><td>${esc(x.item || '')}</td><td>${esc(x.message)}</td></tr>`)
                  .join('')}</tbody></table></div>`
              : ''
          }`;
        if (!p.errors.length && (p.added.length || p.changed.length)) {
          file = data;
          $('#xl-go', m.el).disabled = false;
        }
      } catch (er) {
        fail(er);
      }
    };
    $('#xl-go', m.el).onclick = async () => {
      try {
        const r = await api('/inv/materials/import/confirm', { method: 'POST', body: { file } });
        m.close();
        toast(`Saved: ${r.added.length} new, ${r.changed.length} changed`);
        go();
      } catch (e) {
        fail(e);
      }
    };
  };
  const stockEntryModal = kind => {
    const NAME = { count: ['Stock count', 'Counted'], waste: ['Wastage', 'Wasted'], adjust: ['Adjustment', '+ / − qty'] };
    const m = modal({
      title: NAME[kind][0],
      wide: true,
      body: `${kind === 'count' ? '<p class="small muted">Enter what is actually there. The difference from the system goes to the variance report.</p>' : ''}<div id="se-lines"></div>
        <label class="field full">${kind === 'count' ? 'Note' : 'Reason *'}<input id="se-note" maxlength="200" placeholder="${kind === 'waste' ? 'e.g. Spoilt, expired' : ''}"></label>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="se-go">Save</button>',
    });
    const read = matLines($('#se-lines', m.el), mats, [['qty', NAME[kind][1], kind === 'adjust' ? 'min="-99999"' : '']]);
    $('#se-go', m.el).onclick = async () => {
      const note = $('#se-note', m.el).value.trim(),
        entries = read().map(r => ({ ...r, kind, note }));
      if (!entries.length) return toast('Add at least one material', true);
      try {
        await api('/inv/stock/bulk', { method: 'POST', body: { entries } });
        m.close();
        toast('Saved');
        go();
      } catch (e) {
        fail(e);
      }
    };
  };
  const recipeModal = (r, forSemi = false) => {
    const prods = S.products.filter(p => p.kind !== 'bundle');
    const semis = mats.filter(x => x.kind === 'semi');
    const isSemi = r ? !!r.material_id : forSemi;
    const m = modal({
      title: r ? `Recipe · ${r.product || r.material}` : isSemi ? 'Recipe for a semi-finished material' : 'Recipe for an item',
      wide: true,
      body: `<div class="form">${
        isSemi
          ? `<label class="field">Makes<select id="rc-target" ${r ? 'disabled' : ''}>${semis.map(x => `<option value="${x.id}" ${x.id === r?.material_id ? 'selected' : ''}>${esc(x.name)} (${esc(x.unit)})</option>`).join('')}</select></label>`
          : `<label class="field">Item<select id="rc-target" ${r ? 'disabled' : ''}>${prods.map(p => `<option value="${p.id}" ${p.id === r?.product_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>`
      }
        <label class="field">One batch makes<input id="rc-yield" type="number" min="0.001" step="any" value="${esc(r?.yield_qty ?? 1)}"></label>
        <label class="field full">Notes<input id="rc-notes" maxlength="300" value="${esc(r?.notes || '')}"></label></div>
        <h3>Materials for one batch</h3><div id="rc-lines"></div>
        <p class="small muted">${isSemi ? 'Making it (Stock → Make) uses these and adds to its stock.' : 'Made-to-order items use these when sold; stocked items when you record baking.'}</p>`,
      foot: `${r ? '<button class="btn danger" id="rc-del">Delete</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="rc-save">Save</button>`,
    });
    const read = matLines(
      $('#rc-lines', m.el),
      mats.filter(x => !isSemi || x.id !== r?.material_id),
      [['qty', 'Qty']],
      r?.items || [],
    );
    $('#rc-save', m.el).onclick = async () => {
      const target = Number($('#rc-target', m.el).value);
      try {
        await api('/inv/recipes', {
          method: 'PUT',
          body: {
            [isSemi ? 'material_id' : 'product_id']: target,
            yield_qty: Number($('#rc-yield', m.el).value),
            notes: $('#rc-notes', m.el).value,
            items: read(),
          },
        });
        m.close();
        toast('Recipe saved');
        go();
      } catch (e) {
        fail(e);
      }
    };
    $('#rc-del', m.el)?.addEventListener('click', async () => {
      if (!(await confirmBox('Delete this recipe?', 'Delete', true))) return;
      try {
        await api(`/inv/recipes/${r.id}`, { method: 'DELETE' });
        m.close();
        go();
      } catch (e) {
        fail(e);
      }
    });
  };
  const PAY_ON_SPOT = sup => (canPay ? ['cash', 'upi', 'bank', 'cheque', 'card', 'other', 'petty'] : sup?.is_local ? ['cash', 'petty'] : []);
  const purchaseModal = po => {
    const m = modal({
      title: po ? `Receive PO-${po.id} · ${po.supplier}` : 'Purchase bill',
      xl: true,
      body: `<div class="form"><label class="field">Supplier *<select id="pu-sup" ${po ? 'disabled' : ''}>${supOpts(po?.supplier_id)}</select></label>
        <label class="field">Supplier's bill no.<input id="pu-no" maxlength="40"></label><label class="field">Bill date<input id="pu-date" type="date" value="${todayStr()}" max="${todayStr()}"></label>
        <label class="field">Pay by<input id="pu-due" type="date"></label></div>
        <div id="pu-rule" class="small" style="margin:8px 0"></div>
        <div id="pu-urgent" style="display:none"><label class="check"><input type="checkbox" id="pu-isurgent"> Urgent, no PO: the goods are at the door</label><label class="field full">Why is there no PO? *<input id="pu-why" maxlength="200"></label></div>
        ${po ? '' : '<button class="btn sm" id="pu-copy">Copy this supplier\'s last bill</button>'}
        <div id="pu-lines" style="margin-top:8px"></div>
        <div class="form" style="margin-top:10px"><label class="field">Cartage<input id="pu-cart" type="number" min="0" step="0.01" value="${po?.status === 'approved' && po.cartage ? po.cartage : ''}"></label>
          <div class="field"><span>Bill total&nbsp;</span><strong id="pu-total"></strong></div>
          <label class="field" data-spot>Paid now<input id="pu-paid" type="number" min="0" step="0.01" value="0"></label>
          <label class="field" data-spot>Paid by<select id="pu-pm"></select></label>
          <label class="field full">Notes<input id="pu-notes" maxlength="300"></label></div>
        <p class="small muted">The stock goes up and each item's average price is updated. Cash paid from the counter comes out of the drawer.</p>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="pu-go">Save bill</button>',
    });
    const supNow = () => sups.find(s => s.id === Number($('#pu-sup', m.el).value));
    const lineOf = i => {
      const left = r3c(i.qty - i.received_qty),
        pack = i.entered_unit && i.entered_unit === i.purchase_unit && i.purchase_unit !== i.unit;
      return pack
        ? { material_id: i.material_id, qty: r3c(left / i.units_per_purchase), rate: i.entered_rate, uom: 'purchase', tax_rate: i.tax_rate, ref_rate: i.rate }
        : { material_id: i.material_id, qty: left, rate: i.rate, uom: 'stock', tax_rate: i.tax_rate, ref_rate: i.rate };
    };
    const init = po ? po.items.filter(i => i.qty > i.received_qty).map(lineOf) : [];
    let lines = null;
    const sum = () => {
      $('#pu-total', m.el).textContent = money(lines.total() + (Number($('#pu-cart', m.el).value) || 0));
    };
    lines = buyLines($('#pu-lines', m.el), mats, {
      init,
      supplierId: () => supNow()?.id,
      onChange: () => {
        if ($('#pu-total', m.el) && lines) sum();
      },
    });
    sum();
    $('#pu-cart', m.el).oninput = sum;
    const paint = async () => {
      const s = supNow(),
        rule = $('#pu-rule', m.el),
        urgent = $('#pu-urgent', m.el),
        methods = PAY_ON_SPOT(s);
      $$('[data-spot]', m.el).forEach(x => {
        x.style.display = methods.length ? '' : 'none';
      });
      $('#pu-pm', m.el).innerHTML = methods.map(x => `<option value="${x}">${x === 'cash' ? 'Counter cash' : PAY_NAME[x]}</option>`).join('');
      urgent.style.display = 'none';
      if (po || !s) {
        rule.textContent = '';
        return;
      }
      lines.refresh();
      if (!s.needs_po) {
        rule.textContent = s.is_local
          ? 'Local market: no PO needed.'
          : s.is_daily
            ? 'Daily supplier: no PO needed.'
            : s.approved
              ? 'No PO needed.'
              : 'Not an approved supplier: no PO needed. It shows in the no-PO report.';
        return;
      }
      const open = (await api('/inv/pos?open=1')).filter(p => p.supplier_id === s.id && ['approved', 'partial'].includes(p.status));
      rule.innerHTML = `<strong>${esc(s.name)} is an approved supplier, so a PO is required.</strong> ${open.length ? `Receive against: ${open.map(p => `<button class="btn sm primary" data-frompo="${p.id}">PO-${p.id} · ${money(p.value)}</button>`).join(' ')}` : 'There is no open PO for this supplier.'}`;
      urgent.style.display = '';
      $$('[data-frompo]', rule).forEach(
        b =>
          (b.onclick = () => {
            m.close();
            purchaseModal(open.find(p => p.id === Number(b.dataset.frompo)));
          }),
      );
    };
    $('#pu-sup', m.el).onchange = paint;
    paint();
    $('#pu-copy', m.el)?.addEventListener('click', async () => {
      const s = supNow();
      try {
        const last = (await api(`/inv/suppliers/${s.id}`)).purchases.find(p => p.kind === 'purchase');
        if (!last) return toast('No earlier bill from this supplier', true);
        const b = await api(`/inv/purchases/${last.id}`);
        lines.setLines(
          b.items.map(i => {
            const pack = i.entered_unit && i.entered_unit === i.purchase_unit && i.purchase_unit !== i.unit;
            return {
              material_id: i.material_id,
              qty: pack ? i.entered_qty : i.qty,
              rate: pack ? i.entered_rate : i.rate,
              uom: pack ? 'purchase' : 'stock',
              tax_rate: i.tax_rate,
            };
          }),
        );
        sum();
      } catch (e) {
        fail(e);
      }
    });
    $('#pu-go', m.el).onclick = async () => {
      const paid = Number($('#pu-paid', m.el).value) || 0,
        s = supNow();
      if (!po && s?.needs_po && !$('#pu-isurgent', m.el).checked) return toast('Receive against a PO, or tick Urgent, no PO and say why', true);
      try {
        await api('/inv/purchases', {
          method: 'POST',
          body: {
            supplier_id: s.id,
            po_id: po?.id,
            bill_no: $('#pu-no', m.el).value,
            bill_date: $('#pu-date', m.el).value,
            cartage: Number($('#pu-cart', m.el).value) || 0,
            urgent_reason: $('#pu-isurgent', m.el).checked ? $('#pu-why', m.el).value : null,
            due_date: $('#pu-due', m.el).value || null,
            notes: $('#pu-notes', m.el).value,
            items: lines.read(),
            paid: paid > 0 ? { amount: paid, method: $('#pu-pm', m.el).value } : null,
          },
        });
        m.close();
        toast('Purchase saved');
        go();
      } catch (e) {
        fail(e);
      }
    };
  };
  const payModalSup = (sup, purchase) => {
    const m = modal({
      title: `Pay ${sup.name}`,
      body: `<p>${purchase ? `Bill ${esc(purchase.bill_no || `#${purchase.id}`)}: ${money(round2(purchase.total - purchase.paid))} unpaid.` : `Balance ${money(sup.balance)}.`}</p>
        <div class="form"><label class="field">Amount<input id="sp-amt" type="number" min="0.01" step="0.01" value="${purchase ? round2(purchase.total - purchase.paid) : Math.max(0, sup.balance)}"></label>
        <label class="field">Paid by<select id="sp-m">${['cash', 'upi', 'bank', 'cheque', 'card', 'other'].map(x => `<option value="${x}">${PAY_NAME[x]}</option>`).join('')}</select></label>
        <label class="field full">Reference<input id="sp-ref" maxlength="60" placeholder="UTR / cheque no."></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="sp-go">Pay</button>',
    });
    $('#sp-go', m.el).onclick = async () => {
      try {
        await api('/inv/supplier-payments', {
          method: 'POST',
          body: {
            supplier_id: sup.id,
            purchase_id: purchase?.id,
            amount: Number($('#sp-amt', m.el).value),
            method: $('#sp-m', m.el).value,
            ref: $('#sp-ref', m.el).value,
          },
        });
        m.close();
        toast('Payment saved');
        go();
      } catch (e) {
        fail(e);
      }
    };
  };
  return { editMaterial, uploadMaterials, stockEntryModal, recipeModal, purchaseModal, payModalSup };
}
