import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, map } from 'rxjs';
import { BARE_RESPONSE_KEY } from '../decorators/bare-response.decorator';

export interface ApiSuccess<T> {
  success: true;
  data: T;
}

/**
 * Uniform success envelope: { success: true, data }.
 *
 * Design note: we deliberately wrap ONLY handler results that implement
 * NestJS's pipe (i.e. JSON bodies). Raw Express routes (/express/*) and
 * handlers marked @BareResponse() (e.g. /health) manage their own bodies,
 * which is exactly the "escape hatch" a framework should provide.
 */
@Injectable()
export class ResponseTransformInterceptor<T> implements NestInterceptor<T, ApiSuccess<T> | T> {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler<T>): Observable<ApiSuccess<T> | T> {
    const bare = this.reflector.getAllAndOverride<boolean>(BARE_RESPONSE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (bare) return next.handle();

    return next.handle().pipe(
      map((data) => {
        // Leave streams/buffers/pass-through values untouched.
        if (data === null || data === undefined) return data as T;
        if (Buffer.isBuffer(data) || typeof data !== 'object') return data;
        return { success: true, data };
      }),
    );
  }
}