// Screen: Staff.
import { api } from './api.js';
import { $, $$, S, addDays, esc, fail, fmtDate, fmtDateTime, toast, todayStr, views } from './basics.js';
import { confirmBox, modal } from './dialogs.js';
import { outletSelect } from './outlets.js';
import { CLOCK_LABEL, ROLE_LABEL, can, featureOn, paintUserBox, roleOffered, timeOf } from './sign-in.js';

// #/staff (team) · #/staff/time (timesheets)
export const hrs = n => `${(Number(n) || 0).toFixed(2)} h`;
export const dtLocal = s => (s ? s.replace(' ', 'T').slice(0, 16) : '');
export let tsRange = null;
views.staff = async (main, [sub = can('admin') ? 'team' : 'time'] = []) => {
  const head = `<div class="toolbar"><h1>Staff</h1><div class="tabs">
    <a class="tab ${sub === 'team' ? 'active' : ''}" href="#/staff/team">Team</a>${featureOn('timeclock') && !S.settings.cloud_server ? `<a class="tab ${sub === 'time' ? 'active' : ''}" href="#/staff/time">Time sheets</a>` : ''}
    ${can('admin') && !S.settings.cloud_server ? `<a class="tab ${sub === 'devices' ? 'active' : ''}" href="#/staff/devices">Devices</a>` : ''}</div></div>`;
  return sub === 'time' ? timesheets(main, head) : sub === 'devices' && can('admin') ? devices(main, head) : team(main, head);
};
export async function devices(main, head) {
  const { devices: list, local } = await api('/devices');
  const trust = S.settings.require_trusted_device === '1',
    lan = S.settings.trust_local_network === '1';
  main.innerHTML = `${head}
    <div class="toolbar"><span class="grow muted small">${
      trust
        ? `Staff can sign in ${lan ? 'on the shop’s own Wi-Fi, and ' : ''}on the devices below. Everywhere else the app asks for a setup code. The shop, portal and payment pages are open to everyone.`
        : '⚠ Any device can reach the staff sign-in (Settings → Security & backups). Turn on trusted devices before the app goes online.'
    }</span>
      <button class="btn primary" id="dv-code">+ Set up a device</button></div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>Device</th><th>Set up by</th><th>Added</th><th>Last used</th><th></th></tr></thead><tbody>
      ${
        list
          .map(
            d => `<tr class="${d.revoked_at ? 'inactive' : ''}" data-did="${d.id}">
        <td><strong>${esc(d.name)}</strong>${d.this_device ? ' <span class="muted small">(this device)</span>' : ''}${d.revoked_at ? ' <span class="badge">Removed</span>' : ''}</td>
        <td>${esc(d.created_by || '')}</td><td class="small">${esc(fmtDateTime(d.created_at))}</td>
        <td class="small">${d.last_seen ? esc(fmtDateTime(d.last_seen)) : '<span class="muted">never</span>'}</td>
        <td class="right">${S.multi && !d.revoked_at ? `${outletSelect(`dv-o-${d.id}`, d.outlet_id, { blank: 'Outlet: by person' })} ` : ''}${d.revoked_at ? '' : '<button class="btn sm danger" data-revoke>Remove</button>'}</td></tr>`,
          )
          .join('') || '<tr><td colspan="5" class="muted">No devices yet</td></tr>'
      }
    </tbody></table></div>
    <p class="small muted">You are ${local ? 'on the shop’s own network' : 'connected from outside the shop'}. A removed device is signed out at once and needs a new code.
      Lost every device? On the server run <code>npm run device-code</code>.</p>`;
  const go = () => devices(main, head);
  $('#dv-code').onclick = async () => {
    try {
      const r = await api('/devices/code', { method: 'POST' });
      modal({
        title: 'Device setup code',
        body: `<p>On the new phone, tablet or laptop, open <strong>${esc(S.settings.public_url || location.origin)}</strong> and enter:</p>
        <div class="setup-code">${esc(r.code)}</div>
        <p class="small muted">Works once, for ${r.minutes} minutes. Share it only with the person setting up the device.</p>`,
        foot: '<button class="btn primary" data-close>Done</button>',
        onClose: go,
      });
    } catch (e) {
      fail(e);
    }
  };
  main.onchange = async e => {
    const s = e.target.closest('select[id^="dv-o-"]');
    if (!s) return;
    try {
      await api(`/devices/${s.id.slice(5)}/outlet`, { method: 'POST', body: { outlet_id: s.value || null } });
      toast('Device outlet saved');
    } catch (er) {
      fail(er);
    }
  };
  main.onclick = async e => {
    const b = e.target.closest('[data-revoke]');
    if (!b) return;
    const d = list.find(x => x.id === Number(b.closest('[data-did]').dataset.did));
    if (!(await confirmBox(`Remove “${d.name}”? It will need a new setup code to sign in again.`, 'Remove', true))) return;
    try {
      await api(`/devices/${d.id}/revoke`, { method: 'POST' });
      toast('Device removed');
      go();
    } catch (er) {
      fail(er);
    }
  };
}
export async function team(main, head) {
  const staffList = await api('/staff');
  main.innerHTML = `${head}
    <div class="toolbar"><span class="grow muted small">Everyone signs in on the POS with their own PIN; a supervisor's PIN approves what someone isn't allowed to do. Admins, managers and wholesale staff can also have a dashboard sign-in. No roles = time clock only.</span>
      ${can('admin') ? '<button class="btn primary" id="sf-new">+ Add staff</button>' : ''}</div>
    <div class="card table-wrap" style="padding:0"><table><thead><tr><th>Name</th><th>Roles</th><th>Clock</th><th>Last sign-in</th><th></th></tr></thead><tbody>
      ${staffList
        .map(
          u => `<tr class="${u.active ? '' : 'inactive'}" data-uid="${u.id}">
        <td><strong>${esc(u.name)}</strong>${u.active ? '' : ' <span class="badge">Inactive</span>'}${u.default_pin ? ' <span class="badge due">PIN 1234</span>' : ''}${u.id === S.user.id ? ' <span class="muted small">(you)</span>' : ''}</td>
        <td>${u.roles.length ? u.roles.map(r => `<span class="badge role-${r}">${ROLE_LABEL[r]}</span>`).join(' ') : '<span class="muted small">Time clock only</span>'}
          ${Object.keys(u.rights || {}).length ? `<span class="small muted" title="Rights changed from the role">· ${Object.keys(u.rights).length} right${Object.keys(u.rights).length > 1 ? 's' : ''} changed</span>` : ''}
          ${u.can_dashboard && u.login && u.has_password ? `<div class="small muted" title="Dashboard sign-in">📊 ${esc(u.login)}${u.totp_on ? ' · 🔐 codes on' : ''}</div>` : ''}</td>
        <td>${u.clock.state === 'out' ? '<span class="muted small">Out</span>' : `<span class="badge ${u.clock.state === 'in' ? 'paid' : 'open'}">${CLOCK_LABEL[u.clock.state]}</span> <span class="small muted">since ${timeOf(u.clock.since)}</span>`}</td>
        <td class="small">${u.last_login ? esc(fmtDateTime(u.last_login)) : '<span class="muted">never</span>'}</td>
        <td class="right">${can('admin') ? '<button class="btn sm" data-edit>Edit</button>' : ''}</td></tr>`,
        )
        .join('')}
    </tbody></table></div>
    <p class="small muted">Roles: <strong>Admin</strong> everything incl. settings, staff and rights, except recording sales · <strong>Manager</strong> billing, cancellations, refunds, reports, products, time sheets, approvals ·
      <strong>Biller</strong> bills, tables and orders, sends them to the cashier · <strong>Cashier</strong> collects payments and advances, drawer and day · <strong>Wholesale</strong> wholesale orders & standing orders. Each person's rights can be changed under Edit → Rights.</p>`;
  const go = () => team(main, head);
  main.onclick = e => {
    const b = e.target.closest('[data-edit]');
    if (b)
      editStaff(
        staffList.find(u => u.id === Number(b.closest('[data-uid]').dataset.uid)),
        go,
      );
  };
  $('#sf-new')?.addEventListener('click', () => editStaff({ roles: ['biller'], active: 1 }, go));
}
export async function editStaff(u, after) {
  const cat = await api('/rights');
  const over = { ...(u.rights || {}) }; // rights ticked or unticked for this person
  const m = modal({
    wide: true,
    title: u.id ? `Edit ${u.name}` : 'Add staff',
    body: `<div class="form">
      <label class="field full">Name<input id="se-name" value="${esc(u.name)}"></label>
      <div class="field full">Roles<div class="chips">${Object.entries(ROLE_LABEL)
        .filter(([k]) => u.roles?.includes(k) || roleOffered(k))
        .map(([k, l]) => `<label class="check chip"><input type="checkbox" data-role="${k}" ${u.roles?.includes(k) ? 'checked' : ''}> ${l}</label>`)
        .join('')}</div>
        <span class="small muted">Leave all unticked for someone who only clocks in and out.</span></div>
      <label class="field">${u.id ? 'New PIN (leave empty to keep)' : 'PIN (4–8 digits)'}<input id="se-pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off"></label>
      ${u.id ? `<label class="check"><input type="checkbox" id="se-active" ${u.active ? 'checked' : ''}> Active</label>` : ''}
      ${S.multi ? `<label class="field">Works at${outletSelect('se-outlet', u.home_outlet, { blank: 'Any outlet' })}<span class="small muted">Managers can still switch.</span></label>` : ''}
      <div class="field full"><strong>Dashboard sign-in</strong><div class="small muted">For the admin, finance, production, purchase and wholesale staff. The shop floor uses the POS only.</div></div>
      <label class="field">Email or mobile number<input id="se-login" value="${esc(u.login || '')}" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
      <label class="field">${u.has_password ? 'New password (leave empty to keep)' : 'Password (8+ characters)'}<input id="se-pass" type="password" autocomplete="new-password"></label>
      ${u.totp_on ? '<label class="check full"><input type="checkbox" id="se-2fa"> Turn off their one-time codes (e.g. a lost phone)</label>' : ''}
      <div class="field full"><div class="row"><strong class="grow">Rights</strong><button type="button" class="btn sm" id="se-reset">Reset to role</button></div>
        <div class="small muted">Ticked from the roles above. Tick or untick to change it for ${u.id ? esc(u.name) : 'this person'} only.</div></div>
      <div class="rights full" id="se-rights"></div>
    </div>`,
    foot: `${u.id ? '<button class="btn" id="se-hist">History</button>' : ''}<span class="grow"></span><button class="btn" data-close>Cancel</button><button class="btn primary" id="se-save">Save</button>`,
  });
  const rolesNow = () => $$('[data-role]:checked', m.el).map(i => i.dataset.role);
  const paintRights = () => {
    const roles = rolesNow(),
      base = new Set(roles.flatMap(r => cat.roles[r] || []));
    const barred = roles.includes('admin') && !roles.includes('biller'),
      canBill = !barred && roles.some(r => ['biller', 'manager'].includes(r));
    $('#se-rights', m.el).innerHTML =
      cat.groups
        .map(
          ([g, rs]) =>
            `<div class="rights-group"><h4>${esc(g)}</h4>${rs
              .map(([k, l]) => {
                const locked = cat.billing.includes(k) && !canBill;
                const on = !locked && (k in over ? over[k] : base.has(k)),
                  changed = !locked && k in over && over[k] !== base.has(k);
                return `<label class="check ${locked ? 'muted' : ''}"><input type="checkbox" data-right="${k}" ${on ? 'checked' : ''} ${locked ? 'disabled' : ''}> ${esc(l)}${changed ? ' <span class="badge due">changed</span>' : ''}</label>`;
              })
              .join('')}</div>`,
        )
        .join('') +
      (barred
        ? '<p class="small muted">Admins don’t record sales. Tick <strong>Biller</strong> as well only if this person must bill.</p>'
        : !canBill
          ? '<p class="small muted">Billing needs the Biller or Manager role.</p>'
          : '');
  };
  m.el.addEventListener('change', e => {
    if (e.target.dataset.role) paintRights();
    else if (e.target.dataset.right) {
      over[e.target.dataset.right] = e.target.checked;
      paintRights();
    }
  });
  $('#se-reset', m.el).onclick = () => {
    for (const k of Object.keys(over)) delete over[k];
    paintRights();
  };
  $('#se-hist', m.el)?.addEventListener('click', async () => {
    const h = await api(`/staff/${u.id}/history`);
    modal({
      title: `${u.name} · history`,
      wide: true,
      body: h.length
        ? `<table class="small"><thead><tr><th>When</th><th>By</th><th>Change</th></tr></thead><tbody>${h.map(x => `<tr><td class="nowrap">${esc(fmtDateTime(x.at))}</td><td>${esc(x.by || '')}</td><td>${esc(x.what)}</td></tr>`).join('')}</tbody></table>`
        : '<div class="empty">No changes recorded yet.</div>',
    });
  });
  paintRights();
  $('#se-save', m.el).onclick = async () => {
    const body = {
      name: $('#se-name', m.el).value,
      roles: $$('[data-role]:checked', m.el).map(i => i.dataset.role),
      pin: $('#se-pin', m.el).value,
      active: u.id ? $('#se-active', m.el).checked : true,
      ...(S.multi ? { home_outlet: $('#se-outlet', m.el).value || null } : {}),
      login: $('#se-login', m.el).value,
      password: $('#se-pass', m.el).value,
      reset_2fa: $('#se-2fa', m.el)?.checked || false,
      rights: Object.fromEntries($$('[data-right]:not(:disabled)', m.el).map(i => [i.dataset.right, i.checked])),
    };
    try {
      await api(u.id ? `/staff/${u.id}` : '/staff', { method: u.id ? 'PUT' : 'POST', body });
      m.close();
      toast('Saved');
      after();
      if (u.id === S.user.id) {
        S.user = await api('/auth/me');
        paintUserBox();
      }
    } catch (e) {
      fail(e);
    }
  };
}
export async function timesheets(main, head) {
  const t = todayStr();
  const monday = addDays(t, -((new Date(`${t}T12:00:00`).getDay() + 6) % 7));
  tsRange ||= { from: monday, to: t };
  const d = await api(`/timesheets?from=${tsRange.from}&to=${tsRange.to}`);
  const total = d.staff.reduce((s, u) => s + u.hours, 0);
  const presets = [
    ['This week', monday, t],
    ['Last week', addDays(monday, -7), addDays(monday, -1)],
    ['Today', t, t],
  ];
  main.innerHTML = `${head}
    <div class="toolbar"><div class="tabs">${presets.map(([l, f, to]) => `<button class="tab ${tsRange.from === f && tsRange.to === to ? 'active' : ''}" data-f="${f}" data-t="${to}">${l}</button>`).join('')}</div>
      <input type="date" id="ts-from" value="${tsRange.from}"> – <input type="date" id="ts-to" value="${tsRange.to}">
      <span class="grow muted small">${hrs(total)} in total</span><button class="btn" id="ts-csv">⬇ CSV for payroll</button></div>
    ${d.staff
      .map(
        u => `<div class="card ts-card" data-uid="${u.id}">
      <div class="row"><h3 class="grow">${esc(u.name)} <span class="muted small">${u.clock.state === 'out' ? '' : `· ${CLOCK_LABEL[u.clock.state]} since ${timeOf(u.clock.since)}`}</span></h3>
        <strong>${hrs(u.hours)}</strong><button class="btn sm" data-add>+ Add shift</button></div>
      ${
        u.entries.length
          ? `<table class="small"><thead><tr><th>Day</th><th>In</th><th>Out</th><th class="num">Break</th><th class="num">Hours</th><th>Note</th><th></th></tr></thead><tbody>
        ${u.entries
          .map(
            e => `<tr data-eid="${e.id}"><td>${esc(fmtDate(e.clock_in.slice(0, 10)))}</td><td>${timeOf(e.clock_in)}</td>
          <td>${e.clock_out ? timeOf(e.clock_out) : '<span class="badge paid">on shift</span>'}</td><td class="num">${Math.round(e.break_minutes)} min</td>
          <td class="num">${hrs(e.hours)}</td><td class="small muted">${e.edited_by ? `✎ ${esc(e.edited_by)}: ${esc(e.edit_reason)}` : ''}</td>
          <td class="right"><button class="btn sm" data-edit>Edit</button></td></tr>`,
          )
          .join('')}</tbody></table>`
          : '<div class="muted small">No shifts in this period.</div>'
      }
    </div>`,
      )
      .join('<div class="spacer"></div>')}`;
  const go = () => timesheets(main, head);
  main.onclick = async e => {
    const p = e.target.closest('[data-f]');
    if (p) {
      tsRange = { from: p.dataset.f, to: p.dataset.t };
      return go();
    }
    const b = e.target.closest('button');
    if (!b) return;
    const card = b.closest('[data-uid]');
    const u = card && d.staff.find(x => x.id === Number(card.dataset.uid));
    if (b.dataset.add !== undefined) return editShift(u, null, go);
    if (b.dataset.edit !== undefined)
      return editShift(
        u,
        u.entries.find(x => x.id === Number(b.closest('[data-eid]').dataset.eid)),
        go,
      );
  };
  $('#ts-from').onchange = e => {
    tsRange.from = e.target.value;
    go();
  };
  $('#ts-to').onchange = e => {
    tsRange.to = e.target.value;
    go();
  };
  $('#ts-csv').onclick = () => {
    const rows = [['Staff', 'Date', 'Clock in', 'Clock out', 'Break (min)', 'Hours', 'Edited by', 'Reason']];
    for (const u of d.staff)
      for (const e of u.entries)
        rows.push([
          u.name,
          e.clock_in.slice(0, 10),
          e.clock_in.slice(11, 16),
          e.clock_out?.slice(11, 16) || '',
          Math.round(e.break_minutes),
          e.hours.toFixed(2),
          e.edited_by || '',
          e.edit_reason || '',
        ]);
    for (const u of d.staff) rows.push([u.name, 'TOTAL', '', '', '', u.hours.toFixed(2), '', '']);
    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `timesheets_${tsRange.from}_to_${tsRange.to}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
}
export function editShift(u, e, after) {
  const day = todayStr();
  const m = modal({
    title: `${e ? 'Edit shift' : 'Add shift'} · ${u.name}`,
    body: `<div class="form">
      <label class="field">Clock in<input id="sh-in" type="datetime-local" value="${dtLocal(e?.clock_in) || `${day}T09:00`}"></label>
      <label class="field">Clock out<input id="sh-out" type="datetime-local" value="${dtLocal(e?.clock_out)}"></label>
      <label class="field">Break (minutes)<input id="sh-brk" type="number" min="0" value="${Math.round(e?.break_minutes || 0)}"></label>
      <label class="field full">Reason (kept on record)<input id="sh-why" placeholder="e.g. Forgot to clock out" value=""></label></div>`,
    foot: `${e ? '<button class="btn danger" id="sh-del">Delete</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="sh-save">Save</button>`,
  });
  $('#sh-save', m.el).onclick = async () => {
    const body = {
      user_id: u.id,
      clock_in: $('#sh-in', m.el).value,
      clock_out: $('#sh-out', m.el).value,
      break_minutes: $('#sh-brk', m.el).value,
      reason: $('#sh-why', m.el).value,
    };
    try {
      await api(e ? `/time-entries/${e.id}` : '/time-entries', { method: e ? 'PUT' : 'POST', body });
      m.close();
      toast('Saved');
      after();
    } catch (er) {
      fail(er);
    }
  };
  $('#sh-del', m.el)?.addEventListener('click', async () => {
    if (!(await confirmBox(`Delete this shift for ${u.name}?`, 'Delete', true))) return;
    try {
      await api(`/time-entries/${e.id}`, { method: 'DELETE' });
      m.close();
      after();
    } catch (er) {
      fail(er);
    }
  });
}
