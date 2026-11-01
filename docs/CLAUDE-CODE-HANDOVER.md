# Cake Guru POS — development handover to Claude Code

Prepared: 31 October 2026, Asia/Kolkata. Some workstation evidence uses UTC dates of 30 October.

## Read this first

The user wants to continue development in Claude Code. **Preserve the original Claude-built dashboard and its existing records.** The user rejected the appearance of the separately built workflow UI at port 3100. The immediate task is to finish and verify the integration of the newer workflows into the original dashboard, then implement the approved small-bakery production/purchasing expansion.

This repository contains useful working software, but it is **not a completed enterprise release, a fully migrated application, or a multi-tenant SaaS product**. Do not say that every sprint is complete. Separate shipped code, executed checks, unverified integration and planned features in every status report.

No further implementation or launch was performed after the user requested this handover. An already-running regression test was collected to record its result.

## Workspace and preservation

- Workspace: `C:\Users\Admin\Documents\Cake guru\POS app`.
- Windows, PowerShell, Node ES modules; Express, built-in `node:sqlite`, PostgreSQL via `pg`, PDFKit. No frontend build step.
- Original data: `data/cakeguru.db`; original uploaded files: `data/uploads/`.
- Workflow data: local PostgreSQL database `cakeguru_dev`, application schema `cg_next`.
- SQLite and PostgreSQL remain separate sources of records. No live catalogue, stock, customer, staff or history cutover has been completed.
- A consistent pre-integration SQLite backup exists: `data/backups/before-dashboard-integration-2026-10-30T18-42-16.099Z.sqlite` (647,168 bytes at handover).
- `scripts/backup-before-integration.mjs` creates a consistent SQLite backup with the SQLite backup API, without importing the original application.
- Git currently has no tracked project baseline/commit history: project paths show as untracked. Do not use reset/clean/discard as a recovery strategy. Preserve the whole workspace, ignored data, PostgreSQL volume and relevant keys separately before major changes; then establish a reviewed baseline commit excluding secrets.
- Never delete `data/cakeguru.db`, run `docker compose down -v`, recreate owner credentials, or run a production migration merely to get a demo working.

## Confirmed business rules

These are requirements from the user, not suggestions to reconsider silently.

### Organisation and roles

1. One Head Office (HO) contains user-created outlets and central kitchens. No hardcoded outlet count/names.
2. First go-live must guide the Admin to enter outlet details; staff logins are created under outlets afterward. The original dashboard must remain recognisable.
3. Staff use individual logins and location-scoped permissions. Admin manages configuration and access and cannot operate POS or collect money.
4. Sales Executive is the Biller. Only a user with active Cashier permission collects any payment, including advances and final balances.
5. One person may have both Biller and Cashier permissions for an outlet, permanently or for a specified shift. They may collect their own bill when explicitly authorised. Expiry/revocation must be server-enforced and audited; never share credentials or grant Finance implicitly.
6. Finance alone handles refunds and cancellation of issued/unpaid documents. Unpaid invoices persist at end of day.

### Ordinary counter sale

1. Biller takes the order and issues the invoice **before payment**.
2. Cashier sees branch-scoped pending invoice tiles from multiple billers and locates a bill by its printed number.
3. Cashier confirms payment mode(s), collects the balance and saves. Fully paid tiles disappear; unpaid bills remain visible.
4. Cashier cannot cancel/refund a bill. Finance handles those exceptions.

### Custom cake

1. Biller captures the complete order and agreed advance. Screen shows a **minimum of 25%** of the estimate.
2. Save Quote generates a unique, sequential advance-estimate document. It is explicitly an **advance receipt / estimate**, without GST calculation details, and states the final bill depends on the finished weight at handover.
3. Printing this document is not proof of payment. Customer takes it to Cashier; Cashier collects and saves the actual advance.
4. Only after collection should an opted-in customer receive the complete order form and advance details through WhatsApp. Printed service remains available without optional messaging consent.
5. Icing team has a separate restricted date-based order queue. Completion returns the order to the sales/outlet workflow. POS staff do not get the icing team's private workspace.
6. Outlet confirms physical arrival. At handover Biller opens the order, enters actual finished weight and issues the final invoice; fixed-price addons remain fixed.
7. Cashier collects the remaining balance. Handover requires reconciled payment. Excess advance/spoilage/refund cases go to Finance; do not assume refunds are impossible because the advance is 25%.

