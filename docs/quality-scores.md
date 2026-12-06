# Engineering quality scores

The starting line for the sprint plan "Sprint Plan to Reach 7/10" (Sprint 0). It scores the parameters of the review "BakeWise POS: Plan to Reach 7/10 on Every Engineering Parameter" again, at **commit 8748cb3** (5 Dec 2026), using the review's own wording.

**What a 7 means** (from the review): a careful outside engineer would accept that area for a paid product used by several bakeries, with no known way for it to lose money, lose data or stay broken without you noticing.

**Who scored this and how.** The builder (an AI coding session) scored it from the code, the tests and the numbers below. It is a self-score, so it is not the proof: the plan ends with an outside re-score of the same list, and that score is the one that counts. Where the review said only "7 or above", this baseline says 7 unless something seen in the code clearly earns more, and those rows were spot-checked, not re-examined in depth.

**Where things stood:** 265 tests (264 pass, 1 skipped because it needs PostgreSQL), `npm run check` clean. `server/index.js` 8,998 lines, `public/app.js` 7,364 lines. Since the review (commit 7ee6468) the cloud side, multi-site Stage 1, module plans and the shop install package were built, and Cake Guru's one-off scripts left the product.

**Note on the count.** The review says 64 parameters but names 63: 39 below 7 and 24 at 7 or above. The plan says 22 are at 7 or above besides the three that go to 8, which makes 25. One parameter in the "7 or above" group is therefore unnamed. It is to be confirmed with whoever wrote the review, and added here; it does not change any score below.

## Measured on the 3-year test database

Built with `npm run testdata:3y` (`scripts/test-data-3years.mjs`): 299,999 bills from 5 Dec 2023 to 4 Dec 2026 across 3 outlets, 20,000 made-up customers, 724,964 bill lines, 342,188 payments, 617,612 stock movements, 3,288 closed days. The file is 257 MB. **It built in 70 seconds** (target: under 10 minutes).

Report timings, one year (1 Dec 2025 to 30 Nov 2026), signed in as the owner, on this computer:

| Report | Time | Under 2 s? |
|---|---|---|
| Staff sales | 0.6 s | Yes |
| Stock movements | 1.1 s | Yes |
| Items sold | 1.3 s | Yes |
| Transactions | 1.5 s | Yes |
| Payments | 1.5 s | Yes |
| Sales summary | 1.9 s | Just |
| GST summary | 3.8 s | **No** |
| Cash drawer (Z reports), one outlet's 365 drawers | **609 s (about 10 minutes)** | **No** |

The figures in each report matched the database (for example gross sales ₹9,23,85,506 for the year). The Z report is far too slow and gets worse every day a shop trades: on a small test database (5,000 bills, 3,288 drawers) it already took 19 seconds. It is debt item D31 and should be fixed early, not wait for Sprint 7. Times were taken on this computer with other work running, so treat them as rough.

These are the starting numbers for Sprint 7, whose done check is every report under 2 seconds.

## Scores

"Review" is the review's score at 7ee6468. "Now" is this baseline at 8748cb3. "Goal" is the plan's target. The sprint is where the plan lifts it.

### Security

