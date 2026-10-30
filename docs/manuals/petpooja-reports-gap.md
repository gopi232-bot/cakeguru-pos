---
title: Petpooja reports gap
subtitle: Every Petpooja report, and what Cake Guru must build to match it
doc_id: CG-RPT-GAP
audience: Prepared for Cake Guru management
layout: report
---

Read from the Cake Guru Petpooja account (Gandhi Nagar Shop) on 27 Oct 2026, read-only. Petpooja has **89 sales reports** in 7 groups, an **Executive Sales Summary**, a **POS Collection Report**, **20 inventory reports**, **report e-mails**, and a paid chart builder (Dynamic Reports, not switched on). Cake Guru had **13 report types** then.

> **Update, 28 Oct 2026:** all five steps below are built. Cake Guru now has **about 95 reports** in 9 groups (Sales, Items, Tax, Customers & dues, Control, Staff & kitchen, Stock, Inventory, Online & wallet). Two rows stay **Partial**: aggregator-funded discounts and area-wise item prices. Swiggy / Zomato orders and e-invoice IRNs are entered by hand (no live API).

Status: **Have** = Cake Guru already shows it. **Partial** = some of it is there. **Missing** = to build. **Needs data** = Cake Guru doesn't record what the report needs yet.

# 1. Features every Petpooja report has

| Feature | Petpooja | Cake Guru today | To do |
|---|---|---|---|
| Date range with quick picks (Today, Yesterday, Last 7/30 days, This/Last month, Custom) | ✓ | ✓ | — |
| **Time-of-day window** (the "With Time" version of every report: e.g. 14:00–18:00) | ✓ | ✗ | Add a From/To time to every report |
| Order status filter: Success / Cancelled / Complimentary / Sales Return / All | ✓ | Have | On every sales report, with Sales returns |
| Payment type filter (Cash, Card, UPI, Due, Other, Not paid, Part, Wallet, Online) | ✓ | Have | Wallet, gift card and paid-online too |
| Order type filter (Dine-in, Pick-up, Delivery) | ✓ | Have | Plus Online (platform) |
| Outlet: one, several or all outlets, with an outlet column | ✓ | Have | Outlet column when several outlets |
| Tax status: active taxes / active & inactive | ✓ | ✗ | Add |
| Report period: Daily / Monthly / Yearly | ✓ | ✗ | Add grouping |
| Columns button: pick which columns show | ✓ | ✗ | Add |
| Summary row with Total, Min, Max, Avg | ✓ | Totals only | Add Min / Max / Avg |
| Sub-totals by group (e.g. by category) | ✓ | ✗ | Add |
| Export Excel / PDF / CSV | ✓ | CSV | Add Excel and PDF |
| E-mail a report daily at a set time | ✓ | ✓ (saved reports) | — |
| Dynamic columns: one per tax rate, per order type, per payment sub-type (Other [Gpay], Other [Wastage], Other [Staff bill Adj], Other [Pizza Section]…), per online platform, plus Expenses | ✓ | ✗ | Add |

# 2. Report-by-report

# 2.1 Sales and day summaries

| Petpooja report | Status | Notes |
|---|---|---|
| Executive Sales Summary: Success orders (count, invoice nos., sub total, discount, charges, CGST/SGST, round-off, waived off, grand total, net sales); Cancelled / Complimentary / Sales Return (count, amount); Performance (avg per customer, avg per bill, table turnaround, avg discount per order); by order type; by payment mode; online orders; Advance orders (invoice, memo, due received) | Have | "Executive summary": returns, waived off, expenses, pax, sale per pax, tips, advance blocks. No table turnaround |
| POS Collection Report: summary (orders, my amount, discount, net sales, taxable, non-taxable, tax per rate, exempt, charges, round-off, total, waived off, cash, other payment, pax, sale per pax) + Payment wise + Category wise with tax split | Have | "POS collection" |
| Growth Report: Day Wise (one row per day; columns for every tax rate, order type, platform, payment sub-type, expenses; monthly/yearly growth) | Have | "Day / month / year wise", with returns and expenses |
| Daywise Summary (Daily / Monthly / Yearly) | Have | |
| All Restaurant Sales Report / Day Wise | Have | |
| Invoice Report: All Restaurants (bill start no., end no., bill count, sales bills, cancelled bills) | Have | "Invoice series" |
| Order Report: All Order Types / Sub-Order Wise | Have | Order types incl. Online |
| Sales Report: Billing Counter Wise (per till: complimentary / sales return / cancelled / success orders, amounts, payment split) | Have | "Billing counter wise" |
| Restaurant Timing Summary (Breakfast / Lunch / Dinner slots × order type) | Have | "Time slot sales" |
| Hourly item sales | Have | "Hourly sales" |

