# Cake Guru POS

**Updated local workflow application:** http://127.0.0.1:3100 implements the biller/cashier, combined-role, cake/icing, recipe/stock, Finance/day-end and privacy workflows, with PDF/provider adapters. Run `npm run dev:next` after starting and migrating the local database. Providers are disabled by default; image uploads are excluded. See [startup/runbook](docs/local-development-runbook.md) and [verified sprint status and remaining release work](docs/sprint-execution-status.md). It is not a full legacy replacement or an enterprise-certified release. The original application below remains separate.

Point of sale and order management for a bakery: walk-in sales, future orders with custom cakes, pickup and delivery handover, production lists, wholesale standing orders, and loyalty.

## Run it

Requires Node.js 22.13 or newer (it uses the built-in `node:sqlite`).

```bash
npm install
npm start
```

Open http://localhost:3000 for the **POS** and http://localhost:3000/dashboard for the **dashboard**. On a tablet on the same Wi-Fi, use `http://<this-pc's-IP>:3000`.

Give the owner a dashboard sign-in once: sign in to the POS with the Owner PIN, then **Staff → Edit** yourself (email or mobile and a password). On a server, `npm run set-login -- "Owner" owner@yourbakery.in <password>` does the same.

The first start creates `data/cakeguru.db` with demo products, cake options, customers and wholesale accounts. Delete that file to start over.

**Demo bakery for prospects:** "Sunrise Bakes" is a made-up bakery with three outlets, two weeks of sales, cake orders, kitchen stock and purchasing, kept in `data/demo/` and the `bakewise_demo` PostgreSQL schema. It never opens the shop's own data.

- `npm run demo:reset` (or double-click **`Reset demo.cmd`**) rebuilds it from scratch with today's dates. Do this before every demo.
- `npm run demo` runs it: the till on http://localhost:3300 and the owner dashboard on http://localhost:3310/dashboard. The logins for each role are in `data/demo/DEMO-LOGINS.txt`.
- **Online (free):** double-click **`Start demo.cmd`**. It runs the demo bakery behind a temporary Cloudflare link, copies the shop link and opens it. The link changes each time and works until you press Enter in that window. It needs `cloudflared` (`winget install --id Cloudflare.cloudflared`).

**WhatsApp updates:** order confirmed, payment link, payment received, ready and a reminder the day before, sent through the official WhatsApp Cloud API to customers who agreed. Set up in Settings → WhatsApp updates; templates and steps in [docs/WHATSAPP.md](docs/WHATSAPP.md).

**Android apps:** counter staff (`/`), owners and managers (`/dashboard`), customers (`/shop`) and wholesale buyers (`/portal`) can install the app from Chrome once it is online over HTTPS. Play Store packaging is ready in `deploy/android/`; see [docs/ANDROID.md](docs/ANDROID.md).

**Going online** (shop, portal and payment links for customers): see [docs/DEPLOY.md](docs/DEPLOY.md) for hosting, HTTPS, trusted staff devices and backups.

## Two apps: POS and dashboard

One server and one database, two front ends:

| | **POS** (`/`) | **Dashboard** (`/dashboard`) |
|---|---|---|
| For | Counter staff and bakers at each outlet | Owner, managers, office and wholesale staff |
| Sign-in | Personal PIN, only on trusted shop devices | Email or mobile + password, optional one-time code from an authenticator app; works from anywhere |
| Shop outlet | Today, New Sale / Order, Production, Orders, Stock, Customers, Indents, Start / End of Day, cash drawer | |
| Kitchen outlet | Production, Orders, Stock, Indents (dispatch) | |
| Everything else | | Home (every outlet at a glance), Orders, Customers, Wholesale, Products, Outlets, Reports, Days, Staff, Settings |

