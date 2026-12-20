// Screens: Outlets and Indents.
import { api } from './api.js';
import { $, $$, S, addDays, esc, fail, fmtDate, fmtDateTime, money, toast, todayStr, views } from './basics.js';
import { refreshDay } from './day.js';
import { confirmBox, modal } from './dialogs.js';
import { atKitchen, loadBase, paintNav, route } from './navigation.js';
import { can, paintUserBox } from './sign-in.js';
import { bakeDialog } from './stock.js';

// ---------- Outlets ----------
export const outletName = id => S.outlets?.find(o => o.id === Number(id))?.name || '';
export const kitchens = () => (S.outlets || []).filter(o => o.kind === 'kitchen' && o.active);
export function switchOutlet() {
  if (!S.canSwitchOutlet) return toast(`You work at ${outletName(S.outletId)}`);
  const m = modal({
    title: 'Work at',
    body: `<div class="chips">${S.outlets
      .filter(o => o.active)
      .map(o => `<button class="btn ${o.id === S.outletId ? 'primary' : ''}" data-oid="${o.id}">${o.kind === 'kitchen' ? '🏭' : '🏬'} ${esc(o.name)}</button>`)
      .join(' ')}</div>
    <p class="small muted">Sales, stock, the cash drawer and Start / End of Day all follow the outlet you work at.</p>`,
  });
  m.el.addEventListener('click', async e => {
    const b = e.target.closest('[data-oid]');
    if (!b) return;
    try {
      S.user = (await api('/auth/outlet', { method: 'POST', body: { outlet_id: Number(b.dataset.oid) } })).user;
      m.close();
      await loadBase();
      await refreshDay();
      paintUserBox();
      paintNav();
      toast(`Now at ${outletName(S.outletId)}`);
      route();
    } catch (er) {
      fail(er);
    }
  });
}
export const outletSelect = (id, val, { blank = '', only } = {}) =>
  `<select id="${id}">${blank ? `<option value="">${esc(blank)}</option>` : ''}${(S.outlets || [])
    .filter(o => o.active && (!only || only(o)))
    .map(o => `<option value="${o.id}" ${Number(val) === o.id ? 'selected' : ''}>${esc(o.name)}</option>`)
    .join('')}</select>`;
export let outletTab = 'list',
  menuOutlet = null;
