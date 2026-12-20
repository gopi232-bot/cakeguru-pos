// WhatsApp: the business rules. See README.md.
import { outside } from '../../app-parts.js';
import { db, getSettings } from '../../db.js';
import { hhmm } from '../day-close/service.js';
import { loadOrder } from '../orders/service.js';
import { addDaysStr, fmtShort, today } from '../../lib/dates.js';
import { HttpError, need } from '../../lib/http.js';
import { round2 } from '../../lib/money.js';
import { log } from '../../log.js';
import { randomBytes } from 'node:crypto';

// Order updates as pre-approved WhatsApp templates. Messages are queued in whatsapp_messages (once per
// order + event + ref) and sent in the background, with retries. See docs/WHATSAPP.md for the templates.
export const WA_API = process.env.WHATSAPP_API_BASE || 'https://graph.facebook.com/v21.0';
// R136, R137: calls to WhatsApp, Razorpay, email and the cloud go through one helper, and their work is kept as jobs.
export const WA_TEMPLATES = {
  confirmed: 'cg_order_confirmed',
  payment_link: 'cg_payment_link',
  paid: 'cg_payment_received',
  ready: 'cg_order_ready',
  reminder: 'cg_pickup_reminder',
};
export const waOn = () => {
  const s = getSettings();
  return !!(s.whatsapp_token && s.whatsapp_phone_id);
};
export const waWanted = ev =>
  waOn() &&
  String(getSettings().wa_events || '')
    .split(',')
    .includes(ev);
