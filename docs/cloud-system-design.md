# Cake Guru cloud system design

Version: 1.3 — combined roles and outlet/shift-scoped temporary cashier grants
Date: 29 October 2026
Status: Proposed; business assumptions below require validation during Sprint 0.

Privacy design addition: [DPDP readiness review](dpdp-compliance-review.md) defines the consent/notice/rights/retention/incident workstream and DPDP-001–011 release gates. Add a shared privacy service, versioned notices and purpose-specific consent/withdrawal history. Include private media, outbox copies, command-result caches, reports and backups in subject discovery and retention. Dispatch checks current preference; restore replays privacy suppression before service opens. Finance access does not imply privacy administration. Future multi-bakery commercial deployment requires tenant isolation beyond the current single-HO schema. These controls are planned, not implemented or certified; applicable retention and legal responsibilities require review.

Confirmed access refinement: [combined roles and shift access](sprint-0/role-combinations-and-shift-access.md). Roles can be combined per individual/outlet. An authorized Biller + Cashier may issue and collect their own invoice. Admin can grant temporary cashier capability with start/end, outlet, reason, expiry/revocation and immutable history. Enforce effective permission at transaction time; workspace switching never grants rights. Finance rights and admin no-POS restrictions remain separate. Extend role assignments with scoped validity and grant audit; add APIs/UI for grant/revoke and effective-permission display.

Latest decision: [cashier/finance/local development requirements](sprint-0/cashier-finance-and-local-development.md) supersede earlier assumptions. All invoices are issued by biller before collection. Cashier sees searchable unpaid-invoice tiles; paid invoices leave the queue. Only finance cancels issued unpaid invoices or handles refunds. Cake advance is at least 25%. Development and acceptance run locally now; cloud provisioning is deferred. Cloud topology below remains a future release target, not a current prerequisite.

## Controlling clarification — 29 October 2026

The confirmed requirements in [Sprint 0 workflow](sprint-0/confirmed-order-and-onboarding-workflow.md) supersede conflicting proposed defaults below:

- First admin login opens only HO dashboard outlet setup. Admin enters outlet count/details, creates staff under each outlet, and later manages outlets/staff through Settings. Do not hard-code the number of outlets.
- Only cashier collects any payment. Sales executive is biller and cannot collect advances.
- Biller sees minimum advance, enters agreed advance and saves quote. Print a separate running-number Advance Receipt / Estimate without GST calculation, marked payment pending and stating final billing depends on finished weight.
- After cashier records actual advance, send the full order form with collected advance details through WhatsApp.
- At handover biller enters actual finished weight; server reprices; biller saves and issues final invoice **before** cashier collects the balance. Invoice issue, payment and handover are distinct states. Prior advance is allocated once.
- Ordinary sales also use biller-issued invoices before collection. Cashier settlement never issues a second invoice.

Data additions: advance_documents/document_sequences for requested amount, running number, revision and prints; cake_weight_finalizations for actual weight, rate/addon/discount/tax snapshots and issued invoice. Add admin setup lifecycle/state and outlet staff APIs, biller Save Quote/advance-document APIs, and biller actual-weight invoice issue API. Gate all payment routes to cashier permission. Print/retry cannot post money or duplicate documents. Separate unpaid/part-paid issued invoices from settlement. Resolve excess advance through explicit refund/credit policy.

## 1. Purpose and architectural decision

Evolve the existing Cake Guru POS into a cloud-hosted application for HQ, two retail outlets and a central kitchen, with separate billing, cashier settlement, icing and production responsibilities. Preserve current bakery capabilities while fixing the security, payment and operational gaps described in the enterprise-readiness audit.

Use a **modular Node.js/Express application**, an **asynchronous PostgreSQL data layer**, **private object storage**, and **separately deployed background workers**. Deploy the same application code to multiple API instances after concurrency and shared-state prerequisites pass. Keep financial and inventory transactions in one authoritative database. Do not start with microservices, distributed databases or Kubernetes.

This is a target design, not a description of implemented behavior. No cloud resources have been provisioned and no application code has been changed by this document.

