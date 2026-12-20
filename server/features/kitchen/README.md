# Kitchen tickets and tables

Kitchen order tickets (KOTs), the counters they print at, the live kitchen's board (R79) and dine-in tables.

- `routes.js`: `/api/kots…`, `/api/kitchen-counters…`, `/api/tabs…`.
- `service.js`: making and printing tickets (`makeKots`), accepting and finishing them, and the counters.
- `tables.js`: open tables: adding a round, cancelling an item or a table, and billing it.
- `data.js`: cancelled slips, which the reports use through `service.js`.

The cake kitchen board is in `cakes`.
