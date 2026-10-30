---
title: Administrator Guide
subtitle: Set-up, settings, security, backups and upkeep
doc_id: CG-ADM
audience: Bakery owner, administrators, IT support
---
# 1. About this guide

This guide is for the person who runs Cake Guru POS for the bakery: usually the owner. It covers first-time set-up, every setting, staff and devices, products, wholesale, the online shop, backups, updates and troubleshooting. Day-to-day selling is in the **User Guide**.

Cake Guru has two apps on the same server. The **POS** is for the counter and the kitchen of each outlet. The **dashboard** is where you do everything in this guide: settings, staff, products, outlets, wholesale and reports.

> Most of what follows needs the **Admin** role. Managers can do the product, report and money tasks; the guide says where.

## 1.1 What you need

| Item | Requirement |
|---|---|
| Server | A Windows, Linux or Mac computer that stays on during opening hours, or a cloud server |
| Software | Node.js 22.13 or newer (installed by your implementation partner) |
| Staff devices | Any modern browser: Chrome, Edge, Safari or Firefox, on a PC, tablet or phone |
| Printer | Any printer the device can print to (receipt printers work through the browser's print dialog) |
| Internet | Needed only for the online shop, portal, payment links and report emails |

## 1.2 Opening the app

| | POS (counter and kitchen) | Dashboard (owner and office) |
|---|---|---|
| On the server itself | `http://localhost:3000` | `http://localhost:3000/dashboard` |
| On a device in the shop | `http://<server's address>:3000` | `http://<server's address>:3000/dashboard` |
| From outside (once online) | `https://orders.yourbakery.in` (trusted devices only) | `https://orders.yourbakery.in/dashboard` (anywhere) |

The POS signs in with a PIN; the dashboard with your email or mobile number and a password (section 4.3).

# 2. First-time set-up checklist

Work through this list once, in order. Each item is explained later in this guide.

| # | Task | Where | Done |
|---|---|---|---|
| 1 | Sign in to the POS with the Owner PIN and **change it** with the key button | POS, next to your name | [ ] |
| 1a | Give yourself a dashboard sign-in, sign in to the dashboard and turn on one-time codes | POS Staff → Edit, then Dashboard → 🔐 Security | [ ] |
| 2 | Enter the bakery's name, address, phone, GSTIN and receipt footer | Settings → Bakery | [ ] |
| 3 | Set the tax rate, GST split and deposit rules | Settings → Money | [ ] |
| 4 | Set closed weekdays, closed dates and the cut-off for tomorrow's orders | Settings → Order rules | [ ] |
| 5 | Set pickup windows, storage spots and delivery charges | Settings → Pickup & storage, Delivery & till | [ ] |
| 6 | Add your products, categories, prices and stock | Products | [ ] |
| 7 | Set up the cake flavour list, additional options and design album | Cake menu | [ ] |
| 8 | Create bundles and departments; set up the kitchen counters that print KOTs | Products; Settings → Live kitchen (KOT) | [ ] |
| 9 | Add staff with roles and PINs; remove the demo staff | Staff → Team | [ ] |
| 10 | Enter the UPI ID and the public web address | Settings → Payments & links | [ ] |
| 11 | Set up wholesale accounts, menus and standing orders (if used) | Wholesale | [ ] |
| 12 | Configure the online shop | Settings → Online shop & portal | [ ] |
| 13 | Set the backup time and an offsite backup folder; press **Back up now** | Settings → Security & backups | [ ] |
| 14 | Set up phones or laptops used outside the shop | Staff → Devices | [ ] |
| 15 | Configure report email (optional) | Settings → Reports email | [ ] |
| 16 | Decide maker-checker, roll-over time and waste reasons; do the first Start of Day | Settings → Business day | [ ] |

> A new installation contains **demo data** (products, customers, staff with PINs 1234, 2222, 1111, 3333, 4444). Ask your implementation partner to start you on a clean database at go-live, or delete the demo items yourself.

# 3. Settings reference

Open **Settings** (admins only). Change what you need and press **Save settings** at the top.

## 3.1 Bakery

| Setting | Use |
|---|---|
| Name | Shown on the till, receipts, the shop and payment pages |
| Legal / company name | Printed under the name on bills, for example "Ammaiyappan Foods" |
| Phone, Address | Printed on receipts and shown to online customers |
| GSTIN | Printed on receipts and invoices |
| FSSAI licence number | Printed on bills and invoices |
| Currency symbol | ₹ by default |
| Receipt footer | Last line of every receipt, for example "Thank you! Come back soon." |

## 3.2 Money and loyalty

| Setting | Use |
|---|---|
| Default GST rate % | Used for any product or cake template without its own rate; wholesale accounts can be tax-exempt |
| Round walk-in bills to the rupee | Walk-in and table bills are rounded to the nearest rupee (₹250.02 → ₹250.00); the bill shows the round-off. Future and cake orders keep their exact total |
| Prices include GST | Tick it when your prices are what the customer pays (MRP). A ₹90 item then costs ₹90 and the bill shows the GST inside it (₹4.29 at 5 %). Leave it off to add GST on top. Each order keeps the mode it was made in, so changing it doesn't alter past bills |
| GST state code | Your two-digit state code (e.g. 29), used as place of supply in GSTR-1 |
| Default HSN code | 1905 (bread, cakes, pastries) unless a product has its own |
| Suggested deposit % | Pre-filled deposit when taking a future order |
| Deposit needed to confirm % | Orders paid below this stay as **quotes** (off production) until paid or confirmed by a manager. Set 0 to confirm every order |
| GST split | CGST + SGST (same state) or IGST (other state), used by the GST report |
| Loyalty program on | Customers who are loyalty members earn points |
| Spend per point, Points for a reward, Reward value | How points are earned and what a reward is worth. Points are earned at hand-over on the amount after discounts and before tax |

**Discount codes** (Settings, owner only). The till can give only the discounts listed here; staff can't type in their own. A **STAFF** code (10 % off, asks for the staff member's mobile) is set up for you. Use **+ New discount code** for others (a code, a name, **% off** or **flat ₹ off** with its value, and whether to ask for a staff mobile). A flat code never takes more than the bill. Untick *Available at the till* to stop a code; past bills keep it.

