# Small-bakery production and purchasing implementation plan

Planning date: 30 October 2026
Status: Scope approved by the user; implementation of this expansion has not started.

## Agreed outcome

Provide six simple work areas: **Ingredients, Purchases, Recipes, Production, Dispatch/Receipt, and Stock Checks & Wastage**. Reports appear inside the relevant work area. Routine purchasing uses one purchase-and-receipt form rather than separate mandatory PO and GRN processes.

The complete production/purchasing workspace is accessible **only to individually authenticated Purchase Managers and Production Managers**, within their assigned locations. Other employee roles, including Admin, Finance, Supervisor, Icing, Biller and Cashier, do not receive this workspace or its private operational data automatically.

This plan builds on the existing PostgreSQL application, recipes, batch stock, dispatch, authentication and audit controls. It does not restart that implementation or treat it as empty. It replaces the earlier assumption that Admin edits recipes and generic Production staff enter raw-material receipts.

## Access and responsibilities

Use explicit roles `purchase_manager` and `production_manager`. Being a manager by name, having Admin access, or receiving temporary Cashier access does not qualify a login for either role.

| Function | Purchase Manager | Production Manager |
|---|---|---|
| Open restricted workspace | Yes, assigned locations | Yes, assigned locations |
| Ingredients, categories, units and pack definitions | Create/update; used definitions require a controlled new version | View quantities, units and expiry; no direct master/rate changes |
| Suppliers, purchase bills and supplier returns | Create/post/reverse through controlled documents | View receipt quantities/status needed for production; supplier commercial/payment details hidden |
| Recipes and reusable preparations | View ingredient requirements and estimated costs | Create, copy, revise and use recipes |
| Production requirements and batches | View | Plan/post production and record actual output |
| Dispatch and finished-goods return to kitchen | View | Post dispatch and assess/accept returned goods |
| Routine kitchen wastage | View/report | Record quantity, reason and disposition |
| Physical stock count | View/review | Enter count and submit differences |
| Stock adjustment | Review/post reasoned adjustment; configurable second-person approval for material differences | Submit differences; no silent balance overwrite |
| Reports | Purchase, stock value, recipe cost and wastage reports | Production, consumption, estimated recipe cost, dispatch and wastage reports |
| User/role administration | No inherent authority | No inherent authority |

Admin assigns/revokes these roles through staff settings without opening the restricted workspace. An owner who also performs purchasing/production uses an explicitly assigned manager login, separate from the Admin login. A small business may assign both manager roles to one individual; a cashier/biller role combination never grants manager access. Where second-person approval is enabled, the same actor cannot approve their own exception using another role.

### Preserve the existing outlet workflow

- Outlet Supervisors keep a separate, limited outlet task screen to accept their own finished-goods deliveries, confirm cake arrival and report outlet wastage/returns. This is not access to the production workspace.
- Biller/Cashier users retain finished-item availability in POS. No raw-material quantities, recipes, purchase rates or supplier records are exposed there.
- Icing users retain their assigned cake-preparation queue without recipe, purchase or inventory-cost access.
- Finance retains its separate payments/refunds and retail day-end workflow. Production/purchasing access is not implied. Purchase paid/due status is bookkeeping linked to the approved finance process, not authority to transfer money.
- Manager access is checked for pages, APIs, searches, downloads, exports, print views, audit details and cached responses. Hiding menu buttons alone is insufficient.

## Scope boundaries

### Build now

Raw-material master and categories; base/purchase/recipe unit conversions; vendor master; combined purchase/receipt with expiry and document details; supplier returns; recipe browsing/editing and cost estimates; one level of reusable preparations such as sponge and cream; daily requirements and production; dispatch/partial receipt; usable returns versus waste; physical counts and reasoned stock adjustments; basic costing, low-stock alerts and reports.

### Keep optional or defer

- Optional supplier purchase list; no compulsory PO/approval chain for routine purchases.
- No separate purchasing, kitchen and dispatch accounting departments as a prerequisite.
- No separate general ingredient-conversion screen: normal preparations are produced through recipes.
- No unlimited recipe nesting, advanced R&D/Food Trial module or elaborate dispatch-slot scheduling.
- No separate monthly, audit and adhoc closing screens in the initial release.
- No unaudited moving-average-price reset or direct stock balance editing.
- No image handling, cloud provisioning or changes to unrelated legacy wholesale/loyalty/portal functions in this expansion.

## Sprint sequence

