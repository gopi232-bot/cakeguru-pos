# Billing

What happens to a bill after it is made: discount codes, rush-hour collection (R38), printing, taking payments, sending a bill to the cashier, handing over an order, offers, the customer wallet, gift cards and the GST e-invoice.

- `routes.js`: `/api/discount-codes`, `/api/calendar`, `/api/manager-check`, `/api/rush-cashiers`, `/api/orders/:id/printed`, `/api/orders/:id/payments`, `/api/orders/:id/to-cashier`, `/api/orders/:id/fulfill`, `/api/orders/:id/refund-out`, `/api/offers/check`, the wallet, `/api/gift-cards`, the e-invoice and IRN routes.
- `service.js`: the rules behind them, including `fulfilOrder` (handing over and billing an order).
- `data.js`: single queries.
