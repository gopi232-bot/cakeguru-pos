# Cake Guru cloud development sprint plan

Execution update, 30 October 2026: [verified software delivery and remaining sprint gates](sprint-execution-status.md). The core local workflow has implementation, regression/browser and recovery evidence. Image uploads/decoding are excluded by the user; references to media/image delivery below are historical planning scope, not a current blocker. Cloud provisioning remains deferred. The detailed plan below is not a claim that every legacy parity or rollout acceptance item is complete.

Date: 29 October 2026
Baseline: cloud-system-design.md v1.3; sprint-0 cashier/finance and role-combination requirements
Status: Planning baseline; estimates require Sprint 0 validation.

## DPDP privacy workstream — mandatory release gates

Added 29 October 2026 after source review and official legal-source research. See [DPDP readiness review](dpdp-compliance-review.md) for phased commencement, source limitations, observed gaps and design. No DPDP compliance claim is established by current tests. Local implementation continues; cloud choices remain deferred. Include this work in sprint capacity and re-estimate the schedule.

| ID | Sprint | Priority / owner | Deliverable and acceptance |
|---|---|---|---|
| DPDP-001 | S0 | P0 / BO + legal reviewer + TL | Purpose/data-flow register, bakery/vendor responsibilities, staff basis, launch privacy scope, applicable dates and consolidated law review; record decisions rather than assuming universal consent/exemption |
| DPDP-002 | S1/S3 | P0 / FE + TL | Versioned customer/staff notices, contact/rights links and supported languages; test counter/shop/portal/onboarding access and no forced marketing consent |
| DPDP-003 | S2/S3 | P0 / TL + QA | Consent event ledger with subject/purpose/channel/notice version/time/actor; capture and withdrawal audit; privacy permission separate from cashier/finance |
| DPDP-004 | S5/S6 | P0 / TL + FE + QA | Live preference check before WhatsApp/SMTP dispatch/retry; withdrawal suppresses pending optional communications; printed form still available to non-opted-in customer |
| DPDP-005 | S2/S6 | P0 / TL + PL + QA | Private verified media and expiring document/export access; migrate legacy public upload references; other-subject/outlet access denied; dependency installation approval still outstanding |
| DPDP-006 | S3/S8 | P0 / TL + FE + BO | Identity-verified access/correction/erasure/nomination/grievance workflow with assigned owner, published response target and tracking; no unrelated-subject data in responses |
| DPDP-007 | S2/S8 | P0 / TL + legal/finance + QA | Approved retention/hold schedule; idempotent purge/anonymization across orders, snapshots, media, outbox, command caches and exports; respect statutory retention rather than deleting every invoice |
| DPDP-008 | S8/S9 | P0 / PL + TL + QA | Backup expiry/access and privacy tombstone replay; pre-withdrawal restore does not resurrect optional messaging or erased profiles before service opens |
| DPDP-009 | S0/S6 | P1 / BO + FE + legal reviewer | Child/incidental-recipient/guardian data assessment and minimized capture; applicable verification path tested without routine government-ID collection |
| DPDP-010 | S9/S10 | P0 / BO + PL + legal reviewer | Processor/contracts/geography register, breach runbook/contact/notification templates and tabletop; legal commencement recheck and operator training evidence |
| DPDP-011 | Before multi-bakery commercial release | P0 / TL + PL + QA | Tenant isolation for records, jobs, files, exports/backups and privacy requests; automated cross-bakery negative tests; not required to pretend current single-HO development is SaaS-ready |

Dependencies: purpose/basis decisions precede final notices/retention; consent ledger precedes real message dispatch; privacy purge map includes every derived copy; restore replay depends on tombstone design. Current simulated worker is not evidence that dispatch withdrawal is implemented. No destructive privacy job is enabled until retention/hold policy and migration/recovery tests pass. All applicable privacy gates must be reviewed before real-customer rollout even if core billing tests pass.

Confirmed multi-role addition: CG-309 (S3) implements outlet-scoped permanent and temporary role grants, with admin grant/revoke and audit. CG-310 (S3) adds Billing/Cashier workspace switch, expiry display and server-enforced expiry/revocation. Extend CG-305 negative tests and CG-403/404 same-person authorized invoice issue/collection tests. Biller + Cashier may collect own invoices; finance permission stays separate. See sprint-0/role-combinations-and-shift-access.md. Re-estimate S3 capacity with these stories rather than assuming no schedule impact.

