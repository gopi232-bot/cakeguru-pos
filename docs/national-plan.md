# Plan: BakeWise for bakeries across India

**Status: draft, written 24 Nov 2026 from the owner's goal. Decision 1 in Part 7 is approved (R112); the rest is not. Nothing else here changes a rule.** The rules in `docs/business-rules.md` still win. Where this plan asks for a change to a rule, it says so in Part 7, for the owner to decide.

Parts 1 to 7 are for the owner. Part 8 is for the developer.

## Part 1: The goal

The owner's words (24 Nov 2026): reach all the bakeries in India and sell BakeWise as a POS made only for bakeries.

That means thousands of bakeries, each paying a monthly fee, each with its own data, from a single shop to a chain with a central kitchen. Cake Guru is the first bakery and the proof that it works.

## Part 2: Why a bakery would choose BakeWise

Petpooja and the other big POS products are built for restaurants. A bakery has work a restaurant does not, and BakeWise already handles much of it:

- Cake orders with an advance, flavour and weight, a photo, a message and a delivery time
- The icing team's Cake kitchen screen, with the chef, the stages and the finished photo
- Estimates by weight that become the final bill at the counter
- Shop indents that become the central kitchen's bake list, with the sponges for the icing team
- A biller and a cashier, with each biller's own business shown for incentives
- Stores, purchasing, recipes and finished goods for a bakery with a production unit
- Wholesale customers with standing orders, and the online shop

**Keep building bakery-only features.** They are why a bakery will switch. Features that every POS has are needed, but they do not win customers.

## Part 3: The two places the data lives

```
  Bakery A, shop 1        Bakery A, kitchen        Bakery B, shop        ... thousands more
  (SQLite, bills offline) (SQLite, bills offline)  (SQLite, bills offline)
          \                     |                        /
           \______ each sends its work up when online ___/
                                 |
                  BakeWise cloud: every bakery, each kept apart
                                 |
     Owner's phone, head office, online shop, backups, BakeWise's own billing of bakeries
```

1. **At the counter: SQLite on a computer or tablet in the shop, as now.** Internet and power cuts are common in India. A bakery that cannot bill during one will drop the product. Billing without internet is a selling point, not a nice extra. This part is already built.
2. **In the cloud: one online service for all bakeries.** It keeps each bakery's data apart, takes the backups, gives owners their figures on the phone, joins up a bakery's branches, and runs the sign-up and monthly fees. This part is not built.
3. **They are joined by the sync in `docs/multi-site-sync-plan.md`** (rules R69 to R75), which already gives each bakery its own cloud copy. That plan was written for one bakery. Here it is widened to many.

**No rewrite.** The counter app stays as it is. The cloud side is new work.

### The cloud database

For one shop, SQLite is ideal. For one cloud service holding thousands of bakeries, a hosted database built for many users at once is the usual choice, for example PostgreSQL run by Supabase, Neon or a cloud provider. It brings automatic backups, many writers at once and a company that keeps it running.

**Decided 24 Nov 2026 (R112): hosted PostgreSQL for the cloud side only.** The provider is picked after a small trial when the cloud side is built (Part 5, step 3). The counters stay on SQLite.

### Inside one outlet

Confirmed by the owner on 24 Nov 2026, as in R74: an outlet with several billing machines has **one server computer**. The other machines connect to it over the shop's own network. A shop with one machine uses that machine as its server.

```
              Outlet
  Billing 1 ─┐
  Billing 2 ─┼── shop network ── Outlet server (SQLite) ── internet ── BakeWise cloud
  Billing 3 ─┘                  (can also bill)
```

- All counters share one stock, one set of bill numbers, one cash drawer and one End of Day.
- Counters need only the shop network to bill. Without internet, billing goes on and the server sends its work up when the line returns.
- **The weak point:** if the server stops, every counter in that outlet stops. The five steps below guard against it.

**Hardware advice given to every bakery at set-up:**

1. **A UPS (battery backup) on the server and the router.** Power cuts are the most common cause of a stop.
2. **A reliable machine as the server:** a small dedicated PC, not a counter laptop that staff close or take home.
3. **A network cable, or a good router, between the server and the counters.** Cheap Wi-Fi is the second most common cause.

**Software to build with the cloud side (Part 5, step 3):**

4. **Automatic backup of each outlet server to the cloud, many times a day,** so a broken server loses at most a few minutes of bills.
5. **A standby:** if the server dies, any counter can take over as the server within minutes, from the latest backup, and the other counters connect to it. When the old server comes back, it does not overwrite the new one's bills.

## Part 4: What we sell, and how

| Plan | For | Idea |
|---|---|---|
| Single shop | One outlet, no central kitchen | Billing, cake orders, stock, reports |
| Growing | 2 to 5 outlets, may have a kitchen | Adds indents, bake list, branches joined in the cloud |
| Chain | Many outlets, kitchens, central store | Adds stores and purchasing, recipes, finance, head office |

