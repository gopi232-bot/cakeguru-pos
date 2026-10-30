# Existing application vs proposed Cake Guru workflow

Date: 29 October 2026

## Assessment

The application provides much of the underlying order and stock functionality, but it does **not yet implement the proposed workflow end to end**. The main changes concern separation of duties, restricted screens, bill settlement, production labeling and wastage documentation. Configuration alone will not complete the workflow.

This report interprets the attached handwritten workflow and compares it with the current source code. It does not change the application. Existing behavior was checked in source, not demonstrated through live acceptance testing.

## Interpretation of the attached workflow

- Cake Guru HQ oversees two retail branches and a central kitchen. The handwritten branch names appear to be Thyagaraja Nagar and Gandhi Nagar; spelling should be confirmed. The illustrated IDs are 001, 002 and 003; treat these as business codes rather than assuming current database IDs.
- Users belong to branches and receive defined powers. Admin oversees everything except POS operation. Central kitchen supervisors manage production loading. Login names can identify a staff member or a common counter/team.
- Normal sales flow: customer → biller creates bill → cashier accepts the bill and handles payment mode → tax invoice.
- Ordinary POS navigation contains only Today's dashboard, New Sale and Cake Builder.
- Custom cake details and advance are captured together. Customer receives an advance receipt and unique order number through WhatsApp. Icing staff use a separate restricted login, select work by date, prepare in advance of delivery and mark completion. Completed work returns to the sales team.
- Regular production follows its own flow: item-wise production entry → software label → dispatch to outlet → pending receipt → supervisor physically verifies and accepts → outlet stock increases → sale reduces stock → wastage is recorded and printed for production.

The cashier line is interpreted as authority to accept/settle bills and change payment mode, without changing items, quantities or prices. The handwritten wording and the timing of tax-invoice generation require final confirmation before implementation.

## Detailed comparison

