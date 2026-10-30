# Sprint 0 decision log

Date: 29 October 2026. CONFIRMED means explicitly stated by the user; PROPOSED means planning default only; OPEN needs a business answer. No cloud spend is approved by this record.

| ID | Decision | Status / proposed rule | Owner / dependent work |
|---|---|---|---|
| D01 | Hosting | CONFIRMED: cloud hosting | Business owner; cloud topology still open |
| D02 | Organization | CONFIRMED: HO owns admin-created outlets; first login is dashboard-only and prompts outlet setup | Initial outlet count is entered at onboarding; not hard-coded to two shops |
| D03 | Branch identity | CONFIRMED: admin enters outlet details during onboarding or later in Settings; staff accounts created under each outlet | Exact required fields/code scheme to validate; legacy records require mapping |
| D04 | Admin access | CONFIRMED proposed workflow: administration without POS operation | Server enforcement in CG-301 |
| D05 | Biller and cashier | CONFIRMED workflow: separate responsibilities; cashier accepts bill/payment mode | Specific exception/approval rights still open |
| D06 | Advance collector | CONFIRMED: only cashier collects any payment, including advances and remaining balance; sales executive is biller | Enforce on every payment API and UI |
| D07 | Invoice event | CONFIRMED for all sales: biller generates invoice before cashier collection; cake invoice follows actual finished-weight repricing | Cashier sees pending invoice tiles and searches by invoice number |
| D08 | Shared identities | OPEN: drawing permits common names; recommend individual identities with shared device/counter labels | Business owner / audit attribution |
| D09 | Reservation | PROPOSED: reserve on submission, consume on acceptance; supervisor policy for exceptions | Business owner / stock correctness |
| D10 | Reservation timeout | OPEN: no numeric expiry selected; require visible stale queue and explicit expiry policy | Business owner / CG-402 |
| D11 | Due bills / partial payment | OPEN: which staff may authorize debt and whether cashier accepts unpaid/part-paid normal bills | Business owner/accountant / CG-501 |
| D12 | Refund/cancellation authority | CONFIRMED: only finance handles refunds and cancels issued unpaid invoices | No cashier/biller/supervisor override; audited finance workflow |
| D13 | Icing work date | PROPOSED: default delivery minus one day; override permitted by production supervisor | Business owner / CG-602 |
| D14 | Icing branch scope | OPEN: shared central icing team or branch-specific assignment | Business owner / permission/query policy |
| D15 | Production dispatch | PROPOSED: retain indents and allow separately authorized direct dispatch | Business owner / CG-703 |
| D16 | Receipt discrepancies | PROPOSED: accepted stock only; keep unresolved shortage visible; excess requires approval | Business owner / CG-704 |
| D17 | Wastage | CONFIRMED workflow: slip/printout sent to production; PROPOSED electronic acknowledgment too | Physical return vs disposal remains open |
| D18 | Public features | OPEN: shop, portal, online payments and notifications enabled at launch? | Business owner / retain/defer matrix |
| D19 | Provider/region/budget | DEFERRED by user: develop/test locally now; cloud-based commercial product later | No cloud provisioning/budget dependency for local development |
| D20 | Outage policy | DEFERRED with cloud release; local operation does not establish future offline cloud capability | Revisit before deployment |
| D21 | Capacity | OPEN: actual simultaneous tills, peak bills, online demand and retention | Business owner / load model |
| D22 | Recovery objectives | PROPOSED for discussion: 99.9% monthly availability, RPO ≤5 min, RTO ≤30 min | Business owner/platform owner; must be costed and tested |
| D23 | Team/calendar | OPEN: named developers, QA, support and intended go-live date | Business owner; prior multi-person estimate is not committed |
| D24 | Source control | Observed no Git; PROPOSED private repository with reviewed exclusions, branch/release policy | Technical owner / Sprint 1 |
| D25 | Save Quote document | CONFIRMED: biller enters customer-agreed advance, saves quote, prints unique running-number Advance Receipt / Estimate with no GST calculation and estimated-final-weight notice | Printing does not mean money has been received; collection state must be explicit |
| D26 | Post-collection WhatsApp | CONFIRMED: after cashier saves payment, send full order form with advance details via WhatsApp | Opt-in/template and document delivery implementation required |
| D27 | Final weight | CONFIRMED: biller enters finished-product weight; server reprices and issues final invoice; cashier collects displayed balance after advance allocation | Per-line weighing, precision, rate/addon rules and overpaid final total need validation |
| D28 | Setup lifecycle | CONFIRMED: first login opens only HO dashboard outlet form, then admin creates outlet staff; later outlets through Settings | Proposed: owner-only resumable wizard, no operational access until required setup; administrator setup controls remain accessible |
| D29 | Cashier dashboard | CONFIRMED: tiles for unpaid invoices from multiple authorized billers; lookup by invoice number; choose modes and save; fully paid tile disappears | Unpaid invoices remain visible at EOD; no deletion/automatic cancellation |
| D30 | Minimum cake advance | CONFIRMED: at least 25%, enforced for requested amount and collected confirmation threshold | No ordinary staff override to lower minimum |
| D31 | Finance exceptions | CONFIRMED: spoilage/other refunds and unpaid issued-invoice cancellations belong to finance only | Rare excess advances remain explicit finance cases |
| D32 | Execution environment | CONFIRMED: development/test at system/local level now; eventual cloud product | Isolated local staging replaces immediate cloud staging requirement |
| D33 | Combined roles | CONFIRMED: assign multiple roles to one person; Biller + Cashier may issue and collect own invoice with personal login | Distinct operations/audit remain; finance rights do not follow automatically |
| D34 | Shift access | CONFIRMED: authorized admin can grant outlet/shift-limited Cashier access with automatic expiry, revocation and audit | See role-combinations-and-shift-access.md; no self-grant or implicit other-branch access |

