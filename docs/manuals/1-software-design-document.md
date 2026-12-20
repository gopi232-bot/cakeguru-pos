---
title: Software Design Document
subtitle: Architecture, data, interfaces and security
doc_id: BW-SDD
audience: Technical staff, IT partners, auditors
---
# 1. Introduction

## 1.1 Purpose

This document describes how BakeWise POS is built: its architecture, the main modules, the data it stores, the interfaces it exposes, and how it is secured, backed up and deployed. It is the technical reference for anyone who installs, hosts, maintains or audits the system.

## 1.2 Scope

BakeWise POS is point-of-sale and order-management software made only for bakeries. One installation serves one bakery business: one shop, or several shops and a central kitchen on the same server. The business rules it follows are numbered R1, R2… in `docs/business-rules.md`, which is the source of truth; this document refers to those numbers. It covers:

- walk-in bills made by a biller as a numbered **estimate** and collected by a separate cashier, who makes the tax invoice (R2, R3, R35, R36)
- split payments and change calculation; held bills (R4–R6)
- cake orders with a 25 % advance collected at the cashier before the kitchen sees them, settlement by final weight, and an icing-team board with a compulsory finished photo (R10–R27, R80)
- a live-kitchen role that accepts and finishes KOTs (R79)
- a production module in the dashboard: bake list from shop indents with a sponges table, finished goods and dispatch (R50–R58, R85, R86)
- stores and purchasing: raw materials, approved suppliers, purchase orders with an owner approval limit, urgent no-PO receipts, Excel upload and a month-end audit (R61–R68)
- items with variations and add-ons, food type, and a menu upload from Excel (R78)
- features switched on or off per bakery (R60, R81), and paging, filters, sorting and exports on every table (R76)
- a finance workspace with department PINs for supplier bills, salaries, expenses, budgets and outlet collections (R87–R113, R123)
- a blank start for each new bakery, with its first owner set up on the server computer (R122), and the bakery's own name on customer apps and finance screens (R125)
- future orders, quotes, deposits and UPI payment links
- custom cakes built from templates, sizes, tiers, per-layer flavours and photos
- bundles (packs, trays, hampers) and production by department
- order rules: closures, seasons, lead times, cut-off and manager overrides
- wholesale accounts with menus, standing orders, invoices, statements and credits
- staff sign-in by PIN with roles, a time clock and timesheets
- reports, multi-rate GST with HSN codes and a GSTR-1 export, cash drawer with X/Z reports, saved and scheduled reports
- Start of Day and End of Day with maker-checker approval and late sales
- finished-goods stock with expiry batches, wastage and stock movements
- several outlets: per-outlet stock, days, drawers, menus and prices; dispatch slots and indents from a central kitchen
- a public online shop and a wholesale customer portal, installable on Android phones
- online payment through Razorpay and WhatsApp order notifications
- two staff apps: a POS for each outlet's counter and kitchen, and a dashboard for owners, managers and the office
- trusted staff devices, dashboard sign-in with password and one-time codes, nightly backups and restore

## 1.3 Definitions

| Term | Meaning |
|---|---|
| Order | Any sale. Types: walk-in *sale*, future *order*, *wholesale* order |
| Quote | A future order paid below the deposit needed to confirm it; not on production lists |
| Fulfilment | Handing an order over (pickup) or delivering it |
| Standing order | Weekly repeating wholesale quantities, turned into real orders a set number of days ahead |
| Lock time | Time after which a wholesale order needs a manager to change it |
| Override | A manager approving a rule break with their own PIN; recorded on the order |
| Drawer session | One cash-drawer shift from opening float to Z report |
| Trusted device | A browser allowed to show the staff sign-in screen |
| Portal | The website where wholesale customers order and see invoices |
| Business day | One trading day of one outlet, from Start of Day to an approved End of Day |
| Late sale | A sale or payment recorded after that day's End of Day was prepared or approved |
| Outlet | A shop or a central kitchen with its own stock, drawer and business day |
| Par stock | The quantity an outlet wants on the shelf at the start of a day |
| Indent | A shop's request to its kitchen for stock for a date and dispatch slot |
| Batch | Stock of one product with one expiry date |
| Estimate | A walk-in bill sent by a biller to the cashier: numbered per outlet and business day, frozen price, stock reserved, *not a tax invoice* |
| Settlement | The biller entering a prepared cake's final weight and add-ons to make its final bill |
| Advance receipt | The print after an advance is paid: not a tax invoice, no bill number |
| Bake list | What production bakes for a date: the shops' sent indents, wholesale orders and the cake sponges |
| Material indent | The production manager's request to stores for raw materials |
| Approval limit | The value per supplier per day above which a purchase order needs the owner (₹500 to start) |

# 2. System overview

## 2.1 Users and external systems

| Actor | Uses | Through |
|---|---|---|
| Biller | Estimates, cake orders, holds, tables, cake settlement | POS (`/`) on the outlet's PC or tablet |
| Cashier | Collecting and accepting estimates, advances, refunds of excess advance, drawer, Start of Day, cashier reports | POS |
| Supervisor | PIN approvals (discount codes, cancels, cake without advance), indents and receiving, waste, day-end count, Kitchen reports | POS |
| Icing team | Cake kitchen board, finished photo, Kitchen reports | POS |
| Live kitchen | KOTs screen (accept, finish), KOT reports | POS |
| Dispatcher | Prepared deliveries, balance on delivery | POS |
| Wholesale order taker | Wholesale orders, standing orders | Dashboard (`/dashboard`) |
| Finance manager | Due bills, refunds, rush-hour cashiers, day-close approval, reports | Dashboard; finance workspace (`/finance`) |
| Production manager | Bake list, finished goods, dispatch, material indents | Dashboard |
| Purchase manager | Raw materials, purchase orders and bills, suppliers, sending materials, month-end audit | Dashboard |
| Manager | All of the above for a small bakery, except approving purchase orders | POS and dashboard |
| Admin (owner) | Menu, prices, codes, staff, outlets, devices, settings, approvals, all reports; records no sales or data (R82) | Dashboard |
| Retail customer | Browse, design a cake, order, pay, track the order | Online shop `/shop`, payment page `/pay/…` |
| Wholesale customer | Order from their menu, invoices, statements, payment | Portal `/portal` |
| UPI apps | The customer pays the bakery's UPI ID directly | `upi://` links and QR codes |
| Razorpay (optional) | Online payment by UPI, card or netbanking | Payment links API, signed redirect and webhook |
| WhatsApp Cloud API (optional) | Order confirmations, payment links, ready and reminder messages | Approved message templates |
| Android phones | Installed staff, shop and portal apps | Installable web apps; Play Store package prepared with Bubblewrap |
| Mail server (SMTP) | Sends scheduled reports | Configured in Settings |
| Cloudflare / Caddy | HTTPS and public access | Tunnel or reverse proxy |

## 2.2 Design principles

- **One small server, no build step.** Node.js runs the API and serves plain HTML, CSS and JavaScript. Nothing to compile, few dependencies, easy to audit.
- **The server is the source of truth.** Prices, taxes, deposits and order rules are always recalculated on the server; the browser's numbers are only a preview.
- **All-or-nothing changes.** Every operation that writes several rows runs in a database transaction.
- **Works in the shop without the internet.** The till talks to a server on the local network; only customer-facing pages need the internet.
- **Secure by default once public.** Staff screens are hidden from unknown devices; public pages are rate-limited.

# 3. Architecture

## 3.1 Components

