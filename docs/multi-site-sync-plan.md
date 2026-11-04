# Plan: running a bakery across many sites

**Status: approved by the owner on 4 Nov 2026, with all six recommendations in Part 5. Nothing here is built.** The decisions are rules R69 to R75 in `docs/business-rules.md`, which win if this plan and the rules ever differ.

Parts 1 to 6 are for the owner. Part 7 is for the developer.

## Part 1: The words we use

| Word | Meaning |
|---|---|
| **Bakery** (tenant) | One paying business. Its data is never mixed with another bakery's. |
| **Outlet** | A shop that sells. |
| **Production unit** | A central kitchen where products and cakes are made. |
| **Central store** | Where raw materials are bought, and then sent to production units and outlets. |
| **Site** | Any of the three above. A bakery can have many of each. |
| **Site server** | A computer at a site that runs the app. Other counters there connect to it, and it can also bill. One server can serve several sites in the same building. |
| **Cloud copy** | The bakery's own master copy on the internet. Head office and the mobile dashboard use it. |

The icing section is not a site. It may become part of a production unit later, and this plan does not change it.

## Part 2: The idea

```
 Outlet A server    Outlet B server    Production unit server    Central store server
        \                  |                    |                       /
         \_____ sends its own work up, receives what it needs _________/
                                   |
                        Cloud copy (one per bakery)
                                   |
             Head office dashboard, mobile, online shop, wholesale portal
```

1. **Every site keeps working without internet.** Work is saved at the site first, then sent up when the line is available.
2. **The cloud copy brings it together.** Head office sees all sites, and changes made there go down to the sites.
3. **Every piece of data has one owner at a time.** This is what stops two copies from disagreeing.

If the cloud copy goes down, sites keep working on their own work. Only the things that need the cloud copy wait (Part 4).

This follows what the owner has seen on Petpooja at Cake Guru's two branches. Petpooja has not published how it does this, so the design is our own.

## Part 3: How fast things travel

These are targets to test, not measured results.

| What | Direction | Target when online |
|---|---|---|
| Menu, prices, staff and settings | Head office to sites | Within 5 minutes (same as what you see on Petpooja) |
| Sales, payments and stock | Sites to cloud | Within 1 minute (same as what you see on Petpooja) |
| Cake orders, indents, transfers and approvals | Site to site, through the cloud | Within about 15 seconds |

The dashboard shows when each site last reported, for example "Outlet B: last updated 40 minutes ago", so nobody mistakes old figures for live ones.

## Part 4: What happens when the internet is down

| Work | At a site with no internet |
|---|---|
| Billing, cashier collection, tax invoice, KOT, printing on the shop network | Works |
| Start of day, end of day, drawer, expenses, wastage, stock count | Works |
| Production records baked stock and works on cakes it already has | Works |
| Central store receives goods from a supplier | Works |
| Sending an indent or transfer | Saved and sent when the line returns |
| A new cake order reaching production | Waits. The outlet is warned on screen to phone it through |
| Receiving a transfer that has not arrived in the app yet | Waits, unless Decision 3 allows otherwise |
| Wallet, gift card, customer credit and loyalty points | **Refused**, with a clear message (Decision 2) |
| Menu or staff changes | Keep working on the last version received |
| Online shop and wholesale portal | Stay open on the cloud copy. Orders reach the outlet when its line returns |
| Mobile dashboard | Shows that site's last figures, with the time |

## Part 5: The owner's decisions (all approved)

| # | Decision | Approved answer |
|---|---|---|
| 1 | Approve one small cloud server per bakery | **Yes.** The whole design needs it. Our deployment guide estimates about ₹400–800 a month, which needs checking when we choose a provider. |
| 2 | Wallet, gift card, credit and loyalty without internet | **Refuse them.** Otherwise the same ₹500 could be spent at two outlets. Cash, card and UPI recorded by hand still work. |
| 3 | Goods arrive but the transfer has not reached the app | **Receive it when the line returns**, using the printed slip until then. It keeps stock figures honest. |
| 4 | Cancelling a cake production is already working on | **Needs internet**, so production sees it and the existing "did the kitchen make it" question (R43) is answered correctly. |
| 5 | Which sites get their own server | **Every outlet and production unit.** A central store in the same building shares that server. A separate central store could use the cloud copy directly, because a short wait does not stop buying. |
| 6 | Where to change the menu and prices | **Head office only.** A site server refuses these changes and points to the dashboard, so two sites never edit the same item. |