## Latest execution/scope decision

Develop/test locally now; cloud provider/budget/provisioning are deferred. Use isolated local PostgreSQL, API, worker and private storage adapter for foundation/staging work. Keep future cloud release gates but do not block local development on a cloud account. The original 24–26-week envelope is not revalidated for these workflow additions or the staged local/cloud release split.

All-sale invoice timing is now confirmed: biller issues before payment; cashier's branch-scoped dashboard shows pending tiles from multiple billers with invoice-number lookup. Save collection removes fully paid tiles; EOD retains unpaid invoices. Finance alone cancels issued unpaid invoices and handles refunds. Minimum cake advance is 25%. Add CG-308 finance workspace to S3; revise CG-401/403/404 for invoice-first tiles in S4; CG-501/504 for finance-only refund/cancellation in S5; CG-601 for minimum advance; CG-805 for persistent EOD unpaid invoices. CG-103/205 target local environments now; paid cloud topology work is deferred to the later release phase. See the controlling requirement document for acceptance cases.

## Confirmed scope adjustment — 29 October 2026

The business owner's clarification supersedes earlier proposed cashier-finalization behavior for cakes. Only cashier collects any payment. Biller prints a numbered unpaid Advance Receipt / Estimate on Save Quote; after cashier collection WhatsApp delivers the full order form. At handover biller enters actual weight and issues final invoice before cashier balance collection. First admin login runs HO dashboard-only outlet setup, followed by staff creation under each outlet; later creation is through Settings. See the confirmed Sprint 0 workflow for state and document details.

| Story | Sprint / owner | Added or revised deliverable and acceptance |
|---|---|---|
| CG-001/002 | S0 / BO + TL | Confirmed rules recorded; remaining decisions are ordinary-sale invoice timing, weight/rate policy, excess advance, series and due-bill exceptions |
| CG-307 | S3 / FE + TL + QA | Resumable HO outlet wizard, arbitrary initial outlet count, outlet-scoped staff creation and later Settings management; retries must not duplicate outlets; legacy outlets mapped |
| CG-504 | S5 / TL + QA | Separate running-number advance estimate, actual payment receipt and final invoice; unpaid print has no financial effect, no GST calculation and carries actual-weight estimate notice |
| CG-601 | S6 / FE + TL | Minimum advance display, agreed amount and Save Quote printing; no collection by biller |
| CG-605 | S6 / TL + QA | Full order form with actual advance details through WhatsApp after cashier commits payment; durable delivery/retry |
| CG-607 | S6 / TL + FE + QA | Actual finished-weight entry and server repricing; biller issues final invoice before cashier collects balance; prior advances allocated once; duplicate issue and excess-payment cases tested |

CG-307/308 and CG-607 add material scope. Re-estimate S3/S4/S5/S6 and local/cloud milestone capacity rather than silently absorbing additions. Earlier cashier-finalization descriptions below are superseded by the latest invoice-first requirements.

## 1. Delivery goal and planning assumptions

Deliver a cloud-hosted Cake Guru system for two shops, HQ and a central kitchen with secure branch-specific roles, separate biller/cashier settlement, date-driven icing, labeled production, verified outlet receipt, wastage acknowledgment and reconciled HQ reporting. Carry existing enabled functions into the new architecture without silently dropping wholesale, shop, portal, inventory, loyalty or business-day operations.

Planning team: two full-time application engineers, one full-time QA/automation engineer, a half-time cloud/platform engineer and an available business owner/product lead. Name one application engineer technical lead. Security review may need a specialist. Team is an assumption, not an assigned or hired resource.

Sprint 0 is one week. Sprints 1–10 are two weeks each: **21 working weeks of planned delivery**. Reserve another 3–5 weeks for discovered legacy behavior, provider approvals, hardware integration and remediation. Indicative planning envelope: **24–26 weeks**, not a fixed delivery commitment. No calendar start date is assumed. A single-developer schedule must be re-estimated; it cannot inherit this forecast.

