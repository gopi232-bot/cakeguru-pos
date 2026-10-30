import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
const storage = new AsyncLocalStorage();
export const runContext = (values, action) => storage.run({ requestId: randomUUID(), outletId: 1, approver: null, counter: null, ...values }, action);
export function requestContext() {
  const context = storage.getStore();
  if (!context) throw new Error('Operation requires an explicit request or job context');
  return context;
}
export function contextMiddleware(req, res, next) {
  runContext({}, () => {
    res.setHeader('X-Request-ID', requestContext().requestId);
    next();
  });
}