| Proposed requirement | Existing application | Fit | Work required |
|---|---|---|---|
| HQ, two shops and one central kitchen | Outlets support shop/kitchen types, individual stock, menus, drawers and business days; dashboard aggregates outlets | Supported foundation | Configure the actual three locations and their business codes; verify routing and totals |
| Users tagged to branches | Users have home_outlet; trusted devices and sessions can also select an outlet; manager switching exists | Partial | Enforce an explicit allowed-branches policy on reads and writes; define precedence between device and staff branch |
| Admin accesses everything except POS | Billing actions are blocked for admin unless also assigned biller; admin still has sell permission and can enter POS screens | Partial | Block POS entry for the intended admin profile and remove its POS link; keep office reporting available |
| Central kitchen supervisor controls production loading | Production, baked-stock entry, kitchen indents and dispatch exist, but use broader sell/manage permissions | Partial | Introduce a production supervisor profile with production/dispatch rights and no retail billing or unrelated settings |
| Individual or common login name | Named staff accounts can be created | Partial | Prefer individual identities; if a shared counter login is required, record the responsible operator for approvals, settlement and stock acceptance |
| Separate biller and cashier | Current roles use biller; legacy cashier maps to biller. Biller rights include sales and collection by default | Gap | Create distinct roles and a settlement queue with separate creator and collector identities |
| Biller creates a bill; cashier only handles payment and acceptance | Checkout currently allows billing and collection in one flow. Unpaid orders/dues and payment-method changes exist, but are not a restricted cashier handoff | Gap | Persist a pending-settlement bill, freeze its items/prices and let cashier settle it without editing commercial details |
| Generate tax invoice after cashier acceptance | Existing checkout produces invoices/receipts; there is no dedicated cashier-acceptance boundary | Partial | Define draft number vs final invoice number and ensure invoice generation occurs once at the agreed event |
| POS has only Today, New Sale, Cake Builder | POS navigation also includes production, orders, stock, customers, indents and other screens depending on role | Gap | Add role-specific navigation and matching API authorization; relocate supervisor duties to their own workspace |
| Cake form captures all details and advance | Dedicated cake-order form supports specifications, customer, recipient, timing, media, options and payments | Largely supported | Validate all required fields against the final business form; resolve who may collect the advance under the cashier model |
| Advance receipt and unique order number on WhatsApp | Unique order IDs, printable documents and optional WhatsApp confirmation/payment notifications exist | Partial | Verify notification content includes the advance and balance; add receipt attachment/link if required. A receipt delivered through WhatsApp was not established by this review |
| Separate icing login with only relevant data | Kitchen role has its own cake board; kitchen payload removes prices, phone numbers and guest instructions | Largely supported | Create icing accounts and enforce the intended branch/kitchen scope on the server |
| Icing selects date and works before delivery | Cake board shows deadlines and waiting/in-process orders; general Production has date selection, but icing board has no date selector | Partial | Add production/delivery date filters and a configurable lead-day work queue; clarify whether “day before” is mandatory or a planning preference |
| POS staff cannot see icing workspace | Cake kitchen requires kitchen permission; ordinary billers lack it | Supported with caveat | Verify all related endpoints. Sales may still need to see customer order status; distinguish this from access to icing work controls |
| Icing completes work and returns it to sales | Mark prepared changes status to ready; sales Today/fulfillment can use ready orders | Largely supported | Add a clear “ready from icing” sales queue/notification and optional outlet receipt if goods travel from central kitchen |
| Production item-wise loading | Finished-goods baked-stock entry and separate inventory/recipe production features exist | Supported foundation | Define one production batch entry that links made quantities, labels and dispatch without duplicate stock posting |
| Print label from production entry | Existing printouts cover orders, receipts, packing and production lists; no dedicated batch/product label flow was found in inspected paths | Gap | Add product/batch labels with quantity, production/expiry date, source, destination and transfer identifier; validate printer format |
| Goods move to outlet and wait for acceptance | Indents have submitted → dispatched → received states. Dispatch reduces kitchen stock | Supported foundation | Provide the required dispatch and pending-receipt screens; decide whether all shipments require an outlet indent or production can push stock |
| Outlet supervisor verifies physical goods before stock entry | Receipt accepts per-item quantities and adds outlet stock only upon receipt | Largely supported | Restrict acceptance to supervisor; capture discrepancy reasons and resolve shortages/excesses with approval |
| Current stock appears below each POS item | POS product tiles show stock for stock-tracked products, including low-stock/expiry warnings | Supported | Confirm all relevant sale products are stock-tracked and the stock belongs to the correct outlet |
| Sale automatically reduces stock | Stock-tracked sales and bundle contents reduce stock | Supported foundation | Verify sale settlement timing, refunds, cancellations and duplicate submission; prevent double deduction during new cashier handoff |
| Wastage bill is raised, printed and sent to production | Stock waste movements, reasons, reports and EOD waste exist | Partial | Add a numbered printable wastage slip, supervisor approval and central-kitchen acknowledgment; avoid treating it as a customer tax invoice |

## Proposed operating model

### Normal sale

1. Biller creates a pending-settlement bill for the current branch.
2. Cashier opens that branch's pending bills and verifies the amount.
3. Cashier selects or corrects payment mode, records payment/reference and accepts the bill.
4. System finalizes the invoice exactly once, posts payment and stock effects according to the agreed policy, and prints the invoice.
5. Amendments after handoff require a controlled return to biller or supervisor approval; every change records actor and reason.

Pending-settlement bills need a stock reservation policy. Recommended: reserve available stock at submission and convert the reservation to a sale on settlement. Cancel/expiry releases the reservation. This is a proposed design, not existing behavior.

### Custom cake

Capture cake/customer/deadline → record advance through the authorized collector → confirm order when deposit rules are met → send confirmation and advance receipt → icing date queue → in progress → prepared → ready queue for sales → collect balance → handover.

Preserve the existing quote/deposit rules. An underpaid quote should enter production only through an explicit approved exception. Do not make a second order when transferring work between departments.

### Production and outlet stock

