# BakeWise POS: developer handover

Written 3 Nov 2026 for whoever continues this app, including OpenAI Codex. Anything dated, such as the test count and section 11, is a snapshot from that day. Check the current state with `git log` and `npm test`.

If this document and the code disagree on a fact, check the code and correct this document. For what the app *should* do, see section 2.

---

## 1. What this is

A point of sale and back office for a bakery, used for walk-in bills, custom cake orders, a cake kitchen, wholesale, stock, production and reports.

- **Plan:** prove it at the owner's shop, Cake Guru, then sell it to other mid-size bakeries.
- **Product name:** BakeWise. "Cake Guru" still appears in the repo name, package name and some text. "Sunrise Bakes" is the made-up demo bakery.
- **The test for any decision:** would it work for a second bakery? Where bakeries may differ, make it a setting and don't hard-code a shop's name.
- **There are two apps, POS and dashboard, on one codebase, one server and one database, and there will be no rewrite.** Make every change in this codebase. A separate PostgreSQL "workflow" app was built, disliked by the owner and deleted on 1 Nov 2026. Do not bring PostgreSQL into the counter app, and no framework rebuild or separate dashboard host. **Approved on 4 Nov 2026, not built yet:** the same app running on a computer at each site, plus one cloud copy per bakery. Follow `docs/multi-site-sync-plan.md` and R69 to R75 for this, and add no other server. **Chosen on 24 Nov 2026 (R112):** that cloud side uses hosted PostgreSQL; the sites stay on SQLite. The wider goal is in `docs/national-plan.md`.

## 2. Which document to believe

Follow this order when sources conflict:

| Order | Source | How to treat it |
|---|---|---|
| 1 | The owner's latest instruction | Wins. Record it in the rules (section 8) |
| 2 | `docs/business-rules.md` Parts 1 and 2 (R-numbered rules) | The source of truth for behaviour |
| 3 | `tests/rules-1-…` to `tests/rules-4-….test.js`, `tests/till-advances.test.js` | What is enforced today, by rule number |
| 4 | `docs/business-rules.md` Part 5 (decisions log) | Why things are as they are. It is a history, so **older entries are replaced by newer ones and by Part 2** |
| 5 | `README.md`, `docs/manuals/*` | **Partly out of date.** Useful for older features (wholesale, shop, portal, GST). Do not trust them on roles, the bill flow or the cake flow |

Known traps in these documents:

- `README.md` says "Delete that file to start over" about `data/cakeguru.db`. **Never do that** (section 3).
- `README.md` says to reset the demo before every demo. **Do not reset it without the owner's say-so** (section 3).
- `README.md` and the manuals still describe managers approving things and a biller's Hand over step. The current rules give shop approvals to the supervisor and put money with the cashier.
- In the rules, Part 3 row T3 and the 1 Nov log entries describe an invoice at the moment a bill is sent. R3 replaced that: an estimate first, and the invoice only when the cashier collects.
- `R20` to `R24` cover pickup settlement, and `R27` is the current full flow for cakes. Read them together.

## 3. Do not do these

These are the owner's standing rules. They apply even if a task seems to need otherwise.

**Data**
- Never delete `data/cakeguru.db`, run `docker compose down -v`, recreate owner credentials, or run a production migration merely to get a demo working.
- Do not use reset, clean or discard as a recovery strategy. Find the cause.
- Back up the live database before any schema or data change that will run against it.
- Do not run `npm run demo:reset`, `Reset demo.cmd` or `demo-start.mjs --reset` unless the owner asks. The demo holds the owner's own test data.
- Any script that imports `server/db.js` opens the **live** database unless `DB_PATH` is set. Passing a path as an argument does nothing. Test staff were once added to the live database this way and had to be removed by hand.

**Secrets**
- Never copy passwords, PINs or keys into source, documents, logs, screenshots or chat. To point to demo logins, name `data/demo/DEMO-LOGINS.txt`.
- Do not read or print the sign-in files in `data/` (`first-sign-in.txt`, `next-owner-login.txt`, `next-mfa.key`). Do not run `set-login` or `device-code` against the live database. The owner signs in themselves.
- `scripts/sample-bakery.mjs`, `scripts/demo-build.mjs` and `tests/helpers/rules.mjs` contain made-up logins for the made-up bakery and the tests. They are not real accounts. Never use them on the live till, and do not copy them elsewhere.
- Never type passwords into third-party sites.

**Running systems**
- Do not kill or restart the live till. Ask the owner.
- Do not turn on or test real external sending (WhatsApp, Razorpay, email) unless the owner asks for a real connection.

**Git**
- Commit or push only when the owner asks. Do not add `data/` or `.env` files to git.

**Product**
- Do not build labels. R56 and T13 leave them to be decided per client.
- Do not make the kitchen see prices, phone numbers, addresses or guest instructions (R19, R25).
- Do not give the cashier item or price editing, or the biller any way to take money (R2).
- Do not add a typed-in discount (R8).

## 4. Run, test, demo

Needs Node 22.13 or newer, because it uses the built-in `node:sqlite`. CI uses Node 24. The last local test run was on Node 26.1.

```bash
npm install
```

Run these two before calling any change finished. They are safe, because the rule tests make their own temporary database:

```bash
npm run check
```

```bash
npm test
```

Also run `npm run lint` (ESLint, bugs only, R144) and `npm run structure` (file sizes and feature boundaries, R145).

Last result, 20 Dec 2026 (Sprint 6): 251 modules checked, lint clean, structure check passed, **310 tests, 309 pass, 1 skipped** (it needs PostgreSQL), 0 fail. Every report figure on the 3-year test database is the same as before Sprint 6 (R146, `scripts/money-snapshot.mjs`, about 2 to 3 minutes). Run `npm test` on its own: two tests measure time or hold a connection open, and failed once when the other checks ran beside it. CI (`.github/workflows/verify.yml`) runs check, lint, structure, test and `npm audit --audit-level=high`.

