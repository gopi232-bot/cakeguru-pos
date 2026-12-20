# Migrations (R142, R143)

Every change to a table, for the shop and for the cloud, is a numbered file here. Each runs once.

- `shop/NNNN-what-it-does.sql`: the shop's SQLite database.
- `cloud/NNNN-what-it-does.sql` and `cloud/NNNN-what-it-does.pg.sql`: the BakeWise cloud, one file for SQLite and one for PostgreSQL, always with the same number.

## Adding one

1. Take the next number, with no gaps: `0002-orders-delivery-slot.sql`.
2. Write plain SQL. Do not write `BEGIN` or `COMMIT`, because the app runs each file inside its own transaction. If the file fails, nothing in it is kept and the app does not start.
3. Run `npm run migrations:lock` to add its checksum to `checksums.json`.
4. Run it against the 3-year test database and a copy of a real shop's database: `npm run schema:check -- tmp/big/3years.sqlite <a copy>`. Both must end at the same version, with the same tables as a new database.
5. Add a test, and update `docs/business-rules.md` if behaviour changes.

## Never

- **Never edit or delete a file that has been merged.** It has already run on shops. Fix it with a new file. `npm test` refuses an edited one, and the app logs an error.
- **Never remove or rename a column or an API field in one step** (AGENTS.md). Add the new one, move the code over, and remove the old one a release later.
- **Never change the old setup code** to alter a table: the `addColumn` lines in `server/db/setup-…` (in `server/db.js` until Sprint 6) and the `CREATE TABLE IF NOT EXISTS` lines in the modules. That code is frozen as `0001-baseline`.

Before a new migration runs on a database that has bills in it, the app takes a backup named `cakeguru-…-migration.db`. The cloud does the same before a migration runs on a cloud that holds records.
