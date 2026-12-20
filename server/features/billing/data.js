// Billing: single queries. See README.md.
import { db } from '../../db.js';
import { rolesOf } from '../staff/rights.js';

export const billerRows = () =>
  db
    .prepare(
      "SELECT u.id, u.name, u.roles, o.name AS outlet FROM users u LEFT JOIN outlets o ON o.id = u.home_outlet WHERE u.active = 1 AND (',' || u.roles || ',') LIKE '%,biller,%' ORDER BY u.name",
    )
    .all()
    .map(u => ({ id: u.id, name: u.name, outlet: u.outlet || '', on: rolesOf(u).includes('cashier') }));
