# Finance workspace

**Changed 1 Dec 2026 (R123, R124).** A new workspace starts with zero budgets, no suppliers and the start month the owner chooses. "Paid at once" is a supplier setting and the salary budget line is chosen in Budgets. The October 2026 import tools described further down were Cake Guru's one-time work and are no longer in the product; those sections, and the fixed dates and amounts, are kept only as history of Cake Guru's workspace.

The finance workspace is a module in the existing app and SQLite database. It is available at `/finance`, with a link on the dashboard. `/finance-prototype.html` remains a fictional browser-only demonstration and is not the operational workspace.

## Run the prepared trial

Run `npm run finance:trial` and open `http://localhost:3302/finance` on this computer. The trial keeps its database at `tmp/finance-app/workspace.sqlite`, a persistent copy of the demo. Starting it again reuses that copy. It does not change the live database, reset the demo or start external-message jobs. Do not delete that trial directory if you want to retain the entered records.

The owner sets a new 6–12 digit PIN directly in the setup page on localhost, then signs in and opens Department access. There are no default PINs. Set separate PINs for Finance, Purchase, and each outlet cashier. Do not put PINs into documentation, source, logs or chat. Changing a department PIN signs that department out on all devices. Sessions last eight hours. Failed sign-ins are throttled. Access is checked on the server; salary and cash/bank records are omitted from purchase and cashier responses.

Department identities are shared identities: the audit records the department, not an individual member of that department. Existing POS trusted-device PINs and the general dashboard password sign-in are unchanged.

## Imported masters

The prepared private import contains 80 named suppliers and purchase budgets from the previously supplied supplier workbook. Cash Purchase and Daily Expenses are internal spending buckets and were excluded from vendor masters. Old transactions and outstanding totals were not imported as current balances.

It contains 57 employees from the October 2026 salary register. The source folder is named November, but the register itself is October. Employee codes, names, departments, designations, basic/gross/net references and the source breakdown are retained privately. The source does not identify outlet assignment, so Finance must choose the location. Importing a salary reference does not establish an unpaid salary or prove payment.

Purchase edits vendor names, monthly purchase budgets, credit periods, acceptable unpaid credit limits and confirmed opening dues/maturity dates. Finance adds employees, records monthly salary dues and payments, expenses, other receipts and actual cash/bank balances. The owner reviews new bills before purchase or finance pays them. Every bill's maturity is calculated on the server from its bill date plus the vendor credit days. Changing terms later applies to new bills; existing maturity dates remain recorded.

Supplier opening details lock after transactions. Records start on 1 October 2026, with missing opening amounts and credit terms set to zero. Purchase can correct opening dues before transactions and enter separate unpaid bills for different maturity dates. Zero credit days means immediate maturity; zero credit limit means no acceptable unpaid credit. Existing unconfirmed imports can also be confirmed by Finance, with an audit record.

Staff select a working date and use previous/next to enter each day from 1 October. A submitted zero-sales day is distinct from a missing day. Finance uploads calculated salary dues from Excel (.xls/.xlsx) or CSV under Salaries. Preview checks employee codes, reporting month, location and amounts before confirmation. It updates dues once per employee/month, preserves salary payments and never creates a payment. Assign employee locations or explicitly select an upload default first.

The supplied shop budgets carry forward independently of vendor budgets: electricity 230,000; rent 420,000; salaries 1,200,000; purchases 2,100,000; loan principal 445,000; interest 187,500; other expenses 100,000 rupees monthly. Do not add vendor plans to this shop total.

## Monthly plans, subcategories and snapshot

The Owner's edited October CSV replaces the earlier shop plan from October 2026: 39 individual commitments, six main categories, ₹5,288,420 monthly. The imported view shows main totals, subcategory tabs and individual items with location, frequency, monthly plan and recorded cost. The provided monthly AMC provisions are used directly. Budgets do not create expense bills, salary dues, payments or unpaid balances. Individual vendor plans remain separate from the overall purchases budget.

Owner-directed imports run privately at hosted startup through `FINANCE_BUDGET_IMPORT_B64`, after a database backup. `server/finance-budget-import.js` validates all rows and applies one transaction, records the source hash/month receipt and skips already applied imports. No credentials are included. Subsequent item changes are Finance proposals requiring Owner approval. Existing saved final snapshots are unchanged.