## 2. Scope, assumptions and decisions

| Topic | Baseline for development | Validation required |
|---|---|---|
| Business | HO with admin-created outlets and outlet-scoped staff; initial count entered at first-login dashboard setup | Confirm required fields, business code policy, legal entities and GST registrations |
| Provider | Provider-neutral application; AWS reference infrastructure | Confirm provider/account, budget and operating owner before provisioning |
| Region | Prefer an India region near users and compatible with required services | Confirm region and data/backup location requirements |
| Availability | Production API across two availability zones with managed database failover | Approve costs and service objectives |
| Outlet connectivity | Cloud-dependent transactions, primary plus backup internet | Confirm whether prolonged offline selling is mandatory |
| Identity | Individual staff identities; shared counter/device labels | Shared login request remains a decision; sensitive actions must identify the operator |
| Cashier | Confirmed: only cashier collects any payment; biller records agreed advance | Enforce for advances and remaining payments without biller exception |
| Invoice policy | All sales: biller issues before cashier collection; cakes after actual-weight repricing | Number series and correction rules remain open; finance-only issued unpaid cancellation |
| Icing planning | Select work date and delivery date; default preparation one day before delivery | Confirm exceptions, cutoffs and assignment scope |
| Dispatch | Existing indent demand retained; direct kitchen dispatch also supported | Confirm whether every shipment must begin with an outlet request |
| Wastage | Numbered operational slip and electronic kitchen acknowledgment | Confirm physical return policy and printer format |
| Public functions | Preserve shop, portal, payment links and opted-in WhatsApp | Confirm which are enabled at launch |

Business decisions can change the backlog. They are not hidden approvals to deploy or purchase services.

## 3. Requirements and boundaries

### Core workflows

1. Biller issues the invoice before collection. Cashier selects its tile/by invoice number, verifies modes and saves collection; fully paid tiles disappear. Outstanding invoices remain visible at EOD; finance alone may cancel them.
2. Cake Builder captures customer, specifications, delivery, media and requested advance. Confirmed order enters icing planning after required deposit or approved exception. Icing completes work; sales sees readiness and collects balance before handover.
3. Production supervisor records item-wise production, prints labels and dispatches stock. Outlet supervisor verifies actual quantity before accepting it into sellable stock.
4. Sales deduct stock; approved wastage reduces stock once, prints a slip and is acknowledged by production.
5. HQ sees both shops and kitchen, with reconciled branch, cash, payment, stock and exception reporting.

### Preserve during migration

Walk-in/future orders, custom cakes, bundles, GST configuration/reports, quotes/deposits, loyalty, discounts, tables/KOTs, refunds, raw materials/recipes/purchases, wholesale menus/standing orders/invoices/credits, customer portal, online shop, time clock, business-day closing and saved reports. Baseline their enabled configurations and representative behavior in Sprint 0. Any deferral needs an explicit scope decision; migrating the core must not silently drop them.

### Explicitly deferred

Autonomous branch databases/offline financial synchronization, native mobile rewrite, SaaS tenant self-service, microservices, analytical warehouse, automated route optimization and sharding. Browser printing and installable web apps remain the initial client strategy. Printer hardware integration must be demonstrated at the actual outlets.

## 4. Logical architecture

```mermaid
flowchart TD
  C[POS / Cashier / Icing / Production / HQ / Shop / Portal] --> E[HTTPS edge and request limits]
  E --> L[Load balancer]
  L --> A[Stateless Node.js API instances]
  A --> D[(PostgreSQL)]
  A --> O[Private object storage]
  D --> J[Durable job / inbox / outbox records]
  J --> W[Background workers]
  W --> D
  W --> O
  W --> X[Razorpay / WhatsApp / SMTP]
  A --> M[Logs, metrics and traces]
  W --> M
  S[Coordinated scheduler] --> J
```

### Module responsibilities