# 2.2 Order (bill) reports

| Petpooja report | Status | Notes |
|---|---|---|
| Orders: Master Report (invoice, date, biller, KOT no., payment type & description, received amount, order type, status, area/table, phone, name, address, locality, persons, cancel reason, my amount, discount, net sales, charges, tax, round-off, waived off, total, tip) | Have | "Orders master" |
| Order Report: Payment Wise (one column per payment type, part payments) | Have | "Payment wise bills" |
| Bill Settlement Report (first print, last settlement, minutes taken, counter, settled by, not settled / settled) | Have | "Bill settlement" |
| Order Print Count Report (no. of prints, print times) | Have | "Reprinted bills" |
| After Print Modification / After Print Payment Modification (change log) | Have | "Changes after print" |
| Order Audit: Item Wise (old value, new value, by user, when, reason) | Have | "Changes after print", per item |
| KOT Modification Summary | Have | "Changes after print" (items off after KOT) |
| Cancel Order Report (qty and amount per day per outlet) | Have | |
| Complimentary Order Report (with reason) | Have | "Discounts, dues & complimentary" |
| Due Payment Report / Received Due Payment Report (by invoice date or date received) | Have | |
| Advance Order Summary / Master (memo date, delivery date, advance amount) | Have | |
| Order Summary: Corporate Customers (GSTIN) | Have | GSTR-1 B2B |
| GSTIN IRN Report (e-invoice IRN, ACK no., ACK date) | Have | "GSTIN invoices & e-invoice"; IRN entered by hand |
| Feedback Report | Have | "Customer feedback" |
| Average Customer Sales / Customer Spend Per Invoice (persons, avg per person) | Have | "Pax & spend per person" |

# 2.3 Item reports

| Petpooja report | Status | Notes |
|---|---|---|
| Item Wise Sales (category, item, code, qty, total; by order status) | Have | Code column to add (short codes now exist) |
| Item wise for all order statuses (success / cancelled / complimentary / sales return qty & amount side by side) | Have | "Items by result" |
| Highest Selling Items | Have | "Top products" |
| Item Report: Day Wise | Have | "Items by day" |
| Item Sale Report: Hourly | Have | |
| Item Wise Report With Bill No. / with Customer & Order Details | Have | "Items with bill numbers" |
| Item Report: Group Wise / Group Wise Per Day / Group tax | Have | "Group / brand / tag wise" |
| Item Report: Brand Wise (+ per day, tax) | Have | Same report, show by Brand |
| Tag Wise Report | Have | Same report, show by Tag |
| Variation Report (sizes/variants) | Have | "Cakes: flavours & add-ons" |
| Addon Report / Addon Item Wise | Have | Same |
| Non-Chargeable (NC) Item Report (menu price vs NC price, reason) | Have | "Non-chargeable items" |
| Negative Quantity Invoice / KOT (items removed after KOT) | Have | |
| KOT Itemwise Process Time (punch → prepared minutes) | Have | "KOT process time" (KOTs screen, mark Done) |
| Employee Performance / Commission Summary: Assignee Wise | Have | "Staff commission" |
| Biller wise Item Summary | Have | "Biller wise items" |
| Item Price Report: Area Wise | Partial | Outlet menu prices exist |
| Item Performance Report (online channels) | Have | "Platform summary & items" |

