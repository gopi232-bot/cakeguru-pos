// Parts of the cake form used in more than one place, and choosing what goes in a bundle.
import { api } from './api.js';
import { $, esc, fail, fmtDate, money, pad, round2, toast } from './basics.js';
import { askManager, modal } from './dialogs.js';
import { fmtSecs } from './shared.js';

// ---------- Cake order form: shared bits ----------
// Cake orders go straight to the kitchen: Waiting → Being made (a chef picked it up or was assigned) → Ready (prepared) → Fulfilled (delivered).
export const CAKE_STAGE = { punched: 'Waiting in kitchen', inprocess: 'Being made' };
// A booked cake that is still a quote hasn't reached the kitchen: it waits for its advance at the cashier.
export const stageBadge = o =>
  !o.stage
    ? ''
    : o.status === 'quote'
      ? '<span class="badge due">Waiting for advance</span>'
      : o.status === 'open'
        ? `<span class="badge stage-${o.stage}">${CAKE_STAGE[o.stage]}</span>`
        : '';
export const ADDON_CHARGE = { fixed: 'Fixed charge', per_unit: 'Per unit of cake', dynamic: 'Price typed at order' };
export const fmtQty = n => String(Math.round(Number(n) * 1000) / 1000);
// "4:30 pm" from "16:30"; anything else (an old pickup window) as it is.
export const fmtHM = t => {
  if (!/^\d{2}:\d{2}$/.test(t || '')) return t || '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'am' : 'pm'}`;
};
export const fmtWhen = dt => (dt ? `${fmtDate(dt.slice(0, 10))} ${fmtHM(dt.slice(11, 16))}` : '');
// R18: the kitchen's deadline is always 1 hour before delivery (the server sets the same).
export const kitchenByText = (date, time) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !/^\d{2}:\d{2}$/.test(time || '')) return '⏰ The kitchen will have it ready 1 hour before the delivery time';
  const by = new Date(Date.parse(`${date}T${time}:00Z`) - 3600000).toISOString().slice(0, 16).replace('T', ' ');
  return `⏰ Kitchen ready by <strong>${esc(fmtWhen(by))}</strong> (1 hour before delivery)`;
};
// Design photos: uploaded ones and the album designs picked.
export const cakePhotos = d => [...(d?.photos || []), ...(d?.album || []).map(a => a.photo)];
export async function resizeImage(file, max = 1600) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = () => rej(new Error(`Can't read ${file.name}`));
      img.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}
