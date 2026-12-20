# Wholesale

Selling to other businesses: their menus and prices, order rules and credit, standing orders, invoices and statements, and the portal where they order for themselves.

- `routes.js`: `/api/wholesale…`, `/api/wholesale-menus…`, `/api/standing-orders…`, a customer's addresses, menus and portal logins, and `/api/portal/…`.
- `service.js`: prices, minimum quantities, cut-off times and credit (`wholesalePricing`, `wholesaleViolations`, `creditAvailable`).
- `standing.js`: standing orders and making the day's orders from them.
- `invoices.js`: what an account owes, credits, payments and statements.
- `portal.js`: the buyer's own sign-in, catalogue, orders and invoices. A buyer only ever sees their own account.
- `data.js`: single queries.

The order itself is made by `createOrder` in `orders`.
