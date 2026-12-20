# Orders

Saving and reading orders and walk-in bills: seasons and closures, the order rules a bakery sets (R-numbers in `docs/business-rules.md`), the order list, home screen counts, `createOrder`, estimates (R3, R36) and invoice numbers.

- `routes.js`: `/api/orders`, `/api/orders/:id`, `/api/check-order`, `/api/today`, `/api/my-business`, `/api/seasons`, `/api/closures`, `/api/estimates/:id/...`.
- `service.js`: the order rules, `loadOrder`, `createOrder` (every bill and order goes through it), loyalty points, the lists, and `issueInvoice` (numbers per branch).
- `estimates.js`: an estimate holds stock until it is paid, converted, returned or voided.
- `deps.js`: what this feature still takes from `server/index.js` (stock, recipes, kitchen tickets, wholesale prices, messages). Sprint 6 moves those.

Collecting money on a bill is in `billing`, refunds and due bills in `payments`.
