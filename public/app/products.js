// Screen: Products.
import { api } from './api.js';
import { $, $$, S, esc, fail, fmtDate, money, toast, views } from './basics.js';
import { confirmBox, modal } from './dialogs.js';
import { readForm } from './payment.js';
import { expiryBadge, gstSelect } from './pos.js';
import { foodDot } from './shared.js';
import { stockDialog } from './stock.js';
import { invDownload } from './stores.js';

export let cakeTplId = null;
export const LIST_LABEL = { flavor: 'Sponge flavours', filling: 'Fillings', frosting: 'Frostings', decoration: 'Decorations' };
views.products = async main => {
  const [list, cfg, depts, seasons] = await Promise.all([api('/products?all=1'), api('/cake-config'), api('/departments'), api('/seasons')]);
  S.seasons = seasons;
  S.cake = cfg;
  S.departments = depts;
  S.allProducts = list;
  if (!cfg.templates.some(t => t.id === cakeTplId)) cakeTplId = cfg.templates[0]?.id ?? null;
  const tpl = cfg.templates.find(t => t.id === cakeTplId);
  main.innerHTML = `
    <div class="toolbar"><h1>Products</h1><span class="grow"></span><button class="btn" id="pd-format">⬇ Download format</button><button class="btn" id="pd-list">⬇ Download current menu</button><button class="btn" id="pd-up">⬆ Upload Excel</button><button class="btn" id="pd-newb">+ New bundle</button><button class="btn primary" id="pd-new">+ Add item</button></div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th class="num">Code</th><th>Product</th><th>Category</th><th class="num">Price</th><th>Wholesale</th><th class="num">Stock</th><th></th></tr></thead><tbody>
      ${list
        .map(
          p => `<tr class="${p.active ? '' : 'inactive'}" data-pid="${p.id}"><td class="num muted">${p.code ?? ''}</td><td class="click" data-edit>${foodDot(p)}<strong>${esc(p.name)}</strong>${p.kind === 'bundle' ? ' <span class="badge custom">Bundle</span>' : ''}${p.active ? '' : ' <span class="badge">Hidden</span>'}
        <div class="small muted">${p.variations?.length ? `${esc(p.variations.map(v => v.name).join(', '))} · ` : ''}${p.addons?.length ? `${p.addons.length} add-on${p.addons.length > 1 ? 's' : ''} · ` : ''}${p.kind === 'bundle' ? esc(MODE_LABEL[p.bundle?.price_mode] || '') : esc(deptNames(p.departments) || 'No department')}${p.lead_days ? ` · ${p.lead_days}d notice` : ''}${
          p.seasons?.length
            ? ` · 🗓 ${esc(
                p.seasons
                  .map(id => seasons.find(x => x.id === id)?.name)
                  .filter(Boolean)
                  .join(', '),
              )}`
            : ''
        }</div></td><td>${esc(p.category)}</td>
        <td class="num">${p.kind === 'bundle' && p.bundle?.price_mode !== 'fixed' ? '<span class="muted">by choice</span>' : `${p.variations?.length ? 'from ' : ''}${money(p.price)}`}</td><td class="small">${p.kind === 'bundle' ? '' : `${p.wholesale_only ? '<span class="badge">Only</span> ' : ''}${p.wholesale_min_qty > 1 || p.wholesale_increment > 1 ? `min ${p.wholesale_min_qty}, ×${p.wholesale_increment}` : ''}`}</td>
        <td class="num">${p.kind === 'bundle' ? '<span class="muted">from items</span>' : p.track_stock ? `<span class="${p.stock <= p.low_stock ? 'badge low' : ''}">${p.stock}</span> ${expiryBadge(p)}` : '<span class="muted">n/a</span>'}</td>
        <td class="right">${p.track_stock ? `<button class="btn sm" data-stock="-1">−</button> <button class="btn sm" data-stock="1">+</button> <button class="btn sm" data-stock="ask">Stock…</button>` : ''}</td></tr>`,
        )
        .join('')}
    </tbody></table></div>
    <div class="spacer"></div>
    <div class="card"><h2>Seasons</h2><p class="small muted">Products in a season can only be ordered for pickup inside its dates (e.g. Diwali boxes, Christmas plum cake). Tick seasons on each product.</p>
      <table class="small"><tbody>${
        seasons
          .map(
            x => `<tr data-sid2="${x.id}"><td><strong>${esc(x.name)}</strong></td><td>${esc(fmtDate(x.start_date))} – ${esc(fmtDate(x.end_date))}</td>
        <td class="muted">${list.filter(pp => pp.seasons?.includes(x.id)).length} products</td><td class="right"><button class="btn sm danger" data-sdel2>Remove</button></td></tr>`,
          )
          .join('') || '<tr><td class="muted">No seasons yet</td></tr>'
      }</tbody></table>
      <div class="row" style="margin-top:8px"><input id="se-name" placeholder="e.g. Raksha Bandhan 2027" class="grow"><input id="se-from" type="date"><input id="se-to" type="date"><button class="btn sm" id="se-add">Add season</button></div></div>
    <div class="spacer"></div>
    <div class="card"><h2>Departments</h2><p class="small muted">Who makes what. Production prints one list per department; a product can be in several.</p>
      <div class="chips">${depts
        .map(
          d => `<span class="chip dept-chip" data-did="${d.id}"><input class="dp-name" value="${esc(d.name)}" size="${Math.max(6, d.name.length)}">
        <button class="link small" data-dsave>Save</button> <button class="link small danger" data-ddel>Delete</button></span>`,
        )
        .join('')}</div>
      <div class="row" style="margin-top:8px"><input id="dep-new" placeholder="New department, e.g. Savoury"><button class="btn sm" id="dep-add">Add</button></div></div>
    <div class="spacer"></div>
    <div class="toolbar"><h1>Custom cakes</h1><span class="muted small grow">A template holds sizes; each size sets its price, servings and layers. Flavour and filling upcharges apply once per tier.</span></div>
    <div class="card">
      <div class="row"><div class="tabs">${cfg.templates.map(t => `<button class="tab ${t.id === cakeTplId ? 'active' : ''}" data-tpl="${t.id}">${esc(t.name)}</button>`).join('')}</div>
        <button class="btn sm" id="ct-newtpl">+ New template</button></div>
      ${
        tpl
          ? `<div class="spacer"></div>
      <div class="row"><label class="field">Template name<input id="ct-tname" value="${esc(tpl.name)}"></label>
        <label class="field">Days' notice<input id="ct-tlead" type="number" min="0" max="60" value="${tpl.lead_days || 0}" style="width:90px"></label>
        <label class="field">Made by<select id="ct-tdept"><option value="">— no department —</option>${depts.map(d => `<option value="${d.id}" ${d.id === tpl.department_id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>
        <label class="check"><input type="checkbox" id="ct-tiers" ${tpl.allow_tiers ? 'checked' : ''}> Allow stacked tiers</label>
        <label class="field">GST rate${gstSelect('', tpl.gst_rate, 'id="ct-tgst"')}</label>
        <label class="field">HSN<input id="ct-thsn" value="${esc(tpl.hsn || '')}" placeholder="${esc(S.settings.default_hsn || '1905')}" maxlength="8" style="width:90px"></label>
        <button class="btn sm" id="ct-tsave">Save template</button><button class="btn sm danger" id="ct-tdel">Delete template</button></div>
      <div class="spacer"></div>
      <div class="table-wrap"><table class="small"><thead><tr><th>Size</th><th class="num">Price</th><th class="num">Serves</th><th class="num">Layers</th><th class="num">Extra layer</th><th>Not offered</th><th></th></tr></thead><tbody>
        ${tpl.sizes
          .map(
            s => `<tr data-sid="${s.id}">
          <td><input class="sz-name" value="${esc(s.name)}"></td>
          <td class="num"><input class="sz-price" type="number" min="0" value="${s.price}" style="width:90px"></td>
          <td class="num"><input class="sz-serv" type="number" min="0" value="${s.servings ?? ''}" style="width:70px"></td>
          <td class="num"><input class="sz-layers" type="number" min="1" max="12" value="${s.layers}" style="width:60px"></td>
          <td class="num"><input class="sz-extra" type="number" min="0" value="${s.extra_layer_price ?? ''}" placeholder="not offered" style="width:100px"></td>
          <td><button class="btn sm" data-excl>${s.excluded.length ? `${s.excluded.length} item${s.excluded.length > 1 ? 's' : ''}` : 'All offered'}</button></td>
          <td class="right"><button class="btn sm" data-ssave>Save</button> <button class="btn sm danger" data-sdel>✕</button></td></tr>`,
          )
          .join('')}
        <tr><td><input id="nsz-name" placeholder="New size, e.g. 9 inch round"></td><td class="num"><input id="nsz-price" type="number" min="0" style="width:90px"></td>
          <td class="num"><input id="nsz-serv" type="number" min="0" style="width:70px"></td><td class="num"><input id="nsz-layers" type="number" min="1" max="12" value="3" style="width:60px"></td>
          <td class="num"><input id="nsz-extra" type="number" min="0" placeholder="not offered" style="width:100px"></td><td></td><td class="right"><button class="btn sm primary" id="nsz-add">Add size</button></td></tr>
      </tbody></table></div>`
          : '<div class="empty">Create a template to start selling custom cakes.</div>'
      }
    </div>
    <div class="spacer"></div>
    <div class="grid g2 sel-lists">${Object.entries(LIST_LABEL)
      .map(([key, label]) => {
        const rows = cfg.selections.filter(s => s.list === key);
        return `<div class="card"><h2>${label}</h2><table class="small"><tbody>${rows
          .map(
            (s, i) => `<tr data-selid="${s.id}" data-list="${key}">
          <td><input class="sl-name" value="${esc(s.name)}"></td><td><input class="sl-price" type="number" min="0" value="${s.price}" style="width:80px" title="Upcharge"></td>
          <td class="right nowrap"><button class="btn sm" data-move="-1" ${i === 0 ? 'disabled' : ''} title="Move up">↑</button><button class="btn sm" data-move="1" ${i === rows.length - 1 ? 'disabled' : ''} title="Move down">↓</button>
            <button class="btn sm" data-lsave>Save</button> <button class="btn sm danger" data-ldel>✕</button></td></tr>`,
          )
          .join('')}</tbody></table>
        <div class="row" style="margin-top:8px"><input class="grow" placeholder="Add to ${label.toLowerCase()}" data-newname="${key}"><input type="number" min="0" placeholder="Upcharge" style="width:90px" data-newprice="${key}"><button class="btn sm" data-ladd="${key}">Add</button></div>
      </div>`;
      })
      .join('')}</div>`;

  const go = () => views.products(main);
  main.onclick = async e => {
    const row = e.target.closest('tr[data-pid]');
    const p = row && list.find(x => x.id === Number(row.dataset.pid));
    const b = e.target.closest('button');
    try {
      if (b?.dataset.stock) {
        if (b.dataset.stock === 'ask') return stockDialog(p, go);
        const delta = Number(b.dataset.stock);
        await api(`/products/${p.id}/stock`, {
          method: 'POST',
          body: delta > 0 ? { kind: 'received', qty: 1 } : { kind: 'adjust', delta: -1, reason: 'Quick −1' },
        });
        return go();
      }
      if (e.target.closest('[data-edit]')) return p.kind === 'bundle' ? editBundle(p, go) : editProduct(p, go);
      if (!b) return;
      const dchip = b.closest('[data-did]');
      if (dchip && b.dataset.dsave !== undefined) {
        await api(`/departments/${dchip.dataset.did}`, { method: 'PUT', body: { name: $('.dp-name', dchip).value } });
        toast('Saved');
        return go();
      }
      if (dchip && b.dataset.ddel !== undefined) {
        if (!(await confirmBox(`Delete department “${$('.dp-name', dchip).value}”? Products just lose that tag.`, 'Delete', true))) return;
        await api(`/departments/${dchip.dataset.did}`, { method: 'DELETE' });
        return go();
      }
      if (b.id === 'dep-add') {
        await api('/departments', { method: 'POST', body: { name: $('#dep-new').value } });
        return go();
      }
      if (b.id === 'se-add') {
        await api('/seasons', { method: 'POST', body: { name: $('#se-name').value, start_date: $('#se-from').value, end_date: $('#se-to').value } });
        toast('Season added');
        return go();
      }
      if (b.dataset.sdel2 !== undefined) {
        if (!(await confirmBox('Remove this season? Its products become available all year.', 'Remove', true))) return;
        await api(`/seasons/${b.closest('[data-sid2]').dataset.sid2}`, { method: 'DELETE' });
        return go();
      }
      if (b.dataset.tpl) {
        cakeTplId = Number(b.dataset.tpl);
        return go();
      }
      if (b.id === 'ct-newtpl') {
        const name = prompt('Template name, e.g. "Heart cakes" or "Cupcakes":', '');
        if (!name?.trim()) return;
        cakeTplId = (await api('/cake-templates', { method: 'POST', body: { name, allow_tiers: false } })).id;
        return go();
      }
      if (b.id === 'ct-tsave') {
        await api(`/cake-templates/${tpl.id}`, {
          method: 'PUT',
          body: {
            name: $('#ct-tname').value,
            allow_tiers: $('#ct-tiers').checked,
            department_id: $('#ct-tdept').value,
            lead_days: $('#ct-tlead').value,
            gst_rate: $('#ct-tgst').value,
            hsn: $('#ct-thsn').value,
          },
        });
        toast('Template saved');
        return go();
      }
      if (b.id === 'ct-tdel') {
        if (!(await confirmBox(`Delete “${tpl.name}” and its ${tpl.sizes.length} sizes? Past orders keep their details.`, 'Delete', true))) return;
        await api(`/cake-templates/${tpl.id}`, { method: 'DELETE' });
        return go();
      }
      if (b.id === 'nsz-add') {
        await api('/cake-sizes', {
          method: 'POST',
          body: {
            template_id: tpl.id,
            name: $('#nsz-name').value,
            price: $('#nsz-price').value,
            servings: $('#nsz-serv').value,
            layers: $('#nsz-layers').value,
            extra_layer_price: $('#nsz-extra').value,
          },
        });
        return go();
      }
      const srow = b.closest('tr[data-sid]');
      if (srow) {
        const size = tpl.sizes.find(s => s.id === Number(srow.dataset.sid));
        if (b.dataset.ssave !== undefined) {
          await api(`/cake-sizes/${size.id}`, {
            method: 'PUT',
            body: {
              name: $('.sz-name', srow).value,
              price: $('.sz-price', srow).value,
              servings: $('.sz-serv', srow).value,
              layers: $('.sz-layers', srow).value,
              extra_layer_price: $('.sz-extra', srow).value,
            },
          });
          toast('Size saved');
          return go();
        }
        if (b.dataset.sdel !== undefined) {
          if (!(await confirmBox(`Delete size “${size.name}”?`, 'Delete', true))) return;
          await api(`/cake-sizes/${size.id}`, { method: 'DELETE' });
          return go();
        }
        if (b.dataset.excl !== undefined) {
          if (await editExclusions(size)) go();
          return;
        }
      }
      const lrow = b.closest('tr[data-selid]');
      if (lrow) {
        const id = Number(lrow.dataset.selid);
        if (b.dataset.lsave !== undefined) {
          await api(`/cake-selections/${id}`, { method: 'PUT', body: { name: $('.sl-name', lrow).value, price: $('.sl-price', lrow).value } });
          toast('Saved');
          return go();
        }
        if (b.dataset.ldel !== undefined) {
          await api(`/cake-selections/${id}`, { method: 'DELETE' });
          return go();
        }
        if (b.dataset.move) {
          const ids = cfg.selections.filter(s => s.list === lrow.dataset.list).map(s => s.id);
          const i = ids.indexOf(id),
            j = i + Number(b.dataset.move);
          [ids[i], ids[j]] = [ids[j], ids[i]];
          await api('/cake-selections/reorder', { method: 'POST', body: { ids } });
          return go();
        }
      }
      if (b.dataset.ladd) {
        const k = b.dataset.ladd;
        await api('/cake-selections', { method: 'POST', body: { list: k, name: $(`[data-newname="${k}"]`).value, price: $(`[data-newprice="${k}"]`).value } });
        return go();
      }
    } catch (er) {
      fail(er);
    }
  };
  $('#pd-new').onclick = () => editProduct({ category: 'Pastries', track_stock: 1, active: 1, low_stock: 5, departments: [] }, go);
  $('#pd-newb').onclick = () => editBundle({ category: 'Bundles', active: 1 }, go);
  $('#pd-format').onclick = () => invDownload('/api/products/format.xlsx', 'Menu format.xlsx');
  $('#pd-list').onclick = () => invDownload('/api/products/menu.xlsx', 'Menu.xlsx');
  $('#pd-up').onclick = () => uploadMenu(go);
};
// Tick what a size does NOT offer (e.g. no fondant on a 6-inch).
export function editExclusions(size) {
  return new Promise(resolve => {
    let saved = false;
    const ex = new Set(size.excluded);
    const m = modal({
      title: `Not offered in ${size.name}`,
      body: `<p class="muted small">Ticked items won't appear in the cake builder for this size.</p>
        ${['flavor', 'filling', 'frosting']
          .map(
            k =>
              `<h3>${LIST_LABEL[k]}</h3><div class="chips">${S.cake.selections
                .filter(s => s.list === k)
                .map(s => `<label class="check chip"><input type="checkbox" value="${s.id}" ${ex.has(s.id) ? 'checked' : ''}> ${esc(s.name)}</label>`)
                .join('')}</div>`,
          )
          .join('')}`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="ex-save">Save</button>`,
      onClose: () => resolve(saved),
    });
    $('#ex-save', m.el).onclick = async () => {
      try {
        await api(`/cake-sizes/${size.id}/exclusions`, { method: 'PUT', body: { selection_ids: $$('input:checked', m.body).map(i => Number(i.value)) } });
        saved = true;
        toast('Saved');
        m.close();
      } catch (e) {
        fail(e);
      }
    };
  });
}
// R78: the name and price rows for an item's variations or add-ons.
export const optionRows = (kind, list, max, eg) =>
  `<div class="opt-rows" data-rows="${kind}">${Array.from({ length: max }, (_, i) => `<div class="opt-row"><input data-n maxlength="40" value="${esc(list?.[i]?.name ?? '')}" placeholder="${i ? '' : `e.g. ${eg}`}" aria-label="Name ${i + 1}"><input data-p type="number" min="0" step="0.01" value="${esc(list?.[i]?.price ?? '')}" placeholder="Price" aria-label="Price ${i + 1}"></div>`).join('')}</div>`;
