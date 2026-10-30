---
title: Go-live & Handover
subtitle: Readiness, cut-over, acceptance and sign-off
doc_id: CG-GLH
audience: Client owner, implementation team, support
status: To be completed with the client
---
# 1. Project details

Fill in this page with the client before go-live.

| Item | Details |
|---|---|
| Client (bakery) | |
| Legal name and GSTIN | |
| Outlet address(es) | |
| Client owner / decision maker | |
| Client contact for day-to-day issues | |
| Implementation lead (Cake Guru) | |
| Support contact (Cake Guru) | |
| Agreement / order form reference | |
| Planned go-live date | |
| Software version | {{version}} |

## 1.1 Scope delivered

Tick what is included for this client.

| Module | Included | Notes |
|---|---|---|
| Counter sales, future orders, quotes, deposits | [ ] | |
| Custom cake builder with photos | [ ] | |
| Bundles and departmental production | [ ] | |
| Order rules: closures, seasons, notice, cut-off | [ ] | |
| UPI payment links | [ ] | |
| Razorpay online payment | [ ] | |
| WhatsApp notifications | [ ] | |
| Wholesale: accounts, menus, standing orders, invoices, statements | [ ] | |
| Wholesale customer portal | [ ] | |
| Online shop | [ ] | |
| Staff roles, PIN sign-in, time clock | [ ] | |
| Dashboard for owner and managers (password + one-time codes) | [ ] | |
| Reports, multi-rate GST, GSTR-1, cash drawer, scheduled reports | [ ] | |
| Start / End of Day with maker-checker, late sales | [ ] | |
| Stock, expiry batches, wastage | [ ] | |
| Inventory: materials, recipes, suppliers, purchases, POs, transfers | [ ] | |
| Sales returns, NC items, tips, waive-off, expenses, feedback, KOT times | [ ] | |
| Online platforms (manual entry), wallet, gift cards, offers, e-invoice JSON | [ ] | |
| Several outlets, central kitchen, indents | [ ] | Number of outlets: |
| Installable Android apps (staff, shop, portal) | [ ] | Play Store listing: [ ] |
| Trusted devices and nightly backups | [ ] | |
| Customisations (describe) | [ ] | |

## 1.2 Environment

| Item | Details |
|---|---|
| Hosting | [ ] Shop PC + Cloudflare Tunnel [ ] Cloud server [ ] Platform |
| Server / PC name and location | |
| Local address for shop devices | `http://___.___.___.___:3000` |
| Public web address | `https://` |
| Domain registrar and renewal date | |
| DNS / Cloudflare account owner | Client |
| Backup folder (offsite copy) | |
| Uptime monitor | |
| Time zone | Asia/Kolkata |

> Passwords, tunnel tokens and recovery codes are **never** written in this document. Hand them over in a password manager or a sealed note, and the client changes them after handover.

# 2. Go-live plan

## 2.1 Timeline

| When | Activity | Owner | Done |
|---|---|---|---|
| 2 weeks before | Agree scope, go-live date and hosting route; client creates domain and Cloudflare / server accounts | Client + Cake Guru | [ ] |
| 2 weeks before | Install the server; set start-up, HTTPS and backups | Cake Guru | [ ] |
| 10 days before | Collect master data: products, prices, cakes, bundles, customers, wholesale accounts, staff | Client | [ ] |
| 1 week before | Load master data; configure settings (Admin Guide chapter 2) | Cake Guru | [ ] |
| 1 week before | Train staff (section 4); hand out PINs | Cake Guru | [ ] |
| 3 days before | User acceptance testing (section 5) on real devices | Client | [ ] |
| 1 day before | Fix issues found; final data check; take a backup | Cake Guru | [ ] |
| Go-live day | Cut-over (section 3) | Both | [ ] |
| First 2 weeks | Hypercare (section 6) | Cake Guru | [ ] |
| 30 days after | Review meeting and final sign-off | Both | [ ] |

## 2.2 Readiness checklist

All items must be ticked before cut-over.

