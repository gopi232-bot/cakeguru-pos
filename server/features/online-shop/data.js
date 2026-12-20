// Online shop: single queries. See README.md.
import { db } from '../../db.js';

// Shops customers can collect from (and whose menus the online shop shows).
export const shopOutlets = () => db.prepare("SELECT * FROM outlets WHERE active = 1 AND kind = 'shop' AND online_pickup = 1 ORDER BY sort, id").all();