// Voice instructions: record, pause and stop in the browser; each note uploads when stopped. At most 3, each up to 3 minutes.
// `list` holds {url, secs} and is changed in place.
export function voiceRecorder(box, list) {
  box.innerHTML = `<div class="row"><button type="button" class="btn sm" data-rec>🎤 Record</button><button type="button" class="btn sm" data-pause hidden>⏸ Pause</button>
    <span class="small muted" data-rec-st></span></div><div class="voice-list" data-voice-list></div>`;
  const btn = $('[data-rec]', box),
    pauseBtn = $('[data-pause]', box);
  const status = t => {
    $('[data-rec-st]', box).textContent = t;
  };
  let rec = null;
  const paint = () => {
    $('[data-voice-list]', box).innerHTML = list
      .map(
        (v, i) => `<div class="voice-note"><span class="small">🎤 ${i + 1}${v.secs ? ` · ${fmtSecs(v.secs)}` : ''}</span>
      <audio controls preload="none" src="${esc(v.url)}"></audio><button type="button" class="btn sm danger" data-voice-del="${i}" aria-label="Remove voice note">×</button></div>`,
      )
      .join('');
    btn.disabled = !rec && list.length >= 3;
  };
  const elapsed = () => Math.round((rec.used + (rec.since ? Date.now() - rec.since : 0)) / 1000);
  const stop = () => {
    if (rec && rec.recorder.state !== 'inactive') rec.recorder.stop();
  };
  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      return toast(window.isSecureContext ? "This browser can't record audio" : 'Voice notes need the app on https:// (or on this computer)', true);
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return toast('Allow the microphone to record a voice note', true);
    }
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported?.(t)) || '';
    const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks = [];
    rec = {
      recorder,
      used: 0,
      since: Date.now(),
      timer: setInterval(() => {
        const s = elapsed();
        status(`${rec.since ? '⏺ Recording' : '⏸ Paused'} ${fmtSecs(s)}`);
        if (s >= 180 || !box.isConnected) stop(); // time limit, or the form was left
      }, 500),
    };
    recorder.ondataavailable = e => {
      if (e.data.size) chunks.push(e.data);
    };
    recorder.onstop = async () => {
      const secs = elapsed();
      clearInterval(rec.timer);
      stream.getTracks().forEach(t => t.stop());
      rec = null;
      btn.textContent = '🎤 Record';
      pauseBtn.hidden = true;
      const blob = new Blob(chunks, { type: (recorder.mimeType || type || 'audio/webm').split(';')[0] });
      if (!blob.size || !box.isConnected) {
        status('');
        return;
      }
      status('Saving…');
      try {
        const data_url = await new Promise((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => res(fr.result);
          fr.onerror = rej;
          fr.readAsDataURL(blob);
        });
        const { url } = await api('/uploads/audio', { method: 'POST', body: { data_url } });
        list.push({ url, secs });
        status('');
      } catch (er) {
        status('');
        fail(er);
      }
      paint();
    };
    recorder.start(1000);
    btn.textContent = '⏹ Stop';
    pauseBtn.hidden = false;
    pauseBtn.textContent = '⏸ Pause';
    status('⏺ Recording 0:00');
  };
  btn.onclick = () => (rec ? stop() : start());
  pauseBtn.onclick = () => {
    if (!rec) return;
    if (rec.since) {
      rec.recorder.pause();
      rec.used += Date.now() - rec.since;
      rec.since = 0;
      pauseBtn.textContent = '▶ Resume';
    } else {
      rec.recorder.resume();
      rec.since = Date.now();
      pauseBtn.textContent = '⏸ Pause';
    }
  };
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-voice-del]');
    if (b) {
      list.splice(Number(b.dataset.voiceDel), 1);
      paint();
    }
  });
  paint();
}
// Choose designs from the cake album. Resolves to the picked ids, or null if closed.
export function albumPicker(album, picked) {
  return new Promise(resolve => {
    const sel = new Set(picked);
    let done = false,
      cat = '',
      q = '';
    const cats = [...new Set(album.map(a => a.category).filter(Boolean))].sort();
    const m = modal({
      title: 'Choose from the cake album',
      xl: true,
      body: album.length
        ? `<div class="row"><select id="al-cat"><option value="">All categories</option>${cats.map(c => `<option>${esc(c)}</option>`).join('')}</select>
          <input id="al-q" class="grow" placeholder="Search designs"></div><div class="spacer"></div><div class="album-grid" id="al-grid"></div>`
        : '<div class="empty">The album is empty. A manager adds designs under Cake menu → Album in the dashboard.</div>',
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="al-done">Use <span id="al-n">${sel.size}</span> selected</button>`,
      onClose: () => {
        if (!done) resolve(null);
      },
    });
    const paint = () => {
      const g = $('#al-grid', m.el);
      if (!g) return;
      const list = album.filter(a => (!cat || a.category === cat) && (!q || `${a.name} ${a.category}`.toLowerCase().includes(q)));
      g.innerHTML =
        list
          .map(
            a => `<button type="button" class="album-tile ${sel.has(a.id) ? 'sel' : ''}" data-aid="${a.id}">
        <img src="${esc(a.photo)}" alt="" loading="lazy"><span class="small">${esc(a.name || a.category || `Design ${a.id}`)}${a.min_qty ? ` · min ${fmtQty(a.min_qty)} kg` : ''}</span></button>`,
          )
          .join('') || '<div class="empty">No designs match.</div>';
      $('#al-n', m.el).textContent = sel.size;
    };
    $('#al-cat', m.el)?.addEventListener('change', e => {
      cat = e.target.value;
      paint();
    });
    $('#al-q', m.el)?.addEventListener('input', e => {
      q = e.target.value.trim().toLowerCase();
      paint();
    });
    m.el.addEventListener('click', e => {
      const t = e.target.closest('[data-aid]');
      if (!t) return;
      const id = Number(t.dataset.aid);
      sel.has(id) ? sel.delete(id) : sel.add(id);
      paint();
    });
    $('#al-done', m.el).onclick = () => {
      done = true;
      m.close();
      resolve([...sel]);
    };
    paint();
  });
}
// Three-way choice when the advance is short of the deposit: go back, save as a quote, or a manager confirms.
export function shortAdvance(need, pct) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: 'Advance is short',
      body: `<p>Orders are confirmed with at least ${pct}% advance: <strong>${money(need)}</strong>.</p>
        <p class="small muted">Saved as a quote, the order stays off the kitchen list until the advance is paid. A supervisor can confirm it now instead.</p>`,
      foot: `<button class="btn" data-close>Go back</button><button class="btn" id="sa-quote">Save as quote</button><button class="btn primary" id="sa-pin">Manager confirms</button>`,
      onClose: () => {
        if (!done) resolve(null);
      },
    });
    $('#sa-quote', m.el).onclick = () => {
      done = true;
      m.close();
      resolve('quote');
    };
    $('#sa-pin', m.el).onclick = async () => {
      done = true;
      m.close();
      resolve(await askManager([`Advance below ${pct}% (${money(need)})`], { action: 'Confirm order' }));
    };
  });
}
// ---------- Bundle picker ----------
// Rules per group: choose between min_qty and max_qty items, at most max_distinct different ones,
// and at least min_each of any item chosen. Pricing mirrors priceBundle() on the server.
export const groupRule = g =>
  [
    g.min_qty === g.max_qty ? `choose ${g.max_qty}` : `choose ${g.min_qty}–${g.max_qty}`,
    g.max_distinct ? `up to ${g.max_distinct} different` : '',
    g.min_each > 1 ? `at least ${g.min_each} of each` : '',
  ]
    .filter(Boolean)
    .join(' · ');
export function bundlePicker(product, existing) {
  return new Promise(resolve => {
    const def = product.bundle;
    if (!def?.groups?.length) {
      toast('This bundle has no choices set up yet', true);
      return resolve(null);
    }
    const mode = def.price_mode;
    // qty[groupId][productId]
    const qty = {};
    for (const g of def.groups) {
      qty[g.id] = {};
      const prior = existing?.details?.groups?.find(x => x.group_id === g.id);
      for (const it of prior?.items || []) qty[g.id][it.product_id] = it.qty;
      // A single fixed item is simply included.
      if (!prior && g.items.length === 1 && g.min_qty === g.max_qty) qty[g.id][g.items[0].product_id] = g.max_qty;
    }
    const total = g => Object.values(qty[g.id]).reduce((s, n) => s + n, 0);
    const distinct = g => Object.values(qty[g.id]).filter(n => n > 0).length;
    const groupOk = g => {
      const t = total(g);
      if (t < g.min_qty || t > g.max_qty) return false;
      if (g.max_distinct && distinct(g) > g.max_distinct) return false;
      if (g.min_each && Object.values(qty[g.id]).some(n => n > 0 && n < g.min_each)) return false;
      return true;
    };
    const sum = () => def.groups.reduce((s, g) => s + g.items.reduce((a, it) => a + (qty[g.id][it.product_id] || 0) * it.price, 0), 0);
    const unit = () => round2(mode === 'fixed' ? product.price : mode === 'sum_plus' ? sum() + def.upcharge : sum());

    let done = false;
    const m = modal({
      title: product.name,
      wide: true,
      body: `<div id="bp-groups"></div>
        <div class="form" style="margin-top:12px">
          <label class="field">Quantity<input id="bp-qty" type="number" min="1" value="${esc(existing?.qty || 1)}"></label>
          <label class="field full">Notes (packing, gift message…)<input id="bp-notes" value="${esc(existing?.details?.notes)}"></label>
        </div>`,
      foot: `<div class="grow" id="bp-price"></div><button class="btn" data-close>Cancel</button><button class="btn primary big" id="bp-add">${existing ? 'Update' : 'Add to order'}</button>`,
      onClose: () => {
        if (!done) resolve(null);
      },
    });

    const paint = () => {
      $('#bp-groups', m.el).innerHTML = def.groups
        .map(g => {
          const t = total(g),
            full = t >= g.max_qty,
            d = distinct(g);
          const fixedOne = g.items.length === 1 && g.min_qty === g.max_qty;
          return `<div class="card bundle-group ${groupOk(g) ? 'ok' : ''}" data-gid="${g.id}">
          <div class="row"><h3 class="grow">${esc(g.name)}</h3>
            <span class="badge ${groupOk(g) ? 'paid' : 'open'}">${fixedOne ? 'Included' : `${t} / ${g.max_qty}`}</span></div>
          ${fixedOne ? '' : `<div class="small muted">${esc(groupRule(g))}</div>`}
          ${g.max_qty > 1 && !fixedOne ? `<div class="hbar"><div style="width:${Math.min(100, (t / g.max_qty) * 100)}%"></div></div>` : ''}
          <div class="bundle-items">${g.items
            .map(it => {
              const n = qty[g.id][it.product_id] || 0;
              const blockedNew = !n && g.max_distinct && d >= g.max_distinct;
              const step = !n && g.min_each > 1 ? g.min_each : 1;
              const canAdd = !fixedOne && !blockedNew && t + step <= g.max_qty;
              return `<div class="bundle-item ${n ? 'sel' : ''}" data-pid="${it.product_id}">
              <span class="grow">${esc(it.name)}${mode !== 'fixed' ? ` <span class="muted small">${money(it.price)}</span>` : ''}${it.active ? '' : ' <span class="badge low">hidden</span>'}</span>
              ${fixedOne ? `<strong>${n}×</strong>` : `<div class="qty"><button data-d="-1" ${n ? '' : 'disabled'}>−</button><span>${n}</span><button data-d="1" ${canAdd ? '' : 'disabled'}>+</button></div>`}
            </div>`;
            })
            .join('')}</div>
        </div>`;
        })
        .join('');
      const q = Math.max(1, Number($('#bp-qty', m.el).value) || 1);
      $('#bp-price', m.el).innerHTML = `<strong>${money(unit() * q)}</strong>
        <span class="muted small">${mode === 'fixed' ? 'fixed price' : mode === 'sum_plus' ? `items ${money(sum())} + packaging ${money(def.upcharge)}` : 'sum of items'}${q > 1 ? ` · ${q} × ${money(unit())}` : ''}</span>`;
      $('#bp-add', m.el).disabled = !def.groups.every(groupOk);
    };

    m.el.addEventListener('click', e => {
      const b = e.target.closest('[data-d]');
      if (!b) return;
      const g = def.groups.find(x => x.id === Number(b.closest('[data-gid]').dataset.gid));
      const pid = Number(b.closest('[data-pid]').dataset.pid);
      const n = qty[g.id][pid] || 0;
      const minEach = g.min_each > 1 ? g.min_each : 1;
      let next = n + Number(b.dataset.d);
      // Jump straight to/from the minimum per item so staff never sit in an invalid state.
      if (Number(b.dataset.d) > 0 && n === 0) next = minEach;
      if (Number(b.dataset.d) < 0 && n <= minEach) next = 0;
      qty[g.id][pid] = Math.max(0, next);
      paint();
    });
    $('#bp-qty', m.el).addEventListener('input', paint);
    $('#bp-add', m.el).onclick = () => {
      const groups = def.groups.map(g => ({
        group_id: g.id,
        name: g.name,
        items: g.items.filter(it => qty[g.id][it.product_id] > 0).map(it => ({ product_id: it.product_id, name: it.name, qty: qty[g.id][it.product_id] })),
      }));
      done = true;
      m.close();
      resolve({
        product_id: product.id,
        name: product.name,
        qty: Math.max(1, Number($('#bp-qty', m.el).value) || 1),
        unit_price: unit(),
        details: { kind: 'bundle', version: 1, bundle_id: product.id, price_mode: mode, groups, notes: $('#bp-notes', m.el).value.trim() },
      });
    };
    paint();
  });
}
