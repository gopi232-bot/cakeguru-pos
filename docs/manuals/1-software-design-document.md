---
title: Software Design Document
subtitle: Architecture, data, interfaces and security
doc_id: CG-SDD
audience: Technical staff, IT partners, auditors
---
# 1. Introduction

## 1.1 Purpose

This document describes how Cake Guru POS is built: its architecture, the main modules, the data it stores, the interfaces it exposes, and how it is secured, backed up and deployed. It is the technical reference for anyone who installs, hosts, maintains or audits the system.

## 1.2 Scope

Cake Guru POS is point-of-sale and order-management software for bakeries. One installation serves one bakery business: one shop, or several shops and a central kitchen on the same server. It covers:

- walk-in sales at the counter, with split payments and change calculation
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

# 2. System overview

## 2.1 Users and external systems

| Actor | Uses | Through |
|---|---|---|
| Counter staff (biller) | Till, orders, customers, hand-over, drawer, stock, Start / End of Day | POS (`/`) on the outlet's PC or tablet |
| Wholesale order taker | Wholesale orders, standing orders | Dashboard (`/dashboard`) |
| Manager | Overrides and End of Day approval at the outlet; products, reports, money, timesheets | POS and dashboard |
| Admin (owner) | Everything, including settings, staff, devices and backups | Dashboard (and POS) |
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
| Staff apps | One single-page app in vanilla JavaScript (`public/app.js`) run in two modes: the POS (`index.html`, `data-app="pos"`) and the dashboard (`dashboard.html`, `data-app="dash"`) | Till, orders, production, wholesale, reports, settings |
| Online shop | `public/shop.html`, `shop.js` | Public ordering for retail customers |
| Wholesale portal | `public/portal.html`, `portal.js` | Ordering and invoices for wholesale customers |
| Payment page | Server-rendered HTML at `/pay/:token` | Amount, order summary, Razorpay button (if set up), UPI button and QR code |
| Installable apps | `manifest-*.webmanifest`, `sw.js`, `pwa.js`, `offline.html` | Home-screen install, app icons, offline page |
| Backup module | `server/backup.js` | Snapshots, pruning, extra copy, restore |
| Command-line tools | `scripts/` | Backup, restore, device setup codes |
| Libraries | `qrcode` (UPI QR codes), `nodemailer` (report email) | |

## 3.2 Source layout

| Path | Contents |
|---|---|
| `server/index.js` | Express app: security headers, authentication, every API route, reports engine, schedulers |
| `server/db.js` | Schema, migrations, demo seed, settings, transactions, PIN hashing, device codes |
| `server/paths.js` | Locations of the database, uploads and backups |
| `server/backup.js` | Backup, prune, extra copy and restore |
| `public/` | Staff app, shop, portal, styles |
| `scripts/` | `backup.js`, `restore.js`, `device-code.js` |
| `deploy/` | Docker Compose, Caddy, systemd, Cloudflare and Windows start-up files |
| `docs/` | Deployment guide and these manuals |

## 3.3 Request flow

1. The browser calls `/api/...` with JSON. Cookies carry the staff, portal or device identity.
2. Security middleware adds headers (CSP, HSTS over HTTPS, no framing).
3. For staff routes, the `/api` middleware checks the device is trusted, finds the session, and decides the permission the route needs (`any`, `sell`, `wholesale`, `manage`, `admin`). A manager PIN in the `x-manager-pin` header can approve a single request the user's role does not allow.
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

`orderRules` checks closed weekdays, closed dates, notice per product and per cake template, the cut-off time for tomorrow, seasons, and minimum deposits. `enforceRules` returns HTTP 409 with `code: "RULES"` and the list of problems, unless a manager's PIN approves the override. The approval, the reason and the manager's name are stored on the order.

## 4.5 Wholesale

- Accounts have addresses (each with a delivery charge), a credit limit, payment terms, an optional tax-exempt number and a suspend switch.
- Menus are price lists assigned to accounts. An item without a menu price costs retail minus the account discount; if two menus list an item, the lower price wins (`wholesalePricing`).
- Products can be wholesale-only and have a minimum quantity and step.
- Standing orders per address and weekday generate orders automatically. After the lock time, changes need a manager.
- **Mark delivered** turns orders into invoices due after the terms. Credits apply to an invoice or the account. Bulk payments pay the oldest delivered invoices first, or the ones selected; leftovers become account credit. Statements show opening balance, movements and closing balance.