Planning units: Sprint P0 is two working days; P1-P6 are approximately five working days each. This is around 32 engineering working days, not a committed delivery date. Allow roughly 7-9 calendar weeks with one full-time developer and part-time QA/business review; re-estimate after P0 and adjust for actual staffing. Existing unrelated sprint work is not silently included in this estimate.

### P0 - Finalize workflows and permissions (2 days)

Deliverables:

- Confirm the permission matrix and store/kitchen/outlet ownership model using the existing HO structure.
- Walk through purchase, recipe, preparation, production, return, waste and physical-count examples.
- Fix base-unit precision, rounding, batch-yield and valuation rules using sample bakery items. Keep mass, volume and count distinct; do not assume kg and litres are interchangeable.
- Define eligible stock, purchase-return valuation, permitted stock adjustments, payment-status attribution and configurable exception approvals.
- Inventory current endpoints/data leaks and produce a role/data migration map.

Acceptance: a worked example covers purchase of a pack, partial recipe use, preparation yield, finished production, dispatch, sale, waste and closing count without double deduction. Unit quantities and monetary totals reconcile. No unresolved implementation-critical calculation rule remains.

### P1 - Restrict the workspace and its data (5 days)

Deliverables:

- Add manager roles, explicit location grants and restricted navigation/login landing pages.
- Move ingredient management/receipts out of generic Admin/Production access; move recipe authoring to Production Manager.
- Split retail product APIs from private ingredients, suppliers, purchase rates and recipes. Close existing broad product/stock/audit/operation endpoints and export paths as needed.
- Preserve only the limited outlet/icing/POS functions described above.
- Apply expiry, revocation and command-cache access checks to both new roles.
- Migrate role grants by explicit review; do not automatically promote every existing Production employee. Keep the new workspace disabled until eligible manager assignments and access tests are complete.

Acceptance: Purchase/Production Managers can enter only assigned locations. Admin, Finance, Supervisor, Icing, Biller and Cashier logins are denied direct production/private-data requests, including guessed URLs and exports. Removing a manager role immediately blocks subsequent private reads and writes. Existing POS/outlet operations still work without ingredient data leakage.

### P2 - Ingredients, units and suppliers (5 days)

Deliverables:

- Ingredients screen with categories, active/archive status, base unit, purchase packs, recipe units, minimum stock and relevant expiry tracking.
- Exact conversions such as a 25-kg flour bag into recipe grams, a litre into ml and a box into pieces. Prevent cross-dimension conversion without an explicit approved ingredient-specific basis.
- Supplier master with only the contact/bill information needed to purchase.
- Ingredient stock/lot views and low-stock list. Production Manager has a quantity/expiry view, not supplier-rate editing.
- Preserve conversion snapshots on posted documents; later master changes cannot rewrite history.

Acceptance: buying one pack and consuming a fraction produces the exact expected base-unit balance. Whole-item restrictions and unsuitable units are rejected. Used ingredients are archived rather than deleting their history. Stock does not change merely because a master is edited.

### P3 - One-screen purchases and returns (5 days)

Deliverables:

- Combined supplier bill and physical receipt: supplier, bill reference/date, multiple lines, received quantity, purchase unit/rate, applicable bill taxes/discounts/charges, expiry and paid/due bookkeeping.
- Draft -> posted workflow; stock and valuation change only on posting. Duplicate bills/retries are detected without duplicate stock.
- Partial receipt support on a simple outstanding purchase list where needed; formal POs remain optional.
- Purchase-return action against available, unconsumed receipt stock. Posted corrections use reversal/correction documents with reasons.
- Valued ingredient movement ledger and automatic reviewed cost valuation; estimated recipe cost uses a defined current-cost basis. No manual price-reset shortcut.

Acceptance: a purchase posts quantity/value once; duplicate submission does not double it. Returns cannot exceed eligible stock. Amounts reconcile with approved sample supplier bills. Posting/reversing a purchase preserves the stock/valuation trail. Paid/due status does not itself move bank/cash funds.

### P4 - Recipes and daily production (5 days)

Deliverables:

- Recipe browse, open, copy and revise screens; defined batch/yield, ingredient quantities and estimated ingredient cost. Retain authoring versions and the version used by each batch.
- One level of reusable preparations. Manufacturing a preparation consumes its inputs; using that preparation consumes its stock, not those inputs again. Reject cycles and unsupported nesting.
- Daily requirement list from due cake orders and simple outlet requests; manual additions allowed.
- One production screen for planned or manual batches, ingredient requirements, availability warnings, actual finished output and production labels.
- Record actual ingredient consumption/variance where permitted and explain output/yield differences. Distinguish ingredient cost from a full profit figure that would also require labour/overheads.
- Explicit custom-cake link between preparation/production and the existing icing order. Do not deduct ingredients merely for quoting, marking icing complete or changing invoice weight.

