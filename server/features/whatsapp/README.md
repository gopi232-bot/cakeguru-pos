# WhatsApp

Messages to customers through the WhatsApp Cloud API: order confirmed, ready, payment link, reminders.

- `routes.js`: the test button, trying one message again, and WhatsApp's own calls to the app.
- `service.js`: `notify` decides whether a message is wanted and puts it in the queue; `waFlush` sends the queue. Every send goes through `server/outside.js`, so a WhatsApp failure never holds up a bill (R136, R137).