export function waNumber(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  if (d.length === 10) return `91${d}`;
  if (d.length === 12 && d.startsWith('91')) return d;
  if (d.length === 11 && d.startsWith('0')) return `91${d.slice(1)}`;
  return null;
}
export const waMoney = n => `₹${round2(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const waWhen = o =>
  `${o.fulfillment === 'delivery' ? 'Delivery' : 'Pickup'} on ${fmtShort(o.pickup_date)}${o.pickup_window ? `, ${o.pickup_window}` : ''}`;
export function trackUrl(o) {
  const base = (getSettings().public_url || '').replace(/\/+$/, '');
  if (!base) return '-';
  let token = o.public_token;
  if (!token) {
    token = randomBytes(12).toString('base64url');
    db.prepare('UPDATE orders SET public_token = ? WHERE id = ?').run(token, o.id);
  }
  return `${base}/shop#/order/${token}`;
}
// Queues one update for a retail order's customer, if they agreed to WhatsApp and the event is switched on.
export function notify(orderId, event, extra = {}) {
  try {
    if (!waWanted(event)) return;
    const o = loadOrder(orderId);
    if (o.type !== 'order' || !o.customer_id) return;
    const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(o.customer_id);
    const to = c?.whatsapp_opt_in && waNumber(c.phone);
    if (!to) return;
    const first = String(c.name || 'there')
      .trim()
      .split(/\s+/)[0];
    const items = o.items.map(i => `${i.qty}× ${i.name}`).join(', ');
    const params = {
      confirmed: [first, `#${o.id}`, items.length > 80 ? `${items.slice(0, 77)}…` : items, waWhen(o), trackUrl(o)],
      payment_link: [first, waMoney(extra.amount), `#${o.id}`, extra.url || '-'],
      paid: [first, waMoney(extra.amount), `#${o.id}`, waMoney(Math.max(0, o.total - o.paid))],
      ready: [
        first,
        `#${o.id}`,
        o.fulfillment === 'delivery' ? 'packed and will be out for delivery soon' : `ready for pickup${o.pickup_window ? ` (${o.pickup_window})` : ''}`,
      ],
      reminder: [first, `#${o.id}`, waWhen(o)],
    }[event].map(v =>
      String(v || '-')
        .replace(/\s*\n\s*/g, ' ')
        .slice(0, 300),
    );
    const r = db
      .prepare('INSERT OR IGNORE INTO whatsapp_messages (order_id, customer_id, event, ref, to_number, template, params) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(o.id, c.id, event, extra.ref || '', to, WA_TEMPLATES[event], JSON.stringify(params));
    if (r.changes) {
      const id = Number(r.lastInsertRowid);
      outside.add('whatsapp', id, 'whatsapp');
      setImmediate(() => outside.runNow('whatsapp', id).catch(() => {}));
    }
  } catch (e) {
    log.error('whatsapp', `could not queue ${event} for order ${orderId}: ${e.message}`);
  }
}
export const waQueued = (orderId, event, ref) =>
  !!db.prepare('SELECT 1 FROM whatsapp_messages WHERE order_id = ? AND event = ? AND ref = ?').get(orderId, event, ref);
export async function waPost(to, template) {
  const s = getSettings();
  return outside.call('whatsapp', async signal => {
    const res = await fetch(`${WA_API}/${encodeURIComponent(s.whatsapp_phone_id)}/messages`, {
      method: 'POST',
      signal,
      headers: { authorization: `Bearer ${s.whatsapp_token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'template', template }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error?.error_user_msg || data.error?.message || `error ${res.status}`);
    return data.messages?.[0]?.id || null;
  });
}
// R137: one job per message. A failure is tried again after 1, 5 and 30 minutes, then shown on the dashboard.
// While WhatsApp is resting or unreachable the message waits; the bill was saved long before.
export async function sendQueuedMessage(ref) {
  const m = db.prepare('SELECT * FROM whatsapp_messages WHERE id = ?').get(Number(ref));
  if (!m || m.status === 'sent') return;
  if (!waOn()) throw new Error('WhatsApp is not set up');
  try {
    const wamid = await waPost(m.to_number, {
      name: m.template,
      language: { code: getSettings().whatsapp_lang || 'en' },
      components: [{ type: 'body', parameters: JSON.parse(m.params).map(text => ({ type: 'text', text })) }],
    });
    db.prepare(
      "UPDATE whatsapp_messages SET status = 'sent', wamid = ?, error = NULL, attempts = attempts + 1, sent_at = datetime('now','localtime') WHERE id = ?",
    ).run(wamid, m.id);
  } catch (e) {
    if (!e.resting) {
      db.prepare("UPDATE whatsapp_messages SET status = 'failed', error = ?, attempts = attempts + 1 WHERE id = ?").run(String(e.message).slice(0, 300), m.id);
      log.error('whatsapp', `message ${m.id} (${m.event}) failed: ${e.message}`);
    }
    throw e;
  }
}
// Messages queued before jobs existed get one, then everything due is tried.
export async function waFlush() {
  for (const m of db
    .prepare(
      "SELECT id FROM whatsapp_messages WHERE status IN ('queued','failed') AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'whatsapp' AND j.ref = CAST(whatsapp_messages.id AS TEXT))",
    )
    .all()) {
    outside.add('whatsapp', m.id, 'whatsapp');
  }
  return outside.runDue();
}
// Reminders for tomorrow's pickups and deliveries, once a day at the set time.
export function waReminders() {
  const s = getSettings();
  if (!waWanted('reminder') || s.wa_reminder_last === today() || hhmm() < (s.wa_reminder_time || '18:00')) return;
  db.prepare("INSERT INTO settings (key, value) VALUES ('wa_reminder_last', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(today());
  const tomorrow = addDaysStr(today(), 1);
  for (const o of db.prepare("SELECT id FROM orders WHERE type = 'order' AND status IN ('open','ready') AND pickup_date = ?").all(tomorrow))
    notify(o.id, 'reminder', { ref: tomorrow });
}
export const postSettingsWhatsappTest = async req => {
  need(waOn(), 'Enter the access token and phone number ID first, and save');
  const to = waNumber(req.body.to);
  need(to, 'Enter a 10-digit mobile number to send the test to');
  // hello_world is the sample template every WhatsApp Business account has.
  const wamid = await waPost(to, { name: 'hello_world', language: { code: 'en_US' } }).catch(e => {
    throw new HttpError(502, `WhatsApp: ${e.message}`);
  });
  return { ok: true, wamid };
};
export const postOrdersByIdWhatsappByMsgIdRetry = req => {
  const r = db
    .prepare("UPDATE whatsapp_messages SET status = 'queued', attempts = 0 WHERE id = ? AND order_id = ? AND status = 'failed'")
    .run(req.params.msgId, req.params.id);
  if (r.changes) {
    const job = outside.add('whatsapp', Number(req.params.msgId), 'whatsapp');
    if (job.status === 'failed') outside.retry(job.id);
    setImmediate(() => outside.runNow('whatsapp', Number(req.params.msgId)).catch(() => {}));
  }
  return { ok: true };
};
