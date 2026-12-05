# Technical debt list

Started 5 Dec 2026 (sprint plan "Sprint Plan to Reach 7/10", Sprint 0), at commit 8748cb3.

**How it works.** One item is fixed every week, from Sprint 0 on. When an item is fixed, move it to "Fixed" at the bottom with the date and the commit. New debt found while working goes on the list the same day. An item marked **blocks 7** stops a parameter reaching 7; Sprint 11's done check needs none of those left.

Each item says what is wrong, why it matters, and which sprint of the plan fixes it. "Any week" means it is small enough to be a weekly fix.

## Open

| # | What is wrong | Why it matters | Parameter | Blocks 7 | Fixed in |
|---|---|---|---|---|---|
| D1 | `server/index.js` is 8,998 lines and `public/app.js` 7,364. Routes, rules and SQL sit together | Hard to change one feature without risk to another; AI tools cannot read a whole feature at once | Modularity, separation of concerns, coupling, maintainability, context | Yes | Sprints 4 to 6 |
| D2 | Wrong-PIN and wrong-password counts (`pinFails`, `loginFails` in `server/index.js`) are kept in memory. A restart clears them, and an address is tidied only when it comes back | Someone guessing PINs gets a fresh start after a restart; the maps can grow | Rate limiting (to 8), memory leaks | Yes | Sprint 1 |
| D3 | Errors go to `console.error` (21 calls in `server/`). The shop package appends everything to one `data/server.log` that is never trimmed | No time, user or request ID on a line; the file grows for ever; nothing checks it never holds a phone number | Logging | Yes | Sprint 1 |
| D4 | Nothing reports a stopped till, a failed backup or a full disk. Sites report sales only once linked, and none is linked | A problem at a shop is found when staff phone | Observability, monitoring | Yes | Sprint 1 |
| D5 | The off-site backup copy is optional (`server/backup.js`), and no restore has ever been practised and written down | A dead shop PC could take the only copy with it | Disaster recovery (to 8) | Yes | Sprint 1 |
| D6 | Only one doubled money request is tested (a part payment). Bill save, cake advance, pickup settlement, refund and day close are not tested twice | The request key may not cover them all | Idempotency | Yes | Sprint 1 |
| D7 | Outside calls (WhatsApp, Razorpay) wait 15 seconds; only WhatsApp retries; there is no circuit breaker; the cloud sender has its own back-off | A slow outside service can keep a till waiting, and failures are handled three different ways | Retries, circuit breakers, graceful degradation | Yes | Sprint 2 |
| D8 | Reminders, scheduled reports and messages run on timers inside the app (8 timers) with no jobs table | A restart forgets where they were; failures are not listed | Async / background jobs | Yes | Sprint 2 |
| D9 | One 12 MB JSON limit for every route; photos are stored at full size; import files are not cleaned up on purpose | Memory and disk use are not bounded | Resource management | Yes | Sprint 2 |
| D10 | The open cart lives only in the page. A refresh or a dropped connection loses what was typed | Lost work at the counter in a rush | Graceful degradation | Yes | Sprint 2 |
| D11 | Schema changes are 153 `addColumn` lines in `server/db.js`, with no `schema_version` and no backup taken before them | An update cannot say what state a shop's database is in, and cannot be undone | Database migrations, backward compatibility | Yes | Sprint 3 |
| D12 | No linter or formatter, and no coverage figure | Simple mistakes reach review; nobody knows how much code the 271 tests touch | Maintainability, test coverage | Yes | Sprint 3 |
| D13 | Most reports filter on `date(o.created_at)`, which cannot use the `created_at` index. Only 14 indexes exist | Reports slow down as years of bills build up (see the timings in `docs/quality-scores.md`) | Indexing, query optimisation, performance | Yes | Sprint 7 |
| D14 | Shop list APIs return every row and the browser pages them (R76). Only the operator lists page on the server (R129) | Lists slow down and use memory as data grows | Pagination | Yes | Sprint 7 |
| D15 | Menu, prices and settings are read from the database on every request; month reports add up every bill again | Wasted work on every request | Caching | Yes | Sprint 7 |
| D16 | No browser tests; the five money flows are tested only through the API | A screen can break with every test green | Test coverage | Yes | Sprint 8 |
| D17 | No tagged releases. The shop package is built from whatever is in the folder, and the update step has no automatic way back | A bad update at a shop needs a manual repair | CI/CD, deployment | Yes | Sprint 8 |
| D18 | API routes are not written down; errors come back in more than one shape; only the cloud sync uses `/v1/` | Old Android apps can break when a route changes | API design and versioning | Yes | Sprint 8 |
| D19 | No privacy notice, no way to export or remove one customer, phone numbers are not masked in exports | DPDP Act 2023 | Privacy and compliance | Yes | Sprint 9 |
| D20 | Checks on amounts, phones, GSTINs and dates are written route by route, not one helper per kind | A route can be missed | Input validation (to 8) | Yes | Sprint 9 |
| D21 | Cloud tests run on PostgreSQL only by hand (`npm run test:cloud`, needs `.env.cloud`); the new operator lists (R129) have never run there | Tenant separation is proved on SQLite but not every table on PostgreSQL | Tenant separation | Yes | Sprint 10 |
| D22 | Multi-site sync is tested only on temporary databases on one computer | Distributed consistency is not proved | Distributed consistency | Yes | Sprint 10 |
| D23 | 6 commits on the local `master` are not on GitHub; nothing goes through a pull request; GitHub's free plan does not allow branch protection on a private repository | Nobody else checks the work, and GitHub does not hold the latest code | Code review, version control | Yes | Sprint 0 (needs the owner) |
| D24 | Support depends on one person; no support plan or "what to do if" sheet | A shop is stuck when that person is away | Long-term ownership | Yes | Sprints 2 and 9 |
| D25 | Two different rules carry the number **R86** in `docs/business-rules.md`: the sponges on the bake list (7 Nov) and the finance prototype (5 Nov). Tests use "R86" for both | A rule number should point to one rule | Documentation | No | Any week (owner to agree the new number) |
| D26 | `HANDOVER.md` section 12 is a long dated log, newest mixed with oldest (the stale test count in section 4 was fixed on 5 Dec 2026) | A new developer reads stale numbers first | Context of the codebase | No | Any week |
| D27 | `README.md` and `docs/manuals/*` are partly out of date on roles and flows (HANDOVER section 12 says so) | Misleads new staff and developers | Documentation | No | When the owner asks |
| D28 | Old names stay in internal places: `data/cakeguru.db`, package name `cake-guru-pos`, `cg_` WhatsApp templates, `cg-` service worker versions | Confusing for a second bakery's support; renaming must be add-then-remove so nothing breaks | Backward compatibility | No | Any week, one name at a time |
| D29 | The demo server once stopped with exit code 4 and no logged reason (HANDOVER section 11) | Unknown cause | Error handling | No | Sprint 1 (logging will catch it) |
| D30 | The 3-year test database leaves out estimates, returns, cancelled and due bills, tables, KOTs, purchases and finance records, and closed days carry no stored summary | Reports on those areas are not timed on 3 years of data yet | Performance | No | Sprint 7 (add before timing those reports) |
| D31 | The **Cash drawer (Z reports)** report takes about 10 minutes for one outlet's year on the 3-year test database (19 seconds on a small one). It grows with every trading day | An owner or finance person opening a year's drawers waits minutes and may think the till has hung | Performance, query optimisation | Yes | Early: a weekly fix from Sprint 1, before Sprint 7 |

## Fixed

| # | What was fixed | Date | Commit |
|---|---|---|---|
| D26 (part) | `HANDOVER.md` section 4 now gives the current test count | 5 Dec 2026 | Sprint 0 commit |
| — | Cake Guru's one-off finance scripts left the product (the review's technical-debt task, R124) | 1 Dec 2026 | before 8748cb3 |
