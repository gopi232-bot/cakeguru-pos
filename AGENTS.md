# Instructions for coding agents

**Read `HANDOVER.md` first, all of it, before changing anything.** Then read `docs/business-rules.md` Parts 1 and 2, the source of truth for how the app behaves.

Short version of what matters most:

- Two apps, POS and dashboard, on one codebase. No rewrite. Make changes in this codebase. Do not add a framework or a separate product, and keep the counter app on SQLite. The one approved exception to "one server" is `docs/multi-site-sync-plan.md`: the same app on site computers plus one cloud copy per bakery (R69 to R75, not built yet). The cloud side may use hosted PostgreSQL, and only the cloud side (R112, `docs/national-plan.md`).
- Never delete `data/cakeguru.db`, and do not use reset, clean or discard to recover from a problem.
- Scripts that import `server/db.js` open the **live** database unless `DB_PATH` is set. `npm start` and `npm run dev` do too.
- Do not run `npm run demo:reset`. The demo holds the owner's test data. Try changes on a copy (`HANDOVER.md` section 4).
- Never write passwords, PINs or keys into code, documents, logs or chat, and do not open the sign-in files in `data/`.
- Commit or push only when the owner asks.
- Before finishing: run `npm run check` and `npm test`, bump `VERSION` in `public/sw.js` if client files changed, and update the rules and tests for any behaviour change.
- The owner is a bakery owner, not a programmer. Explain things in plain words.