| # | Check | Done |
|---|---|---|
| 1 | Server starts automatically after a restart (tested by restarting it) | [ ] |
| 2 | Server never sleeps; it has a fixed local address | [ ] |
| 3 | Every till, tablet and phone opens the app | [ ] |
| 4 | Printers print receipts, deco tickets and Z reports correctly | [ ] |
| 5 | Demo data removed or a clean database in use | [ ] |
| 6 | Demo PINs removed; every staff member has their own PIN and the right roles | [ ] |
| 7 | Bakery details, GSTIN, state code, GST rates and HSN codes, and receipt footer correct on a printed receipt | [ ] |
| 8 | Products, prices, shelf lives and opening stock checked by the client (at each outlet) | [ ] |
| 9 | Order rules: closed days, closed dates, cut-off, notice, seasons | [ ] |
| 10 | UPI ID tested with a real ₹1 payment | [ ] |
| 11 | Public web address set; shop, portal and payment pages open on mobile data over HTTPS | [ ] |
| 12 | Staff sign-in is **refused** from outside the shop on an unknown device | [ ] |
| 13 | Owner's phone set up as a trusted device (POS), and owner signs in to the dashboard with one-time codes on | [ ] |
| 14 | Backup taken, downloaded, and the offsite copy appears | [ ] |
| 15 | Report email sends (if used) | [ ] |
| 16 | Uptime monitor alerting the owner (if online) | [ ] |
| 17 | End of Day settings: roll-over time, maker-checker, waste reasons | [ ] |
| 18 | Razorpay live keys and webhook set; a real ₹1 online payment confirms the order (if used) | [ ] |
| 19 | WhatsApp templates approved; a test message arrives (if used) | [ ] |
| 20 | Outlets, devices' outlets, staff home outlets, dispatch slots and par stock set (if several outlets) | [ ] |

# 3. Cut-over

## 3.1 Steps on go-live day

| Step | Action | Time | Done |
|---|---|---|---|
| 1 | Take a backup (**Settings → Security & backups → Back up now**) | | [ ] |
| 2 | Enter opening stock counts | | [ ] |
| 3 | Enter open future orders from the old system or paper diary, with deposits already paid | | [ ] |
| 4 | Enter wholesale opening balances as credits or invoices | | [ ] |
| 5 | **Start of Day**: opening float and this morning's bake | | [ ] |
| 6 | First real sale; check the receipt | | [ ] |
| 7 | Switch on the online shop and share its link (if included) | | [ ] |
| 8 | At closing: Count & close, check the Z report against the cash | | [ ] |
| 9 | Confirm the nightly backup ran the next morning | | [ ] |

## 3.2 Roll-back plan

If a problem stops the shop from trading and cannot be fixed within **30 minutes**:

1. Go back to the previous method (old system or paper order book and cash book) for the rest of the day.
2. Write down every sale and order taken while on the fallback.
3. Cake Guru support fixes the problem, restoring the last good backup if needed.
4. Enter the fallback sales and orders in Cake Guru and resume.

Decision maker for roll-back: ____________________

# 4. Training record

| Session | Topics (User / Admin Guide) | Attendees | Date | Trainer |
|---|---|---|---|---|
| Counter staff | Sign-in, clock, walk-in sale, future order, custom cake, bundles, payment links, hand-over, printing, drawer | | | |
| Decorators and bakers | Production, departments, layer report, deco tickets | | | |
| Wholesale staff | Wholesale orders, standing orders, lock time, delivery, invoices, payments, statements | | | |
| Managers | Approvals, cancellations and refunds, reports, GST, time sheets, products | | | |
| Owner / admin | Settings, staff, trusted devices, backups and restore, portal invites, online shop | | | |

# 5. User acceptance testing

The client runs each test on their own devices and marks it Pass or Fail. Any failure is logged in section 5.2.

## 5.1 Test cases