# 2.4 Category and tax reports

| Petpooja report | Status | Notes |
|---|---|---|
| Sales Report: Category Wise (orders, items, net amount, discount, tax, total, net sales, %) | Have | |
| Category Wise Report: All Restaurants | Have | |
| Tax Bifurcation: Category / Group / Brand Wise (non-taxable column) | Have | |
| Tax Report: Item Wise (qty, net, 100% disc qty, discount, CGST, SGST, exempt, tax %, total) | Have | "Tax by item" |
| HSN Report (HSN, category, qty, value, discount, CGST, SGST, exempt, total) | Have | GSTR-1 HSN; add category filter |

# 2.5 Customer reports

| Petpooja report | Status | Notes |
|---|---|---|
| Total Customer Spend Report (phone, name, address, total, invoices) | Have | "Customer spend" |
| Customer Spend: Per Invoice | Have | "Pax & spend per person" |
| Locality Wise Report | Have | "Locality wise" |
| Petpooja Loyalty Report | Have | "Loyalty points" |
| Virtual Wallet / Gift Card Transaction | Have | "Customer wallet", "Gift cards" |

# 2.6 Discount reports

| Petpooja report | Status | Notes |
|---|---|---|
| Discount Report (by order type and platform) | Have | |
| Discounted Orders: Outlet Wise / All (with reason; date, order no., type, biller, customer, coupon, discount, reason, amounts) | Have | With reason |
| Total Coupon Report / Discount Coupon Consumption / Coupon count | Have | "Discounts by code" |
| Auto Discount Report | Have | "Automatic & buy-get offers" |
| BOGO Discount Report | Have | Same report |
| Orderwise Co-Funded Discount (merchant vs aggregator) | Partial | Platform commission is shown; aggregator-funded discounts are not recorded |

# 2.7 Staff and other reports

| Petpooja report | Status | Notes |
|---|---|---|
| Sales Report: Biller Wise (billing user × payment type) | Have | "Staff sales" |
| Pax Sales Report: Biller Wise (pax, sales, APC) | Have | "Pax & spend per person" by biller |
| Captain Performance (KOTs and sales per captain) | Have | "Waiter, captain & delivery staff" |
| Waiter / Delivery Boy Performance (invoice, table, persons, amount, collected) | Have | Same |
| Tip Summary | Have | "Tips" |
| Online Order Report / Activity / Platforms / Call Center Agent | Have | "Online orders", "Platform summary & items" (orders entered by hand; no call centre) |
| West Bengal Excise | Not needed | Liquor, West Bengal only |

# 2.8 Inventory reports (Petpooja Inventory)

| Petpooja report | Status | Notes |
|---|---|---|
| Stock Summary / Current Stock / Available Stock / Closing stock | Have | "Current stock (materials)" |
| Wastage | Have | |
| Expiry and batchwise insights | Have | "Expiry" |
| Consumption Summary / Orderwise Consumption | Have | "Material consumption", "Bill wise consumption" |
| Opening – Closing Report (avg purchase price, stock value) | Have | "Opening – closing" |
| Food Costing / Semi-finished costing / Recipe costing (cost, price, margin %) | Have | "Food costing" |
| Material Purchase / Supplier Payment / Purchase–Sales Return / Purchase Bill Payments | Have | "Purchases", "Purchase returns", "Supplier payments", "Supplier dues" |
| Material Transfer / Transfer Payment / Sales & Transfer Variance | Have | "Material transfers", "Stock & transfer variance" |
| Raised PO Variance / PO Received / PO Approval | Have | "Purchase orders" |
| Manual Stock Entry Report | Have | "Stock movements" |
| Stock Report Timewise | Have | "Stock at a date & time" |
| Payment Ledger (amounts to collect from / pay to vendors and customers) | Have | "Payment ledger" |

# 3. What Cake Guru must start recording

All of these are now recorded (28 Oct 2026):