Finance proposes shop-budget changes, and Purchase proposes vendor-budget changes. Only Owner can approve/reject them. Supplied plans form the starting baseline; approved changes take effect from the selected month and carry forward. New-month recorded costs start at zero, unused budget does not accumulate, and unpaid bills keep their original expense month. The monthly owner snapshot is a two-page draft until the Owner finalises it after the completeness/reconciliation checks; saved versions remain unchanged by later corrections.

In Budgets, Finance uses the small **+** beside Rent or another expense heading to add a named subcategory and its location. For example, Rent can contain Gandhi Nagar rent, Production rent and Vengikkal rent. A proposed child allocation goes to Owner for approval. Allocations divide the main approved budget; they do not increase it. Allocations cannot exceed the parent total, including in future approved months. The screen shows any unallocated budget and any older, unassigned costs separately.

In Expenses, main category tabs and their sub-tabs filter the bills, payments and unpaid balances. Choose the bill's location and matching subcategory when entering it. A later payment retains the original child and does not use the new month's cost budget again. Purchase and salary tracking keep their own registers; the subcategory option is for Rent, Electricity, Interest, Other expenses and Loan principal.

## Free cash calculation

For each supplier, settle payments against the oldest maturity dates first, then calculate:

- Matured amount: unpaid amounts whose due date is on or before the balance date.
- Credit excess: outstanding less acceptable credit limit, with a minimum of zero.
- Payment needed now: the greater of matured amount and credit excess. This prevents counting the same obligation twice.

Free cash is actual closing cash plus available bank balance less the sum of each supplier's payment needed now. Supplier advances do not cancel another supplier's required payment. Unmatured bills within their credit limit are excluded. Unpaid salaries are displayed separately and are not subtracted under the owner's chosen definition. This is available liquidity, not a P&L or an accounting cash-flow statement.

Free cash remains unavailable without actual balances and confirmed supplier openings/credit limits. Actual closing balance dates cannot be in the future. A figure before the last day of the month is explicitly a position to date. The app also compares reported opening funds plus receipts minus payments with actual closing funds and shows the unreconciled difference. Drawer banking is a transfer and not counted as an expense. Platform invoice values enter cash only when their settlement is entered as a receipt. Do not enter a receipt already counted in a cashier's UPI/card collection.

## Six months and archive

The active window is the current calendar month plus the five previous months. On 5 November 2026 that starts 1 June 2026. History & archive accepts any reporting month and offers the same table filters, paging and exports, within the department's access.

Archiving is currently a history view in the same database. No transaction is deleted or moved out when it becomes older than six months. This preserves links, balances and audit history and means an old invoice can be found without restoring a backup. A separate archive file is unnecessary for the current volume and is not implemented. If volume later warrants separate storage, keep a searchable index and an in-app retrieval path before moving records.

## Web deployment and backup

Use the existing app on a persistent server volume, set `DB_PATH` to its SQLite database and enable `FINANCE_WORKSPACE_ENABLED=1`. Back up the selected database before enabling the new module on an existing installation. The new tables are created on the first finance request. Serve the application through HTTPS; initial owner setup must be done locally on the server or through an owner-controlled localhost tunnel. A department PIN grants access from any device, so do not publish a plain HTTP endpoint.

The normal server's existing daily database backup includes finance tables and all archive history. Its default backup rotation is independent of transaction retention: pruning old backup files must never delete business records. Configure `BACKUP_DIR` or the existing backup settings to copy snapshots to separate persistent/off-site storage. Keep at least daily recovery snapshots and longer monthly snapshots according to the owner's retention needs. Test restoring a snapshot into a separate database before relying on the hosting setup.

The trial runs local daily snapshots (30 backup files retained) but does not start external-message jobs or send backups off-site. These local snapshots sit under `tmp/finance-app/backups`. The approved multi-site synchronisation plan is not implemented.

## Railway deployment (5 November 2026)

Public entry: https://cake-guru-finance-production.up.railway.app/finance . The owner account was configured locally by the owner and only its protected record was carried to hosting. Department PINs must be configured by the owner in Department access.

- Project: `d5999bd3-26ba-41f2-aefe-ba1e6f197d7d` (Cake Guru Finance).
- Production environment: `930a8947-a52d-4dd8-982b-9e6b543013d9`.
- Service: `6c1b6d10-dd5e-4074-90bd-1aa227bda1e3`.
- Persistent volume: `763f0134-407a-4577-a3d0-25dc5ae1788c`, mounted at `/data`, 500 MB.
- Database: `/data/cakeguru.db`; port 8080; health check `/healthz`; timezone Asia/Kolkata.