**Complimentary bills.** Every complimentary bill needs a reason and a manager's PIN. Set **Daily limit per outlet** to cap their value per day (0 = no limit); over the limit only the owner's PIN approves. Due bills, discounts and complimentary bills are listed in **Reports → Discounts & dues**.

## 3.3 Order rules

- **Closed every week:** tick the days the shop is closed. No orders can be due on those days.
- **Orders for tomorrow close at:** the cut-off time for next-day orders.
- **Closed dates:** add holidays or "orders full" days with a name and a date range.
- Notice periods are set **per product** and **per cake template** on the Products page, and **seasons** for festive items too.

Any rule can be broken by a manager approving with their own PIN; the order records who approved it and why.

## 3.4 Online shop & portal

| Setting | Use |
|---|---|
| Take orders in the online shop | Switches the shop at `/shop` on or off |
| Customers pay online | A deposit, the full amount, or nothing (pay at pickup) |
| Offer delivery online | Lets customers choose delivery and a delivery area |
| Message at the top of the shop | A short notice, for example "Diwali boxes are here!" |

To hide a single product from the shop, untick **Sell in the online shop** on that product. Wholesale-only products never appear.

## 3.5 Reports email

Fill this in only if you want scheduled reports by email.

| Setting | Example |
|---|---|
| Mail server (SMTP host) | `smtp.gmail.com` |
| Port | 465 with SSL, or 587 |
| Username, Password | For Gmail, use an *app password*, not the normal password |
| Send from | The address reports come from |
| Time slots | Slots for the Time slot sales report, one per line: a name and from-to in 24-hour time (e.g. `Lunch 11:00-15:00`). Empty = Morning, Lunch, Evening, Night |

## 3.6 Payments & links

- **UPI ID (VPA)** and **name shown in UPI apps:** payment links and QR codes pay this account directly.
- **Public web address:** the `https://` address where customers reach the app. Payment links, QR codes and portal invites use it. Leave it empty while the app is only used inside the shop.

