// Screen: Cake order.
import { api } from './api.js';
import { $, $$, S, STATUS_LABEL, esc, fail, money, round2, toast, todayStr, views } from './basics.js';
import { withOverride } from './dialogs.js';
import { ADDON_CHARGE, albumPicker, fmtQty, kitchenByText, resizeImage, shortAdvance, voiceRecorder } from './item-pickers.js';
import { openOrder } from './order-detail.js';
import { depositDue } from './payment.js';
import { pricesInclTax } from './pos.js';
import { printOrders } from './printouts.js';
import { can, codeAmount, codeOff, has, orderCode } from './sign-in.js';

// The whole custom cake order on one screen: the cake, the guest, delivery and money. #/cakeorder/<id> modifies one.
views.cakeorder = async (main, [editId] = []) => {
  const [menu, codes, order] = await Promise.all([api('/cake-menu'), api('/discount-codes').catch(() => []), editId ? api(`/orders/${editId}`) : null]);
  if (order && !(order.stage && ['quote', 'open'].includes(order.status))) {
    main.innerHTML = `<div class="empty card">Order #${order.id} can't be changed any more: it is ${esc(STATUS_LABEL[order.status].toLowerCase())}.</div>`;
    return;
  }
  const d = order?.items.find(i => i.details?.kind === 'cake')?.details || {};
  const flav = id => menu.flavours.find(f => f.id === Number(id));
  // R17a: each row is Egg or Eggless, priced at that flavour's own rate.
  const rate = r => {
    const f = flav(r.flavour_id);
    return f ? (r.eggless && f.eggless_price != null ? f.eggless_price : f.price) : 0;
  };
  const addon = id => menu.addons.find(a => a.id === Number(id));
  const st = {
    flavours: d.flavours?.map(f => ({ flavour_id: f.id, qty: f.qty, uom: f.uom, eggless: !!f.eggless })) || [
      { flavour_id: '', qty: 1, uom: 'kg', eggless: false },
    ],
    cake_type: d.cake_type === 'Vegan' ? 'Vegan' : 'Regular',
    photos: [...(d.photos || [])],
    album: (d.album || []).map(a => a.id).filter(id => menu.album.some(x => x.id === id)),
    voice: [...(d.voice_notes || [])],
    fulfillment: order?.fulfillment || 'pickup',
    pay: 'cash',
    // Per-unit add-ons follow the cake's quantity until someone types their own.
    addons: (order?.items || [])
      .filter(i => i.details?.kind === 'cake_addon' && addon(i.details.addon_id))
      .map(i => ({
        addon_id: i.details.addon_id,
        qty: i.qty,
        price: i.unit_price,
        auto: i.details.charge === 'per_unit' && Math.abs(i.qty - (d.weight || 0)) < 0.001,
      })),
    code: order?.discount_code || '',
  };
  const shops = (S.outlets || []).filter(o => o.active && o.kind !== 'kitchen');
  const byOutlet = new Map();
  menu.staff.forEach(s => {
    const k = shops.find(o => o.id === s.outlet_id)?.name || 'All outlets';
    byOutlet.set(k, [...(byOutlet.get(k) || []), s]);
  });
  const takerId = order ? menu.staff.find(s => s.name === order.order_taken_by)?.id : S.user.id;
  const recipOn = !!(order?.recipient_name || order?.recipient_phone);
  const flavOpts = sel =>
    `<option value="">Choose a flavour…</option>${menu.flavours.map(f => `<option value="${f.id}" ${f.id === Number(sel) ? 'selected' : ''}>${esc(f.name)} · ${money(f.price)}</option>`).join('')}`;

  main.innerHTML = `
    <div class="toolbar"><h1>${order ? `Modify cake order #${order.id}` : 'New cake order'}</h1>
      <label class="field inline">Order taken by<select id="co-taker"><option value="">Choose…</option>${[...byOutlet]
        .map(
          ([o, list]) =>
            `<optgroup label="${esc(o)}">${list
              .map(s => `<option value="${s.id}" ${s.id === takerId ? 'selected' : ''}>${esc(s.name)}</option>`)
              .join('')}</optgroup>`,
        )
        .join('')}</select></label></div>
    ${menu.flavours.length ? '' : `<div class="card notice">No flavours are set up yet. ${can('manage') ? 'Add them in the dashboard under Cake menu.' : 'Ask a manager to add them in the dashboard under Cake menu.'}</div><div class="spacer"></div>`}
    <div class="cake-order">
      <div class="co-main">
        <div class="card"><h2>Cake</h2>
          <div class="table-wrap"><table class="co-flav"><thead><tr><th>Flavour *</th><th style="width:120px">Egg / Eggless</th><th style="width:100px">Qty *</th><th style="width:120px">Unit</th><th class="num" style="width:110px">Price / unit</th><th class="num" style="width:100px">Amount</th><th style="width:40px"></th></tr></thead>
            <tbody id="co-flav"></tbody></table></div>
          <button type="button" class="btn sm" id="co-addflav">+ Add flavour</button>
          <div class="spacer"></div>
          <div class="field">Cake type *<div class="chips" id="co-type">${menu.types.map(t => `<button type="button" class="chip ${t === st.cake_type ? 'sel' : ''}" data-type="${esc(t)}">${esc(t)}</button>`).join('')}</div></div>
          <div class="form">
            <label class="field full">Message on cake<input id="co-msg" maxlength="120" placeholder="e.g. Happy Birthday Anu" value="${esc(d.message)}"></label>
          </div>
          <h3>Cake image</h3>
          <div class="photos" id="co-photos"></div>
          <div class="row"><label class="btn sm"><input type="file" id="co-file" accept="image/*" multiple hidden>📷 Upload image</label>
            <button type="button" class="btn sm" id="co-album">🖼 Choose from album</button><span class="small muted" id="co-up"></span></div>
          <div class="form" style="margin-top:12px">
            <label class="field">Guest instructions<textarea id="co-gnote" rows="3" maxlength="500" placeholder="What the guest asked for (printed on the guest's copy)">${esc(d.guest_note)}</textarea></label>
            <label class="field">Chef instructions<textarea id="co-cnote" rows="3" maxlength="500" placeholder="For the kitchen only">${esc(d.chef_note)}</textarea></label>
          </div>
          <h3>Voice instructions</h3><div id="co-voice"></div>
          <h3>Additional options</h3>
          <select id="co-addon"><option value="">Add an option…</option>${menu.addons.map(a => `<option value="${a.id}">${esc(a.name)} · ${a.charge === 'dynamic' ? 'price at order' : `${money(a.price)}${a.charge === 'per_unit' ? ` / ${esc(a.unit || 'unit')}` : ''}`}</option>`).join('')}</select>
          <div class="table-wrap"><table class="co-addons"><tbody id="co-addons"></tbody></table></div>
        </div>
        <div class="card"><h2>Guest</h2><div class="form">
          <label class="field">Mobile<input id="co-phone" inputmode="tel" maxlength="16" placeholder="10-digit mobile" value="${esc(order?.customer_phone)}"></label>
          <label class="field">Name *<input id="co-name" maxlength="80" value="${esc(order?.customer_name)}"></label>
          <label class="field full">Email<input id="co-email" type="email" maxlength="120" value="${esc(order?.customer_email)}"></label></div></div>
        <div class="card"><h2>Delivery</h2>
          <div class="chips" id="co-ful"><button type="button" class="chip ${st.fulfillment === 'pickup' ? 'sel' : ''}" data-ful="pickup">🛍 Take away</button>
            <button type="button" class="chip ${st.fulfillment === 'delivery' ? 'sel' : ''}" data-ful="delivery">🚚 Home delivery</button></div>
          <div class="form">
            <label class="field">Date *<input id="co-date" type="date" min="${todayStr()}" value="${esc(order?.pickup_date || '')}"></label>
            <label class="field">Time *<input id="co-time" type="time" value="${esc(/^\d{2}:\d{2}$/.test(order?.pickup_window || '') ? order.pickup_window : '')}"></label>
            <div class="small full" id="co-kby">${kitchenByText(order?.pickup_date, order?.pickup_window)}</div>
            ${shops.length > 1 ? `<label class="field full"><span id="co-outlet-l">Pick-up outlet</span><select id="co-outlet">${shops.map(o => `<option value="${o.id}" ${o.id === (order?.outlet_id || S.outletId) ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></label>` : ''}
            <label class="field full co-d">Delivery address *<textarea id="co-addr" rows="2" maxlength="300">${esc(order?.delivery_address)}</textarea></label>
            <label class="field full co-d">Delivery instructions<input id="co-dnote" maxlength="300" placeholder="Landmark, call before coming…" value="${esc(order?.delivery_note)}"></label>
            <label class="check full"><input type="checkbox" id="co-ron" ${recipOn ? 'checked' : ''}> Enter recipient details (someone else receives the cake)</label>
            <label class="field co-r" ${recipOn ? '' : 'hidden'}>Recipient name<input id="co-rname" maxlength="80" value="${esc(order?.recipient_name)}"></label>
            <label class="field co-r" ${recipOn ? '' : 'hidden'}>Recipient mobile<input id="co-rphone" inputmode="tel" maxlength="16" value="${esc(order?.recipient_phone)}"></label>
          </div></div>
      </div>
      <div class="card co-cost"><h2>Cost</h2>
        <div id="co-lines"></div>
        <label class="field">Delivery &amp; packing<input id="co-pack" type="number" min="0" step="1" inputmode="decimal" value="${esc(order ? order.delivery_charge || '' : '')}" placeholder="0"></label>
        ${
          order
            ? order.discount_code
              ? `<div class="small">🏷 ${esc(order.discount_code)} ${esc(codeOff(orderCode(order)))} (kept from the order)</div>`
              : ''
            : `<label class="field">Discount code<select id="co-code"><option value="">No discount</option>${codes.map(c => `<option value="${esc(c.code)}">${esc(c.code)} · ${esc(c.name)} ${esc(codeOff(c))}</option>`).join('')}</select>${has('disc.code') ? '' : '<span class="small muted">A manager approves it with their PIN</span>'}</label>
          <label class="field" id="co-ref-w" hidden>Staff mobile *<input id="co-ref" inputmode="tel" maxlength="16"></label>`
        }
        <div id="co-totals"></div>
        ${
          order
            ? `<div class="small muted">Paid so far ${money(order.paid)}. Take more payments on the order.</div>`
            : `
        <label class="field">Advance to collect at the cashier<input id="co-adv" type="number" min="0" step="1" inputmode="decimal" placeholder="0"></label>`
        }
        <div id="co-bal"></div>
        <label class="field">Remarks<textarea id="co-remarks" rows="2" maxlength="500">${esc(order?.notes)}</textarea></label>
        <div class="row"><a class="btn" href="${order ? '#/orders' : '#/pos'}">Cancel</a><button class="btn primary big grow" id="co-place">${order ? 'Save changes' : 'Place order'}</button></div>
      </div>
    </div>`;

  const val = id => $(`#${id}`, main)?.value ?? '';
  const weight = () => round2(st.flavours.filter(r => flav(r.flavour_id)).reduce((s, r) => s + (Number(r.qty) || 0), 0));
  const addonQty = a => (addon(a.addon_id).charge === 'per_unit' && a.auto ? weight() : Number(a.qty) || 0);
  const addonPrice = a => (addon(a.addon_id).charge === 'dynamic' ? Number(a.price) || 0 : addon(a.addon_id).price);
  const code = () => (order ? (order.discount_code ? orderCode(order) : null) : codes.find(c => c.code === val('co-code')));

  // Mirrors the server: GST per line (cake at the shop's rate, each add-on at its own), the discount shared by value.
  const totals = () => {
    const cake = round2(st.flavours.reduce((s, r) => s + (flav(r.flavour_id) ? round2((Number(r.qty) || 0) * rate(r)) : 0), 0));
    const ls = [
      { total: cake, rate: Number(S.settings.tax_rate) || 0 },
      ...st.addons.map(a => ({ total: round2(addonQty(a) * addonPrice(a)), rate: addon(a.addon_id).gst_rate })),
    ];
    const sub = round2(ls.reduce((s, l) => s + l.total, 0));
    const disc = order?.bill_kind === 'comp' ? sub : codeAmount(code(), sub);
    const incl = order ? order.tax_inclusive === 1 : pricesInclTax();
    let left = disc;
    const gst = new Map();
    ls.forEach((l, i) => {
      const share = i === ls.length - 1 ? left : sub ? round2((disc * l.total) / sub) : 0;
      left = round2(left - share);
      const net = l.total - share;
      gst.set(l.rate, round2((gst.get(l.rate) || 0) + round2(incl ? (net * l.rate) / (100 + l.rate) : (net * l.rate) / 100)));
    });
    const tax = round2([...gst.values()].reduce((s, v) => s + v, 0));
    const pack = Math.max(0, round2(val('co-pack')));
    const exact = round2(sub - disc + (incl ? 0 : tax) + pack),
      total = Math.round(exact); // R28
    return { cake, deco: round2(sub - cake), sub, disc, gst, tax, incl, pack, roundOff: round2(total - exact), total };
  };

  const paintFlav = () => {
    $('#co-flav', main).innerHTML = st.flavours
      .map((r, i) => {
        const f = flav(r.flavour_id);
        if (r.eggless && f && f.eggless_price == null) r.eggless = false;
        return `<tr data-row="${i}"><td><select data-k="flavour_id">${flavOpts(r.flavour_id)}</select></td>
        <td><select data-k="eggless"><option value="">Egg</option><option value="1" ${r.eggless ? 'selected' : ''} ${f && f.eggless_price == null ? 'disabled' : ''}>Eggless${f?.eggless_price != null ? ` · ${money(f.eggless_price)}` : ''}</option></select></td>
        <td><input type="number" data-k="qty" min="0" step="0.25" inputmode="decimal" value="${esc(r.qty)}"></td>
        <td><select data-k="uom">${menu.uoms.map(u => `<option ${u === r.uom ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></td>
        <td class="num">${f ? money(rate(r)) : '—'}</td><td class="num" data-amt>${f ? money((Number(r.qty) || 0) * rate(r)) : '—'}</td>
        <td>${st.flavours.length > 1 ? `<button type="button" class="btn sm danger" data-delflav="${i}" aria-label="Delete flavour">×</button>` : ''}</td></tr>`;
      })
      .join('');
  };
  const paintAddons = () => {
    $('#co-addons', main).innerHTML = st.addons
      .map((a, i) => {
        const x = addon(a.addon_id);
        return `<tr data-ad="${i}"><td><strong>${esc(x.name)}</strong><div class="small muted">${ADDON_CHARGE[x.charge]}${x.unit ? ` · ${esc(x.unit)}` : ''} · GST ${x.gst_rate}%</div></td>
        <td style="width:90px"><input type="number" data-ak="qty" min="0" step="${x.charge === 'per_unit' ? '0.25' : '1'}" value="${esc(fmtQty(addonQty(a)))}" aria-label="Quantity"></td>
        <td style="width:110px">${x.charge === 'dynamic' ? `<input type="number" data-ak="price" min="0" step="1" value="${esc(a.price ?? '')}" placeholder="Price" aria-label="Price">` : `<span class="small">× ${money(x.price)}</span>`}</td>
        <td class="num" data-aamt style="width:100px">${money(addonQty(a) * addonPrice(a))}</td>
        <td style="width:40px"><button type="button" class="btn sm danger" data-delad="${i}" aria-label="Remove option">×</button></td></tr>`;
      })
      .join('');
  };
  const paintPhotos = () => {
    const al = st.album.map(id => menu.album.find(a => a.id === id)).filter(Boolean);
    $('#co-photos', main).innerHTML =
      st.photos
        .map(
          (u, i) =>
            `<div class="photo"><img src="${esc(u)}" alt="Cake image ${i + 1}"><button type="button" class="x" data-photo="${i}" aria-label="Remove image">×</button></div>`,
        )
        .join('') +
      al
        .map(
          a =>
            `<div class="photo"><img src="${esc(a.photo)}" alt="${esc(a.name || 'Album design')}"><span class="tag">Album</span><button type="button" class="x" data-alb="${a.id}" aria-label="Remove album design">×</button></div>`,
        )
        .join('');
  };
  const paintCost = () => {
    const t = totals();
    $('#co-lines', main).innerHTML = `<div class="line"><span>Cake</span><span>${money(t.cake)}</span></div>
      <div class="line"><span>Decoration (options)</span><span>${money(t.deco)}</span></div>`;
    $('#co-totals', main).innerHTML = `<div class="line"><span>Subtotal</span><span>${money(t.sub)}</span></div>
      ${t.disc ? `<div class="line"><span>Discount</span><span>−${money(t.disc)}</span></div>` : ''}
      ${[...t.gst]
        .filter(([, v]) => v)
        .map(([r, v]) => `<div class="line small"><span>${t.incl ? 'Incl. GST' : 'GST'} ${r}%</span><span>${money(v)}</span></div>`)
        .join('')}
      ${t.pack ? `<div class="line"><span>Delivery &amp; packing</span><span>${money(t.pack)}</span></div>` : ''}
      ${Math.abs(t.roundOff) >= 0.005 ? `<div class="line small"><span>Round off</span><span>${t.roundOff > 0 ? '+' : '−'}${money(Math.abs(t.roundOff))}</span></div>` : ''}
      <div class="total">${money(t.total)}</div>`;
    const pct = Number(S.settings.deposit_required_pct) || 0;
    if (order) {
      $('#co-bal', main).innerHTML = `<div class="line"><span>Balance due</span><strong>${money(Math.max(0, t.total - order.paid))}</strong></div>`;
      return;
    }
    const adv = Math.max(0, Number(val('co-adv')) || 0);
    $('#co-bal', main).innerHTML = `<div class="line"><span>Balance at pickup</span><strong>${money(Math.max(0, t.total - adv))}</strong></div>
      <div class="small muted">The guest pays the advance at the cashier. The order goes to the kitchen once it is paid${pct && t.total ? ` (at least ${pct}%: ${money(Math.ceil(round2((t.total * pct) / 100)))})` : ''}.</div>`;
  };
  const paintRows = () => {
    // Update amounts in place so typing in a quantity keeps its focus.
    st.flavours.forEach((r, i) => {
      const f = flav(r.flavour_id);
      const c = $(`[data-row="${i}"] [data-amt]`, main);
      if (c) c.textContent = f ? money((Number(r.qty) || 0) * rate(r)) : '—';
    });
    st.addons.forEach((a, i) => {
      const row = $(`[data-ad="${i}"]`, main);
      if (!row) return;
      $('[data-aamt]', row).textContent = money(addonQty(a) * addonPrice(a));
      if (a.auto && document.activeElement !== $('[data-ak="qty"]', row)) $('[data-ak="qty"]', row).value = fmtQty(addonQty(a));
    });
    paintCost();
  };
  const paintFul = () => {
    $$('[data-ful]', main).forEach(b => b.classList.toggle('sel', b.dataset.ful === st.fulfillment));
    $$('.co-d', main).forEach(el => {
      el.hidden = st.fulfillment !== 'delivery';
    });
  };

  paintFlav();
  paintAddons();
  paintPhotos();
  paintFul();
  paintCost();
  voiceRecorder($('#co-voice', main), st.voice);

  main.onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'co-addflav') {
      st.flavours.push({ flavour_id: '', qty: 1, uom: st.flavours[st.flavours.length - 1]?.uom || 'kg', eggless: false });
      paintFlav();
      return paintRows();
    }
    if (b.dataset.delflav !== undefined) {
      st.flavours.splice(Number(b.dataset.delflav), 1);
      paintFlav();
      return paintRows();
    }
    if (b.dataset.delad !== undefined) {
      st.addons.splice(Number(b.dataset.delad), 1);
      paintAddons();
      return paintCost();
    }
    if (b.dataset.type) {
      st.cake_type = b.dataset.type;
      $$('[data-type]', main).forEach(x => x.classList.toggle('sel', x === b));
      return;
    }
    if (b.dataset.ful) {
      st.fulfillment = b.dataset.ful;
      return paintFul();
    }
    if (b.dataset.pay) {
      st.pay = b.dataset.pay;
      $$('[data-pay]', main).forEach(x => x.classList.toggle('sel', x === b));
      return;
    }
    if (b.dataset.photo !== undefined) {
      st.photos.splice(Number(b.dataset.photo), 1);
      return paintPhotos();
    }
    if (b.dataset.alb) {
      st.album = st.album.filter(id => id !== Number(b.dataset.alb));
      return paintPhotos();
    }
    if (b.id === 'co-album') {
      const ids = await albumPicker(menu.album, st.album);
      if (ids) {
        st.album = ids;
        paintPhotos();
      }
      return;
    }
    if (b.id === 'co-place') return place();
  };
  main.oninput = e => {
    const el = e.target;
    const row = el.closest('[data-row]'),
      ad = el.closest('[data-ad]');
    if (row && el.dataset.k === 'qty') {
      st.flavours[Number(row.dataset.row)].qty = el.value;
      return paintRows();
    }
    if (ad) {
      const a = st.addons[Number(ad.dataset.ad)];
      if (el.dataset.ak === 'qty') {
        a.qty = el.value;
        a.auto = false;
      }
      if (el.dataset.ak === 'price') a.price = el.value;
      return paintRows();
    }
    if (['co-pack', 'co-adv'].includes(el.id)) paintCost();
  };
  main.onchange = async e => {
    const el = e.target;
    const row = el.closest('[data-row]');
    if (row && el.dataset.k) {
      const r = st.flavours[Number(row.dataset.row)];
      r[el.dataset.k] = el.dataset.k === 'eggless' ? el.value === '1' : el.value;
      if (el.dataset.k === 'flavour_id' || el.dataset.k === 'eggless') paintFlav();
      return paintRows();
    }
    if (el.id === 'co-addon' && el.value) {
      const x = addon(el.value);
      el.value = '';
      if (x.charge === 'per_unit' && !weight()) return toast('Enter the cake quantity first', true);
      const same = st.addons.find(a => a.addon_id === x.id && x.charge === 'fixed');
      if (same) same.qty = (Number(same.qty) || 1) + 1;
      else st.addons.push({ addon_id: x.id, qty: 1, price: x.charge === 'dynamic' ? '' : x.price, auto: x.charge === 'per_unit' });
      paintAddons();
      return paintCost();
    }
    if (el.id === 'co-code') {
      const c = code();
      $('#co-ref-w', main).hidden = !c?.needs_mobile;
      return paintCost();
    }
    if (el.id === 'co-ron') {
      $$('.co-r', main).forEach(x => {
        x.hidden = !el.checked;
      });
      return;
    }
    if (el.id === 'co-date' || el.id === 'co-time') {
      $('#co-kby', main).innerHTML = kitchenByText(val('co-date'), val('co-time'));
      return;
    }
    if (el.id === 'co-phone') {
      const digits = el.value.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
      if (!/^[6-9]\d{9}$/.test(digits)) return;
      const hit = (await api(`/customers?q=${digits}`).catch(() => [])).find(c =>
        String(c.phone || '')
          .replace(/\D/g, '')
          .endsWith(digits),
      );
      if (hit) {
        if (!val('co-name')) $('#co-name', main).value = hit.name;
        if (!val('co-email') && hit.email) $('#co-email', main).value = hit.email;
        if (!val('co-addr') && hit.address) $('#co-addr', main).value = hit.address;
        toast(`Returning guest: ${hit.name}`);
      }
    }
    if (el.id === 'co-file') {
      const files = [...el.files];
      el.value = '';
      for (const [i, f] of files.entries()) {
        $('#co-up', main).textContent = `Uploading ${i + 1} of ${files.length}…`;
        try {
          const { url } = await api('/uploads', { method: 'POST', body: { data_url: await resizeImage(f) } });
          st.photos.push(url);
          paintPhotos();
        } catch (er) {
          fail(er);
        }
      }
      $('#co-up', main).textContent = '';
    }
  };

  const body = () => ({
    order_taken_by: Number(val('co-taker')) || null,
    flavours: st.flavours.filter(r => r.flavour_id).map(r => ({ flavour_id: Number(r.flavour_id), qty: Number(r.qty), uom: r.uom, eggless: !!r.eggless })),
    cake_type: st.cake_type,
    message: val('co-msg').trim(),
    photos: st.photos,
    album_ids: st.album,
    guest_note: val('co-gnote').trim(),
    chef_note: val('co-cnote').trim(),
    voice_notes: st.voice,
    addons: st.addons.map(a => ({
      addon_id: a.addon_id,
      qty: a.auto ? undefined : Number(a.qty),
      price: addon(a.addon_id).charge === 'dynamic' ? Number(a.price) : undefined,
    })),
    guest_name: val('co-name').trim(),
    guest_phone: val('co-phone').trim(),
    guest_email: val('co-email').trim(),
    fulfillment: st.fulfillment,
    date: val('co-date'),
    time: val('co-time'),
    outlet_id: Number(val('co-outlet')) || undefined,
    delivery_address: st.fulfillment === 'delivery' ? val('co-addr').trim() : '',
    delivery_note: val('co-dnote').trim(),
    recipient_name: $('#co-ron', main).checked ? val('co-rname').trim() : '',
    recipient_phone: $('#co-ron', main).checked ? val('co-rphone').trim() : '',
    packing_charge: Number(val('co-pack')) || 0,
    remarks: val('co-remarks').trim(),
    discount_code: order ? undefined : val('co-code') || undefined,
    discount_ref: order ? undefined : val('co-ref').trim() || undefined,
    advance: order ? undefined : Number(val('co-adv')) || 0,
    pay_method: st.pay,
  });

  let busy = false;
  async function place() {
    if (busy) return;
    const b = body();
    const missing = [
      !b.order_taken_by && 'who took the order',
      !b.flavours.length && 'a flavour',
      !b.cake_type && 'the cake type',
      !b.guest_name && "the guest's name",
      !(b.date && b.time) && 'the delivery date and time',
      b.fulfillment === 'delivery' && !b.delivery_address && 'the delivery address',
    ].filter(Boolean);
    if (missing.length) return toast(`Enter ${missing.join(', ')}`, true);
    const t = totals();
    let pin;
    const pct = Number(S.settings.deposit_required_pct) || 0;
    const need = Math.ceil(round2((t.total * pct) / 100));
    if (!order && pct && b.advance < need - 0.001) {
      const r = await shortAdvance(need, pct);
      if (!r) return;
      if (r !== 'quote') pin = r;
    }
    if (!order && b.advance > t.total + 0.001) return toast('The advance is more than the total', true);
    busy = true;
    $('#co-place', main).disabled = true;
    try {
      const save = p => api(order ? `/cake-orders/${order.id}` : '/cake-orders', { method: order ? 'PUT' : 'POST', body: { ...b, override_pin: p } });
      const o = await withOverride(save, pin);
      if (!o) return;
      if (!order && o.status === 'quote') {
        toast(`Cake order #${o.id} saved. The guest pays ${money(depositDue(o))} at the cashier; then it goes to the kitchen`);
        printOrders([o.id], 'form'); // the advance payment slip the guest takes to the cashier
      } else toast(order ? `Order #${o.id} updated` : `Cake order #${o.id} placed`);
      location.hash = '#/orders';
      openOrder(o.id);
    } catch (er) {
      fail(er);
    } finally {
      busy = false;
      const p = $('#co-place', main);
      if (p) p.disabled = false;
    }
  }
};