**Test coverage, starting figure** (`npm run coverage`, c8, 6 Dec 2026, of the server and shared code the tests load): lines 75.7%, branches 79.4%, functions 81.3%. The report goes to `tmp/coverage/`. The screens in `public/` run only in a browser and are not counted (D16).

20 Nov 2026 training check: 63 modules checked and 210 tests passed. Silent `/finance` role recordings use isolated in-memory example workspaces, never the live or owner demo database. Purchase training is in `outputs/purchase-training/`; Finance, Cashier and Owner recordings are in `outputs/role-training/`. Recording exposed a browser form-field collision: an input named `id` shadows `form.id`. The submit handler now reads the actual HTML id attribute; `tests/finance-form-submit.test.js` covers cashier decisions and outstanding-expense payments. This local correction has not been deployed or committed by the training task.

**Clock-dependent failures can happen.** Some tests and flows depend on today's date and the time of day. Seeded holidays matter too: Diwali closure is 8 Nov 2026, so tests must not pick dates landing on a closure. Check whether a failure comes from the clock before changing code.

| What | Port and URL | Database | Start with |
|---|---|---|---|
| Live till | :3000, `/` and `/dashboard` | `data/cakeguru.db` | Owner only (section 11) |
| Demo (Sunrise Bakes) | :3300, `/` and `/dashboard` | `data/demo/bakewise-demo.sqlite` | `npm run demo` |
| Your own trial | any free port, e.g. :3301 | a copy you made | see below |

`npm start` and `npm run dev` with no `DB_PATH` open the **live** database. Do not use them for development.

**To try a change safely**, copy the demo and run the copy. Copying is safe while the demo is running.

```bash
mkdir -p tmp/trial
```

```bash
node -e "const {DatabaseSync}=require('node:sqlite'); new DatabaseSync('data/demo/bakewise-demo.sqlite').exec(\"VACUUM INTO 'tmp/trial/demo-copy.sqlite'\")"
```

```bash
DB_PATH=tmp/trial/demo-copy.sqlite PORT=3301 node server/index.js
```

In PowerShell, set the variables first: `$env:DB_PATH='tmp/trial/demo-copy.sqlite'; $env:PORT='3301'; node server/index.js`

`tmp/` is ignored by git. VACUUM INTO refuses to overwrite, so delete the old copy first. Uploaded images are not in the copy, so design images and cake photos show broken there. That is expected.

**In a fresh clone there is no `data/` folder**, because it is not in git. `npm run demo` then builds the demo itself and writes `data/demo/DEMO-LOGINS.txt`. Resetting is harmless in a clone like that.

**Browser checks:** there are no browser tests in the repo, and Playwright is not a project dependency. Past walkthroughs used throwaway scripts on a demo copy. If you add browser checks, ask the owner before adding a dependency.

## 5. Code map

| Path | What it holds |
|---|---|
| `server/features/` | R145: one folder per feature, each with a README: `settings`, `outlets`, `staff` (sign-in, rights, time clock), `products`, `stock`, `customers`, `orders` (`createOrder`, estimates), `billing` (payments on a bill, handing over, wallet, gift cards, e-invoice), `payments` (due bills, returns, payment requests, Razorpay), `cakes`, `kitchen` (KOTs, tables), `day-close` (cash drawer, Start and End of Day), `expenses`, `production`, `inventory` (stores and purchasing), `wholesale` (and its portal), `online-shop`, `whatsapp`, `reports`, `saved-reports`, `backups`, `cloud`, `finance`. Routes, service and data are separate files. `npm run structure` checks the boundaries |
| `server/lib/` | R145: helpers every feature shares: money rounding, dates, HTTP errors, text, report filters, Excel |
| `server/index.js` | Starts the app (about 450 lines): request guards, the features in order, the pages, the cloud and the timers. No feature code goes here. The few objects every part shares (`modules`, `outside`, `hubGuard`) are in `server/app-parts.js` |
| `server/db.js`, `server/db/` | Opens the database and sets up its tables. `db.js` is what everything imports; `db/open.js` holds the connection, `db/sign-in.js` PINs and passwords, and `db/setup-1-…` to `setup-4-…` the old set-up code, frozen as migration 0001 (R142) |
| `server/migrate.js`, `server/migrations/` | R142, R143: numbered migrations for the shop and the cloud, `schema_version`, `checksums.json`. Read `server/migrations/README.md` before changing a table |
| `server/paths.js` | Picks the database from `DB_PATH`. Uploads and backups sit beside the database |
| `server/backup.js` | Automatic and manual backups |
| `server/sync-site.js`, `server/sync-hub.js`, `server/hub-db.js`, `server/hub-accounts.js`, `server/hub-export.js`, `server/hub-billing.js` | Sites plan Stage 1: a site's outbox and sender; the cloud copy's receiver (R115); head-office logins on the cloud (R117); one-bakery export and restore (R118); BakeWise's invoices to bakeries (R120); the cloud's database, SQLite or PostgreSQL (R121) |
| `public/tables.js` | R76: paging, filters, Print, Export PDF and Export CSV on every table, automatically. Do not build these per screen. Add `data-plain` to a table to leave it out |
| `server/modules.js` | R126: which modules a bakery has, and the check that refuses the rest |
| `server/hub-guard.js`, `server/hub-backup.js` | R127: what a cloud on the internet answers, and the whole-cloud backup |
| `server/platform/context.js` | Per-request context (outlet, approver, request ID) |
| `public/app.js`, `public/app/` | The staff client, vanilla JavaScript with no build step, used by both POS and dashboard. `app.js` only loads the screen files and starts; each screen is a file in `public/app/`. `basics.js` (helpers) imports nothing, so it is always ready first |
| `public/app.css` | Staff client styles |
| `public/index.html`, `public/dashboard.html` | The two entry pages. `body[data-app]` is `pos` or `dash` |
| `public/shop.*`, `public/portal.*` | Customer online shop and wholesale buyer portal |
| `public/sw.js` | Service worker. **`VERSION` must change whenever client files change** |
| `tests/rules-1-…` to `tests/rules-4-….test.js`, `tests/helpers/rules.mjs` | Rule tests against the real API on a temporary database |
| `tests/till-advances.test.js`, `tests/context.test.js` | Cashier advances; request context |
| `scripts/demo-build.mjs`, `scripts/demo-start.mjs` | Build and run the demo |
| `scripts/sample-bakery.mjs` | Made-up sample data for the demo and tests only. A real installation starts blank (R122) |
| `scripts/first-owner.js` | First owner on a server with no screen (R122) |
| `scripts/test-data-3years.mjs` | `npm run testdata:3y`: a made-up 3-year test database (about 3 lakh bills, 3 outlets) for speed tests and migration tries. Writes only a new file named by `DB_PATH`, refuses real databases and any `data` folder |
| `server/log.js` | R130 structured log: `log.info/warn/error(area, message, extra)`, a daily file in `<data>/logs`, kept 30 days, PINs and phone numbers masked. Use it, not `console.error`. `LOG_QUIET=1` keeps tests quiet |
| `server/lockouts.js` | R133 wrong-PIN, wrong-password and request-limit counts in the `lockouts` table |
| `server/hub-health.js` | R131, R132, R134 on the cloud: each site's report (`hub_heartbeats`), Installations, the alert checks and Telegram, and the shops' backups in `<data>/site-backups/<bakery>/<site>` |
| `server/outside.js` | R136, R137: every outside call (`outside.call(service, signal => ...)`, `outside.fetchVia`), the circuit breaker (`outside_services`) and jobs (`jobs`, `outside.handle/add/runNow/runDue`). A new outside service or job kind goes here, never a bare `fetch` |
| `docs/CLOUD-ALERTS.md` | Owner's steps for the Telegram bot and the outside uptime check, and the test-PC done check |
| `docs/quality-scores.md`, `docs/debt-list.md` | Sprint plan to 7/10: the scores of every engineering parameter, and the technical debt list (one item fixed each week) |
| `scripts/check-source.mjs` | `npm run check`, a syntax check of every JavaScript file |
| `docs/business-rules.md` | The rules |
| `docs/national-plan.md` | The owner's goal: sell to bakeries across India. A draft, not approved; changes no rule |
| `data/` | Live and demo databases, uploads, backups, sign-in files. Not in git |