## 4.6 Staff, roles and time clock

| Role | Permissions |
|---|---|
| Admin | admin, manage, wholesale, sell, kitchen, dispatch (no billing rights) |
| Manager | manage, wholesale, sell, kitchen, dispatch |
| Biller (stored `biller`; old `cashier` is read as Biller) | sell |
| Wholesale | wholesale |
| No role | Time clock only |

**Rights.** On top of the route permission, `requiredRights(req)` names the fine-grained rights a request needs (`RIGHT_GROUPS`: billing `bill.sale`…, discounts `disc.code`…, cash `drawer.use`…, `day.start`, one `rep.` right per report group, `prod.edit`). `rightsOf(user)` = the roles' defaults (`ROLE_RIGHTS`: admin all but Billing, manager all, biller Billing + Discounts + Cash & day) plus per-user overrides stored as differences in `users.rights` (JSON `{right: true|false}`). A missing right returns 403 `FORBIDDEN`; the `x-manager-pin` header approves it only for a user with `manage` who is not the requester. `billingBarred()` (admin without biller) returns 403 `NO_BILLING` for any billing right, with no override, and billing rights can't be ticked for such a user. Every role or rights change writes `staff_audit` (`user_id`, `at`, `by`, `what`), read by `GET /api/staff/:id/history`; `GET /api/rights` returns the catalogue and role defaults. A one-time migration (setting `roles_v2`) renamed cashier to biller and removed biller from admins. Without `drawer.expected` the drawer's expected cash is returned as `null` (blind count).

Roles stack. Each user signs in with a personal 4–8 digit PIN. Sessions last 12 hours, and the till locks after a set number of idle minutes. The time clock records clock-in, breaks and clock-out; managers can correct entries with a required reason.

## 4.7 Reports and cash drawer

- One report engine produces a model (summary cards, chart, tables) that is shown on screen, printed, exported to CSV and emailed.
- Every report can use *ordered*, *handed over* or *paid* dates, and (with several outlets) all outlets or any set of them. 38 reports in seven groups (Sales, Items, Tax, Customers & dues, Control, Staff & kitchen, Stock), matching Petpooja's report set for the data Cake Guru records (see `petpooja-reports-gap.md`).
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
- **End of Day** blocks the close until all due orders are handed over, moved or marked no-show, and the drawer is counted. It records UPI and card totals against the till (a difference needs a note) and a leftover count per stock-tracked product with waste, reason and staff use. Approval needs a manager's PIN (and, with maker-checker on, a different person from the preparer). It then applies the stock deltas to the closed day, clocks everyone out, snapshots the day's summary, records an event, and takes a backup.
- **Send back** and **reopen** return the day to `open` and clear the late flag on that day's records. All steps are kept in `day_events`.
- **Stock movements** (`stock_movements`) record every change to finished-goods stock: baked, received, sale, refund, waste, staff use, count correction, adjustment. They feed the Wastage and Stock movements reports and the per-product history.

## 4.13 Outlets and central production

- `outlets` are shops or central kitchens; a shop may be `supplied_by` a kitchen. Each request runs in an **outlet context** taken from the staff session (set at sign-in from the device's outlet, the person's home outlet, or outlet 1; managers can switch).
- Per outlet: `business_days` (unique per outlet and date), `drawer_sessions`, `orders.outlet_id`, `time_entries.outlet_id`, `outlet_stock` (with `products.stock` kept as the total), `stock_batches.outlet_id` and `stock_movements.outlet_id`. The business-day triggers stamp each record with its own outlet's day; payments follow their order's outlet and drawer.
- `outlet_products` holds an outlet's menu exceptions: not sold, an outlet price, and par stock. The till and the online shop list products with the outlet's price; copy-menu and bulk price changes write these rows.
- `dispatch_slots` (kitchen, dispatch time, cut-off time and days before) and `indents` / `indent_items` (requested, dispatched, received quantities; draft → submitted → dispatched → received). Submitting after the cut-off needs a manager's PIN (`late_ok_by`). Dispatch moves stock out of the kitchen (`transfer_out`); receipt moves it into the shop (`transfer_in`).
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