### WhatsApp updates

Settings → **WhatsApp updates** sends customers who agreed (online checkout tick box, or their customer record) WhatsApp messages: order confirmed, payment link, payment received, ready, and a reminder the evening before. It uses Meta's WhatsApp Cloud API: enter the access token and phone number ID, choose which messages to send, and use **Send test**. The five message templates must first be approved by Meta; their exact text is in `docs/WHATSAPP.md`. Each order lists its messages, with **Retry** for any that failed.

### Online payment (Razorpay)

With a Razorpay account, customers can pay links, online-shop orders and portal invoices by UPI, card or netbanking, and the payment is recorded automatically (method *ONLINE*), confirming quotes once the deposit is reached.

1. In the Razorpay dashboard → **Account & Settings → API keys**, generate keys (use *Test mode* first).
2. Enter the **Key ID** and **Key secret** here, save, and press **Test connection**.
3. Recommended: in Razorpay → **Webhooks**, add the webhook URL shown under the fields, choose the event `payment_link.paid`, set a secret, and enter the same secret here as **Webhook secret**.
4. Make a ₹1 test payment, then switch to live keys.

Secrets are never shown again after saving (type a new one to replace it). The UPI QR stays on the pay page as a second option, and **Mark paid** still works for money that arrives that way. Refunds of online payments are made in the Razorpay dashboard; record them in the app as usual.

## 3.7 Wholesale

| Setting | Use |
|---|---|
| Create standing orders this many days ahead | How far ahead weekly standing orders become real orders |
| Lock orders at | Time on the day before delivery after which changes need a manager |
| Default payment terms (days) | Invoice due date; accounts can have their own |
| Create standing orders automatically | Turn off to create them by hand from the Wholesale page |

## 3.8 Pickup, storage, delivery and till

- **Pickup / delivery windows:** one per line, for example `10:00-11:00`.
- **Storage spots:** where ready orders wait, one per line (Counter shelf, Cake fridge...).
- **Delivery charges:** one per line as `Label|amount`, for example `Within 5 km|50`.
- **Lock after this many idle minutes:** the till locks itself; 0 means never.

## 3.9 Business day

| Setting | Default | Use |
|---|---|---|
| End of Day needs a second person | On | *Maker-checker*: one person prepares the close, a different manager approves it |
| Late sales stop, next day must start at | 05:00 | After End of Day, sales are recorded as late sales of that day until this time. After it, nothing can be sold until Start of Day |
| Waste reasons | Unsold at close, Expired / stale, Damaged, Quality issue, Sample / tasting | The reasons staff choose from when recording waste |

**How the day works:** selling, payments, refunds and stock changes only happen inside an open business day. If a day was never closed, the next morning is blocked until a manager finishes its End of Day. A closed day can be **reopened** by an admin from its End of Day report, with a reason that is recorded; it must then be closed again. Past days and their reports are under **End of Day → Past days**.

## 3.10 Security & backups

| Setting | Recommended | Use |
|---|---|---|
| Staff sign-in only on trusted devices | On | Devices that are not trusted never see the PIN pad |
| Trust every device on the shop's own Wi-Fi | On (shop PC); has no effect on a cloud server | Shop tablets work without set-up |
| Nightly backup at | After closing, e.g. 23:30 | When the automatic backup runs |
| Keep this many backups | 14 or more | Older ones are deleted |
| Also copy each backup to | A OneDrive / Google Drive folder or another drive | A second copy away from the server |

## 3.11 Live kitchen (KOT)

A **counter** is a station in the live kitchen. Press **+ New counter**, name it (for example *Ice-cream counter*) and tick the product categories it makes (*Ice Creams, Waffles, Coolers, Beverages*). A category belongs to one counter only; categories another counter has are shown greyed out.

- Each bill prints **one KOT per counter** with only that counter's items, no prices. Categories not on any counter never print a KOT.
- KOT numbers start at 1 every business day, per outlet.
- **Print the bill and its KOTs as soon as a sale is charged:** on by default. Off, staff print them from the done screen.
- Dine-in tables print a KOT for each round of new items; cancelling a sent item or a table needs a manager's PIN and prints a CANCEL KOT.

