# Local workflow development runbook

The PostgreSQL workflow application is a separate development workspace. It is **not a replacement release of the existing POS** and does not yet have full feature parity. Existing SQLite data and the legacy app remain separate.

## Requirements and start

Node.js 24 is the CI target (local verification used Node 26.1.0), Docker Desktop with Linux containers, and installed npm dependencies.

```powershell
npm ci
docker compose -f deploy/compose.local.yml up -d --wait
npm run db:migrate
npm run owner:bootstrap
npm run dev:next
```

Run bootstrap only for an empty new workflow database. It generates a random owner password into ignored `data/next-owner-login.txt`, never a fixed demo PIN. If staff already exists it refuses to overwrite credentials. The current local owner has already been bootstrapped; do not repeat that command to reset access.

Open http://127.0.0.1:3100. First sign-in opens HO outlet setup. Create outlets, staff and role assignments. Add products and configure supplying kitchens. Assign Biller and Cashier separately to the same individual when combined access is needed; temporary grants require an explicit end time. Keep Finance separate.

The existing app still uses `npm start` and its original port/database. Do not use the new application for real trading or assume its permissions also modify the legacy app's policies.

## Worker and notifications

```powershell
npm run worker:next
```

The worker builds CSV exports and processes notifications and provider reconciliation. Providers are disabled by default. With the default settings it marks notifications **simulated** and makes no WhatsApp or payment-provider calls. A simulated job is not customer delivery.

Razorpay test-order creation, raw signed callbacks, checkout-signature verification with a server-side payment lookup, durable reconciliation and uncertain-request recovery are implemented. Only a cashier can save the verified collection. An active provider attempt blocks a second manual collection and invoice cancellation. Local development rejects live payment keys. These adapters have synthetic-provider tests, not account-connected sandbox acceptance.

WhatsApp delivery uploads the generated complete order-form PDF and sends it through a reviewed document-header template. Configure its body with exactly two text parameters: document reference and net amount collected. Set an explicitly reviewed `META_GRAPH_VERSION`, template name/language, sender ID, token, app secret and webhook verification token. No template is created or published by this app. Review provider processing/retention terms before enabling it. Direct Meta reference pages were rate-limited during implementation; account-specific template/API compatibility remains an acceptance gate. Provider acceptance and signed delivered/read callbacks are recorded separately. Uncertain sends are never blindly retried. Admin may request a reviewed retry only for an explicit failure while consent remains active.

Never put live provider values in Git, messages or screenshots. `.env.example` lists configuration names; the Node scripts read process environment and do not automatically load `.env` files.

## Tests and evidence

```powershell
npm run check
npm test
npm run test:load
npm run test:recovery
npm run test:import
```

Tests create and remove only random test/load/browser/import schemas. Load defaults to 100 orders and 8 concurrent workflows and writes docs/local-load-evidence.json. It tests a synthetic untracked-product flow, not the full mixed workload. Recovery creates a consistent logical dump of cg_next into ignored data/recovery, restores it to a disposable database, compares table counts/digests, replays the latest erasure tombstones and removes that scratch database. Keep the latest privacy-tombstones manifest independently of older backups during a real restore. The rehearsal does not perform clean-host/cloud recovery.

The import rehearsal reads the legacy SQLite database in a read-only transaction and creates disposable mappings, active product catalogue/stock and an explicitly separate historical financial archive. It reconciles counts/amounts and tests replay. It does not modify the legacy database or execute production cutover; it excludes customer/contact data, staff credentials, marketing consent and notes. Review inactive/unmapped stock and expiry provenance before migration.

`npm run test:browser` requires Playwright and a browser. Set `PLAYWRIGHT_MODULE` to a local Playwright `index.mjs` when using the bundled runtime; `BROWSER_CHANNEL=msedge` uses the existing Edge installation. It creates only synthetic accounts in a disposable schema and leaves screenshots in ignored test-results/browser. No real payment, message or physical printer is used.

Do not run recovery against a production DATABASE_URL. Scripts use the loopback-only Compose database, with a publicly documented development-only password. Cloud secrets/TLS/application database roles need separate deployment configuration before release.

## Implemented development policies

