# Technical baseline and retained scope

Captured 29 October 2026; exact UTC capture time and SHA-256 source fingerprints are in technical-inventory.json. These findings describe the local database only, not an external production deployment.

## Observed baseline

| Item | Result |
|---|---|
| Node available | v26.1.0; project declares >=22.13; pin a supported runtime during Sprint 1 |
| Database tables | 75 user tables |
| Static API declarations | 264; regex inventory excludes middleware/dynamic route construction |
| SQLite quick_check | ok |
| Foreign-key violations | 0 reported by foreign_key_check |
| Products / cake flavours | 804 / 107 |
| Outlets / users | 3 / 4; identities not exported |
| Orders / payment rows | 2 / 4 |
| Observed order period | 28 October 2026, 21:02:29–21:20:58 legacy local timestamps |
| Recorded order totals / paid | INR 3,210 / INR 3,210 |
| Signed payment totals | Cash INR 3,150; UPI INR 60 |
| Per-order paid vs payment-sum discrepancies | 0 using absolute tolerance > INR 0.011 |
| Outlet-stock rows / negatives | 804 / 0; product-specific snapshot retained |
| Stock movements / expiry batches | 0 / 0; ledger/batch reconciliation not established |
| Indents / material transfers | 0 / 0 |
| Uploads | 3 files; 382,286 bytes |
| Backup directory | 18 files; 7,758,624 bytes; observed files, not proof of restorable backups |
| Git repository | Not present in workspace discovery |

Money above is an aggregate diagnostic; it is not an audit of tax, settlement, refund or wholesale correctness. Zero violations in a tiny dataset do not demonstrate concurrency safety. No live provider configuration values were read or copied. The current snapshot may change if the existing server remains active.

## Location mapping discovered

| Existing ID | Existing code | Kind | Supplied by |
|---|---|---|---|
| 1 | GN | shop | Not configured |
| 2 | Missing | shop | Not configured |
| 3 | Missing | kitchen | Not configured |

Do not assign handwritten codes directly as database IDs. Preserve legacy IDs in migration mapping; configure business code and supplying-kitchen relationships only after confirmation.

## Retain/defer matrix

P = preserve by default in migration design; launch enablement remains unconfirmed. Data presence does not imply use or complete test coverage.

| Domain | Observed evidence | Default scope / validation |
|---|---|---|
| Walk-in/future sales | 2 orders, 8 lines, 4 payment rows | P; demonstrate checkout and split payment |
| Cake builder/menu | 107 flavours, 30 addons, 2 templates, 6 sizes | P; validate specifications and advances |
| Cake/icing board | Routes/UI present | P; new date/scope rules need implementation |
| Products/outlets | 804 products, 3 outlets | P; configure actual menus/branches |
| Stock/expiry/production | Balances present; no movements/batches | P; synthetic movement/expiry demonstrations required |
| Dispatch/indents | Tables/routes; no indents or slots | P; new demand/dispatch/receipt fixtures |
| Raw materials/recipes/purchases | Tables exist; no records in observed material/purchase tables | P; business enablement and parity scope need confirmation |
| Tables/KOT | 2 counters, 2 KOTs; no open tabs | P; demonstrate rounds, final bill and cancellation |
| Business day/drawer | 1 business day, 1 drawer session | P; closing/late-sale rules need operator demonstration |
| Wholesale | 1 menu; no standing orders/portal users | P; accounts/terms/invoices/credits need synthetic fixtures |
| Loyalty/offers/bundles | Supporting tables/code; no bundles/discount rows | P; enablement and edge cases need confirmation |
| Shop/portal/payment links | UI/routes present; no payment requests or portal users | P; enabled launch functions not established |
| WhatsApp/report email | Code exists; no WhatsApp rows or saved reports | P; provider/template readiness pending |
| Staff/time clock | 4 users; no time entries | P; real role/branch assignments pending |
| Refunds/audit/reports/GST | Report/API code, 1 order-audit row | P; expected financial fixtures need owner review |

## Discovery limits and follow-up

The inventory records every table's columns, indexes, foreign keys and row count plus declared method/path/source line for each route. It does not yet prove complete route permission coverage, classify every configuration flag or identify production-active integrations. Existing regression examples must be recreated with synthetic people and mocked providers; copying customer records is unnecessary.

Next technical tasks: build isolated legacy characterization harness, create representative fixtures for missing domains, map each aggregate to target PostgreSQL schema, and repeat reconciliation at migration rehearsal. Any source/data changes after this snapshot require a new timestamped baseline. Review ledger conservation and orphaned/private media during later migration tests.
