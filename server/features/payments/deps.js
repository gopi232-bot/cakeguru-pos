// What payments still takes from server/index.js, set once at start-up (usePaymentsDeps). Read when a request
// comes in, never when the app starts. Each one moves to a feature in Sprint 6 and is then imported instead.
//   DUE_MSG, componentLines, lineTaxes, moveStock, notify, outside, rateLimit, waQueued, wholesalePricing, wholesaleViolations
export const deps = {};
export const usePaymentsDeps = d => Object.assign(deps, d);
