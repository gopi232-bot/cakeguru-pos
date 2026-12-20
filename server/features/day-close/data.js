// Day close: single queries. See README.md.
import { db } from '../../db.js';
import { requestContext } from '../../platform/context.js';

// The bills that count as sales in a drawer's time (R30): walk-in bills when made, orders when handed over and billed.
export const drawerBills = s =>
  db
    .prepare(
      `SELECT id, type, bill_kind, total, tax, fulfilled_at FROM orders WHERE outlet_id = ? AND status NOT IN ('cancelled', 'quote')
  AND CASE WHEN type = 'sale' THEN created_at ELSE fulfilled_at END BETWEEN ? AND COALESCE(?, datetime('now','localtime'))`,
    )
    .all(s.outlet_id, s.opened_at, s.closed_at);
export const openDrawer = (outlet = requestContext().outletId) =>
  db.prepare('SELECT * FROM drawer_sessions WHERE closed_at IS NULL AND outlet_id = ? ORDER BY id DESC LIMIT 1').get(outlet);
// Like a bank: the day is opened in the morning and closed by the closing staff (maker) and a manager
// (checker). Sales after the close are allowed but recorded as late sales of the closed day. Once the
// roll-over time passes, nothing can be sold until the next day is started — or, if a day was never
// closed, until its End of Day is done.
export const currentDay = (outlet = requestContext().outletId) =>
  db.prepare('SELECT * FROM business_days WHERE outlet_id = ? ORDER BY id DESC LIMIT 1').get(outlet);
export const dayEvent = (dayId, kind, by, note = null, data = null) =>
  db
    .prepare('INSERT INTO day_events (day_id, kind, by_name, note, data) VALUES (?, ?, ?, ?, ?)')
    .run(dayId, kind, by, note, data ? JSON.stringify(data) : null);
export function clockedIn() {
  return db
    .prepare('SELECT t.*, u.name FROM time_entries t JOIN users u ON u.id = t.user_id WHERE t.clock_out IS NULL AND t.outlet_id = ? ORDER BY t.clock_in')
    .all(requestContext().outletId);
}
