# Cake Guru POS — enterprise readiness audit

Date: 28 October 2026

## Verdict

**Not enterprise grade in its current state.** This is a substantial bakery operations application with useful security and accounting controls, but its reliability, payment correctness, security lifecycle and release assurance need further work before enterprise rollout. A controlled pilot is a more appropriate next stage after the high-priority findings are addressed.

Enterprise readiness here means demonstrable transaction correctness, least-privilege access, predictable recovery, measurable capacity and controlled releases. Feature count alone does not establish readiness. SQLite and vanilla JavaScript are not inherently disqualifying; the current operational design and lack of verification are the concerns.

## Scope and limitations

Reviewed README, package configuration, server authentication/authorization, database initialization, selected order/payment/upload paths, backup/restore implementation, service worker and deployment files. Inspected approximately 7,082-line API and 5,892-line staff frontend selectively, not line by line. Ran `node --check` on server/index.js, server/db.js and public/app.js; all passed. No application database was opened or changed, no live payments were attempted, and no production service was modified.

This is a source review, not a penetration test or certification. No automated test suite or CI configuration was found in the inspected workspace, and package.json has no test script. Dependency vulnerability status, deployed configuration, actual scale, printer compatibility, recovery times and end-to-end correctness remain unverified. Findings below distinguish directly visible defects from engineering risks requiring reproduction.

## Strengths to preserve

- Parameterized SQL is used extensively; SQLite enables WAL, foreign keys and a busy timeout. A transaction helper exists.
- Role and fine-grained rights checks, manager approvals, device enrollment, login throttling and optional dashboard MFA are implemented.
- Cookies use HttpOnly and SameSite=Strict, adding Secure over HTTPS. Security headers include CSP and HSTS over HTTPS.
- Razorpay signatures use timing-safe comparison; marking an already-paid payment request is guarded inside a transaction.
- Backup creation uses VACUUM INTO, embeds uploads and checks snapshot integrity.
- Docker runs the app as a non-root user, keeps the app port private behind Caddy and provides a database health probe.
- Operational audit tables, stock movements, opening/closing controls and multi-outlet features provide a useful foundation.

## Prioritized findings

### 1. High — known credentials are automatically provisioned

Evidence: server/db.js:591 and 611–623 seed the owner PIN and additional staff with documented fixed PINs. Initialization is not restricted to an explicit demo mode.

Impact: a fresh deployment starts with known privileged credentials. Trusted-device checks reduce exposure but do not replace secure provisioning, particularly on a trusted local network.

Action: separate demo seeding from production, require a one-time owner setup secret, force credential replacement and prohibit production startup with demo accounts. Test both clean installation and upgrade paths.

### 2. High — external payment receipts can be recorded at the wrong amount

Evidence: server/index.js:3587 onward, markRequestPaid computes the recorded amount as the minimum of the request amount and the remaining order balance. Gateway callbacks pass a payment identifier but not the actual received amount/currency for validation.

Impact: if a customer pays through a previously issued link after staff collect part of the balance, the system can record less than the gateway actually received. A paid gateway event for an already settled or cancelled order can fail without an accounting resolution.

Action: persist every external receipt with gateway ID, actual amount and currency; allocate receipts separately to orders; record excess as unapplied credit or a refund obligation. Enforce unique gateway payment IDs. Test late payments, partial manual collection, cancellation, overpayment and duplicate callbacks.

### 3. High — payment-link creation races and webhook failures need durable handling

Evidence: server/index.js:3746–3776 checks gateway_url, then awaits remote link creation before updating the database. Two overlapping requests can both create links. At 3795–3807 webhook processing exceptions are logged, followed by a successful response.

Impact: customers can receive multiple links for one request; the last database write can replace the first link ID. A processing failure can be acknowledged to the gateway before it has been durably handled. Page-open reconciliation exists but is not a complete recovery mechanism.

Action: use a persisted creation claim and stable idempotency reference; store and deduplicate incoming events durably before acknowledging; run automatic reconciliation and exception alerts. Verify with concurrent requests and injected database/network failures. This race is source-derived, not dynamically reproduced in this audit.

### 4. High — uploaded customer content is publicly retrievable

Evidence: server/index.js:56 serves the upload directory through unauthenticated static middleware, with a 30-day cache lifetime. Photo and voice-note endpoints write into this same directory. The public shop upload path at 4363 validates declared MIME and decoded size, without decoding/re-encoding the image.

Impact: anyone holding a URL can retrieve the file, including after the related order should cease granting access. Random filenames make guessing harder but do not provide authorization. Repeated anonymous uploads also consume persistent storage.

Action: distinguish public catalog assets from private order files; authorize private reads or use short-lived signed URLs, private cache controls, retention/deletion rules, image decoding and size/dimension checks, storage quotas and orphan cleanup.

### 5. High — release assurance is insufficient for financial operations

Evidence: no test script in package.json, no test suite or CI found in the inspected tree. Syntax checks passed but do not establish business correctness.

Action: introduce tests for checkout, refunds, tax rounding, discounts, wallets, stock, expiry, EOD approval, outlet isolation and portal permissions. Add duplicate-request and failure-injection tests. Require CI tests, dependency/secret scanning and migration/restore checks before release. Confirm real printers and gateway sandbox flows in staging.

### 6. High — single-host recovery and availability are not demonstrated