**Bill numbers** are made when a bill is completed (a walk-in sale at once, an order when it is handed over or delivered): `26-27/GN/10/0001` is the financial year (April to March), the outlet's **short code** (Outlets), the month, and a running number that restarts at 0001 each month for each outlet. Give every outlet its own short code.

# 4. Staff, roles and devices

## 4.1 Adding staff

1. Go to **Staff → Team** and press **+ Add staff**.
2. Enter the name, tick the roles and give a 4–8 digit PIN.
3. Press **Save**. Tell the person their PIN privately; they can change it later with the key button.

| Role | Can do |
|---|---|
| Admin | Everything, including settings, staff, rights, devices and backups, **except recording sales** |
| Manager | Products, reports, money, cancellations, timesheets, approvals (manager PIN), wholesale, the till |
| Biller | Outlet staff: the till, tables, cake orders, payments and customers. Cannot cancel, reprint or see reports unless given the right |
| Wholesale | Wholesale orders and standing orders |
| Kitchen | Only the Cake kitchen screen: cakes to make, without prices, phone numbers or other orders |
| Dispatcher | Only the Dispatch screen: prepared deliveries, addresses and amounts to collect |
| No roles | Time clock only |

Roles add up: a person can be Biller + Wholesale. When someone leaves, **Edit** them and untick **Active**; their history stays.

**Admins don't bill.** An admin can't record a sale, take a payment or hand over an order, and no PIN changes that. If the owner must also work the till, tick **Biller** for them on purpose; the change is recorded.

**Rights.** **Staff → Edit → Rights** shows every right, ticked from the person's roles:

| Group | Rights |
|---|---|
| Billing | Take-away bills, dine-in tables, orders and cake orders, due bills, ask for complimentary bills, take payments, hand over orders |
| Bill control | Reprint a bill, cancel bills and refund, take items off a table after the KOT, cancel a table |
| Discounts | Apply discount codes, redeem loyalty points |
| Cash & day | Open and close the drawer, see the cash the drawer should hold, Start of Day |
| Reports | One right per report group (sales, items, tax, customers, control, staff, stock) and downloading Excel / CSV |
| Products | Add and change products and prices |

Tick or untick to change it for that person only; **Reset to role** puts the defaults back, and the staff list shows "N rights changed". Without *See the cash the drawer should hold* the drawer count is **blind** (the expected amount is hidden). When someone lacks a right, a **manager's** PIN (a different person) approves that one action. **History** lists every role and rights change with who made it; the switch from Cashier to Biller is recorded there as *System*.

## 4.2 PIN safety

- Every person must have their own PIN; never share PINs. The person signed in is recorded on every order, payment and refund.
- Five wrong PINs pause that device for a minute. Thirty wrong PINs across the shop within 15 minutes pause PIN sign-in everywhere for 15 minutes, because someone may be guessing. Restarting the app ends the pause.
- If a staff member forgets their PIN, an admin sets a new one under **Edit**.

## 4.3 Dashboard sign-in

The dashboard opens from anywhere, so it uses a stronger sign-in than the PIN:

1. **Staff → Edit** the person (admins, managers and wholesale staff only; billers can't use the dashboard).
2. Under **Dashboard sign-in**, enter their **email or 10-digit mobile number** and a **password** of 8 or more characters. Tell them the password privately. It is temporary: the first time they sign in to the dashboard, they must choose their own before they can do anything else.
3. They open `/dashboard`, sign in, and can change the password under **🔐 Security**.

**One-time codes (recommended for owners and managers).** In **🔐 Security → One-time codes → Turn on**, scan the QR code with an authenticator app (Google Authenticator, Microsoft Authenticator, Authy), then type the 6-digit code it shows. From then on, signing in needs the password and the current code.

| Situation | What to do |
|---|---|
| Forgot the password | An admin enters a new one under **Staff → Edit** |
| Lost the phone with the codes | An admin ticks **Turn off their one-time codes** under **Staff → Edit**; they turn codes on again with the new phone |
| Someone leaves | Untick **Active**, or clear their dashboard sign-in |
| You are the only admin and are locked out | On the server: `npm run set-login -- "<your name>" <email or mobile> <new password>` |

Five wrong passwords or codes pause that sign-in for 15 minutes. A new password, a changed sign-in or a role without dashboard access signs the person out of the dashboard at once. Dashboard sessions last a week of inactivity; **↩ Sign out** ends one.

## 4.4 Trusted devices

When the app is on the internet, only these can show the staff sign-in:

- devices on the shop's own network that connect directly to the server (if *Trust every device on the shop's Wi-Fi* is on), and
- devices you have set up with a one-time code.

