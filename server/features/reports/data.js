import { db } from '../../db.js';

// A report as it was when a saved report ran (the report inbox).
export const savedRunModel = id => db.prepare('SELECT model FROM report_runs WHERE id = ?').get(id);
