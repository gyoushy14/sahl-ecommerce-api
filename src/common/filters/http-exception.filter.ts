import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { QueryFailedError } from 'typeorm';
import { getRequestContext } from '../context/request-context';

/**
 * Centralized error formatting.
 *
 * Every error (framework exceptions, validation failures, TypeORM errors,
 * unexpected 500s) leaves the API in the SAME shape:
 *
 *   { success:false, statusCode, message, error, timestamp, path, requestId, details? }
 *
 * - Validation errors carry a `details` array instead of raw framework text.
 * - Stack traces + full error objects go to the LOGS (with the requestId that
 *   can correlate them), never to the client.
 * - PostgreSQL error codes are mapped to meaningful HTTP statuses:
 *     23505 unique violation  → 409   (e.g. idempotency key replay)
 *     23503 FK violation      → 400
 *     40P01 deadlock          → 409   (client may retry)
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const requestId = getRequestContext()?.requestId ?? (request.headers['x-request-id'] as string) ?? 'n/a';

    const { statusCode, message, error, details } = this.resolveError(exception);
    const errorBody = {
      success: false,
      statusCode,
      message,
      error,
      ...(details ? { details } : {}),
      timestamp: new Date().toISOString(),
      path: request.url,
      requestId,
    };

    // Structured log: stack only in the log, never in the response body.
    if (statusCode >= 500) {
      this.logger.error(
        `[${requestId}] ${request.method} ${request.url} → ${statusCode} ${message}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    } else {
      this.logger.warn(`[${requestId}] ${request.method} ${request.url} → ${statusCode} ${message}`);
    }

    response.status(statusCode).json(errorBody);
  }

  private resolveError(exception: unknown): {
    statusCode: number;
    message: string;
    error: string;
    details?: unknown;
  } {
    // ── TypeORM database errors ────────────────────────────────────────────
    if (exception instanceof QueryFailedError) {
      const code = (exception.driverError as { code?: string } | undefined)?.code;
      const raw = (exception.driverError as { message?: string } | undefined)?.message ?? exception.message;
      switch (code) {
        case '23505':
          return {
            statusCode: HttpStatus.CONFLICT,
            message: 'A record with the same unique key already exists.',
            error: 'Conflict',
            details: { code, detail: raw },
          };
        case '23503':
          return {
            statusCode: HttpStatus.BAD_REQUEST,
            message: 'Referenced record does not exist.',
            error: 'BadRequest',
            details: { code, detail: raw },
          };
        case '40P01':
        case '40001':
          return {
            statusCode: HttpStatus.CONFLICT,
            message: 'Database transaction conflict. Please retry the operation.',
            error: 'TransactionConflict',
            details: { code },
          };
        default:
          return {
            statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
            message: 'Database operation failed.',
            error: 'DatabaseError',
            details: { code: code ?? null },
          };
      }
    }

    // ── Framework/domain HTTP exceptions ──────────────────────────────────
    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      let message: string;
      let details: unknown;
      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else {
        const body = exceptionResponse as { message?: unknown; error?: string; details?: unknown };
        // ValidationPipe produces message arrays → surface them as `details`.
        if (Array.isArray(body.message)) {
          message = 'Validation failed';
          details = body.message;
        } else {
          message = typeof body.message === 'string' ? body.message : 'Request failed';
          details = body.details;
        }
      }

      return {
        statusCode,
        message,
        error: this.httpStatusName(statusCode),
        ...(details !== undefined ? { details } : {}),
      };
    }

    // ── Anything else → 500, details stay in the logs ─────────────────────
    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
      error: 'InternalServerError',
    };
  }

  private httpStatusName(status: number): string {
    return HttpStatus[status] ?? 'Error';
  }
}