1. **Pax** (number of persons) on dine-in bills.
2. **Audit log**: every change after a bill or KOT is printed (item, old value, new value, who, when, reason).
3. **Till / billing counter** each bill was made on, and settlement times.
4. **Sales returns** (a return bill against an earlier bill).
5. **Item groups, brands and tags.**
6. **Non-chargeable items** with a reason; **tips**; **waived-off** amounts.
7. **Expenses and withdrawals** (Petpooja puts these in the day report).
8. **Customer locality / area**, feedback.
9. **Time slots** (breakfast/lunch/dinner) set by the owner.
10. **Commission** per item and assignee.
11. **Raw materials, recipes, suppliers, purchases, purchase orders**: the whole inventory module.
12. Online platforms (Swiggy, Zomato), wallet, gift cards, BOGO / auto discounts, e-invoice IRN: only if you use them.

# 4. Suggested order of work

1. **Report engine upgrade**: time-of-day window, status / payment / order-type / outlet filters, Daily-Monthly-Yearly, column picker, sub-totals, Min/Max/Avg, Excel and PDF export, dynamic per-tax and per-payment columns. Every later report gets these for free.
2. **Reports from data we already have**: Executive Summary, POS Collection, Growth (day wise), Orders Master, Payment Wise, Invoice report, Item × all statuses, Item day wise, Item hourly, Item with bill no., Biller-wise items, Category with %, Tax by item, Customer spend, Cancel report, Due received, Advance orders, Timing summary, Loyalty, Discounted orders with reason, Addon, Variation, Negative KOT.
3. **New recording + their reports**: pax, audit log, counter/settlement, sales returns, groups/brands/tags, NC items, tips, waived off, expenses, locality, feedback, commission.
4. **Inventory module**: raw materials, recipes, suppliers, purchases, POs, transfers with value, and the 20 inventory reports.
5. Online platforms, wallet, gift cards, e-invoice: only if needed.

All five steps are done.

# Appendix: Petpooja report columns (as read)

Columns marked * are summed. Every report also has a "With Time" twin with the same columns.

