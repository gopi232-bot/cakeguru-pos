// Kitchen tickets and tables: single queries. See README.md.
import { db } from '../../db.js';
import { outletSql } from '../../lib/report-filters.js';

export const cancelSlips = (p, range) =>
  db
    .prepare(
      `SELECT created_at, kot_no, counter_name, table_label, taken_by, items FROM kots WHERE kind = 'cancel' AND business_date BETWEEN ? AND ? ${outletSql(p, 'outlet_id')} ORDER BY id`,
    )
    .all(range.from, range.to)
    .flatMap(k =>
      JSON.parse(k.items || '[]').map(i => ({
        at: k.created_at,
        kot: k.kot_no,
        counter: k.counter_name,
        table: k.table_label || '',
        name: i.name,
        qty: i.qty,
        by: k.taken_by || '',
      })),
    );
