# Reports

Every report on the dashboard: sales, bills, customers, items, tax, staff, stock, kitchen, cash and inventory. Each report is built once as a model (title, figures, tables, totals) and the screen, print, CSV, Excel, the report inbox and scheduled emails all show that same model, so a figure can never differ between them.

- `routes.js`: `GET /api/report`, `GET /api/report.xlsx` and `GET /api/report-runs/:id/xlsx`. Hides the expected cash in a drawer from anyone without the right to see it (blind count).
- `service.js`: the list of reports (`REPORTS`), `buildReport(kind, params)`, and turning a model into HTML, CSV or Excel.
- `queries/`: the data layer, one file per report group (`groups.js`). Sales and inventory are each in two files (`sales.js` and `bills.js`, `inventory.js` and `purchases.js`). Only this folder reads the tables.
- `groups.js`: which group each report is in, and the kitchen reports.
- `data.js`: the saved run of a scheduled report.
- `deps.js`: the few things reports still take from parts of the app that have not moved into a feature yet (stock, purchases, kitchen, cash). `server/index.js` fills it in at start-up. When one of those parts moves (Sprints 5 and 6), the reports import it from its service instead.

Filters every report shares (date ranges, outlets, order types, tax columns) are in `server/lib/report-filters.js`; the Excel writer is `server/lib/xlsx.js`.

Before and after any change here, `node scripts/money-snapshot.mjs` runs every report on a copy of a database and compares every figure.