**To set up a phone or laptop:**

1. On a device that is already signed in as admin, go to **Staff → Devices** and press **+ Set up a device**.
2. A 12-character code appears. It works once, for 30 minutes.
3. On the new device, open the app's web address. It shows *Set up this device for staff*. Enter the code and a name such as "Meera's phone".
4. The PIN pad appears. Staff sign in as usual.

**Lost or stolen device:** go to **Staff → Devices** and press **Remove** next to it. It is signed out at once.

**No trusted device left** (for example on a new cloud server): on the server run `npm run device-code` and use the code it prints.

## 4.5 Time sheets

**Staff → Time sheets** (managers) shows hours per person for a period. Fix a missed clock-out with **Edit** (a reason is required and kept). Export a CSV for payroll.

# 5. Products and production set-up

Managers and admins can do everything in this chapter.

## 5.1 Products

On **Products**, press **+ New product**. The main fields:

| Field | Use |
|---|---|
| Name, Category, Price | Shown on the till and in the shop |
| Short code | The number staff type on the till (100, 101…). Leave blank for the next free number; each code can be used once |
| Sold by weight | For loose sweets and savouries: the price is per kg and the till asks for the weight (for example 0.100 kg) |
| Wholesale price | Default price for wholesale accounts without a menu price |
| Track stock, Stock, Low stock | Stock goes down with each walk-in sale; low stock is flagged in reports |
| Cost price | Optional. Lets the wastage report value waste at cost as well as at selling price |
| Shelf life (days) | Turns on expiry tracking: stock is kept in dated batches, used oldest first. Blank = not tracked, 0 = sell the same day |
| GST rate, HSN code | Leave on *Shop default* unless the item is taxed differently (e.g. beverages at 18%). Cake templates have the same two fields. Each bill shows GST per rate |
| Days' notice | Minimum notice for future orders of this product |
| Wholesale only | Hidden from the till and the shop |
| Wholesale minimum and step | For example minimum 10, then steps of 5 |
| Sell in the online shop | Untick to hide from `/shop` |
| Departments | Which teams make it (production lists) |
| Seasons | Limit a festive item to its season |

### Stock and waste

Every change to stock is recorded with who, when and why. On **Products**, press **Stock…** on a product to record one of these, and to see its history:

| Kind | Effect |
|---|---|
| Baked, Received | Adds to stock |
| Waste (with a reason), Staff use | Removes from stock |
| Physical count | Sets the total; the difference is recorded as a count correction |
| Other adjustment | Adds or removes, with a reason |

Walk-in sales remove stock and cancelled walk-in sales put it back automatically. The morning bake is entered at Start of Day or with **Production → Add baked stock**, and leftovers and waste are counted at End of Day. The **Wastage** report shows waste by reason and product, valued at price and at cost, and as a percentage of sales. **Stock movements** lists every change.

Waste reasons are set in **Settings → Business day**.

**Expiry:** for products with a shelf life, each bake or delivery becomes a batch with a best-before date (the default from the shelf life, or a date typed when receiving stock). The till and Products page flag items that expire today or have expired, End of Day shows the expiring quantity with a **Waste what's expiring** button, and the **Expiry** report lists every batch on hand, oldest first.

## 5.2 Custom cakes

The cake order form uses three lists under **Cake menu** in the dashboard (managers):

