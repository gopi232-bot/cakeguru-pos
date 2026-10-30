---
title: Rezol POS — Functionality Review
subtitle: What the Rezol back office offers, seen from its Settings app, and how Cake Guru compares
doc_id: CG-RZL
audience: Prepared for Cake Guru management
layout: report
---
# 1. Summary

- **Rezol is a modular suite for restaurants and food chains**, not a single POS. The demo account lists **17 modules**: billing, kitchen and order displays, a waiter (captain) app, central kitchen, purchase and stock, CRM, reports (MIS), reservations, QR and web ordering, estimates, staff punching and a dealer indenting system.
- **Its strongest areas are back-office ones**: purchasing with vendors and stock items, ingredient-level **recipes with costing** for both the central kitchen and outlets, **central-kitchen dispatch** with slots and cut-off times, **multi-outlet** menus with copy-to-outlet and price updates, and **B2B / corporate clients** with discount limits.
- **It is built around restaurant service**: KOT counters, cuisines, veg / non-veg, preparation times, captain ordering and reservations. It has no custom-cake builder, deposits, pickup windows or decorator workflow.
- **Cake Guru already matches or beats it** on retail bakery selling, custom cakes, End of Day control, online ordering with payments, WhatsApp updates and GST reporting. The gaps are features you chose not to build (purchase, ingredients and recipes, restaurant tools) plus **multiple outlets**, which is the next planned step.

## 1.1 How this was reviewed

On 24 October 2026 the **Settings** app (`settings.rezol.net`) was reviewed with the demo account, read-only: every menu entry was opened and its forms, fields, options and buttons recorded. Nothing was saved or changed.

**Not covered:**
- The **Central Kitchen** app (`ck.rezol.net`) would not accept the account's sign-in.
- The other modules weren't opened: Rezol's switch-module links put the login details in the web address, so they were deliberately not followed.
- The lists in Settings load separately and showed no records, so data volumes and screens beyond the forms were not seen.

What each module does is inferred from its name and the settings that feed it. Key: {Y} yes · {P} partly · {N} no · {U} not seen.

# 2. Rezol's modules

| Module | What it appears to be | Relevant to a cake bakery? |
|---|---|---|
| POS | Billing at the counter or table, with KOT printing | Yes |
| Punching Station | Staff attendance (clock in / out) | Yes |
| KDS / ODS | Kitchen display screens / order status display for customers | Partly (a busy café) |
| COTS | Not identifiable from the name; not opened | — |
| CRM | Customer database and loyalty | Yes |
| MIS | Management reports | Yes |
| Central Kitchen | Production at a central kitchen and dispatch to outlets | For chains |
| Settings | Masters and configuration (reviewed below) | Yes |
| IRIS | Not identifiable from the name; not opened | — |
| Reservations | Table bookings | No |
| QR Ordering / Web Ordering | Customers order from a table QR code / website | Web ordering: yes |
| Editing | Probably bill editing after printing | Risky; needs audit |
| Estimate | Quotations | Yes (cake quotes) |
| Captain Ordering | Waiter order-taking app | No |
| Dealer Indenting System | Franchise or dealer outlets ordering stock from the centre | For chains |

# 3. What the Settings app configures

## 3.1 Purchase and stock (central kitchen)

| Screen | What it holds |
|---|---|
| Stock Items | Name; type (grocery and other items); valuation **on MRP or average price**; **sold at outlets or not**; GST %, HSN, bar code; category and sub-category; linked ingredient; **re-order and danger levels**; unit of purchase and two units of measure with conversions; auto-issue; track inventory; ad-hoc closing |
| Vendors | Contact, GSTIN, **opening balance**, address and state, payment terms, **PO terms**, outlets linked |
| Ingredients | Name, category, sub-category, issue unit, track inventory |
| Stock categories | Grocery and other items / alcoholic beverages / assets; transfer items between categories |
| Manage Stock | Stock status per location, editable for the current or previous month until **month-end closing** |
| Purchase settings | Sub-categories on/off, **PO approval**, GST included in stock cost, **expiry dates for stock items**, stock closing for purchase, default payment and PO terms |

## 3.2 Production and recipes

| Screen | What it holds |
|---|---|
| CK Recipes | Department, recipe name, category, **yield and unit**, GST, MRP, ships in trays (quantity per tray), **par stock**, auto-issue to, recipes with or without ingredients, production on MRP; ingredient lines with **average price, quantity and cost**, so recipe cost is calculated |
| Outlet Recipes | The same for recipes made at an outlet |
| Menu Recipes | Which recipe each menu item uses, per location (for stock deduction on sale) |
| Departments | Production departments per location |

## 3.3 Menu and selling

