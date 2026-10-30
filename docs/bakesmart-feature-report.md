# BakeSmart – Feature Report

*Compiled 2026-10-19 from BakeSmart's public website (bakesmart.com). This covers only what their marketing pages say publicly. Nothing was reverse engineered from their app.*

## 1. What the "Mastering BakeSmart" page is

It's a sign-up page for a **free monthly live webinar**, not product documentation.

- Second Wednesday of each month, 1:00 PM ET, 45 minutes, with live Q&A
- Each session covers how a feature works, the problem it solves, and step-by-step use
- Recordings go on YouTube (@BakesmartNetwork)
- Topics are announced in their "Conquer the Chaos" newsletter, sent on the 1st of the month
- No lesson titles are listed

The useful detail is on the product pages the site links to. It's summarized below.

## 2. Product modules and pricing

| Module | Price | Requires |
|---|---|---|
| **Platform** (core) | $99/mo per location | — |
| **Point of Sale** | not listed | Platform |
| **Cake Matrix** | $149 (unlimited locations) | Platform |
| **Order / Custom Inquiries** | not listed | Platform |
| **Wholesale** | not listed | Platform |
| **Wholesale Portal** | $49/mo (unlimited locations) | Wholesale |
| **eCommerce** | $99/mo per location | Platform |
| **Same Day eCommerce** | +$49/mo per location | eCommerce |
| Gift Cards add-on | 3% of load value | — |
| Time Cards add-on | $3/mo per user | — |
| Texting add-on | 500 credits, then pay-as-you-go (US only) | — |
| Setup & training | from $499 one-time | — |

## 3. Features by module

### 3.1 Core Platform
- **Order management:** every order in one list, with statuses and deadlines
- **Customer database:** contact info, order history, notes, birthdays
- **Product management:** products, details, pricing
- **Date exceptions & cutoffs:** blackout dates, order cutoff times, capacity limits for holidays
- **Product availability controls:** daily specials, seasonal items, limited runs
- **Discounts & promo codes:** including targeted campaigns
- **Smart tax:** tax set by item *and* by fulfillment type (pickup or delivery)
- **Real-time reports** plus **scheduled reports** emailed daily, weekly, or monthly
- **Multi-location:** products, staff, and sales across stores
- **User roles & permissions**
- **Payment Requests:** payment links sent by email or SMS
- **Image Requests:** ask the customer to upload inspiration photos

### 3.2 Point of Sale
- Walk-in sales, custom cake orders taken at the counter, quick sales
- Payments, receipts, real-time daily sales tracking

### 3.3 Cake Matrix (custom cakes)
- **Price matrix:** a grid of size × flavor × filling × frosting × decor that sets the price automatically
- Pricing can depend on **tier and layer count**, complexity, and add-ons
- **Tier cake builder:** each tier has its own layers, flavors, and fillings
- **Preselections:** ready-made designs and popular combinations
- **Lead-time rules** block orders that can't be made in time, and some fields are required
- Outputs:
  - **Cake Layer Report:** layers to bake, by size and flavor, for each production day
  - **Deco Tickets:** printed decorator sheets with customer, pickup details, tier and layer breakdown, flavor, filling, frosting, decoration notes, and inspiration photos

### 3.4 Custom Inquiries (quotes)
1. A branded quote request form hosted on their subdomain
2. The form captures event date, fulfillment type, guest count, budget range, design notes, and photos
3. One conversation thread per inquiry, holding messages and photos
4. A quote is built from real products and prices, then sent to the customer
5. The customer approves or asks for changes, and one click converts the quote into an order on the production schedule

### 3.5 Wholesale (B2B)
- **Standing orders:** daily, weekly, or monthly, generated automatically. **Lead times** control when they appear in production, and **lock times** stop edits after a cutoff.
- Manual or phone orders, plus orders placed in the portal
- **Wholesale menus:** price lists assigned to customer groups, plus per-customer negotiated pricing
- **Minimum order quantities and pack increments** (for example a case of 6), plus wholesale-only availability windows
- **Accounts:** organizations with multiple delivery locations, roles, a billing contact, and delivery instructions
- **Payment terms:** at order, at delivery, or on invoice
- **Tax-exempt customers** with stored exemption numbers
- **Invoicing:** invoices generated from orders, tracked as open, overdue, or paid. **Statements** show running balances.
- Wholesale demand feeds the **same production report** as retail

