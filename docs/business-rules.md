# BakeWise POS — business rules and the move to one billing app

Status: **Rules confirmed by the owner on 1 Nov 2026.** Nothing here is built yet unless the table in part 3 says so.

How to use this document:
- Every rule has a number (R1, R2…). Code, tests and change requests refer to these numbers.
- Rules marked **(you said)** come from your own instructions. Rules marked **(confirmed)** were proposed and confirmed by you on 1 Nov 2026.
- A rule is "done" only when every screen it applies to is ticked in part 3 and a test checks it, including what must **not** happen.

Decision (1 Nov 2026, evening, replaces the morning's): the **counter till is the POS** and the **dashboard is a separate app**. The rules in parts 1–2 are frozen. What the workflow app does that the till does not is copied into the till; the workflow biller and cashier screens are not used for billing.

~~Earlier decision (1 Nov 2026, morning): the workflow app is the only billing app; the counter till moves to `legacy`.~~

---

## Part 1 — Who does what

| Role | Does | Never does |
|---|---|---|
| Biller | Builds bills and cake orders, holds and resumes bills, sets final cake weight at pickup | Takes money (R2), gives discounts (R8) |
| Cashier | Collects payments and advances, returns excess advance, X report | Changes items or prices on a bill |
| Supervisor (shop) | Receives kitchen stock, records wastage, day-end stock count | Collects money |
| Kitchen / icing | Makes cakes and live-kitchen items, marks them prepared | Sees prices or the guest's phone |
| Finance | Refunds, approves day close, supplier payments | Bills |
| Manager | Applies pre-created discount codes (R8), confirms a cake without advance (R16) | Types in an arbitrary discount |
| Owner | Menu, prices, discount codes, staff, approvals, all reports | — |

R1 **(confirmed)** One person may hold two roles at a small shop (e.g. biller + cashier), but each action is still recorded under the role used.

## Part 2 — Rules

### Billing (walk-in sale)
- R2 **(you said)** The biller builds the bill; the customer pays at the cashier. The biller's screen never records money.
- R3 **(confirmed)** A walk-in bill is issued (invoice number given) when the biller finishes it; it stays "due" until the cashier collects the full amount.
- R4 **(you said)** A bill can be put on hold and resumed later on any till of the same shop. Holding gives no invoice number, takes no payment and does not touch stock.
- R5 **(confirmed)** Deleting a held bill needs a reason and is recorded.
- R6 **(you said)** Day close is blocked while held bills are still open.
- R7 **(you said)** Live-kitchen items (e.g. ice cream, pizza) print one KOT per kitchen section along with the bill, each KOT with only its own items.
- R8 **(you said)** Nobody can type in a discount. Discounts exist only as **discount codes created in advance** by the owner, and only a **manager** can apply a code to a bill. Billers cannot give any discount.

### Cake orders
- R10 **(you said)** A cake order needs the customer's name (not "walk-in") and a 10-digit mobile number.
- R11 **(you said)** Each cake order has a unique order number, printed on every slip.
- R12 **(you said)** When the biller saves the cake order, an **advance payment slip** prints. No money is recorded by the biller.
- R13 **(you said)** The customer pays the advance at the cashier. Only then is the order confirmed and sent to the kitchen.
- R14 **(you said)** The kitchen never sees an unpaid cake order.
- R15 **(confirmed)** The minimum advance is 25 % of the estimate; the biller may ask for more.
- R16 **(confirmed)** A manager's PIN can confirm an order without the advance; this is recorded.
- R17 **(confirmed)** The cake is priced from a flavour price list per kg, plus add-ons (fixed, per kg, or priced at order), plus a design chosen from the album or a photo.
  - R17a **(you said)** Each flavour has its own eggless rate per kg; the biller picks Egg or Eggless for each flavour.
  - R17b **(you said)** One cake can have several flavours (e.g. two tiers), each with its own weight.
- R18 **(you said)** The kitchen's deadline is always 1 hour before the delivery time. Nobody types it in.
- R19 **(you said)** A cake can be picked up or delivered home (address and instructions), can be for someone else (recipient's name and mobile), and can carry voice notes for the decorator. The kitchen never sees phone numbers, the address or prices.

### Cake pickup (settlement)
- R20 **(you said)** When the finished cake comes back, the biller opens the order, enters the actual weight and adds any add-ons used. **Nothing else changes**: flavour, rate per kg, design, message, customer, dates and payments stay.
- R21 **(confirmed)** The booked rate per kg is kept even if the price list changed after booking. Add-ons added at pickup use today's price.
- R22 **(confirmed)** Per-kg add-ons (e.g. fondant covering) follow the final weight.
- R23 **(you said)** The final invoice is generated at pickup; the cashier collects the balance.
- R24 **(you said)** If the advance is more than the final bill, the cashier returns the difference, recorded.

### Money and reports
- R30 **(you said)** A sale counts as a sale only on the day its invoice is generated.
- R31 **(you said)** X and Z reports show advances collected separately from sales; advances are not sales.
- R32 **(confirmed)** Expected cash in the drawer includes cash advances and excludes advance refunds paid out.
- R33 **(confirmed)** Refunds on issued invoices are done by finance, with a reason.

### Stock and day-end
- R40 **(you said)** At day-end the supervisor enters a physical count for every stock-tracked item; the day cannot close without it.
- R41 **(confirmed)** The count adjusts stock to the counted quantity and records the difference as a stock movement.
- R42 **(confirmed)** Live-kitchen and made-to-order items (ice cream, pizza, beverages, custom cakes) are not stock-tracked.

---

## Part 3 — Where each rule is checked (to fill in during the build)

Columns are every way into billing. ✅ built and tested · ❌ missing · — not applicable.

| Rule | Biller: new sale | Biller: cake order | Biller: pickup | Cashier | Kitchen / KOT | Day-end / reports | Online shop | Wholesale |
|---|---|---|---|---|---|---|---|---|
| R2 biller takes no money | ✅ | ✅ | ✅ | — | — | — | ? | ? |
| R4–R6 hold bills | ✅ | ✅ | — | — | — | ✅ | — | — |
| R7 KOT per section | ✅ | — | ✅ | — | ✅ | — | ? | — |
| R8 discount codes, manager only | ❌ | ❌ | ❌ | — | — | — | ? | ? |
| R10–R14 cake advance at cashier | — | ✅ | — | ✅ | ✅ | — | ? | — |
| R17–R19 cake price list, add-ons, album, kitchen time, delivery | — | ✅ | ✅ | — | ✅ | — | ? | — |
| R20–R24 pickup settlement | — | — | ✅ | ✅ | — | — | — | — |
| R30–R31 advances apart from sales | — | — | — | ✅ | — | ✅ | ? | ? |
| R40–R41 day-end count | — | — | — | — | — | ✅ | — | — |

"?" means the workflow app has no such screen yet (see part 4). The ticks above are for the **workflow app** only and still need the independent check in part 5.

---

## Part 4 — Moving the till's features into the workflow app

Order of work, smallest risk first. Each step: you confirm the rules for it → build → test against the rules → you try it on the demo.

| Step | What | Till has it | Workflow has it |
|---|---|---|---|
| 1 | **Till look for the biller**: product grid by category, item codes, cart on the right, Hold/Held, "Send to cashier" issues the bill (R3) | ✅ | ✅ Built 1 Nov 2026 (walk-in sale; the cake form is step 3) |
| 2 | **Till look for the cashier**: pending payments as cards, cash/UPI/card split, advance and balance collection, receipt print | ✅ | ✅ Built 1 Nov 2026 |
| 3 | **Cake form**: flavour price list per kg with eggless, add-ons, design album and photo upload, message, voice note; the same add-on list at pickup | ✅ | ✅ Built 1 Nov 2026 |
| 4 | **Discount codes**, applied only by a manager (R8) | ✅ (codes, but billers can also type discounts) | ❌ |
| 5 | **Customer records and dues**: find by mobile, history, credit dues | ✅ | Name and mobile on the order only |
| 6 | **Expenses, paid in / paid out**, counted in expected cash (R32) | ✅ | ❌ |
| 7 | **Loyalty, gift cards, wallet** | ✅ | ❌ |
| 8 | **Wholesale**: customers, standing orders, credit, portal | ✅ | ❌ |
| 9 | **Online shop** orders, following the same rules (advance before kitchen) | ✅ | ❌ |
| 10 | Switch the shop's startup, the demo and the dashboard to the workflow app; move the till to `legacy/`, keeping old orders readable | — | — |

**Dropped (owner's decision, 1 Nov 2026):** dine-in tables, bundles / hampers, time clock. They are not moved; the live-kitchen KOTs per section (R7) stay.


---

## Part 5 — How it is tested

1. **Rule tests**: for each rule, automated "given / when / then" tests, including what must not happen (e.g. "a cake with no advance never appears on the kitchen list").
2. **Independent check**: a separate Claude session that sees only this document and the running demo (not the code or this conversation) walks every cell of part 3 and reports gaps.
3. **Day-in-the-life on the demo**, by you or a staff member in real roles: Start of Day → walk-in sale with ice cream and pizza → hold and resume → cake booking → cashier collects advance → kitchen → final weight and add-on → pickup and balance → excess advance return → day-end count → Z report.
4. A change is finished only when its rule's row in part 3 is all ✅ or —.

## Part 6 — Decisions log

- 1 Nov 2026: one billing app (workflow app, with the till's look). All "(to confirm)" rules confirmed as drafted, except R8, rewritten to pre-created discount codes applied only by a manager. Features kept: wholesale, online shop, customer records and dues, loyalty / gift cards / wallet, expenses and paid in/out. Dropped: dine-in tables, bundles, time clock.
- 1 Nov 2026: step 1 built. The workflow biller's New Sale has the till's item grid, categories, code search, cart with −/+ and kg weights, Hold / Held bills (n) and "Send to cashier". No payment fields on the biller's screen. The "Outlet stock" list under billing was removed; each tile shows its stock.
- 1 Nov 2026: step 2 built. The cashier sees pending bills and advances as cards; the pay panel shows the bill's items (read-only), Cash / UPI / Card / Bank, cash given and change to give, split payments, and prints the receipt. **Gap found and fixed (R13, R15):** the workflow app sent a cake to the kitchen once 25 % was paid, even when the biller had asked for more. It now waits for the whole advance asked for (never less than 25 %). A test checks it.
- 1 Nov 2026: step 3 built (R17–R22). The owner keeps the cake price list and album under Menu → Cake price list. The biller's Custom cake form has flavour rows (egg or eggless, a weight each), the album and the customer's photos, add-ons (fixed, per kg, priced at order), message, chef instructions and voice notes, pickup or home delivery, and a recipient. Saving prints the advance payment slip. The decorator's card shows "Ready by" (1 hour before delivery), the design, photos and voice notes, with no phone, address or prices. At pickup the biller enters each flavour's weight and adds add-ons from the same list; per-kg add-ons follow the final weight. Cake price-list items can no longer be sold on a walk-in bill. Chef instructions are no longer printed on the customer's slip.
- 1 Nov 2026 (evening): owner's decision reversed: "i want the old till… we will have separate app for pos, and dashboard. but freeze the business logic." The counter till stays the POS; the workflow app's rules are copied into it. The demo runs the till again on port 3300.
