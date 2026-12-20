# Stores and purchasing

Raw materials and everything that moves them: recipes, suppliers, purchase bills, purchase orders, month-end audits, and sending materials to an outlet. The screen is "Stores & purchasing" on the dashboard.

- `routes.js`: `/api/inv/…`.
- `service.js`: materials, recipes and raw-material stock. `moveMaterial` is the only way raw-material stock changes; `consumeRecipes` uses up the ingredients when an item is made or sold.
- `suppliers.js`: suppliers, the approved list, and when a purchase order is needed.
- `purchases.js`: purchase bills, returns and supplier payments. `purchase-orders.js`: orders and the owner's approval (R57).
- `audits.js`: the month-end count and its lock. `home.js`: the figures on the first tab.
- `transfers.js`: material indents and sending materials.
- `material-sheet.js`: the Excel upload and download of raw materials (R65).
- `data.js`: single queries.