- **Who gets the dashboard:** admins, managers and wholesale staff with a sign-in set by an admin (**Staff → Edit**). Cashiers use the POS only. Wholesale staff see only Wholesale (plus Orders and Customers).
- **Home** shows each outlet's business day (open, not started, not closed, waiting for approval), today's sales, orders taken, money in by method, pickups due, low stock, and a 7-day trend, with a *Needs attention* list (unclosed days, End of Day approvals, expiring stock, indents, quotes waiting for a deposit, overdue wholesale invoices).
- **Security** (🔐 in the dashboard): change your password, and turn on **one-time codes** by scanning a QR code with Google Authenticator, Microsoft Authenticator or Authy. Five wrong tries pause that sign-in for 15 minutes; a code can't be used twice. An admin can reset someone's password or turn off their codes (lost phone); both sign that person out of the dashboard.
- Managers in the POS can still approve overrides with their PIN, and End of Day is prepared and approved at the outlet. The dashboard keeps the history (**Days**).

## Daily flow

1. **Today:** everything due for pickup or delivery, by time window. Use **Ready** to pick a storage spot, and **Hand over** to collect the balance and mark it fulfilled.
2. **New Sale / Order:**
   - **Walk-in sale:** tap products, then Charge. Cash shows the change to give, and payments can be split.
   - **Future order:** choose a customer, pickup or delivery, date, window and address, then take a deposit or nothing.
   - **🎂 Custom cake:** one form for the whole order: flavour rows from the price list with quantity and unit, cake type, message, photos or album designs, guest and chef instructions, voice instructions, additional options (fixed, per kg or priced at order), the guest, delivery or take-away with a kitchen deadline and recipient, packing, discount code and advance. The server prices it from the lists. Orders go straight to the kitchen: **Waiting → Being made** (a chef picks it up, or a manager assigns a chef) **→ Ready** (the chef marks prepared) **→ Fulfilled** (dispatch or the counter).
3. **Printouts:**
   - **Deco ticket** (no prices, for decorators)
   - **Order form** (with prices, for the customer)
   - **Packing slip** (checkboxes, for packers)
   - **Receipt**

   Print several at once from Today or Orders.
4. **Production:** what to bake for a day, combining retail pre-orders and wholesale (including standing orders not generated yet), plus the custom-cake list and the **layer report**: sponge layers by flavour × size, fillings and frostings. It can be printed.

Set up the cake order form under **Cake menu** in the dashboard: the flavour price list, additional options and the design album. **Kitchen** and **Dispatcher** roles see only their own screen.

The online shop's cake designer uses the templates under **Products → Custom cakes**:

- **Templates:** for example round and sheet. Each one says whether stacked tiers are allowed.
- **Sizes:** price, servings, layers, extra-layer price, and the items a size doesn't offer.
- **Pick lists:** sponge, filling, frosting and decoration, each with an upcharge and a sort order.
- **Upcharges:** a flavour or filling upcharge is charged once per tier that uses it.

Photos are saved in `data/uploads/`.

**Bundles** (🧺 on the POS) are packs made of choice groups. Examples:

- **Cupcake 6-pack:** 6 cupcakes, at most 2 flavours, at least 3 of each.
- **Festive Cookie Tray:** butter cookies included, plus any 4 treats.
- **Breakfast Hamper:** 4 pastries and a loaf.

Each bundle uses one of three pricing modes:

- a **fixed price**
- the **sum of the items chosen**
- the **sum + a packaging & labour charge**

A walk-in sale takes the items inside the bundle off stock. Production counts those items, and the packing slip lists them. Create bundles under **Products → + New bundle**.

**Departments** (Products page) say who makes what:

- A product can be in several departments, for example cupcakes in both Pastry and Cakes & Decorating.
- Each cake template has one "made by" department.
- Production has a tab for each department. **Print by department** gives every team its own page, and the decorators' page includes the layer report.
5. **Loyalty:** customers earn points on handover and redeem rewards at checkout. Configure it in Settings.
6. **Kitchen orders and tables:** categories made to order belong to kitchen counters (Settings → Live kitchen). A bill prints one invoice with everything and one KOT per counter with only its items; KOT numbers restart each business day. **🍽 Table** keeps a dine-in tab: each round sends new items to the kitchen on a new KOT, and **Bill** makes one invoice. Bill numbers look like 26-27/GN/10/0001 (financial year / outlet code / month / number from 0001 each month).
7. **Discounts, due bills, complimentary:** the till gives only the owner's discount codes (Settings; STAFF 10 % asks for the staff mobile). **Due bill** records a pay-later sale with the customer's name and mobile; collect it from Orders → Dues. **Complimentary** gives items free with a reason and a manager's PIN, within an optional daily limit.

