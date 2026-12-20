// What billing still takes from server/index.js, set once at start-up (useBillingDeps). Read when a request
// comes in, never when the app starts. Each one moves to a feature in Sprint 6 and is then imported instead.
//   DUE_MSG, businessDateOf, componentLines, consumeRecipes, makeKots, moveStock, notify, phoneDigits, termsDays
export const deps = {};
export const useBillingDeps = d => Object.assign(deps, d);
