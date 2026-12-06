// What the staff feature needs from the rest of the app, set once by routes.js (registerAccess). Each is read when a
// request comes in, never when the app starts, so the app can pass functions defined further down server/index.js.
//   hubGuard, modules, rateLimit(req, bucket, max, ms), gstRateOrNull(v), sentToKitchen(orderId), accountFields(),
//   orderForRights(id), supplierIsLocal(id)
export const deps = {};
export const useStaffDeps = d => Object.assign(deps, d);