Do not implement all workflow changes on the old synchronous database and then separately rewrite them. Establish tests and module boundaries first, build new transactional services against PostgreSQL, and keep legacy behavior behind documented adapters until replaced. Production remains on its current version until cutover gates pass.

## 2. Release scope and gates

| Release | Included | Entry to next stage |
|---|---|---|
| Foundation — end Sprint 2 | Staging cloud, PostgreSQL schema/import rehearsal, API/worker skeleton, explicit context | Migration baselines reconcile; builds/tests repeatable |
| Internal alpha — end Sprint 5 | Permissions, cashier billing, payments and invoicing | Concurrent/retried operations show no duplicate effects |
| Workflow beta — end Sprint 8 | Cakes, icing, production, labels, transfers, wastage and preserved modules | Representative end-to-end workflows accepted in staging |
| Release candidate — end Sprint 9 | Load, security, failover, recovery and cutover rehearsed | High-severity blockers resolved; objectives demonstrated |
| Production pilot and rollout — Sprint 10 | One pilot shop, then second shop/kitchen with reconciliation | Controlled rollout and support handover signed off |

Dependencies: S0 → S1 → S2 → S3 → S4 → S5 → S6 → S7 → S8 → S9 → S10 for the main path. UI mockups, provider setup, regression fixtures and infrastructure templates can progress within their sprint independently when contracts are stable. Parallel team work is a staffing plan, not an instruction to create agents or chats.

## 3. Backlog conventions and ownership

P0 blocks development decisions, financial correctness or release; P1 is required launch scope; P2 is deferred optimization. Sizes S/M/L indicate relative engineering uncertainty, not guaranteed days. Split L stories into independently reviewable tasks before sprint commitment. Do not allocate every team hour to stories: reserve approximately 20% for reviews, defects and discovery.

Owners: TL = technical lead/backend engineer; FE = second application engineer/UI owner; QA = QA/automation; PL = cloud/platform; BO = business owner. QA begins acceptance/test design with each story, not after feature completion. Engineers own tests for their code; QA owns cross-module scenarios and evidence.

Each story requires an issue describing business trigger, authorized actor, branch scope, state transition, error/retry behavior, audit events, acceptance checks and dependencies. IDs below can be copied into a tracker. This plan does not create external tracker items.

## 4. Sprint 0 — requirements, baseline and execution setup (week 1)

Goal: make business semantics and migration scope explicit before changing financial behavior.

| ID | Priority/size | Owner | Deliverable |
|---|---|---|---|
| CG-001 | P0/M | BO + TL | Confirm locations/codes, branch grants, admin no-POS rule and shared-login policy |
| CG-002 | P0/M | BO + TL + QA | Decide cashier/advance collection, invoice event, due-bill terms, reservation/expiry and return rules |
| CG-003 | P0/M | BO + FE | Approve sketches for biller, cashier, icing, outlet supervisor, production supervisor and HQ |
| CG-004 | P0/M | TL + QA | Inventory legacy tables/routes/enabled features; record anonymized acceptance fixtures and financial/stock reconciliation totals |
| CG-005 | P0/M | PL + BO | Provider/region/budget decision, account ownership, environment plan, service/recovery targets and outage expectations |
| CG-006 | P1/S | BO + QA | Obtain printer models/label dimensions, test devices, provider sandbox credentials and WhatsApp template requirements |

Acceptance: decision log has named owners for unresolved items; all P0 decisions for settlement/data design are resolved. Existing enabled features have a retain/defer decision. Baseline flows are demonstrated and known defects distinguished from intended behavior. Initial load model specifies active tills, traffic bursts and historical data. Cloud approval/budget and domain ownership are ready before infrastructure purchases.

Demo: click-through of six workspaces and walkthrough of normal sale, cake advance, dispatch/receipt and waste. Exit gate: approved scope and architecture baseline. If unresolved financial semantics remain, work can continue on tooling but dependent domain stories do not start.

## 5. Sprint 1 — development platform and modular boundaries (weeks 2–3)

Dependencies: CG-004/005; no production cutover.

