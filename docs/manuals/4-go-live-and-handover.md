---
title: Go-live & Handover
subtitle: Readiness, cut-over, acceptance and sign-off
doc_id: BW-GLH
audience: Client owner, implementation team, support
status: To be completed with the client
---
# 1. Project details

Fill in this page with the client before go-live.

| Item | Details |
|---|---|
| Client (bakery) | |
| Legal name and GSTIN | |
| Outlet and kitchen address(es) | |
| Client owner / decision maker | |
| Client contact for day-to-day issues | |
| Implementation lead (BakeWise) | |
| Support contact (BakeWise) | |
| Agreement / order form reference | |
| Planned go-live date | |
| Software version | {{version}} |

## 1.1 Scope delivered

Tick what is included for this client.

| Module | Included | Notes |
|---|---|---|
| Counter billing: biller sends an estimate, cashier collects and makes the tax invoice | [ ] | |
| Held bills, discount codes (supervisor), due and complimentary bills | [ ] | |
| Items with sizes (variations), add-ons and food type; menu upload from Excel | [ ] | |
| Live kitchen: KOT per section, accept and finish | [ ] | Sections: |
| Custom cake orders: advance at the cashier, icing-team board, finished photo, settlement | [ ] | |
| Future orders, quotes, order rules, UPI payment links | [ ] | |
| Razorpay online payment | [ ] | |
| WhatsApp notifications | [ ] | |
| Dine-in tables | [ ] | Feature switch |
| Bundles and departments | [ ] | Feature switch |
| Time clock | [ ] | Feature switch |
| Pax, waiter, tip and online platform details | [ ] | Feature switch, off by default |
| Central kitchen: shop indents, bake list with sponges, finished goods, dispatch, receiving | [ ] | Number of outlets: |
| Stores & purchasing: raw materials, suppliers, POs with approval limit, receiving, month-end audit | [ ] | Approval limit: ₹ |
| Wholesale: accounts, menus, standing orders, invoices, statements, portal | [ ] | |
| Online shop | [ ] | |
| Dashboard for owner and back office (password + one-time codes); due bills; rush-hour cashiers | [ ] | |
| Reports, multi-rate GST, GSTR-1, X / Z, scheduled reports, exports on every table | [ ] | |
| Start / End of Day with maker-checker, late sales, day-end stock count | [ ] | |
| Finance workspace (department PINs: bills, payments, salaries, expenses, budgets, collections) | [ ] | |
| Trusted devices and nightly backups | [ ] | |
| Several sites on the BakeWise cloud: sites keep billing offline, head-office sign-in at /cloud, one-bakery export and restore, BakeWise invoices to each bakery | [ ] | Built, needs an approved cloud account. Sites: |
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

> Passwords, PINs, tunnel tokens and recovery codes are **never** written in this document. Hand them over in a password manager or a sealed note, and the client changes them after handover.

# 2. Go-live plan

## 2.1 Timeline

| When | Activity | Owner | Done |
|---|---|---|---|
| 2 weeks before | Agree scope, go-live date and hosting; client creates domain and Cloudflare / server accounts | Client + BakeWise | [ ] |
| 2 weeks before | Install the server; set start-up, HTTPS and backups | BakeWise | [ ] |
| 10 days before | Collect master data: menu with sizes and add-ons, cake flavours with eggless rates, outlets, staff and their roles, raw materials and suppliers, wholesale accounts | Client | [ ] |
| 1 week before | Load master data (menu and raw materials can be uploaded from Excel); configure settings and features (Administrator Guide chapters 2–3) | BakeWise | [ ] |
| 1 week before | Train staff by role (section 4); each person sets their own PIN | BakeWise | [ ] |
| 3 days before | User acceptance testing (section 5) on real devices | Client | [ ] |
| 1 day before | Fix issues found; final data check; take a backup | BakeWise | [ ] |
| Go-live day | Cut-over (section 3) | Both | [ ] |
| First 2 weeks | Hypercare (section 6) | BakeWise | [ ] |
| 30 days after | Review meeting and final sign-off | Both | [ ] |

## 2.2 Readiness checklist

All items must be ticked before cut-over.

