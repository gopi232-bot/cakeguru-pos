---
title: User Guide
subtitle: The counter, cakes, the kitchens and the end of the day
doc_id: BW-USR
audience: Billers, cashiers, supervisors, icing team, live kitchen, riders, back-office staff
---
# 1. Getting started

## 1.1 Who does what

BakeWise POS gives each job its own role. What you see depends on your role.

| Role | Works in | Does | Never does |
|---|---|---|---|
| Biller | POS | Builds bills and cake orders, holds and resumes bills, settles a finished cake (final weight and add-ons) | Takes money, gives discounts |
| Cashier | POS | Collects payments and advances, accepts due and complimentary bills, gives back excess advance, counts the drawer | Changes items or prices on a bill, settles a due bill |
| Supervisor | POS | Approves at the counter with their PIN (discount codes, cancellations, a cake without advance), asks the kitchen for stock and counts it in, counts stock at day-end, sees Kitchen reports | Collects money |
| Icing team | POS | Chooses the chef, makes the cakes, photographs them and marks them prepared, sees Kitchen reports | Sees prices or the guest's phone |
| Live kitchen | POS | Accepts and finishes KOTs, sees KOT reports for its shop | Anything else |
| Dispatcher (rider) | POS | Delivers prepared cakes and collects the balance | Anything else |
| Finance manager | Dashboard | Settles due bills, refunds, approves the day close, assigns rush-hour cashiers | Bills |
| Production manager | Dashboard | Bake list, finished goods, sends stock to shops, asks stores for raw materials | Raises purchase orders |
| Purchase manager | Dashboard | Raw materials, purchase orders, receiving goods, sends materials to production | Sees the bake list or finished goods |
| Admin (owner) | Dashboard | Menu, prices, discount codes, staff, settings, approvals, all reports | Records sales or enters data |

At a small shop one person can hold two roles (for example Biller and Cashier). Each action is still recorded under the role used.

## 1.2 Signing in

On a brand-new installation, the first screen is **Set up your bakery**. Only the owner fills it in, once, on the server computer (see the Administrator Guide).

The POS opens on a **PIN screen**. Type your own PIN and press **Sign in**. Your name and role appear at the top. Everything you do is recorded under your name, so never use someone else's PIN.

- Press **Lock** (padlock) when you step away. The till also locks itself after a few idle minutes.
- Change your own PIN with the **key** button next to your name.
- Five wrong PINs pause the keypad for a minute.

**When you're not allowed.** If something needs a right you don't have (cancelling a bill, a reprint), the app says so and asks for a **supervisor's PIN**. Another person must type it; your own PIN never approves your own request. Admins don't bill at all: if the till says *Admins don't record sales*, a biller must make the bill.

> If the screen says **Set up this device for staff**, this device isn't allowed to sign in yet. Ask your admin for a setup code.

## 1.3 The menu

This guide is mostly about the **POS**, the app at the counter and in the kitchens. Its menu depends on your role:

| Menu item | What it is for | Who sees it |
|---|---|---|
| Today | Your home screen. Billers: their own business, held bills, cakes ready for settlement. Cashiers: estimates waiting, money to give back, the drawer | Biller, cashier, supervisor |
| New Sale / Order | The till: walk-in bills, future orders, tables | Biller |
| Cake order | The custom cake order form | Biller |
| Cake kitchen | The icing team's board | Icing team, supervisor |
| KOTs | Kitchen tickets for the live kitchen | Live kitchen (others can look) |
| Dispatch | Prepared deliveries, addresses and what to collect | Dispatcher |
| Orders | Find, open and print orders | Biller, supervisor |
| Stock | What is on the shelf; waste; the day-end count | Supervisor |
| Indents | Ask the kitchen for stock and receive it | Supervisor |
| Customers | Customer details, history, loyalty | Biller |
| Reports | Your role's own reports (cashier reports, Kitchen reports, KOT reports) | Cashier, supervisor, icing team, live kitchen |

The owner and back-office staff use the **dashboard** (`/dashboard`) with an email or mobile number and a password. Chapter 10 describes it briefly.

