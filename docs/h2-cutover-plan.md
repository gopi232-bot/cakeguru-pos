# H2: one master for outlets, staff and products

Status: **applied to live on 1 Nov 2026** at the owner's go-ahead, snapshot fingerprint `009df27a…0f9c94` (import `d0bb68c8-c277-4a84-ba07-00afe71cba0a`). 558 menu items created (552 at 5 % GST included, 6 zero-rated breads), outlets now GN/TN/PU with both shops supplied by PU, 2 orders and 4 payments (₹3,210 each side) archived read-only. A second apply reported "already applied". The original dashboard now refuses product, bundle, outlet and staff edits (`masterLocked: true`). Backup taken just before: `..\POS app backups\2026-11-01-before-h2-apply\`. Migration 17 is on the live workflow database. Profiled read-only on 31 Oct / 1 Nov 2026 (`tmp/h2-profile.mjs`, `tmp/h2-extra.mjs`).

Goal: the workflow system (PostgreSQL) becomes the only place where outlets, staff and the product catalogue are created or changed. The original app keeps its history readable.

## What is in each system today

| | Original app (SQLite, :3000) | Workflow (PostgreSQL, :3110) |
|---|---|---|
| Outlets | 1 Main shop (code GN, shop) · 2 Thendral Nagar (no code, shop) · 3 Production unit (no code, kitchen). None marked as supplied by the kitchen. | 0001 Thendral Nagar (shop) · 0002 Gandhi nagar (shop) · 0003 Production unit (kitchen). None supplied. No invoices or document numbers issued yet. |
| Staff | Owner (admin), biller1 (biller), Supervisor (manager + biller), Purchase manager (time clock only). No home outlet set. Till sign-in by PIN. | owner (admin), purchase (Purchase Manager at Production unit). Sign-in by login + password. |
| Products | 804, of which **561 active**, all priced and coded, no duplicate names or codes, 30 categories. 93 active sold by weight. No product has its own GST rate or HSN: all use the shop setting **5 %, prices include GST**. None stock-tracked; all stock is zero. | 0 finished products. Columns: name, rate, GST, unit, track stock, ingredient, price includes GST. **No code, category, HSN or active flag.** |
| Transactions | 2 orders (₹1,260 sale, ₹1,950 cake order, both fulfilled 28 Oct), 4 payments, 1 day, 1 drawer session. | None. |
| Other | 1 customer; 107 cake flavours, 30 add-ons, 6 sizes; 5 departments; 2 kitchen counters; 1 wholesale menu. Original purchase module is empty. | Suppliers and purchasing (new, empty). |

## Proposed mapping

**Outlets** (map onto the existing workflow outlets; the old rehearsal importer would create duplicates, so it is not used as is):

| Original | Workflow | Proposed code |
|---|---|---|
| 1 Main shop (GN) | 0002 Gandhi nagar | **GN** |
| 2 Thendral Nagar | 0001 Thendral Nagar | **TN** |
| 3 Production unit | 0003 Production unit | **PU** |

- Codes appear in every document number (`INV/GN/2026-11/000001`). No workflow document has been numbered yet, so this is the last safe moment to change them.
- Both shops are set as supplied by Production unit, as you said.

**Staff** (logins and passwords are created by you, never copied):

| Original | Workflow login | Roles and outlet |
|---|---|---|
| Owner | owner (already linked) | Admin |
| Purchase manager | purchase (exists) | Purchase Manager @ PU |
| biller1 | *you create* | Biller @ ? (cashier too?) |
| Supervisor | *you create* | Supervisor + Biller @ ? |
| — | *you create* | **Finance @ PU** (needed to pay suppliers), Finance @ each shop |

**Products** (561 active only; the 243 inactive stay in the original as history):
- Name, code, category and price copied as they are; prices stay GST-inclusive at 5 % unless you give other rates.
- 93 by-weight items are priced per kg; the rest per piece.
- All set to "not stock-tracked" (the original tracks none), so billing works on day one. You can switch stock tracking on per item later.
- HSN is left empty unless you provide it. It's needed for B2B GST invoices.
- Each imported product records its original id, so running the import twice never makes duplicates.

**Not moved (stays readable in the original):**
- the 2 orders and 4 payments. They go into the read-only financial archive, totals reconciled, never re-invoiced.
- the 1 customer
- wallet, loyalty, gift cards
- wholesale menu, departments, kitchen counters
- cake flavours, add-ons and sizes. The workflow cake builder takes flavour, shape and icing as text, so bringing the menu across is a later step.

**Stock:** nothing to bring across, because all original stock is zero. Opening stock starts from production posting and purchase receipts.

## Build steps (after your decisions)