### Two apps, one codebase, one server, one database

| | POS (`/`) | Dashboard (`/dashboard`) |
|---|---|---|
| Sign-in | PIN on a trusted device | Email or mobile, plus password |
| People | Biller, cashier, supervisor, icing team | Admin, finance, production manager, purchase manager |
| Client | `public/app.js`, `public/app/` | The same file, in dashboard mode |

The client sends the header `x-cg-app: dash` to pick the dashboard session. New back-office screens go in the dashboard (`app: 'dash'` in `NAV`), not in a new app.

## 6. Roles

The full table is in `docs/business-rules.md` Part 1. In short:

| Role (code name) | App | Key limits |
|---|---|---|
| Biller (`biller`) | POS | Builds estimates and cake orders, does Settlement. Never takes money |
| Cashier (`cashier`) | POS | Collects money, accepts due bills. Home screen shows money only. Cannot change items or settle a due bill |
| Supervisor (`supervisor`) | POS | Counts stock, gives shop approvals by PIN, sees Kitchen reports. Does not collect money |
| Icing team (`kitchen`) | POS | Works cakes up to Prepared, sees Kitchen reports. Never sees prices or phones |
| Live kitchen (`live_kitchen`) | POS | Accepts and finishes KOTs, sees KOT reports for its own shop. Nothing else (R79). Staff who mark KOTs on the live till need this role when it moves to the new code |
| Finance (`finance`) | Dashboard | Refunds, day-close approval, supplier payments, due-bill settlement, rush-hour cashiers |
| Production manager (`production_manager`) | Dashboard | Material indents, finished goods, transfers to outlets |
| Purchase manager (`purchase_manager`) | Dashboard | Raw materials, purchase orders, receiving. Does not see the bake list, finished goods, recipes or finished-goods stock reports (R68) |
| Admin, the owner (`admin`) | Dashboard | Menu, prices, staff, reports. Views the production module without changing it, except approving purchase orders (R57). Does not bill |

`manager` stays for a bakery that wants one person doing shop and back-office work, but it cannot approve purchase orders. `wholesale` and `dispatcher` also exist. One person may hold two roles (R1).

## 7. How to add things

**Permissions have two layers:**
- A **role** gives perms (`ROLE_PERMS`) and default rights (`ROLE_RIGHTS`). The admin can tick or untick single rights per person (`RIGHT_GROUPS`).
- The `/api` middleware checks each request with `requiredPerm(req)` and `requiredRights(req)`. A new route needs a line there.
- A kitchen-only user is refused on `'any'` paths unless the path is listed. If an icing screen gets an unexpected refusal, look there first.
- On the client, `can(perm)` takes one perm or an array, and `has(right)` checks a right.
- The server is the real guard. Hiding a button is never enough, and a test should prove the server refuses.

