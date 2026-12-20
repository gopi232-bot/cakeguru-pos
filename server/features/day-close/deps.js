// What day-close still takes from server/index.js, set once at start-up (useDayCloseDeps). Read when a request
// comes in, never when the app starts. Each one moves to a feature in Sprint 6 and is then imported instead.
//   moveStock, stockChange
export const deps = {};
export const useDayCloseDeps = d => Object.assign(deps, d);
