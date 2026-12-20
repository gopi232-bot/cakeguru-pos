// Screen: Stock, and the morning bake.
import { api } from './api.js';
import { $, $$, S, esc, fail, fmtDate, fmtDateTime, lines, toast, todayStr, views } from './basics.js';
import { modal } from './dialogs.js';
import { outletName } from './outlets.js';
import { expiryBadge } from './pos.js';

// ----- Stock: one product, and the morning bake -----
export async function stockDialog(p, after) {
  const [moves, batches] = await Promise.all([api(`/products/${p.id}/movements`), p.shelf_life_days != null ? api(`/products/${p.id}/batches`) : []]);
  const reasons = lines(S.settings.waste_reasons);
  const kinds = [
    ['baked', 'Baked (add)'],
    ['received', 'Received (add)'],
    ['waste', 'Waste (remove)'],
    ['staff', 'Staff use (remove)'],
    ['count', 'Physical count (set total)'],
    ['adjust', 'Other adjustment (+/−)'],
  ];
  const m = modal({
    title: `Stock · ${p.name}`,
    wide: true,
    body: `<p>In stock now: <strong>${p.stock}</strong></p>
      <div class="form"><label class="field">What happened<select id="sk-kind">${kinds.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
        <label class="field">Quantity<input id="sk-qty" type="number" step="1"></label>
        ${p.shelf_life_days != null ? `<label class="field" id="sk-expwrap">Best before <span class="muted">(default: ${p.shelf_life_days === 0 ? 'today' : `${p.shelf_life_days} day${p.shelf_life_days > 1 ? 's' : ''}`})</span><input id="sk-exp" type="date" min="${todayStr()}"></label>` : ''}
        <label class="field full" id="sk-rwrap">Reason<select id="sk-rsel"><option value=""></option>${reasons.map(r => `<option>${esc(r)}</option>`).join('')}</select><input id="sk-rtxt" placeholder="Reason" hidden></label></div>
      ${
        p.shelf_life_days != null
          ? `<h3 style="margin-top:14px">Batches, oldest first</h3>${
              batches.length
                ? `<table class="small"><thead><tr><th>Made</th><th>Best before</th><th class="num">Left</th></tr></thead><tbody>
        ${batches.map(b => `<tr><td>${esc(fmtDate(b.made_on))}</td><td class="${b.expires_on < todayStr() ? 'diff-bad' : b.expires_on === todayStr() ? 'diff-bad' : ''}">${esc(fmtDate(b.expires_on))}${b.expires_on < todayStr() ? ' · expired' : b.expires_on === todayStr() ? ' · today' : ''}</td><td class="num">${b.qty_left}</td></tr>`).join('')}</tbody></table>`
                : '<p class="muted small">No stock in batches.</p>'
            }`
          : ''
      }
      <h3 style="margin-top:14px">History</h3>
      <div class="table-wrap" style="max-height:260px"><table class="small"><thead><tr><th>When</th><th>What</th><th class="num">Qty</th><th>Reason</th><th>By</th></tr></thead><tbody>
        ${
          moves
            .map(
              x => `<tr><td>${esc(fmtDateTime(x.created_at))}</td><td>${esc(x.kind_label)}${x.late ? ' <span class="badge">late</span>' : ''}${x.order_id ? ` <span class="muted">#${x.order_id}</span>` : ''}</td>
          <td class="num">${x.qty > 0 ? '+' : ''}${x.qty}</td><td>${esc(x.reason || '')}</td><td>${esc(x.created_by || '')}</td></tr>`,
            )
            .join('') || '<tr><td colspan="5" class="muted">No movements yet</td></tr>'
        }
      </tbody></table></div>`,
    foot: '<button class="btn" data-close>Close</button><button class="btn primary" id="sk-go">Save</button>',
  });
  const kindSel = $('#sk-kind', m.el);
  const syncReason = () => {
    const k = kindSel.value;
    $('#sk-rwrap', m.el).hidden = !['waste', 'adjust', 'count'].includes(k);
    $('#sk-rsel', m.el).hidden = k !== 'waste';
    $('#sk-rtxt', m.el).hidden = k === 'waste';
    $('#sk-qty', m.el).placeholder = k === 'count' ? 'Total on the shelf' : k === 'adjust' ? 'e.g. -2 or 5' : 'How many';
    if ($('#sk-expwrap', m.el)) $('#sk-expwrap', m.el).hidden = !['baked', 'received'].includes(k);
  };
  kindSel.onchange = syncReason;
  syncReason();
  $('#sk-go', m.el).onclick = async () => {
    const kind = kindSel.value,
      q = Number($('#sk-qty', m.el).value);
    const reason = kind === 'waste' ? $('#sk-rsel', m.el).value : $('#sk-rtxt', m.el).value;
    try {
      const expires = (['baked', 'received'].includes(kind) && $('#sk-exp', m.el)?.value) || undefined;
      await api(`/products/${p.id}/stock`, { method: 'POST', body: kind === 'adjust' ? { kind, delta: q, reason } : { kind, qty: q, reason, expires } });
      m.close();
      toast('Stock updated');
      after();
    } catch (e) {
      fail(e);
    }
  };
}
export async function bakeDialog(after) {
  const prods = (await api('/products')).filter(p => p.track_stock && p.kind !== 'bundle');
  const m = modal({
    title: 'Add baked stock',
    wide: true,
    body: `<p class="small muted">Enter what just came out of the oven. It is added to stock now.</p>
      <div class="table-wrap" style="max-height:60vh"><table><thead><tr><th>Product</th><th class="num">In stock</th><th class="num">Baked</th></tr></thead><tbody>
      ${prods.map(p => `<tr><td>${esc(p.name)}</td><td class="num">${p.stock}</td><td class="num"><input type="number" min="0" step="1" data-bake="${p.id}" style="width:90px"></td></tr>`).join('')}
      </tbody></table></div>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="bk-go">Add to stock</button>',
  });
  $('#bk-go', m.el).onclick = async () => {
    const items = $$('[data-bake]', m.el)
      .map(i => ({ product_id: Number(i.dataset.bake), qty: Number(i.value) || 0 }))
      .filter(i => i.qty > 0);
    try {
      await api('/stock/bulk', { method: 'POST', body: { kind: 'baked', items } });
      m.close();
      toast(`Added ${items.length} product${items.length > 1 ? 's' : ''} to stock`);
      after?.();
    } catch (e) {
      fail(e);
    }
  };
}
// ---------- Stock (POS): this outlet's shelf ----------
views.stock = async main => {
  const prods = (await api('/products')).filter(p => p.track_stock && p.kind !== 'bundle');
  main.innerHTML = `
    <div class="toolbar"><h1>Stock${S.multi ? ` · ${esc(outletName(S.outletId))}` : ''}</h1><span class="grow"></span>
      <input id="st-q" placeholder="Search" style="max-width:220px"></div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>Product</th><th>Category</th><th class="num">In stock</th><th></th></tr></thead><tbody>
      ${
        prods
          .map(
            p => `<tr data-pid="${p.id}" data-name="${esc(p.name.toLowerCase())}"><td><strong>${esc(p.name)}</strong></td><td class="muted">${esc(p.category)}</td>
        <td class="num"><span class="${p.stock <= p.low_stock ? 'badge low' : ''}">${p.stock}</span> ${expiryBadge(p)}</td>
        <td class="right"><button class="btn sm" data-stock>Waste, count or receive…</button></td></tr>`,
          )
          .join('') || '<tr><td colspan="4" class="muted">No products keep stock. Turn on “Track stock” for a product in the dashboard.</td></tr>'
      }
    </tbody></table></div>
    <p class="small muted">Waste needs a reason. A physical count sets the total; the difference is recorded. Everything appears in the Wastage and Stock movements reports.</p>`;
  const go = () => views.stock(main);
  $('#st-q').oninput = e => {
    const q = e.target.value.trim().toLowerCase();
    $$('tr[data-pid]', main).forEach(r => {
      r.hidden = q && !r.dataset.name.includes(q);
    });
  };
  main.onclick = e => {
    const b = e.target.closest('[data-stock]');
    if (b)
      stockDialog(
        prods.find(p => p.id === Number(b.closest('tr').dataset.pid)),
        go,
      );
  };
};
