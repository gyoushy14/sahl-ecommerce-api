import { ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

/**
 * Global authentication guard.
 *
 * Workflow:
 *   1. If the route is marked @Public(), auth is skipped.
 *   2. Otherwise it runs the Passport JWT strategy, which verifies the bearer
 *      token signature + expiry and populates `request.user`.
 *   3. Missing/invalid tokens → 401 Unauthorized (via Passport's default).
 *
 * Authorization (what a user may DO) is a SEPARATE concern handled by
 * RolesGuard afterwards.
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    return super.canActivate(context);
  }
}