`scripts/finance-hosted.mjs` starts the same application and daily database snapshots, without external-message or multi-site jobs. Redeployments reuse the database and never overwrite existing workspace records or department PIN changes. Initial private master data does not include financial transactions.

`scripts/prepare-finance-deploy.mjs` prepares a private Brotli source bundle and protected bootstrap under ignored `tmp/finance-deploy/`. The service uses the official `docker.io/library/node:24-bookworm-slim` image and the generated loader command. Source chunks are stored in `CG_SOURCE_###` variables, protected bootstrap chunks in `FINANCE_SEED_###`. Never print their values, add them to git or expose them as public assets. Upload all chunks with deployment skipped; update count/hash and start command; then reconnect the image to create a fresh deployment with the new settings. Redeploy can reuse an older build's command. Keep the bundle below the host's variable size limits; the original larger bundle failed before initialization.

The current account is a Railway trial (30 days or $5 credit, whichever runs out first). Continued six-month use needs funded hosting. Railway's Backups screen currently requires Pro to create backups or automatic schedules and shows no provider backups. No paid upgrade was purchased. Local daily snapshots on `/data` are enabled, but alone do not protect against losing that volume; separate backup storage and a restoration check must also be completed before relying on the service as the only record.

Public verification: HTTPS `/finance` shows the department sign-in screen, `/healthz` returns 200, `/api/finance-workspace/info` reports owner setup already complete, and an unauthenticated workspace-state request returns 401. The owner still needs to sign in and configure the other departments.

## October credit-summary import

`server/finance-purchase-import.js` validates the owner-confirmed October file and imports the purchase/expense/payment splits atomically. The hosted entry point reads private `FINANCE_PURCHASE_IMPORT_###` payload chunks with their count, after taking a database backup. Source hashes and row keys prevent replay; potential manual duplicates hold the entire batch and produce a receipt. No invoices, categories or supplier credit terms are invented. Source party names and row references remain attached.

Purchase uses **Confirm imported credit terms** to set days and limits for the seven suppliers with unpaid bills. Pending credit bills block a complete free-cash figure. Vendor masters marked **Check supplier name** need review; saving an edited master acknowledges that review. Cash/vegetable purchase buckets appear by source name but are not supplier masters. October general expenses are fully paid bills in the expense register. Central stores is the display label for the existing internal finance location, preserving historical links.

After initial installation, the hosted database retains all department sign-ins and approved budgets. The initial seed chunks and already-applied budget import payload can be cleared from the hosting variables to stay within deployment size limits; set `FINANCE_SEED_COUNT=0`. This does not edit accounts or records in SQLite. A fresh server still requires the private initial seed. Keep unused `CG_SOURCE_###` variables empty when the bundle shrinks.

Verified hosted October import on 5 November 2026, deployment `b4e9ce4f-0823-4afc-959e-14a512d4b9b1`: receipt `77d784b2af8218184c826d688755277e6facde3dcf8668f7e2a887668de25333`, Applied; 319 rows, 289 purchases, 30 expenses, 302 payment entries, 13 new supplier masters and 25 pending-credit bills. Amount ₹2,220,882, cash ₹950,633, bank ₹413,605, unpaid credit ₹856,644. Seven suppliers require credit-term confirmation. Owner requested the South India Trading date query separately pending team enquiry; `output/excel/Cake-Guru-October-Payment-Date-Query.csv` lists it. HTTPS and current client version verified; 170 tests passed. Initial two new deployments failed before startup; clearing the already-used initial seed/budget payload brought the upload below the effective host size limit and the next deployment succeeded.

## Owner-directed imported purchase approval

On 5 November 2026 the owner explicitly requested approval of the imported October purchase bills. `applyOwnerImportApproval` verifies the applied batch identity, 289 bills and ₹2,206,582 total before reviewing only those bills. The hosted startup hook reads a one-time `FINANCE_OWNER_IMPORT_APPROVAL_B64` request after its existing backup step. It retains review timestamps and an audit receipt, ignores retries, and leaves unrelated bills, financial fields, supplier terms and date-query flags unchanged. There is no public bulk-approval endpoint and future purchases still require Owner review.

Verified hosted approval in successful deployment c48c5d69-23c6-43f5-9bbf-b9f0c37c20ea: Applied at 2026-11-05T13:39:42.293Z; approved 289, already reviewed 0, pending in batch 0, amount INR 2206582. One-time approval upload cleared after verification. Required checks passed: 47 modules, 171 tests. No client files changed.

