# The BakeWise cloud

How a shop computer and the BakeWise cloud work together (R69 to R75, R114 to R132), and the cloud's own pages.

- `routes.js`: `/api/sync/…`, `/api/hub/…`, `/api/cloud/…`, `/api/status/light`, `/api/outside…`.
- `service.js`: `openCloud` (called once when the app starts) opens the parts this computer needs: a shop's sender, or the cloud's store, logins and billing. Also the status light.
- `head-office.js`: a bakery owner's sign-in at `/cloud` (R117).
- `bakery-export.js`: taking one bakery out and putting it back (R118).
- `billing.js`: BakeWise's own screens and its invoices to bakeries (R120).

The engines behind these are still in `server/`: `sync-site.js`, `sync-hub.js` and the `hub-…` files (D37).