**Price list (decided by the owner, 30 Nov 2026):**

| Item | Price | Notes |
|---|---|---|
| Subscription | **₹10,000 + GST (₹11,800) per outlet per year**, paid yearly in advance | No monthly option |
| What counts as an outlet | Each sales outlet, and the central kitchen (one outlet) | Head office and its `/cloud` logins are free |
| One-time set-up | **₹30,000 + GST per bakery** | Menu, staff, linking computers, training. Free for the first 10 bakeries |
| WhatsApp order updates | **Included: up to 1,000 messages per outlet a month** | Order updates only, from the bakery's own WhatsApp number, through Meta's WhatsApp Cloud API directly (no provider markup). Above 1,000, the bakery pays what Meta charges. Promotional messages are not included |
| Online payment fees (Razorpay) | Extra, paid by the bakery to Razorpay | About 2% per payment |
| Hardware (computers, printers, cash drawers) | Paid by the bakery | |

The same yearly price as Petpooja, so bakeries switch for what BakeWise does better (Part 2), not for price. Rough yearly picture at 500 bakeries with about 3 outlets each (1,500 outlets): about ₹1.5 crore in subscriptions, about ₹12–16 lakh for the cloud, and about ₹25–35 lakh for support staff. Estimates only.

**WhatsApp cost.** The app already uses Meta's WhatsApp Cloud API directly, which has no provider markup, so it is the cheapest route; message platforms such as Gupshup, Interakt or AiSensy add their own fees. Its five order messages are *utility* messages. Meta's rate for India is reported by third-party sites at about ₹0.115 per message plus GST (about ₹0.14), charged for every utility message since 1 Oct 2026. This needs checking on Meta's own rate card, and Meta can change it each quarter. At 1,000 messages per outlet a month that is about ₹1,600 a year, 16% of the subscription; promotional (*marketing*) messages cost several times more. Decided by the owner, 30 Nov 2026: 1,000 order-update messages per outlet a month are included, extra messages are charged at Meta's cost, promotional messages are not included (a paid extra later), and messages go from each bakery's own WhatsApp number so customers see the bakery's name. Built 30 Nov 2026 (R119): the monthly count per outlet, in the WhatsApp messages report at each bakery and on the BakeWise cloud's Sites screen. To build before selling: putting the extra on the bakery's invoice.

## Part 5: The order of work

1. **Prove it at Cake Guru (now to about Feb 2027).** Both branches bill on it every day through a busy season. Fix whatever hurts. Nothing below is worth doing until Cake Guru staff prefer it to what they had.
2. **Make it work for any bakery without code changes.** Everything particular to Cake Guru becomes a setting: names, logo, GST details, bill wording, roles, which modules are on. A new bakery is set up in an hour by someone who is not a programmer. A guided first set-up screen, and a sample menu to start from.
3. **Build the cloud side.** Bakery sign-up, each bakery kept apart, the sync from sites, the owner's phone view, automatic backups of each outlet server, a standby counter that can take over from a broken server (Part 3), monthly billing of bakeries, and a BakeWise admin screen to support them. Hosting in India.
4. **Try it with 5 to 10 friendly bakeries,** at a discount, ideally of different sizes and in more than one city. Watch them use it. Change what confuses them.
5. **Sell city by city.** Start where support can visit in person. Add a partner network (local hardware and accounting shops that sell and install) before going national.

Each step ends with the owner deciding whether to go on to the next.

## Part 6: What must be in place before selling widely

| Area | What is needed | Today |
|---|---|---|
| **GST** | Correct tax invoices, credit notes, HSN codes, GST reports a CA accepts. E-invoicing for bakeries above the turnover limit | Tax invoices and GST reports exist. The owner's CA is to confirm the estimate-then-invoice flow. No e-invoicing |
| **Payments** | UPI QR on the bill, card machines, payment links | Razorpay payment links exist. No card machine or dynamic UPI QR link |
| **Aggregators** | Swiggy and Zomato orders arrive in the POS, menu and stock synced | A sale can be marked as Swiggy or Zomato by hand. No direct link |
| **Hardware** | Cheap Android tablets, thermal printers, cash drawers, weighing scales, barcode scanners | Android apps and printing exist (`docs/ANDROID.md`). Scales and drawers not linked |
| **Languages** | Hindi and the regional languages of the first cities, on screens and bills | English only |
| **Messages** | WhatsApp order updates, bill by WhatsApp | WhatsApp updates exist (`docs/WHATSAPP.md`) |
| **Data protection** | Meet India's Digital Personal Data Protection Act: consent, deleting a customer's data on request, a privacy policy, security of stored data | Partly. Needs a review before selling |
| **Reliability** | Backups that are tested, cloud backup of every outlet server, a standby when a server breaks, updates that reach every shop safely, a way to roll back a bad update. A set-up checklist with UPS, a dedicated server PC and a wired or good network (Part 3) | Local backups exist. No cloud backup, standby or update system for many shops |
| **Support** | A phone and WhatsApp line in shop hours, help pages in local languages, remote help | None yet |
| **Business** | A company to sell under, terms of service, a price list, an invoice for each bakery | Price list decided 30 Nov 2026 (Part 4). Invoicing built 30 Nov 2026 on the BakeWise cloud (R120); it needs the company's real name, address and GSTIN. Selling company decided 30 Nov 2026: Green Infra Enterprises LLP (Part 7). Terms of service not started |

