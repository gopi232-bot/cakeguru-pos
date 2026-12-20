// What cakes still takes from server/index.js, set once at start-up (useCakesDeps). Read when a request
// comes in, never when the app starts. Each one moves to a feature in Sprint 6 and is then imported instead.
//   gstRateOrNull, lineTaxes, notify, phoneDigits
export const deps = {};
export const useCakesDeps = d => Object.assign(deps, d);
