# Cakes

Custom cakes from the order form to the customer: what a bakery offers (templates, sizes, flavours and other lists), the price of a cake, cake orders and changes to them, the cake kitchen board and dispatch. Every list and price is the bakery's own setting.

- `routes.js`: the requests (`/api/cake-config`, `/api/cake-price`, `/api/cake-menu`, the cake menu lists, `/api/cake-orders`, `/api/cake-kitchen`, `/api/dispatch`, photo and voice-note uploads). Each handler is in `service.js` or `kitchen.js`.
- `service.js`: cake configuration, pricing (`priceCake`), the order form and settling a finished cake (R27).
- `kitchen.js`: the cake kitchen board (R25), assigning a chef, marking a cake prepared, the kitchen report rows and dispatch.
- `data.js`: single queries.
- `deps.js`: what this feature still takes from `server/index.js` (taxes, messages, phone numbers). Sprint 6 moves those.

Orders themselves are saved by the orders feature (`createOrder`); the cake order form builds the cake's lines and passes them on.
