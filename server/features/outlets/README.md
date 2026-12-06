# Outlets

A bakery's shops and central kitchens; what each outlet sells and at what price; when the kitchen sends stock (dispatch slots); and indents, an outlet asking its kitchen for stock.

- `routes.js`: `/api/outlets…`, `/api/auth/outlet` (work at another outlet), `/api/dispatch-slots…`, `/api/indents…`, `/api/kitchen/indents`, `/api/kitchen/send`, `/api/devices/:id/outlet`.
- `service.js`: the rules, for example the plan's outlet limit (R126), the cut-off for indents, and R58 (goods sent without an indent).
- `data.js`: the `outlets`, `outlet_products`, `dispatch_slots`, `indents` and `indent_items` tables.

For other features: `outletById(id)` and `activeOutlet(id)` from `service.js`.

It needs these from other features, passed in by `server/index.js`: sign-in (`can`, `managerOk`, `userView`), the plan (`modules`), products (`productRows`) and stock (`moveStock`).
