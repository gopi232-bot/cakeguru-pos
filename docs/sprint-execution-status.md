# Sprint execution status

Updated: 30 October 2026

**The proposed core local workflow is implemented and regression-tested. The full enterprise sprint program is not acceptance-complete.** The new application is at http://127.0.0.1:3100. It uses a separate PostgreSQL schema; the original SQLite application and customer data have not been replaced or migrated in place.

Image uploads/decoding are excluded by the user's latest instruction. They are not a blocker and no image-decoder installation was retried.

New approved expansion: [small-bakery production/purchasing sprint plan](small-bakery-production-sprint-plan.md). The user now restricts the complete workspace to Purchase Manager and Production Manager logins. Existing generic Production/Admin permissions described below are the implementation baseline and do not yet meet that new restriction; P1 in the expansion plan closes those routes and data leaks. Limited outlet receipt and icing tasks remain separate. The expansion is planned, not implemented by this document update.

## Delivered in the local workflow application

- HO onboarding, arbitrary outlets/kitchens, staff accounts, supplying kitchens, branch-scoped roles and admin access without POS authority.
- Permanent/temporary combined Biller/Cashier access, server-time expiry, revocation, separate audit attribution and cached-response protection after access changes.
- Multi-product carts, weight-priced cakes and fixed-price addons, integer-money inclusive/exclusive tax, frozen order-time prices and invoice-first collection.
- Cashier unpaid-document tiles, split payments, command deduplication and Finance-only refunds/cancellation. Finance can cancel unpaid advance estimates while retaining their running numbers.
- Minimum 25% cake advance, numbered advance estimate, actual collection, restricted icing queue, physical shop acceptance, final-weight invoice and paid handover. Excess advance requires Finance reconciliation before handover.
- Complete order-form PDFs and branch-authorized downloads; WhatsApp document/template adapter, current-consent checks and signed delivery callbacks. Simulated, provider-accepted, delivered, failed and uncertain outcomes are distinct. Providers are disabled by default.
- Razorpay test-order adapter, checkout-signature/server verification, signed callback inbox, event/payment deduplication, cashier reconciliation and Finance recovery of uncertain requests. Active provider attempts block a second manual collection and cancellation. Development executed no real charge or refund.
- Stock lots, expiry-first allocation with FIFO within equal expiry, expired-stock rejection, versioned recipes, ingredient receipts and atomic production consumption.
- Multi-row dispatch, partial physical receipt, discrepancy reporting, separate Finance transit-loss approval, wastage slips and supplying-kitchen acknowledgment.
- Dated reports, opening/counted cash, separate Finance close/reopen, durable unpaid invoices and background CSV exports.
- Password changes, account disable/enable, session revocation, encrypted authenticator secrets and hashed one-use recovery codes. Enrollment secrets are excluded from command-response caching.
- Reviewed versioned notices, optional phone capture, withdrawal/suppression, verified access/correction cases, legal holds, eligible optional-content erasure, restore tombstones, retention batches and incident evidence. These controls do not establish DPDP certification.
- Readiness checks, private diagnostics, source checks, local load/import/recovery tooling and CI configuration.

## Verification evidence

| Check | Completed result | Practical limit |
|---|---|---|
| Regression suite | 38 tests passed; no failures | New application scope and synthetic providers |
| Headless browser | 10 workflows passed; no browser errors | Synthetic accounts/disposable database; operator/hardware acceptance remains |
| Browser coverage | HO; multi-item billing; cashier tiles; Finance refund; icing; cake receipt/weight/balance/handover; recipe/dispatch/waste; day-end; combined-role expiry; privacy registration | No real payment, message or physical printing |
| Local burst | 100 invoices/receipts; 8 concurrent flows; amounts matched; about 4.87 seconds | Untracked synthetic product, not mixed peak/soak or a capacity guarantee |
| Local restore | 47 tables matched counts/digests; about 1.67 seconds | Same-host logical restore, not regional failover or encryption-key recovery |
| Restore suppression | Recovery tool replays latest manifests; synthetic regression restores old content and confirms redaction | Persistent local database had zero actual erasure manifests |
| Legacy rehearsal | 3 outlets; 561 active catalogue items from 804 total; 2 orders and 4 payments reconciled at INR 3,210; replay matched | 243 unmapped/inactive stock rows need review; customer/credential/note/module links not imported |
| PDF layout | Synthetic order form rendered and visually checked | Non-English text requires a licensed Unicode font; printer review remains |
| Dependency installation audit | 0 reported vulnerabilities after PDF dependency installation | No independent penetration test or supply-chain attestation |

