# Confirmed onboarding and cake-order workflow

Recorded: 29 October 2026. Source: business owner's clarification in this chat.
This document supersedes conflicting proposed assumptions in earlier reports. It records requirements; application implementation and runtime acceptance are pending.

Latest clarification: [cashier/finance/local execution](cashier-finance-and-local-development.md) additionally confirms all-sale invoice issue by biller, cashier unpaid-invoice tiles, 25% minimum advance, finance-only refunds and issued unpaid-invoice cancellation, and deferred cloud provisioning. Any earlier open questions on those subjects below are resolved by that record.

## 1. HO and outlet onboarding

1. Initial admin login opens the HO dashboard and the outlet-setup form. No POS workspace is opened.
2. Admin enters the number of outlets to create and each outlet's details. The count is a setup aid, not a permanent limit.
3. Save outlets under HO. Admin creates staff identities within each outlet, assigning the appropriate role and branch access.
4. After onboarding, Settings permits additional outlet creation and staff maintenance.

Proposed implementation details: resumable setup state, validation for duplicate codes, branch type (shop/kitchen), active state, timezone and kitchen-supply links. Prevent duplicate creation on retry. Keep owner setup controls accessible if an outlet form is incomplete. Imported legacy outlets must be reviewed/mapped rather than blindly duplicated. Outlet deletion/deactivation must preserve historical invoices and stock references. These safeguards are design proposals, not additional business decisions already approved.

## 2. Quote and printed advance document

1. Sales executive/biller enters the cake order, customer and fulfillment details.
2. System shows minimum required advance based on the configured order rules.
3. Biller enters the amount the customer agrees to pay. Requested/committed advance is separate from collected advance.
4. Biller presses **Save Quote**.
5. System allocates a unique running document number, similar to the invoice numbering convention but in a separate advance-document series.
6. Print **Advance Receipt / Estimate** on the outlet printer and give it to the customer for cashier collection.

Required printed content: document/order reference, outlet, customer/order summary, estimated amount, agreed advance to collect, current collection status and the statement: **“This is an estimate. The actual bill will be generated based on the weight of the finished product at handover.”** Do not show GST calculation on this advance estimate, per the requested workflow.

Because this document is printed before payment, it must clearly say **“Payment pending — amount requested”** until the cashier records collection. Printing alone cannot increment paid amount, create a payment or confirm collected advance. A paid copy or subsequent order form shows actual collected amounts and references. Final document wording/number prefix and cashier scan/manual lookup format remain to be reviewed.

Number allocation is atomic and scoped to a configured series (e.g. outlet/fiscal period); never use COUNT(*) + 1. Idempotent Save Quote returns the same document number, and reprint retains it. Record voided numbers rather than reusing them. Quote revisions remain linked to the same order, with an auditable document history.

## 3. Cashier advance collection and WhatsApp

Customer presents the printed document. Cashier looks up the order/document, verifies the outstanding agreed advance, selects one or multiple payment modes and saves the collection. Only the cashier role may collect any money. Biller cannot call a payment API directly, even if the button is hidden.

Persist actual payment receipt and allocate it to the order transactionally. If configured confirmation threshold is met, confirm the order and make it eligible for production. Under-threshold behavior requires an approved rule; do not silently bypass it because the customer agreed a lower advance.

After successful collection commit, enqueue the WhatsApp full order form including specifications, estimate, actual advance paid, payment references as appropriate and estimated balance. Use an outbox so provider failure does not undo money collection. Support attachment or secure complete-document link according to approved provider/template capability; a generic confirmation text alone does not satisfy the requested full order form. Show delivery/retry status to authorized staff. Repeated save/callback must not double-collect or enqueue a new logical payment notification.

## 4. Icing and actual-weight finalization

Confirmed order follows the restricted icing/date-planning workflow already proposed. At handover:

1. Biller opens the existing order and enters actual finished-product weight.
2. Server recalculates the final price from the agreed pricing policy and actual weight; biller cannot submit an arbitrary total.
3. Show estimate vs final weight/value, advance already collected and remaining amount due.
4. Biller saves; generate the final invoice **before** cashier balance collection. This creates an issued/unpaid or partially paid invoice, not a paid invoice.
5. Print invoice; customer presents it to cashier.
6. Cashier collects only the displayed remaining balance across supported payment modes, accounting for collected advances.
7. Update paid state and permit handover once paid or under an explicitly approved exception.

Keep invoice issue, payment settlement and physical handover as distinct states. Once invoice is issued, do not silently reprice it. Corrections require controlled void/credit/reissue policies to be agreed. Two save attempts must issue only one invoice for the same finalized revision. Actual-weight price snapshots must preserve quantity, weight/unit, rate, addons, discount and final tax results for reproducibility.

## 5. Financial and implementation invariants

- Requested advance is not paid advance. Quote amount is an estimate, not a posted final sale.
- Advance document number, order number, actual payment receipt ID and final invoice number are separate identities linked together.
- Issued invoice is not proof of collection. Payment and handover gates must query authoritative receipt allocations.
- Reuse existing advance allocation at final billing; never record the same advance as a second payment.
- Outstanding balance derives from final invoice minus valid allocated receipts/adjustments. A negative result is an excess-payment case, not an automatically generated negative cashier collection.
- Duplicate printing cannot change payments, stock or order confirmation.
- Invoice tax behavior and advance-estimate formatting are separate policies. This record describes the user's requested document flow and does not establish tax compliance.

## 6. Open details

Ordinary counter-sale invoice timing; exact advance/invoice series and period resets; whether minimum advance may be lowered and by whom; per-cake/per-tier weight capture and precision; frozen order-time vs handover-time rate; addon/packing/discount recalculation; refund vs credit when advance exceeds final price; invoice correction authority; shared identities; WhatsApp full document attachment vs secure link; cloud provider/budget/offline requirements.

## 7. Acceptance scenarios

| Case | Expected result |
|---|---|
| Setup first login | Only HO dashboard setup; create N outlets, then staff under each; retry creates no duplicates |
| Later outlet | Admin adds outlet via Settings without re-running initial setup for everyone |
| Quote print before payment | Unique numbered Advance Receipt / Estimate, no GST breakdown, payment pending; collected amount stays zero |
| Advance saved by cashier | Actual collection persists once; full-order WhatsApp outbox event created after commit |
| Biller attempts payment API | Denied; no money posted |
| Final weight changes value | Server reprices using approved rates; invoice issued once by biller, still shows balance due |
| Final cashier collection | Prior advance allocated exactly once; only remaining balance collected |
| Advance exceeds final price | Exception shown; no automatic negative collection; approved resolution required |

Synthetic worked example (not a tax fixture): estimate 2,000, requested advance 500; printed quote has paid 0. Cashier receives 500, order form shows paid 500. Approved actual-weight calculation gives final total 2,200; biller issues invoice showing 500 advance and 1,700 due. Cashier receives 1,700; total allocated is 2,200. Repeating any save must not duplicate the document, receipt or stock effect.