Acceptance: a batch consumes ingredients exactly once and creates the correct output. Retry/cancellation/correction does not repeat or silently undo posted movements. Insufficient/expired stock fails safely. Updating a recipe does not alter older batches. Sales reduce finished stock only. Unusual yield/consumption requires a reason.

### P5 - Dispatch, receipt, returns and stock checks (5 days)

Deliverables:

- Simplify existing dispatch/partial receipt into the Dispatch/Receipt workspace for Production Manager.
- Maintain outlet-only physical acceptance with minimal finished-goods details. Raw-material departmental movement screens are not required for ordinary bakery operation.
- Link shortages/damage and returns to their original movements. Preserve existing financial responsibilities without exposing production screens to Finance.
- Allow kitchen assessment of usable finished returns separately from unusable wastage. Never convert a returned cake into ingredient stock automatically.
- Common Stock Checks & Wastage screen: count date/location, book versus counted quantity, difference, reason and approval where configured.
- Add raw-ingredient wastage explicitly; the existing finished-product screen is not treated as equivalent coverage.
- Post auditable quantity/value adjustments; no silent balance overwrite or forced monthly lock.

Acceptance: sent = accepted + unresolved + approved loss. Partial receipt/retry conserves quantities. Returned goods enter usable stock only after an eligible manager accepts them. Physical counts and waste cannot deduct twice. Only the designated manager roles handle raw-material counts/adjustments.

### P6 - Reports, migration and acceptance (5 days)

Deliverables:

- Reports inside the six work areas: low stock/expiry, purchases and due status, ingredient stock/value/movements, estimated recipe cost, planned/actual production and consumption, wastage, dispatch/returns and physical-count differences.
- Role-filtered download/print views; Production Manager does not gain supplier-commercial data through an export.
- Migration rehearsal for existing ingredients/units, suppliers, recipes, opening lots/values and role assignments. Review unknown expiry/conversion/cost history rather than inventing balancing entries.
- Browser walkthroughs using separate Purchase Manager, Production Manager, dual-manager, unrelated employee and Admin accounts.
- Concurrent/retry/expiry/return tests, reconciliation, backup/restore and a realistic mixed production/purchase workload check.
- Short manager guides and operator acceptance session. Ship the restricted module only after the gates below pass.

Acceptance: all permissions, quantity/value reconciliations and regression tests pass; the six-screen workflow can be completed without using another employee's login. Stock effects are traceable to a posted document. An operator can perform routine purchasing and production without a mandatory PO/approval/closing chain.

## Mandatory regression scenarios

1. Unrelated employee requests a raw-material/recipe URL, search, audit detail, print or export: denied without data leakage.
2. Manager changes the location identifier: denied unless explicitly assigned there.
3. Manager access expires/revokes with a screen already open: next command/read and cached-response retrieval are denied.
4. Biller+Cashier combination does not acquire either manager role.
5. Duplicate purchase, batch, dispatch, receipt, return or stock adjustment: one business effect.
6. Concurrent production attempts consume the last available ingredient: no unapproved oversell or negative lot.
7. Preparation plus final product plus sale: raw ingredients are consumed once at the correct stage.
8. A cake's finished weight changes: selling value changes without an unexplained ingredient-stock correction.
9. Purchase pack changes or recipe revision occurs: posted historical quantities/cost snapshots remain intact.
10. Purchase return, usable finished return, spoilage and physical-count adjustment have distinct, reconciled stock/value effects.
11. Outlet Supervisor accepts only their delivery; no ingredient, recipe, supplier or cost access is granted.
12. Existing Biller/Cashier, Finance, Icing, privacy, outbox and restoration regression tests continue to pass.

## Release gates and evidence

No production/purchase data is exposed until P1 access controls pass. No full-parity or enterprise-readiness claim follows from this plan alone. Release requires role-matrix evidence, reconciled unit/cost examples, successful migration rehearsal, end-to-end browser checks, operator acceptance and tested recovery. Real printer checks remain a hardware acceptance task; cloud provisioning remains deferred.

This is a new scoped expansion plan, not a claim that P0-P6 have already been implemented. See [current execution status](sprint-execution-status.md) for the existing application baseline and [Rezol comparison](rezol-production-gap-comparison.md) for observed gaps.
