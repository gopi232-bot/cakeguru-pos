// The detailed budget plan: approvals, roll-up, removal, the supplier-based purchase budget and the salary line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyWorkspace } from '../public/finance-workspace-model.js';
import { activeCommitmentPlan, commitmentActuals } from '../public/finance-commitments-model.js';
import { initializeMonthly, monthlyRecord, ownerSnapshot, budgetPlan, vendorBudgetRows } from '../public/finance-monthly-model.js';
import { workspaceFor } from '../server/features/finance/service.js';
import { PEOPLE } from '../public/finance-prototype-model.js';
import { addPlan, line, lines, MAIN } from './helpers/budget-plan.js';

const fresh = (planLines = lines()) => addPlan(initializeMonthly(emptyWorkspace('2026-10-01')), '2026-10', planLines);
const outlet = 'Central kitchen';

test('R92 a plan applies from its month onward and only the Owner and Finance receive it', () => {
  const state = fresh();
  assert.equal(activeCommitmentPlan(state, '2026-09'), null);
  assert.equal(activeCommitmentPlan(state, '2026-10').total, 4220);
  assert.equal(activeCommitmentPlan(state, '2026-11').total, 4220);
  assert.deepEqual(workspaceFor(state, PEOPLE.purchase).commitmentPlans, []);
  assert.deepEqual(workspaceFor(state, PEOPLE.vengikkal).commitmentPlans, []);
});

test('R92 item changes require the Owner; expense costs roll up once and ambiguous older costs stay visible', () => {
  const state = fresh();
  state.expenses.push({ id: 'older', date: '2026-10-02', category: 'Other expenses', description: 'Unclassified older cost', amount: 30, outlet });
  monthlyRecord(state, PEOPLE.finance, 'budgetRequest', { scope: 'commitments', key: 'auditor', month: '2026-11', amount: 150 }, '2026-11-05');
  assert.equal(activeCommitmentPlan(state, '2026-11').total, 4220);
  assert.throws(() => monthlyRecord(state, PEOPLE.finance, 'budgetDecision', { id: state.budgetRequests.at(-1).id, decision: 'Approved' }), /Only the owner/);
  monthlyRecord(state, PEOPLE.owner, 'budgetDecision', { id: state.budgetRequests.at(-1).id, decision: 'Approved' });
  assert.equal(activeCommitmentPlan(state, '2026-10').total, 4220);
  assert.equal(activeCommitmentPlan(state, '2026-11').total, 4270);
  monthlyRecord(state, PEOPLE.finance, 'expenseBill', { date: '2026-10-10', dueDate: '2026-10-20', category: 'Other expenses', budgetLine: 'auditor', outlet, description: 'Auditor bill', amount: 100, paidNow: 40, mode: 'Bank' }, '2026-11-05');
  monthlyRecord(state, PEOPLE.finance, 'expensePayment', { id: state.expenseDues[0].id, date: '2026-11-01', amount: 60, mode: 'Bank' }, '2026-11-05');
  const result = commitmentActuals(state, '2026-10');
  assert.equal(result.lines.find(l => l.id === 'auditor').actual, 100);
  assert.equal(result.groups.find(g => g.key === MAIN.people).actual, 100);
  assert.equal(result.unassigned, 30);
  assert.equal(result.totalActual, 130);
  assert.equal(commitmentActuals(state, '2026-11').totalActual, 0);
  assert.ok(ownerSnapshot(state, '2026-10', '2026-11-05').checks.some(c => c.includes('unassigned expense')));
  assert.throws(() => monthlyRecord(state, PEOPLE.finance, 'expenseBill', { date: '2026-10-10', dueDate: '2026-10-20', category: 'Rent', budgetLine: 'auditor', outlet, description: 'Wrong kind', amount: 100, paidNow: 0 }, '2026-11-05'), /matching budget item/);
});

test('R123 with one salary line, salary dues count against it without any setting', () => {
  const state = fresh();
  state.payroll.push({ date: '2026-10-01', due: 800 }, { date: '2026-10-01', due: 200, openingBalance: true }, { date: '2026-11-01', due: 100 });
  state.salaryPayments.push({ date: '2026-10-05', amount: 700 });
  assert.equal(commitmentActuals(state, '2026-10').lines.find(l => l.id === 'wages').actual, 800);
  assert.equal(commitmentActuals(state, '2026-11').lines.find(l => l.id === 'wages').actual, 100);
});