| Component | Technology | Responsibility |
|---|---|---|
| Web server and API | Node.js 22.13+ with Express 4 | JSON API under `/api`, static files, public pages, schedulers |
| Database | SQLite through the built-in `node:sqlite` module, WAL mode | All business data in one file |
| Staff apps | One single-page app in vanilla JavaScript (`public/app.js`, one file per screen in `public/app/`) run in two modes: the POS (`index.html`, `data-app="pos"`) and the dashboard (`dashboard.html`, `data-app="dash"`) | Till, orders, production, wholesale, reports, settings |
| Online shop | `public/shop.html`, `shop.js` | Public ordering for retail customers |
| Wholesale portal | `public/portal.html`, `portal.js` | Ordering and invoices for wholesale customers |
| Payment page | Server-rendered HTML at `/pay/:token` | Amount, order summary, Razorpay button (if set up), UPI button and QR code |
| Installable apps | `manifest-*.webmanifest`, `sw.js`, `pwa.js`, `offline.html` | Home-screen install, app icons, offline page |
| Finance workspace | `public/finance.html` and the `public/finance-…` scripts; `server/features/finance/` | Department-PIN workspace for supplier bills, payroll, expenses, budgets and outlet collections, on the same database (section 4.30) |
| Backup module | `server/backup.js` | Snapshots, pruning, extra copy, restore |
| Command-line tools | `scripts/` | First owner on a server with no screen, backup, restore, device setup codes, source check, demo build |
| Libraries | `qrcode` (UPI QR codes), `nodemailer` (report email), `xlsx` (reading uploaded Excel files) | |

## 3.2 Source layout

| Path | Contents |
|---|---|
| `server/index.js` | Starts the Express app: security headers, request guards, the features, pages and timers |
| `server/features/` | One folder per feature, each with routes, service, data and a README |
| `server/lib/` | Helpers every feature shares |
| `server/db.js`, `server/db/` | Schema, migrations, neutral starting settings (no sample data), transactions, PIN hashing, device codes |
| `server/paths.js` | Locations of the database, uploads and backups |
| `server/backup.js` | Backup, prune, extra copy and restore |
| `server/features/finance/` | Finance workspace API, month openings and uploads. No bakery's one-time data corrections are part of the product (R124) |
| `server/sync-site.js` | A site's outbox triggers, sender and catch-up (R114, R115, R118) |
| `server/sync-hub.js`, `server/sync-hub-postgres.sql` | The BakeWise cloud's receiver and store, all bakeries in one database (R116); the PostgreSQL version with row-level security |
| `server/hub-db.js`, `server/hub-accounts.js`, `server/hub-export.js`, `server/hub-billing.js` | The cloud's database, SQLite or PostgreSQL (R121); head-office logins on the cloud (R117); one-bakery export and restore (R118); BakeWise's invoices to bakeries (R120) |
| `public/` | Staff app, shop, portal, finance workspace, head-office page (`cloud.html`, `cloud.js`), styles, `tables.js` (paging, filters, sorting and exports on every table) |
| `scripts/` | `first-owner.js`, `backup.js`, `restore.js`, `device-code.js`, `set-login.js`, `check-source.mjs`, demo scripts, and `sample-bakery.mjs` (made-up sample data for the demo and tests only) |
| `tests/` | Node test runner suites, including `rules-1-…` to `rules-4-….test.js` with one test per business rule |
| `deploy/` | Docker Compose, Caddy, systemd, Cloudflare and Windows start-up files |
| `docs/` | `business-rules.md`, deployment guide, multi-site and national plans, and these manuals |

## 3.3 Request flow

1. The browser calls `/api/...` with JSON. Cookies carry the staff, portal or device identity.
2. Security middleware adds headers (CSP, HSTS over HTTPS, no framing).
3. For staff routes, the `/api` middleware checks the device is trusted, finds the session, and decides the permission the route needs (for example `any`, `sell`, `approve`, `kot`, `kitchen`, `finance`, `production`, `purchase`, `manage`, `admin`). An approver's PIN in the `x-manager-pin` header can approve a single request the user's role does not allow.
4. The route validates input, recalculates prices and rules, and writes inside a transaction.
5. Errors return `{ "error": "message", "code": "..." }` with a matching HTTP status.

## 3.4 Background jobs

| Job | Frequency | What it does |
|---|---|---|
| Standing orders | Every 30 minutes and at start | Creates wholesale orders from standing orders for the coming days |
| Scheduled reports | Every minute | Runs saved reports that are due, stores them in the report inbox, emails them if SMTP is set |
| Backups | Every minute (check) | Takes the nightly backup after the set time, or at once if the newest is over 26 hours old |
| WhatsApp | Every minute | Queues the day's pickup reminders at the set time and sends queued messages (up to 3 tries each) |
| Rate-limit cleanup | Every 10 minutes | Forgets old request counters |

## 3.5 Deployment views

| Option | Where the server runs | Public access | Notes |
|---|---|---|---|
| A. Shop PC | Windows PC in the shop, started by a scheduled task | Cloudflare Tunnel (outbound only, HTTPS by Cloudflare) | Till keeps working when the internet is down |
| B. Cloud server | Linux VPS with Docker (or systemd) | Caddy reverse proxy with automatic HTTPS | Online shop available even when the shop is closed |
| C. Platform | Container platform with a persistent disk at `/data` | Platform HTTPS | Least maintenance |
| Demo | Any PC | Temporary Cloudflare quick tunnel (`Start demo.cmd`) | Address changes each time; not for real customers |

Environment variables: `PORT`, `HOST`, `DB_PATH`, `TRUST_PROXY`, `TRUST_LOCAL_NETWORK`, `BACKUP_DIR`, `TZ`. They are described in the Admin Guide.

# 4. Module design

## 4.1 Sales and orders

- An order has a type (`sale`, `order`, `wholesale`), a status (`quote`, `open`, `ready`, `fulfilled`, `cancelled`), items, payments, and pickup or delivery details (date, time window, address, delivery charge).
- Totals are calculated on the server: subtotal, discount, tax at the shop rate (wholesale accounts can be tax-exempt), delivery charge, total, paid and balance.
- Payments can be split across cash, card, UPI and other. Cash payments while a drawer is open are attached to it.
- A future order paid below the **deposit needed to confirm** becomes a quote. It confirms itself when enough is paid, or a manager confirms it.
- Hand-over collects the balance, records who fulfilled it, and awards loyalty points.
- Cancelling a paid order asks how the money is returned; cash refunds come out of the drawer.

## 4.2 Custom cakes

- Templates (round, sheet...) have sizes with price, servings, standard layers and an extra-layer price. A size can exclude options.
- A cake has one or more tiers. Each tier has a size, a sponge per layer, fillings between layers, frosting and decorations. The cake has its own decorations, inscription, colour, notes, design charge and photos.
- The server prices the cake again (`priceCake`). Flavour and filling upcharges count once per tier that uses them.
- Production shows a layer report: sponge layers by flavour and size, plus fillings and frostings.
- Photos are stored in `uploads/` with random names (5 MB limit) and appear on the deco ticket.

## 4.3 Bundles and departments

- A bundle is made of choice groups with minimum and maximum quantities and flavour limits. It is priced as a fixed price, the sum of the chosen items, or the sum plus a packaging charge (`priceBundle`).
- Walk-in sales take the bundle's items off stock. Production and packing slips list the items.
- Products belong to one or more departments; cake templates have one "made by" department. Production can be printed by department.

## 4.4 Order rules

`orderRules` checks closed weekdays, closed dates, notice per product and per cake template, the cut-off time for tomorrow, seasons, and minimum deposits. `enforceRules` returns HTTP 409 with `code: "RULES"` and the list of problems, unless a supervisor's or manager's PIN approves the override. The approval, the reason and the approver's name are stored on the order.

## 4.5 Wholesale

- Accounts have addresses (each with a delivery charge), a credit limit, payment terms, an optional tax-exempt number and a suspend switch.
- Menus are price lists assigned to accounts. An item without a menu price costs retail minus the account discount; if two menus list an item, the lower price wins (`wholesalePricing`).
- Products can be wholesale-only and have a minimum quantity and step.
- Standing orders per address and weekday generate orders automatically. After the lock time, changes need a manager.
- **Mark delivered** turns orders into invoices due after the terms. Credits apply to an invoice or the account. Bulk payments pay the oldest delivered invoices first, or the ones selected; leftovers become account credit. Statements show opening balance, movements and closing balance.

