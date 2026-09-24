import { User } from '../entities/user.entity';
import { Role } from '../../../common/types';

/**
 * Repository boundary for users (DIP).
 *
 * Services depend on this interface + token instead of a concrete TypeORM
 * class, so the storage implementation could be swapped (another ORM, a
 * read-replica proxy, etc.) without touching business logic.
 */
export interface UsersRepository {
  findById(id: string): Promise<User | null>;
  findByEmail(email: string): Promise<User | null>;
  /** Includes the password hash (column has select:false, so this opts in explicitly). */
  findByEmailWithPassword(email: string): Promise<User | null>;
  save(user: Partial<User>): Promise<User>;
  updateRole(userId: string, role: Role): Promise<void>;
  findPage(page: number, limit: number, search?: string): Promise<[User[], number]>;
  count(): Promise<number>;
  /** Number of users currently holding the admin role (last-admin guard). */
  countAdmins(): Promise<number>;
}

export const USERS_REPOSITORY = Symbol('USERS_REPOSITORY');