### Production and purchasing

- User approved a simplified bakery workflow rather than reproducing every Rezol screen.
- Six target work areas: **Ingredients, Purchases, Recipes, Production, Dispatch/Receipt, Stock Checks & Wastage**.
- The full workspace is available **only to Purchase Manager and Production Manager logins**, within assigned locations. Admin assigns these roles but does not thereby get their operational data.
- Purchase Manager owns ingredient/supplier purchasing and receipt workflows. Production Manager owns recipe/production/dispatch workflows. Both manager roles can be assigned to the same individual if needed; detailed commercial-data permissions still need implementing.
- Supervisor keeps a separate limited outlet receipt/cake-arrival/wastage screen. Biller/Cashier see finished-item availability only. Icing keeps its cake queue. Finance keeps its separate money workflow.
- Enter production, print labels, dispatch, physically accept at outlet, update stock, consume finished stock on sale, record/print wastage and acknowledge it at the supplying kitchen.
- Prefer one supplier purchase-and-receipt form; avoid compulsory multi-stage PO/GRN approvals, elaborate departments, unlimited recipe nesting or multiple monthly/audit closing systems.
- The approved detailed plan is `docs/small-bakery-production-sprint-plan.md`; it is a backlog, not evidence all features are delivered.

### Scope decisions

- Develop locally now; cloud provider, budget and provisioning are deferred by the user. Future commercial cloud/SaaS readiness remains a separate release requirement.
- Image upload/decoding work is explicitly excluded. Do not restart image dependency installation or claim it blocks all remaining work.
- DPDP privacy readiness is required, but code/tests do not constitute legal compliance certification.

## Current architecture

```text
Browser → intended integrated host :3100
           ├─ /dashboard → ORIGINAL public/dashboard.html + app.js + app.css
           ├─ original management/history APIs → server/index.js → SQLite
           └─ /workflows/* → server/next/app.js → PostgreSQL
                  └─ embedded workflow screens in original dashboard navigation

Separate workflow worker → durable notification/export/provider jobs → PostgreSQL
Original standalone application remains available through npm start on :3000
```

The integrated host imports the original Express application without calling its listener or its scheduled report/WhatsApp jobs. This is an incremental integration, not a completed backend consolidation. Original financial dashboards and workflow totals are explicitly separate; blindly adding them would create misleading figures or duplicates.

One authenticated PostgreSQL bootstrap account with login `owner` may be linked to exactly one active original Admin. The integration stores a source identity in SQLite settings and an audited mapping in PostgreSQL. Missing/ambiguous mappings return an error rather than selecting arbitrary staff. Other workflow staff get a workflow-only dashboard profile and do not inherit original management access. Original email/mobile dashboard accounts retain their legacy login path and do not automatically acquire workflow roles.

## Code map

| Area | Main files |
|---|---|
| Original dashboard and full legacy features | `public/dashboard.html`, `public/app.js`, `public/app.css`, `server/index.js`, `server/db.js` |
| Integrated application | `server/integrated/app.js`, `server/integrated/start.js` |
| Dashboard navigation and embedded screens | `public/dashboard-workflows.js`, `public/dashboard-workflows.css`, `public/next/embed.css` |
| Workflow HTTP/auth | `server/next/app.js`, `security.js`, `mfa.js`, `database.js` |
| Orders, money, role grants | `server/next/service.js`, `money.js`, `operations.js` |
| Ingredients, recipes and logistics | `server/next/manufacturing.js`, `lots.js`, `logistics.js` |
| Privacy | `server/next/privacy.js`, `privacy-lifecycle.js` |
| Documents/providers/jobs | `server/next/order-document.js`, `payments.js`, `messaging.js`, `exports.js`, `jobs.js`, `worker.js` |
| Workflow frontend | `public/next/index.html`, `app.js`, `style.css` |
| Per-request state | `server/platform/context.js` |
| Database changes | `db/migrations/001_workflow.sql` through `015_dashboard_roles.sql` |
| Tests | `tests/context.test.js`, `money.test.js`, `mfa.test.js`, `workflow.integration.test.js` |
| Existing synthetic UI tests | `scripts/next-browser.mjs` |
| New, unexecuted integrated UI test | `scripts/integrated-browser.mjs` |
| Import rehearsal, not live migration | `server/next/legacy-import.js`, `scripts/next-import-rehearsal.mjs` |
| Source syntax checker | `scripts/check-source.mjs` |

