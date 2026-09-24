import { UnauthorizedException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { createHash } from 'crypto';
import { AuthService } from './auth.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { UsersService } from '../users/users.service';
import { UsersRepository } from '../users/repositories/users-repository.interface';
import { Repository } from 'typeorm';
import { RefreshToken } from '../users/entities/refresh-token.entity';
import { User } from '../users/entities/user.entity';

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'user-1',
    email: 'ada@example.com',
    firstName: 'Ada',
    lastName: 'Lovelace',
    role: 'user',
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  } as User;
}

function buildService(overrides?: {
  passwordHash?: string;
  roles?: Record<string, any>;
}): {
  service: AuthService;
  mocks: {
    jwtService: { signAsync: jest.Mock; decode: jest.Mock };
    configService: { getOrThrow: jest.Mock };
    usersService: { createUser: jest.Mock; getProfile: jest.Mock };
    usersRepo: { findByEmailWithPassword: jest.Mock; findById: jest.Mock };
    refreshTokens: { insert: jest.Mock; findOne: jest.Mock; update: jest.Mock };
  };
} {
  const passwordHash = overrides?.passwordHash ?? 'unused';

  const jwtService = {
    signAsync: jest.fn(async () => 'signed-token'),
    decode: jest.fn(() => ({ exp: Math.floor(Date.now() / 1000) + 900 })),
  };
  const configService = {
    getOrThrow: jest.fn((key: string) => {
      if (key === 'jwt') {
        return {
          accessSecret: 'a'.repeat(32),
          accessExpiresIn: '15m',
          refreshSecret: 'b'.repeat(32),
          refreshExpiresIn: '7d',
        };
      }
      return undefined;
    }),
  };
  const usersService = {
    createUser: jest.fn(),
    getProfile: jest.fn(),
  };
  const usersRepo = {
    findByEmailWithPassword: jest.fn(),
    findById: jest.fn(),
  };
  const refreshTokens = {
    insert: jest.fn(async () => ({ generatedMaps: [] })),
    findOne: jest.fn(),
    update: jest.fn(async () => ({ affected: 1 })),
  };

  const service = new AuthService(
    jwtService as unknown as JwtService,
    configService as unknown as ConfigService,
    usersService as unknown as UsersService,
    usersRepo as unknown as UsersRepository,
    refreshTokens as unknown as Repository<RefreshToken>,
  );

  // store user for default mocks — passwordHash injected when needed
  void passwordHash;
  void overrides?.roles;

  return { service, mocks: { jwtService, configService, usersService, usersRepo, refreshTokens } };
}