# 2. Billing at the counter

## 2.1 The biller makes the bill, the cashier takes the money

A walk-in bill goes through two people:

| Step | Who | What happens |
|---|---|---|
| 1. Build the bill | Biller | Items, sizes, add-ons, kitchen notes |
| 2. Send to cashier | Biller | The bill becomes a numbered **estimate**, marked *Not a tax invoice*. The price is frozen and the stock is kept aside |
| 3. Collect | Cashier | The customer pays. Only now is the **tax invoice** made, the KOTs go to the kitchen and the stock moves |
| 4. Hand over | Counter | Goods are handed over only against the invoice with its seal: **PAID**, **DUE BILL** or **COMPLIMENTARY** |

At an outlet with only one person at the counter, the owner gives them both the Biller and Cashier roles, and the button reads **Charge** instead of **Send to cashier**. In a rush, the finance manager can make a biller a cashier for a while from the dashboard (*Rush-hour cashiers*); that biller then bills and collects in one step.

## 2.2 Building a bill (biller)

1. Open **New Sale / Order**. The menu is on the left, the search box and this customer's bill in the centre, and the categories and item tiles on the right.
2. Tap a tile, or type an item's **short code** (the number on its tile, e.g. **101**) and press **Enter**. Change quantities in the bill, or tap the number to type it.
   - **Sizes and add-ons:** some items (pizza, for example) open a small window. Pick a size (compulsory), tick any add-ons (optional) and press **Add to bill**. The tile says "from" the lowest price. The bill reads *Margherita pizza (Large)* with *+ Extra cheese* under it.
   - **Food type:** a green, red or yellow dot on a tile means Veg, Non-veg or Eggless.
   - **Loose sweets** (price shown as **/kg**) ask for the weight: tap **100 g**, **250 g**, **500 g** or **1 kg**, or type it in grams (375) or kg (0.375).
3. Optional: choose a customer (for loyalty points), or tap **Kitchen note** under a kitchen item ("less spicy").
4. Press **Send to cashier**. A slip with the **estimate number** prints for the customer to take to the cash counter. Press **Next customer**.

**Holding a bill.** Press **Hold** to park a bill (a customer who went to fetch something). Any till at the same shop can resume it. A held bill has no number, takes no money and doesn't touch stock. Deleting a held bill asks for a reason. The day can't be closed while held bills are open.

## 2.3 Collecting (cashier)

The cashier's **Today** screen shows money only: the estimates waiting, today's payments, **Money to give back** and the drawer.

1. Open an estimate from the waiting list (or type its number).
2. Press **Collect ₹…**, choose **Cash**, **Card**, **UPI**, **Wallet**, **Gift card** or a mix, and for cash type the amount received; the app shows the **change**.
3. Press **Done**. The tax invoice prints with its bill number, and any KOTs go to the kitchen.

On an estimate the cashier can also:

