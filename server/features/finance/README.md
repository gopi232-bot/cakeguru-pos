# The finance workspace

The page at `/finance`: supplier bills, payroll, expenses, budgets and outlet collections.

- `routes.js`: `/api/finance/…` (`registerFinanceWorkspace`).
- `service.js`: the stored records, who sees what, a cashier's submissions, and every request (`financeHandlers`).
- `month-opening.js`: opening balances for a month.
- `bulk-upload.js`, `salary-upload.js`: Excel uploads: check first, save only on confirm.

The sums (`public/finance-prototype-model.js`) are shared with the page itself.
