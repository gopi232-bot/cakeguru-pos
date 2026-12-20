// Screen: New sale.
import { api } from './api.js';
import { $, $$, S, esc, money, round2, toast, views } from './basics.js';
import { cart, nextLineKey, restoreCart } from './cart.js';
import { modal } from './dialogs.js';
import { bundlePicker } from './item-pickers.js';
import { loyalty } from './navigation.js';
import { billLines, paintCart } from './pos-bill.js';
import { foodDot } from './shared.js';
import { can, codeAmount, featureOn, has, moduleOn } from './sign-in.js';

export let posCat = 'All',
  posQ = '';
// The GST rate of a cart line: its product's or cake template's own rate, else the shop default (the server re-checks).
export function gstRateOf(l) {
  const def = Number(S.settings.tax_rate) || 0;
  if (l.details?.kind === 'cake') return S.cake.templates.find(t => t.id === Number(l.details.template_id))?.gst_rate ?? def;
  const p = l.product_id && (S.products.find(x => x.id === l.product_id) || S.allProducts?.find(x => x.id === l.product_id));
  return p?.gst_rate ?? def;
}
export const WA_LABEL = { confirmed: 'Order confirmed', payment_link: 'Payment link', paid: 'Payment received', ready: 'Ready', reminder: 'Reminder' };
// Expiry warning for a product: expired stock first, then what expires today.
export const expiryBadge = p =>
  p.expired_qty > 0
    ? `<span class="badge due" title="Past best-before: sell or waste">⚠ ${p.expired_qty} expired</span>`
    : p.expiring_today > 0
      ? `<span class="badge open" title="Best-before is today">${p.expiring_today} expire today</span>`
      : '';
// "GST 5%: ₹12 · GST 18%: ₹9" from an order's items. When prices include GST it is shown as "Incl. GST".
export const gstWord = o => (o.tax_inclusive ? 'Incl. GST' : 'GST');
export const pricesInclTax = () => S.settings.prices_include_tax === '1';
export function gstBreakdown(o) {
  const by = new Map();
  for (const i of o.items || []) if (i.tax_amount) by.set(i.tax_rate, round2((by.get(i.tax_rate) || 0) + i.tax_amount));
  return [...by.entries()].sort((a, b) => a[0] - b[0]);
}
export const GST_CHOICES = [0, 5, 12, 18, 28];
export const gstSelect = (
  name,
  value,
  idAttr = '',
) => `<select ${idAttr || `name="${name}"`}><option value="">Shop default (${esc(S.settings.tax_rate)}%)</option>
  ${GST_CHOICES.map(r => `<option value="${r}" ${value !== null && value !== undefined && value !== '' && Number(value) === r ? 'selected' : ''}>${r}%</option>`).join('')}</select>`;