- **Itemwise Summary**: Category · Item · Code · Sap Code · Qty* · Total*. Filters: date, order status, category, item, code
- **Categorywise Summary**: Category · No. of Orders* · Total Items Ordered* · Net Amount* · Total Discount* · Total Tax* · Total Sales* · Net Sales (N.A − T.D)* · Percentage
- **All Restaurants Sales Summary**: Restaurant · Invoice Nos. · Bills · My Amount* · Discount* · Net Sales* · Delivery / Container / Service / Additional Charge* · Tax* · Round Off* · Waived off* · Total* · Tip* · Online Tax Calculated* · GST Paid by Merchant* · GST Paid by Ecommerce* · Not Paid* · Cash* · Card* · Due* · Other* · Wallet* · UPI* · Online* · Pax · Data Synced
- **Orders Summary (Master)**: Invoice No. · Date · Biller · KOT No. · Payment Type · Payment Description · Sub Payment Type · Received Amount · Order Type · Status · Area · Sub Order Type · Group Name · Brand Name · GSTIN · Assign To · Phone · Name · Address · Locality · Persons · Cancel Reason · My Amount* · Discount* · Net Sales* · Delivery / Container / Service / Additional / Deduction Charge* · Tax* · Round Off* · Waived off* · Total* · Online Tax Calculated* · GST Paid by Merchant* · GST Paid by Ecommerce* · Tip*. Filters: date, payment type, order type, status, tax status
- **Daywise Summary**: Date · Orders · Invoice Nos. · My Amount* · Discount* · Net Sales* · Delivery / Container / Service Charge* · Tax* · Round Off* · Waived off* · Total* · Online tax columns*. Filters add Report Type Daily / Monthly / Yearly. The Growth version adds per tax rate (Amount + tax), per order type (orders + amount), per platform (orders, COD, other), per payment type and each "Other [sub-type]", and Expenses
- **Order Print Count**: Invoice No. · Date · No. of Prints · Print Timing
- **After Print Modification / Payment Modification**: Invoice No. · Date · Change Log
- **Coupon Summary**: Invoice No. · Coupon Code · Customer Name · Phone · Redemption Date · Discount Given* · Total Sales*; **Coupon Count**: Coupon Code · Count
- **Highest Selling Item**: Item · Category · Qty* · Total*
- **Paymentwise Order Summary**: Invoice No. · Date · Payment Type · Order Type · Status · Persons · Area · Assign To · Not Paid* · Cash* · Card* · Due* · Other* · Wallet* · UPI* · Online* · Part Payment*
- **Customer Paymentwise Summary**: Customer Phone · Name · Address · Total* · Invoice
- **Itemwise discount summary**: Discount · No. of Orders* · Discount Total* · Items Total*
- **Hourly item sales**: Hour · Item · Price* · Quantity* · Net Amount* · Discount* · Tax* · Total Sales* · Net Sales*. Filters: From/To hour
- **All restaurant item summary**: Taxable · Restaurant · Category · Item · Qty* · My Amount* · Discount* · Tax* · Gross Sales* · Sap Code
- **Average Customer Sales**: Date · Invoice No. · Table No. · Persons* · Total* · Per Person Average*
- **Item Wise With Bill No.**: Date · Timestamp · Invoice No. · Item · Price* · Qty* · Sub Total* · Discount* · Tax* · Final Total* · Table No. · Server · Covers · Variation · Category · HSN
- **Item Wise Order Report**: the above plus Payment Type · Order Type · Area · Status · Group · Phone · Name · Address · GST · Assign To · Non Taxable*
- **Online Orders Activity**: Date · Invoice Date · Client Order No. · Order From · Virtual Brand · Outlet · Order Type · Customer · Phone · Payment Type · Status · Total* · Invoice No. · Cancelled By · Food Rescue Order
- **Captain Wise**: Captain · User Name · No. of KOTs* · Total*
- **Locality Wise**: Locality · No. of Orders* · Total*
- **Feedback**: Invoice No. · Status · Date · Payment Type · Assign To · Phone · Name · Address · Items · Total* · Feedback
- **Group Wise** (and Brand Wise, Tag Wise): Group · Items Ordered* · Net Amount* · Discount* · Tax* · Total Sales* · Net Sales*; Day wise adds Date; Tax bifurcation adds Non Taxable*; Item summary: Group · Item · Qty* · My Amount* · Discount* · Net Sales* · Tax* · Sales*
- **Addon Itemwise**: Addon Group · Addon Item · Item · Qty* · Total*; **Addon Summary**: Addon Item · Qty* · Total*
- **NC Item Summary**: Date · Invoice No. · Item · Qty* · Menu Price* · Menu Price Total* · NC Price* · NC Price Total* · NC Reason · Biller · NC Date · Customer Phone · Customer Name
- **Daywise Item Summary**: Item · Date · Qty* · Total*
- **Negative Quantity Invoice / KOT**: Invoice No. · Date · Table No. · (KOT No.) · Item · Qty* · Price* · Total* · Reason
- **Variation Summary**: Variation · Item · Qty* · Total*
- **All Restaurants Invoice Summary**: Restaurant · Bill Starting · Bill Ending · Total Bills · Sales Bill Count · Sales Bill Amount · Cancel Bill Count · Cancel Bill Amount
- **Pax Biller Wise**: Restaurant · Name · Total Pax* · Total Sales* · APC*
- **Order Type wise**: Order Type · My Amount* · Discount* · Charges* · Tax* · Round Off* · Waived off* · Total*
- **Counter Wise**: Counter · Complimentary / Sales Return / Cancelled / Success Orders · Net Amount* · Discount* · Tax* · Total* · Not Paid* · Cash* · Card* · Other* · UPI*
- **Sub Order Type Wise**: Restaurant · Order Type · Sub Order Type · Bills* · amounts as All Restaurants
- **Agent Wise Online Orders**: Date · Client Order No. · Order From · Agent · Order Type · Customer · Phone · Payment Type · Came From · Status · Total* · Invoice No.
- **Biller wise Item Summary**: Biller · Category · Item · Code · Sap Code · Qty* · Total*
- **Settlement Time Summary**: Order Type · Invoice No. · Date · Payment Type · Biller · Status · Order Total* · Settled Total* · Waived Off* · First Print · Last Settlement · Duration (min) · Settlement Counter · Settled By. Filter: Settled / Not settled
- **KOT Modification**: KOT No. · Order Type · Customer · Phone · Status · Reason · Created · Bill Print Date · Complete Duration · Item · Modified Date · User · Old Value · New Value · KOT Item Status · Price
- **Menu Commission**: Assign To · Category · Item · Price · Qty* · Total* · Commission Type · Commission*
- **Due Payment Summary**: Invoice No. · Date · Customer · Phone · Settled By · Total* · Received* · Remaining*
- **Item Wise Order Audit**: Created · Invoice No. · Order Type · Payment Type · Customer · Phone · Status · Item · Modified Date · By User · Old Value · New Value · Item Status · When · Reason
- **All Restaurants Day Wise Sales**: Restaurant · Date · Invoice Nos. · Bills* · amounts · payment columns · Pax
- **KOT Process Time**: KOT ID · Order Type · Table · Server · Item · Qty · Price* · Item Status · Punch Time · Prepared Time · Minutes Taken
- **Item wise for all order statuses**: Category · Item · Code · Sap Code · Success Qty/Total* · Cancelled Qty/Total* · Complimentary Qty/Total* · Sales Return Qty/Total* · Total Qty* · Total*
- **GSTIN IRN**: Date · Invoice No. · Status · Customer · GSTIN · My Amount* · Discount* · Net Amount* · Charges* · Tax* · Grand total* · IRN · ACK no · ACK date
- **Advance Orders Summary**: as Orders Master plus Memo Date · Delivery Date · Advance Amount*
- **Executive Sales Summary**: see 2.1
- **POS Collection Report**: see 2.1
- **Biller Wise**: Billing User · Payment Type · Total, with sub-totals per user
- **Cancel Order Report**: Date × outlet, quantity and amount tables
- **Discount Report**: Restaurant · Home Delivery · Take Away · Dine In · per-platform · Grand Total
- **Discounted Orders (with reason)**: Created Date · Order No. · Order Type · Biller · Customer · Phone · Coupon · Discount · Reason · My Amount · Discount · Tax · Round Off · Grand Total
- **Tax Report: Item Wise**: Category · Item · Qty · Net Amount · 100% Disc Qty · Discount · CGST · SGST · Exempt · Tax % · Total Tax · Total
- **HSN Report**: HSN · Category · Qty · Our Value · Discount · CGST · SGST · Exempt · Total. Filters: HSN, category
- **Restaurant Timing Summary**: Timing slot · Orders · Delivery (orders, total) · Pick Up (orders, total) · Dine In (orders, total) · Discount · Tax · Total
- **Waiter / Delivery Boy**: Waiter/Rider · Invoice No. · Date · Order Type · Table · Persons · My Amount · Discount · Delivery Charge · Total · Collected · Amount Taken
- **Virtual Wallet**: filters Customer Phone, Transaction Type (Credit / Redeem), Type (POS Redeemed, Return to Customer, Externally Redeemed, Expired, Credit Revoked, Refunded, Card Replacement)
- **Received Due Payment**: search by invoice date or payment-received date; customer phone
- **Inventory**: Consumption Summary, Opening–Closing (avg purchase price, stock value), Food Costing, Semi-finished costing, Recipe costing, Material Purchase, Supplier Payment, Material Transfer, Transfer Payment, Purchase–Sales Return, Manual Stock Entry, Stock Report Timewise, Sales & Transfer Variance, Raised PO Variance, PO Received, PO Approval, Payment Ledger, Expiry & batchwise; plus Stock Summary, Orderwise Consumption, Current / Available / Closing stock, Wastage, Purchase Bill Payments