## 4.6 Staff, roles and time clock

| Role | App | Permissions (`ROLE_PERMS`) |
|---|---|---|
| Admin | Dashboard | admin, manage, wholesale, sell, kitchen, dispatch, approve, oversee, back_view, po_approve (no billing rights) |
| Manager | Both | manage, wholesale, sell, kitchen, kot, dispatch, approve, oversee, back_view, finance, purchase, production, materials |
| Supervisor | POS | sell, approve |
| Biller | POS | sell |
| Cashier | POS | sell |
| Kitchen (shown as Icing team) | POS | kitchen |
| Live kitchen | POS | kot |
| Dispatcher | POS | dispatch |
| Wholesale | Dashboard | wholesale |
| Finance | Dashboard | oversee, back_view, finance |
| Production manager | Dashboard | back_view, production, materials |
| Purchase manager | Dashboard | back_view, purchase, materials |
| No role | POS | Time clock only |

**Rights.** On top of the route permission, `requiredRights(req)` names the fine-grained rights a request needs (`RIGHT_GROUPS`: Billing, Bill control, Discounts, Cash & day, Reports with one `rep.` right per report group, Products, Inventory). `rightsOf(user)` = the roles' defaults (`ROLE_RIGHTS`) plus per-user overrides stored as differences in `users.rights` (JSON `{right: true|false}`). Defaults: the biller has the billing rights without collecting money or discount codes; the cashier has collecting, wallet, reprint, return or void an estimate, change of payment mode, cashier reports and Cash & day; the supervisor has discount codes, cancels (bill, KOT, table), returning or voiding an estimate, reprint and kitchen reports; finance has every report, returns, waive-off and purchase payments; admin has everything except Billing; manager everything except approving purchase orders. A missing right returns 403 `FORBIDDEN`; a different person's PIN in the `x-manager-pin` header approves that one request when the person is a manager, or a supervisor (`approve`) who holds every missing right; the approver is recorded. `billingBarred()` (admin without biller) returns 403 `NO_BILLING` for any billing right, with no override, and billing rights can't be ticked for such a user. Every role or rights change writes `staff_audit` (`user_id`, `at`, `by`, `what`), read by `GET /api/staff/:id/history`; `GET /api/rights` returns the catalogue and role defaults. A one-time migration (setting `roles_v2`) renamed the old all-in-one cashier role to biller and removed biller from admins; Cashier was later added back as the separate collecting role (R2). Bills and payments record the role used (R1). Without `drawer.expected` the drawer's expected cash is returned as `null` (blind count).

Roles stack. Each user signs in with a personal 4–8 digit PIN. Sessions last 12 hours, and the till locks after a set number of idle minutes. The time clock records clock-in, breaks and clock-out; managers can correct entries with a required reason.

## 4.7 Reports and cash drawer

- One report engine produces a model (summary cards, chart, tables) that is shown on screen, printed, exported to CSV and emailed.
- Every report can use *ordered*, *handed over* or *paid* dates, and (with several outlets) all outlets or any set of them. Reports are in eleven groups (`REPORT_GROUPS`: sales, items, tax, customers, control, staff, stock, inventory, online, cash, kitchen), each behind its own `rep.` right. Control includes *Estimates not billed* and *Settlement*; staff includes *KOT process time*; cash holds the cashier's own-shop reports (due bills, payments, day collection, drawer history, R39); kitchen holds the four Kitchen reports (R26) and shows no prices or phone numbers.
- **Engine.** Each builder returns `{kpis, chart?, tables[{title, columns, rows, totals, kv?}], notes}`. Shared helpers: `orderScope()` (basis, `status` = success | due | comp | cancelled | all, type, staff) calls `commonFilters()` for `outlet` (comma list), `otype` (dine_in, takeaway, pickup, delivery), `pay` (method, part, due, notpaid) and `time_from`/`time_to`; `orderRows()` and `saleLines()` give bills and lines with discount share, taxable value, tax and order type; `addTax()` / `taxColumns()` build one CGST/SGST (or IGST) column per rate; `period` = day | month | year groups the day-wise reports.
- **Finishing.** `buildReport()` passes every model through `finishTables()`: `sub` = `{"table title": "column"}` adds sub-total rows (`_sub`), `stats=1` adds `stats.min/max/avg`, `hide` = `{"table title": [columns]}` removes columns (`all_columns` keeps the full list for the picker). Key-value tables (`kv`) carry a per-row format in `_fmt`.
- **Export.** `GET /api/report.xlsx` (same parameters) and `GET /api/report-runs/:id/xlsx` return an Excel workbook built in `reportXlsx()` without a library: inline strings, six cell styles, frozen header rows, zipped with `deflateRawSync` and `crc32`. Scheduled emails attach the workbook and a CSV.
- **Cancellations** store `orders.cancelled_at`, `cancelled_by` and `cancel_reason` (`cancelOrder()`); the POS asks for the reason. No-shows record "No-show".
- Saved reports keep relative periods ("last month"). Schedules run daily, weekly or monthly into the report inbox and, if SMTP is set, by email.
- The drawer is opened with a float, records paid in and paid out, gives an X report at any time, and closes with a counted Z report showing over/short.

## 4.8 Online shop and payment links

- The shop lists products enabled for online sale, bundles, and the cake designer. Dates offered respect every order rule.
- The server re-prices and re-checks each order. The order arrives as an online quote with a payment request for a deposit or the full amount.
- A payment request has a random token. Its page shows the amount, the order and a UPI link and QR code for the bakery's UPI ID, plus **Pay online** when Razorpay is set up (section 4.17). Money paid to the UPI ID directly is confirmed by staff with **Mark paid**, which confirms the order and updates the customer's tracking page.
- With several outlets, the customer chooses the pickup outlet; the menu and prices follow that outlet's menu.

## 4.9 Wholesale portal

- Staff invite a contact with a one-time link valid for 7 days. The contact sets a password.
- Contacts order from their menus at their prices. Minimum quantities, lock time and credit limit are enforced with no override. They can change upcoming orders until the lock time, view and print invoices and statements, and pay an invoice through a payment link.
- Permissions are per contact (order, invoices/pay). Portal sessions last 7 days and are separate from staff sessions; disabling a contact ends them at once.

## 4.10 Trusted devices