| # | Test | Expected result | Pass / Fail |
|---|---|---|---|
| 1 | Sign in with a Biller PIN; try Settings | Settings hidden; manager approval offered for restricted actions | |
| 2 | Walk-in sale paid partly cash, partly UPI | Change shown; receipt prints with GSTIN and tax | |
| 3 | Future order with deposit below the confirm level | Saved as a quote; not on Production | |
| 4 | Pay the rest of the quote | Becomes an order; appears on Production | |
| 5 | Order for a closed day | Refused; manager can approve with a reason | |
| 6 | Two-tier custom cake with photo | Price correct; deco ticket shows layers and photo | |
| 7 | Cupcake bundle with two flavours | Rules enforced; packing slip lists items | |
| 8 | Payment link opened on a customer's phone | Amount, UPI button and QR shown; **Mark paid** confirms the order | |
| 9 | Ready → Hand over with balance | Balance collected; loyalty points added | |
| 10 | Cancel a cash-paid order | Manager needed; refund comes out of the drawer | |
| 11 | Drawer: open, paid out, Count & close | Z report shows correct expected cash and over/short | |
| 12 | Online shop order on mobile data | Arrives as an online quote; Today shows the banner | |
| 13 | Wholesale standing order after the lock time | Change needs a manager | |
| 14 | Mark delivered and receive payment | Invoice created and paid; statement correct | |
| 15 | Portal: invite a contact, log in, place an order | Menu prices shown; order appears in Wholesale | |
| 16 | Sales summary and GST report for a day | Totals match the receipts and Z report | |
| 17 | Clock in, break, clock out | Hours correct in Time sheets | |
| 18 | Staff sign-in from an unknown device outside the shop | Device setup screen shown, no PIN pad | |
| 19 | Back up now and download | File downloads; listed in Settings | |
| 20 | Restore the backup on a spare computer | Orders and photos present | |
| 21 | Try to sell before Start of Day | Refused until the day is started | |
| 22 | End of Day: prepare as a Biller, approve as a different manager | Close blocked until orders, drawer, UPI/card and leftovers are done; same person can't approve | |
| 23 | Sell after the close | Recorded as a late sale; shown separately on the End of Day report and at the next Start of Day | |
| 24 | Sale of items at 5 % and 18 % GST to a customer with a GSTIN | Receipt splits the tax by rate; GSTR-1 lists it under B2B with the HSN codes | |
| 25 | Bake a product with a shelf life; sell; waste what's expiring at End of Day | Oldest batch sold first; Expiry and Wastage reports correct | |
| 26 | Pay a payment link with **Pay online** (Razorpay) | Order confirms itself without **Mark paid**; payment shown as online | |
| 27 | Customer who opted in places an order and it is marked ready | WhatsApp confirmation and ready messages arrive; listed on the order | |
| 28 | Shop raises an indent; kitchen dispatches; shop receives | Stock moves from kitchen to shop; shortfall shown on the indent | |
| 29 | Install the shop and staff apps on an Android phone | Apps open from the home screen; offline page shown without a connection | |
| 30 | Owner signs in to `/dashboard` on mobile data with password and one-time code | Home shows every outlet's day, sales and alerts | |
| 31 | A Biller tries to sign in to the dashboard | Refused: POS only | |
| 32 | Kitchen device opens the POS | Opens on Production; no till screens | |
| 33 | A Biller applies the STAFF discount | Asks for the staff mobile; 10 % off; mobile on the Discounts & dues report | |
| 34 | A Biller saves a due bill with part payment, then collects the rest from Orders → Dues | Name and mobile required; bill leaves Dues once paid | |
| 35 | A Biller makes a complimentary bill | Needs a reason and a manager's PIN; ₹0 bill, stock goes down | |
| 36 | A Biller takes a cake order with two flavours, a per-kg option, delivery, recipient and a 25 % advance | Prices match the flavour list; it shows as Waiting on the Cake kitchen screen at once | |
| 37 | A chef presses I'll make this (or a manager assigns a chef) | The card shows the chef's name; another chef can't take it | |
| 38 | Kitchen user signs in and marks it prepared | Sees only Cake kitchen; no prices, phone or address; order becomes Ready | |
| 39 | Dispatcher delivers it and collects the balance | Order fulfilled; payment recorded | |
| 40 | Manager modifies a cake order before it is prepared | Price recalculated; payments kept; change noted on the order | |
| 41 | Owner sets up an ice-cream counter and a pizza counter in Settings → Live kitchen | A category can't be ticked at both | |
| 42 | A Biller sells a pastry, an ice cream and a pizza | One bill with all three; one KOT for each counter, without the pastry or prices | |
| 43 | Check the bill number | Looks like 26-27/GN/10/0001 with your outlet code; the next bill is 0002 | |
| 44 | Open table T4, send two rounds, then bill it | A KOT per round with new items only; one bill for the table | |
| 45 | Cancel a sent item on a table | Needs a manager's PIN; the counter gets a CANCEL KOT | |
| 46 | Print a bill, then print it again | The bill matches the old format (company name, FSSAI, GST split, Amount Due); the second copy says Duplicate Copy | |
| 47 | Sell items whose total has paise | Amount Due is rounded to the rupee and the round-off is shown | |
| 48 | Sell 375 g of a sweet sold by weight | The till asks for the weight; cart and bill show 0.375 kg and the price per kg | |
| 49 | Type a short code (e.g. 101) on the till and press Enter | The item is added and the box clears; an unknown code says so | |
| 50 | Cancel an order | The app asks for a reason; Reports → Cancelled bills shows it with who and when | |
| 51 | Open Reports → Orders master, set Sub-totals by Order type, untick a column, tick min / max / average, then Excel | Sub-total and min / max / average rows appear; the Excel file has the same columns and rows | |
| 52 | Run Executive summary and POS collection for today | Totals match the day's bills; tax is split per rate | |
| 53 | Sign in on the till as the admin and try to bill | The till says admins don't record sales; a manager's PIN doesn't change that | |
| 54 | As a Biller, cancel a bill | The app asks for a manager's PIN; the Biller's own PIN is refused | |
| 55 | Staff → Edit a Biller → Rights: tick *Cancel bills and refund*, Save, then cancel as that Biller | No PIN asked; History shows the change and who made it | |
| 56 | Create a flat ₹ discount code and apply it to a bill | The bill shows the flat amount off | |