## Latest integration changes — unfinished and unverified

These changes exist in the working tree. They are not a tested running release.

1. `server/index.js` now exports the Express app and `startLegacyServer()`, with direct-execution detection. Legacy global outlet/approver/counter variables were replaced with AsyncLocalStorage request context. The standalone listener starts its original schedules; importing it into the integrated host does not start them. Importing `server/db.js` still runs original schema/seed initialisation, so isolate `DB_PATH` **before dynamic import in tests**.
2. New `server/integrated/*` serves the actual original dashboard and mounts workflows under `/workflows`. Current `npm run dev:next` and new `npm run start:integrated` point to this host. `npm start` still starts the original standalone app.
3. Original `public/app.js` conditionally imports workflow navigation only when the integrated host adds `data-workflows="true"`. Standalone original behaviour is intended to remain available. New workflows open in same-origin iframes themed with original CSS.
4. Original Home retains greeting, four KPI cards, alerts, seven-day graph and outlet table; an extra workflow summary is appended. Real browser rendering of this integration has **not** been verified.
5. Owner identity bridging, workflow-only employee profiles, current-order office overview, staff/access/catalogue/outlet/security navigation were added.
6. Integrated host blocks original `/api/inv/*`, legacy uploaded images, and mutation paths for original orders/cakes/payments. Earlier orders are intended as read-only in this host. Some original UI actions may still present buttons that are now rejected: audit and reconcile those screens rather than claiming full legacy feature parity.
7. Service worker bypasses private/dynamic workflow paths and ignores no-store/private responses. Verify upgrade from an existing browser cache, not only a clean context.
8. Migration 015 adds manager role values and dashboard identity mappings. Code now expects schema version 15. It was exercised by the disposable regression schema, but **not applied to the persistent local `cg_next` database during this work**.
9. Integrated mode sets `restrictProduction:true`. Generic legacy `production` role no longer opens the integrated production workspace. Purchase Manager can create/receive ingredients; Production Manager can save recipes/post production/dispatch. Original raw-material routes are blocked; finished-product views filter raw ingredients. These newer restrictions are not yet covered by executed integration/browser tests.
10. Standalone `createApp()` defaults `restrictProduction:false` to retain baseline behaviour/tests. Do not deploy its standalone entry point as a substitute for verifying integrated restrictions. Basic role aliases do not prove access across every export, audit, cached response, download and guessed URL.
11. Admin recipe authoring was hidden in restricted mode; a basic recipe editor was added to Production Manager; purchasing has a basic ingredient/receipt screen. These are **not** the complete purchase, costing, conversion or stock-count modules in the approved plan.
12. A syntax error introduced during editing of `public/next/app.js` was corrected before handover. Full source-check result is recorded separately below; syntax success does not prove UI behaviour.

### Known immediate issues for the next developer

