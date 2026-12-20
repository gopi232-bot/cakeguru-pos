// BakeWise POS — single-page front end. No build step; talks to the JSON API in server/index.js.
// The same code runs two apps: the POS (/, counter and kitchen of one outlet, PIN sign-in on trusted devices)
// and the dashboard (/dashboard, owners, managers and the office, password sign-in from anywhere).
// Each screen is its own file in public/app/ (Sprint 6, R145). This file only loads them, in this order, and starts the app.
import './app/basics.js';
import './app/api.js';
import './app/dialogs.js';
import './app/payment.js';
import './app/sign-in.js';
import './app/navigation.js';
import './app/shared.js';
import './app/item-pickers.js';
import './app/printouts.js';
import './app/order-detail.js';
import './app/today.js';
import './app/cart.js';
import './app/pos.js';
import './app/pos-bill.js';
import './app/pos-tables.js';
import './app/orders.js';
import './app/production.js';
import './app/customers.js';
import './app/wholesale.js';
import './app/wholesale-orders.js';
import './app/products.js';
import './app/report-lists.js';
import './app/reports.js';
import './app/cash-drawer.js';
import './app/staff.js';
import './app/settings.js';
import './app/outlets.js';
import './app/day.js';
import './app/stock.js';
import './app/home.js';
import './app/cake-order.js';
import './app/cake-kitchen.js';
import './app/bill-extras.js';
import './app/kitchen-tickets.js';
import './app/money-screens.js';
import './app/sites.js';
import './app/stores.js';
import './app/stores-forms.js';
import './app/stores-tabs.js';
import './app/stores-buying.js';
import { $, esc } from './app/basics.js';
import { printHtml, shopHead } from './app/printouts.js';
import { boot } from './app/sign-in.js';
import { initTables } from './tables.js';

// R76: every table gets paging, filters, Print / PDF and CSV. CSV follows the same right as report downloads.
initTables({ print: printHtml, head: shopHead });
boot().catch(err => {
  $('#view').innerHTML = `<div class="empty">⚠️ Can't reach the server: ${esc(err.message)}</div>`;
});