Still needed: the addresses of Cake Guru's outlets, production unit and central store, to know how many servers it needs (see R74).

## Part 6: The order of work

Each stage has to pass before the next begins. Sizes are relative and are not promises of time.

| Stage | What gets done | Passes when | Size |
|---|---|---|---|
| **0. Prepare** | Finish your stores trial. Add central store as a site type. Allow several production units and stores, and send each cake to the right production unit. Use your words on screens. Make uploaded files private. Stop repeated part payments and other repeated actions. | All tests pass, and two production units and two stores work on the demo. | Medium |
| **1. Sales up** | Sites send their work to the cloud copy. Mobile dashboard reads from it. **Billing does not change.** | One day of test sales with the line cut repeatedly: every rupee, bill number and stock figure matches between site and cloud. | Large |
| **2. Masters down** | Menu, prices, staff, suppliers and recipes go from head office to sites. | A price change reaches an offline site after it reconnects. Removed staff lose access at the next sync. | Medium |
| **3. Hand-offs** | Indents, transfers, purchase-order approvals, cake orders and due bills cross between sites. | Each flow works with either side offline, with no lost or doubled stock. | Large |
| **4. Customers and money** | Wallet, gift cards, credit and loyalty run from the cloud copy. Online shop, payment confirmations and customer messages move there too. | The same gift card cannot be overspent from two outlets at once. | Medium |
| **5. Install and recover** | Simple installer, remote updates, encrypted backups away from the site, and rebuilding a dead computer from the cloud copy. | A spare computer replaces a site server, following written steps, without a programmer. | Medium |
| **6. Pilot** | One Cake Guru outlet with real staff and real printers, then the rest. | Your staff sign off after a busy period and a real internet failure. | Medium |

**Stage 1 is safe to try early.** If syncing fails, the outlet keeps billing as it does today.

---

## Part 7: For the developer

**This stays one codebase.** The same app runs in two modes, set by configuration: `site` (a site server) and `hub` (the cloud copy). No new database engine, framework or dependency is needed. One hub and one SQLite file per bakery; never share them between bakeries.

### What the current code gives us

- `outlets.kind` is `shop` or `kitchen`, with no store type. `outlets.supplied_by` already links an outlet to its kitchen. Raw-material stock is already per location (`material_stock`).
- Invoice, KOT and estimate numbers are already per outlet (unique indexes in `server/db.js`), so sites cannot issue the same number.
- My search found no column saying which production unit makes a cake. `/api/cake-kitchen/board` needs reviewing for this in Stage 0.
- There is no sync code and no `updated_at`. `server/db.js` declares 81 tables, 62 with `AUTOINCREMENT`.
- Existing triggers (`payments_to_drawer`, `*_business_day`) must not fire again when incoming rows are applied.

### Unique record numbers

Each site server gets a number when it is enrolled. On enrolment, set each `AUTOINCREMENT` table's `sqlite_sequence` to `site number × 10,000,000,000`. Every new record is then unique across the bakery, with no change to columns, foreign keys or route code, and well inside JavaScript's safe integer range. Existing data keeps its small numbers.

Tables without `AUTOINCREMENT` do not follow this rule, and each needs its own treatment. Some have a key made of two columns (`indent_items`, `material_indent_items`, `outlet_stock`), which can be matched on those columns. Others declare no primary key at all (`po_items`, `transfer_items`, `recipe_items`), so send their rows along with the parent record and replace them as a set.

### Recording and sending changes

- Triggers on each synced table write to `sync_log (seq, table, row id, operation)` in the same transaction as the business change. A change and its log entry are saved together or not at all, without touching route code.
- A background job sends rows in `seq` order over outgoing HTTPS, with site token authentication. Sites open no ports. The hub stores each site's last accepted `seq`, so a resend has no effect.
- Sending is triggered by a change and also runs on a short timer. Long polling needs no new dependency.
- A batch applies in one transaction with foreign keys deferred and the change-logging triggers switched off. Test deletes caused by `ON DELETE CASCADE`.
- Photos and voice notes travel as a separate queue, after Stage 0 makes them private.
- Each batch carries a protocol version, so sites can run an older app during an update.

### Who owns each table