// R78: upload, preview, then confirm. Nothing saves before the confirm.
export function uploadMenu(after) {
  const m = modal({
    title: 'Upload the menu from Excel',
    wide: true,
    body: `<p class="small muted">Use the downloaded format and keep its column headings. A serial number already on the menu updates that item, and a new one adds an item. Nothing is deleted, and stock never changes.</p>
      <label class="field full">Excel file (.xlsx)<input id="xl-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label><div id="xl-preview"></div>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="xl-go" disabled>Confirm upload</button>',
  });
  let file = null;
  const names = list =>
    list
      .slice(0, 8)
      .map(x => esc(x.name))
      .join(', ') + (list.length > 8 ? ` and ${list.length - 8} more` : '');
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
      const p = await api('/products/upload/preview', { method: 'POST', body: { file: data } });
      $('#xl-preview', m.el).innerHTML =
        `<div class="grid g4" style="margin:10px 0"><div class="card kpi"><div class="v">${p.added.length}</div><div class="l">New items</div></div><div class="card kpi"><div class="v">${p.changed.length}</div><div class="l">Changed</div></div>
          <div class="card kpi"><div class="v">${p.unchanged}</div><div class="l">Unchanged</div></div><div class="card kpi"><div class="v ${p.errors.length ? 'bad' : ''}">${p.errors.length}</div><div class="l">Errors</div></div></div>
        ${p.added.length ? `<p class="small"><strong>New:</strong> ${names(p.added)}</p>` : ''}${p.changed.length ? `<p class="small"><strong>Changed:</strong> ${names(p.changed)}</p>` : ''}
        ${p.errors.length ? `<p class="bad small">Fix these in the file and upload it again. Nothing has been saved.</p><div class="table-wrap"><table class="small"><thead><tr><th>Excel row</th><th>Item</th><th>Problem</th></tr></thead><tbody>${p.errors.map(x => `<tr><td>${x.row}</td><td>${esc(x.item)}</td><td>${esc(x.message)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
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
      const r = await api('/products/upload/confirm', { method: 'POST', body: { file } });
      m.close();
      toast(`Saved: ${r.added.length} new, ${r.changed.length} changed`);
      S.products = await api('/products');
      after?.();
    } catch (e) {
      fail(e);
    }
  };
}
export function editProduct(p, after) {
  const cats = [...new Set(S.products.map(x => x.category))];
  const m = modal({
    title: p.id ? `Edit ${p.name}` : 'Add item',
    body: `<div class="form">
      <label class="field full">Name *<input name="name" value="${esc(p.name)}"></label>
      <label class="field">Short code<input name="code" type="number" min="1" step="1" value="${esc(p.code ?? '')}" placeholder="Next free number"></label>
      <label class="field">Category<input name="category" list="pd-cats" value="${esc(p.category)}"><datalist id="pd-cats">${cats.map(c => `<option>${esc(c)}</option>`).join('')}</datalist></label>
      <label class="field">Food type<select name="food_type"><option value="">Choose</option>${['Veg', 'Non-veg', 'Eggless'].map(f => `<option ${p.food_type === f ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
      <label class="field" id="pe-price">Base price<input name="price" type="number" min="0" step="0.01" value="${esc(p.price ?? '')}"></label>
      <div class="field full"><label class="check"><input type="checkbox" id="pe-hasvar" ${p.variations?.length ? 'checked' : ''}> Has variation <span class="muted">(such as Small, Medium, Large. Each one holds its full selling price)</span></label>${optionRows('v', p.variations, 4, 'Small')}</div>
      <div class="field full"><label class="check"><input type="checkbox" id="pe-hasadd" ${p.addons?.length ? 'checked' : ''}> Has add-ons <span class="muted">(such as Extra cheese. The price is added to the item)</span></label>${optionRows('a', p.addons, 5, 'Extra cheese')}</div>
      <label class="check"><input type="checkbox" name="by_weight" ${p.by_weight ? 'checked' : ''}> Sold by weight <span class="muted">(the price is per kg; the till asks for the weight)</span></label>
      <label class="check"><input type="checkbox" name="wholesale_only" ${p.wholesale_only ? 'checked' : ''}> Wholesale only (hidden from the till)</label>
      <label class="field">Wholesale minimum<input name="wholesale_min_qty" type="number" min="1" value="${esc(p.wholesale_min_qty ?? 1)}"></label>
      <label class="field">Then in steps of<input name="wholesale_increment" type="number" min="1" value="${esc(p.wholesale_increment ?? 1)}"></label>
      <label class="check"><input type="checkbox" name="track_stock" ${p.track_stock ? 'checked' : ''}> Track stock</label>
      <label class="field">In stock<input name="stock" type="number" value="${esc(p.stock ?? 0)}"></label>
      <label class="field">Low-stock alert at<input name="low_stock" type="number" value="${esc(p.low_stock ?? 5)}"></label>
      <label class="field">Cost price <span class="muted">(optional, values waste at cost)</span><input name="cost" type="number" min="0" step="0.01" value="${esc(p.cost ?? '')}"></label>
      <label class="field">Shelf life (days) <span class="muted">(blank = don't track expiry, 0 = same day)</span><input name="shelf_life_days" type="number" min="0" max="365" value="${esc(p.shelf_life_days ?? '')}"></label>
      <label class="field">GST rate${gstSelect('gst_rate', p.gst_rate)}</label>
      <label class="field">HSN code<input name="hsn" value="${esc(p.hsn ?? '')}" placeholder="${esc(S.settings.default_hsn || '1905')}" maxlength="8"></label>
      <label class="field">Group <span class="muted">(for reports)</span><input name="item_group" maxlength="60" value="${esc(p.item_group ?? '')}" placeholder="e.g. Bakery"></label>
      <label class="field">Brand<input name="brand" maxlength="60" value="${esc(p.brand ?? '')}"></label>
      <label class="field">Tags <span class="muted">(comma separated)</span><input name="tags" maxlength="200" value="${esc(p.tags ?? '')}" placeholder="e.g. veg, bestseller"></label>
      <label class="field">Staff commission % <span class="muted">(earned by “served by”)</span><input name="commission_pct" type="number" min="0" max="100" step="0.01" value="${esc(p.commission_pct ?? '')}"></label>
      <label class="field">or commission ₹ per item<input name="commission_amt" type="number" min="0" step="0.01" value="${esc(p.commission_amt ?? '')}"></label>
      <label class="field">Days' notice for orders<input name="lead_days" type="number" min="0" max="365" value="${esc(p.lead_days ?? 0)}"></label>
      <div class="field full">Seasons <span class="muted">(none = all year)</span><div class="chips">${S.seasons.map(x => `<label class="check chip"><input type="checkbox" data-season="${x.id}" ${(p.seasons || []).includes(x.id) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('') || '<span class="muted small">Add seasons on the Products page</span>'}</div></div>
      <label class="check"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> Show on POS</label>
      <label class="check"><input type="checkbox" name="online_enabled" ${p.online_enabled !== 0 ? 'checked' : ''}> Sell in the online shop</label>
      <div class="field full">Departments<div class="chips">${S.departments.map(d => `<label class="check chip"><input type="checkbox" data-dep="${d.id}" ${(p.departments || []).includes(d.id) ? 'checked' : ''}> ${esc(d.name)}</label>`).join('') || '<span class="muted small">Add departments on the Products page</span>'}</div></div>
    </div>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="pe-save">Save</button>`,
  });
  const syncOptions = () => {
    const hasVar = $('#pe-hasvar', m.el).checked,
      hasAdd = $('#pe-hasadd', m.el).checked;
    $('[data-rows="v"]', m.el).hidden = !hasVar;
    $('[data-rows="a"]', m.el).hidden = !hasAdd;
    $('#pe-price', m.el).style.display = hasVar ? 'none' : '';
    const weight = $('[name="by_weight"]', m.el),
      track = $('[name="track_stock"]', m.el);
    if (hasVar || hasAdd) weight.checked = false;
    weight.disabled = hasVar || hasAdd;
    if (hasVar) track.checked = false;
    track.disabled = hasVar;
  };
  $('#pe-hasvar', m.el).onchange = syncOptions;
  $('#pe-hasadd', m.el).onchange = syncOptions;
  syncOptions();
  const readOptions = (kind, on) =>
    on
      ? $$(`[data-rows="${kind}"] .opt-row`, m.el)
          .map(r => ({ name: $('[data-n]', r).value.trim(), price: $('[data-p]', r).value }))
          .filter(o => o.name || o.price !== '')
      : [];
  $('#pe-save', m.el).onclick = async () => {
    try {
      const hasVar = $('#pe-hasvar', m.el).checked,
        hasAdd = $('#pe-hasadd', m.el).checked;
      const variations = readOptions('v', hasVar),
        addons = readOptions('a', hasAdd);
      if (!p.id && !$('[name="food_type"]', m.el).value) return toast('Choose the food type', true);
      if (hasVar && !variations.length) return toast('Enter the variations, or untick Has variation', true);
      if (hasAdd && !addons.length) return toast('Enter the add-ons, or untick Has add-ons', true);
      if (!hasVar && $('[name="price"]', m.el).value === '') return toast('Enter the base price', true);
      const body = {
        ...readForm(m.body),
        variations,
        addons,
        departments: $$('[data-dep]:checked', m.body).map(i => Number(i.dataset.dep)),
        seasons: $$('[data-season]:checked', m.body).map(i => Number(i.dataset.season)),
      };
      await api(p.id ? `/products/${p.id}` : '/products', { method: p.id ? 'PUT' : 'POST', body });
      m.close();
      toast('Saved');
      S.products = await api('/products');
      after?.();
    } catch (e) {
      fail(e);
    }
  };
}
export const MODE_LABEL = { fixed: 'Fixed price', sum: 'Sum of the items chosen', sum_plus: 'Sum of items + packaging & labour' };
export const deptNames = ids =>
  (ids || [])
    .map(id => S.departments.find(d => d.id === id)?.name)
    .filter(Boolean)
    .join(', ');
// Bundle = choice groups over regular products. Saved via /api/bundles.
export function editBundle(p, after) {
  const standard = S.allProducts.filter(x => x.kind === 'standard');
  const cats = [...new Set(standard.map(x => x.category))];
  const groups = (p.bundle?.groups || []).map(g => ({ ...g, items: new Set(g.items.map(i => i.product_id)) }));
  if (!groups.length) groups.push({ name: '', min_qty: 6, max_qty: 6, max_distinct: '', min_each: '', items: new Set() });
  const mode0 = p.bundle?.price_mode || 'sum';
  const m = modal({
    title: p.id ? `Edit bundle · ${p.name}` : 'New bundle',
    xl: true,
    body: `<div class="form">
        <label class="field">Name *<input id="be-name" value="${esc(p.name)}" placeholder="e.g. Cupcake 6-pack"></label>
        <label class="field">Category<input id="be-cat" list="be-cats" value="${esc(p.category || 'Bundles')}"><datalist id="be-cats">${[...new Set([...cats, 'Bundles'])].map(c => `<option>${esc(c)}</option>`).join('')}</datalist></label>
        <label class="field">Pricing<select id="be-mode">${Object.entries(MODE_LABEL)
          .map(([k, l]) => `<option value="${k}" ${k === mode0 ? 'selected' : ''}>${l}</option>`)
          .join('')}</select></label>
        <label class="field" id="be-price-wrap">Price (${esc(S.settings.currency)})<input id="be-price" type="number" min="0" step="1" value="${esc(p.price || '')}"></label>
        <label class="field" id="be-up-wrap">Packaging & labour (${esc(S.settings.currency)})<input id="be-up" type="number" min="0" step="1" value="${esc(p.bundle?.upcharge || '')}"></label>
        <label class="field">Days' notice<input id="be-lead" type="number" min="0" max="365" value="${esc(p.lead_days || 0)}"></label>
        <label class="check"><input type="checkbox" id="be-active" ${p.active === 0 ? '' : 'checked'}> Show on POS</label>
        <div class="field full">Seasons <span class="muted">(none = all year)</span><div class="chips">${S.seasons.map(x => `<label class="check chip"><input type="checkbox" data-bseason="${x.id}" ${(p.seasons || []).includes(x.id) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('') || '<span class="muted small">No seasons yet</span>'}</div></div>
      </div>
      <div class="spacer"></div>
      <div id="be-groups"></div>
      <button class="btn block add-tier" id="be-addg">+ Add a group of choices</button>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="be-save">Save bundle</button>`,
  });
  const syncMode = () => {
    const mode = $('#be-mode', m.el).value;
    $('#be-price-wrap', m.el).style.display = mode === 'fixed' ? '' : 'none';
    $('#be-up-wrap', m.el).style.display = mode === 'sum_plus' ? '' : 'none';
  };
  // Keep typed values when the group list is redrawn.
  const readGroups = () =>
    $$('.be-group', m.el).forEach((el, i) => {
      const g = groups[i];
      for (const k of ['name', 'min_qty', 'max_qty', 'max_distinct', 'min_each']) g[k] = $(`[data-k="${k}"]`, el).value;
    });
  const paint = () => {
    $('#be-groups', m.el).innerHTML = groups
      .map(
        (g, gi) => `<div class="card be-group" data-gi="${gi}">
      <div class="row"><h3 class="grow">Group ${gi + 1}</h3>
        <button class="btn sm" data-gm="-1" ${gi === 0 ? 'disabled' : ''}>↑</button><button class="btn sm" data-gm="1" ${gi === groups.length - 1 ? 'disabled' : ''}>↓</button>
        <button class="btn sm danger" data-gdel ${groups.length === 1 ? 'disabled' : ''}>Remove</button></div>
      <div class="form">
        <label class="field full">Group name<input data-k="name" value="${esc(g.name)}" placeholder="e.g. Choose 6 cupcakes"></label>
        <label class="field">Choose at least<input data-k="min_qty" type="number" min="0" value="${esc(g.min_qty)}"></label>
        <label class="field">Choose at most<input data-k="max_qty" type="number" min="1" value="${esc(g.max_qty)}"></label>
        <label class="field">Max different items<input data-k="max_distinct" type="number" min="1" value="${esc(g.max_distinct ?? '')}" placeholder="any"></label>
        <label class="field">At least of each<input data-k="min_each" type="number" min="1" value="${esc(g.min_each ?? '')}" placeholder="1"></label>
      </div>
      <div class="small muted" style="margin-top:8px">Items to choose from (${g.items.size} selected)</div>
      ${cats
        .map(
          c =>
            `<div class="be-cat"><span class="small muted">${esc(c)}</span><div class="chips">${standard
              .filter(x => x.category === c)
              .map(
                x =>
                  `<button class="chip ${g.items.has(x.id) ? 'sel' : ''}" data-item="${x.id}">${esc(x.name)} <span class="muted">${money(x.price)}</span></button>`,
              )
              .join('')}</div></div>`,
        )
        .join('')}
    </div>`,
      )
      .join('');
  };
  m.el.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const gEl = b.closest('.be-group');
    const gi = gEl ? Number(gEl.dataset.gi) : -1;
    if (b.dataset.item) {
      const set = groups[gi].items,
        id = Number(b.dataset.item);
      set.has(id) ? set.delete(id) : set.add(id);
      b.classList.toggle('sel', set.has(id));
      $('.small.muted', gEl).textContent = `Items to choose from (${set.size} selected)`;
      return;
    }
    if (b.id === 'be-addg') {
      readGroups();
      groups.push({ name: '', min_qty: 1, max_qty: 1, max_distinct: '', min_each: '', items: new Set() });
      return paint();
    }
    if (b.dataset.gdel !== undefined) {
      readGroups();
      groups.splice(gi, 1);
      return paint();
    }
    if (b.dataset.gm) {
      readGroups();
      const j = gi + Number(b.dataset.gm);
      [groups[gi], groups[j]] = [groups[j], groups[gi]];
      return paint();
    }
  });
  $('#be-mode', m.el).addEventListener('change', syncMode);
  $('#be-save', m.el).onclick = async () => {
    readGroups();
    const body = {
      name: $('#be-name', m.el).value,
      category: $('#be-cat', m.el).value,
      price_mode: $('#be-mode', m.el).value,
      price: $('#be-price', m.el).value,
      upcharge: $('#be-up', m.el).value,
      active: $('#be-active', m.el).checked,
      lead_days: $('#be-lead', m.el).value,
      seasons: $$('[data-bseason]:checked', m.el).map(i => Number(i.dataset.bseason)),
      groups: groups.map(g => ({ ...g, items: [...g.items] })),
    };
    try {
      await api(p.id ? `/bundles/${p.id}` : '/bundles', { method: p.id ? 'PUT' : 'POST', body });
      m.close();
      toast('Bundle saved');
      S.products = await api('/products');
      after?.();
    } catch (er) {
      fail(er);
    }
  };
  syncMode();
  paint();
}
