// Online shop — customer-facing. Prices shown here are estimates; the server prices every order itself.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const pad = n => String(n).padStart(2, '0');
const dateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return dateStr(d); };
const fmtDate = s => new Date(`${s}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

let INFO = {}, CAT = { products: [], cake: { templates: [], selections: [] } };
const money = n => `${INFO.currency || '₹'}${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api/shop${path}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Something went wrong'); e.data = data; throw e; }
  return data;
}
function toast(msg, bad = false) {
  const t = $('#toast'); t.textContent = msg; t.className = `toast show${bad ? ' bad' : ''}`;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = 'toast'), 2600);
}
function sheet(title, body, foot = '') {
  const bg = document.createElement('div');
  bg.className = 'sheet-bg';
  bg.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="sheet-head"><h2>${esc(title)}</h2><button class="x" data-close aria-label="Close">×</button></div>
    <div class="sheet-body">${body}</div>${foot ? `<div class="spacer"></div><div class="sheet-foot">${foot}</div>` : ''}</div>`;
  const close = () => bg.remove();
  bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('[data-close]')) close(); });
  $('#sheet-root').append(bg);
  return { el: bg, close };
}

// ---------- Basket (kept in this browser) ----------
let cart = [];
try { cart = JSON.parse(localStorage.getItem('cg_cart') || '[]'); } catch { cart = []; }
const saveCart = () => { try { localStorage.setItem('cg_cart', JSON.stringify(cart)); } catch {} paintBar(); };
const cartSubtotal = () => round2(cart.reduce((s, l) => s + l.unit * l.qty, 0));
function addLine(line) {
  const same = !line.details && cart.find(l => l.product_id === line.product_id && !l.details);
  if (same) same.qty += line.qty; else cart.push({ ...line, key: Date.now() + Math.random() });
  saveCart();
  toast(`Added ${line.name}`);
}
function paintBar() {
  const n = cart.reduce((s, l) => s + l.qty, 0);
  $('#basket-count').textContent = n;
  const onBasketPages = /^#\/(basket|checkout|order)/.test(location.hash);
  $('#basket-bar').innerHTML = n && !onBasketPages ? `<a class="btn primary big" href="#/basket"><span>🛒 ${n} item${n > 1 ? 's' : ''}</span><span>${money(cartSubtotal())} · View basket →</span></a>` : '';
}

// ---------- Price estimates (same rules as the server) ----------
const sel = id => CAT.cake.selections.find(s => s.id === Number(id));
const sizeOf = id => CAT.cake.templates.flatMap(t => t.sizes).find(s => s.id === Number(id));
function cakeEstimate(c) {
  let total = 0;
  for (const t of c.tiers) {
    const size = sizeOf(t.size_id);
    if (!size) continue;
    total += size.price + [...new Set([t.flavor, t.filling, t.frosting].filter(Boolean))].reduce((s, id) => s + (sel(id)?.price || 0), 0);
  }
  return round2(total + [...c.decorations].reduce((s, id) => s + (sel(id)?.price || 0), 0));
}
function bundleEstimate(p, qty) {
  const sum = p.bundle.groups.reduce((s, g) => s + g.items.reduce((a, it) => a + (qty[g.id]?.[it.product_id] || 0) * it.price, 0), 0);
  return round2(p.bundle.price_mode === 'fixed' ? p.price : p.bundle.price_mode === 'sum_plus' ? sum + p.bundle.upcharge : sum);
}

// ---------- Menu ----------
function viewMenu(app) {
  const products = CAT.products;
  const cats = [...new Set(products.map(p => p.category))];
  const hasCakes = CAT.cake.templates.some(t => t.sizes.length);
  const today = dateStr(new Date());
  const season = p => p.seasons?.length ? p.seasons.map(s => `${fmtDate(s.start_date).split(',')[1]} – ${fmtDate(s.end_date).split(',')[1]}`).join(' or ') : '';
  app.innerHTML = `
    <section class="hero"><h1>Order from ${esc(INFO.bakery_name)}</h1>
      <p class="muted">${esc(INFO.address || '')}${INFO.phone ? ` · ☎ ${esc(INFO.phone)}` : ''}</p></section>
    ${!INFO.open ? '<div class="card warn-box banner">Online ordering is paused right now. Please call us to order.</div>' : ''}
    ${INFO.message ? `<div class="card notice banner">${esc(INFO.message)}</div>` : ''}
    <nav class="cats">${hasCakes ? '<a class="chip" href="#cat-cakes">🎂 Custom cakes</a>' : ''}${cats.map((c, i) => `<a class="chip" href="#cat-${i}">${esc(c)}</a>`).join('')}</nav>
    ${hasCakes ? `<h2 class="cat-title" id="cat-cakes">Custom cakes</h2><div class="grid"><div class="prod cake-card"><span class="emoji">🎂</span>
      <div class="grow"><div class="name">Design your own cake</div><div class="meta">Choose the size, sponge, filling, frosting and decorations, add a message and an inspiration photo.</div></div>
      <button class="btn primary" data-cake ${INFO.open ? '' : 'disabled'}>Start</button></div></div>` : ''}
    ${cats.map((c, i) => `<h2 class="cat-title" id="cat-${i}">${esc(c)}</h2><div class="grid">${products.filter(p => p.category === c).map(p => {
      const out = p.seasons?.length && !p.seasons.some(s => today <= s.end_date);
      return `<div class="prod"><div class="name">${p.kind === 'bundle' ? '🧺 ' : ''}${esc(p.name)}</div>
        <div class="price">${p.kind === 'bundle' && p.bundle.price_mode !== 'fixed' ? 'Choose your mix' : money(p.price)}</div>
        <div class="meta">${p.lead_days ? `Order ${p.lead_days} day${p.lead_days > 1 ? 's' : ''} ahead. ` : ''}${season(p) ? `Available ${esc(season(p))}.` : ''}</div>
        <button class="btn ${p.kind === 'bundle' ? '' : 'primary'}" data-add="${p.id}" ${INFO.open && !out ? '' : 'disabled'}>${p.kind === 'bundle' ? 'Choose' : 'Add'}</button></div>`;
    }).join('')}</div>`).join('')}
    <div class="spacer"></div>`;
  app.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.cake !== undefined) { const l = await cakeSheet(); if (l) addLine(l); return; }
    const p = products.find(x => x.id === Number(b.dataset.add));
    if (!p) return;
    if (p.kind === 'bundle') { const l = await bundleSheet(p); if (l) addLine(l); }
    else addLine({ product_id: p.id, name: p.name, qty: 1, unit: p.price });
  };
}

// ---------- Bundle chooser ----------
function bundleSheet(p, existing) {
  return new Promise(resolve => {
    const qty = {};
    for (const g of p.bundle.groups) {
      qty[g.id] = {};
      for (const it of existing?.details.groups.find(x => x.group_id === g.id)?.items || []) qty[g.id][it.product_id] = it.qty;
      if (!existing && g.items.length === 1 && g.min_qty === g.max_qty) qty[g.id][g.items[0].product_id] = g.max_qty;
    }
    const total = g => Object.values(qty[g.id]).reduce((s, n) => s + n, 0);
    const distinct = g => Object.values(qty[g.id]).filter(n => n > 0).length;
    const ok = g => { const t = total(g); return t >= g.min_qty && t <= g.max_qty && (!g.max_distinct || distinct(g) <= g.max_distinct) && (!g.min_each || Object.values(qty[g.id]).every(n => !n || n >= g.min_each)); };
    let done = false;
    const s = sheet(p.name, '<div id="bs"></div>', '<button class="btn primary big block" id="bs-add"></button>');
    const paint = () => {
      $('#bs', s.el).innerHTML = p.bundle.groups.map(g => {
        const t = total(g), fixed = g.items.length === 1 && g.min_qty === g.max_qty;
        const rule = [g.min_qty === g.max_qty ? `choose ${g.max_qty}` : `choose ${g.min_qty}–${g.max_qty}`, g.max_distinct ? `up to ${g.max_distinct} kinds` : '', g.min_each > 1 ? `at least ${g.min_each} of each` : ''].filter(Boolean).join(' · ');
        return `<div class="section" data-g="${g.id}"><div class="row"><h3 class="grow">${esc(g.name)}</h3><span class="badge ${ok(g) ? 'ok' : 'warn'}">${fixed ? 'Included' : `${t} / ${g.max_qty}`}</span></div>
          ${fixed ? '' : `<div class="small muted">${esc(rule)}</div>`}
          ${g.items.map(it => {
            const n = qty[g.id][it.product_id] || 0;
            const step = !n && g.min_each > 1 ? g.min_each : 1;
            const can = !fixed && !(!n && g.max_distinct && distinct(g) >= g.max_distinct) && t + step <= g.max_qty;
            return `<div class="bitem" data-p="${it.product_id}"><span class="grow">${esc(it.name)}${p.bundle.price_mode !== 'fixed' ? ` <span class="small muted">${money(it.price)}</span>` : ''}</span>
              ${fixed ? `<strong>${n}×</strong>` : `<span class="qty"><button data-d="-1" ${n ? '' : 'disabled'} aria-label="Less">−</button><span>${n}</span><button data-d="1" ${can ? '' : 'disabled'} aria-label="More">+</button></span>`}</div>`;
          }).join('')}</div>`;
      }).join('');
      const all = p.bundle.groups.every(ok);
      $('#bs-add', s.el).disabled = !all;
      $('#bs-add', s.el).textContent = all ? `Add · ${money(bundleEstimate(p, qty))}` : 'Finish choosing to add';
    };
    s.el.addEventListener('click', e => {
      const b = e.target.closest('[data-d]'); if (!b) return;
      const g = p.bundle.groups.find(x => x.id === Number(b.closest('[data-g]').dataset.g));
      const pid = Number(b.closest('[data-p]').dataset.p);
      const n = qty[g.id][pid] || 0, me = g.min_each > 1 ? g.min_each : 1;
      let next = n + Number(b.dataset.d);
      if (Number(b.dataset.d) > 0 && !n) next = me;
      if (Number(b.dataset.d) < 0 && n <= me) next = 0;
      qty[g.id][pid] = Math.max(0, next);
      paint();
    });
    $('#bs-add', s.el).onclick = () => {
      done = true; s.close();
      resolve({ product_id: p.id, name: p.name, qty: 1, unit: bundleEstimate(p, qty),
        details: { kind: 'bundle', groups: p.bundle.groups.map(g => ({ group_id: g.id, items: Object.entries(qty[g.id]).filter(([, n]) => n > 0).map(([pid, n]) => ({ product_id: Number(pid), qty: n, name: g.items.find(i => i.product_id === Number(pid))?.name })) })) } });
    };
    const obs = new MutationObserver(() => { if (!document.body.contains(s.el)) { obs.disconnect(); if (!done) resolve(null); } });
    obs.observe($('#sheet-root'), { childList: true });
    paint();
  });
}

// ---------- Cake designer ----------
async function resizeImage(file, max = 1600) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } finally { URL.revokeObjectURL(url); }
}
function cakeSheet() {
  return new Promise(resolve => {
    const templates = CAT.cake.templates.filter(t => t.sizes.length);
    const allowed = (list, size) => CAT.cake.selections.filter(s => s.list === list && !(size?.excluded || []).includes(s.id));
    const st = { tpl: templates[0], tiers: [], decorations: new Set(), photos: [] };
    const newTier = size => ({ size_id: size.id, flavor: allowed('flavor', size)[0]?.id, filling: allowed('filling', size)[0]?.id, frosting: allowed('frosting', size)[0]?.id });
    const fix = t => { const size = sizeOf(t.size_id); for (const [k, l] of [['flavor', 'flavor'], ['filling', 'filling'], ['frosting', 'frosting']]) if (!allowed(l, size).some(s => s.id === t[k])) t[k] = allowed(l, size)[0]?.id; };
    st.tiers = [newTier(st.tpl.sizes[Math.min(1, st.tpl.sizes.length - 1)])];
    let done = false;
    const s = sheet('Design your cake', `<div id="ck"></div>
      <div class="section"><h3>Decorations</h3><div class="chips" id="ck-deco">${allowed('decoration').map(d => `<button class="chip" data-deco="${d.id}">${esc(d.name)}${d.price ? ` · +${money(d.price)}` : ''}</button>`).join('')}</div></div>
      <div class="form section">
        <label class="field full">Message on the cake<input id="ck-ins" maxlength="60" placeholder="e.g. Happy Birthday Mom"></label>
        <label class="field">Message colour<input id="ck-col" maxlength="20" placeholder="e.g. gold"></label>
        <label class="field full">Anything else? (theme, colours, eggless…)<textarea id="ck-notes" rows="2" maxlength="300"></textarea></label></div>
      <div class="section"><h3>Inspiration photo <span class="small muted">optional</span></h3><div class="photos" id="ck-photos"></div>
        <label class="btn sm"><input type="file" id="ck-file" accept="image/*" hidden>📷 Add a photo</label> <span class="small muted" id="ck-up"></span></div>`,
      '<button class="btn primary big block" id="ck-add"></button>');
    const paint = () => {
      $('#ck', s.el).innerHTML = `${templates.length > 1 ? `<div class="seg" id="ck-tpl">${templates.map(t => `<button class="${t.id === st.tpl.id ? 'on' : ''}" data-tpl="${t.id}">${esc(t.name)}</button>`).join('')}</div>` : ''}
        ${st.tiers.map((t, i) => {
          const size = sizeOf(t.size_id);
          const pick = (k, list, label) => `<label class="field">${label}<select data-ti="${i}" data-k="${k}">${allowed(list, size).map(o => `<option value="${o.id}" ${o.id === t[k] ? 'selected' : ''}>${esc(o.name)}${o.price ? ` (+${money(o.price)})` : ''}</option>`).join('')}</select></label>`;
          return `<div class="tier-box section"><div class="row"><h3 class="grow">${st.tiers.length > 1 ? (i === 0 ? 'Bottom tier' : i === st.tiers.length - 1 ? 'Top tier' : `Tier ${i + 1}`) : 'Size'}</h3>
              ${st.tiers.length > 1 ? `<button class="btn sm" data-rm="${i}">Remove</button>` : ''}</div>
            <div class="opts">${st.tpl.sizes.map(z => `<button class="opt ${z.id === t.size_id ? 'sel' : ''}" data-ti="${i}" data-size="${z.id}"><strong>${esc(z.name)}</strong><small>${money(z.price)}${z.servings ? ` · serves ${z.servings}` : ''}</small></button>`).join('')}</div>
            <div class="form" style="margin-top:10px">${pick('flavor', 'flavor', 'Sponge')}${size.layers > 1 ? pick('filling', 'filling', 'Filling') : ''}${pick('frosting', 'frosting', 'Frosting')}</div></div>`;
        }).join('')}
        ${st.tpl.allow_tiers && st.tiers.length < 3 ? '<button class="btn block" id="ck-tier">+ Add a tier on top</button>' : ''}`;
      const servings = st.tiers.reduce((a, t) => a + (sizeOf(t.size_id)?.servings || 0), 0);
      $('#ck-add', s.el).textContent = `Add to basket · ${money(cakeEstimate(st))}${servings ? ` · serves ~${servings}` : ''}`;
      $('#ck-photos', s.el).innerHTML = st.photos.map(u => `<img src="${esc(u)}" alt="Your photo">`).join('');
    };
    s.el.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.tpl) { st.tpl = templates.find(t => t.id === Number(b.dataset.tpl)); st.tiers = [newTier(st.tpl.sizes[Math.min(1, st.tpl.sizes.length - 1)])]; return paint(); }
      if (b.dataset.size) { const t = st.tiers[Number(b.dataset.ti)]; t.size_id = Number(b.dataset.size); fix(t); return paint(); }
      if (b.dataset.rm) { st.tiers.splice(Number(b.dataset.rm), 1); return paint(); }
      if (b.id === 'ck-tier') {
        const top = st.tiers[st.tiers.length - 1];
        const idx = st.tpl.sizes.findIndex(z => z.id === top.size_id);
        const t = { ...top, size_id: st.tpl.sizes[Math.max(0, idx - 1)].id }; fix(t); st.tiers.push(t); return paint();
      }
      if (b.dataset.deco) { const id = Number(b.dataset.deco); st.decorations.has(id) ? st.decorations.delete(id) : st.decorations.add(id); b.classList.toggle('sel'); return paint(); }
    });
    s.el.addEventListener('change', async e => {
      const el = e.target;
      if (el.dataset.k) { st.tiers[Number(el.dataset.ti)][el.dataset.k] = Number(el.value); return paint(); }
      if (el.id === 'ck-file' && el.files[0]) {
        $('#ck-up', s.el).textContent = 'Uploading…';
        try { const { url } = await api('/upload', { method: 'POST', body: { data_url: await resizeImage(el.files[0]) } }); st.photos = [url]; paint(); $('#ck-up', s.el).textContent = ''; }
        catch (er) { $('#ck-up', s.el).textContent = er.message; }
        el.value = '';
      }
    });
    $('#ck-add', s.el).onclick = () => {
      const o = id => { const x = sel(id); return x ? { id: x.id, name: x.name } : null; };
      const tiers = st.tiers.map(t => {
        const size = sizeOf(t.size_id);
        return { size_id: size.id, size: size.name, servings: size.servings, layers: Array.from({ length: size.layers }, () => o(t.flavor)),
          fillings: Array.from({ length: size.layers - 1 }, () => o(t.filling)), frosting: o(t.frosting), decorations: [] };
      });
      const name = tiers.length > 1 ? `${tiers.length}-tier cake (${tiers.map(t => t.size).join(' + ')})` : `Custom cake – ${tiers[0].size}, ${tiers[0].layers[0].name}`;
      done = true; s.close();
      resolve({ product_id: null, name, qty: 1, unit: cakeEstimate(st), details: {
        kind: 'cake', version: 2, template_id: st.tpl.id, template: st.tpl.name, tiers, decorations: [...st.decorations].map(o),
        inscription: $('#ck-ins', s.el).value.trim(), inscription_color: $('#ck-col', s.el).value.trim(), notes: $('#ck-notes', s.el).value.trim(), photos: st.photos,
        servings: tiers.reduce((a, t) => a + (t.servings || 0), 0) } });
    };
    const obs = new MutationObserver(() => { if (!document.body.contains(s.el)) { obs.disconnect(); if (!done) resolve(null); } });
    obs.observe($('#sheet-root'), { childList: true });
    paint();
  });
}

// ---------- Basket ----------
const cakeLine = d => [d.tiers.map(t => `${t.size}, ${t.layers[0].name}`).join(' + '), d.inscription && `“${d.inscription}”`].filter(Boolean).join(' · ');
const bundleLine = d => d.groups.flatMap(g => g.items.map(i => `${i.qty}× ${i.name}`)).join(', ');
function viewBasket(app) {
  app.innerHTML = `<div class="spacer"></div><h1>Your basket</h1><div class="spacer"></div>
    <div class="card">${cart.length ? cart.map(l => `<div class="line" data-key="${l.key}">
        <div><strong>${esc(l.name)}</strong>${l.details ? `<div class="sub">${esc(l.details.kind === 'cake' ? cakeLine(l.details) : bundleLine(l.details))}</div>` : ''}</div>
        <span class="qty"><button data-q="-1" aria-label="Less">−</button><span>${l.qty}</span><button data-q="1" aria-label="More">+</button></span>
        <strong>${money(l.unit * l.qty)}</strong></div>`).join('')
      + `<div class="totals" style="margin-top:12px"><div><span>Subtotal</span><span>${money(cartSubtotal())}</span></div>
        <div class="small muted"><span>${INFO.tax_inclusive ? 'Prices include GST. Any delivery is added at checkout.' : 'Tax and any delivery are added at checkout.'}</span></div></div>`
      : '<div class="empty">Your basket is empty.</div>'}</div>
    <div class="spacer"></div>
    <div class="row"><a class="btn" href="#/">← Keep shopping</a><span class="grow"></span>${cart.length && INFO.open ? '<a class="btn primary big" href="#/checkout">Checkout →</a>' : ''}</div>`;
  app.onclick = e => {
    const b = e.target.closest('[data-q]'); if (!b) return;
    const l = cart.find(x => x.key === Number(b.closest('[data-key]').dataset.key));
    l.qty += Number(b.dataset.q);
    if (l.qty <= 0) cart = cart.filter(x => x !== l);
    saveCart(); viewBasket(app);
  };
}

// ---------- Checkout ----------
let form = (() => { try { return JSON.parse(localStorage.getItem('cg_me') || '{}'); } catch { return {}; } })();
form.fulfillment ||= 'pickup';
form.pickup_date ||= addDays(dateStr(new Date()), 2);
function viewCheckout(app) {
  if (!cart.length) { location.hash = '#/basket'; return; }
  const zones = INFO.delivery || [];
  const zone = zones.find(z => z.label === form.delivery_zone);
  const sub = cartSubtotal();
  // GST per line at the item's own rate (the server works it out again).
  const rateOf = l => (l.details?.kind === 'cake' ? CAT.cake.templates.find(t => t.id === Number(l.details.template_id))?.gst_rate
    : CAT.products.find(p => p.id === l.product_id)?.gst_rate) ?? (INFO.tax_rate || 0);
  const tax = round2(cart.reduce((s, l) => { const r = rateOf(l); return s + l.unit * l.qty * (INFO.tax_inclusive ? r / (100 + r) : r / 100); }, 0));
  const dc = form.fulfillment === 'delivery' ? zone?.amount || 0 : 0;
  const total = round2(sub + (INFO.tax_inclusive ? 0 : tax) + dc);
  const dueNow = INFO.payment === 'none' ? 0 : INFO.payment === 'full' || !INFO.deposit_pct ? total : Math.ceil(total * INFO.deposit_pct / 100);
  app.innerHTML = `<div class="spacer"></div><h1>Checkout</h1><div class="spacer"></div>
    <div class="card"><h2>Your details</h2><div class="form">
      <label class="field">Name<input id="co-name" autocomplete="name" value="${esc(form.name || '')}"></label>
      <label class="field">Mobile number<input id="co-phone" inputmode="tel" autocomplete="tel" placeholder="10-digit mobile" value="${esc(form.phone || '')}"></label>
      <label class="field full">Email <span class="small">(optional, for your receipt)</span><input id="co-email" type="email" autocomplete="email" value="${esc(form.email || '')}"></label>
      ${INFO.whatsapp ? `<label class="check full"><input type="checkbox" id="co-wa" ${form.whatsapp ? 'checked' : ''}> Send me order updates and payment links on WhatsApp</label>` : ''}
      <div class="hp" aria-hidden="true"><label>Website<input id="co-website" tabindex="-1" autocomplete="off"></label></div></div></div>
    <div class="spacer"></div>
    <div class="card"><h2>When & where</h2>
      ${INFO.outlets?.length > 1 ? `<p class="small">Collect from (or delivered by): <strong>${esc(INFO.outlets.find(o => o.id === OUTLET)?.name || '')}</strong> — change it at the top.</p>` : ''}
      ${zones.length ? `<div class="seg"><button data-f="pickup" class="${form.fulfillment === 'pickup' ? 'on' : ''}">🛍 Pick up</button><button data-f="delivery" class="${form.fulfillment === 'delivery' ? 'on' : ''}">🚚 Delivery</button></div><div class="spacer"></div>` : ''}
      <div class="form">
        <label class="field">Date<input id="co-date" type="date" min="${dateStr(new Date())}" value="${esc(form.pickup_date)}"></label>
        ${INFO.windows.length ? `<label class="field">Time<select id="co-window"><option value="">Choose a time</option>${INFO.windows.map(w => `<option ${w === form.pickup_window ? 'selected' : ''}>${esc(w)}</option>`).join('')}</select></label>` : ''}
        ${form.fulfillment === 'delivery' ? `<label class="field">Delivery area<select id="co-zone"><option value="">Choose your area</option>${zones.map(z => `<option value="${esc(z.label)}" ${z.label === form.delivery_zone ? 'selected' : ''}>${esc(z.label)} · ${money(z.amount)}</option>`).join('')}</select></label>
          <label class="field full">Delivery address<textarea id="co-addr" rows="2" maxlength="200">${esc(form.delivery_address || '')}</textarea></label>` : ''}
        <label class="field full">Notes for the bakery <span class="small">(optional)</span><input id="co-notes" maxlength="300" value="${esc(form.notes || '')}"></label>
      </div>
      <div id="co-rules" style="margin-top:10px"></div></div>
    <div class="spacer"></div>
    <div class="card"><h2>Total</h2><div class="totals">
      <div><span>Items</span><span>${money(sub)}</span></div><div><span>${INFO.tax_inclusive ? 'Incl. GST' : 'GST'}</span><span>${money(tax)}</span></div>
      ${dc ? `<div><span>Delivery</span><span>${money(dc)}</span></div>` : ''}
      <div class="grand"><span>Total</span><span>${money(total)}</span></div></div>
      <p class="small muted">${INFO.payment === 'none' ? 'Pay when you collect.' : INFO.payment === 'full' ? 'You pay the full amount now by UPI to confirm your order.'
        : `Pay a ${INFO.deposit_pct}% deposit (about ${money(dueNow)}) now by UPI to confirm; the rest when you collect.`} We'll confirm the final amount on the next screen.</p>
      <div class="err" id="co-err"></div>
      <button class="btn primary big block" id="co-go">Place order</button></div>
    <div class="spacer"></div>`;
  const read = () => {
    form = { ...form, whatsapp: $('#co-wa')?.checked || false, name: $('#co-name').value.trim(), phone: $('#co-phone').value.trim(), email: $('#co-email').value.trim(), pickup_date: $('#co-date').value,
      pickup_window: $('#co-window')?.value || '', delivery_zone: $('#co-zone')?.value || form.delivery_zone, delivery_address: $('#co-addr')?.value.trim() ?? form.delivery_address, notes: $('#co-notes').value.trim() };
    try { const { notes, ...keep } = form; localStorage.setItem('cg_me', JSON.stringify(keep)); } catch {}
  };
  const items = () => cart.map(l => ({ product_id: l.product_id, name: l.name, qty: l.qty, details: l.details }));
  const check = async () => {
    read();
    try {
      const r = await api('/check', { method: 'POST', body: { pickup_date: form.pickup_date, items: items() } });
      $('#co-rules').innerHTML = r.violations.length ? `<div class="warn-box"><strong>That date won't work:</strong><ul>${r.violations.map(v => `<li>${esc(v)}</li>`).join('')}</ul>
        ${r.earliest && r.earliest > form.pickup_date ? `<button class="btn sm" id="co-earliest">Use ${esc(fmtDate(r.earliest))}</button>` : ''}</div>` : `<div class="small" style="color:var(--ok)">✓ ${esc(fmtDate(form.pickup_date))} works.</div>`;
      $('#co-earliest')?.addEventListener('click', () => { form.pickup_date = r.earliest; viewCheckout(app); });
    } catch {}
  };
  app.onclick = e => { const b = e.target.closest('[data-f]'); if (b) { read(); form.fulfillment = b.dataset.f; viewCheckout(app); } };
  $('#co-date').onchange = check;
  $('#co-zone')?.addEventListener('change', () => { read(); viewCheckout(app); });
  $('#co-go').onclick = async () => {
    read();
    $('#co-err').textContent = '';
    const btn = $('#co-go'); btn.disabled = true; btn.textContent = 'Placing your order…';
    try {
      const r = await api('/order', { method: 'POST', body: { ...form, outlet_id: OUTLET || undefined, website: $('#co-website').value, items: items() } });
      cart = []; saveCart();
      try { const list = JSON.parse(localStorage.getItem('cg_orders') || '[]'); list.unshift(r.token); localStorage.setItem('cg_orders', JSON.stringify(list.slice(0, 10))); } catch {}
      location.hash = `#/order/${r.token}`;
    } catch (er) {
      $('#co-err').textContent = er.message;
      if (er.data?.violations) check();
      btn.disabled = false; btn.textContent = 'Place order';
    }
  };
  check();
}