| Module | Owns | Important boundary |
|---|---|---|
| Identity/access | Staff, sessions, roles, device enrollment, branch grants, MFA | Every operation receives explicit actor/outlet context |
| Catalog/pricing | Products, menus, tax configuration, cake price lists, offers | Server calculates prices and stores transaction snapshots |
| Billing/settlement | Bill revisions, reservation, cashier queue, invoices | No caller can change submitted prices during settlement |
| Payments/credits | Receipts, allocation, gateway events, refunds, wallets | Received money is recorded independently from order balance |
| Cake fulfillment | Specifications, preparation date, assignments and handover | No financial payload on icing APIs |
| Production/inventory | Batches, movements, recipes, dispatch, receipt, waste | Every stock effect has an immutable source reference |
| Wholesale | Menus, standing orders, credit terms, statements | Reuse pricing/receipt/stock services rather than parallel ledgers |
| Business day | Opening, drawers, EOD, maker-checker | Late activity and period attribution remain auditable |
| Reporting | Summary views, exports and report schedules | Long work runs outside API request processing |
| Integrations/media | Inbox/outbox, private files, notifications | External failures do not roll back a committed sale |

Use internal service interfaces and repository ownership. One module must not mutate another module's tables through ad hoc SQL. A transaction coordinator may call multiple services using the same database transaction when an operation spans billing, stock and payment.

### Suggested source layout

```text
server/
  app.js                 # HTTP assembly; no timers or schema mutations
  api.js                 # listener, readiness and graceful shutdown
  config/                # validated configuration and secret references
  infrastructure/        # postgres, storage, logs, clock and provider clients
  middleware/            # authentication, context, schemas, idempotency
  modules/
    identity/ catalog/ billing/ payments/ cakes/ inventory/
    wholesale/ business-day/ reporting/ integrations/
  workers/               # leased jobs, retries and scheduled work
db/migrations/           # ordered, reviewed migrations
scripts/migration/       # legacy import and reconciliation
public/                  # retain UI; split domain modules incrementally
tests/unit/ integration/ e2e/ load/
infra/                   # versioned cloud infrastructure and environments
docs/runbooks/
```

Keep JavaScript initially; add strict schemas and type checking/JSDoc at boundaries. A TypeScript conversion is optional future work and must not delay the business and integrity changes.

## 5. Cloud deployment

### AWS reference mapping

| Concern | Reference component | Policy |
|---|---|---|
| DNS/TLS | DNS service, ACM certificate and ALB | HTTPS only; validated public base URL; proxy trust limited to actual ingress |
| API compute | ECS Fargate service | Two production tasks across two AZs; readiness routing and graceful drain |
| Worker compute | Separate ECS service/task family | Bounded concurrency, independent resources and scaling |
| Database | RDS PostgreSQL Multi-AZ DB instance | Private subnets, encrypted storage, TLS, backups/PITR; separate migration/app roles |
| Files | Private S3 buckets | Block public access; object versioning, encryption and lifecycle |
| Secrets | Secrets Manager or equivalent | Task roles; no secrets in source, images, settings exports or logs |
| Images/releases | ECR or equivalent registry | Immutable image identifiers, scanning and controlled deployment |
| Monitoring | CloudWatch plus application telemetry | Alert ownership and log retention configured |
| Infrastructure | Terraform or equivalent IaC | Separate environments and reviewed plans |

