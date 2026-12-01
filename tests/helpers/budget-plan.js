// A made-up detailed budget plan, in the shape the finance workspace stores one, for the budget tests.
export const MAIN = { people: 'People', premises: 'Premises', purchases: 'Purchases and suppliers', admin: 'Administration' };
export const line = (id, main, sub, name, amount, costCategory) => ({ id, main, sub, name, location: 'All locations', amount, frequency: 'Monthly', costCategory });
export const lines = () => [
  line('wages', MAIN.people, 'Salaries', 'Team wages', 1200, 'Salaries'),
  line('auditor', MAIN.people, 'Professional services', 'Auditor', 100, 'Other expenses'),
  line('rent', MAIN.premises, 'Rent', 'Shop rent', 500, 'Rent'),
  line('stock', MAIN.purchases, 'Ingredients', 'Ingredient purchases', 2000, 'Purchases'),
  line('papers', MAIN.admin, 'Office', 'Stationery', 420, 'Other expenses'),
];
export function addPlan(state, month = '2026-10', planLines = lines()) {
  (state.commitmentPlans ||= []).push({ id: `plan-${month}`, month, sequence: state.commitmentPlans.length + 1, lines: planLines,
    total: planLines.reduce((n, l) => n + l.amount, 0) });
  return state;
}