## Proposed role/action matrix

Y = proposed normal permission; A = only if explicit additional scoped grant; — = denied. This is a review artifact, not implemented configuration.

| Action | HQ admin | Biller | Cashier | Outlet supervisor | Production supervisor | Icing |
|---|---|---|---|---|---|---|
| Masters/settings/staff | Y | — | — | — | — | — |
| HQ financial reports | Y | — | — | A | — | — |
| Today / create sale / Cake Builder | — | Y | — | A | — | — |
| Submit bill / edit draft | — | Y | — | A | — | — |
| Change submitted bill prices/items | — | Return to draft only | — | Controlled approval | — | — |
| Collect / settle / cake advance | — | — | Y | — unless separately authorized as cashier | — | — |
| Save Quote / print advance estimate | — | Y | View for collection | — | — | — |
| Enter final cake weight / issue invoice | — | Y | Read-only | — | — | — |
| Change payment method | — | — | Y with reason | A | — | — |
| Refund / issued unpaid invoice cancellation | — unless finance role | — | Request only | Request only | — | — |
| Receive destination stock | — | — | — | Y | — | — |
| Waste submit / approve | Oversight | — | — | Y; maker-checker to decide | — | — |
| Production / labels / dispatch | — | — | — | — | Y | — |
| Waste acknowledgment | View | — | — | View | Y | — |
| Icing job / start / prepared | — | Status only | Status only | Status only | Assign/oversee | Y |
| Own outlet closing | History | A | A | Y | Kitchen scope if needed | — |

Permissions always intersect allowed outlets and active identity. Device outlet cannot grant access. The user has authorized Biller + Cashier assignment, including temporary outlet/shift grants, so one person may issue and collect their own invoices. The matrix describes role capabilities, not mutually exclusive people. No-POS admin policy and finance-only actions remain independent restrictions. See role-combinations-and-shift-access.md.

## Response handling

User clarifications recorded 29 October 2026: all-sale biller-issued invoices, cashier tiles, 25% minimum advance and finance-only refunds/cancellation confirmed. Cloud choices are deliberately deferred, not blockers to local work. Add finance as a distinct role with explicit outlet grants; admin alone does not confer finance authority. Finance handles outgoing refund operations, while only cashier collects incoming money. Fine-grained disbursement/correction policies remain to be specified. Remaining OPEN entries are not approved by silence.