- **Flavours:** each row is a flavour with its weight and egg/eggless in the name, for example "Black Forest 1kg Eggless", and a **price per unit**. An order multiplies it by the quantity. **📋 Paste a list** adds many at once, one per line as `Name@price`.
- **Additional options:** name, GST % and how it is charged: **Fixed charge**, **Per unit of cake** (price × the cake's quantity, for example ₹2000 per kg) or **Price typed at order**.
- **Album:** design photos with a category, which staff pick with **Choose from album**.

Untick **In use** to hide an item; orders already taken keep their own copy, so deleting is also safe.

Cake orders follow the deposit rule in Settings → Money: below it they are saved as quotes and stay off the kitchen list.

The cake templates below are used by the **online shop** only:

- **Templates:** for example Round and Sheet. Set whether stacked tiers are allowed, the department that makes them and the days' notice.
- **Sizes:** price, servings, standard layers, extra-layer price, and options the size does not offer.
- **Pick lists:** sponge, filling, frosting and decoration, each with an upcharge and a sort order. A flavour or filling upcharge is charged once per tier that uses it.

## 5.3 Bundles

Press **+ New bundle**. A bundle is made of choice groups, for example "6 cupcakes, at most 2 flavours, at least 3 of each". Choose one pricing mode: a fixed price, the sum of the items chosen, or the sum plus a packaging and labour charge.

## 5.4 Departments and seasons

- **Departments** (for example Pastry, Bread, Cakes & Decorating) give each team its own production list. A product can be in several.
- **Seasons** have start and end dates. Products in a season can only be ordered for dates inside it.

# 6. Wholesale set-up

## 6.1 Menus

**Wholesale → Menus**: create a price list and add items with prices. An item without a price uses retail minus the account's discount. Assign menus to accounts; if an account has two menus with the same item, the lower price wins.

## 6.2 Accounts

**Wholesale → Accounts → + New account**, then on the account page:

- delivery addresses, each with its own delivery charge
- credit limit, payment terms, **GSTIN** (puts their invoices in GSTR-1 B2B), tax-exempt number, discount, and a **suspend** switch
- a weekly **standing order** grid for each address

## 6.3 Portal access

On the account page, under **Portal access**, press **Invite** and enter the contact's name and email. Send the one-time link (valid 7 days) by WhatsApp or copy it. The contact sets their own password. Use **New link** to resend or reset a password, choose what each contact may do (order, invoices), and disable a contact to sign them out immediately.

# 7. Outlets and the central kitchen

Use **Outlets** (admins) when the bakery has more than one shop, or a central kitchen that supplies the shops. With one outlet, nothing else changes.

## 7.1 Outlets

Add each shop and the kitchen with **+ Add outlet**: name, short code (it appears in bill numbers, for example GN in 26-27/GN/10/0001), type (*Shop* or *Central kitchen*), address and phone, which kitchen **supplies** it, and whether customers can choose it for **online pickup**. Everything that existed before belongs to the first outlet, "Main shop".

Each outlet keeps its **own** stock and expiry batches, cash drawer, Start and End of Day, Today list and menu. Orders, payments, stock movements and clock-ins are recorded against the outlet where they happen; reports have an **Outlet** filter.

**Which outlet a person works at:**

- A device can be tied to an outlet (**Staff → Devices**, the outlet list next to each device), so a shop's till always signs in there.
- Each staff member can have a **home outlet** (**Staff → Edit → Works at**). Billers stay at their home outlet; managers and admins switch with the 📍 chip under their name.
- Wholesale orders are made by the wholesale outlet (outlet 1 unless changed).

## 7.2 Menu, prices and par stock

On **Outlets → Menu & prices**, choose an outlet:

| Column | Use |
|---|---|
| Sell | Untick what this outlet doesn't sell (it disappears from its till and its online menu) |
| Price here | An outlet price; leave empty for the normal price |
| Par stock | How many to hold at the start of a day; indents suggest *par − stock* |

**Copy this menu to…** replaces other outlets' menus, prices and par with this one. **Change prices…** raises or lowers prices at chosen outlets by a percentage or an amount, for all products or one category, rounded to ₹1, ₹5 or ₹10.

## 7.3 Dispatch slots and indents

On **Outlets → Dispatch slots**, add the kitchen's runs, for example *Morning run*, leaves 06:00, indents close at 20:00 the day before. A shop's indent submitted after the cut-off needs a manager's PIN, and the indent records who allowed it.

1. **Shop:** **Indents → + New indent**: pick the date and slot; quantities are pre-filled from par stock minus current stock; adjust and **Send to kitchen**. It can be edited or cancelled until dispatched.
2. **Kitchen** (staff working at the kitchen): **Indents** shows every shop's requests for the date by slot, and the totals to make. The kitchen's **Production** list includes them in an *Indents* column.
3. **Kitchen:** **Dispatch** each indent, entering what actually goes in the van. Stock leaves the kitchen.
4. **Shop:** **Receive** the indent, entering what arrived. Stock comes into the shop; any difference from what was sent stays on the indent.

# 7A. Inventory, online platforms and money extras

## 7A.1 Inventory (dashboard → Inventory)

- **Stock**: raw and semi-finished **materials** with unit, category, low-stock level and average cost. **Stock count**, **Wastage** and **± Adjust** record what's really there; **🥣 Make** turns a semi-finished recipe's materials into stock (for example sugar syrup).
- **Recipes**: what one item (or one batch of a semi-finished material) uses. Each sale takes its recipe's materials off stock, and **Food costing** shows cost against price.
- **Suppliers**, **Purchases** (bills, returns, payments, what's still owed), **Purchase orders** (raised, approved by a different manager, received as a purchase) and, with several outlets, **Transfers** (sent, received, variance).
- Twenty inventory reports are in **Reports → Inventory**.

## 7A.2 Products and customers

The product editor has **Group**, **Brand**, **Tags** and **Commission** (% or ₹ per item, for the staff commission report). Customers have a **Locality** and a **wallet**.

## 7A.3 Offers

In **Discount codes**, a code can be **% off**, **flat ₹ off** or **Buy X get Y** on a product, with a **minimum bill**, and can be **Automatic** (applies by itself; no code to type). Only admins make them.

## 7A.4 Settings → Online platforms & expenses

List each platform as `Name, commission %` (for example `Swiggy, 22`) and the **expense categories**. Orders from Swiggy / Zomato are **entered by hand** at the till (no live connection); the commission is worked out from this list.

## 7A.5 E-invoice

For a bill to a customer with a GSTIN, open it and press **E-invoice**: download the **NIC schema 1.1 JSON** (one bill, or a whole month), upload it on the government portal, then type the **IRN**, **Ack no.**, **Ack date** and the **signed QR** back in. The receipt then prints the IRN and QR. Invoice numbers must be 16 characters or fewer; shorten the outlet code if not.

# 8. Backups and restore

## 8.1 What is backed up

Every backup is **one file** containing the whole database (orders, customers, products, staff, settings...) **and** all cake photos. Backups are kept in the `data/backups` folder on the server, and copied to the extra folder if you set one.

## 8.2 Daily routine

- **Automatic:** every night at the set time. If the server was off, a backup is taken as soon as it starts again.
- **Check:** **Settings → Security & backups** shows the last backup time and any warning in red.
- **By hand:** press **Back up now** before big changes (price updates, updates to the software).
- **Download:** the **Download** button saves a copy to your computer. Keep one copy away from the shop at least weekly if you have no synced folder.

## 8.3 Restoring

Restoring replaces all current data with the backup. Do it only when data is lost or damaged, and preferably with your support partner.

1. Stop the app (on a shop PC: end the *Cake Guru POS* task in Task Scheduler; on Docker: stop the `app` service).
2. In the app folder, run:
```
npm run restore -- cakeguru-2026-10-21_233000-auto.db
```
3. Start the app again and check recent orders.

The replaced database is kept as `cakeguru.db.before-restore-<time>`, so a restore can be undone.

> Test a restore on a spare computer once a quarter. A backup you have never restored is only a hope.

# 9. Running the server

## 9.1 Starting and stopping

| Set-up | Start | Stop |
|---|---|---|
| Shop PC (installed task) | Starts with Windows automatically | Task Scheduler → *Cake Guru POS* → End |
| Shop PC (by hand) | `npm start` in the app folder | Ctrl+C in that window |
| Demo | Double-click `Start demo.cmd` | Press Enter in its window |
| Cloud (Docker) | `docker compose -f deploy/docker-compose.yml up -d` | `... stop app` |

## 9.2 Server settings

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | 3000 | Port the app listens on |
| `HOST` | 0.0.0.0 | Use 127.0.0.1 behind a proxy on the same machine |
| `DB_PATH` | `data/cakeguru.db` | Database file; photos and backups live next to it |
| `TRUST_PROXY` | loopback | Which proxies to believe for the visitor's address and HTTPS |
| `TRUST_LOCAL_NETWORK` | not set | Set to `0` on cloud servers |
| `BACKUP_DIR` | not set | Folder that receives a copy of every backup |
| `TZ` | system | Time zone, for example `Asia/Kolkata` |

Hosting options (shop PC with Cloudflare Tunnel, cloud server with Caddy, or a container platform) are described step by step in `docs/DEPLOY.md`.

## 9.3 Updating the software

1. Press **Back up now**.
2. Stop the app.
3. Replace the program files with the new version (keep the `data` folder).
4. Run `npm ci --omit=dev` in the app folder.
5. Start the app. The database is upgraded automatically on start.
6. Check the version and the release notes from your support partner.

## 9.4 Monitoring

`/healthz` returns `{"ok":true}` while the app and database work. Point a free uptime monitor (UptimeRobot, Better Stack) at `https://<your address>/healthz` to be alerted if the online shop goes down.

# 10. Troubleshooting

| Problem | Cause and fix |
|---|---|
| "Can't reach the server" on a tablet | The server is off, asleep, or its address changed. Check it is on, and reserve its address in the router |
| "Set up this device for staff" appears | The device isn't trusted. Use a setup code (section 4.3), or connect to the shop Wi-Fi with the server's local address |
| "PIN sign-in is paused" | 30 wrong PINs in 15 minutes. Wait 15 minutes or restart the app, and find out who was guessing |
| Customers can't open payment links | The public web address is empty or wrong, or the tunnel / server is down. Check Settings → Payments & links and open `/healthz` |
| Scheduled report emails don't arrive | Check the SMTP settings; Gmail needs an app password. The report is still in the report inbox |
| Backup warning in red | The extra folder doesn't exist or isn't writable. Fix the path, then press **Back up now** |
| Times and dates are wrong | The server's time zone differs from the shop's. Set `TZ` or the computer's time zone |
| Standing orders weren't created | *Create standing orders automatically* is off, or the account is suspended |
| A cancelled cash order didn't refund | The drawer was closed; record the refund as **paid out** in the next drawer session |
| Nothing can be sold: "hasn't been closed yet" | A previous day's End of Day wasn't finished. A manager opens **End of Day**, completes or approves it |
| End of Day won't submit | A step still says *To do*: orders still due, the drawer, the UPI / card note, or a leftover count or waste reason |
| A mistake was found after closing | Enter the correction today (it belongs to today), or an admin reopens the day from its report |

# 11. Security and privacy checklist

| Check | How often | Done |
|---|---|---|
| Demo PINs removed; every person has their own PIN | At go-live | [ ] |
| Trusted devices on; list of devices reviewed and old ones removed | Monthly | [ ] |
| Staff who left are made inactive | When they leave | [ ] |
| Last backup is recent and the offsite copy works | Weekly | [ ] |
| Restore tested on a spare computer | Quarterly | [ ] |
| Server's Windows / Linux updates installed | Monthly | [ ] |
| Software updated to the latest version | When released | [ ] |

The app stores customers' names, phone numbers, emails, addresses, birthdays and order history. Use it only to serve orders and your loyalty program, publish a privacy policy on your website, and answer customers who ask to see or delete their data. Card details are never stored; UPI payments go straight to the bakery's account.