| Parameter | Review | Now | Goal | Sprint | Evidence now |
|---|---|---|---|---|---|
| Authentication | 7+ | 7 | 7 | keep | scrypt PIN hashing, dashboard passwords with one-time codes, PINs only on trusted devices |
| Authorization | 7+ | 7 | 7 | keep | Deny-by-default rights map; the server checks every route (`requiredPerm`, `requiredRights`, `modules.guard`) |
| SQL injection | 7+ | 7 | 7 | keep | Values are bound parameters; built SQL only joins fixed fragments |
| XSS / CSRF | 7+ | 7 | 7 | keep | Strict Content-Security-Policy; foreign-origin writes refused |
| Secrets management | 7+ | 7 | 7 | keep | No secrets in code; `.env.example`; database address kept in the server's settings (R121) |
| Dependencies | 7+ | 7 | 7 | keep | Five dependencies; `npm audit --audit-level=high` in CI |
| Hallucinated packages | 7+ | 7 | 7 | keep | Every dependency is a known package (express, nodemailer, pg, qrcode, xlsx from SheetJS's own address) |
| Rate limiting | 7 | 7 | **8** | 1 | Limits exist, but counts are in memory and a restart clears them (debt D2) |
| Input validation | 7 | 7 | **8** | 9 | Checked on the server, route by route; no shared helper per kind of value (D20) |
| Row-level security / tenant separation | 3 | **6** | 7 | 10 | Built for the cloud since the review: every cloud table carries the bakery, PostgreSQL row-level security (R116, R121), cross-bakery tests in `tests/multi-site-hub.test.js`. Those tests run on PostgreSQL only by hand, and the new operator lists never have (D21) |
| Privacy and compliance | 6 | 6 | 7 | 9 | No privacy notice, export or removal of one customer, or masking (D19). Only counts of WhatsApp messages go to the cloud (R119) |

### Data and concurrency

| Parameter | Review | Now | Goal | Sprint | Evidence now |
|---|---|---|---|---|---|
| Transactions | 7+ | 7 | 7 | keep | `tx()` helper around every multi-step save |
| Data integrity | 7+ | 7 | 7 | keep | Foreign keys on; unique invoice number per outlet and month; money rounded by one helper (R28) |
| Locking / concurrency | 7+ | 7 | 7 | keep | WAL mode, busy timeout, single writer; "This bill changed" check on part payments (R114) |
| Schema design | 7+ | 7 | 7 | keep | Clear tables per area; bakery on every cloud row |
| Database migrations | 5 | 5 | 7 | 3 | 153 `addColumn` lines, no `schema_version`, no backup before (D11) |
| Database indexing | 6 | 6 | 7 | 7 | 14 indexes; reports filter on `date(created_at)`, which skips the index (D13). See the timings |
| Query optimization (N+1) | 6 | 6 | 7 | 7 | Not yet searched for loops of one query per row; see the timings |
| Caching | 5 | 5 | 7 | 7 | No cache for menu or settings; no daily summary table (D15) |
| Distributed systems consistency | 2 | **4** | 7 | 10 | Stage 1 built since the review: outbox per site, numbering per site, resent batches stored once (R114, R115). Tested on temporary databases on one computer only, and no shop is linked (D22) |

### Reliability

| Parameter | Review | Now | Goal | Sprint | Evidence now |
|---|---|---|---|---|---|
| Error handling | 7+ | 7 | 7 | keep | One handler returns refusals as messages; `HttpError` for expected refusals |
| Edge cases | 7+ | 7 | 7 | keep | Rule tests include what must not happen; closures, rounding, part payments covered |
| Idempotency | 5 | **6** | 7 | 1 | Built since the review: a request key on every money action, first answer kept 2 days (R114). Only a doubled part payment is tested (D6) |
| Fault tolerance | 6 | 6 | 7 | 2 | Billing runs on the shop PC without internet. No UPS, spare laptop or "what to do if" sheet yet |
| Graceful degradation | 6 | 6 | 7 | 2 | Billing goes on if the cloud is down (R115). No status light; cart lost on refresh (D10) |
| Retries, timeouts, backoff | 6 | 6 | 7 | 2 | 15-second timeouts; only WhatsApp retries; the cloud sender backs off on its own (D7) |
| High availability | 3 | **4** | 7 | 1, 10 | The shop package (since the review) starts with Windows and restarts the app 5 seconds after it stops. Not yet standard at a shop; no takeover drill; no cloud host chosen |
| Circuit breakers | 2 | 2 | 7 | 2 | None (D7) |
| Disaster recovery | 7 | 7 | **8** | 1 | Automatic and end-of-day backups, restore script, nightly whole-cloud backup (R127). Off-site copy optional; no restore drill written down (D5) |

### Architecture

| Parameter | Review | Now | Goal | Sprint | Evidence now |
|---|---|---|---|---|---|
| Domain modeling | 7+ | 8 | 7 | keep | R-numbered business rules with tests named after them; the review called this excellent |
| System design | 7+ | 7 | 7 | keep | One app, two faces; site plus cloud plan written and approved (R69 to R75, R112, R116) |
| Separation of concerns | 4 | 4 | 7 | 4 to 6 | Routes, rules and SQL together in `server/index.js` (D1). New cloud code went into its own modules |
| Modularity | 4 | 4 | 7 | 4 to 6 | The two big files grew since the review (8,629 to 8,998; 7,224 to 7,364) (D1) |
| Coupling and cohesion | 4 | 4 | 7 | 4 to 6 | Features read each other's tables directly (D1) |
| SOLID principles | 3 | 3 | 7 | 4 to 6 | Outside services called directly, not behind interfaces; the cloud sender takes a replaceable `fetch` |
| Scalability | 4 | **5** | 7 | 7, 10 | The model is now decided in writing (one SQLite per shop, one shared PostgreSQL cloud, R112, R116). No load test yet |
| Technical debt | 5 | 5 | 7 | 0 on | One-off scripts gone (R124); this debt list started today; the big files grew |
| Maintainability | 5 | 5 | 7 | 3 to 6 | No linter or formatter (D12) |
| Code duplication (DRY) | 6 | 6 | 7 | 4 | Shared helpers exist in `server/index.js` but are not in a library folder |
| Cost | 7+ | 8 | 7 | keep | Runs on the shop's own PC with no monthly cost; the cloud is the only running cost |
| Configuration | 7+ | 7 | 7 | keep | Per-bakery settings and module switches (R122, R126); nothing hard-coded for one bakery |

### Performance

| Parameter | Review | Now | Goal | Sprint | Evidence now |
|---|---|---|---|---|---|
| Load handling | 5 | 5 | 7 | 7 | No load test yet |
| Pagination | 5 | 5 | 7 | 7 | Operator lists page on the server (R129); shop lists still load every row (D14) |
| Performance optimization | 6 | **5** | 7 | 7 | Measured for the first time: most reports open in under 2 seconds on 3 years of data, but GST takes 3.8 seconds and the Z report about 10 minutes (D31) |
| Memory leaks | 6 | 6 | 7 | 1, 7 | Rate-limit maps tidied only when an address returns (D2); no long run watched |
| Resource management | 6 | 6 | 7 | 2 | 12 MB limit for everything; full-size photos (D9) |
| Async / background jobs | 6 | 6 | 7 | 2 | Timers, no jobs table (D8) |

### Operations

| Parameter | Review | Now | Goal | Sprint | Evidence now |
|---|---|---|---|---|---|
| Observability | 3 | 3 | 7 | 1 | Linked sites report sales and their last report time (R115, R128), but none is linked, and nothing reports version, backups, errors or disk (D4) |
| Logging | 4 | 4 | 7 | 1 | `console.error`; one never-trimmed log file in the shop package (D3) |
| Monitoring and alerting | 3 | 3 | 7 | 1 | No alerts of any kind (D4) |
| CI/CD pipelines | 6 | 6 | 7 | 8 | CI runs check, tests and audit on every push; no release step (D17) |
| Deployment strategies | 5 | 5 | 7 | 8 | The shop package has an update step but no automatic way back (D17) |
| Infrastructure as code | 5 | **6** | 7 | 8 | Since the review: a Windows install package and cloud Docker files in `deploy/`. Not timed on a clean PC; administrator steps not tried on a real shop PC |

### Quality and process

| Parameter | Review | Now | Goal | Sprint | Evidence now |
|---|---|---|---|---|---|
| Documentation | 7+ | 7 | 7 | keep | Business rules, handover, agent rules, manuals. Some parts stale (D25 to D27) |
| Requirements | 7+ | 8 | 7 | keep | Every behaviour has a numbered rule from the owner |
| Tests | 7+ | 7 | 7 | keep | 265 tests against the real API on temporary databases |
| Version control | 7+ | 7 | 7 | keep | Clean commits; but 6 commits are not on GitHub (D23) |
| Code review | 3 | 3 | 7 | 0 | No pull requests; nothing reviewed by a second person; branch protection not available on the current GitHub plan (D23) |
| Long-term ownership / support | 4 | 4 | 7 | 9 | One person; no support plan (D24) |
| Test coverage | 5 | 5 | 7 | 3, 8 | Tests grew from 196 to 265; coverage not measured; no browser tests (D12, D16) |
| API design and versioning | 5 | 5 | 7 | 8 | Only the cloud sync uses `/v1/`; no API document (D18) |
| Backward compatibility | 6 | 6 | 7 | 3, 8 | Old installations keep their data (R122); no written add-then-remove rule yet |
| Context of the whole codebase | 6 | 6 | 7 | 4 to 6, 11 | Good handover and rules; two very large files (D1) |

## Summary

- 63 parameters scored (one unnamed in the review, see the note at the top).
- **39 below 7**, the same number as the review at the older commit, though not the same scores. Up since the review: tenant separation 3 to 6, distributed consistency 2 to 4, idempotency 5 to 6, high availability 3 to 4, scalability 4 to 5, infrastructure as code 5 to 6. Down: performance optimisation 6 to 5, because it was measured for the first time.
- Lowest now: circuit breakers (2), SOLID (3), observability (3), monitoring (3), code review (3).
- Rate limiting, input validation and disaster recovery are at 7 and must reach 8.

## History

| Date | Commit | Scored by | Below 7 | Notes |
|---|---|---|---|---|
| 5 Dec 2026 | 8748cb3 | Builder (AI), self-score | 39 | Sprint 0 baseline |