- The staff app (`/`), online shop (`/shop`) and portal (`/portal`) each have a web manifest and icons, so they install on Android from the browser.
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
- **POS:** PIN sign-in, only on trusted devices (section 4.10). **Dashboard:** `users.login` (email or 10-digit mobile, unique) and `users.password_hash` (salted scrypt); no trusted-device check. Only users with the *wholesale* permission (admins, managers, wholesale staff) can sign in; the check repeats on every request, so removing a role ends access.
- **One-time codes:** TOTP (RFC 6238, SHA-1, 6 digits, 30 s, ±1 step). The secret is in `users.totp_secret`; `totp_last` stores the last step used so a code can't be replayed. Set-up returns an `otpauth://` URI and a QR code; codes are switched on only after a correct code.
- **Lock-out:** five wrong passwords or codes for one sign-in name pause it for 15 minutes; a per-IP limit applies too. A new password, a changed sign-in or an admin reset ends that person's other dashboard sessions.
- **Home** (`GET /api/dashboard`, managers): per active outlet, the business-day state, today's counter sales, orders taken, payments by method, pickups due and ready, low stock, items at best-before, open indents and whether a drawer is open; plus quotes awaiting a deposit, overdue wholesale invoices and seven days of sales.
- `npm run set-login` sets a sign-in and password from the server console (first owner, or a locked-out admin).

## 4.20 Discount codes, due bills and complimentary bills

- **Discount codes:** table `discount_codes` (`code` unique, `name`, `kind` = `pct` | `flat`, `pct`, `amount`, `needs_mobile`, `active`). Only admins create or change them (`/api/discount-codes`); the till reads the active ones. `createOrder()` refuses a typed-in `discount` and works the discount out from the code: `subtotal × pct / 100`, or the flat `amount` capped at the subtotal (stored in `orders.discount_flat`), plus any loyalty reward. A code with `needs_mobile` requires a 10-digit mobile, stored in `orders.discount_ref` (and `discount_ref_name` when it matches a staff sign-in). The order also keeps `discount_code` and `discount_pct`. A STAFF 10 % code is created once on first start.
- **Due bills:** walk-in sales with `orders.bill_kind = 'due'`. They need `bill_name` and `bill_phone`; the customer is found by mobile or created. They may be part-paid (never fully paid). They are fulfilled at once (stock goes out) and the balance is collected with the normal payments endpoint. `GET /api/orders?due=1` lists those still owed.
- **Complimentary bills:** `bill_kind = 'comp'`. They need a reason (`comp_reason`) and a manager's PIN (`override_by`). `discount = subtotal`, so the total, tax and taxable value are 0. Stock leaves as kind `complimentary`. The setting `comp_daily_limit` caps their value per outlet per day; over it only an admin's PIN approves (`409 COMP_LIMIT`).
- **Reporting:** the sales summary shows discounts without complimentary value, and complimentary value separately. Items sold count complimentary items with no revenue. The End of Day report adds due bills still owed and complimentary value. The *Discounts, dues & complimentary* report (`concessions`) lists each discounted bill with the staff mobile, each complimentary bill with value at price and cost, and each due bill with what is still owed.

## 4.21 Cake order form, kitchen and dispatch

