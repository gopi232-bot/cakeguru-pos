// Screens: Cake kitchen, Dispatch and Cake menu.
import { api } from './api.js';
import { $, S, esc, fail, fmtDate, lines, money, toast, views } from './basics.js';
import { confirmBox, modal } from './dialogs.js';
import { ADDON_CHARGE, cakePhotos, fmtHM, fmtQty, fmtWhen, resizeImage } from './item-pickers.js';
import { currentView } from './navigation.js';
import { payModal, readForm } from './payment.js';
import { printHtml } from './printouts.js';
import { cakeSpecLines, voicePlayers } from './shared.js';

// ---------- View: Cake kitchen ----------
// What the kitchen makes and by when, up to Prepared (R25). No prices, phone numbers or the guest's own instructions.
export const ckState = { tab: 'today', stage: 'all', look: 'tile', f: { from: '', to: '', time_from: '', time_to: '', outlet: '' }, chef: {} };
export const CK_TABS = [
  ['today', "Today's order"],
  ['future', 'Future order'],
  ['delayed', 'Delayed'],
];
export const CK_STAGES = [
  ['all', 'All'],
  ['pending', 'Pending'],
  ['inprocess', 'In process'],
  ['prepared', 'Prepared'],
];
export const ckAddons = o => o.addons.map(a => `${a.name} × ${fmtQty(a.qty)}${a.unit ? ` ${a.unit}` : ''}`).join(', ');
export const ckDelivery = o => `${o.fulfillment === 'delivery' ? '🚚 Delivery' : '🛍 Take away'} ${esc(fmtDate(o.pickup_date))} ${esc(fmtHM(o.pickup_window))}`;
export const ckBadge = o =>
  o.status === 'fulfilled'
    ? '<span class="badge fulfilled">Completed</span>'
    : o.status === 'ready'
      ? '<span class="badge ready">Prepared</span>'
      : o.chef
        ? `<span class="badge stage-inprocess">👩‍🍳 ${esc(o.chef)}</span>`
        : '<span class="badge stage-punched">Pending</span>';
export const ckPrepPhoto = o =>
  o.prepared_photo
    ? `<div class="small muted" style="margin-top:8px">Finished cake${o.chef ? `, ${esc(o.chef)}` : ''}, ${esc(fmtWhen(o.ready_at.slice(0, 16)))}</div>
  <div class="photos"><a href="${esc(o.prepared_photo)}" target="_blank" rel="noopener" class="photo"><img src="${esc(o.prepared_photo)}" alt="Finished cake"></a></div>`
    : '';
