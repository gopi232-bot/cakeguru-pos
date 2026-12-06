# Staff and sign-in

Who works at the bakery, what each person may do, and how they sign in.

- `rights.js`: roles and rights (R1, R2, R8, R35, R51, R82). Rules only.
- `access.js`: the rights check on every request: which permission and rights a request needs, approval by another person's PIN, switched-off features (R60), and the role used for each bill (R1).
- `sign-in.js`: PIN sign-in at the till, password and one-time codes on the dashboard, sessions, trusted devices and the first owner (R122). Wrong PINs and passwords are counted in the database (R133).
- `staff.js`: the time clock, timesheets, and adding or changing staff, with their history.
- `routes.js`: the requests (`/api/auth/…`, `/api/devices…`, `/api/time…`, `/api/timesheets`, `/api/time-entries…`, `/api/staff…`, `/api/rights`).
- `data.js`: the `users`, `sessions`, `devices`, `device_codes`, `time_entries` and `staff_audit` tables.
- `deps.js`: what this feature needs from others, passed in by `server/index.js` (the plan, rate limits, the tax-rate check, and a few facts about bills and suppliers for the rights check).

For other features: `can`, `rolesOf`, `rightsOf` and the other checks from `rights.js`; `userView`, `findUserByPin`, `setPin` from `sign-in.js`; `clockStatus`, `entryHours` from `staff.js`.
