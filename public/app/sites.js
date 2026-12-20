// Screen: Sites and the cloud copy.
import { api } from './api.js';
import { $, $$, APP, S, esc, fail, fmtDateTime, money, toast, todayStr, views } from './basics.js';
import { downloadApi } from './bill-extras.js';
import { confirmBox, modal } from './dialogs.js';
import { can } from './sign-in.js';

// On a site server: whether its work has reached the cloud copy. On the cloud copy: every site's figures and when each last reported.
// R129: the BakeWise cloud's own screens are in operator.js, loaded on the cloud only. They draw the menu too.
export let operator = null;
export const loadOperator = () =>
  operator ||
  (operator = import('../operator.js').then(m =>
    m.createOperator({ S, $, $$, esc, api, APP, can, money, modal, toast, fail, confirmBox, downloadApi, todayStr }),
  ));
views.bw = async (main, params) => (await loadOperator()).show(main, params);
views.sites = async main => {
  const go = () => views.sites(main);
  const st = await api('/sync/status');
  if (st.role === 'site') {
    const behind = st.pending > 0;
    main.innerHTML = `<div class="toolbar"><h1>🌐 Sites & cloud copy</h1></div>
      <p class="muted">This computer is <strong>site ${st.site_no}${st.site_name ? ` · ${esc(st.site_name)}` : ''}</strong>. It bills on its own and sends its work to the cloud copy whenever the internet is up. Billing never waits for this.</p>
      <div class="grid g4">
        <div class="card kpi"><div class="v">${behind ? `⏳ ${st.pending}` : '✅'}</div><div class="l">${behind ? `Changes waiting to send${st.oldest_waiting ? `, since ${esc(fmtDateTime(st.oldest_waiting))}` : ''}` : 'Everything has reached the cloud copy'}</div></div>
        <div class="card kpi"><div class="v">${esc(st.last_ok_at ? fmtDateTime(st.last_ok_at) : 'Never')}</div><div class="l">Last sent</div></div>
      </div><div class="spacer"></div>
      <div class="card"><p>Cloud copy: <strong>${esc(st.hub_url)}</strong> · key ending …${esc(st.key_fingerprint)}</p>
        ${st.last_error ? `<p class="warn-text">Last try ${esc(fmtDateTime(st.last_try_at))}: ${esc(st.last_error)}. It keeps trying by itself.</p>` : ''}
        ${can('admin') ? '<button class="btn" id="si-send">Send now</button>' : ''}</div>`;
    $('#si-send')?.addEventListener('click', async () => {
      try {
        const r = await api('/sync/send', { method: 'POST' });
        toast(r.result.ok ? 'Sent' : `Not sent: ${r.result.error}`, !r.result.ok);
        go();
      } catch (e) {
        fail(e);
      }
    });
    return;
  }
  main.innerHTML = `<div class="toolbar"><h1>🌐 Sites & cloud copy</h1></div>
    <p class="muted">This computer is not linked to a cloud copy, so it works on its own as it always has. To link it, add it as a site on your bakery's cloud copy first and bring the site key here. Linking needs the internet once.</p>
    ${
      can('admin')
        ? `<div class="card"><h2>Link this computer as a site</h2><div class="form">
      <label class="field">Cloud copy address<input id="se-url" placeholder="https://" autocomplete="off"></label>
      <label class="field">Site number<input type="number" id="se-no" min="1" max="99999"></label>
      <label class="field">Site key<input type="password" id="se-key" autocomplete="off"></label></div>
      <p class="small muted">From now on, new records here get numbers in this site's own range, and everything already on this computer is sent up once.</p>
      <button class="btn primary" id="se-go">Link as a site</button></div>`
        : '<p class="muted">The owner links it.</p>'
    }`;
  $('#se-go')?.addEventListener('click', async () => {
    try {
      await api('/sync/enrol', {
        method: 'POST',
        body: { hub_url: $('#se-url').value.trim(), site_no: Number($('#se-no').value), token: $('#se-key').value.trim() },
      });
      toast('Linked. Sending to the cloud copy');
      go();
    } catch (e) {
      fail(e);
    }
  });
};