export const ckDetails = o => `<div class="small muted">${ckDelivery(o)}${o.outlet ? ` · ${esc(o.outlet)}` : ''}</div>
  ${o.cakes
    .map(
      c => `<table class="deco-spec">${cakeSpecLines(c.details, 'kitchen')
        .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`)
        .join('')}</table>
    ${
      cakePhotos(c.details).length
        ? `<div class="photos">${cakePhotos(c.details)
            .map(u => `<a href="${esc(u)}" target="_blank" rel="noopener" class="photo"><img src="${esc(u)}" alt="Design"></a>`)
            .join('')}</div>`
        : ''
    }
    ${voicePlayers(c.details)}`,
    )
    .join('')}
  ${o.addons.length ? `<div class="small"><strong>Options:</strong> ${esc(ckAddons(o))}</div>` : ''}${ckPrepPhoto(o)}`;
// One page per order: no prices or phone numbers.
export const ckSheetHtml = o => `<div class="doc deco page">
  <div class="deco-top"><div><div class="doc-title">CAKE ORDER SHEET</div><div>Order #${o.id}${o.outlet ? ` · ${esc(o.outlet)}` : ''}</div></div><div class="deco-when">${ckDelivery(o)}</div></div>
  <div class="deco-who">For <strong>${esc(o.guest || '')}</strong> · Taken by ${esc(o.order_taken_by || '—')}${o.chef ? ` · Chef ${esc(o.chef)}` : ''}</div>
  ${o.kitchen_by ? `<div class="deco-who">⏰ Kitchen ready by <strong>${esc(fmtWhen(o.kitchen_by))}</strong></div>` : ''}
  ${o.cakes
    .map(
      c => `<table class="deco-spec">${cakeSpecLines(c.details, 'kitchen')
        .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`)
        .join('')}</table>
    ${
      cakePhotos(c.details).length
        ? `<div class="deco-photos">${cakePhotos(c.details)
            .map(u => `<img src="${esc(u)}" alt="">`)
            .join('')}</div>`
        : ''
    }`,
    )
    .join('')}
  ${o.addons.length ? `<div class="doc-notes"><strong>Options:</strong> ${esc(ckAddons(o))}</div>` : ''}
  <table class="signoff"><tr><td>Stacked by</td><td>Iced by</td><td>Decorated by</td><td>Checked by</td></tr><tr><td></td><td></td><td></td><td></td></tr></table>
</div>`;
export const ckWeights = o => o.cakes.flatMap(c => c.details.flavours.map(f => `${fmtQty(f.qty)} ${f.uom} ${f.name}`)).join(', ');
export const ckConsolidatedHtml = (list, title) => `<div class="doc page"><div class="doc-title">CONSOLIDATED ORDER SHEET</div><div>${esc(title)}</div>
  <table class="doc-items"><thead><tr><th>Order</th><th>Delivery</th><th>Ready by</th><th>Cake</th><th>Type</th><th>Message</th><th>Chef instructions</th><th>Options</th><th>Chef</th></tr></thead><tbody>
  ${list
    .map(
      o => `<tr><td>#${o.id}${o.outlet ? `<br>${esc(o.outlet)}` : ''}</td><td>${ckDelivery(o)}</td><td>${esc(fmtWhen(o.kitchen_by))}</td><td>${esc(ckWeights(o))}</td>
    <td>${esc(o.cakes.map(c => c.details.cake_type).join(', '))}</td><td>${esc(
      o.cakes
        .map(c => c.details.message || '')
        .filter(Boolean)
        .join(', '),
    )}</td>
    <td>${esc(
      o.cakes
        .map(c => c.details.chef_note || '')
        .filter(Boolean)
        .join(', '),
    )}</td><td>${esc(ckAddons(o))}</td><td>${esc(o.chef || '')}</td></tr>`,
    )
    .join('')}
  </tbody></table></div>`;