- **Fix the new test selector first:** `scripts/integrated-browser.mjs` targets `#dash-login ...`, but the actual original dashboard login form is `#dl-form`. The attempted correction/browser command was declined before execution, so the file still contains the wrong selector. Change it to `#dl-form button[type=submit]` before running.
- The new synthetic integrated browser script has never run. Its role, iframe, identity mapping and original-dashboard assertions may uncover further defects.
- Integrated first-login onboarding currently reaches the workflow HO setup via workflow navigation/iframe. Verify and finish the user's required immediate outlet-details prompt within the original dashboard; do not mark that UX accepted yet.
- Identity bridging does not migrate or unify staff/outlets/products. Original Staff/Products/Outlets and workflow Roles/Catalogue/Outlets are separate. Clearly label boundaries; plan reviewed mapping and cutover so operators do not maintain two live masters forever.
- No reviewed live catalogue import action has been added to the integrated dashboard. A successful disposable import rehearsal is not a usable live product migration.
- Native legacy account login fallback, original account/security controls and the `owner` mapping need end-to-end verification; original and workflow password stores remain different.
- Audit every original write path that could collect money or change stock through wholesale, gifts, wallet, drawer, tabs, shop/portal or other routes. New guards cover named order/payment routes, **not proof of exhaustive enforcement**. Keep this a local development build until the boundary is resolved.
- Manager restrictions are partial: review cross-location visibility of ingredient masters/recipes, Purchase Manager versus Production Manager commercial fields, exports, audit payloads, idempotency response replay and concurrent revocation. The broad product listing currently treats both managers as financial viewers; detailed supplier-cost segregation is unfinished.
- Source runtime is not known to be listening on port 3100 at handover. The user's open browser URL is not evidence of which code is running. Restart the correct entry point after migration, then inspect the actual page.

## Executed checks and their limits

| Evidence | Result | Limit |
|---|---|---|
| Latest `npm test` collected during handover | **38 passed, 0 failed, 0 skipped**, exit 0; about 12.6 seconds | Core standalone workflow/context/security tests, not integrated dashboard acceptance |
| Latest `npm run check` | **56 JavaScript modules passed**, exit 0 | Parsing only; no runtime proof |
| Previously recorded workflow browser run | 10 workflows passed | Separate standalone UI, synthetic accounts; predates new integration |
| Previous local load run | 100 invoices/receipts, 8 concurrent flows, amounts reconciled | Synthetic untracked product, not SaaS/mixed/soak capacity proof |
| Previous local recovery run | 47 tables matched count/digest | Same-host logical restore, not clean-host/cloud/key recovery |
| Previous legacy import rehearsal | 561 active products out of 804; 3 outlets; small financial history reconciled | Disposable schema; 243 inactive/unmapped stock rows need review; not live migration |
| New integrated browser run | **Not executed** | Local browser execution permission request was declined; no pass evidence exists |

Historical machine-readable evidence: `docs/local-browser-evidence.json`, `local-load-evidence.json`, `local-recovery-evidence.json`, `local-import-evidence.json`. Check their timestamps and scope. `docs/integrated-dashboard-evidence.json` is an intended output of the new script; do not assume it exists or passed.

The local PostgreSQL container was confirmed running when `docker compose ... up -d` completed during this work. No provider account was connected and no real customer payment/message/physical print was performed.

## Run locally

Prerequisites: recent Node with `node:sqlite` (Node 24 is the CI target), installed npm dependencies, Docker Desktop Linux containers. Local database port is loopback-only 55432; the Compose password is development-only and is not a cloud secret.

```powershell
# From the workspace. Install dependencies if required; do not replace user data.
npm ci
docker compose -f deploy/compose.local.yml up -d --wait

# Back up first. This applies pending migrations to the configured workflow schema.
npm run db:migrate

# Intended unified dashboard host:
npm run start:integrated
# Equivalent: npm run dev:next
```

Open `http://127.0.0.1:3100/dashboard`. The host root redirects there. First verify original dashboard HTML/CSS are loaded and the original dashboard renders after login.

```powershell
# Separate terminal, when background work is required:
npm run worker:next

# Original standalone application (different entry point and policies):
npm start
# http://127.0.0.1:3000/dashboard
```

Do not run `owner:bootstrap` against the existing local database to reset credentials. Its current generated owner details are in ignored `data/next-owner-login.txt`; read locally when needed and never copy passwords into source, this document, logs or screenshots. Do not assume a common staff password. Existing original accounts have their own credentials.

`DATABASE_URL`, `CG_SCHEMA`, `DB_PATH`, `NEXT_HOST`, `NEXT_PORT` select databases and runtime. Scripts read process environment; they do **not automatically load `.env`**. Review `.env.example` for configuration names. Provider flags stay false. Local MFA key defaults to ignored `data/next-mfa.key`; production requires a separate securely managed `MFA_ENCRYPTION_KEY`. Preserve keys separately from dumps for recovery.