Evidence: deployment uses one app and one SQLite volume; backup copies are optional. server/backup.js performs synchronous database and file operations in the serving process. Restore writes photos before replacing the database and does not perform a pre-restore integrity check equivalent to backup creation.

Impact: a host or disk outage interrupts every outlet using it. Large backups can stall requests. An interrupted restore can leave mismatched database and photo state. Backups on the same host do not address host loss.

Action: define recovery point/time targets, encrypted offsite backups, immutable retention and scheduled clean-host restore drills. Stage and verify both database and files before switching them into service. Move costly backup work out of the request-serving process. Design failover and store outage procedures against business requirements.

### 7. Medium-high — secrets and credential recovery exposure

Evidence: integration secrets are stored in settings; pinKey at server/db.js:517 uses a fast HMAC with a secret stored in that same database. PIN lookup accepts that key directly. Backups include the database.

Impact: a copied database exposes integration credentials and enables rapid enumeration of short PINs using the included secret. Hiding secret fields in the settings response is useful but does not protect stored copies.

Action: move integration secrets and the PIN lookup pepper to independently managed secret storage; add slow credential verification, rotation and encrypted backup access controls. Avoid keeping recoverable secrets with their encryption keys.

### 8. Medium-high — permission mapping needs explicit route coverage

Evidence: server/index.js:285–334 uses path-pattern permission mapping and defaults unmatched GET routes to any signed-in staff, with additional role filtering. Several object lookups use IDs alone, e.g. drawer session retrieval at 6594.

Impact: future routes can inherit broader access than intended. Outlet scoping may represent a navigation preference rather than an enforced security boundary. Whether cross-outlet visibility is a defect depends on the intended policy.

Action: define an actor/action/object/outlet permission matrix; require explicit route policies and default denial. Test every object route using another outlet's IDs, with each staff role and portal account. Do not assume outlet isolation without those tests.

### 9. Medium — request context lives in process globals

Evidence: server/index.js:274–278 and 339–352 maintain approver, outletCtx and counterCtx globally and overwrite them per API request.

Impact: synchronous handlers currently limit interleaving, but asynchronous continuations and background work make this design fragile. This audit does not claim a proven cross-request data leak.

Action: pass explicit context to services or use AsyncLocalStorage; give background jobs their own explicit outlet and actor. Test concurrent operations across outlets before further asynchronous refactoring.

### 10. Medium — financial representation and validation require stronger guarantees

Evidence: monetary database columns use REAL; round2 uses JavaScript Number and coerces invalid numeric input to zero. Validation is implemented manually across routes.

Action: represent money in integer minor units or an exact decimal model; document rounding by line, tax and invoice. Apply strict request schemas, finite-number checks and bounds. Verify tax/refund totals and ledger reconciliation using boundary cases. REAL alone is a precision risk, not evidence that every current total is wrong.

### 11. Medium — observability and operational lifecycle are basic

Evidence: logging is primarily console output; /healthz runs SELECT 1. Rate-limit state is in memory; schedules run in process. Error wrapper at server/index.js:73–76 returns unexpected exception messages to callers.

Action: add structured logs and request IDs, redact sensitive data, return generic unexpected errors, centralize audit/security events and alert on backup failures, queue delays, payment mismatches, disk use and elevated errors. Separate liveness/readiness, add graceful shutdown and durable job retry state. Enforce absolute session lifetimes alongside the current idle expiration.

### 12. Medium — maintainability and upgrade safety constrain growth

Evidence: the API and UI are large single files; schema changes execute during module startup. The service worker provides an offline shell, not offline transactions.

Action: split authentication, orders, inventory, payments and reporting into modules with clear contracts; introduce versioned migrations, staging upgrades, release manifests and rollback procedures. Benchmark realistic historical data and concurrent tills before selecting a database migration. For distributed/high-availability deployments, evaluate PostgreSQL plus durable job workers. Define outage behavior explicitly; installability does not mean offline selling.

## Recommended implementation sequence

1. **Before public/customer rollout:** fix default provisioning, payment receipt accounting, link concurrency, durable webhook handling, private uploads and generic error responses. Establish offsite backup and prove a restore. Add regression tests for these fixes.
2. **Before multi-outlet production expansion:** complete the permission matrix and outlet tests; remove request globals; implement financial reconciliation, strict validation, CI, versioned migrations, monitoring and operational runbooks.
3. **Before an enterprise commitment:** agree service and recovery objectives; run peak-load and soak tests, host-loss and restore exercises, independent penetration testing and staged upgrade/rollback rehearsals. Implement the availability architecture required by the measured workload and business objectives.

## Release acceptance evidence

- Clean production install creates no known-password accounts.
- Repeated or concurrent order/payment requests do not duplicate financial effects.
- Every gateway receipt reconciles to recorded allocations, unapplied credit or refund state, including late payments.
- Staff and portal permissions match the approved matrix, including cross-outlet and cross-customer negative tests.
- A clean-host restore recovers database and files within agreed targets; recovery evidence is retained.
- Peak-load tests include reports, backups, uploads and scheduled work while tills are active, meeting agreed latency/error targets.
- CI passes business-critical tests; dependency findings are triaged; independent security findings are resolved or formally accepted.
- Support ownership, incident handling, release rollback and outlet outage procedures are practiced.

No compliance certification, capacity guarantee or enterprise approval should be inferred from this review. The next deliverable should be verified remediation of the high-priority findings, followed by staging acceptance evidence.
