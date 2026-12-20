// Wholesale: single queries. See README.md.
import { db } from '../../db.js';
import { weekdayOf } from '../../lib/dates.js';

// Standing-order lines for a date that haven't become an order yet (per account and address).
export function pendingStanding(date) {
  return db
    .prepare(
      `
    SELECT s.customer_id, s.address_id, c.name AS customer_name, c.suspended, s.product_id, p.name AS product_name, p.category, s.qty
    FROM standing_orders s JOIN customers c ON c.id = s.customer_id JOIN products p ON p.id = s.product_id
    WHERE s.weekday = ? AND NOT EXISTS (
      SELECT 1 FROM orders o WHERE o.customer_id = s.customer_id AND o.type = 'wholesale'
        AND (COALESCE(o.address_id, 0) = COALESCE(s.address_id, 0) OR o.address_id IS NULL)   -- NULL: generated before addresses existed
        AND o.pickup_date = ? AND o.status != 'cancelled' AND o.notes LIKE 'Standing order%')`,
    )
    .all(weekdayOf(date), date);
}
