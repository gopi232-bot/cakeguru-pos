# DPDP privacy readiness review and implementation plan

Implementation update, 30 October 2026: the separate PostgreSQL workspace now includes reviewed notices, optional phone capture, verified correction/access cases, legal-hold/retention-gated optional-content erasure, restore tombstones, retention batches and incident evidence. The PDF/WhatsApp adapter checks current consent and records signed delivery status; providers remain disabled by default. See [current execution status](sprint-execution-status.md) for verified tests and open work. These changes do not repair the separate legacy server or establish legal compliance. Earlier implementation-gap descriptions below are the dated baseline; legal consolidation, provider contracts, organizational procedures and tenant-isolation review remain open.

Review date: 29 October 2026 (India)
Scope: legacy SQLite POS and new local PostgreSQL workflow; source review plus official legal-source research. No customer records were exported, erased or sent to a provider for this review.

## Verdict

**The application is not ready for a DPDP compliance claim.** Role controls, hashed authentication and repeatable transaction tests provide useful safeguards, but privacy notices, purpose/basis records, verifiable consent history, withdrawal, rights/grievance handling, retention/erasure and incident procedures are incomplete. This is an engineering readiness assessment; legal applicability, statutory retention and final notices require qualified Indian legal review.

Local development is not a reason to ignore privacy. Use synthetic data for development/test. Processing real digital customer or employee data needs its own applicability assessment, even before the eventual cloud product.

## Legal baseline and timing

