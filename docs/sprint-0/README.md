# Sprint 0 — discovery and decisions

Started: 29 October 2026 (Asia/Kolkata)
Status: In progress. Technical discovery captured; business decisions and operator demonstrations pending.

## Deliverables

- [Decision log and permission matrix](decision-log.md)
- [DPDP privacy readiness and new release gates](../dpdp-compliance-review.md)
- [Combined roles and temporary outlet/shift cashier access](role-combinations-and-shift-access.md)
- [Latest cashier tiles, finance-only actions and local execution decisions](cashier-finance-and-local-development.md)
- [Confirmed HO setup, quote, advance and actual-weight invoice workflow](confirmed-order-and-onboarding-workflow.md)
- [Technical baseline and retained feature inventory](baseline-and-scope.md)
- [Six workspace sketches and acceptance walkthroughs](workspace-walkthroughs.md)
- [Cloud, capacity, hardware and integration checklist](operational-readiness.md)
- [Machine-readable schema, route and reconciliation inventory](technical-inventory.json)
- Repeatable discovery tool: ../../scripts/sprint0-inventory.mjs

## Sprint backlog status

| Task | Work completed | Remaining / owner |
|---|---|---|
| CG-001 locations/access | HO dashboard first-login outlet setup and admin-created outlet staff confirmed | Required fields/code policy, branch grants and shared identity details remain |
| CG-002 money/settlement | All-sale biller-issued invoices, cashier tile queue, 25% minimum advance and finance-only refunds/unpaid cancellation confirmed | Weight/rate, series, finance execution controls, stock timing and EOD unpaid policy remain |
| CG-003 sketches | Six text wireframes and review scenarios prepared | Operator review; interactive prototype and actual-device demonstration remain pending |
| CG-004 legacy baseline | 75 tables/264 static route declarations inventoried; read-only aggregate snapshot, schema/index/FK inventory and source fingerprints captured | Operator demonstrations, enabled-feature confirmation and richer synthetic fixtures |
| CG-005 environment/readiness | User confirms local development now, eventual cloud product | Cloud provider/budget/provisioning deferred; prepare isolated local environment |
| CG-006 devices/providers | Hardware and provider checklist prepared | Actual device models, label sizes and sandbox/WhatsApp setup |

## Findings affecting the next sprint

1. Workspace has no Git repository. Source-control initialization, remote ownership and secret/data exclusions are prerequisites for collaborative changes. No repository or remote was created during discovery.
2. Three outlets exist, but only outlet 1 has a code (GN); none currently has a supplying-kitchen link. Match actual business names/codes before configuring dispatch.
3. Database contains only two orders. Current records cannot validate historical scale, full transfer workflows or complicated financial cases.
4. Core SQLite checks pass; this does not establish correct business behavior or safe live migration.
5. Missing test script/CI and application-startup migrations remain Sprint 1/2 concerns.

## Safe discovery procedure

Run `node scripts/sprint0-inventory.mjs` from the project folder. To inspect an isolated snapshot, use `--database <path> --output <path>`.

The tool opens SQLite read-only, uses query_only and a read transaction, and deliberately avoids importing application initialization. It reads schema/counts/aggregate totals and filesystem sizes. It does not print/export customer or staff rows, settings values, credentials or file contents. Normal SQLite read locking/shared-memory coordination can occur; there are no business-data writes. Capture timestamps matter if another process is changing the database.

Do not use application startup against the working database to perform discovery: it initializes schema, seeds and schedules. Use an isolated database and mocked providers for later demonstrations. Do not copy live credentials into fixtures.

## Exit gate

Sprint 0 is complete only when P0 business decisions are resolved, launch scope and sketches are accepted, baseline workflows have been demonstrated, capacity assumptions recorded, and cloud/device owners identified. Remaining decisions are tracked, not silently treated as approved defaults. Independent Sprint 1 tooling work may begin after the user requests it; domain work remains dependent on the relevant decisions.