| ID | Priority/size | Owner | Deliverable |
|---|---|---|---|
| CG-101 | P0/M | TL | Split HTTP assembly from listener; explicit request actor/outlet context; remove globals from extracted services |
| CG-102 | P0/M | TL + QA | Test runner, real PostgreSQL integration environment and legacy characterization tests |
| CG-103 | P1/M | PL | CI image build, test/scanning pipeline, registry and separate staging/production IaC skeleton |
| CG-104 | P1/M | TL + PL | Structured logs, request IDs, metrics, health/readiness and graceful shutdown |
| CG-105 | P1/M | FE | Workspace shell/prototypes with accessible navigation and restricted route guards |
| CG-106 | P1/S | QA | Test data factory, permission matrix cases and E2E harness |

Acceptance: clean checkout can run API, test DB and tests reproducibly; independent test runs do not share business data. Startup does not run worker schedules or schema mutation in the new API. Errors expose correlation IDs without internal exception content. Request context remains correct in concurrent cross-outlet tests. CI retains artifacts and fails on chosen policy violations.

Demo: two synthetic branches making requests concurrently with correct log/context attribution; staging build deployment. Exit: foundation pipeline is usable for every following story.

## 6. Sprint 2 — PostgreSQL, migration and durable worker foundation (weeks 4–5)

Dependencies: Sprint 1 schema/test/infrastructure baseline.

| ID | Priority/size | Owner | Deliverable |
|---|---|---|---|
| CG-201 | P0/L | TL | Versioned PostgreSQL migrations, repository/transaction interface, money/quantity/timezone conventions |
| CG-202 | P0/L | TL + QA | Deterministic SQLite importer, legacy ID mapping and counts/balance reconciliation command |
| CG-203 | P1/M | FE + PL | Private storage adapter, media metadata and upload quarantine flow |
| CG-204 | P0/M | TL | PostgreSQL inbox/outbox/jobs, leases, unique task keys, retries and dead-letter states |
| CG-205 | P1/M | PL | Staging API/worker/DB/storage deployment with scoped roles, secrets and network controls |
| CG-206 | P1/M | QA | Data-conversion tests, worker crash/replay tests, media checksum verification |

Acceptance: importer runs against a snapshot in isolation and explains every difference in financial totals, stock and timestamps. Repeat imports are deterministic or fail safely without duplicating records. Worker restart recovers abandoned claims without duplicate stock/financial effects in test jobs. API images contain no secrets. Quarantined uploads are not publicly accessible.

Demo: import fixture database, display reconciliation results, kill/restart worker and show job recovery. Exit: foundation release; no domain workflow moves to production yet.

## 7. Sprint 3 — identity, branch access and restricted workspaces (weeks 6–7)

Dependencies: PostgreSQL identity repositories and explicit context. Sequence: CG-301 policy model → CG-309 scoped grants → CG-310 workspaces/expiry → CG-305 verification before settlement.

| ID | Priority/size | Owner | Deliverable |
|---|---|---|---|
| CG-301 | P0/M | TL | Composable admin/biller/cashier/finance/icing/production/outlet-supervisor templates, outlet policies, admin no-POS and finance-only restrictions |
| CG-302 | P0/M | TL + PL | Production owner bootstrap; no demo users; secret rotation/pepper handling; hashed session tokens |
| CG-303 | P0/M | TL | MFA for privileged access, session idle/absolute limits, revocation and shared throttling |
| CG-304 | P1/M | FE | Biller's three-screen navigation and separate cashier, icing and supervisor routes |
| CG-305 | P0/L | QA | Direct-API matrix; cross-outlet, self-grant, expired/revoked grant and finance-boundary tests; CSRF/session checks |
| CG-306 | P1/S | FE + TL | Device enrollment and allowed branch selection intersecting staff grants |
| CG-307 | P0/M | FE + TL + QA | Resumable HO outlet/staff onboarding and later Settings management; retry-safe creation and legacy mapping |
| CG-308 | P0/M | TL + FE | Finance workspace for issued unpaid-invoice cancellation and refunds; branch grants and immutable audit |
| CG-309 | P0/L | TL + FE | Admin assigns multiple permanent roles or temporary outlet/shift Cashier grants; start/end, reason, approver, revocation and history; no self-grant |
| CG-310 | P0/M | TL + FE + QA | Billing/Cashier workspace switch, expiry indicator and server-enforced grant validity at collection; revocation/cache invalidation without waiting for scheduler |