// ---------- Order tracking ----------
async function viewOrder(app, token) {
  let o;
  try { o = await api(`/order/${encodeURIComponent(token)}`); } catch (e) { app.innerHTML = `<div class="spacer"></div><div class="card empty">${esc(e.message)}</div>`; return; }
  const steps = [['quote', 'Order placed'], ['open', 'Confirmed'], ['ready', 'Ready'], ['fulfilled', o.fulfillment === 'delivery' ? 'Delivered' : 'Collected']];
  const at = o.status === 'cancelled' ? -1 : steps.findIndex(([k]) => k === o.status);
  app.innerHTML = `<div class="spacer"></div>
    <div class="card"><div class="big-check">${o.status === 'cancelled' ? '✖' : o.status === 'quote' ? '🧾' : '✅'}</div>
      <h1 class="c">Order #${o.id} · ${esc(o.status_label)}</h1>
      <p class="c muted">${o.fulfillment === 'delivery' ? 'Delivery' : 'Pickup'} on ${esc(fmtDate(o.pickup_date))}${o.pickup_window ? `, ${esc(o.pickup_window)}` : ''}${o.delivery_address ? `<br>${esc(o.delivery_address)}` : ''}</p>
      ${o.status !== 'cancelled' ? `<div class="steps">${steps.map(([, l], i) => `<div class="${i <= at ? 'done' : ''}">${l}</div>`).join('')}</div>` : ''}
      ${o.pay ? `<div class="warn-box c"><strong>Pay ${money(o.pay.amount)} to confirm your order</strong><div class="spacer"></div>
        <a class="btn primary big block" href="${esc(o.pay.url)}">Pay now by UPI</a>
        <p class="small muted">We confirm your order as soon as the payment reaches us. Keep this page — it updates by itself.</p></div>` : ''}</div>
    <div class="spacer"></div>
    <div class="card"><h2>Your order</h2>${o.items.map(i => `<div class="line" style="grid-template-columns:1fr auto"><div>${i.qty} × ${esc(i.name)}${i.inscription ? `<div class="sub">“${esc(i.inscription)}”</div>` : ''}</div><strong>${money(i.line_total)}</strong></div>`).join('')}
      <div class="totals" style="margin-top:10px">${o.discount ? `<div><span>Discount</span><span>−${money(o.discount)}</span></div>` : ''}<div><span>${o.tax_inclusive ? 'Incl. tax' : 'Tax'}</span><span>${money(o.tax)}</span></div>
        ${o.delivery_charge ? `<div><span>Delivery</span><span>${money(o.delivery_charge)}</span></div>` : ''}<div class="grand"><span>Total</span><span>${money(o.total)}</span></div>
        <div><span>Paid</span><span>${money(o.paid)}</span></div>${o.balance > 0.009 ? `<div><strong>Still to pay</strong><strong>${money(o.balance)}</strong></div>` : ''}</div></div>
    <p class="c small muted">Questions? Call ${esc(INFO.phone || 'the bakery')} and quote order #${o.id}.</p>
    <div class="c"><a class="btn" href="#/">Order something else</a></div><div class="spacer"></div>`;
  // Refresh while waiting for the bakery to confirm the payment.
  clearTimeout(viewOrder.t);
  if (['quote', 'open', 'ready'].includes(o.status)) viewOrder.t = setTimeout(() => { if (location.hash === `#/order/${token}`) viewOrder(app, token); }, 30_000);
}

