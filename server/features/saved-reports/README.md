# Saved and scheduled reports

Reports a person keeps, the ones emailed on a schedule, and the report inbox.

- `routes.js`: `/api/saved-reports…`, `/api/report-runs…`.
- `service.js`: when a report is next due, running it and emailing it. The report itself is built by `reports`.
