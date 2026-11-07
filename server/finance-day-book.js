import { applyMaster, validDate } from '../public/finance-workspace-model.js';

export function applyConfirmedOctoberLoan(db) {
  const month = '2026-10';
  const date = '2026-10-06';
  const amount = 500000;
  const lender = 'unknown XXX';
  const reference = 'October Day Book Receipt 364';
  db.exec('BEGIN IMMEDIATE');
  try {
    const state = JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
    const book = state.dayBooks?.find(row => row.month === month);
    const source = book?.observations.find(row => row.kind === 'Receipt' && row.voucher === '364');
    if (source?.ledger !== 'Friend Loan' || source.date !== date || source.amount !== amount * 100 || source.mode !== 'Cash') {
      throw new Error('Day book loan voucher differs: 364');
    }
    const existing = state.receipts.find(row => row.reference.toLowerCase() === reference.toLowerCase()
      || (row.date === date && row.amount === amount && row.mode === 'Cash'));
    if (existing) {
      db.exec('COMMIT');
      return { status: existing.sourceVoucher === source.voucher ? 'Already applied' : 'Held for review', reference };
    }
    applyMaster(state, { role: 'finance', name: 'Finance · Owner confirmation' }, 'receipt', {
      date, amount, mode: 'Cash', outlet: 'Whole bakery', description: `Business loan from ${lender}`,
      reference, sourceVoucher: source.voucher,
    });
    db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
    db.prepare('INSERT INTO finance_audit(at,department,action,detail) VALUES(?,?,?,?)')
      .run(new Date().toISOString(), 'owner', 'Posted confirmed October business loan receipt', reference);
    db.exec('COMMIT');
    return { status: 'Applied', reference, amount };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// This batch records accounting evidence. Operational entries are reconciled separately.
export function applyOctoberDayBook(db, batch) {
  if (batch?.source !== 'Oct_Day Book.xls' || batch.month !== '2026-10' || !/^[a-f0-9]{64}$/.test(batch.sourceHash)) {
    throw new Error('Expected the October day book batch.');
  }
  const { sales, observations } = batch;
  const money = value => Number.isSafeInteger(value) && value >= 0;
  const validVoucher = row => validDate(row.date) && row.date.startsWith(batch.month)
    && /^\d+$/.test(row.voucher) && Number.isSafeInteger(row.row) && row.row >= 9;
  if (!Array.isArray(sales) || sales.length !== 116 || new Set(sales.map(row => row.date)).size !== 31
    || new Set(sales.map(row => row.voucher)).size !== sales.length
    || sales.some(row => !validVoucher(row) || row.channels?.length !== 6 || !row.channels.every(money)
      || ![row.cash, row.bank, row.fees].every(money)
      || row.channels.reduce((sum, value) => sum + value, 0) !== row.cash + row.bank + row.fees)
    || !Array.isArray(observations) || observations.length !== 8
    || observations.some(row => !validVoucher(row) || !money(row.amount) || row.amount === 0
      || !['Cash', 'Bank'].includes(row.mode)
      || !(row.kind === 'Receipt' && row.ledger === 'Friend Loan'
        || row.kind === 'Payment' && ['AA Tower Rent', 'VBC GN - Rent', 'Electricity Charges'].includes(row.ledger)))) {
    throw new Error('October day book validation failed.');
  }
  const gross = sales.reduce((sum, row) => sum + row.cash + row.bank + row.fees, 0) / 100;
  const fees = sales.reduce((sum, row) => sum + row.fees, 0) / 100;
  if (gross !== 5299549 || fees !== 7843.93) throw new Error('October day book control totals differ.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const state = JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body);
    state.dayBooks ??= [];
    const prior = state.dayBooks.find(book => book.month === batch.month);
    if (prior && prior.sourceHash !== batch.sourceHash) throw new Error('A different October day book is already recorded.');
    if (!prior) {
      state.dayBooks.push({ source: batch.source, sourceHash: batch.sourceHash, month: batch.month, sales, observations });
      const at = new Date().toISOString();
      state.activity.unshift({ date: '2026-10-31', by: 'Finance', action: 'Imported accounting day book actuals', detail: 'October 2026 · 116 sales vouchers · 8 payment and receipt references' });
      db.prepare('UPDATE finance_workspace SET revision=revision+1,body=? WHERE id=1').run(JSON.stringify(state));
      db.prepare('INSERT INTO finance_audit(at,department,action,detail) VALUES(?,?,?,?)').run(at, 'owner', 'Imported October day book actuals', batch.sourceHash);
    }
    db.exec('COMMIT');
    return { status: prior ? 'Already applied' : 'Applied', sales: sales.length, references: observations.length, gross, fees };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