### Verification commands

```powershell
npm run check
npm test

# Existing standalone synthetic browser coverage:
$env:PLAYWRIGHT_MODULE = 'C:\Users\Admin\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\node_modules\playwright\index.mjs'
$env:BROWSER_CHANNEL = 'msedge'
npm run test:browser

# AFTER fixing the login selector described above:
node scripts/integrated-browser.mjs
```

The integrated browser script sets a fresh `DB_PATH` before dynamically importing the original server and uses a random PostgreSQL schema. It should never open the shop SQLite database. Its synthetic files/screenshots remain under ignored `test-results/integrated/`. On another machine supply an installed Playwright module path; the hardcoded fallback is machine-specific.

Run load/recovery/import checks only when their assumptions are relevant: `npm run test:load`, `npm run test:recovery`, `npm run test:import`. Inspect targets first. Import is a rehearsal; recovery creates a scratch database and needs suitable local permissions. Do not run recovery against production or overwrite previous evidence without noting the new execution scope.

## Recommended next implementation sequence

### H1 — finish original-dashboard integration before feature expansion

1. Preserve databases/keys and establish source baseline. Read actual files; no reliable pre-change Git diff exists.
2. Fix the integrated browser test selector; run it in isolation. Fix genuine integration defects it reveals.
3. Verify original Admin Home, original products/customers/history/settings, iframe assets/CSP, session expiry/logout, MFA and cache upgrades. Do not replace the dashboard with another redesign.
4. Finish initial outlet onboarding within the original shell. Verify arbitrary outlets/kitchens and scoped staff creation.
5. Complete the full permission matrix, including direct APIs and original financial/stock mutation escape routes. Verify Admin and generic Production cannot open restricted production data.
6. Reconcile original screen actions with read-only legacy order history and workflow transactions. Remove misleading buttons/links with clear historical labels.
7. Produce actual screenshots and a short acceptance checklist; only then label the dashboard integration verified.

Acceptance: one visible original dashboard, functioning role-specific workflow screens, no second login for linked workflow users, original data unchanged apart from reviewed metadata, and negative access tests passing. This does not itself mean migration/parity is complete.

### H2 — reviewed data and identity cutover

Build from the read-only import rehearsal. Define outlet/product/staff identity mappings, active catalogue/rate/unit/tax translation, opening stock lot provenance, duplicate protection, historical financial archive and required customer/module relationships. Never import marketing consent or credentials as if equivalent. Reconcile quantities/amounts, inspect the unmapped/inactive rows and test rollback before an approved cutover. Use one authoritative live master per domain after cutover; avoid two unsynchronised stock/payment systems.

### P0–P6 — approved bakery production expansion

Use the detailed plan in `docs/small-bakery-production-sprint-plan.md`. Its original estimate was about 32 working days and is not a new delivery commitment.

| Sprint | Work remaining |
|---|---|
| P0 | Confirm sample units, pack conversions, purchase bills, yields, stock-count rules and migration fixtures |
| P1 | Finish and prove manager-only access across UI/API/export/print/audit/cache; preserve narrow outlet tasks |
| P2 | Ingredient categories, units/packs/conversion snapshots, supplier master, expiry/low-stock views |
| P3 | One-screen multi-line purchase/receipt, costing/valuation trail, duplicate detection, supplier returns and corrections; PO optional |
| P4 | Recipe browse/copy/version/yield/cost, one-level preparations, demand planning, actual production/consumption and cake linkage |
| P5 | Simplified dispatch/partial receipt, returns, discrepancies, physical counts, reasoned adjustments and wastage |
| P6 | Relevant reports, opening balances, regression/security checks, operator UAT, training and release review |

Existing ingredient/recipe/dispatch primitives are a starting point, not a reason to mark these full sprints done. Do not deduct ingredients again on quote creation, icing completion or final-weight invoicing after production already consumed them.

### H3 — parity, finance, privacy and release gates