Acceptance: admin cannot invoke POS billing. Biller-only staff cannot collect; Biller + Cashier can issue and collect own invoices in their authorized outlet. Cashier cannot edit issued product/price lines. Temporary grants expire by server time and can be revoked immediately; stale UI cannot authorize collection. Revoking Cashier preserves Biller access/history. Self-grant, other-outlet access and refunds/cancellations without Finance are denied. Icing sees no finance payload. Session/device revocation and cookie/CSRF tests pass in isolated staging.

Demo: admin grants outlet/shift Cashier access to a biller; staff switches workspaces; expiry/revocation removes collection while billing remains. Show grant audit and denied cross-outlet/finance actions. Exit: permission tests pass before settlement. Re-estimate/split this expanded sprint before commitment; do not drop expiry/revocation tests to keep original dates.

## 8. Sprint 4 — biller/cashier handoff and stock reservation (weeks 8–9)

Dependencies: CG-002 plus verified CG-301/305/309/310. Invoice issue and collection authorize separately against current grants.

| ID | Priority/size | Owner | Deliverable |
|---|---|---|---|
| CG-401 | P0/L | TL | Draft/version and biller-issued invoice state before collection; price snapshot; finance-only issued unpaid-invoice cancellation |
| CG-402 | P0/L | TL + QA | Reservation ledger, expiry/release/consume, replay-safe stock posting and negative-stock policy |
| CG-403 | P1/M | FE | Biller invoice issue, cashier pending tiles/number search and combined-role workspace switch; authorized staff collect own invoice; paid tile leaves after commit |
| CG-404 | P0/L | TL | Atomic invoice numbering and separate idempotent collection; transaction-time grant check; issuer/collector/grant audit, including same-person operation |
| CG-405 | P1/M | QA + FE | OpenAPI/E2E for separate staff, permanent combined roles, temporary grants, expiry/revocation during open collection and concurrent cashiers |

Acceptance: last-item reservation and competing cashiers preserve stock/payment invariants. Biller issues invoice once before collection; settlement creates no second invoice. Combined-role user issues and collects own invoice with separate audit events. Expired/revoked Cashier grants reject new collection; same-key retry safely resolves previously committed outcomes without charging again. Issued invoices are not editable drafts; Finance controls cancellation. Role expiry never cancels invoices or releases stock automatically. Reservation expiry remains a separate policy.

Demo: concurrent last-item sale, multiple-biller tiles, separate-staff handoff, same-person collection, and revocation while payment screen is open. Exit: synthetic payment records until Sprint 5 integration gates pass.

## 9. Sprint 5 — receipts, gateway integrity, invoices and finance (weeks 10–11)

Dependencies: Sprint 4 transactions and Sprint 2 inbox/outbox.

| ID | Priority/size | Owner | Deliverable |
|---|---|---|---|
| CG-501 | P0/L | TL | Actual receipts/allocations, unapplied balances, wallet/gift credits and refund/return boundaries |
| CG-502 | P0/L | TL | Durable gateway link intent/inbox, signature verification, unique payment identity and reconciliation jobs |
| CG-503 | P1/M | FE | Cashier split payment, advance/balance collection, exception queue and audited method correction |
| CG-504 | P0/M | TL + QA | Final invoice/receipt, approved numbering and tax rounding, credit notes and reprint audit |
| CG-505 | P1/M | FE + QA | Drawer/business-day posting and due/complimentary/discount regressions |
| CG-506 | P0/M | QA | Network failure, duplicate/out-of-order event, cancellation and overpayment scenarios |

Acceptance: late payment after partial manual collection records the full gateway receipt and allocates excess visibly. Callback/webhook/reconciliation converge without duplicate receipts. Failed durable webhook acceptance is retryable. Concurrent link requests recover unknown outcomes without silently replacing valid links. Payment-method changes remain explainable in drawer history. Printed totals reconcile with database and tax fixtures.

Demo: sandbox payment, duplicate webhook, late overpayment and cashier reconciliation. Exit: internal alpha, audited sale-to-money-to-stock flow. External/provider approval delays are tracked separately from code completion.

