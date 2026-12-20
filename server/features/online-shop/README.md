# Online shop

The public shop page: what is on sale, delivery areas and times, placing an order, and following it.

- `routes.js`: `/api/shop/…`. These are open to the internet, so each has a limit on requests (`rateLimit` in `staff/sign-in.js`).
- `service.js`: the rules. Prices are always worked out here, never taken from the browser.
- `data.js`: single queries.

The order itself is made by `createOrder` in `orders`.
