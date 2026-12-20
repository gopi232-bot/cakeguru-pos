// What the outlets feature needs from the rest of the app, set once by routes.js (registerOutlets). Read when a request
// comes in, never when the app starts.
//   modules, can, managerOk, userView, productRows, moveStock
export const deps = {};
export const useOutletDeps = d => Object.assign(deps, d);