The Act provides consent and specified legitimate-use grounds, fiduciary responsibility including processors, access/correction/erasure/grievance/nomination rights, safeguards and child-related protections. Identify the ground per purpose rather than forcing consent for every operation. Employment and voluntarily supplied order details require separate analysis; neither is permission for unrelated marketing. Ordinary privacy contact arrangements differ from the additional duties imposed on notified Significant Data Fiduciaries. Do not assume startup exemption or SDF designation. [Official Act](https://www.indiacode.nic.in/bitstream/123456789/22037/1/a2023-22.pdf)

G.S.R. 843(E) phases commencement. Counting from the Gazette date of 13 November 2025 gives **13 November 2026** for the specified consent-manager-related provisions and **13 May 2027** for the main processing duties/rights group. These calendar dates are calculated from the notification's one-year/eighteen-month periods. On this review date, do not describe all operational provisions as already enforceable, or the transition window as a certification/exemption. Recheck before release. [Commencement notification](https://www.meity.gov.in/static/uploads/2025/11/c56ceae6c383460ca69577428d36828b.pdf)

Rules 3, 5–16, 22 and 23 have the eighteen-month commencement group; Rule 4 has the one-year group. Relevant requirements include clear notices, safeguards, contact/grievance mechanisms and verifiable child/guardian consent. Rule 7 calls for initial breach intimations without delay and detailed Board information within 72 hours, subject to permitted extension. Rule 8(3) provides a one-year minimum for covered processing data/traffic/logs; Rule 6 also addresses security-related retention. Do not implement universal immediate erasure or universal three-year retention. The published grievance response period must not exceed 90 days. Cross-border restrictions require assessment; India-only storage is not a blanket DPDP rule. [Final Rules, English section pp. 24–30](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf)

Source verification limit: the Act, commencement notification and final Rules were opened from official sources. The Gazette downloads for the December 2025 corrigendum and a later October 2026 removal-of-difficulties instrument timed out. Final legal sign-off must verify the consolidated texts and subsequent orders; this review does not claim an exhaustive check of all amendments or other applicable laws. The Gazette corrigendum reference checked was [268455](https://egazette.gov.in/WriteReadData/2025/268455.pdf); later instrument reference checked was [276885](https://egazette.gov.in/WriteReadData/2026/276885.pdf).

## Data and responsibility inventory

| Processing area | Data encountered / likely to be added | Proposed responsibility and design action |
|---|---|---|
| Retail/cake orders | Names/labels, phone/email, address, recipient, order history, notes, cake inscription | Bakery identifies purpose; minimize fields and separate customer from delivery recipient |
| Design photos and voice | Faces, children's images, voices, metadata, private instructions | Treat as private personal content; no gallery/public reuse without separate permission |
| Loyalty/birthdays | Birthday, points, behavioral history, marketing choices | Separate optional purpose; avoid year of birth if unnecessary; evaluate child-related data |
| Payments | Receipt references, methods, balances, refund reasons | Retain required financial evidence without unnecessarily retaining full personal profiles; no card credentials in POS |
| Staff/shift controls | Login, role, shift timing, attendance and audit attribution | Staff privacy notice and least-privilege access; define employment-purpose basis and retention |
| Portal/wholesale | Contact persons, addresses, credentials, statements | Business contacts can still identify individuals; restrict customer-to-customer access |
| Integrations/backups | Notification payloads, provider IDs, exports, logs and snapshots | Map every replica and processor; include suppression/deletion/recovery handling |

Proposed operating assumption: the bakery normally determines customer-processing purposes. A future POS vendor hosting on bakery instructions may be its processor; the vendor can separately determine purposes for its own billing/support/account data. HO/outlets are not automatically separate fiduciaries or separate customers. Confirm the legal entities, contracts and independent uses before finalizing this allocation.

Future sale to multiple bakeries adds a P0 tenant-isolation requirement: organization authorization on every record, object-storage key, job, export, backup and privacy request. The current single-HO application is not a completed multi-tenant SaaS product. A development schema name alone is not tenant isolation.

## Source findings and engineering recommendations

| Priority | Observed finding | Required application work |
|---|---|---|
| P0 | Legacy `customers.whatsapp_opt_in` and new `orders.whatsapp_opt_in` are booleans | Add purpose-specific events with notice version, language, subject, actor, time, capture channel and withdrawal history; avoid claiming a checkbox proves informed consent |
| P0 | No published privacy notice/contact/rights interface found in inspected client routes | Add versioned notices at counter, Cake Builder, shop/portal and staff onboarding; give printed receipt/QR access; explain required vs optional fields |
| P0 | Legacy `/uploads` is unauthenticated static hosting with long caching | Replace private-order media access, migrate old URLs, expire exports, prevent public caching; new media is still unimplemented and must not inherit this pattern |
| P0 | Legacy sender retries queued messages without rechecking a live preference; new worker simulates captured payloads | Evaluate purpose/channel eligibility at delivery time; withdraw/suppress queued and retried optional messages and synchronize providers |
| P0 | No complete data-rights/grievance case workflow identified | Identity-verified requests, scoped response, correction, erasure assessment, nomination/guardian path, grievance ownership and deadline tracking |
| P0 | New outbox copies customer label, instructions and order data; command result cache stores entire responses | Minimize payloads, redact history, configure expiry and include both stores in subject discovery/erasure; logs are not the only hidden copies |
| P0 | No retention/legal-hold engine; legacy DELETE customer only removes one table row | Build a per-purpose schedule and dependency map; handle order snapshots, media, messages, caches, exports, backups and processor copies |
| P0 | Backup/logical restore exists without a privacy deletion replay mechanism | Maintain privacy suppression/tombstones separately from restored data and replay before reopening restored services |
| P0 | Local Compose credentials and development owner file are development artifacts | Production secrets/access separation, encrypted backups, restricted roles, MFA and monitored export/support access before deployment |
| P1 | New role/audit controls exist but no comprehensive access/view/export review | Add read/export access events where warranted, permission reviews, session revocation and privacy-admin permissions distinct from Finance |
| P1 | Free-text instructions/photos can identify a child or an additional recipient | Minimize, add purpose/guardian routing where applicable, and prevent optional marketing reuse; do not routinely collect Aadhaar for cake orders |
| P1 | Provider contracts/transfer inventory not evidenced | Record processor roles, hosting/support geography, subcontractors, deletion support, security and breach cooperation commitments |
| P1 | No breach response tabletop or notification case tooling demonstrated | Incident ownership, evidence protection, affected-subject assessment, notification templates and timed escalation; no automatic external sending without authorized review |

Evidence locations: server/index.js:56 (uploads), 1509 (customer deletion), 3679 (notification retry); server/db.js customer/portal/staff fields; db/migrations/001_workflow.sql consent flag, command_results, audit_events and outbox; server/next/service.js collection outbox payload; server/next/jobs.js simulated delivery; scripts/next-recovery.mjs local backup.

## Proposed privacy architecture

Add a privacy service used by the legacy adapter and the new application. Do not implement two independent preference systems that disagree.

Suggested data contracts:

- `processing_purposes`: business owner, legal-basis assessment, data categories, processors and retention policy version.
- `privacy_notices`: version, language, itemized fields/purposes and published contact/rights links.
- `consent_events`: subject reference, purpose/channel, grant/withdraw action, notice version and capture evidence. Record cashier-assisted consent faithfully; staff cannot manufacture customer authorization.
- `privacy_requests`: verified subject, request type, scope, owner, due date, decision/reason and completion evidence. Keep verification data minimal and short-lived under approved policy.
- `retention_policies` / `legal_holds`: reason, record class, statutory minimum/maximum where applicable, hold review/expiry and permitted uses during retention.
- `erasure_jobs` / `privacy_tombstones`: idempotent processing across active records, derived payloads, media/exports and processors; prevent restore from re-enabling contact or deleted profiles.
- `privacy_incidents`: awareness time, scope, affected individuals, actions, deadlines and approved communications.

A consent ledger is an internal application feature, not a claim to be a registered statutory Consent Manager.

### How this fits the agreed payment workflow

Biller captures only necessary order details and presents the relevant notice. Optional WhatsApp order-form delivery remains a separate recorded choice; a customer can buy, pay and obtain a printed form without accepting marketing. Cashier payment does not manufacture consent. Before message dispatch/retry, resolve the current eligible preference and purpose; distinguish transactional delivery from promotional messaging. Give a withdrawal/contact route on notices and order documents. Finance authority to refund/cancel does not grant authority to export or erase customer profiles.

### Retention implementation decisions

Before deletion coding, legal/finance must approve a record-class schedule covering the Rules' relevant minima and other applicable retention duties. Do not retain everything forever merely because invoices must be preserved. Restrict retained financial/security evidence to its authorized purpose and minimize removable profile/media fields. Do not promise erasure of a backup immediately if the actual design uses controlled expiry; disclose the real mechanism and test suppression replay. No records were deleted during this assessment.

## Release acceptance evidence

1. Counter/shop/staff notices identify the responsible business and contact, and are versioned and accessible in supported languages.
2. A customer can decline optional WhatsApp/marketing while completing an order with printed documents.
3. Consent/withdrawal history is reproducible; withdrawal before dispatch blocks queued/retried optional messages.
4. Verified subject requests return only that person's authorized information; staff cannot export unrelated customer or other-bakery data.
5. Retention job respects a valid hold/minimum, removes eligible dependent copies and records the outcome without recreating the deleted profile in its audit payload.
6. Restoring a pre-withdrawal backup does not restart optional messages or make erased profiles available before privacy replay finishes.
7. Media is private; authenticated but unrelated staff cannot fetch another outlet/customer's private assets; customer photos never become public catalog assets by default.
8. Incident tabletop demonstrates ownership, immediate escalation and applicable notification clocks; provider contracts support cooperation.
9. Bakery/vendor roles, staff training, vendor records and legal approval are documented. Marketing must not advertise DPDP compliance before evidence supports it.

Implementation backlog and owners are integrated into cloud-development-sprint-plan.md under DPDP-001 through DPDP-011. These are new acceptance gates, not completed controls.
