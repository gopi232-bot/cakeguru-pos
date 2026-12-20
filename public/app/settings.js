// Screen: Business settings.
import { api } from './api.js';
import { $, $$, WEEKDAYS, esc, fail, fmtDate, toast, views } from './basics.js';
import { outsideCard } from './day.js';
import { confirmBox, modal } from './dialogs.js';
import { loadBase } from './navigation.js';
import { readForm } from './payment.js';
import { WA_LABEL } from './pos.js';
import { codeOff, moduleRow, moduleShown } from './sign-in.js';

views.settings = async main => {
  const [s, closures, bk, codes, counters, prods, outsideSt] = await Promise.all([
    api('/settings'),
    api('/closures'),
    api('/backups').catch(() => null),
    api('/discount-codes?all=1'),
    api('/kitchen-counters'),
    api('/products?all=1'),
    api('/outside').catch(() => null),
  ]);
  const mb = n => `${(n / 1048576).toFixed(1)} MB`;
  const shortWhen = t => new Date(String(t).replace(' ', 'T')).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  // R134: the copy in the BakeWise cloud is on by itself once this computer is linked to the cloud.
  const backupWhere = b =>
    !b.offsite?.on
      ? '<span class="warn-text">No copy outside this computer yet: link it to the BakeWise cloud (Sites) and every nightly backup goes there by itself.</span>'
      : b.offsite.error
        ? `<span class="bad">⚠ ${esc(b.offsite.error)}</span>`
        : b.offsite.at
          ? `Copy in the BakeWise cloud: ${esc(shortWhen(b.offsite.at))}`
          : 'Copy in the BakeWise cloud: after the next nightly backup';
  // R135: when a backup was last proved to restore.
  const lastDrillLine = b => {
    const d = b.drills?.[0];
    return !d
      ? '<span class="warn-text">No restore drill yet. One runs by itself each month, or press Try a restore.</span>'
      : d.ok
        ? `Last restore drill: ${esc(shortWhen(d.at))}, passed`
        : `<span class="bad">⚠ Last restore drill ${esc(shortWhen(d.at))} failed: ${esc(d.detail)}</span>`;
  };
  const f = (k, label, type = 'text', extra = '') => `<label class="field">${label}<input name="${k}" type="${type}" value="${esc(s[k])}" ${extra}></label>`;
  const ta = (k, label, hint) =>
    `<label class="field">${label}<textarea name="${k}" rows="6">${esc(s[k])}</textarea><span class="small muted">${hint}</span></label>`;
  const closedDays = String(s.closed_weekdays || '')
    .split(',')
    .filter(x => x !== '')
    .map(Number);
  main.innerHTML = `
    <div class="toolbar"><h1>Settings</h1><button class="btn primary" id="st-save">Save settings</button></div>
    <div class="grid g2">
      <div class="card"><h2>Bakery</h2><div class="form">
        ${f('bakery_name', 'Name')}${f('legal_name', 'Legal / company name (on bills)')}${f('phone', 'Phone')}${f('gstin', 'GSTIN')}
        ${f('fssai', 'FSSAI licence number')}${f('currency', 'Currency symbol')}
        <label class="field full">Address<input name="address" value="${esc(s.address)}"></label>
        <label class="field full">Receipt footer<input name="receipt_footer" value="${esc(s.receipt_footer)}"></label></div></div>
      <div class="card"><h2>Money</h2><div class="form">
        ${f('tax_rate', 'Default GST rate %', 'number', 'min="0" step="0.01"')}${f('state_code', 'GST state code', 'text', 'maxlength="2" placeholder="e.g. 29"')}
        <label class="check full"><input type="checkbox" name="prices_include_tax" ${s.prices_include_tax === '1' ? 'checked' : ''}> Prices include GST <span class="small muted">— a ₹90 item costs ₹90; the bill shows the GST inside it</span></label>
        ${f('default_hsn', 'Default HSN code', 'text', 'maxlength="8"')}${f('deposit_pct', 'Suggested deposit %', 'number', 'min="0" max="100"')}
        ${f('deposit_required_pct', 'Deposit needed to confirm %', 'number', 'min="0" max="100"')}
        <label class="field">GST split<select name="gst_split"><option value="cgst_sgst" ${s.gst_split !== 'igst' ? 'selected' : ''}>CGST + SGST (same state)</option><option value="igst" ${s.gst_split === 'igst' ? 'selected' : ''}>IGST (other state)</option></select></label></div>
        <p class="small muted">Orders paid below the “needed” deposit are kept as quotes — off production — until paid or confirmed by a supervisor. Set 0 to confirm every order.</p>
        <h2 style="margin-top:16px">Loyalty</h2><div class="form">
        <label class="check full"><input type="checkbox" name="loyalty_enabled" ${s.loyalty_enabled === '1' ? 'checked' : ''}> Loyalty program on</label>
        ${f('loyalty_spend_per_point', `Spend ${esc(s.currency)} per 1 point`, 'number', 'min="1"')}
        ${f('loyalty_reward_points', 'Points for a reward', 'number', 'min="1"')}
        ${f('loyalty_reward_value', `Reward value (${esc(s.currency)} off)`, 'number', 'min="0"')}</div>
        <p class="small muted">Points are earned when an order is completed, on the amount after discounts and before tax.</p></div>
      <div class="card"><h2>Discount codes</h2>
        ${
          codes.length
            ? `<table class="small"><thead><tr><th>Code</th><th>Name</th><th class="num">Off</th><th>Asks for</th><th>Status</th><th></th></tr></thead><tbody>
          ${codes
            .map(
              c => `<tr data-dc="${c.id}"><td><strong>${esc(c.code)}</strong></td><td>${esc(c.name)}</td><td class="num">${esc(codeOff(c))}</td>
            <td>${c.needs_mobile ? 'Staff mobile' : '—'}</td><td>${c.active ? '<span class="badge paid">On</span>' : '<span class="badge cancelled">Off</span>'}</td>
            <td class="right"><button class="btn sm" data-dcedit>Edit</button></td></tr>`,
            )
            .join('')}</tbody></table>`
            : '<div class="muted">No discount codes yet.</div>'
        }
        <div class="spacer"></div><button class="btn sm" id="dc-add">+ New discount code</button>
        <p class="small muted">The till can give only these discounts. Turn a code off to stop it; past bills keep it.</p>
        <h2 style="margin-top:16px">Complimentary bills</h2><div class="form">
        ${f('comp_daily_limit', `Daily limit per outlet (${esc(s.currency)}, 0 = no limit)`, 'number', 'min="0" step="1"')}</div>
        <p class="small muted">Each complimentary bill needs a reason and a supervisor's PIN. Over the limit, only the owner's PIN approves it.</p></div>
      <div class="card"><h2>Modules</h2>
        ${s.modules.linked ? `<p>Your BakeWise plan: <strong>${esc(s.modules.package)}</strong> · bakery ID <strong>${esc(s.modules.code)}</strong>${s.modules.outlet_limit ? ` · ${s.modules.outlet_limit} outlet${s.modules.outlet_limit === 1 ? '' : 's'}` : ''}</p>` : ''}
        <div class="form">${
          s.modules.list
            .filter(m => m.subscribed)
            .map(
              m =>
                `<label class="check full"><input type="checkbox" data-module="${m.key}" ${s[`module_${m.key}`] !== '0' ? 'checked' : ''}> <span><strong>${esc(m.label)}</strong><br><span class="small muted">${esc(m.about)}${m.needs.length ? `. Needs ${esc(m.needs.map(n => moduleRow(n).label).join(', '))}` : ''}</span></span></label>`,
            )
            .join('') || '<p class="muted full">Billing, cashier, day close, menu, staff, reports and the dashboard.</p>'
        }</div>
        <p class="small muted">Untick what you don't use: its screens and roles disappear. Nothing is deleted, and ticking it brings everything back.${s.modules.linked ? ' To add a module to your plan, ask BakeWise.' : ''}</p></div>
      <div class="card"><h2>Live kitchen (KOT)</h2>
        ${
          counters.length
            ? `<table class="small"><thead><tr><th>Counter</th><th>Makes</th><th>Status</th><th></th></tr></thead><tbody>
          ${counters
            .map(
              c => `<tr data-kcid="${c.id}"><td><strong>${esc(c.name)}</strong></td><td>${esc(c.categories.join(', ') || '—')}</td>
            <td>${c.active ? '<span class="badge paid">On</span>' : '<span class="badge cancelled">Off</span>'}</td><td class="right"><button class="btn sm" data-kcedit>Edit</button></td></tr>`,
            )
            .join('')}</tbody></table>`
            : '<div class="muted">No counters yet, so no KOTs print.</div>'
        }
        <div class="spacer"></div><button class="btn sm" id="kc-add">+ New counter</button>
        <div class="form" style="margin-top:12px"><strong class="full">Features for this bakery</strong>
          <label class="check full"><input type="checkbox" name="feature_tables" ${s.feature_tables !== '0' ? 'checked' : ''}> Dine-in tables</label>
          <label class="check full"><input type="checkbox" name="feature_bundles" ${s.feature_bundles !== '0' ? 'checked' : ''}> Bundles</label>
          <label class="check full"><input type="checkbox" name="feature_timeclock" ${s.feature_timeclock !== '0' ? 'checked' : ''}> Time clock</label>
          <label class="check full"><input type="checkbox" name="feature_bill_extras" ${s.feature_bill_extras === '1' ? 'checked' : ''}> Pax, waiter, tip and online order details on a sale</label></div>
        <div class="form" style="margin-top:12px"><label class="check full"><input type="checkbox" name="kot_auto_print" ${s.kot_auto_print !== '0' ? 'checked' : ''}> At the cashier desk: print KOTs along with the tax invoice</label></div>
        <p class="small muted">Each paid bill makes one KOT per kitchen section, with only that section's items and no prices. KOT numbers start at 1 every business day. Tables make a new KOT for each round of new items.</p>
        <p class="small muted">KOTs always show on the KOTs screen in the kitchen. A kitchen section can also have its own network printer: set its address under Kitchen counters.</p>
        <p class="small muted">Bill numbers look like 26-27/GN/10/0001: financial year, the outlet's short code (set under Outlets), month, and a number that starts at 0001 each month.</p></div>
      <div class="card"><h2>Order rules</h2>
        <div class="field">Closed every week<div class="chips">${WEEKDAYS.map((w, i) => `<label class="check chip"><input type="checkbox" data-wd="${i}" ${closedDays.includes(i) ? 'checked' : ''}> ${w}</label>`).join('')}</div></div>
        <div class="form" style="margin-top:10px">${f('next_day_cutoff', 'Orders for tomorrow close at', 'time')}</div>
        <p class="small muted">Lead times are set per product and per cake template on the Products page; seasons too.</p>
        <h3 style="margin-top:14px">Closed dates</h3>
        <table class="small"><tbody>${
          closures
            .map(
              c => `<tr data-cid="${c.id}"><td>${esc(c.name)}</td><td>${esc(fmtDate(c.start_date))}${c.end_date !== c.start_date ? ` – ${esc(fmtDate(c.end_date))}` : ''}</td>
          <td class="right"><button class="btn sm danger" data-cdel>Remove</button></td></tr>`,
            )
            .join('') || '<tr><td class="muted">None</td></tr>'
        }</tbody></table>
        <div class="row" style="margin-top:8px"><input id="cl-name" placeholder="e.g. Holi – closed, or Orders full" class="grow">
          <input id="cl-from" type="date"><input id="cl-to" type="date"><button class="btn sm" id="cl-add">Add</button></div></div>
      <div class="card"${moduleShown(['online_shop', 'wholesale']) ? '' : ' hidden'}><h2>Online shop & portal</h2><div class="form">
        <label class="check full"><input type="checkbox" name="online_enabled" ${s.online_enabled === '1' ? 'checked' : ''}> Take orders in the online shop</label>
        <label class="field">Customers pay online<select name="online_payment">${[
          ['deposit', `A deposit (${esc(s.deposit_required_pct)}% — set under Money)`],
          ['full', 'The full amount'],
          ['none', 'Nothing — pay at pickup'],
        ]
          .map(([v, l]) => `<option value="${v}" ${s.online_payment === v ? 'selected' : ''}>${l}</option>`)
          .join('')}</select></label>
        <label class="check"><input type="checkbox" name="online_delivery" ${s.online_delivery === '1' ? 'checked' : ''}> Offer delivery online</label>
        <label class="field full">Message at the top of the shop<input name="online_message" maxlength="200" value="${esc(s.online_message)}" placeholder="e.g. Diwali boxes are here! Order 2 days ahead."></label></div>
        <p class="small muted">Shop: <a href="/shop" target="_blank" rel="noopener">${esc(location.origin)}/shop</a> · Wholesale portal: <a href="/portal" target="_blank" rel="noopener">${esc(location.origin)}/portal</a>.
          Customers can only reach these once the app is online — set its address under Payments & links.</p></div>
      <div class="card"><h2>Business day</h2><div class="form">
        <label class="check full"><input type="checkbox" name="eod_maker_checker" ${s.eod_maker_checker === '1' ? 'checked' : ''}> End of Day needs a second person: one prepares, a different manager approves</label>
        ${f('day_rollover_time', 'Late sales stop, next day must start at', 'time')}
        <label class="field full">Waste reasons<textarea name="waste_reasons" rows="4">${esc(s.waste_reasons)}</textarea><span class="small muted">One per line</span></label></div>
        <p class="small muted">Selling is locked until someone does Start of Day. After End of Day, sales are recorded as late sales of that day until the time above.</p></div>
      <div class="card"><h2>WhatsApp updates</h2><div class="form">
        <label class="field full">Access token<input name="whatsapp_token" type="password" autocomplete="new-password" placeholder="${s.whatsapp_token_set ? '•••••• saved — type to replace' : 'From Meta → WhatsApp → API setup (permanent system-user token)'}"></label>
        ${f('whatsapp_phone_id', 'Phone number ID', 'text', 'placeholder="e.g. 123456789012345"')}${f('whatsapp_lang', 'Template language code', 'text', 'placeholder="en"')}
        <div class="field full">Send<div class="chips">${Object.entries(WA_LABEL)
          .map(
            ([k, l]) =>
              `<label class="check chip"><input type="checkbox" data-wa="${k}" ${
                String(s.wa_events || '')
                  .split(',')
                  .includes(k)
                  ? 'checked'
                  : ''
              }> ${l}</label>`,
          )
          .join('')}</div></div>
        ${f('wa_reminder_time', 'Send reminders for tomorrow at', 'time')}
        <label class="field">Send a test to<input id="wa-to" inputmode="tel" placeholder="10-digit mobile"></label>
        <div class="field"><span>&nbsp;</span><button class="btn" id="wa-test" type="button">Send test</button></div></div>
        <p class="small muted">Only customers who agreed (a tick at online checkout, or on their customer record) get messages, and only about their own retail orders.
          The five message templates must be approved in WhatsApp Manager first — see docs/WHATSAPP.md. Each order shows what was sent.</p></div>
      <div class="card"><h2>Android apps</h2>
        <p class="small">Staff, customers and wholesale buyers can install the app on Android from Chrome (menu → <em>Install app</em>) once it is online over HTTPS:
          staff <a href="/" target="_blank" rel="noopener">${esc(location.origin)}/</a> · customers <a href="/shop" target="_blank" rel="noopener">/shop</a> · wholesale <a href="/portal" target="_blank" rel="noopener">/portal</a>.</p>
        <div class="form">
        ${f('android_staff_package', 'Play Store package: staff app', 'text', 'placeholder="in.yourbakery.staff"')}${f('android_shop_package', 'Play Store package: customer app', 'text', 'placeholder="in.yourbakery.shop"')}
        <label class="field full">App signing key fingerprints (SHA-256)<textarea name="android_cert_sha256" rows="2" placeholder="AB:CD:…  (from Play Console → App integrity)">${esc(s.android_cert_sha256)}</textarea>
          <span class="small muted">Only needed for the Play Store versions. They let the apps open full-screen without a browser bar. See docs/ANDROID.md.</span></label></div></div>
      <div class="card"><h2>Reports email</h2><div class="form">
        ${f('smtp_host', 'Mail server (SMTP host)', 'text', 'placeholder="smtp.gmail.com"')}${f('smtp_port', 'Port', 'number')}
        ${f('smtp_user', 'Username')}
        <label class="field">Password<input name="smtp_pass" type="password" autocomplete="new-password" placeholder="${s.smtp_pass_set ? '•••••• saved — type to replace' : ''}"></label>
        ${f('smtp_from', 'Send from (email)')}
        <label class="check"><input type="checkbox" name="smtp_secure" ${s.smtp_secure === '1' ? 'checked' : ''}> Use SSL (port 465)</label></div>
        <p class="small muted">Used only for scheduled reports. Gmail needs an “app password”. Leave the host empty to keep reports in the inbox only.</p>
        <div class="form" style="margin-top:12px"><label class="field full">Time slots for the time-slot report<textarea name="time_slots" rows="4" placeholder="Morning 06:00-11:00&#10;Lunch 11:00-15:00&#10;Evening 15:00-19:00&#10;Night 19:00-23:59">${esc(s.time_slots)}</textarea>
          <span class="small muted">One per line: a name, then from-to in 24-hour time. Leave empty for the four shown.</span></label></div></div>
      <div class="card"><h2>Payments & links</h2><div class="form">
        ${f('upi_id', 'UPI ID (VPA)', 'text', 'placeholder="yourshop@okhdfcbank"')}${f('upi_name', 'Name shown in UPI apps')}
        <label class="field full">Public web address<input name="public_url" value="${esc(s.public_url)}" placeholder="https://orders.yourbakery.in"><span class="small muted">Where customers can reach this app. Leave empty while it only runs in the shop.</span></label></div>
        <h3 style="margin-top:14px">Online payment (Razorpay)</h3>
        <div class="form">
          ${f('razorpay_key_id', 'Key ID', 'text', 'placeholder="rzp_live_… or rzp_test_…" autocomplete="off"')}
          <label class="field">Key secret<input name="razorpay_key_secret" type="password" autocomplete="new-password" placeholder="${s.razorpay_secret_set ? '•••••• saved — type to replace' : ''}"></label>
          <label class="field">Webhook secret<input name="razorpay_webhook_secret" type="password" autocomplete="new-password" placeholder="${s.razorpay_webhook_set ? '•••••• saved — type to replace' : 'optional, recommended'}"></label>
          <div class="field"><span>&nbsp;</span><button class="btn" id="rz-test" type="button">Test connection</button></div></div>
        <p class="small muted">With keys saved, payment links, online-shop orders and portal invoices get a <strong>Pay online</strong> button (UPI, cards, netbanking) and mark themselves paid.
          Create the keys in the Razorpay dashboard → Account &amp; Settings → API keys. Webhook URL: <code>${esc((s.public_url || location.origin).replace(/\/+$/, ''))}/razorpay/webhook</code>, event <code>payment_link.paid</code>.</p>
        <p class="small muted" style="margin-top:12px">Overrides (order rules, low deposits, orders completed unpaid) are approved with a supervisor's own PIN.</p></div>
      <div class="card"${moduleShown('wholesale') ? '' : ' hidden'}><h2>Wholesale</h2><div class="form">
        ${f('wholesale_lead_days', 'Create standing orders this many days ahead', 'number', 'min="0" max="14"')}
        ${f('wholesale_lock_time', 'Lock orders at (day before delivery)', 'time')}
        ${f('wholesale_terms_days', 'Default payment terms (days)', 'number', 'min="0" max="180"')}
        <label class="check full"><input type="checkbox" name="wholesale_auto_generate" ${s.wholesale_auto_generate === '1' ? 'checked' : ''}> Create standing orders automatically</label></div>
        <p class="small muted">After the lock time, changing a wholesale order needs the manager PIN. Accounts can have their own terms.</p></div>
      <div class="card"><h2>Pickup & storage</h2><div class="grid g2">
        ${ta('pickup_windows', 'Pickup / delivery windows', 'One per line, e.g. 10:00-11:00')}
        ${ta('storage_spots', 'Storage spots', 'Where ready orders wait — one per line')}</div></div>
      <div class="card"><h2>Online platforms & expenses</h2><div class="grid g2">
        ${ta('platforms', 'Online platforms', 'Name|commission %, one per line, e.g. Swiggy|22')}
        ${ta('expense_categories', 'Expense categories', 'One per line, e.g. Gas & fuel')}</div></div>
      <div class="card"><h2>Delivery & till</h2><div class="grid g2">
        ${ta('delivery_charges', 'Delivery charges', 'Label|amount, one per line')}
        <div class="field">Till lock<div class="form">${f('auto_lock_minutes', 'Lock after this many idle minutes (0 = never)', 'number', 'min="0" max="240"')}</div>
          <span class="small muted">Staff, roles and PINs are on the <a href="#/staff">Staff</a> page.</span></div></div></div>
      <div class="card"><h2>Security & backups</h2><div class="form">
        <label class="check full"><input type="checkbox" name="require_trusted_device" ${s.require_trusted_device === '1' ? 'checked' : ''}> Staff sign-in only on trusted devices</label>
        <label class="check full"><input type="checkbox" name="trust_local_network" ${s.trust_local_network === '1' ? 'checked' : ''}> Trust every device on the shop’s own Wi-Fi</label></div>
        <p class="small muted">Keep both on once the app is online: strangers then can't even reach the PIN screen. Add phones and laptops under <a href="#/staff/devices">Staff → Devices</a>.</p>
        <div class="form" style="margin-top:12px">
        ${f('backup_time', 'Nightly backup at', 'time')}${f('backup_keep', 'Keep this many backups', 'number', 'min="1" max="365"')}
        <label class="field full">Also copy each backup to<input name="backup_dir" value="${esc(s.backup_dir)}" ${bk?.extra_dir_from_env ? 'disabled' : ''} placeholder="Full path of a OneDrive / Google Drive folder or another drive"><span class="small muted">${bk?.extra_dir_from_env ? `Set on the server (BACKUP_DIR): ${esc(bk.extra_dir)}` : 'A folder that syncs offsite (OneDrive, Google Drive, Dropbox) or another drive, so a dead PC doesn’t take your data with it.'}</span></label></div>
        ${
          bk
            ? `<div class="toolbar" style="margin-top:12px"><span class="grow small">${bk.backups[0] ? `Last backup ${esc(new Date(bk.backups[0].created).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}` : 'No backups yet'}
            ${bk.last_error ? `<br><span class="bad">⚠ ${esc(bk.last_error)}</span>` : ''}${bk.extra_error ? `<br><span class="bad">⚠ ${esc(bk.extra_error)}</span>` : ''}
            <br>${backupWhere(bk)}<br>${lastDrillLine(bk)}</span>
            <a class="btn" href="/api/backups/sheet" target="_blank" rel="noopener">If the PC dies: print sheet</a> <button class="btn" id="bk-drill">Try a restore</button> <button class="btn" id="bk-now">Back up now</button></div>
          <table class="small"><tbody>${bk.backups
            .slice(0, 5)
            .map(
              b =>
                `<tr><td>${esc(b.name)}</td><td class="num">${mb(b.size)}</td><td class="right"><a class="btn sm" href="/api/backups/${encodeURIComponent(b.name)}" download>Download</a></td></tr>`,
            )
            .join('')}</tbody></table>
          <p class="small muted">Saved in ${esc(bk.dir)}. Each file holds the whole database and the cake photos. To restore, stop the app and run <code>npm run restore -- &lt;file&gt;</code>.</p>`
            : ''
        }</div>
    ${outsideSt ? outsideCard(outsideSt) : ''}
    </div>`;
  const go = () => views.settings(main);
  // R137: work for WhatsApp, email and the cloud that could not be sent, with a button to try again.
  $$('[data-job-retry]', main).forEach(
    b =>
      (b.onclick = async () => {
        b.disabled = true;
        try {
          await api(`/outside/jobs/${b.dataset.jobRetry}/retry`, { method: 'POST' });
          toast('Tried again');
          go();
        } catch (e) {
          fail(e);
          b.disabled = false;
        }
      }),
  );
  const editCode = c => {
    const m = modal({
      title: c ? `Discount code ${c.code}` : 'New discount code',
      body: `<div class="form">
          <label class="field">Code<input id="dc-code" maxlength="20" value="${esc(c?.code || '')}" placeholder="e.g. STAFF" style="text-transform:uppercase"></label>
          <label class="field">Name<input id="dc-name" maxlength="60" value="${esc(c?.name || '')}" placeholder="e.g. Staff discount"></label>
          <label class="field">Gives<select id="dc-kind"><option value="pct">% off the bill</option><option value="flat" ${c?.kind === 'flat' ? 'selected' : ''}>Flat ₹ off the bill</option><option value="bogo" ${c?.kind === 'bogo' ? 'selected' : ''}>Buy X get Y free (one item)</option></select></label>
          <label class="field dc-bogo">Item<select id="dc-prod">${prods
            .filter(p => p.kind !== 'bundle')
            .map(p => `<option value="${p.id}" ${c?.product_id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`)
            .join('')}</select></label>
          <label class="field dc-bogo">Buy<input id="dc-buy" type="number" min="1" max="20" value="${esc(c?.buy_qty ?? 2)}"></label>
          <label class="field dc-bogo">Get free<input id="dc-get" type="number" min="1" max="20" value="${esc(c?.get_qty ?? 1)}"></label>
          <label class="field">Minimum bill ₹ <span class="muted">(optional)</span><input id="dc-min" type="number" min="0" step="1" value="${esc(c?.min_bill ?? '')}"></label>
          <label class="field" id="dc-vwrap"><span id="dc-vl">${c?.kind === 'flat' ? 'Amount off (₹)' : 'Discount %'}</span><input id="dc-val" type="number" min="0.01" step="0.01" value="${esc(c?.kind === 'flat' ? c.amount : (c?.pct ?? ''))}"></label>
          <label class="check full"><input type="checkbox" id="dc-auto" ${c?.auto ? 'checked' : ''}> Apply by itself when a bill qualifies (no code to pick)</label>
          <label class="check full"><input type="checkbox" id="dc-mob" ${c?.needs_mobile ? 'checked' : ''}> Ask for the staff member's mobile number</label>
          <label class="check full"><input type="checkbox" id="dc-on" ${!c || c.active ? 'checked' : ''}> Available at the till</label></div>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="dc-save">Save</button>`,
    });
    const kindUi = () => {
      const k = $('#dc-kind', m.el).value;
      $('#dc-vl', m.el).textContent = k === 'flat' ? 'Amount off (₹)' : 'Discount %';
      $('#dc-vwrap', m.el).style.display = k === 'bogo' ? 'none' : '';
      $$('.dc-bogo', m.el).forEach(x => {
        x.style.display = k === 'bogo' ? '' : 'none';
      });
    };
    $('#dc-kind', m.el).onchange = kindUi;
    kindUi();
    $('#dc-save', m.el).onclick = async () => {
      const kind = $('#dc-kind', m.el).value,
        v = Number($('#dc-val', m.el).value);
      const body = {
        code: $('#dc-code', m.el).value,
        name: $('#dc-name', m.el).value,
        kind,
        pct: kind === 'pct' ? v : 0,
        amount: kind === 'flat' ? v : null,
        needs_mobile: $('#dc-mob', m.el).checked,
        active: $('#dc-on', m.el).checked,
        auto: $('#dc-auto', m.el).checked,
        min_bill: Number($('#dc-min', m.el).value) || null,
        product_id: kind === 'bogo' ? Number($('#dc-prod', m.el).value) : null,
        buy_qty: Number($('#dc-buy', m.el).value),
        get_qty: Number($('#dc-get', m.el).value),
      };
      try {
        await api(c ? `/discount-codes/${c.id}` : '/discount-codes', { method: c ? 'PUT' : 'POST', body });
        toast('Discount code saved');
        m.close();
        go();
      } catch (e) {
        fail(e);
      }
    };
  };
  $('#dc-add').onclick = () => editCode(null);
  $$('[data-dcedit]', main).forEach(b => (b.onclick = () => editCode(codes.find(c => c.id === Number(b.closest('[data-dc]').dataset.dc)))));
  // A category is made at one counter; categories another counter already has are shown but can't be ticked.
  const cats = [...new Set(prods.map(p => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const editCounter = c => {
    const taken = new Map(counters.filter(x => x.active && x.id !== c?.id).flatMap(x => x.categories.map(k => [k.toLowerCase(), x.name])));
    const mine = new Set((c?.categories || []).map(k => k.toLowerCase()));
    const m = modal({
      title: c ? c.name : 'New kitchen counter',
      body: `<div class="form"><label class="field full">Name<input id="kc-name" maxlength="60" value="${esc(c?.name || '')}" placeholder="e.g. Ice-cream counter"></label></div>
        <div class="field">Categories made here<div class="chips">${cats
          .map(k => {
            const by = taken.get(k.toLowerCase());
            return `<label class="check chip"><input type="checkbox" data-kc="${esc(k)}" ${mine.has(k.toLowerCase()) ? 'checked' : ''} ${by ? 'disabled' : ''}> ${esc(k)}${by ? ` <span class="small muted">(${esc(by)})</span>` : ''}</label>`;
          })
          .join('')}</div></div>
        <div class="form"><label class="field full">Kitchen printer address (optional)<input id="kc-printer" maxlength="30" value="${esc(c?.printer || '')}" placeholder="e.g. 192.168.1.50"></label></div>
        ${c?.printer ? '<button type="button" class="btn sm" id="kc-test">🖨 Test print</button>' : ''}
        <label class="check"><input type="checkbox" id="kc-on" ${!c || c.active ? 'checked' : ''}> In use</label>`,
      foot: `${c ? '<button class="btn danger" id="kc-del">Delete</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="kc-save">Save</button>`,
    });
    $('#kc-save', m.el).onclick = async () => {
      const body = {
        name: $('#kc-name', m.el).value,
        categories: $$('[data-kc]:checked', m.el).map(i => i.dataset.kc),
        active: $('#kc-on', m.el).checked,
        printer: $('#kc-printer', m.el).value,
      };
      try {
        await api(c ? `/kitchen-counters/${c.id}` : '/kitchen-counters', { method: c ? 'PUT' : 'POST', body });
        toast('Counter saved');
        m.close();
        go();
      } catch (e) {
        fail(e);
      }
    };
    $('#kc-test', m.el)?.addEventListener('click', async () => {
      try {
        await api(`/kitchen-counters/${c.id}/test-print`, { method: 'POST' });
        toast('Sent to the printer');
      } catch (e) {
        fail(e);
      }
    });
    $('#kc-del', m.el)?.addEventListener('click', async () => {
      if (!(await confirmBox(`Delete ${c.name}? Its categories stop printing KOTs.`, 'Delete', true))) return;
      try {
        await api(`/kitchen-counters/${c.id}`, { method: 'DELETE' });
        m.close();
        go();
      } catch (e) {
        fail(e);
      }
    });
  };
  $('#kc-add').onclick = () => editCounter(null);
  $$('[data-kcedit]', main).forEach(b => (b.onclick = () => editCounter(counters.find(c => c.id === Number(b.closest('[data-kcid]').dataset.kcid)))));
  $('#st-save').onclick = async () => {
    const body = readForm(main);
    body.loyalty_enabled = body.loyalty_enabled ? '1' : '0';
    body.closed_weekdays = $$('[data-wd]:checked', main)
      .map(i => i.dataset.wd)
      .join(',');
    body.wholesale_auto_generate = body.wholesale_auto_generate ? '1' : '0';
    body.smtp_secure = body.smtp_secure ? '1' : '0';
    body.online_enabled = body.online_enabled ? '1' : '0';
    body.online_delivery = body.online_delivery ? '1' : '0';
    body.require_trusted_device = body.require_trusted_device ? '1' : '0';
    body.trust_local_network = body.trust_local_network ? '1' : '0';
    body.eod_maker_checker = body.eod_maker_checker ? '1' : '0';
    body.kot_auto_print = body.kot_auto_print ? '1' : '0';
    for (const f of ['feature_tables', 'feature_bundles', 'feature_timeclock', 'feature_bill_extras']) body[f] = body[f] ? '1' : '0';
    $$('[data-module]', main).forEach(i => {
      body[`module_${i.dataset.module}`] = i.checked ? '1' : '0';
    });
    body.wa_events = $$('[data-wa]:checked', main)
      .map(i => i.dataset.wa)
      .join(',');
    if (bk?.extra_dir_from_env) delete body.backup_dir;
    try {
      await api('/settings', { method: 'PUT', body });
      await loadBase();
      toast('Settings saved');
    } catch (e) {
      fail(e);
    }
  };
  $('#cl-from').onchange = e => {
    if (!$('#cl-to').value) $('#cl-to').value = e.target.value;
  };
  $('#cl-add').onclick = async () => {
    try {
      await api('/closures', {
        method: 'POST',
        body: { name: $('#cl-name').value, start_date: $('#cl-from').value, end_date: $('#cl-to').value || $('#cl-from').value },
      });
      toast('Closed date added');
      go();
    } catch (e) {
      fail(e);
    }
  };
  $('#wa-test')?.addEventListener('click', async e => {
    e.target.disabled = true;
    try {
      await api('/settings/whatsapp-test', { method: 'POST', body: { to: $('#wa-to').value } });
      toast('Test message sent — check WhatsApp on that phone');
    } catch (er) {
      fail(er);
    }
    e.target.disabled = false;
  });
  $('#rz-test')?.addEventListener('click', async e => {
    e.target.disabled = true;
    try {
      const r = await api('/settings/razorpay-test', { method: 'POST' });
      toast(`Razorpay connected (${r.mode} mode)`);
    } catch (er) {
      fail(er);
    }
    e.target.disabled = false;
  });
  // R135: opens a copy of the newest backup on its own and checks it; the live data is not touched.
  $('#bk-drill')?.addEventListener('click', async e => {
    e.target.disabled = true;
    try {
      const r = await api('/backups/drill', { method: 'POST' });
      toast(r.ok ? 'Restore drill passed' : `Restore drill failed: ${r.detail}`, !r.ok);
      go();
    } catch (er) {
      fail(er);
      e.target.disabled = false;
    }
  });
  $('#bk-now')?.addEventListener('click', async e => {
    e.target.disabled = true;
    try {
      const r = await api('/backups', { method: 'POST' });
      toast(r.extra_error ? `Backed up, but: ${r.extra_error}` : `Backed up (${mb(r.size)})`, !!r.extra_error);
      go();
    } catch (er) {
      fail(er);
      e.target.disabled = false;
    }
  });
  main.onclick = async e => {
    const b = e.target.closest('[data-cdel]');
    if (!b) return;
    try {
      await api(`/closures/${b.closest('[data-cid]').dataset.cid}`, { method: 'DELETE' });
      go();
    } catch (er) {
      fail(er);
    }
  };
};
