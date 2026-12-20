# Day close

The cash drawer and the business day: opening a drawer, cash moved in or out, closing it with a count (R30, R31), the Z report, Start of Day, End of Day (prepare, reject, approve, reopen), late sales and the dashboard home that shows every outlet's day.

- `routes.js`: `/api/drawer/...`, `/api/dashboard`, `/api/day`, `/api/day/start`, `/api/day/eod/...`, `/api/day/reopen`, `/api/day/history`, `/api/day/:date/report`.
- `service.js`: the rules behind them, including `zReport` (also used by the reports) and the End of Day sheet.
- `data.js`: single queries.
- `deps.js`: what this feature still takes from `server/index.js` (stock moves). Sprint 6 moves those.