## 5.2 Issues log

| # | Found by / date | Description | Severity (Critical / Major / Minor) | Resolution | Closed |
|---|---|---|---|---|---|
| 1 | | | | | |
| 2 | | | | | |
| 3 | | | | | |
| 4 | | | | | |

Go-live may proceed with Minor issues open if both parties agree; Critical and Major issues must be closed.

# 6. Support after go-live

## 6.1 Hypercare (first 2 weeks)

- Daily check-in with the shop for the first week.
- Faster response to all issues (see 6.2).
- Daily check that backups ran and the online shop is up.

## 6.2 Support levels

The final terms are in the support agreement; these are the defaults.

| Severity | Example | First response | Target fix / workaround |
|---|---|---|---|
| Critical | Till cannot sell; server down; data lost | 1 hour (business hours) | Same day |
| Major | Online shop or payment links down; printing fails | 4 business hours | 2 business days |
| Minor | A report label is wrong; a how-to question | 1 business day | Next release |

| Item | Details |
|---|---|
| Support hours | |
| Phone / WhatsApp | |
| Email | |
| How to report | What happened, when, which screen, a screenshot, and the order number |

## 6.3 Client responsibilities

- Keep the server switched on, connected and its operating system updated (shop PC hosting).
- Pay the domain renewal and any hosting fees on time.
- Check weekly that backups are recent and the offsite copy works.
- Remove staff who leave and devices that are lost.
- Keep PINs and passwords private.

# 7. Handover

## 7.1 Items handed over

| # | Item | Format / where | Received |
|---|---|---|---|
| 1 | User Guide (CG-USR) | PDF | [ ] |
| 2 | Administrator Guide (CG-ADM) | PDF | [ ] |
| 3 | Software Design Document (CG-SDD) | PDF | [ ] |
| 4 | Deployment guide (`docs/DEPLOY.md`), Android and WhatsApp guides (`docs/ANDROID.md`, `docs/WHATSAPP.md`) | File | [ ] |
| 5 | Admin (Owner) PIN, changed by the client in person | In person | [ ] |
| 6 | Domain, Cloudflare / hosting accounts in the client's name | Client's email | [ ] |
| 7 | Tunnel token or server access (if the client holds it) | Password manager | [ ] |
| 7a | Razorpay, Meta (WhatsApp) and Google Play accounts in the client's name; Android signing key kept safe | Client's email / password manager | [ ] |
| 8 | Location of backups and offsite copy | Section 1.2 | [ ] |
| 9 | First backup file, downloaded by the client | File | [ ] |
| 10 | Support contacts and escalation | Section 6 | [ ] |
| 11 | Licence / subscription agreement and invoice | Signed copy | [ ] |
| 12 | Third-party software notices | File | [ ] |

## 7.2 Known limitations accepted by the client

- Payments made to the bakery's own UPI ID are confirmed by staff with **Mark paid** after checking the bank; only Razorpay payments confirm themselves.
- Printing uses the browser's print dialog; no direct cash-drawer or scanner drivers.
- Staff devices must reach the server; the installed apps cannot sell without it.
- All outlets share one server; outlets away from it need a working internet connection to sell.
- WhatsApp messages are sent only with approved templates and only to customers who opted in.
- If hosted on the shop PC, the online shop is unavailable whenever that PC is off.
- Swiggy / Zomato orders are entered by hand; e-invoice IRNs are generated on the government portal and typed back in.

Additional notes: ______________________________________________

# 8. Acceptance and sign-off

## 8.1 Go-live approval

By signing, both parties confirm the readiness checklist (2.2) is complete, user acceptance testing (5) has passed with no open Critical or Major issues, and the shop may start trading on Cake Guru POS.

{{signoff: Client owner; Client manager; Implementation lead (Cake Guru)}}

## 8.2 Final handover

By signing, the client confirms the items in section 7.1 were received, staff were trained (section 4), and the system is accepted. The warranty and support terms in the agreement start on the date below.

{{signoff: Client owner; Cake Guru representative}}
