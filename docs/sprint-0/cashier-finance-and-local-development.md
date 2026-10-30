# Cashier, finance and local execution — confirmed requirements

Recorded 29 October 2026 from business owner clarification. This is the latest controlling requirement wherever earlier planning documents conflict. Implementation and runtime acceptance are pending.

Role refinement: [combined roles and shift access](role-combinations-and-shift-access.md) allows one person to hold Biller + Cashier and collect their own invoices, permanently or through authorized temporary outlet/shift grants. “Only cashier collects” means active Cashier permission, not a different employee. Finance-only actions remain separate.

## Invoice-first flow for all sales

Sales executive/biller issues the invoice before payment. For custom cakes, invoice issue follows actual finished-weight entry and server repricing. For ordinary sales, biller also generates the invoice and gives its number/printed copy to the customer for cashier collection. Cashier settlement never issues a second invoice.

Invoice lifecycle: draft → issued/unpaid → part-paid or paid. Preparation and physical handover have separate state. Retain invoice number and history when finance cancels; do not delete or reuse the number.

## Cashier tile dashboard

Show pending-payment invoices from multiple billers within the cashier's authorized outlet. Each tile should expose invoice number, amount due, issue time/age and biller, with minimal customer identifier where needed. Search/lookup by invoice number selects the matching tile; scope checks remain mandatory.

Select invoice → verify payment mode(s) with customer → collect outstanding amount → save. After committed full payment, remove it from the pending tile window, while preserving paid history and receipts. A partially paid invoice remains pending for the remaining balance. Unknown/failed save keeps status visible until checked; optimistic hiding cannot imply payment success.

Refresh queues through bounded polling initially. Another cashier settling the invoice must refresh the tile and prevent duplicate collection through row locking, unique payment identities and command idempotency. Incoming payment permission belongs only to cashier, including advances and final balances.

At EOD, show all issued invoices still awaiting payment. Do not automatically cancel them, purge them or pretend they were collected. Finance department alone can cancel issued unpaid invoices. Biller, cashier, outlet supervisor and admin without finance permission cannot invoke cancellation endpoints. Whether unresolved invoices block EOD approval or carry forward is still a business decision.

## Minimum advance and finance authority

Cake advance is at least 25%. Validate entered/agreed amount against the current estimate and do not confirm for production until actual collected funds meet the required threshold. Quote saving/printing alone never counts as payment. No ordinary staff override lowers the minimum.

Refunds, including spoiled cakes and exceptional excess advances, belong only to finance. The user expects excess advances to be uncommon, but the data model must retain them as an explicit finance case. Do not silently keep excess, create negative collections or discard the actual received amount.

Finance needs a restricted workspace with unpaid-invoice exceptions, cancellation actions, refund requests/execution status and immutable audit reasons. Define outlet grants and any maker-checker or disbursement controls before coding these actions. Supervisor/manager generic overrides cannot bypass finance-only authority. Only cashier collects incoming money; finance's outgoing refunds are a distinct permission.

Stock timing must be selected explicitly: invoice issue may reserve/post stock under the agreed policy, but payment posting cannot repeat that effect. Finance cancellation reverses only the effects originally posted. Never release stock automatically merely because an issued invoice remains unpaid. Snapshot taxes, issue date and business-day attribution independently of receipt date so invoice-first reporting reconciles with later collections.

## Local development now, cloud deployment later

Develop and test on the local system. Preserve cloud-compatible modules, async PostgreSQL, private storage interfaces, durable workers and explicit request context. Provider/region/budget, paid provisioning, multi-AZ topology and cloud operating targets are deferred until deployment planning resumes.

Proposed local environment: isolated PostgreSQL, API process, separate worker process, local private filesystem storage adapter with the same access contracts as future object storage, synthetic fixtures and provider mocks. Do not use existing business database as a development test fixture or send actual provider messages during routine tests.

Use local staging for CI/acceptance now. Cloud-specific readiness, failover and deployment stories stay deferred and must pass before the eventual cloud release; local tests cannot claim managed-cloud failover or production availability. Re-estimate the schedule into local-development completion and later cloud-release milestones rather than carrying immediate provisioning as a prerequisite.

## New/revised backlog

| Story | Placement | Acceptance |
|---|---|---|
| CG-308 Finance role/workspace | S3 | Direct API tests deny all non-finance refunds and issued unpaid-invoice cancellation |
| CG-401/404 Invoice-first state | S4 | Biller issues once before cashier payment; duplicate issue/settle commands have no extra financial/stock effects |
| CG-403 Cashier tiles | S4 | Multiple biller invoices visible by outlet; number search; paid tiles disappear after commit; unpaid history persists |
| CG-501/504 Finance exceptions | S5 | Finance-only cancellation/refund, no deletions/reused numbers, appropriate payment/stock reversals |
| CG-601 Advance threshold | S6 | Entered agreed amount and production confirmation enforce 25% minimum; requested != collected |
| CG-805 EOD unpaid invoices | S8 | Outstanding invoices remain reportable and only finance may cancel |
| CG-103/205 Local environment | S1/S2 | Repeatable isolated DB/API/worker/private-storage setup, no cloud-account dependency |
| Cloud provisioning/HA deployment | Later cloud-release phase | Deferred, not removed from eventual release gates |

## Updated acceptance cases

- Three billers issue A/B/C; cashier sees all authorized pending tiles and locates B by invoice number.
- Cashier pays B in cash/UPI split; B leaves queue after commit; A/C remain and appear on EOD unpaid list.
- Biller/cashier/admin without finance attempts cancellation of A: denied. Finance cancels A with reason and correct reversals; reference retained.
- Spoilage refund: only finance may authorize/process; action records original invoice/receipt and outgoing refund status.
- Estimate 2,000: advance 499 rejected, 500 allowed. Printing estimate records no collection; cashier collection confirms only after persisted receipt.
- Actual-weight invoice after advance is issued by biller, displays remaining balance, and cashier saves the remaining payment without issuing another invoice.

## Remaining Sprint 0 decisions

Weight/rate/rounding policy; invoice and advance series/reset; draft vs issued correction rules; unpaid-invoice EOD blocking/carry-forward; finance disbursement/maker-checker; role combinations/shared identities; reservation/stock posting moment; hardware, staff/till capacity and document delivery format. Cloud-provider questions are intentionally deferred and should not be repeatedly requested during local development.
