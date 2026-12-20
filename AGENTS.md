# Instructions for coding agents

**Read `HANDOVER.md` first, all of it, before changing anything.** Then read `docs/business-rules.md` Parts 1 and 2, the source of truth for how the app behaves.

Short version of what matters most:

- Two apps, POS and dashboard, on one codebase. No rewrite. Make changes in this codebase. Do not add a framework or a separate product, and keep the counter app on SQLite. The one approved exception to "one server" is `docs/multi-site-sync-plan.md`: the same app on site computers plus one cloud copy per bakery (R69 to R75, not built yet). The cloud side may use hosted PostgreSQL, and only the cloud side (R112, `docs/national-plan.md`).
- BakeWise and Cake Guru are separate companies. BakeWise is the product, sold to many bakeries. Cake Guru is its first client, not the product. Never build logic around Cake Guru's own needs. Anything general (menus, roles, tax, outlets, teams, bake list, receipts, approvals and so on) is a setting each bakery can change. Cake Guru's way of working is configuration data and is never hard-coded. If an existing rule looks Cake Guru-specific, say so and propose a setting (owner, 1 Dec 2026).
- Never delete `data/cakeguru.db`, and do not use reset, clean or discard to recover from a problem.
- Scripts that import `server/db.js` open the **live** database unless `DB_PATH` is set. `npm start` and `npm run dev` do too.
- Do not run `npm run demo:reset`. The demo holds the owner's test data. Try changes on a copy (`HANDOVER.md` section 4).
- Never write passwords, PINs or keys into code, documents, logs or chat, and do not open the sign-in files in `data/`.
- Commit or push only when the owner asks.
- Every change to a table is a new numbered file in `server/migrations/` (read its README). Never edit or delete a migration that was merged, and never change the old `addColumn` and `CREATE TABLE IF NOT EXISTS` setup code (now in `server/db/`). A column or an API field is never removed or renamed in one step: add the new one, move over, and remove the old one a release later.
- New server code goes in a feature folder in `server/features/` (routes, service, data; read its README), shared helpers in `server/lib/`. Each staff screen is its own file in `public/app/`. A feature never imports another feature's data layer (`data.js` or `queries/`); it calls that feature's service (R145, checked by `npm run structure`). Some moved rules still read other features' tables in their own SQL (D35); do not add more.
- Before finishing: run `npm run check`, `npm run lint`, `npm run structure` and `npm test`, bump `VERSION` in `public/sw.js` if client files changed, and update the rules and tests for any behaviour change.
- The owner is a bakery owner, not a programmer. Explain things in plain words.
