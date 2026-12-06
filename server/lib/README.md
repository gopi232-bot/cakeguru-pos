# Shared helpers

Small helpers every feature may use. They hold no business rules of their own and never import from `server/features/` (`npm run structure` checks this).

- `money.js`: rounding to paise (`round2`), to whole rupees with a round-off (`toRupee`), quantities (`r3`) and rates (`r4`).
- `dates.js`: today in the shop's time, adding days, short dates, minutes between two times.
- `http.js`: errors with a status (`HttpError`, `need`), the route wrapper `h`, cookies and upload limits.
- `text.js`: escaping HTML and cleaning typed text.
- `report-filters.js`: what every report shares: date ranges, outlets, order types, columns, totals, tax columns and how a cell is shown.
- `xlsx.js`: writing and reading Excel files without an outside package.
