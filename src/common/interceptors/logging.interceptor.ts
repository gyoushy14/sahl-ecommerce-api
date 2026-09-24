import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';
import { getRequestContext } from '../context/request-context';

/**
 * Request timing / access-log interceptor.
 *
 * Produces ONE structured log line per handled request:
 *   method, path, status, latency(ms), requestId, userId.
 * This is the primary output used for production debugging
 * (see docs/production-debugging.md).
 */
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('AccessLog');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const startedAt = Date.now();

    return next.handle().pipe(
      tap(() => {
        const latencyMs = Date.now() - startedAt;
        const ctx = getRequestContext();
        const userId = ctx?.userId ?? (request.user as { sub?: string } | undefined)?.sub;
        this.logger.log(
          JSON.stringify({
            requestId: ctx?.requestId ?? null,
            method: request.method,
            path: request.originalUrl ?? request.url,
            statusCode: response.statusCode,
            latencyMs,
            userId: userId ?? null,
          }),
        );
      }),
    );
  }
}