- **Return to biller** (the customer wants a change): give a reason. It waits in the biller's held bills with the same number, to be changed and sent again.
- **Void** (the customer doesn't want it): give a reason. No PIN is needed, because no invoice or KOT exists yet. Voided estimates show in the *Estimates not billed* report.

If a biller changes an item price while an estimate waits, the estimate goes back to the biller.

Every invoice gets a **bill number** like **26-27/GN/10/0001**: the financial year, your outlet's code, the month, and a number that starts at 0001 each month. Every bill is rounded to the rupee and shows its round-off. A bill printed again says **Duplicate Copy**.

## 2.4 Discounts

Nobody can type in a discount. Only the **discount codes** the owner has set up can be given (a % off or a flat ₹ off), and only a **supervisor** can give one.

- The biller taps **Discount** and picks the code. When the bill is sent, a **supervisor types their PIN** to approve it.
- A code such as the staff discount asks for the **staff member's mobile number**, which stays on the bill.

## 2.5 Due bills (pay later)

For a regular customer who takes the goods now and pays later:

1. The biller adds the items, taps **Due bill**, and enters the customer's **name** and **mobile number** (both required).
2. It goes to the cashier like any estimate. The cashier presses **Accept due bill**. The invoice is marked *DUE BILL*. The cashier takes no money on it.
3. The money is collected later **by finance only**, on the dashboard's **Due bills** screen. Finance's money stays out of the shop's drawer.

## 2.6 Complimentary bills

When goods are given free (a tasting sample, goodwill after a complaint):

1. The biller taps **Complimentary** and chooses a **reason**. A **supervisor types their PIN** to approve.
2. The cashier presses **Accept complimentary**. The bill is ₹0 with no GST, but the items still leave stock.

If the owner has set a daily limit and it would be passed, only the owner's PIN approves it.

## 2.7 Kitchen tickets (KOT)

Items made to order in the live kitchen (ice cream, pizza, beverages) belong to a **kitchen section**. When the cashier collects or accepts the bill, each section gets **one KOT with only its own items**, with no prices. Shelf items (pastries, breads) are on the invoice only.

- KOT numbers start at 1 every business day and are printed on the bill, so the customer can match their order when it is called.
- KOTs reach the kitchen on the **KOTs** screen, printed at the cash desk with the invoice (if the owner turned that on), and on a section's own printer if it has one.

## 2.8 The live kitchen

The live kitchen signs in with its own PIN and sees only **KOTs** and its KOT reports.

1. A new KOT appears on the screen. Tap **Accept** when you start making it.
2. Tap **Finished** when the food leaves the counter. A KOT must be accepted before it can be finished, and Finished can't be undone.
3. A **CANCEL KOT** (a cancelled bill or table item) needs only **Seen**.

Billers and supervisors can look at the KOTs screen to see where each order is, but they have no buttons on it.

## 2.9 Dine-in tables (if the bakery uses them)

1. In the bill, tap **Table**, then pick an open table or type a new one (T4) and press **Open table**.
2. Add the items and press **Send to kitchen**. Each section gets a KOT. The items show **Sent**.
3. When the guests order more, choose the table again, add the new items and send. Only the **new** items go out.
4. For the bill, press **Bill**: it goes to the cashier as for a walk-in sale.

Cancelling an item already sent, or the whole table, needs a reason and a supervisor's PIN; the section gets a CANCEL KOT. Any till at the outlet can open the same table.

## 2.10 My business (billers)

The biller's **Today** screen has a **My business** tile: what you brought in today and this month, at the bill total including GST. An estimate counts once the cashier has made it a bill; a cake order counts once its advance is paid, at its final value after settlement. Complimentary and cancelled bills don't count, and a return comes off the biller of the original bill.

# 3. Custom cakes

A cake order moves through these steps:

| Step | Who | Where |
|---|---|---|
| 1. Take the order; the **advance slip** prints | Biller | **Cake order** |
| 2. Collect the advance; the order is **confirmed** and goes to the kitchen | Cashier | Today |
| 3. Choose the chef and **Start preparing** | Icing team | **Cake kitchen** |
| 4. Photograph the cake and **Mark prepared** | Icing team | Cake kitchen |
| 5. **Settlement**: final weight and add-ons used | Biller | Today → *Cakes ready for settlement* |
| 6. Collect the balance (or give back excess); tax invoice | Cashier | Today |
| 7. Hand over, or deliver | Counter or rider | Orders / **Dispatch** |

## 3.1 Taking a cake order (biller)

1. Open **Cake order** (or the **Custom cake** tile).
2. **Order taken by:** who took it (you, by default).
3. **Cake:** for each flavour, choose the flavour, **Egg** or **Eggless** (each flavour has its own eggless rate per kg) and the weight. Use **+ Add flavour** for a cake with two tiers or flavours.
4. Type the **message on cake**.
5. **Design:** upload the customer's photo, or **Choose from album** to pick one of the bakery's designs.
6. **Guest instructions** print on the guest's copy. **Chef instructions** are for the kitchen only. **Voice instructions:** press **Record**, speak, then **Stop**; up to 3 notes.
7. **Additional options (add-ons):** fixed ones add their price, per-kg ones (fondant covering) follow the weight, some ask for a price.
8. **Guest:** a real name (not "walk-in") and a 10-digit mobile number are required.
9. **Delivery:** Take away or Home delivery, the date and time, the outlet, and for delivery the address and instructions. Tick **Enter recipient details** when someone else receives the cake. The kitchen's deadline is set by itself to **1 hour before** the delivery time.
10. **Cost:** add delivery & packing and a discount code if one applies. The **advance** needed is at least **25 %** of the estimate; you may ask for more.
11. Press **Place order**. An **advance payment slip** prints with the order number. You record no money.

If the customer can't pay the advance now, choose **Save as quote** (it stays off the kitchen list until paid), or a **supervisor confirms** it with their PIN (recorded on the order).

## 3.2 Collecting the advance (cashier)

The order waits on the cashier's screen. Press **Collect advance** and take the money. Only now is the order confirmed and sent to the kitchen; the kitchen never sees an unpaid cake. The print is an **ADVANCE RECEIPT**: *not a tax invoice*, no bill number, the advance in big letters and the estimated balance below. An advance is not a sale: it shows separately on the X and Z reports.

## 3.3 The cake kitchen (icing team)

The board has three tiles: **Today's order**, **Future order** (by delivery date) and **Delayed** (past their kitchen deadline, in red). Today's orders can be narrowed to **Pending**, **In process** or **Prepared**. Search by delivery date, time and outlet, and switch between **Tiles** and **Table**.

Each card shows the order number, guest name, *Ready by* time, flavours and weights, cake type, message, chef instructions, design photos, voice notes and options. It never shows prices, phone numbers or the address.

1. Choose the chef in **Choose chef…** and press **Start preparing**.
2. When the cake is done, press **Mark prepared**. A photo is compulsory: **Take photo** or **From gallery**. The photo stays on the order for the shop. Tick **Add this photo to the cake album** to save it as a design, with a category and a minimum order.

Printing: the printer button on a card prints its cake order sheet; the toolbar prints **All order sheets**, a **Consolidated** sheet and a **Product** sheet (each flavour added up). None show prices or phone numbers.

The sponges come from the production kitchen, which bakes them from the bake list. Fillings and frostings stay with the icing team.

## 3.4 Settlement (biller)

A prepared cake appears on the biller's **Today** under **Cakes ready for settlement**, with its photo.

1. Press **Settlement**.
2. Enter the **final weight** and add any **add-ons** used. Nothing else changes: flavour, booked rate per kg, design, customer, dates and payments stay. Add-ons added now use today's price; per-kg add-ons follow the final weight.
3. Save. The **final bill** shows the balance, and the cake goes to the cashier.

A cake can't be settled before it is prepared, or handed over before it is settled.

## 3.5 Balance and hand-over

- **Balance due:** the cashier presses **Collect ₹…**. The tax invoice is made, and a pickup is handed over.
- **Advance covers it exactly:** the order finishes at settlement.
- **Advance is more than the bill:** it shows under the cashier's **Money to give back**. The cashier pays the difference, and it is recorded.
- **Delivery:** it stays ready for the rider, who sees it on **Dispatch** with the address, recipient and amount to collect, and presses **Delivered** after taking any balance.

## 3.6 Cancelling a cake order

If the customer cancels after paying the advance: before the kitchen starts, the whole advance is refunded. After it starts, a supervisor decides how much, with a reason. The cashier pays it out either way.

## 3.7 Kitchen reports

The icing team and the supervisor have **Reports → Kitchen reports**: **Cake orders**, **Flavour wise**, **Chef wise** and **Delayed cakes**. They go by delivery date, can be narrowed to an outlet and printed, and show no prices or phone numbers.

# 4. Future orders and payment links

## 4.1 A future order

1. In **New Sale / Order**, add the items and choose **Future order**.
2. Choose or add the **customer** (name and phone at least).
3. Choose **pickup** or **delivery**, the **date** and the **time window**.
4. The bill warns if the date breaks a rule (shop closed, not enough notice, out of season, past the cut-off) and offers the earliest possible date. A supervisor can approve a break with their PIN and a reason.
5. Save. The advance is collected at the cashier as for a cake. Below the advance needed, the order stays a **quote** and isn't made.

## 4.2 Payment links (UPI)

1. Open the order and press **Request payment**, and enter the amount.
2. Share the link by **WhatsApp** or **copy** it. The customer's page shows the amount, a **Pay with a UPI app** button and a QR code.
3. If the bakery uses **online payment**, the customer can press **Pay online**; it records itself.
4. If they paid the bakery's own UPI QR, check the money has arrived, then press **Mark paid**.

> The app cannot see your bank account. Before pressing **Mark paid**, always check the money has really arrived.

## 4.3 WhatsApp messages

If the bakery uses WhatsApp updates, customers who agreed get messages by themselves when their order is confirmed, a payment link is made, a payment arrives, the order is ready, and the evening before pickup. The order shows each message as *Sent* or *Failed*; press **Retry** on a failed one.

# 5. Shop stock and indents (supervisor)

## 5.1 Asking the kitchen for stock

Shops with a central kitchen don't bake; they **indent**.

1. Open **Indents** and press **+ New indent**.
2. Choose the date and the kitchen's run (slot). For each item you see the usual level, what's in stock and what's already been asked. Type what you need, including your pre-orders.
3. Press **Send to kitchen** before the cut-off shown. After it, an approval PIN is needed. A draft indent doesn't count until it is sent.

The production manager can also send stock you didn't ask for.

## 5.2 Receiving

When the van arrives, the indent shows **on its way**. Press **Receive**, count each item, and confirm. Stock is added to your shop at once and the till tiles show it. Any difference from what was sent stays on record.

## 5.3 Stock, waste and the day-end count

**Stock** shows each item on the shelf, with expiry badges. Record **waste** with a reason. At day-end the supervisor counts every stock-tracked item (see 6.4); the day can't close without it. Made-to-order items (ice cream, pizza, beverages, custom cakes, items with sizes) aren't stock-tracked.

# 6. Starting and closing the day

The shop works in **business days**. Nothing can be sold until someone does **Start of Day**, and the day ends with **End of Day**. A banner at the top always shows where the day stands.

## 6.1 Start of Day (cashier)

1. Press **Start of Day**. Check who closed the last day. If there were **late sales**, tick the box to confirm their cash is with the takings.
2. Enter the **opening float**. The drawer opens with it.
3. Press **Start the day**.

If the screen says *(date) hasn't been closed*, yesterday's End of Day was never finished; it must be finished first.

## 6.2 During the day

- Every cash payment, cash advance and cash refund goes into the drawer by itself.
- Record **Paid in** and **Paid out** with a reason.
- An **X report** shows the expected cash at any time. Advances are shown apart from sales.

## 6.3 Counting the drawer (cashier)

Press **Count & close**, count the notes and coins by denomination, and press **Close drawer & print Z**. The **Z report** shows sales, advances, the money taken, expected and counted cash, and **over / short**.

## 6.4 End of Day

Press **End of Day** and work down the page; each step shows *To do* until it is done.

| Step | What to do |
|---|---|
| 1. Bills waiting | Every estimate at the cashier is collected or voided, and every held bill is resumed or deleted |
| 2. Orders still due | For each order due today: **Hand over**, **Move to tomorrow**, or **No-show** |
| 3. Cash drawer | **Count & close** and print the Z report |
| 4. UPI and card | Type today's totals from the UPI app and the card machine; write why if they differ |
| 5. Stock count | The supervisor counts every stock-tracked item, with waste and its reason. **Waste what's expiring** fills in expired stock |
| 6. Check before you go | Payment links not marked paid, online orders waiting |

Press **Submit for approval**. The **finance manager or the owner** then approves with their own PIN (with *maker-checker* on, a different person from the one who prepared it), or **sends it back** with a note. When approved, stock counts and waste are applied, a backup is taken, and the **End of Day report** can be printed.

## 6.5 Late sales

A customer after the close can still be served. Sales after End of Day was submitted are **late sales** of that day, shown separately on its report. Late selling stops at the roll-over time (05:00 by default).

# 7. Orders, returns and customers

## 7.1 Orders

**Orders** lists all orders with search and filters (date, status, type). Open one to see its items, payments, KOTs, history and photos, and to print it.

## 7.2 Cancelling a bill

Cancelling an issued bill needs a **supervisor** and a **reason**. If the kitchen already had it, the app asks whether the kitchen had made it: if yes, its ingredients show as wastage; if no, they go back to stock. A cancel KOT goes to the kitchen. Refunds on issued invoices are done by finance.

## 7.3 Returns, waive-off, payment changes

From a sale in **Orders** (with the right, or a PIN):

- **Return:** how many of each item come back and why, how the money goes back, and whether they go back on the shelf. A **credit note** (CN/…) is made.
- **Waive off:** write off a small balance, with a reason.
- The **pencil** next to a payment changes its mode (cashiers can do this). Every change is in **History**.

## 7.4 Customers, loyalty, wallet and gift cards

**Customers** holds names, phones, addresses, birthdays, notes and loyalty points. Loyalty members earn points when an order is handed over and can redeem a reward. A customer with a **wallet** balance can pay from it; **Gift cards** are sold and checked from the side menu. Once the bakery has several sites linked by the cloud, wallet, gift card and loyalty need the internet.

# 8. Printouts

| Printout | For | Shows prices |
|---|---|---|
| Estimate slip | The customer, to take to the cashier. *Not a tax invoice* | Yes |
| Tax invoice | The customer, with the PAID, DUE BILL or COMPLIMENTARY seal | Yes |
| Advance slip / Advance receipt | A cake customer, before and after paying the advance | Yes |
| Final bill | A settled cake, before the balance | Yes |
| KOT | Each live-kitchen section | No |
| Cake order sheet, consolidated and product sheets | The icing team | No |
| X and Z reports | The cashier | Yes |

# 9. Reports at the till

Some roles have a **Reports** tab on the POS, for their own shop and view only:

| Role | Reports |
|---|---|
| Cashier | Due bills, payments, day collection, drawer history |
| Supervisor, icing team | Kitchen reports: Cake orders, Flavour wise, Chef wise, Delayed cakes |
| Live kitchen | KOT process time, Cancel KOTs |

Every table in the app shows ten rows at a time with page numbers, a filter on each heading, sorting by clicking a heading, and **Print**, **Export PDF** and **Export CSV** buttons that take every row the filters allow.

# 10. The dashboard (back office)

The dashboard (`/dashboard`) is for the owner, finance, production and purchasing. It has its own sign-in: email or mobile number, password and, if switched on, a one-time code.

| Screen | Who | What |
|---|---|---|
| Home | Owner, finance | Every outlet's day, sales, money, pickups, low stock and anything needing attention |
| Due bills | Finance | Search by day, customer, mobile or bill number; take a full or part payment |
| Rush-hour cashiers | Finance | Give a biller the cashier role for a while; each change is recorded |
| Production → Bake list | Production manager | What each shop indented for the day, one column per shop plus wholesale, and the total to bake. Shops that haven't sent an indent are named. A **sponges** table shows the cake sponges to bake by flavour and size, with the total weight |
| Production → Finished goods | Production manager | Add baked stock, see each shop's indents, **Dispatch** what is really in the van, send stock unasked, ask stores for raw materials |
| Stores & purchasing | Purchase manager | Raw materials, purchase orders, receiving goods, sending materials to production, suppliers, the month-end stock audit |
| Reports | Owner, finance, managers | Every report, for any outlet and period (chapter 11) |
| Products, Staff, Settings, Outlets | Owner | See the Administrator Guide |

The owner can look at the production side but can't change it, apart from owner decisions: approving purchase orders, reviewing bills, confirming suppliers and approving the month-end audit.

Where the bakery uses it, finance also has a separate **finance workspace** (`/finance`) for supplier bills and payments, salaries, expenses, budgets and the outlets' daily collections. It is described in the Administrator Guide.

The online shop and the wholesale portal, when installed on a phone, are named after your bakery.

## 10.1 Head office on the BakeWise cloud

When the bakery's outlets are linked to the BakeWise cloud, the owner and head office can see every outlet from a phone or any computer, at the address BakeWise gives you followed by `/cloud`. You see your own bakery only.

**First time, or after a new code:**

1. Open `/cloud` and press **First time or new code**.
2. Enter your email or mobile number, the **setup code** you were given, and a new password of 8 or more characters (twice).
3. Press **Set password & continue**. Next time, just sign in with your email or mobile and password.

**Figures** shows, for the day you pick: sales, money taken, bills and refunds for the whole bakery, then the same by outlet. **Sites** shows when each outlet last reported and how many entries it still has waiting. Figures are only as new as each outlet's last report: an outlet without internet keeps billing and catches up later. A ⚠️ means an outlet has not reported for more than 15 minutes. The page refreshes itself every minute.

**My password** changes your password. **Sign out** is at the top right. The owner also has **Logins**, to add head-office staff and give new codes (see the Administrator Guide), and **Invoices**, which lists BakeWise's invoices to your bakery with their amount, due date and whether they are paid; **Print** opens one to print or save as PDF.

Forgot your password? Ask your bakery's owner (or BakeWise, for the owner) for a new setup code. Never share a code or password, and never send a code by message or photo.

# 11. Reports (dashboard)

Open **Reports**. The list is grouped (Sales, Items, Tax, Customers & dues, Control, Staff & kitchen, Stock, Inventory, Online, Cash, Kitchen) and the **Find a report** box filters it. Choose a report and a period, and whether dates mean when the order was **placed**, **handed over** or **paid**.

| Group | Main reports |
|---|---|
| Sales | Executive summary, Sales summary, POS collection, Day / month / year wise, Transactions, Orders master, Payment wise bills, Payments, Invoice series, Time slot sales |
| Items | Items sold, Items by result, Items by day, Hourly sales, Items with bill numbers, Biller wise items, Category wise, Cakes: flavours & add-ons. Each size of an item shows by its own name |
| Tax | GST summary, Tax by item, HSN wise, GSTR-1 |
| Customers & dues | Customer spend, Due payments received, Advance orders, Loyalty points, Discounts & coupons, Discounts, dues & complimentary |
| Control | Cancelled bills, Items cancelled after KOT, Reprinted bills, Estimates not billed, Settlement, NC items, Cash drawer |
| Staff & kitchen | Staff sales, Cake kitchen times, KOT process time, Delivery sheet |
| Stock, Inventory | Wastage, Stock movements, Expiry, and the raw-material reports |
| Online & wallet | Online orders, Platform summary, Customer wallet, Gift cards, **WhatsApp messages** (sent per outlet each month, against the 1,000 a month included in the plan) |

Most sales reports filter by bill status, order type, payment, a time window and one or more outlets. Each table has **Columns**, **Sub-totals by** and **Show minimum, maximum and average**. Every report can be printed, saved as PDF, or downloaded as **Excel** or **CSV**, and saved with a schedule to arrive in the **Report inbox** (and by email, if set up).

> Check the GST summary with your accountant before filing returns.

# 12. Quick answers

| Question | Answer |
|---|---|
| The till locked while I was serving | It locks after idle minutes. Type your PIN again; nothing is lost |
| As a biller, where is the Charge button? | Billers send the bill to the cashier. Only someone with the Cashier role collects |
| The customer wants a discount | Pick the owner's discount code; a supervisor approves it with their PIN |
| The cake isn't on the kitchen board | Its advance hasn't been paid yet. The cashier collects it, or a supervisor confirms it |
| I can't mark a cake prepared | Add the photo of the finished cake first |
| I can't settle a cake | It must be marked prepared by the kitchen first |
| A due bill customer wants to pay | Finance takes it on the dashboard's Due bills screen, not the cashier |
| "Estimates still waiting" at End of Day | The cashier collects or voids them first |
| "Start the day before selling" | Nobody has done Start of Day yet. Do it from the banner |
| "(date) hasn't been closed yet" | Yesterday's End of Day wasn't finished. It must be completed first |
| The app says "Can't reach the server" | Check the Wi-Fi, then tell your supervisor: the shop computer may be off |
| A customer came after we closed | Serve them: the sale is recorded as a late sale of today |