| Class | Rule | Tables |
|---|---|---|
| **Head office** | Edited on the hub only. Goes down to sites. Sites refuse changes. | `settings`\*, `outlets`, `users`, `products`, `product_variations`, `product_addons`, `departments`, `product_departments`, `outlet_products`, `dispatch_slots`, `bundles`, `bundle_groups`, `bundle_group_items`, `seasons`, `product_seasons`, `closures`, `discount_codes`, `kitchen_counters`, `cake_templates`, `cake_sizes`, `cake_selections`, `cake_size_exclusions`, `cake_flavours`, `cake_addons`, `wholesale_menus`, `menu_items`, `customer_menus`, `materials`, `recipes`, `recipe_items`, `suppliers` |
| **Site** | Written only at the site that did the work. Goes up. | `order_items`, `payments`, `drawer_sessions`, `drawer_movements`, `business_days`, `day_events`, `stock_movements`, `stock_batches`, `outlet_stock`, `time_entries`, `expenses`, `kots`, `tabs`, `tab_items`, `estimates`, `staff_audit`, `order_audit`, `feedback`, `cake_album`, `material_stock`, `material_moves`, `stock_audits`, `stock_audit_items`, `purchases`, `purchase_items` |
| **Hand-off** | One owner at a time. Only the owner edits, and passing it on is itself a synced change. | `orders`, `indents`, `indent_items`, `material_indents`, `material_indent_items`, `material_transfers`, `transfer_items`, `purchase_orders`, `po_items` |
| **Cloud** | The hub decides. Sites ask it live and refuse if they cannot reach it. | `customers`\*\*, `customer_addresses`, `credits`, `wallet_txns`, `gift_cards`, `gift_txns`, `payment_requests`, `standing_orders`, `supplier_payments`, `portal_users`, `whatsapp_messages`, `saved_reports`, `report_runs` |
| **Never synced** | Belongs to that computer only. | `sessions`, `portal_sessions`, `devices`, `device_codes`, `held_carts` |

\* `settings` needs dividing, because a few values, such as backup folders and printers, belong to one computer. Provider secrets stay on the hub unless a site truly needs them, and are never written to logs.

\*\* An outlet may add a customer while offline. `customers` has no unique phone rule, so the hub must spot two records with one phone and merge them. `wallet_balance` and `loyalty_points` are changed only on the hub.

**Check while building:** this sorting comes from table names and my reading of the rules. Confirm each table against its routes in Stage 1, especially `order_items` and `payments`, which follow their order when the order changes hands.

### Hand-off examples

Add an `owner_site` column to hand-off tables.

- **Cake order:** outlet creates it, passes it to the production unit, and it returns to the outlet at Prepared for settlement and collection.
- **Due bill:** passes from the outlet to the hub when the cashier accepts it, so finance settles it there (R39).
- **Transfer:** the sender owns it until sent, then the receiver owns it.
- **Purchase order:** the store owns it, passes it to the hub for the owner's approval (R51), and gets it back.
- **Online order:** starts on the hub and passes to the pickup outlet.

A request from a site that is not the owner is refused with a message naming the current owner.

### Known risks to test

- **Rebuilding a site server.** Bills printed but not yet sent are lost from the cloud copy, so `MAX(invoice_seq) + 1` could reuse a printed number. Skip ahead by a safe margin after a rebuild, and record why.
- **Wrong computer clocks.** Business dates use the local clock. Warn when a site's clock differs from the hub's.
- **Staff who are removed** can still sign in at an offline site until the next sync. State this plainly.
- **A second server at one site.** Enrolment must fence off the old computer so one site never has two writers.
- **Money totals.** Amounts are stored as REAL. Reconcile per bill and per day between site and hub, and alarm on any difference.
- **Reports on the hub** need the same outlet filters as today, and long reports must not delay incoming sync.

### Tests required

- A new test file running two or more servers on temporary databases with `DB_PATH` set, never the live or demo data.
- Cases: line cut mid-batch, the same batch sent twice, batches out of order, a site offline for 5 days, both sides offline during a hand-off, and a site on an older version.
- Two test bakeries, proving that one bakery's token and files can never reach the other's.
- `npm run check` and `npm test` pass at the end of every stage, and rules are updated for each behaviour change.

### Going live

Back up first, and rehearse on a copy of the data. The live database in `data/` is never used for trials, and the demo is not reset.
