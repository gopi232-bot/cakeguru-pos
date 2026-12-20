// Shared helpers for money (Sprint 4, server/lib/).
// Rounds to paise.
export const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
// R28: every bill's total is in whole rupees; the difference is kept as its round-off.
export const toRupee = exact => {
  const total = Math.round(exact);
  return { total, round_off: round2(total - exact) };
};
// Quantities to 3 places (kg, litres), and rates to 4.
export const r3 = n => Math.round(Number(n) * 1000) / 1000;
export const r4 = n => Math.round(Number(n) * 10000) / 10000;
// A quantity as staff read it: 2, 1.5 or 0.25, never 2.00.
export const fmtQtyS = q => (Number.isInteger(q) ? String(q) : String(round2(q)));