Finance budget session fix: each tab sends its selected department and uses that department's HttpOnly cookie. Legacy sessions work only for the matching department. Finance MD remuneration proposals remain pending Owner approval. Regression includes INR 150000, simultaneous Owner/Finance tabs, forged department refusal and independent sign-out. Required checks: 47 modules and 172 passing tests. Deployed successfully as 94245079-a6a3-46e8-843a-d4a14a226cd6. Isolated UI preview was attempted but the browser could not reach the sandbox-local server; no visual walkthrough was completed.

Owner-directed budget retirement (5 November 2026): Laundry - Rooms INR 20000, House Keeping Material INR 20000 and Two Wheeler Maintenance INR 10000 retire from October onward. Original plan rows remain retained; active plans hide retired IDs and reduce totals by INR 50000. Transactions, supplier balances, saved final reports and unrelated budget proposals remain unchanged. Pending proposals for the removed items close with an explicit reason. Hosted startup applies the one-time FINANCE_BUDGET_REMOVAL_B64 request after backup and records a receipt; retries are idempotent. Required checks: 47 modules and 174 tests passed.

Verified Applied in successful deployment 395ca432-89d8-49d1-808d-25c98f2a0f9c at 2026-11-05T15:14:44.514Z: three items removed, reduction INR 50000, before INR 5246460, after INR 5196460, 36 remaining items. Receipt 535776da1668bc56be6a1fd0daa026f6e7b2f5941973ae370ed43bde9a218738. HTTPS health and current budget client verified. Consumed request cleared without redeploying.

R94 budget removal requests: Finance can request retirement of imported expense commitments, legacy shop budgets, subcategory allocations and vendor allocations. Purchase can request vendor allocation retirement. Each request has reason and effective month, uses budgetRemoveRequest, and remains Pending until Owner budgetDecision approval. Approved removals hide budget rows and zero allocations from their effective month onward without deleting masters, actual costs, unpaid balances or saved snapshots. Removed items cannot be changed back through ordinary amount proposals; conflicting future pending requests are rejected. Removal labels/reasons stay readable in request history. Server permission and revision checks apply. Required checks passed: 47 modules, 176 tests.

R94 deployed successfully as 141c5eab-218e-4748-bfb7-ff3780dbc14a. HTTPS health and client SHA verified; service worker cg-v64-budget-removal-requests is current. No budget removal was automatically submitted or applied by this feature deployment.

R76/R94 follow-up: permanent budget-removal requests now use a 28px circular minus button, retaining Owner approval and financial history. Shared tables toggle ascending/descending via headings or adjacent arrow buttons. Sorting handles rupees, percentages, natural names and dates, keeps blanks last, sorts all rows before paging, preserves groups/detail rows and export order, and resets to page one. Required checks: 47 modules, 178 tests passed. Visual browser verification stopped when Computer Use could not confidently identify the Windows browser URL; no further UI actions were attempted.

Verified successful deployment 7c637907-10e5-448f-805e-09f67ddbb7a5. HTTPS health is 200; served finance client, tables.js, minus-button CSS and service worker match local SHA256. Browser visual verification was blocked by Computer Use URL identification; automated checks and deployment verification passed.

Owner vendor-budget visibility fix: the Purchases & suppliers drill-down now places the full vendor comparison directly beneath its overall ceiling instead of showing only the placeholder commitment. Owner, Finance and Purchase use vendorBudgetRows for approved allocations, all pending proposals with effective months, recorded purchases, remaining amounts and usage percentages. Owner decisions are available inline. The display fix does not alter budget values or requests. Confirmed the old Owner page still contained 93 vendor rows and was on page 9 of 10 with cached older markup. Required checks: 47 modules, 179 passing tests.

Deployment 706e8ffb-65a6-437e-944e-b7cb6b62d35b succeeded; HTTPS health/client model hashes verified. Read and reloaded the Owner workspace in the existing Edge tab and opened Budgets > Purchases & suppliers. Live UI confirms 87 active vendor allocations totalling INR 2683640 and 0 pending requests; the overall purchase ceiling remains INR 2200000. Approved removals are excluded from the active list; no budget values were changed by this fix. Current full monthly plan remains INR 5196460. Live Owner/Purchase comparison and page-one vendor values are visible. Owner tab left on this breakdown.