- Review required original features one by one: bundles, cake pricing/options, wholesale/standing orders, shop/portal, loyalty, KOT/tables, time clock, reports and day-end. Keeping a legacy screen visible does not migrate it or make its new workflow semantics correct.
- Obtain accountant-approved numbering, rounding/tax, advance estimate wording, invoice/credit-note, excess-advance and spoilage refund fixtures. Current Finance refund recording is manual bookkeeping, not a real gateway disbursement.
- Providers have adapters and synthetic tests only. Finish account-connected sandbox acceptance and printer/label testing before real transactions. Keep external sending disabled until explicitly configured/authorised.
- Review DPDP with current official law and a qualified reviewer before launch. Existing `docs/dpdp-compliance-review.md` contains dated research and explicitly incomplete consolidated-source checks; this handover does not refresh or certify its legal claims. Complete lawful-purpose/notices, staff/child/recipient handling, processor contracts, rights/grievances, retention/holds, incident procedures and recovery suppression across both stores.
- Before commercial multi-bakery hosting: real tenant isolation for every record/job/file/export/backup/request, managed database/secrets/TLS, restricted runtime roles, monitoring/alerts, recovery objectives and drills, mixed-load/soak and independent security review. Do not mistake the singleton HO schema for tenant isolation.

## Existing documents and precedence

Read these after this handover, checking their dates:

1. `docs/sprint-0/confirmed-order-and-onboarding-workflow.md`
2. `docs/sprint-0/cashier-finance-and-local-development.md`
3. `docs/sprint-0/role-combinations-and-shift-access.md`
4. `docs/small-bakery-production-sprint-plan.md`
5. `docs/sprint-execution-status.md`
6. `docs/local-development-runbook.md`
7. `docs/cloud-system-design.md`, `cloud-development-sprint-plan.md`
8. `docs/rezol-production-gap-comparison.md`, `workflow-comparison-report.md`
9. `docs/dpdp-compliance-review.md`, `enterprise-readiness-audit.md`, `scalable-system-architecture-report.md`

**Documentation drift:** README/runbook/status still largely describe the earlier separate port-3100 application, migration 14 and the manager expansion as wholly unstarted. Current code points `dev:next` to the unverified integrated host and expects migration 15. This handover records that newer state. Update those documents after verification; do not use older claims to override current user requirements.

## Suggested first prompt for Claude Code

> Read docs/CLAUDE-CODE-HANDOVER.md and inspect the workspace before changing anything. Preserve my original Claude-built dashboard and existing SQLite/PostgreSQL records. First finish and verify the partially implemented original-dashboard integration, using isolated synthetic tests and the documented known issues. Do not redesign the dashboard, delete data, enable external providers, restart image-decoding work or provision cloud infrastructure. After integration, implement the approved small-bakery production/purchasing plan with Purchase Manager and Production Manager access only. Report exactly what is tested, unfinished and awaiting business acceptance; do not claim all sprints or enterprise/DPDP readiness are complete without evidence.

## Handover verification note

The latest regression suite passed all 38 tests, and the source syntax check passed all 56 JavaScript modules. The integrated browser command was declined before execution, so its selector correction did not execute either. Persistent migration 015, integrated startup, browser rendering, manager restriction acceptance and live data cutover remain pending. These are the first development tasks, not completed deliverables.

## Update, 31 October 2026 (Claude Code)

