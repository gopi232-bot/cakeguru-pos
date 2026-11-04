# BakeWise POS — business rules

Status: **Rules confirmed by the owner on 1 Nov 2026.** Part 3 lists what the till still has to do.

How to use this document:
- Every rule has a number (R1, R2…). Code, tests and change requests refer to these numbers.
- Rules marked **(you said)** come from your own instructions. Rules marked **(confirmed)** were proposed and confirmed by you on 1 Nov 2026.
- A rule is "done" only when the till follows it on every screen it applies to and a test checks it, including what must **not** happen.

Decision (2 Nov 2026, owner's note): there are **two applications**. The **POS** (PIN pad, `/`) is for billers, cashiers, supervisors and the icing team. The **dashboard** (password, `/dashboard`) is for the admin, finance manager, production manager and purchase manager. Today both run on the same server and database; that may change once the rules are final.

---

## Part 1 — Who does what

| Role | App | Does | Never does |
|---|---|---|---|
| Biller | POS | Makes estimates and cake orders, holds and resumes bills, sets final cake weight at pickup | Takes money (R2), gives discounts (R8) |
| Cashier | POS | Collects payments and advances, returns excess advance, X report; changes a payment mode, returns an estimate to the biller or voids it (R35, R36); accepts due bills; reads the shop's cashier reports (R39). Sees only money on their home screen | Changes items or prices on a bill; settles a due bill (R39) |
| Supervisor (shop) | POS | Sees Kitchen reports (R26). Receives and counts kitchen stock, asks for stock (R58), records wastage, day-end stock count. Approves at the counter with their PIN: discount codes (R8), a cake without advance (R16), cancellation refunds (R34), cancelling an issued bill (R37, R43). An estimate is not an issued bill: the cashier voids it with no PIN (R35) | Collects money, types in an arbitrary discount |
| Icing team | POS | Chooses the chef, makes cakes, adds the finished photo and marks them prepared (R25), sees Kitchen reports (R26) | Sees prices or the guest's phone |
| Live kitchen | POS | Accepts a KOT, marks it finished, sees KOT reports for its own shop (R79) | Everything else: bills, money, prices, menu, customers, cakes, other reports |
| Finance manager | Dashboard | Refunds, approves day close, supplier payments, assigns rush-hour cashiers (R38), settles due bills (R39) | Bills |
| Production manager | Dashboard | Raises indents for raw materials, records finished goods, transfers them to outlets | Raises purchase orders |
| Purchase manager | Dashboard | Maintains raw-material stock, raises purchase orders, receives goods, transfers materials to production | Records finished goods. Does not see the bake list, finished goods or recipes (R68) |
| Admin (owner) | Dashboard | Menu, prices, discount codes, staff, approvals, all reports; can view the production module but not change it, apart from the purchasing decisions in R57 | — |

R1 **(confirmed)** One person may hold two roles at a small shop (e.g. biller + cashier), but each action is still recorded under the role used.

## Part 2 — Rules

### Billing (walk-in sale)
- R2 **(you said)** The biller builds the bill; the customer pays at the cashier. The biller's screen never records money.
- R3 **(you said, 2 Nov 2026)** A walk-in bill starts as a numbered estimate, marked "Not a tax invoice", at a frozen price with its stock reserved. The tax invoice, KOTs and stock movement come only when the cashier collects the full amount. Due and complimentary bills go to the cashier too, who accepts them, so the maker and the checker are different people. Goods are handed over only against an invoice with the seal (PAID, DUE BILL or COMPLIMENTARY).
- R77 **(you said, 4 Nov 2026)** On New Sale / Order, the menu is on the left, the search box sits above the bill for this customer in the centre, and the categories and small item tiles are on the right. The bill shows at least five or six items, then a slider at its side moves through the rest. A newly added item comes into view. On a narrow screen they stack: search, products, then the bill.
- R4 **(you said)** A bill can be put on hold and resumed later on any till of the same shop. Holding gives no invoice number, takes no payment and does not touch stock.
- R5 **(confirmed)** Deleting a held bill needs a reason and is recorded.
- R6 **(you said)** Day close is blocked while held bills are still open.
- R7 **(you said)** Live-kitchen items (e.g. ice cream, pizza) get one KOT per kitchen section once the bill is paid or accepted, each KOT with only its own items.
- R8 **(you said)** Nobody can type in a discount. Discounts exist only as **discount codes created in advance** by the owner, and only a **supervisor** can apply a code to a bill. Billers cannot give any discount.

### Cake orders
- R10 **(you said)** A cake order needs the customer's name (not "walk-in") and a 10-digit mobile number.
- R11 **(you said)** Each cake order has a unique order number, printed on every slip.
- R12 **(you said)** When the biller saves the cake order, an **advance payment slip** prints. No money is recorded by the biller.
- R13 **(you said)** The customer pays the advance at the cashier. Only then is the order confirmed and sent to the kitchen.
- R80 **(you said, 4 Nov 2026)** Once an advance is paid on an order, the print is an **advance receipt**, not a bill. "ADVANCE RECEIPT" and the advance paid are in big bold letters. It says: NOT A TAX INVOICE. This is an estimate only. The final bill may vary based on the final weight. Everything else (shop details, order, customer, items, estimated total and balance) is in smaller letters. It has no invoice number and no PAID seal. After Settlement the final bill takes over (R27).
- R14 **(you said)** The kitchen never sees an unpaid cake order.
- R15 **(confirmed)** The minimum advance is 25 % of the estimate; the biller may ask for more.
- R16 **(confirmed)** A supervisor's PIN can confirm an order without the advance; this is recorded.
- R17 **(confirmed)** The cake is priced from a flavour price list per kg, plus add-ons (fixed, per kg, or priced at order), plus a design chosen from the album or a photo.
  - R17a **(you said)** Each flavour has its own eggless rate per kg; the biller picks Egg or Eggless for each flavour.
  - R17b **(you said)** One cake can have several flavours (e.g. two tiers), each with its own weight.
- R18 **(you said)** The kitchen's deadline is always 1 hour before the delivery time. Nobody types it in.
- R19 **(you said)** A cake can be picked up or delivered home (address and instructions), can be for someone else (recipient's name and mobile), and can carry voice notes for the decorator. The kitchen never sees phone numbers, the address or prices.
- R25 **(you said)** The kitchen works a cake up to Prepared, then it moves to sales. Its board has a Today's order tile and a Future order tile, by delivery date: clicking one shows those orders. Today's orders can be narrowed to Pending, In process or Prepared. A Delayed tile holds cakes past their kitchen deadline. The board can be searched by date, time and outlet, as tiles or a table. Anyone in the kitchen chooses the chef and starts the cake. A photo of the finished cake is compulsory before Prepared, and it stays on the order for sales. The kitchen can add the photo to the cake album with a category and a minimum order. It prints cake order sheets, a consolidated sheet and product totals, with no prices or phone numbers. Shipping, dispatch, delivery and riders are not the kitchen's work.
- R26 **(you said)** The icing team and the supervisor both have Kitchen reports on the POS, the same four: Cake orders, Flavour wise, Chef wise and Delayed cakes. They go by delivery date, can be narrowed to an outlet and printed, and show no prices or phone numbers.

### Cake pickup (settlement)
- R20 **(you said)** When the finished cake comes back, the biller opens the order, enters the actual weight and adds any add-ons used. **Nothing else changes**: flavour, rate per kg, design, message, customer, dates and payments stay.
- R21 **(confirmed)** The booked rate per kg is kept even if the price list changed after booking. Add-ons added at pickup use today's price.
- R22 **(confirmed)** Per-kg add-ons (e.g. fondant covering) follow the final weight.
- R23 **(you said; wording corrected 3 Nov 2026 to match R27)** Settlement gives the final bill, which is not a tax invoice. The tax invoice is made when the order is completed, normally when the cashier collects the balance. R27 covers an advance that already covers the bill, and deliveries.
- R24 **(you said)** If the advance is more than the final bill, the cashier returns the difference, recorded.
- R27 **(you said)** Once the kitchen marks a cake prepared it comes to sales for **Settlement**: the biller enters the final weight and add-ons and sees the final bill, then it moves to the cashier for the balance. A cake cannot be settled before it is prepared, or handed over or sent to the cashier before it is settled. When the balance is collected, the tax invoice is made and a pickup is handed over. If the advance already covers the bill, it finishes at settlement; if it is more, it finishes when the cashier gives back the difference. A delivery stays ready for the rider, who can also collect the balance.
- R28 **(you said)** Every bill is rounded to the nearest rupee: walk-in bills, cake orders, wholesale orders and sales returns, and each shows its round-off line. A minimum advance is rounded up to the rupee. Supplier purchase bills stay exactly as the supplier wrote them.

### Money and reports
- R30 **(you said)** A sale counts as a sale only on the day its invoice is generated.
- R31 **(you said)** X and Z reports show advances collected separately from sales; advances are not sales. They also show total sales for the drawer's time (and the whole day if the day had more than one drawer), the money taken, the difference between the two and what makes it up. The cash short or over from the count stays a separate line.
- R32 **(confirmed)** Expected cash in the drawer includes cash advances and excludes advance refunds paid out.
- R33 **(confirmed)** Refunds on issued invoices are done by finance, with a reason.
- R34 **(you said, 2 Nov 2026)** A customer cancels a cake order after paying the advance: before the kitchen starts, the whole advance is refunded; after it starts, a supervisor decides how much, with a reason. The cashier pays it out either way.
- R35 **(you said, 2 Nov 2026)** End of Day is blocked while an estimate waits at the cashier. The cashier collects it, or returns or voids it with a reason if the customer doesn't want it. No PIN is needed, because no invoice or KOT exists yet.
- R36 **(you said, 2 Nov 2026)** On an estimate, the cashier collects or accepts, prints it, returns it to the biller or voids it. A returned estimate waits in held bills with the same number, to be changed and sent again. On a bill, the cashier prints the receipt, collects and changes the payment mode. The cashier's home screen and menu show money only: no pickups, orders, customers, gift cards or KOTs. Estimates that never became bills are in the Estimates not billed report.
- R37 **(you said, 2 Nov 2026)** KOTs reach the kitchen in every way a bakery wants: printed at the cashier desk with the invoice (Settings), always on the kitchen's KOTs screen, and on a kitchen section's own network printer if it has one. Cancelling a paid bill the kitchen has needs a supervisor and sends a cancel KOT. Tables keep their KOTs round by round, with the bill at the end.
- R79 **(you said, 4 Nov 2026)** The live kitchen has its own role and works its KOTs. It signs in to the POS with a PIN and sees only the KOTs screen and KOT reports. It has no other powers.
  - A KOT goes New, then Accepted, then Finished. The live kitchen taps **Accept** when it starts and **Finished** when the food leaves the counter. A KOT must be accepted before it can be finished. A cancel KOT only needs **Seen**.
  - Billers, supervisors and others at the till can still see the KOTs screen and where each KOT has got to, but they have no buttons on it and are not asked for an approval. The icing team works cakes and does not act on KOTs. A manager can act on KOTs as well.
  - Finished stays finished: there is no Undo, because the role is only to accept and finish.
  - KOT reports are KOT process time and Cancel KOTs, for the shop the person works at. They show no prices or money. "Items cancelled after KOT" shows prices, so it stays with the back office.
  - At a small shop, the same person can hold this role and another (R1).
- R38 **(you said, 2 Nov 2026)** In a rush, the finance manager gives a biller the cashier role from the dashboard (Rush-hour cashiers), and that biller bills and collects in one step. Each change is recorded.

- R39 **(you said, 2 Nov 2026)** Due bills are settled only by finance, on the dashboard's Due bills screen, which searches by day, customer, mobile or bill number and takes a full or part payment. The cashier only accepts a due bill and takes no money on it at any point. Finance's money is kept out of the cashier's drawer and the shop's day figures. The cashier has a Reports tab, for their own shop and view only: due bills, payments, day collection and drawer history.

### Stock and day-end
- R40 **(you said)** At day-end the supervisor enters a physical count for every stock-tracked item; the day cannot close without it.
- R41 **(confirmed)** The count adjusts stock to the counted quantity and records the difference as a stock movement.
- R42 **(confirmed)** Live-kitchen and made-to-order items (ice cream, pizza, beverages, custom cakes) are not stock-tracked.
- R43 **(you said, 3 Nov 2026)** When a paid bill the kitchen already has is cancelled, the person cancelling must say whether the kitchen had already made it. If yes, its ingredients stay used and show as wastage. If no, they go back to stock.

### Production module (dashboard, from the owner's note of 2 Nov 2026)
- R50 **(you said)** The purchase manager maintains raw-material stock and raises purchase orders (indents) for raw materials.
- R51 **(you said, changed 3 Nov 2026)** A purchase order above the central approval limit (₹500 to start) goes to the owner, who approves or rejects it. Up to the limit it is approved automatically. See R62.
- R52 **(you said)** When the goods are received, raw-material stock is updated.
- R53 **(you said)** The production manager gives an indent for the raw materials production needs.
- R54 **(you said)** The purchase manager transfers raw materials to the production team as per that indent.
- R55 **(you said)** The production manager updates finished goods and transfers them to the outlets.
- R56 **(you said)** Labels are left out for now. Whether and how they are made is decided per client, from that client's requirement.
- R57 **(you said)** The admin can view the production module but cannot update or modify anything in it. The exceptions are the owner's purchasing decisions: approving or rejecting purchase orders (R51), reviewing bills (R64), confirming new suppliers and marking daily suppliers (R63), and approving the month-end audit (R66).
- R58 **(you said)** The supervisor can ask for finished goods with an indent, and the production manager fills it; the production manager can also send stock unasked. Either way the supervisor counts it on receipt.

### Stores and purchasing (owner's decisions, 3 Nov 2026)
- R61 **(you said)** Every raw material has a master record: brand with item name, category, stock unit, purchase unit and how many stock units are in one purchase unit, approved supplier 1, approved supplier 2, minimum stock level, danger level and average price. The danger level can't be higher than the minimum. The average price is calculated from bills and is not typed.
  - The stock unit locks after the item's first stock entry. Changing the purchase unit applies to future bills only.
  - Items saved before this rule keep working and show "Details missing" until filled in. An old item keeps a stock unit that is not on today's list, such as "each"; new items choose from the list.
- R62 **(you said)** The approval limit is one central setting that only the owner changes. It is checked against each supplier's total for the day, including GST and cartage, so splitting an order does not avoid it. A purchase order also goes to the owner, whatever the amount, if the supplier is new or is not on the approved list of an item on the order.
- R63 **(you said)** A purchase order is required for approved suppliers and optional for everyone else.
  - A supplier is approved when it is confirmed by the owner and named as supplier 1 or 2 on an item in use.
  - The ready-made "Local market" supplier is never approved.
  - The owner can mark a supplier "Daily supplier, no PO needed".
  - New suppliers stay "new" until the owner confirms them. A second supplier with the same name or GST number is refused.
  - The owner can turn the PO requirement off in the module's Home screen, for a small bakery.
- R64 **(you said)** Goods at the door are never refused or left unrecorded. An approved supplier's goods with no PO are saved as "Urgent, no PO", with a compulsory reason and the person's name. The owner reviews the bill, and finance cannot pay it until then. Other bills go on the owner's review list without holding payment: no-PO bills above the limit from anyone other than a daily supplier, and bills with items or quantities not on the PO.
- R65 **(you said)** The purchase manager can upload raw materials from Excel in the dashboard, and download the format and the current list. Nothing saves until the file has no errors and the manager confirms the preview. An upload never changes the stock or average price of an existing item. A new item can bring an opening stock and price once.
- R66 **(you said)** Stock is audited at month end for each location, from the last day of the month after End of Day.
  - Staff count without seeing the system quantity. Once counts are submitted they lock, and the differences appear.
  - Larger differences need a reason.
  - The owner approves, stock is corrected and recorded, and the month locks against backdated bills. The owner can send it back for a recount, or reopen a locked month with a reason.
  - Stock gains are flagged as well as losses, because goods bought and not recorded show up as extra stock.
- R67 **(you said)** A monthly report shows purchases without a PO: number, value, share of all purchases, by route, supplier, item and person, purchases away from approved suppliers, POs raised shortly before the goods were received, and last period for comparison. The owner's Home screen shows the live count.

- R68 **(you said, 3 Nov 2026)** The purchase manager works on raw materials only and does not see the production manager's work: the bake list, finished goods, recipes and finished-goods stock reports. They still see material indents, because they send materials against them (R54). The owner and finance can still view these screens (R57).

### Sites and syncing (owner approved 4 Nov 2026, not built yet)
These apply as `docs/multi-site-sync-plan.md` is built. Until then the app works as the other rules say.
- R69 **(you said, 4 Nov 2026)** The words: a **bakery** is one paying business. An **outlet** is a shop that sells. A **production unit** is a central kitchen. A **central store** is where raw materials are bought and then sent to production units and outlets. A bakery can have many of each. The icing section is not a site, and may become part of a production unit later.
- R70 **(you approved, 4 Nov 2026)** Each bakery has one cloud copy of its own, for head office, the mobile dashboard and the online shop. Sites work on their own computers first and send their work up, so losing the internet does not stop billing. One bakery's data is never mixed with another's.
- R71 **(you approved, 4 Nov 2026)** Wallet, gift card, customer credit and loyalty points need the internet, and are refused with a clear message without it, so the same money cannot be spent at two outlets.
- R72 **(you approved, 4 Nov 2026)** Goods that arrive before their transfer reaches the app are received in the app when the line returns, using the printed slip until then.
- R73 **(you approved, 4 Nov 2026)** Cancelling a cake that production is already working on needs the internet, so production sees it and R43 is answered correctly.
- R74 **(you approved, 4 Nov 2026)** Every outlet and production unit has its own server computer. A central store in the same building shares that server. A separate central store may use the cloud copy directly.
- R75 **(you approved, 4 Nov 2026)** The menu and prices change at head office only. A site server refuses these changes and points to the dashboard.

### Tables on every screen
- R76 **(you said, 4 Nov 2026)** Every table shows at most ten rows, then pages inside the table, with "Showing 11–20 of 50" and page numbers 1 2 3 4 5 beside it. Above each table are Print, Export PDF and Export CSV, which take every row the filters allow, not only the page on screen. Each column heading has a filter. This is automatic, so new tables get it too.
  - Left alone: printed documents such as bills, KOTs and order sheets, and tables people type into on each row, such as stock counts, because a row on a hidden page could be missed.
  - **(you said, 4 Nov 2026)** Anyone who can see a table can export it, so they can take the data to another system. The same goes for a report's Excel and CSV. There is no separate right to download any more. To keep data from someone, don't give them the screen.
  - Export PDF uses the browser's print window, where you choose "Save as PDF". The file is named after the table and the date.
  - A table with no column headings gets paging and the buttons once it passes ten rows, and has no filters.
  - Totals rows always stay on screen, and hide while a filter is on, because they add up all the rows.
  - "Select all" ticks every row the filters allow, on all pages. A filter unticks any row it hides, so a bulk action never touches a hidden row.

### Menu: variations, add-ons and upload (owner's decisions, 4 Nov 2026)
- R78 **(you said, 4 Nov 2026)** An item can have variations, such as Small, Medium and Large, and add-ons, such as Extra cheese. When it is tapped on the till, a pop-up asks for them. Items with neither stay one tap.
  - A variation holds the item's full selling price, so an item with variations has no base price. Its tile says "from" the lowest price. An add-on's price is added on top.
  - Choosing a variation is compulsory, add-ons are optional. An item with variations and no add-ons goes on the bill at the tap of a variation.
  - Limits: 4 variations and 5 add-ons for each item.
  - Each item has one food type: Veg, Non-veg or Eggless, shown as a green, red or yellow dot. It is one label, not separate prices.
  - The bill and KOT read "Margherita pizza (Large)", with "+ Extra cheese" under it. GST on add-ons follows the item. The server works out the price from the menu, never from the browser.
  - A table keeps the price the kitchen was sent, even if the menu changes before the bill. A bill waiting at the cashier goes back to the biller if its total has changed (R36).
  - An item with variations is made to order, so stock is not tracked for it. It can't be sold by weight, and an item with stock in hand or in a bundle can't be given variations until that is cleared. An item sold by weight can't have add-ons.
  - Sales reports show each variation by its own name. The day's production plan shows each variation on its own row. A recipe deducts the same materials whichever variation is sold.
  - Items with variations are on the till only for now: not in the online shop, wholesale, bundles or outlet indents. An item with add-ons only still sells in those places without its add-ons.
  - An outlet can't set its own price for a variation. Changing prices across an outlet skips items with variations.
- The Products screen has an Add item form with these fields, and a bulk upload from Excel, for people who can manage the menu. Once sites are built, these sit at head office (R75).
  - The format has one row for each item: serial number, item name, category, food type, has variation, base price, up to 4 variations with prices, has add-ons, up to 5 add-ons with prices, and the optional Sold by and GST %. A Check column in the sheet says OK or what is missing.
  - The serial number is the short code typed on the till. One already on the menu updates that item, and a new one adds an item. A new name that matches another item is refused.
  - Nothing saves until the file has no errors and the preview has been confirmed. One bad row stops the whole file.
  - An upload never deletes an item or changes stock. New items start as made to order with the shop's HSN. Stock tracking, departments and the rest are on the item form.
  - Download current menu gives the same format with today's items, to change and upload again. An older item with no food type can stay blank there. Bundles and custom cakes are not part of the upload.

### Features per bakery
- R60 **(you said, 2 Nov 2026)** Dine-in tables, bundles and the time clock stay. Each bakery switches them on or off in Settings.
- R81 **(you said, 4 Nov 2026)** The owner does not want the Pax · waiter · tip · online button or the Clock in / out button at the counter. The first is off for every bakery unless turned on under Settings, Features for this bakery. The time clock is switched off in the demo with its existing setting (R60), and is to be switched off at Cake Guru's live till when it moves to the new code.
  - While the first is off, a sale cannot be marked as a Swiggy, Zomato or other online order, and tips, guest counts and waiters are not recorded. Their reports stay, and show nothing new.
- R82 **(you said, 4 Nov 2026)** The owner or admin configures the outlets and every other setting, but does not record sales or enter any data. They verify only when necessary: approving at someone else's till with their PIN, the purchasing decisions in R57, and approving or rejecting a day close.
  - Someone who holds only the Admin role can change the menu, prices, discount codes, staff, outlets, devices and settings, and can see everything. They cannot record bills, orders, payments, drawer moves, expenses, stock, KOTs, cake work, deliveries, wholesale work, Start of Day or the preparing of End of Day.
  - Finance is handled by the finance person only, not the owner.
  - A person given another role as well as Admin (R1) can do that role's work.
- R83 **(you said, 4 Nov 2026)** Outlets normally have a separate cashier. At an outlet with only a biller, that person is given both the Biller and Cashier roles, so they take orders and collect payment themselves. Elsewhere the two stay different people (R2).
- R84 **(you said, 5 Nov 2026)** Each biller sees their own business on the home screen, in one tile: today and this month. It shows what they contributed, not the shop's business, so an incentive can be worked out if required.
  - It counts the bills and orders they took, at the bill total including GST and delivery. An estimate counts once the cashier has made it a bill. A cake order counts once its advance is paid, and at its final value after Settlement.
  - Complimentary and cancelled bills do not count. A return comes off the biller of the original bill, in the month of the return.
  - The Staff sales report still includes complimentary bills and puts a return against the person who handled it, so the two can differ.
  - No incentive is worked out by the app.
- R85 **(you said, 5 Nov 2026)** The bake list shows what the shops' supervisors have indented for the day, and production bakes to that. Custom cakes and decoration are the icing team's, so they are not on the bake list: no custom cakes, deco tickets or cake layers there. The icing team works them on the Cake kitchen screen (R25).
  - Each shop that sent an indent has its own column, then the total to bake. A draft indent does not count until it is sent. The screen names any shop that has not sent one for the day.
  - A shop's pre-orders are not added on top, because the supervisor includes them in the indent.
  - Wholesale and standing orders stay on the list, because no supervisor indents for them. A bakery with no central kitchen has no indents, so its own pre-orders stay on its list.

---

## Part 3 — The rules in the till

Owner's answers: **the biller sends the bill and the cashier collects** (R2 stays). The icing team works in the POS; **production and purchasing work in the dashboard** (2 Nov 2026 note, replacing the 1 Nov answer that put them in the till).

The till already does: holds (R4), KOT per section (R7), typed discounts refused (part of R8), cake advance at the cashier before the kitchen (R10–R16), several flavour rows, add-ons, album and photo, voice notes, delivery and recipient (R17, R17b, R19), pickup settlement (R20–R24), advances apart from sales (R30–R31).

Gaps, in order of work. Each one: build, then test against the rule, then you try it on the demo.

| Step | Rule | Gap in the till | Status |
|---|---|---|---|
| T1 | R18 | The kitchen time defaults to the delivery time and can be typed. It must always be 1 hour before delivery, with no field to type. | ✅ Built 1 Nov 2026 |
| T2 | R17a | Eggless is a separate flavour row by name. Each flavour needs its own eggless rate, and the biller picks Egg or Eggless per row. | ✅ Built 1 Nov 2026 |
| T3 | R2, R3 | The biller takes the money at checkout. The biller's Pay becomes "Send to cashier" (bill issued, due); the cashier's till lists that shop's waiting bills and collects. Bills only reach cashiers of the same shop. | ✅ Built 1 Nov 2026 |
| T4 | R8 | Any biller can apply a discount code. Only a manager may apply one. | ✅ Built 1 Nov 2026 |
| T5 | R5, R6 | Deleting a held bill needs no reason, and day close does not check for held bills. | ✅ Built 2 Nov 2026 |
| T6 | R40, R41 | Check that day close needs a physical count of every stock-tracked item. | ✅ Checked 2 Nov 2026: End of Day refuses without a count of each. Who may do it follows T9 |
| T7 | — | Demo: a login for every role in part 1, with sample data. | ✅ Built 2 Nov 2026: a login per role, a material indent and a shop indent waiting |
| T8 | — | Dashboard as a separate app for the owner and back office. | ✅ Done 1 Nov 2026: the till's own `/dashboard`; the workflow app was removed |
| T9 | Part 1 | Supervisor, finance manager, production manager and purchase manager are not roles yet. | ✅ Built 2 Nov 2026. The old Manager role stays for a bakery that wants one person doing both; see part 5 |
| T10 | Part 1 | Production, stock and indent screens are in the POS; they move to the dashboard's production module. | ✅ Built 2 Nov 2026: Production module in the dashboard (Stores & purchasing, Bake list, Finished goods) |
| T11 | R51 | Any manager with the right can approve a purchase order; it must be the owner. | ✅ Built 2 Nov 2026: approve or reject, the owner only |
| T12 | R53, R54 | Raw materials can be transferred, but there is no indent from the production manager to transfer against. | ✅ Built 2 Nov 2026: material indents, sent against by the purchase manager; finished goods sent unasked (R58) |
| T13 | R56 | Labels. | Not planned; decided per client |
| T14 | R57 | The admin can change everything in the production module. | ✅ Built 2 Nov 2026 |
| T15 | R24, R34 | The excess-advance refund is on the biller's settle screen; refunds on a cancelled cake order follow R34. | ✅ Built 2 Nov 2026: a Money to give back list on the cashier's home screen |
| T16 | R35 | End of Day does not check for unpaid bills at the cashier. | ✅ Built 2 Nov 2026 |
| T17 | R60 | Tables, bundles and the time clock have no on/off setting per bakery. | ✅ Built 2 Nov 2026: Settings, Features for this bakery |
| T18 | R1 | Actions record the person's name, not the role they used. | ✅ Built 2 Nov 2026: bills and payments record the role used |
| T19 | R10 | A cake order is accepted with the name "Walk-in" and with no mobile number. | ✅ Built 2 Nov 2026 |
| T21 | R78 | Variations and add-ons are not offered in the online shop, wholesale, bundles or indents, and recipes do not differ by variation. | Not built |
| T20 | R69–R75 | Sites, syncing and the cloud copy are not built. Stages are in `docs/multi-site-sync-plan.md`. | Not built |
---

## Part 4 — How it is tested

1. **Rule tests** (`tests/rules.test.js`): an automated test for each rule, including what must not happen (e.g. "a cake with no advance never appears on the kitchen list"). A test marked `todo` names a gap in part 3 and does not fail the build; remove the mark when the gap is built.
2. **Independent check**: a separate Claude session that sees only this document and the running demo (not the code or this conversation) checks every rule in part 2 and reports gaps.
3. **Day-in-the-life on the demo**, by you or a staff member in real roles: Start of Day → walk-in sale with ice cream and pizza → hold and resume → cake booking → cashier collects advance → kitchen → final weight and add-on → pickup and balance → excess advance return → day-end count → Z report.
4. A change is finished only when its step in part 3 is ✅.

## Part 5 — Decisions log

- 1 Nov 2026: one billing app (workflow app, with the till's look). All "(to confirm)" rules confirmed as drafted, except R8, rewritten to pre-created discount codes applied only by a manager. Features kept: wholesale, online shop, customer records and dues, loyalty / gift cards / wallet, expenses and paid in/out. Dropped: dine-in tables, bundles, time clock.
- 1 Nov 2026: step 1 built. The workflow biller's New Sale has the till's item grid, categories, code search, cart with −/+ and kg weights, Hold / Held bills (n) and "Send to cashier". No payment fields on the biller's screen. The "Outlet stock" list under billing was removed; each tile shows its stock.
- 1 Nov 2026: step 2 built. The cashier sees pending bills and advances as cards; the pay panel shows the bill's items (read-only), Cash / UPI / Card / Bank, cash given and change to give, split payments, and prints the receipt. **Gap found and fixed (R13, R15):** the workflow app sent a cake to the kitchen once 25 % was paid, even when the biller had asked for more. It now waits for the whole advance asked for (never less than 25 %). A test checks it.
- 1 Nov 2026: step 3 built (R17–R22). The owner keeps the cake price list and album under Menu → Cake price list. The biller's Custom cake form has flavour rows (egg or eggless, a weight each), the album and the customer's photos, add-ons (fixed, per kg, priced at order), message, chef instructions and voice notes, pickup or home delivery, and a recipient. Saving prints the advance payment slip. The decorator's card shows "Ready by" (1 hour before delivery), the design, photos and voice notes, with no phone, address or prices. At pickup the biller enters each flavour's weight and adds add-ons from the same list; per-kg add-ons follow the final weight. Cake price-list items can no longer be sold on a walk-in bill. Chef instructions are no longer printed on the customer's slip.
- 1 Nov 2026 (evening): owner's decision reversed: "i want the old till… we will have separate app for pos, and dashboard. but freeze the business logic." The counter till stays the POS; the workflow app's rules are copied into it. The demo runs the till again on port 3300.
- 1 Nov 2026: T1 built (R18). The till's cake form no longer has a kitchen date and time to type; it shows "Kitchen ready by …" 1 hour before delivery, and the server sets the same whatever is sent. A test checks it, including a 00:30 delivery whose kitchen time is 23:30 the day before.
- 1 Nov 2026: T2 built (R17a). The till's Cake menu has an eggless price per flavour (empty = not made eggless; the paste list takes `Name@price@eggless`). On the cake form each flavour row has Egg / Eggless at its own rate; the order's cake type is now Regular or Vegan, and the slip shows "Eggless" on each eggless row. Existing separate "… Eggless" flavour rows still work; the owner can merge them by entering the eggless price on the plain row and switching the old row off.
- 1 Nov 2026: T3 built (R2, R3, R13, R23). **Cashier is a role of its own again** (Staff → Edit → Roles). A Biller no longer has the rights to take payments, top up wallets or use the drawer and Start/End of Day; a Cashier has them. One person can have both roles (R1); Managers keep everything.
  - Walk-in bill: the biller's button reads "Send to cashier · ₹…"; the bill gets its invoice number, prints, sends its KOTs and takes the stock at once (R3), unpaid.
  - Order: placed by the biller as waiting for its deposit; it is confirmed when the cashier collects it.
  - Pickup: "Hand over" with a balance sends it to the cashier; the biller hands over once it is paid.
  - The cashier's Today screen lists "Waiting at the cashier" for **this shop only**, with Collect; the server refuses a payment from another shop's till and any payment taken by someone without the right.
  - The server refuses money from a biller on a bill, order, table or handover, not only on the screen. Tests cover all of this.
  - **Live shop:** after this update, billers on the live till can no longer take money. Before updating, give the Cashier role to whoever collects (or to the biller too, at a one-person counter).
  - Still open: the excess-advance refund at cake pickup (R24) is recorded from the biller's settle screen; moving it to the cashier is a follow-up. Unpaid bills at day close are not yet blocked (no rule says so).
- 1 Nov 2026: T4 built (R8). Billers and cashiers no longer have the right to apply discount codes. A biller can still pick one of the owner's codes on the bill or the cake form; when the bill is sent, a manager's PIN (another person) approves it once, and the bill records "Discount code … approved" with the manager's name. A typed-in discount is refused by the server. Tests cover it.
  - Owner's decision (1 Nov 2026): **automatic offers** (set up by the owner to apply by themselves) and **loyalty points redeemed** stay as they are; they are not discount codes and need no manager.
- 1 Nov 2026: **workflow app removed** (owner: "remove old workflow and keep it relevant"). The PostgreSQL workflow app, its dashboard on ports 3110 / 3310, its logins (biller, cashier, icing…) and its code are gone. The dashboard is the till's own `/dashboard` (port 3000 live, 3300 demo), signed in with email or mobile and password. Data already saved in PostgreSQL was left in that database untouched; nothing reads it any more. The code before the removal is kept under the git tag `before-workflow-removal`.
- 2 Nov 2026: owner's decisions. Supervisor and Finance are added as roles (R1 still lets a small shop give both to one person). R34 (cake cancelled after the advance), R35 (no close with unpaid bills at the cashier) and R60 (tables, bundles and time clock stay, switchable per bakery; this replaces "dropped" above).
- 2 Nov 2026: owner's handwritten note: two applications, who uses each, and the production module (R50–R57). Same day, the owner's answers: purchase-order approval is the admin's one exception to view-only (R57); the supervisor gives the shop's approvals, so there is no separate shop manager (R8, R16, R34, R35); finished goods move by shop indent or by the production manager's decision (R58). Labels: left out, decided per client (R56).
- 2 Nov 2026: **new workflow built** in this app, from parts 1 and 2. Choices made while building, for the owner to overrule:
  - The old **Manager** role stays, for a bakery that wants one person doing the shop's and the back office's work. It cannot approve purchase orders (R51). The demo no longer uses it.
  - The admin holds no finance role: paying suppliers is the finance manager's. A small bakery can give the owner both roles (R1).
  - A purchase bill paid on the spot counts as a supplier payment, so it needs finance. The purchase manager records the bill unpaid.
  - When stores and production share one outlet, sending materials against an indent records the issue and the stock stays at that outlet. Between outlets it travels and is received, as a transfer does.
  - Recording baked stock does not wait for the shops' Start of Day, because the kitchen works before the shops open. Dispatch already did not.
  - A refund waiting for the cashier does not block End of Day (R35 covers unpaid bills only). It stays on the cashier's list into the next day.
  - Refunds on a paid walk-in bill stay with finance (R33); only cake advances go through the supervisor and cashier (R34).
- 2 Nov 2026: cashier's screens (R35, R36). Choices made while building, for the owner to overrule:
  - When a paid kitchen item is cancelled, its ingredients go back into stock even if the kitchen already made it. Making that wastage is not built yet.
  - A discount code on a returned estimate has to be approved again.
  - A returned estimate stays in held bills until it goes out again or is deleted, even after the biller opens it, so clearing the cart can't lose it.
  - Gift cards and wallet top-ups are no longer on the cashier's screens.
- 2 Nov 2026: **estimate first, invoice on payment** (R3, R7, R35 to R38). Choices made while building, for the owner to overrule:
  - Online platform orders from a biller also go through the cashier as estimates, like any walk-in.
  - A due bill's seal reads DUE BILL and a complimentary bill's reads COMPLIMENTARY, each with the cashier's name, since neither can read PAID.
  - A biller who has the cashier role (R1, R38) bills, collects, and accepts their own due and complimentary bills in one step, so maker-checker does not apply to them.
  - The rush-hour cashier role stays until finance turns it off. It does not end by itself.
  - Reserved stock lowers the count shown on the till. As before, a tile at zero warns but does not stop a sale.
  - If tax rates or bundle prices change while an estimate waits, the cashier is told to return it to the biller, rather than charging a different amount.
  - GST: the owner's CA is to confirm this flow before it is sold to other bakeries.
- 2 Nov 2026: due bills move to finance (R39), replacing the cashier's Due bills to collect list. Choices made while building, for the owner to overrule:
  - No part payment when a due bill is made, even by a rush-hour cashier: the whole amount goes to finance.
  - Cash finance receives is finance's to bank. It is not in any drawer, X or Z report or End of Day; it shows on the Due bills screen and in the Due payments received report.
  - One payment settles one bill. A customer paying for several bills means settling each in turn.
  - Writing off what is left stays the existing Waive off on the bill, which finance can open from this screen.
  - Cash already collected on due bills before this change stays in the drawers it went to.
- 2 Nov 2026: kitchen board modelled on the Bake Ahoy chef screens (R25). Choices made while building:
  - A ready-made cake sold at the counter is an ordinary sale and never reaches the kitchen, so there is no Counter tab.
  - Owner's naming: the tiles are Today's order and Future order. Delayed stays as a third tile so a cake missed yesterday cannot drop out of sight. A cake prepared today for a later day shows under Today's order, Prepared. Any cake can be started from whichever list shows it.
  - No manager override of the photo: a cake order can only become ready from the kitchen board. Other orders keep Mark ready.
  - The minimum order on an album design is shown to the biller in the album. It does not stop a smaller order.
  - Bake Ahoy's "Print At" (Outlet or Central Kitchen) is left out until a client has both. Guest instructions stay hidden from the kitchen (R19).
- 2 Nov 2026: Kitchen reports for the icing team and the supervisor (R26). Choices made while building:
  - Owner asked for a report section without naming the reports; the four were chosen to match the kitchen board. Change them freely.
  - They cover all outlets by default, like the kitchen board. Late means past the kitchen deadline (R18), not the delivery time.
  - View only, with no Excel download: that stays under the separate download right.
- 2 Nov 2026: Settlement (R27). Choices made while building:
  - Prepared cakes wait on the biller's Today screen under Cakes ready for settlement, and on the order itself.
  - The biller gets a slip marked FINAL BILL, NOT A TAX INVOICE, like the estimate. The tax invoice prints when the cashier collects.
  - The cake counts as sold when the balance is collected, so it needs no separate Hand over press. Hand over stays for a settled delivery with nothing to pay.
  - Settlement can be done again until the bill is paid. Back to open is gone once a cake is settled.
- 3 Nov 2026: rounding and wording (R28). Choices made while building:
  - Rounding is always on, so the Settings tick box that used to turn it on for walk-in bills is gone.
  - Bills already made keep their totals. A cake booked earlier is rounded when it is settled.
  - A partial return is rounded on its own, and never comes to more than is left on the bill.
  - An estimate still open from before this change may ask to be returned to the biller, because its total no longer matches.
  - The screens and slips now say Complete order and Completed in place of hand over. These rules still say handed over for the same step.
- 3 Nov 2026: review of the rules and handover. Wording only: an estimate is kept apart from an issued bill in Part 1, and R23 now matches R27. "Two applications" stays the owner's decision: two apps on one codebase, server and database.
- 3 Nov 2026: made items on a cancelled bill (R43), replacing "making that wastage is not built yet" in the 2 Nov cashier entry. Choices made while building, for the owner to overrule:
  - The answer is for the whole bill. If only some of its items were made, Yes counts all its kitchen items as wastage.
  - If the kitchen has marked a KOT done, Yes is already chosen, and the person can still change it.
  - Table bills are asked too, because their items have reached the kitchen.
  - Ingredients of items that never reached the kitchen always go back to stock. Cake orders follow R34 as before.
  - The wastage shows in the Material wastage report, and the answer shows in the bill's history.
- 3 Nov 2026: stores and purchasing rebuilt from the owner's review of Rezol (R51, R57, R61 to R67). Choices made while building, for the owner to overrule:
  - The screen tabs are Home, Raw materials, Buy, Send & receive, Stock & audit, Suppliers and Recipes. Recipes stay as a tab because they were left unchanged for now. Send & receive shows for a bakery with several outlets, an indent already raised, or anyone with the production role.
  - Item names are built as brand + item. "No brand" is used for loose items, and the name is then just the item.
  - Cartage is one figure on a PO or bill. It adds to what is owed and is spread over the lines in the average price. It carries no GST of its own.
  - A difference needs a reason in the audit above ₹200 (a setting beside the approval limit).
  - The audit compares counts with the system quantity at the moment counting started, and corrects by the difference, so sales during the count are not lost. Counting outside working hours gives the cleanest result.
  - Blind counting holds on the count sheet and in the audit's data. Someone with stock access could still open the Stock screen in another window while counting. This is a known limit.
  - An item with no approved suppliers yet is not treated as bought off-list.
  - A PO raised 30 minutes or less before its goods were first received counts as "raised shortly before receipt". A PO open more than 15 days is flagged on Home.
  - A local market bill paid on the spot can be saved by the purchase manager, as counter cash or petty cash. Counter cash comes out of the drawer as before. Petty cash does not touch it. Other bills paid on the spot still need finance.
  - Suppliers created by an Excel upload start as "new", and the owner can confirm them one by one or all at once.
  - An upload is all or nothing: one bad row stops the whole file until it is fixed.
- 4 Nov 2026: owner approved `docs/multi-site-sync-plan.md` and its six decisions (R70–R75), with the words in R69. Each site runs on its own computer, as seen on Petpooja at Cake Guru's two branches, with one cloud copy per bakery. This replaces the earlier "one server" rule for hosting. Still one codebase, one product, and no PostgreSQL. Nothing is built yet.
- 4 Nov 2026: owner asked for paging at ten rows, Print / PDF, CSV and column filters on every table (R76). Built once in `public/tables.js`, not screen by screen.
- 4 Nov 2026: owner overruled the "download reports" right: everyone who can see a table can export it as PDF or CSV (R76). The right is removed from the staff screen. This also ends the earlier choice that the cashier's reports were view only: a cashier, the cake kitchen and every other role can now export what they can see.
- 5 Nov 2026: owner said production does not deal with custom cakes or decoration, and bakes what the shops indent (R85). Choices made while building: one column per shop, wholesale and standing stay, pre-orders stay for a bakery with no central kitchen, cake layers came off with the rest.
- 5 Nov 2026: fixed a blank screen after sign-in on the POS whenever the time clock is off (R81). It showed on the demo and the live till from the night of 4 Nov.
- 5 Nov 2026: owner asked for each biller's own business, today and this month, in one home screen tile (R84). Choices made while building: the bill total including GST, no complimentary bills, returns off the original biller.
- 4 Nov 2026: owner set the live till's roles and said the owner only configures and verifies (R82), with a separate cashier except at biller-only outlets (R83). Choices made while building: a day close can still be approved by the owner; a retail customer's details count as data entry, a wholesale account as setup.
- 4 Nov 2026: the live till started on the new code at 11:13 pm, through the desktop app's saved preview setting, before these steps were done. No orders changed. A backup was taken, then the roles were set the same night.
- 4 Nov 2026: owner removed the Pax · waiter · tip · online and Clock in / out buttons (R81). Choice made while building: both can be turned back on in Settings, for other bakeries.
- 4 Nov 2026: owner asked for an advance receipt in place of the invoice-style print on an order with an advance (R80). Choice made while building: an order that has been settled keeps its existing print, and an order with no money paid keeps the advance payment slip (R12).
- 4 Nov 2026: owner asked for a live kitchen user who only sees KOTs and related reports, and only accepts and finishes KOTs (R79). Choices made while building: an Accept step before Finished, no Undo, billers see KOTs with no buttons, a new priceless Cancel KOTs report.
- 4 Nov 2026: owner moved the bill to the centre and the products to the right on New Sale / Order (R77). Then moved the search box above the bill, and asked for smaller item tiles.
- 4 Nov 2026: owner asked for variations, add-ons, food type, an Add item form and a bulk Excel upload of the menu (R78), and accepted these suggestions: one food type label per item, the full price on each variation, serial number = till code, 4 variations and 5 add-ons, and optional Sold by and GST % columns.
  - Choices made while building, for the owner to overrule: an item with variations is made to order and is on the till only for now, a variation with no add-ons goes on the bill at one tap, an older item may keep a blank food type on the current menu sheet, and a recipe deducts the same materials for every variation.