**A new screen:**
1. Make `public/app/myview.js` with `views.myview = async main => { ... }`. Import what it needs; while the file loads it may use only `basics.js` and `report-lists.js`. A variable another file must change needs a `set…` function in its own file. Add the file to the list in `public/app.js` and to `SHELL` in `public/sw.js` (`tests/client-files.test.js` checks both).
2. Add a `NAV` entry in `public/app/navigation.js`. Its options are `perm`, `app` (`pos`, `dash`, `both`), `at`, `right`, `notCashier`, `billing`.
3. Add it to `POS_NAV_GROUPS` or `DASH_NAV_GROUPS`. A group with one visible item shows on its own.

**A new report:**
1. Add the title to `REPORTS` and its group to `REPORT_GROUP` (in `server/features/reports/`).
2. Add `builders[kind] = (p, range) => ({ kpis, tables, notes })`, using the helpers `col`, `ncol`, `sum`, `autoTotals`, `groupBy`, `outletSql`.
3. `buildReport` sets the date basis. On the client, use `reportBodyHtml(model, { plain: true })` and `reportPrintHtml(model)`.

**A new column:** add a numbered file in `server/migrations/shop/` (and a pair in `server/migrations/cloud/` for the cloud), then `npm run migrations:lock`. Read `server/migrations/README.md`. Do not add `addColumn` lines to `server/db/` any more. Never edit or drop existing data in a migration without the owner's approval; the app takes a backup before a new migration runs.

**The menu format:** `server/assets/menu-upload-format.xlsx` is saved by real Excel so that it keeps its drop-downs and Check column. The upload reads the first sheet by its column headings (`MENU_SHEET` in `server/features/products/menu-sheet.js`). Change both together.

**Client change:** bump `VERSION` in `public/sw.js`. It is `cg-v123-screen-files` now, so use `cg-v124-short-name` next.

## 8. How a change gets finished

1. If it changes behaviour, add or change the numbered rule in `docs/business-rules.md` Part 2, and the roles table if needed.
2. Add choices made while building to the Part 5 log, dated, including anything the owner may want to overrule.
3. Add a test named for the rule, including what must **not** happen. Helpers in `tests/helpers/rules.mjs` include `as(pin)`, `book`, `confirmed`, `preparedCake`, `collect`, `paidBill`, `dueBill`, `financeOnDash`, `zReport`, `kitchenList`, `board`, `inDays`, `whole`. Test PINs are at the top of that file.
4. Bump the service worker version if client files changed.
5. Run `npm run check` and `npm test`. Walk the screen on a demo copy if it is visible on screen.
6. Tell the owner plainly what changed and what was not checked. Commit only when asked.

**Working with the owner:** they run a bakery and are not a programmer. Use plain words. Suggest a plan first on larger changes, and give a recommendation. They often give answers as short messages, so confirm anything unclear before building. Keep screen wording professional.

## 9. Core flows

### Walk-in bill (R2, R3, R7, R35, R36)
1. The biller builds the bill and sends it. It becomes a numbered **estimate**, "Not a tax invoice", at a frozen price with stock reserved.
2. The cashier collects, and only then come the **tax invoice, KOTs and stock movement**. The cashier can also return it to the biller or void it.
3. End of Day is blocked while an estimate waits at the cashier.

### Cake order (R10 to R28)

| Step | Who | `status` | Other fields | Status badge | Kitchen board |
|---|---|---|---|---|---|
| Biller saves order, advance slip prints | Biller | `quote` | | Quote | Not shown (R14) |
| Advance paid | Cashier | `open` | `stage='punched'` | Open | Pending |
| Chef chosen, work starts | Icing team | `open` | `stage='inprocess'` | Open | In process |
| Marked prepared, **photo compulsory** | Icing team | `ready` | `prepared_photo` | Ready | Prepared |
| Final weight and add-ons, final bill | Biller (Settlement) | `ready` | `cake_settled_at`, `cake_settled_by`, `cashier_pending=1` if a balance is due | Ready | Prepared |
| Balance collected, tax invoice made | Cashier | `fulfilled` | `invoice_no`, `fulfilled_at` | **Completed** | |

- Prepared is as far as the kitchen goes (R25). Dispatch and delivery are not the kitchen's job.
- A cake cannot be settled before Prepared, or completed or sent to the cashier before Settlement (R27).
- **Pickup:** collecting the balance completes it through `finishCake` and `fulfilOrder`.
- **Delivery:** it stays `ready` after settlement and goes to Dispatch, which lists only settled cakes.
- If the advance is more than the final bill, the refund goes on the cashier's Money to give back list (R24).
- The booked rate per kg stays. Add-ons added at settlement use today's price (R21). The kitchen deadline is always 1 hour before delivery and is not typed (R18).
- Old demo rows may have `stage='ready'`. New code does not create that.

### Money
- **Business-day guard:** money moves only inside an open business day. If an older day is not closed, payment returns 409 and says a manager must finish its End of Day first. **This is correct behaviour, not a bug.**
- **Cancelled bills (R43):** when a paid bill the kitchen has is cancelled, the person must say whether it was already made. Yes: the ingredients stay used and show as wastage. No: they go back to stock. `sentToKitchen(id, { tabs: true })` includes table KOTs, and `kitchen_made` in the `PATCH /api/orders/:id` body carries the answer.
- **Rounding (R28):** every bill rounds to the rupee with a round-off line, through `toRupee(exact)`, which returns `{ total, round_off }`. This covers `createOrder`, cake modify, settlement, returns (capped to what is left on the bill) and wholesale edits. A minimum advance rounds up with `Math.ceil`. **Supplier purchases are not rounded.** Bills made before this keep their paise.
- **Advances are not sales** (R30, R31). A sale counts on the day its invoice is made. X and Z reports show total sales, money taken and the difference.
- **Due bills (R39):** the cashier only accepts them and takes no money. Finance settles them on the dashboard. That money is in no drawer, X or Z report, or End of Day.

## 10. Names that look wrong but are right

Do not rename these unless asked. Renaming database values would break existing data.

