---
title: Administrator Guide
subtitle: Set-up, settings, staff, production, security and upkeep
doc_id: BW-ADM
audience: Bakery owner, administrators, IT support
---
# 1. About this guide

This guide is for the person who runs BakeWise POS for the bakery: usually the owner. It covers first-time set-up, every setting, staff and devices, the menu, the production module, stores and purchasing, wholesale, the online shop, the finance workspace, backups, updates and troubleshooting. Day-to-day selling is in the **User Guide**.

BakeWise has two apps on the same server and database:

- The **POS** (`/`, PIN sign-in) is for billers, cashiers, supervisors, the icing team, the live kitchen and riders at each outlet.
- The **dashboard** (`/dashboard`, password sign-in) is for the owner (admin), the finance manager, the production manager and the purchase manager. Everything in this guide is done there.

> The owner configures the bakery but doesn't record sales or enter data. Finance work is done by the finance person. The owner only verifies: approving at someone else's till with their PIN, the purchasing decisions in chapter 8, and approving or rejecting a day close.

## 1.1 What you need

| Item | Requirement |
|---|---|
| Server | A Windows, Linux or Mac computer in the shop that stays on during opening hours |
| Software | Node.js 22.13 or newer (installed by your implementation partner) |
| Staff devices | Any modern browser (Chrome, Edge, Safari, Firefox) on a PC, tablet or phone |
| Printer | Any printer the device can print to (receipt printers work through the browser's print dialog); a kitchen section can have its own network printer |
| Internet | Needed only for the dashboard from outside, the online shop, portal, payment links and report emails. Billing in the shop works without it |

## 1.2 Opening the apps

| | POS (counter and kitchens) | Dashboard (owner and back office) |
|---|---|---|
| On the server itself | `http://localhost:3000` | `http://localhost:3000/dashboard` |
| On a device in the shop | `http://<server's address>:3000` | `http://<server's address>:3000/dashboard` |
| From outside (once online) | `https://orders.yourbakery.in` (trusted devices only) | `https://orders.yourbakery.in/dashboard` (anywhere) |

# 2. First-time set-up checklist

Work through this list once, in order.

| # | Task | Where | Done |
|---|---|---|---|
| 1 | Set up the first owner (chapter 2.1), then sign in to the dashboard and turn on one-time codes | Server computer, then Dashboard → Security | [ ] |
| 2 | Check the bakery's name and enter its legal name, address, phone, GSTIN, FSSAI and receipt footer | Settings → Bakery | [ ] |
| 3 | Set GST, deposit and loyalty rules | Settings → Money | [ ] |
| 4 | Switch features on or off: dine-in tables, bundles, time clock, the pax / tip / online button | Settings → Live kitchen (KOT) → Features for this bakery | [ ] |
| 5 | Add the outlets and the central kitchen, each with a short code | Outlets | [ ] |
| 6 | Add the menu: items, sizes, add-ons, prices (one by one or from Excel), and the kitchen departments that make them | Products | [ ] |
| 7 | Set up cake flavours (with eggless rates), add-ons and the design album | Cake menu | [ ] |
| 8 | Set up the live-kitchen sections that get KOTs | Settings → Live kitchen (KOT), Kitchen counters | [ ] |
| 9 | Create discount codes | Settings → Discount codes | [ ] |
| 10 | Add staff with roles and PINs; give back-office staff a dashboard sign-in | Staff → Team | [ ] |
| 11 | Set closed days, cut-off times and notice | Settings → Order rules | [ ] |
| 12 | Set dispatch slots and par stock for indents | Outlets → Dispatch slots, Menu & prices | [ ] |
| 13 | Set the purchase approval limit and load raw materials and suppliers | Stores & purchasing → Home, Raw materials | [ ] |
| 14 | Enter the UPI ID and the public web address | Settings → Payments & links | [ ] |
| 15 | Set the backup time and an offsite backup folder; press **Back up now** | Settings → Security & backups | [ ] |
| 16 | Set up devices used outside the shop | Staff → Devices | [ ] |
| 17 | Decide maker-checker, roll-over time and waste reasons; do the first Start of Day | Settings → Business day | [ ] |
| 18 | Enter your delivery charges and storage spots, any online platforms with their commission, and check the pickup times and expense headings | Settings → Pickup & storage, Delivery & till, Online platforms & expenses | [ ] |

## 2.1 The first owner

A new installation starts **blank**: no bakery name, menu, customers, staff or discount codes, and **no PIN or password that works**.

1. On the **server computer itself**, open `http://localhost:3000`. The screen says **Set up your bakery**.
2. Enter the bakery's name, your name, your email or 10-digit mobile number, a dashboard password of 8 or more characters, and your own PIN of 4 to 8 digits. A PIN that is one digit repeated, or digits in a row, is refused.
3. If you like, open **Address and tax details (optional)** and enter the address, phone, GSTIN, FSSAI number, default GST rate and whether prices include GST. Anything left blank can be added later under **Settings**. The GST state code is taken from the GSTIN.
4. Press **Set up**, then sign in. This screen works only once, while there is nobody on the staff. Another device sees only a message to use the server computer.

On a server with no screen (a cloud server), run this on the server instead:

```
npm run first-owner -- "<your name>" <email or mobile> <temporary password>
```

You choose your own password at the first dashboard sign-in. Then set your PIN under **Staff**, and enter the bakery's name, address and tax details under **Settings**.

What a new installation already has: one outlet called **Main shop**, an empty wholesale price list, a **Local market** supplier for market buying, and ordinary starting settings (for example 5% GST, pickup times, expense headings and waste reasons). Check them and change what doesn't fit.

> An installation made before 1 December 2026 keeps what it had, which may include sample data, sample staff and easy PINs. Make every sample person inactive and change any easy PIN before go-live.

# 3. Settings reference

Open **Settings** (owner only). Change what you need and press **Save settings**.

## 3.1 Bakery

| Setting | Use |
|---|---|
| Name | Shown on the till, receipts, the shop and payment pages |
| Legal / company name | Printed under the name on bills |
| Phone, Address | Printed on receipts and shown to online customers |
| GSTIN, FSSAI licence number | Printed on bills and invoices |
| Receipt footer | Last line of every receipt |

## 3.2 Money and loyalty

| Setting | Use |
|---|---|
| Default GST rate %, GST state code, default HSN | Used for any item without its own rate; the state code decides CGST + SGST or IGST |
| Prices include GST | Tick it when your prices are what the customer pays. Each order keeps the mode it was made in |
| Round to the rupee | Every bill (walk-in, cake, wholesale, returns) is rounded to the nearest rupee and shows its round-off. A minimum advance is rounded up |
| Deposit needed to confirm % | The minimum advance for cake and future orders: **25 %** by default. Below it an order stays a quote, off the kitchen list |
| Loyalty | Spend per point, points for a reward, reward value |

**Discount codes.** Nobody types in a discount. The till offers only the codes listed here, and only a **supervisor** can apply one (with their PIN). Use **+ New discount code**: a code, a name, **% off**, **flat ₹ off** or **Buy X get Y**, a minimum bill, whether it is **Automatic**, and whether it asks for a staff mobile. Untick *Available at the till* to stop a code.

**Complimentary bills.** Each needs a reason and a supervisor's PIN, and the cashier accepts it. **Daily limit per outlet** caps their value (0 = no limit); over it only the owner's PIN approves.

## 3.3 Live kitchen (KOT) and features

**Features for this bakery.** Switch on only what you use:

| Feature | Off means |
|---|---|
| Dine-in tables | No Table button |
| Bundles | No bundle tiles |
| Time clock | No clocking in or out |
| Pax, waiter, tip and online order details on a sale | Off by default. A sale can't be marked as Swiggy / Zomato, and tips, guest counts and waiters aren't recorded |

**Kitchen sections.** A section is a station in the live kitchen, for example *Ice-cream counter* or *Pizza counter*. Name it and tick the categories it makes; a category belongs to one section only. Each paid bill makes **one KOT per section** with only its items and no prices. KOT numbers restart at 1 every business day. A section can have its own network printer address. Tick **At the cashier desk: print KOTs along with the tax invoice** to print them there too. KOTs always show on the KOTs screen.

**Bill numbers** look like `26-27/GN/10/0001`: financial year, the outlet's short code, month, and a number that restarts at 0001 each month per outlet. They are made only when the cashier collects or accepts a bill.

## 3.4 Order rules

- **Closed every week**, **Closed dates**, and **Orders for tomorrow close at** (the cut-off).
- Notice periods and seasons are set per product and per cake template.
- A supervisor can approve a rule break with their PIN; the order records who and why.
- The cake kitchen's deadline is always 1 hour before delivery; it can't be typed.

## 3.5 Payments & links, WhatsApp, Razorpay

- **UPI ID** and **name shown in UPI apps:** payment links and QR codes pay this account directly. Staff confirm such payments with **Mark paid** after checking the bank.
- **Public web address:** the `https://` address customers use. Leave it empty while the app is used only inside the shop.
- **WhatsApp updates:** messages to customers who agreed (order confirmed, payment link, payment received, ready, reminder). Uses Meta's WhatsApp Cloud API with approved templates; their text is in `docs/WHATSAPP.md`. The BakeWise plan includes 1,000 messages per outlet a month; **Reports → WhatsApp messages** shows how many each outlet has sent, and anything above the plan is billed at cost.
- **Razorpay:** with your own Razorpay keys, customers can **Pay online** and the payment records itself. Test with test keys and a ₹1 payment first. Secrets are never shown again after saving.

## 3.6 Online shop & portal, wholesale, reports email

| Area | Main settings |
|---|---|
| Online shop | On or off, how customers pay (deposit, full, at pickup), delivery, a message at the top |
| Wholesale | Days ahead for standing orders, lock time, payment terms |
| Reports email | SMTP host, port, username, app password, send-from address, time slots for the Time slot sales report |

Items with sizes and add-ons are on the till only for now, not in the online shop, wholesale, bundles or indents. An item with add-ons only still sells there without its add-ons.

## 3.7 Pickup, storage, delivery and till

Pickup windows, storage spots, delivery charges (`Label|amount`), and the minutes before the till locks itself.

## 3.8 Business day

| Setting | Default | Use |
|---|---|---|
| End of Day needs a second person | On | *Maker-checker*: the person who approves must be different from the one who prepared it |
| Late sales stop at | 05:00 | After End of Day, sales are late sales of that day until this time |
| Waste reasons | Unsold at close, Expired, Damaged, Quality issue, Sample | Reasons staff pick when recording waste |

End of Day is blocked until every estimate at the cashier is collected or voided, every held bill is resumed or deleted, due orders are dealt with, the drawer is counted and the supervisor has counted every stock-tracked item. It is approved with the PIN of the **finance manager** or the **owner**. A closed day can be **reopened** by the owner from its report, with a reason.

## 3.9 Security & backups

| Setting | Recommended | Use |
|---|---|---|
| Staff sign-in only on trusted devices | On | Unknown devices never see the PIN pad |
| Trust every device on the shop's own Wi-Fi | On (shop PC) | Shop tablets work without set-up |
| Nightly backup at | After closing, e.g. 23:30 | When the automatic backup runs |
| Keep this many backups | 14 or more | Older ones are deleted |
| Also copy each backup to | A OneDrive / Google Drive folder or another drive | A second copy away from the server |

# 4. Staff, roles and devices

## 4.1 Roles

Go to **Staff → Team → + Add staff**, enter the name, tick the roles and give a 4–8 digit PIN. Tell the person their PIN privately.

| Role | App | Can do |
|---|---|---|
| Biller | POS | Bills (sent to the cashier as estimates), cake orders, holds, tables, cake settlement, customers |
| Cashier | POS | Collects payments and advances, accepts due and complimentary bills, returns or voids estimates, changes a payment mode, money to give back, the drawer, Start of Day, cashier reports |
| Supervisor | POS | Approves with their PIN: discount codes, cancellations, a cake without advance, reprints, table and KOT cancels. Indents, receiving stock, waste, the day-end count, Kitchen reports |
| Icing team | POS | The Cake kitchen board and Kitchen reports, without prices or phone numbers |
| Live kitchen | POS | The KOTs screen (Accept, Finished) and KOT reports for its shop only |
| Dispatcher | POS | Prepared deliveries, addresses and the balance to collect |
| Wholesale | Dashboard | Wholesale orders and standing orders |
| Finance manager | Dashboard | Due bills, refunds, rush-hour cashiers, day-close approval, supplier payments, all reports, the finance workspace |
| Production manager | Dashboard | Bake list, finished goods, dispatch to shops, material indents, recipes |
| Purchase manager | Dashboard | Raw materials, purchase orders and bills, suppliers, sending materials, month-end audit counts. Doesn't see the bake list, finished goods or recipes' costing |
| Manager (shop and back office) | Both | For a small bakery where one person does all of the above, except approving purchase orders |
| Admin (owner) | Dashboard | Menu, prices, discount codes, staff, outlets, devices, settings, all reports, purchasing decisions. **Doesn't record sales or enter data** |

Roles add up (one person can be Biller + Cashier at a one-person outlet). Each action is recorded under the role used. When someone leaves, **Edit** them and untick **Active**; their history stays.

**Rush-hour cashiers.** In a rush the finance manager can give a biller the Cashier role from the dashboard (**Rush-hour cashiers**), and take it back afterwards. Each change is recorded.

## 4.2 Rights

**Staff → Edit → Rights** shows every right, ticked from the person's roles:

| Group | Rights |
|---|---|
| Billing | Take-away bills, tables, orders and cake orders, due bills, complimentary bills, collect payments, hand over |
| Bill control | Reprint, cancel bills, return or void an estimate, change a payment mode, returns, waive-off, cancel a KOT or a table |
| Discounts | Apply discount codes, redeem loyalty points |
| Cash & day | Open and close the drawer, see the expected cash, Start of Day |
| Reports | One right per report group: sales, items, tax, customers, control, staff, stock, inventory, online, cash, kitchen |
| Products | Change the menu and prices |
| Inventory | Raw-material stock, purchases, recipes, approving purchase orders (owner only) |

Tick or untick to change one person only; **Reset to role** puts the defaults back. Without *See the expected cash* the drawer count is **blind**. When someone lacks a right, a supervisor's PIN (another person) approves that one action. **History** lists every role and rights change with who made it.

Anyone who can see a table or report can print or export it (PDF, CSV, Excel). To keep data from someone, don't give them the screen.

## 4.3 PIN safety

- Every person has their own PIN; never share PINs. Never write PINs or passwords in a document or a chat.
- Five wrong PINs pause that device for a minute. Thirty wrong PINs across the shop within 15 minutes pause PIN sign-in for 15 minutes.
- If someone forgets their PIN, the owner sets a new one under **Edit**.
- A new installation has no ready-made PIN. Don't pick an easy one such as a repeated digit or digits in a row.

## 4.4 Dashboard sign-in

1. **Staff → Edit** the person (owner and back-office roles only; POS roles can't use the dashboard).
2. Under **Dashboard sign-in**, enter their **email or 10-digit mobile** and a temporary **password** of 8 or more characters. They must choose their own the first time they sign in.
3. **One-time codes** (recommended): in **Security → One-time codes → Turn on**, scan the QR code with an authenticator app and type the 6-digit code.

| Situation | What to do |
|---|---|
| Forgot the password | The owner enters a new one under **Staff → Edit** |
| Lost the phone with the codes | The owner ticks **Turn off their one-time codes**; they turn codes on again with the new phone |
| Someone leaves | Untick **Active** |
| The only owner is locked out | Your support partner resets the sign-in on the server |

Five wrong passwords or codes pause that sign-in for 15 minutes.

## 4.5 Head-office sign-in on the BakeWise cloud

When the bakery's sites are linked to the BakeWise cloud, the owner and head office can see every outlet's figures from anywhere at the cloud's address followed by `/cloud`. These logins belong to the cloud, not to any till: they are separate from staff PINs and dashboard passwords, and each one sees this bakery only.

| Kind | Can do |
|---|---|
| Owner | See the figures; add head-office logins, switch them off and on, give a new setup code |
| Head office | See the figures only |

1. BakeWise adds the bakery owner's first login and gives the owner a **setup code** (like `ABCD-EFGH-JKLM`) in person or on a call.
2. The owner opens `/cloud`, chooses **First time or new code**, enters their email or mobile, the code and a new password of 8 or more characters.
3. To add head office: **Logins → Add a login** (name, email or mobile, Owner or Head office). Hand over the code the same way. Never send a code by message or photo.

| Situation | What to do |
|---|---|
| Forgot the password | The owner presses **New code** next to the person (BakeWise does this for an owner). The old password stops at once and they are signed out everywhere |
| Someone leaves | **Switch off**. They are signed out at once |
| Five wrong passwords | That login waits 15 minutes |

A code works once, for 3 days. A bakery always keeps at least one owner login, and an owner can't switch themselves off.

## 4.6 Trusted devices

Only devices on the shop's own network (if that setting is on) and devices set up with a one-time code can show the PIN pad.

1. On a signed-in device: **Staff → Devices → + Set up a device**. A 12-character code appears; it works once, for 30 minutes.
2. On the new device, open the app's address, enter the code and a device name. The PIN pad appears.

**Lost or stolen device:** **Staff → Devices → Remove**. It is signed out at once. A device can also be tied to an outlet, so it always signs in there.

# 5. The menu

## 5.1 Items

On **Products**, press **+ Add item**:

| Field | Use |
|---|---|
| Item name, Category, Food type | Food type is Veg, Non-veg or Eggless, shown as a green, red or yellow dot |
| Short code | The number staff type on the till. Blank gives the next free number |
| Price, or Variations | An item has either a price, or up to **4 variations** (Small, Medium, Large) each with its full price. The tile says "from" the lowest |
| Add-ons | Up to **5** add-ons with prices, added on top (Extra cheese). Optional at the till |
| Sold by weight | Price per kg; the till asks for the weight. Can't have variations or add-ons |
| Track stock, Low stock, Shelf life | For shelf items. Items with variations are made to order and never stock-tracked |
| GST rate, HSN code | Leave on *Shop default* unless taxed differently. GST on add-ons follows the item |
| Days' notice, Seasons, Departments, Wholesale price, Sell in the online shop | As needed |

An item with stock in hand or in a bundle can't be given variations until that is cleared. Outlets can't set their own price for a variation.

## 5.2 Menu upload from Excel

1. Press **Download format** (an empty sheet) or **Download current menu** (today's items).
2. Fill one row per item: serial number (the short code), item name, category, food type, has variation, base price, up to 4 variations with prices, has add-ons, up to 5 add-ons with prices, and optionally Sold by and GST %. The **Check** column says OK or what is missing.
3. Press **Upload Excel**. A serial number already on the menu updates that item; a new one adds an item. A new name that matches another item is refused.
4. Check the preview and confirm. Nothing saves until the file has no errors; one bad row stops the whole file.

An upload never deletes an item or changes stock. New items start as made to order. Bundles and custom cakes aren't part of the upload.

## 5.3 Custom cakes

Under **Cake menu**:

- **Flavours:** each flavour has a **price per kg** and its own **eggless price per kg**. The biller picks Egg or Eggless for each flavour row. **Paste a list** adds many at once, one per line: name, @ price, and optionally @ eggless price.
- **Additional options (add-ons):** name, GST % and how charged: **Fixed charge**, **Per unit of cake** (follows the final weight) or **Price typed at order**.
- **Album:** design photos with a category. The icing team can add finished-cake photos to it.

The booked rate per kg is kept even if you change the price list later. Add-ons added at settlement use today's price. Untick **In use** to hide an item; orders keep their own copy.

## 5.4 Bundles, departments, seasons

Bundles (if switched on) are made of choice groups with a fixed price, the sum of the items, or the sum plus a packing charge. Departments and seasons work as before.

# 6. Outlets

Use **Outlets** for every shop and the central kitchen: name, **short code** (appears in bill numbers), type (*Shop* or *Central kitchen*), address, which kitchen **supplies** it, and whether customers can choose it for online pickup.

Each outlet keeps its own stock, cash drawer, Start and End of Day, menu and prices. Reports have an **Outlet** filter.

- **Menu & prices:** per outlet, untick what it doesn't sell, set an outlet price, and set **par stock** (how many to hold; indents suggest *par − stock*). **Copy this menu to…** and **Change prices…** (items with variations are skipped).
- **Dispatch slots:** the kitchen's runs, for example *Morning run* leaving 06:00, indents closing at 20:00 the day before. A late indent needs an approval PIN.

Outlets normally have a separate cashier. At an outlet with only one person, give them both the Biller and Cashier roles.

# 7. The production module (dashboard)

The production manager works here. The owner and finance can view it but not change it.

## 7.1 Bake list

**Production → Bake list** shows, for a date, what each shop's supervisor indented: one column per shop that sent an indent, wholesale and standing orders, and the **total to bake**. A draft indent doesn't count until it is sent, and the screen names any shop that hasn't sent one. Shops' pre-orders aren't added on top, because the supervisor includes them in the indent. A bakery with no central kitchen has no indents, so its own pre-orders stay on its list.

Custom cakes and decoration are the icing team's work, so they aren't on the bake list, except the **sponges**: a table shows how many sponges to bake by flavour and weight (eggless apart), with the total weight. A cake counts once its advance is paid. No customer names or messages show. It prints with the bake list.

## 7.2 Finished goods

**Production → Finished goods**:

- **Add baked stock:** what came out of the oven goes into the kitchen's stock.
- **Shop indents:** what each shop asked for and what has been sent, by van run.
- **Dispatch:** enter what is really loaded. The kitchen's stock goes down and the shop sees it is on its way. The production manager can also send stock unasked.
- The shop's supervisor counts the stock on arrival; any difference stays on record.

## 7.3 Material indents

The production manager asks stores for the raw materials the bake needs. The purchase manager sends against that indent in **Stores & purchasing → Send & receive**.

# 8. Stores and purchasing

**Stores & purchasing** has tabs: **Home**, **Raw materials**, **Buy** (purchase orders and bills), **Send & receive** (material indents and transfers), **Stock & audit**, **Suppliers** and **Recipes**. The purchase manager works here; the owner makes the decisions marked *owner*.

## 8.1 Raw materials

Each material has a brand and item name, category, stock unit, purchase unit and how many stock units are in one purchase unit, approved supplier 1 and 2, a minimum level, a danger level (not above the minimum) and an **average price** worked out from bills (not typed). The stock unit locks after the first stock entry.

**Excel:** **Download format**, **Download current list** and **Upload Excel**. Nothing saves until the file has no errors and the preview is confirmed. An upload never changes the stock or average price of an existing item.

## 8.2 Purchase orders and approval

- **Approval limit per supplier per day** (owner, on Home): ₹500 to start. It counts each supplier's total for the day including GST and cartage, so splitting an order doesn't avoid it. Up to the limit, orders approve themselves; above it the **owner** approves or rejects.
- A purchase order also goes to the owner, whatever the amount, if the supplier is new or isn't approved for an item on it.
- A purchase order is **required** for approved suppliers and optional for others. The owner can turn this off on Home for a small bakery.

## 8.3 Suppliers

A supplier is approved when the owner confirms it and it is named as supplier 1 or 2 on an item in use. The ready-made *Local market* supplier is never approved. The owner can mark a supplier **Daily supplier, no PO needed**. A second supplier with the same name or GST number is refused.

## 8.4 Receiving goods

Goods at the door are never refused or left unrecorded. An approved supplier's goods with no PO are saved as **Urgent, no PO**, with a compulsory reason and the person's name; the owner reviews the bill, and finance can't pay it until then. No-PO bills above the limit and bills with items or quantities not on the PO go on the owner's review list without holding payment.

## 8.5 Month-end audit

From the last day of the month, after End of Day, each location counts its stock **without seeing the system quantity**. Counts lock when submitted and the differences appear; bigger ones need a reason. Gains are flagged as well as losses. The **owner** approves (stock is corrected and the month locks against backdated bills), sends it back for a recount, or reopens a locked month with a reason.

A monthly report shows purchases without a PO by route, supplier, item and person, against last period. The owner's Home shows the live count.

# 9. Wholesale

- **Menus:** price lists assigned to accounts; an item without a price uses retail minus the account's discount; the lower price wins.
- **Accounts:** delivery addresses with charges, credit limit, terms, GSTIN, tax-exempt number, suspend switch, and a weekly **standing order** grid.
- **Portal access:** **Invite** a contact; the one-time link is valid 7 days and the contact sets their own password.

# 10. Finance

## 10.1 In the dashboard

The finance manager has **Due bills** (search by day, customer, mobile or bill number; full or part payment; finance's money stays out of the shop's drawer), **Rush-hour cashiers**, refunds on issued invoices, day-close approval and every report.

## 10.2 The finance workspace

`/finance` is a separate workspace on the same server and database. It carries your bakery's name from **Settings**. It has to be switched on for the server (chapter 12). It has its own sign-in with **department PINs** (Owner, Finance, Purchase, and one per outlet cashier). The owner sets the first PIN and then each department's PIN.

**Setting it up.** On the server computer, open `/finance`, choose the owner PIN and the month your finance records **start from**: this month, or an earlier one. The month can't be moved once there are records. Opening balances for a month can be confirmed from the month after it.

**Your own money settings.** A new workspace has no suppliers, and every budget is zero.

- **Budgets:** Finance proposes each amount and the owner approves it. Purchase does the same for supplier budgets.
- **Paid at once:** in a supplier's record, Purchase can set **When a bill from this supplier is saved** to **Paid at once**. Saving a bill then also records its full payment. Use it for cash buying.
- **Salary budget line:** only where the budget is held item by item with more than one salary line. Finance presses **Choose salary budget line** in Budgets. Until then, salary dues show as awaiting allocation.


| Department | Works on |
|---|---|
| Purchase | Vendor masters, purchase bills, supplier payments, vendor budget requests, bulk upload of bills and payments |
| Finance | Supplier payments, employee masters, salary dues and payments, expenses, other receipts, cash and bank balances, budgets, accepting cashier submissions |
| Outlet cashiers | Their own outlet's daily collection and petty cash, which wait for finance to accept |
| Owner | Reviews bills, approves budgets and removals, month openings, the two-page month-end snapshot, Owner tools (activity trail, history, department access) |

A new purchase bill waits for owner review before it can be paid. Free cash is worked out from actual cash and bank less what suppliers must be paid now. Records are kept for at least six months in the active view, and older months stay searchable. The detailed rules are R87–R113 and R123 in `docs/business-rules.md`.

### Limits today

- The finance workspace's shop list and its department sign-ins (including one cashier each for two shops, and a central store) are still fixed in the program. A bakery can't change them yet, so check that they fit before offering the workspace.
- A detailed item-by-item budget can't be loaded from a file. Use the main budget headings and their subcategories.
- Bulk upload of **expense bills** needs those detailed budget items, so without them, enter expense bills one at a time.

# 11. Backups and restore

Every backup is **one file** with the whole database and all photos, kept in `data/backups` on the server and copied to the extra folder if set.

- **Automatic** every night at the set time; if the server was off, as soon as it starts.
- **Check** **Settings → Security & backups** for the last backup time and any warning in red.
- **Back up now** before big changes; **Download** keeps a copy on your computer.

**Restoring** replaces all current data with the backup. Do it only with your support partner. The app must be stopped first, and the replaced database is kept so a restore can be undone.

> Test a restore on a spare computer once a quarter.

# 12. Running the server

| Set-up | Start | Stop |
|---|---|---|
| Shop PC (installed task) | Starts with Windows | Task Scheduler → the app's task (the current install script names it *Cake Guru POS*) → End |
| Cloud (Docker) | `docker compose -f deploy/docker-compose.yml up -d` | `... stop app` |

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | 3000 | Port the app listens on |
| `DB_PATH` | `data/cakeguru.db` | Database file; photos and backups live next to it |
| `TRUST_PROXY` | loopback | Which proxies to believe |
| `TRUST_LOCAL_NETWORK` | not set | Set to `0` on cloud servers |
| `BACKUP_DIR` | not set | Folder that receives a copy of every backup |
| `TZ` | system | Time zone, `Asia/Kolkata` |
| `SYNC_ROLE` | not set | `hub` makes this server the BakeWise cloud (chapter 12.1). Never set at a shop |
| `HUB_DATABASE_URL` | not set | On the BakeWise cloud only: the PostgreSQL (Supabase) address. Not set: the cloud keeps its data in its own SQLite file. Keep it secret |
| `HUB_DATABASE_SCHEMA` | `bakewise` | The part of that database the cloud uses |
| `HUB_DATABASE_CA` | not set | File with the database's certificate, so the connection is checked as well as encrypted |

To switch on the finance workspace at `/finance`, also set `FINANCE_WORKSPACE_ENABLED=1`. It is off unless set.

**Updating:** back up, stop the app, replace the program files (keep the `data` folder), run `npm ci --omit=dev`, start the app. The database upgrades itself on start. `/healthz` returns `{"ok":true}` for an uptime monitor.

## 12.1 Several sites and the BakeWise cloud

Each outlet and production unit can have its own server computer that keeps billing without internet and sends its sales to the **BakeWise cloud**, where head office sees every outlet (chapter 4.5). The cloud holds every bakery in one database and keeps each bakery's records apart. This is built and tested but **not yet in use**: it starts when you approve a cloud provider account and its cost. Until then all outlets share one server.

**Linking a till as a site** (owner, once per server, needs the internet once):

1. BakeWise adds the site on the cloud and gives you a **site key**, shown only once.
2. On the site's server: **Dashboard → Outlets & staff → Sites & cloud copy → Link this computer as a site**. Enter the **Cloud copy address**, the **Site number** and the **Site key**, then **Link as a site**.
3. Everything already on the computer goes up once. After that, each change goes up within seconds.

The same screen then shows the site's status: entries **still waiting** to send, when it last reached the cloud, and any problem. **Send now** tries straight away. If the internet is down, billing carries on and the waiting entries go up when it is back. If the screen says the cloud has this site's work only up to an earlier entry, call BakeWise: another computer may be using the same site number.

**On the BakeWise cloud** (run with `SYNC_ROLE=hub`, for BakeWise's operator only), the Sites screen lists bakeries and lets the operator:

- **Add bakery**, and **Add site** to a bakery (the site key is shown once);
- see each site's last report, entries waiting, clock and version, and each bakery's figures by day;
- see each bakery's WhatsApp messages per outlet for the month, and how many are above the 1,000 included, for its invoice;
- add a bakery's first owner login or give a new code (chapter 4.5);
- **Export** one bakery to a file, and **Restore a bakery from a file**;
- make and keep track of each bakery's **invoices** (below).

**Invoicing bakeries.** First, once: fill in **BakeWise billing details and prices** at the bottom of the Sites screen: the company name, address, GSTIN, PAN, bank or UPI details, and the prices (₹10,000 a year per outlet, ₹30,000 set-up, free for the first 10 bakeries, WhatsApp extra per message, 18% GST, days to pay). The SAC code is 997331, which the CA confirmed. Then, for each bakery, fill in its **billing details**: legal name, address, and GSTIN or state.

1. Under the bakery, press **New invoice**. It suggests the outlets the bakery runs (the central kitchen counts as one, head office does not), the date the next year starts, whether the set-up fee is due or free, and the WhatsApp months not yet billed.
2. Press **Preview** to see the lines, the GST (CGST + SGST in BakeWise's own state, IGST for another state) and the total in figures and words.
3. Press **Issue invoice**. It gets the next number, for example BW/2026-27/0001. **Print** opens it to print or save as PDF.

When the money comes in, press **Mark paid** and enter the date and the payment reference (UTR or UPI id). A wrong invoice is **Cancelled** with a reason, never deleted; its number stays in the series and is not used again. A paid invoice cannot be cancelled. The app will not bill the same year, the set-up fee or a WhatsApp month twice, and bills WhatsApp only for months that have ended. An overdue invoice is marked ⚠️ Overdue. The bakery's owner sees their invoices at `/cloud`.

**The cloud's database.** The BakeWise cloud keeps every bakery's data in Supabase (PostgreSQL) once `HUB_DATABASE_URL` is set on the cloud server; it creates its tables there by itself on start. In Supabase, open the project, press **Connect**, and copy the **Session pooler** address; put the database password into it. Keep the address only in the server's settings. Inside the database each bakery is locked apart: the cloud reads and writes one bakery at a time through a restricted role that cannot see any other bakery. Shop computers never use this database.

**Export and restore one bakery.** An export file holds everything the cloud has for one bakery and nothing of any other; keep it as safely as a backup. A restore first shows what the file holds and refuses a damaged or edited file, or one that clashes with another bakery, without changing anything. Replacing a bakery needs its name typed; what the cloud held for it just before is saved in the backups folder (ending `-before-restore.json.gz`), so a restore can be undone. Other bakeries are never touched. An export from the SQLite cloud restores into the Supabase cloud and back, so this is also how a bakery moves. Afterwards that bakery's sites send everything they hold again by themselves, so work done after the export comes back. A record a shop deleted after the export stays in the cloud copy; bills are cancelled, never deleted, so sales figures are not affected.

# 13. Troubleshooting

| Problem | Cause and fix |
|---|---|
| "Can't reach the server" on a tablet | The server is off, asleep, or its address changed. Reserve its address in the router |
| "This installation isn't set up yet" | Nobody is on the staff yet. Set up the first owner (chapter 2.1) |
| "Set up this device for staff" | The device isn't trusted. Use a setup code (4.6) |
| "PIN sign-in is paused" | 30 wrong PINs in 15 minutes. Wait, and find out who was guessing |
| A biller has no Charge button | Correct: billers send to the cashier. At a one-person outlet give them the Cashier role too |
| A cake isn't on the kitchen board | The advance isn't paid. The cashier collects it or a supervisor confirms it |
| A shop is missing from the bake list | It hasn't sent its indent, or it is still a draft |
| A purchase order is stuck | It is above the approval limit, or the supplier is new or not approved: the owner decides |
| Finance can't pay a bill | It is an *Urgent, no PO* bill waiting for the owner's review |
| End of Day won't submit | An estimate or held bill is waiting, an order is still due, the drawer isn't counted, or the stock count is missing |
| Nothing can be sold: "hasn't been closed yet" | A previous day's End of Day wasn't finished or approved |
| Customers can't open payment links | The public web address is empty or wrong, or the tunnel is down |
| Times and dates are wrong | Set `TZ` or the computer's time zone |

# 14. Security and privacy checklist

| Check | How often | Done |
|---|---|---|
| No sample staff left active; every person has their own PIN that is not easy to guess | At go-live | [ ] |
| Owner and back-office sign-ins use one-time codes | At go-live | [ ] |
| Trusted devices reviewed and old ones removed | Monthly | [ ] |
| Staff who left are made inactive | When they leave | [ ] |
| Last backup is recent and the offsite copy works | Weekly | [ ] |
| Restore tested on a spare computer | Quarterly | [ ] |
| Server updates installed | Monthly | [ ] |

The app stores customers' names, phone numbers, emails, addresses, birthdays and order history. Use it only to serve orders and your loyalty program. Card details are never stored; UPI payments go straight to the bakery's account.
