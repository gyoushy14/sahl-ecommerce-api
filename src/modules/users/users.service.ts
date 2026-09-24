import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { Role } from '../../common/types';
import { User } from './entities/user.entity';
import { USERS_REPOSITORY, UsersRepository } from './repositories/users-repository.interface';
import { Inject } from '@nestjs/common';
import { CreateAddressDto, UpdateAddressDto } from './dto/address.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { InjectRepository } from '@nestjs/typeorm';
import { Address } from '../orders/entities/address.entity';
import { Repository } from 'typeorm';

export interface PublicUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  isActive: boolean;
  createdAt: string;
}

/** Maps a User entity to a safe public representation (no password hash). */
export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    role: user.role,
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString(),
  };
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @InjectRepository(Address) private readonly addresses: Repository<Address>,
  ) {}

  // ── Registration support (called by AuthService) ─────────────────────────

  /** Creates a user or throws 409 when the email is taken. */
  async createUser(input: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    role?: Role;
  }): Promise<User> {
    const existing = await this.users.findByEmail(input.email);
    if (existing) {
      throw new ConflictException(`Email ${input.email} is already registered`);
    }
    const passwordHash = await argon2.hash(input.password);
    const user = await this.users.save({
      email: input.email,
      passwordHash,
      firstName: input.firstName,
      lastName: input.lastName,
      role: input.role ?? Role.USER,
      isActive: true,
    });
    return user!;
  }

  // ── Profile ───────────────────────────────────────────────────────────────

  async getProfile(userId: string): Promise<User> {
    const user = await this.users.findById(userId);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async updateProfile(userId: string, dto: UpdateProfileDto): Promise<PublicUser> {
    const user = await this.getProfile(userId);
    if (dto.firstName !== undefined) user.firstName = dto.firstName;
    if (dto.lastName !== undefined) user.lastName = dto.lastName;
    const saved = await this.users.save(user);
    return toPublicUser(saved);
  }

  // ── Addresses (user's own address book) ───────────────────────────────────

  async listAddresses(userId: string): Promise<Address[]> {
    return this.addresses.find({ where: { userId }, order: { isDefault: 'DESC', createdAt: 'DESC' } });
  }

  async addAddress(userId: string, dto: CreateAddressDto): Promise<Address> {
    const count = await this.addresses.count({ where: { userId } });
    const address = this.addresses.create({ ...dto, userId, isDefault: count === 0 });
    return this.addresses.save(address);
  }

  async updateAddress(userId: string, addressId: string, dto: UpdateAddressDto): Promise<Address> {
    const address = await this.assertOwnAddress(userId, addressId);
    Object.assign(address, dto);
    return this.addresses.save(address);
  }

  async deleteAddress(userId: string, addressId: string): Promise<void> {
    const address = await this.assertOwnAddress(userId, addressId);
    await this.addresses.remove(address);
  }

  private async assertOwnAddress(userId: string, addressId: string): Promise<Address> {
    const address = await this.addresses.findOne({ where: { id: addressId, userId } });
    if (!address) throw new NotFoundException('Address not found');
    return address;
  }

  // ── Admin helpers (used by the Admin module) ──────────────────────────────

  async findPage(page: number, limit: number, search?: string): Promise<{ users: PublicUser[]; total: number }> {
    const [rows, total] = await this.users.findPage(page, limit, search);
    return { users: rows.map(toPublicUser), total };
  }

  async changeRole(userId: string, role: Role): Promise<PublicUser> {
    const user = await this.getProfile(userId);
    // Last-admin guard: never allow the final admin account to be demoted
    // (or an admin to be demoted when they're the only one left), which
    // would lock the system out of administrative access.
    if (user.role === Role.ADMIN && role !== Role.ADMIN) {
      const admins = await this.users.countAdmins();
      if (admins <= 1) {
        throw new BadRequestException('Cannot demote the last admin');
      }
    }
    await this.users.updateRole(userId, role);
    user.role = role;
    return toPublicUser(user);
  }
}