| # | Check | Done |
|---|---|---|
| 1 | Server starts automatically after a restart (tested by restarting it) | [ ] |
| 2 | Server never sleeps; it has a fixed local address | [ ] |
| 3 | Every till, tablet, kitchen screen and phone opens the app | [ ] |
| 4 | Printers print estimates, invoices, advance slips, KOTs, cake order sheets and Z reports correctly | [ ] |
| 5 | A clean installation: no sample data. The first owner is set up with their own PIN and password. On an installation made before 1 December 2026, sample data is removed | [ ] |
| 6 | No sample staff; every person has their own PIN that is not easy to guess and the right role (biller, cashier, supervisor, icing team, live kitchen, rider) | [ ] |
| 7 | Back-office sign-ins set for owner, finance, production and purchase managers, with one-time codes on | [ ] |
| 8 | Each outlet has a cashier, or its one person has both Biller and Cashier roles | [ ] |
| 9 | Bakery details, GSTIN, FSSAI, state code, GST rates and HSN codes correct on a printed invoice | [ ] |
| 10 | Menu, sizes, add-ons, prices and opening stock checked by the client (at each outlet) | [ ] |
| 11 | Cake flavours with egg and eggless rates, add-ons and album checked | [ ] |
| 12 | Live-kitchen sections and their categories set; KOT printing tested | [ ] |
| 13 | Features for this bakery set (tables, bundles, time clock, pax / tip / online button) | [ ] |
| 14 | Discount codes created; only supervisors can apply them | [ ] |
| 15 | Order rules: closed days, closed dates, cut-off, notice, seasons | [ ] |
| 16 | Outlets with short codes, dispatch slots and par stock set (if several outlets) | [ ] |
| 17 | Raw materials, suppliers (confirmed by the owner) and the approval limit set (if stores is used) | [ ] |
| 18 | UPI ID tested with a real ₹1 payment | [ ] |
| 19 | Public web address set; shop, portal and payment pages open on mobile data over HTTPS | [ ] |
| 20 | Staff sign-in is **refused** from outside the shop on an unknown device | [ ] |
| 21 | Backup taken, downloaded, and the offsite copy appears | [ ] |
| 22 | End of Day settings: roll-over time, maker-checker, waste reasons | [ ] |
| 23 | Razorpay live keys and webhook set; a real ₹1 online payment confirms the order (if used) | [ ] |
| 24 | WhatsApp templates approved; a test message arrives (if used) | [ ] |
| 25 | Finance workspace (if used): switched on, start month chosen, department PINs set by the owner, its fixed shop list checked to fit, and budgets approved | [ ] |
| 26 | The bakery's name shows on bills, the installed shop and wholesale apps, and the finance screens | [ ] |

# 3. Cut-over

## 3.1 Steps on go-live day

| Step | Action | Time | Done |
|---|---|---|---|
| 1 | Take a backup (**Settings → Security & backups → Back up now**) | | [ ] |
| 2 | Enter opening stock counts at each outlet and the kitchen | | [ ] |
| 3 | Enter open cake and future orders from the old system or paper diary, with advances already paid | | [ ] |
| 4 | Enter wholesale opening balances as credits or invoices | | [ ] |
| 5 | **Start of Day** by the cashier: opening float | | [ ] |
| 6 | First real bill: biller sends it, cashier collects; check the invoice | | [ ] |
| 7 | Switch on the online shop and share its link (if included) | | [ ] |
| 8 | At closing: Count & close, day-end stock count, End of Day, approval by finance or the owner | | [ ] |
| 9 | Confirm the nightly backup ran the next morning | | [ ] |

## 3.2 Roll-back plan

If a problem stops the shop from trading and cannot be fixed within **30 minutes**:

1. Go back to the previous method (old system or paper order book and cash book) for the rest of the day.
2. Write down every sale and order taken while on the fallback.
3. BakeWise support fixes the problem, restoring the last good backup if needed.
4. Enter the fallback sales and orders in BakeWise and resume.

Decision maker for roll-back: ____________________

# 4. Training record