## Quotes, payment links and order rules

**Quotes**

- A future order paid below the **deposit needed to confirm** (Settings → Money, 25% by default) is saved as a **quote**. "Save quote" in the cart does the same thing on purpose.
- Quotes don't appear on Today or Production and don't count as sales.
- A quote becomes an order automatically once enough is paid, or a manager can confirm it.

**Payment links**

- Use **📲 Request payment** on an order to create a link for any amount, with a UPI QR code and a "Pay with a UPI app" button. Share it by WhatsApp or by copying it.
- **Online payment (Razorpay):** with API keys in Settings → Payments & links, the page also offers **Pay online** (UPI, cards, netbanking). Razorpay confirms the payment (signed redirect, webhook, and a status check when the page is opened) and it is recorded automatically. Without keys, or for payments to the bakery's own UPI QR, press **Mark paid** when the money arrives.
- Customers can only open the link if the app is reachable on the internet. Set its address in Settings → Payments.

**Order rules**

- Closed weekdays and closed dates (Settings), days' notice per product and per cake template, a cut-off time for tomorrow's orders, and **seasons** for festive items (Products).
- The cart warns as you build an order and offers the earliest valid date.

**Manager approval**

- Any rule can be overridden with a manager's own PIN. The order records the reason and who approved it.

## Wholesale

The **Wholesale** page has four tabs (Accounts, Orders, Invoices, Menus) plus a page for each account.

**Menus and prices**

- A menu is a price list assigned to one or more accounts.
- A menu item with a price uses that price. Without a price, the item costs retail minus the account's discount.
- If an account has two menus with the same item, the lower price wins.

**Products**

- A product can be **wholesale only** (hidden from the till).
- It can have a **minimum and step**, for example croissants: 10, then steps of 5.

**Accounts**

- Delivery addresses, each with its own delivery charge.
- Credit limit, payment terms in days, tax-exempt number, and a suspend switch.
- A weekly **standing order** grid for each address.

**Standing orders and lock time**

- Standing orders turn into real orders automatically a set number of days ahead (Settings → Wholesale).
- After the **lock time** (13:00 the day before delivery by default), changing an order needs the manager PIN. So do going over the credit limit and breaking the minimum/step.

**Invoices, credits and statements**

- **Mark delivered** turns orders into invoices, due after the account's terms.
- Add a **credit** to one invoice or to the account.
- **Receive payment** pays the oldest delivered invoices first, or the ones you tick. Leftover money is kept as account credit.
- **Statements** show opening balance, invoices, payments, credits and closing balance, and can be printed.

## Reports, GST and the cash drawer

**Reports** (managers): every report lets you choose a period and whether dates mean *ordered*, *handed over* or *paid*. You can print it, save it as a PDF, or export a CSV.

| Report | Shows |
|---|---|
| Sales summary | Totals, refunds, cancellations, a daily chart, top products, balances to collect, low stock |
| Transactions | Every order, or totals per day |
| Payments | By method, by staff, every payment (refunds shown as negative) |
| Items sold | By category or product; filter by department; can count what's inside bundles |
| Prices include GST | Settings → Money. When on, prices are what the customer pays and the bill shows the GST inside them; reports still give the taxable value. |
| GST summary | Taxable vs exempt value, CGST + SGST or IGST (Settings → Money), by day/month and by rate. Check with your accountant before filing. |
| GSTR-1 | B2B invoices (buyers with a GSTIN), B2C small by rate, HSN summary and nil-rated supplies, ready for the GST offline tool as CSV |
| Staff sales | Sales per person alongside hours from the time clock |
| Discounts & dues | Discounts by code with the staff mobile, complimentary bills (value at price and cost, reason, approver), and due bills still owed |
| Delivery sheet | Route by time window, with phone, address, items, cash to collect, and boxes / received-by columns. Till staff print it from **Today → 🚚 Driver sheet**. |
| Cash drawer | Every drawer session with its over/short |

