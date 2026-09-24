import { SetMetadata } from '@nestjs/common';
import { Role } from '../types';

export const ROLES_KEY = 'roles';

/**
 * @Roles(Role.ADMIN) marks which roles may access a handler.
 * RolesGuard reads this metadata via the Reflector AFTER authentication.
 */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);