Production batch → finished stock at kitchen → labels → dispatch/transfer → in transit → physical count at outlet → supervisor receipt → available outlet stock → sales deductions → approved wastage slip → kitchen acknowledgment.

Reuse existing indent dispatch/receipt transactions where possible. If production sends stock without an outlet request, add a direct dispatch path rather than creating a fake demand request. Keep made, dispatched, received, sold and wasted quantities traceable to their source records.

## Suggested permission matrix

| Profile | Main workspace | Allowed actions |
|---|---|---|
| HQ admin | Dashboard | Master data, staff, consolidated reports, settings and oversight; no POS operation |
| Biller | Three-screen POS | Today, New Sale, Cake Builder; submit bills/orders; no cashier settlement |
| Cashier | Settlement workspace | View pending bills, collect/allocate payments, correct payment mode with audit, accept and print; no item/price edits |
| Outlet supervisor | Outlet operations | Receive goods after verification, handle discrepancies and approve wastage; no unrestricted HQ administration |
| Production supervisor | Production workspace | Item-wise production, batches, labels, dispatch and wastage acknowledgments |
| Icing team | Cake kitchen | Relevant dates/orders, specifications, start and prepared actions; no payments, prices, other reports or settings |

These are proposed profiles. Restrict APIs as well as menu items. Branch permissions and approval limits must remain enforceable when an endpoint is called directly.

## Delivery priorities and acceptance checks

1. **Roles and branch scope:** separate biller/cashier; add supervisor profiles and branch policies. Confirm each profile sees only its intended workspace and direct API access cannot bypass restrictions.
2. **Settlement workflow:** add pending/accepted/rejected states, immutable handoff details, payment allocation and one-time invoice finalization. Two cashiers accepting the same bill must produce one settlement and one invoice.
3. **Cake workflow:** add icing date selection, due-date planning, sales-ready queue and verified WhatsApp advance receipt. Test one full order from advance to balance and handover.
4. **Production flow:** link production batches to labels and transfers; restrict receipt to supervisors. Dispatch 20, physically receive 18: outlet gets 18, discrepancy of 2 remains traceable, repeated receipt adds nothing.
5. **Wastage:** add a numbered non-sales slip, approval, print and kitchen acknowledgment. Recording 3 wasted units reduces stock by 3 once and appears in outlet and HQ reports.
6. **Regression and operational checks:** verify consolidated outlet totals, closing cash, receipt printing, refunds, stock reversals and audit attribution. Address the separate enterprise-readiness audit before a broad production rollout.

## Business decisions to settle before implementation

- Confirm exact outlet names and codes, and whether icing is centralized or branch-specific.
- Confirm whether cashier receives all advances as well as normal-sale payments; the drawing currently has POS staff capturing advances.
- Confirm when tax invoice numbering is assigned and how rejected/unpaid bills are handled.
- Confirm whether the icing team always starts one day before delivery or selects an arbitrary preparation date.
- Confirm label size/content and whether barcode scanning is required; scanning is a recommendation, not stated in the drawing.
- Confirm whether production may push stock without an indent, and who approves shortages, excess receipt and wastage.
- Confirm whether “send wastage to production” means a paper slip, an electronic notification or both, and whether physical goods are returned. The drawing does not establish physical return.

## Source references

- public/app.js:515 — navigation; 1629 — stock on product tiles; 2317 — dated production view; 4342 — outlet indents; 5159 — icing/cake kitchen board.
- server/index.js:87–137 — roles/rights and admin billing restriction; 351 and 621 — outlet context and switching; 806–843 — dispatch/receipt stock posting.
- server/index.js:1398 — bulk finished-stock entry; 2010–2090 — cake modification and kitchen transitions; 2801 — payment-method corrections.
- server/index.js:6910–6962 — EOD waste calculation/posting. README.md — supported documents, notifications and deployment workflow.

Conclusion: extend the existing application rather than rebuild its order and stock foundations. The first essential change is the separate biller/cashier settlement process; the remaining work should align the role-specific screens and production records around it.
