# Cake Guru POS — system scalability architecture report

Date: 29 October 2026

## Executive assessment

**The current application has limited vertical scalability and is not ready for reliable horizontal scaling.** It implements multiple outlets functionally, but multi-outlet functionality does not establish capacity or availability under load.

For the proposed two shops and one central kitchen, the present architecture is a candidate for a measured pilot after correctness/security fixes. There is no benchmark evidence to guarantee even that workload. More branches, simultaneous tills, public-shop traffic and years of history will increase interference between checkout, reporting and background operations.

Recommended direction: preserve Node.js and the existing business functionality, reorganize into a modular monolith, move to an asynchronous PostgreSQL data layer when shared concurrent operation is required, and separate API serving from durable background workers. Use shared object storage for files. Introduce multiple API instances only after removing process-local assumptions. Microservices, database sharding and Kubernetes are not initial requirements.

## Scope and confidence

Source-based review of server/index.js, server/db.js, server/backup.js, package.json, service worker, Docker/Compose and systemd deployment files, building on the prior audit and workflow comparison. No load tests, production telemetry, database-size analysis or deployment inspection were performed. No application data was modified.

This report provides design recommendations, not a measured outlet limit, infrastructure quotation or performance certification. A precise capacity claim requires representative hardware, data, traffic and service objectives.

## Current architecture

```mermaid
flowchart TD
  A[POS tills, dashboard, kitchen, shop and portal] --> B[Caddy or tunnel]
  B --> C[One Node.js / Express process]
  C --> D[SQLite file on local volume]
  C --> E[Local uploads and backup files]
  C --> F[Reports, exports and backup generation]
  C --> G[In-process scheduled jobs]
  C --> H[Payment, WhatsApp and email providers]
```

The Docker deployment defines one application service and a local data volume. The application opens one synchronous SQLite connection. Business logic, reporting, integration endpoints and scheduling share the API process. Sessions persist in the database, while some throttling and scheduler coordination remain in memory.

## Scalability assessment by dimension

| Dimension | Current assessment | Growth consequence |
|---|---|---|
| More tills / concurrent requests | Limited by synchronous work in the API event loop | A slow report or backup can delay unrelated billing requests |
| Concurrent writes | SQLite WAL has one writer at a time | Increasing workers does not create parallel database writers |
| More CPU/RAM on one server | Can help within limits | Extra cores do not automatically parallelize one JavaScript event loop |
| Multiple API servers | Requires architectural changes | Local files, timers and in-memory controls are not coordinated |
| Years of orders and stock history | Reporting queries often materialize result sets and perform per-record lookups | Latency, memory and export cost grow with history |
| More outlets | Data model supports outlets | Central database, network and process become shared bottlenecks/failure domains |
| More images and voice notes | Stored on local disk and embedded in backups | Storage, backup duration and recovery time increase together |
| High availability | One application/database host in supplied deployment | Restart policy helps process recovery, not host-loss failover |
| Offline outlet operation | Server-dependent transactions; service worker caches shell | Loss of the server/network prevents normal transaction processing |
| Engineering team growth | API and staff frontend are large single files | Changes and regression testing become harder as teams/features expand |