## 10. Sprint 6 — custom cake, icing and WhatsApp (weeks 12–13)

Dependencies: secure media, receipt allocation, roles and jobs.

| ID | Priority/size | Owner | Deliverable |
|---|---|---|---|
| CG-601 | P1/L | FE + TL | Cake form parity, requested advance, quote/deposit rules, separate financial/production states |
| CG-602 | P1/M | FE | Icing preparation/delivery date filters, deadlines, assignment and prepared action |
| CG-603 | P0/M | TL | Kitchen scope and state-transition enforcement, including direct API ownership checks |
| CG-604 | P1/M | TL + FE | Sales-ready queue and outlet arrival distinction for centrally prepared cakes |
| CG-605 | P1/M | TL + QA | Opted-in WhatsApp confirmation/advance receipt link, retries and delivery status |
| CG-606 | P1/M | QA | Full cake lifecycle including media authorization, rescheduling and underpaid quotes |

Acceptance: underpaid quote stays out of production without approved exception. Icing sees only authorized specifications/dates, and completion returns readiness to sales. WhatsApp includes unique order reference, receipt/advance and balance as agreed. Wrong-role completion/reschedule attempts fail. Media access expires as designed. Prepared at kitchen does not incorrectly mark goods received at shop.

Demo: cake booking, cashier advance, message, next-day icing filter, prepared status and customer handover. Exit: cake workflow business acceptance recorded.

## 11. Sprint 7 — production, labels, dispatch and physical receipt (weeks 14–15)

Dependencies: inventory repository, stock posting, supervisor grants; builds on cake transport rules.

| ID | Priority/size | Owner | Deliverable |
|---|---|---|---|
| CG-701 | P1/L | TL + FE | Item-wise posted production batches with optional recipe consumption and expiry |
| CG-702 | P1/M | FE + QA | Product/batch/transfer label templates and real printer validation |
| CG-703 | P1/L | TL | Existing indent demand plus approved direct dispatch; source movement and in-transit tracking |
| CG-704 | P0/L | TL + FE | Destination supervisor count/accept, partial receipts and discrepancy approval |
| CG-705 | P0/M | QA | Dispatch/receipt concurrency, crash/retry and quantity conservation tests |

Acceptance: production posting creates stock once. Dispatch 20 and receive 18 gives destination 18 and leaves 2 in an explicit unresolved state; no silent writeoff. Repeat receipt does not add stock. Excess receipt is blocked until approved correction. Only destination supervisor accepts; only authorized source dispatches. Label references resolve to the correct batch/transfer and printer output is readable at the agreed size.

Demo: kitchen batch → label → dispatch → physical receipt with shortfall → resolution. Exit: production and outlet supervisors approve actual-device walkthrough.

## 12. Sprint 8 — wastage, HQ reporting and retained feature parity (weeks 16–17)

Dependencies: receipts/movements/jobs and full enabled-feature inventory from Sprint 0.

| ID | Priority/size | Owner | Deliverable |
|---|---|---|---|
| CG-801 | P1/M | TL + FE | Wastage submit/approve/post, numbered slip, print and production acknowledgment |
| CG-802 | P1/M | FE + TL | HQ outlet dashboard, financial/stock/transfer exceptions and drilldowns |
| CG-803 | P1/M | TL | Paginated lists, indexed queries, bounded asynchronous report exports |
| CG-804 | P0/L | TL + FE + QA | Retained-feature adapters/parity: wholesale/shop/portal, standing orders, inventory, loyalty, tables/KOT and reports |
| CG-805 | P0/M | QA | EOD maker-checker, late activity, waste integration and historical balances reconciliation |

Acceptance: wasting 3 units posts exactly -3 once; kitchen acknowledgment does not deduct again. EOD cannot duplicate earlier waste postings. HQ sums match branch results. Large exports do not run compression/query loops on the serving API. Every launch-enabled legacy feature passes its agreed fixtures; deferred features require recorded business approval.

Demo: complete trading day across both outlets with waste, transfers, due balances and consolidated reporting. Exit: workflow beta. CG-804 is the largest scope risk: expand the schedule if discovery exceeds team capacity; do not reduce coverage silently.

