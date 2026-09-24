import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { runWithRequestContext } from '../context/request-context';
import { getRequestContext } from '../context/request-context';

/**
 * Correlation-ID middleware (a native Express middleware wired through
 * Nest's MiddlewareConsumer).
 *
 * - Accepts an existing `x-request-id` (e.g. from a load balancer) or generates
 *   one, so every hop in the chain logs under the same identifier.
 * - Echoes it back on `X-Request-Id` so clients can reference it in support
 *   tickets (see docs/production-debugging.md).
 * - Runs the rest of the request inside AsyncLocalStorage so all downstream
 *   logs carry the requestId.
 */
@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction): void {
    const incoming = req.headers['x-request-id'];
    const requestId = typeof incoming === 'string' && incoming.length <= 100 ? incoming : randomUUID();

    req.headers['x-request-id'] = requestId;
    // Nest Express adapter copies req.headers to res on finish; set explicitly too.
    _res.setHeader('X-Request-Id', requestId);

    const previous = getRequestContext();
    runWithRequestContext({ requestId, userId: previous?.userId }, () => next());
  }
}