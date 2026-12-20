# Stock

How many of each finished item an outlet has, its batches and their expiry, and every movement with its reason.

- `routes.js`: `/api/products/:id/stock`, `/batches`, `/movements`, `/api/stock/bulk`, and removing an item.
- `service.js`: `moveStock` is the only way stock changes: selling, baking, wastage, transfers and returns in other features all call it, so the figure and its history always agree. `STOCK_KINDS` lists the reasons.

Raw materials are separate, in `inventory`.