test('R123 with several salary lines, no name decides: dues wait until Finance chooses a line', () => {
  const state = fresh([...lines(), line('daily', MAIN.people, 'Salaries', 'Staff salaries', 300, 'Salaries')]);
  state.payroll.push({ date: '2026-10-01', due: 800 }, { date: '2026-10-01', due: 50, budgetLine: 'wages' });
  const before = commitmentActuals(state, '2026-10');
  assert.equal(before.lines.find(l => l.id === 'daily').actual, 0, 'a line is never picked by its name');
  assert.deepEqual(before.unallocated.map(r => [r.category, r.actual]), [['Salaries', 800]]);
  for (const person of [PEOPLE.owner, PEOPLE.purchase, PEOPLE.vengikkal]) {
    assert.throws(() => monthlyRecord(state, person, 'salaryBudgetLine', { month: '2026-10', key: 'daily' }), /Only finance/);
  }
  assert.throws(() => monthlyRecord(state, PEOPLE.finance, 'salaryBudgetLine', { month: '2026-10', key: 'rent' }), /salary line/);
  const dues = structuredClone(state.payroll);
  monthlyRecord(state, PEOPLE.finance, 'salaryBudgetLine', { month: '2026-10', key: 'daily' });
  const after = commitmentActuals(state, '2026-10');
  assert.equal(after.lines.find(l => l.id === 'daily').actual, 800);
  assert.equal(after.lines.find(l => l.id === 'wages').actual, 50, 'a due that names its own line keeps it');
  assert.equal(after.unallocated.length, 0);
  assert.deepEqual(state.payroll, dues);
  state.commitmentRetirements = [{ id: 'daily', from: '2026-11' }];
  state.payroll.push({ date: '2026-11-01', due: 90 });
  assert.equal(commitmentActuals(state, '2026-11').unallocated.find(r => r.category === 'Salaries').actual, 90, 'dues do not move to another line by themselves');
});

test('R94 Finance removal stays pending, needs the Owner, is dated and preserves costs and saved reports', () => {
  const state = fresh();
  state.monthReports.push({ id: 'saved', report: { month: '2026-10', budget: 4220 } });
  const before = structuredClone(state), request = { scope: 'commitments', key: 'auditor', month: '2026-11' };
  assert.throws(() => monthlyRecord(state, PEOPLE.purchase, 'budgetRemoveRequest', { ...request, reason: 'Duplicate' }), /responsible department/);
  assert.throws(() => monthlyRecord(state, PEOPLE.finance, 'budgetRemoveRequest', { ...request, reason: '' }), /reason/);
  monthlyRecord(state, PEOPLE.finance, 'budgetRemoveRequest', { ...request, reason: 'Duplicate' });
  const row = state.budgetRequests.at(-1);
  assert.equal(activeCommitmentPlan(state, '2026-11').total, 4220);
  assert.throws(() => monthlyRecord(state, PEOPLE.finance, 'budgetDecision', { id: row.id, decision: 'Approved' }), /Only the owner/);
  monthlyRecord(state, PEOPLE.owner, 'budgetDecision', { id: row.id, decision: 'Approved' });
  assert.equal(activeCommitmentPlan(state, '2026-10').total, 4220);
  assert.equal(activeCommitmentPlan(state, '2026-11').total, 4120);
  assert.deepEqual(state.expenses, before.expenses);
  assert.deepEqual(state.monthReports, before.monthReports);
  assert.deepEqual(state.commitmentPlans, before.commitmentPlans);
  assert.throws(() => monthlyRecord(state, PEOPLE.finance, 'budgetRequest', { ...request, month: '2026-12', amount: 200 }), /valid imported/);
});

test('R95 where the purchase budget follows suppliers, it is their approved total, dated and counted once', () => {
  const state = fresh();
  state.vendors.push({ id: 'a', name: 'A', budget: 1000 }, { id: 'b', name: 'B', budget: 2000 });
  state.budgetBaseline.vendors = { a: 1000, b: 2000 };
  state.purchaseBudgetBasis = { method: 'approved-vendors', from: '2026-10' };
  assert.equal(activeCommitmentPlan(state, '2026-10').total, 5220);
  assert.equal(budgetPlan(state, '2026-10').shop.Purchases, 3000);
  assert.equal(vendorBudgetRows(state, '2026-10').reduce((n, v) => n + v.budget, 0), 3000);
  monthlyRecord(state, PEOPLE.purchase, 'budgetRequest', { scope: 'vendors', key: 'a', month: '2026-11', amount: 5000 });
  monthlyRecord(state, PEOPLE.owner, 'budgetDecision', { id: state.budgetRequests.at(-1).id, decision: 'Approved' });
  assert.equal(budgetPlan(state, '2026-10').shop.Purchases, 3000);
  assert.equal(budgetPlan(state, '2026-11').shop.Purchases, 7000);
  for (const kind of ['budgetRequest', 'budgetRemoveRequest']) {
    assert.throws(() => monthlyRecord(state, PEOPLE.finance, kind, { scope: 'commitments', key: 'stock', month: '2026-10', amount: 9999, reason: 'Change total' }), /calculated from approved vendor/);
  }
});

test('R95 a bakery that has not chosen it keeps its own purchase budget line', () => {
  const state = fresh();
  state.vendors.push({ id: 'a', name: 'A', budget: 1000 });
  assert.equal(activeCommitmentPlan(state, '2026-10').total, 4220);
});
