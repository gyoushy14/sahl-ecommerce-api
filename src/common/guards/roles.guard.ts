import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { AuthenticatedUser } from '../interfaces/authenticated-user.interface';
import { Role } from '../types';

/**
 * Authorization guard (RBAC enforcement).
 *
 * Runs AFTER JwtAuthGuard (guards run in registration order) so `request.user`
 * is guaranteed to exist. If the handler/controller declares @Roles(...),
 * the user's role must be included, otherwise → 403 Forbidden.
 *
 * Contrast:
 *   401           = "I don't know who you are"        (authentication)
 *   403           = "I know who you are but no entry" (authorization)
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // No @Roles() metadata → no extra authorization requirement.
    if (!requiredRoles || requiredRoles.length === 0) return true;

    const request = context.switchToHttp().getRequest();
    const user: AuthenticatedUser | undefined = request.user;

    if (!user || !requiredRoles.includes(user.role)) {
      throw new ForbiddenException({
        message: `Insufficient permissions. Required role(s): ${requiredRoles.join(', ')}`,
        requiredRoles,
      });
    }
    return true;
  }
}