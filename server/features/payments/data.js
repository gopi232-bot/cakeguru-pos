// Payments and refunds: single queries. See README.md.
import { db } from '../../db.js';

// Finance holds this money, so it stays out of the shop's drawer and day figures.
export const financeSettled = id => db.prepare('UPDATE payments SET finance_settled = 1, drawer_session_id = NULL WHERE id = ?').run(id);