Done and checked:
- Backups outside the repo: `..\POS app backups\2026-10-31-baseline\` (SQLite via VACUUM INTO, integrity ok; PostgreSQL `pg_dump -Fc`, 47 tables; uploads; keys). Baseline commit `0352b76`.
- `npm run check` 56 modules, `npm test` 38/38 (unchanged from handover).
- Integrated browser test: selector fixed and **run: 6/6 pass** on synthetic data. It found a real defect, now fixed: the bridge fetched `/api/auth/me` without `x-cg-app: dash`, so the owner was signed straight out.
- Migration 15 applied to the persistent `cg_next` schema.
- Real data: the original database has **two active admins** (Owner and "Purchase manager"), so automatic owner linking refused. The bridge now uses a recorded link first; `npm run link-owner -- <original admin id>` records one (audited). Linked to Owner (id 1). The owner signed in on the integrated host with real data; Home, original screens and all admin workflow screens load with no browser errors.
- Integrated host runs on **port 3110** (`NEXT_PORT`), because an old standalone `server/next/start.js` from 30 Oct still holds 3100.

Still open (unchanged unless noted):
- H1 step 5, server side: the integrated host now **allowlists** original-API writes (configuration and master data only) instead of denylisting orders/payments. Before this, tabs, drawer, day open/close, expenses, gift cards, wallet top-ups, loyalty, wholesale payments/credits/generation, stock, indents, portal/shop ordering, provider test sends and `/razorpay/webhook` all still wrote to SQLite through this host. Only requests with `x-cg-app: dash` reach the original API here (browsers share cookies across ports, so a :3000 till session also worked on this host). `tests/integrated-guard.test.js` parses every write route from `server/index.js` and fails if any money/stock/sending route is allowed; it also exercises 17 refused writes against the live guard and checks that SQLite row counts don't change. `POST /orders/:id/printed` stays allowed so earlier bills can be reprinted.
- H1 step 6: in integrated mode Gift cards, Expenses and Days are hidden (like Inventory); the day-not-closed Home alert is suppressed; order dialogs open read-only with a note (printing and History kept); stock, wallet top-up, wholesale payment/credit/generate and portal-link buttons are removed. Covered by `scripts/integrated-browser.mjs` (now 7 checks, all pass).
- Not covered by this audit: GET routes with side effects (none found by name, not proven), the original standalone app on :3000 (unchanged, still fully transactional by design), and the dashboard's two header-less links (backup download, e-invoice QR image), which already fail on the standalone dashboard too.
- Two masters for outlets and staff: original "Main shop" (GN) vs workflow Thendral Nagar / Gandhi nagar / Production unit; original Staff vs workflow Roles & access. Original Home warns that Main shop's 28 Oct day isn't closed. This is H2.
- Done (owner's decision): "Purchase manager" lost the original Admin role (now time clock only; Owner is the only original admin). The owner created workflow login `purchase`; it holds a `purchase_manager` grant at Production unit (audited). The owner still gets no purchasing/production workspace and `/api/inv/*` returns 403.
- Workflow totals on Home stack vertically (`grid g3` layout): cosmetic.

### Purchasing workflow (31 October 2026, Claude Code)

Shipped (migration 16, `server/next/purchasing.js`, screens in `public/next/app.js`):
- Supplier master (name unique, optional GSTIN checked for format, phone). Purchase Manager or owner adds suppliers.
- Purchase order (`PO/<outlet>/<yyyy-mm>/n`): Purchase Manager only, stock-tracked ingredients only, rate before GST and GST % per line. Starts as *pending*.
- Owner approval: new dashboard item **Purchase approvals** (admin only). Approve, or reject with a reason. Nothing can be received until approved; the person who raises cannot approve (admins cannot raise).
- Goods receipt (`GRN/...`) against an approved PO, with the supplier's bill number and date and an expiry per item. It refuses: more than the approved balance, a billed rate above the approved rate, and the same supplier bill number twice. Stock is added as a dated lot (`purchase:<line>`) with a stock movement. PO becomes *partial* / *received*; the Purchase Manager can short-close the rest or cancel an untouched PO with a reason.
- Purchase return (`PRN/...`) against a goods receipt: reduces stock (that receipt's lot first) and the supplier due. Repeated partial returns add up exactly to the bill line.
- Supplier payment (`SPAY/...`): **Finance at that outlet only** (bank, UPI, cheque, cash, reference required). Never more than the amount due (bills − returns − payments), serialised per supplier and outlet so two clerks can't overpay together.
- Purchase register (date range): bills, GST input, returns, payments by mode, items bought. Every step is audited (`supplier.*`, `purchase.*`).

Executed checks: `tests/purchasing.test.js` (6 checks: approval rules, role locks, idempotent replay, GST arithmetic, over-receipt, price ceiling, duplicate bill, exact partial returns, concurrent overpayment). `npm test` 46/46. `scripts/integrated-browser.mjs` 8/8: Purchase Manager raises a PO through the screen, owner approves in the dashboard, goods are received into stock, Finance's overpayment is refused and the exact payment clears the due. Migration 16 applied to `cg_next` after a backup in `..\POS app backups\2026-10-31-before-purchasing\`.

Not done / for the owner:
- Supplier payments need a **Finance** grant at Production unit (no one has one yet).
- The older one-step "receive ingredients" API (no PO, no bill value) still exists for the production screen in non-restricted mode; the Purchase Manager screen no longer offers it.
- Not yet: the GST split into CGST/SGST/IGST, supplier credit notes, TDS, and opening supplier balances from the original app's purchase module (that's H2 data migration).
- Not verified with real users' sign-ins (synthetic data only).

### H2: one master for outlets and menu (1 November 2026, Claude Code)

Plan and owner decisions: `docs/h2-cutover-plan.md`. Mapping: `scripts/h2-mapping.json`.

Shipped:
- Migration 17. Products get code, category, HSN, active and `legacy_id`. Outlets get `legacy_id`. New `outlet_menu` table (per-outlet "sold here" and own price).
- `server/next/catalogue.js`:
  - owner-only HO edits (`POST /api/products/:id`)
  - outlet overrides (`POST /api/outlet-menu`; blank price returns the item to the HO price)
  - outlet code change (`POST /api/outlets/:id/code`), refused once the outlet has numbered a document
  - `GET /api/menu?outletId=`
  - billing (`quote`) now prices from the outlet menu and refuses items switched off there or off the HO menu; issued bills keep their line prices
- Screens:
  - dashboard item renamed **HO & outlet menu** (HO view: price, GST, HSN, on-menu; outlet view: own price, sold here; add item)
  - billing groups items by category, with a "Find item" box where an exact code selects the item
  - Workflow outlets gets "Change outlet code"
- Importer: `npm run h2:import`.
  - Dry run by default.
  - `--apply <fingerprint>` must match the reviewed snapshot.
  - The original database is read through an explicit column list; no customer details, credentials or GSTIN are read.
  - Duplicates are left out, the bread items are zero-rated, and the shops are set as supplied by PU.
  - Earlier orders and payments go to `legacy_financial_archive`.
  - Products are reconciled per category before commit.
  - Re-runs never duplicate.
- Integrated host: once an `h2:` import exists, writes to the original `/products`, `/bundles`, `/outlets`, `/staff` return 403 `MASTER_MOVED`. The original screens hide their add/save buttons and show a read-only note.

Executed checks:
- `tests/h2.test.js`, 7 checks: dry run writes nothing; wrong fingerprint and non-owner refused; GN/TN/PU and supply; GST 0/5/18 and kg units; duplicates out; archive sums; re-run and changed-source re-run without duplicates; outlet price, switched-off item and HO change in billing; code locks after first invoice; master-write guard.
- `npm test` 53/53.
- Browser test 9/9: owner sets an outlet price in the dashboard, and the biller finds the item by code at that price.
- Rehearsal (`tmp/h2-rehearsal.mjs`) on a VACUUM copy of the live original database in a throwaway schema:
  - 558 items (552 at 5 % incl., 6 bread at 0 %, 93 per kg, HSN 1905 from the shop default)
  - outlets GN/TN/PU, both shops supplied by PU
  - 2 orders and 4 payments archived, ₹3,210 each side
  - a second run made no changes
- Live dry run: no errors or warnings, fingerprint `009df27a…`.
- Backups before migration 17: `..\POS app backups\2026-11-01-before-h2\`, with `cakeguru_dev.pgdump` (restore checked into a scratch database: 56 tables, 2 staff, version 16) and `cakeguru.db`.

Not done:
- **The live apply**, waiting for the owner.
- Burger Bun / Milk Bread / Wheat Bread pairs left in; owner to confirm.
- Cake flavours, add-ons and sizes, customers, wallet and wholesale stay in the original.
- Staff logins and role grants per outlet are set by the owner in Roles & access.
- The :3000 till still bills from the original menu until it is retired on go-live day.