1. **Migration 17.** Products get code (unique), category, HSN, active and original id; outlets get original id. The migration uses the existing `legacy_mappings` for outlet and product links.
2. **Workflow catalogue screens.** The owner can edit price, GST, HSN, category and active. Billing gets category tabs and search by code or name, because 561 items in one dropdown is unusable.
3. **Importer `npm run h2:import`.**
   - It does a dry run by default and prints every change and the reconciliation (counts, sum of prices per category).
   - `--apply` runs it in one transaction from a fingerprinted snapshot of the original database.
   - It is safe to re-run.
   - It refuses if the snapshot changed since the dry run.
4. **One master.** After the import, the integrated host stops accepting product, outlet and staff edits to the original database: they come off the allowlist, and the original Products/Outlets/Staff screens become read-only there. All changes go through the workflow catalogue and Roles & access.
5. **Tests.**
   - Rehearsal on a copy of the live original database into a throwaway schema, with full reconciliation.
   - A second run makes no duplicates.
   - Rollback by restoring the pre-import `pg_dump` into a throwaway schema, then checking the counts.
   - Billing test with an imported product.
6. **Go-live checklist.**
   - Backup.
   - Dry run reviewed by you.
   - Apply.
   - Reconcile.
   - On the same day, stop billing on the :3000 till so nothing is sold in both systems.

## Owner decisions (1 November 2026)

1. **Outlet codes: GN / TN / PU.** Gandhi nagar GN, Thendral Nagar TN, Production unit PU. Bills read `INV/GN/2026-11/000001`.
2. **GST: most items 5 % included; bread zero-rated.** Proposed nil-rated items, all **plain bread** (please confirm with your accountant):
   - Family Bread
   - Milk Bread
   - Milk Bread 400 Gms
   - Sandwich Bread
   - Wheat Bread
   - Wheat Bread 400 Gms

   Buns, pav, burger buns, rusk, croissant and bun-butter-jam stay at 5 % unless you say otherwise. HSN can be added per item later in the catalogue.
3. **Staff are not tied to an outlet in the import.** Billers, cashiers and supervisors work in all branches. Each outlet gets its supervisor, biller and cashier through **Roles & access** after it is configured. One person can hold roles at several outlets, and grants are per outlet already. Original staff records are not copied; you create workflow logins and assign roles.
4. **Menu at HO level, with outlet-level changes.** The business is set up as one HO with outlets under it. That is already the first-run flow, and new outlets are added under the HO later. The menu works like this:
   - **HO menu**: the product list, with base price, GST, HSN, category and active. A change here applies to every outlet that has no override.
   - **Outlet menu**: per outlet, an item can be switched off ("not sold here") or given its own price. "Reset to HO price" removes the override.
   - A new outlet starts with the full HO menu at HO prices.
   - Bills already issued keep the price they were billed at.
   - Every menu and price change is audited.
   - The original app's Products/Outlets/Staff screens become read-only on the integrated dashboard after the import, so this menu is the single master.

## Duplicates found (proposed: import one, leave the other in the original)

| Keep | Leave out | Why |
|---|---|---|
| 124 Bun Butter Jam (2 Pcs) ₹80 | 125 Bun Butter Jam 2pcs ₹80 | same item, same price |
| 129 Child Bun (4 Pcs) ₹30 | 130 Child Bun 4pcs ₹30 | same item, same price |
| 297 Oven Roasted Cashew 100gm ₹180 | 296 Oven Roasted Cashew 100g ₹180 | same item, same price |
| Milk Bread 400 Gms ₹50 | Milk Bread ₹50 | probably the same loaf, please confirm |
| Wheat Bread 400 Gms ₹55 | Wheat Bread ₹55 | probably the same loaf, please confirm |
| Burger Bun 4pcs ₹15 / Burger Bun ₹15 | — | please confirm (same price, different pack) |

Whole cheesecakes vs "Pcs" slices are different items and both are kept.

## Build order

1. Migration 17:
   - products get code, category, HSN, active and original id
   - new `outlet_menu` table (outlet, product, available, price override)
   - outlets get original id
2. Workflow **HO menu** and **Outlet menu** screens (owner only), with category filter and search. The billing screen gets category tabs plus code/name search, and uses the outlet price.
3. Outlet codes changed to GN/TN/PU (audited, refused once a document is numbered). Both shops are set as supplied by PU.
4. `npm run h2:import`:
   - dry run by default, showing every change and the reconciliation
   - `--apply` runs in one transaction from a fingerprinted snapshot
   - safe to re-run
   - leaves out duplicates and inactive items
   - archives the 2 earlier orders and 4 payments read-only
5. Integrated host: product, outlet and staff writes to the original database are refused.
6. Tests:
   - rehearsal on a copy of the live original database in a throwaway schema
   - a re-run makes no duplicates
   - rollback restore
   - billing at an outlet price override
   - the Admin-only menu rules
7. Go-live: backup, then you review the dry run, then apply, reconcile, and stop billing on the :3000 till the same day.
