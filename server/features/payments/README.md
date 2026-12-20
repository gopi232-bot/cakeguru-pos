# Payments and refunds

Money owed and money going back: due bills settled by finance (R39), sales returns, waiving a balance, changing how a payment was made, feedback, payment requests with a UPI link, and Razorpay online payments.

- `routes.js`: `/api/due-bills`, `/api/orders/:id/return`, `/api/orders/:id/waive`, `/api/payments/:id/method`, `/api/orders/:id/audit`, `/api/orders/:id/feedback`, `/api/orders/:id/payment-requests`, `/api/payment-requests/...`, the customer's `/pay/:token` pages, `/razorpay/webhook`, `/api/settings/razorpay-test`. Two order routes that sat in the Razorpay section are here too: `PUT /api/orders/:id/items` and `GET /api/orders-bulk`.
- `service.js`: the rules behind them, including `markRequestPaid` (safe to call twice) and `dueBillRows` (also used by the due bills report).
- `data.js`: single queries.
- `deps.js`: what this feature still takes from `server/index.js` (stock, messages, wholesale prices, the outside-service helper, rate limits). Sprint 6 moves those.

Razorpay is called through `outside` (R136), so a slow or broken gateway never holds up the till.