views.outlets = async (main, [sub] = []) => {
  outletTab = sub || outletTab;
  const head = `<div class="toolbar"><h1>Outlets</h1><div class="tabs">
    ${[
      ['list', 'Outlets'],
      ['menu', 'Menu & prices'],
      ['slots', 'Dispatch slots'],
    ]
      .map(([k, l]) => `<a class="tab ${outletTab === k ? 'active' : ''}" href="#/outlets/${k}">${l}</a>`)
      .join('')}</div></div>`;
  if (outletTab === 'menu') return outletMenu(main, head);
  if (outletTab === 'slots') return dispatchSlots(main, head);
  const { outlets } = await api('/outlets');
  main.innerHTML = `${head}
    <div class="toolbar"><span class="grow muted small">Each outlet has its own stock, cash drawer, Start / End of Day and menu. A central kitchen makes stock for the shops it supplies, against their indents.</span>
      ${can('admin') ? '<button class="btn primary" id="ol-new">+ Add outlet</button>' : ''}</div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>Outlet</th><th>Type</th><th>Supplied by</th><th>Online pickup</th><th></th></tr></thead><tbody>
      ${outlets
        .map(
          o => `<tr class="${o.active ? '' : 'inactive'}" data-oid="${o.id}"><td><strong>${esc(o.name)}</strong> ${o.code ? `<span class="muted small">${esc(o.code)}</span>` : ''}${o.active ? '' : ' <span class="badge">Inactive</span>'}
        <div class="small muted">${esc([o.address, o.phone].filter(Boolean).join(' · '))}</div></td>
        <td>${o.kind === 'kitchen' ? '🏭 Central kitchen' : '🏬 Shop'}</td><td>${esc(o.kitchen || '—')}</td><td>${o.kind === 'shop' && o.online_pickup ? 'Yes' : '—'}</td>
        <td class="right">${can('admin') ? '<button class="btn sm" data-edit>Edit</button>' : ''}</td></tr>`,
        )
        .join('')}
    </tbody></table></div>`;
  const go = () => views.outlets(main, ['list']);
  const edit = o => {
    const m = modal({
      title: o.id ? `Edit ${o.name}` : 'Add outlet',
      body: `<div class="form">
      <label class="field">Name<input id="oe-name" value="${esc(o.name || '')}"></label><label class="field">Short code (in bill numbers)<input id="oe-code" maxlength="8" value="${esc(o.code || '')}"></label>
      <label class="field">Type<select id="oe-kind"><option value="shop">Shop</option><option value="kitchen" ${o.kind === 'kitchen' ? 'selected' : ''}>Central kitchen</option></select></label>
      <label class="field">Supplied by${outletSelect('oe-sup', o.supplied_by, { blank: '— none —', only: x => x.kind === 'kitchen' && x.id !== o.id })}</label>
      <label class="field full">Address<input id="oe-addr" value="${esc(o.address || '')}"></label><label class="field">Phone<input id="oe-phone" value="${esc(o.phone || '')}"></label>
      <label class="check"><input type="checkbox" id="oe-pick" ${o.online_pickup !== 0 ? 'checked' : ''}> Pickup point in the online shop</label>
      ${o.id ? `<label class="check"><input type="checkbox" id="oe-active" ${o.active ? 'checked' : ''}> Active</label>` : ''}</div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="oe-save">Save</button>',
    });
    $('#oe-save', m.el).onclick = async () => {
      const body = {
        name: $('#oe-name', m.el).value,
        code: $('#oe-code', m.el).value,
        kind: $('#oe-kind', m.el).value,
        supplied_by: $('#oe-sup', m.el).value || null,
        address: $('#oe-addr', m.el).value,
        phone: $('#oe-phone', m.el).value,
        online_pickup: $('#oe-pick', m.el).checked,
        active: o.id ? $('#oe-active', m.el).checked : true,
      };
      try {
        await api(o.id ? `/outlets/${o.id}` : '/outlets', { method: o.id ? 'PUT' : 'POST', body });
        m.close();
        toast('Saved');
        await loadBase();
        paintUserBox();
        go();
      } catch (e) {
        fail(e);
      }
    };
  };
  $('#ol-new')?.addEventListener('click', () => edit({ kind: 'shop', active: 1 }));
  main.onclick = e => {
    const b = e.target.closest('[data-edit]');
    if (b) edit(outlets.find(o => o.id === Number(b.closest('[data-oid]').dataset.oid)));
  };
};
export async function outletMenu(main, head) {
  menuOutlet = menuOutlet || S.outletId;
  const rows = await api(`/outlets/${menuOutlet}/menu`);
  const cats = [...new Set(rows.map(r => r.category))];
  main.innerHTML = `${head}
    <div class="toolbar"><label class="field">Outlet${outletSelect('om-outlet', menuOutlet)}</label><span class="grow"></span>
      <button class="btn" id="om-copy">Copy this menu to…</button><button class="btn" id="om-bulk">Change prices…</button><button class="btn primary" id="om-save">Save</button></div>
    <p class="small muted">Untick what this outlet doesn't sell. Leave the price empty to use the normal price. <strong>Par</strong> is the stock to hold at the start of a day; indents suggest the difference.</p>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>Sell</th><th>Product</th><th class="num">Normal price</th><th class="num">Price here</th><th class="num">Par stock</th><th class="num">In stock</th></tr></thead><tbody>
      ${cats
        .map(
          c =>
            `<tr class="cat-row"><td colspan="6">${esc(c)}</td></tr>` +
            rows
              .filter(r => r.category === c)
              .map(
                r => `<tr data-pid="${r.id}">
        <td><input type="checkbox" data-m="active" ${r.active ? 'checked' : ''}></td><td>${esc(r.name)}</td><td class="num">${money(r.base_price)}</td>
        <td class="num">${r.kind === 'sized' ? '<span class="muted small">by variation</span>' : `<input type="number" min="0" step="1" data-m="price" value="${esc(r.price ?? '')}" placeholder="${esc(r.base_price)}" style="width:90px">`}</td>
        <td class="num">${r.kind === 'bundle' || !r.track_stock ? '<span class="muted">—</span>' : `<input type="number" min="0" step="1" data-m="par" value="${esc(r.par ?? '')}" style="width:80px">`}</td>
        <td class="num">${r.track_stock ? r.stock : ''}</td></tr>`,
              )
              .join(''),
        )
        .join('')}
    </tbody></table></div>`;
  const go = () => outletMenu(main, head);
  $('#om-outlet').onchange = e => {
    menuOutlet = Number(e.target.value);
    go();
  };
  $('#om-save').onclick = async () => {
    const items = $$('tr[data-pid]', main).map(tr => ({
      product_id: Number(tr.dataset.pid),
      active: $('[data-m=active]', tr).checked,
      price: $('[data-m=price]', tr).value,
      par: $('[data-m=par]', tr)?.value ?? '',
    }));
    try {
      await api(`/outlets/${menuOutlet}/menu`, { method: 'PUT', body: { items } });
      toast('Menu saved');
      await loadBase();
      go();
    } catch (e) {
      fail(e);
    }
  };
  $('#om-copy').onclick = () => {
    const m = modal({
      title: `Copy ${outletName(menuOutlet)}'s menu`,
      body: `<p>Replaces what the chosen outlets sell, their prices and par stock with ${esc(outletName(menuOutlet))}'s.</p>
      <div class="chips">${S.outlets
        .filter(o => o.active && o.id !== menuOutlet)
        .map(o => `<label class="check chip"><input type="checkbox" data-to="${o.id}"> ${esc(o.name)}</label>`)
        .join('')}</div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="cm-go">Copy</button>',
    });
    $('#cm-go', m.el).onclick = async () => {
      try {
        const r = await api(`/outlets/${menuOutlet}/copy-menu`, { method: 'POST', body: { to: $$('[data-to]:checked', m.el).map(i => Number(i.dataset.to)) } });
        m.close();
        toast(`Copied to ${r.copied_to} outlet${r.copied_to > 1 ? 's' : ''}`);
      } catch (e) {
        fail(e);
      }
    };
  };
  $('#om-bulk').onclick = () => {
    const m = modal({
      title: 'Change prices',
      body: `<div class="form">
      <div class="field full">At<div class="chips">${S.outlets
        .filter(o => o.active)
        .map(o => `<label class="check chip"><input type="checkbox" data-po="${o.id}" ${o.id === menuOutlet ? 'checked' : ''}> ${esc(o.name)}</label>`)
        .join('')}</div></div>
      <label class="field">Products<select id="bp-cat"><option value="">All categories</option>${cats.map(c => `<option>${esc(c)}</option>`).join('')}</select></label>
      <label class="field">Change<select id="bp-mode"><option value="pct">By %</option><option value="amount">By amount (₹)</option></select></label>
      <label class="field">Value<input id="bp-val" type="number" step="0.5" placeholder="e.g. 10 or -5"></label>
      <label class="field">Round to<select id="bp-round"><option value="1">₹1</option><option value="5">₹5</option><option value="10">₹10</option></select></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="bp-go">Apply</button>',
    });
    $('#bp-go', m.el).onclick = async () => {
      const body = {
        outlet_ids: $$('[data-po]:checked', m.el).map(i => Number(i.dataset.po)),
        category: $('#bp-cat', m.el).value,
        mode: $('#bp-mode', m.el).value,
        value: Number($('#bp-val', m.el).value),
        round: Number($('#bp-round', m.el).value),
      };
      try {
        const r = await api('/outlets/prices', { method: 'POST', body });
        m.close();
        toast(`Updated ${r.updated} prices`);
        go();
      } catch (e) {
        fail(e);
      }
    };
  };
}
export async function dispatchSlots(main, head) {
  const slots = await api('/dispatch-slots');
  const ks = kitchens();
  main.innerHTML = `${head}
    <div class="toolbar"><span class="grow muted small">A dispatch slot is a run from a central kitchen, e.g. "Morning run, leaves 06:00". Indents for it close at the cut-off, e.g. 20:00 the day before; later changes need a manager.</span>
      ${ks.length ? '<button class="btn primary" id="ds-new">+ Add slot</button>' : ''}</div>
    ${
      ks.length
        ? `<div class="card table-wrap" style="padding:0"><table><thead><tr><th>Kitchen</th><th>Slot</th><th>Leaves at</th><th>Indents close</th><th></th></tr></thead><tbody>
      ${
        slots
          .map(
            s => `<tr class="${s.active ? '' : 'inactive'}" data-sid="${s.id}"><td>${esc(s.kitchen)}</td><td><strong>${esc(s.name)}</strong></td><td>${esc(s.dispatch_time || '—')}</td>
        <td>${esc(s.cutoff_time)} ${s.cutoff_days ? (s.cutoff_days === 1 ? 'the day before' : `${s.cutoff_days} days before`) : 'the same day'}</td><td class="right"><button class="btn sm" data-edit>Edit</button></td></tr>`,
          )
          .join('') || '<tr><td colspan="5" class="muted">No slots yet</td></tr>'
      }</tbody></table></div>`
        : '<div class="card empty">Add a central kitchen on the Outlets tab first.</div>'
    }`;
  const go = () => dispatchSlots(main, head);
  const edit = s => {
    const m = modal({
      title: s.id ? 'Edit slot' : 'Add dispatch slot',
      body: `<div class="form">
      <label class="field">Kitchen${outletSelect('sl-k', s.kitchen_id || ks[0]?.id, { only: o => o.kind === 'kitchen' })}</label>
      <label class="field">Name<input id="sl-name" value="${esc(s.name || '')}" placeholder="Morning run"></label>
      <label class="field">Leaves at<input id="sl-dt" type="time" value="${esc(s.dispatch_time || '06:00')}"></label>
      <label class="field">Indents close at<input id="sl-ct" type="time" value="${esc(s.cutoff_time || '20:00')}"></label>
      <label class="field">…how many days before<input id="sl-cd" type="number" min="0" max="7" value="${esc(s.cutoff_days ?? 1)}"></label>
      ${s.id ? `<label class="check"><input type="checkbox" id="sl-act" ${s.active ? 'checked' : ''}> Active</label>` : ''}</div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="sl-save">Save</button>',
    });
    $('#sl-save', m.el).onclick = async () => {
      const body = {
        kitchen_id: $('#sl-k', m.el).value,
        name: $('#sl-name', m.el).value,
        dispatch_time: $('#sl-dt', m.el).value,
        cutoff_time: $('#sl-ct', m.el).value,
        cutoff_days: $('#sl-cd', m.el).value,
        active: s.id ? $('#sl-act', m.el).checked : true,
      };
      try {
        await api(s.id ? `/dispatch-slots/${s.id}` : '/dispatch-slots', { method: s.id ? 'PUT' : 'POST', body });
        m.close();
        toast('Saved');
        go();
      } catch (e) {
        fail(e);
      }
    };
  };
  $('#ds-new')?.addEventListener('click', () => edit({}));
  main.onclick = e => {
    const b = e.target.closest('[data-edit]');
    if (b) edit(slots.find(s => s.id === Number(b.closest('[data-sid]').dataset.sid)));
  };
}
// ----- Indents: shops ask the kitchen; the kitchen dispatches; the shop receives -----
export const INDENT_STATUS = { draft: 'Draft', submitted: 'Sent to kitchen', dispatched: 'On its way', received: 'Received', cancelled: 'Cancelled' };
export let kitchenDate = null;
views.indents = async main => {
  const here = S.outlets.find(o => o.id === S.outletId);
  if (here?.kind === 'kitchen') {
    main.innerHTML = '<div class="card empty">The kitchen’s indents are in the dashboard, under Production module → Finished goods.</div>';
    return;
  }
  const list = await api('/indents');
  main.innerHTML = `<div class="toolbar"><h1>Indents · ${esc(here?.name || '')}</h1><span class="grow muted small">${here?.supplied_by ? `Supplied by ${esc(outletName(here.supplied_by))}` : 'Not supplied by a kitchen — set that under Outlets'}</span>
      ${here?.supplied_by ? '<button class="btn primary" id="in-new">+ New indent</button>' : ''}</div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>#</th><th>For</th><th>Slot</th><th>Status</th><th>Items</th><th></th></tr></thead><tbody>
      ${
        list
          .map(
            i => `<tr data-iid="${i.id}"><td>${i.id}</td><td>${esc(fmtDate(i.date))}</td><td>${esc(i.slot || '')}${i.cutoff ? `<div class="small muted">closes ${esc(fmtDateTime(i.cutoff))}</div>` : ''}</td>
        <td><span class="badge ${i.status === 'received' ? 'paid' : i.status === 'cancelled' ? 'cancelled' : 'open'}">${INDENT_STATUS[i.status]}</span>${i.late_ok_by ? ` <span class="small muted">late, OK'd by ${esc(i.late_ok_by)}</span>` : ''}</td>
        <td class="small">${i.items.map(x => `${x.qty_received ?? x.qty_dispatched ?? x.qty_requested}× ${esc(x.name)}`).join(', ')}</td>
        <td class="right nowrap">${['draft', 'submitted'].includes(i.status) ? '<button class="btn sm" data-ed>Edit</button> <button class="btn sm danger" data-cx>Cancel</button>' : ''}${i.status === 'dispatched' ? '<button class="btn sm primary" data-rx>Receive</button>' : ''}</td></tr>`,
          )
          .join('') || '<tr><td colspan="6" class="muted">No indents yet</td></tr>'
      }</tbody></table></div>`;
  const go = () => views.indents(main);
  $('#in-new')?.addEventListener('click', () => indentEditor(null, go));
  main.onclick = async e => {
    const tr = e.target.closest('[data-iid]');
    if (!tr) return;
    const i = list.find(x => x.id === Number(tr.dataset.iid));
    try {
      if (e.target.closest('[data-ed]')) return indentEditor(i, go);
      if (e.target.closest('[data-cx]')) {
        if (await confirmBox(`Cancel indent #${i.id}?`, 'Cancel indent', true)) {
          await api(`/indents/${i.id}/cancel`, { method: 'POST' });
          go();
        }
        return;
      }
      if (e.target.closest('[data-rx]')) return indentQty(i, 'receive', go);
    } catch (er) {
      fail(er);
    }
  };
};
export async function indentEditor(i, after) {
  const here = S.outlets.find(o => o.id === S.outletId);
  const slots = (await api(`/dispatch-slots?kitchen=${here.supplied_by}`)).filter(s => s.active);
  if (!slots.length) return toast('The kitchen has no dispatch slots yet — add one under Outlets → Dispatch slots', true);
  const date = i?.date || addDays(todayStr(), 1);
  const m = modal({
    title: i ? `Indent #${i.id}` : 'New indent',
    xl: true,
    body: `<div class="form">
      <label class="field">For<input type="date" id="ie-date" value="${date}" min="${todayStr()}" ${i ? 'disabled' : ''}></label>
      <label class="field">Slot<select id="ie-slot" ${i ? 'disabled' : ''}>${slots.map(s => `<option value="${s.id}" ${i?.slot_id === s.id ? 'selected' : ''}>${esc(s.name)} · closes ${esc(s.cutoff_time)}${s.cutoff_days ? ` −${s.cutoff_days}d` : ''}</option>`).join('')}</select></label>
      <label class="field full">Note<input id="ie-note" value="${esc(i?.note || '')}"></label></div>
    <div id="ie-items" class="table-wrap" style="max-height:55vh;margin-top:10px"></div>`,
    foot: `<button class="btn" data-close>Close</button>${!i || i.status === 'draft' ? '<button class="btn" id="ie-draft">Save draft</button>' : ''}<button class="btn primary" id="ie-send">${i?.status === 'submitted' ? 'Save changes' : 'Send to kitchen'}</button>`,
  });
  const load = async () => {
    const sug = await api(`/indents/suggest?date=${$('#ie-date', m.el).value}&except=${i?.id || 0}`);
    const have = new Map((i?.items || []).map(x => [x.product_id, x.qty_requested]));
    $('#ie-items', m.el).innerHTML =
      `<table><thead><tr><th>Product</th><th class="num">Par</th><th class="num">In stock</th><th class="num">Already asked</th><th class="num">Ask for</th></tr></thead><tbody>
      ${sug
        .map(
          x => `<tr data-pid="${x.product_id}"><td>${esc(x.name)} <span class="muted small">${esc(x.category)}</span></td><td class="num">${x.par ?? '—'}</td><td class="num">${x.stock}</td><td class="num">${x.asked || ''}</td>
        <td class="num"><input type="number" min="0" step="1" style="width:80px" value="${have.has(x.product_id) ? have.get(x.product_id) : x.suggested || ''}"></td></tr>`,
        )
        .join('')}</tbody></table>`;
  };
  $('#ie-date', m.el).onchange = load;
  await load();
  const save = async submit => {
    const items = $$('#ie-items tr[data-pid]', m.el)
      .map(tr => ({ product_id: Number(tr.dataset.pid), qty: Number($('input', tr).value) || 0 }))
      .filter(x => x.qty > 0);
    const body = { date: $('#ie-date', m.el).value, slot_id: Number($('#ie-slot', m.el).value), note: $('#ie-note', m.el).value, items, submit };
    try {
      await api(i ? `/indents/${i.id}` : '/indents', { method: i ? 'PUT' : 'POST', body });
      m.close();
      toast(submit ? 'Sent to the kitchen' : 'Draft saved');
      after();
    } catch (e) {
      fail(e);
    }
  };
  $('#ie-draft', m.el)?.addEventListener('click', () => save(false));
  $('#ie-send', m.el).onclick = () => save(true);
}
// Dispatch (kitchen) or receive (shop): quantities start at what was asked for / sent.
export function indentQty(i, action, after) {
  const base = x => (action === 'dispatch' ? x.qty_requested : (x.qty_dispatched ?? 0));
  const m = modal({
    title: `${action === 'dispatch' ? 'Dispatch' : 'Receive'} indent #${i.id} · ${i.outlet}`,
    wide: true,
    body: `<p class="small muted">${action === 'dispatch' ? 'Enter what is actually going in the van.' : 'Count what arrived. Any difference stays on record.'}</p>
      <table><thead><tr><th>Product</th><th class="num">Asked</th>${action === 'receive' ? '<th class="num">Sent</th>' : ''}<th class="num">${action === 'dispatch' ? 'Sending' : 'Received'}</th></tr></thead><tbody>
      ${i.items
        .map(
          x => `<tr data-pid="${x.product_id}"><td>${esc(x.name)}</td><td class="num">${x.qty_requested}</td>${action === 'receive' ? `<td class="num">${x.qty_dispatched ?? 0}</td>` : ''}
        <td class="num"><input type="number" min="0" step="1" style="width:80px" value="${base(x)}"></td></tr>`,
        )
        .join('')}</tbody></table>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="iq-go">${action === 'dispatch' ? 'Dispatch' : 'Receive into stock'}</button>`,
  });
  $('#iq-go', m.el).onclick = async () => {
    const items = $$('tr[data-pid]', m.el).map(tr => ({ product_id: Number(tr.dataset.pid), qty: Number($('input', tr).value) || 0 }));
    try {
      await api(`/indents/${i.id}/${action}`, { method: 'POST', body: { items } });
      m.close();
      toast(action === 'dispatch' ? 'Dispatched' : 'Received into stock');
      after();
    } catch (e) {
      fail(e);
    }
  };
}
// R58: finished goods sent without a shop asking; the shop's supervisor counts them in like any indent.
export async function sendFinished(after) {
  const prods = (await api('/products')).filter(p => p.track_stock && p.kind !== 'bundle');
  const shops = S.outlets.filter(o => o.active && o.id !== S.outletId && o.kind !== 'kitchen');
  if (!shops.length) return toast('There is no shop to send to', true);
  const m = modal({
    title: 'Send finished goods',
    wide: true,
    body: `<div class="form"><label class="field">To<select id="sf-to">${shops.map(o => `<option value="${o.id}">${esc(o.name)}</option>`).join('')}</select></label>
      <label class="field full">Note<input id="sf-note" maxlength="200"></label></div>
      <div class="table-wrap" style="max-height:55vh;margin-top:10px"><table><thead><tr><th>Product</th><th class="num">In stock</th><th class="num">Sending</th></tr></thead><tbody>
      ${prods.map(p => `<tr><td>${esc(p.name)}</td><td class="num">${p.stock}</td><td class="num"><input type="number" min="0" step="1" data-send="${p.id}" style="width:80px"></td></tr>`).join('')}</tbody></table></div>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="sf-go">Send</button>',
  });
  $('#sf-go', m.el).onclick = async () => {
    const items = $$('[data-send]', m.el)
      .map(i => ({ product_id: Number(i.dataset.send), qty: Number(i.value) || 0 }))
      .filter(i => i.qty > 0);
    try {
      await api('/kitchen/send', { method: 'POST', body: { to_outlet: Number($('#sf-to', m.el).value), note: $('#sf-note', m.el).value, items } });
      m.close();
      toast('Sent. The shop counts it on receipt');
      after();
    } catch (e) {
      fail(e);
    }
  };
}
// Production module: indents from the shops and what the kitchen sends. It works from the kitchen, so anyone elsewhere is offered it.
views.finished = async main => {
  const kitchens = S.outlets.filter(o => o.active && o.kind === 'kitchen');
  if (atKitchen() || !kitchens.length) return kitchenView(main);
  main.innerHTML = `<div class="toolbar"><h1>🏭 Finished goods</h1></div><div class="card notice">This screen works from the kitchen. ${kitchens.map(o => `<button class="btn sm primary" data-kit="${o.id}">Switch to ${esc(o.name)}</button>`).join(' ')}</div>`;
  main.onclick = async e => {
    const b = e.target.closest('[data-kit]');
    if (!b) return;
    try {
      await api('/auth/outlet', { method: 'POST', body: { outlet_id: Number(b.dataset.kit) } });
      location.reload();
    } catch (er) {
      fail(er);
    }
  };
};
export async function kitchenView(main) {
  kitchenDate = kitchenDate || addDays(todayStr(), 1);
  const d = await api(`/kitchen/indents?date=${kitchenDate}`);
  const bySlot = new Map();
  for (const i of d.indents) (bySlot.get(i.slot || 'No slot') || bySlot.set(i.slot || 'No slot', []).get(i.slot || 'No slot')).push(i);
  main.innerHTML = `<div class="toolbar"><h1>🏭 Kitchen indents</h1><input type="date" id="kv-date" value="${kitchenDate}"><span class="grow"></span><a class="btn" href="#/production">Bake list</a>
      ${can('production') ? '<button class="btn" id="kv-bake">➕ Add baked stock</button><button class="btn primary" id="kv-send">🚛 Send without an indent</button>' : ''}</div>
    <div class="grid g2">
      <div class="card"><h2>To make for ${esc(fmtDate(kitchenDate))}</h2>${
        d.totals.length
          ? `<table class="small"><thead><tr><th>Product</th><th class="num">Asked</th><th class="num">Sent</th></tr></thead><tbody>
        ${d.totals.map(t => `<tr><td>${esc(t.name)}</td><td class="num"><strong>${t.requested}</strong></td><td class="num">${t.dispatched || ''}</td></tr>`).join('')}</tbody></table>`
          : '<p class="muted">No indents for this day yet.</p>'
      }</div>
      <div>${
        [...bySlot.entries()]
          .map(
            ([slot, list]) => `<div class="card" style="margin-bottom:12px"><h2>${esc(slot)}</h2>
        ${list
          .map(
            i => `<div class="row" data-iid="${i.id}" style="justify-content:space-between;border-top:1px solid var(--line);padding:8px 0">
          <div><strong>${esc(i.outlet)}</strong> <span class="badge ${i.status === 'received' ? 'paid' : 'open'}">${INDENT_STATUS[i.status]}</span>
            <div class="small muted">${i.items.map(x => `${x.qty_dispatched ?? x.qty_requested}× ${esc(x.name)}${x.qty_received != null && x.qty_received !== x.qty_dispatched ? ` (got ${x.qty_received})` : ''}`).join(', ')}</div></div>
          ${i.status === 'submitted' && can('production') ? '<button class="btn sm primary" data-dx>Dispatch</button>' : ''}</div>`,
          )
          .join('')}</div>`,
          )
          .join('') || '<div class="card empty">Nothing to dispatch.</div>'
      }</div>
    </div>`;
  const go = () => kitchenView(main);
  $('#kv-date').onchange = e => {
    kitchenDate = e.target.value;
    go();
  };
  $('#kv-bake')?.addEventListener('click', () => bakeDialog(go));
  $('#kv-send')?.addEventListener('click', () => sendFinished(go));
  main.onclick = e => {
    const b = e.target.closest('[data-dx]');
    if (b)
      indentQty(
        d.indents.find(x => x.id === Number(b.closest('[data-iid]').dataset.iid)),
        'dispatch',
        go,
      );
  };
}
