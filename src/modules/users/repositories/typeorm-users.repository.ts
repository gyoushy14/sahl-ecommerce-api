import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, Repository } from 'typeorm';
import { User } from '../entities/user.entity';
import { Role } from '../../../common/types';
import { UsersRepository } from './users-repository.interface';

/**
 * TypeORM-backed implementation of UsersRepository.
 * The rest of the app only knows the interface (see users-repository.interface.ts).
 */
@Injectable()
export class TypeOrmUsersRepository implements UsersRepository {
  constructor(
    @InjectRepository(User)
    private readonly repo: Repository<User>,
  ) {}

  findById(id: string): Promise<User | null> {
    return this.repo.findOne({ where: { id } });
  }

  findByEmail(email: string): Promise<User | null> {
    return this.repo.findOne({ where: { email } });
  }

  findByEmailWithPassword(email: string): Promise<User | null> {
    return this.repo
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.email = :email', { email })
      .getOne();
  }

  save(user: Partial<User>): Promise<User> {
    return this.repo.save(user);
  }

  async updateRole(userId: string, role: Role): Promise<void> {
    await this.repo.update({ id: userId }, { role });
  }

  findPage(page: number, limit: number, search?: string): Promise<[User[], number]> {
    const where = search ? [{ email: ILike(`%${search}%`) }, { firstName: ILike(`%${search}%`) }] : {};
    return this.repo.findAndCount({
      where,
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
  }

  count(): Promise<number> {
    return this.repo.count();
  }

  countAdmins(): Promise<number> {
    return this.repo.count({ where: { role: Role.ADMIN } });
  }
}