// What to make in all: each flavour and cake type added up, then the options.
export const ckProductHtml = (list, title) => {
  const cakes = new Map(),
    options = new Map();
  for (const o of list) {
    for (const c of o.cakes)
      for (const f of c.details.flavours) {
        const key = `${f.name}|${c.details.cake_type}|${f.uom}`,
          row = cakes.get(key) || { name: f.name, type: c.details.cake_type, uom: f.uom, qty: 0, orders: new Set() };
        row.qty += f.qty * (c.qty || 1);
        row.orders.add(o.id);
        cakes.set(key, row);
      }
    for (const a of o.addons) {
      const key = `${a.name}|${a.unit || ''}`,
        row = options.get(key) || { name: a.name, unit: a.unit, qty: 0 };
      row.qty += a.qty;
      options.set(key, row);
    }
  }
  return `<div class="doc page"><div class="doc-title">PRODUCT ORDER SHEET</div><div>${esc(title)}</div>
    <table class="doc-items"><thead><tr><th>Flavour</th><th>Cake type</th><th class="num">Orders</th><th class="num">Total</th></tr></thead><tbody>
    ${[...cakes.values()].map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.type || '')}</td><td class="num">${r.orders.size}</td><td class="num">${fmtQty(r.qty)} ${esc(r.uom)}</td></tr>`).join('')}</tbody></table>
    ${options.size ? `<table class="doc-items"><thead><tr><th>Option</th><th class="num">Total</th></tr></thead><tbody>${[...options.values()].map(r => `<tr><td>${esc(r.name)}</td><td class="num">${fmtQty(r.qty)}${r.unit ? ` ${esc(r.unit)}` : ''}</td></tr>`).join('')}</tbody></table>` : ''}</div>`;
};
// R25: the photo is compulsory. The album fields only show when it is going into the album.
export function ckPreparedBox(o, categories) {
  return new Promise(resolve => {
    let done = false,
      photo = '';
    const m = modal({
      title: `Order #${o.id} is prepared`,
      body: `<p class="small muted">Add a photo of the finished cake. It stays on the order for sales to see.</p>
        <div class="row"><label class="btn">📷 Take photo<input type="file" id="pp-camera" accept="image/*" capture="environment" hidden></label>
          <label class="btn">🖼 From gallery<input type="file" id="pp-gallery" accept="image/*" hidden></label><span class="small muted" id="pp-up"></span></div>
        <div class="photos" id="pp-view"></div><div class="spacer"></div>
        <label class="row small"><input type="checkbox" id="pp-album"> Add this photo to the cake album</label>
        <div id="pp-album-fields" hidden><div class="spacer"></div>
          <label class="field">Category<input id="pp-cat" list="pp-cats" maxlength="60"><datalist id="pp-cats">${categories.map(c => `<option>${esc(c)}</option>`).join('')}</datalist></label>
          <label class="field">Minimum order (kg, optional)<input id="pp-min" type="number" min="0.1" step="0.1"></label></div>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="pp-save" disabled>✅ Mark prepared</button>`,
      onClose: () => {
        if (!done) resolve(false);
      },
    });
    const take = async e => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      $('#pp-up', m.el).textContent = 'Uploading…';
      try {
        photo = (await api('/cake-kitchen/photo', { method: 'POST', body: { data_url: await resizeImage(f, 1200) } })).url;
        $('#pp-view', m.el).innerHTML = `<span class="photo"><img src="${esc(photo)}" alt="Finished cake"></span>`;
        $('#pp-save', m.el).disabled = false;
      } catch (er) {
        fail(er);
      }
      $('#pp-up', m.el).textContent = '';
    };
    $('#pp-camera', m.el).onchange = take;
    $('#pp-gallery', m.el).onchange = take;
    $('#pp-album', m.el).onchange = e => {
      $('#pp-album-fields', m.el).hidden = !e.target.checked;
    };
    $('#pp-save', m.el).onclick = async () => {
      try {
        await api(`/cake-kitchen/${o.id}/prepared`, {
          method: 'POST',
          body: { photo, album: $('#pp-album', m.el).checked, category: $('#pp-cat', m.el).value, min_qty: $('#pp-min', m.el).value },
        });
        done = true;
        m.close();
        resolve(true);
      } catch (er) {
        fail(er);
      }
    };
  });
}
views.cakekitchen = async main => {
  const st = ckState;
  const query = new URLSearchParams(Object.entries(st.f).filter(([, v]) => v)).toString();
  const b = await api(`/cake-kitchen/board${query ? `?${query}` : ''}`);
  const dated = st.f.from || st.f.to;
  const lists = { today: [...b.pending, ...b.inprocess, ...b.prepared], future: b.future, delayed: b.delayed };
  const list = st.tab === 'today' && st.stage !== 'all' ? b[st.stage] : lists[st.tab];
  const label = id => (id === 'today' && dated ? 'Orders in these dates' : CK_TABS.find(t => t[0] === id)[1]);
  const stageName = st.tab === 'today' && st.stage !== 'all' ? ` · ${CK_STAGES.find(t => t[0] === st.stage)[1]}` : '';
  const title = `${label(st.tab)}${stageName}${dated ? ` · ${st.f.from ? fmtDate(st.f.from) : ''} to ${st.f.to ? fmtDate(st.f.to) : ''}` : st.tab === 'today' ? ` · ${fmtDate(b.today)}` : ''}`;
  const isLate = o => o.status === 'open' && o.kitchen_by && o.kitchen_by < b.now;
  const chefPick = (o, attr) => {
    const me = b.chefs.find(c => c.name === S.user?.name);
    const current = st.chef[o.id] || (o.chef ? b.chefs.find(c => c.name === o.chef)?.id : me?.id) || '';
    return `<select ${attr}="${o.id}" aria-label="Chef for order ${o.id}">${current ? '' : '<option value="">Choose chef…</option>'}
      ${b.chefs.map(c => `<option value="${c.id}" ${String(c.id) === String(current) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`;
  };
  const actions = o =>
    o.status !== 'open'
      ? ''
      : o.stage === 'punched'
        ? `<div class="row">${chefPick(o, 'data-chef')}<button class="btn primary" data-start="${o.id}">▶ Start preparing</button></div>`
        : `<div class="row">${chefPick(o, 'data-move')}<button class="btn primary" data-prep="${o.id}">✅ Mark prepared</button></div>`;
  const card = o => `<div class="card kitchen-card ${isLate(o) ? 'late' : ''}">
      <div class="row"><strong class="grow">#${o.id} · ${esc(o.guest || '')}</strong>${ckBadge(o)}<button class="btn sm" data-sheet="${o.id}" title="Print cake order sheet" aria-label="Print cake order sheet for order ${o.id}">🖨</button></div>
      <div class="kitchen-by ${isLate(o) ? 'warn-text' : ''}">⏰ Ready by <strong>${esc(fmtWhen(o.kitchen_by))}</strong>${isLate(o) ? ' · LATE' : ''}</div>
      ${ckDetails(o)}
      ${o.status === 'open' ? `<div class="spacer"></div>${actions(o)}` : ''}
    </div>`;
  const tableRow = o => `<tr class="${isLate(o) ? 'late' : ''}">
      <td class="ck-actions"><button class="btn sm" data-show="${o.id}" title="Show order" aria-label="Show order ${o.id}">👁</button> <button class="btn sm" data-sheet="${o.id}" title="Print cake order sheet" aria-label="Print cake order sheet for order ${o.id}">🖨</button>${actions(o)}</td>
      <td>${esc(o.outlet || '')}</td><td>#${o.id}</td><td>${esc(fmtWhen((o.booked_at || '').slice(0, 16)))}</td><td>${ckBadge(o)}</td>
      <td>${esc(fmtDate(o.pickup_date))}</td><td>${esc(fmtHM(o.pickup_window))}</td><td class="${isLate(o) ? 'warn-text' : ''}">${esc(fmtWhen(o.kitchen_by))}</td>
      <td>${o.ready_at ? esc(fmtWhen(o.ready_at.slice(0, 16))) : ''}</td><td>${esc(ckWeights(o))}</td>
      <td>${esc(o.cakes.map(c => c.details.cake_type).join(', '))}</td><td>${esc(
        o.cakes
          .map(c => c.details.message || '')
          .filter(Boolean)
          .join(', '),
      )}</td>
      <td>${esc(
        o.cakes
          .map(c => c.details.chef_note || '')
          .filter(Boolean)
          .join(', '),
      )}</td><td>${o.cakes.map(c => voicePlayers(c.details)).join('')}</td>
      <td>${esc(ckAddons(o))}</td><td>${o.fulfillment === 'delivery' ? 'Delivery' : 'Take away'}</td></tr>`;
  main.innerHTML = `<div class="toolbar"><h1>Cake kitchen</h1><span class="muted small grow">Updates every minute</span><button class="btn" id="ck-refresh">↻ Refresh</button></div>
    <div class="ck-tiles">${CK_TABS.map(
      ([id, name]) => `<button class="ck-tile ${st.tab === id ? 'on' : ''} ${id === 'delayed' && b.delayed.length ? 'bad' : ''}" data-cktab="${id}">
      <span class="v">${lists[id].length}</span><span class="l">${esc(label(id))}</span></button>`,
    ).join('')}</div>
    <div class="card ck-search"><label class="field small">Delivery from<input type="date" data-f="from" value="${esc(st.f.from)}"></label>
      <label class="field small">Delivery to<input type="date" data-f="to" value="${esc(st.f.to)}"></label>
      <label class="field small">Time from<input type="time" data-f="time_from" value="${esc(st.f.time_from)}"></label>
      <label class="field small">Time to<input type="time" data-f="time_to" value="${esc(st.f.time_to)}"></label>
      ${b.outlets.length > 1 ? `<label class="field small">Outlet<select data-f="outlet"><option value="">All outlets</option>${b.outlets.map(o => `<option value="${o.id}" ${String(o.id) === String(st.f.outlet) ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></label>` : ''}
      <button class="btn primary" id="ck-search">Search</button>${query ? '<button class="btn" id="ck-clear">Clear</button>' : ''}</div>
    ${st.tab === 'today' ? `<div class="tabs ck-stages">${CK_STAGES.map(([id, name]) => `<button class="tab ${st.stage === id ? 'active' : ''}" data-ckstage="${id}">${name} (${id === 'all' ? lists.today.length : b[id].length})</button>`).join('')}</div>` : ''}
    <div class="toolbar"><h2 class="grow">${esc(title)} (${list.length})</h2>
      <button class="btn" data-print="sheets" ${list.length ? '' : 'disabled'}>🖨 All order sheets</button><button class="btn" data-print="consolidated" ${list.length ? '' : 'disabled'}>🖨 Consolidated</button><button class="btn" data-print="product" ${list.length ? '' : 'disabled'}>🖨 Product totals</button>
      <div class="seg ck-look"><button data-look="tile" class="${st.look === 'tile' ? 'on' : ''}">Tiles</button><button data-look="table" class="${st.look === 'table' ? 'on' : ''}">Table</button></div></div>
    ${
      !list.length
        ? `<div class="empty card">No cakes under ${esc(label(st.tab))}${esc(stageName)}.</div>`
        : st.look === 'tile'
          ? `<div class="kitchen-grid">${list.map(card).join('')}</div>`
          : `<div class="card table-wrap"><table class="ck-table"><thead><tr><th>Action</th><th>Outlet</th><th>Order</th><th>Booked</th><th>Status</th><th>Delivery date</th><th>Delivery time</th><th>Ready by</th><th>Prepared</th><th>Weight</th><th>Type</th><th>Message</th><th>Chef instructions</th><th>Voice</th><th>Options</th><th>Delivery type</th></tr></thead>
        <tbody>${list.map(tableRow).join('')}</tbody></table></div>`
    }`;
  const go = () => {
    if (currentView === 'cakekitchen') views.cakekitchen(main);
  };
  const orderOf = id => list.find(o => o.id === Number(id));
  main.onclick = async e => {
    if (e.target.closest('#ck-refresh') || e.target.closest('#ck-search')) return go();
    if (e.target.closest('#ck-clear')) {
      st.f = { from: '', to: '', time_from: '', time_to: '', outlet: '' };
      return go();
    }
    const tab = e.target.closest('[data-cktab]');
    if (tab) {
      st.tab = tab.dataset.cktab;
      st.stage = 'all';
      return go();
    }
    const stage = e.target.closest('[data-ckstage]');
    if (stage) {
      st.stage = stage.dataset.ckstage;
      return go();
    }
    const look = e.target.closest('[data-look]');
    if (look) {
      st.look = look.dataset.look;
      return go();
    }
    const print = e.target.closest('[data-print]');
    if (print)
      return printHtml(
        print.dataset.print === 'sheets'
          ? list.map(ckSheetHtml).join('')
          : print.dataset.print === 'consolidated'
            ? ckConsolidatedHtml(list, title)
            : ckProductHtml(list, title),
      );
    const sheet = e.target.closest('[data-sheet]');
    if (sheet) return printHtml(ckSheetHtml(orderOf(sheet.dataset.sheet)));
    const show = e.target.closest('[data-show]');
    if (show) {
      const o = orderOf(show.dataset.show);
      modal({
        title: `Order #${o.id} · ${o.guest || ''}`,
        wide: true,
        body: `<div class="kitchen-by">⏰ Ready by <strong>${esc(fmtWhen(o.kitchen_by))}</strong></div>${ckDetails(o)}`,
      });
      return;
    }
    const start = e.target.closest('[data-start]');
    if (start) {
      const id = start.dataset.start,
        chef = $(`[data-chef="${id}"]`, main).value;
      if (!chef) return toast('Choose the chef first', true);
      const name = b.chefs.find(c => String(c.id) === chef)?.name;
      if (!(await confirmBox(`Start preparing order #${id} with ${name}?`, 'Yes, start'))) return;
      try {
        await api(`/cake-kitchen/${id}/assign`, { method: 'POST', body: { chef_id: Number(chef) } });
        delete st.chef[id];
        toast(`#${id} is in process with ${name}`);
        go();
      } catch (er) {
        fail(er);
      }
      return;
    }
    const prep = e.target.closest('[data-prep]');
    if (prep && (await ckPreparedBox(orderOf(prep.dataset.prep), b.categories))) {
      toast(`#${prep.dataset.prep} prepared, now with sales`);
      go();
    }
  };
  main.onchange = async e => {
    const f = e.target.closest('[data-f]');
    if (f) {
      st.f[f.dataset.f] = f.value;
      return;
    }
    const pick = e.target.closest('[data-chef]');
    if (pick) {
      st.chef[pick.dataset.chef] = pick.value;
      return;
    }
    const sel = e.target.closest('[data-move]');
    if (!sel || !sel.value) return;
    try {
      const r = await api(`/cake-kitchen/${sel.dataset.move}/assign`, { method: 'POST', body: { chef_id: Number(sel.value) } });
      toast(`#${r.id} given to ${r.chef}`);
      go();
    } catch (er) {
      fail(er);
    }
  };
  clearTimeout(views.cakekitchen.timer);
  const tick = () => {
    if ($('.modal')) views.cakekitchen.timer = setTimeout(tick, 60_000);
    else go();
  };
  views.cakekitchen.timer = setTimeout(tick, 60_000);
};
// ---------- View: Dispatch ----------
// Prepared deliveries: where to go, who receives it, and what to collect.
views.dispatch = async main => {
  const list = await api('/dispatch');
  main.innerHTML = `<div class="toolbar"><h1>Dispatch</h1><span class="grow"></span><button class="btn" id="dp-refresh">↻ Refresh</button></div>
    ${
      list.length
        ? `<div class="kitchen-grid">${list
            .map(
              o => `<div class="card">
      <div class="row"><strong class="grow">#${o.id} · ${esc(fmtDate(o.pickup_date))} ${esc(fmtHM(o.pickup_window))}</strong>${o.storage_spot ? `<span class="badge">📍 ${esc(o.storage_spot)}</span>` : ''}</div>
      <div>${esc(o.customer_name || '')} ${o.customer_phone ? `· <a href="tel:${esc(o.customer_phone)}">${esc(o.customer_phone)}</a>` : ''}</div>
      ${o.recipient_name || o.recipient_phone ? `<div>Recipient: <strong>${esc(o.recipient_name || '')}</strong> ${o.recipient_phone ? `· <a href="tel:${esc(o.recipient_phone)}">${esc(o.recipient_phone)}</a>` : ''}</div>` : ''}
      <div class="dispatch-addr">📍 ${esc(o.delivery_address || '')}</div>
      ${o.delivery_note ? `<div class="small">📝 ${esc(o.delivery_note)}</div>` : ''}
      <div class="small muted">${esc(o.summary || '')}${o.outlet ? ` · from ${esc(o.outlet)}` : ''}</div>
      <div class="spacer"></div>
      <div class="row">${o.balance > 0.009 ? `<span class="doc-due grow">Collect ${money(o.balance)}</span>` : '<span class="badge paid grow">Paid</span>'}
        <button class="btn primary" data-deliver="${o.id}">Delivered</button></div></div>`,
            )
            .join('')}</div>`
        : '<div class="empty card">No prepared deliveries waiting.</div>'
    }`;
  const go = () => views.dispatch(main);
  main.onclick = async e => {
    if (e.target.closest('#dp-refresh')) return go();
    const b = e.target.closest('[data-deliver]');
    if (!b) return;
    const o = list.find(x => x.id === Number(b.dataset.deliver));
    let payments = [];
    if (o.balance > 0.009) {
      payments = await payModal({ title: `Collect balance · #${o.id}`, due: o.balance });
      if (!payments) return;
    } else if (!(await confirmBox(`Order #${o.id} delivered to ${o.recipient_name || o.customer_name || 'the guest'}?`, 'Delivered'))) return;
    try {
      await api(`/dispatch/${o.id}/delivered`, { method: 'POST', body: { payments } });
      toast(`#${o.id} delivered`);
      go();
    } catch (er) {
      fail(er);
    }
  };
};
// ---------- View: Cake menu (dashboard) ----------
// The flavour price list, additional options and the design album the cake order form uses.
export let cakeMenuTab = 'flavours';
views.cakemenu = async main => {
  const menu = await api('/cake-menu?all=1');
  const tabs = [
    ['flavours', `Flavours (${menu.flavours.length})`],
    ['addons', `Additional options (${menu.addons.length})`],
    ['album', `Album (${menu.album.length})`],
  ];
  const off = x => (x.active ? '' : ' <span class="badge cancelled">Off</span>');
  const body = {
    flavours:
      () => `<div class="toolbar"><span class="muted small grow">One row per flavour, with its price and its own eggless price per unit (leave eggless empty if it isn't made eggless). The biller picks Egg or Eggless on each cake.</span>
        <button class="btn" id="cm-paste">📋 Paste a list</button><button class="btn primary" data-new="flavours">+ Add flavour</button></div>
      <div class="card table-wrap" style="padding:0">${
        menu.flavours.length
          ? `<table><thead><tr><th>Flavour</th><th class="num">Price per unit</th><th class="num">Eggless per unit</th></tr></thead><tbody>
        ${menu.flavours.map(f => `<tr class="click" data-edit="${f.id}"><td>${esc(f.name)}${off(f)}</td><td class="num">${money(f.price)}</td><td class="num">${f.eggless_price != null ? money(f.eggless_price) : '<span class="muted">not made</span>'}</td></tr>`).join('')}</tbody></table>`
          : '<div class="empty">No flavours yet.</div>'
      }</div>`,
    addons:
      () => `<div class="toolbar"><span class="muted small grow">Fixed: a set price. Per unit: price × the cake's quantity (e.g. ₹2000 per kg). Price at order: staff type the price each time.</span>
        <button class="btn primary" data-new="addons">+ Add option</button></div>
      <div class="card table-wrap" style="padding:0">${
        menu.addons.length
          ? `<table><thead><tr><th>Option</th><th>Type</th><th class="num">Price</th><th>Unit</th><th class="num">GST</th></tr></thead><tbody>
        ${menu.addons
          .map(
            a => `<tr class="click" data-edit="${a.id}"><td>${esc(a.name)}${off(a)}</td><td>${ADDON_CHARGE[a.charge]}</td><td class="num">${a.charge === 'dynamic' ? '—' : money(a.price)}</td>
          <td>${esc(a.unit || '')}</td><td class="num">${a.gst_rate}%</td></tr>`,
          )
          .join('')}</tbody></table>`
          : '<div class="empty">No options yet.</div>'
      }</div>`,
    album:
      () => `<div class="toolbar"><span class="muted small grow">Designs staff can pick on the cake order form. Give each a category so they are easy to find.</span>
        <label class="btn primary"><input type="file" id="cm-file" accept="image/*" multiple hidden>+ Add designs</label></div>
      ${
        menu.album.length
          ? `<div class="album-grid">${menu.album
              .map(
                a => `<button type="button" class="album-tile" data-edit="${a.id}"><img src="${esc(a.photo)}" alt="" loading="lazy">
        <span class="small">${esc(a.name || '')}${a.category ? ` <span class="muted">· ${esc(a.category)}</span>` : ''}${off(a)}</span></button>`,
              )
              .join('')}</div>`
          : '<div class="empty card">No designs yet.</div>'
      }`,
  };
  main.innerHTML = `<div class="toolbar"><h1>Cake menu</h1></div>
    <div class="tabs">${tabs.map(([k, l]) => `<button class="tab ${k === cakeMenuTab ? 'active' : ''}" data-tab="${k}">${l}</button>`).join('')}</div><div class="spacer"></div>
    ${body[cakeMenuTab]()}`;
  const go = () => views.cakemenu(main);
  const path = { flavours: 'cake-flavours', addons: 'cake-addons', album: 'cake-album' }[cakeMenuTab];
  const edit = x => {
    const isNew = !x.id;
    const fields = {
      flavours: `<label class="field full">Flavour *<input name="name" value="${esc(x.name)}" maxlength="80" placeholder="Black Forest"></label>
        <label class="field">Price per unit *<input name="price" type="number" min="0" step="1" value="${esc(x.price ?? '')}"></label>
        <label class="field">Eggless price per unit<input name="eggless_price" type="number" min="0" step="1" placeholder="Not made eggless" value="${esc(x.eggless_price ?? '')}"></label>`,
      addons: `<label class="field full">Option *<input name="name" value="${esc(x.name)}" maxlength="80"></label>
        <label class="field">Charge<select name="charge">${Object.entries(ADDON_CHARGE)
          .map(([k, l]) => `<option value="${k}" ${k === (x.charge || 'fixed') ? 'selected' : ''}>${l}</option>`)
          .join('')}</select></label>
        <label class="field">Price<input name="price" type="number" min="0" step="1" value="${esc(x.price ?? '')}"></label>
        <label class="field">Unit<select name="unit"><option value="">—</option>${menu.uoms.map(u => `<option ${u === x.unit ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></label>
        <label class="field">GST %<input name="gst_rate" type="number" min="0" max="28" step="0.5" value="${esc(x.gst_rate ?? 5)}"></label>`,
      album: `<div class="full"><img src="${esc(x.photo)}" alt="" class="album-preview"></div><input type="hidden" name="photo" value="${esc(x.photo)}">
        <label class="field">Category<input name="category" list="cm-cats" value="${esc(x.category)}" maxlength="60"><datalist id="cm-cats">${[...new Set(menu.album.map(a => a.category).filter(Boolean))].map(c => `<option>${esc(c)}</option>`).join('')}</datalist></label>
        <label class="field">Name<input name="name" value="${esc(x.name)}" maxlength="80"></label>`,
    }[cakeMenuTab];
    const m = modal({
      title: isNew ? 'Add' : 'Edit',
      body: `<div class="form">${fields}<label class="check full"><input type="checkbox" name="active" ${x.active === 0 ? '' : 'checked'}> In use</label></div>`,
      foot: `${isNew ? '' : '<button class="btn danger" id="cm-del">Delete</button>'}<span class="grow"></span><button class="btn" data-close>Cancel</button><button class="btn primary" id="cm-save">Save</button>`,
    });
    $('#cm-save', m.el).onclick = async () => {
      try {
        await api(isNew ? `/${path}` : `/${path}/${x.id}`, { method: isNew ? 'POST' : 'PUT', body: readForm(m.el) });
        m.close();
        go();
      } catch (er) {
        fail(er);
      }
    };
    $('#cm-del', m.el)?.addEventListener('click', async () => {
      if (!(await confirmBox('Delete this? Orders already taken keep their copy.', 'Delete', true))) return;
      try {
        await api(`/${path}/${x.id}`, { method: 'DELETE' });
        m.close();
        go();
      } catch (er) {
        fail(er);
      }
    });
  };
  main.onclick = async e => {
    const t = e.target.closest('[data-tab]');
    if (t) {
      cakeMenuTab = t.dataset.tab;
      return go();
    }
    const n = e.target.closest('[data-new]');
    if (n) return edit({});
    const r = e.target.closest('[data-edit]');
    if (r) return edit(menu[cakeMenuTab].find(x => x.id === Number(r.dataset.edit)));
    if (e.target.closest('#cm-paste')) {
      const m = modal({
        title: 'Paste flavours',
        body: `<p class="small muted">One per line: the name, @ the price per unit, and optionally @ the eggless price. For example:<br><code>Black Forest@700@850</code><br><code>Rasmalai@1100</code></p>
          <textarea id="cm-list" rows="12" class="block"></textarea>`,
        foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="cm-add">Add them</button>',
      });
      $('#cm-add', m.el).onclick = async () => {
        const rows = lines($('#cm-list', m.el).value)
          .map(l => l.split('@'))
          .map(([nm, p, e]) => ({
            name: (nm || '').trim().replace(/\s*-\s*$/, ''),
            price: Number(String(p || '').replace(/[^\d.]/g, '')),
            eggless_price: String(e || '').replace(/[^\d.]/g, '') === '' ? null : Number(String(e).replace(/[^\d.]/g, '')),
          }));
        const bad = rows.filter(r => !r.name || !(r.price >= 0) || Number.isNaN(r.price));
        if (!rows.length || bad.length) return toast(bad.length ? `Check: ${bad[0].name || '(no name)'}` : 'Paste at least one line', true);
        const have = new Set(menu.flavours.map(f => f.name.toLowerCase()));
        let added = 0;
        for (const r of rows) {
          if (have.has(r.name.toLowerCase())) continue;
          try {
            await api('/cake-flavours', { method: 'POST', body: r });
            have.add(r.name.toLowerCase());
            added++;
          } catch (er) {
            fail(er);
            break;
          }
        }
        m.close();
        toast(`${added} flavour${added === 1 ? '' : 's'} added${rows.length - added ? `, ${rows.length - added} already there` : ''}`);
        go();
      };
    }
  };
  $('#cm-file', main)?.addEventListener('change', async e => {
    const files = [...e.target.files];
    for (const f of files) {
      try {
        const { url } = await api('/uploads', { method: 'POST', body: { data_url: await resizeImage(f, 1200) } });
        await api('/cake-album', { method: 'POST', body: { photo: url, name: f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ') } });
      } catch (er) {
        fail(er);
      }
    }
    toast(`${files.length} design${files.length === 1 ? '' : 's'} added`);
    go();
  });
};