- With *Staff sign-in only on trusted devices* on, staff routes need either a direct connection from a private or loopback address with no proxy headers (*trust the shop's network*), or a device cookie.
- An admin creates a one-time code (12 characters, valid 30 minutes, stored only as a SHA-256 hash). Entering it creates a device with a random 256-bit token kept in an HttpOnly cookie for 400 days; only its hash is stored.
- Removing a device signs it out immediately. `npm run device-code` creates a code from the server console.

## 4.11 Backups

- `VACUUM INTO` writes a consistent snapshot while the app runs. The cake photos are stored inside the snapshot, it is integrity-checked, then renamed into `backups/`.
- The newest *N* backups are kept (14 by default). Each one can also be copied to a second folder (`BACKUP_DIR` or the Settings field).
- Restore (`npm run restore`) refuses to run while the server answers on its port, extracts the photos, removes the photo table, and keeps the replaced database as `cakeguru.db.before-restore-<time>`.

## 4.12 Business day, late sales and stock

- A **business day** (`business_days`) is opened by Start of Day and moves through `open` → `closing` (prepared by the maker) → `closed` (approved by the checker). Every order, payment, drawer session and stock movement is stamped with the latest business day by database triggers. Anything stamped while that day is `closing` or `closed` is flagged **late**.
- `period()` decides the trading state: `open`; `late` (closed or awaiting approval, before the roll-over time); `start` (no day, or the last day closed and the roll-over time passed); `unclosed` (an older day still open or awaiting approval after roll-over). A middleware returns HTTP 409 `code: "DAY"` for sales, payments, refunds and stock changes in `start` or `unclosed`, and for drawer actions outside `open`.
- **End of Day** blocks the close until no estimate or held bill is waiting, all due orders are handed over, moved or marked no-show, the drawer is counted and the supervisor has counted every stock-tracked item (R40). It records UPI and card totals against the till (a difference needs a note) and a leftover count per stock-tracked product with waste, reason and staff use. Approval needs the PIN of the finance manager or the owner (`oversee`) (and, with maker-checker on, a different person from the preparer). It then applies the stock deltas to the closed day, clocks everyone out, snapshots the day's summary, records an event, and takes a backup.
- **Send back** and **reopen** return the day to `open` and clear the late flag on that day's records. All steps are kept in `day_events`.
- **Stock movements** (`stock_movements`) record every change to finished-goods stock: baked, received, sale, refund, waste, staff use, count correction, adjustment. They feed the Wastage and Stock movements reports and the per-product history.

## 4.13 Outlets and central production

- `outlets` are shops or central kitchens; a shop may be `supplied_by` a kitchen. Each request runs in an **outlet context** taken from the staff session (set at sign-in from the device's outlet, the person's home outlet, or outlet 1; managers can switch).
- Per outlet: `business_days` (unique per outlet and date), `drawer_sessions`, `orders.outlet_id`, `time_entries.outlet_id`, `outlet_stock` (with `products.stock` kept as the total), `stock_batches.outlet_id` and `stock_movements.outlet_id`. The business-day triggers stamp each record with its own outlet's day; payments follow their order's outlet and drawer.
- `outlet_products` holds an outlet's menu exceptions: not sold, an outlet price, and par stock. The till and the online shop list products with the outlet's price; copy-menu and bulk price changes write these rows.
- `dispatch_slots` (kitchen, dispatch time, cut-off time and days before) and `indents` / `indent_items` (requested, dispatched, received quantities; draft → submitted → dispatched → received). Submitting after the cut-off needs an approval PIN (`late_ok_by`). Dispatch moves stock out of the kitchen (`transfer_out`); receipt moves it into the shop (`transfer_in`).
- Production at an outlet covers its own orders and those of the outlets it supplies, plus indents due from it; the layer report uses the same scope.

## 4.14 GST and GSTR-1

- Each product and cake template has a `gst_rate` (a GST slab such as 0, 5, 12, 18 or 28 %, or empty for the default rate) and an `hsn` code. A customer can have a `gstin`; `state_code` in Settings decides intra-state (CGST + SGST) or inter-state (IGST).
- `lineTaxes()` spreads an order discount over its lines in proportion to their value, then works out tax per line. Each `order_items` row keeps `tax_rate`, `tax_amount` and `hsn`, so later rate changes don't alter past invoices.
- With the `prices_include_tax` setting on, `lineTaxes()` takes GST out of each line (`net × rate / (100 + rate)`) and the order total doesn't add it. `orders.tax_inclusive` records the mode per order; order edits reuse it, and the reports subtract inclusive GST to get net and taxable value.
- The GSTR-1 report groups sales into B2B (by GSTIN), B2C small, an HSN summary and nil-rated, and exports each table as CSV.

## 4.15 Expiry batches

- A product's `shelf_life_days` gives each baked or received quantity an expiry date. `stock_batches` holds stock per product, outlet and expiry date.
- Every decrease (sale, waste, staff use, dispatch) uses the oldest batch first; items returned from a cancelled sale join the freshest batch; counts and manual edits bring the batches in line with the stock figure. The till shows badges for stock expiring today or already expired.
- End of Day offers **Waste what's expiring**, and the Expiry report lists batches by date.

## 4.16 Installable apps

- The staff app (`/`), online shop (`/shop`) and portal (`/portal`) each have a web manifest and icons, so they install on Android from the browser. The shop and portal manifests are served with the bakery's name from `settings.bakery_name` (R125); the staff apps are named BakeWise.
- `sw.js` caches only the app shell, network first, so updates take effect at once; `/api`, `/pay` and `/uploads` are never cached. Without a connection, pages fall back to `offline.html`.
- `/.well-known/assetlinks.json` is built from the Android settings (package name and signing fingerprint) so a Play Store package made with Bubblewrap (`deploy/android/`) opens without a browser bar.

## 4.17 Razorpay

- With API keys in Settings, **Pay online** on a payment page (`/pay/:token/go`) creates a Razorpay payment link for the amount due and redirects the customer to it.
- A payment is accepted only when Razorpay's signature is verified: on the return to `/pay/:token/done`, on the webhook `/razorpay/webhook` (checked against the raw request body with the webhook secret), or by a status check when the payment page is opened again.
- `markRequestPaid()` is idempotent, so a payment reported by more than one route is recorded once, with method `online`. The key secret and webhook secret are write-only.

## 4.18 WhatsApp notifications

- `notify()` queues template messages in `whatsapp_messages` (order confirmed, payment link, payment received, order ready, pickup reminder), unique per order, event and reference so nothing is sent twice.
- A job sends the queue through the WhatsApp Cloud API with up to three tries and records the result on the order. Messages go only to customers with `whatsapp_opt_in` set; each event can be turned off in Settings.
- Template texts to register with Meta are in `docs/WHATSAPP.md`. The access token is write-only.

## 4.19 POS and dashboard

- The same screens serve two apps. A table in `app.js` (`NAV`) marks each screen as POS, dashboard or both, with a permission, and whether a POS screen is for shops or kitchens. Each app shows only its own screens; any other address falls back to its first screen. The POS at a kitchen outlet opens on Production.
- Every API call carries `x-cg-app: pos` or `dash`. The API reads the matching cookie: `cg_session` (POS, 12 hours idle) or `cg_dash` (dashboard, 7 days idle). Sessions are rows in `sessions` with `app = 'pos' | 'dash'`, so a POS session never opens the dashboard and the reverse.
- **POS:** PIN sign-in, only on trusted devices (section 4.10). **Dashboard:** `users.login` (email or 10-digit mobile, unique) and `users.password_hash` (salted scrypt); no trusted-device check. Only users with the *wholesale* or *back_view* permission (`canDash()`: admin, manager, wholesale, finance, production and purchase managers) can sign in; shop-floor roles use the POS only. The check repeats on every request, so removing a role ends access.
- **One-time codes:** TOTP (RFC 6238, SHA-1, 6 digits, 30 s, ±1 step). The secret is in `users.totp_secret`; `totp_last` stores the last step used so a code can't be replayed. Set-up returns an `otpauth://` URI and a QR code; codes are switched on only after a correct code.
- **Lock-out:** five wrong passwords or codes for one sign-in name pause it for 15 minutes; a per-IP limit applies too. A new password, a changed sign-in or an admin reset ends that person's other dashboard sessions.
- **Home** (`GET /api/dashboard`, managers): per active outlet, the business-day state, today's counter sales, orders taken, payments by method, pickups due and ready, low stock, items at best-before, open indents and whether a drawer is open; plus quotes awaiting a deposit, overdue wholesale invoices and seven days of sales.
- `npm run set-login` sets a sign-in and password from the server console for someone already on the staff, such as a locked-out admin.

## 4.20 Discount codes, due bills and complimentary bills

- **Discount codes:** table `discount_codes` (`code` unique, `name`, `kind` = `pct` | `flat`, `pct`, `amount`, `needs_mobile`, `active`). Only admins create or change them (`/api/discount-codes`); the till reads the active ones. Applying one needs the `disc.code` right, which by default only supervisors hold (R8): a biller's bill with a code carries a supervisor's PIN, checked when the estimate is made. `createOrder()` refuses a typed-in `discount` and works the discount out from the code: `subtotal × pct / 100`, or the flat `amount` capped at the subtotal (stored in `orders.discount_flat`), plus any loyalty reward. A code with `needs_mobile` requires a 10-digit mobile, stored in `orders.discount_ref` (and `discount_ref_name` when it matches a staff sign-in). The order also keeps `discount_code` and `discount_pct`. A STAFF 10 % code is created once on first start.
- **Due bills:** walk-in sales with `orders.bill_kind = 'due'`. They need `bill_name` and `bill_phone`; the customer is found by mobile or created. A biller's due bill goes to the cashier as an estimate of kind `due`; the cashier accepts it (`orders.accepted_by`) and takes no money on it. The balance is settled only by finance: `GET /api/due-bills` (search by day, customer, mobile or bill number) and `POST /api/due-bills/:id/settle` for a full or part payment, on the dashboard only. Those payments stay out of the cashier's drawer and the shop's day figures (R39).
- **Complimentary bills:** `bill_kind = 'comp'`. They need a reason (`comp_reason`) and a supervisor's PIN (`override_by`), and the cashier accepts them (R3). `discount = subtotal`, so the total, tax and taxable value are 0. Stock leaves as kind `complimentary`. The setting `comp_daily_limit` caps their value per outlet per day; over it only an admin's PIN approves (`409 COMP_LIMIT`).
- **Reporting:** the sales summary shows discounts without complimentary value, and complimentary value separately. Items sold count complimentary items with no revenue. The End of Day report adds due bills still owed and complimentary value. The *Discounts, dues & complimentary* report (`concessions`) lists each discounted bill with the staff mobile, each complimentary bill with value at price and cost, and each due bill with what is still owed.

## 4.21 Cake order form, kitchen and dispatch

- **Lists:** `cake_flavours` (name, price per kg, `eggless_price` per kg or empty when not made eggless, R17a), `cake_addons` (name, `charge` fixed | per_unit | dynamic, price, unit, `gst_rate`) and `cake_album` (photo, category, name). Managers edit them through `/api/cake-flavours`, `/api/cake-addons` and `/api/cake-album`; `GET /api/cake-menu` returns them with the units, cake types and the staff who can take orders.
- **Taking an order:** `POST /api/cake-orders` (till staff) builds the lines on the server: one cake line (`details.kind = 'cake'`, `version: 3`, flavour rows with quantity, unit and Egg / Eggless, cake type, message, photos, album picks, guest and chef notes, voice notes) priced as the sum of quantity × that row's rate, and one line per add-on (`kind = 'cake_addon'`, taxed at its own GST rate; per-unit add-ons default to the total cake quantity). It then calls `createOrder()` with the `cake` option, which also charges delivery & packing on take-away. `createOrder()` refuses version-3 cake or add-on lines from anywhere else. A real guest name and a 10-digit mobile are required (R10). The biller records no money: the order is saved as a `quote` that waits on the cashier's screen, and an **advance payment slip** prints (R12). The cashier collects the advance; at 25 % of the estimate or more (rounded up to the rupee) the order becomes `open` and only then reaches the kitchen (R13–R15). A supervisor's PIN can confirm it without the advance, recorded on the order (R16). Once an advance is paid, prints are an **advance receipt** (R80).
- **Order fields:** `orders.stage` (`punched` → `inprocess`), `kitchen_by` (always delivery time − 1 hour, worked out on the server and never typed, R18), `order_taken_by`, `recipient_name`, `recipient_phone`, `delivery_note`; the delivery time is kept in `pickup_window` as `HH:MM`.
- **Modify:** `PUT /api/cake-orders/:id` (managers) replaces the lines and totals while the order is a quote or open, keeps payments, re-applies the discount code's percentage and refuses a total below what was paid.
- **Kitchen board:** `GET /api/cake-kitchen/board` (permission `kitchen`) returns open, paid cake orders as *Today's order*, *Future order* and *Delayed* (past `kitchen_by`), with Pending / In process / Prepared counts, filters by delivery date, time and outlet, and no prices, phone numbers, address or guest note (R14, R19, R25). Anyone in the kitchen chooses the chef and starts the cake with `POST /api/cake-kitchen/:id/assign`, which sets stage `inprocess` and `orders.chef_id`, `chef`, `chef_at`; the same call moves it to another chef.
- **Prepared:** `POST /api/cake-kitchen/:id/prepared` refuses a cake that wasn't started or has no photo; the photo (uploaded through `/api/cake-kitchen/photo`) is stored in `orders.prepared_photo`, and may also be added to `cake_album` with a category and minimum order. The order becomes `ready`.
- **Settlement:** `POST /api/cake-orders/:id/settle` (biller) takes the final weight and add-ons used and nothing else; the booked rate per kg is kept, new add-ons use today's price and per-kg add-ons follow the final weight (R20–R22). It sets `cake_settled_at`. A balance goes to the cashier, who collects it and the tax invoice is made; an advance that covers the bill finishes the order; an excess shows on the cashier's *Money to give back* list (R23, R24, R27).
- **Dispatch:** `GET /api/dispatch` (permission `dispatch`) lists ready delivery orders with address, recipient and balance; `POST /api/dispatch/:id/delivered` takes the balance and fulfils the order (shared `fulfilOrder()`).
- **Roles:** `kitchen` (the icing team, permission `kitchen`) and `dispatcher` (permission `dispatch`); admins and managers also hold both. A user without `sell` or `wholesale` is refused every general read (orders, customers, products…) except sign-in, settings, outlets and the business day.

## 4.22 Invoice numbers, KOTs and dine-in tables

- **Invoice numbers:** `issueInvoice(id)` runs when an order becomes `fulfilled` (in `createOrder()` for walk-in sales and in `fulfilOrder()`). It sets `orders.invoice_no` = `FY/CODE/MM/NNNN` (FY from April, CODE = the outlet's `code` in capitals, else `O<id>`), with `invoice_month` (`YYYY-MM`) and `invoice_seq`; a unique index on `(outlet_id, invoice_month, invoice_seq)` keeps the series gap-free per outlet and month. Older bills keep no number and show their order id. Order search also matches the end of the bill number.
- **Counters:** `kitchen_counters` (name, `categories` JSON list, active, sort). `/api/kitchen-counters`: GET for till staff, writes for managers; a category may belong to one active counter.
- **KOTs:** `makeKots()` groups lines by their product's category into counters and writes one `kots` row per counter: `kot_no` from `MAX + 1` for the outlet's current business date (so it restarts every business day), `kind` new | cancel, `items` JSON (name, qty, note, details; no prices), and the order or table it came from. They are made only when the cashier converts the estimate (inside `createOrder()`), never for an estimate; `loadOrder()` returns `o.kots`. `order_items.note` holds a kitchen note per line. A section may have its own network printer; a failed print is kept in `kots.print_error`.
- **Live kitchen (R79):** `GET /api/kots` lists the outlet's KOTs; `POST /api/kots/:id/accept` (permission `kot`) moves New → Accepted, and `POST /api/kots/:id/done` moves Accepted → Finished, or marks a cancel KOT seen. A KOT must be accepted before it is finished, and there is no undo. Other till staff see the screen without buttons.
- **Tables:** `tabs` (outlet, label, status open | billed | void) and `tab_items` (the lines, `round`, `void`). `POST /api/tabs` opens one (one open table per label per outlet); `POST /api/tabs/:id/items` adds a round and returns its KOTs; `.../items/:item/void` and `/api/tabs/:id/void` need a supervisor's PIN once items are on the table and return CANCEL KOTs; `POST /api/tabs/:id/bill` calls `createOrder()` with the `tab` option (no new KOTs), stores `orders.tab_id` and `table_label`, links the table's KOTs to the order and closes the table. Opening, adding and billing need an open business day.
- **Printing:** the till prints the bill and the KOTs in one print job, each on its own page (`.page`), when `kot_auto_print` is on.
- **Bill layout:** the thermal bill shows `legal_name`, `fssai` and GSTIN in the header; bill number, date-time, source, pay mode, take-away or table; item rows; CGST/SGST per rate; round-off; amount due; KOT numbers. Bills made with prices that include GST print pre-tax prices and add GST back. `POST /api/orders/:id/printed` counts prints (`orders.bill_prints`); later prints say *Duplicate Copy*.
- **Short codes:** `products.code` (unique). On start-up, products without one get the next number from 100 in category and name order; new products get MAX+1 unless a code is typed. The till's search matches codes when the text is all digits, and Enter on an exact code adds the item.
- **Weighed items:** `products.by_weight` marks items priced per kg. The till asks for the weight and sends `qty` in kg to 3 decimals (0.375); weighed lines are never merged. Bills print the weight as the quantity.
- **Round-off:** with `round_off` on, `createOrder()` rounds walk-in totals to the rupee and keeps the difference in `orders.round_off`; the till's cart shows the same.

## 4.23 Recording added for reports (Oct 2026)

Orders carry `pax`, `served_by`, `counter`, `tip`, `tip_method`, `waived`, `platform`, `platform_order_no` and `platform_commission`; lines carry `nc` and `nc_reason` and `returned_qty`. A **sales return** is a separate order with status `return` pointing at the original, numbered as a credit note. `order_audit` logs reprints, cancels, payment changes, payments after print, items off after KOT, table cancels, waive-offs and returns. Products gain `item_group`, `brand`, `tags`, `commission_pct` and `commission_amt`; customers gain `locality` and `wallet_balance`. New tables: expenses, feedback, gift cards and their transactions, wallet transactions, KOT done times.

## 4.24 Stores and purchasing (inventory)

- **Tables:** `materials` (brand and item name, category, stock unit, purchase unit and conversion, approved supplier 1 and 2, minimum and danger levels, average cost), `material_stock` per outlet, `material_moves` (every movement with type and value), `recipes` / `recipe_items`, `suppliers` (owner-confirmed, daily supplier flag), `purchases` / `purchase_items`, `supplier_payments`, `purchase_orders` / `po_items`, `material_indents` / `material_indent_items`, `material_transfers` / `transfer_items`, and `stock_audits` / `stock_audit_items`. A sale deducts its recipes; average cost updates on each purchase and is never typed (R61).
- **Approval (R51, R62, R63):** the setting `po_approval_limit` (₹500 to start, owner only) is checked against the supplier's total for the day including GST and cartage. Up to it a PO approves itself; above it, or for a new or unapproved supplier, only the owner (`po_approve`) approves or rejects. `po_required` makes a PO compulsory for approved suppliers.
- **Receiving (R64):** goods are never refused. An approved supplier's goods without a PO are saved as *Urgent, no PO* with a reason and name, and can't be paid until the owner reviews the bill (`POST /api/inv/purchases/:id/review`); other exceptions go on the review list without holding payment.
- **Excel (R65):** `/api/inv/materials/template.xlsx`, `/export.xlsx`, and `import/preview` then `import/confirm`; nothing saves until the file has no errors, and existing stock and average price never change.
- **Month-end audit (R66):** blind counts per location, locked on submit, reasons above `audit_reason_above`, owner approval that corrects stock and locks the month against backdated bills.
- **Separation (R68):** the purchase manager doesn't receive the bake list, finished goods or recipe costing; the owner views but changes only the purchasing decisions (R57).

## 4.25 Online platforms, wallet, gift cards, offers, e-invoice

Platforms and commission % are settings; platform orders are entered by staff and paid with method `online`. Wallet and gift-card payments are checked against the balance in the same transaction as the sale. Offers can be automatic and buy-get; the server works out the best offer for the cart (`/offers/check`) and again at checkout. E-invoice builds NIC schema 1.1 JSON; the IRN, acknowledgement and signed QR are stored by hand, and the receipt draws the QR as SVG. Pax, waiter, tip and platform details are recorded only when the `feature_bill_extras` setting is on (off by default, R81).

## 4.26 Estimates, held bills and the cashier

- **Estimate (R3):** `POST /api/orders` from a user without `bill.collect` doesn't create an order. It runs `createOrder()` inside a transaction that is rolled back, to price the bill exactly as the invoice will read, and stores the result in `estimates` (`estimate_no` from 1 per outlet and business day, `kind` normal | due | comp, frozen `body` and `preview`, reserved `stock`, `taken_by`, `approved_by`). Status moves `open` → `converted` | `returned` | `voided`.
- **Cashier (R35, R36):** `POST /api/estimates/:id/convert` runs `createOrder()` for real with the payments (or the acceptance for due and complimentary bills), issues the invoice number, makes the KOTs and moves stock, and sets `orders.estimate_id` and `accepted_by`. `.../return` (with a reason) puts it back in `held_carts` under the same number (`from_estimate_id`); `.../void` (with a reason) releases the stock. Neither needs a PIN. A changed menu price sends an estimate back to the biller.
- **Held bills (R4–R6):** `held_carts` per outlet (`/api/held-carts`, resume, delete with a reason). Holding gives no number, takes no money and doesn't touch stock.
- **Day close:** `POST /api/day/eod/prepare` refuses while held bills, open estimates or unsettled cashier balances exist (R6, R35). `POST /api/day/eod/approve` needs the PIN of someone with `oversee` (finance or the owner), and with maker-checker a different person from the preparer.
- **Rush-hour cashiers (R38):** `GET /api/rush-cashiers` and `POST /api/rush-cashiers/:id` (permission `finance`) add or remove the cashier role on a biller, each change written to `staff_audit`.
- **My business (R84):** the biller's home tile counts bills and orders they took, at the total including GST and delivery, today and this month: estimates once converted, cake orders once the advance is paid and at their final value after settlement, without complimentary and cancelled bills, and returns against the original biller.

## 4.27 Production module

- **Bake list (R85):** `GET /api/production` for a date returns one column per shop with a sent indent (drafts don't count), wholesale and standing orders, and the total; it names shops that haven't indented. Shops' pre-orders aren't added on top. A bakery with no central kitchen keeps its own pre-orders on the list. Custom cakes, customer details and deco tickets are left out.
- **Sponges (R86):** each paid cake order adds one sponge per flavour row and weight, eggless apart, with total kg; no names or messages. It prints with the bake list.
- **Finished goods (R55, R58):** baked stock into the kitchen, shop indents by dispatch slot, dispatch of the real quantities (`transfer_out`), stock sent unasked, and receipt and count by the shop's supervisor (`transfer_in`), with differences kept.
- **Material indents (R53, R54):** `material_indents` / `material_indent_items` from the production manager, filled by the purchase manager as transfers.
- **Owner view (R57):** `back_view` lets the owner and finance read every production screen; writes need `production`, `purchase` or `materials`.

## 4.28 Variations, add-ons and the menu upload

- `product_variations` and `product_addons` (name, price, sort; up to 4 and 5 per item). An item with variations has no base price, isn't stock-tracked or sold by weight, and can't be in a bundle. `products.food_type` is Veg, Non-veg or Eggless (R78).
- The server prices each line from the menu, never from the browser: the variation's full price plus add-ons, GST following the item. Lines read *Item (Variation)* with *+ Add-on* below. A table keeps the price the kitchen was sent.
- Variations are on the till only for now (T21): not in the online shop, wholesale, bundles or indents.
- **Upload:** `POST /api/products/upload/preview` then `/confirm`. One row per item keyed by the serial number (the short code); one bad row stops the file; nothing is deleted and stock never changes. The format and current menu download as Excel.

## 4.29 Features per bakery and tables on every screen

- **Features (R60, R81):** settings `feature_tables`, `feature_bundles`, `feature_timeclock` (on unless set to 0) and `feature_bill_extras` (off unless set to 1). The first three hide their screens and the API refuses their routes (`FEATURE_ROUTES`); with bill extras off, pax, waiter, tip and platform are not recorded on a sale.
- **Tables (R76):** `public/tables.js` enhances every data table automatically: ten rows per page with *Showing 11–20 of 50* and page numbers, a filter per column heading, sorting by heading (numbers, dates and names each sorted correctly, blanks last), and **Print**, **Export PDF** (the browser's print window) and **Export CSV** taking every row the filters allow. Totals rows stay and hide while filtering; *Select all* ticks only rows the filters allow. Printed documents and entry tables opt out.

## 4.30 Finance workspace

- `/finance` (`public/finance.html`, `server/features/finance/`) runs on the same Express server and SQLite database, with its own tables (`finance_departments`, `finance_sessions`, `finance_attempts`, `finance_audit` and the registers) created by its own module, so they are not in Appendix A.
- **Sign-in (R87):** department PINs (Owner, Finance, Purchase, one per outlet cashier), hashed, server-managed sessions per department in HttpOnly cookies, throttled attempts, same-origin checks on writes. Each browser tab keeps its own department.
- **Registers:** vendor masters, purchase bills (maturity = bill date + credit days), supplier payments (oldest maturity first, excess as an advance, R106), employees, salary dues and running employee balances (R110), expenses with subcategories (R91), other receipts, cash and bank balances, budgets with owner approval (R90–R95), month openings (R103, R108), and cashier daily collections and petty cash that wait for finance to accept (R104, R111).
- **Free cash (R87):** actual cash and bank less, per supplier, the greater of matured unpaid bills and the amount above the acceptable credit limit. It is not a P&L.
- **Uploads (R113):** Excel/CSV bulk upload of purchase bills, supplier payments, salary payments and expense bills: up to 500 rows / 2 MB, preview with Ready / Blocked / Review, then an atomic import of Ready rows after a backup.
- **Owner only (R107):** activity trail, history & archive, month-end snapshot and department access.
- **Per bakery (R123):** a new workspace has zero budgets and no suppliers. First set-up (`POST /api/finance-workspace/setup`) takes `startMonth`, which can't move once there are records. `payOnPurchase` on a supplier records a bill's payment with the bill (R105). `salaryBudgetLine` names the budget line salary dues count against; with none chosen, the only salary line takes them. Screens, printed tables and the month report use `settings.bakery_name` (R125).
- **Saved imports (R124):** imported workbook and day book screens appear only when such records exist, and take shop names, dates and column names from them. There is no importer for a detailed budget plan.
- **Switch:** the finance API answers only when `FINANCE_WORKSPACE_ENABLED=1`.

## 4.31 Several sites and the BakeWise cloud (R69–R75, R112, R114–R121)

Stage 1 of `docs/multi-site-sync-plan.md` ("sales up") is built and tested on temporary databases. It is not in use at any shop yet, and the cloud runs on SQLite, or on hosted PostgreSQL (Supabase, R112, R121) when `HUB_DATABASE_URL` is set; the Supabase project exists but holds no real data yet. Sites never run PostgreSQL.

- **Two modes, one codebase.** The app is a *site* (default) or the *BakeWise cloud* (`SYNC_ROLE=hub`). A site records nothing for the sync until it is linked on **Sites & cloud copy** with the cloud's address, its site number and a site key. Billing never waits on the sync.
- **Outbox (Stage 0/1).** After linking, AFTER INSERT/UPDATE/DELETE triggers on the 24 synced tables (`SYNC_TABLES`: orders, items, payments, estimates, KOTs, tables, day and drawer records, expenses, stock, purchases, outlets, products) write the whole row as JSON into `sync_log` in the same transaction as the change. Everything already on the computer is queued once at linking. Each site numbers new records in its own range (site *n* from (*n* − 1) × 10,000,000,000; site 1 keeps its numbers, R115).
- **Sender.** Every 5 seconds (backing off to 30 s while the line is down) the site sends the oldest 300 entries to `POST /sync/v1/push` with its key as a Bearer token. Entries leave the outbox only after the cloud acknowledges them. On start, `catchUp` renumbers waiting entries if the cloud is already ahead (a computer restored from a backup).
- **Repeated actions (R114).** Money actions carry an `Idempotency-Key`; a repeat gets the stored answer (`request_keys`). Part payments carry `expect_paid` and are refused with 409 `CHANGED` if the amount paid has moved.
- **Receiver (R116).** One shared database for all bakeries: `hub_bakeries`, `hub_sites` (key kept only as a SHA-256 hash, `last_seq`, `resend`) and `hub_records` keyed by bakery, site, table and record. The bakery always comes from the key, never from the batch. A batch already received changes nothing; a batch starting after `last_seq` is refused with 409 `GAP`. Every read goes through `forBakery(id)`. On PostgreSQL, row-level security on `app.bakery_id` refuses another bakery's rows.
- **Head-office sign-in (R117).** `/cloud` (cloud only) with `hub_users` (Owner or Head office, one bakery each, scrypt password) and `hub_sessions` (cookie `bw_cloud`, only a hash kept, 12-hour idle). A new login or reset gets a one-time setup code (72 hours); the person sets their own password. Five wrong tries lock a login for 15 minutes; 20 from one address pause that address. `/api/cloud/*` always reads the signed-in login's bakery.
- **One-bakery export and restore (R118).** `exportBakery` writes one bakery (sites, logins, records) as gzipped JSON with a checksum; `restoreBakery` replaces or adds that bakery in one transaction after `readExport` has checked it. The previous state is saved to the backups folder first. Restored sites get `resend = 1`; their next push is answered `GAP` with `resend: true`, and the site queues everything it holds again (`resendAll`). A gap without `resend` stops the site.
- **WhatsApp count (R119).** Report `whatsapp` counts `whatsapp_messages` with status `sent` per outlet (the order's) and calendar month against `WA_INCLUDED` = 1,000. The table syncs to the cloud without `to_number`, `params`, `error` and `wamid` (`PRIVATE_COLUMNS`); `forBakery(id).whatsapp(month)` gives the per-outlet count on the operator's Sites screen.
- **Cloud database (R121).** `server/hub-db.js`: one async interface (`all`, `get`, `run`, `tx`, `asBakery`, `insertMany`, JSON helpers `j`, `jn`, `jpk`) over SQLite or PostgreSQL (`pg`, with `HUB_DATABASE_URL`). On PostgreSQL the server applies `server/sync-hub-postgres.sql` at start in schema `bakewise`; `asBakery(id)` runs a transaction as `bakewise_app` (NOLOGIN, NOBYPASSRLS) with `app.bakery_id` set, so row-level security limits it to that bakery; operator work uses the owner connection; invoices and restores take an advisory lock. Column types match SQLite so exports move between the two.
- **Bakery invoices (R120).** `server/hub-billing.js`: `hub_billing_settings` (seller details and prices), `hub_bakery_billing` (each bakery's legal name, GSTIN, address, state) and `hub_invoices` (one series per financial year, UNIQUE(fy, seq), issued inside `BEGIN IMMEDIATE`; status issued, paid or cancelled; seller, buyer and lines kept as JSON so later changes never alter an invoice). `draft` prices the subscription per outlet, the set-up fee (free for the first `free_setups` bakeries) and WhatsApp messages above the plan, applies CGST + SGST or IGST by state, and refuses a period, set-up or month already billed. `invoiceHtml` makes the printable tax invoice with the amount in words. Owners read their own at `/api/cloud/invoices`.
- **Still to come:** later stages (stock, cake orders, menu from head office), wallet, gift card, credit and loyalty needing the internet, and splitting the cloud into a few databases.

# 5. Data design

All data is in one SQLite database (default `data/cakeguru.db`). WAL mode allows the app and the command-line tools to read and write at the same time; foreign keys are enforced. Money is stored as decimal numbers rounded to two places; dates and times use the server's local time (`YYYY-MM-DD HH:MM:SS`).

Main relationships:

- `orders` → `order_items`, `payments`, `payment_requests`; an order may belong to a `customers` row and a `customer_addresses` row.
- `customers` (wholesale) → `customer_addresses`, `customer_menus` → `wholesale_menus` → `menu_items`, `standing_orders`, `credits`, `portal_users`.
- `cake_templates` → `cake_sizes` → `cake_size_exclusions`; `cake_selections` hold the pick lists.
- `bundles` → `bundle_groups` → `bundle_group_items`; `products` ↔ `departments` through `product_departments`.
- `users` → `sessions`, `time_entries`; `drawer_sessions` → `drawer_movements` and the payments taken during the session.
- `outlets` → `business_days` → `day_events`; `outlet_stock`, `outlet_products`, `stock_batches` and `stock_movements` per product and outlet; `dispatch_slots` → `indents` → `indent_items`.
- `orders` → `whatsapp_messages`; `payment_requests` carry the Razorpay link and payment ids.

The complete table list, generated from the schema in the code, is in Appendix A.

Schema changes are applied automatically at start: new tables use `CREATE TABLE IF NOT EXISTS`, new columns use `addColumn`, and new settings are added with `INSERT OR IGNORE`, so an older database is upgraded in place without losing data.

# 6. Interface design

## 6.1 Conventions

- JSON over HTTPS. Staff, portal and device identity use HttpOnly, SameSite=Strict cookies, marked Secure over HTTPS.
- Errors: `{ "error": "...", "code": "..." }`.

| Status | Code | Meaning |
|---|---|---|
| 400 | | Invalid input |
| 401 | `AUTH` | Not signed in or session expired |
| 401 / 403 | `DEVICE` | This device is not trusted for staff sign-in |
| 403 | `FORBIDDEN` | The role or right does not allow this; another person's supervisor or manager PIN can approve once |
| 403 | `NO_BILLING` | An admin without the Biller role tried to bill; no override |
| 403 | `CLOCK_ONLY` | User has no roles and can only use the time clock |
| 409 | `RULES` | Order rules broken; details listed; manager override possible |
| 409 | `DAY` | The business day is not open for this action (not started, or an earlier day not closed) |
| 429 | | Too many attempts or requests |

## 6.2 Public endpoints

Available without staff sign-in: the PIN, clock, enrol and logout endpoints under `/api/auth`, the dashboard sign-in and sign-out (`/api/auth/dash/login`, `/api/auth/dash/logout`, rate-limited), `/dashboard`, everything under `/api/shop` and `/api/portal` (the portal has its own login), `/pay/:token` and its `/go`, `/done` and `/qr.svg` pages, `/razorpay/webhook` (signature checked), `/.well-known/assetlinks.json`, `/shop`, `/portal`, the manifests and service worker, `/uploads/*` and `/healthz`.

The full list of endpoints, read from the code, is in Appendix B.

## 6.3 Integrations

| Integration | Direction | Details |
|---|---|---|
| UPI | Outbound link | `upi://pay` with the bakery's UPI ID, name, amount and order reference; QR code as SVG |
| Razorpay | Outbound API and inbound webhook | Payment links API; HMAC-SHA256 signatures on the redirect and webhook |
| WhatsApp Cloud API | Outbound | Template messages through Meta's Graph API with a permanent access token |
| SMTP | Outbound | Host, port, user, password and SSL set in Settings |
| Printing | Browser | Receipts, deco tickets, order forms, packing slips, reports and statements use the browser's print dialog |
| Excel, CSV | Download | Reports (Excel and CSV) and timesheets (CSV) |

# 7. Security design

| Threat | Control |
|---|---|
| Default or shared sign-ins | A new installation has no staff and no PIN (R122). The first owner is created once, only by a request from the server computer itself (loopback address, no proxy headers, same origin), or with `npm run first-owner`. Easy PINs are refused at that set-up |
| PIN guessing | PINs stored as salted scrypt hashes, looked up with an HMAC key. 5 wrong PINs pause that device for 1 minute; 30 wrong PINs across the shop in 15 minutes pause PIN sign-in for 15 minutes |
| Dashboard password guessing | Salted scrypt hashes; 5 failures per sign-in name pause it for 15 minutes; per-IP rate limit; optional one-time codes (TOTP) with replay protection |
| Staff screens exposed to the internet | Trusted devices: unknown devices never reach the PIN pad. Requests through a proxy or tunnel never count as local |
| Stolen phone or laptop | Remove the device in Staff → Devices; its sessions stop working at once |
| Session theft | Random tokens in HttpOnly, SameSite=Strict cookies, Secure over HTTPS; HSTS |
| Cross-site scripting | All output escaped; Content-Security-Policy allows scripts only from the site itself, with no inline scripts |
| Clickjacking | `frame-ancestors 'none'` and `X-Frame-Options: DENY` |
| Price tampering | Every price, tax, deposit and rule recalculated on the server |
| Spam and abuse of public pages | Per-IP rate limits (e.g. 6 shop orders per hour, 10 portal logins per 10 minutes), a spam trap on the order form, 5 MB photo limit |
| Privilege misuse | Role-based permissions on every route; overrides record the approving manager |
| Data loss | Transactions, WAL, nightly verified backups, an offsite copy and a tested restore |
| Forged payment confirmations | Razorpay redirects and webhooks are accepted only with a valid signature; the amount comes from the server's own request |
| Secrets | The SMTP password, Razorpay secrets and WhatsApp token are never sent back to the browser; device and setup codes are stored only as hashes |
| Unchecked closing of the day | End of Day approval needs the finance manager's or owner's PIN and, with maker-checker on, a different person; every step is in `day_events` |

Personal data held: customer names, phone numbers, email addresses, delivery addresses, birthdays, GSTINs, WhatsApp consent and order history; staff names and working hours. Card data is never stored: online payments are taken on Razorpay's pages, and UPI payments go directly from the customer's app to the bakery. Phone numbers are shared with Meta only for customers who opted in to WhatsApp messages.

# 8. Quality attributes

| Attribute | How it is met |
|---|---|
| Availability | Restarts automatically (scheduled task, systemd or Docker); `/healthz` for uptime monitors; on the shop PC the till works without the internet |
| Performance | One SQLite file on local disk; typical requests take a few milliseconds; fine for a bakery business with several counters and outlets on one server |
| Recoverability | Restore from any backup in minutes; the replaced database is kept |
| Maintainability | Small codebase with no build step; schema upgrades are automatic |
| Portability | Runs on Windows, Linux and macOS with Node.js 22.13 or newer, or in Docker |

# 9. Constraints and known limitations

- **One server per bakery business at the shops today.** SQLite supports one running instance. Several outlets share that server, so outlets away from it need the internet to reach it. Site servers with a cloud copy have their first stage built but not in use (section 4.31).
- **Finance shops and sign-ins.** The finance workspace's shop list and its department sign-ins (including one cashier each for two shops, and a central store) are still fixed in the program. A bakery can't change them yet, so check that they fit before offering the workspace.
- **Branding.** A bakery can't yet set its own logo or colours, and WhatsApp template names are fixed (they start with `cg_`) and must be created with those names in the bakery's WhatsApp account.
- **Fixed for every bakery.** Role names and their powers, the bill layout and invoice number pattern, and several kitchen steps are the same for every bakery.
- **Variations are till-only** (T21): not yet in the online shop, wholesale, bundles or indents, and recipes don't differ by variation.
- **Labels** are not built; decided per client (R56).
- **Payments to the bakery's own UPI ID** are confirmed by staff with *Mark paid*; only Razorpay payments are confirmed automatically.
- **Integrations need the client's accounts.** Razorpay, WhatsApp (Meta Business, approved templates) and the Play Store listing are set up with the client's own accounts and tested live at go-live.
- **Browser printing.** No direct printer, cash-drawer or barcode-scanner drivers; receipts use the browser's print dialog.
- **Needs the server.** Staff devices must reach the server; the installed apps show an offline page but cannot sell without it.
- **Email** has been tested with a test transport; confirm with the client's real SMTP account at go-live.
- **Time zone** comes from the server (`TZ`), which must match the shop's.
- **Swiggy / Zomato and e-invoice are manual.** Platform orders are keyed in at the till, and IRNs are generated on the government portal and typed back in; live API links need the client's own aggregator and GSP accounts.

{{pagebreak}}
# 10. Appendix A: data dictionary

Generated from the set-up code now in `server/db/`. "→ table" marks a reference to another table.

{{data_dictionary}}

# 11. Appendix B: API endpoints

Generated from `server/index.js` before its routes moved to `server/features/`.

{{api_list}}