| Screen | What it holds |
|---|---|
| Cuisines, menu categories | Category order, image, description, **website home-page and display flags** |
| Menu items | Name and alternative name, description, image, HSN, POS item ID, **source (channel)**, unit, strike-through, discounted and MRP prices; veg / non-veg and food type (food, beverage, alcohol, smoke); KOT counter; tags; **taxes per item**; preparation time; serves; KOT comments; flags: active, **can be pre-ordered**, print KOT, recommended, show on menu, open item, discount allowed, countable, packed, **time-wise item** |
| Copy menu / Update price | Copy items from one outlet to others **by region, city and category**, and bulk price updates |
| KOT counters | Kitchen print stations |
| Discounts | Discount heads (reasons) per outlet; discount codes, percentage or flat, **minimum bill value** |

## 3.4 Customers, B2B and dispatch

| Screen | What it holds |
|---|---|
| Corporates | Company clients with contact, GSTIN, **ad-hoc or fixed discount with a maximum %**, payment terms, outlets linked |
| B2B clients | Same, plus **multiple locations** per client |
| Dispatch slots | Per location: **slot name, cut-off time**, active (deliveries from the central kitchen) |

## 3.5 Configuration, staff and access

| Screen | What it holds |
|---|---|
| POS / KOT / invoice settings | Print logo and item names on bills, KOTs and invoices, per outlet or all outlets |
| Staff | Name, **login name and password set by the admin**, user level, email, phone, address |
| Designations / module allocation | Modules and sub-modules switched on **per designation** (role) |

# 4. Observations

- **Breadth over depth for bakeries.** Rezol covers purchase-to-plate for multi-outlet food businesses. Cake-specific needs (custom cake specification, layers and tiers, decorator tickets, deposits and quotes, pickup windows, order rules) are not visible in its configuration.
- **Strong chain features.** Menu copy across outlets by region and city, bulk price updates, dispatch slots with cut-offs, dealer indenting and par stock all point to franchise and chain operations.
- **Security concern.** The switch-module links carry the company code, username and password in the web address, only lightly encoded (base64). Addresses end up in browser history and server logs, so anyone who sees them can read the password. Staff passwords are set by administrators rather than by the staff themselves.
- **Polish.** Labels contain spelling mistakes ("Receipes", "Settngs", "Minimun", "Altenative"), and several POS, KOT and invoice settings screens show the same three fields. This suggests a product still being finished, in line with its small public footprint.

# 5. Rezol compared with Cake Guru

| Area | Feature | Rezol | Cake Guru |
|---|---|---|---|
| **Selling** | Counter billing, discounts, GST per item, HSN | {Y} | {Y} |
| | Discount codes with minimum bill | {Y} | {P} Manual discounts and loyalty rewards |
| | Custom-cake builder, deco tickets, layer report | {N} | {Y} |
| | Advance orders with deposits, quotes, pickup windows, order rules | {P} "Can be pre-ordered" flag | {Y} |
| | Estimates / quotations | {Y} | {Y} Quotes |
| **Online** | Web ordering | {Y} | {Y} Shop with cake designer |
| | Online payment and WhatsApp updates | {U} | {Y} Razorpay, WhatsApp Cloud API |
| | QR table ordering, reservations, captain app, KDS | {Y} | {N} Out of scope |
| **Production and stock** | Production by department | {Y} | {Y} |
| | Finished-goods stock, waste, expiry batches | {P} Expiry for stock items | {Y} |
| | Purchase, vendors, POs, ingredients, recipe costing | {Y} | {N} Out of scope by choice |
| | Central kitchen dispatch slots, par stock, dealer indents | {Y} | {N} Planned with multiple outlets |
| **B2B** | B2B / corporate clients, locations, discounts | {Y} | {Y} Wholesale accounts, menus, addresses |
| | Standing orders, invoices, statements, buyer portal | {U} | {Y} |
| **Control** | Staff roles and module access | {Y} By designation | {Y} Roles, PINs, trusted devices |
| | Attendance | {Y} Punching Station | {Y} Time clock |
| | Day close with reconciliation, maker-checker, late sales | {U} | {Y} |
| | Multiple outlets, copy menu, regional pricing | {Y} | {N} Next step |
| **Platform** | Android apps | {Y} Captain / POS apps | {Y} Installable staff, shop, portal apps |
| | Works without internet on the shop network | {U} Cloud | {Y} |

# 6. What to take from it

1. **Multiple outlets (next step) should borrow Rezol's best ideas.** Copy the menu to outlets with per-outlet prices, run central production with **dispatch slots and cut-off times** and **par stock**, and let outlets **indent** (request) stock from the centre. These fit cake chains without adding restaurant features.
2. **Add discount codes** (percentage or flat, minimum bill, expiry). It's a small feature customers expect online.
3. **Keep the specialist lead.** Cake specification, decorator workflow, deposits and End of Day control are what Rezol lacks; they should stay at the centre of Cake Guru's sales pitch.
4. **Leave out** purchase, ingredients, recipes and restaurant tools, as decided. Rezol shows how much configuration they add for a bakery that doesn't need them.
