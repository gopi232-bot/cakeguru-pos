const round = value => Math.round(value * 100) / 100;

export function balanceAdjustments(state, kind, key, through = '9999') {
  return (state.monthOpenings || []).filter(opening => opening.active !== false && opening.date <= through)
    .flatMap(opening => opening.rows.filter(row => row.kind === kind && row.key === key)
      .map(row => ({ ...row, date: opening.date, id: `${opening.id}-${kind}-${key}` })));
}

export function adjustedAmount(state, kind, key, amount, through = '9999') {
  return round(amount + balanceAdjustments(state, kind, key, through).reduce((total, row) => total + row.delta, 0));
}

export function salaryRemaining(state, salary, through = '9999') {
  const paid = state.salaryPayments.filter(row => row.employee === salary.id && row.date <= through)
    .reduce((total, row) => total + row.amount, 0);
  return round(adjustedAmount(state, 'salary', salary.id, salary.due, through) - paid);
}

export function vendorOpeningConfirmed(state, vendor, through = '9999') {
  return vendor.openingConfirmed || balanceAdjustments(state, 'vendor', vendor.id, through).length > 0;
}

export function assertOpenTransactionDate(state, date) {
  const latest = (state.monthOpenings || []).filter(row => row.active !== false)
    .map(row => row.date).sort().at(-1);
  if (latest && date < latest) throw new Error(`Earlier financial entry is closed through ${latest}. Ask the Owner to correct the opening balance.`);
}
