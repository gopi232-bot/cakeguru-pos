# Products

The menu: items, their prices and GST rate, categories (departments), bundles, and the Excel menu upload (R78).

- `routes.js`: `/api/products…`, `/api/bundles…`, `/api/bundle-price`, `/api/departments…`. Stock changes on an item (`/api/products/:id/stock`) are in the `stock` feature.
- `service.js`: what an item may hold, reading items as a shop sells them (`productRows`, `productById`), seasons and departments.
- `bundles.js`: saving a bundle and working out its price.
- `taxes.js`: GST on a bill line, including a bundle's parts at their own rates (`gstOf`, `lineTaxes`).
- `menu-sheet.js`: the Excel format, the current menu as a file, and the upload: check first, save only on confirm. The format file is `server/assets/menu-upload-format.xlsx`; change it together with `MENU_SHEET`.
