// BakeWise invoicing its bakeries, on the BakeWise cloud (R120). Prices are the owner's price list (docs/national-plan.md Part 4):
// a yearly subscription per outlet (the central kitchen counts as one; head office is free), a one-time set-up fee
// (free for the first bakeries), and WhatsApp messages above the plan's monthly allowance, at cost. All plus GST.
// An issued invoice never changes: it keeps a copy of BakeWise's and the bakery's details as they were, its number
// comes from one series per financial year with no gaps, and a mistake is put right by cancelling it (it stays in the series).
// Runs on the cloud's database, SQLite or PostgreSQL (server/hub-db.js). Every method is async.
import { WA_INCLUDED } from './sync-hub.js';
import { nowLocal, sqliteHubDb } from './hub-db.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(s));
const isMonth = s => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s || ''));
const localToday = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const addYear = s => { const d = new Date(`${s}T12:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1); return addDays(d.toISOString().slice(0, 10), -1); };
const fyOf = s => { const y = Number(s.slice(0, 4)), m = Number(s.slice(5, 7)), start = m >= 4 ? y : y - 1; return `${start}-${String((start + 1) % 100).padStart(2, '0')}`; };
const months = (from, to) => { const out = []; for (let [y, m] = from.split('-').map(Number); `${y}-${String(m).padStart(2, '0')}` <= to; m === 12 ? (y++, m = 1) : m++) out.push(`${y}-${String(m).padStart(2, '0')}`); return out; };

export const STATES = { '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan',
  '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam',
  '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory' };

// The price list and BakeWise's own details. Prices can be changed here; issued invoices keep the prices they were made with.
export const BILLING_DEFAULTS = {
  seller_name: '', seller_address: '', seller_gstin: '', seller_pan: '', seller_email: '', seller_phone: '',
  bank_name: '', bank_account: '', bank_ifsc: '', upi_id: '',
  sac: '997331',                 // licensing the right to use software; to be confirmed with BakeWise's CA
  gst_rate: '18', subscription_price: '10000', setup_price: '30000', free_setups: '10', wa_rate: '0.115', due_days: '15',
};

// Rupees in words, Indian style: "Eleven Thousand Eight Hundred Rupees Only".
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = n => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const three = n => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', two(n % 100)].filter(Boolean).join(' ');
function words(n) {
  if (n === 0) return 'Zero';
  const parts = [], crore = Math.floor(n / 1e7), lakh = Math.floor(n / 1e5) % 100, thousand = Math.floor(n / 1e3) % 100, rest = n % 1000;
  if (crore) parts.push(`${words(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (rest) parts.push(three(rest));
  return parts.join(' ');
}
export function rupeesInWords(amount) {
  const paise = Math.round(round2(amount) * 100), r = Math.floor(paise / 100), p = paise % 100;
  return `${words(r)} Rupees${p ? ` and ${two(p)} Paise` : ''} Only`;
}

export function createHubBilling(dbOrQ, store) {
  const q = dbOrQ?.kind ? dbOrQ : sqliteHubDb(dbOrQ);
  if (q.kind === 'sqlite') q.raw.exec(`CREATE TABLE IF NOT EXISTS hub_billing_settings (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS hub_bakery_billing (
    bakery_id  INTEGER PRIMARY KEY REFERENCES hub_bakeries(id),
    legal_name TEXT, gstin TEXT, address TEXT, state_code TEXT, email TEXT, updated_by TEXT, updated_at TEXT
  );
  CREATE TABLE IF NOT EXISTS hub_invoices (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    bakery_id     INTEGER NOT NULL REFERENCES hub_bakeries(id),
    invoice_no    TEXT NOT NULL UNIQUE,
    fy            TEXT NOT NULL,
    seq           INTEGER NOT NULL,
    invoice_date  TEXT NOT NULL,
    due_date      TEXT NOT NULL,
    seller        TEXT NOT NULL,              -- BakeWise's details as they were on the invoice (JSON)
    buyer         TEXT NOT NULL,              -- the bakery's details as they were (JSON)
    lines         TEXT NOT NULL,              -- JSON
    taxable       REAL NOT NULL, cgst REAL NOT NULL, sgst REAL NOT NULL, igst REAL NOT NULL, total REAL NOT NULL,
    status        TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'paid', 'cancelled')),
    sub_from TEXT, sub_to TEXT, wa_from TEXT, wa_to TEXT, has_setup INTEGER NOT NULL DEFAULT 0, setup_waived INTEGER NOT NULL DEFAULT 0,
    paid_at TEXT, paid_ref TEXT, cancelled_at TEXT, cancel_reason TEXT,
    created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    UNIQUE (fy, seq)
  );
  CREATE INDEX IF NOT EXISTS idx_hub_invoices_bakery ON hub_invoices(bakery_id, invoice_date);`);

  const settings = async (t = q) => {
    const out = { ...BILLING_DEFAULTS };
    for (const r of await t.all('SELECT key, value FROM hub_billing_settings')) if (r.key in out) out[r.key] = r.value ?? '';
    return out;
  };
  const profile = async (id, t = q) => (await t.get('SELECT legal_name, gstin, address, state_code, email FROM hub_bakery_billing WHERE bakery_id = ?', Number(id))) || null;
  const live = "status != 'cancelled'";

  async function saveSettings(body, by) {
    const next = { ...(await settings()) };
    for (const k of Object.keys(BILLING_DEFAULTS)) if (k in (body || {})) next[k] = String(body[k] ?? '').trim().slice(0, k === 'seller_address' ? 300 : 120);
    next.seller_gstin = next.seller_gstin.toUpperCase();
    if (next.seller_gstin && !GSTIN.test(next.seller_gstin)) throw fail(400, "BakeWise's GSTIN is not in the right format");
    for (const k of ['gst_rate', 'subscription_price', 'setup_price', 'free_setups', 'wa_rate', 'due_days']) {
      if (!(Number(next[k]) >= 0) || next[k] === '') throw fail(400, `${k.replace(/_/g, ' ')} must be a number, 0 or more`);
    }
    await q.tx(async t => {
      for (const [k, v] of Object.entries(next)) await t.run('INSERT INTO hub_billing_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, v);
    });
    return settings();
  }

  async function saveProfile(bakeryId, body, by) {
    await store.forBakery(bakeryId);   // 404 for an unknown bakery
    const b = body || {}, gstin = String(b.gstin || '').trim().toUpperCase();
    if (gstin && !GSTIN.test(gstin)) throw fail(400, "The bakery's GSTIN is not in the right format");
    const state = String(b.state_code || (gstin ? gstin.slice(0, 2) : '')).padStart(2, '0');
    if (!STATES[state]) throw fail(400, "Choose the bakery's state");
    if (gstin && gstin.slice(0, 2) !== state) throw fail(400, "The bakery's GSTIN belongs to another state");
    const p = { legal_name: String(b.legal_name || '').trim().slice(0, 120), gstin: gstin || null, address: String(b.address || '').trim().slice(0, 300), state_code: state, email: String(b.email || '').trim().slice(0, 120) || null };
    if (!p.legal_name || !p.address) throw fail(400, "Enter the bakery's legal name and billing address");
    await q.run(`INSERT INTO hub_bakery_billing (bakery_id, legal_name, gstin, address, state_code, email, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(bakery_id) DO UPDATE SET legal_name = excluded.legal_name, gstin = excluded.gstin, address = excluded.address, state_code = excluded.state_code,
        email = excluded.email, updated_by = excluded.updated_by, updated_at = excluded.updated_at`, Number(bakeryId), p.legal_name, p.gstin, p.address, p.state_code, p.email, by || null, nowLocal());
    return profile(bakeryId);
  }

  // What the next invoice would hold: billable outlets from the bakery's sites, and whether its set-up fee is waived.
  async function suggest(bakeryId, t = q) {
    const view = await store.forBakery(bakeryId), id = view.bakery.id;
    const outlets = await view.activeOutlets();
    const setupDone = !!(await t.get(`SELECT 1 AS x FROM hub_invoices WHERE bakery_id = ? AND has_setup = 1 AND ${live}`, id));
    const waivedSoFar = (await t.get(`SELECT COUNT(DISTINCT bakery_id) AS n FROM hub_invoices WHERE has_setup = 1 AND setup_waived = 1 AND ${live}`)).n;
    const lastSub = (await t.get(`SELECT MAX(sub_to) AS t FROM hub_invoices WHERE bakery_id = ? AND sub_to IS NOT NULL AND ${live}`, id)).t;
    const lastWa = (await t.get(`SELECT MAX(wa_to) AS t FROM hub_invoices WHERE bakery_id = ? AND wa_to IS NOT NULL AND ${live}`, id)).t;
    return { outlets, setup_done: setupDone, setup_waive: waivedSoFar < Number((await settings(t)).free_setups), next_sub_from: lastSub ? addDays(lastSub, 1) : localToday(),
      next_wa_from: lastWa ? addMonth(lastWa) : null };
  }
  const addMonth = m => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };

  // Builds an invoice without saving it. opts: { date, subscription: { from, outlets }, setup: 'auto'|'charge'|'waive'|'none', whatsapp: { from, to } }
  async function draft(bakeryId, opts = {}, t = q) {
    const view = await store.forBakery(bakeryId), id = view.bakery.id, s = await settings(t), sug = await suggest(id, t);
    const date = opts.date || localToday();
    if (!isDate(date)) throw fail(400, 'Choose the invoice date');
    const lines = [], marks = { sub_from: null, sub_to: null, wa_from: null, wa_to: null, has_setup: 0, setup_waived: 0 };
    const overlap = (a, b, from, to) => t.get(`SELECT invoice_no FROM hub_invoices WHERE bakery_id = ? AND ${a} IS NOT NULL AND ${a} <= ? AND ${b} >= ? AND ${live}`, id, to, from);
    if (opts.subscription) {
      const from = opts.subscription.from, n = Number(opts.subscription.outlets);
      if (!isDate(from)) throw fail(400, 'Choose the date the subscription year starts');
      if (!Number.isInteger(n) || n < 1 || n > 9999) throw fail(400, 'The number of outlets is a whole number, 1 or more');
      const to = addYear(from), clash = await overlap('sub_from', 'sub_to', from, to);
      if (clash) throw fail(409, `Invoice ${clash.invoice_no} already covers part of ${from} to ${to}`);
      const rate = Number(s.subscription_price);
      lines.push({ kind: 'subscription', description: `BakeWise POS subscription, ${n} outlet${n === 1 ? '' : 's'}, ${from} to ${to} (central kitchen counts as one outlet; head office free)`, sac: s.sac, qty: n, unit: 'outlet-year', rate, amount: round2(n * rate) });
      Object.assign(marks, { sub_from: from, sub_to: to });
    }
    const setup = opts.setup || 'none';
    if (setup !== 'none' && !(setup === 'auto' && sug.setup_done)) {
      if (sug.setup_done) throw fail(409, 'This bakery has already had its set-up invoiced');
      const waive = setup === 'waive' || (setup === 'auto' && sug.setup_waive);
      const rate = Number(s.setup_price);
      lines.push({ kind: 'setup', description: waive ? `One-time set-up: menu, staff, linking computers, training (free: one of the first ${s.free_setups} bakeries)` : 'One-time set-up: menu, staff, linking computers, training',
        sac: s.sac, qty: 1, unit: 'bakery', rate: waive ? 0 : rate, amount: waive ? 0 : rate, list_price: rate });
      Object.assign(marks, { has_setup: 1, setup_waived: waive ? 1 : 0 });
    }
    if (opts.whatsapp) {
      const { from, to } = opts.whatsapp;
      if (!isMonth(from) || !isMonth(to) || from > to) throw fail(400, 'Choose the WhatsApp months, from and to');
      if (to >= date.slice(0, 7)) throw fail(400, 'WhatsApp messages are invoiced for months that have ended');
      const clash = await overlap('wa_from', 'wa_to', from, to);
      if (clash) throw fail(409, `Invoice ${clash.invoice_no} already covers WhatsApp messages in part of ${from} to ${to}`);
      const detail = [];
      for (const m of months(from, to)) {
        for (const r of await view.whatsapp(m)) if (r.extra > 0) detail.push({ month: m, site_no: r.site_no, outlet: r.outlet || `Outlet ${r.outlet_id}`, sent: r.sent, extra: r.extra });
      }
      const extra = detail.reduce((t, r) => t + r.extra, 0), rate = Number(s.wa_rate);
      lines.push({ kind: 'whatsapp', description: `WhatsApp messages above the plan's ${WA_INCLUDED.toLocaleString('en-IN')} per outlet a month, ${from} to ${to}`, sac: s.sac, qty: extra, unit: 'message', rate, amount: round2(extra * rate), detail });
      Object.assign(marks, { wa_from: from, wa_to: to });
    }
    if (!lines.length) throw fail(400, 'Choose what to invoice: subscription, set-up or WhatsApp messages');
    const buyer = await profile(id, t), sellerState = (s.seller_gstin || '').slice(0, 2), buyerState = buyer?.state_code || '';
    const taxable = round2(lines.reduce((t, l) => t + l.amount, 0)), rate = Number(s.gst_rate);
    const inter = !!sellerState && !!buyerState && sellerState !== buyerState;
    const half = round2(taxable * rate / 200);
    const tax = inter ? { cgst: 0, sgst: 0, igst: round2(taxable * rate / 100) } : { cgst: half, sgst: half, igst: 0 };
    const total = round2(taxable + tax.cgst + tax.sgst + tax.igst);
    const problems = [];
    if (!s.seller_name || !s.seller_address || !GSTIN.test(s.seller_gstin || '')) problems.push("BakeWise's name, address and GSTIN are not filled in (BakeWise billing details)");
    if (!buyer) problems.push("The bakery's billing details are not filled in");
    return { bakery_id: id, bakery: view.bakery.name, invoice_date: date, due_date: addDays(date, Number(s.due_days) || 0), fy: fyOf(date), lines, taxable, ...tax, total, gst_rate: rate, inter,
      seller: { name: s.seller_name, address: s.seller_address, gstin: s.seller_gstin, pan: s.seller_pan, email: s.seller_email, phone: s.seller_phone, state_code: sellerState,
        bank_name: s.bank_name, bank_account: s.bank_account, bank_ifsc: s.bank_ifsc, upi_id: s.upi_id },
      buyer: buyer && { ...buyer, state: STATES[buyer.state_code] || '' }, place_of_supply: buyerState ? `${buyerState} ${STATES[buyerState] || ''}`.trim() : '', words: rupeesInWords(total), problems, marks };
  }

  const view = r => r && { ...r, seller: JSON.parse(r.seller), buyer: JSON.parse(r.buyer), lines: JSON.parse(r.lines), words: rupeesInWords(r.total) };
  // One invoice at a time across the whole cloud, so numbers never repeat or skip.
  function issue(bakeryId, opts, by) {
    return q.tx(async t => {
      const d = await draft(bakeryId, opts, t);
      if (d.problems.length) throw fail(400, d.problems.join('. '));
      const last = await t.get('SELECT MAX(seq) AS seq, MAX(invoice_date) AS date FROM hub_invoices WHERE fy = ?', d.fy);
      if (last.date && d.invoice_date < last.date) throw fail(400, `The last invoice of ${d.fy} is dated ${last.date}; a new one cannot be dated earlier`);
      const seq = (last.seq || 0) + 1, no = `BW/${d.fy}/${String(seq).padStart(4, '0')}`;
      const r = await t.run(`INSERT INTO hub_invoices (bakery_id, invoice_no, fy, seq, invoice_date, due_date, seller, buyer, lines, taxable, cgst, sgst, igst, total,
          sub_from, sub_to, wa_from, wa_to, has_setup, setup_waived, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        d.bakery_id, no, d.fy, seq, d.invoice_date, d.due_date, JSON.stringify(d.seller), JSON.stringify({ ...d.buyer, place_of_supply: d.place_of_supply }), JSON.stringify(d.lines),
        d.taxable, d.cgst, d.sgst, d.igst, d.total, d.marks.sub_from, d.marks.sub_to, d.marks.wa_from, d.marks.wa_to, d.marks.has_setup, d.marks.setup_waived, by || null, nowLocal());
      return get(r.rows[0].id, null, t);
    }, { lock: 'invoices' });
  }
  const get = async (id, bakeryId, t = q) => {
    const r = await t.get('SELECT * FROM hub_invoices WHERE id = ?', Number(id));
    if (!r || (bakeryId != null && r.bakery_id !== Number(bakeryId))) throw fail(404, 'No such invoice');
    return view(r);
  };
  const list = async bakeryId => (await q.all(`SELECT id, invoice_no, invoice_date, due_date, taxable, cgst, sgst, igst, total, status, paid_at, paid_ref, cancelled_at, cancel_reason, sub_from, sub_to, wa_from, wa_to, has_setup, setup_waived
    FROM hub_invoices WHERE bakery_id = ? ORDER BY invoice_date DESC, seq DESC`, Number(bakeryId)))
    .map(r => ({ ...r, overdue: r.status === 'issued' && r.due_date < localToday() }));
  async function markPaid(id, { date, ref } = {}, bakeryId) {
    const inv = await get(id, bakeryId);
    if (inv.status !== 'issued') throw fail(409, inv.status === 'paid' ? 'This invoice is already paid' : 'This invoice is cancelled');
    const d = date || localToday();
    if (!isDate(d)) throw fail(400, 'Choose the date the money arrived');
    if (!String(ref || '').trim()) throw fail(400, 'Enter the payment reference (UTR, cheque or UPI number)');
    await q.run("UPDATE hub_invoices SET status = 'paid', paid_at = ?, paid_ref = ? WHERE id = ? AND status = 'issued'", d, String(ref).trim().slice(0, 80), inv.id);
    return get(inv.id);
  }
  async function cancel(id, reason, bakeryId) {
    const inv = await get(id, bakeryId);
    if (inv.status === 'cancelled') throw fail(409, 'This invoice is already cancelled');
    if (inv.status === 'paid') throw fail(409, 'A paid invoice cannot be cancelled here. Ask your accountant about a credit note.');
    if (!String(reason || '').trim()) throw fail(400, 'Give the reason for cancelling');
    await q.run("UPDATE hub_invoices SET status = 'cancelled', cancelled_at = ?, cancel_reason = ? WHERE id = ? AND status = 'issued'", nowLocal(), String(reason).trim().slice(0, 200), inv.id);
    return get(inv.id);
  }

  return { settings, saveSettings, profile, saveProfile, suggest, draft, issue, get, list, markPaid, cancel };
}

// The printable tax invoice, A4, as one HTML document. Everything shown comes from the invoice's own saved copy.
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = n => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qtyText = n => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 3 });
export function invoiceHtml(inv) {
  const s = inv.seller, b = inv.buyer, rate = inv.igst ? Math.round((inv.igst / (inv.taxable || 1)) * 1000) / 10 : Math.round((inv.cgst * 2 / (inv.taxable || 1)) * 1000) / 10;
  const banner = inv.status === 'cancelled' ? `<div class="stamp bad">CANCELLED${inv.cancel_reason ? `: ${esc(inv.cancel_reason)}` : ''}</div>` : inv.status === 'paid' ? `<div class="stamp ok">PAID ${esc(inv.paid_at)} · ${esc(inv.paid_ref)}</div>` : '';
  const wa = inv.lines.find(l => l.kind === 'whatsapp' && l.detail?.length);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(inv.invoice_no)}</title><style>
  @page { size: A4; margin: 14mm; } body { font: 12px/1.45 system-ui, 'Segoe UI', sans-serif; color: #1d2b29; margin: 0; }
  h1 { font-size: 20px; margin: 0 0 4px; color: #005954; } .row { display: flex; gap: 24px; justify-content: space-between; } .box { flex: 1; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; } th, td { border: 1px solid #d8d3c4; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f6f3ea; } td.n, th.n { text-align: right; white-space: nowrap; } .muted { color: #66766f; } .tot td { font-weight: 700; }
  .stamp { display: inline-block; border: 2px solid; padding: 3px 10px; font-weight: 700; margin: 8px 0; } .bad { color: #b3261e; } .ok { color: #1b7a3a; }
  .small { font-size: 11px; }</style></head><body>
  <div class="row"><div class="box"><h1>Tax invoice</h1><strong>${esc(s.name)}</strong><br>${esc(s.address)}<br>GSTIN ${esc(s.gstin)}${s.pan ? ` · PAN ${esc(s.pan)}` : ''}
    ${s.email || s.phone ? `<br>${esc([s.email, s.phone].filter(Boolean).join(' · '))}` : ''}</div>
    <div class="box" style="text-align:right"><strong>${esc(inv.invoice_no)}</strong><br>Date ${esc(inv.invoice_date)}<br>Due ${esc(inv.due_date)}<br>Place of supply: ${esc(b.place_of_supply || '')}</div></div>
  ${banner}
  <p><span class="muted">Billed to</span><br><strong>${esc(b.legal_name)}</strong><br>${esc(b.address)}<br>${b.gstin ? `GSTIN ${esc(b.gstin)}` : 'Not registered for GST'} · State ${esc(b.state_code)} ${esc(b.state || '')}</p>
  <table><thead><tr><th>#</th><th>Description</th><th>SAC</th><th class="n">Qty</th><th class="n">Rate</th><th class="n">Taxable value</th></tr></thead><tbody>
  ${inv.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.description)}</td><td>${esc(l.sac)}</td><td class="n">${qtyText(l.qty)} ${esc(l.unit)}</td><td class="n">${inr(l.rate)}</td><td class="n">${inr(l.amount)}</td></tr>`).join('')}
  </tbody><tfoot><tr><td colspan="5" class="n">Taxable value</td><td class="n">${inr(inv.taxable)}</td></tr>
  ${inv.igst ? `<tr><td colspan="5" class="n">IGST ${rate}%</td><td class="n">${inr(inv.igst)}</td></tr>` : `<tr><td colspan="5" class="n">CGST ${rate / 2}%</td><td class="n">${inr(inv.cgst)}</td></tr><tr><td colspan="5" class="n">SGST ${rate / 2}%</td><td class="n">${inr(inv.sgst)}</td></tr>`}
  <tr class="tot"><td colspan="5" class="n">Total</td><td class="n">${inr(inv.total)}</td></tr></tfoot></table>
  <p><strong>${esc(inv.words)}</strong></p>
  ${s.bank_account || s.upi_id ? `<p><span class="muted">Pay to</span><br>${s.bank_account ? `${esc(s.bank_name)} · A/c ${esc(s.bank_account)} · IFSC ${esc(s.bank_ifsc)}` : ''}${s.upi_id ? `${s.bank_account ? '<br>' : ''}UPI ${esc(s.upi_id)}` : ''}<br>Please quote ${esc(inv.invoice_no)} with the payment.</p>` : ''}
  ${wa ? `<p class="small"><strong>WhatsApp messages above the plan</strong></p><table class="small"><thead><tr><th>Month</th><th>Outlet</th><th class="n">Sent</th><th class="n">Above the plan</th></tr></thead><tbody>
    ${wa.detail.map(r => `<tr><td>${esc(r.month)}</td><td>${esc(r.outlet)}</td><td class="n">${r.sent}</td><td class="n">${r.extra}</td></tr>`).join('')}</tbody></table>` : ''}
  <p class="small muted">Computer-generated invoice. Tax is not payable on reverse charge.</p></body></html>`;
}
