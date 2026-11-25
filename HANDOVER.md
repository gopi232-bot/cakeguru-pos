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
| 3 | `tests/rules.test.js`, `tests/till-advances.test.js` | What is enforced today, by rule number |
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
- `scripts/demo-build.mjs` and `tests/rules.test.js` already contain made-up logins for the made-up bakery and the tests. They are not real accounts. Never use them on the live till, and do not copy them elsewhere.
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

Last result, 3 Nov 2026: 22 modules checked, **105 tests, 105 pass, 0 todo**. CI (`.github/workflows/verify.yml`) runs check, test and `npm audit --audit-level=high`.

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
| `server/index.js` | The whole API (about 7,900 lines): permissions, sales, cakes, kitchen, reports, wholesale, shop |
| `server/db.js` | SQLite setup, tables, seed data, `addColumn` migrations |
| `server/paths.js` | Picks the database from `DB_PATH`. Uploads and backups sit beside the database |
| `server/backup.js` | Automatic and manual backups |
| `public/tables.js` | R76: paging, filters, Print, Export PDF and Export CSV on every table, automatically. Do not build these per screen. Add `data-plain` to a table to leave it out |
| `server/platform/context.js` | Per-request context (outlet, approver, request ID) |
| `public/app.js` | The whole staff client, vanilla JavaScript with no build step (about 6,700 lines), used by both POS and dashboard |
| `public/app.css` | Staff client styles |
| `public/index.html`, `public/dashboard.html` | The two entry pages. `body[data-app]` is `pos` or `dash` |
| `public/shop.*`, `public/portal.*` | Customer online shop and wholesale buyer portal |
| `public/sw.js` | Service worker. **`VERSION` must change whenever client files change** |
| `tests/rules.test.js` | Rule tests against the real API on a temporary database |
| `tests/till-advances.test.js`, `tests/context.test.js` | Cashier advances; request context |
| `scripts/demo-build.mjs`, `scripts/demo-start.mjs` | Build and run the demo |
| `scripts/check-source.mjs` | `npm run check`, a syntax check of every JavaScript file |
| `docs/business-rules.md` | The rules |
| `docs/national-plan.md` | The owner's goal: sell to bakeries across India. A draft, not approved; changes no rule |
| `data/` | Live and demo databases, uploads, backups, sign-in files. Not in git |

### Two apps, one codebase, one server, one database

| | POS (`/`) | Dashboard (`/dashboard`) |
|---|---|---|
| Sign-in | PIN on a trusted device | Email or mobile, plus password |
| People | Biller, cashier, supervisor, icing team | Admin, finance, production manager, purchase manager |
| Client | `public/app.js` | The same file, in dashboard mode |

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
1. Add `views.myview = async main => { ... }` in `public/app.js`.
2. Add a `NAV` entry. Its options are `perm`, `app` (`pos`, `dash`, `both`), `at`, `right`, `notCashier`, `billing`.
3. Add it to `POS_NAV_GROUPS` or `DASH_NAV_GROUPS`. A group with one visible item shows on its own.

**A new report:**
1. Add the title to `REPORTS` and its group to `REPORT_GROUP` (in `server/index.js`).
2. Add `builders[kind] = (p, range) => ({ kpis, tables, notes })`, using the helpers `col`, `ncol`, `sum`, `autoTotals`, `groupBy`, `outletSql`.
3. `buildReport` sets the date basis. On the client, use `reportBodyHtml(model, { plain: true })` and `reportPrintHtml(model)`.

**A new column:** add an `addColumn('table', 'column', 'TYPE ...')` line in `server/db.js`. It runs at startup and skips columns that exist. Never edit or drop existing data in a migration without the owner's approval and a backup.

**The menu format:** `server/assets/menu-upload-format.xlsx` is saved by real Excel so that it keeps its drop-downs and Check column. The upload reads the first sheet by its column headings (`MENU_SHEET` in `server/index.js`). Change both together.

**Client change:** bump `VERSION` in `public/sw.js`. It is `cg-v103-compact-collection-details` now, so use `cg-v104-short-name` next.

## 8. How a change gets finished

1. If it changes behaviour, add or change the numbered rule in `docs/business-rules.md` Part 2, and the roles table if needed.
2. Add choices made while building to the Part 5 log, dated, including anything the owner may want to overrule.
3. Add a test named for the rule, including what must **not** happen. Helpers in `tests/rules.test.js` include `as(pin)`, `book`, `confirmed`, `preparedCake`, `collect`, `paidBill`, `dueBill`, `financeOnDash`, `zReport`, `kitchenList`, `board`, `inDays`, `whole`. Test PINs are at the top of that file.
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

**Waiting on the owner**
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
