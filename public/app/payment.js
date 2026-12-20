// Taking a payment, asking for one, and choosing the customer.
import { api } from './api.js';
import { $, $$, METHODS, S, esc, fail, fmtDate, money, round2, staff, toast } from './basics.js';
import { modal } from './dialogs.js';
import { loyalty } from './navigation.js';
import { balanceOf } from './shared.js';

// ---------- Payment requests ----------
export const depositDue = o =>
  Math.max(0, Math.ceil(round2(Math.max((o.total * (Number(S.settings.deposit_required_pct) || 0)) / 100, Number(o.advance_due) || 0) - o.paid))); // R28
export function requestPayment(o) {
  return new Promise(resolve => {
    const bal = balanceOf(o);
    const dep = o.status === 'quote' ? depositDue(o) : 0;
    let done = false;
    const m = modal({
      title: `Request payment · #${o.id}`,
      body: `<label class="field">Amount to request<input id="rq-amt" type="number" min="1" step="1" value="${dep || bal}"></label>
        <div class="row small" style="margin-top:8px">${dep && dep < bal ? `<button class="btn sm" data-amt="${dep}">Deposit ${money(dep)}</button>` : ''}<button class="btn sm" data-amt="${bal}">Full balance ${money(bal)}</button></div>
        ${S.settings.upi_id ? '' : '<p class="small warn-text">No UPI ID set yet — the link will show the amount but no UPI button. Add it in Settings → Payments.</p>'}`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="rq-go">Create link</button>`,
      onClose: () => {
        if (!done) resolve(null);
      },
    });
    m.el.addEventListener('click', e => {
      const b = e.target.closest('[data-amt]');
      if (b) $('#rq-amt', m.el).value = b.dataset.amt;
    });
    $('#rq-go', m.el).onclick = async () => {
      try {
        const pr = await api(`/orders/${o.id}/payment-requests`, { method: 'POST', body: { amount: Number($('#rq-amt', m.el).value), taken_by: staff() } });
        done = true;
        m.close();
        showRequest(o, pr);
        resolve(pr);
        if (pr.whatsapp) toast('Payment link sent to the customer on WhatsApp');
      } catch (er) {
        fail(er);
      }
    };
  });
}
export function showRequest(o, pr) {
  const digits = String(o.customer_phone || '').replace(/\D/g, '');
  const wa = digits.length === 10 ? `91${digits}` : digits;
  const first = String(o.customer_name || '').split(' ')[0];
  const text = `Hi ${first}, please pay ${money(pr.amount)} for your ${S.settings.bakery_name} order #${o.id}${o.pickup_date ? ` (${fmtDate(o.pickup_date)})` : ''}: ${pr.url}${S.settings.upi_id ? `\nUPI ID: ${S.settings.upi_id}` : ''}`;
  const localOnly = !S.settings.public_url && /\/\/(localhost|127\.|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(pr.url);
  const m = modal({
    title: `Payment link · ${money(pr.amount)}`,
    body: `${pr.upi ? `<img class="qr-img" src="/pay/${esc(pr.token)}/qr.svg" alt="UPI QR code">` : ''}
      <label class="field">Link<input id="sr-url" readonly value="${esc(pr.url)}"></label>
      ${localOnly ? '<p class="small warn-text">This link only opens on your shop network. To send it to customers, put the app online and set its public address in Settings → Payments.</p>' : ''}
      <p class="small muted">Customers can scan the QR at the counter too. When the money arrives, open the order and press “Mark paid”.</p>`,
    foot: `<button class="btn" id="sr-copy">📋 Copy message</button>
      ${wa ? `<a class="btn" target="_blank" rel="noopener" href="https://wa.me/${esc(wa)}?text=${encodeURIComponent(text)}">💬 WhatsApp</a>` : ''}
      <a class="btn" target="_blank" rel="noopener" href="${esc(pr.url)}">Open page</a>
      <button class="btn primary" data-close>Done</button>`,
  });
  $('#sr-copy', m.el).onclick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Message copied');
    } catch {
      $('#sr-url', m.el).select();
      toast('Select and copy the link', true);
    }
  };
}
// ---------- Payment modal ----------
// Resolves to an array of {amount, method}, or null if dismissed.
export function payModal({ title = 'Take payment', due, minimum = due, suggestions = [], platform = '', wallet = 0, only = null }) {
  return new Promise(resolve => {
    const pays = [];
    const methods = only || [
      ...(platform ? [['online', `🛵 Paid on ${platform}`]] : []),
      ...METHODS,
      ...(wallet > 0.009 ? [['wallet', `👛 Wallet (${money(wallet)})`]] : []),
      ['gift', '🎁 Gift card'],
    ];
    let method = platform ? 'online' : 'cash',
      done = false;
    const m = modal({
      title,
      body: `
        <div class="pay-due"><span class="muted">Amount due</span><strong id="pm-due"></strong></div>
        <div class="pay-methods">${methods.map(([k, l]) => `<button class="opt ${k === method ? 'sel' : ''}" data-method="${k}">${l}</button>`).join('')}</div>
        <div class="spacer"></div>
        <div class="row">
          <label class="field grow">Amount<input id="pm-amt" type="number" min="0" step="0.01" inputmode="decimal"></label>
          <label class="field grow" id="pm-tender-wrap">Cash tendered<input id="pm-tender" type="number" min="0" step="1" inputmode="decimal" placeholder="optional"></label>
          <label class="field grow" id="pm-ref-wrap" style="display:none">Gift card code<input id="pm-ref" maxlength="20" style="text-transform:uppercase" placeholder="GC…"></label>
        </div>
        <div class="row small" id="pm-quick"></div>
        <div id="pm-change" class="change"></div>
        <div id="pm-list"></div>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn" id="pm-split">Split: add another</button><button class="btn primary big" id="pm-done">Done</button>`,
      onClose: () => {
        if (!done) resolve(null);
      },
    });
    const amt = $('#pm-amt', m.el),
      tender = $('#pm-tender', m.el);
    const remaining = () => round2(due - pays.reduce((s, p) => s + p.amount, 0));
    const paint = () => {
      const rem = remaining();
      $('#pm-due', m.el).textContent = money(rem);
      $('#pm-tender-wrap', m.el).style.display = method === 'cash' ? '' : 'none';
      $('#pm-ref-wrap', m.el).style.display = method === 'gift' ? '' : 'none';
      $$('[data-method]', m.el).forEach(b => b.classList.toggle('sel', b.dataset.method === method));
      $('#pm-quick', m.el).innerHTML = [['Full', rem], ...suggestions.filter(([, v]) => v <= rem + 0.001)]
        .map(([l, v]) => `<button class="btn sm" data-quick="${v}">${esc(l)} ${money(v)}</button>`)
        .join('');
      $('#pm-list', m.el).innerHTML = pays.length
        ? `<table class="small"><tbody>${pays
            .map(
              (p, i) =>
                `<tr><td>${esc(p.method.toUpperCase())}${p.ref ? ` ${esc(p.ref)}` : ''}</td><td class="num">${money(p.amount)}</td><td class="right"><button class="btn sm danger" data-del="${i}">✕</button></td></tr>`,
            )
            .join('')}</tbody></table>`
        : '';
      const t = Number(tender.value),
        a = Number(amt.value);
      $('#pm-change', m.el).textContent = method === 'cash' && t > 0 && a > 0 && t >= a ? `Change to give: ${money(t - a)}` : '';
    };
    const addCurrent = () => {
      const a = round2(amt.value);
      if (!(a > 0)) return true;
      if (a > remaining() + 0.001) {
        toast('Amount is more than what is due', true);
        return false;
      }
      if (method === 'wallet' && a > wallet + 0.001) {
        toast(`The wallet has only ${money(wallet)}`, true);
        return false;
      }
      const ref = $('#pm-ref', m.el).value.trim().toUpperCase();
      if (method === 'gift' && !ref) {
        toast('Enter the gift card code', true);
        $('#pm-ref', m.el).focus();
        return false;
      }
      pays.push({ amount: a, method, ...(method === 'gift' ? { ref } : {}) });
      $('#pm-ref', m.el).value = '';
      amt.value = '';
      tender.value = '';
      return true;
    };
    amt.value = remaining() || '';
    m.el.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.method) {
        method = b.dataset.method;
        paint();
      }
      if (b.dataset.quick) {
        amt.value = b.dataset.quick;
        paint();
      }
      if (b.dataset.del) {
        pays.splice(Number(b.dataset.del), 1);
        amt.value = remaining();
        paint();
      }
    });
    amt.addEventListener('input', paint);
    tender.addEventListener('input', () => {
      // Tendering more than due auto-fills the amount with what's due.
      if (Number(tender.value) > 0 && !Number(amt.value)) amt.value = remaining();
      paint();
    });
    $('#pm-split', m.el).onclick = () => {
      if (addCurrent()) {
        amt.value = remaining() || '';
        paint();
      }
    };
    $('#pm-done', m.el).onclick = () => {
      if (!addCurrent()) return;
      const sum = round2(pays.reduce((s, p) => s + p.amount, 0));
      if (sum < minimum - 0.001) {
        toast(`At least ${money(minimum)} is required`, true);
        return;
      }
      done = true;
      m.close();
      resolve(pays);
    };
    paint();
    setTimeout(() => amt.select(), 30);
  });
}
// ---------- Customer picker ----------
export function customerForm(c = {}) {
  return `<div class="form">
    <label class="field">Name *<input name="name" value="${esc(c.name)}" required></label>
    <label class="field">Phone<input name="phone" value="${esc(c.phone)}" inputmode="tel"></label>
    <label class="field">Email<input name="email" type="email" value="${esc(c.email)}"></label>
    <label class="field">Birthday<input name="birthday" type="date" value="${esc(c.birthday)}"></label>
    <label class="field full">Address<input name="address" value="${esc(c.address)}"></label>
    <label class="field">Locality / area<input name="locality" maxlength="60" value="${esc(c.locality)}" placeholder="e.g. Anna Nagar"></label>
    <label class="field">Type<select name="type"><option value="retail">Retail</option><option value="wholesale" ${c.type === 'wholesale' ? 'selected' : ''}>Wholesale</option></select></label>
    <label class="field">Wholesale discount %<input name="discount_pct" type="number" min="0" max="100" value="${esc(c.discount_pct ?? 0)}"></label>
    <label class="check full"><input type="checkbox" name="loyalty_member" ${c.loyalty_member ? 'checked' : ''}> Member of the loyalty program</label>
    <label class="check full"><input type="checkbox" name="whatsapp_opt_in" ${c.whatsapp_opt_in ? 'checked' : ''}> Agreed to order updates on WhatsApp</label>
    <label class="field full">Notes<textarea name="notes" rows="2">${esc(c.notes)}</textarea></label>
  </div>`;
}
export const readForm = el => {
  const out = {};
  $$('input, select, textarea', el).forEach(i => {
    if (!i.name) return;
    out[i.name] = i.type === 'checkbox' ? i.checked : i.value;
  });
  return out;
};
export function pickCustomer() {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: 'Customer',
      body: `<div class="row"><input id="cp-q" class="grow" placeholder="Search name, phone or email" autofocus><button class="btn" id="cp-new">+ New customer</button></div>
        <div id="cp-list" class="cp-list"></div><div id="cp-form"></div>`,
      onClose: () => {
        if (!done) resolve(null);
      },
    });
    const pick = c => {
      done = true;
      m.close();
      resolve(c);
    };
    const search = async () => {
      const q = $('#cp-q', m.el).value.trim();
      const list = await api(`/customers?q=${encodeURIComponent(q)}`);
      $('#cp-list', m.el).innerHTML = list.length
        ? list
            .slice(0, 40)
            .map(
              c => `
        <button class="cp-row" data-id="${c.id}">
          <span><strong>${esc(c.name)}</strong> ${c.type === 'wholesale' ? '<span class="badge">Wholesale</span>' : ''} ${c.loyalty_member ? `<span class="badge loyal">★ ${c.loyalty_points}</span>` : ''}</span>
          <span class="muted small">${esc(c.phone || '')} ${esc(c.email || '')}</span>
        </button>`,
            )
            .join('')
        : `<div class="empty">No match. Add them as a new customer.</div>`;
      $$('.cp-row', m.el).forEach(b => (b.onclick = () => pick(list.find(c => c.id === Number(b.dataset.id)))));
    };
    let t;
    $('#cp-q', m.el).addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(search, 180);
    });
    $('#cp-new', m.el).onclick = () => {
      const q = $('#cp-q', m.el).value.trim();
      const guess = /^[\d +-]{6,}$/.test(q) ? { phone: q } : { name: q };
      $('#cp-list', m.el).innerHTML = '';
      $('#cp-form', m.el).innerHTML =
        customerForm({ ...guess, loyalty_member: loyalty().enabled }) +
        `<div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn primary" id="cp-save">Save customer</button></div>`;
      $('#cp-save', m.el).onclick = async () => {
        try {
          pick(await api('/customers', { method: 'POST', body: readForm($('#cp-form', m.el)) }));
        } catch (e) {
          fail(e);
        }
      };
    };
    search().catch(fail);
  });
}
