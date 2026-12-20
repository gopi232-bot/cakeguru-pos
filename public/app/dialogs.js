// Pop-up boxes: a form, a reason, yes or no, and a manager's PIN.
import { api } from './api.js';
import { $, esc, toast } from './basics.js';

// ---------- Modal ----------
export function modal({ title, body = '', foot = '', wide = false, xl = false, onClose }) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal ${xl ? 'xl' : wide ? 'wide' : ''}" role="dialog" aria-modal="true">
    <div class="modal-head"><h2>${esc(title)}</h2><button class="x" data-close aria-label="Close">×</button></div>
    <div class="modal-body">${body}</div>
    ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
  </div>`;
  const close = () => {
    bg.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = e => {
    if (e.key === 'Escape') close();
  };
  bg.addEventListener('click', e => {
    if (e.target === bg || e.target.closest('[data-close]')) close();
  });
  document.addEventListener('keydown', onKey);
  $('#modal-root').append(bg);
  return { el: bg, close, body: $('.modal-body', bg), foot: $('.modal-foot', bg) };
}
// Asks for a required reason; resolves to the text, or null if cancelled.
export function askReason(title, label, okLabel = 'OK') {
  return new Promise(resolve => {
    let done = false;
    const finish = v => {
      if (!done) {
        done = true;
        resolve(v);
      }
    };
    const m = modal({
      title,
      body: `<label class="field full">${esc(label)} *<input id="rs-text" maxlength="200"></label>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn danger" id="rs-go">${esc(okLabel)}</button>`,
      onClose: () => finish(null),
    });
    const box = $('#rs-text', m.el);
    box.focus();
    $('#rs-go', m.el).onclick = () => {
      const v = box.value.trim();
      if (!v) {
        toast('Enter the reason', true);
        return box.focus();
      }
      finish(v);
      m.close();
    };
  });
}
export function confirmBox(message, okLabel = 'OK', danger = false) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title: 'Please confirm',
      body: `<p>${esc(message)}</p>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(okLabel)}</button>`,
      onClose: () => {
        if (!done) resolve(false);
      },
    });
    $('[data-ok]', m.el).onclick = () => {
      done = true;
      m.close();
      resolve(true);
    };
  });
}
// ---------- Manager override ----------
// Asks for the manager PIN (checked with the server) to push through the listed problems.
export function askManager(reasons, { title = 'Manager override', action = 'Override' } = {}) {
  return new Promise(resolve => {
    let done = false;
    const m = modal({
      title,
      body: `<p>This can't go through as it is:</p><ul class="reasons">${reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul>
        <label class="field">Manager PIN<input id="mg-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8"></label>
        <div id="mg-err" class="small err-text"></div>`,
      foot: `<button class="btn" data-close>Go back</button><button class="btn primary" id="mg-ok">${esc(action)}</button>`,
      onClose: () => {
        if (!done) resolve(null);
      },
    });
    const go = async () => {
      const pin = $('#mg-pin', m.el).value.trim();
      if (!pin) return;
      const r = await api('/manager-check', { method: 'POST', body: { pin } }).catch(() => ({ ok: false }));
      if (!r.ok) {
        $('#mg-err', m.el).textContent = r.error || 'Not a supervisor’s PIN';
        $('#mg-pin', m.el).select();
        return;
      }
      done = true;
      m.close();
      resolve(pin);
    };
    $('#mg-ok', m.el).onclick = go;
    $('#mg-pin', m.el).addEventListener('keydown', e => {
      if (e.key === 'Enter') go();
    });
    setTimeout(() => $('#mg-pin', m.el).focus(), 30);
  });
}
// Runs fn(pin). If the server answers with rule problems, asks for the PIN and retries once.
export async function withOverride(fn, pin) {
  try {
    return await fn(pin);
  } catch (e) {
    if (e.data?.code !== 'RULES' || pin) throw e;
    const got = await askManager(e.data.violations);
    return got ? fn(got) : null;
  }
}