| You will see | It means |
|---|---|
| `fulfilled`, `fulfilOrder`, `fulfilled_at` | Shown on screen as **Completed** |
| `handOver()`, `bill.handover`, `data-act="handover"` | The **Complete order** action. Internal names only |
| "handed over" in `docs/business-rules.md` | The same step. Screens say Complete order |
| `kitchen` role, "icing team", "decorator", "chef" | The same people. The demo user is "Nisha (decorator)" |
| `quote` status | A cake order waiting for its advance |
| "Workflow app", PostgreSQL, ports 3110 and 3310 in the log | Deleted. History only |
| `oversee`, `back_view` perms | Finance and owner; back-office staff |
| Bake Ahoy (`ops.bakeahoy.com`) | Another company's system that the owner showed as the model for the kitchen board. Not part of this app. Not to be used without the owner |

## 11. Current state on 3 Nov 2026

**Git**
- Local branch `master`, GitHub branch `main` (`gopi232-bot/cakeguru-pos`). Push form, only when asked: `git push origin master:main`.
- A tool that works from GitHub sees only what has been pushed. To see how far local is ahead, run `git fetch origin` and then `git rev-list --count origin/main..master`.
- A tool in this folder can also reach `data/`, including the live database, so section 3 matters most there.

**Live till (:3000)**
- It was not answering on 3 Nov. This work did not stop it. The owner should check it.
- **It runs the new workflow code since 4 Nov 2026.** The roles are set: Owner is Admin only (R82), Supervisor is Supervisor, Purchase manager is Purchase manager, biller1 is Biller.
- Still for the owner, on the Staff screen: add a cashier, a finance person, a production manager and a live kitchen person, with their own PINs and passwords, and give the purchase manager a dashboard password. Then finish End of Day for 28 Oct, which is still open.
- Tell staff: walk-in bills are now estimates, so the kitchen gets nothing until the cashier collects.
- It runs from the desktop app's preview (`cake-guru-pos` in `.claude/launch.json`), so it stops when the app closes. It needs its own way to start before real use.

**Demo (:3300)**
- Running on 3 Nov, with the owner's test data.
- The 2 Nov business day is still open, so End of Day must be finished before payments work there.
- Orders #709 and #710 were completed before rounding, and old open cakes such as #713 have paise until settled. That is expected.
- The demo server once exited on its own with code 4 and no logged reason. **Cause unknown.** It restarted with data intact. If it happens again, capture the log.

## 12. Open items

20 Dec 2026, Sprint 6 "Split the big files, part 3: the rest" (R145, R146), branch `claude/sprint-6-split-part-3` (on top of Sprint 5): 14 more features in `server/features/`, `server/db/`, `public/app/` and the four rule-test files. `server/index.js` went from 3,487 to 445 lines and `public/app.js` from 7,429 to about 50. No code file is over 800 lines, and the list of exceptions is gone. All report figures are unchanged. AI review only, as for Sprint 5 (D36).

6 Dec 2026, Sprint 5 "Split the big files, part 2: the money" (R145, R146), branch `claude/sprint-5-split-part-2` (on top of Sprint 4): `server/features/cakes`, `orders`, `billing`, `payments`, `day-close`. `server/index.js` went from 5,943 to 3,487 lines. All report figures unchanged; all tests pass. The plan wants an outside reviewer on this sprint's pull request; the owner chose an AI review for now (17 Dec 2026). Sprint 6 moves stock, production, wholesale, finance, the cloud and the screens.

6 Dec 2026, Sprint 4 "Split the big files, part 1" (R145, R146), branch `claude/sprint-4-split-part-1` (on top of Sprint 3): `server/lib/`, `server/features/settings`, `outlets`, `staff`, `reports`; `scripts/check-structure.mjs` (`npm run structure`, in CI); `scripts/money-snapshot.mjs` compares every report figure before and after a move; Prettier (`.prettierrc.json`) formats moved files. `server/index.js` went from 9,130 to 5,943 lines. Sprint 5 moves sales, cakes and the kitchen next.

6 Dec 2026, Sprint 3 "Numbered migrations and code tools" (R142 to R144), branch `claude/sprint-3-migrations` (on top of Sprint 2): `server/migrate.js`, `server/migrations/` (0001-baseline for the shop and the cloud), `scripts/schema-check.mjs` (`npm run schema:check`), `scripts/migrations-lock.mjs`, `eslint.config.js` (`npm run lint`, in CI), c8 (`npm run coverage`). The schema check passed on the 3-year database, the demo copy and a copy of Cake Guru's database: all at version 1 with the same 90 tables as a new database. ESLint found and fixed one bug in `server/sync-site.js`. Tests: `tests/migrate.test.js`.

6 Dec 2026, Sprint 2 "Outside services can fail" (R136 to R141), branch `claude/sprint-2-outside-services` (on top of Sprint 1): `server/outside.js`; WhatsApp and report emails are jobs run every 15 seconds; Razorpay and the cloud go through the helper; `/api/status/light` and the light beside Lock; `/api/outside` and Settings → Outside services; the cart in `localStorage` (`bw_open_cart`); `UPLOAD_LIMITS` and `FILE_ROUTES` (a new route that takes a file must be added to `FILE_ROUTES`, or it is refused over 2 MB); the sheet at `/api/backups/sheet`; the cloud's `/api/hub/site-backup/:bakery/:site/latest`. Service worker `cg-v122-outside-services`. Tests: `tests/outside.test.js`. Checked in a browser on a sample database: the light and the cart after a refresh. Not done: the done check on a test PC with WhatsApp and Razorpay really switched off.

