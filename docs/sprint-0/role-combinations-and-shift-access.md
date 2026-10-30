# Combined roles and temporary shift access

Confirmed direction: 29 October 2026. Incorporated into the development design; not implemented in the application yet.

## Business behavior

Roles are reusable permission templates, not mutually exclusive staff categories. An authorized admin can assign multiple roles to one individual, scoped to an outlet. A person with Biller + Cashier can issue an invoice and then collect it using the same personal login. Normal billing and collection remain distinct operations with their own audit events, even when performed by the same person.

For staffing shortages, admin can grant Cashier access to a biller for a particular outlet and shift. Set explicit start/end times, reason and approving identity. Automatically expire at the configured end; support immediate revocation. Permanent Biller + Cashier assignment remains available where the business operates that way regularly.

This refines “only cashier collects”: collection requires an active Cashier permission; it does not require that person to lack the Biller role. Do not force another login or another physical employee to collect the same person's invoice when combined access is authorized.

## Staff administration and workspace

Under HO → Settings → Outlets → Staff, show role templates, outlet scope and permanent/temporary assignment. For temporary cashier access, select staff, outlet, shift/end time and enter reason. Show active grants, future grants, expired/revoked history and who approved them. Admin controls assignment; ordinary staff cannot grant themselves cashier access.

Staff with combined roles see a **Billing / Cashier** workspace switch. Billing retains Today, New Sale and Cake Builder. Cashier retains pending invoice tiles and collection controls. Switching workspaces changes presentation only; every endpoint still checks current permissions. Show a visible “Cashier access until [time]” indicator for temporary grants. After expiry/revocation, remove collection controls and preserve the staff member's normal biller access.

## Scope and permission rules

Effective permission = active role assignments at the requested outlet, intersected with active staff/outlet access and explicit business restrictions. Use the server clock for grant validity, not the client clock. Outlet A's cashier grant cannot collect Outlet B invoices. A shift grant does not create an unbounded branch grant.

- Finance permissions remain separately assigned. Biller + Cashier grants no refunds or issued unpaid-invoice cancellation.
- Admin no-POS policy remains in force; adding a role must not silently bypass it. Admin manages assignments but does not gain collection access by doing so.
- Maker-checker controls for operations that explicitly require another person, such as approved EOD rules, remain independent of role combinations. Combined billing/collection permission does not bypass those controls.
- Grant modification and revocation require the same authorization as grant creation. Never accept role/expiry/outlet claims from client input without server validation.

## Data and API design

Extend role assignments to include `user_id`, `role_id`, `outlet_id`, optional `shift_id`, `valid_from`, `valid_until`, `granted_by`, `reason`, `revoked_at` and `revoked_by`. Enforce end > start and explicit end for temporary grants. Do not repurpose only the user's display name or one global role string for expiring outlet-specific access.

Suggested APIs: admin creates an outlet-scoped role assignment, lists assignments/history and revokes an assignment; current-user permissions endpoint returns effective grants and expiry for workspace rendering. All use the existing audit, schema and authorization infrastructure. Role assignment does not collect payment or modify an invoice.

Check grant validity on every collection mutation, including transaction-time recheck before recording the financial effect. Expired/revoked cashier access rejects new collection even if the browser still shows an old tile. Permission caching must invalidate on revocation and never outlive grant expiry. A scheduler can clean up history/display state but must not be required to enforce expiry.

Coordinate grant updates and collection authorization so a revoked grant cannot authorize a later posting. Requests committed before revocation remain valid historical transactions. If money was externally received but local posting fails after grant expiry, preserve/reconcile the actual receipt and route allocation to an authorized cashier/finance exception process; do not lose provider money or blindly repeat a charge.

Record biller/collector independently using the same immutable user ID where appropriate. Audit stores assignment ID, acting capability, outlet, timestamps, approver/reason, invoice/payment reference and correlation ID. Revoking a grant does not erase prior actions or change who collected the money.

## Backlog changes

| Story | Sprint | Deliverable |
|---|---|---|
| CG-309 | S3 | Multi-role, outlet-scoped permanent/temporary assignments; admin grant/revoke interface and history |
| CG-310 | S3 | Combined workspace switch, visible expiry and server-enforced expiry/revocation |
| CG-305 extension | S3 | Cross-outlet, expired/revoked grant, self-grant and finance-boundary negative tests |
| CG-403/404 extension | S4 | Same-person authorized invoice issue/collection; separate audit attribution and no duplicate effects |

Split implementation to fit sprint capacity; include schema changes and tests in estimates. These stories refine the earlier strict-person-separation assumption; they do not remove distinct workflow steps.

## Acceptance cases

1. Biller only: can issue invoice but collection is denied.
2. Biller + Cashier, same outlet: can issue and collect own invoice; separate created-by and collected-by events show the same individual.
3. Temporary cashier grant: works only within start/end time and assigned outlet; collection fails afterward without waiting for a timer.
4. Admin revokes access while a collection screen is open: uncommitted/new posting is reauthorized; stale UI cannot bypass revocation.
5. Grant for Outlet A: Outlet B collection is denied.
6. Combined roles: finance refund/cancellation denied without separate Finance authority.
7. Revoke Cashier: Biller continues to work; past receipts and audit history remain intact.
8. Ordinary staff cannot create or extend their own grant. Admin grant/revoke action records reason and operator.
9. Admin account remains barred from POS operations even if conflicting assignments are attempted.
10. Same invoice selected by multiple authorized cashiers still produces only valid single allocations; combining roles does not weaken idempotency.