// ---------- Router ----------
async function route() {
  const app = $('#app');
  const h = location.hash.replace(/^#\/?/, '');
  if (h.startsWith('cat-')) return;   // in-page category jump
  window.scrollTo(0, 0);
  paintBar();
  if (h === 'basket') viewBasket(app);
  else if (h === 'checkout') viewCheckout(app);
  else if (h.startsWith('order/')) await viewOrder(app, h.slice(6));
  else viewMenu(app);
}
window.addEventListener('hashchange', route);
// With several shops, the customer picks where to collect; menu and prices follow that shop.
let OUTLET = (() => { try { return Number(localStorage.getItem('cg_outlet')) || 0; } catch { return 0; } })();
async function loadCatalog() {
  CAT = await api(`/catalog${OUTLET ? `?outlet=${OUTLET}` : ''}`);
  // Drop anything that's no longer sold here, and use this shop's prices.
  cart = cart.filter(l => !l.product_id || CAT.products.some(p => p.id === l.product_id));
  for (const l of cart) if (l.product_id && !l.details) l.unit = CAT.products.find(p => p.id === l.product_id).price;
  saveCart();
}
(async () => {
  try {
    INFO = await api('/info');
    if (!INFO.outlets?.some(o => o.id === OUTLET)) OUTLET = INFO.outlets?.[0]?.id || 0;
    await loadCatalog();
  } catch { $('#app').innerHTML = '<div class="empty">We can’t load the shop right now. Please try again shortly.</div>'; return; }
  document.title = `Order online · ${INFO.bakery_name}`;
  $('#shop-name').textContent = `🎂 ${INFO.bakery_name}`;
  if (INFO.outlets?.length > 1) {
    $('#shop-name').insertAdjacentHTML('afterend', `<label class="pickup-at small">📍 <select id="shop-outlet" aria-label="Collect from">${INFO.outlets.map(o => `<option value="${o.id}" ${o.id === OUTLET ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></label>`);
    $('#shop-outlet').onchange = async e => {
      OUTLET = Number(e.target.value);
      try { localStorage.setItem('cg_outlet', String(OUTLET)); } catch { /* private mode */ }
      await loadCatalog(); route();
    };
  }
  route();
})();