| Session | Topics (User / Admin Guide) | Attendees | Date | Trainer |
|---|---|---|---|---|
| Billers | Sign-in, building a bill, sizes and add-ons, hold, send to cashier, tables, cake order, settlement, my business | | | |
| Cashiers | Start of Day, collecting estimates, advances, due and complimentary bills, return or void, money to give back, X / Z, cashier reports | | | |
| Supervisors | PIN approvals, discount codes, cancellations, indents and receiving, waste, day-end stock count, Kitchen reports | | | |
| Icing team | Cake kitchen board, choosing the chef, start, photo, prepared, order sheets, Kitchen reports | | | |
| Live kitchen | KOTs screen: accept, finished, seen; KOT reports | | | |
| Riders | Dispatch, collecting the balance | | | |
| Production manager | Bake list, sponges, finished goods, dispatch, material indents | | | |
| Purchase manager | Raw materials, suppliers, purchase orders, receiving, urgent no-PO, Excel upload, month-end audit | | | |
| Finance | Due bills, rush-hour cashiers, day-close approval, refunds, reports, finance workspace | | | |
| Owner / admin | Settings, features, menu and upload, staff and roles, devices, approvals, backups and restore, reports | | | |

# 5. User acceptance testing

The client runs each test on their own devices and marks it Pass or Fail. Any failure is logged in section 5.2.

## 5.1 Test cases

