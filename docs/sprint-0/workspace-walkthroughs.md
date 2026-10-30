# Workspace sketches and acceptance walkthroughs

Review draft, 29 October 2026. Text wireframes are prepared for business review; these are not implemented screens or an approved interactive prototype. All examples use synthetic order and product references.

Latest controlling changes: [cashier/finance/local execution](cashier-finance-and-local-development.md). Replace cashier's “accept & print invoice” with selection of an already issued invoice tile, modes and “save collection.” Fully paid tile leaves active queue; unpaid invoices remain at EOD. Add finance workspace for unpaid invoice cancellation and refunds; other roles cannot execute these. All-sale biller invoice timing and minimum 25% advance are confirmed. Runtime acceptance remains pending.

Confirmed update: [Order and onboarding workflow](confirmed-order-and-onboarding-workflow.md) supersedes conflicting proposed defaults in the generic sketches. Add HO dashboard-only first-login outlet form, followed by outlet-scoped staff creation and later Settings management. Cake Builder shows minimum/agreed advance and Save Quote → Print Advance Receipt / Estimate (payment pending, no GST calculation, actual-weight notice). At handover biller enters actual weight → server recalculates → biller issues invoice. Cashier alone collects advance and balance; full-order WhatsApp is triggered after actual advance collection. Ordinary-sale invoice timing is still open.

## 1. Biller

```text
Outlet [assigned shop]     Operator [individual]     Lock
[Today] [New Sale] [Cake Builder]

New Sale                     Draft D-EXAMPLE
[Search products]            Item       Qty   Amount
Product tiles:               Pastry       2    200.00
  Name / price               Total            200.00
  Available stock            [Submit to cashier]
                              No payment acceptance here
```

Today includes pickups, cake readiness and relevant own submitted bills; no independent stock/admin menus. After submit, show pending reference and cashier queue status. Returning to edit creates a new revision. Example prices are synthetic, not a tax-policy fixture.

## 2. Cashier

```text
Outlet [assigned shop]       [Pending Bills] [Collections]
Queue: reference | biller | amount | age
Selected: P-EXAMPLE          Items/prices read-only
Cash [ ] UPI [ ] Card [ ]    Split amounts / reference
[Return to biller + reason]  [Accept & print invoice]
Status: awaiting / accepted / failed / checking outcome
```

Display unpaid/advance requests separately from normal bills. An uncertain network outcome offers status lookup and same-command retry, not creation of a new payment. The selected invoice event and permitted due bills depend on D07/D11.

## 3. Icing

```text
Kitchen [assigned]   Preparation date [ ] Delivery date [ ]
[Waiting] [In progress] [Prepared]
Order C-EXAMPLE | ready-by | destination
Specification | design photo | chef instructions
[Start] [Mark prepared]
```

No prices, payment panels or customer contact directory. Preparation does not certify arrival at a different outlet. Supervisor assignment/exception controls remain separate from ordinary icing actions.

## 4. Outlet supervisor

```text
Outlet [assigned shop]
[Pending receipts] [Discrepancies] [Wastage] [Closing]
Transfer T-EXAMPLE from kitchen
Product       Sent     Counted     Accepted
Pastry         20        18          18
Difference reason [ ]    [Accept verified quantities]
Unresolved 2 -> discrepancy queue
```

Wastage shows batch, available quantity, proposed quantity, reason, submit/approve and printable slip. Maker-checker behavior requires D12/D17 approval. Close-of-day must recognize waste already posted.

## 5. Production supervisor

```text
Kitchen [assigned]       Date [ ]
[Production] [Labels] [Demand] [Dispatch] [Waste inbox]
Batch draft: product | quantity | made-on | expiry
[Post production] [Print labels]
Dispatch: destination | source batch | quantity
[Dispatch] -> in transit; destination receipt pending
```

Waste inbox identifies outlet/slip/reason and acknowledgment status. Printing/reprinting labels cannot post stock. Direct dispatch is a proposed option awaiting D15.

## 6. HQ admin

```text
HQ dashboard      Period [ ]       Outlets [all/permitted]
Sales | collections | due balance | stock exceptions
Outlet comparison | pending transfers | overdue tasks
[Masters] [Reports] [Staff/access] [Settings]
No POS entry / sales acceptance action
```

HQ oversight is distinct from operating the cashier. Corrections require explicit approved workflows; database editing is not a user flow.

## Review scenarios / future acceptance fixtures

| Case | Synthetic setup and action | Expected proposed outcome | Evidence now |
|---|---|---|---|
| WF01 normal sale | Product P1 on hand 10; submit quantity 2; cashier accepts | Available 8 after reservation; on hand 8 after finalization; one invoice and stock effect | Source compared; runtime demonstration pending |
| WF02 stale bill | Submit revision 1; return/edit revision 2; accept old version | Old acceptance rejected; corrected bill reviewed again | Proposed fixture, not executed |
| WF03 double acceptance | Two cashiers accept same submitted bill | One receipt allocation/invoice/stock effect | Proposed fixture, not executed |
| WF04 cake advance | Estimate 2,000; agreed advance 500; biller saves then cashier collects | Print numbered unpaid estimate with weight notice; paid stays zero until cashier saves, then full-order WhatsApp | Confirmed requirement; not executed |
| WF05 icing | Select preparation date; start then prepare C1 | Icing sees only assigned work; sales readiness updates; transport receipt distinct | Source compared; demonstration pending |
| WF06 production | Produce 20 P1; print label twice | Production adds 20 once; prints add nothing | Proposed linked-batch fixture |
| WF07 receipt | Dispatch 20; accept 18; repeat receipt | Destination +18 once, unresolved 2; tracked source/in-transit effects | Existing basic receipt present; discrepancy lifecycle needs work |
| WF08 waste | On hand 18; approve waste 3; acknowledge; close day | Stock 15; no extra deduction on acknowledgment/EOD | Proposed integration fixture |
| WF09 late payment | Request 500; collect 200 manually; gateway receives 500 | Actual receipt 500 retained, 300 allocated, 200 excess explicit | Existing audit identifies gap |
| WF10 outlet access | Shop A user supplies Shop B object ID | Denied without explicit cross-branch grant | Full direct-API test pending |
| WF11 actual weight | Advance 500; approved final-weight calculation yields 2,200 | Biller issues invoice with 1,700 due before cashier collects; retry does not duplicate invoice | Confirmed requirement; not executed |
| WF12 HO setup | First login; admin enters N outlets and creates staff under each | Dashboard-only setup, retry-safe creation, later outlet creation through Settings | Confirmed requirement; not executed |

Owner walkthrough must confirm wording, required fields, branch access and receipt/label printing. Capture accepted/rejected decisions in decision-log.md. No scenario is marked passed until executed against an isolated environment with recorded output.