Evidence: local-browser-evidence.json, local-load-evidence.json, local-recovery-evidence.json and local-import-evidence.json. Timings are workstation observations, not service commitments. Fourteen migrations have been applied locally. CI is configured; no remote CI run or release was created.

## Honest sprint accounting

| Sprint | Software delivered | Acceptance or broader implementation still open |
|---|---|---|
| 0 - discovery | Baseline, decisions, local/cloud scope and role combinations | Operator/finance approval of calculation, numbering, close and device policies |
| 1 - foundation | Modular application, explicit context, lifecycle, diagnostics and CI | Full legacy-server extraction, remote CI and deployed alerting |
| 2 - data/workers | PostgreSQL, durable jobs, import/reconciliation and restore suppression | Full customer/module/history-link migration and accepted production cutover |
| 3 - access | HO/staff roles, expiry/revocation, MFA, passwords and browser checks | Production device lifecycle, recovery procedure and independent review |
| 4 - billing | Invoice-first carts, cashier queue, inclusive/exclusive prices and reservation | Full legacy bundles/discounts/tables/options parity and accountant-approved fixtures |
| 5 - finance/providers | Adapters, signed inbox, reconciliation, manual Finance refunds and day-end | Connected sandbox acceptance, actual gateway refunds/disbursement and formal credit-note accounting |
| 6 - cakes/icing | Text details/addons, advance, icing, arrival, weight, handover, PDF and messaging adapter | Approved template/account tests and legacy tier/flavour-price configuration parity; images excluded |
| 7 - production | Recipes, ingredients, expiry/FIFO, dispatch/receipt, loss approval and wastage | Broader procurement/costing/semi-finished material parity and hardware validation |
| 8 - reports/parity | Dated reports, unpaid history, reconciliation and asynchronous exports | Wholesale/shop/portal/loyalty/KOT/time-clock and saved-report parity in the new app |
| 9 - hardening | Regression/browser tests, burst, import and restore evidence | Mixed peak/soak, external-provider failures, independent security and production recovery rehearsal |
| 10 - rollout | Runbook and review artifacts | Training, real devices, accepted UAT/migration, pilot and support handover; cloud deferred by user |

The remaining legacy parity/accounting items are development work, not merely missing credentials. Account/hardware/approval gates are separate. Cloud deployment and tenant isolation must precede selling this as a shared SaaS product; the local singleton-HO schema is not multi-tenant isolation.

## Review and operation

Use [the local runbook](local-development-runbook.md). The synthetic document is at ../output/pdf/synthetic-order-form.pdf. The current owner login already exists; its credentials remain in ignored data/next-owner-login.txt. Bootstrap refuses to overwrite existing accounts. No original shop records were deleted or overwritten.

References: [Razorpay webhook verification](https://razorpay.com/docs/webhooks/validate-test/), [order creation](https://razorpay.com/docs/api/orders/create/), [Meta document templates](https://whatsappbusiness.com/blog/manage-message-templates-whatsapp-business-api/). Direct Meta reference requests were rate-limited; account/version/template acceptance remains required. Legal readiness and unresolved consolidation checks remain in [the DPDP review](dpdp-compliance-review.md).