| # | Test | Expected result | Pass / Fail |
|---|---|---|---|
| 1 | Sign in with a Biller PIN | Biller screens only; no Settings, no money buttons | |
| 2 | Biller builds a bill and presses **Send to cashier** | An estimate slip prints, marked *Not a tax invoice*; no money recorded | |
| 3 | Cashier collects the estimate, part cash and part UPI | Change shown; tax invoice prints with bill number, GSTIN, GST split and PAID seal | |
| 4 | Check the bill number | Looks like 26-27/GN/10/0001 with your outlet code; the next bill is 0002 | |
| 5 | Cashier returns an estimate to the biller with a reason | It waits in the biller's held bills with the same number | |
| 6 | Cashier voids an estimate with a reason | No PIN asked; it shows in *Estimates not billed*; stock is released | |
| 7 | Hold a bill, resume it on another till of the same shop | Same items; no number, payment or stock change while held | |
| 8 | Delete a held bill | A reason is required and recorded | |
| 9 | Biller picks a discount code | A supervisor's PIN is asked when the bill is sent; the biller's own PIN is refused | |
| 10 | Biller makes a due bill | Name and mobile required; cashier presses **Accept due bill** and takes no money | |
| 11 | Finance settles that due bill in the dashboard (part, then full) | Bill leaves Due bills once paid; the money is not in the cashier's drawer | |
| 12 | Biller makes a complimentary bill | Reason and supervisor's PIN; cashier accepts; ₹0 bill, stock goes down | |
| 13 | Sell a pizza with a size and an add-on | Pop-up asks for the size; bill and KOT read *Margherita pizza (Large)* + *Extra cheese* | |
| 14 | Sell a pastry, an ice cream and a pizza on one bill | One invoice; one KOT per section, without the pastry or prices, made only after the cashier collects | |
| 15 | Live kitchen accepts and finishes a KOT | Finished is refused before Accept; no undo; the biller sees the state with no buttons | |
| 16 | Sell 375 g of a sweet sold by weight | The till asks for the weight; bill shows 0.375 kg and the price per kg | |
| 17 | Type a short code (e.g. 101) and press Enter | The item is added and the box clears | |
| 18 | Biller takes a cake order with two flavours (one eggless), a per-kg add-on, delivery and a recipient | Name and mobile required; prices match the egg and eggless rates; advance slip prints; kitchen deadline is 1 hour before delivery | |
| 19 | Check the Cake kitchen before the advance is paid | The cake is not there | |
| 20 | Cashier collects a 25 % advance | Advance receipt prints (not a tax invoice, no bill number); the cake appears under Today's or Future order | |
| 21 | Try to place a cake with a smaller advance | Asks to save as quote, or a supervisor confirms with their PIN (recorded) | |
| 22 | Icing team chooses the chef and starts the cake, then tries Mark prepared without a photo | Refused until a photo is added; the photo then shows on the order for the shop | |
| 23 | A cake passes its kitchen deadline | It shows under Delayed and in the Delayed cakes report | |
| 24 | Biller settles the cake with a higher final weight and an extra add-on | Booked rate kept; add-on at today's price; final bill goes to the cashier | |
| 25 | Cashier collects the balance | Tax invoice made; pickup handed over | |
| 26 | Settle a cake whose advance is more than the final bill | It shows under Money to give back; the cashier pays the difference and it is recorded | |
| 27 | Rider delivers a cake and collects the balance | Order fulfilled; payment recorded | |
| 28 | Cancel a paid cake before and after the kitchen starts | Before: full advance refunded. After: supervisor decides the amount with a reason; cashier pays it out | |
| 29 | Cancel a paid bill the kitchen already has | Supervisor PIN; asks whether the kitchen made it; cancel KOT sent | |
| 30 | Open table T4, send two rounds, then bill it (if tables are on) | A KOT per round with new items only; one bill at the cashier | |
| 31 | Biller's Today screen | *My business* shows today and this month for that biller only | |
| 32 | Supervisor sends an indent before the cut-off | It reaches the kitchen; a draft does not count | |
| 33 | Production manager opens the Bake list | One column per shop that sent an indent, wholesale added, total to bake; missing shops named; sponges table by flavour and size | |
| 34 | Production manager adds baked stock and dispatches with one item short | Kitchen stock goes down; the shop sees it on its way | |
| 35 | Supervisor receives and counts it | Shop stock goes up; the difference stays on the indent | |
| 36 | Raise a PO below and one above the approval limit | Below: approved by itself. Above: waits for the owner, who approves or rejects | |
| 37 | Receive an approved supplier's goods with no PO | Saved as *Urgent, no PO* with a reason; finance can't pay it until the owner reviews it | |
| 38 | Upload raw materials from Excel with one bad row | Nothing saves until the file is fixed and the preview confirmed | |
| 39 | Upload the menu from Excel (one new item, one changed price) | Preview, then confirm; nothing deleted, stock unchanged | |
| 40 | Month-end audit: count without seeing the system stock, submit, owner approves | Differences shown; stock corrected; the month locks against backdated bills | |
| 41 | Purchase manager tries to open the Bake list | Not available to that role | |
| 42 | Owner tries to change something in the production module | View only, except purchasing decisions | |
| 43 | Owner signs in to the POS and tries to bill | The till says admins don't record sales | |
| 44 | A Biller tries to sign in to the dashboard | Refused: POS only | |
| 45 | Finance makes a biller a rush-hour cashier, then takes it back | The biller can collect while it lasts; both changes are recorded | |
| 46 | Try to sell before Start of Day | Refused until the cashier starts the day | |
| 47 | End of Day with an estimate waiting, a held bill and no stock count | Each one blocks the close until done | |
| 48 | Prepare End of Day, approve as the same person, then as finance | Same person refused (maker-checker); finance or the owner approves | |
| 49 | Sell after the close | Recorded as a late sale; shown separately on the End of Day report | |
| 50 | Drawer: open, paid out, cash advance, Count & close | Z report shows sales and advances apart, expected cash and over / short | |
| 51 | Sale of items at 5 % and 18 % GST to a customer with a GSTIN | Invoice splits tax by rate; GSTR-1 lists it under B2B with HSN codes | |
| 52 | Any table with more than ten rows: filter, sort, Export CSV | Paging shows; the CSV has every filtered row in the sorted order | |
| 53 | Cashier opens Reports | Only their shop's due bills, payments, day collection and drawer history | |
| 54 | Payment link opened on a customer's phone | Amount, UPI button and QR shown; **Mark paid** confirms the order | |
| 55 | Online shop order on mobile data (if used) | Arrives as an online quote | |
| 56 | Wholesale order after the lock time; mark delivered; receive payment | Change needs a manager; invoice created and paid; statement correct | |
| 57 | Staff sign-in from an unknown device outside the shop | Device setup screen shown, no PIN pad | |
| 58 | Back up now and download; restore on a spare computer | File downloads; orders and photos present after restore | |
| 59 | Finance workspace: cashier submits a day's collection, finance accepts it (if used) | It enters the totals only after acceptance; rejection needs a reason | |
| 60 | On the new installation before staff are added: try to open the set-up screen from another device, and try an easy PIN on the server computer (if a spare clean copy is available) | The other device can't set it up; the easy PIN is refused | |
| 61 | Finance workspace: Purchase marks a supplier **Paid at once** and saves a bill (if used) | The bill and its full payment are both recorded; the owner still reviews the bill | |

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
| Critical | Till cannot bill or collect; server down; data lost | 1 hour (business hours) | Same day |
| Major | KOTs or invoices don't print; payment links down; kitchen board not updating | 4 business hours | 2 business days |
| Minor | A report label is wrong; a how-to question | 1 business day | Next release |