- Prices in integer paise; quantities in thousandths of pricing unit. Weight-based products use grams for kg pricing.
- Inclusive or exclusive catalogue tax calculation, frozen per order line, rounding half-up using integer arithmetic. Inclusive prices preserve the customer total. This is not complete GST/accounting compliance.
- Quote minimum advance is 25%; requested != collected. Order-time rates are frozen for final-weight repricing in this implementation.
- Invoice issue reserves stock; full cashier settlement consumes it. Finance cancellation of a completely uncollected invoice releases its reservation. Issued unpaid invoices are never automatically cancelled.
- Refund recording is manual finance-only bookkeeping; it does not send a refund through a gateway. Spoilage credits reduce the net obligation and never automatically return goods to stock. Excess-advance refunds do not incorrectly credit the invoice. Handover requires an exactly reconciled payment and a positive obligation. Formal GST credit-note/disbursement acceptance remains open.
- Cashier records opening float and counted cash; Finance separately approves or reopens day-end. Submitting a day freezes new financial entries until reopening. Money operations share a day lock while closing takes its exclusive lock, preserving concurrency and a consistent close. Unpaid invoices remain in the queue.
- Prepared cakes require supervisor physical receipt at the shop before handover.
- Production and transfer stock use expiry-first lot allocation (FIFO within equal expiry); expired lots cannot be sold or dispatched. Partial receipt, multi-row dispatch, supervisor discrepancy reporting and separate Finance loss approval are supported. Wastage can consume expired available stock. Opening legacy stock has explicitly unknown batch provenance.
- Optional versioned recipes consume stock-tracked raw ingredients atomically with production and save the consumed recipe version/lot quantities. Ingredient receipts need a supplier reference. Procurement accounting, costing and broad legacy parity remain separate work.
- Admin is barred from operational workflows. Role assignment expiry uses server time and does not depend on a scheduler. Only an active cashier grant permits incoming collection.

These development choices must be reviewed against remaining Sprint 0 decisions before production acceptance. They are not a record that the owner approved every calculation/document policy.

## Account and privacy operations

My password changes the password and revokes all sessions. Admin can disable/enable staff, reset non-admin passwords and sign out devices. Authenticator enrollment uses encrypted secrets and ten hashed, one-use recovery codes. Enrollment secrets/codes are never stored in the command-response cache. Default local encryption key is ignored data/next-mfa.key; production requires an independent MFA_ENCRYPTION_KEY. Back up the encryption key securely and separately from database dumps; losing it prevents authenticator verification. This same-host logical restore is not proof of key recovery on another host.

The Privacy desk handles reviewed versioned notices, opted-in phone capture, withdrawal, verified access/correction cases, legal holds, erasure of eligible optional content, retention previews/batches and incident evidence. Erasure keeps financial records/consent evidence and writes a tombstone for restore suppression. Retention never deletes command deduplication keys. It requires explicitly approved policies and operator review; it is not automatic legal certification. Incident notification actions record external evidence and do not themselves contact regulators or customers.

Order documents are generated in memory and downloaded only through branch-authorized sessions, or uploaded directly to the configured messaging provider. There are no public customer document URLs. Non-English PDFs require a configured licensed Unicode font; generation stops rather than silently corrupting unsupported text. Image uploads/decoding are excluded by the user's instruction.

Admin-only /api/metrics provides process request timing/error buckets, database-pool pressure and job/export/payment-state counts without customer identifiers or raw request URLs. These are basic diagnostics; cloud alerting, independent security review, tenant isolation and production SLOs remain rollout work.

## Configuration and shutdown

Default DATABASE_URL is the isolated localhost Compose database. Override through process environment for a separate development database. CG_SCHEMA selects the workflow schema, default cg_next. NEXT_HOST defaults to loopback, NEXT_PORT to 3100. Production cannot silently fall back to the development database; it requires explicit DATABASE_URL.

Stop API/worker with Ctrl+C. Stop the local database without deleting its volume:

```powershell
docker compose -f deploy/compose.local.yml stop
```

Do not use `down -v` unless intentionally discarding the development database. Data, credentials, .env files, logs and machine-specific inventory are excluded from Git. A Git repository was initialized, but no remote or release has been created.