5 Dec 2026, Sprint 1 "Safe at the shop" (R130 to R135), branch `claude/sprint-1-safe-at-shop`: logs (`server/log.js`), lockouts in the database (`server/lockouts.js`), a site reports every minute to `/sync/v1/heartbeat` and sends each nightly and End of Day backup to `/sync/v1/backup` (both in `server/hub-guard.js`), the cloud checks every 30 seconds and sends Telegram alerts (`server/hub-health.js`), restore drills (`restore_drills` table, `POST /api/backups/drill`, monthly by itself), day close covered by the request key. `hub_heartbeats` is in `hub-backup.js` TABLES, and an older cloud backup without it still restores. Service worker `cg-v121-safe-at-shop`. Tests: `tests/ops.test.js`, `tests/idempotency.test.js`, `tests/watch.test.js`. Not done: the owner's Telegram bot and uptime account, and the done check on a test PC (`docs/CLOUD-ALERTS.md` section 3). The live till is not on the package and not linked to a cloud, so none of this reaches it until then.

3 Dec 2026, R129 operator menu (no commit): `public/operator.js` (menu tree and pages, loaded on the cloud only, one view `bw`), `server/hub-lists.js`, routes `/api/hub/counts`, `/api/hub/list/:name` and `/api/hub/bakeries/:id/{summary,shops,logins,day,whatsapp}`. `companyView` now reads outlets for every bakery in one query. A new page is a branch in `tree()` and a function in `pages`. Not run on PostgreSQL yet.

3 Dec 2026, R128 Company screen (no commit): `server/hub-company.js`, `GET /api/hub/company`, `views.company`. A nav item with `hub: true` shows only on the BakeWise cloud. Invoices only: payments are whole-invoice (R120), so part payments do not show.

2 Dec 2026, cloud UAT package (no commit, nothing deployed): `deploy/cloud-uat` (compose override, set-up scripts, staff guide and 16 tests) goes over `deploy/cloud`, with its own volumes and Supabase schema `bakewise_uat` in project `bakewise-cloud`. `output/install/BakeWise-Cloud-UAT.zip` is built from the working tree, so it includes the uncommitted R127. Made-up data only (free plan). Checked: compose config, script syntax, refusal without the database certificate, address separation, 262 tests (261 pass, 1 skipped). Not run: the Docker set-up, the scripts on Linux, a connection to Supabase.

2 Dec 2026, shop install package (no commit): `deploy/windows/package` builds `output/install/BakeWise-Setup.zip` (program, Node, modules, installer, manuals; data in `C:\BakeWise\data`). BakeWise supplies it and the owner's staff install and configure. The first build is commit 22c6757 plus the R122 address and tax fields, without the uncommitted R127 work (255 tests, 254 pass, 1 skipped). Tried in a scratch folder: copy, start, restart after a crash, backup, update, busy-port refusal. Not tried: the administrator steps (startup task, firewall, folder permissions, desktop links) on a real shop PC. Not digitally signed.

2 Dec 2026, R122 first-run set-up (no commit, not deployed): optional address, phone, GSTIN, FSSAI, GST rate and prices-include-GST. Only filled-in values are saved. Service worker `cg-v117-first-run-tax`. Tests: `tests/clean-start.test.js`.

2 Dec 2026, R127 cloud on the internet (not deployed): `server/hub-guard.js` is the list of what a public cloud answers. **A new cloud or operator route must be added there**, or it is a 404 on the real cloud while tests with a desk cloud still pass. `server/hub-backup.js` is the whole-cloud copy (a new `hub_` table must be added to its `TABLES`). Files for the server are in `deploy/cloud`, guide `docs/CLOUD-TRIAL.md`. Service worker `cg-v116-cloud-lock` (the public cloud does not serve `/sw.js`, on purpose). Tests: `tests/cloud-public.test.js`. Run on this computer in Docker (2 Dec 2026): the image on Intel and Arm, both web addresses through Caddy, backup, restore, restart, a site's hello, the certificate check, the hub tests (R126 included) and a whole-cloud move on a throwaway PostgreSQL 17. To run the hub tests inside the image set `TRUST_LOCAL_NETWORK=1`. Not run: a real Oracle server, public certificates, the Linux folder permissions in the guide, and Supabase.

2 Dec 2026, R126 module plans (not deployed): `server/modules.js` holds the modules, packages, dependencies and what each stops; `modules.guard` runs before every `/api` route, and a new route that starts work in a module needs a line in `STOPS`. The plan lives in `hub_bakeries` (`modules`, `outlet_limit`) on the cloud, travels in the `hello` and `push` answers, and is kept in `sync_site.plan`. The owner's own switches are settings `module_<key>`. A screen belongs to a module through `module:` in `NAV`. Service worker `cg-v115-modules`. Tests: `tests/modules.test.js`. The manuals do not cover it yet.

1 Dec 2026: manuals revision 2.2 and the four PDFs rebuilt (`python docs/manuals/build.py`) for R122, R123 and R125, with current limits stated and document references renamed from CG- to BW-. This replaces the "PDFs were not rebuilt" note below. Sample pages were checked as images; the rest of each manual was not proofread again.

1 Dec 2026, R125 (no commit, not deployed): customer app manifests and finance screens take the bakery name from `settings.bakery_name`; Android staff and dashboard app names are BakeWise. Service worker `cg-v114-bakery-name`. A finance-only host shows that database's own bakery name, so check the name saved on Cake Guru's hosted copy. Still carrying the old name on purpose: `data/cakeguru.db`, backup file names, signing-key aliases, `deploy/` service and Windows scripts, `cg_` WhatsApp template names.