- **Lists:** `cake_flavours` (name, price per unit), `cake_addons` (name, `charge` fixed | per_unit | dynamic, price, unit, `gst_rate`) and `cake_album` (photo, category, name). Managers edit them through `/api/cake-flavours`, `/api/cake-addons` and `/api/cake-album`; `GET /api/cake-menu` returns them with the units, cake types and the staff who can take orders.
- **Taking an order:** `POST /api/cake-orders` (till staff) builds the lines on the server: one cake line (`details.kind = 'cake'`, `version: 3`, flavour rows with quantity and unit, cake type, message, photos, album picks, guest and chef notes, voice notes) priced as the sum of quantity × flavour price, and one line per add-on (`kind = 'cake_addon'`, taxed at its own GST rate; per-unit add-ons default to the total cake quantity). It then calls `createOrder()` with the `cake` option, which also charges delivery & packing on take-away. `createOrder()` refuses version-3 cake or add-on lines from anywhere else. Guest by mobile is found or created; the advance is a payment; the deposit rule and order rules apply as for other orders.
- **Order fields:** `orders.stage` (`punched` → `inprocess`), `kitchen_by` (deadline, defaults to the delivery time), `order_taken_by`, `recipient_name`, `recipient_phone`, `delivery_note`; the delivery time is kept in `pickup_window` as `HH:MM`.
- **Modify:** `PUT /api/cake-orders/:id` (managers) replaces the lines and totals while the order is a quote or open, keeps payments, re-applies the discount code's percentage and refuses a total below what was paid.
- **Straight to the kitchen:** a confirmed (open) cake order is on the kitchen board at once with stage `punched` (shown as *Waiting*). A chef takes it with `POST /api/cake-kitchen/:id/pick`, or a manager gives it to a kitchen-role user with `POST /api/cake-kitchen/:id/assign` (`GET /api/cake-kitchen/chefs` lists them); either sets stage `inprocess` and `orders.chef_id`, `chef`, `chef_at`. A cake picked by one chef can't be picked by another.
- **Kitchen:** `GET /api/cake-kitchen` (permission `kitchen`) returns waiting and in-progress cake orders (and today's prepared ones) with the chef, without prices, phone numbers, address or the guest note; `POST /api/cake-kitchen/:id/prepared` sets the order ready (and records the chef if nobody picked it).
- **Dispatch:** `GET /api/dispatch` (permission `dispatch`) lists ready delivery orders with address, recipient and balance; `POST /api/dispatch/:id/delivered` takes the balance and fulfils the order (shared `fulfilOrder()`).
- **Roles:** new roles `kitchen` (permission `kitchen`) and `dispatcher` (permission `dispatch`); admins and managers also hold both. A user without `sell` or `wholesale` is refused every general read (orders, customers, products…) except sign-in, settings, outlets and the business day.

## 4.22 Invoice numbers, KOTs and dine-in tables

- **Invoice numbers:** `issueInvoice(id)` runs when an order becomes `fulfilled` (in `createOrder()` for walk-in sales and in `fulfilOrder()`). It sets `orders.invoice_no` = `FY/CODE/MM/NNNN` (FY from April, CODE = the outlet's `code` in capitals, else `O<id>`), with `invoice_month` (`YYYY-MM`) and `invoice_seq`; a unique index on `(outlet_id, invoice_month, invoice_seq)` keeps the series gap-free per outlet and month. Older bills keep no number and show their order id. Order search also matches the end of the bill number.
- **Counters:** `kitchen_counters` (name, `categories` JSON list, active, sort). `/api/kitchen-counters`: GET for till staff, writes for managers; a category may belong to one active counter.
- **KOTs:** `makeKots()` groups lines by their product's category into counters and writes one `kots` row per counter: `kot_no` from `MAX + 1` for the outlet's current business date (so it restarts every business day), `kind` new | cancel, `items` JSON (name, qty, note, details; no prices), and the order or table it came from. Walk-in sales make them inside `createOrder()`; `loadOrder()` returns `o.kots`. `order_items.note` holds a kitchen note per line.
- **Tables:** `tabs` (outlet, label, status open | billed | void) and `tab_items` (the lines, `round`, `void`). `POST /api/tabs` opens one (one open table per label per outlet); `POST /api/tabs/:id/items` adds a round and returns its KOTs; `.../items/:item/void` and `/api/tabs/:id/void` need a manager's PIN once items are on the table and return CANCEL KOTs; `POST /api/tabs/:id/bill` calls `createOrder()` with the `tab` option (no new KOTs), stores `orders.tab_id` and `table_label`, links the table's KOTs to the order and closes the table. Opening, adding and billing need an open business day.
- **Printing:** the till prints the bill and the KOTs in one print job, each on its own page (`.page`), when `kot_auto_print` is on.
- **Bill layout:** the thermal bill shows `legal_name`, `fssai` and GSTIN in the header; bill number, date-time, source, pay mode, take-away or table; item rows; CGST/SGST per rate; round-off; amount due; KOT numbers. Bills made with prices that include GST print pre-tax prices and add GST back. `POST /api/orders/:id/printed` counts prints (`orders.bill_prints`); later prints say *Duplicate Copy*.
- **Short codes:** `products.code` (unique). On start-up, products without one get the next number from 100 in category and name order; new products get MAX+1 unless a code is typed. The till's search matches codes when the text is all digits, and Enter on an exact code adds the item.
- **Weighed items:** `products.by_weight` marks items priced per kg. The till asks for the weight and sends `qty` in kg to 3 decimals (0.375); weighed lines are never merged. Bills print the weight as the quantity.
- **Round-off:** with `round_off` on, `createOrder()` rounds walk-in totals to the rupee and keeps the difference in `orders.round_off`; the till's cart shows the same.

## 4.23 Recording added for reports (Oct 2026)

Orders carry `pax`, `served_by`, `counter`, `tip`, `tip_method`, `waived`, `platform`, `platform_order_no` and `platform_commission`; lines carry `nc` and `nc_reason` and `returned_qty`. A **sales return** is a separate order with status `return` pointing at the original, numbered as a credit note. `order_audit` logs reprints, cancels, payment changes, payments after print, items off after KOT, table cancels, waive-offs and returns. Products gain `item_group`, `brand`, `tags`, `commission_pct` and `commission_amt`; customers gain `locality` and `wallet_balance`. New tables: expenses, feedback, gift cards and their transactions, wallet transactions, KOT done times.

## 4.24 Inventory

`materials` (raw / semi-finished, unit, category, reorder level, average cost), `material_stock` per outlet, `material_moves` (every movement with type and value), `recipes` / `recipe_items` (for an item or a semi-finished material), `suppliers`, `supplier_payments`, purchase bills and returns, purchase orders with `po_items` (maker-checker approval), and `material_transfers` / `transfer_items` between outlets. A sale deducts its recipes; average cost updates on each purchase.

## 4.25 Online platforms, wallet, gift cards, offers, e-invoice

Platforms and commission % are settings; platform orders are entered by staff and paid with method `online`. Wallet and gift-card payments are checked against the balance in the same transaction as the sale. Offers can be automatic and buy-get; the server works out the best offer for the cart (`/offers/check`) and again at checkout. E-invoice builds NIC schema 1.1 JSON; the IRN, acknowledgement and signed QR are stored by hand, and the receipt draws the QR as SVG.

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
| 403 | `FORBIDDEN` | The role or right does not allow this; another person's manager PIN can approve once |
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
| Unchecked closing of the day | End of Day approval needs a manager's PIN and, with maker-checker on, a different person; every step is in `day_events` |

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

- **One server per bakery business.** SQLite supports one running instance. Several outlets share that server, so outlets away from it need the internet to reach it (normally a cloud server).
- **Payments to the bakery's own UPI ID** are confirmed by staff with *Mark paid*; only Razorpay payments are confirmed automatically.
- **Integrations need the client's accounts.** Razorpay, WhatsApp (Meta Business, approved templates) and the Play Store listing are set up with the client's own accounts and tested live at go-live.
- **Browser printing.** No direct printer, cash-drawer or barcode-scanner drivers; receipts use the browser's print dialog.
- **Needs the server.** Staff devices must reach the server; the installed apps show an offline page but cannot sell without it.
- **Email** has been tested with a test transport; confirm with the client's real SMTP account at go-live.
- **Time zone** comes from the server (`TZ`), which must match the shop's.
- **Swiggy / Zomato and e-invoice are manual.** Platform orders are keyed in at the till, and IRNs are generated on the government portal and typed back in; live API links need the client's own aggregator and GSP accounts.

{{pagebreak}}
# 10. Appendix A: data dictionary

Generated from `server/db.js`. "→ table" marks a reference to another table.

{{data_dictionary}}

# 11. Appendix B: API endpoints

Generated from `server/index.js`.

{{api_list}}