describe('AuthService', () => {
  describe('register', () => {
    it('creates the user, signs a token pair and persists a refresh session', async () => {
      const { service, mocks } = buildService();
      const user = makeUser();
      mocks.usersService.createUser.mockResolvedValue(user);

      const result = await service.register(
        { email: user.email, password: 'StrongPass123', firstName: 'Ada', lastName: 'Lovelace' },
        { userAgent: 'jest', ip: '127.0.0.1' },
      );

      expect(mocks.usersService.createUser).toHaveBeenCalledWith({
        email: user.email,
        password: 'StrongPass123',
        firstName: 'Ada',
        lastName: 'Lovelace',
      });
      expect(result.accessToken).toBe('signed-token');
      expect(result.user.email).toBe(user.email);

      // refresh token must be stored HASHED, never in the clear
      const insertArg = mocks.refreshTokens.insert.mock.calls[0][0] as Partial<RefreshToken>;
      expect(insertArg.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(insertArg.userId).toBe(user.id);
      expect(insertArg.revokedAt).toBeNull();
      expect(insertArg.userAgent).toBe('jest');
    });
  });

  describe('login', () => {
    it('accepts valid credentials and issues a token pair', async () => {
      const passwordHash = await argon2.hash('CorrectHorse123');
      const { service, mocks } = buildService({ passwordHash });
      mocks.usersRepo.findByEmailWithPassword.mockResolvedValue(makeUser({ passwordHash }));

      const result = await service.login({ email: 'ada@example.com', password: 'CorrectHorse123' }, {});
      expect(result.accessToken).toBe('signed-token');
      expect(result.user.email).toBe('ada@example.com');
    });

    it('rejects a wrong password with 401 (same error as unknown email → no enumeration)', async () => {
      const passwordHash = await argon2.hash('CorrectHorse123');
      const { service, mocks } = buildService({ passwordHash });
      mocks.usersRepo.findByEmailWithPassword.mockResolvedValue(makeUser({ passwordHash }));

      await expect(service.login({ email: 'ada@example.com', password: 'WrongPass1' }, {})).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      await expect(
        service.login({ email: 'nobody@example.com', password: 'WrongPass1' }, {}),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(
        (await service.login({ email: 'ada@example.com', password: 'WrongPass1' }, {}).catch((e) => e)).message,
      ).toBe(
        (
          await service.login({ email: 'nobody@example.com', password: 'WrongPass1' }, {}).catch((e) => e)
        ).message,
      );
    });

    it('rejects disabled accounts even with valid credentials', async () => {
      const passwordHash = await argon2.hash('CorrectHorse123');
      const { service, mocks } = buildService({ passwordHash });
      mocks.usersRepo.findByEmailWithPassword.mockResolvedValue(
        makeUser({ passwordHash, isActive: false }),
      );
      await expect(service.login({ email: 'ada@example.com', password: 'CorrectHorse123' }, {})).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
  });

  describe('refresh (rotation)', () => {
    it('revokes the old session, links it to the new one, and issues a fresh pair', async () => {
      const { service, mocks } = buildService();
      const future = new Date(Date.now() + 60_000);
      mocks.refreshTokens.findOne.mockResolvedValue({
        id: 'old-session',
        userId: 'user-1',
        revokedAt: null,
        expiresAt: future,
      });
      mocks.usersRepo.findById.mockResolvedValue(makeUser());

      const result = await service.refresh({ sub: 'user-1', jti: 'old-session' }, {});

      // old session revoked + linked
      const updateArg = mocks.refreshTokens.update.mock.calls[0];
      expect(updateArg[0]).toBe('old-session');
      expect(updateArg[1].revokedAt).toBeInstanceOf(Date);
      expect(typeof updateArg[1].replacedByTokenId).toBe('string');

      // new session inserted under the NEW jti
      const insertArg = mocks.refreshTokens.insert.mock.calls[0][0] as Partial<RefreshToken>;
      expect(insertArg.id).toBe(updateArg[1].replacedByTokenId);
      expect(insertArg.tokenHash).toMatch(/^[0-9a-f]{64}$/);

      expect(result.refreshToken).toBe('signed-token');
    });

    it('rejects a revoked session', async () => {
      const { service, mocks } = buildService();
      mocks.refreshTokens.findOne.mockResolvedValue({
        id: 'old-session',
        userId: 'user-1',
        revokedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      });
      await expect(service.refresh({ sub: 'user-1', jti: 'old-session' }, {})).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      // no rotation on a rejected session
      expect(mocks.refreshTokens.insert).not.toHaveBeenCalled();
    });

    it('rejects an expired session', async () => {
      const { service, mocks } = buildService();
      mocks.refreshTokens.findOne.mockResolvedValue({
        id: 'old-session',
        userId: 'user-1',
        revokedAt: null,
        expiresAt: new Date(Date.now() - 60_000),
      });
      await expect(service.refresh({ sub: 'user-1', jti: 'old-session' }, {})).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
  });

  describe('logout', () => {
    it('revokes the session matching the token hash', async () => {
      const { service, mocks } = buildService();
      mocks.refreshTokens.findOne.mockResolvedValue({ id: 's-1', revokedAt: null });
      await service.logout('raw-refresh-token');
      expect(mocks.refreshTokens.findOne).toHaveBeenCalledWith({
        where: { tokenHash: sha256('raw-refresh-token') },
      });
      expect(mocks.refreshTokens.update).toHaveBeenCalledWith(
        's-1',
        expect.objectContaining({ revokedAt: expect.any(Date) }),
      );
    });

    it('is idempotent for already-revoked sessions', async () => {
      const { service, mocks } = buildService();
      mocks.refreshTokens.findOne.mockResolvedValue({ id: 's-1', revokedAt: new Date() });
      await service.logout('raw-refresh-token');
      expect(mocks.refreshTokens.update).not.toHaveBeenCalled();
    });
  });
});