## 13. Sprint 9 — load, security, recovery and cutover rehearsal (weeks 18–19)

Dependencies: feature-complete workflow beta and representative migrated data.

| ID | Priority/size | Owner | Deliverable |
|---|---|---|---|
| CG-901 | P0/M | PL + TL | Production IaC, multi-instance API, DB failover setup, pool limits and resource budgets |
| CG-902 | P0/L | QA + TL | Mixed-load, burst and soak tests with large history, reports, jobs and uploads |
| CG-903 | P0/M | PL + QA | Worker/API kill, DB failover, disk pressure and provider outage exercises |
| CG-904 | P0/M | PL + QA | Clean-environment DB/file restore with measured RPO/RTO |
| CG-905 | P0/M | TL + specialist | Independent security review and prioritized remediation verification |
| CG-906 | P0/L | TL + QA + BO | Final import rehearsal, reconciliation report, write-freeze and rollback/forward-recovery runbooks |

Acceptance: agreed latency/error objectives pass at twice agreed peak; no financial/stock duplicates under failure. DB pool/worker limits remain within budget under scaling. Restore meets agreed objectives or blocks launch pending revised design/accepted target. Private file and permission tests pass. No unresolved release-blocking security/financial defects. Cutover rehearsal records duration and every reconciliation result.

Demo: release-candidate operations drill with API failure, job recovery and restored dataset. Exit: formal release-readiness evidence package; any failed P0 gate creates remediation work before pilot.

## 14. Sprint 10 — production pilot, rollout and handover (weeks 20–21)

Dependencies: release-candidate gates, cloud/provider permissions and trained staff.

| ID | Priority/size | Owner | Deliverable |
|---|---|---|---|
| CG-1001 | P0/M | BO + QA + FE | Role training, printer/device/network checks and operational UAT sign-off |
| CG-1002 | P0/M | TL + PL | Authorized final backup/write freeze/import/reconciliation and controlled release |
| CG-1003 | P0/M | BO + QA | One-shop pilot with observed trading and closing; daily finance/stock reconciliation |
| CG-1004 | P1/M | TL + PL + BO | Second outlet and central kitchen activation after pilot gates |
| CG-1005 | P1/M | PL + TL | Support rotation, alert ownership, recovery/incident/release runbooks and credentials handover |
| CG-1006 | P1/M | QA + BO | Pilot defect closure and hypercare follow-up backlog |

Acceptance: pilot completes at least three representative trading days including a busy period and EOD without unexplained receipt/stock discrepancies. Business and technical leads approve expansion. Old system remains read-only after cutover. Every new receipt/transfer is visible in reconciliation. Staff can demonstrate recovery/status lookup for uncertain network outcomes and escalate through a named contact.

If the required trading days, fixes or provider approval exceed the sprint, extend pilot/hypercare; do not force rollout to fit a date. Following rollout, retain at least two weeks of monitored hypercare, overlapping contingency only if staffing allows. Final acceptance follows resolved launch blockers and agreed support ownership.

## 15. Cross-sprint engineering rules

- Every financial/stock command has an explicit transaction boundary, actor/outlet, idempotency identity and audit behavior.
- Every API implements server-side role/object/branch checks; hiding a button is not authorization.
- External calls do not hold SQL locks. Persist business event/outbox atomically, then deliver through workers.
- All new code avoids process-global business context and server-local persistent files.
- Database migrations are versioned, reviewed and tested on representative data; migration jobs have a single owner.
- Unit tests cover calculations/state rules; PostgreSQL integration tests cover constraints/locks; E2E tests cover operator workflows; load/failure tests cover operational behavior.
- New tests assert business invariants rather than mirroring implementation. Review fixtures for tax rounding and historical data changes.
- Keep approved legacy features operational through tested adapters until replacements pass acceptance.
- A sprint is not complete with unresolved financial correctness, privilege escalation or data-loss defects in its scope.

## 16. Definition of ready and done

Ready: business trigger and actor known; permission/outlet policy agreed; API/schema/state change identified; dependency available; failure/retry scenarios written; estimates split to fit capacity; test data exists.

Done: code reviewed; relevant automated checks pass; migrations and OpenAPI updated; audit/telemetry present; no secrets exposed; direct API authorization tested; retries/concurrency tested where relevant; staging demo accepted; runbook/user help updated; deployment/rollback implications recorded. Passing syntax checks alone is insufficient.

