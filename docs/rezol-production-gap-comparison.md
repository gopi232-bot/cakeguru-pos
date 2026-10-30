# Rezol versus Cake Guru: recipes and raw materials

Reviewed: 30 October 2026

**Verdict: No. The new Cake Guru production module does not yet cover all the functionality visible in the signed-in Rezol central-kitchen application.** It supports a basic recipe-to-production stock flow; Rezol also exposes a wider purchasing, valuation, departmental and inventory-closing workflow.

This comparison concerns the new PostgreSQL application at port 3100. Capabilities present in the separate legacy SQLite server do not count as delivered functionality in this new module.

## What was inspected

Read-only inspection of the existing signed-in dashboard and purchasing/production menus, purchase-order list, goods-receipt list, goods-issue list, ingredient-conversion form, daily-production-sheet filters, daily-production form, kitchen inventory closing and ingredient moving-average-price screen. No records were saved, approved, repriced, closed or deleted. The browser was returned to its original dashboard.

Rezol screen presence and visible fields are evidence of available screens, not proof of their underlying accounting or stock-posting correctness. Its dedicated recipe editor, recipe approval/versioning, nesting and complete reporting permissions were not verified. No percentage-coverage claim is justified from this review.

## Feature comparison

| Capability | Observed Rezol functionality | New Cake Guru module | Assessment |
|---|---|---|---|
| Raw-material master | Stock and ingredient names, categories, quantities and values appear across inventory screens | Ingredient flag on the product master; basic name/unit/stock tracking | Partial; not a complete raw-material master |
| Units and conversion | Dashboard displays Nos, Kg and Ltr; inventory closing has alternate closing quantity | Only each and kg; no general unit/pack conversion | Missing broader unit handling |
| Recipe-driven production | Daily-production form includes recipe selection and department | Ingredient quantities per finished unit/kg; recipe counter and consumed-production snapshot | Basic support; dedicated Rezol recipe-management parity not verified |
| Automatic consumption | Recipe selection is visible; actual deduction rules were not posted/tested | Ingredients deducted atomically when production is posted; insufficient or expired eligible stock rejects the operation | Available in our code and tested |
| Purchase orders | PO number/type/date, supplier, expiry, amount, status and approved-on fields; dashboard approval queue | No purchase-order workflow or approvals in the new module | Missing |
| Goods receipt / GRN | Number/date/time/vendor, subtotal, discount, cartage, CGST/SGST/IGST/VAT and total; contra entry link | Ingredient quantity, expiry and supplier-reference receipt only | Partial; quantity receipt is not a financial GRN |
| Department goods issue and return | GIN department, issuer/receiver, cancellation/status fields; issue-return menu | Finished-product dispatch/partial receipt, not a raw-material departmental issue/return ledger | Missing equivalent raw-material workflow |
| Ingredient conversion | From/to ingredient, current quantities, conversion quantities and department | No ingredient-to-ingredient conversion transaction | Missing |
| Production planning | Adhoc indent; production sheet by department, dispatch date and slot; ingredient-list action | Manual production posting | Missing demand/slot-driven planning |
| Production modes | Daily-production form offers Adhoc and As Per Production Sheet | Manual output posting with recipe consumption | Partial |
| Stock valuation | Quantity/value dashboard and ingredient moving-average price with difference percentage/new value | Quantity lots and stock movements; no ingredient cost valuation | Missing |
| Reorder/danger dashboard | Reorder/danger indicators visible | No ingredient minimum/reorder thresholds or procurement alert queue | Missing |
| Inventory closing | Kitchen closing quantity and alternate quantity, Close Month; audit/adhoc closing menus | Cashier/Finance cash reconciliation only | Missing raw-material inventory closing |
| Wastage | Purchasing, kitchen and dispatch wastage menu entries | Finished-product wastage screen and kitchen acknowledgment; stock API can deduct an ingredient with appropriate supervisor authority | Partial; no complete raw-material wastage screen/cost workflow |
| Supplier analytics | Top vendors by value on dashboard | Supplier reference text, not vendor master/analytics | Missing |
| Food trials | Food Trial menu entry | No dedicated trial/R&D workflow | Missing; Rezol trial rules not inspected |
| Batch expiry | Not established by inspected Rezol screens | Expiry-first eligible lot allocation, FIFO within equal expiry, production labels | Available in our module; not a verified cross-product comparison |

**Cash day-end is not raw-material closing.** Approving a cash drawer does not count ingredients, value stock, reconcile inventory differences or close a kitchen inventory period.

## Specific recipe-management limitations in our module

The current recipe stores one component list per finished product, increases a version counter and saves the recipe/consumption snapshot with production. It does not yet provide a complete recipe browsing/loading screen, recipe approval workflow, immutable history of every authoring revision, nested semi-finished recipes, variable batch yields, ingredient costing or standard-versus-actual consumption analysis. These are our identified gaps; this review did not establish that every one is available in Rezol.

## Work required before claiming functional parity

1. Build the raw-material master, categories, purchase/base/recipe units, pack conversions and vendor master.
2. Add PO approval, priced/tax-bearing GRN, partial receipt, purchase returns and department issue/acceptance/return documents.
3. Implement valuation and valued stock movements, then ingredient/recipe cost rollups and controlled corrections.
4. Add indent/dispatch-slot planning, production sheets and ingredient requirement summaries.
5. Add raw-material wastage, physical stock counts, approved variance adjustments and inventory period closing/audit/reopen controls.
6. Complete recipe management and separately verify the remaining Rezol recipe/trial/report screens before asserting full parity.

Do not copy a price-reset action as an unaudited direct balance edit. Corrections in our system should retain approval, reason and a traceable stock/value adjustment.

## Evidence locations

Rezol pages inspected: [dashboard](https://ck.rezol.net/ck_dashboard), [purchase orders](https://ck.rezol.net/view_purchase_order?dept_id=7), [GRNs](https://ck.rezol.net/goods_receipt_list?dept_id=7), [goods issues](https://ck.rezol.net/goods_issue_list?dept_id=7), [ingredient conversion](https://ck.rezol.net/view-ingredient-conversion?dept_id=8), [production sheet](https://ck.rezol.net/daily-production-sheet?dept_id=8), [daily production](https://ck.rezol.net/daily_prod?dept_id=8), [inventory closing](https://ck.rezol.net/kitchen_closing?dept_id=8), and [ingredient moving-average valuation](https://ck.rezol.net/ingredient-moving-average?dept_id=8). These require the user's authorized signed-in session.

Local evidence: server/next/manufacturing.js, server/next/lots.js, server/next/service.js, server/next/app.js, public/next/app.js and db/migrations/008_recipes.sql. See sprint-execution-status.md for broader implementation and acceptance status.
