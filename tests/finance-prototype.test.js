import test from 'node:test';
import assert from 'node:assert/strict';
import { seed, PEOPLE, money, navigation, summary, supplierBalance, cashPosition, addRecord, reviewRecord } from '../public/finance-prototype-model.js';

const range = { from: '2025-06-01', to: '2025-06-30', outlet: 'all' };
const bill = { date: '2025-06-12', dueDate: '2025-06-19', outlet: 'Central kitchen', vendor: 'v1', invoice: 'TEST-12', category: 'Ingredients', description: 'Test flour bill', amount: '1000.50' };
test('R86 prototype: purchase flows to cost once; reviewed supplier payment reduces dues, not cost', () => {
  const state = seed(), before = summary(state, range);
  const row = addRecord(state, PEOPLE.purchase, 'purchase', bill);
  assert.equal(summary(state, range).spend, before.spend + 1000.5);
  const payment = { date: '2025-06-12', outlet: 'Central kitchen', vendor: 'v1', amount: '1000.50', mode: 'Bank', reference: 'Test payment' };
  assert.throws(() => addRecord(state, PEOPLE.finance, 'payment', payment), /review/);
  reviewRecord(state, PEOPLE.owner, 'purchase', row.id);
  const balance = supplierBalance(state, state.vendors[0]);
  addRecord(state, PEOPLE.finance, 'payment', payment);
  assert.equal(supplierBalance(state, state.vendors[0]), balance - 1000.5);
  assert.equal(summary(state, range).spend, before.spend + 1000.5);
  assert.equal(summary(state, range).outflow, before.outflow + 1000.5);
  assert.equal(money(1000.5), '₹1,000.50');
  assert.throws(() => addRecord(state, PEOPLE.purchase, 'purchase', { ...bill, invoice: 'test-12' }), /already recorded/);
});
test('R86 prototype: owner cannot enter; purchase cannot enter salaries; cashier stays at their outlet', () => {
  const state = seed();
  for (const kind of ['sale', 'purchase', 'payment', 'expense', 'salary', 'salaryPayment', 'budget']) assert.throws(() => addRecord(state, PEOPLE.owner, kind, {}), /another team/);
  assert.throws(() => addRecord(state, PEOPLE.purchase, 'salaryPayment', {}), /another team/);
  assert.throws(() => reviewRecord(state, PEOPLE.finance, 'purchase', 'p1'), /Only the owner/);
  assert.ok(!navigation('cashier').includes('payroll'));
  assert.ok(!navigation('purchase').includes('payroll'));
  const row = addRecord(state, PEOPLE.vengikkal, 'sale', { date: '2025-06-12', outlet: 'Gandhi Nagar', sales: '1000', cash: '1000', counted: '1000' });
  assert.equal(row.outlet, 'Vengikkal');
  assert.equal(cashPosition(state, row).difference, 0);
});
test('R86 prototype: purchase team records reviewed supplier payments and retains payment safeguards', () => {
  const state = seed(), before = summary(state, range);
  const payment = { date: '2025-06-11', outlet: 'Central kitchen', vendor: 'v1', amount: '2500.50', mode: 'Bank', reference: 'Purchase payment' };
  const row = addRecord(state, PEOPLE.purchase, 'payment', payment);
  assert.equal(row.by, 'Purchase team');
  assert.equal(summary(state, range).outstanding, before.outstanding - 2500.5);
  assert.equal(summary(state, range).outflow, before.outflow + 2500.5);
  assert.equal(summary(state, range).spend, before.spend);
  assert.equal(state.activity[0].by, 'Purchase team');
  assert.throws(() => addRecord(state, PEOPLE.purchase, 'payment', { ...payment, vendor: 'v3', outlet: 'Vengikkal' }), /review/);
  assert.throws(() => addRecord(state, PEOPLE.purchase, 'payment', { ...payment, amount: '999999' }), /exceeds/);
  assert.throws(() => addRecord(state, PEOPLE.vengikkal, 'payment', payment), /another team/);
});
test('R86 prototype: salary payments and loan principal do not add operating costs twice', () => {
  const state = seed(), before = summary(state, range);
  addRecord(state, PEOPLE.finance, 'salaryPayment', { date: '2025-06-12', employee: 's1', amount: '1000', mode: 'Bank' });
  let after = summary(state, range);
  assert.equal(after.spend, before.spend);
  assert.equal(after.salaryOutstanding, before.salaryOutstanding - 1000);
  assert.equal(after.outflow, before.outflow + 1000);
  assert.throws(() => addRecord(state, PEOPLE.finance, 'salaryPayment', { date: '2025-06-12', employee: 's1', amount: '99999', mode: 'Bank' }), /exceeds/);
  addRecord(state, PEOPLE.finance, 'expense', { date: '2025-06-12', outlet: 'Central kitchen', category: 'Loan principal', description: 'Test principal', amount: '5000', mode: 'Bank' });
  after = summary(state, range);
  assert.equal(after.spend, before.spend);
  assert.equal(after.outflow, before.outflow + 6000);
});
test('R86 prototype: cash expense changes reconciliation and cannot be inserted into a reviewed day by cashier', () => {
  const state = seed(), row = state.sales.find(s => s.outlet === 'Vengikkal' && s.date === '2025-06-11');
  const before = cashPosition(state, row);
  addRecord(state, PEOPLE.vengikkal, 'expense', { date: row.date, outlet: 'Gandhi Nagar', category: 'Other expenses', description: 'Test petty cash', amount: '100' });
  assert.equal(cashPosition(state, row).expected, before.expected - 100);
  assert.equal(cashPosition(state, row).difference, before.difference + 100);
  reviewRecord(state, PEOPLE.owner, 'sale', row.id);
  assert.throws(() => addRecord(state, PEOPLE.vengikkal, 'expense', { date: row.date, category: 'Other expenses', description: 'Late petty cash', amount: '100' }), /reviewed/);
});
test('R86 prototype: dates, negative values, duplicates and out-of-scope supplier payments are refused', () => {
  const state = seed();
  assert.throws(() => addRecord(state, PEOPLE.purchase, 'purchase', { ...bill, amount: '-5' }), /valid/);
  assert.throws(() => addRecord(state, PEOPLE.purchase, 'purchase', { ...bill, date: '2025-02-30' }), /valid date/);
  assert.throws(() => addRecord(state, PEOPLE.purchase, 'purchase', { ...bill, date: '2026-06-12' }), /June 2025/);
  assert.throws(() => addRecord(state, PEOPLE.vengikkal, 'sale', { date: '2025-06-11' }), /already exists/);
  assert.throws(() => addRecord(state, PEOPLE.finance, 'payment', { date: '2025-06-11', outlet: 'Gandhi Nagar', vendor: 'v1', amount: '1', mode: 'Bank', reference: 'Wrong outlet' }), /exceeds/);
  assert.equal(state.purchases.length, 4);
});
test('R86 prototype: balance uses all history through cutoff; period costs and outlet totals remain scoped', () => {
  const state = seed(), all = summary(state, range);
  assert.equal(all.outstanding, 410000);
  assert.equal(summary(state, { ...range, from: '2025-06-10' }).outstanding, all.outstanding);
  assert.equal(summary(state, { ...range, to: '2025-06-04' }).outstanding, 446000);
  const locations = ['Vengikkal', 'Gandhi Nagar', 'Central kitchen'].map(outlet => summary(state, { ...range, outlet }));
  assert.equal(locations.reduce((n, s) => n + s.spend, 0), all.spend);
  assert.equal(locations.reduce((n, s) => n + s.outstanding, 0), all.outstanding);
  assert.equal(summary(state, { ...range, from: '2025-06-12' }).sales, 0);
});