**Saved and scheduled reports**

- ⭐ **Save** a report to rerun it later. Relative periods stay relative: "last month" is always the month before the run.
- Add a daily, weekly or monthly schedule. Runs collect in the 📥 **Report inbox**.
- Runs are emailed too if you set up a mail server in Settings → Reports email. Email delivery has only been checked with a test transport; try a real send once your SMTP account is in.

**Cash drawer** (bar on Today)

- **Open** the drawer with a float. Record **paid in / paid out** with reasons, and read an **X report** at any time.
- **Count & close** by notes and coins to get a printed **Z report** with expected cash, counted cash and over/short.
- Every payment taken while the drawer is open is attached to it.
- Cancelling a paid order asks how the money goes back, and a cash refund comes out of the drawer.

## Start of Day, End of Day and stock

**The business day** works like a bank's:

- Nothing can be sold or paid until someone does **Start of Day**: confirm the last day, enter the opening float (the drawer opens with it), and optionally the morning's bake.
- **End of Day** is a checklist for the closing staff: orders still due (hand over, move to tomorrow, or no-show), drawer count, UPI and card totals against the till, leftovers counted (waste with reasons, staff use, carry over), pending payment links, and who is still clocked in.
- The preparer submits it; a **different manager approves** with their PIN (maker-checker, can be switched off in Settings → Business day). Approval applies the stock counts and waste, clocks everyone out, takes a backup and produces the printable **End of Day report**.
- **Late sales:** after the close, the till keeps selling, but sales are recorded as late sales of that day, listed separately on its report and confirmed at the next Start of Day. They stop at the roll-over time (05:00).
- If a day was never closed, the next morning is blocked until a manager finishes it. Admins can reopen a closed day with a reason.

**Stock:** every change is a recorded movement (baked, received, sold, waste with reason, staff use, count, adjustment). Use **Products → Stock…** for one product, **Production → Add baked stock** for the morning bake, and the **Wastage** and **Stock movements** reports. Products can have a cost price to value waste at cost, and a **shelf life**: stock is then kept in dated batches used oldest first, expiring items are flagged on the till and offered as waste at End of Day, and the **Expiry** report lists every batch by best-before date.

## Several outlets and a central kitchen

One installation can run several shops and a central kitchen (**Outlets**, admins). With a single outlet nothing changes.

- **Each outlet has its own** stock (and expiry batches), cash drawer, Start / End of Day, Today list and menu. Orders, payments and clock-ins belong to an outlet; reports can show all outlets or one.
- **Working at an outlet:** a device can be tied to an outlet (Staff → Devices), staff can have a home outlet, and managers switch with the 📍 chip under their name.
- **Menus and prices:** per outlet, untick what isn't sold there, set an outlet price and **par stock**. **Copy this menu to…** other outlets, and **Change prices…** by % or amount, per category, rounded.
- **Dispatch slots:** runs from the kitchen (e.g. Morning run, leaves 06:00) with a cut-off (e.g. 20:00 the day before). Later changes need a manager's PIN.
- **Indents:** a shop asks its kitchen for stock for a date and slot; quantities are suggested as par minus stock. The kitchen sees every indent and the totals to make (also on its Production list), **dispatches** (stock leaves the kitchen), and the shop **receives** what arrived (stock comes in; any shortfall stays on record).
- **Online shop:** with several shops, customers choose where to collect; the menu and prices follow that shop.

## Online shop and wholesale portal

**Online shop** at `/shop` (works well on phones)