1 Dec 2026, R122 to R124 (no commit, not deployed): new installations start blank with a first-run owner set-up (`/api/auth/first-owner`, localhost only; `npm run first-owner` for servers with no screen). Sample data moved to `scripts/sample-bakery.mjs`, used by the demo build and the till tests; it matches what the old seed made. Finance budgets start at zero, the start month is chosen at finance set-up, "Paid at once" is a supplier setting, and the salary budget line is chosen in Budgets. Eight one-time Cake Guru modules and their tests moved to the git-ignored `private-local/cake-guru-one-time-corrections/`; a copy of server, public, scripts, tests and docs from before the change is in `private-local/before-cleanup-2026-12-01/`. Service worker `cg-v113-clean-start`. 241 tests: 240 pass, 1 PostgreSQL-only skipped; syntax check 68 modules; a blank installation and blank finance workspace walked in the browser on a throwaway database. **Before Cake Guru's hosted finance is redeployed:** confirm every October correction is already applied there (the new start-up no longer reads those switches, and the vendor opening one could be "Held for review"); after it, Finance chooses the salary budget line in Budgets if the plan has more than one salary line; the day book's sales columns will show numbered headings. The live database was not opened. The manuals' PDFs were not rebuilt.

1 Dec 2026 — finance Budget View navigation: View now expands subcategory/item details directly below the selected main category row; Hide collapses it, initially none is expanded. Detail rows stay attached when sorting and remain visible when their parent passes filters. Regression tests cover Owner/Finance click handling and inline placement. Syntax check passes (79 modules); full suite: 251 pass, 1 PostgreSQL-only test skipped, no failures. Deployed as cg-v112-budget-details, deployment f032d72a-0faf-4e9b-ad6d-b6e005782bef, source hash fbcdbbfaef3bba148a443a1041ecbdb104cc0b6f0551b2d133f511eac091a003. Release contains only finance-workspace.js, tables.js, finance.html cache query and sw.js version changes over the verified v105 bundle; unrelated cloud changes were not published. Railway startup hash/health and public sign-in page with module v112 verified. Authenticated visual walkthrough remains unverified: local preview was unreachable and outside-sandbox execution was declined. No commit.