| Item | Details |
|---|---|
| Support hours | |
| Phone / WhatsApp | |
| Email | |
| How to report | What happened, when, which screen and role, a screenshot, and the bill or order number |

## 6.3 Client responsibilities

- Keep the server switched on, connected and its operating system updated (shop PC hosting).
- Pay the domain renewal and any hosting fees on time.
- Check weekly that backups are recent and the offsite copy works.
- Make staff who leave inactive and remove devices that are lost.
- Keep PINs and passwords private; never write them in documents or chats.

# 7. Handover

## 7.1 Items handed over

| # | Item | Format / where | Received |
|---|---|---|---|
| 1 | User Guide (BW-USR) | PDF | [ ] |
| 2 | Administrator Guide (BW-ADM) | PDF | [ ] |
| 3 | Software Design Document (BW-SDD) | PDF | [ ] |
| 4 | Business rules (`docs/business-rules.md`), deployment, Android and WhatsApp guides | File | [ ] |
| 5 | Owner's dashboard sign-in, password changed by the client in person | In person | [ ] |
| 6 | Domain, Cloudflare / hosting accounts in the client's name | Client's email | [ ] |
| 7 | Tunnel token or server access (if the client holds it) | Password manager | [ ] |
| 8 | Razorpay, Meta (WhatsApp) and Google Play accounts in the client's name; Android signing key kept safe | Client's email / password manager | [ ] |
| 9 | Location of backups and offsite copy | Section 1.2 | [ ] |
| 10 | First backup file, downloaded by the client | File | [ ] |
| 11 | Support contacts and escalation | Section 6 | [ ] |
| 12 | Licence / subscription agreement and invoice | Signed copy | [ ] |
| 13 | Third-party software notices | File | [ ] |

## 7.2 Known limitations accepted by the client

- Payments made to the bakery's own UPI ID are confirmed by staff with **Mark paid** after checking the bank; only Razorpay payments confirm themselves.
- Printing uses the browser's print dialog, or a kitchen section's network printer; no cash-drawer or scanner drivers.
- Staff devices must reach the server; the installed apps cannot sell without it.
- Until the bakery is on the BakeWise cloud, all outlets share one server and outlets away from it need a working internet connection. Site servers and the cloud are built and tested but need a cloud provider account the owner approves. On the cloud, only sales go up for now (stock, cake orders and menu from head office are later stages), and a record a shop deletes after a bakery export is not deleted again by a restore.
- Items with sizes and add-ons are on the till only for now, not in the online shop, wholesale, bundles or indents.
- Labels are not included; decided per client.
- A bakery can't yet set its own logo or colours.
- If the finance workspace is included, note these limits. The finance workspace's shop list and its department sign-ins (including one cashier each for two shops, and a central store) are still fixed in the program. A bakery can't change them yet, so check that they fit before offering the workspace. A detailed item-by-item budget can't be loaded from a file, and without it expense bills can't be bulk uploaded.
- WhatsApp messages are sent only with approved templates and only to customers who opted in.
- If hosted on the shop PC, the online shop is unavailable whenever that PC is off.
- Swiggy / Zomato orders are entered by hand; e-invoice IRNs are generated on the government portal and typed back in.

Additional notes: ______________________________________________

# 8. Acceptance and sign-off

## 8.1 Go-live approval

By signing, both parties confirm the readiness checklist (2.2) is complete, user acceptance testing (5) has passed with no open Critical or Major issues, and the shop may start trading on BakeWise POS.

{{signoff: Client owner; Client manager; Implementation lead (BakeWise)}}

## 8.2 Final handover

By signing, the client confirms the items in section 7.1 were received, staff were trained (section 4), and the system is accepted. The warranty and support terms in the agreement start on the date below.

{{signoff: Client owner; BakeWise representative}}