- Customers browse products, choose bundles, and **design a custom cake**: size and tiers, sponge, filling, frosting, decorations, message and an inspiration photo.
- They pick pickup or a delivery area, plus a date and time. The date picker respects closures, notice periods, seasons and the cut-off.
- The server re-prices everything and enforces every rule, so prices changed in the browser are ignored.
- The order arrives as a **🌐 Online quote** with a UPI payment link, for a deposit or the full amount (Settings → Online shop). **Today** shows a banner for orders waiting for payment.
- When the money arrives, press **Mark paid**. The order confirms itself, and the customer's tracking page updates.
- Untick **Sell in the online shop** on a product to hide it from the shop. Wholesale-only products never appear.

**Wholesale portal** at `/portal`

- On a wholesale account page, use **Portal access → Invite** to create a one-time link, valid for 7 days. Send it by WhatsApp or copy it. Use **New link** to resend it or reset a forgotten password.
- Contacts can order from their menus at their prices. Minimum quantities, lock time and credit limit are enforced, with no override.
- They can change upcoming orders until the lock time, see and print invoices and statements, and pay an invoice through a UPI link.
- Permissions are set per contact (order / invoices). Disabling a contact signs them out immediately.

**Security**

- Public pages are rate-limited, and the order form has a spam trap. Photo uploads are limited to 5 MB.
- Portal passwords are hashed. Sessions are separate from staff sign-in.

**Reaching customers:** customers can only use the shop, the portal and payment links once this app is reachable on the internet. Set its address in Settings → Payments & links.

## Staff, sign-in and time clock

**Signing in**

- The POS opens on a **PIN lock screen**. Everyone signs in with their own PIN, and whoever is signed in is recorded on orders, payments and deco tickets. The dashboard has its own password sign-in (see *Two apps* above).
- The till **locks itself** after a few idle minutes (Settings → Delivery & till) or with 🔒.
- Five wrong PINs lock PIN entry on that device for a minute. Thirty wrong PINs across the shop in 15 minutes pause PIN sign-in everywhere for 15 minutes.

**Trusted devices**

- Staff screens open only on the shop's own network, or on phones and laptops set up with a one-time code from **Staff → Devices** (admins). Everyone else sees a "set up this device" screen instead of the PIN pad.
- **Remove** a lost phone there and it is signed out at once. Lost every device? Run `npm run device-code` on the server.
- Both switches are in **Settings → Security & backups**.

**Roles** (on the Staff page, and they stack)

- **Admin:** everything, including settings and staff.
- **Manager:** products, reports, money, cancellations, timesheets and overrides.
- **Cashier:** the till, orders and customers.
- **Wholesale:** wholesale orders and standing orders.
- **No roles:** the person can only use the time clock.

**Manager approval**

- If someone tries something their role doesn't allow, a manager can approve it once with their own PIN.

**Time clock**

- Type your PIN on the lock screen and tap **⏱ Clock in / out**. Breaks work the same way.
- **Staff → Time sheets** shows hours per person. Managers can fix shifts (a reason is required and kept) and export a CSV for payroll.

**Demo PINs** (fresh database only; change or remove them)

| Person | Role | PIN |
|---|---|---|
| Owner | admin | 1234 |
| Meera | manager | 2222 |
| Ravi | cashier | 1111 |
| Sam | cashier + wholesale | 3333 |
| Arjun | time clock only | 4444 |

On an existing database, the old manager PIN becomes the Owner's PIN. Change it with 🔑 after signing in.

## Backups

- Every night (Settings → Security & backups) the app saves one file holding the whole database **and** the cake photos to `data/backups/`, keeping the newest 14. It can also copy each one to a second folder, such as OneDrive.
- **Back up now** and **Download** are on the same card, or run `npm run backup`.
- To restore: stop the app, run `npm run restore -- <file>`, and start it again. The replaced database is kept alongside it.

## Layout

- `server/db.js`: SQLite schema and demo seed
- `server/index.js`: JSON API (Express)
- `server/backup.js`, `scripts/`: backups, restore and device codes
- `Dockerfile`, `deploy/`: hosting configs (see `docs/DEPLOY.md`)
- `public/`: the app (plain HTML, CSS and JS, no build step)
- `docs/bakesmart-feature-report.md`: research and the build roadmap