SQLite WAL allows concurrent readers and a writer, but only one writer at a time; its normal WAL design requires processes sharing the database to be on the same host. Mounting this database on a shared network filesystem is not an appropriate horizontal-scaling strategy. [SQLite WAL documentation](https://www.sqlite.org/wal.html)

## Principal constraints and recommended changes

### 1. Checkout competes with synchronous workloads

Evidence: server/db.js uses DatabaseSync; server/backup.js uses synchronous snapshot/file operations; server/index.js:6431 uses synchronous compression for exports. Report generation is executed within API requests and scheduled tasks.

Move exports, image processing and backup orchestration to separate processes. Bound request sizes and report periods. Use asynchronous I/O and a bounded database connection pool in the target API. Workers need resource limits so they cannot saturate the database or disk that tills depend on. Node.js documents that blocking operations prevent the event loop from serving other requests. [Node.js blocking/non-blocking guidance](https://nodejs.org/learn/asynchronous-work/overview-of-blocking-vs-non-blocking)

### 2. Replicas cannot simply be switched on

Evidence: approver/outletCtx/counterCtx are process globals; rate limiting uses Maps; timers start in app.listen at server/index.js:7073 onward. Uploads reside on local storage. Database-backed sessions are a useful starting point but do not solve these other dependencies.

Replace globals with explicit request context, centralize abuse counters when replicas are introduced, and move periodic work into a coordinated scheduler. Use database-backed claims/leases or a durable queue with retry and deduplication. A lease alone does not guarantee one external side effect: every task must also be idempotent. Separate schema migrations from API startup.

### 3. Transaction correctness must survive concurrent workers

The existing synchronous execution implicitly limits interleaving. Moving to asynchronous SQL changes that assumption. A database migration without transaction redesign can introduce overselling, duplicate invoice numbers or double settlement.

Define transaction boundaries for order creation, stock reservation, cashier acceptance, wallet/gift-card spend, transfers and refunds. Use appropriate row locks or atomic conditional updates; database uniqueness must enforce invoice sequences and external payment identities. Give mutating requests idempotency keys with stored outcomes. Avoid holding a database transaction open while calling external payment or messaging providers.

Use a transactional outbox: commit the business operation and its pending event in one database transaction, then let workers deliver notifications or downstream work. Incoming gateway events need a durable inbox and deduplication. Reconcile external receipts independently of order balances.

### 4. Reporting needs isolation from sales

Evidence: reports around server/index.js:6120–6367 load complete period result sets and include per-record view/balance calculations. Some filters wrap date columns in functions, so index suitability should be checked with query plans rather than assumed.

Add cursor pagination to interactive lists, bounded export requests, suitable outlet/date indexes and query budgets. Replace repeated lookups with set-based queries where measurement shows a bottleneck. Maintain daily outlet/product summaries for frequent dashboards. Build large exports asynchronously and return an expiring download link. Add read replicas or a reporting store only when measured demand warrants them; show data freshness and keep checkout decisions on the authoritative database.

### 5. File growth and recovery should be separated

Move uploads and generated exports to private object storage with authorized reads, lifecycle rules, upload limits and metadata in the database. Serve public catalog images separately through cache/CDN facilities if needed. Track the relationship between database metadata and object versions so restoration recovers a consistent business state. Database backups alone will not recover object storage.

For the target database, establish automated backups and point-in-time recovery appropriate to agreed recovery targets. Verify both database and files through restore drills. High availability and backup solve different failure cases; both require testing.

### 6. Multi-outlet operation needs explicit failure policy

A central service simplifies HQ visibility and kitchen transfers, but every outlet depends on connectivity. For the initial three-location design, use monitored connectivity, backup internet and a documented outage procedure.

If uninterrupted selling during prolonged WAN outages is mandatory, evaluate a branch-local service/database and synchronization as a separate phase. It requires globally unique IDs, conflict handling, replay-safe financial events, constrained local stock/wallet behavior and reconciliation. Never resolve financial conflicts with blind last-write-wins. A cached PWA shell does not provide offline transaction capability.

## Recommended target architecture

```mermaid
flowchart TD
  U[POS, cashier, HQ, icing and customer clients] --> L[HTTPS load balancer]
  L --> A[Stateless API instances]
  A --> P[PostgreSQL primary / managed failover]
  A --> O[Private object storage]
  A --> R[Shared cache / rate limits when required]
  P --> Q[Durable inbox, outbox and job records]
  Q --> W[Bounded background workers]
  W --> P
  W --> O
  W --> X[Payments, WhatsApp and email]
  P -. optional later .-> D[Reporting replica / summaries]
  A --> M[Central logs, metrics and alerts]
  W --> M
```

API instances should contain business modules for identity/access, billing/settlement, custom cakes, production, transfers, inventory and reporting. Keep them in one deployable application initially with explicit internal interfaces. Keep orders, payments and stock changes within a single transactional database boundary where their correctness requires it.

Start with PostgreSQL-backed jobs if operational simplicity is the priority; add a dedicated broker when queue throughput or routing warrants it. Redis is optional for caching/shared counters and is not the authoritative financial store. Container deployment on managed compute or a conventional host is sufficient until orchestration needs justify more complexity.

## Practical migration stages

| Stage | Work | Exit criteria |
|---|---|---|
| 1. Measure and stabilize | Resolve prior audit's payment/security blockers; instrument latency, SQL time, event-loop lag, disk and errors; establish tests | Correct transactions and repeatable baseline load test |
| 2. Remove single-process assumptions | Explicit context, modular services, idempotency, separate workers, durable jobs, shared uploads, versioned migrations | Restart/retry tests pass; request processing no longer owns long jobs |
| 3. Migrate authoritative data | Async PostgreSQL repository layer, concurrency controls, precise financial types and schema constraints | Reconciled migration rehearsal and multi-worker correctness tests pass |
| 4. Add availability and replicas | Multiple API instances, coordinated schedules/rate limits, database failover, graceful draining | Kill-instance/failover tests meet agreed objectives without duplicate financial effects |
| 5. Optimize measured bottlenecks | Summaries, reporting isolation, caching, archival; optional offline branches | Peak and growth tests pass with capacity headroom |

Avoid uncoordinated dual writes during database migration. Rehearse conversion from a consistent snapshot; reconcile invoice counts, payment totals, wallet balances, stock by outlet and open transfers. Use an agreed write freeze or deliberately engineered change capture for cutover. Define rollback before enabling new writes; reverting the application after new PostgreSQL writes does not automatically make the old SQLite file current.

## Capacity planning and validation

No defensible maximum outlet count can be derived from source alone. Number of simultaneous active tills, burst arrivals, items per sale, reporting periods, media sizes and latency targets matter more than branch count by itself.

Collect: active tills at peak; measured requests and completed bills per second; average/maximum cart size; historic row counts; order/media growth; external provider latency; scheduled workload; geographic network latency; retention policy; recovery requirements.

Illustrative workload calculation only: 20 tills completing one bill every 30 seconds produce about 0.67 bill completions/second on average. This is not total API traffic; searches, cart operations, payment callbacks, dashboard refreshes and burst synchronization must be added. It is not a claim that this app can support 20 tills.

Test normal peak, synchronized bursts, large historical data, mixed checkout/report/export load, shift opening/closing, payment retries, dispatch/receipt races, disk pressure, worker crash and database failover. Run a sustained soak test and compare financial/stock totals before and after. Use a clean isolated environment and synthetic data, not live customer transactions.

Suggested starting acceptance targets for business agreement—not measurements or guarantees:

- Interactive local API reads: p95 under 300 ms; internal checkout commit: p95 under 1 second, excluding gateway/customer interaction and client network time.
- Maintain agreed latency and error targets at twice the expected peak arrival rate with representative history; measure p99 as well as p95.
- Zero duplicate settlement/invoice/stock effects under retry and concurrency tests; every external receipt reconciled.
- Set explicit availability, recovery point and recovery time objectives. An illustrative starting discussion is 99.9% monthly service availability, RPO at most 5 minutes and RTO at most 30 minutes; these require budget, architecture and demonstrated recovery evidence.
- Track database connection saturation, locks, slow queries, event-loop delay, memory, CPU, storage/IOPS, queue age, dead-letter jobs and provider failures. Alert on business discrepancies as well as infrastructure errors.

## Decision for Cake Guru

For two shops and a central kitchen, keep the business logic together and implement the required cashier/production workflows inside a modular monolith. First establish measured capacity and correct financial transitions. Prefer the central PostgreSQL plus worker design if uninterrupted multi-outlet operation, concurrent cashier settlement and future expansion are committed requirements. Retaining SQLite for a small pilot is reasonable only with demonstrated load headroom, recovery procedures and acceptance of one-host constraints.

Do not purchase a larger server or introduce microservices as a substitute for removing blocking work and proving concurrency correctness. Scale in stages against measured constraints, and treat checkout correctness, availability and operational recovery as release conditions alongside throughput.

## Related reports and technical sources

- docs/enterprise-readiness-audit.md — security, financial correctness and recovery findings.
- docs/workflow-comparison-report.md — proposed biller/cashier, icing and production workflow changes.
- [SQLite WAL documentation](https://www.sqlite.org/wal.html) — writer concurrency and same-host limitations.
- [Node.js blocking/non-blocking guidance](https://nodejs.org/learn/asynchronous-work/overview-of-blocking-vs-non-blocking) — event-loop implications of synchronous work.

Technical platform behavior was checked against primary documentation; the target architecture and migration priorities are recommendations inferred from this application's source and proposed operating workflow.
