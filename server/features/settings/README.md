# Settings

The bakery's own settings: name, tax, receipts, backups, online payments and so on. Every bakery sets its own; nothing here is written for one bakery.

- `routes.js`: `GET /api/settings` and `PUT /api/settings`.
- `service.js`: what the screens may see (secrets never leave the server) and what may be saved.
- `data.js`: the `settings` table.

Other features read settings with `getSettings()` from `server/db.js`. The WhatsApp and Razorpay test buttons (`/api/settings/whatsapp-test`, `/api/settings/razorpay-test`) belong to those features.