30 Nov 2026 — sites plan Stage 1 ("sales up", R114, R115) built, not in use: `server/sync-site.js` (outbox triggers and sender, only after the owner links a till as a site on Sites & cloud copy), `server/sync-hub.js` (the cloud copy's receiver; run the app with `SYNC_ROLE=hub`), `server/sync-hub-postgres.sql` (the R112 PostgreSQL store, not built: needs an account the owner approves). Money actions now carry an Idempotency-Key and part payments an `expect_paid` (R114). `tests/multi-site-sync.test.js` is the Stage 1 pass test with the line cut repeatedly. Service worker `cg-v106-sites-sync`. The full test suite and the syntax check pass with `DB_PATH` on a throwaway file. Remaining work is listed at the end of `docs/multi-site-sync-plan.md`. No cloud account, no commit.

Same day, owner's choice R116: the BakeWise cloud holds every bakery in one shared database. `server/sync-hub.js` now has `hub_bakeries`; sites and records carry `bakery_id`, the bakery always comes from the site key, and every read goes through `forBakery(id)`. A hub made before this moves into bakery 1 on start. `server/sync-hub-postgres.sql` adds row-level security for PostgreSQL. `tests/multi-site-hub.test.js` runs the app as the cloud. Service worker `cg-v107-shared-cloud`. Not built: a one-bakery export and restore.

Same day, R117 head-office sign-in per bakery, on the cloud only (`SYNC_ROLE=hub`): page `/cloud` (`public/cloud.html`, `public/cloud.js`), store `server/hub-accounts.js` (`hub_users`, `hub_sessions`, scrypt passwords, one-time setup codes kept as hashes, 12-hour idle sign-out, lock after 5 wrong tries), routes `/api/cloud/*` in `server/index.js` (they skip the till's staff sign-in and use their own `bw_cloud` cookie; the bakery is always the signed-in login's). Operator controls are on the hub's Sites screen (`/api/hub/bakeries/:id/logins`). Service worker `cg-v108-cloud-signin`; `/cloud` is not in the offline shell, since sites do not serve it.

Same day, R118 one-bakery export and restore, on the cloud only: `server/hub-export.js`, buttons on the hub's Sites screen, routes `/api/hub/bakeries/:id/export`, `/api/hub/restore/check`, `/api/hub/restore` (admin only). Then R119: report `whatsapp` (Online & wallet) counts sent WhatsApp messages per outlet per month against `WA_INCLUDED` (1,000, in `server/sync-hub.js`); `whatsapp_messages` now syncs to the cloud without `to_number`, `params`, `error` and `wamid` (`PRIVATE_COLUMNS`), and `forBakery(id).whatsapp(month)` feeds the cloud Sites screen. Service worker `cg-v110-whatsapp-count`. A restore saves the bakery's previous state to the backups folder first, and marks its sites `resend`, so each site sends everything again on its next report (`resendAll` in `server/sync-site.js`). Service worker `cg-v109-bakery-export`.

Same day, R120 bakery invoicing, on the cloud only: `server/hub-billing.js` (price settings, bakery billing details, invoices; CGST+SGST or IGST by state; one series per financial year; nothing billed twice), cards on the hub's Sites screen (Invoices, billing details, New invoice with preview, BakeWise billing details and prices), and an Invoices tab for the bakery's owner at `/cloud`. Before real use: enter BakeWise's company name, address, GSTIN and bank or UPI details, (the CA confirmed SAC 997331). Service worker `cg-v111-bakery-invoices`. No commit.

1 Dec 2026, R121 the cloud on PostgreSQL: `server/hub-db.js` (one async interface over SQLite or PostgreSQL; `HUB_DATABASE_URL`, `HUB_DATABASE_SCHEMA`, `HUB_DATABASE_CA`, `HUB_DATABASE_POOL`), `server/sync-hub-postgres.sql` (applied by the server at start; restricted role `bakewise_app` with row-level security). `sync-hub.js`, `hub-accounts.js`, `hub-export.js` and `hub-billing.js` are now async; their routes in `server/index.js` await them. New dependency `pg`. `npm run test:cloud` runs the cloud tests on PostgreSQL with the address in `.env.cloud` (ignored by git; never opened by agents). Supabase project `bakewise-cloud` (ref `ufraylzgnetpdsxlyqdo`, Mumbai). No server-side changes to the shop tills; no client files changed. No commit.

29 Nov 2026 continuation — supersedes the pending-authentication note below: Purchase signed in and the front-end uploader posted 26 purchase bills INR 160912. Name, role and narration matching added another 45 salary payments INR 623785 without changing employee masters or application rules. Across this intake, 117 source entries were posted: 26 purchase bills INR 160912, 61 salary payments INR 857899, 27 supplier payments INR 948208 and three expense bills/payments INR 294310. Exported November registers reconcile purchases INR 861527 (125 rows) and salary payments INR 931947 (68 rows). Twenty-two cash payments INR 31866 remain blocked by Owner bill review; a bank payment INR 4209 was already recorded. One Jk Foods bill INR 6108 lacks a source payment split. Updated stakeholder questions and status files are under `output/reports/November-2026-import/`; receipts and reconciliation are under ignored `tmp/november-finance-intake/`. No app code changed in this continuation. No commit or push.

29 Nov 2026: R113 front-end bulk upload is deployed and publicly verified as `cg-v105-bulk-upload` (deployment `fef8374b-aea7-409c-8ce7-9123c4a450c5`; source hash `a3ceaf6fb2b32422cb8c207397abe58547b6d45a3f6940963d00b6dbe24758aa`, 101 chunks). All 225 tests and syntax check (69 modules) pass. Ten public assets match the tested files; health and sign-in protection verified. Actual browser previews exposed an expense-item lookup mismatch, corrected before any expense posting. Finance front-end uploads added 16 salary payments INR 234114, 27 supplier payments INR 948208 and three expense bills/payments INR 294310. Saved register exports reconcile the totals. The second Puratos INR 100000 payment on 26 Nov, voucher 5390, remains held for duplicate review. Twenty-six prepared purchase bills INR 160912 have NOT been imported yet: awaiting user sign-in as Purchase. Use the same front-end Bulk upload; do not bypass department rights. New bills retain Owner review and their source-reported payments cannot bypass that review. Prepared CSVs and stakeholder questions are in `output/reports/November-2026-import/`; source analysis and receipts are under ignored `tmp/november-finance-intake/`. No Git commit or push was made.

20 Nov 2026: R110 changes `/finance` salary settlement to running employee balances. Historical payroll rows remain for cost-month reporting. New payments use employeeId and can create advances even without dues. Legacy payment links and dated Owner corrections remain in the calculation. Salary opening rows group each employee; negative values are advances. Salary uploads no longer refuse dues below payments. Browser QA uses `tmp/running-salary-qa.mjs` with an in-memory example database. R111 replaces the collection form with POS/Cashier/Difference rows, removes Mix and treats positive cancellation values as reference only; staff enter net sales and receipts so cancellation is never deducted twice. Cash-movement fields are collapsed; a missing cash count stays unconfirmed. Source fields are validated and totals derived server-side before entering the existing Finance approval queue. `tmp/simple-collection-qa.mjs` checks the form, pending queue, acceptance and details without touching live records. These changes and the compact historical-record details were deployed on 23 Nov 2026 as f3ac088d-505d-4163-9d44-bdaeceaa7ede (v103); nine live public files, health and sign-in protection were verified. No Git commit was made.

**Waiting on the owner**
- Cake Guru starts clean on a separate shop computer (owner, 2 Dec 2026). Never delete or overwrite `data/cakeguru.db`. The shop computer and its go-live date are still to be named.
- Green Infra Enterprises LLP (the company selling BakeWise, decided 30 Nov 2026): its address, GSTIN, PAN and bank or UPI details, entered on the cloud's billing settings, not in code; (the CA confirmed SAC 997331 on 30 Nov 2026).
- Supabase: free-plan project `bakewise-cloud` created 30 Nov 2026 in Mumbai with the owner's yes, empty, for building the PostgreSQL store only (no real data; Pro plan, about $25 a month, before go-live). Its database password and keys are never written into code or docs: they go in the server's environment. Still to choose: a server for the cloud program. Decisions on operators, support, payment and non-payment are in `docs/national-plan.md` Part 7 item 7.
- Terms of service and privacy policy (DPDP Act) before any outside bakery joins.
- The addresses of Cake Guru's outlets, production unit and central store, to know how many server computers it needs (R74).
- How finance hands in or banks the cash it receives on due bills.
- The CA's confirmation of the estimate-then-invoice flow for GST, before selling to other bakeries.
- Who sells gift cards, now that they are off the cashier's screens.
- Labels, decided per client.
- The choices made while building stores and purchasing, listed in `docs/business-rules.md` Part 5 (3 Nov 2026), for the owner to overrule.
- Rezol: the owner was advised to change the Rezol password and tell Rezol, because its menu links carry the sign-in in an easily decoded form. Never use those links.

**Not tested**
- A real kitchen printer (only a simulated one).
- A real phone camera for the Prepared photo.
- Choosing among several chefs on screen. The demo has only one kitchen login.
- Bake Ahoy's printed sheets were not opened, so our kitchen sheets follow its labels, not its layout.
- The R43 question on a bundle whose parts go to the kitchen.
- Stores upload with a file saved by Microsoft Excel itself. It was tried with a file made by another spreadsheet library and with our own download.
- The look of a printed purchase order and count sheet on paper. The print command was checked, the paper was not.

**Left out on purpose**
- Kitchen reports have no Print At choice and no Excel download.

**Known to be out of date**
- `README.md` and `docs/manuals/*` need rewriting for the new roles and flows. Don't do this unprompted. The owner has not asked for it yet.