R95 purchase budget source: the Owner explicitly replaced the fixed INR 2200000 purchase commitment with the sum of approved active vendor allocations from October 2026. A backed-up one-time FINANCE_PURCHASE_BUDGET_BASIS_B64 request enables purchaseBudgetBasis.method=approved-vendors. Shared calculations update the purchase category, legacy comparison, overall monthly total and live owner report once, excluding pending/rejected requests and approved removed allocations. Overall purchase edit/removal requests cannot override the sum; individual vendor changes retain Owner approval. Original imported plans and saved final snapshots remain untouched. Required checks: 47 modules, 181 tests passed.

Verified Applied in successful deployment b76fa29d-5fd1-40d6-bd5c-2bec0ca26cbd at 2026-11-05T16:25:45.385Z. Receipt 6b27343e910829bcc892d44bb2b8222766b2616bc49039163072a503f6d79afe: 87 active vendors, purchase budget INR 2683640, overall monthly budget before INR 5196460 and after INR 5680100. Refreshed the live Owner tab and verified Revision 136, purchase cost INR 2206582, remaining INR 477058 and usage 82.2 percent. Screenshot saved at output/reports/Purchase-Budget-Vendor-Total.png. Consumed one-time request cleared without another deployment.


## Verified release, 23 November 2026

Deployment `f3ac088d-505d-4163-9d44-bdaeceaa7ede` serves `cg-v103-compact-collection-details`. Includes R110 running salary balances and R111 compact new and historical collection views. Google Drive source layout was checked against the latest 22 November sheet. All 218 tests and browser checks passed. Nine public files match local SHA256 hashes. HTTPS health is 200, the Owner remains configured, and unauthenticated workspace access returns 401. No operational transactions were posted for verification.

The earlier deployment `123aed8f-77f8-4aa9-84e9-e7f15e48ca97` reported SUCCESS but still served v99; its completion was not publicly verified. For this release, source chunks were set directly with `skipDeploys:true`, followed by count/hash and empty unused source chunks. The existing image was then reconnected after updating its start command. Do not treat a staged-variable commit or deployment status alone as proof of published code.

Previous source hash: `66acc96135580e7ef4877de9e260ff8e75c635d30dd7dd231b27295d6054865a`, 101 chunks. The loader requires the expected release hash. On the next release update the loader's expected hash as well as the source variables before reconnecting the image. Existing seed, import payload, database, sign-ins and volume configuration must remain intact. Build/update scripts and verification receipts are under ignored `tmp/`; never print source chunks or credentials. No Git commit or push was performed.

## Front-end bulk upload, 29 November 2026

R113 adds Bulk upload in the Finance and Purchase top bar. It accepts normalized CSV/XLSX files, one type at a time, matches existing masters, previews without posting, and saves Ready rows only after a backup and a current-revision/file check. No master, budget, credit rule, approval or balance rule is invented. A source receipt prevents repeat uploads. Purchase bills stay unreviewed; Local Purchase keeps its existing automatic payment. Unknown and possible duplicate rows are held for manual review.

Verified release `cg-v105-bulk-upload`, deployment `fef8374b-aea7-409c-8ce7-9123c4a450c5`, source hash `a3ceaf6fb2b32422cb8c207397abe58547b6d45a3f6940963d00b6dbe24758aa` (101 chunks). Ten public asset hashes, health and sign-in protection verified. All 225 tests and 69-module syntax check passed. The first live expense preview exposed a wrong item-name lookup; nothing was posted for those rows before correction. The corrected preview and imports passed in the browser.

Completed matched front-end imports: 26 purchase bills INR 160912, 61 salary payments INR 857899, 27 supplier payments INR 948208 and three expense bills/payments INR 294310. The payroll recheck used names, role/department details, narration and clear spelling variants; no master was changed. CSV register exports independently reconcile November salary payments INR 931947 (68 rows), purchases INR 861527 (125 rows), supplier payments INR 1199949 and expense payments including principal INR 518544. Twenty-two source-reported cash payments INR 31866 remain blocked until Owner review of the new bills; one bank payment INR 4209 is already recorded. One Jk Foods bill INR 6108 has no source payment split. The second Puratos INR 100000 voucher on 26 November remains held as a possible duplicate. These register totals do not certify that the month is complete. Updated stakeholder questions, narration mappings and pending-payment files are under `output/reports/November-2026-import/`; source analysis, receipts and independent reconciliation are under ignored `tmp/november-finance-intake/`. No commit or push.
