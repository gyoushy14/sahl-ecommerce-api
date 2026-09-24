/**
 * Request context carried through the request lifecycle via AsyncLocalStorage.
 *
 * Using AsyncLocalStorage means EVERY log line produced during a request can
 * include the requestId, even deep inside services, without threading a
 * "request context" parameter through every method.
 */
import { AsyncLocalStorage } from 'async_hooks';

export interface RequestContext {
  requestId: string;
  userId?: string;
}

export const requestContextStorage = new AsyncLocalStorage<RequestContext>();

export function runWithRequestContext<T>(context: RequestContext, fn: () => T): T {
  return requestContextStorage.run(context, fn);
}

export function getRequestContext(): RequestContext | undefined {
  return requestContextStorage.getStore();
}