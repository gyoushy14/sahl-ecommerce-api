import { Role } from '../types';

/**
 * The authenticated principal attached to `request.user` by the JWT strategy.
 * Contains ONLY claims required for authorization — never secrets.
 */
export interface AuthenticatedUser {
  /** user id (JWT `sub`) */
  sub: string;
  email: string;
  role: Role;
}