## Part 7: The owner's decisions

1. **The cloud database. Decided 24 Nov 2026 (R112):** hosted PostgreSQL (such as Supabase or Neon) for the cloud side only, the provider chosen after a trial in step 3. The counters stay on SQLite and the counter app is not rebuilt.
2. **"One bakery's own cloud copy" (R70).** For thousands of bakeries, a single cloud service holding every bakery apart is simpler to run than a separate copy for each. The bakery sees no difference. Recommendation: allow either, decided in step 3. **Decided 30 Nov 2026 (R116): one shared cloud database for all bakeries, kept apart by the database itself.**
3. **A technical partner.** A product sold across India needs at least one experienced developer who owns the servers, security, updates and fixes at night. Claude can build a great deal, but cannot be on call or answer for the servers. Recommendation: find a technical partner or hire before step 4.
4. **Which cities first,** and which languages that means.
5. **Prices. Decided 30 Nov 2026:** ₹10,000 + GST per outlet per year (central kitchen counts as one outlet, head office free), ₹30,000 + GST set-up per bakery (free for the first 10), WhatsApp order updates included up to 1,000 a month per outlet from the bakery's own number (extra at cost, promotional messages not included), Razorpay fees and hardware paid by the bakery. See Part 4.

6. **The company that sells BakeWise. Decided 30 Nov 2026:** Green Infra Enterprises LLP. Its name, address, GSTIN, PAN and bank or UPI details go into the cloud's **BakeWise billing details and prices** (R120); its GSTIN's state decides whether a bakery is charged CGST + SGST or IGST.

7. **Running BakeWise. Decided 30 Nov 2026:**
   - **Cloud database:** Supabase (R112). On 30 Nov 2026, with the owner's yes, a free-plan project `bakewise-cloud` was created in Mumbai (ap-south-1, ₹0 a month), empty, for building and testing the PostgreSQL store. On 1 Dec 2026 the cloud's code was made to run on it (R121): set `HUB_DATABASE_URL` on the cloud server. The free plan pauses after a week without use and has no automatic backups, so no real sales data goes there; move to the Pro plan (about $25 a month) before Cake Guru's outlets go live on it. The old paused project `cake-guru` (Seoul) is not used. Supabase holds the database only: the BakeWise cloud program also needs a small server, still to choose and cost. The PostgreSQL store was built on 1 Dec 2026 (R121; `server/hub-db.js`, `server/sync-hub-postgres.sql`).
   - **First client set-up (owner, 2 Dec 2026):** Cake Guru starts clean, on a separate shop computer. Its existing BakeWise data is kept and not deleted, and is not carried over.
   - **First on the cloud:** Cake Guru's own outlets, before any other bakery.
   - **Operators:** the owner and one staff member, each with their own login, never shared.
   - **Support:** the owner's staff answer bakeries' calls.
   - **Payment from bakeries:** UPI or bank transfer against the invoice, marked paid by hand (R120).
   - **Invoices:** the CA confirmed SAC 997331, and the yearly subscription billed upfront on one invoice.
   - **A bakery that stops paying:** a reminder, then 15 days after the due date its head-office view at /cloud is paused. Its tills never stop billing. Not built yet.
   - **Customer data and the law (DPDP Act):** not answered yet. Terms of service and a privacy policy are needed before any outside bakery joins.

## Part 8: For the developer

- Read `HANDOVER.md` and `docs/business-rules.md` first. This plan does not change a rule until the owner approves it and the rule is written.
- Step 2 is mostly turning fixed text and Cake Guru choices into settings, in this codebase. Judge every change by whether it works for a second bakery.
- Step 3 extends `docs/multi-site-sync-plan.md` Part 7. Design the cloud side for many bakeries from the start: a bakery id on every synced record, no bakery able to read another's data, and per-bakery backups and export.
- One server per outlet (R74, Part 3). The standby must stop two servers billing at once in the same outlet, or bill numbers will clash: the old server stays read-only until it has caught up from the new one.
- Keep the counter app able to bill with no internet. Anything that needs the cloud must fail with a clear message, as R71 and R73 already do.
- Do not start a rewrite. Do not add a framework to the counter app.
