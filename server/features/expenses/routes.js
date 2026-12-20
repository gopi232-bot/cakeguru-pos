// Expenses: the requests. Each handler is in service.js. See README.md.
import { h } from '../../lib/http.js';
import { deleteExpensesById, getExpenses, getStaffNames, postExpenses } from './service.js';

// Expenses (paid from the till or elsewhere)
export function registerExpenses(app) {
  // Names only, for "served by" on a bill.
  app.get('/api/staff-names', h(getStaffNames));
  app.get('/api/expenses', h(getExpenses));
  app.post('/api/expenses', h(postExpenses));
  app.delete('/api/expenses/:id', h(deleteExpensesById));
}
