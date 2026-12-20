// What orders still takes from server/index.js, set once at start-up (useOrdersDeps). Read when a request
// comes in, never when the app starts. Each one moves to a feature in Sprint 6 and is then imported instead.
//   DUE_MSG, businessDateOf, componentLines, consumeRecipes, kotRow, lineTaxes, makeKots, moveStock, notify, phoneDigits, priceBundle, priceChoice, wholesaleOutlet, wholesalePricing, wholesaleViolations
export const deps = {};
export const useOrdersDeps = d => Object.assign(deps, d);