### 3.6 Wholesale Portal (customer-facing)
- Login for B2B buyers to order from their own catalog and prices, pick delivery date and slot, and add notes
- View and edit upcoming recurring orders until the lock time
- View and download invoices as PDFs, pay balances by card, save cards, and view payment history

### 3.7 eCommerce
- Branded online store with your logo and colors, mobile-friendly
- **Lead times by weekday and product** (for example 3 days for custom cakes, 1 day for cookies)
- **Seasons** (date ranges per product), **date exceptions** (open, closed, or "Orders Full")
- Availability rules: online only, same-day, wholesale, specific weekdays, or specific locations
- Custom cake builder online, promo codes, gift card redemption, and an "orders off" switch
- Online orders go into the same order list, production plan, reports, and customer database as in-store orders
- **Same Day add-on:** order ahead and pick up, live inventory shared with the POS, and an **inventory buffer** that holds stock back for walk-in customers

### 3.8 Add-ons
- **Gift cards:** physical and digital cards, reloadable, redeemable at the POS and online, with balance history
- **Time cards:** clock in and out at the POS, timesheets, export to payroll or QuickBooks
- **Texting:** order confirmation, payment request, and image request texts

## 4. Gap analysis: Cake Guru POS so far vs BakeSmart

Status: the backend is written. The front end is only partly done (layout and styles exist, screens don't yet).

| Area | Cake Guru POS (built / planned) | Not built yet |
|---|---|---|
| POS checkout | ✅ Product grid, cart, discount, tax, cash/card/UPI, split payments, receipts | Barcode scanner, cash drawer, shift close |
| Custom cakes | ✅ Size/flavor/filling/frosting/decor pricing, message, deposit, pickup date | **Multi-tier builder**, preset designs, **deco tickets**, **layer report**, photo upload |
| Orders | ✅ Statuses, balance due, take payment, cancel (stock restored) | Lead times, cutoffs, blackout dates, capacity limits |
| Customers | ✅ Profiles, history, lifetime value, birthdays in next 14 days | Birthday SMS or WhatsApp reminders |
| Production | ✅ One bake list combining retail pre-orders, wholesale orders, and standing orders, plus a cake list | Layer report, per-day lead-time rules |
| Wholesale | ✅ Accounts, % discount, wholesale prices, standing orders by weekday, generate orders for a date | **Invoices and statements**, payment terms, price menus per group, minimum and case quantities, tax exemption, lock times |
| Inventory | ✅ Stock levels, low-stock alerts, manual adjustments | Ingredient and recipe costing (BakeSmart doesn't advertise this either) |
| Reports | ✅ Sales, by type, by payment method, daily chart, top products, outstanding balances, low stock | Scheduled email reports, export to Excel or Tally |
| Staff | — | **Logins, roles and PINs**, time cards |
| Quotes / inquiries | — | Inquiry form, message thread, quote, convert to order |
| Payment links | — | Needs a gateway (for example Razorpay or Stripe) |
| Online store / portal | — | eCommerce storefront, wholesale portal |
| Gift cards, promo codes | — | Not started |
| Multi-location | — | Not started |
| SMS / WhatsApp | — | Needs a provider (for example Twilio or the WhatsApp Business API) |

## 5. What the webinars show (YouTube @BakesmartNetwork)

I read the auto-generated transcripts of 11 public videos:

- **How-tos:** Enter a cake order (7 min), Cupcake six-pack builder (5 min)
- **Webinars:**
  - Products V2 (Apr 2026)
  - Reports 101 (Mar 2026)
  - Wholesale Training (Mar 2026, 66 min)
  - Bells & Whistles (Jun 2026)
  - eCommerce UX update (Jun 2026)
  - Feature Updates & Loyalty (Jul 2026)
  - Item Tracker preview (Aug 2026)
  - Holiday Production Readiness (Sep 2026)
  - BakeSmart Cloud sneak peek (2024)

I skipped the "Websites" video (it's about their website hosting service) and the "BakeSmart Bench" podcast episodes (bakery culture talk, not software). Below is a paraphrased summary of how the product actually works, which is more detailed than their marketing pages.

### 5.1 Background
- BakeSmart has been around for about 20 years and serves roughly 100 US bakeries. The old version ("Classic") was a FileMaker desktop app. The cloud version launched in January 2025.
- The cloud version launched with only POS, order management and eCommerce. Wholesale, wedding tools and time cards came later. They deliberately **dropped ingredient inventory and recipe tracking**, because "over 90%" of their customers didn't use it. The only stock they track is **finished goods on hand**, which same-day online ordering needs.
- They are currently building a **new POS**, **shipping**, and the **Item Tracker** (2026).

### 5.2 The staff order flow (the main screen of the app)
1. **The home screen is "Today's pickups":** every order due today, filterable by location, fulfillment status, and payment status.
2. **New order → search customer** by phone, email or name. The customer is enrolled in **loyalty** with one tap ("Join now").
3. **Choose fulfillment:** pickup or delivery, location, date, and a **time window** (for example 1–2 pm). Delivery fills in the saved address, and you can add a delivery charge from a preset list (for example "outside 15 miles").
4. **Add items:** search or browse. Picking a custom cake opens the **builder**:
   - size, then frosting, then the sponge flavor
   - filling, with **each layer** set separately (for example 3 cake layers with 2 filling layers, and extra layers available at a price)
   - **inscription text and color**
   - decorations from a **decoration list**, with free-text decorator notes
   - an **image request** that asks the customer to upload a photo
5. **Review the summary → Next → payment.** You can take payment in full, take a **deposit** (an order below the deposit threshold stays a **quote**), send a **payment request link by SMS or email** (it marks itself paid when the customer pays), or record an **external payment** (paid on another terminal or app).
6. **Print:**
   - **Deco ticket** for decorators. It has no prices on purpose, because decorators otherwise judge effort by price. It shows pickup time and place, who took the order, the tier/layer/flavor breakdown, the inscription, the photo, and "stacked by / iced by / decorated by" sign-off boxes.
   - **Order form** with logo and prices, used as the customer receipt or by the packing team.
   - **Packing slip** with a checkbox per item and "packed by / checked by".
7. **Pickup:** mark it **Ready** and assign a **storage spot** (for example "Rack C" or "walk-in"). When the customer arrives, collect the balance and mark it **Fulfilled**. Fulfilling is what counts the revenue and tax as earned.

Other order details:
- **Managers can override** lead times, closed days and time windows ("my other bakery let me down, I need a cake tomorrow").
- **Duplicate order / reorder:** staff can repeat a past order, and customers can reorder online. Discontinued items are blocked.
- **Needs-review flag** for online, inquiry or wholesale orders. A manager has to open and approve each one. It's only a visual flag and the order still goes to production.
- **Bulk actions** on the order list: print order forms, deco tickets or packing slips; mark ready; mark fulfilled; send invoices.

### 5.3 How products are structured ("Products V2")
- **Standard product:** a fixed item such as a croissant. It can have **option lists** (sliced or unsliced, seeds or no seeds) and an optional inscription.
- **Template → component:** the bakery's rules for one kind of custom product, for example "Custom cakes → Rounds → 8-inch."
  - Each component has a price, a servings count, and the number of baked versus finished layers.
  - It also sets the allowed flavors, fillings and frostings (you can turn some off per size, for example no red velvet in 6-inch), the price per extra layer, whether each layer can have its own flavor, and which decoration lists apply.
- **Signature product:** a named design built on components, for example "Garden Roses cake, 6/8/10-inch, buttercream fixed, choose flavor and filling." The customer can **switch size with one click and keep their choices**.
- **Bundle:** combines products and groups, for example "Mother's Day brunch = cake + quiche" or "Grad bundle = sheet cake + 1–4 dozen cupcakes." It supports minimum and maximum per flavor (for example 6 cupcakes, 2 flavors, at least 3 each). There are three price modes:
  1. flat price
  2. sum of the chosen items
  3. sum plus a packaging and labor upcharge (for example +$8.50 for a cookie tray)
- **Tiered cakes:** add tiers, copy one tier's choices to the next, reorder tiers by dragging, and decorate per tier or for the whole cake.
- **Selections:** flavor, filling and frosting lists have upcharge levels (for example "premium" +$5 by size) and drag-to-sort order. Some can be **edited by staff only** (for example "flavored buttercream: rosewater").
- Each product also has these settings: departments (more than one allowed), revenue class, seasons, channel flags (POS, eCommerce, wholesale), a print-deco-ticket switch, lead time, and tax by fulfillment type.

### 5.4 Production and reports
- **There are three dates on every order: entry, fulfillment and payment.** Every report asks which date to use.
- The reports are a few flexible ones rather than many fixed ones:
  - **Transactions:** sales, taxable versus non-taxable, and **monthly sales-tax liability**
  - **Payments:** by method, with a tax-exempt filter
  - **Items:** what was sold in the past, used to set stock levels from last year's holiday
  - **Ordered items:** what's due in the future. This is the production list.
- **Size × flavor (layer) report:** how many layers of each sponge flavor and size to bake, for example "strawberry 10-inch × 14."
- **Departments:** print a list for each person or station (their example is "Ralph only makes biscuits and key lime pies"). A product can belong to several departments.
- **Saved and scheduled reports:** reports can be saved with relative dates ("next 3 days") and **emailed on a schedule**, including to printers that have an email address, so the morning list prints at 1:30 am.
- Other reports: **delivery/driver report** (stops in time order with address, phone, box count and a received-by line), **drawer reconciliation / Z report** (reprintable), **daily financial summary with a general-ledger CSV export**, tips, gift card and credit liability, and time cards.
- **Item Tracker** (new): one row per item rather than per order. Items are assigned to a decorator, checked out and back in with a reason, and given a location, with an activity log. It's used to answer "is my cake ready?" without walking into the kitchen and to **measure decorating time against price**.

### 5.5 Wholesale (from the 66-minute training)
- **Settings:**
  - **Lead days:** how many days before delivery a standing order becomes a real order and shows up in production (they suggest 7).
  - **Lock time per weekday:** for example Saturday at 1 pm locks Sunday's delivery.
  - The portal can lock earlier than staff edits do.
  - Delivery windows (for example 2–6 am and 6–8 am).
  - Delivery charges.
- **Account:** one company with **several delivery addresses**, a tax-exempt number, internal notes, an owner, and **contacts with access levels** (whole organization, one location, or individual). Each contact has permissions to view, create, edit or cancel orders and to view or pay invoices, and gets an emailed **portal invite** that can be resent or revoked.
- **Account setup:**
  - **% discount off retail**
  - **company-wide credit limit**
  - running balance
  - **suspend account** (the customer gets an email)
  - **menus assigned to the account or to individual addresses**
- **Menus:** a product is marked "wholesale eligible" or "wholesale only" (wholesale-only hides it from POS and the online store). It has a **minimum quantity** and an **increment** (for example a case of 6). A menu price overrides the % discount; otherwise the % discount applies to the retail price.
- **Recurring orders:** daily, weekly with different quantities per weekday, or monthly (for example "last Thursday of the month"). They have a delivery window, per-line packing notes, and minimum-quantity validation.
- **Invoices, credits and statements:** resend, mark delivered, void, **credit a line** (for example "missed in packing"), or add **account credits**. **Statements** cover a date range and can be printed or emailed. They support **bulk payments** (oldest first or chosen invoices), cards on file, and **ACH**.
- **Portal:** next order, balance, recent activity, edit until lock (with a countdown), one-off orders limited to the buyer's menu, PDF invoices, and inviting their own staff.
- They also use wholesale as **"house accounts,"** meaning any invoiced customer.

### 5.6 Holidays and the online store
- **Seasons:** date ranges. Seasonal items can be ordered early but only for pickup inside the season, and a product can be in several seasons.
- **Exceptions:** closed days, short hours, or **online-only closures** (stop online orders the week of Thanksgiving while still taking orders in store).
- **Pickup windows:** shrink to 30-minute slots or widen to AM/midday/PM. There's a **next-day cutoff** for online orders (for example nothing for tomorrow after 2 pm), lead times per product, and **same-day** ordering with a kitchen ticket printer and a stock buffer for walk-ins.
- **Storefront:** one scrolling page, with categories as jump links and subcategories as filters. There's a promo banner, products open in a pop-up, a progress bar for bundles, a step-by-step cake builder with photo upload, and the cart at the bottom on phones.
- **Loyalty:** for example 1 point per $1 spent, and 5 points earns a $5 reward. It asks to enroll at the start of each order. There's a birthday field. The customer account shows orders, reorder, quotes and inquiries.
- **Promo codes** aren't case-sensitive. Gift cards (physical and digital) work in store and online. **Rounding cash to the nearest nickel** is supported, and so is a **convenience fee**.
- **Inquiries:** one shared inbox that a quote is built from. Access is limited to named staff.
- **Staff roles:** admin, manager (email login), shift supervisor, and PIN-based front-of-house staff (cashier, order taker, wholesale order taker). Time clock and tips are on the PIN screen.

### 5.7 What this means for Cake Guru POS
The schema and API I've already written are a simpler version of their model. The webinars point to these changes, in priority order:

1. **Make the home screen "Today's pickups"** with Ready → storage spot → Fulfilled. Add a **time window** field. *(small change)*
2. **Deco ticket (no prices), order form, and packing slip** as three separate printouts. *(small)*
3. **Change the cake builder to a template/component model:** sizes with servings and layers, a flavor, filling and frosting **for each layer**, inscription text and color, decoration lists, **tiers**, and photo upload. Add a **size × flavor layer report**. *(medium; this is the heart of the product)*
4. **Bundles** with min/max choices and three price modes (cupcake 6-packs, festive hampers, cookie trays). *(medium)*
5. **Departments** on products, and **production lists per department**. *(small)*
6. **Quotes versus orders, deposit threshold, payment-request links** (Razorpay or a UPI link fits India). *(medium)*
7. **Seasons, exceptions (closed days or online-only), lead times, manager override.** *(medium)*
8. **Upgrade wholesale:** lead days and lock times, minimum quantity and increment, menus, credit limit, suspend, invoices, statements, credits, bulk payment. *(large)*
9. **Staff:** admin/manager logins plus PIN users with roles; time clock later. *(medium)*
10. **Loyalty points + birthdays, promo codes, gift cards.** *(medium)*
11. **Reports:** choose entry, fulfillment or payment date; save reports; schedule emailed reports; GST summary; Z report; driver sheet. *(medium)*
12. **Later:** online store, wholesale portal, item tracker, WhatsApp notifications, multi-location.

**Leave out**, as they did: ingredient and recipe inventory. Track finished goods only.

## 6. Suggested build order (updated after the webinars)

1. **Core in-store app:** today's pickups, POS checkout, staff order entry with time windows, customers and loyalty sign-up, the three printouts, storage spots, fulfil
2. **Cake builder V2:** templates, components, per-layer flavors, tiers, inscription, decorations, photo upload, layer report
3. **Bundles and departments**, with production lists per department
4. **Quotes, deposits and payment links**, plus seasons, closures, lead times and manager override
5. **Wholesale upgrade:** menus, minimum quantities, lead/lock times, invoices, statements, credits
6. **Staff roles and PIN login**, time clock
7. **Reports:** three date types, saved and scheduled reports, GST, Z report, driver sheet
8. **Online:** storefront and customer account, then the wholesale portal, WhatsApp/SMS, gift cards