// A non-chargeable (NC) line keeps its menu price on screen but is billed at 0.
export const linePrice = l => (l.nc ? 0 : l.unit_price);
export function cartTotals() {
  const sub = round2(billLines().reduce((s, l) => s + l.qty * linePrice(l), 0));
  // The server works out buy-get and automatic offers; /offers/check tells the till what it will give.
  const off = cart.offer && cart.offer.value > 0 && (cart.offer.code === cart.discount.code || (!cart.discount.code && cart.offer.auto)) ? cart.offer : null;
  const manual = off ? Math.min(sub, off.value) : cart.discount.code ? codeAmount(cart.discount, sub) : 0;
  const loyal = cart.rewards * loyalty().rewardValue;
  const disc = Math.min(sub, round2(manual + loyal));
  const incl = pricesInclTax();
  const tax = round2(
    billLines().reduce((s, l) => {
      const v = l.qty * linePrice(l),
        net = v - (sub ? (disc * v) / sub : 0),
        r = gstRateOf(l);
      return s + (incl ? (net * r) / (100 + r) : (net * r) / 100);
    }, 0),
  );
  const dc = cart.mode === 'order' && cart.fulfillment === 'delivery' ? round2(cart.delivery_charge) : 0;
  const exact = round2(sub - disc + (incl ? 0 : tax) + dc);
  const ro = round2(Math.round(exact) - exact); // R28
  return { sub, manual, loyal, disc, tax, dc, incl, ro, total: round2(exact + ro), offer: off };
}
export function addLine(line) {
  if (line.product_id && (!line.details || line.details.kind === 'choice')) {
    const key = JSON.stringify(line.details || null);
    const same = cart.lines.find(l => l.product_id === line.product_id && JSON.stringify(l.details || null) === key && l.unit_price === line.unit_price);
    if (same) {
      same.qty += line.qty;
      return;
    }
  }
  cart.lines.push({ ...line, key: nextLineKey() });
}
views.pos = async main => {
  restoreCart();
  [S.products, S.discountCodes, S.counters, S.held] = await Promise.all([
    api('/products'),
    api('/discount-codes').catch(() => []),
    api('/kitchen-counters').catch(() => []),
    api('/held-carts').catch(() => []),
  ]);
  if (!featureOn('bundles')) S.products = S.products.filter(p => p.kind !== 'bundle');
  // Another till may have added to, billed or cancelled the table since.
  if (cart.tab)
    cart.tab = await api(`/tabs/${cart.tab.id}`)
      .then(t => (t.status === 'open' ? t : null))
      .catch(() => null);
  const cats = ['All', ...new Set(S.products.map(p => p.category))];
  const noBilling = !has('bill.sale') && !has('bill.tables') && !has('bill.orders');
  main.innerHTML = `<div class="pos">
    <div class="pos-bill">
      <input id="pos-q" placeholder="Code or name, e.g. 101 ↵" value="${esc(posQ)}" autocomplete="off">
      <div class="card cart" id="pos-cart"></div>
    </div>
    <div class="pos-products">
      ${noBilling ? `<div class="card notice">${can('admin') ? 'Admins don’t record sales.' : 'You don’t have billing rights.'} You can look things up here; a biller signs in to bill.</div>` : ''}
      <div class="tabs" id="pos-cats">${cats.map(c => `<button class="tab ${c === posCat ? 'active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <div class="products-grid" id="pos-grid"></div>
    </div>
  </div>`;

  const paintGrid = () => {
    const q = posQ.toLowerCase();
    // A number searches short codes (across all categories); words search names.
    const isCode = /^\d+$/.test(q);
    const list = S.products.filter(
      p =>
        !p.wholesale_only &&
        (isCode ? String(p.code ?? '').startsWith(q) : (posCat === 'All' || p.category === posCat) && (!q || p.name.toLowerCase().includes(q))),
    );
    if (isCode) list.sort((a, b) => (String(a.code) === q ? -1 : 0) - (String(b.code) === q ? -1 : 0) || a.code - b.code);
    // The custom cake builder sits with the cakes: under All and Party Cakes, or when a search matches it.
    const cakeTile = !moduleOn('cakes') ? false : q ? 'custom cake'.includes(q) : posCat === 'All' || /party cakes?/i.test(posCat);
    $('#pos-grid').innerHTML =
      (cakeTile
        ? `<button class="product-tile cake-tile" data-cake>
        <span class="name">🎂 Custom cake</span><span class="stock" title="Flavour, weight, design, delivery">Flavour, weight, design, delivery…</span><span class="price">New order</span></button>`
        : '') +
      list
        .map(p => {
          if (p.kind === 'bundle') {
            const rule = p.bundle?.groups?.map(g => g.name).join(' + ') || '';
            return `<button class="product-tile bundle-tile" data-pid="${p.id}">
            <span class="name">${p.code != null ? `<span class="pcode">${p.code}</span> ` : ''}🧺 ${esc(p.name)}</span><span class="stock" title="${esc(rule)}">${esc(rule)}</span>
            <span class="price">${p.bundle?.price_mode === 'fixed' ? money(p.price) : 'Choose'}</span></button>`;
          }
          if (p.variations?.length)
            return `<button class="product-tile" data-pid="${p.id}">
          <span class="name">${p.code != null ? `<span class="pcode">${p.code}</span> ` : ''}${foodDot(p)}${esc(p.name)}</span><span class="stock">${esc(p.variations.map(v => v.name).join(' · '))}</span>
          <span class="price">from ${money(Math.min(...p.variations.map(v => v.price)))}</span></button>`;
          const low = p.track_stock && p.stock <= p.low_stock;
          return `<button class="product-tile ${p.track_stock && p.stock <= 0 ? 'out' : ''}" data-pid="${p.id}">
          <span class="name">${p.code != null ? `<span class="pcode">${p.code}</span> ` : ''}${foodDot(p)}${esc(p.name)}</span>
          ${p.track_stock ? `<span class="stock ${low ? 'low' : ''}" title="${p.stock} in stock">${p.expired_qty > 0 ? `${p.stock} · ⚠ ${p.expired_qty} expired` : p.expiring_today > 0 ? `${p.stock} · ${p.expiring_today} exp. today` : `${p.stock} in stock`}</span>` : '<span class="stock">Made to order</span>'}
          ${p.addons?.length ? '<span class="stock">+ add-ons</span>' : ''}<span class="price">${money(p.price)}${p.by_weight ? '/kg' : ''}</span></button>`;
        })
        .join('');
  };
  paintGrid();
  paintCart();

  $('#pos-cats').onclick = e => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    posCat = b.dataset.cat;
    $$('#pos-cats .tab').forEach(t => t.classList.toggle('active', t === b));
    paintGrid();
  };
  $('#pos-q').oninput = e => {
    posQ = e.target.value;
    paintGrid();
  };
  // Type a short code and press Enter: the item goes in the cart and the box clears for the next code.
  $('#pos-q').onkeydown = async e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = posQ.trim();
    const p = /^\d+$/.test(q) ? S.products.find(x => !x.wholesale_only && String(x.code) === q) : null;
    if (!p) return q && /^\d+$/.test(q) && toast(`No item with code ${q}`, true);
    posQ = '';
    e.target.value = '';
    paintGrid();
    await addProduct(p);
    $('#pos-q')?.focus();
  };
  $('#pos-grid').onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.cake !== undefined) {
      location.hash = '#/cakeorder';
      return;
    }
    await addProduct(S.products.find(x => x.id === Number(b.dataset.pid)));
  };
  async function addProduct(p) {
    if (p.kind === 'bundle') {
      const line = await bundlePicker(p);
      if (!line) return;
      addLine(line);
      return paintCart();
    }
    if (p.variations?.length || p.addons?.length) {
      const line = await choicePicker(p);
      if (!line) return;
      addLine({ ...line, qty: 1 });
      return paintCart();
    }
    if (p.by_weight) {
      const kg = await weightBox(p);
      if (!kg) return;
      cart.lines.push({ product_id: p.id, name: p.name, qty: kg, unit_price: p.price, key: nextLineKey() });
      return paintCart();
    }
    addLine({ product_id: p.id, name: p.name, qty: 1, unit_price: p.price });
    paintCart();
  }
};
// R78: choose the variation and the add-ons. Resolves to a bill line without its quantity, or null.
export function choicePicker(p, existing) {
  return new Promise(resolve => {
    let out = null,
      variation = existing?.details?.variation || (p.variations.length === 1 ? p.variations[0].name : null);
    const ticked = new Set((existing?.details?.addons || []).map(a => a.name));
    const build = () => {
      const v = p.variations.find(x => x.name === variation),
        addons = p.addons.filter(a => ticked.has(a.name)),
        base = v ? v.price : p.price;
      return {
        product_id: p.id,
        name: v ? `${p.name} (${v.name})` : p.name,
        unit_price: round2(base + addons.reduce((s, a) => s + a.price, 0)),
        details: { kind: 'choice', variation: v?.name || null, base, addons },
      };
    };
    const m = modal({
      title: p.name,
      body: `${p.food_type ? `<p class="small muted">${foodDot(p)}${esc(p.food_type)}</p>` : ''}
        ${p.variations.length ? `<h3>Choose one</h3><div class="opt-grid">${p.variations.map(v => `<button type="button" class="opt ${v.name === variation ? 'sel' : ''}" data-v="${esc(v.name)}"><strong>${esc(v.name)}</strong><span class="p">${money(v.price)}</span></button>`).join('')}</div>` : ''}
        ${p.addons.length ? `<h3>Add-ons</h3><div class="chips">${p.addons.map(a => `<label class="check chip"><input type="checkbox" data-a="${esc(a.name)}" ${ticked.has(a.name) ? 'checked' : ''}> ${esc(a.name)} <span class="muted">+${money(a.price)}</span></label>`).join('')}</div>` : ''}`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="cp-ok"></button>`,
      onClose: () => resolve(out),
    });
    const paint = () => {
      $('#cp-ok', m.el).textContent = `${existing ? 'Save' : 'Add to bill'}${!p.variations.length || variation ? ` · ${money(build().unit_price)}` : ''}`;
    };
    const done = () => {
      if (p.variations.length && !variation) return toast('Choose one first', true);
      out = build();
      m.close();
    };
    m.el.addEventListener('click', e => {
      const b = e.target.closest('[data-v]');
      if (!b) return;
      variation = b.dataset.v;
      $$('[data-v]', m.el).forEach(x => x.classList.toggle('sel', x === b));
      paint();
      if (!p.addons.length) done(); // nothing more to ask, so the one tap adds it
    });
    m.el.addEventListener('change', e => {
      if (!e.target.dataset.a) return;
      if (e.target.checked) ticked.add(e.target.dataset.a);
      else ticked.delete(e.target.dataset.a);
      paint();
    });
    $('#cp-ok', m.el).onclick = done;
    paint();
  });
}
export const isWeighed = l => !!(l.product_id && S.products?.find(x => x.id === l.product_id)?.by_weight);
export const fmtKg = kg => `${Number(kg).toFixed(3)} kg`;
// The weight of a loose item: quick weights, or typed in grams or kg. Resolves to kg (3 decimals), or null.
export function weightBox(p, current) {
  return new Promise(resolve => {
    let out = null,
      unit = 'g';
    const m = modal({
      title: `${p.name} · ${money(p.price)}/kg`,
      body: `<div class="pay-methods">${[
        [0.1, '100 g'],
        [0.25, '250 g'],
        [0.5, '500 g'],
        [1, '1 kg'],
      ]
        .map(([kg, l]) => `<button type="button" class="opt" data-kg="${kg}">${l}<br><span class="small muted">${money(round2(kg * p.price))}</span></button>`)
        .join('')}</div>
        <div class="spacer"></div><div class="row"><input id="wb-v" class="grow" type="number" min="0" step="any" inputmode="decimal" placeholder="Weight" value="${current ? round2(current * 1000) : ''}">
          <div class="seg"><button type="button" class="on" data-unit="g">g</button><button type="button" data-unit="kg">kg</button></div></div>
        <p class="small muted" id="wb-amt"></p>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="wb-ok">Add</button>`,
      onClose: () => resolve(out),
    });
    const kg = () => {
      const v = Number($('#wb-v', m.el).value);
      return v > 0 ? Math.round((unit === 'g' ? v / 1000 : v) * 1000) / 1000 : 0;
    };
    const paint = () => {
      const k = kg();
      $('#wb-amt', m.el).textContent = k ? `${fmtKg(k)} · ${money(round2(k * p.price))}` : '';
    };
    const done = k => {
      if (!(k > 0)) return toast('Enter the weight', true);
      out = k;
      m.close();
    };
    m.el.addEventListener('click', e => {
      const q = e.target.closest('[data-kg]');
      if (q) return done(Number(q.dataset.kg));
      const u = e.target.closest('[data-unit]');
      if (u) {
        unit = u.dataset.unit;
        $$('[data-unit]', m.el).forEach(b => b.classList.toggle('on', b === u));
        paint();
      }
    });
    $('#wb-v', m.el).oninput = paint;
    $('#wb-v', m.el).onkeydown = e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        done(kg());
      }
    };
    $('#wb-ok', m.el).onclick = () => done(kg());
    setTimeout(() => $('#wb-v', m.el).focus(), 30);
    paint();
  });
}
