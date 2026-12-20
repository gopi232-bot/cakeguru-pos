// Cakes: single queries. See README.md.
import { db } from '../../db.js';
import { rolesOf } from '../staff/rights.js';

// Kitchen staff who can be given a cake.
export const kitchenChefs = () =>
  db
    .prepare('SELECT id, name, roles FROM users WHERE active = 1 ORDER BY name')
    .all()
    .filter(u => rolesOf(u).includes('kitchen'))
    .map(({ id, name }) => ({ id, name }));
export const setChef = (o, chef) =>
  db.prepare("UPDATE orders SET stage = 'inprocess', chef_id = ?, chef = ?, chef_at = datetime('now','localtime') WHERE id = ?").run(chef.id, chef.name, o.id);
