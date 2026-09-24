import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { getRequestContext } from '../context/request-context';

/**
 * Early request logging middleware (native Express shape, wired via Nest).
 *
 * Logs an INCOMING request line immediately (method, path, UA, requestId).
 * The final outcome (status + latency) is logged by LoggingInterceptor —
 * between the two we can ALWAYS match "who hit what" even if the request
 * crashes before reaching the controller.
 */
@Injectable()
export class RequestLoggingMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HTTP');

  use(req: Request, _res: Response, next: NextFunction): void {
    const requestId = getRequestContext()?.requestId ?? (req.headers['x-request-id'] as string) ?? 'n/a';

    this.logger.log(
      JSON.stringify({
        event: 'request.incoming',
        requestId,
        method: req.method,
        path: req.originalUrl ?? req.url,
        userAgent: req.headers['user-agent'] ?? null,
      }),
    );
    next();
  }
}