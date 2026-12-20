// Settings: the rules. Secrets never leave the server; the screen only learns whether each one is set.
import { ROLE_MODULES } from '../../modules.js';
import { readSettings, writeSettings } from './data.js';

const SECRETS = ['smtp_pass', 'razorpay_key_secret', 'razorpay_webhook_secret', 'whatsapp_token'];

// What the screens may see. `cloudServer`, `hubServer` and `modules` come from the app (routes.js).
export function publicSettings({ cloudServer, hubServer, modules }) {
  // The manager PIN hash never leaves the server.
  const { manager_pin_hash, pin_secret, smtp_pass, razorpay_key_secret, razorpay_webhook_secret, whatsapp_token, ...rest } = readSettings();
  return {
    ...rest,
    cloud_server: cloudServer,
    hub_server: hubServer,
    modules: modules.view(),
    role_modules: ROLE_MODULES,
    smtp_pass_set: !!smtp_pass,
    razorpay_secret_set: !!razorpay_key_secret,
    razorpay_webhook_set: !!razorpay_webhook_secret,
    whatsapp_token_set: !!whatsapp_token,
  };
}

// Saves what the settings screen sent. Read-only and computed fields are dropped; an empty secret keeps the saved one.
export function saveSettings(body) {
  const {
    manager_pin,
    current_pin,
    manager_pin_hash,
    pin_secret,
    taken_by,
    smtp_pass_set,
    razorpay_secret_set,
    razorpay_webhook_set,
    whatsapp_token_set,
    wa_reminder_last,
    modules: _m,
    role_modules: _r,
    cloud_server: _c,
    hub_server: _h,
    ...rest
  } = body || {};
  // Secrets are write-only: an empty box keeps the saved value.
  for (const k of SECRETS) if (rest[k] === '' || rest[k] == null) delete rest[k];
  if (rest.razorpay_key_id != null) rest.razorpay_key_id = String(rest.razorpay_key_id).trim();
  writeSettings(Object.entries(rest));
}