For a release, additionally require security findings triaged, provider sandbox/real controlled tests completed as authorized, hardware validation, reconciliation evidence, restore/failover results, business approval and operational ownership. Production deployment is a separate explicit release action after reviewable readiness evidence.

## 17. Testing and acceptance matrix

| Scenario | Expected invariant | Starts / final gate |
|---|---|---|
| Two cashiers accept same bill | One invoice, settlement and stock effect | S4 / S9 |
| Timeout then same-key retry | Original result, no duplicate mutation | S4 / S9 |
| Gateway pays after manual balance change | Full receipt retained; excess is explicit | S5 / S9 |
| Duplicate/out-of-order gateway events | One receipt per payment identity | S5 / S9 |
| Biller/icing user calls finance endpoint | Denied with no side effect | S3 / every release |
| Staff uses another branch object ID | Denied unless explicit branch grant | S3 / every release |
| Combined Biller + Cashier issues/collects own invoice | Allowed within outlet; distinct issuer/collector audit | S3/S4 / every release |
| Temporary Cashier grant expires/revokes | New collection denied without scheduler; Biller access preserved | S3/S4 / every release |
| Combined-role user attempts finance action | Denied without Finance permission | S3/S5 / every release |
| Open collection screen loses grant | Stale UI cannot post; previous committed outcome remains retrievable safely | S4 / S9 |
| Last-item reservation race | No unapproved oversell | S4 / S9 |
| Partial transfer and replay | Quantity conservation, no double receipt | S7 / S9 |
| Waste then EOD then acknowledgment | One stock deduction | S8 / S9 |
| Worker crash during provider delivery | Recoverable job; ambiguous delivery visible | S2/S5 / S9 |
| Report export during checkout peak | Checkout objectives maintained | S8 / S9 |
| Cloud/database outage | Known failure behavior; recover without duplicates | S9 / pilot |
| Restore database and objects | Consistent recoverable business state | S9 / release |
| Legacy import | Counts/balances/links/media reconcile | S2 / S9/S10 |

## 18. Risk register and schedule contingencies

| Risk | Consequence | Mitigation / owner |
|---|---|---|
| Legacy behavior wider than visible docs | Parity work exceeds Sprint 8 | Baseline enabled modules in S0; characterize early; replan at S2 / TL |
| Invoice/advance policy unresolved | Rework settlement schema | Decide before S4; accountant-reviewed fixtures / BO |
| WhatsApp/provider approvals delayed | Customer-message launch blocked | Start setup S0, sandbox adapter and separate integration gate / BO |
| Label/printer compatibility | Operational production delay | Obtain hardware S0; prototype before S7 / FE |
| SQLite-to-async migration changes races | Duplicate/incorrect money or stock | Integration concurrency tests from S2 / TL + QA |
| Cloud costs exceed budget | Availability compromise or delay | Budget and topology choice S0; usage alerts and caps / PL + BO |
| WAN instability | Outlet cannot trade normally | Backup internet, documented outage process; offline requirement decision S0 / BO |
| Insufficient historical data quality | Migration reconciliation fails | Early import, exception register, no unexplained balancing entries / TL + BO |
| Security/recovery tests fail | Release delayed | Preserve 3–5 week contingency; release gate takes precedence / TL |

## 19. First development work package

Start with CG-001 through CG-006 decision/baseline work and prepare CG-101/102/103. Create issues from these IDs, assign actual people, agree capacity and calendar dates, and record the cloud provider/budget before deploying infrastructure. The first working engineering deliverable is a repeatable staging build with tests and request context, not a production migration.

Artifacts to produce during execution: decision log; role/branch permission matrix; module ERDs; OpenAPI spec; migration map/reconciliation outputs; automated test suite; versioned IaC; load and recovery evidence; user/printer guides; release and incident runbooks; UAT and rollout sign-off.

Related design: cloud-system-design.md. Inputs: enterprise-readiness-audit.md, workflow-comparison-report.md and scalable-system-architecture-report.md. This plan authorizes no external provisioning, financial transactions or production cutover by itself.
