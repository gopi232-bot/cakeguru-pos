// Stores and purchasing: home, materials, stock, audit and recipes.
import { api } from './api.js';
import { $, $$, S, esc, fail, fmtDate, money, toast } from './basics.js';
import { askReason, confirmBox, modal } from './dialogs.js';
import { fmtQty } from './item-pickers.js';
import { printHtml } from './printouts.js';
import { DEFAULT_PARAMS } from './report-lists.js';
import { repState, setRepState } from './reports.js';
import { can } from './sign-in.js';
import { inPacks, invDownload, openAudit, packNote, r3c, setInvTab, setOpenAudit } from './stores.js';

export async function showHomeTab({ canOwner, go, body }) {
  const d = await api('/inv/home');
  const tile = (label, value, tab2, cls = '') =>
    `<button class="card kpi" style="text-align:left;cursor:pointer" data-goto="${tab2}"><div class="v ${cls}">${value}</div><div class="l">${esc(label)}</div></button>`;
  const hasWork = d.pos_waiting.length + d.reviews.length + d.new_suppliers + d.audit_waiting.length;
  body.innerHTML = `<div class="grid g4">${tile('Low stock', `${d.danger.length} danger · ${d.low.length} low`, 'stock', d.danger.length ? 'bad' : '')}${tile('To approve or review', d.pos_waiting.length + d.reviews.length, 'pos', d.pos_waiting.length + d.reviews.length ? 'bad' : '')}
        ${tile('To pay suppliers', money(d.dues), 'suppliers')}${tile('Price rises this month', d.price_rises.length, 'purchases', d.price_rises.length ? 'bad' : '')}${tile(`No-PO purchases this month (${d.no_po.share}% of value)`, `${d.no_po.no_po_bills} · ${money(d.no_po.no_po_value)}`, 'report')}</div>
      <div class="spacer"></div>
      ${d.audits_open.length ? `<div class="card"><strong>Month-end audit:</strong> ${d.audits_open.map(esc).join(', ')} is open for counting. <button class="btn sm primary" data-goto="audit">Open</button></div><div class="spacer"></div>` : ''}
      ${d.audit_waiting.length ? `<div class="card"><strong>Month-end audit waiting for the owner:</strong> ${d.audit_waiting.map(a => `${esc(a.month)}${a.outlet ? `, ${esc(a.outlet)}` : ''}`).join(' · ')} <button class="btn sm primary" data-goto="audit">Open</button></div><div class="spacer"></div>` : ''}
      ${d.details_missing ? `<div class="card"><strong>${d.details_missing} raw material${d.details_missing === 1 ? ' has' : 's have'} details missing.</strong> <button class="btn sm" data-goto="materials">Fill in</button></div><div class="spacer"></div>` : ''}
      ${d.new_suppliers ? `<div class="card"><strong>${d.new_suppliers} new supplier${d.new_suppliers === 1 ? '' : 's'} to confirm.</strong> <button class="btn sm" data-goto="suppliers">Open</button></div><div class="spacer"></div>` : ''}
      ${d.pos_stale ? `<div class="card"><strong>${d.pos_stale} PO${d.pos_stale === 1 ? ' has' : 's have'} been open more than 15 days.</strong> Receive or close ${d.pos_stale === 1 ? 'it' : 'them'}. <button class="btn sm" data-goto="pos">Open</button></div><div class="spacer"></div>` : ''}
      ${
        d.pos_waiting.length
          ? `<div class="card table-wrap"><h3>Purchase orders waiting for approval</h3><table><thead><tr><th>PO</th><th>Supplier</th><th>Why</th><th>Raised by</th><th class="num">Value</th><th></th></tr></thead><tbody>
        ${d.pos_waiting.map(p => `<tr><td>PO-${p.id}</td><td>${esc(p.supplier)}</td><td class="small">${esc(p.approval_reason || '')}</td><td>${esc(p.raised_by || '')}</td><td class="num">${money(p.value)}</td><td class="right"><button class="btn sm" data-goto="pos">Open</button></td></tr>`).join('')}</tbody></table></div><div class="spacer"></div>`
          : ''
      }
      ${
        d.reviews.length
          ? `<div class="card table-wrap"><h3>Bills for the owner to review</h3><table><thead><tr><th>Date</th><th>Bill</th><th>Supplier</th><th>Why</th><th>Saved by</th><th class="num">Total</th><th></th></tr></thead><tbody>
        ${d.reviews
          .map(
            p => `<tr data-rev="${p.id}"><td>${esc(fmtDate(p.bill_date))}</td><td>${esc(p.bill_no || `#${p.id}`)}</td><td>${esc(p.supplier)}</td><td class="small">${esc(p.review_reason || '')}</td><td>${esc(p.created_by || '')}</td><td class="num">${money(p.total)}</td>
          <td class="right nowrap">${canOwner ? '<button class="btn sm primary" data-reviewed>Mark reviewed</button>' : ''}</td></tr>`,
          )
          .join('')}</tbody></table></div><div class="spacer"></div>`
          : ''
      }
      ${
        d.danger.length || d.low.length
          ? `<div class="card table-wrap"><h3>Running out</h3><table><thead><tr><th>Item</th><th class="num">In stock</th><th class="num">Level</th><th></th></tr></thead><tbody>
        ${[...d.danger.map(x => ({ ...x, tag: '<span class="badge due">Danger</span>' })), ...d.low.map(x => ({ ...x, tag: '<span class="badge open">Low</span>' }))].map(x => `<tr><td>${esc(x.name)}</td><td class="num">${fmtQty(x.qty)} ${esc(x.unit)}</td><td class="num">${fmtQty(x.level)}</td><td>${x.tag}</td></tr>`).join('')}</tbody></table></div><div class="spacer"></div>`
          : ''
      }
      ${
        d.price_rises.length
          ? `<div class="card table-wrap"><h3>Price rises this month</h3><table><thead><tr><th>Item</th><th>Supplier</th><th>Date</th><th class="num">Was</th><th class="num">Now</th><th class="num">Up</th></tr></thead><tbody>
        ${d.price_rises.map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.supplier)}</td><td>${esc(fmtDate(x.bill_date))}</td><td class="num">${money(x.prev_rate)}</td><td class="num">${money(x.rate)}</td><td class="num bad">${x.pct}%</td></tr>`).join('')}</tbody></table></div><div class="spacer"></div>`
          : ''
      }
      ${
        can('admin')
          ? `<div class="card"><h3>Purchase rules</h3><div class="form"><label class="field">Approval limit per supplier per day<input id="rl-limit" type="number" min="0" step="1" value="${esc(d.limit)}"></label>
          <label class="field">Audit difference that needs a reason, above<input id="rl-audit" type="number" min="0" step="1" value="${esc(S.settings.audit_reason_above ?? 200)}"></label>
          <label class="check"><input type="checkbox" id="rl-req" ${d.po_required ? 'checked' : ''}> Require a PO from approved suppliers</label><label class="field full">Terms printed on every PO<textarea id="rl-terms" rows="3" maxlength="1000">${esc(S.settings.po_terms || '')}</textarea></label></div>
          <button class="btn primary" id="rl-save">Save rules</button></div>`
          : ''
      }${!hasWork && !d.danger.length && !d.low.length && !d.price_rises.length && !can('admin') ? '<div class="card empty">Nothing needs you right now.</div>' : ''}`;
  $('#rl-save', body)?.addEventListener('click', async () => {
    try {
      S.settings = await api('/settings', {
        method: 'PUT',
        body: {
          po_approval_limit: Number($('#rl-limit', body).value) || 0,
          audit_reason_above: Number($('#rl-audit', body).value) || 0,
          po_required: $('#rl-req', body).checked ? '1' : '0',
          po_terms: $('#rl-terms', body).value,
        },
      });
      toast('Rules saved');
      go();
    } catch (e) {
      fail(e);
    }
  });
  body.onclick = async e => {
    const g = e.target.closest('[data-goto]');
    if (g) {
      if (g.dataset.goto === 'report') {
        setRepState({ ...repState, kind: 'inv_no_po', params: { ...DEFAULT_PARAMS.inv_no_po }, saved: null, inbox: null });
        location.hash = '#/reports';
        return;
      }
      setInvTab(g.dataset.goto);
      setOpenAudit(null);
      return go();
    }
    if (e.target.closest('[data-reviewed]')) {
      try {
        await api(`/inv/purchases/${e.target.closest('[data-rev]').dataset.rev}/review`, { method: 'POST', body: {} });
        toast('Reviewed');
        go();
      } catch (er) {
        fail(er);
      }
    }
  };
}
export async function showMaterialsTab({ canBuy, mats, body, editMaterial, uploadMaterials }) {
  const raw = mats;
  body.innerHTML = `<div class="toolbar"><input id="mm-q" placeholder="Search items, brands or suppliers" style="min-width:240px"><span class="grow small muted">${raw.filter(x => x.details_missing).length ? `${raw.filter(x => x.details_missing).length} with details missing` : ''}</span>
        <button class="btn" id="mm-format">⬇ Download format</button><button class="btn" id="mm-list">⬇ Download current list</button>${canBuy ? '<button class="btn" id="mm-up">⬆ Upload Excel</button><button class="btn primary" id="iv-new">+ Raw material</button>' : ''}</div>
      <div class="card table-wrap">${
        raw.length
          ? `<table id="mm-table"><thead><tr><th>Item</th><th>Category</th><th>Units</th><th>Approved supplier 1</th><th>Approved supplier 2</th><th class="num">Minimum</th><th class="num">Danger</th><th class="num">Average price</th><th></th></tr></thead><tbody>
        ${raw
          .map(
            x => `<tr class="click ${x.active ? '' : 'muted'}" data-mat="${x.id}"><td><strong>${esc(x.name)}</strong>${x.kind === 'semi' ? ' <span class="small muted">Semi-finished</span>' : ''}</td><td>${esc(x.category || '')}</td><td>${esc(packNote(x) || x.unit)}</td><td>${esc(x.supplier1 || '')}</td><td>${esc(x.supplier2 || '')}</td>
          <td class="num">${fmtQty(x.min_level)}</td><td class="num">${fmtQty(x.danger_level)}</td><td class="num">${money(x.cost)} / ${esc(x.unit)}</td><td>${x.details_missing ? '<span class="badge open nowrap">Details missing</span>' : x.active ? '' : '<span class="badge cancelled">Not in use</span>'}</td></tr>`,
          )
          .join('')}</tbody></table>`
          : '<div class="empty">Add your raw materials, one by one or from Excel.</div>'
      }</div>`;
  $('#mm-q', body).oninput = e => {
    const q = e.target.value.toLowerCase();
    $$('#mm-table tbody tr', body).forEach(tr => {
      tr.style.display = tr.textContent.toLowerCase().includes(q) ? '' : 'none';
    });
  };
  $('#mm-format', body).onclick = () => invDownload('/api/inv/materials/template.xlsx', 'Raw materials format.xlsx');
  $('#mm-list', body).onclick = () => invDownload('/api/inv/materials/export.xlsx', 'Raw materials.xlsx');
  if (canBuy) {
    $('#mm-up', body).onclick = uploadMaterials;
    $('#iv-new', body).onclick = () => editMaterial(null);
  }
  body.onclick = e => {
    const r = e.target.closest('[data-mat]');
    if (r) editMaterial(mats.find(x => x.id === Number(r.dataset.mat)));
  };
}
export async function showStockTab({ canMake, canCount, mats, go, body, editMaterial, stockEntryModal }) {
  const value = mats.reduce((s, x) => s + (x.active ? x.value : 0), 0),
    danger = x => x.danger_level > 0 && x.qty <= x.danger_level,
    low = mats.filter(x => x.active && x.qty < x.min_level);
  body.innerHTML = `<div class="toolbar"><span class="grow"><strong>${money(value)}</strong> in stock${low.length ? ` · <span class="bad">${low.length} below minimum</span>` : ''}</span>
        ${canCount ? '<button class="btn" id="iv-count">📋 Spot count</button><button class="btn" id="iv-waste">🗑 Wastage</button><button class="btn" id="iv-adj">± Adjust</button>' : ''}
        ${canMake && mats.some(x => x.kind === 'semi') ? '<button class="btn" id="iv-make">🥣 Make</button>' : ''}</div>
      <div class="card table-wrap">${
        mats.length
          ? `<table><thead><tr><th>Item</th><th>Category</th><th class="num">In stock</th><th class="num">Minimum</th><th class="num">Danger</th><th class="num">Average price</th><th class="num">Value</th><th></th></tr></thead><tbody>
        ${mats
          .filter(x => x.active)
          .map(
            x => `<tr class="click" data-mat="${x.id}"><td><strong>${esc(x.name)}</strong></td><td>${esc(x.category || '')}</td>
          <td class="num">${fmtQty(x.qty)} ${esc(x.unit)}<span class="small muted">${esc(inPacks(x))}</span></td><td class="num">${fmtQty(x.min_level)}</td><td class="num">${fmtQty(x.danger_level)}</td><td class="num">${money(x.cost)}</td><td class="num">${money(x.value)}</td>
          <td>${x.qty <= 0 ? '<span class="badge due">Out</span>' : danger(x) ? '<span class="badge due">Danger</span>' : x.qty < x.min_level ? '<span class="badge open">Low</span>' : ''}</td></tr>`,
          )
          .join('')}</tbody></table>`
          : '<div class="empty">Add your raw materials under Raw materials to start.</div>'
      }</div>`;
  if (canCount) {
    $('#iv-count').onclick = () => stockEntryModal('count');
    $('#iv-waste').onclick = () => stockEntryModal('waste');
    $('#iv-adj').onclick = () => stockEntryModal('adjust');
  }
  $('#iv-make')?.addEventListener('click', () => {
    const semis = mats.filter(x => x.kind === 'semi' && x.has_recipe);
    if (!semis.length) return toast('Give a semi-finished material a recipe first (Recipes tab)', true);
    const m = modal({
      title: 'Make a semi-finished material',
      body: `<div class="form"><label class="field">What<select id="mk-m">${semis.map(x => `<option value="${x.id}">${esc(x.name)} (${esc(x.unit)})</option>`).join('')}</select></label>
        <label class="field">How much was made<input id="mk-q" type="number" min="0.001" step="any"></label></div><p class="small muted">Its recipe's materials are used up.</p>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="mk-go">Save</button>',
    });
    $('#mk-go', m.el).onclick = async () => {
      try {
        await api('/inv/production', { method: 'POST', body: { material_id: Number($('#mk-m', m.el).value), qty: Number($('#mk-q', m.el).value) } });
        m.close();
        toast('Saved');
        go();
      } catch (e) {
        fail(e);
      }
    };
  });
  body.onclick = e => {
    const r = e.target.closest('[data-mat]');
    if (r) editMaterial(mats.find(x => x.id === Number(r.dataset.mat)));
  };
}
export async function showAuditTab({ canCount, canOwner, go, body }) {
  // R66: count blind, lock, explain the differences, the owner approves.
  const AUDIT_S = {
    counting: ['Counting', 'open'],
    reasons: ['Differences to explain', 'open'],
    waiting: ['Waiting for the owner', 'open'],
    approved: ['Closed', 'paid'],
    reopened: ['Reopened', 'due'],
  };
  if (openAudit) {
    const a = await api(`/inv/audits/${openAudit}`);
    const head = `<div class="toolbar"><button class="btn" id="au-back">← All audits</button><h2 style="margin:0">Audit ${esc(a.month)} · ${esc(a.outlet || '')}</h2><span class="badge ${AUDIT_S[a.status][1]}">${AUDIT_S[a.status][0]}</span><span class="grow small muted">${esc(a.owner_note || '')}</span>`;
    const packed = i => i.purchase_unit && i.purchase_unit !== i.unit && i.units_per_purchase > 0;
    if (a.status === 'counting') {
      const counted = a.items.filter(i => i.counted_qty != null).length;
      body.innerHTML = `${head}${canCount ? '<button class="btn" id="au-print">🖨 Print count sheet</button><button class="btn" id="au-save">Save progress</button><button class="btn primary" id="au-submit">Submit counts</button>' : ''}</div>
          <p class="small muted">Enter what is physically there. ${counted} of ${a.items.length} counted. The system quantity stays hidden until the counts are submitted, and then they can't be changed.</p>
          <div class="card table-wrap"><table><thead><tr><th>Item</th><th>Category</th><th>Counted</th></tr></thead><tbody>
          ${a.items
            .map(i => {
              const f = packed(i) ? i.units_per_purchase : 0,
                packs = f && i.counted_qty != null ? Math.floor(i.counted_qty / f + 1e-9) : '',
                loose = f && i.counted_qty != null ? r3c(i.counted_qty - packs * f) : (i.counted_qty ?? '');
              return `<tr data-ai="${i.material_id}" data-f="${f}"><td><strong>${esc(i.name)}</strong></td><td>${esc(i.category || '')}</td><td class="nowrap">${f ? `<input data-packs type="number" min="0" step="1" value="${packs}" style="width:70px" ${canCount ? '' : 'disabled'}> ${esc(i.purchase_unit)} + ` : ''}<input data-loose type="number" min="0" step="any" value="${loose}" style="width:80px" ${canCount ? '' : 'disabled'}> ${esc(i.unit)}</td></tr>`;
            })
            .join('')}</tbody></table></div>`;
      const countsNow = () =>
        $$('[data-ai]', body).map(tr => {
          const f = Number(tr.dataset.f),
            p = $('[data-packs]', tr)?.value ?? '',
            l = $('[data-loose]', tr).value;
          return { material_id: Number(tr.dataset.ai), counted_qty: p === '' && l === '' ? null : (Number(p) || 0) * f + (Number(l) || 0) };
        });
      $('#au-print', body)?.addEventListener('click', () =>
        printHtml(
          `<div class="doc"><h2>Stock count sheet ${esc(a.month)}</h2><p>${esc(a.outlet || '')}. Counted by: ____________</p><table class="doc-items"><thead><tr><th>Item</th><th>Category</th><th>Counted</th></tr></thead><tbody>${a.items.map(i => `<tr><td>${esc(i.name)}</td><td>${esc(i.category || '')}</td><td>${packed(i) ? `____ ${esc(i.purchase_unit)} + ` : ''}____ ${esc(i.unit)}</td></tr>`).join('')}</tbody></table></div>`,
        ),
      );
      $('#au-save', body)?.addEventListener('click', async () => {
        try {
          await api(`/inv/audits/${a.id}/counts`, { method: 'PUT', body: { items: countsNow() } });
          toast('Saved');
          go();
        } catch (e) {
          fail(e);
        }
      });
      $('#au-submit', body)?.addEventListener('click', async () => {
        try {
          await api(`/inv/audits/${a.id}/counts`, { method: 'PUT', body: { items: countsNow() } });
          if (!(await confirmBox('Submit the counts? They lock, and the differences appear.', 'Submit counts'))) return go();
          await api(`/inv/audits/${a.id}/submit`, { method: 'POST' });
          go();
        } catch (e) {
          fail(e);
        }
      });
    } else {
      const lines = a.items.filter(i => i.diff_qty !== 0),
        editing = a.status === 'reasons' && canCount;
      body.innerHTML = `${head}${editing ? '<button class="btn primary" id="au-send">Send to the owner</button>' : ''}${canOwner && ['reasons', 'waiting'].includes(a.status) ? '<button class="btn" id="au-back2">Send back for a recount</button>' : ''}${canOwner && a.status === 'waiting' ? '<button class="btn primary" id="au-ok">Approve and close the month</button>' : ''}${canOwner && a.status === 'approved' ? '<button class="btn" id="au-reopen">Reopen the month</button>' : ''}${canOwner && a.status === 'reopened' ? '<button class="btn primary" id="au-relock">Close the month again</button>' : ''}<button class="btn" id="au-nopo">No-PO report</button></div>
          <div class="grid g4" style="margin-bottom:12px"><div class="card kpi"><div class="v">${a.items.length}</div><div class="l">Items counted</div></div><div class="card kpi"><div class="v">${lines.length}</div><div class="l">With a difference</div></div>
            <div class="card kpi"><div class="v bad">${money(a.loss_value)}</div><div class="l">Stock missing</div></div><div class="card kpi"><div class="v">${money(a.gain_value)}</div><div class="l">Extra stock</div></div></div>
          ${a.gain_value > 0 ? '<p class="small"><strong>Extra stock can mean goods were bought and not recorded.</strong> Check these items against recent deliveries.</p>' : ''}
          <div class="card table-wrap">${
            lines.length
              ? `<table><thead><tr><th>Item</th><th class="num">System</th><th class="num">Counted</th><th class="num">Difference</th><th class="num">Value</th><th>Reason</th></tr></thead><tbody>
          ${lines
            .map(
              i => `<tr data-ai="${i.material_id}"><td><strong>${esc(i.name)}</strong>${i.diff_qty > 0 ? ' <span class="badge open">Extra stock</span>' : ''}</td><td class="num">${fmtQty(i.system_qty)} ${esc(i.unit)}</td><td class="num">${fmtQty(i.counted_qty)}</td><td class="num ${i.diff_qty < 0 ? 'bad' : ''}">${i.diff_qty > 0 ? '+' : ''}${fmtQty(i.diff_qty)}</td><td class="num">${money(i.diff_value)}</td>
            <td>${editing ? `<input data-why maxlength="200" value="${esc(i.reason || '')}" placeholder="${Math.abs(i.diff_value) > a.reason_above ? 'Reason required' : 'Reason'}">` : esc(i.reason || '')}</td></tr>`,
            )
            .join('')}</tbody></table>`
              : '<div class="empty">Every count matched the system.</div>'
          }</div>`;
      const act = (id, fn) =>
        $(id, body)?.addEventListener('click', async () => {
          try {
            await fn();
            go();
          } catch (e) {
            fail(e);
          }
        });
      act('#au-send', () =>
        api(`/inv/audits/${a.id}/send`, {
          method: 'POST',
          body: { items: $$('[data-why]', body).map(x => ({ material_id: Number(x.closest('[data-ai]').dataset.ai), reason: x.value })) },
        }),
      );
      act('#au-ok', async () => {
        if (await confirmBox(`Approve the audit? Stock is corrected by the differences and ${a.month} locks.`, 'Approve'))
          await api(`/inv/audits/${a.id}/approve`, { method: 'POST' });
      });
      act('#au-back2', async () => {
        const reason = await askReason('Send back for a recount?', 'Why?', 'Send back');
        if (reason) await api(`/inv/audits/${a.id}/send-back`, { method: 'POST', body: { reason } });
      });
      act('#au-reopen', async () => {
        const reason = await askReason(`Reopen ${a.month}?`, 'Why is it reopened?', 'Reopen');
        if (reason) await api(`/inv/audits/${a.id}/reopen`, { method: 'POST', body: { reason } });
      });
      act('#au-relock', () => api(`/inv/audits/${a.id}/relock`, { method: 'POST' }));
      $('#au-nopo', body).onclick = () => {
        const [y, mo] = a.month.split('-').map(Number),
          to = `${a.month}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`;
        setRepState({ ...repState, kind: 'inv_no_po', params: { range: 'custom', from: `${a.month}-01`, to }, saved: null, inbox: null });
        location.hash = '#/reports';
      };
    }
    $('#au-back', body).onclick = () => {
      setOpenAudit(null);
      go();
    };
  } else {
    const { audits, months_open: open } = await api('/inv/audits');
    body.innerHTML = `<div class="toolbar"><span class="grow small muted">Count every item at month end. The owner approves, and the month then locks against backdated bills.</span>
          ${canCount ? open.map(mo => `<button class="btn primary" data-start="${esc(mo)}">Start audit for ${esc(mo)}</button>`).join(' ') : ''}</div>
        <div class="card table-wrap">${
          audits.length
            ? `<table><thead><tr><th>Month</th><th>Status</th><th>Started by</th><th>Approved by</th><th class="num">Items</th><th class="num">Missing</th><th class="num">Extra</th></tr></thead><tbody>
          ${audits.map(x => `<tr class="click" data-open="${x.id}"><td><strong>${esc(x.month)}</strong><div class="small muted">${esc(x.outlet || '')}</div></td><td><span class="badge ${AUDIT_S[x.status][1]}">${AUDIT_S[x.status][0]}</span></td><td>${esc(x.started_by || '')}</td><td>${esc(x.approved_by || '')}</td><td class="num">${x.items}</td><td class="num">${['counting'].includes(x.status) ? '' : money(x.loss_value)}</td><td class="num">${['counting'].includes(x.status) ? '' : money(x.gain_value)}</td></tr>`).join('')}</tbody></table>`
            : '<div class="empty">No audits yet. The audit for a month opens on its last day, after End of Day.</div>'
        }</div>`;
    body.onclick = async e => {
      const s = e.target.closest('[data-start]');
      if (s) {
        try {
          setOpenAudit((await api('/inv/audits', { method: 'POST', body: { month: s.dataset.start } })).id);
          go();
        } catch (er) {
          fail(er);
        }
        return;
      }
      const r = e.target.closest('[data-open]');
      if (r) {
        setOpenAudit(Number(r.dataset.open));
        go();
      }
    };
  }
}
export async function showRecipesTab({ canMake, mats, body, recipeModal }) {
  const rs = await api('/inv/recipes');
  const items = rs.filter(r => r.product_id),
    semi = rs.filter(r => r.material_id);
  body.innerHTML = `<div class="toolbar"><span class="grow small muted">Recipe cost uses each material's current average price.</span>${canMake ? `<button class="btn" id="rc-semi">+ Semi-finished recipe</button><button class="btn primary" id="rc-new">+ Item recipe</button>` : ''}</div>
      <div class="card table-wrap">${
        items.length
          ? `<table><thead><tr><th>Item</th><th class="num">Materials</th><th class="num">Cost</th><th class="num">Price</th><th class="num">Food cost %</th></tr></thead><tbody>
        ${items
          .map(
            r => `<tr class="click" data-rc="${r.id}"><td><strong>${esc(r.product)}</strong></td><td class="num">${r.items.length}</td><td class="num">${money(r.cost)}</td><td class="num">${money(r.price)}</td>
          <td class="num">${r.price ? `${((r.cost / r.price) * 100).toFixed(1)}%` : ''}</td></tr>`,
          )
          .join('')}</tbody></table>`
          : '<div class="empty">No item recipes yet.</div>'
      }</div>
      ${
        semi.length
          ? `<div class="spacer"></div><div class="card table-wrap"><h3>Semi-finished</h3><table><thead><tr><th>Makes</th><th class="num">Batch</th><th class="num">Cost per unit</th></tr></thead><tbody>
        ${semi.map(r => `<tr class="click" data-rc="${r.id}"><td><strong>${esc(r.material)}</strong></td><td class="num">${fmtQty(r.yield_qty)}</td><td class="num">${money(r.cost)}</td></tr>`).join('')}</tbody></table></div>`
          : ''
      }`;
  if (canMake) $('#rc-new').onclick = () => recipeModal(null, false);
  if (canMake)
    $('#rc-semi').onclick = () =>
      mats.some(x => x.kind === 'semi') ? recipeModal(null, true) : toast('Add a semi-finished material on the Stock tab first', true);
  body.onclick = e => {
    const r = e.target.closest('[data-rc]');
    if (r && canMake) recipeModal(rs.find(x => x.id === Number(r.dataset.rc)));
  };
}