ECS supports ALB traffic distribution for Fargate services. The reference RDS Multi-AZ DB-instance standby provides failover, not a read-reporting endpoint. These services do not remove the need for application retries and correctness controls. Sources: [ECS load balancing](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service-load-balancing.html), [RDS Multi-AZ](https://aws.amazon.com/rds/features/multi-az/).

### Network and environment boundaries

- Public ingress exposes HTTPS; database has no public endpoint. API security group accepts traffic only from ALB; database accepts only authorized API/worker/migration workloads.
- API/worker tasks use private networking with deliberate outbound connectivity for providers. Include egress/NAT, logs, database standby and backups in cost estimates.
- Development is local containerized PostgreSQL plus mocked providers. Staging uses synthetic/masked data and provider sandboxes. Production uses separate secrets, database, storage and least-privilege credentials.
- Production file data must not depend on container volumes. Temporary processing files are bounded and disposable.
- Use a lower-cost staging footprint if needed; production single-AZ is a documented availability tradeoff, not equivalent to the recommended design.

Do not pin instance sizes until initial measurements. Set a cost budget and alerts, cap autoscaling and export concurrency, and review usage before increasing limits. Shared database connections must fit a total budget: maximum API replicas × pool size + workers + migrations + administrative reserve < allowed database connections.

## 6. Domain model and data rules

Use UUIDs for new globally referenced entities and explicit legacy_id mappings for imported records; numeric human references remain separate. Store timestamps as timestamptz/UTC. Store outlet timezone, business_date, fiscal period and preparation date explicitly rather than relying on host local time. Use integer paise for INR totals and exact NUMERIC for quantities and any unit price precision required by weighted products; specify rounding at each commercial boundary.

| Aggregate/tables | Core fields and invariants |
|---|---|
| organizations, outlets | business code, type, timezone, active; unique organization/outlet code |
| users, roles, permissions, user_outlet_grants | explicit permitted branches; role grants separate from branch grants |
| devices, sessions | hashed opaque tokens, expiry, revocation, bound outlet; no role inferred from device |
| bills, bill_revisions, bill_lines | branch, creator, version, price/tax snapshot, state; submitted revision immutable |
| invoices, invoice_sequences | series/fiscal period/outlet scope, number, finalized bill; unique series/number and one invoice per qualifying bill |
| receipts, payment_allocations | actual received amount/currency/provider ID; allocations never exceed receipt amount; remaining receipt stays unapplied |
| refunds, credit_notes | immutable link to original payment/invoice; approval and separate financial state |
| stock_balances, stock_reservations | outlet/product/batch, on_hand, reserved; availability = on_hand minus active reservations |
| stock_movements | signed quantity, source type/id/line, actor, outlet and time; unique posting key prevents replay |
| production_batches, batch_lines | product, made/expiry dates, quantity, maker; posted batch cannot be edited directly |
| transfers, transfer_lines, receipts_of_goods | source/destination, sent/accepted/rejected quantities, discrepancies; each receipt has unique operation ID |
| wastage_slips, wastage_lines | batch/outlet, reason, quantity, approval and kitchen acknowledgment |
| cake_orders, cake_tasks | commercial order reference, preparation date/deadline, assigned kitchen/chef, stage and version |
| media_assets | owner, purpose, private object key, verified MIME, size, retention state; do not persist signed URLs |
| idempotency_records | scope, key, normalized payload hash, state and stored result; unique scope/key |
| integration_inbox, outbox, jobs | event ID, dedupe key, attempts, next run, lease/fencing metadata, terminal state |
| audit_events | actor, branch, action, object, before/after reference, reason and correlation ID |

Migrate existing ancillary tables with their business rules; the table above is not the complete replacement schema. Each module must produce an ERD and migration mapping before its implementation is accepted.

Database constraints enforce unique gateway IDs, invoice identity, allocation bounds through transactional services, source posting uniqueness and referential integrity. Use deterministic lock order when transactions touch multiple stock/payment rows. Retry serialization/deadlock failures with bounded backoff and the same idempotency identity. Never automatically replay an unknown external charge as if it failed.

## 7. State machines and transaction boundaries

### Normal bill and cashier handoff

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> IssuedUnpaid: Biller issues numbered invoice
  IssuedUnpaid --> PartPaid: Cashier collects partial amount
  IssuedUnpaid --> Paid: Cashier collects balance
  PartPaid --> Paid: Cashier collects balance
  IssuedUnpaid --> Cancelled: Finance cancels with audit
  Paid --> [*]
```

Biller issue recalculates prices/tax, validates branch/day, locks the revision and assigns invoice number atomically. Reservation versus stock-posting timing remains a decision; whichever policy is selected, cashier collection cannot repeat issue-time effects. Collection locks invoice/payment state, allocates actual receipts, records cashier and emits outbox events atomically without issuing another invoice. Two cashiers receive one financial outcome or a conflict. Issued invoice cannot return to an editable draft; finance-controlled cancellation/correction preserves history.

A client retry reuses its Idempotency-Key. Same key with different payload is rejected. Draft edits use an expected version. Abandoned reservations expire through a job, but expiry cannot remove a reservation currently being finalized; lock/state checks enforce this. Backorders and negative-stock exceptions need explicit supervisor policy.

Refund/return is a separate finance-only operation with appropriate credit/payment/stock effects, not an edit to an invoice. Only finance cancels issued unpaid invoices. Printed copies record actor/count; reprinting never creates another sale. Unpaid invoices remain visible at EOD; auto-cancellation is prohibited.

### Payments and external events

1. Persist link-creation intent with stable reference/claim. Make provider calls outside the SQL transaction.
2. Recover unknown network outcomes by querying the provider/reference, not blindly creating another link.
3. Verify webhook raw-byte signature, persist deduplicated event and acknowledge only after durable acceptance. Return retryable failures if persistence fails.
4. Worker resolves the event into an immutable receipt with actual provider amount/currency and unique payment ID. Allocate only valid amounts to the order; retain excess as credit/refund obligation.
5. Run scheduled reconciliation for missed events, old pending links and unmatched receipts. Dead-letter failures generate a visible finance exception.

Delivery is at least once; financial effects must be idempotent. Do not promise exactly-once network delivery. Payment-method correction requires an audit reason and reversal/reclassification records so historical drawer reconciliation remains explainable. Refunds and gateway receipts cannot be forged by client-supplied status fields.

### Custom cake lifecycle

Quote/awaiting advance → confirmed → scheduled preparation → waiting → in progress → prepared → ready at sales/outlet → fulfilled. Keep financial status distinct from preparation status. A customer may owe a balance while the cake is prepared.

Biller enters agreed advance after seeing minimum advance and prints a numbered Advance Receipt / Estimate on Save Quote, with payment-pending status, no GST calculation and actual-weight notice. Cashier alone records actual collection; after commit, outbox delivery sends the full order form and collected advance details via WhatsApp. At handover biller records actual weight, server reprices and biller issues final invoice before cashier collects the remaining balance. Document delivery format and rate/weight/correction policies remain to be finalized.

Icing APIs return only production specifications and authorized media, never payment details, customer contact lists or financial reports. Queries filter the assigned kitchen/outlet grants and selected dates. Completion records actor/time and raises the sales-ready event. A central-kitchen cake travelling to a shop remains awaiting outlet receipt; preparation alone must not assert physical arrival.

### Production, transfer and waste

- Production draft → posted: consume recipe inputs if configured and create finished stock/batches once; post label metadata.
- Transfer draft → dispatched → received/discrepancy resolved. Kitchen stock decreases at dispatch; destination stock increases only for physically accepted quantity.
- Sent = accepted + rejected/returned + unresolved in-transit quantities. Partial receipt cannot silently close the unresolved balance. Excess is blocked pending approved discrepancy adjustment; it cannot create untraceable stock.
- Wastage draft → submitted → approved/posted → kitchen acknowledged. Decrease available batch stock once; preserve reason and retail/cost valuation. Acknowledgment is administrative and does not deduct stock again. A physical return requires a separate movement.
- Restrict posted-record corrections to reversal/replacement operations, with actor and source links.

## 8. API and client contracts

Introduce /api/v2 while maintaining an explicit compatibility adapter for retained clients during migration. One shared authorization service must protect both versions. Remove legacy paths when no deployed client depends on them.

| Endpoint group | Representative operations | Guard |
|---|---|---|
| /api/v2/bills | POST draft; PATCH draft/version; POST :id/submit | Biller, permitted branch |
| /api/v2/settlements | GET pending?outlet; POST :billId/accept; POST :billId/return | Cashier; submitted revision only |
| /api/v2/receipts | POST manual receipt; GET allocations; POST allocation/refund request | Collector/finance, scoped amounts and approvals |
| /api/v2/cake-orders | Create specification; request advance; read sales status | Biller/sales, branch scope |
| /api/v2/icing/tasks | GET by preparation/delivery date; POST start/prepared | Icing/production supervisor, assigned kitchen |
| /api/v2/production-batches | Draft/post; GET labels | Production supervisor |
| /api/v2/transfers | Draft/dispatch; receive; resolve discrepancy | Source dispatch / destination supervisor |
| /api/v2/wastage | Draft/submit/approve; GET slip; acknowledge | Outlet supervisor / production acknowledgment |
| /api/v2/media | Upload authorization; complete verification; authorized read | Object ownership and purpose |
| /api/v2/reports | Bounded summaries; POST export; GET job/status/download | Report permission and branch grants |
| /integrations/razorpay/webhook | Signed provider event ingress | Signature and durable inbox; no session required |

All commands use strict input schemas, finite-number validation and appropriate bounds. Mutations that can repeat use idempotency keys. Use 401 for no session, 403 for missing permission, 404 for inaccessible objects where appropriate, 409 for version/state conflict and 422 for invalid business input. Unexpected errors return a generic message and correlation ID. Lists use cursor pagination and bounded date filters.

Provide OpenAPI contracts with sample payloads, state preconditions and error shapes before UI implementation. Browser retry behavior must handle unknown outcomes through status lookup using the same command identity. Do not simply retry a mutation with a new key.

### UI workspaces

- Biller: Today, New Sale and Cake Builder only. Relevant order actions remain inside Today.
- Cashier: pending bills, payment entry, acceptance, advance/balance collection and receipt reprint.
- Icing: date filters, job details, start/prepared; no sales workspace.
- Outlet supervisor: pending receipts, discrepancy handling, wastage and closing responsibilities.
- Production supervisor: batch entry, labels, demand/dispatch, icing oversight where granted, wastage acknowledgments.
- HQ admin: consolidated dashboard, masters, reports, users/settings; no POS operations.

## 9. Security design

Default deny per route/action/object/outlet. Staff branch grants intersect requested branch; a device's branch is an operational default, not authorization. Admin's no-POS restriction is enforced server-side even if given a direct API URL. Overrides identify the approving operator, require the relevant permission and record the reason.

No production demo users. Bootstrap owner through a short-lived setup mechanism. Require MFA for privileged dashboard accounts; decide cashier/branch MFA usability in Sprint 0. Hash passwords/PIN verification slowly; store any lookup pepper separately from database backups. Store opaque session token hashes, absolute and idle expiry, revocation and device metadata. Sensitive reauthentication needs rate limiting across API replicas.

Use shared durable rate-limit counters initially in PostgreSQL with cleanup and bounded writes; move high-volume counters to Redis only when measured need warrants it. Keep conservative ingress limits for anonymous endpoints. Cookies use HttpOnly, Secure and appropriate SameSite; add CSRF defenses for cookie-authenticated mutations, with origin checks and tokens as required. Maintain CSP and security headers.

Files upload into quarantine keys. Verify byte signature, image decode/dimensions and audio allowlist; scan as appropriate to allowed content before promoting to usable. Enforce user/IP/organization quotas, remove orphans and apply retention. Private downloads require permission checks and short-lived URLs. Presigned URLs are bearer credentials until expiration; expiry does not prevent a recipient redistributing a downloaded file. [S3 presigned URL guidance](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html)

Audit sensitive changes and export/print events. Application role cannot update/delete audit events. Export audit records to separately restricted storage for stronger tamper resistance; an application database table is not immutable against its administrator. Redact secrets, media URLs and unnecessary personal details from telemetry.

## 10. Jobs, exports and live updates

Start with PostgreSQL-backed jobs/outbox, claimed using row locking and lease expiry. Unique task keys stop duplicate schedule creation; workers persist attempts, backoff, terminal/dead-letter state and operator retry history. Fence stale job completion and design each downstream action for replay. WhatsApp/SMTP can have ambiguous delivery outcomes; record them and avoid claiming duplicate-proof provider behavior without provider support.

Run standing-order generation, reminders, exports, backup checks and reconciliation here. Business timers must not start in every API process. Reports return 202/job ID, are generated under resource/time limits, stored privately and downloaded using short-lived authorization. Use indexed operational summaries before adding a reporting replica.

Initially refresh kitchen and cashier queues through bounded polling with server-side date/branch filters and backoff. Introduce SSE only if measured latency or request load warrants it; reconnect/refetch is required and database state remains authoritative.

## 11. Service objectives, recovery and observability

Proposed targets for validation, not current guarantees: p95 local API reads below 300 ms; p95 internal settlement below 1 second excluding user/gateway/network waits; meet targets at twice agreed peak load with representative history. Proposed monthly availability target is 99.9%; discuss whether this is sufficient for trading hours. Set RPO ≤5 minutes and restore RTO ≤30 minutes as initial planning targets, and validate feasibility with actual data size.

Monitor p50/p95/p99 latency, errors, event-loop lag, pool wait, DB CPU/locks/connections, storage/IOPS, queue age, job failures, upload growth and provider latency. Alert on unmatched receipts, missing sequence/settlement links, negative availability anomalies and unresolved transfers. Assign primary and backup responders before launch.

Health checks: liveness checks process responsiveness; readiness checks usable DB connectivity and required configuration. An email provider outage must not remove all APIs from service. Graceful shutdown stops new traffic/jobs, drains bounded in-flight work and releases resources; interrupted requests recover via idempotency.

Use managed DB backup/PITR, encrypted retained snapshots and object versioning/lifecycle. Rehearse clean-environment restoration of both metadata and files; record measured RPO/RTO. Failover is not protection against erroneous business writes or all regional failures. Start with tested single-region recovery; cross-region recovery requires a separate budget/design decision.

## 12. Deployment and migration strategy

CI: lint/type checks, unit tests, integration tests against real PostgreSQL, permission/state-machine tests, container build, dependency/secret scanning and smoke E2E. Integration tests must include concurrent acceptance, receipt allocation and stock posting. CD: deploy staging, run migrations as one controlled task, smoke test, approve production release, roll out API/worker images and monitor. Use expand/contract migrations so old/new versions can overlap safely.

Legacy migration sequence:

1. Inventory active modules, settings, media, schema and row volumes. Create deterministic legacy-ID mappings.
2. Build PostgreSQL schema and importer; normalize money/timezones with documented conversion rules.
3. Rehearse on isolated snapshot; verify referential integrity, sequences, open quotes/orders, payments/credits, stock batches, drawers, wholesale balances and media checksums.
4. Reconcile counts and totals by outlet and historical period; explain every conversion difference.
5. Rehearse cutover under a write freeze; take final consistent backup, import, reconcile and obtain release sign-off.
6. Open pilot outlet, then second shop and kitchen under controlled feature flags. Flags cannot bypass data invariants.

Rollback before opening new writes can restore the old application/data. After new cloud writes, the old SQLite copy is stale: prefer forward recovery; reverse migration requires a tested reconciliation procedure. Do not advertise instant rollback of financial data. Keep old system read-only for history during the agreed retention period.

## 13. Architecture decision record and remaining gates

| ADR | Decision | Revisit when |
|---|---|---|
| 001 | Modular monolith, shared transactional database | Independently scaling domain/team ownership justifies service extraction |
| 002 | PostgreSQL async repositories | Workload or availability evidence suggests a different need |
| 003 | Durable jobs/outbox in PostgreSQL | Queue contention/volume warrants dedicated broker |
| 004 | Private object storage | Provider selection changes implementation |
| 005 | Cloud-only transactions initially | Business mandates extended offline trading |
| 006 | Existing web UI evolved by workspace | Measured maintainability/UX requirements justify rewrite |
| 007 | AWS reference, provider-neutral core | Cloud provider/budget is agreed |

Cashier-only collection, biller invoice issue for all sales, cashier tiles, finance-only refunds/cancellation, 25% minimum advance and HO onboarding are confirmed. Remaining local decisions include code/series, weight/rate, finance execution controls, EOD carry-forward, stock timing, printers, roles and capacity. Cloud choices/provisioning are deferred by user while local work progresses.

Related documents: cloud-development-sprint-plan.md; enterprise-readiness-audit.md; workflow-comparison-report.md; scalable-system-architecture-report.md.
